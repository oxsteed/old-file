# Staged contact-read migration: food, restaurant and delivery/logistics

The shared user-contact read activation remains OFF. This review covers the direct runtime `users.email` and `users.phone` readers in 25 selected source files; no production data, keys, provider actions, wallet mutations or activation were used for testing. Strict-mode tests inject the existing test-only reader gate and use synthetic row-bound contacts.

## Staged changes (17 files)

- Delivery operations/dispatch: scoped multi-owner projections, including driver, helper, customer and internal actor. Payout/adjustment/evidence, dispute, document and handoff rows hydrate only their permitted contact fields. Self-service payout history does not project internal operator email. Historical missing/deleted identities retain the record but do not emit tombstone contact.
- Food wallet customer exact lookup now binds both supplied customer ID and normalized email index together and checks the decrypted canonical value. Fixed the preexisting missing `u` FROM alias (the original SQL referenced `u.id` and `u.email` without aliasing the table). Transfer history, fraud signals, load requests, ledger statements and refund lists preserve restaurant/participant/pagination filters and no contact storage metadata is returned.
- Merchant order list preserves guest-order contact precedence (separate classified fields), store/tenant and order status filtering and exact contact index matching. Stripe saved-customer creation only resolves verified row-bound contact when needed and never uses corrupted ciphertext as a guessed destination; restaurant-report intake uses the actual authenticated contact instead of stale JWT/fallback address in strict mode.
- Restaurant credit console shares the same strict exact email blind-index predicate across row lists, counts, native currency aggregates and details; name/ID/restaurant partial search retained. Row IDs and amount semantics unchanged. Status audit in strict mode uses existing account/customer IDs rather than copying a redundant plaintext email into audit metadata.
- Restaurant POS customer lookup preserves the AND across all identity inputs and existing last-verified-number precedence, with canonical phone fallback through its keyed blind index. Reject wrong/mismatched/ambiguous/deleted identities. QR wallet session strict join requires the bound wallet/restaurant/customer and uses an inner join so PostgreSQL can lock both rows; prior legacy left-join lock is invalid in PostgreSQL (verified in a disposable fixture), legacy path remains unchanged while activation is OFF. No payment authorization or charge changes.
- Restaurant inventory audit, team/store access, media flags, support and payout connection use explicit scoped projection and safe hydration; owner contact must be valid before new provider-account creation in strict mode; existing account lookup does not unnecessarily decrypt. Scheduled-report recipient validation uses current member IDs and exact email blind indexes, then verifies the canonical decrypted address. Staff roster, labor borrowing and payroll label fallback return only existing display field, never temporary contact metadata. Stable name/ID ties replace email sorting only in the strict mode, per owner's approved search policy (Dec 26 15:15 ET).

## Reviewed files with no direct canonical user contact read (8)

- `controllers/restaurantHostingController.js`, `controllers/restaurantRunnerController.js`, `controllers/restaurantTeamCommsController.js` — explicit user flags, IDs and names only; contacts belonging to other records retain their own registry phases.
- `services/deliveryTrackingService.js`, `services/oxsteedLogisticsService.js` — IDs/roles only.
- `services/restaurantLoyaltyCampaignService.js` — eligibility/preference flags and user IDs; actual notification delivery resolved by the separate migrated notification service.
- `services/restaurantPersona/ownerService.js` — names and visibility for order/closure/menu reads; guest contact fields belong to food orders, not canonical users contact columns.
- `services/deliveryPhoneRelayService.js` — intentionally reads last SMS-verified `users.phone_number` only; it is a distinct remaining registry field and must not be silently replaced by the unverified canonical phone.

## Verification

- 20 legacy focused Jest suites, 472 tests passed (includes restaurant app, wallet, food, finance, payroll, restaurant/admin auth and delivery operations). Exact command log captured locally; no DB/provider network.
- 10 strict tests, actual controller/service entry points with synthetic auth and DB effects, including wrong-row AAD, left/deleted joins, wallet scopes/AND, POS verified number, reports exact index, merchant guest precedence, payroll/borrow labels, current filtered credit totals, operator-only email.
- 10 actual disposable in-memory PostgreSQL WASM assertions reproduced original unbound alias and nullable outer-join lock failure, validated fixed legacy alias and strict blind-index SQL/cross-wallet scope, verified-phone precedence and grouped merchant order projection. No live database.
- Strict-only partial contact search behavior follows the explicit owner selection: exact full contact, partial name/ID. Update applicable user-facing search hints at the later activation release; existing legacy search remains unchanged.

This is one staged batch; additional server reader inventory, current-key production proof, schema dependencies and reviewed activation remain open.
