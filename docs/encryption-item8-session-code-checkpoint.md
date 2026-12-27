# Item 8 session and JWT hardening checkpoint

Protected base: `8d0c1eeb0193d19983c046813a52df23b7cb31a5`.
Companion: [transport checkpoint](encryption-item8-transport-code-checkpoint.md).

## Reviewed reauthentication consistency fix

The shared `requireSensitiveReauth` gate now treats enrolled MFA as
authoritative and refuses unavailable or invalid empty key material with
the existing generic verification-failure response. No credential
verification or downstream action proceeds for missing stored material.
The existing password-only and TOTP-only behavior for their respective
valid enrollment states, valid password plus MFA, credential stripping,
impersonation refusal, shared TOTP replay counter, issuer time window,
route policy and session lifecycle remain unchanged.

Current mount inventory: account deletion (privacy), credit cashback PIN,
Verify face-template replacement, printed-card and assisted-session
settlement, recovery PIN, and trusted-person/station recovery decisions.
The separate mandatory payout TOTP gate is unchanged. The existing
counter-window behavior has a documented residual; this checkpoint does
not change replay counter matching, authentication challenges, fallback
credential methods, account data, key material, or active sessions.

Regression: synthetic Express reauth, existing route contracts, token
type/security, admin authentication, credit TOTP step-up and session CSRF
tests. Five regression expectations failed before the narrowly scoped
change and now pass. The eight focused suites executed 93/93 tests.
No production/test account sign-in, revocation, email, payment, provider
call or production configuration was performed.

## JWT inventory (read-only, no key rotation)

Runtime signer inventory (all share `JWT_SECRET`, no explicit JWT key ID
selection/rotation; default HMAC signers currently use jsonwebtoken's
HS256 default; access/refresh/internal/impersonation/passkey signers pin it
explicitly):

| Signer | Token/marker |
|---|---|
| `middleware/auth.js::generateTokens` | access (`typ=access`, sid, jti), refresh (`type=refresh`, jti) |
| `controllers/authController.js` | password-login MFA continuation (`isMfaToken`) |
| `controllers/userPasskeyController.js` | passkey login challenge (`isPasskeyToken`, `typ=passkey_login`, `aud=oxsteed:passkey-login`); post-passkey MFA continuation |
| `controllers/logisticsInternalAccessController.js` | internal-access (`isInternalAccessToken`), internal MFA continuation |
| `controllers/superAdminController.js` | impersonation access (access typ, impersonation marker, actor, jti) |
| `controllers/chatController.js` | guest profile inquiry, including replay issuance; guest claims; separately inventory outstanding consumers before retirement |

Verifier inventory: HS256 explicit allowlist on existing runtime
`jwt.verify` calls. `utils/accessToken.js` enforces access typ, sid or
impersonation identity/jti; rejects MFA/refresh/passkey/internal markers
and audience. `middleware/auth.js` (authenticate, optional/guest-capable
auth, request identity/CSRF helpers) retains access type and revocation
behavior; `bootstrap/realtime.js` and `realtime/chatNamespace.js` enforce
access type and revocation/identity scope. `services/authService.js`
provides signature checking for `middleware/adminAuth.js` where the access
type and admin role, session and MFA policies are applied. MFA continuation
verification occurs in `controllers/authController.js`,
`controllers/twoFactorController.js`, and
`controllers/passkeyController.js`; passkey login challenge type plus
audience is checked in `controllers/userPasskeyController.js`.
Internal-access token verification occurs in
`controllers/logisticsInternalAccessController.js`.
`authController.logout` has its own bearer verification path and
refresh-hash lookup; review caller/token authority and cross-credential
semantics in a separately tested change rather than conflate with
signing-key rotation. `middleware/rejectImpersonated.js` and
`middleware/rateLimiter.js` use decode only for denial/selection, not
signature authentication; `middleware/csrf.js` uses verified access
identity. Isolated smoke scripts mint synthetic tokens and must remain
test-only. Mobile push APNS ES256 kid is its distinct provider key and
not part of the HMAC JWT keyring.

A future rotation design requires a dedicated versioned JWT signing
keyring, explicit allowlisted token classes/audience with no unknown-kid
fallback, bounded compatibility with existing unlabelled/prior-key
tokens, and coordinated expiry/refresh/logout/impersonation/CSRF/realtime
verification. No production key generation, retirement or activation is
included.

## Cross-purpose key dependencies (read-only)

- `authController.js` and `helperRegistrationController.js`: OTP_HMAC_SECRET,
  compatibility fallback to JWT_SECRET.
- `stepupChallengeService.js`, `oxsteedCreditCardSecurity.js`:
  OXSTEED_CREDIT_STEPUP_PEPPER, JWT_SECRET fallback.
- `creditStationsService.js`: station HMAC fallback chain includes
  SIGNED_URL_SECRET and JWT_SECRET.
- `lender/inviteService.js`, `investorInvitationService.js`,
  `access/featureAccessService.js`: invitation purpose secrets with
  OTP/JWT compatibility dependencies.
- `guestChatController.js`: separate opaque guest-token signing/hashing
  dependency on ENCRYPTION_KEY/JWT_SECRET.
- `foodWalletService.js`: dedicated FOOD_WALLET_LEDGER_HMAC_SECRET required
  under explicit production NODE_ENV; development-compatible JWT fallback.
  No ledger key change or historical hash rewrite is included.

Before JWT key retirement prove each independent verifier needs no old
fallback, preserve unexpired OTP/invite/step-up compatibility by bounded
purpose-specific migration, and verify historical ledger invariants. Do
not change any of these secrets as a side effect of JWT rotation.

## Session metadata and remaining phase4 debt (read-only)

Registry at protected base: 46 phase4-hashing entries, including
sessions.user_agent, user_login_history.user_agent, login_agreements.user_agent
and users.last_login_ip. sessions.ip_address is classified phase2-address;
device_info and csrf_sid remain separately classified. Session refresh and
access token hashes already SHA-256; no duplicate migration is needed.
`sessionContext.recordSessionContext` records raw IP and bounded user
agent on authController login, MFA and refresh; `sessionIssuance` stores
hashed credentials. Admin self-service sessions show authorized device and
network metadata; AML rules correlate recent 30-day sessions with an
existing raw IP/agent (or device_info) fingerprint. Preserve exact
session/owner scope and AML review behavior. A separate privacy design
requires dedicated versioned HMAC correlation with bounded overlap
matching retention, appropriate owner-visible device details, additive
write/backfill/read migration and verified coverage. Do not blindly
encrypt the random CSRF selector, which exists for exact session binding
and is not a credential. Login history/consent and other raw metadata
paths need their own inventory and rollout. Registry debt classifications
and all actual key/session state remain unchanged.
