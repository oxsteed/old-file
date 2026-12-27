#!/usr/bin/env bash
# Native synthetic-only rehearsal. Creates its own isolated networkless PG
# container and never reads a host DB URL or mounts any host data.
set -euo pipefail
cd "$(dirname "$0")/.."
context="${BACKUP_LOG_TEST_DOCKER_CONTEXT:-colima}"
image="postgres:15-alpine"
host="$(docker context inspect "$context" --format '{{.Endpoints.docker.Host}}')"
case "$host" in unix://*) ;; *) echo 'Refusing non-local Docker context' >&2; exit 1;; esac
docker --context "$context" image inspect "$image" >/dev/null
name="oxsteed-backup-log-integrity-fixture-$(date +%s)-$$"
cid="$(docker --context "$context" run --pull=never --rm -d --network none --name "$name" \
  --label oxsteed.backup-log-integrity-fixture=true \
  -e POSTGRES_USER=fixture -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=backup_log_integrity_fixture "$image")"
cleanup() {
  if [[ "$(docker --context "$context" inspect --format '{{index .Config.Labels "oxsteed.backup-log-integrity-fixture"}}' "$cid" 2>/dev/null || true)" == true ]]; then
    docker --context "$context" stop "$cid" >/dev/null || true
  fi
}
trap cleanup EXIT
for _ in $(seq 1 60); do
  if docker --context "$context" exec "$cid" pg_isready -h 127.0.0.1 -U fixture -d backup_log_integrity_fixture >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_fixture() {
  docker --context "$context" exec -i -e PGPASSWORD=fixture "$cid" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U fixture -d backup_log_integrity_fixture "$@"
}
scalar() { psql_fixture -Atc "$1"; }
expect_equal() {
  local got="$1" want="$2"
  if [[ "$got" != "$want" ]]; then printf 'Expected %s, got %s\n' "$want" "$got" >&2; exit 1; fi
}
repair() { psql_fixture -v apply=repair-backup-log -v expected_rows="$1" -v expected_duplicate_groups="$2" -v expected_archived_rows="$3" -f - < scripts/repair-backup-log-integrity.sql; }
reject() {
  local expected="$1"; shift
  local output
  if output="$( "$@" 2>&1 )"; then echo "Unexpected repair success: $expected" >&2; exit 1; fi
  if [[ "$output" != *"$expected"* ]]; then printf 'Wrong failure: %s\n' "$output" >&2; exit 1; fi
  printf 'PASS refusal: %s\n' "$expected"
}

# Pre-index restore shape must fail closed: only the exact existing index is
# authorized for the live repair. No attempt to create a missing constraint.
psql_fixture <<'SQL'
CREATE TABLE public.backup_log(id bigint PRIMARY KEY,backup_id varchar(255) NOT NULL,
  success boolean NOT NULL,details jsonb,created_at timestamp,tested_at timestamp,test_result boolean);
INSERT INTO public.backup_log VALUES
  (1,'fixture-X',true,'{"a":1}',NULL,NULL,NULL),
  (2,'fixture-X',true,'{"a":2}',NULL,NULL,NULL);
SQL
reject unexpected_backup_log_catalog repair 2 1 1
expect_equal "$(scalar 'SELECT count(*) FROM public.backup_log')" 2
psql_fixture -c 'DROP TABLE public.backup_log'

# Native migration and exact table shape, with an extra column verifying that
# even attributes not explicitly named in the repair are preserved.
psql_fixture -f - < server/migrations/205_backup_log.sql
psql_fixture <<'SQL'
ALTER TABLE public.backup_log ADD COLUMN fixture_extra text;
-- Synthetic only: simulate a catalog-valid unique index whose heap holds
-- duplicates, without manipulating files or accessing any real database.
-- Disable its uniqueness for seed insert, then restore the metadata flag.
UPDATE pg_catalog.pg_index SET indisunique=false
 WHERE indexrelid='public.backup_log_backup_id_key'::regclass;
SQL
psql_fixture <<'SQL'
INSERT INTO public.backup_log (id,backup_id,success,details,created_at,tested_at,test_result,fixture_extra) VALUES
 (1,'fixture-A',true,'{"a":1}','2026-01-03','2026-02-01',true,'newest A'),
 (2,'fixture-A',true,'{"a":2}','2026-01-01','2026-02-02',true,'older A'),
 (3,'fixture-A',true,'{"a":3}',NULL,NULL,NULL,'null timestamp'),
 (4,'fixture-B',false,'{"b":4}','2026-01-03',NULL,false,'tie loser'),
 (5,'fixture-B',false,'{"b":5}','2026-01-03',NULL,false,'tie winner'),
 (6,'fixture-other',true,'{"untouched":true}','2026-01-02',NULL,NULL,'untouched');
UPDATE pg_catalog.pg_index SET indisunique=true
 WHERE indexrelid='public.backup_log_backup_id_key'::regclass;
CREATE TABLE fixture_original AS SELECT id,to_jsonb(b) original_row FROM public.backup_log b;
CREATE TABLE fixture_indexes AS
 SELECT indexrelid,pg_relation_filenode(indexrelid) filenode
 FROM pg_index WHERE indrelid='public.backup_log'::regclass;
SQL
expect_equal "$(scalar 'SELECT count(*) FROM (SELECT backup_id FROM public.backup_log GROUP BY backup_id HAVING count(*)>1)s')" 2
# Guard failures leave ALL records and the index unchanged.
# The script is read from the host into the fixture psql; use stdin for this check.
without_apply() { psql_fixture -v expected_rows=6 -v expected_duplicate_groups=2 -v expected_archived_rows=3 -f - < scripts/repair-backup-log-integrity.sql; }
reject explicit_repair_apply_required without_apply
reject repair_plan_counts_differ repair 6 2 2
psql_fixture -c "INSERT INTO public.backup_log(id,backup_id,success,details) VALUES (7,'fixture-A:legacy:2',true,'{}')"
reject repair_plan_collision repair 7 2 3
psql_fixture -c 'DELETE FROM public.backup_log WHERE id=7'
# Only the test seed manipulates catalog flags to allow deliberate mutations in
# the synthetic corrupt table. The repair script itself NEVER changes catalogs.
mutate_fixture() {
  psql_fixture -c "UPDATE pg_catalog.pg_index SET indisunique=false WHERE indexrelid='public.backup_log_backup_id_key'::regclass"
  psql_fixture -c "$1"
  psql_fixture -c "UPDATE pg_catalog.pg_index SET indisunique=true WHERE indexrelid='public.backup_log_backup_id_key'::regclass"
}
mutate_fixture "UPDATE public.backup_log SET details=details||'{\"legacyBackupId\":\"already\"}' WHERE id=2"
reject repair_plan_invalid repair 6 2 3
mutate_fixture "UPDATE public.backup_log SET details='{\"a\":2}' WHERE id=2"
mutate_fixture 'UPDATE public.backup_log SET success=false WHERE id=2'
reject repair_conflicting_outcome repair 6 2 3
mutate_fixture 'UPDATE public.backup_log SET success=true WHERE id=2'
# Inject a post-update evidence change to verify transaction-wide rollback,
# including old IDs, full metadata and the reindex operation itself.
psql_fixture <<'SQL'
CREATE FUNCTION fixture_mutate_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.backup_id<>OLD.backup_id THEN NEW.fixture_extra='unexpected change'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fixture_mutate_evidence BEFORE UPDATE ON public.backup_log
FOR EACH ROW EXECUTE FUNCTION fixture_mutate_evidence();
SQL
reject repair_evidence_changed repair 6 2 3
psql_fixture -c 'DROP TRIGGER fixture_mutate_evidence ON public.backup_log; DROP FUNCTION fixture_mutate_evidence()'
expect_equal "$(scalar 'SELECT count(*) FROM fixture_original o JOIN public.backup_log b USING(id) WHERE to_jsonb(b)=o.original_row')" 6
expect_equal "$(scalar "SELECT count(*) FROM pg_index i JOIN fixture_indexes f ON i.indexrelid=f.indexrelid AND pg_relation_filenode(i.indexrelid)=f.filenode WHERE i.indrelid='public.backup_log'::regclass")" 4

# Actual repair against synthetic heap/index disagreement; canonical newest,
# row-id tie ordering, NULL timestamp ordering, full metadata/content, and only
# exact index physically rebuilt. All report values are counts/booleans.
output="$(repair 6 2 3)"
[[ "$output" == *'"rows_preserved" : 6'* && "$output" == *'"remaining_duplicate_groups" : 0'* ]]
expect_equal "$(scalar "SELECT count(*) FROM fixture_original o JOIN public.backup_log b USING(id)
 WHERE to_jsonb(b)=CASE WHEN o.id IN(2,3,4) THEN o.original_row||jsonb_build_object(
 'backup_id',(o.original_row->>'backup_id')||':legacy:'||o.id::text,
 'details',(o.original_row->'details')||jsonb_build_object('legacyBackupId',o.original_row->>'backup_id'))
 ELSE o.original_row END")" 6
expect_equal "$(scalar "SELECT count(*) FROM pg_index i JOIN fixture_indexes f ON i.indexrelid=f.indexrelid AND pg_relation_filenode(i.indexrelid)=f.filenode WHERE i.indrelid='public.backup_log'::regclass")" 3
expect_equal "$(scalar "SELECT count(*) FROM pg_index WHERE indexrelid='public.backup_log_backup_id_key'::regclass AND indisunique AND indisvalid AND indisready")" 1
# Exact unique constraint now rejects a second record with canonical key.
if psql_fixture -c "INSERT INTO public.backup_log(id,backup_id,success) VALUES (9,'fixture-A',true)" >/dev/null 2>&1; then
  echo 'Unique index allowed duplicate after repair' >&2; exit 1
fi
echo 'PASS repaired duplicate heap/index mismatch, preserved full evidence and restored constraint'
# Healthy reindex is permitted only with exact no-duplicate counts.
output="$(repair 6 0 0)"
[[ "$output" == *'"archived_rows" : 0'* && "$output" == *'"unique_index_valid_ready" : true'* ]]
expect_equal "$(scalar 'SELECT count(*) FROM public.backup_log')" 6
echo 'PASS healthy exact zero-duplicate reindex'
