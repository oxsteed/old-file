# Upload encryption (item 7): source inventory and first bounded batch

Base reviewed: `833d58291` (the 15-language parity merge). This is a
**code-side staged batch only**, not a statement of current storage encryption.
No deployed object store, database, user file, actual key, bucket config,
retention policy, or production account was accessed. Both source activation
switches in `server/security/staffDocumentUploadEncryption.js` are false.
The CLI refuses BEFORE loading DB/storage while that gate is off.
No scheduler, upload trigger or automatic backfill is enabled by this change.

## Inventory and priority

At the reviewed base, 130 database columns have the `phase5-uploads`
classification tag. This is **not 130 distinct upload systems or objects**.
Many are public media URLs, icon names, external URLs, webhooks, meeting
links, generated QR URLs, source URLs, navigation links or other metadata.
Conversely, `restaurant_staff_documents.storage_key` was classified
`phase2-personal` and is an actual private stored document. A tag alone is
neither proof of a plaintext file nor sufficient coverage of storage.
The following actual families require distinct reader/retention reviews;
the rows below are a priority map, not a claim every writer is yet migrated.

| Family | Concrete source seam / boundary | Disposition |
| --- | --- | --- |
| Restaurant staff compliance vault | `restaurantStaffDocumentsController.js`: ID documents, work permits, certificates, policies; own or authorized manager + assigned-store scope; existing `restaurantRetentionService.js` deletion | First bounded batch below |
| Restaurant SOP drawn signatures | Same controller's independent acknowledgement path, `restaurant_sop_acknowledgements.signature_storage_key`; different signature/consent and retention contract | Not changed |
| Career résumé files | `controllers/careers/workerController.js`, `services/careers/profile.js`, `applications.js`, `marketplace/resume.js`, `privacy.js`, `retention.js`; referenced by profile and application snapshots, direct signing and resume extraction | Separate shared-object migration, authorization, parser/temp-file audit |
| Franchise application checklist | `franchiseController.js` private `franchise-documents/` path; identity, entity, capital, territory proofs, applicant and authorized reviewer | Separate staged family; no contact-controller overlap in this batch |
| Agreements and work evidence | `workAgreementController.js` `work_agreement_documents` and `work_agreement_evidence`; authenticated parties, separate vetted external HTTPS links; signed object downloads | Separate party authorization/copy/retention audit |
| Delivery proofs and item photos | `deliveryDocumentService.js` includes authorized participant and public token tracking, only verified proof URLs; object keys must not become an indirect public decrypt API | Separate token scope and retention audit |
| Support attachments | `conversationMessageController.js`, `supportConversationsController.js`, `publicSupportController.js`, `restaurantSupportController.js`; guest and participant/agent authorization, expiry cleanup | Coordinate message encryption and guest-case read migration |
| Other private uploads | Access request files, dispute/evidence files, restaurant funding proof files, private intake photos, care/learn attachments, exports and statement storage; distinguish actual local/S3 objects, aliases, public copy workflows and external links | Independently trace all writers/readers/delete/replacement/copy and policy before migrating each |
| Deliberately public marketing/catalog/profile assets | Existing `utils/storage.js PUBLIC_KEY_PREFIXES` (avatars, business logos/covers, helper galleries/covers, jobs, public-uploads, partner products, tool rentals); review the underlying upload/publication lifecycle | Do not silently change public access or enable private decryption endpoints; storage-provider encryption separately |
| Raw provider identity/biometric material | `identityVerificationService.js` explicitly forbids persisting raw ID document images, document numbers and biometrics in the Credit verification rail; Didit and provider references are different from staff-uploaded certificates | Do not create/retain new raw data under an encryption pretext; evaluate only explicitly authorized retained objects |

The tag inventory is reproducible from the repository registry:
```js
const r = require('./server/security/dataClassificationRegistry.json');
for (const [table, columns] of Object.entries(r.tables))
  for (const [column, entry] of Object.entries(columns))
    if (entry[2].startsWith('phase5-uploads')) console.log(table, column);
```

## Exact first batch contract

- `server/routes/restaurants.js` routes GET and POST
  `/:restaurantId/staff-documents` (existing list/upload), PATCH review
  and DELETE by document ID. Existing middleware is authenticated,
  restaurant-scoped, with existing `upload.single('file')` memory-only
  multer, 10 MiB maximum and `validateFileUpload` magic/type checks.
- Sole actual file writer is `restaurantStaffDocumentsController.uploadDocument`.
  It checks own vs `restaurant.manage` permission and active staff membership
  through `authorizeTarget` on writes, with assigned-location filtering using
  `staffPredicate/assertStaff`. The historical idempotency hash and advisory
  lock remain unchanged. The existing review endpoint changes status/dates,
  not file contents. Existing `present` is the read presentation used by
  list, create/replay and review; legacy URLs remain 600 seconds while the
  strict read gate is OFF. No shadow pointer, format or timestamp is exposed
  in this presentation. The strict download uses the exact existing list
  user join and own/manager predicate, not a widened storage-key lookup. All-
  store managers preserve access to retained rows for still-existing former
  staff; assigned managers preserve active staff location constraints.
- `restaurantTrainingLifecycle.js` uses metadata for expiry notifications;
  `services/careers/profileFacts.js` and `onboardingRun.js` consume status/
  evidence categories only. No binary decryption is needed for them.
  `restaurantRetentionService.js` collects manager-erasure/offboarding
  soft-deletion keys, including retries with no deletion queue row.
  The controller manager-delete transaction queues both keys atomically.
  `storageCleanupService.js` checks both active references before deletion;
  any shadow from a failed write remains tracked, including commit-response
  ambiguity. No change to the actual retention periods/legal holds.
- Migration 99908 intentionally changed the employee FK to SET NULL so
  retained certificates can outlive account deletion. The actual strict
  download controller denies null-account rows even to a manager (matching
  the existing list's user join and active membership boundary). Owner
  backfill/verification can protect the retained bytes without requiring a
  live user FK, using authoritative row ID, restaurant and existing object
  key. A non-null user FK must exactly match the UUID directory in the
  historical key. This does not authorize any new reader.
- Additive migration `20261227022100_staff_document_upload_encryption.sql`
  installs nullable encrypted shadow key/format/timestamp, exact
  all-present/all-absent constraint and unique shadow pointer. There are no
  existing-data writes. Existing metadata (original filename, title,
  hashes, contact/role fields) remains separate plaintext debt; the new
  opaque key and format are operational metadata, not a claim they are
  encrypted document content. Registry must be regenerated append-only
  before release; do not claim the 130-column debt is reduced by migration.

## Cryptographic and storage shape

The existing audited `utils/encryptionKeyring.js` v2 AES-256-GCM envelope
with the established **uploads** DEK purpose encrypts a canonical base64
representation of the actual binary bytes (no novel cipher, nonce format,
chunking or key derivation). The wrapper requires a valid explicit wrapped
keyring with the owner-provisioned KEK and active uploads purpose; it never
creates/rotates real keys or falls back to bootstrap/legacy v1 for this family.
It uses fresh existing keyring IVs and insists on canonical v2 syntax,
12-byte IV, full 16-byte tag, exact expected ciphertext size and canonical
binary encoding. It binds authenticated purpose/table/column to a JSON
tuple of immutable BIGSERIAL document ID, restaurant ID, exact old random
source key, exact new random shadow key, size and MIME. That tuple cannot
be inferred from another row or replaced by a caller-supplied key. The old
source key must match the existing tenant/staff UUID/random-hex namespace.
The shadow namespace is `private/encrypted-staff-documents/<64-random-hex>.enc`
with no user/restaurant ID or original filename, and octet-stream storage
type. Generic signer and local signed-link verifier refuse this prefix
unconditionally; it is absent from the public allowlist.

Each bounded stage writes ciphertext to a separate shadow object, not in
place, and roundtrips the stored ciphertext through authenticated decryption
to compare exact bytes before storing metadata. Source and encrypted keys
are allocated and registered in the existing durable cleanup queue (outside
the writer transaction, each before its put) with a 24-hour compensation
grace. The DB INSERT generates the immutable doc ID; stage runs under its
transaction, setting a 5-minute idle-transaction bound, and updates only the
matching live row / still-null shadow / exact original key. If a concurrent
idempotency winner exists, only that winner persists; staged losing objects
remain queued. Rollback/network/unknown commit response never directly
deletes a potentially committed object; the cleanup worker rechecks active
references for both. Ordinary successful queued staging objects are kept
when still referenced, then actual manager deletion/offboarding enqueues
them according to existing policy. A separately gated, small (at most 10
objects per run) share of the existing bounded orphan sweeper can recover
aged (>24 hours) exact-shape shadow objects after a row cascade or a late put;
it never scans the broad restaurant namespace, skips unknown timestamps and
active references, and queues with an additional 168-hour grace. The
existing deletion worker rechecks live references once again before delete.
While STAGE is false this performs no new provider call. No new storage
retention job is activated today. The dedicated prefix-only page helper
advances the S3 provider continuation token or local flat-namespace
lexicographic cursor without changing any generic listing behavior.
The existing worker carries an in-memory cursor through pages and cycles
after completion. Restarts may repeat pages; this is opportunistic
compensation, not durable inventory evidence. The separate owner-run
explicit cursor command below provides the resumable inventory path.
Queue-before-put remains the primary crash/ambiguity compensation.
Owner must prove provider pagination/deadlines against actual storage
and assess local directory scan cost (bounded memory, but proportional
to flat directory size per local page). No provider connection was tested.

This first batch accepts **only** the current 10 MiB binary limit. The v2
string envelope is larger (approximately 17.8 MiB at the limit, bounded
explicitly), and byte-size/type/format checks precede plaintext delivery.
No temporary plaintext file is used, but plaintext necessarily exists in
authorized app memory. Reads bound stream bytes and stream lifetime and
limit new encryption/decrypt operations to two per process; authenticated
download holds its slot until response finish/close/timeout. Multiple
instances multiply this cap. Load/memory and provider request deadline
verification for aggregate concurrent production work is required before
stage activation. A hung provider before stream acquisition can hold a slot
(fail closed for additional work); prove actual production provider timeout,
transaction timeout, queue drain and compensation grace in an isolated
rehearsal first. Storage provider-level SSE, public bucket ACLs, versioned
object cleanup, replication, backups, and object access logs remain
independent requirements to verify with the owner.

Because v2 envelopes now live outside DB fields, the existing database
rotation sweeper alone **cannot** prove that an uploads DEK is no longer
referenced by stored objects. Do not retire old uploads keys until an
object-aware rotation reader/writer/sweep and zero old-key evidence exists.
No key removal or crypto-shredding policy is implemented here.

## Owner-controlled future rollout (not executed)

1. Source-review/merge only this inert batch and exact additive registry
   entries. Keep both READ and STAGE constants false. Existing upload,
   signed URL, authorization, expiry, idempotency, and deletion behavior
   remains active. No claim of encrypted production files is justified.
2. Only after owner custody, actual explicit keyring and source trust,
   verify private bucket policy/no public URL, provider deadline/cleanup,
   disk/swap/log privacy, memory/capacity, legal retention policy, backup
   and key-rotation plans. Schedule a separate gated source change to STAGE
   alone. No env or API request can turn this switch on.
3. Owner may deliberately run bounded code (never automatically) after that
   separately reviewed gate change:
   ```sh
   node server/scripts/staffDocumentUploadEncryption.js --backfill --owner-approved-bounded-run --after-id 0 --limit 10
   node server/scripts/staffDocumentUploadEncryption.js --verify --owner-approved-bounded-run --after-id 0 --limit 10
   # Separate reserved shadow-only object inventory / orphan queue page:
   node server/scripts/staffDocumentUploadEncryption.js --scan-orphan-page --owner-approved-bounded-run --cursor START --limit 10
   # Resume with the exact opaque nextCursor (quoted), until it is null.
   ```
   Each reports only counts and a pagination cursor; no document content,
   original keys or user identities. The object cursor may contain an opaque
   provider continuation token or an opaque random shadow filename; keep
   it in the owner's recovery environment, not public logs. An orphan page
   checks only the reserved prefix, never reads/decrypts an object, skips
   malformed/new/unknown-time/live referenced objects, merely queues
   qualifying aged orphans with grace, and on failure returns the same cursor.
   This is not a complete fixed-in-time snapshot while concurrent writes
   occur; finish the full pass and repeat after reconciliation. Advance by returned `nextAfterId` until no rows scanned. A failed or
   missing count is a blocker, not success; retain the starting cursor and
   explicitly repeat failed ranges. Backfill locks and stages each live
   row independently, walking sorted IDs; verification locks each active
   row for shared read and compares actual authenticated shadow bytes with
   original bytes, including rows that are missing a shadow. Run a fresh
   complete sweep after staged writer coverage, repeat with reconciled
   concurrency/deletion changes, prove zero missing/failures and record
   exact key version, counts, actual read and cleanup evidence. The script
   never sets `activationApproved:true`.
4. Independently review strict read switch (still OFF): the dedicated
   authenticated GET `/:restaurantId/staff-documents/:documentId/download`
   requires the same list-derived restaurant scope, own/manager grant,
   existing user, and assigned manager's active location predicate. It rechecks scope and row identity after
   authentication/decrypt and never returns a legacy or ciphertext signed
   URL. It sends only a no-store/nosniff attachment with generic safe
   content type, no plaintext ETag, and full authenticated bytes. Missing,
   tampered or mismatched metadata fails closed. The actual training
   compliance screen uses a bounded authenticated Blob request only when
   the server advertises the capability, with account/session epoch and
   restaurant/role scope guard, abort on scope/unmount, and temporary
   object URL revoked after download. Legacy signed URL remains in legacy
   mode only. Do not present encrypted ciphertext as a usable download.
5. Plaintext copy removal is a **later** independent operation, not enabled
   by either switch. Allow valid issued legacy URLs to expire, ensure
   old readers/replicas/worker jobs are removed and rollback/restore proof
   is complete. Existing generic storage URLs can still read the legacy
   object until it is retired; strict reader activation alone does not
   encrypt the whole storage population. A later reviewed removal procedure
   must safely retire each exact old source with audited durable reference
   and retention handling—never delete old data merely because a metadata
   pointer exists. The current cleanup worker deliberately retains live
   source keys. No deletion or production sweep was performed here.

## Test evidence (synthetic only)

- Real keyring encryption tests: binary roundtrip, explicit per-purpose ring,
  wrong key, cross-row/tenant/key, truncated/tampered authentication tag,
  exact 10 MiB limit, bounded streams/two in-flight slots, queue-before-put,
  failure before metadata/CAS, actual PostgreSQL WASM migration constraints,
  idempotent backfill and verified bytes including a retained null-account row.
- Actual controller via isolated Express synthetic identity/DB/storage
  adapters: own/manager scope, wrong tenant/coworker denial before storage,
  recheck after deletion, missing/tampered failure, no signing, no-store and
  exact response bytes, failed second put, ambiguous commit and replay
  preserving opaque metadata. Actual cleanup worker keeps live plaintext
  and shadow references; SQL offboarding retry proof includes only current
  tenant/person missing queue keys. No live S3 or DB connection.
- Actual local storage signer tests deny shadow and keep legacy behavior.
- Synthetic browser renders actual personal workforce training and checks
  own document capability download (exact fixture bytes and filename),
  no storage link, prior staff/manager permissions and accessibility.
  The tests don't open or download real user data.

Set `PGLITE_MODULE` to a trusted disposable installation of
`@electric-sql/pglite` and use Node `--experimental-vm-modules` for optional
in-memory PostgreSQL tests. Do not point test env or code at production.

Exact source acceptance: 71/71 server tests passed across nine focused
suites, including both optional actual PostgreSQL WASM SQL tests; 12/12
browser/static checks passed across the personal workforce, employee
portal, merchant operations and accessibility fixtures. The initial
large-boundary Jest assertion used deep Buffer equality and exhausted the
test runner heap; replaced with constant-shape native Buffer.equals and
reran at the exact 10 MiB boundary successfully. No production resource
was involved. The staged owner CLI was invoked only with the source gate
OFF and returned its explicit disabled error before importing DB/storage.

Pagination follow-up evidence: dedicated synthetic S3 command tests verify
exact prefix, explicit continuation, out-of-prefix and stuck-token rejection;
actual disposable local filesystem fixture advances through five keys across
three pages, skips unrelated/symlink entries and refuses symlink parent traversal; staged worker advances from
first page to later orphan, preserves failed owner cursor, never deletes a
live key in the sweep and hard-OFF stage makes no listing call. No external
S3 provider contacted. Owner-run real prefix inventory and reconciliation
remain required before activation.

Final broad pagination regression: 73/73 server tests across ten suites,
including synthetic provider pagination, actual local paging, cleanup,
retention, keyring, strict route and existing operations regressions.

PR #1478 CI correction: Linux V8's large-regexp interpreter exhausted its
stack on the valid maximum 10 MiB document envelope. The native bounded
base64url decode plus exact canonical re-encode now supplies the same
strict input proof without a recursive large pattern; full-size valid,
noncanonical padding/whitespace and wrong-tag regressions remain. The
independent avatar cleanup disposable schema also needed the newly added
`encrypted_storage_key` column; its real PostgreSQL tests prove both live
source and shadow keys stay referenced and only unreferenced ciphertext
is deleted. Native disposable PostgreSQL 19 fixture passed 10/10; focused
PGlite/Jest with regexp interpretation forced passed 21/21. No production
database, data, keys or object provider accessed.

The same run's browser shard failed an unrelated restaurant store-menu
retry race. Exact isolated built-entry instrumentation showed two outage
requests for one store selection because the previous page body changed
local store ID before canonical URL navigation remounted it. Strengthened
fixture failed against the old build on the duplicate request count. The
picker now hides the previous menu with its existing loading state and
lets the URL-keyed body alone fetch the new location; the fixture waits
for the canonical scope/503 response and requires one explicit retry.
No global navbar/footer, menu content, checkout or tenant identity change.
The fixed production client build passed; the strengthened built alias
browser fixture passed three consecutive runs (all exact scoped request-count
assertions, loading, outage, empty, not-found and store-menu content).
