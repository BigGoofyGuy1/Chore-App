import { addConsistencyDay } from '../src/utils/schedule';
import { WeeklyConsistency } from '../src/types';

// Week of Mon Dec 7 2026 – Sun Dec 13 2026.
const day = (date: number, hour = 17) => new Date(2026, 11, date, hour, 0, 0);

describe('weekly consistency streak', () => {
  test('approving a whole week on Sunday counts each day the kid submitted', () => {
    const sundayApproval = day(13, 20);
    let streak: WeeklyConsistency | undefined;
    let bonusCount = 0;

    for (const submitted of [7, 8, 9, 10, 11]) {
      const result = addConsistencyDay(streak, day(submitted), sundayApproval);
      expect(result).not.toBeNull();
      streak = result!.next;
      if (result!.earnedBonus) bonusCount += 1;
    }

    expect(streak).toMatchObject({
      weekKey: '2026-12-07',
      completedDays: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'],
      bonusAwarded: true,
    });
    expect(bonusCount).toBe(1);
  });

  test('several chores submitted the same day only count once', () => {
    const first = addConsistencyDay(undefined, day(8, 9), day(13))!;
    const second = addConsistencyDay(first.next, day(8, 18), day(13))!;
    expect(second.next.completedDays).toEqual(['2026-12-08']);
  });

  test('last week\'s submission approved on Monday credits last week', () => {
    const lastWeek: WeeklyConsistency = {
      weekKey: '2026-11-30',
      completedDays: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'],
      goalDays: 5,
      bonusPoints: 10,
      bonusAwarded: false,
    };
    const result = addConsistencyDay(lastWeek, new Date(2026, 11, 6, 19), day(7, 8))!;
    expect(result.next.weekKey).toBe('2026-11-30');
    expect(result.next.completedDays).toHaveLength(5);
    expect(result.earnedBonus).toBe(true);
  });

  test('skips a submission older than the week already being tracked', () => {
    const thisWeek: WeeklyConsistency = {
      weekKey: '2026-12-07',
      completedDays: ['2026-12-07'],
      goalDays: 5,
      bonusPoints: 10,
      bonusAwarded: false,
    };
    expect(addConsistencyDay(thisWeek, new Date(2026, 11, 6, 19), day(8))).toBeNull();
  });

  test('falls back to the approval day when the submit time is missing or in the future', () => {
    expect(addConsistencyDay(undefined, null, day(9))!.next.completedDays).toEqual(['2026-12-09']);
    expect(addConsistencyDay(undefined, day(12), day(9))!.next.completedDays).toEqual(['2026-12-09']);
  });
});
