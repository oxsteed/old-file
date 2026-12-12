'use strict';
// 2026-12-12 restaurant team audit batch: NEW-1..5, RSTM-B1..B5, item 440,
// G8-N5/N7, G8-5/7/27/29, cons G8-12/2, G8-15. Source contracts pin the
// legs that used to be missing so a refactor cannot silently drop them.
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.resolve(__dirname, '../..', p), 'utf8');

const team = read('server/services/restaurantPersona/teamService.js');
const panel = read('client/src/components/businessHub/g56/ShiftPanel.jsx');
const kds = read('client/src/pages/food/FoodKitchenPage.jsx');
const appFlow = read('server/controllers/restaurantAppFlowController.js');

describe('NEW-1 substitution form sends order_item_id', () => {
  test('pickers return order items and the form sends the chosen id', () => {
    expect(team).toContain('order_items: orderItems');
    expect(panel).toContain('body.order_item_id = Number(form.order_item_id)');
    expect(panel).toContain("form.kind === 'substitution' && (!form.order_item_id");
  });
});

describe('NEW-2 batch print reprint and zero jobs', () => {
  test('reprint re-queues and zero jobs fail loud', () => {
    const printer = read('server/services/restaurantKitchenPrinterService.js');
    expect(team).toContain('reprint: true');
    expect(team).toContain("fail(409, 'no_print_jobs'");
    expect(printer).toContain("status = 'queued', attempt_count = 0");
    expect(panel).toContain('printQueued');
  });
});

describe('NEW-3/B2 permission gates', () => {
  test('label, pickers, verify, pack and history require catalog permissions', () => {
    expect(team).toMatch(/packageLabel[\s\S]{0,200}needAny\(c, \['kitchen\.view', 'orders\.view'\]\)/);
    expect(team).toMatch(/setPack[\s\S]{0,120}need\(c, 'kitchen\.update'\)/);
    expect(team).toMatch(/ticketHistory[\s\S]{0,120}need\(c, 'kitchen\.view'\)/);
    expect(team).toMatch(/verifyPickupCode[\s\S]{0,200}needAny/);
    expect(team).toMatch(/driverArrivals[\s\S]{0,120}needAny/);
    expect(team).toMatch(/pickers[\s\S]{0,120}needAny/);
  });
});

describe('RSTM-B3 end shift decides inside the transaction', () => {
  test('owned tickets are re-read FOR UPDATE before the handoff decision', () => {
    const fn = team.slice(team.indexOf('async function endShift(c, body)'));
    expect(fn).toContain('FOR UPDATE');
    expect(fn.indexOf('withTransaction')).toBeLessThan(fn.indexOf('handoff_required'));
    expect(fn).not.toContain('endShiftPreview(c)');
  });
});

describe('NEW-4/NEW-5 late list and shift integrity', () => {
  test('late rows render promised time and minutes late', () => {
    expect(panel).toContain('o.late_minutes');
    expect(panel).not.toContain('o.guest_name');
  });
  test('shift_id validated and readiness recorded once', () => {
    expect(team).toContain("fail(409, 'shift_mismatch')");
    expect(team).toContain('if (k.readiness_ack_at) return k;');
  });
});

describe('RSTM-B1/B4/B5 panel renders what the API returns', () => {
  test('break owned warning and return summary render', () => {
    expect(panel).toContain('breakOwnedWarning');
    expect(panel).toContain('summary.new_orders');
    expect(panel).toContain('summary.handoffs');
  });
  test('incidents show owner, follow-up and gate resolve', () => {
    expect(panel).toContain('row.owner_name');
    expect(panel).toContain('row.follow_up_overdue');
    expect(panel).toContain('row.can_resolve');
    expect(team).toContain('can_resolve:');
  });
  test('end-shift preview labels pickup exceptions and lists them', () => {
    expect(panel).toContain("p.tr('pickupExceptions')");
    expect(panel).not.toMatch(/lateOrders'\): \{p\.data\.pickup_exceptions/);
  });
});

describe('item 440 station reopening check', () => {
  test('reactivation requires the checklist server and client side', () => {
    expect(appFlow).toContain('station_reopening_checks_incomplete');
    expect(appFlow).toContain("'cleaned', 'tested', 'temperature_ok', 'staffed'");
    const ops = read('client/src/components/businessHub/g56/RestaurantOpsPanel.jsx');
    expect(ops).toContain('STATION_REOPEN_CHECKS');
    expect(ops).toContain('reopening_checks');
  });
});

describe('G8-N7 customer substitution answer surface', () => {
  test('tracking page answers, guest route and guest notice exist', () => {
    const track = read('client/src/pages/food/FoodTrackPage.jsx');
    expect(track).toContain('pending_substitution_questions');
    expect(track).toContain('/api/restaurants/tracked/order-questions/');
    const routes = read('server/routes/restaurantPersona.js');
    expect(routes).toContain('/tracked/order-questions/:issueId');
    expect(team).toContain('notifyGuestSubstitution');
  });
});

describe('G8-5/7/27/29 kitchen board legs', () => {
  test('modifiers reach feed, printer payload, print bridge and board', () => {
    expect(appFlow).toContain('food_order_item_modifiers m');
    expect(kds).toContain('item.modifiers');
    const printer = read('server/services/restaurantKitchenPrinterService.js');
    expect(printer).toContain('AS modifiers');
    const bridge = read('server/services/restaurantPrintBridge.js');
    expect(bridge).toContain('item.modifiers');
  });
  test('problem button escalates, quick-86 on KDS and POS, location on ticket', () => {
    expect(kds).toContain("performItemAction(order, item, 'problem', reason)");
    expect(appFlow).toContain('restaurant_kitchen_problem:');
    expect(kds).toContain('quick86');
    const pos = read('client/src/pages/food/RestaurantPOSPage.jsx');
    expect(pos).toContain('quick86');
    expect(appFlow).toContain('AS location_name');
    expect(kds).toContain('order.location_name');
  });
});

describe('cons G8-12 ready gate and G8-2/G8-15 notification legs', () => {
  test('order-center Advance sends mark_ready and server gates engaged orders', () => {
    const merchant = read('client/src/pages/food/FoodMerchantPage.jsx');
    expect(merchant).toContain("options.action = 'mark_ready'");
    const food = read('server/controllers/foodController.js');
    expect(food).toContain('cons G8-12');
    expect(food).toContain("engaged.kitchen_status <> 'queued'");
  });
  test('case outbox dispatcher and late sweeper are scheduled', () => {
    const { SCHEDULED_WORKERS } = require('../workers/scheduledWorkerSchedule');
    const names = SCHEDULED_WORKERS.map(([name]) => name);
    expect(names).toContain('restaurantSupportCaseNotifications');
    expect(names).toContain('restaurantLateOrderAlerts');
    const dispatch = read('server/services/restaurantSupportNotificationDispatch.js');
    expect(dispatch).toContain("delivery_status = 'skipped'");
    const late = read('server/services/restaurantLateOrderAlerts.js');
    expect(late).toContain('late_alerted_at = NOW()');
  });
});
