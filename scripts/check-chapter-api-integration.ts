// Run via: bash scripts/run-chapter-integration.sh   (starts PostgREST in front of a throwaway database)
// Exercises the REAL repository code (lib/repositories/chapterRepository.ts, lib/orgContext.ts) over HTTP, as
// different signed-in users, against the real schema + RLS. It checks what unit tests cannot: that the RPC argument
// shapes, JSON number handling and error codes the app relies on behave exactly as the application code expects.
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chapterRepository } from "../lib/repositories/chapterRepository";
import { loadOrgContext } from "../lib/orgContext";
import { asBusinessRuleError } from "../lib/api/errors";
import { volunteerRepository } from "../lib/repositories/volunteerRepository";
import type { Database } from "../lib/types/database";

const URL_ = process.env.POSTGREST_URL ?? "http://127.0.0.1:3111";
const SECRET = process.env.PGRST_JWT_SECRET ?? "test-secret-test-secret-test-secret-123";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(sub: string | null, role: "authenticated" | "anon") {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ ...(sub ? { sub } : {}), role, exp: Math.floor(Date.now() / 1000) + 3600 });
  const sig = crypto.createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
const as = (sub: string | null) =>
  createClient<Database>(URL_, "anon-key-unused", {
    // Supabase serves PostgREST under /rest/v1; a bare PostgREST serves it at the root.
    global: { headers: { Authorization: `Bearer ${jwt(sub, sub ? "authenticated" : "anon")}` }, fetch: (input, init) => fetch(String(input).replace("/rest/v1", ""), init) },
    auth: { persistSession: false },
  });
const U = (n: number) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2, "0")}`;
const L = U(1), A1 = U(2), VA = U(3), B1 = U(4), VB = U(5);

let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (!cond) fail++;
  console.log(cond ? "PASS" : "FAIL", name, cond ? "" : extra);
};
const rejects = async (name: string, p: Promise<unknown>, want: { code?: string; status?: number; msg?: string }) => {
  try {
    await p;
    ok(name, false, "(no error)");
  } catch (e) {
    const err = e as { code?: string; message?: string };
    const rule = asBusinessRuleError(err);
    // An ApiError (thrown by our own code) carries its status; a database error is mapped by asBusinessRuleError.
    const status = (e as { status?: number }).status ?? rule?.status;
    const good = (!want.code || err.code === want.code) && (!want.status || status === want.status) && (!want.msg || (err.message ?? "").includes(want.msg));
    ok(name, good, `got ${err.code} / ${err.message} / status ${status}`);
  }
};

async function main() {
  const lead = as(L), a1 = as(A1), va = as(VA), b1 = as(B1), anon = as(null);

  // ---- org context, as the app loads it on every request
  const ctxL = await loadOrgContext(lead);
  ok("chapter leader: org context says so, 2 centers, nothing selected", ctxL.isChapterLeader && ctxL.chapterCenterCount === 2 && ctxL.activeCenterId === null, JSON.stringify(ctxL));
  const ctxA = await loadOrgContext(a1);
  ok("center leader: not a chapter leader, knows their center", !ctxA.isChapterLeader && ctxA.centerName === "Default Center", JSON.stringify(ctxA));
  const ctxN = await loadOrgContext(anon);
  ok("anon: empty context (no access, no error)", !ctxN.isChapterLeader && ctxN.centerId === null);

  // ---- chapter leader: statistics, numbers arrive as numbers
  const stats = await chapterRepository.listCenterStats(lead);
  ok("chapter leader lists both centers", stats.length === 2, JSON.stringify(stats.map((s) => s.name)));
  ok("statistics are numbers, not strings", stats.every((s) => typeof s.active_students === "number" && typeof s.sessions_30d === "number"));
  ok("center A has 1 student, center B has 1 student", stats.find((s) => s.name === "Default Center")?.active_students === 1 && stats.find((s) => s.name === "Center B")?.active_students === 1);

  // ---- create a center (JSON null handling for the optional fields)
  const newId = await chapterRepository.createCenter(lead, { name: "Center D", address: "Elm St", description: null, contactPhone: null, contactEmail: null });
  ok("create_center returns the new id", /^[0-9a-f-]{36}$/.test(newId));
  ok("the new center is listed with zero people", (await chapterRepository.getCenterStats(lead, newId))?.active_students === 0);
  await rejects("a duplicate center name is a unique violation", chapterRepository.createCenter(lead, { name: "center d", address: null, description: null, contactPhone: null, contactEmail: null }), { code: "23505" });

  // ---- class structure through the real RPC (JSON numbers -> smallint)
  const ch1 = await chapterRepository.updateChapter(lead, ctxL.chapterId!, { classStructure: "separate_days", mathWeekday: 6, englishWeekday: 0 });
  ok("class structure B saved", ch1.class_structure === "separate_days" && ch1.math_weekday === 6 && ch1.english_weekday === 0, JSON.stringify(ch1));
  ok("a center leader reads the new structure", (await loadOrgContext(a1)).classStructure === "separate_days");
  ok("a volunteer reads the new structure", (await chapterRepository.getMine(va))?.class_structure === "separate_days");
  await rejects("same weekday twice is refused with a readable 400", chapterRepository.updateChapter(lead, ctxL.chapterId!, { classStructure: "separate_days", mathWeekday: 3, englishWeekday: 3 }), { status: 400, msg: "different days" });
  const ch2 = await chapterRepository.updateChapter(lead, ctxL.chapterId!, { classStructure: "same_day" });
  ok("back to option A clears the weekdays", ch2.class_structure === "same_day" && ch2.math_weekday === null && ch2.english_weekday === null);
  const renamed = await chapterRepository.updateChapter(lead, ctxL.chapterId!, { name: "Renamed Chapter" });
  ok("chapter rename", renamed.name === "Renamed Chapter");
  await rejects("a center leader cannot change the class structure (403)", chapterRepository.updateChapter(a1, ctxL.chapterId!, { classStructure: "separate_days", mathWeekday: 6, englishWeekday: 0 }), { status: 403, msg: "chapter leader" });

  // ---- isolation, over HTTP
  const aStudents = await a1.from("students").select("name");
  ok("center leader A sees only center A's students", (aStudents.data ?? []).map((s: { name: string }) => s.name).join() === "SA1", JSON.stringify(aStudents.data));
  const crossed = await a1.from("students").update({ name: "hijack" }).eq("name", "SB1").select();
  ok("center leader A cannot update center B's student (0 rows)", (crossed.data ?? []).length === 0);
  const vaPeers = await va.from("volunteers").select("name");
  ok("volunteer A cannot see center B's people", !(vaPeers.data ?? []).some((v: { name: string }) => v.name.startsWith("B ")), JSON.stringify(vaPeers.data));
  const aStats = await chapterRepository.listCenterStats(a1);
  ok("center leader A's statistics list only their own center", aStats.length === 1 && aStats[0]?.name === "Default Center");
  await rejects("a center leader cannot create a center (403)", chapterRepository.createCenter(a1, { name: "Mine", address: null, description: null, contactPhone: null, contactEmail: null }), { status: 403, msg: "chapter leader" });
  await rejects("a center leader cannot read another center's people (empty, not an error)", Promise.resolve(chapterRepository.listPeople(a1, stats.find((s) => s.name === "Center B")!.center_id)).then((p) => { if (p.length) throw Object.assign(new Error("leak"), { code: "LEAK" }); throw Object.assign(new Error("none"), { code: "NONE" }); }), { code: "NONE" });
  await rejects("anon cannot call the operations", chapterRepository.createCenter(anon, { name: "X", address: null, description: null, contactPhone: null, contactEmail: null }), { code: "42501" });

  // ---- role changes belong to the chapter leader (the PATCH /api/volunteers/:id path)
  const promote = await a1.from("volunteers").update({ role: "admin" }).eq("id", VA).select();
  ok("a center leader promoting a volunteer is refused by the database", !!promote.error && promote.error.code === "42501", JSON.stringify(promote));
  ok("...and the message surfaces with the right status through apiError's mapping", asBusinessRuleError(promote.error)?.status === 403 && /chapter leader/.test(asBusinessRuleError(promote.error)?.message ?? ""));
  const promote2 = await lead.from("volunteers").update({ role: "admin" }).eq("id", VA).select();
  ok("the chapter leader can promote the same volunteer", !promote2.error && promote2.data?.[0]?.role === "admin", JSON.stringify(promote2));
  await chapterRepository.removeLeader(lead, ctxL.centerId!, VA);
  ok("remove_center_leader demotes them again", (await lead.from("volunteers").select("role").eq("id", VA).single()).data?.role === "volunteer");

  // ---- leaders and people
  const people = await chapterRepository.listPeople(lead, ctxL.centerId!);
  ok("center_people lists the center and flags the chapter leader", people.some((p) => p.id === L && p.is_chapter_leader) && people.some((p) => p.id === VA));
  await chapterRepository.assignLeader(lead, ctxL.centerId!, VA);
  ok("assign_center_leader makes a second center leader", (await chapterRepository.listPeople(lead, ctxL.centerId!)).filter((p) => p.role === "admin" && !p.is_chapter_leader).length === 2);
  await rejects("moving a user of another center by promotion is refused", chapterRepository.assignLeader(lead, ctxL.centerId!, VB), { status: 409, msg: "another center" });

  // ---- active center: one selection scopes every existing query
  const bId = stats.find((s) => s.name === "Center B")!.center_id;
  const before = await lead.from("students").select("name");
  ok("nothing selected: chapter leader sees students of every center", (before.data ?? []).length === 2);
  await chapterRepository.setActiveCenter(lead, bId);
  const scoped = await lead.from("students").select("name");
  ok("center B selected: only center B's students", (scoped.data ?? []).map((s: { name: string }) => s.name).join() === "SB1", JSON.stringify(scoped.data));
  ok("the selection is reported by the org context", (await loadOrgContext(lead)).activeCenterName === "Center B");
  const created = await lead.from("students").insert({ name: "SB2 via default", grade: 3 }).select("center_id").single();
  ok("a student created now lands in the selected center", created.data?.center_id === bId, JSON.stringify(created));
  await chapterRepository.setActiveCenter(lead, null);
  const noCenter = await lead.from("students").insert({ name: "no center", grade: 3 }).select();
  ok("with several centers and nothing selected, creating a student is refused (never a guessed center)", !!noCenter.error, JSON.stringify(noCenter));
  await rejects("a center outside the chapter cannot be selected", chapterRepository.setActiveCenter(lead, "00000000-0000-0000-0000-00000000dead"), { status: 403 });
  await rejects("a center leader cannot use the switcher", chapterRepository.setActiveCenter(a1, bId), { status: 403 });

  // ---- audit regression: the service-role login ban can never be reached for someone outside your center
  await rejects("a center leader cannot deactivate a volunteer of another center: 404, so no login ban follows", volunteerRepository.deactivate(a1, VB), { status: 404 });
  ok("...and that volunteer is still active", (await lead.from("volunteers").select("is_active").eq("id", VB).single()).data?.is_active === true);
  const hitLeader = await a1.from("volunteers").update({ is_active: false }).eq("id", L).select();
  ok("a center leader cannot deactivate the chapter leader", !!hitLeader.error && hitLeader.error.code === "42501", JSON.stringify(hitLeader));
  await volunteerRepository.deactivate(lead, VA);
  ok("the chapter leader can deactivate a volunteer of their chapter", (await lead.from("volunteers").select("is_active").eq("id", VA).single()).data?.is_active === false);

  // ---- other chapter's leader (and a stray user) see nothing of this chapter
  const b1stats = await chapterRepository.listCenterStats(b1);
  ok("a center leader of center B sees only B", b1stats.length === 1 && b1stats[0]?.name === "Center B");

  console.log(fail === 0 ? "\nALL INTEGRATION CHECKS PASSED" : `\n${fail} INTEGRATION CHECK(S) FAILED`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
