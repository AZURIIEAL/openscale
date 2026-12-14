#!/usr/bin/env bash
# Checks the scoped MinIO users on a running stack (minio/init.sh makes
# them): the query engine can read the lake but not write it, the worker
# and control-plane can write it, none of the three can reach MinIO's admin
# API or another bucket, and no service but MinIO itself holds the root
# credentials.
#
# Usage: scripts/test-lake-users.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1

fail() { echo "FAIL: $*" >&2; exit 1; }
envof() { docker compose exec -T "$1" printenv "$2" | tr -d '\r'; }
# mc as the given service's own MinIO user.
as() {
  local svc=$1; shift
  local key secret
  key=$(envof "$svc" MINIO_ACCESS_KEY); secret=$(envof "$svc" MINIO_SECRET_KEY)
  docker compose --progress quiet --profile tools run --rm -T \
    -e "MC_HOST_me=http://$key:$secret@minio:9000" lake-tools "$@"
}
root() { docker compose --progress quiet --profile tools run --rm -T lake-tools "$@"; }

ROOT_USER=$(envof minio MINIO_ROOT_USER)
OBJ="openscale-lake/_lake_users_selftest/probe.txt"
cleanup() {
  root rm --quiet --recursive --force lake/openscale-lake/_lake_users_selftest >/dev/null 2>&1 || true
  root rb --force lake/lake-users-selftest >/dev/null 2>&1 || true
}
trap cleanup EXIT

for svc in control-plane worker query-engine; do
  [ "$(envof "$svc" MINIO_ACCESS_KEY)" != "$ROOT_USER" ] || fail "$svc uses the MinIO root user"
done

echo probe | root pipe "lake/$OBJ" >/dev/null
root mb lake/lake-users-selftest >/dev/null

got=$(as query-engine cat "me/$OBJ" | tr -d '\r\n') || fail "query-engine cannot read the lake"
[ "$got" = probe ] || fail "query-engine read '$got'"
if echo x | as query-engine pipe "me/openscale-lake/_lake_users_selftest/qe.txt" >/dev/null 2>&1; then
  fail "query-engine can write the lake"
fi

for svc in worker control-plane; do
  echo x | as "$svc" pipe "me/openscale-lake/_lake_users_selftest/$svc.txt" >/dev/null \
    || fail "$svc cannot write the lake"
  as "$svc" rm "me/openscale-lake/_lake_users_selftest/$svc.txt" >/dev/null || fail "$svc cannot delete"
done

for svc in control-plane worker query-engine; do
  if as "$svc" ls me/lake-users-selftest >/dev/null 2>&1; then fail "$svc can list another bucket"; fi
  if as "$svc" admin user list me >/dev/null 2>&1; then fail "$svc can use the admin API"; fi
done

echo PASS
