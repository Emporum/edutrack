import { z } from "zod";

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * True only for a REAL calendar date written as YYYY-MM-DD. Deliberately does not use
 * `Date.parse`/`new Date`: JavaScript silently rolls "2026-02-30" and "2026-02-29" over
 * into March, so a Date-based check accepts dates that do not exist. Checked by hand:
 * month 1–12, day 1–(days in that month, leap years included), year ≥ 1 (PostgreSQL has
 * no year 0).
 */
export function isRealCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/**
 * Strict YYYY-MM-DD date string that must also be a real calendar date. Used for both API
 * query params (export, attendance, sessions) and form fields so a malformed or impossible
 * value is rejected with a clean Zod error instead of a raw Postgres type-cast error
 * reaching the client.
 */
export const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Must be a valid date (YYYY-MM-DD)")
  .refine(isRealCalendarDate, "Must be a real calendar date (YYYY-MM-DD)");
