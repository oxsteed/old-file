# Notification JSONB inventory and narrow career alert staging

Count-only offline report: 277 meaningful notifications.data rows. No live
payload, recipient, private key, provider response or actual row has been read
for this source census. Counts are not a per-type or per-path classification.
The existing new_message title/body shadow and message notification outbox
are independent, unchanged scope.

## Actual source contracts (base 84c7c40f)

| Producer | Data contract | Disposition |
|---|---|---|
| notificationService.sendNotification and newMessageNotificationEncryption.insertNotification | Generic caller data; staff localized render params; derives idempotency from original stable data/title/body, discovers entity IDs, passes data to realtime and push | No universal rewrite: inventory every caller, preserve exact dedupe and delivery DTOs. |
| businessMembersController transactional staff notices | Business names/role in params and identifiers; preferences and deterministic delivery key | Names may identify sole proprietors; role/enums/IDs remain operating metadata. |
| restaurantAppFlowController runner_single_manager_exception and runnerBond runner_bond_slashed | Restaurant/settlement/task/reservation/slash IDs in data; free-text reason in body, not these data paths | Keep operating IDs; body is separate sensitive text debt. |
| careers/notify.notifyUser and careers/marketplace/delivery.deliverBatch | data={params,careers:true}, event-specific localized text snapshots including applicantNumber/label, employer/opening names, interview dates, alert names, decisions/codes. Batch also has career_email_outbox params copies | Not one classification. Recipient, event and path must be proven separately; no blanket params protection. |
| creditCompliance/notices.sendUserNotice | notice_key, action_url, email_sent, email_error; data merged after send | notice key, safe status and routing are operational. email_error can be raw provider result.error, potentially secret or personal; do not blindly encrypt it. Review and sanitize closed provider failure codes separately without changing provider workflow here. |
| mediaCreatorNotificationService.queueCreatorNotification | event/reference_id plus currently supplied creator/gig IDs; broadcast/delivery consumes original data | IDs/event are routing/traceability; audit each caller's optional arbitrary data before a broader assertion. |

Actual reader surfaces: notificationController list/single selects data and
COALESCE action_url with data->>'action_url', filters user_id/scope/read/
pagination, then presentNotification normalizes authorized destinations.
MainApp activity initial feed selects data; keyset activity searches title/body
and reads the data.action_url fallback. Mobile summary counts unread. Client
notificationDestinations reads action_url/actionUrl fallback. notificationService
uses params for templates and forwards data on realtime/push; delivery keys
must not be derived from opaque ciphertext. The existing new_message proof
uses data.messageId/conversationId and exact delivery key to identify sender
and recipient for erasure; those operational IDs cannot be transformed or
inferred from arbitrary JSON. Read-state changes, retention and deduplication
remain untouched. All other key paths and external payload copies need their
own reviewed source inventory. This is not a claim every data key is harmless.

## Exact bounded private family

Seeker job alerts are user-named: parseAlert caps name at 80 characters.
runJobAlerts is the sole identified caller with type career_job_alert, carrying
params.alertName, count (1–10), firstTitle, employerName, careers=true, action
URL /careers/{opening} or /careers?alert={id}, delivery key
career_job_alert:{alert-id}:{opening-ids}. It uses deliver then notifyUser
for an in-app row. The configured job-alert user name is potentially private
search intent; the exact localized title embeds that same name. Therefore
this checkpoint protects only params.alertName and the exact rendered title
in a separate, additive private shadow. count, action URL, delivery key,
other params, title/body/data of the original notification and every other
type remain unchanged. No hidden recomposition or provider staging.
The body and other params may carry private employment context, and the job
alert definition, email/push/realtime history, backup and any external copies
remain separate debt and must not be described as protected. Candidate-alert
names are a distinct employer-owned scope, not folded into this family.

Migration 20261231004320 creates a private FK sidecar, fixed-search-path
SECURITY DEFINER invalidation for exact source data/title/owner/type/key/route
changes and recipient deletion/pseudonymization, no direct PUBLIC access.
Read-state edits do not invalidate. Original data/title and existing retention
remain unchanged. Hard-off notifyUser wrapper returns the original SQL/params
exactly. The future staged writer validates source type, exact known path and
routing, immutable BIGINT row+recipient+type+delivery-key binding and explicit
wrapped non-bootstrap JSONB key; actual current alert ownership/name checked
under user/alert lock, then one atomic CTE inserts row + shadow, only if the
row is newly inserted. Existing legacy or encrypted replay never manufactures
another shadow. Scope/name change or erasure fails closed, not silently
re-targeted. No reading or restoring plaintext via this module at runtime.

Before activation: actual writer/other caller census including generic or batch
paths, exact historical shape and alert ownership (renames/deletes make prior
snapshot proof ambiguous), complete current key and authorized role/reader
proof, bounded backfill/parity/retired-generation process, reviewed user
retention and external copies. Strict read/retirement may not be claimed
until title/body/search/display/delivery and other sensitive copies have
separate proof; original notifications.data remains plaintext debt.
No strict read, maintenance API, or provider calls are shipped here.

Disposable PGlite script career-job-alert-notification-private-sql-check.cjs
exercises actual migration and one atomic CTE, legacy/documented replay,
cross-owner/current-name denial, wrong row/recipient/key/column, old-writer
restricted access and invalidation, read status preservation, user erasure,
notification cascade and literal source OFF. Unit tests added for exact key/path
and pre-allocation validation. Actual native protected CI and production
authorization remain distinct.

### Native disposable PostgreSQL 16 proof

Run `PG16_BIN_DIR=/absolute/path/to/postgres16/bin node server/scripts/career-job-alert-notification-private-native-check.cjs` with the existing server dependencies. The script creates and authenticates an isolated loopback-only cluster with randomly generated disposable credentials and 16 MiB shared buffers. Actual restricted LOGINs demonstrate legacy denial of sidecar and trigger privileges, original source-off insert, legacy replay without invented shadow, and genuine concurrent same-key stage replay with one authoritative ciphertext row. Four lock waits are asserted via pg_blocking_pids (duplicate insert, source owner change, source rename, recipient pseudonymization), not inferred from timing. Source ownership/name is validated at capture; a later alert rename does not mutate a historical notification snapshot. Legacy read-state updates preserve the snapshot, source edit invalidates it, erasure removes derived copies after an in-flight staged writer commits, and rollback/retention retain atomicity. The original source plaintext is deliberately unchanged. The cluster is removed only after confirmed shutdown. This fixture is synthetic schema/ACL evidence, not a production role or activation proof.
