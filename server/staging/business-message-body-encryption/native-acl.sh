#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C
HERE=$(cd "$(dirname "$0")" && pwd); SERVER=$(cd "$HERE/../.." && pwd)
T=$(mktemp -d); cleanup(){ pg_ctl -D "$T/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$T"; }; trap cleanup EXIT
mkdir "$T/socket"
initdb --no-locale -A trust -D "$T/db" >/dev/null
pg_ctl -D "$T/db" -l "$T/postgres.log" -o "-h '' -k '$T/socket' -p 55432" -w start >/dev/null
export PGHOST="$T/socket" PGPORT=55432 PGDATABASE=postgres
P=(psql -X --no-psqlrc -v ON_ERROR_STOP=1 -Atq)
U=00000000-0000-4000-8000-000000000111; C=00000000-0000-4000-8000-000000000222; M=00000000-0000-4000-8000-000000000333
"${P[@]}" -c "CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id integer PRIMARY KEY);CREATE TABLE conversations(id uuid PRIMARY KEY);CREATE TABLE messages(id uuid PRIMARY KEY);CREATE ROLE business_writer LOGIN;CREATE ROLE unrelated LOGIN;"
for f in 219_business_messaging.sql 233_business_conversation_legacy_link.sql 541_business_message_idempotency.sql; do "${P[@]}" -f "$SERVER/migrations/$f"; done
"${P[@]}" -f "$HERE/schema.sql"
"${P[@]}" -c "INSERT INTO users VALUES('$U');INSERT INTO businesses VALUES(1),(2);INSERT INTO business_conversations(id,business_id,conversation_type,created_by_id) VALUES('$C',1,'team','$U');INSERT INTO business_messages(id,conversation_id,sender_id,sender_type,content) VALUES('$M','$C','$U','team_member','synthetic');INSERT INTO business_message_body_private VALUES('$M','v2.fixture');GRANT SELECT,UPDATE ON business_messages,business_conversations TO business_writer;"
deny(){ if "${P[@]}" -U "$1" -v VERBOSITY=verbose -c "$2" >"$T/deny.log" 2>&1; then echo 'unexpected native permission success';exit 1;fi;grep -q "$3" "$T/deny.log"; }
deny business_writer 'SELECT * FROM business_message_body_private' 42501
deny unrelated "INSERT INTO business_message_body_private VALUES('$M','v2.fake')" 42501
deny business_writer 'SELECT invalidate_business_message_body_private()' 42501
deny business_writer 'SELECT invalidate_business_message_parent_private()' 42501
"${P[@]}" -U business_writer -c "UPDATE business_messages SET updated_at=NOW() WHERE id='$M';"
test "$("${P[@]}" -c 'SELECT count(*) FROM business_message_body_private')" = 1
# Capture transaction locks the exact parent before message. A concurrent
# reparent cannot change the AAD scope; body edits similarly serialize.
(
 "${P[@]}" -c "BEGIN;SELECT id FROM business_conversations WHERE id='$C' FOR SHARE;SELECT id FROM business_messages WHERE id='$M' FOR UPDATE;SELECT pg_sleep(4);COMMIT;" >"$T/lock.log"
) &
H=$!
for i in $(seq 1 30);do if test "$("${P[@]}" -c "SELECT count(*) FROM pg_stat_activity WHERE wait_event='PgSleep' AND query LIKE 'BEGIN;SELECT id FROM business_conversations%'")" = 1;then break;fi;sleep .1;done
deny business_writer "SET lock_timeout='200ms';UPDATE business_conversations SET business_id=2 WHERE id='$C'" 55P03
deny business_writer "SET lock_timeout='200ms';UPDATE business_messages SET content='changed' WHERE id='$M'" 55P03
wait "$H"
"${P[@]}" -U business_writer -c "UPDATE business_conversations SET business_id=2 WHERE id='$C';"
test "$("${P[@]}" -c 'SELECT count(*) FROM business_message_body_private')" = 0
"${P[@]}" -c "INSERT INTO business_message_body_private VALUES('$M','v2.fixture');"
"${P[@]}" -U business_writer -c "UPDATE business_messages SET content='changed' WHERE id='$M';"
test "$("${P[@]}" -c 'SELECT count(*) FROM business_message_body_private')" = 0
echo 'PASS native separate restricted LOGINs, direct ACL and parent/body lock/invalidation'

# Strict thread path holds parent FOR UPDATE before page/latest message
# FOR SHARE. Real old insert FK, assignment update and body mutation are
# all blocked while application auth/receipt is pending.
"${P[@]}" -c "GRANT INSERT ON business_messages TO business_writer;"
(
 "${P[@]}" -c "BEGIN;SELECT bc.id FROM business_conversations bc WHERE bc.id='$C' AND bc.business_id=2 FOR UPDATE OF bc;SELECT bm.id FROM business_messages bm WHERE bm.conversation_id='$C' AND bm.deleted_at IS NULL ORDER BY bm.created_at DESC,bm.id DESC LIMIT 1 FOR SHARE OF bm;SELECT pg_sleep(4);COMMIT;" >"$T/reader.log"
) &
H=$!
for i in $(seq 1 30);do if test "$("${P[@]}" -c "SELECT count(*) FROM pg_stat_activity WHERE wait_event='PgSleep' AND query LIKE 'BEGIN;SELECT bc.id FROM business_conversations%'")" = 1;then break;fi;sleep .1;done
deny business_writer "SET lock_timeout='200ms';UPDATE business_conversations SET assigned_to_user_id='$U' WHERE id='$C'" 55P03
deny business_writer "SET lock_timeout='200ms';UPDATE business_messages SET content='second change' WHERE id='$M'" 55P03
deny business_writer "SET lock_timeout='200ms';INSERT INTO business_messages(conversation_id,sender_id,sender_type,content) VALUES('$C','$U','team_member','uncommitted synthetic delivery')" 55P03
wait "$H"
echo 'PASS native strict parent/page locks prevent concurrent reassign, edit and new FK-bound message'
