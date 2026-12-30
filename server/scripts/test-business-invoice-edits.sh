#!/usr/bin/env bash
# Disposable PostgreSQL only. The real edit and action routes use separate
# connections against this socket, with no application database or transport.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d /tmp/oxsteed-invoice-edits.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
createdb -h "$dir" -U synthetic invoice_edit_test
OXSTEED_KEK='' OXSTEED_DEK_KEYRING='' ENCRYPTION_KEY='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' NODE_ENV=test INVOICE_EDIT_TEST_SOCKET="$dir" node_modules/.bin/jest --runInBand --runTestsByPath __tests__/businessInvoiceEdits.db.test.js "$@"
