'use strict';

// Source-only, read-only evidence for the missing marketplace -> WMS ->
// Station -> merchant settlement handoff. The canonical schemas currently
// have no foreign key from marketplace_orders to wms_out_orders or
// logistics_shipments, so this module never guesses a relationship from an
// order number, amount, customer or timestamp. Callers must provide explicit
// link evidence; absent links remain blockers.
const AppError = require('../../utils/appError');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const ORDER_ID = /^[1-9]\d{0,18}$/;
const NON_NEGATIVE = /^(0|[1-9]\d{0,18})$/;

function fail(code, status = 400) {
  throw new AppError('Order handoff evidence refused', status, `wms_${code}`);
}
function orderId(value) {
  if (typeof value !== 'string' || !ORDER_ID.test(value)) fail('order_id');
  return value;
}
function uuid(value, code = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value.toLowerCase();
}
function minor(value, code = 'amount') {
  if (typeof value !== 'string' || !NON_NEGATIVE.test(value)) fail(code);
  return BigInt(value);
}
function exactObject(value, fields, code = 'request') {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).length !== fields.length
      || !fields.every((field) => Object.hasOwn(value, field))) fail(code);
}
function issue(issues, code) {
  if (!issues.includes(code)) issues.push(code);
}

function reviewOrderStationHandoff(input) {
  exactObject(input, ['order', 'transactions', 'allocations', 'shipment', 'custodyEvents', 'settlement']);
  const { order, transactions, allocations, shipment, custodyEvents, settlement } = input;
  exactObject(order, ['id', 'status', 'totalMinor', 'currency']);
  const id = orderId(order.id);
  const total = minor(order.totalMinor, 'order_amount');
  const currency = typeof order.currency === 'string' ? order.currency.toUpperCase() : '';
  const issues = [];
  if (currency !== 'USD') issue(issues, 'unsupported_or_missing_order_currency');
  if (!['paid', 'processing', 'completed'].includes(order.status)) issue(issues, 'order_not_paid');

  if (!Array.isArray(transactions) || transactions.length !== 1) {
    issue(issues, 'charge_ambiguous_or_missing');
  } else {
    exactObject(transactions[0], ['orderId', 'status', 'amountMinor', 'currency', 'completed'], 'transaction');
    const tx = transactions[0];
    if (String(tx.orderId) !== id) issue(issues, 'charge_order_link_missing');
    if (tx.status !== 'succeeded' || tx.completed !== true) issue(issues, 'charge_not_captured');
    if (minor(tx.amountMinor) !== total) issue(issues, 'charge_amount_mismatch');
    if (String(tx.currency || '').toUpperCase() !== currency) issue(issues, 'charge_currency_mismatch');
  }

  if (!Array.isArray(allocations) || allocations.length === 0) {
    issue(issues, 'wms_allocation_missing');
  } else {
    const seenWmsLines = new Set();
    for (const allocation of allocations) {
      exactObject(allocation,
        ['orderId', 'lineId', 'wmsOrderId', 'wmsLineId', 'custodyId', 'quantity', 'sellerBusinessId'],
        'allocation');
      if (String(allocation.orderId) !== id) issue(issues, 'wms_order_link_mismatch');
      uuid(allocation.wmsOrderId, 'wms_order_id');
      uuid(allocation.wmsLineId, 'wms_line_id');
      uuid(allocation.custodyId, 'custody_id');
      const allocationKey = `${allocation.wmsOrderId}:${allocation.wmsLineId}`;
      if (seenWmsLines.has(allocationKey)) issue(issues, 'duplicate_wms_allocation');
      seenWmsLines.add(allocationKey);
      minor(String(allocation.quantity), 'allocation_quantity');
      if (!Number.isSafeInteger(allocation.sellerBusinessId) || allocation.sellerBusinessId < 1) {
        issue(issues, 'seller_scope_missing');
      }
    }
  }

  // logistics_shipments is a separate parcel network table. It has no
  // marketplace order reference in the canonical migration, so only an
  // explicit, reviewed link can satisfy this check.
  if (!shipment) {
    issue(issues, 'parcel_link_missing');
  } else {
    exactObject(shipment,
      ['orderId', 'shipmentId', 'wmsOrderId', 'destStationId', 'status', 'pickupProof'],
      'shipment');
    if (String(shipment.orderId) !== id) issue(issues, 'parcel_order_link_mismatch');
    uuid(shipment.shipmentId, 'shipment_id');
    uuid(shipment.wmsOrderId, 'parcel_wms_link');
    uuid(shipment.destStationId, 'destination_station_id');
    if (shipment.status !== 'at_dest_station') issue(issues, 'parcel_not_at_station');
    if (allocations.length && !allocations.some((allocation) =>
      String(allocation.wmsOrderId).toLowerCase() === shipment.wmsOrderId.toLowerCase())) {
      issue(issues, 'parcel_wms_link_mismatch');
    }
    if (!shipment.pickupProof) issue(issues, 'pickup_proof_missing');
    else {
      exactObject(shipment.pickupProof, ['sessionId', 'verifiedAt', 'online'], 'pickup_proof');
      uuid(shipment.pickupProof.sessionId, 'pickup_session_id');
      if (typeof shipment.pickupProof.verifiedAt !== 'string'
          || !Number.isFinite(Date.parse(shipment.pickupProof.verifiedAt))) issue(issues, 'pickup_proof_invalid');
      if (shipment.pickupProof.online !== true) issue(issues, 'offline_release_forbidden');
    }
  }
  if (!Array.isArray(custodyEvents) || custodyEvents.length === 0) issue(issues, 'custody_proof_missing');

  if (!settlement) {
    issue(issues, 'merchant_settlement_missing');
  } else {
    exactObject(settlement,
      ['orderId', 'sellerBusinessId', 'currency', 'grossMinor', 'taxMinor', 'platformFeeMinor',
        'transportFeeMinor', 'storageFeeMinor', 'refundMinor', 'postedNetMinor', 'status', 'idempotencyKey'],
      'settlement');
    if (String(settlement.orderId) !== id) issue(issues, 'settlement_order_link_mismatch');
    if (typeof settlement.sellerBusinessId !== 'number' || settlement.sellerBusinessId < 1) issue(issues, 'seller_scope_missing');
    if (String(settlement.currency || '').toUpperCase() !== currency) issue(issues, 'settlement_currency_mismatch');
    const amounts = ['grossMinor', 'taxMinor', 'platformFeeMinor', 'transportFeeMinor', 'storageFeeMinor', 'refundMinor']
      .map((field) => [field, minor(settlement[field], `settlement_${field}`)]);
    const byName = Object.fromEntries(amounts);
    const deductions = byName.taxMinor + byName.platformFeeMinor + byName.transportFeeMinor
      + byName.storageFeeMinor + byName.refundMinor;
    if (deductions > byName.grossMinor) issue(issues, 'settlement_deductions_exceed_gross');
    const expected = byName.grossMinor - deductions;
    if (minor(settlement.postedNetMinor, 'settlement_posted_net') !== expected) issue(issues, 'settlement_net_mismatch');
    if (settlement.status !== 'posted') issue(issues, 'settlement_unposted');
    if (typeof settlement.idempotencyKey !== 'string' || settlement.idempotencyKey.length < 8) issue(issues, 'settlement_idempotency_missing');
  }

  return Object.freeze({
    orderId: id,
    currency,
    reconciled: issues.length === 0,
    issues: Object.freeze(issues),
    // Even a clean evidence fixture is advisory until durable FKs, custody
    // events and settlement posting semantics are reviewed and activated.
    evidenceOnly: true,
    canAllocate: false,
    canShip: false,
    canReleasePickup: false,
    canPostSettlement: false,
  });
}

module.exports = { reviewOrderStationHandoff };
