#!/usr/bin/env bash
# Always create our own local socket-only cluster. Never connect to a supplied database.
set -euo pipefail
cd "$(dirname "$0")/../server"
dir=$(mktemp -d /tmp/oxsteed-wms.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL DOCK_TEST_NATIVE DOCK_TEST_GATE DOCK_TEST_OPERATIONS DOCK_TEST_YARD DOCK_TEST_DRIVER_REQUEST DOCK_TEST_SCORECARD
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
  -f staging/wms/synthetic-base.sql -f staging/wms/physical-custody.sql -f staging/wms/floor-flows.sql -f staging/wms/outbound.sql
case "${1:-}" in
  --outbound) suite=scripts/wmsOutbound.test.cjs ;;
  --dock|--dock-gate|--dock-operations|--dock-yard|--dock-driver-request|--dock-scorecard)
    psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
      -f staging/wms/synthetic-client.sql -f staging/wms/client-billing.sql -f staging/wms/integrations.sql \
      -f staging/wms/schema-owner.sql -f staging/dock-yard/scheduling.sql
    export DOCK_TEST_NATIVE=1
    if [[ "$1" == --dock-gate || "$1" == --dock-operations || "$1" == --dock-yard || "$1" == --dock-driver-request || "$1" == --dock-scorecard ]]; then
      psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres -f staging/dock-yard/gate.sql
      export DOCK_TEST_GATE=1
      if [[ "$1" == --dock-operations || "$1" == --dock-yard || "$1" == --dock-driver-request || "$1" == --dock-scorecard ]]; then
        psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres -f staging/dock-yard/operations.sql
        export DOCK_TEST_OPERATIONS=1
        if [[ "$1" == --dock-yard || "$1" == --dock-driver-request || "$1" == --dock-scorecard ]]; then
          psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres -f staging/dock-yard/yard-staging.sql
          export DOCK_TEST_YARD=1
          if [[ "$1" == --dock-scorecard ]]; then
            psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres -f staging/dock-yard/carrier-scorecard.sql
            export DOCK_TEST_SCORECARD=1
            suite=scripts/dockScorecard.test.cjs
          elif [[ "$1" == --dock-driver-request ]]; then
            psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres -f staging/dock-yard/driver-request.sql
            export DOCK_TEST_DRIVER_REQUEST=1
            suite=scripts/dockDriverRequest.test.cjs
          else
            suite=scripts/dockYard.test.cjs
          fi
        else
          suite=scripts/dockOperations.test.cjs
        fi
      else
        suite=scripts/dockGate.test.cjs
      fi
    else
      suite=scripts/dockScheduling.test.cjs
    fi ;;
  --integrations)
    psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
      -f staging/wms/synthetic-client.sql -f staging/wms/client-billing.sql -f staging/wms/capacity-reservations.sql \
      -f staging/wms/capacity-rate-terms.sql -f staging/wms/integrations.sql -f staging/wms/schema-owner.sql
    export WMS_INTEGRATION_NATIVE=1
    suite=scripts/wmsIntegrationLedger.test.cjs ;;
  --client)
    psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
      -f staging/wms/synthetic-client.sql -f staging/wms/client-billing.sql -f staging/wms/capacity-reservations.sql \
      -f staging/wms/capacity-rate-terms.sql -f staging/wms/schema-owner.sql
    suite=scripts/wmsClient.test.cjs ;;
  "") suite=scripts/wmsFoundation.test.cjs ;;
  *) echo "usage: $0 [--outbound|--client|--integrations|--dock|--dock-gate|--dock-operations|--dock-yard|--dock-driver-request|--dock-scorecard]" >&2; exit 2 ;;
esac
NODE_ENV=test WMS_TEST_SOCKET="$dir" node --test "$suite"
