// The app (src/utils/schedule.ts) and the server (functions/src/time.js) each
// work out when a schedule's next chore is due. They must always agree, or the
// app would show a different day than the server makes chores for.
// The app works in the phone's own time zone, so the schedules here use
// whatever zone the tests run in (Central on Collin's PC, which also covers
// the daylight-saving dates below).
import { nextScheduledDate } from '../src/utils/schedule';
import { ChoreSchedule, Weekday } from '../src/types';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const server = require('../functions/src/time');

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const schedules: ChoreSchedule[] = [
  { weekdays: [1, 2, 3, 4, 5] as Weekday[], hour: 7, minute: 30, timezone: zone },
  { weekdays: [0, 6] as Weekday[], hour: 18, minute: 0, timezone: zone },
  { weekdays: [3] as Weekday[], hour: 0, minute: 15, timezone: zone },
  { weekdays: [0, 1, 2, 3, 4, 5, 6] as Weekday[], hour: 23, minute: 45, timezone: zone },
];

// Ordinary days, both daylight-saving switches, and a year end.
const starts = [
  '2026-12-18T15:00:00',
  '2026-12-18T07:30:00',
  '2026-03-07T22:00:00',
  '2026-03-08T01:30:00',
  '2026-10-31T23:50:00',
  '2026-11-01T01:30:00',
  '2026-12-31T23:59:00',
].map((value) => new Date(value));

describe('app and server agree on the next due time', () => {
  schedules.forEach((schedule) => {
    starts.forEach((after) => {
      it(`${schedule.weekdays.join(',')} at ${schedule.hour}:${schedule.minute} after ${after.toString()}`, () => {
        const app = nextScheduledDate(schedule, after, false);
        const fromServer: Date | null = server.nextTemplateDueAt(schedule, after);
        expect(app?.getTime()).toBe(fromServer?.getTime());
      });
    });
  });
});
