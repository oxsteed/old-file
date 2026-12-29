'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reviewOrderStationHandoff } = require('../staging/wms/orderStationReconciliationEvidence');

const order = { id: '9001', status: 'paid', totalMinor: '12500', currency: 'USD' };
const good = {
  order,
  transactions: [{ orderId: '9001', status: 'succeeded', amountMinor: '12500', currency: 'USD', completed: true }],
  allocations: [{ orderId: '9001', lineId: 'line-1',
    wmsOrderId: '11111111-1111-4111-8111-111111111111',
    wmsLineId: '22222222-2222-4222-8222-222222222222',
    custodyId: '33333333-3333-4333-8333-333333333333', quantity: '2', sellerBusinessId: 44 }],
  shipment: { orderId: '9001', shipmentId: '44444444-4444-4444-8444-444444444444',
    wmsOrderId: '11111111-1111-4111-8111-111111111111',
    destStationId: '55555555-5555-4555-8555-555555555555', status: 'at_dest_station',
    pickupProof: { sessionId: '66666666-6666-4666-8666-666666666666', verifiedAt: '2026-12-28T10:00:00.000Z', online: true } },
  custodyEvents: [{ type: 'arrived_dest' }],
  settlement: { orderId: '9001', sellerBusinessId: 44, currency: 'USD', grossMinor: '12500',
    taxMinor: '1000', platformFeeMinor: '500', transportFeeMinor: '0', storageFeeMinor: '0',
    refundMinor: '0', postedNetMinor: '11000', status: 'posted', idempotencyKey: 'settlement-9001-1' },
};

test('clean explicit links reconcile as evidence only and never authorize writes', () => {
  const result = reviewOrderStationHandoff(good);
  assert.equal(result.reconciled, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.evidenceOnly, true);
  assert.equal(result.canAllocate, false);
  assert.equal(result.canReleasePickup, false);
});

test('missing marketplace-to-WMS and parcel joins fail closed instead of guessing', () => {
  const result = reviewOrderStationHandoff({ ...good, allocations: [], shipment: null });
  assert.equal(result.reconciled, false);
  assert.deepEqual(result.issues, ['wms_allocation_missing', 'parcel_link_missing']);
});

test('paid order with non-captured charge, wrong currency and refund mismatch remains blocked', () => {
  const result = reviewOrderStationHandoff({
    ...good,
    order: { ...order, currency: 'HTG' },
    transactions: [{ orderId: '9001', status: 'processing', amountMinor: '12499', currency: 'USD', completed: false }],
    settlement: { ...good.settlement, currency: 'USD', refundMinor: '100', postedNetMinor: '11000' },
  });
  assert.equal(result.reconciled, false);
  assert.ok(result.issues.includes('unsupported_or_missing_order_currency'));
  assert.ok(result.issues.includes('charge_not_captured'));
  assert.ok(result.issues.includes('charge_amount_mismatch'));
  assert.ok(result.issues.includes('settlement_currency_mismatch'));
  assert.ok(result.issues.includes('settlement_net_mismatch'));
});

test('offline or non-destination pickup proof cannot release custody', () => {
  const result = reviewOrderStationHandoff({
    ...good,
    shipment: { ...good.shipment, status: 'in_transit',
      pickupProof: { ...good.shipment.pickupProof, online: false } },
  });
  assert.ok(result.issues.includes('parcel_not_at_station'));
  assert.ok(result.issues.includes('offline_release_forbidden'));
});

test('duplicate WMS lines and a parcel bound to another WMS order stay blocked', () => {
  const duplicate = { ...good.allocations[0] };
  const result = reviewOrderStationHandoff({
    ...good,
    allocations: [good.allocations[0], duplicate],
    shipment: { ...good.shipment,
      wmsOrderId: '77777777-7777-4777-8777-777777777777' },
  });
  assert.ok(result.issues.includes('duplicate_wms_allocation'));
  assert.ok(result.issues.includes('parcel_wms_link_mismatch'));
});

test('posted seller net must be exact and idempotent', () => {
  const result = reviewOrderStationHandoff({
    ...good,
    settlement: { ...good.settlement, postedNetMinor: '10999', idempotencyKey: 'x' },
  });
  assert.ok(result.issues.includes('settlement_net_mismatch'));
  assert.ok(result.issues.includes('settlement_idempotency_missing'));
});
