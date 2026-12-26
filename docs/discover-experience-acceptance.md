# Discover — footer Explore design and reliability follow-up

Baseline `ffd6431d52f7a62511ad9e977d7cdd2d311b4a7d`. Active route:
`/discover`; the Media link modal embeds the same page. Global navbar,
footer, PageShell and global design CSS are unchanged.

## Active source and duplicate

Vite's actual configured resolver order is
`.mjs, .js, .mts, .ts, .jsx, .tsx, .json`.
Using its `resolveConfig(...).createResolver()` resolved both
`./pages/DiscoverPage` from App.jsx and `../DiscoverPage` from the Media
link modal to `DiscoverPage.jsx`. The 353-line `DiscoverPage.tsx` is an
older dormant duplicate: no direct product import was found. An initial
esbuild fixture using its own default extension order selected the older
TSX and attempted to bundle unrelated navbar/i18n code; it did not test
the deployed page. The fixture and both live imports now explicitly use
`.jsx`, avoiding that cross-tool ambiguity without changing product route,
gate or behavior. The dormant TSX is retained pending a separate archival
decision, not counted as a second mounted surface.

## User-visible changes

- A real search form on the page, not a prompt to return home. Query,
  typed city/area, all five listing-type filters and explicit opt-in device
  location use the existing Discover URL/API parameters. Editing or clearing
  locality clears stale coordinates. Radius controls only appear for valid
  coordinates; an invalid partial or zero-zero link fails closed until the
  user edits/clears it. Search and popular requests use the actual radius.
- Responsive listing cards present actual result type, details, legitimate
  badges, price hint when present, measured distance only for a known
  origin/valid coordinates, match reasons, freshness and existing view/bid/rent
  destinations. Related helpers and Pages & actions retain their shared
  access/visibility gates. Map remains lazy and pins only valid mapped rows
  linked to their actual destinations; generic link wording is opt-in on the
  shared map place DTO (restaurant default View menu retained).
- Independent popular/search, incremental page and saved-alert loading and
  failures. Incremental retry uses the same offset and retains previously
  loaded rows. A synchronous lock and unique row identities avoid duplicate
  submissions/cards; exact actor, preview, URL and request-generation checks
  prevent late prior results from overwriting current state. The shared
  page hidden-pattern cache refresh also invalidates results.
- Saved alerts are manageable even without a current query. They reopen
  their own stored keyword/coordinates and effective server radius (5–150
  miles), never the current filter. The existing server stores no listing
  type or typed city; the UI clearly states the broader keyword/all-types
  scope and shows whether coordinates or all locations are saved. No alert
  is sent automatically. Account-scoped recent query storage is best-effort;
  the old unscoped key is not migrated because ownership cannot be verified.
- Shared recent-helper views stay available only for currently visible helper
  destinations; that shared public-profile history store is device-local,
  not account-attributed. No shared storage migration or cross-product
  changes. Shared palette fuzzy matching is preserved: its broader
  suggestions remain independent of public listing matches and their failures.
- All new customer strings are localized in the five core locales
  en/es/fr/ht/ar, with legacy and common namespace parity. Other catalog
  languages retain existing English fallback. Arabic active title and
  action labels were corrected and mixed-direction user text is readable.

## Remaining product constraints

The separately addressed server-side visibility and pre-LIMIT locality
findings are not changed by this UI commit. Typed locality cannot filter
product listings; keyword search is required for products because the popular
endpoint has no product shelf. Geographic filtering applies only where
supported coordinates are known; tool/product listing search is not promised
as a strict geographic boundary. Search result totals come from the server's
bounded ranked result set, not a claim of total marketplace inventory.
Saved alerts have no type/text-location fields, explicitly described in
the UI. A schema extension would require a separate product/API decision.

## Verification

- Actual JSX route fixture: `cd client && node --test scripts/discoverExperience.browser-check.cjs`.
  Synthetic loopback, actual compiled shared/app CSS, actual palette index,
  browser permission-controlled synthetic location and stubbed external map.
  Covers keyword/type/locality/geo/radius, invalid links, map pins and
  wording, search/popular/page/alert failure and retry, pagination duplicate
  suppression, late queries, account/preview/hidden-scope changes, exact
  stored alert scope/save/remove and recent query separation. Arabic RTL
  dark 20px text at 320/390/1280 includes keyboard, loaded/empty state,
  overflow and 44px interactive-target checks.
- Focused static contracts include progressive access/Discover, map, public
  trust, command palette Discover/visibility/live, footer pages, restaurant
  discovery/accessibility and radius. Locale gates: `npm run verify:i18n`,
  `npm run test:no-duplicate-json-keys`, `npm run test:locale-shard-loaders`.
- Full build/typecheck deferred to the root integration run. No live
  listings, map credentials/tiles, alerts, emails or other production writes
  were accessed or triggered.
