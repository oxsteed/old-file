# Brand asset system and loading (D-2393, 2026-12-20)

Long-term system for the logo/loading program. Rule (Emile, 2026-12-17):
the real OxSteed logo always, no Ox text-tile substitutes.

## Canonical assets

| Surface | Asset |
| --- | --- |
| In-app mark | `client/src/components/OxSteedIcon.jsx` (navbar, footer, auth, About, media) |
| Animated mark | `client/src/components/OxsteedAnimatedLogo.jsx` — pulse variant for splash/unknown waits only; full variant reserved for brand moments |
| Favicon / PWA / OG / email | `client/public/icons/icon.svg` + PNG set (192/512, maskable, mono, apple-touch 180), declared in `client/public/manifest.json` |
| Server PDFs | `server/utils/brandAssets.js` -> `server/assets/brand/oxsteed-logo.png` (credit/settlement statements, delivery receipt, weekly report) |
| Status worker | `status-worker/public/logo.png` (byte-identical to the server asset) |
| Email | hosted `/icons/icon-512.png`, `EMAIL_LOGO_URL` override; no text fallback |
| Prerender shell | `/icons/icon-192.png` in the marketing shell; inline critical CSS in `client/index.html` |
| Offline / trouble | `/icons/icon-192.png`, precached by `client/public/sw.js` |

Tenant workspaces keep the tenant identity contract: tenant logo/name lead,
small Powered by OxSteed footer. Business profile templates render the
tenant's own logo/initials, never an OxSteed substitute.

## Loading rules

- Unknown layout/duration (route transition, pre-JS boot): animated logo
  pulse. Pre-JS splash is `#oxsteed-splash` in `client/index.html`, removed
  by `main.jsx` on first render and hidden when a prerender shell exists.
- Known layout: skeletons (messaging, careers, profile, media already do).
  Remaining generic spinners on known-layout surfaces are queued debt, not
  the default.
- Reduced motion: still logo, no animation.
- Performance budget: `client/scripts/pwa-startup-budget.json`, enforced in
  CI by `client/scripts/measurePwaStartup.mjs`.

## Deleted in D-2393

About O tile, email Ox text-badge fallback, generic route spinner and the
heart-monitor still PNG, emoji icons on offline/trouble pages, blank pre-JS
root, wordmark-only delivery PDF headers, per-PDF logo path literals.

## Gate

`client/scripts/brandAssets.test.mjs` (`npm run test:brand-assets`, wired
into `build:ci`): icon set completeness/sizes, no text-tile substitute,
real logo on email/offline/trouble/prerender/About, every PDF on the shared
asset, animated-logo unknown waits, budget wiring.

## Remainder checkpoint (2026-12-22, D-2725..D-2727)

Prerender documents stream head, SEO shell, then script tail
(`server/utils/prerenderStream.js`, byte-identical output). Shared
skeleton primitives (`client/src/components/ui/Skeleton.jsx`) cover
known-layout waits on Activity, business dashboards and admin guards;
unknown-layout route/auth guards show the animated logo. The
full-variant animated logo has its one brand moment on the About hero.
Remaining: Android splash from the same asset set, and the long tail
of button-level busy spinners (kept by design) plus page spinners
outside the migrated surfaces, ratcheted by the brand gate.
