#!/usr/bin/env bash
# Runs only as unprivileged child of the disposable no-egress harness on a
# fresh hosted Linux CI runner, with preinstalled PG16/PostGIS/Node 22.
set -euo pipefail
mode="${1:-}"
{ [[ "$mode" == --run-disposable-native && $# -eq 3 ]] || [[ "$mode" == --run-disposable-mounted && $# -eq 4 ]]; } || exit 2
[[ "${PRACTICE_NATIVE_DISPOSABLE:-}" == true && "${PRACTICE_NO_EGRESS_NET:-}" == "$(readlink /proc/self/ns/net)" && "$EUID" -ne 0 ]]
repo="$(realpath "$2")"
node_bin="$(realpath "$3")"
[[ "$("$node_bin" --version)" =~ ^v22\. ]]
pg=/usr/lib/postgresql/16/bin
for x in initdb pg_ctl createdb psql pg_isready; do [[ -x "$pg/$x" ]]; done
[[ -r /usr/share/postgresql/16/extension/postgis.control ]]
rootdir="${PRACTICE_DISPOSABLE_ROOT:?}"
[[ -d "$rootdir" && -O "$rootdir" ]]
cd "$repo"
[[ ! -f .env && ! -f server/.env ]]
export NODE_PATH="$repo/server/node_modules"
export NODE_ENV=test
export OXSTEED_APP_MODE=practice PRACTICE_DEPLOYMENT=true
export PRACTICE_DATABASE_NAME=practice_acceptance PRACTICE_APP_DB_ROLE=practice_fixture_app
export PRACTICE_MIGRATIONS_MANAGED=false OXSTEED_RUNTIME_ROLE=combined
export DATABASE_SSL_ALLOW_PLAINTEXT=true DATABASE_SSL_REQUIRE_TLS=false
export PRACTICE_NATIVE_MARKER="fixture-$(openssl rand -hex 16)"
export ENCRYPTION_KEY="$(openssl rand -hex 32)" OXSTEED_BLIND_INDEX_KEY="$(openssl rand -hex 32)"
export JWT_SECRET="$(openssl rand -hex 32)" SIGNED_URL_SECRET="$(openssl rand -hex 32)"
export PRACTICE_APP_DB_PASSWORD="$(openssl rand -hex 32)"
owner_pw="$(openssl rand -hex 32)"
probe_pw="$(openssl rand -hex 32)"
owner=practice_fixture_owner
probe=practice_fixture_standard_probe
export PRACTICE_NATIVE_OWNER_URL="postgresql://$owner:$owner_pw@practice-db:5432/practice_acceptance?sslmode=disable"
export PRACTICE_NATIVE_APP_URL="postgresql://$PRACTICE_APP_DB_ROLE:$PRACTICE_APP_DB_PASSWORD@practice-db:5432/practice_acceptance?sslmode=disable"
export PRACTICE_NATIVE_STANDARD_PROBE_URL="postgresql://$probe:$probe_pw@practice-db:5432/practice_acceptance?sslmode=disable"
export MIGRATION_DATABASE_URL="$PRACTICE_NATIVE_OWNER_URL"
export DATABASE_URL="$PRACTICE_NATIVE_APP_URL"
# No host DB or production/provider credentials accessible. Keep synthetic
# credentials out of logs.
umask 077
printf '%s\n' "$owner_pw" > "$rootdir/initdb-password"
"$pg/initdb" -D "$rootdir/pgdata" --username="$owner" --pwfile="$rootdir/initdb-password" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --encoding=UTF8 --locale=C >/dev/null
rm -- "$rootdir/initdb-password"
stop_pg() { "$pg/pg_ctl" -D "$rootdir/pgdata" -m fast -w stop >/dev/null 2>&1 || true; }
trap stop_pg EXIT
"$pg/pg_ctl" -D "$rootdir/pgdata" -l "$rootdir/postgres.log" -o "-h 127.0.0.1 -p 5432 -k $rootdir -c max_locks_per_transaction=4096 -c shared_buffers=128MB -c max_connections=40" -w -t 45 start
PGPASSWORD="$owner_pw" "$pg/createdb" -h practice-db -p 5432 -U "$owner" practice_acceptance
# Bootstrap app login. Establish independently verifiable database CONNECT
# fences and marker in this freshly created database only.
"$node_bin" scripts/bootstrap-practice-db-role.js
PGPASSWORD="$owner_pw" "$pg/psql" -X -v ON_ERROR_STOP=1 -h practice-db -p 5432 -U "$owner" -d practice_acceptance \
  -v probe_password="$probe_pw" -v fixture_marker="oxsteed-disposable-practice:$PRACTICE_NATIVE_MARKER" <<'SQL'
CREATE ROLE practice_fixture_standard_probe WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'probe_password';
COMMENT ON DATABASE practice_acceptance IS :'fixture_marker';
REVOKE CONNECT ON DATABASE practice_acceptance FROM PUBLIC;
REVOKE CONNECT ON DATABASE practice_acceptance FROM practice_fixture_standard_probe;
GRANT CONNECT ON DATABASE practice_acceptance TO practice_fixture_app;
SQL
# Complete real migration entrypoint, no --through or toy schema.
# Replay proves already-applied checksums are accepted.
"$node_bin" server/scripts/prepare-runtime-schema.cjs
"$node_bin" server/scripts/prepare-runtime-schema.cjs
"$node_bin" server/scripts/verifyPracticeNativeFixture.cjs --run-disposable-native --preflight-only
PGPASSWORD="$owner_pw" "$pg/psql" -X -At -v ON_ERROR_STOP=1 -h practice-db -p 5432 -U "$owner" -d practice_acceptance -c "SELECT count(*) FILTER (WHERE status='applied' AND checksum IS NOT NULL),count(*) FILTER (WHERE status IS DISTINCT FROM 'applied' OR checksum IS NULL) FROM _migrations" > "$rootdir/migration-counts"
expected="$(find server/migrations -maxdepth 1 -type f -name '*.sql' | wc -l | tr -d ' ')"
[[ "$expected" =~ ^[1-9][0-9]*$ && "$(cat "$rootdir/migration-counts")" == "$expected|0" ]]
printf 'Full migration ledger: %s applied with checksums; zero incomplete.\n' "$expected"
if [[ "$mode" == --run-disposable-mounted ]]; then
  # Browser handoff creates both worlds itself. No pre-seeded worlds or
  # modified app/DB behavior; common native schema/ACL gate remains unchanged.
  "$repo/scripts/provision-practice-mounted-ci.sh" --run-disposable-mounted "$repo" "$node_bin" "$4"
  exit
fi
# App-role process receives no owner/probe credential.
env -u MIGRATION_DATABASE_URL -u PRACTICE_NATIVE_OWNER_URL -u PRACTICE_NATIVE_STANDARD_PROBE_URL \
  "$node_bin" server/scripts/seedPracticeNativeWorldsFixture.cjs --seed-disposable-native
"$node_bin" server/scripts/verifyPracticeNativeFixture.cjs --run-disposable-native
"$node_bin" server/scripts/testPracticeEgressFixture.cjs
printf 'Native fixture verified; mounted browser and physical cleanup are separate gates.\n'
