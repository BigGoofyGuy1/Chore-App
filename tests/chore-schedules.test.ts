import { ChoreTemplate, Profile } from '../src/types';
import {
  describeWeekdays,
  isRepeatingSchedule,
  nextOpenScheduledDate,
} from '../src/utils/schedule';

const mockOps: Array<{ op: string; path: string; data?: Record<string, unknown> }> = [];
let mockChoreDocs: Array<{ id: string; data: Record<string, unknown> }> = [];

jest.mock('@react-native-firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ name }),
  doc: (col: { name: string }, id: string) => ({ path: `${col.name}/${id}` }),
  query: (col: unknown) => col,
  where: jest.fn(),
  serverTimestamp: () => 'SERVER_TS',
  getDocs: async () => ({
    docs: mockChoreDocs.map((item) => ({ id: item.id, data: () => item.data })),
  }),
  writeBatch: () => ({
    set: (ref: { path: string }, data: Record<string, unknown>) => mockOps.push({ op: 'set', path: ref.path, data }),
    update: (ref: { path: string }, data: Record<string, unknown>) => mockOps.push({ op: 'update', path: ref.path, data }),
    delete: (ref: { path: string }) => mockOps.push({ op: 'delete', path: ref.path }),
    commit: async () => undefined,
  }),
}));

jest.mock('../src/firebase', () => ({
  db: {},
  timestampFromDate: (date: Date) => ({ toDate: () => date }),
}));

// eslint-disable-next-line import/first
import {
  deleteSchedule,
  pauseSchedule,
  resumeSchedule,
  updateSchedule,
  updateTemplate,
} from '../src/utils/choreScheduleActions';

const ts = (date: Date) => ({ toDate: () => date });
const at = (iso: string) => new Date(iso);
const key = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const parent = { uid: 'p1', displayName: 'Parent', role: 'parent', familyCode: 'FAM' } as Profile;

const template: ChoreTemplate = {
  id: 'T1',
  title: 'Dishes',
  points: 5,
  assignedTo: 'Ava',
  assignedToUid: 'kid-1',
  isBounty: false,
  required: true,
  familyCode: 'FAM',
  schedule: { weekdays: [0, 1, 2, 3, 4, 5, 6], hour: 18, minute: 0, timezone: 'UTC' },
  active: true,
};

const inDays = (days: number, hour = 18) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date;
};

beforeEach(() => {
  mockOps.length = 0;
  mockChoreDocs = [];
});

describe('schedule helpers', () => {
  test('describes common day sets in plain words', () => {
    expect(describeWeekdays([0, 1, 2, 3, 4, 5, 6])).toBe('every day');
    expect(describeWeekdays([5, 1, 2, 3, 4])).toBe('every weekday (Mon–Fri)');
    expect(describeWeekdays([1, 3, 5])).toBe('Mon, Wed, Fri');
    expect(describeWeekdays([])).toBe('no days yet');
  });

  test('tells repeating schedules apart from one-time templates', () => {
    expect(isRepeatingSchedule({ active: true })).toBe(true);
    expect(isRepeatingSchedule({ active: false, paused: true })).toBe(true);
    expect(isRepeatingSchedule({ active: false })).toBe(false);
  });

  test('skips days that already have a finished chore', () => {
    const schedule = { weekdays: [1, 3] as Array<0 | 1 | 2 | 3 | 4 | 5 | 6>, hour: 18, minute: 0, timezone: 'UTC' };
    const monday = at('2026-12-14T09:00:00');
    const first = nextOpenScheduledDate(schedule, monday, new Set());
    expect(first && key(first)).toBe('2026-12-14');
    const skipped = nextOpenScheduledDate(schedule, monday, new Set(['2026-12-14']));
    expect(skipped && key(skipped)).toBe('2026-12-16');
  });
});

describe('managing a repeating schedule', () => {
  test('pausing removes only upcoming unstarted chores the schedule made', async () => {
    const tomorrow = inDays(1);
    const yesterday = inDays(-1);
    mockChoreDocs = [
      { id: `T1_${key(tomorrow)}`, data: { status: 'pending', dueAt: ts(tomorrow) } },
      { id: `T1_${key(yesterday)}`, data: { status: 'pending', dueAt: ts(yesterday) } },
      { id: `T1_${key(inDays(2))}`, data: { status: 'completed', dueAt: ts(inDays(2)) } },
      { id: 'one-off-from-template', data: { status: 'pending', dueAt: ts(tomorrow) } },
    ];

    const removed = await pauseSchedule(template, parent);

    expect(removed).toBe(1);
    expect(mockOps).toContainEqual({ op: 'delete', path: `chores/T1_${key(tomorrow)}` });
    expect(mockOps.filter((item) => item.op === 'delete')).toHaveLength(1);
    expect(mockOps).toContainEqual(expect.objectContaining({
      op: 'update',
      path: 'choreTemplates/T1',
      data: expect.objectContaining({ active: false, paused: true, nextDueAt: null }),
    }));
  });

  test('resuming makes the next chore and never overwrites a finished one', async () => {
    const tomorrow = inDays(1);
    mockChoreDocs = [
      { id: `T1_${key(tomorrow)}`, data: { status: 'approved', dueAt: ts(tomorrow) } },
    ];
    const paused = { ...template, active: false, paused: true };

    const result = await resumeSchedule(paused, parent);

    expect(result.firstDueAt).not.toBeNull();
    expect(key(result.firstDueAt!)).not.toBe(key(tomorrow));
    expect(mockOps.some((item) => item.op === 'set' && item.path === `chores/T1_${key(tomorrow)}`)).toBe(false);
    expect(mockOps).toContainEqual(expect.objectContaining({
      op: 'update',
      path: 'choreTemplates/T1',
      data: expect.objectContaining({ active: true, paused: false }),
    }));
    const created = mockOps.find((item) => item.op === 'set');
    expect(created?.data).toEqual(expect.objectContaining({ templateId: 'T1', status: 'pending', assignedToUid: 'kid-1' }));
    expect(result.isNewChore).toBe(true);
  });

  test('editing the days replaces upcoming chores that no longer fit', async () => {
    const future = [1, 2, 3].map((days) => inDays(days));
    mockChoreDocs = future.map((date) => ({ id: `T1_${key(date)}`, data: { status: 'pending', dueAt: ts(date) } }));
    const onlyDay = future[2].getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6;

    const result = await updateSchedule(
      template,
      {
        title: 'Dishes',
        description: '',
        points: 8,
        assignedTo: 'Ava',
        assignedToUid: 'kid-1',
        isBounty: false,
        schedule: { ...template.schedule, weekdays: [onlyDay] },
      },
      parent
    );

    expect(key(result.firstDueAt!)).toBe(key(future[2]));
    expect(result.isNewChore).toBe(false);
    expect(mockOps).toContainEqual({ op: 'delete', path: `chores/T1_${key(future[0])}` });
    expect(mockOps).toContainEqual({ op: 'delete', path: `chores/T1_${key(future[1])}` });
    expect(mockOps).toContainEqual(expect.objectContaining({ op: 'set', path: `chores/T1_${key(future[2])}`, data: expect.objectContaining({ points: 8 }) }));
  });

  test('editing a paused schedule keeps it paused', async () => {
    const paused = { ...template, active: false, paused: true };
    const result = await updateSchedule(
      paused,
      { title: 'Dishes', description: '', points: 5, assignedTo: 'Ava', assignedToUid: 'kid-1', isBounty: false, schedule: template.schedule },
      parent
    );
    expect(result.firstDueAt).toBeNull();
    expect(mockOps.some((item) => item.op === 'set')).toBe(false);
    const update = mockOps.find((item) => item.path === 'choreTemplates/T1');
    expect(update?.data).not.toHaveProperty('active');
  });

  test('deleting removes the schedule and its upcoming chores', async () => {
    const tomorrow = inDays(1);
    mockChoreDocs = [{ id: `T1_${key(tomorrow)}`, data: { status: 'pending', dueAt: ts(tomorrow) } }];
    await deleteSchedule(template);
    expect(mockOps).toEqual([
      { op: 'delete', path: `chores/T1_${key(tomorrow)}` },
      { op: 'delete', path: 'choreTemplates/T1' },
    ]);
  });
});

describe('editing a saved one-time template', () => {
  const oneTime: ChoreTemplate = {
    ...template,
    id: 'T2',
    active: false,
    schedule: { weekdays: [3], hour: 18, minute: 0, timezone: 'UTC' },
  };

  test('updates the details and time without assigning anything or starting a schedule', async () => {
    await updateTemplate(
      oneTime,
      {
        title: 'Load the dishwasher',
        description: 'Rinse first',
        points: 8,
        assignedTo: 'Anyone',
        assignedToUid: null,
        isBounty: true,
        schedule: { weekdays: [5], hour: 7, minute: 30, timezone: 'America/Chicago' },
      },
      parent
    );
    expect(mockOps).toHaveLength(1);
    const update = mockOps[0];
    expect(update.op).toBe('update');
    expect(update.path).toBe('choreTemplates/T2');
    expect(update.data).toMatchObject({
      title: 'Load the dishwasher',
      description: 'Rinse first',
      points: 8,
      assignedToUid: null,
      isBounty: true,
      required: false,
      schedule: { weekdays: [3], hour: 7, minute: 30, timezone: 'UTC' },
      updatedByUid: 'p1',
    });
    expect(update.data).not.toHaveProperty('active');
    expect(update.data).not.toHaveProperty('nextDueAt');
  });
});
