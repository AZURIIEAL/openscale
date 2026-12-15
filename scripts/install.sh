#!/usr/bin/env bash
# Installs OpenScale on this machine (a Linux server or VM with Docker):
# writes .env with fresh random secrets, then builds and starts the
# deployed stack (docker-compose.yml + docker-compose.deploy.yml) and waits
# for it to answer.
#
# Safe to run again (to upgrade after `git pull`, say): a value already in
# .env is never replaced, so passwords stay what the databases expect.
#
# Usage: scripts/install.sh [--site <domain or :80>] [--env-only] [--env-file <path>]
#   --site      a domain (e.g. data.example.com) gets automatic HTTPS: point
#               its DNS here and open ports 80 and 443 first. ":80" serves
#               plain HTTP (behind a TLS proxy or tunnel). Asked if not given.
#   --env-only  write .env and stop; start nothing.
#   --env-file  write somewhere other than ./.env (tests use this).
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=.env
SITE=""
ENV_ONLY=false
while [ $# -gt 0 ]; do
  case "$1" in
    --site) SITE="${2:?--site needs a value}"; shift 2 ;;
    --env-only) ENV_ONLY=true; shift ;;
    --env-file) ENV_FILE="${2:?--env-file needs a path}"; shift 2 ;;
    -h | --help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
done
# The Postgres volume compose uses; a test points this elsewhere.
PG_VOLUME="${PG_VOLUME:-openscale_postgres-data}"

need() { command -v "$1" >/dev/null 2>&1 || { echo "OpenScale needs $1: $2" >&2; exit 1; }; }
need docker "https://docs.docker.com/engine/install/"
docker compose version >/dev/null 2>&1 || { echo "OpenScale needs Docker Compose v2 (docker compose)." >&2; exit 1; }

random() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# current KEY: its value in the env file, empty if unset.
current() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 || true; }

# set KEY VALUE: write it, replacing an existing line.
set_value() {
  local tmp
  tmp=$(mktemp)
  if [ -f "$ENV_FILE" ]; then grep -v "^$1=" "$ENV_FILE" > "$tmp" || true; fi
  printf '%s=%s\n' "$1" "$2" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

# default KEY VALUE: write it only if the key has no value yet.
default() { [ -n "$(current "$1")" ] || set_value "$1" "$2"; }

if [ ! -f "$ENV_FILE" ] && [ "$ENV_FILE" = .env ]; then
  cp .env.example .env
fi
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"

if [ -z "$SITE" ] && [ -z "$(current OPENSCALE_SITE)" ] && [ "$ENV_ONLY" = false ] && [ -t 0 ]; then
  read -r -p "Domain for this install (blank for plain HTTP on port 80): " SITE
fi
if [ -n "$SITE" ]; then
  set_value OPENSCALE_SITE "$SITE"
  case "$SITE" in
    :*) set_value OPENSCALE_COOKIE_SECURE false ;;
    *) set_value OPENSCALE_COOKIE_SECURE true; set_value OPENSCALE_PUBLIC_URL "https://$SITE" ;;
  esac
fi
default OPENSCALE_SITE :80
default OPENSCALE_COOKIE_SECURE false

# Postgres reads its password only when the database is first created: an
# install that already has one keeps the password it was made with.
if [ -z "$(current POSTGRES_PASSWORD)" ] && docker volume inspect "$PG_VOLUME" >/dev/null 2>&1; then
  echo "Postgres data already exists ($PG_VOLUME): keeping its password. Change it in Postgres first, then in $ENV_FILE." >&2
  set_value POSTGRES_PASSWORD openscale
fi
default POSTGRES_PASSWORD "$(random)"
default MINIO_ROOT_USER openscale-root
for key in MINIO_ROOT_PASSWORD MINIO_CONTROL_PLANE_SECRET MINIO_WORKER_SECRET \
           MINIO_QUERY_ENGINE_SECRET GRAFANA_ADMIN_PASSWORD JUPYTER_TOKEN; do
  default "$key" "$(random)"
done
# Plain `docker compose ...` (and scripts/backup.sh) then use the deploy files.
default COMPOSE_FILE docker-compose.yml:docker-compose.deploy.yml
default COMPOSE_PATH_SEPARATOR :

echo "Settings written to $ENV_FILE (keep it private; back it up with the data)."
[ "$ENV_ONLY" = true ] && exit 0

echo "Building and starting OpenScale (the first build takes a while)..."
docker compose --env-file "$ENV_FILE" up -d --build

printf "Waiting for the control-plane"
for _ in $(seq 1 90); do
  if curl -fsS http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
    echo " up."
    site=$(current OPENSCALE_SITE)
    case "$site" in :*) url="http://<this machine's address>" ;; *) url="https://$site" ;; esac
    cat <<EOF

OpenScale is running. Next:
  1. Open $url and create the first account: it administers this install.
     Do it now, before anyone else can.
  2. Back up regularly: scripts/backup.sh, then copy backups/ off the machine.
EOF
    exit 0
  fi
  printf "."; sleep 2
done
echo
echo "The control-plane did not answer in 3 minutes. See: docker compose logs control-plane" >&2
exit 1
