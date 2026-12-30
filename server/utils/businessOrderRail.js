'use strict';

/**
 * Business order rail (Messages legs checkpoint, D-2369/D-2370).
 *
 * No row links a food order to a business conversation, so the rail
 * never guesses: order details resolve only when the customer has
 * exactly one active food order at this business. Zero active orders
 * resolve to null (no rail), two or more resolve to an ambiguous
 * marker with no order facts. The pickup code itself is never copied
 * into the rail; only whether it has been verified, so the messages
 * surface cannot leak the code the customer must present.
 */

const ACTIVE_ORDER_STATUSES = ['received', 'accepted', 'preparing', 'ready'];
const KNOWN_ORDER_STATUSES = [...ACTIVE_ORDER_STATUSES, 'completed', 'cancelled', 'refunded'];
const KNOWN_FULFILLMENT_TYPES = ['pickup', 'dine_in', 'delivery', 'kiosk'];
const KNOWN_PAYMENT_STATUSES = ['unpaid', 'requires_payment', 'paid', 'failed', 'refunded', 'partially_refunded'];
const MAX_RAIL_ITEMS = 20;

function knownOrNull(value, known) {
  const normalized = String(value || '').toLowerCase();
  return known.includes(normalized) ? normalized : null;
}

function nonNegativeCents(value) {
  if (value == null || String(value).trim() === '') return null;
  const cents = Number(value);
  return Number.isFinite(cents) && cents >= 0 ? Math.round(cents) : null;
}

function boundedItems(itemRows) {
  const rows = Array.isArray(itemRows) ? itemRows : [];
  const items = rows.slice(0, MAX_RAIL_ITEMS).map((row) => ({
    name: String(row?.item_name || '').slice(0, 160),
    quantity: Number.isFinite(Number(row?.quantity)) && Number(row.quantity) > 0
      ? Math.round(Number(row.quantity))
      : 1,
    lineTotalCents: nonNegativeCents(row?.line_total_cents),
  })).filter((item) => item.name);
  return { items, itemsTruncated: rows.length > MAX_RAIL_ITEMS };
}

/**
 * orderRows: active food_orders for this business + customer, newest
 * first, fetched with LIMIT 2 by the caller (one row proves exactly
 * one active order; two prove ambiguity). itemRows are only read for
 * the single-order case.
 */
function resolveBusinessOrderRail(orderRows, itemRows = []) {
  const rows = (Array.isArray(orderRows) ? orderRows : [])
    .filter((row) => ACTIVE_ORDER_STATUSES.includes(String(row?.status || '').toLowerCase()));
  if (rows.length === 0) return null;
  if (rows.length > 1) return { state: 'multiple' };

  const order = rows[0];
  const fulfillmentType = knownOrNull(order.fulfillment_type, KNOWN_FULFILLMENT_TYPES);
  const { items, itemsTruncated } = boundedItems(itemRows);
  return {
    state: 'single',
    order: {
      id: order.id != null ? String(order.id) : null,
      status: knownOrNull(order.status, KNOWN_ORDER_STATUSES),
      fulfillmentType,
      paymentStatus: knownOrNull(order.payment_status, KNOWN_PAYMENT_STATUSES),
      totalCents: nonNegativeCents(order.total_cents),
      currencyCode: /^[A-Za-z]{3}$/.test(String(order.currency_code || ''))
        ? String(order.currency_code).toUpperCase()
        : null,
      queueNumber: nonNegativeCents(order.queue_number),
      promisedAt: order.promised_at || null,
      // D-2370: state only, never the code.
      pickupCodeState: fulfillmentType === 'pickup' && (order.has_pickup_code || order.pickup_code)
        ? (order.pickup_code_verified_at ? 'verified' : 'pending')
        : null,
      items,
      itemsTruncated,
    },
  };
}

module.exports = {
  ACTIVE_ORDER_STATUSES,
  MAX_RAIL_ITEMS,
  resolveBusinessOrderRail,
};
