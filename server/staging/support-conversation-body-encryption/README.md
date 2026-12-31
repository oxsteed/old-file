# Support conversation body encryption — source-only prerequisite

Reviewed exact protected base `ad3e332f6967dfc2757575e9f72e56b0db6f4e2b`.
This is **unmounted and not a migration**. No database/provider access,
key material, live body, role grant, production flag or registry change.
The owner's prior offline count-only observation of 27 nonempty
`public.support_conversation_messages.content` rows identifies the family;
this work does not remeasure or assert encryption of those rows.
`supportTranscriptContentEncryption` protects a different family
(`msg_support_transcripts`, already-redacted transcript snapshots).

## Exact source census and why a single cutover is unsafe

At the reviewed base, a direct token census of
`support_conversation_messages` finds **20 files / 77 occurrences**
under server/controllers, routes, services and jobs (including comments,
metadata-only queries and count paths, not 77 independent writers).
The data-classification registry still lists content and original_content as
S2 plaintext debt. Sender name/email, attachment locator/name, redaction
reason, channel and delivery metadata have different contracts and are
not silently reclassified by a body-only sidecar.

| Paths (exact source files / positions) | Scope / remaining release requirement |
| --- | --- |
| `controllers/supportConversationsController.js` :492,544,661,678,743,1632 | Authorized staff/customer conversation, history, AI/summary and transcript download; customer excludes internal notes; verified guest/case and business scope must remain exact; no raw original history in normal display. |
| Same :1159,1168,1307,2244,2254,2476,2486,2524 | Channel message/email send, idempotency replay, retry body reads, delivery status updates; provider outbox/reconciliation must use a single authoritative body, and neither ciphertext nor status-only pseudo-body can be sent. |
| Same :1350,1408,1488,1820 | Customer/agent edit, staff redaction, and merge/reparent of messages. AAD must bind edit revision and scope; merge invalidates prior sidecars. |
| `controllers/publicSupportController.js` :112,274,325,335,428,477 | Guest-token creation, read/replay, edit and download; verified token, current expiry and no internal note access; no bearer/guest authority is created here. |
| `controllers/conversationMessageController.js` :45,62,90,125,170,229,291,308 | Independent business support route: current business access and sender/admin edit/delete; raw scm.* on load and return paths is unsafe for any future encrypted/original fields. |
| `controllers/supportCasesController.js` :72,88,112,119; `services/supportCaseService.js` :151,159 | Unified support case/customer ownership and case creation/replay; preserve exact role and original channel semantics. |
| `controllers/aiChatbotController.js` :141; `controllers/supportChannelWebhookController.js` :201; `controllers/supportController.js` :612; `controllers/franchiseController.js` :7598; `controllers/supportRoutingController.js` :497,544; `services/websocketService.js` :338,348 | AI apply, ingress/webhook, support email, franchise escalation, routing and websocket writers. All require transactional sidecar/authoritative body parity; no provider calls or broadcast in this artifact. |
| `controllers/bookingRecipientController.js` :3545; `controllers/consultantPracticeController.js` :595; `controllers/franchiseController.js` :10411,10416; `controllers/mainAppController.js` :409,1809; `controllers/supportQualityController.js` :192; `controllers/supportRoutingController.js` :76,777 | Existing scoped recipient, practice, franchise history, activity, review and routing projections; distinguish count-only from actual body reads. |
| `routes/support.js` :366,411,587,610,613,623,1103; `services/customer360Inbox.js` :49 | Staff search uses plaintext content ILIKE, snippets use content and last-message ordering, Customer360 uses support body (distinct from primary message encryption). Explicit approved search semantics and scope/field minimization needed; no blind-index substring promise. |
| `jobs/supportConversationRetentionCleanup.js` :27,33; `services/storageCleanupService.js` :136,149; `services/supportChannelDeliveryRecovery.js` :37; `services/websocketService.js` :281 | Retention body/attachment redaction, attachment cleanup, status-only recovery/read. Do not conflate storage-locator cleanup with message encryption. |

**Confirmed source gaps:** the staff redaction SQL
(`supportConversationsController.js:1488`) sets
`original_content=COALESCE(original_content,content)` while replacing the
visible body. The expiry worker masks content but does not clear
original_content. There is no approved treatment of those historical
originals in this stage; never encrypt or read a redacted/expired row, even
if plaintext remains. The customer/agent edit queries (:1350/:1408) and
guest edit (:428) lack the generic conversation edit route's explicit
`redacted_at IS NULL` guard; a separate runtime compatibility fix and
mounted tests are warranted. No actual historical original is deleted or
retained anew in this work. The raw `scm.*` generic business path may
project original_content; separate explicit-field and role review needed.

Privacy subject erasure: `privacyRetentionService.js:180` calls
primaryMessageEncryption.eraseBodiesForUser, a different family. Its
user pseudonymization need not physically cascade a support conversation.
No explicit verified current support-body DSR/erasure adapter was located
in this direct source census. Support transcript download (customer/guest
and staff roles, internal notes gated) is not the same as privacy export.
Need owner/legal review for retained support/audit originals, subject
access export, guest identity, erasure/hold and canonical parental cascade.
The staged trigger only follows actual canonical changes; it does not
invent a complete privacy erasure policy.

## Inert implementation and proof

- `server/security/supportConversationBodyEncryption.js`: four literal
  OFF gates; unmounted. Exact source scope selected under canonical
  `FOR UPDATE` with DB clock retention; no scan of redacted/expired rows.
  Explicit wrapped messaging keyring only; no bootstrap or legacy
  plaintext fallback. AEAD binds row/conversation/sender (including guest
  null), channel, sender flags, type, current edit revision/timestamps,
  retention epoch and original presence, and distinct field context.
  Bounded 64 KiB UTF-8 bodies, two in-flight staging operations. Oversize,
  ambiguous, unretained and unapproved-original rows fail closed, never
  truncate. Insert-only sidecar with exact readback/parity and active key
  verification. Authenticated old keys can be read with a verified
  rotated keyring, but not counted as current-key staging.
- Original content is denied unless independently approved by a reviewed
  retention policy (only a synthetic override has been used). Normal
  post-authorization body projection never returns the original. No
  production original audit endpoint or authority is proposed.
- `schema.sql` exists outside server/migrations and revokes PUBLIC
  access. A fixed-search_path narrow definer trigger invalidates an old
  shadow on canonical body/original/revision/reparent/expiry/redaction
  mutations; parent delete cascades. Direct shadow insert requires active
  DB-clock source and exact original presence. Operational delivery/read
  fields do not invalidate. No new runtime grants or role provisioning.
  Actual schema owner, intended restricted role, key rotation/update
  authority, erasure/export/hold and old-version rollout policy must be
  reviewed before activation. Natural expiry immediately denies reads
  but retained physical bytes need the existing retention worker/owner
  proof; do not conflate denied access with completed destruction.
- `contract.test.cjs`: source OFF/no query; synthetic keyring; tamper,
  cross-conversation, wrong field/revision/presence, malformed envelope,
  old key and original policy checks; actual disposable PGlite schema
  built using original support migrations; active-only staging, parity,
  read-only projection without original, invalidation, wrong scope,
  direct corrupt insert denial, edit/redaction/reparent/expiry/cascade.
  **3/3 local passed** with explicit local PGlite module and no external
  DB URL. No actual key material, network, users or body bytes.
- `native-lock-acl.sh`: disposable native PG16 socket-only; separate
  synthetic writer/reader LOGINs both denied direct shadow read/insert
  (42501), function execute revoked, canonical status retained, old
  canonical edits/redactions invalidate through the owner-definer trigger
  without sidecar grants; concurrent redaction blocked during staging
  (55P03), succeeds after commit, redacted reinsertion denied 23514.
  **Passed locally**, scratch removed. Dummy v2 values in ACL test exercise
  relational gates only; real AEAD is proven in the independent contract.

No runtime consumer imports this module, no migration included, and no
registry row is newly encrypted. Release requires complete canonical
body writer/read/search/retry/export/erasure authority, exact database
schema/ACL and owner key proofs, count-only classification and verified
backfill/readback, old process fencing, and separately approved plaintext
retirement. This stage is only the reusable protected body adapter and
synthetic proof, not a completed messaging encryption cutover.
