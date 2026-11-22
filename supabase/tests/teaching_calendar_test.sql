-- ============================================================================
-- Teaching calendar (Asia/Kolkata) tests — migration 015. One transaction, ROLLED BACK.
-- Deterministic: the clock is replaced inside the transaction by redefining teaching_today(),
-- so nothing depends on the real date, on sleeps, or on the database session timezone.
-- Local: scripts/run-db-tests.sh     Supabase: paste into a scratch project's SQL editor.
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
-- Freeze "now" for the teaching calendar. plpgsql (not sql) so it is never inlined into cached plans.
create function test_helpers.set_clock(p_instant timestamptz) returns void language plpgsql as $$
begin
  execute 'reset role';
  execute format('create or replace function public.teaching_today() returns date language plpgsql stable as $f$ begin return public.teaching_date_of(%L::timestamptz); end $f$', p_instant);
end $$;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

-- ===========================================================================
-- T. teaching_date_of(): the day boundary, instant by instant
-- ===========================================================================
do $$
declare r record;
begin
  for r in select * from (values
    ('2026-11-07 18:29:59+00'::timestamptz, date '2026-11-07', '23:59:59 IST Nov 7'),
    ('2026-11-07 18:30:00+00', date '2026-11-08', '00:00 IST Nov 8 (midnight IST)'),
    ('2026-11-07 19:00:00+00', date '2026-11-08', '00:30 IST Nov 8'),
    ('2026-11-07 23:59:00+00', date '2026-11-08', '05:29 IST Nov 8'),
    ('2026-11-08 00:00:00+00', date '2026-11-08', '05:30 IST Nov 8'),
    ('2026-11-08 18:29:59+00', date '2026-11-08', '23:59:59 IST Nov 8'),
    ('2026-11-08 18:30:00+00', date '2026-11-09', '00:00 IST Nov 9'),
    ('2028-02-28 18:30:00+00', date '2028-02-29', 'leap day begins (IST)'),
    ('2028-02-29 18:30:00+00', date '2028-03-01', 'leap day ends (IST)'),
    ('2027-02-28 18:30:00+00', date '2027-03-01', 'non-leap Feb 28 -> Mar 1'),
    ('2100-02-28 18:30:00+00', date '2100-03-01', 'century non-leap Feb 28 -> Mar 1'),
    ('2000-02-28 18:30:00+00', date '2000-02-29', 'century leap year (2000)'),
    ('2026-12-31 18:30:00+00', date '2027-01-01', 'new year, IST first')
  ) as t(ts, expected, label) loop
    perform test_helpers.check(teaching_date_of(r.ts) = r.expected, 'T ' || r.label || ': ' || r.ts || ' -> ' || r.expected);
  end loop;
end $$;

do $$
declare tz text; r record; bad int := 0;
begin
  -- the answer must not depend on the database session timezone
  foreach tz in array array['UTC','America/Los_Angeles','Asia/Tokyo','Pacific/Kiritimati','Asia/Kolkata','Pacific/Pago_Pago'] loop
    execute format('set local timezone to %L', tz);
    for r in select * from (values ('2026-11-07 19:00:00+00'::timestamptz, date '2026-11-08'), ('2026-11-07 18:29:59+00', date '2026-11-07'),
                                   ('2026-11-08 00:00:00+00', date '2026-11-08'), ('2028-02-29 18:30:00+00', date '2028-03-01')) as t(ts, e) loop
      if teaching_date_of(r.ts) <> r.e then bad := bad + 1; end if;
    end loop;
  end loop;
  perform test_helpers.check(bad = 0, 'T the teaching date is identical under 6 different database session timezones');
  execute 'set local timezone to ''UTC''';
  perform test_helpers.check((timestamptz '2026-11-07 19:00:00+00')::date = date '2026-11-07' and teaching_date_of(timestamptz '2026-11-07 19:00:00+00') = date '2026-11-08',
    'T the original bug window: at 00:30 IST the UTC date (Nov 7) and the teaching date (Nov 8) differ');
  perform test_helpers.check((select provolatile from pg_proc where proname = 'teaching_date_of') = 'i'
     and (select provolatile from pg_proc where proname = 'teaching_today') = 's', 'T teaching_date_of is IMMUTABLE and teaching_today is STABLE');
  perform test_helpers.check(pg_get_expr(d.adbin, d.adrelid) like '%teaching_today()%', 'C sessions.session_date defaults to teaching_today()')
    from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'sessions'::regclass and a.attname = 'session_date';
  perform test_helpers.check(pg_get_expr(d.adbin, d.adrelid) like '%teaching_today()%', 'C progress.session_date defaults to teaching_today()')
    from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where a.attrelid = 'progress'::regclass and a.attname = 'session_date';
end $$;

-- ---------------------------------------------------------------------------
-- fixtures
-- ---------------------------------------------------------------------------
select test_helpers.as_service();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000801', 'v@example.com'), ('00000000-0000-0000-0000-000000000802', 'a@example.com');
insert into volunteers (id, name, email, role, is_active) values
  ('00000000-0000-0000-0000-000000000801', 'Vol', 'v@example.com', 'volunteer', true),
  ('00000000-0000-0000-0000-000000000802', 'Adm', 'a@example.com', 'admin', true)
on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;
insert into students (id, name, grade, is_active)
select ('00000000-0000-0000-0000-0000000009' || lpad(g::text, 2, '0'))::uuid, 'Student ' || g, 4, true from generate_series(1, 20) g;

-- ===========================================================================
-- W. Session/attendance/debrief dates and the 14-day + future windows at every boundary
-- ===========================================================================
do $$
declare r record; e date; sid uuid; n int := 0;
begin
  for r in select * from (values
    (1, '2026-11-07 18:29:59+00'::timestamptz, date '2026-11-07'),
    (2, '2026-11-07 18:30:00+00', date '2026-11-08'),
    (3, '2026-11-07 19:00:00+00', date '2026-11-08'),
    (4, '2026-11-07 23:59:00+00', date '2026-11-08'),
    (5, '2026-11-08 00:00:00+00', date '2026-11-08'),
    (6, '2026-11-08 18:29:00+00', date '2026-11-08'),
    (7, '2026-11-08 18:30:00+00', date '2026-11-09')
  ) as t(i, clock, expected) loop
    e := r.expected;
    sid := ('00000000-0000-0000-0000-0000000009' || lpad(r.i::text, 2, '0'))::uuid;
    perform test_helpers.set_clock(r.clock);
    perform test_helpers.check(teaching_today() = e, 'W' || r.i || ' clock ' || r.clock || ' -> today is ' || e);
    perform test_helpers.as_user('00000000-0000-0000-0000-000000000801');

    -- (a) default session date + auto attendance use the teaching day
    insert into sessions (student_id, volunteer_id) values (sid, '00000000-0000-0000-0000-000000000801');
    perform test_helpers.check((select session_date from sessions where student_id = sid) = e, 'W' || r.i || ' a session started with no date is dated ' || e);
    perform test_helpers.check(exists (select 1 from attendance where volunteer_id = '00000000-0000-0000-0000-000000000801' and session_date = e and status = 'present'),
      'W' || r.i || ' its auto-recorded attendance is dated ' || e);

    -- (b) tomorrow (teaching calendar) is the future, today is not
    perform test_helpers.expect_error(format($q$insert into sessions (student_id, volunteer_id, session_date) values (%L, %L, %L)$q$, sid, '00000000-0000-0000-0000-000000000801', e + 1),
      '23514', 'future', 'W' || r.i || ' ' || (e + 1) || ' is refused as the future');
    -- (c) 14 days back allowed, 15 refused
    execute format($q$insert into sessions (student_id, volunteer_id, session_date) values (%L, %L, %L)$q$, sid, '00000000-0000-0000-0000-000000000801', e - 14);
    perform test_helpers.check(true, 'W' || r.i || ' ' || (e - 14) || ' (today-14) is accepted');
    perform test_helpers.expect_error(format($q$insert into sessions (student_id, volunteer_id, session_date) values (%L, %L, %L)$q$, sid, '00000000-0000-0000-0000-000000000801', e - 15),
      '23514', 'at most 14 days', 'W' || r.i || ' ' || (e - 15) || ' (today-15) is refused');
    -- (d) a debrief with no date joins the open session of that day and completes it
    insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score) values (sid, '00000000-0000-0000-0000-000000000801', 'T', 'independent', 7);
    perform test_helpers.check((select count(*) from progress p join sessions s on s.id = p.session_id where p.student_id = sid and p.session_date = e and s.session_date = e and s.status = 'completed') = 1,
      'W' || r.i || ' a debrief with no date is dated ' || e || ' and completes that day''s session');
    -- (e) admin: future still refused; back-dating beyond 14 days still allowed
    perform test_helpers.as_user('00000000-0000-0000-0000-000000000802');
    perform test_helpers.expect_error(format($q$insert into sessions (student_id, volunteer_id, session_date) values (%L, %L, %L)$q$, sid, '00000000-0000-0000-0000-000000000802', e + 1),
      '23514', 'future', 'W' || r.i || ' an admin cannot log the future either');
    execute format($q$insert into sessions (student_id, volunteer_id, session_date) values (%L, %L, %L)$q$, sid, '00000000-0000-0000-0000-000000000802', e - 40);
    perform test_helpers.check(true, 'W' || r.i || ' an admin may still back-date beyond 14 days (' || (e - 40) || ')');
    -- (f) service_role stays unrestricted
    perform test_helpers.as_service();
    execute format($q$insert into sessions (student_id, volunteer_id, session_date) values (%L, %L, %L)$q$, sid, '00000000-0000-0000-0000-000000000801', e + 5);
    perform test_helpers.check(true, 'W' || r.i || ' service_role (seed/ops) is unchanged: can still write any date');
    n := n + 1;
  end loop;
  perform test_helpers.check(n = 7, 'W all 7 boundary clocks exercised');
end $$;

-- ===========================================================================
-- A. Attendance dates are stored exactly as given (no restriction existed; none was added)
-- ===========================================================================
select test_helpers.as_user('00000000-0000-0000-0000-000000000802');
insert into attendance (volunteer_id, session_date, status) values
  ('00000000-0000-0000-0000-000000000801', '2026-11-30', 'present'),   -- a date in the future of the frozen clock
  ('00000000-0000-0000-0000-000000000801', '2026-02-28', 'late');      -- an old historical date
do $$ begin
  perform test_helpers.check((select count(*) from attendance where volunteer_id = '00000000-0000-0000-0000-000000000801' and session_date in (date '2026-11-30', date '2026-02-28')) = 2,
    'A attendance dates are stored exactly as supplied (historical and future dates unchanged by the calendar change)');
end $$;

-- ===========================================================================
-- S. "Stale" is measured in whole teaching days (14 or more)
-- ===========================================================================
select test_helpers.as_service();
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date) values
  ('00000000-0000-0000-0000-000000000910', '00000000-0000-0000-0000-000000000801', 'T', 'independent', 7, '2026-10-25');
do $$ begin
  perform test_helpers.set_clock('2026-11-07 18:29:59+00');   -- Nov 7 23:59:59 IST: Oct 25 is 13 days ago
  perform test_helpers.check(not exists (select 1 from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000910'),
    'S 13 teaching days since the last session (23:59:59 IST) -> not stale');
  perform test_helpers.set_clock('2026-11-07 18:30:00+00');   -- Nov 8 00:00 IST: Oct 25 is 14 days ago
  perform test_helpers.check((select stale from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000910'),
    'S 14 teaching days since the last session (00:00 IST) -> stale');
  perform test_helpers.set_clock('2026-11-07 19:00:00+00');
  perform test_helpers.check((select stale from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000910'),
    'S still stale at 00:30 IST (UTC date is still Nov 7)');
end $$;
do $$ begin
  perform test_helpers.as_service();
  execute 'set local timezone to ''America/Los_Angeles''';
  perform test_helpers.check((select last_activity from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000910') = timestamptz '2026-10-25 00:00:00+00',
    'S last_activity is still midnight UTC of the last session date, whatever the session timezone');
  execute 'set local timezone to ''UTC''';
end $$;
update students set created_at = '2026-10-01 00:00:00+00' where id = '00000000-0000-0000-0000-000000000911';
do $$ begin
  perform test_helpers.set_clock('2026-10-14 18:29:59+00');   -- Oct 14 23:59:59 IST: created Oct 1 is 13 days ago
  perform test_helpers.check(not exists (select 1 from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000911'),
    'S a student with no sessions, added 13 teaching days ago -> not stale');
  perform test_helpers.set_clock('2026-10-14 18:30:00+00');   -- Oct 15 00:00 IST: 14 days
  perform test_helpers.check((select stale from students_needing_revision where student_id = '00000000-0000-0000-0000-000000000911'),
    'S a student with no sessions, added 14 teaching days ago -> stale');
end $$;

-- ===========================================================================
-- H. History is untouched by the calendar change
-- ===========================================================================
do $$ begin
  perform test_helpers.check((select session_date from progress where student_id = '00000000-0000-0000-0000-000000000910') = date '2026-10-25'
    and (select session_date from sessions where student_id = '00000000-0000-0000-0000-000000000910') = date '2026-10-25',
    'H historical progress and session dates read back exactly as written');
end $$;

rollback;
select 'TEACHING CALENDAR DB TESTS COMPLETE' as result;
