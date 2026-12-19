# Chapters and Centers

EduTrack now supports a **chapter** that runs several independently managed **centers**. This document is the
architecture reference, the permission matrix, the rollout runbook and the regression-audit report for that work
(migration `016`). Everything that worked before still works exactly as before; the new structure is added around it.

```
Chapter                              one Chapter Leader (also holds every center-level power)
├── Center 1                         own students, volunteers, assignments, attendance,
│   ├── Center leaders (1..n)        progress, circles, reports -- invisible to every other center
│   ├── Volunteers
│   └── Students
└── Center N ...
```

## 1. Decisions this design implements

| Decision | Implementation |
|---|---|
| A person belongs to **one** center. | `volunteers.center_id` (single column). |
| No cross-center volunteer cover; volunteers only reach their own center. | RLS scopes every tenant table; Cover a Student, search and reports inherit it. |
| Only the **chapter leader** promotes/demotes (makes center leaders). | DB trigger on `volunteers.role`; operations `assign_center_leader` / `remove_center_leader`; UI controls hidden for everyone else. |
| Only the chapter leader edits the **shared curriculum**. | `learning_roadmap` write policy = chapter leader only (reads stay open to all). |
| The class structure is a **chapter-leader setting**, per chapter, with chosen weekdays for option B. | `chapters.class_structure`, `math_weekday`, `english_weekday`; `set_class_structure()`. |
| Existing data goes into one **Default Chapter / Default Center**, which can be renamed. | Migration 016 (constant-default backfill, no row rewritten). |
| The chapter leader also has **all center-level powers**. | Policies treat "a center of the chapter I lead" like "my center I lead". |

The center leader role is **not** a new enum value. It is the existing `role = 'admin'` inside a center, so every existing
`role === "admin"` check (about 25 in the app) keeps its meaning. The chapter leader is one row in `chapter_leaders` (and
has `role = 'admin'`).

## 2. Database changes (migration `supabase/migrations/016_chapters_and_centers.sql`)

One transaction; additive; safe to re-run; also appended to `schema.sql` for fresh installs.

**New tables:** `chapters` (name, `class_structure`, weekdays), `centers` (chapter, name, address, description, contacts,
`is_active`), `chapter_leaders` (`PRIMARY KEY (chapter_id)` = at most one leader per chapter; `UNIQUE (user_id)` = one chapter
per leader).

**New columns:** `volunteers.center_id` (nullable: an unplaced user sees nothing), `volunteers.active_center_id`
(chapter leader's selection), and `center_id NOT NULL` on `students`, `assignments`, `sessions`, `progress`, `attendance`,
`learning_circles`, `learning_circle_members`, `student_roadmap_positions`. `learning_roadmap` stays global.

**Integrity (works even for the service role):** composite foreign keys make a child's center equal its parent's
(assignment/session/progress/roadmap-position -> student; progress -> session; circle member -> circle). Triggers fill
`center_id` from the parent, check that the volunteer belongs to that center (the chapter leader may teach anywhere in their
chapter), and freeze `center_id` after creation. Learning Circle names are unique **per center**.

**Operations (SECURITY DEFINER, each re-checks the caller):** `create_center`, `assign_center_leader`,
`remove_center_leader`, `assign_chapter_leader`, `set_class_structure`, `set_active_center`, `chapter_center_stats`,
`center_people`, `my_org_context`, `teaching_subjects`.

### The active center (how existing screens are scoped)

Instead of threading a center parameter through every repository, report and view, the chapter leader's **selected center** is
stored in the database (`volunteers.active_center_id`) and read by the same RLS policies:

- nothing selected -> every existing screen and report covers the **whole chapter**;
- a center selected -> every existing screen and report shows **exactly that center**, and new records are filed there.

The selection only ever *narrows* what the chapter leader sees; it can never widen it (it must name a center of the chapter
they lead, enforced by a trigger). The center list, the switcher and the chapter dashboard are deliberately not narrowed.
With several centers and none selected, creating a student, circle or volunteer is refused (never put in a guessed center).

## 3. Migration strategy (existing data)

1. One "Default Chapter" and one "Default Center" are created **only if no center exists**.
2. `center_id` is added to every tenant table **with the default center as a constant column default**. Postgres fills existing
   rows without updating them: no trigger fires, no row is rewritten, no `updated_at` moves.
3. The default is then replaced by `default_center_id()`: the caller's own center, or -- only while exactly one active center
   exists (today's world) -- that center. So the invite flow, seed script and every existing insert path keep working unchanged.
4. **No chapter leader is invented.** Existing admins become center leaders of the Default Center and see what they saw before.

Proven by `scripts/run-upgrade-test.sh`: applied to production-like legacy data, every row of `students`, `volunteers`,
`assignments`, `sessions`, `progress`, `attendance` is byte-for-byte identical (apart from the new column), all rows are in the
default center, existing users see the same counts, views still work, and re-running adds nothing.

## 4. Permission matrix

`own` = their center. `chapter` = every center of the chapter they lead (or the one selected). Everything is enforced by the
database; the UI only decides what to show.

| Capability | Volunteer | Center leader | Chapter leader |
|---|---|---|---|
| Read students / volunteers / sessions / progress / attendance / circles | own center | own center | chapter (or selected center) |
| Teach, start sessions, file debriefs, Cover a Student | own center | own center | any center of the chapter |
| Manage students, assignments, attendance, circles | no | own center | chapter |
| Invite / edit / deactivate volunteers | no | own center | chapter |
| **Promote / demote (make or remove a center leader)** | no | **no** | **yes** |
| Invite a center leader | no | no | yes |
| Create, edit, deactivate centers | no | no | yes |
| Class structure, chapter name | read | read | change |
| Edit the shared curriculum | read | read | **edit** |
| Switch the viewed center | no | no | yes |
| Chapter dashboard and statistics | no | own center's row | all centers |
| Change / deactivate the chapter leader's account | no | **no** | self (or platform operator) |
| Another chapter's data | no | no | no |

## 5. RLS policies (all in migration 016, section 7)

| Table | Read | Write |
|---|---|---|
| `students`, `assignments`, `student_roadmap_positions`, `learning_circles`, `learning_circle_members` | my center, or chapter-led | center leader of that center, or chapter-led |
| `progress` | my center, or chapter-led | insert: leader of the center, or the volunteer for their own center's active student; update/delete: leaders |
| `sessions` | my center, or chapter-led | insert/update: leaders, or the owning volunteer in their center; delete: leaders |
| `attendance` | own rows within scope; leaders: their center(s) | leaders of that center |
| `volunteers` | self; my center; chapter-led; the chapter leader (names stay joinable); the "Former volunteer" tombstone (signed-in only) | leaders of that center (role and `center_id` guarded by trigger) |
| `learning_roadmap` | all signed-in users (shared curriculum) | chapter leader only |
| `chapters` | my chapter | chapter leader (own) |
| `centers` | my center; all of the led chapter | chapter leader (own chapter) |
| `chapter_leaders` | my chapter | none (only `assign_chapter_leader`) |
| storage `avatars` | public read | own picture; leaders: people of their center(s) only |

Every existing view is `security_invoker`, so it follows these policies with no change.

## 6. Application changes

**Backend:** `lib/orgContext.ts` (one `my_org_context()` call per request), `requireChapterLeader` / `requireChapterLeaderApi` /
`requireWorkingCenter`, `lib/repositories/chapterRepository.ts`, validation `lib/validations/chapter.ts`, pure helpers
`lib/utils/classStructure.ts` and `centerStats.ts`.

**API:** `GET/PATCH /api/chapter`, `PUT /api/chapter/active-center`, `GET/POST /api/centers`, `GET/PATCH /api/centers/[id]`,
`POST/DELETE /api/centers/[id]/leaders`. Modified: `POST /api/volunteers` (invite places the person in a center; only the
chapter leader may invite a center leader), `POST /api/students` and `/api/learning-circles` (chapter leader must have selected
a center), `DELETE /api/volunteers/[id]` (see audit finding F1).

**Frontend (new):** `/chapter/overview` (chapter dashboard), `/chapter/centers`, `/chapter/centers/[id]` (details, leaders,
people, edit, deactivate, open workspace), `/chapter/settings` (class structure, chapter name), the center switcher bar,
the class-structure banner.
**Modified:** navigation (Chapter section for the chapter leader only), login/landing (chapter leader lands on `/chapter`),
Cover a Student (defaults to the scheduled subject; never blocks a choice), volunteers table ("Make admin" and the role field
only for the chapter leader). The volunteer experience is otherwise unchanged.

## 7. Class structure

- **Option A (same day)** is today's behaviour; nothing changes for a chapter that keeps it.
- **Option B (separate days)**: the chapter leader picks a weekday for Mathematics and a different one for English. Cover a
  Student then pre-selects the scheduled subject (the volunteer can still add the other), a slim banner tells leaders and
  volunteers how classes are scheduled and what is taught today, and `teaching_subjects(center, date)` answers the question
  in SQL.
- It is a **scheduling aid, not a write restriction**: a make-up session on an unscheduled day must still be recordable.
- Attendance stays per volunteer per day (unchanged); progress rows already store each subject independently, so single-subject
  debriefs work with no schema change; no existing session, attendance or progress row is touched by switching structure.

## 8. Rollout runbook

1. **Back up** the database (point-in-time recovery or a dump). 016 is additive but replaces policies.
2. Deploy the new app code (safe before the migration: with no `my_org_context()` the app falls back to today's behaviour, tested).
3. Apply `supabase/migrations/016_chapters_and_centers.sql` in the SQL editor.
4. Rename the default center/chapter if you like (`update centers set name = '...' where name = 'Default Center'`).
5. **Name the chapter leader** (the chapter leader must already be an active user of the Default Center):
   `select assign_chapter_leader('<default chapter id>', '<user id>');`
   Until then nobody can create centers or edit the curriculum, and everyone behaves as before.
6. Sign in as the chapter leader -> **Chapter** -> create centers -> open a center, make its leaders (invite them first from that
   center's People > Volunteers; chapter leaders can invite into any center once it is selected in the bar).
7. Existing invitees/seed scripts keep working while there is exactly one center; with several, the invite flow places people
   explicitly (that is already implemented).

Rolling back: restore the backup taken in step 1 (the migration is forward-only by design: it would otherwise have to
re-grant every user read access to everything).

## 9. Test results (final run)

| Suite | Result |
|---|---|
| TypeScript `tsc --noEmit` | clean |
| ESLint | 0 errors (1 pre-existing warning in `RecentActivity.tsx`, untouched) |
| `next build` | succeeds; all new routes present |
| `npm test` (engine, api, dates, session repo, navigation, cover, chapter, timezone, raw-date guard) | exit 0, 0 failures |
| SQL suites (`npm run test:db`) | **415 checks pass** (237 pre-existing + 178 new: 164 isolation/authorization, 13 structural RLS audit, 1 added to an existing suite) |
| Concurrency (`npm run test:concurrency`) | 30 pass |
| Upgrade on legacy data (`npm run test:upgrade`) | 40 pass |
| Integration over HTTP, real repository code vs real RLS (`scripts/run-chapter-integration.sh`, needs a PostgREST binary) | 42 pass |
| Mutation check | 14 deliberate isolation/authorization breaks, all detected |
| Performance (30,000 students, 10 centers) | center leader list 3.9 ms; chapter leader all-centers 4.5 ms; 10-center statistics 6.3 ms |

Scenario coverage against the brief: chapter leader creates several centers; one leader per chapter; several center leaders per
center; center leaders manage their own center; A cannot reach B and B cannot reach A (reads, writes, views, storage); chapter
leader oversees all of their chapter; one chapter cannot reach another; provisioning works immediately; both class structures,
attendance under both, history preserved; existing volunteer, leader, authentication and report workflows unchanged.

## 10. Regression audit report

| # | Finding | Severity | Resolution |
|---|---|---|---|
| F1 | `DELETE /api/volunteers/[id]` ignored "0 rows updated" under RLS, then banned the account with the **service role**: a center leader could lock out a volunteer of another center. | High | `deactivate` now returns 404 when nothing matched; ordering and the exact set of service-role call sites are asserted by tests. |
| F2 | A center leader could deactivate, demote or edit the **chapter leader's account** (it sits in their home center). | High | Trigger: only the chapter leader (or the operator) can change that row. |
| F3 | Avatar storage let **any leader overwrite any user's picture**. | Medium | Policies are center-scoped (also fixed a bug in my first version of that fix, caught by its test). |
| F4 | The pre-existing "a volunteer always reads their own attendance" policy leaked the chapter leader's home-center rows into a scoped view of another center. | Low | Self-read now respects the active scope. |
| F5 | The tombstone ("Former volunteer") was readable by `anon` after my first policy. | Medium | Restricted to signed-in users (caught by the existing suite). |
| F6 | Pre-existing: the tombstone row ends up **active** with the wrong name (the auth trigger creates it first, so the later insert is skipped). | Low | **Not changed** (outside scope). Fix: `on conflict (id) do update set name = ..., is_active = false`. |
| F7 | Pre-existing: 11 older SECURITY DEFINER functions do not pin `search_path`. | Low | **Not changed**; all functions added by 016 pin it (asserted). Recommended hardening: `alter function ... set search_path = public`. |

Also verified: migration is non-destructive (byte-for-byte upgrade test); no role-escalation path (volunteers and center leaders
cannot change role or center; the chapter leader row is protected; `active_center_id` cannot widen access); API authorization
is asserted statically for every new route; unit tests keep the volunteer navigation identical.

## 11. Known limitations and pending work

**Completed:** everything in sections 1-10.

**Known limitations**
- The **weekend coverage report** is a Saturday-Sunday window (the existing program "only runs weekend sessions"). Option B
  weekdays other than Saturday/Sunday are honoured by Cover a Student, the banner and `teaching_subjects`, but not yet by that one
  report's window.
- The **curriculum is one global table**: the leader of *any* chapter can edit it. A per-chapter curriculum would need a
  `chapter_id` on `learning_roadmap` (not requested).
- A user belongs to **one** center. Moving a person between centers is intentionally not offered (history stays where it
  happened); it is a trusted/service operation.
- A center leader invites volunteers into their own center, but **making** someone a center leader is the chapter leader's action.
- Deactivating a center only marks it inactive; its people and records are kept.
- The chapter leader's selected center is stored per account (not per browser tab).
- Subject-specific schedule is not enforced on writes (by design, section 7).
- Not run here: a browser walkthrough of the new screens (there is no Supabase/GoTrue in the build sandbox). The new screens are
  type-checked, built, statically checked and exercised through their repository/API/RLS layer; do one manual click-through on
  a staging project before production.
