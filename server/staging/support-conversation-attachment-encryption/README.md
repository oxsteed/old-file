# Support conversation attachment protection — inert fresh-writer prerequisite

Exact reviewed combined base `ac670adb7b1871a85000ae0bd040a5757bebc909`.
The prior owner-approved offline aggregate reported two meaningful
`support_conversation_messages.attachment_url` values. This source work
does not inspect or remeasure them, contact a provider, fetch a URL, use an
actual account/key/object, or classify those two rows as app-owned. No
new migration, runtime import, role grant, encryption registry promotion,
or activated gate.

## Actual source authority and lifecycle

- `supportConversationsController.addMessage` (:2207–2254),
  `conversationMessageController.addAttachment` (:201–245), and
  `publicSupportController.addGuestMessage` (:286–335) are three independent
  upload-only writers. Current code rejects pasted URLs (or never accepts
  them), uses the authorized upload/scan/quota middleware and
  `uploadFile(...,'support-conversations',...)`, then stores the signed URL
  in `attachment_url`. The generic and guest callers ask for seven days;
  `storage.js` clamps all signed downloads to 900 seconds. Neither durable
  storage key, byte size/hash, nor signed-mint provenance is recorded in
  this table. A URL string is not authoritative object custody; legacy
  imports and historical writer behavior cannot be inferred from today's
  upload-only routes.
- These writers upload before SQL transaction completion; error and
  duplicate compensation include direct `deleteFile(uploadedKey)`.
  A lost commit acknowledgement can leave an authoritative reference while
  old compensation deletes the object. The initial authorization/guest
  token also requires a current locked recheck at put/commit. Source
  reservation, replay, admission and exact readback need the same durable
  treatment as approved private upload families.
- `supportConversationsController.getConversation` (:486), history
  (:538), attachments (:741), message/socket and delivery events,
  `supportRoutingController.loadConversationMessages` (:75),
  `conversationMessageController.getMessages`/returning *, and guest read
  (:274) currently project the stored signed URL. Email/export and client
  preview/retry paths need a new authenticated content-only contract;
  an encrypted URL string would still be a stale bearer credential and
  would not protect the object's bytes. Normal strict projection must
  return no source/shadow key or signed locator. Customer/guest internal
  note exclusion, exact current business/assigned-agent/owner/guest-token
  scope, revocation, expiry and no-store download are release gates.
- `redactSupportMessage` (:1478–1498) and
  `supportConversationRetentionCleanup.js` (:27–33) clear the locator then
  queue deletion after commit; failure can leave untracked bytes. Generic
  `conversationMessageController.deleteMessage` (:125) physically deletes
  the message without the same durable queue entry; database parent cascade
  can do likewise. Conversation merge (:1820) rebinds message ownership.
  A shadow must be invalidated or rewrapped under exact current authority;
  no retained original/attachment is restored because a legacy URL remains.
- **Confirmed cleanup gap:** `storageCleanupService.stillReferenced`
  iterates `attachment_url LIKE '%' || key` for this family. The actual
  synthetic SQL test shows a stored signed URL with a query after the key
  is not matched by that suffix predicate, even though it points at the
  same lexical key. Do not delete referenced bytes or blindly remove query
  strings to infer custody. Existing `resolveKey`/configured-host
  `knownObjectKeyFromUrl` and `extractKeyFromStoredUrl` are lexical
  resolvers (the latter accepts a local-route marker); none proves a
  particular message owns an object. A separately reviewed exact
  reference/queue fence is required.
- The existing private restaurant-support attachment module uses a
  different table, ownership, raw key, retention and reserved shadow
  namespace. Do not combine their data or alter public logo/listing/media
  prefixes. Webhook ingress and unified historical support body migration
  do not establish attachment-byte provenance for this family.

## Staged narrow adapter

`server/security/supportConversationAttachmentEncryption.js` has three
literal OFF flags and no runtime imports. Only a future **fresh authorized
upload writer** can supply a bound message/conversation, exact server
generated private raw key `support-conversations/<32hex>[.extension]`,
scanner-approved bytes and MIME, and the exact freshly minted URL. A
mandatory independent trusted local mint/ownership verifier must prove the
binding. Current runtime does not implement it or store a durable raw-key
receipt: the only positive verifier is the explicit synthetic fixture;
an arbitrary URL or a lexical key match alone is denied. Practice-world
keys are deliberately unsupported pending exact world custody review.
No actual historical row is eligible through this adapter.

The adapter never parses/fetches a stored URL: it reads only the verified
raw private key, checks exact supplied bytes/size/SHA, creates an
insert-only durable reservation for a new unique encrypted shadow before
any shadow put, locks the queue and exact active canonical row, encrypts
using an explicit wrapped uploads DEK, writes/readbacks the bounded
ciphertext and verifies authenticated bytes and active key before inserting
sidecar metadata. Errors/uncertain COMMIT refresh only the existing
reservation, never directly delete a possibly committed object. Two
in-flight operations, 10 MiB source limit, bounded object I/O from the
existing private attachment helper. The trusted mint verifier must be a
local receipt check, not a provider request under the lock.

AEAD binds message/conversation/sender (including guest null), type/channel
and agent flags, retention/creation epochs, filename digest, exact source
and shadow key, URL digest (not raw bearer), byte digest/size and MIME.
No legacy ciphertext/plaintext fallback. Strict post-authorization read
returns bytes, MIME, size only from the exact encrypted shadow; no
source object fallback. The caller remains responsible for actual
authorization and safe download response (never expose the object key,
filename/locator/PII or arbitrary inline content).

`schema.sql` is outside server/migrations, contains no runtime grants,
and revokes PUBLIC access. Narrow fixed-search-path definer triggers
require an unredacted/unexpired canonical source for insert and atomically
enqueue the exact unique **shadow** before dropping its sidecar on
attachment change, redaction, expiry revision, reparenting, or parent
delete cascade. Status/read/text-only updates preserve the attachment.
An unrelated existing queue reason (including a hold) is not overwritten;
canonical mutation rolls back rather than losing custody. This is a
synthetic fail-closed boundary, **not a legal-hold or erasure policy**.
Natural expiry immediately denies reads but physical cleanup awaits the
reviewed retention process. Original source cleanup, legal hold/rights,
and existing plaintext URL/byte lifecycle remain separate.

## Acceptance evidence and activation blockers

- `contract.test.cjs` **2/2 passed locally** with explicit disposable
  PGlite dependency and no DATABASE_URL. Synthetic explicit wrapped key
  and rotation; tamper/row/conversation/sender/channel/retention/digest/
  size/MIME/key denial; source OFF/no query; actual original table migration
  files plus staged schema; missing/false fresh-mint authority, wrong
  scope/public/legacy URL denied before object calls; fake internal object
  stream readback, durable shadow reservation and exact bytes; no source
  fallback on corrupt shadow; actual lost COMMIT acknowledgement retains
  committed metadata and reservation; suffix bug reproduction; atomic
  invalidation and unrelated-hold rollback; expired/redacted denial and
  parent cascade queues all shadows. No provider or real bytes.
- `native-lock-acl.sh` **passed locally** against disposable socket-only
  native PG16. Actual separate restricted LOGINs cannot select/insert
  sidecar, execute trigger, or write queue; canonical writer status retains,
  redaction durably queues the shadow via narrow definer; concurrent
  canonical redaction blocked (55P03), unrelated-hold mutation rolls back
  (23514), parent cascade queues each shadow. Dummy object metadata in
  native ACL fixture, actual cryptography proven in separate contract.
- Exact current contact-read lexical inventory test **2/2** via lightweight
  assertion adapter; no new users SQL candidate (synthetic guest rows).
  No migration, open route, runtime role, or registry modification.

**No activation or blind rollback.** Before installing any new runtime
writer or sidecar migration: prove canonical source reservation + cleanup
reference ownership, exact fresh mint and provider object provenance;
prove actual intended restricted role/owner/ACL/schema; reserve the new
shadow prefix in generic signing/public/local-serving denial and exact
bounded orphan scanning; extend cleanup worker to fence the matching
reservation and protect active sidecar references. Old cleanup workers
don't recognize the new prefix and could delete a due live shadow; drain
or positively fence them and preserve the fence across rollback, no
unreviewed old-writer coexistence. Resolve parent cascade/source erasure,
privacy export and legal-hold policy before enabling trigger behavior;
a queue conflict must have an approved remedy without silently reviving
or erasing retained evidence. Build mounted customer/staff/guest download,
scope-current auth, websocket/DTO/export and retention acceptance tests.
Only after verified actual owner/provenance/bytes/readback and encrypted
recovery proof can legacy object staging be considered. The two prior
aggregate rows remain unknown, not encrypted by this work.
