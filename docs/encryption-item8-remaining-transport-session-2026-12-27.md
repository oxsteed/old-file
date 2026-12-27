# Encryption item 8: remaining transport and session source checkpoint

Reviewed staged base `d16c256c883b4b634049557f796f04718294ceb7`.
Code-side regression only; no deployed settings, certificates, session
records, production connection, actual credentials, token issuance or key
retirement. No registry edits or activation. The previous protected transport
and session checkpoints are not superseded.

## Small verified consistency fix

The API origin filtering in `server/index.js`, production validation in
`server/utils/validateEnv.js`, and Postgres/Redis transport builders all use
`(NODE_ENV || 'production') === 'production'`. In contrast, both
`utils/authCookies.js::isCookieSecure` and
`utils/accessCookie.js::isCookieAuthOriginAllowed` previously compared raw
NODE_ENV. A synthetic isolated execution of the original source confirmed:
omitted NODE_ENV + COOKIE_SECURE=false yielded insecure session-cookie
attributes; omitted NODE_ENV allowed an unlisted loopback cookie Origin;
missing origin allowlist accepted a nonempty browser Origin.

Apply the same default-production test to cookie helpers. Session access
and refresh cookie issuance and refresh cookie clearing keep HttpOnly,
SameSite, path, lifetimes and host-only scope unchanged. Secure is mandatory
in default/explicit production, including COOKIE_SECURE=false; explicitly
configured development/test retain existing behavior and can opt into Secure.

For Socket.IO cookie-backed sessions (both `bootstrap/realtime.js` and
`realtime/chatNamespace.js`), production rejects loopback Origin even if a
caller accidentally supplies it in the list; nonempty browser Origin
requires a wired allowlist. The actual API already filters loopback from its
production origins and passes allowedOrigins to both gateways. Existing
missing-Origin compatibility for same-origin polling/native callers remains,
and an explicit bearer auth payload still wins without entering cookie-origin
policy; downstream signature/type/session validation is untouched. Explicit
development/test loopback and legacy no-list fixture behavior remain.
No auth, JWT, CSRF, rate limit, admin, impersonation, or refresh/logout
authority checks were altered.

## TLS status and exact owner gates

- PR #1228 (`5eca57048`) added the explicit private CA and required-TLS
  controls. PR #1474 (`46022e486`) hardened runtime constructors, refusing
  URL transport overrides or contradictory TLS flags, preserving verified
  CA/SNI, preventing false private-host classification, and expanding
  strict posture to configured growth Redis. Do not duplicate the design.
- `db.js`, `migrate.js`, `utils/notifyWakeup.js` and reviewed operational
  scripts use the common Postgres builder. Primary Redis, realtime pub/sub,
  payment queue, and growth queue use the common Redis TLS options. The
  shared optional Redis client rejects invalid TLS config before optional
  initialization fallback. Existing compatibility for intentionally
  unconfigured Redis and private-network bridge persists until strict mode.
- `docker-compose.coolify.yml` retains bridge-preserving defaults for the
  required-TLS flags. Public endpoints use verification by default; private
  bridge exceptions may remain on owner configuration until cutover.
  A configuration gate is not proof of network topology, actual leaf
  identity, negotiated TLS, or plaintext listener retirement.
- Owner must provision private CA/leaf SANs matching actual service names,
  prefer DNS SANs and verified identity, deploy TLS-only listeners on the
  existing Coolify resource boundaries, and configure app CA bundle plus
  verified URLs. Close the private bridge with DATABASE_SSL_REQUIRE_TLS and
  REDIS_SSL_REQUIRE_TLS only after verified service connectivity and health.
  Verify both Postgres and Redis (including optional configured growth
  instance) real negotiated sessions and server-side plaintext refusal with
  separately approved production read-only evidence; do not run this
  source task against live resources. Use the existing
  `scripts/check-tls-posture.cjs --strict` as configuration regression gate,
  not as actual connection proof. Owner holds offline CA/private keys and
  staged rollback/cert rotation; see `postgres-redis-tls-runbook.md`.
  This work deliberately does not set Coolify env values, deploy certs or
  delete compatibility bridges.

## JWT, sessions and phase4 classification

The prior complete signer/consumer inventory in
`encryption-item8-session-code-checkpoint.md` remains accurate at checked
base. A source inventory of runtime jwt.sign/jwt.verify files identifies
`middleware/auth.js`, `utils/accessToken.js`, auth/guest chat/passkey/2FA/
internal-access/super-admin controllers, `services/authService.js`, and
both realtime gateways. Access tokens use explicit type and session marker
or scoped impersonation identity; HS256 allowlisting and the existing
MFA/passkey/internal/refresh markers stay authoritative. Guest chat claims,
login continuation and internal tokens have their own compatibility
contracts. Existing issuance stores SHA-256 session refresh/access token
hashes, not raw tokens; no duplicate hash migration. Shared issuer derives
admin 12h/ordinary 7d/remember-me 30d windows and keeps family expiration
and refresh-cookie bounds. CSRF session selector is a random opaque
binding identifier; exact comparison is its operational purpose, not
cryptographic credential lookup. Review registry justification separately,
rather than blindly encrypt it.

There is still a single JWT signing secret without a versioned kid overlap
design. Retirement needs dedicated versioned JWT signing keys, known-kid
selection only, per-class signer/verifier compatibility, explicit audiences,
bounded legacy no-kid overlap based on the real longest unexpired token
lifetime, and complete refresh/logout/CSRF/impersonation/realtime/native/
guest testing. Key-material changes are separately owner authorized. Before
rotation, audit the independent OTP, step-up/invite and other documented
JWT_SECRET fallback dependencies already identified by the previous
checkpoint. Do not migrate independent HMAC/pepper material or alter
historical verification semantics as a side effect. No key rotation,
credential or session mutation was undertaken.

The registry still has **46 phase4-hashing debt entries** at reviewed base
(derive using classification reasons starting with phase4-hashing).
This is a registry count, not an auth-token vulnerability count. Several
entries are source-off staged, while others carry raw data needed for
different semantics:

| Family | Code-side status and gate |
| --- | --- |
| Session IP/user-agent/device context | `sessionDeviceContextEncryption.js` and its exact session/owner proof already staged; activation object remains dualWrite:false, strictDisplay:false, strictAml:false, ownerMaintenance:false. Do not turn it on from this change. Existing strict display and separate correlation reader proof documented in `encryption-phase4-session-device-context.md`; owner census, key proof and scope, blank/null handling, retention remain gated. |
| Login history, terms/consent and audit evidence | Existing last-login IP, login-agreement IP, legal/customer policy/terms IP stages cover their named fields only. User-agent data (including login history, audit, consent) needs explicit purpose/evidence retention, exact current presentation and authorized read inventory; don't claim entire row encrypted by an IP stage. |
| Access gate attempts/lockouts and recovery IP | `accessGateRateLimitService`, `logisticsInternalAccessController` and migration 278 use exact IP/name window lookup, lockout uniqueness and recovery scope. Preserve authoritative rate/lockout and expiry correctness across a future versioned HMAC/index/evidence path; cannot simply encrypt/hide a lookup column. No change here. |
| Webhook pinned address | `business_webhooks.pinned_ip` is operational network pinning state (migration 622, integrations/ops controller, retry worker); hashing would remove actual address needed for pinned connection behavior. Separate classification/protection review, not a request to change pinning behavior. |
| Affiliate, site visits, review/access audit and similar UA/IP analytics | Scope, retention, dedupe and presentation must be inventoried per family, with separate historical evidence or operational purpose. No bulk HMAC sweep without complete read/write/query proof. |
| Other specialized compliance/consent counters and records | Remain registered debt and independent stages; no investigation or change to specialized financial logic in this task. |

The staged session context report is stronger than the earlier
source-only review because a specific proof and strict reader design now
exist. It still cannot demonstrate any live data has become encrypted.
Owner execution, data retention and final source removal remain distinct
stages.

## Verification

Synthetic baseline executed pre-change helper source with temporary VM
environment only. Focused Jest run: `authCookies`, `accessCookie`,
`sessionPersistence`, `csrfSessionScope`,
`securityReview20261221`, `transportConfigHardening`: **75/75 passed**.
Tests cover omitted/empty/production environment, false override, explicit
development/test compatibility, explicit production loopback filtering,
wired/unwired cookie Origin allowlists, missing Origin, explicit bearer, and
the prior real constructor test's synthetic options (no connections).
No app was started or deployed, and no live secrets/settings or actual
account authentication were used.
