#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d /tmp/oxsteed-wms.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
if [[ "${HUB_DOCK_TEST_TCP:-0}" == 1 ]]; then
  host=127.0.0.1; port=55496; opts="-h $host -p $port -k '' -c shared_buffers=16MB -c jit=off"
else
  host="$dir"; port=5432; opts="-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off"
fi
pg_ctl -D "$dir/data" -o "$opts" -l "$dir/log" -w start >/dev/null || { cat "$dir/log"; exit 1; }
psql -X -q -v ON_ERROR_STOP=1 -h "$host" -p "$port" -U synthetic -d postgres \
  -c 'REVOKE CREATE ON SCHEMA public FROM PUBLIC' \
  -f staging/wms/synthetic-base.sql \
  -f staging/wms/physical-custody.sql \
  -f staging/wms/floor-flows.sql \
  -f staging/wms/outbound.sql \
  -f staging/wms/synthetic-client.sql \
  -f staging/wms/client-billing.sql \
  -f staging/wms/integrations.sql \
  -f staging/dock-yard/scheduling.sql \
  -f staging/dock-yard/gate.sql \
  -f staging/dock-yard/operations.sql \
  -f staging/dock-yard/yard-staging.sql
NODE_ENV=test DOCK_TEST_NATIVE=1 DOCK_TEST_GATE=1 DOCK_TEST_OPERATIONS=1 DOCK_TEST_YARD=1 WMS_TEST_SOCKET="$dir" HUB_DOCK_TEST_PORT="$port" node --test scripts/hubDockOperational.test.cjs
