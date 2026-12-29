#!/usr/bin/env bash
# Disposable socket-only PostgreSQL verification for read-only assembly/QA
# evidence. It never uses DATABASE_URL and never installs a migration.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d /tmp/oxsteed-wms-assembly.XXXXXXXX)
trap 'if [[ -s "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m fast -w stop >/dev/null || exit 1; fi; rm -rf -- "$dir"' EXIT
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGOPTIONS PGSERVICE PGSERVICEFILE DATABASE_URL
initdb --no-sync -E UTF8 --locale=C -D "$dir/data" -A trust -U synthetic >/dev/null
pg_ctl -D "$dir/data" -o "-k $dir -c listen_addresses='' -c shared_buffers=16MB -c jit=off" -l "$dir/log" -w start >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -h "$dir" -U synthetic -d postgres \
  -c 'CREATE ROLE proof_schema_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; ALTER SCHEMA public OWNER TO proof_schema_owner; REVOKE CREATE ON SCHEMA public FROM PUBLIC' \
  -c "ALTER DATABASE postgres SET wms_station_rehearsal.socket_path TO '$dir'" \
  -c 'SET ROLE proof_schema_owner' \
  -f staging/wms/synthetic-base.sql \
  -f staging/wms/physical-custody.sql \
  -f staging/wms/floor-flows.sql \
  -f staging/wms/outbound.sql \
  -f staging/wms/synthetic-client.sql \
  -f staging/wms/client-billing.sql \
  -f staging/wms/assembly-bom.sql \
  -f staging/wms/capacity-reservations.sql \
  -f staging/wms/capacity-rate-terms.sql \
  -f staging/wms/assembly-plan.sql \
  -f staging/wms/assembly-issue.sql \
  -f staging/wms/assembly-output.sql \
  -f staging/wms/assembly-quality-release.sql \
  -f staging/wms/synthetic-commerce.sql \
  -f staging/wms/synthetic-funding-custody.sql \
  -f staging/wms/commerce-binding.sql \
  -f staging/wms/commerce-offer.sql \
  -f staging/wms/commerce-order-hold.sql \
  -f staging/wms/commerce-role-locks.sql \
  -f staging/wms/checkout-hold-binding-rehearsal.sql \
  -f staging/wms/checkout-station-promise-rehearsal.sql \
  -f staging/wms/checkout-station-handoff-review.sql \
  -c 'RESET ROLE' \
  -f staging/wms/runtime-roles.sql \
  -f staging/wms/synthetic-assembly-role-proof.sql \
  -f staging/wms/synthetic-funding-reader-role.sql \
  -f staging/wms/synthetic-checkout-binding-role.sql \
  -f staging/wms/synthetic-station-handoff-role.sql
NODE_ENV=test WMS_ASSEMBLY_TEST_SOCKET="$dir" node --test scripts/wmsAssemblyQaEvidence.test.cjs
