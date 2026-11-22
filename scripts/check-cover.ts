// Run: npx tsx scripts/check-cover.ts
// Cover a Student: search, active filtering, selection, subject choice, session start/continue,
// double-click handling, debrief payloads, rejected-debrief resubmission, Today, People, Curriculum.
// Pure logic + stubbed clients + static markup; no browser, no network, no real clock.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { filterStudents, matchRank, normalizeForSearch } from "../lib/utils/studentSearch";
import { buildCoverSummary, type HistoryRow } from "../lib/utils/coverSummary";
import { decideCoverEntry } from "../lib/cover/coverEntry";
import { canStart, coverReducer, initialCoverState, type CoverState } from "../lib/cover/coverSessionState";
import { cancelSession, startSession } from "../lib/cover/coverClient";
import { buildDebriefPayload } from "../lib/cover/debriefPayload";
import { coverRepository } from "../lib/repositories/coverRepository";
import { peopleRepository } from "../lib/repositories/peopleRepository";
import { bucketSessions, sessionAction, sessionsNeedingAction } from "../lib/utils/todaySummary";
import { buildCurriculumView } from "../lib/utils/curriculum";
import { progressSchema } from "../lib/validations/progress";
import { CoverStudentPicker } from "../components/cover/CoverStudentPicker";
import { SubjectSummaryCard } from "../components/cover/SubjectSummaryCard";
import { SessionRows } from "../components/today/SessionRows";
import type { LearningRoadmapEntry, SessionOverview } from "../lib/types/database";
import type { PickerStudent } from "../lib/repositories/coverRepository";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

(async () => {
  // =============================================================== 1. Student search
  const people = [
    { name: "Aarav Sharma", grade: 4 }, { name: "Zoë O'Neil", grade: 5 }, { name: "Meera Anand", grade: 4 },
    { name: "Ananya Iyer", grade: 6 }, { name: "Ravi  Kumar", grade: 5 },
  ];
  const names = (q: string) => filterStudents(people, q).map((p) => p.name);
  eq("empty query returns everyone, original order", names("").length, 5);
  eq("whitespace-only query returns everyone", names("   ").length, 5);
  eq("case-insensitive prefix", names("AAR"), ["Aarav Sharma"]);
  eq("matches any word of the name", names("sharma"), ["Aarav Sharma"]);
  eq("accents are ignored both ways", [names("zoe"), names("zoë")], [["Zoë O'Neil"], ["Zoë O'Neil"]]);
  eq("extra spaces are collapsed (name and query)", [names("ravi kumar"), names("  ravi   kumar ")], [["Ravi  Kumar"], ["Ravi  Kumar"]]);
  eq("every token must match", names("an iy"), ["Ananya Iyer"]);
  eq("name-prefix ranks before word-prefix before substring", names("an"), ["Ananya Iyer", "Meera Anand"]);
  eq("substring-only matches ('nan' inside Ananya / Anand) are kept, in list order", names("nan"), ["Meera Anand", "Ananya Iyer"]);
  eq("a numeric token matches the school grade", names("6"), ["Ananya Iyer"]);
  eq("grade search finds every student in that grade, in list order", names("4"), ["Aarav Sharma", "Meera Anand"]);
  eq("no match returns nothing", names("xyz"), []);
  eq("normalizeForSearch", normalizeForSearch("  Zoë   O'NEIL "), "zoe o'neil");
  eq("matchRank: whole-name prefix is 0", matchRank({ name: "Aarav Sharma" }, "aarav s"), 0);
  eq("equal-rank ties keep the caller's order (so 'my students first' survives filtering)", [filterStudents([{ name: "Bo Ax" }, { name: "Cy Ay" }], "a").map((x) => x.name), filterStudents([{ name: "Cy Ay" }, { name: "Bo Ax" }], "a").map((x) => x.name)], [["Bo Ax", "Cy Ay"], ["Cy Ay", "Bo Ax"]]);
  eq("a better rank beats list order", filterStudents([{ name: "Bo A" }, { name: "Al A" }], "a").map((x) => x.name), ["Al A", "Bo A"]);

  // =============================================================== 2. Picker markup (active students in, nothing else shown)
  const ps = (o: Partial<PickerStudent> & { id: string; name: string }): PickerStudent => ({
    grade: 4, englishLevel: "beginner" as never, mathLevel: "developing" as never, photoUrl: null,
    isMine: false, lastSessionDate: null, needsRevision: false, hasOpenSession: false, ...o,
  });
  const students: PickerStudent[] = [
    ps({ id: U(1), name: "Aarav Sharma", isMine: true, lastSessionDate: "2026-11-07", needsRevision: true }),
    ps({ id: U(2), name: "Meera Anand", hasOpenSession: true }),
    ps({ id: U(3), name: "Ravi Kumar", grade: 5 }),
  ];
  const pick = (q: string, base?: "/cover" | "/students") => renderToStaticMarkup(React.createElement(CoverStudentPicker, { students, initialQuery: q, hrefBase: base }));
  const links = (html: string) => [...html.matchAll(/<a [^>]*data-student-link[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  let html = pick("");
  eq("picker lists every student passed in, as real links to /cover/[id]", links(html), [`/cover/${U(1)}`, `/cover/${U(2)}`, `/cover/${U(3)}`]);
  eq("picker shows the count and the ordering hint", html.includes("3 active students"), true);
  eq("regular student is badged, revision and in-progress are flagged", [html.includes("Your student"), html.includes("Needs revision"), html.includes("Session in progress")], [true, true, true]);
  eq("last session date is shown ('Nov 7'), no-sessions text otherwise", [html.includes("Last taught Nov 7"), html.includes("No sessions yet")], [true, true]);
  eq("school grade is shown on each row", html.includes("Grade 5"), true);
  html = pick("mee");
  eq("typing filters the list", links(html), [`/cover/${U(2)}`]);
  eq("result count is announced politely (aria-live)", html.includes('aria-live="polite"') && html.includes("1 student match"), true);
  html = pick("zzz");
  eq("no match shows an empty state with a way out", [html.includes("No active student matches"), html.includes("Clear search"), links(html).length], [true, true, 0]);
  eq("search input is labelled and is a search field", [html.includes('aria-label="Search students"'), html.includes('type="search"')], [true, true]);
  eq("no active students at all shows a helpful empty state", renderToStaticMarkup(React.createElement(CoverStudentPicker, { students: [] })).includes("no active students yet"), true);
  eq("People reuses the picker but links to the profile", links(pick("", "/students")), [`/students/${U(1)}`, `/students/${U(2)}`, `/students/${U(3)}`]);

  // =============================================================== 3. pickerData: active-only query, ordering, mapping (stub client)
  type Calls = { table: string; op: string; args: unknown[] }[];
  function stub(tables: Record<string, unknown[]>) {
    const calls: Calls = [];
    const client = {
      from(table: string) {
        const q: Record<string, unknown> = {};
        for (const m of ["select", "eq", "order", "gte", "lte", "in", "neq", "limit"]) q[m] = (...args: unknown[]) => { calls.push({ table, op: m, args }); return q; };
        q.then = (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null });
        return q;
      },
    };
    return { client: client as never, calls };
  }
  const s = stub({
    students: [
      { id: U(3), name: "Zed", grade: 4, english_level: "beginner", math_level: "beginner", photo_url: null },
      { id: U(1), name: "Amy", grade: 5, english_level: "advanced", math_level: "advanced", photo_url: null },
      { id: U(2), name: "Bob", grade: 4, english_level: "beginner", math_level: "beginner", photo_url: "p.png" },
    ],
    assignments: [{ student_id: U(3) }],
    latest_progress: [{ student_id: U(1), session_date: "2026-11-01" }],
    students_needing_revision: [{ student_id: U(2) }],
    sessions: [{ student_id: U(1) }],
  });
  const picker = await coverRepository.pickerData(s.client, U(99));
  eq("the students query is restricted to ACTIVE students", s.calls.some((c) => c.table === "students" && c.op === "eq" && c.args[0] === "is_active" && c.args[1] === true), true);
  eq("assignments are filtered to this volunteer", s.calls.some((c) => c.table === "assignments" && c.op === "eq" && c.args[0] === "volunteer_id" && c.args[1] === U(99)), true);
  eq("open sessions are this volunteer's, in progress only", s.calls.filter((c) => c.table === "sessions" && c.op === "eq").map((c) => `${c.args[0]}=${c.args[1]}`), [`volunteer_id=${U(99)}`, "status=in_progress"]);
  eq("regular students first, then alphabetical", picker.map((p) => p.name), ["Zed", "Amy", "Bob"]);
  eq("flags are mapped per student", picker.map((p) => [p.isMine, p.needsRevision, p.hasOpenSession, p.lastSessionDate]), [[true, false, false, null], [false, false, true, "2026-11-01"], [false, true, false, null]]);
  eq("no service-role style columns: only picker columns are selected", s.calls.find((c) => c.table === "students" && c.op === "select")?.args[0], "id, name, grade, english_level, math_level, photo_url");

  const p2 = stub({ volunteers: [{ id: U(1), name: "Asha Rao", preferred_name: "Asha", avatar_url: null }] });
  const dir = await peopleRepository.volunteerDirectory(p2.client);
  eq("volunteer directory selects ONLY non-sensitive columns", p2.calls.find((c) => c.op === "select")?.args[0], "id, name, preferred_name, avatar_url");
  eq("volunteer directory lists active volunteers only", p2.calls.some((c) => c.op === "eq" && c.args[0] === "is_active" && c.args[1] === true), true);
  eq("volunteer directory mapping", dir, [{ id: U(1), name: "Asha Rao", preferredName: "Asha", avatarUrl: null }]);

  // =============================================================== 4. Learning summary (school grade vs curriculum position)
  const entry = (subject: "english" | "math", i: number, topic: string, grade = 4): LearningRoadmapEntry =>
    ({ id: `${subject}-${grade}-${i}`, grade, subject, topic, description: null, order_index: i, created_at: "" }) as LearningRoadmapEntry;
  const roadmap = [entry("english", 1, "Nouns"), entry("english", 2, "Verbs"), entry("english", 3, "Adjectives"), entry("math", 1, "Fractions"), entry("math", 2, "Decimals"), entry("math", 3, "Ratios")];
  const row = (o: Partial<HistoryRow> & { id: string; session_date: string }): HistoryRow => ({
    created_at: `${o.session_date}T10:00:00Z`, verification_status: "verified",
    english_topic: null, english_status: null, english_roadmap_id: null, math_topic: null, math_status: null, math_roadmap_id: null, volunteers: null, ...o,
  } as HistoryRow);
  const sum = (history: HistoryRow[], extra: Partial<Parameters<typeof buildCoverSummary>[0]> = {}) =>
    buildCoverSummary({ schoolGrade: 4, roadmap, history, baselines: {}, ...extra });

  let c = sum([]);
  eq("no history: starts at lesson 1 of 3", [c.subjects.english.position?.topic, c.subjects.english.lessonNumber, c.subjects.english.lessonCount], ["Nouns", 1, 3]);
  eq("no history: nothing taught, no revision", [c.subjects.english.lastTaught, c.subjects.english.revisionTopics], [null, []]);
  eq("the school grade is reported separately and never altered", c.schoolGrade, 4);
  eq("curriculum label names the roadmap grade, not a promotion", c.subjects.math.curriculumLabel, "Grade 4 Math roadmap");

  const h1 = [row({ id: "a", session_date: "2026-11-01", english_topic: "Nouns", english_status: "independent", english_roadmap_id: "english-4-1" }),
              row({ id: "b", session_date: "2026-11-08", english_topic: "Verbs", english_status: "needs_help", english_roadmap_id: "english-4-2" })];
  c = sum(h1);
  eq("needs_help on Verbs: next is Verbs again, flagged as revision, lesson 2 of 3", [c.subjects.english.position?.topic, c.subjects.english.position?.isRevision, c.subjects.english.lessonNumber], ["Verbs", true, 2]);
  eq("last taught is the newest session", [c.subjects.english.lastTaught?.topic, c.subjects.english.lastTaught?.status, c.subjects.english.lastTaught?.sessionDate], ["Verbs", "needs_help", "2026-11-08"]);
  eq("Verbs is listed as needing revision", c.subjects.english.revisionTopics.map((t) => t.topic), ["Verbs"]);

  c = sum([...h1, row({ id: "c", session_date: "2026-11-15", english_topic: "Verbs", english_status: "independent", english_roadmap_id: "english-4-2" })]);
  eq("a later 'independent' on Verbs clears the revision and advances to Adjectives (lesson 3)", [c.subjects.english.revisionTopics, c.subjects.english.position?.topic, c.subjects.english.lessonNumber], [[], "Adjectives", 3]);

  c = sum([row({ id: "p", session_date: "2026-11-08", verification_status: "pending", english_topic: "Nouns", english_status: "independent", english_roadmap_id: "english-4-1" })]);
  eq("a PENDING debrief counts provisionally (next lesson moves on, last taught marks it pending)", [c.subjects.english.position?.topic, c.subjects.english.lastTaught?.pending], ["Verbs", true]);
  c = sum([row({ id: "r", session_date: "2026-11-08", verification_status: "rejected", english_topic: "Nouns", english_status: "independent", english_roadmap_id: "english-4-1" })]);
  eq("a REJECTED debrief is ignored entirely", [c.subjects.english.position?.topic, c.subjects.english.lastTaught, c.recentSessions], ["Nouns", null, []]);

  const redThenOk = [row({ id: "x1", session_date: "2026-11-01", math_topic: "Fractions", math_status: "not_understood", math_roadmap_id: "math-4-1" }),
                     row({ id: "x2", session_date: "2026-11-08", math_topic: "Fractions", math_status: "independent", math_roadmap_id: "math-4-1" })];
  eq("revision uses the LATEST status per topic: red then understood = not revision", sum(redThenOk).subjects.math.revisionTopics, []);
  const okThenRed = [redThenOk[1]!, row({ id: "x3", session_date: "2026-11-15", math_topic: "Fractions", math_status: "not_understood", math_roadmap_id: "math-4-1" })];
  eq("…understood then red = revision", sum(okThenRed).subjects.math.revisionTopics.map((t) => t.topic), ["Fractions"]);
  eq("a back-dated older session never overrides a later one (order by session date)", sum([row({ id: "late", session_date: "2026-11-20", math_topic: "Decimals", math_status: "independent", math_roadmap_id: "math-4-2", created_at: "2026-11-20T10:00:00Z" }),
    row({ id: "old", session_date: "2026-11-05", math_topic: "Fractions", math_status: "not_understood", math_roadmap_id: "math-4-1", created_at: "2026-11-25T10:00:00Z" })]).subjects.math.lastTaught?.topic, "Decimals");

  c = sum([], { baselines: { english: roadmap.find((r) => r.id === "english-4-2")! } });
  eq("a leader-set baseline is the starting point when nothing is logged", [c.subjects.english.position?.topic, c.subjects.english.position?.source, c.subjects.english.lessonNumber], ["Verbs", "baseline", 2]);
  c = sum([], { schoolGrade: 7 });
  eq("no roadmap for the student's grade: reported as such, no position", [c.subjects.english.hasRoadmap, c.subjects.english.position, c.subjects.english.lessonNumber, c.schoolGrade], [false, null, null, 7]);
  const many = Array.from({ length: 8 }, (_, i) => row({ id: `m${i}`, session_date: `2026-10-${String(10 + i).padStart(2, "0")}`, math_topic: "Fractions", math_status: "independent", math_roadmap_id: "math-4-1", volunteers: { name: "Asha Rao", preferred_name: i === 7 ? "Asha" : null } }));
  c = sum(many);
  eq("recent sessions: newest first, capped at 5", [c.recentSessions.length, c.recentSessions[0]?.sessionDate, c.recentSessions[4]?.sessionDate], [5, "2026-10-17", "2026-10-13"]);
  eq("recent sessions show the preferred name when there is one", [c.recentSessions[0]?.volunteerName, c.recentSessions[1]?.volunteerName], ["Asha", "Asha Rao"]);

  // markup for the summary card
  html = renderToStaticMarkup(React.createElement(SubjectSummaryCard, { summary: sum(h1).subjects.english }));
  eq("summary card: lesson N of M, curriculum label, revision flag, revision topic", ["Lesson 2 of 3", "Grade 4 English roadmap", "Revisit before moving on", "Needs revision", "Verbs"].every((t) => html.includes(t)), true);
  eq("summary card never shows the school grade as a promotion/curriculum fact", /School grade|promot/i.test(html), false);
  html = renderToStaticMarkup(React.createElement(SubjectSummaryCard, { summary: sum([], { schoolGrade: 7 }).subjects.math }));
  eq("summary card without a roadmap explains free-text logging", html.includes("No roadmap exists"), true);

  // =============================================================== 5. What a volunteer is offered on opening a student
  const so = (o: Partial<SessionOverview> & { session_id: string; session_date: string; state: SessionOverview["state"] }): SessionOverview => ({
    student_id: U(1), student_name: "Aarav", volunteer_id: U(50), volunteer_name: "Me", session_status: "in_progress", attendance_status: null,
    progress_id: null, debrief_status: null, learning_circle_id: null, effort_score: null, counts_for_coverage: false,
    created_at: `${o.session_date}T09:00:00Z`, completed_at: null, cancelled_at: null, cancel_reason: null, ...o,
  } as SessionOverview);
  const TODAY = "2026-11-22";
  eq("nothing in the way: start a new session", decideCoverEntry({ sessions: [], today: TODAY }).entry.kind, "new");
  let d = decideCoverEntry({ sessions: [so({ session_id: "s1", session_date: TODAY, state: "in_progress" })], today: TODAY });
  eq("today's open session is continued (not duplicated)", [d.entry.kind, (d.entry as { session: SessionOverview }).session.session_id], ["continue", "s1"]);
  d = decideCoverEntry({ sessions: [so({ session_id: "old", session_date: "2026-11-15", state: "in_progress" })], today: TODAY });
  eq("an OLD open session is NOT silently continued (that would back-date today's debrief): offered as 'other' instead", [d.entry.kind, d.otherActionable.map((s) => s.session_id)], ["new", ["old"]]);
  d = decideCoverEntry({ sessions: [so({ session_id: "old", session_date: "2026-11-15", state: "in_progress" })], today: TODAY, requestedSessionId: "old" });
  eq("…but it is continued when the volunteer explicitly chose it", [d.entry.kind, d.otherActionable], ["continue", []]);
  d = decideCoverEntry({ sessions: [so({ session_id: "rej", session_date: "2026-11-20", state: "debrief_rejected" })], today: TODAY, requestedSessionId: "rej" });
  eq("a rejected debrief is resubmitted against the same session", [d.entry.kind, (d.entry as { session: SessionOverview }).session.session_id], ["resubmit", "rej"]);
  d = decideCoverEntry({ sessions: [so({ session_id: "rej", session_date: "2026-11-20", state: "debrief_rejected" })], today: TODAY });
  eq("a rejected debrief is offered as 'other' when not requested", [d.entry.kind, d.otherActionable.length], ["new", 1]);
  d = decideCoverEntry({ sessions: [so({ session_id: "f", session_date: TODAY, state: "awaiting_verification" })], today: TODAY });
  eq("already filed today: no second debrief is offered", d.entry.kind, "already_filed");
  d = decideCoverEntry({ sessions: [so({ session_id: "f", session_date: TODAY, state: "recorded" })], today: TODAY });
  eq("recorded today counts as filed too", d.entry.kind, "already_filed");
  d = decideCoverEntry({ sessions: [so({ session_id: "f", session_date: "2026-11-15", state: "recorded" })], today: TODAY });
  eq("a debrief from another day does not block today", d.entry.kind, "new");
  d = decideCoverEntry({ sessions: [so({ session_id: "c", session_date: TODAY, state: "cancelled" })], today: TODAY });
  eq("a cancelled session does not block a new one", d.entry.kind, "new");
  d = decideCoverEntry({ sessions: [so({ session_id: "x", session_date: TODAY, state: "in_progress" })], today: TODAY, requestedSessionId: "someone-elses" });
  eq("an unknown ?session= is ignored; today's open session wins", [d.entry.kind, (d.entry as { session: SessionOverview }).session.session_id], ["continue", "x"]);

  // =============================================================== 6. The state machine (subject choice, start, double clicks, errors)
  let st: CoverState = initialCoverState({});
  eq("starts in 'choose' with both subjects selected", [st.phase, st.subjects, st.sessionId], ["choose", ["english", "math"], null]);
  st = coverReducer(st, { type: "toggle_subject", subject: "english" });
  eq("deselecting English leaves Math", st.subjects, ["math"]);
  st = coverReducer(st, { type: "toggle_subject", subject: "math" });
  eq("the last remaining subject cannot be deselected", st.subjects, ["math"]);
  st = coverReducer(st, { type: "toggle_subject", subject: "english" });
  eq("subjects stay in a stable order", st.subjects, ["english", "math"]);
  st = coverReducer(st, { type: "toggle_subject", subject: "math" });
  eq("English only", st.subjects, ["english"]);
  eq("can start with a subject selected", canStart(st), true);
  const started = coverReducer(st, { type: "start" });
  eq("start -> starting", started.phase, "starting");
  eq("a second click while starting is ignored (no second request)", coverReducer(started, { type: "start" }), started);
  eq("subjects cannot change while the session is starting", coverReducer(started, { type: "toggle_subject", subject: "math" }), started);
  eq("canStart is false once starting", canStart(started), false);
  st = coverReducer(started, { type: "start_ok", session: { id: "S1" }, alreadyOpen: false });
  eq("start ok -> in_progress with the session id", [st.phase, st.sessionId, st.continued], ["in_progress", "S1", false]);
  eq("a late 'start_ok' after the session began is ignored", coverReducer(st, { type: "start_ok", session: { id: "S2" }, alreadyOpen: false }).sessionId, "S1");
  eq("start can't be triggered again while in progress", coverReducer(st, { type: "start" }), st);
  st = coverReducer(coverReducer(initialCoverState({}), { type: "start" }), { type: "start_ok", session: { id: "S9" }, alreadyOpen: true });
  eq("the server's idempotent 'already open' answer continues the existing session", [st.sessionId, st.continued], ["S9", true]);
  const failed = coverReducer(coverReducer(initialCoverState({}), { type: "start" }), { type: "start_failed", message: "This volunteer is marked absent." });
  eq("a refused start returns to 'choose' with the message, nothing started", [failed.phase, failed.error, failed.sessionId], ["choose", "This volunteer is marked absent.", null]);
  eq("…and the volunteer can try again", canStart(failed), true);
  const sub = coverReducer(st, { type: "submit" });
  eq("submit -> submitting; a second submit is ignored", [sub.phase, coverReducer(sub, { type: "submit" }) === sub], ["submitting", true]);
  eq("submit failure returns to in_progress with the error (form and draft untouched)", [coverReducer(sub, { type: "submit_failed", message: "x" }).phase, coverReducer(sub, { type: "submit_failed", message: "x" }).error], ["in_progress", "x"]);
  eq("submit ok -> done", coverReducer(sub, { type: "submit_ok" }).phase, "done");
  eq("nothing happens after done", coverReducer(coverReducer(sub, { type: "submit_ok" }), { type: "start" }).phase, "done");
  eq("opening a session in progress skips 'choose'", [initialCoverState({ openSessionId: "O" }).phase, initialCoverState({ openSessionId: "O" }).continued], ["in_progress", true]);
  eq("opening a rejected session is a resubmission", [initialCoverState({ resubmitSessionId: "R" }).phase, initialCoverState({ resubmitSessionId: "R" }).resubmitting], ["in_progress", true]);

  // =============================================================== 7. Browser calls (start / cancel) with a fake fetch
  const resp = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const sent: { url: string; init?: RequestInit }[] = [];
  const fakeFetch = (r: () => Response | Promise<Response>) => (async (url: string, init?: RequestInit) => { sent.push({ url, init }); return r(); }) as unknown as typeof fetch;
  let r = await startSession(U(1), fakeFetch(() => resp(201, { session: { id: "S1", session_date: TODAY, status: "in_progress" }, already_open: false })));
  eq("start: 201 -> started", r.ok && r.alreadyOpen === false && r.session.id === "S1", true);
  eq("start posts ONLY the student id (never a volunteer id) to /api/sessions", [sent[0]?.url, sent[0]?.init?.method, sent[0]?.init?.body], ["/api/sessions", "POST", JSON.stringify({ student_id: U(1) })]);
  r = await startSession(U(1), fakeFetch(() => resp(200, { session: { id: "S1", session_date: TODAY, status: "in_progress" }, already_open: true })));
  eq("start: 200 + already_open -> the same session, flagged", r.ok && r.alreadyOpen === true, true);
  r = await startSession(U(1), fakeFetch(() => resp(409, { error: "This volunteer is marked absent on 2026-11-22; correct the attendance record before logging a session." })));
  eq("start: a refused start surfaces the server's readable reason", !r.ok && r.message.startsWith("This volunteer is marked absent"), true);
  r = await startSession(U(1), fakeFetch(() => resp(500, { nope: 1 })));
  eq("start: an unreadable error body falls back to a friendly message", !r.ok && r.message.includes("Could not start"), true);
  r = await startSession(U(1), fakeFetch(() => { throw new Error("offline"); }));
  eq("start: a network failure is a friendly message, not a crash", !r.ok && r.message.includes("connection"), true);
  const cr = await cancelSession("S1", "student away", fakeFetch(() => resp(200, { session: {} })));
  eq("cancel ok", cr.ok, true);
  eq("cancel is a PATCH with status=cancelled", [sent.at(-1)?.url, sent.at(-1)?.init?.method, sent.at(-1)?.init?.body], ["/api/sessions/S1", "PATCH", JSON.stringify({ status: "cancelled", cancel_reason: "student away" })]);
  const cr2 = await cancelSession("S1", undefined, fakeFetch(() => resp(403, { error: "Only the session's volunteer or an admin can cancel it." })));
  eq("cancel refusal is readable", !cr2.ok && cr2.message.startsWith("Only the session"), true);

  // =============================================================== 8. Debrief payloads (progress logging / submission / resubmission)
  const base = { student_id: U(1), math_topic: "Fractions", math_status: "independent", effort_score: 7 } as never;
  eq("without a session the payload is unchanged (server finds/creates the day's session)", buildDebriefPayload(base), base);
  eq("with a session the id is attached", (buildDebriefPayload(base, U(7)) as { session_id?: string }).session_id, U(7));
  eq("…and the original values are not mutated", (base as { session_id?: string }).session_id, undefined);
  eq("a math-only debrief is valid (English hidden)", progressSchema.safeParse(buildDebriefPayload(base, U(7))).success, true);
  eq("an English-only debrief is valid (Math hidden)", progressSchema.safeParse({ student_id: U(1), english_topic: "Nouns", english_status: "needs_help", effort_score: 5, session_id: U(7) }).success, true);
  eq("a debrief with no subject at all is rejected", progressSchema.safeParse({ student_id: U(1), effort_score: 5 }).success, false);
  eq("the effort rating is still required", progressSchema.safeParse({ student_id: U(1), math_topic: "x", math_status: "independent" }).success, false);
  eq("a malformed session id is rejected", progressSchema.safeParse({ ...(base as object), session_id: "not-a-uuid" }).success, false);
  eq("resubmission payload = same shape against the rejected session's id", (buildDebriefPayload(base, "00000000-0000-4000-8000-0000000000ee") as { session_id?: string }).session_id, "00000000-0000-4000-8000-0000000000ee");

  // =============================================================== 9. Today
  const rows = [
    so({ session_id: "1", session_date: TODAY, state: "in_progress" }),
    so({ session_id: "2", session_date: TODAY, state: "awaiting_verification", student_id: U(2), student_name: "Meera" }),
    so({ session_id: "3", session_date: "2026-11-18", state: "debrief_rejected", student_id: U(3), student_name: "Ravi" }),
    so({ session_id: "4", session_date: "2026-11-10", state: "in_progress", volunteer_id: U(77), volunteer_name: "Other", student_id: U(4), student_name: "Someone" }),
    so({ session_id: "5", session_date: TODAY, state: "recorded", student_id: U(5), student_name: "Zara" }),
  ];
  const b = bucketSessions(rows);
  eq("sessions are bucketed by their derived state", Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.map((x) => x.session_id)])), { in_progress: ["1", "4"], awaiting_verification: ["2"], recorded: ["5"], debrief_rejected: ["3"], completed: [], cancelled: [] });
  eq("'needs action' is only THIS volunteer's unfinished/rejected sessions, newest first", sessionsNeedingAction(rows, U(50)).map((x) => x.session_id), ["1", "3"]);
  eq("another volunteer's unfinished session is never listed for me", sessionsNeedingAction(rows, U(50)).some((x) => x.session_id === "4"), false);
  eq("session actions: continue / resubmit / none", [sessionAction(rows[0]!)?.label, sessionAction(rows[2]!)?.label, sessionAction(rows[1]!)], ["Continue session", "Resubmit debrief", null]);
  const sr = (list: SessionOverview[], own?: string, showVol = false) => renderToStaticMarkup(React.createElement(SessionRows, { rows: list, today: TODAY, ownVolunteerId: own, showVolunteer: showVol, emptyText: "Nothing here.", label: "Sessions" }));
  html = sr(rows, U(50));
  eq("own in-progress session offers Continue to /cover/[student]?session=[id]", html.includes(`href="/cover/${U(1)}?session=1"`), true);
  eq("own rejected debrief offers Resubmit", html.includes(`href="/cover/${U(3)}?session=3"`) && html.includes("Resubmit"), true);
  eq("ANOTHER volunteer's unfinished session offers no action link", html.includes(`/cover/${U(4)}`), false);
  eq("awaiting/recorded sessions offer no action", html.includes(`/cover/${U(2)}`) || html.includes(`/cover/${U(5)}`), false);
  eq("an admin viewing (no own id) gets no action links at all", sr(rows, undefined).includes("/cover/"), false);
  eq("each row links to the student's profile and shows its state", [html.includes(`href="/students/${U(2)}"`), html.includes("Awaiting verification"), html.includes("Recorded")], [true, true, true]);
  eq("today's rows say Today, older ones show the date", [html.includes("Today"), html.includes("Wed, Nov 18")], [true, true]);
  eq("volunteer names show only when asked", [sr(rows, U(50), true).includes("Other ·"), html.includes("Other ·")], [true, false]);
  eq("empty list shows the empty text", sr([], U(50)).includes("Nothing here."), true);

  // =============================================================== 10. Curriculum browser
  const cur = buildCurriculumView(roadmap.concat([entry("english", 1, "Reading A", 5), entry("english", 2, "Reading B", 5)]), {});
  eq("curriculum: subjects with their roadmap grades (curriculum metadata)", cur.subjects, [{ subject: "english", grades: [4, 5] }, { subject: "math", grades: [4] }]);
  eq("curriculum: defaults to the first subject and its lowest grade, lessons in order", [cur.selectedSubject, cur.selectedGrade, cur.topics.map((t) => t.topic)], ["english", 4, ["Nouns", "Verbs", "Adjectives"]]);
  eq("curriculum: explicit subject and grade", buildCurriculumView(roadmap.concat([entry("english", 1, "Reading A", 5)]), { subject: "english", grade: "5" }).topics.map((t) => t.topic), ["Reading A"]);
  eq("curriculum: an unknown subject/grade falls back safely", [buildCurriculumView(roadmap, { subject: "art", grade: "99" }).selectedSubject, buildCurriculumView(roadmap, { subject: "math", grade: "99" }).selectedGrade], ["english", 4]);
  eq("curriculum: empty roadmap", buildCurriculumView([], {}), { subjects: [], selectedSubject: null, selectedGrade: null, topics: [] });

  process.exit(fail ? 1 : 0);
})();
