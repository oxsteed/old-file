# First primary-message writer-copy cohort: source-only, no strict cutover

Exact original source-off base #1669 096c8606e91177e921aeb4ab8d0ded74ddea9f02;
source-off candidate 31fea06b1541334be60b5530a6e5c4aeb3030fe8 had both
`STAGE_CANONICAL_PRIMARY_TEXT` and `CANONICAL_PRIMARY_TEXT_APPROVED`
false in conversationSendPolicy; no environment/route parameter can select
them. This **hypothetical activation child** sets only those two literals
true for isolated source-selected proof. The name of the second literal is
not itself actual owner consent. Do not push, merge, install or activate
this child until the owner separately approves the precise writer-copy
scope and the real runtime compatibility/recovery/old-writer gates pass. This is deliberately separate from broad primary stage/read,
owner maintenance, edit-history, erasure, scheduled-message, notification
and Business Hub mirror gates. Existing installed
20261227034000_primary_message_content_envelopes.sql is sufficient for
new primary copies. No active migration, real data/key/role/provider
operation, new payment or deployment.

## What the existing source actually permits

* `messages` has conversation_id, sender_id, message_type,
  client_message_id, content, attachments, metadata, reply target, etc.
  The common `messageFull` and `scheduledFull` SQL shapes overlap; food,
  profile, guest claim, support, shared cart, payment/POP, quote/booking/
  agreement artifacts and other writers also use plain text in existing
  canonical conversations. No stored immutable writer-route provenance.
  The primary sidecar's message_id FK, v2 envelope, version and update
  time are not a cohort marker. The existing content UPDATE trigger
  deletes the envelope even on same-value edits, by design.
* `messageController` canonical direct route and
  `businessMessagingController` linked customer route share
  `conversationSendPolicy.insertConversationMessage`. Ordinary direct
  customer→business messages are mirrored to Business Hub separately
  **after commit** by ensureBusinessConversation/mirrorMessage. The
  linked Hub route creates the workspace mirror first, canonical primary
  original and same transaction durable notification, then links exact
  legacy_message_id before commit. Team messages have no canonical
  primary counterpart.
* Hub reads are from `business_messages`, not the primary sidecar.
  `businessMessageBodyEncryption` strict preview/thread/replay and
  stage are independently false. Its
  `business_message_body_private` schema is only in
  server/staging/business-message-body-encryption/schema.sql, not active
  migrations. Primary encryption alone cannot make Hub body reads strict.
* Current primary strict global READ_PRIMARY_MESSAGES is not per-thread:
  getConversations/latest, getMessages/reply/headers, filtered search,
  send replay/quote, delete/edit/history, local gallery and other readers
  use that global selection. Other families such as global Starred,
  subject export, support/admin moderation, scheduled due-on-thread-load,
  primary message-notification outbox + notification body/JSON and
  postcommit provider/digest/mirror paths have independent flags/contracts.
  FTS still observes original plaintext and strict search intentionally
  refuses content query. No complete mixed-thread reader strategy exists.
* The previous source-off native matrix covers representative 15 direct
  caller transactions, not arbitrary use within a conversation. Explicit
  unsupported Credit/refund, support opening, attachment scope, shared
  cart/lost-response, tip completion replay, other variants and unlocated
  messageModel importer remain. Turning on broad STAGE would change those
  behaviors. Finance/provider effects before artifact insertion mean a
  DB trigger that rejects only the final message is not enough to protect
  external or earlier domain effects. The actual main owner role earlier
  verified superuser/bypass RLS/DDL/TRUNCATE is not structurally fenced.

## Small no-DDL first writer-copy candidate

With the separate literal stage and approval enabled in a future reviewed
release, only actual canonical send entry points choose explicit stage=true
on the existing primary helper for ordinary authenticated jobless text:

* Personal direct exact customer/helper and distinct current retained
  users, no business or job, no reply, no media/metadata, valid client UUID
  and no reserved marker. Exact current active conversation locked and
  participants/sender pinned, including explicit finalization denial even if
  older lifecycle fields are inconsistent. No new route authority. Other body/thread
  shapes continue through existing legacy/global selection.
* Linked customer Hub workspace (no standalone team, attachments, job,
  direct→business asynchronous mirror). Parent workspace and canonical
  linked conversation already locked by actual route, exact business,
  customer, retained owner and actors/current membership checked; stage
  verifies canonical fresh reply scope against actual workspace assignment
  and existing route grant, never widens. No body capture into the
  uninstalled Hub sidecar. Both existing mirrored plaintext body and
  canonical primary original+current-key authenticated v2 envelope,
  mirror link and durable notification intent remain one actual TX.
* Existing direct/Hub idempotency first compares current authorized actor,
  body, request UUID, attachment absence. Scoped new send/replay also
  reads exact locked canonical primary row, plain text/metadata/reply
  shape, retained unedited/nondeleted state and current active-key AEAD;
  Hub verifies exact plaintext mirror identity, link, actor, content and
  no files against that primary row. A historical absent/corrupt shadow
  returns conflict, not fabricated backfill; exact matching current
  encrypted row may be acknowledged, but never claim historical writer
  route provenance from these columns. Same key never creates a second
  original or notification. Other legacy idempotency semantics outside
  this scope remain unchanged. No broad payment/provider action is
  newly blocked or enabled.
* Notification intents still contain existing plaintext body and
  notification/Hub mirrors, history, attachments, search and FTS are
  independent. Postcommit socket/fanout remains existing contract.
  Consent/current membership beyond the transaction and other
  concurrent permission-definition/role editors still need independent
  proof. No E2EE, complete encryption, strict reader, retirement or
  feature gate activation is asserted.

In the actual restricted socket-only PG16 fixture, explicit isolated
test gate substitution kept global stage/read false. Genuine direct and
linked Hub transactions verified same restricted role/PID/XID for new
original+current-key envelope+intent and Hub mirror, exact Hub link/body
readback, 200 verified same-key replay vs changed-body/corrupt/cross-link
409, inactive member 503 before mutation, invalid key503 and outbox SQL
failure500 roll back both originals and mirror; direct and Hub concurrent
same-key pairs each 201/200 with one row. Separate metadata send under the
same scoped conversation still writes legacy plaintext; actual existing
invalidation trigger removes new sidecar on same-value legacy edit.
The read-only aggregate on that synthetic conversation before any
cleanup is exactly total=3, missing=2 (one unrelated noncohort text,
one invalidated previously staged row), proving that neither missing
rows nor sidecar presence identifies historical route cohort. Gate OFF
normal new direct row has no envelope, all earlier stage/legacy fixture
cases retained. Three focused Jest suites, six tests passed, one optional
PGlite skip (8.507s), actual controller+native PG not mounted HTTP. Fresh
hosted full CI, exact current runtime and rollback, role/catalog/keys and
backup proof plus explicit owner authorization before any activation.
This first copy scope's ordinary edit can invalidate the envelope while
its reader remains legacy; it is not uninterrupted encrypted-copy
coverage. Scoped edit preservation and replay history need explicit
owner/product policy before presenting that claim.

## Minimum additional prerequisites for a strict per-conversation pilot

Do not switch a reader based on current presence of a sidecar, read
fallback, type/status, or a guessed route classification. Instead a
separately reviewed additive schema needs a **persistent immutable owner
enrollment** for specific canonical conversation IDs and exact generation,
not app mutable/toggleable. Enrollment is whole conversation (not row);
include exact linked workspace/business ID where appropriate and refuse
ambiguous/missing links. If historical route-level evidence is ever
required, separately bind immutable trusted origin/generation at first
insert, not client metadata or inference from existing rows. Do not
invent provenance for historical messages.

Under the real restricted runtime/migrator separation, apply owner-only
cohort table + immutable ownership/FK/unique linkage and controlled
enrollment transition. App cannot insert/update/delete enrollment or
reparent protected messages/links; nonmember old writer behavior remains
unchanged. Reuse exact staged primary deferred constraint and AAD
invalidation design but scope to enrolled conversations for **every**
insert, body/AAD update, sidecar mutation, revival/erasure, deletion/
retention and reparent attempt. The shape fence alone cannot authenticate
AEAD. Lock enrollment and parent consistently with every app writer,
and fail closed on missing current key/envelope. The structural fence
must deny old raw writes in an enrolled thread even if route is bypassed;
owner credentials must not be used for ordinary runtime.

Every unsupported application route that can touch an enrolled thread
(e.g., scheduled/profile/guest/food/cart/artifacts/credit/refund/tip/
support/trust/admin/away/legacy model) needs a real **pre-side-effect**
admission rule or exact fully verified encrypted transaction, including
other current message types, financial/provider/attachment effects and
domain/notification copies. The central helper rejection at final
artifact alone does not prevent earlier committed side effects.
Existing legal erasure and ordinary delete/read receipt semantics must
remain safe. Scoped edits must archive previous body in authorized
encrypted history and maintain both original and sidecar while honoring
erasure, no plaintext fallback; old and unreviewed writers cannot
invalidate protected copy. Enrolled Hub additionally requires separate
mirror schema/ACL, exact mirror writer and authenticated mirror reader
parity including direct business async mirror/reconciliation; no orphan
primary, mirror or wrong link.

One owner-approved maintenance fence: exact current release/role/catalog,
wrapped key and independently authenticated restore; old web/worker/job
drain/no old-origin DB sessions, preflight measured protected roster and
currently allowed operations; apply reviewed additive scoped fences and
owner-only enrollment transaction, owner-only bounded authenticated
census/backfill of complete enrolled history with exact denominator
retained/erased/blocked/ambiguous, zero retained missing/corrupt/mismatch/
wrong key, no blocked or ambiguous. Repeat independent RR aggregate
proof after writes; prior 139 copied messages is historical evidence
not current roster-specific completeness. No raw IDs/bodies/keys in
outward receipt; private exact roster/source/catalog digest required.

Only then admit narrow per-thread authenticated primary history/reply/
preview reader selection from immutable owner enrollment in the same
authorized transaction, never from sidecar presence. Strict reads
fail closed for missing/corrupt scope. If global inbox/search/Starred/
export/notification or other reader still reads original on enrolled
rows, describe pilot as thread-detail-only, not all reads encrypted;
better ensure explicit enrolled-row equivalent authentication or
deny nonreviewed consumer before body exposure. Keep broad global
flags OFF until complete parity. Verify actual role negative,
old-writer/reparent race, current scope/erasure/recovery/rollback
under staged schema; old rollback is incompatible with the protected
cohort unless proven exact retained-schema bridge, never silently drop
fences or reopen unsupported side effects. No plaintext/FTS retirement
until every enrolled copy and export path and encrypted recovery proven.


## Hypothetical selected-source validation and deployment decision

The only runtime delta from source-off 31fea is the two independent
canonical-copy literals. Whole primary/read/erasure/owner/history,
scheduled/notification/mirror and all other gates remain as before.
The native monolithic fixture explicitly saves the initial selected
source true, runs the prior broad-stage/legacy rollback matrix with the
new independent gate temporarily false, then restores the actual initial
source selection for the new scoped phase. That phase asserts actual
primary insert/replay functions without stage/key interception and uses
only temporary synthetic wrapped keyring values in the disposable
process. It tests real selected-source positive, corrupt/missing shadow,
invalid current key, exact same-key replay, mixed same-thread legacy
writes, direct and linked Hub concurrent insert, and exact rollback to
legacy gate false. Synthetic missing counts remain proof of why strict
read cannot infer classification.

The separate in-scope PGlite merchant reply fixture has the real installed
primary sidecar SQL, current retained actor/business and primary body
columns, current block-row schema needed by the existing shared send
policy, and synthetic explicit wrapped key; no blanket disabled scope.
Its primary copy authentication and attachment-exclusion assertions
complement (not replace) the restricted native proof. Other direct
message/reply/attachment/job/business-mirror/team/denied/no-client-key
fixtures do not enter this bounded scope and retain their tests unchanged.

Actual owner decision is separate from the literal name: approve only
new eligible ordinary text primary copies (no blanket reader, backfill,
strict mode, Hub mirror encryption, plaintext deletion, extra provider
or financial operation). Current 37/31/6 missing-only count is a separate
aggregate preflight supplied by the operator, not this synthetic test's
output and not evidence of immutable route cohort. A missing historical
copy is deliberately not manufactured by the scoped send retry; if a
previously committed exact same-key old message has no verified current
envelope, the new eligible retry returns 409. Old edits can still
invalidate copies. Owner must accept this limited behavior and complete
existing role/catalog/key/recovery proof and fresh protected CI before
a controlled release. Reverting the exact two literals restores legacy
send behavior without deleting any successfully written sidecars.

Local selected-source restricted native full fixture passed, 8.274s;
primary encryption full PGlite and exact contact inventory suites
also passed (7 assertions total across these three suites). The actual
merchant PGlite linked-reply/attachment/read/archive section passed as
an explicit temporary scoped copy of the fixture (2.392s, 1 test), using
PGlite 0.6.4 and Node experimental VM modules. The committed fixture
retains the unrelated subsequent storefront check; the full local run
stalled during that late food-controller dependency import on iCloud-
backed combined-stream/asynckit, even after trying an existing alternate
module tree (only ws version differs from lock, 8.23.1 vs 8.23.4).
Stopped only our own processes, no claimed full-fixture pass; no product
or provider mock added and no test removed from the committed source.
Fresh hosted exact dependency CI remains required.
