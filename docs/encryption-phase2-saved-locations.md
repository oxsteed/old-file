# Phase 2 saved-location address and private-text encryption

## Scope and release boundary

Four fields in public.customer_saved_locations: address (S2, address phase),
label (S3), entry_instructions (S3, may contain a gate code), and private_notes
(S2, owner's text). The associated preset, visibility, archive/default flags,
timestamps and identifiers remain as before. No raw field is searched; no
blind index is added. The original plaintext columns remain frozen registry
debt. This is not a claim that other addresses, contact data, booking copies
or unrelated entry instructions are encrypted.

The additive migration adds four ciphertext fields, two optional-presence
bits and a closed envelope version. Existing rows get no fabricated marker.
All three source gates are literally false, without any request/environment
override. The current application remains compatible until a separately
reviewed writer deployment, backfill and read-cutover decision.

## One writer, scope and exact value handling

The actual customer address controller calls the table's single writer helper
for both insert and update. Existing legacy validation and COALESCE semantics
remain, including null vs empty optional data; no provider or payment calls.
New staged writes allocate the actual UUID, bind AES-GCM through existing
keyring with purpose address, column and composite owner/row identity, preserve
the exact retained plaintext and authenticate persisted ciphertext before
committing. Old rows must either be genuinely unclassified or authenticate
and agree with the original fields; corruption cannot silently overwrite
existing protected content. A strict staged update reads only ciphertext
and markers before constructing its dual-write.

Optional strings store authenticated presence: every staged optional field
has a ciphertext, including an encrypted one-byte null sentinel. A mutable
boolean alone can never change a non-null value into null, and empty string
round-trips distinctly. Native canonical base64url validation and a bounded
envelope reject malformed/tampered input. Newly enabled modes require a
separate explicit wrapped KEK, nonbootstrap active address DEK, and no
legacy-key reuse. No secret is logged.

The old default-switch writes were separate operations: two concurrent
requests could each unset the other's default. The new writer keeps insert or
update and default clearing in one transaction and takes the same existing
owner-row lock before any address edit or sweep. It changes no membership or
delegation authority. The synthetic proof tests the actual SQL and one-default
behavior; true multi-connection concurrency remains for protected regression/
isolated rehearsal. Delete remains exact id + user scope.

Owner list uses the exact prior owner, archived-row parameter and ordering.
Delegate list uses the existing live household permission and shared,
non-archived scope, rechecks grant in strict mode, and does not even project
private note ciphertext or its marker. No storage metadata, user/owner
binding, or ciphertext enters either response.

## Owner proof/rotation only

The dedicated owner batch is source-off, with no production command or
scheduler. It accepts exact owner UUID, bounded 1..500 rows and UUID keyset
cursor; verify uses a read-only repeatable-read transaction and returns only
counts, key ID and continuation. Apply/rotate acquire owner then exact row
locks and compare authenticated values against the retained legacy row;
only ciphertext/markers are changed. Malformed, wrong-row, wrong-owner and
mismatched values are invalid, never guessed from plaintext. Rotation
authenticates the original, reseals under current address generation,
verifies the persisted values and retains plaintext. The generic id-only
keyring sweeper cannot attest this composite binding; use the dedicated
proof/rotation after separately reviewed source enablement. A page or empty
owner result is never global coverage: record complete owner enumeration
and every page, eliminate missing/corrupt/retired warnings, verify writer
coverage and representative scale, then approve strict reads separately.
No production database, data, keys, sweeps, activation or drops performed.

## Evidence

Actual isolated PostgreSQL-compatible schema, migration twice, staged
dual-write, null/empty distinction, authenticated presence, exact scope,
one-default behavior, wrong owner refusal, fresh and old keys, bounded
proof/rotation, corrupt transplanted blob refusal, and delegate projection
passed. Existing historical encryption count and related workforce/delegation
tests also passed. Registry on isolated base: 20,759 columns, 51 encrypted,
5,613 retained plaintext-debt, 263 hashed, 550 JSONB; four additive protected
columns, three operational markers, no removed plaintext debt. Reconcile
independent staged batch counts on integration rather than weaken the ratchet.

## Current-source readiness correction (07ea800e)

The isolated native PG16 fixture showed a previously unguarded bridge
case: a legacy writer can change required plaintext without changing the
ciphertext envelope shape. A strict edit previously trusted ciphertext and
could silently overwrite the newer retained value. Strict and staged
writes now authenticate the complete retained-row parity before any
mutation, and verify both persisted representations before commit. The
legacy OFF path and DTO semantics are unchanged. This is bridge integrity,
not permanent authorization to read retained plaintext after retirement.

Strict owner/delegate reads require the exact current address-key
generation in the fields they are authorized to receive. They explicitly
check the SQL-scoped owner binding; shared reads still never project or
decrypt private notes. Dedicated explicit wrapped key validation rejects
bootstrap active address keys, KEK/legacy material reuse, duplicate DEKs,
noncanonical wrapped-key encodings and malformed text. An authenticated
retired generation is eligible only for the bounded owner rotation; it is
not strict-read readiness. A missing or corrupt key/scope fails closed.
No new field, grant or schema migration is added.

The owner-only full-table verifier is separately gated OFF. It uses
read-only repeatable read with row_security=off (filtered roles fail
instead of falsely attesting an empty view), exact public schema, PK/owner
FK, validated envelope-check presence, protected column names/types/
nullability, bounded field lengths, UUID keyset pagination and an extra-row
exhaustion witness. It includes every owner and retained archived row and
returns only counts, current key ID and complete/ready statuses. A single
owner's exact page or a truncated global proof is not full success.
The bounded per-owner maintenance retains its internal row-ID continuation;
apply/rotate require the dual-write source gate and a separate owner
maintenance gate. A verify-only role need not have UPDATE privileges.
Repair needs UPDATE on ciphertext/markers and the parent users row lock;
the synthetic test grants UPDATE(id) on users solely to exercise that lock,
not as a recommended live privilege. Review an audited narrow lock procedure
or operator arrangement before granting live repair access. Do not grant
a general users-update capability by default.

The native fixture applies canonical location and household delegation
migrations, then encryption migration twice, uses separate non-superuser
app, verify, repair and filtered logins, actual owner CRUD/list and actual
household delegation lookup plus scope middleware inside the handler (not
a synthetic permission answer). It proves shared-only/nonarchived projection
and no private notes, denied wrong household/scope/owner writes, revoke
between first read and second scope check, expired grant, exact UUID AAD,
nullable vs empty, missing/retired/corrupt refusal, old-writer mismatch
rollback, exact current rewrap, archived full census and bounded exhaustion,
temp shadow resistance and RLS/constraint drift refusal. The authenticated
actor is injected, and external providers are isolated. Mounted HTTP
authentication/browser acceptance, post-recheck serialization of access
revocation, and multi-client concurrency are not proven.

Activation prerequisites remain actual schema/migration and envelope
constraint definition checks (name and validation alone are not body
integrity proof); exact ACLs and owner-listed runtime/writer scope; verified
keyring/recovery with retained generations; old writer drain (the existing
schema has no trigger tying raw address edits to successor updates); dual
writer release before bounded owner maintenance; epoch-complete current
census before strict reads and separately reviewed final plaintext retirement.
No production data, keys, permissions, flags or deployment changed.

Local focused run: all three suites passed (five tests passed, one optional
PGlite test skipped). The required native socket-only PG16 integration
passed, with the actual canonical migrations/route handlers and separate
role logins. Protected CI runs the non-skipping native suite.
