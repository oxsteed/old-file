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
  with synthetic ceiling 30 days; actual configured existing TTL and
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
