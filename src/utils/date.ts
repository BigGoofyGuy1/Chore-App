/** "4:30 PM" */
export const formatTime = (date: Date) =>
  date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "Fri, Dec 18, 4:30 PM" */
export const formatDayTime = (date: Date) =>
  date.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** "Dec 18, 4:30 PM" */
export const formatDateTime = (date: Date) =>
  date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export type ChoreDateScope = 'today' | 'week';

export const toDate = (value: unknown): Date | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (value && typeof value === 'object' && 'toDate' in value) {
    const toDateValue = (value as { toDate?: unknown }).toDate;
    if (typeof toDateValue === 'function') {
      const converted = toDateValue.call(value);
      return converted instanceof Date && !Number.isNaN(converted.getTime()) ? converted : null;
    }
  }

  return null;
};

export const isDueInScope = (
  dueAt: unknown,
  scope: ChoreDateScope,
  now: Date = new Date()
) => {
  const dueDate = toDate(dueAt);
  if (!dueDate) return true;

  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() + (scope === 'today' ? 1 : 7));

  // Include overdue work and use an exclusive upper bound for stable day boundaries.
  return dueDate.getTime() < end.getTime();
};
