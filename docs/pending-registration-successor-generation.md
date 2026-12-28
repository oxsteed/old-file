# Pending registration successor generation (additive, source OFF)

This bounded family is based on actual default
`2dc21e9d6665ffc20da9e220398921102ba3d8d8` and the already landed
blind-index generation foundation. Migration
`20261227051800_pending_registration_successor_indexes.sql` is
additive; it performs no backfill, write to canonical rows, key
configuration, runtime reader/writer switch, provider call or
production action. The owner proof/apply, writer, reader and coverage
gates remain literal OFF. No registration handler is modified.

## Current source and lifecycle contract

The pending-registration table has **no encrypted email or phone
columns** at this exact source. Migration 20261222220000 added the
original HMACs next to existing plaintext, which remains classified
phase2-contact debt. This successor stage proves normalized plaintext
agreement with the independently expected current-root HMAC, exact
row identity and source-state compare-and-swap; it cannot attest
historical row-bound ciphertext, original phone ownership, OTP
knowledge, or identity authorization. A NULL/empty phone has a NULL
index (absence agreement, not cryptographic proof of historic absence).
The historical initial schema specifies NOT NULL phone, but the
original HMAC helper and later data may represent NULL/empty values;
the additive sidecar keeps that distinction without changing parent
nullability or introducing new phone validation.

Current writers/readers and lifecycle:

| Actual source | Existing semantics / successor treatment |
| --- | --- |
| `authController.startRegistration` | General normalized email/phone HMACs inline in standalone INSERT, `ON CONFLICT(email) DO UPDATE` replaces token, password hash, contact fields, intent, mode, OTP state, updated timestamp/expiry. Exact plaintext unique email remains the conflict arbiter. Existing consumed flags are not reset by this UPSERT; no new policy assumed. |
| `helperRegistrationController.startRegistration` | Reads prior helper/null role attempt/lock/cooldown by exact plaintext email, refuses locked, then standalone role-scoped DELETE + INSERT (or historical no-role variants), carries prior lockout, sends OTP after insert, separately records sent timestamp. Both role variants write original HMACs. Existing destructive restart is not silently moved into new semantics. |
| `authController.resumeRegistration` | Exact normalized email lookup `(email_blind_index=$2 OR email=$1) AND expires_at>NOW() ORDER BY updated_at DESC LIMIT 1`, then helper/default_mode-null discriminator rejects after selection. No prefilter of account_created/user_id. OTP lock/expiry/attempt proof remains required. Correct OTP rotates opaque token using exact stored-value CAS without consuming OTP. Draft response excludes password/hash/OTP. |
| General registration accept/resend/verify OTP | Existing bearer-token candidate and expiry/role/attempt checks remain. General verification creates user then deletes draft using token candidates; candidate FK cascade follows that physical removal. |
| Helper pending consent/OTP/verify retry | Existing role/token predicates and row lock remain. Verified helper draft sets user_id, account_created=true, otp_code=NULL, otp_attempts=-1 for idempotent retry. No new sidecar lookup, OTP proof or account authorization. |
| `scheduledDeletionJob` | Existing TTL DELETE of expired physical draft. Candidate FK cascade handles it, and deletion of linked user with FK SET NULL invalidates candidate. No new retention period. |
| `encryptionRotationSweeper` | Existing missing-only old-index writer selects rows if either old index NULL, recomputes both from plaintext, CAS only id/email/phone. It can overwrite a pre-existing unknown non-null hash when the other is missing, and legitimate nullable phone can remain in its missing-only result. Not a complete root proof or candidate writer. Remains unchanged and blocked for successor activation. |

Exact plaintext `UNIQUE(email)` (migration 128) is case-sensitive;
historic case/spacing variants may have equal normalized HMAC, and
phones may be shared. Adding normalized candidate uniqueness would
change existing conflicts and selection behavior. Both candidate
indexes are deliberately nonunique. Do not exclude helper drafts
before current selector ordering: a newest helper draft can shadow
an older general candidate, then be rejected by the existing
post-selection discriminator. Likewise, an account_created/linked
draft that was subsequently UPSERTed to a general mode may remain
selectable until expiry; this stage does not silently change that
legacy behavior. It reports lifecycle and ambiguous flags as counts,
not a claim of eligibility or more restrictive policy.

## Private derivative, expiry and exact source proof

The candidate belongs to one **physical** draft via a primary/FK
registration ID, public generation marker and two HMAC-only
columns. No raw token, OTP, password hash, contact plaintext, copied
identity/role/expiry fields or extra bearer authority is stored or
read by the proof. Separate table avoids exposing hashes to current
`SELECT *` draft consumers. No public table privileges granted.
The parent guard locks a real row with non-null existing email
HMAC; it checks structural shape, not cryptographic authenticity.
The narrowly scoped definer AFTER trigger invalidates on exact
contact, original HMAC, lookup ordering timestamp, expiry timestamp,
role/mode, account-created flag, linked user or identity change,
including values rewritten by a BEFORE trigger. Physical draft
deletion cascades. OTP and bearer token rotation do not by themselves
invalidate contact equality or authorize candidate access.

Coverage is over every physical retained draft, including expired,
consumed and helper rows. This avoids changing the legacy order or
scope, and retains candidate HMACs for no longer than their existing
parent/old HMAC. Passage of wall clock expiry alone does not require
a new contact HMAC; proof distinguishes expired/unexpired rows at a
consistent snapshot, and existing TTL deletion cascades. The
candidate sidecar has no product reader, and no authority to extend
expiry or permit a consumed draft to resume.

The proof accepts an explicitly expected generation/key probe
record, not runtime discovery or inferred permission. It checks
the existing root and candidate generation through the already
reviewed foundation. One repeatable-read read-only snapshot
scans bounded UUID keyset pages and whole-table/unexpired/sidecar
counts. It authenticates every persisted normalized email/phone
against the verified current-root HMAC before considering candidate
coverage. Unknown/missing/stale non-null hashes, unknown candidate
generation, mismatching candidate HMAC, invalid source, missing
guards, unique scope drift, incomplete scan or missing physical
sidecar are never claimed ready. Empty physical snapshot is valid
only with exact zero census/guards (pending TTL tables can have
zero rows); no synthetic report turns on any activation gate.
Proof reports aggregate counts, guard bits and fixed-public-text
probes only. It never returns registration IDs, stored hash, contact,
token, OTP or password. It explicitly reports
`encryptedSourceAuthenticated:false` and
`sourceAssurance:normalized-plaintext-current-root-hmac-only`.

The inert test-only CAS verifies exact previously authenticated
current-source contact, old HMACs, lookup timestamps carried as
lossless database text, role/mode, consumed and link state while
locking the parent. It inserts only an absent sidecar; a concurrent
insert or source change cannot be overwritten. Existing unknown
generation/mismatching hashes remain untouched. Old writer changes
invalidate candidate after a successful CAS. The operative production
apply method throws; no live connection or owner operational writer
exists in this checkpoint.

## Explicit writer blockers and safe future sequence

Writer coverage remains **false**. A post-write hook alone on the
general UPSERT is unsafe: the source statement overwrites the
old HMACs before the candidacy proof could examine them. Even a
transaction plus SELECT FOR UPDATE precheck is not sufficient for a
previously absent exact email row: there is no row to lock, and a
concurrent INSERT could give the legacy ON CONFLICT path a previously
unknown HMAC to replace. A future separately reviewed candidate-only
general writer must execute in one pinned transaction with an
independently authenticated expected current root. For a present row,
lock and verify exact old source pair and all lookup scope; update
only that row under full exact source CAS and original plaintext
conflict semantics. For an absent row, use INSERT with ON CONFLICT
DO NOTHING returning id; if an insert races, abort/retry from an
independently authenticated locked row, never blindly use the old
ON CONFLICT DO UPDATE against it. Maintain original side effects and
response/OTP/decoy behavior; do not infer new permission from
account_created or role. The successor hook must run after source
mutation/invalidation in the same transaction, and exact candidate
source proof must fail closed before commit. Neither branch may add a
normalized uniqueness constraint.

The helper restart has separate prior lock/cooldown state read and
destructive DELETE/INSERT, including a compatibility no-role branch.
A safe candidate path must preserve exactly the allowed role/null
scope, lock prior exact draft state, prevent lockout/attempt races,
not delete any unknown non-null old-root evidence automatically,
and keep the email provider call after a durable commit. Failed
candidate writes must not consume a prior draft or issue a code.
No broad transaction that wraps the provider or changes old OTP
authorization is approved here. The legacy missing-only sweeper
cannot act as candidate owner proof, cannot infer historical roots,
and must not rewrite unknown non-null hashes on the new path.

Before any successor scope activation: separately prove all actual
canonical writer paths, reconcile every current-root authenticated
physical row with the complete bounded absent-only CAS and a fresh
whole snapshot, preserve old root for other global families and
unknown evidence, prove same-fleet schema/ACL/invalidation, and
independently review exact resume and helper/OTP/expiry/authorization
semantics. Source contact field encryption (row-bound authenticated
ciphertext) is still named debt and requires its own approved build;
this stage never claims to supply it or supplies a basis to drop
plaintext.

## Verification

Actual SQL tests on isolated PGlite and native PostgreSQL 16 verify
idempotent additive schema, no old data changes, complete/bounded
root/sidecar proof, case-fold collisions and shared/nullable phone,
scope/lifecycle counts, exact timestamps/source CAS, unknown old and
candidate hashes refusal, existing uniqueness/no extra normalized
uniqueness, restricted legacy writer invalidation without sidecar
permissions, ownerless rejection, TTL and linked-account cascade,
guard-disable detection, and native separate-connection concurrent
CAS/source-writer race. The actual legacy resume entrypoint is
executed against disposable SQL with sidecar installed, proving OTP
failure counts, current token rotation, plaintext fallback in presence
of stale old HMAC (still a proof blocker), helper selection ordering,
consumed-general legacy scope, expiry, no leaked candidate metadata,
and no candidate queries or provider calls. No production data,
secret, provider, configuration, root setting, writer/read activation
or sweep is involved.
