import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

// The animated chore card and planner card aren't what these tests are about.
jest.mock('../src/components/ChoreCard', () => ({ ChoreCard: () => null }));
jest.mock('../src/components/TodayPlannerCard', () => ({ TodayPlannerCard: () => null }));
import { ParentDashboard } from '../src/screens/ParentDashboard';
import { ChildDashboard } from '../src/screens/ChildDashboard';
import { buildFamilySettings, extrasAllowedFor, normalizeExtraChoreSettings } from '../src/utils/familySettings';
import { addConsistencyDay, dateKey } from '../src/utils/schedule';
import { Chore, Profile } from '../src/types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require('../functions/src/extraChores');

const parent: Profile = { uid: 'p1', displayName: 'Parent', role: 'parent', familyCode: 'FAM' };
const kid: Profile = { uid: 'k1', displayName: 'Ava', role: 'child', familyCode: 'FAM', points: 10 };

const extra = (overrides: Partial<Chore> = {}): Chore => ({
  id: 'x1',
  title: 'Take out trash',
  assignedTo: 'Ava',
  assignedToUid: 'k1',
  completedBy: 'Ava',
  completedByUid: 'k1',
  familyCode: 'FAM',
  status: 'submitted',
  repeat: 'none',
  points: 5,
  required: false,
  isBounty: false,
  isExtra: true,
  extraSource: 'template',
  extraDateKey: dateKey(new Date()),
  ...overrides,
});

describe('extra chore settings', () => {
  it('defaults to 3 a day with every kid allowed', () => {
    expect(normalizeExtraChoreSettings(undefined)).toEqual({ dailyLimit: 3, disabledUids: [] });
    expect(buildFamilySettings('FAM').extraChores).toEqual({ dailyLimit: 3, disabledUids: [] });
    expect(server.normalizeExtraChoreSettings(null)).toEqual({ dailyLimit: 3, disabledUids: [] });
  });

  it('clamps the limit and honors the per-kid switch', () => {
    expect(normalizeExtraChoreSettings({ dailyLimit: 50, disabledUids: ['k2'] }).dailyLimit).toBe(10);
    expect(server.normalizeExtraChoreSettings({ dailyLimit: 0 }).dailyLimit).toBe(3);
    expect(extrasAllowedFor({ dailyLimit: 3, disabledUids: ['k2'] }, 'k1')).toBe(true);
    expect(extrasAllowedFor({ dailyLimit: 3, disabledUids: ['k2'] }, 'k2')).toBe(false);
  });
});

describe('server helpers', () => {
  it('builds one option per chore name with template points', () => {
    const options = server.buildExtraChoreOptions([
      { id: 't2', title: 'Take out trash', points: 5 },
      { id: 't3', title: 'take out  trash', points: 50 },
      { id: 't1', title: 'Feed the dog', points: 3 },
      { id: 't4', title: '   ' },
    ]);
    expect(options).toEqual([
      { templateId: 't1', title: 'Feed the dog', points: 3 },
      { templateId: 't2', title: 'Take out trash', points: 5 },
    ]);
  });

  it('accepts a template or a typed name, never points from the kid', () => {
    expect(server.parseExtraChoreRequest({ templateId: 't1', points: 999 })).toEqual({ templateId: 't1', note: '' });
    expect(server.parseExtraChoreRequest({ title: '  Folded   towels ', points: 999 })).toEqual({ title: 'Folded towels', note: '' });
    expect(() => server.parseExtraChoreRequest({})).toThrow('Pick a chore');
    expect(() => server.parseExtraChoreRequest({ title: 'x'.repeat(61) })).toThrow('under 60');
  });

  it('falls back to the default time zone for junk', () => {
    expect(server.resolveTimeZone('America/Denver', 'America/Chicago')).toBe('America/Denver');
    expect(server.resolveTimeZone('Not/AZone', 'America/Chicago')).toBe('America/Chicago');
  });
});

describe('streak', () => {
  it('an approved extra adds its submit day like any chore', () => {
    const now = new Date(2026, 11, 12, 18);
    const result = addConsistencyDay(undefined, new Date(2026, 11, 12, 9), now);
    expect(result?.next.completedDays).toEqual(['2026-12-12']);
  });
});

describe('parent review', () => {
  const renderReview = (chores: Chore[], handlers: Partial<React.ComponentProps<typeof ParentDashboard>> = {}) =>
    render(
      <ParentDashboard
        profile={parent}
        chores={chores}
        familyMembers={[parent, kid]}
        onPressChore={jest.fn()}
        onApprove={jest.fn()}
        onApproveExtra={jest.fn()}
        onDeclineExtra={jest.fn()}
        {...handlers}
      />
    );

  it('tags extras and approves with the picked points', async () => {
    const onApproveExtra = jest.fn();
    const screen = await renderReview([extra()], { onApproveExtra });
    expect(screen.getByText('EXTRA · NOT ASSIGNED')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('More points'));
    await fireEvent.press(screen.getByText('Approve +6'));
    expect(onApproveExtra).toHaveBeenCalledWith(expect.objectContaining({ id: 'x1' }), 6);
  });

  it('makes the parent pick points for a typed-in chore', async () => {
    const onApproveExtra = jest.fn();
    const screen = await renderReview([extra({ extraSource: 'custom', points: 0, title: 'Folded towels' })], { onApproveExtra });
    expect(screen.getByText('How many points?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Pick points'));
    expect(onApproveExtra).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('More points'));
    await fireEvent.press(screen.getByLabelText('More points'));
    await fireEvent.press(screen.getByText('Approve +2'));
    expect(onApproveExtra).toHaveBeenCalledWith(expect.objectContaining({ title: 'Folded towels' }), 2);
  });

  it('declines without paying', async () => {
    const onDeclineExtra = jest.fn();
    const onApproveExtra = jest.fn();
    const screen = await renderReview([extra()], { onDeclineExtra, onApproveExtra });
    await fireEvent.press(screen.getByText('Decline'));
    expect(onDeclineExtra).toHaveBeenCalled();
    expect(onApproveExtra).not.toHaveBeenCalled();
  });

  it("keeps extras out of the kids' required chore lists", async () => {
    const screen = await renderReview([extra({ status: 'approved' })]);
    expect(screen.queryByText('Take out trash')).toBeNull();
  });
});

describe('kid Today screen', () => {
  const renderToday = (props: Partial<React.ComponentProps<typeof ChildDashboard>> = {}) =>
    render(
      <ChildDashboard
        profile={kid}
        chores={[]}
        rewards={[]}
        familyMembers={[kid]}
        routines={[]}
        routineCompletions={[]}
        calendarEvents={[]}
        scope="today"
        onPressChore={jest.fn()}
        onOpenPlanner={jest.fn()}
        {...props}
      />
    );

  it("keeps the same chores in Today's 3 as they get finished or resubmitted", async () => {
    const at = (hour: number) => {
      const date = new Date();
      date.setHours(hour, 0, 0, 0);
      return { toDate: () => date };
    };
    const chore = (id: string, hour: number, status: Chore['status']): Chore => ({
      ...extra({ id, title: `Chore ${id}`, status, required: true, isExtra: false, extraSource: undefined, extraDateKey: undefined }),
      dueAt: at(hour),
    });
    const list = (s1: Chore['status'], s4: Chore['status']) => [
      chore('1', 9, s1), chore('2', 10, 'pending'), chore('3', 11, 'pending'), chore('4', 12, s4),
    ];

    // The three are picked by due time alone, so a later redo stays out of them
    // and resubmitting it can't swap anything in or out.
    let screen = await renderToday({ chores: list('pending', 'redo') });
    expect(screen.getByText('0 of 3 done')).toBeTruthy();
    expect(screen.getByText('Chore 1')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
    screen = await renderToday({ chores: list('pending', 'submitted') });
    expect(screen.getByText('0 of 3 done')).toBeTruthy();
    expect(screen.getByText('Chore 1')).toBeTruthy();
    // Finishing one of the three keeps it there and moves the count.
    screen = await renderToday({ chores: list('submitted', 'pending') });
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
  });

  it('shows the button and today\'s extras with their status', async () => {
    const onOpenExtraChore = jest.fn();
    const screen = await renderToday({
      onOpenExtraChore,
      extraChores: [
        extra(),
        extra({ id: 'x2', title: 'Fed the cat', status: 'approved', points: 4 }),
        extra({ id: 'x3', title: 'Wiped table', status: 'declined' }),
      ],
    });
    await fireEvent.press(screen.getByText('I did a chore'));
    expect(onOpenExtraChore).toHaveBeenCalled();
    expect(screen.getByText('Waiting for a parent')).toBeTruthy();
    expect(screen.getByText('Approved +4')).toBeTruthy();
    expect(screen.getByText('Not this time')).toBeTruthy();
  });

  it('hides the button when extras are off for the kid', async () => {
    const screen = await renderToday();
    expect(screen.queryByText('I did a chore')).toBeNull();
  });
});
