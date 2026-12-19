import { Profile } from '../src/types';

const mockOps: Array<{ op: string; path: string; data?: Record<string, unknown> }> = [];
let mockAutoId = 0;

jest.mock('@react-native-firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ name }),
  doc: (col: { name: string }, id?: string) => ({ path: `${col.name}/${id ?? `auto${++mockAutoId}`}`, id: id ?? `auto${mockAutoId}` }),
  addDoc: async (col: { name: string }, data: Record<string, unknown>) => {
    const id = `added${++mockAutoId}`;
    mockOps.push({ op: 'add', path: `${col.name}/${id}`, data });
    return { id };
  },
  query: (col: unknown) => col,
  where: jest.fn(),
  getDocs: async () => ({ docs: [] }),
  serverTimestamp: () => 'SERVER_TS',
  writeBatch: () => ({
    set: (ref: { path: string }, data: Record<string, unknown>) => mockOps.push({ op: 'set', path: ref.path, data }),
    update: jest.fn(),
    delete: jest.fn(),
    commit: async () => undefined,
  }),
}));

jest.mock('../src/firebase', () => ({
  db: {},
  timestampFromDate: (date: Date) => ({ toDate: () => date }),
}));

jest.mock(
  'firebase-admin/firestore',
  () => ({
    FieldValue: { serverTimestamp: () => 'SERVER_TS' },
    Timestamp: { fromDate: (date: Date) => ({ toDate: () => date }) },
  }),
  { virtual: true }
);

// eslint-disable-next-line import/first
import { newChoreDoc } from '../src/utils/choreDoc';
// eslint-disable-next-line import/first
import { assignNewChore, ScheduleDetails } from '../src/utils/choreScheduleActions';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require('../functions/src/choreDoc');

const parent = { uid: 'p1', displayName: 'Mom', role: 'parent', familyCode: 'FAM' } as Profile;
const details: ScheduleDetails = {
  title: 'Dishes',
  description: '',
  points: 5,
  assignedTo: 'Ava',
  assignedToUid: 'kid-1',
  isBounty: false,
  schedule: { weekdays: [1, 3], hour: 18, minute: 0, timezone: 'UTC' },
};
const dueAt = new Date(2026, 11, 21, 18, 0);

beforeEach(() => {
  mockOps.length = 0;
});

describe('new chore records', () => {
  it('the app and the server write the same fields', () => {
    const fields = { ...details, familyCode: 'FAM', dueAt, templateId: null };
    const appKeys = Object.keys(newChoreDoc(fields)).sort();
    const serverKeys = Object.keys(server.newChoreDoc({ ...fields, scheduledDate: '2026-12-21' })).sort();
    expect(appKeys).toEqual(serverKeys);
  });

  it('assigns a one-time chore without a template', async () => {
    const id = await assignNewChore({ details, dueAt, profile: parent, repeat: false, saveAsTemplate: false, fromTemplateId: null });
    expect(mockOps).toHaveLength(1);
    expect(mockOps[0]).toMatchObject({ op: 'add', path: `chores/${id}` });
    expect(mockOps[0].data).toMatchObject({ status: 'pending', templateId: null, required: true, scheduledDate: '2026-12-21' });
  });

  it('keeps the template the form was filled from', async () => {
    await assignNewChore({ details, dueAt, profile: parent, repeat: false, saveAsTemplate: false, fromTemplateId: 'T9' });
    expect(mockOps[0].data).toMatchObject({ templateId: 'T9' });
  });

  it('saves a reusable template alongside a one-time chore', async () => {
    await assignNewChore({ details, dueAt, profile: parent, repeat: false, saveAsTemplate: true, fromTemplateId: null });
    const template = mockOps.find((op) => op.path.startsWith('choreTemplates/'));
    const chore = mockOps.find((op) => op.path.startsWith('chores/'));
    expect(template?.data).toMatchObject({ active: false, paused: false, familyCode: 'FAM', createdByName: 'Mom' });
    expect(chore?.data?.templateId).toBe(template?.path.split('/')[1]);
  });

  it('starts a repeating schedule with its first chore keyed by day', async () => {
    const id = await assignNewChore({ details, dueAt, profile: parent, repeat: true, saveAsTemplate: false, fromTemplateId: null });
    const template = mockOps.find((op) => op.path.startsWith('choreTemplates/'));
    const templateId = template?.path.split('/')[1];
    expect(template?.data).toMatchObject({ active: true, required: true });
    expect(id).toBe(`${templateId}_2026-12-21`);
    // Next due is the following Wednesday, not the chore just made.
    const next = (template?.data?.nextDueAt as { toDate: () => Date }).toDate();
    expect(next.getDay()).toBe(3);
  });
});
