'use strict';

// F-02 / F-20: store (location) data boundary audit.
// Every server file that reads or writes a per-store table must either use a
// store-scope helper (getLocationScope, assertScopedLocation,
// assertLocationAccess, workforce scope, location_ids filters, ...) or be
// listed below with the reviewed reason it does not need one. A new file that
// touches a per-store table without either fails this test, so new routes
// cannot silently skip the store boundary.
const fs = require('fs');
const path = require('path');

// Tables with both restaurant_id and location_id (verified against the
// migrated schema by the .db companion check below).
const STORE_TABLES = [
  'business_shift_template_shifts',
  'business_staff_schedule_changes',
  'business_staff_shift_versions',
  'business_staff_shifts',
  'display_pairings',
  'food_order_quotes',
  'food_orders',
  'oxsteed_credit_kiosk_shifts',
  'oxsteed_credit_location_period_reviews',
  'restaurant_app_devices',
  'restaurant_audits',
  'restaurant_channel_pauses',
  'restaurant_checklist_runs',
  'restaurant_crew_shifts',
  'restaurant_crew_task_events',
  'restaurant_crew_tasks',
  'restaurant_daily_counters',
  'restaurant_daily_rollups',
  'restaurant_declared_cash_tips',
  'restaurant_delivery_marketplace_integrations',
  'restaurant_delivery_marketplace_orders',
  'restaurant_devices',
  'restaurant_equipment_downtime',
  'restaurant_exception_snoozes',
  'restaurant_help_requests',
  'restaurant_inventory_adjustments',
  'restaurant_inventory_count_lines',
  'restaurant_inventory_count_sessions',
  'restaurant_inventory_audit_events',
  'restaurant_inventory_availability_events',
  'restaurant_inventory_items',
  'restaurant_inventory_lots',
  'restaurant_inventory_operation_replays',
  'restaurant_inventory_order_reservations',
  'restaurant_inventory_purchase_requests',
  'restaurant_inventory_receipts',
  'restaurant_inventory_refund_restores',
  'restaurant_inventory_supplier_issues',
  'restaurant_inventory_transfers',
  'restaurant_kitchen_events',
  'restaurant_kitchen_stations',
  'restaurant_labor_jurisdictions',
  'restaurant_location_closures',
  'restaurant_location_labor_policies',
  'restaurant_location_memberships',
  'restaurant_location_readiness',
  'restaurant_location_special_hours',
  'restaurant_location_tip_pool_settings',
  'restaurant_logbook_entries',
  'restaurant_menu_change_log',
  'restaurant_order_issues',
  'restaurant_pos_approvals',
  'restaurant_pos_drawer_events',
  'restaurant_pos_late_cash_corrections',
  'restaurant_pos_payments',
  'restaurant_pos_pending_operations',
  'restaurant_pos_receipt_events',
  'restaurant_pos_shifts',
  'restaurant_printer_jobs',
  'restaurant_printer_settings',
  'restaurant_reservations',
  'restaurant_retention_policies',
  'restaurant_runner_bond_reservations',
  'restaurant_runner_cash_ledger_events',
  'restaurant_runner_dispatch_events',
  'restaurant_runner_offline_events',
  'restaurant_runner_presence',
  'restaurant_runner_settlements',
  'restaurant_runner_tasks',
  'restaurant_schedule_versions',
  'restaurant_shift_ledger_events',
  'restaurant_scheduled_menu_changes',
  'restaurant_scheduled_reports',
  'restaurant_screen_events',
  'restaurant_screen_tickets',
  'restaurant_shift_checkins',
  'restaurant_staff_pins',
  'restaurant_stock_notices',
  'restaurant_store_forward_settings',
  'restaurant_store_menu_overrides',
  'restaurant_tables',
  'restaurant_tax_rules',
  'restaurant_temperature_logs',
  'restaurant_terminal_offline_leases',
  'restaurant_terminal_offline_payments',
  'restaurant_terminal_offline_permits',
  'restaurant_waitlist_entries',
  'store_hub_offline_sales',
  'store_hubs',
];

const SCOPE_RE = /getLocationScope|assertScopedLocation|assertLocationAccess|locationScope|scopeClause|storeBoundary|restaurantStoreBoundary|location_ids|locationIds|resolveLocation|requireLocation|workforce\.(clause|staffClause|context)|scopedLocation|scope_lm|ASSIGNED_LOCATION_SCOPE/;

const CUSTOMER_OR_SELF = 'customer/self scope: rows filtered by the signed-in customer or guest';
const PLATFORM_ADMIN = 'platform admin / support staff route behind admin permissions, not store staff';
const SYSTEM_JOB = 'system job or provider webhook; no staff caller';
const DEVICE_BOUND = 'device-bound: the paired device row carries its own restaurant_id/location_id';
const SCOPED_CALLER = 'helper called only from controllers that already resolved and asserted the store scope';
const BUSINESS_LEVEL = 'business-level owner/manager action across all stores (role-gated)';
const AGGREGATE_ONLY = 'existence/count check only; returns no store data';

const REVIEWED = {
  // Groups 5-6 (items 236-300): own-row reads, business-level aggregates, or
  // the shared storeBoundary filter in teamCommon.js.
  'services/businessOwner/expansionService.js': BUSINESS_LEVEL,
  'services/needsAttention.js': 'own-user aggregate count only (D-2093); food_orders count mirrors listRestaurantOrders merchant permission and restricts location-assigned members to fo.location_id in their active restaurant_location_memberships',
  'services/businessOwner/performanceService.js': BUSINESS_LEVEL,
  'services/businessOwner/workLeaveService.js': CUSTOMER_OR_SELF,
  'services/restaurantDeliveryReadiness.js': 'SQL fragment only: allowed outer aliases o/fo; runner existence matches the same order, restaurant and location; courier existence matches exact order binding. Callers are the store-scoped team/dashboard or authorized system sweep; no independent store query or DTO.',
  'services/restaurantDeliverySource.js': 'exact food-order id joined to matching restaurant/business/location; current business owner may request, order customer only reads participant status. Runner existence is intentionally fail-closed across any task for that exact order; payment quote matches exact location. Completion requires assigned-driver verified PIN and reauthorizes source, then canonical scoped inventory consumption. No caller-supplied store id.',
  'services/restaurantSupportNotificationDispatch.js': SYSTEM_JOB,
  'services/restaurantPersona/ownerService.js': 'store-scoped through restaurantPersona/access storeIds()/location() (getLocationScope + assertLocationAccess); cross-store reports are owner/manager role-gated',
  'controllers/restaurantHelpController.js': 'restaurant-level support requests gated by requireRestaurantAccess + support permissions; location_id is optional context added in 20261123210000',
  'services/businessOwner/workStartService.js': CUSTOMER_OR_SELF,
  'controllers/adminFoodOrdersController.js': PLATFORM_ADMIN,
  'controllers/agentFoodRefundActions.js': PLATFORM_ADMIN,
  'controllers/businessController.js': AGGREGATE_ONLY,
  'controllers/businessMessagingController.js': 'order rail read is conversation-scoped (business_id + customer_id from the authorized row, message-access gated) and store-scoped inline: location-assigned members only see fo.location_id in their active restaurant_location_memberships, mirroring needsAttention countFoodOrders',
  'controllers/foodWalletController.js': CUSTOMER_OR_SELF,
  'controllers/mainAppController.js': CUSTOMER_OR_SELF,
  'controllers/restaurantCreditAdminController.js': PLATFORM_ADMIN,
  'controllers/restaurantMarketplaceWebhookController.js': SYSTEM_JOB,
  'controllers/restaurantMediaController.js': AGGREGATE_ONLY,
  'controllers/supportConversationsController.js': PLATFORM_ADMIN,
  'controllers/webhookController.js': SYSTEM_JOB,
  'services/promoRedemptionService.js': 'platform promo ledger (D-2582): dispute basis reads one food_orders row by order id or Stripe payment intent from a provider webhook, never a staff store listing',
  'routes/privacy.js': CUSTOMER_OR_SELF,
  'routes/statementInvestigation.js': PLATFORM_ADMIN,
  'services/abandonedRecoveryWorker.js': SYSTEM_JOB,
  'services/access/accessService.js': CUSTOMER_OR_SELF, // projection returns only the signed-in user's business/location scopes
  'services/bookingSlotEngine.js': AGGREGATE_ONLY,
  // Careers facts are computed from one worker's own records (keyed by user_id) across stores.
  'services/careers/profileFacts.js': CUSTOMER_OR_SELF,
  'services/cardStoreForward.js': SCOPED_CALLER,
  'services/runnerJobContract.js': SCOPED_CALLER, // D-2296 SQL fragments/projection only; dashboard/offers callers scope restaurant + location and own-task for non-managers
  'services/runnerCashLedger.js': SCOPED_CALLER, // D-2356 ledger append helper only; settlement/proof/dispute callers resolved restaurant + location scope and locked the scoped row first
  // Single runner-task creation path: manual caller resolved the location
  // scope (resolveTaskLocation + assigned-store check) before calling;
  // automatic POS/online callers pass the already-created order row, whose
  // restaurant_id/location_id are copied, never a client-sent store id.
  'services/runnerTaskFactory.js': SCOPED_CALLER,
  'services/runnerActor.js': 'own-user aggregate count only (D-2436); countActiveJobs counts the signed-in runner own assigned tasks across stores for capacity, returns no store data; standing/assignee reads are restaurant-scoped by caller-resolved restaurant',
  // D-2680..D-2682 bond leg: helper only. Claim/dispatch/create/
  // settlement/cancel callers resolved restaurant + location scope and
  // locked the scoped task row first; manager bond endpoints gate on
  // requireRestaurantAccess + runner.manage. Reservations are keyed by
  // that task id, bond cover itself is profile-global by design.
  'services/runnerBond.js': SCOPED_CALLER,
  // D-2683/D-2684: independent tier standing is per restaurant
  // (per-location opt-in parked, D-2685), so manager bond/payout/
  // fairness reads are restaurant-level behind requireRestaurantAccess
  // + runner.manage; self reads are own-user only and 404 for
  // non-invitees. No location-assigned staff surface reads these rows.
  'controllers/runnerIndependentController.js': BUSINESS_LEVEL,
  // D-2345 offline punch apply; clock-in store resolves through
  // payrollLocation and every punch row is own-user + business scoped
  // under the entry lock. The punch inbox is business_id-scoped (no
  // restaurant_id), so it is not a STORE_TABLES entry.
  'services/portalOfflinePunch.js': SCOPED_CALLER,
  // Fix14 gift race locks: food_orders and gift tenders locked by
  // restaurant_id plus the original redemption's own order/tender ids;
  // gift cards are restaurant-level and callers already resolved access.
  'services/restaurantGiftCardService.js': SCOPED_CALLER,
  // D-2701 gift-card refund restock: valueAccess requireBrand refuses
  // assigned-store callers, so the order read by id + restaurant_id
  // (copying its location_id into the restore) is brand-level.
  'controllers/restaurantGiftCardController.js': BUSINESS_LEVEL,
  'services/chargebackEvidenceService.js': SYSTEM_JOB,
  'services/customer360Sources.js': CUSTOMER_OR_SELF,
  // Customer 360 upgrades: the event-log backfill walks food_orders by
  // primary key as a system job; health scores aggregate one customer's own
  // orders.
  'services/customer360Events.js': SYSTEM_JOB,
  'services/customer360Health.js': CUSTOMER_OR_SELF,
  'services/customer360Lifecycle.js': SYSTEM_JOB,
  'services/customerSpendingSummaryService.js': CUSTOMER_OR_SELF,
  // Dual-approval queue enrichment: admin-only checker list (requireAdmin +
  // requireMoneyApprovalGrant) resolving each movement's own subject id to a
  // display name/status; never a caller-supplied store id.
  'services/dualApprovalService.js': PLATFORM_ADMIN,
  'services/foodAbandonedOrderSweeper.js': SYSTEM_JOB,
  // Cashback wiring: food_orders reads/writes are keyed by order id
  // from already-authorized callers (order hooks, admin/agent refund
  // actions, webhook) or the reconciliation sweep; the payer receipt
  // is customer-scoped in foodController.getOrderCashback and the
  // lots lookup filters by user_id. No staff caller, no store data
  // returned to a caller who did not already hold the order.
  'services/foodCashbackService.js': SYSTEM_JOB,
  'services/profileVisibilityActiveWork.js': CUSTOMER_OR_SELF,
  'services/restaurantDeliveryMarketplaceService.js': SCOPED_CALLER,
  'services/restaurantDeviceCredentials.js': DEVICE_BOUND,
  // Group 13 slice 4g (681-685): every shift query is filtered by the
  // authenticated kiosk device id, and the shift's restaurant/location
  // come from the device record (paired location; migration 989) — the
  // working location is validated against the authorized set derived
  // server-side from that record, never from a client-sent id alone
  // (D-383). No query reads across devices or restaurants.
  'services/creditKioskCashier.js': DEVICE_BOUND,
  // Group 13 slice 4h (686-690): every read is filtered by the caller's
  // resolved scope — the kiosk door reads only the authenticated device's
  // paired location (resolveDeviceScope, D-383), the HQ door only
  // locations of the restaurant requireRestaurantAccess resolved, with an
  // explicit locationId validated against that set (D-391). The period
  // reviews it writes carry the resolved restaurant/location, never a
  // client-sent scope. No query reads across restaurants.
  'services/creditLocationReconciliation.js': SCOPED_CALLER,
  // Punch closeout (Phase 2): the close-of-day sweep closes forgotten
  // punches across ALL stores of one business, by design — either the
  // nightly system job or a business-level manager action (role-gated,
  // business-scoped). The per-entry shift lookup is location-matched
  // (location_id IS NOT DISTINCT FROM the punch's store).
  'services/restaurantPunchCloseout.js': BUSINESS_LEVEL,
  'services/restaurantInventoryAuditService.js': SCOPED_CALLER,
  'services/restaurantInventoryOrderService.js': SCOPED_CALLER,
  'services/restaurantInventoryReplayService.js': SCOPED_CALLER, // replay asserts recorded location via caller-supplied assertLocation before returning
  // Shared usable-stock math: every query is restaurant-scoped and the
  // lot consumption takes an explicit location filter from its caller.
  'services/restaurantInventoryStockService.js': SCOPED_CALLER,
  'services/restaurantKitchenFireService.js': SCOPED_CALLER,
  'services/restaurantKitchenPrinterService.js': SCOPED_CALLER,
  // Persisted order quotes: persistQuote writes the caller-resolved
  // restaurant/location/customer; loadQuote reads by unguessable quote
  // UUID and every foodController caller checks the restaurant +
  // customer binding (assertQuoteBinding / quoteBindingError, with the
  // store in the request fingerprint) before use. No staff caller.
  'services/restaurantOrderQuoteService.js': CUSTOMER_OR_SELF,
  'services/restaurantOrderTaxService.js': SCOPED_CALLER,
  'services/restaurantPosPaymentLedgerService.js': SCOPED_CALLER,
  'services/restaurantPrepTimeService.js': SCOPED_CALLER,
  'services/restaurantStoreMenuService.js': SCOPED_CALLER,
  // Phase 4 scheduling helpers: called only from businessStaffScheduleController
  // after it resolved and asserted the business/location scope. validateShift
  // is parameterized by business + user and never reads across businesses;
  // copyCandidates additionally asserts scope per candidate shift; the
  // forecast reads drafts of one business only (business_id = $1).
  'services/shiftConflictValidation.js': SCOPED_CALLER,
  'services/scheduleCopy.js': SCOPED_CALLER,
  // PTO balances (findings 25-27): called only from
  // businessStaffScheduleController after it resolved and asserted the
  // business/location scope. The scheduled-hours lookup reads the
  // employee's own shifts (business_id + user_id) across the stores
  // they work at, because a time-off request spans all of them; it
  // never reads across businesses.
  'services/ptoBalances.js': SCOPED_CALLER,
  // Phase 7 compliance services: called only from the compliance
  // controller after it resolved restaurant access and location scope.
  // Temperature service now has explicit locationIds predicates and
  // is checked directly by SCOPE_RE instead of the reviewed exceptions.
  'services/restaurantRetentionService.js': SCOPED_CALLER,
  'services/restaurantRollupCache.js': SCOPED_CALLER,
  'services/restaurantTerminalOffline.js': DEVICE_BOUND,
  'services/settlementStatementService.js': BUSINESS_LEVEL,
  'services/staffOffboarding.js': BUSINESS_LEVEL,
  'services/storeHubBootstrap.js': DEVICE_BOUND,
  'services/supportAccountSnapshot.js': PLATFORM_ADMIN,
  'services/supportChatActions.js': CUSTOMER_OR_SELF,
  'services/supportChatNudges.js': SYSTEM_JOB,
  'services/unifiedDeviceService.js': DEVICE_BOUND,
};

const ROOT = path.join(__dirname, '..');
function serverFiles() {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) {
        if (!['node_modules', '__tests__', 'migrations'].includes(name)) walk(full);
      } else if (name.endsWith('.js')) out.push(full);
    }
  };
  ['controllers', 'routes', 'services'].forEach((d) => walk(path.join(ROOT, d)));
  return out;
}

function unscopedStoreAccess() {
  const result = {};
  for (const file of serverFiles()) {
    const src = fs.readFileSync(file, 'utf8');
    if (SCOPE_RE.test(src)) continue;
    const touched = STORE_TABLES.filter((t) => new RegExp(`\\b(FROM|JOIN|UPDATE|INTO)\\s+${t}\\b`, 'i').test(src));
    if (touched.length) result[path.relative(ROOT, file).split(path.sep).join('/')] = touched;
  }
  return result;
}

test('every file touching a per-store table is store-scoped or reviewed', () => {
  const unscoped = unscopedStoreAccess();
  const unreviewed = Object.keys(unscoped).filter((f) => !REVIEWED[f]);
  expect(unreviewed).toEqual([]);
});

test('the reviewed list has no stale entries', () => {
  const unscoped = unscopedStoreAccess();
  const stale = Object.keys(REVIEWED).filter((f) => !unscoped[f]);
  expect(stale).toEqual([]);
});

const targetDb = process.env.STATEMENT_TEST_DATABASE_URL || '';
const usingDisposableDb = /credit_statement_test/.test(targetDb);
(usingDisposableDb ? describe : describe.skip)('schema companion', () => {
  test('STORE_TABLES matches every table with restaurant_id and location_id', async () => {
    jest.unmock('pg');
    const { Client } = jest.requireActual('pg');
    const client = new Client({ connectionString: targetDb });
    await client.connect();
    try {
      const { rows } = await client.query(
        `SELECT a.table_name FROM information_schema.columns a
           JOIN information_schema.columns b
             ON b.table_schema=a.table_schema AND b.table_name=a.table_name AND b.column_name='location_id'
          WHERE a.table_schema='public' AND a.column_name='restaurant_id'
          ORDER BY 1`);
      expect(rows.map((r) => r.table_name)).toEqual([...STORE_TABLES].sort());
    } finally {
      await client.end();
    }
  });
});
