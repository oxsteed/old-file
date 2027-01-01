#!/usr/bin/env bash
# Disposable hosted SCHEMA ONLY replay. No legacy markers fabricated, no seed
# data copied, no real DB/provider and no baseline activation.
set -euo pipefail
umask 077
[[ $# -eq 5 && ( "$1" == --prove-schema-only || "$1" == --prove-first-seeds || "$1" == --prove-second-seeds || "$1" == --prove-static-catalog ) ]]
mode="$1"
[[ "$(uname -s)" == Linux && "$EUID" -ne 0 ]]
[[ "${PRACTICE_NATIVE_DISPOSABLE:-}" == true && "${PRACTICE_NO_EGRESS_NET:-}" == "$(readlink /proc/self/ns/net)" ]]
[[ "$(ip -o link show | wc -l)" -eq 1 && -z "$(ip -4 route show default)" && -z "$(ip -6 route show default)" ]]
[[ -z "${DATABASE_URL:-}${MIGRATION_DATABASE_URL:-}${PGHOST:-}${PGPASSWORD:-}${PGSERVICE:-}" ]]
repo="$(realpath "$2")"; node_bin="$(realpath "$3")"; ref="$(realpath "$4")";out="$5"
[[ "$(basename "$ref")" == migration-baseline-reference-1640 && -O "$ref" ]]
expected_out=migration-baseline-candidate-1640
[[ "$mode" != --prove-first-seeds ]] || expected_out=migration-baseline-candidate-1640-first-seeds
[[ "$mode" != --prove-second-seeds ]] || expected_out=migration-baseline-candidate-1640-second-seeds
[[ "$mode" != --prove-static-catalog ]] || expected_out=migration-baseline-candidate-1640-static-catalog
[[ "$out" == /* && "$(basename "$out")" == "$expected_out" && ! -e "$out" && ! -L "$out" ]]
[[ "$(realpath "$(dirname "$out")")" == "$(dirname "$out")" && -O "$(dirname "$out")" ]]
rootdir="${PRACTICE_DISPOSABLE_ROOT:?}"
[[ -d "$rootdir" && -O "$rootdir" && ! -L "$rootdir" && ! -e "$rootdir/baseline-pgdata" ]]
pg=/usr/lib/postgresql/16/bin
for x in initdb pg_ctl createdb psql pg_dump; do [[ -x "$pg/$x" ]]; done
cd "$repo"; [[ ! -e .env && ! -e server/.env ]]
"$node_bin" scripts/migration-baseline-candidate.cjs --verify
mkdir -m 700 "$out"
complete=0
cleanup(){
 code=$?;trap - EXIT
 if [[ -s "$rootdir/baseline-pgdata/postmaster.pid" ]]; then
   "$pg/pg_ctl" -D "$rootdir/baseline-pgdata" -m fast -w stop >/dev/null 2>&1 || code=1
 fi
 if [[ "$complete" != 1 ]]; then rm -rf -- "$out";fi
 exit "$code"
}
trap cleanup EXIT
owner=baseline_fixture_owner; db=baseline_reference_fixture; pw="$(openssl rand -hex 32)"
printf '%s\n' "$pw" > "$rootdir/baseline-password"
"$pg/initdb" -D "$rootdir/baseline-pgdata" --username="$owner" --pwfile="$rootdir/baseline-password" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --encoding=UTF8 --locale=C >/dev/null
rm -- "$rootdir/baseline-password"
"$pg/pg_ctl" -D "$rootdir/baseline-pgdata" -l "$rootdir/baseline-pg.log" -o "-h 127.0.0.1 -p 5432 -k $rootdir -c max_locks_per_transaction=4096 -c shared_buffers=128MB -c max_connections=30" -w -t 45 start >/dev/null
PGPASSWORD="$pw" "$pg/createdb" -h 127.0.0.1 -p 5432 -U "$owner" "$db"
psql_fixture(){ PGPASSWORD="$pw" "$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5432 -U "$owner" -d "$db" "$@"; }
# Exact reference fixture role, not a production authority. Database owner
# and built-in role memberships derive from identical initdb.
psql_fixture -c 'CREATE ROLE authenticated_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOREPLICATION NOBYPASSRLS'
# Emit only all 15 hash-verified ordered SQL units. No COPY seed rows and
# no baseline data marker. All schema SQL executes in one fresh connection.
fixture_start="$(psql_fixture -c 'SELECT clock_timestamp()')"
if [[ "$mode" != --prove-schema-only ]]; then
 "$node_bin" scripts/migration-baseline-seed-stage-one.cjs --verify >/dev/null
 { "$node_bin" scripts/migration-baseline-candidate.cjs --emit-pre-data
   # Explicit empty relation preflight before curated seed DML; no conflict
   # handling/fabricated ledger or post-data security assertions bypassed.
   cat <<'SQL'
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.currency_minor_units) OR EXISTS(SELECT 1 FROM public.credit_business_holidays) OR EXISTS(SELECT 1 FROM public.activity_tracking_rollout) OR EXISTS(SELECT 1 FROM public.country_access) THEN RAISE EXCEPTION 'seed target not empty'; END IF; END $$;
SQL
   "$node_bin" scripts/migration-baseline-seed-stage-one.cjs --emit
   if [[ "$mode" == --prove-second-seeds || "$mode" == --prove-static-catalog ]]; then
     "$node_bin" - <<'JS'
 const s=require('./scripts/migration-baseline-seed-stage-two.cjs');s.verify();
 const tables=Object.keys(s.expected);
 console.log("DO $$ BEGIN IF "+tables.map(t=>"EXISTS(SELECT 1 FROM public."+t+")").join(" OR ")+" THEN RAISE EXCEPTION 'second seed target not empty'; END IF; END $$;");
JS
     "$node_bin" scripts/migration-baseline-seed-stage-two.cjs --emit
   fi
   if [[ "$mode" == --prove-static-catalog ]]; then
     "$node_bin" - <<'JS'
 const s=require('./scripts/migration-baseline-static-catalog.cjs');
 const r=require('./scripts/migration-baseline-static-catalog-roundtrip.cjs');r.verify();
 const tables=s.spec().tables.map(t=>t.table);
 console.log("DO $$ BEGIN IF "+tables.map(t=>"EXISTS(SELECT 1 FROM public."+t+")").join(" OR ")+" THEN RAISE EXCEPTION 'static seed target not empty'; END IF; END $$;");
JS
     "$node_bin" scripts/migration-baseline-static-catalog-roundtrip.cjs --emit
   fi
   "$node_bin" scripts/migration-baseline-candidate.cjs --emit-post-data
 } | psql_fixture
else
 "$node_bin" scripts/migration-baseline-candidate.cjs --emit-schema | psql_fixture
fi
if [[ "$mode" == --prove-static-catalog ]]; then
 "$node_bin" scripts/migration-baseline-final-state.cjs --emit | psql_fixture >/dev/null
fi
fixture_end="$(psql_fixture -c 'SELECT clock_timestamp()')"
psql_fixture -c "SELECT coalesce(jsonb_agg(jsonb_build_object('filename',filename,'status',status,'checksum',checksum) ORDER BY filename),'[]'::jsonb) FROM _migrations" > "$out/ledger.json"
PGPASSWORD="$pw" "$pg/pg_dump" --schema-only --no-password --lock-wait-timeout=5s -h 127.0.0.1 -p 5432 -U "$owner" -d "$db" > "$out/schema.sql"
psql_fixture -f scripts/migration-baseline-reference-catalog.sql > "$out/catalog.json"
psql_fixture -f scripts/migration-baseline-reference-seeds.sql > "$out/seed-candidates.ndjson"
"$node_bin" scripts/migration-baseline-schema-parity.cjs --truth-sql "$ref/schema.sql" | psql_fixture > "$out/schema-truth-proof.txt"
grep -Fxq schema_cast_and_truth_verified "$out/schema-truth-proof.txt"
if [[ "$mode" != --prove-schema-only ]]; then
 psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-seed-stage-one.sql > "$out/seed-stage-one.json"
 psql_fixture -f scripts/migration-baseline-sequence-state.sql > "$out/sequence-state.ndjson"
 psql_fixture -f scripts/migration-baseline-mv-state.sql > "$out/mv-state.ndjson"
 "$node_bin" - "$ref" "$out" "$mode" <<'JS'
 const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
 const [ref,out,mode]=process.argv.slice(2);
 const e=require('./scripts/migration-baseline-reference-evidence.cjs');
 const p=require('./scripts/migration-baseline-schema-parity.cjs');
 const a=e.artifactEvidence(ref),b=e.artifactEvidence(out);
 assert.equal(a.catalogAclSha256,b.catalogAclSha256);
 p.compare(fs.readFileSync(path.join(ref,'schema.sql')),fs.readFileSync(path.join(out,'schema.sql')),p.readWindowEvidence(ref));
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,'ledger.json'))),[]);
 assert.equal(fs.readFileSync(path.join(out,'schema-truth-proof.txt'),'utf8'),'schema_cast_and_truth_verified\n');
 const expected=['activity_tracking_rollout','country_access','credit_business_holidays','currency_minor_units','spatial_ref_sys'];
 if(['--prove-second-seeds','--prove-static-catalog'].includes(mode))expected.push(...Object.keys(require('./scripts/migration-baseline-seed-stage-two.cjs').expected));
 if(mode==='--prove-static-catalog')expected.push(...require('./scripts/migration-baseline-static-catalog.cjs').spec().tables.map(t=>t.table));
 assert.deepEqual(e.seedRows(fs.readFileSync(path.join(out,'seed-candidates.ndjson'))).map(r=>r.table),expected.sort());
JS
 "$node_bin" scripts/migration-baseline-seed-stage-one.cjs --compare "$ref-seed-state" "$out"
 if [[ "$mode" == --prove-second-seeds || "$mode" == --prove-static-catalog ]]; then
   psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-seed-stage-two.sql > "$out/seed-stage-two.json"
   "$node_bin" scripts/migration-baseline-seed-stage-two.cjs --compare "$ref-seed-state" "$out"
 fi
 if [[ "$mode" == --prove-static-catalog ]]; then
   "$node_bin" scripts/migration-baseline-static-catalog.cjs --projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$out/static-catalog-projection.json"
   "$node_bin" scripts/migration-baseline-static-catalog-roundtrip.cjs --compare "$ref-seed-state" "$out"
   "$node_bin" scripts/migration-baseline-final-state.cjs --compare "$ref-seed-state" "$out"
 fi
 complete=1
 exit 0
fi
if ! "$node_bin" scripts/migration-baseline-candidate.cjs --compare-schema-only "$ref" "$out"; then
 # Exact failed schema diagnostic ONLY: synthetic schema/catalog, no rows,
 # migration log, ledger, seed data, credentials, or postgres directory.
 diag="$out-schema-mismatch"
 [[ ! -e "$diag" && ! -L "$diag" ]]
 mkdir -m 700 "$diag"
 install -m 600 "$out/schema.sql" "$diag/schema.sql"
 install -m 600 "$out/catalog.json" "$diag/catalog.json"
 exit 1
fi
complete=1
