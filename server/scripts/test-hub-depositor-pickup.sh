#!/usr/bin/env bash
# Separate fresh disposable W06 loopback PostgreSQL. Never shares a quality test cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d /tmp/oxsteed-depositor.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-h 127.0.0.1 -p 55497 -k '' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null || { cat "$dir/log"; exit 1; }
NODE_ENV=test HUB_QUALITY_TEST_NATIVE=1 HUB_QUALITY_TEST_PORT=55497 node --test staging/hub/depositorPickup.native.test.cjs
