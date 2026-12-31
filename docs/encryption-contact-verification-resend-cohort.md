# Contact reads: authenticated and staff email-verification resend
Source-only, disabled independently: `verificationResendReads: false`. The approved primary-session cohort remains separate; recovery, shared auth and aggregate remain off. No schema, provider, authorization or rollout changes.

Covered: authenticated `resendVerification` and staff Customer 360 helper `issueEmailVerificationCode`. The latter still relies on its existing staff-route authorization; it does not grant new permissions. Strict mode projects only authenticated email, binds AAD to exact requested UUID, requires active/nondeleted and verifies the exact current pair before claim. Staff previously claimed before authenticating the contact; strict candidate now reads and verifies first. Both claims use the observed contact credential generation plus exact ciphertext/blind-index match and current eligibility/lock/cooldown. No plaintext or alternate recipient fallback. One concurrent claim, no duplicate sends. No credential metadata is returned.

Native fixture executes exact current controller bodies and actual contact cryptography, PostgreSQL 16 leg1 and credential-generation migrations, disposable socket-only database, purely synthetic delivery recorders. Covers poisoned retained plaintext, corrupt/misbound/missing or ineligible contact, lock/cooldown, exact pair and generation, parallel customer/staff claim, lock-observed email/cipher/deactivation races; literal-off historical SQL and delivery path remain checked. In-flight external delivery after a committed claim cannot be atomically revoked; current generation trigger invalidates the old credentials if contact changes afterward, but transactional delivery privacy/outbox proof remains separately required.

Activation requires independent production census/current key and ciphertext-index congruence proof, approved owner decision, exact protected CI, recovery gate and deployment alignment; no plaintext retirement. User/admin passkey login and registration remain separately gated. Current passkey options/verification have no contact generation binding across challenge issue and consumption; session issuance and credential mutation after asynchronous WebAuthn verification require a scoped race-safe review before strict passkey activation. Existing staff helper inactive-account handling under literal OFF is unchanged, not improved by this staged strict path.

## Narrow follow-up based on f37bfd25 (source remains OFF)

This correction is intentionally independent of the broader contact retirement
work. The authenticated route keeps its existing auth and limiter; selected
strict mode denies impersonation. The staff verification-help route keeps
requireAdmin, rejectImpersonated, global manage_users and strict limiter.
Only this particular workspace target uses the existing fail-closed internal
classification instead of reading legacy email; current actor role, active
status, deletion, TOTP, existing direct/delegated global grant, and target
active/nondeleted/noninternal/role tier are freshly checked before the
playbook, at its precheck, and before strict issue and delivery. The actual
staff precheck now hydrates the exact target email ciphertext/index, without
legacy email presence; decrypted internal addresses also deny. Other
Customer360 playbooks, legacy OFF behavior and global reader remain unchanged.

The selected customer and staff claims bind generation and current pair as
before. A fresh autocommit SELECT FOR SHARE waits for a competing contact
writer and rechecks exact account, generation, claimed code HMAC, exact
millisecond expiry, DB expiry, pair, account eligibility, verification and
lock state. The selected staff claim uses the exact same bound expiry
instant for both SQL statements. No lock is held across provider delivery.
Failure/mismatch suppresses delivery (and preserves cooldown/fraud budget);
the selected paths require an explicit provider success acknowledgement
rather than claiming provider failure is a successful send. No recipient,
credential, or provider error detail is exposed in strict HTTP responses.

These are separate current actor/grant/target and recipient statement
snapshots, not an atomic cross-account/provider authorization protocol.
A role, grant, eligibility or contact mutation after the final relevant read
can race external acceptance; no guarantee of zero stale receipt is made.
A generation-changing contact mutation invalidates the old credential. An
operator must review and accept this bounded privacy behavior or introduce
an independently reviewed revocable delivery/cancellation protocol before
activation. No lock across actual provider delivery and no blind retry.

Native standalone fixture exercises exact customer and staff controller
bodies, exact workspace target, exact playbook precheck, existing grant query
(predicate including revoked/expired/region/delegated issuer), actual migrated
classification/generation and PostgreSQL rows, with synthetic provider only.
Full mounted route/browser/provider production behavior is separate; local
mounted dependency startup was previously blocked by iCloud dataless
dependencies and was not retried for this narrow change. Fresh protected CI
and actual mounted strict customer/staff acceptance, fresh current-key
cipher/index/classification census, production backup and owner-approved
rollout remain required. All activation literals stay unchanged; no plaintext
retirement, contact schema migration, actual provider call, or production
write is part of this candidate.

### Mounted proof candidate

Two required hosted server-check suites now mount the actual auth and
admin routers, with real signed test credentials, actual auth/strict
limiting and staff permission guards, fully migrated CI-owned PostgreSQL,
real Customer360 playbook steps and audit rows. They separately select
strict-only or the unchanged literal-OFF reader. Synthetic provider
acknowledgements only, no email/SMS transport. The strict fixture covers
canonical encrypted recipient, poisoned retained plaintext, grant denial
and positive current grant, admin-tier/impersonation/internal guards,
committed contact or staff actor mutation after claim, provider failure and
actual auth limiter exhaustion before controller. The legacy fixture
verifies its existing customer/staff recipient and false-provider wire
behavior. Newly seeded UUIDs only; no global destructive cleanup or real
operation. Each suite refuses any destination except the exact pre-existing
CI disposable statement database, and the aggregate statement result gate
requires both suites to execute with no skipped or failed tests. This is
source-only test preparation; actual mounted results remain pending
protected hosted CI. No local full test/build was performed.
