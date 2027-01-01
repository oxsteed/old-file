# Station and Hub review of the original 93 workflows

Review date 2027-01-01. The Dec 29 working inventory `OxSteed-93-workflow-tracker.csv` supplies the original IDs, titles and 18 priorities (★). Original review `cdf755d5`, prior inventory `50de501e`, original review base `62f7ccc8dee5a1fc3b574f665711bb281ead2b6f`; this combined source candidate is reconciled with `7c78faaeaafe8c87ab1ff257909bc74a7cf9080a` on `old-files-claude`. Each row has one status. The final column keeps the original acceptance gap visible, even when part of the code works.

**93 reviewed. No physical pilot or production acceptance claimed.** The counts measure the strongest evidence for a slice of each workflow in this review. Every row retains work or verification. “Open” means no complete path was verified in the areas checked.

- **Tested slice (34)**. A relevant part passed locally on synthetic fixtures in this branch or its exact independently integrated source candidates.
- **Source only (33)**. Related source or contract exists. Verify the specific acceptance case.
- **Fixture only (11)**. Isolated evidence or prototype only. No operational mount inferred.
- **Open (11)**. Workflow connection or demonstration still missing. Links identify nearby code.
- **Owner decision (4)**. An explicit policy or site decision is required.

## What changed since the inventory

- #1672 (Mail), #1673 (entrepreneur workflow) and #1674 (printed Credit) were combined in #1675 (`831c144c`). #1677 (`78739bfc`) extended operations and settlement. This review keeps the existing services and did not replay the feature branches.
- #1671 and #1682 are included in the reconciled baseline. Draft #1681 (`b5d51987`) handles Business Hub catalog projections. Its changes to `hubCommerceNative.db.test.js` and `wmsStagedCustodyIsolation.test.cjs` are in other sections. Preserve both sets of assertions. No Business Hub, encryption or release branch changes.
- This batch verifies the Hub receiving grant against the active invitation, appointment, facility and current funded rental. The operator explicitly inspects the pallet. Damage, expiry and uncertain condition can only go to quarantine. Release requires reconciled quantity. Sites with only gate-arrival operations retain their existing path.
- For transported Hub sales, the destination counter now verifies the released lot, shipped quantity, authorization, marketplace totals, escrow, carrier handoffs and precise shelf before collection. The return leg requires the independent authorized origin Station clerk and exact pre-release custody before canonical parcel delivery, then delivered custody before acceptance and refund. Simulated postings use the canonical transaction, including rollback on late failure.

- Additional independently tested source-only candidates: staffed device/session and shift recovery, printed identity/PIN proof, mixed good/damaged intake, sealed multi-box reconciliation, and whole intact storage-only depositor pickup. No new operational gate enabled or SQL moved to the migration runner. W03 and W06 separately change canonical WMS movement/position/inventory constraints or guards; **do not co-promote their staged SQL** without a combined schema/upgrade, classification/ACL/registry, legacy QA, sale, disposition and rollback review and native concurrency proof. Neither candidate authorizes the other's lifecycle.

- Second reviewed source-only batch adds private Station capability/qualification evidence, a bounded finished-lot recall impact projection, sealed cross-docking, tenant-scoped downloadable audit evidence, a nonserialized branch-transfer chain, and strict parcel-claim outcome guards. Existing gates remain off; no active DDL. W16 shares canonical WMS movement/view extension points with W03/W06: these staged SQL candidates each require separate fixture clusters and an intentional combined schema, role, registry and backward-compatibility review before promotion. Hosted full mounted/native checks remain pending.

## Evidence and limits

- [Composed journey](../server/__tests__/hubComposedNative.db.test.js) uses actual PostgreSQL services with disposable restricted Hub roles. Site, identities, rates, supplier and job prerequisites and balances are fixtures. It books an appointment, records gate, yard, door and departure events, receives goods, produces and releases a batch, sells, picks and dispatches. It reconciles the customer's charge, earnings, costs and remaining inventory in integer HTG minor units. The last-stock race runs separately after statement checks.
- [Parcel routes](../server/__tests__/helpers/hubStationJourney.js) use mounted Express handlers and signed synthetic users. The buyer obtains a private pickup code in an authenticated browser and can bring it on paper. No smartphone or formal street address is required for the tested pickup. Independent printed identity, an offline bypass, anonymous access and onboarding without an account are outside this proof. The synthetic route can use one Station at both ends and simulates a driver. It does not prove local-only fee rules or physical distance.
- [Dock route test](../server/scripts/hubDockOperational.test.cjs) exercises actual restricted roles, competing submissions, retries, wrong scope and stage order. [Chromium](../client/scripts/hubOperationalRoutes.browser-check.cjs) mounts the actual pages against synthetic responses. Native service, mounted HTTP and browser tests are separate layers. There is no browser-to-PostgreSQL pilot claim.
- Use the existing CI jobs with a disposable migrated loopback template for `server/scripts/hub-native-ci.cjs`, `server/scripts/test-hub-dock-operational.sh` and the client Hub operational and split checkout browser checks. Run the socket-only WMS and staged Station harnesses in a compatible runner. This workspace denies filesystem socket creation. Their native results are pending protected combined CI. Additional staged candidates have separately passed synthetic native proofs; mandatory hosted checks run printed pickup, multi-box, W03 mounted and W06 on its own fresh quality fixture, never the live schema.
- No new active migration, live runtime permission, enabled gate or provider. Preserve off-by-default Hub, WMS, Dock and commerce controls. Before any pilot verify role provisioning, independently approved site, carrier, Station and price setup, backups and recovery, equipment, staffed language and privacy rehearsals, rollback and operational sign-off. Keep real settlement and transport disabled.

## Next controlled batches

1. Resolve S01, S03, S05 and S06 together. Agree on the site identity and shift authority, then mount the already staged desk without widening the owner-only path.
2. Resolve D02, D06 and W06 with approved no-phone recovery, local-only fees and separate depositor release evidence.
3. Complete mixed damaged receipt, multi-box fulfillment, returned goods disposition, recall and cross-channel stock tests before claiming W03–W13.
4. Decide tender and exception policies before promising cash. Reconcile drawer close and physical safety separately from the simulated Credit ledger.

## Site and counter operations

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| S01 | ★ Register one physical location | Fixture only | Facility, Station and store links plus verified synthetic source-derived site/device binding [staffed device review](../server/staging/staffed-station/verified-device-review.md) | Unify live site history, warehouse expansion and service-specific boundaries |
| S02 | Publish available services | Tested slice | Private verified-lead capability board with missing/paused/unknown configuration denied [board proof](../server/staging/staffed-station/private-board-review.md) | Public service and booking availability still require exact active-site policy, capacity and transaction-lock integration |
| S03 | ★ Delegate counter work by shift | Fixture only | Named duties, verified synthetic signed session, training, exact device generation and punch [staffed device review](../server/staging/staffed-station/verified-device-review.md) | Mount delegated shifts with revocation and separate teller, kitchen and depot access. Hub pickup remains owner-scoped |
| S04 | Qualify people and sites | Tested slice | Native qualification expiry/revocation and mounted exact-revision reassignment [board proof](../server/staging/staffed-station/private-board-review.md) | Real role/shift/delegation, physical staffed sites and service-wide coverage require verification |
| S05 | ★ Open, hand over and close the site | Fixture only | Scoped reconnect, exact persisted offer acceptance by incoming lead after outgoing device revocation [staffed device review](../server/staging/staffed-station/verified-device-review.md) | Persist staffed shift opening, exception ownership and closing across desks |
| S06 | Pair and recover shared devices | Fixture only | Native generation pin, same-expiry rotation invalidation and terminal revoked device refusal [staffed device review](../server/staging/staffed-station/verified-device-review.md) | Prove lost device recovery, private handover and safe receipt reprint |
| S07 | ★ Stop new work on unknown eligibility | Tested slice | Independent native configuration pause and revoked qualification fence; existing release checks [board proof](../server/staging/staffed-station/private-board-review.md) | Public quote and booking entry paths and reservation configuration locks still need complete transaction-bound proof |
| S08 | Run one operations queue | Fixture only | Exception references [continuity](../server/staging/staffed-station/continuity.js) | Unify case assignment, escalation and least-privilege supporting evidence |
| S09 | ★ Work through network outages | Fixture only | Staged outbox and separate online retry test [outbox.cjs](../server/staging/staffed-station/outbox.cjs) [hubOperationalRoutes](../client/scripts/hubOperationalRoutes.browser-check.cjs) | Restart offline mid-sale and recover drawer, print and stock without duplication |
| S10 | Use the desk in Haiti | Fixture only | Isolated counter language and print exercise [station-counter-accessibility-evidence](../docs/station-counter-accessibility-evidence.md) | Conduct low-bandwidth Creole and French desk trials with real accessibility aids |
| S11 | ★ Close daily books by site | Fixture only | Daily close evidence in isolation [station-counter-reconciliation-evidence](../docs/station-counter-reconciliation-evidence.md) | Tie opening cash, cross-service receipts, deposits and shortages to reviewed close |
| S12 | Commission the physical site | Owner decision | Physical acceptance required  | Approve safety, power, hours, accessibility and service suspension checklist per site |

## Credit and physical tender

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| C01 | ★ Define launch currencies and tender matrix | Source only | Currency and payment rules [creditCurrencyResolver](../server/services/creditCurrencyResolver.js) [creditPaymentMethodService](../server/services/creditPaymentMethodService.js) | Approve tender matrix and match signs, checkout and receipts across channels |
| C02 | Enforce the same price promise everywhere | Source only | Fee schedule component [oxsteedCreditFeeScheduleService](../server/services/oxsteedCreditFeeScheduleService.js) | Trace advertised price through quote, payout and original-tender refund |
| C03 | Set the wholesale launch period | Owner decision | Wholesale discount calculations [creditStationsService](../server/services/creditStationsService.js) | Decide cutoff, grandfathering and exact boundary examples |
| C04 | Manage float, bonds and replenishment | Source only | Verification, bond and prepaid inventory [creditStationsService](../server/services/creditStationsService.js) | Count replenishment transfers and resolve branch float shortages at close |
| C05 | ★ Reserve actual cash for cash-out | Open | Dispense component [creditKioskCashOutDispense](../server/services/creditKioskCashOutDispense.js) | Lock physical denominations across competing claims and release on expiry |
| C06 | ★ Prove cash was handed over | Fixture only | Partial cash handoff model [station-counter-reconciliation-evidence](../docs/station-counter-reconciliation-evidence.md) | Link actual dispense, shortfall, restoration and witnessed receipt to the ledger |
| C07 | Finish passkey confirmation | Source only | Passkey controller [passkeyController](../server/controllers/passkeyController.js) | Bind exchange confirmation to exact terms and test alternate method, replay and timeout |
| C08 | Serve a person without a smartphone | Source only | Assisted print and reservation paths from #1674 [assisted](../server/services/creditPrint/assisted.js) [reservations](../server/services/creditPrint/reservations.js) | Test the full private claim, replacement, redemption and expiry on shared equipment |
| C09 | Resolve restrictions and escalation | Owner decision | Directional restriction control [creditDirectionFreezeService](../server/services/creditDirectionFreezeService.js) | Approve documented exceptions, authority and escalation without bypass |
| C10 | Resolve failed exchanges and disputes | Source only | Dispute workflow [oxsteedCreditDisputeService](../server/services/oxsteedCreditDisputeService.js) | Connect same-day exchange errors and later complaints to actual drawer corrections |
| C11 | Prove Credit acceptance and cashback | Source only | Cashback calculation [creditCashbackService](../server/services/creditCashbackService.js) | Exercise inactive merchant, mixed tender, exclusions and refund reversal at a staffed site |

## Identity

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| I01 | Complete assisted identity enrollment | Source only | Identity checks [identityVerificationService](../server/services/identityVerificationService.js) | Test enrollment tier, consent and failed-provider recovery at counter |
| I02 | Issue, replace and revoke credentials | Source only | Card recovery and print editions [oxsteedCreditCardRecovery](../server/services/oxsteedCreditCardRecovery.js) [editions](../server/services/creditPrint/editions.js) | Prove revocation before replacement and no duplicate credential after print failure |
| I03 | Enforce retention by purpose | Source only | Separate retention mechanisms [privacyRetentionService](../server/services/privacyRetentionService.js) [retention](../server/services/creditPrint/retention.js) | Verify purpose-specific revocation, expiry and erasure across all identity stores |

## Food counter

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| F01 | Order at the window or kiosk | Source only | Kiosk and point-of-sale controllers [restaurantKioskController](../server/controllers/restaurantKioskController.js) [restaurantPosController](../server/controllers/restaurantPosController.js) | Run guest cash order through single pickup and lost print confirmation |
| F02 | Manage digital orders through handoff | Source only | Menu availability component [restaurantInventoryAvailabilityService](../server/services/restaurantInventoryAvailabilityService.js) | Race counter and preorder on last portion through kitchen handoff |
| F03 | Scale managed kiosk Credit checkout | Source only | Kiosk payment and device identity [creditKioskCheckout](../server/services/creditKioskCheckout.js) [restaurantDeviceCredentials](../server/services/restaurantDeviceCredentials.js) | Exercise multiple managed terminals and deny unapproved sites |
| F04 | Handle exceptions after payment | Source only | Point-of-sale operations [restaurantPosController](../server/controllers/restaurantPosController.js) | Verify partial mixed-tender refund with tip, receipt, cash and shift corrections |
| F05 | Receive and replenish ingredients | Source only | Inventory ordering [restaurantInventoryOrderService](../server/services/restaurantInventoryOrderService.js) | Connect short or damaged delivery to accepted ingredients and menu count |
| F06 | Run mixed teams and payroll | Source only | Restaurant payroll [restaurantPayrollService](../server/services/restaurantPayrollService.js) | Prove mixed duties, break rules, overtime and tip boundaries across departments |

## Parcel depot and transport

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| D01 | ★ Address a parcel to a person | Tested slice | Buyer account and selected Station, no street address [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) [oxsteedLogisticsService](../server/services/oxsteedLogisticsService.js) | Validate general sender disambiguation and private recipient correction |
| D02 | ★ Run pickup at just one Station | Fixture only | Same-site depot example [station-local-pickup-evidence](../docs/station-local-pickup-evidence.md) | Mount local-only intake with no fictitious driver or transport charge. This branch tests the transport path |
| D03 | Quote, inspect and accept parcels | Tested slice | Quoted merchant parcel and measured intake [hubStationJourney](../server/__tests__/helpers/hubStationJourney.js) | Test changed-weight consent and prohibited contents across payer types |
| D04 | Assign safe storage and reroute overflow | Tested slice | Shelf and package binding, occupied-slot checks and replay [hubCommerceService](../server/services/hubCommerceService.js) | Prove last-slot contention across orders, overflow diversion and closed-site recovery |
| D05 | ★ Scan every physical transfer | Tested slice | One package with sequential counter, driver and destination proof [hubStationCustody](../server/services/hubStationCustody.js) | Add split consignment, partial receipt and missing box exception |
| D06 | ★ Release against OxSteed ID and PIN | Tested slice | Authenticated recipient obtains private code, single release at destination [hubStationJourney](../server/__tests__/helpers/hubStationJourney.js) | Separately staged printed Verify credential + one-use PIN, revocation, replacement and scoped native proof [printed pickup](../server/staging/station-printed-pickup/README.md); deliberately returns no release authority. Approve actual recipient recovery, physical entitlement, canonical atomic release and no anonymous/offline bypass |
| D07 | Notify both parties throughout custody | Source only | Order notices and #1672 Mail Station path [hubCommerceNotifications](../server/services/hubCommerceNotifications.js) [oxsteedMailStationService](../server/services/oxsteedMailStationService.js) | Confirm delivery, consented alternatives and unreachable-recipient follow-up |
| D08 | Anchor storage fees and the return deadline | Source only | Parcel storage and custody timestamps [oxsteedLogisticsService](../server/services/oxsteedLogisticsService.js) | Validate fee caps, day boundaries, holds and return deadlines with approved terms |
| D09 | Run Station-to-Station routes | Tested slice | Two drivers contend, one accepts and the Station countersigns [hubStationJourney](../server/__tests__/helpers/hubStationJourney.js) | Verify dropout, safe reassignment and actual travel between distinct staffed locations |
| D10 | Deliver by moto or truck | Source only | Local delivery dispatch path [localDeliveryDispatchService](../server/services/localDeliveryDispatchService.js) | Prove vehicle limits, truck stops, failed proof and fallback custody |
| D11 | Recover from unsafe or failed runs | Fixture only | Unsafe-run and exception model [staffed-station-parcel-movement](../docs/staffed-station-parcel-movement.md) | Connect active route abort, safe return and escalation to the driver desk |
| D12 | Reconcile escrow at proof | Tested slice | Escrow and exact capture after custody, failed late write rolls back [hubCheckoutGroupNative](../server/__tests__/hubCheckoutGroupNative.db.test.js) [hubStationCustody](../server/services/hubStationCustody.js) | Exercise loss settlement and outstanding charges on other parcel products |
| D13 | Trace the physical return trip | Tested slice | Reverse custody/refund/retry plus staged strict terminal claim reconciliation [claim proof](hub-d13-d14-claim-return-outcomes.md) | Genuine refused/unclaimed reverse custody, supervised physical receipt and distinct refund authority remain unbuilt |
| D14 | Resolve loss, damage and delay | Tested slice | Native strict stale-claim/duplicate/terminal escrow protection and explicit Boolean decision [claim proof](hub-d13-d14-claim-return-outcomes.md) | Hosted mounted/full ledger proof, approved-unpaid review and actual activation; no new refund authority |
| D15 | Measure service quality | Source only | Carrier scorecard scope [oxsteed-dock-yard-phase4-carrier-scorecard](../docs/oxsteed-dock-yard-phase4-carrier-scorecard.md) | Add privacy-safe Station late-delivery drilldown and resolution metrics |

## Warehouse and Dock & Yard

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| W01 | Contract for storage of customer-owned goods | Tested slice | Paid occupied pallet bound to merchant custody [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Complete storage-only agreement, liability, renewal and depositor release |
| W02 | Schedule receiving and separate traffic | Tested slice | Booked arrival, spot, door, service, receipt and departure [hubDockOperational](../server/scripts/hubDockOperational.test.cjs) [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Validate physical lane classes, pedestrian separation, no-shows and local traffic policy |
| W03 | ★ Put goods into a specific bin after inspection | Tested slice | Explicit inspection, independent variance rule, excess and wrong-bin rejection [hubReceiving](../server/services/hubReceiving.js) [hubOperationalRoutes](../client/scripts/hubOperationalRoutes.browser-check.cjs) | Separately staged expected 10/received 8: good 6 / damaged quarantine 2, independent short reconciliation, one pallet slot, native atomic rollback [W03](hub-mixed-receipt-staged-w03-2027-01-01.md). Mounted hosted proof, multi-SKU/serial/meters, actual segregated disposition and joint W06 schema review remain |
| W04 | ★ Enforce available quantity under concurrency | Tested slice | Two competing orders exceed remaining stock, one hold commits and replays [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Verify all other selling channels share this constraint |
| W05 | ★ Preserve release and delivery evidence | Tested slice | Released lot, dispatch permit, shipped quantity and counter evidence [hubStationCustody](../server/services/hubStationCustody.js) [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Verify storage-only releases and signed evidence export |
| W06 | ★ Release goods held only for storage | Tested slice | Separately staged whole intact storage-only LPN request/cancellation, independent authorized operator, native exact movement and mounted synthetic replay; zero fabricated sale/settlement [W06](wms-storage-only-depositor-pickup-stage.md) | Approve legal depositor contract, identity/consent, role/custody and no-sale authority; partial/damaged/expired cases, combined W03 schema proof, real physical handover and pricing policy remain |
| W07 | Move, count and recall inventory | Tested slice | Bounded exact finished-lot/held order/forward parcel-chain native read-only recall impact [recall proof](hub-w07-lot-recall-impact-staged-2027-01-01.md) | Actual mounted hosted proof, raw/descendant and cross-channel lot trace, authorized containment/contact and closure; projection cannot authorize contact or close recall |
| W08 | Publish warehouse stock to the storefront | Tested slice | Publish released output against WMS availability [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) [hubCommerceService](../server/services/hubCommerceService.js) | Repeat against counter sale and #1681 projection after integration |
| W09 | Choose Station pickup or Haitian local delivery | Tested slice | Station pickup checkout and buyer account history [hubOperationalRoutes](../client/scripts/hubOperationalRoutes.browser-check.cjs) [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Offer Haitian local delivery only with proven coverage, route and price |
| W10 | Fulfill paid orders | Tested slice | Unpaid picking and wrong totals refused, funded pick to dispatch [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Separately staged sealed multi-box partition rejects overlap, unpaid and damaged, all-box proof only [W10/W11](hub-w10-w11-multibox-proof.md). Actual partial fulfillment and canonical settlement across boxes remain unbuilt |
| W11 | ★ Connect orders, deliveries and parcels | Tested slice | One seller, released lot, package, transport, pickup and earnings joined [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) [hubStationJourney](../server/__tests__/helpers/hubStationJourney.js) | Separately staged all-box exact shipment/escrow evidence [W10/W11](hub-w10-w11-multibox-proof.md); no real shipment/release/settlement. Witness canonical chain on staffed equipment and validate investigation access |
| W12 | Cross-dock without adding sellable inventory | Tested slice | Native separate sealed split custody at Dock/Yard with independent handoff, partial exception and no inventory/order/financial movement [crossdock proof](../server/staging/hub-crossdock/README.md) | Real sealed label exclusion across all receiving lanes, physical handoff and approved commercial/site policies remain |
| W13 | Process retail returns through a Station | Tested slice | Authorized return, reverse journey, exact refund and no immediate restock [hubCheckoutGroupNative](../server/__tests__/hubCheckoutGroupNative.db.test.js) | Blocked: requires immutable original allocation/lot evidence, distinct item-level returned-unit inspection, exact restock/quarantine and finance reconciliation, no generic receipt/adjust bypass [W13 boundary](hub-mixed-receipt-staged-w03-2027-01-01.md#w13-remains-intentionally-blocked) |
| W14 | Invoice storage and fulfillment | Tested slice | Rental, metering and deposit evidence [hubMeterInvoiceNative](../server/__tests__/hubMeterInvoiceNative.db.test.js) [hubRentalDepositNative](../server/__tests__/hubRentalDepositNative.db.test.js) | Verify combined moving, handling, cross-dock and storage billing |
| W15 | Provide tenant-specific reports and audit exports | Tested slice | Bounded tenant/facility authorized privacy-minimized audit CSV with fresh grant recheck [audit proof](../server/staging/wms-client-audit/README.md) | Real mounted download, retained access/revocation, approved retention and audit evidence lifecycle |
| W16 | Run scheduled resupply and branch transfers | Tested slice | Native same-owner/client/tenant nonserialized branch departure, partial quarantined arrival and unresolved shortage with exact conservation [transfer proof](wms-branch-resupply-stage.md) | Transport/site approval, destination QA availability, serial/damage/cold-chain/shortage recovery, mounted auth, actual costs and combined W03/W06 schema review |

## Specialized services

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| L01 | Book and fund a barrel abroad | Open | International Mail route and pricing component [oxsteedMailInternationalService](../server/services/oxsteedMailInternationalService.js) | Prove prepaid barrel entitlement, reweigh and recipient zero-due terms separately |
| L02 | Track consolidation and customs events | Open | International shipment scope [oxsteedMailInternationalService](../server/services/oxsteedMailInternationalService.js) | Add barrel consolidation, independent container events and customs hold ordering |
| L03 | Reconcile partner funds and refunds | Source only | Mail settlement records [oxsteedMailSettlementService](../server/services/oxsteedMailSettlementService.js) | Reconcile partner acknowledgment and delayed prepaid barrel credit |
| L04 | Protect insulated and refrigerated goods | Open | Parcel custody events [oxsteedLogisticsService](../server/services/oxsteedLogisticsService.js) | Tie cold exposure to packing, sensor failures and safe discard |
| L05 | Handle sealed and special consignments | Source only | Sealed letter checks [oxsteedLogisticsService](../server/services/oxsteedLogisticsService.js) | Verify exception custody and category-specific restrictions for special goods |
| L06 | Convert sourcing into physical receiving | Source only | Sourcing and allocation components [sourcingService](../server/services/sourcingService.js) [hubMaterialProcurementService](../server/services/hubMaterialProcurementService.js) | Connect origin, customs clearance and buyer variant to exact warehouse receipt |
| L07 | Complete campaign funding, shortfall and refunds | Source only | Campaign contract review [logistics-campaign-contract-findings](../docs/logistics-campaign-contract-findings.md) | Revalidate funding, concurrent tender, shortfall, cancellation and refunds |
| L08 | Deliver institution-sponsored checks | Open | Individual identity verification [identityVerificationService](../server/services/identityVerificationService.js) | Prove one sponsor charge and no disclosure of private identity data |
| L09 | Sell and fulfill on-site placements | Open | No end-to-end evidence located  | Bind placements to device availability, proof of display and make-good credit |

## Manufacturing

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| M01 | Rent benches, desks and offices | Tested slice | Occupied paid workstation and pallet [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Prove visitor training, desk and office entitlement and conflict handling |
| M02 | Quote and approve a production job | Source only | Manufacturing plan and job link [hubOperationsService](../server/services/hubOperationsService.js) | Require approval of revised customer terms, packaging price and expiry |
| M03 | Run assembly and kitting | Tested slice | Real issue, output and labor accounting for approved recipe [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Test partial yield, scrap, leftover return and rework economics |
| M04 | Inspect, release and trace finished lots | Tested slice | Independent checks and release bound to batch and lot [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) [hubQualityDispositionService](../server/services/hubQualityDispositionService.js) | Exercise failure, succession and recall across damaged output |
| M05 | Complete the merchant production cycle | Tested slice | Pallet to workstation, quality, storefront, held funds, pickup and exact statement [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Rehearse with distinct site staff, actual equipment and approved simulated tender |
| M06 | Maintain tools and equipment | Source only | Equipment records [equipmentOperations](../server/services/equipmentOperations.js) | Block bookings on inspection failure and require safe return to service |

## Residential

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| R01 | Lease a unit through move-in | Source only | Property portfolio and membership [portfolioService](../server/services/propertyManager/portfolioService.js) | Verify exclusive dates, signed inspection, deposit and move-in access |
| R02 | Collect rent and utilities | Open | Hub rental meter exists separately [hubMeterInvoiceService](../server/services/hubMeterInvoiceService.js) | Reconcile residential rent, partial payment, disputed reading and arrears |
| R03 | Provide resident services privately | Source only | Property work requests [workService](../server/services/propertyManager/workService.js) | Verify resident privacy, staff entry consent and emergency audit |
| R04 | Renew, transfer or end occupancy | Source only | Property membership lifecycle [portfolioService](../server/services/propertyManager/portfolioService.js) | Join renewal or transfer to deposit, final charges and key revocation |
| R05 | Separate private and public access | Source only | Property permission checks [access](../server/services/propertyManager/access.js) | Separate floors, visitor access and credential expiry from public counters |
| R06 | Control incident evidence | Open | Application incident records [incidentStore](../server/services/incidentStore.js) | Establish authorized physical evidence access, retention, export and legal hold |

## Infrastructure

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| U01 | Monitor solar, batteries and critical loads | Open | No verified critical-load integration  | Simulate power loss, independent backup alarms and service pauses |
| U02 | Manage water and shared consumption | Open | Commercial metering path only [hubMeterInvoiceService](../server/services/hubMeterInvoiceService.js) | Test water sensor uncertainty, repair ticket and billing suppression |
| U03 | Respond to storms, fire and outages | Open | Service continuity model [staffed-station-continuity](../docs/staffed-station-continuity.md) | Exercise site evacuation, booking blocks, held custody and reopening checks |
| U04 | Connect physical services to settlement | Tested slice | Simulated Credit ledger and exact operational costs [hubFinanceNative](../server/__tests__/hubFinanceNative.db.test.js) [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Reconcile external utility evidence to each approved rail independently |

## Network expansion

| ID | Original workflow | Status | Evidence | Still required |
|---|---|---|---|---|
| N01 | Replicate a Station or Hub | Source only | Franchise administration [franchiseController](../server/controllers/franchiseController.js) | Clone approved site template without private data and verify service entitlements |
| N02 | Report the economics of each site | Tested slice | Merchant earnings and linked costs [hubComposedNative](../server/__tests__/hubComposedNative.db.test.js) | Consolidate site revenue, operating costs and transfer eliminations |
| N03 | Connect discovery to an available location | Source only | Station discovery [creditStationsService](../server/services/creditStationsService.js) | Revalidate capacity, offer alternatives and reverse refunded conversion |
| N04 | Connect public services to the same site | Source only | Service center registry [localEconomyService](../server/services/localEconomyService.js) | Verify invited partner scheduling with no other service access |
| N05 | Separate future developments and financial products | Owner decision | Site registry boundary [localEconomyService](../server/services/localEconomyService.js) | Approve separate planning, site activation and financial product authority |
