# Users contact successor generation: additive, inactive prerequisite

This is a **bounded source-off stage**, not the users dual-writer, reader
cutover, production sweep, or plaintext retirement. The existing
`OXSTEED_BLIND_INDEX_KEY` and `ENCRYPTION_KEY` fallback behavior remain
unchanged. No new environment wiring, live key, provider call, backup,
production DB connection, or source-gate activation is part of this
change. The independent owner recovery and encrypted restore requirement
still applies.

## Why a sidecar (and why the activation stays OFF)

The additive migration `20261227051400_users_contact_successor_indexes.sql`
creates a sidecar, keyed one-to-one by `users.id`, with a generation ID,
required normalized-email HMAC, and nullable canonical-profile-phone
HMAC. This avoids newly exposing HMAC columns to the many existing
`SELECT * FROM users` and legacy contact serializers. The original
active partial unique email BI and original plaintext unique email
constraint remain; the sidecar enforces email uniqueness **within a
candidate generation** across its nondeleted users. Phone is deliberately
non-unique (shared household/business numbers are legitimate). The
candidate generation marker and typed HMAC columns are additive registry
entries (+2 operational columns, +2 hashed S2 columns); no plaintext-debt
count is reduced.

No production writer uses the sidecar. Its trigger requires and locks the
existing nondeleted, nonpseudonymized, nonfinalized parent with an
existing email ciphertext/index. This is only a structural gate, not
authentication of the content. The absent-sidecar CAS planner verifies
that independently.

An **AFTER UPDATE** trigger on `users` invalidates the entire sidecar
when id, canonical email/phone, old ciphertext/index, deletion status,
pseudonymization, finalization, recovery hash, or internal-domain
classification changes, even if another BEFORE trigger changed an
input field. Physical deletion cascades. A restore cannot recreate
the sidecar implicitly. An unchanged canonical contact on an unrelated
profile update leaves it intact. The trigger has a fixed `pg_catalog`
search path, fully qualified target, table/operation/level guard, and
no public execution privilege; its narrowly scoped definer privilege
lets users-only legacy writer roles invalidate without receiving
direct access to the HMAC sidecar. Deferrable parent FK validation
preserves the old user-ID update path while removing a stale old-ID
sidecar before commit. Neither trigger generates, decrypts or reads a
key. Old writers continue to succeed and can deliberately make the
candidate incomplete; that is safe while the gate is OFF. The actual
deployment's trigger ownership, ACLs and immutable DDL still need
independent review before any future enablement.

## Writer inventory and explicit incomplete gate

The current contact writer helper `userContactColumns()` returns the
current plaintext and authenticated row-bound ciphertext/index, but
each product caller persists its own specific SQL columns. Merely
adding a property to that helper does NOT imply dual-write
coverage. At the reviewed actual-default lineage, the following
product files contain canonical helper call sites that must be
reviewed and transactionally wired in a later stage:

- `models/userModel.js`: account creation.
- `controllers/authController.js`: account creation, profile phone,
  verified pending-email update.
- `controllers/helperRegistrationController.js`: helper onboarding
  create and canonical phone update.
- `controllers/agentOnboardingController.js`: agent account creation.
- `controllers/superAdminController.js`, `superAdminUserController.js`:
  explicit admin creation/update including a dynamic field SET list.
- `controllers/mobileController.js`, `adminSelfSettingsController.js`:
  scoped canonical phone edits.
- `services/adminAccountRequestService.js`,
  `services/lender/inviteService.js`,
  `services/investorInvitationService.js`,
  `services/creditStationsService.js`: account creation paths.
- `services/smsNotificationService.js`,
  `services/adminPhoneVerificationService.js`: verified-number
  writers, retaining last SMS-verified/canonical-phone distinction.
- `security/userContactRestoration.js`: exact approved retained-admin
  contact reconstruction; no new restoration policy.
- `services/encryptionRotationSweeper.js`: current user-contact
  legacy ciphertext/index backfill path.

Additional direct erasure/tombstone writers remain unchanged:
`jobs/scheduledDeletionJob.js`, `models/userModel.js`,
`routes/privacy.js`, `services/privacyRetentionService.js`. Existing
schema triggers derive internal-domain classification, country
confirmation, timestamps, credit risk/identity state and other lifecycle
metadata. Historical migrations contain user seeds/backfills and direct
SQL can alter canonical fields; source-level caller census cannot prove
such future SQL absent. This is why the new DB invalidation trigger
does not depend on the helper or enumerate UPDATE OF columns.

This is an **observed caller inventory**, not a completed writer/read
coverage proof. The later exact cumulative branch must re-inventory
all old and new writer paths, transactions, scripts and SQL triggers,
as well as every direct candidate lookup/alias/projection, role
constraint and erasure/restore operation. Old writer invalidation
ensures incompleteness cannot silently become proof; it does not
replace atomic successor dual-write. Candidate reads, owner scan/apply,
and dual-write gates are all literal OFF; writer coverage is explicitly
false. No normal route or startup calls the new proof module.

## Inert proof and exact CAS

A future independently reviewed owner proof requires a supplied expected
generation/probe report, not inferred permission to create one. The
isolated proof context pins explicit-wrapped current contact DEK and
KEK source along with both old and candidate roots, permits the old
fallback generation where that is the actual existing root, and checks
the fixed public HMAC probes in constant time. Any missing or unknown
key generation fails closed. This proof does not replace the separate
persisted actual user-contact sweep and recovery proof.

The read-only census uses one REPEATABLE READ READ ONLY transaction,
bounded ordered UUID keyset batches and whole-table/sidecar counts. It
includes deleted records to detect a retained sidecar without reading
them as active contacts. Missing/invalid ciphertext, wrong row-ID AAD,
retired/unknown DEK generation, outdated non-null old HMAC, mismatching
plaintext, inconsistent phone null, erased identity, stale internal
classification, wrong successor generation/HMAC, incomplete count, and
disabled trigger/schema guards are separately blocking. It never uses
last verified phone or a guessed historical contact to reconstruct
canonical source. Reports include only complete counts, guard status,
generation IDs and fixed-public-text probes; no actual contact,
ciphertext, stored row HMAC, row ID, key or database URL. A successful
synthetic successor census still returns `ready:false` and
`writerCoverageComplete:false`.

The absent-sidecar CAS seam exists **only under NODE_ENV=test** with
an explicit isolated environment. It checks the exact current row
source, original email hash, ciphertexts, old indexes, classification,
and nondeleted/nonpseudonymized/nonfinalized state while locking the
parent row. There is no overwrite path for any existing successor
record; conflicting or unclassified generations/incorrect HMACs stay
blocked, not automatically repaired. The candidate insert only creates
the sidecar and leaves the original user row byte-for-byte unchanged.
A concurrent canonical writer wins the CAS or invalidates the sidecar
on its own commit. Products, owner tools and runtime have no apply
entrypoint that reaches this test-only seam.

Future dual-writers must use a parent-first transactional write and
then, after source invalidation, persist both successor indexes under
the existing protected uniqueness and current authenticated row scope.
Only independent complete actual proof and protected tests of the
entire newer fleet can support a separately reviewed source release.
Do not infer key rotation, strict reads, plaintext retirement or
historical HMAC evidence deletion from a sidecar proof. The seven
tables / nine-column whole-root migration plan remains
[separately documented](blind-index-generation-foundation.md).

## Verification

Synthetic Jest regression fixtures include actual isolated PostgreSQL
compatible SQL via a disposable PGlite module:
migration idempotence with zero existing-user mutations, active
email uniqueness and shared/null phones, full bounded snapshot counts,
source-gate refusal before any DB access, fixed proof match, wrong
root/AAD/DEK/classification, stale CAS, existing different generation
retention, guard disable detection, erasure/restoration, FK cascade,
unrelated updates and actual BEFORE trigger invalidation. Native
production PostgreSQL role/ACL and deployment controls remain separate
owner checks. The optional fixture module is a test-only dependency,
not a runtime package.

## Bounded writer integration (second, source-disabled checkpoint)

A descendant checkpoint adds a central post-write hook
`finishUserContactSuccessorWrite(client, written, returnedId)` and
places it on the **13 reviewed canonical contact call sites** below.
The hook is a literal source-OFF, synchronous no-op in product
execution; if somebody changes only the dual-write boolean, it fails
closed because the owner-proof provider, complete writer coverage and
activation protocol have *not* been implemented. No environment flag
or request can enable this hook. Neither the existing source writer
nor its old root, schema, lookup, role, email/phone verification logic
or SQL commit boundaries were changed. No new migration is needed.

| Source path | Reviewed insertion point / scope |
| --- | --- |
| authController: verified registration | Existing account + growth/invite transaction, before grant effects. |
| authController: profile phone | After successful profile UPDATE, only when the CASE/COALESCE actually assigns canonical phone; before mode/session changes and existing COMMIT. |
| authController: verified email change | Inside token-locked transaction, only after both sides confirmed and the canonical UPDATE cleared pending tokens; before COMMIT. |
| helperRegistrationController: verification create | Existing explicit transaction, after successful new-user INSERT, before helper-profile/entity/pending registration effects. |
| agentOnboardingController: new user | Existing employer-scoped transaction, only on new user INSERT; no update to an existing matched user's contact. |
| superAdminUserController: create | Existing user-create/attestation transaction, after successful INSERT. |
| superAdminUserController: dynamic edit | Collects exactly the generated tuple for the changed email and/or phone, calls once after the existing dynamic UPDATE with the existing scoped snapshot id. No change for noncontact edits. |
| superAdminController: dynamic profile | Existing scoped transaction, after nonempty RETURNING id, before session invalidation and audit. |
| mobileController: profile phone | Explicit transaction, after nonempty returning row and only for actual canonical phone assignment; before existing COMMIT. |
| adminAccountRequestService: approved create | Existing approval transaction, after INSERT and before audit. |
| lender/inviteService: new invitee | Existing invite transaction, new user branch only, before consumption/grants. |
| investorInvitationService: new invitee | Existing OTP/invite transaction, new user branch only, before admission/grants. |
| creditStationsService: provisional account | Existing provisional-user/PIN transaction, after new user INSERT, before provisional identity/PIN writes. |

The test-only protocol takes an explicitly pinned isolated key context
and matching, independently provided expected generation/keyring
proof. It requires a real enclosing PostgreSQL transaction: SAVEPOINT
fails outside one. It does not start, commit or rollback the caller's
transaction. After the existing source statement, it locks the exact
parent, reads both canonical fields and sidecar, checks the schema
guards, verifies that every touched field equals the writer's actual
generated value/ciphertext/legacy index and authenticates *both* full
canonical fields against row-bound current DEK and old-root HMAC. It
then inserts an absent successor with existing protected uniqueness,
or accepts an already exact verified candidate; an existing unknown
generation or mismatching index, missing/erased parent, malformed
tuple, stale current root, wrong ciphertext AAD or any unexpected
conflict fails closed. No known or unknown sidecar is overwritten.
The parent lock precedes the sidecar trigger lock, and the original
change/invalidation and candidate insertion roll back together on
any failure. The caller must propagate failure to its full rollback;
the helper cannot independently commit or roll back the savepoint and
return success. Public errors reveal no row IDs, hashes, secret or
sensitive data.

An optional disposable PGlite integration explicitly **unmocks the
real transaction helper** (the repository's default shared test
setup intentionally shortcuts transaction boundaries). Two actual
product entrypoints are executed with their real SQL: employer-scoped
agent onboarding and two-token verified email change. This proves
source-OFF query equivalence/no extra DB read, successful synthetic
post-write staging, existing-account preservation, a downstream
constraint failure rolling both representations back, unknown
proof rejection, one-token-only no write, replay rejection, and
token/old generation restoration on a candidate failure. The other
wiring points are source-reviewed and subject to their existing
legacy tests; they are NOT individually certified successor-active.

### Remaining eight canonical helper call sites, plus erasure and fleet gates

- `models/userModel.js` ordinary account creation currently commits
  INSERT before separate consent/profile effects. Needs an explicit
  new source-gated transaction around only the existing source+sidecar
  boundary, preserving historical consent/profile failure semantics.
- `controllers/helperRegistrationController.js` onboarding profile
  uses pool UPDATE then separate helper profile UPSERT. Must preserve
  the authorized role predicate and no-row 404; no false record of
  profile completion when the update missed.
- `controllers/superAdminController.js` direct admin create uses
  standalone INSERT then follow-up effects. Needs targeted same-client
  source+sidecar boundary with no new external action inside it.
- `controllers/adminSelfSettingsController.js` uses a transaction
  only under the separately disabled encrypted-read gate. Legacy mode
  remains a standalone query; successor gate cannot depend on leg2
  read mode. Needs separate safe boundary with self-only scope.
- `services/smsNotificationService.js` verified number and
  `services/adminPhoneVerificationService.js` challenge verification
  currently update challenge state before standalone user update.
  Require separately reviewed atomic challenge-consumption/phone
  mutation/replay semantics. A successor failure must not be
  falsely reported verified or strand a consumed OTP; no weaker
  verification scope.
- `security/userContactRestoration.js` acts while deleted (the
  sidecar intentionally refuses that state). Must stage only after
  approved lifecycle reinstatement inside its enclosing transaction,
  preserving recovery/erasure distinction and all original gates.
- `services/encryptionRotationSweeper.js` active missing-only legacy
  backfill may encounter older non-null roots and does not itself
  prove current-root equality. Needs separately reviewed per-row
  transaction, exact CAS, expected root proof, bounded lock/retry and
  no overwrite of unclassified legacy evidence.

Old erasure, privacy retention, tombstone, physical deletion and
identity lifecycle SQL never needs candidate keys; the existing
invalidation/cascade trigger handles them. A complete census and
trigger/ACL/deployment proof still must cover those, direct migration
or trigger mutations, stale fleet binaries, and canonical reader
paths. **Writer coverage stays false**, including for the staged
thirteen points until each is tested in the exact successor-active
candidate and the outstanding eight paths are resolved. No successor
write, production read, sweep, key provisioning, root change,
plaintext retirement, or activation is included in this checkpoint.

## Narrow autocommit boundaries (third source-disabled checkpoint)

Four of the eight outstanding canonical call sites now have a
source-disabled single-write boundary, for **17 of 21 total staged
canonical helper sites**. The centrally named
`runUserContactSourceWrite(pool, operation, name, options)` calls the
same pool operation when source-OFF; no connection acquisition,
BEGIN, query, or successor generation is added. An existing strict
contact-read transaction is preserved by its independent option.
Changing the literal dual-write flag alone still fails closed before
the source statement; a real proof provider and full source enablement
are not present. Synthetic fixture tests inject the real
`withTransaction` and existing post-write test-only hook, never a
production setting.

- Ordinary user model creation: source INSERT and future candidate
  are inside the narrow boundary. Password hashing/token generation
  remains before it; existing two consent operations and helper
  profile creation remain after it. A candidate failure rolls back
  the user and creates neither consent nor profile. An unrelated
  later consent failure still leaves the committed user (and its
  valid staged candidate), matching the existing source boundary;
  this does not fix or obscure the separate historical partial
  registration consent behavior.
- Helper onboarding phone: same role/capability SQL predicate,
  exact existing row count, no candidate on zero changed rows.
  Candidate failure prevents later profile upsert and false success;
  its historical post-source profile operation remains separate.
- Direct super-admin creation: same duplicate pre-check, role
  validation, canonical INSERT and existing email uniqueness; only
  the INSERT and future candidate share the narrow boundary.
  Existing helper profile creation and best-effort audit remain
  postcommit. No external provider is pulled into the transaction.
- Self-admin profile: uses the new narrow boundary only when
  canonical phone is actually assigned. Existing strict-read
  transaction mode remains independent. The existing no-row contract,
  own-ID scope and omitted-phone behavior stay unchanged.

Disposable PGlite tests execute all four actual entrypoints, with
the real transaction utility unmocked. They verify source-OFF no
candidate query or transaction for legacy writes, success, rollback,
role/duplicate/self scope, omitted phone, independent consent failure
semantics and preservation of prior candidate after proof failure.

Four call sites remain explicitly blocked for further transactional
review, not silently considered covered: general SMS verification,
admin challenge verification, retained admin lifecycle restoration,
and the legacy missing-only sweeper. The first two currently consume
challenge state before canonical source write; merely wrapping their
existing successful UPDATE would strand challenges, and wrapping
all failures would undo invalid-attempt/expiry accounting. They
require a locked challenge success path, exact CAS, committed
failure accounting, and explicit replay/expiry tests. Restoration
must stage only after guarded reinstatement (not while deleted) and
must account for the independent source-disabled strict-read
activation; legacy restore currently does not authenticate retained
contacts. The legacy sweeper may overwrite stale present components
when another component is missing and cannot prove historic roots;
do not turn it into a rotation tool or new owner sweep. Its
successor-ready source path requires strict current-root provenance
and independently reviewed scope/lock/CAS rules. Erasure remains
key-independent. All production gates remain off and the coverage
flag remains false.

## Locked phone-verification candidates (fourth source-disabled checkpoint)

Two additional canonical helper sites now have staged **successor-only
candidate** transaction paths, for 19 of 21 staged sites. The public
verification methods delegate through the new source-OFF dispatcher
`runUserContactVerificationBoundary`. It calls the old verify
function unchanged (the previous source bodies were checked byte for
byte apart from their internal names). There is no provider call,
new transaction or additional database query in source-OFF execution.
Editing only the dual-write gate would still refuse to run. The
candidate function is exercised only when a test injects the real
transaction utility and isolated proof context; no environment or
request activation exists.

The self-service SMS candidate locks the exact nondeleted,
nonpseudonymized, nonfinalized parent first, then locks the matching
user's unconsumed, unexpired OTP rows. It refuses ambiguous matching
live tokens rather than selecting an arbitrary phone. Its consumption
CAS repeats challenge id, owner, phone, token, unverified state and
database clock expiry, and requires exactly one row. Canonical
phone, last verified phone, ciphertext, old-root index and verification
timestamp remain one write, scoped to the locked active identity;
the successor hook then verifies both canonical fields and inserts
the candidate within the same transaction.

The admin-triggered candidate preserves the controller's admin-first
policy: no active admin challenge returns null to allow self-service;
an invalid/expired/max-attempt admin challenge returns the original
failure, never falls through to self-service. It locks the active
parent and newest exact sent, unverified admin challenge, then checks
the existing hash in constant time and validates current database
clock expiry. The exact challenge id, user, phone, hash, attempts and
max-attempt values, sent/unverified state and expiry are rechecked in
conditional UPDATEs. The expected invalid-attempt and expired status
changes commit by returning a narrow internal sentinel; only after
that commit does the public wrapper throw the same verification
error. An expired-between-check-and-CAS challenge is likewise
marked expired without changing the user. Successful consumption,
canonical mutation and successor write are atomic. A proof or
downstream SQL failure rolls everything back, including challenge
consumption. Deletion/erasure states never consume a challenge.

Tests used actual public verify services and the real controller with
both AWS and Twilio providers mocked and verified unused. A disposable
PGlite fixture passed the initial checks; a separate PostgreSQL 16
instance at a randomly generated private local Unix socket, no TCP
listen, used independent native pool connections to test concurrent
replay, invalid-attempt cap, same-user locking and serialized success.
The native suite also verified ordinary source-OFF query continuity,
shared/ambiguous token scope, user isolation, deleted/pseudonymized
refusal, correct status accounting, proof and downstream constraint
rollback, prior admin-first precedence, and successful fallback only
when there is no active admin challenge. The native test requires the
explicit isolated fixture socket and fixed fixture-only database/user,
not a database URL. No live service, real verification code,
production account, key, configuration or sweep was used.

Two canonical helper sites remain explicitly blocked: retained admin
restoration (including the independent legacy lifecycle path) and the
old missing-only sweep. They cannot be made successor-ready merely by
calling the post-write hook. Full writer coverage still false; strict
readers, production writer proof provider, sweep and activation remain
off. The hard-off sidecar trigger continues to handle invalidation and
erasure; native disposable concurrency does not replace deployment
owner proof or a complete fleet/ACL review.

## Strict retained-account restoration candidate (fifth source-disabled checkpoint)

The 20th of 21 canonical helper sites has a **strict restoration
candidate only**. This is not coverage of the legacy restore lifecycle,
nor a switch to strict contact reads. The shared
`reinstateAfterPendingAdminDeletion` still chooses its existing
source-disabled strict reader or legacy lifecycle path; neither's
source-OFF SQL nor permissions changed. The successor mode assertion
would reject legacy restoration if somebody attempted a lone
successor-writer activation; the independent strict-read source release,
proof and fleet migration must precede it. The strict candidate
dispatcher still refuses activation until an independently reviewed
owner proof provider exists. No candidate operation can be selected by
an HTTP request, environment flag, restore options or supplied
credentials.

For the strict candidate only, an enclosing transaction is proven by
SAVEPOINT before any source read. The exact user row is locked before
the existing strict role/deletion/hash checks, and a non-null
pseudonymization marker is denied before retained contact access. An
approved maker-checker request that raced an already-restored account
is denied, rather than becoming another approved activation. The
existing locked strict helper still enforces the admin vs nonadmin
approval rule, non-self-deletion, nonfinalized state, future retention
window, exact retained original email hash, current/non-null old
index equality, and row-bound ciphertext authentication. The strict
retention policy already permits missing components to be reconstructed
from its narrowly authorized retained source: this is not independent
historical phone provenance when both former phone crypto components
were absent, and the candidate makes no such claim. It refuses
unknown/mismatching non-null old indexes, corrupted ciphertext,
wrong-row AAD and unclassified/erased sources rather than re-keying
them. The candidate tuple holds the exact generated six source
components if reconstruction occurred, otherwise the exact existing
cipher/index and decrypted values. It stays internal, not in the
public restore response or audit fields.

Only after the existing final role/state/expiry CAS marks the identity
active does the successor hook re-read the canonical row, prove both
current authenticated fields and exact tuple under the pinned expected
old/candidate generation/root, validate classification and insert/verify
a candidate. The earlier source invalidation has already run. On any
error, the caller's full transaction rolls back retained
reconstruction, lifecycle change, candidate and the applicable outer
audit/approval changes. No pre-restore deleted account candidate is
inserted, and no candidate key is needed for erasure.

**Native timestamp defect confirmed:** the current strict-off helper
receives PostgreSQL timestamptz as JavaScript millisecond Date values;
its exact final CAS misses non-millisecond timestamps, including
normal `NOW()` values with microseconds. The separate candidate
locks and carries the database's lossless timestamp text to the same
final predicate, so the CAS retains exact comparison without
weakening lifecycle rules. Existing strict-off execution is untouched;
this precision issue must be separately resolved/tested in the strict
reader release even if successor activation never proceeds.

Native disposable PostgreSQL tests exercise the real shared controller
helper and actual maker-checker `approveRequest` with native
transactions, isolated audit writes and mocked notifications only.
They prove source-OFF no additional query, exact retained restoration,
complete existing source without rewrites, pseudonymized/self/finalized/
expired/mismatching hash/root refusals, exact original microsecond CAS,
autocommit refusal, bad proof and later audit failure rollback, two-person
approval denial, role/restore-state race rejection, unchanged grant
fixture and postcommit-only approved notification. The outer direct
nonadmin restore/cancel endpoints retain their original postcommit
best-effort audit/notification policy; unban/reactivation and approved
admin restore retain their existing enclosing audit/approval
transaction. No role, grant, audit or provider policy is rewritten.

### Final blocked canonical writer: the legacy missing-only sweeper

The existing `services/encryptionRotationSweeper.js` user-contact
section selects active records with **any missing** email/phone
ciphertext/index. It generates the full tuple from existing legacy
plaintext and UPDATEs both ciphertext and both old HMAC columns,
even if some of those components were already non-null. Its current
CAS checks only id, nondeleted state, and original plaintext values,
not the four previously read ciphertext/index values, root provenance
or full lifecycle state. The query is LIMIT/backfill progress rather
than a full bounded keyset census. An old non-null HMAC from unknown
historical root can be overwritten when another component is absent;
zero missing rows does not establish current-root correctness. In
this program **do not** repurpose that runtime writer into a successor
rotation path, change its legacy missing-only semantics, or treat its
existing count as current-root proof. The existing sidecar
invalidation trigger still makes any old source mutation invalidate
candidate coverage.

The separately gated owner successor CAS already has the necessary
inert proof/insert primitives. Future reviewed operational integration
must:

1. Pin and independently verify expected legacy and candidate public
   key probes, explicit wrapped current contact DEK identity, owner
   encrypted restore proof and actual fleet/schema/ACL state. No
   inferred historical root, no automatic key rotation.
2. Take a complete bounded, ordered keyset snapshot and authenticate
   **every** active email/phone row's v2 current row AAD, normalized
   canonical source, old HMAC under the verified current root,
   classification and lifecycle markers; include deleted rows and
   sidecar census for absence/congruence. Non-null mismatched
   components or unknown historical keys, absent components, retired
   DEK or unclassified/deleted state are blockers, not auto-repairs.
   Report incomplete if a bounded scan cannot reach the final row and
   exact counts; do not pass simply because one batch was full or
   another transaction reported zero missing.
3. Only on independently authenticated complete source and explicit
   separately approved owner application, insert an absent successor
   in bounded individual parent-first transactions. Recheck exact
   canonical plaintext, existing ciphertexts/old HMAC pair,
   classification, original email hash and active lifecycle in a
   compare-and-swap under row lock. Existing different generation or
   differing HMAC is never overwritten. Concurrent changes block
   the stale CAS or invalidate the candidate; retry only after a new
   authenticated snapshot, not from guessed source.
4. After all batches, run a new full repeatable-read proof of exact
   old + candidate counts/authentication/congruence and writer/fleet
   state; require complete coverage and active uniqueness/shared
   phone semantics. An old writer invalidation, stale process,
   blocked row or incomplete rescan makes readiness false. A large
   database beyond one bounded census requires a separately reviewed
   continuation/watermark protocol; merging multiple changing
   snapshots does not prove whole-database coverage.

There is no owner operational CAS implementation or invocation in
this release. The production proof/apply and writer coverage gates
remain OFF, and the old sweeper and old/current root are unchanged.
20 staged canonical helper sites do not certify full writer coverage:
the old and strict restoration lifecycle gates, final blocked sweeper,
production proof provider, all exact cumulative callers/fleet checks
and successor-reader cutover still need separate review and proof.
