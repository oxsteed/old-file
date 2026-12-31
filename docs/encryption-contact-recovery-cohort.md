# Users contact read candidate 2 — OTP and password recovery

Source-only successor to the primary-session scoped branch
`fe1d8a35d12005177ab5ec6f1f9530f5cc3337fa`. The aggregate
`encryptedReads` remains false, the existing separately reviewed
`primarySessionReads` is unchanged, and the new `recoveryReads` is **false**.
No environment flag, request option or per-account selector activates this
cohort. A separately reviewed release, actual key continuity, complete
backfill and protected evidence are required to enable it.

## Bounded scope

- `authController.requestOTP`: exact email blind-index lookup and
  AAD-bound authenticated email/phone read; only the account's existing
  verified phone may be used for SMS. A caller-provided phone never becomes
  the destination; mismatched verified phone falls back to the authenticated
  email, not a legacy column.
- `authController.verifyOTP`: exact email blind-index lookup and
  authenticated email; success, invalid-attempt increment and lock
  recheck are bound to the same contact. Invite grants use only that
  authenticated account/email after a successful transactional consume.
- `authController.forgotPassword`: exact email blind-index lookup and
  authenticated destination, generic no-enumeration response on absence,
  corrupt/partial contact or lost claim. Token-based `resetPassword` has
  no email/phone read and remains unchanged.
- Strict-only claim predicates bind both exact blind index and authenticated
  ciphertext as observed before the row lock. SMS also binds canonical
  phone ciphertext/index, verified flag and existing separately stored
  last-verified number. A competing contact update (including ciphertext
  corruption with same index) or deactivation that wins the row lock
  cannot issue/send a code, replace a password reset token, increment OTP
  attempts on a different contact, or verify/mint grants.
- In source-off legacy mode the independently reviewed universal credential
  generation fence, matched last-verified SMS number and atomic send
  cooldown remain intact; only the separate strict predicates stay off.

## Actual evidence and remaining scope

Native disposable PostgreSQL 16 tests execute the exact controller-body
source with the real reader, canonical contact writer, leg-1 and additive credential-generation
migrations and actual database transactions. Delivery and growth/grant
external effects are synthetic recorders. Positive reads deliberately
poison retained plaintext to show it is not used. Native row-lock tests
observe actual blocking via pg_blocking_pids, then commit a competing
email/ciphertext/phone/verification/deactivation update before the
controller claim. No existing database, provider or production data.
Separate full-module Jest native fixture and existing strict route fixture
remain required in hosted protected CI.

Remaining separately reviewed readers after primary session and this
bounded recovery candidate include:

- authenticated resend/verification issuance (`resendVerification`,
  `issueEmailVerificationCode`), registration duplicate/check/email flows,
  profile phone edit, email-change request/confirmation in authController;
- shared authentication and optional token/user hydration
  (`middleware/auth.js`; `middleware/authenticate.js` re-exports it),
  passkey-based login and admin credential/contact verification;
- administrative search, support/audit requests, moderation, visibility,
  legal/privacy, super-admin and operational reports using exactSearch or
  explicitly projected joined user contacts. Existing exact-search policy
  is full email/phone only, partial name/ID only;
- a conservative lexical inspection found 146 files under controllers,
  services, middleware and routes referencing the global reader; this is
  not a count of plaintext SQL reads or a proof of complete path coverage.
  Existing inventory also includes scripts, indirect DTOs and wildcard
  projections. Do not infer retirement readiness from the number of staged
  readers;
- last verified `users.phone_number` remains a distinct plaintext debt,
  not a new canonical destination. It is used only to validate the already
  decrypted canonical phone for this strict SMS path.

The independent credential-generation migration now invalidates outstanding
OTP/reset credentials on any contact representation or verification/active
state change, including older writers, preserving fraud budgets. The strict
row-claim CAS supplements it. External email/SMS delivery still occurs
after claim commits, so a delayed send to a previous destination can
contain only an invalidated credential following a contact change.
Transactional delivery/outbox and provider notification privacy remain
separate review. Do not claim all recovery races eliminated. No additional
contact writer, plaintext column, key, backfill, provider integration or
live setting is changed by this cohort.

Before plaintext retirement: every remaining reader/worker/maintenance
path must be independently verified, all source gates activated through
authorized production proof and monitored, compatibility rollback
rehearsed, query/schema/registry and writer coverage reconciled, then a
separate destructive schema release approved. The recovery gate and
aggregate gate remain hard-off in this candidate.

## Exact deployed 2d158a77 readiness follow-up (source-only; gate stays OFF)

The source audit found two additional SMS/identity boundaries and one
limiter boundary. The legacy SMS delivery wrapper passes noninternational
numbers to the provider adapter's default-US normalizer, despite a matching
last-verified alias; equality alone is not a proof of the actual destination.
The new strict candidate only sends SMS to an explicitly international,
normalized +E.164-shaped canonical number matching the already-verified
alias, and only while the account email is **already verified**. Proving
phone possession is not proof of a previously unverified email; otherwise
the strict path sends to the authenticated email and permits the existing
email verification/grant transaction only after that code is consumed.
The locked SMS-claim predicate also rechecks email_verified. No caller
phone, guessed country, provider lookup or legacy field fallback. Existing
literal-OFF behavior remains unchanged.

The forgot-password limiter previously lowercased but did not trim while
the validation/lookup accepts trimmed emails. The strict gate now keys on
the same trimmed/casefolded input; ordinary canonical keys are unchanged,
whitespace/case variants cannot acquire a fresh budget. The actual Redis
limiter storage model remains unchanged; raw email key privacy and
distributed limiter availability are a separate operational review.

### Critical rollout fence: outstanding legacy codes

Current users.otp_code/otp_expires_at do not record delivery channel. An
already-issued legacy SMS code on an unverified-email account is therefore
indistinguishable from email verification; **do not turn on recoveryReads
while such valid legacy codes can exist**. Native fixture demonstrates the
actual legacy SMS issuance with the strict literal OFF, the outstanding
count, and that a naturally expired code is refused. The owner-controlled
activation procedure must fence old issuance across every origin/worker,
allow the actual maximum outstanding expiry to pass, and independently
verify zero eligible, nondeleted, unverified-email users with non-null OTP
and future expiry immediately before switching. For clean credential
generation provenance, also drain pre-cutover reset bearers (or independently
prove every still-live bearer is bound to the current verified recipient
and installed generation trigger; current schema alone does not show that).
Prefer a short route-specific recovery maintenance fence while the site
otherwise remains running; do not blindly clear codes/tokens or reset fraud
attempt/lock/cooldown. Fence reissue until exact new release is healthy.
No such production fence, count, read or mutation was performed here.

### Exact evidence and limits

Standalone native fixture now tests 19 scenarios against disposable PG16
and actual current controller text, contact crypto, generation trigger,
passkey migrations, bearer hashing, and native session/passkey mutation.
Issuer/consumer exact rows; no guessed SMS or SMS-to-new-email verification;
actual legacy-code drain; delayed postclaim contact change invalidates
previous OTP/reset bearer while retaining fraud budget; same-row native
password reset redeems only a valid hashed bearer once, revokes both passkey
sets and the session row; malformed/leaked bearer cannot redeem. Native
test extracts exact limiter key generator under synthetic scoped gate.
Password hashing, delivery, distributed revocation and growth/invite grant
effects in the standalone fixture are synthetic recorders.

Full-module Jest native fixture now includes separately mounted actual
Express auth router under ONLY the mocked recovery cohort (source remains
false), actual limiter with isolated in-memory store, native SQL, actual
password hash and token handling, documented alias/email proof, 3/hr
whitespace/case budget, reset passkey/session revocation and replay. Provider,
Redis revocation, growth/grant side effects remain mock boundaries; no
actual external calls or full browser/Redis fleet proof. Hosted exact
protected CI required; do not treat a synthetic send record as provider
delivery or synthetic grant recorder as live authorization.

Activation remains BLOCKED pending exact protected active candidate,
fresh production count-only fully authenticated current-key contact proof
incl retained and optional phone congruence, source/fleet fence and
legacy-credential drain, recovery contract/provider/actual grant acceptance,
authenticated current backup/recovery rehearsal, and separate owner
approval. Delayed external delivery after a committed claim can still
reach an old destination with an invalid credential; transaction-aware
outbox/privacy and provider timing are not proven. No gate flip or plaintext
retirement is proposed by this source patch.

Additional downstream blocker identified during source review: feature invite
auto-grant must explicitly distinguish an invite bound to the current account
from email-only invites and never grant a recycled address's previous account-
bound entitlement. Existing auto-grant SELECT matched email alone. The separate successor corrects this
at both SELECT and claim UPDATE, requiring exact verified email and
(user_id IS NULL OR user_id = current account), sent state and live expiry.
No new grant or revoked state outside the claim transaction. Native PG16
fixture now additionally executes exact actual inviteAutoGrant and grantAccess
function bodies and real migration-derived invite/grant tables, proving
wrong-bound/recycled-email denial, correct bound and genuinely email-only
positive mint, concurrent OTP single grant, actual blocked invite-lock
serialization, grant INSERT failure atomic rollback, and expired invite denial.
The existing complete-migration hosted invite suite additionally receives
an exact recycled-address regression using the actual createInvites and
verifyOTP modules. Investor admission and provider delivery remain distinct
and the mounted scoped fixture still uses synthetic grant boundaries.
Current standalone native fixture is 26/26; protected hosted acceptance
remains pending.

Local full-module Jest invocation timed out before emitting any test results
(60-second isolated dependency startup limit); no persistent fixture remained.
Standalone native and writer projection tests passed; mounted exact protected
CI remains required.

## Future combined source integration

The future additive branch preserves all ten authenticated/staff resend
native assertions on top of the 26 scoped OTP/reset/actual feature-grant
assertions (36/36 combined). Existing shared auth 12/12, user passkey 27/27,
writer projection 6/6 and contact credential binding 2/2 remain exact source
proofs. The post-retirement credential trigger fixture's independently rendered
strict SMS SQL now includes the same current email_verified predicate; a
native unverified-account claim with otherwise exact current generation,
ciphertext, index and verified alias is denied. The independently staged
classification/successor negative bridge remains unchanged and its native
restricted-role lock/rollback proof passed. These are isolated native/source
checks, not hosted mounted, live schema or source activation evidence.

## Narrow successor to 19580bb (source remains OFF)

The future recovery delivery guard is now proposed under the existing
selected recovery reader itself, not an independently misconfigurable
delivery flag. The strict OTP issuance and verification paths additionally
refuse when strict verification-resend is not selected: the exact
users.otp_code issuers from the source inventory are requestOTP and
authenticated/staff verification resend; helper/general registration uses
separate pending_registrations OTP rows and is not activated here. Strict
password reset issuance can be rehearsed separately without the resend
cohort. No aggregate reader, unrelated scope, source activation, schema,
provider, or real configuration change is made.

After exact strict OTP/reset claim, an autocommit SELECT FOR SHARE checks
the same user, generation, credential hash, bound expiry and current DB
clock, encrypted email pair and current eligibility. SMS also checks
current authenticated phone pair, phone_verified, already-verified email
and exact last verified phone_number alias, never a supplied phone or
guessed local number. The claim/recheck waits competing row writers and
never holds the database lock over a network call. A read error or mismatch
suppresses delivery while preserving existing cooldown/fraud budgets.
Selected strict OTP/reset issuance exceptions return the same neutral bodies
as missing/unknown accounts, with nonsecret warnings; malformed reset email
still yields deterministic validation error. Existing source-OFF behavior
and verification attempt semantics remain unchanged.

A subsequent contact mutation after the last statement releases its lock
can precede external acceptance; the generation trigger invalidates
stale OTP/reset credential, but no zero-stale-recipient promise is made.
Explicit owner-approved residual delivery privacy policy or independently
verified revocable provider acceptance is required before activation.
Redis forgot-password limiter still uses normalized email as its key;
do not silently change it to an HMAC (would alter existing distributed
rate budgets). Key privacy/retention and rate budget continuity remain
separate before plaintext retirement.

For rollout, first get the separate verification-resend cohort through
actual mounted acceptance and proof-controlled activation, or activate
both together. Keep old source compatible and no plaintext drop. Fence
all public recovery OTP issuance and verify aliases, authenticated and
staff user resend issuance, and reset issue/redeem across origins,
workers and old processes. Preserve fraud attempts/lock/cooldown. Let
existing valid legacy credentials expire (request OTP normally 10m,
resend 15m, password reset 1h, but use actual maximum DB expiries and
fresh count under the fence, not elapsed time alone). Require zero
outstanding active legacy/unproven OTPs (especially unverified-email
SMS indistinguishable by current schema) and reset bearers before new
issuance resumes. Recheck independently current explicit key/cipher/AAD,
blind index, classification and verified SMS alias census, durable
encrypted restore/failover and exact deployed release, plus actual
mounted synthetic denial/positive proof. No direct clearing of credentials
or live fence, count, data, provider or policy action performed here.

### Alignment with scoped resend candidate c6c1876

This source-only merge preserves the separate reviewed resend literal true
and all exact strict-default/legacy rollback tests. Recovery remains false
and no other selector changes. The mounted recovery fixture mocks only its
own recovery selection; the prerequisite resend selection is the actual
candidate literal. The native mismatched prerequisite and rollback fixtures
both construct an explicit false resend reader, rather than accidentally
using the newly selected default; the normal native fixture asserts the
actual resend selection true. This alignment does not claim the resend
candidate has been deployed or authorize the recovery rollout.

### Proposed recovery literal activation (candidate based on b0c8c73)

This is an isolated future source proposal, not a deploy instruction or
evidence of a production rollout. Only the existing recoveryReads literal
changes false to true. The independently reviewed resend and primary-session
literals remain true; shared/global/passkey remain false. No DDL,
plaintext-drop, provider configuration or actual delivery operation.

Exact public routes: POST /api/auth/otp/request and /request-otp (issue),
/otp/verify and /verify-otp (consume); /forgot-password (issue current
authenticated reset destination and bound bearer). /reset-password remains
the unchanged existing token-based lock/consume path. The prior authenticated
and staff verification-resend scope covers the other users.otp_code
issuers. General and helper registration OTPs remain their distinct
pending_registrations flow. Existing client VerifyEmailPage uses the first
OTP aliases; other shared auth and admin contact projections remain off.

Dedicated recovery mounted checks now select the actual candidate literals,
not a strict activation mock. The previous actual resend/default test uses
the new strict verify consumer, while a separate required rollback suite
mocks only recovery false and proves the preceding resend-true/legacy
consumer still accepts the exact congruent code once. The previous
both-OFF resend rollback remains explicit. Existing real inactive-account
row-lock tests and feature invite/recycled-address grant tests now seed
canonical authenticated copies, preserving all assertions against real
database changes. WS1 and inactive-recovery unit fixtures bind realistic
UUID, ciphertext/index, generation and claim/final-read receipt, not a
legacy-shaped successful mock. Standalone native negative evidence
explicitly proves a still-live legacy SMS code on an unverified-email
account would be indistinguishable from email proof even after this literal
changes. The companion native expiry test proves drained stale code denial.
That is an activation blocker until an independently verified old-issuer
fence and zero-valid-legacy-credential count pass, not authorization.

The operational decision must follow verified live resend release and a
new owner approval for this distinct recovery scope. Complete the exact old
origin/worker and issuance/consume alias fence, wait and count to zero all
legacy/unproven live OTP and reset bearer expiries under that fence; preserve
cooldown, fraud budgets and rows. Confirm exact deployed current
key/cipher/AAD/blind-index/retained congruence, eligible identities,
verified SMS aliases, current backup/restore and rollback. Rerun all exact
protected CI including the required mounted strict and rollback suites,
real grant/revocation/race tests and native synthetic proofs. The
after-final-autocommit-read provider acceptance race remains explicit;
generation-changing contact updates invalidate already-issued credential,
but receipt by an old destination is not categorically prevented. Separate
owner approval of that bounded privacy residual is required (or a verified
revocable delivery mechanism). No raw Redis key-retention or
plaintext-retirement claims. No real operation, data, gate activation,
production access or remote push was performed in preparing this proposal.
