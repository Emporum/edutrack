import { isRealCalendarDate } from "@/lib/validations/dateString";

/**
 * THE teaching calendar. Every "what day is it" / "which weekend is this" / "is this date in
 * the future" decision in EduTrack is made in the NGO's timezone, never UTC, never the
 * browser's or server's local zone, and never the database session zone. The database
 * counterpart is `teaching_today()` / `teaching_date_of()` (migration 015); both must agree.
 *
 * All calendar arithmetic below works on plain "YYYY-MM-DD" strings through UTC math, so it is
 * independent of the process timezone and of DST. Functions that need "now" take it as a
 * parameter (default: the real clock) so boundary behaviour can be tested deterministically.
 */
export const TEACHING_TIME_ZONE = "Asia/Kolkata";

/**
 * IST is a fixed +05:30 offset with no daylight saving. Used only to turn a teaching DATE into
 * the instant that date starts (for timestamp range queries). `scripts/check-teaching-calendar.ts`
 * asserts this constant agrees with the Intl-derived zone at the day boundary.
 */
const TEACHING_UTC_OFFSET = "+05:30";

const DAY_MS = 86_400_000;

const partsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TEACHING_TIME_ZONE,
  calendar: "gregory",
  numberingSystem: "latn",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The teaching-calendar date (YYYY-MM-DD) of an instant. */
export function teachingDateOf(instant: Date | string | number): string {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) throw new RangeError("Invalid instant");
  const parts = partsFormatter.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Today's teaching-calendar date. `now` is injectable for tests. */
export function teachingToday(now: Date = new Date()): string {
  return teachingDateOf(now);
}

function parts(date: string): [number, number, number] {
  if (!isRealCalendarDate(date)) throw new RangeError(`Not a real calendar date: ${date}`);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return [y, m, d];
}

function utcMs(date: string): number {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d);
}

/** `date` shifted by whole calendar days (negative = earlier). Pure string-in, string-out. */
export function addCalendarDays(date: string, days: number): string {
  return new Date(utcMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday, of the calendar date itself. */
export function weekdayOf(date: string): number {
  return new Date(utcMs(date)).getUTCDay();
}

/** First day of the week containing `date` (default week starts Sunday, as before). */
export function startOfWeekOf(date: string, weekStartsOn = 0): string {
  return addCalendarDays(date, -((weekdayOf(date) - weekStartsOn + 7) % 7));
}

/** `date` itself when it is a Saturday, otherwise the Saturday before it. */
export function latestSaturdayOnOrBefore(date: string): string {
  return addCalendarDays(date, -((weekdayOf(date) - 6 + 7) % 7));
}

/**
 * The weekend (Saturday + Sunday) a coverage report is about: the explicit Saturday if one was
 * given, otherwise the most recent Saturday on/before today in the teaching calendar.
 */
export function resolveWeekendRange(referenceSaturday?: string, now: Date = new Date()): { start: string; end: string } {
  const start = referenceSaturday ?? latestSaturdayOnOrBefore(teachingToday(now));
  parts(start);
  return { start, end: addCalendarDays(start, 1) };
}

/** The instant a teaching date begins (00:00 IST), for timestamp range filters. */
export function teachingDayStart(date: string): Date {
  parts(date);
  return new Date(`${date}T00:00:00${TEACHING_UTC_OFFSET}`);
}

/**
 * A local-time Date at noon of the calendar date — ONLY for handing a calendar date to a
 * display formatter (date-fns `format`). Noon keeps the printed day correct in any timezone.
 */
export function calendarDateToLocalNoon(date: string): Date {
  const [y, m, d] = parts(date);
  return new Date(y, m - 1, d, 12);
}

/** Display date (e.g. "11/8/2026") of an instant, in the teaching calendar rather than the viewer's/server's zone. */
export function formatTeachingLocaleDate(instant: Date | string | number): string {
  return new Date(instant).toLocaleDateString("en-US", { timeZone: TEACHING_TIME_ZONE });
}
