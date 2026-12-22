'use strict';

/**
 * Persisted restaurant order quotes.
 *
 * A quote is the server-priced snapshot a customer approves. It is
 * stored with an expiry and a canonical request fingerprint, card
 * PaymentIntents take their amount from it (never from the client),
 * and order creation consumes it in the order transaction. A quote
 * whose payment already started stays consumable after expiry: the
 * money leg was authorized against a live quote, so rejecting the
 * order on expiry would manufacture a paid-but-no-order charge.
 */

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');

const QUOTE_TTL_MINUTES = 15;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isQuoteId(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function normalizeQuoteId(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  return isQuoteId(raw) ? raw.toLowerCase() : null;
}

function quoteExpiresAt(now = new Date()) {
  return new Date(now.getTime() + QUOTE_TTL_MINUTES * 60 * 1000);
}

function canonicalItems(items) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    menuItemId: Number(item?.menuItemId ?? item?.menu_item_id) || null,
    quantity: Math.max(1, Math.min(99, Number(item?.quantity) || 1)),
    modifierIds: (Array.isArray(item?.modifierIds || item?.modifier_ids)
      ? (item.modifierIds || item.modifier_ids) : [])
      .map((id) => Number(id) || null)
      .sort((a, b) => (a || 0) - (b || 0)),
    specialInstructions: String(
      item?.specialInstructions || item?.special_instructions || ''
    ).trim().slice(0, 500) || null,
  }));
}

/**
 * Fingerprint of the priced request only: cart, fulfillment, store,
 * tip, discount, loyalty, schedule, and delivery destination. Contact
 * details and the payment intent itself are excluded so the order
 * request (which adds them after payment) still matches its quote.
 */
function quoteRequestFingerprint({
  restaurantId, locationId, fulfillmentType, orderSource, items,
  tipCents, discountCode, loyaltyPoints, scheduledFor, deliveryAddress,
}) {
  const address = deliveryAddress && typeof deliveryAddress === 'object'
    ? {
      line1: deliveryAddress.line1 || deliveryAddress.line_1 || null,
      line2: deliveryAddress.line2 || deliveryAddress.line_2 || null,
      city: deliveryAddress.city || null,
      state: deliveryAddress.state || null,
      postalCode: deliveryAddress.postalCode || deliveryAddress.postal_code
        || deliveryAddress.zip || null,
      country: deliveryAddress.country || null,
      lat: deliveryAddress.lat == null ? null : Number(deliveryAddress.lat),
      lng: deliveryAddress.lng == null ? null : Number(deliveryAddress.lng),
    }
    : null;
  const input = {
    version: 1,
    restaurantId: Number(restaurantId),
    locationId: locationId == null ? null : Number(locationId),
    fulfillmentType: fulfillmentType || 'pickup',
    orderSource: orderSource || 'web',
    items: canonicalItems(items),
    tipCents: Math.max(0, Math.floor(Number(tipCents) || 0)),
    discountCode: discountCode ? String(discountCode).trim().toUpperCase() : null,
    loyaltyPoints: Math.max(0, Math.floor(Number(loyaltyPoints) || 0)),
    scheduledFor: scheduledFor ? new Date(scheduledFor).toISOString() : null,
    deliveryAddress: (fulfillmentType || 'pickup') === 'delivery' ? address : null,
  };
  return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

async function persistQuote(db, {
  restaurantId, locationId, customerId, paymentMode, fulfillmentType,
  orderSource, totalCents, currencyCode, requestFingerprint, snapshot,
  now = new Date(),
}) {
  const id = crypto.randomUUID();
  const expiresAt = quoteExpiresAt(now);
  try {
    await db.query(
      `INSERT INTO food_order_quotes
         (id, restaurant_id, location_id, customer_id, payment_mode,
          fulfillment_type, order_source, total_cents, currency_code,
          request_fingerprint, snapshot, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, 'active', $12)`,
      [
        id, restaurantId, locationId ?? null, customerId || null,
        paymentMode, fulfillmentType, orderSource, totalCents,
        currencyCode, requestFingerprint, JSON.stringify(snapshot || {}),
        expiresAt.toISOString(),
      ]
    );
  } catch (err) {
    // Fail closed: an unpersisted quote is exactly the ephemeral
    // total that let card charges land with no order behind them.
    throw new AppError(
      'The order quote could not be saved; try again',
      503,
      'food_quote_unavailable',
      { cause: err?.code || null }
    );
  }
  return { id, expiresAt: expiresAt.toISOString() };
}

async function loadQuote(db, quoteId, { forUpdate = false } = {}) {
  const { rows } = await db.query(
    `SELECT id, restaurant_id, location_id, customer_id, payment_mode,
            fulfillment_type, order_source, total_cents, currency_code,
            request_fingerprint, snapshot, status, payment_intent_id,
            consumed_order_id, expires_at, created_at
       FROM food_order_quotes WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [quoteId]
  );
  return rows[0] || null;
}

/**
 * Pure binding check shared by intent creation and order consumption.
 * Returns an error code string, or null when the quote may proceed.
 * `allowExpired` is for the paid leg: payment started while the quote
 * was live, so expiry alone must not strand the charge.
 */
function quoteBindingError(quote, {
  restaurantId, customerId = null, totalCents = null, currencyCode = null,
  requestFingerprint = null, now = new Date(), allowExpired = false,
} = {}) {
  if (!quote) return 'food_quote_not_found';
  if (Number(quote.restaurant_id) !== Number(restaurantId)) return 'food_quote_restaurant_mismatch';
  if (quote.customer_id && customerId
    && String(quote.customer_id) !== String(customerId)) return 'food_quote_customer_mismatch';
  if (quote.status === 'consumed') return 'food_quote_consumed';
  if (quote.status === 'expired') return 'food_quote_expired';
  const expired = new Date(quote.expires_at).getTime() <= now.getTime();
  if (expired && !allowExpired && quote.status !== 'payment_started') return 'food_quote_expired';
  if (totalCents != null && Number(quote.total_cents) !== Number(totalCents)) {
    return 'food_quote_total_mismatch';
  }
  if (currencyCode
    && String(quote.currency_code || '').toUpperCase() !== String(currencyCode).toUpperCase()) {
    return 'food_quote_currency_mismatch';
  }
  if (requestFingerprint && quote.request_fingerprint !== requestFingerprint) {
    return 'food_quote_request_mismatch';
  }
  return null;
}

function assertQuoteBinding(quote, options) {
  const code = quoteBindingError(quote, options);
  if (!code) return quote;
  const status = code === 'food_quote_not_found' ? 404 : 409;
  throw new AppError('This order quote is no longer valid; review your order again', status, code, {
    quoteId: quote?.id || null,
    expiresAt: quote?.expires_at ? new Date(quote.expires_at).toISOString() : null,
  });
}

module.exports = {
  QUOTE_TTL_MINUTES,
  isQuoteId,
  normalizeQuoteId,
  quoteExpiresAt,
  quoteRequestFingerprint,
  persistQuote,
  loadQuote,
  quoteBindingError,
  assertQuoteBinding,
};
