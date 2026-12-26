# Resources page design refresh

## Scope and guardrails

The owner approved the coordinated six-page Resources design and the proposed
content distinctions. The redesign affects only the page bodies; the global
Navbar, Footer, PageShell and footer navigation registry are unchanged.

- **How OxSteed Works** is a role-based practical walkthrough, not another
  About page. It uses the existing role model, remembered role, real action
  destinations, and all experience-guide details. Illustrations are static
  instructional previews, not live data.
- **Learn to DIY** uses the existing guide catalog, search, category filters,
  lessons, progress and workforce learning functionality. No guide statistics
  or user progress are invented. Search is placed near the top on mobile.
- **Community** is a local resource hub, not a separate posting board.
  Existing routes connect visitors to helpers, jobs, careers, guides and
  local stories. Community expectations and reporting remain available.
- **Interview Tips** retains the existing interview guide, eight section
  anchors, question disclosures, STAR content and an interactive checklist.
- **Salaries & Pay** retains the salary-insight API, sample thresholds,
  currencies, result table, insufficient-data and error states, and
  authenticated reporting. City is used for matching jobs, not pay estimates.
- **Trust & Verification** explains verification, background checks and
  reviews; signed-in status comes only from the auth record. The separate
  Safety Center remains the place for practical safety advice and reporting.

The Resources-only local navigation and existing Company page-body CSS share
the same surface, typography and action tokens. All existing routes and
global footer labels remain intact. New UI strings are translated in en, es,
fr, ht and ar; the other locales retain normal English fallback. Photographs
in `client/public/resources-media` are illustrative crops from the approved
generated concepts, not depictions of actual users or businesses.

## Verification

From `client/`:

```sh
npm run build:ci
npm run test:footer-pages-browser
npm run test:resources-pages-browser
node --test scripts/resourceSalary.browser-check.cjs
```

The browser checks use isolated synthetic data and block external traffic.
They must not submit real applications, payments, or salary reports. The
Resources built-entry test checks shared chrome, selected navigation, desktop,
mobile dark mode, 320px Arabic RTL, asset loading, overflow, touch targets,
role switching, search, checklist, and verification gating.

### Local verification (December 25, 2026)

- Production client build completed successfully and asset verification checked
  1,499 emitted assets.
- Focused Learn, Careers, How It Works, experience guides and footer audit
  regression suites passed 36/36.
- Existing footer information page browser matrix passed all five languages,
  both themes and 320/390/1360px viewport sizes.
- Isolated salary browser regression passed (missing-currency validation,
  real lookup parameters and results, insufficient data, authentication gating
  and employer selection). No report was submitted.
- Built-entry Resources browser check passed across all 18 route/viewport/theme/
  locale combinations. It also verified active navigation visible without
  horizontal overflow, real global shell, images, touch targets, remembered
  role changes with keyboard support, guide search, interview checklist,
  and both guest and synthetic signed-in verification states.
- Full `npm run build:ci` passed with frontend reference checks, test suites,
  localization checks, TypeScript check, production build, and verification
  of all 1,499 emitted assets. The final browser pass used the isolated local
  fixture; no production account data, salary report or deployment was used.
