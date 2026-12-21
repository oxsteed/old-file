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

Next: customer core, assetlinks server leg once the signing fingerprint
exists, push verification on a physical device.
Money paths fail closed; offline state never fakes success.
