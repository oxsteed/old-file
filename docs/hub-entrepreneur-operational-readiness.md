# Haiti entrepreneur workflow — operational code candidate

This is the engineering continuation of the existing Hub entrepreneur trial on the same PR. It does not authorize a deployment, real funds or physical custody activity. Keep the trial as an independent test-only regression benchmark and retain existing USD marketplace and warehouse routes.

## Operational release boundaries

- The operational Hub APIs use separate `/api/logistics/hub-operations`, `/hub-commerce`, `/hub-finance` and `/hub-materials` paths, with authenticated actors, country on file, scoped domain authority and explicit feature checks. The old `/api/logistics/hub` trial remains an isolated test/development-only entry point, never a money authority.
- The common operational gate requires both `OXSTEED_HUB_OPERATIONS_ENABLED=true` and `WMS_RUNTIME_ENABLED=true`; it fails closed if trial mode is enabled. Each operational domain must also independently verify its required DB role, permissions, custody, country, canonical payment and other prerequisites. The gate is not proof that a site or financial service is authorized for launch.
- Migrations install source-backed schema and constraints using the normal immutable migration journal. They do not enable a site, provision a real operational login, or approve a merchant, price, fee, Station or product. Restricted roles must be provisioned by the authorized operator and verified with least-privilege runtime checks.
- HTG amounts are exact integer minor units. No implicit USD conversion, fictitious opening balances or test ledger appears in operational routes. Approved/rate revision and exact accepted total are pinned before any debit or authorization. Authorization expiry must be explicit: never treat an outstanding hold as a collected sale or silently renew it.
- Inventory allocation and custody commands use canonical WMS records and append-only evidence. Manufactured output remains quarantined until independently released. Do not duplicate inventory via the legacy product or cart warehouse stock path.
- A linked parcel and exact authorized receipt/collection—not a typed package label or local confirmation—must authorize captured payment and merchant earnings. Refund and cancellation states reflect committed canonical reversals; failures remain visible/retryable.
- Accounting must distinguish held funds, net sale earnings, current partner payable balance, actual posted expenses and pending/unavailable cost evidence. A profit number must be absent when authoritative cost allocation is incomplete. Zero-fee policy remains until approved seller terms and refund-safe canonical fee semantics exist. Never infer a fee or tax decision from test values.

## Acceptance checklist

| Step | Acceptance evidence required |
|---|---|
| Business / site | Authenticated Haitian merchant can request onboarding; authorized separate operator approves exact custody, site and capacity; unrelated actors denied. |
| Pallet + workstation | Live scoped availability, immutable approved exact HTG quote, canonical funding, no overlapping overbooking, cancellation/expiry/refund. |
| Dock / receiving | Scoped appointment, gate evidence, receipt exact SKU/lot/quantities, independent physical reconciliation, no unsourced inventory credit. |
| Jobs / manufacturing | Authorized assigned job; exact BOM approved independently, occupied workstation, exact stock issue/output quarantine, actual labor and material evidence. |
| Quality | Failed checklist stays quarantined; independent release only after valid QA, no ordinary count correction or publication bypass. |
| Marketplace / checkout | QA-released WMS lot mapped to one catalog source; exact selected Station and HTG quote, no legacy stock mirror/cart bypass, no duplicate hold or oversell. |
| Fulfillment / Station | Canonical WMS allocation/pick/pack/stage/ship, exact Station parcel custody, verified recipient and separate authorized clerk, no phone/address dependency where supported. |
| Earnings / refund | Hold until verified delivery/collection, exact canonical posting/replay/cancel/refund, no funds credited on premature shipping or wrong actor. |
| Reconciliation | Canonical transactions and immutable cost evidence; 100 produced, 10 sold, 90 left; earnings/costs and inventory valued at exact denomination and rounding. No fabricated margin if source data is unknown. |

The existing isolated `server/staging/hub/journey.test.cjs` and `client/scripts/hubTrial.browser.cjs` are mandatory regression evidence after the CI fix, not a replacement for actual operational-route and native database evidence. Keep the distinction between test/demo balances and real journal fixtures visible. Launch requires real supplier/provider contracts, approved local operating and tax policies, facility and workforce readiness, secure role/credential provisioning, and physical operational validation. No real-world launch is implied by a passing test.

## Scope boundaries that must remain visible

- The operational rental flow uses independently approved all-inclusive HTG reservation terms and explicit customer funding. The separate WMS charge ledger is not a wallet debit instruction. Metered storage/handling invoices and refundable deposits now have separate owner-approved workflows; they require accepted rate/contract terms and are never represented as collected revenue or charged by a background process.
- Failed QA output remains quarantined. A recorded disposition/rework request is not authority to destroy or recycle physical inventory. Actual disposition execution requires an independently authorized exact lot-level inventory transaction with provenance and cost treatment; the implemented disposal guard records canonical negative stock once. Rework retains quarantine and never bypasses the original failed seal.
- The first operational commerce flow is one verified SKU/lot per order. Multi-item or multi-merchant fulfillment is not represented as supported by a single-stock reservation. Merchant shipping uses its own explicitly approved canonical HTG parcel quote; no automatic FX. Physical custody, staffed Stations, transport, supplier contracts and private-device identity checks still require operational readiness.
- The accounting statement reports operating margin over verified linked records, not an unrestricted full general ledger or tax filing. No nonzero fee, deposit, meter rate, duty or tax status is assumed from a test fixture. A negative balance or missing evidence is shown as such.
- The three project branches remain independent. Before an eventual authorized merge sequence, reconcile shared CI jobs, registry/encrypted column changes, contact-read inventories, background workers and overlapping Station/Logistics code against the then-current default branch. Re-run combined migration and security checks; independent green PRs do not prove the combined result.

## Composed native regression

`server/__tests__/hubComposedNative.db.test.js` exercises the actual restricted operational manufacturing, procurement, commerce, financial journal and collection services in one disposable PostgreSQL database, rather than directly seeding finished-goods stock or a trial wallet. It starts from synthetic approved facility, upstream supplier allocation and worker authorization, then verifies real code paths for exact HTG rental funding (500 minor), source procurement (2,000 minor), Dock booking and observed arrival, intake and receipt reconciliation, material allocation and putaway, authorized labor settlement (1,000 minor), independent BOM/quality authorization, 100 units manufactured, quarantined, and independently QA released. Ten units are allocated and fulfilled, with an actual merchant-funded HTG parcel quote and escrow, recipient-only pickup PIN (incorrect PIN refused), exact-once Credit collection, and 90 available units remain. Gross is 5,000 minor, recognized COGS 300 and remaining production cost 2,700. The statement verifies margin of 4,200 minor minus the actual shipping quote, with no invented platform fee. The canonical ledger entries, restricted WMS movements, and assertions are real software; the facility, upstream authority and physical transport are synthetic test premises. The mandatory isolated native CI wrapper includes this composed case alongside finance, commerce and procurement. A hosted green run is still required before release consideration.

The composed fixture used a synthetic HTG 781.50 shipping quote on HTG 50.00 gross. After HTG 5.00 in rent and HTG 3.00 of recognized production cost, the journal showed an operating loss of HTG 739.50. Real shipping terms require independent approval before launch.

## PR 1673 integration checks

After syncing the operational branch at `e93975e`, both test paths share setup in `server/staging/hub/fixture.cjs`. The operational tests retain their own site, grant, funding and quality schemas. The trial tests use savepoints to exercise alternative outcomes on a single prepared lot without carrying their effects into the next case.

In the isolated trial, the statement compares each expected transfer from orders, rentals and production with its ledger entry by custody, reference, kind, payer, recipient and amount. The statement reports missing, unexpected and mismatched entries separately. The sample purchase reconciles the pallet rental, workstation rental, labor payment, buyer charge and merchant credit. Returns and cancellations must also reconcile. The trial's sample fee and margin apply only to its fixture. Use the operational statement for the parcel charge and the verified costs of a funded order.

The disposable marketplace regression now removes only internal products seeded for job kits by migration 662. A cascading table reset reached protected Hub custody tables even when they contained no rows. The new setup preserves the immutable history guards and the original empty-catalog and weighted-rating assertions.

| Local command | Evidence |
| --- | --- |
| `npm --prefix server run test:hub` | 14 passing tests, including failed QA, expiry before payment, unclaimed returns, separate assisted pickup, and detection of three injected accounting errors |
| `node --test --test-concurrency=1 client/scripts/hubTrial.browser.cjs client/scripts/hub{MaterialProcurement,OperationalRoutes,Safeguards}.browser-check.cjs` | 17 passing Chromium tests. The trial uses the HTTP adapter and an in-memory database. Operational screen tests use synthetic API responses. |
| `node scripts/hub-native-ci.cjs` from `server` | 10 passing tests in six independent clones of a PostgreSQL 17.12 template migrated through `20261231194030`. The wrapper covered finance, commerce, procurement, production through pickup, metered invoices and deposits. |
| `node scripts/runPass6DataPublicNative.cjs` from `server` | Freshly migrated loopback PostgreSQL 17 template. The data suite and all four public marketplace checks passed in isolated clones. |
| `bash server/scripts/test-hub-dock-operational.sh` and `bash server/scripts/test-hub-quality-disposition.sh` | Both native tests passed on disposable clusters. The Dock test used its loopback TCP option. |

Use a named disposable database as specified in the test wrappers. Keep all provider credentials and deployment flags outside these checks. No live payment, device, customer identity or physical handoff was tested.
