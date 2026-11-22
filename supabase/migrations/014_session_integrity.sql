-- 014_session_integrity.sql
-- Run once, in order, after 013. Safe to re-run (CREATE OR REPLACE only). Changes NO data
-- and removes NO constraint: it replaces three functions from 013 so that rules the
-- database must own are enforced by the database and not only by the API.
--
-- Phase 1.1 audit fixes
--   1. SESSION INSERT VALIDATION. Everyone except service_role (volunteers AND admins) must
--      create a session as `in_progress` with no completion/cancellation details; `created_at`
--      is stamped by the server. A session becomes `completed` only by filing its debrief and
--      `cancelled` only through the cancel transition. service_role stays unrestricted (seed,
--      ops, backfill). Cancelling/completing now also stamps the time on the server instead of
--      trusting a client-supplied `cancelled_at`/`completed_at`.
--   2. CONCURRENCY. Debrief->session linking takes a transaction-scoped advisory lock keyed on
--      (student, volunteer, date), so two simultaneous debriefs cannot both create a session.
--      The loser re-reads the committed state and gets either a readable "already filed"
--      conflict or, when it is safe, attaches to the session the winner created. If a racing
--      session insert still hits the unique index (uq_sessions_open), the trigger re-reads the
--      existing open session and attaches instead of failing. Attaching a second debrief to a
--      session that already has a live one is refused with a readable message.
--   3. ONE LIVE DEBRIEF PER VOLUNTEER/STUDENT/DATE holds across sessions too: starting a session,
--      or attaching a debrief to a specific session, is refused when another non-cancelled
--      session of the same volunteer/student/date already has a live debrief (non-service roles;
--      legacy duplicates are untouched).
--   The existing unique indexes (uq_sessions_open, uq_progress_one_live_debrief_per_session)
--   are untouched and remain the last line of defence.
begin;

-- One transaction-scoped lock per student/volunteer/date: every "find or create the session /
-- is there already a debrief" decision takes it, so concurrent requests are serialised and the
-- second one sees what the first committed. Re-entrant within a transaction.
create or replace function lock_session_slot(p_student uuid, p_volunteer uuid, p_date date)
returns void language sql as $$
  select pg_advisory_xact_lock(hashtextextended('edutrack:session:' || p_student::text || ':' || p_volunteer::text || ':' || p_date::text, 0));
$$;

create or replace function guard_session_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_att attendance_status;
  v_trusted boolean := (auth.role() = 'service_role');
begin
  if not v_trusted then
    -- Rule 1: a new session always starts open, with nothing fabricated.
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
    if new.session_date > current_date then
      raise exception 'A session cannot be dated in the future.' using errcode = '23514', hint = 'edutrack_rule';
    end if;
    if not is_admin() and new.session_date < current_date - 14 then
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

create or replace function guard_session_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_live_debriefs int;
  v_other_open int;
begin
  if auth.role() = 'service_role' then
    return new;
  end if;

  if new.student_id is distinct from old.student_id
     or new.volunteer_id is distinct from old.volunteer_id
     or new.session_date is distinct from old.session_date
     or new.created_at is distinct from old.created_at then
    raise exception 'A session''s student, volunteer and date cannot be changed.' using errcode = '42501', hint = 'edutrack_rule';
  end if;

  if new.status is not distinct from old.status then
    if new.completed_at is distinct from old.completed_at or new.cancelled_at is distinct from old.cancelled_at
       or new.cancel_reason is distinct from old.cancel_reason then
      raise exception 'Session timestamps and reason are set by status changes only.' using errcode = '42501', hint = 'edutrack_rule';
    end if;
    return new;
  end if;

  if old.status = 'cancelled' then
    raise exception 'A cancelled session cannot be reopened.' using errcode = '23514', hint = 'edutrack_rule';
  end if;

  if new.status = 'completed' then
    if old.status = 'in_progress' and current_setting('edutrack.session_transition', true) = 'on' then
      new.completed_at := now();            -- server time, never client-supplied
      return new;
    end if;
    raise exception 'A session is completed by filing its debrief.' using errcode = '23514', hint = 'edutrack_rule';
  end if;

  if new.status = 'cancelled' then
    if old.status = 'completed' then
      if not is_admin() then
        raise exception 'Only an admin can cancel a completed session.' using errcode = '42501', hint = 'edutrack_rule';
      end if;
      select count(*) into v_live_debriefs from progress where session_id = old.id and verification_status <> 'rejected';
      if v_live_debriefs > 0 then
        raise exception 'Reject this session''s debrief before cancelling the session.' using errcode = '23514', hint = 'edutrack_rule';
      end if;
    elsif not (is_admin() or old.volunteer_id = auth.uid()) then
      raise exception 'Only the session''s volunteer or an admin can cancel it.' using errcode = '42501', hint = 'edutrack_rule';
    end if;

    new.cancelled_at := now();              -- server time, never client-supplied
    new.completed_at := old.completed_at;   -- cancelling never rewrites when it was completed

    select count(*) into v_other_open from sessions
    where volunteer_id = old.volunteer_id and session_date = old.session_date
      and id <> old.id and status <> 'cancelled';
    if v_other_open = 0 then
      perform set_config('edutrack.attendance_cleanup', 'on', true);
      delete from attendance
      where volunteer_id = old.volunteer_id and session_date = old.session_date
        and status = 'present' and notes = 'Auto-marked present: session logged';
      perform set_config('edutrack.attendance_cleanup', 'off', true);
    end if;
    return new;
  end if;

  raise exception 'Invalid session status change.' using errcode = '23514', hint = 'edutrack_rule';
end;
$$;

create or replace function link_progress_to_session()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s sessions%rowtype;
begin
  -- progress RLS is evaluated AFTER BEFORE-triggers, so repeat its author check here:
  -- nobody may create a session on someone else's behalf through a debrief insert.
  if auth.role() <> 'service_role' and not is_admin()
     and not (new.volunteer_id is not distinct from auth.uid() and is_active_user()) then
    raise exception 'new row violates row-level security policy for table "progress"' using errcode = '42501';
  end if;

  if new.session_id is not null then
    -- Explicit session: row-lock it so a concurrent debrief for the same session waits,
    -- then re-evaluate against what the winner committed.
    select * into s from sessions where id = new.session_id for update;
    if not found then
      raise exception 'Session not found.' using errcode = 'P0002', hint = 'edutrack_rule';
    end if;
    if s.student_id <> new.student_id or s.volunteer_id <> new.volunteer_id then
      raise exception 'This debrief does not match the session''s student and volunteer.' using errcode = '23514', hint = 'edutrack_rule';
    end if;
    if s.status = 'cancelled' then
      raise exception 'This session was cancelled; start a new session.' using errcode = '23514', hint = 'edutrack_rule';
    end if;
    if exists (select 1 from progress p where p.session_id = s.id and p.verification_status <> 'rejected') then
      raise exception 'This session already has a debrief. If it was rejected, resubmit once the rejection is recorded.'
        using errcode = '23505', hint = 'edutrack_rule';
    end if;
    -- the volunteer-student-date rule also holds across sessions
    perform lock_session_slot(s.student_id, s.volunteer_id, s.session_date);
    if exists (
      select 1 from sessions ss join progress p on p.session_id = ss.id
      where ss.student_id = s.student_id and ss.volunteer_id = s.volunteer_id
        and ss.session_date = s.session_date and ss.id <> s.id and ss.status <> 'cancelled'
        and p.verification_status <> 'rejected'
    ) then
      raise exception 'A debrief for this student on % has already been filed by this volunteer.', s.session_date
        using errcode = '23505', hint = 'edutrack_rule';
    end if;
    new.session_date := s.session_date;
    return new;
  end if;

  -- Serialise every "find or create the session" decision for the same
  -- student/volunteer/date. Transaction-scoped: released automatically at commit/rollback.
  perform lock_session_slot(new.student_id, new.volunteer_id, new.session_date);

  -- 1) this volunteer's open session for the student/date
  select * into s from sessions
  where student_id = new.student_id and volunteer_id = new.volunteer_id
    and session_date = new.session_date and status = 'in_progress'
  for update;
  if found then new.session_id := s.id; return new; end if;

  -- 2) a completed session whose debrief was rejected -> resubmit against it
  select ss.* into s from sessions ss
  where ss.student_id = new.student_id and ss.volunteer_id = new.volunteer_id
    and ss.session_date = new.session_date and ss.status = 'completed'
    and exists (select 1 from progress p where p.session_id = ss.id)
    and not exists (select 1 from progress p where p.session_id = ss.id and p.verification_status <> 'rejected')
  order by ss.created_at desc limit 1
  for update;
  if found then new.session_id := s.id; return new; end if;

  -- 3) duplicate guard: a live debrief already exists for this student/volunteer/date
  if exists (
    select 1 from sessions ss join progress p on p.session_id = ss.id
    where ss.student_id = new.student_id and ss.volunteer_id = new.volunteer_id
      and ss.session_date = new.session_date and ss.status <> 'cancelled'
      and p.verification_status <> 'rejected'
  ) then
    raise exception 'A debrief for this student on % has already been filed by this volunteer.', new.session_date
      using errcode = '23505', hint = 'edutrack_rule';
  end if;

  -- 4) new session (attendance + date rules are enforced by guard_session_insert).
  --    If a session START raced us past the lock (an explicit begin does not take it), the
  --    unique index fires; re-read the open session that now exists and attach to it.
  begin
    insert into sessions (student_id, volunteer_id, session_date, status)
    values (new.student_id, new.volunteer_id, new.session_date, 'in_progress')
    returning id into new.session_id;
  exception when unique_violation then
    select * into s from sessions
    where student_id = new.student_id and volunteer_id = new.volunteer_id
      and session_date = new.session_date and status = 'in_progress';
    if not found then
      raise exception 'Another request for this student and date was in progress; please try again.'
        using errcode = '40001', hint = 'edutrack_rule';
    end if;
    new.session_id := s.id;
  end;
  return new;
end;
$$;

commit;
