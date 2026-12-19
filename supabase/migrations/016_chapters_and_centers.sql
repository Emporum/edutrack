-- 016_chapters_and_centers.sql
-- Run once, in order, after 015. Safe to re-run. NON-DESTRUCTIVE: no row is deleted, no value
-- is rewritten, no column or table is dropped, no existing user id changes. The whole file is
-- one transaction, so a failure leaves the database exactly as it was.
--
-- WHAT THIS ADDS
--   Chapter -> Centers -> (Center Leaders, Volunteers, Students), with genuine data isolation
--   between centers enforced by Row Level Security and by composite foreign keys (not by
--   frontend filtering).
--
--   chapters         one per organisation unit; holds the CLASS STRUCTURE (same_day |
--                    separate_days) that applies to every center of the chapter.
--   centers          belong to exactly one chapter.
--   chapter_leaders  PRIMARY KEY (chapter_id): a chapter has AT MOST one chapter leader (the
--                    chapter leader is created together with the chapter, see
--                    assign_chapter_leader); UNIQUE (user_id): a person leads one chapter.
--   volunteers.center_id   a user belongs to ONE center (nullable: a user not yet placed in a
--                    center sees nothing). A CENTER LEADER is a user with role = 'admin' in a
--                    center -- the existing role enum is deliberately NOT extended, so every
--                    existing `role = 'admin'` check keeps meaning "leader". The CHAPTER
--                    LEADER is a row in chapter_leaders (and has role = 'admin'); they hold
--                    every center-level power in EVERY center of their chapter.
--   center_id on students, assignments, sessions, progress, attendance, learning_circles,
--                    learning_circle_members and student_roadmap_positions.
--   learning_roadmap (the curriculum) stays GLOBAL and shared: it is not duplicated.
--
-- HOW EXISTING DATA IS PRESERVED
--   One "Default Chapter" / "Default Center" is created (only if no center exists yet) and
--   every existing user and record is placed in it. The center_id columns are added with that
--   center as a constant DEFAULT, which fills existing rows WITHOUT updating them (no trigger
--   fires, no row is rewritten, no updated_at moves). Afterwards the default is replaced by
--   default_center_id(): the caller's own center, or -- only while exactly one active center
--   exists, i.e. today's single-tenant world -- that one center, so every existing insert path
--   (invite flow, seed script, tests) keeps working unchanged.
--   No chapter leader is invented: chapter_leaders starts EMPTY. Name one with
--       select assign_chapter_leader('<default chapter id>', '<user id>');
--   (service role / SQL editor). Until then every existing admin is a center leader of the
--   Default Center and sees exactly what they saw before.
--
-- WHAT CHANGES FOR EXISTING USERS
--   Nothing, while there is one center. The previous "every authenticated user can read
--   everything" policies become "everything in MY center" -- identical with one center.
begin;

-- ---------------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_type where typname = 'class_structure') then
    create type class_structure as enum ('same_day', 'separate_days');
  end if;
end $$;

create table if not exists chapters (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(trim(name)) between 1 and 120),
  -- same_day: Mathematics and English are taught on every class day (today's behaviour).
  -- separate_days: each subject has its own weekday (0 = Sunday ... 6 = Saturday).
  class_structure  class_structure not null default 'same_day',
  math_weekday     smallint check (math_weekday between 0 and 6),
  english_weekday  smallint check (english_weekday between 0 and 6),
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint chapters_separate_days_need_weekdays check (
    class_structure = 'same_day'
    or (math_weekday is not null and english_weekday is not null and math_weekday <> english_weekday)
  )
);
create unique index if not exists idx_chapters_name on chapters (lower(trim(name))) where is_active;

create table if not exists centers (
  id             uuid primary key default gen_random_uuid(),
  chapter_id     uuid not null references chapters (id) on delete restrict,
  name           text not null check (char_length(trim(name)) between 1 and 120),
  address        text check (char_length(address) <= 500),
  description    text check (char_length(description) <= 1000),
  contact_phone  text check (char_length(contact_phone) <= 40),
  contact_email  text check (char_length(contact_email) <= 200),
  is_active      boolean not null default true,
  created_by     uuid references volunteers (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists idx_centers_chapter_name on centers (chapter_id, lower(trim(name))) where is_active;
create index if not exists idx_centers_chapter on centers (chapter_id);

create table if not exists chapter_leaders (
  chapter_id   uuid primary key references chapters (id) on delete cascade,
  user_id      uuid not null unique references volunteers (id) on delete restrict,
  assigned_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Default chapter + center, and center_id on every tenant table (backfill-by-default)
-- ---------------------------------------------------------------------------
do $$
declare
  v_chapter uuid;
  v_center  uuid;
  t text;
begin
  if not exists (select 1 from centers) then
    insert into chapters (name) values ('Default Chapter') returning id into v_chapter;
    insert into centers (chapter_id, name, description)
    values (v_chapter, 'Default Center',
            'Created by migration 016: holds every record that existed before centers were introduced.')
    returning id into v_center;
  end if;

  select id into v_center from centers order by created_at, id limit 1;

  -- Every existing row is placed in the default center by adding the column WITH THAT CENTER AS
  -- A CONSTANT DEFAULT: Postgres fills existing rows without updating them, so no trigger fires,
  -- no row is rewritten and no updated_at moves. volunteers.center_id stays nullable (a user not
  -- yet placed in a center sees nothing); the reserved tombstone row lands in the default
  -- center, which is harmless (it is readable from every center by policy).
  execute format(
    'alter table volunteers add column if not exists center_id uuid default %L references centers (id) on delete restrict',
    v_center);

  foreach t in array array['students','learning_circles','assignments','sessions','progress',
                           'attendance','student_roadmap_positions','learning_circle_members']
  loop
    execute format(
      'alter table %I add column if not exists center_id uuid not null default %L references centers (id) on delete restrict',
      t, v_center);
  end loop;
end $$;

create index if not exists idx_volunteers_center on volunteers (center_id);

-- The chapter leader's "I am looking at this center" selection. NULL = the whole chapter. It only
-- ever narrows what a chapter leader sees; it never grants access (see my_led_center_ids()).
alter table volunteers add column if not exists active_center_id uuid references centers (id) on delete set null;

-- ---------------------------------------------------------------------------
-- 3. Identity helpers. SECURITY DEFINER + stable + fixed search_path: they read the
--    caller's own membership without being subject to the RLS they are used inside.
-- ---------------------------------------------------------------------------
-- A trusted session is the service role, or a direct database connection (migrations, SQL
-- editor) where no JWT role exists. PostgREST requests always carry anon/authenticated.
create or replace function is_trusted_session()
returns boolean language sql stable as $$
  select coalesce(auth.role(), 'service_role') = 'service_role'
$$;

-- The center of an ordinary user (volunteer or center leader). A CHAPTER LEADER has no single
-- center scope -- theirs is my_led_center_ids() -- so this is NULL for them; that is what makes the
-- active-center selection narrow everything, their home center included.
create or replace function my_center_id()
returns uuid language sql security definer stable set search_path = public as $$
  select v.center_id from volunteers v
  where v.id = auth.uid() and v.is_active
    and not exists (select 1 from chapter_leaders cl where cl.user_id = v.id)
$$;

-- The center the caller leads as a CENTER LEADER (role = admin). Null for volunteers and chapter leaders.
create or replace function my_admin_center_id()
returns uuid language sql security definer stable set search_path = public as $$
  select v.center_id from volunteers v
  where v.id = auth.uid() and v.is_active and v.role = 'admin'
    and not exists (select 1 from chapter_leaders cl where cl.user_id = v.id)
$$;

-- The chapter the caller leads as CHAPTER LEADER (null if they are not one, or are inactive).
create or replace function my_led_chapter_id()
returns uuid language sql security definer stable set search_path = public as $$
  select cl.chapter_id
  from chapter_leaders cl join volunteers v on v.id = cl.user_id and v.is_active
  where cl.user_id = auth.uid()
$$;

-- EVERY center of the chapter the caller leads, regardless of the active-center selection
-- (what the chapter dashboard, the center switcher and the center list need).
create or replace function my_chapter_center_ids()
returns setof uuid language sql security definer stable set search_path = public as $$
  select c.id from centers c where c.chapter_id = (select my_led_chapter_id())
$$;

-- The centers whose DATA the caller can currently reach as chapter leader: all of the chapter's
-- centers, or -- when they have selected a center to look at -- just that one. Every data policy
-- uses this, so one selection scopes every existing screen, report and view at once.
create or replace function my_led_center_ids()
returns setof uuid language sql security definer stable set search_path = public as $$
  select c.id
  from centers c
  where c.chapter_id = (select my_led_chapter_id())
    and (
      (select v.active_center_id from volunteers v where v.id = auth.uid()) is null
      or c.id = (select v.active_center_id from volunteers v where v.id = auth.uid())
    )
$$;

-- The chapter the caller belongs to: the one they lead, else their center's chapter.
create or replace function my_chapter_id()
returns uuid language sql security definer stable set search_path = public as $$
  select coalesce(
    (select my_led_chapter_id()),
    (select c.chapter_id from centers c where c.id = (select my_center_id()))
  )
$$;

-- The center a new row is created in when the request names none: the chapter leader's selected
-- center, else an ordinary user's own center, else -- only while exactly one active center exists
-- (today's single-tenant world) -- that one. With several centers and nothing selected the answer
-- is NULL and the NOT NULL constraint refuses the row, so nothing is ever silently put in a guessed
-- center.
create or replace function default_center_id()
returns uuid language sql security definer stable set search_path = public as $$
  select coalesce(
    (select v.active_center_id from volunteers v
       where v.id = auth.uid() and v.is_active
         and exists (select 1 from chapter_leaders cl where cl.user_id = v.id)),
    (select my_center_id()),
    (select case when count(*) = 1 then (array_agg(c.id))[1] end from centers c where c.is_active)
  )
$$;

create or replace function can_access_center(p_center uuid)
returns boolean language sql stable as $$
  select p_center is not null
     and (p_center = (select my_center_id()) or p_center in (select my_led_center_ids()))
$$;

create or replace function is_center_admin(p_center uuid)
returns boolean language sql stable as $$
  select p_center is not null
     and (p_center = (select my_admin_center_id()) or p_center in (select my_led_center_ids()))
$$;

-- is_admin() keeps its meaning ("this user is a leader of something") for the existing
-- triggers and functions that use it for privilege checks (back-dating, cancelling...). It is
-- no longer used by any RLS policy: policies are center-scoped (see section 7).
create or replace function is_admin()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from volunteers where id = auth.uid() and role = 'admin' and is_active)
      or (select my_led_chapter_id()) is not null
$$;

create or replace function volunteer_belongs_to_center(p_volunteer uuid, p_center uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from volunteers v
    where v.id = p_volunteer
      and (
        v.center_id = p_center
        or exists (
          select 1 from chapter_leaders cl join centers c on c.chapter_id = cl.chapter_id
          where cl.user_id = v.id and c.id = p_center
        )
      )
  )
$$;

-- ---------------------------------------------------------------------------
-- 4. From now on a new row's center comes from the creator / its parent, never from a constant.
-- ---------------------------------------------------------------------------
alter table volunteers        alter column center_id set default default_center_id();
alter table students          alter column center_id set default default_center_id();
alter table learning_circles  alter column center_id set default default_center_id();
alter table assignments               alter column center_id drop default;
alter table sessions                  alter column center_id drop default;
alter table progress                  alter column center_id drop default;
alter table attendance                alter column center_id drop default;
alter table student_roadmap_positions alter column center_id drop default;
alter table learning_circle_members   alter column center_id drop default;

-- ---------------------------------------------------------------------------
-- 5. Referential integrity across centers: a child's center must equal its parent's.
--    Composite foreign keys make a cross-center link impossible even for the service role.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'uq_students_id_center') then
    alter table students add constraint uq_students_id_center unique (id, center_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'uq_sessions_id_center') then
    alter table sessions add constraint uq_sessions_id_center unique (id, center_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'uq_learning_circles_id_center') then
    alter table learning_circles add constraint uq_learning_circles_id_center unique (id, center_id);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'fk_assignments_student_center') then
    alter table assignments add constraint fk_assignments_student_center
      foreign key (student_id, center_id) references students (id, center_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fk_sessions_student_center') then
    alter table sessions add constraint fk_sessions_student_center
      foreign key (student_id, center_id) references students (id, center_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fk_progress_student_center') then
    alter table progress add constraint fk_progress_student_center
      foreign key (student_id, center_id) references students (id, center_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fk_progress_session_center') then
    alter table progress add constraint fk_progress_session_center
      foreign key (session_id, center_id) references sessions (id, center_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fk_roadmap_positions_student_center') then
    alter table student_roadmap_positions add constraint fk_roadmap_positions_student_center
      foreign key (student_id, center_id) references students (id, center_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fk_circle_members_circle_center') then
    alter table learning_circle_members add constraint fk_circle_members_circle_center
      foreign key (circle_id, center_id) references learning_circles (id, center_id) on delete cascade;
  end if;
end $$;

-- Circle names were unique across the whole database; they are now unique per center.
drop index if exists idx_learning_circles_active_name;
create unique index idx_learning_circles_active_name
  on learning_circles (center_id, lower(trim(name))) where is_active;

-- Indexes the center-scoped policies and per-center reports use.
create index if not exists idx_students_center            on students (center_id) where is_active;
create index if not exists idx_assignments_center         on assignments (center_id);
create index if not exists idx_sessions_center_date       on sessions (center_id, session_date desc);
create index if not exists idx_progress_center_created    on progress (center_id, created_at desc);
create index if not exists idx_attendance_center_date     on attendance (center_id, session_date);
create index if not exists idx_learning_circles_center    on learning_circles (center_id);
create index if not exists idx_roadmap_positions_center   on student_roadmap_positions (center_id);
create index if not exists idx_circle_members_center      on learning_circle_members (center_id);

-- ---------------------------------------------------------------------------
-- 6. Triggers: derive center_id from the parent, validate the volunteer, freeze the center
-- ---------------------------------------------------------------------------
create or replace function set_center_from_student()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_center uuid;
begin
  select center_id into v_center from students where id = new.student_id;
  if v_center is null then return new; end if;            -- the student foreign key reports it
  if new.center_id is not null and new.center_id is distinct from v_center then
    raise exception 'This record belongs to a different center than the student.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  new.center_id := v_center;
  return new;
end $$;

create or replace function guard_volunteer_in_center()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not volunteer_belongs_to_center(new.volunteer_id, new.center_id) then
    raise exception 'This volunteer does not belong to the center of this record.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  return new;
end $$;

create or replace function set_center_from_volunteer()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_center uuid;
begin
  select center_id into v_center from volunteers where id = new.volunteer_id;
  if v_center is null then
    raise exception 'This volunteer is not assigned to a center.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  if new.center_id is not null and new.center_id is distinct from v_center then
    raise exception 'This record belongs to a different center than the volunteer.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  new.center_id := v_center;
  return new;
end $$;

create or replace function set_center_from_circle()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_center uuid;
begin
  select center_id into v_center from learning_circles where id = new.circle_id;
  if v_center is null then return new; end if;
  if new.center_id is not null and new.center_id is distinct from v_center then
    raise exception 'This record belongs to a different center than the circle.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  new.center_id := v_center;
  if not volunteer_belongs_to_center(new.volunteer_id, v_center) then
    raise exception 'This volunteer does not belong to the center of this circle.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  return new;
end $$;

create or replace function guard_circle_lead_center()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not volunteer_belongs_to_center(new.lead_admin_id, new.center_id) then
    raise exception 'The lead of a Learning Circle must belong to the circle''s center.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  return new;
end $$;

-- A record never moves between centers (history stays where it happened). Only a trusted
-- session (service role / migration) may, for deliberate data repair.
create or replace function forbid_center_change()
returns trigger language plpgsql as $$
begin
  if new.center_id is distinct from old.center_id and not is_trusted_session() then
    raise exception 'A record cannot be moved to a different center.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  return new;
end $$;

drop trigger if exists trg_set_center on assignments;
create trigger trg_set_center before insert on assignments for each row execute function set_center_from_student();
drop trigger if exists trg_set_center on sessions;
create trigger trg_set_center before insert on sessions for each row execute function set_center_from_student();
drop trigger if exists trg_set_center on progress;
create trigger trg_set_center before insert on progress for each row execute function set_center_from_student();
drop trigger if exists trg_set_center on student_roadmap_positions;
create trigger trg_set_center before insert on student_roadmap_positions for each row execute function set_center_from_student();
drop trigger if exists trg_set_center on attendance;
create trigger trg_set_center before insert on attendance for each row execute function set_center_from_volunteer();
drop trigger if exists trg_set_center on learning_circle_members;
create trigger trg_set_center before insert on learning_circle_members for each row execute function set_center_from_circle();

drop trigger if exists trg_volunteer_in_center on assignments;
create trigger trg_volunteer_in_center before insert on assignments for each row execute function guard_volunteer_in_center();
drop trigger if exists trg_volunteer_in_center on sessions;
create trigger trg_volunteer_in_center before insert on sessions for each row execute function guard_volunteer_in_center();
drop trigger if exists trg_volunteer_in_center on progress;
create trigger trg_volunteer_in_center before insert on progress for each row execute function guard_volunteer_in_center();

drop trigger if exists trg_circle_lead_center on learning_circles;
create trigger trg_circle_lead_center before insert or update of lead_admin_id on learning_circles
  for each row execute function guard_circle_lead_center();

do $$
declare t text;
begin
  foreach t in array array['students','learning_circles','assignments','sessions','progress',
                           'attendance','student_roadmap_positions','learning_circle_members']
  loop
    execute format('drop trigger if exists trg_forbid_center_change on %I', t);
    execute format('create trigger trg_forbid_center_change before update of center_id on %I
                    for each row execute function forbid_center_change()', t);
  end loop;
end $$;

-- volunteers.center_id: only a trusted session may change it, or the chapter leader may place
-- a not-yet-placed user into a center of their chapter. Checked BEFORE the existing
-- "admins may change anything" shortcut, so a center leader cannot move anyone.
create or replace function prevent_volunteer_privilege_escalation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- The chapter leader's own row (it sits in their home center, so that center's leaders can see
  -- it) can be changed only by the chapter leader themself or a trusted session: a center leader
  -- must not be able to deactivate, demote or edit the person above them.
  if old.id is distinct from auth.uid()
     and not is_trusted_session()
     and exists (select 1 from chapter_leaders cl where cl.user_id = old.id) then
    raise exception 'Only the chapter leader can change their own account.' using errcode = '42501', hint = 'edutrack_rule';
  end if;

  if new.center_id is distinct from old.center_id then
    if not (is_trusted_session()
            or (old.center_id is null and new.center_id in (select my_led_center_ids()))) then
      raise exception 'You do not have permission to change a user''s center.' using errcode = '42501', hint = 'edutrack_rule';
    end if;
  end if;

  -- service_role (invite flow, seed script) bypasses RLS by design and has no auth.uid() to
  -- check against -- exempt it the same way RLS already does.
  if is_trusted_session() then
    return new;
  end if;

  if is_admin() then
    -- A center leader keeps every management right over their center's people EXCEPT
    -- promoting or demoting: roles are changed only by the chapter leader (see
    -- assign_center_leader / remove_center_leader), never by a center leader.
    if new.role is distinct from old.role and not (old.center_id in (select my_led_center_ids())) then
      raise exception 'Only the chapter leader can change a user''s role.' using errcode = '42501', hint = 'edutrack_rule';
    end if;
    return new;
  end if;

  if new.role is distinct from old.role then
    raise exception 'You do not have permission to change your role.' using errcode = '42501', hint = 'edutrack_rule';
  end if;

  if new.is_active is distinct from old.is_active then
    raise exception 'You do not have permission to change your active status.' using errcode = '42501', hint = 'edutrack_rule';
  end if;

  return new;
end;
$$;

-- updated_at upkeep for the new tables
create or replace function touch_updated_at_generic()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists trg_touch_chapters on chapters;
create trigger trg_touch_chapters before update on chapters for each row execute function touch_updated_at_generic();
drop trigger if exists trg_touch_centers on centers;
create trigger trg_touch_centers before update on centers for each row execute function touch_updated_at_generic();

-- Chapter leader invariants: active, already placed in a center OF THIS chapter, and an admin.
create or replace function guard_chapter_leader()
returns trigger language plpgsql security definer set search_path = public as $$
declare v volunteers%rowtype;
begin
  select * into v from volunteers where id = new.user_id;
  if not found or not v.is_active then
    raise exception 'The chapter leader must be an active user.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  if v.center_id is null
     or not exists (select 1 from centers c where c.id = v.center_id and c.chapter_id = new.chapter_id) then
    raise exception 'The chapter leader must first belong to a center of this chapter.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  if v.role <> 'admin' then
    update volunteers set role = 'admin' where id = new.user_id;
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_chapter_leader on chapter_leaders;
create trigger trg_guard_chapter_leader before insert or update of user_id on chapter_leaders
  for each row execute function guard_chapter_leader();

-- active_center_id may only name a center of the chapter the user leads (or be NULL).
create or replace function guard_active_center()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.active_center_id is not null and not exists (
       select 1 from chapter_leaders cl join centers c on c.chapter_id = cl.chapter_id
       where cl.user_id = new.id and c.id = new.active_center_id) then
    raise exception 'The selected center must belong to the chapter you lead.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_active_center on volunteers;
create trigger trg_guard_active_center before update of active_center_id on volunteers
  for each row execute function guard_active_center();

-- ---------------------------------------------------------------------------
-- 7. Row Level Security: center-scoped. Policy expressions use (select fn()) so Postgres
--    evaluates each helper ONCE per statement (an initplan), not once per row.
--      SEL = my center, or any center of the chapter I lead
--      ADM = the center I lead as a center leader, or any center of the chapter I lead
-- ---------------------------------------------------------------------------
alter table chapters        enable row level security;
alter table centers         enable row level security;
alter table chapter_leaders enable row level security;

-- volunteers
drop policy if exists "volunteers_select_all" on volunteers;
drop policy if exists "volunteers_select_center" on volunteers;
drop policy if exists "volunteers_select_center" on volunteers;
create policy "volunteers_select_center" on volunteers for select using (
  id = auth.uid()
  or center_id = (select my_center_id())
  or center_id in (select my_led_center_ids())
  -- the reserved "Former volunteer" tombstone must stay joinable from every center's history
  or (id = 'ffffffff-ffff-ffff-ffff-ffffffffffff' and auth.role() = 'authenticated')
  -- everyone can see who leads their chapter: the chapter leader's debriefs in any center
  -- must stay joinable to a name
  or id in (select cl.user_id from chapter_leaders cl where cl.chapter_id = (select my_chapter_id()))
);
drop policy if exists "volunteers_admin_write" on volunteers;
drop policy if exists "volunteers_center_admin_write" on volunteers;
drop policy if exists "volunteers_center_admin_write" on volunteers;
create policy "volunteers_center_admin_write" on volunteers for all
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()))
  with check (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- students
drop policy if exists "students_select_all" on students;
drop policy if exists "students_admin_write" on students;
drop policy if exists "students_select_center" on students;
create policy "students_select_center" on students for select
  using (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "students_center_admin_write" on students;
create policy "students_center_admin_write" on students for all
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()))
  with check (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- assignments
drop policy if exists "assignments_select_all" on assignments;
drop policy if exists "assignments_admin_write" on assignments;
drop policy if exists "assignments_select_center" on assignments;
create policy "assignments_select_center" on assignments for select
  using (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "assignments_center_admin_write" on assignments;
create policy "assignments_center_admin_write" on assignments for all
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()))
  with check (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- progress
drop policy if exists "progress_select_all" on progress;
drop policy if exists "progress_insert_active_volunteer" on progress;
drop policy if exists "progress_admin_write" on progress;
drop policy if exists "progress_admin_delete" on progress;
drop policy if exists "progress_select_center" on progress;
create policy "progress_select_center" on progress for select
  using (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "progress_insert_center" on progress;
create policy "progress_insert_center" on progress for insert with check (
  center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids())
  or (
    volunteer_id = auth.uid()
    and is_active_user()
    and center_id = (select my_center_id())
    and exists (select 1 from students s where s.id = progress.student_id and s.is_active)
  )
);
drop policy if exists "progress_center_admin_update" on progress;
create policy "progress_center_admin_update" on progress for update
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "progress_center_admin_delete" on progress;
create policy "progress_center_admin_delete" on progress for delete
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- sessions
drop policy if exists "sessions_select_all" on sessions;
drop policy if exists "sessions_insert_own_or_admin" on sessions;
drop policy if exists "sessions_update_own_or_admin" on sessions;
drop policy if exists "sessions_admin_delete" on sessions;
drop policy if exists "sessions_select_center" on sessions;
create policy "sessions_select_center" on sessions for select
  using (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "sessions_insert_center" on sessions;
create policy "sessions_insert_center" on sessions for insert with check (
  center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids())
  or (volunteer_id = auth.uid() and is_active_user() and center_id = (select my_center_id()))
);
drop policy if exists "sessions_update_center" on sessions;
create policy "sessions_update_center" on sessions for update
  using (
    center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids())
    or (volunteer_id = auth.uid() and is_active_user() and center_id = (select my_center_id()))
  )
  with check (
    center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids())
    or (volunteer_id = auth.uid() and is_active_user() and center_id = (select my_center_id()))
  );
drop policy if exists "sessions_center_admin_delete" on sessions;
create policy "sessions_center_admin_delete" on sessions for delete
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- attendance: a volunteer still reads their own history, but only inside the scope they currently
-- have (their center; for a chapter leader, the center(s) they have selected), so a scoped view of
-- one center never carries rows of another.
drop policy if exists "attendance_self_select" on attendance;
drop policy if exists "attendance_self_select_center" on attendance;
create policy "attendance_self_select_center" on attendance for select using (
  volunteer_id = auth.uid()
  and (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()))
);
drop policy if exists "attendance_admin_all" on attendance;
drop policy if exists "attendance_center_admin_all" on attendance;
create policy "attendance_center_admin_all" on attendance for all
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()))
  with check (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- student_roadmap_positions
drop policy if exists "student_roadmap_positions_select_all" on student_roadmap_positions;
drop policy if exists "student_roadmap_positions_admin_write" on student_roadmap_positions;
drop policy if exists "student_roadmap_positions_select_center" on student_roadmap_positions;
create policy "student_roadmap_positions_select_center" on student_roadmap_positions for select
  using (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "student_roadmap_positions_center_admin_write" on student_roadmap_positions;
create policy "student_roadmap_positions_center_admin_write" on student_roadmap_positions for all
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()))
  with check (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- learning circles
drop policy if exists "learning_circles_select_all" on learning_circles;
drop policy if exists "learning_circles_admin_write" on learning_circles;
drop policy if exists "learning_circles_select_center" on learning_circles;
create policy "learning_circles_select_center" on learning_circles for select
  using (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "learning_circles_center_admin_write" on learning_circles;
create policy "learning_circles_center_admin_write" on learning_circles for all
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()))
  with check (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "learning_circle_members_select_all" on learning_circle_members;
drop policy if exists "learning_circle_members_admin_write" on learning_circle_members;
drop policy if exists "learning_circle_members_select_center" on learning_circle_members;
create policy "learning_circle_members_select_center" on learning_circle_members for select
  using (center_id = (select my_center_id()) or center_id in (select my_led_center_ids()));
drop policy if exists "learning_circle_members_center_admin_write" on learning_circle_members;
create policy "learning_circle_members_center_admin_write" on learning_circle_members for all
  using (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()))
  with check (center_id = (select my_admin_center_id()) or center_id in (select my_led_center_ids()));

-- learning_roadmap is the SHARED curriculum: readable by everyone signed in (select policy
-- unchanged), deliberately NOT center-scoped, so every center sees the same curriculum. Because an
-- edit changes it for every center, only a chapter leader may edit it (it used to be any leader).
-- Known limit: the curriculum is one global table, so a leader of ANOTHER chapter could also edit
-- it; per-chapter curriculum would need a chapter_id on learning_roadmap (not requested).
drop policy if exists "roadmap_admin_write" on learning_roadmap;
drop policy if exists "roadmap_chapter_leader_write" on learning_roadmap;
create policy "roadmap_chapter_leader_write" on learning_roadmap for all
  using ((select my_led_chapter_id()) is not null)
  with check ((select my_led_chapter_id()) is not null);

-- avatars: anyone can still read them and everyone still manages their OWN picture; a leader can
-- manage the pictures of people in THEIR center(s) only (it used to be any admin, any user).
drop policy if exists "avatars_owner_or_admin_insert" on storage.objects;
drop policy if exists "avatars_owner_or_admin_update" on storage.objects;
drop policy if exists "avatars_owner_or_admin_delete" on storage.objects;
create policy "avatars_owner_or_admin_insert" on storage.objects for insert with check (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from volunteers v where v.id::text = (storage.foldername(objects.name))[1]
               and (v.center_id = (select my_admin_center_id()) or v.center_id in (select my_led_center_ids())))
  )
);
create policy "avatars_owner_or_admin_update" on storage.objects for update using (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from volunteers v where v.id::text = (storage.foldername(objects.name))[1]
               and (v.center_id = (select my_admin_center_id()) or v.center_id in (select my_led_center_ids())))
  )
);
create policy "avatars_owner_or_admin_delete" on storage.objects for delete using (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from volunteers v where v.id::text = (storage.foldername(objects.name))[1]
               and (v.center_id = (select my_admin_center_id()) or v.center_id in (select my_led_center_ids())))
  )
);

-- new tables
drop policy if exists "chapters_select_own" on chapters;
create policy "chapters_select_own" on chapters for select using (id = (select my_chapter_id()));
drop policy if exists "chapters_update_led" on chapters;
create policy "chapters_update_led" on chapters for update
  using (id = (select my_led_chapter_id())) with check (id = (select my_led_chapter_id()));
drop policy if exists "centers_select_own" on centers;
create policy "centers_select_own" on centers for select
  using (id = (select my_center_id()) or id in (select my_chapter_center_ids()));
drop policy if exists "centers_insert_led" on centers;
create policy "centers_insert_led" on centers for insert
  with check (chapter_id = (select my_led_chapter_id()));
drop policy if exists "centers_update_led" on centers;
create policy "centers_update_led" on centers for update
  using (id in (select my_chapter_center_ids()))
  with check (chapter_id = (select my_led_chapter_id()));
drop policy if exists "chapter_leaders_select_own" on chapter_leaders;
create policy "chapter_leaders_select_own" on chapter_leaders for select
  using (chapter_id = (select my_chapter_id()));
-- no insert/update/delete policy on chapter_leaders: changed only by assign_chapter_leader().

-- ---------------------------------------------------------------------------
-- 8. Operations (SECURITY DEFINER; each re-checks who is calling)
-- ---------------------------------------------------------------------------
-- Chapter leader (or a trusted session naming the chapter) creates a center. Nothing else needs
-- configuring: students, volunteers, assignments, sessions, attendance, circles, reports and the
-- shared curriculum work in a center the moment it exists; its leaders are added next.
create or replace function create_center(
  p_name text,
  p_address text default null,
  p_description text default null,
  p_contact_phone text default null,
  p_contact_email text default null,
  p_chapter_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_chapter uuid; v_id uuid;
begin
  if is_trusted_session() then
    v_chapter := p_chapter_id;
    if v_chapter is null then raise exception 'Name the chapter.' using errcode = '22023', hint = 'edutrack_rule'; end if;
  else
    v_chapter := my_led_chapter_id();
    if v_chapter is null then
      raise exception 'Only the chapter leader can create centers.' using errcode = '42501', hint = 'edutrack_rule';
    end if;
    if p_chapter_id is not null and p_chapter_id <> v_chapter then
      raise exception 'You can only create centers in your own chapter.' using errcode = '42501', hint = 'edutrack_rule';
    end if;
  end if;
  insert into centers (chapter_id, name, address, description, contact_phone, contact_email, created_by)
  values (v_chapter, trim(p_name), nullif(trim(p_address), ''), nullif(trim(p_description), ''),
          nullif(trim(p_contact_phone), ''), nullif(trim(p_contact_email), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- Makes a user a leader of a center (many leaders per center). The user must already belong to
-- that center, or not yet belong to any (then they are placed in it). Moving a user between
-- centers is deliberately not offered here.
create or replace function assign_center_leader(p_user uuid, p_center uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v volunteers%rowtype; v_chapter uuid;
begin
  select chapter_id into v_chapter from centers where id = p_center;
  if v_chapter is null then raise exception 'Unknown center.' using errcode = '22023', hint = 'edutrack_rule'; end if;
  if not is_trusted_session() and v_chapter is distinct from my_led_chapter_id() then
    raise exception 'Only the chapter leader can assign center leaders.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  select * into v from volunteers where id = p_user;
  if not found or not v.is_active then
    raise exception 'That user is not active.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  if v.center_id is not null and v.center_id <> p_center then
    raise exception 'That user belongs to another center; a user belongs to one center only.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  update volunteers set center_id = p_center, role = 'admin' where id = p_user;
end $$;

create or replace function remove_center_leader(p_user uuid, p_center uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_chapter uuid;
begin
  select chapter_id into v_chapter from centers where id = p_center;
  if v_chapter is null then raise exception 'Unknown center.' using errcode = '22023', hint = 'edutrack_rule'; end if;
  if not is_trusted_session() and v_chapter is distinct from my_led_chapter_id() then
    raise exception 'Only the chapter leader can remove center leaders.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  if exists (select 1 from chapter_leaders where user_id = p_user) then
    raise exception 'The chapter leader cannot be demoted here; transfer the chapter first.' using errcode = '23514', hint = 'edutrack_rule';
  end if;
  update volunteers set role = 'volunteer' where id = p_user and center_id = p_center and role = 'admin';
end $$;

-- Names (or transfers) THE leader of a chapter. Trusted session, or the current chapter leader.
create or replace function assign_chapter_leader(p_chapter uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from chapters where id = p_chapter) then
    raise exception 'Unknown chapter.' using errcode = '22023', hint = 'edutrack_rule';
  end if;
  if not is_trusted_session() and my_led_chapter_id() is distinct from p_chapter then
    raise exception 'Only the chapter leader (or the platform operator) can name the chapter leader.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  insert into chapter_leaders (chapter_id, user_id) values (p_chapter, p_user)
  on conflict (chapter_id) do update set user_id = excluded.user_id, assigned_at = now();
end $$;

-- The chapter-wide class structure, with readable validation. Applies to every center of the
-- chapter. Changes NO stored session, attendance or progress row.
create or replace function set_class_structure(
  p_structure class_structure,
  p_math_weekday smallint default null,
  p_english_weekday smallint default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_chapter uuid := my_led_chapter_id();
begin
  if v_chapter is null then
    raise exception 'Only the chapter leader can change the class structure.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  if p_structure = 'separate_days' then
    if p_math_weekday is null or p_english_weekday is null then
      raise exception 'Choose a weekday for Mathematics and one for English.' using errcode = '22023', hint = 'edutrack_rule';
    end if;
    if p_math_weekday = p_english_weekday then
      raise exception 'Mathematics and English need different days in this structure.' using errcode = '22023', hint = 'edutrack_rule';
    end if;
  end if;
  update chapters set
    class_structure = p_structure,
    math_weekday    = case when p_structure = 'separate_days' then p_math_weekday end,
    english_weekday = case when p_structure = 'separate_days' then p_english_weekday end
  where id = v_chapter;
end $$;

-- Which subjects are taught at a center on a date, under its chapter's class structure.
-- same_day: both, every day. separate_days: only that weekday's subject; empty on other days.
-- NOT enforced on writes (a make-up session on an unscheduled day must still be recordable);
-- the app uses it to offer the right subject(s) and to report per subject.
create or replace function teaching_subjects(p_center uuid, p_date date)
returns subject[] language sql security definer stable set search_path = public as $$
  select case
    when not (is_trusted_session() or p_center = (select my_center_id()) or p_center in (select my_chapter_center_ids())) then null
    when ch.class_structure = 'same_day' then array['math', 'english']::subject[]
    when extract(dow from p_date)::int = ch.math_weekday then array['math']::subject[]
    when extract(dow from p_date)::int = ch.english_weekday then array['english']::subject[]
    else array[]::subject[]
  end
  from centers c join chapters ch on ch.id = c.chapter_id
  where c.id = p_center
$$;

-- Selects the center the chapter leader is looking at (NULL = the whole chapter). Every existing
-- screen, report and view then shows exactly that center, because the data policies read it.
create or replace function set_active_center(p_center uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if my_led_chapter_id() is null then
    raise exception 'Only the chapter leader can switch center.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  if p_center is not null and p_center not in (select my_chapter_center_ids()) then
    raise exception 'That center is not in your chapter.' using errcode = '42501', hint = 'edutrack_rule';
  end if;
  update volunteers set active_center_id = p_center where id = auth.uid();
end $$;

-- One row per center the caller may oversee (a chapter leader: every center of the chapter,
-- regardless of the selection; a center user: their own), with the headline numbers of the last
-- 30 teaching days. Aggregates only; every figure is computed from the same tables the existing
-- reports read.
create or replace function chapter_center_stats()
returns table (
  center_id uuid, chapter_id uuid, name text, address text, description text,
  contact_phone text, contact_email text, is_active boolean, created_at timestamptz,
  active_students bigint, active_volunteers bigint, center_leaders bigint,
  sessions_30d bigint, debriefs_30d bigint, avg_effort_30d numeric,
  attendance_marked_30d bigint, attendance_present_30d bigint,
  pending_verifications bigint, last_session_date date
) language sql security definer stable set search_path = public as $$
  select
    c.id, c.chapter_id, c.name, c.address, c.description, c.contact_phone, c.contact_email,
    c.is_active, c.created_at,
    (select count(*) from students s where s.center_id = c.id and s.is_active),
    (select count(*) from volunteers v where v.center_id = c.id and v.is_active and v.role = 'volunteer'
        and v.id <> 'ffffffff-ffff-ffff-ffff-ffffffffffff'),
    (select count(*) from volunteers v where v.center_id = c.id and v.is_active and v.role = 'admin'
        and not exists (select 1 from chapter_leaders cl where cl.user_id = v.id)),
    (select count(*) from sessions x where x.center_id = c.id and x.status = 'completed'
        and x.session_date >= teaching_today() - 30),
    (select count(*) from progress p where p.center_id = c.id and p.session_date >= teaching_today() - 30),
    (select round(avg(p.effort_score), 1) from progress p where p.center_id = c.id
        and p.session_date >= teaching_today() - 30),
    (select count(*) from attendance a where a.center_id = c.id and a.session_date >= teaching_today() - 30),
    (select count(*) from attendance a where a.center_id = c.id and a.session_date >= teaching_today() - 30
        and a.status in ('present', 'late')),
    (select count(*) from progress p where p.center_id = c.id and p.verification_status = 'pending'),
    (select max(x.session_date) from sessions x where x.center_id = c.id and x.status = 'completed')
  from centers c
  where c.chapter_id = (select my_led_chapter_id()) or c.id = (select my_center_id())
  order by c.name
$$;

-- The people of one center, for leader management: the chapter leader (any center of their
-- chapter) or that center's own leaders. Names, contact e-mail, role and status only.
create or replace function center_people(p_center uuid)
returns table (id uuid, name text, email text, role user_role, is_active boolean, is_chapter_leader boolean)
language sql security definer stable set search_path = public as $$
  select v.id, v.name, v.email, v.role, v.is_active,
         exists (select 1 from chapter_leaders cl where cl.user_id = v.id)
  from volunteers v
  where v.center_id = p_center
    and v.id <> 'ffffffff-ffff-ffff-ffff-ffffffffffff'
    and (p_center in (select my_chapter_center_ids()) or p_center = (select my_admin_center_id()))
  order by (v.role = 'admin') desc, v.name
$$;

-- Everything the app needs to know about "where am I in the organisation" in ONE call: my center,
-- my chapter, whether I lead it, the center I have selected (chapter leader), how many centers the
-- chapter has, and the chapter's class structure. One row for an active user, none otherwise.
create or replace function my_org_context()
returns table (
  center_id uuid, center_name text, chapter_id uuid, chapter_name text,
  is_chapter_leader boolean, active_center_id uuid, active_center_name text,
  chapter_center_count bigint,
  class_structure class_structure, math_weekday smallint, english_weekday smallint
) language sql security definer stable set search_path = public as $$
  select
    v.center_id,
    (select c.name from centers c where c.id = v.center_id),
    ch.id,
    ch.name,
    cl.user_id is not null,
    case when cl.user_id is not null then v.active_center_id end,
    case when cl.user_id is not null then (select c.name from centers c where c.id = v.active_center_id) end,
    (select count(*) from centers c where c.chapter_id = ch.id and c.is_active),
    ch.class_structure,
    ch.math_weekday,
    ch.english_weekday
  from volunteers v
  left join chapter_leaders cl on cl.user_id = v.id
  left join centers hc on hc.id = v.center_id
  left join chapters ch on ch.id = coalesce(cl.chapter_id, hc.chapter_id)
  where v.id = auth.uid() and v.is_active
$$;
revoke execute on function my_org_context() from public, anon;
grant execute on function my_org_context() to authenticated, service_role;

revoke execute on function set_active_center(uuid) from public, anon;
revoke execute on function chapter_center_stats() from public, anon;
revoke execute on function center_people(uuid) from public, anon;
grant execute on function set_active_center(uuid) to authenticated, service_role;
grant execute on function chapter_center_stats() to authenticated, service_role;
grant execute on function center_people(uuid) to authenticated, service_role;

revoke execute on function create_center(text, text, text, text, text, uuid) from public, anon;
revoke execute on function assign_center_leader(uuid, uuid) from public, anon;
revoke execute on function remove_center_leader(uuid, uuid) from public, anon;
revoke execute on function assign_chapter_leader(uuid, uuid) from public, anon;
revoke execute on function set_class_structure(class_structure, smallint, smallint) from public, anon;
grant execute on function create_center(text, text, text, text, text, uuid) to authenticated, service_role;
grant execute on function assign_center_leader(uuid, uuid) to authenticated, service_role;
grant execute on function remove_center_leader(uuid, uuid) to authenticated, service_role;
grant execute on function assign_chapter_leader(uuid, uuid) to authenticated, service_role;
grant execute on function set_class_structure(class_structure, smallint, smallint) to authenticated, service_role;

commit;
