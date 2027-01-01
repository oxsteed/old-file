#!/usr/bin/env bash
# Uses only a fresh private socket, never an application URL or existing database.
set -euo pipefail
cd "$(dirname "$0")"
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
dir=$(mktemp -d /tmp/oxsteed-staffed.XXXXXXXX)
cleanup() {
  if [[ -s "$dir/data/postmaster.pid" ]]; then
    pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1
  fi
  if [[ "$dir" =~ ^/tmp/oxsteed-staffed\.[A-Za-z0-9]{8}$ ]]; then
    rm -rf -- "$dir"
  fi
}
trap cleanup EXIT
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
createdb -h "$dir" -U synthetic staffed_station_test
psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d staffed_station_test \
  -f fixture.sql -f evidence.sql -f continuity.sql -f deviceGeneration.sql
NODE_ENV=test STATION_TEST_SOCKET="$dir" node --test desk.test.cjs
