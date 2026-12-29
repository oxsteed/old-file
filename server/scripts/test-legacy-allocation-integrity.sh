#!/usr/bin/env bash
# Local, process-owned PostgreSQL socket only. Never an application database.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d /tmp/oxsteed-legacy-allocation.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
NODE_ENV=test LEGACY_ALLOCATION_TEST_SOCKET="$dir" node --test scripts/legacyAllocationIntegrity.test.cjs
