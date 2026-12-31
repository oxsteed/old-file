# Transport trust and session signing-key rotation: staged preflight

Verified source boundary: `84c7c40f194578e0a0cd4d157d4ddfce81e2b5c5`.
This is a source-only repair and future rollout plan. No production
configuration, credential, certificate, user session, database or Redis
connection was accessed or changed.

## Transport trust repair

The SSL option builders used the truthiness of the CA file contents to decide
whether configured trust material existed. A readable zero-length file caused
PostgreSQL to fall through to implicit system roots (or the existing private
host plaintext bridge without an explicit TLS mode), and Redis rediss to
implicit system roots. A whitespace-only file was nonempty but invalid.
An explicitly selected nonblank CA path must fail closed for both cases.
The correction retains valid source material byte-for-byte and retains unset
or blank optional configuration semantics. A deliberate explicit plaintext
bridge in the connection builder is not changed. The posture inspection
validates a configured file and will reject an empty file.

The prior strict TLS 1.2 floor, hostname/IP identity verification, URL
transport-override restrictions and named bridge policy remain unchanged.
The native-filesystem regression exercises both PostgreSQL CA path aliases,
Redis CA path, private and public TLS paths, explicit TLS and strict modes,
valid roots, and unchanged legacy bridge options. Before the repair, the two
empty-file regressions failed; after repair, all five focused cases pass.

Before actual TLS activation, use the existing
`postgres-redis-tls-runbook.md`: provision and validate a service-specific
leaf and explicit nonempty CA bundle; verify the authoritative hostname and
transport configuration on the actual runtime; test both dependencies and
configured Growth Redis independently. Do not set the required-TLS gate or
disable existing bridge listeners until an isolated TLS connection, actual
app readiness, and independently verified encrypted recovery pass. Roll back
only the approved bridge configuration, not certificate validation. The
repair itself does not activate TLS.

## Session signing-key rotation is not a one-variable change

The reviewed code signs and verifies multiple JWT purposes using one
`JWT_SECRET`, generally captured at module initialization. There is no
versioned signing key selector or verifier overlap window. Source-only
observations (these are defaults, not live configuration):

| Purpose | Reviewed source | Default or explicit token maximum |
|---|---|---|
| Access and refresh | `middleware/auth.js`, `utils/accessToken.js`, `services/authService.js`, `middleware/adminAuth.js`, `authController.js` | access 15m; customer refresh 7d; admin refresh 12h; configurable |
| MFA | `controllers/authController.js`, `twoFactorController.js`, `logisticsInternalAccessController.js`, `userPasskeyController.js` | 15m |
| Guest chat | `controllers/chatController.js`, `realtime/chatNamespace.js` | 30d |
| Logistics internal access | `controllers/logisticsInternalAccessController.js` | 15m |
| Passkey login challenge | `controllers/userPasskeyController.js`, `passkeyController.js` | 5m, distinct audience |
| Impersonation | `controllers/superAdminController.js`, `middleware/auth.js`, admin authorization | 30m |
| Realtime and practice | `bootstrap/realtime.js`, `realtime/chatNamespace.js`, `practice/worldContext.js` | purpose-specific above |

A naive change invalidates existing tokens in some processes while other
processes may still sign or accept the old version. Simply adding previous-key
fallback to one verifier is not safe: that would leave an inconsistent
authority boundary across HTTP, admin, socket and practice sessions.

There are also non-JWT consumers with legacy fallbacks to `JWT_SECRET`:
OTP hashing, feature/lender/investor invitations, station/staff signing,
credit step-up pepper, selected guest token derivation, IP pseudonymization
and development-only food-wallet ledger fallback. These are not JWTs;
blindly changing the shared secret could invalidate pending OTP/invite
material, existing proof links or historical verification. Exact actual
configured dedicated keys and historical obligations must be established
privately before any rotation. Never print, copy, infer, or reuse live keys
during those checks.

## Proposed source-only sequence (not implemented or activated)

1. Inventory every token mint/verify and every non-JWT fallback. Establish
   dedicated purpose keys, retained historical verification policy, and
   actual exp/iat and refresh family limits. Decide intentionally which
   sessions/invitations must survive rotation; compromised keys are revoked
   immediately, not given a compatibility window.
2. Add one strict local key-ID registry and per-purpose verifier. Only
   explicitly recognized local IDs and HS256; no remote key URL, caller
   supplied key, unknown-ID fallback or arbitrary algorithm. A no-ID legacy
   token may use only one explicitly designated legacy key for a bounded
   independently approved grace period. Do not loosen existing purpose,
   audience, world, session/revocation, admin MFA or DB eligibility checks.
3. Stage all readers before any new signer. Prove existing old tokens,
   newly versioned tokens, malformed/duplicate/unknown ID, wrong-purpose,
   expiry, revoked/stale session, wrong tenant/world, admin/impersonation and
   socket reconnect boundaries in disposable fixtures. Prove old writer /
   new verifier compatibility and reader coverage, including one negative
   test per concrete mint/verify site.
4. After all actual runtime roles can verify the new key, separately approve
   switching the sole signing version. Stop old writers and keep a bounded
   old verify-only key only if it is not compromised. Preserve hashed
   refresh-token rotation and session revocation semantics; do not regenerate
   or extend old credentials. Session renewal uses only the active key.
5. Retire the legacy verifier after the longest actual valid old-token and
   non-JWT obligation is independently reconciled, with explicit expiry /
   logout policy. Verify unknown/retired IDs fail closed; ensure no old
   signer remains. Rollback cannot reopen a revoked compromised key.

Production signing-key configuration, deployment, real authentication
changes and legacy-key retirement require separate owner approval. The
current repair changes only CA-file validation; there is no partial JWT
overlap implementation.
