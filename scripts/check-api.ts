// Run: npx tsx scripts/check-api.ts — regression checks for validation + error mapping.
import { asBusinessRuleError } from "../lib/api/errors";
import { beginSessionSchema, buildSessionDateSchema, cancelSessionSchema } from "../lib/validations/session";
import { progressSchema } from "../lib/validations/progress";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const uuid = "00000000-0000-4000-8000-000000000001";

// session date window (client-facing rule; the DB enforces the same for volunteers). The clock is
// injected (teaching calendar, Asia/Kolkata) so these never depend on the real date or hour;
// the full boundary matrix lives in scripts/check-teaching-calendar.ts.
const sessionDate = (nowIso: string, d: string) => buildSessionDateSchema(() => new Date(nowIso)).safeParse(d).success;
const NOW = "2026-11-08T06:00:00Z"; // 11:30 IST, Sunday 2026-11-08
eq("today is a valid session date", sessionDate(NOW, "2026-11-08"), true);
eq("14 days ago is valid", sessionDate(NOW, "2026-10-25"), true);
eq("16 days ago is rejected", sessionDate(NOW, "2026-10-23"), false);
eq("tomorrow is rejected", sessionDate(NOW, "2026-11-09"), false);
eq("garbage date is rejected", sessionDate(NOW, "2026-13-45"), false);

// begin / cancel schemas
eq("begin accepts a student id", beginSessionSchema.safeParse({ student_id: uuid }).success, true);
eq("begin rejects a non-uuid", beginSessionSchema.safeParse({ student_id: "x" }).success, false);
eq("cancel only accepts status=cancelled", cancelSessionSchema.safeParse({ status: "completed" }).success, false);
eq("cancel accepts a reason", cancelSessionSchema.safeParse({ status: "cancelled", cancel_reason: "student away" }).success, true);

// progress schema carries session_id
const base = { student_id: uuid, math_topic: "Fractions", math_status: "independent", effort_score: 7 };
eq("progress accepts an optional session_id", progressSchema.safeParse({ ...base, session_id: uuid }).success, true);
eq("progress still requires an effort rating", progressSchema.safeParse({ student_id: uuid, math_topic: "Fractions", math_status: "independent" }).success, false);
eq("progress rejects a malformed session_id", progressSchema.safeParse({ ...base, session_id: "nope" }).success, false);

// database rule violations -> friendly 4xx; everything else stays opaque
const rule = (code: string, message: string, hint = "edutrack_rule") => asBusinessRuleError({ code, message, hint });
eq("attendance conflict is a 409 with its message", rule("23514", "This volunteer is marked absent on 2026-11-01; correct the attendance record before logging a session."),
  { status: 409, message: "This volunteer is marked absent on 2026-11-01; correct the attendance record before logging a session." });
eq("duplicate debrief is a 409", rule("23505", "A debrief for this student on 2026-11-01 has already been filed by this volunteer.")?.status, 409);
eq("permission rule is a 403", rule("42501", "Only an admin can cancel a completed session.")?.status, 403);
eq("missing session is a 404", rule("P0002", "Session not found.")?.status, 404);
eq("live-debrief unique index maps to 409", asBusinessRuleError({ code: "23505", message: 'duplicate key value violates unique constraint "uq_progress_one_live_debrief_per_session"' })?.status, 409);
eq("unrelated DB error is NOT exposed", asBusinessRuleError({ code: "23505", message: 'duplicate key value violates unique constraint "students_pkey"' }), null);
eq("a rule-looking error without the hint is NOT exposed", rule("23514", "secret internals", "something_else"), null);
eq("non-objects are ignored", asBusinessRuleError("boom"), null);
process.exit(fail ? 1 : 0);
