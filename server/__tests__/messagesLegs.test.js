'use strict';
/** Messages legs gate (D-2369..D-2372): business order rail, assignee
 * name, helper dock full-page deep link. */
const fs = require('fs');
const path = require('path');
const {
  ACTIVE_ORDER_STATUSES,
  MAX_RAIL_ITEMS,
  resolveBusinessOrderRail,
} = require('../utils/businessOrderRail');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const readClient = (f) => fs.readFileSync(path.join(__dirname, '../../client/src', f), 'utf8');

const order = (overrides = {}) => ({
  id: 42,
  status: 'preparing',
  fulfillment_type: 'pickup',
  payment_status: 'paid',
  total_cents: 2599,
  currency_code: 'HTG',
  queue_number: 7,
  promised_at: '2026-12-19T18:00:00.000Z',
  pickup_code: '483920',
  pickup_code_verified_at: null,
  ...overrides,
});

describe('business order rail resolution (D-2369)', () => {
  test('zero active orders resolve to no rail', () => {
    expect(resolveBusinessOrderRail([])).toBeNull();
    expect(resolveBusinessOrderRail(null)).toBeNull();
    expect(resolveBusinessOrderRail([order({ status: 'completed' })])).toBeNull();
  });

  test('two active orders are ambiguous and carry no order facts', () => {
    const rail = resolveBusinessOrderRail([order(), order({ id: 43 })], [
      { item_name: 'Soup', quantity: 1, line_total_cents: 900 },
    ]);
    expect(rail).toEqual({ state: 'multiple' });
    expect(JSON.stringify(rail)).not.toContain('483920');
    expect(JSON.stringify(rail)).not.toContain('2599');
  });

  test('exactly one active order resolves bounded facts in its own currency', () => {
    const rail = resolveBusinessOrderRail([order()], [
      { item_name: 'Griot plate', quantity: 2, line_total_cents: 2000 },
      { item_name: 'Juice', quantity: 1, line_total_cents: 599 },
    ]);
    expect(rail.state).toBe('single');
    expect(rail.order).toMatchObject({
      id: '42',
      status: 'preparing',
      fulfillmentType: 'pickup',
      paymentStatus: 'paid',
      totalCents: 2599,
      currencyCode: 'HTG',
      queueNumber: 7,
      pickupCodeState: 'pending',
      itemsTruncated: false,
    });
    expect(rail.order.items).toHaveLength(2);
  });

  test('pickup code itself never rides the rail, only its state (D-2370)', () => {
    const pending = resolveBusinessOrderRail([order()]);
    const verified = resolveBusinessOrderRail([
      order({ pickup_code_verified_at: '2026-12-19T18:05:00.000Z' }),
    ]);
    const delivery = resolveBusinessOrderRail([order({ fulfillment_type: 'delivery' })]);
    expect(JSON.stringify(pending)).not.toContain('483920');
    expect(verified.order.pickupCodeState).toBe('verified');
    expect(delivery.order.pickupCodeState).toBeNull();
  });

  test('items are bounded with a truncated flag; unknown enums hide', () => {
    const many = Array.from({ length: MAX_RAIL_ITEMS + 3 }, (_, i) => ({
      item_name: `Item ${i}`, quantity: 1, line_total_cents: 100,
    }));
    const rail = resolveBusinessOrderRail(
      [order({ status: 'ready', fulfillment_type: 'bogus', payment_status: 'bogus', currency_code: 'x' })],
      many,
    );
    expect(rail.order.items).toHaveLength(MAX_RAIL_ITEMS);
    expect(rail.order.itemsTruncated).toBe(true);
    expect(rail.order.fulfillmentType).toBeNull();
    expect(rail.order.paymentStatus).toBeNull();
    expect(rail.order.currencyCode).toBeNull();
    expect(ACTIVE_ORDER_STATUSES).toEqual(['received', 'accepted', 'preparing', 'ready']);
  });
});

describe('messages legs wiring', () => {
  test('getConversation scopes the rail to the authorized conversation row', () => {
    const ctrl = read('controllers/businessMessagingController.js');
    expect(ctrl).toContain('resolveBusinessOrderRail');
    expect(ctrl).toContain("conversation.conversation_type === 'customer' && conversation.customer_id");
    expect(ctrl).toContain('WHERE fo.business_id = $1 AND fo.customer_id = $2');
    // Store boundary: location-assigned members see only their stores' orders.
    expect(ctrl).toContain('restaurant_location_memberships');
    expect(ctrl).toContain('fo.location_id IN');
    expect(ctrl).toContain('LIMIT 2');
    expect(ctrl).toContain('order_rail: orderRail');
    // D-2371: assignee name resolved server-side, never a raw UUID in UI.
    expect(ctrl).toContain('assigned_name: assignedName');
  });

  test('hero renders the rail and the dock deep-links the thread (D-2372)', () => {
    const hero = readClient('components/messaging/ThreadHero.jsx');
    expect(hero).toContain("hero.orderRail?.state === 'multiple'");
    expect(hero).toContain("hero.orderRail?.state === 'single'");
    expect(hero).toContain('hero.assignedName');
    const dock = readClient('components/helperProfile/chat/PublicProfileMessenger.jsx');
    expect(dock).toContain('`/messages/${openConversationId}`');
    expect(dock).toContain('onConversationIdChange={handleConversationIdChange}');
    const panel = readClient('components/helperProfile/chat/ChatPanel.tsx');
    expect(panel).toContain('onConversationIdChange?.(conversationId)');
  });

  test('order rail strings exist in all five locales', () => {
    const keys = [
      'title', 'assigned', 'multiple', 'queue', 'fulfillmentLabel', 'paymentLabel',
      'pickupCodeLabel', 'pickupCodeVerified', 'pickupCodePending', 'total', 'itemsTruncated', 'promisedLabel',
    ];
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(readClient(`locales/${locale}.json`));
      const rail = catalog.msgMoney.hero.orderRail;
      expect(rail).toBeTruthy();
      for (const key of keys) expect(typeof rail[key]).toBe('string');
      expect(Object.keys(rail.status)).toHaveLength(7);
      expect(Object.keys(rail.fulfillment)).toHaveLength(4);
      expect(Object.keys(rail.payment)).toHaveLength(6);
    }
  });
});
