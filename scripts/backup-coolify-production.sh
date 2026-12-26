#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# launchd does not inherit the interactive shell PATH. Keep Docker and
# Homebrew-backed utilities available when this runs unattended.
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
DOCKER_BIN="${DOCKER_BIN:-docker}"
DITTO_BIN="${DITTO_BIN:-ditto}"
PG_RESTORE_BIN="${PG_RESTORE_BIN:-pg_restore}"

# Back up the live Coolify-managed data, not the retired SQLite backend.
# Publish a snapshot only after every artifact has passed its integrity check.

BACKUP_ROOT="${BACKUP_ROOT:-/Users/oxsteed/server-backups/production}"
APP_DB_CONTAINER="${APP_DB_CONTAINER:-postgres-twsam5aiyvm0w1l2jqxx9ih3}"
COOLIFY_DB_CONTAINER="${COOLIFY_DB_CONTAINER:-coolify-db}"
COOLIFY_CONTAINER="${COOLIFY_CONTAINER:-coolify}"
CLOUDFLARE_TOKEN_FILE="${CLOUDFLARE_TOKEN_FILE:-/Users/oxsteed/Library/Application Support/OxSteed/cloudflared/tunnel.token}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
BACKUP_MIRROR_ROOT="${BACKUP_MIRROR_ROOT:-}"
# Encryption Phase 3 (spec section 10, D-2511): asymmetric snapshot
# encryption. The production host holds only age public recipients
# (encrypt-only); the private key custody is Emile's and never touches
# this host. Data artifacts and the secrets bundle (Coolify env/storage
# + tunnel token) encrypt to separate recipients when both are set, and
# plaintext is deleted before the snapshot is published. Setting
# BACKUP_REQUIRE_ENCRYPTION=1 (and BACKUP_REQUIRE_MIRROR=1) makes a
# missing recipient/mirror a loud failure before any dump runs, instead
# of a silent plaintext snapshot. Custody execution (key generation,
# recipient values, mirror target) is Emile's; this script only
# consumes the values he sets.
AGE_BIN="${AGE_BIN:-age}"
BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
BACKUP_AGE_SECRETS_RECIPIENT="${BACKUP_AGE_SECRETS_RECIPIENT:-$BACKUP_AGE_RECIPIENT}"
BACKUP_REQUIRE_ENCRYPTION="${BACKUP_REQUIRE_ENCRYPTION:-0}"
BACKUP_REQUIRE_MIRROR="${BACKUP_REQUIRE_MIRROR:-0}"

export DOCKER_CONTEXT="${DOCKER_CONTEXT:-colima}"

mkdir -p "$BACKUP_ROOT"
chmod 700 "$(dirname "$BACKUP_ROOT")" "$BACKUP_ROOT"

LOCK_DIR="$BACKUP_ROOT/.backup.lock"
LOCK_OWNER="$LOCK_DIR/owner"
acquire_backup_lock() {
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" >"$LOCK_OWNER"
    chmod 600 "$LOCK_OWNER"
    return 0
  fi

  local owner_pid='' owner_command=''
  if [[ -s "$LOCK_OWNER" ]]; then
    read -r owner_pid <"$LOCK_OWNER" || true
    if [[ "$owner_pid" =~ ^[0-9]+$ ]]; then
      owner_command="$(ps -p "$owner_pid" -o command= 2>/dev/null || true)"
      if [[ "$owner_command" == *backup-coolify-production.sh* ]]; then
        echo "A production backup is already running (pid $owner_pid)." >&2
        exit 75
      fi
    fi
  fi

  # A lock with no live owner is left only by an interrupted runner.
  rm -rf -- "$LOCK_DIR"
  mkdir "$LOCK_DIR"
  printf '%s\n' "$$" >"$LOCK_OWNER"
  chmod 600 "$LOCK_OWNER"
}

if [[ "$BACKUP_REQUIRE_ENCRYPTION" == "1" && -z "$BACKUP_AGE_RECIPIENT" ]]; then
  echo "BACKUP_REQUIRE_ENCRYPTION=1 but BACKUP_AGE_RECIPIENT is unset; refusing a plaintext snapshot" >&2
  exit 1
fi
if [[ -n "$BACKUP_AGE_RECIPIENT" ]] && ! command -v "$AGE_BIN" >/dev/null 2>&1; then
  echo "age binary not found ($AGE_BIN); refusing to fall back to a plaintext snapshot" >&2
  exit 1
fi
if [[ "$BACKUP_REQUIRE_MIRROR" == "1" && -z "$BACKUP_MIRROR_ROOT" ]]; then
  echo "BACKUP_REQUIRE_MIRROR=1 but BACKUP_MIRROR_ROOT is unset; refusing a single-copy snapshot" >&2
  exit 1
fi

acquire_backup_lock

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FINAL_DIR="$BACKUP_ROOT/$STAMP"
TMP_DIR="$(mktemp -d "$BACKUP_ROOT/.incomplete.XXXXXX")"

cleanup() {
  rm -rf -- "$TMP_DIR"
  rm -rf -- "$LOCK_DIR"
}
trap cleanup EXIT

health() {
  local container="$1"
  [[ "$("$DOCKER_BIN" inspect -f '{{.State.Health.Status}}' "$container" 2>/dev/null)" == "healthy" ]]
}

for container in "$APP_DB_CONTAINER" "$COOLIFY_DB_CONTAINER" "$COOLIFY_CONTAINER"; do
  health "$container" || {
    echo "Container is not healthy: $container" >&2
    exit 1
  }
done

[[ -s "$CLOUDFLARE_TOKEN_FILE" ]] || {
  echo "Cloudflare tunnel token is missing: $CLOUDFLARE_TOKEN_FILE" >&2
  exit 1
}

# Container environment supplies database names and users without exposing passwords.
"$DOCKER_BIN" exec "$APP_DB_CONTAINER" sh -lc \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges' \
  >"$TMP_DIR/oxsteed-db.dump"
"$DOCKER_BIN" exec "$COOLIFY_DB_CONTAINER" sh -lc \
  'pg_dumpall -U "$POSTGRES_USER" --clean --if-exists --no-role-passwords' \
  | gzip -9 >"$TMP_DIR/coolify-db.sql.gz"
"$DOCKER_BIN" exec "$COOLIFY_CONTAINER" tar -czf - -C /var/www/html .env storage/app \
  >"$TMP_DIR/coolify-config-and-storage.tgz"
install -m 600 "$CLOUDFLARE_TOKEN_FILE" "$TMP_DIR/cloudflared-tunnel.token"

"$DOCKER_BIN" exec -i "$APP_DB_CONTAINER" "$PG_RESTORE_BIN" --list <"$TMP_DIR/oxsteed-db.dump" >/dev/null
gzip -t "$TMP_DIR/coolify-db.sql.gz"
tar -tzf "$TMP_DIR/coolify-config-and-storage.tgz" >/dev/null

ARTIFACTS='oxsteed-db.dump,coolify-db.sql.gz,coolify-config-and-storage.tgz,cloudflared-tunnel.token'
ENCRYPTION='none'
if [[ -n "$BACKUP_AGE_RECIPIENT" ]]; then
  for artifact in oxsteed-db.dump coolify-db.sql.gz; do
    "$AGE_BIN" --recipient "$BACKUP_AGE_RECIPIENT" --output "$TMP_DIR/$artifact.age" "$TMP_DIR/$artifact"
    rm -f -- "$TMP_DIR/$artifact"
  done
  for artifact in coolify-config-and-storage.tgz cloudflared-tunnel.token; do
    "$AGE_BIN" --recipient "$BACKUP_AGE_SECRETS_RECIPIENT" --output "$TMP_DIR/$artifact.age" "$TMP_DIR/$artifact"
    rm -f -- "$TMP_DIR/$artifact"
  done
  chmod 600 "$TMP_DIR"/*.age
  ARTIFACTS='oxsteed-db.dump.age,coolify-db.sql.gz.age,coolify-config-and-storage.tgz.age,cloudflared-tunnel.token.age'
  ENCRYPTION='age'
fi

printf 'created_at_utc=%s\n' "$STAMP" >"$TMP_DIR/MANIFEST"
printf 'app_db_container=%s\n' "$APP_DB_CONTAINER" >>"$TMP_DIR/MANIFEST"
printf 'coolify_db_container=%s\n' "$COOLIFY_DB_CONTAINER" >>"$TMP_DIR/MANIFEST"
printf 'coolify_container=%s\n' "$COOLIFY_CONTAINER" >>"$TMP_DIR/MANIFEST"
printf 'artifacts=%s\n' "$ARTIFACTS" >>"$TMP_DIR/MANIFEST"
printf 'encryption=%s\n' "$ENCRYPTION" >>"$TMP_DIR/MANIFEST"
printf 'validation=pg_restore-list,gzip-test,tar-list\n' >>"$TMP_DIR/MANIFEST"

[[ ! -e "$FINAL_DIR" ]] || {
  echo "Backup destination already exists: $FINAL_DIR" >&2
  exit 1
}
mv "$TMP_DIR" "$FINAL_DIR"
chmod 700 "$FINAL_DIR"
chmod 600 "$FINAL_DIR"/*
(cd "$FINAL_DIR" && shasum -a 256 * >SHA256SUMS)
chmod 600 "$FINAL_DIR/SHA256SUMS"

# A mounted recovery volume is an optional second copy. It must not overlap
# the local root, and its checksum is verified before the run is successful.
if [[ -n "$BACKUP_MIRROR_ROOT" ]]; then
  [[ -d "$BACKUP_MIRROR_ROOT" ]] || {
    echo "Backup mirror is not mounted: $BACKUP_MIRROR_ROOT" >&2
    exit 1
  }
  [[ "$BACKUP_MIRROR_ROOT" != "$BACKUP_ROOT" && "$BACKUP_MIRROR_ROOT" != "$BACKUP_ROOT"/* ]] || {
    echo "Backup mirror must be separate from the local backup root" >&2
    exit 1
  }
  MIRROR_DIR="$BACKUP_MIRROR_ROOT/$STAMP"
  [[ ! -e "$MIRROR_DIR" ]] || {
    echo "Backup mirror destination already exists: $MIRROR_DIR" >&2
    exit 1
  }
  mkdir -p "$MIRROR_DIR"
  chmod 700 "$MIRROR_DIR"
  "$DITTO_BIN" "$FINAL_DIR/" "$MIRROR_DIR/"
  chmod 600 "$MIRROR_DIR"/*
  (cd "$MIRROR_DIR" && shasum -a 256 -c SHA256SUMS >/dev/null)
  find "$BACKUP_MIRROR_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*' \
    -mtime +"$RETENTION_DAYS" -prune -exec rm -rf -- {} +
  printf 'Backup mirror created and verified: %s\n' "$MIRROR_DIR"
fi

find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*' \
  -mtime +"$RETENTION_DAYS" -prune -exec rm -rf -- {} +
printf 'Backup created and verified: %s\n' "$FINAL_DIR"
