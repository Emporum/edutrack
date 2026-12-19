# Changelog

All notable changes to this project are documented in this file.

## [Unreleased — Chapters and centers]

### Added
- **Chapter -> centers -> leaders, volunteers, students** (migration `016_chapters_and_centers.sql`, `docs/CHAPTERS_AND_CENTERS.md`). A new **Chapter Leader** (one per chapter, also holding every center-level power) creates and oversees centers; each center has several leaders, its own volunteers and students, and **complete data independence** enforced by Row Level Security, composite foreign keys and triggers (not by the UI). Existing data is migrated into one renamable "Default Chapter / Default Center" without rewriting a single row; no chapter leader is invented (`assign_chapter_leader(...)`).
- **Chapter section** (chapter leader only): dashboard with chapter-wide totals and per-center performance, centers list and detail (details, leaders, people, deactivate, "open workspace"), settings (chapter name and **class structure**), and a **center switcher** that scopes every existing screen and report to one center (or the whole chapter).
- **Class structure** per chapter: Mathematics and English on the same day (today's behaviour) or on separate days with a weekday each. Cover a Student defaults to the scheduled subject (never blocks a choice); a slim banner shows the schedule; `teaching_subjects(center, date)`.
- API: `/api/chapter`, `/api/chapter/active-center`, `/api/centers`, `/api/centers/[id]`, `/api/centers/[id]/leaders`.

### Changed
- Only the chapter leader can promote/demote (make center leaders) and edit the shared curriculum. Center leaders keep every other management right over their own center.
- The invite flow places the invitee in a center; student and Learning Circle creation require a selected center for a chapter leader with several centers (never a guessed one).
- Avatar storage and the "read my own attendance" policy are center-scoped.

### Security
- Regression audit fixed: a center leader could ban (via the service role) a volunteer of another center, could deactivate/edit the chapter leader's account, and could overwrite any user's avatar. See the audit report in the docs.

### Tests
- `supabase/tests/chapter_center_isolation_test.sql` (164), `supabase/tests/rls_structure_audit_test.sql` (13), upgrade checks (+17), `scripts/check-chapter.ts` (103), `scripts/run-chapter-integration.sh` (42, real repository code over HTTP against real RLS; needs a PostgREST binary), navigation (+3). All previous suites pass unchanged except one assertion in `volunteer_privilege_escalation_test.sql` that encoded the old "any admin can promote" rule.

## [Unreleased — Stage 2: navigation + Cover a Student]

### Added
- **Four-section navigation for everyone — Today, People, Curriculum, Reports** (`lib/navigation.ts`, `components/layout/NavList.tsx`). Admins keep every existing screen: each route is claimed by exactly one section so deep links, bookmarks and the legacy redirects still work and the right section lights up. A persistent **Cover a Student** button sits above the sections in the sidebar and the mobile drawer. Admin landing is now Today (`/admin/today`).
- **Cover a Student** (`/cover`, `/cover/[id]`): search active students → see the student's school grade, level, regular tutor, per-subject curriculum position ("Lesson N of M"), suggested next lesson, last taught, revision topics and recent sessions → choose English/Math/both → **Start session** (existing sessions API; idempotent on double click) → debrief (existing `ProgressForm` and progress API, attached to the session) → saved screen with suggestions and next steps. Continues today's open session, offers older unfinished sessions explicitly (never silently back-dated), resubmits a rejected debrief against the same session, and explains when today's debrief is already filed.
- **Today**: volunteers see their sessions, items needing attention and attendance above the existing dashboard (which is kept); admins get `/admin/today` (sessions today, in progress, awaiting verification, attendance, debrief verification, revision alerts).
- **People** for volunteers (`/people`): searchable active-student directory and a volunteer name list (name/avatar only). **Curriculum** (`/curriculum`): read-only roadmap browser for everyone; admins link to the unchanged editor. **Reports** tabs for admins now include Analytics and Effort (aliases of the existing pages).
- `ProgressForm` (additive, default behaviour unchanged): `sessionId`, `subjects`, `draftKey` (unsaved work kept in sessionStorage, cleared on save), `onSaved`, `onCancel`, double-submit guard.

### Changed
- `/students/[id]/update` redirects to `/cover/[id]`; the profile "Update Progress" button and student cards open Cover a Student.
- The student profile's roadmap position, weak areas and Tsareena context now count everything except **rejected** debriefs (provisional pending), matching the progress API and the Phase 1 decision; it previously used verified-only and could disagree with the "next lesson" a volunteer was just given.
- Reports hub is titled "Reports".

### Tests
- `scripts/check-navigation.ts` (90): sections, active-route matrix, every real route claimed by a section, every admin page guarded, no service-role in client code, nav/drawer markup.
- `scripts/check-cover.ts` (125): search, active filtering, summary rules, entry decisions, state machine / double clicks, browser calls, debrief payloads, Today, Curriculum.
- `supabase/tests/cover_workflow_test.sql` (25): rotation and permission boundaries, rejected-debrief resubmission, admin parity.

## [Unreleased — Stage 1: teaching calendar (Asia/Kolkata)]

### Fixed
- **One definition of "today".** The app used UTC (`toISOString().slice(0,10)`) or the server/browser local zone, and PostgreSQL used `current_date` (database session zone), so between 00:00 and 05:30 IST a session was dated the previous day and a volunteer logging "today" could be refused as "in the future". Everything now uses the NGO's teaching calendar, `Asia/Kolkata`.
- App: new `lib/utils/teachingCalendar.ts` (`teachingToday`, `teachingDateOf`, calendar arithmetic, weekend resolution) used by the session date window, the progress API default, attendance default date, coverage board, export defaults/dates, analytics (today, week, weekly buckets, weekend coverage, volunteer inactivity), student journey chart and the birthday badge. `now` is injectable everywhere it matters.
- Database (migration `015_teaching_calendar.sql`): `teaching_date_of(ts)` / `teaching_today()`; `sessions.session_date` and `progress.session_date` default to `teaching_today()`; `guard_session_insert` future / 14-day checks use it; the "stale" check in `students_needing_revision` counts whole teaching days. The database timezone itself is NOT changed. Attendance has no date default or restriction in the database; attendance dates are stored as supplied.
- No stored date was rewritten: session dates, attendance dates, progress, rejected debriefs, grades and curriculum assignments are untouched (verified byte-for-byte in the upgrade test).

### Tests
- `scripts/check-teaching-calendar.ts` (89 checks, run under 4 process timezones via `scripts/run-tz-tests.sh`), `supabase/tests/teaching_calendar_test.sql` (97 checks with a frozen clock), upgrade test extended to 015, `scripts/check-no-raw-dates.sh` (guard against reintroducing UTC / `current_date` date logic).
- Existing tests no longer use the real date or `current_date`; `scripts/check-api.ts` window checks use an injected clock.

## [Unreleased — workflow Phase 1.1: audit fixes]

### Fixed
- **Session INSERT validation** (migration `014_session_integrity.sql`): everyone except `service_role` must create a session as `in_progress` with no `completed_at` / `cancelled_at` / `cancel_reason`; `created_at` is stamped by the server. Previously a volunteer could insert a completed or cancelled session directly. Completing/cancelling now stamps the time on the server, ignoring client-supplied values.
- **Concurrency:** simultaneous debriefs for the same volunteer/student/date could create duplicate sessions and duplicate live debriefs. The debrief→session link now takes a per-slot advisory lock; the loser gets a readable "already filed" conflict, or attaches to the session the winner created. A racing session insert that hits `uq_sessions_open` re-reads the existing open session and attaches. Attaching to an explicit session that already has a live debrief is refused readably. Existing unique indexes are unchanged.
- **One live debrief per volunteer/student/date now also holds across sessions** (starting a second session, or attaching a debrief to one, is refused). Legacy duplicates are untouched.
- **Strict calendar dates:** `2026-02-30`, `2026-02-31`, non-leap Feb 29, invalid months/days are rejected without relying on JavaScript `Date` normalisation (which silently rolled them into March). `dateStringSchema` is now strict everywhere it is used (attendance, export, sessions, debriefs).
- `POST /api/sessions` is idempotent: a repeat or concurrent start returns the existing open session (200, `already_open: true`).

### Tests
- `scripts/check-dates.ts` (50), `scripts/check-session-repository.ts` (10), 28 new database checks (insert validation, timestamps, invalid dates, cross-session rule), `scripts/run-concurrency-tests.sh` (30 checks on real parallel connections), upgrade test extended to migration 014.

## [Unreleased — workflow Phase 1: sessions]

### Added
- **Session record** (`sessions` table, migration `013_sessions.sql`): one volunteer teaching one student on one date, linking attendance, the debrief (`progress.session_id`) and verification. Rules are enforced in the database: debriefs always belong to a session (auto-created if omitted); starting a session auto-marks the volunteer present and is refused if they are marked absent/excused; attendance cannot be set absent/excused or deleted on a day the volunteer has a live session; one live (non-rejected) debrief per session, so a rejected debrief can be resubmitted against the same session; status machine (in_progress → completed by filing the debrief; cancel by owner/admin; cancelled is terminal); volunteers limited to the last 14 days, never future.
- `session_overview` view (one derived state per session: in_progress / awaiting_verification / recorded / debrief_rejected / cancelled).
- API: `GET/POST /api/sessions`, `PATCH /api/sessions/[id]` (cancel); `/api/progress` accepts optional `session_id`. Database rule violations return readable 4xx messages.
- Tests: `supabase/tests/session_workflow_test.sql`, upgrade test (`scripts/run-upgrade-test.sh`), `scripts/check-api.ts`, local harness (`scripts/run-db-tests.sh`).

### Changed
- `purge_volunteer` also moves sessions to the "Former volunteer" tombstone.
- Admin attendance screen shows the server's rule message instead of a generic failure toast.

### Behaviour change to know about
- Only **one live debrief per volunteer, student and date** is allowed. (Legacy duplicates are preserved.)

### Fixed (test scripts)
- `effort_score_leaderboard_test.sql`: fixture now makes circle leads members of their circles and uses distinct session dates.
- `volunteer_deactivation_enforcement_test.sql`: reset JWT claims before service-role setup.

## [Unreleased — workflow logic pass 1]

### Fixed
- **Stale "next lesson".** The suggestion is now computed with the session being logged included in the history, so it describes what comes after this session instead of echoing the topic just taught.
- **Continuity across rotation + review.** Pending (unverified) debriefs now count provisionally toward position and suggestions; only rejected ones are ignored.
- **Revision flag.** `needs_help` counts like `not_understood` (matches the roadmap engine); "stale" is measured from the last real session, not `students.updated_at`.
- **Coverage and "updated today"** key off `session_date` (when the session happened), not `created_at`. Sessions can be back-dated up to 14 days.
- **Effort leaderboard ranking** uses a shrunk score (`ranking_score`, prior weight 3 sessions) so a single 10/10 can't outrank a long record. Effort remains verified-only.

### Changed
- **Weekend rotation:** any active volunteer may log a session for any active student (RLS policy `progress_insert_active_volunteer`). Assignments now mean "regular tutor".
- Migration `012_workflow_logic_fixes.sql` (also appended to `schema.sql`). Regression checks: `npx tsx scripts/check-engine.ts`.

## [Unreleased]

### Changed
- **Visual redesign following Emporum's design language** (presentation only). New obsidian/ivory/gold
  tokens for dark and light themes, Manrope typography (self-hosted), pill buttons, restyled shared
  components, sidebar, topbar, sign-in screens, error pages and icons. Dark is now the default theme
  for new visitors. See `docs/DESIGN.md`.
- Added "Built by Emporum" attribution (app footer and sign-in screens). The link target is read from the
  optional `NEXT_PUBLIC_EMPORUM_URL`; with it unset the credit renders as plain text.
- Replaced `@fontsource/fraunces` and `@fontsource/plus-jakarta-sans` with `@fontsource/manrope`.
- No changes to business logic, database schema, APIs, auth, validation or routes.

## [1.5.0]

### Added
- **Weekly Effort Score + Leaderboard.** Every progress submission now asks the volunteer to rate
  the student's EFFORT for that session — participation, persistence, willingness to try — on a
  1-10 scale (`components/progress/EffortScorePicker.tsx`, a keyboard-accessible radiogroup in
  `ProgressForm.tsx`, required for new submissions). Explicitly **not** a measure of English/Math
  correctness or academic ability; the form says so directly, and the feature is deliberately kept
  separate from the roadmap/level system.
  - **Schema:** one nullable `progress.effort_score integer` column (1-10 CHECK constraint) — no
    new table, since a session is already one `progress` row
    (`supabase/migrations/011_effort_score.sql`). Historical rows are unaffected (`NULL` = "not
    rated", never shown as 0/10).
  - **Leaderboard:** three read-only views (`student_effort_summary`, `student_effort_circle`,
    `student_effort_leaderboard`) compute `AVG`/`COUNT` grouped by student server-side, so the
    Effort Leaderboard is always a single query, never one query per student. Ranked by average
    effort DESC, then sessions-rated DESC — never by academic status. A student with zero rated
    sessions never appears (no row reads as a poor score).
  - **Page:** `/effort-leaderboard`, open to every authenticated user (volunteer or admin) — same
    access `progress_select_all` already grants — with an "All Students" view and a per-Learning-
    Circle view (`components/shared/EffortLeaderboardPanel.tsx`). Since students don't belong to a
    Learning Circle directly (only volunteers do), a student's circle for leaderboard purposes is
    derived from the circle that logged their most recent rated session — see the migration's
    header comment for the full rationale.
  - **Export:** `GET /api/export?type=effort-leaderboard` reuses the existing CSV/Excel/PDF export
    infrastructure (papaparse/exceljs/jspdf-autotable) — no new library. Admin-only, matching every
    other export in the app.
  - **Student profile:** a small, secondary "⭐ Effort" line (average + sessions rated) below the
    existing English/Math cards — doesn't touch or reorder the academic progress UI.

## [1.4.0]

### Added
- **Multi-select session observation chips.** Every structured field in the progress form
  (mood, energy, attention, teaching approach, activity type, biggest success/challenge, etc.)
  now accepts multiple selections instead of one — a session that mixed `guided_practice` and
  `questioning`, for example, can record both. Types, Zod validation, field components, and
  Tsareena's prompt formatter were all updated to treat each observation as `T[]` instead of `T`.
  No database migration was required — `session_observations` is stored as a single JSONB column.
- **Admin access to progress logging.** The RLS policy and `POST /api/progress` already allowed
  admins to log progress for any student; the admin students table was missing the UI entry point.
  "View Progress" / "Log Progress" links were added to each student card in
  `components/admin/StudentsTable.tsx`, mirroring the volunteer dashboard.

## [1.3.0]

### Added
- **Roadmap progress bar on the student profile.** A compact bar sits below the profile header
  showing how far the student has moved through the English and Math roadmaps, sharing the same
  position math as the Roadmap tab's tracker. Clicking it jumps to the Timeline tab. A subject
  with no roadmap defined for its grade renders as a hatched "not set up" segment rather than 0%.
- **Admin debrief editing.** Admins can correct an existing debrief's taught content — topic,
  understanding status, homework, notes — via `PATCH /api/progress/[id]`
  (`components/admin/EditProgressDialog.tsx`). Re-runs the roadmap validation against the merged
  result of the existing row plus the patch. Deliberately excludes `verification_status`,
  `learning_circle_id`, `verified_by`, `verified_at`, and `session_observations` — fixing a
  clerical error shouldn't re-trigger verification or rewrite rich session detail. New audit
  columns `progress.edited_by` / `progress.edited_at` (migration `009_progress_edit_trail.sql`)
  are stamped server-side by a trigger from `auth.uid()`/`now()`, never accepted from the client.

## [1.2.0]

### Added
- **Learning Circles & debrief verification.** A Learning Circle is a named group of volunteers
  led by one admin. Debriefs filed by a circle's members are held as `pending` until the circle's
  lead admin verifies them; only verified debriefs are reflected in `latest_progress`,
  `students_needing_revision`, roadmap continuity, reports, and exports.
  - `progress.verification_status` defaults to `verified`, so every pre-existing row and every
    volunteer outside a circle keeps the original zero-friction flow. Verification is strictly
    opt-in, per volunteer, by adding them to a circle.
  - Schema: `supabase/migrations/008_learning_circles.sql` adds the `learning_circles` and
    `learning_circle_members` tables, a `debrief_verification_status` enum, and the related
    columns on `progress`. RLS mirrors `assignments` — any authenticated user can read circles
    and membership; only admins write.
  - The rules are enforced in triggers, not just the API layer, since `progress` is directly
    writable by any authenticated volunteer for their assigned students: `trg_stamp_progress_verification`
    derives status and owning circle on insert; `trg_guard_debrief_verification` restricts status
    changes to the circle's own lead and stamps the audit columns; `trg_learning_circle_lead_must_be_admin`
    keeps a circle's lead an active admin.
  - Invariants: a volunteer belongs to at most one circle, and `learning_circle_id` is snapshotted
    at insert and immutable — later membership changes never reassign an in-flight debrief.
  - New API: `GET|POST /api/learning-circles`, `GET|PATCH|DELETE /api/learning-circles/[id]`,
    `PUT /api/learning-circles/[id]/members`, `GET /api/debriefs/pending`,
    `POST /api/debriefs/[id]/verify`.
  - New UI: a Learning Circles management tab under People, a Verification queue (my-circles /
    all-circles), dimmed hollow-node markers for pending entries on the student timeline, and an
    amber "Sent for verification" state on the progress form for circle members.
  - `analyticsRepository` splits learning-state metrics (weak topics, roadmap continuity — verified
    only) from activity/coverage metrics (did the volunteer show up and write it up — anything not
    rejected, pending included).

### Fixed
- Adding `verified_by` gave `progress` a second foreign key into `volunteers`, which makes a bare
  `volunteers(...)` PostgREST embed ambiguous. The three affected queries
  (`progressRepository.listForStudent`, `progressRepository.recent`, `app/api/export/route.ts`)
  now qualify the embed by constraint name.

## [1.1.0] — Security & dependency hardening

### Fixed
- **`volunteers` table was readable by anyone, unauthenticated.** The `volunteers_select_all`
  policy used a bare `using (true)` with no `to` clause. Fixed in `supabase/schema.sql` and via
  migration `007_volunteers_select_authenticated_only.sql`, matching every sibling table's
  `auth.role() = 'authenticated'` check, with a new scope test in `supabase/tests/`.
- **Upgraded Next.js 15 → 16**, resolving critical advisories in `next` plus the bundled
  `sharp`/`postcss` dependencies. This was a major-version migration, not a patch bump — see
  "Next.js 16 migration" below.
- **Replaced `xlsx` with `exceljs`** for the Excel export path (`app/api/export/route.ts`) to close
  a prototype-pollution/ReDoS advisory with no available patched release on the npm registry.
- **Volunteer PII (phone, date of birth) was reachable by any authenticated non-admin user**
  through three paths, all narrowed to a `PublicVolunteer` projection: `GET /api/volunteers`,
  the nested `volunteers!assignments_volunteer_id_fkey(...)` select in
  `assignmentRepository.listForStudent`, and the volunteer profile page, which now only passes
  the full row to the client when the viewer is the volunteer themself or an admin.
- Stale Tsareena model ID (`gemini-3.6-flash`) updated to the current GA Gemini Flash model.
- Raw error messages no longer leak to clients on 500s — only `ApiError` messages are forwarded;
  anything else logs server-side and returns a generic message.
- `GET /api/students/[id]` now distinguishes "not found" from other Supabase errors instead of
  turning every failure into a 404 with the raw error text.
- Added security headers (CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`,
  `Permissions-Policy`) in `next.config.mjs`, scoped to allow the Supabase project domain, the
  Gemini API domain (Tsareena's direct browser calls), and dicebear avatars.
- Added a lightweight in-memory, IP+route-keyed rate limiter (`lib/rateLimit.ts`) on login,
  forgot-password, `/api/export`, and `/api/search`. Single-instance only — swap for a shared
  store (Upstash Redis, Vercel KV) before deploying to more than one region/instance.
- `scripts/seed.ts` no longer uses a hardcoded password; it requires an explicit `--confirm-seed`
  flag, refuses to run against a project that already has volunteers, and prints a freshly
  generated password once per run.
- `AssignVolunteersDialog.handleSave()` used `Promise.all`, which doesn't reject on HTTP error
  responses, so a partial failure was silently swallowed. Rewritten with `Promise.allSettled` and
  per-item error reporting.
- Removed the orphaned empty `app/api/analytics` directory and the unused `hooks/useAnalytics.ts`.

### Next.js 16 migration
- Renamed `middleware.ts` → `proxy.ts` (Next 16's convention) and its exported function.
- Migrated `next lint` (removed in v16) to the ESLint CLI via the official codemod, regenerating
  `eslint.config.mjs`. Two React Compiler-readiness rules bundled with the new config
  (`react-hooks/set-state-in-effect`, `react-hooks/incompatible-library`) flag the standard
  "fetch data in an Effect" and `react-hook-form` `watch()` patterns used throughout the app;
  they're disabled with a comment, since adopting the Compiler is a separate migration.
  Genuinely fixable issues the upgrade surfaced were fixed outright: `useMediaQuery` rewritten
  with `useSyncExternalStore`, a non-simple dependency array in `useStudents`, and config files
  updated to ESM-only imports.

## [1.0.0] — Initial hardened release

### Added
- **Weekend Coverage dashboard** (`/admin/coverage`) — which students got a progress update this
  weekend, as a coverage percentage plus covered/missing lists, with weekend navigation.
- **Global search** (`GlobalSearch.tsx`, `/api/search`) mounted in `Topbar` — role-aware
  (volunteers only see their own assigned students), debounced, keyboard-navigable via ⌘K/Ctrl+K.
- **Themed confirm dialogs** (`components/ui/alert-dialog.tsx`, `ConfirmDialog.tsx`) replacing
  native `confirm()` calls across the students, volunteers, and roadmap admin tables.
- **Mobile card layouts** for the students and volunteers admin tables, alongside the existing
  desktop table view.
- **Drag-and-drop roadmap reordering** in `RoadmapBuilder`, via `framer-motion`'s `Reorder`.
- **Tactile pickers** replacing plain dropdowns for the two highest-traffic choices: a segmented
  `LevelPicker` for English/Math level, and a three-way `StatusPicker` for how a lesson landed.
- **Route-level resilience**: loading skeletons, a styled error boundary with a recovery path, a
  dependency-free global error boundary, and a not-found page.
- **Favicon and PWA basics** generated at build time via `next/og`, plus a web manifest.
- **Design system refresh**: full color scales for two anchor hues (forest green / terracotta
  clay), a genuinely distinct dark mode, self-hosted Fraunces + Plus Jakarta Sans typography via
  `@fontsource` (removing the build-time dependency on Google Fonts), and new radius/shadow/
  animation tokens applied across cards, buttons, badges, and charts.

### Fixed
- Self-hosted fonts instead of `next/font/google`, removing an external network dependency from
  the production build and shaving a render-blocking request off every page load.
