# Credit audit archive verification: source-only, hard-off

The reviewed source is d127eb410d777b72ad2925a43e6719427fca8164. This
complements `docs/encryption-credit-audit-jsonb-retirement-blocker.md`:
it tests recovery of exact input bytes, not a rewritten audit history.

## Invariant and blocker

Migration 467 computes SHA-256 over predecessor, event identity, timestamp,
and PostgreSQL's exact JSONB projection, including before_state, after_state,
metadata and the original named event fields. Migration 624 removes the prior
no-op rules; the raising append-only trigger prohibits UPDATE and DELETE.
The integrity job recomputes both event hash and predecessor. External anchor
service verifies the original stored head ID/hash/range count (with separate
admin audit and ledger evidence). Re-encrypting the canonical columns in place,
rehashing a chain, or replacing historical anchors is impermissible. An
encrypted archive alone does not reduce plaintext exposure in current rows.

Actual admin DTOs and card-recovery readers rely on structured historical
before/after/metadata fields; direct SQL-trigger and application writers bypass
the shared compliance helper. Do not infer permission to replace their data,
remove historical fields, alter notifications, or retire a DEK solely from
a cryptographic test.

## Bounded proof

The detached proof codec uses existing explicit wrapped jsonb-purpose v2
AES-GCM with AAD binding event ID, existing event hash, format and individual
field. It encrypts exact PG jsonb::text strings, never parses JSON numbers
through JavaScript. SQL NULL is distinct from the string "null" (JSON null).
All three fields must be independently authenticated; ciphertext swapping,
malformed data, legacy or unconfigured keyring, wrong event/hash/field and
missing historical key refuse. The test-only key adapter rejects bootstrap
active keys and duplicate material, and proves KEK rewrap/retained old DEK
without changing the immutable ciphertext. This is not permission to retire
the old DEK; disappearance makes recovery fail.

The native fixture replays exact archived 421 audit table, 467 hash trigger
and 624 rule removals in a fresh socket-only PostgreSQL 16 instance with
synthetic FK stubs. It creates two synthetic historical events (including
large exact numerics, Unicode, SQL NULL and JSON null), seals all three data
fields, recovers them, constructs an ephemeral composite using exact typed
JSONB expressions, and recomputes the original hash using the **actual**
database hash function. It also checks reconstructed fields independently,
because hash JSONB projection can treat distinct SQL/JSON nulls equivalently.
The actual integrity-job query reports zero predecessor/hash mismatches.
Actual append-only guards reject historical UPDATE and DELETE. An unrelated
new event does not change the historical stored head/count checked using
the source anchor-query contract. No external anchor copy is created,
queried, verified or replaced.

## Limitations and deployment gates

All five runtime gates are literal false. Only tests can access the fixture
codec. The codec does not authorize an archive read or attest that caller
input is canonical PG text. The prospective production archive would require
an independently authorized reader selecting the exact event and typed
PG values, independently verifying chain/anchor proof, bounded complete
historical census, immutable archive manifest, durable storage and restore
evidence, access controls and retention policy, and lawful handling of all
remaining originals and backups. A versioned prospective event format needs
all callers and downstream DTO/notification/exports reviewed before rollout.
A history retirement design must prove original verifier/anchor continuity
over retained canonical evidence without rewriting history, with independent
retention and recovery approval. No production data, raw keys, provider,
migration, runtime reader or retention change is included here.

Run both source tests and native proof in protected hosted CI:
```sh
node --test server/staging/credit-audit-archive/contract.test.cjs
CREDIT_AUDIT_ARCHIVE_NATIVE_PG_BIN=/usr/lib/postgresql/16/bin \
 node --test server/staging/credit-audit-archive/native-verifier.test.cjs
```
