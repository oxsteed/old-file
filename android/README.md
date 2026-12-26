# OxSteed Android

Native Kotlin / Jetpack Compose / Material 3 app, monorepo `android/`.
Spec: `~/workspace/oxsteed-android-app-spec.md` (approved 2026-12-19).
Package `com.oxsteed` pending Emile confirmation before first Play upload.
No Play release without Emile approval. Signing, Play Console, Firebase are Emile domain.

Foundation checkpoint: shell, bottom navigation, persona switch, five locales
(en/es/fr/ht/ar, RTL), light/dark design tokens, deep-link intent filters,
real logo launcher icon, unit test, GitHub Actions build/lint/test/AAB.

Auth/API checkpoint (2026-12-21): sign-in shell against the existing API
(no Android-only backend), sending `X-OxSteed-Client: android` for body tokens.

- Password login with the typed full-name signature the server requires,
  TOTP/backup-code second factor, session restore via refresh rotation,
  logout clearing local state, one refresh-and-retry on 401.
- Passkey sign-in via Credential Manager against `/api/passkeys/*`. The
  server verifies WebAuthn origin `https://oxsteed.com`; Android assertions
  carry an `android:apk-key-hash` origin, so verification fails closed until
  the server allowlists the Android origin and `/.well-known/assetlinks.json`
  carries the signing fingerprint (signing custody is Emile domain; no
  fingerprint exists in the repo yet, so no assetlinks leg was added).
- Email OTP (`/auth/otp/*`) verifies the email address only on the server;
  it does not mint a session and the UI says so.
- Refresh token in Android Keystore-backed AES-256-GCM storage; access
  token in memory only. Decrypt failure reads as signed out.
- Persona home wired to `/auth/switch-role` (customer/helper/
  restaurant_owner/restaurant_runner); switches apply only on server
  success and rotated tokens replace the stored pair. Tenant identity:
  tenant name leads, workspace label second, Powered by OxSteed footer.
- FCM is gated on `app/google-services.json`: absent, the build stays green
  with no Firebase plugin/deps and push reported unavailable in the UI.
  Present, the `src/fcm` source set (registrar + messaging service) compiles
  and tokens register through the existing `POST /api/mobile/push-token`.
  The file is Emile-domain (Firebase project `oxsteed`); never fake it.
- API base defaults to `https://oxsteed.com/api`; override with
  `-PoxsteedApiBaseUrl=...` for staging.

Customer core checkpoint (2026-12-22): real surfaces on the existing API,
no placeholder tabs.

- Persona home with server-truth summary cards (unread notifications,
  active orders, Credit available balance for customers); a failed fetch
  says so instead of rendering a fake zero. Tenant identity contract kept.
- Discover: popular plus search against `/discover`, results only open
  surfaces the app can prove exist.
- Orders: food orders with item list and money breakdown (who pays, who
  receives, OxSteed keeps and Bonus Credit only when the server stamped
  them, payment state as timing), plus bookings.
- Messages: conversation list and thread; sends carry a client
  idempotency key, offline sends are saved encrypted on the phone,
  labeled waiting, and replayed in order. Never shown as sent early.
  The queue is owner-scoped and cleared on sign-out.
- Wallet: OxSteed Credit balance/available/reserved and recent activity;
  no wallet yet reads as no wallet, never a minted zero.
- Notifications center with unread badge and mark-read that only applies
  on server success. Deep links and push payloads route to the exact
  surface; unknown destinations stay put.
- Offline banner from real connectivity state; skeletons for known
  layouts, honest empty and error states, five locales, light/dark.
- FCM: token rotation while signed out is stored encrypted and registered
  on the next session adopt. Still gated on the real
  `app/google-services.json` (Emile domain, absent, never faked).

Checkout/booking and earner checkpoint (2026-12-22, D-2560..D-2568,
detail in `docs/android-checkout-earner.md`):

- Food checkout: restaurant list/search, menu with modifier groups,
  cart draft saved encrypted on the phone, pickup/delivery, tip,
  promo, and the persisted server quote as the only total. Any edit
  invalidates the quote; expired quotes cannot place. Only payment
  modes this build can complete show (pay at restaurant, OxSteed
  Credit and restaurant credit when the server supports them); card
  and direct-payment proof hide until they can complete.
- Place and booking attempts persist before sending with a client
  idempotency key. Unknown outcomes stay waiting and retry with the
  same key; definitive refusals fail closed; discard is phone-only
  and says so. `POST /bookings` now honors the key server-side
  (migration 806 index, replay 200, conflict 409).
- Booking creation from Discover helper/business results, scheduled
  or request-only, no charge taken by the request.
- Earner core: helper Work tab (assigned jobs start/complete, open
  jobs and bidding, my bids, incoming booking accept/decline,
  earnings in the server currency scope) and restaurant operator
  live-order queue with tenant identity first and server transitions
  only. Credit and Messages stay the shared tabs.
- FCM still gated on the real `app/google-services.json` (absent,
  Emile domain, never faked); push reads unavailable without it.

Operator core checkpoint (2026-12-22, D-2880..D-2887, detail in
`docs/android-operator-core.md`):

- Runner inbox with tenant identity first: pre-claim offers, claim and
  decline, assigned job cards driven only by server `allowed_actions`,
  proof and issue reports, presence, cash ledger. Manager dispatch
  board with roster eligibility and assign/reassign/unassign/cancel;
  a server 403 hides it.
- Employee portal: narrow bootstrap, tenant name and "Employed by"
  first, time clock with store picker and PIN only when the store
  requires it, schedule acknowledgement, pay estimate naming its
  unknowns, tips and finalized stubs.
- One signed offline queue (Keystore ECDSA P-256, canonical bytes
  identical to web/server) for runner custody and portal punches:
  labeled waiting, conflicts named, PIN and customer codes never
  queued, money and assignment never queued.
- Stations: workspace inventory/availability/history, agent cash
  sessions for completable kinds only, customer consent preview
  before any PIN from the QR deep link. Station money is online-only
  and fails closed.
- Operator surfaces render only when the server proves them for the
  account. FCM still gated on the real `app/google-services.json`
  (absent, Emile domain, never faked).

Next: card payment via Stripe SDK and direct-payment proof, loyalty
and bonus tender controls, camera/QR scanning, break attestation
form, assetlinks once the signing fingerprint exists, push
verification on a physical device. Money paths fail closed; offline
never fakes success.
