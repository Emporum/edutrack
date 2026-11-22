// Run: npx tsx scripts/check-dates.ts — strict calendar-date validation (Phase 1.1).
import { isRealCalendarDate, dateStringSchema } from "../lib/validations/dateString";
import { buildSessionDateSchema, beginSessionSchema } from "../lib/validations/session";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// --- Feb 29: leap vs non-leap (century rule included)
for (const d of ["2024-02-29", "2028-02-29", "2000-02-29"]) eq(`${d} (leap year) is valid`, isRealCalendarDate(d), true);
for (const d of ["2026-02-29", "2025-02-29", "1900-02-29", "2100-02-29"]) eq(`${d} (not a leap year) is rejected`, isRealCalendarDate(d), false);
// --- Feb 30 / 31 in leap and non-leap years
for (const d of ["2026-02-30", "2028-02-30", "2026-02-31", "2028-02-31"]) eq(`${d} is rejected`, isRealCalendarDate(d), false);
// --- invalid months
for (const d of ["2026-00-10", "2026-13-01", "2026-99-01"]) eq(`${d} (invalid month) is rejected`, isRealCalendarDate(d), false);
// --- invalid day values
for (const d of ["2026-01-00", "2026-01-32", "2026-04-31", "2026-06-31", "2026-09-31", "2026-11-31", "2026-03-99"]) eq(`${d} (invalid day) is rejected`, isRealCalendarDate(d), false);
// --- format problems and year 0
for (const d of ["2026-1-5", "26-01-05", "2026/01/05", "", "2026-01-05T00:00:00Z", "0000-01-01"]) eq(`${JSON.stringify(d)} (bad format / year 0) is rejected`, isRealCalendarDate(d), false);
// --- real boundary dates
for (const d of ["2026-01-31", "2026-04-30", "2026-12-31", "2026-02-28", "2024-12-31", "0001-01-01"]) eq(`${d} is valid`, isRealCalendarDate(d), true);

// --- exhaustive: every date this library accepts really round-trips through UTC; every month length is right
let bad = 0;
for (let y = 1999; y <= 2101; y++) {
  for (let m = 1; m <= 12; m++) {
    const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let d = 1; d <= 31; d++) {
      const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (isRealCalendarDate(s) !== (d <= len)) bad++;
    }
  }
}
eq("exhaustive check 1999–2101: validator agrees with the real calendar for every y/m/d", bad, 0);

// --- shared schema rejects them and says WHY (the first issue is the calendar one)
const msg = (s: string) => {
  const r = dateStringSchema.safeParse(s);
  return r.success ? "ok" : r.error.issues[0]?.message;
};
eq("schema message for Feb 30", msg("2026-02-30"), "Must be a real calendar date (YYYY-MM-DD)");
eq("schema message for bad format", msg("hello"), "Must be a valid date (YYYY-MM-DD)");

// --- session window with an injected clock (boundaries match the database: today and today-14 allowed)
const at = (iso: string) => buildSessionDateSchema(() => new Date(iso));
const first = (schema: ReturnType<typeof at>, s: string) => {
  const r = schema.safeParse(s);
  return r.success ? "ok" : r.error.issues[0]?.message;
};
const mar2028 = at("2028-03-05T12:00:00Z");
eq("leap day 2028-02-29 is accepted when it is within the window", first(mar2028, "2028-02-29"), "ok");
const mar2026 = at("2026-03-05T12:00:00Z");
eq("2026-02-29 is rejected as a non-existent date (not as 'too old')", first(mar2026, "2026-02-29"), "Must be a real calendar date (YYYY-MM-DD)");
eq("2026-02-30 is rejected as a non-existent date", first(mar2026, "2026-02-30"), "Must be a real calendar date (YYYY-MM-DD)");
eq("2026-02-31 is rejected as a non-existent date", first(mar2026, "2026-02-31"), "Must be a real calendar date (YYYY-MM-DD)");
eq("2026-13-01 is rejected as a non-existent date", first(mar2026, "2026-13-01"), "Must be a real calendar date (YYYY-MM-DD)");
eq("2026-02-32 is rejected as a non-existent date", first(mar2026, "2026-02-32"), "Must be a real calendar date (YYYY-MM-DD)");
eq("today is accepted", first(mar2026, "2026-03-05"), "ok");
eq("today-14 (2026-02-19) is accepted", first(mar2026, "2026-02-19"), "ok");
eq("today-15 (2026-02-18) is rejected", first(mar2026, "2026-02-18"), "Session date can be at most 14 days ago");
eq("tomorrow is rejected", first(mar2026, "2026-03-06"), "Session date cannot be in the future");
eq("window crosses a month boundary correctly (2026-03-01 clock, 2026-02-15 ok)", first(at("2026-03-01T00:00:00Z"), "2026-02-15"), "ok");
eq("window crosses a year boundary correctly (2026-01-05 clock, 2025-12-22 ok)", first(at("2026-01-05T00:00:00Z"), "2025-12-22"), "ok");
eq("window crosses a year boundary correctly (2026-01-05 clock, 2025-12-21 rejected)", first(at("2026-01-05T00:00:00Z"), "2025-12-21"), "Session date can be at most 14 days ago");

// --- API-facing schema
eq("begin-session rejects an impossible date", beginSessionSchema.safeParse({ student_id: "00000000-0000-4000-8000-000000000001", session_date: "2026-02-30" }).success, false);
process.exit(fail ? 1 : 0);
