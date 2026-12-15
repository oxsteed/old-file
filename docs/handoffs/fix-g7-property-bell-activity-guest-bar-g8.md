# Handoff: fix/g7-property-bell-activity-guest-bar-g8

Base: backup 577660a8a (PR targets backup). Quality and long-term stability over speed.
Sources: docs/audits/self-audit-2026-12-14-2300-roadmap-group7.md (+slices A/B/C), docs/audits/self-audit-2026-12-15-0500-roadmap-group8.md (+slices), docs/audits/audit-fix-watermark.md.
Parked (not built): F-A9/G7R-A3 intake trust, F-A10 consent alternative (entry consent default left unchanged), 331 checklist shape, D-515 on-call rotation, G1-C1, G13-N1 retry, Q-items. LOWs are behind the cut line and not built.

| Item | Status | Files | Decision |
|---|---|---|---|
| G7R-A1 threshold owner-only | done | portfolioService.js, PropertyConsolePanel.jsx, locales | D-2181 |
| G7R-A2 approval binding | done | workService.js, maintenanceRequestController.js | D-2182 |
| C-1 helper party leg + owner leg | done | businessMemberScope.js, messageController.js, chatThreadAccess.js, socketService.js | D-2183 |
| C-2 mention previews | done | workCommsService.js | D-2184 |
| C-3 dispatch conflict fail closed | done | bookingController.js | D-2185 |
| B-4 occupant notice | done | portfolioService.js | D-2186 |
| B-16 atomic reassign | done | portfolioService.js | D-2187 |
| G7R-A6 approver inbox quotes | done | PropertyConsolePanel.jsx | D-2194 |
| B-13 owner-summary share UI | done | PropertyConsolePanel.jsx | D-2188 |
| B-9 turnover/key bypass | done | upkeepService.js, panel | D-2189 |
| B-12 unit_contact incidents/keys | done | workService.js | D-2190 |
| G7R-A4 vendor approval | done | workService.js | D-2191 |
| G7R-A5 RequestDetail for staff | done | PropertyConsolePanel.jsx | D-2194 |
| G7R-A7 quote/WO state edges | done | workService.js | D-2192 |
| G7R-A8 entry windows/expiry | done (consent default parked) | workService.js, panel | D-2193 |
| G7R-A9 unit-contact leaks | done | portfolioService.js | D-2195 |
| G7R-A10 tenant/helper over-read | done | maintenanceRequestController.js | D-2196 |
| Bell panel | done | NotificationBellPanel.jsx/.css, Navbar.jsx, useNotifications.js | D-2197 |
| Activity best version | done | mainAppController.js (paged=1), ActivityPage.jsx/.css | D-2197 |
| Dashboard complete-profile card | done | RecommendationFeed.jsx | D-2198 |
| Guest bottom bar item 30 | done | GuestMobileBar.jsx, Navbar.jsx/.css | D-2199 |
| G8 NEW-C1 refund units | done | refundAmountParse.js, FoodMerchantPage.jsx | D-2200 |
| G8 NEW-1 launch readiness | done | restaurantAppFlowController.js | D-2201 |

Known pre-existing failure: gapsPropertyPanels.db.test.js test 323 fails on backup too (building staff sends consent, 403 consent_manager_only, F-A10 parked).
Decisions recorded: D-2181..D-2201. No migrations added.

## Review follow-up round (from 799ce9478)

Quality and long-term stability over speed.

| # | Item | Status | Where |
|---|---|---|---|
| 1 | NEW-1 publishing UPDATE legs, 963 trigger first location | fixed | restaurantAppFlowController.js, migration 20261215130000_restaurant_location_launch_gate.sql (DB gate trigger, default paused, grandfather existing) |
| 2 | Refund comma decimal, card over-total, blank POS refund, modal | fixed | FoodMerchantPage.jsx (text input, over-total refused, modal stays open), recordPosPayment blank = full remaining |
| 3 | Guest inquiry artifacts helper party | fixed | services/chatThreadAccess.js |
| 4 | Helper allowlist on GET /:id and PATCH | fixed | maintenanceRequestController.js |
| 5 | Tenant event trail | fixed | tenantEvents type/field allowlist, helperEvents metadata |
| 6 | Threshold race | fixed | portfolioService.js FOR UPDATE in transaction, 409 approval_threshold_changed |
| 7 | Work order quote binding | fixed | workService.js, console dropdown selected only |
| 8 | Unit-contact scope | fixed | upkeepService turnoverFor, caseFolder documents, mine live assignments |
| 9 | Reassign current manager | fixed | portfolioService.js |
| 10 | Owner summary draft | fixed | PropertyConsolePanel.jsx |
| 11 | Entry expiry no window, console consent | fixed (F-A10 default still parked) | workService.js, PropertyConsolePanel.jsx |
| 12 | Activity cursor precision | fixed | mainAppController.js |
| 13 | Mark-read rollback | fixed | useNotifications.js throwing variants, ActivityPage.jsx |
| 14 | Live sync collapse | fixed | ActivityPage.jsx merge first page |
| 15 | Guest bar over helper profile bar | fixed | MobileProfileBar.tsx registers sticky bar |
| 16 | Legacy paused / emergency reopen | fixed | grandfather in migration, reopen restores previous status |

Tests added: restaurantLocationLaunchGate.db.test.js, restaurantPublishingLaunchGuard.test.js, guestInquiryHelperParty.db.test.js, maintenanceAudienceReviewFixes.test.js, microsecond cursor test in activityPagedFeed.db.test.js.
Decisions: D-2181, D-2183, D-2187, D-2188, D-2190, D-2192, D-2193, D-2195, D-2196, D-2197, D-2199, D-2200, D-2201 corrected with review follow-up notes. No new decisions.

### CI follow-up

- d9e99f130: CI failed all server shards and the unsharded PostgreSQL job. Causes: mine() parenthesis (batchJProperty 500), publishing pre-SELECT shifted mocked query order (restaurantAppFlow.test.js), and restaurant fixtures that relied on new locations being born active now hit the D-2201 launch gate (orders 409, publishing "no active stores", bootstrap "Store is unavailable", fixture UPDATE to active raised location_launch_required).
- cb2cc9c39: gate folded into the two publishing UPDATE legs with a 409 after the UPDATE, mine() parenthesis fixed, launchFixtureStores helper (records a launch, then activates paused locations) added to operating-store fixtures. CI: server shards 1-4 pass; only restaurantDiscountDefinitions.db.test.js still failed (409 from the launch gate).
- 02434247f: discount definitions fixture launches rest and rest2. Locally all unsharded CI PostgreSQL suites pass (inventory availability, thirty/fifty/hundred fixes, gift card, store isolation, service cycle, integration runtime, terminal offline leases, device status convergence, time clock, fair workweek, discount definitions, careers x3): 57/57 on the fifty-fix and gift-card suites, the rest passing.
- Local gates on cb2cc9c39: build:ci, growth instrumentation, verify:i18n and migration-history all exit 0.
- Test helper only; no product code changed after d9e99f130 except the guard placement and parenthesis fix in cb2cc9c39. The launch gate migration is unchanged and byte-stable.
- 171dfd6ff: CI green. Every check passed, including all four server shards, the unsharded PostgreSQL job and Server and Client Verification.
- After 171dfd6ff, a local scan ran every DB suite that creates restaurants and does not launch its fixture stores, each on a fresh database cloned from the migrated schema. It found two suites that CI does not run because they need dedicated databases (st_t3, fr_t2). Both failed with "Store is not accepting orders" because their first locations are now born paused: restaurantStaffIdentity (4 tests) and restaurantPosIntegrity (11 tests).
- 3d0b8e4e8: both fixtures now call launchFixtureStores. restaurantStaffIdentity passes 18/18. restaurantPosIntegrity drops from 12 failures to 2. The 2 left (F-16 completion, "Verify the customer pickup code") fail the same way on base 577660a8a with its own schema, so they predate this branch.
- The other suites that failed in the scan fail the same way on base 577660a8a: restaurantPayrollTips, sundayDataIntegrity, restaurantPrinterSettings, group13Slice4j, franchiseTimezoneBackfill, staffMembershipLifecycle, group12Slice3d, restaurantLocationPlumbing, group13Slice4h, group14Slice5b and franchiseTimePlace. The group8Restaurant "358 scheduled-menu sweeper" failure came from a local database holding more than 500 active restaurants. On a fresh database, group8Restaurant passes 5/5 on both base and branch.
