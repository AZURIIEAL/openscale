#!/usr/bin/env bash
# Restores a backup made by scripts/backup.sh, replacing what the install
# holds now: every database in the backup is dropped and recreated, each
# lake bucket is made to match the backup (objects written since are
# deleted), and MLflow's store is replaced. Notebooks in the backup are
# written back; notebooks added since are kept.
#
# The services that write (control-plane, worker, query engine, MLflow,
# Jupyter) are stopped for the restore and started again after. Queued or
# running jobs are lost; start them again once it is back.
#
# Usage: scripts/restore.sh <name> [--yes]
#   <name>  a folder under backups/
#   --yes   do not ask before replacing the data
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1  # Git Bash: keep /backups/... container paths as they are

NAME="${1:-}"
[ -n "$NAME" ] || { echo "usage: scripts/restore.sh <name> [--yes]" >&2; exit 2; }
case "$NAME" in */* | .*) echo "bad backup name: $NAME" >&2; exit 2 ;; esac
IN="backups/$NAME"
[ -f "$IN/manifest.txt" ] || { echo "$IN is not a backup (no manifest.txt)" >&2; exit 1; }
PGUSER="${POSTGRES_USER:-openscale}"
WRITERS="control-plane worker query-engine mlflow jupyter"

cat "$IN/manifest.txt"
if [ "${2:-}" != "--yes" ]; then
  read -r -p "Replace this install's data with backup $NAME? Type yes: " answer
  [ "$answer" = yes ] || { echo "Nothing changed."; exit 1; }
fi

pg() { docker compose exec -T postgres "$@"; }
mc() { docker compose --progress quiet --profile tools run --rm -T lake-tools "$@"; }

echo "Stopping $WRITERS..."
docker compose --progress quiet stop $WRITERS >/dev/null
trap 'echo "Starting services..."; docker compose --progress quiet up -d >/dev/null' EXIT

echo "Postgres..."
for dump in "$IN"/postgres/*.dump; do
  [ -e "$dump" ] || continue
  db=$(basename "$dump" .dump)
  pg psql -U "$PGUSER" -d postgres -q -v ON_ERROR_STOP=1 \
    -c "drop database if exists \"$db\" with (force)" -c "create database \"$db\""
  pg pg_restore -U "$PGUSER" -d "$db" --exit-on-error < "$dump"
  echo "  $db"
done

echo "Lake..."
for dir in "$IN"/lake/*/; do
  [ -d "$dir" ] || continue
  bucket=$(basename "$dir")
  mc mb --ignore-existing "lake/$bucket" >/dev/null
  mc mirror --quiet --overwrite --remove "/backups/$NAME/lake/$bucket" "lake/$bucket" >/dev/null
  echo "  $bucket"
done

if [ -f "$IN/mlflow.tar.gz" ]; then
  echo "MLflow..."
  rm -rf worker/ml/mlflow
  tar -xzf "$IN/mlflow.tar.gz" -C worker/ml
fi
if [ -f "$IN/notebooks.tar.gz" ]; then
  echo "Notebooks..."
  tar -xzf "$IN/notebooks.tar.gz"
fi

echo "Restored $NAME."
