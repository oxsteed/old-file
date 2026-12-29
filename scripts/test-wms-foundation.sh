#!/usr/bin/env bash
# Always create our own local socket-only cluster. Never connect to a supplied database.
set -euo pipefail
cd "$(dirname "$0")/../server"
dir=$(mktemp -d /tmp/oxsteed-wms.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
  -f staging/wms/synthetic-base.sql -f staging/wms/physical-custody.sql -f staging/wms/floor-flows.sql -f staging/wms/outbound.sql
case "${1:-}" in
  --outbound) suite=scripts/wmsOutbound.test.cjs ;;
  --dock)
    psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
      -f staging/wms/synthetic-client.sql -f staging/wms/client-billing.sql -f staging/wms/integrations.sql \
      -f staging/dock-yard/scheduling.sql
    export DOCK_TEST_NATIVE=1
    suite=scripts/dockScheduling.test.cjs ;;
  --integrations)
    psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
      -f staging/wms/synthetic-client.sql -f staging/wms/client-billing.sql -f staging/wms/integrations.sql
    export WMS_INTEGRATION_NATIVE=1
    suite=scripts/wmsIntegrationLedger.test.cjs ;;
  --client|--merchant|--downstream)
    psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
      -f staging/wms/synthetic-client.sql -f staging/wms/client-billing.sql
    if [[ "$1" == "--merchant" ]]; then suite=scripts/wmsMerchantStock.test.cjs
    elif [[ "$1" == "--downstream" ]]; then suite=scripts/wmsOrderStationReconciliation.test.cjs
    else suite=scripts/wmsClient.test.cjs; fi ;;
  "") suite=scripts/wmsFoundation.test.cjs ;;
  *) echo "usage: $0 [--outbound|--client|--merchant|--downstream|--integrations|--dock]" >&2; exit 2 ;;
esac
NODE_ENV=test WMS_TEST_SOCKET="$dir" node --test "$suite"
