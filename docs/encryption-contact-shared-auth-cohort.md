# Users contact read candidate — shared request identity

Source-only successor to `f8b95be0603183fbd21cccf109c7a2064ffe3f57`.
The separate `sharedAuthReads` literal is **false**. The aggregate and
recovery flags remain false; the approved primary-session cohort is
unchanged. No environment, token, request, account or test fixture can
enable the source flag.

## Exact bounded read paths

The two explicit users-contact projections in `middleware/auth.js` now
use the separately selected reader (also strict when the future aggregate
gate is separately approved). `middleware/authenticate.js` re-exports
the required path and has no independent contact SQL.

- Required `authenticate`: select encrypted email/phone and both blind
  indexes by the already verified access-token subject, after unchanged
  token-type, practice-world and revocation checks. User role and contact
  come from the current DB row, not token claims. Strict-only hydration
  requires exactly one joined result and the exact signed subject ID,
  binds AEAD to that ID, and strips contact storage metadata before
  attaching identity. Missing, corrupt, mixed-owner or ambiguous rows
  deny. Preexisting request identity is cleared at strict re-authentication
  entry; contact failure also clears identity. The existing onboarding,
  suspension, restriction, Didit, membership, business, Stripe status and
  role logic remains unchanged.
- `resolveOptionalIdentity`: email-only encrypted projection and
  authentication by exact subject, no phone read or storage metadata
  leakage. The same strict helper handles the unique identity result;
  practice, revoked, inactive/deleted, suspended and restricted decisions
  are unchanged. `optionalAuth` continues as guest on invalid identity;
  `authenticateIfPresent` refuses a presented valid-signature session
  that cannot be authenticated (does not turn it into a money-moving
  guest action). `parseAuthIdentity` keeps its signature-verified
  CSRF-only identity/sid separate from actual authenticated req.user.
- Legacy mode keeps the same SQL projection, values, hydration and
  existing response semantics; strict recovery and primary-session
  sources are independent.

## Evidence

Native disposable PG16 executes exact middleware function bodies,
actual strict contact reader, canonical contact writer and leg-1 migration,
with deliberate poisoned plaintext, wrong-row ciphertext, malformed/missing
pairs, duplicate joined owners, stale signed email/role, and optional phone
NULL. The fixture uses real synthetic HS256 signature validation with
built-in crypto and the actual source token-type allowlist; the native
fixture does not claim to test the production jsonwebtoken package.
Revocation, membership expiry and other external side effects are
synthetic fixture boundaries. Mounted Express/Jest tests separately
exercise the actual complete middleware module and real jsonwebtoken
signatures in protected hosted CI.

Both strict paths verify exact row/subject binding, no plaintext fallback,
metadata omission, guest vs presented-session rejection, no stale
identity on corrupt contact, and preserved CSRF-only identity, practice
world scope, existing role/Didit restrictions and ended impersonation
denial. The normal legacy path remains source-selected, not switched
by these tests.

## Activation blockers

- Verify exact production contact ciphertext/index congruence and null
  phone pairs for all account rows before enabling the shared gate.
  This shared middleware touches ordinary protected requests and global
  guest-capable identity parsing, so strict-read availability must be
  assessed across all active account types, practice and admin sessions.
- Check current actual PK/unique joins for users, a single primary
  business, helper profile and connect account. Historical migrations
  specify these uniqueness constraints; the native duplicate fixture
  shows fail-closed behavior if actual catalog/data drift violates them.
- Existing independent authorization gap: `verifyImpersonationSession`
  checks ended_at when an audit row exists and denies DB failures, but
  currently returns valid when no audit row exists. The shared contact
  migration does not repair that preexisting condition. Independently
  validate and correct missing audit binding, target/admin identity,
  role and termination semantics before authorizing this broad shared
  cohort. Do not use contact encryption as a substitute for this control.
- Full protected regression/browser tests, synthetic real JWT integration,
  actual production readiness/rollback proof and independently reviewed
  activation are required. Existing user/admin passkey, registration,
  profile and email-change readers, admin/search/report/worker/script
  consumers remain separate. No aggregate strict-read claim, plaintext
  removal, production activation, provider operation or new key.
