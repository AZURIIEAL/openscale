#!/usr/bin/env bash
# Round-trip test for scripts/backup.sh and scripts/restore.sh against a
# running stack: it plants a marker row in Postgres, a marker object in the
# lake and a marker file in the MLflow store, backs up, changes all three,
# restores, and checks the markers came back. Restore briefly stops the
# services, so run it on a dev stack, not a live install.
#
# Usage: scripts/test-backup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1  # Git Bash: keep /backups/... container paths as they are

PGUSER="${POSTGRES_USER:-openscale}"
NAME="selftest-$(date -u +%Y%m%dT%H%M%SZ)"
LAKE_OBJ="openscale-lake/_backup_selftest/marker.txt"
ML_FILE="worker/ml/mlflow/_backup_selftest.txt"

psql() { docker compose exec -T postgres psql -U "$PGUSER" -d openscale -Atq "$@"; }
mc() { docker compose --progress quiet --profile tools run --rm -T lake-tools "$@"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

cleanup() {
  psql -c "drop table if exists public.backup_selftest" >/dev/null 2>&1 || true
  mc rm --quiet "lake/$LAKE_OBJ" >/dev/null 2>&1 || true
  rm -f "$ML_FILE"
  rm -rf "backups/$NAME"
}
trap cleanup EXIT

echo "--- plant markers"
psql -c "create table public.backup_selftest (v text); insert into public.backup_selftest values ('before')"
echo before | mc pipe "lake/$LAKE_OBJ" >/dev/null
echo before > "$ML_FILE"

echo "--- backup"
scripts/backup.sh "$NAME"
[ -f "backups/$NAME/manifest.txt" ] || fail "no manifest"

echo "--- change markers"
psql -c "update public.backup_selftest set v = 'after'"
echo after | mc pipe "lake/$LAKE_OBJ" >/dev/null
echo after > "$ML_FILE"
mc pipe "lake/openscale-lake/_backup_selftest/extra.txt" </dev/null >/dev/null

echo "--- restore"
scripts/restore.sh "$NAME" --yes

echo "--- check"
got=$(psql -c "select v from public.backup_selftest")
[ "$got" = before ] || fail "postgres marker is '$got'"
got=$(mc cat "lake/$LAKE_OBJ" | tr -d '\r\n')
[ "$got" = before ] || fail "lake marker is '$got'"
if mc stat "lake/openscale-lake/_backup_selftest/extra.txt" >/dev/null 2>&1; then
  fail "an object written after the backup survived the restore"
fi
got=$(tr -d '\r\n' < "$ML_FILE")
[ "$got" = before ] || fail "MLflow marker is '$got'"
curl -fsS http://localhost:8080/healthz >/dev/null 2>&1 || {
  for _ in $(seq 1 30); do curl -fsS http://localhost:8080/healthz >/dev/null 2>&1 && break; sleep 2; done
  curl -fsS http://localhost:8080/healthz >/dev/null || fail "control-plane did not come back"
}
echo "PASS"
