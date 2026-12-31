#!/usr/bin/env bash
set -euo pipefail
# Disposable native PostgreSQL only, independent of application DB config.
# Requires PostgreSQL 16 binaries on PATH. No TCP listener or provider calls.
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d "${TMPDIR:-/tmp}/ox-business-launch-pg.XXXXXX")
chmod 700 "$T"
mkdir "$T/socket"
cleanup() { pg_ctl -D "$T/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$T"; }
trap cleanup EXIT
export LC_ALL=C
unset DATABASE_URL PGURI PGSERVICE PGSERVICEFILE PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGOPTIONS
initdb -D "$T/data" --no-locale --auth=trust >"$T/init.log"
if ! pg_ctl -D "$T/data" -l "$T/pg.log" -o "-h '' -k $T/socket -p 55432" -w start >/dev/null; then tail -30 "$T/pg.log" >&2; exit 1; fi
p() { psql -X -h "$T/socket" -p 55432 -d postgres -v ON_ERROR_STOP=1 "$@"; }
p <<'SQL' >/dev/null
CREATE TABLE users(id uuid PRIMARY KEY);
CREATE TABLE consulting_requests(id uuid PRIMARY KEY,user_id uuid,consultant_assigned_id uuid);
INSERT INTO users VALUES ('22222222-2222-4222-8222-222222222222'), ('33333333-3333-4333-8333-333333333333');
INSERT INTO consulting_requests VALUES ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
SQL
p -f "$HERE/../migrations/779_storage_deletion_queue.sql" >/dev/null
p -f "$HERE/../migrations/20261116163000_business_launch_attachments.sql" >/dev/null
p <<'SQL' >/dev/null
INSERT INTO storage_deletion_queue (storage_key,reason,not_before)
VALUES('business-launch/private/11111111-1111-4111-8111-111111111111/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf','business-launch-attachment-source-staged',clock_timestamp()+INTERVAL '24 hours');
SQL
# Same queue row and current parent lock acquired by the actual writer.
p <<'SQL' >"$T/writer.log" 2>&1 &
BEGIN;
SELECT id FROM storage_deletion_queue
 WHERE storage_key='business-launch/private/11111111-1111-4111-8111-111111111111/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf'
 AND reason='business-launch-attachment-source-staged' AND deleted_at IS NULL AND not_before > clock_timestamp() FOR UPDATE;
SELECT id,user_id,consultant_assigned_id FROM consulting_requests WHERE id='11111111-1111-4111-8111-111111111111' FOR SHARE;
\echo LOCKED
SELECT pg_sleep(4);
COMMIT;
SQL
writer=$!
for _ in {1..50}; do grep -q '^LOCKED$' "$T/writer.log" && break; sleep .05; done
grep -q '^LOCKED$' "$T/writer.log"
if p -v VERBOSITY=verbose -c "SELECT id FROM storage_deletion_queue WHERE storage_key='business-launch/private/11111111-1111-4111-8111-111111111111/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf' FOR UPDATE NOWAIT" >"$T/worker.log" 2>&1; then
  echo "Unexpected cleanup lock success" >&2; exit 1
fi
grep -q '55P03' "$T/worker.log"
if p -v VERBOSITY=verbose -c "SET lock_timeout='150ms'; UPDATE consulting_requests SET user_id='33333333-3333-4333-8333-333333333333' WHERE id='11111111-1111-4111-8111-111111111111'" >"$T/assign.log" 2>&1; then
  echo "Unexpected assignment update success" >&2; exit 1
fi
grep -q '55P03' "$T/assign.log"
wait "$writer"
p -c "SELECT id FROM storage_deletion_queue WHERE storage_key='business-launch/private/11111111-1111-4111-8111-111111111111/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf' FOR UPDATE NOWAIT" >/dev/null
p -c "SET lock_timeout='150ms'; UPDATE consulting_requests SET user_id='33333333-3333-4333-8333-333333333333' WHERE id='11111111-1111-4111-8111-111111111111'" >/dev/null
echo 'Native PG lock proof: cleanup and assignment conflicts denied (55P03), both proceed after commit.'
