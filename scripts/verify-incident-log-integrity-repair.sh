#!/usr/bin/env bash
# Native synthetic-only rehearsal: own networkless PG container, no mounts.
set -euo pipefail
cd "$(dirname "$0")/.."
context="${INCIDENT_LOG_TEST_DOCKER_CONTEXT:-colima}"
image="postgres:15-alpine"
host="$(docker context inspect "$context" --format '{{.Endpoints.docker.Host}}')"
case "$host" in unix://*) ;; *) echo 'Refusing non-local Docker context' >&2; exit 1;; esac
docker --context "$context" image inspect "$image" >/dev/null
name="oxsteed-incident-integrity-fixture-$(date +%s)-$$"
cid="$(docker --context "$context" run --pull=never --rm -d --network none --name "$name" \
  --label oxsteed.incident-integrity-fixture=true \
  -e POSTGRES_USER=fixture -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=incident_integrity_fixture "$image")"
cleanup() {
  if [[ "$(docker --context "$context" inspect --format '{{index .Config.Labels "oxsteed.incident-integrity-fixture"}}' "$cid" 2>/dev/null || true)" == true ]]; then
    docker --context "$context" stop "$cid" >/dev/null || true
  fi
}
trap cleanup EXIT
for _ in $(seq 1 60); do
  if docker --context "$context" exec "$cid" pg_isready -h 127.0.0.1 -U fixture -d incident_integrity_fixture >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_fixture() {
  docker --context "$context" exec -i -e PGPASSWORD=fixture "$cid" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U fixture -d incident_integrity_fixture "$@"
}
scalar() { psql_fixture -Atc "$1"; }
expect_equal() {
  local got="$1" want="$2"
  if [[ "$got" != "$want" ]]; then printf 'Expected %s, got %s\n' "$want" "$got" >&2; exit 1; fi
}
repair() { psql_fixture -v apply=repair-incident-integrity -v expected_rows="$1" -v expected_duplicate_groups="$2" -v expected_alias_rows="$3" -v expected_conflict_groups="$4" -v expected_notes="$5" -f - < scripts/repair-incident-log-integrity.sql; }
reject() {
  local expected="$1"; shift
  local output
  if output="$( "$@" 2>&1 )"; then echo "Unexpected repair success: $expected" >&2; exit 1; fi
  if [[ "$output" != *"$expected"* ]]; then printf 'Wrong failure: %s\n' "$output" >&2; exit 1; fi
  printf 'PASS refusal: %s\n' "$expected"
}
psql_fixture -c 'CREATE TABLE users(id uuid PRIMARY KEY)'
for migration in 206_incident_log.sql 412_durable_incident_alerts.sql 413_incident_notification_cooldown.sql 713_incident_investigation_trail.sql; do
  psql_fixture -f - < "server/migrations/$migration"
done
psql_fixture <<'SQL'
ALTER TABLE incident_log ADD COLUMN commander_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN notification_claimed_at timestamptz,
  ADD COLUMN dispatch_lease_token uuid,
  ADD COLUMN dispatch_lease_until timestamptz,
  ADD COLUMN fixture_extra text;
INSERT INTO users VALUES ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
-- Synthetic only: simulate a catalog-valid partial unique index whose heap
-- contains open duplicate keys; no system-catalog writes in repair tool.
UPDATE pg_catalog.pg_index SET indisunique=false
 WHERE indexrelid='public.idx_incident_log_open_dedupe'::regclass;
SQL
psql_fixture <<'SQL'
INSERT INTO incident_log (id,type,severity,message,details,dedupe_key,occurrence_count,last_seen_at,
  created_at,notification_count,notification_claimed_at,last_notified_at,resolved_at,fixture_extra) VALUES
 (9007199254740993,'worker','high','newest message','{"a":1}','fixture-A',6,'2026-01-03','2026-01-01',3,'2026-01-02','2026-01-03',NULL,'newest A'),
 (9007199254740994,'worker','high','older conflicting message','{"a":2}','fixture-A',2,'2026-01-01','2026-01-01',1,NULL,NULL,NULL,'older A'),
 (3,'worker','high','oldest','{"a":3}','fixture-A',7,'2025-12-31','2025-12-31',4,NULL,NULL,NULL,'oldest A'),
 (4,'scheduler','warning','same','{"same":true}','fixture-B',1,'2026-01-03','2026-01-02',0,NULL,NULL,NULL,'tie loser'),
 (5,'scheduler','warning','same','{"same":true}','fixture-B',3,'2026-01-03','2026-01-02',0,NULL,NULL,NULL,'tie winner'),
 (6,'worker','high','closed history','{"closed":true}','fixture-A',8,'2026-01-04','2026-01-02',6,NULL,NULL,'2026-01-05','closed history'),
 (7,'worker','high','no key','{}',NULL,1,'2026-01-05','2026-01-03',0,NULL,NULL,NULL,'null key'),
 (8,'worker','high','other','{}','fixture-other',1,'2026-01-05','2026-01-03',0,NULL,NULL,NULL,'unrelated');
UPDATE incident_log SET acknowledged_at='2026-01-03', acknowledged_by='00000000-0000-0000-0000-000000000001',
 commander_id='00000000-0000-0000-0000-000000000001',
 verified_by='00000000-0000-0000-0000-000000000002',verified_at='2026-01-04',
 resolution_notes='previous note',dispatch_lease_token='00000000-0000-0000-0000-000000000003',dispatch_lease_until='2026-01-05'
 WHERE id=9007199254740994;
INSERT INTO incident_notes (incident_id,author_user_id,note) VALUES
 (9007199254740993,'00000000-0000-0000-0000-000000000001','canonical evidence'),
 (9007199254740994,'00000000-0000-0000-0000-000000000002','archive investigation remains'),
 (4,NULL,'tie loser note retained');
UPDATE pg_catalog.pg_index SET indisunique=true
 WHERE indexrelid='public.idx_incident_log_open_dedupe'::regclass;
CREATE TABLE fixture_original AS SELECT id,to_jsonb(i) original_row FROM public.incident_log i;
CREATE TABLE fixture_notes AS SELECT id,to_jsonb(n) original_row FROM public.incident_notes n;
CREATE TABLE fixture_indexes AS SELECT indexrelid,pg_relation_filenode(indexrelid) filenode
 FROM pg_index WHERE indrelid='public.incident_log'::regclass;
SQL
expect_equal "$(scalar 'SELECT count(*) FROM (SELECT dedupe_key FROM incident_log WHERE resolved_at IS NULL AND dedupe_key IS NOT NULL GROUP BY dedupe_key HAVING count(*)>1)s')" 2
without_apply() { psql_fixture -v expected_rows=8 -v expected_duplicate_groups=2 -v expected_alias_rows=3 -v expected_conflict_groups=1 -v expected_notes=3 -f - < scripts/repair-incident-log-integrity.sql; }
reject explicit_incident_integrity_apply_required without_apply
reject repair_plan_counts_differ repair 8 2 2 1 3
reject repair_plan_counts_differ repair 8 2 3 0 3
reject repair_plan_counts_differ repair 8 2 3 1 2
# Wrong partial predicate or missing notes relationship must fail even with
# the correct heap census (never create a replacement index).
psql_fixture -c "ALTER TABLE incident_notes DROP CONSTRAINT incident_notes_incident_id_fkey"
reject unexpected_incident_catalog repair 8 2 3 1 3
psql_fixture -c "ALTER TABLE incident_notes ADD CONSTRAINT incident_notes_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES incident_log(id) ON DELETE CASCADE"
psql_fixture -c "INSERT INTO incident_log(id,type,severity,message,dedupe_key) VALUES(9,'worker','high','fixture','integrity-duplicate:3')"
reject repair_alias_collision repair 9 2 3 1 3
psql_fixture -c 'DELETE FROM incident_log WHERE id=9'
# Only synthetic corruption setup manipulates uniqueness flags to permit
# guard-test mutations; the production tool never writes system catalogs.
mutate_fixture() {
  psql_fixture -c "UPDATE pg_catalog.pg_index SET indisunique=false WHERE indexrelid='public.idx_incident_log_open_dedupe'::regclass"
  psql_fixture -c "$1"
  psql_fixture -c "UPDATE pg_catalog.pg_index SET indisunique=true WHERE indexrelid='public.idx_incident_log_open_dedupe'::regclass"
}
mutate_fixture "UPDATE incident_log SET details=details||'{\"integrityDuplicate\":{\"forged\":true}}' WHERE id=3"
reject repair_reserved_or_invalid_metadata repair 8 2 3 1 3
mutate_fixture "UPDATE incident_log SET details='{\"a\":3}' WHERE id=3"
mutate_fixture "UPDATE incident_log SET severity='warning' WHERE id=3"
reject repair_conflicting_type_or_severity repair 8 2 3 1 3
mutate_fixture "UPDATE incident_log SET severity='high' WHERE id=3"

# Deliberately alter a nonalias field and a note on UPDATE. Last guard must
# roll the full repair back, including reindex and all investigation details.
psql_fixture <<'SQL'
CREATE FUNCTION fixture_mutate_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.dedupe_key<>OLD.dedupe_key THEN
   NEW.fixture_extra='unexpected modification';
   UPDATE public.incident_notes SET note='unexpected' WHERE incident_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_mutate_evidence BEFORE UPDATE ON incident_log
FOR EACH ROW EXECUTE FUNCTION fixture_mutate_evidence();
SQL
reject repair_evidence_changed repair 8 2 3 1 3
psql_fixture -c 'DROP TRIGGER fixture_mutate_evidence ON incident_log; DROP FUNCTION fixture_mutate_evidence()'
expect_equal "$(scalar 'SELECT count(*) FROM fixture_original b JOIN incident_log i USING(id) WHERE to_jsonb(i)=b.original_row')" 8
expect_equal "$(scalar 'SELECT count(*) FROM fixture_notes b JOIN incident_notes n USING(id) WHERE to_jsonb(n)=b.original_row')" 3
expect_equal "$(scalar "SELECT count(*) FROM fixture_indexes b JOIN pg_index i ON b.indexrelid=i.indexrelid AND b.filenode=pg_relation_filenode(i.indexrelid)")" "$(scalar 'SELECT count(*) FROM fixture_indexes')"

# Actual repair, with a reviewed conflicting content group and retained
# acknowledgement, verification, timestamps, notification counters, note FK,
# partial-index behavior and BIGINT IDs represented exactly in the marker.
output="$(repair 8 2 3 1 3)"
[[ "$output" == *'"rows_preserved" : 8'* && "$output" == *'"notes_preserved" : 3'* && "$output" == *'"remaining_duplicate_open_groups" : 0'* ]]
expect_equal "$(scalar "SELECT count(*) FROM fixture_original b JOIN incident_log i USING(id)
 WHERE to_jsonb(i)=CASE WHEN b.id IN(3,4,9007199254740994) THEN b.original_row||jsonb_build_object(
 'dedupe_key','integrity-duplicate:'||b.id::text,'details',(b.original_row->'details')||
 jsonb_build_object('integrityDuplicate',jsonb_build_object('version',1,'originalDedupeKey',b.original_row->>'dedupe_key',
 'canonicalIncidentId',CASE WHEN b.id=4 THEN '5' ELSE '9007199254740993' END,'aliasIncidentId',b.id::text)))
 ELSE b.original_row END")" 8
expect_equal "$(scalar 'SELECT count(*) FROM fixture_notes b JOIN incident_notes n USING(id) WHERE to_jsonb(n)=b.original_row')" 3
index_count="$(scalar 'SELECT count(*) FROM fixture_indexes')"
expect_equal "$(scalar "SELECT count(*) FROM fixture_indexes b JOIN pg_index i ON b.indexrelid=i.indexrelid AND b.filenode=pg_relation_filenode(i.indexrelid)")" "$((index_count-1))"
expect_equal "$(scalar "SELECT count(*) FROM pg_index WHERE indexrelid='public.idx_incident_log_open_dedupe'::regclass AND indisunique AND indisvalid AND indisready")" 1
if psql_fixture -c "INSERT INTO incident_log(id,type,severity,message,dedupe_key) VALUES(9,'worker','high','fixture','fixture-A')" >/dev/null 2>&1; then
  echo 'Partial unique index allowed duplicate open incident' >&2; exit 1
fi
psql_fixture -c "INSERT INTO incident_log(id,type,severity,message,dedupe_key,resolved_at) VALUES(9,'worker','high','closed','fixture-A',NOW())"
psql_fixture -c "INSERT INTO incident_log(id,type,severity,message,dedupe_key) VALUES(10,'worker','high','unknown',NULL)"
echo 'PASS repaired duplicate open keys without closure, preserved all evidence/notes, rebuilt exact partial index'
