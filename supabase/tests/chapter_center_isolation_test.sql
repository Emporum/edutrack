-- ============================================================================
-- Chapters, centers and center isolation (migration 016). One transaction, ROLLED BACK.
-- Everything is exercised AS the signed-in user under Row Level Security, never as the table
-- owner: what these tests prove is exactly what a browser (or anyone holding a user's JWT)
-- can and cannot do.
-- Local: scripts/run-db-tests.sh        Supabase: paste into a scratch project's SQL editor.
--
-- Cast (chapter 1 = the migration's Default Chapter; chapter 2 is a separate chapter):
--   u1 chapter leader of chapter 1 (home center A)     u2 center leader A    u3 volunteer A (later A2)
--   u4 volunteer A                                     u5 center leader B    u6 volunteer B
--   u7 chapter leader of chapter 2 (home center C)     u8 volunteer C
-- ============================================================================
begin;

create schema test_helpers;
grant usage on schema test_helpers to anon, authenticated, service_role;
create function test_helpers.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  execute 'reset role'; execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
end $$;
create function test_helpers.as_anon() returns void language plpgsql as $$
begin
  execute 'reset role'; execute 'set local role anon';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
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
-- stable ids so assertions read clearly
create function test_helpers.u(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function test_helpers.center(p_name text) returns uuid language sql stable security definer as $$
  select id from public.centers where name = p_name $$;
create function test_helpers.rows_affected(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin execute 'with x as (' || p_sql || ' returning 1) select count(*) from x' into n; return n; end $$;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;
-- the local stub does not grant table rights on storage.objects the way Supabase does
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- fixtures (trusted session = what the invite flow / seed script / SQL editor are)
-- ---------------------------------------------------------------------------
select test_helpers.as_service();
insert into auth.users (id, email)
select test_helpers.u(n), 'u' || n || '@example.com' from generate_series(1, 8) n;
-- with ONE center the new users land in it automatically: today's single-tenant compatibility
select test_helpers.check(
  (select count(*) from volunteers where id in (select test_helpers.u(n) from generate_series(1,8) n)
     and center_id = test_helpers.center('Default Center')) = 8,
  'F0 while exactly one center exists, a new user lands in it (existing invite/seed paths unchanged)');

update volunteers set name = 'Chapter Leader 1', role = 'admin' where id = test_helpers.u(1);
update volunteers set name = 'Center Leader A',  role = 'admin' where id = test_helpers.u(2);
update volunteers set name = 'Volunteer A2'                     where id = test_helpers.u(3);
update volunteers set name = 'Volunteer A'                      where id = test_helpers.u(4);
update volunteers set name = 'Center Leader B',  role = 'admin' where id = test_helpers.u(5);
update volunteers set name = 'Volunteer B'                      where id = test_helpers.u(6);
update volunteers set name = 'Chapter Leader 2', role = 'admin' where id = test_helpers.u(7);
update volunteers set name = 'Volunteer C'                      where id = test_helpers.u(8);

select assign_chapter_leader((select chapter_id from centers where name = 'Default Center'), test_helpers.u(1));

-- chapter 2 with center C
insert into chapters (id, name) values ('00000000-0000-0000-0000-00000000c2c2', 'Chapter Two');
insert into centers (id, chapter_id, name) values
  ('00000000-0000-0000-0000-00000000c3c3', '00000000-0000-0000-0000-00000000c2c2', 'Center C');
update volunteers set center_id = '00000000-0000-0000-0000-00000000c3c3' where id in (test_helpers.u(7), test_helpers.u(8));
select assign_chapter_leader('00000000-0000-0000-0000-00000000c2c2', test_helpers.u(7));

-- center B is created by the chapter leader (scenario 1), then its people are placed
select test_helpers.as_user(test_helpers.u(1));
select create_center('Center B', '12 River Road', 'Second center', null, null);
select test_helpers.as_service();
update volunteers set center_id = test_helpers.center('Center B') where id in (test_helpers.u(5), test_helpers.u(6));

-- records: students in A, B, C; tutors' assignments; circles
insert into students (id, name, grade, center_id) values
  ('00000000-0000-0000-0000-00000000a501', 'SA1', 4, test_helpers.center('Default Center')),
  ('00000000-0000-0000-0000-00000000a502', 'SA2', 5, test_helpers.center('Default Center')),
  ('00000000-0000-0000-0000-00000000b501', 'SB1', 4, test_helpers.center('Center B')),
  ('00000000-0000-0000-0000-00000000c501', 'SC1', 4, '00000000-0000-0000-0000-00000000c3c3');
insert into assignments (student_id, volunteer_id) values
  ('00000000-0000-0000-0000-00000000a501', test_helpers.u(4)),
  ('00000000-0000-0000-0000-00000000b501', test_helpers.u(6)),
  ('00000000-0000-0000-0000-00000000c501', test_helpers.u(8));
insert into learning_roadmap (id, grade, subject, topic, order_index) values
  ('00000000-0000-0000-0000-0000000000f1', 4, 'math', 'Shared curriculum topic', 1);

-- ===========================================================================
-- 1. Chapter leader creates multiple centers; names unique per chapter
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(1));
select create_center('Center D', 'Elm Street', null, null, null);
select test_helpers.check((select count(*) from centers) = 3, '1.1 chapter leader sees all 3 centers of their chapter (A, B, D) and no others');
select test_helpers.check((select count(*) from centers where name = 'Center C') = 0, '1.2 chapter leader cannot see another chapter''s center');
select test_helpers.expect_error($$select create_center('center b')$$, '23505', null, '1.3 duplicate center name in the same chapter is refused (case-insensitive)');
select test_helpers.check((select address from centers where name = 'Center B') = '12 River Road', '1.4 center details (address) are stored');

-- ===========================================================================
-- 2. Exactly one chapter leader per chapter (at most one in the schema; created with the chapter)
-- ===========================================================================
select test_helpers.as_service();
select test_helpers.expect_error($$insert into chapter_leaders (chapter_id, user_id) values ((select chapter_id from centers where name='Default Center'), test_helpers.u(2))$$,
  '23505', null, '2.1 a second chapter leader row for the same chapter is refused');
select test_helpers.expect_error($$insert into chapter_leaders (chapter_id, user_id) values ('00000000-0000-0000-0000-00000000c2c2', test_helpers.u(1))$$,
  '23514', 'first belong to a center of this chapter', '2.2 one person cannot lead a second chapter (they must belong to a center of it, and a person has one center)');
select test_helpers.expect_error($$select assign_chapter_leader('00000000-0000-0000-0000-00000000c2c2', test_helpers.u(4))$$,
  '23514', 'first belong to a center of this chapter', '2.3 a chapter leader must belong to a center of that chapter');
select test_helpers.check((select count(*) from chapter_leaders) = 2, '2.4 exactly one leader each for the two chapters');
select test_helpers.check((select role from volunteers where id = test_helpers.u(1)) = 'admin', '2.5 the chapter leader holds the admin role (all existing leader screens work)');

-- ===========================================================================
-- 3. Several center leaders per center
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(1));
select assign_center_leader(test_helpers.u(3), test_helpers.center('Default Center'));
select test_helpers.check((select center_leaders from chapter_center_stats() where name = 'Default Center') = 2,
  '3.1 center A now has several leaders (u2 and the promoted u3; the chapter leader is counted separately)');
select test_helpers.expect_error($$select assign_center_leader(test_helpers.u(6), test_helpers.center('Default Center'))$$,
  '23514', 'another center', '3.2 a user of another center cannot be silently moved by promotion (one center per user)');

-- ===========================================================================
-- 4. A center leader manages their own center
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(2));
insert into students (name, grade) values ('SA3 added by leader', 6);
select test_helpers.check((select center_id from students where name = 'SA3 added by leader') = test_helpers.center('Default Center'),
  '4.1 a student added by a center leader lands in THEIR center with no extra configuration');
select test_helpers.check(test_helpers.rows_affected($$update volunteers set phone = '+91 99999 00000' where id = test_helpers.u(4)$$) = 1,
  '4.2 center leader can manage a volunteer of their center');
insert into assignments (student_id, volunteer_id) values ('00000000-0000-0000-0000-00000000a502', test_helpers.u(4));
select test_helpers.check((select count(*) from assignments where volunteer_id = test_helpers.u(4)) = 2, '4.3 center leader assigns a volunteer to a student');
insert into attendance (volunteer_id, session_date, status) values (test_helpers.u(4), teaching_today(), 'present');
select test_helpers.check((select center_id from attendance where volunteer_id = test_helpers.u(4)) = test_helpers.center('Default Center'),
  '4.4 attendance is marked in the volunteer''s center');
insert into learning_circles (name, lead_admin_id) values ('Circle A', test_helpers.u(2));
select test_helpers.check((select center_id from learning_circles where name = 'Circle A') = test_helpers.center('Default Center'), '4.5 learning circle created in own center');
select test_helpers.expect_error($$insert into learning_circles (name, lead_admin_id) values ('Circle bad lead', test_helpers.u(5))$$,
  '23514', 'must belong', '4.6 a circle''s lead must belong to the circle''s center');

select test_helpers.as_user(test_helpers.u(4));
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score)
values ('00000000-0000-0000-0000-00000000a501', test_helpers.u(4), 'Fractions', 'independent', 7);
select test_helpers.check((select count(*) from sessions where student_id = '00000000-0000-0000-0000-00000000a501') = 1
                      and (select center_id from progress where student_id = '00000000-0000-0000-0000-00000000a501') = test_helpers.center('Default Center'),
  '4.7 a volunteer files a debrief; the session and debrief belong to the center (existing workflow unchanged)');
select test_helpers.check((select count(*) from learning_roadmap) = 1, '4.8 the shared curriculum is readable from a center (not duplicated)');

-- ===========================================================================
-- 5. Center A cannot reach center B, and B cannot reach A (reads)
-- ===========================================================================
select test_helpers.as_service();
insert into attendance (volunteer_id, session_date, status) values (test_helpers.u(6), teaching_today(), 'present');
insert into learning_circles (name, lead_admin_id, center_id) values ('Circle B', test_helpers.u(5), test_helpers.center('Center B'));
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score)
values ('00000000-0000-0000-0000-00000000b501', test_helpers.u(6), 'Decimals', 'needs_help', 5);

select test_helpers.as_user(test_helpers.u(2));   -- center leader A
select test_helpers.check((select count(*) from students where center_id <> test_helpers.center('Default Center')) = 0 and (select count(*) from students) = 3, '5.1 A leader: students = only A''s');
select test_helpers.check((select count(*) from volunteers where name in ('Volunteer B','Center Leader B','Volunteer C')) = 0, '5.2 A leader: no volunteer of B or C is visible');
select test_helpers.check((select count(*) from assignments a join students s on s.id = a.student_id where s.name like 'SB%' or s.name like 'SC%') = 0, '5.3 A leader: no assignments of B/C');
select test_helpers.check((select count(*) from sessions where student_id = '00000000-0000-0000-0000-00000000b501') = 0, '5.4 A leader: no sessions of B');
select test_helpers.check((select count(*) from progress where student_id = '00000000-0000-0000-0000-00000000b501') = 0, '5.5 A leader: no debriefs of B');
select test_helpers.check((select count(*) from attendance where volunteer_id = test_helpers.u(6)) = 0, '5.6 A leader: no attendance of B');
select test_helpers.check((select count(*) from learning_circles where name = 'Circle B') = 0, '5.7 A leader: no circles of B');
select test_helpers.check((select count(*) from latest_progress where student_id = '00000000-0000-0000-0000-00000000b501') = 0
                      and (select count(*) from student_effort_leaderboard where student_name = 'SB1') = 0
                      and (select count(*) from session_overview where student_id = '00000000-0000-0000-0000-00000000b501') = 0,
  '5.8 A leader: existing views (latest_progress, effort leaderboard, session_overview) do not leak B');
select test_helpers.check((select count(*) from chapter_center_stats()) = 1, '5.9 A leader: the center statistics list only their own center');

select test_helpers.as_user(test_helpers.u(5));   -- center leader B
select test_helpers.check((select count(*) from students) = 1 and (select count(*) from students where name = 'SB1') = 1, '5.10 B leader: students = only B''s');
select test_helpers.check((select count(*) from volunteers where name in ('Volunteer A','Center Leader A','Volunteer C')) = 0, '5.11 B leader: no volunteer of A or C is visible');
select test_helpers.check((select count(*) from progress where student_id in ('00000000-0000-0000-0000-00000000a501')) = 0
                      and (select count(*) from sessions where student_id = '00000000-0000-0000-0000-00000000a501') = 0
                      and (select count(*) from attendance where volunteer_id = test_helpers.u(4)) = 0, '5.12 B leader: no debriefs, sessions or attendance of A');

select test_helpers.as_user(test_helpers.u(4));   -- plain volunteer A
select test_helpers.check((select count(*) from students where name like 'SB%' or name like 'SC%') = 0, '5.13 volunteer A: other centers'' students invisible (no cross-center cover)');
select test_helpers.check((select count(*) from volunteers where center_id <> test_helpers.center('Default Center')) = 0, '5.14 volunteer A: sees only people of their center (and the chapter leader)');

-- ===========================================================================
-- 6. Writes across the boundary are refused (not merely hidden)
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.check(test_helpers.rows_affected($$update students set name = 'hijacked' where id = '00000000-0000-0000-0000-00000000b501'$$) = 0, '6.1 A leader cannot update B''s student (0 rows)');
select test_helpers.check(test_helpers.rows_affected($$delete from students where id = '00000000-0000-0000-0000-00000000b501'$$) = 0, '6.2 A leader cannot delete B''s student (0 rows)');
select test_helpers.expect_error($$insert into students (name, grade, center_id) values ('smuggled', 4, test_helpers.center('Center B'))$$,
  '42501', null, '6.3 A leader cannot create a student inside center B');
select test_helpers.expect_error($$insert into assignments (student_id, volunteer_id) values ('00000000-0000-0000-0000-00000000a501', test_helpers.u(6))$$,
  '23514', 'does not belong', '6.4 cannot assign a volunteer of B to a student of A');
select test_helpers.expect_error($$insert into attendance (volunteer_id, session_date, status) values (test_helpers.u(6), teaching_today() - 1, 'present')$$,
  '42501', null, '6.5 A leader cannot mark attendance for a volunteer of B');
select test_helpers.expect_error($$update students set center_id = test_helpers.center('Center B') where id = '00000000-0000-0000-0000-00000000a501'$$,
  '42501', 'cannot be moved', '6.6 a record cannot be moved to another center');
select test_helpers.check(test_helpers.rows_affected($$update volunteers set role = 'admin' where id = test_helpers.u(6)$$) = 0, '6.7 A leader cannot promote a volunteer of B (0 rows)');

select test_helpers.as_user(test_helpers.u(6));   -- volunteer B tries to act in A
select test_helpers.expect_error($$insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-00000000a501', test_helpers.u(6))$$,
  '23514', 'does not belong', '6.8 volunteer B cannot start a session for a student of A');
select test_helpers.expect_error($$insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score) values ('00000000-0000-0000-0000-00000000a501', test_helpers.u(6), 'x', 'independent', 5)$$,
  '23514', 'does not belong', '6.9 volunteer B cannot file a debrief for a student of A');

select test_helpers.as_service();   -- even the trusted role cannot create inconsistent links
select test_helpers.expect_error($$insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, center_id) values ('00000000-0000-0000-0000-00000000a502', test_helpers.u(4), 'x', 'independent', 5, test_helpers.center('Center B'))$$,
  '23514', 'different center', '6.10 service role: a debrief cannot carry another center than its student');
select test_helpers.expect_error($$insert into learning_circle_members (circle_id, volunteer_id) select id, test_helpers.u(4) from learning_circles where name = 'Circle B'$$,
  '23514', 'does not belong', '6.11 service role: a volunteer of A cannot join B''s circle');

-- ===========================================================================
-- 7. Chapter leader oversees every center of their chapter, and acts in them
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(1));
select test_helpers.check((select count(*) from students) = 4 and (select count(*) from students where name = 'SC1') = 0, '7.1 chapter leader sees students of A and B, not of another chapter');
select test_helpers.check((select count(*) from chapter_center_stats()) = 3 and (select active_students from chapter_center_stats() where name = 'Center B') = 1, '7.2 chapter leader''s overview lists each center with its counts');
select test_helpers.check((select count(*) from progress where student_id = '00000000-0000-0000-0000-00000000b501') = 1, '7.3 chapter leader reads B''s debriefs');
insert into students (name, grade, center_id) values ('SB2 by chapter leader', 5, test_helpers.center('Center B'));
select test_helpers.check((select count(*) from students where name = 'SB2 by chapter leader') = 1, '7.4 chapter leader can add a student to any center of the chapter');
insert into attendance (volunteer_id, session_date, status) values (test_helpers.u(6), teaching_today() - 1, 'present');
select test_helpers.check((select center_id from attendance where volunteer_id = test_helpers.u(6) and session_date = teaching_today() - 1) = test_helpers.center('Center B'), '7.5 chapter leader marks attendance in center B');
insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-00000000b501', test_helpers.u(1));
select test_helpers.check((select center_id from sessions where volunteer_id = test_helpers.u(1)) = test_helpers.center('Center B'), '7.6 chapter leader teaches a student of center B (session belongs to B)');
select test_helpers.check((select count(*) from volunteers where name = 'Volunteer B') = 1 and (select count(*) from volunteers where name = 'Volunteer C') = 0, '7.7 chapter leader sees volunteers across their centers only');
-- everyone in the chapter can still see who the chapter leader is (their debriefs must stay joinable)
select test_helpers.as_user(test_helpers.u(6));
select test_helpers.check((select count(*) from volunteers where name = 'Chapter Leader 1') = 1 and (select count(*) from sessions where volunteer_id = test_helpers.u(1)) = 1,
  '7.8 a center''s own people can read the chapter leader''s name next to a session taught in their center');

-- ===========================================================================
-- 8. One chapter cannot reach another
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(1));
select test_helpers.expect_error($$select create_center('Intruder', null, null, null, null, '00000000-0000-0000-0000-00000000c2c2')$$, '42501', 'own chapter', '8.1 cannot create a center in another chapter');
select test_helpers.expect_error($$select assign_center_leader(test_helpers.u(8), '00000000-0000-0000-0000-00000000c3c3')$$, '42501', 'chapter leader', '8.2 cannot assign leaders to another chapter''s center');
select test_helpers.check(test_helpers.rows_affected($$update chapters set name = 'Renamed by rival' where id = '00000000-0000-0000-0000-00000000c2c2'$$) = 0, '8.3 cannot edit another chapter');
select test_helpers.check((select count(*) from chapters) = 1, '8.4 only their own chapter is visible');
select test_helpers.check((select count(*) from chapter_leaders) = 1, '8.5 only their own chapter''s leader row is visible');
select test_helpers.as_user(test_helpers.u(7));
select test_helpers.check((select count(*) from students) = 1 and (select count(*) from students where name = 'SC1') = 1 and (select count(*) from centers) = 1, '8.6 chapter 2''s leader sees only chapter 2');
select test_helpers.check((select count(*) from progress) = 0 and (select count(*) from sessions) = 0 and (select count(*) from attendance) = 0, '8.7 chapter 2 sees none of chapter 1''s history');

-- ===========================================================================
-- 9. Role escalation and authority boundaries
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(4));   -- plain volunteer
select test_helpers.expect_error($$update volunteers set role = 'admin' where id = test_helpers.u(4)$$, '42501', 'role', '9.1 a volunteer cannot make themselves a leader');
select test_helpers.expect_error($$update volunteers set center_id = test_helpers.center('Center B') where id = test_helpers.u(4)$$, '42501', 'center', '9.2 a volunteer cannot move themselves to another center');
select test_helpers.expect_error($$insert into chapter_leaders (chapter_id, user_id) values ((select chapter_id from centers where name='Default Center'), test_helpers.u(4))$$, '42501', null, '9.3 a volunteer cannot write chapter_leaders');
select test_helpers.expect_error($$select create_center('Mine')$$, '42501', 'chapter leader', '9.4 a volunteer cannot create a center');
select test_helpers.as_user(test_helpers.u(2));   -- center leader
select test_helpers.expect_error($$update volunteers set center_id = test_helpers.center('Center B') where id = test_helpers.u(4)$$, '42501', 'center', '9.5 a center leader cannot move a volunteer to another center');
select test_helpers.expect_error($$update volunteers set center_id = test_helpers.center('Center B') where id = test_helpers.u(2)$$, '42501', 'center', '9.6 a center leader cannot move themselves');
select test_helpers.expect_error($$insert into chapter_leaders (chapter_id, user_id) values ((select chapter_id from centers where name='Default Center'), test_helpers.u(2))$$, '42501', null, '9.7 a center leader cannot write chapter_leaders');
select test_helpers.expect_error($$select assign_chapter_leader((select chapter_id from centers where name='Default Center'), test_helpers.u(2))$$, '42501', 'chapter leader', '9.8 a center leader cannot name the chapter leader');
select test_helpers.expect_error($$select assign_center_leader(test_helpers.u(4), test_helpers.center('Default Center'))$$, '42501', 'chapter leader', '9.9 assigning center leaders through the operation is chapter-leader-only');
select test_helpers.expect_error($$select remove_center_leader(test_helpers.u(3), test_helpers.center('Default Center'))$$, '42501', 'chapter leader', '9.10 removing center leaders through the operation is chapter-leader-only');
select test_helpers.check(test_helpers.rows_affected($$update chapters set class_structure = 'same_day'$$) = 0, '9.11 a center leader cannot edit the chapter');
select test_helpers.check(test_helpers.rows_affected($$update centers set name = 'Renamed' where name = 'Default Center'$$) = 0, '9.12 a center leader cannot rename the center (chapter leader only)');
select test_helpers.as_user(test_helpers.u(1));
select test_helpers.expect_error($$select remove_center_leader(test_helpers.u(1), test_helpers.center('Default Center'))$$, '23514', 'chapter leader', '9.13 the chapter leader cannot be demoted by the demotion operation');
select remove_center_leader(test_helpers.u(3), test_helpers.center('Default Center'));
select test_helpers.check((select role from volunteers where id = test_helpers.u(3)) = 'volunteer', '9.14 chapter leader can remove a center leader (they stay a volunteer of the center)');
select test_helpers.as_anon();
select test_helpers.expect_error($$select create_center('anon')$$, '42501', null, '9.15 anon cannot execute the operations');
select test_helpers.check((select count(*) from students) = 0 and (select count(*) from centers) = 0 and (select count(*) from chapters) = 0 and (select count(*) from volunteers) = 0, '9.16 anon reads nothing at all');

-- ===========================================================================
-- 10. Provisioning: a brand-new center works immediately, with nothing configured
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(1));
select create_center('Center E', 'Oak Lane', 'Brand new', null, null);
select test_helpers.as_service();
insert into auth.users (id, email) values (test_helpers.u(20), 'e1@example.com'), (test_helpers.u(21), 'e2@example.com');
select test_helpers.check((select center_id from volunteers where id = test_helpers.u(20)) is null,
  '10.0 with several centers a new user is NOT silently placed anywhere (no guessing)');
select test_helpers.as_user(test_helpers.u(20));
select test_helpers.check((select count(*) from students) = 0 and (select count(*) from centers) = 0 and (select count(*) from progress) = 0, '10.0b an unplaced user sees nothing');
select test_helpers.as_user(test_helpers.u(1));
select assign_center_leader(test_helpers.u(20), test_helpers.center('Center E'));
select test_helpers.as_service();
update volunteers set center_id = test_helpers.center('Center E') where id = test_helpers.u(21);   -- an invited volunteer, placed by the invite flow

select test_helpers.as_user(test_helpers.u(20));   -- the brand-new center's leader
insert into students (name, grade) values ('SE1', 4);
insert into assignments (student_id, volunteer_id) select id, test_helpers.u(21) from students where name = 'SE1';
insert into attendance (volunteer_id, session_date, status) values (test_helpers.u(21), teaching_today(), 'present');
insert into learning_circles (name, lead_admin_id) values ('Circle E', test_helpers.u(20));
insert into learning_circle_members (circle_id, volunteer_id) select id, test_helpers.u(21) from learning_circles where name = 'Circle E';
insert into student_roadmap_positions (student_id, subject, roadmap_id) select s.id, 'math', '00000000-0000-0000-0000-0000000000f1' from students s where s.name = 'SE1';
select test_helpers.check((select count(*) from students) = 1 and (select count(*) from assignments) = 1 and (select count(*) from attendance) = 1
                      and (select count(*) from learning_circles) = 1 and (select count(*) from learning_circle_members) = 1
                      and (select count(*) from student_roadmap_positions) = 1, '10.1 new center: students, assignments, attendance, circles, circle members and roadmap positions all work immediately');
select test_helpers.check((select count(*) from learning_roadmap) = 1, '10.2 new center sees the shared curriculum without any copy');
select test_helpers.as_user(test_helpers.u(21));
insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score)
select id, test_helpers.u(21), 'Counting', 'independent', 8 from students where name = 'SE1';
select test_helpers.check((select count(*) from sessions) = 1 and (select count(*) from progress) = 1, '10.3 a volunteer of the new center files a debrief right away (session + attendance rules intact)');
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.check((select count(*) from students where name = 'SE1') = 0, '10.4 and center A still cannot see the new center''s records');

-- ===========================================================================
-- 11. Class structure: chapter-wide, both options, attendance and history unaffected
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(4));   -- a volunteer can read how their chapter teaches
select test_helpers.check((select class_structure from chapters) = 'same_day', '11.1 default: same_day, visible to volunteers of the chapter');
select test_helpers.check(teaching_subjects(test_helpers.center('Default Center'), date '2026-12-05') = array['math','english']::subject[], '11.2 option A: both subjects on a Saturday');
select test_helpers.check(teaching_subjects(test_helpers.center('Default Center'), date '2026-12-07') = array['math','english']::subject[], '11.3 option A: both subjects on a Monday too');
select test_helpers.check(teaching_subjects('00000000-0000-0000-0000-00000000c3c3', date '2026-12-05') is null, '11.4 teaching_subjects answers nothing about another chapter''s center');
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.expect_error($$select set_class_structure('separate_days', 6::smallint, 0::smallint)$$, '42501', 'chapter leader', '11.5 a center leader cannot change the class structure');

select test_helpers.as_service();
select count(*) as progress_before from progress \gset
select count(*) as sessions_before from sessions \gset
select count(*) as attendance_before from attendance \gset

select test_helpers.as_user(test_helpers.u(1));
select set_class_structure('separate_days', 6::smallint, 0::smallint);    -- Math Saturday, English Sunday
select test_helpers.check((select class_structure from chapters) = 'separate_days' and (select math_weekday from chapters) = 6 and (select english_weekday from chapters) = 0, '11.6 chapter leader selects option B (Math Saturday, English Sunday)');
select test_helpers.check(teaching_subjects(test_helpers.center('Default Center'), date '2026-12-05') = array['math']::subject[], '11.7 option B: Saturday teaches Mathematics only');
select test_helpers.check(teaching_subjects(test_helpers.center('Default Center'), date '2026-12-06') = array['english']::subject[], '11.8 option B: Sunday teaches English only');
select test_helpers.check(teaching_subjects(test_helpers.center('Default Center'), date '2026-12-07') = array[]::subject[], '11.9 option B: no class on other days');
select test_helpers.check(teaching_subjects(test_helpers.center('Center B'), date '2026-12-05') = array['math']::subject[]
                      and teaching_subjects(test_helpers.center('Center E'), date '2026-12-06') = array['english']::subject[], '11.10 the setting applies to EVERY center of the chapter');
select test_helpers.check((select count(*) from progress) = :progress_before and (select count(*) from sessions) = :sessions_before and (select count(*) from attendance) = :attendance_before,
  '11.11 switching structure changes no stored progress, session or attendance row');
select test_helpers.expect_error($$select set_class_structure('separate_days', 3::smallint, 3::smallint)$$, '22023', 'different days', '11.12 option B needs two different days');
select test_helpers.expect_error($$select set_class_structure('separate_days', 3::smallint, null)$$, '22023', 'Choose a weekday', '11.13 option B needs both weekdays');
select test_helpers.expect_error($$update chapters set class_structure = 'separate_days', math_weekday = null$$, '23514', null, '11.14 the database itself refuses an incomplete option B');

select test_helpers.as_user(test_helpers.u(4));   -- attendance and logging keep working under option B (nothing is blocked by the structure)
select test_helpers.check((select class_structure from chapters) = 'separate_days', '11.15 volunteers see the active structure');
select test_helpers.as_user(test_helpers.u(2));
insert into attendance (volunteer_id, session_date, status) values (test_helpers.u(3), teaching_today() - 3, 'present');
select test_helpers.check((select count(*) from attendance where volunteer_id = test_helpers.u(3)) = 1, '11.16 attendance is recorded under option B');
select test_helpers.as_user(test_helpers.u(7));
select test_helpers.check((select class_structure from chapters) = 'same_day' and teaching_subjects('00000000-0000-0000-0000-00000000c3c3', date '2026-12-05') = array['math','english']::subject[], '11.17 another chapter is unaffected by this chapter''s choice');
select test_helpers.as_user(test_helpers.u(1));
select set_class_structure('same_day');
select test_helpers.check((select class_structure from chapters) = 'same_day' and (select math_weekday from chapters) is null and (select english_weekday from chapters) is null, '11.18 switching back to option A clears the weekdays');
select test_helpers.check((select count(*) from progress) = :progress_before and (select count(*) from sessions) = :sessions_before, '11.19 and still no history changed');

-- ===========================================================================
-- 12. Other integrity: circles per center, deactivation, tombstone
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(5));
insert into learning_circles (name, lead_admin_id) values ('Circle A', test_helpers.u(5));
select test_helpers.check((select count(*) from learning_circles where lower(name) = 'circle a') = 1, '12.1 the same circle name can exist in two centers');
select test_helpers.expect_error($$insert into learning_circles (name, lead_admin_id) values ('circle a', test_helpers.u(5))$$, '23505', null, '12.2 but not twice in one center');
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.check((select count(*) from volunteers where id = 'ffffffff-ffff-ffff-ffff-ffffffffffff') = 1, '12.3 the "Former volunteer" tombstone stays readable from every center');
select test_helpers.as_service();
update volunteers set is_active = false where id = test_helpers.u(7);
select test_helpers.as_user(test_helpers.u(7));
select test_helpers.check((select count(*) from students) = 0, '12.4 a deactivated chapter leader loses all access immediately');
select test_helpers.expect_error($$select create_center('Zombie', null, null, null, null)$$, '42501', 'chapter leader', '12.5 and cannot create centers');

-- ===========================================================================
-- 13. Decisions: roles and curriculum belong to the chapter leader; the default center can be renamed
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(2));   -- a center leader
select test_helpers.expect_error($$update volunteers set role = 'admin' where id = test_helpers.u(4)$$, '42501', 'chapter leader', '13.1 a center leader cannot promote a volunteer of their own center');
select test_helpers.expect_error($$update volunteers set role = 'volunteer' where id = test_helpers.u(2)$$, '42501', 'chapter leader', '13.2 a center leader cannot demote anyone, themselves included');
select test_helpers.check(test_helpers.rows_affected($$update volunteers set phone = '+91 88888 00000', is_active = true where id = test_helpers.u(4)$$) = 1, '13.3 everything else about their center''s people is still theirs to manage');
select test_helpers.expect_error($$insert into learning_roadmap (grade, subject, topic, order_index) values (4, 'math', 'Rogue topic', 99)$$, '42501', null, '13.4 a center leader cannot add to the shared curriculum');
select test_helpers.check(test_helpers.rows_affected($$update learning_roadmap set topic = 'Edited' where id = '00000000-0000-0000-0000-0000000000f1'$$) = 0, '13.5 nor edit it (0 rows)');
select test_helpers.check(test_helpers.rows_affected($$delete from learning_roadmap where id = '00000000-0000-0000-0000-0000000000f1'$$) = 0, '13.6 nor delete from it (0 rows)');
select test_helpers.check((select count(*) from learning_roadmap) = 1, '13.7 but every center still reads it');
select test_helpers.as_user(test_helpers.u(4));
select test_helpers.check(test_helpers.rows_affected($$update learning_roadmap set topic = 'Edited' where id = '00000000-0000-0000-0000-0000000000f1'$$) = 0, '13.8 a volunteer cannot edit the curriculum');
select test_helpers.as_user(test_helpers.u(1));   -- the chapter leader
select test_helpers.check(test_helpers.rows_affected($$update volunteers set role = 'admin' where id = test_helpers.u(4)$$) = 1, '13.9 the chapter leader can promote a volunteer of their chapter directly');
select test_helpers.check(test_helpers.rows_affected($$update volunteers set role = 'volunteer' where id = test_helpers.u(4)$$) = 1, '13.10 and demote them');
select test_helpers.check(test_helpers.rows_affected($$update learning_roadmap set topic = 'Edited by chapter leader' where id = '00000000-0000-0000-0000-0000000000f1'$$) = 1, '13.11 the chapter leader edits the shared curriculum');
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.check((select topic from learning_roadmap) = 'Edited by chapter leader', '13.12 and the change is what every center sees (one shared curriculum)');
select test_helpers.as_user(test_helpers.u(1));
select test_helpers.check(test_helpers.rows_affected($$update centers set name = 'Main Center', description = 'Renamed from Default Center' where name = 'Default Center'$$) = 1, '13.13 the chapter leader can rename the default center');
select test_helpers.check((select count(*) from students where center_id = test_helpers.center('Main Center')) = 3 and (select count(*) from volunteers where center_id = test_helpers.center('Main Center')) >= 4,
  '13.14 renaming changes nothing about the center''s people and records (they point at the id, not the name)');
select test_helpers.expect_error($$update centers set name = 'main center' where name = 'Center B'$$, '23505', null, '13.15 a name already used in the chapter is refused (case-insensitive)');
select test_helpers.check(test_helpers.rows_affected($$update chapters set name = 'Main Chapter' where name = 'Default Chapter'$$) = 1, '13.16 the default chapter can be renamed too');
select test_helpers.check(test_helpers.rows_affected($$update centers set name = 'Hijack' where name = 'Center C'$$) = 0, '13.17 but not another chapter''s center');
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.check((select name from centers where id = test_helpers.center('Main Center')) = 'Main Center', '13.18 the center''s own leaders see the new name');

-- ===========================================================================
-- 14. The chapter leader's active center: one selection scopes every existing screen and report
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(1));
select test_helpers.check((select count(*) from students) = 6, '14.0 nothing selected: the chapter leader sees the whole chapter (6 students across A, B, E)');
select test_helpers.expect_error($$insert into students (name, grade) values ('no center chosen', 4)$$, '42501', null, '14.1 with several centers and none selected a new student is refused, never put in a guessed center');
select set_active_center(test_helpers.center('Center B'));
select test_helpers.check((select count(*) from students) = 2 and (select count(*) from students where name like 'SB%') = 2, '14.2 selecting center B narrows students to B only (their own home center A is hidden too)');
select test_helpers.check((select count(*) from volunteers where name in ('Volunteer A','Center Leader A','Volunteer A2')) = 0 and (select count(*) from volunteers where name = 'Volunteer B') = 1, '14.3 ...and volunteers');
select test_helpers.check((select count(*) from latest_progress) = 1 and (select count(*) from sessions where center_id <> test_helpers.center('Center B')) = 0 and (select count(*) from attendance where center_id <> test_helpers.center('Center B')) = 0,
  '14.4 the existing views and tables (latest_progress, sessions, attendance) now show center B only');
select test_helpers.check((select count(*) from centers) = 4, '14.5 the list of centers is not narrowed (the switcher and dashboard need all of them)');
select test_helpers.check((select count(*) from chapter_center_stats()) = 4 and (select active_students from chapter_center_stats() where name = 'Main Center') = 3, '14.6 chapter-wide statistics are not narrowed either');
insert into students (name, grade) values ('SB3 default to selected', 4);
select test_helpers.check((select center_id from students where name = 'SB3 default to selected') = test_helpers.center('Center B'), '14.7 a new student lands in the selected center with no extra step');
select test_helpers.expect_error($$insert into students (name, grade, center_id) values ('wrong center', 4, test_helpers.center('Main Center'))$$, '42501', null, '14.8 while center B is selected, writing into another center is refused too');
select test_helpers.check((select teaching_subjects(test_helpers.center('Main Center'), date '2026-12-05') is not null), '14.9 the class structure of every center of the chapter stays readable');
select set_active_center(null);
select test_helpers.check((select count(*) from students) = 7, '14.10 clearing the selection returns to the whole chapter');
select test_helpers.expect_error($$select set_active_center(test_helpers.center('Center C'))$$, '42501', 'not in your chapter', '14.11 cannot select another chapter''s center');
select test_helpers.expect_error($$update volunteers set active_center_id = '00000000-0000-0000-0000-00000000c3c3' where id = test_helpers.u(1)$$, '42501', 'must belong', '14.12 nor set it directly');
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.expect_error($$select set_active_center(test_helpers.center('Center B'))$$, '42501', 'chapter leader', '14.13 a center leader cannot use the switcher');
select test_helpers.expect_error($$update volunteers set active_center_id = test_helpers.center('Center B') where id = test_helpers.u(2)$$, '42501', 'must belong', '14.14 nor set it directly to widen their own reach');
select test_helpers.check((select count(*) from students where name like 'SB%') = 0, '14.15 and their view is unchanged');

select test_helpers.as_user(test_helpers.u(1));
select test_helpers.check((select count(*) from center_people(test_helpers.center('Center B'))) = 2 and (select count(*) from center_people(test_helpers.center('Main Center')) where is_chapter_leader) = 1, '14.16 the chapter leader lists the people of any center (flagging the chapter leader)');
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.check((select count(*) from center_people(test_helpers.center('Main Center'))) >= 4 and (select count(*) from center_people(test_helpers.center('Center B'))) = 0, '14.17 a center leader lists only their own center''s people');
select test_helpers.as_user(test_helpers.u(4));
select test_helpers.check((select count(*) from center_people(test_helpers.center('Main Center'))) = 0, '14.18 a volunteer cannot list people through it');
select test_helpers.as_anon();
select test_helpers.expect_error($$select * from chapter_center_stats()$$, '42501', null, '14.19 anon cannot call the statistics');

select test_helpers.as_user(test_helpers.u(1));
select test_helpers.check((select debriefs_30d from chapter_center_stats() where name = 'Center B') = 1
                      and (select avg_effort_30d from chapter_center_stats() where name = 'Center B') = 5.0
                      and (select attendance_marked_30d from chapter_center_stats() where name = 'Center B') = 2
                      and (select attendance_present_30d from chapter_center_stats() where name = 'Center B') = 2
                      and (select pending_verifications from chapter_center_stats() where name = 'Center B') = (select count(*) from progress where center_id = test_helpers.center('Center B') and verification_status = 'pending'),
  '14.20 center statistics: debriefs, average effort, attendance and pending verifications match the underlying rows');
select test_helpers.check((select count(*) from chapter_center_stats() where name = 'Center C') = 0, '14.21 and never include another chapter''s center');

-- ===========================================================================
-- 15. my_org_context(): the one call the app makes per request
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(1));
select test_helpers.check((select is_chapter_leader from my_org_context()) and (select chapter_center_count from my_org_context()) = 4 and (select active_center_id from my_org_context()) is null, '15.1 chapter leader: leads the chapter, 4 centers, nothing selected');
select set_active_center(test_helpers.center('Center B'));
select test_helpers.check((select active_center_name from my_org_context()) = 'Center B', '15.2 the selection is reported by name');
select set_active_center(null);
select test_helpers.as_user(test_helpers.u(2));
select test_helpers.check(not (select is_chapter_leader from my_org_context()) and (select center_name from my_org_context()) = 'Main Center' and (select active_center_id from my_org_context()) is null, '15.3 center leader: not a chapter leader, knows their center, no selection');
select test_helpers.check((select class_structure from my_org_context()) = 'same_day', '15.4 and the chapter''s class structure');
select test_helpers.as_user(test_helpers.u(20));
select test_helpers.check((select center_name from my_org_context()) = 'Center E', '15.5 a leader of a newly created center resolves to it');
select test_helpers.as_anon();
select test_helpers.expect_error($$select * from my_org_context()$$, '42501', null, '15.6 anon cannot call it');
select test_helpers.as_service();
update volunteers set is_active = false where id = test_helpers.u(4);
select test_helpers.as_user(test_helpers.u(4));
select test_helpers.check((select count(*) from my_org_context()) = 0, '15.7 a deactivated user has no organisation context');
-- ===========================================================================
-- 16. Regression-audit findings: the chapter leader's own row, and avatar storage
-- ===========================================================================
select test_helpers.as_user(test_helpers.u(2));   -- a center leader of the chapter leader's home center
select test_helpers.expect_error($$update volunteers set is_active = false where id = test_helpers.u(1)$$, '42501', 'own account', '16.1 a center leader cannot deactivate the chapter leader');
select test_helpers.expect_error($$update volunteers set phone = '000' where id = test_helpers.u(1)$$, '42501', 'own account', '16.2 nor edit their account');
select test_helpers.expect_error($$update volunteers set role = 'volunteer' where id = test_helpers.u(1)$$, '42501', 'own account', '16.3 nor demote them');
select test_helpers.as_user(test_helpers.u(1));
select test_helpers.check(test_helpers.rows_affected($$update volunteers set phone = '+91 70000 00000' where id = test_helpers.u(1)$$) = 1, '16.4 the chapter leader can still edit their own account');
select test_helpers.as_service();
select test_helpers.check(test_helpers.rows_affected($$update volunteers set phone = '+91 71111 11111' where id = test_helpers.u(1)$$) = 1, '16.5 and a trusted session (operator) can');

select test_helpers.as_user(test_helpers.u(2));   -- center leader A manages avatars
insert into storage.objects (bucket_id, name) values ('avatars', test_helpers.u(4)::text || '/photo.png');
select test_helpers.check((select count(*) from storage.objects where name = test_helpers.u(4)::text || '/photo.png') = 1, '16.6 a center leader can set the picture of a volunteer of their own center');
select test_helpers.expect_error($$insert into storage.objects (bucket_id, name) values ('avatars', test_helpers.u(6)::text || '/photo.png')$$, '42501', null, '16.7 but not of a volunteer of another center');
select test_helpers.as_user(test_helpers.u(4));
insert into storage.objects (bucket_id, name) values ('avatars', test_helpers.u(4)::text || '/mine.png');
select test_helpers.expect_error($$insert into storage.objects (bucket_id, name) values ('avatars', test_helpers.u(3)::text || '/theirs.png')$$, '42501', null, '16.8 a volunteer manages only their own picture (own folder ok, a colleague''s refused)');
select test_helpers.as_user(test_helpers.u(1));
insert into storage.objects (bucket_id, name) values ('avatars', test_helpers.u(6)::text || '/by-chapter-leader.png');
select test_helpers.check((select count(*) from storage.objects where name like test_helpers.u(6)::text || '/%') = 1, '16.9 the chapter leader can manage pictures across their chapter');
select test_helpers.expect_error($$insert into storage.objects (bucket_id, name) values ('avatars', test_helpers.u(8)::text || '/other-chapter.png')$$, '42501', null, '16.10 but not another chapter''s');
select test_helpers.as_anon();
select test_helpers.check((select count(*) from storage.objects where bucket_id = 'avatars') > 0, '16.11 avatars remain publicly readable (unchanged)');

select test_helpers.as_service();
rollback;
