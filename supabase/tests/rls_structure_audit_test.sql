-- ============================================================================
-- Structural audit of tenant isolation (migration 016). These tests read the catalog, not the data, so they
-- fail the moment someone adds a table, policy, view or function that would reopen a cross-center path.
-- One transaction, nothing persisted.
-- ============================================================================
begin;
create schema audit_helpers;
create function audit_helpers.check(p_ok boolean, p_name text, p_detail text default '') returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAILED: % %', p_name, p_detail; end if;
  raise notice 'PASSED: %', p_name;
end $$;

-- A1. every table in public has Row Level Security switched on
select audit_helpers.check(
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  'A1 every public table has RLS enabled',
  (select string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity));

-- A2. every tenant table (has center_id) has a NOT NULL center_id with a foreign key to centers
select audit_helpers.check(
  not exists (
    select 1 from information_schema.columns col
    where col.table_schema = 'public' and col.column_name = 'center_id' and col.table_name <> 'volunteers' and col.is_nullable = 'YES'),
  'A2 every tenant table except volunteers has center_id NOT NULL');
select audit_helpers.check(
  (select count(distinct c.relname) from pg_constraint k join pg_class c on c.oid = k.conrelid
   where k.contype = 'f' and k.confrelid = 'public.centers'::regclass
     and c.relname in ('students','assignments','sessions','progress','attendance','learning_circles','learning_circle_members','student_roadmap_positions','volunteers')) = 9,
  'A3 all nine tenant tables reference centers(id)');

-- A4. no policy on a tenant table is unscoped: each must mention center_id (or be the chapter-leader lookup)
select audit_helpers.check(
  not exists (
    select 1 from pg_policies p
    where p.schemaname = 'public'
      and p.tablename in (select table_name from information_schema.columns where table_schema = 'public' and column_name = 'center_id')
      and coalesce(p.qual, '') || coalesce(p.with_check, '') not like '%center_id%'
      and not (p.tablename = 'volunteers' and p.policyname = 'volunteers_self_update')),
  'A4 every policy on a tenant table is center-scoped (only the user''s own-row update is exempt)',
  (select string_agg(p.tablename || '.' || p.policyname, ', ') from pg_policies p
    where p.schemaname = 'public' and p.tablename in (select table_name from information_schema.columns where table_schema = 'public' and column_name = 'center_id')
      and coalesce(p.qual, '') || coalesce(p.with_check, '') not like '%center_id%' and not (p.tablename = 'volunteers' and p.policyname = 'volunteers_self_update')));

-- A5. no policy anywhere still grants "every signed-in user" access to tenant data
select audit_helpers.check(
  not exists (
    select 1 from pg_policies p
    where p.schemaname = 'public'
      and p.tablename in (select table_name from information_schema.columns where table_schema = 'public' and column_name = 'center_id')
      and (p.qual ~ '^\(?auth\.role\(\) = ''authenticated''' or p.qual = 'true')),
  'A5 no tenant-table policy is "any authenticated user" or "true"');

-- A6. the only table readable by every signed-in user is the shared curriculum.
-- (volunteers_select_center is excluded from this text heuristic: its 'authenticated' mention is only the
-- AND-condition on the single "Former volunteer" tombstone id, not a blanket rule; test 12.3 covers it.)
select audit_helpers.check(
  (select array_agg(distinct p.tablename::text order by p.tablename::text) from pg_policies p
   where p.schemaname = 'public' and p.cmd in ('SELECT', 'ALL') and p.policyname <> 'volunteers_select_center'
     and (p.qual ~ 'auth\.role\(\) = ''authenticated''' or p.qual = 'true')) is not distinct from array['learning_roadmap'],
  'A6 the shared curriculum is the only table every signed-in user can read',
  (select string_agg(distinct p.tablename, ', ') from pg_policies p where p.schemaname = 'public' and p.cmd in ('SELECT','ALL') and p.policyname <> 'volunteers_select_center' and (p.qual ~ 'auth\.role\(\) = ''authenticated''' or p.qual = 'true')));

-- A7. every view is security_invoker, so it can never read past the caller's RLS
select audit_helpers.check(
  not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
      and not coalesce(c.reloptions, '{}') @> array['security_invoker=true']),
  'A7 every public view is security_invoker',
  (select string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'v' and not coalesce(c.reloptions, '{}') @> array['security_invoker=true']));

-- A8. every function introduced by 016 that is SECURITY DEFINER pins its search_path
select audit_helpers.check(
  not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and p.proname in ('my_center_id','my_admin_center_id','my_led_chapter_id','my_chapter_center_ids','my_led_center_ids','my_chapter_id',
                        'default_center_id','is_admin','volunteer_belongs_to_center','set_center_from_student','guard_volunteer_in_center',
                        'set_center_from_volunteer','set_center_from_circle','guard_circle_lead_center','prevent_volunteer_privilege_escalation',
                        'guard_chapter_leader','guard_active_center','create_center','assign_center_leader','remove_center_leader',
                        'assign_chapter_leader','set_class_structure','teaching_subjects','set_active_center','chapter_center_stats',
                        'center_people','my_org_context')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')),
  'A8 every SECURITY DEFINER function added by 016 pins search_path');

-- A9. state-changing operations and the center directory are not callable by anon
select audit_helpers.check(
  not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('create_center','assign_center_leader','remove_center_leader','assign_chapter_leader','set_class_structure',
                        'set_active_center','chapter_center_stats','center_people','my_org_context','purge_volunteer')
      and has_function_privilege('anon', p.oid, 'execute')),
  'A9 anon cannot execute any chapter/center operation (or purge_volunteer)');

-- A10. every tenant table that gets its center from a parent has the matching composite foreign key
select audit_helpers.check(
  (select count(*) from pg_constraint where conname in
     ('fk_assignments_student_center','fk_sessions_student_center','fk_progress_student_center','fk_progress_session_center',
      'fk_roadmap_positions_student_center','fk_circle_members_circle_center')) = 6,
  'A10 the six parent/child center foreign keys exist');

-- A11. a record's center is frozen on every tenant table
select audit_helpers.check(
  (select count(distinct c.relname) from pg_trigger t join pg_class c on c.oid = t.tgrelid
   where t.tgname = 'trg_forbid_center_change' and not t.tgisinternal) = 8,
  'A11 center_id is immutable on all eight record tables');

-- A12. exactly one chapter leader per chapter (primary key) and one chapter per leader (unique)
select audit_helpers.check(
  exists (select 1 from pg_constraint where conrelid = 'public.chapter_leaders'::regclass and contype = 'p')
  and exists (select 1 from pg_constraint where conrelid = 'public.chapter_leaders'::regclass and contype = 'u'),
  'A12 chapter_leaders enforces one leader per chapter and one chapter per leader');

-- A13. nobody (not even the owner) is left with a policy that skips center scoping on the storage avatars
select audit_helpers.check(
  not exists (select 1 from pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects' and p.policyname like 'avatars_owner_or_admin_%'
              and coalesce(p.qual, '') || coalesce(p.with_check, '') ~ 'is_admin\(\)'),
  'A13 avatar write policies no longer use the global is_admin()');

rollback;
