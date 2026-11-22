#!/usr/bin/env bash
# Runs the teaching-calendar tests under several PROCESS timezones. The results must be identical:
# the app must never depend on the machine/browser timezone. Kiritimati (UTC+14) and Los Angeles
# are the extremes either side of IST.
set -u
cd "$(dirname "$0")/.."
rc=0
for tz in UTC Asia/Kolkata America/Los_Angeles Pacific/Kiritimati; do
  out=$(TZ=$tz npx tsx scripts/check-teaching-calendar.ts 2>&1); r=$?
  printf "TZ=%-20s exit=%s PASS=%s FAIL=%s\n" "$tz" "$r" "$(grep -c '^PASS' <<<"$out")" "$(grep -c '^FAIL' <<<"$out")"
  [ $r -ne 0 ] && { grep '^FAIL' <<<"$out"; rc=1; }
done
exit $rc
