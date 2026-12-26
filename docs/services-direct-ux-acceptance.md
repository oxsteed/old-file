# Services: OxSteed Direct customer experience

## Surface and route inventory

| Surface | Canonical implementation | Verification |
| --- | --- | --- |
| /direct (also home embedded Direct preview) | DirectCatalogLanding / DirectCatalogPanels | Responsive loaded catalog, category selection, search, errors, same-offset pagination retry, exact capability actions |
| /direct/skills | DirectCatalogDirectoryPage skills | Shared cards, localized search and links to real Direct categories; static route contract |
| /direct/services | DirectCatalogDirectoryPage services | Scoped URL filters, exact count, page navigation, same-page retry and stale response isolation |
| /direct/tools | DirectCatalogDirectoryPage tools | Shared layout, tools are OxSteed equipment, not peer rentals; retain /tool-rentals destination |
| /direct/service-area | Existing server-rendered directServiceAreaPage.js | Preserved reloadDocument links and SPA fallback route; this is not a broken duplicate |
| /direct/request-quote; /request-quote; /quote-request | DirectPortalPage request | Shared quick/detailed draft, actor+linked service scope, canonical selection, upload/retry safety; alias routes unchanged |
| /direct/request-quote/thanks | DirectPortalPage thanks | Existing quote receipt flow; booked=1 uses current-authorized exact job record, not quote-queued copy |
| /direct/view-quote | DirectPortalPage lookup | Ref/ZIP, explicit email challenge and verify; old scope details cleared immediately |
| /direct/book-slot | DirectBookSlotPage | Canonical service identity, actual server slots, authenticated hold/book, no stale follow-up booking; booking confirmation route |
| /direct/quotes/:id, /direct/book/:id, /direct/jobs/:id, /direct/payments/:id/proof, /direct/payments/:id, /direct/jobs/:id/change | DirectPortalPage participant case adapters | Shared scoped portal treatment, role/route separation unchanged, exact quote/receipt evidence; one action set under the matching controls |
| /direct/history, /direct/support, /direct/account | DirectPortalPage participant modes | Shared portal treatment, exact actor and selected request boundaries; named read failures/retry |
| /direct/admin/* | Separate DirectAdminPortalPage and admin catalog | Explicitly out of this customer-facing group; untouched |

The Direct tools equipment directory is deliberately distinct from the
peer-owned Tool Rentals marketplace; Direct skills are company-run service
categories, not the helper directory. The separate lazy catalog entry stays
independent of the much larger participant portal bundle. Global Navbar,
Footer, PageShell, AuthNavbar, root styles and access guards are unchanged.
Page-local nested main landmarks and duplicate main-content IDs are removed;
the existing PageShell alone provides the landmark.
The Home page continues to consume its existing named DirectCatalogPanels
export, with locally scoped styling.

## Verified issues corrected

- Old landing filtered responses overwrote category lifecycle/availability
  metadata; failed later-page requests were hidden while previous rows
  remained and incrementing again skipped a page. Scope-keyed results keep
  taxonomy independent of search; retry same offset, with actual loaded rows.
- Directory kept old rows/action links while fetching a new filter, cleared
  the selected category based on old data, and retry reset offset instead
  of retrying the failed response. Current query/locale/view/offset/retry key
  determines rows and count. Previous/Next reflect the existing server
  pagination contract; synthetic tests cover second page and exact retry.
  Companion server catalog correction ad0c29dd8908799af094d7d3420f824f87ed1b32
  (separate integration) computes global totals pre-page including empty pages
  and lifecycle independent of query.
- Old direct prices rounded minimum/whole amounts and fabricated USD/zero
  on unknown or failed formatting. Direct's persisted integer cents contract
  is retained, two decimal places shown with exact returned currency; null
  amounts remain unquoted/unavailable. Server Credit uses currency-specific
  minor units and old Direct debit read the wrong currency column. Separate
  commit 610b1986251cab229270d5b08c33ed3846a4e3cc binds the debit to authoritative
  quote_currency_code and refuses missing/invalid/unknown/non-two-decimal
  currencies rather than guessing conversion. USD/CAD/EUR exact amount
  preserved. JPY/KWD and other precision mismatches require a future Direct
  denomination contract/migration before Credit can safely spend them.
- Quote lookup once showed an old masked/verified record under edited
  reference/ZIP, with overlapping async requests. Changes clear all private
  results and verification; a held response cannot replace a new scope.
  Explicit lookup, send and verify remain separate.
- Linked service selection previously fell back to query-string IDs even
  after users removed that service, and mismatched service slug could override
  an explicit service ID. Exact selection derives from catalog; user may
  remove selected links intentionally; unknown selected IDs prevent submit
  until loaded or explicitly cleared. Guest/account/service-scoped session
  draft TTL and uploaded attachment retention remain intact. Upload lock and
  six-photo cap prevent submit while photos are still uploading; late operations
  cannot update a departed actor or navigate their current route.
- Slot selection survived service change, concurrent rapid requests and late
  held responses could book wrong scope. Book a canonical service with
  exact account/service scope, real server slots and a synchronous lock; no
  follow-up write after auth/route changes. Keep server's existing hold and
  transactional book contracts, guest sign-in return. Group slots by the same
  displayed local date. A successful instant booking used to land on generic
  quote-queued instructions; now verify the exact scheduled participant record
  before displaying a booked confirmation.
- Participant case initialized proof attachments from work photos and then
  submitted work photos as receipt evidence. Separate actual proofAttachment
  from work photos; pass explicitly entered receipt number in confirmationCode
  (as existing server validates) and paymentReference. Never synthesize proof.
  Read failure is not empty, exact case ID is checked, existing actions retain
  authorization and scope; duplicate accept/change controls removed, booking
  and proof submit actions placed beneath their inputs.
- Participant messaging switched selected case without clearing previous
  request/unsent draft. Current exact request detail, pending client message
  ID for unchanged retry, no sending old text to a switched request. This is
  only Direct support, not shared MessagingWorkspace. Account locations and
  case/history load failures have explicit retry.

## Evidence and limitations

Run from client:
- `node --test src/utils/directCatalogNavigation.test.mjs scripts/progressiveAccessDirect.test.mjs scripts/review-w7-ui.test.mjs scripts/footerPagesAudit.test.mjs`: 13 passed.
- `DIRECT_SCREENSHOTS=/tmp/oxsteed-direct-experience-final node --test scripts/directCustomerExperience.browser-check.cjs`: nine browser tests cover actual route components and compiled CSS, synthetic API transport, stale/failed catalog reads, pagination, explicit quote verification, exact proof payload, authenticated booking hold scope, linked-service quote draft removal, verified booking confirmation and support thread isolation. 320/390 px Arabic RTL dark at 20px; 1440 px desktop English/light. Fifteen local screenshots (landing/services/request/lookup/booking per viewport).
- Existing `directCatalogRouteSplit.browser-check.cjs` and `directQuoteDraftRecovery.browser-check.cjs` require integrated production dist, not built in this isolated worktree; root runs them at integration without weakening original contracts. No full typecheck/build here.
- Five core languages (en/es/fr/ht/ar), Direct uses the existing legacy
  translation catalog keys and normal split-generation pipeline (no separate
  Direct i18n namespace). Existing i18n verification and duplicate-locale checks passed.
- Server `npx jest --runInBand __tests__/directCreditPay.test.js`: 13 synthetic
  tests passed, adapter mocked. No ledger or payment operations executed.

Actual external service-area page, global chrome, live scheduling, provider
capacity, authenticated production data, physical mobile keyboard, email
delivery, actual uploads, messages or payment are not exercised. Browser
fixture uses route components and a synthetic shell/address input, not a
deployed full App. No production contact/booking/quote/payment actions.
Existing server owner/access/role, grant, financial and scheduling enforcement
remain authoritative. The Direct admin surfaces and other marketplace
directories are separate journeys and were not redesigned here.
