# Footer pages audit, 2026-12-22

Emile asked for every footer destination reviewed for the best experience:
Explore (Discover, Find Help, Order Food, Shop, Browse Jobs, Food Truck),
Services (Direct, Delivery, Media, Logistics, Tool Rental, Pricing),
Resources (How It Works, Learn DIY, Community, Interview, Salaries, Trust),
Company (About, Careers, Companies, Press, Referral, Blog), Account
(Post Job, Helper Dashboard, Business Workspace, Credit, My Careers,
Join Code, plus guest Login/Join), and Support (Help, Report, Safety,
Verification, FAQs, Status). Quality and long-term stability were
prioritized over speed. Two passes: code review of each primary page
component plus automated scans, then a browser fixture over the
information pages and a re-scan of every fixed class.

## Long-term system, deletions, gate

- System: a footer destination registry gate
  (`client/scripts/footerPagesAudit.test.mjs`, wired into `build:ci` as
  `test:footer-pages-audit`) plus a browser fixture
  (`client/scripts/footerPagesAudit.browser-check.cjs`,
  `test:footer-pages-browser`). Every footer destination maps to exactly
  one primary page component; adding a footer link without registering and
  auditing its page fails the gate, and removing a link without removing
  its registry row fails too.
- Deletions: the dead Shop quick filters (In Stock / Discounted / On Sale
  checkboxes with no state and no server support; browse already filters
  to available products), the duplicate Shop popular-category pills (they
  duplicated the category grid and searched the English category id), the
  duplicate Community call-to-action set inside the participate accordion,
  the duplicate Support "My tickets" link that pointed at escalation
  (there is no my-tickets list route), disabled-button loading skeletons
  in Shop, and the investor-mode self-navigation in the dashboard that
  spun forever.
- Gate: registry completeness, route existence in `App.jsx`, footer label
  keys in all five locales, no dead controls or `#` links, no nested
  links, no duplicate `data-track` ids, and pinned regressions for every
  defect class fixed below. The fixture renders Community, Blog, Press,
  FAQs, Safety, Trust, Referrals, and Food Trucks in en/es/fr/ht/ar,
  light and dark, at 320/390/1360px, opens every accordion, and asserts
  no horizontal overflow, no duplicate visible link, 44px primary
  targets, and primary-button contrast of at least 4.5:1.

## Decisions

- D-2960: footer destinations are registered and gated as above. A footer
  link is a promise that its page was audited; the registry is the record.
- D-2961: an error is never rendered as empty. A failed load says so,
  with a retry where recovery is possible, in an alert region. Applied to
  Discover popular listings and search, Shop products, Food Trucks
  load-more, Support staffing areas, Pricing registry and quote, Verify
  initial load, Direct services, and the Salaries employer typeahead.
  Pricing also distinguishes loading and invalid amount from unavailable.
- D-2962: dead and duplicate controls are deleted or wired, never left
  as decoration. One home per destination and control. Applied to the
  deletions above, Discover result cards (links were nested inside a
  card link), the Direct coming-soon category (now selectable, showing
  the honest empty state instead of a disabled dead button), and
  duplicate `data-track` ids in Discover, Delivery, Business Hub, and
  Learn (renumbered; growth registries regenerated).
- D-2963: no raw enum, server error, or English status text in
  user-visible UI. Status badges and detail rows, Verify identity and
  recovery method/status, Pricing country options, and the Direct load
  error now render translated labels; timestamps and prices use the
  selected locale. One documented exception: Support Report shows the
  server message verbatim because it carries the actionable warranty
  direction (D-1789) and the request sends `sender_language`.
- D-2964: collapsed or hidden regions are not focusable. Post Job
  requirement details are `inert` while collapsed (they were
  `aria-hidden` with focusable selects), and accordions expose
  `aria-controls` with panel ids (FmAccordion, Delivery FAQ).

## Contrast, mobile, light/dark, locales

- Footer information pages and About used the theme primary color as a
  solid button background with white text; in dark mode that is about
  2.8:1. Solid buttons now use the action token pair, accent text uses
  the muted-orange foreground token. Status badge colors were lightened
  for the always-dark status page. The shared `.ox-btn` gained a 44px
  minimum height (it rendered 34px), and jump links, search, load-more,
  tabs, chips, and card actions on audited pages meet 44px targets.
- Physical CSS properties on audited pages became logical properties
  (`text-align: start`, `padding-inline-start`, inline margins), the
  Food Trucks card arrow flips in RTL, and the Discover chevron rotates
  in RTL. Inputs on audited pages use 16px text so iOS does not zoom.
- Sixteen new keys were added in all five locales with real translations
  (error, retry-adjacent, status detail, country, and recovery status
  strings). "Local Food Directory" stays identical across locales: the
  i18n gate records it as a canonical brand value, so translating it was
  reverted. `verify:i18n` and the locale shard generation pass.

## Page notes

- Discover: popular/search errors retry instead of reading as empty;
  result cards are articles with separate title/action/helper links;
  alert radius is translated; chips and remove actions meet 44px.
- Shop: dead filters and duplicate pills deleted; category filter is a
  real radio group; load failure alerts with retry instead of the
  no-products empty state; cart and filter dialogs are labelled.
- Food Trucks: load-more failure alerts instead of looking like the end
  of the directory.
- Direct: load error is translated with a working retry (reload token,
  not a no-op state set); coming-soon categories are selectable; price
  formatting follows the selected locale; unavailable services no longer
  dim their text below contrast.
- Delivery: FAQ panels are wired with `aria-controls`; signed-in page
  duplicate tracking ids renumbered.
- Pricing: quote states are honest (loading, invalid, error, ready);
  registry error retries; country names translated; tabs and calculator
  inputs meet target and text-size minimums.
- Community: one call-to-action home (page bottom); the accordion copy
  was deleted.
- Salaries: employer search failure alerts instead of empty suggestions.
- About: solid/accent split, 44px contact links, decorative journey
  numbers hidden from assistive tech, hero visual has an image role.
- Post Job: collapsed requirement details leave the tab order.
- Dashboard: investor mode renders the customer dashboard with its
  persona notice instead of navigating to itself and spinning forever;
  the spinner is a labelled status region.
- Support: staffing-area failure alerts with retry and still allows
  sending a ticket; one escalation link; area and submit controls meet
  44px and use the solid action token.
- Report: guests who submit see "Back to Help", not a dashboard link
  that bounces them to login.
- Verify: initial failure retries instead of showing loading and error
  together; identity and recovery statuses are translated.
- Status: badges and details translated, locale-aware timestamp, 44px
  refresh, badge colors readable on the dark page.
- Helpers, Order Food, Browse Jobs, Media, Logistics, Tool Rental,
  How It Works, Learn, Interview, Careers, Companies, Press, Referral,
  Blog, Business Workspace, Credit, My Careers, Login, Join, Safety,
  FAQs, and Trust were reviewed in both passes; no dead, duplicate,
  false-empty, or untranslated defect was found beyond the shared
  accordion, button, and tracking fixes above. Large pages (Learn,
  Business Hub, Credit) were scanned for the audited classes rather than
  rewritten.

## Verification

Recorded in the pull request receipt: gate test, browser fixture,
`verify:i18n`, growth instrumentation check, full client `build:ci`,
full server suite, and CI on the exact head. No merge, deploy, or
live-data action was taken; merging into `backup` waits for the
coordinator.

## Expanded findings (same day, second review)

- D-2965: empty is honest about why. Unfiltered empty states (Shop,
  Jobs, Tools, Careers, Companies, Media) no longer blame filters or
  offer a clear-filters control that does nothing; duplicate clear and
  browse-all controls that ran the same reset were deleted, as were the
  duplicate post-a-job and list-a-tool links inside empty states. A map
  without a key lists its places instead of only claiming unavailable.
- D-2966: loading is not zero. Dashboard summary tiles show a dash and
  a loading label until the summary exists, never $0 or all-on-track.
- D-2967: identity and status never contradict themselves. The footer
  Springfield fallback is presented as the brand home, not the
  visitor's location. The status headline ranks a known outage or
  degradation above checks still running. The pricing calculator shows
  its rate, minimum, and cap next to the fee so it cannot appear to
  contradict the rate card (jobs 7.1%), and the retail channel label is
  a label again, not a sentence. Business Hub maintenance status,
  category, urgency, bill-to, and unit labels are translated.
- D-2968: Verify is completable or it does not offer the control. Both
  Verify pages render inside the shell with navigation, footer, and a
  real page title; controls have button affordance and 44px targets.
  Enrollment has no false Haiti default, validates age on the client
  exactly as the server gate does (adults only), and stays disabled
  until the form can complete. Web recovery offers only the station
  procedure, the one method that can complete from the web; face and
  trusted-person recovery start in person and the page says so.
  Secondary list failures warn instead of reading as empty, a
  non-active identity warns that credentials may not verify, unknown
  tiers render as unknown, and the products page states the invite
  access path honestly with a support route. No legal or live identity
  behavior changed.

## Per-page matrix (deep redo, 2026-12-23)

Counts are static evidence from each primary component (buttons/links/forms/inputs in source);
fixture evidence covers the eight information pages in five locales, both themes, 320/390/1360px.
Every page: route exists in App.jsx, footer label key exists in en/es/fr/ht/ar, no dead control,
no nested link, no duplicate data-track (gate). Live legs not verified for any page: production
data, real accounts, payments, sends, and deploys were not touched; authenticated and money
flows are code-and-fixture verified only.

| Route | Buttons | Links | Forms | Inputs | Finding / fix |
|---|---:|---:|---:|---:|---|
| /discover | 8 | 13 | 0 | 1 | Popular/search error retry; nested card links split; translated radius; 44px chips. |
| /helpers | 13 | 1 | 0 | 1 | Shell nav/footer/meta present; directory states reviewed; no dead control found. |
| /restaurants | 11 | 7 | 1 | 3 | Food home states reviewed; map places list fallback when no map key. |
| /products | 11 | 0 | 0 | 5 | Dead quick filters and duplicate pills deleted; radio categories; error not empty; honest unfiltered empty. |
| /jobs | 10 | 0 | 0 | 0 | Empty distinguishes filtered from none posted; duplicate post-job link deleted. |
| /food-trucks | 3 | 4 | 1 | 1 | Load-more error alerts; RTL arrow; fixture-rendered all locales/themes/widths. |
| /direct | 4 | 7 | 0 | 3 | Translated load error with working retry; coming-soon selectable; locale prices; no dimmed text. |
| /delivery | 1 | 3 | 0 | 0 | Guest landing FAQ aria-controls; signed-in duplicate tracking ids renumbered. |
| /media | 7 | 11 | 0 | 0 | Honest empty heading; error retry; duplicate tracking checked. |
| /logistics | 0 | 3 | 0 | 0 | Campaign empty already honest; procurement access failure reviewed. |
| /tool-rentals | 11 | 2 | 0 | 0 | Empty distinguishes filtered from none listed; duplicate list-tool link deleted. |
| /pricing | 2 | 0 | 0 | 5 | Quote rate/minimum/cap shown; retail label fixed; honest quote states; translated countries. |
| /how-it-works | 1 | 5 | 0 | 0 | Static guide links route-checked; no dead control found. |
| /learn | 144 | 17 | 7 | 94 | Duplicate tracking ids renumbered; cohort duplicate controls distinguished. |
| /community | 0 | 3 | 0 | 0 | Duplicate CTA set deleted; fixture-rendered. |
| /careers/interview-tips | 0 | 4 | 0 | 0 | Static content route-checked. |
| /careers/salaries | 3 | 3 | 2 | 8 | Employer search error alerts instead of empty suggestions. |
| /trust | 0 | 3 | 0 | 0 | Fixture-rendered; accordion aria-controls via FmAccordion. |
| /about | 0 | 5 | 0 | 0 | Solid/accent contrast split; 44px contacts; decorative numbers hidden. |
| /careers | 12 | 1 | 1 | 20 | Duplicate clear/browse-all deleted; clear only when filtered. |
| /careers/employers | 3 | 4 | 1 | 8 | Clear only when filters applied; empty honest. |
| /press | 0 | 3 | 0 | 0 | Fixture-rendered all locales/themes/widths. |
| /referrals | 0 | 4 | 0 | 0 | Fixture-rendered; guest panel state reviewed. |
| /blog | 0 | 4 | 0 | 0 | Fixture-rendered all locales/themes/widths. |
| /login | 4 | 5 | 1 | 6 | Page title/meta added; auth nav and footer present. |
| /join | 12 | 9 | 2 | 6 | Auth nav, meta, footer present; forms reviewed. |
| /post-job | 44 | 5 | 0 | 24 | Collapsed details inert; checkbox role on header only; Enter/Space toggle. |
| /dashboard | 0 | 0 | 0 | 0 | Investor self-navigation deleted; false-zero tiles fixed; spinner labelled. |
| /business-hub | 106 | 21 | 2 | 74 | Raw status/category/urgency/bill-to/unit labels translated; duplicate tracking renumbered. |
| /oxsteed-credit | 60 | 11 | 11 | 22 | Holds/pending attention buttons switch activity tab; states reviewed. |
| /careers/me | 2 | 1 | 0 | 0 | Secondary load failures warn with retry instead of silent null sections. |
| /support | 3 | 2 | 1 | 5 | Areas error retry; duplicate escalation link deleted; 44px controls. |
| /support/report | 1 | 4 | 1 | 7 | Guest success goes to Help, not dashboard bounce. |
| /safety | 0 | 3 | 0 | 0 | Fixture-rendered; one home per CTA. |
| /verify | 21 | 1 | 7 | 28 | Shell/meta, affordance, no HT default, age validation, completable recovery, degraded warning. |
| /faqs | 0 | 4 | 0 | 0 | Fixture-rendered; accordions open in fixture. |
| /status | 1 | 2 | 0 | 0 | Translated badges/details; severity order; locale timestamp; contrast. |

Unverified live legs, named: signed-in role dashboards beyond customer, Credit money
movement and holds release, Verify enrollment/recovery against live identity data, support
ticket submission, job posting submission, checkout and payment, newsletter subscribe,
join-code redemption, and production map tiles (no key in this environment). These need
seeded-account live audit; nothing here claims them.
