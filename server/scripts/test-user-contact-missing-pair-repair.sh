#!/usr/bin/env bash
# Isolated PostgreSQL 16 UNIX-socket cluster. No live DB, credentials, or
# network listener; this runner's own temporary files only.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(id -u) == 0 ]]; then echo "Disposable native fixture requires non-root runner" >&2; exit 1; fi
umask 077
dir=$(mktemp -d /tmp/oxsteed-contact-missing-pair.XXXXXXXX)
cleanup(){
  if [[ -s "$dir/data/postmaster.pid" ]]; then
    pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || return 1
  fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE PGPASSFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -p 5432 -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
createdb -h "$dir" -p 5432 -U synthetic contact_missing_pair_test
env -i PATH="$PATH" NODE_ENV=test node scripts/rehearseUserContactMissingPairRepairPglite.cjs --native-socket "$dir"
createdb -h "$dir" -p 5432 -U synthetic initial_blind_index_census_test
env -i PATH="$PATH" NODE_ENV=test node scripts/rehearseInitialBlindIndexRootCensus.cjs --native-socket "$dir"
