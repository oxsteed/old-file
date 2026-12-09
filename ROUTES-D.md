# ROUTES-D — Slice D route registration (for the coordinator)

Slice D built the pages but registered no routes (App.jsx is coordinator-owned).
Add the lines below verbatim. All six pages are public: `<Guarded>` only,
no `<ProtectedRoute>` — each page handles guests itself (sign-in CTA on
/referrals, prefilled-but-optional identity on /support/report, stored
verification state on /trust shown only when signed in).

## 1. Lazy imports (near the other page imports in `client/src/App.jsx`, e.g. after the `CareerEmployersPage` import)

```jsx
const ReferralsPage = lazyWithRetry(() => import('./pages/ReferralsPage'));
const SupportReportPage = lazyWithRetry(() => import('./pages/SupportReportPage'));
const SafetyPage = lazyWithRetry(() => import('./pages/SafetyPage'));
const TrustPage = lazyWithRetry(() => import('./pages/TrustPage'));
const ProPage = lazyWithRetry(() => import('./pages/ProPage'));
const TopRatedPage = lazyWithRetry(() => import('./pages/TopRatedPage'));
```

## 2. Routes (inside the `<Routes>` block)

```jsx
<Route path="/referrals" element={<Guarded><ReferralsPage /></Guarded>} />
<Route path="/support/report" element={<Guarded><SupportReportPage /></Guarded>} />
<Route path="/safety" element={<Guarded><SafetyPage /></Guarded>} />
<Route path="/trust" element={<Guarded><TrustPage /></Guarded>} />
<Route path="/pro" element={<Guarded><ProPage /></Guarded>} />
<Route path="/top-rated" element={<Guarded><TopRatedPage /></Guarded>} />
```

Suggested placement: `/support/report` next to `/support/escalation`;
`/top-rated` next to `/helpers`; `/pro` next to `/upgrade`; `/referrals`,
`/safety`, `/trust` next to `/about`.

**No route for Companies Hiring.** The footer links Companies Hiring to the
live `/careers/employers` page (CareerEmployersPage, already registered).
Emile confirmed 2026-12-09 that it is not a missing page; no
`/careers/companies` page exists in this slice.

## 3. Notes for the coordinator

- **One page serves two footer labels.** Both "Trust & Safety" and
  "Trust & Verification" point at `/trust` (TrustPage). No second route.
- **/pro links to /upgrade**, which is already behind `<ProtectedRoute>`:
  guests tapping the Pro CTA are sent to sign-in by the existing gate.
  That is intended; do not add a second gate on `/pro` itself.
- **No new backend endpoints.** All seven pages read existing APIs
  (`/careers/employers`, `/referrals/me`, `/support/request`,
  `/helpers?sort=highest_rated`) or are content-only, so no server suite
  was added. `server/pageVisibilityRoutes.json` is yours to regenerate;
  these paths are public pages with no visibility restriction of their own.
- **Growth instrumentation.** None of these paths is in
  `client/src/growth/routes.json`, so `growthInstrumentation.mjs --write`
  does not scan them. If a path is added to `routes.json` later, run
  `--write` then `--check` to register the pages' interactive elements.
- **Page Visibility.** If a page is ever hidden via Page Visibility, the
  footer filter (slice A) hides its link automatically; no per-page work.
