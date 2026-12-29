# S10 — Use the desk in Haiti (partial, not accepted)

Original Station/Hub 93-item technical review S10 (Before service, Customer
and worker, Verify): *A Creole-speaking guest and French-speaking clerk complete
a low-bandwidth order and resolve a printing failure without sharing a personal
phone.* The requested wider evidence covers Haitian Creole/French, language
switching, spoken help, receipts, accessibility, bandwidth and local time;
retain English, Spanish and Arabic.

## Actual route census at the reviewed source

* `client/src/App.jsx` mounts `/parcels`, `/oxsteed-credit/cashback-stations` and
  `/oxsteed-credit/station-confirm` inside guarded protected routes. Parcel
  workspace is authenticated, not a verified guest counter. `/checkout/:cartId`
  and `/logistics/checkout` are protected too. Restaurant kiosk aliases
  `/food/kiosk/:restaurantId` and `/restaurants/kiosk/:restaurantId` concern
  restaurant orders, not the Station parcel or universal guest order journey.
* `OxsteedParcelsPage.jsx` permits blank recipient phone and selects public
  Stations instead of requiring a street address, but disables send without
  recipient account and name, a current known-distance quote and attestation.
  `oxsteedLogisticsService.js` additionally requires a valid distinct recipient
  UUID, existing recipient account and actual funded pickup code workflow.
  Printed tracking slips do not authorize release or serve as order/financial
  receipts. D02 and W09/W11 retain real custody/funding prerequisites.
* `CreditCashbackStationsPage.jsx` has a guest confirmation branch requiring
  a phone plus agent code/PIN; the route census above does not establish any
  public phone-free counter entry. Do not bypass those guards.
* `client/src/i18n/index.js` supports ht/fr/en/es/ar (and other languages);
  existing `creditVoice.js` selects an actual ht-HT device voice or refuses
  French substitution. The original source review identified parcel assisted
  speech translating ht to fr-HT without checking an actual Creole voice.
  The separate runtime-compatible parcel voice fix now reuses the shared
  helper, shows the localized written fallback on French-only devices,
  and treats audio failure independently of successful order mutations.
  This addresses that code inconsistency, not field acceptance.
* Tracking timestamps and credit confirmation expiration currently format in
  browser locale/timezone, not a selected Station timezone. A device already
  configured to America/Port-au-Prince displays local time; the system has not
  proved correct time for a remotely configured clerk or guest. Tracking event
  names may still render machine event codes.

## Protected synthetic browser evidence

`server/staging/station-counter-accessibility/counter.browser.cjs` materializes
only the actual parcel component, existing print/voice helpers and CSS from the exact
reviewed Git tree. It uses actual legacy catalogs and i18next language switching
with synthetic authenticated-data/API stubs; no actual account, provider,
money, order, PIN issuance, mutation, printer, or external browser network.
The test runs in the existing protected client browser job, shard 1.

* Creole desk print failure produces localized manual fallback, discards the
  frame; switching to French can successfully produce a simulated printable
  tracking slip, then switching back produces Creole. Slip contains public
  Station and tracking only, separate-code warning, no draft/PII/fees/controls.
* Failed slow station/list refresh hides stale printable evidence; retry
  restores exact scoped result. Quote network failure must clear the stale quote
  and disable send; retry needs a current quote and actual account ID.
  No phone/address is entered; **no create or payment request is sent**.
* Browser page at 320px with configured Haiti timezone displays tracking time
  in that local device timezone; language changes to English, Spanish, Arabic,
  French and Creole remain scroll-width safe and critical localized keys exist.
* The real parcel component now displays its localized written fallback
  with French-only voice metadata and clears it when genuine ht-HT is
  available, without audio or mutation. The shared helper separately rejects
  French substitution; the independent parcel voice browser test exercises
  synthetic creation success, device failure and language-switch replay.
  No audio played or recorded.

These are component-level regression checks, not an actual fully authenticated
route, end-to-end field rehearsal, translated screen-reader audit, real printed
receipt or low-connectivity service with live recovery. Remaining acceptance:
native bilingual review and actual devices (screen readers, keyboard, 44px
controls, installed/offline, printer/paper recovery, actual Creole voice and
privacy), explicit Station timezone across client/receipts, and formal
phone-free trusted identity/order/consent/payment/receipt and custody workflows.
Do not call S10 operationally closed until the original guest/clerk test passes.
