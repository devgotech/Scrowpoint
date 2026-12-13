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
# CI goes further and runs three jobs on three machines (see
# .github/workflows/quality-gates.yml): half of the services tests each, and
# everything else. Together they cover every test exactly once.
#
#   RACE_PART=all        what to run (default): the services tests, then the
#                        other packages
#   RACE_PART=services   only the internal/services tests
#   RACE_PART=others     only the other packages
#   RACE_PART=check-split  run no tests: list the services tests and fail
#                        unless RACE_SPLIT_N parts of them (default 2) add up
#                        to the full list, with no test missing or twice
#   RACE_SPLIT=i/n       with services: only every n-th test, starting at
#                        index i (0 <= i < n). RACE_SPLIT=0/2 and 1/2 are the
#                        two halves. Applied before the tests are dealt out
#                        to the shards.
#   RACE_SHARDS=4        number of services processes (default: CPU count)
#   RACE_FLAG=           leave empty to run without -race (no C compiler)
set -uo pipefail
cd "$(dirname "$0")/.."

BIG=./internal/services
PART="${RACE_PART:-all}"
SPLIT="${RACE_SPLIT:-}"
SHARDS="${RACE_SHARDS:-$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}"
EXE="$(go env GOEXE)"

die() {
  echo "race-test: $*" >&2
  exit 1
}

is_number() { case "$1" in '' | *[!0-9]*) return 1 ;; *) return 0 ;; esac; }

case "$PART" in
  all | services | others | check-split) ;;
  *) die "RACE_PART must be all, services, others or check-split, not '$PART'" ;;
esac

# RACE_FLAG: -race unless set (an empty value means no race detector). The
# split check never runs a test, so it never needs -race.
if [ "$PART" = check-split ]; then
  RACE_FLAG=""
else
  RACE_FLAG="${RACE_FLAG--race}"
fi

split_i=0
split_n=1
if [ -n "$SPLIT" ]; then
  case "$SPLIT" in */*) ;; *) die "RACE_SPLIT must look like i/n (for example 0/2), not '$SPLIT'" ;; esac
  split_i="${SPLIT%%/*}"
  split_n="${SPLIT#*/}"
  is_number "$split_i" && is_number "$split_n" || die "RACE_SPLIT must look like i/n with whole numbers, not '$SPLIT'"
  [ "$split_n" -ge 1 ] || die "RACE_SPLIT '$SPLIT': n must be at least 1"
  [ "$split_i" -lt "$split_n" ] || die "RACE_SPLIT '$SPLIT': i must be less than n (0 <= i < n)"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Reads names on stdin, prints every n-th one starting at index i (from 0).
split_names() { awk -v n="$2" -v i="$1" '(NR - 1) % n == i'; }

# Builds the services test binary and writes its test names to $work/names.
# Top-level tests, examples and fuzz seeds (benchmarks only run with -bench).
list_services() {
  local started=$SECONDS
  if ! go test $RACE_FLAG -c -o "$work/services.test$EXE" "$BIG"; then
    die "could not build the $BIG tests"
  fi
  echo "race-test: built $BIG tests in $((SECONDS - started))s"
  "$work/services.test$EXE" -test.list '.*' | grep -E '^(Test|Example|Fuzz)' > "$work/names" || true
  total=$(wc -l < "$work/names")
  if [ "$total" -eq 0 ]; then
    die "found no tests in $BIG"
  fi
}

if [ "$PART" = check-split ]; then
  parts="${RACE_SPLIT_N:-2}"
  is_number "$parts" && [ "$parts" -ge 1 ] || die "RACE_SPLIT_N must be a whole number of at least 1, not '$parts'"
  list_services
  : > "$work/union"
  for ((p = 0; p < parts; p++)); do
    split_names "$p" "$parts" < "$work/names" > "$work/part.$p"
    cat "$work/part.$p" >> "$work/union"
    echo "race-test: part $p/$parts has $(wc -l < "$work/part.$p") tests"
  done
  # Same names, none dropped, none twice: sorted union equals sorted list.
  # Compared with sort -u as well, in case a name is listed twice.
  sort "$work/names" > "$work/names.sorted"
  sort "$work/union" > "$work/union.sorted"
  if ! diff "$work/names.sorted" "$work/union.sorted" > "$work/diff"; then
    echo "race-test: the $parts parts do not add up to the $BIG tests:" >&2
    cat "$work/diff" >&2
    exit 1
  fi
  if [ "$(sort -u "$work/union" | wc -l)" -ne "$(wc -l < "$work/union")" ]; then
    die "a test name appears in more than one part, or twice in the list"
  fi
  echo "race-test: ok, $total $BIG tests split into $parts parts, none missing, none twice"
  exit 0
fi

started=$SECONDS
failed=0
shards_took=0
total=0
ran=0

if [ "$PART" = all ] || [ "$PART" = services ]; then
  list_services
  if [ -n "$SPLIT" ]; then
    split_names "$split_i" "$split_n" < "$work/names" > "$work/names.part"
    mv "$work/names.part" "$work/names"
    ran=$(wc -l < "$work/names")
    echo "race-test: part $SPLIT of $BIG: $ran of $total tests"
    if [ "$ran" -eq 0 ]; then
      die "part $SPLIT of $BIG has no tests"
    fi
  else
    ran=$total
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
fi

if [ "$PART" = all ] || [ "$PART" = others ]; then
  # Then everything except the big package, the usual way (go test already
  # runs packages side by side). Running it alongside the shards was slower:
  # both want every CPU.
  others=$(go list ./... | grep -vx "$(go list "$BIG")")
  go test $RACE_FLAG -count=1 $others > "$work/out.others" 2>&1
  echo $? > "$work/rc.others"
fi

if [ "$PART" = all ] || [ "$PART" = services ]; then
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
fi
if [ "$PART" = all ] || [ "$PART" = others ]; then
  cat "$work/out.others"
  [ "$(cat "$work/rc.others" 2>/dev/null || echo 1)" -eq 0 ] || failed=1
fi

echo "race-test: part=$PART${SPLIT:+ split=$SPLIT}: $ran $BIG tests in $SHARDS shards; shards ${shards_took}s, $((SECONDS - started))s in all"
exit $failed
