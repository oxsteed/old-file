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
