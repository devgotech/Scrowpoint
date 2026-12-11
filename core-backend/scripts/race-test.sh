#!/usr/bin/env bash
# Runs every Go test with the race detector, faster.
#
# internal/services is one big package: its ~350 tests run one after
# another in a single process, and under -race that alone took ~7 minutes
# in CI. Here its tests are split across SHARDS separate processes, one per
# CPU. Separate processes share no memory, so a test that sets an env var
# or swaps a package setting (an API URL, an HTTP client) can't disturb a
# test in another shard. The other packages then run as usual.
#
#   RACE_SHARDS=4   number of services processes (default: CPU count)
#   RACE_FLAG=      leave empty to run without -race (no C compiler)
set -uo pipefail
cd "$(dirname "$0")/.."

BIG=./internal/services
RACE_FLAG="${RACE_FLAG--race}"
SHARDS="${RACE_SHARDS:-$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}"
EXE="$(go env GOEXE)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

started=$SECONDS
# One build of the services test binary, shared by every shard.
if ! go test $RACE_FLAG -c -o "$work/services.test$EXE" "$BIG"; then
  echo "race-test: could not build the $BIG tests" >&2
  exit 1
fi
echo "race-test: built $BIG tests in $((SECONDS - started))s"

# Top-level tests, examples and fuzz seeds (benchmarks only run with -bench).
"$work/services.test$EXE" -test.list '.*' | grep -E '^(Test|Example|Fuzz)' > "$work/names"
total=$(wc -l < "$work/names")
if [ "$total" -eq 0 ]; then
  echo "race-test: found no tests in $BIG" >&2
  exit 1
fi

# Deal the names round-robin: the tests take similar times, so the shards
# come out even. Every name lands in exactly one shard.
for ((i = 0; i < SHARDS; i++)); do
  awk -v n="$SHARDS" -v i="$i" 'NR % n == i' "$work/names" | paste -sd'|' - > "$work/shard.$i"
done

run_started=$SECONDS
for ((i = 0; i < SHARDS; i++)); do
  [ -s "$work/shard.$i" ] || continue
  # Run from the package folder, as go test does, so testdata paths work.
  (
    cd "$BIG" &&
      "$work/services.test$EXE" -test.run "^($(cat "$work/shard.$i"))\$" \
        -test.count=1 -test.timeout=10m > "$work/out.$i" 2>&1
    echo $? > "$work/rc.$i"
  ) &
done

wait
shards_took=$((SECONDS - run_started))

# Then everything except the big package, the usual way (go test already
# runs packages side by side). Running it alongside the shards was slower:
# both want every CPU.
others=$(go list ./... | grep -vx "$(go list "$BIG")")
go test $RACE_FLAG -count=1 $others > "$work/out.others" 2>&1
echo $? > "$work/rc.others"

failed=0
for ((i = 0; i < SHARDS; i++)); do
  [ -s "$work/shard.$i" ] || continue
  n=$(tr '|' '\n' < "$work/shard.$i" | wc -l)
  rc=$(cat "$work/rc.$i" 2>/dev/null || echo 1)
  if [ "$rc" -ne 0 ]; then
    failed=1
    echo "--- FAIL: $BIG shard $((i + 1))/$SHARDS ($n tests)"
    cat "$work/out.$i"
  else
    echo "ok   $BIG shard $((i + 1))/$SHARDS ($n tests)"
  fi
done
cat "$work/out.others"
[ "$(cat "$work/rc.others" 2>/dev/null || echo 1)" -eq 0 ] || failed=1

echo "race-test: $total $BIG tests in $SHARDS shards; shards ${shards_took}s, $((SECONDS - started))s in all"
exit $failed
