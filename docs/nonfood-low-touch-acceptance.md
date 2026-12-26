# Non-Food low-touch acceptance (second visual pass)

Base: current default `7a43279d3d19a771c56554412fba6c454f0cb549`.
Report measurement: `21ab79e75..1738f2e12`, sum of added and removed
lines of each listed source file, not a measure of whether its composed UI changed.
The companion CSV contains the exact 37 entries, their measured churn, actual
routes/consumers, classification, canonical reused styles/components and evidence.
Media inventory was reconciled against the sector's 24-entry roadmap; four
entries were outside the report's low-churn band, leaving exactly 20.

## Dispositions
- Logistics: five mounted route surfaces; New/Edit use the same CampaignDraftForm,
  allocation uses AllocationPreview, campaign search uses CampaignBrowser; actual
  guest delivery landing selected by DeliveryRoute. Verified their real components.
- Credit: Backfill and Money Out are protected route hosts of canonical large
  admin components; Cards has a currency overview and canonical manager;
  Licence hosts nine distinct existing sections. Customer Detail is a record
  embedded in Customers and Disputes, not a separate route. Funding submissions
  mounts only in the super-admin restaurant credit page, so no new non-Food
  route is invented. Its existing synthetic shared-fixture and actual restaurant
  consumer mapping are evidence, not a separate non-restaurant UI. The licence
  host test uses mocked child panels; the original sector's separate licence
  section fixtures prove their actual workflows, not this host screenshot.
- Media: separate mounted pages, composites and intentional no-change
  dependencies are explicitly categorized. Footer layout/links/legal modal,
  launch gate flags, deferred Creator gate, art, shared location provider,
  Media messages wrapper and shared MessagingWorkspace remain intact. Do not
  activate Creator or duplicate canonical wrappers.
- Invest: both actual mounted, protected surfaces use the original access
  projection and scoped own-entity requests. No approval, funding or live data.

## Narrow visual improvements
- Audit and Credit Overview section copy now uses already-shipped translated
  keys rather than hardcoded English. Audit duplicate description removed
  only from the repeated table card; the page introduction retains the full
  exact policy explanation.
- Cards wrapper no longer repeats the nested card manager's identical
  paragraph. Both independent refresh controls and existing grant/read/step-up
  contracts remain.
- Existing Credit namespace wallet-state label now actually translated in
  Spanish, French, Haitian Creole and Arabic (previously English copied into
  all locales). No new key, policy or API changes.
- Corrected test DTO shape to match server's actual account response; legacy
  fixture translator now honors flattened dotted keys the real i18next reads.
  New visual cases use actual Arabic/English catalogs and synthetic metadata,
  never real customer or payment data.

## Evidence
Focused browser runs against the isolated default-based checkout:
- 4/4 delivery guest/customer, campaign browse/draft/record, credit money and
  public terms suites. Extended current fixtures with loaded desktop and 320px
  RTL dark, 20px text for all five Logistics paths, Backfill, Money Out and
  Terms; original interaction/assertions preserved.
- 8/8 combined Credit/Invest suites: exact scoped synthetic card and financial
  admin contracts, independent read/error states, customer/ledger/audit/overview
  loaded 320px and desktop, licence tab keyboard and host, actual Investments
  and My Raises pages. No additional write scopes or actual operations.
- 23/23 source contract checks (Credit localization, request scopes, Media
  routes and accessibility, redesign locale completeness).
- Polished Credit customer/read-only audit/ledger/overview fixture reran and passed after localized copy and actual synthetic DTO correction.
- Polished cards metadata-only read-only visual fixture independently passed
  320px RTL dark enlarged text and desktop; no credentials or real card actions.
- All new non-Media screenshot pairs under
  `/tmp/oxsteed-nonfood-ux-acceptance/` (36 PNGs including a few adjacent
  canonical campaign consumers). Screenshot viewport and source font
  preference are simulated in Chromium; no physical device or production
  acceptance claim.
- 5/5 Media selected browser reruns include real component interaction and loaded layouts, with
  additional post detail/reply and owner-only held-post appeal visual entries:
  72 screenshots at /tmp/oxsteed-media-loaded-UkgnnK.
  Existing actual built MediaMessages evidence from the original sector is
  retained; no shared messaging code changed by this pass.

Existing source and test fixtures are not a claim of production credentials,
provider activation, live data, actual execution, or hardware verification.
Global navbar/footer, MediaFooter and shared messaging unchanged.
