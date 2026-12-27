# Item 7: private Credit dispute evidence file encryption — staged only

**No production activation.** This bounded slice is implemented against
default 5ab4c5f3c (staff compliance documents were already merged, their
switches also OFF). No real evidence, user data, provider credentials,
production keys, storage operations, or money operations were used in
testing. This is at-rest storage encryption, not E2EE.

## Bounded scope and inventory

This family is oxsteed_credit_dispute_evidence where kind='file'. It
contains potentially sensitive customer evidence (receipts, PDF/images
and accepted document files). Existing MIME sniffing, malware scanning,
one-file/10 MiB multipart cap and existing allowed types remain intact.
Notes and filenames are separate metadata/text debt, not encrypted by
this file-body slice. Note-only rows cannot carry shadow metadata.

Other retained/private families identified by source inventory include:

- Staff compliance documents (first bounded upload family, #1478).
- Work agreement evidence and documents (workAgreementController):
  authorized parties and provider-signed URLs; uploaded files and vetted
  external links are different classes. Requires separate authenticated
  download migration and retention/reference inventory.
- Lender proof uploads (services/lender/proofUploadService and admin
  overview), access-request attachments (services/access/requestAttachments,
  progressiveAccessController and reviewService), other dispute evidence,
  conversation/support attachments and private delivery/compliance records.
  Each requires its own authorization, retention and all-refs review.
- Identity verification flows retain verification metadata and provider
  state; no raw retained Didit biometric image family was demonstrated by
  the examined source. Do not introduce retention of raw identity photos
  or assume legal obligations based on provider callback fields.

The existing evidence table migration defines ON DELETE RESTRICT FKs
to disputes and users. That is a data-integrity constraint, **not proof
of a statutory retention duration**. No retention deadline, erasure
policy, grant, provider callback, or money policy is changed.

## Exact runtime integration

One application writer: submitDisputeEvidence in
services/oxsteedCreditDisputeEvidenceService.js. It inserts the evidence
record and existing audit event; it does not mutate the dispute, funds,
transaction, payment, settlement, ledger, or review state. Existing
idempotency conflict and replay semantics are retained; the established
legacy metadata comparison is not claimed to hash file contents.

Routes remain unchanged: customer list, submit and download in
routes/oxsteedCredit.js; admin list and download in routes/admin.js
(actual requireAdmin + requirePermission('view_financials'), not the
older requireSuperAdmin comments). The controller passes the actual
authenticated identity. List responses retain the exact existing HMAC
app URL (one-hour expiry, evidence/dispute IDs only), not storage keys.
A valid link alone cannot authorize another customer's evidence.
Strict mode validates parent dispute and child ownership before
retrieval, and again the exact current child identity/pointer and
parent owner after authenticated retrieval. Inconsistent rows fail
closed; the existing admin permission is not expanded or replaced.

For strict privileged plaintext release, the existing sanctioned
logAdminAction helper writes a durable admin_audit_log entry using its
existing database hash-chain trigger; target evidence UUID, dispute and
customer IDs only, actual req.user.id + request impersonation attribution.
No file bytes, notes or filename go into this event. Audit failure blocks
release. Customer own-file reads retain their existing authorization.
The same attachment Content-Type, Content-Disposition, Content-Length,
and private/no-store response contract remains. A strict stream exists
only after full authenticated plaintext verification and scope/audit
checks; abort/close releases bounded decrypt capacity exactly once.

The shared error handler already logs signed URL query parameters on
certain failures (synthetic fixture demonstrated exp/sig in logs).
No raw evidence was logged. This pre-existing log-redaction concern is
separate shared debt; HMAC download still requires session authorization.

## Independently releasable legacy compensation fix

Commit 944ded49a preallocates the existing random original storage key,
registers a durable cleanup queue entry independently before its object
put, and requires queue success. No direct deletion can follow unknown
database commit outcome or post-commit HMAC mint/response failure. A
concurrent idempotency loser is already tracked and its unused upload
is eligible for grace-period cleanup. Worker checks the exact family
reference before deleting. Synthetic real PostgreSQL queue/evidence
migration fixtures and mock failure cases proved live record retained,
orphan removed, and same retry succeeds. Final legacy-only proof:
34/34 tests across five suites.

## Staged shadow lifecycle

Both STAGE_CREDIT_DISPUTE_EVIDENCE and READ_CREDIT_DISPUTE_EVIDENCE
are literal false in the new helper. READ requires STAGE. No env/API
flag can activate them. The additive migration 20261227031800 adds
nullable encrypted_storage_key, encrypted_payload_format, encrypted_at;
consistent file-only metadata check and unique non-null shadow index.
No migration writes existing data or drops plaintext.

The existing UUID allocated by INSERT RETURNING is used within the
same writer transaction. After checking the exact retained original
object bytes against the scanned upload, the stage path seals via
the existing explicit-wrapped keyring uploads DEK, purpose uploads.
AAD binds immutable row UUID, dispute UUID, customer UUID, original
storage key, new opaque shadow key, actual byte size and content type.
The original metadata and retention relation are unchanged. Shadows
are random private/encrypted-credit-dispute-evidence/<64 hex>.enc.
Strict v2 validation requires a canonical bounded envelope, complete
GCM IV/tag and exact authenticated byte size. No custom cipher,
temporary plaintext file, chunk cryptography or provider URL is added.
Missing, corrupted, wrong-key, wrong-context, oversized and noncanonical
envelope paths fail closed. Generic S3 bearer signing/local signature
validation reject the shadow prefix unconditionally, even on rollback.

The put and stored authenticated roundtrip precede a row-scoped
conditional metadata update; failure rolls back the row and existing
audit. Original and shadow have independent durable cleanup queue
records (24-hour grace). The new shadow is queued before put, never
direct-deleted on possible commit. A rotation creates a new shadow,
authenticates the previous shadow and actual retained original, queues
both old and new shadows independently and only then conditionally
updates the pointer. A live original or shadow reference protects the
object even with source flags OFF. Note-only rows are not migrated.

Maximum plaintext 10 MiB, bounded approximately 18 MiB v2 envelope,
two concurrent encryption/decrypt slots for this family, bounded
provider initiation and stream-read/consumption deadlines (120 s).
Source writers still retain the original upload and existing request
handling; the existing multipart memory surface is not claimed to be
newly bounded by encryption. Provider timeouts cannot guarantee a
remote put never arrives later; see aged orphan verification below.

## Owner commands (hard OFF, no production execution here)

Run only after independently reviewed stage deployment and owner key
custody. From server/:

- node scripts/creditDisputeEvidenceUploadEncryption.js --backfill --owner-approved-bounded-run --after-id 00000000-0000-0000-0000-000000000000 --limit 10
- node scripts/creditDisputeEvidenceUploadEncryption.js --verify --owner-approved-bounded-run --after-id 00000000-0000-0000-0000-000000000000 --limit 10
- node scripts/creditDisputeEvidenceUploadEncryption.js --rotate --owner-approved-bounded-run --after-id 00000000-0000-0000-0000-000000000000 --limit 10
- node scripts/creditDisputeEvidenceUploadEncryption.js --scan-orphan-page --owner-approved-bounded-run --cursor START --limit 10
- node scripts/creditDisputeEvidenceUploadEncryption.js --scan-orphan-source-page --owner-approved-bounded-run --cursor START --limit 10

Every mode refuses before importing DB/storage while stage OFF. Limits
1–10 rows/objects per call. File-only UUID keyset scan locks per row
(verify share; backfill/rotate update). Verification checks actual
retained original bytes against authenticated ciphertext and active
uploads DEK; missing/failed/active-key-mismatch counts return nonzero.
Rotation authenticates prior key, uses fresh shadow and compare-and-set,
does not overwrite original. Owner must rescan from zero after complete
staged writer coverage; random UUIDs are not chronological, and cursor
completion alone is not proof. Inspect all missing/failed/skipped rows,
verify catch-up and current key before declaring coverage. Report only
counts, cursor, active key id and activationApproved:false, never raw data.

Paged namespace scan supports exact local flat filenames and S3
ListObjectsV2 continuation. It checks exact generated shape, age
(at least 24 hours), existing pending queue and both live-pointer
references. It only enqueues with 168-hour grace; drain rechecks before
deletion. Shadow paging can opportunistically cycle in the existing
worker only after stage switch is reviewed ON. Source/original paging
is explicit owner-only and never scheduled, covering possible delayed
legacy original puts after compensation was already drained. Do not
reuse one namespace's cursor in the other; retry failed pages without
advancing. Unknown timestamps, malformed keys, foreign prefixes and
live referenced objects are skipped or fail closed. The local inventory
keeps bounded page results but scans the directory, so capacity and
retention proof for a real very large namespace remain owner concerns.
An aged scan is not a point-in-time exhaustive provider proof; later
put completion or concurrent upload requires repeated scan, grace and
reference check. No actual provider scan/deletion was executed.

## Activation blockers

Do not enable strict read, retire previous DEKs, or delete plaintext
until reviewed staged writer deployment covers every file write,
owner-produced complete authenticated verification including old and new
records and failed/unknown objects, stable backups/recovery, retention
and provider permissions, and representative authorized owner/admin
download proof. Confirm the signed app-route authorization and audit
durability in the real deployment, safe provider/container memory
capacity, object-store consistency and cleanup permissions. Full
source/shadow scans must resolve deferred puts and no active row may
lose either pointer. Rollback retains original objects and references.
No automatic plaintext cleanup is implemented; policy-approved removal
is a separate reviewed cutover. Other file families, note text,
filenames, metadata, backups and prior external copies remain debt.

Registry integration: encrypted_storage_key is an opaque private
encrypted-object reference, encrypted_payload_format and encrypted_at
are operational proof metadata; original storage_key/body stays debt.
Integrator owns registry regeneration. Do not mark file encryption
active based on presence of this migration or synthetic tests.

## Local verification

Final broader synthetic regression: **118/118 tests, 15/15 suites**.
Actual PGlite PostgreSQL executes the original evidence and queue
migrations, repeated additive encryption migration, live-reference
cleanup, file-only backfill, constraints, authenticated rotation and
old/new pointer preservation. Actual HTTP controllers with synthetic
identities and storage exercise original signed app URL, exact
customer/admin/parent scope, stale owner/pointer, corrupt/missing
shadow, failed authorized audit, private/no-store response and staged
submission replay. Fake S3 command and disposable local directory tests
exercise separate namespaces, page continuation, refusal of ciphertext
bearer URLs, no scheduled original scan and no delete by sweep. Staff
document, general storage/safety, dispute, cleanup worker and upload
visibility regressions pass. Native production-like database/provider
tests were not run; no actual owner key or record was accessed.

## Reservation fence

The support attachment reservation protection is an explicit parent for this
draft. The credit evidence source upload and staged shadow/rotation writer
lock the exact still-live reservation before publishing a row reference; the
cleanup worker locks the same due row and checks source/shadow references
before object removal. The live dispute owner and open status are rechecked
under a shared row lock immediately before insert. An expired reservation or
closed dispute fails without a committed evidence row. Conditional refresh
only touches the original staged reason, never a later explicit retention
instruction. Source URLs, download grants, evidence idempotency and financial
state transitions are unchanged. Existing generic cleanup backoff bookkeeping
may retry a failed row; it does not bypass the fenced reference check.

The actual disposable PostgreSQL fixture covers expired reservations, a
dispute closed during upload, committed evidence after uncertain responses,
and disposal only of abandoned keys. No production object or dispute was used.
