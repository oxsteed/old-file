# Customer restaurant support — visual acceptance follow-up

Baseline: `7a43279d3d19a771c56554412fba6c454f0cb549`. Scope:
`/restaurants/support/cases` and `/restaurants/support/cases/:caseId`.
Neither the global navigation/footer nor the merchant/operator support page
is changed by this follow-up.

The customer can choose their own recent food order (latest 30) with its
restaurant, order reference and date, or choose a restaurant without an
order. A less recent order linked from order detail is fetched using the
existing authorized order-detail API and must belong to the current
customer; an inconsistent restaurant/order link is not silently repaired.
A customer can explicitly select another owned order or use the manual
reference fallback. Order-only fallback lets the server authenticate and
derive the restaurant. General restaurant support retains its optional-order
contract. No new support or payments endpoint is introduced.

Case creation, list, detail and reply are scoped to the current actor and
route. On account or subject-link change, the draft and old results do not
transfer. An unchanged create or reply retries with the same request UUID;
a changed submitted payload receives a new UUID. A create success response
must identify the current actor and exact submitted subject and issue. The
frontend cannot provide the server's idempotency or authorization guarantees;
the independently reproduced backend replay-boundary defect is addressed
separately. No real cases, proof uploads, messages, payments or resolutions
were submitted in this verification.

Customer labels (issues, requested/final resolutions, statuses, priorities,
sender and attachment/timeline labels) are localized in en/es/fr/ht/ar.
The previous unsupported `replacement` request selector now sends the server's
existing `replacement_item` value. Legacy `replacement` display remains
readable. Resolution amount display uses the actual case currency and minor
units, unavailable when currency/amount cannot be verified. Other legacy
locale catalogs retain the repository's English fallback behavior.

## Verification

- Synthetic actual-JSX Chromium fixture: `cd client && node --test
  scripts/restaurantCustomerSupport.browser-check.cjs`. It compiles real
  Tailwind CSS and scoped page CSS and serves the fixture over loopback HTTP.
  Assertions cover recent paired-order creation, stable retry UUID, changed
  request UUID, order-only old deep link, invalid/mismatched/staff-only link,
  manual general and order-only fallback, independent read errors/empty,
  actor and route changes during pending creation/read/reply, foreign replay
  response rejection, and no attachment sent after stale reply navigation.
  Arabic RTL/dark test includes 320/390/1280px, 20px text, overflow and
  44px interactive control checks, keyboard activation and populated/empty
  layouts.
- `npm run verify:i18n`, `npm run test:no-duplicate-json-keys`,
  `npm run test:async-honest-state` (26 tests), `npm run
  test:locale-shard-loaders` (1 test) and `npm run typecheck`.
- Full integrated build/release verification remains part of integration;
  the isolated visual fixture does not establish live production readiness.
