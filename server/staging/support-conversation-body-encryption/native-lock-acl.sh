#!/usr/bin/env bash
set -euo pipefail
# Native PostgreSQL disposable socket-only fixture; no application config,
# no external database, no keyring or actual body bytes.
HERE=$(cd "$(dirname "$0")" && pwd)
S=$(mktemp -d "${TMPDIR:-/tmp}/ox-support-body-pg.XXXXXX")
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
for name in 139_support_conversations.sql 378_public_support_guest_chat.sql 391_support_conversation_reviews_edits.sql 397_support_message_redaction.sql 403_support_conversation_channels.sql 408_support_conversation_message_retention.sql; do
  p -f "$HERE/../../migrations/$name" >/dev/null
done
p -f "$HERE/schema.sql" >/dev/null
p <<'SQL' >/dev/null
CREATE ROLE fixture_support_writer LOGIN NOSUPERUSER;
CREATE ROLE fixture_support_reader LOGIN NOSUPERUSER;
GRANT SELECT,UPDATE ON public.support_conversation_messages TO fixture_support_writer;
INSERT INTO businesses VALUES(1);
INSERT INTO support_conversations(id,business_id,subject,customer_id) VALUES('11111111-1111-4111-8111-111111111111',1,'synthetic',NULL);
INSERT INTO support_conversation_messages(id,conversation_id,sender_id,content)
VALUES ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111',NULL,'synthetic body');
-- These dummy ciphertext strings exercise only the staged relational ACL
-- and trigger contract. Actual AEAD is proven by contract.test.cjs.
INSERT INTO support_conversation_body_envelopes VALUES('22222222-2222-4222-8222-222222222222','v2.synthetic',NULL,false,2);
SQL
for role in fixture_support_writer fixture_support_reader; do
  test "$(p -U "$role" -Atc 'SELECT current_user')" = "$role"
  test "$(p -U "$role" -Atc "SELECT has_table_privilege(current_user,'public.support_conversation_body_envelopes','SELECT')")" = f
  test "$(p -U "$role" -Atc "SELECT has_function_privilege(current_user,'public.invalidate_support_conversation_body_shadow()','EXECUTE')")" = f
  if p -U "$role" -v VERBOSITY=verbose -c 'SELECT * FROM public.support_conversation_body_envelopes' >"$S/denied.log" 2>&1; then echo 'Unexpected shadow read' >&2; exit 1; fi
  grep -q '42501' "$S/denied.log"
  if p -U "$role" -v VERBOSITY=verbose -c "INSERT INTO public.support_conversation_body_envelopes VALUES('22222222-2222-4222-8222-222222222222','v2.synthetic',NULL,false,2)" >"$S/denied.log" 2>&1; then echo 'Unexpected shadow write' >&2; exit 1; fi
  grep -q '42501' "$S/denied.log"
done
p -U fixture_support_writer -c "UPDATE public.support_conversation_messages SET status='read' WHERE id='22222222-2222-4222-8222-222222222222'" >/dev/null
test "$(p -Atc 'SELECT count(*) FROM public.support_conversation_body_envelopes')" = 1
p -U fixture_support_writer -c "UPDATE public.support_conversation_messages SET content='synthetic revised',edit_count=1,edited_at=NOW() WHERE id='22222222-2222-4222-8222-222222222222'" >/dev/null
test "$(p -Atc 'SELECT count(*) FROM public.support_conversation_body_envelopes')" = 0

# Exact canonical row lock used by staging blocks an old canonical writer
# while the sidecar is being written; after commit the old writer deletes
# the sidecar through the narrow definer trigger, without sidecar grants.
p <<'SQL' >"$S/stager.log" 2>&1 &
BEGIN;
SELECT id FROM public.support_conversation_messages WHERE id='22222222-2222-4222-8222-222222222222' AND conversation_id='11111111-1111-4111-8111-111111111111' AND redacted_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE;
INSERT INTO public.support_conversation_body_envelopes VALUES('22222222-2222-4222-8222-222222222222','v2.synthetic',NULL,false,2);
\echo LOCKED
SELECT pg_sleep(4);
COMMIT;
SQL
stager=$!
for _ in {1..50}; do grep -q '^LOCKED$' "$S/stager.log" && break; sleep .05; done
grep -q '^LOCKED$' "$S/stager.log"
if p -U fixture_support_writer -v VERBOSITY=verbose -c "SET lock_timeout='150ms'; UPDATE public.support_conversation_messages SET content='redacted',redacted_at=NOW() WHERE id='22222222-2222-4222-8222-222222222222'" >"$S/blocked.log" 2>&1; then echo 'Unexpected concurrent redaction' >&2; exit 1; fi
grep -q '55P03' "$S/blocked.log"
wait "$stager"
p -U fixture_support_writer -c "UPDATE public.support_conversation_messages SET original_content=content,content='redacted',redacted_at=NOW() WHERE id='22222222-2222-4222-8222-222222222222'" >/dev/null
test "$(p -Atc 'SELECT count(*) FROM public.support_conversation_body_envelopes')" = 0
if p -v VERBOSITY=verbose -c "INSERT INTO public.support_conversation_body_envelopes VALUES('22222222-2222-4222-8222-222222222222','v2.synthetic','v2.synthetic',true,2)" >"$S/denied.log" 2>&1; then echo 'Unexpected redacted shadow revival' >&2; exit 1; fi
grep -q '23514' "$S/denied.log"
echo 'Native ACL/lock proof: separate restricted LOGINs denied direct shadow read/write; canonical status preserved, edit/redaction invalidate; concurrent redaction blocked until staging commits; revived shadow denied.'
