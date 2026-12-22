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

## One-off sender unification (done 2026-12-22, D-2720..D-2722)

Branding is a transport invariant, not a caller convention:
`sendEmail` and `sendEmailBatch` in `server/utils/email.js` pass every
message through `ensureBrandedEmail`
(`server/utils/emailTemplate.js`). Unbranded fragments, full HTML
documents and text-only bodies are unified into the branded layout;
already-branded mail carries a marker comment and is never
double-wrapped (pre-marker stored payloads are detected by shell
class). Subject, provided plain text, idempotency key, headers,
attachments and reply-to are preserved; callers may pass `language`
and `unsubscribeUrl`, and internal fields never reach the provider
payload. Script/style/active content and event handlers are stripped
from wrapped fragments. There is no opt-out on the platform path.
Per-user SMTP mail through `emailService.send` with owner credentials
stays unbranded by design, as do non-email documents (gift-card print
view, checkout completion web page).

The Dec 2 backlog senders additionally render through the structured
layout directly: booking (`bookingEmailService`, detail rows + CTA),
careers (`careers/notify` + marketplace delivery), Credit compliance
notices, digests (brand-orange cards, unsubscribe footer slot),
support new-ticket/received mail, household invites, audit invites
(code block), step-up codes (code block + text part), background-check
mail, guest food-order mail, and CCPA erasure mail. Investor,
scheduled-report and consulting senders were already branded.
Gate: `server/__tests__/emailSenderUnification.test.js`.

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
