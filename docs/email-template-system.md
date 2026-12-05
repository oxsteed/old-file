# OxSteed email template system

## Current implementation

Transactional email rendering is centralized in `server/utils/emailTemplate.js`.
The renderer provides:

- a responsive table-based layout that works in mobile email clients;
- a preheader, branded header, readable hierarchy, one primary action, and a
  plain-text equivalent;
- light/dark color hints, RTL support for Arabic, escaped dynamic values, and
  fallback links when a button cannot be used;
- reusable code blocks, callouts, and detail rows for security and activity
  messages.

The shared layout is used by authentication, guest-chat verification, privacy,
security, notification, invoice, calendar, and quote-request email flows.
Guest-chat verification emails now preserve the selected interface language and
show the short-lived verification code separately from the 30-day conversation
access code.

## Logo

The branded header shows the OxSteed logo above the wordmark
(`server/utils/emailTemplate.js`).

- `EMAIL_LOGO_URL` (optional, Coolify env, Emile's domain): an absolute
  hosted URL for the logo image. Set it to override the default, e.g. a
  CDN-hosted brand mark.
- Default (no var set): `https://oxsteed.com/icons/icon-512.png` — the
  hosted brand icon on the app domain (the canonical share/SEO image, the
  same mark as `client/public/icons/icon.svg`), resolved through
  `absoluteUrl` so it follows the site URL. The old "Ox" text badge
  fallback is gone; branded mail never degrades to it.
- The value is escaped before it is embedded in the `<img src>`; a relative
  or malformed value is used as-is, so keep it an absolute `https://` URL.

## Business postal address (CAN-SPAM)

- `OXSTEED_BUSINESS_POSTAL_ADDRESS` (optional, Coolify env, Emile's domain):
  OxSteed's registered business postal address, rendered in the mail footer
  (US CAN-SPAM requires a valid physical postal address). Multi-line values
  are supported; newlines become `<br>` in the HTML version and stay
  newlines in the text version.
- Default (no var set): no address line is rendered. The address value
  itself does not exist in config yet; until Emile supplies the registered
  address, the footer omits it rather than inventing one (D-1290).

## Delivery safeguards

`sendEmail` continues to use Resend's `Idempotency-Key` when a caller supplies
one. Welcome, privacy, security, notification, invoice, and quote-request
flows now provide stable keys; OTP sends intentionally remain unique for each
resend. Email addresses and verification values are never logged.

## Later work: unify the remaining one-off senders (Dec 2 audit batch, D-1108)

Emile approved "fix broken senders now, unify later" (2026-12-02). The broken
senders were fixed in Tier A (invoice HTML string, consulting `emailParty`
HTML, CCPA object-form `sendEmail` calls, List-Unsubscribe headers), and the
shared layout was finished in Tier B (B4: dark-mode classes for body
paragraphs, detail rows, code blocks and callouts; localized footer links;
unsubscribe slot via `unsubscribeUrl`; padded preheader). The senders below
still bypass `renderOxSteedEmail` and are the unification backlog. Each move
keeps its subject, plain-text part, idempotency key and delivery semantics;
only the HTML body moves onto the branded layout.

- Booking mail (`server/services/bookingEmailService.js`): raw `<h2>`/`<ul>`
  HTML, no branded layout. The double-escaping at `:168-169, 189` was fixed
  in C7 (escape exactly once, at the HTML boundary); only the layout move
  is still pending.
- Careers notifications (`server/services/careers/notify.js:48-52`): own
  `<!doctype html>`; `dir` is `ar`-only.
- Credit compliance notices (`server/services/creditCompliance/notices.js`,
  `renderNotice` at `:197`): minimal `<h2>`/`<p>` HTML, no CTA. Wording
  rewrite rides this move (B5: 13 keys, "bank account … to your OxSteed
  wallet" / "first cash-out").
- Digests (`server/jobs/emailDigestBatch.js:239-292`): own HTML, blue
  `#3b82f6` accent instead of brand orange.
- Support new-ticket admin mail and received mail
  (`server/controllers/supportController.js:109-134, 177-199`): one-off HTML,
  HTML-only (no `text` part). Resolved/reply already use the branded helper
  (`server/utils/supportTicketEmail.js`).
- Household invites (`server/controllers/householdController.js:233-238,
  866-872`): text-only. The invite token was removed from the mail in B6
  (the invitee accepts from the invitations list after signing in); only
  the layout move is still pending.
- Investor invite / OTP (`server/services/investorInvitationService.js:71-75,
  117`): unbranded HTML+text, OTP forced `'en'`.
- Audit invites (`server/routes/auditRequests.js:829-833`): unbranded.
- Step-up codes (`server/services/stepupChallengeService.js:309-317`):
  HTML-only one-off (B6 leg: codes HTML-only on SMTP only).
- Scheduled reports (`server/services/restaurantScheduledReports.js:427-432`):
  text-only.
- Background-check mail (`server/controllers/verificationController.js:94-99`):
  one-off HTML+text, English-only.
- Guest food-order mail (`server/controllers/foodController.js:1612-1640`):
  dark one-off skin, "Local Food Directory app" copy, unescaped restaurant
  names (B8 leg).
- CCPA erasure mail (`server/services/ccpaErasureService.js:24-45`): text-only.
- Consulting no-show copy (`server/jobs/consultingNoShowFollowup.js:57-58`):
  English-only, "reply to this email" with nowhere to reply (B7 leg).

C8's third leg (route one-off mail through the branded layout) is this same
backlog, deferred with B4.

## Verification evidence

The following checks were run from the worktree:

```text
node --check server/utils/emailTemplate.js
node --check server/utils/email.js
node --check server/utils/invoiceEmail.js
node --check server/utils/calendarEmails.js
node --check server/services/notificationService.js
node --check server/services/guestProfileChatVerification.js
node --check server/controllers/chatController.js
node --check server/controllers/quoteRequestsController.js
git diff --check
```

A renderer smoke check also confirmed RTL output for Arabic and generated both
HTML and plain-text content with a preheader and call-to-action fallback link.
