#!/usr/bin/env bash
# Full SOURCE-ONLY synthetic candidate proof. Never point at existing/live DB,
# never claim production role/security/provider/activation readiness.
set -euo pipefail
umask 077
[[ $# -eq 5 && "$1" == --prove-full-synthetic-candidate ]]
[[ "$(uname -s)" == Linux && "$EUID" -ne 0 ]]
[[ "${PRACTICE_NATIVE_DISPOSABLE:-}" == true && "${PRACTICE_NO_EGRESS_NET:-}" == "$(readlink /proc/self/ns/net)" ]]
[[ "$(ip -o link show | wc -l)" -eq 1 && -z "$(ip -4 route show default)" && -z "$(ip -6 route show default)" ]]
[[ -z "${DATABASE_URL:-}${MIGRATION_DATABASE_URL:-}${PGHOST:-}${PGPASSWORD:-}${PGSERVICE:-}" ]]
repo="$(realpath "$2")";node_bin="$(realpath "$3")";ref="$(realpath "$4")";out="$5"
[[ "$(basename "$ref")" == migration-baseline-reference-1640 && -O "$ref" ]]
[[ "$out" == /* && "$(basename "$out")" == migration-baseline-full-candidate-1640 && ! -e "$out" && ! -L "$out" ]]
[[ "$(realpath "$(dirname "$out")")" == "$(dirname "$out")" && -O "$(dirname "$out")" ]]
rootdir="${PRACTICE_DISPOSABLE_ROOT:?}"
[[ -d "$rootdir" && -O "$rootdir" && ! -L "$rootdir" && ! -e "$rootdir/baseline-pgdata" ]]
pg=/usr/lib/postgresql/16/bin
for x in initdb pg_ctl createdb psql pg_dump; do [[ -x "$pg/$x" ]];done
cd "$repo";[[ ! -e .env && ! -e server/.env ]]
mkdir -m 700 "$out" "$out/sensitive"
complete=0
cleanup(){
 code=$?;trap - EXIT
 if [[ -s "$rootdir/baseline-pgdata/postmaster.pid" ]];then "$pg/pg_ctl" -D "$rootdir/baseline-pgdata" -m fast -w stop >/dev/null 2>&1 || code=1;fi
 if [[ "$complete" != 1 ]];then rm -rf -- "$out";fi
 exit "$code"
}
trap cleanup EXIT
owner=baseline_fixture_owner;db=baseline_reference_fixture;pw="$(openssl rand -hex 32)"
printf '%s\n' "$pw" > "$rootdir/baseline-password"
"$pg/initdb" -D "$rootdir/baseline-pgdata" --username="$owner" --pwfile="$rootdir/baseline-password" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --encoding=UTF8 --locale=C >/dev/null
rm -- "$rootdir/baseline-password"
"$pg/pg_ctl" -D "$rootdir/baseline-pgdata" -l "$rootdir/baseline-pg.log" -o "-h 127.0.0.1 -p 5432 -k $rootdir -c max_locks_per_transaction=4096 -c shared_buffers=128MB -c max_connections=30" -w -t 45 start >/dev/null
PGPASSWORD="$pw" "$pg/createdb" -h 127.0.0.1 -p 5432 -U "$owner" "$db"
psql_fixture(){ PGPASSWORD="$pw" "$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5432 -U "$owner" -d "$db" "$@"; }
# Every unit runs in isolated new database. Error details from source units
# with aliases/provider handles/historical text stay in disposable directory
# and are never uploaded. Log only exact stage and SQLSTATE on failure.
source_unit(){
 local label="$1";shift
 if ! { printf '%s\n' "SET search_path='';" "SET check_function_bodies=false;"; "$@"; } | psql_fixture -v VERBOSITY=sqlstate > "$rootdir/$label.stdout" 2>"$rootdir/$label.stderr";then
   echo "Synthetic source unit refused: $label" >&2
   grep -Eo 'ERROR: *[0-9A-Z]{5}' "$rootdir/$label.stderr" | head -1 >&2 || true
   return 1
 fi
 printf 'Synthetic source unit verified execution: %s\n' "$label"
}
psql_fixture -c 'CREATE ROLE authenticated_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOREPLICATION NOBYPASSRLS'
fixture_start="$(psql_fixture -c 'SELECT clock_timestamp()')"
source_unit pre-data "$node_bin" scripts/migration-baseline-candidate.cjs --emit-pre-data
psql_fixture -f scripts/migration-baseline-reference-seeds.sql > "$rootdir/pre-data-seeds.ndjson"
"$node_bin" - "$rootdir/pre-data-seeds.ndjson" <<'JS'
 const fs=require('node:fs'),assert=require('node:assert/strict'),e=require('./scripts/migration-baseline-reference-evidence.cjs');
 assert.deepEqual(e.seedRows(fs.readFileSync(process.argv[2])).map(x=>x.table),['spatial_ref_sys']);
JS
source_unit seeds-one "$node_bin" scripts/migration-baseline-seed-stage-one.cjs --emit
source_unit seeds-two "$node_bin" scripts/migration-baseline-seed-stage-two.cjs --emit
source_unit static-catalog "$node_bin" scripts/migration-baseline-static-catalog-roundtrip.cjs --emit
source_unit static-graph "$node_bin" scripts/migration-baseline-static-graph-roundtrip.cjs --emit
source_unit source-only-description "$node_bin" scripts/migration-baseline-static-graph.cjs --emit-source-description-supplement
source_unit reserved-system-seeds "$node_bin" scripts/migration-baseline-system-seeds.cjs --emit
source_unit historical-policy-seeds "$node_bin" scripts/migration-baseline-source-policy-seeds.cjs --emit
source_unit operational-reference-seeds "$node_bin" scripts/migration-baseline-operational-reference-seeds.cjs --emit-pre
source_unit catalog-history python3 scripts/migration-baseline-catalog-history.py --repo "$repo" --emit
source_unit post-data "$node_bin" scripts/migration-baseline-candidate.cjs --emit-post-data
source_unit view-refresh "$node_bin" scripts/migration-baseline-final-state.cjs --emit-view-refresh
source_unit fresh-view-schedule "$node_bin" scripts/migration-baseline-operational-reference-seeds.cjs --emit-post
source_unit exact-sequence-state "$node_bin" scripts/migration-baseline-final-state.cjs --emit-sequences
fixture_end="$(psql_fixture -c 'SELECT clock_timestamp()')"
psql_fixture -c "SELECT coalesce(jsonb_agg(jsonb_build_object('filename',filename,'status',status,'checksum',checksum) ORDER BY filename),'[]'::jsonb) FROM _migrations" > "$out/ledger.json"
PGPASSWORD="$pw" "$pg/pg_dump" --schema-only --no-password --lock-wait-timeout=5s -h 127.0.0.1 -p 5432 -U "$owner" -d "$db" > "$out/schema.sql"
psql_fixture -f scripts/migration-baseline-reference-catalog.sql > "$out/catalog.json"
psql_fixture -f scripts/migration-baseline-reference-seeds.sql > "$out/seed-candidates.ndjson"
"$node_bin" scripts/migration-baseline-schema-parity.cjs --truth-sql "$ref/schema.sql" | psql_fixture > "$out/schema-truth-proof.txt"
grep -Fxq schema_cast_and_truth_verified "$out/schema-truth-proof.txt"
psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-seed-stage-one.sql > "$out/seed-stage-one.json"
psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-seed-stage-two.sql > "$out/seed-stage-two.json"
"$node_bin" scripts/migration-baseline-static-catalog.cjs --projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$out/static-catalog-projection.json"
psql_fixture -f scripts/migration-baseline-sequence-state.sql > "$out/sequence-state.ndjson"
psql_fixture -f scripts/migration-baseline-mv-state.sql > "$out/mv-state.ndjson"
"$node_bin" scripts/migration-baseline-static-graph.cjs --candidate-projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$out/sensitive/graph-projection.json"
"$node_bin" scripts/migration-baseline-system-seeds.cjs --metadata-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$out/sensitive/system-reference.json" 2>"$rootdir/system-proof.log"
psql_fixture -f scripts/migration-baseline-user-safe-field-shape.sql > "$out/sensitive/user-safe-field-shape.json"
psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-operational-reference-seeds.sql > "$out/sensitive/operational-reference.json" 2>"$rootdir/operations-proof.log"
psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-source-policy-seeds.sql > "$out/sensitive/source-policy-reference.json" 2>"$rootdir/policy-proof.log"
python3 scripts/migration-baseline-catalog-history.py --repo "$repo" --candidate-projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$out/sensitive/catalog-history.json"
"$node_bin" scripts/migration-baseline-full-candidate.cjs --compare "$ref" "$out"
complete=1
