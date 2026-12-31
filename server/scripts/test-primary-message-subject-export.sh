#!/usr/bin/env bash
# Isolated PG16 Unix socket, only synthetic data. No runtime DSN or external calls.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(id -u) == 0 ]]; then echo "Disposable fixture requires non-root runner" >&2; exit 1; fi
umask 077
export LC_ALL=C
dir=$(mktemp -d /tmp/oxsteed-message-export.XXXXXXXX)
dir=$(cd "$dir" && pwd -P)
cleanup(){
 if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || return 1; fi
 rm -rf -- "$dir"
}
trap cleanup EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGPASSWORD PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE PGPASSFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -p 5432 -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
createdb -h "$dir" -p 5432 -U synthetic message_subject_export_test
env -i PATH="$PATH" NODE_PATH="${NODE_PATH:-}" NODE_ENV=test node scripts/rehearsePrimaryMessageSubjectExport.cjs --native-socket "$dir"
