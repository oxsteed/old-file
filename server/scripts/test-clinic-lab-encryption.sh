#!/usr/bin/env bash
# New private socket-only PostgreSQL instance. No shared/production URL.
set -euo pipefail
cd "$(dirname "$0")/.."
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
dir=$(mktemp -d /tmp/oxsteed-clinic-lab.XXXXXXXX)
cleanup() {
  if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi
  [[ "$dir" =~ ^/tmp/oxsteed-clinic-lab\.[A-Za-z0-9]{8}$ ]] && rm -rf -- "$dir"
}
trap cleanup EXIT
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
createdb -h "$dir" -U synthetic clinic_lab_fixture
env -i PATH="$PATH" NODE_ENV=test CLINIC_LAB_TEST_SOCKET="$dir" node --test scripts/clinic-lab-encryption.test.cjs
