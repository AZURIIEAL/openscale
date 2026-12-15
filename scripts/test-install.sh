#!/usr/bin/env bash
# Tests scripts/install.sh's .env writing (--env-only: nothing is started):
# every secret is filled with a long random value, a domain turns secure
# cookies on, a second run keeps every value, a value already set is never
# replaced, an existing Postgres volume keeps its old password, and the
# deploy compose files accept the result but refuse an .env without secrets.
#
# Usage: scripts/test-install.sh     (needs docker compose; starts nothing)
set -euo pipefail
cd "$(dirname "$0")/.."

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
val() { sed -n "s/^$2=//p" "$1" | tail -1; }
SECRETS="POSTGRES_PASSWORD MINIO_ROOT_PASSWORD MINIO_CONTROL_PLANE_SECRET MINIO_WORKER_SECRET MINIO_QUERY_ENGINE_SECRET GRAFANA_ADMIN_PASSWORD JUPYTER_TOKEN"
export PG_VOLUME=openscale-test-no-such-volume

echo "--- fresh .env for a domain"
scripts/install.sh --env-only --env-file "$TMP/a.env" --site data.example.com >/dev/null
seen=""
for k in $SECRETS; do
  v=$(val "$TMP/a.env" "$k")
  [ "${#v}" -ge 24 ] || fail "$k is '$v'"
  case " $seen " in *" $v "*) fail "$k repeats another secret" ;; esac
  seen="$seen $v"
done
[ "$(val "$TMP/a.env" MINIO_ROOT_USER)" = openscale-root ] || fail "MINIO_ROOT_USER"
[ "$(val "$TMP/a.env" OPENSCALE_SITE)" = data.example.com ] || fail "OPENSCALE_SITE"
[ "$(val "$TMP/a.env" OPENSCALE_PUBLIC_URL)" = https://data.example.com ] || fail "OPENSCALE_PUBLIC_URL from --site"
[ "$(val "$TMP/a.env" OPENSCALE_COOKIE_SECURE)" = true ] || fail "cookies not secure for a domain"
[ "$(val "$TMP/a.env" COMPOSE_FILE)" = docker-compose.yml:docker-compose.deploy.yml ] || fail "COMPOSE_FILE"

echo "--- second run keeps every value"
cp "$TMP/a.env" "$TMP/a.before"
scripts/install.sh --env-only --env-file "$TMP/a.env" >/dev/null
diff "$TMP/a.before" "$TMP/a.env" >/dev/null || fail "a second run changed .env"

echo "--- a value already set is kept"
printf 'JUPYTER_TOKEN=mine-mine-mine-mine-mine-mine\n' > "$TMP/b.env"
scripts/install.sh --env-only --env-file "$TMP/b.env" >/dev/null
[ "$(val "$TMP/b.env" JUPYTER_TOKEN)" = mine-mine-mine-mine-mine-mine ] || fail "JUPYTER_TOKEN replaced"
[ "$(val "$TMP/b.env" OPENSCALE_SITE)" = :80 ] || fail "default site"
[ "$(val "$TMP/b.env" OPENSCALE_COOKIE_SECURE)" = false ] || fail "cookies secure without HTTPS"

echo "--- an existing Postgres volume keeps the old password"
PG_VOLUME=probe-$$ ; docker volume create "$PG_VOLUME" >/dev/null
PG_VOLUME=$PG_VOLUME scripts/install.sh --env-only --env-file "$TMP/c.env" >/dev/null 2>&1 \
  || { docker volume rm "$PG_VOLUME" >/dev/null; fail "install failed with an existing volume"; }
docker volume rm "$PG_VOLUME" >/dev/null
[ "$(val "$TMP/c.env" POSTGRES_PASSWORD)" = openscale ] || fail "existing volume got a new password"

echo "--- compose accepts it, and refuses no secrets"
docker compose --env-file "$TMP/a.env" -f docker-compose.yml -f docker-compose.deploy.yml config -q \
  || fail "compose rejects the generated .env"
: > "$TMP/empty.env"
if docker compose --env-file "$TMP/empty.env" -f docker-compose.yml -f docker-compose.deploy.yml config -q 2>/dev/null; then
  fail "deploy compose accepts an .env without secrets"
fi
echo PASS
