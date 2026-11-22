// Run: npx tsx scripts/check-teaching-calendar.ts
// Teaching-calendar (Asia/Kolkata) boundary tests. Every instant is injected — nothing here
// reads the real clock, sleeps, or depends on today's date. `npm test` runs this file under
// several process timezones; the results must be identical in all of them.
import {
  TEACHING_TIME_ZONE, teachingDateOf, teachingToday, addCalendarDays, daysBetween, weekdayOf,
  startOfWeekOf, latestSaturdayOnOrBefore, resolveWeekendRange, teachingDayStart, calendarDateToLocalNoon,
  formatTeachingLocaleDate,
} from "../lib/utils/teachingCalendar";
import { buildSessionDateSchema } from "../lib/validations/session";
import { isBirthdayUpcoming } from "../lib/utils";
import { analyticsRepository } from "../lib/repositories/analyticsRepository";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const at = (iso: string) => new Date(iso);
const utcDate = (iso: string) => iso.slice(0, 10);
console.log(`# process timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone} (TZ=${process.env.TZ ?? "unset"}); teaching zone: ${TEACHING_TIME_ZONE}`);

// ---- 1. The IST day boundary, instant by instant (2026-11-07/08)
const B: [string, string, string][] = [
  ["2026-11-07T18:29:59Z", "2026-11-07", "23:59:59 IST, Nov 7 — still Nov 7"],
  ["2026-11-07T18:30:00Z", "2026-11-08", "00:00 IST, Nov 8 (midnight IST)"],
  ["2026-11-07T19:00:00Z", "2026-11-08", "00:30 IST, Nov 8 (UTC is still Nov 7)"],
  ["2026-11-07T23:59:00Z", "2026-11-08", "05:29 IST, Nov 8 (UTC is still Nov 7)"],
  ["2026-11-08T00:00:00Z", "2026-11-08", "05:30 IST, Nov 8 (UTC has just caught up)"],
  ["2026-11-08T12:00:00Z", "2026-11-08", "17:30 IST, Nov 8"],
  ["2026-11-08T18:29:59Z", "2026-11-08", "23:59:59 IST, Nov 8"],
  ["2026-11-08T18:30:00Z", "2026-11-09", "00:00 IST, Nov 9"],
];
for (const [iso, want, label] of B) eq(`teachingToday ${iso} -> ${want}  (${label})`, teachingToday(at(iso)), want);
// UTC and IST disagree exactly between 18:30Z and 24:00Z — this is the original bug window
for (const iso of ["2026-11-07T18:30:00Z", "2026-11-07T19:00:00Z", "2026-11-07T23:59:00Z"]) {
  eq(`UTC date and teaching date differ at ${iso}`, utcDate(iso) !== teachingToday(at(iso)), true);
}
eq("UTC date and teaching date agree at 05:30 IST", utcDate("2026-11-08T00:00:00Z"), teachingToday(at("2026-11-08T00:00:00Z")));

// ---- 2. Month / year / leap boundaries seen from IST
const L: [string, string][] = [
  ["2028-02-28T18:30:00Z", "2028-02-29"], ["2028-02-29T18:30:00Z", "2028-03-01"],
  ["2027-02-28T18:30:00Z", "2027-03-01"], ["2100-02-28T18:30:00Z", "2100-03-01"],
  ["2000-02-28T18:30:00Z", "2000-02-29"], ["2026-12-31T18:30:00Z", "2027-01-01"],
  ["2026-12-31T18:29:59Z", "2026-12-31"], ["2026-04-30T18:30:00Z", "2026-05-01"],
];
for (const [iso, want] of L) eq(`teachingToday ${iso} -> ${want}`, teachingToday(at(iso)), want);

// ---- 3. The day-start instant is consistent with the Intl-derived zone (guards the +05:30 constant)
for (const d of ["2026-11-08", "2028-02-29", "2027-03-01", "2026-01-01", "2026-12-31"]) {
  const start = teachingDayStart(d);
  eq(`${d}: its start instant is on that date`, teachingDateOf(start), d);
  eq(`${d}: 1 ms earlier is the previous date`, teachingDateOf(new Date(start.getTime() - 1)), addCalendarDays(d, -1));
}

// ---- 4. Calendar arithmetic is pure and timezone/DST independent
eq("add 1 day across a month end", addCalendarDays("2026-01-31", 1), "2026-02-01");
eq("add 1 day across a leap Feb", addCalendarDays("2028-02-28", 1), "2028-02-29");
eq("add 1 day across a non-leap Feb", addCalendarDays("2027-02-28", 1), "2027-03-01");
eq("subtract across a year start", addCalendarDays("2026-01-01", -1), "2025-12-31");
eq("subtract 14 days across a month", addCalendarDays("2026-03-05", -14), "2026-02-19");
eq("add 0", addCalendarDays("2026-11-08", 0), "2026-11-08");
eq("add 366 across a leap year", addCalendarDays("2027-02-28", -365), "2026-02-28");
eq("daysBetween forward", daysBetween("2026-11-01", "2026-11-08"), 7);
eq("daysBetween backward", daysBetween("2026-11-08", "2026-11-01"), -7);
eq("daysBetween across a leap day", daysBetween("2028-02-28", "2028-03-01"), 2);
let threw = false; try { addCalendarDays("2026-02-30", 1); } catch { threw = true; }
eq("invalid calendar date throws instead of rolling over", threw, true);
eq("2026-11-07 is a Saturday", weekdayOf("2026-11-07"), 6);
eq("2026-11-08 is a Sunday", weekdayOf("2026-11-08"), 0);
eq("week starts Sunday: Sat 11-07 -> Sun 11-01", startOfWeekOf("2026-11-07"), "2026-11-01");
eq("week starts Sunday: Sun 11-08 -> itself", startOfWeekOf("2026-11-08"), "2026-11-08");
eq("latest Saturday: Saturday itself", latestSaturdayOnOrBefore("2026-11-07"), "2026-11-07");
eq("latest Saturday: Sunday", latestSaturdayOnOrBefore("2026-11-08"), "2026-11-07");
eq("latest Saturday: Friday", latestSaturdayOnOrBefore("2026-11-13"), "2026-11-07");
eq("display noon keeps the printed day", [calendarDateToLocalNoon("2026-11-08").getFullYear(), calendarDateToLocalNoon("2026-11-08").getMonth(), calendarDateToLocalNoon("2026-11-08").getDate()], [2026, 10, 8]);

// ---- 5. Weekend resolution (coverage default)
eq("Sat 23:30 IST -> that Saturday", resolveWeekendRange(undefined, at("2026-11-07T18:00:00Z")), { start: "2026-11-07", end: "2026-11-08" });
eq("Sun 00:30 IST -> the Saturday just gone", resolveWeekendRange(undefined, at("2026-11-07T19:00:00Z")), { start: "2026-11-07", end: "2026-11-08" });
eq("Sat 00:30 IST (UTC still Fri) -> THIS Saturday, not last week's", resolveWeekendRange(undefined, at("2026-11-13T19:00:00Z")), { start: "2026-11-14", end: "2026-11-15" });
eq("Mon -> previous Saturday", resolveWeekendRange(undefined, at("2026-11-09T06:00:00Z")), { start: "2026-11-07", end: "2026-11-08" });
eq("explicit Saturday wins over the clock", resolveWeekendRange("2026-10-31", at("2026-11-13T19:00:00Z")), { start: "2026-10-31", end: "2026-11-01" });

// ---- 6. Session date window (volunteer rule), injected clock
const win = (iso: string) => buildSessionDateSchema(() => at(iso));
const check = (iso: string, d: string) => { const r = win(iso).safeParse(d); return r.success ? "ok" : r.error.issues[0]?.message; };
const FUT = "Session date cannot be in the future", OLD = "Session date can be at most 14 days ago";
eq("00:30 IST Nov 8: logging Nov 8 is allowed (UTC-based code called it 'future')", check("2026-11-07T19:00:00Z", "2026-11-08"), "ok");
eq("00:30 IST Nov 8: Nov 9 is the future", check("2026-11-07T19:00:00Z", "2026-11-09"), FUT);
eq("00:30 IST Nov 8: today-14 (Oct 25) allowed", check("2026-11-07T19:00:00Z", "2026-10-25"), "ok");
eq("00:30 IST Nov 8: today-15 (Oct 24) refused", check("2026-11-07T19:00:00Z", "2026-10-24"), OLD);
eq("23:59:59 IST Nov 7: Nov 8 is still the future", check("2026-11-07T18:29:59Z", "2026-11-08"), FUT);
eq("23:59:59 IST Nov 7: Nov 7 allowed", check("2026-11-07T18:29:59Z", "2026-11-07"), "ok");
eq("00:00 IST Nov 8 exactly: Nov 8 allowed", check("2026-11-07T18:30:00Z", "2026-11-08"), "ok");
eq("00:00 IST Nov 8 exactly: today-14 is Oct 25 (Oct 24 refused)", [check("2026-11-07T18:30:00Z", "2026-10-25"), check("2026-11-07T18:30:00Z", "2026-10-24")], ["ok", OLD]);
eq("05:29 IST Nov 8: Nov 8 allowed, Nov 9 future", [check("2026-11-07T23:59:00Z", "2026-11-08"), check("2026-11-07T23:59:00Z", "2026-11-09")], ["ok", FUT]);
eq("05:30 IST Nov 8: Nov 8 allowed, Nov 9 future", [check("2026-11-08T00:00:00Z", "2026-11-08"), check("2026-11-08T00:00:00Z", "2026-11-09")], ["ok", FUT]);
eq("23:59 IST Nov 8: Nov 8 allowed, Nov 9 future", [check("2026-11-08T18:29:00Z", "2026-11-08"), check("2026-11-08T18:29:00Z", "2026-11-09")], ["ok", FUT]);
eq("leap day inside the window (clock 2028-03-05 IST)", check("2028-03-05T06:00:00Z", "2028-02-29"), "ok");
eq("Feb 29 of a non-leap year is not a date, whatever the clock", check("2026-03-05T06:00:00Z", "2026-02-29"), "Must be a real calendar date (YYYY-MM-DD)");
eq("Feb 30 is not a date, whatever the clock", check("2026-03-05T06:00:00Z", "2026-02-30"), "Must be a real calendar date (YYYY-MM-DD)");
eq("window across a year boundary seen from IST (00:30 IST 2027-01-01: Dec 18 ok, Dec 17 refused)", [check("2026-12-31T19:00:00Z", "2026-12-18"), check("2026-12-31T19:00:00Z", "2026-12-17")], ["ok", OLD]);
eq("garbage input is rejected, never throws", check("2026-11-08T06:00:00Z", "hello"), "Must be a valid date (YYYY-MM-DD)");

// ---- 7. Session / debrief default date == teachingToday (the API default is `teachingToday()`)
for (const [iso, want] of B) eq(`default session date at ${iso}`, teachingToday(at(iso)), want);

// ---- 8. Birthday window uses the teaching day
eq("birthday today (Nov 8) is upcoming at 00:30 IST", isBirthdayUpcoming("1990-11-08", 1, at("2026-11-07T19:00:00Z")), true);
eq("birthday Nov 7 is NOT in a 1-day window at 00:30 IST Nov 8", isBirthdayUpcoming("1990-11-07", 1, at("2026-11-07T19:00:00Z")), false);
eq("birthday Nov 8 is NOT today at 23:59 IST Nov 7", isBirthdayUpcoming("1990-11-08", 1, at("2026-11-07T18:29:59Z")), false);
eq("birthday on Feb 29 found across a leap-year window", isBirthdayUpcoming("2000-02-29", 3, at("2028-02-27T06:00:00Z")), true);

// ---- 9. Display date of an instant is the teaching date
eq("export date of 00:30 IST Nov 8", formatTeachingLocaleDate("2026-11-07T19:00:00Z"), "11/8/2026");
eq("export date of 23:59 IST Nov 7", formatTeachingLocaleDate("2026-11-07T18:29:59Z"), "11/7/2026");

// ---- 10. Analytics with a stub client + injected clock
function stub(tables: Record<string, { data: unknown; error: null }>) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  return {
    calls,
    client: {
      from(table: string) {
        const q: Record<string, unknown> = {};
        for (const m of ["select", "neq", "eq", "order", "gte", "lte", "in"]) q[m] = (...args: unknown[]) => { calls.push({ table, op: m, args }); return q; };
        q.then = (resolve: (v: unknown) => unknown) => resolve(tables[table]);
        return q;
      },
    } as never,
  };
}
(async () => {
{
  // a debrief filed at 00:30 IST Sunday Nov 8 must count in the week starting Sun Nov 8, not Nov 1
  const s = stub({ progress: { data: [{ created_at: "2026-11-07T19:00:00Z" }, { created_at: "2026-11-07T18:00:00Z" }], error: null } });
  const pts = await analyticsRepository.weeklyProgress(s.client, 3, at("2026-11-08T06:00:00Z"));
  eq("weekly buckets: weeks are Sundays in IST", pts.map((p) => p.week), ["Oct 25", "Nov 1", "Nov 8"]);
  eq("weekly buckets: 23:30 IST Sat -> week of Nov 1; 00:30 IST Sun -> week of Nov 8", pts.map((p) => p.updates), [0, 1, 1]);
  const gte = s.calls.find((c) => c.op === "gte");
  eq("weekly query starts at 00:00 IST of the first week", gte?.args[1], new Date("2026-10-25T00:00:00+05:30").toISOString());
}
{
  const s = stub({ students: { data: [], error: null }, progress: { data: [], error: null } });
  const cov = await analyticsRepository.weekendCoverage(s.client, undefined, at("2026-11-13T19:00:00Z"));
  eq("coverage default at 00:30 IST Saturday is that Saturday", [cov.weekendStart, cov.weekendEnd], ["2026-11-14", "2026-11-15"]);
  const rng = s.calls.filter((c) => c.table === "progress" && (c.op === "gte" || c.op === "lte")).map((c) => c.args);
  eq("coverage queries session_date by those exact dates", rng, [["session_date", "2026-11-14"], ["session_date", "2026-11-15"]]);
}
process.exit(fail ? 1 : 0);
})();
