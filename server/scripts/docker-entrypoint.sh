#!/bin/sh
# Container entrypoint (D-2429): the image defaults to USER node, but
# Compose services that mount pre-existing root-owned volumes start this
# entrypoint as root (user: "0:0") so volume ownership can migrate to the
# node user before privileges drop. The long-lived process always runs as
# node; root exists only for this ownership migration.
set -eu

if [ "$(id -u)" = "0" ]; then
  # Runtime dirs the app writes: web-asset store, local uploads, and any
  # deployment override of those paths. Docker creates mount-point parents
  # (e.g. /app/server/runtime) as root, so chown the parent chain segment
  # we own, not just the leaf.
  for dir in \
    /app/server/runtime \
    /app/server/runtime/web-assets \
    /app/server/runtime/uploads \
    /app/server/uploads \
    "${WEB_ASSET_STORE:-}" \
    "${LOCAL_UPLOAD_DIR:-}"
  do
    case "$dir" in
      ''|/) continue ;;
      /*) ;;
      *) continue ;;
    esac
    mkdir -p "$dir"
    # Migrate only entries not already owned by node: first boot over a
    # legacy root-owned volume fixes it, later boots are a cheap scan.
    find "$dir" ! -user node -exec chown node:node {} + 2>/dev/null || chown node:node "$dir"
  done
  exec su-exec node "$@"
fi

exec "$@"
