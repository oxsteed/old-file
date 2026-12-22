# Email, template-mode and brand remainder (2026-12-22)

Base: `origin/backup` f1b49d173. Quality/long-term prioritized, default
ON, decisions D-2720 onward (flippable). No merge, deploy, legal reading,
live money, or Emile-domain value in this checkpoint. Sources:
`docs/spec-phases-remainder-2026-12-22.md` inventory rows for email
template system, template business modes, and brand/loading;
`docs/email-template-system.md` one-off sender backlog;
`docs/brand-asset-system.md` remaining list;
`docs/design-system-templates.md`.

## Long-term systems, deletions, gates

### 1. Email one-off sender unification

- System: branding is enforced at the platform transport boundary
  (`server/utils/email.js` `sendEmail` / `sendEmailBatch`, the only
  Resend paths), not by caller convention. `ensureBrandedEmail` in
  `server/utils/emailTemplate.js` wraps any unbranded fragment, full
  HTML document, or text-only body into `renderOxSteedEmail`, preserving
  subject, provided plain text, idempotency key, headers, attachments
  and reply-to. Already-branded mail carries a marker comment and is
  never double-wrapped. Callers may pass `language` and
  `unsubscribeUrl`; internal fields never reach the provider payload.
  The named backlog senders (booking, careers, credit notices, digests,
  support, household, audit, step-up, background-check, guest food,
  CCPA erasure) additionally move onto the structured renderer so title,
  details, code blocks and CTA are real layout, not wrapped fragments.
  Per-user SMTP mail (`emailService.send` with owner credentials) stays
  unbranded by design: it is the owner's mail, not OxSteed's. The
  gift-card print document is not email and is untouched; its email
  copy is branded at transport like everything else.
- Deletes: every one-off email skin (careers/digest full documents,
  booking raw lists, support one-offs, dark guest-food skin), text-only
  platform mail, HTML-only platform mail, and the possibility of a new
  sender bypassing the brand by forgetting the renderer.
- Gate: `server/__tests__/emailSenderUnification.test.js` (marker,
  no double-wrap, fragment/full-document/text wrapping, script and
  event-handler stripping, subject/text/idempotency preservation,
  batch normalization, migrated-sender wiring, no new raw email
  document builders outside the allowlist), existing email suites,
  full server suite, client `build:ci`, CI green on the exact head.

### 2. Template-mode depth

- System: every slug in `TEMPLATE_REGISTRY` has an explicit mode in
  `templateBehavior.js`; the silent standard fallback survives only for
  `default`/unknown slugs. New modes: field service (home garden, pest,
  moving, cleaning, handyman), event (events, catering, wedding, party,
  private chef), showroom (car dealership). Music/writing join creative,
  tech joins trades diagnostic. Each mode declares its primary intent
  route kind and whether the primary action works without a service
  menu; `BusinessProfilePage` routes by that declaration instead of an
  intent if-chain. Mode label and primary CTA copy resolve through
  `templateBehavior.*` i18n keys in en/es/fr/ht/ar, and admin
  TemplateManagement shows the localized mode next to category.
- Deletes: the dead `TemplateBehaviorPanel` and its CSS (never mounted;
  its setup/marketing copy would have violated page honesty on a public
  profile), the English-only hardcoded mode copy, and invented
  workflow/setup/feature lists that no surface rendered.
- Gate: `client/scripts/templateModes.test.mjs` wired into `build:ci`
  (registry coverage, route-kind validity, five-locale keys, panel
  stays deleted, admin mode wiring), `verify:i18n`, growth check.

### 3. Brand streaming SSR, skeletons, brand moment

- System: prerender responses stream. `server/utils/prerenderStream.js`
  splits every prerendered document into head, SEO shell body and
  script tail and flushes them in order, so the browser discovers
  head assets first and paints the shell before the script tail
  arrives. Chunked transfer, proxy buffering disabled, no
  Content-Length, same final bytes as the buffered send. Meta is
  never flushed before profile data resolves, so SEO truth is
  unchanged. Shared
  `Skeleton` primitives (`client/src/components/ui/Skeleton.jsx`,
  token colors, reduced motion, RTL-safe) replace page-level generic
  spinners on known-layout surfaces; unknown-layout route/auth waits
  use the animated logo (`PageLoadingState`). The full-variant animated
  logo gets its one brand moment on the About hero.
- Deletes: buffered `res.send` of the whole prerender document,
  blue/generic route spinners in App/guards, and the unused full
  variant sitting unplaced.
- Gate: `server/__tests__/prerenderStream.test.js` (chunk order, byte
  identity with buffered output, headers, every send site streams),
  `prerenderMarketing` suite, brand-assets gate extended for skeleton
  primitives, full-variant placement and spinner ratchet, client
  `build:ci`, CI green on the exact head.

## Decisions (flippable)

- D-2720: platform email branding is a transport invariant, not a
  caller convention; no opt-out on the Resend path. Owner-SMTP mail
  and non-email documents are the only unbranded shapes.
- D-2721: provided plain text is preserved byte for byte; branding
  adds the HTML part and only synthesizes text when none was provided.
- D-2722: named backlog senders use the structured renderer (title,
  details, code blocks, CTA); the transport wrap is the safety net for
  every other present and future sender, not the finished state for
  known senders.
- D-2723: every template slug declares its mode; new field-service,
  event and showroom modes route to booking, post-job inquiry and
  booking respectively, all completable today.
- D-2724: dead TemplateBehaviorPanel and its invented copy are
  deleted; mode depth lives in routing, CTA and admin visibility, not
  in unrendered marketing lists.
- D-2725: prerender streams head, shell, then script tail with
  byte-identical final output; SEO shell content is never dropped
  for speed and meta never flushes before its data resolves.
- D-2726: known-layout waits use shared skeletons, unknown-layout
  waits use the animated logo; button-level busy spinners stay.
- D-2727: full-variant animated logo appears once, on About; pulse
  stays the loading variant everywhere else.
