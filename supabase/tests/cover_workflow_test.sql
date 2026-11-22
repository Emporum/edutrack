-- ============================================================================
-- Cover a Student: permission + workflow regression tests (Stage 2). One transaction, ROLLED BACK.
-- The screens call the existing session/progress APIs as the signed-in user, so everything they can
-- do is exactly what RLS + the session triggers allow. These tests pin that boundary.
-- Local: scripts/run-db-tests.sh        Supabase: paste into a scratch project's SQL editor.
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
create function test_helpers.check(p_ok boolean, p_name text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAILED: %', p_name; end if;
  raise notice 'PASSED: %', p_name;
end $$;
create function test_helpers.expect_error(p_sql text, p_state text, p_like text, p_name text) returns void language plpgsql as $$
begin
  begin execute p_sql;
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
-- fixtures: V2 is S1's REGULAR tutor (an assignment); V1 is covering and is assigned to nobody.
-- ---------------------------------------------------------------------------
select test_helpers.as_service();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000a01', 'v1@example.com'), ('00000000-0000-0000-0000-000000000a02', 'v2@example.com'),
  ('00000000-0000-0000-0000-000000000a03', 'adm@example.com');
insert into volunteers (id, name, email, role, is_active) values
  ('00000000-0000-0000-0000-000000000a01', 'V1 covering', 'v1@example.com', 'volunteer', true),
  ('00000000-0000-0000-0000-000000000a02', 'V2 regular tutor', 'v2@example.com', 'volunteer', true),
  ('00000000-0000-0000-0000-000000000a03', 'Admin', 'adm@example.com', 'admin', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;
insert into students (id, name, grade, is_active) values
  ('00000000-0000-0000-0000-000000000b01', 'S1 active', 4, true), ('00000000-0000-0000-0000-000000000b02', 'S2 inactive', 4, false),
  ('00000000-0000-0000-0000-000000000b03', 'S3 active', 4, true), ('00000000-0000-0000-0000-000000000b04', 'S4 active', 4, true);
insert into assignments (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000a02');

-- ===========================================================================
-- P. Rotation: any volunteer covers any ACTIVE student
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000a01');
insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000a01');
do $$ begin
  perform test_helpers.check((select session_date from sessions where student_id = '00000000-0000-0000-0000-000000000b01') = teaching_today(),
    'P1 an UNASSIGNED volunteer can begin a session for another volunteer''s student, dated today (teaching calendar)');
  perform test_helpers.check(exists (select 1 from attendance where volunteer_id = '00000000-0000-0000-0000-000000000a01' and session_date = teaching_today() and status = 'present'),
    'P2 beginning the session records the volunteer as present');
end $$;
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000a01')$q$,
  '23505', 'uq_sessions_open', 'P3 a double click / race is stopped by the unique index (the API turns this into "already open")');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b02', '00000000-0000-0000-0000-000000000a01')$q$,
  '23514', 'not active', 'P4 an INACTIVE student cannot be covered');
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b03', '00000000-0000-0000-0000-000000000a02')$q$,
  '42501', null, 'P5 a volunteer cannot start a session in ANOTHER volunteer''s name (identity comes from the login, not the request)');

-- ===========================================================================
-- Q. Continuity and visibility
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000a02');
do $$ begin
  perform test_helpers.check(exists (select 1 from session_overview where student_id = '00000000-0000-0000-0000-000000000b01' and volunteer_id = '00000000-0000-0000-0000-000000000a01' and state = 'in_progress'),
    'Q1 the regular tutor can see that someone else is covering their student right now');
  perform test_helpers.check((select attendance_status from session_overview where volunteer_id = '00000000-0000-0000-0000-000000000a01' limit 1) is null,
    'Q2 …but not that volunteer''s attendance (private to the volunteer and admins)');
  perform test_helpers.check((select count(*) from attendance where volunteer_id = '00000000-0000-0000-0000-000000000a01') = 0,
    'Q3 a volunteer cannot read another volunteer''s attendance rows');
end $$;

-- ===========================================================================
-- R. Permissions a volunteer must NOT gain from the new screens
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000a01');
do $$ declare n int; begin
  update sessions set status = 'cancelled' where volunteer_id = '00000000-0000-0000-0000-000000000a02';   -- not V1's
  get diagnostics n = row_count;
  perform test_helpers.check(n = 0, 'R1 (no V2 session exists yet) cancelling someone else''s sessions changes nothing');
end $$;
select test_helpers.as_user('00000000-0000-0000-0000-000000000a02');
insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b03', '00000000-0000-0000-0000-000000000a02');
select test_helpers.as_user('00000000-0000-0000-0000-000000000a01');
do $$ declare n int; begin
  update sessions set status = 'cancelled' where student_id = '00000000-0000-0000-0000-000000000b03';
  get diagnostics n = row_count;
  perform test_helpers.check(n = 0 and (select status from sessions where student_id = '00000000-0000-0000-0000-000000000b03') = 'in_progress',
    'R2 a volunteer cannot cancel ANOTHER volunteer''s session');
  update students set grade = 9, name = 'hacked' where id = '00000000-0000-0000-0000-000000000b01';
  get diagnostics n = row_count;
  perform test_helpers.check(n = 0 and (select grade from students where id = '00000000-0000-0000-0000-000000000b01') = 4,
    'R3 a volunteer cannot change a student (school grade stays as is)');
end $$;
select test_helpers.expect_error($q$insert into assignments (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b03', '00000000-0000-0000-0000-000000000a01')$q$,
  '42501', null, 'R4 a volunteer cannot create assignments (regular-tutor management stays admin-only)');
select test_helpers.expect_error($q$insert into learning_roadmap (grade, subject, topic, order_index) values (4, 'math', 'sneaky', 99)$q$,
  '42501', null, 'R5 a volunteer cannot edit the curriculum');
do $$ declare n int; begin
  delete from sessions where student_id = '00000000-0000-0000-0000-000000000b01';   -- RLS filters DELETE rows silently (no error)
  get diagnostics n = row_count;
  perform test_helpers.check(n = 0 and exists (select 1 from sessions where student_id = '00000000-0000-0000-0000-000000000b01'),
    'R6 a volunteer cannot delete sessions (nothing is deleted)');
end $$;

-- ===========================================================================
-- S. Debrief against the session: continue, duplicate, rejected resubmission
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000a01');
insert into progress (student_id, volunteer_id, session_id, math_topic, math_status, effort_score)
select student_id, volunteer_id, id, 'Fractions', 'independent', 7 from sessions where student_id = '00000000-0000-0000-0000-000000000b01' and volunteer_id = '00000000-0000-0000-0000-000000000a01';
do $$ begin
  perform test_helpers.check((select s.status from sessions s where s.student_id = '00000000-0000-0000-0000-000000000b01') = 'completed',
    'S1 filing the debrief against the begun session completes THAT session');
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000b01') = 'recorded',
    'S2 the session shows as recorded (V1 is in no circle, so the debrief verifies on insert)');
end $$;
select test_helpers.expect_error($q$insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000a01')$q$,
  '23505', 'already been filed', 'S3 after filing, starting a second session the same day is refused (the "already filed today" state)');
select test_helpers.expect_error($q$
  insert into progress (student_id, volunteer_id, session_id, math_topic, math_status, effort_score)
  select student_id, volunteer_id, id, 'x', 'independent', 5 from sessions where student_id = '00000000-0000-0000-0000-000000000b01'$q$,
  '23505', 'already has a debrief', 'S4 a second debrief cannot be attached to a session that already has one');

-- the admin rejects it; the volunteer resubmits against the SAME session
select test_helpers.as_user('00000000-0000-0000-0000-000000000a03');
update progress set verification_status = 'rejected' where student_id = '00000000-0000-0000-0000-000000000b01';
do $$ begin
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000b01') = 'debrief_rejected',
    'S5 a rejected debrief puts the session in "debrief rejected" (what Today offers as Resubmit)');
end $$;
select test_helpers.as_user('00000000-0000-0000-0000-000000000a01');
insert into progress (student_id, volunteer_id, session_id, math_topic, math_status, effort_score)
select student_id, volunteer_id, id, 'Fractions', 'needs_help', 6 from sessions where student_id = '00000000-0000-0000-0000-000000000b01';
do $$ begin
  perform test_helpers.check((select count(*) from sessions where student_id = '00000000-0000-0000-0000-000000000b01') = 1,
    'S6 resubmitting (with the session id) creates NO new session');
  perform test_helpers.check((select count(*) from progress where student_id = '00000000-0000-0000-0000-000000000b01') = 2
    and (select count(*) from progress where student_id = '00000000-0000-0000-0000-000000000b01' and verification_status <> 'rejected') = 1,
    'S7 the rejected debrief is kept for the record; exactly one live debrief exists');
  perform test_helpers.check((select state from session_overview where student_id = '00000000-0000-0000-0000-000000000b01') = 'recorded',
    'S8 the session is recorded again after resubmission');
end $$;

-- ===========================================================================
-- T. Admins use the same flow, and keep their own powers
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000a03');
insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b04', '00000000-0000-0000-0000-000000000a03');
insert into progress (student_id, volunteer_id, session_id, math_topic, math_status, effort_score)
select student_id, volunteer_id, id, 'Ratios', 'independent', 8 from sessions where student_id = '00000000-0000-0000-0000-000000000b04';
do $$ begin
  perform test_helpers.check((select count(*) from session_overview where student_id = '00000000-0000-0000-0000-000000000b04' and state = 'recorded') = 1,
    'T1 an admin can cover a student through the very same session + debrief path');
  perform test_helpers.check((select count(*) from attendance) >= 2, 'T2 an admin can read every volunteer''s attendance (volunteers cannot, Q3)');
end $$;
update students set grade = 5 where id = '00000000-0000-0000-0000-000000000b03';
do $$ begin perform test_helpers.check((select grade from students where id = '00000000-0000-0000-0000-000000000b03') = 5, 'T3 an admin can still manage students (admin-only powers preserved)'); end $$;

rollback;
select 'COVER WORKFLOW DB TESTS COMPLETE' as result;
