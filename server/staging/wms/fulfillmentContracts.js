'use strict';

// Staged pure contracts for the handoff between commerce, warehouse custody
// and a Station. They validate evidence only. They do not reserve stock,
// mutate an order, issue a pickup code or release a parcel.
const AppError = require('../../utils/appError');
const { assertUsdCheckoutCurrency } = require('../../services/marketplaceCheckoutCurrency');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const INTEGER = /^(0|[1-9]\d{0,18})$/;
const POSITIVE = /^[1-9]\d{0,18}$/;

function fail(code, status = 400) {
  throw new AppError('Fulfillment handoff refused', status, `wms_${code}`);
}
function uuid(value) {
  if (typeof value !== 'string' || !UUID.test(value)) fail('id');
  return value.toLowerCase();
}
function amount(value, positive = false) {
  const pattern = positive ? POSITIVE : INTEGER;
  if (typeof value !== 'string' || !pattern.test(value) || BigInt(value) > 9223372036854775807n) {
    fail('quantity');
  }
  return value;
}
function integer(value, code) {
  if (!Number.isSafeInteger(value) || value < 1) fail(code);
  return value;
}
function time(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('date');
  const parsed = new Date(value);
  if (parsed.toISOString() !== value) fail('date');
  return value;
}

function assignOrderLines(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== 5
      || !['orderId', 'sellerBusinessId', 'businessCountry', 'lines', 'allocations']
        .every(key => Object.hasOwn(input, key))) {
    fail('request');
  }
  const orderId = amount(input.orderId, true);
  integer(input.sellerBusinessId, 'seller');
  if (typeof input.businessCountry !== 'string' || !/^[A-Z]{2}$/.test(input.businessCountry)) fail('country');
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) fail('lines');
  if (!Array.isArray(input.allocations)) fail('allocation');
  const byLine = new Map();
  const lines = Array.from(input.lines, (line) => {
    if (!line || typeof line !== 'object' || Array.isArray(line)
        || Object.keys(line).length !== 3 || !['lineId', 'variantId', 'quantity']
          .every(key => Object.hasOwn(line, key))) fail('line');
    const lineId = amount(line.lineId, true);
    if (byLine.has(lineId)) fail('line');
    byLine.set(lineId, []);
    return Object.freeze({ lineId, variantId: uuid(line.variantId), quantity: amount(line.quantity, true) });
  });
  for (const item of input.allocations) {
    if (!byLine.has(item?.lineId)) fail('allocation');
    byLine.get(item.lineId).push(item);
  }
  // One stock snapshot per site/variant, even when several order lines
  // draw on it. Never multiply a site's eligible units by its line count.
  const sites = new Map();
  const stock = new Map();
  const allocationKeys = new Set();
  const allocations = [];
  for (const line of lines) {
    const matches = byLine.get(line.lineId);
    if (!matches.length) fail('assignment_incomplete', 409);
    let assigned = 0n;
    for (const item of matches) {
      if (!item || typeof item !== 'object' || Array.isArray(item)
          || Object.keys(item).length !== 8
          || !['lineId', 'custodyId', 'warehouseId', 'variantId', 'quantity', 'eligibleUnits', 'policyVersion', 'country']
            .every(key => Object.hasOwn(item, key))) fail('allocation');
      const custodyId = uuid(item.custodyId);
      const key = `${line.lineId}:${custodyId}`;
      if (allocationKeys.has(key)) fail('duplicate_site');
      allocationKeys.add(key);
      const quantity = amount(item.quantity, true);
      const eligibleUnits = amount(item.eligibleUnits);
      const bucket = `${custodyId}:${line.variantId}`;
      const snapshot = stock.get(bucket) || { eligibleUnits, assigned: 0n };
      snapshot.assigned += BigInt(quantity);
      if (uuid(item.variantId) !== line.variantId || snapshot.eligibleUnits !== eligibleUnits
          || snapshot.assigned > BigInt(eligibleUnits)) fail('stock_evidence', 409);
      stock.set(bucket, snapshot);
      if (typeof item.country !== 'string' || item.country !== input.businessCountry) fail('country', 404);
      const policyVersion = integer(item.policyVersion, 'policy');
      const warehouseId = integer(item.warehouseId, 'warehouse');
      const previous = sites.get(custodyId);
      if (previous && (previous.warehouseId !== warehouseId || previous.policyVersion !== policyVersion)) {
        fail('site_mismatch', 409);
      }
      sites.set(custodyId, { warehouseId, policyVersion });
      assigned += BigInt(quantity);
      allocations.push(Object.freeze({
        lineId: line.lineId, custodyId, warehouseId,
        variantId: line.variantId, quantity, eligibleUnits, policyVersion, country: item.country,
      }));
    }
    if (assigned !== BigInt(line.quantity)) fail('assignment_incomplete', 409);
  }
  return Object.freeze({ orderId, sellerBusinessId: input.sellerBusinessId,
    businessCountry: input.businessCountry, lines: Object.freeze(lines), allocations: Object.freeze(allocations),
    status: 'quantities_matched', evidenceOnly: true, canAllocate: false });
}

function assistedStationPreflight(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== 7
      || !['shipmentId', 'stationId', 'status', 'destStationId', 'pendingHandoff', 'proof', 'now']
        .every(key => Object.hasOwn(input, key))) fail('request');
  const shipmentId = uuid(input.shipmentId);
  const stationId = uuid(input.stationId);
  if (uuid(input.destStationId) !== stationId || input.status !== 'at_dest_station') fail('station_scope', 404);
  if (input.pendingHandoff !== false) fail('handoff_pending', 409);
  time(input.now);
  const proof = input.proof;
  if (!proof || typeof proof !== 'object' || Array.isArray(proof) || Object.keys(proof).length !== 3
      || !['kind', 'sessionId', 'verifiedAt'].every(key => Object.hasOwn(proof, key))
      || proof.kind !== 'recipient_session') fail('proof', 403);
  const sessionId = uuid(proof.sessionId);
  const verifiedAt = time(proof.verifiedAt);
  if (verifiedAt > input.now) fail('proof', 403);
  return Object.freeze({ shipmentId, stationId, sessionId, verifiedAt,
    mode: 'assisted_station', onlineRecheckRequired: true, offlineRelease: false,
    assistedSessionVerified: false, canRequestPickupCode: false, canReleasePickup: false });
}

function reconcileMerchantSettlement(input) {
  const fields = ['currency', 'orderStatus', 'chargeStatus', 'fulfillmentStatus', 'settlementStatus',
    'grossMinor', 'taxMinor', 'platformFeeMinor', 'transportFeeMinor', 'storageFeeMinor',
    'refundMinor', 'expectedSellerNetMinor', 'postedSellerNetMinor'];
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== fields.length || !fields.every(key => Object.hasOwn(input, key))) {
    fail('request');
  }
  assertUsdCheckoutCurrency(input.currency);
  const values = Object.fromEntries(fields.slice(5).map(key => [key, BigInt(amount(input[key]))]));
  const deductions = values.taxMinor + values.platformFeeMinor + values.transportFeeMinor
    + values.storageFeeMinor + values.refundMinor;
  if (deductions > values.grossMinor) fail('settlement_amount', 409);
  const calculated = values.grossMinor - deductions;
  const issues = [];
  if (!['paid', 'completed'].includes(input.orderStatus)) issues.push('order_unpaid');
  if (input.chargeStatus !== 'succeeded') issues.push('charge_unconfirmed');
  if (input.fulfillmentStatus !== 'delivered') issues.push('fulfillment_unconfirmed');
  if (input.settlementStatus !== 'posted') issues.push('settlement_unposted');
  if (BigInt(input.expectedSellerNetMinor) !== calculated) issues.push('expected_net_mismatch');
  if (BigInt(input.postedSellerNetMinor) !== calculated) issues.push('posted_net_mismatch');
  return Object.freeze({ currency: 'USD', calculatedSellerNetMinor: calculated.toString(),
    amountsMatch: values.expectedSellerNetMinor === calculated && values.postedSellerNetMinor === calculated,
    reconciled: false, canPostSettlement: false, issues: Object.freeze(issues), evidenceOnly: true });
}

module.exports = { assignOrderLines, assistedStationPreflight, reconcileMerchantSettlement };
