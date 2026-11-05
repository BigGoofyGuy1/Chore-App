import { CalendarEvent, Routine, RoutineTimeOfDay } from '../types';
import { toDate } from './date';
import { dateKey, startOfWeek } from './schedule';

export type CalendarOccurrence = {
  event: CalendarEvent;
  key: string;
  start: Date;
  end: Date;
};

export const ROUTINE_TIME_LABELS: Record<RoutineTimeOfDay, string> = {
  morning: 'Morning',
  after_school: 'After school',
  evening: 'Evening',
  bedtime: 'Bedtime',
};

export const EVENT_CATEGORY_COLORS: Record<string, string> = {
  activity: '#2563EB',
  school: '#7C3AED',
  sports: '#059669',
  appointment: '#D97706',
  family: '#DB2777',
  other: '#64748B',
};

export const startOfDay = (value: Date) => {
  const result = new Date(value.getTime());
  result.setHours(0, 0, 0, 0);
  return result;
};

export const addDays = (value: Date, days: number) => {
  const result = new Date(value.getTime());
  result.setDate(result.getDate() + days);
  return result;
};

export const startOfMonthGrid = (value: Date) => {
  const first = new Date(value.getFullYear(), value.getMonth(), 1);
  return startOfWeek(first);
};

export const isRoutineScheduledForDate = (routine: Routine, value: Date) =>
  routine.active && routine.weekdays.includes(value.getDay() as Routine['weekdays'][number]);

export const parseLocalDateTime = (dateText: string, timeText: string) => {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText.trim());
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(timeText.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;

  const result = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    result.getFullYear() !== year ||
    result.getMonth() !== month - 1 ||
    result.getDate() !== day
  ) return null;
  return result;
};

const monthlyOccurrence = (anchor: Date, monthOffset: number) => {
  const year = anchor.getFullYear();
  const month = anchor.getMonth() + monthOffset;
  const candidate = new Date(
    year,
    month,
    anchor.getDate(),
    anchor.getHours(),
    anchor.getMinutes(),
    anchor.getSeconds(),
    anchor.getMilliseconds()
  );
  const expected = new Date(year, month, 1);
  return candidate.getMonth() === expected.getMonth() ? candidate : null;
};

export const eventOccurrencesBetween = (
  event: CalendarEvent,
  rangeStart: Date,
  rangeEnd: Date
): CalendarOccurrence[] => {
  const originalStart = toDate(event.startAt);
  const originalEnd = toDate(event.endAt);
  if (!originalStart || !originalEnd || originalEnd < originalStart || rangeEnd <= rangeStart) return [];

  const duration = originalEnd.getTime() - originalStart.getTime();
  const occurrences: CalendarOccurrence[] = [];
  const addOccurrence = (start: Date) => {
    const end = new Date(start.getTime() + duration);
    if (start < rangeEnd && end > rangeStart) {
      occurrences.push({ event, key: `${event.id}-${start.getTime()}`, start, end });
    }
  };

  if (event.repeat === 'none') {
    addOccurrence(originalStart);
    return occurrences;
  }

  const stepDays = event.repeat === 'daily' ? 1 : event.repeat === 'weekly' ? 7 : null;
  if (stepDays) {
    const stepMs = stepDays * 24 * 60 * 60 * 1000;
    const offset = Math.max(0, Math.floor((rangeStart.getTime() - originalStart.getTime()) / stepMs) - 1);
    let cursor = addDays(originalStart, offset * stepDays);
    for (let index = 0; index < 400 && cursor < rangeEnd; index += 1) {
      addOccurrence(cursor);
      cursor = addDays(cursor, stepDays);
    }
    return occurrences.sort((left, right) => left.start.getTime() - right.start.getTime());
  }

  const monthDifference = Math.max(
    0,
    (rangeStart.getFullYear() - originalStart.getFullYear()) * 12 +
      rangeStart.getMonth() - originalStart.getMonth() - 1
  );
  for (let offset = monthDifference; offset < monthDifference + 240; offset += 1) {
    const cursor = monthlyOccurrence(originalStart, offset);
    if (!cursor) continue;
    if (cursor >= rangeEnd) break;
    addOccurrence(cursor);
  }
  return occurrences.sort((left, right) => left.start.getTime() - right.start.getTime());
};

export const occurrencesForDay = (events: CalendarEvent[], value: Date) => {
  const dayStart = startOfDay(value);
  const dayEnd = addDays(dayStart, 1);
  return events
    .flatMap((event) => eventOccurrencesBetween(event, dayStart, dayEnd))
    .sort((left, right) => left.start.getTime() - right.start.getTime());
};

export const formatEventTime = (occurrence: CalendarOccurrence) => {
  if (occurrence.event.allDay) return 'All day';
  return occurrence.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

export const completionDocumentId = (routineId: string, memberUid: string, value: Date) =>
  `${routineId}_${memberUid}_${dateKey(value)}`;
