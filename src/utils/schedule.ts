import { ChoreSchedule, Weekday, WeeklyConsistency } from '../types';

export const WEEKDAY_LABELS: Array<{ value: Weekday; short: string; label: string }> = [
  { value: 0, short: 'S', label: 'Sunday' },
  { value: 1, short: 'M', label: 'Monday' },
  { value: 2, short: 'T', label: 'Tuesday' },
  { value: 3, short: 'W', label: 'Wednesday' },
  { value: 4, short: 'T', label: 'Thursday' },
  { value: 5, short: 'F', label: 'Friday' },
  { value: 6, short: 'S', label: 'Saturday' },
];

export const DEFAULT_WEEKLY_GOAL_DAYS = 5;
export const DEFAULT_WEEKLY_BONUS_POINTS = 10;

export const dateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const startOfWeek = (value: Date = new Date()) => {
  const date = new Date(value.getTime());
  date.setHours(0, 0, 0, 0);
  const mondayOffset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - mondayOffset);
  return date;
};

export const weekKey = (value: Date = new Date()) => dateKey(startOfWeek(value));

export const buildWeeklyConsistency = (
  current?: WeeklyConsistency,
  now: Date = new Date()
): WeeklyConsistency => {
  const currentWeekKey = weekKey(now);
  if (current?.weekKey === currentWeekKey) {
    return {
      ...current,
      completedDays: Array.from(new Set(current.completedDays || [])).sort(),
      goalDays: current.goalDays || DEFAULT_WEEKLY_GOAL_DAYS,
      bonusPoints: current.bonusPoints || DEFAULT_WEEKLY_BONUS_POINTS,
    };
  }

  return {
    weekKey: currentWeekKey,
    completedDays: [],
    goalDays: DEFAULT_WEEKLY_GOAL_DAYS,
    bonusPoints: DEFAULT_WEEKLY_BONUS_POINTS,
    bonusAwarded: false,
  };
};

/**
 * Add the day a chore was done (submitted) to the kid's weekly streak.
 *
 * The streak is about when the kid did the work, not when a parent got
 * around to approving it, so approving a whole week on Sunday still counts
 * each day it was turned in. A submission from a week before the one already
 * stored (Sunday work approved after other Monday approvals) can't be
 * credited because only one week is kept, so it returns null.
 */
export const addConsistencyDay = (
  current: WeeklyConsistency | undefined,
  doneAt: Date | null,
  now: Date = new Date()
): { next: WeeklyConsistency; earnedBonus: boolean } | null => {
  // Fall back to "now" when the submit time is missing, and never let a
  // skewed clock credit a future day.
  const day = doneAt && doneAt.getTime() <= now.getTime() ? doneAt : now;
  const dayWeekKey = weekKey(day);

  if (current?.weekKey && current.weekKey > dayWeekKey) return null;

  const base = buildWeeklyConsistency(current, day);
  const completedDays = Array.from(new Set([...base.completedDays, dateKey(day)])).sort();
  const earnedBonus = !base.bonusAwarded && completedDays.length >= base.goalDays;
  return {
    next: { ...base, completedDays, bonusAwarded: base.bonusAwarded || earnedBonus },
    earnedBonus,
  };
};

export const nextScheduledDate = (
  schedule: ChoreSchedule,
  from: Date = new Date(),
  includeCurrent = true
) => {
  const weekdays = new Set(schedule.weekdays);
  const start = new Date(from.getTime());

  for (let offset = 0; offset < 14; offset += 1) {
    const candidate = new Date(start.getTime());
    candidate.setDate(start.getDate() + offset);
    candidate.setHours(schedule.hour, schedule.minute, 0, 0);
    if (!weekdays.has(candidate.getDay() as Weekday)) continue;
    if (candidate.getTime() > from.getTime() || (includeCurrent && candidate.getTime() === from.getTime())) {
      return candidate;
    }
  }

  return null;
};

const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6];

export const formatSchedule = (schedule: ChoreSchedule) => {
  const days = schedule.weekdays;
  const sorted = [...days].sort().join(',');
  const weekdayNames = sorted === ALL_DAYS.join(',')
    ? 'Every day'
    : sorted === '1,2,3,4,5'
      ? 'Mon–Fri'
      : sorted === '0,6'
        ? 'Sat & Sun'
        : WEEKDAY_LABELS
          .filter((weekday) => days.includes(weekday.value))
          .map((weekday) => weekday.label.slice(0, 3))
          .join(', ');
  const time = new Date();
  time.setHours(schedule.hour, schedule.minute, 0, 0);
  return `${weekdayNames || 'No days'} at ${time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

export const WEEKDAY_PRESETS: Array<{ key: string; label: string; weekdays: Weekday[] }> = [
  { key: 'everyday', label: 'Every day', weekdays: [0, 1, 2, 3, 4, 5, 6] },
  { key: 'weekdays', label: 'Mon–Fri', weekdays: [1, 2, 3, 4, 5] },
  { key: 'weekends', label: 'Weekends', weekdays: [0, 6] },
];

export const sameWeekdays = (a: Weekday[], b: Weekday[]) =>
  a.length === b.length && [...a].sort().every((value, index) => value === [...b].sort()[index]);

/** Plain-English summary of the chosen days, e.g. "every day", "Mon, Wed, Fri". */
export const describeWeekdays = (weekdays: Weekday[]) => {
  if (!weekdays.length) return 'no days yet';
  const preset = WEEKDAY_PRESETS.find((option) => sameWeekdays(option.weekdays, weekdays));
  if (preset?.key === 'everyday') return 'every day';
  if (preset?.key === 'weekdays') return 'every weekday (Mon–Fri)';
  if (preset?.key === 'weekends') return 'every Saturday and Sunday';
  return WEEKDAY_LABELS
    .filter((weekday) => weekdays.includes(weekday.value))
    .map((weekday) => weekday.label.slice(0, 3))
    .join(', ');
};

/** A template is a repeating schedule when it is running or paused (not a one-time template). */
export const isRepeatingSchedule = (template: { active?: boolean; paused?: boolean }) =>
  template.active === true || template.paused === true;

/**
 * The next time a schedule should make a chore, skipping days that already have
 * a chore from this schedule the kid finished or turned in (so it is never overwritten).
 */
export const nextOpenScheduledDate = (
  schedule: ChoreSchedule,
  from: Date,
  takenDateKeys: Set<string>
) => {
  let candidate = nextScheduledDate(schedule, from);
  for (let guard = 0; candidate && guard < 30 && takenDateKeys.has(dateKey(candidate)); guard += 1) {
    candidate = nextScheduledDate(schedule, candidate, false);
  }
  return candidate;
};
