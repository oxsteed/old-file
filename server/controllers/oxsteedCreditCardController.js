'use strict';

const { AppError } = require('../middleware/errorHandler');
const cardService = require('../services/oxsteedCreditCardService');
const cardSecurity = require('../services/oxsteedCreditCardSecurity');
const recovery = require('../services/oxsteedCreditCardRecovery');
const pool = require('../db');
// Slice B RC-20: kiosk money moves only inside an open cashier shift.
const { requireOpenShift } = require('../services/creditKioskCashier');
const crypto = require('crypto');
const { requireDeviceCredential, assertDeviceApp } = require('./restaurantAppFlowController');
// Auth audit item 16: admin card issuance creates spendable instruments, so
// the issuance handlers require a fresh admin step-up challenge.
const { requireAdminStepup } = require('./oxsteedCreditController');

function normalizeString(value, max = 255) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function parsePositiveInt(value, fieldName = 'id') {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new AppError(`Invalid ${fieldName}`, 400, `invalid_${fieldName}`);
  return parsed;
}

function parseUuid(value, fieldName) {
  const normalized = normalizeString(value, 80);
  if (!normalized || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    throw new AppError(`Invalid ${fieldName}`, 400, `invalid_${fieldName}`);
  }
  return normalized;
}

function getIdempotencyKey(req) {
  return normalizeString(req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key, 160);
}

function getRequestContext(req) {
  return {
    actorUserId: req.user?.id || null,
    correlationId: req.correlationId || req.get('X-Request-ID') || null,
    requestIp: req.ip || null,
  };
}

// ---------------------------------------------------------------------------
// Customer-facing: /api/oxsteed-credit/cards/*
// (mounted under the existing authenticate + wallet-capability requireRole pipeline)
// ---------------------------------------------------------------------------

function securityArgs(req, cardId) {
  const authorization = req.get('Authorization');
  return {
    cardId, customerId: req.user.id, ...getRequestContext(req),
    sessionBinding: authorization ? crypto.createHash('sha256').update(authorization).digest('hex') : null,
    impersonated: Boolean(req.isImpersonated), idempotencyKey: getIdempotencyKey(req),
    stepupChallengeId: req.body?.stepupChallengeId ? parseUuid(req.body.stepupChallengeId, 'stepupChallengeId') : null,
    stepupCode: req.body?.stepupCode,
    activationCode: req.body?.activationCode || req.body?.activation_code,
    pin: req.body?.pin, currentPin: req.body?.currentPin || req.body?.current_pin,
    resetPin: req.body?.resetPin === true,
    // Credit redesign (D-800): the limits ride the step-up payload hash.
    limits: {
      dailyLimitCents: req.body?.dailyLimitCents ?? req.body?.daily_limit_cents ?? null,
      merchantTypeLimits: req.body?.merchantTypeLimits ?? req.body?.merchant_type_limits ?? null,
    },
  };
}

async function issueMyCardSecurityChallenge(req, res, next) {
  try {
    res.status(201).json(await cardSecurity.issueChallenge({
      ...securityArgs(req, parseUuid(req.params.cardId, 'cardId')),
      action: req.body?.action, password: req.body?.password, mfaCode: req.body?.mfaCode,
    }));
  } catch (error) { next(error); }
}

function recoveryHandler(operation, isAdmin = false) {
  return async (req, res, next) => {
    try {
      res.json(await operation({
        cardId: parseUuid(req.params.cardId, 'cardId'), customerId: req.user.id,
        ...getRequestContext(req), reason: req.body?.reason,
        limit: req.query.limit, offset: req.query.offset, isAdmin,
      }));
    } catch (error) { next(error); }
  };
}
const myCardHistory = recoveryHandler(recovery.listHistory);
const markMyCardFound = recoveryHandler(recovery.markFound);
const requestMyReplacement = recoveryHandler(recovery.requestReplacement);
const adminCardHistory = recoveryHandler(recovery.listHistory, true);
// Auth audit item 16: a replacement card is a newly issued spendable
// instrument, so the admin retry requires a fresh step-up challenge.
async function retryAdminReplacement(req, res, next) {
  try {
    await requireAdminStepup(req, 'credit_card_issue');
    return recoveryHandler(recovery.retryReplacement, true)(req, res, next);
  } catch (error) { next(error); }
}

async function listMyCards(req, res, next) {
  try {
    const cards = await cardService.listCustomerCards(req.user.id);
    res.json({ cards });
  } catch (error) {
    next(error);
  }
}

async function issueMyVirtualCard(req, res, next) {
  try {
    const result = await cardService.issueVirtualCard({
      customerId: req.user.id,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      nickname: req.body?.nickname,
      idempotencyKey: getIdempotencyKey(req),
      ...getRequestContext(req),
      metadata: { source: 'api' },
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function requestMyPhysicalCard(req, res, next) {
  try {
    const result = await cardService.requestPhysicalCard({
      customerId: req.user.id,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      nickname: req.body?.nickname,
      shippingAddress: req.body?.shippingAddress || req.body?.shipping_address,
      idempotencyKey: getIdempotencyKey(req),
      ...getRequestContext(req),
      metadata: { source: 'api' },
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function activateMyCard(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.activatePhysicalCard({
      ...securityArgs(req, cardId),
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function freezeMyCard(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.freezeCard({ cardId, customerId: req.user.id, reason: req.body?.reason, ...getRequestContext(req) });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function unfreezeMyCard(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.unfreezeCard({ ...securityArgs(req, cardId), reason: req.body?.reason });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function reportMyCardLost(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const status = normalizeString(req.body?.status, 10) === 'stolen' ? 'stolen' : 'lost';
    const result = await cardService.reportCardLostOrStolen({
      cardId,
      customerId: req.user.id,
      status,
      reason: req.body?.reason,
      issueReplacement: req.body?.issueReplacement !== false,
      ...getRequestContext(req),
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function setMyCardPin(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.setCardPin(securityArgs(req, cardId));
    res.json(result);
  } catch (error) {
    next(error);
  }
}

// Credit redesign (D-798/D-799/D-800): reveal, security-code reset, and
// limits — all behind the card-security step-up (password + optional TOTP
// + emailed code, issued via POST /cards/:cardId/security-challenges with
// action 'reveal' | 'security_code_reset' | 'limits_set').
async function revealMyCard(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.revealCard(securityArgs(req, cardId));
    if (result.replayed) {
      // The number is one-time per challenge and the replay store strips
      // it, so a retried reveal cannot re-show the number: start fresh.
      throw new AppError('This reveal was already used; start a new reveal to view the number again', 409, 'credit_card_reveal_replayed');
    }
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function resetMyCardSecurityCode(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.resetCardSecurityCode(securityArgs(req, cardId));
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function setMyCardLimits(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.setCardLimits(securityArgs(req, cardId));
    res.json(result);
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------------------
// Admin-facing: /api/admin/super/oxsteed-credit/cards/*
// (mounted under requireSuperAdmin in routes/admin.js)
// ---------------------------------------------------------------------------

async function adminIssueVirtualCard(req, res, next) {
  try {
    // Auth audit item 16: an issued card is a spendable instrument; require
    // a fresh step-up challenge before creating one for a customer.
    await requireAdminStepup(req, 'credit_card_issue');
    const customerId = parseUuid(req.body?.customerId || req.body?.customer_id, 'customerId');
    const result = await cardService.adminIssueVirtualCard({
      customerId,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      nickname: req.body?.nickname,
      idempotencyKey: getIdempotencyKey(req),
      reason: req.body?.reason,
      ...getRequestContext(req),
      metadata: { source: 'api', issuedByAdmin: true },
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function adminIssuePhysicalCard(req, res, next) {
  try {
    // Auth audit item 16: an issued card is a spendable instrument; require
    // a fresh step-up challenge before creating one for a customer.
    await requireAdminStepup(req, 'credit_card_issue');
    const customerId = parseUuid(req.body?.customerId || req.body?.customer_id, 'customerId');
    const result = await cardService.adminIssuePhysicalCard({
      customerId,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      nickname: req.body?.nickname,
      shippingAddress: req.body?.shippingAddress || req.body?.shipping_address,
      idempotencyKey: getIdempotencyKey(req),
      reason: req.body?.reason,
      ...getRequestContext(req),
      metadata: { source: 'api', issuedByAdmin: true },
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function listAdminCards(req, res, next) {
  try {
    const cards = await cardService.adminListCards({
      customerId: req.query.customerId,
      status: req.query.status,
      cardType: req.query.cardType,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ cards });
  } catch (error) {
    next(error);
  }
}

async function updateAdminCardFulfillment(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.markCardFulfillment({
      cardId,
      fulfillmentStatus: req.body?.fulfillmentStatus || req.body?.fulfillment_status,
      reason: req.body?.reason,
      ...getRequestContext(req),
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function revokeAdminCard(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.revokeCard({ cardId, reason: req.body?.reason, ...getRequestContext(req) });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function freezeAdminCard(req, res, next) {
  try {
    const cardId = parseUuid(req.params.cardId, 'cardId');
    const result = await cardService.adminFreezeCard({ cardId, reason: req.body?.reason, ...getRequestContext(req) });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

// ---------------------------------------------------------------------------
// Kiosk-facing: /api/restaurants/:restaurantId/credit-kiosks/:deviceId/*
// Device-authenticated the same way POS/Kitchen/Display already are, via the
// existing restaurant_app_devices pairing/token model (app_key='credit_kiosk').
// ---------------------------------------------------------------------------

async function authenticateCreditKiosk(req, res, next) {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId, 'restaurantId');
    const deviceId = parsePositiveInt(req.params.deviceId, 'deviceId');
    const device = await requireDeviceCredential(req, restaurantId, deviceId);
    assertDeviceApp(device, 'credit_kiosk');
    req.creditKioskDevice = device;
    // Audit fix: the per-device kiosk rate limiter keys on req.kioskDeviceId.
    // Set it here so the limiter actually keys by device instead of
    // silently falling back to IP-only (kiosk:<ip>).
    req.kioskDeviceId = device.id;
    req.creditKioskRestaurantId = restaurantId;
    next();
  } catch (error) {
    next(error);
  }
}

// Resolves the OxSteed Credit partner tied to this restaurant, so a kiosk
// redemption debits the same partner ledger a QR-code purchase would.
async function requireCreditPartnerForRestaurant(restaurantId) {
  const pool = require('../db');
  const { rows } = await pool.query(
    `SELECT id FROM oxsteed_credit_partners WHERE restaurant_id = $1 AND status = 'active'`,
    [restaurantId]
  );
  if (!rows[0]) {
    throw new AppError('This restaurant is not an active OxSteed Credit partner', 409, 'credit_partner_not_active');
  }
  return rows[0].id;
}

async function kioskRedeemCard(req, res, next) {
  try {
    // Kiosk money movement requires a caller-supplied idempotency key. The
    // old constant fallback (kiosk:<deviceId>:) let a second redemption
    // collide on the same key, and the cash-out fallback let one customer
    // replay another customer's transaction.
    const idempotencyKey = getIdempotencyKey(req);
    if (!idempotencyKey) {
      throw new AppError('An Idempotency-Key is required for kiosk card redemption', 400, 'credit_idempotency_key_required');
    }
    // Fix12 B: short/common device keys collide across devices and
    // customers; the journal key is scoped in the service, and a
    // minimum length keeps trivially shared keys out entirely.
    if (idempotencyKey.length < 8) {
      throw new AppError('Idempotency-Key must be at least 8 characters for kiosk card redemption', 400, 'credit_idempotency_key_too_short');
    }
    const partnerId = await requireCreditPartnerForRestaurant(req.creditKioskRestaurantId);
    // Slice B RC-20: no open shift, no redemption — the money must fall
    // inside a closeout window with a named cashier.
    await requireOpenShift(pool, req.creditKioskDevice.id);
    const result = await cardService.redeemCardAtPartner({
      credential: req.body?.credential,
      pin: req.body?.pin,
      partnerId,
      deviceId: req.creditKioskDevice.id,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      idempotencyKey,
      orderType: req.body?.orderType || req.body?.order_type,
      referenceType: 'credit_kiosk_redemption',
      referenceId: String(req.creditKioskDevice.id),
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
      description: req.body?.description,
      actorType: 'kiosk',
      metadata: { kioskDeviceId: req.creditKioskDevice.id, restaurantId: req.creditKioskRestaurantId },
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function kioskCashOut(req, res, next) {
  try {
    const idempotencyKey = getIdempotencyKey(req);
    if (!idempotencyKey) {
      throw new AppError('An Idempotency-Key is required for kiosk cash-out', 400, 'credit_idempotency_key_required');
    }
    // Audit fix: cash may only be dispensed at an active OxSteed Credit
    // partner restaurant, same as redemption. Previously partnerId was
    // passed as null with no entitlement check at all.
    const partnerId = await requireCreditPartnerForRestaurant(req.creditKioskRestaurantId);
    // Slice B RC-20: no open shift, no cash-out — same gate as redemption.
    await requireOpenShift(pool, req.creditKioskDevice.id);
    const result = await cardService.cashOutWithCard({
      credential: req.body?.credential,
      pin: req.body?.pin,
      kioskDeviceId: req.creditKioskDevice.id,
      partnerId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      idempotencyKey,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
      metadata: { restaurantId: req.creditKioskRestaurantId },
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

// G13-B3: the kiosk reports what the dispenser actually did for a
// cash-out it took. The confirming device must be the device that took
// the cash-out; another device's cash-out is 404, never 403.
async function confirmCashOutDispense(req, res, next) {
  try {
    const { confirmCashOutDispense: confirm } = require('../services/creditKioskCashOutDispense');
    const result = await confirm({
      deviceId: req.creditKioskDevice.id,
      transactionId: parseUuid(req.params.transactionId, 'transactionId'),
      status: req.body?.status,
      dispensedCents: req.body?.dispensedCents ?? req.body?.dispensed_cents,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

module.exports = {
  issueMyCardSecurityChallenge, myCardHistory, markMyCardFound, requestMyReplacement,
  adminCardHistory, retryAdminReplacement,
  listMyCards,
  issueMyVirtualCard,
  requestMyPhysicalCard,
  activateMyCard,
  freezeMyCard,
  unfreezeMyCard,
  reportMyCardLost,
  setMyCardPin,
  revealMyCard,
  resetMyCardSecurityCode,
  setMyCardLimits,
  adminIssueVirtualCard,
  adminIssuePhysicalCard,
  listAdminCards,
  updateAdminCardFulfillment,
  revokeAdminCard,
  freezeAdminCard,
  authenticateCreditKiosk,
  kioskRedeemCard,
  kioskCashOut,
  confirmCashOutDispense,
};
