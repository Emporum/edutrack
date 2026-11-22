#!/usr/bin/env bash
# Concurrency tests for sessions/debriefs: several REAL database connections race on the same
# student/volunteer/date. Each "actor" runs in its own psql process and transaction; one
# actor holds its transaction open (pg_sleep) so the others genuinely overlap with it.
# Needs the same local Postgres as run-db-tests.sh. Exits non-zero on any failure.
set -uo pipefail
cd "$(dirname "$0")/.."
P="psql -v ON_ERROR_STOP=1 -q -X -U postgres -h /var/run/postgresql"
DB=edutrack_conc
OUT=$(mktemp -d)
$P -d postgres -c "drop database if exists $DB" -c "create database $DB" 2>/dev/null || exit 1
$P -d $DB -f supabase/tests/harness/supabase_stub.sql || exit 1
$P -d $DB -f "${SCHEMA:-supabase/schema.sql}" >/dev/null 2>&1 || { echo "schema.sql failed to load"; exit 1; }

DAY=$($P -d $DB -tA -c "select teaching_today() - 1")   # fixed once: a rollover mid-run cannot split the racers across two days
V1=00000000-0000-0000-0000-0000000c0001
V2=00000000-0000-0000-0000-0000000c0002
$P -d $DB <<SQL
set role service_role; select set_config('request.jwt.claims','{"role":"service_role"}',false);
reset role; select set_config('request.jwt.claims','',false);
insert into auth.users (id,email) values ('$V1','c1@example.com'),('$V2','c2@example.com');
insert into volunteers (id,name,email,role,is_active) values
  ('$V1','Racer One','c1@example.com','volunteer',true),('$V2','Racer Two','c2@example.com','volunteer',true)
on conflict (id) do update set is_active = true;
insert into students (id,name,grade,is_active)
select ('00000000-0000-0000-0000-0000000d00' || lpad(g::text,2,'0'))::uuid, 'Student '||g, 4, true from generate_series(1,6) g;
SQL
stu(){ printf '00000000-0000-0000-0000-0000000d00%02d' "$1"; }

# actor NAME VOLUNTEER HOLD_SECONDS START_DELAY "SQL"
actor(){
  ( sleep "$4"
    s=$(date +%s%N)
    $P -d $DB > "$OUT/$1.out" 2>&1 <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$2","role":"authenticated"}', true);
$5
select pg_sleep($3);
commit;
SQL
    echo $? > "$OUT/$1.rc"; echo $(( ($(date +%s%N) - s) / 1000000 )) > "$OUT/$1.ms" ) &
}
fail=0; pass=0
chk(){ if [ "$2" = "$3" ]; then echo "ok    $1"; pass=$((pass+1)); else echo "FAIL  $1 (got '$2', want '$3')"; fail=1; fi; }
has(){ if grep -q "$2" "$OUT/$1.out"; then echo 1; else echo 0; fi; }
q(){ $P -d $DB -tA -c "$1"; }
debrief(){ echo "insert into progress (student_id, volunteer_id, math_topic, math_status, effort_score, session_date) values ('$1','$2','Fractions','independent',7,'$DAY'::date);"; }

# ---- CC1: two debrief submissions race for the same student/volunteer/date ----------------
S=$(stu 1); actor cc1a $V1 2 0 "$(debrief $S $V1)"; actor cc1b $V1 0 0.7 "$(debrief $S $V1)"; wait
chk "CC1 first debrief commits"                           "$(cat $OUT/cc1a.rc)" 0
chk "CC1 second debrief is refused (not silently doubled)" "$([ "$(cat $OUT/cc1b.rc)" != 0 ] && echo refused)" refused
chk "CC1 it waited for the first transaction (blocked >1s)" "$([ "$(cat $OUT/cc1b.ms)" -gt 1000 ] && echo waited)" waited
chk "CC1 the refusal is the readable 'already filed' message" "$(has cc1b 'already been filed')" 1
chk "CC1 no raw constraint/duplicate-key error leaked"     "$(has cc1b 'duplicate key\|uq_')" 0
chk "CC1 exactly one session exists"                       "$(q "select count(*) from sessions where student_id='$S'")" 1
chk "CC1 exactly one live debrief exists"                  "$(q "select count(*) from progress where student_id='$S' and verification_status<>'rejected'")" 1
chk "CC1 the session is completed"                         "$(q "select status from sessions where student_id='$S'")" completed

# ---- CC2: two explicit 'begin session' requests race (double click) -----------------------
S=$(stu 2); begin_s(){ echo "insert into sessions (student_id, volunteer_id, session_date) values ('$1','$2','$DAY'::date);"; }
actor cc2a $V1 2 0 "$(begin_s $S $V1)"; actor cc2b $V1 0 0.7 "$(begin_s $S $V1)"; wait
chk "CC2 first begin commits"                              "$(cat $OUT/cc2a.rc)" 0
chk "CC2 second begin is stopped by the unique index (app re-reads; see check-session-repository.ts)" "$(has cc2b 'uq_sessions_open')" 1
chk "CC2 exactly one session exists"                       "$(q "select count(*) from sessions where student_id='$S'")" 1
chk "CC2 it is open (in_progress)"                         "$(q "select status from sessions where student_id='$S'")" in_progress

# ---- CC3: two debriefs race for the SAME explicit session --------------------------------
S=$(stu 3); $P -d $DB -c "set role service_role; select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false); insert into sessions (id,student_id,volunteer_id,session_date) values ('00000000-0000-0000-0000-0000000e0003','$S','$V1','$DAY'::date);" >/dev/null 2>&1
sd(){ echo "insert into progress (student_id, volunteer_id, session_id, math_topic, math_status, effort_score) values ('$S','$V1','00000000-0000-0000-0000-0000000e0003','Fractions','independent',7);"; }
actor cc3a $V1 2 0 "$(sd)"; actor cc3b $V1 0 0.7 "$(sd)"; wait
chk "CC3 first debrief commits"                            "$(cat $OUT/cc3a.rc)" 0
chk "CC3 second debrief for the same session is refused"   "$([ "$(cat $OUT/cc3b.rc)" != 0 ] && echo refused)" refused
chk "CC3 it waited on the session row lock (blocked >1s)"  "$([ "$(cat $OUT/cc3b.ms)" -gt 1000 ] && echo waited)" waited
chk "CC3 readable 'already has a debrief' message"         "$(has cc3b 'already has a debrief')" 1
chk "CC3 no raw constraint error leaked"                   "$(has cc3b 'duplicate key\|uq_')" 0
chk "CC3 exactly one live debrief on the session"          "$(q "select count(*) from progress where session_id='00000000-0000-0000-0000-0000000e0003' and verification_status<>'rejected'")" 1

# ---- CC4: a 'begin' and a debrief-without-session race: the debrief must ATTACH --------
S=$(stu 4)
actor cc4a $V1 2 0 "$(begin_s $S $V1)"; actor cc4b $V1 0 0.7 "$(debrief $S $V1)"; wait
chk "CC4 the begin commits"                                "$(cat $OUT/cc4a.rc)" 0
chk "CC4 the racing debrief also succeeds (attaches to the existing session)" "$(cat $OUT/cc4b.rc)" 0
chk "CC4 it waited for the begin (blocked >1s)"            "$([ "$(cat $OUT/cc4b.ms)" -gt 1000 ] && echo waited)" waited
chk "CC4 still exactly one session"                        "$(q "select count(*) from sessions where student_id='$S'")" 1
chk "CC4 the debrief is linked to that session and completes it" "$(q "select count(*) from sessions s join progress p on p.session_id=s.id where s.student_id='$S' and s.status='completed'")" 1

# ---- CC5: 8 simultaneous debrief submissions for one student/volunteer/date ---------------
S=$(stu 5)
for i in 1 2 3 4 5 6 7 8; do actor cc5_$i $V1 0.5 0 "$(debrief $S $V1)"; done; wait
ok=0; refused=0; leaked=0
for i in 1 2 3 4 5 6 7 8; do
  if [ "$(cat $OUT/cc5_$i.rc)" = 0 ]; then ok=$((ok+1)); else refused=$((refused+1)); [ "$(has cc5_$i 'already been filed')" = 1 ] || leaked=$((leaked+1)); fi
done
chk "CC5 exactly one of 8 simultaneous debriefs succeeded" "$ok" 1
chk "CC5 the other 7 were refused"                         "$refused" 7
chk "CC5 every refusal was the readable 'already filed' message" "$leaked" 0
chk "CC5 exactly one session"                              "$(q "select count(*) from sessions where student_id='$S'")" 1
chk "CC5 exactly one live debrief"                         "$(q "select count(*) from progress where student_id='$S' and verification_status<>'rejected'")" 1

# ---- CC6: two DIFFERENT volunteers on the same student/date do not interfere --------------
S=$(stu 6)
actor cc6a $V1 1 0 "$(debrief $S $V1)"; actor cc6b $V2 0 0.3 "$(debrief $S $V2)"; wait
chk "CC6 two different volunteers both succeed (rotation is not serialised)" "$(cat $OUT/cc6a.rc)$(cat $OUT/cc6b.rc)" 00
chk "CC6 each volunteer has their own session"             "$(q "select count(distinct volunteer_id) from sessions where student_id='$S'")" 2

echo "CONCURRENCY checks passed: $pass"
rm -rf "$OUT"
exit $fail
