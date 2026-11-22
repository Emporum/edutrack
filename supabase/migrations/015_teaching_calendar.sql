-- 015_teaching_calendar.sql
-- Run once, in order, after 014. Safe to re-run. Changes NO stored data: no session_date,
-- attendance date, progress row, debrief or grade is rewritten; it adds two functions, changes
-- two column DEFAULTs (metadata only — no table rewrite) and replaces two objects.
--
-- WHY: the NGO's teaching calendar is Asia/Kolkata. Until now the database decided "today" with
-- `current_date`, which follows the DATABASE SESSION timezone (UTC on Supabase), while the
-- app produced yet other dates. Between 00:00 and 05:30 IST the two disagree, so a session
-- logged just after midnight IST was dated the previous day and a volunteer logging "today"
-- could be refused as "in the future". We do NOT change the database timezone (that would
-- silently alter unrelated timestamp behaviour); instead every calendar-date decision goes
-- through these two functions, which name the zone explicitly:
--     teaching_date_of(ts)  - the teaching-calendar date of an instant (pure, tz-independent)
--     teaching_today()      - teaching_date_of(now())
-- The application counterpart is lib/utils/teachingCalendar.ts; the two must agree.
--
-- WHAT CHANGES
--   1. sessions.session_date and progress.session_date default to teaching_today().
--   2. guard_session_insert (from 014): the "not in the future" and "at most 14 days ago"
--      checks compare against teaching_today(). Everything else in the function is
--      byte-for-byte the 014 logic: same rules, same 14-day volunteer window, same admin
--      back-dating, same trusted service_role path, same advisory lock + duplicate refusal.
--   3. students_needing_revision (from 012): "stale" = last session (or, with no session, the
--      day the student was added, in IST) is 14 or more teaching days ago. Same threshold as
--      before, but measured in whole teaching days instead of "now() - 14 days" against a
--      timestamp cast in the session timezone. last_activity keeps its previous value
--      (midnight UTC of the last session date), now spelled so it no longer depends on the
--      session timezone.
--   Attendance has no date default and no "future/backdating" restriction in the database, so
--   there is nothing to change there; attendance dates are supplied by the caller and are
--   stored exactly as given. (The auto-attendance row created when a session starts takes the
--   session's own date.)
begin;

create or replace function teaching_date_of(p_ts timestamptz)
returns date language sql immutable parallel safe as $$
  select (p_ts at time zone 'Asia/Kolkata')::date
$$;

create or replace function teaching_today()
returns date language sql stable parallel safe as $$
  select teaching_date_of(now())
$$;

alter table sessions alter column session_date set default teaching_today();
alter table progress alter column session_date set default teaching_today();

create or replace function guard_session_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_att attendance_status;
  v_trusted boolean := (auth.role() = 'service_role');
begin
  if not v_trusted then
    -- a new session always starts open, with nothing fabricated
    if new.status is distinct from 'in_progress' then
      raise exception 'A new session must start as in progress; it is completed by filing its debrief.'
        using errcode = '23514', hint = 'edutrack_rule';
    end if;
    if new.completed_at is not null or new.cancelled_at is not null or new.cancel_reason is not null then
      raise exception 'Session completion and cancellation details are set by the system, not on creation.'
        using errcode = '23514', hint = 'edutrack_rule';
    end if;
    new.created_at := now();
  end if;

  perform lock_session_slot(new.student_id, new.volunteer_id, new.session_date);

  if not v_trusted and exists (
    select 1 from sessions ss join progress p on p.session_id = ss.id
    where ss.student_id = new.student_id and ss.volunteer_id = new.volunteer_id
      and ss.session_date = new.session_date and ss.status <> 'cancelled'
      and p.verification_status <> 'rejected'
  ) then
    raise exception 'A debrief for this student on % has already been filed by this volunteer.', new.session_date
      using errcode = '23505', hint = 'edutrack_rule';
  end if;

  if not exists (select 1 from students where id = new.student_id and is_active) then
    raise exception 'This student is not active.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  if not exists (select 1 from volunteers where id = new.volunteer_id and is_active) then
    raise exception 'This volunteer is not active.' using errcode = '23514', hint = 'edutrack_rule';
  end if;

  if not v_trusted then
    if new.session_date > teaching_today() then
      raise exception 'A session cannot be dated in the future.' using errcode = '23514', hint = 'edutrack_rule';
    end if;
    if not is_admin() and new.session_date < teaching_today() - 14 then
      raise exception 'Sessions can be logged at most 14 days after they happen; ask an admin to back-date this one.'
        using errcode = '23514', hint = 'edutrack_rule';
    end if;
  end if;

  select status into v_att from attendance
  where volunteer_id = new.volunteer_id and session_date = new.session_date;

  if v_att in ('absent', 'excused') then
    raise exception 'This volunteer is marked % on %; correct the attendance record before logging a session.',
      v_att, new.session_date using errcode = '23514', hint = 'edutrack_rule';
  end if;

  if v_att is null then
    insert into attendance (volunteer_id, session_date, status, marked_by, notes)
    values (new.volunteer_id, new.session_date, 'present', auth.uid(), 'Auto-marked present: session logged')
    on conflict (volunteer_id, session_date) do nothing;
  end if;

  return new;
end;
$$;

-- "Stale" measured in whole teaching-calendar days. Output columns and meaning are unchanged.
drop view if exists students_needing_revision;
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
  coalesce(last_session::timestamp at time zone 'UTC', student_created_at) as last_activity,
  english_double_red, math_double_red,
  (coalesce(last_session, teaching_date_of(student_created_at)) <= teaching_today() - 14) as stale
from flags
where english_double_red or math_double_red
   or coalesce(last_session, teaching_date_of(student_created_at)) <= teaching_today() - 14;

alter view students_needing_revision set (security_invoker = true);

commit;
