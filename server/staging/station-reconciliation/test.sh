#!/usr/bin/env bash
# Fresh private socket only; no app URL, production, providers or external writes.
set -euo pipefail
cd "$(dirname "$0")"
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
dir=$(mktemp -d /tmp/oxsteed-station-close.XXXXXXXX)
cleanup() {
  if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi
  [[ "$dir" =~ ^/tmp/oxsteed-station-close\.[A-Za-z0-9]{8}$ ]] && rm -rf -- "$dir"
}
trap cleanup EXIT
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
createdb -h "$dir" -U synthetic station_close_fixture
psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d station_close_fixture -f fixture.sql -f proof.sql
STATION_CLOSE_TEST_SOCKET="$dir" NODE_ENV=test node --test proof.test.cjs
