import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ParentDashboard, missedThisWeek } from '../src/screens/ParentDashboard';
import { Chore, Profile } from '../src/types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { findMissedScheduleCopies } = require('../functions/src/missedChores');

const copy = (date: string, status: string, extra: Record<string, unknown> = {}) => ({
  id: `tpl1_${date}`,
  scheduledDate: date,
  status,
  archivedAt: null,
  ...extra,
});

describe('findMissedScheduleCopies', () => {
  it('marks older unfinished copies once the next copy is due today', () => {
    const chores = [
      copy('2026-12-08', 'pending'),
      copy('2026-12-09', 'in_progress'),
      copy('2026-12-10', 'redo'),
      copy('2026-12-11', 'pending'),
      copy('2026-12-12', 'pending'),
    ];
    expect(findMissedScheduleCopies('tpl1', chores, '2026-12-12')).toEqual([
      'tpl1_2026-12-08',
      'tpl1_2026-12-09',
      'tpl1_2026-12-10',
      'tpl1_2026-12-11',
    ]);
  });

  it("leaves today's copy alone when tomorrow's was made early", () => {
    const chores = [copy('2026-12-12', 'pending'), copy('2026-12-13', 'pending')];
    expect(findMissedScheduleCopies('tpl1', chores, '2026-12-12')).toEqual([]);
  });

  it('keeps an overdue copy until the next scheduled day starts', () => {
    // Mon/Wed schedule: Monday's copy is still doable on Tuesday.
    const chores = [copy('2026-12-07', 'pending'), copy('2026-12-09', 'pending')];
    expect(findMissedScheduleCopies('tpl1', chores, '2026-12-08')).toEqual([]);
    expect(findMissedScheduleCopies('tpl1', chores, '2026-12-09')).toEqual(['tpl1_2026-12-07']);
  });

  it('never touches turned-in or approved copies, or one-offs made from the template', () => {
    const chores = [
      copy('2026-12-09', 'submitted'),
      copy('2026-12-10', 'approved'),
      { id: 'oneoff123', scheduledDate: '2026-12-10', status: 'pending', archivedAt: null },
      copy('2026-12-11', 'pending', { archivedAt: { seconds: 1 } }),
      copy('2026-12-12', 'approved'),
    ];
    expect(findMissedScheduleCopies('tpl1', chores, '2026-12-12')).toEqual([]);
  });
});

const parent: Profile = { uid: 'p1', displayName: 'Parent', role: 'parent', familyCode: 'FAM' };
const kid: Profile = { uid: 'k1', displayName: 'Ava', role: 'child', familyCode: 'FAM', points: 10 };

const missedChore = (id: string, scheduledDate: string, extra: Partial<Chore> = {}): Chore => ({
  id,
  title: 'Make bed',
  assignedTo: 'Ava',
  assignedToUid: 'k1',
  familyCode: 'FAM',
  status: 'missed',
  repeat: 'none',
  points: 5,
  scheduledDate,
  ...extra,
});

describe('Missed this week', () => {
  const now = new Date(2026, 11, 12, 9, 0);

  it('keeps the last 7 days and skips unclaimed bounties', () => {
    const list = missedThisWeek([
      missedChore('a', '2026-12-11'),
      missedChore('b', '2026-12-01'),
      missedChore('c', '2026-12-06'),
      missedChore('d', '2026-12-10', { isBounty: true, assignedToUid: null, assignedTo: '' }),
    ], now);
    expect(list.map((chore) => chore.id)).toEqual(['a', 'c']);
  });

  it('keeps a weekly chore for a week after it was marked missed', () => {
    const weekly = missedChore('w', '2026-12-03', { missedAt: { toDate: () => new Date(2026, 11, 10, 0, 30) } });
    const longAgo = missedChore('x', '2026-11-26', { missedAt: { toDate: () => new Date(2026, 11, 3, 0, 30) } });
    expect(missedThisWeek([weekly, longAgo], now).map((chore) => chore.id)).toEqual(['w']);
  });

  it('lets a parent give credit late', async () => {
    const onGiveLateCredit = jest.fn().mockResolvedValue(undefined);
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const key = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
    const { getByText } = await render(
      <ParentDashboard
        profile={parent}
        chores={[]}
        missedChores={[missedChore('m1', key)]}
        onGiveLateCredit={onGiveLateCredit}
        familyMembers={[parent, kid]}
        onPressChore={jest.fn()}
        onApprove={jest.fn().mockResolvedValue(undefined)}
      />
    );
    expect(getByText('Missed this week')).toBeTruthy();
    fireEvent.press(getByText('Done late +5'));
    expect(onGiveLateCredit).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }));
  });
});
