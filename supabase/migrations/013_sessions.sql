-- 013_sessions.sql
-- Run once, in order, after 012. NON-DESTRUCTIVE: adds a table, a nullable-then-
-- backfilled column and triggers; no existing row is deleted or rewritten except
-- progress.session_id being filled in. The whole file runs in one transaction, so a
-- failure leaves the database exactly as it was.
--
-- WHAT A SESSION IS
--   One volunteer teaching one student on one date. It is the join point between
--   attendance (volunteer + date), the debrief (progress row) and verification
--   (state on the debrief). Rules enforced IN THE DATABASE (not just the app):
--   1. Every debrief belongs to exactly one session (progress.session_id, NOT NULL).
--      A debrief filed without a session creates/reuses one automatically, so direct
--      API/REST writes cannot bypass the model.
--   2. Starting a session records the volunteer as PRESENT for that date if no
--      attendance row exists yet; if they are already marked absent/excused the
--      session is refused (an admin must correct attendance first).
--   3. Attendance cannot be changed to absent/excused while the volunteer has a live
--      session that day (in progress, or completed with a non-rejected debrief).
--   4. A session has at most ONE live (non-rejected) debrief. A rejected debrief frees
--      the session so the volunteer can resubmit against the same session.
--   5. Status: in_progress -> completed (only by filing the debrief), in_progress ->
--      cancelled (owner or admin), completed -> cancelled (admin only, and only when no
--      live debrief remains). cancelled is terminal. student/volunteer/date are immutable.
--   6. Non-admin volunteers may only start sessions dated within the last 14 days and
--      never in the future. Admins may back-date further. service_role is unrestricted
--      (seed/ops).
--   7. Verification still lives on the debrief; session_overview derives one state per
--      session from the debrief's verification_status.
begin;

do $$ begin
  if not exists (select 1 from pg_type where typname = 'session_status') then
    create type session_status as enum ('in_progress', 'completed', 'cancelled');
  end if;
end $$;

create table if not exists sessions (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references students (id) on delete cascade,
  volunteer_id  uuid not null references volunteers (id) on delete restrict,
  session_date  date not null default current_date,
  status        session_status not null default 'in_progress',
  created_at    timestamptz not null default now(),
  completed_at  timestamptz,
  cancelled_at  timestamptz,
  cancel_reason text
);

-- One OPEN session per (student, volunteer, date): prevents double-start on a double click.
create unique index if not exists uq_sessions_open
  on sessions (student_id, volunteer_id, session_date) where status = 'in_progress';
create index if not exists idx_sessions_student_date   on sessions (student_id, session_date desc);
create index if not exists idx_sessions_volunteer_date on sessions (volunteer_id, session_date desc);
create index if not exists idx_sessions_date           on sessions (session_date);

alter table progress add column if not exists session_id uuid references sessions (id);
create index if not exists idx_progress_session on progress (session_id);

-- Backfill: every existing debrief becomes one completed session. The session id reuses
-- the progress id, so the mapping is deterministic and re-runnable. Attendance is NOT
-- invented for historical sessions (no auto-present), and historical conflicts
-- (e.g. "absent" + a debrief that day) are left untouched for admins to review.
insert into sessions (id, student_id, volunteer_id, session_date, status, created_at, completed_at)
select p.id, p.student_id, p.volunteer_id, p.session_date, 'completed', p.created_at, p.created_at
from progress p
where p.session_id is null
on conflict (id) do nothing;

update progress set session_id = id where session_id is null;

alter table progress alter column session_id set not null;

-- At most one LIVE (non-rejected) debrief per session; a rejected one may be replaced.
create unique index if not exists uq_progress_one_live_debrief_per_session
  on progress (session_id) where verification_status <> 'rejected';

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table sessions enable row level security;

drop policy if exists "sessions_select_all" on sessions;
create policy "sessions_select_all" on sessions for select using (auth.role() = 'authenticated');
drop policy if exists "sessions_insert_own_or_admin" on sessions;
create policy "sessions_insert_own_or_admin" on sessions for insert
  with check (is_admin() or (volunteer_id = auth.uid() and is_active_user()));
drop policy if exists "sessions_update_own_or_admin" on sessions;
create policy "sessions_update_own_or_admin" on sessions for update
  using (is_admin() or (volunteer_id = auth.uid() and is_active_user()))
  with check (is_admin() or (volunteer_id = auth.uid() and is_active_user()));
drop policy if exists "sessions_admin_delete" on sessions;
create policy "sessions_admin_delete" on sessions for delete using (is_admin());

-- ---------------------------------------------------------------------------
-- Rule 2 + 6: session insert guard (+ auto attendance)
-- ---------------------------------------------------------------------------
create or replace function guard_session_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_att attendance_status;
  v_trusted boolean := (auth.role() = 'service_role');
begin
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

drop trigger if exists trg_guard_session_insert on sessions;
create trigger trg_guard_session_insert before insert on sessions
for each row execute function guard_session_insert();

-- ---------------------------------------------------------------------------
-- Rule 5: session update guard (immutability + status machine)
-- ---------------------------------------------------------------------------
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
      new.completed_at := coalesce(new.completed_at, now());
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

    new.cancelled_at := coalesce(new.cancelled_at, now());

    -- If the only reason this volunteer was marked present that day was this session
    -- (auto-marked), un-mark them when their last live session is cancelled.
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

drop trigger if exists trg_guard_session_update on sessions;
create trigger trg_guard_session_update before update on sessions
for each row execute function guard_session_update();

-- ---------------------------------------------------------------------------
-- Rule 1 + 4: every debrief is linked to a session
-- ---------------------------------------------------------------------------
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
    new.session_date := s.session_date;
    return new;
  end if;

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

  -- 4) new session (attendance + date rules are enforced by guard_session_insert)
  insert into sessions (student_id, volunteer_id, session_date, status)
  values (new.student_id, new.volunteer_id, new.session_date, 'in_progress')
  returning id into new.session_id;
  return new;
end;
$$;

drop trigger if exists trg_link_progress_to_session on progress;
create trigger trg_link_progress_to_session before insert on progress
for each row execute function link_progress_to_session();

create or replace function complete_session_on_debrief()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('edutrack.session_transition', 'on', true);
  update sessions set status = 'completed', completed_at = coalesce(completed_at, now())
  where id = new.session_id and status = 'in_progress';
  perform set_config('edutrack.session_transition', 'off', true);
  return null;
end;
$$;

drop trigger if exists trg_complete_session_on_debrief on progress;
create trigger trg_complete_session_on_debrief after insert on progress
for each row execute function complete_session_on_debrief();

-- ---------------------------------------------------------------------------
-- Rule 3: attendance vs live sessions
-- (service_role is exempt: seed and support tooling.)
-- ---------------------------------------------------------------------------
create or replace function guard_attendance_vs_sessions()
returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.role() = 'service_role' then return new; end if;
  if new.status in ('absent', 'excused') then
    select count(*) into n from sessions s
    where s.volunteer_id = new.volunteer_id and s.session_date = new.session_date
      and s.status <> 'cancelled'
      and (s.status = 'in_progress'
           or exists (select 1 from progress p where p.session_id = s.id and p.verification_status <> 'rejected'));
    if n > 0 then
      raise exception 'Cannot mark this volunteer % on %: they have % session(s) that day. Cancel the session or reject its debrief first.',
        new.status, new.session_date, n using errcode = '23514', hint = 'edutrack_rule';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_attendance_vs_sessions on attendance;
create trigger trg_guard_attendance_vs_sessions before insert or update of status on attendance
for each row execute function guard_attendance_vs_sessions();

-- Deleting a volunteer's attendance for a day on which they have a live session would
-- leave that session without attendance; refuse it (admins: cancel the session first).
create or replace function guard_attendance_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() = 'service_role' or current_setting('edutrack.attendance_cleanup', true) = 'on' then
    return old;
  end if;
  if exists (
    select 1 from sessions s
    where s.volunteer_id = old.volunteer_id and s.session_date = old.session_date and s.status <> 'cancelled'
      and (s.status = 'in_progress'
           or exists (select 1 from progress p where p.session_id = s.id and p.verification_status <> 'rejected'))
  ) then
    raise exception 'Cannot remove attendance for % on %: they have a session that day. Cancel the session or reject its debrief first.',
      (select name from volunteers where id = old.volunteer_id), old.session_date
      using errcode = '23514', hint = 'edutrack_rule';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_guard_attendance_delete on attendance;
create trigger trg_guard_attendance_delete before delete on attendance
for each row execute function guard_attendance_delete();

-- ---------------------------------------------------------------------------
-- One row per session with its attendance + debrief + a single derived state
-- ---------------------------------------------------------------------------
drop view if exists session_overview;
create view session_overview with (security_invoker = true) as
select
  s.id as session_id,
  s.student_id,
  st.name as student_name,
  s.volunteer_id,
  coalesce(v.preferred_name, v.name) as volunteer_name,
  s.session_date,
  s.status as session_status,
  a.status as attendance_status,
  d.progress_id,
  d.verification_status as debrief_status,
  d.learning_circle_id,
  d.effort_score,
  case
    when s.status = 'cancelled'  then 'cancelled'
    when s.status = 'in_progress' then 'in_progress'
    when d.verification_status = 'pending'  then 'awaiting_verification'
    when d.verification_status = 'verified' then 'recorded'
    when d.verification_status = 'rejected' then 'debrief_rejected'
    else 'completed'
  end as state,
  (s.status = 'completed' and coalesce(d.verification_status, 'rejected') <> 'rejected') as counts_for_coverage,
  s.created_at,
  s.completed_at,
  s.cancelled_at,
  s.cancel_reason
from sessions s
join students st on st.id = s.student_id
join volunteers v on v.id = s.volunteer_id
left join attendance a on a.volunteer_id = s.volunteer_id and a.session_date = s.session_date
left join lateral (
  select p.id as progress_id, p.verification_status, p.learning_circle_id, p.effort_score
  from progress p
  where p.session_id = s.id
  order by (p.verification_status = 'rejected') asc, p.created_at desc
  limit 1
) d on true;

-- ---------------------------------------------------------------------------
-- Volunteer purge must also move sessions to the tombstone volunteer
-- (sessions.volunteer_id is ON DELETE RESTRICT, like progress.volunteer_id).
-- ---------------------------------------------------------------------------
create or replace function purge_volunteer(p_volunteer_id uuid)
returns void
language plpgsql
security definer
as $$
declare
  v_tombstone_id constant uuid := 'ffffffff-ffff-ffff-ffff-ffffffffffff';
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'purge_volunteer can only be called with the service-role key.' using errcode = '42501';
  end if;

  if p_volunteer_id = v_tombstone_id then
    raise exception 'Cannot purge the reserved "Former volunteer" tombstone row.' using errcode = '42501';
  end if;

  if exists (
    select 1 from learning_circles where lead_admin_id = p_volunteer_id and is_active
  ) then
    raise exception 'This volunteer still leads an active Learning Circle — reassign its lead before purging.' using errcode = '23514';
  end if;

  update progress set volunteer_id = v_tombstone_id where volunteer_id = p_volunteer_id;
  update sessions set volunteer_id = v_tombstone_id where volunteer_id = p_volunteer_id;

  update assignments set assigned_by = null where assigned_by = p_volunteer_id;
  update attendance set marked_by = null where marked_by = p_volunteer_id;
  update student_roadmap_positions set set_by = null where set_by = p_volunteer_id;
  update learning_circle_members set added_by = null where added_by = p_volunteer_id;
  update learning_circles set created_by = null where created_by = p_volunteer_id;
  update progress set verified_by = null where verified_by = p_volunteer_id;
  update progress set edited_by = null where edited_by = p_volunteer_id;

  delete from volunteers where id = p_volunteer_id;
  delete from auth.users where id = p_volunteer_id;
end;
$$;

revoke execute on function purge_volunteer(uuid) from public, anon, authenticated;
grant execute on function purge_volunteer(uuid) to service_role;

commit;
