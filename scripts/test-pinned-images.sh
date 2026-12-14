#!/usr/bin/env bash
# Fails when a compose file or Dockerfile uses an image without an exact
# version: no tag, `latest`, or a bare major like `16-alpine` drifting
# under a customer's install between two pulls. OpenScale's own images
# (openscale-*) are built here and exempt.
#
# Usage: scripts/test-pinned-images.sh
set -euo pipefail
cd "$(dirname "$0")/.."

bad=0
check() {
  local where=$1 ref=$2
  case "$ref" in openscale-* | *'$'*) return ;; esac
  local tag=${ref##*:}
  [ "$tag" != "$ref" ] || { echo "$where: $ref has no tag"; bad=1; return; }
  case "$tag" in
    latest | *-latest) echo "$where: $ref uses latest"; bad=1 ;;
    # A version with at least a minor part (1.2, v3.5.0, 2023-10-20, RELEASE.x).
    *[0-9].[0-9]* | *[0-9]-[0-9][0-9]-[0-9]* | RELEASE.*) ;;
    *) echo "$where: $ref is not an exact version"; bad=1 ;;
  esac
}

for f in docker-compose*.yml; do
  while IFS= read -r line; do
    check "$f" "$(echo "$line" | sed 's/.*image:[[:space:]]*//; s/[[:space:]]*#.*//; s/["'\'']//g')"
  done < <(grep -E '^[[:space:]]+image:' "$f")
done
for f in */Dockerfile; do
  while IFS= read -r line; do
    check "$f" "$(echo "$line" | awk '{print $2}')"
  done < <(grep -E '^FROM ' "$f")
done
[ $bad = 0 ] && echo PASS || exit 1
