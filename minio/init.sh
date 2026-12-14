#!/bin/sh
# Runs once per `docker compose up` (the minio-init service): makes the lake
# bucket and one MinIO user per service, each limited to that bucket.
#   openscale-control-plane  lake-write  (uploads, deletes)
#   openscale-worker         lake-write  (jobs write datasets)
#   openscale-query-engine   lake-read   (runs users' SQL: read only)
# Re-running is safe: policies and users are updated in place, so changing
# a secret in .env and running `docker compose up -d` rotates it.
set -eu

mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
mc mb --ignore-existing local/openscale-lake

for policy in lake-read lake-write; do
  mc admin policy create local "$policy" "/policies/$policy.json" >/dev/null
done

user() {
  name=$1 secret=$2 policy=$3
  if [ "${#secret}" -lt 8 ]; then
    echo "the MinIO secret for $name must be at least 8 characters" >&2
    exit 1
  fi
  mc admin user add local "$name" "$secret" >/dev/null
  if ! out=$(mc admin policy attach local "$policy" --user "$name" 2>&1); then
    case "$out" in
      *already*) ;;
      *) echo "$out" >&2; exit 1 ;;
    esac
  fi
  echo "user $name: $policy"
}

user openscale-control-plane "$MINIO_CONTROL_PLANE_SECRET" lake-write
user openscale-worker "$MINIO_WORKER_SECRET" lake-write
user openscale-query-engine "$MINIO_QUERY_ENGINE_SECRET" lake-read
