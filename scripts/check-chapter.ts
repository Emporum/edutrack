// Run: npx tsx scripts/check-chapter.ts
// Chapters & centers (migration 016): application-layer logic and authorization boundaries. No database and no
// browser: pure functions are exercised directly, and the route tree is checked statically against the real
// files on disk. (Database isolation itself is proven in supabase/tests/chapter_center_isolation_test.sql.)
import fs from "node:fs";
import path from "node:path";
import { toOrgContext, EMPTY_ORG_CONTEXT, loadOrgContext } from "../lib/orgContext";
import { subjectsTaughtOn, describeClassStructure, describeToday, isSubjectScheduled, weekdayName } from "../lib/utils/classStructure";
import { centerCreateSchema, centerUpdateSchema, chapterUpdateSchema, centerLeaderSchema, activeCenterSchema } from "../lib/validations/chapter";
import { attendanceRatePct, chapterTotals } from "../lib/utils/centerStats";
import { adminNav, volunteerNav, chapterNavItem, getNavForUser, landingPathForUser, landingPathForRole } from "../lib/navigation";
import { initialCoverState, coverReducer } from "../lib/cover/coverSessionState";
import { requireWorkingCenter } from "../lib/api/requireAuth";
import { ApiError, asBusinessRuleError } from "../lib/api/errors";
import { isUuid } from "../lib/utils/uuid";
import type { AuthUser, OrgContext } from "../lib/types";
import type { CenterStats, OrgContextRow } from "../lib/types/database";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const throwsStatus = (name: string, fn: () => unknown, status: number) => {
  try {
    fn();
    fail++;
    console.log("FAIL", name, "(did not throw)");
  } catch (e) {
    const ok = e instanceof ApiError && e.status === status;
    if (!ok) fail++;
    console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${String(e)}`);
  }
};

// ---- 1. Organisation context mapping
const row: OrgContextRow = {
  center_id: "c1", center_name: "A", chapter_id: "h1", chapter_name: "Ch", is_chapter_leader: true,
  active_center_id: "c2", active_center_name: "B", chapter_center_count: 3 as unknown as number,
  class_structure: "separate_days", math_weekday: 6, english_weekday: 0,
};
eq("a chapter leader keeps their selected center", toOrgContext(row).activeCenterId, "c2");
eq("a non-leader never carries a selected center (even if a stale value is present)", toOrgContext({ ...row, is_chapter_leader: false }).activeCenterId, null);
eq("no row (unplaced user) maps to the empty context", toOrgContext(null), EMPTY_ORG_CONTEXT);
eq("the empty context is not a chapter leader and keeps the old 'both subjects' behaviour", [EMPTY_ORG_CONTEXT.isChapterLeader, EMPTY_ORG_CONTEXT.classStructure], [false, "same_day"]);
eq("center count is numeric", toOrgContext(row).chapterCenterCount, 3);
eq("a missing class structure falls back to same_day", toOrgContext({ ...row, class_structure: null }).classStructure, "same_day");

// Rollout safety: the new app code deployed BEFORE migration 016 (or if the call fails) degrades to today's behaviour.
const asyncChecks = (async () => {
  const failing = { rpc: async () => ({ data: null, error: { message: "function my_org_context() does not exist" } }) } as never;
  eq("org context: a missing/failed my_org_context() yields the empty context, never an error", await loadOrgContext(failing), EMPTY_ORG_CONTEXT);
  const fine = { rpc: async () => ({ data: [row], error: null }) } as never;
  eq("org context: a normal answer is mapped", (await loadOrgContext(fine)).chapterName, "Ch");
})();

// ---- 2. Class structure: option A (same day) and option B (separate days)
const A = { classStructure: "same_day" as const, mathWeekday: null, englishWeekday: null };
const B = { classStructure: "separate_days" as const, mathWeekday: 6, englishWeekday: 0 }; // Math Saturday, English Sunday
eq("option A: both subjects on a Saturday", subjectsTaughtOn(A, "2026-12-05"), ["math", "english"]);
eq("option A: both subjects on a Monday too", subjectsTaughtOn(A, "2026-12-07"), ["math", "english"]);
eq("option B: Saturday is Mathematics only", subjectsTaughtOn(B, "2026-12-05"), ["math"]);
eq("option B: Sunday is English only", subjectsTaughtOn(B, "2026-12-06"), ["english"]);
eq("option B: Monday has no scheduled subject", subjectsTaughtOn(B, "2026-12-07"), []);
eq("isSubjectScheduled agrees", [isSubjectScheduled(B, "2026-12-05", "math"), isSubjectScheduled(B, "2026-12-05", "english")], [true, false]);
eq("option B with an unset weekday schedules nothing for it", subjectsTaughtOn({ classStructure: "separate_days", mathWeekday: null, englishWeekday: 0 }, "2026-12-05"), []);
eq("description A", describeClassStructure(A), "Mathematics and English on the same class day");
eq("description B", describeClassStructure(B), "Mathematics on Saturday · English on Sunday");
eq("today line (math day)", describeToday(B, "2026-12-05"), "Today: Mathematics");
eq("today line (both)", describeToday(A, "2026-12-05"), "Today: Mathematics and English");
eq("today line (none)", describeToday(B, "2026-12-07"), "No subject is scheduled today");
eq("weekday names", [weekdayName(0), weekdayName(6), weekdayName(null), weekdayName(9)], ["Sunday", "Saturday", "—", "—"]);

// ---- 3. Cover a Student defaults follow the schedule but never restrict it
eq("cover: default is both subjects when nothing is scheduled-in", initialCoverState({}).subjects, ["english", "math"]);
eq("cover: a single scheduled subject is preselected", initialCoverState({ scheduledSubjects: ["math"] }).subjects, ["math"]);
eq("cover: two scheduled subjects keep both", initialCoverState({ scheduledSubjects: ["math", "english"] }).subjects, ["english", "math"]);
eq("cover: no scheduled subject keeps both", initialCoverState({ scheduledSubjects: [] }).subjects, ["english", "math"]);
eq("cover: the volunteer can still add the other subject", coverReducer(initialCoverState({ scheduledSubjects: ["math"] }), { type: "toggle_subject", subject: "english" }).subjects, ["english", "math"]);
eq("cover: resuming an open session is unaffected", initialCoverState({ openSessionId: "s1", scheduledSubjects: ["math"] }).phase, "in_progress");

// ---- 4. Validation
eq("center: name required (2+ chars)", centerCreateSchema.safeParse({ name: "A" }).success, false);
eq("center: minimal valid", centerCreateSchema.safeParse({ name: "North Center" }).success, true);
eq("center: empty optional fields become null", (() => { const r = centerCreateSchema.parse({ name: "North", address: "  ", contactEmail: "" }); return [r.address, r.contactEmail]; })(), [null, null]);
eq("center: bad contact email rejected", centerCreateSchema.safeParse({ name: "North", contactEmail: "nope" }).success, false);
eq("center update: empty body rejected", centerUpdateSchema.safeParse({}).success, false);
eq("center update: deactivate only", centerUpdateSchema.safeParse({ isActive: false }).success, true);
eq("chapter: separate days needs both weekdays", chapterUpdateSchema.safeParse({ classStructure: "separate_days", mathWeekday: 6 }).success, false);
eq("chapter: separate days needs different weekdays", chapterUpdateSchema.safeParse({ classStructure: "separate_days", mathWeekday: 3, englishWeekday: 3 }).success, false);
eq("chapter: valid separate days", chapterUpdateSchema.safeParse({ classStructure: "separate_days", mathWeekday: 6, englishWeekday: 0 }).success, true);
eq("chapter: same day needs no weekdays", chapterUpdateSchema.safeParse({ classStructure: "same_day" }).success, true);
eq("chapter: weekday out of range rejected", chapterUpdateSchema.safeParse({ classStructure: "separate_days", mathWeekday: 7, englishWeekday: 0 }).success, false);
eq("chapter: unknown structure rejected", chapterUpdateSchema.safeParse({ classStructure: "weekly" }).success, false);
eq("chapter: nothing to update rejected", chapterUpdateSchema.safeParse({}).success, false);
eq("leader: needs a uuid", [centerLeaderSchema.safeParse({ userId: "x" }).success, centerLeaderSchema.safeParse({ userId: "00000000-0000-4000-8000-000000000001" }).success], [false, true]);
eq("active center: null or uuid only", [activeCenterSchema.safeParse({ centerId: null }).success, activeCenterSchema.safeParse({ centerId: "x" }).success], [true, false]);
eq("isUuid", [isUuid("00000000-0000-4000-8000-000000000001"), isUuid("../etc"), isUuid("")], [true, false, false]);

// ---- 5. Chapter-wide aggregation
const c = (o: Partial<CenterStats>): CenterStats => ({
  center_id: "x", chapter_id: "h", name: "n", address: null, description: null, contact_phone: null, contact_email: null,
  is_active: true, created_at: "", active_students: 0, active_volunteers: 0, center_leaders: 0, sessions_30d: 0, debriefs_30d: 0,
  avg_effort_30d: null, attendance_marked_30d: 0, attendance_present_30d: 0, pending_verifications: 0, last_session_date: null, ...o,
});
const stats = [
  c({ active_students: 10, active_volunteers: 4, center_leaders: 1, debriefs_30d: 10, avg_effort_30d: 8, attendance_marked_30d: 20, attendance_present_30d: 15, pending_verifications: 2 }),
  c({ active_students: 5, active_volunteers: 2, center_leaders: 2, debriefs_30d: 30, avg_effort_30d: 6, attendance_marked_30d: 10, attendance_present_30d: 10 }),
  c({ is_active: false, active_students: 99, active_volunteers: 99, debriefs_30d: 99, avg_effort_30d: 1 }),
];
const t = chapterTotals(stats);
eq("totals: counts active centers only", [t.centers, t.students, t.volunteers, t.centerLeaders], [2, 15, 6, 3]);
eq("totals: attendance is pooled, not an average of percentages (25/30)", t.attendanceRatePct, 83);
eq("totals: effort is weighted by debriefs ((8*10+6*30)/40 = 6.5)", t.avgEffort, 6.5);
eq("totals: pending verifications", t.pendingVerifications, 2);
eq("totals of nothing", chapterTotals([]).attendanceRatePct, null);
eq("attendance rate: none marked", attendanceRatePct(0, 0), null);
eq("attendance rate rounds", attendanceRatePct(3, 2), 67);

// ---- 6. Navigation: the chapter leader gets one extra section; nobody else changes
const org = (isChapterLeader: boolean): OrgContext => ({ ...EMPTY_ORG_CONTEXT, isChapterLeader });
eq("the existing admin and volunteer sections are untouched", [adminNav.map((i) => i.id), volunteerNav.map((i) => i.id)], [["today", "people", "curriculum", "reports"], ["today", "people", "curriculum", "reports"]]);
eq("chapter leader: Chapter first, then every existing admin section", getNavForUser({ role: "admin", org: org(true) }).map((i) => i.id), ["chapter", "today", "people", "curriculum", "reports"]);
eq("center leader: exactly the old admin nav", getNavForUser({ role: "admin", org: org(false) }), adminNav);
eq("volunteer: exactly the old volunteer nav", getNavForUser({ role: "volunteer", org: org(false) }), volunteerNav);
eq("a volunteer can never be shown the Chapter section, even with a forged flag", getNavForUser({ role: "volunteer", org: org(true) }), volunteerNav);
eq("chapter nav claims only /chapter", chapterNavItem.matches, ["/chapter"]);
eq("landing: chapter leader lands on /chapter; everyone else as before", [landingPathForUser("admin", true), landingPathForUser("admin", false), landingPathForUser("volunteer", false), landingPathForRole("admin")], ["/chapter", "/admin/today", "/dashboard", "/admin/today"]);

// ---- 7. requireWorkingCenter: nothing is ever created in a guessed center
const user = (o: Partial<OrgContext>, role: AuthUser["role"] = "admin"): AuthUser =>
  ({ id: "u", name: "n", preferredName: null, displayName: "n", email: "e", role, avatarUrl: null, org: { ...EMPTY_ORG_CONTEXT, ...o } });
eq("center leader: their own center", requireWorkingCenter(user({ centerId: "c1" })), "c1");
eq("chapter leader with a selected center: that center", requireWorkingCenter(user({ isChapterLeader: true, activeCenterId: "c2", chapterCenterCount: 4 })), "c2");
throwsStatus("chapter leader, several centers, none selected: refused with 400", () => requireWorkingCenter(user({ isChapterLeader: true, chapterCenterCount: 4 })), 400);
eq("chapter leader of a single-center chapter: the database resolves it", requireWorkingCenter(user({ isChapterLeader: true, chapterCenterCount: 1 })), null);

// ---- 8. Database rule messages reach the user with the right status (the edutrack_rule convention)
const rule = (code: string, message: string) => asBusinessRuleError({ code, message, hint: "edutrack_rule" });
eq("a center leader changing a role -> 403 with the readable message", rule("42501", "Only the chapter leader can change a user's role."), { status: 403, message: "Only the chapter leader can change a user's role." });
eq("a cross-center link -> 409", rule("23514", "This volunteer does not belong to the center of this record.")?.status, 409);
eq("a duplicate center name -> 409 (unique violation has no hint, so it stays opaque, never leaks internals)", asBusinessRuleError({ code: "23505", message: "duplicate key value violates unique constraint idx_centers_chapter_name" }), null);

// ---- 9. Static authorization boundaries over the real route tree
const root = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const exists = (p: string) => fs.existsSync(path.join(root, p));

for (const f of ["app/api/chapter/route.ts", "app/api/chapter/active-center/route.ts", "app/api/centers/route.ts", "app/api/centers/[id]/route.ts", "app/api/centers/[id]/leaders/route.ts"]) {
  const src = read(f);
  const handlers = [...src.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
  const body = (h: string) => {
    const start = src.indexOf(`export async function ${h}`);
    const next = src.indexOf("export async function ", start + 1);
    return src.slice(start, next === -1 ? undefined : next);
  };
  for (const h of handlers) {
    const mutating = h !== "GET";
    const guarded = mutating ? /requireChapterLeaderApi\(\)/.test(body(h!)) : /require(UserApi|ChapterLeaderApi)\(\)/.test(body(h!));
    eq(`${f} ${h}: ${mutating ? "chapter leader" : "signed-in user"} guard is the first thing it does`, guarded, true);
    eq(`${f} ${h}: errors go through apiError`, /apiError\(error\)/.test(body(h!)), true);
  }
}
for (const f of ["app/(dashboard)/chapter/layout.tsx"]) eq(`${f} requires the chapter leader`, /requireChapterLeader\(\)/.test(read(f)), true);
for (const f of ["overview/page.tsx", "centers/page.tsx", "centers/[id]/page.tsx", "settings/page.tsx"]) {
  eq(`chapter page ${f} re-checks the chapter leader itself (does not rely on the layout alone)`, /requireChapterLeader\(\)/.test(read(`app/(dashboard)/chapter/${f}`)), true);
}
eq("the center id in /api/centers/[id] is validated as a uuid before use", /z\.string\(\)\.uuid/.test(read("app/api/centers/[id]/route.ts")), true);

// No API route may take a center from the request body and write it: the database derives center_id from the
// caller (or the record's parent). The ONLY allowed exceptions are the invite flow's service-role placement, which
// is validated against the caller's own chapter, and the chapter routes that call the database's own operations.
const apiFiles: string[] = [];
const walk = (d: string) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).forEach((e) => {
  const p = `${d}/${e.name}`;
  if (e.isDirectory()) walk(p); else if (e.name === "route.ts") apiFiles.push(p);
});
walk("app/api");
const writesCenterId = apiFiles.filter((f) => /center_id\s*:/.test(read(f)) && !f.startsWith("app/api/centers") && !f.startsWith("app/api/chapter"));
eq("only the invite route writes center_id from application code", writesCenterId, ["app/api/volunteers/route.ts"]);
const inv = read("app/api/volunteers/route.ts");
eq("invite: only the chapter leader can invite a center leader", /role === "admin" && !caller\.org\.isChapterLeader/.test(inv), true);
eq("invite: a center leader's invitee always joins their own center", /targetCenterId = caller\.org\.centerId/.test(inv), true);
eq("invite: a chapter leader's chosen center must be one of their chapter's (listed under RLS)", /centers\.some\(\(c\) => c\.center_id === targetCenterId\)/.test(inv), true);
eq("student creation goes through requireWorkingCenter", /requireWorkingCenter\(await requireAdminApi\(\)\)/.test(read("app/api/students/route.ts")), true);
eq("learning-circle creation goes through requireWorkingCenter", /requireWorkingCenter\(user\)/.test(read("app/api/learning-circles/route.ts")), true);

// the volunteers table only offers role changes to the chapter leader
const vt = read("components/admin/VolunteersTable.tsx");
eq("'Make admin' is only rendered for the chapter leader", /canManageRoles && \(\s*<DropdownMenuItem onClick=\{\(\) => toggleRole/.test(vt), true);
eq("the people page passes the chapter-leader flag from the server", /canManageRoles=\{user\.org\.isChapterLeader\}/.test(read("app/(dashboard)/admin/people/volunteers/page.tsx")), true);

// The service role bypasses RLS, so nothing may reach it for a person the caller cannot see.
const volRepo = read("lib/repositories/volunteerRepository.ts");
eq("deactivate reports 'no row updated' as 404 (RLS hides other centers' people)", /data\.length === 0\) throw new ApiError\(404/.test(volRepo), true);
const volRoute = read("app/api/volunteers/[id]/route.ts");
const del = volRoute.slice(volRoute.indexOf("export async function DELETE"));
eq("DELETE deactivates under RLS BEFORE the service-role login ban", del.indexOf("volunteerRepository.deactivate") !== -1 && del.indexOf("volunteerRepository.deactivate") < del.indexOf("syncLoginBan"), true);
const patch = volRoute.slice(volRoute.indexOf("export async function PATCH"), volRoute.indexOf("export async function DELETE"));
eq("PATCH updates under RLS BEFORE the service-role login ban", patch.indexOf("volunteerRepository.update") !== -1 && patch.indexOf("volunteerRepository.update") < patch.indexOf("syncLoginBan"), true);
const svc: string[] = [];
const walk2 = (d: string) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).forEach((e) => {
  const p = `${d}/${e.name}`;
  if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== ".next") walk2(p); }
  else if (/\.(ts|tsx)$/.test(e.name) && /getServiceClient|process\.env\.SUPABASE_SERVICE_ROLE_KEY/.test(read(p))) svc.push(p);
});
walk2("app"); walk2("lib"); walk2("components");
eq("the service role is reachable from exactly the invite and deactivate routes (plus its own definition)", svc.sort(), ["app/api/volunteers/[id]/route.ts", "app/api/volunteers/route.ts", "lib/api/serviceClient.ts"]);

// migrations: 016 exists, is wrapped in one transaction, and is non-destructive
const mig = read("supabase/migrations/016_chapters_and_centers.sql");
eq("migration 016 exists and is one transaction", [exists("supabase/migrations/016_chapters_and_centers.sql"), /^begin;$/m.test(mig), /^commit;$/m.test(mig)], [true, true, true]);
eq("migration 016 drops no table, column or row", /\b(drop table|drop column|truncate|delete from)\b/i.test(mig), false);
eq("schema.sql carries 016 for fresh installs", /016: CHAPTERS, CENTERS/.test(read("supabase/schema.sql")), true);

asyncChecks.then(() => {
  console.log(fail === 0 ? "\nALL CHAPTER CHECKS PASSED" : `\n${fail} CHAPTER CHECK(S) FAILED`);
  process.exit(fail === 0 ? 0 : 1);
});
