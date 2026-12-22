# Audit fixes checkpoint (D-2468..D-2476)

Quality and long-term stability prioritized over speed. Default ON. No deploy,
Coolify, Play, purchase, legal filing, live money, or real payment.

## Batch A: checkout (D-2468..D-2470)

Long-term system: one checkout session state machine. The server session and
PaymentIntent remain the money authority; the client intent is valid only for
the exact snapshot hash of cart, fulfillment, address or pickup window, promo,
and Bonus Credit choice that created it. Any edit invalidates the intent.
The approved `checkout-after-fixes` mockup is the visual contract, with the
real OxSteed logo asset, five locales, light, dark, mobile, and RTL-safe layout.

- D-2468: checkout phases and prerequisites are derived in one pure state
  machine. Pay preparation is disabled for an empty cart, a session error, a
  blank or invalid shipping address, an invalid pickup window, or while a
  payment is already in flight. The amount is on the primary button.
- D-2469: summary truth is explicit before payment: subtotal, shipping or
  pickup, estimated versus final tax, fees, promo, Bonus Credit applied or
  none, cashback preview or none, total, and amount due today. Stripe, legal,
  refund, and Credit terms sit beside Pay. Manual outside-payment proof is a
  collapsed secondary path, disabled during card payment, empty cart, error,
  or after payment. Checkout uses a minimal legal footer.
- D-2470: `/credit-terms` is a reserved alias in the shared legal registry and
  redirects to canonical `/legal/credit-terms`; aliases never enter sitemap or
  localized canonical sets.

Deletes: ad-hoc `setIntent` invalidation scattered through handlers, the
competing primary manual-payment button, the marketing footer on checkout,
silent promo failure, and tax or shipping amounts presented as final before
the destination is known.

Gate: checkout state-machine contract tests, checkout browser-check fixture
(light, dark, mobile; blank address, error, empty, edit invalidation, manual
secondary state), locale parity with no `defaultValue`, client `build:ci`,
full server suite, CI green on the exact head.

## Batch B: registry truth (D-2471..D-2473)

Long-term system: destination, legal, pricing, and i18n registries are the
single source consumed by client links, server action URLs, sitemap, SEO,
footer, pricing, and gates.

- D-2471: franchise notifications point to `/admin/super/franchises`; legacy
  affiliate `/marketplace?ref=` links and the stale growth crew route and its
  exclusions are deleted. A destination contract checks server `actionUrl`
  literals and client internal links against App routes, the admin manifest,
  and reserved aliases, excluding profile-slug destinations.
- D-2472: one visibility-filtered `LEGAL_LINKS` registry drives footer,
  Messages, Media, checkout, modal paths, sitemap, and localized SEO,
  including Credit terms. Stale pricing defaults are derived from or deleted
  in favor of the shared pricing registry; helper registration, Pro, and
  Upgrade read one Pro price source. Invite-only Pro is unseen on public
  pricing and footer surfaces under control-state. The hardcoded-fee gate is
  widened to the surfaces that previously escaped it.
- D-2473: i18n registry keys and statements are gated; missing
  DashboardQuickLinks keys exist in en, es, fr, ht, and ar, and locale masks
  that hid the gaps are deleted.

Deletes: seven dead franchise destinations, legacy affiliate ref links, stale
growth route and exclusions, duplicated legal lists, stale pricing literals,
public invite-only Pro leakage, and DashboardQuickLinks masks.

Gate: destination contract, legal registry parity, pricing registry and
visibility tests, widened fee gate, i18n registry gate, growth instrumentation
check, client `build:ci`, full server suite, CI green on the exact head.

## Batch C: public trust (D-2474..D-2476)

Long-term system: public entry surfaces state prerequisites once and share
them across paths; location and money inputs are never silently dropped or
invented.

- D-2474: signup presents broker consent exactly as recorded or does not
  hardcode it; country options are the US and Haiti allowlist. Login accepts
  Unicode signatures and passkey and password paths share one prerequisite
  truth.
- D-2475: typed search location is preserved or explicitly refused, Discover
  never treats 0,0 as a real location, and guest save actions are guarded
  before they can alert or dead-end.
- D-2476: booking shows a money breakdown before confirm from the pricing
  registry and shared component, or an explicit unpriced state; the dead back
  button and slot prerequisite gaps are closed.

Deletes: hardcoded unpresented consent, non-allowlist country options,
ASCII-only signature rejection, divergent login prerequisites, silent location
loss, 0,0 geo fallback, unguarded guest save, unpriced booking confirm, and
dead booking navigation.

Gate: focused contract and browser-check coverage for signup, login, search,
Discover, guest save, and booking; five locales with no `defaultValue`;
client `build:ci`, full server suite, CI green on the exact head.

## Landing

Batch branches merge to `backup` only after local full gates and CI green on
the exact head, then `backup` promotes to `old-files-claude`, default syncs
back to `backup`, and merged branches are deleted. Receipts report deletions,
gate results, both tips, open PRs, flagged items, and Emile-domain items.
