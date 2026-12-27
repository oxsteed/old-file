# Primary message content: remaining current read coverage (staged follow-up)

Stacked only on 75b8d1d6048aa1a736bdc92dadc4de656b5090cc (primary
message writer checkpoint, PR #1494). Separate branch; original checkpoint
unchanged. No schema/registry changes in this read follow-up. All three
source constants including PRIMARY_MESSAGE_CUTOVER_APPROVED remain
false. No production data, keys, actual messages, financial transactions
or provider operations.

## Independently identified authorization corrections

1. Commit 9921ec382a07ee343b0dae706e0f5330e6406c06:
   ordinary home activity (unpaged and keyset-paged) and mobile feed used
   bare helper_id participation; this preserved access for assigned
   former/expired/denied business members unlike the canonical
   businessHelperPartySql. The business mobile summary accepted any
   active member through a minRole:any, resolvePermissions:false route
   but selected all business conversation bodies. Corrected only these
   body queries with existing business helper-party/message scope SQL.
   Direct customer, ordinary non-business helper, owner and authorized
   assigned/all business members retain intended access; denied overrides
   and both membership expiry columns prevent body disclosure. Personal
   feeds do not gain all business threads merely because a user has a
   broad business grant. Canonical ordinary message history excludes
   deleted_at rows and user delete sets that marker. Activity no longer
   emits deleted bodies, and mobile latest selects newest live message
   or null if none. Existing unread counters, unrelated summary metrics,
   routes, payment/booking access and role admission remain unchanged.
   Actual PGlite ran all four controller SQL queries through their real
   handlers; 35/35 in five suites.

2. Commit 0fe28682a6b26490cbfeecb47db1389a4027f4ad:
   Customer360 unified inbox is documented as direct admin in-app
   conversations under its message_users grant, but omitted
   c.business_id IS NULL, unlike its authoritative direct admin inbox.
   Adds this condition in both modes; admin-target direct conversation
   retained and business/job-linked, non-admin, other target and deleted
   body rows excluded. Actual PGlite UNION and existing grant channel
   tests show support/internal/authorized outbound email/SMS unchanged.
   39/39 in four suites. One older customer360Wave2.test.js requires a
   native local database despite filename; disposable localhost test
   DB unavailable (connection refused), so native suite is not counted
   as passed. No real DB reached.

These are scoped authorization/visibility corrections independent of
encryption source switches; no new scope grants.

## Strict primary body reads added

- mainAppController queryActivityMessages and pagedActivityMessages:
  exact authorized canonical row selects side-table context/cipher
  fields, authenticates row/conversation/sender/type/client key, puts
  body in existing activity detail. No content_tsv or raw plaintext
  content read in strict projection. Missing/corrupt authorized shadow
  gives existing per-source degraded response, not false success.
  Nonempty paged search q explicitly marks strict message source
  primary_message_encrypted_search_not_available; other filters/sources
  operational. Source-OFF actual substring ILIKE search unchanged
  except corrected authorization/deleted scope.

- mobileController getFeed and getBusinessMobileSummary: fixed scoped
  latest row selected in LATERAL join, to_jsonb(lm) captures only
  authenticated body context/side-table shadow; existing group counts
  preserved. Actual no-message LATERAL result is null; missing metadata,
  wrong scope, tamper or SQL failure explicit error in strict mode,
  not legacy optional-table empty list or plaintext fallback.
  Response last_message contains authorized authenticated body with
  no internal context/ciphertext.

- customer360Inbox.list: three existing UNION branches preserve actual
  grants, target identity, cursor/order/page caps. Strict message
  branch uses NULL raw body and correlated row-to-JSON shadow context;
  support/outbound branches carry internal NULL placeholder and retain
  bodies from their own families. Validate actual UNION message id
  and thread id against AAD; remove all private projection fields.
  Customer360 controller existing workspace.target, grant checks and
  durable logAdminAction(throwOnError:true) precede response plaintext.
  Audit failure cannot return selected body. No provider/contact change.

Remaining primary FROM/JOIN inventory now comprises staged body
projections, canonical ID/count/timestamp/receipt-only paths and
explicit search/edit-history/gallery/export blockers. Existing primary
structured replay (agreement, booking, proof, quote, Credit, tip,
order/cart markers, direct/profile/scheduled/support-chat replay)
staged by 75b8d1d was rechecked: body replay uses fullProjection or
bodyProjection + present, ID-only marker replay stays ID-only. Reply
targets/quotes constrained to actual same-conversation row with
authenticated visibility; no new action or payment logic. Repeat full
source and route audit before read approval.

## Remaining plaintext mirror/copy families and next work

Strict read switch remains blocked. Primary body search uses plaintext
content_tsv trigger+GIN and substring ILIKE in existing thread/global/
admin/gallery/activity paths; ASCII scoped word HMAC helper is not
multilingual substring/stemming/ranking parity. Existing privacy export
contract references absent receiver_id. Do not change search semantics
or expand subject export scope without separate design/proof.

Recommended next bounded family: message_edit_history.previous_content.
Single writer now primaryMessageContentEncryption.editWithHistory
inside author/conversation lock and update transaction; actual
messageController.getEditHistory authorized reader currently blocked
when strict. Row UUID, parent message/conversation and actual editor
binding; prior body is exact stored predecessor, never reconstructed
from current message. Existing approved subject erasure mandatory:
old plaintext previous_content and any shadow must not retain/recover
erased original; verify erasure/cascade/retention, no indefinite
retention. Side table or explicit projection can keep legacy DTOs
unchanged. Owner bounded proof, no real data.

Following distinct message families:
- scheduled_messages.content: composer create/list/update/cancel,
  scheduledMessageDelivery due row claim FOR UPDATE SKIP LOCKED,
  existing message idempotent send. Exact scheduled content bound
  to sender/conversation/client id, mutable status/attachments/metadata
  separate. Preserve delivery/retry; no auto send in synthetic tests.
- message_notification_outbox.payload.body (280-char snapshot),
  senderName and recipient routing: one enqueue writer plus leased
  claim/drain/retry/digest delay; per-key JSONB (item 4) architecture
  and recipient/message/conversation binding. Snapshot not replaceable
  by subsequently edited/deleted primary body. Notification body/
  email/push/SMS copies and provider retention additional debt.
- msg_moderation_log.details.content_excerpt (JSONB),
  msg_support_transcripts.redacted_text (signed expiring token),
  msg_saved_searches.query, msg_mute_words.words: separate bounded
  content/metadata/retention scopes.
- business_messages.content (businessMessagingController and
  businessConversationSync mirror); support_conversation_messages.content
  (One Case, many guest/customer/agent/internal/system/provider writers
  including supportConversations, supportRouting, supportController,
  supportCaseService, supportCasesController, publicSupport, webhook,
  websocket, AI, franchise and direct channel); guest_profile_chat_messages
  prior staged checkpoint and inbound/preverification queue;
  restaurant_support_case_messages prior staged; other sector chat tables,
  translation caches, JSONB attachment metadata and external copies.

No plaintext debt reduction, E2EE claim, production enablement,
key retirement, strict cutover or plaintext cleanup. Await complete
approved mirror/index/export scope and owner proof before switching.
## Final synthetic proof

164/164 tests across 22 suites (actual PGlite, real controller entry
points, primary strict writer/reader, scope, home/mobile, Customer360,
message/search/reply/commerce/metadata regressions). Strict mobile actual
GROUP BY JSON projection and real empty lateral result, Customer360
actual mixed UNION + individual grant combinations, corrupted excluded
rows versus corrupt authorized rows, SQL failure, unavailable strict
search, verified existing audit failure and no plaintext fallback all
tested. Syntax/diff checks clean. No native live-like DB/provider test.
