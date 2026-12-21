# OxSteed Android

Native Kotlin / Jetpack Compose / Material 3 app, monorepo `android/`.
Spec: `~/workspace/oxsteed-android-app-spec.md` (approved 2026-12-19).
Package `com.oxsteed` pending Emile confirmation before first Play upload.
No Play release without Emile approval. Signing, Play Console, Firebase are Emile domain.

Foundation checkpoint: shell, bottom navigation, persona switch, five locales
(en/es/fr/ht/ar, RTL), light/dark design tokens, deep-link intent filters,
real logo launcher icon, unit test, GitHub Actions build/lint/test/AAB.

Next: auth shell against existing API, assetlinks server leg, push registration,
then customer core. Money paths fail closed; offline state never fakes success.
