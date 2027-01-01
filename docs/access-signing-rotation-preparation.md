# Access signing rotation preparation (source-only, hard off)

This increment is unmounted: no runtime caller, Compose setting, schema
migration, actual key material or production activation. The two named
OXSTEED_ACCESS_SIGNING_KEYRING_{VERIFY,SIGN}_ENABLED switches are reported
only by source preparation; even setting both cannot open the actual adapter
while the immutable source gate is false. A test-only factory uses generated
synthetic key material with the repository's actual jsonwebtoken library.

## Current source inventory at d127eb410d777b72ad2925a43e6719427fca8164

Session issuance is centralized in middleware/auth.js::generateTokens,
which signs ordinary access tokens (typ access, sid, jti) and refresh tokens
(type refresh, jti) with JWT_SECRET/HS256. The separate impersonation signer
in controllers/superAdminController.js issues typ access with impersonation
identity, jti and 30-minute expiry. Current signature verification and
authorization must remain separate:

- utils/accessToken.js verifies signature + HS256 and checks access type;
  middleware/auth.js also has direct verify, bearer/cookie precedence,
  optional/strict optional identity, database session status, revocation,
  impersonation and practice/standard domain guards.
- services/authService.js and middleware/adminAuth.js gate admin
  signatures/type and current privilege/2FA/session checks; CSRF,
  rate limiter, impersonation rejection, clinic launch gates and other
  callers using accessToken helpers must use the same verified identity.
- bootstrap/realtime.js and realtime/chatNamespace.js directly verify
  access signatures, then admission/revocation and current membership;
  established sockets need separate expiry/reconnect/revocation proof.
- practice/worldContext.js has a direct JWT verification and world scope;
  practice authority must remain isolated and never accept production
  generations. Runtime startup (index.js) passes the old secret to realtime.
- Separate same-root token families: authController/twoFactorController
  MFA, logisticsInternalAccessController internal/MFA, passkeyController and
  userPasskeyController challenge/MFA with their own type/audience checks,
  chatController legacy guest inquiries (30-day token). This access-only
  candidate does not migrate those signers or verifiers.
- controllers/authController.js::refreshToken treats the presented token
  as an opaque bearer: exact SHA-256 hash lookup in sessions, then row
  active/revoked/expiry/absolute deadline/replay checks. sessionIssuance.js
  stores both token hashes, stable CSRF sid and original family expiry.
  Preserve old token bytes and every current row/replay/revocation guard;
  new access issuance does not by itself require refreshing or deleting
  those hashes. Synthetic test is illustrative, not real DB session proof.

Do not change JWT_SECRET itself. It is also a fallback/root for OTP HMAC
(security/bearerTokens.js, helperRegistrationController.js), invite/code
HMACs (routes/auditRequests.js, featureAccessService, investor and
lender invitation services), guest-chat HMAC, recovery/discover IP
fingerprints, credit station proof, food wallet ledger HMAC, restaurant
staff identity, step-up challenge/card security and readiness. Some
fallbacks may already have dedicated roots; this source inventory does not
prove the live configuration or persisted row counts. Preserve exact old
secret bytes for every non-JWT and not-yet-migrated JWT consumer; inventory
actual dedicated roots and independently reconcile derived persisted tokens,
indexes, ledgers and proofs before any eventual old-root retirement.

## Staged typed access-only contract

- **Compatibility:** same original JWT_SECRET bytes continue signing
  existing HS256 tokens with no kid; verified access consumers in a later
  explicitly approved rollout can accept either a no-kid legacy token
  under the original key or an explicit, known next-generation kid under
  a separate random signing key. Unknown, null, duplicate or malformed
  kid, alternate algorithm, unsupported header semantics and missing
  expiry refuse. No key guessing or fallback from a named kid to legacy.
- **Active:** new access tokens have the exact next kid and key; the same
  legacy token remains verifiable during its bounded existing expiry
  window. Existing access-type/impersonation predicates stay intact; this
  helper provides no session authorization, role grant, world binding,
  revocation exemption or DB identity. Existing issuer must continue to
  own all claims and lifetime. Candidate requires explicit finite seconds,
  with ceiling 15 minutes ordinary / 30 minutes impersonation, matching revocation markers; actual configured existing TTL and
  legacy token envelope/expiry census must be independently verified
  before selecting any real maximum.
- **Rollback compatibility:** only from active, retains the exact new kid
  and key for already-issued tokens. Returns to legacy signing only under
  explicitly scoped safe rollback (not appropriate when legacy key is
  compromised). No original-only rollback after new-key issuance.
- **Legacy retirement:** rejects no-kid access tokens only after every
  accepted legacy lifetime, session/revocation obligation and socket
  reconnect has passed. Does not delete JWT_SECRET or change other
  JWT/HMAC derivations. Monotonic phase transition rejects changed key
  bytes/IDs and skipped phases; retired legacy cannot reopen.

Before any private operator or runtime activation, complete typed
compatibility wiring of all access signers/verifiers (not only the common
HTTP helper), actual session database/CSRF/revocation/impersonation/practice
and realtime coverage, exact existing TTL/legacy token issuance evidence,
separate signing-key custody and encrypted backup/recovery rehearsal,
one-source immutability and physical release gates. First deploy verify-only
compatibility to all readers, independently demonstrate old/new read
continuity, then choose signed issuance. No mixed old-only readers may
serve a new signer. Keep old verification until exact controlled retirement;
nothing here authorizes any actual change.

## Source-gated standard runtime seam (not activated)

The standard access-only issuance/verification boundary is now connected
to the previously isolated algorithm. All THREE source switches remain
literal false: verifier admission, new-key issuance, and legacy retirement.
While OFF, wrapper calls use the exact legacy jsonwebtoken signing/verify
options; no keyring is read and no new key is installed. Existing startup,
auth, refresh, provider, CSRF, rate-limit, and session behavior remains
unchanged. Startup validation calls the adapter; once a future reviewed
source gate is enabled it refuses inconsistent config before public
readiness, and captures immutable phase/key config for that process.

- First review/activate the verifier source only, with explicit
  `OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED=true`,
  `OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED=false` and compact canonical
  `OXSTEED_ACCESS_SIGNING_KEYRING_JSON` containing exactly
  version=1, phase='compatibility', nextKeyId, nextKeyBase64. Generate the
  new independent private random key only under separate owner approval and
  custody; this source adds no Compose value or secret. Every standard
  verifier must accept both exact legacy no-kid and exact new kid first.
- Next separately approve the issuance source switch and phase='active',
  SIGN=true. Same new key bytes and ID, keep old JWT_SECRET intact for
  legacy tokens and all existing non-access functions. No unknown-kid or
  algorithm fallback. Rollback after new issuance must retain both verifier
  keys, never original old-only executable/config. Changing phase/key
  material in a running process refuses rather than silently replacing it.
- Third separately approve retirement source and phase='legacy-retired'
  only after every legacy issuer is retired, and exact longest actual
  access expiry plus clock skew after last legacy mint (default ordinary
  15m, impersonation 30m; configured values may differ), or explicit
  session drain/revocation. Close/reconnect existing authenticated sockets
  and recheck session revocation/identity policy; JWT expiry does not
  automatically end every admitted socket. Reject all remaining legacy
  no-kid access tokens. Do not remove JWT_SECRET or rotate its independent
  refresh/MFA/guest/passkey/internal/OTP/CSRF/HMAC uses. This first rotation
  covers legacy→one new generation, not an arbitrary future chain.

The actual standard handlers now route ordinary login and refresh
`generateTokens` access issuance, impersonation issuance, direct HTTP
required/preliminary optional signature checks, admin auth service,
support/chat socket auth, and existing typed accessToken consumers
(CSRF/rate limit/logout/etc.) through one adapter. Non-access refresh token
issuance and existing session byte-hash and SID remain unmodified.
Practice's mixed refresh/access world-context verifier is deliberately
legacy and isolated; standard keyring config is refused in practice mode.
No practice tokens share the proposed standard key.

Fixture proof executes actual source modules with isolated synthetic env,
literal source gate variants compiled only in-memory, real
jsonwebtoken9.0.3, no DB/provider. It proves real generateTokens
legacy→compatibility→active→retirement, unchanged refresh signing/SID,
admin signature verification, old/new cross-validation, exact
impersonation signer, expired HTTP 401 response, unknown kid pre-DB
refusal, invalid/mixed phase and practice refusal, and mutable config
denial. No actual phase is deployed. Full mounted HTTP/socket and
native session DB continuity, explicit all-process rollout and
owner-approved key/rollback recovery package remain separate operational
prerequisites. Configured access expiry under the new mode must be
positive seconds (number) or positive integer with explicit s/m/h/d
unit, at most 15 minutes for ordinary access; impersonation uses its separate
30-minute revocation ceiling. Do not silently reinterpret arbitrary legacy
jsonwebtoken duration strings.

## Exact merged-tree follow-up (525cf57)

The newer default already carried the inert synthetic algorithm but not the
runtime seam. This rebased source-only cohort preserves newer contact,
role and message changes. It also closes a future activation defect in
authenticateIfPresent: the legacy signature-only guest exception could
downgrade a correctly signed non-access token or retired generation when
strict access verification rejects it. With the keyring enabled, invalid
presented sessions on money-moving guest-capable routes return 401
session_invalid; genuinely tokenless guests still continue. Hard-OFF and
isolated legacy practice behavior remain unchanged. Runtime config drift
cannot authorize guest fallback. Future activation must confirm the client
can sign in or clear stale session state.

The source-level HS256 guard now follows the delegated chat verifier into
both legacy and rotated verification rather than requiring a brittle direct
jwt.verify call. Protected native CI explicitly executes source-gate fixture
tests with the locked JWT library. No actual signing key or session changed.

## Native session continuity and revocation lifetime follow-up

The previous source fixture permitted a 30-day access token. That is unsafe:
the actual per-token blacklist lasts only 15 minutes and the impersonation
JTI marker 30 minutes. This successor shares constants with those existing
revocation methods (identical current TTLs). Source-gated compatibility and
active readers reject even correctly signed tokens with future iat, invalid
lifetime, ordinary lifetime over 900 seconds or impersonation over 1800.
The source-gated issuer and startup validate the same bound; runtime config
fingerprint includes JWT_EXPIRES_IN. Source-OFF behavior stays unchanged.
Activation refuses incompatible prior ordinary durations: prove actual
configured old TTL and drain any longer-lived tokens, never simply shorten
the verifier window without evidence.

Native socket-only PG16 fixture executes exact authored refresh/logout
functions and SQL, with actual auth, cookie/session issuance, CSRF,
revocation, transaction and admin-policy modules; provider/context and
contact-decryption presentation seams are synthetic and explicitly bounded.
A shared deterministic synthetic Redis command store supplies only get/set/
delete/scan and records existing TTL values; this is not a live Redis or
mounted HTTP test. It proves old refresh hash to new kid, unchanged legacy
refresh signing, stable SID/deadline/CSRF, old/new reader overlap and
retirement, concurrent refresh single child, replay family isolation,
admin idle/allowlist denial before consuming a token, strict current
actor/target impersonation ceremony and ended denial, revocation outage
transaction rollback and successful logout across both access generations.
No actual credentials, data, providers, live database or network.

## Hard-OFF configuration admission follow-up

The common startup/issuer/verifier adapter now refuses a requested or
malformed access-keyring configuration while the verifier source gate is
OFF. Legacy mode accepts only absent, empty or exact `false` values for
both flags and an absent or empty keyring. A nonempty keyring is not a
permitted dormant configuration, even if both flags are false. No keyring
JSON is parsed, key material derived or JWT secret compared on this OFF
path. The existing explicit standard compatibility/active/retired gate
contract is unchanged. Practice is likewise restricted to unrequested
configuration; its legitimate legacy behavior stays unchanged. Do not
configure a signing generation before the separately reviewed reader-first
release and its matching private configuration are ready together.

Synthetic tests exercise exact OFF/default admission, malformed or partial
requests, startup/signature/issuance refusal, runtime config drift and
blocked invalid-token guest fallback, then retain the existing old/new
reader overlap and native session continuity tests. No activation, deployed
configuration, key generation or production inspection follows.
