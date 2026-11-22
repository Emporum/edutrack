#!/usr/bin/env bash
# Guard: calendar dates must come from the teaching calendar (lib/utils/teachingCalendar.ts in the
# app, teaching_today()/teaching_date_of() in SQL) — never UTC slicing, `current_date`, or the
# browser/server local zone. Fails if a banned pattern appears outside the one file allowed to do
# pure date-string arithmetic.
set -u
cd "$(dirname "$0")/.."
rc=0
app=$(grep -rnE "toISOString\(\)\.slice\(0, ?10\)|toISOString\(\)\.split\(\"T\"\)|getTimezoneOffset|startOfWeek\(new Date|previousSaturday|isSaturday\(" app lib components --include=*.ts --include=*.tsx | grep -v "^lib/utils/teachingCalendar.ts")
[ -n "$app" ] && { echo "Raw date derivation in app code (use lib/utils/teachingCalendar.ts):"; echo "$app"; rc=1; }
# SQL: migrations from 015 on, and tests, must not call current_date (comment lines are ignored)
sql=$(for f in supabase/migrations/01[5-9]_*.sql supabase/migrations/0[2-9][0-9]_*.sql supabase/tests/*.sql scripts/*.sh; do [ -f "$f" ] && grep -HnE "current_date" "$f" | grep -vE ":[0-9]+:\s*(--|#)" | grep -v "scripts/check-no-raw-dates.sh"; done)
[ -n "$sql" ] && { echo "current_date used (use teaching_today()):"; echo "$sql"; rc=1; }
[ $rc -eq 0 ] && echo "ok: no raw calendar-date derivations (app, migrations 015+, tests)"
exit $rc
