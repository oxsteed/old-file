# Message content at-rest encryption (item 5): bounded first family

Base inspected: `ce23ac21a`. This is **server-side encryption at rest** using
the existing app keyring, not end-to-end encryption. Authorized app readers
can decrypt. No real message, identity, provider, production database or
actual custody key was accessed, and no production activation or deletion
was executed. Both source flags in
`server/security/restaurantSupportMessageEncryption.js` are false; runtime
environment variables and requests cannot enable either. The owner command
refuses before importing DB while stage is disabled.

## Actual message-family inventory (static direct SQL sites, not row counts)

The initial registry's phase-messages classification is not equivalent to
one message product. These canonical stores and relationships are separate:

| Table | Direct INSERT sites in active server controller/service/model/job JS | Actual constraints and next scope |
| --- | ---: | --- |
| `public.restaurant_support_case_messages` | 1 in controller at base, now 1 in helper | Chosen first batch: BIGSERIAL row + case, original body and nullable translated body, own case vs restaurant/respond/assigned-store vs manage_support admin, exact client id retry. No body search/index or mirrors to another message table in this family. |
| `public.messages` | 19 sites in 17 files | Live send `messageController`, model and chatController; admin/superadmin, supportChatController, message reminders, scheduled delivery, agreements/payment/booking/quote/shared carts/trust/food. Edits and soft deletion in messageController, privacy retention overwrites body in privacyRetentionService; previews/notifications/moderation and admin list detail also read content. Shared messaging UX not changed. |
| `public.guest_profile_chat_messages` | 16 sites in 10 files | GuestChatController (4), chatController (2), chatClientIntakeController (3), messageController, quote/agreement/proof/booking/credit-payment mirrors, guestChatSessionTimeout system messages. Session UUID + row PK + verified guest/session ownership; sidebar previews in messageListController and mainAppController and moderation in conversationsAdminController. Guest retention job removes session/messages. |
| `public.support_conversation_messages` | 17 sites in 11 files | supportCaseService (two conditional statements), supportCasesController (two), supportConversationsController (three), conversationMessageController, supportController, supportRoutingController (two), publicSupportController (two), supportChannelWebhookController, aiChatbotController, franchiseController, websocketService. Agent/guest/case role scope, external delivery/status, attachment keys, redaction and read/delete paths differ from restaurant cases. Retention cleanup explicitly overwrites expired content with a removal notice and clears attachments; new encryption must never preserve deleted content through an unredacted shadow. |
| Other stores | Not migrated here | Dispute/credit dispute/business/career/audit/consulting/direct/delivery messages, scheduled/outbound/notification metadata, system notes and JSON copies require independent scope and retention mapping. Public activity counts and operational metadata do not necessarily need decryption. |

Counts are static regex matches of `INSERT INTO <table>` in active
server/controllers, services, models, jobs, security, workers and routes
JS, excluding tests/migrations; some branches are alternatives, not
separate executed messages. Earlier encryption-roadmap design estimates
roughly 140 readers/writers for main messaging. A complete source/statement/
runtime reader inventory is still required for those three larger stores.

**Search remains unchanged.** Main `messages.content_tsv` is maintained by
a plaintext full-text trigger and `messageSearchController.js` matches
English `plainto_tsquery` **or literal ILIKE**. Existing
`utils/blindIndex.js:messageWordBlindIndexes(text, scope)` is a scoped
word-token HMAC primitive (casefold/diacritic/stopword/dedup behavior).
No actual message-word index table is installed by this first batch;
the existing primitive cannot reproduce stemming, substring/phrase or
ranking exactly. Token count and within-scope equality are leakage.
Search semantic change and owner-approved UX/quality evaluation must
precede any main-message search migration or tsvector removal. No unscoped
or invented searchable encryption, no new token indexes for restaurant
case messages that do not have body search today. No E2EE work or claim.

## Actual first family and authorization boundary

`restaurantSupportController.js:addMessage` previously contained the one
body INSERT, called from:
- createCase (the initial customer description)
- addCustomerMessage
- restaurantRespond
- restaurantInternalNote (internal visibility, no client id today)
- restaurantResolve (optional resolution note)
- adminAddMessage (OxSteed reply)

All existing calls own a `withTransaction` boundary; actual case status,
events, notification side effects and idempotency are unchanged for valid
actions. Inserts are centralized in `restaurantSupportMessageEncryption.js:
insertCaseMessage`. A source inventory test ratchets direct INSERT/UPDATE
coverage to this one helper. There are no independent body edits for this
table, no FTS columns, and no translation generator in these existing
paths. The nullable translation column is nonetheless migrated exactly
(including the difference between null and empty). No new translation or
missing content is reconstructed.

The only body-list reader is `getCaseDetails` used by getMyCase
(authenticated case customer), getRestaurantCase (exact restaurant, current
assigned location and support.view/respond grant) and adminGetCase
(existing admin route's `requireAdmin`, `manage_support`, no impersonation).
Insert/replay results are the other body readers. Other references in
`mainAppController.js` are count-only for noninternal messages. Existing
attachment URL remint, case event and delivery routing stay unchanged.
Strict mode selects metadata and ciphertext only, not plaintext message
columns, and additionally validates exact case ID and customer
`internal_note=false` before decrypting a row. Output has the same public
body/translation keys, never opaque ciphertext fields. Customer ownership
and restaurant/store/read grant are checked again before response in strict
mode; the admin's existing route-level grant remains authoritative for the
request, and case existence is rechecked. No new admin/export/bulk reader.

### Separate legacy replay safety fix

Standalone local commit `02609d0cf05d531dc86b7e39d4dd0f21b8dd93bf`.
The unique index was (case_id, client_message_id) and the old conflict
read scoped only by those two values. An actor could reuse a different
actor's client ID (including values returned in case messages) and get
that actor's row instead of their own accepted send. Similarly changed
body/language could be silently treated as a replay. Current internal-note
writer does not supply an idempotency key, so no claim is made that a
normal current internal-note creation could be replayed this way; actual
PostgreSQL fixture demonstrates prior query also returned an existing
internal row if present. Corrected predicate additionally binds exact
sender user, role, internal visibility and language, then checks the exact
original body against the normalized input. No translation comparison
because it was not a submitted request field. Cross-actor/role/visibility/
changed intent returns uniform 409 without previous row or side effects;
identical retry returns the existing message exactly and independently
scoped different-case keys remain valid. The staged helper retains this
fix in legacy as well as strict mode.

## Additive ciphertext and integrity

Migration `20261227022200_restaurant_support_message_encryption.sql` adds
four nullable fields: `message_encrypted`, `translated_message_encrypted`,
`translated_message_present`, `message_encryption_version`. Constraint
requires all four absent or a fully consistent v2 presence state, and
translation plaintext/ciphertext presence must match while old fields
remain. There are no data writes in the migration. Suggested registry
entries: ciphertext fields S2/encrypted using messaging purpose; presence
Boolean and version operational O1 justified as necessary null distinction
and envelope verification. Existing plaintext fields remain named debt.
Root integrates/regenerates registry append-only separately.

Existing keyring v2 AES-256-GCM, dedicated **messaging** purpose and owner
explicit wrapped keyring/KEK required (no bootstrap or v1 fallback).
The wrapper authenticates row ID and case ID, and immutable sender type,
internal visibility, language, client message ID and translation-presence
metadata under distinct AAD columns for body and translation. A variant
bit cannot turn an internal note into a customer-visible authenticated
message. The sender user FK is intentionally excluded from AAD—existing
ON DELETE SET NULL remains functional, no retained duplicate actor ID.
Strict syntax requires canonical v2/base64url, 96-bit IV and full
128-bit authentication tag, bounded 64 KiB UTF-8 body (new request body
limit remains original 5,000 UTF-16 units; larger historical outliers fail
verification rather than truncate). Valid Unicode and empty strings
remain exact. Each translation is a separate purpose-bound envelope; no
search tokens are created in this family.

On staged write, existing INSERT RETURNING id/row runs in the caller's
transaction. The helper seals actual returned DB values (including
PostgreSQL's UTF-8 normalization), updates only that same row/case while
marker is absent, decrypts stored values to verify exact parity, then
allows original message events/status/notifications. Any failed seal,
update or verify rolls back before side effects. Valid conflict replays
do not perform a second body write or event. Staged reader uses existing
legacy body until separate read switch; strict reads refuse missing or
invalid ciphertext without any plaintext fallback. Strict response does
not return ciphertext/metadata fields, even though legacy SELECT *
temporarily includes them after additive migration.

Privileged strict case-detail decrypt and same-actor privileged strict
replay persist minimal security_audit_log entries (actual actor, case,
view/reason and total/internal counts) before plaintext is released.
Audit failure returns 503 and no body. No body, contact, IP, UA, search
term or raw metadata is copied into that audit. Legacy hard-off reads and
customer's own case read do not add this audit dependency. Admin bulk
decryption/exports are separate step-up decisions, not implemented here.

## Owner-only staged progression (not run)

1. Merge inert source plus additive migration/registry; verify actual
   deployment/migration first. Both source switches stay false, no runtime
   setting can enable. Legacy reads/writes operate as before (plus standalone
   replay guard).
2. After owner configures approved explicit wrapped keyring, controlled
   stage-only source promotion and dedicated synthetic/isolated rehearsal,
   run bounded owner batches deliberately:
   ```sh
   node server/scripts/restaurantSupportMessageEncryption.js --backfill --owner-approved-bounded-run --after-id 0 --limit 50
   node server/scripts/restaurantSupportMessageEncryption.js --verify --owner-approved-bounded-run --after-id 0 --limit 50
   # If a key changed, after owner-approved rotation with both key generations:
   node server/scripts/restaurantSupportMessageEncryption.js --rotate --owner-approved-bounded-run --after-id 0 --limit 50
   ```
   All modes are bounded to max 100 rows and report counts, active messaging
   key ID and pagination cursor only. Advance using nextAfterId to empty
   batch; failures/missing/key mismatch are blockers and must be revisited
   (repeat failed range or fresh scan). Backfill row-locks legacy rows and
   atomically stores verified envelopes. Compare actual retained body
   and translation during verified read; check active key IDs, no missing/
   corrupt/mismatch. A new write or delete may change population during
   scans; reconcile and repeat after writer coverage before proof.
3. Dedicated rotate mode exists because generic encryptionRotationSweeper
   only selects one bindingColumn and cannot safely construct this
   multi-field visibility-bound AAD. It row-locks both envelopes together,
   decrypts with retained old wrapped key, compares exact retained original,
   reseals with the active messaging DEK, CAS-updates both ciphertext
   fields only and verifies exact parity/new active key. Existing plaintext
   remains unchanged. It never removes a key, guesses missing body or
   activates itself. Generic sweeper zero-retired report does **not** cover
   this family: require dedicated complete rotation/verify evidence and all
   other messaging families before owner retires a key. After plaintext
   removal, adapt rotation parity to the authenticated stored envelopes as
   a separate reviewed change (this pre-drop batch explicitly relies on
   retained originals only for evidence).
4. Owner proof and separate accepted source change can turn on strict
   reader only after staged writer coverage and bounded end-to-end reads,
   audit availability, real role/case scope, corruption handling and
   operational latency/memory verification. Existing case-detail returns
   the whole conversation history; this code does not silently truncate
   or change pagination. Test worst-case histories in isolated capacity
   rehearsal before activation. No production proof, switch, or automatic
   marker is created here.
5. Later separately review deletion of plaintext columns, constraints that
   refer to translation plaintext, compatibility with rollback/backup,
   existing case description and event copies, and remaining guest/direct/
   support stores. No cleanup or plaintext removal in this batch. The
   restaurant case initial description is also stored in
   `restaurant_support_cases.description`; resolve note also appears in
   `restaurant_support_case_events.metadata`. Other case metadata/alerts
   represent separate field/JSONB debt and are not magically encrypted by
   this table. This stage must not be advertised as full case secrecy,
   all message encryption, complete search migration, complete registry
   debt removal, production backfill or E2EE.

## Synthetic acceptance

Use isolated Jest mocks and actual in-memory PostgreSQL with optional
trusted `PGLITE_MODULE` and Node `--experimental-vm-modules`; these tests
require no live connection or actual customer body. The fixtures execute
the original message DDL and idempotency index, additive migration, actual
writer/backfill/verify/rotate SQL, exact scope/visibility replay, ciphertext
corruption/wrong-key/full-tag/AAD rejection, null/empty translation, failed
transaction rollback, active-key mismatch and retained sender-null behavior.
Actual controller route handlers via Express synthetic identity/DB/scope
adapters prove customer/internal filtering, strict projection without body
columns, assigned-store/tenant rejection, mandatory minimal audit,
audit failure and corruption without disclosure, existing legacy behavior.
Static route guard and writer coverage tests preserve existing scope.

Standalone replay checkpoint: 12/12 tests, including actual PostgreSQL
predicate proof, passed before encryption changes. The owner CLI was
invoked only with hard-OFF stage and returned the explicit disabled error
before DB import. No real message, retention deletion, provider or
production key was used.

Frozen staged acceptance: **115 passed / 1 skipped, 14 suites passed**.
The skipped test is the preexisting optional full-schema disposable DB
companion in restaurantStoreBoundaryAudit; both new actual PostgreSQL
WASM fixtures ran and passed. No actual database URL was supplied. The
broader regression also covered main-app counts/home, restaurant support
creation/replay, case attachment remint/upload-only, resolution replay,
store boundary, permission/route mount, keyring and existing restaurant
operation fixes. No frontend or global navigation/footer files changed.
