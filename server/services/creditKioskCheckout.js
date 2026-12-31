'use strict';

const AppError = require('../utils/appError');

const ORDER_KEY_PREFIX = 'credit-kiosk:';
// Counter (pay-at-counter) kiosk orders (fix12 B): the device
// attempt UUID used to be stored raw in the guest NULL-customer
// idempotency namespace, so a guest could plant the UUID with
// their own order and block or replay the device order, tracking
// token included. The stored key wraps the attempt with the
// trusted device id under a reserved prefix only the paired-device
// path can mint, exactly like the Credit checkout key above.
const SCREEN_ORDER_KEY_PREFIX = 'screen-kiosk:';

function isManagedKiosk({ device, role, locationId }) {
  return device?.app_key === 'display' && role === 'kiosk' && !!locationId;
}

function supportsCurrency(code) {
  return code === 'USD' || (code === 'HTG' && process.env.OXSTEED_CREDIT_KIOSK_HTG === 'true');
}

function isCheckoutEnabled(scope) {
  return isManagedKiosk(scope) && scope.restaurant?.screens_v2_enabled === true
    && supportsCurrency(scope.restaurant.currency_code)
    && process.env.OXSTEED_CREDIT_CHECKOUT_KIOSK_ID === String(scope.device.id);
}

function orderKey(deviceId, attemptId) {
  if (typeof attemptId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(attemptId)) {
    throw new AppError('A valid checkout attempt ID is required', 400, 'credit_kiosk_attempt_required');
  }
  return `${ORDER_KEY_PREFIX}${deviceId}:${attemptId}`;
}

function screenOrderKey(deviceId, attemptId) {
  const normalized = typeof attemptId === 'string' ? attemptId.trim().toLowerCase() : '';
  // UUID shape like orderKey, any version: device attempts are
  // crypto.randomUUID() (v4), but offline ticket ids are accepted
  // as generic UUIDs at import and wrap through this same path.
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(normalized)) {
    throw new AppError('A valid kiosk order attempt ID is required', 400, 'screen_kiosk_attempt_required');
  }
  return `${SCREEN_ORDER_KEY_PREFIX}${deviceId}:${normalized}`;
}

function receiptForOrder(order) {
  return {
    orderId: String(order.id),
    queueNumber: order.queue_number,
    amountCents: Number(order.total_cents),
    currencyCode: order.currency_code,
    paymentStatus: order.payment_status,
  };
}

module.exports = {
  ORDER_KEY_PREFIX,
  SCREEN_ORDER_KEY_PREFIX,
  supportsCurrency,
  isManagedKiosk,
  isCheckoutEnabled,
  orderKey,
  screenOrderKey,
  receiptForOrder,
};
