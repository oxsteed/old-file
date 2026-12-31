'use strict';
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

const { userContactRead: contactRead } = require('../security/userContactRead');
const { userEmailBlindIndex } = require('../security/contactFields');
const ORDER_CUSTOMER_CONTACT = [{ alias: 'u', prefix: 'order_customer', fields: { email: 'registered_customer_email', phone: 'registered_customer_phone' }, deleted: 'null' }];
function hydrateOrderCustomer(raw) {
  if (!contactRead.encrypted) return raw;
  const { registered_customer_email, registered_customer_phone, ...row } = contactRead.hydrateJoined(raw, ORDER_CUSTOMER_CONTACT);
  row.customer_email = row.guest_email !== null && row.guest_email !== undefined && row.guest_email !== '' ? row.guest_email : registered_customer_email;
  row.customer_phone = row.guest_phone !== null && row.guest_phone !== undefined && row.guest_phone !== '' ? row.guest_phone : registered_customer_phone;
  return row;
}
const { getLocationScope } = require('../services/restaurantLocationAccessService');
const runnerTaskFactory = require('../services/runnerTaskFactory');
const { assertScopedLocation } = require('../services/restaurantStoreBoundary');
const { attributePromotionConversion } = require('../analytics/promotionAttribution');

const pool = require('../db');
const { resolveStripeTaxCode } = require('../pricing/pricingRegistry');
const promoRedemption = require('../services/promoRedemptionService');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const socketService = require('../services/socketService');
const { absoluteUrl, getPublicSiteUrl } = require('../utils/publicSiteUrl');
const escapeHtml = require('../utils/escapeHtml');
const crypto = require('crypto');
const logger = require('../utils/logger');
const notificationService = require('../services/notificationService');
const smsNotificationService = require('../services/smsNotificationService');
const { notifyRefundIssued } = require('../services/refundNotification');
const emailService = require('../services/emailService');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { maskEmail } = require('../utils/directQuote');
const { prepareConversationSend } = require('../services/conversationSendPolicy');
const { messageRecipientsSql } = require('../services/businessMemberScope');
const { ensureBusinessConversation, mirrorMessage } = require('../services/businessConversationSync');
const { createSupportCase } = require('../services/supportCaseService');
const { scheduleSupportMessageNotifications } = require('../services/supportNotificationService');
const { getClientRequestId } = require('../utils/idempotency');
const { enqueueKitchenPrinterJobs } = require('../services/restaurantKitchenPrinterService');
const { nextQueueNumber } = require('../services/restaurantQueueCounter');
const { resolveLocationRow } = require('../services/restaurantLocationService');
const { pickupInfo: getRestaurantPickupInfo } = require('../services/restaurantPersona/ownerService');
const { pendingQuestions: getPendingSubstitutionQuestions } = require('../services/restaurantPersona/teamService');
const storeMenu = require('../services/restaurantStoreMenuService');
const storefrontImages = require('../services/restaurantStorefrontImages');
const { getSignedDownloadUrl: signStorefrontImage } = require('../utils/storage');
// Merchant home v2 (D-2313): single channel-acceptance gate (legacy
// pause flags + per-channel pauses) for quote and order creation,
// which also covers kiosk/screens order paths that funnel here.
const {
  assertChannelAccepting, publicChannelState, onlineChannelPausesSql,
} = require('../services/restaurantMerchantHomeService');
const orderQuotes = require('../services/restaurantOrderQuoteService');
const { resolveDeliveryFeeCents, resolveDeliveryRadiusMeters } = require('../services/restaurantDeliveryPricing');
const { listBusinessCategories } = require('../services/businessCategories');
// Canonical business subtype values (businessCategories.js) keyed by
// lowercase, so `?subtype=food truck` resolves to the stored 'Food Truck'
// value and anything outside the catalog is rejected, not silently ignored.
const BUSINESS_SUBTYPE_BY_LOWER = new Map(
  listBusinessCategories().flatMap((category) =>
    category.subtypes.map((subtype) => [subtype.toLowerCase(), subtype])
  )
);
// F-19: chain-grade tax (per-store rules, VAT/GST inclusive mode, fee
// taxability, tax-exempt orders, rule snapshots).
const {
  resolveStoreTaxPolicyForOrder,
  computeOrderTax,
  orderTotalWithTax,
} = require('../services/restaurantOrderTaxService');
const { computeAutoPrepExtensionMinutes } = require('../services/restaurantPrepTimeService');
const {
  reserveInventoryForOrder,
  releaseInventoryForOrder,
  consumeInventoryForOrder,
  restoreInventoryForOrder,
} = require('../services/restaurantInventoryOrderService');
const permissionsService = require('../services/permissionsService');
// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// Replaces the former local requireRestaurantAccess copy: same ownership
// CASE, same 404, plus the union of columns the variants selected.
const { resolveRestaurantAccess: requireRestaurantAccess } = require('../services/scopeModel');
// Campaign analytics event emission (analytics platform, Phase 2, Item 10).
// Fire-and-forget: the emitter never rejects, so instrumentation can never
// break search, ordering, or checkout.
const {
  emitCampaignEvent,
  emitCampaignImpressions,
  resolveFeaturedCampaignIds,
  actorKeyFor,
} = require('../analytics/campaignAnalytics');

// Emit impression events for every effectively-featured restaurant in a
// discovery/search response. Best-effort: resolves request (campaign) ids
// for the featured rows, then batch-inserts one event row each — never
// awaited, never throws.
function trackFeaturedImpressions(req, rows) {
  try {
    if (!Array.isArray(rows) || rows.length === 0) return;
    if (rows[0] == null || rows[0].is_featured === undefined) return; // legacy-shape guard
    const now = Date.now();
    const featuredIds = [];
    for (const row of rows) {
      const id = Number(row && row.id);
      if (!Number.isInteger(id) || id <= 0) continue;
      if (!row.is_featured) continue;
      if (row.featured_until && new Date(row.featured_until).getTime() <= now) continue;
      featuredIds.push(id);
    }
    if (featuredIds.length === 0) return;
    const actorKey = actorKeyFor(req);
    resolveFeaturedCampaignIds(pool, featuredIds).then((campaignByRestaurant) => {
      const impressions = [];
      featuredIds.forEach((restaurantId, idx) => {
        const campaignId = campaignByRestaurant.get(restaurantId);
        if (campaignId) {
          impressions.push({
            campaignId,
            actorKey,
            metadata: { source: 'food_search', position: idx, restaurant_id: restaurantId },
          });
        }
      });
      emitCampaignImpressions(pool, impressions); // never rejects
    }).catch(() => {});
  } catch (_) {
    // analytics must never break the main flow
  }
}

// Emit a conversion event when an order is placed at an effectively-featured
// restaurant. Campaign-window attribution: the order happened while the
// placement was live (not proven click-through causality). Fire-and-forget.
function trackFeaturedConversion(req, restaurant, order) {
  try {
    if (!restaurant || !order) return;
    if (!restaurant.is_featured) return;
    if (restaurant.featured_until && new Date(restaurant.featured_until).getTime() <= Date.now()) return;
    const restaurantId = Number(restaurant.id);
    if (!Number.isInteger(restaurantId) || restaurantId <= 0) return;
    resolveFeaturedCampaignIds(pool, [restaurantId]).then((campaignByRestaurant) => {
      const campaignId = campaignByRestaurant.get(restaurantId);
      if (!campaignId) return;
      emitCampaignEvent(pool, {
        campaignId,
        eventType: 'conversion',
        actorKey: actorKeyFor(req) || (order.customer_id ? `user:${order.customer_id}` : null),
        metadata: {
          order_id: Number(order.id) || null,
          total_cents: Number(order.total_cents) || 0,
          restaurant_id: restaurantId,
        },
      }); // never rejects
    }).catch(() => {});
  } catch (_) {
    // analytics must never break the main flow
  }
}
const { maybeUnpublishBusinessIfIncomplete } = require('./businessController');
const { debitFoodWallet, refundWalletDebitForReference, formatLedgerRow } = require('../services/foodWalletService');
const { readRefundedCents, withRefundedCents, stripReservedFoodOrderMetadata } = require('../services/foodOrderRefundCounter');
const { logFoodWalletOperatorAudit } = require('../services/foodWalletAuditService');
const {
  refundCreditForReferenceInTransaction,
  formatCreditAmount,
  getCustomerCreditEligibility,
  getGuestCreditEligibility,
} = require('../services/oxsteedCreditService');
const { spendWithCreditInTransaction } = require('../services/creditSpendAdapter');
const creditKiosk = require('../services/creditKioskCheckout');
const creditCards = require('../services/oxsteedCreditCardService');
const {
  recordWalletCreditPaymentForOrder,
  executeAllocatedTenderRefund,
  loadFoodOrderPayable,
  assertSessionMintable,
} = require('../services/restaurantPosPaymentLedgerService');
const {
  evaluateOperatingHours,
  isValidIanaTimezone,
  normalizeBrandAccentHex,
  normalizeHoursInput,
} = require('../utils/foodOperatingHours');
const { isItemAvailableAt } = require('../utils/menuDayparts');
const { logBusinessAction } = require('../services/businessAuditLog');

const stripe = require('../practice/stripeClient.js').getStripeClient();

function usableFoodPaymentIntent(intent) {
  const id = typeof intent?.id === 'string' ? intent.id.trim() : '';
  const clientSecret = typeof intent?.client_secret === 'string' ? intent.client_secret.trim() : '';
  if (!id || !clientSecret) {
    throw new AppError('The card payment session is unavailable', 502, 'card_payment_intent_unavailable');
  }
  return { id, clientSecret };
}

// Slice C: cancelling a card intent only counts when Stripe
// verifies it canceled. The old quiet cancel swallowed failures
// and the caller restored the bonus reserve anyway, leaving a
// completable reduced charge in the customer's hands alongside
// the restored bonus. Callers restore only on a verified cancel;
// anything else keeps the reserve held for the stale-intent sweep,
// which now cancels and restores itself.
async function cancelFoodPaymentIntentVerified(intentId) {
  if (!intentId) return true;
  const { retirePaymentIntent } = require('../services/foodAbandonedOrderSweeper');
  const result = await retirePaymentIntent(stripe, intentId);
  if (!result.retired) {
    logger.warn('Food card intent could not be verified canceled; bonus reserve held', {
      paymentIntentId: intentId, reason: result.reason, paid: result.paid,
    });
  }
  return result.retired;
}

// F-11: a scheduled order becomes kitchen work at scheduled_for minus the
// restaurant's prep lead (prep_time_min; 30 minutes when unset). Shared by
// the merchant kitchen feed branches in listRestaurantOrders.
const SCHEDULED_ORDER_HOLD_SQL = `(fo.scheduled_for IS NULL OR fo.scheduled_for <= NOW() + (COALESCE((SELECT fr.prep_time_min FROM food_restaurants fr WHERE fr.id = fo.restaurant_id), 30) * INTERVAL '1 minute'))`;

const VALID_FULFILLMENT = new Set(['pickup', 'dine_in', 'delivery', 'kiosk']);
const VALID_ORDER_SOURCES = new Set(['mobile', 'web', 'kiosk', 'counter', 'tablet']);
const VALID_STATUS = new Set(['received', 'accepted', 'preparing', 'ready', 'completed', 'cancelled', 'refunded']);
const VALID_PAYMENT_STATUS = new Set(['unpaid', 'requires_payment', 'paid', 'failed', 'refunded']);
const PRICE_LEVEL_ALIASES = {
  cheap: 'cheap',
  budget: 'cheap',
  value: 'cheap',
  mid: 'mid',
  moderate: 'mid',
  standard: 'mid',
  expensive: 'expensive',
  premium: 'expensive',
};
const IN_STORE_SOURCES = new Set(['kiosk', 'counter', 'tablet']);
const FOOD_LOYALTY_MIN_REDEEM_POINTS = 100;
const FOOD_LOYALTY_CENTS_PER_POINT = 1;
// Card-payment intent sanity bounds (cents). The intent amount is client-
// supplied, so it is clamped here and re-verified against the server-priced
// order total at order creation.
const FOOD_CARD_INTENT_MIN_CENTS = 50;
const FOOD_CARD_INTENT_MAX_CENTS = 1000000;

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

const FOOD_PAYMENT_MODE_ALIASES = {
  pay_at_counter: 'pay_at_restaurant',
  pay_at_restaurant: 'pay_at_restaurant',
  wallet_credit: 'restaurant_credit',
  restaurant_credit: 'restaurant_credit',
  oxsteed_credit: 'oxsteed_credit',
  oxsteedCredit: 'oxsteed_credit',
  credit: 'oxsteed_credit',
  pay_now: 'pay_now',
  card: 'card',
  direct: 'direct_payment',
  direct_payment: 'direct_payment',
  off_platform: 'direct_payment',
};
const FOOD_PAYMENT_LEGACY_MODE = {
  pay_at_restaurant: 'pay_at_counter',
  restaurant_credit: 'wallet_credit',
  oxsteed_credit: 'oxsteed_credit',
  pay_now: 'pay_now',
  card: 'card',
  direct_payment: 'direct_payment',
};
// Allowed transitions: target status -> statuses it may come from.
const ORDER_TRANSITIONS = {
  accepted: ['received'],
  preparing: ['received', 'accepted'],
  ready: ['received', 'accepted', 'preparing'],
  completed: ['ready'],
  cancelled: ['received', 'accepted', 'preparing', 'ready'],
  refunded: ['completed', 'cancelled'],
};

function hasRestaurantStripeCheckout() {
  return Boolean(stripe && process.env.STRIPE_SECRET_KEY);
}

// Returns the restaurant owner's most recent active QR pay URL, or null.
// Lets restaurant direct payments ride the OxSteed QR rail (Stripe Connect
// direct charge, platform fee captured) instead of an uploaded external QR
// image. Fails soft so the restaurant page never breaks when the QR tables
// are absent or the owner has no active code.
async function getOwnerOxsteedPayUrl(businessId) {
  try {
    const { rows } = await pool.query(
      `SELECT qpc.code
         FROM qr_payment_codes qpc
         JOIN businesses b ON b.user_id = qpc.owner_user_id
        WHERE b.id = $1 AND qpc.is_active = TRUE
        ORDER BY qpc.created_at DESC
        LIMIT 1`,
      [businessId]
    );
    const code = rows[0]?.code;
    if (!code) return null;
    return absoluteUrl(`/pay/${code}`);
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
    return null;
  }
}

function getRestaurantStripeStatus(restaurant) {
  const accountId = normalizeString(
    restaurant?.stripe_account_id
      || restaurant?.business_stripe_account_id
      || restaurant?.businessStripeAccountId,
    255
  );
  const chargesEnabled = normalizeBoolean(
    restaurant?.stripe_charges_enabled
      ?? restaurant?.business_stripe_charges_enabled
      ?? restaurant?.businessStripeChargesEnabled,
    false
  );
  const payoutsEnabled = normalizeBoolean(
    restaurant?.stripe_payouts_enabled
      ?? restaurant?.business_stripe_payouts_enabled
      ?? restaurant?.businessStripePayoutsEnabled,
    false
  );
  const accountStatus = normalizeString(
    restaurant?.stripe_account_status
      || restaurant?.business_stripe_account_status
      || restaurant?.businessStripeAccountStatus
      // restaurant_connect_accounts has no status column; derive it from the
      // cached flags the same way restaurantPayoutController does
      // ('active' when charges are enabled, else 'pending').
      || (accountId ? (chargesEnabled ? 'active' : 'pending') : null),
    40
  );
  return {
    accountId,
    chargesEnabled,
    payoutsEnabled,
    accountStatus,
    connected: Boolean(accountId),
    readyForCheckout: Boolean(accountId && chargesEnabled),
  };
}

function ensureRestaurantStripeCheckoutReady(restaurant) {
  const stripeStatus = getRestaurantStripeStatus(restaurant);
  if (!stripeStatus.readyForCheckout) {
    throw new AppError(
      'This restaurant has not connected Stripe yet.',
      409,
      'restaurant_card_payments_unavailable',
      {
        stripeConnected: stripeStatus.connected,
        stripeChargesEnabled: stripeStatus.chargesEnabled,
        stripePayoutsEnabled: stripeStatus.payoutsEnabled,
        stripeAccountStatus: stripeStatus.accountStatus,
      }
    );
  }
  return stripeStatus;
}

function isMissingRelationError(err) {
  return err && (err.code === '42P01' || err.code === '42703');
}

function toTierLabel(value) {
  return String(value || 'new')
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatPosPayment(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    orderId: String(row.food_order_id),
    paymentType: row.payment_type,
    amountCents: Number(row.amount_cents || 0),
    status: row.status,
    provider: row.provider || null,
    reference: row.reference || null,
    idempotencyKey: row.idempotency_key || null,
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function buildWalletPaymentResponse({
  status,
  amountCents,
  currencyCode,
  walletResult = null,
  ledgerEntry = null,
  posPayment = null,
  replayed = false,
  refunded = false,
  reason = null,
}) {
  const entry = ledgerEntry || walletResult?.entry || null;
  const account = walletResult?.account || null;
  return {
    mode: 'wallet_credit',
    status,
    amountCents: Number(amountCents || entry?.amount_cents || 0),
    amount: Number(amountCents || entry?.amount_cents || 0) / 100,
    currencyCode: normalizeCurrency(currencyCode || entry?.currency_code || account?.currency_code),
    replayed: Boolean(replayed || walletResult?.replayed),
    refunded: Boolean(refunded),
    reason,
    wallet: {
      accountId: account?.id ? String(account.id) : (entry?.account_id ? String(entry.account_id) : null),
      balanceAfterCents: entry?.balance_after_cents === undefined || entry?.balance_after_cents === null
        ? null
        : Number(entry.balance_after_cents),
      ledgerEntry: formatLedgerRow(entry),
    },
    posPayment: formatPosPayment(posPayment),
  };
}

function buildOxsteedCreditPaymentResponse({ status, amountCents, currencyCode, transaction = null, replayed = false, reason = null }) {
  return {
    mode: 'oxsteed_credit',
    status,
    amountCents: Number(amountCents || transaction?.amountCents || 0),
    amount: formatCreditAmount(amountCents || transaction?.amountCents || 0, currencyCode),
    currencyCode: normalizeCurrency(currencyCode || transaction?.currencyCode),
    transactionId: transaction?.id ? String(transaction.id) : null,
    transaction: transaction || null,
    replayed: Boolean(replayed || transaction?.replayed),
    reason,
  };
}

function normalizeString(value, max = 255) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

// Resolve a `?subtype=` query value to the canonical subtype stored on
// businesses.business_type ('Food Truck', 'Bakery', ...). Returns
// { subtype: null, error: null } when absent; an unknown value is an error
// so a mistyped filter fails loudly instead of returning an empty list.
function resolveBusinessSubtype(value) {
  const raw = normalizeString(value, 60);
  if (!raw) return { subtype: null, error: null };
  const canonical = BUSINESS_SUBTYPE_BY_LOWER.get(raw.toLowerCase());
  if (!canonical) return { subtype: null, error: `Unsupported business subtype: ${value}` };
  return { subtype: canonical, error: null };
}

// F-01/F-10: timezones are validated on every write. An invalid IANA name
// used to be stored verbatim (web creation stored 'UTC' only because the
// form never sent one) and a bad value later crashed Intl.DateTimeFormat
// inside the hours evaluator. Empty means "not provided" and returns null
// so each caller applies its own fallback.
function normalizeIanaTimezone(value) {
  const timezone = normalizeString(value, 80);
  if (!timezone) return null;
  if (!isValidIanaTimezone(timezone)) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      timezone: 'Must be a valid IANA timezone',
    });
  }
  return timezone;
}

// F-28: Number(null) and Number('') are both 0, which silently turned a
// missing coordinate into a point in the Atlantic. Absent stays absent.
function parseOptionalCoordinate(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const LOCATION_STATUSES = new Set(['active', 'paused', 'closed']);

function normalizeLocationRate(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const rate = Number(value);
  if (!Number.isSafeInteger(rate) || rate < 0 || rate > 10000) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Enter a rate from 0 to 100 percent' });
  }
  return rate;
}

function normalizeLocationTaxJurisdiction(value) {
  if (value === undefined || value === null || value === '') return null;
  return normalizeString(value, 160);
}

// F-04: per-store kitchen fire mode. null/empty clears back to inheriting
// the restaurant-level kitchenFireMode settings key.
// F-07: per-store day-start hour for the sales report business day.
// 0-23 local hour; 0 (midnight) preserves the old boundary.
function normalizeLocationDayStartHour(value) {
  if (value === undefined || value === null || value === '') return 0;
  const hour = Number(value);
  if (!Number.isSafeInteger(hour) || hour < 0 || hour > 23) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      dayStartHour: 'Enter an hour from 0 to 23',
    });
  }
  return hour;
}

function normalizeLocationKitchenFireMode(value) {
  if (value === undefined || value === null || value === '') return null;
  const { normalizeKitchenFireMode } = require('../services/restaurantKitchenFireService');
  const mode = normalizeKitchenFireMode(value);
  if (!mode) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      kitchenFireMode: 'Kitchen fire mode must be on_send or on_pay',
    });
  }
  return mode;
}

function normalizeLocationInteger(value, field, { nullable = true, max = 1000 } = {}) {
  if (value === undefined || value === null || value === '') return nullable ? null : 0;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: `Enter a whole number from 0 to ${max}`,
    });
  }
  return parsed;
}

function normalizeMenuTaxRate(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 10000) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      taxRateBps: 'Enter a tax rate from 0 to 100 percent',
    });
  }
  return parsed;
}

// F-19: named tax categories (migration 99919). Stored lowercase, slug-safe;
// empty input clears the category (NULL).
function normalizeTaxCategory(value) {
  if (value === undefined || value === null) return null;
  const slug = String(value).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) return null;
  if (slug.length > 40) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      taxCategory: 'Tax category must be 40 characters or fewer',
    });
  }
  return slug;
}

// F-12: the fulfillment set the database itself defaults to (migration 305).
const DEFAULT_FULFILLMENT_MODES = ['pickup', 'dine_in', 'kiosk'];

function canonicalIdempotencyAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount) : String(value ?? '');
}

function buildFoodOrderIdempotencyFingerprint({ restaurantId, paymentMode, request }) {
  const fulfillmentType = normalizeString(request.fulfillmentType || request.fulfillment_type, 24) || 'pickup';
  const orderSource = normalizeString(request.orderSource || request.order_source, 24) || 'mobile';
  const rawItems = Array.isArray(request.items) ? request.items : [];
  const items = rawItems.map((item) => {
    const rawModifierIds = Array.isArray(item?.modifierIds || item?.modifier_ids)
      ? (item.modifierIds || item.modifier_ids)
      : [];
    return {
      menuItemId: parsePositiveInt(item?.menuItemId || item?.menu_item_id),
      quantity: parsePositiveInt(item?.quantity, 1),
      modifierIds: rawModifierIds
        .map((modifierId) => parsePositiveInt(modifierId))
        .sort((left, right) => (left || 0) - (right || 0)),
      specialInstructions: normalizeString(item?.specialInstructions || item?.special_instructions, 500),
    };
  });

  const deliveryAddress = fulfillmentType === 'delivery'
    ? normalizeDeliveryAddress(request.deliveryAddress || request.delivery_address)
    : null;
  const discountCode = normalizeString(request.discountCode || request.discount_code, 40);
  const loyaltyPoints = parsePositiveInt(
    request.loyaltyPointsToRedeem ?? request.loyalty_points_to_redeem,
    0
  ) || 0;
  const externalPayment = normalizeFoodExternalPaymentSubmission(
    request.externalPayment
      || request.external_payment
      || request.paymentProof
      || request.payment_proof
      || request.metadata?.externalPayment
      || request.metadata?.paymentProof
  );
  const fingerprintInput = {
    version: 2,
    ...(storeMenu.locationId(request.locationId ?? request.location_id) ? { locationId: storeMenu.locationId(request.locationId ?? request.location_id) } : {}),
    restaurantId: Number(restaurantId),
    paymentMode,
    fulfillmentType,
    orderSource,
    items,
    deliveryAddress,
    tipCents: canonicalIdempotencyAmount(request.tipCents ?? request.tip_cents ?? 0),
    discountCode: discountCode ? discountCode.toUpperCase() : null,
    loyaltyPoints,
    guestName: normalizeString(request.guestName || request.guest_name, 140),
    guestPhone: normalizeString(request.guestPhone || request.guest_phone, 40),
    guestEmail: normalizeString(request.guestEmail || request.guest_email, 255),
    tableLabel: normalizeString(request.tableLabel || request.table_label, 80),
    notes: normalizeString(request.notes, 1000),
    kitchenNotes: normalizeString(request.kitchenNotes || request.kitchen_notes, 1000),
    pickupContactName: normalizeString(request.pickupContactName || request.pickup_contact_name, 120),
    pickupContactPhone: normalizeString(request.pickupContactPhone || request.pickup_contact_phone, 40),
    scheduledFor: normalizeString(request.scheduledFor || request.scheduled_for, 64),
    stripePaymentIntentId: normalizeString(
      request.stripePaymentIntentId || request.stripe_payment_intent_id,
      255
    ),
    externalPayment,
  };
  return crypto.createHash('sha256').update(JSON.stringify(fingerprintInput)).digest('hex');
}

function assertFoodOrderIdempotencyMatch(order, fingerprint, clientOrderId) {
  const idempotency = order?.metadata?.idempotency;
  const recordedFingerprint = idempotency?.requestFingerprint
    || order?.metadata?.idempotencyRequestFingerprint;
  // Orders created before fingerprints were introduced remain replayable, as
  // do v1 fingerprints which predate the checkout fields (kitchen notes,
  // pickup contact, scheduled time, card intent) added to the fingerprint.
  if (!recordedFingerprint || Number(idempotency?.version) < 2) return;
  if (recordedFingerprint === fingerprint) return;
  throw new AppError(
    'This idempotency key was already used for a different order request',
    409,
    'food_order_idempotency_conflict',
    { clientOrderId }
  );
}

function buildFoodOrderIdempotencyLookup({ restaurantId, customerId, clientOrderId, kioskCheckout, screenKioskOrder }) {
  if (kioskCheckout || screenKioskOrder) {
    // The key already contains the trusted device ID. Scope replays across
    // customers so the same kiosk attempt cannot charge a different card,
    // and so a guest order planted with the raw attempt UUID (the guest
    // NULL-customer namespace) can never replay the device order.
    return {
      text: `SELECT * FROM food_orders
            WHERE restaurant_id = $1 AND metadata->>'clientOrderId' = $2
            LIMIT 1`,
      values: [restaurantId, clientOrderId],
    };
  }
  if (customerId) {
    return {
      text: `SELECT * FROM food_orders
            WHERE restaurant_id = $1
              AND customer_id = $2
              AND metadata->>'clientOrderId' = $3
            LIMIT 1`,
      values: [restaurantId, customerId, clientOrderId],
    };
  }
  return {
    text: `SELECT * FROM food_orders
          WHERE restaurant_id = $1
            AND customer_id IS NULL
            AND metadata->>'clientOrderId' = $2
          LIMIT 1`,
    values: [restaurantId, clientOrderId],
  };
}

// Resolve a prior order for this idempotency key, or null. A hit
// under the scoped/customer/guest key must fingerprint-match or it
// is a 409 conflict. Counter-kiosk legacy fallback (fix12 B): a
// pre-fix device order stored the raw attempt UUID in the guest
// namespace; it replays only on an exact fingerprint match, so a
// guest-planted order with that UUID and a different cart is
// ignored and the device creates its own wrapped order instead of
// being blocked or handed the planted order's tracking token.
async function findExistingFoodOrderForIdempotency(client, {
  restaurantId, customerId, clientOrderId, kioskCheckout, screenKioskOrder, fingerprint,
}) {
  const lookup = buildFoodOrderIdempotencyLookup({
    restaurantId, customerId, clientOrderId, kioskCheckout, screenKioskOrder,
  });
  const { rows } = await client.query(lookup.text, lookup.values);
  if (rows[0]) {
    assertFoodOrderIdempotencyMatch(rows[0], fingerprint, clientOrderId);
    return rows[0];
  }
  if (screenKioskOrder?.attemptId) {
    const { rows: legacyRows } = await client.query(
      `SELECT * FROM food_orders
        WHERE restaurant_id = $1
          AND customer_id IS NULL
          AND metadata->>'clientOrderId' = $2
        LIMIT 1`,
      [restaurantId, screenKioskOrder.attemptId],
    );
    const legacy = legacyRows[0];
    if (legacy) {
      const idempotency = legacy.metadata?.idempotency;
      const recordedFingerprint = idempotency?.requestFingerprint
        || legacy.metadata?.idempotencyRequestFingerprint;
      if (recordedFingerprint
        && Number(idempotency?.version) >= 2
        && recordedFingerprint === fingerprint) {
        return legacy;
      }
    }
  }
  return null;
}

function normalizeFoodPaymentMode(value) {
  const requested = normalizeString(value, 40) || 'pay_at_restaurant';
  const canonical = FOOD_PAYMENT_MODE_ALIASES[requested];
  if (!canonical) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      paymentMode: 'Must be pay_now, card, restaurant_credit, oxsteed_credit, pay_at_restaurant, or direct_payment',
    });
  }
  return {
    canonical,
    legacy: FOOD_PAYMENT_LEGACY_MODE[canonical],
  };
}

function normalizeCountry(value) {
  const raw = normalizeString(value, 2);
  return raw ? raw.toUpperCase() : 'US';
}

function normalizeCurrency(value) {
  const raw = normalizeString(value, 3);
  return raw ? raw.toUpperCase() : 'USD';
}

function normalizePriceLevel(value) {
  const raw = normalizeString(value, 16);
  return PRICE_LEVEL_ALIASES[raw] || 'mid';
}

function normalizeBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  }
  return fallback;
}

function parseNonNegativeInt(value, fallback = 0) {
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseOptionalPositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseOptionalFutureDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// F-19: calculateFoodTax was superseded by
// services/restaurantOrderTaxService (per-store rules, VAT/GST inclusive
// mode, fee taxability, tax-exempt orders, rule snapshots).
function normalizeTextArray(value, maxItems = 12) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => normalizeString(item, 60))
    .filter(Boolean)
    .slice(0, maxItems);
}

// Customer allergen preferences are advisory filters, but the server must
// enforce them at both quote and order time so a stale or modified client
// cannot submit an excluded menu item. Keep comparison case-insensitive while
// preserving the merchant's canonical allergen labels in the menu response.
function normalizeAllergenExclusions(value) {
  const source = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(',') : []);
  return [...new Set(source
    .map((item) => normalizeString(item, 60).toLowerCase())
    .filter(Boolean))].slice(0, 20);
}

function menuItemHasExcludedAllergen(menuItem, exclusions) {
  if (!exclusions.length) return false;
  const allergens = Array.isArray(menuItem?.allergens)
    ? menuItem.allergens.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean)
    : [];
  return exclusions.some((allergen) => allergens.includes(allergen));
}

// Restaurant-level dietary capabilities used by the customer dietary filter.
// Canonical values are lowercase + underscore-separated; common variants are
// folded in so older/looser clients still resolve correctly.
const DIETARY_TAG_ALIASES = {
  vegan: 'vegan',
  vegetarian: 'vegetarian',
  veg: 'vegetarian',
  gluten_free: 'gluten_free',
  'gluten-free': 'gluten_free',
  glutenfree: 'gluten_free',
  gf: 'gluten_free',
  halal: 'halal',
};
const ALLOWED_DIETARY_TAGS = new Set(['vegan', 'vegetarian', 'gluten_free', 'halal']);

function normalizeDietaryTags(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  for (const item of value) {
    const key = String(item || '').trim().toLowerCase().replace(/\s+/g, '_');
    const canonical = DIETARY_TAG_ALIASES[key] || key;
    if (ALLOWED_DIETARY_TAGS.has(canonical)) seen.add(canonical);
  }
  return Array.from(seen);
}

function parsePositiveInt(value, fallback = null) {
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function orderModifierGroupsForMenuItem(menuItem) {
  if (!Array.isArray(menuItem?.modifier_groups)) return [];
  return menuItem.modifier_groups.filter((group) => group && group.id);
}

function resolveOrderItemModifiers(menuItem, item, index) {
  const rawModifierIds = Array.isArray(item.modifierIds || item.modifier_ids)
    ? (item.modifierIds || item.modifier_ids)
    : [];
  const groups = orderModifierGroupsForMenuItem(menuItem);
  const groupsById = new Map(groups.map((group) => [Number(group.id), group]));
  const modifiersById = new Map();
  for (const group of groups) {
    for (const modifier of Array.isArray(group.options) ? group.options : []) {
      if (modifier?.id) modifiersById.set(Number(modifier.id), { ...modifier, groupId: Number(group.id) });
    }
  }

  const selectedByGroup = new Map();
  const selectedModifiers = [];
  const seenModifierIds = new Set();
  for (const rawId of rawModifierIds) {
    const modifierId = parsePositiveInt(rawId);
    if (!modifierId || seenModifierIds.has(modifierId)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [`items.${index}.modifierIds`]: 'Modifier selections must contain unique valid options',
      });
    }
    seenModifierIds.add(modifierId);
    const modifier = modifiersById.get(modifierId);
    if (!modifier || modifier.is_available === false) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [`items.${index}.modifierIds`]: 'One or more selected options are not available for this menu item',
      });
    }
    const group = groupsById.get(modifier.groupId);
    if (!group) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [`items.${index}.modifierIds`]: 'One or more selected options are not available for this menu item',
      });
    }
    const selected = selectedByGroup.get(modifier.groupId) || [];
    const maxSelect = Math.max(0, Number(group.max_select ?? group.maxSelect ?? 1));
    if (selected.length >= maxSelect) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [`items.${index}.modifierIds`]: `Choose no more than ${maxSelect} option${maxSelect === 1 ? '' : 's'} from ${group.name}`,
      });
    }
    selected.push(modifier);
    selectedByGroup.set(modifier.groupId, selected);
    selectedModifiers.push(modifier);
  }

  for (const group of groups) {
    const selectedCount = (selectedByGroup.get(Number(group.id)) || []).length;
    const configuredMin = Math.max(0, Number(group.min_select ?? group.minSelect ?? 0));
    const minSelect = group.is_required ? Math.max(1, configuredMin) : configuredMin;
    const maxSelect = Math.max(0, Number(group.max_select ?? group.maxSelect ?? 1));
    if (selectedCount < minSelect) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [`items.${index}.modifierIds`]: `Choose at least ${minSelect} option${minSelect === 1 ? '' : 's'} from ${group.name}`,
      });
    }
    if (selectedCount > maxSelect) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [`items.${index}.modifierIds`]: `Choose no more than ${maxSelect} option${maxSelect === 1 ? '' : 's'} from ${group.name}`,
      });
    }
  }

  return selectedModifiers;
}

exports.resolveOrderItemModifiers = resolveOrderItemModifiers;
exports.buildFoodOrderIdempotencyFingerprint = buildFoodOrderIdempotencyFingerprint;

function parseMoneyCents(value, field = 'priceCents') {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 5000000) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: 'Must be a non-negative amount in cents',
    });
  }
  return Math.round(n);
}

// Audit fix: tips were effectively unbounded ($50k cap). A tip above 100% of
// the subtotal (capped at $500 absolute) is rejected as likely erroneous or
// abusive. Callers must compute the subtotal before parsing the tip.
function parseTipCents(value, subtotalCents, field = 'tipCents') {
  const tipCents = parseMoneyCents(value, field);
  const maxTipCents = Math.min(Math.max(0, Math.round(subtotalCents || 0)), 50000);
  if (tipCents > maxTipCents) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: `Must not exceed ${maxTipCents} cents`,
    });
  }
  return tipCents;
}
exports.parseTipCents = parseTipCents;
exports.resolveFoodPromotionDiscount = resolveFoodPromotionDiscount;
// Agent/admin consoles refund card orders through the same idempotency-keyed
// Stripe path as the kitchen (food-order:<id>:refund), so paths dedupe.
exports.refundFoodOrderCardPayment = (client, { order, createdByUserId = null, status = 'refunded', destinationCharge = false, amountCents = null }) =>
  refundFoodOrderStripePayment(client, {
    order, restaurantId: order.restaurant_id, createdByUserId, status, destinationCharge, amountCents,
  });

function safeReturnUrl(value) {
  const raw = normalizeString(value, 1000);
  if (!raw) return null;
  // M12: the old code accepted ANY absolute URL on the unauthenticated
  // checkout complete/cancel endpoints — a phishing-ready open redirect.
  // Relative paths are anchored to the public site; absolute URLs must stay
  // on the site's own host.
  // Protocol-relative URLs ("//evil.example/...") are not same-site links.
  if (raw.startsWith('//')) return null;
  if (raw.startsWith('/')) return absoluteUrl(raw);
  if (/^https?:\/\//i.test(raw)) {
    try {
      const siteHost = new URL(getPublicSiteUrl()).host.toLowerCase();
      const targetHost = new URL(raw).host.toLowerCase();
      if (targetHost === siteHost) return raw;
    } catch {
      return null;
    }
    return null;
  }
  return null;
}

function createTrackingToken() {
  return crypto.randomBytes(18).toString('base64url');
}

function hashTrackingToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function trackingTokenEquals(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function attachRestaurantHours(row, location = null) {
  if (!row || typeof row !== 'object') return row;
  const { online_channel_pauses: onlinePauses, ...rest } = row;
  // D-3030: one accepting truth. is_open / is_accepting_online_orders_now
  // are the immediate online state assertChannelAccepting enforces at
  // quote/create (status, disabled channel, legacy pause, temporary
  // closure, per-channel pause, closed hours), evaluated at the
  // selected store when one is resolved. hours_open keeps the pure
  // wall-clock signal so a paused-but-open kitchen never reads as
  // closed hours, and scheduled ordering stays distinguishable.
  const state = publicChannelState(rest, onlinePauses, { location });
  const hours = evaluateOperatingHours(
    location?.operating_hours && Object.keys(location.operating_hours).length
      ? location.operating_hours
      : rest.operating_hours,
    location?.timezone || rest.timezone
  );
  const closureUntil = rest.temporarily_closed_until ? new Date(rest.temporarily_closed_until) : null;
  const isTemporarilyClosed = closureUntil && !Number.isNaN(closureUntil.getTime()) && closureUntil > new Date();
  return {
    ...rest,
    is_open: state.accepting,
    hours_open: state.hoursOpen,
    is_accepting_online_orders_now: state.accepting,
    accepting_online_source: state.source,
    accepting_online_paused_until: state.pausedUntil,
    hours_message: isTemporarilyClosed
      ? `Temporarily closed until ${closureUntil.toISOString()}`
      : hours.message,
    // F-24: structured form of hours_message so clients can localize it.
    hours_message_code: isTemporarilyClosed ? 'temporarily_closed' : hours.messageCode,
    hours_message_params: isTemporarilyClosed
      ? { until: closureUntil.toISOString() }
      : hours.messageParams,
    opens_at: hours.opensAt,
    closes_at: hours.closesAt,
  };
}

function decorateRestaurantListRow({ total_count: _totalCount, settings: _settings, ...row }) {
  return attachRestaurantHours({
    ...row,
    delivery_fee_cents: resolveDeliveryFeeCents({ ...row, settings: _settings }),
    delivery_radius_meters: resolveDeliveryRadiusMeters(row),
    service_area_radius_meters: resolveDeliveryRadiusMeters(row),
  });
}

const RESTAURANT_SORTS = new Set(['recommended', 'rating', 'fastest', 'distance']);

function normalizeRestaurantSort(value) {
  const sort = String(value || '').trim().toLowerCase();
  return RESTAURANT_SORTS.has(sort) ? sort : 'recommended';
}

function restaurantListResponse(rows, limit, offset) {
  const total = Number(rows[0]?.total_count);
  const safeTotal = Number.isSafeInteger(total) && total >= 0 ? total : rows.length;
  const restaurants = rows.map(decorateRestaurantListRow);
  const nextOffset = offset + restaurants.length;
  return {
    restaurants,
    limit,
    offset,
    pagination: {
      limit,
      offset,
      total: safeTotal,
      hasMore: nextOffset < safeTotal,
      nextOffset: nextOffset < safeTotal ? nextOffset : null,
    },
  };
}

function isPresentCoordinate(value) {
  return ['number', 'string'].includes(typeof value) && String(value).trim() !== '' && Number.isFinite(Number(value));
}

function normalizeDeliveryAddress(value) {
  if (!value || typeof value !== 'object') return null;
  const line1 = normalizeString(value.line1 || value.line_1 || value.street, 255);
  if (!line1) return null;
  return {
    line1,
    line2: normalizeString(value.line2 || value.line_2, 255),
    city: normalizeString(value.city, 120),
    state: normalizeString(value.state, 120),
    zip: normalizeString(value.postalCode || value.postal_code || value.zip, 40),
    country: normalizeCountry(value.country),
    instructions: normalizeString(value.instructions || value.notes, 500),
    lat: isPresentCoordinate(value.lat ?? value.latitude) ? Number(value.lat ?? value.latitude) : null,
    lng: isPresentCoordinate(value.lng ?? value.longitude) ? Number(value.lng ?? value.longitude) : null,
  };
}

// Customer time-slot selections on the restaurant ordering page. The offset
// shifts promised_at forward from the normal prep-time estimate.
const DELIVERY_SLOT_OFFSET_MINUTES = { asap: 0, '+15': 15, '+30': 30, later: 0 };

function normalizeDeliverySlot(value) {
  if (value === undefined || value === null || value === '') return { slot: null, offsetMinutes: 0 };
  const slot = normalizeString(value, 24);
  if (!Object.prototype.hasOwnProperty.call(DELIVERY_SLOT_OFFSET_MINUTES, slot)) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      deliverySlot: 'Unsupported delivery time slot',
    });
  }
  return { slot, offsetMinutes: DELIVERY_SLOT_OFFSET_MINUTES[slot] };
}

// Guards the "blank delivery address becomes the restaurant's address"
// fallback: a delivery order needs the customer's own address, never the
// restaurant's.
function assertValidDeliveryAddress(deliveryAddress, restaurant) {
  if (!deliveryAddress || !deliveryAddress.line1) {
    throw new AppError('A delivery address is required for delivery orders', 400, 'delivery_address_required', {
      deliveryAddress: 'Delivery address is required for delivery orders',
    });
  }
  const restaurantStreet = normalizeString(restaurant && restaurant.address_street, 255);
  if (
    restaurantStreet
    && normalizeString(deliveryAddress.line1, 255).toLowerCase() === restaurantStreet.toLowerCase()
  ) {
    throw new AppError('Delivery address cannot be the restaurant address', 400, 'delivery_address_is_restaurant', {
      deliveryAddress: 'Enter your own delivery address for this order',
    });
  }
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.sqrt(a));
}

async function resolveFoodPromotionDiscount(client, restaurantId, code, subtotalCents, ctx = {}) {
  const normalized = normalizeString(code, 40);
  if (!normalized) return { discountCents: 0, metadata: null, promotionId: null };
  try {
    const { rows } = await client.query(
      // Explicit columns on the checkout hot path (inside the order
      // transaction, holding a pooled client). UPPER(code) is served by
      // idx_food_restaurant_promotions_code_upper; the plain
      // UNIQUE(restaurant_id, code) cannot answer a case-insensitive
      // lookup. Semantics unchanged: same rows, same discount math.
      `SELECT id, code, title, discount_percent, discount_cents, min_subtotal_cents
         FROM food_restaurant_promotions
        WHERE restaurant_id = $1
          AND UPPER(code) = UPPER($2)
          AND is_active = TRUE
          AND (valid_from IS NULL OR valid_from <= CURRENT_DATE)
          AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
          AND (max_uses IS NULL OR use_count < max_uses)
        LIMIT 1`,
      [restaurantId, normalized]
    );
    let promo = rows[0];
    if (!promo) {
      // Platform codes (discount_codes) go through the shared promo engine:
      // expiry, surface, currency, minimum order and global/per-user limits
      // (decision 2). Food keeps its existing funding model: the discount is
      // an order discount the restaurant receives net of. An unknown code is
      // ignored as before; any other rejection is surfaced to the customer.
      if (subtotalCents <= 0) return { discountCents: 0, metadata: null, promotionId: null };
      let evaluation;
      try {
        evaluation = await promoRedemption.evaluatePromo(client, {
          code: normalized, userId: ctx.userId || null, surface: 'food', currency: ctx.currency || 'USD',
          grossCents: subtotalCents, fundableCents: subtotalCents,
        });
      } catch (promoErr) {
        if (promoErr.code === 'promo_invalid') return { discountCents: 0, metadata: null, promotionId: null };
        throw promoErr;
      }
      return {
        discountCents: evaluation.discountCents,
        promotionId: null,
        metadata: {
          code: evaluation.code,
          label: evaluation.label,
          amountCents: evaluation.discountCents,
          discountCodeId: evaluation.promo.id,
          source: 'discount_codes',
          fundedBy: evaluation.fundedBy,
        },
      };
    }
    if (subtotalCents < Number(promo.min_subtotal_cents || 0)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        discountCode: `Minimum subtotal not met for promotion ${normalized}`,
      });
    }
    let discountCents = Number(promo.discount_cents || 0);
    if (promo.discount_percent != null) {
      discountCents = Math.max(
        discountCents,
        Math.round(subtotalCents * Number(promo.discount_percent) / 100)
      );
    }
    discountCents = Math.min(subtotalCents, Math.max(0, discountCents));
    return {
      discountCents,
      promotionId: promo.id,
      metadata: {
        code: promo.code,
        label: promo.title,
        amountCents: discountCents,
        promotionId: promo.id,
      },
    };
  } catch (err) {
    if (isMissingRelationError(err)) return { discountCents: 0, metadata: null, promotionId: null };
    throw err;
  }
}

async function maybeCreateDeliveryRunnerTask(client, { order, deliveryAddress, createdBy }) {
  try {
    return await runnerTaskFactory.ensureDeliveryTaskForOrder(client, { order, deliveryAddress, createdBy });
  } catch (err) {
    if (isMissingRelationError(err)) return null;
    throw err;
  }
}
function runnerStatusForOrderStatus(status) {
  if (status === 'ready') return 'Ready';
  if (status === 'completed') return 'Completed';
  if (status === 'cancelled' || status === 'refunded') return 'Cancelled';
  return null;
}

async function syncDeliveryRunnerTaskForOrderStatus(client, { order, createdBy }) {
  if (order.fulfillment_type !== 'delivery') return null;
  try {
    const deliveryAddress = order.metadata?.deliveryAddress || order.metadata?.delivery_address || null;
    const runnerTask = ['accepted', 'preparing', 'ready'].includes(order.status)
      ? await maybeCreateDeliveryRunnerTask(client, { order, deliveryAddress, createdBy })
      : null;
    const runnerStatus = runnerStatusForOrderStatus(order.status);
    if (!runnerStatus) return runnerTask;

    const { rows: [updatedTask] } = await client.query(
      `UPDATE restaurant_runner_tasks
          SET status = CASE
                WHEN $3 = 'Ready' AND status IN ('Queued','Assigned') THEN 'Ready'
                -- Do NOT auto-complete from kitchen order status. Task completion
                -- must come from the runner handoff flow (with proof).
                WHEN $3 = 'Cancelled' AND status <> 'Completed' THEN 'Cancelled'
                ELSE status
              END,
              -- cash_collection_required was frozen at task creation. If the
              -- order has since been marked paid, the runner must no longer be
              -- asked to collect cash.
              cash_collection_required = CASE
                WHEN $4 = 'paid' THEN FALSE
                ELSE cash_collection_required
              END,
              updated_at = NOW()
        WHERE restaurant_id = $1
          AND food_order_id = $2
          AND task_type = 'Delivery'
        RETURNING *`,
      [order.restaurant_id, order.id, runnerStatus, order.payment_status]
    );
    return updatedTask || runnerTask;
  } catch (err) {
    if (isMissingRelationError(err)) return null;
    throw err;
  }
}

async function earnFoodLoyaltyOnComplete(client, order) {
  if (!order.customer_id) return null;
  // P3-9-F06: only confirmed money earns points. pay_at_restaurant /
  // pay_at_counter / direct_payment orders complete with payment_status
  // 'unpaid' (or 'requires_payment'); minting points on those lets
  // customers farm loyalty value without paying.
  if (order.payment_status !== 'paid') return null;
  // P3-9-F15: the earn base is menu value only (subtotal minus discounts).
  // Tips, tax, delivery and service fees are excluded: the restaurant
  // should not grant loyalty value on staff tips or platform fees.
  // Legacy rows without a priced subtotal fall back to the order total.
  const earnBaseCents = Math.max(0, Number(order.subtotal_cents || 0) - Number(order.discount_cents || 0));
  const fallbackBaseCents = earnBaseCents > 0 ? earnBaseCents : Math.max(0, Number(order.total_cents || 0));
  const points = Math.max(1, Math.floor(fallbackBaseCents / 100));
  try {
    const { rows: [account] } = await client.query(
      `INSERT INTO food_loyalty_accounts (restaurant_id, customer_id, points_balance, lifetime_points)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (restaurant_id, customer_id)
       DO UPDATE SET
         points_balance = food_loyalty_accounts.points_balance + $3,
         lifetime_points = food_loyalty_accounts.lifetime_points + $3,
         updated_at = NOW()
       RETURNING *`,
      [order.restaurant_id, order.customer_id, points]
    );
    await client.query(
      `INSERT INTO food_loyalty_ledger (account_id, order_id, delta_points, reason)
       VALUES ($1, $2, $3, 'order_completed')`,
      [account.id, order.id, points]
    );
    // P3-9-F07: keep the business loyalty profile live. customer_business_profile
    // previously had zero writers, so loyalty_tier was forever 'new' and tier
    // counts in the business hub were always zero.
    await upsertCustomerBusinessProfileOnOrder(client, order, Number(account.lifetime_points || 0));
    return account;
  } catch (err) {
    if (isMissingRelationError(err)) return null;
    throw err;
  }
}

// P3-9-F07 writer: upserts customer_business_profile on each completed paid
// food order and recomputes loyalty_tier from the business's own tier ladder
// (business_loyalty_tiers by lifetime points), falling back to count-based
// tiers (new/returning/regular/vip) when the business defined no tiers.
async function upsertCustomerBusinessProfileOnOrder(client, order, lifetimePoints) {
  const businessId = Number(order.business_id);
  const customerId = order.customer_id;
  if (!businessId || !customerId) return null;
  try {
    const { rows: [existing] } = await client.query(
      `SELECT loyalty_tier FROM customer_business_profile
        WHERE business_id = $1 AND customer_id = $2`,
      [businessId, customerId]
    );
    const previousTier = existing ? String(existing.loyalty_tier || 'new') : 'new';

    let tier = 'new';
    let tierDiscountPercent = 0;
    const { rows: tierRows } = await client.query(
      `SELECT tier_name, min_points, discount_percent
         FROM business_loyalty_tiers
        WHERE business_id = $1
        ORDER BY min_points DESC`,
      [businessId]
    );
    const matched = tierRows.find((row) => Number(lifetimePoints || 0) >= Number(row.min_points || 0));
    if (matched) {
      tier = String(matched.tier_name);
      tierDiscountPercent = Number(matched.discount_percent || 0);
    } else {
      const { rows: [counts] } = await client.query(
        `SELECT COUNT(*)::int AS n
           FROM food_orders
          WHERE business_id = $1
            AND customer_id = $2
            AND status NOT IN ('cancelled', 'refunded')`,
        [businessId, customerId]
      );
      const n = Number(counts?.n || 0);
      tier = n >= 10 ? 'vip' : n >= 5 ? 'regular' : n >= 2 ? 'returning' : 'new';
    }

    const { rows: [profile] } = await client.query(
      `INSERT INTO customer_business_profile
         (business_id, customer_id, lifetime_bookings, lifetime_spent_cents,
          first_booking_date, last_booking_date, loyalty_tier, updated_at)
       VALUES ($1, $2, 1, $3, CURRENT_DATE, CURRENT_DATE, $4, NOW())
       ON CONFLICT (business_id, customer_id)
       DO UPDATE SET
         lifetime_bookings = customer_business_profile.lifetime_bookings + 1,
         lifetime_spent_cents = customer_business_profile.lifetime_spent_cents + $3,
         first_booking_date = COALESCE(customer_business_profile.first_booking_date, CURRENT_DATE),
         last_booking_date = CURRENT_DATE,
         loyalty_tier = $4,
         updated_at = NOW()
       RETURNING loyalty_tier`,
      [businessId, customerId, Math.max(0, Math.round(Number(order.total_cents || 0))), tier]
    );

    // P3-9-F09 writer: a tier upgrade mints a real loyalty offer so the
    // customer_offers surface (previously zero writers) carries live data.
    // created_by_id is NULL for system-generated offers (migration 810).
    if (profile && tier !== previousTier && tierDiscountPercent > 0) {
      await client.query(
        `INSERT INTO customer_offers
           (business_id, customer_id, offer_type, discount_percent,
            max_uses, times_used, valid_from, valid_until, is_active, created_by_id)
         VALUES ($1, $2, 'loyalty_discount', $3, 1, 0, CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days', TRUE, NULL)`,
        [businessId, customerId, Math.min(100, Math.max(1, Math.round(tierDiscountPercent)))]
      );
      logger.info('Issued loyalty tier-upgrade offer', {
        businessId,
        customerId,
        previousTier,
        tier,
      });
    }
    return profile || null;
  } catch (err) {
    if (isMissingRelationError(err)) return null;
    throw err;
  }
}

// M13: points earned on completion must be clawed back when the order is
// cancelled/refunded, or customers can farm loyalty points on refunded
// orders. Idempotent on the ledger: only claws back an 'order_completed'
// award that has no matching 'order_refunded' row, and never drives the
// balance below zero.
async function clawBackFoodLoyaltyOnRefund(client, order) {
  if (!order.customer_id) return null;
  try {
    const { rows: [account] } = await client.query(
      `SELECT id FROM food_loyalty_accounts
        WHERE restaurant_id = $1 AND customer_id = $2
        FOR UPDATE`,
      [order.restaurant_id, order.customer_id]
    );
    if (!account) return null;
    const { rows: [earned] } = await client.query(
      `SELECT id, delta_points
         FROM food_loyalty_ledger
        WHERE account_id = $1 AND order_id = $2 AND reason = 'order_completed'
        ORDER BY id DESC
        LIMIT 1`,
      [account.id, order.id]
    );
    let clawedBack = 0;
    if (earned) {
      const { rows: [alreadyClawedBack] } = await client.query(
        `SELECT id FROM food_loyalty_ledger
          WHERE account_id = $1 AND order_id = $2 AND reason = 'order_refunded'
          LIMIT 1`,
        [account.id, order.id]
      );
      if (!alreadyClawedBack) {
        const points = Math.max(0, Number(earned.delta_points || 0));
        if (points > 0) {
          await client.query(
            `UPDATE food_loyalty_accounts
                SET points_balance = GREATEST(0, points_balance - $1),
                    updated_at = NOW()
              WHERE id = $2`,
            [points, account.id]
          );
          await client.query(
            `INSERT INTO food_loyalty_ledger (account_id, order_id, delta_points, reason)
             VALUES ($1, $2, $3, 'order_refunded')`,
            [account.id, order.id, -points]
          );
          logger.info('Clawed back food loyalty points for refunded order', {
            orderId: order.id,
            accountId: account.id,
            points,
          });
          clawedBack = points;
        }
      }
    }
    // P3-9-F02: redeemed points were never restored on cancel/refund. A
    // customer who redeemed points and then had the order cancelled lost the
    // points and the order. Restore exactly what the order's 'order_redeem'
    // rows deducted. Idempotent: a matching 'order_redeem_restored' row
    // means a previous attempt already restored them. Runs even when the
    // order never completed (no 'order_completed' row to claw back).
    let restored = 0;
    const { rows: [redeemed] } = await client.query(
      `SELECT COALESCE(SUM(-delta_points), 0)::int AS redeemed_points
         FROM food_loyalty_ledger
        WHERE account_id = $1 AND order_id = $2 AND reason = 'order_redeem' AND delta_points < 0`,
      [account.id, order.id]
    );
    const redeemedPoints = Math.max(0, Number(redeemed?.redeemed_points || 0));
    if (redeemedPoints > 0) {
      const { rows: [alreadyRestored] } = await client.query(
        `SELECT id FROM food_loyalty_ledger
          WHERE account_id = $1 AND order_id = $2 AND reason = 'order_redeem_restored'
          LIMIT 1`,
        [account.id, order.id]
      );
      if (!alreadyRestored) {
        await client.query(
          `UPDATE food_loyalty_accounts
              SET points_balance = points_balance + $1,
                  updated_at = NOW()
            WHERE id = $2`,
          [redeemedPoints, account.id]
        );
        await client.query(
          `INSERT INTO food_loyalty_ledger (account_id, order_id, delta_points, reason)
           VALUES ($1, $2, $3, 'order_redeem_restored')`,
          [account.id, order.id, redeemedPoints]
        );
        logger.info('Restored redeemed food loyalty points for refunded order', {
          orderId: order.id,
          accountId: account.id,
          points: redeemedPoints,
        });
        restored = redeemedPoints;
      }
    }
    if (clawedBack === 0 && restored === 0) return null;
    return { accountId: account.id, points: clawedBack, restoredPoints: restored };
  } catch (err) {
    if (isMissingRelationError(err)) return null;
    throw err;
  }
}

async function resolveFoodLoyaltyRedemption(client, restaurantId, customerId, subtotalCents, existingDiscountCents, requestedPoints) {
  const empty = { pointsRedeemed: 0, discountCents: 0, accountId: null, metadata: null };
  if (!customerId || requestedPoints < FOOD_LOYALTY_MIN_REDEEM_POINTS) return empty;

  const maxDiscountableCents = Math.max(0, subtotalCents - existingDiscountCents);
  if (maxDiscountableCents === 0) return empty;

  try {
    const { rows: [account] } = await client.query(
      `SELECT id, points_balance
         FROM food_loyalty_accounts
        WHERE restaurant_id = $1 AND customer_id = $2
        FOR UPDATE`,
      [restaurantId, customerId]
    );
    if (!account) return empty;

    const balance = Number(account.points_balance || 0);
    const maxPointsBySubtotal = Math.floor(maxDiscountableCents / FOOD_LOYALTY_CENTS_PER_POINT);
    const pointsRedeemed = Math.min(requestedPoints, balance, maxPointsBySubtotal);
    if (pointsRedeemed < FOOD_LOYALTY_MIN_REDEEM_POINTS) return empty;

    const discountCents = pointsRedeemed * FOOD_LOYALTY_CENTS_PER_POINT;
    return {
      pointsRedeemed,
      discountCents,
      accountId: account.id,
      metadata: {
        pointsRedeemed,
        discountCents,
        label: `Loyalty (${pointsRedeemed} pts)`,
      },
    };
  } catch (err) {
    if (isMissingRelationError(err)) return empty;
    throw err;
  }
}

async function deductFoodLoyaltyOnOrder(client, { accountId, orderId, pointsRedeemed }) {
  if (!accountId || pointsRedeemed <= 0) return;
  await client.query(
    `UPDATE food_loyalty_accounts
        SET points_balance = points_balance - $1,
            updated_at = NOW()
      WHERE id = $2`,
    [pointsRedeemed, accountId]
  );
  await client.query(
    `INSERT INTO food_loyalty_ledger (account_id, order_id, delta_points, reason)
     VALUES ($1, $2, $3, 'order_redeem')`,
    [accountId, orderId, -pointsRedeemed]
  );
}

function publicQueueGuestLabel(order, { showGuestNames = false } = {}) {
  const tableLabel = normalizeString(order.table_label, 80);
  if (tableLabel) {
    return /^table/i.test(tableLabel) ? tableLabel : `Table ${tableLabel}`;
  }
  const guestName = showGuestNames ? normalizeString(order.guest_name, 140) : null;
  if (guestName) {
    const first = guestName.split(/\s+/)[0];
    return first ? first.slice(0, 24) : 'Guest';
  }
  return 'Guest';
}

function publicTrackedOrder(order) {
  if (!order) return null;
  return {
    id: order.id,
    restaurant_id: order.restaurant_id,
    status: order.status,
    payment_status: order.payment_status,
    order_source: order.order_source,
    fulfillment_type: order.fulfillment_type,
    subtotal_cents: order.subtotal_cents,
    tax_cents: order.tax_cents,
    service_fee_cents: order.service_fee_cents,
    delivery_fee_cents: order.delivery_fee_cents,
    tip_cents: order.tip_cents,
    discount_cents: order.discount_cents,
    total_cents: order.total_cents,
    currency_code: order.currency_code,
    table_label: order.table_label,
    queue_number: order.queue_number,
    promised_at: order.promised_at,
    created_at: order.created_at,
    updated_at: order.updated_at,
    accepted_at: order.accepted_at,
    ready_at: order.ready_at,
    completed_at: order.completed_at,
    cancelled_at: order.cancelled_at,
    restaurant_name: order.restaurant_name,
    restaurant_logo_url: order.restaurant_logo_url || null,
    prep_time_min: order.prep_time_min,
    has_review: order.has_review,
    pickup_code: order.fulfillment_type === 'pickup' ? (order.pickup_code || null) : null,
    pickup_info: order.pickup_info || null,
    pending_substitution_questions: Array.isArray(order.pending_substitution_questions)
      ? order.pending_substitution_questions.map((q) => ({
        id: q.id,
        item_name: q.item_name,
        proposed_substitute: q.proposed_substitute,
        created_at: q.created_at,
      }))
      : [],
    runner_location: order.runner_location
      ? {
        latitude: Number(order.runner_location.latitude),
        longitude: Number(order.runner_location.longitude),
        capturedAt: order.runner_location.capturedAt,
      }
      : null,
    items: Array.isArray(order.items)
      ? order.items.map((item) => ({
        id: item.id,
        itemName: item.itemName,
        quantity: item.quantity,
        lineTotalCents: item.lineTotalCents,
      }))
      : [],
  };
}

const PUBLIC_RESTAURANT_SETTING_KEYS = [
  'deliveryFeeCents',
  'delivery_fee_cents',
  'minimumOrderCents',
  'minimum_order_cents',
  'externalPaymentEnabled',
  'external_payment_enabled',
  'requireExternalPaymentProof',
  'require_external_payment_proof',
  'externalPaymentLabel',
  'external_payment_label',
  'externalPaymentHandle',
  'external_payment_handle',
  'externalPaymentInstructions',
  'external_payment_instructions',
  'externalPaymentReferenceHint',
  'external_payment_reference_hint',
  'externalPaymentQrUrl',
  'external_payment_qr_url',
  'priceRange',
  'price_range',
  'requireGuestNameForPickup',
  'require_guest_name_for_pickup',
  'requireContactForUpdates',
  'require_contact_for_updates',
];

function publicRestaurantPayload(restaurant) {
  if (!restaurant) return null;
  const sourceSettings = restaurant.settings && typeof restaurant.settings === 'object'
    ? restaurant.settings
    : {};
  const settings = Object.fromEntries(
    PUBLIC_RESTAURANT_SETTING_KEYS
      .filter((key) => sourceSettings[key] !== undefined && sourceSettings[key] !== null)
      .map((key) => [key, sourceSettings[key]])
  );
  if (Object.prototype.hasOwnProperty.call(sourceSettings, 'externalPaymentQrUrl')
    || Object.prototype.hasOwnProperty.call(sourceSettings, 'external_payment_qr_url')) {
    settings.externalPaymentQrUrl = storefrontImages.publicUrl(storefrontImages.qrValue(sourceSettings), restaurant, 'qr');
    delete settings.external_payment_qr_url;
  }
  // G8 S1: advertised fee/radius are the resolved canonical values that
  // quote and order create actually charge/enforce.
  const resolvedDeliveryFeeCents = resolveDeliveryFeeCents(restaurant);
  const resolvedDeliveryRadiusMeters = resolveDeliveryRadiusMeters(restaurant);
  settings.deliveryFeeCents = resolvedDeliveryFeeCents;
  delete settings.delivery_fee_cents;
  return {
    id: restaurant.id,
    business_id: restaurant.business_id,
    display_name: restaurant.display_name,
    slug: restaurant.slug,
    description: restaurant.description,
    cuisine_tags: restaurant.cuisine_tags,
    cover_photo_url: restaurant.cover_photo_url,
    logo_url: restaurant.logo_url,
    address_city: restaurant.address_city,
    address_state: restaurant.address_state,
    address_country: restaurant.address_country,
    latitude: restaurant.latitude,
    longitude: restaurant.longitude,
    currency_code: restaurant.currency_code,
    fulfillment_modes: restaurant.fulfillment_modes,
    accepts_online_orders: restaurant.accepts_online_orders,
    accepts_in_store_orders: restaurant.accepts_in_store_orders,
    kitchen_display_enabled: restaurant.kitchen_display_enabled,
    prep_time_min: restaurant.prep_time_min,
    estimated_delivery_minutes: restaurant.estimated_delivery_minutes,
    price_level: restaurant.price_level,
    is_accepting_orders_now: restaurant.is_accepting_orders_now,
    temporarily_closed_until: restaurant.temporarily_closed_until,
    minimum_order_cents: restaurant.minimum_order_cents,
    delivery_fee_cents: resolvedDeliveryFeeCents,
    delivery_radius_meters: resolvedDeliveryRadiusMeters,
    service_area_radius_meters: resolvedDeliveryRadiusMeters,
    order_count: restaurant.order_count,
    last_ordered_at: restaurant.last_ordered_at,
    last_reviewed_at: restaurant.last_reviewed_at,
    brand_accent_hex: restaurant.brand_accent_hex,
    operating_hours: restaurant.operating_hours,
    timezone: restaurant.timezone,
    status: restaurant.status,
    is_open: restaurant.is_open,
    hours_open: restaurant.hours_open,
    is_accepting_online_orders_now: restaurant.is_accepting_online_orders_now,
    accepting_online_source: restaurant.accepting_online_source,
    accepting_online_paused_until: restaurant.accepting_online_paused_until,
    hours_message: restaurant.hours_message,
    hours_message_code: restaurant.hours_message_code,
    hours_message_params: restaurant.hours_message_params,
    opens_at: restaurant.opens_at,
    closes_at: restaurant.closes_at,
    is_verified: restaurant.is_verified,
    dietary_tags: restaurant.dietary_tags,
    avg_rating: restaurant.avg_rating,
    review_count: restaurant.review_count,
    stripe_charges_enabled: normalizeBoolean(
      restaurant.stripe_charges_enabled
        ?? restaurant.business_stripe_charges_enabled,
      false
    ),
    settings,
  };
}

function checkoutCompletionHtml({ title, detail, actionLabel, actionHref }) {
  // Dec 2 audit batch (B8): the title/detail come from the restaurant's
  // display_name and the queue text, so they are escaped before
  // interpolation — a restaurant name containing markup used to be
  // injected raw into this email/page. escapeHtml covers text nodes and
  // the quoted href attribute (& < > " ').
  const safeTitle = escapeHtml(String(title || 'Payment update'));
  const safeDetail = escapeHtml(String(detail || ''));
  const safeActionLabel = actionLabel ? escapeHtml(String(actionLabel)) : null;
  const safeActionHref = actionHref ? escapeHtml(String(actionHref)) : null;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${safeTitle}</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #111827; color: #f9fafb; margin: 0; padding: 32px 20px; }
      main { max-width: 560px; margin: 0 auto; background: #1f2937; border-radius: 18px; padding: 28px; box-shadow: 0 20px 60px rgba(0,0,0,0.35); }
      h1 { margin: 0 0 12px; font-size: 30px; }
      p { margin: 0 0 18px; line-height: 1.5; color: #d1d5db; }
      a { display: inline-block; background: #f97316; color: white; text-decoration: none; padding: 12px 18px; border-radius: 10px; font-weight: 700; }
      small { display: block; margin-top: 18px; color: #9ca3af; }
    </style>
  </head>
  <body>
    <main>
      <h1>${safeTitle}</h1>
      <p>${safeDetail}</p>
      ${safeActionLabel && safeActionHref ? `<a href="${safeActionHref}">${safeActionLabel}</a>` : ''}
      <small>You can return to OxSteed at any time.</small>
    </main>
  </body>
</html>`;
}

async function syncFoodOrderPaymentStatus(order) {
  if (!order || !order.id || !order.stripe_payment_intent_id || !hasRestaurantStripeCheckout()) {
    return order;
  }
  if (!['requires_payment', 'paid', 'failed'].includes(order.payment_status)) {
    return order;
  }

  try {
    const connectedAccountId = normalizeString(
      order.metadata?.stripeCheckout?.connectedAccountId
        || order.metadata?.stripe_checkout?.connectedAccountId,
      255
    );
    const paymentIntent = await stripe.paymentIntents.retrieve(
      order.stripe_payment_intent_id,
      connectedAccountId ? { stripeAccount: connectedAccountId } : undefined
    );
    const mappedStatus = paymentIntent.status === 'succeeded'
      ? 'paid'
      : ['processing', 'requires_capture'].includes(paymentIntent.status)
        ? 'requires_payment'
        : ['canceled'].includes(paymentIntent.status)
          ? 'failed'
          : order.payment_status;

    if (mappedStatus === order.payment_status) {
      return order;
    }

    const { rows: [updated] } = await pool.query(
      `UPDATE food_orders
          SET payment_status = $1,
              updated_at = NOW()
        WHERE id = $2
          -- Fix8 F1: never flip to failed beside counter money. The
          -- failed state owes a full bonus restore that the sweep
          -- withholds beside POS activity, and counter collection
          -- refuses beside the pending restore, so flipping here
          -- would deadlock settlement. The POS leg owns the order.
          AND ($1 <> 'failed'
            OR (COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                           WHERE pos.food_order_id = food_orders.id
                             AND pos.payment_type <> 'refund' AND pos.status = 'pending'), 0) = 0
                AND COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                               WHERE pos.food_order_id = food_orders.id
                                 AND pos.payment_type <> 'refund'
                                 AND pos.status IN ('recorded','captured')), 0)
                    <= COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                                  WHERE pos.food_order_id = food_orders.id
                                    AND pos.payment_type = 'refund'
                                    AND pos.status IN ('recorded','captured','refunded')), 0)))
        RETURNING *`,
      [mappedStatus, order.id]
    );
    if (updated) {
      emitRestaurantOrder(updated.business_id, 'food:order:updated', { order: updated });
      return updated;
    }
    return order;
  } catch (_) {
    return order;
  }
}

async function createFoodCheckoutSession({
  order,
  orderItems,
  customerEmail,
  returnUrl,
  connectedAccountId,
}) {
  if (!hasRestaurantStripeCheckout()) {
    throw new AppError('Stripe payments are not configured', 503, 'stripe_not_configured');
  }
  const stripeAccountId = normalizeString(connectedAccountId, 255);
  // A cancelled/failed order already restored its bonus tender;
  // minting or replaying a payable session for it would charge
  // total-minus-bonus while the customer holds the bonus again.
  if (order.status === 'cancelled'
    || (order.payment_status && !['requires_payment', 'unpaid'].includes(order.payment_status))) {
    throw new AppError('This order can no longer be paid; place a new order', 409, 'order_not_payable');
  }
  // Fix7 H2/H4: minting, resuming, or replaying a session beside
  // counter money would double-collect, and the session charges the
  // cash due after NET unrestored bonus, never the gross stamp.
  const payable = await loadFoodOrderPayable(pool, order);
  assertSessionMintable(order, payable);

  const checkoutUrl = (value) => {
    const normalized = normalizeString(value, 2048);
    return normalized && /^https:\/\//i.test(normalized) ? normalized : null;
  };

  // H12: never create a second Checkout Session for an order that already has
  // one. The session id is stamped on the order at creation; retries and the
  // resume endpoint replay the existing session instead of charging twice.
  const existingSessionId = normalizeString(order.metadata?.checkoutSessionId, 255);
  if (existingSessionId) {
    let existingCheckoutUrl = checkoutUrl(
      order.metadata?.stripeCheckout?.checkoutUrl
        || order.metadata?.stripe_checkout?.checkoutUrl
        || order.metadata?.checkoutUrl
    );
    // Verify the stamped session is still open and unpaid before
    // replaying its URL: an expired/completed session must never
    // be handed back as a payable checkout (its bonus reserve
    // may already have been restored on expiry).
    {
      let existingSession = null;
      try {
        existingSession = await stripe.checkout.sessions.retrieve(
          existingSessionId,
          stripeAccountId ? { stripeAccount: stripeAccountId } : undefined
        );
      } catch (err) {
        logger.warn('Existing food checkout session could not be verified', {
          orderId: order.id,
          checkoutSessionId: existingSessionId,
          error: err?.message || 'unknown_error',
        });
        throw new AppError('Payment checkout is temporarily unavailable', 503, 'checkout_unavailable');
      }
      if (existingSession?.status !== 'open'
        || existingSession?.payment_status === 'paid') {
        throw new AppError('This checkout session is no longer payable; place a new order', 409, 'checkout_session_not_payable');
      }
      if (!existingCheckoutUrl) existingCheckoutUrl = checkoutUrl(existingSession?.url);
    }
    if (!existingCheckoutUrl) {
      try {
        const existingSession = await stripe.checkout.sessions.retrieve(
          existingSessionId,
          stripeAccountId ? { stripeAccount: stripeAccountId } : undefined
        );
        existingCheckoutUrl = checkoutUrl(existingSession?.url);
      } catch (err) {
        logger.warn('Existing food checkout session could not be recovered', {
          orderId: order.id,
          checkoutSessionId: existingSessionId,
          error: err?.message || 'unknown_error',
        });
      }
    }
    if (!existingCheckoutUrl) {
      throw new AppError('Payment checkout is temporarily unavailable', 503, 'checkout_unavailable');
    }
    return {
      order,
      payment: {
        mode: 'hosted_checkout',
        status: 'requires_payment',
        checkoutUrl: existingCheckoutUrl,
        checkoutSessionId: existingSessionId,
        replayed: true,
      },
      replayed: true,
    };
  }

  const lineItems = [{
    quantity: 1,
    price_data: {
      currency: String(order.currency_code || 'USD').toLowerCase(),
      // Bonus tender: hosted checkout charges only the cash
      // remainder; the bonus portion tops up by transfer once paid.
      unit_amount: payable.cashDueCents,
      product_data: {
        // Registry tax code: prepared food must never fall back to the
        // account General - Services preset.
        tax_code: resolveStripeTaxCode('food'),
        name: `Restaurant order #${order.queue_number}`,
        description: orderItems
          .map((item) => `${item.quantity}x ${item.menuItem.name}`)
          .slice(0, 6)
          .join(', ')
          || 'OxSteed food order',
      },
    },
  }];

  const successUrlBase = absoluteUrl(`/api/food/orders/${order.id}/checkout/complete`);
  const successUrl = `${successUrlBase}?session_id={CHECKOUT_SESSION_ID}${returnUrl ? `&return_url=${encodeURIComponent(returnUrl)}` : ''}`;
  const cancelUrlBase = absoluteUrl(`/api/food/orders/${order.id}/checkout/cancelled`);
  const trackingToken = normalizeString(
    order.metadata?.trackingToken || order.metadata?.tracking_token,
    255
  );
  const cancelUrl = `${cancelUrlBase}?tracking_token=${encodeURIComponent(trackingToken || '')}${returnUrl ? `&return_url=${encodeURIComponent(returnUrl)}` : ''}`;

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    success_url: successUrl,
    cancel_url: cancelUrl,
    customer_email: customerEmail || undefined,
    client_reference_id: String(order.id),
    line_items: lineItems,
    metadata: {
      food_order_id: String(order.id),
      restaurant_id: String(order.restaurant_id),
      business_id: String(order.business_id),
      return_url: returnUrl || '',
      connected_account_id: stripeAccountId || '',
    },
    payment_intent_data: {
      metadata: {
        food_order_id: String(order.id),
        restaurant_id: String(order.restaurant_id),
        business_id: String(order.business_id),
        connected_account_id: stripeAccountId || '',
      },
    },
  }, {
    // H12: deterministic per-order key. A retried order creation that replays
    // the same order id resolves to the same Stripe session instead of
    // authorizing a second charge.
    ...(stripeAccountId ? { stripeAccount: stripeAccountId } : {}),
    idempotencyKey: `food-order-checkout:${order.id}`,
  });

  const sessionCheckoutUrl = checkoutUrl(session?.url);
  const sessionId = normalizeString(session?.id, 255);
  if (!sessionId || !sessionCheckoutUrl) {
    throw new AppError('Payment checkout is temporarily unavailable', 503, 'checkout_unavailable');
  }
  if ((session?.status && session.status !== 'open')
      || session?.payment_status === 'paid') {
    throw new AppError('This checkout session is no longer payable; place a new order', 409, 'checkout_session_not_payable');
  }

  const { rows: [updatedOrder] } = await pool.query(
    `UPDATE food_orders
        SET payment_status = 'requires_payment',
            stripe_payment_intent_id = COALESCE($1, stripe_payment_intent_id),
            metadata = jsonb_set(
              jsonb_set(
                jsonb_set(COALESCE(metadata, '{}'::jsonb), '{checkoutSessionId}', to_jsonb($2::text), true),
                '{paymentMode}',
                to_jsonb('pay_now'::text),
                true
              ),
              '{stripeCheckout}',
              to_jsonb(
                json_build_object(
                  'connectedAccountId', $4::text,
                  'sessionId', $2::text,
                  'checkoutUrl', $5::text,
                  'expiresAt', $6::text
                )
              ),
              true
            ),
            updated_at = NOW()
      WHERE id = $3
        AND status <> 'cancelled'
        AND payment_status IN ('unpaid', 'requires_payment')
        AND COALESCE(metadata->>'checkoutSessionId', '') IN ('', $2)
        AND COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                       WHERE pos.food_order_id = food_orders.id
                         AND pos.payment_type <> 'refund' AND pos.status = 'pending'), 0) = 0
        AND COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                       WHERE pos.food_order_id = food_orders.id
                         AND pos.payment_type <> 'refund'
                         AND pos.status IN ('recorded','captured')), 0)
            <= COALESCE((SELECT SUM(amount_cents) FROM restaurant_pos_payments pos
                          WHERE pos.food_order_id = food_orders.id
                            AND pos.payment_type = 'refund'
                            AND pos.status IN ('recorded','captured','refunded')), 0)
      RETURNING *`,
    [
      typeof session.payment_intent === 'string' ? session.payment_intent : null,
      sessionId,
      order.id,
      stripeAccountId || null,
      sessionCheckoutUrl,
      session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
    ]
  );

  if (!updatedOrder) {
    // Fix round 6 HIGH: cancel/abandon/expiry won the race while
    // Stripe minted. The bonus may already be restored; expire
    // the just-minted discounted session and never hand back
    // its URL. A retry replays the same session by idempotency
    // key and expires again until Stripe verifies.
    try {
      await stripe.checkout.sessions.expire(
        sessionId,
        stripeAccountId ? { stripeAccount: stripeAccountId } : undefined);
    } catch (err) {
      logger.error('[food] minted session for non-payable order could not be expired', {
        orderId: order.id, checkoutSessionId: sessionId, error: err?.message || 'unknown_error',
      });
    }
    throw new AppError('This order can no longer be paid; place a new order', 409, 'order_not_payable');
  }
  return {
    order: updatedOrder,
    payment: {
      mode: 'hosted_checkout',
      status: 'requires_payment',
      checkoutUrl: sessionCheckoutUrl,
      checkoutSessionId: sessionId,
      expiresAt: session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
    },
  };
}

// C5: Refund the Stripe charge behind a paid pay_now food order when the order
// is cancelled or refunded. The refund is idempotency-keyed per order and the
// POS refund row dedupes on (restaurant_id, idempotency_key), so retries and
// the charge.refunded webhook cannot double-refund. Runs inside the caller's
// transaction so a failed refund rolls back the status transition.
async function refundFoodOrderStripePayment(client, { order, restaurantId, createdByUserId = null, status = 'refunded', destinationCharge = false, amountCents = null }) {
  if (!hasRestaurantStripeCheckout()) {
    throw new AppError('Stripe payments are not configured', 503, 'stripe_not_configured');
  }
  const connectedAccountId = normalizeString(
    order.metadata?.stripeCheckout?.connectedAccountId
      || order.metadata?.stripe_checkout?.connectedAccountId,
    255
  );
  // Bonus tender: the charge carried only the cash remainder, so a
  // full refund is the cash total, never the gross order total.
  const cashTotalCents = Math.max(0, Number(order.total_cents || 0)
    - Math.max(0, Number(order.bonus_paid_minor) || 0));
  const partialAmount = Number.isSafeInteger(amountCents) && amountCents > 0
    && amountCents !== cashTotalCents ? amountCents : null;
  let refund;
  try {
    // Destination charges (card mode) live on the platform account: reverse
    // the transfer and the application fee so the restaurant's share comes
    // back with the customer's money.
    // Shared counter (finding 3): a partial-amount refund refunds only
    // the remainder, with its own idempotency key so a full-total replay
    // can never be returned for a partial amount (or vice versa).
    const refundParams = { payment_intent: order.stripe_payment_intent_id };
    if (partialAmount != null) refundParams.amount = partialAmount;
    if (destinationCharge && !connectedAccountId) {
      refundParams.reverse_transfer = true;
      refundParams.refund_application_fee = true;
    }
    refund = await stripe.refunds.create(
      refundParams,
      {
        stripeAccount: (destinationCharge ? null : connectedAccountId) || undefined,
        idempotencyKey: partialAmount != null ? `food-order:${order.id}:refund:${partialAmount}` : `food-order:${order.id}:refund`,
      }
    );
  } catch (refundErr) {
    logger.error('Stripe refund failed for food order', {
      orderId: order.id,
      paymentIntentId: order.stripe_payment_intent_id,
      error: refundErr.message,
    });
    throw new AppError('The card refund could not be processed', 502, 'stripe_refund_failed', { orderId: order.id });
  }
  // A provider call can resolve without throwing while still returning an
  // incomplete or mismatched object (for example after an adapter/API
  // regression). Never mark the order refunded or write a POS ledger row
  // unless the external movement has a durable identity and the amount that
  // Stripe reports is the amount this order requested.
  const refundId = typeof refund?.id === 'string' ? refund.id.trim() : '';
  const expectedAmountCents = partialAmount != null
    ? partialAmount
    : cashTotalCents;
  const providerAmountCents = Number(refund?.amount);
  const providerPaymentIntentId = typeof refund?.payment_intent === 'string'
    ? refund.payment_intent
    : refund?.payment_intent?.id || null;
  if (!refundId || !Number.isSafeInteger(providerAmountCents) || providerAmountCents !== expectedAmountCents
      || (providerPaymentIntentId && providerPaymentIntentId !== order.stripe_payment_intent_id)) {
    logger.error('Stripe refund response could not be verified for food order', {
      orderId: order.id,
      paymentIntentId: order.stripe_payment_intent_id,
      refundId: refundId || null,
      providerAmountCents: Number.isFinite(providerAmountCents) ? providerAmountCents : null,
      expectedAmountCents,
      providerPaymentIntentId,
    });
    throw new AppError('The card refund response could not be verified', 502, 'stripe_refund_invalid', { orderId: order.id });
  }
  const chargeId = typeof refund.charge === 'string' ? refund.charge : refund.charge?.id || null;
  const { rows: posRows } = await client.query(
    `INSERT INTO restaurant_pos_payments
       (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
        provider, provider_payment_intent_id, provider_charge_id, idempotency_key,
        reference, note, metadata, location_id)
     VALUES ($1, $2, NULL, 'refund', $3, 'refunded', 'stripe_checkout', $4, $5, $6, $5, $7, $8::jsonb, $9)
     ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
     RETURNING *`,
    [
      restaurantId,
      order.id,
      Number(refund.amount || 0),
      order.stripe_payment_intent_id,
      chargeId,
      `food-order-refund:${order.id}`,
      'Card refund for cancelled order',
      JSON.stringify({ stripeRefundId: refundId, orderStatus: status, createdByUserId }),
      order.location_id ?? null,
    ]
  );
  return { refund, chargeId, posPayment: posRows[0] || null };
}

exports.getPaymentConfig = async (req, res, next) => {
  try {
    res.json({
      payments: {
        onlineCheckoutAvailable: hasRestaurantStripeCheckout(),
        mode: hasRestaurantStripeCheckout() ? 'hosted_checkout' : 'in_store_only',
      },
    });
  } catch (err) {
    next(err);
  }
};

async function getRestaurantPermissions(restaurant) {
  if (restaurant.effective_role === 'owner') return new Set(['*']);
  const { permissions } = await permissionsService.getEffectivePermissions({
    businessId: restaurant.business_id,
    userId: restaurant.access_user_id,
    role: restaurant.effective_role,
    membershipId: restaurant.effective_membership_id,
  });
  return permissions;
}

async function assertRestaurantPermission(restaurant, requested, message = 'You do not have permission to manage this restaurant') {
  if (restaurant.effective_role === 'owner') return;
  const permissions = await getRestaurantPermissions(restaurant);
  if (!permissionsService.hasAny(permissions, requested)) {
    throw new AppError(message, 403, 'forbidden', { requiredPermissions: requested });
  }
}

// WP-062: the brand menu (categories, items, modifiers) is shared by every
// store, so changing it needs all-store scope. Store-scoped staff change their
// own store through the per-store menu (/locations/:locationId/menu-items).
async function assertBrandMenuManage(restaurant, userId) {
  await assertRestaurantPermission(restaurant, ['menu.manage', 'restaurant.manage']);
  if (restaurant.effective_role === 'owner') return;
  const scope = await getLocationScope(restaurant, userId);
  if (scope.mode === 'assigned') {
    throw new AppError('All-store access is required to change the shared menu', 403, 'location_scope_forbidden');
  }
}

async function hasRestaurantPermission(restaurant, requested) {
  if (restaurant.effective_role === 'owner') return true;
  const permissions = await getRestaurantPermissions(restaurant);
  return permissionsService.hasAny(permissions, requested);
}

async function assertRestaurantManage(restaurant) {
  if (restaurant.effective_role === 'owner') return;
  await assertRestaurantPermission(restaurant, ['restaurant.manage', 'settings.manage']);
}

// F-20: append-only audit trail for money-relevant restaurant writes (menu
// pricing, tax/fees, promotions, settings). logBusinessAction never throws;
// pass a transaction client where the write itself is transactional so the
// audit row lands atomically with the change.
async function auditFoodChange(req, restaurant, entry) {
  if (!restaurant || !restaurant.business_id) return;
  await logBusinessAction(req, {
    business_id: restaurant.business_id,
    actor_role: entry.actor_role || restaurant.effective_role || null,
    ...entry,
  });
}

function menuItemAuditSnapshot(item) {
  if (!item) return null;
  return {
    name: item.name,
    price_cents: item.price_cents,
    currency_code: item.currency_code,
    category_id: item.category_id,
    is_available: item.is_available,
    manual_available: item.manual_available,
    publication_status: item.publication_status,
    availability_schedule: item.availability_schedule || {},
    tax_rate_bps: item.tax_rate_bps,
    tax_exempt: item.tax_exempt === true,
    tax_category: item.tax_category || null,
  };
}

function menuCategoryAuditSnapshot(category) {
  if (!category) return null;
  return {
    name: category.name,
    description: category.description,
    sort_order: category.sort_order,
    is_active: category.is_active,
  };
}

function promotionAuditSnapshot(promotion) {
  if (!promotion) return null;
  return {
    code: promotion.code,
    title: promotion.title,
    discount_percent: promotion.discount_percent,
    discount_cents: promotion.discount_cents,
    min_subtotal_cents: promotion.min_subtotal_cents,
    valid_from: promotion.valid_from,
    valid_until: promotion.valid_until,
    max_uses: promotion.max_uses,
    is_active: promotion.is_active,
  };
}

function emitRestaurantOrder(businessId, event, payload) {
  try {
    // F-12: orders room (order/kitchen/POS permission); the socket layer
    // reduces the payload to identifiers, clients refetch over REST.
    if (businessId) socketService.broadcastToBusinessOrders(businessId, event, payload);
  } catch (_) {
    // Socket delivery is best-effort; API writes are authoritative.
  }
}

// Ping the public restaurant-display screens (TV / kiosk / customer) that an
// order changed, so they refetch instantly instead of waiting for the poll.
// PII-free: only the queue number + status (already public on the board).
function emitRestaurantDisplay(restaurantId, order) {
  try {
    if (!restaurantId) return;
    socketService.broadcastToRestaurantDisplay(restaurantId, 'food:display:changed', {
      restaurantId: String(restaurantId),
      queueNumber: order && order.queue_number != null ? order.queue_number : null,
      status: order ? order.status : null,
    });
  } catch (_) {
    // best-effort; the 5s poll is the fallback.
  }
}

// Notify the customer that their order is ready for pickup.
//
// Picks the right channel for who placed the order:
//   • signed-in customer  → in-app + real-time socket + mobile push + email
//     (all handled by notificationService.sendNotification by userId)
//   • guest with a phone  → SMS
//   • guest with email    → email
//
// Best-effort and fully self-contained: every channel skips gracefully when
// unconfigured and all errors are swallowed, so a missing Twilio/SMTP setup
// (or a slow provider) can never block or fail the merchant's status tap.
async function notifyFoodOrderReady(order, restaurant) {
  try {
    if (!order) return;
    const queue = order.queue_number != null ? `#${order.queue_number}` : '';
    const place = (restaurant && restaurant.display_name) ? restaurant.display_name : 'the restaurant';
    const title = 'Order ready for pickup';
    const body = `Your order ${queue} at ${place} is ready for pickup.`.replace(/\s+/g, ' ').trim();
    const boardUrl = absoluteUrl(`/restaurants/queue/${order.restaurant_id}`);
    // Personal track URL (guest can see their own order without login).
    const trackUrl = order.tracking_token
      ? absoluteUrl(`/food/track/${order.tracking_token}`)
      : boardUrl;
    const data = {
      orderId: String(order.id),
      restaurantId: String(order.restaurant_id),
      queueNumber: order.queue_number != null ? String(order.queue_number) : null,
      status: 'ready',
    };

    // 1) Signed-in customer — one call covers in-app, socket, push and email.
    if (order.customer_id) {
      await notificationService.sendNotification({
        userId: order.customer_id,
        type: 'food_order_ready',
        title,
        body,
        data,
        action_url: trackUrl,
        idempotencyKey: `food-order-ready:${order.id}`,
      });
      logger.info('notifyFoodOrderReady sent', {
        orderId: order.id,
        restaurantId: order.restaurant_id,
        channel: 'notification_service',
        customerId: order.customer_id,
      });
      return;
    }

    // 2) Guest with a phone number — SMS. A guest who supplied their number at
    // checkout is transactional consent for order notifications; STOP
    // opt-outs and the per-phone rate limit are enforced inside sendDirectSMS.
    if (order.guest_phone) {
      const smsResult = await smsNotificationService.sendDirectSMS(
        order.guest_phone,
        `${body} ${trackUrl}`.trim(),
        { notificationType: 'food_order_ready_guest' }
      );
      logger.info('notifyFoodOrderReady sent', {
        orderId: order.id,
        restaurantId: order.restaurant_id,
        channel: 'sms',
        delivered: Boolean(smsResult),
      });
      return;
    }

    // 3) Guest with only an email.
    if (order.guest_email) {
      // Review P3-844: emailService.send throws on provider failure but
      // returns null when no provider is configured. A null result must fail
      // loud into the non-blocking catch below, never log as "sent".
      // D-2722: guest food mail uses the branded layout; the dark
      // checkoutCompletionHtml document remains only as the web
      // completion page, never as email.
      const guestRendered = renderOxSteedEmail({
        title,
        intro: body,
        cta: { label: 'Track your order', url: trackUrl },
      });
      const emailResult = await emailService.send({
        to: order.guest_email,
        subject: `${title} ${queue}`.trim(),
        html: guestRendered.html,
        text: guestRendered.text,
      });
      if (!emailResult) {
        throw new Error('Email provider not configured - guest order notification not sent');
      }
      // Review P3-852: mask the guest address in logs (PII).
      logger.info('notifyFoodOrderReady sent', {
        orderId: order.id,
        restaurantId: order.restaurant_id,
        channel: 'email',
        guestEmail: maskEmail(order.guest_email),
      });
      return;
    }

    logger.info('notifyFoodOrderReady skipped (no reachable guest channel)', {
      orderId: order.id,
      restaurantId: order.restaurant_id,
    });
  } catch (err) {
    logger.warn('notifyFoodOrderReady failed (non-blocking)', { error: err && err.message, orderId: order && order.id });
  }
}

// Transactional ladder: order accepted / preparing milestones. Fire-and-forget
// like notifyFoodOrderReady; the notification service handles localization,
// quiet hours, per-user prefs, and idempotency via the delivery key.
async function notifyFoodOrderMilestone(order, restaurant, status) {
  try {
    if (!order || !order.customer_id) return;
    if (status !== 'accepted' && status !== 'preparing') return;
    const queue = order.queue_number != null ? `#${order.queue_number}` : '';
    const place = (restaurant && restaurant.display_name) ? restaurant.display_name : 'the restaurant';
    const boardUrl = absoluteUrl(`/restaurants/queue/${order.restaurant_id}`);
    await notificationService.sendNotification({
      userId: order.customer_id,
      type: status === 'accepted' ? 'food_order_accepted' : 'food_order_preparing',
      title: status === 'accepted' ? 'Order confirmed' : 'Your food is being prepared',
      body: status === 'accepted'
        ? `Your order ${queue} at ${place} was confirmed.`.replace(/\s+/g, ' ').trim()
        : `The kitchen at ${place} started working on your order ${queue}.`.replace(/\s+/g, ' ').trim(),
      data: {
        orderId: String(order.id),
        restaurantId: String(order.restaurant_id),
        queueNumber: order.queue_number != null ? String(order.queue_number) : null,
        status,
      },
      action_url: boardUrl,
      idempotencyKey: `food-order:${order.id}:${status}`,
    });
  } catch (err) {
    logger.warn('notifyFoodOrderMilestone failed (non-blocking)', { error: err && err.message, orderId: order && order.id, status });
  }
}

function countryCodeFromAddressCountry(rawCountry) {
  if (!rawCountry) return null;
  const normalized = String(rawCountry).trim();
  if (normalized.length === 2) return normalized.toUpperCase();

  const lower = normalized.toLowerCase();
  if (lower === 'usa') return 'US';
  if (['u.s.', 'united states', 'united states of america'].includes(lower)) return 'US';
  if (['uk', 'u.k.', 'united kingdom', 'great britain', 'england'].includes(lower)) return 'GB';
  if (['uae', 'united arab emirates'].includes(lower)) return 'AE';
  return null;
}

function countryNameFromCode(code, raw) {
  const fallback = (raw || 'USA').trim();
  switch (code?.toUpperCase()) {
  case 'US': return 'USA';
  case 'CA': return 'Canada';
  case 'FR': return 'France';
  case 'HT': return 'Haiti';
  case 'GB': return 'UK';
  case 'AE': return 'UAE';
  case 'NG': return 'Nigeria';
  case 'BR': return 'Brazil';
  case 'DO': return 'Dominican Republic';
  default: return fallback;
  }
}

function countryFlagFromCode(code, raw) {
  switch ((code || '').toUpperCase()) {
  case 'US': return '🇺🇸';
  case 'CA': return '🇨🇦';
  case 'FR': return '🇫🇷';
  case 'HT': return '🇭🇹';
  case 'GB': return '🇬🇧';
  case 'AE': return '🇦🇪';
  case 'NG': return '🇳🇬';
  case 'BR': return '🇧🇷';
  case 'DO': return '🇩🇴';
  default: return '🏳️';
  }
}

function distanceUnitFromCountry(code) {
  switch ((code || '').toUpperCase()) {
  case 'US':
  case 'GB':
    return 'miles';
  default:
    return 'kilometers';
  }
}

function normalizeMarketCurrency(rawCurrency) {
  return normalizeCurrency(rawCurrency);
}

exports.listMarkets = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT NULLIF(trim(fr.address_country), '') AS address_country,
              NULLIF(trim(fr.address_city), '') AS address_city,
              COALESCE(MIN(NULLIF(trim(fr.currency_code), '')), 'USD') AS currency_code,
              COUNT(*)::int AS restaurant_count
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
        WHERE fr.status = 'active'
          AND fr.discovery_status = 'visible'
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') = 'active'
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE
          AND NULLIF(trim(fr.address_city), '') IS NOT NULL
          AND NULLIF(trim(fr.address_country), '') IS NOT NULL
        GROUP BY fr.address_country, fr.address_city
        ORDER BY restaurant_count DESC, address_city ASC`,
    );

    const markets = rows.map((row) => {
      const countryCode = countryCodeFromAddressCountry(row.address_country) || 'US';
      return {
        city: row.address_city,
        country: countryNameFromCode(countryCode, row.address_country),
        countryCode,
        currencyCode: normalizeMarketCurrency(row.currency_code),
        distanceUnit: distanceUnitFromCountry(countryCode),
        flag: countryFlagFromCode(countryCode, row.address_country),
        restaurantCount: Number(row.restaurant_count || 0),
      };
    });

    res.json({ markets });
  } catch (err) {
    next(err);
  }
};

exports.listRestaurants = async (req, res, next) => {
  try {
    const limit = Math.min(parsePositiveInt(req.query.limit, 30), 100);
    const offset = Math.max(parsePositiveInt(req.query.offset, 0) || 0, 0);
    const sort = normalizeRestaurantSort(req.query.sort);
    const params = [];
    const filters = [
      `fr.status = 'active'`,
      `fr.discovery_status = 'visible'`,
      // H5: admin-hidden restaurants stay out of public discovery.
      `COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE`,
    ];

    const q = normalizeString(req.query.q || req.query.search, 120);
    if (q) {
      params.push(`%${q}%`);
      filters.push(`(fr.display_name ILIKE $${params.length} OR fr.description ILIKE $${params.length} OR EXISTS (
        SELECT 1 FROM unnest(fr.cuisine_tags) tag WHERE tag ILIKE $${params.length}
      ))`);
    }

    const cuisine = normalizeString(req.query.cuisine, 60);
    if (cuisine) {
      params.push(cuisine);
      filters.push(`$${params.length} = ANY(fr.cuisine_tags)`);
    }

    // Subtype filter (D-1779): the subtype lives on the owning business
    // (businesses.business_type), not on the restaurant row.
    const { subtype, error: subtypeError } = resolveBusinessSubtype(req.query.subtype);
    if (subtypeError) return next(new AppError(subtypeError, 400, 'validation_failed'));
    if (subtype) {
      params.push(subtype);
      filters.push(`b.business_type = $${params.length}`);
    }

    const country = req.query.country ? normalizeCountry(req.query.country) : null;
    if (country) {
      params.push(country);
      filters.push(`fr.address_country = $${params.length}`);
    }

    // D-3030 open-now: SQL prefilters the cheap indefinite signals;
    // wall-clock hours and per-channel pauses are evaluated in JS from
    // the same publicChannelState checkout enforces, scanning ahead in
    // batches below so a closed-hours or channel-paused restaurant can
    // never occupy an open-now slot.
    const openNow = String(req.query.open_now || req.query.openNow || '').toLowerCase() === 'true';
    if (openNow) {
      filters.push(`fr.accepts_online_orders = TRUE`);
      filters.push(`fr.is_accepting_orders_now = TRUE`);
      filters.push(`(fr.temporarily_closed_until IS NULL OR fr.temporarily_closed_until <= NOW())`);
    }
    const fulfillment = normalizeString(req.query.fulfillment, 24);
    if (['delivery', 'pickup', 'dine_in'].includes(fulfillment)) {
      params.push(fulfillment);
      filters.push(`$${params.length} = ANY(fr.fulfillment_modes)`);
    }

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const hasGeo = Number.isFinite(lat) && Number.isFinite(lng);
    // Effective-featured is stateless: expiry is evaluated in the query, so no
    // sweeper job is needed. NULL featured_until = open-ended feature.
    const effectiveFeaturedSql = `(fr.is_featured AND (fr.featured_until IS NULL OR fr.featured_until > NOW()))`;
    let distanceSelect = 'NULL::double precision AS distance_km';
    let orderBy = `${effectiveFeaturedSql} DESC, fr.featured_rank ASC, fr.avg_rating DESC, fr.rating_count DESC, fr.order_count DESC, fr.display_name ASC`;
    if (sort === 'rating') {
      orderBy = `fr.avg_rating DESC, fr.rating_count DESC, ${effectiveFeaturedSql} DESC, fr.display_name ASC`;
    } else if (sort === 'fastest') {
      orderBy = `COALESCE(fr.estimated_delivery_minutes, fr.prep_time_min, 999999) ASC, ${effectiveFeaturedSql} DESC, fr.display_name ASC`;
    }
    if (hasGeo) {
      params.push(lat);
      const latIndex = params.length;
      params.push(lng);
      const lngIndex = params.length;
      distanceSelect = `(6371 * acos(LEAST(1, GREATEST(-1,
        cos(radians($${latIndex})) * cos(radians(fr.latitude)) *
        cos(radians(fr.longitude) - radians($${lngIndex})) +
        sin(radians($${latIndex})) * sin(radians(fr.latitude))
      )))) AS distance_km`;
      filters.push('fr.latitude IS NOT NULL AND fr.longitude IS NOT NULL');
      orderBy = sort === 'distance'
        ? `distance_km ASC, ${effectiveFeaturedSql} DESC, fr.display_name ASC`
        : orderBy;
    }

    // featured_only=true returns just the effectively-featured set, ordered
    // by admin rank then rating. Visibility/hold guards still apply.
    const featuredOnly = String(req.query.featured_only || '').toLowerCase() === 'true';
    if (featuredOnly) {
      filters.push(effectiveFeaturedSql);
      orderBy = 'fr.featured_rank ASC, fr.avg_rating DESC';
    }

    const listSql = (batchLimit, batchOffset) => ({
      text: `SELECT fr.id, fr.business_id, fr.display_name, fr.slug, fr.description,
              fr.cuisine_tags, fr.cover_photo_url, fr.logo_url,
              fr.address_city, fr.address_state, fr.address_country,
              fr.latitude, fr.longitude, fr.currency_code, fr.fulfillment_modes,
              fr.accepts_online_orders, fr.accepts_in_store_orders,
              fr.kitchen_display_enabled, fr.prep_time_min,
              COALESCE(fr.estimated_delivery_minutes, fr.prep_time_min, 30)::int AS estimated_delivery_minutes,
              fr.price_level,
              fr.is_featured, fr.featured_rank, fr.featured_until, fr.discovery_status,
              fr.status, fr.is_accepting_orders_now, fr.temporarily_closed_until,
              ${onlineChannelPausesSql('fr')},
              fr.minimum_order_cents, fr.delivery_fee_cents, fr.settings,
              fr.delivery_radius_meters, fr.service_area_radius_meters, fr.order_count,
              fr.last_ordered_at, fr.last_reviewed_at,
              fr.brand_accent_hex, fr.operating_hours, fr.timezone, fr.is_verified,
              fr.dietary_tags,
              COALESCE(fr.avg_rating, 0)::float AS avg_rating,
              COALESCE(fr.rating_count, 0)::int AS review_count,
              COALESCE(fr.rating_count, 0)::int AS total_reviews,
              COUNT(*) OVER()::int AS total_count,
              ${distanceSelect}
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
        WHERE ${filters.join(' AND ')}
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') = 'active'
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE
        ORDER BY ${orderBy}
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      values: [...params, batchLimit, batchOffset],
    });
    const fetchBatch = async (batchLimit, batchOffset) => {
      const { text, values } = listSql(batchLimit, batchOffset);
      const { rows } = await pool.query(text, values);
      return rows;
    };

    if (!openNow) {
      const rows = await fetchBatch(limit, offset);
      // Campaign analytics (Item 10): featured placements rendered = impressions.
      // Fire-and-forget; cannot break the response.
      trackFeaturedImpressions(req, rows);
      return res.json(restaurantListResponse(rows, limit, offset));
    }

    // Open-now scan: collect accepting restaurants until the requested
    // page plus one lookahead is filled, the candidate set is
    // exhausted, or the scan cap is hit. The cap bounds per-request
    // hours evaluation; hitting it reports hasMore with a lower-bound
    // total instead of inventing an exact count.
    const OPEN_NOW_SCAN_CAP = 500;
    const OPEN_NOW_BATCH = 100;
    const collected = [];
    let scanned = 0;
    let exhausted = false;
    while (collected.length <= offset + limit && scanned < OPEN_NOW_SCAN_CAP) {
      const batchSize = Math.min(OPEN_NOW_BATCH, OPEN_NOW_SCAN_CAP - scanned);
      // eslint-disable-next-line no-await-in-loop
      const batch = await fetchBatch(batchSize, scanned);
      if (!batch.length) { exhausted = true; break; }
      scanned += batch.length;
      for (const row of batch) {
        const decorated = decorateRestaurantListRow(row);
        if (decorated.is_accepting_online_orders_now) collected.push(decorated);
      }
      if (batch.length < batchSize) { exhausted = true; break; }
    }
    const page = collected.slice(offset, offset + limit);
    // An empty page at the scan cap must not report hasMore with a
    // nextOffset equal to offset, or load-more loops forever.
    const hasMore = page.length > 0
      && (collected.length > offset + limit || !exhausted);
    trackFeaturedImpressions(req, page);
    return res.json({
      restaurants: page,
      limit,
      offset,
      pagination: {
        limit,
        offset,
        total: exhausted ? collected.length : Math.max(collected.length, offset + page.length + (hasMore ? 1 : 0)),
        totalIsLowerBound: !exhausted,
        hasMore,
        nextOffset: hasMore ? offset + page.length : null,
      },
    });
  } catch (err) {
    if (!isMissingRelationError(err)) return next(err);
    try {
      const limit = Math.min(parsePositiveInt(req.query.limit, 30), 100);
      const offset = Math.max(parsePositiveInt(req.query.offset, 0) || 0, 0);
      const sort = normalizeRestaurantSort(req.query.sort);
      const params = [];
      const filters = [`fr.status = 'active'`];
      const q = normalizeString(req.query.q || req.query.search, 120);
      if (q) {
        params.push(`%${q}%`);
        filters.push(`(fr.display_name ILIKE $${params.length} OR fr.description ILIKE $${params.length} OR EXISTS (
          SELECT 1 FROM unnest(fr.cuisine_tags) tag WHERE tag ILIKE $${params.length}
        ))`);
      }
      const cuisine = normalizeString(req.query.cuisine, 60);
      if (cuisine) {
        params.push(cuisine);
        filters.push(`$${params.length} = ANY(fr.cuisine_tags)`);
      }
      // Same subtype filter as the main branch (D-1779); the value was
      // already validated above, so only the canonical value can reach here.
      const { subtype: legacySubtype } = resolveBusinessSubtype(req.query.subtype);
      if (legacySubtype) {
        params.push(legacySubtype);
        filters.push(`b.business_type = $${params.length}`);
      }
      const country = req.query.country ? normalizeCountry(req.query.country) : null;
      if (country) {
        params.push(country);
        filters.push(`fr.address_country = $${params.length}`);
      }
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      const hasGeo = Number.isFinite(lat) && Number.isFinite(lng);
      let distanceSelect = 'NULL::double precision AS distance_km';
      let orderBy = sort === 'fastest'
        ? 'COALESCE(fr.prep_time_min, 999999) ASC, fr.display_name ASC'
        : 'fr.display_name ASC';
      if (hasGeo) {
        params.push(lat);
        const latIndex = params.length;
        params.push(lng);
        distanceSelect = `(6371 * acos(LEAST(1, GREATEST(-1,
          cos(radians($${latIndex})) * cos(radians(fr.latitude)) *
          cos(radians(fr.longitude) - radians($${params.length})) +
          sin(radians($${latIndex})) * sin(radians(fr.latitude))
        )))) AS distance_km`;
        filters.push('fr.latitude IS NOT NULL AND fr.longitude IS NOT NULL');
        orderBy = sort === 'distance'
          ? 'distance_km ASC, fr.display_name ASC'
          : orderBy;
      }
      const { rows } = await pool.query(
        `SELECT fr.id, fr.business_id, fr.display_name, fr.slug, fr.description,
                fr.cuisine_tags, fr.cover_photo_url, fr.logo_url,
                fr.address_city, fr.address_state, fr.address_country,
                fr.latitude, fr.longitude, fr.currency_code, fr.fulfillment_modes,
                fr.accepts_online_orders, fr.accepts_in_store_orders,
                fr.kitchen_display_enabled, fr.prep_time_min,
                fr.dietary_tags,
                fr.prep_time_min AS estimated_delivery_minutes,
                'mid'::text AS price_level,
                0::float AS avg_rating, 0::int AS review_count,
                0::int AS total_reviews,
                COUNT(*) OVER()::int AS total_count,
                ${distanceSelect}
           FROM food_restaurants fr
           JOIN businesses b ON b.id = fr.business_id
           JOIN users owner ON owner.id = b.user_id
          WHERE ${filters.join(' AND ')}
            AND b.is_active = TRUE
            AND b.is_listed = TRUE
            AND COALESCE(b.setup_status, 'active') = 'active'
            AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
            AND b.deleted_at IS NULL
            AND owner.deleted_at IS NULL
            AND owner.is_active = TRUE
            AND owner.email_verified = TRUE
            AND owner.onboarding_completed = TRUE
          ORDER BY ${orderBy}
          LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`,
        params
      );
      return res.json(restaurantListResponse(rows, limit, offset));
    } catch (retryErr) {
      return next(retryErr);
    }
  }
};

async function loadRestaurantMenu(restaurantId, { managed = false, locationId = null, restaurant = { id: restaurantId } } = {}) {
  const { rows: categories } = await pool.query(
    `SELECT id, name, description, sort_order, is_active
       FROM food_menu_categories
      WHERE restaurant_id = $1 ${managed ? '' : 'AND is_active = TRUE'}
      ORDER BY sort_order, name`,
    [restaurantId]
  );
  const { rows: items } = await pool.query(
    `SELECT fmi.id, category_id, name, description, image_url, price_cents,
            currency_code, is_available, manual_available, inventory_available,
            inventory_availability_state, sort_order, tags, allergens,
            tax_rate_bps, tax_exempt, tax_category,
            publication_status, archived_at, availability_schedule,
            ${storeMenu.overrideSql('fmi', '$2')}
       FROM food_menu_items fmi
      WHERE restaurant_id = $1
        ${managed ? '' : "AND publication_status = 'published' AND archived_at IS NULL"}
      ORDER BY sort_order, name`,
    [restaurantId, locationId]
  );
  const { rows: modifiers } = await pool.query(
    `SELECT mg.id AS group_id, mg.menu_item_id, mg.name AS group_name,
            mg.min_select, mg.max_select, mg.is_required, mg.sort_order AS group_sort_order,
            fm.id AS modifier_id, fm.name AS modifier_name, fm.price_delta_cents,
            fm.is_available, fm.sort_order AS modifier_sort_order
       FROM food_modifier_groups mg
       LEFT JOIN food_modifiers fm ON fm.modifier_group_id = mg.id
      WHERE mg.restaurant_id = $1
      ORDER BY mg.sort_order, fm.sort_order`,
    [restaurantId]
  );

  const visibleItemIds = new Set(items.map((item) => Number(item.id)));
  const modifierGroupsByItem = new Map();
  for (const row of modifiers) {
    if (!visibleItemIds.has(Number(row.menu_item_id))) continue;
    if (!modifierGroupsByItem.has(row.menu_item_id)) modifierGroupsByItem.set(row.menu_item_id, new Map());
    const groups = modifierGroupsByItem.get(row.menu_item_id);
    if (!groups.has(row.group_id)) {
      groups.set(row.group_id, {
        id: row.group_id,
        name: row.group_name,
        minSelect: row.min_select,
        maxSelect: row.max_select,
        isRequired: row.is_required,
        sortOrder: row.group_sort_order,
        options: [],
      });
    }
    if (row.modifier_id) {
      groups.get(row.group_id).options.push({
        id: row.modifier_id,
        name: row.modifier_name,
        priceDeltaCents: row.price_delta_cents,
        isAvailable: row.is_available,
        sortOrder: row.modifier_sort_order,
      });
    }
  }

  const itemsByCategory = new Map();
  for (const rawItem of items) {
    const item = storeMenu.applyOverride(rawItem);
    if (managed) {
      const image = await storefrontImages.managedImage(item.image_url, restaurant, 'menu');
      item.image_url = image.url;
      if (image.preview && image.preview !== image.url) item.image_preview_url = image.preview;
    } else item.image_url = storefrontImages.publicUrl(item.image_url, restaurant, 'menu');
    const key = item.category_id || 0;
    if (!itemsByCategory.has(key)) itemsByCategory.set(key, []);
    itemsByCategory.get(key).push({
      ...item,
      modifierGroups: Array.from(modifierGroupsByItem.get(item.id)?.values() || []),
    });
  }

  return {
    menu: categories.map((category) => ({
      ...category,
      items: itemsByCategory.get(category.id) || [],
    })),
    uncategorizedItems: itemsByCategory.get(0) || [],
  };
}

exports.getRestaurant = (req, res, next) => respondRestaurantProfile(req, res, next, false);
exports.getAdminProfilePreview = (req, res, next) => respondRestaurantProfile(req, res, next, true);

// Campaign analytics (Phase 2, Item 10): featured-card click beacon.
// Called best-effort by the client (navigator.sendBeacon) when a visitor
// clicks an effectively-featured restaurant card. Public (visitors click),
// rate-limited, and always 204 — the event insert is fire-and-forget so the
// beacon can never fail the navigation or leak timing info.
exports.trackCampaignClick = async (req, res) => {
  res.status(204).end();
  try {
    const restaurantId = Number(req.params.restaurantId);
    if (!Number.isInteger(restaurantId) || restaurantId <= 0) return;
    const { rows: visibleRestaurants } = await pool.query(
      `SELECT fr.id
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
        WHERE fr.id = $1
          AND fr.status IN ('active', 'paused')
          AND fr.discovery_status = 'visible'
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE`,
      [restaurantId]
    );
    if (!visibleRestaurants[0]) return;
    const campaignByRestaurant = await resolveFeaturedCampaignIds(pool, [restaurantId]);
    const campaignId = campaignByRestaurant.get(restaurantId);
    if (!campaignId) return;
    await emitCampaignEvent(pool, {
      campaignId,
      eventType: 'click',
      actorKey: actorKeyFor(req),
      metadata: { source: 'food_home_card', restaurant_id: restaurantId },
    });
  } catch (_) {
    // analytics must never break the main flow
  }
};

async function respondRestaurantProfile(req, res, next, adminPreview) {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId || req.params.id);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');

    const selectedLocationId = storeMenu.locationId(req.query?.locationId ?? req.query?.location_id);
    const { rows: restaurants } = await pool.query(
      `SELECT fr.*, ${storeMenu.locationSql('$2')}, ${onlineChannelPausesSql('fr')},
              (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', ls.id, 'name', ls.name,
                'address_city', ls.address_city, 'status', ls.status, 'timezone', ls.timezone) ORDER BY ls.is_primary DESC, ls.id), '[]'::jsonb)
                FROM restaurant_locations ls WHERE ls.restaurant_id=fr.id) AS public_locations,
              -- Single Connect source of truth: restaurant_connect_accounts
              -- (P0 fix). The public profile's card-payments signal must match
              -- what checkout actually uses.
              rca.charges_enabled AS business_stripe_charges_enabled
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
         LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
        WHERE fr.id = $1
          AND b.deleted_at IS NULL
          ${adminPreview ? '' : `AND fr.status IN ('active', 'paused')
                    AND fr.discovery_status = 'visible'
                    AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE`}`,
      [restaurantId, selectedLocationId]
    );
    const restaurant = restaurants[0];
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const selectedStore = restaurant.store_location;
    storeMenu.useStoreDetails(restaurant, selectedStore);
    if (selectedLocationId && !selectedStore) throw new AppError('Store not found', 404, 'location_not_found');


    try {
      const { rows: ratingRows } = await pool.query(
        `SELECT COALESCE(ROUND(AVG(rating)::numeric, 1), 0)::float AS avg_rating,
                COUNT(*)::int AS review_count
           FROM food_reviews WHERE restaurant_id = $1 AND is_hidden = FALSE`,
        [restaurantId]
      );
      restaurant.avg_rating = ratingRows[0]?.avg_rating ?? 0;
      restaurant.review_count = ratingRows[0]?.review_count ?? 0;
    } catch (err) {
      if (!isMissingRelationError(err)) throw err;
      restaurant.avg_rating = 0;
      restaurant.review_count = 0;
    }

    const menuData = await loadRestaurantMenu(restaurantId, { locationId: selectedStore?.id ?? null, restaurant });

    const payload = publicRestaurantPayload(attachRestaurantHours(restaurant, selectedStore || null));
    if (!adminPreview) payload.oxsteed_pay_url = await getOwnerOxsteedPayUrl(restaurant.business_id);

    res.json({
      restaurant: payload,
      locations: restaurant.public_locations || [],
      location: selectedStore ? { id: selectedStore.id, name: selectedStore.name, status: selectedStore.status, timezone: selectedStore.timezone } : null,
      ...menuData,
    });
  } catch (err) {
    next(err);
  }
}

exports.getManagedRestaurantMenu = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, ['menu.view', 'menu.manage', 'restaurant.manage']);
    const menuData = await loadRestaurantMenu(restaurantId, { managed: true, restaurant });
    // WP-062: tell the editor whether this viewer may change the shared menu.
    let canEditBrandMenu = true;
    try { await assertBrandMenuManage(restaurant, req.user.id); } catch { canEditBrandMenu = false; }
    res.json({ ...menuData, canEditBrandMenu });
  } catch (err) {
    next(err);
  }
};

exports.createRestaurant = async (req, res, next) => {
  try {
    const name = normalizeString(req.body.displayName || req.body.display_name || req.body.businessName || req.body.business_name, 160);
    if (!name) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        displayName: 'Restaurant name is required',
      });
    }

    // F-01: validate the timezone once, before any write. An invalid value
    // is a 400, never a silently stored string.
    const requestedTimezone = normalizeIanaTimezone(req.body.timezone);

    const result = await withTransaction(pool, async (client) => {
      const { getOrMintEntityId, grantLink } = require('../lib/entityIds');
      let businessId = parsePositiveInt(req.body.businessId || req.body.business_id);
      let businessCreatedHere = false;
      let businessTimezone = null;
      if (businessId) {
        const { rows } = await client.query(
          `SELECT id, business_kind, business_mode, timezone
             FROM businesses
            WHERE id = $1 AND user_id = $2`,
          [businessId, req.user.id]
        );
        businessTimezone = rows[0]?.timezone || null;
        if (!rows[0]) throw new AppError('Business not found', 404, 'business_not_found');
        if (
          (rows[0].business_kind && rows[0].business_kind !== 'restaurant')
          || (rows[0].business_mode && rows[0].business_mode !== 'food')
        ) {
          throw new AppError('This business is not a restaurant business', 409, 'business_kind_mismatch');
        }
        const { rows: [existingRestaurant] } = await client.query(
          'SELECT * FROM food_restaurants WHERE business_id = $1 ORDER BY id ASC LIMIT 1',
          [businessId]
        );
        if (existingRestaurant) return existingRestaurant;
      } else {
        const country = normalizeCountry(req.body.addressCountry || req.body.address_country);
        const timezone = requestedTimezone || 'UTC';
        const currencyCode = normalizeCurrency(req.body.currencyCode || req.body.currency_code);
        const { rows } = await client.query(
          `INSERT INTO businesses
             (user_id, business_name, business_type, description, website, phone,
              address_street, address_city, address_state, address_zip, address_country,
              is_primary, tax_rate, industry_category, business_mode, business_kind,
              setup_status, timezone, currency_code, is_active, is_listed)
           VALUES (
             $1,$2,'Restaurant',$3,$4,$5,$6,$7,$8,$9,$10,
             NOT EXISTS (SELECT 1 FROM businesses owned WHERE owned.user_id = $1),
             0,'food','food','restaurant','in_progress',$11,$12,TRUE,FALSE
           )
           RETURNING id`,
          [
            req.user.id,
            name,
            normalizeString(req.body.description, 2000),
            normalizeString(req.body.website, 255),
            normalizeString(req.body.phone, 40),
            normalizeString(req.body.addressStreet || req.body.address_street, 255),
            normalizeString(req.body.addressCity || req.body.address_city, 120),
            normalizeString(req.body.addressState || req.body.address_state, 120),
            normalizeString(req.body.addressZip || req.body.address_zip, 40),
            country,
            timezone,
            currencyCode,
          ]
        );
        businessId = rows[0].id;
        businessCreatedHere = true;
      }

      const status = req.body.status === 'active' ? 'active' : 'draft';
      if (status === 'active') {
        const businessGate = require('../services/access/businessGate');
        const gate = await businessGate.checkPublish(client, {
          userId: req.user.id, businessId, kind: 'restaurant',
        });
        if (!gate.allowed) throw new AppError(businessGate.gateMessage(gate), 403, gate.code);
      }

      // F-12: no modes sent means the database default set, never an empty
      // array (an empty array made the POS reject every order while online
      // ordering silently fell back to pickup only).
      const requestedModes = normalizeTextArray(req.body.fulfillmentModes || req.body.fulfillment_modes, 4)
        .filter((mode) => VALID_FULFILLMENT.has(mode));
      const fulfillmentModes = requestedModes.length ? requestedModes : [...DEFAULT_FULFILLMENT_MODES];

      const { rows: [restaurant] } = await client.query(
        `INSERT INTO food_restaurants
           (business_id, owner_user_id, display_name, cuisine_tags, description, phone, website,
            logo_url, cover_photo_url, address_street, address_city, address_state, address_zip, address_country,
            latitude, longitude, timezone, currency_code, fulfillment_modes,
            accepts_online_orders, accepts_in_store_orders, kitchen_display_enabled, status, prep_time_min,
            estimated_delivery_minutes, price_level, dietary_tags,
            is_accepting_orders_now, temporarily_closed_until, minimum_order_cents,
            delivery_fee_cents, delivery_radius_meters, service_area_radius_meters)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$32)
         RETURNING *`,
        [
          businessId,
          req.user.id,
          name,
          normalizeTextArray(req.body.cuisineTags || req.body.cuisine_tags),
          normalizeString(req.body.description, 2000),
          normalizeString(req.body.phone, 40),
          normalizeString(req.body.website, 255),
          normalizeString(req.body.logoUrl || req.body.logo_url, 1000),
          normalizeString(req.body.coverPhotoUrl || req.body.cover_photo_url, 1000),
          normalizeString(req.body.addressStreet || req.body.address_street, 255),
          normalizeString(req.body.addressCity || req.body.address_city, 120),
          normalizeString(req.body.addressState || req.body.address_state, 120),
          normalizeString(req.body.addressZip || req.body.address_zip, 40),
          normalizeCountry(req.body.addressCountry || req.body.address_country),
          Number.isFinite(Number(req.body.latitude)) ? Number(req.body.latitude) : null,
          Number.isFinite(Number(req.body.longitude)) ? Number(req.body.longitude) : null,
          requestedTimezone || businessTimezone || 'UTC',
          normalizeCurrency(req.body.currencyCode || req.body.currency_code),
          fulfillmentModes,
          req.body.acceptsOnlineOrders !== false,
          req.body.acceptsInStoreOrders !== false,
          req.body.kitchenDisplayEnabled !== false,
          status,
          parsePositiveInt(req.body.prepTimeMin || req.body.prep_time_min, 15),
          parsePositiveInt(req.body.estimatedDeliveryMinutes || req.body.estimated_delivery_minutes, parsePositiveInt(req.body.prepTimeMin || req.body.prep_time_min, 15)),
          normalizePriceLevel(req.body.priceLevel || req.body.price_level),
          normalizeDietaryTags(req.body.dietaryTags || req.body.dietary_tags),
          normalizeBoolean(req.body.isAcceptingOrdersNow ?? req.body.is_accepting_orders_now, true),
          parseOptionalFutureDate(req.body.temporarilyClosedUntil ?? req.body.temporarily_closed_until),
          parseNonNegativeInt(req.body.minimumOrderCents ?? req.body.minimum_order_cents, 0),
          parseNonNegativeInt(req.body.deliveryFeeCents ?? req.body.delivery_fee_cents, 0),
          parseOptionalPositiveInt(req.body.deliveryRadiusMeters ?? req.body.delivery_radius_meters ?? req.body.serviceAreaRadiusMeters ?? req.body.service_area_radius_meters),
        ]
      );
      // Mint universal entity IDs (migration 670) inside the same transaction.
      const ownerPersonId = await getOrMintEntityId(client, 'person', req.user.id);
      const businessPublicId = await getOrMintEntityId(client, 'business', businessId);
      const restaurantPublicId = await getOrMintEntityId(client, 'restaurant', restaurant.id);
      if (businessCreatedHere) {
        await grantLink(client, { subjectId: ownerPersonId, objectId: businessPublicId, relation: 'owns' });
      }
      await grantLink(client, { subjectId: ownerPersonId, objectId: restaurantPublicId, relation: 'owns' });
      await grantLink(client, { subjectId: restaurantPublicId, objectId: businessPublicId, relation: 'belongs_to' });
      return restaurant;
    }, 'food_create_restaurant');

    res.status(201).json({ restaurant: result });
  } catch (err) {
    next(err);
  }
};

exports.createMenuCategory = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const name = normalizeString(req.body.name, 120);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });

    const { rows: [category] } = await pool.query(
      `INSERT INTO food_menu_categories (restaurant_id, name, description, sort_order, is_active)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING *`,
      [
        restaurantId,
        name,
        normalizeString(req.body.description, 1000),
        Number.parseInt(req.body.sortOrder || req.body.sort_order || 0, 10) || 0,
        req.body.isActive !== false && req.body.is_active !== false,
      ]
    );
    await auditFoodChange(req, restaurant, {
      action: 'menu.category.created',
      target_type: 'menu_category',
      target_id: category.id,
      after_state: menuCategoryAuditSnapshot(category),
    });
    res.status(201).json({ category });
  } catch (err) {
    next(err);
  }
};

// Scope/permission is checked before accepting multipart bytes, and again
// by the same route's handler via req.storefrontImageRestaurant.
exports.authorizeStorefrontImage = async (req, res, next) => {
  try {
    const { purpose } = req.params;
    if (!storefrontImages.PURPOSES[purpose]) throw new AppError('Image purpose not found', 404, 'not_found');
    const restaurant = await requireRestaurantAccess(req.user.id, parsePositiveInt(req.params.restaurantId));
    if (purpose === 'menu') await assertBrandMenuManage(restaurant, req.user.id);
    else await assertRestaurantManage(restaurant);
    req.storefrontImageRestaurant = restaurant;
    next();
  } catch (err) { next(err); }
};

exports.uploadStorefrontImage = async (req, res, next) => {
  try {
    res.status(201).json(await storefrontImages.upload(req.storefrontImageRestaurant, req.params.purpose, req.file));
  } catch (err) { next(err); }
};

// Never serve an arbitrary supplied key: require a currently published menu
// or enabled QR reference belonging to a publicly visible restaurant.
exports.getStorefrontImage = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const { purpose, token } = req.params;
    const target = storefrontImages.urlFor(restaurantId, purpose, token);
    if (!restaurantId || !storefrontImages.parseToken(target, restaurantId, purpose)) throw new AppError('Image not found', 404, 'not_found');
    const { rows: [restaurant] } = await pool.query(
      `SELECT fr.id, fr.owner_user_id, fr.settings
         FROM food_restaurants fr JOIN businesses b ON b.id = fr.business_id JOIN users owner ON owner.id = b.user_id
        WHERE fr.id=$1 AND fr.status IN ('active','paused') AND fr.discovery_status='visible'
          AND COALESCE(fr.is_hidden_by_admin,FALSE)=FALSE AND b.is_active=TRUE AND b.is_listed=TRUE
          AND COALESCE(b.setup_status,'active') IN ('active','paused')
          AND COALESCE(b.business_kind,'restaurant')='restaurant'
          AND b.deleted_at IS NULL AND owner.deleted_at IS NULL AND owner.is_active=TRUE
          AND owner.email_verified=TRUE AND owner.onboarding_completed=TRUE`, [restaurantId]);
    if (!restaurant) throw new AppError('Image not found', 404, 'not_found');
    let refs;
    if (purpose === 'qr') {
      const enabled = restaurant.settings?.externalPaymentEnabled ?? restaurant.settings?.external_payment_enabled;
      refs = enabled === true ? [storefrontImages.qrValue(restaurant.settings)] : [];
    } else {
      const { rows } = await pool.query(
        `SELECT image_url FROM food_menu_items WHERE restaurant_id=$1 AND publication_status='published'
          AND archived_at IS NULL AND image_url LIKE $2
          AND (category_id IS NULL OR EXISTS (SELECT 1 FROM food_menu_categories c
            WHERE c.id=food_menu_items.category_id AND c.restaurant_id=$1 AND c.is_active=TRUE))`, [restaurantId, '%' + token.replace(/^(new|legacy)-/, '') + '%']);
      refs = rows.map(row => row.image_url);
    }
    const match = refs.map(ref => storefrontImages.resolve(ref, restaurant, purpose)).find(ref => ref?.token === token);
    if (!match) throw new AppError('Image not found', 404, 'not_found');
    const signed = await signStorefrontImage(match.key, 900);
    if (!signed) throw new AppError('Image temporarily unavailable', 503, 'storage_unavailable');
    res.set('Cache-Control', 'no-store');
    res.redirect(302, signed);
  } catch (err) { next(err); }
};

exports.createMenuItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const name = normalizeString(req.body.name, 160);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });

    const priceCents = parseMoneyCents(req.body.priceCents ?? req.body.price_cents, 'priceCents');
    const { rows: [item] } = await withTransaction(pool, async (client) => {
      const result = await client.query(
        `INSERT INTO food_menu_items
           (restaurant_id, category_id, name, description, image_url, price_cents,
            currency_code, is_available, manual_available, inventory_available,
            inventory_availability_state, sort_order, tags, allergens,
            tax_rate_bps, tax_exempt, tax_category,
            publication_status, availability_schedule)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,TRUE,'available',$9,$10,$11,$12,$13,$14,$15,$16)
         RETURNING *`,
        [
          restaurantId,
          parsePositiveInt(req.body.categoryId || req.body.category_id),
          name,
          normalizeString(req.body.description, 2000),
          storefrontImages.normalizeWrite(normalizeString(req.body.imageUrl || req.body.image_url, 1000), restaurant, 'menu'),
          priceCents,
          normalizeCurrency(req.body.currencyCode || req.body.currency_code || restaurant.currency_code),
          req.body.isAvailable !== false && req.body.is_available !== false,
          Number.parseInt(req.body.sortOrder || req.body.sort_order || 0, 10) || 0,
          normalizeTextArray(req.body.tags, 20),
          normalizeTextArray(req.body.allergens, 20),
          normalizeMenuTaxRate(req.body.taxRateBps ?? req.body.tax_rate_bps),
          req.body.taxExempt === true || req.body.tax_exempt === true,
          normalizeTaxCategory(req.body.taxCategory ?? req.body.tax_category),
          ['draft', 'published'].includes(req.body.publicationStatus || req.body.publication_status)
            ? (req.body.publicationStatus || req.body.publication_status)
            : 'published',
          req.body.availabilitySchedule && typeof req.body.availabilitySchedule === 'object'
            ? JSON.stringify(req.body.availabilitySchedule)
            : '{}',
        ]
      );
      const { emitDomainEvent } = require('../growth/emit');
      await emitDomainEvent(client, 'food.menu_item_added', {
        restaurant_id: String(restaurantId),
      }, { userId: req.user.id, req });
      return result;
    }, 'food_menu_item_created_growth');
    await auditFoodChange(req, restaurant, {
      action: 'menu.item.created',
      target_type: 'menu_item',
      target_id: item.id,
      after_state: menuItemAuditSnapshot(item),
    });
    res.status(201).json({ item });
  } catch (err) {
    next(err);
  }
};

exports.quoteOrder = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId || req.body.restaurantId || req.body.restaurant_id);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const paymentContract = normalizeFoodPaymentMode(req.body.paymentMode || req.body.payment_mode);
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!items.length) {
      throw new AppError('Validation failed', 400, 'validation_failed', { items: 'At least one item is required' });
    }

    // Parse order source early: kiosk/in-store vs online only affects the
    // channel-acceptance check below. Restaurant eligibility matches
    // createOrder exactly (Review P2-3-F07): a quote must never succeed where
    // order creation would be rejected.
    const orderSourceEarly = normalizeString(req.body.orderSource || req.body.order_source, 24) || 'kiosk';
    const selectedLocationId = storeMenu.locationId(req.body.locationId ?? req.body.location_id);
    const { rows: restaurants } = await pool.query(
      `SELECT fr.*, ${storeMenu.locationSql('$2')},
              -- Single Connect source of truth: restaurant_connect_accounts
              -- (P0 fix). No fallback to the legacy businesses.stripe_account_id.
              rca.stripe_account_id AS business_stripe_account_id,
              rca.charges_enabled AS business_stripe_charges_enabled,
              rca.payouts_enabled AS business_stripe_payouts_enabled
         FROM food_restaurants fr
         LEFT JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
         LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
        WHERE fr.id = $1
          AND fr.status = 'active'
          AND fr.discovery_status = 'visible'
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') = 'active'
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE`,
      [restaurantId, selectedLocationId]
    );
    const restaurant = restaurants[0];
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const selectedStore = restaurant.store_location;
    if (selectedLocationId && !selectedStore) throw new AppError('Store not found', 404, 'location_not_found');
    storeMenu.assertLocation(selectedStore, selectedLocationId);
    storeMenu.useStoreDetails(restaurant, selectedStore);

    const stripeStatus = getRestaurantStripeStatus(restaurant);
    if (paymentContract.canonical === 'pay_now' && !stripeStatus.readyForCheckout) {
      throw new AppError(
        'This restaurant has not connected Stripe yet.',
        409,
        'restaurant_card_payments_unavailable',
        {
          stripeConnected: stripeStatus.connected,
          stripeChargesEnabled: stripeStatus.chargesEnabled,
          stripePayoutsEnabled: stripeStatus.payoutsEnabled,
          stripeAccountStatus: stripeStatus.accountStatus,
        }
      );
    }

    const orderSource = orderSourceEarly;
    const fulfillmentType = normalizeString(req.body.fulfillmentType || req.body.fulfillment_type, 24) || 'pickup';
    if (!VALID_ORDER_SOURCES.has(orderSource)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { orderSource: 'Unsupported order source' });
    }
    if (!VALID_FULFILLMENT.has(fulfillmentType)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { fulfillmentType: 'Unsupported fulfillment type' });
    }
    const isInStore = IN_STORE_SOURCES.has(orderSource);
    if (isInStore ? !restaurant.accepts_in_store_orders : !restaurant.accepts_online_orders) {
      throw new AppError('Restaurant is not accepting orders from this channel', 409, 'restaurant_not_accepting_orders');
    }
    // D-2313: a quote must never succeed where creation would be
    // rejected, including legacy and per-channel pauses. The
    // scheduled instant validates exactly as in createOrder (invalid,
    // past, or beyond 48 hours rejects) and timed blocks evaluate at
    // that instant. selectedStore is already resolved against this
    // restaurant above, so the gate trusts it instead of re-querying.
    const quoteScheduledRawEarly = req.body.scheduledFor ?? req.body.scheduled_for;
    let quoteScheduledEarly = null;
    if (quoteScheduledRawEarly !== undefined && quoteScheduledRawEarly !== null
      && quoteScheduledRawEarly !== '') {
      quoteScheduledEarly = new Date(quoteScheduledRawEarly);
      if (Number.isNaN(quoteScheduledEarly.getTime())) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          scheduledFor: 'Invalid scheduled fulfillment time',
        });
      }
      const quoteMsFromNow = quoteScheduledEarly.getTime() - Date.now();
      if (quoteMsFromNow <= 0) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          scheduledFor: 'Scheduled time must be in the future',
        });
      }
      if (quoteMsFromNow > 48 * 60 * 60 * 1000) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          scheduledFor: 'Scheduled time must be within 48 hours',
        });
      }
    }
    await assertChannelAccepting(pool, {
      restaurant,
      locationId: selectedStore ? Number(selectedStore.id) : selectedLocationId,
      location: selectedStore || null,
      channel: isInStore ? 'in_store' : 'online',
      evaluateAt: quoteScheduledEarly,
    });
    const restaurantFulfillmentModes = Array.isArray(restaurant.fulfillment_modes) && restaurant.fulfillment_modes.length
      ? restaurant.fulfillment_modes
      : ['pickup'];
    if (!restaurantFulfillmentModes.includes(fulfillmentType)) {
      throw new AppError('This fulfillment mode is not available', 409, 'fulfillment_mode_unavailable');
    }
    const itemIds = items.map((item) => parsePositiveInt(item.menuItemId || item.menu_item_id)).filter(Boolean);
    const allergenExclusions = normalizeAllergenExclusions(
      req.body.allergenExclusions ?? req.body.allergen_exclusions
    );
    const { rows: menuRows } = await pool.query(
      `SELECT fmi.id, fmi.name, fmi.price_cents, fmi.currency_code, fmi.is_available,
              fmi.manual_available, fmi.inventory_available, fmi.inventory_availability_state,
              fmi.allergens, fmi.tax_rate_bps, fmi.tax_exempt, fmi.tax_category,
              fmi.availability_schedule, ${storeMenu.overrideSql('fmi', '$3')},
              fmc.name AS category_name,
              COALESCE((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', mg.id,
                    'name', mg.name,
                    'min_select', mg.min_select,
                    'max_select', mg.max_select,
                    'is_required', mg.is_required,
                    'options', COALESCE((
                      SELECT jsonb_agg(
                        jsonb_build_object(
                          'id', fm.id,
                          'name', fm.name,
                          'price_delta_cents', fm.price_delta_cents,
                          'is_available', fm.is_available
                        ) ORDER BY fm.sort_order, fm.id
                      )
                      FROM food_modifiers fm
                      WHERE fm.modifier_group_id = mg.id
                    ), '[]'::jsonb)
                  ) ORDER BY mg.sort_order, mg.id
                )
                FROM food_modifier_groups mg
                WHERE mg.restaurant_id = fmi.restaurant_id
                  AND mg.menu_item_id = fmi.id
              ), '[]'::jsonb) AS modifier_groups
         FROM food_menu_items fmi
         LEFT JOIN food_menu_categories fmc ON fmc.id = fmi.category_id
        WHERE fmi.restaurant_id = $1
          AND fmi.id = ANY($2::bigint[])
          AND fmi.publication_status = 'published'
          AND fmi.archived_at IS NULL`,
      [restaurantId, itemIds, selectedStore?.id ?? null]
    );
    const menuById = new Map(menuRows.map((row) => [Number(row.id), storeMenu.applyOverride(row)]));

    // F-11: dayparts are evaluated at the fulfillment instant: the scheduled
    // time when the quote carries one, otherwise now.
    const quoteScheduledRaw = req.body.scheduledFor ?? req.body.scheduled_for;
    const quoteScheduledDate = quoteScheduledRaw ? new Date(quoteScheduledRaw) : null;
    const daypartInstant = quoteScheduledDate && !Number.isNaN(quoteScheduledDate.getTime())
      ? quoteScheduledDate
      : new Date();

    const lineItems = items.map((item, index) => {
      const menuItemId = parsePositiveInt(item.menuItemId || item.menu_item_id);
      const menuItem = menuById.get(menuItemId);
      if (!menuItem || !menuItem.is_available) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          [`items.${index}.menuItemId`]: 'Menu item is unavailable',
        });
      }
      if (!isItemAvailableAt(menuItem, daypartInstant, restaurant.timezone)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          [`items.${index}.menuItemId`]: 'Menu item is not available at this time of day',
        });
      }
      if (menuItemHasExcludedAllergen(menuItem, allergenExclusions)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          [`items.${index}.menuItemId`]: 'Menu item contains an excluded allergen',
        });
      }
      const quantity = Math.min(parsePositiveInt(item.quantity, 1), 99);
      const modifiers = resolveOrderItemModifiers(menuItem, item, index);
      const modifierTotalCents = modifiers.reduce((sum, modifier) => sum + Number(modifier.price_delta_cents || 0), 0);
      const unitPriceCents = Number(menuItem.price_cents || 0);
      const lineTotalCents = (unitPriceCents + modifierTotalCents) * quantity;
      return {
        menuItemId,
        menu_item_id: menuItemId,
        name: menuItem.name,
        quantity,
        unitPriceCents,
        unit_price_cents: unitPriceCents,
        modifierTotalCents,
        modifier_total_cents: modifierTotalCents,
        lineTotalCents,
        line_total_cents: lineTotalCents,
        taxRateBps: menuItem.tax_exempt ? 0 : (menuItem.tax_rate_bps ?? restaurant.tax_rate_bps ?? 0),
        tax_rate_bps: menuItem.tax_exempt ? 0 : (menuItem.tax_rate_bps ?? restaurant.tax_rate_bps ?? 0),
        taxCategory: menuItem.tax_category || null,
        tax_category: menuItem.tax_category || null,
        taxExempt: menuItem.tax_exempt === true,
        tax_exempt: menuItem.tax_exempt === true,
        category: menuItem.category_name || null,
        category_name: menuItem.category_name || null,
        modifiers: modifiers.map((modifier) => ({
          id: modifier.id,
          name: modifier.name,
          priceDeltaCents: Number(modifier.price_delta_cents || 0),
          price_delta_cents: Number(modifier.price_delta_cents || 0),
        })),
      };
    });

    const subtotalCents = lineItems.reduce((sum, item) => sum + item.lineTotalCents, 0);
    const tipCents = parseTipCents(req.body.tipCents ?? req.body.tip_cents ?? 0, subtotalCents, 'tipCents');
    // Discounts must come from a server-validated promotion. Never trust a
    // client-provided amount because it would let a caller reduce the quote.
    let discountCents = 0;
    const discountCode = normalizeString(req.body.discountCode || req.body.discount_code, 40);
    let discount = null;
    if (discountCode) {
      const promoResult = await resolveFoodPromotionDiscount(pool, restaurantId, discountCode, subtotalCents,
        { userId: req.user?.id || null, currency: normalizeCurrency(restaurant.currency_code) });
      discountCents = promoResult.discountCents;
      discount = promoResult.metadata;
    }
    discountCents = Math.min(subtotalCents, discountCents);

    // P3-9-F01: loyalty redemption is part of the quote so the checkout total
    // the customer sees matches what createOrder will charge. Card payment
    // intents must equal the final order total exactly, so the quote and the
    // order must apply the same redemption.
    let loyaltyRedeemedPoints = 0;
    let loyaltyDiscountCents = 0;
    let loyaltyRedemption = null;
    const requestedLoyaltyPoints = parsePositiveInt(
      req.body.loyaltyPointsToRedeem ?? req.body.loyalty_points_to_redeem,
      0
    ) || 0;
    if (requestedLoyaltyPoints > 0 && req.user?.id) {
      const loyaltyResult = await resolveFoodLoyaltyRedemption(
        pool,
        restaurantId,
        req.user.id,
        subtotalCents,
        discountCents,
        requestedLoyaltyPoints
      );
      if (loyaltyResult.discountCents > 0) {
        loyaltyRedeemedPoints = loyaltyResult.pointsRedeemed;
        loyaltyDiscountCents = loyaltyResult.discountCents;
        loyaltyRedemption = loyaltyResult.metadata;
        discountCents = Math.min(subtotalCents, discountCents + loyaltyDiscountCents);
      }
    }

    let deliveryAddress = null;
    let deliveryFeeCents = 0;
    if (fulfillmentType === 'delivery') {
      deliveryAddress = normalizeDeliveryAddress(req.body.deliveryAddress || req.body.delivery_address);
      assertValidDeliveryAddress(deliveryAddress, restaurant);
      const deliveryRadiusMeters = resolveDeliveryRadiusMeters(restaurant);
      if (deliveryRadiusMeters) {
        if (![restaurant.latitude, restaurant.longitude, deliveryAddress.lat, deliveryAddress.lng]
          .every(isPresentCoordinate)) {
          throw new AppError('Delivery coordinates are required to verify the delivery area', 400, 'delivery_coordinates_required');
        }
        const deliveryDistanceMeters = distanceMeters(
          Number(restaurant.latitude),
          Number(restaurant.longitude),
          Number(deliveryAddress.lat),
          Number(deliveryAddress.lng)
        );
        if (deliveryDistanceMeters > deliveryRadiusMeters) {
          throw new AppError('Delivery address is outside this restaurant\'s delivery area', 409, 'outside_delivery_area', {
            deliveryDistanceMeters: Math.round(deliveryDistanceMeters),
            deliveryRadiusMeters,
          });
        }
        deliveryAddress.distanceMeters = Math.round(deliveryDistanceMeters);
      }
      deliveryFeeCents = resolveDeliveryFeeCents(restaurant);
    }

    const taxableSubtotalCents = Math.max(0, subtotalCents - discountCents);
    const prepTimeMin = Math.max(0, parseNonNegativeInt(restaurant.prep_time_min, 15));
    const prepTimeExtensionMin = Math.max(0, parseNonNegativeInt(restaurant.prep_time_extension_min, 0));
    // F-33: automatic prep-time extension under load (opt-in per store).
    // Read-only quote path: a plain pool query, no row lock.
    const autoPrepExtension = await computeAutoPrepExtensionMinutes(pool, {
      restaurantId,
      locationId: selectedStore?.id ?? null,
    });
    const autoPrepTimeExtensionMin = autoPrepExtension.extensionMin;
    const quotePacingSettings = restaurant.settings && typeof restaurant.settings === 'object'
      ? restaurant.settings
      : {};
    const quoteIsInStore = IN_STORE_SOURCES.has(orderSource);
    const quoteStorePacingLimit = quoteIsInStore
      ? selectedStore?.in_store_order_pacing_max_per_15_min
      : selectedStore?.online_order_pacing_max_per_15_min;
    const quoteInheritedPacingLimit = quoteIsInStore
      ? (quotePacingSettings.inStoreOrderPacingMaxPer15Min ?? quotePacingSettings.in_store_order_pacing_max_per_15_min)
      : (quotePacingSettings.onlineOrderPacingMaxPer15Min ?? quotePacingSettings.online_order_pacing_max_per_15_min);
    const pacingLimit = Math.max(0, Math.floor(Number(
      quoteStorePacingLimit === null || quoteStorePacingLimit === undefined
        ? quoteInheritedPacingLimit
        : quoteStorePacingLimit
    ) || 0));
    const taxRateBps = Math.max(0, Math.min(10000, Number(restaurant.tax_rate_bps || 0)));
    const serviceFeeBps = Math.max(0, Math.min(10000, Number(restaurant.service_fee_bps || 0)));
    const serviceFeeCents = Math.round(taxableSubtotalCents * serviceFeeBps / 10000);
    // F-19: the quote must match createOrder exactly, so it runs the same
    // tax service (per-store rules, inclusive mode, fee taxability).
    const quoteTaxPolicy = await resolveStoreTaxPolicyForOrder(pool, {
      restaurantId,
      locationRow: selectedStore,
      restaurantRow: restaurant,
    });
    const quoteTax = computeOrderTax({
      lines: lineItems,
      discountCents,
      policy: quoteTaxPolicy,
      serviceFeeCents,
      deliveryFeeCents,
    });
    const taxCents = quoteTax.totalTaxCents;
    const totalCents = orderTotalWithTax({
      taxableSubtotalCents: taxableSubtotalCents,
      tipCents,
      serviceFeeCents,
      deliveryFeeCents,
      tax: quoteTax,
    });
    const legacyPaymentMode = FOOD_PAYMENT_LEGACY_MODE[paymentContract.canonical];
    const supportedPaymentModes = ['pay_at_counter', 'pay_at_restaurant', 'restaurant_credit', 'wallet_credit', 'direct_payment'];
    let oxsteedCreditEligibility = null;
    if (req.user?.id) {
      try {
        oxsteedCreditEligibility = await getCustomerCreditEligibility({
          customerId: req.user.id,
          restaurantId,
          amountCents: totalCents,
          currencyCode: restaurant.currency_code,
          orderType: fulfillmentType,
          categories: lineItems.map((item) => item.category_name).filter(Boolean),
          menuItemIds: lineItems.map((item) => item.menuItemId),
        });
        if (oxsteedCreditEligibility.eligible) supportedPaymentModes.push('oxsteed_credit');
      } catch (error) {
        logger.warn('OxSteed Credit quote eligibility check unavailable', {
          restaurantId,
          customerId: req.user.id,
          code: error.code || null,
          message: error.message,
        });
      }
    } else {
      // Guest Credit (locked decision #1): offer when the ticket is within
      // the guest cap and the restaurant accepts Credit.
      try {
        oxsteedCreditEligibility = await getGuestCreditEligibility({
          restaurantId,
          amountCents: totalCents,
          currencyCode: restaurant.currency_code,
          orderType: fulfillmentType,
        });
        if (oxsteedCreditEligibility.eligible) supportedPaymentModes.push('oxsteed_credit');
      } catch (error) {
        logger.warn('Guest Credit quote eligibility check unavailable', {
          restaurantId,
          code: error.code || null,
          message: error.message,
        });
      }
    }
    if (stripeStatus.readyForCheckout) supportedPaymentModes.push('pay_now');

    const quote = {
      restaurantId,
      restaurant_id: restaurantId,
      locationId: selectedStore?.id ?? null,
      location_id: selectedStore?.id ?? null,
      currencyCode: normalizeCurrency(restaurant.currency_code),
      currency_code: normalizeCurrency(restaurant.currency_code),
      orderSource,
      order_source: orderSource,
      fulfillmentType,
      fulfillment_type: fulfillmentType,
      paymentMode: legacyPaymentMode,
      payment_mode: legacyPaymentMode,
      restaurantPaymentMode: paymentContract.canonical,
      paymentContract: {
        mode: paymentContract.canonical,
        legacyMode: legacyPaymentMode,
        collection: paymentContract.canonical,
        supportedModes: supportedPaymentModes,
        oxsteedCreditEligibility,
      },
      menuFingerprint:lineItems.map(i=>({id:String(i.menuItemId),name:i.name,price:i.unitPriceCents,modifiers:i.modifiers.map(m=>({id:String(m.id),name:m.name,price:m.priceDeltaCents})).sort((a,b)=>a.id.localeCompare(b.id))})),
      lineItems,
      line_items: lineItems,
      subtotalCents,
      subtotal_cents: subtotalCents,
      discountCents,
      discount_cents: discountCents,
      loyaltyRedeemedPoints,
      loyalty_redeemed_points: loyaltyRedeemedPoints,
      loyaltyDiscountCents,
      loyalty_discount_cents: loyaltyDiscountCents,
      loyaltyRedemption,
      loyalty_redemption: loyaltyRedemption,
      taxableSubtotalCents,
      taxable_subtotal_cents: taxableSubtotalCents,
      taxRateBps,
      tax_rate_bps: taxRateBps,
      taxInclusive: quoteTaxPolicy.taxInclusive,
      tax_inclusive: quoteTaxPolicy.taxInclusive,
      taxCents,
      tax_cents: taxCents,
      taxBreakdown: quoteTax.breakdown,
      tax_breakdown: quoteTax.breakdown,
      taxJurisdiction: restaurant.tax_jurisdiction || null,
      tax_jurisdiction: restaurant.tax_jurisdiction || null,
      serviceFeeBps,
      service_fee_bps: serviceFeeBps,
      serviceFeeCents,
      service_fee_cents: serviceFeeCents,
      deliveryFeeCents,
      delivery_fee_cents: deliveryFeeCents,
      prepTimeMin,
      prep_time_min: prepTimeMin,
      prepTimeExtensionMin,
      prep_time_extension_min: prepTimeExtensionMin,
      autoPrepTimeExtensionMin,
      auto_prep_time_extension_min: autoPrepTimeExtensionMin,
      estimatedReadyMinutes: prepTimeMin + prepTimeExtensionMin + autoPrepTimeExtensionMin,
      estimated_ready_minutes: prepTimeMin + prepTimeExtensionMin + autoPrepTimeExtensionMin,
      pacingLimit,
      pacing_limit: pacingLimit,
      pacingWindowMinutes: 15,
      pacing_window_minutes: 15,
      tipCents,
      tip_cents: tipCents,
      totalCents,
      total_cents: totalCents,
      discount,
      deliveryAddress,
      delivery_address: deliveryAddress,
      oxsteedCreditEligibility,
    };
    // Cashback preview from the real fee math (D-2227): card mode
    // estimates commission from the pricing registry food rule, other modes zero
    // platform bonus; a merchant boost may preview. Best-effort: a
    // preview failure never fails the quote, and absent/zero hides.
    try {
      quote.cashback_preview = await require('../services/foodCashbackService').previewForQuote({
        userId: req.user?.id || null,
        businessId: restaurant.business_id,
        mode: paymentContract.canonical,
        subtotalCents,
        discountCents,
        totalCents,
        currencyCode: quote.currency_code,
        body: req.body,
      });
    } catch (previewErr) {
      logger.warn('[food] cashback quote preview failed', { error: previewErr.message });
      quote.cashback_preview = null;
    }
    // Persisted quote: the priced snapshot the customer approves is
    // stored with an expiry and request fingerprint. Card intents
    // take their amount from this row and order creation consumes
    // it, deleting the client-amount intent and the paid-but-no-order
    // blind spot. Fail closed if the quote cannot be saved.
    const requestFingerprint = orderQuotes.quoteRequestFingerprint({
      restaurantId,
      locationId: selectedStore?.id ?? null,
      fulfillmentType,
      orderSource,
      items,
      tipCents,
      discountCode,
      loyaltyPoints: requestedLoyaltyPoints,
      scheduledFor: quoteScheduledEarly,
      deliveryAddress,
    });
    const persisted = await orderQuotes.persistQuote(pool, {
      restaurantId,
      locationId: selectedStore?.id ?? null,
      customerId: req.user?.id || null,
      paymentMode: paymentContract.canonical,
      fulfillmentType,
      orderSource,
      totalCents,
      currencyCode: quote.currency_code,
      requestFingerprint,
      snapshot: {
        subtotalCents, discountCents, taxCents, serviceFeeCents,
        deliveryFeeCents, tipCents, totalCents,
        lineItems: lineItems.map((line) => ({
          menuItemId: line.menuItemId, quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          modifierTotalCents: line.modifierTotalCents,
          lineTotalCents: line.lineTotalCents,
        })),
      },
    });
    quote.quoteId = persisted.id;
    quote.quote_id = persisted.id;
    quote.expiresAt = persisted.expiresAt;
    quote.expires_at = persisted.expiresAt;
    res.json({
      quote,
      supportedPaymentModes: quote.paymentContract.supportedModes,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.createOrder = async (req, res, next) => {
  let bonusSpent = null;
  let bonusOrderCommitted = false;
  try {
    const kioskCheckout = req.creditKioskCheckout;
    const restaurantId = parsePositiveInt(req.params.restaurantId || req.body.restaurantId || req.body.restaurant_id);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const paymentContract = normalizeFoodPaymentMode(req.body.paymentMode || req.body.payment_mode);
    const paymentMode = paymentContract.legacy;
    // Optional browser kiosk quote guard is additive for legacy/native callers.
    if(!req.screenTicket&&(req.body.orderSource||req.body.order_source)==='kiosk'&&req.body.expectedTotalCents!==undefined){
      const quotedTotal=Number(req.body.expectedTotalCents);
      if(!Number.isSafeInteger(quotedTotal)||quotedTotal<0)throw new AppError('Invalid quoted total',400,'validation_failed');
      req.screenExpectedTotal=quotedTotal;req.screenExpectedFingerprint=req.body.menuFingerprint;
    }
    const sessionCustomerId = req.screenTicket ? null : req.user?.id;
    // Legacy/native paired-device orders retain their trusted location too.
    if(req.restaurantDevice&&req.screenLocationId===undefined)req.screenLocationId=req.restaurantDevice.location_id||null;
    const requestedOrderLocationId = storeMenu.pinnedLocation(req.body.locationId ?? req.body.location_id, req.screenLocationId);
    const isGuest = !sessionCustomerId;
    // Guests may pay at the restaurant/counter, or use restaurant_credit on
    // kiosk orders created as requires_payment for later POS QR redemption
    // (no wallet is debited at order creation). Security review F-01: guest
    // OxSteed Credit (platform-funded, capped on a client-chosen session id)
    // is retired; Credit is spent only by a signed-in customer or by the
    // paired kiosk's card + PIN checkout, which debits the card owner.
    // All other payment modes still require sign-in.
    const guestAllowedModes = ['pay_at_restaurant', 'pay_at_counter', 'restaurant_credit'];
    if (kioskCheckout) guestAllowedModes.push('oxsteed_credit');
    if (isGuest && !guestAllowedModes.includes(paymentContract.canonical)) {
      throw new AppError('Sign in to complete your order', 401, 'authentication_required');
    }

    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (items.length === 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', { items: 'At least one item is required' });
    }

    const headerClientOrderId = normalizeString(req.get('Idempotency-Key'), 120);
    const bodyClientOrderId = normalizeString(req.body.clientOrderId || req.body.client_order_id, 120);
    if (headerClientOrderId && bodyClientOrderId && headerClientOrderId !== bodyClientOrderId) {
      throw new AppError('Idempotency-Key does not match clientOrderId', 400, 'food_order_idempotency_conflict');
    }
    const screenKioskOrder = req.screenKioskOrder;
    const clientOrderId = kioskCheckout?.attemptKey || screenKioskOrder?.attemptKey
      || headerClientOrderId || bodyClientOrderId;
    // H12: every food order needs a client-supplied idempotency key, not just
    // stored-value modes. Without it, retried pay_now checkouts can create
    // duplicate orders and duplicate Stripe sessions.
    if (!clientOrderId) {
      throw new AppError('Idempotency-Key is required for food orders', 400, 'food_order_idempotency_required');
    }
    if (!kioskCheckout && clientOrderId.startsWith(creditKiosk.ORDER_KEY_PREFIX)) {
      throw new AppError('Invalid order idempotency key', 400, 'food_order_idempotency_conflict');
    }
    // Fix12 B: the screen-kiosk prefix is reserved for the paired
    // counter-kiosk path, exactly like credit-kiosk above. A guest
    // or customer spelling it would plant a device order's key.
    if (!screenKioskOrder && clientOrderId.startsWith(creditKiosk.SCREEN_ORDER_KEY_PREFIX)) {
      throw new AppError('Invalid order idempotency key', 400, 'food_order_idempotency_conflict');
    }
    const requestFingerprint = clientOrderId
      ? buildFoodOrderIdempotencyFingerprint({
        restaurantId,
        paymentMode: paymentContract.canonical,
        request: req.body,
      })
      : null;

    // Paid-quote recovery: a card charge that already succeeded
    // against a persisted quote must always land as an order the
    // merchant can see, fulfill, cancel, or refund. A pause, closure,
    // or hours change after payment therefore does not reject this
    // order; the quote was priced while the channel accepted. The
    // full intent verification still runs inside the transaction.
    const requestedQuoteId = orderQuotes.normalizeQuoteId(req.body.quoteId || req.body.quote_id);
    let paidQuoteRecovery = false;
    if (paymentContract.canonical === 'card' && requestedQuoteId
      && hasRestaurantStripeCheckout()) {
      try {
        const recoveryQuote = await orderQuotes.loadQuote(pool, requestedQuoteId);
        const recoveryIntentId = normalizeString(
          req.body.stripePaymentIntentId || req.body.stripe_payment_intent_id, 255
        );
        if (recoveryQuote && recoveryIntentId
          && recoveryQuote.payment_intent_id === recoveryIntentId
          && !orderQuotes.quoteBindingError(recoveryQuote, {
            restaurantId, customerId: sessionCustomerId, allowExpired: true,
          })) {
          const recoveryIntent = await stripe.paymentIntents.retrieve(recoveryIntentId);
          paidQuoteRecovery = recoveryIntent?.status === 'succeeded';
        }
      } catch (_) {
        paidQuoteRecovery = false;
      }
    }

    // Bonus tender spent inside the order transaction (its own
    // transaction underneath); if order creation rolls back after
    // the spend, restore in full so a failed order never burns
    // bonus. Card mode reserves at intent creation instead and is
    // restored by the intent sweep, never here, because the card
    // charge may already have succeeded.
    const createOrderTransaction = () => withTransaction(pool, async (client) => {
      // A replay is bound to the same card and cart without persisting the
      // card credential or PIN. New payments verify the PIN under row lock.
      const cardIdentity = kioskCheckout
        ? await creditCards.resolveCardIdentityByCredential(client, kioskCheckout.credential)
        : null;
      const orderCustomerId = cardIdentity?.customer_id || sessionCustomerId;
      const idempotencyFingerprint = cardIdentity
        ? crypto.createHash('sha256').update(JSON.stringify([
          requestFingerprint, cardIdentity.id, req.screenExpectedTotal, req.screenExpectedFingerprint,
        ])).digest('hex')
        : requestFingerprint;
      if(req.screenTicket){
        const {rows:[review]}=await client.query('SELECT * FROM restaurant_screen_tickets WHERE id=$1 AND restaurant_id=$2 FOR UPDATE',[req.screenTicket.id,restaurantId]);
        if(!review || review.status==='dismissed')throw new AppError('Offline ticket is no longer available',409,'screen_ticket_conflict');
        req.screenTicket=review;
      }
      if (clientOrderId) {
        const existingOrder = await findExistingFoodOrderForIdempotency(client, {
          restaurantId,
          customerId: orderCustomerId,
          clientOrderId,
          kioskCheckout,
          screenKioskOrder,
          fingerprint: idempotencyFingerprint,
        });
        if (existingOrder) {
          storeMenu.pinnedLocation(existingOrder.location_id, req.screenLocationId);
          const { rows: restaurants } = await client.query(
            `SELECT * FROM food_restaurants WHERE id = $1`,
            [restaurantId]
          );
          const existing = existingOrder;
          if(req.screenTicket){
            if(String(existing.location_id||'')!==String(req.screenTicket.location_id||''))throw new AppError('Existing order belongs to another location',409,'screen_location_mismatch');
            await client.query("UPDATE restaurant_screen_tickets SET status='accepted',order_id=$2,conflict_code=NULL,updated_at=NOW() WHERE id=$1",[req.screenTicket.id,existing.id]);
          }
          return {
            order: existing,
            restaurant: restaurants[0],
            trackingToken: existing.metadata?.trackingToken || existing.metadata?.tracking_token || null,
            replayed: true,
          };
        }
      }

      // Read WITHOUT the row lock (F-18). This read used to take
      // FOR UPDATE OF fr up front, which held the restaurant row for the
      // whole checkout, including the Stripe verification below, and
      // serialized every order for the restaurant behind network latency.
      // Queue numbers now come from the atomic per-day counter, and the
      // only serialization still needed (the authoritative idempotency
      // recheck before the insert) takes a short lock further down, after
      // every network call is done.
    const { rows: restaurants } = await client.query(
        `SELECT fr.*,
                -- Single Connect source of truth: restaurant_connect_accounts
                -- (P0 fix). No fallback to the legacy businesses.stripe_account_id.
                rca.stripe_account_id AS business_stripe_account_id,
                rca.charges_enabled AS business_stripe_charges_enabled,
                rca.payouts_enabled AS business_stripe_payouts_enabled
           FROM food_restaurants fr
           LEFT JOIN businesses b ON b.id = fr.business_id
           JOIN users owner ON owner.id = b.user_id
           LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
          WHERE fr.id = $1
            AND fr.status = 'active'
                      AND fr.discovery_status = 'visible'
                      AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
            AND b.is_active = TRUE
            AND b.is_listed = TRUE
            AND COALESCE(b.setup_status, 'active') = 'active'
            AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
            AND b.deleted_at IS NULL
            AND owner.deleted_at IS NULL
            AND owner.is_active = TRUE
            AND owner.email_verified = TRUE
            AND owner.onboarding_completed = TRUE`,
        [restaurantId]
      );
      const restaurant = restaurants[0];
      if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');

      // The fast-path check above can race with another request, so recheck
      // here before doing the expensive work. This recheck is unlocked; the
      // authoritative one runs under the short restaurant lock taken just
      // before the insert (see below), which is what makes concurrent
      // offline retries replay cleanly.
      if (clientOrderId) {
        const existingOrder = await findExistingFoodOrderForIdempotency(client, {
          restaurantId,
          customerId: orderCustomerId,
          clientOrderId,
          kioskCheckout,
          screenKioskOrder,
          fingerprint: idempotencyFingerprint,
        });
        if (existingOrder) {
          storeMenu.pinnedLocation(existingOrder.location_id, req.screenLocationId);
          const existing = existingOrder;
          if(req.screenTicket){
            if(String(existing.location_id||'')!==String(req.screenTicket.location_id||''))throw new AppError('Existing order belongs to another location',409,'screen_location_mismatch');
            await client.query("UPDATE restaurant_screen_tickets SET status='accepted',order_id=$2,conflict_code=NULL,updated_at=NOW() WHERE id=$1",[req.screenTicket.id,existing.id]);
          }
          return {
            order: existing,
            restaurant,
            trackingToken: existing.metadata?.trackingToken || existing.metadata?.tracking_token || null,
            replayed: true,
          };
        }
      }
      // F-02 phase 1: resolve the store this order belongs to (explicit
      // request, else the paired device / screen ticket's store, else the
      // primary location) and evaluate hours and dayparts against THAT
      // store's hours and timezone. The evaluator already takes raw
      // (hours, timezone) values, so a location's own values drop in
      // directly; a location without its own hours or timezone inherits
      // the restaurant's. The queue counter below is per store since
      // migration 952: it keys on this resolved location and the
      // store's timezone, falling back to the restaurant-wide counter
      // when the restaurant has no locations.
      const orderLocation = await resolveLocationRow(client, {
        restaurantId,
        requestedLocationId: req.screenTicket
          ? null
          : requestedOrderLocationId,
        deviceLocationId: req.screenTicket?.location_id ?? req.screenLocationId ?? null,
      });
      storeMenu.assertLocation(orderLocation, null);
      storeMenu.useStoreDetails(restaurant, orderLocation);
      const orderLocationId = orderLocation ? Number(orderLocation.id) : null;
      if (kioskCheckout && !creditKiosk.supportsCurrency(restaurant.currency_code)) {
        throw new AppError('Kiosk Credit currency is unavailable', 409, 'credit_kiosk_currency_unsupported');
      }
      const orderTimezone = orderLocation?.timezone || restaurant.timezone;
      const orderOperatingHours = restaurant.operating_hours;
      const stripeStatus = getRestaurantStripeStatus(restaurant);
      if (['pay_now', 'card'].includes(paymentContract.canonical) && !stripeStatus.readyForCheckout) {
        throw new AppError(
          'This restaurant has not connected Stripe yet.',
          409,
          'restaurant_card_payments_unavailable',
          {
            stripeConnected: stripeStatus.connected,
            stripeChargesEnabled: stripeStatus.chargesEnabled,
            stripePayoutsEnabled: stripeStatus.payoutsEnabled,
            stripeAccountStatus: stripeStatus.accountStatus,
          }
        );
      }
      const requestedSource = normalizeString(req.body.orderSource || req.body.order_source, 24) || 'mobile';
      const isInStore = IN_STORE_SOURCES.has(requestedSource);
      if (!paidQuoteRecovery
        && (isInStore ? !restaurant.accepts_in_store_orders : !restaurant.accepts_online_orders)) {
        throw new AppError('Restaurant is not accepting orders from this channel', 409, 'restaurant_not_accepting_orders');
      }
      // D-2313: one channel gate for legacy pause flags and per-channel
      // pauses, evaluated inside the order transaction at the resolved
      // store. The legacy manual pause still never blocks in-store
      // ordering; an explicit in_store pause does.
      const createScheduledRawEarly = req.body.scheduledFor ?? req.body.scheduled_for;
      let createEvaluateAt = null;
      if (createScheduledRawEarly !== undefined && createScheduledRawEarly !== null
        && createScheduledRawEarly !== '') {
        createEvaluateAt = new Date(createScheduledRawEarly);
        if (Number.isNaN(createEvaluateAt.getTime())) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            scheduledFor: 'Invalid scheduled fulfillment time',
          });
        }
        const createMsFromNow = createEvaluateAt.getTime() - Date.now();
        if (createMsFromNow <= 0) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            scheduledFor: 'Scheduled time must be in the future',
          });
        }
        if (createMsFromNow > 48 * 60 * 60 * 1000) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            scheduledFor: 'Scheduled time must be within 48 hours',
          });
        }
      }
      if (!paidQuoteRecovery) {
        await assertChannelAccepting(client, {
          restaurant,
          locationId: orderLocationId,
          location: orderLocation || null,
          channel: isInStore ? 'in_store' : 'online',
          inTransaction: true,
          evaluateAt: createEvaluateAt,
        });
      }
      if (!paidQuoteRecovery && !isInStore && !createEvaluateAt) {
        // Scheduled orders already passed the gate's scheduled-hours
        // check (and the F-11 validation below); only immediate
        // orders gate on hours right now.
        const hoursStatus = evaluateOperatingHours(
          orderOperatingHours, orderTimezone, new Date()
        );
        if (!hoursStatus.isOpen) {
          throw new AppError(
            hoursStatus.message || 'Restaurant is closed',
            409,
            'restaurant_closed',
            {
              hoursMessage: hoursStatus.message,
              hoursCode: hoursStatus.messageCode,
              hoursMessageParams: hoursStatus.messageParams,
              opensAt: hoursStatus.opensAt,
            }
          );
        }
      }

      // F-33: enforce a store/channel cap on accepted orders in a rolling
      // 15-minute window. A non-null store value overrides the restaurant
      // setting; zero explicitly disables the inherited cap. This runs while
      // the restaurant row lock is held so concurrent checkouts cannot both
      // slip under the limit.
      const pacingSettings = restaurant.settings && typeof restaurant.settings === 'object'
        ? restaurant.settings
        : {};
      const storePacingLimit = isInStore
        ? orderLocation?.in_store_order_pacing_max_per_15_min
        : orderLocation?.online_order_pacing_max_per_15_min;
      const inheritedPacingLimit = isInStore
        ? (pacingSettings.inStoreOrderPacingMaxPer15Min ?? pacingSettings.in_store_order_pacing_max_per_15_min)
        : (pacingSettings.onlineOrderPacingMaxPer15Min ?? pacingSettings.online_order_pacing_max_per_15_min);
      const pacingLimit = Math.max(0, Math.floor(Number(
        storePacingLimit === null || storePacingLimit === undefined ? inheritedPacingLimit : storePacingLimit
      ) || 0));
      if (!paidQuoteRecovery && pacingLimit > 0) {
        const channelSources = isInStore ? Array.from(IN_STORE_SOURCES) : ['mobile', 'web'];
        const { rows: [pacing] } = await client.query(
          `SELECT COUNT(*)::int AS accepted_count, MIN(created_at) AS oldest_at
             FROM food_orders
            WHERE restaurant_id = $1
              AND ($2::bigint IS NULL OR location_id = $2)
              AND created_at > NOW() - INTERVAL '15 minutes'
              AND status NOT IN ('cancelled')
              AND order_source = ANY($3::text[])`,
          [restaurantId, orderLocationId, channelSources]
        );
        if (Number(pacing?.accepted_count || 0) >= pacingLimit) {
          const oldestAt = pacing?.oldest_at ? new Date(pacing.oldest_at).getTime() : NaN;
          const retryAfterSeconds = Number.isFinite(oldestAt)
            ? Math.max(1, Math.ceil((oldestAt + 15 * 60 * 1000 - Date.now()) / 1000))
            : 900;
          throw new AppError(
            'This restaurant is at its order capacity for the moment. Please try again shortly.',
            429,
            'order_pacing_limit_reached',
            { limit: pacingLimit, windowMinutes: 15, retryAfterSeconds, locationId: orderLocationId, channel: isInStore ? 'in_store' : 'online' }
          );
        }
      }

      const ids = items.map((item) => parsePositiveInt(item.menuItemId || item.menu_item_id)).filter(Boolean);
      const { rows: menuRows } = await client.query(
        `SELECT fmi.id, fmi.name, fmi.price_cents, fmi.currency_code, fmi.is_available,
                fmi.manual_available, fmi.inventory_available, fmi.inventory_availability_state,
                fmi.allergens, fmi.tax_rate_bps, fmi.tax_exempt, fmi.tax_category,
                fmi.availability_schedule, ${storeMenu.overrideSql('fmi', '$3')},
                fmc.name AS category_name,
                COALESCE((
                  SELECT jsonb_agg(
                    jsonb_build_object(
                      'id', mg.id,
                      'name', mg.name,
                      'min_select', mg.min_select,
                      'max_select', mg.max_select,
                      'is_required', mg.is_required,
                      'options', COALESCE((
                        SELECT jsonb_agg(
                          jsonb_build_object(
                            'id', fm.id,
                            'name', fm.name,
                            'price_delta_cents', fm.price_delta_cents,
                            'is_available', fm.is_available
                          ) ORDER BY fm.sort_order, fm.id
                        )
                        FROM food_modifiers fm
                        WHERE fm.modifier_group_id = mg.id
                      ), '[]'::jsonb)
                    ) ORDER BY mg.sort_order, mg.id
                  )
                  FROM food_modifier_groups mg
                  WHERE mg.restaurant_id = fmi.restaurant_id
                    AND mg.menu_item_id = fmi.id
                ), '[]'::jsonb) AS modifier_groups
           FROM food_menu_items fmi
           LEFT JOIN food_menu_categories fmc ON fmc.id = fmi.category_id
          WHERE fmi.restaurant_id = $1
            AND fmi.id = ANY($2::bigint[])
            AND fmi.publication_status = 'published'
            AND fmi.archived_at IS NULL`,
        [restaurantId, ids, orderLocationId]
      );
      const menuById = new Map(menuRows.map((row) => [Number(row.id), storeMenu.applyOverride(row)]));

      const allergenExclusions = normalizeAllergenExclusions(
        req.body.allergenExclusions ?? req.body.allergen_exclusions
      );
      const normalizedItems = items.map((item, index) => {
        const menuItemId = parsePositiveInt(item.menuItemId || item.menu_item_id);
        const menuItem = menuById.get(menuItemId);
        if (!menuItem || !menuItem.is_available) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            [`items.${index}.menuItemId`]: 'Menu item is unavailable',
          });
        }
        if (menuItemHasExcludedAllergen(menuItem, allergenExclusions)) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            [`items.${index}.menuItemId`]: 'Menu item contains an excluded allergen',
          });
        }
        const quantity = Math.min(parsePositiveInt(item.quantity, 1), 99);
        const modifiers = resolveOrderItemModifiers(menuItem, item, index);
        const modifierTotal = modifiers.reduce((sum, modifier) => sum + Number(modifier.price_delta_cents || 0), 0);
        const lineTotal = (Number(menuItem.price_cents) + modifierTotal) * quantity;
        return {
          menuItem,
          quantity,
          modifiers,
          modifierTotal,
          lineTotal,
          specialInstructions: normalizeString(item.specialInstructions || item.special_instructions, 500),
        };
      });

      const subtotal = normalizedItems.reduce((sum, item) => sum + item.lineTotal, 0);
      const fulfillmentType = normalizeString(req.body.fulfillmentType || req.body.fulfillment_type, 24) || 'pickup';
      const orderSource = normalizeString(req.body.orderSource || req.body.order_source, 24) || 'mobile';
      if (!VALID_FULFILLMENT.has(fulfillmentType)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { fulfillmentType: 'Unsupported fulfillment type' });
      }
      const { slot: deliverySlot, offsetMinutes: deliverySlotOffsetMinutes } = normalizeDeliverySlot(
        req.body.deliverySlot ?? req.body.delivery_slot
      );
      // Checkout fields: order-level kitchen notes, a scheduled-fulfillment
      // time for "later" slots, and the optional pickup contact. Persisted to
      // dedicated food_orders columns (migration 676) and mirrored into
      // metadata for the client/POS payloads.
      const kitchenNotes = normalizeString(req.body.kitchenNotes || req.body.kitchen_notes, 1000);
      let scheduledFor = null;
      const rawScheduledFor = req.body.scheduledFor ?? req.body.scheduled_for;
      if (rawScheduledFor !== undefined && rawScheduledFor !== null && rawScheduledFor !== '') {
        const parsed = new Date(rawScheduledFor);
        if (Number.isNaN(parsed.getTime())) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            scheduledFor: 'Invalid scheduled fulfillment time',
          });
        }
        const msFromNow = parsed.getTime() - Date.now();
        if (!paidQuoteRecovery && msFromNow <= 0) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            scheduledFor: 'Scheduled time must be in the future',
          });
        }
        if (msFromNow > 48 * 60 * 60 * 1000) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            scheduledFor: 'Scheduled time must be within 48 hours',
          });
        }
        scheduledFor = parsed.toISOString();
      }
      if (!paidQuoteRecovery && scheduledFor) {
        // F-11: a scheduled order must land inside operating hours; until
        // now any future time within 48h was accepted, including 3 AM for a
        // lunch-only kitchen.
        const scheduledHours = evaluateOperatingHours(
          orderOperatingHours,
          orderTimezone,
          new Date(scheduledFor)
        );
        if (!scheduledHours.isOpen) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            scheduledFor: 'The restaurant is closed at the scheduled time',
          });
        }
      }
      // Items 369, 370, 393: holiday hours, pickup slot quotas, emergency closures.
      if (!paidQuoteRecovery) {
        await require('../services/restaurantPersona/ownerService').assertOrderAllowed(client, { restaurantId, locationId: orderLocationId, scheduledFor, timezone: orderTimezone });
      }
      // F-11: daypart enforcement at the fulfillment instant (the scheduled
      // time for later orders, otherwise now), mirroring quoteOrder.
      const daypartInstant = scheduledFor ? new Date(scheduledFor) : new Date();
      normalizedItems.forEach((entry, index) => {
        if (!isItemAvailableAt(entry.menuItem, daypartInstant, orderTimezone)) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            [`items.${index}.menuItemId`]: 'Menu item is not available at this time of day',
          });
        }
      });
      const pickupContactName = normalizeString(
        req.body.pickupContactName || req.body.pickup_contact_name,
        120
      );
      const pickupContactPhone = normalizeString(
        req.body.pickupContactPhone || req.body.pickup_contact_phone,
        40
      );
      const pickupContact = (pickupContactName || pickupContactPhone)
        ? {
          ...(pickupContactName ? { name: pickupContactName } : {}),
          ...(pickupContactPhone ? { phone: pickupContactPhone } : {}),
        }
        : null;
      const minimumOrderCents = Math.max(0, Number(restaurant.minimum_order_cents || 0) || 0);
      if (minimumOrderCents > 0 && subtotal < minimumOrderCents) {
        throw new AppError(
          'This order does not meet the restaurant minimum',
          400,
          'minimum_order_not_met',
          { minimumOrderCents, subtotalCents: subtotal }
        );
      }
      const restaurantFulfillmentModes = Array.isArray(restaurant.fulfillment_modes) && restaurant.fulfillment_modes.length
        ? restaurant.fulfillment_modes
        : ['pickup'];
      if (!restaurantFulfillmentModes.includes(fulfillmentType)) {
        throw new AppError('This fulfillment mode is not available', 409, 'fulfillment_mode_unavailable');
      }
      if (!VALID_ORDER_SOURCES.has(orderSource)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { orderSource: 'Unsupported order source' });
      }
      const restaurantSettings = restaurant.settings && typeof restaurant.settings === 'object' ? restaurant.settings : {};
      const requireGuestNameForPickup = normalizeBoolean(
        restaurantSettings.requireGuestNameForPickup ?? restaurantSettings.require_guest_name_for_pickup,
        true
      );
      const requireContactForUpdates = normalizeBoolean(
        restaurantSettings.requireContactForUpdates ?? restaurantSettings.require_contact_for_updates,
        false
      );
      const externalPaymentEnabled = normalizeBoolean(
        restaurantSettings.externalPaymentEnabled ?? restaurantSettings.external_payment_enabled,
        false
      );
      const requireExternalPaymentProof = normalizeBoolean(
        restaurantSettings.requireExternalPaymentProof ?? restaurantSettings.require_external_payment_proof,
        false
      );
      const externalPaymentSubmission = normalizeFoodExternalPaymentSubmission(
        req.body.externalPayment
          || req.body.external_payment
          || req.body.paymentProof
          || req.body.payment_proof
          || req.body.metadata?.externalPayment
          || req.body.metadata?.paymentProof
      );
      const guestPickupOrder = !req.user?.id && fulfillmentType === 'pickup' && !isInStore;
      const resolvedGuestName = normalizeString(req.body.guestName || req.body.guest_name, 140);
      const resolvedGuestPhone = normalizeString(req.body.guestPhone || req.body.guest_phone, 40);
      const resolvedGuestEmail = normalizeString(req.body.guestEmail || req.body.guest_email, 255);
      if (guestPickupOrder && requireGuestNameForPickup && !resolvedGuestName) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          guestName: 'Guest name is required for pickup orders',
        });
      }
      if (!req.user?.id && requireContactForUpdates && !resolvedGuestPhone && !resolvedGuestEmail) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          guestContact: 'Provide a phone number or email for order updates',
        });
      }
      if (
        paymentContract.canonical === 'direct_payment'
        && requireExternalPaymentProof
        && !(
          externalPaymentSubmission?.attachmentUrl
          || externalPaymentSubmission?.reference
          || externalPaymentSubmission?.note
        )
      ) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          externalPayment: 'Attach proof of payment or include a confirmation number before submitting the order',
        });
      }

      let deliveryAddress = null;
      let deliveryFeeCents = 0;
      if (fulfillmentType === 'delivery') {
        deliveryAddress = normalizeDeliveryAddress(req.body.deliveryAddress || req.body.delivery_address);
        assertValidDeliveryAddress(deliveryAddress, restaurant);
        const deliveryRadiusMeters = resolveDeliveryRadiusMeters(restaurant);
        if (deliveryRadiusMeters) {
          if (![restaurant.latitude, restaurant.longitude, deliveryAddress.lat, deliveryAddress.lng]
            .every(isPresentCoordinate)) {
            throw new AppError('Delivery coordinates are required to verify the delivery area', 400, 'delivery_coordinates_required');
          }
          const deliveryDistanceMeters = distanceMeters(
            Number(restaurant.latitude),
            Number(restaurant.longitude),
            Number(deliveryAddress.lat),
            Number(deliveryAddress.lng)
          );
          if (deliveryDistanceMeters > deliveryRadiusMeters) {
            throw new AppError('Delivery address is outside this restaurant\'s delivery area', 409, 'outside_delivery_area', {
              deliveryDistanceMeters: Math.round(deliveryDistanceMeters),
              deliveryRadiusMeters,
            });
          }
          deliveryAddress.distanceMeters = Math.round(deliveryDistanceMeters);
        }
        deliveryFeeCents = resolveDeliveryFeeCents(restaurant);
      }

      const tip = parseTipCents(req.body.tipCents ?? req.body.tip_cents ?? 0, subtotal, 'tipCents');
      // As with quoteOrder, only a promotion or loyalty redemption may set a
      // discount. Client-provided discount amounts are not authoritative.
      let discount = 0;
      const discountCode = normalizeString(req.body.discountCode || req.body.discount_code, 40);
      let discountLabel = normalizeString(req.body.discountLabel || req.body.discount_label, 120);
      let promotionId = null;
      let discountSourceMetadata = null;
      if (discountCode) {
        const promoResult = await resolveFoodPromotionDiscount(client, restaurantId, discountCode, subtotal,
          { userId: req.user?.id || null, currency: normalizeCurrency(restaurant.currency_code) });
        if (promoResult.discountCents > 0) {
          discount = promoResult.discountCents;
          discountLabel = promoResult.metadata?.label || discountLabel;
          promotionId = promoResult.promotionId;
          discountSourceMetadata = promoResult.metadata;
        }
      }

      let loyaltyPointsRedeemed = 0;
      let loyaltyRedemption = null;
      let loyaltyAccountId = null;
      const requestedLoyaltyPoints = parsePositiveInt(
        req.body.loyaltyPointsToRedeem ?? req.body.loyalty_points_to_redeem,
        0
      ) || 0;
      if (requestedLoyaltyPoints > 0 && req.user?.id) {
        const loyaltyResult = await resolveFoodLoyaltyRedemption(
          client,
          restaurantId,
          req.user.id,
          subtotal,
          discount,
          requestedLoyaltyPoints
        );
        if (loyaltyResult.discountCents > 0) {
          loyaltyPointsRedeemed = loyaltyResult.pointsRedeemed;
          loyaltyRedemption = loyaltyResult.metadata;
          loyaltyAccountId = loyaltyResult.accountId;
          discount += loyaltyResult.discountCents;
          if (!discountLabel) discountLabel = loyaltyResult.metadata?.label || null;
        }
      }

      const taxableSubtotal = Math.max(0, subtotal - discount);
      const taxRateBps = Math.max(0, Math.min(10000, Number(restaurant.tax_rate_bps || 0)));
      const serviceFeeBps = Math.max(0, Math.min(10000, Number(restaurant.service_fee_bps || 0)));
      const serviceFeeCents = Math.round(taxableSubtotal * serviceFeeBps / 10000);
      // F-19: chain-grade tax (per-store rules, VAT/GST inclusive mode,
      // fee taxability, per-item rates). Online checkout never marks an
      // order tax-exempt; that override is manager-only on the POS path.
      const taxPolicy = await resolveStoreTaxPolicyForOrder(client, {
        restaurantId,
        locationRow: orderLocation,
        restaurantRow: restaurant,
      });
      const orderTax = computeOrderTax({
        lines: normalizedItems.map((item) => ({
          menuItemId: item.menuItem.id,
          lineTotalCents: item.lineTotal,
          taxRateBps: item.menuItem.tax_rate_bps,
          taxCategory: item.menuItem.tax_category || null,
          taxExempt: item.menuItem.tax_exempt === true,
        })),
        discountCents: discount,
        policy: taxPolicy,
        serviceFeeCents,
        deliveryFeeCents,
      });
      const tax = orderTax.totalTaxCents;
      const total = orderTotalWithTax({
        taxableSubtotalCents: taxableSubtotal,
        tipCents: tip,
        serviceFeeCents,
        deliveryFeeCents,
        tax: orderTax,
      });
      const screenFingerprint=normalizedItems.map(i=>({id:String(i.menuItem.id),name:i.menuItem.name,price:Number(i.menuItem.price_cents),modifiers:i.modifiers.map(m=>({id:String(m.id),name:m.name,price:Number(m.price_delta_cents)})).sort((a,b)=>a.id.localeCompare(b.id))}));
      if(req.screenExpectedFingerprint&&JSON.stringify(req.screenExpectedFingerprint)!==JSON.stringify(screenFingerprint))throw new AppError('Menu changed; review your items again',409,'screen_price_conflict');
      if(req.screenExpectedTotal!==undefined&&req.screenExpectedTotal!==total)throw new AppError('Price changed; review the current total',409,'screen_price_conflict',{currentTotalCents:total});
      if(req.screenTicket){
        const approved=req.screenApprovedTotal;
        const expected=approved===undefined?Number(req.screenTicket.expected_total_cents):Number(approved);
        const fingerprint=screenFingerprint;
        if(approved!==undefined&&(!req.screenApprovedFingerprint||JSON.stringify(req.screenApprovedFingerprint)!==JSON.stringify(fingerprint)))throw new AppError('Menu changed since review; review again',409,'screen_price_conflict');
        if(!Number.isSafeInteger(expected)||expected!==total||(approved===undefined&&req.screenTicket.payload.menuFingerprint&&JSON.stringify(req.screenTicket.payload.menuFingerprint)!==JSON.stringify(fingerprint)))throw new AppError('Review the updated menu and total before accepting',409,'screen_price_conflict',{currentTotalCents:total});
      }

      // Bonus tender (slice D): default-on, opt-out in the UI,
      // capped server-side by spendable balance and total. Only
      // modes whose settlement can be topped up verifiably offer
      // it: oxsteed_credit and restaurant_credit settle in full
      // via a treasury top-up inside this transaction, pay_now via
      // a platform transfer once paid, card via the reserve bound
      // at intent creation. pay_at_restaurant / direct_payment /
      // guest / kiosk / impersonated never tender (D-2235).
      const bonusTender = require('../services/bonusTenderService');
      const bonusCurrency = normalizeCurrency(restaurant.currency_code);
      let bonusPaidMinor = 0;
      let bonusQuoteMinor = 0;
      const bonusEligibleMode = ['oxsteed_credit', 'pay_now'].includes(paymentContract.canonical)
        || (paymentContract.canonical === 'restaurant_credit' && Boolean(req.user?.id));
      if (bonusEligibleMode && req.user?.id && !req.isImpersonated && !kioskCheckout && total > 0) {
        const quote = await bonusTender.quoteBonusTender({
          userId: req.user.id, currencyCode: bonusCurrency, totalMinor: total,
          vertical: 'food', body: req.body,
          minChargeMinor: paymentContract.canonical === 'pay_now' ? 50 : 0,
          context: paymentContract.canonical === 'pay_at_restaurant' ? 'food_pay_at_restaurant'
            : paymentContract.canonical === 'direct_payment' ? 'food_direct_payment'
              : req.isImpersonated ? 'impersonated_session'
                : kioskCheckout ? 'kiosk_checkout' : null,
        });
        bonusQuoteMinor = quote.bonusMinor;
      }

      const shouldDebitWalletImmediately = paymentContract.canonical === 'restaurant_credit' && Boolean(req.user?.id);
      const shouldDebitOxsteedCreditImmediately = paymentContract.canonical === 'oxsteed_credit' && Boolean(req.user?.id);
      const initialPaymentStatus = ['restaurant_credit', 'oxsteed_credit'].includes(paymentContract.canonical)
        ? ((shouldDebitWalletImmediately || shouldDebitOxsteedCreditImmediately) ? 'paid' : 'requires_payment')
        : (paymentContract.canonical === 'pay_now' ? 'requires_payment' : (paymentContract.canonical === 'card' ? 'paid' : 'unpaid'));

      // Card payments (Stripe Elements): the client confirms a PaymentIntent
      // created by POST /api/food/card-payment/intent and submits its id
      // here. Never trust the client's word that payment succeeded: re-fetch
      // the intent from Stripe and fail closed on any mismatch. Anything
      // other than a succeeded intent for exactly this order total fails with
      // 402 and no order is created.
      let cardPaymentIntentId = null;
      let cardQuoteId = null;
      // D-2227: the platform fee actually charged, read back from the
      // verified PaymentIntent (never recomputed from env, which may
      // have changed since the intent was created). Other modes
      // charge no platform fee and stamp 0 below.
      let cardApplicationFeeCents = null;
      if (paymentContract.canonical === 'card') {
        if (!hasRestaurantStripeCheckout()) {
          throw new AppError('Stripe payments are not configured', 503, 'stripe_not_configured');
        }
        cardPaymentIntentId = normalizeString(
          req.body.stripePaymentIntentId || req.body.stripe_payment_intent_id,
          255
        );
        if (!cardPaymentIntentId) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            stripePaymentIntentId: 'A confirmed card payment is required',
          });
        }
        let paymentIntent;
        try {
          // Destination charges live on the platform account.
          paymentIntent = await stripe.paymentIntents.retrieve(cardPaymentIntentId);
        } catch (err) {
          throw new AppError('The card payment could not be verified', 402, 'card_payment_unverifiable');
        }
        const destinationAccountId = normalizeString(paymentIntent.transfer_data?.destination, 255);
        if (destinationAccountId !== stripeStatus.accountId) {
          throw new AppError('The card payment does not belong to this restaurant', 402, 'card_payment_account_mismatch');
        }
        // Bonus binding from intent creation: the charge carried
        // only the cash remainder, so verify against total minus
        // the reserved bonus, and the gross the reserve was quoted
        // on must still be this order's total.
        const { rows: bindingRows } = await client.query(
          `SELECT id, customer_id, idempotency_key, status,
                  gross_amount_cents, bonus_paid_minor, amount_cents, quote_id
             FROM food_card_payment_intents
            WHERE restaurant_id = $1 AND stripe_payment_intent_id = $2
            ORDER BY id LIMIT 1 FOR UPDATE`,
          [restaurantId, cardPaymentIntentId]
        );
        const binding = bindingRows[0] || null;
        cardQuoteId = binding?.quote_id ? String(binding.quote_id) : null;
        bonusPaidMinor = Math.max(0, Number(binding?.bonus_paid_minor) || 0);
        if (bonusPaidMinor > 0) {
          // HIGH4: the reduced charge is only honest while the
          // bonus reserve is still fully held for this customer.
          // A reserve already restored (stale-intent sweep, intent
          // failure) or bound to someone else must not discount
          // this order a second time; fail closed and let the
          // customer start checkout again (the card charge itself
          // is refundable through support, never double-counted).
          if (!binding || binding.status !== 'created'
            || !binding.customer_id
            || String(binding.customer_id) !== String(req.user?.id || '')) {
            throw new AppError('The bonus reserve for this card payment is no longer held; start checkout again', 409, 'bonus_reserve_restored');
          }
          const { rows: allocRows } = await client.query(
            `SELECT amount_minor, restored_minor
               FROM credit_bonus_spend_allocations
              WHERE user_id = $1 AND reference_type = 'food_card_intent'
                AND reference_id = $2
              ORDER BY id FOR UPDATE`,
            [binding.customer_id, `${restaurantId}:${binding.idempotency_key}`]
          );
          const unrestoredMinor = allocRows.reduce(
            (sum, a) => sum + Number(a.amount_minor) - Number(a.restored_minor), 0);
          if (unrestoredMinor !== bonusPaidMinor) {
            throw new AppError('The bonus reserve for this card payment is no longer held; start checkout again', 409, 'bonus_reserve_restored');
          }
        }
        if (binding?.gross_amount_cents != null && Number(binding.gross_amount_cents) !== total) {
          throw new AppError('The card payment amount does not match the order total', 402, 'card_payment_amount_mismatch');
        }
        if (Number(paymentIntent.amount) !== total - bonusPaidMinor) {
          throw new AppError('The card payment amount does not match the order total', 402, 'card_payment_amount_mismatch');
        }
        if (String(paymentIntent.currency || '').toUpperCase() !== normalizeCurrency(restaurant.currency_code)) {
          throw new AppError('The card payment currency does not match the restaurant currency', 402, 'card_payment_currency_mismatch');
        }
        if (paymentIntent.status !== 'succeeded') {
          throw new AppError('The card payment has not succeeded', 402, 'card_payment_not_succeeded');
        }
        const verifiedFee = Number(paymentIntent.application_fee_amount ?? 0);
        if (!Number.isSafeInteger(verifiedFee) || verifiedFee < 0 || verifiedFee > total) {
          throw new AppError('The card payment fee could not be verified', 402, 'card_payment_fee_unverifiable');
        }
        cardApplicationFeeCents = verifiedFee;
        const { rows: intentUsedRows } = await client.query(
          `SELECT id FROM food_orders WHERE stripe_payment_intent_id = $1 LIMIT 1`,
          [cardPaymentIntentId]
        );
        if (intentUsedRows[0]) {
          throw new AppError('This card payment has already been used for an order', 402, 'card_payment_already_used');
        }
      }

      // Persisted-quote consumption: the order must be the cart the
      // quote priced, at the quoted total. Card orders derive the
      // quote from the intent binding when the client lost it; a
      // mismatched client quoteId fails closed. Expiry never strands
      // a paid leg (payment_started quotes stay consumable), while an
      // unpaid expired quote must be re-quoted before money moves.
      const effectiveQuoteId = requestedQuoteId || cardQuoteId;
      if (requestedQuoteId && cardQuoteId && requestedQuoteId !== cardQuoteId) {
        throw new AppError('This card payment belongs to a different quote', 409, 'food_quote_request_mismatch', {
          quoteId: requestedQuoteId,
        });
      }
      let consumedQuote = null;
      if (effectiveQuoteId) {
        consumedQuote = await orderQuotes.loadQuote(client, effectiveQuoteId, { forUpdate: true });
        const orderFingerprint = orderQuotes.quoteRequestFingerprint({
          restaurantId,
          locationId: orderLocationId,
          fulfillmentType,
          orderSource,
          items,
          tipCents: tip,
          discountCode,
          loyaltyPoints: requestedLoyaltyPoints,
          scheduledFor,
          deliveryAddress,
        });
        orderQuotes.assertQuoteBinding(consumedQuote, {
          restaurantId,
          customerId: orderCustomerId,
          totalCents: total,
          currencyCode: normalizeCurrency(restaurant.currency_code),
          requestFingerprint: orderFingerprint,
          allowExpired: paymentContract.canonical === 'card',
        });
        if (paymentContract.canonical === 'card' && consumedQuote.payment_intent_id
          && consumedQuote.payment_intent_id !== cardPaymentIntentId) {
          throw new AppError('This quote was paid with a different card payment', 409, 'food_quote_request_mismatch', {
            quoteId: effectiveQuoteId,
          });
        }
      }

      const trackingToken = createTrackingToken();
      const trackingTokenHash = hashTrackingToken(trackingToken);
      const discountMetadata = discount > 0
        ? {
          code: discountCode,
          label: discountLabel,
          amountCents: discount,
          ...(discountSourceMetadata || {}),
          ...(promotionId ? { promotionId } : {}),
          ...(loyaltyRedemption ? { loyaltyRedemption } : {}),
        }
        : null;
      const metadata = req.body.metadata && typeof req.body.metadata === 'object'
        ? {
          // HIGH2: server-owned counters/stamps never come from the client.
          ...stripReservedFoodOrderMetadata(req.body.metadata),
          trackingToken: trackingTokenHash,
          tracking_token: trackingTokenHash,
          paymentMode,
          payment_mode: paymentMode,
          ...(allergenExclusions.length ? { allergenExclusions } : {}),
          restaurantPaymentMode: paymentContract.canonical,
          paymentContract: {
            mode: paymentContract.canonical,
            legacyMode: paymentMode,
            collection: paymentContract.canonical,
          },
          ...(clientOrderId ? { clientOrderId } : {}),
          ...(clientOrderId ? {
            idempotency: {
              scope: 'food_order',
              version: 2,
              requestFingerprint: idempotencyFingerprint,
            },
          } : {}),
          ...(discountMetadata ? { posDiscount: discountMetadata, promotion: discountMetadata } : {}),
          ...(loyaltyRedemption ? { loyaltyRedemption } : {}),
          ...(deliveryAddress ? { deliveryAddress, deliveryFeeCents } : {}),
          ...(deliverySlot ? { deliverySlot } : {}),
          ...(kitchenNotes ? { kitchenNotes } : {}),
          ...(scheduledFor ? { scheduledFor } : {}),
          ...(pickupContact ? { pickupContact } : {}),
          ...(cardPaymentIntentId ? { cardPaymentIntentId } : {}),
          ...(effectiveQuoteId ? { quoteId: effectiveQuoteId } : {}),
          pricing: { taxRateBps, taxInclusive: taxPolicy.taxInclusive, taxJurisdiction: restaurant.tax_jurisdiction || null, serviceFeeBps, taxCents: tax, taxBreakdown: orderTax.breakdown, serviceFeeCents },
          ...(paymentContract.canonical === 'direct_payment' || externalPaymentSubmission ? {
            externalPayment: {
              enabled: externalPaymentEnabled,
              requiresProof: requireExternalPaymentProof,
              label: normalizeString(
                restaurantSettings.externalPaymentLabel ?? restaurantSettings.external_payment_label,
                120
              ),
              handle: normalizeString(
                restaurantSettings.externalPaymentHandle ?? restaurantSettings.external_payment_handle,
                120
              ),
              instructions: normalizeString(
                restaurantSettings.externalPaymentInstructions ?? restaurantSettings.external_payment_instructions,
                2000
              ),
              referenceHint: normalizeString(
                restaurantSettings.externalPaymentReferenceHint ?? restaurantSettings.external_payment_reference_hint,
                255
              ),
              qrUrl: storefrontImages.publicUrl(storefrontImages.qrValue(restaurantSettings), restaurant, 'qr'),
              submission: externalPaymentSubmission,
            },
          } : {}),
        }
        : {
          trackingToken,
          paymentMode,
          payment_mode: paymentMode,
          ...(allergenExclusions.length ? { allergenExclusions } : {}),
          restaurantPaymentMode: paymentContract.canonical,
          paymentContract: {
            mode: paymentContract.canonical,
            legacyMode: paymentMode,
            collection: paymentContract.canonical,
          },
          ...(clientOrderId ? { clientOrderId } : {}),
          ...(clientOrderId ? {
            idempotency: {
              scope: 'food_order',
              version: 2,
              requestFingerprint: idempotencyFingerprint,
            },
          } : {}),
          ...(discountMetadata ? { posDiscount: discountMetadata, promotion: discountMetadata } : {}),
          ...(loyaltyRedemption ? { loyaltyRedemption } : {}),
          ...(deliveryAddress ? { deliveryAddress, deliveryFeeCents } : {}),
          ...(deliverySlot ? { deliverySlot } : {}),
          ...(kitchenNotes ? { kitchenNotes } : {}),
          ...(scheduledFor ? { scheduledFor } : {}),
          ...(pickupContact ? { pickupContact } : {}),
          ...(cardPaymentIntentId ? { cardPaymentIntentId } : {}),
          ...(effectiveQuoteId ? { quoteId: effectiveQuoteId } : {}),
          pricing: { taxRateBps, taxInclusive: taxPolicy.taxInclusive, taxJurisdiction: restaurant.tax_jurisdiction || null, taxBreakdown: orderTax.breakdown, serviceFeeBps, taxCents: tax, serviceFeeCents },
          ...(paymentContract.canonical === 'direct_payment' || externalPaymentSubmission ? {
            externalPayment: {
              enabled: externalPaymentEnabled,
              requiresProof: requireExternalPaymentProof,
              label: normalizeString(
                restaurantSettings.externalPaymentLabel ?? restaurantSettings.external_payment_label,
                120
              ),
              handle: normalizeString(
                restaurantSettings.externalPaymentHandle ?? restaurantSettings.external_payment_handle,
                120
              ),
              instructions: normalizeString(
                restaurantSettings.externalPaymentInstructions ?? restaurantSettings.external_payment_instructions,
                2000
              ),
              referenceHint: normalizeString(
                restaurantSettings.externalPaymentReferenceHint ?? restaurantSettings.external_payment_reference_hint,
                255
              ),
              qrUrl: storefrontImages.publicUrl(storefrontImages.qrValue(restaurantSettings), restaurant, 'qr'),
              submission: externalPaymentSubmission,
            },
          } : {}),
        };

      if (kioskCheckout) metadata.creditKioskDeviceId = String(kioskCheckout.deviceId);
      // D-2227 commission persistence: card stamps the verified
      // application fee; every other mode stamps 0 with its reason
      // (hosted pay_now and Credit modes charge no platform fee,
      // cash modes settle off platform). Legacy orders stay NULL.
      const platformFeeCents = paymentContract.canonical === 'card'
        ? cardApplicationFeeCents : 0;
      metadata.platformFee = {
        cents: platformFeeCents,
        reason: paymentContract.canonical === 'card'
          ? 'card_application_fee'
          : paymentContract.canonical === 'pay_now'
            ? 'hosted_checkout_no_application_fee'
            : ['restaurant_credit', 'oxsteed_credit'].includes(paymentContract.canonical)
              ? 'credit_no_platform_commission'
              : 'cash_off_platform',
      };

      // Short locked critical section (F-18): every network call above
      // (Stripe verification) is complete, so the restaurant row lock is
      // taken only now and held only for database work. It serializes this
      // recheck + insert pair against other creators for the restaurant,
      // so a concurrent duplicate of this idempotency key replays cleanly
      // instead of failing on the unique index. Queue numbers come from
      // the atomic per-day counter and no longer need this lock.
      await client.query(
        `SELECT id FROM food_restaurants WHERE id = $1 FOR UPDATE`,
        [restaurantId]
      );
      if (clientOrderId) {
        const existingOrder = await findExistingFoodOrderForIdempotency(client, {
          restaurantId,
          customerId: orderCustomerId,
          clientOrderId,
          kioskCheckout,
          screenKioskOrder,
          fingerprint: idempotencyFingerprint,
        });
        if (existingOrder) {
          storeMenu.pinnedLocation(existingOrder.location_id, req.screenLocationId);
          const existing = existingOrder;
          if (req.screenTicket) {
            if (String(existing.location_id || '') !== String(req.screenTicket.location_id || '')) throw new AppError('Existing order belongs to another location', 409, 'screen_location_mismatch');
            await client.query("UPDATE restaurant_screen_tickets SET status='accepted',order_id=$2,conflict_code=NULL,updated_at=NOW() WHERE id=$1", [req.screenTicket.id, existing.id]);
          }
          return {
            order: existing,
            restaurant,
            trackingToken: existing.metadata?.trackingToken || existing.metadata?.tracking_token || null,
            replayed: true,
          };
        }
      }
      if (cardPaymentIntentId) {
        // Security review F-13: one succeeded card PaymentIntent pays for
        // exactly one order. The "already used" probe above runs before this
        // lock, so N parallel submissions of the same intent all passed it
        // during the Stripe retrieve window. Re-check under the restaurant
        // lock (every creator for this restaurant serializes here, and the
        // intent's destination is this restaurant), lock the intent's own
        // record, and require that the intent was minted by this checkout
        // flow for this restaurant and, when it was minted for a signed-in
        // customer, for this same customer. The partial unique index
        // uq_food_orders_stripe_payment_intent is the database backstop.
        const { rows: [intentRecord] } = await client.query(
          `SELECT id, customer_id
             FROM food_card_payment_intents
            WHERE restaurant_id = $1 AND stripe_payment_intent_id = $2
            ORDER BY id
            LIMIT 1
            FOR UPDATE`,
          [restaurantId, cardPaymentIntentId]
        );
        if (!intentRecord) {
          throw new AppError('The card payment was not started for this restaurant', 402, 'card_payment_not_recognized');
        }
        if (intentRecord.customer_id && String(intentRecord.customer_id) !== String(orderCustomerId || '')) {
          throw new AppError('The card payment belongs to a different customer', 402, 'card_payment_customer_mismatch');
        }
        const { rows: lockedUse } = await client.query(
          `SELECT id FROM food_orders WHERE stripe_payment_intent_id = $1 LIMIT 1`,
          [cardPaymentIntentId]
        );
        if (lockedUse[0]) {
          throw new AppError('This card payment has already been used for an order', 402, 'card_payment_already_used');
        }
      }
      const queueNumber = await nextQueueNumber(client, restaurantId, orderTimezone, new Date(), orderLocationId);

      // F-33: the promised time includes the automatic load extension.
      // A plain COUNT inside the transaction: no network, no extra lock.
      const autoPrepExtension = await computeAutoPrepExtensionMinutes(client, {
        restaurantId,
        locationId: orderLocationId,
      });

      const { rows: [created] } = await client.query(
        `INSERT INTO food_orders
           (restaurant_id, business_id, customer_id, guest_name, guest_phone, guest_email,
            order_source, fulfillment_type, payment_status, subtotal_cents, tax_cents,
            service_fee_cents, delivery_fee_cents, tax_rate_bps, service_fee_bps,
            tip_cents, discount_cents, total_cents, currency_code, table_label,
            queue_number, promised_at, notes, metadata,
            kitchen_notes, pickup_contact_name, pickup_contact_phone, scheduled_for,
            stripe_payment_intent_id, location_id, tax_rule_snapshot, platform_fee_cents)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW() + ($22 || ' minutes')::interval,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32)
         RETURNING *`,
        [
          restaurantId,
          restaurant.business_id,
          orderCustomerId || null,
          resolvedGuestName,
          resolvedGuestPhone,
          resolvedGuestEmail,
          orderSource,
          fulfillmentType,
          initialPaymentStatus,
          subtotal,
          tax,
          serviceFeeCents,
          deliveryFeeCents,
          taxRateBps,
          serviceFeeBps,
          tip,
          discount,
          total,
          normalizeCurrency(restaurant.currency_code),
          normalizeString(req.body.tableLabel || req.body.table_label, 80),
          queueNumber,
          Math.max(0, parseNonNegativeInt(restaurant.prep_time_min, 15))
            + Math.max(0, parseNonNegativeInt(restaurant.prep_time_extension_min, 0))
            + autoPrepExtension.extensionMin
            + deliverySlotOffsetMinutes,
          normalizeString(req.body.notes, 1000),
          metadata,
          kitchenNotes,
          pickupContactName,
          pickupContactPhone,
          scheduledFor,
          cardPaymentIntentId,
          orderLocationId,
          JSON.stringify(orderTax.snapshot),
          platformFeeCents,
        ]
      );


      if(req.screenTicket){
        const {rows:[scoped]}=await client.query('UPDATE food_orders SET location_id=$2 WHERE id=$1 RETURNING *',[created.id,req.screenTicket.location_id]);
        Object.assign(created,scoped);
        await client.query("UPDATE restaurant_screen_tickets SET status='accepted',order_id=$2,conflict_code=NULL,updated_at=NOW() WHERE id=$1",[req.screenTicket.id,created.id]);
      }

      // The order id is stamped onto the card PaymentIntent AFTER commit
      // (see below), not here: stamping inside the transaction held the
      // restaurant lock across a Stripe network call (F-18), and a stamp
      // failure rolled back an order whose card payment had already
      // succeeded. The intent id is stored on the order row itself, which
      // is the fallback webhook reconciliation already uses.

      if (consumedQuote) {
        const { rows: consumedRows } = await client.query(
          `UPDATE food_order_quotes
              SET status = 'consumed', consumed_order_id = $2,
                  consumed_at = NOW(), updated_at = NOW()
            WHERE id = $1 AND status IN ('active', 'payment_started')
            RETURNING id`,
          [effectiveQuoteId, created.id]
        );
        if (!consumedRows[0]) {
          throw new AppError('This order quote was already used', 409, 'food_quote_consumed', {
            quoteId: effectiveQuoteId,
          });
        }
      }

      const createdOrderItems = [];
      for (const normalized of normalizedItems) {
        const { rows: [orderItem] } = await client.query(
          `INSERT INTO food_order_items
             (order_id, menu_item_id, item_name, quantity, unit_price_cents,
              modifier_total_cents, line_total_cents, special_instructions)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id`,
          [
            created.id,
            normalized.menuItem.id,
            normalized.menuItem.name,
            normalized.quantity,
            normalized.menuItem.price_cents,
            normalized.modifierTotal,
            normalized.lineTotal,
            normalized.specialInstructions,
          ]
        );
        createdOrderItems.push({
          id: orderItem.id,
          menuItemId: normalized.menuItem.id,
          quantity: normalized.quantity,
          // Phase 6 (gap 14): modifier selections deplete inventory through
          // their own mappings (extra chicken depletes chicken).
          modifiers: normalized.modifiers.map((modifier) => ({ modifierId: modifier.id })),
        });
        for (const modifier of normalized.modifiers) {
          await client.query(
            `INSERT INTO food_order_item_modifiers
               (order_item_id, modifier_id, modifier_name, price_delta_cents)
             VALUES ($1,$2,$3,$4)`,
            [orderItem.id, modifier.id, modifier.name, modifier.price_delta_cents]
          );
        }
      }
      await reserveInventoryForOrder(client, {
        restaurantId,
        orderId: created.id,
        orderItems: createdOrderItems,
        locationId: created.location_id,
        reservationExpiresAt: paymentContract.canonical === 'pay_now'
          ? new Date(Date.now() + 30 * 60 * 1000)
          : null,
      });

      // Spend (or rebind the card reserve) and stamp the order.
      // The cash remainder below is what wallet/Credit actually
      // debit; the bonus portion settles via top-up so the
      // restaurant receives the full total either way.
      if (paymentContract.canonical === 'card' && bonusPaidMinor > 0) {
        const intentKey = normalizeString(
          req.body.cardIdempotencyKey || req.body.card_idempotency_key, 120);
        const { rows: intentRows } = await client.query(
          `SELECT idempotency_key FROM food_card_payment_intents
            WHERE restaurant_id = $1 AND stripe_payment_intent_id = $2
            ORDER BY id LIMIT 1`,
          [restaurantId, cardPaymentIntentId]
        );
        const reserveKey = intentRows[0]?.idempotency_key || intentKey;
        if (reserveKey) {
          await bonusTender.rebindBonusSpendReference(client, {
            userId: req.user.id,
            fromType: 'food_card_intent', fromId: `${restaurantId}:${reserveKey}`,
            toType: 'food_order', toId: String(created.id),
            expectedMinor: bonusPaidMinor,
          });
        }
      } else if (bonusQuoteMinor > 0) {
        const spent = await bonusTender.spendBonusTender({
          userId: req.user.id, currencyCode: bonusCurrency,
          amountMinor: bonusQuoteMinor,
          referenceType: 'food_order', referenceId: String(created.id),
        });
        bonusPaidMinor = spent.spentMinor;
        if (bonusPaidMinor > 0) {
          bonusSpent = { userId: req.user.id, currencyCode: bonusCurrency, orderId: created.id };
        }
      }
      const bonusCashCents = total - bonusPaidMinor;
      if (bonusPaidMinor > 0) {
        await client.query(
          `UPDATE food_orders
              SET bonus_paid_minor = $2, bonus_spend_reference = $3,
                  metadata = COALESCE(metadata, '{}'::jsonb)
                    || jsonb_build_object('bonusPaidMinor', $2::int),
                  updated_at = NOW()
            WHERE id = $1`,
          [created.id, bonusPaidMinor, `food_order/${created.id}`]
        );
        created.bonus_paid_minor = bonusPaidMinor;
        created.bonus_spend_reference = `food_order/${created.id}`;
      }

      let walletPayment = null;
      let oxsteedCreditPayment = null;
      if (paymentContract.canonical === 'restaurant_credit') {
        if (!shouldDebitWalletImmediately) {
          walletPayment = buildWalletPaymentResponse({
            status: 'requires_payment',
            amountCents: total,
            currencyCode: normalizeCurrency(restaurant.currency_code),
            reason: 'awaiting_pos_qr_redemption',
          });
        } else if (total > 0) {
          // Bonus tender: wallet debits only the cash remainder;
          // the POS payment records the full total and the bonus
          // portion tops up the restaurant sub-bank below, so the
          // restaurant settles in full. Full-bonus orders skip the
          // wallet debit entirely.
          const walletResult = bonusCashCents > 0 ? await debitFoodWallet(client, {
            restaurantId,
            customerId: req.user.id,
            currencyCode: normalizeCurrency(restaurant.currency_code),
            amountCents: bonusCashCents,
            description: `Order #${created.id} · ${fulfillmentType}`,
            referenceType: 'food_order',
            referenceId: String(created.id),
            idempotencyKey: `food-order:${created.id}:wallet-credit`,
            createdByUserId: req.user.id,
            correlationId: clientOrderId || `food-order:${created.id}:wallet-credit`,
            actorType: 'customer',
            metadata: {
              orderId: created.id,
              fulfillmentType,
              orderSource,
              clientOrderId: clientOrderId || null,
              ...(bonusPaidMinor > 0 ? { bonusPaidMinor } : {}),
            },
          }) : null;
          const posPaymentResult = await recordWalletCreditPaymentForOrder(client, {
            restaurantId,
            orderId: created.id,
            amountCents: total,
            currencyCode: normalizeCurrency(restaurant.currency_code),
            walletAccountId: walletResult?.account?.id || null,
            walletLedgerEntryId: walletResult?.entry?.id || null,
            walletBalanceAfterCents: walletResult?.entry?.balance_after_cents ?? null,
            idempotencyKey: `food-order:${created.id}:wallet-credit`,
            createdByUserId: req.user.id,
            metadata: {
              orderSource,
              fulfillmentType,
              clientOrderId: clientOrderId || null,
              // Fix9: this row records the gross total; the wallet
              // debit above carried only the cash remainder.
              amountBasis: 'gross',
              customerId: req.user.id,
            },
          });
          if (bonusPaidMinor > 0) {
            await bonusTender.topUpCreditAccount(client, {
              accountType: 'restaurant_sub_bank', restaurantId,
              amountMinor: bonusPaidMinor, currencyCode: bonusCurrency,
              idempotencyKey: `bonus-topup:food_order:${created.id}`,
              referenceType: 'food_order', referenceId: String(created.id),
              reason: 'Bonus Credit tender settlement for food order',
            });
          }
          walletPayment = buildWalletPaymentResponse({
            status: 'paid',
            amountCents: total,
            currencyCode: normalizeCurrency(restaurant.currency_code),
            walletResult,
            posPayment: posPaymentResult.payment,
          });
        } else {
          walletPayment = buildWalletPaymentResponse({
            status: 'paid',
            amountCents: 0,
            currencyCode: normalizeCurrency(restaurant.currency_code),
            reason: 'zero_total_order',
          });
        }
      }

      if (paymentContract.canonical === 'oxsteed_credit') {
        if (total <= 0) {
          if (created.payment_status !== 'paid') {
            await client.query(
              `UPDATE food_orders SET payment_status = 'paid', updated_at = NOW() WHERE id = $1`,
              [created.id]
            );
            created.payment_status = 'paid';
          }
          oxsteedCreditPayment = buildOxsteedCreditPaymentResponse({
            status: 'paid',
            amountCents: 0,
            currencyCode: normalizeCurrency(restaurant.currency_code),
            reason: 'zero_total_order',
          });
        } else {
          const card = kioskCheckout
            ? await creditCards.resolveCardByCredential(client, kioskCheckout.credential)
            : null;
          if (card) {
            await creditCards.verifyCardPin(client, card, kioskCheckout.pin);
            await creditCards.assertWalletCurrency(client, card, restaurant.currency_code);
            if (bonusCashCents > 0) await creditCards.assertCardSpendLimits(client, card, {
              amountCents: bonusCashCents, orderType: fulfillmentType, currencyCode: restaurant.currency_code,
            });
          }
          // Bonus tender: Credit spends only the cash remainder;
          // the bonus portion tops up the restaurant partner
          // payable below. Full-bonus orders skip the purchase.
          const creditResult = bonusCashCents > 0 ? await spendWithCreditInTransaction(client, {
            participantRef: { type: 'restaurant', subjectId: restaurantId },
            customerId: card?.customer_id || orderCustomerId || null,
            serverSessionId: req.sessionID || req.session?.id || null,
            userAgent: req.get('User-Agent') || null,
            amountCents: bonusCashCents,
            currency: normalizeCurrency(restaurant.currency_code),
            surface: card ? 'card_kiosk_order' : 'food_online',
            referenceType: 'food_order',
            referenceId: String(created.id),
            idempotencyKey: `food-order:${created.id}:oxsteed-credit`,
            actorUserId: req.user?.id || null,
            isImpersonated: !!req.isImpersonated,
            orderType: fulfillmentType,
            categories: normalizedItems.map((item) => item.menuItem.category_name).filter(Boolean),
            menuItemIds: normalizedItems.map((item) => item.menuItem.id),
            city: restaurant.address_city,
            state: restaurant.address_state,
            postalCode: restaurant.address_zip,
            country: restaurant.address_country,
            referenceType: 'food_order',
            referenceId: String(created.id),
            correlationId: clientOrderId || `food-order:${created.id}:oxsteed-credit`,
            requestIp: req.ip || null,
            description: `Order #${created.id} · ${fulfillmentType}`,
            metadata: {
              ...(card ? { cardId: card.id, kioskDeviceId: kioskCheckout.deviceId, redemptionMethod: 'card' } : {}),
              orderId: created.id,
              restaurantId,
              fulfillmentType,
              orderSource,
              clientOrderId: clientOrderId || null,
              ...(bonusPaidMinor > 0 ? { bonusPaidMinor } : {}),
            },
          }) : null;
          if (bonusPaidMinor > 0) {
            const { resolveSpendParticipant } = require('../services/creditSpendAdapter');
            const { partnerId } = await resolveSpendParticipant(client,
              { type: 'restaurant', subjectId: String(restaurantId) });
            await bonusTender.topUpCreditAccount(client, {
              accountType: 'partner_payable', partnerId,
              amountMinor: bonusPaidMinor, currencyCode: bonusCurrency,
              idempotencyKey: `bonus-topup:food_order:${created.id}`,
              referenceType: 'food_order', referenceId: String(created.id),
              reason: 'Bonus Credit tender settlement for food order',
            });
          }
          const creditTransactionId = creditResult?.purchase?.transaction?.id || null;
          if (card) {
            if (!creditTransactionId) throw new AppError('Credit receipt unavailable', 503, 'credit_kiosk_receipt_unavailable');
            await client.query('UPDATE oxsteed_credit_cards SET last_used_at = NOW() WHERE id = $1', [card.id]);
          }
          // The debit has posted (same transaction): the order is paid,
          // for guests as much as for signed-in customers.
          await client.query(
            `UPDATE food_orders
                SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb,
                    payment_status = 'paid',
                    updated_at = NOW()
              WHERE id = $2`,
            [JSON.stringify({ oxsteedCreditTransactionId: creditTransactionId }), created.id]
          );
          created.payment_status = 'paid';
          created.metadata = {
            ...(created.metadata || {}),
            oxsteedCreditTransactionId: creditTransactionId,
          };
          oxsteedCreditPayment = buildOxsteedCreditPaymentResponse({
            status: 'paid',
            amountCents: total,
            currencyCode: creditResult?.purchase?.transaction?.currencyCode || normalizeCurrency(restaurant.currency_code),
            transaction: creditResult?.purchase?.transaction || null,
            replayed: Boolean(creditResult?.purchase?.replayed),
          });
        }
      }

      const printerJobs = await enqueueKitchenPrinterJobs(client, {
        restaurantId,
        orderId: created.id,
        createdBy: req.user?.id || null,
      });

      if (promotionId) {
        // Guarded increment (F-18): promotion resolution now runs without
        // the restaurant row lock, so the max_uses cap it checked is
        // re-checked atomically in the increment itself. If a concurrent
        // order consumed the last use, fail like a changed promo instead
        // of overshooting the cap.
        const { rowCount: promoUsesUpdated } = await client.query(
          `UPDATE food_restaurant_promotions
              SET use_count = use_count + 1, updated_at = NOW()
            WHERE id = $1 AND restaurant_id = $2
              AND (max_uses IS NULL OR use_count < max_uses)`,
          [promotionId, restaurantId]
        );
        if (promoUsesUpdated === 0) {
          throw new AppError('The promo discount changed; review your order again', 409, 'promo_changed');
        }
      } else if (discountMetadata?.discountCodeId) {
        // Atomic redemption in the order transaction (re-validated under a
        // row lock, so a code that hit its limit meanwhile rolls the order back).
        const reservation = await promoRedemption.reservePromo(client, {
          code: discountMetadata.code, userId: req.user?.id || null, surface: 'food', referenceId: created.id,
          currency: normalizeCurrency(restaurant.currency_code), grossCents: subtotal, fundableCents: subtotal,
          idempotencyKey: `food-order:${created.id}:promo`,
        });
        if (reservation.discountCents !== Number(discountMetadata.amountCents)) {
          throw new AppError('The promo discount changed; review your order again', 409, 'promo_changed');
        }
        if (created.payment_status === 'paid') {
          const promoOut = {};
          await promoRedemption.markRedeemed(client, { surface: 'food', referenceId: created.id }, promoOut);
          const { emitDomainEvent, commerceEventProps } = require('../growth/emit');
          for (const row of promoOut.transitioned || []) {
            await emitDomainEvent(client, 'promo.redeemed', commerceEventProps(row), { userId: row.user_id, req });
          }
        }
      }

      if (loyaltyPointsRedeemed > 0 && loyaltyAccountId) {
        await deductFoodLoyaltyOnOrder(client, {
          accountId: loyaltyAccountId,
          orderId: created.id,
          pointsRedeemed: loyaltyPointsRedeemed,
        });
      }

      if (created.customer_id) {
        const { emitDomainEvent, foodEventProps } = require('../growth/emit');
        const growthProps = foodEventProps(created, {
          itemCount: normalizedItems.reduce((n, i) => n + (Number(i.quantity) || 0), 0),
        });
        await emitDomainEvent(client, 'food.order_placed', growthProps, { userId: created.customer_id, req });
        if (created.payment_status === 'paid') {
          await emitDomainEvent(client, 'food.order_paid', growthProps, { userId: created.customer_id, req });
        }
      }

      const runnerTask = await maybeCreateDeliveryRunnerTask(client, {
        order: created,
        deliveryAddress,
        createdBy: req.user?.id || null,
      });

      return {
        order: created,
        restaurant,
        normalizedItems,
        trackingToken,
        replayed: false,
        runnerTask,
        printerJobs,
        walletPayment,
        oxsteedCreditPayment,
        cardPaymentIntentId,
      };
    }, 'food_create_order');
    const createdOrder = await (kioskCheckout
      ? creditCards.withPersistentPinFailures(createOrderTransaction, { requestIp: req.ip })
      : createOrderTransaction());
    bonusOrderCommitted = true;

    // Post-commit (F-18): link the order to its card PaymentIntent so
    // payment_intent.* webhooks reconcile even if this response is lost.
    // Best effort by design: the webhook handler falls back to the intent
    // id recorded on the order row when the stamp is missing, so a failed
    // stamp is logged and never fails a paid, committed order.
    if (!createdOrder.replayed && createdOrder.cardPaymentIntentId && stripe) {
      try {
        await stripe.paymentIntents.update(createdOrder.cardPaymentIntentId, {
          metadata: { food_order_id: String(createdOrder.order.id) },
        });
      } catch (stampErr) {
        logger.warn('Card PaymentIntent order stamp failed; webhook fallback by intent id remains available', {
          orderId: createdOrder.order.id,
          paymentIntentId: createdOrder.cardPaymentIntentId,
          error: stampErr?.message || 'unknown_error',
        });
      }
    }

    // Card bonus top-up (slice D): the destination charge carried
    // only the cash remainder. Best effort here; the sweep retries
    // paid orders missing the transfer stamp.
    if (!createdOrder.replayed && Number(createdOrder.order.bonus_paid_minor) > 0
      && paymentMode === 'card') {
      await require('../services/foodCashbackService')
        .ensureFoodStripeTopUp(createdOrder.order.id)
        .catch((err) => logger.warn('Food bonus top-up failed; sweep will retry', {
          orderId: createdOrder.order.id, error: err.message,
        }));
    }

    let order = createdOrder.order;
    let payment = null;
    const responsePaymentMode = order.metadata && typeof order.metadata === 'object'
      ? order.metadata.paymentMode || order.metadata.payment_mode || paymentMode
      : paymentMode;
    if (responsePaymentMode === 'wallet_credit') {
      payment = createdOrder.walletPayment || buildWalletPaymentResponse({
        status: order.payment_status || 'paid',
        amountCents: order.total_cents,
        currencyCode: order.currency_code,
        replayed: Boolean(createdOrder.replayed),
        reason: createdOrder.replayed ? 'idempotent_order_replay' : null,
      });
    }
    if (responsePaymentMode === 'oxsteed_credit') {
      payment = createdOrder.oxsteedCreditPayment || buildOxsteedCreditPaymentResponse({
        status: order.payment_status || 'paid',
        amountCents: order.total_cents,
        currencyCode: order.currency_code,
        replayed: Boolean(createdOrder.replayed),
        reason: createdOrder.replayed ? 'idempotent_order_replay' : null,
        transaction: order.metadata?.oxsteedCreditTransactionId
          ? { id: order.metadata.oxsteedCreditTransactionId }
          : null,
      });
    }
    if (responsePaymentMode === 'card') {
      payment = {
        mode: 'card_payment',
        status: order.payment_status || 'paid',
        paymentIntentId: order.stripe_payment_intent_id || null,
        amountCents: order.total_cents,
        currencyCode: order.currency_code,
        replayed: Boolean(createdOrder.replayed),
      };
    }
    if (!createdOrder.replayed && paymentMode === 'pay_now') {
      try {
        const paymentResult = await createFoodCheckoutSession({
          order,
          orderItems: createdOrder.normalizedItems,
          customerEmail: normalizeString(req.user?.email || req.body.guestEmail || req.body.guest_email, 255),
          returnUrl: safeReturnUrl(req.body.returnUrl || req.body.return_url),
          connectedAccountId: createdOrder.restaurant?.business_stripe_account_id
            || createdOrder.restaurant?.stripe_account_id
            || null,
        });
        order = paymentResult.order;
        payment = paymentResult.payment;
      } catch (paymentErr) {
        payment = {
          mode: 'hosted_checkout',
          status: 'failed',
          error: paymentErr.message || 'Unable to start online checkout',
        };
      }
    }

    if (!createdOrder.replayed) {
      emitRestaurantOrder(order.business_id, 'food:order:created', { order });
      emitRestaurantDisplay(order.restaurant_id, order);
      // Campaign analytics (Item 10): order at a featured restaurant while
      // the placement is live = conversion. Fire-and-forget.
      trackFeaturedConversion(req, createdOrder.restaurant, order);
      // Growth Center attribution (visit to the restaurant's business -> order).
      // Kiosk/display-device orders are in-store, not link conversions.
      if (!req.params?.deviceId) attributePromotionConversion(req, { businessId: order.business_id, conversionType: 'order', referenceId: order.id });
    }
    // P2-8-F08: the per-type order_created SMS had zero callers.
    // Fire-and-forget; opt-in checks and rate limits live in the service.
    if (!createdOrder.replayed && order.customer_id) {
      smsNotificationService.sendOrderCreatedSMS(
        order.customer_id,
        order.id,
        Number(order.total_cents || 0)
      );
    }
    const statusCode = createdOrder.replayed ? 200 : 201;
    if (kioskCheckout) {
      return res.status(statusCode).json({ receipt: creditKiosk.receiptForOrder(order) });
    }
    res.status(statusCode).json({
      order,
      payment,
      trackingToken: createdOrder.trackingToken,
      replayed: Boolean(createdOrder.replayed),
      runnerTask: createdOrder.runnerTask || null,
    });
  } catch (err) {
    if (bonusSpent && !bonusOrderCommitted) {
      await require('../services/bonusTenderService').restoreBonusTenderFull({
        userId: bonusSpent.userId, currencyCode: bonusSpent.currencyCode,
        referenceType: 'food_order', referenceId: String(bonusSpent.orderId),
        reason: 'order_create_failed',
      });
    }
    if (err?.code === '23505' && err.constraint === 'uq_food_orders_stripe_payment_intent') {
      return next(new AppError('This card payment has already been used for an order', 402, 'card_payment_already_used'));
    }
    next(err);
  }
};

exports.createCardPaymentIntent = async (req, res, next) => {
  let createdPaymentIntent = null;
  let intentPersisted = false;
  // Bonus tender reserve (slice D): spent against the intent
  // reference before the charge is created, rebound to the order
  // at order creation, restored if the intent never becomes an
  // order (failure here, abandonment sweep later).
  let bonusReserve = null;
  // Per-(restaurant,key) serialization: two concurrent creates
  // with the same idempotency key must not both spend/restore the
  // bonus reserve (the loser's failure path would restore the
  // winner's live reserve). Try-lock only: a racer fails closed
  // with 409 and the client retries into the reuse path.
  let intentLockClient = null;
  let intentLockKeys = [];
  const releaseIntentLock = async () => {
    if (!intentLockClient) return;
    const client = intentLockClient;
    intentLockClient = null;
    for (const key of intentLockKeys) {
      try {
        await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key]);
      } catch (_) { /* connection release below drops the lock */ }
    }
    intentLockKeys = [];
    client.release();
  };
  try {
    const restaurantId = parsePositiveInt(req.body.restaurantId || req.body.restaurant_id);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    if (!hasRestaurantStripeCheckout()) {
      throw new AppError('Stripe payments are not configured', 503, 'stripe_not_configured');
    }
    // Money-safety: the amount comes from the persisted server quote,
    // never from the client. A client amount, when sent, must match
    // the quote exactly or the intent is refused before any charge
    // can exist. This deletes the old sanity-bounds-only client
    // amount that could pay a total no order would ever match.
    const quoteId = orderQuotes.normalizeQuoteId(req.body.quoteId || req.body.quote_id);
    if (!quoteId) {
      throw new AppError('Validation failed', 400, 'food_quote_required', {
        quoteId: 'A server order quote is required before card payment',
      });
    }
    const clientAmountCents = req.body.amountCents ?? req.body.amount_cents;
    const clientCurrency = req.body.currency || req.body.currencyCode || req.body.currency_code;
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      120
    );
    if (!idempotencyKey) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        idempotencyKey: 'An idempotency key is required',
      });
    }
    const { rows: restaurants } = await pool.query(
      `SELECT fr.id, fr.business_id, fr.currency_code,
              -- Single Connect source of truth: restaurant_connect_accounts
              -- (P0 fix). No fallback to the legacy businesses.stripe_account_id.
              rca.stripe_account_id AS business_stripe_account_id,
              rca.charges_enabled AS business_stripe_charges_enabled,
              rca.payouts_enabled AS business_stripe_payouts_enabled
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
         LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
        WHERE fr.id = $1
          AND fr.status = 'active'
          AND fr.discovery_status = 'visible'
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') = 'active'
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE`,
      [restaurantId]
    );
    const restaurant = restaurants[0];
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const quote = await orderQuotes.loadQuote(pool, quoteId);
    orderQuotes.assertQuoteBinding(quote, {
      restaurantId,
      customerId: req.user?.id || null,
      currencyCode: normalizeCurrency(restaurant.currency_code),
    });
    if (quote.payment_mode !== 'card') {
      throw new AppError('This quote was not priced for card payment', 409, 'food_quote_payment_mode_mismatch', {
        quoteId, paymentMode: quote.payment_mode,
      });
    }
    const amountCents = Number(quote.total_cents);
    if (!amountCents || amountCents < FOOD_CARD_INTENT_MIN_CENTS || amountCents > FOOD_CARD_INTENT_MAX_CENTS) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        amountCents: `Amount must be between ${FOOD_CARD_INTENT_MIN_CENTS} and ${FOOD_CARD_INTENT_MAX_CENTS} cents`,
      });
    }
    if (clientAmountCents != null && Number(clientAmountCents) !== amountCents) {
      throw new AppError('The card amount does not match the server quote', 409, 'food_quote_total_mismatch', {
        quoteId, quotedTotalCents: amountCents,
      });
    }
    const currency = normalizeCurrency(quote.currency_code);
    if (clientCurrency && normalizeCurrency(clientCurrency) !== currency) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        currency: 'Currency must match the restaurant currency',
      });
    }
    const stripeStatus = getRestaurantStripeStatus(restaurant);
    if (!stripeStatus.accountId || !stripeStatus.chargesEnabled) {
      throw new AppError(
        'This restaurant cannot accept card payments yet.',
        400,
        'restaurant_card_payments_unavailable',
        {
          stripeConnected: stripeStatus.connected,
          stripeChargesEnabled: stripeStatus.chargesEnabled,
          stripePayoutsEnabled: stripeStatus.payoutsEnabled,
          stripeAccountStatus: stripeStatus.accountStatus,
        }
      );
    }

    // Serialize per idempotency key AND per quote: one quote gets
    // exactly one card leg even if a client mints a fresh key.
    intentLockKeys = [
      `food-card-intent:${restaurantId}:${idempotencyKey}`,
      `food-card-intent-quote:${restaurantId}:${quoteId}`,
    ];
    intentLockClient = await pool.connect();
    for (const lockKey of intentLockKeys) {
      const { rows: lockRows } = await intentLockClient.query(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [lockKey]);
      if (!lockRows[0]?.locked) {
        await releaseIntentLock();
        throw new AppError('This card payment is already being started; retry in a moment', 409, 'card_payment_intent_in_progress');
      }
    }
    // Re-read the quote under the lock: a racer may have started
    // payment (or consumed it) since the first read.
    const lockedQuote = await orderQuotes.loadQuote(pool, quoteId);
    if (lockedQuote) {
      quote.status = lockedQuote.status;
      quote.payment_intent_id = lockedQuote.payment_intent_id;
    }
    // Idempotent reuse: the same (restaurant, idempotencyKey) pair resolves to
    // the original PaymentIntent instead of authorizing a second charge. A key
    // reused with different payment terms is a client bug: fail closed.
    const { rows: existingIntents } = await pool.query(
      `SELECT stripe_payment_intent_id, amount_cents, currency_code, status,
              gross_amount_cents, bonus_paid_minor, customer_id, quote_id
         FROM food_card_payment_intents
        WHERE restaurant_id = $1 AND idempotency_key = $2`,
      [restaurantId, idempotencyKey]
    );
    if (existingIntents[0]) {
      const existing = existingIntents[0];
      // The client secret is a payment credential: only the
      // customer the intent was minted for may resume it. A
      // guest-minted intent (no customer) carries no bonus
      // reserve and may be resumed by its guest holder of the
      // idempotency key; a bonus-bound intent always has an owner.
      if (existing.customer_id
        && String(existing.customer_id) !== String(req.user?.id || '')) {
        throw new AppError('This idempotency key was already used with different payment terms', 409, 'card_payment_idempotency_conflict');
      }
      if (existing.status && existing.status !== 'created') {
        // Expired/failed intents already restored any bonus
        // reserve; handing the secret back would let the reduced
        // charge complete against restored bonus.
        throw new AppError('This card payment is no longer payable; start checkout again', 409, 'card_payment_not_payable');
      }
      const existingGross = Number(existing.gross_amount_cents ?? existing.amount_cents);
      const existingBonus = Math.max(0, Number(existing.bonus_paid_minor) || 0);
      const tenderRequest = require('../services/bonusTenderService').parseBonusRequest(req.body);
      if (existingGross !== amountCents || normalizeCurrency(existing.currency_code) !== currency
        || (existing.quote_id && String(existing.quote_id) !== quoteId)
        || (!tenderRequest.useBonus && existingBonus > 0)) {
        throw new AppError('This idempotency key was already used with different payment terms', 409, 'card_payment_idempotency_conflict');
      }
      let reusedIntent;
      try {
        reusedIntent = await stripe.paymentIntents.retrieve(existing.stripe_payment_intent_id);
      } catch (err) {
        throw new AppError('The previous card payment could not be retrieved', 502, 'card_payment_intent_unavailable');
      }
      let usable;
      try {
        usable = usableFoodPaymentIntent(reusedIntent);
      } catch (err) {
        const retired = await cancelFoodPaymentIntentVerified(existing.stripe_payment_intent_id);
        if (retired) {
          await pool.query(
            `UPDATE food_card_payment_intents SET status = 'failed', updated_at = NOW()
              WHERE restaurant_id = $1 AND idempotency_key = $2`,
            [restaurantId, idempotencyKey],
          );
          if (existingBonus > 0 && existing.customer_id) {
            await require('../services/bonusTenderService').restoreBonusTenderFull({
              userId: existing.customer_id, currencyCode: currency,
              referenceType: 'food_card_intent',
              referenceId: `${restaurantId}:${idempotencyKey}`,
              reason: 'card_intent_unusable',
            });
          }
        }
        throw err;
      }
      await releaseIntentLock();
      return res.json({
        clientSecret: usable.clientSecret,
        paymentIntentId: usable.id,
        status: reusedIntent.status || null,
        quoteId,
        amountCents: Number(existing.amount_cents),
        grossAmountCents: existingGross,
        bonusPaidMinor: existingBonus,
      });
    }
    if (quote.payment_intent_id || quote.status === 'payment_started' || quote.status === 'consumed') {
      // One quote, one card leg. A retry must reuse the original
      // idempotency key (handled above); minting a second intent for
      // the same quote is how a customer gets charged twice.
      throw new AppError('Card payment already started for this quote', 409, 'food_quote_payment_already_started', {
        quoteId, paymentIntentId: quote.payment_intent_id || null,
      });
    }

    // Bonus tender (slice D): amountCents is the gross order total
    // the client quoted; the server quotes the tender from the
    // spendable balance, reserves it against the intent reference,
    // and charges only the cash remainder (never below the Stripe
    // minimum). The binding persists on the intent row and is
    // verified again at order creation.
    const bonusTender = require('../services/bonusTenderService');
    let bonusPaidMinor = 0;
    if (req.user?.id && !req.isImpersonated) {
      const quote = await bonusTender.quoteBonusTender({
        userId: req.user.id, currencyCode: currency, totalMinor: amountCents,
        vertical: 'food', body: req.body, minChargeMinor: FOOD_CARD_INTENT_MIN_CENTS,
      });
      if (quote.bonusMinor > 0) {
        const spent = await bonusTender.spendBonusTender({
          userId: req.user.id, currencyCode: currency, amountMinor: quote.bonusMinor,
          referenceType: 'food_card_intent',
          referenceId: `${restaurantId}:${idempotencyKey}`,
        });
        bonusPaidMinor = spent.spentMinor;
        bonusReserve = { userId: req.user.id, currencyCode: currency, restaurantId, idempotencyKey };
      }
    }
    const chargeAmountCents = amountCents - bonusPaidMinor;
    const feeBps = Math.max(0, Math.min(10000, require('../pricing/pricingRegistry').currentRule('food', { currency: 'USD' }).rateBps || 0));
    // Fee stays gross-based: bonus does not shrink the platform fee,
    // and the restaurant settles total minus fee once the top-up
    // transfer lands. Capped at the charge Stripe will carry.
    const applicationFeeAmount = Math.min(
      chargeAmountCents, Math.floor(amountCents * feeBps / 10000));

    // Saved cards: attach the platform Stripe customer so successful card
    // payments are saved for one-tap reuse. Destination charges support
    // setup_future_usage=off_session.
    let stripeCustomerId = null;
    if (req.user?.id) {
      try {
        const { rows: userRows } = await pool.query(
          `SELECT stripe_customer_id, ${contactRead.project(['email'])}${contactRead.encrypted ? ', id' : ''}, first_name, last_name FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
          [req.user.id]
        );
        let u = userRows[0];
        if (u) {
          stripeCustomerId = u.stripe_customer_id || null;
          if (!stripeCustomerId) {
            u = contactRead.hydrate(u, ['email']);
            const customer = await stripe.customers.create({
              email: u.email || undefined,
              name: [u.first_name, u.last_name].filter(Boolean).join(' ') || undefined,
              metadata: { user_id: String(req.user.id), oxsteed: 'food' },
            });
            stripeCustomerId = customer.id;
            await pool.query(`UPDATE users SET stripe_customer_id = $1 WHERE id = $2`, [stripeCustomerId, req.user.id]);
          }
        }
      } catch (err) {
        logger.warn('[Food] Stripe customer lookup failed; continuing without saved cards', { error: err.message });
      }
    }

    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.create(
        {
          amount: chargeAmountCents,
          currency: currency.toLowerCase(),
          description: `Restaurant order · ${restaurantId}`,
          // Destination charge: funds settle to the restaurant's Connect
          // account; the platform keeps application_fee_amount (0 by default).
          transfer_data: { destination: stripeStatus.accountId },
          ...(applicationFeeAmount > 0 ? { application_fee_amount: applicationFeeAmount } : {}),
          ...(stripeCustomerId ? { customer: stripeCustomerId, setup_future_usage: 'off_session' } : {}),
          metadata: {
            food_card_payment: 'true',
            restaurant_id: String(restaurantId),
            business_id: String(restaurant.business_id),
            customer_id: req.user?.id ? String(req.user.id) : '',
            idempotency_key: idempotencyKey,
            quote_id: quoteId,
            ...(bonusPaidMinor > 0 ? {
              bonus_paid_minor: String(bonusPaidMinor),
              gross_amount_cents: String(amountCents),
            } : {}),
          },
        },
        {
          // Deterministic key so a retried request replays the same
          // PaymentIntent instead of authorizing twice.
          idempotencyKey: `food-card-payment:${restaurantId}:${idempotencyKey}`,
        }
      );
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError('The card payment could not be started', 502, 'card_payment_intent_failed');
    }
    createdPaymentIntent = paymentIntent;
    const usable = usableFoodPaymentIntent(paymentIntent);
    createdPaymentIntent = { ...paymentIntent, id: usable.id, client_secret: usable.clientSecret };
    // Record the intent before returning the secret. ON CONFLICT covers the
    // race where two requests create the same deterministic Stripe intent;
    // the row is re-read so the response always reflects the stored record.
    await pool.query(
      `INSERT INTO food_card_payment_intents
         (restaurant_id, customer_id, idempotency_key, stripe_payment_intent_id,
          amount_cents, currency_code, status,
          gross_amount_cents, bonus_paid_minor, bonus_spend_reference, quote_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'created', $7, $8, $9, $10)
       ON CONFLICT (restaurant_id, idempotency_key) DO NOTHING`,
      [
        restaurantId,
        req.user?.id || null,
        idempotencyKey,
        createdPaymentIntent.id,
        chargeAmountCents,
        currency,
        amountCents,
        bonusPaidMinor > 0 ? bonusPaidMinor : null,
        bonusPaidMinor > 0 ? `food_card_intent/${restaurantId}:${idempotencyKey}` : null,
        quoteId,
      ]
    );
    intentPersisted = true;
    await pool.query(
      `UPDATE food_order_quotes
          SET status = 'payment_started', payment_intent_id = $2,
              customer_id = COALESCE(customer_id, $3), updated_at = NOW()
        WHERE id = $1 AND status = 'active'`,
      [quoteId, createdPaymentIntent.id, req.user?.id || null]
    );
    const { rows: storedIntents } = await pool.query(
      `SELECT stripe_payment_intent_id
         FROM food_card_payment_intents
        WHERE restaurant_id = $1 AND idempotency_key = $2`,
      [restaurantId, idempotencyKey]
    );
    const storedIntentId = storedIntents[0]?.stripe_payment_intent_id || createdPaymentIntent.id;
    let responseIntent = createdPaymentIntent;
    if (storedIntentId !== createdPaymentIntent.id) {
      try {
        responseIntent = await stripe.paymentIntents.retrieve(storedIntentId);
      } catch (err) {
        throw new AppError('The card payment could not be retrieved', 502, 'card_payment_intent_unavailable');
      }
    }
    const responseUsable = usableFoodPaymentIntent(responseIntent);
    await releaseIntentLock();
    res.status(201).json({
      clientSecret: responseUsable.clientSecret,
      paymentIntentId: responseUsable.id,
      status: responseIntent.status || null,
      quoteId,
      amountCents: chargeAmountCents,
      grossAmountCents: amountCents,
      bonusPaidMinor,
    });
  } catch (err) {
    // Restore the reserve only once the intent is verified
    // canceled (or never existed). An unverifiable cancel keeps
    // the reserve held; a same-key retry replays the spend, and
    // the stale-intent sweep cancels + restores persisted rows.
    let intentRetired = !createdPaymentIntent?.id;
    if (createdPaymentIntent?.id && !intentPersisted) {
      intentRetired = await cancelFoodPaymentIntentVerified(createdPaymentIntent.id);
    }
    if (bonusReserve && !intentPersisted && intentRetired) {
      await require('../services/bonusTenderService').restoreBonusTenderFull({
        userId: bonusReserve.userId, currencyCode: bonusReserve.currencyCode,
        referenceType: 'food_card_intent',
        referenceId: `${bonusReserve.restaurantId}:${bonusReserve.idempotencyKey}`,
        reason: 'card_intent_failed',
      });
    }
    await releaseIntentLock();
    next(err);
  }
};

// List the signed-in user's saved card payment methods for one-tap checkout.
// Returns only safe display fields (brand, last4, expiry); never full PANs.
exports.listSavedPaymentMethods = async (req, res, next) => {
  try {
    if (!hasRestaurantStripeCheckout()) {
      return res.json({ paymentMethods: [] });
    }
    const { rows } = await pool.query(
      `SELECT stripe_customer_id FROM users WHERE id = $1`,
      [req.user.id]
    );
    const customerId = rows[0]?.stripe_customer_id;
    if (!customerId) return res.json({ paymentMethods: [] });
    const methods = await stripe.paymentMethods.list({
      customer: customerId,
      type: 'card',
      limit: 10,
    });
    res.json({
      paymentMethods: (methods.data || []).map((pm) => ({
        id: pm.id,
        brand: pm.card?.brand || 'card',
        last4: pm.card?.last4 || '••••',
        expMonth: pm.card?.exp_month || null,
        expYear: pm.card?.exp_year || null,
      })),
    });
  } catch (err) {
    next(err);
  }
};

exports.listRestaurantOrders = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update']);
    const status = normalizeString(req.query.status, 24);
    const source = normalizeString(req.query.source || req.query.orderSource || req.query.order_source, 24);
    const scope = normalizeString(req.query.scope, 24);
    const fulfillment = normalizeString(
      req.query.fulfillment || req.query.fulfillmentType || req.query.fulfillment_type,
      24
    );
    const paymentStatus = normalizeString(req.query.paymentStatus || req.query.payment_status, 24);
    const search = normalizeString(req.query.q || req.query.search, 120);
    const from = normalizeString(req.query.from || req.query.dateFrom || req.query.date_from, 40);
    const to = normalizeString(req.query.to || req.query.dateTo || req.query.date_to, 40);
    const includeMeta = req.query.includeMeta === '1' || req.query.includeMeta === 'true';
    const limit = Math.min(parsePositiveInt(req.query.limit, 50), 100);
    const offset = Math.max(parsePositiveInt(req.query.offset, 0) || 0, 0);
    const params = [restaurantId];
    const filters = [];
    const storeScope = await getLocationScope(restaurant,req.user.id);
    if(storeScope.mode==='assigned'){params.push(storeScope.location_ids);filters.push(`fo.location_id = ANY($${params.length}::bigint[])`);}
    if (status && VALID_STATUS.has(status)) {
      params.push(status);
      filters.push(`fo.status = $${params.length}`);
    } else if (scope === 'active') {
      // Merchant operations must not hide an unfinished order after midnight.
      filters.push(`fo.status IN ('received','accepted','preparing','ready')`);
      // Review P1-236: unpaid pay_now checkouts are not kitchen work yet.
      filters.push(`NOT (COALESCE(fo.metadata->>'paymentMode', '') = 'pay_now' AND fo.payment_status = 'requires_payment')`);
      // F-11: scheduled orders stay out of the kitchen feed until their
      // fire time (scheduled_for minus the restaurant prep lead).
      filters.push(SCHEDULED_ORDER_HOLD_SQL);
    } else if (scope === 'history') {
      filters.push(`fo.status IN ('completed','cancelled','refunded')`);
    } else if (req.query.active === '1' || req.query.active === 'true') {
      // Kitchen-display polling feed: only today's in-flight orders.
      filters.push(`fo.status IN ('received','accepted','preparing','ready')`);
      // Review P1-236: unpaid pay_now checkouts are not kitchen work yet.
      filters.push(`NOT (COALESCE(fo.metadata->>'paymentMode', '') = 'pay_now' AND fo.payment_status = 'requires_payment')`);
      // F-11: hold scheduled orders until fire time, as in scope=active.
      filters.push(SCHEDULED_ORDER_HOLD_SQL);
      // Store business day, not the UTC/restaurant-default day.
      filters.push(`((fo.created_at AT TIME ZONE COALESCE(
        (SELECT loc.timezone FROM restaurant_locations loc
          WHERE loc.id = fo.location_id AND loc.restaurant_id = fo.restaurant_id),
        (SELECT fr.timezone FROM food_restaurants fr WHERE fr.id = fo.restaurant_id), 'UTC'
      )) - (COALESCE((SELECT loc.day_start_hour FROM restaurant_locations loc
          WHERE loc.id = fo.location_id AND loc.restaurant_id = fo.restaurant_id), 0)
        * INTERVAL '1 hour'))::date = ((CURRENT_TIMESTAMP AT TIME ZONE COALESCE(
        (SELECT loc.timezone FROM restaurant_locations loc
          WHERE loc.id = fo.location_id AND loc.restaurant_id = fo.restaurant_id),
        (SELECT fr.timezone FROM food_restaurants fr WHERE fr.id = fo.restaurant_id), 'UTC'
      )) - (COALESCE((SELECT loc.day_start_hour FROM restaurant_locations loc
          WHERE loc.id = fo.location_id AND loc.restaurant_id = fo.restaurant_id), 0)
        * INTERVAL '1 hour'))::date`);
    }
    if (source === 'pos' || source === 'in_store') {
      params.push(Array.from(IN_STORE_SOURCES));
      filters.push(`fo.order_source = ANY($${params.length}::text[])`);
    } else if (source && VALID_ORDER_SOURCES.has(source)) {
      params.push(source);
      filters.push(`fo.order_source = $${params.length}`);
    }
    if (fulfillment && VALID_FULFILLMENT.has(fulfillment)) {
      params.push(fulfillment);
      filters.push(`fo.fulfillment_type = $${params.length}`);
    }
    if (paymentStatus && VALID_PAYMENT_STATUS.has(paymentStatus)) {
      params.push(paymentStatus);
      filters.push(`fo.payment_status = $${params.length}`);
    }
    if (from && !Number.isNaN(Date.parse(from))) {
      params.push(new Date(from).toISOString());
      filters.push(`fo.created_at >= $${params.length}::timestamptz`);
    }
    if (to && !Number.isNaN(Date.parse(to))) {
      params.push(new Date(to).toISOString());
      filters.push(`fo.created_at < $${params.length}::timestamptz`);
    }
    if (search) {
      params.push(`%${search}%`);
      const searchParam = `$${params.length}`;
      const registeredContactSearch = contactRead.encrypted
        ? (/^[^@\s]+@[^@\s]+$/.test(search) ? `OR (u.deleted_at IS NULL AND u.email_blind_index = $${params.push(userEmailBlindIndex(search))})` : '')
        : `OR COALESCE(u.email, '') ILIKE ${searchParam}`;
      filters.push(`(
        CAST(fo.id AS TEXT) ILIKE ${searchParam}
        OR CAST(fo.queue_number AS TEXT) ILIKE ${searchParam}
        OR COALESCE(fo.guest_name, '') ILIKE ${searchParam}
        OR COALESCE(fo.guest_phone, '') ILIKE ${searchParam}
        OR COALESCE(fo.guest_email, '') ILIKE ${searchParam}
        OR COALESCE(u.first_name || ' ' || u.last_name, '') ILIKE ${searchParam}
        ${registeredContactSearch}
        OR EXISTS (
          SELECT 1 FROM food_order_items search_item
           WHERE search_item.order_id = fo.id AND search_item.item_name ILIKE ${searchParam}
        )
      )`);
    }
    const whereSql = filters.length ? ` AND ${filters.join(' AND ')}` : '';
    params.push(limit, offset);
    const limitParam = `$${params.length - 1}`;
    const offsetParam = `$${params.length}`;
    const { rows } = await pool.query(
      `SELECT fo.*,
              COALESCE(NULLIF(fo.guest_name, ''), NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), 'Guest') AS customer_name,
              ${contactRead.encrypted ? contactRead.projectJoined(ORDER_CUSTOMER_CONTACT) : `COALESCE(NULLIF(fo.guest_email, ''), u.email) AS customer_email,
              COALESCE(NULLIF(fo.guest_phone, ''), u.phone) AS customer_phone`},
              COUNT(*) OVER()::int AS total_count,
              COALESCE(json_agg(json_build_object(
                'id', foi.id,
                'itemName', foi.item_name,
                'quantity', foi.quantity,
                'unitPriceCents', foi.unit_price_cents,
                'modifierTotalCents', foi.modifier_total_cents,
                'lineTotalCents', foi.line_total_cents,
                'specialInstructions', foi.special_instructions,
                'kitchenStatus', foi.kitchen_status,
                'stationLabel', foi.station_label,
                'kitchenStartedAt', foi.kitchen_started_at,
                'delayedAt', foi.delayed_at,
                'delayReason', foi.delay_reason,
                'targetPrepSeconds', foi.target_prep_seconds,
                'modifiers', COALESCE((
                  SELECT json_agg(json_build_object(
                    'id', foim.id,
                    'name', foim.modifier_name,
                    'priceDeltaCents', foim.price_delta_cents
                  ) ORDER BY foim.id)
                    FROM food_order_item_modifiers foim
                   WHERE foim.order_item_id = foi.id
                ), '[]'::json)
              ) ORDER BY foi.id) FILTER (WHERE foi.id IS NOT NULL), '[]') AS items
         FROM food_orders fo
         LEFT JOIN users u ON u.id = fo.customer_id
         LEFT JOIN food_order_items foi ON foi.order_id = fo.id
        WHERE fo.restaurant_id = $1${whereSql}
        GROUP BY fo.id, u.id
        ORDER BY
          ${scope === 'history' ? 'fo.created_at DESC' : `CASE fo.status
            WHEN 'received' THEN 1
            WHEN 'accepted' THEN 2
            WHEN 'preparing' THEN 3
            WHEN 'ready' THEN 4
            ELSE 5
          END, fo.created_at ASC`}
        LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params
    );
    const orders = [];
    for (const row of rows) {
      orders.push(await syncFoodOrderPaymentStatus(hydrateOrderCustomer(row)));
    }
    let summary = null;
    if (includeMeta) {
      // Today is each store's business day (store timezone +
      // day-start), never the UTC or restaurant-default day, and an
      // assigned member's summary is scoped to their stores exactly
      // like the order list above it.
      const summaryParams = [restaurantId];
      let summaryScope = '';
      if (storeScope.mode === 'assigned') {
        summaryParams.push(storeScope.location_ids);
        summaryScope = ` AND fo.location_id = ANY($${summaryParams.length}::bigint[])`;
      }
      const { rows: summaryRows } = await pool.query(
        `SELECT COUNT(*) FILTER (WHERE fo.status IN ('received','accepted'))::int AS new_orders,
                COUNT(*) FILTER (WHERE fo.status = 'preparing')::int AS preparing_orders,
                COUNT(*) FILTER (WHERE fo.status = 'ready')::int AS ready_orders,
                COUNT(*) FILTER (WHERE fo.status = 'completed')::int AS completed_orders,
                COALESCE(SUM(fo.total_cents) FILTER (
                  WHERE fo.payment_status = 'paid' AND fo.status NOT IN ('cancelled','refunded')
                ), 0)::bigint AS paid_sales_cents,
                COUNT(*)::int AS total_orders
           FROM food_orders fo
           JOIN food_restaurants fr ON fr.id = fo.restaurant_id
           LEFT JOIN restaurant_locations loc
             ON loc.id = fo.location_id AND loc.restaurant_id = fo.restaurant_id
          WHERE fo.restaurant_id = $1${summaryScope}
            AND ((fo.created_at AT TIME ZONE COALESCE(loc.timezone, fr.timezone, 'UTC'))
                  - (COALESCE(loc.day_start_hour, 0) * INTERVAL '1 hour'))::date =
                ((CURRENT_TIMESTAMP AT TIME ZONE COALESCE(loc.timezone, fr.timezone, 'UTC'))
                  - (COALESCE(loc.day_start_hour, 0) * INTERVAL '1 hour'))::date`,
        summaryParams
      );
      summary = summaryRows[0] || null;
    }
    res.json({
      orders,
      meta: {
        total: Number(rows[0]?.total_count || 0),
        limit,
        offset,
        hasMore: offset + orders.length < Number(rows[0]?.total_count || 0),
      },
      summary,
    });
  } catch (err) {
    next(err);
  }
};

exports.updateOrderStatus = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId);
    let restaurant;
    if (req.screenDevice) {
      restaurant = req.screenRestaurant;
    } else if (req.displayDevice) {
      // Device tokens carry no staff session, so there is no user to check
      // against the scope model. The middleware already verified the pairing
      // is valid, paired, and scoped to this restaurant; resolve the
      // restaurant's settings directly so the readiness/QC gates below still
      // apply to device-driven transitions.
      const { rows: [deviceRestaurant] } = await pool.query(
        'SELECT id, settings FROM food_restaurants WHERE id = $1',
        [restaurantId]
      );
      if (!deviceRestaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
      restaurant = deviceRestaurant;
    } else {
      restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    }
    const status = normalizeString(req.body.status, 24);
    // Critical fix: status transitions to cancelled/refunded trigger money
    // refunds. Kitchen staff (kitchen.update) must not be able to move money.
    // Financial transitions require orders.manage or issue_refunds.
    const isFinancialTransition = ['cancelled', 'refunded'].includes(status);
    if(req.screenDevice){
      if(req.screenDevice.app_key!=='kitchen'||req.screenDevice.config?.screenRole!=='expeditor'||!['ready','completed'].includes(status)||!restaurant?.screens_v2_enabled)throw new AppError('Unsupported device action',403,'forbidden');
    } else if (req.displayDevice) {
      // Kitchen-display device gate (migration 913 roles). The middleware
      // already rejected non-kitchen roles; this re-check is defense in
      // depth. Only the two kitchen transitions are allowed; cancelled and
      // refunded are never device-initiated because they move money.
      // Attribution stays null (created_by / handed_off_by are user columns
      // and req.user is unset here), exactly like the screenDevice branch,
      // which also sets no device actor.
      if (req.displayDevice.deviceRole !== 'kitchen' || !['ready', 'completed'].includes(status)) {
        throw new AppError('Unsupported device action', 403, 'forbidden');
      }
    } else if (isFinancialTransition) {
      await assertRestaurantPermission(restaurant, ['orders.manage', 'issue_refunds']);
    } else {
      await assertRestaurantPermission(restaurant, ['orders.manage', 'kitchen.update']);
    }
    const reason = normalizeString(req.body.reason || req.body.note, 1000);
    const stationLabel = normalizeString(req.body.stationLabel || req.body.station_label, 80);
    const action = normalizeString(req.body.action, 48) || `order_${status}`;
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      160
    );
    if (!VALID_STATUS.has(status) || !ORDER_TRANSITIONS[status]) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported order status' });
    }
    const timestampColumn = {
      accepted: 'accepted_at',
      ready: 'ready_at',
      completed: 'completed_at',
      cancelled: 'cancelled_at',
      refunded: 'cancelled_at',
    }[status];

    // F-16: an order may be completed only once it is paid (or comped).
    // A manager may override with an explicit complete_unpaid_reason;
    // the override and its reason are written to the kitchen event log
    // when the transition succeeds. Device credentials (managed screens,
    // paired displays) have no user and can never override.
    const completeUnpaidReason = normalizeString(
      req.body.completeUnpaidReason || req.body.complete_unpaid_reason,
      1000
    );
    // G8-N4: a pickup handoff (completed) requires the customer's pickup
    // code verified, either beforehand in the shift panel, inline here via
    // pickup_code, or a manager override with a recorded reason. Device
    // credentials may present the code but can never override.
    const pickupCodeInput = normalizeString(req.body.pickup_code || req.body.pickupCode, 10);
    const pickupOverrideReason = normalizeString(
      req.body.pickup_code_override_reason || req.body.pickupCodeOverrideReason, 1000);
    let pickupCompletionOverride = false;
    if (status === 'completed' && pickupOverrideReason && req.user
      && !req.screenDevice && !req.displayDevice) {
      pickupCompletionOverride = await hasRestaurantPermission(restaurant, ['orders.manage']);
    }
    let pickupAudit = {};
    let unpaidCompletionOverride = false;
    if (status === 'completed' && completeUnpaidReason && req.user
      && !req.screenDevice && !req.displayDevice) {
      unpaidCompletionOverride = await hasRestaurantPermission(restaurant, ['orders.manage']);
    }

    let storeScope = req.screenDevice ? {mode:'assigned',location_ids:[Number(req.screenDevice.location_id)]}
      : req.displayDevice ? {mode:'assigned',location_ids:[Number(req.displayDevice.locationId ?? req.displayDevice.location_id)]}
      : await getLocationScope(restaurant,req.user.id);
    const transitionResult = await withTransaction(pool, async (client) => {
      // Keep the same lock order for assigned staff and all-store actors.
      if (idempotencyKey) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`food-status:${restaurantId}:${idempotencyKey}`]
        );
      }
      // WP-063: a staff actor's membership is re-read inside the transaction
      // (FOR SHARE, so a concurrent removal waits for or follows this commit),
      // and the store scope is recomputed from it — a retry after removal or a
      // store reassignment cannot ride on the access resolved before the lock.
      if (!req.screenDevice && !req.displayDevice && restaurant.effective_membership_id
          && restaurant.effective_role !== 'owner') {
        const { rows: [stillMember] } = await client.query(
          `SELECT id FROM business_members WHERE id = $1 AND business_id = $2 AND status = 'active' FOR SHARE`,
          [restaurant.effective_membership_id, restaurant.business_id]
        );
        if (!stillMember) throw new AppError('You no longer have access to this restaurant', 403, 'forbidden');
        storeScope = await getLocationScope(restaurant, req.user.id, client);
      }
      if (storeScope.mode === 'assigned') {
        const { rows: [target] } = await client.query(
          'SELECT location_id FROM food_orders WHERE id=$1 AND restaurant_id=$2 FOR UPDATE',
          [orderId, restaurantId]
        );
        if (!target) throw new AppError('Order not found', 404, 'order_not_found');
        assertScopedLocation(storeScope,target.location_id);
      }

      if (idempotencyKey) {
        const { rows: [replayedEvent] } = await client.query(
          `SELECT food_order_id,event_type
             FROM restaurant_kitchen_events
            WHERE restaurant_id = $1 AND idempotency_key = $2`,
          [restaurantId, idempotencyKey]
        );
        if (replayedEvent) {
          if(req.body.expectedRevision!==undefined&&(String(replayedEvent.food_order_id)!==String(orderId)||replayedEvent.event_type!==action))throw new AppError('Operation ID already used',409,'screen_idempotency_conflict');
          const { rows: [replayedOrder] } = await client.query(
            `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
            [replayedEvent.food_order_id, restaurantId]
          );
          assertScopedLocation(storeScope,replayedOrder?.location_id);
          if(String(replayedEvent.food_order_id)!==String(orderId))throw new AppError('Operation ID already used',409,'idempotency_conflict');
          if(req.screenDevice&&String(replayedOrder?.location_id||'')!==String(req.screenDevice.location_id||''))throw new AppError('Wrong device location',403,'screen_location_mismatch');
          return { order: replayedOrder, walletRefund: null, payment: null, replayed: true };
        }
      }

      if(req.body.expectedRevision!==undefined){
        const {rows:[current]}=await client.query('SELECT * FROM food_orders WHERE id=$1 AND restaurant_id=$2 FOR UPDATE',[orderId,restaurantId]);
        if(!current)throw new AppError('Order not found',404,'order_not_found');
        if(String(current.screen_revision)!==String(req.body.expectedRevision))throw new AppError('Ticket changed; refresh before retrying',409,'screen_revision_conflict',{currentRevision:current.screen_revision,currentState:{id:current.id,status:current.status,revision:current.screen_revision}});
        if(req.screenDevice&&String(current.location_id||'')!==String(req.screenDevice.location_id||''))throw new AppError('Wrong device location',403,'screen_location_mismatch');
        if(req.screenDevice&&status==='completed'&&current.payment_status!=='paid')throw new AppError('Record payment before handoff',409,'order_unpaid');
      }
      if (status === 'completed') {
        const { rows: [cur] } = await client.query(
          'SELECT fulfillment_type, pickup_code, pickup_code_verified_at, metadata FROM food_orders WHERE id=$1 AND restaurant_id=$2 FOR UPDATE',
          [orderId, restaurantId]);
        if (cur && cur.fulfillment_type === 'pickup' && cur.pickup_code && !cur.pickup_code_verified_at) {
          if (pickupCompletionOverride) {
            pickupAudit = { pickupCodeOverride: true, pickupCodeOverrideReason: pickupOverrideReason };
          } else if (pickupCodeInput) {
            const tries = Number(cur.metadata?.pickupCodeAttempts || 0);
            if (tries >= 5) return { pickupCodeRejected: 'pickup_code_locked', attemptsLeft: 0 };
            const okCode = /^\d{4,6}$/.test(pickupCodeInput)
              && crypto.timingSafeEqual(Buffer.from(pickupCodeInput.padEnd(6)), Buffer.from(String(cur.pickup_code).padEnd(6)));
            if (!okCode) {
              await client.query(`UPDATE food_orders SET metadata=COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('pickupCodeAttempts', $2::int) WHERE id=$1`,
                [orderId, tries + 1]);
              return { pickupCodeRejected: 'pickup_code_invalid', attemptsLeft: Math.max(0, 4 - tries) };
            }
            await client.query('UPDATE food_orders SET pickup_code_verified_at=NOW() WHERE id=$1', [orderId]);
            pickupAudit = { pickupCodeVerifiedInline: true };
          }
        }
      }
      const kitchenPrep = restaurant.settings?.kitchenPrep || restaurant.settings?.kitchen_prep || {};
      const qualityCheckRequired = kitchenPrep.requireQualityCheck !== false
        && kitchenPrep.require_quality_check !== false;
      // cons G8-12 / D-2057: once the kitchen workflow is engaged (any
      // item touched on the KDS, or the order sent to quality check), the
      // item/QC gate applies to every staff transition to ready, whichever
      // surface sends it; order-center Advance can no longer bypass it by
      // omitting the action. A counter/POS order whose items were never
      // touched keeps the plain Advance path, so non-KDS restaurants are
      // not stranded. The explicit mark_ready action always enforces.
      // Engagement is computed inside the UPDATE below ($7 is the explicit
      // opt-in), so the gate adds no extra round trip.
      const enforceKitchenReadiness = status === 'ready'
        && (action === 'mark_ready' || req.body.enforceKitchenReadiness === true);
      const { rows: [order] } = await client.query(
        `WITH current AS (
           SELECT * FROM food_orders
            WHERE id = $2 AND restaurant_id = $3
            FOR UPDATE
         ), updated AS (
          UPDATE food_orders fo
            SET status = $1,
                ${timestampColumn ? `${timestampColumn} = COALESCE(fo.${timestampColumn}, NOW()),` : ''}
                kitchen_stage = CASE $1
                  WHEN 'accepted' THEN 'acknowledged'
                  WHEN 'preparing' THEN 'preparing'
                  WHEN 'ready' THEN 'ready'
                  WHEN 'completed' THEN 'handed_off'
                  WHEN 'cancelled' THEN 'cancelled'
                  WHEN 'refunded' THEN 'cancelled'
                  ELSE fo.kitchen_stage
                END,
                kitchen_acknowledged_at = CASE
                  WHEN $1 IN ('accepted','preparing','ready','completed')
                    THEN COALESCE(fo.kitchen_acknowledged_at, NOW())
                  ELSE fo.kitchen_acknowledged_at
                END,
                preparation_started_at = CASE
                  WHEN $1 IN ('preparing','ready','completed')
                    THEN COALESCE(fo.preparation_started_at, NOW())
                  ELSE fo.preparation_started_at
                END,
                quality_check_at = CASE
                  WHEN $1 IN ('ready','completed')
                    THEN COALESCE(fo.quality_check_at, NOW())
                  ELSE fo.quality_check_at
                END,
                handed_off_at = CASE WHEN $1 = 'completed' THEN COALESCE(fo.handed_off_at, NOW()) ELSE fo.handed_off_at END,
                handed_off_by = CASE WHEN $1 = 'completed' THEN COALESCE(fo.handed_off_by, $5) ELSE fo.handed_off_by END,
                payment_status = CASE
                  WHEN $1 IN ('cancelled', 'refunded')
                    AND COALESCE(fo.metadata->>'paymentMode', fo.metadata->>'payment_mode', '') IN ('wallet_credit', 'oxsteed_credit', 'pay_now', 'card')
                    AND fo.payment_status = 'paid'
                    THEN 'refunded'
                  ELSE fo.payment_status
                END,
                updated_at = NOW()
           FROM current
          WHERE fo.id = current.id
            AND current.status = ANY($4::text[])
            -- Review P1-236: the kitchen cannot start an unpaid pay_now order.
            AND NOT ($1 IN ('accepted','preparing','ready','completed')
                     AND COALESCE(current.metadata->>'paymentMode', '') = 'pay_now'
                     AND current.payment_status = 'requires_payment')
            AND ($1 <> 'completed' OR current.payment_status IN ('paid','comped') OR $8 = TRUE)
            AND ($1 <> 'completed' OR current.fulfillment_type <> 'delivery'
                 OR EXISTS (SELECT 1 FROM restaurant_runner_tasks WHERE food_order_id = current.id AND status = 'Completed' AND handoff_at IS NOT NULL))
            AND ($1 <> 'completed' OR current.fulfillment_type <> 'pickup'
                 OR current.pickup_code IS NULL OR current.pickup_code_verified_at IS NOT NULL OR $9 = TRUE)
            AND (
              $1 <> 'ready'
              OR ($7 = FALSE
                  AND current.kitchen_stage IS DISTINCT FROM 'quality_check'
                  AND NOT EXISTS (SELECT 1 FROM food_order_items engaged
                                   WHERE engaged.order_id = current.id
                                     AND engaged.kitchen_status <> 'queued'))
              OR (
                ($6 = FALSE OR current.kitchen_stage = 'quality_check')
                AND NOT EXISTS (
                  SELECT 1 FROM food_order_items foi
                   WHERE foi.order_id = current.id
                     AND foi.kitchen_status NOT IN ('ready','bumped','cancelled')
                )
              )
            )
          RETURNING fo.*, current.status AS previous_status,
                    current.kitchen_stage AS previous_kitchen_stage,
                    current.payment_status AS previous_payment_status
         )
         SELECT * FROM updated`,
        [
          status,
          orderId,
          restaurantId,
          ORDER_TRANSITIONS[status],
          req.user?.id || null,
          qualityCheckRequired,
          enforceKitchenReadiness,
          unpaidCompletionOverride,
          pickupCompletionOverride,
        ]
      );
      if (!order) {
        const { rows: existing } = await client.query(
          `SELECT status, kitchen_stage, fulfillment_type, payment_status, metadata, pickup_code, pickup_code_verified_at
             FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
          [orderId, restaurantId]
        );
        if (!existing[0]) throw new AppError('Order not found', 404, 'order_not_found');
        if (['accepted', 'preparing', 'ready', 'completed'].includes(status)
          && existing[0].payment_status === 'requires_payment'
          && existing[0].metadata?.paymentMode === 'pay_now') {
          throw new AppError('This order has not been paid yet', 409, 'order_payment_pending');
        }
        if (status === 'completed'
          && !['paid', 'comped'].includes(existing[0].payment_status)
          && !unpaidCompletionOverride) {
          throw new AppError('Record payment before completing this order', 409, 'order_unpaid');
        }
        if (status === 'completed' && existing[0].fulfillment_type === 'pickup'
          && existing[0].pickup_code && !existing[0].pickup_code_verified_at && !pickupCompletionOverride
          && ORDER_TRANSITIONS.completed.includes(existing[0].status)) {
          const locked = Number(existing[0].metadata?.pickupCodeAttempts || 0) >= 5;
          throw new AppError(
            locked ? 'Pickup code is locked; a manager must reset it or override the handoff'
              : 'Verify the customer pickup code before completing this order',
            409, locked ? 'pickup_code_locked' : 'pickup_code_required');
        }
        if (status === 'completed' && existing[0].fulfillment_type === 'delivery') {
          throw new AppError(
            'Complete delivery orders through Runner handoff or proof submission',
            409,
            'runner_handoff_required'
          );
        }
        if (status === 'ready' && ORDER_TRANSITIONS.ready.includes(existing[0].status)) {
          const { rows: [readiness] } = await client.query(
            `SELECT COUNT(*)::int AS total_items,
                    COUNT(*) FILTER (WHERE kitchen_status IN ('ready','bumped','cancelled'))::int AS finished_items,
                    COUNT(*) FILTER (WHERE kitchen_status <> 'queued')::int AS engaged_items
               FROM food_order_items WHERE order_id = $1`,
            [orderId]
          );
          const totalItems = Number(readiness?.total_items || 0);
          const finishedItems = Number(readiness?.finished_items || 0);
          const gateApplies = enforceKitchenReadiness
            || existing[0].kitchen_stage === 'quality_check'
            || Number(readiness?.engaged_items || 0) > 0;
          if (gateApplies && totalItems > 0 && finishedItems < totalItems) {
            throw new AppError(
              'All required kitchen items must be finished before the order can be marked ready',
              409,
              'kitchen_items_incomplete',
              { totalItems, finishedItems }
            );
          }
          if (gateApplies && qualityCheckRequired && existing[0].kitchen_stage !== 'quality_check') {
            throw new AppError(
              'Complete the kitchen quality check before marking this order ready',
              409,
              'quality_check_required'
            );
          }
        }
        throw new AppError(
          `Cannot move order from '${existing[0].status}' to '${status}'`,
          409,
          'illegal_state_transition'
        );
      }

      const paymentMode = order.metadata && typeof order.metadata === 'object'
        ? order.metadata.paymentMode || order.metadata.payment_mode || null
        : null;
      // Decision 2: a cancelled/refunded order releases its promo redemption.
      if (['cancelled', 'refunded'].includes(status)) {
        await promoRedemption.reversePromo(client, { surface: 'food', referenceId: order.id, reason: `order_${status}` });
      }
      if (['cancelled', 'refunded'].includes(status) && paymentMode === 'oxsteed_credit') {
        await assertRestaurantPermission(
          restaurant,
          ['credit.manage'],
          'Credit-funded order refunds require the credit management permission'
        );
      }

      // F-16 audit: a manager override that completes an unpaid order is
      // recorded on the kitchen event with its reason, so the leakage
      // exception is always attributable.
      const usedUnpaidOverride = status === 'completed' && unpaidCompletionOverride
        && !['paid', 'comped'].includes(order.payment_status);
      await client.query(
        `INSERT INTO restaurant_kitchen_events
           (restaurant_id, food_order_id, event_type, from_status, to_status,
            station_label, reason, metadata, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)`,
        [
          restaurantId,
          orderId,
          action,
          order.previous_status,
          status,
          stationLabel,
          usedUnpaidOverride ? completeUnpaidReason : (pickupAudit.pickupCodeOverride ? pickupOverrideReason : reason),
          JSON.stringify({
            fromKitchenStage: order.previous_kitchen_stage || null,
            toKitchenStage: order.kitchen_stage || null,
            source: 'food_order_status',
            actorRole: restaurant.effective_role || null,
            ...(usedUnpaidOverride
              ? { completeUnpaidOverride: true, completeUnpaidReason }
              : {}),
            ...pickupAudit,
          }),
          idempotencyKey,
          req.user?.id || null,
        ]
      );
      delete order.previous_status;
      delete order.previous_kitchen_stage;
      const previousPaymentStatus = order.previous_payment_status || null;
      delete order.previous_payment_status;

      let walletRefund = null;
      let inventoryRestore = null;
      let payment = null;
      // Shared counter (finding 3): kitchen refunds cover only the
      // remainder after any prior admin/agent refund. The order row's
      // metadata carries the counter; a zero remainder means another path
      // already refunded the order in full, so no money moves here.
      const kitchenAlreadyRefundedCents = readRefundedCents(order.metadata);
      const kitchenRemainderCents = Math.max(0, Number(order.total_cents || 0) - kitchenAlreadyRefundedCents);
      // Bonus tender: the counter stays gross, but only the cash
      // share of the remainder moves through wallet/Credit/Stripe;
      // the bonus share returns as bonus via clawback reconcile.
      const kitchenCashRemainderCents = require('../services/bonusTenderService')
        .cashPortionOfGrossRefund({
          totalMinor: Number(order.total_cents || 0),
          bonusMinor: Math.max(0, Number(order.bonus_paid_minor) || 0),
          alreadyRefundedGrossMinor: kitchenAlreadyRefundedCents,
          refundGrossMinor: kitchenRemainderCents,
        });
      let kitchenRefundSucceeded = false;
      let kitchenRefundGrossCents = kitchenRemainderCents;
      if (['cancelled', 'refunded'].includes(status) && paymentMode === 'wallet_credit' && kitchenRemainderCents > 0) {
        // Fix12 C: allocate against the original wallet tenders
        // per portion so refunded_amount_cents increments and the
        // POS cap cannot re-credit this leg; beside a mixed tender
        // the leg scopes and cash exits at the POS on the
        // cancelled ticket. Uncoverable legacy rows fall back to
        // the historical lump reversal and the cancel still
        // proceeds exactly as before (never the admin 409).
        const allocated = kitchenCashRemainderCents > 0
          ? await executeAllocatedTenderRefund(client, {
            order: { ...order, restaurant_id: restaurantId },
            kind: 'wallet',
            amountCents: kitchenCashRemainderCents,
            grossAmountCents: kitchenRemainderCents,
            currencyCode: normalizeCurrency(order.currency_code),
            baseIdempotencyKey: `food-order:${order.id}:wallet-credit-refund`,
            actorType: 'restaurant_staff',
            source: 'kitchen_restaurant_credit_refund',
            description: `Refund for order #${order.queue_number || order.id}`,
            createdByUserId: req.user?.id || null,
            reason: 'order_status_transition',
            metadata: { orderStatus: status, refundReason: 'order_status_transition' },
            // Fix13: fallback amount is leg-scoped by the helper.
            fallback: async (fallbackAmountCents) => {
              if (!order.customer_id) {
                return { refunded: false, reason: 'no_customer', amountCents: 0, entry: null, account: null };
              }
              const refundResult = await refundWalletDebitForReference(client, {
                restaurantId,
                customerId: order.customer_id,
                currencyCode: normalizeCurrency(order.currency_code),
                amountCents: fallbackAmountCents,
                orderReferenceId: String(order.id),
                description: `Refund for order #${order.queue_number || order.id}`,
                createdByUserId: req.user?.id || null,
                correlationId: `food-order-status:${order.id}:${status}`,
                actorType: 'restaurant_staff',
                metadata: { orderId: order.id, orderStatus: status, restaurantId },
              });
              const entry = refundResult.entry || null;
              return {
                refunded: refundResult.refunded,
                reason: refundResult.reason || null,
                amountCents: Number(entry?.amount_cents || 0),
                refundId: entry?.id != null ? String(entry.id) : null,
                wallet: {
                  accountId: refundResult.account?.id || entry?.account_id || null,
                  refundLedgerEntryId: entry?.id || null,
                  originalLedgerEntryId: entry?.metadata?.originalDebitEntryId || null,
                  balanceAfterCents: entry?.balance_after_cents ?? null,
                },
                entry,
                account: refundResult.account || null,
              };
            },
          })
          : { refunded: true, amountCents: 0, portions: [], payment: null, fallbackResult: { reason: 'bonus_only_refund', entry: null, account: null } };
        const firstEntry = allocated.portions?.[0]?.walletRefund?.entry
          || allocated.fallbackResult?.entry || null;
        const firstAccount = allocated.portions?.[0]?.walletRefund?.account
          || allocated.fallbackResult?.account || null;
        walletRefund = allocated.refunded ? firstEntry : null;
        // Fix14 zero-leg align: already exited at the POS stamps
        // zero additional gross and reports zero moved now, like
        // the Credit path; the cash leg exits at the POS.
        if (allocated.refunded || allocated.legAlreadyExited) {
          kitchenRefundSucceeded = true;
          kitchenRefundGrossCents = allocated.grossLegCents ?? kitchenRemainderCents;
        }
        payment = buildWalletPaymentResponse({
          status: 'refunded',
          amountCents: allocated.legScoped
            ? allocated.amountCents
            : (allocated.amountCents || Number(order.total_cents || 0)),
          currencyCode: normalizeCurrency(order.currency_code),
          walletResult: firstAccount ? { account: firstAccount, entry: firstEntry } : null,
          ledgerEntry: firstEntry,
          posPayment: allocated.payment || null,
          refunded: Boolean(allocated.refunded),
          reason: allocated.fallbackResult?.reason || null,
        });
        // P3-11-F11: the wallet re-credit moves customer money. Stamp the
        // acting operator on the operator audit trail in the same
        // transaction, so the refund cannot commit without attribution.
        if (allocated.refunded && allocated.amountCents > 0) {
          await logFoodWalletOperatorAudit(client, {
            restaurantId,
            businessId: restaurant.business_id,
            walletAccountId: firstAccount?.id || firstEntry?.account_id || null,
            customerId: allocated.portions?.[0]?.customerId || order.customer_id,
            operatorUserId: req.user?.id || null,
            actionType: 'order_wallet_refund',
            amountCents: allocated.amountCents,
            currencyCode: normalizeCurrency(order.currency_code),
            correlationId: `food-order-status:${order.id}:${status}`,
            requestIp: req.ip || null,
            metadata: {
              orderId: order.id,
              orderStatus: status,
              ledgerEntryId: allocated.refundId || null,
              refundReason: 'order_status_transition',
              allocated: Boolean(allocated.allocated),
              legScoped: Boolean(allocated.legScoped),
            },
          });
        }
      }

      // Guest Credit orders (no customer_id) are refunded too: the refund is
      // keyed on the order's original Credit purchase, not on a user.
      // Fix12 C: allocate against the original Credit tenders per
      // portion and record the POS refund rows (this path recorded
      // none); beside a mixed tender the leg scopes and cash exits
      // at the POS. Uncoverable legacy rows fall back to the lump
      // reference refund, never the admin fail-closed 409.
      if (['cancelled', 'refunded'].includes(status) && paymentMode === 'oxsteed_credit'
        && ['paid', 'partially_refunded'].includes(previousPaymentStatus) && kitchenRemainderCents > 0) {
        const allocated = kitchenCashRemainderCents > 0
          ? await executeAllocatedTenderRefund(client, {
            order: { ...order, restaurant_id: restaurantId },
            kind: 'oxsteed_credit',
            amountCents: kitchenCashRemainderCents,
            grossAmountCents: kitchenRemainderCents,
            currencyCode: normalizeCurrency(order.currency_code),
            baseIdempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
            actorType: 'restaurant_staff',
            source: 'kitchen_oxsteed_credit_refund',
            createdByUserId: req.user?.id || null,
            reason: `Order ${status}`,
            requestIp: req.ip || null,
            metadata: { orderStatus: status, refundReason: 'order_status_transition' },
            fallback: async (fallbackAmountCents) => {
              const refundResult = await refundCreditForReferenceInTransaction(client, {
                referenceType: 'food_order',
                referenceId: String(order.id),
                amountCents: fallbackAmountCents,
                idempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
                actorUserId: req.user?.id || null,
                actorType: 'restaurant_staff',
                reason: `Order ${status}`,
                correlationId: `food-order-status:${order.id}:${status}`,
                requestIp: req.ip || null,
                metadata: { orderId: order.id, orderStatus: status, restaurantId },
              });
              return {
                refunded: true,
                amountCents: fallbackAmountCents,
                refundId: refundResult.transaction?.id != null
                  ? String(refundResult.transaction.id) : null,
                creditTransactionId: refundResult.transaction?.id || null,
                transaction: refundResult.transaction || null,
                replayed: Boolean(refundResult.replayed),
              };
            },
          })
          : { refunded: true, amountCents: 0, portions: [], fallbackResult: { transaction: null, replayed: false } };
        const replayed = Boolean(allocated.fallbackResult?.replayed
          || allocated.portions?.some((portion) => portion.creditRefund?.replayed));
        payment = buildOxsteedCreditPaymentResponse({
          status: 'refunded',
          // Fix14 zero-leg align: a leg-scoped exit reports the
          // leg that moved now (zero when it already exited at
          // the POS), never the whole order total.
          amountCents: allocated.legScoped
            ? allocated.amountCents
            : Number(order.total_cents),
          currencyCode: normalizeCurrency(order.currency_code),
          transaction: allocated.portions?.[0]?.creditRefund?.transaction
            || allocated.fallbackResult?.transaction || null,
          replayed,
          reason: allocated.legAlreadyExited
            ? 'leg_already_exited'
            : (replayed ? 'idempotent_refund_replay' : 'order_status_transition'),
        });
        kitchenRefundSucceeded = true;
        kitchenRefundGrossCents = allocated.grossLegCents ?? kitchenRemainderCents;
      }

      // C5: pay_now orders are charged through Stripe at placement. Cancelling or
      // refunding a paid card order must refund the charge, not just flip the
      // status. The refund is idempotency-keyed per order so retries and the
      // charge.refunded webhook cannot double-refund.
      // Card mode (Stripe Elements destination charge) is refunded the same
      // way; the transfer to the restaurant is reversed with it.
      if (['cancelled', 'refunded'].includes(status)
        && ['pay_now', 'card'].includes(paymentMode)
        && ['paid', 'partially_refunded'].includes(previousPaymentStatus)
        && kitchenRemainderCents > 0
        && order.stripe_payment_intent_id) {
        const cardRefund = kitchenCashRemainderCents > 0
          ? await refundFoodOrderStripePayment(client, {
          order,
          amountCents: kitchenCashRemainderCents,
          restaurantId,
          createdByUserId: req.user?.id || null,
          status,
          destinationCharge: paymentMode === 'card',
        })
          : { refund: null, chargeId: null, posPayment: null };
        payment = {
          mode: paymentMode,
          status: 'refunded',
          amountCents: Number(order.total_cents || 0),
          amount: Number(order.total_cents || 0) / 100,
          currencyCode: normalizeCurrency(order.currency_code),
          refundId: cardRefund.refund?.id || null,
          stripeChargeId: cardRefund.chargeId,
          posPayment: formatPosPayment(cardRefund.posPayment),
        };
        kitchenRefundSucceeded = true;
        // P3-11-F11: the Stripe refund moves customer money off-platform.
        // Stamp the acting operator on the operator audit trail in the same
        // transaction, so the refund cannot commit without attribution.
        await logFoodWalletOperatorAudit(client, {
          restaurantId,
          businessId: restaurant.business_id,
          walletAccountId: null,
          customerId: order.customer_id || null,
          operatorUserId: req.user?.id || null,
          actionType: 'order_card_refund',
          amountCents: Number(order.total_cents || 0),
          currencyCode: normalizeCurrency(order.currency_code),
          correlationId: `food-order-status:${order.id}:${status}`,
          requestIp: req.ip || null,
          metadata: {
            orderId: order.id,
            orderStatus: status,
            paymentMode,
            stripeRefundId: cardRefund.refund?.id || null,
            stripeChargeId: cardRefund.chargeId || null,
            refundReason: 'order_status_transition',
          },
        });
      }

      // A successful kitchen remainder refund completes the order total:
      // stamp the shared counter so admin/agent paths see it as fully
      // refunded instead of refunding the total again.
      if (kitchenRefundSucceeded) {
        // Fix12 C: stamp only the exited leg's gross share beside
        // a mixed tender, so the cash leg stays refundable at the
        // POS instead of being swallowed by the counter excess.
        const stampedMetadata = withRefundedCents(order.metadata,
          kitchenAlreadyRefundedCents + kitchenRefundGrossCents);
        await client.query(
          `UPDATE food_orders SET metadata = $1::jsonb, updated_at = NOW() WHERE id = $2`,
          [JSON.stringify(stampedMetadata), order.id]
        );
        order.metadata = stampedMetadata;
      }

      if (status === 'completed') {
        await consumeInventoryForOrder(client, {
          restaurantId,
          orderId: order.id,
          locationId: order.location_id,
          actorUserId: req.user?.id || null,
        });
        // P3-9-F05: loyalty earn commits in the SAME transaction as the
        // status transition. A separate post-commit transaction meant a
        // throw left the order 'completed' with no points and no retry; now
        // a real earn failure rolls the transition back (fail closed) instead
        // of silently skipping the award. The savepoint preserves the
        // defensive missing-table tolerance: a caught 42P01 inside earn must
        // not poison the order transition on partially-migrated databases.
        await client.query('SAVEPOINT food_loyalty_earn');
        try {
          await earnFoodLoyaltyOnComplete(client, order);
          await client.query('RELEASE SAVEPOINT food_loyalty_earn');
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT food_loyalty_earn');
          throw err;
        }
      } else if (['cancelled', 'refunded'].includes(status)) {
        await releaseInventoryForOrder(client, {
          restaurantId,
          orderId: order.id,
          locationId: order.location_id,
        });
        // Design-review item 54: a completed order already consumed its
        // stock, so cancelling/refunding it restores what was consumed.
        // Release-only paths (never-completed orders) are unaffected:
        // restore only touches 'consumed' reservations.
        inventoryRestore = await restoreInventoryForOrder(client, {
          restaurantId,
          orderId: order.id,
          locationId: order.location_id,
          actorUserId: req.user?.id || null,
          businessId: restaurant.business_id || null,
        });
        // M13: claw back loyalty points earned on completion so refunded
        // orders cannot farm points.
        await clawBackFoodLoyaltyOnRefund(client, order);
      }

      if (order.customer_id) {
        const { emitDomainEvent, foodEventProps } = require('../growth/emit');
        if (status === 'cancelled') {
          await emitDomainEvent(client, 'food.order_cancelled', foodEventProps(order), { userId: order.customer_id });
        }
        if (previousPaymentStatus === 'paid' && order.payment_status === 'refunded') {
          await emitDomainEvent(client, 'food.order_refunded', foodEventProps(order), { userId: order.customer_id });
        }
      }

      return { order, walletRefund, payment, inventoryRestore };
    }, 'food_update_order_status');
    if (transitionResult.pickupCodeRejected) {
      // The wrong-code attempt count committed above; only now refuse.
      throw new AppError(
        transitionResult.pickupCodeRejected === 'pickup_code_locked'
          ? 'Pickup code is locked; a manager must reset it or override the handoff'
          : 'That pickup code does not match this order',
        409, transitionResult.pickupCodeRejected, { attemptsLeft: transitionResult.attemptsLeft });
    }
    const order = transitionResult.order;
    let runnerTask = null;

    // Idempotent retries return the original result without repeating customer
    // messages, loyalty awards, runner transitions, or realtime side effects.
    // (Loyalty earn now runs inside the transition transaction above, and the
    // replay path returns before reaching it, so replays cannot double-award.)
    if (!transitionResult.replayed) {
      emitRestaurantOrder(order.business_id, 'food:order:updated', { order });
      emitRestaurantDisplay(order.restaurant_id, order);

      runnerTask = await syncDeliveryRunnerTaskForOrderStatus(pool, {
        order,
        createdBy: req.user?.id || null,
      });

      // When the kitchen marks an order ready, tell the customer (best-effort,
      // fire-and-forget so a slow SMS/email provider never delays this response).
      if (status === 'ready') {
        notifyFoodOrderReady(order, restaurant);
      }
      // Transactional ladder: accepted / preparing milestones keep the
      // customer informed and pull them back to the tracker.
      if (status === 'accepted' || status === 'preparing') {
        notifyFoodOrderMilestone(order, restaurant, status);
      }
      // P2-8-F08: the per-type order_cancelled / order_refunded SMS had zero
      // callers. Fire-and-forget; opt-in checks and rate limits live in the
      // service.
      if (status === 'cancelled' && order.customer_id) {
        smsNotificationService.sendOrderCancelledSMS(order.customer_id, order.id);
      }
      if (status === 'refunded' && order.customer_id) {
        smsNotificationService.sendOrderRefundedSMS(
          order.customer_id,
          order.id,
          Number(order.total_cents || 0)
        );
      }
      // P3-3-F07: a settled refund notifies the customer in-app + email (the
      // SMS above is opt-in only). walletRefund is only set when the ledger
      // refund actually posted; the oxsteed_credit/Stripe branches throw
      // before reaching here unless the provider confirmed, so a 'refunded'
      // payment there means money moved. Fire-and-forget: the refund is
      // settled and the response must not wait on notification delivery.
      const refundPosted = Boolean(transitionResult.walletRefund)
        || (transitionResult.payment?.status === 'refunded'
          && transitionResult.payment?.mode !== 'wallet_credit'
          && Number(transitionResult.payment?.amountCents ?? order.total_cents ?? 0) > 0);
      if (refundPosted && order.customer_id) {
        notifyRefundIssued({
          userId: order.customer_id,
          idempotencyKey: `food-order:${order.id}:refund-issued`,
          amountCents: Number(transitionResult.payment?.amountCents ?? order.total_cents ?? 0),
          currency: order.currency_code,
          surface: 'food_order',
          referenceId: order.id,
          actionUrl: order.tracking_token ? `/food/track/${order.tracking_token}` : null,
        }).catch((err) => logger.warn('[food] refund notification failed', {
          orderId: order.id,
          error: err.message,
        }));
      }
      // Review P2-9-F13: franchise royalties accrue on food orders too,
      // not just job completion. Non-blocking; the royalty service is
      // idempotent per order. (Loyalty earn is intentionally NOT duplicated
      // here; P3-9-F05 earns in the status-transition transaction above.)
      if (status === 'completed') {
        try {
          const { accrueTerritoryRoyalty } = require('../services/franchiseRoyaltyService');
          // FRA-03 (D-1627): the restaurant's ISO-2 address country
          // scopes the territory-point fallback (legacy orders with no
          // location). Kitchen-screen/device transitions resolve a
          // settings-only restaurant row, so fall back to a one-row
          // lookup; an unresolvable country accrues nothing.
          let royaltyCountry = restaurant.address_country || null;
          if (!royaltyCountry && !order.location_id) {
            try {
              const { rows: [countryRow] } = await pool.query(
                'SELECT address_country FROM food_restaurants WHERE id = $1',
                [order.restaurant_id]
              );
              royaltyCountry = countryRow?.address_country || null;
            } catch { /* fail closed: no country, no territory-point accrual */ }
          }
          await accrueTerritoryRoyalty({
            client: pool,
            amountCents: Number(order.total_cents || 0),
            // Item 44: the order's store governs through the explicit
            // mapping; an unmapped store accrues nothing. Legacy
            // orders with no location fall back to the territory
            // point (the restaurant address) below.
            locationId: order.location_id ?? null,
            city: restaurant.address_city || null,
            region: restaurant.address_state || null,
            country: royaltyCountry,
            sourceType: 'food_order',
            sourceId: String(order.id),
            description: `Territory royalty — food order #${order.id} in ${restaurant.address_city || restaurant.address_state || ''}`,
          });
        } catch (royaltyErr) {
          logger.warn('Failed to accrue franchise royalty for food order (non-fatal)', { error: royaltyErr.message, orderId: order.id });
        }
      }
    }

    // Cashback (slice C): earn at completion, claw back on a
    // refunding transition. Post-commit and best-effort; the sweep
    // reconciles any miss. Replays re-run the idempotent hook so a
    // lost first attempt still lands.
    if (status === 'completed') {
      require('../services/foodCashbackService').hookFoodCashback(order.id, 'earn');
    } else if (['cancelled', 'refunded'].includes(status)) {
      require('../services/foodCashbackService').hookFoodCashback(order.id, 'refund');
    }
    res.json({
      order,
      runnerTask,
      walletRefund: transitionResult.walletRefund || null,
      payment: transitionResult.payment || null,
      inventoryRestore: transitionResult.inventoryRestore || null,
      replayed: Boolean(transitionResult.replayed),
    });
  } catch (err) {
    next(err);
  }
};

exports.resumeFoodCheckoutSession = async (req, res, next) => {
  // H12: if checkout session creation failed after the order was placed (or
  // the customer abandoned the tab), the customer resumes payment here instead
  // of placing a duplicate order. Replays the existing session when one is
  // already stamped on the order.
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    if (!orderId) throw new AppError('Order not found', 404, 'order_not_found');
    const { rows: orderRows } = await pool.query(
      `SELECT fo.*,
              -- Single Connect source of truth: restaurant_connect_accounts
              -- (P0 fix). The session was created on the account stamped in
              -- the order metadata; the live rca row is only a fallback.
              rca.stripe_account_id AS business_stripe_account_id
         FROM food_orders fo
         LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fo.restaurant_id
        WHERE fo.id = $1`,
      [orderId]
    );
    const order = orderRows[0];
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');
    const isCustomer = order.customer_id && req.user?.id === order.customer_id;
    if (!isCustomer) throw new AppError('Order not found', 404, 'order_not_found');
    const paymentMode = order.metadata?.paymentMode || order.metadata?.payment_mode || null;
    if (paymentMode && paymentMode !== 'pay_now') {
      throw new AppError('This order does not use online checkout', 409, 'checkout_not_applicable');
    }
    if (order.payment_status === 'paid') {
      throw new AppError('This order is already paid', 409, 'order_already_paid');
    }
    // Abandon/cancel already restored any bonus tender on this
    // order; resuming checkout would charge total-minus-bonus
    // while the customer holds the bonus again. Only a live,
    // still-unpaid order may resume.
    if (order.status === 'cancelled'
      || !['requires_payment', 'unpaid'].includes(order.payment_status)) {
      throw new AppError('This order can no longer be paid; place a new order', 409, 'order_not_payable');
    }
    const { rows: itemRows } = await pool.query(
      `SELECT foi.quantity, foi.item_name AS name
         FROM food_order_items foi
        WHERE foi.order_id = $1
        ORDER BY foi.id`,
      [orderId]
    );
    const orderItems = itemRows.map((row) => ({
      quantity: Number(row.quantity || 1),
      menuItem: { name: row.name || 'Item' },
    }));
    const result = await createFoodCheckoutSession({
      order,
      orderItems,
      customerEmail: normalizeString(req.user?.email || req.body.guestEmail || req.body.guest_email, 255),
      returnUrl: safeReturnUrl(req.body.returnUrl || req.body.return_url),
      // Creation-time truth first: the session lives on the account stamped
      // in the order metadata. The live rca row is only a fallback.
      connectedAccountId: order.metadata?.stripeCheckout?.connectedAccountId
        || order.metadata?.stripe_checkout?.connectedAccountId
        || order.business_stripe_account_id
        || null,
    });
    res.status(result.replayed ? 200 : 201).json({
      order: result.order,
      payment: result.payment,
      replayed: Boolean(result.replayed),
    });
  } catch (err) {
    next(err);
  }
};

exports.completeCheckout = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    const sessionId = normalizeString(req.query.session_id, 255);
    const returnUrl = safeReturnUrl(req.query.return_url);
    if (!orderId || !sessionId) {
      throw new AppError('Payment session not found', 404, 'payment_session_not_found');
    }
    if (!hasRestaurantStripeCheckout()) {
      throw new AppError('Stripe payments are not configured', 503, 'stripe_not_configured');
    }

    const { rows: orderRows } = await pool.query(
      `SELECT fo.*,
              -- Single Connect source of truth: restaurant_connect_accounts
              -- (P0 fix). The session lives on the account stamped in the
              -- order metadata; the live rca row is only a fallback.
              rca.stripe_account_id AS business_stripe_account_id
         FROM food_orders fo
         LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fo.restaurant_id
        WHERE fo.id = $1`,
      [orderId]
    );
    const order = orderRows[0];
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');

    // Ownership check for the order's customer. food_orders carries
    // customer_id (NULL for true guest carts) — there is no user_id column
    // on this table, so the previous `order.user_id` check never fired.
    // - Anonymous caller on a user-bound cart (customer_id set) → 401: the
    //   session_id alone is not enough; the owner must be signed in.
    // - Signed-in caller on someone else's cart → 403.
    // - Guest carts (customer_id NULL) rely on the Stripe session
    //   verification below. This is a Stripe redirect return URL and must
    //   stay accessible to guests completing checkout.
    const orderCustomerId = order.customer_id || null;
    if (orderCustomerId && !req.user?.id) {
      throw new AppError('Sign in to complete checkout for this order', 401, 'authentication_required');
    }
    if (req.user?.id && orderCustomerId && String(orderCustomerId) !== String(req.user.id)) {
      throw new AppError('Payment does not belong to this order', 403, 'payment_order_mismatch');
    }

    // The session lives on the account stamped in the order metadata at
    // creation; prefer it over the live rca row so retrieval always hits the
    // right Connect account.
    const connectedAccountId = normalizeString(
      order.metadata?.stripeCheckout?.connectedAccountId
        || order.metadata?.stripe_checkout?.connectedAccountId
        || order.business_stripe_account_id,
      255
    );
    const session = await stripe.checkout.sessions.retrieve(
      sessionId,
      connectedAccountId ? { expand: ['payment_intent'], stripeAccount: connectedAccountId } : { expand: ['payment_intent'] }
    );
    const linkedOrderId = session.metadata?.food_order_id || session.client_reference_id;
    if (String(linkedOrderId) !== String(orderId)) {
      throw new AppError('Payment does not belong to this order', 403, 'payment_order_mismatch');
    }

    let updatedOrder = order;
    const completePayable = await loadFoodOrderPayable(pool, order).catch(() => null);
    const expectedSessionAmounts = new Set([
      Number(order.total_cents || 0) - Math.max(0, Number(order.bonus_paid_minor) || 0),
      ...(completePayable ? [completePayable.cashDueCents] : []),
    ]);
    if (session.payment_status === 'paid' && order.status === 'cancelled') {
      // Money landed on a cancelled order (the session was paid in
      // the window before cancel retired it). Never mark it paid
      // or top up the bonus portion; the bonus restore stays
      // withheld and this needs a refund reconciliation, logged
      // loudly for operators instead of silently settling.
      logger.error('[food] checkout session paid for a cancelled order; refund reconciliation required', {
        orderId: order.id, checkoutSessionId: sessionId,
      });
    } else if (session.payment_status === 'paid'
        && (!expectedSessionAmounts.has(Number(session.amount_total))
            || String(session.currency || '').toLowerCase()
              !== String(order.currency_code || '').toLowerCase()
            || (order.metadata?.checkoutSessionId
              && String(order.metadata.checkoutSessionId) !== String(sessionId)))) {
      logger.error('[food] checkout paid amount/session mismatch; refund reconciliation required', {
        orderId: order.id, checkoutSessionId: sessionId,
      });
    } else if (session.payment_status === 'paid') {
      const paymentIntentId = typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent?.id || null;
      const { rows: updatedRows } = await pool.query(
        `UPDATE food_orders
            SET payment_status = 'paid',
                stripe_payment_intent_id = COALESCE($1, stripe_payment_intent_id),
                updated_at = NOW()
          WHERE id = $2 AND status <> 'cancelled'
            AND payment_status IN ('unpaid', 'requires_payment', 'paid')
          RETURNING *`,
        [paymentIntentId, orderId]
      );
      if (!updatedRows[0]) {
        // Concurrent cancel/refund won the race: never mark paid,
        // never top up; refund reconciliation owns the cash leg.
        logger.error('[food] checkout paid but order no longer payable; refund reconciliation required', {
          orderId, checkoutSessionId: sessionId,
        });
        updatedOrder = order;
      } else {
      updatedOrder = updatedRows[0];
      if (Math.max(0, Number(updatedOrder.bonus_paid_minor) || 0) > 0) {
        await require('../services/foodCashbackService')
          .ensureFoodStripeTopUp(updatedOrder.id)
          .catch((err) => logger.warn('Food bonus top-up failed; sweep will retry', {
            orderId: updatedOrder.id, error: err.message,
          }));
      }
      await promoRedemption.markRedeemed(pool, { surface: 'food', referenceId: orderId });
      emitRestaurantOrder(updatedOrder.business_id, 'food:order:updated', { order: updatedOrder });
      // P2-8-F08: the per-type payment_confirmed SMS had zero callers.
      // Fire-and-forget; opt-in checks and rate limits live in the service.
      if (updatedOrder.customer_id) {
        smsNotificationService.sendPaymentConfirmedSMS(updatedOrder.customer_id, updatedOrder.id);
      }
      }
    }

    if (returnUrl) {
      return res.redirect(returnUrl);
    }

    res
      .status(200)
      .type('html')
      .send(checkoutCompletionHtml({
        title: session.payment_status === 'paid' ? 'Payment complete' : 'Checkout received',
        detail: session.payment_status === 'paid'
          ? `Order #${updatedOrder.queue_number} has been marked paid.`
          : `Order #${updatedOrder.queue_number} is still waiting for payment confirmation.`,
      }));
  } catch (err) {
    next(err);
  }
};

exports.cancelCheckout = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    const trackingToken = normalizeString(req.query.tracking_token || req.query.trackingToken, 255);
    const returnUrl = safeReturnUrl(req.query.return_url);
    if (!orderId || !trackingToken) throw new AppError('Order not found', 404, 'order_not_found');

    const { rows } = await pool.query(
      `SELECT queue_number
         FROM food_orders
        WHERE id = $1
          AND metadata->>'trackingToken' = $2`,
      [orderId, hashTrackingToken(trackingToken)]
    );
    let order = rows[0];
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');

    if (returnUrl) {
      return res.redirect(returnUrl);
    }

    res
      .status(200)
      .type('html')
      .send(checkoutCompletionHtml({
        title: 'Checkout cancelled',
        detail: `Order #${order.queue_number} is still open. You can return to the app to pay later or settle at the counter.`,
      }));
  } catch (err) {
    next(err);
  }
};

// Portal Phase 0: the narrow employee-portal bootstrap. The portal
// used to load GET /food/my/restaurants (the merchant payload: every
// restaurant column, Connect account ids, permissions, pay URL) just
// to render a staff home. This returns only what the portal renders:
// brand, currency, timezone, the caller's identity and role, the
// stores they can pick, and per-store whether clock-in will ask for a
// PIN or location (so the UI asks only when required, above the
// button, with the reason). Non-members get 404 and nothing else.
exports.getEmployeePortalBootstrap = async (req, res, next) => {
  try {
    const restaurantId = Number(req.params.restaurantId);
    if (!Number.isInteger(restaurantId) || restaurantId <= 0) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const { rows: [restaurant] } = await pool.query(
      `SELECT fr.id, fr.business_id, fr.display_name, fr.logo_url,
              fr.brand_accent_hex, fr.currency_code, fr.timezone,
              CASE
                WHEN fr.owner_user_id = $1 OR b.user_id = $1 THEN 'owner'
                ELSE bm.role
              END AS effective_role,
              bm.id AS effective_membership_id,
              -- display_name_preference is an enum (first_name/full_name/
              -- business_name), never a name itself.
              NULLIF(trim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '')
                AS employee_name
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users u ON u.id = $1 AND u.deleted_at IS NULL
         LEFT JOIN business_members bm
           ON bm.business_id = fr.business_id
          AND bm.member_id = $1
          AND bm.status = 'active'
          AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
        WHERE fr.id = $2
          AND b.deleted_at IS NULL
          AND (fr.owner_user_id = $1 OR b.user_id = $1 OR bm.id IS NOT NULL)`,
      [req.user.id, restaurantId]
    );
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    // Assigned-store employees only ever see (and can only pick) their
    // granted stores; offering a store clock-in will 403 on is a dead
    // end and discloses other stores' PIN/location requirements.
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const scopedLocationIds = locationScope.mode === 'assigned'
      ? locationScope.location_ids : null;
    const [{ rows: locations }, { rows: mine }] = await Promise.all([
      pool.query(
        `SELECT l.id, l.name, l.is_primary, l.timezone, l.status,
                (l.latitude IS NOT NULL AND l.longitude IS NOT NULL) AS location_required,
                EXISTS (
                  SELECT 1 FROM restaurant_staff_pins pin
                   WHERE pin.restaurant_id = l.restaurant_id
                     AND pin.staff_user_id = $1
                     AND pin.is_active = TRUE
                     AND (pin.location_id IS NOT DISTINCT FROM l.id OR pin.location_id IS NULL)
                ) AS pin_required
           FROM restaurant_locations l
          WHERE l.restaurant_id = $2 AND l.status IN ('active', 'paused')
            AND ($3::bigint[] IS NULL OR l.id = ANY($3::bigint[]))
          ORDER BY l.is_primary DESC, l.id`,
        [req.user.id, restaurantId, scopedLocationIds]
      ),
      pool.query(
        `SELECT DISTINCT fr.id, fr.display_name
           FROM food_restaurants fr
           JOIN businesses b ON b.id = fr.business_id AND b.deleted_at IS NULL
           LEFT JOIN business_members bm
             ON bm.business_id = fr.business_id
            AND bm.member_id = $1
            AND bm.status = 'active'
            AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
          WHERE fr.owner_user_id = $1 OR b.user_id = $1 OR bm.id IS NOT NULL
          ORDER BY fr.display_name, fr.id`,
        [req.user.id]
      ),
    ]);
    return res.json({
      restaurant: {
        id: restaurant.id,
        business_id: restaurant.business_id,
        display_name: restaurant.display_name,
        logo_url: restaurant.logo_url,
        brand_accent_hex: restaurant.brand_accent_hex,
        currency_code: restaurant.currency_code,
        timezone: restaurant.timezone,
      },
      employee: { name: restaurant.employee_name, role: restaurant.effective_role },
      locations,
      my_restaurants: mine,
    });
  } catch (err) {
    return next(err);
  }
};

exports.listMyRestaurants = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT fr.*,
              -- Single Connect source of truth: restaurant_connect_accounts
              -- (P0 fix). No fallback to the legacy businesses.stripe_account_id.
              rca.stripe_account_id AS business_stripe_account_id,
              rca.charges_enabled AS business_stripe_charges_enabled,
              rca.payouts_enabled AS business_stripe_payouts_enabled,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', l.id, 'name', l.name, 'status', l.status, 'is_primary', l.is_primary
                ) ORDER BY l.is_primary DESC, l.id), '[]'::jsonb)
                 FROM restaurant_locations l WHERE l.restaurant_id = fr.id) AS locations,
              CASE
                WHEN fr.owner_user_id = $1 OR b.user_id = $1 THEN 'owner'
                ELSE bm.role
              END AS effective_role,
              bm.id AS effective_membership_id
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
         LEFT JOIN business_members bm
           ON bm.business_id = fr.business_id
          AND bm.member_id = $1
          AND bm.status = 'active'
        WHERE fr.owner_user_id = $1
           OR b.user_id = $1
           OR bm.id IS NOT NULL
        ORDER BY fr.created_at DESC`,
      [req.user.id]
    );
    const restaurants = await Promise.all(rows.map(async (restaurant) => {
      const oxsteed_pay_url = await getOwnerOxsteedPayUrl(restaurant.business_id);
      if (restaurant.effective_role === 'owner') {
        return { ...await storefrontImages.merchantQr(restaurant), permissions: ['*'], oxsteed_pay_url };
      }
      const { permissions } = await permissionsService.getEffectivePermissions({
        businessId: restaurant.business_id,
        userId: req.user.id,
        role: restaurant.effective_role,
        membershipId: restaurant.effective_membership_id,
      });
      return { ...await storefrontImages.merchantQr(restaurant, { preview: permissionsService.hasAny(permissions, ['restaurant.manage','settings.manage']) }), permissions: [...permissions].sort(), oxsteed_pay_url };
    }));
    res.json({ restaurants });
  } catch (err) {
    next(err);
  }
};

const RESTAURANT_PATCH_FIELDS = {
  displayName: { column: 'display_name', value: (v) => normalizeString(v, 160) },
  description: { column: 'description', value: (v) => normalizeString(v, 2000) },
  phone: { column: 'phone', value: (v) => normalizeString(v, 40) },
  website: { column: 'website', value: (v) => normalizeString(v, 255) },
  coverPhotoUrl: { column: 'cover_photo_url', value: (v) => normalizeString(v, 1000) },
  logoUrl: { column: 'logo_url', value: (v) => normalizeString(v, 1000) },
  addressStreet: { column: 'address_street', value: (v) => normalizeString(v, 255) },
  addressCity: { column: 'address_city', value: (v) => normalizeString(v, 120) },
  addressState: { column: 'address_state', value: (v) => normalizeString(v, 120) },
  addressZip: { column: 'address_zip', value: (v) => normalizeString(v, 40) },
  addressCountry: { column: 'address_country', value: (v) => normalizeCountry(v) },
  latitude: { column: 'latitude', value: (v) => (Number.isFinite(Number(v)) ? Number(v) : null) },
  longitude: { column: 'longitude', value: (v) => (Number.isFinite(Number(v)) ? Number(v) : null) },
  timezone: { column: 'timezone', value: (v) => normalizeIanaTimezone(v) || 'UTC' },
  currencyCode: { column: 'currency_code', value: (v) => normalizeCurrency(v) },
  cuisineTags: { column: 'cuisine_tags', value: (v) => normalizeTextArray(v) },
  dietaryTags: { column: 'dietary_tags', value: (v) => normalizeDietaryTags(v) },
  prepTimeMin: { column: 'prep_time_min', value: (v) => parsePositiveInt(v, 15) },
  estimatedDeliveryMinutes: { column: 'estimated_delivery_minutes', value: (v) => parsePositiveInt(v, 30) },
  priceLevel: { column: 'price_level', value: (v) => normalizePriceLevel(v) },
  isAcceptingOrdersNow: { column: 'is_accepting_orders_now', value: (v) => normalizeBoolean(v, true) },
  temporarilyClosedUntil: { column: 'temporarily_closed_until', value: (v) => parseOptionalFutureDate(v) },
  minimumOrderCents: { column: 'minimum_order_cents', value: (v) => parseNonNegativeInt(v, 0) },
  deliveryFeeCents: { column: 'delivery_fee_cents', value: (v) => parseNonNegativeInt(v, 0) },
  serviceAreaRadiusMeters: { column: 'service_area_radius_meters', value: (v) => parseOptionalPositiveInt(v) },
  deliveryRadiusMeters: { column: 'delivery_radius_meters', value: (v) => parseOptionalPositiveInt(v) },
  acceptsOnlineOrders: { column: 'accepts_online_orders', value: (v) => v !== false },
  acceptsInStoreOrders: { column: 'accepts_in_store_orders', value: (v) => v !== false },
  kitchenDisplayEnabled: { column: 'kitchen_display_enabled', value: (v) => v !== false },
  brandAccentHex: { column: 'brand_accent_hex', value: (v) => normalizeBrandAccentHex(v) },
  operatingHours: { column: 'operating_hours', value: (v) => normalizeHoursInput(v) },
  taxRateBps: { column: 'tax_rate_bps', value: (v) => Math.max(0, Math.min(10000, Math.round(Number(v) || 0))) },
};
function normalizeRestaurantCheckoutSettingsPatch(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const patch = {};
  if (settings.requireGuestNameForPickup !== undefined || settings.require_guest_name_for_pickup !== undefined) {
    patch.requireGuestNameForPickup = normalizeBoolean(
      settings.requireGuestNameForPickup ?? settings.require_guest_name_for_pickup,
      true
    );
  }
  if (settings.requireContactForUpdates !== undefined || settings.require_contact_for_updates !== undefined) {
    patch.requireContactForUpdates = normalizeBoolean(
      settings.requireContactForUpdates ?? settings.require_contact_for_updates,
      false
    );
  }
  return patch;
}

// F-33: online order pacing setting. Stored in food_restaurants.settings as
// onlineOrderPacingMaxPer15Min (accepted orders per rolling 15-minute
// window for the online channel; 0 disables pacing).
function normalizeFoodPacingSettingsPatch(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const raw = settings.onlineOrderPacingMaxPer15Min ?? settings.online_order_pacing_max_per_15_min;
  if (raw === undefined) return {};
  const value = Math.floor(Number(raw));
  if (!Number.isFinite(value)) return {};
  return { onlineOrderPacingMaxPer15Min: Math.max(0, Math.min(1000, value)) };
}

// F-04: fire-on-pay kitchen ticket mode. Stored in
// food_restaurants.settings as kitchenFireMode; a per-store
// restaurant_locations.kitchen_fire_mode overrides it (NULL inherits).
function normalizeKitchenFireSettingsPatch(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const { normalizeKitchenFireMode } = require('../services/restaurantKitchenFireService');
  const raw = settings.kitchenFireMode ?? settings.kitchen_fire_mode;
  if (raw === undefined) return {};
  const mode = normalizeKitchenFireMode(raw);
  if (!mode) return {};
  return { kitchenFireMode: mode };
}

function normalizeFoodExternalPaymentSettingsPatch(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const patch = {};
  if (settings.externalPaymentEnabled !== undefined || settings.external_payment_enabled !== undefined) {
    patch.externalPaymentEnabled = normalizeBoolean(
      settings.externalPaymentEnabled ?? settings.external_payment_enabled,
      false
    );
  }
  if (settings.requireExternalPaymentProof !== undefined || settings.require_external_payment_proof !== undefined) {
    patch.requireExternalPaymentProof = normalizeBoolean(
      settings.requireExternalPaymentProof ?? settings.require_external_payment_proof,
      false
    );
  }
  if (settings.externalPaymentLabel !== undefined || settings.external_payment_label !== undefined) {
    patch.externalPaymentLabel = normalizeString(
      settings.externalPaymentLabel ?? settings.external_payment_label,
      120
    );
  }
  if (settings.externalPaymentHandle !== undefined || settings.external_payment_handle !== undefined) {
    patch.externalPaymentHandle = normalizeString(
      settings.externalPaymentHandle ?? settings.external_payment_handle,
      120
    );
  }
  if (settings.externalPaymentInstructions !== undefined || settings.external_payment_instructions !== undefined) {
    patch.externalPaymentInstructions = normalizeString(
      settings.externalPaymentInstructions ?? settings.external_payment_instructions,
      2000
    );
  }
  if (settings.externalPaymentReferenceHint !== undefined || settings.external_payment_reference_hint !== undefined) {
    patch.externalPaymentReferenceHint = normalizeString(
      settings.externalPaymentReferenceHint ?? settings.external_payment_reference_hint,
      255
    );
  }
  if (settings.externalPaymentQrUrl !== undefined || settings.external_payment_qr_url !== undefined) {
    patch.externalPaymentQrUrl = normalizeString(
      settings.externalPaymentQrUrl ?? settings.external_payment_qr_url,
      2000
    );
  }
  return patch;
}

function normalizeFoodExternalPaymentSubmission(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const proofInput = value.proof && typeof value.proof === 'object' && !Array.isArray(value.proof) ? value.proof : {};
  const method = normalizeString(value.method ?? value.paymentMethod ?? value.payment_method, 80);
  const attachmentUrl = normalizeString(
    value.attachmentUrl
      ?? value.attachment_url
      ?? value.receiptUrl
      ?? value.receipt_url
      ?? proofInput.attachmentUrl
      ?? proofInput.attachment_url
      ?? proofInput.url
      ?? proofInput.receiptUrl
      ?? proofInput.receipt_url,
    2000
  );
  const attachmentKey = normalizeString(
    value.attachmentKey
      ?? value.attachment_key
      ?? value.receiptKey
      ?? value.receipt_key
      ?? proofInput.attachmentKey
      ?? proofInput.attachment_key
      ?? proofInput.key
      ?? proofInput.receiptKey
      ?? proofInput.receipt_key,
    512
  );
  const attachmentName = normalizeString(
    value.attachmentName
      ?? value.attachment_name
      ?? value.receiptName
      ?? value.receipt_name
      ?? proofInput.attachmentName
      ?? proofInput.attachment_name
      ?? proofInput.name
      ?? proofInput.receiptName
      ?? proofInput.receipt_name,
    255
  );
  const attachmentType = normalizeString(
    value.attachmentType
      ?? value.attachment_type
      ?? value.receiptType
      ?? value.receipt_type
      ?? proofInput.attachmentType
      ?? proofInput.attachment_type
      ?? proofInput.type
      ?? proofInput.receiptType
      ?? proofInput.receipt_type,
    120
  );
  const reference = normalizeString(value.reference ?? value.paymentReference ?? value.payment_reference ?? value.confirmationNumber ?? value.confirmation_number, 120);
  const note = normalizeString(value.note ?? value.message ?? value.memo, 1000);
  const handle = normalizeString(value.handle ?? value.paymentHandle ?? value.payment_handle, 120);
  const label = normalizeString(value.label ?? value.paymentLabel ?? value.payment_label, 120);
  const instructions = normalizeString(value.instructions ?? value.paymentInstructions ?? value.payment_instructions, 2000);
  const referenceHint = normalizeString(value.referenceHint ?? value.reference_hint, 255);
  const qrUrl = normalizeString(value.qrUrl ?? value.qr_url, 2000);
  const proofRequiredRaw = value.proofRequired ?? value.proof_required;
  const receiptConfirmedRaw = value.receiptConfirmed ?? value.receipt_confirmed;
  const proofRequired = proofRequiredRaw === undefined || proofRequiredRaw === null
    ? null
    : normalizeBoolean(proofRequiredRaw, false);
  const receiptConfirmed = receiptConfirmedRaw === undefined || receiptConfirmedRaw === null
    ? null
    : normalizeBoolean(receiptConfirmedRaw, false);
  const attachmentSizeBytesRaw = value.attachmentSizeBytes
    ?? value.attachment_size_bytes
    ?? value.sizeBytes
    ?? value.size_bytes
    ?? proofInput.attachmentSizeBytes
    ?? proofInput.attachment_size_bytes
    ?? proofInput.sizeBytes
    ?? proofInput.size_bytes;
  const attachmentSizeBytes = attachmentSizeBytesRaw === undefined || attachmentSizeBytesRaw === null
    ? null
    : Number.isFinite(Number(attachmentSizeBytesRaw))
      ? Number(attachmentSizeBytesRaw)
      : null;
  const proof = {
    method,
    reference,
    note,
    handle,
    label,
    instructions,
    referenceHint,
    proofRequired,
    receiptConfirmed,
    qrUrl,
    attachmentUrl,
    attachmentKey,
    attachmentName,
    attachmentType,
    attachmentSizeBytes,
    ...(attachmentUrl ? {
      proof: {
        attachmentUrl,
        attachmentKey,
        attachmentName,
        attachmentType,
        attachmentSizeBytes,
      },
    } : {}),
  };
  if (!Object.values(proof).some((entry) => {
    if (entry === null || entry === undefined) return false;
    if (typeof entry === 'number') return true;
    return String(entry).trim() !== '';
  })) {
    return null;
  }
  return proof;
}
const OWNER_SETTABLE_STATUS = new Set(['draft', 'active', 'paused']);

exports.updateRestaurant = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurantAccess = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantManage(restaurantAccess);

    const sets = [];
    const params = [];
    for (const [key, spec] of Object.entries(RESTAURANT_PATCH_FIELDS)) {
      const snake = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      const raw = req.body[key] !== undefined ? req.body[key] : req.body[snake];
      if (raw === undefined) continue;
      params.push(spec.value(raw));
      sets.push(`${spec.column} = $${params.length}`);
    }
    const settingsInput = req.body.settings || req.body.restaurantSettings || req.body.restaurant_settings;
    const settingsPatch = {
      ...normalizeRestaurantCheckoutSettingsPatch(settingsInput),
      ...normalizeFoodExternalPaymentSettingsPatch(settingsInput),
      ...normalizeFoodPacingSettingsPatch(settingsInput),
      ...normalizeKitchenFireSettingsPatch(settingsInput),
    };
    if (Object.prototype.hasOwnProperty.call(settingsPatch, 'externalPaymentQrUrl')) {
      settingsPatch.externalPaymentQrUrl = storefrontImages.normalizeWrite(
        settingsPatch.externalPaymentQrUrl, restaurantAccess, 'qr', storefrontImages.qrValue(restaurantAccess.settings));
    }
    // G8 S1: fee/radius mirrors stay in sync with the canonical columns,
    // whichever spelling the caller used, so no reader sees a stale value.
    const feeRaw = req.body.deliveryFeeCents !== undefined ? req.body.deliveryFeeCents
      : req.body.delivery_fee_cents !== undefined ? req.body.delivery_fee_cents
      : settingsInput?.deliveryFeeCents !== undefined ? settingsInput.deliveryFeeCents
      : settingsInput?.delivery_fee_cents;
    if (feeRaw !== undefined) {
      const feeValue = parseNonNegativeInt(feeRaw, 0);
      settingsPatch.deliveryFeeCents = feeValue;
      if (!sets.some((x) => x.startsWith('delivery_fee_cents'))) {
        params.push(feeValue);
        sets.push(`delivery_fee_cents = $${params.length}`);
      }
    }
    const radiusSet = sets.findIndex((x) => x.startsWith('delivery_radius_meters') || x.startsWith('service_area_radius_meters'));
    if (radiusSet >= 0) {
      // Canonical spelling wins when both were sent; mirror to the other.
      const canonicalIdx = sets.findIndex((x) => x.startsWith('delivery_radius_meters'));
      const valueIdx = Number(sets[canonicalIdx >= 0 ? canonicalIdx : radiusSet].match(/\$(\d+)/)[1]) - 1;
      for (const col of ['delivery_radius_meters', 'service_area_radius_meters']) {
        const idx = sets.findIndex((x) => x.startsWith(col));
        if (idx >= 0) sets[idx] = `${col} = $${valueIdx + 1}`;
        else sets.push(`${col} = $${valueIdx + 1}`);
      }
    }
    if (Object.keys(settingsPatch).length > 0) {
      params.push(JSON.stringify(settingsPatch));
      sets.push(`settings = COALESCE(settings, '{}'::jsonb) || $${params.length}::jsonb`);
    }
    const status = normalizeString(req.body.status, 24);
    if (status) {
      if (!OWNER_SETTABLE_STATUS.has(status)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          status: 'Status must be draft, active, or paused',
        });
      }
      params.push(status);
      sets.push(`status = $${params.length}`);
      sets.push(`discovery_status = ${status === 'active' ? "'visible'" : "'hidden'"}`);
    }
    if (sets.length === 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', { body: 'No updatable fields provided' });
    }
    // G8 S1 (393): pausing must not silently bypass open orders. The
    // emergency-closure flow dispositions and notices them; a plain pause
    // leaves them to finish, which the operator must acknowledge first.
    const pausing = status === 'paused'
      || (sets.some((x) => x.startsWith('is_accepting_orders_now')) && (req.body.isAcceptingOrdersNow === false || req.body.is_accepting_orders_now === false));
    const acknowledgeOpenOrders = req.body.acknowledgeOpenOrders === true || req.body.acknowledge_open_orders === true;
    if (pausing && !acknowledgeOpenOrders) {
      const { rows: [current] } = await pool.query(
        `SELECT status, is_accepting_orders_now,
                (SELECT COUNT(*)::int FROM food_orders WHERE restaurant_id = $1 AND status IN ('received','accepted','preparing','ready')) AS open_orders
           FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      );
      const alreadyPaused = status === 'paused' ? current?.status === 'paused' : current?.is_accepting_orders_now === false;
      if (current && !alreadyPaused && current.open_orders > 0) {
        throw new AppError(
          'Open orders need a disposition and customer notice, or an explicit acknowledgement that they will finish while paused',
          409,
          'pause_open_orders_acknowledgement_required',
          { openOrders: current.open_orders }
        );
      }
    }

    params.push(restaurantId);
    const restaurant = await withTransaction(pool, async (client) => {
      if (status === 'active' && require('../services/access/flags').businessEnforcement() !== 'off') {
        const { rows: [business] } = await client.query(
          'SELECT user_id, published_at FROM businesses WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [restaurantAccess.business_id],
        );
        if (!business?.published_at) {
          const businessGate = require('../services/access/businessGate');
          const gate = await businessGate.checkPublish(client, {
            userId: business?.user_id || restaurantAccess.owner_user_id,
            businessId: restaurantAccess.business_id,
            kind: 'restaurant',
          });
          if (!gate.allowed) throw new AppError(businessGate.gateMessage(gate), 403, gate.code);
        }
      }
      let updated;
      try {
        ({ rows: [updated] } = await client.query(
          `UPDATE food_restaurants SET ${sets.join(', ')}, updated_at = NOW()
            WHERE id = $${params.length}
            RETURNING *`,
          params
        ));
      } catch (updateErr) {
        const missingCol = updateErr && (
          updateErr.code === '42703'
          || /column .* does not exist/i.test(String(updateErr.message || ''))
        );
        const discoverySet = sets.some((s) => s.startsWith('discovery_status'));
        if (!missingCol || !discoverySet) throw updateErr;
        logger.warn('updateRestaurant: discovery_status missing; retrying without it', {
          restaurantId,
          err: updateErr.message,
          code: updateErr.code,
        });
        const fallbackSets = sets.filter((s) => !s.startsWith('discovery_status'));
        ({ rows: [updated] } = await client.query(
          `UPDATE food_restaurants SET ${fallbackSets.join(', ')}, updated_at = NOW()
            WHERE id = $${params.length}
            RETURNING *`,
          params
        ));
      }

      if (status === 'active') {
        const { rows: [readiness] } = await client.query(
          `SELECT COUNT(*)::int AS menu_item_count
             FROM food_menu_items
            WHERE restaurant_id = $1 AND is_available = TRUE`,
          [restaurantId]
        );
        const missing = [];
        if (!updated.display_name?.trim()) missing.push('name');
        if (!updated.address_city?.trim()) missing.push('location');
        if (Number(readiness?.menu_item_count || 0) < 1) missing.push('menu');
        if (missing.length) {
          throw new AppError('Complete restaurant setup before publishing', 409, 'restaurant_setup_incomplete', { missing });
        }
      }

      if (status && updated.business_id) {
        const active = status === 'active';
        const paused = status === 'paused';
        await client.query(
          `UPDATE businesses
              SET business_kind = 'restaurant', business_mode = 'food', industry_category = 'food',
                  setup_status = $1, is_active = TRUE, is_listed = $2,
                  published_at = CASE WHEN $2 THEN COALESCE(published_at, NOW()) ELSE published_at END,
                  profile_version = profile_version + 1,
                  updated_at = NOW()
            WHERE id = $3`,
          [active || paused ? 'active' : 'in_progress', active, updated.business_id]
        );
        await client.query(
          `INSERT INTO business_audit_log
             (business_id, actor_user_id, actor_role, action, target_type, target_id, after_state, impersonated_by)
           VALUES ($1,$2,$3,$4,'restaurant',$5,$6::jsonb,$7)`,
          [
            updated.business_id,
            req.user.id,
            restaurantAccess.effective_role,
            active ? 'business.published' : 'business.restaurant_status_changed',
            updated.id,
            JSON.stringify({ status }),
            // Audit fix, finding 35: stamp impersonated_by (NULL direct).
            req.impersonatedBy || null,
          ]
        );
      }

      // F-20: tax-rate and settings changes are money-relevant and were
      // previously invisible in the audit trail. Log before/after for the
      // fields that actually changed, in the same transaction.
      if (updated.business_id) {
        const beforeSettings = restaurantAccess.settings && typeof restaurantAccess.settings === 'object'
          ? restaurantAccess.settings
          : {};
        const priorChanged = {};
        const nextChanged = {};
        if (Number(updated.tax_rate_bps) !== Number(restaurantAccess.tax_rate_bps)) {
          priorChanged.tax_rate_bps = restaurantAccess.tax_rate_bps;
          nextChanged.tax_rate_bps = updated.tax_rate_bps;
        }
        for (const key of Object.keys(settingsPatch)) {
          const beforeValue = beforeSettings[key] ?? null;
          const afterValue = updated.settings && typeof updated.settings === 'object'
            ? (updated.settings[key] ?? null)
            : null;
          if (JSON.stringify(beforeValue) !== JSON.stringify(afterValue)) {
            priorChanged[`settings.${key}`] = beforeValue;
            nextChanged[`settings.${key}`] = afterValue;
          }
        }
        if (Object.keys(nextChanged).length > 0) {
          await logBusinessAction(req, {
            client,
            business_id: updated.business_id,
            actor_role: restaurantAccess.effective_role,
            action: 'restaurant.settings.updated',
            target_type: 'restaurant',
            target_id: updated.id,
            before_state: priorChanged,
            after_state: nextChanged,
          });
        }
      }
      return updated;
    }, 'restaurant_update');
    res.json({ restaurant: await storefrontImages.merchantQr(restaurant) });
  } catch (err) {
    next(err);
  }
};

exports.updateMenuCategory = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const categoryId = parsePositiveInt(req.params.categoryId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const { rows: [existingCategory] } = await pool.query(
      'SELECT * FROM food_menu_categories WHERE id = $1 AND restaurant_id = $2',
      [categoryId, restaurantId]
    );
    const { rows: [category] } = await pool.query(
      `UPDATE food_menu_categories
          SET name = COALESCE($1, name),
              description = COALESCE($2, description),
              sort_order = COALESCE($3, sort_order),
              is_active = COALESCE($4, is_active),
              updated_at = NOW()
        WHERE id = $5 AND restaurant_id = $6
        RETURNING *`,
      [
        normalizeString(req.body.name, 120),
        normalizeString(req.body.description, 1000),
        Number.isFinite(Number(req.body.sortOrder ?? req.body.sort_order)) ? Number(req.body.sortOrder ?? req.body.sort_order) : null,
        typeof (req.body.isActive ?? req.body.is_active) === 'boolean' ? (req.body.isActive ?? req.body.is_active) : null,
        categoryId,
        restaurantId,
      ]
    );
    if (!category) throw new AppError('Category not found', 404, 'category_not_found');
    await auditFoodChange(req, restaurant, {
      action: 'menu.category.updated',
      target_type: 'menu_category',
      target_id: category.id,
      before_state: menuCategoryAuditSnapshot(existingCategory),
      after_state: menuCategoryAuditSnapshot(category),
    });
    res.json({ category });
  } catch (err) {
    next(err);
  }
};

exports.deleteMenuCategory = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const categoryId = parsePositiveInt(req.params.categoryId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const { rows: [existingCategory] } = await pool.query(
      'SELECT * FROM food_menu_categories WHERE id = $1 AND restaurant_id = $2',
      [categoryId, restaurantId]
    );
    const { rowCount } = await pool.query(
      `DELETE FROM food_menu_categories WHERE id = $1 AND restaurant_id = $2`,
      [categoryId, restaurantId]
    );
    if (!rowCount) throw new AppError('Category not found', 404, 'category_not_found');
    await auditFoodChange(req, restaurant, {
      action: 'menu.category.deleted',
      target_type: 'menu_category',
      target_id: categoryId,
      before_state: menuCategoryAuditSnapshot(existingCategory),
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
};

exports.updateMenuItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);

    const sets = [];
    const params = [];
    const add = (column, value, cast = '') => {
      params.push(value);
      sets.push(`${column} = $${params.length}${cast}`);
    };
    const has = (...keys) => keys.some((key) => Object.prototype.hasOwnProperty.call(req.body, key));

    if (has('name')) {
      const name = normalizeString(req.body.name, 160);
      if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
      add('name', name);
    }
    if (has('description')) add('description', normalizeString(req.body.description, 2000));
    if (has('imageUrl', 'image_url')) {
      const { rows: [currentImage] } = await pool.query('SELECT image_url FROM food_menu_items WHERE id = $1 AND restaurant_id = $2', [itemId, restaurantId]);
      add('image_url', storefrontImages.normalizeWrite(normalizeString(req.body.imageUrl ?? req.body.image_url, 1000), restaurant, 'menu', currentImage?.image_url));
    }
    if (has('priceCents', 'price_cents')) {
      add('price_cents', parseMoneyCents(req.body.priceCents ?? req.body.price_cents, 'priceCents'));
    }
    if (has('categoryId', 'category_id')) {
      add('category_id', parsePositiveInt(req.body.categoryId ?? req.body.category_id));
    }
    if (has('isAvailable', 'is_available')) {
      const available = req.body.isAvailable ?? req.body.is_available;
      if (typeof available !== 'boolean') {
        throw new AppError('Validation failed', 400, 'validation_failed', { isAvailable: 'Availability must be true or false' });
      }
      params.push(available);
      sets.push(`manual_available = $${params.length}`);
      sets.push(`is_available = $${params.length} AND inventory_available`);
    }
    if (has('sortOrder', 'sort_order')) {
      const sortOrder = Number(req.body.sortOrder ?? req.body.sort_order);
      if (!Number.isFinite(sortOrder)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { sortOrder: 'Sort order must be a number' });
      }
      add('sort_order', Math.round(sortOrder));
    }
    if (has('tags')) add('tags', normalizeTextArray(req.body.tags, 20));
    if (has('allergens')) add('allergens', normalizeTextArray(req.body.allergens, 20));
    if (has('taxRateBps', 'tax_rate_bps')) {
      add('tax_rate_bps', normalizeMenuTaxRate(req.body.taxRateBps ?? req.body.tax_rate_bps));
    }
    if (has('taxCategory', 'tax_category')) {
      add('tax_category', normalizeTaxCategory(req.body.taxCategory ?? req.body.tax_category));
    }
    if (has('taxExempt', 'tax_exempt')) {
      const taxExempt = req.body.taxExempt ?? req.body.tax_exempt;
      if (typeof taxExempt !== 'boolean') {
        throw new AppError('Validation failed', 400, 'validation_failed', { taxExempt: 'Tax exemption must be true or false' });
      }
      add('tax_exempt', taxExempt);
    }
    if (has('publicationStatus', 'publication_status')) {
      const status = req.body.publicationStatus ?? req.body.publication_status;
      if (!['draft', 'published'].includes(status)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { publicationStatus: 'Use draft or published' });
      }
      add('publication_status', status);
    }
    if (has('archived')) {
      sets.push(req.body.archived ? 'archived_at = NOW()' : 'archived_at = NULL');
    }
    if (has('availabilitySchedule', 'availability_schedule')) {
      const schedule = req.body.availabilitySchedule ?? req.body.availability_schedule;
      if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { availabilitySchedule: 'Schedule must be an object' });
      }
      add('availability_schedule', JSON.stringify(schedule), '::jsonb');
    }

    if (!sets.length) {
      throw new AppError('Validation failed', 400, 'validation_failed', { body: 'No updatable fields provided' });
    }
    sets.push('updated_at = NOW()');
    params.push(itemId, restaurantId);
    // F-20: capture the before image for the audit trail.
    const { rows: [existingItem] } = await pool.query(
      'SELECT * FROM food_menu_items WHERE id = $1 AND restaurant_id = $2',
      [itemId, restaurantId]
    );
    const { rows: [item] } = await pool.query(
      `UPDATE food_menu_items SET ${sets.join(', ')}
        WHERE id = $${params.length - 1} AND restaurant_id = $${params.length}
        RETURNING *`,
      params
    );
    if (!item) throw new AppError('Menu item not found', 404, 'menu_item_not_found');
    await auditFoodChange(req, restaurant, {
      action: 'menu.item.updated',
      target_type: 'menu_item',
      target_id: item.id,
      before_state: menuItemAuditSnapshot(existingItem),
      after_state: menuItemAuditSnapshot(item),
    });
    // Audit fix (P2-3-F13): availability/menu edits can break publish
    // readiness (restaurants need at least one available menu item).
    // Re-check and auto-unpublish if the business is now incomplete.
    let unpublishedByMenuEdit = false;
    let unpublishMissing = [];
    if (restaurant.business_id) {
      const guard = await maybeUnpublishBusinessIfIncomplete(pool, restaurant.business_id, {
        actorUserId: req.user.id, actorRole: 'owner',
        impersonatedBy: req.impersonatedBy || null,
      });
      unpublishedByMenuEdit = guard.unpublished;
      unpublishMissing = guard.missing;
    }
    res.json(unpublishedByMenuEdit
      ? { item, businessUnpublished: true, unpublishMissing }
      : { item });
  } catch (err) {
    next(err);
  }
};

exports.deleteMenuItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const { rows: [existingItem] } = await pool.query(
      'SELECT * FROM food_menu_items WHERE id = $1 AND restaurant_id = $2',
      [itemId, restaurantId]
    );
    const { rowCount } = await pool.query(
      `DELETE FROM food_menu_items WHERE id = $1 AND restaurant_id = $2`,
      [itemId, restaurantId]
    );
    if (!rowCount) throw new AppError('Menu item not found', 404, 'menu_item_not_found');
    await auditFoodChange(req, restaurant, {
      action: 'menu.item.deleted',
      target_type: 'menu_item',
      target_id: itemId,
      before_state: menuItemAuditSnapshot(existingItem),
    });
    // Audit fix (P2-3-F13): deleting menu items can break publish readiness.
    // The 204 contract has no body, so the guard's audit log + server log are
    // the feedback channel here.
    if (restaurant.business_id) {
      await maybeUnpublishBusinessIfIncomplete(pool, restaurant.business_id, {
        actorUserId: req.user.id, actorRole: 'owner',
        impersonatedBy: req.impersonatedBy || null,
      });
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
};

exports.createModifierGroup = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const name = normalizeString(req.body.name, 120);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
    const options = Array.isArray(req.body.options) ? req.body.options.slice(0, 30) : [];

    const group = await withTransaction(pool, async (client) => {
      const { rows: items } = await client.query(
        `SELECT id FROM food_menu_items WHERE id = $1 AND restaurant_id = $2`,
        [itemId, restaurantId]
      );
      if (!items[0]) throw new AppError('Menu item not found', 404, 'menu_item_not_found');

      const minSelect = Math.max(0, parsePositiveInt(req.body.minSelect ?? req.body.min_select, 0) || 0);
      const maxSelect = Math.max(minSelect, parsePositiveInt(req.body.maxSelect ?? req.body.max_select, 1) || 1);
      const { rows: [created] } = await client.query(
        `INSERT INTO food_modifier_groups
           (restaurant_id, menu_item_id, name, min_select, max_select, is_required, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING *`,
        [
          restaurantId,
          itemId,
          name,
          minSelect,
          maxSelect,
          req.body.isRequired === true || req.body.is_required === true,
          Number.parseInt(req.body.sortOrder || req.body.sort_order || 0, 10) || 0,
        ]
      );

      const createdOptions = [];
      for (let i = 0; i < options.length; i += 1) {
        const optionName = normalizeString(options[i]?.name, 120);
        if (!optionName) continue;
        const delta = Number(options[i]?.priceDeltaCents ?? options[i]?.price_delta_cents ?? 0);
        const { rows: [option] } = await client.query(
          `INSERT INTO food_modifiers (modifier_group_id, name, price_delta_cents, sort_order)
           VALUES ($1,$2,$3,$4)
           RETURNING *`,
          [created.id, optionName, Number.isFinite(delta) ? Math.round(delta) : 0, i]
        );
        createdOptions.push(option);
      }
      await auditFoodChange(req, restaurant, {
        client,
        action: 'menu.modifier_group.created',
        target_type: 'modifier_group',
        target_id: created.id,
        after_state: {
          name: created.name,
          menu_item_id: itemId,
          min_select: created.min_select,
          max_select: created.max_select,
          is_required: created.is_required,
          options: createdOptions.map((o) => ({ name: o.name, price_delta_cents: o.price_delta_cents })),
        },
      });
      return { ...created, options: createdOptions };
    }, 'food_create_modifier_group');

    res.status(201).json({ modifierGroup: group });
  } catch (err) {
    next(err);
  }
};

exports.updateModifierGroup = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const groupId = parsePositiveInt(req.params.groupId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const name = normalizeString(req.body.name, 120);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
    const options = Array.isArray(req.body.options) ? req.body.options.slice(0, 30) : [];

    const group = await withTransaction(pool, async (client) => {
      const minSelect = Math.max(0, parsePositiveInt(req.body.minSelect ?? req.body.min_select, 0) || 0);
      const maxSelect = Math.max(minSelect, parsePositiveInt(req.body.maxSelect ?? req.body.max_select, 1) || 1);
      // F-20: before image for the audit trail (options carry price deltas).
      const { rows: [priorGroup] } = await client.query(
        'SELECT * FROM food_modifier_groups WHERE id = $1 AND restaurant_id = $2',
        [groupId, restaurantId]
      );
      const { rows: priorOptions } = priorGroup
        ? await client.query(
          'SELECT name, price_delta_cents FROM food_modifiers WHERE modifier_group_id = $1 ORDER BY sort_order, id',
          [groupId]
        )
        : { rows: [] };
      const { rows: [updated] } = await client.query(
        `UPDATE food_modifier_groups
            SET name = $1, min_select = $2, max_select = $3,
                is_required = $4, sort_order = $5
          WHERE id = $6 AND restaurant_id = $7
          RETURNING *`,
        [
          name,
          minSelect,
          maxSelect,
          req.body.isRequired === true || req.body.is_required === true,
          Number.parseInt(req.body.sortOrder || req.body.sort_order || 0, 10) || 0,
          groupId,
          restaurantId,
        ]
      );
      if (!updated) throw new AppError('Modifier group not found', 404, 'modifier_group_not_found');

      await client.query('DELETE FROM food_modifiers WHERE modifier_group_id = $1', [groupId]);
      const updatedOptions = [];
      for (let i = 0; i < options.length; i += 1) {
        const optionName = normalizeString(options[i]?.name, 120);
        if (!optionName) continue;
        const delta = Number(options[i]?.priceDeltaCents ?? options[i]?.price_delta_cents ?? 0);
        const { rows: [option] } = await client.query(
          `INSERT INTO food_modifiers
             (modifier_group_id, name, price_delta_cents, is_available, sort_order)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING *`,
          [
            groupId,
            optionName,
            Number.isFinite(delta) ? Math.round(delta) : 0,
            options[i]?.isAvailable !== false && options[i]?.is_available !== false,
            i,
          ]
        );
        updatedOptions.push(option);
      }
      await auditFoodChange(req, restaurant, {
        client,
        action: 'menu.modifier_group.updated',
        target_type: 'modifier_group',
        target_id: updated.id,
        before_state: priorGroup
          ? {
            name: priorGroup.name,
            min_select: priorGroup.min_select,
            max_select: priorGroup.max_select,
            is_required: priorGroup.is_required,
            options: priorOptions,
          }
          : null,
        after_state: {
          name: updated.name,
          min_select: updated.min_select,
          max_select: updated.max_select,
          is_required: updated.is_required,
          options: updatedOptions.map((o) => ({ name: o.name, price_delta_cents: o.price_delta_cents })),
        },
      });
      return { ...updated, options: updatedOptions };
    }, 'food_update_modifier_group');

    res.json({ modifierGroup: group });
  } catch (err) {
    next(err);
  }
};

exports.duplicateMenuItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const itemId = parsePositiveInt(req.params.itemId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);

    const item = await withTransaction(pool, async (client) => {
      const { rows: [source] } = await client.query(
        'SELECT * FROM food_menu_items WHERE id = $1 AND restaurant_id = $2',
        [itemId, restaurantId]
      );
      if (!source) throw new AppError('Menu item not found', 404, 'menu_item_not_found');
      const { rows: [created] } = await client.query(
        `INSERT INTO food_menu_items
           (restaurant_id, category_id, name, description, image_url, price_cents,
            currency_code, is_available, manual_available, inventory_available,
            inventory_availability_state, sort_order, tags, allergens, nutrition,
            publication_status, availability_schedule)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,TRUE,'available',$9,$10,$11,$12,'draft',$13)
         RETURNING *`,
        [
          restaurantId,
          source.category_id,
          normalizeString(req.body.name, 160) || `${source.name} copy`,
          source.description,
          source.image_url,
          source.price_cents,
          source.currency_code,
          source.manual_available !== false,
          Number(source.sort_order || 0) + 1,
          source.tags || [],
          source.allergens || [],
          source.nutrition || {},
          source.availability_schedule || {},
        ]
      );

      const { rows: groups } = await client.query(
        'SELECT * FROM food_modifier_groups WHERE menu_item_id = $1 ORDER BY sort_order, id',
        [itemId]
      );
      for (const sourceGroup of groups) {
        const { rows: [newGroup] } = await client.query(
          `INSERT INTO food_modifier_groups
             (restaurant_id, menu_item_id, name, min_select, max_select, is_required, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING *`,
          [restaurantId, created.id, sourceGroup.name, sourceGroup.min_select, sourceGroup.max_select, sourceGroup.is_required, sourceGroup.sort_order]
        );
        await client.query(
          `INSERT INTO food_modifiers
             (modifier_group_id, name, price_delta_cents, is_available, sort_order)
           SELECT $1, name, price_delta_cents, is_available, sort_order
             FROM food_modifiers
            WHERE modifier_group_id = $2`,
          [newGroup.id, sourceGroup.id]
        );
      }
      return created;
    }, 'food_duplicate_menu_item');

    await auditFoodChange(req, restaurant, {
      action: 'menu.item.created',
      target_type: 'menu_item',
      target_id: item.id,
      after_state: menuItemAuditSnapshot(item),
      metadata: { duplicated_from_item_id: itemId },
    });
    res.status(201).json({ item });
  } catch (err) {
    next(err);
  }
};

exports.deleteModifierGroup = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const groupId = parsePositiveInt(req.params.groupId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertBrandMenuManage(restaurant, req.user.id);
    const { rows: [priorGroup] } = await pool.query(
      'SELECT * FROM food_modifier_groups WHERE id = $1 AND restaurant_id = $2',
      [groupId, restaurantId]
    );
    const { rows: priorOptions } = priorGroup
      ? await pool.query(
        'SELECT name, price_delta_cents FROM food_modifiers WHERE modifier_group_id = $1 ORDER BY sort_order, id',
        [groupId]
      )
      : { rows: [] };
    const { rowCount } = await pool.query(
      `DELETE FROM food_modifier_groups WHERE id = $1 AND restaurant_id = $2`,
      [groupId, restaurantId]
    );
    if (!rowCount) throw new AppError('Modifier group not found', 404, 'modifier_group_not_found');
    await auditFoodChange(req, restaurant, {
      action: 'menu.modifier_group.deleted',
      target_type: 'modifier_group',
      target_id: groupId,
      before_state: priorGroup
        ? {
          name: priorGroup.name,
          min_select: priorGroup.min_select,
          max_select: priorGroup.max_select,
          is_required: priorGroup.is_required,
          options: priorOptions,
        }
        : null,
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
};

// Public "now serving" board: today's active queue numbers, no auth so it can
// run on a wall display or projector inside the restaurant.
exports.getQueueBoard = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows: restaurants } = await pool.query(
      `SELECT fr.id, fr.display_name, fr.logo_url, fr.settings
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
        WHERE fr.id = $1
          AND fr.status IN ('active','paused')
                    AND fr.discovery_status = 'visible'
                    AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE`,
      [restaurantId]
    );
    if (!restaurants[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');

    const { rows } = await pool.query(
      `SELECT queue_number, status, guest_name, table_label, fulfillment_type, promised_at,
              completed_at, handed_off_at, metadata
         FROM food_orders
        WHERE restaurant_id = $1
          AND (created_at AT TIME ZONE COALESCE(
            (SELECT timezone FROM food_restaurants WHERE id = $1), 'UTC'
          ))::date = (CURRENT_TIMESTAMP AT TIME ZONE COALESCE(
            (SELECT timezone FROM food_restaurants WHERE id = $1), 'UTC'
          ))::date
          AND status IN ('received','accepted','preparing','ready','completed')
        ORDER BY queue_number ASC`,
      [restaurantId]
    );
    const queueSettings = restaurants[0].settings?.queueBoard
      || restaurants[0].settings?.queue_board
      || restaurants[0].settings?.kitchenPrep
      || {};
    const showGuestNames = queueSettings.showGuestNames ?? queueSettings.show_guest_names ?? false;
    const handoffDisplaySeconds = Math.max(0, Math.min(120, Number(
      queueSettings.handoffDisplaySeconds ?? queueSettings.handoff_display_seconds ?? 15
    ) || 0));
    const nowMs = Date.now();
    const visibleRows = rows.filter((row) => {
      if (row.status !== 'completed') return true;
      const handedOffAt = row.handed_off_at || row.completed_at;
      return handedOffAt && nowMs - new Date(handedOffAt).getTime() <= handoffDisplaySeconds * 1000;
    });
    res.json({
      restaurant: {
        id: restaurants[0].id,
        display_name: restaurants[0].display_name,
        logo_url: restaurants[0].logo_url,
      },
      externalPaymentCount: visibleRows.filter((r) => {
        const externalPayment = r.metadata && typeof r.metadata === 'object'
          ? r.metadata.externalPayment || r.metadata.external_payment || null
          : null;
        return Boolean(externalPayment);
      }).length,
      preparing: visibleRows.filter((r) => !['ready', 'completed'].includes(r.status)).map((r) => r.queue_number),
      ready: visibleRows.filter((r) => ['ready', 'completed'].includes(r.status)).map((r) => r.queue_number),
      preparingEntries: visibleRows
        .filter((r) => !['ready', 'completed'].includes(r.status))
        .map((r) => ({
          queueNumber: r.queue_number,
          guestLabel: publicQueueGuestLabel(r, { showGuestNames }),
          fulfillmentType: r.fulfillment_type,
          promisedAt: r.promised_at,
        })),
      readyEntries: visibleRows
        .filter((r) => ['ready', 'completed'].includes(r.status))
        .map((r) => ({
          queueNumber: r.queue_number,
          guestLabel: publicQueueGuestLabel(r, { showGuestNames }),
          fulfillmentType: r.fulfillment_type,
          promisedAt: r.promised_at,
        })),
      serverTime: new Date().toISOString(),
      handoffDisplaySeconds,
      nextPollAfterMs: visibleRows.length ? 2000 : 5000,
    });
  } catch (err) {
    next(err);
  }
};

exports.getTrackedOrder = async (req, res, next) => {
  try {
    const trackingToken = normalizeString(req.params.trackingToken, 255);
    if (!trackingToken) throw new AppError('Order not found', 404, 'order_not_found');

    // Legacy rows without tracking_token stored the raw capability. Marked
    // hashed rows must never accept their stored hash as a bearer token.
    const { rows } = await pool.query(
      `SELECT fo.id, fo.restaurant_id, fo.status, fo.payment_status,
              fo.order_source, fo.fulfillment_type, fo.subtotal_cents,
              fo.tax_cents, fo.service_fee_cents, fo.delivery_fee_cents,
              fo.tip_cents, fo.discount_cents, fo.total_cents, fo.currency_code,
              fo.table_label, fo.queue_number, fo.promised_at, fo.created_at,
              fo.updated_at, fo.accepted_at, fo.ready_at, fo.completed_at,
              fo.cancelled_at, fo.stripe_payment_intent_id, fo.pickup_code,
              fo.location_id,
              fr.display_name AS restaurant_name, fr.logo_url AS restaurant_logo_url,
              fr.prep_time_min,
              EXISTS (SELECT 1 FROM food_reviews rv WHERE rv.order_id = fo.id) AS has_review,
              COALESCE(json_agg(json_build_object(
                'id', foi.id,
                'menuItemId', foi.menu_item_id,
                'itemName', foi.item_name,
                'quantity', foi.quantity,
                'lineTotalCents', foi.line_total_cents,
                'specialInstructions', foi.special_instructions
              ) ORDER BY foi.id) FILTER (WHERE foi.id IS NOT NULL), '[]') AS items
         FROM food_orders fo
         JOIN food_restaurants fr ON fr.id = fo.restaurant_id
         LEFT JOIN food_order_items foi ON foi.order_id = fo.id
        WHERE (fo.metadata->>'trackingToken' = $1
          OR (NOT (fo.metadata ? 'tracking_token') AND fo.metadata->>'trackingToken' = $2))
        GROUP BY fo.id, fr.display_name, fr.logo_url, fr.prep_time_min`,
      [hashTrackingToken(trackingToken), trackingToken]
    );
    let order = rows[0];
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');
    order = await syncFoodOrderPaymentStatus(order);
    // Live runner location: the latest ping is only surfaced while the
    // delivery is actually en route and the ping is fresh (10 minutes).
    // Location tracking is write-only on the server otherwise.
    const { rows: [runnerLocation] } = order.fulfillment_type !== 'delivery'
      || ['cancelled', 'refunded', 'completed'].includes(String(order.status || '').toLowerCase())
      ? { rows: [] }
      : await pool.query(
      `SELECT p.latitude, p.longitude, p.captured_at
         FROM restaurant_runner_location_pings p
         JOIN restaurant_runner_tasks t
           ON t.id = p.task_id AND t.restaurant_id = p.restaurant_id
        WHERE t.food_order_id = $1
          AND t.task_type = 'Delivery'
          AND t.status = 'En route'
          AND p.captured_at > NOW() - INTERVAL '10 minutes'
        ORDER BY p.captured_at DESC
        LIMIT 1`,
      [order.id]
    );
    if (runnerLocation) {
      order.runner_location = {
        latitude: Number(runnerLocation.latitude),
        longitude: Number(runnerLocation.longitude),
        capturedAt: runnerLocation.captured_at,
      };
    }
    // Pickup handoff + substitution questions (Groups 7-8, items 372,
    // 374, 417, 422): a customer tracking their order sees the 4-digit
    // pickup code (their own credential, under the tracking-token
    // capability), the store's pickup info, and any pending substitution
    // questions, answered via POST /api/restaurants/my/order-questions/
    // :issueId. Substitution questions apply to any fulfillment type;
    // pickup info is pickup-only. A guest (tracking-token-only)
    // customer can see the questions but must sign in to answer: the
    // existing answer route requires authentication (D-254).
    order.pending_substitution_questions = await getPendingSubstitutionQuestions(order.id);
    if (order.fulfillment_type === 'pickup' && order.location_id) {
      try {
        order.pickup_info = await getRestaurantPickupInfo(order.restaurant_id, order.location_id);
      } catch (err) {
        order.pickup_info = null; // location removed after the order was placed
      }
    }
    res.json({ order: publicTrackedOrder(order) });
  } catch (err) {
    next(err);
  }
};

exports.getCustomerProfile = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.query.restaurantId || req.query.restaurant_id);
    let restaurant = null;
    if (restaurantId) {
      const { rows } = await pool.query(
        `SELECT id, business_id, display_name
           FROM food_restaurants
          WHERE id = $1 AND status IN ('active', 'paused', 'draft')`,
        [restaurantId]
      );
      restaurant = rows[0] || null;
    }

    let profile = {
      preferredLanguage: 'english',
      notificationsEnabled: false,
      favoriteRestaurantIds: [],
      favoriteItemIds: [],
      reorderTemplates: [],
      loyaltySummary: {
        points: 0,
        tierName: 'New',
        rewardSummary: 'Place your first restaurant order to start earning points.',
      },
      offers: [],
    };

    try {
      const { rows } = await pool.query(
        `SELECT preferred_language, notifications_enabled
           FROM food_customer_profiles
          WHERE user_id = $1`,
        [req.user.id]
      );
      if (rows[0]) {
        profile.preferredLanguage = rows[0].preferred_language || profile.preferredLanguage;
        profile.notificationsEnabled = rows[0].notifications_enabled === true;
      }
    } catch (err) {
      if (!isMissingRelationError(err)) throw err;
    }

    try {
      // P2-8-F14: a restaurant hidden by an admin after being favorited must
      // not stay visible in the customer's favorites list.
      const { rows } = await pool.query(
        `SELECT f.restaurant_id
           FROM food_customer_favorite_restaurants f
           JOIN food_restaurants fr ON fr.id = f.restaurant_id
          WHERE f.user_id = $1
            AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          ORDER BY f.created_at DESC`,
        [req.user.id]
      );
      profile.favoriteRestaurantIds = rows.map((row) => Number(row.restaurant_id));
    } catch (err) {
      if (!isMissingRelationError(err)) throw err;
    }

    try {
      const { rows } = await pool.query(
        `SELECT menu_item_id
           FROM food_customer_favorite_items
          WHERE customer_id = $1
          ORDER BY created_at DESC`,
        [req.user.id]
      );
      profile.favoriteItemIds = rows.map((row) => Number(row.menu_item_id));
    } catch (err) {
      if (!isMissingRelationError(err)) throw err;
    }

    const { rows: reorderRows } = await pool.query(
      `SELECT fo.id, fo.restaurant_id, fr.display_name AS restaurant_name,
              fo.currency_code, fo.fulfillment_type, fo.created_at,
              COALESCE(json_agg(json_build_object(
                'menuItemId', foi.menu_item_id,
                'itemName', foi.item_name,
                'quantity', foi.quantity,
                'modifierIds', COALESCE((
                  SELECT array_agg(foim.modifier_id ORDER BY foim.id)
                    FROM food_order_item_modifiers foim
                   WHERE foim.order_item_id = foi.id
                     AND foim.modifier_id IS NOT NULL
                ), ARRAY[]::bigint[]),
                'specialInstructions', COALESCE(foi.special_instructions, '')
              ) ORDER BY foi.id) FILTER (WHERE foi.id IS NOT NULL), '[]') AS lines
         FROM food_orders fo
         JOIN food_restaurants fr ON fr.id = fo.restaurant_id
         LEFT JOIN food_order_items foi ON foi.order_id = fo.id
        WHERE fo.customer_id = $1
          AND fo.status NOT IN ('cancelled', 'refunded')
        GROUP BY fo.id, fr.display_name
        ORDER BY fo.created_at DESC
        LIMIT 12`,
      [req.user.id]
    );
    profile.reorderTemplates = reorderRows.map((row) => ({
      id: String(row.id),
      restaurantId: Number(row.restaurant_id),
      restaurantName: row.restaurant_name,
      currencyCode: row.currency_code,
      fulfillmentType: row.fulfillment_type,
      createdAt: row.created_at,
      lines: Array.isArray(row.lines) ? row.lines : [],
    }));

    if (restaurant?.business_id) {
      let points = 0;
      let tierName = 'New';
      let rewardSummary = 'Keep ordering to unlock your next restaurant reward.';

      if (restaurantId) {
        try {
          const { rows: loyaltyRows } = await pool.query(
            `SELECT points_balance, lifetime_points
               FROM food_loyalty_accounts
              WHERE restaurant_id = $1 AND customer_id = $2`,
            [restaurantId, req.user.id]
          );
          if (loyaltyRows[0]) {
            points = Number(loyaltyRows[0].points_balance || 0);
            const lifetime = Number(loyaltyRows[0].lifetime_points || 0);
            tierName = lifetime >= 500 ? 'Vip' : lifetime >= 200 ? 'Regular' : lifetime >= 50 ? 'Returning' : 'New';
            rewardSummary = `${points} points ready — keep ordering to unlock perks.`;
          }
        } catch (err) {
          if (!isMissingRelationError(err)) throw err;
        }
      }

      if (points === 0) {
        try {
          const { rows } = await pool.query(
            `SELECT lifetime_bookings, lifetime_spent_cents, loyalty_tier
               FROM customer_business_profile
              WHERE business_id = $1 AND customer_id = $2`,
            [restaurant.business_id, req.user.id]
          );
          if (rows[0]) {
            const spent = Number(rows[0].lifetime_spent_cents || 0);
            points = Math.max(0, Math.floor(spent / 100));
            tierName = toTierLabel(rows[0].loyalty_tier);
          } else {
            const { rows: fallbackRows } = await pool.query(
              `SELECT COALESCE(COUNT(*), 0) AS order_count,
                      COALESCE(SUM(total_cents), 0) AS lifetime_spent_cents
                 FROM food_orders
                WHERE business_id = $1
                  AND customer_id = $2
                  AND status NOT IN ('cancelled', 'refunded')`,
              [restaurant.business_id, req.user.id]
            );
            const spent = Number(fallbackRows[0]?.lifetime_spent_cents || 0);
            const count = Number(fallbackRows[0]?.order_count || 0);
            points = Math.max(0, Math.floor(spent / 100));
            tierName = count >= 10 ? 'Vip' : count >= 5 ? 'Regular' : count >= 2 ? 'Returning' : 'New';
          }

          const { rows: tierRows } = await pool.query(
            `SELECT tier_name, min_points
               FROM business_loyalty_tiers
              WHERE business_id = $1
              ORDER BY min_points ASC`,
            [restaurant.business_id]
          );
          const nextTier = tierRows.find((row) => Number(row.min_points) > points);
          rewardSummary = nextTier
            ? `${Math.max(0, Number(nextTier.min_points) - points)} points until ${toTierLabel(nextTier.tier_name)} perks.`
            : 'Top tier reached for this restaurant. Watch for new surprise offers.';
        } catch (err) {
          if (!isMissingRelationError(err)) throw err;
        }
      }

      profile.loyaltySummary = {
        points,
        tierName,
        rewardSummary,
      };

      try {
        const { rows: promoRows } = restaurantId
          ? await pool.query(
            `SELECT id, code, title, description, discount_percent, discount_cents, valid_until
               FROM food_restaurant_promotions
              WHERE restaurant_id = $1
                AND is_active = TRUE
                AND (valid_from IS NULL OR valid_from <= CURRENT_DATE)
                AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
              ORDER BY valid_until ASC NULLS LAST, created_at DESC
              LIMIT 6`,
            [restaurantId]
          )
          : { rows: [] };
        if (promoRows.length) {
          profile.offers = promoRows.map((row) => ({
            id: String(row.id),
            title: row.title,
            detail: row.description || 'Use this code at checkout.',
            code: row.code,
            discountPercent: row.discount_percent !== null ? Number(row.discount_percent) : null,
            discountCents: row.discount_cents !== null ? Number(row.discount_cents) : null,
          }));
        }
      } catch (err) {
        if (!isMissingRelationError(err)) throw err;
      }

      if (!profile.offers.length) {
        try {
          const { rows } = await pool.query(
            `SELECT id, offer_type, discount_percent, discount_cents, valid_until
               FROM customer_offers
              WHERE business_id = $1
                AND is_active = TRUE
                AND valid_from <= CURRENT_DATE
                AND valid_until >= CURRENT_DATE
                AND (customer_id = $2 OR customer_id IS NULL)
              ORDER BY valid_until ASC, created_at DESC
              LIMIT 6`,
            [restaurant.business_id, req.user.id]
          );
          profile.offers = rows.map((row) => {
            const discountPercent = row.discount_percent !== null ? Number(row.discount_percent) : null;
            const discountCents = row.discount_cents !== null ? Number(row.discount_cents) : null;
            const title = toTierLabel(row.offer_type).replace('Discount', ' Offer');
            const detail = discountPercent !== null
              ? `Save ${discountPercent}% on your next qualifying order before ${row.valid_until}.`
              : discountCents !== null
                ? `Save $${(discountCents / 100).toFixed(2)} on your next qualifying order before ${row.valid_until}.`
                : `Available through ${row.valid_until}.`;
            return {
              id: String(row.id),
              title,
              detail,
              code: `OX-${String(row.id).slice(0, 6).toUpperCase()}`,
            };
          });
        } catch (err) {
          if (!isMissingRelationError(err)) throw err;
        }
      }
    }

    res.json({ profile });
  } catch (err) {
    next(err);
  }
};

// P3-9-F01: customer-facing loyalty balance for one restaurant. Points could
// be earned but never viewed or spent; the checkout UI needs this to offer
// redemption.
exports.getMyLoyaltyBalance = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    let pointsBalance = 0;
    let lifetimePoints = 0;
    try {
      const { rows: [account] } = await pool.query(
        `SELECT points_balance, lifetime_points
           FROM food_loyalty_accounts
          WHERE restaurant_id = $1 AND customer_id = $2`,
        [restaurantId, req.user.id]
      );
      if (account) {
        pointsBalance = Math.max(0, Number(account.points_balance || 0));
        lifetimePoints = Math.max(0, Number(account.lifetime_points || 0));
      }
    } catch (err) {
      if (!isMissingRelationError(err)) throw err;
    }
    res.json({
      restaurantId,
      pointsBalance,
      lifetimePoints,
      minRedeemPoints: FOOD_LOYALTY_MIN_REDEEM_POINTS,
      centsPerPoint: FOOD_LOYALTY_CENTS_PER_POINT,
    });
  } catch (err) {
    next(err);
  }
};

exports.updateCustomerProfile = async (req, res, next) => {
  try {
    const preferredLanguage = normalizeString(req.body.preferredLanguage || req.body.preferred_language, 24);
    const notificationsEnabled = req.body.notificationsEnabled ?? req.body.notifications_enabled;

    if (!preferredLanguage && typeof notificationsEnabled !== 'boolean') {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        body: 'Provide preferredLanguage and/or notificationsEnabled',
      });
    }

    const allowedLanguages = new Set(['english', 'spanish', 'french', 'haitian_creole']);
    const normalizedLanguage = preferredLanguage && allowedLanguages.has(preferredLanguage)
      ? preferredLanguage
      : preferredLanguage
        ? null
        : undefined;
    if (preferredLanguage && !normalizedLanguage) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        preferredLanguage: 'Unsupported language',
      });
    }

    const { rows: [profile] } = await pool.query(
      `INSERT INTO food_customer_profiles (user_id, preferred_language, notifications_enabled)
       VALUES ($1, COALESCE($2, 'english'), COALESCE($3, FALSE))
       ON CONFLICT (user_id) DO UPDATE
          SET preferred_language = COALESCE($2, food_customer_profiles.preferred_language),
              notifications_enabled = COALESCE($3, food_customer_profiles.notifications_enabled),
              updated_at = NOW()
       RETURNING preferred_language, notifications_enabled`,
      [
        req.user.id,
        normalizedLanguage ?? null,
        typeof notificationsEnabled === 'boolean' ? notificationsEnabled : null,
      ]
    );
    res.json({
      profile: {
        preferredLanguage: profile.preferred_language,
        notificationsEnabled: profile.notifications_enabled === true,
      },
    });
  } catch (err) {
    next(err);
  }
};

// P2-8-F14: the favorites endpoints had no client UI, and there was no
// read endpoint for restaurant favorites (only the mutating toggle). The
// client Save button needs initial state without mutating.
exports.listCustomerFavoriteRestaurants = async (req, res, next) => {
  try {
    // P2-8-F14: exclude restaurants hidden by an admin after being favorited.
    const { rows } = await pool.query(
      `SELECT f.restaurant_id
         FROM food_customer_favorite_restaurants f
         JOIN food_restaurants fr ON fr.id = f.restaurant_id
        WHERE f.user_id = $1
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
        ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json({
      favoriteRestaurantIds: rows.map((row) => Number(row.restaurant_id)),
    });
  } catch (err) {
    next(err);
  }
};

exports.toggleCustomerFavoriteRestaurant = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows: restaurants } = await pool.query(
      // H5: admin-hidden restaurants cannot be (re-)favorited.
      `SELECT id FROM food_restaurants
        WHERE id = $1
          AND status IN ('active', 'paused', 'draft')
          AND COALESCE(is_hidden_by_admin, FALSE) = FALSE`,
      [restaurantId]
    );
    if (!restaurants[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');

    const { rows: existing } = await pool.query(
      `SELECT 1
         FROM food_customer_favorite_restaurants
        WHERE user_id = $1 AND restaurant_id = $2`,
      [req.user.id, restaurantId]
    );
    let favorited;
    if (existing[0]) {
      await pool.query(
        `DELETE FROM food_customer_favorite_restaurants
          WHERE user_id = $1 AND restaurant_id = $2`,
        [req.user.id, restaurantId]
      );
      favorited = false;
    } else {
      await pool.query(
        `INSERT INTO food_customer_favorite_restaurants (user_id, restaurant_id)
         VALUES ($1, $2)`,
        [req.user.id, restaurantId]
      );
      favorited = true;
    }

    const { rows } = await pool.query(
      `SELECT f.restaurant_id
         FROM food_customer_favorite_restaurants f
         JOIN food_restaurants fr ON fr.id = f.restaurant_id
        WHERE f.user_id = $1
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
        ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    res.json({
      favorited,
      favoriteRestaurantIds: rows.map((row) => Number(row.restaurant_id)),
    });
  } catch (err) {
    next(err);
  }
};

exports.listCustomerFavoriteItems = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT cfi.menu_item_id,
              cfi.restaurant_id,
              cfi.created_at,
              fmi.name AS item_name,
              fmi.description,
              fmi.image_url,
              fmi.price_cents,
              fmi.currency_code,
              fmi.is_available,
              fr.display_name AS restaurant_name, fr.owner_user_id
         FROM food_customer_favorite_items cfi
         JOIN food_menu_items fmi
           ON fmi.id = cfi.menu_item_id
          AND fmi.restaurant_id = cfi.restaurant_id
         JOIN food_restaurants fr ON fr.id = cfi.restaurant_id
        WHERE cfi.customer_id = $1
          AND fmi.publication_status = 'published'
          AND fmi.archived_at IS NULL
        ORDER BY cfi.created_at DESC
        LIMIT 500`,
      [req.user.id]
    );
    res.json({
      favoriteItems: rows.map((row) => ({
        menuItemId: Number(row.menu_item_id),
        restaurantId: Number(row.restaurant_id),
        restaurantName: row.restaurant_name,
        name: row.item_name,
        description: row.description,
        imageUrl: storefrontImages.publicUrl(row.image_url, { id: row.restaurant_id, owner_user_id: row.owner_user_id }, 'menu'),
        priceCents: Number(row.price_cents || 0),
        currencyCode: row.currency_code,
        isAvailable: row.is_available === true,
        createdAt: row.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
};

exports.toggleCustomerFavoriteItem = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId || req.body.restaurantId || req.body.restaurant_id);
    const itemId = parsePositiveInt(req.params.itemId || req.body.itemId || req.body.item_id);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    if (!itemId) throw new AppError('Menu item not found', 404, 'menu_item_not_found');

    const { rows: items } = await pool.query(
      `SELECT id, restaurant_id
         FROM food_menu_items
        WHERE id = $1
          AND restaurant_id = $2
          AND publication_status = 'published'
          AND archived_at IS NULL`,
      [itemId, restaurantId]
    );
    if (!items[0]) throw new AppError('Menu item not found', 404, 'menu_item_not_found');

    const result = await withTransaction(pool, async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
        [String(req.user.id), String(itemId)]
      );
      const { rows: existing } = await client.query(
        `SELECT 1
           FROM food_customer_favorite_items
          WHERE customer_id = $1 AND menu_item_id = $2`,
        [req.user.id, itemId]
      );
      let favorited;
      if (existing[0]) {
        await client.query(
          `DELETE FROM food_customer_favorite_items
            WHERE customer_id = $1 AND menu_item_id = $2`,
          [req.user.id, itemId]
        );
        favorited = false;
      } else {
        await client.query(
          `INSERT INTO food_customer_favorite_items (customer_id, restaurant_id, menu_item_id)
           VALUES ($1, $2, $3)`,
          [req.user.id, restaurantId, itemId]
        );
        favorited = true;
      }
      const { rows } = await client.query(
        `SELECT menu_item_id, restaurant_id, created_at
           FROM food_customer_favorite_items
          WHERE customer_id = $1
          ORDER BY created_at DESC, id DESC`,
        [req.user.id]
      );
      return { favorited, rows };
    });
    res.json({
      favorited: result.favorited,
      favoriteItemIds: result.rows.map((row) => Number(row.menu_item_id)),
      favorites: result.rows.map((row) => ({
        restaurantId: Number(row.restaurant_id),
        menuItemId: Number(row.menu_item_id),
        createdAt: row.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
};

exports.syncCustomerFavoriteItems = async (req, res, next) => {
  try {
    const mode = normalizeString(req.body.mode, 16) || 'merge';
    if (!['merge', 'replace'].includes(mode)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { mode: 'Mode must be merge or replace' });
    }
    const input = Array.isArray(req.body.favorites)
      ? req.body.favorites
      : Array.isArray(req.body.items)
        ? req.body.items
        : [];
    if (input.length > 500) {
      throw new AppError('Validation failed', 400, 'validation_failed', { favorites: 'No more than 500 favorites may be synced at once' });
    }
    const unique = new Map();
    for (const value of input) {
      const restaurantId = parsePositiveInt(value?.restaurantId || value?.restaurant_id);
      const menuItemId = parsePositiveInt(value?.menuItemId || value?.menu_item_id || value?.itemId || value?.item_id);
      if (!restaurantId || !menuItemId) {
        throw new AppError('Validation failed', 400, 'validation_failed', { favorites: 'Every favorite requires restaurantId and menuItemId' });
      }
      unique.set(String(menuItemId), { restaurantId, menuItemId });
    }
    const favorites = Array.from(unique.values());
    const result = await withTransaction(pool, async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [`favorite-sync:${req.user.id}`]
      );
      if (favorites.length) {
        const restaurantIds = favorites.map((favorite) => favorite.restaurantId);
        const menuItemIds = favorites.map((favorite) => favorite.menuItemId);
        const { rows: validRows } = await client.query(
          `SELECT fmi.id AS menu_item_id, fmi.restaurant_id
             FROM food_menu_items fmi
             JOIN unnest($1::bigint[], $2::bigint[]) requested(restaurant_id, menu_item_id)
               ON requested.restaurant_id = fmi.restaurant_id
              AND requested.menu_item_id = fmi.id
            WHERE fmi.publication_status = 'published'
              AND fmi.archived_at IS NULL`,
          [restaurantIds, menuItemIds]
        );
        if (validRows.length !== favorites.length) {
          throw new AppError('One or more favorite items no longer exist', 400, 'favorite_item_invalid');
        }
      }
      if (mode === 'replace') {
        await client.query(
          `DELETE FROM food_customer_favorite_items WHERE customer_id = $1`,
          [req.user.id]
        );
      }
      for (const favorite of favorites) {
        await client.query(
          `INSERT INTO food_customer_favorite_items (customer_id, restaurant_id, menu_item_id)
           VALUES ($1,$2,$3)
           ON CONFLICT (customer_id, menu_item_id)
           DO UPDATE SET restaurant_id = EXCLUDED.restaurant_id`,
          [req.user.id, favorite.restaurantId, favorite.menuItemId]
        );
      }
      const { rows } = await client.query(
        `SELECT restaurant_id, menu_item_id, created_at
           FROM food_customer_favorite_items
          WHERE customer_id = $1
          ORDER BY created_at DESC, id DESC`,
        [req.user.id]
      );
      return rows;
    });
    res.json({
      mode,
      syncedAt: new Date().toISOString(),
      favoriteItemIds: result.map((row) => Number(row.menu_item_id)),
      favorites: result.map((row) => ({
        restaurantId: Number(row.restaurant_id),
        menuItemId: Number(row.menu_item_id),
        createdAt: row.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
};

exports.listMyOrders = async (req, res, next) => {
  try {
    const limit = Math.min(parsePositiveInt(req.query.limit, 30) || 30, 100);
    const offset = Math.max(parsePositiveInt(req.query.offset, 0) || 0, 0);
    const stable = req.query.pagination === 'stable' || req.query.cursor != null;
    const historyPagination = require('../utils/historyPagination');
    const scope = historyPagination.scopeFor('orders', String(req.user.id), req.query.status === 'completed' || req.query.status === 'cancelled' || req.query.status === 'active' ? req.query.status : null);
    if (stable && offset !== 0) throw new AppError('Stable history does not use offsets', 400, 'invalid_history_cursor');
    const cursor = stable ? historyPagination.decodeCursor(req.query.cursor, scope, 'orders') : null;
    const immutableAt = "COALESCE(fo.created_at,'-infinity'::timestamptz)";
    const cursorFilter = cursor ? ` AND (${immutableAt},fo.id) < ($4::timestamptz,$5::bigint)` : '';
    // Status filter values are allowlisted, so the fragment is literal SQL.
    const statusFilter = req.query.status === 'completed'
      ? ` AND fo.status IN ('completed', 'delivered', 'picked_up')`
      : req.query.status === 'cancelled'
        ? ` AND fo.status IN ('cancelled', 'refunded', 'rejected')`
        : req.query.status === 'active'
          ? ` AND fo.status NOT IN ('completed', 'delivered', 'picked_up', 'cancelled', 'refunded', 'rejected')`
          : '';
    const { rows } = await pool.query(
      `SELECT fo.*, fr.display_name AS restaurant_name, fr.logo_url AS restaurant_logo_url,
              EXISTS (SELECT 1 FROM food_reviews rv WHERE rv.order_id = fo.id) AS has_review,
              COUNT(*) OVER()::int AS total_count,
              ${stable ? `${immutableAt}::text AS _cursor_at,` : ''}
              COALESCE(json_agg(json_build_object(
                'id', foi.id,
                'menuItemId', foi.menu_item_id,
                'itemName', foi.item_name,
                'quantity', foi.quantity,
                'lineTotalCents', foi.line_total_cents,
                'specialInstructions', foi.special_instructions,
                'modifierIds', COALESCE((
                  SELECT json_agg(foim.modifier_id ORDER BY foim.id)
                    FROM food_order_item_modifiers foim
                   WHERE foim.order_item_id = foi.id
                ), '[]'::json),
                'modifierNames', COALESCE((
                  SELECT json_agg(foim.modifier_name ORDER BY foim.id)
                    FROM food_order_item_modifiers foim
                   WHERE foim.order_item_id = foi.id
                ), '[]'::json)
              ) ORDER BY foi.id) FILTER (WHERE foi.id IS NOT NULL), '[]') AS items
         FROM food_orders fo
         JOIN food_restaurants fr ON fr.id = fo.restaurant_id
         LEFT JOIN food_order_items foi ON foi.order_id = fo.id
        WHERE fo.customer_id = $1${statusFilter}${cursorFilter}
        GROUP BY fo.id, fr.display_name, fr.logo_url
        ORDER BY ${stable ? immutableAt : 'fo.created_at'} DESC, fo.id DESC
        LIMIT $2 OFFSET $3`,
      [req.user.id, limit, offset, ...(cursor ? [cursor.at,cursor.id] : [])]
    );
    const total = Number(rows[0]?.total_count || 0);
    const orders = [];
    for (const row of rows) {
      const { total_count: _totalCount, _cursor_at, ...orderRow } = row;
      orders.push(await syncFoodOrderPaymentStatus(orderRow));
    }
    // Page-independent stats: the history page's totals must not count only
    // the loaded page (a regular with more than one page of orders would
    // otherwise see a wrong total).
    const { rows: [stats] } = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status IN ('completed', 'delivered', 'picked_up'))::int AS completed,
              COUNT(*) FILTER (WHERE status IN ('cancelled', 'refunded', 'rejected'))::int AS cancelled,
              COUNT(*) FILTER (WHERE status NOT IN ('completed', 'delivered', 'picked_up', 'cancelled', 'refunded', 'rejected'))::int AS active
         FROM food_orders WHERE customer_id = $1`,
      [req.user.id]
    );
    const last = rows.at(-1);
    const nextCursor = stable && total > limit && last ? historyPagination.encodeCursor({
      kind:'orders', scope, at:last._cursor_at, id:String(last.id),
    }) : null;
    res.json({
      orders,
      total,
      limit,
      offset,
      ...(stable ? {nextCursor} : {}),
      stats: {
        total: Number(stats?.total || 0),
        completed: Number(stats?.completed || 0),
        cancelled: Number(stats?.cancelled || 0),
        active: Number(stats?.active || 0),
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.getOrder = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    if (!orderId) throw new AppError('Order not found', 404, 'order_not_found');
    const { rows } = await pool.query(
      `SELECT fo.*, fr.display_name AS restaurant_name, fr.logo_url AS restaurant_logo_url, fr.prep_time_min,
              EXISTS (SELECT 1 FROM food_reviews rv WHERE rv.order_id = fo.id) AS has_review,
              (SELECT row_to_json(rv) FROM (
                 SELECT id, rating, body, response, responded_at, created_at
                   FROM food_reviews WHERE order_id = fo.id LIMIT 1
               ) rv) AS review,
              COALESCE(json_agg(json_build_object(
                'id', foi.id,
                'menuItemId', foi.menu_item_id,
                'itemName', foi.item_name,
                'quantity', foi.quantity,
                'lineTotalCents', foi.line_total_cents,
                'specialInstructions', foi.special_instructions,
                'modifierIds', COALESCE((
                  SELECT json_agg(foim.modifier_id ORDER BY foim.id)
                    FROM food_order_item_modifiers foim
                   WHERE foim.order_item_id = foi.id
                ), '[]'::json),
                'modifierNames', COALESCE((
                  SELECT json_agg(foim.modifier_name ORDER BY foim.id)
                    FROM food_order_item_modifiers foim
                   WHERE foim.order_item_id = foi.id
                ), '[]'::json)
              ) ORDER BY foi.id) FILTER (WHERE foi.id IS NOT NULL), '[]') AS items
         FROM food_orders fo
         JOIN food_restaurants fr ON fr.id = fo.restaurant_id
         LEFT JOIN food_order_items foi ON foi.order_id = fo.id
        WHERE fo.id = $1
        GROUP BY fo.id, fr.display_name, fr.logo_url, fr.prep_time_min`,
      [orderId]
    );
    let order = rows[0];
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');

    const isCustomer = order.customer_id && req.user?.id === order.customer_id;
    if (!isCustomer) {
      let restaurant = null;
      try {
        restaurant = await requireRestaurantAccess(req.user?.id, order.restaurant_id);
      } catch (_) {
        throw new AppError('Order not found', 404, 'order_not_found');
      }
      // Staff must have orders.view (or kitchen.view for KDS). Membership alone
      // is not enough; this endpoint returns guest PII and payment fields.
      await assertRestaurantPermission(restaurant, ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update']);
      assertScopedLocation(await getLocationScope(restaurant,req.user.id),order.location_id);

      // Mask sensitive fields for roles without orders.manage.
      const canSeeSensitive = await hasRestaurantPermission(restaurant, ['orders.manage']);
      if (!canSeeSensitive) {
        order = {
          ...order,
          guest_phone: order.guest_phone ? '***' : null,
          guest_email: order.guest_email ? '***' : null,
          stripe_payment_intent_id: undefined,
          metadata: undefined,
        };
      }
    }
    order = await syncFoodOrderPaymentStatus(order);
    res.json({ order });
  } catch (err) {
    next(err);
  }
};

exports.listRestaurantReviews = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const limit = Math.min(parsePositiveInt(req.query.limit, 10) || 10, 50);
    const offset = Math.max(parsePositiveInt(req.query.offset, 0) || 0, 0);
    const { rows: [restaurant] } = await pool.query(
      `SELECT fr.id FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
        WHERE fr.id = $1
          AND fr.status IN ('active', 'paused')
          AND fr.discovery_status = 'visible'
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
          AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE`,
      [restaurantId]
    );
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows } = await pool.query(
      `SELECT rv.id, rv.rating, rv.body, rv.response, rv.responded_at, rv.created_at,
              u.first_name AS reviewer_name,
              COUNT(*) OVER()::int AS total_count
         FROM food_reviews rv
         LEFT JOIN users u ON u.id = rv.customer_id
        WHERE rv.restaurant_id = $1 AND rv.is_hidden = FALSE
        ORDER BY rv.created_at DESC, rv.id DESC
        LIMIT $2 OFFSET $3`,
      [restaurantId, limit, offset]
    );
    const { rows: [breakdown] } = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE rating = 5)::int AS five,
              COUNT(*) FILTER (WHERE rating = 4)::int AS four,
              COUNT(*) FILTER (WHERE rating = 3)::int AS three,
              COUNT(*) FILTER (WHERE rating = 2)::int AS two,
              COUNT(*) FILTER (WHERE rating = 1)::int AS one
         FROM food_reviews WHERE restaurant_id = $1 AND is_hidden = FALSE`,
      [restaurantId]
    );
    const total = Number(rows[0]?.total_count || 0);
    const reviews = rows.map(({ total_count: _totalCount, ...review }) => review);
    res.json({
      reviews,
      total,
      limit,
      offset,
      ratingBreakdown: {
        5: Number(breakdown?.five || 0),
        4: Number(breakdown?.four || 0),
        3: Number(breakdown?.three || 0),
        2: Number(breakdown?.two || 0),
        1: Number(breakdown?.one || 0),
      },
    });
  } catch (err) {
    if (isMissingRelationError(err)) return res.json({ reviews: [], total: 0, limit: 10, offset: 0, ratingBreakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 } });
    next(err);
  }
};

// ── Customer cancel ─────────────────────────────────────────────────────────
// The marketplace cancel handler (POST /orders/:orderId/cancel) only knows
// marketplace orders, so a food order posted there 404s. This food-order
// path mirrors the merchant status transition's refund legs (wallet credit,
// OxSteed Credit, Stripe card) inside one transaction, keyed by the same
// idempotency keys so a retried cancel cannot double-refund. Ownership is
// the signed-in customer, or the guest tracking token for guest orders.
// Only orders the kitchen has not completed can be cancelled here; completed
// orders go through the dispute/refund-request intake instead.
// Emile decision #7: free cancel until the restaurant accepts; after that,
// restaurant consent is required and a configurable prep fee applies.
const CUSTOMER_FREE_CANCEL_STATUSES = ['received'];
const CUSTOMER_CONSENT_CANCEL_STATUSES = ['accepted', 'preparing', 'ready'];
const CUSTOMER_CANCELLABLE_STATUSES = [...CUSTOMER_FREE_CANCEL_STATUSES, ...CUSTOMER_CONSENT_CANCEL_STATUSES];
const CUSTOMER_PREPAID_MODES = ['wallet_credit', 'oxsteed_credit', 'pay_now', 'card'];

function customerCancelPaymentMode(order) {
  const metadata = order.metadata && typeof order.metadata === 'object' ? order.metadata : {};
  return metadata.paymentMode || metadata.payment_mode || null;
}

async function loadFoodPrepCancelFeeCents(client) {
  const { rows } = await client.query(
    `SELECT value FROM platform_config WHERE key = 'food_order_prep_cancel_fee_cents' LIMIT 1`
  );
  const n = Number.parseInt(String(rows[0]?.value || '500'), 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : 500;
}

function customerCancelNeedsRestaurantConsent(order) {
  return CUSTOMER_CONSENT_CANCEL_STATUSES.includes(order.status);
}

async function customerCancelRefundCents(client, order) {
  if (order.payment_status !== 'paid') return 0;
  if (!CUSTOMER_PREPAID_MODES.includes(customerCancelPaymentMode(order))) return 0;
  const total = Math.max(0, Number(order.total_cents || 0));
  if (CUSTOMER_FREE_CANCEL_STATUSES.includes(order.status)) return total;
  const fee = await loadFoodPrepCancelFeeCents(client);
  return Math.max(0, total - fee);
}

async function findCustomerFoodOrder(client, orderId, userId, trackingToken) {
  const { rows } = await client.query(
    `SELECT * FROM food_orders WHERE id = $1 FOR UPDATE`,
    [orderId]
  );
  const order = rows[0];
  if (!order) throw new AppError('Order not found', 404, 'order_not_found');
  const isCustomer = Boolean(userId) && order.customer_id && String(order.customer_id) === String(userId);
  // F-6: a hashed row (it carries the tracking_token marker) accepts only the
  // raw token whose hash it stores, never the stored hash itself as a bearer
  // value. Legacy rows that stored the raw capability still match on it.
  const storedToken = String(order.metadata?.trackingToken || '');
  const hashedRow = Boolean(order.metadata?.tracking_token);
  const tokenMatches = Boolean(trackingToken) && Boolean(storedToken) && (
    trackingTokenEquals(storedToken, hashTrackingToken(trackingToken))
    || (!hashedRow && trackingTokenEquals(storedToken, String(trackingToken)))
  );
  if (!isCustomer && !tokenMatches) throw new AppError('Order not found', 404, 'order_not_found');
  return order;
}

// GET /food/orders/:orderId/cashback — payer-only Bonus Credit
// receipt for the order (slice C). Another customer's order and a
// missing order both 404; no bonus returns cashback: null.
exports.getOrderCashback = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    if (!orderId || !req.user?.id) throw new AppError('Order not found', 404, 'order_not_found');
    const { rows } = await pool.query(
      'SELECT id FROM food_orders WHERE id = $1 AND customer_id = $2',
      [orderId, req.user.id]);
    if (!rows[0]) throw new AppError('Order not found', 404, 'order_not_found');
    const receipt = await require('../services/foodCashbackService')
      .receiptForFoodOrder(orderId, req.user.id);
    res.json({ cashback: receipt });
  } catch (err) {
    next(err);
  }
};

exports.getFoodCancelPreview = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    if (!orderId) throw new AppError('Order not found', 404, 'order_not_found');
    const trackingToken = normalizeString(req.query.trackingToken || req.query.tracking_token, 255);
    const order = await findCustomerFoodOrder(pool, orderId, req.user?.id, trackingToken);
    const cancellable = CUSTOMER_CANCELLABLE_STATUSES.includes(order.status);
    const requiresRestaurantConsent = customerCancelNeedsRestaurantConsent(order);
    const prepCancelFeeCents = requiresRestaurantConsent ? await loadFoodPrepCancelFeeCents(pool) : 0;
    const refundCents = cancellable ? await customerCancelRefundCents(pool, order) : 0;
    const bonusRefundCents = require('../services/bonusTenderService')
      .bonusPortionOfGrossRefund({
        totalMinor: Number(order.total_cents || 0),
        bonusMinor: Math.max(0, Number(order.bonus_paid_minor) || 0),
        refundGrossMinor: refundCents,
      });
    res.json({
      orderId: order.id,
      status: order.status,
      paymentStatus: order.payment_status,
      paymentMode: customerCancelPaymentMode(order),
      totalCents: Number(order.total_cents || 0),
      currencyCode: normalizeCurrency(order.currency_code),
      cancellable,
      requiresRestaurantConsent,
      prepCancelFeeCents,
      refundCents: refundCents - bonusRefundCents,
      bonusRefundCents,
      refundMethod: refundCents > 0 ? customerCancelPaymentMode(order) : null,
      reasonCode: cancellable ? null : 'order_not_cancellable',
    });
  } catch (err) {
    next(err);
  }
};

exports.cancelMyFoodOrder = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    if (!orderId) throw new AppError('Order not found', 404, 'order_not_found');
    const trackingToken = normalizeString(
      req.body?.trackingToken || req.body?.tracking_token || req.query.trackingToken || req.query.tracking_token,
      255
    );
    const reason = normalizeString(req.body?.reason, 1000);
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key,
      160
    );
    const result = await withTransaction(pool, async (client) => {
      if (idempotencyKey) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`food-customer-cancel:${orderId}:${idempotencyKey}`]
        );
      }
      const order = await findCustomerFoodOrder(client, orderId, req.user?.id, trackingToken);
      if (order.status === 'cancelled') {
        return { order, replayed: true, refundCents: 0, refundMethod: null };
      }
      if (!CUSTOMER_CANCELLABLE_STATUSES.includes(order.status)) {
        throw new AppError('This order can no longer be cancelled', 409, 'order_not_cancellable', {
          status: order.status,
        });
      }
      if (customerCancelNeedsRestaurantConsent(order)) {
        const consented = req.body?.restaurantConsent === true || req.body?.restaurant_consent === true;
        if (!consented) {
          throw new AppError('Restaurant consent is required to cancel after acceptance', 403, 'food_cancel_restaurant_consent_required');
        }
      }
      if (order.fulfillment_type === 'delivery') {
        const { rows: activeDelivery } = await client.query(
          `SELECT 1
             FROM restaurant_runner_tasks
            WHERE restaurant_id = $1
              AND food_order_id = $2
              AND task_type = 'Delivery'
              AND status NOT IN ('Queued', 'Cancelled', 'Completed')
            LIMIT 1`,
          [order.restaurant_id, order.id]
        );
        if (activeDelivery.length) {
          throw new AppError('Delivery is already in progress for this order', 409, 'delivery_in_progress');
        }
      }
      const paymentMode = customerCancelPaymentMode(order);
      const refundCents = await customerCancelRefundCents(client, order);
      // Bonus tender: only the cash share moves through the payment
      // leg; the bonus share returns as bonus via clawback.
      const cashRefundCents = require('../services/bonusTenderService')
        .cashPortionOfGrossRefund({
          totalMinor: Number(order.total_cents || 0),
          bonusMinor: Math.max(0, Number(order.bonus_paid_minor) || 0),
          refundGrossMinor: refundCents,
        });
      const { rows: [restaurant] } = await client.query(
        `SELECT id, business_id FROM food_restaurants WHERE id = $1`,
        [order.restaurant_id]
      );
      if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
      let refundMethod = null;
      let refundGrossLegCents = refundCents;
      if (refundCents > 0 && paymentMode === 'wallet_credit') {
        // Fix12 C: allocate against the original wallet tenders
        // per portion (leg-scoped beside a mixed tender, cash
        // exits at the POS); uncoverable legacy rows fall back to
        // the lump reversal and the cancel still proceeds.
        const allocated = cashRefundCents > 0
          ? await executeAllocatedTenderRefund(client, {
            order,
            kind: 'wallet',
            amountCents: cashRefundCents,
            grossAmountCents: refundCents,
            currencyCode: normalizeCurrency(order.currency_code),
            baseIdempotencyKey: `food-order:${order.id}:wallet-credit-refund`,
            // The dual-post refund debits the partner payable; a
            // customer actor trips the migration-497 owner guard.
            // The customer initiates, the system executes the leg.
            actorType: 'system',
            source: 'customer_cancel_restaurant_credit_refund',
            description: `Refund for cancelled order #${order.queue_number || order.id}`,
            createdByUserId: req.user?.id || null,
            reason: 'customer_cancel',
            metadata: { orderStatus: 'cancelled', refundReason: 'customer_cancel' },
            fallback: async (fallbackAmountCents) => {
              if (!order.customer_id) {
                return { refunded: false, reason: 'no_customer', amountCents: 0, entry: null, account: null };
              }
              const refundResult = await refundWalletDebitForReference(client, {
                restaurantId: order.restaurant_id,
                customerId: order.customer_id,
                currencyCode: normalizeCurrency(order.currency_code),
                amountCents: fallbackAmountCents,
                orderReferenceId: String(order.id),
                description: `Refund for cancelled order #${order.queue_number || order.id}`,
                createdByUserId: req.user?.id || null,
                correlationId: `food-order-customer-cancel:${order.id}`,
                actorType: 'system',
                metadata: { orderId: order.id, orderStatus: 'cancelled', restaurantId: order.restaurant_id },
              });
              const entry = refundResult.entry || null;
              return {
                refunded: refundResult.refunded,
                reason: refundResult.reason || null,
                amountCents: Number(entry?.amount_cents || 0),
                refundId: entry?.id != null ? String(entry.id) : null,
                wallet: {
                  accountId: refundResult.account?.id || entry?.account_id || null,
                  refundLedgerEntryId: entry?.id || null,
                  originalLedgerEntryId: entry?.metadata?.originalDebitEntryId || null,
                  balanceAfterCents: entry?.balance_after_cents ?? null,
                },
                entry,
                account: refundResult.account || null,
              };
            },
          })
          : { refunded: true, amountCents: 0, portions: [], fallbackResult: null };
        if (allocated.refunded) refundGrossLegCents = allocated.grossLegCents ?? refundCents;
        if (allocated.refunded && allocated.amountCents === 0) refundMethod = 'bonus';
        if (allocated.refunded && allocated.amountCents > 0) {
          const firstEntry = allocated.portions?.[0]?.walletRefund?.entry
            || allocated.fallbackResult?.entry || null;
          const firstAccount = allocated.portions?.[0]?.walletRefund?.account
            || allocated.fallbackResult?.account || null;
          await logFoodWalletOperatorAudit(client, {
            restaurantId: order.restaurant_id,
            businessId: restaurant.business_id,
            walletAccountId: firstAccount?.id || firstEntry?.account_id || null,
            customerId: allocated.portions?.[0]?.customerId || order.customer_id,
            operatorUserId: req.user?.id || null,
            actionType: 'order_wallet_refund',
            amountCents: allocated.amountCents,
            currencyCode: normalizeCurrency(order.currency_code),
            correlationId: `food-order-customer-cancel:${order.id}`,
            requestIp: req.ip || null,
            metadata: {
              orderId: order.id,
              orderStatus: 'cancelled',
              ledgerEntryId: allocated.refundId || null,
              refundReason: 'customer_cancel',
              allocated: Boolean(allocated.allocated),
              legScoped: Boolean(allocated.legScoped),
            },
          });
          refundMethod = 'wallet_credit';
        }
      } else if (refundCents > 0 && paymentMode === 'oxsteed_credit') {
        // Fix12 C: allocate per Credit tender portion and record
        // the POS rows; uncoverable legacy rows fall back to the
        // lump reference refund and the cancel still proceeds.
        if (cashRefundCents > 0) {
          const allocated = await executeAllocatedTenderRefund(client, {
            order,
            kind: 'oxsteed_credit',
            amountCents: cashRefundCents,
            grossAmountCents: refundCents,
            currencyCode: normalizeCurrency(order.currency_code),
            baseIdempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
            actorType: 'customer',
            source: 'customer_cancel_oxsteed_credit_refund',
            createdByUserId: req.user?.id || null,
            reason: 'Order cancelled by customer',
            requestIp: req.ip || null,
            metadata: { orderStatus: 'cancelled', refundReason: 'customer_cancel' },
            fallback: async (fallbackAmountCents) => {
              const refundResult = await refundCreditForReferenceInTransaction(client, {
                referenceType: 'food_order',
                referenceId: String(order.id),
                amountCents: fallbackAmountCents,
                idempotencyKey: `food-order:${order.id}:oxsteed-credit-refund`,
                actorUserId: req.user?.id || null,
                actorType: 'customer',
                reason: 'Order cancelled by customer',
                correlationId: `food-order-customer-cancel:${order.id}`,
                requestIp: req.ip || null,
                metadata: { orderId: order.id, orderStatus: 'cancelled', restaurantId: order.restaurant_id },
              });
              return {
                refunded: true,
                amountCents: fallbackAmountCents,
                refundId: refundResult?.transaction?.id != null
                  ? String(refundResult.transaction.id) : null,
                creditTransactionId: refundResult?.transaction?.id || null,
              };
            },
          });
          refundGrossLegCents = allocated.grossLegCents ?? refundCents;
          // Fix14 zero-leg align with the wallet path: a leg
          // that already exited at the POS moves no money now,
          // so the cancel does not claim a refund or flip
          // payment_status; the cash leg exits at the POS.
          if (!allocated.legAlreadyExited) refundMethod = 'oxsteed_credit';
        } else {
          refundMethod = 'oxsteed_credit';
        }
      } else if (refundCents > 0 && ['pay_now', 'card'].includes(paymentMode)) {
        // Fail closed: a paid card order with no recorded intent cannot be
        // refunded through this path, so do not cancel it as refunded.
        if (!order.stripe_payment_intent_id) {
          throw new AppError('The card refund could not be processed', 502, 'stripe_refund_failed', { orderId: order.id });
        }
        const cardRefund = cashRefundCents > 0
          ? await refundFoodOrderStripePayment(client, {
            order,
            amountCents: cashRefundCents,
            restaurantId: order.restaurant_id,
            createdByUserId: req.user?.id || null,
            status: 'cancelled',
            destinationCharge: paymentMode === 'card',
          })
          : { refund: null, chargeId: null };
        await logFoodWalletOperatorAudit(client, {
          restaurantId: order.restaurant_id,
          businessId: restaurant.business_id,
          walletAccountId: null,
          customerId: order.customer_id || null,
          operatorUserId: req.user?.id || null,
          actionType: 'order_card_refund',
          amountCents: Number(order.total_cents || 0),
          currencyCode: normalizeCurrency(order.currency_code),
          correlationId: `food-order-customer-cancel:${order.id}`,
          requestIp: req.ip || null,
          metadata: {
            orderId: order.id,
            orderStatus: 'cancelled',
            paymentMode,
            stripeRefundId: cardRefund.refund?.id || null,
            stripeChargeId: cardRefund.chargeId || null,
            refundReason: 'customer_cancel',
          },
        });
        refundMethod = paymentMode;
      }
      await promoRedemption.reversePromo(client, { surface: 'food', referenceId: order.id, reason: 'order_cancelled' });
      await releaseInventoryForOrder(client, {
        restaurantId: order.restaurant_id,
        orderId: order.id,
        locationId: order.location_id,
      });
      // Restore any anomalously consumed stock (normal customer-cancel
      // statuses never consumed). Signals are manager-review facts kept
      // in the inventory audit trail, not shown to the customer.
      await restoreInventoryForOrder(client, {
        restaurantId: order.restaurant_id,
        orderId: order.id,
        locationId: order.location_id,
        actorUserId: req.user?.id || null,
        businessId: restaurant.business_id || null,
      });
      await clawBackFoodLoyaltyOnRefund(client, order);
      // Only a refund that actually executed flips payment_status; an unpaid
      // order (pay at restaurant, direct payment) cancels with its payment
      // status untouched.
      const refundExecuted = refundMethod !== null;
      // Slice C: stamp the shared refund counter like the kitchen/
      // admin/agent executors, so later paths (and cashback clawback
      // reconciliation) see the cumulative refund instead of
      // refunding or keeping bonus against money already returned.
      // The executors above refund the order total.
      // Fix round 6 HIGH: merge only the counter delta into the
      // live metadata; overwriting the stale blob erased a
      // concurrently stamped checkoutSessionId and the retire
      // gate then restored bonus beside a payable session.
      // Fix12 C: beside a mixed tender only the exited leg's
      // gross share stamps, so the cash leg remains refundable
      // at the POS on the cancelled ticket.
      const cancelMetadata = refundExecuted
        ? { refunded_cents: refundGrossLegCents, admin_refunded_cents: refundGrossLegCents }
        : {};
      const { rows: [updated] } = await client.query(
        `UPDATE food_orders
            SET status = 'cancelled',
                cancelled_at = COALESCE(cancelled_at, NOW()),
                kitchen_stage = 'cancelled',
                payment_status = CASE
                  WHEN $2 THEN 'refunded'
                  ELSE payment_status
                END,
                metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
                updated_at = NOW()
          WHERE id = $1 AND status <> 'cancelled'
          RETURNING *`,
        [order.id, refundExecuted, JSON.stringify(cancelMetadata || {})]
      );
      await client.query(
        `INSERT INTO restaurant_kitchen_events
           (restaurant_id, food_order_id, event_type, from_status, to_status,
            station_label, reason, metadata, idempotency_key, created_by)
         VALUES ($1,$2,'order_cancelled',$3,'cancelled',NULL,$4,$5::jsonb,$6,$7)`,
        [
          order.restaurant_id,
          order.id,
          order.status,
          reason || null,
          JSON.stringify({ source: 'customer_cancel', actorType: 'customer' }),
          idempotencyKey || null,
          req.user?.id || null,
        ]
      );
      if (order.customer_id) {
        const { emitDomainEvent, foodEventProps } = require('../growth/emit');
        await emitDomainEvent(client, 'food.order_cancelled', foodEventProps(updated), { userId: order.customer_id });
      }
      return { order: updated, replayed: false, refundCents, refundMethod };
    }, 'food_customer_cancel');
    emitRestaurantOrder(result.order.business_id, 'food:order:updated', { order: result.order });
    emitRestaurantDisplay(result.order.restaurant_id, result.order);
    if (result.refundMethod
      || Math.max(0, Number(result.order.bonus_paid_minor) || 0) > 0) {
      // Refund clawback for paid cancels; for an unpaid pay_now
      // cancel the hook expires the still-payable Checkout
      // session and only then restores the bonus tender (slice C
      // HIGH). If the session cannot be retired the restore is
      // withheld and the sweep retries, never restored against a
      // session the customer can still pay at total-minus-bonus.
      require('../services/foodCashbackService').hookFoodCashback(result.order.id, 'refund');
    }
    res.json({
      order: result.order,
      replayed: result.replayed,
      // A refund leg that did not execute (no debit found) reports zero;
      // the preview amount is never presented as money moved.
      refundCents: result.refundMethod ? result.refundCents : 0,
      refundMethod: result.refundMethod,
    });
  } catch (err) {
    next(err);
  }
};

exports.listRestaurantPromotions = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    try {
      const { rows } = await pool.query(
        `SELECT p.id, p.code, p.title, p.description, p.discount_percent, p.discount_cents,
                p.min_subtotal_cents, p.valid_from, p.valid_until
           FROM food_restaurant_promotions p
           JOIN food_restaurants fr ON fr.id = p.restaurant_id
           JOIN businesses b ON b.id = fr.business_id
           JOIN users owner ON owner.id = b.user_id
          WHERE p.restaurant_id = $1
            AND fr.status IN ('active', 'paused')
                      AND fr.discovery_status = 'visible'
                      AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
            AND b.is_active = TRUE
            AND b.is_listed = TRUE
            AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
            AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
            AND b.deleted_at IS NULL
            AND owner.deleted_at IS NULL
            AND owner.is_active = TRUE
            AND owner.email_verified = TRUE
            AND owner.onboarding_completed = TRUE
            AND p.is_active = TRUE
            AND (p.valid_from IS NULL OR p.valid_from <= CURRENT_DATE)
            AND (p.valid_until IS NULL OR p.valid_until >= CURRENT_DATE)
          ORDER BY p.created_at DESC
          LIMIT 20`,
        [restaurantId]
      );
      return res.json({ promotions: rows });
    } catch (err) {
      if (isMissingRelationError(err)) return res.json({ promotions: [] });
      throw err;
    }
  } catch (err) {
    next(err);
  }
};

exports.createRestaurantPromotion = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantManage(restaurant);
    const code = normalizeString(req.body.code, 40);
    const title = normalizeString(req.body.title, 120);
    if (!code || !title) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        code: 'Code is required',
        title: 'Title is required',
      });
    }
    const discountPercent = req.body.discountPercent ?? req.body.discount_percent;
    const discountCents = req.body.discountCents ?? req.body.discount_cents;
    const { rows: [promotion] } = await pool.query(
      `INSERT INTO food_restaurant_promotions
         (restaurant_id, code, title, description, discount_percent, discount_cents,
          min_subtotal_cents, valid_from, valid_until, max_uses, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [
        restaurantId,
        code.toUpperCase(),
        title,
        normalizeString(req.body.description, 2000),
        discountPercent != null ? Number(discountPercent) : null,
        discountCents != null ? parseMoneyCents(discountCents, 'discountCents') : null,
        parseMoneyCents(req.body.minSubtotalCents ?? req.body.min_subtotal_cents ?? 0, 'minSubtotalCents'),
        req.body.validFrom || req.body.valid_from || null,
        req.body.validUntil || req.body.valid_until || null,
        parsePositiveInt(req.body.maxUses ?? req.body.max_uses),
        req.body.isActive !== false,
      ]
    );
    await auditFoodChange(req, restaurant, {
      action: 'restaurant.promotion.created',
      target_type: 'promotion',
      target_id: promotion.id,
      after_state: promotionAuditSnapshot(promotion),
    });
    res.status(201).json({ promotion });
  } catch (err) {
    if (isMissingRelationError(err)) {
      return next(new AppError('Promotions are not available yet', 503, 'promotions_unavailable'));
    }
    next(err);
  }
};

exports.listMerchantRestaurantPromotions = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, ['settings.view', 'settings.manage', 'restaurant.manage']);
    try {
      const { rows } = await pool.query(
        `SELECT id, code, title, description, discount_percent, discount_cents,
                min_subtotal_cents, valid_from, valid_until, max_uses, use_count,
                is_active, created_at, updated_at
           FROM food_restaurant_promotions
          WHERE restaurant_id = $1
          ORDER BY created_at DESC
          LIMIT 50`,
        [restaurantId]
      );
      return res.json({ promotions: rows });
    } catch (err) {
      if (isMissingRelationError(err)) return res.json({ promotions: [] });
      throw err;
    }
  } catch (err) {
    next(err);
  }
};

exports.updateRestaurantPromotion = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const promotionId = parsePositiveInt(req.params.promotionId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantManage(restaurant);

    const sets = ['updated_at = NOW()'];
    const params = [];

    if (req.body.isActive !== undefined || req.body.is_active !== undefined) {
      params.push(req.body.isActive !== false && req.body.is_active !== false);
      sets.push(`is_active = $${params.length}`);
    }
    if (req.body.title !== undefined) {
      const title = normalizeString(req.body.title, 120);
      if (!title) {
        throw new AppError('Validation failed', 400, 'validation_failed', { title: 'Title is required' });
      }
      params.push(title);
      sets.push(`title = $${params.length}`);
    }
    if (req.body.description !== undefined) {
      params.push(normalizeString(req.body.description, 2000));
      sets.push(`description = $${params.length}`);
    }
    if (req.body.validUntil !== undefined || req.body.valid_until !== undefined) {
      params.push(req.body.validUntil || req.body.valid_until || null);
      sets.push(`valid_until = $${params.length}`);
    }
    if (req.body.maxUses !== undefined || req.body.max_uses !== undefined) {
      params.push(parsePositiveInt(req.body.maxUses ?? req.body.max_uses));
      sets.push(`max_uses = $${params.length}`);
    }

    if (sets.length === 1) {
      throw new AppError('Validation failed', 400, 'validation_failed', { body: 'No supported fields to update' });
    }

    params.push(promotionId, restaurantId);

    try {
      const { rows: [existingPromotion] } = await pool.query(
        'SELECT * FROM food_restaurant_promotions WHERE id = $1 AND restaurant_id = $2',
        [promotionId, restaurantId]
      );
      const { rows: [promotion] } = await pool.query(
        `UPDATE food_restaurant_promotions
            SET ${sets.join(', ')}
          WHERE id = $${params.length - 1} AND restaurant_id = $${params.length}
          RETURNING *`,
        params
      );
      if (!promotion) throw new AppError('Promotion not found', 404, 'promotion_not_found');
      await auditFoodChange(req, restaurant, {
        action: 'restaurant.promotion.updated',
        target_type: 'promotion',
        target_id: promotion.id,
        before_state: promotionAuditSnapshot(existingPromotion),
        after_state: promotionAuditSnapshot(promotion),
      });
      return res.json({ promotion });
    } catch (err) {
      if (isMissingRelationError(err)) {
        return next(new AppError('Promotions are not available yet', 503, 'promotions_unavailable'));
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
};

exports.createOrderReview = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    const rating = parsePositiveInt(req.body.rating);
    const body = normalizeString(req.body.body, 2000);
    const trackingToken = normalizeString(req.body.trackingToken || req.body.tracking_token, 255);
    if (!orderId || !rating || rating < 1 || rating > 5) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        rating: 'Must be an integer from 1 to 5',
      });
    }

    let order;
    if (req.user?.id) {
      const { rows } = await pool.query(
        `SELECT * FROM food_orders WHERE id = $1 AND customer_id = $2`,
        [orderId, req.user.id]
      );
      order = rows[0];
    } else if (trackingToken) {
      try {
        order = await findCustomerFoodOrder(pool, orderId, null, trackingToken);
      } catch (err) {
        if (err.status === 404) order = null;
        else throw err;
      }
    }
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');
    if (order.status !== 'completed') {
      throw new AppError('Only completed orders can be reviewed', 409, 'order_not_reviewable');
    }

    const customerId = req.user?.id || order.customer_id || null;
    const { rows: [review] } = await pool.query(
      `INSERT INTO food_reviews (restaurant_id, order_id, customer_id, rating, body)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (order_id) DO NOTHING
       RETURNING id, restaurant_id, order_id, customer_id, rating, body, created_at`,
      [order.restaurant_id, orderId, customerId, rating, body]
    );
    if (!review) {
      throw new AppError('Review already submitted for this order', 409, 'review_exists');
    }
    res.status(201).json({ review });
  } catch (err) {
    if (isMissingRelationError(err)) {
      return next(new AppError('Reviews are not available yet', 503, 'reviews_unavailable'));
    }
    next(err);
  }
};

// Shared lookup for the edit/delete flows: the caller proves ownership of the
// order either as the signed-in customer or via the guest tracking token
// (createOrderReview allows guest reviews, so edit/delete must too).
async function findOwnOrderReview(orderId, userId, trackingToken) {
  let order;
  if (userId) {
    const { rows } = await pool.query(
      `SELECT * FROM food_orders WHERE id = $1 AND customer_id = $2`,
      [orderId, userId]
    );
    order = rows[0];
  } else if (trackingToken) {
    order = await findCustomerFoodOrder(pool, orderId, null, trackingToken);
  }
  if (!order) throw new AppError('Order not found', 404, 'order_not_found');
  const { rows } = await pool.query(
    `SELECT * FROM food_reviews WHERE order_id = $1`,
    [orderId]
  );
  const review = rows[0];
  if (!review) throw new AppError('Review not found', 404, 'review_not_found');
  return { order, review };
}

exports.updateOrderReview = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    const trackingToken = normalizeString(req.body.trackingToken || req.body.tracking_token, 255);
    const hasRating = req.body.rating !== undefined && req.body.rating !== null && req.body.rating !== '';
    const rating = hasRating ? parsePositiveInt(req.body.rating) : null;
    const hasBody = req.body.body !== undefined;
    const body = hasBody ? normalizeString(req.body.body, 2000) : null;
    if (!orderId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { orderId: 'Invalid order id' });
    }
    if (hasRating && (!rating || rating < 1 || rating > 5)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        rating: 'Must be an integer from 1 to 5',
      });
    }
    if (!hasRating && !hasBody) {
      throw new AppError('Validation failed', 400, 'validation_failed', { body: 'Nothing to update' });
    }

    const { review } = await findOwnOrderReview(orderId, req.user?.id, trackingToken);

    const sets = [];
    const params = [review.id];
    if (hasRating) {
      params.push(rating);
      sets.push(`rating = $${params.length}`);
    }
    if (hasBody) {
      params.push(body);
      sets.push(`body = $${params.length}`);
    }
    const { rows: [updated] } = await pool.query(
      `UPDATE food_reviews SET ${sets.join(', ')}
        WHERE id = $1
        RETURNING id, restaurant_id, order_id, customer_id, rating, body, response, responded_at, created_at`,
      params
    );
    res.json({ review: updated });
  } catch (err) {
    if (isMissingRelationError(err)) {
      return next(new AppError('Reviews are not available yet', 503, 'reviews_unavailable'));
    }
    next(err);
  }
};

exports.deleteOrderReview = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    const trackingToken = normalizeString(
      req.query.trackingToken || req.query.tracking_token
        || req.body?.trackingToken || req.body?.tracking_token,
      255
    );
    if (!orderId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { orderId: 'Invalid order id' });
    }

    const { review } = await findOwnOrderReview(orderId, req.user?.id, trackingToken);
    await pool.query(`DELETE FROM food_reviews WHERE id = $1`, [review.id]);
    res.json({ deleted: true });
  } catch (err) {
    if (isMissingRelationError(err)) {
      return next(new AppError('Reviews are not available yet', 503, 'reviews_unavailable'));
    }
    next(err);
  }
};

exports.respondToOrderReview = async (req, res, next) => {
  try {
    const orderId = parsePositiveInt(req.params.orderId);
    const response = normalizeString(req.body.response, 2000);
    if (!orderId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { orderId: 'Invalid order id' });
    }
    if (!response || response.length < 2) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        response: 'Response text is required',
      });
    }

    const { rows } = await pool.query(
      `SELECT fr.*, fo.restaurant_id
         FROM food_reviews fr
         JOIN food_orders fo ON fo.id = fr.order_id
        WHERE fr.order_id = $1`,
      [orderId]
    );
    const review = rows[0];
    if (!review) throw new AppError('Review not found', 404, 'review_not_found');

    const restaurant = await requireRestaurantAccess(req.user.id, review.restaurant_id);
    await assertRestaurantPermission(
      restaurant,
      ['restaurant.manage', 'orders.manage'],
      'You do not have permission to respond to reviews'
    );

    const { rows: [updated] } = await pool.query(
      `UPDATE food_reviews
          SET response = $2, responded_at = NOW()
        WHERE id = $1
        RETURNING id, restaurant_id, order_id, customer_id, rating, body, response, responded_at, created_at`,
      [review.id, response]
    );
    res.json({ review: updated });
  } catch (err) {
    if (isMissingRelationError(err)) {
      return next(new AppError('Reviews are not available yet', 503, 'reviews_unavailable'));
    }
    next(err);
  }
};

async function buildRestaurantSetupProgress(restaurantId, restaurant) {
  let menuCount = 0;
  let locationCount = 0;
  try {
    const { rows: menuRows } = await pool.query(
      `SELECT COUNT(*)::int AS count
         FROM food_menu_items
        WHERE restaurant_id = $1
          AND publication_status = 'published'
          AND archived_at IS NULL`,
      [restaurantId]
    );
    menuCount = Number(menuRows[0]?.count || 0);
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
  }
  try {
    const { rows: locationRows } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM restaurant_locations WHERE restaurant_id = $1 AND status = 'active'`,
      [restaurantId]
    );
    locationCount = Number(locationRows[0]?.count || 0);
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
  }

  const hours = normalizeHoursInput(restaurant.operating_hours);
  const hasHours = Boolean(hours.weekly && Object.keys(hours.weekly).length > 0);
  const hasProfile = Boolean(
    normalizeString(restaurant.display_name, 160)
    && (normalizeString(restaurant.description, 2000) || (Array.isArray(restaurant.cuisine_tags) && restaurant.cuisine_tags.length))
  );
  const hasLocation = Boolean(
    locationCount > 0
    || (normalizeString(restaurant.address_city, 120)
      && Number.isFinite(Number(restaurant.latitude))
      && Number.isFinite(Number(restaurant.longitude)))
  );

  const steps = [
    { id: 'profile', title: 'Restaurant profile', complete: hasProfile },
    { id: 'location', title: 'Location', complete: hasLocation },
    { id: 'hours', title: 'Operating hours', complete: hasHours },
    { id: 'menu', title: 'Menu items', complete: menuCount > 0 },
    { id: 'publish', title: 'Go live', complete: restaurant.status === 'active' },
  ];
  const readyToPublish = steps.slice(0, 4).every((step) => step.complete);
  const nextStep = steps.find((step) => !step.complete && step.id !== 'publish') || null;
  return { steps, readyToPublish, nextStepId: nextStep?.id || null, menuItemCount: menuCount, locationCount };
}

exports.getRestaurantSetupProgress = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const access = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(access, ['settings.view', 'settings.manage', 'restaurant.manage']);
    const { rows } = await pool.query(`SELECT * FROM food_restaurants WHERE id = $1`, [restaurantId]);
    const restaurant = rows[0];
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const progress = await buildRestaurantSetupProgress(restaurantId, restaurant);
    res.json(progress);
  } catch (err) {
    next(err);
  }
};

exports.listRestaurantLocations = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    let isMerchant = false;
    if (req.user?.id) {
      try {
        const access = await requireRestaurantAccess(req.user.id, restaurantId);
        await assertRestaurantPermission(access, ['settings.view', 'settings.manage', 'restaurant.manage']);
        isMerchant = true;
      } catch (_) {
        isMerchant = false;
      }
    }
    if (!isMerchant) {
      const { rows: restaurants } = await pool.query(
        `SELECT fr.id
           FROM food_restaurants fr
           JOIN businesses b ON b.id = fr.business_id
           JOIN users owner ON owner.id = b.user_id
          WHERE fr.id = $1
            AND fr.status = 'active'
                      AND fr.discovery_status = 'visible'
                      AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
            AND b.is_active = TRUE
            AND b.is_listed = TRUE
            AND COALESCE(b.setup_status, 'active') = 'active'
            AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
            AND b.deleted_at IS NULL
            AND owner.deleted_at IS NULL
            AND owner.is_active = TRUE
            AND owner.email_verified = TRUE
            AND owner.onboarding_completed = TRUE`,
        [restaurantId]
      );
      if (!restaurants[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    try {
      const { rows } = await pool.query(
        `SELECT id, restaurant_id, name, address_street, address_city, address_state, address_zip,
                address_country, latitude, longitude, timezone, phone, is_primary, status,
                operating_hours, tax_rate_bps, service_fee_bps, tax_inclusive,
                tax_jurisdiction, online_order_pacing_max_per_15_min,
                in_store_order_pacing_max_per_15_min, prep_time_extension_min,
                prep_time_auto_extend_max_min, prep_time_auto_extend_threshold_orders,
                prep_time_auto_extend_per_order_min, region_id,
                (SELECT rr.name FROM restaurant_regions rr
                  WHERE rr.restaurant_id = restaurant_locations.restaurant_id
                    AND rr.id = restaurant_locations.region_id) AS region_name,
                created_at, updated_at
           FROM restaurant_locations
          WHERE restaurant_id = $1 ${isMerchant ? '' : "AND status = 'active'"}
          ORDER BY is_primary DESC, name ASC`,
        [restaurantId]
      );
      return res.json({ locations: rows.map(attachRestaurantHours) });
    } catch (err) {
      if (isMissingRelationError(err)) return res.json({ locations: [] });
      throw err;
    }
  } catch (err) {
    next(err);
  }
};

// F-26 convergence: one location controller. The canonical implementation
// lives in restaurantAppFlowController (transactions, region assignment,
// primary-flip guards, store_code, prep-time auto-extend fields); this
// adapter preserves the legacy /api/food/restaurants/:restaurantId/locations
// route contract. The require is lazy because restaurantAppFlowController
// already requires this module.
exports.createRestaurantLocation = (req, res, next) =>
  require('./restaurantAppFlowController').createRestaurantLocation(req, res, next);

// F-26 convergence: one location controller. The canonical implementation
// lives in restaurantAppFlowController (transactions, region assignment,
// primary-flip guards, store_code, prep-time auto-extend fields); this
// adapter preserves the legacy /api/food/restaurants/:restaurantId/locations
// route contract. The require is lazy because restaurantAppFlowController
// already requires this module.
exports.updateRestaurantLocation = (req, res, next) =>
  require('./restaurantAppFlowController').updateRestaurantLocation(req, res, next);

// ── F-19: per-store tax rules ─────────────────────────────────────────────
// Named, stackable tax rates with a target (line items, the delivery fee,
// or the service fee). A rule with location_id NULL applies to every
// store of the brand; a store-scoped rule applies to that store only.
// All writes are restaurant.manage-gated and audit-logged with
// before/after (tax rules are money-relevant).

const TAX_RULE_APPLIES_TO = new Set(['items', 'delivery_fee', 'service_fee']);

function normalizeTaxRuleAppliesTo(value) {
  const appliesTo = normalizeString(value, 24);
  if (!TAX_RULE_APPLIES_TO.has(appliesTo)) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      appliesTo: 'Must be items, delivery_fee, or service_fee',
    });
  }
  return appliesTo;
}

function normalizeTaxRuleRate(value) {
  if (value === undefined || value === null || value === '') {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      rateBps: 'A tax rate is required',
    });
  }
  const rate = Math.round(Number(value));
  if (!Number.isSafeInteger(rate) || rate < 0 || rate > 10000) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      rateBps: 'Enter a rate from 0 to 100 percent',
    });
  }
  return rate;
}

async function resolveTaxRuleLocation(client, restaurantId, locationId) {
  if (locationId === null || locationId === undefined || locationId === '') return null;
  const id = parsePositiveInt(locationId);
  if (!id) throw new AppError('Validation failed', 400, 'validation_failed', { locationId: 'Invalid store' });
  const { rows: [location] } = await client.query(
    'SELECT id FROM restaurant_locations WHERE id = $1 AND restaurant_id = $2',
    [id, restaurantId]
  );
  if (!location) throw new AppError('Location not found', 404, 'location_not_found');
  return id;
}

function taxRuleShape(row) {
  return {
    id: Number(row.id),
    restaurant_id: Number(row.restaurant_id),
    location_id: row.location_id === null ? null : Number(row.location_id),
    name: row.name,
    rate_bps: Number(row.rate_bps),
    applies_to: row.applies_to,
    tax_category: row.tax_category || null,
    is_active: row.is_active,
    sort_order: Number(row.sort_order || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

exports.listTaxRules = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantManage(restaurant);
    const locationId = req.query.locationId ?? req.query.location_id;
    const { rows } = await pool.query(
      `SELECT * FROM restaurant_tax_rules
        WHERE restaurant_id = $1
          ${locationId !== undefined && locationId !== null && locationId !== ''
            ? 'AND (location_id IS NULL OR location_id = $2::bigint)'
            : ''}
        ORDER BY sort_order ASC, id ASC`,
      locationId !== undefined && locationId !== null && locationId !== ''
        ? [restaurantId, parsePositiveInt(locationId) || 0]
        : [restaurantId]
    );
    res.json({ rules: rows.map(taxRuleShape) });
  } catch (err) {
    next(err);
  }
};

exports.createTaxRule = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantManage(restaurant);
    const name = normalizeString(req.body.name, 120);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
    const rateBps = normalizeTaxRuleRate(req.body.rateBps ?? req.body.rate_bps);
    const appliesTo = normalizeTaxRuleAppliesTo(req.body.appliesTo ?? req.body.applies_to);
    const taxCategory = normalizeTaxCategory(req.body.taxCategory ?? req.body.tax_category);
    const sortOrder = Number.isSafeInteger(Number(req.body.sortOrder ?? req.body.sort_order))
      ? Number(req.body.sortOrder ?? req.body.sort_order)
      : 0;
    const rule = await withTransaction(pool, async (client) => {
      const locationId = await resolveTaxRuleLocation(
        client, restaurantId, req.body.locationId ?? req.body.location_id
      );
      const { rows: [created] } = await client.query(
        `INSERT INTO restaurant_tax_rules
           (restaurant_id, location_id, name, rate_bps, applies_to, tax_category, is_active, sort_order, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8)
         RETURNING *`,
        [restaurantId, locationId, name, rateBps, appliesTo, taxCategory, sortOrder, req.user.id]
      );
      await auditFoodChange(req, restaurant, {
        client,
        action: 'restaurant.tax_rule.created',
        target_type: 'tax_rule',
        target_id: created.id,
        after_state: taxRuleShape(created),
      });
      return created;
    }, 'food_create_tax_rule');
    res.status(201).json({ rule: taxRuleShape(rule) });
  } catch (err) {
    next(err);
  }
};

exports.updateTaxRule = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const ruleId = parsePositiveInt(req.params.ruleId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantManage(restaurant);
    const rule = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM restaurant_tax_rules WHERE id = $1 AND restaurant_id = $2',
        [ruleId, restaurantId]
      );
      if (!existing) throw new AppError('Tax rule not found', 404, 'tax_rule_not_found');
      const sets = [];
      const params = [];
      if (req.body.name !== undefined) {
        const name = normalizeString(req.body.name, 120);
        if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name is required' });
        params.push(name);
        sets.push(`name = $${params.length}`);
      }
      if (req.body.rateBps !== undefined || req.body.rate_bps !== undefined) {
        params.push(normalizeTaxRuleRate(req.body.rateBps ?? req.body.rate_bps));
        sets.push(`rate_bps = $${params.length}`);
      }
      if (req.body.appliesTo !== undefined || req.body.applies_to !== undefined) {
        params.push(normalizeTaxRuleAppliesTo(req.body.appliesTo ?? req.body.applies_to));
        sets.push(`applies_to = $${params.length}`);
      }
      if (req.body.taxCategory !== undefined || req.body.tax_category !== undefined) {
        params.push(normalizeTaxCategory(req.body.taxCategory ?? req.body.tax_category));
        sets.push(`tax_category = $${params.length}`);
      }
      if (req.body.isActive !== undefined || req.body.is_active !== undefined) {
        params.push((req.body.isActive ?? req.body.is_active) !== false);
        sets.push(`is_active = $${params.length}`);
      }
      if (req.body.sortOrder !== undefined || req.body.sort_order !== undefined) {
        const sortOrder = Number(req.body.sortOrder ?? req.body.sort_order);
        params.push(Number.isSafeInteger(sortOrder) ? sortOrder : 0);
        sets.push(`sort_order = $${params.length}`);
      }
      let locationChanged = false;
      let locationId = existing.location_id;
      if (Object.hasOwn(req.body, 'locationId') || Object.hasOwn(req.body, 'location_id')) {
        locationId = await resolveTaxRuleLocation(
          client, restaurantId, req.body.locationId ?? req.body.location_id
        );
        locationChanged = true;
        params.push(locationId);
        sets.push(`location_id = $${params.length}`);
      }
      if (sets.length === 0 && !locationChanged) {
        throw new AppError('Validation failed', 400, 'validation_failed', { body: 'No updatable fields provided' });
      }
      params.push(ruleId, restaurantId);
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_tax_rules
            SET ${sets.join(', ')}, updated_at = NOW()
          WHERE id = $${params.length - 1} AND restaurant_id = $${params.length}
          RETURNING *`,
        params
      );
      await auditFoodChange(req, restaurant, {
        client,
        action: 'restaurant.tax_rule.updated',
        target_type: 'tax_rule',
        target_id: updated.id,
        before_state: taxRuleShape(existing),
        after_state: taxRuleShape(updated),
      });
      return updated;
    }, 'food_update_tax_rule');
    res.json({ rule: taxRuleShape(rule) });
  } catch (err) {
    next(err);
  }
};

exports.deleteTaxRule = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const ruleId = parsePositiveInt(req.params.ruleId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantManage(restaurant);
    await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        'SELECT * FROM restaurant_tax_rules WHERE id = $1 AND restaurant_id = $2',
        [ruleId, restaurantId]
      );
      if (!existing) throw new AppError('Tax rule not found', 404, 'tax_rule_not_found');
      // Soft-delete: orders snapshot their rules at creation, but keeping
      // the row preserves history for past snapshots that reference it.
      await client.query(
        'UPDATE restaurant_tax_rules SET is_active = FALSE, updated_at = NOW() WHERE id = $1',
        [ruleId]
      );
      await auditFoodChange(req, restaurant, {
        client,
        action: 'restaurant.tax_rule.deleted',
        target_type: 'tax_rule',
        target_id: existing.id,
        before_state: taxRuleShape(existing),
        after_state: { ...taxRuleShape(existing), is_active: false },
      });
    }, 'food_delete_tax_rule');
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
};

exports.createRestaurantCustomerMessage = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }

    const subject = normalizeString(req.body.subject, 160);
    const message = normalizeString(req.body.message || req.body.body, 2500);
    const clientMessageId = req.get('Idempotency-Key')
      || req.body.clientMessageId
      || req.body.client_message_id
      || null;
    if (!message) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        message: 'Message is required',
      });
    }
    if (clientMessageId && !isUuid(clientMessageId)) {
      throw new AppError('clientMessageId must be a valid UUID', 400, 'validation_failed');
    }

    const stagePrimary=primaryMessageEncryption.STAGE_PRIMARY_MESSAGES;
    const restaurantScope=`SELECT fr.id, fr.business_id, fr.owner_user_id, fr.display_name, fr.status
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         JOIN users owner ON owner.id = b.user_id
        WHERE fr.id = $1
          AND fr.status IN ('active', 'paused', 'draft')
          AND b.is_active = TRUE AND fr.owner_user_id = b.user_id
          AND b.deleted_at IS NULL
          AND owner.deleted_at IS NULL
          AND owner.is_active = TRUE
          AND owner.email_verified = TRUE
          AND owner.onboarding_completed = TRUE
          -- H5: admin-hidden restaurants are not contactable.
          AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE`;
    const {rows:[restaurant]}=await pool.query(restaurantScope,[restaurantId]);
    if (!restaurant) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }

    // P1-266: a message with no reachable recipient used to be accepted with a
    // 201 and delivered nowhere. Refuse it up front instead.
    if (restaurant.owner_user_id && String(restaurant.owner_user_id) === String(req.user.id)) {
      throw new AppError('You cannot message your own restaurant', 409, 'cannot_message_own_restaurant');
    }
    if (!restaurant.business_id || !restaurant.owner_user_id) {
      throw new AppError('This restaurant cannot receive messages right now', 409, 'restaurant_unreachable');
    }

    const cleanSubject = subject || `Question for ${restaurant.display_name}`;
    const rawContent = `${cleanSubject}\n\n${message}`;
    const customerName = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'OxSteed customer';
    const customerEmail = req.user.email || null;
    const result = await withTransaction(pool, async (client) => {
      if(stagePrimary){
        const {rows:[actor]}=await client.query(
          'SELECT id FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE NOWAIT',[req.user.id]);
        if(!actor)throw new AppError('Restaurant conversation unavailable',403,'restaurant_conversation_failed');
        // The early lookup is not continuing authority after owner or
        // restaurant visibility changes. Pin the exact existing scope.
        const {rows:[current]}=await client.query(restaurantScope+
          ' AND fr.business_id=$2 AND fr.owner_user_id=$3 AND owner.pseudonymized_at IS NULL FOR SHARE OF fr,b,owner NOWAIT',
          [restaurant.id,restaurant.business_id,restaurant.owner_user_id]);
        if(!current||current.display_name!==restaurant.display_name)
          throw new AppError('Restaurant conversation unavailable',409,'restaurant_conversation_failed');
      }
      // Serialize first contact and retries for this customer and business.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
        [`restaurant-inquiry:${restaurant.business_id}:${req.user.id}`]);
      let prior = null;
      if (clientMessageId) {
        const { rows } = await client.query(
          `SELECT r.id, r.restaurant_id, r.business_id, r.customer_user_id, r.subject, r.message, r.status,
                  r.conversation_id, r.chat_message_id, r.client_message_id, r.created_at,
                  m.id AS live_message_id
             FROM food_restaurant_customer_messages r
             LEFT JOIN messages m ON m.id = r.chat_message_id AND m.conversation_id = r.conversation_id
               AND m.sender_id = r.customer_user_id AND m.client_message_id = r.client_message_id
               AND m.deleted_at IS NULL AND m.edited_at IS NULL
            WHERE r.restaurant_id = $1 AND r.customer_user_id = $2 AND r.client_message_id = $3`,
          [restaurant.id, req.user.id, clientMessageId]
        );
        prior = rows[0];
        if (prior && (!prior.live_message_id || String(prior.business_id) !== String(restaurant.business_id)
            || prior.subject !== cleanSubject || prior.message !== message)) {
          throw new AppError('Restaurant message retry does not match', 409, 'message_retry_mismatch');
        }
      }

      const { rows } = await client.query(
        `SELECT id, status, archived_at FROM conversations
          WHERE customer_id = $1 AND helper_id = $2 AND job_id IS NULL AND business_id = $3
            AND ($4::uuid IS NULL OR id = $4)
          ORDER BY updated_at DESC NULLS LAST, id DESC LIMIT 1 FOR UPDATE`,
        [req.user.id, restaurant.owner_user_id, restaurant.business_id, prior?.conversation_id || null]
      );
      let thread = rows[0];
      if (!thread && !prior) {
        const inserted = await client.query(
          `INSERT INTO conversations (customer_id, helper_id, job_id, business_id, last_message_at)
           VALUES ($1, $2, NULL, $3, NOW()) ON CONFLICT DO NOTHING RETURNING id, status, archived_at`,
          [req.user.id, restaurant.owner_user_id, restaurant.business_id]
        );
        thread = inserted.rows[0];
      }
      if (!thread) throw new AppError('Restaurant conversation unavailable', 409, 'restaurant_conversation_failed');
      const threadId = thread.id;
      const { content: chatContent } = await prepareConversationSend(client, {
        conversationId: threadId, userId: req.user.id, rawContent,
        conv: { ...thread, customer_id: req.user.id, helper_id: restaurant.owner_user_id, business_id: restaurant.business_id },
      });
      if (prior) {
        let verifiedContent=chatContent;
        if(stagePrimary){
          const {rows:[primary]}=await client.query(
            'SELECT id,conversation_id,sender_id,message_type,client_message_id,content,deleted_at,edited_at,attachments,reply_to_message_id FROM messages WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 AND client_message_id=$4 FOR UPDATE',
            [prior.chat_message_id,threadId,req.user.id,clientMessageId]);
          if(!primary||primary.deleted_at!=null||primary.edited_at!=null||primary.message_type!=='text'
            ||primary.content!==chatContent||(primary.attachments||[]).length||primary.reply_to_message_id!=null)
            throw new AppError('Restaurant message retry does not match',409,'message_retry_mismatch');
          await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,primary);
          verifiedContent=primary.content;
        }
        return { record: prior, conversationId: threadId, chatMessageId: prior.chat_message_id, chatContent:verifiedContent, replayed: true };
      }
      const insertedMessage = await primaryMessageEncryption.insertMessage(client, 'foodKeyed', true,
        [threadId, req.user.id, chatContent, clientMessageId]
      );
      const messageId = insertedMessage.rows[0]?.id;
      // A conflict with no matching restaurant record is never a successful retry.
      if (!messageId) throw new AppError('Restaurant message conflict', 409, 'message_retry_mismatch');
      await client.query('UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1', [threadId]);

      const insertedRecord = await client.query(
        `INSERT INTO food_restaurant_customer_messages
           (restaurant_id, business_id, customer_user_id, subject, message, metadata, conversation_id, chat_message_id, client_message_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (restaurant_id, customer_user_id, client_message_id)
         WHERE client_message_id IS NOT NULL DO NOTHING
         RETURNING id, restaurant_id, business_id, customer_user_id, subject, message, status,
                   conversation_id, chat_message_id, client_message_id, created_at`,
        [
          restaurant.id,
          restaurant.business_id,
          req.user.id,
          cleanSubject,
          message,
          JSON.stringify({ source: 'restaurant_contact' }),
          threadId,
          messageId,
          clientMessageId,
        ]
      );

      if (!insertedRecord.rows[0]) {
        throw new AppError('Restaurant message conflict', 409, 'message_retry_mismatch');
      }

      return {
        record: insertedRecord.rows[0],
        chatContent,
        conversationId: threadId,
        chatMessageId: messageId,
        replayed: false,
      };
    }, 'create_restaurant_customer_message');
    const { record, conversationId, chatMessageId, chatContent } = result;

    if (conversationId && restaurant.business_id) {
      const businessConversationId = await ensureBusinessConversation({
        businessId: restaurant.business_id,
        legacyConversationId: conversationId,
        customerId: req.user.id,
        customerName,
        customerEmail,
        customerPhone: req.user.phone || null,
        subject: cleanSubject,
        createdById: req.user.id,
      });

      const mirrored = businessConversationId && await mirrorMessage({
        businessConversationId,
        legacyConversationId: conversationId,
        senderId: req.user.id,
        senderName: customerName,
        senderEmail: customerEmail,
        senderType: 'customer',
        content: chatContent,
        messageType: 'text',
        legacyMessageId: chatMessageId,
        clientMessageId,
      });
      if (!mirrored) throw new AppError('Restaurant inbox unavailable', 503, 'restaurant_inbox_unavailable');
      if(stagePrimary){
        // Exact bound mirror only, including on an idempotent repair after
        // primary COMMIT; do not accept an unrelated legacy mirror ID.
        const {rows:[copy]}=await pool.query(
          `SELECT bm.id FROM business_messages bm JOIN business_conversations bc ON bc.id=bm.conversation_id
            WHERE bm.id=$1 AND bm.legacy_message_id=$2 AND bm.sender_id=$3
              AND bm.content=$4 AND bm.message_type='text' AND bm.deleted_at IS NULL
              AND bc.legacy_conversation_id=$5 AND bc.business_id=$6 AND bc.customer_id=$3 AND bc.conversation_type='customer'`,
          [mirrored,chatMessageId,req.user.id,chatContent,conversationId,restaurant.business_id]);
        if(!copy)throw new AppError('Restaurant inbox unavailable',503,'restaurant_inbox_unavailable');
      }
    }

    if (!result?.replayed && restaurant.business_id) {
      const recipientIds = new Set();
      try {
        const { rows: reps } = await pool.query(messageRecipientsSql(), [restaurant.business_id, conversationId]);
        reps.forEach((row) => recipientIds.add(String(row.member_id)));
      } catch (repError) {
        logger.warn('Failed to load restaurant business representatives', {
          businessId: restaurant.business_id,
          error: repError.message,
        });
      }
      recipientIds.delete(String(req.user.id));

      if (conversationId && chatMessageId) {
        socketService.broadcastToConversation(conversationId, 'message:new', {
          conversationId,
          message: {
            id: chatMessageId,
            conversation_id: conversationId,
            sender_id: req.user.id,
            sender_name: customerName,
            content: chatContent,
            message_type: 'text',
            is_read: false,
            created_at: new Date().toISOString(),
          },
        });
        recipientIds.forEach((recipientId) => {
          socketService.broadcastToUser(recipientId, 'message:new', {
            conversationId,
            messageId: chatMessageId,
          });
        });
      }

      await Promise.allSettled([...recipientIds].map((recipientId) => notificationService.sendNotification({
        userId: recipientId,
        type: 'food_restaurant_message',
        title: 'New restaurant message',
        body: `A customer sent a message to ${restaurant.display_name}.`,
        data: {
          restaurantId: String(restaurant.id),
          businessId: String(restaurant.business_id),
          messageId: String(record.id),
          conversationId: conversationId ? String(conversationId) : null,
          chatMessageId: chatMessageId ? String(chatMessageId) : null,
        },
        action_url: conversationId ? `/messages/${conversationId}` : `/business/${restaurant.business_id}`,
        idempotencyKey: `restaurant-message:${record.id}:${recipientId}`,
      })));
    }

    res.status(result?.replayed ? 200 : 201).json({
      message: record,
      conversation: conversationId ? { id: conversationId } : null,
      conversationId,
    });
  } catch (err) {
    if (isMissingRelationError(err)) {
      return next(new AppError('Restaurant messaging is not available yet', 503, 'restaurant_messaging_unavailable'));
    }
    next(err);
  }
};

exports.createRestaurantReport = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }

    const allowedReasons = new Set([
      'menu_inaccurate',
      'wrong_hours_location',
      'food_safety',
      'fraud',
      'inappropriate',
      'order_issue',
      'other',
    ]);
    const reason = normalizeString(req.body.reason, 40) || 'other';
    if (!allowedReasons.has(reason)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        reason: 'Invalid report reason',
      });
    }
    const description = normalizeString(req.body.description || req.body.message, 2500);
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed');
    }

    const { rows: [restaurant] } = await pool.query(
      `SELECT id, business_id, display_name, status
         FROM food_restaurants
        WHERE id = $1
          AND status IN ('active', 'paused', 'draft', 'suspended')`,
      [restaurantId]
    );
    if (!restaurant) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }

    const { rows: [rawProfile] } = await pool.query(
      `SELECT first_name, last_name, ${contactRead.project(['email'])}${contactRead.encrypted ? ', id' : ''} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''} LIMIT 1`,
      [req.user.id]
    );
    if (contactRead.encrypted && !rawProfile) throw new AppError('Account not found', 401, 'auth_required');
    const userProfile = contactRead.hydrate(rawProfile, ['email']);
    const reporterName = `${userProfile?.first_name || req.user.first_name || ''} ${userProfile?.last_name || req.user.last_name || ''}`.trim() || 'OxSteed user';
    const reporterEmail = contactRead.encrypted ? userProfile.email : userProfile?.email || req.user.email || 'support@oxsteed.com';
    const reportPriority = ['food_safety', 'fraud', 'inappropriate'].includes(reason) ? 'high' : 'normal';

    const result = await withTransaction(pool, async (client) => {
      const supportTicket = await createSupportCase(client, {
        userId: req.user.id,
        name: reporterName,
        email: reporterEmail,
        subject: `Restaurant report: ${restaurant.display_name}`,
        category: `restaurant_${reason}`,
        priority: reportPriority,
        metadata: {
          app: 'oxsteed-main-ios',
          source: 'restaurant_report',
          restaurantId: String(restaurant.id),
          businessId: restaurant.business_id ? String(restaurant.business_id) : null,
          reason,
        },
        message: [
          `Restaurant: ${restaurant.display_name}`,
          `Reason: ${reason}`,
          '',
          description || 'No additional details provided.',
        ].join('\n'),
        clientRequestId,
      });

      const { rows: [report] } = await client.query(
        `INSERT INTO food_restaurant_reports
           (restaurant_id, business_id, reporter_user_id, reason, description, metadata, support_ticket_id, client_request_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (client_request_id)
         WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING id, restaurant_id, business_id, reason, description, status, support_ticket_id, created_at`,
        [
          restaurant.id,
          restaurant.business_id,
          req.user.id,
          reason,
          description,
          JSON.stringify({
            source: 'oxsteed_main_ios',
            userAgent: req.get('user-agent') || null,
            supportTicketId: String(supportTicket.id),
          }),
          supportTicket.id,
          clientRequestId,
        ]
      );

      let record = report;
      let replayed = Boolean(supportTicket.replayed);
      if (!record && clientRequestId) {
        const existing = await client.query(
          `SELECT id, restaurant_id, business_id, reason, description, status, support_ticket_id, created_at
             FROM food_restaurant_reports
            WHERE reporter_user_id = $1 AND client_request_id = $2
            LIMIT 1`,
          [req.user.id, clientRequestId],
        );
        record = existing.rows[0];
        replayed = Boolean(record) || replayed;
      }
      if (!record) throw new AppError('Restaurant report could not be created or recovered', 500, 'processing_error');
      return { record, ticket: supportTicket, replayed };
    }, 'create_restaurant_report_with_support_ticket');

    if (!result.replayed) {
      scheduleSupportMessageNotifications({
        ticketId: result.ticket?.id,
        messageId: result.ticket?.messageId,
        body: description || `Restaurant report: ${reason}`,
        title: 'New restaurant report',
      });
    }

    res.status(result?.replayed ? 200 : 201).json({
      report: result.record,
      ticket: result.ticket ? {
        id: String(result.ticket.id),
        ticketNumber: Number(result.ticket.ticket_number),
        status: result.ticket.status,
        priority: result.ticket.priority,
        createdAt: result.ticket.created_at,
      } : null,
      idempotent: Boolean(result?.replayed),
    });
  } catch (err) {
    if (isMissingRelationError(err)) {
      return next(new AppError('Restaurant reporting is not available yet', 503, 'restaurant_reporting_unavailable'));
    }
    next(err);
  }
};

// ── POS operations: split, merge ───────────────────────────────────────
// ── Test seams (exported for unit tests) ────────────────────────────────
exports._refundFoodOrderStripePayment = refundFoodOrderStripePayment;
exports._clawBackFoodLoyaltyOnRefund = clawBackFoodLoyaltyOnRefund;
exports._earnFoodLoyaltyOnComplete = earnFoodLoyaltyOnComplete;
exports._safeReturnUrl = safeReturnUrl;
exports._createFoodCheckoutSession = createFoodCheckoutSession;
exports._findCustomerFoodOrder = findCustomerFoodOrder;
