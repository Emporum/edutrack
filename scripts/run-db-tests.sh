#!/usr/bin/env bash
# Runs schema.sql and every supabase/tests/*.sql against a throwaway local Postgres with
# a minimal Supabase stub (supabase/tests/harness/supabase_stub.sql). Each test file stops
# at its first failure. Prints a PASSED count per file and exits non-zero on any failure.
# Requires a running local Postgres reachable as user `postgres` on /var/run/postgresql.
set -uo pipefail
cd "$(dirname "$0")/.."
PSQL="psql -v ON_ERROR_STOP=1 -q -X -U postgres -h /var/run/postgresql"
DB=edutrack_test
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB" || exit 1
$PSQL -d $DB -f supabase/tests/harness/supabase_stub.sql || exit 1
$PSQL -d $DB -f supabase/schema.sql >/dev/null || { echo "schema.sql failed to load"; exit 1; }
fail=0; total=0
for t in supabase/tests/*.sql; do
  out=$($PSQL -d $DB -f "$t" 2>&1); rc=$?
  n=$(grep -c "PASSED" <<<"$out"); total=$((total+n))
  if [ $rc -ne 0 ] || grep -q "FAILED" <<<"$out"; then
    echo "FAIL  $t  ($n passed before failure)"; grep -E "FAILED|ERROR" <<<"$out" | head -5; fail=1
  else
    echo "ok    $t  ($n checks passed)"
  fi
done
echo "TOTAL checks passed: $total"
echo "=== concurrency (real parallel connections)"
conc=$(scripts/run-concurrency-tests.sh 2>&1 | grep -E "^(ok|FAIL|CONCURRENCY)")
grep -E "^FAIL" <<<"$conc" && fail=1
grep -E "^CONCURRENCY" <<<"$conc" || fail=1
exit $fail
