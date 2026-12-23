# Session persistence: reload must not log you out (2026-12-22)

Quality/long-term prioritized. Base `origin/backup` `916a537c1` (merged
from `b8e1dc25c` after coordinator sync). Branch
`feat/session-persistence-2026-12-22`. No deploy, no live account changes.

Live bug: reload logs Emile out. The class, traced end to end:

1. Refresh/access JWTs had no `jti`, so two tokens minted in the same
   second were byte-identical. A rapid rotation reissued the consumed
   refresh token; the next presentation read as reuse and revoked the
   family.
2. `/auth/refresh` consumed the token before validating account state,
   admin idle and the allow-list, and inserted the successor in a separate
   statement. Any refusal or failure in between destroyed a recoverable
   session.
3. Session issuance was copy-pasted per caller: passkey/internal admin
   sessions minted 7/30-day rows, mode switches dropped remember-me and
   reset the absolute deadline, cookie Max-Age drifted from the row, and
   registration/helper/profile responses leaked raw tokens to web clients.
4. The client cleared the stored session for any non-transient status, so
   a 403 CSRF-bootstrap race on the refresh POST after reload (in-memory
   CSRF token empty until the first authenticated response) or a
   country/feature gate flap read as a sign-out.
5. Admin idle tracked only rotation, and rotation happened only when an
   API call hit an expired access token. Active reading/typing/socket use
   for 30+ minutes idle-timed-out on the next reload; the admin login page
   never showed the idle reason.
6. Direct-load guards other than ProtectedRoute (admin, grant, internal,
   logistics, device/staff, support) bounced to login or downgraded to
   guest when verification was temporarily unavailable.
7. Refresh/logout POSTs burned the shared per-IP guest mutation budget
   (expired access cookie reads anonymous) plus a per-IP session budget
   that counted successes: shared NAT reload storms could lock out
   signed-in browsers.
8. `tokenValidator` gated job mutations on a stored localStorage profile
   and cleared it on any 401; guest support state survived sign-out.

## Decisions (flippable)

- D-2760: one issuance truth. `server/utils/sessionIssuance.js` inserts
  every session row (admin 12h absolute, remember-me 30d, default 7d,
  explicit absolute deadline, `last_activity_at`); cookie Max-Age follows
  the row; access cookie follows `JWT_EXPIRES_IN`. Every access/refresh
  token carries a unique `jti`. Mode/profile re-mints continue the family
  (remember-me + absolute deadline carry over). Web responses never carry
  raw tokens (`bodyTokens` everywhere).
- D-2761: refresh validates before consuming, then rotates in one atomic
  statement (consume + insert). Lookup prefers the live row so legacy
  duplicate hashes resolve to the valid session.
- D-2762: only definitive session-dead codes clear a session
  (`isDefinitiveSessionFailure`); authenticate 401/403s carry stable
  codes. Everything else is verification-unavailable recovery.
- D-2763: CSRF bootstrap retry. Error responses capture `X-CSRF-Token`;
  a `csrf_missing`/`csrf_invalid` rejection (server rejected before any
  handler ran) replays once with the captured token. Server CSRF errors
  carry codes.
- D-2764: rate-limit truth. Refresh/logout leave the guest/authenticated
  mutation buckets; they keep a per-IP failures-only budget plus a
  per-session (refresh-token hash) budget.
- D-2765: wrong-person safety. Sign-out clears guest support
  conversation state; support storage reads/writes are safe-storage
  helpers (privacy mode cannot crash the page).
- D-2766: admin idle is human idle. Visible tab + recent human
  interaction rotates proactively every ~10 minutes; background polling
  never counts; unattended tabs still idle-time-out. Admin login shows
  the idle reason (existing `login.idleSignout`, five locales).
- D-2767: one recovery surface. `SessionRecoveryPanel` is shared by
  ProtectedRoute (via the boundary), AdminGuard, GrantGuard, internal,
  logistics, device/staff, support escalation/chat and admin login.
  Unknown is never guest and never a login bounce; the destination and
  its draft stay mounted. Recovery copy already exists in en/es/fr/ht/ar.
- D-2768: `tokenValidator` deleted. The httpOnly cookie is authoritative;
  no stored-profile gate, no 401 clearing outside the refresh interceptor.

## Deletions

- `client/src/api/tokenValidator.js` (whole file).
- Duplicated session-insert SQL and inline access-cookie writes in
  authController (login duplicate cookie, 2FA, refresh), passkey,
  user-passkey, internal-access and helper-registration controllers.
- Raw token fields in registration, helper-registration and
  profile-mode-switch web responses.
- SessionRecoveryBoundary's inline copy (now the shared panel).

## Gates

- `server/__tests__/sessionPersistence.test.js`: unique jti, issuance
  windows, remember-me/absolute persistence, cookie alignment,
  rate-limit exemption.
- `server/__tests__/auth.test.js`: validate-before-consume (inactive /
  suspended do not consume), atomic rotation shape, deadline cap.
- `client/scripts/authRefreshPolicy.test.mjs`: definitive vs unavailable.
- `client/scripts/sessionPersistence.test.mjs`: every guard uses the
  recovery panel, tokenValidator stays deleted, CSRF retry and proactive
  refresh stay wired, five-locale recovery copy.
- Client `build:ci` and targeted server suites on the exact head; CI on
  the PR head is the merge gate (coordinator merges, no deploy here).
