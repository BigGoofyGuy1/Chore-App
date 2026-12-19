const DEFAULT_TIMEZONE = "America/Chicago";

function getTimeZoneParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

function zonedDateTimeToDate(year, month, day, hour, minute, timeZone) {
  const desiredUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = desiredUtc;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = getTimeZoneParts(new Date(guess), timeZone);
    const representedUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      0,
      0
    );
    guess -= representedUtc - desiredUtc;
  }

  return new Date(guess);
}

function nextTemplateDueAt(schedule, afterDate) {
  const weekdays = new Set(Array.isArray(schedule?.weekdays) ? schedule.weekdays : []);
  if (!weekdays.size) return null;

  const timeZone = schedule.timezone || DEFAULT_TIMEZONE;
  const localParts = getTimeZoneParts(afterDate, timeZone);
  const localDay = new Date(Date.UTC(localParts.year, localParts.month - 1, localParts.day));

  for (let offset = 0; offset < 14; offset += 1) {
    const candidateDay = new Date(localDay.getTime());
    candidateDay.setUTCDate(candidateDay.getUTCDate() + offset);
    if (!weekdays.has(candidateDay.getUTCDay())) continue;
    const candidate = zonedDateTimeToDate(
      candidateDay.getUTCFullYear(),
      candidateDay.getUTCMonth() + 1,
      candidateDay.getUTCDate(),
      Number(schedule.hour) || 0,
      Number(schedule.minute) || 0,
      timeZone
    );
    if (candidate.getTime() > afterDate.getTime()) return candidate;
  }

  return null;
}

function templateDateKey(date, timeZone) {
  const parts = getTimeZoneParts(date, timeZone || DEFAULT_TIMEZONE);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

// Kids get schedule-made chores at 7 AM family time, or at the due time if earlier.
const SCHEDULED_CHORE_NOTIFY_HOUR = 7;

function morningOf(date, timeZone) {
  const tz = timeZone || DEFAULT_TIMEZONE;
  const parts = getTimeZoneParts(date, tz);
  return zonedDateTimeToDate(parts.year, parts.month, parts.day, SCHEDULED_CHORE_NOTIFY_HOUR, 0, tz);
}

function scheduledChoreNotifyAt(dayDate, dueAt, timeZone) {
  const morning = morningOf(dayDate, timeZone);
  if (dueAt instanceof Date && !Number.isNaN(dueAt.getTime()) && dueAt.getTime() < morning.getTime()) {
    return dueAt;
  }
  return morning;
}

Object.assign(module.exports, { DEFAULT_TIMEZONE, nextTemplateDueAt, scheduledChoreNotifyAt, templateDateKey });
