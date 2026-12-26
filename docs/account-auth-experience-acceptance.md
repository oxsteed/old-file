# Account: public authentication and team joining

## Scope

- `/login`: actual Login route and embedded Media login. One responsive
  heading, clear credentials and legal consent/signature controls, explicit
  authenticator versus recovery-code input, inline errors, disabled in-flight
  actions and keyboard focus. Existing legal wording, links, auth interfaces,
  safe return routing and session behavior remain.
- `/join`: actual Join route and its existing signup/intent/referral/invitation/
  OTP/continuation steps. Mobile prioritizes the form rather than repeating
  branding; desktop retains the explanatory brand panel. The existing
  required address, age and consent fields are not removed.
- Join with a Code: existing Footer-launched modal (full invitation token
  and team code). Explicit review and confirm for a team code, accurate pending
  versus active state, touch controls, modal focus restoration, Escape and
  outside-click, visual-viewport-aware scrolling. No global navigation,
  Footer, SupportLauncher, or shared messaging component changed.

## Confirmed defects corrected

1. Login previously accepted only six numeric characters in its two-factor
   field; the server also issues eight-character hexadecimal backup codes.
   The input now distinguishes the actual two contracts and supports normalized
   Arabic-Indic/Persian/fullwidth digits for numeric codes.
2. Login's standalone route lacked a main landmark, so the existing floating
   support-launcher clearance logic could not observe its form controls.
   Restore the landmark; preserve the launcher itself.
3. Concurrent password/passkey/MFA or registration/resume actions, and
   delayed registration responses after route intent changes, could overlap.
   Guard the active operation and invalidate departed scope. A resume response
   omits email/password; bind the OTP verification to the email submitted for
   resume and never fill missing passwords. Incompatible old registration
   tokens and consent cannot silently follow a changed signup entry.
4. Join's translation wrapper did not pass interpolation arguments. Restore
   localized referral/invitation details; distinguish lookup failure from
   invalid reference, and clear stale status on account changes. Require
   fresh age/consent after an expired registration restart.
5. Footer's existing post-login flag is consumed on authentication. A guest
   short team code was written to legacy token storage that accepts only
   full hex tokens. Distinct short-code storage is single-use and expires
   locally; the full-token path is preserved. During an active credential
   attempt only, defer mounting the authentication page's Footer when the
   pending handoff flag exists so the destination Footer consumes it; restore
   immediately on failure or MFA. The normal website Footer is unchanged.
   No automatic preview or redemption after sign-in.
6. Signed-in actor changes invalidate the old team-code modal instance
   and its in-flight preview.

## Verification

Synthetic browser fixture `client/scripts/accountAuthExperience.browser-check.cjs`
uses the actual route components, actual AuthNavbar, actual support launcher
and clearance logic, compiled Tailwind/base CSS, loopback bundles, and a
mocked auth/network transport. Its fixture Footer models the existing
production Footer's pending-flag/token consumption, not the full global
Footer visual layout. It covers legal/signature gating, password and both
MFA code forms, passkey operation and cancellation, stale auth/scope,
resume server DTO, team-code/password/MFA/passkey handoffs and explicit
preview/redeem, modal keyboard/focus/viewport behavior, and actual launch
clearance. Mobile at 320/390 CSS px uses Arabic RTL, dark theme and enlarged
20px root font; 1440px desktop uses English/light. Screenshots produced
locally under `/tmp/oxsteed-account-auth-experience-frozen/` (login, join,
team; each viewport).

Focused existing static tests passed 43/43. Existing login-session browser
suite passed 17/17. Signup browser suite passed seven of eight on initial
run; the eighth (age/drafts/errors/intents/OTP/restart) passed on retest after
the empty-draft persistence correction. Core English, French, Spanish,
Haitian Creole and Arabic new copy is kept in both existing catalog formats;
i18n, duplicate-locale-key and locale-shard-loader checks passed.

No actual login, signup, passkey hardware, OTP/email delivery, signature,
membership redemption, or production write was performed. Browser fixture
tests mocked WebAuthn and changed viewport dimensions rather than physical
mobile keyboards. Full client build and integrated deployment verification
are separate integration gates. Existing server signup requirements, legal
consent, auth/session policy, invitations, grants and membership decisions
are unchanged. The desktop brand panel and global navigation/footer remain.
