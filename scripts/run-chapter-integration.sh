#!/usr/bin/env bash
# Chapter/center integration check: the REAL repository code, over HTTP, against the REAL schema and RLS.
# Needs a local Postgres (same as run-db-tests.sh) and a PostgREST binary (https://github.com/PostgREST/postgrest/releases):
#     POSTGREST_BIN=/path/to/postgrest bash scripts/run-chapter-integration.sh
# Not part of `npm test` because of the extra binary; run it before releasing a change to chapters/centers.
set -u
cd "$(dirname "$0")/.."
PGHOST_DIR="${PGHOST_DIR:-/var/run/postgresql}"
P="psql -v ON_ERROR_STOP=1 -q -X -U ${PGUSER:-postgres} -h $PGHOST_DIR"
BIN="${POSTGREST_BIN:-$(command -v postgrest || true)}"
[ -x "$BIN" ] || { echo "skipped: set POSTGREST_BIN to a PostgREST binary"; exit 0; }
DB=edutrack_api
SECRET=test-secret-test-secret-test-secret-123
$P -d postgres -c "drop database if exists $DB" -c "create database $DB" || exit 1
$P -d $DB -f supabase/tests/harness/supabase_stub.sql >/dev/null || exit 1
$P -d $DB -f supabase/schema.sql >/dev/null 2>&1 || { echo "schema failed"; exit 1; }
$P -d $DB <<SQL || exit 1
do \$\$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator noinherit login; end if; end \$\$;
grant anon, authenticated, service_role to authenticator;
set role service_role;
insert into auth.users (id, email) select ('00000000-0000-0000-0000-0000000000' || lpad(n::text,2,'0'))::uuid, 'u'||n||'@example.com' from generate_series(1,5) n;
update volunteers set name='Chapter Leader', role='admin' where id='00000000-0000-0000-0000-000000000001';
update volunteers set name='A Leader', role='admin' where id='00000000-0000-0000-0000-000000000002';
update volunteers set name='A Volunteer' where id='00000000-0000-0000-0000-000000000003';
update volunteers set name='B Leader', role='admin' where id='00000000-0000-0000-0000-000000000004';
update volunteers set name='B Volunteer' where id='00000000-0000-0000-0000-000000000005';
select assign_chapter_leader((select chapter_id from centers limit 1), '00000000-0000-0000-0000-000000000001');
insert into centers (chapter_id, name) select chapter_id, 'Center B' from centers where name='Default Center';
update volunteers set center_id=(select id from centers where name='Center B') where id in ('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000005');
insert into students (name, grade, center_id) values ('SA1', 4, (select id from centers where name='Default Center')), ('SB1', 4, (select id from centers where name='Center B'));
SQL
cat > /tmp/pgrst.conf <<CONF
db-uri = "postgresql://authenticator@/$DB?host=$PGHOST_DIR"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$SECRET"
server-port = 3111
CONF
"$BIN" /tmp/pgrst.conf >/tmp/pgrst.log 2>&1 &
PID=$!
for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:3111/ && break; sleep 0.5; done
PGRST_JWT_SECRET=$SECRET npx tsx scripts/check-chapter-api-integration.ts
rc=$?
kill $PID 2>/dev/null
exit $rc
