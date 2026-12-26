# Company page design refresh

## Scope and guardrails

Six public Company routes share an editorial page-body design and a local section-navigation component:
`/about`, `/careers`, `/careers/employers`, `/press`, `/referrals`, and `/blog`.
The global Navbar, Footer, PageShell, their styles, and their navigation registries are intentionally not changed.
The page-level Company navigation reads the existing footer Company route registry to respect existing page visibility. It is rendered inside the content area, not in the global navigation.

The owner approved six visual concepts. They share dark navy editorial typography, orange brand accents, neutral surface colors, consistent buttons and a responsive layout. The implementation keeps the existing theme and semantic action colors so white primary button labels preserve contrast; the exact brand orange is used as a decorative accent. The photos in `client/public/company-media` are illustrative imagery extracted from the approved generated visual concepts (not representations of actual OxSteed workers, businesses, customers or specific locations). All visible controls and text are native React/HTML, not screenshot images.

## Implementation

- `CompanyPage` and `CompanyPages.css`: scoped theme tokens, page container, section navigation, type scale, actions, imagery, surfaces and responsive layouts.
- About and Referrals: existing substantive translated copy, trust/legal details, guest and authenticated referral functionality and destinations preserved. Hero photos and shared editorial/step sections.
- Careers and Companies Hiring: public section redesign only; search, filters, result rendering, role-specific behavior, pagination, quick apply and join-team flow still use the existing data and callbacks. Business-scoped career routes retain their existing layout.
- Press: visible facts, brand mark, direct media contact and truthful no-release state.
- Blog: existing three articles, real metadata and links; editorial presentation with accessible in-page expansion rather than inventing new story routes or a CMS.
- New strings are localized in the five full Company-content catalogs (en/es/fr/ht/ar); other locales continue existing fallback behavior.
- Existing footer page and career browser fixtures support the new shared content and image imports, while a built-entry Company test covers responsive page identity, shared shell, navigation, imagery and representative workflows.

## Verification

Run from `client/`:

```sh
npm run build:ci
npm run test:footer-pages-browser
node --test scripts/careersMarketplace.browser-check.cjs
npm run test:company-pages-browser
```

The Company built-entry test uses the isolated synthetic local API fixture. It must never make actual payments, submit real applications, or access production data. Use the `COMPANY_SCREENSHOT_DIR` environment variable to capture desktop/mobile preview screenshots for local visual comparison. All global Navbar/Footer and PageShell files are unchanged from the baseline.


### Verification result (December 25, 2026)

- Full `npm run build:ci` passed, including frontend reference checks, localization, typecheck, production build, and verification of 1,496 emitted assets.
- Footer information page browser matrix passed (five locales, light/dark, 320/390/1360px).
- Careers marketplace browser regression passed 4/4 (filters, sorting, pagination, search alerts, guest flow and job actions).
- Built-entry Company browser test passed across 18 route/viewport/theme/locale combinations (six routes, desktop 1360px light, mobile 390px dark, mobile 320px Arabic RTL). It verified one original global navbar/footer, active Company navigation visible on mobile, loaded photographs, 44px primary controls, clear search-icon spacing, no horizontal overflow or page errors, expandable blog story, employer search/reset and both guest and synthetic signed-in referral behavior.
- Browser visual checks used the local synthetic fixture, not production. Fixed the observed overlap of hiring-page field icons and text; rechecked computed inline padding at 37.6px. Final heading typography and page-local navigation are scoped to Company pages.
- A first preflight CI attempt identified a missing WebP loader in an unrelated SSR test fixture. Versioned public media files removed that dependency; the affected test and full CI rerun passed.
- No global navbar/footer, PageShell or footer navigation registry file changed; no production data, deployment or live application submission.
