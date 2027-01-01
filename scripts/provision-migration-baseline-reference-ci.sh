#!/usr/bin/env bash
# Hosted disposable reference capture only. Run via the already existing
# run-practice-acceptance-no-egress.sh namespace harness, with native
# PG16/PostGIS and Node/dependencies preinstalled on a fresh Linux runner.
# No caller DSN, provider, application runtime, legacy archive relocation,
# production data, or baseline activation.
set -euo pipefail
umask 077
[[ ( $# -eq 4 || ( $# -eq 5 && ( "$5" == --include-static-catalog || "$5" == --include-static-graph || "$5" == --include-sensitive-metadata || "$5" == --prove-existing-ledger ) ) ) && "$1" == --capture-reference-only ]]
include_static=0; include_graph=0; include_sensitive=0; prove_ledger=0
if [[ $# -eq 5 ]];then
 [[ "$5" != --include-static-catalog ]] || include_static=1
 [[ "$5" != --include-static-graph ]] || include_graph=1
 [[ "$5" != --include-sensitive-metadata ]] || include_sensitive=1
 [[ "$5" != --prove-existing-ledger ]] || prove_ledger=1
fi
[[ "$(uname -s)" == Linux && "$EUID" -ne 0 ]]
[[ "${PRACTICE_NATIVE_DISPOSABLE:-}" == true &&
   "${PRACTICE_NO_EGRESS_NET:-}" == "$(readlink /proc/self/ns/net)" ]]
[[ "$(ip -o link show | wc -l)" -eq 1 && -z "$(ip -4 route show default)" && -z "$(ip -6 route show default)" ]]
# Independently check kernel denial in the current namespace; never contact a
# real provider. The outer approved harness also performs the same proof.
python3 - <<'PY'
import errno,socket
for family,address in ((socket.AF_INET,("192.0.2.1",443)),(socket.AF_INET6,("2001:db8::1",443,0,0))):
    try:
        with socket.socket(family,socket.SOCK_STREAM) as s:
            s.settimeout(1);s.connect(address)
    except OSError as e:
        assert e.errno in {errno.ENETUNREACH,errno.EHOSTUNREACH,errno.EACCES,errno.EPERM,errno.EAFNOSUPPORT}
    else:
        raise RuntimeError("external TCP not denied")
PY
# Reject inherited credentials/target options even though approved wrapper
# starts with env -i. Only newly generated synthetic auth is ever used.
[[ -z "${DATABASE_URL:-}${MIGRATION_DATABASE_URL:-}${PGHOST:-}${PGPASSWORD:-}${PGSERVICE:-}${AWS_ACCESS_KEY_ID:-}${STRIPE_SECRET_KEY:-}" ]]
repo="$(realpath "$2")"; node_bin="$(realpath "$3")"; out="$4"
[[ "$out" == /* && "$(basename "$out")" =~ ^migration-baseline-reference-[A-Za-z0-9_-]+$ && ! -e "$out" && ! -L "$out" ]]
[[ "$(realpath "$(dirname "$out")")" == "$(dirname "$out")" && -O "$(dirname "$out")" ]]
[[ "$("$node_bin" --version)" =~ ^v22\. ]]
rootdir="${PRACTICE_DISPOSABLE_ROOT:?}"
[[ -d "$rootdir" && -O "$rootdir" && ! -L "$rootdir" && ! -e "$rootdir/baseline-pgdata" ]]
pg=/usr/lib/postgresql/16/bin
for x in initdb pg_ctl createdb psql pg_dump; do [[ -x "$pg/$x" ]]; done
[[ -r /usr/share/postgresql/16/extension/postgis.control ]]
cd "$repo"
[[ ! -e .env && ! -e server/.env ]]
# The pinned inventory must be available through Git objects. Current SQL
# files are separately verified from disk before the actual legacy runner.
"$node_bin" scripts/historical-migration-inventory.cjs >/dev/null
"$node_bin" -e '
 const c=require("./server/services/logicalMigrationCatalog");
 const v=c.fromDirectory({migrationsDir:"server/migrations",manifestFile:"docs/migration-consolidation/historical-migration-inventory-1640.json"});
 if(v.historicalCount!==1640)process.exit(1);
'
meta="$out-seed-state"
static="$out-static-catalog"
graph="$out-static-graph"
sensitive="$out-sensitive-metadata"
ledgerProof="$out-existing-ledger"
[[ ! -e "$meta" && ! -L "$meta" ]]
mkdir -m 700 "$out" "$meta"
if [[ "$include_static" == 1 ]];then [[ ! -e "$static" && ! -L "$static" ]];mkdir -m 700 "$static";fi
if [[ "$include_graph" == 1 ]];then [[ ! -e "$graph" && ! -L "$graph" ]];mkdir -m 700 "$graph";fi
if [[ "$include_sensitive" == 1 ]];then [[ ! -e "$sensitive" && ! -L "$sensitive" ]];mkdir -m 700 "$sensitive";fi
if [[ "$prove_ledger" == 1 ]];then [[ ! -e "$ledgerProof" && ! -L "$ledgerProof" ]];mkdir -m 700 "$ledgerProof";fi
complete=0
cleanup(){
  code=$?
  trap - EXIT
  if [[ -s "$rootdir/baseline-pgdata/postmaster.pid" ]]; then
    "$pg/pg_ctl" -D "$rootdir/baseline-pgdata" -m fast -w stop >/dev/null 2>&1 || code=1
  fi
  if [[ "$complete" != 1 ]]; then
    # Remove only this fresh exact fixture artifact directory.
    rm -rf -- "$out" "$meta"
    if [[ "$include_static" == 1 ]];then rm -rf -- "$static";fi
    if [[ "$include_graph" == 1 ]];then rm -rf -- "$graph";fi
    if [[ "$include_sensitive" == 1 ]];then rm -rf -- "$sensitive";fi
    if [[ "$prove_ledger" == 1 ]];then rm -rf -- "$ledgerProof";fi
  fi
  exit "$code"
}
trap cleanup EXIT
owner=baseline_fixture_owner
db=baseline_reference_fixture
pw="$(openssl rand -hex 32)"
printf '%s\n' "$pw" > "$rootdir/baseline-password"
"$pg/initdb" -D "$rootdir/baseline-pgdata" --username="$owner" --pwfile="$rootdir/baseline-password" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --encoding=UTF8 --locale=C >/dev/null
rm -- "$rootdir/baseline-password"
"$pg/pg_ctl" -D "$rootdir/baseline-pgdata" -l "$rootdir/baseline-pg.log" -o "-h 127.0.0.1 -p 5432 -k $rootdir -c max_locks_per_transaction=4096 -c shared_buffers=128MB -c max_connections=30" -w -t 45 start >/dev/null
PGPASSWORD="$pw" "$pg/createdb" -h 127.0.0.1 -p 5432 -U "$owner" "$db"
export NODE_ENV=test OXSTEED_APP_MODE=standard
export DATABASE_SSL_ALLOW_PLAINTEXT=true DATABASE_SSL_REQUIRE_TLS=false
export ENCRYPTION_KEY="$(openssl rand -hex 32)" OXSTEED_BLIND_INDEX_KEY="$(openssl rand -hex 32)"
export DATABASE_URL="postgresql://$owner:$pw@127.0.0.1:5432/$db?sslmode=disable"
export MIGRATION_DATABASE_URL="$DATABASE_URL"
psql_fixture(){ PGPASSWORD="$pw" "$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5432 -U "$owner" -d "$db" "$@"; }
fixture_start="$(psql_fixture -c 'SELECT clock_timestamp()')"
replay_start_month="$(psql_fixture -c "SELECT to_char(date_trunc('month',now()),'YYYY_MM')")"
cutoff=20261229125300_practice_account_sandbox.sql
# EXACT deployed historical runner, twice; no SQL concatenation or fake
# markers. Future appended migrations intentionally not part of this epoch.
if [[ "$prove_ledger" == 1 ]];then
 # Genuine old runner partial cutoff, not fabricated markers. Private
 # synthetic ledger rows compared completely (IDs/timestamps/status/hash),
 # only proof digests/counts ever uploaded.
 "$node_bin" server/migrate.js --through 20261227054400_customer_policy_acceptance_ip_proof.sql > "$rootdir/baseline-migrate-prefix.log" 2>&1
 psql_fixture -c "SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]'::jsonb) FROM _migrations m" > "$rootdir/ledger-prefix.json"
fi
"$node_bin" server/migrate.js --through "$cutoff" > "$rootdir/baseline-migrate-first.log" 2>&1
if [[ "$prove_ledger" == 1 ]];then
 psql_fixture -c "SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]'::jsonb) FROM _migrations m" > "$rootdir/ledger-resumed.json"
fi
"$node_bin" server/migrate.js --through "$cutoff" > "$rootdir/baseline-migrate-repeat.log" 2>&1
if [[ "$prove_ledger" == 1 ]];then
 psql_fixture -c "SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]'::jsonb) FROM _migrations m" > "$rootdir/ledger-repeat.json"
 "$node_bin" scripts/migration-baseline-existing-ledger.cjs --verify "$rootdir/ledger-prefix.json" "$rootdir/ledger-resumed.json" "$rootdir/ledger-repeat.json" "$ledgerProof/existing-ledger-evidence.json"
fi

# Actual historical markers include SHA256, status and filename. No
# backdating/marker generation; evidence is produced only by migrate.js.
psql_fixture -c "SELECT coalesce(jsonb_agg(jsonb_build_object('filename',filename,'status',status,'checksum',checksum) ORDER BY filename),'[]'::jsonb) FROM _migrations" > "$out/ledger.json"
# Schema-only dump from fresh synthetic database (never owner production).
# Keep ownership/ACL in output; role metadata is separately captured.
PGPASSWORD="$pw" "$pg/pg_dump" --schema-only --no-password --lock-wait-timeout=5s -h 127.0.0.1 -p 5432 -U "$owner" -d "$db" > "$out/schema.sql"
# The 760 historical migration is calendar-relative. Bind the genuine
# source replay month before/after capture; crossing midnight into a new
# month during either exact legacy run refuses instead of guessing.
replay_end_month="$(psql_fixture -c "SELECT to_char(date_trunc('month',now()),'YYYY_MM')")"
[[ "$replay_start_month" =~ ^20[0-9]{2}_(0[1-9]|1[0-2])$ && "$replay_start_month" == "$replay_end_month" ]]
printf '{"version":1,"replayStartMonth":"%s","replayEndMonth":"%s"}\n' "$replay_start_month" "$replay_end_month" > "$out/job-revision-window.json"
# Metadata only; no rolpassword, DSNs, runtime keys or raw application rows.
psql_fixture -f scripts/migration-baseline-reference-catalog.sql > "$out/catalog.json"
# Inventory seed candidates by exact row count + ordered SHA256 of canonical
# row JSON in this *synthetic* database. Never export rows. Timestamps,
# generated IDs etc may differ across replays: a mismatch is not waived.
psql_fixture -f scripts/migration-baseline-reference-seeds.sql > "$out/seed-candidates.ndjson"
fixture_end="$(psql_fixture -c 'SELECT clock_timestamp()')"
psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-seed-stage-one.sql > "$meta/seed-stage-one.json"
psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-seed-stage-two.sql > "$meta/seed-stage-two.json"
"$node_bin" scripts/migration-baseline-static-catalog.cjs --projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$meta/static-catalog-projection.json"
psql_fixture -f scripts/migration-baseline-sequence-state.sql > "$meta/sequence-state.ndjson"
psql_fixture -f scripts/migration-baseline-mv-state.sql > "$meta/mv-state.ndjson"
"$node_bin" scripts/migration-baseline-reference-evidence.cjs --capture "$out"
if [[ "$include_static" == 1 ]]; then
 # Owner-approved table/column-scoped, static nonpersonal synthetic data
 # only. Approval is not production access or baseline activation.
 "$node_bin" scripts/migration-baseline-static-catalog.cjs --export-sql | psql_fixture > "$static/static-catalog.sql"
 "$node_bin" scripts/migration-baseline-static-catalog.cjs --projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$static/projection.json"
 "$node_bin" scripts/migration-baseline-static-catalog.cjs --ownership-sql | psql_fixture > "$static/owned-sequences.ndjson"
 "$node_bin" scripts/migration-baseline-static-catalog.cjs --verify-export "$static" "$meta/sequence-state.ndjson" "$out/reference-evidence.json"
fi
if [[ "$include_graph" == 1 ]]; then
 if ! "$node_bin" scripts/migration-baseline-static-graph.cjs --export-sql | psql_fixture > "$graph/graph-catalog.sql" 2>"$rootdir/graph-export.log";then echo 'static graph source-only field or export preflight refused' >&2;exit 1;fi
 "$node_bin" scripts/migration-baseline-static-graph.cjs --reference-projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$graph/projection.json"
 "$node_bin" scripts/migration-baseline-static-graph.cjs --verify-export "$graph" "$out/reference-evidence.json"
fi
if [[ "$include_sensitive" == 1 ]]; then
 # No raw system identities/password values, runbook/audit values, or
 # operational source rows in stdout or artifacts. Queries return metadata.
 if ! "$node_bin" scripts/migration-baseline-system-seeds.cjs --metadata-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$sensitive/system-reference.json" 2>"$rootdir/system-metadata.log";then echo 'reserved system metadata query failed' >&2;exit 1;fi
 if ! psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-operational-reference-seeds.sql > "$sensitive/operational-reference.json" 2>"$rootdir/operational-metadata.log";then echo 'operational source metadata query failed' >&2;exit 1;fi
 python3 scripts/migration-baseline-catalog-history.py --repo "$repo" --reference-projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$sensitive/catalog-history.json"
 if ! psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" -f scripts/migration-baseline-source-policy-seeds.sql > "$sensitive/source-policy-reference.json" 2>"$rootdir/policy-metadata.log";then echo 'source policy metadata query failed' >&2;exit 1;fi
 "$node_bin" scripts/migration-baseline-static-graph.cjs --reference-projection-sql | psql_fixture -v fixture_start="$fixture_start" -v fixture_end="$fixture_end" > "$sensitive/graph-projection.json"
 psql_fixture -f scripts/migration-baseline-user-safe-field-shape.sql > "$sensitive/user-safe-field-shape.json"
 "$node_bin" scripts/migration-baseline-sensitive-reference.cjs --verify "$sensitive"
fi
complete=1
printf 'Synthetic reference captured; baseline NOT activated or operationally approved.\n'
