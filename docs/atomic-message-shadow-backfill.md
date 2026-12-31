# Ten-family atomic message shadow coordinator (source-only)

This is a **disposable fixture-only** implementation of the bounded, all-family
one-transaction shape. The public live entry is unconditional refusal. It does
not confer actual owner authority, access live data, generate real keys,
activate message reads/writes, or erase plaintext. No real operator adapter
is implemented. A successful synthetic test does not approve a production run.

## Scope

The immutable family allowlist is:

| Original table | Derived shadow |
|---|---|
| messages | message_content_envelopes |
| message_edit_history | message_edit_history_envelopes |
| scheduled_messages | scheduled_message_content_envelopes |
| message_notification_outbox | message_notification_outbox_envelopes |
| guest_profile_chat_inbound | guest_inbound_body_envelopes |
| chat_message_queue | exact two existing in-place encryption columns |
| guest_profile_chat_messages | exact two existing in-place encryption columns |
| notifications (type=new_message only) | new_message_notification_envelopes |
| restaurant_support_case_messages | exact four existing in-place encryption columns |
| msg_support_transcripts | support_transcript_content_envelopes |

Initial-only: all expected preexisting shadow counts must be zero. No retry,
partial-completion, rekey, legacy fallback, purge/redact operation, omitted
family, owner-driven table name or cursor is accepted. Each family supports
at most 100 original rows (transcripts at most 10); the combined cap is 500
rows and 64 MiB of canonical source-record JSON across the families. The
census counts using bounded probes, rejects inconsistent inline state and
sidecar orphans, and computes per-family SHA-256 over full canonical source
records ordered by primary id, excluding only in-place shadow columns.
The digest and byte totals are **private comparison evidence**, not a public
report or customer-content log. No raw body or row identifier leaves the
coordinator report. Its ten existing owner batch implementations own exact
ciphertext body/AAD, null/empty, scope, retention and active-key checks.
This coordinator admits only an explicit wrapped keyring and pinned active
nonbootstrap messaging key, with distinct KEK and unchanged legacy key. All
existing family stage/read/cutover literals must still be false.

The outbox module lazily resolves its existing runtime notification ACL
inside the live insert function, not at owner tooling import. This keeps the
owner coordinator from accidentally initializing the default application DB
pool via chatThreadAccess; the actual runtime ACL and SQL predicate are
unchanged. The synthetic import test verifies no app DB pool was loaded.

## Exact proof and write transaction

The source-only fixture target is locked to native PostgreSQL 16, socket-only
database `atomic_message_shadow_fixture`, role `fixture`, and a genuinely
disposable private `ox-atomic-message-shadow-*` temp directory with exactly
the expected data/socket subdirectories and explicit pool options. It proves
actual server database, login/current role, no listen address, data directory,
server major, physical backend, no temporary schema and exact migration
catalog hash and permanent base table identities. It does not accept a
generic owner approval flag or substitute an authorization mock. Genuine
production ownership and fencing will require a separately reviewed,
independently authenticated controller.

A previously captured read-only REPEATABLE READ fixture census supplies the
exact complete expected family inventory and source digests. The coordinator
authenticates the actual fixture target before acquiring any write locks.
Begin one SERIALIZABLE transaction, set bounded timeouts, row-security
fail-closed mode, fixed search path/timezone/date style, lock users and the
migration ledger in SHARE mode and all seventeen source/shadow tables in
SHARE ROW EXCLUSIVE, deterministic order. No snapshot-taking proof/census
query precedes those locks. Compare every family against the approved
complete census under the same lock/snapshot. The fixed ten source batch
callbacks borrow the **same checked-out transaction**, never create a nested
commit/connection. A narrow SQL facade admits reviewed SELECT queries plus
only the fixed family sidecar INSERT or exact in-place shadow-only SET.
Nonzero skipped/failed/erased/oversize/missing/rotated/other outcomes, wrong
active key, unknown state or incomplete census abort the entire transaction.

All ten family verify passes run in that same transaction before commit,
with the SQL facade disallowing writes. Force all deferred constraints
before the final source-parity and PostgreSQL per-transaction write counter
checks. Every original record digest must remain identical outside the
allowed inline shadow fields. `pg_stat_xact_user_tables` must show exactly
the expected sidecar inserts/inline updates and no deletes or unexpected
table writes. Actual source body or unrelated trigger mutations rollback.

The local private fixture journal is monotonically fsynced, with exclusive
directory-scoped lock and deterministic operation intent. File mode 0600 and
directory mode 0700, no existing ref overwrite. Its durable
`commit-entering` marker precedes the only COMMIT. After acknowledged commit,
destroy that connection. Open a second physical backend and verify it is
distinct from the original; REPEATABLE READ, same source/shadow locks and
catalog, exact census/source digests and all ten authenticated body checks.
The existing per-family verify methods use locking SELECTs (including FOR
UPDATE); PostgreSQL READ ONLY mode would reject them, so this independent
verify transaction is read-write at the SQL protocol level but its private
facade allows only the existing read statements and transaction statistics
must prove zero mutations. It always rolls back. The journal reaches
`verified` only after the second physical readback completes.

A failure before commit-entry rolls back all staged families and records
`aborted` if rollback is known successful. A failed/ambiguous COMMIT reply,
journal failure after entry, or independent readback failure leaves the
private global lock and journal in a reconciliation-required state. No
automatic replay, new candidate intent or lock deletion after such an
outcome. Even a known rollback cannot overwrite/reuse the same durable
intent. Scope metadata and locks are local synthetic-only; the durable
owner recovery and single-writer fence must remain held across a genuine
prebackfill census, COMMIT boundary, independent readback, encrypted
backup/restore and reconciliation. The fixture is never an installation
procedure.

## Native acceptance

Run on a trusted disposable PG16 fixture, with the already installed
project pg driver and no operational credentials:

```sh
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test LC_ALL=C \
  ATOMIC_MESSAGE_NATIVE_PG_BIN=/usr/lib/postgresql/16/bin \
  node --test server/scripts/atomic-message-shadow.native.test.cjs
```

The protected CI step uses existing hosted native binaries/dependencies.
Seven native tests apply the actual ten message encryption migrations to
synthetic minimal source tables and run the original ten owner functions.
They cover 11 synthetic original rows (all ten families including null
inbound; unrelated notification untouched), real PostgreSQL writer lock
blocking, same serializable physical backend, one COMMIT and second
physical verify; failure in final family rolling back every earlier
stage; exact source count/digest and key gate refusals; immediate source
and deferred unrelated-write trigger rollback; bounded initial-only
inventory; lost COMMIT acknowledgment retaining durable ambiguity; and
same-backend readback refusing success. No live data, production database,
provider, network, actual owner identity, or real key material accessed.
