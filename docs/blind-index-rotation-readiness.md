# Shared blind-index rotation: source inventory and readiness matrix

**NOT ACTIVATED. NOT READY. No production proof, scan, key or backup was used.** This cumulative code-only report inventories all seven original persisted shared-root tables (nine columns), eight generation-bound successor columns (six reconstructable families, one with plaintext-only source), and the independently staged support AI candidate-cache dependency. There is no operational cutover mechanism. The old `utils/blindIndex.js` implementation and root selection remain unchanged. `OXSTEED_BLIND_INDEX_NEXT_KEY` and `OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID` remain unwired in deployed compose. The legacy configuration entry remains optional; do not change it simply to activate a successor. Six owner-apply paths stay unavailable. The global candidate, all family gates, user leg2, background strict-read, support AI stage/read/approval, rotation cutover and legacy retirement remain hard-coded false.

Source baseline for this inventory: cumulative marketplace checkpoint `48719a6ff56e7b8eef3b2145dff18683a83e4a9c`, plus exact background family patch `108367b27969b3437c14c9ea2055fce6252f166e` reconciled as `038886b5752e51e6302a39ec7c2edc5257e8ed91` (only registry totals rebased). All migrations are additive; no table/column drop or production migration execution. Prior family tests prove synthetic code/SQL behavior only, never owner evidence.

## Read and write readiness

| Legacy family (columns) | Current product scope and actual code | Staged successor writer/read coverage and blockers |
|---|---|---|
| Users email & phone (2) | `contactFields.userContactColumns`, auth, account creation, helpers, admin, agent/vendor/investor/lender/mobile and SMS/OTP flows; active email partial uniqueness, shared phones. Existing strict user reader is OFF; legacy plaintext remains active with review-selected exact old BI consumers. User-contact strict reads check current HMAC congruence; restaurantAppFlowController exact phone old HMAC; bookingRecipientController old email HMAC; userContactReadAudit, userContactReadiness and restoration check old HMAC. | **21/22 logical canonical helper sites staged, not activated or certified**. Practice world user creation is separately scoped and uses the same canonical writer plus source-off successor fence. Ordinary create/OTP/strict restoration candidates have separately tested fences; legacy restore lifecycle and old missing-only sweeper explicitly unresolved. Invalidation and physical/erasure cascades need exact deployed ACL/trigger/fleet proof. Source-wide user-contact reader disposition is independent of successor reader coverage; no successor reader wired. See users-contact-successor-generation.md. |
| Pending-registration email & phone (2) | `authController` general UPSERT/resume OR plaintext, `helperRegistrationController` draft inserts/restart, exact role/discriminator, expiry and token/OTP behavior, optional null phone. `encryptionRotationSweeper` missing-only. Email plaintext uniqueness, BIs nonunique. | No successor product writer/reader. No encrypted historical source; only exact retained plaintext + current HMAC agreement. General absent-row UPSERT race can overwrite unknown old HMAC; helper replacement/lockout scope remains separately unresolved. Preserve existing consumed/account-created behavior, timestamps, expiry/order and shared phones. |
| Booking update email (1) | `bookingRecipientController` token/account registration, update-email insert via contactFields, old HMAC dedupe + legacy plaintext removal, booking + link-kind scoped; legacy sweep. | No successor product writer/reader. Existing v2 AAD booking ID only, not unique subscription or role; future insert must reauthorize while booking/row locks held, establish conflict-free full booking/kind proof. Legacy unsubscribe OR plaintext, dedupe and access policy stay active. No disputed-row merge. |
| Business EIN (1) | `businessController` create/update via businessEin, old nonunique BI, last-four/on-file display; legacy sweeper and businessEinCoverage proof. No live legacy BI lookup identified. | No successor product writer/reader. Current tax DEK and business SERIAL AAD + separate owner DB scope; not historical owner AAD. Owner-only pinned update predicate/revalidation, ownerless retained source, legacy mirror proof and old sweep unresolved. No new eligibility/uniqueness. |
| Delivery vehicle plate (1) | `localDeliveryController` driver-owned create/update via phase2IdentityFields; owner full display, internal ops redaction; nonunique old BI, vehiclePlateCoverage and legacy sweeper. | No successor product writer/reader. Current background DEK binds owner UUID, not unique vehicle ID; same-owner ciphertext transplant is not detectable. Ownerless real plate, known label mirrors, arbitrary legacy mirrors and pinned owner/active update unresolved. No driver eligibility change. |
| Background candidate ID (1) | `verificationController` → backgroundCheckIdentity insert, signed completion transaction locks exact candidate and event watermark; active legacyIntegrity checks old HMAC even when strict read OFF. Both plaintext and old HMAC globally unique. Existing owner marker-backfill invokes integrity before writing. | No successor product writer/reader. Current background DEK binds SERIAL row, separate current owner; no historical owner AAD. Post-provider candidate+sidecar transaction, independent report/invitation integrity and legacy backfill unresolved. Native fixture reproduced valid signed webhook failing/receipt rollback if old root merely changes. Preserve provider behavior, replay, result projections, notification timing and global uniqueness. |
| Booking delivery email evidence (1) | `bookingRecipientController` alternate delivery stores HMAC and optional account ID, legacy sweep nulls historical plaintext; bearer token hashing is independent. New rows do not retain delivery email. | **UNRECONSTRUCTIBLE** historical HMAC-only rows, no successor. Preserve authoritative root/generation and verification for authorized retention, classify unknown historical provenance separately. Never use current account email, inferred ownership, or a guessed generation as historical evidence. Existing old writers remain unchanged. |

The users 21/22 count is logical reviewed source candidates, not literal syntactic call count (legacy and candidate OTP bodies coexist). The lexical inventory separately counts both. An invalidation-only sidecar proves stale data cannot remain a valid candidate under reviewed constraints; it is not dual-writer coverage or proof deployed triggers are installed.

## Additional dependencies, not additional old-root persisted columns

- **OneTruth transient:** `oneTruthController` strict-phone grouping derives purpose-separated transient labels within one repeatable-read computation; not persisted, no migration or stable grouping across generations assumed. `messageWordBlindIndexes` remains definition-only in the reviewed runtime. Monitoring exposes source mode, never key material.
- **Support AI candidate cache (migration 20261227052000):** source/draft ciphertext with messaging-purpose exact row + business + conversation + language + requester AAD. Source-content index uses candidate generation and fixed probe, scope-bound exact JSON tuple of business/conversation/language/source, not the legacy root. Legacy cache checks exact plaintext and MD5; new cache checks pending within 24 hours, exact generation/probe/index then verifies decrypted exact source (no cross-business/user grant expansion). `aiChatbotController` stages findCached/insertDraft/presentForApply; owner batch/backfill gated. A generation mismatch blocks cache or apply rather than silently causing a new paid provider call. **Existing candidate cache cannot be stranded by replacing the next key or generation.** Preserve old candidate generation/key for retained drafts, define explicit cross-generation authenticated cache/apply migration, prove all retained source scopes and erasure; no provider calls, no activation. The current owner rotate mode rotates DEK only inside the same candidate generation; not a candidate-generation migration. All three support source literals OFF; enabling stage requires the central generation gate. Old candidates in other tables are not rendered ready by this dependency.
- **Independent key reuse guards:** lastLoginIpEncryption, sessionDeviceContextEncryption, discoverSearchIpHash and accessGateRecoveryAuditIp refer to the old BI env key only for key separation, not derivation. Their separate IP/session HMAC purpose, root and storage are not part of this rotation. `mailDigitalUploadsKeyPolicy` compares the active uploads DEK against the configured 32-byte shared BI root and TIN HMAC for key-material separation; its native test exercises rejection of reused BI material. Neither Mail reference derives a shared blind index or adds a shared-root persisted column. The last-login IP sidecar uses its independent `OXSTEED_LAST_LOGIN_IP_HMAC_KEY` and generation ID for equality; it rejects configured old BI root reuse, and its address-envelope purpose is independently validated. Its gates remain hard OFF. Owner must verify new candidate material does not reuse any independent KEK, DEK, TIN, payout, IP/session HMAC, bearer-token secret or other dedicated key. Existing foundation rejects the old effective BI root and valid historical encryption-key fallback; that check alone is not universal key separation.

## Required owner evidence and release ordering (not a runnable procedure)

A later source-approved activation needs a **fresh encrypted backup with authenticated offline restore verification**, targeting the same environment, schema/release and fenced writer generation. The owner must independently establish backup completion time, restore integrity and the exact target snapshot/writer-fence relation (not use a generic previous backup, a job exit or ciphertext existence as proof). If the state/fleet changes during review, re-prove freshness, restore coverage and post-fence census before any activation. Preserve independently controlled recovery keys, current and historical roots and all required retired DEKs; do not embed keys, customer rows, hashes of actual inputs or recovery secrets in reports.

1. Pin independently established effective old root(s), generation provenance and fixed public probes, separately approved candidate generation/probe, current explicit wrapped purpose DEK and verified key separation. Never infer old generation from a nonnull hash; old fallback can have historical data. Use existing root lookup and version-aware candidate derivation, not an ENV swap.
2. Complete all remaining actual writers, scoped authorization, locks, atomic old+new operations, erase and rollback. Explicitly distinguish legitimate null, unclassified historical source, ownerless retained records, stale index and unknown source; never replace unknown old HMAC to shrink missing count.
3. Only after exact reviewed owner proof/active code stage, bounded whole-table repeatable-read census and exact absent-only per-row CAS, candidate/global uniqueness conflicts and unresolved rows block; report only sanitized counts. A missing-only sweep, partial bounded scan, local fixture or sidecar creation does not prove current-root or successor coverage.
4. Independently demonstrate complete runtime reader inventory, old root compatibility, all workers/revisions using expected code, schema/ACL/trigger/unique constraints, encrypted backup/restore, and post-fence whole proof. Keep old read/write compatibility across rollout and retained evidence. Support cache needs generation-aware migration; HMAC-only delivery historical retention is a separate owner provenance blocker, not "converted."
5. Distinct protected reviewed source releases for candidate proof/apply, dual-writer activation, successor read switch and later legacy root retirement. Each requires explicit gate, independent evidence and rollback plan. User-contact leg2 and leg3 are independent; no plaintext drop or old root retirement is implied. Old root material needed for HMAC-only evidence cannot be retired merely because reconstructable candidates are complete.

## Static CI regression tripwire

`server/security/blindIndexRotationReadiness.js` represents source status; its report always returns ready=false, rotationAuthorized=false, legacyRootRetirementAuthorized=false, ownerEvidenceVerified=false and freshEncryptedRestoreVerified=false. It accepts no evidence parameter, does not query DB, keys, backup metadata, providers or env, and is not a product/runtime owner job. Fabricated “all complete” proof or env input cannot authorize anything. It lists evidence required for future human/source review, not an attestation validator.

`server/scripts/blindIndexSourceInventory.cjs` records exact lexical consumer file list (267 at this base) for direct imports of old/candidate helpers and selected downstream modules, direct old/next env name references, central helper-call occurrence counts and exact SQL column tokens, including independent key separation and synthetic owner rehearsal scripts. The captured machine-readable inventory is `docs/blind-index-source-inventory.json`. It is conservative: comments and definitions can appear; it is **not a complete runtime call graph**, never proves dynamic SQL/alias reachability, all readers/writers, database functions, grants, deployed fleet, data or production readiness. CI compares against the full file inventory and the exact registry set of all 18 `*_blind_index` fields plus existing family/source gates and absence of candidate deployment wiring. Any new or removed import, tracked key reference, helper count, column or gate requires an explicit review and updated inventory, never blind regen after a source change. To regenerate only after review: `node server/scripts/blindIndexSourceInventory.cjs > docs/blind-index-source-inventory.json`. If integrating another cumulative source batch, first diff the generated inventory against this snapshot, review actual changes, rerun affected family tests and registry/history gate; then freeze the new report. No new migration in this inventory stage.

## First dedicated root, only if exact current material is absent

This narrower initial-provisioning path is not a rotation of populated indexes,
and may not be used to skip the full rotation procedure. It still needs a
separately approved real maintenance operation. The source-only
`server/scripts/initialBlindIndexRootCensus.cjs` queries the exact PostgreSQL
catalog in a repeatable-read, read-only, RLS-fail-closed transaction. It verifies
the independently pinned database/role/migration snapshot/backend identity
twice; compares all 20 reviewed persisted blind-index columns, nine generation
metadata fields, and checks eight evidence tables (six successors, support AI
draft cache and booking-link delivery HMAC-only evidence). It refuses unknown,
missing or nonordinary relations. It returns counts only, never row material.
Any nonzero result rules out the zero-material path. A zero count alone is not
a proof of writer exclusion, Redis or cache state, or permission to apply.

`server/scripts/initialBlindIndexRootTransition.cjs` independently verifies the
candidate configuration differs only by adding the dedicated 32-byte key,
distinct from every active/retired DEK and directly comparable configured
root. Every active key and wrapped entry remains unchanged, both directions
of v2 encryption/decryption and bare/v2 TIN survive, and all blind-index
purpose/normalizer and scoped word probes intentionally change. No root values
or probe values are returned. The verifier does not generate or persist a key
or authorize any maintenance. Isolated tests cover malformed/reused roots,
changed unrelated configuration, unexpected/missing columns, old persisted
material, generation metadata and an independently checked read-only scope.

Before the real operation, authenticate an owner-approved fresh encrypted
recovery package and exact serving config. Verify source/CI, all actual BI
consumers, Redis/cache impact, authoritative DB identity plus schema and
maintenance lock; stop every old-root writer, including startup/worker/other
jobs, and remeasure the entire zero-material inventory with the fence held.
Generate a fresh key using CSPRNG in private memory, preserve the exact old
root, all other values and owner recovery material, and install the one key via
the authoritative Coolify config only with separate approval. Rehearse recovery
using the exact candidate configuration before startup. Treat startup as the
first possible new-root commit: once any new index exists, do not restore the
old key/config unless a separate fully fenced zero-material proof or exact
prewrite recovery demonstrates safety. No contact read activation or plaintext
retirement follows merely from this proof.

### Offline initial-root recovery preparation (not activation)

The exact initial-root transition now has an offline owner-machine recovery
adapter, `server/scripts/initialBlindIndexRootOwnerAdapter.cjs`. It accepts
only an already authenticated, binary age-encrypted raw Docker KEY=value
snapshot, the separately established ciphertext and plaintext SHA-256
digests, the existing owner recovery identity, and a new owner-only
destination. It derives the recipient from the existing locked-down identity
descriptor, never prints the key, and uses the actual pinned age executable.
The preparation creates a new 32-byte CSPRNG root, preserves all unrelated
environment bytes (including ordering and values), validates the exact
candidate transition across all DEKs, TIN and legacy behavior, and stores the
old and new exact configurations together in an authenticated encrypted
recovery package. It authenticates before writing and again after exclusive
0600 file creation, file/directory fsync and independent readback. The
separate verify operation authenticates the package and exact original
snapshot without generating a new root. An existing package is never
overwritten. Output contains only digests and scope/continuity counts.

This is practical offline package preparation, not live authority. It must
only be called with real inputs after owner approval and independent
authentication of the authoritative current snapshot. It does not connect
to a DB, grant a role, establish writer fencing, install a key, update
Coolify, alter Redis, restart containers, backfill any data or authorize a
rollback. In particular, once new-root writes begin the old snapshot cannot
be restored as though the transition were still a zero-material change.
The next live procedure must pin the exact release, authoritative runtime
environment and recovery counterpart, fence the sole application/worker
and any other old-root consumers, and repeat the complete native count-only
zero inventory and cache/external evidence checks under that fence before
actual key generation and use. Preserve the original encrypted backup and
identity. A separate review/approval is required for the actual installation
and first startup, not just successful package verification.

The local tests exercised failure injection and the actual age CLI with an
ephemeral synthetic identity (including tamper, mismatched readback,
duplicate env, already-provisioned key, exclusive/no-overwrite, correct
package verification and private permissions). Protected CI now requires the
same real age test alongside the synthetic tests. No real configuration or
key was read or generated.

### Coolify configuration mutation boundary (source-only)
The installed Coolify model automatically clones a newly created production
environment value into previews. The private Mac owner bridge pins the
exact serving Coolify container and image, reviewed Application,
EnvironmentVariable and Auditable model source digests, and reviewed
mutation source digest. It authenticates the exact existing age package
before passing only the candidate root over a private stdin pipe. No root
is returned, put in process arguments, or logged. The PHP transaction
locks the environment table and exact application row, checks a digest of
all original encrypted environment rows and application metadata, refuses
duplicates or a nonblank old root, creates a blank production row first
(if absent), and updates that existing row only. It then verifies the
production key in memory, runtime-only/literal/masked flags, untouched
existing preview/unrelated rows, blank new preview, and the expected
generated-Compose cache invalidation. A failure rolls back; an ambiguous
process exit/receipt after handoff requires reconciliation, not retry.

The PHP and JS tests simulate the actual create-preview/updated-cache
hooks, stale and duplicate rows, changed image, failed authentication,
unrelated mutations, unexpected preview copying, and ambiguous receipt.
They do not boot or access the live Coolify database. The transaction
primitive is deliberately not an HTTP endpoint or CLI command; the private
coordinator must obtain exact owner authorization, pin an authenticated
backup and current release, establish external writer/deployment fencing,
and validate a fresh count-only database/Redis inventory before invoking
it. Still required: the actual stopped-writer preflight and independently
verified runtime injection/restart, fresh authenticated backup, then
separate contact repair/activation approval.

### Count-bound private contact repair operator
The source-only owner maintenance entry now consumes a one-use opaque
capability derived from an Ed25519-signed canonical local coordinator
intent. It binds the exact owner-verified approval receipt, source,
configuration digest, authenticated backup/recovery, external writer
fence, actual DB address, migration/role scope, approved counts and
dedicated key probe. The pinned signer and independent expected context
come from the private coordinator; a local signature is not a claim that
the user cryptographically signed a remote message. No web route, schedule
or environment flag authorizes a repair. The legacy repair entry remains
hard-off; the private entry rejects NODE_ENV=test, verifies raw
configuration digest and exact dedicated key proof, and opens an exclusive
fsynced journal before connecting. The existing canonical transaction and
locked CAS update only missing ciphertext/index companions. Native
database address and other client sessions are checked before writing
and before commit, with a distinct physical read-back session afterward.
An ambiguous commit/readback never permits automatic retry.

The new tests verify signed intent tamper/replay/expiry/signer/count
refusal, real durable owner journal, and a fresh native PG16 loopback-only
synthetic fixture performing exactly 25 missing pairs across 16 synthetic
rows, two real PostgreSQL sessions, unchanged verified-phone aliases,
complete journal and replay refusal. On the Mac source rehearsal the
existing app image was exercised in an isolated, network-none disposable
PostgreSQL namespace. No provider, live credentials, live DB or actual
contact data was used for this source change. A separate exact owner
approval and externally fenced Mac procedure remain required to run the
production repair; no read cutover or plaintext retirement is implied.
