const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Returns true if year/month/day name a real calendar date. */
function isRealDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Returns true for a real "YYYY-MM-DDTHH:MM:SS+06:00" timestamp string. */
export function isValidTs(value) {
  const match = typeof value === 'string' && TS_RE.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return isRealDate(year, month, day) && hour <= 23 && minute <= 59 && second <= 59;
}

/** Returns true for a real "YYYY-MM-DD" date string. */
export function isValidDate(value) {
  const match = typeof value === 'string' && DATE_RE.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  return isRealDate(year, month, day);
}

/** Converts a timestamp string to epoch seconds. */
export function toEpochSeconds(ts) {
  return Date.parse(ts) / 1000;
}

/** Returns the hour (0-23) a Dhaka clock showed; timestamps are already +06:00. */
export function dhakaHour(ts) {
  return Number(ts.slice(11, 13));
}

/** Returns the Dhaka date-and-hour bucket of a timestamp, e.g. "2026-12-10T23". */
export function hourBucket(ts) {
  return ts.slice(0, 13);
}

/** Returns whole calendar days from a "YYYY-MM-DD" date to the date of a timestamp. */
export function daysBetween(date, ts) {
  const utc = (day) => Date.parse(`${day}T00:00:00Z`);
  return (utc(ts.slice(0, 10)) - utc(date)) / MS_PER_DAY;
}

/** Returns full minutes between two epoch-second instants, rounded down. */
export function minutesBetween(earlier, later) {
  return Math.floor((later - earlier) / 60);
}
