#!/usr/bin/env bash
# Disposable socket-only fixture; no external identity provider or financial database.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d /tmp/oxsteed-institution-check.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
env -i PATH="$PATH" HOME="$dir" LC_ALL=C NODE_ENV=test INSTITUTION_CHECK_FIXTURE_SOCKET="$dir" node --test scripts/institutionCheckBoundary.native.test.cjs
