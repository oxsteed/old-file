# Audit slice A — 2026-12-15 05:00 EST — Restaurant owner/manager 351-375 + REST-1/2

- Tip: backup `6a64e9d57`, worktree `~/workspace/.fix-worktrees/audit-2026-12-15-0500`, read-only, code-verified only, no tests/live browser.
- Delta since Dec 12 slice (`0acffc54b`): G8 fix batch PR #974 + restaurant-team batch landed (ops panel routes/pickers, launch, menu history, locale prices, guest closure notice, pause guard, substitution answer). Counts: **BUILT 9 / PARTIAL 16 / MISSING 0** (Dec 12: 4/21/0).

## Per-item verdicts

| # | Item | Verdict | Evidence |
|---|---|---|---|
|351|Restaurant application|PARTIAL|Create `foodController.js:2816`, existing returned as-is `:2855` (G7-59), publish gate `:2892`; still no admin notify/review queue on create|
|352|Ownership confirmation|PARTIAL|Two-admin badge `adminRestaurantController.js:194-216`; no merchant request/proof; `is_verified` gates media only (`mediaEntityVisibility.js:33`), not ordering|
|353|Location setup wizard|BUILT|Wizard/guide exist; caveat location step passes on address/coords without location row (`FoodSetupWizard.jsx:7`)|
|354|Launch readiness view|PARTIAL|Panel launch/check fixed (`RestaurantOpsPanel.jsx:100-119`, routes `restaurantPersona.js:24-26`); BUT new location defaults active, bypassing readiness (NEW-1); restaurant publish gate (`foodController.js:6673-6679`) still disagrees with location readiness|
|355|Operating region settings|PARTIAL|Region tree code/name/parent only (`restaurantHQService.js:120-165`); no per-region currency/tax/hours/pricing|
|356|Menu import|PARTIAL|Ops import preview/draft/locale-price/currency-fail-closed (`ownerService.js:184-276`, panel `:245-296`); old per-row CSV import still publishes directly (`RestaurantMenuManager.jsx:236-292`)|
|357|Location price overrides|BUILT|`restaurantStoreMenuController.js:47-82`, price needs `menu.manage`, audit-logged|
|358|Effective date scheduling|BUILT|Panel picker+routes fixed (panel `:182-245`, routes `:39-41`), server future-date/scope/SKIP LOCKED (`ownerService.js:279-325`); exponent caveat NEW-3|
|359|Item availability policy|PARTIAL|86 toggles exist, cashier may 86 (`restaurantStoreMenuController.js:49-52`); no policy surface/thresholds|
|360|Menu change history|BUILT|NULL-location rows now included (`ownerService.js:326-337`), panel shows who/when (`:241-244`); HQ publish history still absent|
|361|Location invitations|PARTIAL|Invite takes no location scope; no membership row = all-store (`restaurantLocationAccessService.js:24,41`) fail-open|
|362|Restaurant role templates|PARTIAL|Zero restaurant/location refs in `businessRoleTemplates.js` (grep 0)|
|363|Cross-location shift assignment|PARTIAL|`StaffScheduler.jsx` zero `location` hits (grep 0)|
|364|Reassignment review|PARTIAL|Borrow review flips status only, no shift/notify (`restaurantLaborBorrowService.js:263-293`); scope replace immediate (`restaurantLocationAccessController.js:92-168`), clear restores all-store (`:175-211`)|
|365|Membership termination|PARTIAL|Zero `restaurant_location_memberships` refs in `staffOffboarding.js` (grep 0)|
|366|Prep time configuration|BUILT|Base+extension in quote (`foodController.js:3320-3321`); no per-location base|
|367|Order throttling|BUILT|Per-location pacing under lock, 429 (`foodController.js:3749-3782`); counts created_at not scheduled_for|
|368|Temporary closure|PARTIAL|Emergency close w/ dispositions+guest notice (`ownerService.js:640-700`); restaurant Pause now confirm+ack guard (`FoodMerchantPage.jsx:2562-2579`, server 409) but still no disposition/notice; timed `temporarily_closed_until` still API-only (zero client hits)|
|369|Holiday hours|BUILT|Panel PUT/DELETE now match routes (panel `:84-96,145-155`; routes `:32-34`), checkout enforced (`ownerService.js:132-153`); no recurrence|
|370|Pickup slot quotas|PARTIAL|Enforced at create 409 (`ownerService.js:145-153`), public slots endpoint exists; zero client `pickup-slots` callers, quote ignores capacity (orderable-only breach)|
|371|Multi-location order overview|PARTIAL|`listRestaurantOrders` `foodController.js:5101+` no location_id param/location name; assigned-staff auto-scope only (`:5125-5126`)|
|372|Unclaimed pickup alert|PARTIAL|Panel list route fixed (panel `:302`, route `:44`); alert stamps with no managers (`ownerService.js:348-368`, comment admits); no customer nudge|
|373|Order exception dashboard|PARTIAL|Issue store/escalate/resolve + shift UI (`teamService.js:315-390`, `ShiftPanel.jsx:337-365`); no merchant order-center exception queue|
|374|Substitution policy|BUILT|Per-location policy settable (panel `:137`), question flow, customer+guest answer now in UI (`FoodTrackPage.jsx:110,181-184`, routes `:116-121`); order create still hard-rejects unavailable line (`foodController.js:3838`)|
|375|Cancellation follow-up|BUILT|Panel list/follow-up routes fixed (panel `:303,318-330`; routes `:46-47`), server scope-filtered (`ownerService.js:372-390`); free-text reason remains|

## Prior findings re-verified

CLOSED: N1 launch inverted (panel `:112-119` disabled-until-ready), N2 history NULL filter, N3 transfer `decision` (panel `:547-549`), N4 locale price/USD fallback/`$` (parse `ownerService.js:191-224`, currency fail-closed `:255-256`, `moneyFmt` useBizG56.js:14-21), N5 raw item id (picker panel `:225-232`), G7-R1 dead ops routes (all panel calls now match `restaurantPersona.js:24-47`), G7-R2 zero-order close dead end (panel `:575,604`), G7-R3 substitution answer UI, guest closure notice (was REST-3 break; `ownerService.js:610-638,685-691`).
PARTIAL: G7-R4 pause (ack guard added, disposition/notice still bypassed), G7-R5 (stamp-after-send fixed, no-manager stamp remains by design comment `:356-361`), G7-R6 cancel disposition (surfaced as pending panel `:588`, server `cancel_pending_order_ids` `:697`; still cancels/refunds nothing).
STILL LIVE: G7-R7 404→noAccess (`useBizG56.js:76`), G7-R9 slot picker absent; G7-2/3 fail-open scope (HIGH), 4/5 verification request+review queue, 6,7,8/9,10 in-store bypass of restaurant pause/hours (`foodController.js:3710-3740` inside `if(!isInStore)`; location closure/special-hours/slots do apply via `:3912`), 17,18,26,27,37,40,41,42,45,46,48,49,50,51,52,54,59. Delivery-fee $0 (376, slice B scope) not re-verdicted here; fee/radius unify migration `20261212130000` landed in delta.

## NEW findings

**NEW-1 HIGH — Launch readiness bypassed: new locations are born active (354/REST-1, small).** `restaurantAppFlowController.js:2764` inserts `location.status || 'active'` (DB default also active, migration 319:16); order path only checks `status==='active'` (`restaurantStoreMenuService.js:96-99`). A location that never passed readiness (no hours/tax/menu/station/staff/pickup, manual checks undone) accepts orders immediately; `launch()` (`ownerService.js:46-54`) merely stamps `launched_at`. REST-1 success "goes live only when readiness passes" is false. Fix: create locations `paused`/draft, activate only via launch; grandfather existing.

**NEW-2 MED — Readiness staff check can never pass for all-store teams (354, small).** `ownerService.js:26` counts only `restaurant_location_memberships` rows; owner/all-store staff (the default, 361) have no row, so a solo-owner location is permanently not-ready and launch stays disabled with no in-panel remedy. Fix: count all-store members + owner, or link the check to scope assignment.

**NEW-3 MED — Scheduled/import prices assume 2-decimal currency (356/358, small).** Panel `price_cents = amount*100` (`RestaurantOpsPanel.jsx:193`), import `Math.round(priceNum*100)` (`ownerService.js:249`), `moneyFmt` divides by 100 (`useBizG56.js:15`). In JPY (0-dec) a ¥1,000 item stores 100000 minor units; KWD (3-dec) under-prices 10x. Global-first breach, money-wrong. Fix: currency exponent table at parse/format boundaries.

**NEW-4 LOW — Ops panel has no empty state when restaurant has no locations (354, small).** Panel `:33-53`: with zero locations, all sections vanish and only Reports renders (which then errors/empties per-section); no "create a location" guidance. Fix: empty state with create-location link.

Money fail-closed: no new money movement; cancel-disposition refund gap (G7-R6) and NEW-3 are the money items. Invite-only: no invite-only surface in 351-375; ops server re-resolves scope per call. Orderable-only: 370 slot picker + NEW-1 (unready location orderable) breaches.

## Scenario walks (code-verified)

- **REST-1 Launch location: FAIL.** Apply (351 partial) → ownership (352 not requestable, gates nothing) → wizard (353) → readiness UI now works (354) but location is already active before launch (NEW-1) and solo-owner staff check blocks launch (NEW-2) → region (355 no currency/tax). Break step: 4, readiness does not gate go-live.
- **REST-2 Menu/prices: PASS with caveats.** Import drafts+preview (356, old published import also live) → overrides (357) → scheduled date via picker, applies on date (358) → availability toggles, no policy (359) → history shows who/when incl. restaurant-wide (360). Success criterion met in UI; NEW-3 breaks it for non-2-decimal currencies.
