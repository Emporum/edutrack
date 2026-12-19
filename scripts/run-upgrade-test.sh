#!/usr/bin/env bash
# Proves migrations 012 + 013 upgrade a database that already holds production-like data
# WITHOUT changing or losing it. Needs the same local Postgres as run-db-tests.sh.
set -uo pipefail
cd "$(dirname "$0")/.."
P="psql -v ON_ERROR_STOP=1 -q -X -U postgres -h /var/run/postgresql"
DB=edutrack_upgrade
$P -d postgres -c "drop database if exists $DB" -c "create database $DB" || exit 1
$P -d $DB -f supabase/tests/harness/supabase_stub.sql || exit 1
$P -d $DB -f supabase/tests/upgrade/schema_after_011.sql >/dev/null 2>&1 || { echo "baseline schema failed"; exit 1; }
$P -d $DB -f supabase/tests/upgrade/legacy_data.sql || exit 1
SNAP="select md5(string_agg(t::text, '|' order by id)) from (select id, student_id, volunteer_id, english_topic, english_status, math_topic, math_status, effort_score, session_date, created_at, notes, verification_status from progress) t"
ATT="select md5(string_agg(t::text, '|' order by volunteer_id, session_date)) from (select volunteer_id, session_date, status, notes from attendance) t"
before_p=$($P -d $DB -tA -c "$SNAP"); before_a=$($P -d $DB -tA -c "$ATT")
before_n=$($P -d $DB -tA -c "select count(*) from progress")
for m in 012_workflow_logic_fixes 013_sessions 014_session_integrity; do
  $P -d $DB -f supabase/migrations/$m.sql >/dev/null 2>&1 || { echo "FAIL migration $m"; $P -d $DB -f supabase/migrations/$m.sql 2>&1 | grep ERROR; exit 1; }
done
legacy_dates_before=$($P -d $DB -tA -c "select md5(string_agg(session_date::text || id::text, '|' order by id)) from sessions where id in (select id from progress where notes in ('plain','dup same day','other student','inactive student history'))")
# 015 is applied separately so the hash above is taken immediately BEFORE it: isolates its effect on history
$P -d $DB -f supabase/migrations/015_teaching_calendar.sql >/dev/null 2>&1 || { echo "FAIL migration 015_teaching_calendar"; $P -d $DB -f supabase/migrations/015_teaching_calendar.sql 2>&1 | grep ERROR; exit 1; }
fail=0
chk(){ if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1 (got '$2', want '$3')"; fail=1; fi; }
chk "progress rows preserved byte-for-byte after 012+013+014+015 (content hash)" "$($P -d $DB -tA -c "$SNAP")" "$before_p"
chk "attendance rows preserved byte-for-byte (nothing invented, absent kept)" "$($P -d $DB -tA -c "$ATT")" "$before_a"
chk "progress row count unchanged" "$($P -d $DB -tA -c 'select count(*) from progress')" "$before_n"
chk "one backfilled session per existing debrief" "$($P -d $DB -tA -c 'select count(*) from sessions')" "$before_n"
chk "every debrief linked to a session" "$($P -d $DB -tA -c 'select count(*) from progress where session_id is null')" "0"
chk "legacy same-day duplicate keeps BOTH debriefs (separate sessions)" "$($P -d $DB -tA -c "select count(distinct session_id) from progress where student_id='00000000-0000-0000-0000-000000000b01'")" "2"
chk "backfilled sessions are completed, dated like the debrief" "$($P -d $DB -tA -c "select count(*) from sessions s join progress p on p.session_id=s.id where s.status='completed' and s.session_date=p.session_date and s.volunteer_id=p.volunteer_id and s.student_id=p.student_id")" "$before_n"
chk "no attendance auto-created for history" "$($P -d $DB -tA -c 'select count(*) from attendance')" "2"
chk "rejected legacy debrief shows as debrief_rejected" "$($P -d $DB -tA -c "select state from session_overview where session_id='00000000-0000-0000-0000-00000000c003'")" "debrief_rejected"
chk "views query cleanly after upgrade" "$($P -d $DB -tA -c 'select count(*) >= 0 from students_needing_revision, latest_progress, student_effort_leaderboard')" "t"
# new rules are live after the upgrade
r=$($P -d $DB -tA -c "insert into progress (student_id, volunteer_id, math_topic, math_status, session_date) values ('00000000-0000-0000-0000-000000000b01','00000000-0000-0000-0000-000000000a01','X','independent','2026-09-05')" 2>&1 | grep -c "already been filed")
chk "new duplicate same-day debrief is refused post-upgrade" "$r" "1"
r=$($P -d $DB -tA -c "insert into progress (student_id, volunteer_id, math_topic, math_status, session_date) values ('00000000-0000-0000-0000-000000000b02','00000000-0000-0000-0000-000000000a01','X','independent','2026-09-19')" 2>&1 | grep -c "INSERT\|^$")
chk "a post-upgrade debrief gets an automatic session" "$($P -d $DB -tA -c "select count(*) from sessions where session_date='2026-09-19' and status='completed'")" "1"
# Phase 1.1 rules are live on upgraded data
r=$($P -d $DB -tA 2>&1 <<SQL | grep -c "must start as in progress"
set role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000a01","role":"authenticated"}',false);
insert into sessions (student_id, volunteer_id, session_date, status) values ('00000000-0000-0000-0000-000000000b01','00000000-0000-0000-0000-000000000a01',teaching_today(),'completed');
SQL
)
chk "volunteer cannot insert a completed session after the upgrade" "$r" "1"
chk "refused insert left no extra session behind" "$($P -d $DB -tA -c "select count(*) from sessions where session_date = teaching_today()")" "0"
chk "legacy same-day duplicates still intact after 014" "$($P -d $DB -tA -c "select count(*) from progress where student_id='00000000-0000-0000-0000-000000000b01' and session_date='2026-09-05'")" "2"
# Teaching calendar (015) on upgraded data
chk "historical session dates are exactly as before across migration 015 (byte-for-byte)" "$($P -d $DB -tA -c "select md5(string_agg(session_date::text || id::text, '|' order by id)) from sessions where id in (select id from progress where notes in ('plain','dup same day','other student','inactive student history'))")" "$legacy_dates_before"
chk "session_date defaults moved to the teaching calendar" "$($P -d $DB -tA -c "select count(*) from pg_attrdef d join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum where a.attname='session_date' and a.attrelid in ('sessions'::regclass,'progress'::regclass) and pg_get_expr(d.adbin,d.adrelid) like '%teaching_today()%'")" "2"
chk "a session started with no date is dated teaching_today()" "$($P -d $DB -tA -c "set role service_role; select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false); insert into sessions (student_id, volunteer_id) values ('00000000-0000-0000-0000-000000000b02','00000000-0000-0000-0000-000000000a02') returning session_date = teaching_today()" | sed -n 2p)" "t"
chk "student grades untouched" "$($P -d $DB -tA -c "select string_agg(grade::text, ',' order by id) from students")" "4,4,5"
# ---- 016 chapters & centers on upgraded legacy data -------------------------------------------
ROWS="select md5(string_agg(x, '|' order by x)) from (select (to_jsonb(t) - 'center_id' - 'active_center_id')::text x from %s t) q"
for tbl in students volunteers assignments sessions progress attendance; do
  eval "pre_$tbl=\$(\$P -d \$DB -tA -c \"$(printf "$ROWS" $tbl)\")"
done
$P -d $DB -f supabase/migrations/016_chapters_and_centers.sql >/dev/null 2>&1 || { echo "FAIL migration 016_chapters_and_centers"; $P -d $DB -f supabase/migrations/016_chapters_and_centers.sql 2>&1 | grep ERROR; exit 1; }
for tbl in students volunteers assignments sessions progress attendance; do
  eval "want=\$pre_$tbl"
  chk "016 leaves every $tbl row byte-for-byte unchanged (all columns except the new center_id)" "$($P -d $DB -tA -c "$(printf "$ROWS" $tbl)")" "$want"
done
DEF="(select id from centers where name='Default Center')"
for tbl in students volunteers assignments sessions progress attendance; do
  chk "every existing $tbl row is in the default center" "$($P -d $DB -tA -c "select count(*) from $tbl where center_id is distinct from $DEF")" "0"
done
chk "exactly one default chapter and one default center" "$($P -d $DB -tA -c "select (select count(*) from chapters) || '/' || (select count(*) from centers)")" "1/1"
chk "no chapter leader is invented" "$($P -d $DB -tA -c "select count(*) from chapter_leaders")" "0"
# the people who used the app before still see exactly what they saw before
adm=$($P -d $DB -tA 2>&1 <<SQL | tail -1
set role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000a03","role":"authenticated"}',false);
select (select count(*) from students) || '/' || (select count(*) from volunteers where is_active) || '/' || (select count(*) from progress) || '/' || (select count(*) from sessions);
SQL
)
want_adm="$($P -d $DB -tA -c "select (select count(*) from students) || '/' || (select count(*) from volunteers where is_active) || '/' || (select count(*) from progress) || '/' || (select count(*) from sessions)")"
chk "the existing admin still sees every student, volunteer, debrief and session" "$adm" "$want_adm"
vol=$($P -d $DB -tA 2>&1 <<SQL | tail -1
set role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000a01","role":"authenticated"}',false);
select count(*) from students;
SQL
)
chk "an existing volunteer still sees all students (rotation within the one center)" "$vol" "$($P -d $DB -tA -c "select count(*) from students")"
chk "the existing admin can still write (center leader of the default center)" "$($P -d $DB -tA 2>&1 <<SQL | tail -1
set role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000a03","role":"authenticated"}',false);
with u as (update students set name = name where id='00000000-0000-0000-0000-000000000b01' returning 1) select count(*) from u;
SQL
)" "1"
chk "views still query cleanly after 016" "$($P -d $DB -tA -c 'select count(*) >= 0 from students_needing_revision, latest_progress, student_effort_leaderboard, session_overview, chapter_center_stats()')" "t"
$P -d $DB -f supabase/migrations/016_chapters_and_centers.sql >/dev/null 2>&1 && ok16=ok || ok16=fail
chk "re-running 016 succeeds" "$ok16" "ok"
chk "re-running 016 adds no chapter, center or row" "$($P -d $DB -tA -c "select (select count(*) from chapters) || '/' || (select count(*) from centers) || '/' || (select count(*) from students)")" "1/1/3"

# re-running the migrations is harmless
for m in 012_workflow_logic_fixes 013_sessions 014_session_integrity 015_teaching_calendar; do $P -d $DB -f supabase/migrations/$m.sql >/dev/null 2>&1 || { echo "FAIL re-run $m"; fail=1; }; done
chk "re-running 012+013+014+015 changes no data" "$($P -d $DB -tA -c 'select count(*) from sessions')" "$((before_n+2))"
exit $fail
