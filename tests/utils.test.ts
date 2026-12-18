import { formatDate, isDueInScope, toDate } from '../src/utils/date';
import {
  buildFamilySettings,
  formatReminderLeadMinutes,
  normalizeReminderSettings,
} from '../src/utils/familySettings';
import { namesMatch, normalizeName } from '../src/utils/nameMatch';
import { buildWeeklyConsistency, nextScheduledDate, startOfWeek } from '../src/utils/schedule';
import { snapshotExists } from '../src/utils/firestoreSnapshot';
import {
  eventOccurrencesBetween,
  isRoutineScheduledForDate,
  parseLocalDateTime,
} from '../src/utils/planner';
import { CalendarEvent, Routine } from '../src/types';

describe('family utility behavior', () => {
  test('normalizes names without accepting empty values as matches', () => {
    expect(normalizeName('  KiD A ')).toBe('kid a');
    expect(namesMatch(' Kid A ', 'kid a')).toBe(true);
    expect(namesMatch('', '')).toBe(false);
  });

  test('clamps reminder settings to supported values', () => {
    expect(
      normalizeReminderSettings({
        morningReminderHour: 99,
        morningReminderMinute: -3,
        finalReminderLeadMinutes: 99999,
      })
    ).toEqual({
      morningReminderHour: 23,
      morningReminderMinute: 0,
      finalReminderLeadMinutes: 10080,
    });
    expect(formatReminderLeadMinutes(60)).toBe('1 hour before');
    expect(formatReminderLeadMinutes(2880)).toBe('2 days before');
  });

  test('builds safe family settings defaults', () => {
    expect(buildFamilySettings('FAM1')).toMatchObject({
      familyCode: 'FAM1',
      updatedByUid: null,
      updatedByName: null,
      reminderSettings: {
        morningReminderHour: 7,
        morningReminderMinute: 0,
        finalReminderLeadMinutes: 60,
      },
    });
  });

  test('selects the next scheduled time and resets weekly consistency', () => {
    const monday = new Date(2026, 7, 17, 8, 0, 0);
    expect(startOfWeek(new Date(2026, 7, 20, 12, 0, 0))).toEqual(
      new Date(2026, 7, 17, 0, 0, 0)
    );
    expect(
      nextScheduledDate({ weekdays: [1], hour: 9, minute: 30, timezone: 'America/Chicago' }, monday)
    ).toEqual(new Date(2026, 7, 17, 9, 30, 0));
    expect(
      buildWeeklyConsistency(
        {
          weekKey: '2026-08-10',
          completedDays: ['2026-08-10'],
          goalDays: 3,
          bonusPoints: 5,
          bonusAwarded: true,
        },
        monday
      )
    ).toMatchObject({
      weekKey: '2026-08-17',
      completedDays: [],
      bonusAwarded: false,
    });
  });

  test('handles date-like values and inclusive overdue scopes', () => {
    const now = new Date(2026, 7, 20, 12, 0, 0);
    const timestampLike = { toDate: () => new Date(2026, 7, 20, 23, 59, 0) };
    expect(toDate(timestampLike)).toEqual(timestampLike.toDate());
    expect(isDueInScope(timestampLike, 'today', now)).toBe(true);
    expect(isDueInScope(new Date(2026, 7, 21, 0, 0, 0), 'today', now)).toBe(false);
    expect(formatDate(new Date(2026, 7, 20))).toBe('08-20-26');
  });

  test('supports native and web Firestore snapshot existence shapes', () => {
    expect(snapshotExists({ exists: () => true })).toBe(true);
    expect(snapshotExists({ exists: true })).toBe(true);
    expect(snapshotExists({ exists: false })).toBe(false);
  });

  test('expands recurring family events into day and week ranges', () => {
    const event: CalendarEvent = {
      id: 'band',
      title: 'Band practice',
      familyCode: 'FAM1',
      startAt: new Date(2026, 8, 28, 17, 0),
      endAt: new Date(2026, 8, 28, 18, 30),
      allDay: false,
      repeat: 'weekly',
      assignedToUids: ['kid-1'],
      category: 'activity',
    };
    const occurrences = eventOccurrencesBetween(
      event,
      new Date(2026, 8, 28),
      new Date(2026, 9, 13)
    );
    expect(occurrences.map((occurrence) => occurrence.start.getDate())).toEqual([28, 5, 12]);
    expect(occurrences[0].end.getTime() - occurrences[0].start.getTime()).toBe(90 * 60 * 1000);
  });

  test('validates planner date input and routine weekdays', () => {
    expect(parseLocalDateTime('2026-02-30', '17:00')).toBeNull();
    expect(parseLocalDateTime('2026-09-28', '25:00')).toBeNull();
    expect(parseLocalDateTime('2026-09-28', '17:05')).toEqual(new Date(2026, 8, 28, 17, 5));

    const routine: Routine = {
      id: 'school-morning',
      title: 'School morning',
      familyCode: 'FAM1',
      assignedToUid: 'kid-1',
      assignedToName: 'Kid',
      timeOfDay: 'morning',
      weekdays: [1, 2, 3, 4, 5],
      items: [{ id: 'brush', label: 'Brush teeth' }],
      active: true,
    };
    expect(isRoutineScheduledForDate(routine, new Date(2026, 8, 28))).toBe(true);
    expect(isRoutineScheduledForDate(routine, new Date(2026, 9, 3))).toBe(false);
  });
});

import { getMissingSuggestedRewards, getRewardTier, groupRewardsByTier, SUGGESTED_REWARDS } from '../src/utils/rewardTiers';

describe('reward tiers', () => {
  it('puts costs in the right band', () => {
    expect(getRewardTier(10)).toBe('everyday');
    expect(getRewardTier(49)).toBe('everyday');
    expect(getRewardTier(50)).toBe('weekend');
    expect(getRewardTier(249)).toBe('weekend');
    expect(getRewardTier(250)).toBe('saveup');
    expect(getRewardTier(500)).toBe('saveup');
  });

  it('groups the suggested list 5 / 5 / 3, cheapest first', () => {
    const rewards = SUGGESTED_REWARDS.map((r, i) => ({ ...r, id: String(i), familyCode: 'F' }));
    const groups = groupRewardsByTier(rewards);
    expect(groups.map(g => [g.tier.key, g.rewards.length])).toEqual([
      ['everyday', 5],
      ['weekend', 5],
      ['saveup', 3],
    ]);
    expect(groups[0].rewards[0].points).toBe(10);
  });

  it('only suggests rewards the family does not already have', () => {
    const existing = [{ id: 'a', title: '  breakfast IN bed ', points: 80, familyCode: 'F' }];
    const missing = getMissingSuggestedRewards(existing);
    expect(missing).toHaveLength(SUGGESTED_REWARDS.length - 1);
    expect(missing.find(r => r.title === 'Breakfast in bed')).toBeUndefined();
  });
});
