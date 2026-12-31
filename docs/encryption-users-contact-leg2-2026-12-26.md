# User contact encryption read migration (leg 2), checkpoint 1

**NOT activated, NOT complete. No production sweep performed or validated.**

Leg 1 is writer-complete for canonical `users.email` and `users.phone`.
The first staged read batch changes the existing password auth, refresh, OTP,
registration/email collision checks, email-change, profile and session-auth
queries to an explicit two-mode source-level selector and hydration helper.
No runtime environment flag enables encrypted reads. The checked-in activation
constant remains false. Legacy query and normalization behavior is retained
until a distinct reviewed release after the owner approves actual evidence.
The strict mode only reads ciphertext/index pairs and verifies current HMAC
and v2 AAD authentication against the owning row ID; it cannot guess from
plaintext, return ciphertext or use another user's row. Active email is required;
phone may be unset. Deleted rows are excluded from private lookup. Strict SMS
requires the actual last verified phone_number to match canonical phone and
phone_verified; otherwise OTP uses the account email, never caller phone.

## Review inventory and limitations

`encryption-users-contact-leg2-review-inventory.json` is a conservative
source-review queue of direct SQL users table references and literal dynamic
users identifiers, including files without contact hints. The regression test
requires every matching runtime file to have an explicit disposition; no file
is silently marked migrated from a regex hit. The inventory is **not** a SQL
parser, proof that every alias has been resolved, or evidence a file is safe
merely because no hint matched. Review remaining indirect DTOs, query builders,
SQL views/functions, operational scripts, jobs/workers, and joins separately.

Batch 1: `controllers/authController.js`, `middleware/auth.js`,
`utils/modeRole.js`. Other auth paths (passkeys, mobile, logistics internal
access, staff/SSO, account recovery) and notification workers/services are
pending. Existing JWT email claim and legitimate authenticated contact DTOs
remain part of their wire contract; this does not remove email from tokens or
all private metadata elsewhere. No change to phone_number / phone_e164
storage, active uniqueness, writer dual-write, deletion, or registry debt.

## Activation requirements (separate reviewed source release)

1. All runtime/SQL/operational/indirect readers reviewed and migrated with
   route scopes, exact equality/canonical versus verified phone and explicit
   decisions for partial search, joins, existence, deleted identities and
   sensitive DTOs. Static inventory alone does not prove coverage.
2. On the actual current production database, owner-authorized non-dry-run
   sweeper completion, persisted run ID, zero active nonempty contact missing
   ciphertext/index, zero errors and complete coverage. Existing dry-run and
   missing-only count are insufficient. `recordRun` may fail; no null ID proof.
3. Full consistent-snapshot integrity audit authenticating **every** active
   ciphertext with users.id and proper column/purpose, comparing decrypted
   canonical value with normalized legacy value and stored HMAC with current
   key, and checking null consistency, required email, actual count coverage.
   The pure `auditUserContactRows` helper is not a production verifier, proof
   issuer or sweep; it returns counts only. A production verifier must bind
   proof to actual DB snapshot, environment, stable key identity, current
   writer revision and concurrency handling, and must never log raw data.
4. If dedicated index key changes, existing non-null HMACs must be rebuilt
   through a separately authorized reindex operation. Missing-only sweeper
   does not repair old non-null indexes. Check strict lookup key continuity at
   activation/startup; an index miss cannot distinguish absent user from a
   stale index without the full inventory proof. No unreviewed key rotation.
5. Explicit owner decision on verified evidence, separate reviewed release
   and rollback plan before changing the hard-disabled source gate. No
   plaintext drop, migration 3 or production execution in this checkpoint.

## Checkpoint 1 evidence

- Conservative inventory: 540 candidate runtime files, 311 with contact hints,
  398 wildcard hints; 534 unreviewed, three staged auth files and three
  contact helper/audit-only files. The true reader count is not yet known.
- Focused unit and real Express route tests use synthetic keys/contacts and
  mocked DB, email and SMS. No DB or provider calls outside mocks.
- Legacy and strict suites: 10/10 suites, 95/95 tests passed after staged
  MFA pre-mint integrity ordering; subsequent exact strict route test suite
  6/6 passed including authenticated `/api/auth/me` no metadata and deleted
  account exclusion (96 focused cases total). No production DB, real mail/SMS,
  whole deployment, production proof or full regression claimed.

## Checkpoint 2: alternate auth and notification entry points

Seven further files staged: customer/admin passkeys, mobile profile, admin
session middleware, logistics internal access, assisted phone verification,
and the new-login alert. Customer passkey lookup preserves legacy LOWER(email)
until cutover; strict mode requires current indexed and authenticated contact.
Admin MFA-token route still requires existing admin role and active TOTP.
Internal credential rows explicitly bind ciphertext to linked users.id rather
than credential id. Admin internal access listing retains role/name sorting;
strict equal-name tie uses stable user ID instead of plaintext email and
excludes deleted identities. This unpaginated list retains existing role
scope and DTO contact, never the ciphertext/index columns. Mobile booking
removed an unused helper email projection in strict mode; mobile profile uses
an explicit return-column list and validates strict contact before COMMIT.
Assisted phone verification retains last verified number precedence, with
canonical decrypted fallback only when absent, and actual code verification
still updates canonical and verified values through leg 1 writer. Login alerts
suppress corrupt/mismatched destinations; no real outbound mail/SMS tested.

Remaining conservative review queue: 527 unreviewed of 540 candidate files
(10 staged and three helper/audit-only), plus indirect/SQL/operational reads.
Legacy focused suites 10/10, 56/56 passed; strict real route/service tests
6/6 passed (passkey options, super-admin scoped internal access list, mobile
profile, assisted verification, alert, admin MFA passkey). Verify-email OTP
uses actual account canonical email even if not yet verified, as necessary to
prove ownership; this is distinct from recovery relying on pre-verified
channels. No activation or production execution.

## Checkpoint 3: privacy and notification fan-out

Staged `routes/privacy`, `jobs/scheduledDeletionJob`, `controllers/verificationController`,
`services/notificationService`, `jobs/emailDigestBatch`, `services/orderNotificationService`,
`services/profileVisibilityNotifications`, `services/incidentAlertService`,
`services/superAdminLifecycleNotifications`, `services/reviewCaseAssignmentNotifications`,
`services/reviewCaseResponseNotifications`, and new `services/privacyInvoiceExportQuery`.
Central notification strict mode decrypts only if an email is eligible and not
already delivered; corrupt contact returns delivery failure for retry without
undoing durable in-app/push, sending guessed text or marking email sent. Digest
corruption leaves the queue unsent. Incident dispatch skips invalid addresses
per recipient without suppressing valid authorized recipients; if all scoped
contacts fail integrity, it fails rather than redirecting to the fallback.
Order mail uses customer_id AAD, not order ID. Deleted-user cleanup has no
contact selection/log field in strict mode; deletion and financial guards
unchanged. Privacy export password/code verification and user projection use
strict canonical contact; actual authorized profile email is the independent
invoice match parameter. Invoice export had a confirmed legacy bind bug: both
`userIdEq` occurrences used `$1` but the old caller sent two parameters.
Actual disposable PostgreSQL WASM test reproduced rejected old bind, then
fixed legacy one-parameter query and strict two-parameter query both returned
exact authorized 2 of 3 synthetic records, no other records. Strict query no
longer reads plaintext users email. No actual invoices or privacy operations.

Root independently reviewed the exact 72 no-hint candidates (unchanged since
checkpoint 2): direct table-reference contexts, multiline wildcard search,
dynamic storage cleanup whitelist, customer360 entity link sweep, job and
careers capability predicates, media and pricing scopes. Marked
`not-contact-reader` for direct canonical user contact only; any other service
calls and indirect data are still separately reviewed. No regex-only clear.
Queue now 541 candidates (one new helper): 444 unreviewed, 22 staged, 72
reviewed non-contact direct reads, 3 existing/new contact read/write/audit
infrastructure. No complete coverage claim.

Existing 10 suites 144/144 pass; final additional mixed six suites 36/36 pass
(includes five strict synthetic route/service cases, existing privacy,
incident, notification and order lifecycle tests, and inventory). Actual
synthetic WASM integrity/binding test as above. No production query, real
notification, erasure, invoice data, deployment or activation.

## Checkpoint 4: invitation identity, legacy model, explicit multi-owner joins

Staged six more files: helper registration, connector admin identity,
legacy userModel, identity summary first-seen email flag, investor invitation
and lender invitation. Strict indexed invitation lookup checks authenticated
contact before any grant or new-account branch; real owner/session and
invitation proof policies remain in place. Strict userModel exact lookup has
explicit password-auth-only projection, no full user wildcard, and wraps
contact-returning reset/verification mutations in a transaction to roll back
on corrupt contact. Current production caller of userModel is consent only;
retained former auth helpers are still secured rather than ignored. Strict
first-seen email aggregation separates the user's blind-index binding from
plaintext invitation records; the approved external WHOIS check was not
called by tests. Strict helper registration keeps duplicate prevention and
actual bound contact before session issuance. Connector retains admin role
and TOTP gate, never exposes stored contact metadata.

New `projectJoined` / `hydrateJoined` explicit join-owner API supports multiple
users by named static alias/prefix and field/output names, validates per-owner
AAD and index, distinguishes truly null LEFT JOIN from an active row with
missing contact, and rejects deleted identity unless that surface explicitly
opts to display null instead. No scoped metadata survives, incomplete
hydration fails closed. Offset-aware equality can bind `$2`/`$3` without
rewriting SQL or using request-derived identifiers.

Root independently reviewed 156 exact additional files with wildcard hints
but no canonical contact reader (unchanged since checkpoint 2), examining
source SQL via TS AST and manually determining other-table/CTE wildcard,
explicit noncontact user projection, aggregate COUNT(*), and dynamic fragments.
Marked direct `not-contact-reader` only; indirect service and database-view
inventory still required. Current queue pre-region integration: 541
candidates, 282 unreviewed, 28 staged, 228 direct-reviewed noncontact,
3 infrastructure. Nine legacy/focused suites 68/68 pass, strict invites and
connector/model/summary 6/6 pass, shared multi-owner helper 6/6 pass.
No real invitations, registrations, login account, reset token send or WHOIS.

**Activation blocker:** restoration/reactivation of soft-deleted users is not
covered by active-only leg 1 sweeper. Review each admin restore path and
actual retained contact vs irreversible erasure, under lock; do not silently
reactivate legacy-only or absent contact, guess erased details, or remove a
legitimate recovery path. Separate checkpoint required before activation.

Root's independently tested regional analytics minimization integrated as
`5bc110217` (original `3a0195d6288a610f561df79c06296423ad7d3899`). Dynamic
users anchor CTE now projects only id/zip_code/city/state/country, no wildcard
or contact. 51/51 focused Jest and 22/22 exact comparisons in actual disposable
PostgreSQL WASM incl geography/anchor scopes and geography-only restricted
SELECT role. No production queries or policy changes. Candidate marked staged:
now 281 unreviewed, 29 staged, 228 direct-reviewed noncontact, 3 infrastructure.

## Checkpoint 5: restoration policy and retained-contact exception

All five current user-restoration callsites share
`superAdminController.reinstateAfterPendingAdminDeletion`: direct restore,
cancel pending deletion, unban, reactivate, and the approved admin-account
executor. Admin soft deletion intentionally retains original user contact
and writes `original_email_hash`; self-delete and finalized erasure null
contact ciphertext/index and replace plaintext with tombstones. Active-only
leg 1 sweep deliberately skipped deleted rows. Existing restore helper cleared
markers before checking finalization; direct cancel/reactivate/unban also lacked
the documented recovery-window guard, and direct reactivate could bypass the
explicit two-person restore policy for deleted admin accounts. Owner-approved
strict-only mitigation uses a locked preflight and final compare-and-set,
rejecting self/finalized/expired or raced state, requiring the existing approved
admin-account executor for pending admin restoration, rechecking locked role,
allowing ordinary active/suspended admin reactivation as before. Standalone
restore wraps in a transaction; other callers already transact. The admin
executor retains existing maker-checker and lone-admin policy. **Legacy mode
remains unchanged; fixes are not active in production.**

For actual pending admin-deletion rows with future schedule and original-email
hash, explicit authorized recovery reads retained contact under the same lock,
checks the normalized original email hash and non-tombstone address, validates
any existing v2 cipher and current index against exact retained value, refuses
present corrupt ciphertext or any non-null index mismatch, and fills missing
representations using the canonical leg1 writer in that same transaction before
reactivating. Active rows use encrypted-only lookup; erased/self/finalized,
expired, unknown or unproved deleted legacy contact cannot silently reactivate.
Database clock checked at lock and final write; final conflict rolls back any
contact repair. Strict soft-delete uses original authenticated email at the
actual deletion lock, avoiding a stale recovery hash. The exception is itself
a leg3 plaintext dependency: do not drop until the replacement authorized
restore contract is designed, reviewed and proven. Legacy odd-state deleted
rows without sufficient proof require existing authorized recovery rather than
inferred contact. No new recovery policy or production restore performed.

`adminAccountRequestService` strict contact projections and joined requester/
decider IDs migrated; deleted historical identities display no contact, metadata
removed. `superAdminController` **in-progress**, only deletion/restoration/
reactivation paths staged, other admin reads/search pending. New infrastructure
`security/userContactRestoration` is explicitly inventoried, and the leg1
writer gate includes the sole reviewed new dual-write restoration writer.

Tests: five focused suites 91/91 pass incl leg1 writer coverage and seven
strict helper cases (role/window, original evidence, corruption, offset/state
race). Real Express strict direct reactivation/approved service transaction
suite 3/3 passed, showing rollback on direct bypass, concurrent role change,
final CAS failure and approval success. Actual disposable PostgreSQL WASM
`scripts/rehearseUserContactRestorePglite.cjs` 7/7 transactions pass; synthetic
real repair+restore, self/expired/corrupt/admin-direct deny without row changes,
approved admin success, and trigger-suppressed final update rolls back real
contact repair (no partial writes). No real user, admin, restoration or
financial operation. Current queue: 542 candidates, 279 unreviewed, one
in-progress, 30 staged, 228 direct-reviewed noncontact, four infrastructure.

## Checkpoint 6: exact contact search, internal-domain classification, admin reads

Owner chose full exact email/phone lookup with partial names/IDs (not partial
contact or blind-index prefix tokens); strict search uses a purpose-bound
HMAC only for a complete email or plausible full phone canonicalized by the
existing phone normalizer (no guessed country), with a separate partial
escaped name/ID query. A surface may restrict `exactSearch` fields to its
existing authority (e.g. email-only recipient search). List and count use
identical query predicates and params; strict stable sort uses name/ID rather
than sorting email/ciphertext. Strict export honors list role/status, location,
plan/verification (where available), search and order, and uses the same hidden
system-account exclusion. Existing legacy search and export behavior remain.
Historical deleted report rows carry null contact, not tombstone or guessed
addresses. Actual admin DTOs, ledger currency/math, payout and authorization
scope unchanged. Joined metadata stripped before reports/CSV, explicit user
CSV columns preserved. Admin account security actions that never need contact
(e.g. force logout, credential reset label, warn/suspend, direct messages)
use the existing target user ID for strict labels/queries rather than requiring
a usable address to perform an authorized safety action. Impersonation's
existing contact token claim is read from the encrypted bound identity; still
rechecks role/active/suspension. Canonical phone and last verified phone remain
separate, and new strict profile audit phone logs are redacted like email logs.
`superAdminController` fully staged (direct canonical contact SQL; historical
stored audit values remain their own separate classification scope), plus
`customer360Workspace` and `customer360Alerts` domain predicate reads.

Migration `20261227025501_user_internal_system_classification.sql` adds nullable
O1 `users.is_internal_contact_domain`, no automatic backfill. Trigger derives
case-insensitive suffix from legacy canonical email on every insert/contact
change (including erasure) and flag-write attempts; no self-service flag forgery.
This is domain-only, not global placeholder: SuperAdmin/controller UUID and
other workspace/recipient UUID differ; preserving each existing explicit
placeholder exclusion avoids unauthorized scope widening. Record the discrepancy
for later independent audit. Strict unknown classification fails closed on
sensitive management list/export/detail/workspace predicates; activation proof
must show every row classified and matches existing suffix policy. Bounded
`backfillInternalClassificationBatch` / `auditInternalClassification` are
explicit maintenance helpers only, return counts, no automatic startup/request
or sweep route; **not executed against production**. Leg3 depends on replacing
the plaintext-email-derived trigger with writer-complete protected derivation.
Registry regenerated and gate verified: 1,679 tables, 20,753 columns, 550 JSONB,
47 encrypted, 5,613 named plaintext debt unchanged, one justified O1 boolean.

Strict user list advertises capability `contact_search` for UI mode. Admin
UsersList search copy changes only on advertised capability, exact selection
uses user ID, language-specific label includes full email/phone and partial
name/ID, existing five legacy/common catalogs updated and parity verified.
No globals, no full client build/browser claimed. Strict exported CSV filter
and contact order tests use synthetic route data only.

Verification: 9 legacy/focused suites 137/137 and additional 6 legacy suites
58/58; final 8 mixed suites 58/58 incl real strict admin list/count/CSV,
masked deleted detail, exact shared search, workspace/alerts and writer gate.
Actual disposable PostgreSQL WASM migration/backfill test passed: no automatic
backfill, unknown excludes, bounded convergent backfill, exact domain +
caller-specific placeholder parity, forged flag refused, contact change and
erasure classification, count-only proof. No real DB, production deployment,
activation, admin change or export. Queue before root batch integration: 543
candidates, 277 unreviewed, 33 staged, 228 direct-reviewed noncontact,
5 infrastructure (no unfinished superadmin file).
Final checkpoint inventory/strict helper/admin tests 3/3 suites 11/11;
`client npm run verify:i18n` passed (strict label capability and five locale
pairs also checked directly). No full client build performed.

## Integrated independent food/delivery and consulting batches

Root's `d5d3c9b1f` integrated as `9ca5117f2`: 17 staged food/delivery/restaurant
files and 8 direct-reviewed noncontact, including verified phone_number-only
relay which is distinct from canonical users.phone. 20 legacy suites 472/472,
10 strict route/service tests and actual disposable PostgreSQL WASM 10/10
including equivalent scoped reads and legacy alias correction. See
`encryption-users-contact-leg2-food-delivery.md` for details.
Root's `5b567eabb` integrated as `bd238dbe8`: 11 consulting workflow files
staged, two follow-up jobs reviewed direct noncontact (names only), 28 legacy
suites 230/230 and seven strict entrypoint tests. Exact participant matching,
masked export, role/lock/currency unchanged. See
`encryption-users-contact-leg2-consulting.md`. Neither batch activated.
Inventory after integrations: 543 candidates, 239 unreviewed, 61 staged,
238 direct-reviewed noncontact, five infrastructure.
Integrated current exact shared helper plus both root batches: 4/4 focused suites, 25/25 tests pass (inventory, food/delivery, consulting, helper).

## Checkpoint 7: admin messaging contact search and exact counterpart

`adminMessageController` direct canonical contact reads staged. A conversation
can have either participant as the current admin, so the strict projection
selects *only* the actual CASE-chosen counterpart's row ID/cipher/index/deleted
state and hydrates that bound contact; a wrong-owner blob fails before message
read or receipt update. Historical deleted counterpart contact is null. The
existing recipient and conversation search authority allowed email, not phone;
strict search remains full exact email only, partial names/IDs, same owner/
role/grant/hidden-domain and explicit placeholder policies. List/count use
same selected-counterpart predicate and exact index with correct offset
bindings, no post-pagination filtering. Send action uses target ID in strict
audit instead of reading unneeded contact; message/idempotency logic unchanged.
AdminMessages client search labels switch only on strict advertised capability,
select exact user ID where supported, and all five locale pairs verified.
4 legacy/focused suites 55/55, strict actual routes 3/3 passing; `verify:i18n`
passed. No real message or email sent. Customer360 previously searches threads
by potentially masked/empty email; separate approved exact user-ID filter
review pending. Queue 238 unreviewed of 543, 62 staged, 238 direct-reviewed
noncontact, 5 infrastructure. Gate off.
Owner-approved non-widening Customer360 conversation lookup: optional exact
`counterpartyId` UUID constrains the selected counterpart under the same
existing conversation owner/admin grant in both modes, with identical count
filter. Customer360 sends the actual selected user ID, never masked/empty
email. Legacy + strict real Express route checks 3 suites 25/25, actual
synthetic PostgreSQL 8/8 row and count cases under regular/super-admin and
reverse-admin counterpart, excluding unrelated/job/business threads. No email
column was needed in real SQL proof. No real message or data.
Partial franchise root batch `c2b72a4c1` integrated as `c624e4f4f`: territory
controller, standard reminders and new scoped invitation contact lookup helper;
8 legacy suites 45/45, 5 strict entrypoint cases, actual synthetic PostgreSQL
7/7. Exact accepted invitation, current BI+AAD and authorized owner rechecked
before mutation; root continues franchiseController independently. See
`encryption-users-contact-leg2-franchise-invites.md`. Queue 544 candidates,
236 unreviewed, 64 staged, 238 direct-reviewed noncontact, 6 infrastructure.

### Admin/security checkpoint (9 staged direct readers; 5 direct nonreaders)

Admin self-profile uses bound current contact, validates encrypted UPDATE results in transaction; TOTP enrollment reads current verified row identity after password proof, fails before secret write on contact integrity failure. Didit stalled and credit identity review retain whitelisted DTO and historic deleted-account null; card security authenticates current canonical verified email before touching card or limits. Admin disable removes unused email from new strict audit/return. Admin permission grants hydrate explicit grantor/grantee owners and avoid adding contact in new strict audit. Super-admin full create/edit uses exact HMAC, authenticated return, scoped regional projection (decrypt only existing admitted rows); new strict audit/notification change-summary contact values redacted without altering actual authorized edit response. Federated search retains per-entity gates and message owner scope, exact user contact vs email-only other contact categories, partial original noncontact fields, user-category standard internal-domain/placeholder exclusion; historical other entity scopes unchanged. Exact phone lookup verifies projected phone then omits it (existing DTO has email only). Exact contact query logs store `[contact query]` and retain actor/type/count; historic logs and arbitrary noncontact text search are not rewritten. Failed/corrupt source marked unavailable. Five-language strict capability-dependent search label, legacy unchanged.

Direct source review: adminSessionAllowlistController only reads ID/role; diditController only Didit flags/payload/verification state (masking helper no canonical users read); stepupChallengeService reads TOTP secret and delegated actorEmail from scoped authenticated callers; contactMaskingService users admin COUNT only; bearerTokens identifies token columns, not canonical contact. Direct classification does not clear indirect call graph.

Tests: 15 existing focused legacy suites 127/127; strict actual admin-search and self-profile guarded entrypoints plus TOTP/Didit/identity/card challenge 6/6, central inventory 1/1, client verify:i18n. Synthetic-only. Local hard-disabled staging; no activation, production data, keys, external notifications, or commits pushed. Remaining direct inventory after this batch: 222 unreviewed / 73 staged / 243 direct nonreader / 6 infrastructure (544 total). Other indirect and DB/operational blockers remain.

### Default sync and Careers checkpoint

Merged latest default 833d58291 (local merge 5071a2d84) without conflicts, preserving #1413 added catalogs and loader. Current verify:i18n passed; real locale shard splitter/loader test 1/1 across all 20 locales. Actual i18next resolution of three staging search labels from generated legacy/common resources resolves in all 20; the five prior localized values remain translated, fifteen added catalogs use explicit English fallback. No server delta from default.

Careers (5 staged +6 direct nonreaders). Authenticated application copies only current authenticated bound contacts to the existing application snapshot after age/eligibility/screener validation; strict corrupt contact blocks before insert. Guest application contact stored in its own table, claim relies on scoped authenticated caller/verified email. Resume PDF only reads/decrypts requested contacts with explicit includeContact; without it no canonical projection. Career in-app notification inserted first and remains independent; strict contact only read after fresh row and existing email preference, no email on corrupt source. Follower fanout current authorized active/deleted scope uses actual bound contact for existing durable outbox and does not advance progress if contact cannot authenticate. Onboarding context no longer projects canonical email for unrelated steps; explicit membership/EOR contact fetched after existing access/step checks, before membership/assignment side effect; EOR direct-model skip does not read contact. Contract for application, invitation, business-owned and delivery snapshot tables unchanged.

Reviewed direct nonreaders: talent/candidates use career profile, names/IDs, visibility and existing scope; employers only user standing/eligibility while explicitly public phone is business-owned b.phone; preferences reads phone_verified (not phone value); scheduling reads names/language; delivery reads users preferred_language only. **Indirect/operational follow-up blocker:** durable career_email_outbox snapshot email may be stale after contact change/deletion; revalidating or changing delivery recipient across ambiguous provider retry can change existing idempotent batch payload/key. Do not retarget silently or resend uncertain batches. Need review provider receipt/replay and safe terminal policy before activation; direct no-contact-reader disposition does not clear this. Root approved preserving current outbox snapshot and provider contract for this build. Separate application/guest contact snapshot encryption is outside users leg.

Tests: 8 legacy careers suites 97/97; strict synthetic actual service 10/10: preference/off/replay/corrupt email, resume skip/corrupt, follower scope/cursor, corruption before application/EOR write. Push/provider mocked. No real account, email, application, enrollment or PDF contact exposure. Inventory now 211 unreviewed / 78 staged / 249 direct nonreader / 6 infrastructure of 544; disabled activation retained.

### Guest claim independently verified security fix

`routes/chat.js:257` requires authentication but prior `claimGuestProfileChatSessions` used the request/auth email without checking current verification or locking account contact through claim. It could select unclaimed guest message snapshots by stale/unverified address. Narrow approved correction applies both modes: same existing authenticated account ID, active/nondeleted/verified current row under lock in the existing claim transaction; strict additionally requires authentic row-bound ciphertext/current index. Match current canonical normalized email against original guest snapshot; existing guest claim scope, conversation/replay recovery, message transfer and postcommit business mirror unchanged. No message-body encryption or policy expansion. Unauthorized/deactivated/deleted/corrupt rejected before private guest lookup or mutations, current verified address replaces stale auth snapshot. Existing race/conversation test plus two focused legacy regressions 12/12; strict actual authenticated guarded route four tests 4/4. Separate local commit, no production data or remote change. `chatController.js` remains unreviewed inventory until all its other direct contact reads are staged and verified.

### Support/messaging checkpoint A

5 staged: profile chat/message business mirror bound actual sender email after existing authorized committed message (corrupt/missing sender fails mirror, never synthetic legacy fallback in strict mode); guest inquiry helper email fallback uses actual current nondeleted account or existing safe error, and separately tested verified guest claim above; no message bodies encrypted here. Customer360 recipient uses authenticated canonical email only for existing email/metadata channel scope, masks channel DTO, rejects admin/deleted row and skips irrelevant email projection for SMS (verified phone_number/phone_e164 existing snapshot semantics unchanged); support routing binds actual users ID rather than support agent ID, existing business/platform and availability gates retained, strict deleted account exclusion; websocket ticket viewer removes contact from unnecessary name fallback (generic Support staff), preserves ticket access/rooms. No provider/replay changes.

9 direct nonreaders: guestChatController users active role gate; supportAgentPortal updates availability flags and business phone is b.phone; routes/messages users blocked identity and active existence; supportNotificationService eligible staff IDs/grants; guestProfileChatVerification checks guest contact preferences (visitor-supplied guest columns separate); msgNotifyService recipient first name; supportAccountSnapshot name/email_verified; supportChatNudges verification status; supportWaitService eligibility and name. Indirect calls tracked separately.

12 focused legacy suites 101/101; strict Customer360 recipient, routing AAD, websocket presence, actual message mirror guarded flow 5/5 + guest claim prior 4/4. Mocked/synthetic only, no live sends. Inventory after checkpoint: 197 unreviewed / 83 staged / 258 direct nonreader / 6 infrastructure (544). Hard-disabled, no remote.

### Support/messaging checkpoint B

Six staged: super-admin conversation list exact email HMAC for both participant owners and partial name/ID, escaped literals, same count/page predicate, stable tie, masked email DTO, exact contact audit query redacted; full actual thread participant/sender contact only after existing audited break-glass reason (historic deleted null). Capability-driven search label reuses translated full-email copy, suggestions use actual participant ID instead of masked address. Agent management list/detail bind support-agent user owner ID after existing business/self/management grants; callback queue user requester explicit AAD, guest/historic null retained. Assignment/reminder name fallback no longer needs email under strict gate, keeping existing scope and neutral names; ticket escalation recipient IDs/roles/grants filtered before strict per-admin bound contact, corruption skips only email leg. SupportQualityController reviewed direct no-contact (names/roles only, explicit existing prohibition on email fallback; other quality/body data not this leg).

10 existing focused suites 135/135; new strict guarded actual super list/detail & callback plus unauthorized support agent 4/4, inventory 1/1; client strict label source unchanged common existing key. No actual support data, admin browsing or live delivery. Queue 190 unreviewed / 89 staged / 259 direct nonreader / 6 infrastructure (544), disabled source gate.

### Support/messaging checkpoint C

Three staged: supportController public guest dispute/booking inquiry matching uses exact blind index + matched canonical, unauthorized case link unchanged; authenticated chat handoff uses scoped actual contact; admin ticket email checks existing preferences/active state/grant then strict recipient-specific email; case-linked booking/tool booking contact row-owner mapping after existing permission/region and fail-closed audit. SupportRoutingController resumes actual authorized agent identity with explicit nullable owner projection/hydration; detail hydrates after current existing participant/agent/business check. Routes/support platform case list uses exact canonical email, preserves existing guest snapshot and subject/body search (the latter not message-body encryption), actual matched page, stable prior scope; active/missed dashboard retains verified guest gating, no fallback to linked deleted account; roster/performance/team membership reads explicit scoped actual agent ID not support row ID; team membership exact target HMAC+authenticated address before mutation. Name-only dashboards avoid unused email. Existing capabilities, status and tenancy preserved; strict contact label reused across queue, roster and performance, selected participant ID replaces masked/noncontact suggestion when available.

Independent actual SQL defect: performance/:agentId selected nonaggregate agent/user/employer fields with AVG/COUNT but no GROUP BY. Added precise GROUP BY sa.id,u.id,se.id; synthetic PostgreSQL WASM runs old exact query (42803) then actual corrected legacy/strict projection same scoped metrics (1 resolved out of 1, 600 seconds, rating 4; foreign and merged rows excluded; missing no row). No metric or permission changes. Legacy 6 suites 174/174, second focused 9 suites 154/154 (overlap), strict actual support routes and case-linked booking 3/3 + inventory; verify:i18n passed. No provider/live data. Pending supportConversationsController identity-history gate separately approved, remains unreviewed. Current 187 unreviewed /92 staged /259 direct nonreader /6 infra of 544; gate disabled.

### Franchise completion integration

Integrated six root-reviewed commits in exact order (new hashes 3e20dbcce, e258b0682, a7ddd8b5e, 8c07f1f30, 4913334c4, c0d2374ee). Full direct franchiseController inventory staged; shared invitation lookup already tracked. Separate scope/lock and synthetic test evidence in `docs/encryption-users-contact-leg2-franchise-invites.md`: 45 legacy/14 strict tests, 10 disposable PostgreSQL WASM assertions. Current 186 unreviewed /93 staged /259 direct nonreader /6 infrastructure of 544. No production readiness or activation.

### Separately approved support history identity security fix

Existing getConversation selected guest even when unverified could match history by asserted email; Customer360 could select a registered profile and other contexts on same unverified assertion. Reproduction test fails on original implementation; actual disposable PostgreSQL prior predicate returns active, deleted, unverified-user and verified guest history (4 synthetic rows) from selected asserted email. Corrected both modes: linked selected account exact ID scope only; selected guest must itself have verification; eligible guest matches target verified guest exact snapshot or current active/verified/nondeleted canonical account. Unverified guest sees no cross-case/registered profile, existing staff/case/business filters retained. Profile lookup exact ID or verified guest active verified match only; no real data. Actual PGlite old/new checks linked ID, verified guest, unverified empty and tenant isolation; legacy/support route regression 116/116 four suites incl strict test existing. Separate local commit; direct supportConversationsController remains unreviewed until actual encrypted projections/predicates fully staged.

### Support conversation strict projection/history staging

SupportConversationsController direct contact migration: business-scoped list and per-case detail use explicit customer owner projections and existing guest snapshot rules (never fallback to a linked deleted/corrupt user), hydrate only after current access; sender/agent/lifecycle name-only labels no longer select canonical contact. Verified guest cross-history first resolves unique current exact HMAC owner, authenticates AAD+index+value; every history source rechecks exact registered ID/index and current verified/active/nondeleted state, or exact verified guest snapshot. Linked cases use exact ID. Customer360 profile only bound ID/current matching guest, no scope expansion to commerce; opaque ciphertext/index aliases stripped. General case authorization no longer reads email/phone unless needed by existing authorized staff contact action. Status/reply optional email looks up current contact only after committed operation, prefs and verified guest gate; explicit outbound email uses scoped contact, outbound SMS requires verified phone_number matching canonical normalized phone, guest actual verified case channel snapshot retained. No message-body encryption, outbox retry/retarget change. Strict synthetic service tests 5/5 (linked/verified/unverified history, account+index profile/history, changed canonical SMS denied). Legacy/support suite 123/123 across six overlapping suites, no live sends. Pending separately authorized merge identity narrowing before final direct disposition.

### Separate merge identity security fix / support complete

Prior actual merge controller accepts an unverified asserted guest address as linked account identity and only rechecks terminal state after locking cases: regression reproduces unauthorized identity transfer and missing current checks. Approved correction in both modes: same registered ID or two actually verified guest snapshots with exact nonempty address; mixed only verified guest snapshot matching current active/verified/nondeleted canonical account. For mixed, lock actual registered user first (strict AAD+BI, legacy canonical only behind disabled gate), then both cases deterministic ORDER BY id FOR UPDATE. Recheck same tenant, customer, assignment, guest verification/snapshot identity and merge eligibility before moving messages; changed verification/contact/tenant denied without movement. Legitimate same linked, both verified guest and mixed verified intact; no provider calls. Actual PGlite executed production-shaped account and case lock selects and identity functions (unverified rejected, verified matched, changed verification/tenant rejected, unverified account no row). Legacy regression 86/86 over 3 suites; strict support history+merge 12/12 over two, included wrong AAD and locked guest change; no production. SupportConversationsController now staged; 185 unreviewed /94 staged /259 direct nonreader /6 infrastructure (544).

### Readiness proof / reindex integration

Integrated root's explicit owner-only code-side readiness service, CLI and disposable PGlite rehearsal at ec99b95d0 from 160169853. Readiness documentation `docs/encryption-users-contact-readiness.md`: persisted recent non-dry-run sweep, explicit wrapped keys and dedicated BI, complete consistent count-only census including classification and current key/index congruence; bounded explicit dry-run/apply CAS repair only authenticated ciphertext, no fallback or accidental activation. Root 35 combined Jest and 8 disposable SQL assertions; no production proof/run. Added service + two named operator infrastructure scripts to inventory as writer-or-audit-only; wider scripts/SQL/view/indirect operational review still pending. Inventory 185 unreviewed /94 staged /259 direct-reviewed nonreaders /9 infrastructure of 547 (3 explicit additions; direct runtime candidate queue now 545). Source hard-disabled.

### Access/visibility checkpoint A

8 staged: access-area auto-invite discovery only current nondeleted canonical verified address (unverified does not match by email, corrupt never claims); identity summary uses actual bound address for existing email-age informational flag; access country exception exact HMAC + verified matched value, no unused email for explicit user ID, historical approved requester display scoped. Country allowlist audit/mode approval/visibility approval actual owner projection by user ID (not approval record ID), historic deleted contact null. Page visibility and profile lifecycle/preview/appeal name-only fallback no longer projects email. Profile visibility helper/business/restaurant directory CTE preserves distinct subject owner, exact canonical HMAC, partial names/IDs/business detail, count/page/export identical scope and stable ties; restaurant detail unchanged, strict output metadata stripped, no linked deleted contact; capability-driven translated full-email search label. InviteIdentityGate direct reviewed no canonical contact, reads Didit/verification eligibility only; indirect call sites pending.

8 focused access/rules legacy suites 185/185; 7 visibility legacy suites 91/91; strict actual guarded profile search/export plus approval/country/invite discovery 4/4. Actual disposable PostgreSQL CTE verified exact BI excludes deleted matching index, partial name, restaurant detail/visibility and union shape, no production. Remaining feature/sector invite redemption, access review/ops/policy candidates not yet staged. Inventory 176 unreviewed /102 staged /260 direct nonreader /9 infrastructure (547), gate disabled.

### Independently approved access invite identity fix

Prior feature/sector code and automatic claim SQL ORed a claimed/stale email with a bound user ID, allowing a different account to select a personal invite. Actual controller reproduction fails prior behavior, and disposable PostgreSQL old query selects other-bound+unbound+own fixture rows, corrected query selects only unbound/own. Both modes lock current active nondeleted account before invite locks; strict row-bound contact authentication, legacy current canonical while gate off. Explicit user ID precedence: email match only for unbound invite. Automatic email requires *current* verified email (ID-bound claim remains legitimate); manual code one-time secret remains proof of current matching unbound address per existing contract. Feature country-exception email bind now only actually verified account email or same address proven by redeemed code (not different unverified current address on ID-bound invite). Corrupt contact neutral invalid/no mutation, provider/grant/feature tier semantics unchanged. 4 legacy suites103/103, strict 8/8, PGlite predicate test pass. Added scoped inviteContact helper as staged direct reader, feature/sector still unreviewed pending remaining display/recipient SQL. Inventory 548 (176 unreviewed,103 staged,260 direct nonreader,9 infrastructure), no production activation.

### Access checkpoint B

Remaining four access direct readers staged: feature/sector invite creation uses explicit user ID or batch current HMAC target, decrypts/authenticates exact matched address, rejects corrupt/duplicate target before creating invites; truly unmatched typed guest address retains existing distinct snapshot contract. Strict target rows locked through transaction. Feature/sector grant list/current recipient display bound actual user ID, historical deleted null. Access-granted email current scoped bound contact only. Feature request invite-status display uses already scoped authenticated row contacts and bounded exact separate snapshot query, own bound ID or unbound matching address only; no raw users predicate. Reviewer policy audit/picker names do not need email, stable ID tie/fallback preserves live role/grant/capability checks. OperationsReports direct review: joined user names/IDs only, unused displayName helper has email fallback but no direct canonical projection or use (tracked indirect boundary). Sector invitation email copy mentions different-email code but existing implementation remains personal to bound ID/current exact unbound destination, not broadened.

Focused seven suites 173/173 (including previous strict invite tests), all strict access visibility/invite 15/15 incl batch exact/unknown/corrupt, request status scoped and reviewer identity no contact, inventory. Separate invite security proof above. Inventory 171 unreviewed/107 staged/261 direct nonreader/9 infrastructure (548). No activation or external/replay change.

### Root marketplace integration

Integrated root-reviewed marketplace booking/appointment/helper/contact scope 6d6f52bdf from ee7370966; 11 staged readers +9 direct nonreaders. 66 legacy/focused suites 426 passed /3 preexisting skipped, 5 actual disposable PG assertions; verified explicit-ID-only Direct assignee query type both-mode correction, scoped exact verified recipient, notification and contact metadata. Details in `docs/encryption-users-contact-leg2-marketplace.md`. Central queue 151 unreviewed/118 staged/270 direct nonreader/9 infrastructure (548). No activation.

### Business workspace checkpoint A

13 staged: manager-only staff schedule contact projection bound employee (ordinary employee scoped own published shifts, no contact read), team membership/appointment waitlist owner IDs, business audit actor name-only fallback ID. Business conversation bridge sender contact authenticated, new conversation exact recipient current HMAC before insert under transaction, actor/business/current-access replay returned before fresh contact lookup, no alternate/replay changes. Invoice send shared exact matching current active/nondeleted recipient for internal notice, no payment math; strict Stripe webhook current payer contact authenticated AAD+BI under existing linked invoice/payer/Connect validation, corruption before money writes. Business launch consultant list/detail authenticated current owner and only after existing price/capability gating, request snapshot fields separate. Business moderation list business/tool/planned need exact owner email, partial existing name/title/ID, identical stats/count scope and stable tie; detail current canonical phone or existing last-verified phone_number display order, no new authority. Three admin capability-driven full-email labels (actual record suggestions ID). Ownership transfer and listing claim review bound actual owners; listing claim contact_match stays advisory evidence (not proof or automatic grant), strict current canonical. Work-start phone readiness and detail from one actual canonical row, fallback existing phone_number (presence only, not verification). Historical invoice delivery static sentinel now checks actual helper strict/legacy scope and both callsites instead of duplicated query string.

10 direct nonreaders: businessAccessCodes users name only, authenticated req.user contact upstream; appointments reads state/zip; clients reads names/ID and business_clients contact snapshot; public/businessController projects owner/reviewer/team names/IDs, business phone is distinct; LaunchNotes uses consulting request recipient snapshot, actor names; ReviewManagement names/IDs; businessCustomer360 joins merged customer facts names only, business client contacts separate; invoice reminder worker business/issuer language/name, invoice stored recipient; businessOwner expansion location/manager names and separate business appointment/client snapshot; launch service only actor names. Indirect contracts remain tracked.

Focused 11 legacy suites 141/141 (+1 preexisting skip), business/invoice/moderation 6 passing suites 58 tests initially plus historical invoice sentinel corrected 9/9; strict business actual handler/service 8/8 (manager scope, actor replay, corrupt mirror, exact moderation, transfer/claim, corrupt Stripe webhook no mutations, phone readiness) in 6 additional suites55/55. No real invoice, Stripe, messages, scheduling, claim or transfer. Inventory 128 unreviewed /131 staged /280 direct nonreader /9 infrastructure (548); remaining businessMembers direct/security patch pending, gate disabled.

### Separately approved business membership invite identity fix

Actual controller reproduction of bound-other/stale identifier behavior (old tests fail), SQL proof on disposable PostgreSQL: old conditional UPDATE accepts another bound user on matching asserted address and activates all three property assignments; new permits own bound ID or exact verified unbound address only, activates two correct assignments. Existing route already requires email verification, so list/accept/decline now recheck current active nondeleted verified account under same transaction lock (strict actual ciphertext/AAD/index, legacy current canonical), no fallback to earlier req.user email. Member_id precedence, exact unbound email, current verified gating; expired probe within same transaction and same predicate, rehire owner/manager Didit/projection guards retained. Pending property assignment acceptance/decline uses equivalent precedence/current verified address; decline assignment update atomic with membership. Existing postcommit notification/audit behavior retained. 2 legacy suites6/6 incl previous conditional update/Didit/expiry; strict actual authenticate+requireEmailVerified routes 5/5, PGlite old/new mutation predicates synthetic only. BusinessMembersController remains inventory unreviewed until remaining roster/rehire/invite-create reads complete.

BusinessMembers completion: strict roster projects canonical email only for visible team contact or current own member, conditional scoped metadata avoids decrypting hidden contact; pay-rate restrictions unchanged. Invite create uses exact current authenticated stored contact when matched (no self-target or corrupt target), offboarding uses actual joined owner, rehire omits unused contact. Legacy focused six suites 52/52 and strict actual route roster 6/6 (additional own-only AAD projection, hidden metadata and pay scope). No external actions. Inventory 127 unreviewed /132 staged /280 direct-reviewed nonreader /9 infrastructure (548), hard-disabled.

### Payment and invoice checkpoint A

7 staged: admin payments exact payer/payee separately authenticated owner AAD, existing amount/currency/page/count unchanged; payment dispute filer historical nullable, same filters; participant refund history actor name-only (no incidental canonical email in strict); subscription checkout current active canonical contact validated before Stripe customer/session call, admin subscription current joined owner/null deleted; Didit webhook duplicate identity uses only actual ID (unused canonical projection removed, no policy change). Rental invoices scoped owner/customer AAD for authorized creation (hydrate after existing replay checks, before mutation), authorized PDF and independent postcommit notice lookups; existing recipient/sender audit snapshots and explicit recipient delivery contract remain (separate sensitive fields, not encrypted by this leg). User invoice list strict bound counterparty rental contact per existing issued/received scopes, business snapshot recipient selection unchanged from authenticated request; no money, currency, approval, or replay policy changes.

9 direct nonreaders: credit controller transfer identity names/ID (admin exports delegated to separately tracked service), topup member ID; msgMoney conversation user names and status only, business phone is distinct; invoices route uses issuer name/language, authenticated user contact inbound; QR payment code/receipt names only, external guest email separate; bonus/circle notification and statement issuance select language only, delegated delivery elsewhere; credit legs suspension only. 11 focused legacy suites 72/72 and 5 rental/invoice legacy suites 39/39; strict actual payment list/dispute, wrong-owner fail, corrupt checkout before provider/write and exact rental counterparty 5/5. Gate unchanged and no real money, providers, records or sends.

### Payment / credit / statement checkpoint B

Separate both-mode verified station identity fail-closed fix 82a4c068d: unexplained database failure in canonical phone ownership check no longer reads as nonexistent. Actual synthetic public confirmation route exercises valid signed consent and agent-code attempt, then identity lookup: failed read and occupied phone have no provisional user/PIN/account/ledger writes; a genuinely free number reaches intended first insert, fixture stops before mutation. Strict exact BI (existing normalizer, no country guessing) rejects invalid/empty, blocks any matching index, propagates read failure. Existing nonunique phone policy and concurrent signup/phone writer race are separate review concerns, no invented global uniqueness or financial policy. Actual strict station endpoint 4/4; both-mode legacy regression 3/3. Savings circle picker retains partial existing names/full email only (already exact), verifies matched canonical AAD/index, exposes names/IDs only.

12 staged: admin Credit transaction debit/credit account separate bound owner contacts, customer wallet and entitlement exact email BI with existing partial names/IDs/restaurant/currency/status, shared count/page bindings and stable order; existing policy/currency/ledger untouched. Metadata advertises exact email mode only strict; translated current-scope search labels in customer wallet and entitlement pages; suggestion selects actual customer ID. Settlement approver labels use name/business preference and no incidental email fallback strict. Cashout and withdrawals current bound recipient email, deleted history null. Tax 1099 grouping exact authorized payer and same aggregates, no change of tax/currency policy. Statement admin audit contact bound actor, archived/snapshot approver display name-only; own statement owner name fallback authenticates current bound contact only when needed (immutable archived document returned before any unnecessary decryption), investigation scoped current customer contact before case creation; append-only shared annotation author contact verified before insert to avoid reporting failure after an ambiguous stored note. No financial writes or provider changes. OxsteedCreditService reviewed direct (roles/IDs/standing/name, never canonical email/phone; transfer identifiers remain account/card/member codes); other indirect paths separately tracked.

8 named focused legacy suites 180/180; strict payment/admin/annotation/cashout+withdrawal 9/9, strict actual station 4/4, legacy station 3/3; other focused regression 60/60 with overlap; verify:i18n passed. Actual extracted tax queries on disposable PostgreSQL WASM 7/7 incl identical old/new aggregate scoped to helper and completed payments, other helper excluded, strict query succeeds as limited role without plaintext users email grant. Three older DB integration suites (statementArchive, statementArchiveDelegatedRead, statementSnapshotArtifact, names lack DB suffix) could not connect to local disposable PostgreSQL 127.0.0.1:5432, no production connection/query, 42 fixture failures; 8 suites 130 passed and 20 explicit DB skips in that attempted run. Do not claim DB integration success. No production or activation.

### Lender, investment, affiliate and credit compliance checkpoint

9 staged: lender oversight funding queue/directory actual bound lender contact and distinct invitation address retained; same proof URL access, book amounts and review scope. Bank link exact current active account contact authenticated before Stripe creation, existing linked profile behavior and ownership checks intact; postcommit lender notice uses exact bound active contact only and preserves existing in-app delivery. Invest support removed wholly unused canonical contact/name query and dummy fallback (actual case creator already receives user ID and existing relationship/idempotency gates). Credit adjustment read-only/maker-checker queue proposer name only without incidental email fallback; access review opens scoped active admin contact snapshot from authenticated AAD/index within same transaction, fails/rolls back on corrupt row, existing historical review snapshot remains separate JSON sensitive field debt; actual subject current contact nullable for deleted; KYC open queue proper bound subject, SAR filing pack exact authorized existing actual email/phone and no crypto metadata, deleted subject contact null. Credit compliance notice preserves existing durable in-app entry when canonical contact corrupt, no external send or retarget, marks email attempt failed. No policy, approval, regulator submission or money change.

6 direct nonreaders: adminLender actor names only; affiliatePayouts actual user referral code, eligibility/Didit/w9 and names; affiliate supplier order/return queries only scoped buyer/raiser first name (no buyer ID/contact exposure beyond existing separate records); investorReporting scoped owner/admin display names only; disputeSla validates super-admin ID/standing and delegates notice delivery. Focused 7 legacy suites61/61; 6 additional lender/invest legacy suites57/57, strict actual service entrypoint 6/6 (bank-link wrong AAD no provider/write, directory, notice in-app and no external delivery, SAR filing scope, access review rollback, KYC null). No live data, providers or activation.

### Privacy/legal, notification workers and operational security

16 staged: CCPA asserted-email association exact current HMAC+authenticated value (association is **not verified requester authority**; separate automated erasure gap below), admin CCPA/legal acceptance exact email, partial name/ID and identical page/count, stable ID tie, localized capability labels; authorized exact profile export uses allowlisted current encrypted fields and no metadata, authenticated delivery account equality and download token unchanged; strict CCPA audit does not copy asserted email. Legal audit/CSV current bound actor/subject, historical deleted null. Policy notice strict repeatable-read transaction iterates nondeleted/nonbanned users (including inactive; readiness coverage matches), 1000-ID keyset, authenticated canonical value and exact legacy '@' check, same case-insensitive global hard_bounce/complaint suppression and default locale via typed unnest; validates deadline against exact materialized recipient count before commit. Corruption aborts, no silent skipped recipients. New delivery batch authenticates exact bound email before freezing existing provider payload; existing frozen retry/lease/quota contract unchanged (separately classified stored payload, no retarget). Business broadcast exact existing tenant/CRM audience cap and snapshot precedence, only fallback authenticates current linked canonical contact; no new snapshot destinations. Reengagement independent in-app first then authenticated email only, digest actual bound owner with deleted inactive no delivery, Direct calendar independent request snapshot and current assigned owner email, weekly summary unused canonical contact removed strict. Metric alert SMS only after existing scoped alert and prefs, current role/standing/2FA plus actual canonical matching last-verified number; no effect on in-app/email or ambiguous send replay. Audit user action list dual bound actor/target, money approval list actual maker; scoped provisioning applicant/credential DTO hydrate after existing scope/owner check, names/ID only reviewer picker; sanctions screening actual bound subject attributes before provider, strict missing or corrupt contact cannot be treated as clear, review list separate customer/partner owner projections.

4 direct nonreaders: SMS controller reads distinct verified phone_number only; CCPA erasure worker only language, subject ID/role; incident notes name only; queue closure scoped geography and name/role only. 3 deliberate writer/audit infrastructure: encryptionRotationSweeper reads legacy plaintext exclusively for explicit backfill/governance (never run here); privacyRetentionService neutral tombstone writer clears legacy+cipher/index; SMS service dual writer and distinct verified phone_number reads, not canonical plaintext reader. Phone_number/e164 remain separate verified phone semantics.

11 focused legacy suites106/106, 6 extra sanctions/broadcast44/44, legal/metric7/7, strict actual 6/6 (CCPA wrong AAD/no request/email, exact queue count+page, full bounded notice census and corrupt halt, digest current/deleted, real broadcast expansion snapshot vs fallback), verify:i18n passed. 5 PGlite actual SQL materialization suppression/audience comparisons: case-insensitive hard bounce suppressed, unsubscribe-only pending, banned and nonrepresentative malformed rows excluded, default language same. No real delivery, screening, legal request, erasure, campaign, recipient or provider mutation. Separate high-risk preexisting CCPA erasure finding: guest email association can become queued automated hard deletion via admin completion without durable requester verification; parent approved separate staged, explicit same-subject current verified authenticated request proof, worker recheck and no legacy job exemption, no fabricated offline proof; current read-only migration is not an erasure authorization fix. No activation.

### Root social/household/safety/cart and owner acceptance integration

Merged locally via cherry-pick efeaf7802, 80e72bacc, 3bb62a98e (root originals 62a20d327,177afc8ab,536c402b3). 12 staged direct readers (household/carts, Media/discovery, safety/report/moderation/loyalty, two scoped shared services), 5 reviewed direct nonreaders (reviews, satisfaction survey, referral, media creator notification, SOS). Root tests 19 legacy suites262/262 + prior workforce 5 suites50/50; strict 13/13. Household bound ID/current verified invitation locks both modes, public Media reply label neutral and unauthorized counterparty contact omitted/null both-mode. Discover unused initial direct projection removed, shared digest recipient separately migrated here. Owner-operated production acceptance checklist added, does not authorize any activation. Two media verification files pending separate JSONB work integration. No production activation.

### Final assigned product/workforce/property/Learn/Verify/media contact readers

15 staged: business lead customer joined AAD only after existing business/member scope and leads.view authorization; maintenance requester matched existing property/request filters and independent finance redaction/photos; site visit historical user nullable, template grant/admin, workforce staff/grantee separate owner contacts; Learn review submitter, product-link creator, video submitter/flagger and decider all explicitly bound per alias with existing page/cursor policy, learner own export current canonical (nondeleted), moderated attachments actual author. Verified recovery station exact presented OxSteed ID and active operator standing, masked actual contact only; admin existing full current scoped contact. Media verification own publisher fallback neutral in strict, admin requester actual contact, JSONB details unmodified (separate #1479 branch; recheck at integration). Runner manager exact active current bound canonical email, FOR SHARE lock in strict transaction covering invite profiles/store opt-in, corrupt/duplicate fails before writes; property assignment exact bound active account under existing transaction and no stale bound pending invite reuse/rebind in strict; existing active team membership, unit/property scope unchanged. Emergency response contacts preserve existing scoped page/notification/audit then bound current display phone; invalid/missing contact null, never retry completed paging due to corrupt display phone. MainApp own billing exact owner, unused personal-profile/refund support contact omitted strict, normalized bound support report metadata no duplicate reporter_email (repo-wide metadata reader review found no consumer; separate abuse report DTO joins independent). Existing support userId, replay, billing figures and currency semantics unchanged. Standalone public featured-helper fallback privacy fix ed63d689d both modes, actual route 7/7, disposable PGlite old blank-name query exposes synthetic email, corrected neutral label, succeeds under no plaintext email grant (3/3). No listing logic change.

6 direct nonreaders: regional geo source counts ID/ZIP/geography/role only, property/trades operational user standing checks only with separate workplace contact records, mainAppContractsModel user ID/role and actor names, growthInsights role/geo and independent provider/source records, profileSlug reserved word literals no DB or direct contact. 15 focused legacy suites195/195 +5 media/Learn legacy57/57, strict actual product scope tests6/6 including runner exact/fail before mutations, property stale blocked rollback, workforce, Verify masked station and authorized admin, media request, corrupt Learn detail. No data, notification, money or activation. Central queue now consists entirely of root-reserved admin/ops final 22 files (plus root dependent disposition updates).

Root admin/ops first commit 420af3c96 integrated locally. 12 staged direct, plus dependent disputeAdminController uses shared disputeView projection and is reclassified staged, one direct reviewed nonreader escalationPoliciesController (user names only). 14 legacy suites109 passed /10 optional DB skipped, 6 strict actual handler +10 related legacy; separately old customer360Wave2 could not connect local disposable DB 127.0.0.1:5432, no production query. Final 9 root-owned direct candidates remain. No activation.

Root admin/ops second commit 82a43f337 integrated; four staged (adminController, adminOrdersController, investigationController, chargebackEvidenceService), root targeted 9 suites97/97. Five root-owned direct candidates remain. Total 549 includes explicit indirect disputeAdmin consumer: 220 staged, 312 direct nonreaders, 12 infrastructure, 5 unreviewed. Root resumes integration ownership; CCPA automated erasure safeguard is separate default-based worktree, source gate still disabled.

## Final runtime review checkpoint (2026-12-27 UTC)

The conservative runtime inventory is now fully disposed: **549 candidates,
225 staged contact readers, 312 direct-reviewed nonreaders, 12 writer/audit-only,
0 unreviewed**. The named indirect dispute view consumer is included.
The exact default that includes guest history authentication, transport
hardening and encrypted backup code was integrated; conflicting guest
history hunks preserve the strict projections and the same locked verified
identity predicate in legacy mode. The runtime activation constant is
still literally false. No production sweep or proof was run.

On that integrated tree, 40 focused suites/299 tests passed (all contact
reader tests, inventory, readiness, guest history/merge/profile chat,
historical classification count and transport), including actual isolated
PostgreSQL-compatible One Truth phone query coverage. Additional historical
focused suites for every batch are recorded in the checkpoint documents.
The classification gate passed: 20,753 schema columns, 47 ciphertext columns
and 5,613 frozen plaintext-debt columns, unchanged in encryption/debt count.
These tests do not represent an actual production rollout.

### Operational script and SQL object review

Source review of operational references identified 18 scripts under
server/scripts and five root scripts/fixtures. Most are disposable test/seed
harnesses, excluded from the runtime 549 count. In particular:
- backfillUserVerificationRecords.cjs reads only ID and verification
  booleans; verify-oxsteed-credit.js joins user IDs/roles/flags only, not
  canonical values. Do not run any actual operator script as a code test.
- The production readiness/classification services intentionally compare
  plaintext with owner-bound ciphertext/index exactly, read-only proof or
  explicit bounded owner-led repairs. They remain narrowly named
  infrastructure for the legacy migration, not strict application readers.
- Disposable credit, local-delivery, support, media, persona, restaurant,
  admin-ops and PostgreSQL rehearsal scripts contain synthetic plaintext
  inserts/diagnostics. The media synthetic-fixture email suffix check,
  persona cleanup email pattern, and isolated Credit fixture email
  selectors are fixture-only, not production search. Before activation
  or leg 3, migrate those harnesses to deterministic synthetic user IDs,
  dual-write ciphertext using the fixture keyring, and use explicit
  ciphertext-only fixture projections in strict runs. No raw wildcard
  or plain-only seed should be used as evidence strict production works.
- Historical SQL migration 034 defines user_effective_tier with an email
  projection; repository search finds no runtime reference. Verify actual
  database grants, dependencies and any external consumers with the owner
  before replacing it with the non-contact view. Historical migration
  190 defines register_user, which inserts a bare legacy email and is not
  called by repository runtime. Confirm it is unused/not externally
  executable before retiring it; never grant it new callers.
- The legacy email-verification trigger (196), country confirmation
  evidence trigger (908) and internal-contact-domain trigger
  (20261226201500) intentionally inspect legacy contact columns during
  dual-write. Leg 3 must replace them with reviewed index-change and
  writer-derived operational metadata paths before a drop. Old email
  uniqueness indexes and constraints must be superseded by the verified
  current blind-index contract. Do not change previously merged migrations.

The source audit cannot observe live database-only functions, external
clients, views, grants, restore tooling or out-of-repository SQL. These
are explicit owner acceptance prerequisites, not assumed absent. A
production pg_catalog/dependency review under owner approval, strict
synthetic fixture rehearsal on the exact integrated release, complete
current-key owner readiness report, backup/restore rehearsal and separate
approval remain mandatory; no flag works around them. See
[owner production checklist](encryption-owner-production-checklist.md).

### CCPA verified-erasure integration (2026-12-27)

Merged default `0dbad36d3` (#1483), preserving the signed-in, reauthenticated exact deletion-request proof, immutable subject association, provider cancellation and final erasure guard under existing ordered user → request → live lease locks. Newly introduced `services/ccpaErasureService.js` canonical reader is staged: strict proof SELECT projects current email ciphertext and blind index, never plaintext; shared reader verifies subject-row AAD, current index and exact request snapshot, with existing active/nondeleted/verified/role checks and user/request locks. Disabled mode preserves legacy-only eligibility and requires available ciphertext to agree with canonical plaintext and the existing request snapshot. Strict mismatch/corruption/missing ciphertext never authorizes proof, queuing or worker actions. Existing CCPA list and privacy export staging preserved; no request or worker actually executed.

The reviewed, not-yet-landed internal classification migration was retimestamped byte-equivalently to `20261227025501_user_internal_system_classification.sql` after the landed CCPA proof migration (references updated). Classification registry combines both sets of O1 overrides: 20,759 columns, 550 JSONB flags, 5,613 frozen debt, 47 encrypted. Inventory now 549 total (226 staged, 311 direct-reviewed nonreaders, 12 infrastructure; zero unreviewed). No production activation, deployment, key or database access; source gate stays off.

Integration verification: 14 targeted suites 124/124 (13 new strict actual proof route cases); after adding explicit legacy-only/drift regression, 3 exact suites 39/39. Real synthetic PostgreSQL readiness rehearsal 8/8 (persisted sweep zero cannot hide stale non-null index; bounded verified CAS, corrupt/wrong AAD rejection), internal classification rehearsal passed with pg-compatible affected-row adapter, registry and route check pass, i18n all 20 CCPA catalog entries preserved and verification passes.

### Guest, address and evidence integration
The saved-location encrypted storage helper is a newly inventoried direct
users reference. Its only users query selects the exact owner ID and locks
that row; all address/identity storage reads are on the saved-location table.
It is a reviewed non-contact reader. The inventory now lists 550 candidates
with zero unreviewed files, and both contact and staged-family activation
gates remain off.

Integration review: security/legacyUserBackgroundArchive.js selects only user IDs, eligibility/deletion state, and two background provider identifiers for its bounded owner archive and verification; no email/phone or wildcard reads.

### Native strict-reader proof (staged, source-off)

The disposable PostgreSQL 16 matrix `test-strict-user-contact-read.sh` exercises the real strict reader's parameterized pre-login, exact login, recovery receiver, administrator search, verified SMS target and joined-owner projections. It uses only synthetic data and an ephemeral authenticated local database, including deliberately poisoned legacy plaintext, deleted and absent owners, cross-row ciphertext, mismatched indexes and exact joined AAD failure. No actual account, provider, production gate, or session is used. This strengthens SQL/projection proof; it does not replace the mounted route and recovery acceptance gates, and cannot authorize plaintext retirement.

### Primary-session source cohort candidate (not deployed)

Global reader activation was evaluated on the exact candidate and found
substantial unresolved test and workflow coverage. Do not activate all
219 references simultaneously. This candidate selects a fixed immutable
primary-session cohort: password login, MFA completion, refresh, and the
login-specific mode switch result. It does not activate shared auth middleware,
`/me`, passkeys, OTP, password reset, contact mutations, other mode switches,
or downstream notification/administrative/financial readers. The aggregate
strict-read flag remains OFF and all leg3/successor/writer gates remain OFF.

Selection is through a fixed named reader and fixed projection wrapper, not
environment flags, request parameters or error-based plaintext fallback.
The login mode switch must return the same authenticated contact after
mode mutation; it cannot silently rehydrate plaintext from the legacy helper.
Corrupt/missing contact metadata on active paths fails closed. Existing
legacy contracts retain their computations and fixture coverage; focused
strict tests explicitly exercise future paths in isolation. Source-only
changes are not actual activation. Exact current production proof and
controlled release checks still required.

OTP/reset issuance/consumption and canonical contact-change invalidation
require independent generation-bound concurrency hardening before that
cohort advances. Shared middleware and all other consumers require their
own exact workflow proof; no plaintext retirement is authorized by this
candidate.
