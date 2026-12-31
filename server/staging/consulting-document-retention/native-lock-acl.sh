#!/usr/bin/env bash
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PG=${CONSULTING_DOCUMENT_NATIVE_PG_BIN:?provide exact disposable PostgreSQL 16 binary directory}
[[ "$PG" = /* && "$("$PG/postgres" --version)" == *" 16."* ]]
T=$(mktemp -d /tmp/ox-consult-doc-pg.XXXXXX);chmod 700 "$T";mkdir "$T/socket"
cleanup(){ "$PG/pg_ctl" -D "$T/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$T"; }
trap cleanup EXIT
unset DATABASE_URL PGURI PGSERVICE PGSERVICEFILE PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGOPTIONS
export LC_ALL=C
"$PG/initdb" -D "$T/data" --no-locale --auth=trust >"$T/init.log"
"$PG/pg_ctl" -D "$T/data" -l "$T/pg.log" -o "-h '' -k $T/socket -p 55432 -c unix_socket_permissions=0700" -w start >/dev/null
p(){ "$PG/psql" -X -h "$T/socket" -p 55432 -d postgres -v ON_ERROR_STOP=1 "$@"; }
p <<'SQL' >/dev/null
CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL,is_active boolean NOT NULL,deleted_at timestamptz);
CREATE TABLE consulting_sessions(id bigint PRIMARY KEY,user_id uuid REFERENCES users,consultant_assigned_id uuid REFERENCES users,status text);
CREATE TABLE consulting_deliverables(id bigint PRIMARY KEY,session_id bigint REFERENCES consulting_sessions ON DELETE CASCADE);
INSERT INTO users VALUES ('11111111-1111-4111-8111-111111111111','customer',true,NULL),('22222222-2222-4222-8222-222222222222','helper',true,NULL),('33333333-3333-4333-8333-333333333333','customer',true,NULL);
INSERT INTO consulting_sessions VALUES (1,'11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','active'),(2,'33333333-3333-4333-8333-333333333333',NULL,'active');
INSERT INTO consulting_deliverables VALUES (4,1),(5,2);
CREATE ROLE stage_restricted LOGIN;
SQL
# Exact canonical document table DDL from archived migration, not a mock.
awk '/^CREATE TABLE IF NOT EXISTS consulting_deliverable_documents /{f=1} f {print} f && /^\);$/{exit}' "$HERE/../../migrations/20261121172700_group10_slice_e_deliver.sql" >"$T/document.sql"
test -s "$T/document.sql";p -f "$T/document.sql" >/dev/null
p -f "$HERE/schema.sql" >/dev/null
A=11111111-1111-4111-8111-111111111111
B=22222222-2222-4222-8222-222222222222
C=33333333-3333-4333-8333-333333333333
ID=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
ID2=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb
K=consulting-deliverables/private/4/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf
K2=consulting-deliverables/private/4/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.pdf
declare -a denies=()
deny(){ if p -c "$1" >"$T/deny.log" 2>&1; then echo 'Unexpected proof success' >&2;exit 1;fi; }
reserve(){ p -c "SELECT consulting_document_retention_stage.reserve_source('$1',1,4,'$2','$3',repeat('a',64),5,'shared')" >/dev/null; }
commit(){ p -c "SELECT consulting_document_retention_stage.commit_metadata('$1','$2','$3','fixture.pdf','application/pdf')" >/dev/null; }
# A caller cannot reserve another session, other actor, or key namespace.
deny "SELECT consulting_document_retention_stage.reserve_source('$K',2,4,'$A','$ID',repeat('a',64),5,'shared')"
deny "SELECT consulting_document_retention_stage.reserve_source('$K',1,4,'$C','$ID',repeat('a',64),5,'shared')"
deny "SELECT consulting_document_retention_stage.reserve_source('consulting-deliverables/private/5/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf',1,4,'$A','$ID',repeat('a',64),5,'shared')"
deny "SET ROLE stage_restricted; SELECT consulting_document_retention_stage.reserve_source('$K',1,4,'$A','$ID',repeat('a',64),5,'shared')"
reserve "$K" "$A" "$ID"
deny "SELECT consulting_document_retention_stage.reserve_source('$K',1,4,'$A','$ID2',repeat('a',64),5,'shared')"
deny "SELECT consulting_document_retention_stage.commit_metadata('$K','$ID','$C','fixture.pdf','application/pdf')"
# Unknown response: commit has happened; replay fails, no provider delete
# function exists and durable history remains.
commit "$K" "$ID" "$A"
deny "SELECT consulting_document_retention_stage.commit_metadata('$K','$ID','$A','fixture.pdf','application/pdf')"
test "$(p -qAt -c "SELECT count(*) FROM consulting_deliverable_documents WHERE id='$ID' AND storage_key='$K'")" = 1
test "$(p -qAt -c "SELECT count(*) FROM consulting_document_retention_stage.reservations WHERE storage_key='$K' AND state='committed'")" = 1
# A new reservation from the current consultant does not authorize a future
# metadata write once assignment or archive changes.
reserve "$K2" "$B" "$ID2"
p -c "UPDATE consulting_sessions SET consultant_assigned_id='$C' WHERE id=1" >/dev/null
deny "SELECT consulting_document_retention_stage.commit_metadata('$K2','$ID2','$B','fixture.pdf','application/pdf')"
p -c "UPDATE consulting_sessions SET consultant_assigned_id='$B',status='archived' WHERE id=1" >/dev/null
deny "SELECT consulting_document_retention_stage.commit_metadata('$K2','$ID2','$B','fixture.pdf','application/pdf')"
p -c "UPDATE consulting_sessions SET status='active' WHERE id=1" >/dev/null
# Actual native lock proof: stage uses current parent share locks which
# serialize archive/reassignment with the commit transaction.
p <<SQL >"$T/writer.log" 2>&1 &
BEGIN;
SELECT consulting_document_retention_stage.commit_metadata('$K2','$ID2','$B','fixture.pdf','application/pdf');
\echo LOCKED
SELECT pg_sleep(3);
COMMIT;
SQL
writer=$!
for _ in {1..100}; do grep -q '^LOCKED$' "$T/writer.log" && break;sleep .05;done
grep -q '^LOCKED$' "$T/writer.log"
if p -v VERBOSITY=verbose -c "SET lock_timeout='150ms';UPDATE consulting_sessions SET status='archived' WHERE id=1" >"$T/lock.log" 2>&1;then echo 'Unexpected parent change during commit' >&2;exit 1;fi
grep -q '55P03' "$T/lock.log";wait "$writer"
p -c "DELETE FROM consulting_sessions WHERE id=1" >/dev/null
test "$(p -qAt -c "SELECT count(*) FROM consulting_deliverable_documents")" = 0
test "$(p -qAt -c "SELECT count(*) FROM consulting_document_retention_stage.reservations WHERE state='committed'")" = 2
deny "SET ROLE stage_restricted; DELETE FROM consulting_document_retention_stage.reservations"
echo 'Native PG16 proof: wrong scope/actor/key/replay denied; parent lock verified; committed reservation survives parent cascade; restricted mutation denied.'
