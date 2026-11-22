// Run: npx tsx scripts/check-session-repository.ts — begin() conflict handling, with a stub client.
import { sessionRepository, isOpenSessionConflict } from "../lib/repositories/sessionRepository";
import { asBusinessRuleError } from "../lib/api/errors";

let fail = 0;
const eq = async (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

type R = { data: unknown; error: unknown };
function stub(insertResult: R, rereadResult: R) {
  const calls: string[] = [];
  const client = {
    from() {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit"]) q[m] = (...a: unknown[]) => { calls.push(`${m}(${a.join(",")})`); return q; };
      q.insert = (row: unknown) => { calls.push(`insert ${JSON.stringify(row)}`); return q; };
      q.single = () => Promise.resolve(insertResult);
      q.maybeSingle = () => Promise.resolve(rereadResult);
      return q;
    },
  };
  return { client: client as never, calls };
}
const S = "00000000-0000-4000-8000-0000000000a1";
const V = "00000000-0000-4000-8000-0000000000b1";
const open = { id: "sess-1", student_id: S, volunteer_id: V, status: "in_progress", session_date: "2026-11-07" };
const conflict = { code: "23505", message: 'duplicate key value violates unique constraint "uq_sessions_open"' };

(async () => {
  await eq("conflict detector: uq_sessions_open", isOpenSessionConflict(conflict), true);
  await eq("conflict detector ignores other unique violations", isOpenSessionConflict({ code: "23505", message: 'violates unique constraint "students_pkey"' }), false);

  let t = stub({ data: open, error: null }, { data: null, error: null });
  let r = await sessionRepository.begin(t.client, V, { student_id: S });
  await eq("normal start returns the new session, alreadyOpen=false", r, { session: open, alreadyOpen: false });

  t = stub({ data: null, error: conflict }, { data: open, error: null });
  r = await sessionRepository.begin(t.client, V, { student_id: S, session_date: "2026-11-07" });
  await eq("concurrent/duplicate start re-reads and returns the existing open session", r, { session: open, alreadyOpen: true });
  await eq("the re-read is scoped to this student, this volunteer and the requested date", ["eq(student_id,"+S+")", "eq(volunteer_id,"+V+")", "eq(status,in_progress)", "eq(session_date,2026-11-07)"].every((c) => t.calls.includes(c)), true);

  t = stub({ data: null, error: conflict }, { data: null, error: null });
  let err: unknown;
  try { await sessionRepository.begin(t.client, V, { student_id: S }); } catch (e) { err = e; }
  await eq("conflict with nothing to re-read becomes a readable 409", (err as { status?: number })?.status, 409);

  const rule = { code: "23514", hint: "edutrack_rule", message: "This volunteer is marked absent on 2026-11-07; correct the attendance record before logging a session." };
  t = stub({ data: null, error: rule }, { data: null, error: null });
  err = undefined;
  try { await sessionRepository.begin(t.client, V, { student_id: S }); } catch (e) { err = e; }
  await eq("a business-rule refusal is rethrown untouched (not swallowed as a conflict)", asBusinessRuleError(err)?.status, 409);

  const tfail = stub({ data: null, error: { code: "XX000", message: "boom" } }, { data: null, error: null });
  err = undefined;
  try { await sessionRepository.begin(tfail.client, V, { student_id: S }); } catch (e) { err = e; }
  await eq("unknown database errors propagate", (err as { code?: string })?.code, "XX000");

  // new trigger messages are surfaced as readable conflicts by the API error mapper
  await eq("'new session must start in progress' maps to a 409 with its text",
    asBusinessRuleError({ code: "23514", hint: "edutrack_rule", message: "A new session must start as in progress; it is completed by filing its debrief." })?.status, 409);
  await eq("'try again' (serialization) rule maps to a 409",
    asBusinessRuleError({ code: "40001", hint: "edutrack_rule", message: "Another request for this student and date was in progress; please try again." })?.status, 409);
  process.exit(fail ? 1 : 0);
})();
