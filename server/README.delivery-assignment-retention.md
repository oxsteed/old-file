# Delivery assignment message retention and rights

This software does **not** establish or activate a legal retention policy. Default off. Existing unpinned messages remain retained for rights reconciliation; do not retroactively tag or purge them.

Before changing settings, the responsible legal/operations team must review a specific delivery-assignment messaging policy that explicitly covers message age (from creation; never before completed custody), retention days, historical received content, participant revocation/blocks, pending complaints, access requests, and scheduled erasure. Publish the reviewed version through the existing legal document workflow under category `data_retention`. A distinct reviewer, published live version, and effective date are required. Do not point to a generic document unrelated to this feature.

Configuration (deployment-owner controlled, empty/off by default):
* `DELIVERY_ASSIGNMENT_RETENTION_ENABLED=true`
* `DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_ID=<reviewed legal document UUID>`
* `DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_VERSION=<exact live version>`
* `DELIVERY_ASSIGNMENT_RETENTION_DAYS=<approved whole days, 1–3650>`

Existing privacy maintenance additionally requires `FEATURE_PRIVACY_RETENTION`; interactive delivery chat has its existing flag and wrapped messaging key requirement. No automatic deletion of unpinned content or old-version content. The current reviewed configuration must match immutable pins for new historical export/sweep. Revoke/pause by turning off the flag or archiving/replacing the legal document; retained prior versions need explicit scope review, never an implicit migration to a shorter window.

A verified subject's direct export may contain received retained text only for their exact currently authorized assignment or exact delivered/completed assignment with a matched current policy pin, unexpired age, both participants active, no deleted/pseudonymized participant and no block. This does not reopen interactive chat or restore a replaced driver's access. Prepared rights artifacts still refuse received-message text and require manual rights review so revoked content is not frozen into downloadable files. Expired yet held received text also needs review; authored retained text remains in subject export. Request reconciliation via the existing privacy access request workflow, never via generic admin raw message access.

The bounded daily sweep redacts only exact delivered/completed pinned rows past the approved age. Open delivery issues, driver disputes, pending/processing/awaiting-user access requests, and unresolved erasure requests hold the text; pin mismatch or active/released assignment does not purge. No real provider or customer actions are involved. The original message identity and immutable retention tombstone remain; verified export includes aggregate `delivery_message_retention.erased_count`, never another participant’s private content or raw retention binding metadata. Existing independent sender-erasure behavior remains authoritative. No automatic historical retention backfill, no change to financial/custody records, and no policy activation included.

A live document-level compliance hold now also blocks expiration. Creating
or extending a hold, or reopening a previously resolved delivery issue,
driver dispute, subject access request or erasure request, serializes with
the same parent locks as the retention worker. The worker re-reads these
holds after locking the exact job, participants and reviewed document.
Older writers cannot omit the immutable retention tombstone or redact
retained assignment content without the independently authorized,
already-pseudonymized sender disposition. The transaction-local worker
marker is an accidental-writer fence, not a replacement for authorization,
the exact live reviewed pin, or the database hold checks. This change
neither configures a retention policy nor starts additional automatic
erasure.
