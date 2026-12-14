#!/usr/bin/env bash
# Backs up an OpenScale install into backups/<name>/:
#   postgres/<db>.dump   every database (pg_dump custom format)
#   lake/<bucket>/       every MinIO bucket (the data lake)
#   mlflow.tar.gz        MLflow's tracking db and model artifacts
#   notebooks.tar.gz     the Jupyter notebooks
#   manifest.txt         when, which commit, which schema migration
#
# Run from anywhere while the stack is up. It does not stop anything: a
# job writing to the lake during the backup may be caught half-written, so
# prefer a quiet moment (or stop the worker first). Deployed installs set
# COMPOSE_FILE=docker-compose.yml:docker-compose.deploy.yml (or put it in .env).
# Copy the folder off the machine afterwards: a backup on the same disk is
# not a backup.
#
# Usage: scripts/backup.sh [name]     (default: the UTC time, e.g. 20261215T020000Z)
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1  # Git Bash: keep /backups/... container paths as they are

NAME="${1:-$(date -u +%Y%m%dT%H%M%SZ)}"
case "$NAME" in */* | .* | "") echo "bad backup name: $NAME" >&2; exit 2 ;; esac
PGUSER="${POSTGRES_USER:-openscale}"
OUT="backups/$NAME"
if [ -e "$OUT" ]; then echo "$OUT already exists" >&2; exit 1; fi
mkdir -p "$OUT/postgres" "$OUT/lake"

pg() { docker compose exec -T postgres "$@"; }
mc() { docker compose --progress quiet --profile tools run --rm -T lake-tools "$@"; }

echo "Postgres..."
for db in $(pg psql -U "$PGUSER" -d postgres -Atc \
    "select datname from pg_database where not datistemplate and datname <> 'postgres' order by 1" | tr -d '\r'); do
  pg pg_dump -U "$PGUSER" -Fc "$db" > "$OUT/postgres/$db.dump"
  echo "  $db ($(wc -c < "$OUT/postgres/$db.dump") bytes)"
done

echo "Lake..."
for bucket in $(mc ls --json lake | sed -n 's/.*"key":"\([^"/]*\)\/\{0,1\}".*/\1/p' | tr -d '\r'); do
  mc mirror --quiet --overwrite "lake/$bucket" "/backups/$NAME/lake/$bucket" >/dev/null
  echo "  $bucket"
done

echo "MLflow and notebooks..."
[ -d worker/ml/mlflow ] && tar -czf "$OUT/mlflow.tar.gz" -C worker/ml mlflow
[ -d notebooks ] && tar -czf "$OUT/notebooks.tar.gz" notebooks

migration=$(pg psql -U "$PGUSER" -d openscale -Atc \
  "select max(version) from control_plane.schema_migrations" 2>/dev/null | tr -d '\r' || true)
{
  echo "created=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "commit=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  echo "migration=${migration:-unknown}"
} > "$OUT/manifest.txt"

echo "Backup written to $OUT"
