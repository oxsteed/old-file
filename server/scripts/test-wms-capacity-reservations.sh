#!/usr/bin/env bash
# Disposable socket-only PostgreSQL verification for the staged capacity adapter.
# This never uses DATABASE_URL and never installs a server migration.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d /tmp/oxsteed-wms-capacity.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
  -f staging/wms/capacity-reservations.sql
NODE_ENV=test WMS_CAPACITY_TEST_SOCKET="$dir" node --test scripts/wmsCapacityReservation.test.cjs
