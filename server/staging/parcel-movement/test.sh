#!/usr/bin/env bash
# Uses only a fresh private socket, never an application URL or existing database.
set -euo pipefail
cd "$(dirname "$0")"
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
dir=$(mktemp -d /tmp/oxsteed-depot.XXXXXXXX)
cleanup() {
  if [[ -s "$dir/data/postmaster.pid" ]]; then
    pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1
  fi
  if [[ "$dir" =~ ^/tmp/oxsteed-depot\.[A-Za-z0-9]{8}$ ]]; then
    rm -rf -- "$dir"
  fi
}
trap cleanup EXIT
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
createdb -h "$dir" -U synthetic parcel_depot_test
psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d parcel_depot_test \
  -c 'CREATE ROLE depot_fixture_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; ALTER DATABASE parcel_depot_test OWNER TO depot_fixture_owner; ALTER SCHEMA public OWNER TO depot_fixture_owner; REVOKE CREATE ON SCHEMA public FROM PUBLIC' \
  -c "ALTER DATABASE parcel_depot_test SET depot_proof.socket_path TO '$dir'" \
  -c 'SET ROLE depot_fixture_owner' -f ../parcel-depot/fixture.sql -f ../parcel-depot/evidence.sql \
  -c 'RESET ROLE' -f ../parcel-depot/fixture-scope.sql \
  -c 'SET ROLE depot_fixture_owner' -f fixture.sql -f proof.sql -c 'RESET ROLE' -f roles.sql
NODE_ENV=test DEPOT_TEST_SOCKET="$dir" node --test movement.test.cjs
