-- Legacy production-like data at the "after migration 011" state, including awkward cases.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000a01','old1@example.com'),
  ('00000000-0000-0000-0000-000000000a02','old2@example.com'),
  ('00000000-0000-0000-0000-000000000a03','oldadmin@example.com');
insert into volunteers (id, name, email, role, is_active) values
  ('00000000-0000-0000-0000-000000000a01','Old One','old1@example.com','volunteer',true),
  ('00000000-0000-0000-0000-000000000a02','Old Two','old2@example.com','volunteer',true),
  ('00000000-0000-0000-0000-000000000a03','Old Admin','oldadmin@example.com','admin',true)
on conflict (id) do update set role = excluded.role;
insert into students (id, name, grade, is_active) values
  ('00000000-0000-0000-0000-000000000b01','Raju',4,true),
  ('00000000-0000-0000-0000-000000000b02','Meena',4,true),
  ('00000000-0000-0000-0000-000000000b03','Old inactive',5,false);
insert into assignments (student_id, volunteer_id) values
  ('00000000-0000-0000-0000-000000000b01','00000000-0000-0000-0000-000000000a01');
insert into progress (id, student_id, volunteer_id, english_topic, english_status, math_topic, math_status, effort_score, session_date, created_at, notes) values
  ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-000000000b01','00000000-0000-0000-0000-000000000a01','Nouns','independent',null,null,7,'2026-09-05','2026-09-05 10:00+00','plain'),
  -- legacy duplicate: same student/volunteer/date filed twice (allowed before 013)
  ('00000000-0000-0000-0000-00000000c002','00000000-0000-0000-0000-000000000b01','00000000-0000-0000-0000-000000000a01','Verbs','needs_help',null,null,6,'2026-09-05','2026-09-05 11:00+00','dup same day'),
  ('00000000-0000-0000-0000-00000000c003','00000000-0000-0000-0000-000000000b02','00000000-0000-0000-0000-000000000a02',null,null,'Fractions','not_understood',5,'2026-09-12','2026-09-12 10:00+00','other student'),
  ('00000000-0000-0000-0000-00000000c004','00000000-0000-0000-0000-000000000b03','00000000-0000-0000-0000-000000000a02',null,null,'Decimals','independent',8,'2026-09-12','2026-09-12 12:00+00','inactive student history');
update progress set verification_status = 'rejected' where id = '00000000-0000-0000-0000-00000000c003';
-- legacy conflict: marked ABSENT on a day the same volunteer has a debrief
insert into attendance (volunteer_id, session_date, status) values
  ('00000000-0000-0000-0000-000000000a02','2026-09-12','absent'),
  ('00000000-0000-0000-0000-000000000a01','2026-09-05','present');
