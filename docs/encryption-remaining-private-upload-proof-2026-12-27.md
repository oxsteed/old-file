# Remaining private uploads: source proof and next-stage boundaries

Reviewed staged base `dfa60493f1c163237650ce343e4f240df4e5c395`. This is
**proof/design only**. No new ciphertext writer, schema migration, upload
activation, production object read/write, provider request, key, actual file,
customer record, or retention action. No registry row newly claims encryption.
The owner's production proof and provider/custody decisions remain separate.

The registry lists **130 phase5-uploads-tagged columns over 110 tables** at
this base. This count covers links, public imagery, icon names, hosted
webhooks, redirects, meeting URLs and metadata as well as private storage
references. Conversely, multiple genuine private storage pointers are tagged
phase2-personal, not phase5-uploads. It is not a file count or encrypted
object census. Reproduce it by selecting registry entries whose reason starts
with `phase5-uploads`; no runtime database or provider access is required.

## Existing staged private families

All eight document/attachment stages below have both source-hard-off write and
read switches in the named encryption module. Separate signature-object
stages likewise remain off. Existing source and legacy pointers stay debt;
an opaque encrypted storage pointer is operational metadata, not proof that
any actual object has been encrypted, migrated or restored. Each family
requires its own complete active-key readback, source parity and retention
review. Do not treat a code branch or synthetic result as production proof.

| Family and scope | Actual integration | Existing staged contract |
| --- | --- | --- |
| Restaurant staff compliance (identity/work permits/certificates) | `restaurantStaffDocumentsController.js`, `restaurant_staff_documents`, restaurant/assigned-location authorization, `restaurantRetentionJob.js` | `staffDocumentUploadEncryption.js`, reservation/restoration and deletion references |
| Restaurant support case attachments | `restaurantSupportController.js`, `restaurant_support_case_attachments`, scoped case authorization and preserved archived evidence | `restaurantSupportAttachmentEncryption.js`, `supportAttachmentReadiness.js` |
| Careers résumé shared objects | `services/careers/profile.js`, `marketplace/resume.js`, `resumeDownload.js`, worker/employer controllers; profile/application snapshots and parser | `careerResumeEncryption.js`, `career_resume_objects`, shared-reference and privacy lifecycle |
| Access review attachments | `services/access/requestAttachments.js`, reviewer `reviewService.js`, `access_request_attachments`, `access/retention.js` | `accessRequestAttachmentEncryption.js`, reviewer content route, delete and proof gates |
| Food wallet loading receipts | `services/foodWalletProofService.js`, `foodWalletController.js`, `food_wallet_load_proofs` | `foodWalletProofUploadEncryption.js`, scoped download and reservation |
| Lender payment proof | `services/lender/proofUploadService.js`, `proofDownloadService.js`, `adminOverviewService.js`, `lender_commitments` | `lenderProofUploadEncryption.js`, replacement, reference and strict download |
| OxSteed Credit dispute files | `services/oxsteedCreditDisputeEvidenceService.js`, `oxsteed_credit_dispute_evidence` | `creditDisputeEvidenceUploadEncryption.js`, retained evidence references |
| Franchise application checklist (identity/entity/financials/territory) | `services/franchiseDocumentStorage.js`, `franchiseController.js`, `franchise_application_documents` | `franchiseApplicationDocumentEncryption.js`, scoped applicant/HQ download and reservation |
| Restaurant SOP / franchise standard signatures | separate consent, signature-storage and retention paths | `restaurantSopSignatureEncryption.js`, `franchiseStandardSignatureEncryption.js`; do not combine with document routes |

The eight modules' source-off state was asserted through executable tests.
Existing `utils/storage.js` reserved ciphertext prefixes explicitly deny
generic signed links and signed local serving. The cleanup service references
both original and encrypted objects for these families and has reserved
namespace-specific handling. Those boundaries should be extended in the
next candidate rather than bypassed.

## Remaining workflow map (reviewed source, not exhaustive object census)

| Family | Writer and current audience/read contract | Retention/integration gate |
| --- | --- | --- |
| **Business Launch private advising files** | `businessLaunchAttachmentController.uploadAttachment` -> `business_launch_attachments`, storage folder `business-launch/private/<request UUID>`. `listAttachments` hides locator, `downloadAttachment` rechecks applicant/assigned consultant/admin and visibility. Both status page and consultant contractor dashboard expect JSON `{url}` and open a 900s bearer link. | Best bounded next slice, but requires durable storage ownership/cleanup and new authenticated content contract (below). |
| Consulting milestone documents | `consultantDeliverableController.attachDocument` -> `consulting_deliverable_documents`, `consulting-deliverables/private/<deliverable>`; `downloadDocument` checks session actor, limited named participant sharing, document expiry, returns 900s signed URL. | `consultantConfidentialityController` changes expiry/shares; parent deliverable/uploader cascade and archived state need lifecycle proof. Must not resurrect expired documents or bind mutable permission metadata into immutable encryption context. |
| Franchise corrective-action evidence | `franchiseController.uploadActionEvidence` / admin wrapper -> `franchise_action_evidence`, `franchise-evidence/<application>/<action>`; list signs each object for 600s, owner/operator/HQ scope. Activity timeline references filename/note; latest case FK change re-points evidence to support cases. | Legal hold/remediation history, audience at playback, provider object lifecycle, and committed reservation must be proven. Unlike application checklist files this is a separate non-encrypted namespace. |
| Local delivery proof/item photos | `localDeliveryProofController`, `localDeliveryItemPhotoController`, `localDeliveryIntegrity.consumeProof`, `delivery_proof_uploads` -> `delivery_proofs` plus item-photo rows, receipt/document service. Download checks verified proof, job/customer/helper/internal driver and returns 120s bearer. | One-time staged object linked into multiple durable rows, consumption/return recovery, proof hash and receipt state must be preserved. Inventory of both upload and consumed references and cancellation/expiry needed. No PIN/payment flow change. |
| Logistics shipment docs | `logisticsShipmentsController` writes `shipment_documents.file_url`, scoped signed read after normalized stored reference. | Legacy reference normalization and uploaded vs caller-supplied URL provenance, shipment ownership, retention and provider contract need separate proof. |
| Chat payment proof / ordinary chat and guest attachments | `chatProofOfPaymentController` upload or previously issued scoped key -> payment proof attachment; download authorizes and signs 600s. `messageController` conversation/guest folders, JSONB arrays, upload-only and key-issued-here gates, compatibility signing of legacy keys. | Shared/retried attachment references, attachment-before-message staging, guest audiences/token expiry, retention/redaction and re-signing/read paths. Do not change payment or message delivery rules. No blanket encrypt of URL strings. |
| Support conversation attachments (non-restaurant) | `supportConversationsController` / public support, `support_conversation_messages.attachment_url`, upload-only and guest/conversation history/read paths. | `supportConversationRetentionCleanup` and redaction enqueue legacy reference; preserve shared references and token/case access. Restaurant support stage does not cover this table. |
| Work-agreement evidence/documents | `workAgreementController` writes private uploaded object keys to `work_agreement_documents` and `work_agreement_evidence`, presents signed URL per party; legacy URL fields coexist. | Legal contract evidence, audit/party and erasure/hold policy, exact stored vs external-link provenance. Existing drawn-signature encryption is not document-byte encryption. |
| General dispute and Direct intake attachments | `disputeController` private reference and signed evidence download; `directController` attachment key JSONB + signed result. | Unify canonical references and authorization lifecycle; distinct from Credit dispute stage. No new public link or unsigned route. |
| Equipment/tool rental evidence and safety docs | `equipmentOperations` uses `tool-rentals/evidence` + getPublicUrl; `toolRentalDisputesController` safety document path uses public URL helpers. | Actual storage public prefix includes `tool-rentals/`. Security/privacy/product decision needed to separate formerly public evidence from intended listing media. Never silently privatize listing images or falsely classify entire prefix as private. |
| Learn practice submissions | `learnerTraining` private submission upload, existing owner/mentor-consent/admin/moderation signed read. | Review consent withdrawal, moderation retention, submission shape and provider reference chain. Not a public guide-video migration. |
| Business appointment documents / expense receipts / supplier or trust links | `businessOwner/workJobsService` and `businessExpensesController` accept URL fields; `sourcingService` accepts supplier document URL arrays; registry includes numerous trust/compliance URL fields. | A URL column is not proof app owns the referenced bytes. Separate app-owned object provenance from external references. No fetching arbitrary links or external files to backfill. |
| Public profiles/listings/images/videos | `utils/storage.js` public allowlist (avatars, business logos/covers, helper covers/gallery, jobs, public uploads, partner products, tool rentals), media publishing/visibility routes. `business_media_assets.content` BYTEA migration 369 is explicitly public logo/cover fallback. | Provider encryption-at-rest posture may be reviewed separately; app-layer private gateway would alter publication semantics. Do not modify public branding/media under this workstream. |
| Provider identity raw images/biometrics | `identityVerificationService.js` forbids persisting raw ID images, document numbers and biometric data in the Credit rail; `oxsteedVerifyService.js` records provider metadata and shortest-delete-with-session policy. | No demonstrated legally retained raw provider-image family. Do not collect new data or change provider retention under encryption pretext. Staff/franchise uploaded docs above are distinct authorized storage contracts. |

No new candidate was safely eligible for a **complete** source-only encrypted
upload/read migration at this checkpoint. Remaining retained private files
reviewed use provider/local signed URL semantics, incomplete independent
reference/retention fencing or mutable consent/recovery rules. The one
provider-independent SQL binary upload store is explicitly public branding.
No production bucket or actual objects were inspected; the table is evidence
of source wiring, not a claim of all live copies.

## Best next implementation: Business Launch private advising documents

Migration `20261116163000_business_launch_attachments.sql` gives a precise
scope: UUID row/request, uploader FK RESTRICT, unique private storage key,
closed visibility set, size <=10MiB, SHA-256 file digest, filename/MIME,
tombstone, deleted-by FK. Request parent has ON DELETE CASCADE. The sole
canonical writer calls `uploadFile` before inserting the row; on exception it
may directly delete the object without a durable uncertain-commit proof. The
delete route first tombstones, then queues only the original key, without
atomic durable registration. Parent cascade can remove the row outside the
HTTP delete handler. Existing cleanup `stillReferenced` lacks this family,
so a naive shadow column/publisher would create stranded or incorrectly
deleted bytes and would leave bearer-based reads unchanged. Synthetic SQL
tests demonstrate this cascade and audience boundary. No actual defect was
fired against production.

To implement safely, first deliver an independent storage-lifecycle batch:

1. Retain the existing private 10MiB upload/scan/content checks. Introduce a
   source-key reservation before provider write; acquire queue and current
   request authorization/version fences with independent durable reservation
   connection and bounded pool concurrency; do not hold an unbounded lock
   during request/store wait. On unknown commit, refresh reservation outside
   writer transaction; never direct-delete a possibly committed key.
2. Add an opt-in encrypted metadata pointer only after writing verified
   ciphertext to unique `private/encrypted-business-launch-attachments/<random>.enc`.
   Deny signing/public/local serving that reserved prefix; allow listing only
   in the owner-controlled namespace orphan scan with bounded pages. Use the
   existing explicit wrapped uploads-purpose keyring, strict v2 canonical
   envelope, authenticated context binding immutable attachment/request/source
   and shadow key, validated size/hash/type, and bounded stream readback. Bind
   immutable identity not mutable current audience or erased review metadata.
   Keep exact original until independently authorized retirement; ciphertext
   pointer alone does not prove conversion. No new generic crypto.
3. Add dual-reference cleanup checks and queue both keys atomically with
   authorized soft-delete; define parent cascade/retention/erasure handling
   within existing policy before enabling the writer. Rotation must preserve
   source match and current access/hold decisions, queue old ciphertext only
   through the same durable reference fence. Unknown commit/timeout/readback
   failure must preserve potentially referenced data; no fallback plaintext
   publication. Audit independent R2/local object retention and backups.
4. Preserve legacy JSON `{url}` while source/read gates remain OFF. Introduce
   a separately authorized authenticated content response using the same
   case, current assigned consultant, visibility and tombstone checks;
   recheck them after authenticated bounded read immediately before release.
   Update both client consumers to download a blob via authenticated API with
   session/route fencing, safe filename, no-store and object URL cleanup.
   Do not return encrypted objects or decrypted content as public/bearer URLs.
   Strict reads fail closed on absent, malformed or wrong-scope ciphertext
   (never a legacy fallback); do not enable until all retained objects
   independently verify and legacy client compatibility is owner-approved.
5. Owner-controlled backfill, verify and rotate operations must scan all
   authorized retained rows, including approved retained history, with
   complete census and exact hash/byte readback, latest key ID and ownership
   proof, no unresolved/missing/oversize or stale objects; byte contents,
   names and locators never enter proof report. Test failed provider put,
   readback mismatch, wrong-key/row/case swap, concurrent case reassignment,
   deletion/cascade during write, stale queue lock, unknown COMMIT, and
   expired URL/key retirement. Verify recovery before deleting plaintext.

Do not add a migration simply to create unused encrypted columns without
the above object lifecycle. The next stage should use the already-reviewed
shared storage reservation/readback pattern, not invent a new crypto format.
Migration slot 20261227060800 was not consumed by this proof-only branch.

## Synthetic verification

`remainingPrivateUploadSourceProof.test.js` invokes actual Business Launch
controller functions with fake party IDs, fake attachment bytes and mock
storage/DB dependencies; it checks applicant/consultant/admin/stranger
visibility and uploader deletion boundaries, missing/tombstoned reads, JSON
locator redaction and all eight prior source-off stage constants. The optional
PGlite test uses actual canonical DDL, synthetic users/request, in-memory
provider mocks and actual controller SQL to exercise upload, forbidden read,
allowed read, tombstone, and FK parent cascade. It neither accesses a network
nor proves provider cleanup; the latter is the gap. Set
`PRIVATE_UPLOAD_PROOF_PGLITE_MODULE` to an authorized local PGlite module and
use the Node VM module flag when required. Keep all live credentials, existing
objects and user records outside these tests.

### Business Launch follow-up: executable object and ownership proof (still inert)

`server/security/businessLaunchAttachmentProof.js` is a deliberately isolated
proof module, with all source writer/read/owner gates hard-off. It does not
import the database, storage provider, route, cleanup service, or public
signer. The only public owner function refuses before any I/O; the actual
fixture primitives are exposed only under test mode. No new schema, registry
entry, or runtime integration is claimed.

The prospective object envelope reuses the existing explicit wrapped
uploads-purpose v2 keyring, refusing bootstrap/legacy active keys and
duplicate keys. It binds exact immutable case/request UUID, attachment UUID,
uploader (currently RESTRICT FK), canonical source key, fresh reserved shadow
key, original filename, closed MIME enum, byte size and existing SHA-256
digest. The source namespace must match the exact request UUID; the shadow
namespace accepts only a random 64-hex locator with .enc. It validates
canonical v2 segments, authenticated bytes and existing digest, enforces the
10MiB source cap and a calculated ciphertext cap, rejects missing/wrong
scope/tampered source or shadow, and distinguishes active from retired key
readback. Row proof returns metadata-only status and always false
activationReady. Tombstoned rows return retentionUnresolved without object
reads; no object-retention authority is inferred from a deleted_at value.

A synthetic authenticated content gateway checks current authoritative
fixture attachment, request and actor before reading shadow bytes, then
rechecks actor, live request association, visibility, tombstone and immutable
ciphertext context before returning a Readable. Party reassignment, visibility
revocation, tombstone and pointer replacement during read fail closed without
returning any stream. Only the shadow is fetched in this contract; no
fallback to plaintext object and no public/signed URL. A bounded injected
read adapter rejects missing, oversized or hanging streams. This is not an
HTTP endpoint, existing client contract, or proof of a provider adapter:
the fixture has no network, and a real provider integration must explicitly
adapt cancellation, process-wide concurrency/memory limits, immutable key
generation, durable reservation and safe content-serving headers. The
reserved prefix is not yet enabled in storage or its public/signed guards,
so this code must not write real ciphertext objects.

The additional PGlite ownership proof uses actual legacy attachments DDL but
a **fixture-only** prospective independent object-ownership ledger (not a
migration). Independent reservation commits precede a simulated writer. A
rollback leaves both reservations intact; successful/uncertain commit leaves
both attached references. The ledger's attachment/request IDs intentionally
survive parent cascade, so removing the canonical attachment cannot make
either object immediately eligible for deletion. Both become
retention_pending instead, with no delete-authorized transition exercised.
This demonstrates a necessary integration shape; it does not prove actual
queue-worker concurrency, provider publication/rollback or that the desired
policy permits preserving a locator after lawful erasure.

Required architecture gate before implementation/activation: owner-approved
retention/legal-hold treatment of the independent object ledger, transaction
and provider failure/unknown-commit semantics, authoritative actor/permission
revalidation at byte release, reservation/cleanup lock ordering and complete
reference integration. Test actual cleanup worker concurrent with publication,
late provider writes, parent cascade and explicit tombstone/erase, and separately
review ledger metadata minimization/disposal timing. A migration without that
proof could itself extend retention or orphan objects; therefore migration
20261227060800 remains unused. Existing JSON URL clients and existing
plaintext storage/deletion behavior remain untouched.

Both focused source-proof suites, including the optional PGlite actual
canonical DDL fixtures, passed 35/35 tests. No real files, object store, identity
provider, customer record, credentials or production operations were used.

## Business Launch source-lifecycle candidate (2026-12-30, isolated proof)

This is a **source-only prerequisite**, not ciphertext, a production census,
a provider read/write, or a release authorization. No migration, auth role,
encrypted registry status, or source-off private encryption flags change.

The existing mounted controller now generates an exact canonical private key
(in the existing practice-world scope if applicable), registers an insert-only
24-hour durable cleanup reservation before acquiring its writer connection,
locks that same queue row, rechecks the current request audience and visibility
under a parent share lock, then performs the bounded explicit-key write and
inserts the attachment in the same writer transaction. There is a per-process
two-upload admission cap, 30-second provider abort signal, 5-second lock
timeout and 45-second idle-in-transaction ceiling. A failed or uncertain put
or commit refreshes only the exact already-durable reservation after the
transaction; it never deletes a possibly committed object. The normal cleanup
worker recognizes this exact source namespace, takes the same queue lock,
and protects live references before deletion. The source-key shape is not
a general public/storage URL classifier.

Explicit removal now locks the current parent and attachment, rechecks the
existing uploader/admin rule, and atomically tombstones and queues the original
key using the same transaction client. A failed queue insert rolls the
tombstone back. No client/API shape change or ciphertext fallback is implied;
unexpected stored source keys are denied for removal rather than deleting
unverified bytes.

Synthetic acceptance, no credentials or network provider:
- `server/scripts/business-launch-upload-lifecycle.test.cjs` with explicit
  local PGlite module and no DATABASE_URL invokes the real controller,
  reservation and cleanup service; provider bytes/delete are stubs. It proves
  reservation before put; exact audience; active reference keeper; rollback
  on queue failure; repeat delete; committed SQL after lost acknowledgement;
  assignment revocation between initial read and put; key shape.
- `server/scripts/test-business-launch-upload-locks.sh` uses a temporary
  native PostgreSQL cluster (socket-only) with exact current migration files;
  the queue lock and parent share lock deny the concurrent worker and
  reassignment (55P03), both proceed after commit.
- Existing focused Jest source-proof assertions were updated to reflect the
  new actual transaction and queue semantics. Hosted CI must run them; the
  local dependency-backed Jest launcher stalled before its tests ran.

**Do not activate or roll back blindly.** Older cleanup code does not consult
Business Launch active references and could delete a new due reservation;
the release must retire or positively fence old cleanup workers before due
time and keep the fence through any rollback to old code. The explicit delete
path does not solve parent ON DELETE CASCADE after a previously kept queue
reservation has been removed; that remains a separate durable retention
decision (including legal holds). Existing 900-second bearer downloads also
remain unchanged; an authenticated content gateway, encrypted shadow/keyring
stage, legacy actual byte census/readback, exact scope/custody and provider
retention review remain prerequisites. No claim of private object encryption
or complete lifecycle is made by this source batch.

## Business Launch download source-authorization follow-up

At base `7f618dfbf987575a1a2628531027c72a02491405`, the mounted download checked the actor/visibility once, then passed the persisted `storage_key` directly to an asynchronous generic signer. The signer is not an attachment/request authorization boundary. A mismatched stored private key could reference another case or even another namespace; reassignment, visibility change or tombstone while signing could also leave the response issuing a stale bearer capability.

The bounded source correction preserves the existing JSON `{url}` contract while requiring the exact canonical generated key for the stored request ID and the actual scope resolver's current practice namespace (no automatic remapping or trust in a claimed world prefix), both before signing and after a fresh read. Before delivering the URL, require the exact unchanged current row, assignment, audience and storage pointer and the actor's current access. Missing rows, cross-case keys, external URLs, wrong world and changed state fail closed; no signed URL is returned in those responses. Previously minted links cannot be revoked by this change; there is still a bearer TTL of up to 900 seconds and a remaining release-to-use race after the last database read. Full authenticated byte gateway, durable shadow reservation/parent-cascade lifecycle and object census are still required. No blanket private object encryption, provider or public storage policy change.

Actual controller and cleanup fixture using the exact legacy DDL in disposable PGlite passed 2/2 suites, including all prior upload reservation/uncertain commit/cleanup assertions and new cross-case key refusal, committed ownership/tombstone change during fake asynchronous signer, no leaked URL. Pure resolver tests also enforce standard vs practice mode key identity. Additional mounted-controller Jest regression cases preserve old audience tests and cover foreign namespaces, visibility/assignment/pointer changes, and tombstone; hosted execution remains necessary. No real objects, data or signed provider requests were accessed.

Tool rental safety documents are an explicitly public product surface when the listing passes its public availability gates; they cannot safely be globally privatized under this batch. Private condition/dispute evidence currently uses the broadly public `tool-rentals/` namespace and some small-file inline base64 fallbacks. Separately distinguish condition evidence from listing imagery and public safety documents, audit exact object/URL provenance and previously issued links, then migrate after a privacy and retention decision. No public prefix was changed.
