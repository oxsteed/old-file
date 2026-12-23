import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRestaurantDiscoveryParams } from './restaurantDiscovery.js';

test('discovery params carry open-now and fulfillment filters', () => {
  const params = buildRestaurantDiscoveryParams({ openNow: true, fulfillment: 'delivery' });
  assert.equal(params.open_now, true);
  assert.equal(params.fulfillment, 'delivery');
});

test('discovery params omit filters when unset and reject unknown fulfillment modes', () => {
  const params = buildRestaurantDiscoveryParams({ fulfillment: 'drone' });
  assert.equal(params.open_now, undefined);
  assert.equal(params.fulfillment, undefined);
});

import { isRestaurantAcceptingOnline, isRestaurantOnlineOrderingBlocked, restaurantHoursLabel } from './restaurantDiscovery.js';

test('accepting truth prefers the server-derived state over raw flags (D-3030)', () => {
  assert.equal(isRestaurantAcceptingOnline({
    is_accepting_online_orders_now: false, is_accepting_orders_now: true, accepts_online_orders: true,
  }), false);
  assert.equal(isRestaurantAcceptingOnline({
    is_accepting_orders_now: true, accepts_online_orders: true, is_open: true,
  }), true);
});

test('timed blocks allow scheduled ordering, indefinite blocks do not (D-3030)', () => {
  assert.equal(isRestaurantOnlineOrderingBlocked({ accepting_online_source: 'channel_pause' }), false);
  assert.equal(isRestaurantOnlineOrderingBlocked({ accepting_online_source: 'hours_closed' }), false);
  assert.equal(isRestaurantOnlineOrderingBlocked({ accepting_online_source: 'legacy_pause' }), true);
  assert.equal(isRestaurantOnlineOrderingBlocked({ accepting_online_source: 'channel_disabled' }), true);
});

test('hours label names a channel pause instead of open hours (D-3030)', () => {
  const t = (key) => key;
  assert.equal(restaurantHoursLabel({
    accepting_online_source: 'channel_pause', hours_message_code: 'open_until',
    hours_message_params: { closesAt: '9:00 PM' },
  }, t), 'food.home.discovery.ordersPaused');
});
