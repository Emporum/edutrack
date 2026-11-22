-- 012_workflow_logic_fixes.sql
-- Run once, in order, after 011. Additive: no data is rewritten.
--
-- 1. ROTATION: volunteers rotate on weekends and may cover any student, so a
--    volunteer no longer needs an assignment to log a debrief. Assignments
--    now mean "regular tutor" (used for the dashboard), not permission.
-- 2. PROVISIONAL COUNTING: a pending debrief (awaiting its circle lead) counts
--    toward continuity; only a REJECTED debrief is ignored. If a lead later
--    rejects it, every view below recomputes automatically.
-- 3. REVISION FLAG: "needs_help" now counts like "not_understood" (matches the
--    roadmap engine), and staleness is measured from the last real session,
--    not from students.updated_at (which any record edit would reset).
-- 4. EFFORT RANKING: ranking_score shrinks each average toward the program-wide
--    average (prior weight = 3 sessions), so one 10/10 no longer outranks a
--    long, consistent record.

-- 1. Rotation ---------------------------------------------------------------
drop policy if exists "progress_insert_own_assignment" on progress;
drop policy if exists "progress_insert_active_volunteer" on progress;
create policy "progress_insert_active_volunteer" on progress for insert
  with check (
    is_admin()
    or (
      volunteer_id = auth.uid()
      and is_active_user()
      and exists (select 1 from students s where s.id = student_id and s.is_active)
    )
  );

create index if not exists idx_progress_student_session
  on progress (student_id, session_date desc, created_at desc);

-- 2 + 3. Continuity views ---------------------------------------------------
drop view if exists students_needing_revision;
drop view if exists latest_progress;

create view latest_progress as
select distinct on (p.student_id)
  p.*,
  coalesce(v.preferred_name, v.name) as volunteer_name
from progress p
join volunteers v on v.id = p.volunteer_id
where p.verification_status <> 'rejected'
order by p.student_id, p.session_date desc, p.created_at desc;

create view students_needing_revision as
with ranked as (
  select
    p.*,
    row_number() over (
      partition by p.student_id order by p.session_date desc, p.created_at desc
    ) as rn
  from progress p
  where p.verification_status <> 'rejected'
),
flags as (
  select
    s.id as student_id, s.name, s.grade, s.created_at as student_created_at,
    (select max(session_date) from progress q
      where q.student_id = s.id and q.verification_status <> 'rejected') as last_session,
    coalesce(
      r1.english_status in ('not_understood','needs_help')
      and r2.english_status in ('not_understood','needs_help'), false) as english_double_red,
    coalesce(
      r1.math_status in ('not_understood','needs_help')
      and r2.math_status in ('not_understood','needs_help'), false) as math_double_red
  from students s
  left join ranked r1 on r1.student_id = s.id and r1.rn = 1
  left join ranked r2 on r2.student_id = s.id and r2.rn = 2
  where s.is_active
)
select
  student_id, name, grade,
  coalesce(last_session::timestamptz, student_created_at) as last_activity,
  english_double_red, math_double_red,
  (coalesce(last_session::timestamptz, student_created_at) < now() - interval '14 days') as stale
from flags
where english_double_red or math_double_red
   or coalesce(last_session::timestamptz, student_created_at) < now() - interval '14 days';

alter view latest_progress set (security_invoker = true);
alter view students_needing_revision set (security_invoker = true);

-- 4. Fairer effort ranking --------------------------------------------------
-- Effort stays VERIFIED-ONLY on purpose: a ranking should not move on
-- unreviewed ratings. ranking_score = (n*avg + 3*global_avg) / (n + 3).
drop view if exists student_effort_leaderboard;
drop view if exists student_effort_leaderboard_by_circle;

create view student_effort_leaderboard
  with (security_invoker = true) as
with g as (
  select coalesce(avg(effort_score), 7)::numeric as global_avg
  from progress where verification_status = 'verified' and effort_score is not null
)
select
  s.id as student_id,
  s.name as student_name,
  es.average_effort_score,
  es.effort_score_count,
  round(((es.effort_score_count * es.average_effort_score) + 3 * g.global_avg)
        / (es.effort_score_count + 3), 2) as ranking_score,
  ec.learning_circle_id,
  ec.learning_circle_name
from students s
join student_effort_summary es on es.student_id = s.id
cross join g
left join student_effort_circle ec on ec.student_id = s.id
where s.is_active;

create view student_effort_leaderboard_by_circle
  with (security_invoker = true) as
with g as (
  select coalesce(avg(effort_score), 7)::numeric as global_avg
  from progress where verification_status = 'verified' and effort_score is not null
),
agg as (
  select p.learning_circle_id, s.id as student_id, s.name as student_name,
         avg(p.effort_score)::numeric as avg_score, count(p.effort_score) as n
  from progress p
  join students s on s.id = p.student_id
  where p.verification_status = 'verified' and p.effort_score is not null and s.is_active
  group by p.learning_circle_id, s.id, s.name
)
select
  a.learning_circle_id,
  lc.name as learning_circle_name,
  a.student_id,
  a.student_name,
  round(a.avg_score, 1) as average_effort_score,
  a.n as effort_score_count,
  round(((a.n * a.avg_score) + 3 * g.global_avg) / (a.n + 3), 2) as ranking_score
from agg a
cross join g
join learning_circles lc on lc.id = a.learning_circle_id;
