#!/usr/bin/env bash
set -euo pipefail
# Disposable native PG16, no listener, credentials, provider objects or
# actual keyring. AEAD/byte parity is separately exercised in contract.test.
HERE=$(cd "$(dirname "$0")" && pwd)
S=$(mktemp -d "${TMPDIR:-/tmp}/ox-support-attachment-pg.XXXXXX")
chmod 700 "$S"; mkdir "$S/socket"
cleanup(){ pg_ctl -D "$S/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$S"; }
trap cleanup EXIT
export LC_ALL=C
unset DATABASE_URL PGURI PGSERVICE PGSERVICEFILE PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGOPTIONS
initdb -D "$S/data" --no-locale --auth=trust >"$S/init.log"
if ! pg_ctl -D "$S/data" -l "$S/pg.log" -o "-h '' -k $S/socket -p 55432" -w start >/dev/null; then tail -30 "$S/pg.log" >&2; exit 1; fi
p(){ psql -X -h "$S/socket" -p 55432 -d postgres -v ON_ERROR_STOP=1 "$@"; }
p <<'SQL' >/dev/null
CREATE TABLE users(id uuid PRIMARY KEY);
CREATE TABLE businesses(id integer PRIMARY KEY);
CREATE TABLE support_agents(id uuid PRIMARY KEY);
SQL
for name in 139_support_conversations.sql 378_public_support_guest_chat.sql 391_support_conversation_reviews_edits.sql 397_support_message_redaction.sql 403_support_conversation_channels.sql 408_support_conversation_message_retention.sql 779_storage_deletion_queue.sql; do
  p -f "$HERE/../../migrations/$name" >/dev/null
done
p -f "$HERE/schema.sql" >/dev/null
p <<'SQL' >/dev/null
CREATE ROLE fixture_attach_writer LOGIN NOSUPERUSER;
CREATE ROLE fixture_attach_reader LOGIN NOSUPERUSER;
GRANT SELECT,UPDATE ON public.support_conversation_messages TO fixture_attach_writer;
INSERT INTO businesses VALUES(1);
INSERT INTO support_conversations(id,business_id,subject,customer_id) VALUES('11111111-1111-4111-8111-111111111111',1,'synthetic',NULL);
INSERT INTO support_conversation_messages(id,conversation_id,sender_id,content,attachment_url,attachment_name)
VALUES ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111',NULL,'synthetic','https://fixture.invalid/signed?exp=1','fixture.pdf'),
       ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',NULL,'synthetic','https://fixture.invalid/signed?exp=2','fixture.pdf');
INSERT INTO storage_deletion_queue(storage_key,reason,not_before)
VALUES('private/encrypted-support-conversation-attachments/'||repeat('b',64)||'.enc','support-conversation-attachment-shadow-staged',NOW()+interval '24 hours');
INSERT INTO support_conversation_attachment_envelopes VALUES
('22222222-2222-4222-8222-222222222222','support-conversations/'||repeat('a',32)||'.pdf','private/encrypted-support-conversation-attachments/'||repeat('b',64)||'.enc',repeat('1',64),repeat('2',64),12,'application/pdf',2,'support-conversation-attachment-v2');
SQL
for role in fixture_attach_writer fixture_attach_reader; do
  test "$(p -U "$role" -Atc 'SELECT current_user')" = "$role"
  test "$(p -U "$role" -Atc "SELECT has_table_privilege(current_user,'public.support_conversation_attachment_envelopes','SELECT')")" = f
  test "$(p -U "$role" -Atc "SELECT has_function_privilege(current_user,'public.invalidate_support_conversation_attachment_shadow()','EXECUTE')")" = f
  test "$(p -U "$role" -Atc "SELECT has_table_privilege(current_user,'public.storage_deletion_queue','INSERT')")" = f
  if p -U "$role" -v VERBOSITY=verbose -c 'SELECT * FROM public.support_conversation_attachment_envelopes' >"$S/deny.log" 2>&1; then echo Unexpected shadow read >&2; exit 1; fi
  grep -q '42501' "$S/deny.log"
  if p -U "$role" -v VERBOSITY=verbose -c "INSERT INTO public.support_conversation_attachment_envelopes SELECT * FROM public.support_conversation_attachment_envelopes" >"$S/deny.log" 2>&1; then echo Unexpected shadow write >&2; exit 1; fi
  grep -q '42501' "$S/deny.log"
done
p -U fixture_attach_writer -c "UPDATE support_conversation_messages SET status='read',content='edited' WHERE id='22222222-2222-4222-8222-222222222222'" >/dev/null
test "$(p -Atc 'SELECT count(*) FROM support_conversation_attachment_envelopes')" = 1
p -U fixture_attach_writer -c "UPDATE support_conversation_messages SET attachment_url=NULL,redacted_at=NOW() WHERE id='22222222-2222-4222-8222-222222222222'" >/dev/null
test "$(p -Atc 'SELECT count(*) FROM support_conversation_attachment_envelopes')" = 0
test "$(p -Atc "SELECT count(*) FROM storage_deletion_queue WHERE reason='support-conversation-attachment-shadow-invalidated'")" = 1
# Real stage lock order, then competing canonical writer must wait. After
# commit canonical removal atomically queues shadow without direct grants.
p -c "INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES('private/encrypted-support-conversation-attachments/'||repeat('d',64)||'.enc','support-conversation-attachment-shadow-staged',NOW()+interval '24 hours')" >/dev/null
p <<'SQL' >"$S/stage.log" 2>&1 &
BEGIN;
SELECT id FROM storage_deletion_queue WHERE storage_key='private/encrypted-support-conversation-attachments/'||repeat('d',64)||'.enc' FOR UPDATE;
SELECT id FROM support_conversation_messages WHERE id='33333333-3333-4333-8333-333333333333' AND redacted_at IS NULL FOR UPDATE;
INSERT INTO support_conversation_attachment_envelopes VALUES
('33333333-3333-4333-8333-333333333333','support-conversations/'||repeat('c',32)||'.pdf','private/encrypted-support-conversation-attachments/'||repeat('d',64)||'.enc',repeat('1',64),repeat('2',64),12,'application/pdf',2,'support-conversation-attachment-v2');
\echo LOCKED
SELECT pg_sleep(4);
COMMIT;
SQL
stager=$!
for _ in {1..50}; do grep -q '^LOCKED$' "$S/stage.log" && break; sleep .05; done
grep -q '^LOCKED$' "$S/stage.log"
if p -U fixture_attach_writer -v VERBOSITY=verbose -c "SET lock_timeout='150ms'; UPDATE support_conversation_messages SET redacted_at=NOW() WHERE id='33333333-3333-4333-8333-333333333333'" >"$S/blocked.log" 2>&1; then echo Unexpected concurrent redaction >&2; exit 1; fi
grep -q '55P03' "$S/blocked.log"
wait "$stager"
p -c "UPDATE storage_deletion_queue SET reason='synthetic_legal_hold' WHERE storage_key='private/encrypted-support-conversation-attachments/'||repeat('d',64)||'.enc'" >/dev/null
if p -U fixture_attach_writer -v VERBOSITY=verbose -c "UPDATE support_conversation_messages SET redacted_at=NOW() WHERE id='33333333-3333-4333-8333-333333333333'" >"$S/hold.log" 2>&1; then echo Unexpected hold overwrite >&2; exit 1; fi
grep -q '23514' "$S/hold.log"
test "$(p -Atc "SELECT count(*) FROM support_conversation_messages WHERE id='33333333-3333-4333-8333-333333333333' AND redacted_at IS NULL")" = 1
test "$(p -Atc "SELECT count(*) FROM storage_deletion_queue WHERE reason='synthetic_legal_hold'")" = 1
# This restoration is disposable synthetic fixture only, not hold release.
p -c "UPDATE storage_deletion_queue SET reason='support-conversation-attachment-shadow-staged' WHERE reason='synthetic_legal_hold'" >/dev/null
p -c "DELETE FROM support_conversations WHERE id='11111111-1111-4111-8111-111111111111'" >/dev/null
test "$(p -Atc 'SELECT count(*) FROM support_conversation_attachment_envelopes')" = 0
test "$(p -Atc "SELECT count(*) FROM storage_deletion_queue WHERE reason='support-conversation-attachment-shadow-invalidated'")" = 2
echo 'Native restricted LOGIN ACL/lock proof: direct shadows denied, status retained, old writer redaction queued, stage/redaction blocked 55P03, hold conflict rollback, parent cascade queues each shadow.'
