#!/usr/bin/env bash
# Native synthetic-only PG15/16, no host DB URL, data mount or network.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n "${QUOTE_INDEX_TEST_NATIVE_BIN:-}" ]]; then
  # Explicitly selected local PostgreSQL binaries, a new private Unix socket,
  # no TCP listener and a clean env. Never attach to an installed service.
  native_bin="$(cd "$QUOTE_INDEX_TEST_NATIVE_BIN" && pwd -P)"
  case "$("$native_bin/postgres" --version)" in
    "postgres (PostgreSQL) 15."*|"postgres (PostgreSQL) 16."*) ;;
    *) echo 'Refusing unsupported native PostgreSQL major' >&2; exit 1;;
  esac
  fixture_root="$(mktemp -d /tmp/ox-quote-index-native.XXXXXX)"
  mkdir -m 700 "$fixture_root/socket"
  cleanup() {
    env -i LC_ALL=C PATH="$native_bin:/usr/bin:/bin" HOME="$fixture_root" \
      "$native_bin/pg_ctl" -D "$fixture_root/data" -m immediate -w stop >/dev/null 2>&1 || true
    rm -rf -- "$fixture_root"
  }
  trap cleanup EXIT
  env -i LC_ALL=C PATH="$native_bin:/usr/bin:/bin" HOME="$fixture_root" \
    "$native_bin/initdb" -D "$fixture_root/data" -U postgres -A trust --no-locale -E UTF8 >/dev/null
  fixture_port=$((20000 + $$ % 30000))
  if ! env -i LC_ALL=C PATH="$native_bin:/usr/bin:/bin" HOME="$fixture_root" \
    "$native_bin/pg_ctl" -D "$fixture_root/data" -l "$fixture_root/server.log" \
      -o "-c listen_addresses='' -c unix_socket_directories='$fixture_root/socket' -c unix_socket_permissions=0700 -p $fixture_port -c max_connections=10 -c shared_buffers=16MB" -w start >/dev/null; then
    cat "$fixture_root/server.log" >&2
    exit 1
  fi
  dex() {
    local binary="$1"; shift
    env -i LC_ALL=C PATH="$native_bin:/usr/bin:/bin" HOME="$fixture_root" PGHOST="$fixture_root/socket" \
      PGPORT="$fixture_port" PGUSER=postgres PGDATABASE=postgres "$native_bin/$binary" "$@"
  }
  archive_dir="$fixture_root"
else
  context="${QUOTE_INDEX_TEST_DOCKER_CONTEXT:-colima}"
  host="$(docker context inspect "$context" --format '{{.Endpoints.docker.Host}}')"
  case "$host" in unix://*) ;; *) echo 'Refusing non-local Docker context' >&2; exit 1;; esac
  image=postgres:15-alpine
  docker --context "$context" image inspect "$image" >/dev/null
  name="oxsteed-quote-index-fixture-$(date +%s)-$$"
  cid="$(docker --context "$context" run --pull=never --rm -d --network none --name "$name" \
    --label oxsteed.quote-index-fixture=true -e POSTGRES_PASSWORD=fixture "$image")"
  cleanup() {
    if [[ "$(docker --context "$context" inspect --format '{{index .Config.Labels "oxsteed.quote-index-fixture"}}' "$cid" 2>/dev/null || true)" == true ]]; then
      docker --context "$context" stop "$cid" >/dev/null || true
    fi
  }
  trap cleanup EXIT
  for _ in $(seq 1 60); do
    if docker --context "$context" exec "$cid" pg_isready -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  dex() { docker --context "$context" exec -i "$cid" "$@"; }
  archive_dir=/tmp
fi
psql_fixture() { dex psql -X -q -v ON_ERROR_STOP=1 -U postgres "$@"; }
scalar() { psql_fixture -Atc "$1"; }
printf 'Fixture server %s, listen_addresses=%s\n' "$(scalar 'SHOW server_version')" "$(scalar 'SHOW listen_addresses')"
if [[ -n "${QUOTE_INDEX_TEST_NATIVE_BIN:-}" && -n "$(scalar 'SHOW listen_addresses')" ]]; then echo 'Refusing listening native fixture' >&2; exit 1; fi
repair() { psql_fixture -v apply=repair-quote-reference-created-index -v expected_rows="$1" -f - < scripts/repair-quote-reference-created-index.sql; }
reject() {
  local expected="$1"; shift
  local output
  if output="$("$@" 2>&1)"; then echo "Unexpected success: $expected" >&2; exit 1; fi
  if [[ "$output" != *"$expected"* ]]; then printf 'Wrong failure: %s\n' "$output" >&2; exit 1; fi
  printf 'PASS refusal: %s\n' "$expected"
}
assert_equal() { [[ "$1" == "$2" ]] || { printf 'Unexpected fixture result: %s / %s\n' "$1" "$2" >&2; exit 1; }; }
index_oid() { scalar "SELECT 'public.idx_quote_requests_public_reference_created'::regclass::oid"; }
second_opclass() {
 scalar "SELECT o.opcname FROM pg_index i JOIN pg_opclass o ON o.oid=i.indclass[1]
   WHERE i.indexrelid='public.idx_quote_requests_public_reference_created'::regclass"
}
outgoing() { scalar "SELECT count(*) FROM pg_depend WHERE classid='pg_class'::regclass AND objid='public.idx_quote_requests_public_reference_created'::regclass"; }
full_tuple() {
 scalar "SELECT id||':'||ctid::text||':'||xmin::text||':'||encode(sha256(convert_to(row_to_json(q)::text,'UTF8')),'hex')
   FROM public.quote_requests q ORDER BY id"
}
corrupt_fixture_catalog() {
 # ONLY this disposable local fixture. Native ALTER TYPE does not produce
 # the observed corruption; simulate the exact damaged source metadata.
 psql_fixture <<'SQL'
UPDATE pg_index SET indclass=(indclass[0]::text || ' ' ||
 (SELECT oid FROM pg_opclass WHERE opcname='timestamp_ops'
   AND opcmethod=(SELECT oid FROM pg_am WHERE amname='btree'))::text)::oidvector
WHERE indexrelid='public.idx_quote_requests_public_reference_created'::regclass;
DELETE FROM pg_depend WHERE classid='pg_class'::regclass AND objid='public.idx_quote_requests_public_reference_created'::regclass;
SQL
}
psql_fixture <<'SQL'
CREATE TABLE public.quote_requests(id bigint PRIMARY KEY,public_reference varchar(40) NOT NULL,
  created_at timestamp NOT NULL,extra text,metadata json);
INSERT INTO public.quote_requests VALUES
  (1,'DQ-SYNTHETIC-ONE','2025-10-01 09:00:00','fixture 1','{"same":1,"same":2}'),
  (9007199254740993,'DQ-SYNTHETIC-TWO','2025-11-02 01:00:00',NULL,'{"fixture":true}'),
  (3,'DQ-SYNTHETIC-THREE','2025-11-02 01:00:00','fixture 3',NULL);
CREATE INDEX idx_quote_requests_public_reference_created ON public.quote_requests(public_reference,created_at DESC);
ALTER TABLE public.quote_requests ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC';
SQL
assert_equal "$(second_opclass)" timestamptz_ops
assert_equal "$(outgoing)" 2
echo 'PASS ordinary ALTER TYPE recreates correct default opclass'
baseline="$(full_tuple)"
reject unexpected_quote_reference_index repair 3
reject explicit_repair_apply_required psql_fixture -f - < scripts/repair-quote-reference-created-index.sql

corrupt_fixture_catalog
old_oid="$(index_oid)"
assert_equal "$(second_opclass)" timestamp_ops
assert_equal "$(outgoing)" 0
assert_equal "$(scalar "SELECT pg_get_indexdef('public.idx_quote_requests_public_reference_created'::regclass)")" \
 'CREATE INDEX idx_quote_requests_public_reference_created ON public.quote_requests USING btree (public_reference, created_at timestamp_ops DESC)'
assert_equal "$(full_tuple)" "$baseline"
echo 'PASS exact anomaly reproduced without modifying heap'
dex pg_dump -U postgres -Fc -t public.quote_requests -f "$archive_dir/fixture-damaged.dump" postgres
dex createdb -U postgres damaged_restore
reject 'operator class "timestamp_ops" does not accept data type timestamp with time zone' dex pg_restore -U postgres --exit-on-error -d damaged_restore "$archive_dir/fixture-damaged.dump"
reject quote_repair_row_count_mismatch repair 2
reject expected_rows_required psql_fixture -v apply=repair-quote-reference-created-index -f - < scripts/repair-quote-reference-created-index.sql

# An unrelated metadata difference, or a different second-column ordering,
# must not be normalized by a targeted operator repair.
psql_fixture -c "COMMENT ON INDEX public.idx_quote_requests_public_reference_created IS 'fixture comment'"
reject unexpected_quote_reference_index repair 3
psql_fixture -c 'COMMENT ON INDEX public.idx_quote_requests_public_reference_created IS NULL'
psql_fixture -c "UPDATE pg_index SET indoption='0 1'::int2vector WHERE indexrelid='public.idx_quote_requests_public_reference_created'::regclass"
reject unexpected_quote_reference_index repair 3
psql_fixture -c "UPDATE pg_index SET indoption='0 3'::int2vector WHERE indexrelid='public.idx_quote_requests_public_reference_created'::regclass"

# Prove transactional rollback even after replacement creation/drop/rename.
forced_abort() {
 sed "/^COMMIT;/i\\
DO \\$\\$ BEGIN RAISE EXCEPTION 'fixture_abort_after_rebuild'; END \\$\\$;" scripts/repair-quote-reference-created-index.sql |
 psql_fixture -v apply=repair-quote-reference-created-index -v expected_rows=3 -f -
}
reject fixture_abort_after_rebuild forced_abort
assert_equal "$(index_oid)" "$old_oid"
assert_equal "$(second_opclass)" timestamp_ops
assert_equal "$(outgoing)" 0
assert_equal "$(full_tuple)" "$baseline"
assert_equal "$(scalar "SELECT to_regclass('public.idx_quote_requests_public_reference_created_repair') IS NULL")" t
echo 'PASS rollback protects original index and all tuples'

report="$(repair 3)"
[[ "$report" == *'"all_rows_unchanged" : true'* && "$report" == *'"rows_preserved" : 3'* ]]
[[ "$(index_oid)" != "$old_oid" ]]
assert_equal "$(second_opclass)" timestamptz_ops
assert_equal "$(outgoing)" 2
assert_equal "$(full_tuple)" "$baseline"
assert_equal "$(scalar "SELECT pg_get_indexdef('public.idx_quote_requests_public_reference_created'::regclass)")" \
 'CREATE INDEX idx_quote_requests_public_reference_created ON public.quote_requests USING btree (public_reference, created_at DESC)'
echo 'PASS exact replacement, all fields and physical tuples unchanged'
reject unexpected_quote_reference_index repair 3

dex pg_dump -U postgres -Fc -t public.quote_requests -f "$archive_dir/fixture-corrected.dump" postgres
dex createdb -U postgres corrected_restore
dex pg_restore -U postgres --exit-on-error -d corrected_restore "$archive_dir/fixture-corrected.dump"
rows_restored="$(psql_fixture -d corrected_restore -Atc "SELECT count(*) FROM public.quote_requests")"
assert_equal "$rows_restored" 3
checksum_sql="SELECT encode(sha256(convert_to(string_agg(row_to_json(q)::text,',' ORDER BY id),'UTF8')),'hex') FROM public.quote_requests q"
assert_equal "$(psql_fixture -d corrected_restore -Atc "$checksum_sql")" "$(scalar "$checksum_sql")"
echo 'PASS strict native pg_dump/pg_restore round trip after repair'
