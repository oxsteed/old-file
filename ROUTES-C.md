# ROUTES-C — Slice C route registration (for the coordinator)

Slice C built five pages but did NOT touch `client/src/App.jsx`. Add the
lines below verbatim. All five pages are public (no `ProtectedRoute`); each
is wrapped in `Guarded` like the other public information pages, and each
renders its own `PageShell`, so no `PageShell` wrapper is needed here.

## 1. Lazy imports (near the other page imports, e.g. after the
## `CareerInterviewTipsPage` line)

```jsx
const FoodTrucksPage = lazyWithRetry(() => import('./pages/FoodTrucksPage'));
const CommunityPage = lazyWithRetry(() => import('./pages/CommunityPage'));
const BlogPage = lazyWithRetry(() => import('./pages/BlogPage'));
const PressPage = lazyWithRetry(() => import('./pages/PressPage'));
const FaqsPage = lazyWithRetry(() => import('./pages/FaqsPage'));
```

## 2. Routes (with the other public information routes, e.g. after the
## `/about` line)

```jsx
<Route path="/food-trucks"            element={<Guarded><FoodTrucksPage /></Guarded>} />
<Route path="/community"             element={<Guarded><CommunityPage /></Guarded>} />
<Route path="/blog"                  element={<Guarded><BlogPage /></Guarded>} />
<Route path="/press"                 element={<Guarded><PressPage /></Guarded>} />
<Route path="/faqs"                  element={<Guarded><FaqsPage /></Guarded>} />
```

## 3. Page Visibility registry

Regenerate `server/pageVisibilityRoutes.json` after adding the routes
(`node scripts/generatePageVisibilityRoutes.mjs`); the five paths above
must appear in it so admins can hide them.

## Notes

- `/food-trucks` reads the public list `GET /api/food/restaurants?subtype=Food%20Truck`
  (new `subtype` filter, D-1779). No new client API helper was needed:
  `listFoodRestaurantsPage` in `client/src/api/food.js` already forwards
  arbitrary params.
- No new guards. The pages link only to routes verified live in App.jsx
  at build time (`/food`, `/restaurants/r/:id`, `/discover`, `/learn`,
  `/post-job`, `/jobs`, `/careers`, `/about`, `/how-it-works`, `/join`,
  `/forgot-password`, `/oxsteed-credit`, `/oxsteed-credit/statements`,
  `/settings`, `/privacy`, `/support/escalation`, `/business-hub`) plus
  `mailto:support@oxsteed.com`.
