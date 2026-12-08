# Page Visibility — build spec

Approved mockup: `~/workspace/page-visibility-mockup/` (mockup.html, notes.md, light/dark desktop + mobile screenshots).
Base: backup `2d67a8046`. Branch: `page-visibility-build`. This spec is the contract
between the server slice and the client slice. Both slices branch off the commit
that adds this file; both merge back here with merge commits only.

## Model (Emile-approved)

- One new admin page, Page Visibility, beside Profile Visibility. Search any
  public route, hide with a reason, restore, full audit log.
- Hiding is pattern-based: an exact row hides one page (`/careers/salaries`),
  a section row hides a whole section (`/careers/*`).
- A hidden page returns 404 for guests and signed-in non-admins, and drops out
  of navigation, search, Discover, and the sitemap.
- Signed in with an admin account, every page works as normal, with an orange
  banner on hidden pages (who hid it, when, Restore button).
- Admin, sign-in, and system routes can never be hidden and never appear in
  the list.

## Decisions (also logged in persona-roadmap-decisions.md)

- D-1756: hidden pages return 404 for the public (guests and signed-in
  non-admins), no notice page; same 404 as hidden profiles.
- D-1757: a single admin hides or restores a page; no second approval. Safety
  net is the required reason, the audit log, and one-click restore.
- D-1758: new grant `manage_page_visibility`, separate from
  `manage_profile_visibility`; super-admins hold it by default (via the
  existing super-admin bypass in `server/middleware/adminAuth.js` — verify,
  do not re-implement).
- D-1759: the route registry is a checked-in generated JSON at
  `server/pageVisibilityRoutes.json`, produced by
  `scripts/generatePageVisibilityRoutes.mjs` parsing `client/src/App.jsx`
  `<Route path="...">` entries, with `--check` enforced in CI (growth-registry
  pattern). The production image ships `client/dist`, not `client/src`, so the
  server cannot parse App.jsx at runtime. Registry entries: `{ path, section,
  title }`; section is the first path segment with a curated display-name map;
  title is a curated map for well-known pages, humanized path otherwise.
  Admin, sign-in, and system routes are excluded by the generator and can
  never appear in the list.
- D-1760: ONE shared server check `isPageHidden(path)` in
  `server/services/pageVisibility.js`. All server enforcement points call it;
  nothing re-implements matching. Client filtering uses a public no-auth
  endpoint `GET /api/page-visibility/hidden` returning hidden patterns only.
- D-1761: matching semantics. Normalize by stripping a single trailing slash
  (root `/` stays). An exact rule matches a concrete path segment-by-segment,
  where a `:param` segment in the rule matches any one segment. A section rule
  `/x/*` matches any path strictly under `/x` (at least one more segment).
  `/careers/*` therefore hides `/careers/salaries` but NOT `/careers` itself.
- D-1762: the public hidden-patterns endpoint returns patterns only
  (`[{pattern, scope}]`), never reasons, notes, or actor names, so no admin
  metadata leaks to the public.
- D-1763: the admin banner is client-side: an App-level wrapper checks the
  current path against the hidden patterns (from the public endpoint) and the
  signed-in user's admin role (auth context), and renders the banner with a
  Restore button calling the restore API. The SPA fallback serves the same
  `index.html` to admins, so the banner must render in the client.
- D-1764: reason codes reuse the profile set (`incomplete_profile`,
  `non_compliance`, `admin_decision`, `other`) plus `incomplete_content`;
  the UI offers the five, the server validates against the same five.

## Database (migration `20261208230000_page_visibility_rules.sql`)

Additive, idempotent. Scope every `pg_constraint` guard to its table (AGENTS.md).

- `page_visibility_rules`: `id uuid PK default gen_random_uuid()`,
  `pattern text NOT NULL`, `scope text NOT NULL CHECK (scope IN
  ('exact','section'))`, `is_hidden boolean NOT NULL DEFAULT TRUE`,
  `hidden_reason text`, `hidden_note text`, `hidden_by uuid REFERENCES
  users(id) ON DELETE SET NULL`, `hidden_at timestamptz`,
  `created_at timestamptz NOT NULL DEFAULT NOW()`,
  `updated_at timestamptz NOT NULL DEFAULT NOW()`,
  `UNIQUE (pattern, scope)`. Partial index on `is_hidden` where true.
- `page_visibility_audit` (append-only, never updated/deleted):
  `id uuid PK default gen_random_uuid()`, `action text NOT NULL CHECK
  (action IN ('hide','restore'))`, `pattern text NOT NULL`,
  `scope text NOT NULL`, `reason text`, `note text`,
  `actor_id uuid REFERENCES users(id) ON DELETE SET NULL`,
  `created_at timestamptz NOT NULL DEFAULT NOW()`.
  Index on `(created_at DESC)`.

## API contract (server slice owns; client slice consumes exactly this)

Base `/api/admin/page-visibility`, all routes `requireAdmin` +
`requirePermission('manage_page_visibility')`; hide/restore also
`rejectImpersonated` (mirror `routes/admin.js` profile-visibility wiring).

- `GET /api/admin/page-visibility/search?q&section&visibility&page&limit`
  → `{ results: [{ pattern, scope, section, title, is_hidden, hidden_reason,
  hidden_by, hidden_by_name, hidden_at, hidden_note }], page, limit, total,
  hasMore }`. Empty `q` means browse. `section` is a first-segment value or
  `all`. `visibility` is `all | visible | hidden`. Rows come from the registry
  left-joined to the rules table; a pattern with no rule is visible.
- `GET /api/admin/page-visibility/counts` →
  `{ total_routes, hidden_now, sections_hidden, actions_this_month }`.
- `POST /api/admin/page-visibility/hide` `{ pattern, scope, reason, note? }`
  → `200 { rule }`. `reason` required and in the D-1764 set. `pattern` must
  exist in the registry (exact) or be a valid section pattern derived from a
  registry first segment; admin/auth/system patterns → 400. Upserts the rule
  (`is_hidden = true`), writes an audit row, logs via `logAdminAction`.
- `POST /api/admin/page-visibility/restore` `{ pattern, scope }` →
  `200 { rule }`. Sets `is_hidden = false`, writes an audit row.
- `GET /api/admin/page-visibility/audit?limit` →
  `{ entries: [{ id, action, pattern, scope, reason, note, actor_name,
  created_at }] }`, newest first, limit capped at 100.
- `GET /api/page-visibility/hidden` (public, no auth) →
  `{ hidden: [{ pattern, scope }] }` — hidden rules only, patterns only (D-1762).

## Server enforcement (server slice)

All through `isPageHidden(path)` in `server/services/pageVisibility.js`
(with an in-memory cache invalidated on hide/restore; keep the cache TTL
short and document it):

1. `server/middleware/spaFallback.js`: before serving `index.html`, if the
   path is hidden and the requester is not an admin → 404 (same shape as the
   existing `notFound()`). Admin status via the existing optional-auth
   mechanism — trace it, do not invent a new session reader. Admin, `/api`,
   asset, and non-document paths are untouched.
2. `server/routes/sitemap.js`: filter `STATIC_URLS` and every dynamic URL
   entry through the shared check (a hidden `/careers/*` must also drop
   `/careers/:id` entries; a hidden `/jobs` exact drops `/jobs` but not
   `/jobs/public/:id` — that needs `/jobs/*`).
3. `server/controllers/discoverController.js` (`discoverSearch`): drop any
   result whose detail URL is hidden by the shared check.
4. Prerender: verify there is no separate general prerender shell beyond the
   SPA fallback (only `prerenderHelperProfile` exists as middleware); the
   fallback 404 + sitemap exclusion is the prerender behavior. If a separate
   shell exists, apply the same check there and note it in the receipt.
5. Audit any other server endpoint that emits page URLs in responses
   (e.g. media/marketplace search detail links): apply the shared check
   where a page URL is emitted, or list the endpoint with file/line as an
   out-of-scope finding. Do not silently skip; do not build out of scope.

## Client (client slice)

- Admin page `client/src/admin/pages/PageVisibilityPage.jsx` at
  `/admin/super/page-visibility`, mirroring `ProfileVisibilityPage.jsx`
  structure (search row, filters, results table, hide dialog, audit trail)
  and the mockup layout/copy/states. Register in
  `client/src/admin/adminRouteManifest.js`
  (`pageVisibility: defineRoute('/admin/super/page-visibility', { grant:
  'manage_page_visibility' })`) AND in `server/utils/adminSpaRoutes.js`
  (`'/admin/super/page-visibility'`). Trace how ProfileVisibilityPage is
  wired into AdminApp and mirror it.
- Admin banner (D-1763): App-level wrapper, orange, "Hidden from the public
  by {name}, {date}" + Restore button. Only for admins on hidden pages.
- Client filtering: `personaNavigation.js`, `footerNavigation.js`, and the
  command palette index (`paletteIndex.js`, shared with the Discover page)
  drop links whose path is hidden, using the public hidden-patterns endpoint
  (fetch once per session, cached in module scope; refresh after a restore
  from the banner). Trace the actual builders; do not assume their shape.
- Locales: every user-visible string in en/es/fr/ht/ar via `t('ns.key')`
  with NO `defaultValue` fallback; run
  `node scripts/splitLocaleCatalogs.mjs` after adding keys. Check which
  namespace ProfileVisibilityPage uses and follow it.
- Growth instrumentation: run `--write` then `--check` (coverage must be 1).

## Tests

- Server `server/__tests__/pageVisibility.test.js` (mirroring
  `profileVisibility.test.js`): hide/restore, 404 for public (guest +
  signed-in non-admin), admin preview (page loads), nav/search/Discover/
  sitemap exclusion, audit entries, grant gating (non-grant admin → 403),
  pattern vs exact matching (unit tests for `isPageHidden`, incl. `:param`
  segments and section boundaries), invalid pattern/reason → 400,
  admin/auth/system patterns can never be hidden.
- Extend existing sitemap and Discover suites where the shared check plugs
  in, if those suites cover the touched lines; otherwise cover in the new
  suite.
- Client fixture `client/scripts/pageVisibility.browser-check.cjs` following
  the `careersMarketplace.browser-check.cjs` pattern (esbuild bundle with
  mocks, headless-shell executablePath swap locally, restore before commit).

## Out of scope (list with file/line, do not build)

Scheduled hide/restore, bulk hide, per-role visibility. Any link-emitting
endpoint the server slice audits but does not cover.
