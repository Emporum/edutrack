-- ============================================================================
-- Session workflow regression tests — migrations 012 + 013.
-- Runs in ONE transaction and ROLLS BACK, so it is safe against a scratch project.
-- Local:    scripts/run-db-tests.sh
-- Supabase: paste into the SQL editor of a scratch project that has schema.sql
--           (or migrations through 013) applied.
-- NOTE: every date here is relative to teaching_today() (Asia/Kolkata, migration 015), never current_date,
-- so the suite gives the same result at any hour of the day.
-- Every check either prints "PASSED: ..." or raises "FAILED: ..." and stops the script.
-- ============================================================================
begin;

create schema test_helpers;
grant usage on schema test_helpers to anon, authenticated, service_role;

create function test_helpers.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role'; execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end $$;
create function test_helpers.as_service() returns void language plpgsql as $$
begin
  execute 'reset role'; execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end $$;
create function test_helpers.as_anon() returns void language plpgsql as $$
begin
  execute 'reset role'; execute 'set local role anon';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end $$;
create function test_helpers.check(p_ok boolean, p_name text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAILED: %', p_name; end if;
  raise notice 'PASSED: %', p_name;
end $$;
create function test_helpers.expect_error(p_sql text, p_state text, p_like text, p_name text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state and (p_like is null or sqlerrm ilike '%' || p_like || '%') then
      raise notice 'PASSED: %', p_name; return;
    end if;
    raise exception 'FAILED: % (got % / %)', p_name, sqlstate, sqlerrm;
  end;
  raise exception 'FAILED: % (no error was raised)', p_name;
end $$;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fixtures (service_role). Rotation: V1/V2 are NOT assigned to any student.
-- ---------------------------------------------------------------------------
select test_helpers.as_service();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000501', 'v1@example.com'),
  ('00000000-0000-0000-0000-000000000502', 'v2@example.com'),
  ('00000000-0000-0000-0000-000000000503', 'adm@example.com'),
  ('00000000-0000-0000-0000-000000000504', 'lead@example.com'),
  ('00000000-0000-0000-0000-000000000505', 'gone@example.com');
insert into volunteers (id, name, email, role, is_active) values
  ('00000000-0000-0000-0000-000000000501', 'V1', 'v1@example.com', 'volunteer', true),
  ('00000000-0000-0000-0000-000000000502', 'V2 (circle member)', 'v2@example.com', 'volunteer', true),
  ('00000000-0000-0000-0000-000000000503', 'Admin', 'adm@example.com', 'admin', true),
  ('00000000-0000-0000-0000-000000000504', 'Circle lead', 'lead@example.com', 'admin', true),
  ('00000000-0000-0000-0000-000000000505', 'Deactivated', 'gone@example.com', 'volunteer', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active, name = excluded.name;
insert into students (id, name, grade, is_active) values
  ('00000000-0000-0000-0000-000000000601', 'S1', 4, true),
  ('00000000-0000-0000-0000-000000000602', 'S2', 4, true),
  ('00000000-0000-0000-0000-000000000603', 'S3 inactive', 4, false),
  ('00000000-0000-0000-0000-000000000604', 'S4 revision', 5, true),
  ('00000000-0000-0000-0000-000000000605', 'S5 pending', 5, true),
  ('00000000-0000-0000-0000-000000000606', 'S6 stale', 5, true),
  ('00000000-0000-0000-0000-000000000607', 'S7 effort single 10', 5, true),
  ('00000000-0000-0000-0000-000000000608', 'S8 effort long record', 5, true),
  ('00000000-0000-0000-0000-000000000609', 'S9 effort filler', 5, true),
  ('00000000-0000-0000-0000-00000000060a', 'S10 verification', 5, true),
  ('00000000-0000-0000-0000-00000000060b', 'S11 cascade', 5, true);
insert into learning_circles (id, name, lead_admin_id) values
  ('00000000-0000-0000-0000-000000000701', 'Circle One', '00000000-0000-0000-0000-000000000504');
insert into learning_circle_members (circle_id, volunteer_id) values
  ('00000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-000000000502');
update volunteers set is_active = false where id = '00000000-0000-0000-0000-000000000505';

-- ===========================================================================
-- A. Session creation + rotation + attendance (V1 is unassigned to S1)
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score)
values ('00000000-0000-0000-0000-000000000601', '00000000-0000-0000-0000-000000000501', 'Fractions', 'independent', 7);

do $$ declare s sessions; p progress; a attendance; begin
  select * into p from progress where student_id = '00000000-0000-0000-0000-000000000601';
  select * into s from sessions where id = p.session_id;
  perform test_helpers.check(s.id is not null and s.volunteer_id = p.volunteer_id and s.student_id = p.student_id
    and s.session_date = p.session_date, 'A1 rotation: unassigned volunteer can log; a linked session is created automatically');
  perform test_helpers.check(s.status = 'completed' and s.completed_at is not null, 'A2 session is completed once its debrief exists');
  select * into a from attendance where volunteer_id = s.volunteer_id and session_date = s.session_date;
  perform test_helpers.check(a.status = 'present' and a.notes like 'Auto-marked present%', 'A3 attendance auto-recorded as present for that date');
end $$;

select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score)
  values ('00000000-0000-0000-0000-000000000601', '00000000-0000-0000-0000-000000000501', 'Fractions', 'independent', 7)$q$,
  '23505', 'already been filed', 'A4 a second live debrief for the same student/volunteer/date is refused');

-- explicit begin -> debrief completes it
insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501');
do $$ begin
  perform test_helpers.check((select status from sessions where student_id = '00000000-0000-0000-0000-000000000602') = 'in_progress',
    'A5 beginning a session creates an in_progress session');
end $$;
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501')$q$,
  '23505', null, 'A6 cannot open two sessions for the same student/volunteer/date');
insert into progress (student_id, volunteer_id, session_id, english_topic, english_status, effort_score)
select student_id, volunteer_id, id, 'Nouns', 'independent', 8 from sessions where student_id = '00000000-0000-0000-0000-000000000602';
do $$ declare s sessions; p progress; begin
  select * into s from sessions where student_id = '00000000-0000-0000-0000-000000000602';
  select * into p from progress where student_id = '00000000-0000-0000-0000-000000000602';
  perform test_helpers.check(s.status = 'completed' and p.session_id = s.id, 'A7 filing the debrief completes the in_progress session and links to it');
  perform test_helpers.check((select count(*) from sessions where student_id = s.student_id) = 1, 'A8 no duplicate session was created for the explicit-begin path');
end $$;

select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, session_id, math_topic, math_status, effort_score)
  select '00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', id, 'x', 'independent', 5
  from sessions where student_id = '00000000-0000-0000-0000-000000000601'$q$,
  '23514', 'does not match', 'A9 a debrief cannot attach to a session for a different student');

select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score)
  values ('00000000-0000-0000-0000-000000000603', '00000000-0000-0000-0000-000000000501', 'x', 'independent', 5)$q$,
  '23514', 'not active', 'A10 an inactive student cannot be taught/logged');

select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score)
  values ('00000000-0000-0000-0000-000000000601', '00000000-0000-0000-0000-000000000502', 'x', 'independent', 5)$q$,
  '42501', null, 'A11 a volunteer cannot file a debrief as someone else');

select test_helpers.as_user('00000000-0000-0000-0000-000000000505');
select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
  values ('00000000-0000-0000-0000-000000000601', '00000000-0000-0000-0000-000000000505', 'x', 'independent', 5, teaching_today() - 3)$q$,
  '42501', 'row-level security', 'A12 a deactivated volunteer is refused (RLS), not silently accepted');

-- ===========================================================================
-- B. Attendance <-> session rules
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');   -- admin
insert into attendance (volunteer_id, session_date, status) values
  ('00000000-0000-0000-0000-000000000501', teaching_today() - 5, 'absent');
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
  values ('00000000-0000-0000-0000-000000000601', '00000000-0000-0000-0000-000000000501', 'x', 'independent', 5, teaching_today() - 5)$q$,
  '23514', 'marked absent', 'B1 a volunteer marked absent cannot have a session that day');

select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
select test_helpers.expect_error($q$
  insert into attendance (volunteer_id, session_date, status) values
    ('00000000-0000-0000-0000-000000000501', teaching_today(), 'absent')
  on conflict (volunteer_id, session_date) do update set status = excluded.status$q$,
  '23514', 'they have', 'B2 admin cannot mark a volunteer absent on a day they taught');
update attendance set status = 'late' where volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today();
do $$ begin
  perform test_helpers.check((select status from attendance where volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today()) = 'late',
    'B3 admin can still adjust attendance to late on a teaching day');
end $$;

-- begin -> cancel un-marks the auto attendance
select test_helpers.as_user('00000000-0000-0000-0000-000000000502');
insert into sessions (student_id, volunteer_id, session_date) values
  ('00000000-0000-0000-0000-000000000601', '00000000-0000-0000-0000-000000000502', teaching_today() - 2);
do $$ begin
  perform test_helpers.check(exists (select 1 from attendance where volunteer_id = '00000000-0000-0000-0000-000000000502' and session_date = teaching_today() - 2 and status = 'present'),
    'B4 starting a session auto-marks present');
end $$;
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
select test_helpers.expect_error($q$
  update attendance set status = 'excused' where volunteer_id = '00000000-0000-0000-0000-000000000502' and session_date = teaching_today() - 2$q$,
  '23514', 'they have', 'B5 cannot excuse a volunteer with an in-progress session');
select test_helpers.as_user('00000000-0000-0000-0000-000000000502');
update sessions set status = 'cancelled', cancel_reason = 'student absent'
 where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000502' and session_date = teaching_today() - 2;
do $$ begin
  perform test_helpers.check(not exists (select 1 from attendance where volunteer_id = '00000000-0000-0000-0000-000000000502' and session_date = teaching_today() - 2),
    'B6 cancelling the only session removes the auto-marked attendance');
  perform test_helpers.check((select cancelled_at is not null from sessions where status = 'cancelled' and volunteer_id = '00000000-0000-0000-0000-000000000502'),
    'B7 cancellation is time-stamped');
end $$;
select test_helpers.expect_error($q$
  update sessions set status = 'in_progress' where status = 'cancelled' and volunteer_id = '00000000-0000-0000-0000-000000000502'$q$,
  '23514', 'cannot be reopened', 'B8 a cancelled session cannot be reopened');
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
insert into attendance (volunteer_id, session_date, status) values ('00000000-0000-0000-0000-000000000502', teaching_today() - 2, 'excused');
do $$ begin perform test_helpers.check(true, 'B9 after cancelling, admin can mark the volunteer excused for that date'); end $$;

select test_helpers.expect_error($q$
  delete from attendance where volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today()$q$,
  '23514', 'they have a session', 'B10 attendance cannot be deleted on a day the volunteer has a live session');

-- ===========================================================================
-- C. Session status machine + immutability
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
select test_helpers.expect_error($q$
  update sessions set session_date = teaching_today() - 1 where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today()$q$,
  '42501', 'cannot be changed', 'C1 session date is immutable');
select test_helpers.expect_error($q$
  update sessions set status = 'cancelled' where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today()$q$,
  '42501', 'Only an admin', 'C2 a volunteer cannot cancel a completed session');
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
select test_helpers.expect_error($q$
  update sessions set status = 'cancelled' where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today()$q$,
  '23514', 'Reject this session', 'C3 admin cannot cancel a session that still has a live debrief');
-- direct completion is refused: only filing the debrief completes a session
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-00000000060a', '00000000-0000-0000-0000-000000000501');
select test_helpers.expect_error($q$
  update sessions set status = 'completed' where student_id = '00000000-0000-0000-0000-00000000060a'$q$,
  '23514', 'filing its debrief', 'C4 a session cannot be marked completed without a debrief');

-- ===========================================================================
-- D. Verification: pending counts provisionally; rejection removes it; resubmission reuses the session
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000502');   -- V2: circle member
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date) values
  ('00000000-0000-0000-0000-000000000605', '00000000-0000-0000-0000-000000000502', 'Decimals', 'not_understood', 5, teaching_today() - 3),
  ('00000000-0000-0000-0000-000000000605', '00000000-0000-0000-0000-000000000502', 'Decimals', 'not_understood', 5, teaching_today() - 4);
do $$ begin
  perform test_helpers.check((select count(*) from progress where student_id = '00000000-0000-0000-0000-000000000605' and verification_status = 'pending') = 2,
    'D1 a circle member''s debriefs are filed as pending');
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3) = 'awaiting_verification',
    'D2 session_overview shows awaiting_verification');
  perform test_helpers.check(exists (select 1 from latest_progress where student_id = '00000000-0000-0000-0000-000000000605'),
    'D3 a pending debrief counts provisionally in latest_progress (continuity for the next volunteer)');
  perform test_helpers.check((select math_double_red from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000605'),
    'D4 two pending "not_understood" sessions already raise the revision flag');
  perform test_helpers.check((select counts_for_coverage from session_overview where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3),
    'D5 a pending session counts for weekend coverage');
end $$;
do $$ declare n int; begin
  update progress set verification_status = 'verified' where student_id = '00000000-0000-0000-0000-000000000605';
  get diagnostics n = row_count;
  perform test_helpers.check(n = 0, 'D6 a volunteer cannot verify their own debrief');
end $$;

select test_helpers.as_user('00000000-0000-0000-0000-000000000503');   -- a different admin, NOT the circle lead
select test_helpers.expect_error($q$
  update progress set verification_status = 'verified' where student_id = '00000000-0000-0000-0000-000000000605'$q$,
  '42501', 'lead admin', 'D7 only the circle''s lead admin can verify its debriefs');

select test_helpers.as_user('00000000-0000-0000-0000-000000000504');   -- the lead
update progress set verification_status = 'rejected'
 where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3;
do $$ begin
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3) = 'debrief_rejected',
    'D8 rejection is reflected on the session (debrief_rejected)');
  perform test_helpers.check(not (select counts_for_coverage from session_overview where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3),
    'D9 a rejected debrief no longer counts for coverage');
  perform test_helpers.check((select session_date from latest_progress where student_id = '00000000-0000-0000-0000-000000000605') = teaching_today() - 4,
    'D10 after rejection the latest counted session falls back to the older one');
  perform test_helpers.check(not exists (select 1 from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000605'),
    'D11 rejecting one of two red sessions clears the double-red revision flag');
end $$;

select test_helpers.as_user('00000000-0000-0000-0000-000000000502');
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
values ('00000000-0000-0000-0000-000000000605', '00000000-0000-0000-0000-000000000502', 'Decimals', 'needs_help', 6, teaching_today() - 3);
do $$ begin
  perform test_helpers.check((select count(*) from sessions where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3) = 1,
    'D12 resubmitting after a rejection reuses the same session (no duplicate session)');
  perform test_helpers.check((select count(*) from progress where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3) = 2
    and (select count(*) from progress where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3 and verification_status <> 'rejected') = 1,
    'D13 the rejected debrief is kept for audit; exactly one live debrief exists');
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3) = 'awaiting_verification',
    'D14 the resubmitted debrief is awaiting verification');
end $$;
select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
  values ('00000000-0000-0000-0000-000000000605', '00000000-0000-0000-0000-000000000502', 'Decimals', 'independent', 6, teaching_today() - 3)$q$,
  '23505', 'already been filed', 'D15 a second live debrief on the resubmitted session is refused');

select test_helpers.as_user('00000000-0000-0000-0000-000000000504');
update progress set verification_status = 'verified'
 where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3 and verification_status = 'pending';
do $$ begin
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000605' and session_date = teaching_today() - 3) = 'recorded',
    'D16 verification moves the session to recorded');
end $$;

-- cancel is allowed for admin once the only debrief is rejected
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
update progress set notes = 'admin correction' where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501';
do $$ begin
  perform test_helpers.check((select status from sessions where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today()) = 'completed',
    'D17 an admin correcting a debrief does not disturb its session');
end $$;
update progress set verification_status = 'rejected'
 where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501';
update sessions set status = 'cancelled', cancel_reason = 'logged in error'
 where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today();
do $$ begin
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000601' and volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today()) = 'cancelled',
    'D18 admin can cancel a completed session once its debrief is rejected');
end $$;

-- ===========================================================================
-- E. Progress calculations (revision flag, staleness)
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date) values
  ('00000000-0000-0000-0000-000000000604', '00000000-0000-0000-0000-000000000501', 'Ratios', 'needs_help', 5, teaching_today() - 1),
  ('00000000-0000-0000-0000-000000000604', '00000000-0000-0000-0000-000000000501', 'Ratios', 'needs_help', 5, teaching_today() - 2);
do $$ begin
  perform test_helpers.check((select math_double_red from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000604'),
    'E1 two consecutive "needs_help" sessions raise the revision flag (matches the roadmap engine)');
end $$;
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
update progress set verification_status = 'rejected'
 where student_id = '00000000-0000-0000-0000-000000000604' and session_date = teaching_today() - 1;
do $$ begin
  perform test_helpers.check(not exists (select 1 from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000604'),
    'E2 rejecting a session removes it from the revision calculation');
end $$;

select test_helpers.as_service();
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
values ('00000000-0000-0000-0000-000000000606', '00000000-0000-0000-0000-000000000501', 'Angles', 'independent', 6, teaching_today() - 20);
update students set updated_at = now() where id = '00000000-0000-0000-0000-000000000606';
do $$ begin
  perform test_helpers.check((select stale from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000606'),
    'E3 "stale" is measured from the last session, not from editing the student record');
  perform test_helpers.check((select last_activity::date from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000606') = teaching_today() - 20,
    'E4 last_activity is the last session date');
  perform test_helpers.check(exists (select 1 from attendance where volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today() - 20),
    'E5 service_role (seed/ops) can back-date freely and still gets attendance auto-recorded');
end $$;

-- ===========================================================================
-- F. Session date window
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-00000000060b', '00000000-0000-0000-0000-000000000501', teaching_today() - 15)$q$,
  '23514', 'at most 14 days', 'F1 a volunteer cannot start a session older than 14 days');
insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-00000000060b', '00000000-0000-0000-0000-000000000501', teaching_today() - 14);
do $$ begin perform test_helpers.check(true, 'F2 a session exactly 14 days old is accepted'); end $$;
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-00000000060b', '00000000-0000-0000-0000-000000000501', teaching_today() + 1)$q$,
  '23514', 'future', 'F3 a session cannot be dated in the future');
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-00000000060b', '00000000-0000-0000-0000-000000000503', teaching_today() - 40);
do $$ begin perform test_helpers.check(true, 'F4 an admin may back-date beyond 14 days'); end $$;

-- ===========================================================================
-- G. Effort ranking is fair (verified-only, shrunk toward the program average)
-- ===========================================================================
select test_helpers.as_service();
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
values ('00000000-0000-0000-0000-000000000607', '00000000-0000-0000-0000-000000000501', 'T', 'independent', 10, teaching_today() - 33);
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
select '00000000-0000-0000-0000-000000000608', '00000000-0000-0000-0000-000000000501', 'T', 'independent',
       case when g <= 4 then 10 else 9 end, teaching_today() - (19 + g) from generate_series(1, 12) g;
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
select '00000000-0000-0000-0000-000000000609', '00000000-0000-0000-0000-000000000501', 'T', 'independent', 6, teaching_today() - (59 + g) from generate_series(1, 20) g;
do $$ declare a numeric; b numeric; ra numeric; rb numeric; begin
  select average_effort_score, ranking_score into a, ra from student_effort_leaderboard where student_id = '00000000-0000-0000-0000-000000000607';
  select average_effort_score, ranking_score into b, rb from student_effort_leaderboard where student_id = '00000000-0000-0000-0000-000000000608';
  perform test_helpers.check(a > b, 'G1 fixture: the single-session student has the higher RAW average (10.0 vs ' || b || ')');
  perform test_helpers.check(rb > ra, 'G2 but the 12-session student ranks higher (' || rb || ' vs ' || ra || ') — one 10/10 no longer wins');
  perform test_helpers.check((select student_id from student_effort_leaderboard where student_id in
      ('00000000-0000-0000-0000-000000000607', '00000000-0000-0000-0000-000000000608') order by ranking_score desc limit 1) = '00000000-0000-0000-0000-000000000608',
    'G3 ordering by ranking_score puts the consistent record first');
end $$;

-- ===========================================================================
-- H. Visibility, integrity, cascade
-- ===========================================================================
select test_helpers.as_anon();
do $$ begin
  perform test_helpers.check((select count(*) from sessions) = 0, 'H1 anon cannot read sessions (RLS)');
end $$;
select test_helpers.as_user('00000000-0000-0000-0000-000000000502');
do $$ begin
  perform test_helpers.check((select count(*) from sessions) > 0, 'H2 any signed-in volunteer can read sessions (continuity across rotation)');
  perform test_helpers.check((select attendance_status from session_overview where student_id = '00000000-0000-0000-0000-000000000602') is null,
    'H3 attendance stays private: another volunteer sees the session but not its attendance status');
end $$;
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
do $$ begin
  perform test_helpers.check((select attendance_status from session_overview where student_id = '00000000-0000-0000-0000-000000000602') = 'late',
    'H3b an admin sees the volunteer''s attendance for that session''s date in session_overview');
end $$;
select test_helpers.as_service();
select test_helpers.expect_error($q$update progress set session_id = null where student_id = '00000000-0000-0000-0000-000000000602'$q$,
  '23502', null, 'H4 a debrief can never be detached from its session');
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
values ('00000000-0000-0000-0000-00000000060b', '00000000-0000-0000-0000-000000000501', 'T', 'independent', 5, teaching_today() - 10);
delete from students where id = '00000000-0000-0000-0000-00000000060b';
do $$ begin
  perform test_helpers.check(not exists (select 1 from sessions where student_id = '00000000-0000-0000-0000-00000000060b')
    and not exists (select 1 from progress where student_id = '00000000-0000-0000-0000-00000000060b'),
    'H5 deleting a student removes their sessions and debriefs together (no FK deadlock)');
end $$;

-- ===========================================================================
-- I. Session INSERT validation (Phase 1.1, migration 014): the database, not the API,
--    guarantees a new session starts open and nothing is fabricated.
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date, status)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 9, 'completed')$q$,
  '23514', 'must start as in progress', 'I1 a volunteer cannot insert a COMPLETED session directly');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date, status)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 9, 'cancelled')$q$,
  '23514', 'must start as in progress', 'I2 a volunteer cannot insert a CANCELLED session directly');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date, completed_at)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 9, now())$q$,
  '23514', 'set by the system', 'I3 a fabricated completed_at on an in-progress insert is refused');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date, cancelled_at)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 9, now())$q$,
  '23514', 'set by the system', 'I4 a fabricated cancelled_at on insert is refused');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date, cancel_reason)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 9, 'pre-written reason')$q$,
  '23514', 'set by the system', 'I5 a fabricated cancel_reason on insert is refused');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date, status, completed_at)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 9, 'completed', now())$q$,
  '23514', 'must start as in progress', 'I5b completed + fabricated timestamp together is refused');
do $$ begin
  perform test_helpers.check(not exists (select 1 from sessions where session_date = teaching_today() - 9 and volunteer_id = '00000000-0000-0000-0000-000000000501'),
    'I5c none of the refused inserts left a session behind (and no stray attendance)');
  perform test_helpers.check(not exists (select 1 from attendance where volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today() - 9),
    'I5d refused inserts left no auto-marked attendance either');
end $$;

-- a normal start still works, and a back-dated created_at is overwritten with server time
insert into sessions (student_id, volunteer_id, session_date, created_at)
values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 9, '2020-01-01 00:00+00');
do $$ declare s sessions; begin
  select * into s from sessions where student_id = '00000000-0000-0000-0000-000000000602' and session_date = teaching_today() - 9;
  perform test_helpers.check(s.status = 'in_progress' and s.completed_at is null and s.cancelled_at is null and s.cancel_reason is null,
    'I6 a normal volunteer start is in_progress with no completion/cancellation details');
  perform test_helpers.check(s.created_at > now() - interval '1 minute', 'I7 a fabricated created_at is replaced by server time');
end $$;

-- cancel stamps server time even when the client supplies a fake timestamp
update sessions set status = 'cancelled', cancelled_at = '2020-01-01 00:00+00', cancel_reason = 'student away'
 where student_id = '00000000-0000-0000-0000-00000000060a' and volunteer_id = '00000000-0000-0000-0000-000000000501' and status = 'in_progress';
do $$ begin
  perform test_helpers.check((select cancelled_at > now() - interval '1 minute' from sessions where student_id = '00000000-0000-0000-0000-00000000060a' and volunteer_id = '00000000-0000-0000-0000-000000000501'),
    'I8 cancelling stamps cancelled_at with server time, ignoring a client-supplied value');
end $$;

-- admins are held to the same rule; service_role (seed / ops) is not
select test_helpers.as_user('00000000-0000-0000-0000-000000000503');
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date, status)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000503', teaching_today() - 20, 'completed')$q$,
  '23514', 'must start as in progress', 'I9 an admin cannot insert a completed session directly either');
insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000503', teaching_today() - 21);
do $$ begin perform test_helpers.check(true, 'I10 an admin can still begin a (back-dated) in-progress session'); end $$;

select test_helpers.as_service();
insert into sessions (student_id, volunteer_id, session_date, status, completed_at)
values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', teaching_today() - 100, 'completed', now() - interval '99 days');
do $$ begin
  perform test_helpers.check((select status = 'completed' and completed_at < now() - interval '90 days' from sessions
      where student_id = '00000000-0000-0000-0000-000000000602' and volunteer_id = '00000000-0000-0000-0000-000000000501' and session_date = teaching_today() - 100),
    'I11 service_role (seed/ops/backfill) may still insert a historical completed session');
end $$;
select test_helpers.as_user('00000000-0000-0000-0000-000000000501');
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
values ('00000000-0000-0000-0000-00000000060a', '00000000-0000-0000-0000-000000000501', 'Ratios', 'independent', 7, teaching_today() - 11);
do $$ declare s sessions; begin
  select ss.* into s from sessions ss join progress p on p.session_id = ss.id
   where p.student_id = '00000000-0000-0000-0000-00000000060a' and p.session_date = teaching_today() - 11;
  perform test_helpers.check(s.status = 'completed' and s.completed_at > now() - interval '1 minute',
    'I12 the debrief path (auto-created session) still works and completes the session with server time');
end $$;

-- ===========================================================================
-- J. Invalid and edge calendar dates are rejected by the database too
-- ===========================================================================
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2026-02-30')$q$, '22008', null, 'J1 session on Feb 30 is rejected');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2026-02-31')$q$, '22008', null, 'J2 session on Feb 31 is rejected');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2026-02-29')$q$, '22008', null, 'J3 Feb 29 in a non-leap year is rejected');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2026-13-01')$q$, '22008', null, 'J4 month 13 is rejected');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2026-00-10')$q$, '22008', null, 'J5 month 0 is rejected');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2026-01-32')$q$, '22008', null, 'J6 day 32 is rejected');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2026-04-31')$q$, '22008', null, 'J7 April 31 is rejected');
select test_helpers.expect_error($q$insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', 'x', 'independent', 5, '2026-02-30')$q$, '22008', null, 'J8 a debrief dated Feb 30 is rejected');
select test_helpers.as_service();
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id, session_date) values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2100-02-29')$q$, '22008', null, 'J9 Feb 29 in a century non-leap year (2100) is rejected');
insert into sessions (student_id, volunteer_id, session_date) values
  ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2028-02-29'),
  ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000501', '2000-02-29');
do $$ begin perform test_helpers.check(true, 'J10 Feb 29 in leap years (2028, 2000) is accepted'); end $$;

-- ===========================================================================
-- K. One live debrief per volunteer/student/date also holds ACROSS sessions
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000502');
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date)
values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000502', 'Fractions', 'independent', 7, teaching_today() - 6);
select test_helpers.expect_error($q$
  insert into sessions (student_id, volunteer_id, session_date)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000502', teaching_today() - 6)$q$,
  '23505', 'already been filed', 'K1 cannot begin a second session when a live debrief already exists for that volunteer/student/date');
select test_helpers.as_service();
insert into sessions (id, student_id, volunteer_id, session_date)
values ('00000000-0000-0000-0000-0000000f0001', '00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000502', teaching_today() - 6);
select test_helpers.as_user('00000000-0000-0000-0000-000000000502');
select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, session_id, math_topic, math_status, effort_score)
  values ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-000000000502', '00000000-0000-0000-0000-0000000f0001', 'Fractions', 'independent', 7)$q$,
  '23505', 'already been filed', 'K2 a debrief cannot be attached to a second session when the volunteer/student/date already has a live one');
select test_helpers.as_service();
do $$ begin
  perform test_helpers.check((select count(*) from progress p where p.student_id = '00000000-0000-0000-0000-000000000602' and p.volunteer_id = '00000000-0000-0000-0000-000000000502'
      and p.session_date = teaching_today() - 6 and p.verification_status <> 'rejected') = 1,
    'K3 still exactly one live debrief for that volunteer/student/date');
end $$;

rollback;
select 'SESSION WORKFLOW TESTS COMPLETE' as result;
