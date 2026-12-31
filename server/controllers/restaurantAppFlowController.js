'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const { blindIndex } = require('../utils/blindIndex');

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const pool = require('../db');
const { resolveDeliveryFeeCents, resolveDeliveryRadiusMeters } = require('../services/restaurantDeliveryPricing');
// Merchant home v2 (D-2313): POS order creation honors the in_store
// channel pause through the same gate as online ordering.
const { assertChannelAccepting } = require('../services/restaurantMerchantHomeService');
const { AppError } = require('../middleware/errorHandler');
// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { logBusinessAction } = require('../services/businessAuditLog');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { hashIP } = require('../utils/encryption');
const socketService = require('../services/socketService');
const { syncMappedMenuAvailability } = require('../services/restaurantInventoryAvailabilityService');
const { lotTotalsSubquery, usableQuantitySql, reservedQuantitySubquery, availableQuantitySql } = require('../services/restaurantInventoryStockService');
const { maybeUnpublishBusinessIfIncomplete } = require('./businessController');
const { serializeDiscountDefinition } = require('./restaurantPosController');
const {
  reserveInventoryForOrder,
  releaseInventoryForOrder,
  consumeInventoryForOrder,
  restoreInventoryForRefundLines,
  assertRestockFeasible,
  normalizeRestockItems,
} = require('../services/restaurantInventoryOrderService');
const posTerminal = require('../services/restaurantPosTerminalService');
const {
  reconcilePosOrderPayment,
  recordWalletCreditPaymentForOrder,
  recordWalletCreditRefundForOrder,
  executeTenderRefundPortions,
  loadFoodOrderPayable,
  assertPosCollectable,
  assertPosVoidable,
  revalidateGenericPosRefundAmount,
  assertPosWalletTenderCaptureAllowed,
  assertPosCreditTenderCaptureAllowed,
  hasLiveCheckoutSession,
} = require('../services/restaurantPosPaymentLedgerService');
const {
  debitFoodWallet,
} = require('../services/foodWalletService');
const {
  captureWalletHold,
  releaseWalletHold,
} = require('../services/foodWalletOperationsService');
// M14: runner handoff completion obeys the runner transition map and the
// unpaid pay_now gate, shared with restaurantRunnerController.
const {
  assertLegalRunnerCompletion,
  assertFoodOrderPaidForHandoff,
  normalizeProofMethod,
  verifyProofCodeAttempt,
} = require('./restaurantRunnerController');
const { finalizeCreditSpendInTransaction } = require('../services/creditSpendAdapter');
const { uploadFile, getSignedDownloadUrl, deleteFile } = require('../utils/storage');
const { enqueueKitchenPrinterJobs, enqueueCourseChitJobs } = require('../services/restaurantKitchenPrinterService');
const {
  resolveKitchenFireMode,
  fireKitchenTicketForOrder,
} = require('../services/restaurantKitchenFireService');
const {
  resolveStoreTaxPolicyForOrder,
  computeOrderTax,
  orderTotalWithTax,
} = require('../services/restaurantOrderTaxService');
const { nextQueueNumber } = require('../services/restaurantQueueCounter');
const restaurantLocationService = require('../services/restaurantLocationService');
const { getLocationScope } = require('../services/restaurantLocationAccessService');
const runnerContract = require('../services/runnerJobContract');
const runnerDispatch = require('../services/runnerDispatch');
const runnerOptimization = require('../services/runnerOptimization');
const runnerCashLedger = require('../services/runnerCashLedger');
const runnerActor = require('../services/runnerActor');
const runnerBond = require('../services/runnerBond');
const runnerTaskFactory = require('../services/runnerTaskFactory');
const { assertScopedLocation, assertScopedResource } = require('../services/restaurantStoreBoundary');
const { attachScope, requireBrand, assertStaff } = require('../services/restaurantReviewScope');
const storeMenu = require('../services/restaurantStoreMenuService');
const permissionsService = require('../services/permissionsService');
const { getEffectivePermissions } = permissionsService;
const {
  POS_VOID_REASON_CODES,
  POS_COMP_REASON_CODES,
  staffPinDigest,
  validateStaffPinForRestaurant,
  createStaffSession,
  staffSessionTokenFromRequest,
  resolveStaffSession,
  endStaffSession,
  resolveActingStaff,
  consumeManagerApproval,
  linkApproval,
} = require('../services/restaurantStaffIdentityService');
const { createSupportCase } = require('../services/supportCaseService');
const { stripReservedFoodOrderMetadata } = require('../services/foodOrderRefundCounter');
const { scheduleSupportMessageNotifications } = require('../services/supportNotificationService');
const { getClientRequestId } = require('../utils/idempotency');
const { notifyRefundIssued } = require('../services/refundNotification');
const { sendNotification } = require('../services/notificationService');
const { resolveOrderItemModifiers } = require('./foodController');
const { isItemAvailableAt } = require('../utils/menuDayparts');
const { calculateRoute: calculateGeoRoute } = require('../services/geoRouteProviderService');
const giftCardValue = require('../services/restaurantGiftCardService');

// Absolute ceiling for a POS ticket tip, in cents ($500).
const POS_TIP_ABSOLUTE_MAX_CENTS = 50000;

function requireUsableTerminalIntent(intent) {
  const id = typeof intent?.id === 'string' ? intent.id.trim() : '';
  const clientSecret = typeof intent?.client_secret === 'string' ? intent.client_secret.trim() : '';
  if (!id || !clientSecret) {
    throw new AppError('Stripe returned an unusable Terminal payment session', 502, 'terminal_payment_intent_unavailable');
  }
  return { id, clientSecret };
}

const APP_KEYS = new Set(['manager', 'pos', 'kitchen', 'display', 'inventory', 'crew', 'runner', 'restaurant', 'credit_kiosk', 'hub', 'printer']);
const DEFAULT_DISPLAY_DEVICE_ROLE = 'kiosk';
const DEVICE_STATUSES = new Set(['pending', 'paired', 'disabled']);
const DEVICE_SYNC_STATUSES = new Set(['healthy', 'degraded', 'error']);
const ORDER_SOURCES = new Set(['counter', 'kiosk', 'tablet']);
const FULFILLMENT = new Set(['pickup', 'dine_in', 'delivery', 'kiosk']);
const PAYMENT_STATUS = new Set(['unpaid', 'requires_payment', 'paid', 'failed', 'refunded']);
const KITCHEN_ITEM_STATUS = new Set(['queued', 'preparing', 'ready', 'held', 'bumped', 'delayed', 'problem', 'cancelled']);
const KITCHEN_ACTIONS = new Set(['start', 'prepare', 'ready', 'bump', 'recall', 'hold', 'delay', 'problem', 'cancel']);
const KITCHEN_ORDER_ACTIONS = new Set(['acknowledge', 'start', 'ready_for_check', 'reopen', 'delay']);
// Course-level coursing controls: hold parks every actionable item of a course
// (the line stops on it), fire releases the hold so the course can be started.
const KITCHEN_COURSE_ACTIONS = new Set(['hold', 'fire']);
const KITCHEN_COURSE_ACTION_STATUS = {
  hold: { from: new Set(['queued', 'preparing', 'delayed', 'problem']), to: 'held' },
  fire: { from: new Set(['held']), to: 'queued' },
};
const KITCHEN_ACTION_FROM = {
  // A course-held item cannot be fired (start/prepare) until the course is
  // released with the course fire action; the hold must actually hold.
  start: new Set(['queued', 'delayed', 'problem']),
  prepare: new Set(['queued', 'delayed', 'problem']),
  ready: new Set(['preparing', 'delayed', 'problem']),
  bump: new Set(['ready']),
  recall: new Set(['ready', 'bumped']),
  hold: new Set(['queued', 'preparing', 'delayed', 'problem']),
  delay: new Set(['queued', 'preparing', 'held']),
  problem: new Set(['queued', 'preparing', 'held']),
  cancel: new Set(['queued', 'preparing', 'ready', 'held', 'delayed', 'problem']),
};
const CREW_STATUS = new Set(['not_started', 'in_progress', 'needs_approval', 'completed', 'cancelled']);
const CREW_TRANSITIONS = {
  not_started: new Set(['in_progress', 'cancelled']),
  in_progress: new Set(['needs_approval', 'completed', 'cancelled']),
  needs_approval: new Set(['in_progress', 'completed', 'cancelled']),
  completed: new Set(['in_progress']),
  cancelled: new Set(['not_started']),
};
const POS_TICKET_STATES = new Set(['open', 'held', 'voided', 'refunded', 'closed']);
const POS_PAYMENT_TYPES = new Set(['cash', 'card', 'external', 'gift_card', 'wallet_credit', 'oxsteed_credit', 'comp', 'refund']);
const POS_PAYMENT_STATUSES = new Set(['recorded', 'pending', 'captured', 'failed', 'refunded', 'voided']);
const POS_DRAWER_EVENT_TYPES = new Set(['cash_in', 'cash_out', 'cash_drop', 'no_sale', 'drawer_count', 'payout']);
const POS_PAYMENT_TYPE_ALIASES = {
  cash: 'cash',
  card: 'card',
  external: 'external',
  direct: 'external',
  direct_payment: 'external',
  off_platform: 'external',
  pay_at_counter: 'cash',
  pay_at_restaurant: 'cash',
  gift_card: 'gift_card',
  wallet_credit: 'wallet_credit',
  restaurant_credit: 'wallet_credit',
  credit: 'wallet_credit',
  oxsteed_credit: 'oxsteed_credit',
  oxsteedCredit: 'oxsteed_credit',
  comp: 'comp',
  refund: 'refund',
};
// F-15: there are no platform-wide discount codes any more. Staff without
// POS manage rights apply only the restaurant's own discount definitions
// (restaurant_discount_definitions, managed in Settings > Discounts);
// migration 99990 turned the old WELCOME10 / LUNCH15 / VIP20 codes into
// definitions for the restaurants that had used them.
const PRINTER_JOB_TYPES = new Set(['kitchen_ticket', 'receipt', 'expo_label', 'runner_handoff']);
const PRINTER_JOB_STATUSES = new Set(['queued', 'sent', 'printed', 'failed', 'cancelled']);
const RUNNER_SETTLEMENT_STATUSES = new Set(['pending', 'approved', 'paid', 'disputed', 'voided']);
const CREW_PROOF_TYPES = new Set(['photo', 'document', 'signature', 'note', 'other']);
const PAYMENT_MODE_ALIASES = {
  pay_at_counter: 'pay_at_restaurant',
  pay_at_restaurant: 'pay_at_restaurant',
  pay_at_restaurant_counter: 'pay_at_restaurant',
  wallet_credit: 'restaurant_credit',
  restaurant_credit: 'restaurant_credit',
  oxsteed_credit: 'oxsteed_credit',
  oxsteedCredit: 'oxsteed_credit',
  credit: 'oxsteed_credit',
  direct: 'direct_payment',
  direct_payment: 'direct_payment',
  off_platform: 'direct_payment',
};
const LEGACY_PAYMENT_MODE = {
  pay_at_restaurant: 'pay_at_counter',
  restaurant_credit: 'wallet_credit',
  oxsteed_credit: 'oxsteed_credit',
  direct_payment: 'direct_payment',
};

function locationScopeQueryHelpers(locationScope) {
  const assignedStores = locationScope.mode === 'assigned';
  return {
    locationFilter: (alias, parameterIndex) => assignedStores
      ? ` AND ${alias ? `${alias}.` : ''}location_id = ANY($${parameterIndex}::bigint[])`
      : '',
    scopedParams: (base) => assignedStores
      ? [...base, locationScope.location_ids]
      : base,
  };
}

function parsePositiveInt(value, fallback = null) {
  const n = Number.parseInt(String(value), 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseCents(value, field, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a non-negative whole number of cents' });
  }
  return n;
}

// Find a quantity allocation whose server-calculated line totals equal the
// requested child amount. Quantities are integral, so this avoids inventing a
// fractional item while still supporting even splits when an exact allocation
// exists. The state cap prevents a pathological ticket from turning a split
// request into an unbounded memory operation.
function allocateExactSplitQuantities(items, targetCents) {
  const target = Number(targetCents);
  if (!Number.isSafeInteger(target) || target <= 0 || target > 2_000_000) return null;
  let states = new Map([[0, []]]);
  for (const item of items) {
    const quantity = Math.max(1, Number(item.quantity || 1));
    const lineTotal = Math.max(0, Number(item.line_total_cents || 0));
    const next = new Map(states);
    for (const [sum, allocation] of states) {
      for (let units = 1; units <= quantity; units += 1) {
        const lineShare = Math.round(lineTotal * units / quantity);
        const nextSum = sum + lineShare;
        if (nextSum > target || next.has(nextSum)) continue;
        next.set(nextSum, [...allocation, { id: Number(item.id), quantity: units }]);
      }
    }
    if (next.size > 200_000) return null;
    states = next;
  }
  return states.get(target) || null;
}

function normalizeString(value, max = 255) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

// Phase 6 (gap 13): table identity on orders. A table_id must belong to the
// same restaurant and, when the order is pinned to a store, the same store.
// Returns { tableId, table, covers } with tableId null when no table was
// requested; throws 404/409 on mismatch so a ticket can never claim a table
// from another store (or a disabled/over-capacity one).
async function resolvePosTable(client, { restaurantId, locationId, tableId, covers, walkIn = false, orderId = null }) {
  const requestedTableId = parsePositiveInt(tableId);
  let requestedCovers = null;
  if (covers !== undefined && covers !== null && covers !== '') {
    requestedCovers = parsePositiveInt(covers);
    if (!requestedCovers || requestedCovers > 1000) {
      throw new AppError('Validation failed', 400, 'validation_failed', { covers: 'Must be between 1 and 1000' });
    }
  }
  if (!requestedTableId) return { tableId: null, table: null, covers: requestedCovers };
  const { rows: [table] } = await client.query(
    `SELECT * FROM restaurant_tables WHERE id = $1 AND restaurant_id = $2`,
    [requestedTableId, restaurantId]
  );
  if (!table) throw new AppError('Table not found', 404, 'table_not_found');
  if (locationId != null && Number(table.location_id) !== Number(locationId)) {
    throw new AppError('Table belongs to a different store', 409, 'table_location_mismatch');
  }
  if (table.status !== 'active') {
    throw new AppError('Table is disabled', 409, 'table_unavailable');
  }
  if (requestedCovers != null && Number(table.capacity) < requestedCovers) {
    throw new AppError('Table capacity exceeded', 409, 'table_capacity_exceeded');
  }
  // Item 53: a ticket may only claim a table that has a party seated, unless
  // the server attests the party is at the table (walk-in) or the seating
  // already belongs to this order. An open seating linked to another order
  // still blocks, even for a walk-in.
  const { rows: [seating] } = await client.query(
    `SELECT id, order_id FROM restaurant_table_seatings WHERE table_id = $1 AND restaurant_id = $2 AND closed_at IS NULL FOR UPDATE`,
    [requestedTableId, restaurantId]
  );
  if (seating && seating.order_id != null && Number(seating.order_id) !== Number(orderId)) {
    throw new AppError('Table is occupied by another order', 409, 'table_occupied');
  }
  if (asBool(walkIn)) return { tableId: Number(table.id), table, covers: requestedCovers };
  if (seating) return { tableId: Number(table.id), table, covers: requestedCovers };
  throw new AppError('This table has no party seated. Seat the party first or mark the ticket as a walk-in.', 409, 'table_not_seated');
}

function asBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1' || value === 1) return true;
  if (value === 'false' || value === '0' || value === 0) return false;
  return fallback;
}

function safeJson(value, fallback = {}) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback;
}

function normalizeRestaurantPaymentMode(value, fallback = 'pay_at_restaurant') {
  const raw = normalizeString(value, 40);
  if (raw && !PAYMENT_MODE_ALIASES[raw]) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      paymentMode: 'Must be restaurant_credit, oxsteed_credit, pay_at_restaurant, or direct_payment',
    });
  }
  const canonical = raw ? PAYMENT_MODE_ALIASES[raw] : fallback;
  if (!PAYMENT_MODE_ALIASES[canonical]) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      paymentMode: 'Must be restaurant_credit, oxsteed_credit, pay_at_restaurant, or direct_payment',
    });
  }
  return {
    canonical,
    legacy: LEGACY_PAYMENT_MODE[canonical] || canonical,
    collection: canonical === 'restaurant_credit'
      ? 'restaurant_credit'
      : canonical === 'direct_payment'
        ? 'direct_payment'
        : 'pay_at_restaurant',
  };
}

function normalizePosPaymentType(value, fallback = null) {
  const raw = normalizeString(value, 40);
  const canonical = raw ? POS_PAYMENT_TYPE_ALIASES[raw] : fallback;
  return canonical || null;
}

function paymentContractMetadata(contract, overrides = {}) {
  return {
    mode: contract.canonical,
    legacyMode: contract.legacy,
    collection: contract.collection,
    ...overrides,
  };
}

function normalizeDiscountLines(body, subtotalCents, { allowManual = false } = {}) {
  const lines = Array.isArray(body.discountLines || body.discount_lines || body.discounts)
    ? (body.discountLines || body.discount_lines || body.discounts)
    : [];
  const normalized = [];
  let total = parseCents(body.discountCents ?? body.discount_cents, 'discountCents');
  const rootCode = normalizeString(body.discountCode || body.discount_code, 80);
  const rootLabel = normalizeString(body.discountLabel || body.discount_label, 160);
  if (!allowManual && (total > 0 || rootCode || rootLabel || lines.length)) {
    throw new AppError(
      "Choose one of this restaurant's discounts. Other discounts need a manager.",
      403,
      'pos_discount_definition_required'
    );
  }
  if (total > 0 || rootCode || rootLabel) {
    normalized.push({
      code: rootCode,
      label: rootLabel || rootCode || 'Manual discount',
      amountCents: total,
      source: 'order_discount',
    });
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = safeJson(lines[index], null);
    if (!line) continue;
    const code = normalizeString(line.code || line.discountCode || line.discount_code, 80);
    const label = normalizeString(line.label || line.name || line.title, 160) || code || 'Discount';
    const percentBps = line.percentBps ?? line.percent_bps;
    const percentOff = line.percentOff ?? line.percent_off;
    let amount = parseCents(line.amountCents ?? line.amount_cents, `discountLines.${index}.amountCents`);
    if (amount === 0 && percentBps !== undefined && percentBps !== null && percentBps !== '') {
      const bps = parseOptionalInteger(percentBps, `discountLines.${index}.percentBps`, 0, 10000) || 0;
      amount = Math.round(subtotalCents * bps / 10000);
    } else if (amount === 0 && percentOff !== undefined && percentOff !== null && percentOff !== '') {
      const rate = Number(percentOff);
      if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          [`discountLines.${index}.percentOff`]: 'Must be between 0 and 1',
        });
      }
      amount = Math.round(subtotalCents * rate);
    }
    if (amount <= 0) continue;
    total += amount;
    normalized.push({
      code,
      label,
      amountCents: amount,
      source: normalizeString(line.source, 80) || 'pos_discount',
      appliesTo: normalizeString(line.appliesTo || line.applies_to, 80),
      metadata: safeJson(line.metadata),
    });
  }
  if (total > subtotalCents) {
    throw new AppError('Validation failed', 400, 'validation_failed', { discountCents: 'Cannot exceed subtotal' });
  }
  return { discountCents: total, discountLines: normalized };
}

// F-15 + S-07: apply one of the restaurant's own discount definitions
// (migration 953). The amount is computed here from the stored
// definition, never from a client-supplied figure: percent of the order
// subtotal or the fixed amount, clamped to max_discount_cents and to the
// subtotal so a discount can never push a total negative. Approval: when
// the definition requires approval, or the computed discount exceeds
// settings.posApprovalPolicy.discountAboveCents (absent/null = no
// threshold), a non-manager caller must supply a manager approvalPin,
// consumed through the shared S-07 machinery inside the order's write
// transaction; managers (restaurant.manage via the resolver) never need
// the PIN. Without the PIN the request fails 403
// 'discount_approval_required' so the POS can prompt and retry.
async function resolveDefinitionDiscount({ client, restaurant, req, restaurantId, subtotal, definitionId, shiftId, locationId, actingStaff }) {
  const { rows: [definition] } = await client.query(
    `SELECT * FROM restaurant_discount_definitions
      WHERE id = $1 AND restaurant_id = $2`,
    [definitionId, restaurantId]
  );
  if (!definition) {
    throw new AppError('Discount definition not found', 404, 'discount_definition_not_found');
  }
  if (!definition.is_active) {
    throw new AppError('This discount is not active', 400, 'discount_definition_inactive');
  }
  const minSubtotalCents = Number(definition.min_subtotal_cents || 0);
  if (subtotal < minSubtotalCents) {
    throw new AppError('Order subtotal is below this discount minimum', 400, 'discount_min_subtotal_not_met', {
      minSubtotalCents,
      subtotalCents: subtotal,
    });
  }
  let amount = definition.kind === 'percent'
    ? Math.round(subtotal * Number(definition.value) / 100)
    : Number(definition.value);
  if (definition.max_discount_cents !== null && definition.max_discount_cents !== undefined) {
    amount = Math.min(amount, Number(definition.max_discount_cents));
  }
  amount = Math.max(0, Math.min(amount, subtotal));

  const settings = safeJson(restaurant.settings, {});
  const policy = safeJson(settings.posApprovalPolicy, {});
  const rawThreshold = policy.discountAboveCents ?? policy.discount_above_cents;
  const threshold = rawThreshold === null || rawThreshold === undefined
    ? null
    : Math.max(0, Math.floor(Number(rawThreshold) || 0));
  const approvalRequired = definition.requires_approval === true
    || (threshold !== null && amount > threshold);

  let approval = null;
  if (approvalRequired && amount > 0) {
    const isManager = await permissionsService.hasRestaurantPermission(restaurant, req.user.id, ['restaurant.manage']);
    if (!isManager) {
      const approvalPin = normalizeString(
        req.body.approvalPin || req.body.approval_pin || req.body.managerPin || req.body.manager_pin,
        12
      );
      if (!approvalPin) {
        throw new AppError('A manager approval is required for this discount', 403, 'discount_approval_required', {
          definitionId: Number(definition.id),
          discountCents: amount,
        });
      }
      // The definition/threshold decision above is authoritative, so the
      // per-action policy for 'discount' is pinned to always-on for this
      // call only, on a copy: consumeManagerApproval then verifies the
      // PIN and writes the restaurant_pos_approvals row (action
      // 'discount') on this transaction. The caller's access row and its
      // stored settings are not mutated.
      const approvalRestaurant = {
        ...restaurant,
        settings: {
          ...settings,
          posApprovalPolicy: { ...policy, discount: { always: true } },
        },
      };
      approval = await consumeManagerApproval({
        client,
        restaurant: approvalRestaurant,
        req,
        action: 'discount',
        amountCents: amount,
        shiftId,
        locationId,
        actingStaff,
      });
    }
  }
  const discountLines = amount > 0
    ? [{
      code: definition.code,
      label: definition.name,
      amountCents: amount,
      source: 'discount_definition',
      metadata: {
        definitionId: Number(definition.id),
        ...(approval ? { approvalId: Number(approval.id) } : {}),
      },
    }]
    : [];
  return { discountCents: amount, discountLines, approval };
}

async function insertPosReceiptAudit(client, {
  restaurantId,
  order,
  eventType,
  channel = 'Payment update',
  createdBy,
  reason = null,
  metadata = {},
  idempotencyKey = null,
  actingStaffUserId = null,
}) {
  const { rows: [event] } = await client.query(
    `INSERT INTO restaurant_pos_receipt_events
       (restaurant_id, location_id, food_order_id, queue_number, guest_name, total_cents,
        payment_status, channel, event_type, reason, metadata, idempotency_key, created_by,
        acting_staff_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14)
     ON CONFLICT (restaurant_id, idempotency_key)
       WHERE idempotency_key IS NOT NULL
     DO NOTHING
     RETURNING *`,
    [
      restaurantId,
      order.location_id,
      order.id,
      order.queue_number,
      order.guest_name,
      order.total_cents,
      order.payment_status,
      channel,
      eventType,
      reason,
      JSON.stringify(safeJson(metadata)),
      idempotencyKey,
      createdBy,
      actingStaffUserId,
    ]
  );
  return event || null;
}

function normalizeBusinessSnapshot(row, fallbackId = null) {
  const business = safeJson(row?.business, row || {});
  return {
    id: business.id || fallbackId,
    business_name: business.business_name || business.name || null,
    business_type: business.business_type || null,
    is_primary: business.is_primary ?? false,
    is_active: business.is_active ?? true,
    country: business.country || business.address_country || null,
    city: business.city || business.address_city || null,
    state: business.state || business.address_state || null,
  };
}

function normalizeCountry(value) {
  const raw = normalizeString(value, 2);
  return raw ? raw.toUpperCase() : null;
}

function normalizeCurrency(value) {
  const raw = normalizeString(value, 3);
  return raw ? raw.toUpperCase() : null;
}

function normalizePhoneLookup(value) {
  const raw = normalizeString(value, 80);
  if (!raw) return null;
  const normalized = raw.replace(/[^\d+]/g, '');
  return normalized || null;
}

function hashPaymentSessionToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function extractPaymentSessionToken(value) {
  const raw = normalizeString(value, 1000);
  if (!raw) return null;
  if (!raw.includes('token=') && !raw.includes('://')) return raw;
  try {
    const parsed = new URL(raw);
    const token = normalizeString(parsed.searchParams.get('token'), 500);
    if (token) return token;
  } catch (_) {
    // Some scanners return a partial URI/query. Fall through and parse manually.
  }
  const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
  try {
    const params = new URLSearchParams(query);
    return normalizeString(params.get('token'), 500);
  } catch (_) {
    return null;
  }
}

function looksLikeUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function formatPosCustomerWallet(row) {
  if (!row) return null;
  const firstName = normalizeString(row.first_name, 120);
  const lastName = normalizeString(row.last_name, 120);
  const displayName = [firstName, lastName].filter(Boolean).join(' ').trim()
    || normalizeString(row.email, 160)
    || 'OxSteed customer';
  return {
    customer: {
      id: row.id,
      firstName,
      lastName,
      displayName,
      email: normalizeString(row.email, 160),
      phone: normalizeString(row.phone_number || row.phone, 80),
    },
    wallet: row.wallet_account_id ? {
      accountId: String(row.wallet_account_id),
      restaurantId: String(row.wallet_restaurant_id),
      customerId: row.id,
      currencyCode: normalizeCurrency(row.wallet_currency_code) || 'USD',
      balanceCents: Number(row.wallet_balance_cents || 0),
      status: row.wallet_status || 'active',
      updatedAt: row.wallet_updated_at || null,
      ledgerVersion: Number(row.wallet_ledger_version || 0),
    } : null,
  };
}

async function findPosWalletCustomer(client, {
  restaurantId,
  customerId,
  customerEmail,
  customerPhone,
  query,
}) {
  const normalizedId = normalizeString(customerId, 80);
  const normalizedEmail = normalizeString(customerEmail, 160)?.toLowerCase()
    || (String(query || '').includes('@') ? normalizeString(query, 160)?.toLowerCase() : null);
  const normalizedPhone = normalizePhoneLookup(customerPhone)
    || (!String(query || '').includes('@') ? normalizePhoneLookup(query) : null);

  if (!normalizedId && !normalizedEmail && !normalizedPhone) {
    throw new AppError('Customer email, phone, or id is required', 400, 'customer_lookup_required');
  }

  const params = [restaurantId];
  const identityFilters = [];
  if (normalizedId) {
    if (!looksLikeUuid(normalizedId)) {
      throw new AppError('Invalid customer id', 400, 'invalid_customer_id');
    }
    params.push(normalizedId);
    identityFilters.push(`u.id = $${params.length}`);
  }
  if (normalizedEmail) {
    const lookup = contactRead.emailLookup(normalizedEmail, { alias: 'u', legacyLower: true, param: params.length + 1 });
    params.push(...lookup.params);
    identityFilters.push(lookup.where);
  }
  if (normalizedPhone) {
    params.push(normalizedPhone);
    const phoneParam = `$${params.length}`;
    if (contactRead.encrypted) {
      if (!/^\+?\d+$/.test(normalizedPhone)) throw new AppError('Invalid customer phone', 400, 'invalid_customer_phone');
      // Keep the legacy precedence of the last SMS-verified number
      // (phone_number is separate phase debt); only the canonical phone
      // fallback uses the contact blind index. Both identity fields AND.
      const indexParam = `$${params.push(blindIndex('contact-phone', 'phone', normalizedPhone))}`;
      identityFilters.push(`((u.phone_number IS NOT NULL AND regexp_replace(u.phone_number, '[^0-9+]', '', 'g') = ${phoneParam}) OR (u.phone_number IS NULL AND u.phone_blind_index = ${indexParam}))`);
    } else identityFilters.push(`regexp_replace(COALESCE(u.phone_number, u.phone, ''), '[^0-9+]', '', 'g') = ${phoneParam}`);
  }
  if (contactRead.encrypted) identityFilters.push('u.deleted_at IS NULL');

  // When a POS client supplies more than one identity field, every field must
  // describe the same customer. An OR here can select the wrong wallet when a
  // mistyped email is paired with a valid customer ID.
  const { rows } = await client.query(
    `SELECT u.id, u.first_name, u.last_name, ${contactRead.project(['email', 'phone'], 'u')}, u.phone_number,
            a.id AS wallet_account_id,
            a.restaurant_id AS wallet_restaurant_id,
            a.currency_code AS wallet_currency_code,
            a.balance_cents AS wallet_balance_cents,
            a.status AS wallet_status,
            a.updated_at AS wallet_updated_at,
            a.ledger_version AS wallet_ledger_version
       FROM users u
       LEFT JOIN food_customer_wallet_accounts a
         ON a.customer_id = u.id
        AND a.restaurant_id = $1
      WHERE ${identityFilters.join(' AND ')}
      ORDER BY CASE WHEN a.id IS NULL THEN 1 ELSE 0 END, u.created_at DESC
      LIMIT 2`,
    params
  );

  if (!rows[0]) {
    throw new AppError('Customer not found', 404, 'customer_not_found');
  }
  if (rows.length > 1 && !normalizedId && !normalizedEmail) {
    throw new AppError('Multiple customers match that phone number. Use email instead.', 409, 'customer_lookup_ambiguous');
  }
  const row = contactRead.hydrate(rows[0], ['email', 'phone'], normalizedEmail ? { matchedEmail: normalizedEmail } : {});
  if (contactRead.encrypted && normalizedPhone && normalizePhoneLookup(row.phone_number ?? row.phone) !== normalizedPhone) {
    throw new AppError('Customer contact is unavailable', 409, 'customer_contact_unavailable');
  }
  return row;
}

async function findPosWalletPaymentSession(client, {
  restaurantId,
  token,
  orderId,
  amountCents,
  currencyCode,
}) {
  const normalizedToken = normalizeString(token, 500);
  if (!normalizedToken) {
    throw new AppError('Restaurant credit QR token is required', 400, 'payment_session_token_required');
  }
  const { rows } = await client.query(
    `SELECT s.id AS payment_session_id,
            s.wallet_hold_id AS payment_session_wallet_hold_id,
            s.food_order_id AS payment_session_food_order_id,
            s.amount_cents AS payment_session_amount_cents,
            s.currency_code AS payment_session_currency_code,
            s.status AS payment_session_status,
            s.expires_at AS payment_session_expires_at,
            u.id, u.first_name, u.last_name, ${contactRead.project(['email', 'phone'], 'u')}, u.phone_number,
            a.id AS wallet_account_id,
            a.restaurant_id AS wallet_restaurant_id,
            a.currency_code AS wallet_currency_code,
            a.balance_cents AS wallet_balance_cents,
            a.status AS wallet_status,
            a.updated_at AS wallet_updated_at,
            a.ledger_version AS wallet_ledger_version
       FROM food_wallet_payment_sessions s
       JOIN users u ON u.id = s.customer_id
       ${contactRead.encrypted ? 'JOIN' : 'LEFT JOIN'} food_customer_wallet_accounts a
         ON a.id = s.wallet_account_id
        AND a.customer_id = s.customer_id
        AND a.restaurant_id = s.restaurant_id
      WHERE s.token_hash = $1
        AND s.restaurant_id = $2${contactRead.encrypted ? ' AND u.deleted_at IS NULL' : ''}
      FOR UPDATE OF s, a`,
    [hashPaymentSessionToken(normalizedToken), restaurantId]
  );
  const row = contactRead.hydrate(rows[0], ['email', 'phone']);
  if (!row) {
    throw new AppError('Restaurant credit QR code was not found', 404, 'payment_session_not_found');
  }
  if (row.payment_session_status !== 'active') {
    throw new AppError('Restaurant credit QR code is no longer active', 409, 'payment_session_not_active', {
      status: row.payment_session_status,
    });
  }
  if (new Date(row.payment_session_expires_at).getTime() <= Date.now()) {
    if (row.payment_session_wallet_hold_id) {
      await releaseWalletHold(client, {
        holdId: row.payment_session_wallet_hold_id,
        restaurantId,
        customerId: row.id,
        nextStatus: 'expired',
      });
    }
    await client.query(
      `UPDATE food_wallet_payment_sessions
          SET status = 'expired', updated_at = NOW()
        WHERE id = $1 AND status = 'active'`,
      [row.payment_session_id]
    );
    throw new AppError('Restaurant credit QR code has expired', 409, 'payment_session_expired');
  }
  if (row.payment_session_food_order_id && Number(row.payment_session_food_order_id) !== Number(orderId)) {
    throw new AppError('Restaurant credit QR code belongs to a different order', 409, 'payment_session_order_mismatch');
  }
  if (row.payment_session_amount_cents !== null && Number(amountCents || 0) > Number(row.payment_session_amount_cents)) {
    throw new AppError('Payment exceeds the QR-authorized amount', 409, 'payment_session_amount_exceeded', {
      authorizedCents: Number(row.payment_session_amount_cents),
    });
  }
  if (row.payment_session_wallet_hold_id
      && Number(amountCents || 0) !== Number(row.payment_session_amount_cents)) {
    throw new AppError('Payment must match the QR-authorized amount', 409, 'payment_session_amount_mismatch', {
      authorizedCents: Number(row.payment_session_amount_cents),
      requestedCents: Number(amountCents || 0),
    });
  }
  const normalizedCurrency = normalizeCurrency(currencyCode);
  if (normalizedCurrency && normalizeCurrency(row.payment_session_currency_code) !== normalizedCurrency) {
    throw new AppError('Restaurant credit QR currency does not match this ticket', 409, 'payment_session_currency_mismatch', {
      expectedCurrencyCode: normalizedCurrency,
      qrCurrencyCode: normalizeCurrency(row.payment_session_currency_code),
    });
  }
  if (normalizedCurrency && normalizeCurrency(row.wallet_currency_code) !== normalizedCurrency) {
    throw new AppError('Customer wallet currency does not match this ticket', 409, 'wallet_currency_mismatch', {
      expectedCurrencyCode: normalizedCurrency,
      walletCurrencyCode: normalizeCurrency(row.wallet_currency_code),
    });
  }
  return row;
}

async function refundPosWalletCreditPayment(client, {
  restaurant,
  restaurantId,
  order,
  orderId,
  amountCents,
  currencyCode,
  idempotencyKey,
  shiftId,
  createdByUserId,
  reason,
  paymentContract,
  requestMetadata = {},
}) {
  const { rows: walletPayments } = await client.query(
    `SELECT p.*,
            (p.amount_cents - COALESCE(p.refunded_amount_cents, 0))::int AS refundable_cents,
            p.metadata->>'customerId' AS wallet_customer_id,
            p.metadata->>'customerEmail' AS wallet_customer_email,
            p.metadata->>'walletAccountId' AS wallet_account_id,
            p.metadata->>'walletLedgerEntryId' AS wallet_ledger_entry_id,
            p.metadata->>'paymentSessionId' AS payment_session_id
       FROM restaurant_pos_payments p
      WHERE p.restaurant_id = $1
        AND p.food_order_id = $2
        AND p.payment_type = 'wallet_credit'
        AND p.provider = 'food_wallet'
        AND p.status IN ('recorded','captured')
        AND (p.amount_cents - COALESCE(p.refunded_amount_cents, 0)) > 0
      ORDER BY p.created_at ASC, p.id ASC
      FOR UPDATE`,
    [restaurantId, orderId]
  );

  // Fix9 POS phantom: an online wallet row records the gross total
  // while the wallet debit carried only the cash remainder. The
  // wallet can only be credited back up to that cash debit; the
  // bonus share returns as bonus through clawback, never as wallet
  // cash beside it. Counter tender rows are already cash-basis.
  const orderTotalCents = Math.max(0, Number(order?.total_cents || 0));
  const orderBonusMinor = Math.min(orderTotalCents,
    Math.max(0, Number(order?.bonus_paid_minor || 0)));
  const originalCashDueCents = Math.max(0, orderTotalCents - orderBonusMinor);
  for (const payment of walletPayments) {
    const meta = payment.metadata && typeof payment.metadata === 'object'
      ? payment.metadata : {};
    const basis = meta.amountBasis === 'cash'
      || meta.source === 'pos_restaurant_credit' ? 'cash' : 'gross';
    const rowAmountCents = Math.max(0, Number(payment.amount_cents || 0));
    const cashCapCents = basis === 'cash'
      ? rowAmountCents
      : (orderTotalCents > 0
        ? Math.round((rowAmountCents * originalCashDueCents) / orderTotalCents)
        : 0);
    payment.cash_refundable_cents = Math.max(0, Math.min(
      Number(payment.refundable_cents || 0),
      cashCapCents - Math.max(0, Number(payment.refunded_amount_cents || 0))));
  }
  const walletRefundableCents = walletPayments.reduce(
    (sum, payment) => sum + Number(payment.cash_refundable_cents || 0),
    0
  );
  if (walletRefundableCents <= 0) return null;
  if (amountCents > walletRefundableCents) {
    throw new AppError(
      'Refund includes more than the restaurant-credit paid balance',
      409,
      'wallet_refund_exceeds_wallet_payment',
      { walletRefundableCents }
    );
  }

  let remainingCents = amountCents;
  const refundPayments = [];
  const walletRefunds = [];
  const baseIdempotencyKey = normalizeString(idempotencyKey, 160)
    || `pos-wallet-refund:${restaurantId}:${orderId}:${crypto.randomUUID()}`;

  // Fix12 A: provider execution is the shared per-portion executor
  // (also the admin refund path); keys and metadata below are the
  // exact POS shapes. Online wallet rows predate the customerId
  // stamp; the executor falls back to the order customer, while
  // counter rows carry the tendering customer and win.
  const plannedPortions = [];
  for (const original of walletPayments) {
    if (remainingCents <= 0) break;
    const portionCents = Math.min(remainingCents, Number(original.cash_refundable_cents || 0));
    if (portionCents <= 0) continue;
    plannedPortions.push({ original, portionCents });
    remainingCents -= portionCents;
  }
  if (remainingCents > 0) {
    throw new AppError('Restaurant-credit refund could not be fully allocated', 409, 'wallet_refund_allocation_failed', {
      remainingCents,
    });
  }
  const { portions: executedPortions } = await executeTenderRefundPortions(client, {
    kind: 'wallet',
    order,
    restaurantId,
    orderId,
    currencyCode,
    portions: plannedPortions,
    expectedAmountCents: amountCents,
    baseIdempotencyKey,
    actorType: 'restaurant_pos',
    source: 'pos_restaurant_credit_refund',
    description: `POS refund for ${restaurant.display_name || 'restaurant'} order ${order.queue_number || order.id}`,
    createdByUserId,
    reason,
    shiftId,
    paymentContract: paymentContractMetadata(paymentContract),
    requestMetadata: safeJson(requestMetadata),
  });

  for (const { original, portionCents, walletRefund } of executedPortions) {

    const walletRefundPayment = await recordWalletCreditRefundForOrder(client, {
      restaurantId,
      orderId,
      amountCents: portionCents,
      currencyCode,
      walletAccountId: walletRefund.account?.id || normalizeString(original.wallet_account_id, 120),
      walletRefundLedgerEntryId: walletRefund.entry?.id,
      walletOriginalLedgerEntryId: normalizeString(original.wallet_ledger_entry_id, 120),
      walletBalanceAfterCents: walletRefund.entry?.balance_after_cents,
      idempotencyKey: `${baseIdempotencyKey}:${original.id}`,
      createdByUserId,
      metadata: {
        source: 'pos_restaurant_credit_refund',
        originalPaymentId: String(original.id),
        originalWalletLedgerEntryId: normalizeString(original.wallet_ledger_entry_id, 120),
        originalPaymentSessionId: normalizeString(original.payment_session_id, 120),
        shiftId,
        reason: normalizeString(reason, 1000),
        paymentContract: paymentContractMetadata(paymentContract),
      },
    });

    await client.query(
      `UPDATE restaurant_pos_payments
          SET refunded_amount_cents = LEAST(amount_cents, COALESCE(refunded_amount_cents, 0) + $1),
              metadata = COALESCE(metadata, '{}'::jsonb)
                || jsonb_build_object(
                     'lastWalletRefundLedgerEntryId', $2::text,
                     'lastWalletRefundPaymentId', $3::text,
                     'lastWalletRefundedAt', NOW()
                   ),
              updated_at = NOW()
        WHERE id = $4`,
      [
        portionCents,
        walletRefund.entry?.id ? String(walletRefund.entry.id) : null,
        walletRefundPayment.payment?.id ? String(walletRefundPayment.payment.id) : null,
        original.id,
      ]
    );

    refundPayments.push(walletRefundPayment.payment);
    walletRefunds.push({
      accountId: walletRefund.account?.id ? String(walletRefund.account.id) : normalizeString(original.wallet_account_id, 120),
      ledgerEntryId: walletRefund.entry?.id ? String(walletRefund.entry.id) : null,
      originalPaymentId: String(original.id),
      amountCents: portionCents,
      balanceAfterCents: walletRefund.entry?.balance_after_cents === undefined
        ? null
        : Number(walletRefund.entry.balance_after_cents),
      replayed: walletRefund.replayed === true,
    });
  }

  const reconciliation = await reconcilePosOrderPayment(client, orderId);
  if (reconciliation?.order) {
    await insertPosReceiptAudit(client, {
      restaurantId,
      order: reconciliation.order,
      eventType: 'payment_refunded',
      channel: 'Restaurant credit',
      createdBy: createdByUserId,
      reason: normalizeString(reason, 1000) || 'Refunded to restaurant credit',
      metadata: {
        paymentType: 'wallet_credit',
        refundType: 'restaurant_credit',
        amountCents,
        shiftId,
        walletRefunds,
        refundPaymentIds: refundPayments.filter(Boolean).map((payment) => String(payment.id)),
        paymentContract: paymentContractMetadata(paymentContract),
      },
      idempotencyKey: idempotencyKey ? `receipt:${restaurantId}:wallet-refund:${idempotencyKey}` : null,
    });
  }

  return {
    payment: refundPayments[0] || null,
    payments: refundPayments.filter(Boolean),
    ...reconciliation,
    walletRefund: {
      amountCents,
      currencyCode,
      refunds: walletRefunds,
    },
  };
}

function parseFiniteNumber(value, field) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a number' });
  }
  return n;
}

function parseOptionalInteger(value, field, min, max) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: `Must be an integer between ${min} and ${max}`,
    });
  }
  return number;
}

function parseOptionalBoolean(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be true or false' });
  }
  return value;
}

function geoDistanceMeters(lat1, lng1, lat2, lng2) {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const earthRadiusMeters = 6371000;
  const latitudeDelta = toRadians(lat2 - lat1);
  const longitudeDelta = toRadians(lng2 - lng1);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2))
    * Math.sin(longitudeDelta / 2) ** 2;
  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// The fast-fail `!restaurantId` guard is preserved here (not inside the
// shared gate) so invalid ids keep this module's exact 404 behavior.
async function requireRestaurantAccess(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return resolveRestaurantAccess(userId, restaurantId);
}

// Runner actor resolution (Phase 4, D-2435): runner handlers only.
// Membership first, then independent standing; every non-runner
// handler in this module keeps the membership gate above.
async function requireRunnerActor(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return runnerActor.resolveRunnerActor(userId, restaurantId);
}

// S-08: the manage gate resolves through the permission catalog
// ('restaurant.manage': owners and managers by default) via the single
// resolver, so per-membership deny overrides close manager surfaces here
// too. Replaces the role-name-only MANAGE_ROLES check for this gate.
async function assertManage(restaurant, userId) {
  const allowed = await permissionsService.hasRestaurantPermission(restaurant, userId, ['restaurant.manage']);
  if (!allowed) {
    throw new AppError('You do not have permission to manage this restaurant', 403, 'forbidden');
  }
}

async function assertRestaurantPermission(restaurant, userId, allowedPermissions) {
  if (restaurant.effective_role === 'owner') return;
  // Independent actors hold no catalog permissions; they pass only a
  // runner-work gate, never manage/orders. Assignee scoping in each
  // handler decides what they can touch.
  if (runnerActor.isIndependentActor(restaurant)
    && allowedPermissions.includes('runner.update')) return;
  const permissionResult = await getEffectivePermissions({
    businessId: restaurant.business_id,
    userId,
    role: restaurant.effective_role,
    membershipId: restaurant.effective_membership_id || null,
  });
  const permissions = new Set(permissionResult.permissions || []);
  if (permissions.has('*') || allowedPermissions.some((permission) => permissions.has(permission))) return;
  const area = restaurantPermissionArea(allowedPermissions);
  throw new AppError(RESTAURANT_PERMISSION_DENIALS[area], 403, 'forbidden', {
    permission_area: area,
    required_any_of: allowedPermissions.slice(),
  });
}

// N-07: denials name the area the staff member lacks access to instead of
// "update this kitchen" for every POS, runner, menu and settings action.
// The code stays 'forbidden' (clients key on it); permission_area lets the
// client show the localized restaurantPermissionDenied.<area> copy.
const RESTAURANT_PERMISSION_DENIALS = Object.freeze({
  pos: 'You do not have permission to use the register (POS) at this restaurant',
  kitchen: 'You do not have permission to update the kitchen display at this restaurant',
  runner: 'You do not have permission to update deliveries and runners at this restaurant',
  menu: 'You do not have permission to change the menu at this restaurant',
  settings: 'You do not have permission to change settings at this restaurant',
  refunds: 'You do not have permission to issue refunds at this restaurant',
  display: 'You do not have permission to manage displays at this restaurant',
  orders: 'You do not have permission to manage orders at this restaurant',
});

function restaurantPermissionArea(allowedPermissions = []) {
  const list = allowedPermissions.map(String);
  const first = list.find((p) => !['orders.manage', 'restaurant.manage'].includes(p)) || list[0] || '';
  if (list.includes('issue_refunds')) return 'refunds';
  const domain = first.split('.')[0];
  if (domain === 'pos') return 'pos';
  if (domain === 'kitchen') return 'kitchen';
  if (domain === 'runner') return 'runner';
  if (domain === 'menu') return 'menu';
  if (domain === 'settings' || domain === 'restaurant') return 'settings';
  if (domain === 'display') return 'display';
  return 'orders';
}

async function hasRestaurantPermission(restaurant, userId, permission) {
  if (restaurant?.effective_role === 'owner') return true;
  return permissionsService.hasRestaurantPermission(restaurant, userId, [permission]);
}

// F-33: optional bounded integer for the prep-time auto-extend settings.
// Absent/blank -> null (the caller decides the default); out-of-range or
// non-integer -> 400. Bounds mirror the DB CHECK in migration 99919.
function normalizeBoundedIntOrNull(value, field, max) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number.parseInt(String(value), 10);
  if (!Number.isInteger(n) || n < 0 || n > max) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: `Must be an integer between 0 and ${max}` });
  }
  return n;
}

function normalizeLocationPatch(value) {
  const source = safeJson(value, null);
  if (!source) return null;
  const regionValue = source.regionId ?? source.region_id;
  const hasRegion = source.regionId !== undefined || source.region_id !== undefined;
  const regionId = hasRegion && regionValue !== null && regionValue !== '' ? parsePositiveInt(regionValue) : null;
  if (hasRegion && regionValue !== null && regionValue !== '' && !regionId) {
    throw new AppError('Validation failed', 400, 'validation_failed', { regionId: 'A valid region is required' });
  }
  return {
    id: parsePositiveInt(source.id),
    name: normalizeString(source.name, 160),
    addressStreet: normalizeString(source.addressStreet ?? source.address_street, 255),
    addressCity: normalizeString(source.addressCity ?? source.address_city, 120),
    addressState: normalizeString(source.addressState ?? source.address_state, 120),
    addressZip: normalizeString(source.addressZip ?? source.address_zip, 40),
    addressCountry: normalizeCountry(source.addressCountry ?? source.address_country) || 'US',
    latitude: source.latitude === undefined || source.latitude === null || source.latitude === '' ? null : parseFiniteNumber(source.latitude, 'latitude'),
    longitude: source.longitude === undefined || source.longitude === null || source.longitude === '' ? null : parseFiniteNumber(source.longitude, 'longitude'),
    timezone: normalizeString(source.timezone, 80),
    regionId,
    phone: normalizeString(source.phone, 40),
    status: normalizeString(source.status, 24),
    storeCode: normalizeStoreCodeValue(source.storeCode ?? source.store_code),
    operatingHours: safeJson(source.operatingHours ?? source.operating_hours, null),
    isPrimary: source.isPrimary ?? source.is_primary ?? true,
    prepTimeAutoExtendMaxMin: normalizeBoundedIntOrNull(source.prepTimeAutoExtendMaxMin ?? source.prep_time_auto_extend_max_min, 'prepTimeAutoExtendMaxMin', 240),
    prepTimeAutoExtendThresholdOrders: normalizeBoundedIntOrNull(source.prepTimeAutoExtendThresholdOrders ?? source.prep_time_auto_extend_threshold_orders, 'prepTimeAutoExtendThresholdOrders', 1000),
    prepTimeAutoExtendPerOrderMin: normalizeBoundedIntOrNull(source.prepTimeAutoExtendPerOrderMin ?? source.prep_time_auto_extend_per_order_min, 'prepTimeAutoExtendPerOrderMin', 60),
  };
}

// F-02 phase 2 (migration 1527): the franchise store number. Normalized to
// upper case; format is validated in validateManagedLocation.
function normalizeStoreCodeValue(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim().toUpperCase();
}

function appModuleFlags(restaurant, role, permissions = []) {
  // S-08: module visibility is driven by the resolved permission set alone
  // (role defaults + overrides from the catalog). 'restaurant.manage'
  // reproduces the old manager flag for owners/managers without overrides.
  const allowed = (permission) => permissions.includes('*') || permissions.includes(permission);
  return {
    manager: allowed('restaurant.manage'),
    pos: restaurant.accepts_in_store_orders !== false && (allowed('pos.use') || allowed('pos.manage')),
    kitchen: restaurant.kitchen_display_enabled !== false && (allowed('kitchen.view') || allowed('kitchen.update') || allowed('kitchen.manage')),
    display: allowed('display.view') || allowed('display.manage'),
    inventory: allowed('inventory.view') || allowed('inventory.update') || allowed('inventory.manage'),
    crew: allowed('crew.update') || allowed('crew.manage'),
    runner: (Array.isArray(restaurant.fulfillment_modes) ? restaurant.fulfillment_modes.includes('delivery') : true)
      && (allowed('runner.update') || allowed('runner.manage')),
    support: allowed('support.view') || allowed('support.manage'),
  };
}

function broadcastRestaurant(restaurant, event, payload) {
  try {
    // F-12: orders room, identifiers only (see socketService.idOnly).
    socketService.broadcastToBusinessOrders(restaurant.business_id, event, { restaurant_id: restaurant.id, ...(payload || {}) });
    if (payload?.order) {
      socketService.broadcastToRestaurantDisplay(restaurant.id, 'food:display:changed', {
        restaurantId: String(restaurant.id),
        queueNumber: payload.order.queue_number,
        status: payload.order.status,
      });
    }
  } catch (_) {
    // best-effort; database state is authoritative
  }
}

async function createPosDeliveryRunnerTask(client, order, deliveryAddress, createdBy) {
  return runnerTaskFactory.ensureDeliveryTaskForOrder(client, { order, deliveryAddress, createdBy });
}
async function recalcOrderTotals(client, orderId) {
  const { rows: [totals] } = await client.query(
    `SELECT COALESCE(SUM(line_total_cents), 0)::int AS subtotal_cents
       FROM food_order_items
      WHERE order_id = $1`,
    [orderId]
  );
  const subtotal = Number(totals?.subtotal_cents || 0);
  const { rows: [order] } = await client.query(
    `UPDATE food_orders
        SET subtotal_cents = $1,
            tax_cents = ROUND(
              GREATEST(0, $1 - discount_cents)::numeric * tax_rate_bps / 10000
            )::int,
            service_fee_cents = ROUND(
              GREATEST(0, $1 - discount_cents)::numeric * service_fee_bps / 10000
            )::int,
            total_cents = GREATEST(0, $1 - discount_cents)
              + ROUND(GREATEST(0, $1 - discount_cents)::numeric * tax_rate_bps / 10000)::int
              + ROUND(GREATEST(0, $1 - discount_cents)::numeric * service_fee_bps / 10000)::int
              + tip_cents + delivery_fee_cents,
            updated_at = NOW()
      WHERE id = $2
      RETURNING *`,
    [subtotal, orderId]
  );
  return order;
}

async function assertMutablePosOrders(client, restaurantId, orders, locationScope = null) {
  if (locationScope?.mode === 'assigned'
    && orders.some((order) => !locationScope.location_ids.includes(Number(order.location_id)))) {
    throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
  }
  const invalid = orders.find((order) => !['open', 'held'].includes(order.pos_ticket_state || 'open')
    || !['unpaid', 'requires_payment'].includes(order.payment_status)
    || ['cancelled', 'refunded', 'completed'].includes(order.status));
  if (invalid) {
    throw new AppError('Only open or held unpaid tickets can be changed', 409, 'pos_ticket_not_mutable');
  }
  const orderIds = orders.map((order) => Number(order.id));
  const { rows: [payments] } = await client.query(
    `SELECT COUNT(*)::int AS payment_count
       FROM restaurant_pos_payments
      WHERE restaurant_id = $1
        AND food_order_id = ANY($2::bigint[])
        AND status IN ('pending','recorded','captured','refunded')`,
    [restaurantId, orderIds]
  );
  if (Number(payments.payment_count || 0) > 0) {
    throw new AppError('Tickets with payment activity cannot be split or merged', 409, 'pos_ticket_has_payments');
  }
  // Fix7 H5: splitting or merging rewrites totals and moves lines,
  // so it must never run beside a live money leg it cannot retire:
  // net unrestored bonus tender, a live Checkout session, a card
  // intent, or settled non-POS money. Refuse; the operator cancels
  // or refunds through the money paths first.
  for (const order of orders) {
    if (hasLiveCheckoutSession(order) || order.stripe_payment_intent_id) {
      throw new AppError(
        'Tickets with an online payment session cannot be split or merged',
        409, 'pos_ticket_has_online_payment');
    }
  }
  if (orders.some((order) => Number(order.bonus_paid_minor || 0) > 0)) {
    const { rows: allocRows } = await client.query(
      `SELECT reference_id,
              COALESCE(SUM(amount_minor - restored_minor), 0)::bigint AS net_minor,
              COUNT(*)::int AS n
         FROM credit_bonus_spend_allocations
        WHERE reference_type = 'food_order'
          AND reference_id = ANY($1::text[])
        GROUP BY reference_id`,
      [orderIds.map(String)]);
    const netByOrder = new Map(allocRows.map((row) => [String(row.reference_id), row]));
    for (const order of orders) {
      if (Number(order.bonus_paid_minor || 0) <= 0) continue;
      const alloc = netByOrder.get(String(order.id));
      const netBonusMinor = alloc && Number(alloc.n) > 0
        ? Number(alloc.net_minor || 0)
        : Number(order.bonus_paid_minor || 0);
      if (netBonusMinor > 0) {
        throw new AppError(
          'Tickets with bonus tender or settled payment cannot be split or merged',
          409, 'pos_ticket_has_bonus_tender');
      }
    }
  }
}

async function syncKitchenOrderStatus(client, restaurantId, orderId, preferredStatus = null) {
  const { rows: [totals] } = await client.query(
    `SELECT COUNT(*)::int AS total_items,
            COUNT(*) FILTER (WHERE kitchen_status IN ('ready','bumped'))::int AS ready_items,
            COUNT(*) FILTER (WHERE kitchen_status IN ('cancelled'))::int AS cancelled_items
       FROM food_order_items
      WHERE order_id = $1`,
    [orderId]
  );
  const totalItems = Number(totals?.total_items || 0);
  const readyItems = Number(totals?.ready_items || 0);
  const cancelledItems = Number(totals?.cancelled_items || 0);
  let nextStatus = preferredStatus;
  if (totalItems > 0 && cancelledItems >= totalItems) {
    nextStatus = 'cancelled';
  } else if (totalItems > 0 && readyItems + cancelledItems >= totalItems) {
    // Item completion means the ticket is ready for expo/quality check. The
    // customer-facing status remains preparing until staff explicitly marks
    // the complete order ready.
    nextStatus = 'quality_check';
  } else if (!nextStatus) {
    nextStatus = 'preparing';
  }
  const { rows: [order] } = await client.query(
    `UPDATE food_orders
        SET status = CASE
              WHEN status IN ('completed','cancelled','refunded') THEN status
              WHEN $2 = 'cancelled' THEN 'cancelled'
              WHEN $2 = 'ready' THEN 'ready'
              WHEN $2 = 'quality_check' THEN 'preparing'
              WHEN status IN ('received','accepted') THEN $2
              ELSE status
            END,
            kitchen_stage = CASE
              WHEN $2 = 'cancelled' THEN 'cancelled'
              WHEN $2 = 'ready' THEN 'ready'
              WHEN $2 = 'quality_check' THEN 'quality_check'
              WHEN $2 = 'preparing' THEN 'preparing'
              ELSE kitchen_stage
            END,
            accepted_at = CASE WHEN $2 IN ('preparing','ready') THEN COALESCE(accepted_at, NOW()) ELSE accepted_at END,
            preparation_started_at = CASE
              WHEN $2 IN ('preparing','quality_check','ready') THEN COALESCE(preparation_started_at, NOW())
              ELSE preparation_started_at
            END,
            quality_check_at = CASE WHEN $2 = 'quality_check' THEN COALESCE(quality_check_at, NOW()) ELSE quality_check_at END,
            ready_at = CASE WHEN $2 = 'ready' THEN COALESCE(ready_at, NOW()) ELSE ready_at END,
            updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
    [orderId, nextStatus]
  );
  if (order?.status === 'cancelled') {
    await releaseInventoryForOrder(client, { restaurantId, orderId, locationId: order.location_id });
  }
  return order;
}

async function loadRestaurantSnapshot(restaurantId) {
  const { rows: [restaurant] } = await pool.query(
    `SELECT id, business_id, display_name, status, fulfillment_modes,
            accepts_online_orders, accepts_in_store_orders, kitchen_display_enabled,
            prep_time_min, delivery_radius_meters, tax_rate_bps, service_fee_bps,
            online_order_pause_reason, settings, timezone, currency_code
       FROM food_restaurants
      WHERE id = $1`,
    [restaurantId]
  );
  return restaurant;
}

async function buildBootstrapPayload(user, restaurantId, query = {}) {
    const restaurant = await requireRestaurantAccess(user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant,user.id);
    const assigned = locationScope.mode==='assigned';
    const appKey = normalizeString(query.app || query.appKey, 32);
    if (appKey && !APP_KEYS.has(appKey)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { app: 'Unsupported app key' });
    }
    const requestedDeviceId = parsePositiveInt(query.deviceId || query.device_id);

    const [{ rows: membershipRows }, { rows: devices }, { rows: locations }, { rows: businessRows }, { rows: discountDefinitionRows }, snapshot] = await Promise.all([
      pool.query(
        `SELECT id, role, status
           FROM business_members
          WHERE business_id = $1 AND member_id = $2
          LIMIT 1`,
        [restaurant.business_id, user.id]
      ),
      pool.query(
        `SELECT d.id, d.app_key, d.device_name, d.mode, d.location_id, d.status, d.config, d.last_seen_at, d.updated_at,
                row_to_json(l.*) AS location
           FROM restaurant_app_devices d
           LEFT JOIN restaurant_locations l
             ON l.id = d.location_id AND l.restaurant_id = d.restaurant_id
          WHERE d.restaurant_id = $1 AND d.status <> 'disabled'${assigned ? ' AND d.location_id=ANY($2::bigint[])' : ''}
          ORDER BY d.updated_at DESC
          LIMIT 500`,
        [restaurantId,...(assigned?[locationScope.location_ids]:[])]
      ),
      pool.query(
        `SELECT id, name, address_street, address_city, address_state, address_zip,
                address_country, latitude, longitude, timezone, phone, is_primary,
                status, operating_hours, updated_at
           FROM restaurant_locations
          WHERE restaurant_id = $1${assigned ? ' AND id=ANY($2::bigint[])' : ''}
          ORDER BY is_primary DESC, name ASC`,
        [restaurantId,...(assigned?[locationScope.location_ids]:[])]
      ),
      pool.query(
        `SELECT to_jsonb(b) AS business
           FROM businesses b
          WHERE id = $1
          LIMIT 1`,
        [restaurant.business_id]
      ),
      // F-15: active discount definitions ride the bootstrap payload so
      // the POS picker needs no extra round trip.
      pool.query(
        `SELECT * FROM restaurant_discount_definitions
          WHERE restaurant_id = $1 AND is_active = TRUE
          ORDER BY code ASC`,
        [restaurantId]
      ),
      loadRestaurantSnapshot(restaurantId),
    ]);
    const businessMember = membershipRows[0] || null;
    const role = restaurant.effective_role;
    const teamPermissionResult = await getEffectivePermissions({
      businessId: restaurant.business_id,
      userId: user.id,
      role,
      membershipId: businessMember?.id || null,
    });
    const permissions = Array.from(new Set([
      ...(role === 'owner' ? ['*'] : []),
      ...teamPermissionResult.permissions,
    ]));
    const enabledModules = appModuleFlags(snapshot, role, permissions);
    const activeDevice = requestedDeviceId
      ? devices.find((device) => Number(device.id) === requestedDeviceId) || null
      : appKey
        ? devices.find((device) => device.app_key === appKey && device.status === 'paired') || devices.find((device) => device.app_key === appKey) || null
        : null;
    const primaryLocation = locations.find((location) => location.is_primary) || locations[0] || null;
    if (requestedDeviceId && !activeDevice) {
      throw new AppError('Device is not assigned to this restaurant workspace', 404, 'device_not_found');
    }

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        firstName: user.first_name || null,
        lastName: user.last_name || null,
        phone: user.phone || null,
        preferredLanguage: user.preferred_language || null,
      },
      restaurant: snapshot,
      business: businessRows[0] ? normalizeBusinessSnapshot(businessRows[0], restaurant.business_id) : {
        id: restaurant.business_id,
        business_name: null,
      },
      locations,
      location: activeDevice?.location || primaryLocation,
      membership: {
        role,
        businessMember,
        permissions,
        permissionSource: teamPermissionResult.raw,
        isOwner: role === 'owner',
        canManage: permissions.includes('*') || permissions.includes('restaurant.manage'),
      },
      app: {
        key: appKey || null,
        requestedDeviceId: requestedDeviceId || null,
        enabledModules,
        settings: {
          fulfillmentModes: snapshot.fulfillment_modes,
          acceptsOnlineOrders: snapshot.accepts_online_orders,
          acceptsInStoreOrders: snapshot.accepts_in_store_orders,
          kitchenDisplayEnabled: snapshot.kitchen_display_enabled,
          prepTimeMin: snapshot.prep_time_min,
          deliveryRadiusMeters: snapshot.delivery_radius_meters,
          taxRateBps: snapshot.tax_rate_bps,
          serviceFeeBps: snapshot.service_fee_bps,
          onlineOrderPauseReason: snapshot.online_order_pause_reason,
          timezone: snapshot.timezone,
          currencyCode: snapshot.currency_code,
        },
      },
      device: activeDevice,
      devices,
      discountDefinitions: discountDefinitionRows.map(serializeDiscountDefinition),
    };
}

exports.getBootstrap = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    res.json(await buildBootstrapPayload(req.user, restaurantId, req.query));
  } catch (err) {
    next(err);
  }
};

exports.discoverBootstrap = async (req, res, next) => {
  try {
    const appKey = normalizeString(req.query.app || req.query.appKey, 32);
    if (appKey && !APP_KEYS.has(appKey)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { app: 'Unsupported app key' });
    }
    const requestedRestaurantId = parsePositiveInt(req.query.restaurantId || req.query.restaurant_id);
    const requestedDeviceId = parsePositiveInt(req.query.deviceId || req.query.device_id);
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (fr.id)
              fr.id, fr.business_id, fr.display_name, fr.status, fr.fulfillment_modes,
              fr.accepts_online_orders, fr.accepts_in_store_orders, fr.kitchen_display_enabled,
              fr.prep_time_min, fr.delivery_radius_meters, fr.tax_rate_bps, fr.service_fee_bps,
              fr.online_order_pause_reason, fr.settings, fr.timezone, fr.currency_code,
              b.business_name, FALSE AS business_is_primary,
              CASE
                WHEN b.user_id = $1 OR fr.owner_user_id = $1 THEN 'owner'
                ELSE bm.role
              END AS effective_role,
              bm.id AS membership_id
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
         LEFT JOIN business_members bm
           ON bm.business_id = fr.business_id
          AND bm.member_id = $1
          AND bm.status = 'active'
        WHERE b.user_id = $1 OR fr.owner_user_id = $1 OR bm.member_id = $1
        ORDER BY fr.id,
                 CASE WHEN b.user_id = $1 OR fr.owner_user_id = $1 THEN 0 ELSE 1 END,
                 b.is_primary DESC,
                 fr.display_name ASC`,
      [req.user.id]
    );
    if (!rows.length) {
      throw new AppError('No restaurant workspace is assigned to this account', 404, 'restaurant_workspace_not_found');
    }
    let deviceRestaurantId = null;
    if (requestedDeviceId) {
      const { rows: [device] } = await pool.query(
        `SELECT restaurant_id
           FROM restaurant_app_devices
          WHERE id = $1 AND status = 'paired'
            AND ($2::text IS NULL OR app_key = $2)`,
        [requestedDeviceId, appKey]
      );
      if (device && rows.some((row) => Number(row.id) === Number(device.restaurant_id))) {
        deviceRestaurantId = Number(device.restaurant_id);
      }
      if (!deviceRestaurantId) {
        throw new AppError('Paired device is not assigned to an accessible restaurant workspace', 404, 'device_not_found');
      }
    }
    const requested = requestedRestaurantId
      ? rows.find((row) => Number(row.id) === requestedRestaurantId)
      : null;
    if (requestedRestaurantId && !requested) {
      throw new AppError('Restaurant workspace not found', 404, 'restaurant_workspace_not_found');
    }
    const selected = requested
      || rows.find((row) => Number(row.id) === deviceRestaurantId)
      || rows.find((row) => row.effective_role === 'owner' && row.business_is_primary)
      || rows.find((row) => row.effective_role === 'owner')
      || rows[0];
    const selectionReason = requested
      ? 'requested_restaurant'
      : deviceRestaurantId
        ? 'paired_device'
        : selected.effective_role === 'owner'
          ? 'owned_restaurant'
          : 'first_accessible_restaurant';
    const payload = await buildBootstrapPayload(req.user, Number(selected.id), req.query);
    const restaurants = await Promise.all(rows.map(async (row) => {
      const teamPermissionResult = await getEffectivePermissions({
        businessId: row.business_id,
        userId: req.user.id,
        role: row.effective_role,
        membershipId: row.membership_id || null,
      });
      const permissions = Array.from(new Set([
        ...(row.effective_role === 'owner' ? ['*'] : []),
        ...teamPermissionResult.permissions,
      ]));
      return {
        id: row.id,
        businessId: row.business_id,
        businessName: row.business_name,
        displayName: row.display_name,
        status: row.status,
        role: row.effective_role,
        permissions,
        permissionSource: teamPermissionResult.raw,
        enabledModules: appModuleFlags(row, row.effective_role, permissions),
      };
    }));
    res.json({
      ...payload,
      restaurants,
      selection: {
        restaurantId: Number(selected.id),
        reason: selectionReason,
        requestedRestaurantId: requestedRestaurantId || null,
        requestedDeviceId: requestedDeviceId || null,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.getManagerDashboard = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { locationFilter, scopedParams } = locationScopeQueryHelpers(locationScope);
    const days = Math.min(parsePositiveInt(req.query.days, 7), 90);
    const timezone = normalizeString(restaurant.timezone, 80) || 'UTC';
    const rangeParams = scopedParams([restaurantId, days, timezone]);

    const [
      { rows: [today] },
      { rows: activeOrders },
      { rows: topItems },
      { rows: [inventory] },
      { rows: [support] },
      { rows: [staff] },
      { rows: [orderMetrics] },
      { rows: orderBreakdown },
      { rows: [kitchen] },
      { rows: [runner] },
      { rows: [devices] },
    ] = await Promise.all([
      pool.query(
        `WITH order_financials AS (
           SELECT fo.*,
                  CASE
                    WHEN COALESCE(pos.payment_count, 0) > 0
                      THEN GREATEST(0, pos.collected_cents - pos.refunded_cents)
                    WHEN fo.payment_status = 'paid' THEN fo.total_cents
                    ELSE 0
                  END::int AS net_collected_cents,
                  CASE
                    WHEN COALESCE(pos.payment_count, 0) > 0 THEN pos.refunded_cents
                    WHEN fo.payment_status = 'refunded' THEN fo.total_cents
                    ELSE 0
                  END::int AS refunded_cents
             FROM food_orders fo
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      )::int AS payment_count,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      ), 0)::int AS collected_cents,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                      ), 0)::int AS refunded_cents
                 FROM restaurant_pos_payments p
                WHERE p.food_order_id = fo.id
             ) pos ON TRUE
            WHERE fo.restaurant_id = $1
              ${locationFilter('fo', 3)}
              AND (fo.created_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
         )
         SELECT COUNT(*) FILTER (WHERE status NOT IN ('cancelled','refunded'))::int AS order_count,
                COUNT(*) FILTER (WHERE net_collected_cents > 0)::int AS paid_order_count,
                COALESCE(SUM(total_cents) FILTER (WHERE status NOT IN ('cancelled','refunded')),0)::int AS gross_order_value_cents,
                COALESCE(SUM(net_collected_cents),0)::int AS sales_cents,
                COALESCE(SUM(refunded_cents),0)::int AS refunded_cents,
                COALESCE(SUM(tip_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS tips_cents,
                COALESCE(AVG(net_collected_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS average_ticket_cents
           FROM order_financials`,
        scopedParams([restaurantId, timezone])
      ),
      pool.query(
        `SELECT id, queue_number, guest_name, fulfillment_type, status, payment_status,
                order_source, total_cents, promised_at, created_at,
                (promised_at IS NOT NULL AND promised_at < NOW() AND status NOT IN ('ready','completed','cancelled','refunded')) AS is_delayed
           FROM food_orders
          WHERE restaurant_id = $1
            ${locationFilter('', 2)}
            AND status IN ('received','accepted','preparing','ready')
          ORDER BY created_at ASC
          LIMIT 25`,
        [restaurantId]
      ),
      pool.query(
        `WITH order_financials AS (
           SELECT fo.id, fo.total_cents,
                  CASE
                    WHEN COALESCE(pos.payment_count, 0) > 0
                      THEN GREATEST(0, pos.collected_cents - pos.refunded_cents)
                    WHEN fo.payment_status = 'paid' THEN fo.total_cents
                    ELSE 0
                  END::int AS net_collected_cents
             FROM food_orders fo
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      )::int AS payment_count,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      ), 0)::int AS collected_cents,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                      ), 0)::int AS refunded_cents
                 FROM restaurant_pos_payments p
                WHERE p.food_order_id = fo.id
             ) pos ON TRUE
            WHERE fo.restaurant_id = $1
              ${locationFilter('fo', 4)}
              AND fo.created_at >= (
                ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
              )
         )
         SELECT foi.item_name, SUM(foi.quantity)::int AS quantity,
                COALESCE(SUM(ROUND(
                  foi.line_total_cents::numeric * ofn.net_collected_cents
                  / NULLIF(ofn.total_cents, 0)
                )), 0)::int AS revenue_cents
           FROM food_order_items foi
           JOIN order_financials ofn ON ofn.id = foi.order_id
          WHERE ofn.net_collected_cents > 0
          GROUP BY foi.item_name
          ORDER BY quantity DESC, revenue_cents DESC
          LIMIT 10`,
        rangeParams
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total_items,
                COUNT(*) FILTER (WHERE (i.reorder_point > 0 AND ${availableQuantitySql('i', 'lots', 'reserved')} <= i.reorder_point) OR ${availableQuantitySql('i', 'lots', 'reserved')} <= 0)::int AS low_stock_items
           FROM restaurant_inventory_items i
           LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
           LEFT JOIN ${reservedQuantitySubquery('$1')} reserved ON reserved.inventory_item_id = i.id
          WHERE i.restaurant_id = $1 AND i.is_active = TRUE AND i.deleted_at IS NULL
            ${locationFilter('i', 2)}`,
        scopedParams([restaurantId])
      ),
      pool.query(
        `SELECT COUNT(*)::int AS open_cases,
                COUNT(*) FILTER (WHERE is_escalated = TRUE)::int AS escalated_cases
           FROM restaurant_support_cases
          WHERE restaurant_id = $1
            AND status NOT IN ('resolved','closed','canceled')`,
        [restaurantId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS active_members
           FROM business_members
          WHERE business_id = $1 AND status = 'active'`,
        [restaurant.business_id]
      ),
      pool.query(
        `WITH order_financials AS (
           SELECT fo.*,
                  CASE
                    WHEN COALESCE(pos.payment_count, 0) > 0
                      THEN GREATEST(0, pos.collected_cents - pos.refunded_cents)
                    WHEN fo.payment_status = 'paid' THEN fo.total_cents
                    ELSE 0
                  END::int AS net_collected_cents,
                  CASE
                    WHEN COALESCE(pos.payment_count, 0) > 0 THEN pos.refunded_cents
                    WHEN fo.payment_status = 'refunded' THEN fo.total_cents
                    ELSE 0
                  END::int AS refunded_cents
             FROM food_orders fo
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      )::int AS payment_count,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      ), 0)::int AS collected_cents,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                      ), 0)::int AS refunded_cents
                 FROM restaurant_pos_payments p
                WHERE p.food_order_id = fo.id
             ) pos ON TRUE
            WHERE fo.restaurant_id = $1
              ${locationFilter('fo', 4)}
              AND fo.created_at >= (
                ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
              )
         )
         SELECT COUNT(*)::int AS order_count,
                COUNT(*) FILTER (WHERE status NOT IN ('cancelled','refunded'))::int AS accepted_order_count,
                COUNT(*) FILTER (WHERE net_collected_cents > 0)::int AS paid_order_count,
                COUNT(*) FILTER (WHERE net_collected_cents = 0 AND status NOT IN ('cancelled','refunded'))::int AS unpaid_order_count,
                COALESCE(SUM(total_cents) FILTER (WHERE status NOT IN ('cancelled','refunded')),0)::int AS gross_order_value_cents,
                COALESCE(SUM(net_collected_cents),0)::int AS sales_cents,
                COALESCE(SUM(refunded_cents),0)::int AS refunded_cents,
                COALESCE(SUM(tax_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS tax_cents,
                COALESCE(SUM(service_fee_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS service_fee_cents,
                COALESCE(SUM(delivery_fee_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS delivery_fee_cents,
                COALESCE(SUM(tip_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS tips_cents,
                COALESCE(SUM(discount_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS discounts_cents,
                COALESCE(AVG(net_collected_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS average_ticket_cents,
                COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_orders,
                COUNT(*) FILTER (WHERE status = 'refunded' OR payment_status = 'refunded')::int AS refunded_orders,
                COUNT(*) FILTER (WHERE fulfillment_type = 'delivery')::int AS delivery_orders,
                COUNT(*) FILTER (WHERE fulfillment_type = 'pickup')::int AS pickup_orders,
                COUNT(*) FILTER (WHERE fulfillment_type = 'dine_in')::int AS dine_in_orders,
                COUNT(*) FILTER (WHERE order_source IN ('counter','kiosk','tablet'))::int AS in_store_orders,
                COUNT(*) FILTER (WHERE order_source NOT IN ('counter','kiosk','tablet'))::int AS online_orders
           FROM order_financials`,
        rangeParams
      ),
      pool.query(
        `WITH order_financials AS (
           SELECT fo.*,
                  CASE
                    WHEN COALESCE(pos.payment_count, 0) > 0
                      THEN GREATEST(0, pos.collected_cents - pos.refunded_cents)
                    WHEN fo.payment_status = 'paid' THEN fo.total_cents
                    ELSE 0
                  END::int AS net_collected_cents
             FROM food_orders fo
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      )::int AS payment_count,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      ), 0)::int AS collected_cents,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                      ), 0)::int AS refunded_cents
                 FROM restaurant_pos_payments p
                WHERE p.food_order_id = fo.id
             ) pos ON TRUE
            WHERE fo.restaurant_id = $1
              ${locationFilter('fo', 4)}
              AND fo.created_at >= (
                ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
              )
         )
         SELECT COALESCE(status, 'unknown') AS status,
                COALESCE(payment_status, 'unknown') AS payment_status,
                COALESCE(order_source, 'unknown') AS order_source,
                COALESCE(fulfillment_type, 'unknown') AS fulfillment_type,
                COUNT(*)::int AS order_count,
                COALESCE(SUM(net_collected_cents),0)::int AS sales_cents
           FROM order_financials
          GROUP BY status, payment_status, order_source, fulfillment_type
          ORDER BY order_count DESC, sales_cents DESC`,
        rangeParams
      ),
      pool.query(
        `SELECT COUNT(*)::int AS item_count,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'queued')::int AS queued_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'preparing')::int AS preparing_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'ready')::int AS ready_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'bumped')::int AS bumped_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'delayed')::int AS delayed_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'problem')::int AS problem_items,
                COALESCE(AVG(EXTRACT(EPOCH FROM (
                  COALESCE(foi.bumped_at, foi.updated_at, NOW())
                  - COALESCE(foi.kitchen_started_at, fo.accepted_at, fo.created_at)
                ))),0)::int AS average_prep_seconds
           FROM food_order_items foi
           JOIN food_orders fo ON fo.id = foi.order_id
          WHERE fo.restaurant_id = $1
            ${locationFilter('fo', 4)}
            AND fo.created_at >= (
              ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
            )`,
        rangeParams
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status IN ('Queued','Assigned','Ready','Picked up','En route','Issue'))::int AS active_tasks,
                COUNT(*) FILTER (
                  WHERE status = 'Completed'
                    AND (completed_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
                )::int AS completed_today,
                COUNT(*) FILTER (WHERE status = 'Issue')::int AS issue_tasks,
                COALESCE(AVG(EXTRACT(EPOCH FROM (completed_at - picked_up_at))),0)::int AS average_delivery_seconds
           FROM restaurant_runner_tasks
          WHERE restaurant_id = $1
            ${locationFilter('', 2)}`,
        scopedParams([restaurantId, timezone])
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'paired')::int AS paired_devices,
                COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_devices,
                COUNT(*) FILTER (
                  WHERE status = 'paired'
                    AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '5 minutes')
                )::int AS stale_devices,
                MAX(last_seen_at) AS last_seen_at
           FROM restaurant_app_devices
          WHERE restaurant_id = $1
            ${locationFilter('', 2)}`,
        scopedParams([restaurantId])
      ),
    ]);

    const activeDelayedOrders = activeOrders.filter((order) => order.is_delayed).length;
    const inventorySummary = inventory || { total_items: 0, low_stock_items: 0 };
    const supportSummary = support || { open_cases: 0, escalated_cases: 0 };
    const runnerSummary = runner || { active_tasks: 0, completed_today: 0, issue_tasks: 0, average_delivery_seconds: 0 };
    const kitchenSummary = kitchen || {
      item_count: 0,
      queued_items: 0,
      preparing_items: 0,
      ready_items: 0,
      bumped_items: 0,
      delayed_items: 0,
      problem_items: 0,
      average_prep_seconds: 0,
    };
    const deviceSummary = devices || { paired_devices: 0, pending_devices: 0, stale_devices: 0, last_seen_at: null };

    res.json({
      restaurant: await loadRestaurantSnapshot(restaurantId),
      range: {
        days,
        label: `${days} day${days === 1 ? '' : 's'}`,
        timezone,
      },
      today,
      activeOrders,
      topItems,
      inventory: inventorySummary,
      support: supportSummary,
      staff,
      reporting: {
        orders: orderMetrics || {
          order_count: 0,
          sales_cents: 0,
          tips_cents: 0,
          average_ticket_cents: 0,
          cancelled_orders: 0,
          refunded_orders: 0,
          delivery_orders: 0,
          pickup_orders: 0,
          dine_in_orders: 0,
          in_store_orders: 0,
          online_orders: 0,
        },
        orderBreakdown,
        kitchen: kitchenSummary,
        runner: runnerSummary,
        devices: deviceSummary,
      },
      alerts: {
        delayedOrders: activeDelayedOrders,
        lowStockItems: inventorySummary.low_stock_items,
        openCases: supportSummary.open_cases,
        escalatedCases: supportSummary.escalated_cases,
        kitchenDelayedItems: kitchenSummary.delayed_items,
        kitchenProblemItems: kitchenSummary.problem_items,
        runnerIssueTasks: runnerSummary.issue_tasks,
        staleDevices: deviceSummary.stale_devices,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.getManagerReports = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { locationFilter, scopedParams } = locationScopeQueryHelpers(locationScope);
    const days = Math.min(parsePositiveInt(req.query.days, 30), 180);
    const timezone = normalizeString(restaurant.timezone, 80) || 'UTC';
    const params = scopedParams([restaurantId, days, timezone]);

    const [
      { rows: salesByDay },
      { rows: orderBreakdown },
      { rows: kitchenByStation },
      { rows: runnerByStatus },
      { rows: inventoryHooks },
      { rows: posSync },
    ] = await Promise.all([
      pool.query(
        `WITH order_financials AS (
           SELECT fo.*,
                  CASE
                    WHEN COALESCE(pos.payment_count, 0) > 0
                      THEN GREATEST(0, pos.collected_cents - pos.refunded_cents)
                    WHEN fo.payment_status = 'paid' THEN fo.total_cents
                    ELSE 0
                  END::int AS net_collected_cents
             FROM food_orders fo
             LEFT JOIN LATERAL (
               SELECT COUNT(*) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      )::int AS payment_count,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      ), 0)::int AS collected_cents,
                      COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                      ), 0)::int AS refunded_cents
                 FROM restaurant_pos_payments p
                WHERE p.food_order_id = fo.id
             ) pos ON TRUE
            WHERE fo.restaurant_id = $1
              ${locationFilter('fo', 4)}
              AND fo.created_at >= (
                ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
              )
         )
         SELECT (created_at AT TIME ZONE $3)::date AS day,
                COUNT(*)::int AS order_count,
                COUNT(*) FILTER (WHERE net_collected_cents > 0)::int AS paid_order_count,
                COALESCE(SUM(net_collected_cents),0)::int AS sales_cents,
                COALESCE(SUM(tip_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS tips_cents,
                COALESCE(AVG(net_collected_cents) FILTER (WHERE net_collected_cents > 0),0)::int AS average_ticket_cents
           FROM order_financials
          GROUP BY day
          ORDER BY day ASC`,
        params
      ),
      pool.query(
        `SELECT COALESCE(status, 'unknown') AS status,
                COALESCE(payment_status, 'unknown') AS payment_status,
                COALESCE(fulfillment_type, 'unknown') AS fulfillment_type,
                COALESCE(order_source, 'unknown') AS order_source,
                COUNT(*)::int AS order_count,
                COALESCE(SUM(total_cents),0)::int AS gross_cents
           FROM food_orders
          WHERE restaurant_id = $1
            ${locationFilter('', 4)}
            AND created_at >= (
              ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
            )
          GROUP BY status, payment_status, fulfillment_type, order_source
          ORDER BY order_count DESC`,
        params
      ),
      pool.query(
        `SELECT COALESCE(foi.station_label, 'Unassigned') AS station_label,
                COUNT(*)::int AS item_count,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'queued')::int AS queued_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'preparing')::int AS preparing_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'ready')::int AS ready_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status = 'bumped')::int AS bumped_items,
                COUNT(*) FILTER (WHERE foi.kitchen_status IN ('delayed','problem'))::int AS exception_items,
                COALESCE(AVG(EXTRACT(EPOCH FROM (
                  COALESCE(foi.bumped_at, foi.updated_at, NOW())
                  - COALESCE(foi.kitchen_started_at, fo.accepted_at, fo.created_at)
                ))),0)::int AS average_prep_seconds
           FROM food_order_items foi
           JOIN food_orders fo ON fo.id = foi.order_id
          WHERE fo.restaurant_id = $1
            ${locationFilter('fo', 4)}
            AND fo.created_at >= (
              ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
            )
          GROUP BY COALESCE(foi.station_label, 'Unassigned')
          ORDER BY item_count DESC`,
        params
      ),
      pool.query(
        `SELECT status,
                COUNT(*)::int AS task_count,
                COUNT(*) FILTER (WHERE handoff_at IS NOT NULL)::int AS handoffs,
                COALESCE(AVG(EXTRACT(EPOCH FROM (completed_at - picked_up_at))) FILTER (
                  WHERE completed_at IS NOT NULL AND picked_up_at IS NOT NULL
                ),0)::int AS average_delivery_seconds
           FROM restaurant_runner_tasks
          WHERE restaurant_id = $1
            ${locationFilter('', 4)}
            AND created_at >= (
              ((NOW() AT TIME ZONE $3)::date - ($2::int - 1))::timestamp AT TIME ZONE $3
            )
          GROUP BY status
          ORDER BY task_count DESC`,
        params
      ),
      pool.query(
        `SELECT COUNT(*)::int AS mapped_items,
                COUNT(*) FILTER (WHERE m.auto_manage = TRUE)::int AS auto_managed_items,
                COUNT(*) FILTER (
                  WHERE ${availableQuantitySql('i', 'lots', 'reserved')} <= 0 OR (i.reorder_point > 0 AND ${availableQuantitySql('i', 'lots', 'reserved')} <= i.reorder_point)
                )::int AS blocked_or_low_items
           FROM restaurant_inventory_item_mappings m
           JOIN restaurant_inventory_items i ON i.id = m.inventory_item_id AND i.restaurant_id = m.restaurant_id
             AND i.is_active = TRUE AND i.deleted_at IS NULL
           LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
           LEFT JOIN ${reservedQuantitySubquery('$1')} reserved ON reserved.inventory_item_id = i.id
          WHERE m.restaurant_id = $1
            ${locationFilter('i', 2)}`,
        scopedParams([restaurantId])
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_operations,
                COUNT(*) FILTER (WHERE status IN ('received','acked'))::int AS pending_operations,
                COUNT(*) FILTER (WHERE status = 'applied')::int AS applied_operations,
                MAX(acknowledged_at) AS last_acknowledged_at
           FROM restaurant_pos_pending_operations
          WHERE restaurant_id = $1
            ${locationFilter('', 2)}`,
        scopedParams([restaurantId])
      ),
    ]);

    res.json({
      range: { days, timezone },
      salesByDay,
      orderBreakdown,
      kitchenByStation,
      runnerByStatus,
      inventoryHooks: inventoryHooks[0] || {},
      posSync: posSync[0] || {},
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.updatePublishing = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    requireBrand(await attachScope(restaurant,req.user.id));

    const allowedStatus = new Set(['draft', 'active', 'paused']);
    const status = normalizeString(req.body.status, 24);
    if (status && !allowedStatus.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Status must be draft, active, or paused' });
    }
    // WP-060: opening a never-published (draft) storefront is the reviewed
    // step — the canonical owner needs approved restaurant.own/business.own for
    // themself or this business (ACCESS_BUSINESS_ENFORCEMENT). Re-activating a
    // paused store and every other edit stay on the restaurant's own state machine.
    if (status === 'active' && (!restaurant.status || restaurant.status === 'draft')
        && require('../services/access/flags').businessEnforcement() !== 'off') {
      const businessGate = require('../services/access/businessGate');
      const gate = await businessGate.checkPublish(pool, {
        userId: restaurant.owner_user_id || restaurant.business_owner_id,
        businessId: restaurant.business_id,
        kind: 'restaurant',
      });
      if (!gate.allowed) {
        const needsIdentity = gate.code === 'identity_verification_required';
        return res.status(403).json({
          error: businessGate.gateMessage(gate),
          code: gate.code || 'access_required',
          capability: gate.capability,
          next: needsIdentity
            ? '/verify-identity'
            : `/settings/applications?apply=${encodeURIComponent(gate.capability)}`,
        });
      }
    }

    const rawFulfillmentModes = req.body.fulfillmentModes ?? req.body.fulfillment_modes;
    let fulfillmentModes = null;
    if (rawFulfillmentModes !== undefined) {
      if (!Array.isArray(rawFulfillmentModes) || !rawFulfillmentModes.length) {
        throw new AppError('Validation failed', 400, 'validation_failed', { fulfillmentModes: 'Select at least one fulfillment mode' });
      }
      fulfillmentModes = rawFulfillmentModes.map((mode) => normalizeString(mode, 24));
      const invalidMode = fulfillmentModes.find((mode) => !FULFILLMENT.has(mode));
      if (invalidMode) {
        throw new AppError('Validation failed', 400, 'validation_failed', { fulfillmentModes: `Unsupported mode: ${invalidMode}` });
      }
      fulfillmentModes = Array.from(new Set(fulfillmentModes));
    }
    const acceptsOnlineOrders = parseOptionalBoolean(
      req.body.acceptsOnlineOrders ?? req.body.accepts_online_orders,
      'acceptsOnlineOrders'
    );
    const acceptsInStoreOrders = parseOptionalBoolean(
      req.body.acceptsInStoreOrders ?? req.body.accepts_in_store_orders,
      'acceptsInStoreOrders'
    );
    const kitchenDisplayEnabled = parseOptionalBoolean(
      req.body.kitchenDisplayEnabled ?? req.body.kitchen_display_enabled,
      'kitchenDisplayEnabled'
    );
    const prepTimeMin = parseOptionalInteger(req.body.prepTimeMin ?? req.body.prep_time_min, 'prepTimeMin', 1, 240);
    const deliveryRadiusMeters = parseOptionalInteger(
      req.body.deliveryRadiusMeters ?? req.body.delivery_radius_meters,
      'deliveryRadiusMeters',
      0,
      500000
    );
    const taxRateBps = parseOptionalInteger(req.body.taxRateBps ?? req.body.tax_rate_bps, 'taxRateBps', 0, 10000);
    const serviceFeeBps = parseOptionalInteger(req.body.serviceFeeBps ?? req.body.service_fee_bps, 'serviceFeeBps', 0, 10000);
    const topLevelLatitude = req.body.latitude === undefined || req.body.latitude === null || req.body.latitude === ''
      ? null
      : parseFiniteNumber(req.body.latitude, 'latitude');
    const topLevelLongitude = req.body.longitude === undefined || req.body.longitude === null || req.body.longitude === ''
      ? null
      : parseFiniteNumber(req.body.longitude, 'longitude');
    if (topLevelLatitude !== null && (topLevelLatitude < -90 || topLevelLatitude > 90)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { latitude: 'Must be between -90 and 90' });
    }
    if (topLevelLongitude !== null && (topLevelLongitude < -180 || topLevelLongitude > 180)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { longitude: 'Must be between -180 and 180' });
    }
    const settingsPatch = safeJson(req.body.settings, null);
    // Auth-audit item 6: posApprovalPolicy lives inside settings and the
    // merge below previously let any restaurant.manage holder (managers
    // included) write posApprovalPolicy.<action>.disabled=true, disabling
    // their own manager-PIN approval policy with no audit trail.
    // Approval-policy keys are owner-only, disabled:true is always
    // rejected (thresholdCents:null is the supported way to relax an
    // action), and the change is audit-logged inside the transaction.
    let posApprovalPolicyPatch = null;
    if (settingsPatch && settingsPatch.posApprovalPolicy !== undefined) {
      const policyPatch = safeJson(settingsPatch.posApprovalPolicy, null);
      if (!policyPatch || typeof policyPatch !== 'object' || Array.isArray(policyPatch)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { 'settings.posApprovalPolicy': 'Must be an object keyed by approval action' });
      }
      if (restaurant.effective_role !== 'owner') {
        throw new AppError('Only the restaurant owner can change the approval policy', 403, 'forbidden');
      }
      for (const [action, override] of Object.entries(policyPatch)) {
        // F-15: the discount-definition approval threshold is a plain
        // non-negative cents value (null removes it).
        if (action === 'discountAboveCents' || action === 'discount_above_cents') {
          if (override !== null && !(Number.isInteger(override) && override >= 0 && override <= 100000000)) {
            throw new AppError('Validation failed', 400, 'validation_failed', { 'settings.posApprovalPolicy.discountAboveCents': 'Must be a whole number of cents or null' });
          }
          continue;
        }
        if (!override || typeof override !== 'object' || Array.isArray(override)) {
          throw new AppError('Validation failed', 400, 'validation_failed', { 'settings.posApprovalPolicy': `Invalid override for "${action}"` });
        }
        if (override.disabled === true) {
          throw new AppError('Validation failed', 400, 'validation_failed', { 'settings.posApprovalPolicy': `"disabled" is not allowed for "${action}"; set thresholdCents instead` });
        }
      }
      posApprovalPolicyPatch = policyPatch;
      // settings is merged shallowly (settings || patch), which replaced the
      // whole policy object and silently dropped every other action's
      // override. Merge per action key here so a single change (e.g. the
      // F-15 discountAboveCents threshold) keeps the rest of the policy.
      settingsPatch.posApprovalPolicy = {
        ...safeJson(safeJson(restaurant.settings, {}).posApprovalPolicy, {}),
        ...policyPatch,
      };
    }
    const operatingHours = safeJson(req.body.operatingHours ?? req.body.operating_hours, null);
    const locationPatch = normalizeLocationPatch(req.body.primaryLocation || req.body.primary_location || req.body.location);
    if (locationPatch?.status && !['active', 'paused', 'closed'].includes(locationPatch.status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { locationStatus: 'Status must be active, paused, or closed' });
    }
    if (locationPatch?.latitude != null && (locationPatch.latitude < -90 || locationPatch.latitude > 90)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { latitude: 'Must be between -90 and 90' });
    }
    if (locationPatch?.longitude != null && (locationPatch.longitude < -180 || locationPatch.longitude > 180)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { longitude: 'Must be between -180 and 180' });
    }
    // F-10 (Track F-T1): validate the timezone that will be written below
    // (locationPatch.timezone wins over the top-level field, mirroring the
    // resolution inside the transaction). An invalid IANA name is a 400,
    // never a stored value that later crashes the hours evaluator.
    const requestedTimezone = locationPatch?.timezone ?? normalizeString(req.body.timezone, 80);
    if (requestedTimezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: requestedTimezone }).format();
      } catch (_) {
        throw new AppError('Validation failed', 400, 'validation_failed', { timezone: 'Must be a valid IANA timezone' });
      }
    }

    // G8 S1 (393): same pause guard as updateRestaurant; open orders
    // need the emergency-closure flow or an explicit acknowledgement.
    const pausing = (status === 'paused' && restaurant.status !== 'paused')
      || (acceptsOnlineOrders === false && restaurant.accepts_online_orders !== false);
    if (pausing && req.body.acknowledgeOpenOrders !== true && req.body.acknowledge_open_orders !== true) {
      const { rows: [{ open_orders: openOrders }] } = await pool.query(
        `SELECT COUNT(*)::int AS open_orders FROM food_orders WHERE restaurant_id = $1 AND status IN ('received','accepted','preparing','ready')`,
        [restaurantId]
      );
      if (openOrders > 0) {
        throw new AppError(
          'Open orders need a disposition and customer notice, or an explicit acknowledgement that they will finish while paused',
          409,
          'pause_open_orders_acknowledgement_required',
          { openOrders }
        );
      }
    }
    // G8 S1: a fee written through settings syncs to the canonical column.
    const feeRaw = req.body.deliveryFeeCents ?? req.body.delivery_fee_cents
      ?? settingsPatch?.deliveryFeeCents ?? settingsPatch?.delivery_fee_cents;
    const deliveryFeeCentsPatch = feeRaw === undefined || feeRaw === null ? null
      : parseOptionalInteger(feeRaw, 'deliveryFeeCents', 0, 100000000);
    if (deliveryFeeCentsPatch !== null && settingsPatch) settingsPatch.deliveryFeeCents = deliveryFeeCentsPatch;

    const pauseReasonProvided = Object.prototype.hasOwnProperty.call(req.body, 'onlineOrderPauseReason')
      || Object.prototype.hasOwnProperty.call(req.body, 'online_order_pause_reason');

    const result = await withTransaction(pool, async (client) => {
      const addressStreet = locationPatch?.addressStreet ?? normalizeString(req.body.addressStreet ?? req.body.address_street, 255);
      const addressCity = locationPatch?.addressCity ?? normalizeString(req.body.addressCity ?? req.body.address_city, 120);
      const addressState = locationPatch?.addressState ?? normalizeString(req.body.addressState ?? req.body.address_state, 120);
      const addressZip = locationPatch?.addressZip ?? normalizeString(req.body.addressZip ?? req.body.address_zip, 40);
      const addressCountry = locationPatch?.addressCountry ?? normalizeCountry(req.body.addressCountry ?? req.body.address_country);
      const latitude = locationPatch?.latitude ?? topLevelLatitude;
      const longitude = locationPatch?.longitude ?? topLevelLongitude;
      const timezone = locationPatch?.timezone ?? normalizeString(req.body.timezone, 80);

      const { rows: [updated] } = await client.query(
        `UPDATE food_restaurants
            SET status = COALESCE($1, status),
                accepts_online_orders = COALESCE($2, accepts_online_orders),
                accepts_in_store_orders = COALESCE($3, accepts_in_store_orders),
                kitchen_display_enabled = COALESCE($4, kitchen_display_enabled),
                fulfillment_modes = COALESCE($5, fulfillment_modes),
                prep_time_min = COALESCE($6, prep_time_min),
                delivery_radius_meters = COALESCE($7, delivery_radius_meters),
                service_area_radius_meters = COALESCE($7, service_area_radius_meters),
                tax_rate_bps = COALESCE($8, tax_rate_bps),
                service_fee_bps = COALESCE($9, service_fee_bps),
                online_order_pause_reason = CASE WHEN $10 = TRUE THEN $11 ELSE online_order_pause_reason END,
                settings = CASE WHEN $12::jsonb IS NULL THEN settings ELSE settings || $12::jsonb END,
                operating_hours = CASE WHEN $13::jsonb IS NULL THEN operating_hours ELSE $13::jsonb END,
                timezone = COALESCE($14, timezone),
                currency_code = COALESCE($15, currency_code),
                address_street = COALESCE($16, address_street),
                address_city = COALESCE($17, address_city),
                address_state = COALESCE($18, address_state),
                address_zip = COALESCE($19, address_zip),
                address_country = COALESCE($20, address_country),
                latitude = COALESCE($21, latitude),
                longitude = COALESCE($22, longitude),
                delivery_fee_cents = COALESCE($24, delivery_fee_cents),
                updated_at = NOW()
          WHERE id = $23
          RETURNING *`,
        [
          status,
          acceptsOnlineOrders,
          acceptsInStoreOrders,
          kitchenDisplayEnabled,
          fulfillmentModes,
          prepTimeMin,
          deliveryRadiusMeters,
          taxRateBps,
          serviceFeeBps,
          pauseReasonProvided,
          normalizeString(req.body.onlineOrderPauseReason ?? req.body.online_order_pause_reason, 1000),
          settingsPatch ? JSON.stringify(settingsPatch) : null,
          operatingHours ? JSON.stringify(operatingHours) : null,
          timezone,
          normalizeCurrency(req.body.currencyCode ?? req.body.currency_code),
          addressStreet,
          addressCity,
          addressState,
          addressZip,
          addressCountry,
          latitude,
          longitude,
          restaurantId,
          deliveryFeeCentsPatch,
        ]
      );

      // F-20: tax-rate and service-fee changes are money-relevant; record
      // before/after in the audit trail inside the same transaction.
      if (restaurant.business_id && (taxRateBps !== null || serviceFeeBps !== null)) {
        const priorFees = {};
        const nextFees = {};
        if (taxRateBps !== null && Number(updated.tax_rate_bps) !== Number(restaurant.tax_rate_bps)) {
          priorFees.tax_rate_bps = restaurant.tax_rate_bps;
          nextFees.tax_rate_bps = updated.tax_rate_bps;
        }
        if (serviceFeeBps !== null && Number(updated.service_fee_bps) !== Number(restaurant.service_fee_bps)) {
          priorFees.service_fee_bps = restaurant.service_fee_bps;
          nextFees.service_fee_bps = updated.service_fee_bps;
        }
        if (Object.keys(nextFees).length > 0) {
          await logBusinessAction(req, {
            client,
            business_id: restaurant.business_id,
            actor_role: restaurant.effective_role || null,
            action: 'restaurant.settings.updated',
            target_type: 'restaurant',
            target_id: updated.id,
            before_state: priorFees,
            after_state: nextFees,
          });
        }
      }

      // Auth-audit item 6: any posApprovalPolicy change is money-relevant;
      // record before/after in the audit trail inside the same transaction.
      if (restaurant.business_id && posApprovalPolicyPatch) {
        await logBusinessAction(req, {
          client,
          business_id: restaurant.business_id,
          actor_role: restaurant.effective_role || null,
          action: 'restaurant.pos_approval_policy.updated',
          target_type: 'restaurant',
          target_id: updated.id,
          before_state: { posApprovalPolicy: safeJson(restaurant.settings?.posApprovalPolicy, {}) },
          after_state: { posApprovalPolicy: safeJson(updated.settings?.posApprovalPolicy, {}) },
        });
      }

      let primaryLocation = null;
      if (locationPatch) {
        let existingPrimary = null;
        if (!locationPatch.id) {
          const { rows: [row] } = await client.query(
            `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND is_primary = TRUE LIMIT 1`,
            [restaurantId]
          );
          existingPrimary = row || null;
        }
        if (locationPatch.isPrimary !== false) {
          await client.query(
            `UPDATE restaurant_locations SET is_primary = FALSE, updated_at = NOW() WHERE restaurant_id = $1`,
            [restaurantId]
          );
        }
        let locationRegion = null;
        if (locationPatch.regionId != null) {
          const result = await client.query(
            `SELECT id FROM restaurant_regions WHERE restaurant_id = $1 AND id = $2 LIMIT 1`,
            [restaurantId, locationPatch.regionId]
          );
          locationRegion = result.rows[0] || null;
          if (!locationRegion) throw new AppError('Region not found', 404, 'region_not_found');
        }
        const locationValues = [
          restaurantId,
          locationPatch.name || updated.display_name || 'Primary location',
          locationPatch.addressStreet,
          locationPatch.addressCity,
          locationPatch.addressState,
          locationPatch.addressZip,
          locationPatch.addressCountry,
          locationPatch.latitude,
          locationPatch.longitude,
          locationPatch.timezone || updated.timezone,
          locationPatch.phone || updated.phone,
          locationPatch.isPrimary !== false,
          locationPatch.status,
          locationPatch.operatingHours ? JSON.stringify(locationPatch.operatingHours) : JSON.stringify(operatingHours || {}),
          locationRegion?.id ?? null,
        ];
        if (locationPatch.id) {
          const { rows: [location] } = await client.query(
            `UPDATE restaurant_locations
                SET name = COALESCE($2, name),
                    address_street = COALESCE($3, address_street),
                    address_city = COALESCE($4, address_city),
                    address_state = COALESCE($5, address_state),
                    address_zip = COALESCE($6, address_zip),
                    address_country = COALESCE($7, address_country),
                    latitude = COALESCE($8, latitude),
                    longitude = COALESCE($9, longitude),
                    timezone = COALESCE($10, timezone),
                    phone = COALESCE($11, phone),
                    is_primary = COALESCE($12, is_primary),
                    status = CASE WHEN $13::varchar = 'active' AND status <> 'active'
                                   AND NOT EXISTS (SELECT 1 FROM restaurant_location_readiness lr WHERE lr.location_id = restaurant_locations.id AND lr.launched_at IS NOT NULL)
                              THEN status ELSE COALESCE($13, status) END,
                    operating_hours = CASE WHEN $14::jsonb = '{}'::jsonb THEN operating_hours ELSE $14::jsonb END,
                    region_id = COALESCE($15, region_id),
                    updated_at = NOW()
              WHERE restaurant_id = $1 AND id = $16
              RETURNING *`,
            [...locationValues, locationPatch.id]
          );
          if (!location) throw new AppError('Location not found', 404, 'location_not_found');
          // NEW-1 review follow-up (D-2201): the UPDATE keeps a never-launched
          // location paused; report the refusal instead of a silent no-op.
          if (locationPatch.status === 'active' && location && location.status !== 'active') {
            throw new AppError('Launch this location from the readiness checklist before activating it', 409, 'location_launch_required');
          }
          primaryLocation = location || null;
        } else {
          if (existingPrimary) {
            const { rows: [location] } = await client.query(
              `UPDATE restaurant_locations
                  SET name = COALESCE($2, name),
                      address_street = COALESCE($3, address_street),
                      address_city = COALESCE($4, address_city),
                      address_state = COALESCE($5, address_state),
                      address_zip = COALESCE($6, address_zip),
                      address_country = COALESCE($7, address_country),
                      latitude = COALESCE($8, latitude),
                      longitude = COALESCE($9, longitude),
                      timezone = COALESCE($10, timezone),
                      phone = COALESCE($11, phone),
                      is_primary = COALESCE($12, is_primary),
                      status = CASE WHEN $13::varchar = 'active' AND status <> 'active'
                                   AND NOT EXISTS (SELECT 1 FROM restaurant_location_readiness lr WHERE lr.location_id = restaurant_locations.id AND lr.launched_at IS NOT NULL)
                              THEN status ELSE COALESCE($13, status) END,
                      operating_hours = CASE WHEN $14::jsonb = '{}'::jsonb THEN operating_hours ELSE $14::jsonb END,
                      region_id = COALESCE($15, region_id),
                      updated_at = NOW()
                WHERE restaurant_id = $1 AND id = $16
                RETURNING *`,
              [...locationValues, existingPrimary.id]
            );
            // NEW-1 review follow-up (D-2201): the UPDATE keeps a never-launched
            // location paused; report the refusal instead of a silent no-op.
            if (locationPatch.status === 'active' && location && location.status !== 'active') {
              throw new AppError('Launch this location from the readiness checklist before activating it', 409, 'location_launch_required');
            }
            primaryLocation = location || null;
          } else {
            const { rows: [location] } = await client.query(
              `INSERT INTO restaurant_locations
                 (restaurant_id, name, address_street, address_city, address_state, address_zip,
                 address_country, latitude, longitude, timezone, phone, is_primary, status, operating_hours, region_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'paused',$14,$15)
               RETURNING *`,
              locationValues
            );
            primaryLocation = location || null;
          }
        }
      }

      const priorModes = Array.isArray(restaurant.fulfillment_modes) ? restaurant.fulfillment_modes : [];
      if (fulfillmentModes !== null && fulfillmentModes.includes('delivery') && !priorModes.includes('delivery')) {
        const ownerId = restaurant.owner_user_id || restaurant.business_owner_id || null;
        if (ownerId) {
          await require('../growth/emit').emitDomainEvent(client, 'food.delivery_enabled', { restaurant_id: String(restaurantId), fulfilment: 'delivery' }, { userId: ownerId });
        }
      }

      return { restaurant: updated, primaryLocation };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.getPublishing = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const [{ rows: [publishing] }, { rows: locations }] = await Promise.all([
      pool.query(
        `SELECT id, business_id, display_name, status, accepts_online_orders,
                accepts_in_store_orders, kitchen_display_enabled, fulfillment_modes,
                prep_time_min, delivery_radius_meters, tax_rate_bps, service_fee_bps,
                online_order_pause_reason, operating_hours, timezone, currency_code,
                address_street, address_city, address_state, address_zip, address_country,
                latitude, longitude, settings, updated_at
           FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      ),
      pool.query(
        `SELECT * FROM restaurant_locations
          WHERE restaurant_id = $1
          ORDER BY is_primary DESC, name ASC`,
        [restaurantId]
      ),
    ]);
    res.json({ publishing, locations, primaryLocation: locations.find((location) => location.is_primary) || locations[0] || null });
  } catch (err) {
    next(err);
  }
};

exports.getPrepDeviceConfig = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const { rows: devices } = await pool.query(
      `SELECT d.id, d.restaurant_id, d.app_key, d.device_name, d.mode, d.location_id,
              d.status, d.config, d.last_seen_at, d.last_sync_at, d.sync_status,
              d.sync_error, d.config_version, d.app_version, d.platform,
              row_to_json(l.*) AS location
         FROM restaurant_app_devices d
         LEFT JOIN restaurant_locations l
           ON l.id = d.location_id AND l.restaurant_id = d.restaurant_id
        WHERE d.restaurant_id = $1
          AND d.app_key IN ('kitchen','display','pos')
        ORDER BY d.app_key ASC, d.status DESC, d.device_name ASC`,
      [restaurantId]
    );
    const settings = safeJson(restaurant.settings);
    res.json({
      prep: {
        prepTimeMin: restaurant.prep_time_min,
        kitchenDisplayEnabled: restaurant.kitchen_display_enabled,
        kitchenPrep: safeJson(settings.kitchenPrep, {}),
        stationTargets: safeJson(settings.stationPrepTargets, {}),
        deviceDefaults: safeJson(settings.deviceDefaults, {}),
      },
      devices: devices.map(publicDevice),
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.updatePrepDeviceConfig = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    requireBrand(await attachScope(restaurant,req.user.id));
    const prepTimeMin = parseOptionalInteger(req.body.prepTimeMin ?? req.body.prep_time_min, 'prepTimeMin', 1, 240);
    const kitchenDisplayEnabled = parseOptionalBoolean(
      req.body.kitchenDisplayEnabled ?? req.body.kitchen_display_enabled,
      'kitchenDisplayEnabled'
    );
    const settingsPatch = {};
    const kitchenPrep = safeJson(req.body.kitchenPrep ?? req.body.kitchen_prep, null);
    const stationTargets = safeJson(req.body.stationTargets ?? req.body.station_prep_targets, null);
    const deviceDefaults = safeJson(req.body.deviceDefaults ?? req.body.device_defaults, null);
    if (kitchenPrep) settingsPatch.kitchenPrep = kitchenPrep;
    if (stationTargets) settingsPatch.stationPrepTargets = stationTargets;
    if (deviceDefaults) settingsPatch.deviceDefaults = deviceDefaults;
    const devicePatches = Array.isArray(req.body.devices) ? req.body.devices.slice(0, 50) : [];

    const result = await withTransaction(pool, async (client) => {
      const { rows: [updatedRestaurant] } = await client.query(
        `UPDATE food_restaurants
            SET prep_time_min = COALESCE($1, prep_time_min),
                kitchen_display_enabled = COALESCE($2, kitchen_display_enabled),
                settings = CASE
                  WHEN $3::jsonb = '{}'::jsonb THEN COALESCE(settings, '{}'::jsonb)
                  ELSE COALESCE(settings, '{}'::jsonb) || $3::jsonb
                END,
                updated_at = NOW()
          WHERE id = $4
          RETURNING id, business_id, display_name, prep_time_min, kitchen_display_enabled,
                    settings, timezone, currency_code`,
        [prepTimeMin, kitchenDisplayEnabled, JSON.stringify(settingsPatch), restaurantId]
      );
      const updatedDevices = [];
      for (const patch of devicePatches) {
        const source = safeJson(patch, null);
        if (!source) continue;
        const deviceId = parsePositiveInt(source.deviceId || source.device_id || source.id);
        if (!deviceId) {
          throw new AppError('Validation failed', 400, 'validation_failed', { deviceId: 'Device id is required' });
        }
        const deviceConfig = safeJson(source.config, null);
        const replaceConfig = asBool(source.replaceConfig ?? source.replace_config, false);
        const status = normalizeString(source.status, 24);
        if (status && !DEVICE_STATUSES.has(status)) {
          throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported device status' });
        }
        const locationId = parsePositiveInt(source.locationId || source.location_id);
        if (locationId) {
          const { rows: [location] } = await client.query(
            `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND id = $2`,
            [restaurantId, locationId]
          );
          if (!location) throw new AppError('Location not found', 404, 'location_not_found');
        }
        // F-26: status goes through the canonical device registry writer.
        if (status) {
          await require('../services/unifiedDeviceService').setAppDeviceStatus(client, { restaurantId, appDeviceId: deviceId, status, actorUserId: req.user.id });
        }
        const { rows: [device] } = await client.query(
          `UPDATE restaurant_app_devices
              SET device_name = COALESCE($1, device_name),
                  mode = COALESCE($2, mode),
                  location_id = COALESCE($3, location_id),
                  status = COALESCE($4, status),
                  config = CASE
                    WHEN $5::jsonb IS NULL THEN config
                    WHEN $6 = TRUE THEN $5::jsonb
                    ELSE config || $5::jsonb
                  END,
                  config_version = config_version + 1,
                  updated_at = NOW()
            WHERE restaurant_id = $7
              AND id = $8
              AND app_key IN ('kitchen','display','pos')
            RETURNING *`,
          [
            normalizeString(source.deviceName || source.device_name, 160),
            normalizeString(source.mode, 64),
            locationId,
            null,
            deviceConfig ? JSON.stringify(deviceConfig) : null,
            replaceConfig,
            restaurantId,
            deviceId,
          ]
        );
        if (!device) throw new AppError('Device not found', 404, 'device_not_found');
        updatedDevices.push(publicDevice(device));
      }
      return { restaurant: updatedRestaurant, devices: updatedDevices };
    }, 'restaurant_prep_device_config_update');

    res.json({
      prep: {
        prepTimeMin: result.restaurant.prep_time_min,
        kitchenDisplayEnabled: result.restaurant.kitchen_display_enabled,
        kitchenPrep: safeJson(result.restaurant.settings?.kitchenPrep, {}),
        stationTargets: safeJson(result.restaurant.settings?.stationPrepTargets, {}),
        deviceDefaults: safeJson(result.restaurant.settings?.deviceDefaults, {}),
      },
      devices: result.devices,
    });
  } catch (err) {
    next(err);
  }
};

function validateManagedLocation(location) {
  if (location.status && !['active', 'paused', 'closed'].includes(location.status)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Must be active, paused, or closed' });
  }
  if (location.latitude !== null && (location.latitude < -90 || location.latitude > 90)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { latitude: 'Must be between -90 and 90' });
  }
  if (location.longitude !== null && (location.longitude < -180 || location.longitude > 180)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { longitude: 'Must be between -180 and 180' });
  }
  if (location.addressCountry && !/^[A-Z]{2}$/.test(location.addressCountry)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { addressCountry: 'Must be a two-letter country code' });
  }
  if (location.timezone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: location.timezone }).format();
    } catch (err) {
      throw new AppError('Validation failed', 400, 'validation_failed', { timezone: 'Must be a valid IANA timezone' });
    }
  }
  if (location.storeCode && !/^[A-Z0-9-]{2,24}$/.test(location.storeCode)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { storeCode: 'Use 2-24 letters, numbers or dashes' });
  }
}

exports.createRestaurantLocation = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    requireBrand(await attachScope(restaurant,req.user.id));
    const location = normalizeLocationPatch(req.body);
    if (!location?.name) {
      throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Location name is required' });
    }
    validateManagedLocation(location);
    const isPrimaryProvided = Object.prototype.hasOwnProperty.call(req.body, 'isPrimary')
      || Object.prototype.hasOwnProperty.call(req.body, 'is_primary');
    const result = await withTransaction(pool, async (client) => {
      const { rows: [countRow] } = await client.query(
        `SELECT COUNT(*)::int AS count FROM restaurant_locations WHERE restaurant_id = $1`,
        [restaurantId]
      );
      const isPrimary = Number(countRow.count || 0) === 0
        ? true
        : isPrimaryProvided
          ? location.isPrimary === true
          : false;
      const { rows: [region] } = await client.query(
        `SELECT id
           FROM restaurant_regions
          WHERE restaurant_id = $1
            AND id = COALESCE($2, (SELECT id FROM restaurant_regions WHERE restaurant_id = $1 AND LOWER(code) = 'all-stores' LIMIT 1))
          LIMIT 1`,
        [restaurantId, location.regionId ?? null]
      );
      if (!region) throw new AppError('Region not found', 404, 'region_not_found');
      if (isPrimary) {
        await client.query(
          `UPDATE restaurant_locations SET is_primary = FALSE, updated_at = NOW() WHERE restaurant_id = $1`,
          [restaurantId]
        );
      }
      if (location.storeCode) {
        const { rows: [taken] } = await client.query(
          `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND store_code = $2`,
          [restaurantId, location.storeCode]
        );
        if (taken) throw new AppError('This store code is already used at another store', 409, 'store_code_taken');
      }
      const { rows: [created] } = await client.query(
        `INSERT INTO restaurant_locations
           (restaurant_id, name, address_street, address_city, address_state, address_zip,
            address_country, latitude, longitude, timezone, phone, is_primary, status, operating_hours, region_id,
            store_code, prep_time_auto_extend_max_min, prep_time_auto_extend_threshold_orders,
            prep_time_auto_extend_per_order_min)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
         RETURNING *`,
        [
          restaurantId,
          location.name,
          location.addressStreet,
          location.addressCity,
          location.addressState,
          location.addressZip,
          location.addressCountry || 'US',
          location.latitude,
          location.longitude,
          location.timezone || restaurant.timezone || 'UTC',
          location.phone,
          isPrimary,
          // NEW-1 (D-2201): a new location is born paused, whatever status
          // the request asks for. It becomes active only through the
          // readiness-gated launch. Existing locations are not changed.
          'paused',
          JSON.stringify(location.operatingHours || {}),
          region.id,
          location.storeCode || null,
          location.prepTimeAutoExtendMaxMin ?? 0,
          location.prepTimeAutoExtendThresholdOrders ?? 0,
          location.prepTimeAutoExtendPerOrderMin ?? 0,
        ]
      );
      const { rows: locations } = await client.query(
        `SELECT * FROM restaurant_locations WHERE restaurant_id = $1 ORDER BY is_primary DESC, name ASC`,
        [restaurantId]
      );
      return { location: created, locations };
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.updateRestaurantLocation = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const locationId = parsePositiveInt(req.params.locationId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant,req.user.id);
    assertScopedLocation(locationScope,parsePositiveInt(req.params.locationId));
    if (asBool(req.body.isPrimary ?? req.body.is_primary, false)) requireBrand({...restaurant,locationScope});
    const normalized = normalizeLocationPatch(req.body);
    validateManagedLocation(normalized);
    const fields = [
      ['name', 'name', 160, 'string'],
      ['addressStreet', 'address_street', 255, 'string'],
      ['addressCity', 'address_city', 120, 'string'],
      ['addressState', 'address_state', 120, 'string'],
      ['addressZip', 'address_zip', 40, 'string'],
      ['phone', 'phone', 40, 'string'],
      ['timezone', 'timezone', 80, 'string'],
    ];
    const snakeAliases = {
      addressStreet: 'address_street',
      addressCity: 'address_city',
      addressState: 'address_state',
      addressZip: 'address_zip',
    };
    const sets = [];
    const values = [];
    const add = (column, value) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    for (const [camel, column, max] of fields) {
      const snake = snakeAliases[camel] || camel;
      if (Object.prototype.hasOwnProperty.call(req.body, camel) || Object.prototype.hasOwnProperty.call(req.body, snake)) {
        const value = normalizeString(req.body[camel] ?? req.body[snake], max);
        if (camel === 'name' && !value) {
          throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Location name is required' });
        }
        if (camel === 'timezone' && !value) {
          throw new AppError('Validation failed', 400, 'validation_failed', { timezone: 'Timezone cannot be blank' });
        }
        add(column, value);
      }
    }
    const simpleFields = [
      ['status', 'status', normalized.status],
      ['latitude', 'latitude', normalized.latitude],
      ['longitude', 'longitude', normalized.longitude],
    ];
    for (const [key, column, value] of simpleFields) {
      if (Object.prototype.hasOwnProperty.call(req.body, key)) add(column, value);
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'addressCountry')
      || Object.prototype.hasOwnProperty.call(req.body, 'address_country')) {
      const country = normalizeCountry(req.body.addressCountry ?? req.body.address_country);
      if (!country || !/^[A-Z]{2}$/.test(country)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { addressCountry: 'Must be a two-letter country code' });
      }
      add('address_country', country);
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'operatingHours')
      || Object.prototype.hasOwnProperty.call(req.body, 'operating_hours')) {
      const hours = safeJson(req.body.operatingHours ?? req.body.operating_hours, null);
      if (!hours) throw new AppError('Validation failed', 400, 'validation_failed', { operatingHours: 'Must be an object' });
      add('operating_hours', JSON.stringify(hours));
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'regionId')
      || Object.prototype.hasOwnProperty.call(req.body, 'region_id')) {
      if (!normalized.regionId) {
        throw new AppError('Validation failed', 400, 'validation_failed', { regionId: 'A valid region is required' });
      }
      add('region_id', normalized.regionId);
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'storeCode')
      || Object.prototype.hasOwnProperty.call(req.body, 'store_code')) {
      add('store_code', normalized.storeCode);
    }
    // F-33: prep-time auto-extend settings, per store.
    for (const [key, column, max] of [
      ['prepTimeAutoExtendMaxMin', 'prep_time_auto_extend_max_min', 240],
      ['prepTimeAutoExtendThresholdOrders', 'prep_time_auto_extend_threshold_orders', 1000],
      ['prepTimeAutoExtendPerOrderMin', 'prep_time_auto_extend_per_order_min', 60],
    ]) {
      const snake = key.replace(/([A-Z])/g, (m) => `_${m.toLowerCase()}`);
      if (Object.prototype.hasOwnProperty.call(req.body, key)
        || Object.prototype.hasOwnProperty.call(req.body, snake)) {
        add(column, normalizeBoundedIntOrNull(req.body[key] ?? req.body[snake], key, max) ?? 0);
      }
    }
    const hasPrimary = Object.prototype.hasOwnProperty.call(req.body, 'isPrimary')
      || Object.prototype.hasOwnProperty.call(req.body, 'is_primary');
    const isPrimary = hasPrimary
      ? parseOptionalBoolean(req.body.isPrimary ?? req.body.is_primary, 'isPrimary')
      : null;
    if (hasPrimary) add('is_primary', isPrimary);
    if (!sets.length) {
      throw new AppError('No updatable fields provided', 400, 'validation_failed', { body: 'No updatable fields provided' });
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT * FROM restaurant_locations WHERE restaurant_id = $1 AND id = $2 FOR UPDATE`,
        [restaurantId, locationId]
      );
      if (!existing) throw new AppError('Location not found', 404, 'location_not_found');
      if (Object.prototype.hasOwnProperty.call(req.body, 'regionId')
        || Object.prototype.hasOwnProperty.call(req.body, 'region_id')) {
        const { rows: [region] } = await client.query(
          `SELECT id FROM restaurant_regions WHERE restaurant_id = $1 AND id = $2`,
          [restaurantId, normalized.regionId]
        );
        if (!region) throw new AppError('Region not found', 404, 'region_not_found');
      }
      // NEW-1 (D-2201): a location that is not active and has never
      // launched cannot be switched to active here; launch checks
      // readiness first. Locations already active, and paused locations
      // that launched before, keep their existing status changes.
      if (normalized.status === 'active' && existing.status !== 'active') {
        const { rows: [launched] } = await client.query(
          `SELECT launched_at FROM restaurant_location_readiness WHERE location_id = $1`,
          [locationId]
        );
        if (!launched || !launched.launched_at) {
          throw new AppError('Launch this location from the readiness checklist before activating it', 409, 'location_launch_required');
        }
      }
      if (existing.is_primary && hasPrimary && isPrimary === false) {
        throw new AppError('Promote another location before demoting the primary location', 409, 'primary_location_required');
      }
      if (normalized.storeCode) {
        const { rows: [taken] } = await client.query(
          `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND store_code = $2 AND id <> $3`,
          [restaurantId, normalized.storeCode, locationId]
        );
        if (taken) throw new AppError('This store code is already used at another store', 409, 'store_code_taken');
      }
      if (isPrimary === true) {
        await client.query(
          `UPDATE restaurant_locations SET is_primary = FALSE, updated_at = NOW()
            WHERE restaurant_id = $1 AND id <> $2`,
          [restaurantId, locationId]
        );
      }
      values.push(restaurantId, locationId);
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_locations
            SET ${sets.join(', ')}, updated_at = NOW()
          WHERE restaurant_id = $${values.length - 1} AND id = $${values.length}
          RETURNING *`,
        values
      );
      const { rows: locations } = await client.query(
        `SELECT * FROM restaurant_locations WHERE restaurant_id = $1 ORDER BY is_primary DESC, name ASC`,
        [restaurantId]
      );
      return { location: updated, locations };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

function createPairingCode() {
  return crypto.randomBytes(6).toString('hex').toUpperCase();
}

function publicDevice(device) {
  if (!device) return device;
  const { device_token_hash: _tokenHash, pairing_code: _pairingCode, pairing_code_hash: _pairingCodeHash, ...safe } = device;
  return {
    ...safe,
    deviceId: safe.id,
    restaurantId: safe.restaurant_id,
    appKey: safe.app_key,
    deviceName: safe.device_name,
    locationId: safe.location_id,
    lastSeenAt: safe.last_seen_at,
    lastKitchenEventId: safe.last_kitchen_event_id,
    lastSyncAt: safe.last_sync_at,
    syncStatus: safe.sync_status,
    syncError: safe.sync_error,
    configVersion: safe.config_version,
    pairingCodeExpiresAt: safe.pairing_code_expires_at,
    pairedAt: safe.paired_at,
    appVersion: safe.app_version,
  };
}

function deviceRouteContract(device, options = {}) {
  if (!device) return null;
  const restaurantId = Number(device.restaurant_id || device.restaurant?.id || options.restaurantId);
  const deviceId = Number(device.id);
  const appKey = device.app_key;
  const base = `/api/restaurants/${restaurantId}`;
  const contract = {
    version: 1,
    workspace: {
      type: 'restaurant',
      restaurantId,
      locationId: device.location_id || null,
      appKey,
    },
    device: {
      id: deviceId,
      appKey,
      status: device.status,
      configVersion: Number(device.config_version || 1),
    },
    auth: {
      header: 'X-Device-Token',
      tokenType: 'paired_device_token',
    },
    routes: {
      heartbeat: `${base}/devices/${deviceId}/heartbeat`,
      runtimeConfig: `${base}/devices/${deviceId}/runtime-config`,
    },
    polling: {
      heartbeatAfterMs: 30000,
      configPollAfterMs: 300000,
    },
  };
  if (appKey === 'kitchen') {
    contract.routes.kitchenFeed = `${base}/devices/${deviceId}/kitchen-feed`;
    contract.routes.kitchenFeedAck = `${base}/devices/${deviceId}/kitchen-feed/ack`;
  }
  if (['kitchen','printer','hub'].includes(appKey)) {
    contract.routes.printerJobs = `${base}/devices/${deviceId}/printer-jobs`;
    contract.routes.printerJobClaim = `${base}/devices/${deviceId}/printer-jobs/:jobId/claim`;
    contract.routes.printerJobUpdate = `${base}/devices/${deviceId}/printer-jobs/:jobId`;
    if(appKey==='kitchen')contract.polling.kitchenFeedAfterMs = 2000;
    contract.polling.printerJobsAfterMs = 2000;
  }
  if (appKey === 'display') {
    contract.routes.queueBoard = `${base}/devices/${deviceId}/queue-board`;
    contract.routes.publicQueueBoard = `/api/food/restaurants/${restaurantId}/queue-board`;
    contract.routes.displayQueueBoard = `${base}/display/queue-board`;
    contract.routes.displayStats = `${base}/devices/${deviceId}/display-stats`;
    contract.routes.displaySettings = `${base}/devices/${deviceId}/display-settings`;
    contract.routes.reportDeviceIssue = `${base}/devices/${deviceId}/report-issue`;
    contract.routes.createOrder = `${base}/devices/${deviceId}/orders`;
    contract.routes.compat = {
      runtimeConfig: `${base}/display/devices/${deviceId}/runtime-config`,
      heartbeat: `${base}/display/devices/${deviceId}/heartbeat`,
      queueBoard: `${base}/display/devices/${deviceId}/queue-board`,
      stats: `${base}/display/devices/${deviceId}/stats`,
      settings: `${base}/display/devices/${deviceId}/settings`,
      reportIssue: `${base}/display/devices/${deviceId}/report-issue`,
      createOrder: `${base}/display/devices/${deviceId}/orders`,
    };
    contract.polling.queueBoardAfterMs = 2000;
  }
  return contract;
}

function deviceTokenFromRequest(req) {
  const authorization = normalizeString(req.get('Authorization'), 260);
  const deviceAuthorization = authorization?.match(/^Device\s+(.+)$/i)?.[1];
  return normalizeString(
    req.get('X-Device-Token')
      || req.get('X-OxSteed-Device-Token')
      || req.get('X-Restaurant-Device-Token')
      || req.get('Device-Token')
      || deviceAuthorization
      || req.body?.deviceToken
      || req.body?.device_token,
    200
  );
}

async function requireDeviceCredential(req, restaurantId, deviceId) {
  const token = deviceTokenFromRequest(req);
  if (!token) throw new AppError('Device credential is required', 401, 'device_credential_required');
  return require('../services/restaurantDeviceCredentials').authenticateAppDevice(pool, { restaurantId, deviceId, token });
}

exports.authenticateDisplayDevice = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    if (!restaurantId || !deviceId) {
      throw new AppError('Restaurant and device are required', 400, 'invalid_device_scope');
    }
    const device = await requireDeviceCredential(req, restaurantId, deviceId);
    assertDeviceApp(device, 'display');
    req.restaurantDevice = device;
    req.body = {
      ...(req.body || {}),
      orderSource: 'kiosk',
      order_source: 'kiosk',
      metadata: {
        ...safeJson(req.body?.metadata, {}),
        displayDeviceId: Number(device.id),
        display_device_id: Number(device.id),
      },
    };
    next();
  } catch (err) {
    next(err);
  }
};

// Printer bridges use the same paired kitchen-device credential as the
// managed screen. Keeping this transport-only path separate from staff
// sessions prevents a browser bridge from inheriting restaurant-wide access.
exports.authenticateKitchenPrinterDevice = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    if (!restaurantId || !deviceId) {
      throw new AppError('Restaurant and device are required', 400, 'invalid_device_scope');
    }
    const device = await requireDeviceCredential(req, restaurantId, deviceId);
    assertPrinterDevice(device);
    req.restaurantDevice = device;
    next();
  } catch (err) {
    next(err);
  }
};

function assertDeviceApp(device, appKey) {
  if (!device || device.app_key !== appKey) {
    throw new AppError(`${appKey} device credential is required`, 403, `${appKey}_device_required`);
  }
}

function assertPrinterDevice(device) {
  if (!device || !['kitchen','printer','hub'].includes(device.app_key))
    throw new AppError('A paired printer device is required',403,'printer_device_required');
}

// Exported additively so other device-authenticated surfaces (e.g. OxSteed
// Credit kiosks) can reuse the same restaurant_app_devices pairing/token
// model instead of inventing a parallel device-auth mechanism.
exports.requireDeviceCredential = requireDeviceCredential;
exports.deviceTokenFromRequest = deviceTokenFromRequest;
exports.assertDeviceApp = assertDeviceApp;

function queueGuestLabel(row) {
  if (row.table_label) return row.table_label;
  if (row.fulfillment_type === 'dine_in') return 'Dine-in';
  if (row.fulfillment_type === 'delivery') return 'Delivery';
  return 'Pickup';
}

async function buildQueueBoardPayload(restaurantId, device = null, { publicOnly = false } = {}) {
  const publicGuard = publicOnly
    ? `
        AND fr.discovery_status = 'visible'
        AND b.is_listed = TRUE
        AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
        AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
        AND owner.deleted_at IS NULL
        AND owner.is_active = TRUE
        AND owner.email_verified = TRUE
        AND owner.onboarding_completed = TRUE`
    : '';
  const publicOwnerJoin = publicOnly ? 'JOIN users owner ON owner.id = b.user_id' : '';
  const { rows: restaurants } = await pool.query(
    `SELECT fr.id, fr.display_name, fr.logo_url, fr.timezone, fr.kitchen_display_enabled
       FROM food_restaurants fr
       JOIN businesses b ON b.id = fr.business_id
       ${publicOwnerJoin}
      WHERE fr.id = $1
        AND fr.status IN ('active','paused')
        AND b.is_active = TRUE
        AND b.deleted_at IS NULL${publicGuard}`,
    [restaurantId]
  );
  const restaurant = restaurants[0];
  if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const timezone = normalizeString(restaurant.timezone, 80) || 'UTC';
  const orderParams = [restaurantId, timezone];
  const deviceLocationFilter = device?.location_id != null
    ? ` AND location_id = ANY($${orderParams.push([Number(device.location_id)])}::bigint[])`
    : '';
  const { rows } = await pool.query(
    `SELECT queue_number, status, table_label, fulfillment_type, promised_at, updated_at
       FROM food_orders
      WHERE restaurant_id = $1
        AND (created_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
        AND status IN ('received','accepted','preparing','ready')
        -- F-04: fire-on-pay tickets stay invisible to the kitchen until
        -- the first payment fires them (kitchen_ticket_fired_at set).
        AND kitchen_ticket_fired_at IS NOT NULL
        ${deviceLocationFilter}
      ORDER BY queue_number ASC`,
    orderParams
  );
  const preparingRows = rows.filter((row) => row.status !== 'ready');
  const readyRows = rows.filter((row) => row.status === 'ready');
  const toEntry = (row) => ({
    queueNumber: row.queue_number,
    queue_number: row.queue_number,
    status: row.status,
    guestLabel: queueGuestLabel(row),
    fulfillmentType: row.fulfillment_type,
    fulfillment_type: row.fulfillment_type,
    promisedAt: row.promised_at,
    promised_at: row.promised_at,
    updatedAt: row.updated_at,
    updated_at: row.updated_at,
  });
  return {
    restaurant,
    preparing: preparingRows.map((row) => row.queue_number),
    ready: readyRows.map((row) => row.queue_number),
    preparingEntries: preparingRows.map(toEntry),
    readyEntries: readyRows.map(toEntry),
    serverTime: new Date().toISOString(),
    nextPollAfterMs: rows.length ? 2000 : 5000,
    contract: device ? deviceRouteContract(device, { restaurantId }) : null,
    device: device ? publicDevice(device) : null,
  };
}

function normalizeDisplaySettings(value) {
  const source = safeJson(value, {});
  const settings = {
    boardTitle: normalizeString(source.boardTitle ?? source.board_title, 120),
    theme: normalizeString(source.theme, 40),
    accentColor: normalizeString(source.accentColor ?? source.accent_color, 24),
    language: normalizeString(source.language, 32),
    showGuestNames: source.showGuestNames ?? source.show_guest_names,
    showTableLabels: source.showTableLabels ?? source.show_table_labels,
    readySound: source.readySound ?? source.ready_sound,
    pageSize: parseOptionalInteger(source.pageSize ?? source.page_size, 'pageSize', 1, 50),
    rotationSeconds: parseOptionalInteger(source.rotationSeconds ?? source.rotation_seconds, 'rotationSeconds', 5, 300),
  };
  return Object.fromEntries(
    Object.entries(settings).filter(([, setting]) => setting !== null && setting !== undefined)
  );
}

function displaySettingsFromDevice(device) {
  const config = safeJson(device?.config);
  return {
    boardTitle: config.displaySettings?.boardTitle || config.display?.boardTitle || 'Now serving',
    theme: config.displaySettings?.theme || config.display?.theme || 'light',
    accentColor: config.displaySettings?.accentColor || config.display?.accentColor || null,
    language: config.displaySettings?.language || config.display?.language || 'en',
    showGuestNames: config.displaySettings?.showGuestNames ?? config.display?.showGuestNames ?? false,
    showTableLabels: config.displaySettings?.showTableLabels ?? config.display?.showTableLabels ?? true,
    readySound: config.displaySettings?.readySound ?? config.display?.readySound ?? true,
    pageSize: config.displaySettings?.pageSize || config.display?.pageSize || 12,
    rotationSeconds: config.displaySettings?.rotationSeconds || config.display?.rotationSeconds || 12,
  };
}

async function buildDisplayStatsPayload(restaurantId, device = null, locationIds = null) {
  const { rows: [restaurant] } = await pool.query(
    `SELECT id, display_name, timezone
       FROM food_restaurants
      WHERE id = $1 AND status IN ('active','paused')`,
    [restaurantId]
  );
  if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const timezone = normalizeString(restaurant.timezone, 80) || 'UTC';
  const orderParams = [restaurantId, timezone];
  const locationFilter = locationIds?.length
    ? ` AND location_id = ANY($${orderParams.push(locationIds)}::bigint[])`
    : device?.location_id != null
      ? ` AND location_id = ANY($${orderParams.push([Number(device.location_id)])}::bigint[])`
      : '';
  const { rows: [orders] } = await pool.query(
    `SELECT
        COUNT(*) FILTER (WHERE status IN ('received','accepted','preparing','ready'))::int AS active_orders,
        COUNT(*) FILTER (WHERE status IN ('received','accepted','preparing'))::int AS preparing_orders,
        COUNT(*) FILTER (WHERE status = 'ready')::int AS ready_orders,
        COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_orders,
        COUNT(*) FILTER (WHERE order_source = 'kiosk')::int AS kiosk_orders
       FROM food_orders
      WHERE restaurant_id = $1
        AND (created_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
        ${locationFilter}`,
    orderParams
  );
  const deviceParams = [restaurantId];
  const deviceLocationFilter = locationIds?.length
    ? ` AND location_id = ANY($${deviceParams.push(locationIds)}::bigint[])`
    : device?.location_id != null
      ? ` AND location_id = ANY($${deviceParams.push([Number(device.location_id)])}::bigint[])`
      : '';
  const { rows: [devices] } = await pool.query(
    `SELECT
        COUNT(*) FILTER (WHERE app_key = 'display' AND status = 'paired')::int AS paired_displays,
        COUNT(*) FILTER (
          WHERE app_key = 'display'
            AND status = 'paired'
            AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '2 minutes')
        )::int AS stale_displays,
        MAX(last_seen_at) FILTER (WHERE app_key = 'display' AND status = 'paired') AS last_display_seen_at
       FROM restaurant_app_devices
      WHERE restaurant_id = $1${deviceLocationFilter}`,
    deviceParams
  );
  return {
    restaurant: {
      id: restaurant.id,
      display_name: restaurant.display_name,
    },
    stats: {
      activeOrders: orders?.active_orders || 0,
      preparingOrders: orders?.preparing_orders || 0,
      readyOrders: orders?.ready_orders || 0,
      completedOrders: orders?.completed_orders || 0,
      kioskOrders: orders?.kiosk_orders || 0,
      pairedDisplays: devices?.paired_displays || 0,
      staleDisplays: devices?.stale_displays || 0,
      lastDisplaySeenAt: devices?.last_display_seen_at || null,
    },
    stats_snake: {
      active_orders: orders?.active_orders || 0,
      preparing_orders: orders?.preparing_orders || 0,
      ready_orders: orders?.ready_orders || 0,
      completed_orders: orders?.completed_orders || 0,
      kiosk_orders: orders?.kiosk_orders || 0,
      paired_displays: devices?.paired_displays || 0,
      stale_displays: devices?.stale_displays || 0,
      last_display_seen_at: devices?.last_display_seen_at || null,
    },
    serverTime: new Date().toISOString(),
    contract: device ? deviceRouteContract(device, { restaurantId }) : null,
    device: device ? publicDevice(device) : null,
  };
}

exports.createDevicePairingCode = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const appKey = normalizeString(req.body.appKey || req.body.app_key, 32);
    if (!APP_KEYS.has(appKey)) throw new AppError('Validation failed', 400, 'validation_failed', { appKey: 'Unsupported app key' });
    // RC-8: a credit_kiosk can dispense cash against a Credit balance, so
    // pairing one is not a plain restaurant.manage action. Only the owner may
    // issue the code, the restaurant must be an active Credit partner, and
    // the owner must have passed Didit.
    if (appKey === 'credit_kiosk') {
      if (restaurant.effective_role !== 'owner') {
        throw new AppError('Only the restaurant owner can pair a Credit kiosk', 403, 'credit_kiosk_owner_required');
      }
      const { rows: [partner] } = await pool.query(
        `SELECT id FROM oxsteed_credit_partners WHERE restaurant_id = $1 AND status = 'active' LIMIT 1`,
        [restaurantId]
      );
      if (!partner) {
        throw new AppError('This restaurant is not an active OxSteed Credit partner', 409, 'credit_partner_not_active');
      }
      const { rows: [ownerRow] } = await pool.query('SELECT didit_status FROM users WHERE id = $1', [req.user.id]);
      if (!require('../services/helperOnboarding').isIdentityVerified(ownerRow || {})) {
        throw new AppError('Verify your identity before pairing a Credit kiosk', 403, 'identity_verification_required');
      }
    }
    const deviceName = normalizeString(req.body.deviceName || req.body.device_name, 160) || `${appKey} device`;
    const locationScope = await getLocationScope(restaurant,req.user.id);
    let locationId = parsePositiveInt(req.body.locationId ?? req.body.location_id);
    const suppliedStore = Object.hasOwn(req.body,'locationId') || Object.hasOwn(req.body,'location_id');
    if (locationScope.mode==='assigned') {
      if (!suppliedStore && locationScope.location_ids.length===1) locationId=locationScope.location_ids[0];
      assertScopedLocation(locationScope,locationId);
    }
    if (locationId) {
      const { rows: [location] } = await pool.query(
        `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND id = $2`,
        [restaurantId, locationId]
      );
      if (!location) throw new AppError('Location not found', 404, 'location_not_found');
    }
    const code = createPairingCode();
    // Audit fix (finding 40): never persist the raw pairing code. Like the
    // display flow, store only the SHA-256 hash (upper-cased, matching the
    // normalization pairDevice applies before comparing).
    const pairingCodeHash = crypto.createHash('sha256').update(code.toUpperCase()).digest('hex');
    const { rows: [device] } = await pool.query(
      `INSERT INTO restaurant_app_devices
         (restaurant_id, app_key, device_name, mode, location_id, pairing_code,
          pairing_code_hash, pairing_code_expires_at, config)
       VALUES ($1,$2,$3,$4,$5,NULL,$6,NOW() + INTERVAL '15 minutes',$7)
       RETURNING *`,
      [
        restaurantId,
        appKey,
        deviceName,
        normalizeString(req.body.mode, 64),
        locationId,
        pairingCodeHash,
        JSON.stringify(safeJson(req.body.config)),
      ]
    );
    // F-20: pairing-code issuance is audited (who/when/device), never the
    // code itself.
    await logBusinessAction(req, {
      business_id: restaurant.business_id,
      actor_role: restaurant.effective_role || null,
      action: 'restaurant.device.pairing_code.created',
      target_type: 'restaurant_app_device',
      target_id: device.id,
      after_state: {
        appKey,
        deviceName: device.device_name,
        locationId: device.location_id,
        mode: device.mode,
        pairingCodeExpiresAt: device.pairing_code_expires_at,
      },
    });
    // Return only after the existing best-effort audit attempt has settled.
    res.status(201).json({
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
      pairingCode: code,
      pairing_code: code,
      pairingCodeExpiresAt: device.pairing_code_expires_at,
      pairing_code_expires_at: device.pairing_code_expires_at,
    });
  } catch (err) {
    next(err);
  }
};

exports.pairDevice = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const code = normalizeString(req.body.pairingCode || req.body.pairing_code, 24);
    if (!code) throw new AppError('Validation failed', 400, 'validation_failed', { pairingCode: 'Pairing code is required' });
    const deviceToken = crypto.randomBytes(32).toString('base64url');
    const deviceTokenHash = crypto.createHash('sha256').update(deviceToken).digest('hex');
    // Audit fix (finding 40): match on the stored hash, never on plaintext.
    const pairingCodeHash = crypto.createHash('sha256').update(code.toUpperCase()).digest('hex');
    const { rows: [device] } = await pool.query(
      `UPDATE restaurant_app_devices
          SET status = 'paired',
              paired_at = NOW(),
              last_seen_at = NOW(),
              pairing_code = NULL,
              pairing_code_hash = NULL,
              pairing_code_expires_at = NULL,
              device_token_hash = $3,
              device_token_expires_at = NOW() + INTERVAL '90 days',
              app_version = COALESCE($4, app_version),
              platform = COALESCE($5, platform),
              updated_at = NOW()
        WHERE restaurant_id = $1
          AND pairing_code_hash = $2
          AND status = 'pending'
          AND (pairing_code_expires_at IS NULL OR pairing_code_expires_at > NOW())
        RETURNING *`,
      [
        restaurantId,
        pairingCodeHash,
        deviceTokenHash,
        normalizeString(req.body.appVersion || req.body.app_version, 80),
        normalizeString(req.body.platform, 80),
      ]
    );
    if (!device) throw new AppError('Pairing code not found', 404, 'pairing_code_not_found');
    // F-20: this route is unauthenticated (the device holds the code), so
    // the business id comes from the restaurant row, not req.user.
    const { rows: [pairedRestaurant] } = await pool.query(
      'SELECT business_id FROM food_restaurants WHERE id = $1',
      [restaurantId]
    );
    await logBusinessAction(req, {
      business_id: pairedRestaurant?.business_id || null,
      actor_role: 'device',
      action: 'restaurant.device.paired',
      target_type: 'restaurant_app_device',
      target_id: device.id,
      after_state: {
        appKey: device.app_key,
        deviceName: device.device_name,
        locationId: device.location_id,
        pairedAt: device.paired_at,
        platform: device.platform,
        appVersion: device.app_version,
      },
    });
    res.json({
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
      deviceToken,
      device_token: deviceToken,
    });
  } catch (err) {
    next(err);
  }
};

exports.rotateDeviceToken = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const deviceScope=await assertScopedResource(restaurant,req.user.id,'restaurant_app_devices',deviceId);
    if (!deviceId) throw new AppError('Device is required', 400, 'invalid_device_scope');
    const { rows: [priorDevice] } = await pool.query(
      `SELECT device_token_expires_at FROM restaurant_app_devices
        WHERE id = $1 AND restaurant_id = $2`,
      [deviceId, restaurantId]
    );
    const deviceToken = crypto.randomBytes(32).toString('base64url');
    const deviceTokenHash = crypto.createHash('sha256').update(deviceToken).digest('hex');
    const { rows: [device] } = await pool.query(
      `UPDATE restaurant_app_devices
          SET device_token_hash = $3,
              device_token_expires_at = NOW() + INTERVAL '90 days',
              updated_at = NOW()
        WHERE id = $1 AND restaurant_id = $2 AND status = 'paired'
          AND ($4::bigint[] IS NULL OR location_id=ANY($4::bigint[]))
        RETURNING *`,
      [deviceId, restaurantId, deviceTokenHash,deviceScope.mode==='assigned'?deviceScope.location_ids:null]
    );
    if (!device) throw new AppError('Paired device not found', 404, 'device_not_found');
    // F-20: token rotation is audited with before/after expiry; the token
    // itself is never written to the audit log.
    await logBusinessAction(req, {
      business_id: restaurant.business_id,
      actor_role: restaurant.effective_role || null,
      action: 'restaurant.device.token_rotated',
      target_type: 'restaurant_app_device',
      target_id: device.id,
      before_state: { deviceTokenExpiresAt: priorDevice?.device_token_expires_at || null },
      after_state: { deviceTokenExpiresAt: device.device_token_expires_at },
    });
    res.json({
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
      deviceToken,
      device_token: deviceToken,
      deviceTokenExpiresAt: device.device_token_expires_at,
      device_token_expires_at: device.device_token_expires_at,
    });
  } catch (err) {
    next(err);
  }
};

exports.deviceHeartbeat = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId || req.body.deviceId || req.body.device_id);
    const authedDevice = await requireDeviceCredential(req, restaurantId, deviceId);
    // Audit fix (finding 34): device bearer tokens are not bound to any
    // client property. Record the observed network identity on every
    // heartbeat and log when it changes mid-token-life — the tell of a
    // token exfiltrated from a TV's localStorage or printer-bridge config.
    // Detection only; a change never blocks the heartbeat (fail open on
    // detection, since IPs legitimately rotate on DHCP/mobile networks).
    const observedIpHash = hashIP(req.ip || req.headers['x-forwarded-for'] || 'unknown');
    const observedPlatform = normalizeString(req.body.platform, 80);
    if (authedDevice.last_seen_ip_hash && authedDevice.last_seen_ip_hash !== observedIpHash) {
      logger.warn('device_token_ip_anomaly', {
        deviceId, restaurantId, appKey: authedDevice.app_key,
      });
    }
    if (authedDevice.last_seen_platform && observedPlatform
        && authedDevice.last_seen_platform !== observedPlatform) {
      logger.warn('device_token_platform_anomaly', {
        deviceId, restaurantId, appKey: authedDevice.app_key,
      });
    }
    const clientConfigVersion = parsePositiveInt(req.body.configVersion || req.body.config_version, 0) || 0;
    const kitchenCursor = parsePositiveInt(
      req.body.kitchenCursor || req.body.kitchen_cursor || req.body.lastKitchenEventId || req.body.last_kitchen_event_id,
      null
    );
    const syncStatus = normalizeString(req.body.syncStatus || req.body.sync_status, 24);
    if (syncStatus && !DEVICE_SYNC_STATUSES.has(syncStatus)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { syncStatus: 'Unsupported sync status' });
    }
    const { rows: [device] } = await pool.query(
      `UPDATE restaurant_app_devices
          SET last_seen_at = NOW(),
              telemetry = CASE WHEN $1::jsonb IS NULL THEN telemetry ELSE telemetry || $1::jsonb END,
              last_kitchen_event_id = CASE
                WHEN $2::bigint IS NULL OR app_key <> 'kitchen' THEN last_kitchen_event_id
                ELSE GREATEST(
                  last_kitchen_event_id,
                  LEAST($2, COALESCE((
                    SELECT MAX(e.id)
                      FROM restaurant_kitchen_events e
                     WHERE e.restaurant_id = $8
                  ), 0))
                )
              END,
              last_sync_at = CASE WHEN $2::bigint IS NOT NULL THEN NOW() ELSE last_sync_at END,
              sync_status = COALESCE($3, sync_status),
              sync_error = CASE
                WHEN $3 = 'healthy' THEN NULL
                WHEN $4::text IS NOT NULL THEN $4::text
                ELSE sync_error
              END,
              app_version = COALESCE($5, app_version),
              platform = COALESCE($6, platform),
              last_seen_ip_hash = $9,
              last_seen_platform = COALESCE($6, last_seen_platform),
              updated_at = NOW()
        WHERE id = $7 AND restaurant_id = $8 AND status = 'paired'
        RETURNING *`,
      [
        req.body.telemetry ? JSON.stringify(safeJson(req.body.telemetry)) : null,
        kitchenCursor,
        syncStatus,
        normalizeString(req.body.syncError || req.body.sync_error, 1000),
        normalizeString(req.body.appVersion || req.body.app_version, 80),
        normalizeString(req.body.platform, 80),
        deviceId,
        restaurantId,
        observedIpHash,
      ]
    );
    if (!device) throw new AppError('Device credential is missing or invalid', 401, 'invalid_device_credential');
    if(req.body.screenCursor!==undefined){
      const cursor=Number(req.body.screenCursor),applied=Number(req.body.appliedConfigVersion),pending=Number(req.body.pendingOperations||0);
      if(!Number.isSafeInteger(cursor)||cursor<0||!Number.isSafeInteger(applied)||applied<0||!Number.isSafeInteger(pending)||pending<0)throw new AppError('Invalid sync telemetry',400,'validation_failed');
      const {rows:[telemetry]}=await pool.query(`UPDATE restaurant_app_devices SET screen_cursor=LEAST($3,COALESCE((SELECT revision FROM restaurant_screen_streams WHERE restaurant_id=$2),0)),applied_config_version=LEAST(config_version,GREATEST(applied_config_version,$4)),pending_operations=$5,last_sync_at=CASE WHEN $6 THEN NOW() ELSE last_sync_at END WHERE id=$1 AND restaurant_id=$2 AND status='paired' RETURNING *`,[deviceId,restaurantId,cursor,applied,Math.min(pending,10000),req.body.syncStatus==='healthy']);
      Object.assign(device,telemetry);
    }
    res.json({
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
      configChanged: Number(device.config_version || 1) > clientConfigVersion,
      config_changed: Number(device.config_version || 1) > clientConfigVersion,
      nextHeartbeatAfterMs: 30000,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.getDeviceRuntimeConfig = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    await requireDeviceCredential(req, restaurantId, deviceId);
    const { rows: [device] } = await pool.query(
      `SELECT d.*,
              row_to_json(l.*) AS location,
              jsonb_build_object(
                'id', fr.id,
                'display_name', fr.display_name,
                'status', fr.status,
                'fulfillment_modes', fr.fulfillment_modes,
                'accepts_online_orders', fr.accepts_online_orders,
                'accepts_in_store_orders', fr.accepts_in_store_orders,
                'kitchen_display_enabled', fr.kitchen_display_enabled,
                'prep_time_min', fr.prep_time_min,
                'currency_code', fr.currency_code,
                'timezone', fr.timezone
              ) AS restaurant
         FROM restaurant_app_devices d
         JOIN food_restaurants fr ON fr.id = d.restaurant_id
         LEFT JOIN restaurant_locations l
           ON l.id = d.location_id AND l.restaurant_id = d.restaurant_id
        WHERE d.restaurant_id = $1 AND d.id = $2 AND d.status = 'paired'`,
      [restaurantId, deviceId]
    );
    if (!device) throw new AppError('Device not found', 404, 'device_not_found');
    res.json({
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.updateDeviceConfig = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    await assertScopedResource(restaurant,req.user.id,'restaurant_app_devices',deviceId);
    const locationScope = await getLocationScope(restaurant,req.user.id);
    let locationId = parsePositiveInt(req.body.locationId ?? req.body.location_id);
    const suppliedStore = Object.hasOwn(req.body,'locationId') || Object.hasOwn(req.body,'location_id');
    if (suppliedStore) assertScopedLocation(locationScope,locationId);
    if (locationId) {
      const { rows: [location] } = await pool.query(
        `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND id = $2`,
        [restaurantId, locationId]
      );
      if (!location) throw new AppError('Location not found', 404, 'location_not_found');
    }
    const status = normalizeString(req.body.status, 24);
    if (status && !DEVICE_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported device status' });
    }
    const hasConfig = req.body.config && typeof req.body.config === 'object' && !Array.isArray(req.body.config);
    const replaceConfig = asBool(req.body.replaceConfig || req.body.replace_config, false);
    // F-20: snapshot before the update so the audit row carries before/after.
    const { rows: [priorDeviceConfig] } = await pool.query(
      `SELECT device_name, mode, location_id, status, config, config_version
         FROM restaurant_app_devices
        WHERE restaurant_id = $1 AND id = $2`,
      [restaurantId, deviceId]
    );
    // F-26: status goes through the canonical device registry writer.
    if (status && status !== priorDeviceConfig?.status) {
      await withTransaction(pool, (client) => require('../services/unifiedDeviceService').setAppDeviceStatus(client, {
        restaurantId, appDeviceId: deviceId, status, actorUserId: req.user.id,
        allowedLocationIds: locationScope.mode === 'assigned' ? locationScope.location_ids : null,
      }));
    }
    const { rows: [device] } = await pool.query(
      `UPDATE restaurant_app_devices
          SET device_name = COALESCE($1, device_name),
              mode = COALESCE($2, mode),
              location_id = CASE WHEN $9 THEN $3 ELSE location_id END,
              status = COALESCE($4, status),
              config = CASE
                WHEN $5::jsonb IS NULL THEN config
                WHEN $6 = TRUE THEN $5::jsonb
                ELSE config || $5::jsonb
              END,
              config_version = config_version + 1,
              updated_at = NOW()
        WHERE restaurant_id = $7 AND id = $8
          AND ($10::bigint[] IS NULL OR location_id=ANY($10::bigint[]))
        RETURNING *`,
      [
        normalizeString(req.body.deviceName || req.body.device_name, 160),
        normalizeString(req.body.mode, 64),
        locationId,
        null,
        hasConfig ? JSON.stringify(safeJson(req.body.config)) : null,
        replaceConfig,
        restaurantId,
        deviceId,
        suppliedStore,
        locationScope.mode==='assigned'?locationScope.location_ids:null,
      ]
    );
    if (!device) throw new AppError('Device not found', 404, 'device_not_found');
    await logBusinessAction(req, {
      business_id: restaurant.business_id,
      actor_role: restaurant.effective_role || null,
      action: 'restaurant.device.config_updated',
      target_type: 'restaurant_app_device',
      target_id: device.id,
      before_state: priorDeviceConfig ? {
        deviceName: priorDeviceConfig.device_name,
        mode: priorDeviceConfig.mode,
        locationId: priorDeviceConfig.location_id,
        status: priorDeviceConfig.status,
        configVersion: priorDeviceConfig.config_version,
      } : null,
      after_state: {
        deviceName: device.device_name,
        mode: device.mode,
        locationId: device.location_id,
        status: device.status,
        configVersion: device.config_version,
      },
    });
    res.json({ device: publicDevice(device), contract: deviceRouteContract(device, { restaurantId }) });
  } catch (err) {
    next(err);
  }
};

exports.getDeviceConfig = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const deviceScope=await assertScopedResource(restaurant,req.user.id,'restaurant_app_devices',deviceId);
    const { rows: [device] } = await pool.query(
      `SELECT d.*,
              row_to_json(l.*) AS location,
              jsonb_build_object(
                'id', fr.id,
                'display_name', fr.display_name,
                'status', fr.status,
                'fulfillment_modes', fr.fulfillment_modes,
                'accepts_online_orders', fr.accepts_online_orders,
                'accepts_in_store_orders', fr.accepts_in_store_orders,
                'kitchen_display_enabled', fr.kitchen_display_enabled,
                'prep_time_min', fr.prep_time_min,
                'currency_code', fr.currency_code,
                'timezone', fr.timezone
              ) AS restaurant
         FROM restaurant_app_devices d
         JOIN food_restaurants fr ON fr.id = d.restaurant_id
         LEFT JOIN restaurant_locations l
           ON l.id = d.location_id AND l.restaurant_id = d.restaurant_id
        WHERE d.restaurant_id = $1 AND d.id = $2
          AND ($3::bigint[] IS NULL OR d.location_id=ANY($3::bigint[]))`,
      [restaurantId, deviceId,deviceScope.mode==='assigned'?deviceScope.location_ids:null]
    );
    if (!device) throw new AppError('Device not found', 404, 'device_not_found');
    res.json({ device: publicDevice(device), contract: deviceRouteContract(device, { restaurantId }) });
  } catch (err) {
    next(err);
  }
};

// F-26: expose one read model for the device fleet while legacy display
// pairing tokens and managed-screen credentials remain valid during the
// migration.  Callers can render one fleet view without knowing which
// credential store owns a device.
exports.listRestaurantDevices = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const scoped = locationScope.mode === 'assigned';
    const locationFilter = scoped ? ' AND location_id = ANY($2::bigint[])' : '';
    const queryParams = scoped ? [restaurantId, locationScope.location_ids] : [restaurantId];
    const [{ rows: appDevices }, { rows: displayPairings }] = await Promise.all([
      pool.query(
        `SELECT id, restaurant_id, app_key, device_name, mode, location_id,
                status, config, last_seen_at, created_at, updated_at,
                paired_at, device_token_expires_at, config_version
           FROM restaurant_app_devices
          WHERE restaurant_id = $1${locationFilter}
          ORDER BY updated_at DESC, id DESC`,
        queryParams
      ),
      pool.query(
        `SELECT id, restaurant_id, location_id, label, device_role, paired_at,
                last_seen_at, pairing_token_expires_at, created_at
           FROM display_pairings
          WHERE restaurant_id = $1${locationFilter}
          ORDER BY created_at DESC, id DESC`,
        queryParams
      ),
    ]);
    const devices = [
      ...appDevices.map((device) => ({
        ...publicDevice(device),
        canonicalId: `app:${device.id}`,
        source: 'restaurant_app_devices',
        capabilities: [device.app_key],
      })),
      ...displayPairings.map((pairing) => ({
        id: Number(pairing.id),
        canonicalId: `display:${pairing.id}`,
        source: 'display_pairings',
        restaurantId: Number(pairing.restaurant_id),
        locationId: pairing.location_id == null ? null : Number(pairing.location_id),
        deviceName: pairing.label || `Display ${pairing.id}`,
        appKey: 'display',
        deviceRole: pairing.device_role || DEFAULT_DISPLAY_DEVICE_ROLE,
        status: pairing.paired_at ? 'paired' : 'pending',
        pairedAt: pairing.paired_at,
        lastSeenAt: pairing.last_seen_at,
        tokenExpiresAt: pairing.pairing_token_expires_at || null,
        createdAt: pairing.created_at,
        capabilities: [pairing.device_role || DEFAULT_DISPLAY_DEVICE_ROLE],
      })),
    ];
    res.json({
      version: 1,
      devices,
      sources: ['restaurant_app_devices', 'display_pairings'],
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.getDeviceQueueBoard = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const device = await requireDeviceCredential(req, restaurantId, deviceId);
    assertDeviceApp(device, 'display');
    const payload = await buildQueueBoardPayload(restaurantId, device);
    res.json(payload);
  } catch (err) {
    next(err);
  }
};

exports.getPublicDisplayQueueBoard = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const payload = await buildQueueBoardPayload(restaurantId, null, { publicOnly: true });
    res.json(payload);
  } catch (err) {
    next(err);
  }
};

exports.getDisplayStats = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const device = deviceId ? await requireDeviceCredential(req, restaurantId, deviceId) : null;
    if (device) assertDeviceApp(device, 'display');
    let locationIds = null;
    if (!device) {
      if (!req.user?.id) throw new AppError('Authentication required', 401, 'authentication_required');
      const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
      const locationScope = await getLocationScope(restaurant, req.user.id);
      if (locationScope.mode === 'assigned') locationIds = locationScope.location_ids;
    }
    res.json(await buildDisplayStatsPayload(restaurantId, device, locationIds));
  } catch (err) {
    next(err);
  }
};

exports.getDeviceDisplaySettings = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const device = await requireDeviceCredential(req, restaurantId, deviceId);
    assertDeviceApp(device, 'display');
    res.json({
      settings: displaySettingsFromDevice(device),
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.updateDeviceDisplaySettings = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const existing = await requireDeviceCredential(req, restaurantId, deviceId);
    assertDeviceApp(existing, 'display');
    const settings = normalizeDisplaySettings(req.body.settings || req.body.displaySettings || req.body.display_settings || req.body);
    const { rows: [device] } = await pool.query(
      `UPDATE restaurant_app_devices
          SET config = config || jsonb_build_object('displaySettings', COALESCE(config->'displaySettings', '{}'::jsonb) || $1::jsonb),
              config_version = config_version + 1,
              updated_at = NOW()
        WHERE restaurant_id = $2
          AND id = $3
          AND app_key = 'display'
          AND status = 'paired'
        RETURNING *`,
      [JSON.stringify(settings), restaurantId, deviceId]
    );
    if (!device) throw new AppError('Device not found', 404, 'device_not_found');
    res.json({
      settings: displaySettingsFromDevice(device),
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
    });
  } catch (err) {
    next(err);
  }
};

exports.reportDeviceIssue = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    const device = await requireDeviceCredential(req, restaurantId, deviceId);
    const description = normalizeString(req.body.description || req.body.message || req.body.details, 5000);
    if (!description) {
      throw new AppError('Validation failed', 400, 'validation_failed', { description: 'Description is required' });
    }
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed');
    }
    const { rows: [restaurant] } = await pool.query(
      `SELECT id, display_name, business_id
         FROM food_restaurants
        WHERE id = $1`,
      [restaurantId]
    );
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const ticket = await withTransaction(pool, async (client) => createSupportCase(client, {
      name: normalizeString(req.body.contactName || req.body.contact_name, 160) || `${restaurant.display_name} device`,
      email: normalizeString(req.body.contactEmail || req.body.contact_email, 255) || 'support@oxsteed.com',
      subject: normalizeString(req.body.subject, 240) || `Restaurant device issue: ${restaurant.display_name}`,
      category: 'technical',
      priority: normalizeString(req.body.priority, 20) || 'normal',
      metadata: {
        source: 'restaurant_device',
        restaurantId,
        businessId: restaurant.business_id,
        deviceId,
        appKey: device.app_key,
        deviceName: device.device_name,
        mode: device.mode || null,
        appVersion: req.body.appVersion || req.body.app_version || device.app_version || null,
        platform: req.body.platform || device.platform || null,
      },
      message: description,
      clientRequestId,
      clientMessageId: clientRequestId,
    }), 'restaurant_device_report_issue');
    if (!ticket.replayed) {
      scheduleSupportMessageNotifications({
        ticketId: ticket.id,
        messageId: ticket.messageId,
        body: description,
        title: 'New restaurant device issue',
      });
    }
    const publicTicket = { ...ticket };
    delete publicTicket.messageId;
    res.status(ticket.replayed ? 200 : 201).json({
      ticket: publicTicket,
      supportTicket: publicTicket,
      message: 'Device issue reported.',
      idempotent: Boolean(ticket.replayed),
    });
  } catch (err) {
    next(err);
  }
};

async function requireOpenPosShift(client, restaurantId, shiftId, userId, canManage, locationScope = null) {
  if (!shiftId) throw new AppError('An open POS shift is required', 409, 'open_pos_shift_required');
  const params = [shiftId, restaurantId];
  const locationFilter = locationScope?.mode === 'assigned'
    ? ` AND location_id = ANY($${params.push(locationScope.location_ids)}::bigint[])`
    : '';
  const { rows: [shift] } = await client.query(
    `SELECT * FROM restaurant_pos_shifts
      WHERE id = $1 AND restaurant_id = $2 AND status = 'open'${locationFilter} FOR UPDATE`,
    params
  );
  if (!shift) throw new AppError('Open POS shift not found', 409, 'open_pos_shift_required');
  if (!canManage && String(shift.staff_user_id) !== String(userId)) {
    throw new AppError('This POS shift belongs to another staff member', 403, 'pos_shift_not_owned');
  }
  return shift;
}

exports.openShift = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    // S-07: opening a cash drawer is a POS capability, not a side effect
    // of membership. Representatives and support agents hold restaurant
    // access but no pos.use, and previously could open a drawer in their
    // own name.
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage']);
    const canManagePos = await hasRestaurantPermission(restaurant, req.user.id, 'pos.manage');
    const staffUserId = req.body.staffUserId || req.body.staff_user_id || req.user.id;
    if (!canManagePos && String(staffUserId) !== String(req.user.id)) {
      throw new AppError('Only a manager can open a shift for another staff member', 403, 'forbidden');
    }
    try {
      await requireRestaurantAccess(staffUserId, restaurantId);
    } catch (err) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        staffUserId: 'Staff member must be active at this restaurant',
      });
    }
    // F-02 phase 1: a drawer belongs to a store. The request's device
    // (explicit device id, or the acting staff session's device) pins it;
    // otherwise the restaurant's primary location.
    const shiftActingStaff = await resolveActingStaff(req, restaurantId);
    const shiftDeviceId = parsePositiveInt(req.body.deviceId || req.body.device_id)
      || shiftActingStaff?.deviceId
      || null;
    const shiftDeviceLocationId = shiftDeviceId
      ? await restaurantLocationService.deviceLocationId(pool, { restaurantId, deviceId: shiftDeviceId })
      : null;
    const shiftLocationId = await restaurantLocationService.resolveLocationId(pool, {
      restaurantId,
      requestedLocationId: parsePositiveInt(req.body.locationId || req.body.location_id),
      deviceLocationId: shiftDeviceLocationId,
    });
    if (locationScope.mode === 'assigned'
      && (!shiftLocationId || !locationScope.location_ids.includes(Number(shiftLocationId)))) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    const { rows: [shift] } = await pool.query(
      `INSERT INTO restaurant_pos_shifts
         (restaurant_id, staff_user_id, staff_label, drawer_name, opening_cash_cents, metadata, location_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (restaurant_id, staff_user_id)
         WHERE status = 'open' AND staff_user_id IS NOT NULL
       DO NOTHING
       RETURNING *`,
      [
        restaurantId,
        staffUserId,
        normalizeString(req.body.staffLabel || req.body.staff_label, 160),
        normalizeString(req.body.drawerName || req.body.drawer_name, 120),
        parseCents(req.body.openingCashCents ?? req.body.opening_cash_cents, 'openingCashCents'),
        { ...safeJson(req.body.metadata), currencyCode: normalizeCurrency(restaurant.currency_code) || null },
        shiftLocationId,
      ]
    );
    if (!shift) throw new AppError('Staff member already has an open POS shift', 409, 'pos_shift_already_open');
    res.status(201).json({ shift });
  } catch (err) {
    next(err);
  }
};

exports.closeShift = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const canManagePos = await hasRestaurantPermission(restaurant, req.user.id, 'pos.manage');
    const shiftId = parsePositiveInt(req.params.shiftId);
    const closingCashCents = parseCents(req.body.closingCashCents ?? req.body.closing_cash_cents, 'closingCashCents');
    const result = await withTransaction(pool, async (client) => {
      const shiftParams = [shiftId, restaurantId, req.user.id, canManagePos];
      const shiftLocationFilter = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${shiftParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [currentShift] } = await client.query(
        `SELECT * FROM restaurant_pos_shifts
          WHERE id = $1 AND restaurant_id = $2 AND status = 'open'
            AND (staff_user_id = $3 OR $4 = TRUE)
            ${shiftLocationFilter}
          FOR UPDATE`,
        shiftParams
      );
      if (!currentShift) throw new AppError('Open shift not found', 404, 'shift_not_found');

      const { rows: [summary] } = await client.query(
        `SELECT COALESCE(SUM(p.amount_cents) FILTER (
                        WHERE p.payment_type = 'cash' AND p.status IN ('recorded','captured')
                      ), 0)::int AS cash_payments_cents,
                COALESCE(SUM(p.amount_cents) FILTER (
                        WHERE p.payment_type <> 'refund' AND p.status IN ('recorded','captured')
                      ), 0)::int AS settled_payments_cents,
                COALESCE(SUM(p.amount_cents) FILTER (
                        WHERE p.payment_type = 'refund' AND p.status IN ('recorded','captured','refunded')
                      ), 0)::int AS refunds_cents,
                COUNT(*) FILTER (WHERE p.status = 'pending')::int AS pending_payments,
                COUNT(DISTINCT p.food_order_id) FILTER (
                  WHERE p.payment_type <> 'refund' AND p.status IN ('recorded','captured')
                )::int AS paid_order_count,
                COALESCE((
                  SELECT SUM(de.amount_cents)
                    FROM restaurant_pos_drawer_events de
                   WHERE de.shift_id = $1
                     AND de.event_type = 'cash_in'
                ), 0)::int AS drawer_cash_in_cents,
                COALESCE((
                  SELECT SUM(de.amount_cents)
                    FROM restaurant_pos_drawer_events de
                   WHERE de.shift_id = $1
                     AND de.event_type IN ('cash_out','cash_drop','payout')
                ), 0)::int AS drawer_cash_out_cents,
                -- Cash that left the drawer as refunds: refunds linked to a cash
                -- payment via metadata->>'originalPaymentId', plus generic
                -- ledger refunds on orders whose settled payments were cash
                -- (capped at the cash paid per order).
                COALESCE((
                  SELECT SUM(
                           CASE
                             WHEN op.payment_type = 'cash' THEN p.amount_cents
                             WHEN p.metadata->>'originalPaymentId' IS NULL
                               THEN LEAST(p.amount_cents, cashpaid.cash_paid_cents)
                             ELSE 0
                           END
                         )
                    FROM restaurant_pos_payments p
                    LEFT JOIN restaurant_pos_payments op
                      ON op.id::text = p.metadata->>'originalPaymentId'
                    LEFT JOIN LATERAL (
                      SELECT COALESCE(SUM(q.amount_cents), 0)::int AS cash_paid_cents
                        FROM restaurant_pos_payments q
                       WHERE q.food_order_id = p.food_order_id
                         AND q.payment_type = 'cash'
                         AND q.status IN ('recorded','captured')
                    ) cashpaid ON TRUE
                   WHERE p.shift_id = $1
                     AND p.payment_type = 'refund'
                     AND p.status IN ('recorded','captured','refunded')
                     AND (op.payment_type = 'cash'
                          OR (p.metadata->>'originalPaymentId' IS NULL
                              AND cashpaid.cash_paid_cents > 0))
                ), 0)::int AS cash_refunds_cents
           FROM restaurant_pos_payments p
          WHERE p.shift_id = $1`,
        [shiftId]
      );
      if (Number(summary.pending_payments || 0) > 0) {
        throw new AppError('Resolve pending POS payments before closing this shift', 409, 'shift_has_pending_payments', {
          pendingPayments: Number(summary.pending_payments),
        });
      }

      const expectedCashCents = Number(currentShift.opening_cash_cents || 0)
        + Number(summary.cash_payments_cents || 0)
        + Number(summary.drawer_cash_in_cents || 0)
        - Number(summary.drawer_cash_out_cents || 0)
        // Cash refunds reduce the drawer; they were previously ignored, which
        // inflated the expected cash and produced phantom over/short gaps.
        - Number(summary.cash_refunds_cents || 0);
      const cashOverShortCents = closingCashCents - expectedCashCents;
      const closeSummary = {
        ...safeJson(req.body.metadata),
        // Open-drawer currency is server-owned, not a closing-form override.
        currencyCode: currentShift.metadata?.currencyCode || null,
        expectedCashCents,
        closingCashCents,
        cashOverShortCents,
        cashRefundsCents: Number(summary.cash_refunds_cents || 0),
        settledPaymentsCents: Number(summary.settled_payments_cents || 0),
        refundsCents: Number(summary.refunds_cents || 0),
        paidOrderCount: Number(summary.paid_order_count || 0),
        closedBy: req.user.id,
      };
      const { rows: [shift] } = await client.query(
        `UPDATE restaurant_pos_shifts
            SET status = 'closed',
                closing_cash_cents = $1,
                closed_at = NOW(),
                metadata = metadata || $2::jsonb
          WHERE id = $3 AND restaurant_id = $4
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($5::bigint[])' : ''}
          RETURNING *`,
        [closingCashCents, JSON.stringify(closeSummary), shiftId, restaurantId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      return { shift, summary: closeSummary };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.listShifts = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { locationFilter, scopedParams } = locationScopeQueryHelpers(locationScope);
    const limit = Math.min(parsePositiveInt(req.query.limit, 50), 100);
    const { rows: shifts } = await pool.query(
      `SELECT s.*,
              (s.staff_user_id = $3) AS is_mine,
              COALESCE((
                SELECT SUM(p.amount_cents)
                  FROM restaurant_pos_payments p
                 WHERE p.shift_id = s.id
                   AND p.payment_type <> 'refund'
                   AND p.status IN ('recorded','captured')
              ), 0)::int AS payments_cents,
              -- These are already-counted historical corrections; never fold
              -- them into the original drawer payment/variance figures.
              COALESCE((
                SELECT SUM(c.amount_cents)
                  FROM restaurant_pos_late_cash_corrections c
                 WHERE c.restaurant_id = s.restaurant_id AND c.shift_id = s.id
              ), 0)::int AS late_cash_correction_cents,
              (
                SELECT COUNT(*) FROM restaurant_pos_late_cash_corrections c
                 WHERE c.restaurant_id = s.restaurant_id AND c.shift_id = s.id
              )::int AS late_cash_correction_count,
              COALESCE((
                SELECT SUM(p.amount_cents)
                  FROM restaurant_pos_payments p
                 WHERE p.shift_id = s.id
                   AND p.payment_type = 'refund'
                   AND p.status IN ('recorded','captured','refunded')
              ), 0)::int AS refunds_cents,
              COALESCE((
                SELECT SUM(de.amount_cents)
                  FROM restaurant_pos_drawer_events de
                 WHERE de.shift_id = s.id
                   AND de.event_type = 'cash_in'
              ), 0)::int AS drawer_cash_in_cents,
              COALESCE((
                SELECT SUM(de.amount_cents)
                  FROM restaurant_pos_drawer_events de
                 WHERE de.shift_id = s.id
                   AND de.event_type IN ('cash_out','cash_drop','payout')
              ), 0)::int AS drawer_cash_out_cents,
              (
                SELECT de.amount_cents
                  FROM restaurant_pos_drawer_events de
                 WHERE de.shift_id = s.id
                   AND de.event_type = 'drawer_count'
                 ORDER BY de.created_at DESC, de.id DESC
                 LIMIT 1
              ) AS latest_drawer_count_cents
         FROM restaurant_pos_shifts s
        WHERE s.restaurant_id = $1
          ${locationFilter('s', 4)}
        ORDER BY s.opened_at DESC
        LIMIT $2`,
      scopedParams([restaurantId, limit, req.user.id])
    );
    res.json({ shifts });
  } catch (err) {
    next(err);
  }
};

exports.listPosOrders = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    // POS surfaces require pos.use, not just membership.
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage', 'orders.manage']);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const limit = Math.min(parsePositiveInt(req.query.limit, 50), 100);
    const ticketState = normalizeString(req.query.ticketState || req.query.ticket_state, 24);
    const status = normalizeString(req.query.status, 32);
    const params = [restaurantId, limit];
    const filters = [
      'fo.restaurant_id = $1',
      "fo.order_source IN ('counter','kiosk','tablet')",
    ];
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      filters.push(`fo.location_id = ANY($${params.length}::bigint[])`);
    }
    if (ticketState) {
      if (!POS_TICKET_STATES.has(ticketState)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { ticketState: 'Unsupported ticket state' });
      }
      params.push(ticketState);
      filters.push(`fo.pos_ticket_state = $${params.length}`);
    }
    if (status) {
      params.push(status);
      filters.push(`fo.status = $${params.length}`);
    }
    const { rows: orders } = await pool.query(
      `SELECT fo.*,
              COALESCE(json_agg(json_build_object(
                'id', foi.id,
                'menuItemId', foi.menu_item_id,
                'itemName', foi.item_name,
                'quantity', foi.quantity,
                'unitPriceCents', foi.unit_price_cents,
                'modifierTotalCents', foi.modifier_total_cents,
                'lineTotalCents', foi.line_total_cents,
                'courseNumber', foi.course_number,
                'seatNumber', foi.seat_number,
                'kitchenStatus', foi.kitchen_status,
                'stationLabel', foi.station_label,
                'specialInstructions', foi.special_instructions,
                'modifiers', COALESCE((SELECT json_agg(m.modifier_name ORDER BY m.id)
                                         FROM food_order_item_modifiers m
                                        WHERE m.order_item_id = foi.id), '[]'::json)
              ) ORDER BY foi.course_number, foi.id) FILTER (WHERE foi.id IS NOT NULL), '[]') AS items
         FROM food_orders fo
         LEFT JOIN food_order_items foi ON foi.order_id = fo.id
        WHERE ${filters.join(' AND ')}
        GROUP BY fo.id
        ORDER BY fo.updated_at DESC, fo.created_at DESC
        LIMIT $2`,
      params
    );
    res.json({ orders });
  } catch (err) {
    next(err);
  }
};

// Read-only cash replay proof: a manager must never discard an unresolved
// local sale based on a guessed order or a generic "already exists" error.
exports.lookupOfflineCashReceipt = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage', 'orders.manage']);
    const scope = await getLocationScope(restaurant, req.user.id);
    const paymentKey = normalizeString(req.body.paymentKey, 120);
    const clientOrderId = normalizeString(req.body.clientOrderId, 120) || null;
    const orderId = parsePositiveInt(req.body.orderId) || null;
    const shiftId = parsePositiveInt(req.body.shiftId) || null;
    if (!paymentKey || !/^pos-payment:[A-Za-z0-9_-]{1,100}$/.test(paymentKey) || (!clientOrderId && !orderId) || !shiftId) {
      throw new AppError('Incomplete offline cash receipt identity', 400, 'validation_failed');
    }
    const {rows:[receipt]} = await pool.query(
      `SELECT p.id AS payment_id, p.food_order_id AS order_id, p.location_id, p.amount_cents, p.status,
              p.created_by, fo.client_order_id
         FROM restaurant_pos_payments p
         JOIN food_orders fo ON fo.id=p.food_order_id AND fo.restaurant_id=p.restaurant_id
        WHERE p.restaurant_id=$1 AND p.idempotency_key=$2 AND p.payment_type='cash'
          AND ($3::bigint IS NULL OR fo.id=$3) AND ($4::text IS NULL OR fo.client_order_id=$4)
          AND p.shift_id=$5 AND p.status IN ('recorded','captured') AND p.amount_cents=fo.total_cents
        LIMIT 1`, [restaurantId,paymentKey,orderId,clientOrderId,shiftId]);
    if (!receipt) return res.json({ verified:false });
    assertScopedLocation(scope, Number(receipt.location_id));
    if (String(receipt.created_by) !== String(req.user.id)) {
      await assertRestaurantPermission(restaurant, req.user.id, ['pos.manage']);
    }
    return res.json({verified:true, orderId:receipt.order_id, paymentId:receipt.payment_id, amountCents:receipt.amount_cents});
  } catch (error) { next(error); }
};

// Manager-only closed-drawer review and audited settlement. The preview
// never posts a payment; the confirm route rechecks all evidence under locks.
async function lateCashContext(req) {
  if (req.impersonatedBy || req.isImpersonated) throw new AppError('Impersonated payments are prohibited',403,'impersonation_forbidden');
  const restaurantId=parsePositiveInt(req.params.restaurantId);
  const restaurant=await requireRestaurantAccess(req.user.id,restaurantId);
  await assertRestaurantPermission(restaurant,req.user.id,['pos.manage']);
  const locationScope=await getLocationScope(restaurant,req.user.id);
  return {restaurantId,restaurant,locationScope,managerId:String(req.user.id)};
}
exports.previewOfflineCashCorrection=async(req,res,next)=>{
  try {
    const ctx=await lateCashContext(req);
    res.set('Cache-Control','no-store').json(await withTransaction(pool,client=>require('../services/restaurantLateCashCorrection').preview(client,ctx,req.body),'pos_late_cash_preview'));
  }catch(error){next(error);}
};
exports.confirmOfflineCashCorrection=async(req,res,next)=>{
  try {
    const ctx=await lateCashContext(req);
    const result=await withTransaction(pool,async client=>{
      const result=await require('../services/restaurantLateCashCorrection').correct(client,ctx,req.body);
      if(!result.replayed) await logBusinessAction(req,{
        business_id:ctx.restaurant.business_id,actor_role:ctx.restaurant.effective_role,
        action:'restaurant.pos.late_cash_corrected',target_type:'pos_late_cash_correction',
        target_id:result.correction.correctionId,
        metadata:{locationId:result.correction.locationId,shiftId:result.correction.shiftId,
          orderId:result.correction.orderId,paymentId:result.correction.paymentId,
          amountCents:result.correction.amountCents,currencyCode:result.correction.currencyCode,
          reasonCode:result.correction.reasonCode,alreadyCounted:true},
        client,throwOnError:true,
      });
      return result;
    },'pos_late_cash_correct');
    res.set('Cache-Control','no-store').status(result.replayed?200:201).json(result);
  }catch(error){next(error);}
};
exports.holdOfflineCashForReview=async(req,res,next)=>{
  try {
    const ctx=await lateCashContext(req);
    const hold=await withTransaction(pool,async client=>{
      const result=await require('../services/restaurantLateCashCorrection').reviewHold(client,ctx,req.body);
      await logBusinessAction(req,{business_id:ctx.restaurant.business_id,actor_role:ctx.restaurant.effective_role,
        action:'restaurant.pos.offline_cash_held',target_type:'food_order',target_id:result.orderId,
        metadata:{locationId:result.locationId,shiftId:result.shiftId,amountCents:result.amountCents,currencyCode:result.currencyCode,
          originalActorId:result.originalActorId,reasonCode:'closed_drawer_pending_reconciliation'},
        client,throwOnError:true});
      return result;
    },'pos_late_cash_hold');
    res.set('Cache-Control','no-store').json({hold});
  }catch(error){next(error);}
};
exports.listOfflineCashCorrections=async(req,res,next)=>{
  try{
    const ctx=await lateCashContext(req);
    const limit=Math.min(parsePositiveInt(req.query.limit,50),100);
    const offset=parsePositiveInt(req.query.offset,0);
    const rows=await require('../services/restaurantLateCashCorrection').list(pool,ctx,limit,offset);
    res.set('Cache-Control','no-store').json({corrections:rows,limit,offset});
  }catch(error){next(error);}
};

exports.listHeldTickets = async (req, res, next) => {
  req.query.ticketState = 'held';
  return exports.listPosOrders(req, res, next);
};

exports.listDrawerEvents = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage', 'orders.manage']);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { locationFilter, scopedParams } = locationScopeQueryHelpers(locationScope);
    const shiftId = parsePositiveInt(req.params.shiftId);
    const limit = Math.min(parsePositiveInt(req.query.limit, 100), 200);
    const { rows: events } = await pool.query(
      `SELECT de.*
         FROM restaurant_pos_drawer_events de
         JOIN restaurant_pos_shifts s ON s.id = de.shift_id
        WHERE de.restaurant_id = $1
          AND de.shift_id = $2
          AND s.restaurant_id = $1
          ${locationFilter('de', 4)}
        ORDER BY de.created_at DESC, de.id DESC
        LIMIT $3`,
      scopedParams([restaurantId, shiftId, limit])
    );
    res.json({ events });
  } catch (err) {
    next(err);
  }
};

exports.recordDrawerEvent = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage', 'orders.manage']);
    const canManagePos = await hasRestaurantPermission(restaurant, req.user.id, 'pos.manage');
    const shiftId = parsePositiveInt(req.params.shiftId);
    const eventType = normalizeString(req.body.eventType || req.body.event_type, 32);
    if (!POS_DRAWER_EVENT_TYPES.has(eventType)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { eventType: 'Unsupported drawer event type' });
    }
    const amountCents = parseCents(req.body.amountCents ?? req.body.amount_cents, 'amountCents');
    const actingStaff = await resolveActingStaff(req, restaurantId);
    // S-07: cash leaving the drawer without a sale (payout, cash-out) and
    // opening it without a transaction (no-sale) need a manager-PIN
    // approval above the restaurant's thresholds. The approval row is
    // written on the same transaction as the event and linked to it, so
    // a refused or rolled-back event leaves no orphan approval.
    const approvalAction = eventType === 'payout'
      ? 'payout'
      : eventType === 'cash_out'
        ? 'cash_out'
        : eventType === 'no_sale'
          ? 'no_sale'
          : null;
    const result = await withTransaction(pool, async (client) => {
      let approval = null;
      if (approvalAction) {
        approval = await consumeManagerApproval({
          client,
          restaurant,
          req,
          action: approvalAction,
          amountCents,
          shiftId,
          actingStaff,
        });
      }
      const metadata = {
        ...safeJson(req.body.metadata),
        ...(approval ? { approvalId: approval.id } : {}),
      };
      const { rows: [event] } = await client.query(
         `WITH checked_shift AS (
           SELECT id
             FROM restaurant_pos_shifts
            WHERE id = $1
              AND restaurant_id = $2
              AND status = 'open'
              AND (staff_user_id = $9 OR $10 = TRUE)
              ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($12::bigint[])' : ''}
         )
         INSERT INTO restaurant_pos_drawer_events
           (restaurant_id, shift_id, event_type, amount_cents, reason, note, metadata, created_by, acting_staff_user_id)
         SELECT $2, id, $3, $4, $5, $6, $7::jsonb, $8, $11
           FROM checked_shift
         RETURNING *`,
        [
          shiftId,
          restaurantId,
          eventType,
          amountCents,
          normalizeString(req.body.reason, 160),
          normalizeString(req.body.note, 1000),
          JSON.stringify(metadata),
          req.user.id,
          req.user.id,
          canManagePos,
          actingStaff?.staffUserId || null,
          ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : []),
        ]
      );
      if (!event) throw new AppError('Shift not found', 404, 'shift_not_found');
      if (approval) {
        await linkApproval(client, approval.id, { drawerEventId: event.id });
        approval.status = 'consumed';
        approval.drawer_event_id = event.id;
      }
      return { event, approval };
    });
    broadcastRestaurant(restaurant, 'food:pos:drawer:event', { event: result.event });
    res.status(201).json({
      event: result.event,
      ...(result.approval ? { approval: result.approval } : {}),
    });
  } catch (err) {
    next(err);
  }
};

exports.createPosOrder = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage', 'orders.manage']);
    const canManagePos = await hasRestaurantPermission(restaurant, req.user.id, 'pos.manage');
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!items.length) throw new AppError('Validation failed', 400, 'validation_failed', { items: 'At least one item is required' });
    const source = normalizeString(req.body.orderSource || req.body.order_source, 24) || 'counter';
    if (!ORDER_SOURCES.has(source)) throw new AppError('Validation failed', 400, 'validation_failed', { orderSource: 'Unsupported POS order source' });
    const fulfillment = normalizeString(req.body.fulfillmentType || req.body.fulfillment_type, 24) || 'pickup';
    if (!FULFILLMENT.has(fulfillment)) throw new AppError('Validation failed', 400, 'validation_failed', { fulfillmentType: 'Unsupported fulfillment type' });
    const shiftId = parsePositiveInt(req.body.shiftId || req.body.shift_id);
    if (source !== 'kiosk' && !shiftId) {
      throw new AppError('Counter and tablet orders require an open POS shift', 409, 'open_pos_shift_required');
    }
    const paymentContract = normalizeRestaurantPaymentMode(
      req.body.paymentMode || req.body.payment_mode,
      'pay_at_restaurant'
    );
    // F-04: one stable id per checkout attempt. A retry of the pay flow
    // resends it and replays on the order the first attempt created
    // (enforced by the partial unique index from migration 942).
    const clientOrderId = normalizeString(req.body.clientOrderId || req.body.client_order_id, 120) || null;
    // S-06: the staff member who unlocked this terminal, when a staff
    // sub-session is attached to the request.
    const actingStaff = await resolveActingStaff(req, restaurantId);

    const result = await withTransaction(pool, async (client) => {
      const openShift = shiftId
        ? await requireOpenPosShift(client, restaurantId, shiftId, req.user.id, canManagePos, locationScope)
        : null;
      const posDeviceLocationId = actingStaff?.deviceId
        ? await restaurantLocationService.deviceLocationId(client, { restaurantId, deviceId: actingStaff.deviceId })
        : null;
      const requestedStore = storeMenu.pinnedLocation(req.body.locationId ?? req.body.location_id, openShift?.location_id);
      let pinnedStore = storeMenu.pinnedLocation(requestedStore, posDeviceLocationId);
      if (locationScope.mode === 'assigned') {
        if (!pinnedStore && locationScope.location_ids.length === 1) pinnedStore = locationScope.location_ids[0];
        if (!pinnedStore || !locationScope.location_ids.includes(Number(pinnedStore))) {
          throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
        }
      }
      // Read WITHOUT the row lock (F-18). This SELECT used to take
      // FOR UPDATE, which held the restaurant row across the external
      // routing call below (and every other POS order for the restaurant
      // queued behind it). In this flow the lock guarded only the
      // MAX(queue_number) allocation, which now comes from the atomic
      // per-day counter, so no lock is needed here at all.
      const { rows: [restaurantRow] } = await client.query(
        `SELECT * FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      );
      if (!restaurantRow || restaurantRow.status !== 'active' || !restaurantRow.accepts_in_store_orders) {
        throw new AppError('Restaurant is not accepting in-store orders', 409, 'restaurant_not_accepting_orders');
      }
      if (clientOrderId) {
        const { rows: [existingOrder] } = await client.query(
          `SELECT * FROM food_orders WHERE restaurant_id = $1 AND client_order_id = $2`,
          [restaurantId, clientOrderId]
        );
        if (existingOrder) {
          storeMenu.pinnedLocation(existingOrder.location_id, pinnedStore);
          return { order: existingOrder, printerJobs: [], runnerTask: null, replayed: true };
        }
      }
      // F-12: onboarding could persist an empty fulfillment_modes array,
      // which rejected every POS order. Treat empty like the schema
      // default set so a fresh restaurant's first dine-in order works.
      const fulfillmentModes = Array.isArray(restaurantRow.fulfillment_modes)
        && restaurantRow.fulfillment_modes.length
        ? restaurantRow.fulfillment_modes
        : ['pickup', 'dine_in', 'kiosk'];
      if (!fulfillmentModes.includes(fulfillment)) {
        throw new AppError('This fulfillment mode is not available', 409, 'fulfillment_mode_unavailable');
      }
      // F-02 phase 1: stamp the store this ticket belongs to (explicit
      // request, else the acting terminal's store, else primary) and run
      // daypart checks in that store's timezone. The queue counter is
      // per store since migration 952, keyed on the resolved location.
      const posLocation = await restaurantLocationService.resolveLocationRow(client, {
        restaurantId,
        requestedLocationId: pinnedStore,
        deviceLocationId: posDeviceLocationId,
      });
      storeMenu.assertLocation(posLocation, null);
      storeMenu.useStoreDetails(restaurantRow, posLocation);
      const posLocationId = posLocation ? Number(posLocation.id) : null;
      // D-2313: an explicit in_store channel pause stops new POS
      // tickets at this store (legacy manual pause never did).
      await assertChannelAccepting(client, {
        restaurant: restaurantRow,
        locationId: posLocationId,
        location: posLocation || null,
        channel: 'in_store',
        inTransaction: true,
      });
      const posTimezone = posLocation?.timezone || restaurantRow.timezone;
      // F-04: per-store fire-on-pay setting (store column, else the
      // restaurant-level kitchenFireMode settings key, else on_send).
      // In on_pay mode the order is created with kitchen_ticket_fired_at
      // NULL: no printer jobs are enqueued and the KDS board hides the
      // ticket until the first payment reconciles.
      const kitchenFireMode = resolveKitchenFireMode({
        locationRow: posLocation,
        restaurantSettings: restaurantRow.settings,
      });
      const fireKitchenOnCreate = kitchenFireMode !== 'on_pay';
      const ids = items.map((item) => parsePositiveInt(item.menuItemId || item.menu_item_id)).filter(Boolean);
      const { rows: menuRows } = await client.query(
        `SELECT fmi.id, fmi.name, fmi.price_cents, fmi.currency_code, fmi.is_available,
                fmi.manual_available, fmi.inventory_available, fmi.inventory_availability_state,
                fmi.availability_schedule, fmi.tax_rate_bps, fmi.tax_exempt, fmi.tax_category,
                ${storeMenu.overrideSql('fmi', '$3')},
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
          WHERE fmi.restaurant_id = $1
            AND fmi.id = ANY($2::bigint[])
            AND fmi.publication_status = 'published'
            AND fmi.archived_at IS NULL`,
        [restaurantId, ids, posLocationId]
      );
      const menu = new Map(menuRows.map((row) => [Number(row.id), storeMenu.applyOverride(row)]));
      const normalized = items.map((line, index) => {
        const item = menu.get(parsePositiveInt(line.menuItemId || line.menu_item_id));
        if (!item || item.is_available === false) {
          throw new AppError('Validation failed', 400, 'validation_failed', { [`items.${index}.menuItemId`]: 'Menu item is unavailable' });
        }
        // F-11: POS orders are immediate, so dayparts are enforced at the
        // current time in the store's timezone, same as online orders.
        if (!isItemAvailableAt(item, new Date(), posTimezone)) {
          throw new AppError('Validation failed', 400, 'validation_failed', { [`items.${index}.menuItemId`]: 'Menu item is not available at this time of day' });
        }
        const quantity = Math.min(parsePositiveInt(line.quantity, 1), 99);
        const requestedUnitPrice = line.unitPriceCents ?? line.unit_price_cents;
        const unitPrice = parseCents(requestedUnitPrice, 'unitPriceCents', Number(item.price_cents));
        if (requestedUnitPrice !== undefined
          && unitPrice !== Number(item.price_cents)
          && !canManagePos) {
          throw new AppError('Only a manager can override menu prices', 403, 'price_override_forbidden');
        }
        const modifiers = resolveOrderItemModifiers(item, line, index);
        const modifierTotal = Math.max(0, modifiers.reduce((sum, modifier) => sum + Number(modifier.price_delta_cents || 0), 0));
        const requestedCourse = line.courseNumber ?? line.course_number;
        const courseNumber = requestedCourse === undefined || requestedCourse === null || requestedCourse === ''
          ? 1
          : parsePositiveInt(requestedCourse);
        if (!courseNumber || courseNumber > 20) {
          throw new AppError('Validation failed', 400, 'validation_failed', { [`items.${index}.courseNumber`]: 'Must be between 1 and 20' });
        }
        const requestedSeat = line.seatNumber ?? line.seat_number;
        const seatNumber = requestedSeat === undefined || requestedSeat === null || requestedSeat === ''
          ? null
          : parsePositiveInt(requestedSeat);
        if (requestedSeat !== undefined && requestedSeat !== null && requestedSeat !== '' && (!seatNumber || seatNumber > 99)) {
          throw new AppError('Validation failed', 400, 'validation_failed', { [`items.${index}.seatNumber`]: 'Must be between 1 and 99' });
        }
        return {
          item,
          quantity,
          unitPrice,
          modifiers,
          modifierTotal,
          lineTotal: (unitPrice + modifierTotal) * quantity,
          courseNumber,
          seatNumber,
          stationLabel: normalizeString(line.stationLabel || line.station_label, 80),
          specialInstructions: normalizeString(line.specialInstructions || line.special_instructions, 500),
        };
      });
      const subtotal = normalized.reduce((sum, line) => sum + line.lineTotal, 0);
      const tip = parseCents(req.body.tipCents ?? req.body.tip_cents, 'tipCents');
      // Cap tips at 100% of the subtotal, never more than $500 (same rule as
      // customer orders in foodController.parseTipCents). The old
      // Math.max(...) made the cap "whichever is higher", so any ticket could
      // carry a $500 tip.
      const maxTip = Math.min(Math.max(0, subtotal), POS_TIP_ABSOLUTE_MAX_CENTS);
      if (tip > maxTip) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          tipCents: `Must not exceed ${maxTip} cents`,
        });
      }
      // F-15: when the request names one of the restaurant's discount
      // definitions, the definition path computes and (S-07) approves
      // the discount; legacy fields are ignored for that request. With
      // no definition id the legacy global-code path runs unchanged.
      const discountDefinitionId = parsePositiveInt(req.body.discountDefinitionId || req.body.discount_definition_id);
      let discount;
      let discountLines;
      let discountApproval = null;
      if (discountDefinitionId) {
        ({ discountCents: discount, discountLines, approval: discountApproval } = await resolveDefinitionDiscount({
          client,
          restaurant,
          req,
          restaurantId,
          subtotal,
          definitionId: discountDefinitionId,
          shiftId,
          locationId: pinnedStore,
          actingStaff,
        }));
      } else {
        ({ discountCents: discount, discountLines } = normalizeDiscountLines(req.body, subtotal, {
          allowManual: canManagePos,
        }));
      }
      const taxableSubtotal = Math.max(0, subtotal - discount);
      const taxRateBps = Math.max(0, Math.min(10000, Number(restaurantRow.tax_rate_bps || 0)));
      const serviceFeeBps = Math.max(0, Math.min(10000, Number(restaurantRow.service_fee_bps || 0)));
      const serviceFeeCents = Math.round(taxableSubtotal * serviceFeeBps / 10000);
      // F-19: tax-exempt orders are a money-relevant override: managers
      // only, with a recorded reason. Everyone else gets the historical
      // refusal, unchanged.
      const taxExempt = req.body.taxExempt === true || req.body.tax_exempt === true;
      const taxExemptReason = normalizeString(
        req.body.taxExemptReason || req.body.tax_exempt_reason, 160
      );
      if (taxExempt) {
        // Tax-exempt is a money-relevant override: restaurant managers only.
        // Cashiers (pos.manage without restaurant.manage) are refused.
        const canMarkTaxExempt = await hasRestaurantPermission(restaurant, req.user.id, 'restaurant.manage');
        if (!canMarkTaxExempt) {
          throw new AppError('Only a manager can mark an order tax-exempt', 403, 'tax_exempt_forbidden');
        }
        if (!taxExemptReason) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            taxExemptReason: 'A reason is required for tax-exempt orders',
          });
        }
      }
      // F-19: chain-grade tax: per-store rules, VAT/GST inclusive mode,
      // fee taxability flags, per-item rates. The applied rules are
      // snapshotted on the order so later edits never rewrite history.
      const taxPolicy = await resolveStoreTaxPolicyForOrder(client, {
        restaurantId,
        locationRow: posLocation,
        restaurantRow,
      });
      let deliveryAddress = null;
      let deliveryFeeCents = 0;
      if (fulfillment === 'delivery') {
        const rawAddress = safeJson(req.body.deliveryAddress || req.body.delivery_address, null);
        const line1 = normalizeString(rawAddress?.line1 || rawAddress?.addressLine1 || rawAddress?.street, 255);
        const city = normalizeString(rawAddress?.city, 120);
        if (!line1 || !city) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            deliveryAddress: 'Delivery street and city are required',
          });
        }
        const lat = rawAddress.lat === undefined && rawAddress.latitude === undefined
          ? null
          : parseFiniteNumber(rawAddress.lat ?? rawAddress.latitude, 'deliveryLatitude');
        const lng = rawAddress.lng === undefined && rawAddress.longitude === undefined
          ? null
          : parseFiniteNumber(rawAddress.lng ?? rawAddress.longitude, 'deliveryLongitude');
        if (lat !== null && (lat < -90 || lat > 90)) {
          throw new AppError('Validation failed', 400, 'validation_failed', { deliveryLatitude: 'Must be between -90 and 90' });
        }
        if (lng !== null && (lng < -180 || lng > 180)) {
          throw new AppError('Validation failed', 400, 'validation_failed', { deliveryLongitude: 'Must be between -180 and 180' });
        }
        deliveryAddress = {
          line1,
          line2: normalizeString(rawAddress.line2 || rawAddress.addressLine2, 255),
          city,
          state: normalizeString(rawAddress.state, 120),
          zip: normalizeString(rawAddress.zip || rawAddress.postalCode, 40),
          instructions: normalizeString(rawAddress.instructions, 1000),
          lat,
          lng,
        };
        const deliveryRadiusMeters = resolveDeliveryRadiusMeters(restaurantRow);
        if (deliveryRadiusMeters) {
          if (![restaurantRow.latitude, restaurantRow.longitude, lat, lng]
            .every((coordinate) => Number.isFinite(Number(coordinate)))) {
            throw new AppError('Delivery coordinates are required to verify the delivery area', 400, 'delivery_coordinates_required');
          }
          const routedDelivery = await calculateGeoRoute({
            origin: [Number(restaurantRow.longitude), Number(restaurantRow.latitude)],
            destination: [Number(lng), Number(lat)],
            travelMode: 'Car',
          });
          const deliveryDistanceMeters = Number.isFinite(Number(routedDelivery?.distanceMeters))
            ? Number(routedDelivery.distanceMeters)
            : geoDistanceMeters(
              Number(restaurantRow.latitude),
              Number(restaurantRow.longitude),
              Number(lat),
              Number(lng)
            );
          if (deliveryDistanceMeters > deliveryRadiusMeters) {
            throw new AppError('Delivery address is outside this restaurant\'s delivery area', 409, 'outside_delivery_area', {
              deliveryDistanceMeters: Math.round(deliveryDistanceMeters),
              deliveryRadiusMeters,
            });
          }
          deliveryAddress.distanceMeters = Math.round(deliveryDistanceMeters);
        }
        deliveryFeeCents = resolveDeliveryFeeCents(restaurantRow);
      }
      // F-19: the tax is computed after every fee is known so taxable fees
      // (service/delivery, per the store's flags) price into the total.
      const orderTax = computeOrderTax({
        lines: normalized.map((line) => ({
          menuItemId: line.item.id,
          lineTotalCents: line.lineTotal,
          taxRateBps: line.item.tax_rate_bps,
          taxCategory: line.item.tax_category || null,
          taxExempt: line.item.tax_exempt === true,
        })),
        discountCents: discount,
        policy: taxPolicy,
        serviceFeeCents,
        deliveryFeeCents,
        taxExempt,
        taxExemptReason,
      });
      const tax = orderTax.totalTaxCents;
      // F-19: in tax-inclusive (VAT/GST) mode the tax is extracted from
      // prices, never added; in exclusive mode item + taxable-fee taxes
      // are added on top.
      const total = orderTotalWithTax({
        taxableSubtotalCents: taxableSubtotal,
        tipCents: tip,
        serviceFeeCents,
        deliveryFeeCents,
        tax: orderTax,
      });
      const queueNumber = await nextQueueNumber(client, restaurantId, posTimezone, new Date(), posLocationId);
      // Phase 6 (gap 13): a POS ticket may name a real table. The table must
      // belong to this restaurant and to the store the ticket is pinned to.
      const posTable = await resolvePosTable(client, {
        restaurantId,
        locationId: posLocationId,
        tableId: req.body.tableId ?? req.body.table_id,
        covers: req.body.covers ?? req.body.coversCount ?? req.body.covers_count ?? req.body.partySize ?? req.body.party_size,
        walkIn: req.body.walkIn ?? req.body.walk_in,
        orderId: null,
      });
      const tableLabel = normalizeString(
        req.body.tableLabel || req.body.table_label || req.body.tableName || req.body.table_name,
        80
      ) || (posTable.table ? normalizeString(posTable.table.name, 80) : null);
      const requestedPaymentStatus = normalizeString(req.body.paymentStatus || req.body.payment_status, 24);
      if (requestedPaymentStatus && requestedPaymentStatus !== 'unpaid') {
        throw new AppError(
          'POS orders become paid only after a payment transaction is recorded',
          409,
          'payment_transaction_required'
        );
      }
      const paymentStatus = 'unpaid';
      const metadata = {
        // HIGH2: server-owned counters/stamps never come from the client.
        ...stripReservedFoodOrderMetadata(safeJson(req.body.metadata)),
        pos: true,
        shiftId,
        posCreatedByUserId: String(req.user.id),
        clientOrderId,
        paymentMode: paymentContract.legacy,
        payment_mode: paymentContract.legacy,
        restaurantPaymentMode: paymentContract.canonical,
        paymentContract: paymentContractMetadata(paymentContract, {
          source: 'pos_order_create',
          initialPaymentStatus: paymentStatus,
        }),
        kitchenFireMode,
        ...(discountLines.length ? { posDiscounts: discountLines } : {}),
        ...(deliveryAddress ? { deliveryAddress, deliveryFeeCents } : {}),
        pricing: { taxRateBps, serviceFeeBps, taxCents: tax, serviceFeeCents, deliveryFeeCents, taxMode: orderTax.snapshot.mode },
      };
      const { rows: [order] } = await client.query(
        `INSERT INTO food_orders
           (restaurant_id, business_id, customer_id, guest_name, guest_phone, guest_email,
            order_source, fulfillment_type, payment_status, subtotal_cents, tax_cents,
            service_fee_cents, delivery_fee_cents, tax_rate_bps, service_fee_bps,
            tip_cents, discount_cents, total_cents, currency_code, table_label, table_id, covers,
            queue_number, promised_at, notes, metadata, client_order_id, acting_staff_user_id, location_id,
            kitchen_ticket_fired_at, tax_exempt, tax_exempt_reason, tax_rule_snapshot, platform_fee_cents)
         VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,NOW() + ($23 || ' minutes')::interval,$24,$25,$26,$27,$28,
            ${fireKitchenOnCreate ? 'NOW()' : 'NULL'},$29,$30,$31,0)
         RETURNING *`,
        [
          restaurantId,
          restaurantRow.business_id,
          normalizeString(req.body.guestName || req.body.guest_name, 140),
          normalizeString(req.body.guestPhone || req.body.guest_phone, 40),
          normalizeString(req.body.guestEmail || req.body.guest_email, 255),
          source,
          fulfillment,
          paymentStatus,
          subtotal,
          tax,
          serviceFeeCents,
          deliveryFeeCents,
          taxRateBps,
          serviceFeeBps,
          tip,
          discount,
          total,
          restaurantRow.currency_code || 'USD',
          // F-13: the web POS sends table_name; accept every spelling.
          // Phase 6: when a real table was resolved, its name is the label
          // unless the caller sent an explicit one.
          tableLabel,
          posTable.tableId,
          posTable.covers,
          queueNumber,
          restaurantRow.prep_time_min || 15,
          normalizeString(req.body.notes, 1000),
          metadata,
          clientOrderId,
          actingStaff?.staffUserId || null,
          posLocationId,
          taxExempt,
          taxExempt ? taxExemptReason : null,
          JSON.stringify(orderTax.snapshot),
        ]
      );
      if (discountApproval) {
        // S-07: link the manager approval to the order it authorized (the
        // approvals row was written before the order existed, inside this
        // same transaction). Audit fix (finding 39): linkApproval also
        // transitions the row to 'consumed'.
        await linkApproval(client, discountApproval.id, { foodOrderId: order.id });
      }
      const createdOrderItems = [];
      for (const line of normalized) {
        const { rows: [orderItem] } = await client.query(
          `INSERT INTO food_order_items
             (order_id, menu_item_id, item_name, quantity, unit_price_cents, modifier_total_cents, line_total_cents, special_instructions, course_number, seat_number, station_label)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           RETURNING id`,
          [
            order.id,
            line.item.id,
            line.item.name,
            line.quantity,
            line.unitPrice,
            line.modifierTotal,
            line.lineTotal,
            line.specialInstructions,
            line.courseNumber,
            line.seatNumber,
            normalizeString(line.stationLabel, 80),
          ]
        );
        createdOrderItems.push({
          id: orderItem.id,
          menuItemId: line.item.id,
          quantity: line.quantity,
          // Phase 6 (gap 14): modifier selections deplete inventory through
          // their own mappings (extra chicken depletes chicken).
          modifiers: line.modifiers.map((modifier) => ({ modifierId: modifier.id })),
        });
        for (const modifier of line.modifiers) {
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
        orderId: order.id,
        orderItems: createdOrderItems,
        locationId: order.location_id,
      });
      // F-04: in fire-on-pay mode the kitchen ticket stays unfired until
      // the first payment reconciles (see reconcilePosOrderPayment); the
      // printer-job idempotency key makes a later fire exactly-once.
      const printerJobs = fireKitchenOnCreate
        ? await enqueueKitchenPrinterJobs(client, {
          restaurantId,
          orderId: order.id,
          createdBy: req.user.id,
        })
        : [];
      const runnerTask = await createPosDeliveryRunnerTask(client, order, deliveryAddress, req.user.id);
      if (shiftId) {
        await insertPosReceiptAudit(client, {
          restaurantId,
          order,
          eventType: 'order_created',
          channel: 'Counter',
          createdBy: req.user.id,
          metadata: {
            shiftId,
            orderSource: source,
            fulfillmentType: fulfillment,
            paymentContract: paymentContractMetadata(paymentContract),
          },
          actingStaffUserId: actingStaff?.staffUserId || null,
          idempotencyKey: clientOrderId
            ? `pos-order-created:${restaurantId}:${clientOrderId}`
            : null,
        });
      }
      return { order, printerJobs, runnerTask, kitchenFireMode };
    });
    // F-04: a replayed checkout returns the original order with 200 and
    // does not re-fire the creation broadcast. In fire-on-pay mode the
    // creation broadcast is deferred until the kitchen ticket actually
    // fires (on first payment), so the KDS never sees an unpaid ticket.
    if (!result.replayed && result.kitchenFireMode !== 'on_pay') {
      broadcastRestaurant(restaurant, 'food:order:created', result);
    }
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.updatePosTicket = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const canManageRestaurant = await hasRestaurantPermission(restaurant, req.user.id, 'restaurant.manage');
    const ticketState = normalizeString(req.body.ticketState || req.body.ticket_state, 24);
    if (!POS_TICKET_STATES.has(ticketState)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { ticketState: 'Unsupported ticket state' });
    }
    // Voiding erases what the customer owes: owner/manager only. Hold and
    // reopen are non-money ticket routing, but F-31: membership alone no
    // longer suffices; the caller needs pos.use (or orders.manage), which
    // representative and support-agent memberships do not hold.
    // S-07: a non-manager can void when a manager approves with their PIN
    // on this device (approvalPin in the body) plus a void reason code;
    // without a PIN the historical manager-only refusal is unchanged.
    const actingStaff = await resolveActingStaff(req, restaurantId);
    let voidApprovalRequested = false;
    if (ticketState === 'voided') {
      const approvalPin = normalizeString(
        req.body.approvalPin || req.body.approval_pin || req.body.managerPin || req.body.manager_pin,
        12
      );
      // S-07 + S-08: a non-manager with a manager approval PIN voids via
      // the approval, consumed inside the write transaction. Everyone
      // else (owners and managers included, so a deny override on
      // restaurant.manage actually closes this gate) must hold
      // restaurant.manage through the unified resolver.
      if (approvalPin && !canManageRestaurant) {
        voidApprovalRequested = true;
      } else {
        await assertManage(restaurant, req.user.id);
      }
    } else {
      await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'orders.manage']);
    }
    if (ticketState === 'refunded') {
      throw new AppError(
        'Refund the original payment through the POS payment endpoint',
        409,
        'refund_requires_payment_transaction'
      );
    }
    if (ticketState === 'closed') {
      throw new AppError('Tickets close automatically after payment', 409, 'payment_transaction_required');
    }
    const allowedCurrentStates = ticketState === 'held'
      ? ['open']
      : ticketState === 'open'
        ? ['open', 'held']
        : ['open', 'held'];
    if (ticketState === 'voided') {
      const { rows: [paymentTotals] } = await pool.query(
        `SELECT COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type <> 'refund' AND status IN ('recorded','captured')
                      ), 0)::int
                  - COALESCE(SUM(amount_cents) FILTER (
                        WHERE payment_type = 'refund' AND status IN ('recorded','captured','refunded')
                      ), 0)::int AS net_paid_cents
           FROM restaurant_pos_payments
          WHERE restaurant_id = $1 AND food_order_id = $2
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}`,
        locationScope.mode === 'assigned'
          ? [restaurantId, orderId, locationScope.location_ids]
          : [restaurantId, orderId]
      );
      if (Number(paymentTotals.net_paid_cents || 0) > 0) {
        throw new AppError(
          'Paid tickets must be refunded before they can be voided',
          409,
          'paid_ticket_requires_refund'
        );
      }
    }
    const status = ticketState === 'voided' ? 'cancelled' : ticketState === 'refunded' ? 'refunded' : null;
    const paymentStatus = ticketState === 'refunded' ? 'refunded' : null;
    const voidReasonCode = ticketState === 'voided'
      ? normalizeString(req.body.reasonCode || req.body.reason_code, 60)
      : null;
    if (voidReasonCode && !POS_VOID_REASON_CODES.has(voidReasonCode)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { reasonCode: 'Unsupported void reason code' });
    }
    const result = await withTransaction(pool, async (client) => {
      let voidApproval = null;
      if (voidApprovalRequested) {
        const { rows: [voidOrder] } = await client.query(
          `SELECT total_cents FROM food_orders
            WHERE id = $1 AND restaurant_id = $2
              ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}`,
          locationScope.mode === 'assigned'
            ? [orderId, restaurantId, locationScope.location_ids]
            : [orderId, restaurantId]
        );
        if (!voidOrder) throw new AppError('Order not found', 404, 'order_not_found');
        voidApproval = await consumeManagerApproval({
          client,
          restaurant,
          req,
          action: 'void',
          amountCents: Number(voidOrder.total_cents || 0),
          orderId,
          actingStaff,
          reasonCodes: POS_VOID_REASON_CODES,
        });
      }
      const { rows: [order] } = await client.query(
        `UPDATE food_orders
            SET pos_ticket_state = $1,
                pos_hold_reason = CASE WHEN $1 = 'held' THEN $2 ELSE NULL END,
                status = COALESCE($3, status),
                payment_status = COALESCE($4, payment_status),
                voided_at = CASE WHEN $1 = 'voided' THEN NOW() ELSE voided_at END,
                refunded_at = CASE WHEN $1 = 'refunded' THEN NOW() ELSE refunded_at END,
                updated_at = NOW()
          WHERE id = $5 AND restaurant_id = $6
            AND pos_ticket_state = ANY($7::varchar[])
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($8::bigint[])' : ''}
            AND ($1 <> 'voided' OR (
              -- Fix7 H5: void refuses beside any money leg it cannot
              -- retire (live session, card intent, net bonus tender,
              -- settled or pending POS money); paid/comped routes to
              -- refund. The refusal is diagnosed below for its code.
              payment_status NOT IN ('paid','comped','partially_refunded','refunded')
              AND stripe_payment_intent_id IS NULL
              AND (COALESCE(metadata->>'checkoutSessionId',
                            metadata->'stripeCheckout'->>'sessionId') IS NULL
                   OR (CASE WHEN COALESCE(metadata->'stripeCheckout'->>'expiresAt', '')
                                  ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                             THEN (metadata->'stripeCheckout'->>'expiresAt')::timestamptz
                             ELSE created_at + INTERVAL '25 hours' END) <= NOW())
              AND NOT (COALESCE(bonus_paid_minor, 0) > 0
                       AND COALESCE((SELECT SUM(amount_minor - restored_minor)
                                       FROM credit_bonus_spend_allocations a
                                      WHERE a.reference_type = 'food_order'
                                        AND a.reference_id = food_orders.id::text),
                                    bonus_paid_minor) > 0)
              AND NOT EXISTS (
                SELECT 1 FROM restaurant_pos_payments p
                 WHERE p.food_order_id = food_orders.id
                   AND (p.status = 'pending'
                        OR (p.payment_type <> 'refund'
                            AND p.status IN ('recorded','captured')))
              )
            ))
          RETURNING *`,
        [
          ticketState,
          normalizeString(req.body.reason || req.body.holdReason || req.body.hold_reason, 1000),
          status,
          paymentStatus,
          orderId,
          restaurantId,
          allowedCurrentStates,
          ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : []),
        ]
      );
      if (!order) {
        if (ticketState === 'voided') {
          const { rows: [voidTarget] } = await client.query(
            'SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2',
            [orderId, restaurantId]);
          if (voidTarget) {
            assertPosVoidable(voidTarget, await loadFoodOrderPayable(client, voidTarget));
          }
        }
        throw new AppError('Ticket transition is no longer allowed', 409, 'illegal_ticket_transition');
      }
      // Phase 6 (gap 13): a ticket-state change may also (re)assign the
      // ticket to a real table, or clear it (tableId: null). Same validation
      // as order creation: the table must belong to this restaurant and to
      // the ticket's store. Covers without a table are dropped.
      const tableIdProvided = req.body.tableId !== undefined || req.body.table_id !== undefined;
      const coversProvided = req.body.covers !== undefined || req.body.coversCount !== undefined || req.body.covers_count !== undefined;
      let assignedOrder = order;
      if (tableIdProvided || coversProvided) {
        const requestedTableId = req.body.tableId ?? req.body.table_id;
        const requestedCovers = req.body.covers ?? req.body.coversCount ?? req.body.covers_count;
        let nextTableId = order.table_id;
        let nextCovers = order.covers;
        let nextTable = null;
        if (tableIdProvided) {
          if (requestedTableId === null) {
            nextTableId = null;
            nextCovers = null;
          } else {
            const resolved = await resolvePosTable(client, {
              restaurantId,
              locationId: order.location_id,
              tableId: requestedTableId,
              covers: requestedCovers ?? order.covers,
              walkIn: req.body.walkIn ?? req.body.walk_in,
              orderId: order.id,
            });
            nextTableId = resolved.tableId;
            nextTable = resolved.table;
            nextCovers = resolved.covers;
          }
        } else if (coversProvided) {
          const resolved = await resolvePosTable(client, {
            restaurantId,
            locationId: order.location_id,
            tableId: order.table_id,
            covers: requestedCovers,
            walkIn: req.body.walkIn ?? req.body.walk_in,
            orderId: order.id,
          });
          nextCovers = resolved.covers;
        }
        if (!nextTableId) nextCovers = null;
        const explicitLabel = normalizeString(
          req.body.tableLabel || req.body.table_label || req.body.tableName || req.body.table_name,
          80
        );
        const { rows: [refreshed] } = await client.query(
          `UPDATE food_orders
              SET table_id = $1,
                  covers = $2,
                  table_label = CASE WHEN $3::boolean THEN COALESCE($4, table_label) ELSE table_label END,
                  updated_at = NOW()
            WHERE id = $5 RETURNING *`,
          [
            nextTableId,
            nextCovers,
            nextTable != null,
            explicitLabel || (nextTable ? normalizeString(nextTable.name, 80) : null),
            order.id,
          ]
        );
        assignedOrder = refreshed;
      }
      if (order.status === 'cancelled') {
        await releaseInventoryForOrder(client, { restaurantId, orderId: order.id, locationId: order.location_id });
      }
      const event = await insertPosReceiptAudit(client, {
        restaurantId,
        order,
        eventType: ticketState === 'voided'
          ? 'ticket_voided'
          : ticketState === 'held'
            ? 'ticket_held'
            : 'ticket_reopened',
        channel: 'Payment update',
        createdBy: req.user.id,
        reason: normalizeString(req.body.reason || req.body.holdReason || req.body.hold_reason, 1000),
        metadata: {
          ticketState,
          previousAllowedStates: allowedCurrentStates,
          ...(voidReasonCode ? { reasonCode: voidReasonCode } : {}),
          ...(voidApproval ? { approvalId: voidApproval.id } : {}),
        },
        actingStaffUserId: actingStaff?.staffUserId || null,
        idempotencyKey: normalizeString(
          req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
          200
        ),
      });
      // Audit fix (finding 39): the void approval was written before the
      // order transition; mark it consumed now that the void completed.
      // The order link is already on the row (food_order_id at insert).
      if (voidApproval) {
        await linkApproval(client, voidApproval.id);
      }
      return { order: assignedOrder, event };
    }, 'restaurant_pos_ticket_update');
    broadcastRestaurant(restaurant, 'food:pos:ticket:updated', result);
    res.json({ order: result.order });
  } catch (err) {
    next(err);
  }
};

exports.holdPosOrder = async (req, res, next) => {
  req.body.ticketState = 'held';
  return exports.updatePosTicket(req, res, next);
};

exports.reopenPosOrder = async (req, res, next) => {
  req.body.ticketState = 'open';
  return exports.updatePosTicket(req, res, next);
};

exports.voidPosOrder = async (req, res, next) => {
  req.body.ticketState = 'voided';
  return exports.updatePosTicket(req, res, next);
};

exports.refundPosOrder = async (req, res, next) => {
  req.body.paymentType = 'refund';
  req.body.status = req.body.status || 'captured';
  return exports.recordPosPayment(req, res, next);
};

exports.splitPosOrder = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const sourceOrderId = parsePositiveInt(req.params.orderId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage', 'orders.manage']);
    const rawSplitItems = Array.isArray(req.body.items || req.body.splitItems || req.body.split_items)
      ? (req.body.items || req.body.splitItems || req.body.split_items)
      : null;
    const itemIdsInput = req.body.orderItemIds || req.body.order_item_ids || req.body.itemIds;
    let splitRequests = rawSplitItems
      ? rawSplitItems.map((entry) => ({
        id: parsePositiveInt(entry?.orderItemId || entry?.order_item_id || entry?.itemId || entry?.id),
        quantity: entry?.quantity === undefined || entry?.quantity === null || entry?.quantity === ''
          ? null
          : parsePositiveInt(entry.quantity),
      }))
      : (Array.isArray(itemIdsInput) ? itemIdsInput.map((id) => ({ id: parsePositiveInt(id), quantity: null })) : []);
    const splitAmountRaw = req.body.splitAmountCents ?? req.body.split_amount_cents;
    const splitAmountCents = splitAmountRaw === undefined || splitAmountRaw === null || splitAmountRaw === ''
      ? null
      : parsePositiveInt(splitAmountRaw);
    const evenSplitRaw = req.body.evenSplitCount ?? req.body.even_split_count;
    const evenSplitCount = evenSplitRaw === undefined || evenSplitRaw === null || evenSplitRaw === ''
      ? null
      : parsePositiveInt(evenSplitRaw);
    if (splitAmountCents && evenSplitCount) {
      throw new AppError('Validation failed', 400, 'validation_failed', { splitAmountCents: 'Choose an amount or an even split count, not both' });
    }
    if (evenSplitCount && (evenSplitCount < 2 || evenSplitCount > 10)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { evenSplitCount: 'Must be between 2 and 10' });
    }
    const automaticSplit = Boolean(splitAmountCents || evenSplitCount);
    // Seat-level split: move every line assigned to the requested seat(s) to
    // the new ticket as whole lines. Mutually exclusive with item selection
    // and automatic (amount/even) splits.
    const seatNumbersInput = req.body.seatNumbers ?? req.body.seat_numbers
      ?? req.body.seatNumber ?? req.body.seat_number;
    let seatNumbers = null;
    if (seatNumbersInput !== undefined && seatNumbersInput !== null && seatNumbersInput !== '') {
      const raw = Array.isArray(seatNumbersInput) ? seatNumbersInput : [seatNumbersInput];
      seatNumbers = [...new Set(raw.map((seat) => parsePositiveInt(seat)))];
      if (!seatNumbers.length || seatNumbers.some((seat) => !seat)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { seatNumbers: 'Each seat must be a positive integer' });
      }
    }
    if (seatNumbers && (rawSplitItems || itemIdsInput || automaticSplit)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { seatNumbers: 'Choose a seat split, an item selection, or an automatic split — not more than one' });
    }
    const seatSplit = Boolean(seatNumbers);
    if ((!splitRequests.length && !automaticSplit && !seatSplit) || splitRequests.some((entry) => !entry.id || (rawSplitItems && entry.quantity === null))) {
      throw new AppError('Validation failed', 400, 'validation_failed', { orderItemIds: 'Each split item must include a valid order item and positive quantity' });
    }
    let itemIds = splitRequests.map((entry) => entry.id);
    if (new Set(itemIds).size !== itemIds.length) {
      throw new AppError('Validation failed', 400, 'validation_failed', { orderItemIds: 'An order item may appear only once' });
    }

    const result = await withTransaction(pool, async (client) => {
      const { rows: [source] } = await client.query(
        `SELECT * FROM food_orders
          WHERE id = $1 AND restaurant_id = $2
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}
          FOR UPDATE`,
        locationScope.mode === 'assigned'
          ? [sourceOrderId, restaurantId, locationScope.location_ids]
          : [sourceOrderId, restaurantId]
      );
      if (!source) throw new AppError('Order not found', 404, 'order_not_found');
      await assertMutablePosOrders(client, restaurantId, [source], locationScope);
      if (source.fulfillment_type === 'delivery') {
        throw new AppError('Delivery tickets cannot be split', 409, 'delivery_ticket_split_not_supported');
      }
      const itemQuery = itemIds.length
        ? `SELECT *, (
             SELECT COUNT(*)::int
               FROM food_order_items all_items
              WHERE all_items.order_id = $1
           ) AS order_item_count
             FROM food_order_items
            WHERE order_id = $1 AND id = ANY($2::bigint[])`
        : `SELECT *, (
             SELECT COUNT(*)::int
               FROM food_order_items all_items
              WHERE all_items.order_id = $1
           ) AS order_item_count
             FROM food_order_items
            WHERE order_id = $1`;
      let { rows: items } = await client.query(itemQuery, itemIds.length ? [sourceOrderId, itemIds] : [sourceOrderId]);
      if (itemIds.length && items.length !== itemIds.length) {
        throw new AppError('Validation failed', 400, 'validation_failed', { orderItemIds: 'Some order items do not belong to this order' });
      }
      if (!items.length) {
        throw new AppError('Validation failed', 400, 'validation_failed', { items: 'This ticket has no order lines to split' });
      }
      if (seatSplit) {
        const seatsOnTicket = [...new Set(
          items.map((item) => Number(item.seat_number)).filter((seat) => Number.isInteger(seat) && seat > 0)
        )].sort((a, b) => a - b);
        if (!seatsOnTicket.length) {
          throw new AppError('This ticket has no seat assignments; assign seats before splitting by seat', 409, 'seat_split_unavailable');
        }
        const unknownSeats = seatNumbers.filter((seat) => !seatsOnTicket.includes(seat));
        if (unknownSeats.length) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            seatNumbers: `Seat${unknownSeats.length > 1 ? 's' : ''} ${unknownSeats.join(', ')} ${unknownSeats.length > 1 ? 'have' : 'has'} no items on this ticket`,
            seatsOnTicket,
          });
        }
        // Seat splits move whole lines: one guest's check is atomic.
        splitRequests = items
          .filter((item) => seatNumbers.includes(Number(item.seat_number)))
          .map((item) => ({ id: Number(item.id), quantity: null }));
        itemIds = splitRequests.map((entry) => entry.id);
        items = items.filter((item) => itemIds.includes(Number(item.id)));
      }
      if (!splitRequests.length && automaticSplit) {
        const targetCents = splitAmountCents || Math.floor(Number(source.subtotal_cents || 0) / evenSplitCount);
        const allocation = allocateExactSplitQuantities(items, targetCents);
        if (!allocation || !allocation.length) {
          throw new AppError('The requested split amount cannot be represented by whole item quantities', 409, 'split_amount_unavailable', { targetCents });
        }
        splitRequests = allocation;
        itemIds = allocation.map((entry) => entry.id);
        items = items.filter((item) => itemIds.includes(Number(item.id)));
      }
      const splitItems = items.map((item) => {
        const requested = splitRequests.find((entry) => entry.id === Number(item.id));
        const lineQuantity = Number(item.quantity || 1);
        const splitQuantity = requested?.quantity || lineQuantity;
        if (!Number.isInteger(splitQuantity) || splitQuantity < 1 || splitQuantity > lineQuantity) {
          throw new AppError('Validation failed', 400, 'validation_failed', { items: 'Split quantity must be between one and the line quantity' });
        }
        return { ...item, quantity: lineQuantity, splitQuantity };
      });
      const allLinesSelected = splitItems.length >= Number(items[0]?.order_item_count || 0);
      const emptiesEverySelectedLine = splitItems.every((item) => item.splitQuantity >= Number(item.quantity || 1));
      if (allLinesSelected && emptiesEverySelectedLine) {
        throw new AppError('A split must leave at least one item on the original ticket', 409, 'split_would_empty_ticket');
      }
      // A partial split carries the line price and modifier total per unit;
      // rounding is applied only to the child line, with the remainder left
      // on the source ticket so the two lines always reconcile exactly.
      const splitSubtotal = splitItems.reduce((sum, item) => (
        sum + Math.round(Number(item.line_total_cents || 0) * item.splitQuantity / Number(item.quantity || 1))
      ), 0);
      if (splitAmountCents && splitSubtotal !== splitAmountCents) {
        throw new AppError('The selected lines do not equal the requested split amount', 409, 'split_amount_mismatch', {
          requestedCents: splitAmountCents,
          calculatedCents: splitSubtotal,
        });
      }
      const splitRatio = Number(source.subtotal_cents || 0) > 0 ? splitSubtotal / Number(source.subtotal_cents) : 0;
      const childDiscount = Math.round(Number(source.discount_cents || 0) * splitRatio);
      const childTip = Math.round(Number(source.tip_cents || 0) * splitRatio);
      // Queue number for the split child ticket (F-18/F-32): the atomic
      // per-day counter replaces the MAX computation whose CTE locked the
      // restaurant row. The source order row lock above still serializes
      // splits of the same ticket.
      const { rows: [restaurantTz] } = await client.query(
        `SELECT timezone FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      );
      const queueNumber = await nextQueueNumber(client, restaurantId, restaurantTz?.timezone, new Date(), source.location_id || null);
      // A child is a new ticket, not a replay of the original checkout.
      // Copying clientOrderId violates the guest/customer retry indexes.
      // Split child inherits the ticket's presentation metadata only:
      // refund counters, top-up stamps, platform fee and tracking
      // capability stay with the source ticket, so the child's earn
      // base and refund fraction start clean (HIGH2/MED split).
      const childMetadata = {
        ...stripReservedFoodOrderMetadata(source.metadata || {}),
        splitFromOrderId: source.id,
        ...(seatSplit ? { splitSeats: seatNumbers } : {}),
      };
      const { rows: [child] } = await client.query(
        `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, guest_name, guest_phone, guest_email,
            order_source, fulfillment_type, status, payment_status, subtotal_cents, tax_cents,
            service_fee_cents, delivery_fee_cents, tax_rate_bps, service_fee_bps,
            tip_cents, discount_cents, total_cents, currency_code, table_label, table_id, covers, queue_number,
            promised_at, notes, metadata, pos_ticket_state, pos_parent_order_id, location_id,
            kitchen_ticket_fired_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'unpaid',$10,0,0,0,$11,$12,$13,$14,0,$15,$16,$17,$18,$19,$20,$21,$22,'open',$23,$24,$25)
         RETURNING *`,
        [
          restaurantId,
          source.business_id,
          source.customer_id,
          source.guest_name,
          source.guest_phone,
          source.guest_email,
          source.order_source,
          source.fulfillment_type,
          source.status,
          splitSubtotal,
          source.tax_rate_bps || 0,
          source.service_fee_bps || 0,
          childTip,
          childDiscount,
          source.currency_code,
          source.table_label,
          // Phase 6 (gap 13): a split child stays on the source ticket's table.
          source.table_id,
          source.covers,
          queueNumber,
          source.promised_at,
          normalizeString(req.body.notes, 1000) || source.notes,
          JSON.stringify(childMetadata),
          source.id,
          // F-02 phase 1: a split child stays in the source ticket's store.
          source.location_id || null,
          // Already-sent items stay visible; unpaid on-pay children wait
          // for their own payment. Splitting never reprints the original.
          source.kitchen_ticket_fired_at || null,
        ]
      );
      await client.query(
        `UPDATE food_orders
            SET tip_cents = GREATEST(0, tip_cents - $1),
                discount_cents = GREATEST(0, discount_cents - $2),
                updated_at = NOW()
          WHERE id = $3`,
        [childTip, childDiscount, sourceOrderId]
      );
      // Issued as two statements: a parameterized pg query cannot batch
      // multiple commands (the combined form always failed on a real
      // database with "cannot insert multiple commands into a prepared
      // statement", which made every split 500 — found by the F-02
      // location plumbing DB suite).
      const wholeLineItemIds = splitItems
        .filter((item) => item.splitQuantity >= Number(item.quantity || 1))
        .map((item) => item.id);
      if (wholeLineItemIds.length) {
        await client.query(
          `UPDATE food_order_items
              SET order_id = $1
            WHERE order_id = $2 AND id = ANY($3::bigint[])`,
          [child.id, sourceOrderId, wholeLineItemIds]
        );
        await client.query(
          `UPDATE restaurant_inventory_order_reservations
              SET food_order_id = $1
            WHERE restaurant_id = $2 AND food_order_item_id = ANY($3::bigint[])`,
          [child.id, restaurantId, wholeLineItemIds]
        );
      }
      for (const item of splitItems.filter((candidate) => candidate.splitQuantity < Number(candidate.quantity || 1))) {
        const sourceQuantity = Number(item.quantity);
        const childQuantity = item.splitQuantity;
        const childLineTotal = Math.round(Number(item.line_total_cents || 0) * childQuantity / sourceQuantity);
        const { rows: [childItem] } = await client.query(
          `INSERT INTO food_order_items
             (order_id, menu_item_id, item_name, quantity, unit_price_cents,
              modifier_total_cents, line_total_cents, special_instructions,
              course_number, seat_number, kitchen_status, station_label, bumped_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING id`,
          [
            child.id,
            item.menu_item_id,
            item.item_name,
            childQuantity,
            item.unit_price_cents,
            item.modifier_total_cents,
            childLineTotal,
            item.special_instructions,
            item.course_number || 1,
            item.seat_number,
            item.kitchen_status,
            item.station_label,
            item.bumped_at,
          ]
        );
        await client.query(
          `UPDATE food_order_items
              SET quantity = $1, line_total_cents = $2
            WHERE id = $3 AND order_id = $4`,
          [sourceQuantity - childQuantity, Number(item.line_total_cents || 0) - childLineTotal, item.id, sourceOrderId]
        );
        await client.query(
          `INSERT INTO food_order_item_modifiers
             (order_item_id, modifier_id, modifier_name, price_delta_cents)
           SELECT $1, modifier_id, modifier_name, price_delta_cents
             FROM food_order_item_modifiers
            WHERE order_item_id = $2`,
          [childItem.id, item.id]
        );
        const { rows: reservations } = await client.query(
          `SELECT id, inventory_item_id, menu_item_id, quantity, status, expires_at
             FROM restaurant_inventory_order_reservations
            WHERE food_order_item_id = $1
            FOR UPDATE`,
          [item.id]
        );
        if (reservations.some((reservation) => reservation.status !== 'reserved')) {
          throw new AppError('Partially split items must have active inventory reservations', 409, 'partial_split_inventory_state');
        }
        for (const reservation of reservations) {
          const childReservationQuantity = Math.round(Number(reservation.quantity) * childQuantity / sourceQuantity * 1000) / 1000;
          if (childReservationQuantity <= 0) continue;
          await client.query(
            `UPDATE restaurant_inventory_order_reservations
                SET quantity = quantity - $1
              WHERE id = $2`,
            [childReservationQuantity, reservation.id]
          );
          await client.query(
            `INSERT INTO restaurant_inventory_order_reservations
               (restaurant_id, food_order_id, food_order_item_id, inventory_item_id,
                menu_item_id, quantity, expires_at)
             SELECT restaurant_id, $1, $2, inventory_item_id, menu_item_id, $3, expires_at
               FROM restaurant_inventory_order_reservations
              WHERE id = $4`,
            [child.id, childItem.id, childReservationQuantity, reservation.id]
          );
        }
      }
      const updatedSource = await recalcOrderTotals(client, sourceOrderId);
      const updatedChild = await recalcOrderTotals(client, child.id);
      return { sourceOrder: updatedSource, splitOrder: updatedChild };
    });
    broadcastRestaurant(restaurant, 'food:pos:ticket:split', result);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.mergePosOrders = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const targetOrderId = parsePositiveInt(req.params.orderId);
    const sourceOrderId = parsePositiveInt(req.body.sourceOrderId || req.body.source_order_id);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage', 'orders.manage']);
    if (!sourceOrderId || sourceOrderId === targetOrderId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { sourceOrderId: 'A different source order is required' });
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: orders } = await client.query(
        `SELECT * FROM food_orders
          WHERE restaurant_id = $1 AND id = ANY($2::bigint[])
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}
          FOR UPDATE`,
        locationScope.mode === 'assigned'
          ? [restaurantId, [targetOrderId, sourceOrderId], locationScope.location_ids]
          : [restaurantId, [targetOrderId, sourceOrderId]]
      );
      if (orders.length !== 2) throw new AppError('Order not found', 404, 'order_not_found');
      await assertMutablePosOrders(client, restaurantId, orders, locationScope);
      const target = orders.find((order) => Number(order.id) === targetOrderId);
      const source = orders.find((order) => Number(order.id) === sourceOrderId);
      if (!target || !source) throw new AppError('Order not found', 404, 'order_not_found');
      if (target.location_id != null && source.location_id != null
        && Number(target.location_id) !== Number(source.location_id)) {
        throw new AppError('Tickets must belong to the same store to merge', 409, 'pos_ticket_location_mismatch');
      }
      if (target.currency_code !== source.currency_code
        || target.fulfillment_type !== source.fulfillment_type
        || Number(target.tax_rate_bps || 0) !== Number(source.tax_rate_bps || 0)
        || Number(target.service_fee_bps || 0) !== Number(source.service_fee_bps || 0)) {
        throw new AppError('Tickets must share currency, fulfillment, and pricing rules to merge', 409, 'incompatible_pos_tickets');
      }
      await client.query(
        `UPDATE food_orders
            SET tip_cents = tip_cents + $1,
                discount_cents = discount_cents + $2,
                delivery_fee_cents = delivery_fee_cents + $3,
                updated_at = NOW()
          WHERE id = $4`,
        [source.tip_cents, source.discount_cents, source.delivery_fee_cents, targetOrderId]
      );
      // Two statements for the same reason as splitPosOrder above:
      // parameterized queries cannot batch multiple commands.
      await client.query(
        `UPDATE food_order_items SET order_id = $1 WHERE order_id = $2`,
        [targetOrderId, sourceOrderId]
      );
      await client.query(
        `UPDATE restaurant_inventory_order_reservations
            SET food_order_id = $1
          WHERE restaurant_id = $2 AND food_order_id = $3`,
        [targetOrderId, restaurantId, sourceOrderId]
      );
      await client.query(
        `UPDATE food_orders
            SET pos_ticket_state = 'voided',
                status = 'cancelled',
                tip_cents = 0,
                discount_cents = 0,
                delivery_fee_cents = 0,
                voided_at = NOW(),
                updated_at = NOW(),
                metadata = metadata || $1::jsonb
          WHERE id = $2`,
        [JSON.stringify({ mergedIntoOrderId: targetOrderId }), sourceOrderId]
      );
      const targetOrder = await recalcOrderTotals(client, targetOrderId);
      const sourceOrder = await recalcOrderTotals(client, sourceOrderId);
      return { targetOrder, sourceOrder };
    });
    broadcastRestaurant(restaurant, 'food:pos:ticket:merged', result);
    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.lookupPosCustomerWallet = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const result = await withTransaction(pool, async (client) => {
      const row = await findPosWalletCustomer(client, {
        restaurantId,
        customerId: req.query.customerId || req.query.customer_id,
        customerEmail: req.query.email || req.query.customerEmail || req.query.customer_email,
        customerPhone: req.query.phone || req.query.customerPhone || req.query.customer_phone,
        query: req.query.q || req.query.query || req.query.lookup,
      });
      return formatPosCustomerWallet(row);
    });
    res.json({
      ...result,
      paymentContract: paymentContractMetadata('restaurant_credit', {
        source: 'pos_customer_wallet_lookup',
        restaurantId,
        restaurantName: restaurant.display_name,
      }),
    });
  } catch (err) {
    next(err);
  }
};

async function recordPosOxsteedCreditPayment(client, {
  restaurant,
  restaurantId,
  order,
  orderId,
  amountCents,
  currencyCode,
  shiftId,
  idempotencyKey,
  createdByUserId,
  request,
  paymentContract,
}) {
  const holdId = normalizeString(
    request.body.creditHoldId
      || request.body.credit_hold_id
      || request.body.oxsteedCreditHoldId,
    80
  );
  if (!holdId) {
    throw new AppError(
      'A customer-authorized OxSteed Credit hold is required for in-store payment',
      409,
      'credit_hold_required'
    );
  }
  if (!looksLikeUuid(holdId)) {
    throw new AppError('The OxSteed Credit hold ID is invalid', 400, 'credit_hold_invalid');
  }

  // A cashier must capture a hold created by the customer. Identity lookup by
  // email or phone is intentionally not an authorization mechanism.
  const { rows: holdRows } = await client.query(
    `SELECT h.*, a.customer_id AS hold_customer_id,
            a.currency_code AS hold_account_currency_code,
            p.restaurant_id AS hold_restaurant_id
       FROM oxsteed_credit_holds h
       JOIN oxsteed_credit_accounts a ON a.id = h.account_id
       JOIN oxsteed_credit_partners p ON p.id = h.partner_id
      WHERE h.id = $1
        AND p.restaurant_id = $2
        AND p.status = 'active'
      FOR UPDATE`,
    [holdId, restaurantId]
  );
  const hold = holdRows[0];
  if (!hold) {
    throw new AppError('This OxSteed Credit authorization was not found for this restaurant', 404, 'credit_hold_not_found');
  }
  if (String(hold.hold_account_currency_code || hold.currency_code).toUpperCase() !== String(currencyCode).toUpperCase()) {
    throw new AppError('The OxSteed Credit authorization currency does not match this order', 409, 'credit_currency_mismatch');
  }
  // Locked decision #3 (POS debit-then-adjust): the final total may differ
  // from the customer's estimated hold. The adapter finalizes by debiting
  // the actual amount and recording the adjustment; no exact-match required.
  const customerId = String(hold.hold_customer_id || hold.customer_id);
  if (order.customer_id && String(order.customer_id) !== customerId) {
    throw new AppError('This ticket is assigned to a different customer', 409, 'pos_customer_mismatch');
  }

  // Fix12 C: one posted Credit purchase per food_order reference
  // (migration 500); a second Credit tender collides at capture.
  // Fail closed with a clear 409 before the hold finalizes, so
  // no phantom tender records and the hold stays usable.
  await assertPosCreditTenderCaptureAllowed(client, { orderId });

  const partnerId = String(hold.partner_id);

  const { rows: categoryRows } = await client.query(
    `SELECT foi.menu_item_id, fmc.name AS category_name
       FROM food_order_items foi
       LEFT JOIN food_menu_items fmi ON fmi.id = foi.menu_item_id
       LEFT JOIN food_menu_categories fmc ON fmc.id = fmi.category_id
      WHERE foi.order_id = $1
      ORDER BY foi.id`,
    [orderId]
  );
  // POS finalize via the shared spend adapter: debit-then-adjust (locked
  // decision #3). The hold is the customer's authorization; the final debit
  // uses the actual order total and records any adjustment vs the estimate.
  const finalizeResult = await finalizeCreditSpendInTransaction(client, {
    holdId,
    customerId,
    finalAmountCents: amountCents,
    currencyCode,
    actorUserId: createdByUserId,
    // The customer authorization is the authority. The POS operator is kept
    // in metadata and audit evidence without inventing a ledger actor type.
    actorType: 'system',
    idempotencyKey: `pos-credit:${idempotencyKey}`,
    referenceType: 'food_order',
    referenceId: String(orderId),
    correlationId: idempotencyKey,
    requestIp: request.ip || null,
    description: `POS payment for ${restaurant.display_name || 'restaurant'} order ${order.queue_number || order.id}`,
    orderType: order.fulfillment_type,
    categories: categoryRows.map((row) => row.category_name).filter(Boolean),
    menuItemIds: categoryRows.map((row) => row.menu_item_id).filter(Boolean),
    city: restaurant.address_city,
    state: restaurant.address_state,
    postalCode: restaurant.address_zip,
    country: restaurant.address_country,
    reason: normalizeString(request.body.reason || request.body.note, 500)
      || 'Customer-authorized OxSteed Credit POS payment',
    metadata: {
      source: 'pos_oxsteed_credit',
      restaurantId,
      orderId: String(orderId),
      shiftId,
      customerId,
      partnerId,
      holdId,
      posOperatorUserId: createdByUserId,
      posIdempotencyKey: idempotencyKey,
      paymentContract: paymentContractMetadata(paymentContract),
    },
  });
  const creditCapture = finalizeResult.capture;

  if (!order.customer_id) {
    await client.query(
      `UPDATE food_orders SET customer_id = $1, updated_at = NOW() WHERE id = $2 AND customer_id IS NULL`,
      [customerId, orderId]
    );
  }
  const transactionId = creditCapture.transaction?.id ? String(creditCapture.transaction.id) : null;
  const { rows: [payment] } = await client.query(
    `INSERT INTO restaurant_pos_payments
       (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
        provider, reference, note, metadata, idempotency_key, created_by, location_id)
     VALUES ($1,$2,$3,'oxsteed_credit',$4,'captured','oxsteed_credit',$5,$6,$7::jsonb,$8,$9,$10)
     RETURNING *`,
    [
      restaurantId,
      orderId,
      shiftId,
      amountCents,
      transactionId ? `credit-transaction:${transactionId}` : `food-order:${orderId}`,
      'Paid with OxSteed Credit',
      JSON.stringify({
        source: 'oxsteed_credit',
        customerId,
        creditTransactionId: transactionId,
        creditHoldId: holdId,
        currencyCode,
        shiftId,
        paymentContract: paymentContractMetadata(paymentContract, { source: 'pos_oxsteed_credit' }),
      }),
      idempotencyKey,
      createdByUserId,
      order.location_id ?? null,
    ]
  );
  const reconciliation = await reconcilePosOrderPayment(client, orderId);
  if (reconciliation?.order) {
    await insertPosReceiptAudit(client, {
      restaurantId,
      order: reconciliation.order,
      eventType: 'payment_recorded',
      channel: 'OxSteed Credit',
      createdBy: createdByUserId,
      reason: normalizeString(request.body.reason || request.body.note, 1000) || 'Paid with OxSteed Credit',
      metadata: {
        paymentId: payment?.id ? String(payment.id) : null,
        paymentType: 'oxsteed_credit',
        amountCents,
        status: 'captured',
        shiftId,
        customerId,
        creditHoldId: holdId,
        creditTransactionId: transactionId,
        paymentContract: paymentContractMetadata(paymentContract),
      },
      idempotencyKey: `receipt:${restaurantId}:${idempotencyKey}`,
    });
  }
  return {
    payment,
    ...reconciliation,
    // The hold query intentionally returns only the customer identity needed
    // for authorization. Do not perform a second PII lookup after capture.
    customer: { id: customerId },
    oxsteedCredit: {
      transactionId,
      amountCents,
      currencyCode,
      customerId,
      holdId,
      replayed: Boolean(creditCapture.replayed),
    },
  };
}

async function refundPosOxsteedCreditPayment(client, {
  restaurant,
  restaurantId,
  order,
  orderId,
  amountCents,
  currencyCode,
  shiftId,
  idempotencyKey,
  createdByUserId,
  reason,
  request,
  paymentContract,
}) {
  const { rows: creditPayments } = await client.query(
    `SELECT p.*,
            (p.amount_cents - COALESCE(p.refunded_amount_cents, 0))::int AS refundable_cents,
            p.metadata->>'creditTransactionId' AS credit_transaction_id,
            p.metadata->>'customerId' AS customer_id
       FROM restaurant_pos_payments p
      WHERE p.restaurant_id = $1
        AND p.food_order_id = $2
        AND p.payment_type = 'oxsteed_credit'
        AND p.provider = 'oxsteed_credit'
        AND p.status IN ('recorded','captured')
        AND (p.amount_cents - COALESCE(p.refunded_amount_cents, 0)) > 0
      ORDER BY p.created_at ASC, p.id ASC
      FOR UPDATE`,
    [restaurantId, orderId]
  );
  const refundableCents = creditPayments.reduce((sum, payment) => sum + Number(payment.refundable_cents || 0), 0);
  if (refundableCents <= 0) return null;
  if (amountCents > refundableCents) {
    throw new AppError('Refund includes more than the OxSteed Credit paid balance', 409, 'credit_refund_exceeds_pos_payment', { refundableCents });
  }
  let remainingCents = amountCents;
  const refunds = [];
  const plannedPortions = [];
  for (const original of creditPayments) {
    if (remainingCents <= 0) break;
    const portionCents = Math.min(remainingCents, Number(original.refundable_cents || 0));
    plannedPortions.push({ original, portionCents });
    remainingCents -= portionCents;
  }
  // Fix12 A: shared per-portion executor (also the admin refund
  // path), exact POS key and metadata shapes. The POS operator is
  // recorded in metadata; the ledger actor remains a supported
  // system actor for the customer-authorized Credit rail.
  const { portions: executedPortions } = await executeTenderRefundPortions(client, {
    kind: 'oxsteed_credit',
    order,
    restaurantId,
    orderId,
    currencyCode,
    portions: plannedPortions,
    expectedAmountCents: amountCents,
    baseIdempotencyKey: idempotencyKey,
    actorType: 'system',
    creditActorType: 'system',
    source: 'pos_oxsteed_credit_refund',
    creditSource: 'pos_oxsteed_credit_refund',
    createdByUserId,
    reason,
    requestIp: request.ip || null,
    shiftId,
    paymentContract: paymentContractMetadata(paymentContract),
    creditIdempotencyKey: (original) => `pos-credit-refund:${idempotencyKey}:${original.id}`,
  });
  for (const { original, portionCents, refundId: refundTransactionId } of executedPortions) {
    const { rows: [refundPayment] } = await client.query(
      `UPDATE restaurant_pos_payments
          SET refunded_amount_cents = LEAST(amount_cents, COALESCE(refunded_amount_cents, 0) + $1),
              updated_at = NOW()
        WHERE id = $2
        RETURNING *`,
      [portionCents, original.id]
    );
    const { rows: [recordedRefund] } = await client.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
          provider, reference, note, metadata, idempotency_key, created_by, location_id)
       VALUES ($1,$2,$3,'refund',$4,'refunded','oxsteed_credit',$5,$6,$7::jsonb,$8,$9,$10)
       RETURNING *`,
      [
        restaurantId,
        orderId,
        shiftId,
        portionCents,
        refundTransactionId ? `credit-refund:${refundTransactionId}` : `food-order:${orderId}`,
        'Refunded to OxSteed Credit',
        JSON.stringify({
          source: 'oxsteed_credit',
          customerId: original.customer_id || null,
          creditTransactionId: refundTransactionId,
          originalPaymentId: String(original.id),
          currencyCode,
          paymentContract: paymentContractMetadata(paymentContract, { source: 'pos_oxsteed_credit_refund' }),
        }),
        `${idempotencyKey}:${original.id}`,
        createdByUserId,
        order.location_id ?? null,
      ]
    );
    refunds.push({ payment: recordedRefund, originalPayment: refundPayment, transactionId: refundTransactionId, amountCents: portionCents });
  }
  const reconciliation = await reconcilePosOrderPayment(client, orderId);
  if (reconciliation?.order) {
    await insertPosReceiptAudit(client, {
      restaurantId,
      order: reconciliation.order,
      eventType: 'payment_refunded',
      channel: 'OxSteed Credit',
      createdBy: createdByUserId,
      reason: normalizeString(reason, 1000) || 'Refunded to OxSteed Credit',
      metadata: {
        paymentType: 'refund',
        refundType: 'oxsteed_credit',
        amountCents,
        shiftId,
        refunds: refunds.map((entry) => ({ transactionId: entry.transactionId, amountCents: entry.amountCents })),
        paymentContract: paymentContractMetadata(paymentContract),
      },
      idempotencyKey: `receipt:${restaurantId}:oxsteed-credit-refund:${idempotencyKey}`,
    });
  }
  return {
    payment: refunds[0]?.payment || null,
    payments: refunds.map((entry) => entry.payment).filter(Boolean),
    ...reconciliation,
    oxsteedCreditRefund: {
      amountCents,
      currencyCode,
      refunds: refunds.map((entry) => ({ transactionId: entry.transactionId, amountCents: entry.amountCents })),
    },
  };
}

exports.recordPosPayment = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const paymentType = normalizePosPaymentType(
      req.body.paymentType || req.body.payment_type || req.body.paymentMode || req.body.payment_mode,
      null
    );
    const status = normalizeString(req.body.status, 24) || 'recorded';
    if (!POS_PAYMENT_TYPES.has(paymentType)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { paymentType: 'Unsupported payment type' });
    }
    if (paymentType === 'card') {
      throw new AppError(
        'Card payments must use the processor-backed card intent endpoint',
        409,
        'card_payment_requires_processor'
      );
    }
    // Authorization is resolved after shiftId is parsed below (F-03):
    // tendering is a pos.use capability inside the staff member's own
    // open drawer shift; refunds stay manager-only.
    const isManager = await hasRestaurantPermission(restaurant, req.user.id, 'pos.manage');
    // S-06: acting staff identity from the request's staff sub-session.
    const actingStaff = await resolveActingStaff(req, restaurantId);
    const compReasonCode = paymentType === 'comp'
      ? normalizeString(req.body.reasonCode || req.body.reason_code, 60)
      : null;
    if (compReasonCode && !POS_COMP_REASON_CODES.has(compReasonCode)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { reasonCode: 'Unsupported comp reason code' });
    }
    if (!POS_PAYMENT_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported payment status' });
    }
    if (!['recorded', 'captured'].includes(status)) {
      throw new AppError('Manual payments can only be recorded as settled', 409, 'invalid_manual_payment_status');
    }
    // Review follow-up (D-2200): a blank refund amount means the full
    // remaining paid balance, as the refund modal says. It is resolved
    // from the ledger under the order lock below.
    const refundBlankAmount = paymentType === 'refund'
      && [req.body.amountCents, req.body.amount_cents].every((v) => v === undefined || v === null || v === '');
    let amountCents = parseCents(req.body.amountCents ?? req.body.amount_cents, 'amountCents');
    if (amountCents < 1 && !refundBlankAmount) {
      throw new AppError('Validation failed', 400, 'validation_failed', { amountCents: 'Must be greater than zero' });
    }
    const shiftId = parsePositiveInt(req.body.shiftId || req.body.shift_id);
    // F-03: staff holding the catalog permission pos.use may tender cash,
    // external/mobile, wallet-credit and OxSteed-credit payments, but
    // only against their own open drawer shift (ownership is enforced by
    // requireOpenPosShift inside the transaction); without one the
    // payment is refused. Refunds keep requiring a manager, by role or
    // via the pos.manage permission.
    // S-07: a refund by non-manager staff can instead carry a manager's
    // PIN approval (approvalPin), consumed inside the transaction below;
    // without a PIN the denial is exactly the pre-S-07 one.
    const approvalPin = normalizeString(
      req.body.approvalPin || req.body.approval_pin || req.body.managerPin || req.body.manager_pin,
      12
    );
    let refundApprovalRequested = false;
    if (paymentType === 'refund') {
      if (!isManager) {
        try {
          await assertRestaurantPermission(restaurant, req.user.id, ['pos.manage']);
        } catch (err) {
          if (!approvalPin) throw err;
          refundApprovalRequested = true;
        }
      }
    } else if (!isManager) {
      await assertRestaurantPermission(restaurant, req.user.id, ['pos.use']);
      if (!shiftId) {
        throw new AppError('An open POS shift is required to record a payment', 409, 'open_pos_shift_required');
      }
    }
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      200
    );
    if (['refund', 'gift_card', 'wallet_credit', 'oxsteed_credit'].includes(paymentType) && !idempotencyKey) {
      throw new AppError(
        'Idempotency-Key is required for stored-value payments and refunds',
        400,
        'idempotency_key_required'
      );
    }
    // D-2700: explicit dish units physically returned with this refund.
    // Money amount alone never restocks; restock is refund-only and rides
    // the refund idempotency key.
    const restockItems = normalizeRestockItems(req.body.restockItems ?? req.body.restock_items);
    if (restockItems && paymentType !== 'refund') {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        restockItems: 'Restock lines are only accepted with a refund',
      });
    }
    const paymentContract = normalizeRestaurantPaymentMode(
      req.body.paymentMode || req.body.payment_mode,
      paymentType === 'external'
        ? 'direct_payment'
        : paymentType === 'wallet_credit'
          ? 'restaurant_credit'
          : paymentType === 'oxsteed_credit'
            ? 'oxsteed_credit'
          : 'pay_at_restaurant'
    );
    const offlineCash = require('../services/restaurantLateCashCorrection');
    const offlineSale = req.body.offlineCashEvidence == null ? null : offlineCash.parseSale(req.body.offlineCashEvidence);
    if (offlineSale && (paymentType !== 'cash' || String(orderId) !== offlineSale.orderId ||
      String(shiftId) !== offlineSale.shiftId || idempotencyKey !== offlineSale.paymentKey ||
      amountCents !== offlineSale.amountCents)) {
      throw new AppError('Offline cash evidence does not match the payment',409,'late_cash_unverified');
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: [order] } = await client.query(
        `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2
          ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}
          FOR UPDATE`,
        [orderId, restaurantId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!order) throw new AppError('Order not found', 404, 'order_not_found');
      if (offlineSale) offlineCash.validateOpenReplayOrder(order,offlineSale,req.user.id);
      // A blank refund replays the amount its first attempt recorded.
      let blankReplayCents = null;
      if (paymentType === 'refund' && idempotencyKey) {
        const { rows: replayedRefunds } = await client.query(
          `SELECT *
             FROM restaurant_pos_payments
            WHERE restaurant_id = $1
              AND food_order_id = $2
              AND payment_type = 'refund'
              AND (idempotency_key = $3 OR starts_with(idempotency_key, $3 || ':'))
            ORDER BY created_at ASC, id ASC`,
          [restaurantId, orderId, idempotencyKey]
        );
        if (replayedRefunds.length) {
          // Fix9 MED: a failed or still-pending refund row is not a
          // settled replay. Reporting it as replayed success would
          // tell the operator money returned when it did not.
          if (replayedRefunds.some((payment) => payment.status === 'pending')) {
            throw new AppError(
              'This refund is still pending with the payment processor',
              409,
              'refund_pending'
            );
          }
          if (replayedRefunds.some((payment) => !['recorded', 'captured', 'refunded'].includes(payment.status))) {
            throw new AppError(
              'Idempotency-Key was already used for a refund that did not settle; retry with a new key',
              409,
              'idempotency_key_conflict'
            );
          }
          if (refundBlankAmount) {
            blankReplayCents = replayedRefunds.reduce((sum, payment) => sum + Number(payment.amount_cents || 0), 0);
          }
          const replayedAmountCents = replayedRefunds.reduce(
            (sum, payment) => sum + Number(payment.amount_cents || 0),
            0
          );
          if (replayedAmountCents !== amountCents && !(refundBlankAmount && blankReplayCents != null)) {
            throw new AppError(
              'Idempotency-Key was already used for a different refund request',
              409,
              'idempotency_key_conflict',
              { existingAmountCents: replayedAmountCents, requestedAmountCents: amountCents }
            );
          }
          const inventoryRestore = restockItems
            ? await restoreInventoryForRefundLines(client, {
              restaurantId, orderId, locationId: order.location_id ?? null,
              actorUserId: req.user.id, businessId: restaurant.business_id,
              restockItems, idempotencyKey,
            })
            : null;
          const reconciliation = await reconcilePosOrderPayment(client, orderId);
          return {
            payment: replayedRefunds[0],
            payments: replayedRefunds,
            ...reconciliation,
            ...(inventoryRestore ? { inventoryRestore } : {}),
            replayed: true,
          };
        }
      }
      if (idempotencyKey) {
        const { rows: [existing] } = await client.query(
          `SELECT * FROM restaurant_pos_payments
            WHERE restaurant_id = $1 AND idempotency_key = $2`,
          [restaurantId, idempotencyKey]
        );
        if (existing) {
          if (Number(existing.food_order_id) !== orderId
            || existing.payment_type !== paymentType
            || Number(existing.amount_cents) !== amountCents
            || !['recorded', 'captured', 'refunded'].includes(existing.status)) {
            throw new AppError(
              'Idempotency-Key was already used for a different payment request',
              409,
              'idempotency_key_conflict'
            );
          }
          const reconciliation = await reconcilePosOrderPayment(client, orderId);
          return { payment: existing, ...reconciliation, replayed: true };
        }
      }
      // Fix7 H1/H3/H4/H8: one shared payable calculation under the
      // order lock. It canonicalizes mode aliases, subtracts net
      // unrestored bonus and every settled leg (POS and non-POS),
      // refuses paid/comped orders, blocks beside a live Checkout
      // session, and subtracts pending refunds from refund
      // availability so a pending Terminal refund cannot be
      // refunded again in cash.
      const payable = await loadFoodOrderPayable(client, order);
      if (paymentType !== 'refund') {
        assertPosCollectable(order, payable, refundBlankAmount ? null : amountCents);
      }
      const availableCents = paymentType === 'refund'
        ? payable.refundAvailableCents
        : payable.availableCents;
      if (refundBlankAmount) {
        amountCents = blankReplayCents != null ? blankReplayCents : payable.refundAvailableCents;
        if (amountCents < 1) {
          throw new AppError('Nothing is left to refund on this order', 409, 'refund_exceeds_payment', { availableCents });
        }
      }
      // S-07: consume the manager-PIN approval for a refund that needed
      // one, and for a comp above the restaurant's threshold. This runs
      // after the idempotency replay checks above, so a retried request
      // never burns a second approval.
      let paymentApproval = null;
      if (refundApprovalRequested || paymentType === 'comp') {
        paymentApproval = await consumeManagerApproval({
          client,
          restaurant,
          req,
          action: paymentType === 'refund' ? 'refund' : 'comp',
          amountCents,
          orderId,
          locationId: order.location_id,
          actingStaff,
          reasonCodes: paymentType === 'comp' ? POS_COMP_REASON_CODES : null,
        });
      }
      // Fix10 C: collection stays refused on a cancelled, voided, or
      // refunded ticket, but a refund is the exit for settled counter
      // money stranded by that state, not a new payment. The sweep
      // withholds the bonus restore beside net POS money until this
      // leg refunds, so refusing the refund stranded cash and bonus
      // together. Refund availability above is cash-basis and capped
      // under the order lock, wallet and Credit legs allocate against
      // their original tenders below, and processor card money still
      // routes to the card refund endpoint, so the exit cannot create
      // or double-count money.
      if (paymentType !== 'refund'
        && (['voided', 'refunded'].includes(order.pos_ticket_state) || order.status === 'cancelled')) {
        throw new AppError('This ticket cannot accept payments', 409, 'ticket_not_payable');
      }
      // Managers may record payments without an open shift, or against
      // any open shift. Staff tender only inside their own open shift:
      // canManage=false makes requireOpenPosShift enforce ownership.
      if (shiftId) {
        const openShift = await requireOpenPosShift(client, restaurantId, shiftId, req.user.id, isManager, locationScope);
        if (offlineSale) offlineCash.validateOpenReplayShift(openShift,order,offlineSale);
      }
      if (offlineSale && (Number(availableCents)!==offlineSale.amountCents ||
        Number(payable.cashDueCents)!==offlineSale.amountCents)) {
        throw new AppError('Offline cash order amount changed',409,'late_cash_unverified');
      }
      if (amountCents > availableCents) {
        throw new AppError(
          paymentType === 'refund' ? 'Refund exceeds the paid balance' : 'Payment exceeds the remaining ticket balance',
          409,
          paymentType === 'refund' ? 'refund_exceeds_payment' : 'payment_exceeds_balance',
          { availableCents }
        );
      }

      const currencyCode = normalizeCurrency(order.currency_code || restaurant.currency_code) || 'USD';
      const orderMetadata = safeJson(order.metadata);
      const externalPaymentSubmission = safeJson(
        orderMetadata.externalPayment || orderMetadata.external_payment,
        null
      );

      if (paymentType === 'external') {
        const submittedPayment = safeJson(
          externalPaymentSubmission?.submission
            || externalPaymentSubmission?.paymentSubmission
            || externalPaymentSubmission?.payment_submission,
          externalPaymentSubmission
        );
        const proofRequired = externalPaymentSubmission?.requiresProof === true
          || externalPaymentSubmission?.requires_proof === true
          || submittedPayment?.proofRequired === true
          || submittedPayment?.proof_required === true;
        const proof = safeJson(submittedPayment?.proof, null);
        const hasProof = Boolean(
          normalizeString(
            proof?.attachmentUrl
              || proof?.attachment_url
              || submittedPayment?.attachmentUrl
              || submittedPayment?.attachment_url,
            2000
          )
          || normalizeString(
            submittedPayment?.reference
              || submittedPayment?.paymentReference
              || submittedPayment?.payment_reference,
            160
          )
        );
        if (proofRequired && !hasProof) {
          throw new AppError(
            'Payment proof or a confirmation reference is required before receipt can be confirmed',
            409,
            'direct_payment_proof_required'
          );
        }
      }

      let inventoryRestore = null;
      if (paymentType === 'refund') {
        if (restockItems) {
          inventoryRestore = await restoreInventoryForRefundLines(client, {
            restaurantId, orderId, locationId: order.location_id ?? null,
            actorUserId: req.user.id, businessId: restaurant.business_id,
            restockItems, idempotencyKey,
          });
        }
        const walletRefund = await refundPosWalletCreditPayment(client, {
          restaurant,
          restaurantId,
          order,
          orderId,
          amountCents,
          currencyCode,
          idempotencyKey,
          shiftId,
          createdByUserId: req.user.id,
          reason: req.body.reason || req.body.note,
          paymentContract,
          requestMetadata: req.body.metadata,
        });
        if (walletRefund) return inventoryRestore ? { ...walletRefund, inventoryRestore } : walletRefund;
        const oxsteedCreditRefund = await refundPosOxsteedCreditPayment(client, {
          restaurant,
          restaurantId,
          order,
          orderId,
          amountCents,
          currencyCode,
          shiftId,
          idempotencyKey,
          createdByUserId: req.user.id,
          reason: req.body.reason || req.body.note,
          request: req,
          paymentContract,
        });
        if (oxsteedCreditRefund) return inventoryRestore ? { ...oxsteedCreditRefund, inventoryRestore } : oxsteedCreditRefund;
        // A generic (ledger-only) refund must never silently cover a
        // processor-backed card payment: the ledger would say "refunded"
        // while the customer's card was never actually refunded through
        // Stripe Terminal. Fail closed and route the operator to the card
        // refund endpoint.
        const { rows: [processorCard] } = await client.query(
          // The refunded side joins refunds to this order's processor
          // card payments on the recorded originalPaymentId. (The prior
          // form referenced the aggregate query's own ungrouped columns
          // inside the subquery, which Postgres rejects with 42803, so a
          // generic refund could never execute on a real database.)
          `SELECT COALESCE(SUM(p.amount_cents), 0)::int AS captured_cents,
                  COALESCE((
                    SELECT SUM(r.amount_cents)
                      FROM restaurant_pos_payments r
                      JOIN restaurant_pos_payments cp
                        ON cp.id::text = r.metadata->>'originalPaymentId'
                     WHERE r.restaurant_id = $1
                       AND r.food_order_id = $2
                       AND r.payment_type = 'refund'
                       AND r.status IN ('pending','recorded','captured','refunded')
                       AND cp.restaurant_id = $1
                       AND cp.food_order_id = $2
                       AND cp.payment_type = 'card'
                       AND cp.provider_payment_intent_id IS NOT NULL
                       AND cp.status IN ('recorded','captured')
                  ), 0)::int AS refunded_cents
             FROM restaurant_pos_payments p
            WHERE p.restaurant_id = $1
              AND p.food_order_id = $2
              AND p.payment_type = 'card'
              AND p.provider_payment_intent_id IS NOT NULL
              AND p.status IN ('recorded','captured')`,
          [restaurantId, orderId]
        );
        if (processorCard
          && Number(processorCard.captured_cents || 0) - Number(processorCard.refunded_cents || 0) > 0) {
          throw new AppError(
            'This order has processor-backed card payments. Refund them through the card refund endpoint, not the generic refund.',
            409,
            'card_payment_requires_processor_refund'
          );
        }
        // Fix12 C: same guard for gift-card tenders. The generic
        // refund recorded a cash row while the card balance was
        // never restored; refuse beside an unrefunded gift tender
        // and route to the gift-card refund endpoint. Once that
        // leg is restored, the remaining cash leg exits here.
        // Fix14: revalidate the amount after the guard locks the
        // tenders; a gift refund that committed after the payable
        // load above must shrink a blank refund to the cash leg
        // and refuse an explicit amount that still counts it.
        ({ amountCents } = await revalidateGenericPosRefundAmount(client, {
          order,
          restaurantId,
          orderId,
          amountCents,
          blankAmount: refundBlankAmount,
        }));
      }

      if (paymentType === 'wallet_credit') {
        const paymentSessionToken = extractPaymentSessionToken(
          req.body.qrPaymentToken
            || req.body.qr_payment_token
            || req.body.paymentSessionToken
            || req.body.payment_session_token
            || req.body.walletQrPayload
            || req.body.wallet_qr_payload
        );
        if (!paymentSessionToken) {
          throw new AppError(
            'Restaurant credit can only be charged with a customer-authorized payment session. Ask the customer to show their wallet payment QR.',
            409,
            'wallet_payment_session_required'
          );
        }
        const customerRow = await findPosWalletPaymentSession(client, {
          restaurantId,
          token: paymentSessionToken,
          orderId,
          amountCents,
          currencyCode,
        });
        const paymentSessionId = customerRow.payment_session_id || null;
        const customerWallet = formatPosCustomerWallet(customerRow);
        if (!customerWallet.wallet) {
          throw new AppError('This customer does not have restaurant credit at this restaurant', 409, 'wallet_not_found');
        }
        if (customerWallet.wallet.status !== 'active') {
          throw new AppError('Customer restaurant credit is not active', 409, 'wallet_inactive', {
            status: customerWallet.wallet.status,
          });
        }

        // The route requires an idempotency key for wallet-credit payments.
        // Keep the owner in the defensive fallback for older internal callers
        // that invoke this controller without passing through the route.
        const walletPaymentIdempotencyKey = idempotencyKey
          || `wallet:${restaurantId}:${orderId}:${customerWallet.customer.id}:${amountCents}`;

        // Fix12 C: a second same-customer wallet tender would
        // replay the first food_order debit while recording a
        // phantom refundable tender; fail closed before any
        // hold capture or debit (the hold stays active).
        await assertPosWalletTenderCaptureAllowed(client, {
          restaurantId,
          orderId,
          customerId: customerWallet.customer.id,
        });

        const walletLedger = customerRow.payment_session_wallet_hold_id
          ? await captureWalletHold(client, {
              holdId: customerRow.payment_session_wallet_hold_id,
              restaurantId,
              customerId: customerWallet.customer.id,
              createdByUserId: req.user.id,
              actorType: 'restaurant_pos',
              description: `POS payment for ${restaurant.display_name || 'restaurant'} order ${order.queue_number || order.id}`,
              // C6: capture under the order reference so refunds and
              // reconciliation find the debit by food_order/<orderId>, matching
              // the direct-debit path below.
              referenceType: 'food_order',
              referenceId: String(orderId),
              metadata: {
                ...safeJson(req.body.metadata),
                source: 'pos_restaurant_credit',
                paymentSessionId,
                orderId: String(orderId),
                shiftId,
                paymentContract: paymentContractMetadata(paymentContract, { source: 'pos_restaurant_credit' }),
              },
            })
          : await debitFoodWallet(client, {
          restaurantId,
          customerId: customerWallet.customer.id,
          currencyCode,
          amountCents,
          description: `POS payment for ${restaurant.display_name || 'restaurant'} order ${order.queue_number || order.id}`,
          referenceType: 'food_order',
          referenceId: String(orderId),
          idempotencyKey: `wallet:${walletPaymentIdempotencyKey}`,
          createdByUserId: req.user.id,
          correlationId: walletPaymentIdempotencyKey,
          actorType: 'restaurant_pos',
          metadata: {
            ...safeJson(req.body.metadata),
            source: 'pos_restaurant_credit',
            paymentSessionId,
            orderId: String(orderId),
            shiftId,
            customerEmail: customerWallet.customer.email,
            paymentContract: paymentContractMetadata(paymentContract, { source: 'pos_restaurant_credit' }),
          },
          });

        const walletPayment = await recordWalletCreditPaymentForOrder(client, {
          restaurantId,
          orderId,
          amountCents,
          currencyCode,
          walletAccountId: walletLedger.account?.id,
          walletLedgerEntryId: walletLedger.entry?.id,
          walletBalanceAfterCents: walletLedger.entry?.balance_after_cents,
          idempotencyKey: walletPaymentIdempotencyKey,
          shiftId,
          createdByUserId: req.user.id,
          metadata: {
            source: 'pos_restaurant_credit',
            // Fix9: a counter tender row records cash collected.
            amountBasis: 'cash',
            paymentSessionId,
            shiftId,
            customerId: customerWallet.customer.id,
            customerEmail: customerWallet.customer.email,
            walletLedgerReplayed: walletLedger.replayed === true,
            paymentContract: paymentContractMetadata(paymentContract),
          },
        });

        if (paymentSessionId) {
          await client.query(
            `UPDATE food_wallet_payment_sessions
                SET status = 'redeemed',
                    redeemed_at = NOW(),
                    redeemed_by_user_id = $2,
                    redeemed_pos_order_id = $3,
                    metadata = COALESCE(metadata, '{}'::jsonb)
                      || jsonb_build_object(
                           'posPaymentId', $4::text,
                           'walletLedgerEntryId', $5::text,
                           'redeemedAmountCents', $6::int,
                           'shiftId', $7::int
                         ),
                    updated_at = NOW()
              WHERE id = $1
                AND status = 'active'`,
            [
              paymentSessionId,
              req.user.id,
              orderId,
              walletPayment.payment?.id ? String(walletPayment.payment.id) : null,
              walletLedger.entry?.id ? String(walletLedger.entry.id) : null,
              amountCents,
              shiftId || null,
            ]
          );
        }

        if (walletPayment?.order) {
          await insertPosReceiptAudit(client, {
            restaurantId,
            order: walletPayment.order,
            eventType: 'payment_recorded',
            channel: 'Restaurant credit',
            createdBy: req.user.id,
            reason: normalizeString(req.body.reason || req.body.note, 1000) || 'Paid with restaurant credit',
            metadata: {
              paymentId: walletPayment.payment?.id,
              paymentType,
              amountCents,
              status: 'captured',
              shiftId,
              paymentSessionId,
              customerId: customerWallet.customer.id,
              walletLedgerEntryId: walletLedger.entry?.id ? String(walletLedger.entry.id) : null,
              walletBalanceAfterCents: walletLedger.entry?.balance_after_cents === undefined
                ? null
                : Number(walletLedger.entry.balance_after_cents),
              paymentContract: paymentContractMetadata(paymentContract),
            },
            idempotencyKey: `receipt:${restaurantId}:${walletPaymentIdempotencyKey}`,
          });
        }

        return {
          ...walletPayment,
          wallet: {
            accountId: walletLedger.account?.id ? String(walletLedger.account.id) : customerWallet.wallet.accountId,
            ledgerEntryId: walletLedger.entry?.id ? String(walletLedger.entry.id) : null,
            balanceAfterCents: walletLedger.entry?.balance_after_cents === undefined
              ? null
              : Number(walletLedger.entry.balance_after_cents),
            currencyCode,
            paymentSessionId,
            replayed: walletLedger.replayed === true,
          },
          customer: customerWallet.customer,
        };
      }

      if (paymentType === 'oxsteed_credit') {
        return recordPosOxsteedCreditPayment(client, {
          restaurant,
          restaurantId,
          order,
          orderId,
          amountCents,
          currencyCode,
          shiftId,
          idempotencyKey,
          createdByUserId: req.user.id,
          request: req,
          paymentContract,
        });
      }

      if (paymentType === 'gift_card') {
        const giftCard = await giftCardValue.redeemGiftCard(client, {
          restaurantId,
          code: req.body.giftCardCode || req.body.gift_card_code || req.body.code,
          amountCents,
          currencyCode,
          actorUserId: req.user.id,
          idempotencyKey,
          foodOrderId: orderId,
          metadata: { source: 'pos_payment', shiftId },
        });
        const { rows: [payment] } = await client.query(
          `INSERT INTO restaurant_pos_payments
             (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
              reference, note, metadata, idempotency_key, created_by, acting_staff_user_id, location_id)
           VALUES ($1,$2,$3,'gift_card',$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING *`,
          [
            restaurantId, orderId, shiftId, amountCents, status,
            giftCard.card.codeLast4 ? `gift-card:${giftCard.card.codeLast4}` : null,
            normalizeString(req.body.note, 1000),
            {
              ...safeJson(req.body.metadata),
              giftCardId: giftCard.card.id,
              giftCardLedgerId: giftCard.ledger.id,
              giftCardBalanceAfterCents: giftCard.card.balanceCents,
              paymentContract: paymentContractMetadata(paymentContract, { source: 'restaurant_gift_card' }),
            },
            idempotencyKey, req.user.id, actingStaff?.staffUserId || null, order.location_id ?? null,
          ]
        );
        const reconciliation = await reconcilePosOrderPayment(client, orderId);
        if (reconciliation?.order) {
          await insertPosReceiptAudit(client, {
            restaurantId,
            order: reconciliation.order,
            eventType: 'payment_recorded',
            channel: 'Gift card',
            createdBy: req.user.id,
            reason: normalizeString(req.body.reason || req.body.note, 1000) || 'Paid with gift card',
            metadata: { paymentId: payment.id, paymentType, amountCents, giftCardId: giftCard.card.id, giftCardLedgerId: giftCard.ledger.id },
            actingStaffUserId: actingStaff?.staffUserId || null,
            idempotencyKey: `receipt:${restaurantId}:${idempotencyKey}`,
          });
        }
        return {
          payment,
          ...reconciliation,
          giftCard: {
            id: giftCard.card.id,
            codeLast4: giftCard.card.codeLast4,
            balanceCents: giftCard.card.balanceCents,
            currencyCode,
            replayed: giftCard.replayed === true,
          },
        };
      }

      const { rows: [payment] } = await client.query(
        `INSERT INTO restaurant_pos_payments
           (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
            reference, note, metadata, idempotency_key, created_by, acting_staff_user_id, location_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING *`,
        [
          restaurantId,
          orderId,
          shiftId,
          paymentType,
          amountCents,
          status,
          normalizeString(req.body.reference, 160),
          normalizeString(req.body.note, 1000),
          {
            ...safeJson(req.body.metadata),
            ...(paymentType === 'external' && externalPaymentSubmission ? {
              externalPayment: {
                ...externalPaymentSubmission,
                receiptConfirmed: true,
                receiptConfirmedAt: new Date().toISOString(),
                receiptConfirmedByUserId: String(req.user.id),
              },
            } : {}),
            ...(paymentApproval ? { approvalId: paymentApproval.id } : {}),
            ...(compReasonCode ? { reasonCode: compReasonCode } : {}),
            // Fix9: a manual refund row records cash handed back.
            ...(paymentType === 'refund' ? { amountBasis: 'cash' } : {}),
            paymentContract: paymentContractMetadata(paymentContract, { source: 'manual_pos_payment' }),
          },
          idempotencyKey,
          req.user.id,
          actingStaff?.staffUserId || null,
          order.location_id ?? null,
        ]
      );
      if (paymentApproval) {
        await linkApproval(client, paymentApproval.id, { paymentId: payment.id });
        paymentApproval.status = 'consumed';
        paymentApproval.payment_id = payment.id;
      }
      const reconciliation = await reconcilePosOrderPayment(client, orderId);
      if (reconciliation?.order) {
        await insertPosReceiptAudit(client, {
          restaurantId,
          order: reconciliation.order,
          eventType: paymentType === 'refund' ? 'payment_refunded' : 'payment_recorded',
          channel: 'Payment update',
          createdBy: req.user.id,
          reason: normalizeString(req.body.reason || req.body.note, 1000),
          metadata: {
            paymentId: payment.id,
            paymentType,
            amountCents,
            status,
            shiftId,
            ...(paymentApproval ? { approvalId: paymentApproval.id } : {}),
            ...(compReasonCode ? { reasonCode: compReasonCode } : {}),
            paymentContract: paymentContractMetadata(paymentContract),
          },
          actingStaffUserId: actingStaff?.staffUserId || null,
          idempotencyKey: idempotencyKey ? `receipt:${restaurantId}:${idempotencyKey}` : null,
        });
      }
      return {
        payment,
        ...(paymentApproval ? { approval: paymentApproval } : {}),
        ...(inventoryRestore ? { inventoryRestore } : {}),
        ...reconciliation,
      };
    });
    // P3-3-F07: a recorded POS refund notifies the customer in-app + email.
    // Replays are deduped by the notification idempotency key; best-effort
    // so a notification outage never blocks the refund response.
    if (paymentType === 'refund' && !result.replayed && result.order?.customer_id) {
      notifyRefundIssued({
        userId: result.order.customer_id,
        idempotencyKey: `pos-refund:${restaurantId}:${orderId}:${idempotencyKey || result.payment?.id || 'noref'}:issued`,
        amountCents,
        currency: result.order.currency_code,
        surface: 'pos_refund',
        referenceId: orderId,
        refundId: result.payment?.id || null,
        actionUrl: null,
      }).catch(() => { /* helper already logged */ });
    }
    // Cashback (slice C): a POS payment can make a completed ticket
    // paid (earn, cash share excluded) or refund it (cumulative
    // clawback). Best-effort; the sweep reconciles.
    require('../services/foodCashbackService').hookFoodCashback(
      orderId, paymentType === 'refund' ? 'refund' : 'earn');
    broadcastRestaurant(restaurant, 'food:pos:payment:recorded', result);
    // F-04: the deferred fire-on-pay creation broadcast: the KDS sees the
    // ticket only now that the kitchen ticket has actually fired.
    if (result.kitchenTicketFired && result.order && !result.replayed) {
      broadcastRestaurant(restaurant, 'food:order:created', {
        order: result.order,
        printerJobs: result.kitchenTicketJobs || [],
        runnerTask: null,
        fired: true,
      });
    }
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.createPosTerminalConnectionToken = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    // F-06: a connection token registers card readers, so it requires POS
    // permission (pos.use), not mere restaurant membership, and the token
    // is minted on the restaurant's Connect account.
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage']);
    const settings = safeJson(restaurant.settings);
    const location = normalizeString(
      settings.stripeTerminalLocationId || settings.stripe_terminal_location_id,
      255
    );
    const token = await posTerminal.createConnectionToken(location, { restaurantId });
    res.json({ secret: token.secret, location: location || null });
  } catch (err) {
    if (err.code === 'stripe_not_configured') {
      return next(new AppError('Stripe Terminal is not configured', 503, 'stripe_not_configured'));
    }
    if (err.code === 'restaurant_connect_account_missing') {
      return next(new AppError('This restaurant has not connected a Stripe account for POS Terminal', 409, 'restaurant_connect_account_missing'));
    }
    next(err);
  }
};

exports.createPosCardIntent = async (req, res, next) => {
  let reservedPayment = null;
  let createdIntent = null;
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    // F-06: reserving a Terminal payment moves money, so restaurant
    // membership alone must not mint a processor-backed card intent.
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'pos.manage']);
    const canManagePos = await hasRestaurantPermission(restaurant, req.user.id, 'pos.manage');
    const amountCents = parseCents(req.body.amountCents ?? req.body.amount_cents, 'amountCents');
    if (amountCents < 1) {
      throw new AppError('Validation failed', 400, 'validation_failed', { amountCents: 'Amount must be greater than zero' });
    }
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      200
    );
    if (!idempotencyKey) {
      throw new AppError('Idempotency-Key is required', 400, 'idempotency_key_required');
    }
    const shiftId = parsePositiveInt(req.body.shiftId || req.body.shift_id);
    const paymentContract = normalizeRestaurantPaymentMode(
      req.body.paymentMode || req.body.payment_mode,
      'pay_at_restaurant'
    );
    reservedPayment = await withTransaction(pool, async (client) => {
      const { rows: [order] } = await client.query(
        `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2
          ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}
          FOR UPDATE`,
        [orderId, restaurantId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!order) throw new AppError('Order not found', 404, 'order_not_found');
      const { rows: [existing] } = await client.query(
        `SELECT * FROM restaurant_pos_payments
          WHERE restaurant_id = $1 AND idempotency_key = $2`,
        [restaurantId, idempotencyKey]
      );
      if (existing) {
        if (Number(existing.food_order_id) !== orderId
          || existing.payment_type !== 'card'
          || Number(existing.amount_cents) !== amountCents) {
          throw new AppError(
            'Idempotency-Key was already used for a different payment request',
            409,
            'idempotency_key_conflict'
          );
        }
        // Fix7 H1: a replay that would mint a fresh Stripe intent
        // (no provider id yet) or hand back a pending reservation
        // re-checks collectability; a captured replay is history.
        if (existing.status === 'pending') {
          const payable = await loadFoodOrderPayable(client, order);
          try {
            // This reservation itself is inside posPendingCents, so
            // its own amount is not double-counted against it.
            assertPosCollectable(order, {
              ...payable,
              availableCents: payable.availableCents + amountCents,
            }, amountCents);
          } catch (gateErr) {
            // Fix8 F1: a reservation that can no longer collect (for
            // example a bonus restore became pending after it was
            // reserved) must not stay pending: the restore sweep
            // withholds beside pending counter money, so a stranded
            // reservation deadlocks both legs. Fail it in this
            // transaction, commit, then surface the gate refusal,
            // mirroring the capture path. A reservation already bound
            // to a Stripe intent stays pending here: only the capture
            // path may retire it, because it cancels the intent first.
            if (!existing.provider_payment_intent_id) {
              await client.query(
                `UPDATE restaurant_pos_payments
                  SET status = 'failed', note = COALESCE(note, $1), updated_at = NOW()
                WHERE id = $2 AND status = 'pending'`,
                [normalizeString(gateErr.message, 1000), existing.id]
              );
              await reconcilePosOrderPayment(client, orderId);
            }
            return { payment: existing, order, replayed: true, gateError: gateErr };
          }
        }
        return { payment: existing, order, replayed: true };
      }
      await requireOpenPosShift(client, restaurantId, shiftId, req.user.id, canManagePos, locationScope);
      // Fix7 H1: Terminal collection obeys the same shared payable
      // gate as manual POS (live session, net bonus, already paid).
      const payable = await loadFoodOrderPayable(client, order);
      assertPosCollectable(order, payable, amountCents);
      const { rows: [payment] } = await client.query(
        `INSERT INTO restaurant_pos_payments
           (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
            provider, idempotency_key, metadata, created_by, location_id)
         VALUES ($1,$2,$3,'card',$4,'pending','stripe_terminal',$5,$6,$7,$8)
         RETURNING *`,
        [
          restaurantId,
          orderId,
          shiftId,
          amountCents,
          idempotencyKey,
          {
            ...safeJson(req.body.metadata),
            paymentContract: paymentContractMetadata(paymentContract, { source: 'pos_card_intent' }),
          },
          req.user.id,
          order.location_id ?? null,
        ]
      );
      await reconcilePosOrderPayment(client, orderId);
      return { payment, order, replayed: false };
    });
    if (reservedPayment.gateError) throw reservedPayment.gateError;
    if (reservedPayment.replayed && reservedPayment.payment.provider_payment_intent_id) {
      return res.json({ payment: reservedPayment.payment, replayed: true });
    }
    createdIntent = await posTerminal.createPaymentIntent({
      amountCents,
      currency: reservedPayment.order.currency_code,
      idempotencyKey: `pos-intent:${restaurantId}:${idempotencyKey}`,
      metadata: {
        food_order_id: String(orderId),
        restaurant_id: String(restaurantId),
        business_id: String(restaurant.business_id),
        pos_payment_id: String(reservedPayment.payment.id),
        payment_mode: paymentContract.canonical,
      },
    });
    const usable = requireUsableTerminalIntent(createdIntent);
    createdIntent = { ...createdIntent, id: usable.id, client_secret: usable.clientSecret };
    const { rows: [payment] } = await pool.query(
      `UPDATE restaurant_pos_payments
          SET status = 'pending',
              provider_payment_intent_id = $1,
              reference = $1,
              metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
              updated_at = NOW()
        WHERE id = $3 AND restaurant_id = $4 AND status = 'pending'
        RETURNING *`,
      [createdIntent.id, JSON.stringify({ stripeStatus: createdIntent.status }), reservedPayment.payment.id, restaurantId]
    );
    if (!payment) throw new AppError('POS payment was not linked to its payment intent', 500, 'pos_payment_link_failed');
    broadcastRestaurant(restaurant, 'food:pos:card:intent:created', { payment });
    res.status(201).json({ payment, clientSecret: createdIntent.client_secret, replayed: false });
  } catch (err) {
    if (createdIntent?.id && !reservedPayment?.replayed) {
      await posTerminal.cancelPaymentIntent(createdIntent.id).catch((cancelErr) => logger.warn('Failed to cancel orphaned POS Terminal intent', {
        paymentIntentId: createdIntent.id,
        error: cancelErr.message,
      }));
    }
    if (reservedPayment?.payment?.id && !reservedPayment.replayed) {
      await pool.query(
        `UPDATE restaurant_pos_payments SET status = 'failed', note = $1, updated_at = NOW() WHERE id = $2`,
        [normalizeString(err.message, 1000), reservedPayment.payment.id]
      ).catch(() => {});
      await withTransaction(pool, (client) => reconcilePosOrderPayment(client, reservedPayment.payment.food_order_id)).catch(() => {});
    }
    if (err.code === 'stripe_not_configured') {
      return next(new AppError('Stripe Terminal is not configured', 503, 'stripe_not_configured'));
    }
    next(err);
  }
};

exports.capturePosCardPayment = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const paymentId = parsePositiveInt(req.params.paymentId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    // F-31: capturing a card payment moves money; membership alone is not
    // enough, the caller needs pos.use (or orders.manage).
    await assertRestaurantPermission(restaurant, req.user.id, ['pos.use', 'orders.manage']);
    const { rows: [payment] } = await pool.query(
      `SELECT * FROM restaurant_pos_payments
        WHERE id = $1 AND restaurant_id = $2 AND payment_type = 'card'
          ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}`,
      locationScope.mode === 'assigned'
        ? [paymentId, restaurantId, locationScope.location_ids]
        : [paymentId, restaurantId]
    );
    if (!payment) throw new AppError('POS payment not found', 404, 'pos_payment_not_found');
    if (!payment.provider_payment_intent_id) {
      throw new AppError('Card payment is missing its processor reference', 409, 'payment_processor_reference_missing');
    }
    let offlinePermit;
    const { rows: [captureOrder] } = await pool.query(
      'SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2',
      [payment.food_order_id, restaurantId]
    );
    if (!captureOrder) throw new AppError('Order not found', 404, 'order_not_found');
    if(payment.provider_account_id){
      await assertRestaurantPermission(restaurant,req.user.id,['pos.manage']);
      const {rows:[permit]}=await pool.query('SELECT * FROM restaurant_terminal_offline_permits WHERE pos_payment_id=$1 AND restaurant_id=$2',[payment.id,restaurantId]);
      if(!permit||!['forwarded','captured'].includes(permit.status))throw new AppError('Review the offline card outcome before capture',409,'terminal_offline_reconciliation_required');
      offlinePermit=permit;
    }
    if (payment.status !== 'captured') {
      if (payment.status !== 'pending') {
        throw new AppError('This card payment can no longer be captured', 409, 'payment_not_capturable');
      }
      // Fix7 H1: capture re-checks the order. A ticket cancelled,
      // refunded, comped, paid by another leg, or covered by a live
      // Checkout session since the intent was reserved must not
      // collect at the counter; cancel the intent instead.
      try {
        const payable = await loadFoodOrderPayable(pool, captureOrder);
        assertPosCollectable(captureOrder, {
          ...payable,
          availableCents: payable.availableCents + Number(payment.amount_cents || 0),
        }, Number(payment.amount_cents || 0));
      } catch (gateErr) {
        const cancelled = await posTerminal.cancelPaymentIntent(
          payment.provider_payment_intent_id).catch(() => null);
        if (cancelled?.status === 'canceled') {
          await pool.query(
            `UPDATE restaurant_pos_payments
                SET status = 'failed', note = COALESCE(note, $1), updated_at = NOW()
              WHERE id = $2 AND status = 'pending'`,
            [normalizeString(gateErr.message, 1000), payment.id]
          ).catch(() => {});
          await withTransaction(pool, (client) => reconcilePosOrderPayment(
            client, payment.food_order_id)).catch(() => {});
        }
        throw gateErr;
      }
    }
    const intent = await posTerminal.capturePaymentIntent(
      payment.provider_payment_intent_id,
      `pos-capture:${restaurantId}:${payment.id}`,
      payment.provider_account_id || null
    );
    if(offlinePermit&&(intent.status!=='succeeded'||Number(intent.amount_received)!==Number(payment.amount_cents)||intent.metadata?.offlineId!==offlinePermit.id))
      throw new AppError('Captured result needs reconciliation',409,'terminal_offline_intent_mismatch');
    // Fix9 MED: marking captured requires succeeded money for the
    // exact amount and currency. Anything else leaves the row
    // pending for the webhook; it is never settled on a hope.
    if (intent.status !== 'succeeded'
      || Number(intent.amount_received) !== Number(payment.amount_cents)
      || String(intent.currency || '').toLowerCase()
        !== String(captureOrder.currency_code || '').toLowerCase()) {
      throw new AppError('Captured amount does not match the POS payment', 409, 'pos_payment_verification_failed');
    }
    const result = await withTransaction(pool, async (client) => {
      await client.query('SELECT id FROM food_orders WHERE id=$1 FOR UPDATE',[payment.food_order_id]);
      const { rows: [capturedPayment] } = await client.query(
        `UPDATE restaurant_pos_payments
            SET status = 'captured',
                provider_charge_id = COALESCE($1, provider_charge_id),
                metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
                updated_at = NOW()
          WHERE id = $3 AND restaurant_id = $4 AND status IN ('pending','captured')
          RETURNING *`,
        [typeof intent.latest_charge === 'string' ? intent.latest_charge : null, JSON.stringify({ stripeStatus: intent.status }), payment.id, restaurantId]
      );
      if (!capturedPayment) throw new AppError('This card payment can no longer be captured', 409, 'payment_not_capturable');
      if(offlinePermit)await client.query("UPDATE restaurant_terminal_offline_permits SET status='captured' WHERE id=$1",[offlinePermit.id]);
      const reconciliation = await reconcilePosOrderPayment(client, payment.food_order_id);
      if (reconciliation?.order) {
        await insertPosReceiptAudit(client, {
          restaurantId,
          order: reconciliation.order,
          eventType: 'payment_recorded',
          channel: 'Payment update',
          createdBy: req.user.id,
          metadata: {
            paymentId: capturedPayment.id,
            paymentType: capturedPayment.payment_type,
            amountCents: capturedPayment.amount_cents,
            provider: capturedPayment.provider,
            providerPaymentIntentId: capturedPayment.provider_payment_intent_id,
          },
          idempotencyKey: `receipt:pos-capture:${restaurantId}:${payment.id}`,
        });
      }
      return { payment: capturedPayment, ...reconciliation };
    });
    broadcastRestaurant(restaurant, 'food:pos:card:captured', result);
    // Terminal capture can complete payment on a completed ticket;
    // earn hook is idempotent and sweep-backed (fix7 MED).
    require('../services/foodCashbackService').hookFoodCashback(payment.food_order_id, 'earn');
    // F-04: deferred fire-on-pay creation broadcast for card captures.
    if (result.kitchenTicketFired && result.order && !result.replayed) {
      broadcastRestaurant(restaurant, 'food:order:created', {
        order: result.order,
        printerJobs: result.kitchenTicketJobs || [],
        runnerTask: null,
        fired: true,
      });
    }
    res.json(result);
  } catch (err) {
    if (err.code === 'stripe_not_configured') {
      return next(new AppError('Stripe Terminal is not configured', 503, 'stripe_not_configured'));
    }
    if (err.code === 'payment_not_authorized') {
      return next(new AppError(err.message, 409, 'payment_not_authorized'));
    }
    next(err);
  }
};

exports.refundPosCardPayment = async (req, res, next) => {
  let reservation = null;
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const paymentId = parsePositiveInt(req.params.paymentId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertManage(restaurant, req.user.id);
    const amountCents = parseCents(req.body.amountCents ?? req.body.amount_cents, 'amountCents');
    if (amountCents < 1) {
      throw new AppError('Validation failed', 400, 'validation_failed', { amountCents: 'Amount must be greater than zero' });
    }
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      200
    );
    if (!idempotencyKey) throw new AppError('Idempotency-Key is required', 400, 'idempotency_key_required');
    // D-2701: restock lines are promised on the pending refund row and
    // executed only when the processor refund settles; a failed or pending
    // refund never restocks, and the promise counts against the line bound
    // so two pending refunds cannot promise the same dish unit twice.
    const restockItems = normalizeRestockItems(req.body.restockItems ?? req.body.restock_items);
    reservation = await withTransaction(pool, async (client) => {
      const { rows: [original] } = await client.query(
        `SELECT * FROM restaurant_pos_payments
          WHERE id = $1 AND restaurant_id = $2 AND payment_type = 'card'
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}
          FOR UPDATE`,
        locationScope.mode === 'assigned'
          ? [paymentId, restaurantId, locationScope.location_ids]
          : [paymentId, restaurantId]
      );
      if (!original) throw new AppError('POS payment not found', 404, 'pos_payment_not_found');
      if (original.status !== 'captured' || !original.provider_payment_intent_id) {
        throw new AppError('Only captured processor payments can be refunded', 409, 'payment_not_refundable');
      }
      const { rows: [existing] } = await client.query(
        `SELECT * FROM restaurant_pos_payments
          WHERE restaurant_id = $1 AND idempotency_key = $2`,
        [restaurantId, idempotencyKey]
      );
      if (existing) {
        const existingRestock = existing.metadata?.inventoryRestock?.lines || null;
        if (Number(existing.food_order_id) !== Number(original.food_order_id)
          || existing.payment_type !== 'refund'
          || Number(existing.amount_cents) !== amountCents
          || Number(existing.metadata?.originalPaymentId) !== Number(original.id)
          || JSON.stringify(existingRestock) !== JSON.stringify(restockItems)) {
          throw new AppError(
            'Idempotency-Key was already used for a different refund request',
            409,
            'idempotency_key_conflict'
          );
        }
        return { original, refundPayment: existing, replayed: true };
      }
      const { rows: [refundTotals] } = await client.query(
        `SELECT COALESCE(SUM(amount_cents), 0)::int AS reserved_refund_cents
           FROM restaurant_pos_payments
          WHERE restaurant_id = $1
            AND food_order_id = $2
            AND payment_type = 'refund'
            AND status IN ('pending','recorded','captured','refunded')
            AND metadata->>'originalPaymentId' = $3::text`,
        [restaurantId, original.food_order_id, original.id]
      );
      const refundableCents = Number(original.amount_cents) - Number(refundTotals.reserved_refund_cents || 0);
      if (amountCents > refundableCents) {
        throw new AppError('Refund exceeds the remaining captured amount', 409, 'refund_exceeds_payment', { refundableCents });
      }
      if (restockItems) {
        await assertRestockFeasible(client, {
          restaurantId, orderId: original.food_order_id, restockItems,
        });
      }
      const { rows: [refundPayment] } = await client.query(
        `INSERT INTO restaurant_pos_payments
           (restaurant_id, food_order_id, shift_id, payment_type, amount_cents, status,
            provider, provider_payment_intent_id, idempotency_key, note, metadata, created_by, location_id)
         VALUES ($1,$2,$3,'refund',$4,'pending','stripe_terminal',$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          restaurantId,
          original.food_order_id,
          original.shift_id,
          amountCents,
          original.provider_payment_intent_id,
          idempotencyKey,
          normalizeString(req.body.reason || req.body.note, 1000),
          JSON.stringify({
            originalPaymentId: original.id,
            ...(restockItems ? { inventoryRestock: { lines: restockItems } } : {}),
          }),
          req.user.id,
          original.location_id ?? null,
        ]
      );
      return { original, refundPayment, replayed: false };
    });
    if (reservation.replayed && reservation.refundPayment.provider_refund_id) {
      // A settled replay still completes a promised restock that a prior
      // attempt could not record; the restore itself is replay-safe.
      let inventoryRestore = null;
      if (restockItems && reservation.refundPayment.status === 'refunded') {
        inventoryRestore = await withTransaction(pool, (client) => restoreInventoryForRefundLines(client, {
          restaurantId,
          orderId: reservation.original.food_order_id,
          locationId: reservation.original.location_id ?? null,
          actorUserId: req.user.id,
          businessId: restaurant.business_id,
          restockItems,
          idempotencyKey,
        }));
      }
      return res.json({
        payment: reservation.refundPayment, replayed: true,
        ...(inventoryRestore ? { inventoryRestore } : {}),
      });
    }
    const refund = await posTerminal.createRefund({
      paymentIntentId: reservation.original.provider_payment_intent_id,
      accountId: reservation.original.provider_account_id || null,
      amountCents,
      idempotencyKey: `pos-refund:${restaurantId}:${idempotencyKey}`,
      metadata: {
        food_order_id: String(reservation.original.food_order_id),
        restaurant_id: String(restaurantId),
        pos_payment_id: String(reservation.original.id),
        pos_refund_payment_id: String(reservation.refundPayment.id),
      },
    });
    const result = await withTransaction(pool, async (client) => {
      const refundStatus = refund.status === 'succeeded' ? 'refunded' : refund.status === 'failed' ? 'failed' : 'pending';
      const { rows: [refundPayment] } = await client.query(
        // Monotonic (fix7 H8): refunded never regresses, and the
        // original's refunded total recomputes from settled rows
        // so a replay cannot increment it twice.
        `UPDATE restaurant_pos_payments
            SET status = CASE WHEN status = 'refunded' THEN status ELSE $1 END,
                provider_refund_id = COALESCE(provider_refund_id, $2),
                reference = COALESCE(reference, $2),
                metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
                updated_at = NOW()
          WHERE id = $4
          RETURNING *`,
        [refundStatus, refund.id, JSON.stringify({ stripeStatus: refund.status }), reservation.refundPayment.id]
      );
      if (refundPayment?.status === 'refunded') {
        await client.query(
          `UPDATE restaurant_pos_payments original
              SET refunded_amount_cents = LEAST(original.amount_cents, COALESCE((
                    SELECT SUM(r.amount_cents) FROM restaurant_pos_payments r
                     WHERE r.payment_type = 'refund' AND r.status = 'refunded'
                       AND r.metadata->>'originalPaymentId' = original.id::text
                  ), 0)),
                  updated_at = NOW()
            WHERE original.id = $1`,
          [reservation.original.id]
        );
      }
      const reconciliation = await reconcilePosOrderPayment(client, reservation.original.food_order_id);
      if (reconciliation?.order) {
        await insertPosReceiptAudit(client, {
          restaurantId,
          order: reconciliation.order,
          eventType: 'payment_refunded',
          channel: 'Payment update',
          createdBy: req.user.id,
          reason: normalizeString(req.body.reason || req.body.note, 1000),
          metadata: {
            paymentId: refundPayment.id,
            originalPaymentId: reservation.original.id,
            amountCents,
            providerRefundId: refund.id,
            refundStatus,
          },
          idempotencyKey: `receipt:pos-refund:${restaurantId}:${idempotencyKey}`,
        });
      }
      return { payment: refundPayment, ...reconciliation };
    });
    // D-2701: the processor money has settled outside our transaction, so
    // the restock runs in its own transaction after the refund row commits.
    // A restock failure never rewrites the settled money truth: it is
    // returned as inventoryRestoreError for manager follow-up and a replay
    // with the same key completes it.
    if (restockItems && result.payment?.status === 'refunded') {
      try {
        result.inventoryRestore = await withTransaction(pool, (client) => restoreInventoryForRefundLines(client, {
          restaurantId,
          orderId: reservation.original.food_order_id,
          locationId: reservation.original.location_id ?? null,
          actorUserId: req.user.id,
          businessId: restaurant.business_id,
          restockItems,
          idempotencyKey,
        }));
      } catch (restoreErr) {
        result.inventoryRestoreError = {
          code: restoreErr.code || 'inventory_restock_failed',
          message: restoreErr.message,
        };
      }
    } else if (restockItems) {
      result.inventoryRestockPending = result.payment?.status === 'pending';
    }
    // P3-3-F07: a settled processor card refund notifies the customer in-app
    // + email. Best-effort; the refund is settled.
    if (result.payment?.status === 'refunded' && result.order?.customer_id) {
      notifyRefundIssued({
        userId: result.order.customer_id,
        idempotencyKey: `pos-card-refund:${restaurantId}:${result.payment.id}:issued`,
        amountCents: Number(result.payment.amount_cents || amountCents),
        currency: result.order.currency_code,
        surface: 'pos_card_refund',
        referenceId: result.payment.food_order_id,
        refundId: result.payment.provider_refund_id || null,
        actionUrl: null,
      }).catch(() => { /* helper already logged */ });
    }
    broadcastRestaurant(restaurant, 'food:pos:card:refunded', result);
    require('../services/foodCashbackService').hookFoodCashback(
      reservation.original.food_order_id, 'refund');
    res.status(201).json(result);
  } catch (err) {
    if (reservation?.refundPayment?.id && !reservation.replayed) {
      await pool.query(
        `UPDATE restaurant_pos_payments SET status = 'failed', note = COALESCE(note, $1), updated_at = NOW() WHERE id = $2`,
        [normalizeString(err.message, 1000), reservation.refundPayment.id]
      ).catch(() => {});
    }
    if (err.code === 'stripe_not_configured') {
      return next(new AppError('Stripe Terminal is not configured', 503, 'stripe_not_configured'));
    }
    next(err);
  }
};

exports.getPosPaymentStatus = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const paymentId = parsePositiveInt(req.params.paymentId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    // Fix7 H10: a status read never mutates. It reports the payment,
    // the order as stored, and the shared payable calculation;
    // reconciliation belongs to money-moving writes and webhooks.
    const { rows: [payment] } = await pool.query(
      `SELECT * FROM restaurant_pos_payments
        WHERE id = $1 AND restaurant_id = $2
          ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}`,
      locationScope.mode === 'assigned'
        ? [paymentId, restaurantId, locationScope.location_ids]
        : [paymentId, restaurantId]
    );
    if (!payment) throw new AppError('POS payment not found', 404, 'pos_payment_not_found');
    const { rows: [order] } = await pool.query(
      'SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2',
      [payment.food_order_id, restaurantId]
    );
    const payable = order ? await loadFoodOrderPayable(pool, order) : null;
    const result = {
      payment,
      order: order || null,
      payable,
      totals: payable ? {
        paid_cents: payable.posSettledCents,
        refunded_cents: payable.posRefundedCents,
        net_paid_cents: payable.posNetCents,
        pending_cents: payable.posPendingCents,
      } : null,
    };
    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.reprintReceipt = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { rows: [order] } = await pool.query(
      `SELECT id, location_id, queue_number, guest_name, guest_phone, guest_email, table_label,
              order_source, fulfillment_type, status, payment_status,
              subtotal_cents, discount_cents, tax_cents, service_fee_cents,
              delivery_fee_cents, tip_cents, total_cents, currency_code,
              notes, created_at, updated_at
         FROM food_orders
        WHERE id = $1 AND restaurant_id = $2${locationScope.mode === 'assigned' ? ' AND location_id = ANY($3::bigint[])' : ''}`,
      locationScope.mode === 'assigned' ? [orderId, restaurantId, locationScope.location_ids] : [orderId, restaurantId]
    );
    if (!order) throw new AppError('Order not found', 404, 'order_not_found');
    const [{ rows: items }, { rows: modifiers }, { rows: payments }] = await Promise.all([
      pool.query(
        `SELECT id, menu_item_id, item_name, quantity, unit_price_cents,
                modifier_total_cents, line_total_cents, course_number, seat_number, special_instructions
           FROM food_order_items
          WHERE order_id = $1
          ORDER BY course_number ASC, id ASC`,
        [orderId]
      ),
      pool.query(
        `SELECT foim.order_item_id, foim.modifier_id, foim.modifier_name, foim.price_delta_cents
           FROM food_order_item_modifiers foim
           JOIN food_order_items foi ON foi.id = foim.order_item_id
          WHERE foi.order_id = $1
          ORDER BY foim.order_item_id ASC, foim.id ASC`,
        [orderId]
      ),
      pool.query(
        `SELECT id, payment_type, amount_cents, status, reference, created_at
           FROM restaurant_pos_payments
          WHERE restaurant_id = $1 AND food_order_id = $2
            AND status IN ('recorded','captured','refunded')
          ORDER BY created_at ASC, id ASC`,
        [restaurantId, orderId]
      ),
    ]);
    const receiptIdempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      200
    );
    let receiptEvent = await insertPosReceiptAudit(pool, {
      restaurantId,
      order,
      eventType: 'receipt_reprinted',
      channel: 'Printed',
      createdBy: req.user.id,
      reason: normalizeString(req.body.reason || req.body.note, 1000),
      metadata: {
        paymentCount: payments.length,
        itemCount: items.length,
      },
      idempotencyKey: receiptIdempotencyKey,
    });
    if (!receiptEvent && receiptIdempotencyKey) {
      const { rows: [existingEvent] } = await pool.query(
        `SELECT * FROM restaurant_pos_receipt_events
          WHERE restaurant_id = $1 AND idempotency_key = $2`,
        [restaurantId, receiptIdempotencyKey]
      );
      assertScopedLocation(locationScope,existingEvent?.location_id);
      if(String(existingEvent?.food_order_id)!==String(orderId))throw new AppError('Receipt retry targets another order',409,'idempotency_conflict');
      receiptEvent = existingEvent;
    }
    const modifiersByItem = new Map();
    for (const modifier of modifiers) {
      const key = String(modifier.order_item_id);
      if (!modifiersByItem.has(key)) modifiersByItem.set(key, []);
      modifiersByItem.get(key).push(modifier);
    }
    res.status(201).json({
      receiptEvent,
      receipt: {
        receiptNumber: String(receiptEvent.id),
        reprintedAt: receiptEvent.created_at,
        restaurant: {
          id: restaurant.id,
          name: restaurant.display_name,
          phone: restaurant.phone,
          addressStreet: restaurant.address_street,
          addressCity: restaurant.address_city,
          addressState: restaurant.address_state,
          addressZip: restaurant.address_zip,
        },
        order,
        items: items.map((item) => ({ ...item, modifiers: modifiersByItem.get(String(item.id)) || [] })),
        payments,
      },
    });
  } catch (err) {
    next(err);
  }
};

// F-21: resolves the store scope for a staff PIN. NULL keeps the legacy
// restaurant-wide PIN (valid at every store). A store id must belong to
// this restaurant, else the request fails closed.
async function resolveStaffPinLocation(db, restaurantId, locationId) {
  if (locationId === null || locationId === undefined || locationId === '') return null;
  const id = parsePositiveInt(locationId);
  if (!id) throw new AppError('Validation failed', 400, 'validation_failed', { locationId: 'Invalid store' });
  const { rows: [location] } = await db.query(
    'SELECT id FROM restaurant_locations WHERE id = $1 AND restaurant_id = $2',
    [id, restaurantId]
  );
  if (!location) throw new AppError('Location not found', 404, 'location_not_found');
  return id;
}

exports.setStaffPin = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const pin = normalizeString(req.body.pin, 12);
    if (!pin || !/^\d{4,12}$/.test(pin)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { pin: 'PIN must be 4-12 digits' });
    }
    const staffUserId = req.body.staffUserId || req.body.staff_user_id || null;
    const staffLabel = normalizeString(req.body.staffLabel || req.body.staff_label, 160);
    if (!staffUserId && !staffLabel) {
      throw new AppError('Validation failed', 400, 'validation_failed', { staffLabel: 'Staff label is required when staffUserId is missing' });
    }
    if (staffUserId) {
      try {
        await requireRestaurantAccess(staffUserId, restaurantId);
      } catch (err) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          staffUserId: 'Staff member must be active at this restaurant',
        });
      }
    }
    // F-21: PINs are scoped to a store. A locationId pins the value to one
    // store (reusable across stores, never twice in the same store); omitting
    // it keeps the legacy restaurant-wide PIN that works everywhere.
    const scopedRestaurant = await attachScope(restaurant,req.user.id);
    const scope = scopedRestaurant.locationScope;
    const requested = req.body.locationId ?? req.body.location_id ?? (scope.mode==='assigned' && scope.location_ids.length===1?scope.location_ids[0]:null);
    const locationId = await resolveStaffPinLocation(pool, restaurantId, requested);
    assertScopedLocation(scope,locationId);
    if(staffUserId && scope.mode==='assigned')await assertStaff({...scopedRestaurant,locationScope:{...scope,location_ids:[Number(locationId)]}},staffUserId,pool);
    // S-06: one PIN value per store. The digest identifies the target row
    // being (re)set so re-setting your own PIN is not a conflict, while a
    // value already held by anyone else at this store is refused
    // (previously the first bcrypt match won and label PINs duplicated).
    const pinDigest = staffPinDigest(restaurantId, pin);
    const { rows: digestRows } = await pool.query(
      `SELECT id, staff_user_id, staff_label FROM restaurant_staff_pins
        WHERE restaurant_id = $1 AND pin_digest = $2 AND is_active = TRUE
          AND location_id IS NOT DISTINCT FROM $3::bigint`,
      [restaurantId, pinDigest, locationId]
    );
    const targetClash = digestRows.find((row) => {
      if (staffUserId) return String(row.staff_user_id || '') !== String(staffUserId);
      return !(row.staff_user_id === null && staffLabel && row.staff_label === staffLabel);
    });
    if (targetClash) {
      throw new AppError(
        locationId ? 'This PIN is already in use at this store' : 'This PIN is already in use at this restaurant',
        409,
        'pin_already_in_use'
      );
    }
    const pinHash = await bcrypt.hash(pin, 10);
    const roleLabel = normalizeString(req.body.roleLabel || req.body.role_label, 120);
    let staffPin;
    try {
      staffPin = await withTransaction(pool, async (client) => {
        if (staffUserId) {
          // F-21: the owner upsert key is (restaurant, staff, store). An
          // explicit locked read replaces ON CONFLICT because the arbiter
          // cannot infer the NULLS NOT DISTINCT partial index.
          const { rows: [existing] } = await client.query(
            `SELECT id FROM restaurant_staff_pins
              WHERE restaurant_id = $1 AND staff_user_id = $2
                AND location_id IS NOT DISTINCT FROM $3::bigint
              FOR UPDATE`,
            [restaurantId, staffUserId, locationId]
          );
          if (existing) {
            const { rows: [updated] } = await client.query(
              `UPDATE restaurant_staff_pins
                  SET pin_hash = $1, pin_digest = $2,
                      staff_label = COALESCE($3, staff_label),
                      role_label = COALESCE($4, role_label),
                      is_active = TRUE, updated_at = NOW()
                WHERE id = $5
              RETURNING id, restaurant_id, staff_user_id, staff_label, role_label, is_active, location_id, updated_at`,
              [pinHash, pinDigest, staffLabel, roleLabel, existing.id]
            );
            return updated;
          }
          const { rows: [created] } = await client.query(
            `INSERT INTO restaurant_staff_pins
               (restaurant_id, staff_user_id, staff_label, pin_hash, pin_digest, role_label, is_active, created_by, location_id)
             VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8)
             RETURNING id, restaurant_id, staff_user_id, staff_label, role_label, is_active, location_id, updated_at`,
            [restaurantId, staffUserId, staffLabel, pinHash, pinDigest, roleLabel, req.user.id, locationId]
          );
          return created;
        }
        // Label-only PINs have no (restaurant_id, staff_user_id) conflict
        // target: rotate the active row carrying this label at this store,
        // else insert. The same label may exist at another store.
        const { rows: [existingLabelPin] } = await client.query(
          `SELECT id FROM restaurant_staff_pins
            WHERE restaurant_id = $1 AND staff_user_id IS NULL AND staff_label = $2 AND is_active = TRUE
              AND location_id IS NOT DISTINCT FROM $3::bigint
            ORDER BY updated_at DESC LIMIT 1
            FOR UPDATE`,
          [restaurantId, staffLabel, locationId]
        );
        if (existingLabelPin) {
          const { rows: [updated] } = await client.query(
            `UPDATE restaurant_staff_pins
                SET pin_hash = $1, pin_digest = $2,
                    role_label = COALESCE($3, role_label), updated_at = NOW()
              WHERE id = $4
              RETURNING id, restaurant_id, staff_user_id, staff_label, role_label, is_active, location_id, updated_at`,
            [pinHash, pinDigest, roleLabel, existingLabelPin.id]
          );
          return updated;
        }
        const { rows: [created] } = await client.query(
          `INSERT INTO restaurant_staff_pins
             (restaurant_id, staff_user_id, staff_label, pin_hash, pin_digest, role_label, is_active, created_by, location_id)
           VALUES ($1,NULL,$2,$3,$4,$5,TRUE,$6,$7)
           RETURNING id, restaurant_id, staff_user_id, staff_label, role_label, is_active, location_id, updated_at`,
          [restaurantId, staffLabel, pinHash, pinDigest, roleLabel, req.user.id, locationId]
        );
        return created;
      }, 'restaurant_set_staff_pin');
    } catch (err) {
      if (err.code === '23505') {
        throw new AppError(
          locationId ? 'This PIN is already in use at this store' : 'This PIN is already in use at this restaurant',
          409,
          'pin_already_in_use'
        );
      }
      throw err;
    }
    // S-16: PIN set/rotation is an auditable security event (the PIN
    // value itself is never logged).
    await logBusinessAction(req, {
      action: 'restaurant.staff_pin.updated',
      target_type: 'restaurant_staff_pin',
      target_id: staffPin.id,
      after_state: {
        staff_user_id: staffPin.staff_user_id,
        staff_label: staffPin.staff_label,
        role_label: staffPin.role_label,
        location_id: staffPin.location_id == null ? null : Number(staffPin.location_id),
        is_active: true,
      },
      business_id: restaurant.business_id,
    });
    res.status(201).json({ staffPin });
  } catch (err) {
    next(err);
  }
};

// Shared unlock path for validateStaffPin and the staff-session endpoints:
// validates the PIN (lockout + membership enforced in the service) and
// issues the staff sub-session. The device id comes from the paired
// device credential when present, else from the request body.
async function issueStaffSession(req, restaurant, restaurantId) {
  const pin = normalizeString(req.body.pin, 12);
  if (!pin) throw new AppError('Validation failed', 400, 'validation_failed', { pin: 'PIN is required' });
  let deviceId = req.restaurantDevice?.id
    || parsePositiveInt(req.body.deviceId || req.body.device_id);
  // F-21: the store scope comes from the paired device (always store-bound);
  // a body-supplied store is only honored alongside a verified device of
  // this restaurant, mirroring the deviceId rule below.
  let locationId = req.restaurantDevice?.location_id ?? null;
  if (deviceId && !req.restaurantDevice) {
    // A body-supplied device id is only honored when it names a real
    // device of this restaurant (attempts/sessions FK to it).
    const { rows: [device] } = await pool.query(
      'SELECT id, location_id FROM restaurant_app_devices WHERE id = $1 AND restaurant_id = $2',
      [deviceId, restaurantId]
    );
    if (!device) deviceId = null;
    else locationId = device.location_id;
  }
  if (locationId == null) {
    const bodyLocation = parsePositiveInt(req.body.locationId || req.body.location_id);
    if (bodyLocation && deviceId) locationId = bodyLocation;
  }
  const { pinRow, staff } = await validateStaffPinForRestaurant({ restaurantId, pin, deviceId, locationId });
  const { token, session, idleMinutes } = await createStaffSession({
    restaurantId,
    deviceId,
    pinRow,
    createdByUserId: req.user?.id || null,
    settings: restaurant?.settings,
  });
  return {
    token,
    session,
    idleMinutes,
    staff: {
      id: pinRow.id,
      pinId: pinRow.id,
      userId: pinRow.staff_user_id,
      label: pinRow.staff_label,
      roleLabel: pinRow.role_label,
      effectiveRole: staff.effectiveRole,
    },
  };
}

function staffSessionResponse(token, session, staff, idleMinutes) {
  return {
    token,
    sessionToken: token,
    expiresAt: session.expires_at,
    idleTimeoutSeconds: idleMinutes * 60,
    staff,
    staffSession: {
      id: session.id,
      token,
      expiresAt: session.expires_at,
      idleTimeoutSeconds: idleMinutes * 60,
      staff,
    },
  };
}

exports.validateStaffPin = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const { token, session, staff, idleMinutes } = await issueStaffSession(req, restaurant, restaurantId);
    return res.json({
      valid: true,
      staff,
      ...staffSessionResponse(token, session, staff, idleMinutes),
    });
  } catch (err) {
    if (err instanceof AppError && err.code === 'invalid_pin') {
      return res.status(401).json({ valid: false, error: { code: 'invalid_pin', message: 'Invalid staff PIN' } });
    }
    return next(err);
  }
};

exports.createStaffSession = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const { token, session, staff, idleMinutes } = await issueStaffSession(req, restaurant, restaurantId);
    return res.status(201).json(staffSessionResponse(token, session, staff, idleMinutes));
  } catch (err) {
    next(err);
  }
};

// Paired POS appliances have no user session; the device credential is
// the transport auth and the staff PIN is the person auth.
exports.authenticatePosDevice = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId);
    if (!restaurantId || !deviceId) {
      throw new AppError('Restaurant and device are required', 400, 'invalid_device_scope');
    }
    const device = await requireDeviceCredential(req, restaurantId, deviceId);
    assertDeviceApp(device, 'pos');
    req.restaurantDevice = device;
    next();
  } catch (err) {
    next(err);
  }
};

exports.createDeviceStaffSession = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const { rows: [restaurant] } = await pool.query(
      'SELECT id, settings FROM food_restaurants WHERE id = $1',
      [restaurantId]
    );
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { token, session, staff, idleMinutes } = await issueStaffSession(req, restaurant, restaurantId);
    return res.status(201).json(staffSessionResponse(token, session, staff, idleMinutes));
  } catch (err) {
    next(err);
  }
};

exports.getStaffSession = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireRestaurantAccess(req.user.id, restaurantId);
    const session = await resolveStaffSession(req, restaurantId);
    if (!session) {
      return res.status(401).json({ error: { code: 'staff_session_required', message: 'No active staff session' } });

    }
    const metadata = safeJson(session.metadata, {});
    return res.json({
      staffSession: {
        id: session.id,
        expiresAt: session.expires_at,
        idleTimeoutSeconds: (Number(metadata.idleMinutes) || 10) * 60,
        staff: {
          pinId: session.staff_pin_id,
          userId: session.staff_user_id,
          label: metadata.staffLabel || null,
          roleLabel: metadata.roleLabel || null,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.endStaffSession = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireRestaurantAccess(req.user.id, restaurantId);
    const token = staffSessionTokenFromRequest(req);
    const reason = normalizeString(req.body.reason, 40) || 'manual_lock';
    const session = await endStaffSession(token, reason);
    return res.json({ ended: Boolean(session), staffSession: session ? { id: session.id } : null });
  } catch (err) {
    next(err);
  }
};

exports.ackKitchenTicket = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId || req.body.orderId || req.body.order_id);
    let restaurant;
    let locationScope = null;
    if (req.displayDevice) {
      // Track B paired display: the pairing token is the authorization,
      // scoped to this restaurant's ticket actions only.
      const { rows: [displayRestaurant] } = await pool.query(
        'SELECT id, business_id, display_name, logo_url, settings, prep_time_min FROM food_restaurants WHERE id = $1',
        [restaurantId]
      );
      if (!displayRestaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
      restaurant = { ...displayRestaurant, effective_role: 'display_device' };
      // WP-067: a display paired to one store acknowledges that store's tickets only.
      if (req.displayDevice.locationId != null) {
        locationScope = { mode: 'assigned', location_ids: [Number(req.displayDevice.locationId)] };
      }
    } else {
      restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
      await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.update', 'kitchen.manage', 'orders.manage']);
      locationScope = await getLocationScope(restaurant, req.user.id);
    }
    if (!orderId) throw new AppError('Validation failed', 400, 'validation_failed', { orderId: 'Order is required' });
    const requestedStatus = normalizeString(req.body.status || req.body.toStatus || req.body.to_status, 32);
    const startPreparing = asBool(req.body.startPreparing ?? req.body.start_preparing, false);
    const nextStatus = requestedStatus || (startPreparing ? 'preparing' : 'accepted');
    if (!['accepted', 'preparing'].includes(nextStatus)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Kitchen ack status must be accepted or preparing' });
    }
    const reason = normalizeString(req.body.reason || req.body.note, 1000);
    const promisedAt = req.body.promisedAt || req.body.promised_at || null;
    const prepTimeMin = parseOptionalInteger(
      req.body.prepTimeMin ?? req.body.prep_time_min,
      'prepTimeMin',
      1,
      240
    ) || Number(restaurant.prep_time_min || 15);

    const result = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT *
           FROM food_orders
          WHERE id = $1 AND restaurant_id = $2
            ${locationScope?.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}
          FOR UPDATE`,
        locationScope?.mode === 'assigned' ? [orderId, restaurantId, locationScope.location_ids] : [orderId, restaurantId]
      );
      if (!existing) throw new AppError('Order not found', 404, 'order_not_found');
      if (['completed', 'cancelled', 'refunded'].includes(existing.status)) {
        throw new AppError('Kitchen ticket is already terminal', 409, 'kitchen_ticket_terminal');
      }
      const { rows: [order] } = await client.query(
        `UPDATE food_orders
            -- WP-067: explicit casts — $1 was inferred as both varchar and text
            -- (500 on every ack), and accepted_at compared the promised time ($2).
            SET status = CASE
                  WHEN status = 'received' THEN $1::varchar
                  WHEN status = 'accepted' AND $1::text = 'preparing' THEN 'preparing'
                  ELSE status
                END,
                accepted_at = CASE
                  WHEN $1::text IN ('accepted','preparing')
                    THEN COALESCE(accepted_at, NOW())
                  ELSE accepted_at
                END,
                kitchen_stage = CASE
                  WHEN $1::text = 'preparing' THEN 'preparing'
                  ELSE 'acknowledged'
                END,
                kitchen_acknowledged_at = COALESCE(kitchen_acknowledged_at, NOW()),
                preparation_started_at = CASE
                  WHEN $1::text = 'preparing' THEN COALESCE(preparation_started_at, NOW())
                  ELSE preparation_started_at
                END,
                promised_at = COALESCE($2::timestamptz, promised_at, NOW() + ($3::int * INTERVAL '1 minute')),
                updated_at = NOW()
          WHERE id = $4 AND restaurant_id = $5
            ${locationScope?.mode === 'assigned' ? 'AND location_id = ANY($6::bigint[])' : ''}
          RETURNING *`,
        [nextStatus, promisedAt, prepTimeMin, orderId, restaurantId, ...(locationScope?.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      const { rows: [event] } = await client.query(
        `INSERT INTO restaurant_kitchen_events
           (restaurant_id, food_order_id, event_type, from_status, to_status,
            station_label, reason, metadata, created_by)
         VALUES ($1,$2,'ticket_ack',$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
          restaurantId,
          orderId,
          existing.status,
          order.status,
          normalizeString(req.body.stationLabel || req.body.station_label, 80),
          reason,
          JSON.stringify({
            prepTimeMin,
            promisedAt: promisedAt || order.promised_at || null,
            source: 'kitchen_ack',
            ...safeJson(req.body.metadata),
          }),
          req.user?.id || null,
        ]
      );
      return { order, event };
    }, 'restaurant_kitchen_ticket_ack');

    broadcastRestaurant(restaurant, 'food:kitchen:ticket:ack', {
      ...result,
      restaurantId,
      cursor: Number(result.event.id),
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
};


async function screenKitchenContext(req, restaurantId, elevated = false) {
 // Track B paired display: the pairing token is the authorization, scoped to
 // this restaurant's ticket actions only (defense in depth: the middleware
 // already matched the pairing to :restaurantId).
 if (req.displayDevice) {
  if (String(req.displayDevice.restaurantId) !== String(restaurantId)) throw new AppError('Operation requires authorized staff',403,'forbidden');
  const {rows:[displayRestaurant]}=await pool.query('SELECT id, business_id, settings, prep_time_min FROM food_restaurants WHERE id=$1',[restaurantId]);
  if(!displayRestaurant) throw new AppError('Restaurant not found',404,'restaurant_not_found');
  return {...displayRestaurant,effective_role:'display_device'};
 }
 if (!req.screenDevice) {
  const restaurant=await requireRestaurantAccess(req.user.id,restaurantId);
  await assertRestaurantPermission(restaurant,req.user.id,elevated?['kitchen.manage','orders.manage']:['kitchen.update','kitchen.manage','orders.manage']);
  return { ...restaurant, locationScope: await getLocationScope(restaurant, req.user.id) };
 }
 const device=req.screenDevice;
 if(elevated || device.app_key!=='kitchen' || String(device.restaurant_id)!==String(restaurantId)) throw new AppError('Operation requires authorized staff',403,'forbidden');
 const {rows:[restaurant]}=await pool.query('SELECT * FROM food_restaurants WHERE id=$1',[restaurantId]);
 if(!restaurant?.screens_v2_enabled)throw new AppError('Managed screens are disabled',409,'screens_disabled');
 return {...restaurant,effective_role:'screen_device'};
}
function screenRevision(req,row) {
 if(req.body.expectedRevision!==undefined && String(req.body.expectedRevision)!==String(row.screen_revision)) throw new AppError('Ticket changed; refresh before retrying',409,'screen_revision_conflict',{currentRevision:row.screen_revision,currentState:{id:row.id,status:row.status,kitchenStatus:row.kitchen_status,revision:row.screen_revision}});
 if(req.screenDevice && String(req.screenDevice.location_id||'')!==String(row.location_id||''))throw new AppError('Wrong device location',403,'screen_location_mismatch');
 if(req.displayDevice && req.displayDevice.locationId != null && String(req.displayDevice.locationId)!==String(row.location_id||''))throw new AppError('Wrong display store',403,'display_location_mismatch');
 if(req.screenDevice){const paymentMode=(row.order_metadata||row.metadata||{}).paymentMode;if(['pay_now','oxsteed_credit','wallet_credit','wallet'].includes(paymentMode)&&(row.order_payment_status||row.payment_status)!=='paid')throw new AppError('Payment confirmation required before preparation',409,'order_payment_pending');}
}

exports.performKitchenOrderAction = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId || req.body.orderId || req.body.order_id);
    const restaurant = await screenKitchenContext(req, restaurantId, req.body.action === 'reopen');
    const action = normalizeString(req.body.action, 32);
    if (!orderId) throw new AppError('Validation failed', 400, 'validation_failed', { orderId: 'Order is required' });
    if (!KITCHEN_ORDER_ACTIONS.has(action)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { action: 'Unsupported kitchen order action' });
    }
    const elevated = action === 'reopen';
    const reason = normalizeString(req.body.reason || req.body.note, 1000);
    if ((action === 'reopen' || action === 'delay') && !reason) {
      throw new AppError('Validation failed', 400, 'validation_failed', { reason: 'A reason is required' });
    }
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      160
    );

    const result = await withTransaction(pool, async (client) => {
      if (idempotencyKey) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`kitchen-order:${restaurantId}:${idempotencyKey}`]
        );
        const { rows: [existingEvent] } = await client.query(
          `SELECT * FROM restaurant_kitchen_events
            WHERE restaurant_id = $1 AND idempotency_key = $2`,
          [restaurantId, idempotencyKey]
        );
        if (existingEvent) {
          if(req.body.expectedRevision!==undefined&&(String(existingEvent.food_order_id)!==String(orderId)||existingEvent.event_type!==`order_${action}`))throw new AppError('Operation ID already used',409,'screen_idempotency_conflict');
          const { rows: [replayedOrder] } = await client.query(
            `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
            [existingEvent.food_order_id, restaurantId]
          );
          if (restaurant.locationScope?.mode === 'assigned'
            && !restaurant.locationScope.location_ids.includes(Number(replayedOrder?.location_id))) {
            throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
          }
          if(req.screenDevice&&String(replayedOrder?.location_id||'')!==String(req.screenDevice.location_id||''))throw new AppError('Wrong device location',403,'screen_location_mismatch');
          return { order: replayedOrder, event: existingEvent, replayed: true };
        }
      }

      const { rows: [existing] } = await client.query(
        `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2 FOR UPDATE`,
        [orderId, restaurantId]
      );
      if (!existing) throw new AppError('Order not found', 404, 'order_not_found');
      if (restaurant.locationScope?.mode === 'assigned'
        && !restaurant.locationScope.location_ids.includes(Number(existing.location_id))) {
        throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
      }
      screenRevision(req,existing);
      if(req.screenDevice?.config?.screenRole!=='expeditor' && req.screenDevice && ['ready_for_check','finish_check','hand_off'].includes(action))throw new AppError('Expeditor screen required',403,'forbidden');
      if (['completed', 'cancelled', 'refunded'].includes(existing.status)) {
        throw new AppError('Kitchen ticket is already terminal', 409, 'kitchen_ticket_terminal');
      }

      let nextStatus = existing.status;
      let nextStage = existing.kitchen_stage || (existing.status === 'preparing' ? 'preparing' : 'new');
      if (action === 'acknowledge') {
        if (existing.status !== 'received') {
          throw new AppError('Only new orders can be acknowledged', 409, 'illegal_kitchen_transition');
        }
        nextStatus = 'accepted';
        nextStage = 'acknowledged';
      } else if (action === 'start') {
        if (!['received', 'accepted'].includes(existing.status)) {
          throw new AppError('Only new or acknowledged orders can start preparation', 409, 'illegal_kitchen_transition');
        }
        nextStatus = 'preparing';
        nextStage = 'preparing';
      } else if (action === 'ready_for_check') {
        if (!['accepted', 'preparing'].includes(existing.status)) {
          throw new AppError('Start preparation before quality check', 409, 'illegal_kitchen_transition');
        }
        const { rows: [readiness] } = await client.query(
          `SELECT COUNT(*)::int AS total_items,
                  COUNT(*) FILTER (WHERE kitchen_status IN ('ready','bumped','cancelled'))::int AS finished_items
             FROM food_order_items WHERE order_id = $1`,
          [orderId]
        );
        const totalItems = Number(readiness?.total_items || 0);
        const finishedItems = Number(readiness?.finished_items || 0);
        if (totalItems > 0 && finishedItems < totalItems) {
          throw new AppError('Finish every required item before quality check', 409, 'kitchen_items_incomplete', {
            totalItems,
            finishedItems,
          });
        }
        nextStatus = 'preparing';
        nextStage = 'quality_check';
      } else if (action === 'reopen') {
        if (!['quality_check', 'ready'].includes(nextStage) && existing.status !== 'ready') {
          throw new AppError('Only checked or ready orders can be reopened', 409, 'illegal_kitchen_transition');
        }
        nextStatus = 'preparing';
        nextStage = 'preparing';
      }

      const { rows: [order] } = await client.query(
        `UPDATE food_orders
            SET status = $1,
                kitchen_stage = $2,
                ready_at = CASE WHEN $1='ready' THEN COALESCE(ready_at,NOW()) ELSE ready_at END,
                completed_at = CASE WHEN $1='completed' THEN COALESCE(completed_at,NOW()) ELSE completed_at END,
                accepted_at = COALESCE(accepted_at, NOW()),
                kitchen_acknowledged_at = CASE
                  WHEN $2 IN ('acknowledged','preparing','quality_check','ready')
                    THEN COALESCE(kitchen_acknowledged_at, NOW())
                  ELSE kitchen_acknowledged_at
                END,
                preparation_started_at = CASE
                  WHEN $2 IN ('preparing','quality_check','ready')
                    THEN COALESCE(preparation_started_at, NOW())
                  ELSE preparation_started_at
                END,
                quality_check_at = CASE
                  WHEN $2 = 'quality_check' THEN COALESCE(quality_check_at, NOW())
                  ELSE quality_check_at
                END,
                updated_at = NOW()
          WHERE id = $3 AND restaurant_id = $4
          RETURNING *`,
        [nextStatus, nextStage, orderId, restaurantId]
      );
      const { rows: [event] } = await client.query(
        `INSERT INTO restaurant_kitchen_events
           (restaurant_id, food_order_id, event_type, from_status, to_status,
            station_label, reason, metadata, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)
         RETURNING *`,
        [
          restaurantId,
          orderId,
          `order_${action}`,
          existing.status,
          order.status,
          normalizeString(req.body.stationLabel || req.body.station_label, 80),
          reason,
          JSON.stringify({
            action,
            fromKitchenStage: existing.kitchen_stage || null,
            toKitchenStage: order.kitchen_stage || null,
            actorRole: restaurant.effective_role || null,
            ...safeJson(req.body.metadata),
          }),
          idempotencyKey,
          req.user?.id || null,
        ]
      );
      return { order, event, replayed: false };
    }, `restaurant_kitchen_order_${action}`);

    broadcastRestaurant(restaurant, 'food:kitchen:order:action', {
      ...result,
      restaurantId,
      cursor: Number(result.event.id),
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.recordKitchenEvent = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.update', 'kitchen.manage', 'orders.manage']);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const orderId = parsePositiveInt(req.body.orderId || req.body.order_id);
    const orderItemId = parsePositiveInt(req.body.orderItemId || req.body.order_item_id);
    const eventType = normalizeString(req.body.eventType || req.body.event_type, 48) || 'status';
    const toStatus = normalizeString(req.body.toStatus || req.body.to_status, 48);
    if (orderItemId && toStatus && !KITCHEN_ITEM_STATUS.has(toStatus)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { toStatus: 'Unsupported kitchen item status' });
    }
    if (orderItemId && toStatus) {
      throw new AppError(
        'Item status changes must use the kitchen item action endpoint',
        409,
        'kitchen_action_required'
      );
    }
    let order = null;
    if (orderId) {
      const { rows: [loadedOrder] } = await pool.query(
        `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2${locationScope.mode === 'assigned' ? ' AND location_id = ANY($3::bigint[])' : ''}`,
        locationScope.mode === 'assigned' ? [orderId, restaurantId, locationScope.location_ids] : [orderId, restaurantId]
      );
      if (!loadedOrder) throw new AppError('Order not found', 404, 'order_not_found');
      order = loadedOrder;
    } else if (orderItemId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { orderId: 'Order is required for an item event' });
    }
    let fromStatus = normalizeString(req.body.fromStatus || req.body.from_status, 48);
    const { rows: [event] } = await pool.query(
      `INSERT INTO restaurant_kitchen_events
         (restaurant_id, food_order_id, food_order_item_id, event_type, from_status, to_status,
          station_label, reason, metadata, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING *`,
      [
        restaurantId,
        orderId,
        orderItemId,
        eventType,
        fromStatus,
        toStatus,
        normalizeString(req.body.stationLabel || req.body.station_label, 80),
        normalizeString(req.body.reason, 1000),
        JSON.stringify(safeJson(req.body.metadata)),
        req.user.id,
      ]
    );
    broadcastRestaurant(restaurant, 'food:kitchen:event', {
      order,
      event,
      restaurantId,
      cursor: Number(event.id),
    });
    res.status(201).json({ event });
  } catch (err) {
    next(err);
  }
};

exports.getKitchenFeed = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const station = normalizeString(req.query.station, 80);
    const deviceId = parsePositiveInt(req.params.deviceId || req.query.deviceId || req.query.device_id);
    const requestedCursor = req.query.sinceEventId ?? req.query.since_event_id ?? req.query.cursor;
    let sinceEventId = parsePositiveInt(requestedCursor, 0) || 0;
    let device = null;
    let restaurant = null;
    let locationScope = null;
    if (req.displayDevice) {
      // Track B paired display: the pairing token is the authorization,
      // scoped to this restaurant's ticket feed only. Mirrors the minimal
      // context of the restaurant_app_devices branch below.
      const { rows: [displayRestaurant] } = await pool.query(
        'SELECT id, business_id, display_name, logo_url, settings, prep_time_min FROM food_restaurants WHERE id = $1',
        [restaurantId]
      );
      if (!displayRestaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
      restaurant = { ...displayRestaurant, effective_role: 'display_device' };
    } else if (req.user?.id) {
      restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
      await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.view', 'kitchen.update', 'kitchen.manage', 'orders.manage']);
      locationScope = await getLocationScope(restaurant, req.user.id);
    } else if (!deviceId) {
      throw new AppError('Device credential is required', 401, 'device_credential_required');
    }
    if (deviceId) {
      const credentialDevice = await requireDeviceCredential(req, restaurantId, deviceId);
      assertDeviceApp(credentialDevice, 'kitchen');
      const { rows: [pairedDevice] } = await pool.query(
        `SELECT id, restaurant_id, app_key, device_name, mode, location_id, status, config,
                last_kitchen_event_id, last_sync_at, sync_status, sync_error, config_version,
                app_version, platform, last_seen_at, paired_at,
                (SELECT fr.settings FROM food_restaurants fr WHERE fr.id = restaurant_app_devices.restaurant_id) AS restaurant_settings,
                (SELECT fr.display_name FROM food_restaurants fr WHERE fr.id = restaurant_app_devices.restaurant_id) AS restaurant_display_name,
                (SELECT fr.logo_url FROM food_restaurants fr WHERE fr.id = restaurant_app_devices.restaurant_id) AS restaurant_logo_url,
                (SELECT fr.prep_time_min FROM food_restaurants fr WHERE fr.id = restaurant_app_devices.restaurant_id) AS restaurant_prep_time_min
           FROM restaurant_app_devices
          WHERE id = $1 AND restaurant_id = $2 AND app_key = 'kitchen' AND status = 'paired'`,
        [deviceId, restaurantId]
      );
      if (!pairedDevice) throw new AppError('Kitchen device not found', 404, 'kitchen_device_not_found');
      device = pairedDevice;
      restaurant = {
        id: restaurantId,
        display_name: pairedDevice.restaurant_display_name || null,
        logo_url: pairedDevice.restaurant_logo_url || null,
        settings: pairedDevice.restaurant_settings || {},
        prep_time_min: pairedDevice.restaurant_prep_time_min || null,
      };
      if (requestedCursor === undefined) sinceEventId = Number(device.last_kitchen_event_id || 0);
    }
    const params = [restaurantId];
    let itemFilter = '';
    let itemHaving = '';
    if (station) {
      params.push(station);
      itemFilter = `AND (foi.station_label = $${params.length} OR foi.station_label IS NULL)`;
      itemHaving = 'HAVING COUNT(foi.id) > 0';
    }
    // WP-067: a display paired to one store sees that store's feed only.
    const feedLocationIds = device?.location_id
      ? [Number(device.location_id)]
      : req.displayDevice?.locationId != null
        ? [Number(req.displayDevice.locationId)]
      : locationScope?.mode === 'assigned'
        ? locationScope.location_ids
        : null;
    let locationFilter = '';
    if (feedLocationIds) {
      params.push(feedLocationIds);
      locationFilter = `AND fo.location_id = ANY($${params.length}::bigint[])`;
    }
    // G8-5: item modifiers ride the feed as an array of names, the
    // shape FoodKitchenPage renders and the POS/printer feeds already
    // send; without this the KDS showed no modifiers at all.
    const { rows: orders } = await pool.query(
      `SELECT fo.id, fo.restaurant_id, fo.business_id, fo.order_source, fo.location_id,
              (SELECT rl.name FROM restaurant_locations rl WHERE rl.id = fo.location_id) AS location_name,
              fo.fulfillment_type, fo.status, fo.payment_status,
              fo.currency_code, fo.table_label, fo.table_id, fo.covers, fo.queue_number,
              fo.promised_at, fo.created_at, fo.updated_at,
              fo.accepted_at, fo.ready_at, fo.completed_at,
              fo.kitchen_stage, fo.preparation_started_at, fo.pickup_code_verified_at,
              COALESCE(json_agg(json_build_object(
                'id', foi.id,
                'menuItemId', foi.menu_item_id,
                'itemName', foi.item_name,
                'quantity', foi.quantity,
                'courseNumber', foi.course_number,
                'seatNumber', foi.seat_number,
                'kitchenStatus', foi.kitchen_status,
                'stationLabel', foi.station_label,
                'bumpedAt', foi.bumped_at,
                'kitchenStartedAt', foi.kitchen_started_at,
                'delayedAt', foi.delayed_at,
                'delayReason', foi.delay_reason,
                'targetPrepSeconds', foi.target_prep_seconds,
                'elapsedPrepSeconds', GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - COALESCE(foi.kitchen_started_at, fo.created_at))))::int),
                'specialInstructions', foi.special_instructions,
                'modifiers', COALESCE((SELECT json_agg(m.modifier_name ORDER BY m.id)
                                         FROM food_order_item_modifiers m
                                        WHERE m.order_item_id = foi.id), '[]'::json)
              ) ORDER BY foi.course_number, foi.id) FILTER (WHERE foi.id IS NOT NULL), '[]') AS items
         FROM food_orders fo
         LEFT JOIN food_order_items foi
           ON foi.order_id = fo.id
          ${itemFilter}
        WHERE fo.restaurant_id = $1
          ${locationFilter}
          AND fo.status IN ('received','accepted','preparing','ready')
          AND (fo.kitchen_ticket_fired_at IS NOT NULL
               OR COALESCE(fo.metadata->>'kitchenFireMode', 'on_send') <> 'on_pay')
          AND fo.created_at >= NOW() - INTERVAL '1 day'
          AND (fo.scheduled_for IS NULL OR fo.scheduled_for <= NOW() + (COALESCE((SELECT fr.prep_time_min FROM food_restaurants fr WHERE fr.id = fo.restaurant_id), 30) * INTERVAL '1 minute'))
        GROUP BY fo.id
        ${itemHaving}
        ORDER BY
          CASE fo.status
            WHEN 'received' THEN 1
            WHEN 'accepted' THEN 2
            WHEN 'preparing' THEN 3
            WHEN 'ready' THEN 4
            ELSE 5
          END,
          fo.promised_at ASC NULLS LAST,
          fo.created_at ASC
        LIMIT 100`,
      params
    );
    const eventParams = [restaurantId, sinceEventId];
    const eventLocationFilter = feedLocationIds
      ? ` AND location_id = ANY($${eventParams.push(feedLocationIds)}::bigint[])`
      : '';
    const { rows: events } = await pool.query(
      `SELECT *
         FROM restaurant_kitchen_events
        WHERE restaurant_id = $1
          AND id > $2
          ${eventLocationFilter}
        ORDER BY id ASC
        LIMIT 100`,
      eventParams
    );
    const cursor = events.length ? Number(events[events.length - 1].id) : sinceEventId;
    res.json({
      restaurant: {
        id: restaurantId,
        display_name: restaurant?.display_name || null,
        logo_url: restaurant?.logo_url || null,
      },
      orders,
      events,
      cursor,
      hasMore: events.length === 100,
      device: publicDevice(device),
      contract: device ? deviceRouteContract(device, { restaurantId }) : null,
      serverTime: new Date().toISOString(),
      nextPollAfterMs: events.length ? 250 : 2000,
      workflow: (() => {
        const kitchenPrep = safeJson(restaurant?.settings?.kitchenPrep || restaurant?.settings?.kitchen_prep, {});
        return {
          requireQualityCheck: kitchenPrep.requireQualityCheck !== false && kitchenPrep.require_quality_check !== false,
          handoffDisplaySeconds: Math.max(0, Math.min(120, Number(
            kitchenPrep.handoffDisplaySeconds ?? kitchenPrep.handoff_display_seconds ?? 15
          ) || 0)),
        };
      })(),
    });
  } catch (err) {
    next(err);
  }
};

exports.ackKitchenFeed = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const deviceId = parsePositiveInt(req.params.deviceId || req.body.deviceId || req.body.device_id);
    const cursor = parsePositiveInt(req.body.cursor || req.body.lastKitchenEventId || req.body.last_kitchen_event_id, 0) || 0;
    let locationScope = null;
    if (req.user?.id) {
      const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
      await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.update', 'kitchen.manage', 'orders.manage']);
      locationScope = await getLocationScope(restaurant, req.user.id);
    } else if (!deviceId) {
      throw new AppError('Device credential is required', 401, 'device_credential_required');
    }
    const credentialDevice = await requireDeviceCredential(req, restaurantId, deviceId);
    assertDeviceApp(credentialDevice, 'kitchen');
    if (locationScope?.mode === 'assigned'
      && (!credentialDevice.location_id || !locationScope.location_ids.includes(Number(credentialDevice.location_id)))) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    const { rows: [device] } = await pool.query(
      `UPDATE restaurant_app_devices d
          SET last_kitchen_event_id = GREATEST(
                d.last_kitchen_event_id,
                LEAST($1, COALESCE((
                  SELECT MAX(e.id) FROM restaurant_kitchen_events e
                   WHERE e.restaurant_id = $2 AND e.location_id = d.location_id
                ), 0))
              ),
              last_sync_at = NOW(),
              last_seen_at = NOW(),
              sync_status = 'healthy',
              sync_error = NULL,
              updated_at = NOW()
        WHERE d.id = $3
          AND d.restaurant_id = $2
          AND d.app_key = 'kitchen'
          AND d.status = 'paired'
        RETURNING id, restaurant_id, device_name, last_kitchen_event_id, last_sync_at, sync_status`,
      [cursor, restaurantId, deviceId]
    );
    if (!device) throw new AppError('Kitchen device not found', 404, 'kitchen_device_not_found');
    res.json({
      device: publicDevice(device),
      contract: deviceRouteContract(device, { restaurantId }),
      cursor: Number(device.last_kitchen_event_id),
      lastKitchenEventId: Number(device.last_kitchen_event_id),
      last_kitchen_event_id: Number(device.last_kitchen_event_id),
    });
  } catch (err) {
    next(err);
  }
};

exports.performKitchenItemAction = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderItemId = parsePositiveInt(req.params.orderItemId || req.body.orderItemId || req.body.order_item_id);
    const restaurant = await screenKitchenContext(req, restaurantId);
    const action = normalizeString(req.body.action, 32);
    if (!KITCHEN_ACTIONS.has(action)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { action: 'Unsupported kitchen action' });
    }
    const actionToStatus = {
      start: 'preparing',
      prepare: 'preparing',
      ready: 'ready',
      bump: 'bumped',
      recall: 'preparing',
      hold: 'held',
      delay: 'delayed',
      problem: 'problem',
      cancel: 'cancelled',
    };
    const toStatus = actionToStatus[action];
    const stationLabel = normalizeString(req.body.stationLabel || req.body.station_label, 80);
    const reason = normalizeString(req.body.reason, 1000);
    const targetPrepSeconds = parsePositiveInt(req.body.targetPrepSeconds || req.body.target_prep_seconds);
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      160
    );

    const result = await withTransaction(pool, async (client) => {
      if (idempotencyKey) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`kitchen-item:${restaurantId}:${idempotencyKey}`]
        );
        const { rows: [existingEvent] } = await client.query(
          `SELECT * FROM restaurant_kitchen_events
            WHERE restaurant_id = $1 AND idempotency_key = $2`,
          [restaurantId, idempotencyKey]
        );
        if (existingEvent) {
          if(req.body.expectedRevision!==undefined&&(String(existingEvent.food_order_item_id)!==String(orderItemId)||existingEvent.event_type!==`item_${action}`))throw new AppError('Operation ID already used',409,'screen_idempotency_conflict');
          const { rows: [replayedItem] } = await client.query(
            `SELECT * FROM food_order_items WHERE id = $1`,
            [existingEvent.food_order_item_id]
          );
          const { rows: [replayedOrder] } = await client.query(
            `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
            [existingEvent.food_order_id, restaurantId]
          );
          if (restaurant.locationScope?.mode === 'assigned'
            && !restaurant.locationScope.location_ids.includes(Number(replayedOrder?.location_id))) {
            throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
          }
          if(req.screenDevice&&String(replayedOrder?.location_id||'')!==String(req.screenDevice.location_id||''))throw new AppError('Wrong device location',403,'screen_location_mismatch');
          return { item: replayedItem, order: replayedOrder, event: existingEvent, replayed: true };
        }
      }
      const { rows: [existing] } = await client.query(
        `SELECT foi.*, fo.restaurant_id, fo.business_id, fo.status AS order_status, fo.queue_number, fo.location_id, fo.payment_status AS order_payment_status, fo.metadata AS order_metadata
           FROM food_order_items foi
           JOIN food_orders fo ON fo.id = foi.order_id
          WHERE foi.id = $1 AND fo.restaurant_id = $2
          FOR UPDATE`,
        [orderItemId, restaurantId]
      );
      if (!existing) throw new AppError('Order item not found', 404, 'order_item_not_found');
      if (restaurant.locationScope?.mode === 'assigned'
        && !restaurant.locationScope.location_ids.includes(Number(existing.location_id))) {
        throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
      }
      screenRevision(req,existing);
      if(req.screenDevice?.config?.stationLabel && req.screenDevice.config.screenRole!=='expeditor' && req.screenDevice.config.stationLabel!==existing.station_label)throw new AppError('Wrong kitchen station',403,'screen_station_mismatch');
      if (['completed', 'cancelled', 'refunded'].includes(existing.order_status)) {
        throw new AppError('Kitchen item belongs to a terminal order', 409, 'kitchen_order_terminal');
      }
      if (!KITCHEN_ACTION_FROM[action].has(existing.kitchen_status)) {
        throw new AppError(
          `Kitchen action ${action} is not allowed from ${existing.kitchen_status}`,
          409,
          'illegal_kitchen_transition',
          { action, fromStatus: existing.kitchen_status, toStatus }
        );
      }
      const { rows: [item] } = await client.query(
        `UPDATE food_order_items
            SET kitchen_status = $1::varchar,
                station_label = COALESCE($2, station_label),
                kitchen_started_at = CASE
                  WHEN $1 = 'preparing' THEN COALESCE(kitchen_started_at, NOW())
                  WHEN $1 = 'cancelled' THEN kitchen_started_at
                  ELSE kitchen_started_at
                END,
                bumped_at = CASE WHEN $1 = 'bumped' THEN NOW() ELSE bumped_at END,
                delayed_at = CASE WHEN $1 IN ('delayed','problem') THEN NOW() ELSE delayed_at END,
                delay_reason = CASE WHEN $1 IN ('delayed','problem') THEN $3 ELSE delay_reason END,
                target_prep_seconds = COALESCE($4, target_prep_seconds),
                updated_at = NOW()
          WHERE id = $5
          RETURNING *`,
        [toStatus, stationLabel, reason, targetPrepSeconds, orderItemId]
      );
      const order = await syncKitchenOrderStatus(client, restaurantId, existing.order_id, toStatus === 'ready' || toStatus === 'bumped' ? null : 'preparing');
      const { rows: [event] } = await client.query(
        `INSERT INTO restaurant_kitchen_events
           (restaurant_id, food_order_id, food_order_item_id, event_type, from_status, to_status,
            station_label, reason, metadata, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [
          restaurantId,
          existing.order_id,
          orderItemId,
          `item_${action}`,
          existing.kitchen_status,
          toStatus,
          stationLabel || item.station_label,
          reason,
          JSON.stringify({
            action,
            targetPrepSeconds: targetPrepSeconds || item.target_prep_seconds || null,
          }),
          idempotencyKey,
          req.user?.id || null,
        ]
      );
      return { item, order, event, replayed: false };
    });
    // G8-7: a Problem flag escalates to the store managers, not just a
    // status color on the board. Best effort, post-commit, idempotent.
    if (action === 'problem' && !result.replayed) {
      try {
        const { notify } = require('../services/businessOwner/common');
        const { rows: managers } = await pool.query(
          `SELECT b.user_id FROM businesses b JOIN food_restaurants fr ON fr.business_id = b.id AND fr.id = $1
           UNION SELECT bm.member_id FROM business_members bm
             JOIN food_restaurants fr ON fr.business_id = bm.business_id AND fr.id = $1
            WHERE bm.status = 'active' AND bm.member_id IS NOT NULL AND bm.role IN ('manager','owner')`,
          [restaurantId]
        );
        for (const m of managers) {
          if (String(m.user_id) === String(req.user?.id)) continue;
          await notify(m.user_id, 'restaurant_order_issue_escalated',
            { queue: String(result.order?.queue_number || result.order?.id || '') },
            `restaurant_kitchen_problem:${result.event.id}:${m.user_id}`,
            `/restaurants/kitchen/${restaurantId}`);
        }
      } catch { /* the problem state itself is already committed */ }
    }
    broadcastRestaurant(restaurant, 'food:kitchen:item:action', {
      ...result,
      restaurantId,
      cursor: Number(result.event.id),
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

// Course-level hold/fire. One transaction moves every actionable item of the
// course and records a single course_hold/course_fire kitchen event (location
// resolved by the operational-location trigger from the order). Firing a
// course enqueues a FIRE chit per station so the line knows to start it; a
// hold enqueues a matching HOLD chit. Fail closed: nothing prints unless the
// status moves committed inside the same transaction.
exports.performKitchenCourseAction = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const orderId = parsePositiveInt(req.params.orderId || req.body.orderId || req.body.order_id);
    const courseNumber = parsePositiveInt(req.params.courseNumber || req.body.courseNumber || req.body.course_number);
    const restaurant = await screenKitchenContext(req, restaurantId);
    const action = normalizeString(req.body.action, 32);
    if (!KITCHEN_COURSE_ACTIONS.has(action)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { action: 'Unsupported course action: use hold or fire' });
    }
    if (!courseNumber) {
      throw new AppError('Validation failed', 400, 'validation_failed', { courseNumber: 'Course number is required' });
    }
    const { from: allowedFrom, to: toStatus } = KITCHEN_COURSE_ACTION_STATUS[action];
    const reason = normalizeString(req.body.reason, 1000);
    const idempotencyKey = normalizeString(
      req.get('Idempotency-Key') || req.body.idempotencyKey || req.body.idempotency_key,
      160
    );

    const result = await withTransaction(pool, async (client) => {
      if (idempotencyKey) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [`kitchen-course:${restaurantId}:${orderId}:${courseNumber}:${action}:${idempotencyKey}`]
        );
        const { rows: [existingEvent] } = await client.query(
          `SELECT * FROM restaurant_kitchen_events
            WHERE restaurant_id = $1 AND idempotency_key = $2`,
          [restaurantId, idempotencyKey]
        );
        if (existingEvent) {
          // Fail closed: a reused operation id that points at a different
          // order, course, or action is a conflict, not a replay.
          if (Number(existingEvent.food_order_id) !== Number(orderId)
            || Number(existingEvent.metadata?.courseNumber) !== Number(courseNumber)
            || existingEvent.event_type !== `course_${action}`) {
            throw new AppError('Operation ID already used', 409, 'screen_idempotency_conflict');
          }
          const { rows: [replayedOrder] } = await client.query(
            `SELECT * FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
            [existingEvent.food_order_id, restaurantId]
          );
          if (restaurant.locationScope?.mode === 'assigned'
            && !restaurant.locationScope.location_ids.includes(Number(replayedOrder?.location_id))) {
            throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
          }
          const { rows: items } = await client.query(
            `SELECT * FROM food_order_items
              WHERE order_id = $1 AND COALESCE(course_number, 1) = $2
              ORDER BY id`,
            [existingEvent.food_order_id, Number(existingEvent.metadata?.courseNumber || courseNumber)]
          );
          return { items, order: replayedOrder, event: existingEvent, replayed: true, courseNumber, action };
        }
      }
      const { rows: [order] } = await client.query(
        `SELECT * FROM food_orders
          WHERE id = $1 AND restaurant_id = $2
          FOR UPDATE`,
        [orderId, restaurantId]
      );
      if (!order) throw new AppError('Order not found', 404, 'order_not_found');
      if (restaurant.locationScope?.mode === 'assigned'
        && !restaurant.locationScope.location_ids.includes(Number(order.location_id))) {
        throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
      }
      screenRevision(req, {
        screen_revision: order.screen_revision,
        location_id: order.location_id,
        metadata: order.metadata,
        payment_status: order.payment_status,
      });
      if (['completed', 'cancelled', 'refunded'].includes(order.status)) {
        throw new AppError('Kitchen order is terminal', 409, 'kitchen_order_terminal');
      }
      const { rows: items } = await client.query(
        `SELECT * FROM food_order_items
          WHERE order_id = $1 AND COALESCE(course_number, 1) = $2
          ORDER BY id
          FOR UPDATE`,
        [orderId, courseNumber]
      );
      if (!items.length) {
        throw new AppError('Course not found on this ticket', 404, 'kitchen_course_not_found', { courseNumber });
      }
      // Station-scoped KDS devices may only move their own station's items;
      // expeditor devices (and staff) move the whole course.
      const deviceStation = req.screenDevice?.config?.stationLabel || null;
      const stationScoped = Boolean(deviceStation) && req.screenDevice?.config?.screenRole !== 'expeditor';
      const eligible = [];
      const skipped = [];
      for (const item of items) {
        if (stationScoped && item.station_label !== deviceStation) {
          skipped.push({ itemId: Number(item.id), reason: 'station_mismatch' });
          continue;
        }
        if (!allowedFrom.has(item.kitchen_status)) {
          skipped.push({ itemId: Number(item.id), reason: `status_${item.kitchen_status || 'unknown'}` });
          continue;
        }
        eligible.push(item);
      }
      if (!eligible.length) {
        throw new AppError(
          `No ${action === 'hold' ? 'holdable' : 'fireable'} items in course ${courseNumber}`,
          409,
          'course_action_not_allowed',
          {
            courseNumber,
            action,
            itemStates: items.map((item) => ({ itemId: Number(item.id), kitchenStatus: item.kitchen_status })),
          }
        );
      }
      const transitions = eligible.map((item) => ({
        itemId: Number(item.id),
        from: item.kitchen_status,
        to: toStatus,
      }));
      await client.query(
        `UPDATE food_order_items
            SET kitchen_status = $1::varchar, updated_at = NOW()
          WHERE id = ANY($2::bigint[])`,
        [toStatus, eligible.map((item) => item.id)]
      );
      const updatedOrder = await syncKitchenOrderStatus(client, restaurantId, orderId, 'preparing');
      const { rows: [event] } = await client.query(
        `INSERT INTO restaurant_kitchen_events
           (restaurant_id, food_order_id, food_order_item_id, event_type, from_status, to_status,
            station_label, reason, metadata, idempotency_key, created_by)
         VALUES ($1,$2,NULL,$3,NULL,$4,$5,$6,$7,$8,$9)
         RETURNING *`,
        [
          restaurantId,
          orderId,
          `course_${action}`,
          toStatus,
          stationScoped ? deviceStation : null,
          reason,
          JSON.stringify({
            action,
            courseNumber,
            itemIds: eligible.map((item) => Number(item.id)),
            transitions,
            skipped,
          }),
          idempotencyKey || null,
          req.user?.id || null,
        ]
      );
      const movedItems = eligible.map((item) => ({ ...item, kitchen_status: toStatus }));
      const printerJobs = await enqueueCourseChitJobs(client, {
        restaurantId,
        orderId,
        courseNumber,
        action,
        eventId: Number(event.id),
        items: movedItems,
        order: updatedOrder,
        createdBy: req.user?.id || null,
      });
      return { items: movedItems, order: updatedOrder, event, replayed: false, courseNumber, action, printerJobs, skipped };
    });
    broadcastRestaurant(restaurant, 'food:kitchen:course:action', {
      ...result,
      restaurantId,
      cursor: Number(result.event.id),
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
};

exports.listKitchenEvents = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.view', 'kitchen.update', 'kitchen.manage', 'orders.manage']);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const orderId = parsePositiveInt(req.query.orderId || req.query.order_id);
    const params = [restaurantId];
    let filter = '';
    if (orderId) {
      params.push(orderId);
      filter = `AND food_order_id = $${params.length}`;
    }
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      filter += ` AND location_id = ANY($${params.length}::bigint[])`;
    }
    params.push(Math.min(parsePositiveInt(req.query.limit, 50), 100));
    const { rows: events } = await pool.query(
      `SELECT *
         FROM restaurant_kitchen_events
        WHERE restaurant_id = $1 ${filter}
        ORDER BY created_at DESC
        LIMIT $${params.length}`,
      params
    );
    res.json({ events });
  } catch (err) {
    next(err);
  }
};

exports.listKitchenAuditEvents = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.view', 'kitchen.update', 'kitchen.manage', 'orders.manage']);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const orderId = parsePositiveInt(req.query.orderId || req.query.order_id);
    const itemId = parsePositiveInt(req.query.orderItemId || req.query.order_item_id || req.query.itemId || req.query.item_id);
    const sinceEventId = parsePositiveInt(req.query.sinceEventId || req.query.since_event_id || req.query.cursor, 0) || 0;
    const eventType = normalizeString(req.query.eventType || req.query.event_type, 48);
    const limit = Math.min(parsePositiveInt(req.query.limit, 100), 250);
    const params = [restaurantId, sinceEventId];
    const filters = ['e.restaurant_id = $1', 'e.id > $2'];
    if (orderId) {
      params.push(orderId);
      filters.push(`e.food_order_id = $${params.length}`);
    }
    if (itemId) {
      params.push(itemId);
      filters.push(`e.food_order_item_id = $${params.length}`);
    }
    if (eventType) {
      params.push(eventType);
      filters.push(`e.event_type = $${params.length}`);
    }
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      filters.push(`e.location_id = ANY($${params.length}::bigint[])`);
    }
    params.push(limit);
    const { rows: events } = await pool.query(
      `SELECT e.*,
              fo.queue_number,
              fo.guest_name,
              foi.item_name,
              u.first_name AS actor_first_name,
              u.last_name AS actor_last_name
         FROM restaurant_kitchen_events e
         LEFT JOIN food_orders fo
           ON fo.id = e.food_order_id AND fo.restaurant_id = e.restaurant_id
         LEFT JOIN food_order_items foi
           ON foi.id = e.food_order_item_id
         LEFT JOIN users u ON u.id = e.created_by
        WHERE ${filters.join(' AND ')}
        ORDER BY e.id ASC
        LIMIT $${params.length}`,
      params
    );
    const cursor = events.length ? Number(events[events.length - 1].id) : sinceEventId;
    res.json({
      events,
      cursor,
      hasMore: events.length === limit,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.listKitchenStations = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.view', 'kitchen.update', 'kitchen.manage', 'orders.manage']);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { locationFilter, scopedParams } = locationScopeQueryHelpers(locationScope);
    const params = scopedParams([restaurantId]);
    const { rows: stations } = await pool.query(
      `SELECT ks.*,
              d.device_name,
              d.status AS device_status
         FROM restaurant_kitchen_stations ks
         LEFT JOIN restaurant_app_devices d ON d.id = ks.device_id
        WHERE ks.restaurant_id = $1${locationFilter('ks', params.length)}
        ORDER BY ks.is_active DESC, ks.name ASC`,
      params
    );
    res.json({ stations });
  } catch (err) {
    next(err);
  }
};

exports.upsertKitchenStation = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const name = normalizeString(req.body.name, 120);
    if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Station name is required' });
    const deviceId = parsePositiveInt(req.body.deviceId || req.body.device_id);
    let locationId = parsePositiveInt(req.body.locationId || req.body.location_id);
    if (deviceId) {
      const { rows: [device] } = await pool.query(
        `SELECT id, location_id FROM restaurant_app_devices
          WHERE id = $1 AND restaurant_id = $2 AND app_key = 'kitchen'`,
        [deviceId, restaurantId]
      );
      if (!device) throw new AppError('Kitchen device not found', 404, 'kitchen_device_not_found');
      locationId = locationId || parsePositiveInt(device.location_id);
    }
    if (locationScope.mode === 'assigned') {
      if (!locationId || !locationScope.location_ids.includes(locationId)) {
        throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
      }
    }
    // Item 440 / D-2055: reactivating an inactive station is a reopening,
    // not a bare flag flip. It requires the reopening checklist (cleaned,
    // tested, temperature ok, staffed) attested in the same request; a
    // brand-new station and edits to an already-active station do not.
    // One statement: the upsert only fires when the gate passes, and a
    // refused reopening returns no row.
    const wantsActive = req.body.isActive !== false && req.body.is_active !== false;
    const reopeningChecks = req.body.reopeningChecks || req.body.reopening_checks || {};
    const missingChecks = ['cleaned', 'tested', 'temperature_ok', 'staffed'].filter((k) => reopeningChecks[k] !== true);
    const { rows: [station] } = await pool.query(
      `WITH existing AS (
         SELECT is_active FROM restaurant_kitchen_stations
          WHERE restaurant_id = $1 AND name = $2
       )
       INSERT INTO restaurant_kitchen_stations
         (restaurant_id, name, device_id, printer_config, is_active, created_by, location_id)
       SELECT $1,$2,$3,$4,$5,$6,$7
        WHERE NOT ($5 = TRUE AND $8 = FALSE
                   AND EXISTS (SELECT 1 FROM existing WHERE is_active = FALSE))
       ON CONFLICT (restaurant_id, name)
       DO UPDATE SET device_id = COALESCE(EXCLUDED.device_id, restaurant_kitchen_stations.device_id),
                     printer_config = EXCLUDED.printer_config,
                     is_active = EXCLUDED.is_active,
                     updated_at = NOW()
       RETURNING *`,
      [
        restaurantId,
        name,
        deviceId,
        safeJson(req.body.printerConfig || req.body.printer_config),
        wantsActive,
        req.user.id,
        locationId,
        missingChecks.length === 0,
      ]
    );
    if (!station) {
      throw new AppError(
        `Complete the station reopening check before reactivating: ${missingChecks.join(', ')}`,
        409, 'station_reopening_checks_incomplete', { missing: missingChecks }
      );
    }
    res.status(201).json({ station });
  } catch (err) {
    next(err);
  }
};

exports.routeMenuItemToStation = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const menuItemId = parsePositiveInt(req.body.menuItemId || req.body.menu_item_id);
    const stationId = parsePositiveInt(req.body.stationId || req.body.station_id);
    if (!menuItemId || !stationId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { route: 'menuItemId and stationId are required' });
    }
    const params = [restaurantId, menuItemId, stationId, req.user.id];
    const stationLocationFilter = locationScope.mode === 'assigned'
      ? ' AND ks.location_id = ANY($5::bigint[])'
      : '';
    if (locationScope.mode === 'assigned') params.push(locationScope.location_ids);
    const { rows: [route] } = await pool.query(
      `INSERT INTO restaurant_menu_item_station_routes
         (restaurant_id, menu_item_id, station_id, created_by)
       SELECT $1, fmi.id, ks.id, $4
         FROM food_menu_items fmi
         JOIN restaurant_kitchen_stations ks ON ks.id = $3 AND ks.restaurant_id = $1
        WHERE fmi.id = $2 AND fmi.restaurant_id = $1${stationLocationFilter}
       ON CONFLICT (restaurant_id, menu_item_id)
       DO UPDATE SET station_id = EXCLUDED.station_id
       RETURNING *`,
      params
    );
    if (!route) throw new AppError('Menu item or station not found', 404, 'route_target_not_found');
    res.json({ route });
  } catch (err) {
    next(err);
  }
};

exports.createPrinterJob = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.update', 'kitchen.manage', 'orders.manage']);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const jobType = normalizeString(req.body.jobType || req.body.job_type, 40) || 'kitchen_ticket';
    if (!PRINTER_JOB_TYPES.has(jobType)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { jobType: 'Unsupported printer job type' });
    }
    const stationId = parsePositiveInt(req.body.stationId || req.body.station_id);
    const orderId = parsePositiveInt(req.body.orderId || req.body.order_id);
    let stationLocationId = null;
    if (stationId) {
      const { rows: [station] } = await pool.query(
        `SELECT id, location_id FROM restaurant_kitchen_stations WHERE id = $1 AND restaurant_id = $2`,
        [stationId, restaurantId]
      );
      if (!station) throw new AppError('Kitchen station not found', 404, 'kitchen_station_not_found');
      stationLocationId = station.location_id || null;
      if (locationScope.mode === 'assigned'
        && (!stationLocationId || !locationScope.location_ids.includes(Number(stationLocationId)))) {
        throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
      }
    }
    let jobLocationId = null;
    if (orderId) {
      const { rows: [order] } = await pool.query(
        `SELECT id, location_id FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
        [orderId, restaurantId]
      );
      if (!order) throw new AppError('Order not found', 404, 'order_not_found');
      jobLocationId = order.location_id || null;
      if (locationScope.mode === 'assigned'
        && (!jobLocationId || !locationScope.location_ids.includes(Number(jobLocationId)))) {
        throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
      }
    }
    if (jobLocationId === null) {
      // F-02 phase 1: order-less jobs (test prints, manual tickets) belong
      // to the restaurant's primary store when it has one.
      jobLocationId = await restaurantLocationService.resolveLocationId(pool, { restaurantId });
    }
    if (stationLocationId && jobLocationId && Number(stationLocationId) !== Number(jobLocationId)) {
      throw new AppError('The printer station store must match the order store', 409, 'location_scope_conflict');
    }
    if (locationScope.mode === 'assigned'
      && (!jobLocationId || !locationScope.location_ids.includes(Number(jobLocationId)))) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    const { rows: [job] } = await pool.query(
      `INSERT INTO restaurant_printer_jobs
         (restaurant_id, station_id, food_order_id, job_type, payload, created_by, location_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [
        restaurantId,
        stationId,
        orderId,
        jobType,
        safeJson(req.body.payload),
        req.user.id,
        jobLocationId,
      ]
    );
    res.status(201).json({ job });
  } catch (err) {
    next(err);
  }
};

exports.listPrinterJobs = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const device = req.restaurantDevice || null;
    let locationScope = null;
    if (device) assertPrinterDevice(device);
    else {
      const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
      await assertRestaurantPermission(restaurant, req.user.id, ['kitchen.view', 'kitchen.update', 'kitchen.manage', 'orders.manage']);
      locationScope = await getLocationScope(restaurant,req.user.id);
    }
    const deviceId = device?.id || parsePositiveInt(req.query.deviceId || req.query.device_id);
    const stationId = parsePositiveInt(req.query.stationId || req.query.station_id);
    const status = normalizeString(req.query.status, 24);
    if (status && !PRINTER_JOB_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported printer job status' });
    }
    const { rows: jobs } = await pool.query(
      `SELECT pj.*, ks.name AS station_name, ks.device_id AS assigned_device_id,
              d.device_name, d.status AS device_status
         FROM restaurant_printer_jobs pj
         LEFT JOIN restaurant_kitchen_stations ks ON ks.id = pj.station_id
         LEFT JOIN restaurant_app_devices d ON d.id = ks.device_id
        WHERE pj.restaurant_id = $1
          AND ($2::bigint IS NULL OR ks.device_id = $2 OR pj.claimed_by_device_id = $2)
          AND ($3::bigint IS NULL OR pj.station_id = $3)
          AND ($4::text IS NULL OR pj.status = $4)
          AND ($5::bigint IS NULL OR pj.location_id = $5) AND ($6::bigint[] IS NULL OR pj.location_id=ANY($6::bigint[]))
        ORDER BY CASE pj.status WHEN 'queued' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END,
                 pj.created_at ASC
        LIMIT 200`,
      [restaurantId, deviceId, stationId, status, device?.location_id || null,locationScope?.mode==='assigned'?locationScope.location_ids:null]
    );
    res.json({ jobs });
  } catch (err) {
    next(err);
  }
};

exports.claimPrinterJob = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const jobId = parsePositiveInt(req.params.jobId);
    let device = req.restaurantDevice || null;
    if (device) assertPrinterDevice(device);
    else {
      const restaurant=await requireRestaurantAccess(req.user.id, restaurantId);
      await assertScopedResource(restaurant,req.user.id,'restaurant_printer_jobs',jobId);
    }
    const deviceId = device?.id || parsePositiveInt(req.body.deviceId || req.body.device_id);
    if (!deviceId) throw new AppError('Validation failed', 400, 'validation_failed', { deviceId: 'Kitchen device is required' });
    if (!device) device = await requireDeviceCredential(req, restaurantId, deviceId);
    assertPrinterDevice(device);
    const { rows: [job] } = await pool.query(
      `UPDATE restaurant_printer_jobs pj
          SET status = 'sent',
              claimed_by_device_id = $1,
              claimed_at = NOW(),
              attempt_count = attempt_count + 1,
              error_message = NULL,
              updated_at = NOW()
         FROM restaurant_kitchen_stations ks
         JOIN restaurant_app_devices d ON d.id = ks.device_id
        WHERE pj.id = $2
          AND pj.restaurant_id = $3
          AND pj.station_id = ks.id
          AND ks.restaurant_id = $3
          AND d.id = $1
          AND d.restaurant_id = $3
          AND d.app_key IN ('kitchen','printer','hub')
          AND d.status = 'paired'
          AND pj.status IN ('queued','failed')
          AND ($4::bigint IS NULL OR pj.location_id = $4)
        RETURNING pj.*`,
      [deviceId, jobId, restaurantId, device?.location_id || null]
    );
    if (!job) throw new AppError('Printer job is no longer claimable by this device', 409, 'printer_job_unavailable');
    res.json({ job });
  } catch (err) {
    next(err);
  }
};

exports.updatePrinterJob = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    let device = req.restaurantDevice || null;
    const restaurant = device
      ? { effective_role: 'screen_expeditor' }
      : await requireRestaurantAccess(req.user.id, restaurantId);
    const canManageKitchen = device
      ? false
      : await hasRestaurantPermission(restaurant, req.user.id, 'kitchen.manage');
    const jobId = parsePositiveInt(req.params.jobId);
    if(!device)await assertScopedResource(restaurant,req.user.id,'restaurant_printer_jobs',jobId);
    const status = normalizeString(req.body.status, 24);
    if (!PRINTER_JOB_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported printer job status' });
    }
    const deviceId = device?.id || parsePositiveInt(req.body.deviceId || req.body.device_id);
    const managerCancel = status === 'cancelled' && canManageKitchen;
    if (!managerCancel && !['printed', 'failed'].includes(status)) {
      throw new AppError('Printer job transition is not allowed', 409, 'invalid_printer_job_transition');
    }
    if (!managerCancel) {
      if (!deviceId) throw new AppError('Validation failed', 400, 'validation_failed', { deviceId: 'Claiming device is required' });
      if (!device) device = await requireDeviceCredential(req, restaurantId, deviceId);
      assertPrinterDevice(device);
    }
    const { rows: [job] } = await pool.query(
      `UPDATE restaurant_printer_jobs
          SET status = $1::varchar,
              error_message = $2,
              printed_at = CASE WHEN $1::varchar = 'printed' THEN NOW() ELSE printed_at END,
              updated_at = NOW()
        WHERE id = $3 AND restaurant_id = $4
          AND (
            ($5 = TRUE AND status IN ('queued','sent','failed'))
            OR ($5 = FALSE AND status = 'sent' AND claimed_by_device_id = $6)
          )
          AND ($7::bigint IS NULL OR location_id = $7)
        RETURNING *`,
      [status, normalizeString(req.body.errorMessage || req.body.error_message, 1000), jobId, restaurantId, managerCancel, deviceId, device?.location_id || null]
    );
    if (!job) throw new AppError('Printer job transition is no longer allowed', 409, 'invalid_printer_job_transition');
    res.json({ job });
  } catch (err) {
    next(err);
  }
};

const CREW_SHIFT_STATUSES = new Set(['scheduled', 'open', 'closed', 'cancelled']);

async function loadCrewShift(restaurantId, shiftId, locationScope = null) {
  if (!shiftId) return null;
  const params = [restaurantId, shiftId];
  const locationFilter = locationScope?.mode === 'assigned'
    ? ` AND location_id = ANY($${params.push(locationScope.location_ids)}::bigint[])`
    : '';
  const { rows: [shift] } = await pool.query(
    `SELECT * FROM restaurant_crew_shifts WHERE restaurant_id = $1 AND id = $2${locationFilter}`,
    params
  );
  if (!shift) throw new AppError('Crew shift not found', 404, 'crew_shift_not_found');
  return shift;
}

async function validateCrewAssignee(restaurantId, assignedTo, locationId = null) {
  if (!assignedTo) return null;
  let assigneeAccess;
  try {
    assigneeAccess = await requireRestaurantAccess(assignedTo, restaurantId);
  } catch (err) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      assignedTo: 'Assignee must be an active member of this restaurant',
    });
  }
  // WP-071: a store task goes to someone who works at that store.
  if (locationId) {
    const assigneeScope = await getLocationScope(assigneeAccess, assignedTo);
    if (assigneeScope.mode === 'assigned' && !assigneeScope.location_ids.map(Number).includes(Number(locationId))) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        assignedTo: 'Assignee does not work at this store',
      });
    }
  }
  return assignedTo;
}

// S-17: fan a team notification out to every active member of the
// restaurant's business (plus the business owner), except the actor.
// Notifications carry type + params (S-19) so clients translate them;
// sendNotification never throws, and this guard keeps a notification
// outage from failing the underlying crew write.
async function notifyRestaurantTeam(restaurant, excludeUserId, payload) {
  try {
    const { rows } = await pool.query(
      `SELECT bm.member_id AS user_id FROM business_members bm
        WHERE bm.business_id = $1 AND bm.status = 'active' AND bm.member_id IS NOT NULL
       UNION
       SELECT b.user_id AS user_id FROM businesses b WHERE b.id = $1`,
      [restaurant.business_id]
    );
    const recipients = rows
      .map((r) => r.user_id)
      .filter((id) => id && String(id) !== String(excludeUserId));
    await Promise.all(recipients.map((userId) => sendNotification({ userId, ...payload })));
  } catch (_) {
    // Notification fan-out is best-effort; the crew write already succeeded.
  }
}

exports.listCrewShifts = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const params = [restaurantId];
    const filters = ['s.restaurant_id = $1'];
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      filters.push(`s.location_id = ANY($${params.length}::bigint[])`);
    }
    const status = normalizeString(req.query.status, 24);
    if (status) {
      if (!CREW_SHIFT_STATUSES.has(status)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported shift status' });
      }
      params.push(status);
      filters.push(`s.status = $${params.length}`);
    }
    if (req.query.from) {
      params.push(req.query.from);
      filters.push(`s.ends_at >= $${params.length}`);
    }
    if (req.query.to) {
      params.push(req.query.to);
      filters.push(`s.starts_at <= $${params.length}`);
    }
    const { rows: shifts } = await pool.query(
      `SELECT s.*,
              COUNT(t.id)::int AS task_count,
              COUNT(t.id) FILTER (WHERE t.status = 'completed')::int AS completed_task_count,
              COUNT(t.id) FILTER (WHERE t.status = 'needs_approval')::int AS pending_approval_count
         FROM restaurant_crew_shifts s
         LEFT JOIN restaurant_crew_tasks t ON t.shift_id = s.id
        WHERE ${filters.join(' AND ')}
        GROUP BY s.id
        ORDER BY s.starts_at DESC
        LIMIT 100`,
      params
    );
    res.json({ shifts });
  } catch (err) {
    next(err);
  }
};

exports.createCrewShift = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const label = normalizeString(req.body.label, 160);
    const startsAt = req.body.startsAt || req.body.starts_at;
    const endsAt = req.body.endsAt || req.body.ends_at;
    if (!label || !startsAt || !endsAt || Number.isNaN(Date.parse(startsAt)) || Number.isNaN(Date.parse(endsAt))) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        shift: 'Label, startsAt, and endsAt are required',
      });
    }
    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { endsAt: 'Shift must end after it starts' });
    }
    const locationId = parsePositiveInt(req.body.locationId || req.body.location_id);
    if (locationScope.mode === 'assigned'
      && (!locationId || !locationScope.location_ids.includes(locationId))) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    const { rows: [shift] } = await pool.query(
      `INSERT INTO restaurant_crew_shifts
         (restaurant_id, location_id, label, starts_at, ends_at, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [restaurantId, locationId, label, startsAt, endsAt, normalizeString(req.body.notes, 2000), req.user.id]
    );
    // S-17: a new shift on the board notifies the team.
    await notifyRestaurantTeam(restaurant, req.user.id, {
      type: 'crew_shift_published',
      title: `New shift at ${restaurant.display_name}`,
      body: label,
      action_url: '/restaurants/merchant?tab=myshift',
      data: {
        restaurantId,
        shiftId: shift.id,
        params: {
          restaurantName: restaurant.display_name,
          shiftLabel: label,
          startsAt: new Date(shift.starts_at).toISOString(),
        },
      },
    });
    res.status(201).json({ shift });
  } catch (err) {
    next(err);
  }
};

exports.updateCrewShift = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const shiftId = parsePositiveInt(req.params.shiftId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const existing = await loadCrewShift(restaurantId, shiftId, locationScope);
    const status = normalizeString(req.body.status, 24);
    if (status && !CREW_SHIFT_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported shift status' });
    }
    const allowedTransitions = {
      scheduled: new Set(['scheduled', 'open', 'cancelled']),
      open: new Set(['open', 'closed', 'cancelled']),
      closed: new Set(['closed']),
      cancelled: new Set(['cancelled']),
    };
    if (status && !allowedTransitions[existing.status].has(status)) {
      throw new AppError('Shift status transition is not allowed', 409, 'invalid_shift_transition');
    }
    const startsAt = req.body.startsAt || req.body.starts_at || existing.starts_at;
    const endsAt = req.body.endsAt || req.body.ends_at || existing.ends_at;
    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { endsAt: 'Shift must end after it starts' });
    }
    const locationId = parsePositiveInt(req.body.locationId || req.body.location_id) || existing.location_id;
    if (locationScope.mode === 'assigned'
      && (!locationId || !locationScope.location_ids.includes(locationId))) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    const { rows: [shift] } = await pool.query(
      `UPDATE restaurant_crew_shifts
          SET location_id = $1,
              label = COALESCE($2, label),
              starts_at = $3,
              ends_at = $4,
              notes = COALESCE($5, notes),
              status = COALESCE($6, status),
              opened_by = CASE WHEN $6 = 'open' AND opened_at IS NULL THEN $7 ELSE opened_by END,
              opened_at = CASE WHEN $6 = 'open' AND opened_at IS NULL THEN NOW() ELSE opened_at END,
              closed_by = CASE WHEN $6 = 'closed' AND closed_at IS NULL THEN $7 ELSE closed_by END,
              closed_at = CASE WHEN $6 = 'closed' AND closed_at IS NULL THEN NOW() ELSE closed_at END,
              updated_at = NOW()
        WHERE restaurant_id = $8 AND id = $9
        RETURNING *`,
      [locationId, normalizeString(req.body.label, 160), startsAt, endsAt,
        normalizeString(req.body.notes, 2000), status, req.user.id, restaurantId, shiftId]
    );
    // S-17: a cancelled shift notifies the team so nobody shows up for it.
    if (status === 'cancelled' && existing.status !== 'cancelled') {
      await notifyRestaurantTeam(restaurant, req.user.id, {
        type: 'crew_shift_cancelled',
        title: `Shift cancelled at ${restaurant.display_name}`,
        body: shift.label,
        action_url: '/restaurants/merchant?tab=myshift',
        data: {
          restaurantId,
          shiftId: shift.id,
          params: {
            restaurantName: restaurant.display_name,
            shiftLabel: shift.label,
            startsAt: new Date(shift.starts_at).toISOString(),
          },
        },
      });
    }
    res.json({ shift });
  } catch (err) {
    next(err);
  }
};

exports.getCrewShiftHistory = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const shiftId = parsePositiveInt(req.params.shiftId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const shift = await loadCrewShift(restaurantId, shiftId, locationScope);
    const taskLocationFilter = locationScope.mode === 'assigned' ? ' AND t.location_id = ANY($3::bigint[])' : '';
    const taskParams = locationScope.mode === 'assigned' ? [restaurantId, shiftId, locationScope.location_ids] : [restaurantId, shiftId];
    const [{ rows: tasks }, { rows: proofs }, { rows: comments }, { rows: events }] = await Promise.all([
      pool.query(
        `SELECT * FROM restaurant_crew_tasks
          WHERE restaurant_id = $1 AND shift_id = $2${locationScope.mode === 'assigned' ? ' AND location_id = ANY($3::bigint[])' : ''}
          ORDER BY due_at NULLS LAST, created_at ASC`,
        taskParams
      ),
      pool.query(
        `SELECT p.* FROM restaurant_crew_task_proofs p
          JOIN restaurant_crew_tasks t ON t.id = p.task_id
         WHERE t.restaurant_id = $1 AND t.shift_id = $2${taskLocationFilter}
         ORDER BY p.created_at ASC`,
        taskParams
      ),
      pool.query(
        `SELECT c.* FROM restaurant_crew_task_comments c
          JOIN restaurant_crew_tasks t ON t.id = c.task_id
         WHERE t.restaurant_id = $1 AND t.shift_id = $2${taskLocationFilter}
         ORDER BY c.created_at ASC`,
        taskParams
      ),
      pool.query(
        `SELECT e.* FROM restaurant_crew_task_events e
          JOIN restaurant_crew_tasks t ON t.id = e.task_id
         WHERE t.restaurant_id = $1 AND t.shift_id = $2${taskLocationFilter}
         ORDER BY e.created_at ASC`,
        taskParams
      ),
    ]);
    const presentedProofs = await Promise.all(proofs.map(presentCrewProof));
    res.json({ shift, tasks, proofs: presentedProofs, comments, events });
  } catch (err) {
    next(err);
  }
};

exports.listCrewTasks = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const mine = req.query.mine === '1' || req.query.mine === 'true';
    const params = [restaurantId];
    let where = 'restaurant_id = $1';
    if (mine) {
      params.push(req.user.id);
      where += ` AND assigned_to = $${params.length}`;
    }
    const shiftId = parsePositiveInt(req.query.shiftId || req.query.shift_id);
    if (shiftId) {
      await loadCrewShift(restaurantId, shiftId, locationScope);
      params.push(shiftId);
      where += ` AND shift_id = $${params.length}`;
    }
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      where += ` AND location_id = ANY($${params.length}::bigint[])`;
    }
    // Portal Phase 4 (D-2389): the portal passes its selected store so
    // the execution home never mixes another store's tasks in. A store
    // outside the caller's assigned scope fails closed; legacy
    // brand-scope tasks with no store stay visible to brand-scope
    // callers only (assigned scope above already excludes them).
    const taskLocationId = parsePositiveInt(req.query.location_id || req.query.locationId);
    if (taskLocationId) {
      if (locationScope.mode === 'assigned'
        && !locationScope.location_ids.includes(taskLocationId)) {
        throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
      }
      params.push(taskLocationId);
      where += locationScope.mode === 'assigned'
        ? ` AND location_id = $${params.length}`
        : ` AND (location_id = $${params.length} OR location_id IS NULL)`;
    }
    const status = normalizeString(req.query.status, 32);
    if (status) {
      if (!CREW_STATUS.has(status)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported task status' });
      }
      params.push(status);
      where += ` AND status = $${params.length}`;
    }
    const { rows: tasks } = await pool.query(
      `SELECT *
         FROM restaurant_crew_tasks
        WHERE ${where}
        ORDER BY due_at NULLS LAST, created_at DESC
        LIMIT 100`,
      params
    );
    res.json({ tasks });
  } catch (err) {
    next(err);
  }
};

exports.createCrewTask = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const title = normalizeString(req.body.title, 200);
    if (!title) throw new AppError('Validation failed', 400, 'validation_failed', { title: 'Title is required' });
    const assignedTo = req.body.assignedTo || req.body.assigned_to || null;
    const shiftId = parsePositiveInt(req.body.shiftId || req.body.shift_id);
    const shift = await loadCrewShift(restaurantId, shiftId, locationScope);
    const locationId = parsePositiveInt(req.body.locationId || req.body.location_id) || parsePositiveInt(shift?.location_id);
    await validateCrewAssignee(restaurantId, assignedTo, locationId);
    if (locationScope.mode === 'assigned'
      && (!locationId || !locationScope.location_ids.includes(locationId))) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    const task = await withTransaction(pool, async (client) => {
      const { rows: [created] } = await client.query(
        `INSERT INTO restaurant_crew_tasks
           (restaurant_id, location_id, assigned_to, shift_id, title, detail, role_label, priority, due_at,
            requires_photo, requires_approval, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         RETURNING *`,
        [
          restaurantId,
          locationId,
          assignedTo,
          shiftId,
          title,
          normalizeString(req.body.detail, 2000),
          normalizeString(req.body.roleLabel || req.body.role_label, 120),
          ['low', 'normal', 'high', 'urgent'].includes(req.body.priority) ? req.body.priority : 'normal',
          req.body.dueAt || req.body.due_at || null,
          asBool(req.body.requiresPhoto || req.body.requires_photo),
          asBool(req.body.requiresApproval || req.body.requires_approval),
          req.user.id,
        ]
      );
      await client.query(
        `INSERT INTO restaurant_crew_task_events
           (restaurant_id, location_id, task_id, actor_user_id, event_type, new_status, metadata)
         VALUES ($1,$2,$3,$4,'created',$5,$6)`,
        [restaurantId, created.location_id || locationId, created.id, req.user.id, created.status, JSON.stringify({ title: created.title })]
      );
      return created;
    }, 'restaurant_crew_task_create');
    // S-17: the assignee hears about a new task right away (type + params,
    // S-19). Not sent when a manager assigns a task to themselves.
    if (task.assigned_to && String(task.assigned_to) !== String(req.user.id)) {
      await sendNotification({
        userId: task.assigned_to,
        type: 'crew_task_assigned',
        title: `New task at ${restaurant.display_name}`,
        body: task.title,
        action_url: '/restaurants/merchant?tab=myshift',
        emailChannel: false,
        data: {
          restaurantId,
          taskId: task.id,
          params: {
            restaurantName: restaurant.display_name,
            taskTitle: task.title,
          },
        },
      });
    }
    res.status(201).json({ task });
  } catch (err) {
    next(err);
  }
};

exports.updateCrewTask = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const status = normalizeString(req.body.status, 32);
    if (status && !CREW_STATUS.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported task status' });
    }
    const canManage = await hasRestaurantPermission(restaurant, req.user.id, 'crew.manage');
    const taskParams = [restaurantId, taskId];
    const taskLocationFilter = locationScope.mode === 'assigned'
      ? ` AND location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
      : '';
    const { rows: [existing] } = await pool.query(
      `SELECT * FROM restaurant_crew_tasks WHERE restaurant_id = $1 AND id = $2${taskLocationFilter}`,
      taskParams
    );
    if (!existing) throw new AppError('Crew task not found', 404, 'crew_task_not_found');
    if (!canManage && String(existing.assigned_to || '') !== String(req.user.id)) {
      throw new AppError('You do not have permission to update this task', 403, 'forbidden');
    }
    if (status && status !== existing.status && !CREW_TRANSITIONS[existing.status]?.has(status)) {
      throw new AppError('Crew task status transition is not allowed', 409, 'invalid_crew_transition');
    }
    if (!canManage && status === 'cancelled') {
      throw new AppError('Only a manager can cancel a crew task', 403, 'forbidden');
    }
    if (!canManage && ['completed', 'cancelled'].includes(existing.status)) {
      throw new AppError('A manager must reopen this task', 409, 'crew_task_terminal');
    }
    if (asBool(req.body.approve, false)) {
      throw new AppError('Use the task review endpoint for approval', 409, 'crew_review_required');
    }
    if (status === 'completed' && existing.requires_approval) {
      throw new AppError('Use the task review endpoint to complete an approval-required task', 409, 'crew_review_required');
    }
    if (['needs_approval', 'completed'].includes(status) && existing.requires_photo) {
      const { rows: [photoProof] } = await pool.query(
        `SELECT 1 FROM restaurant_crew_task_proofs p
           JOIN restaurant_crew_tasks t ON t.id = p.task_id
          WHERE p.restaurant_id = $1 AND p.task_id = $2 AND p.proof_type = 'photo'
            ${locationScope.mode === 'assigned' ? 'AND t.location_id = ANY($3::bigint[])' : ''}
          LIMIT 1`,
        [restaurantId, taskId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!photoProof) throw new AppError('Photo proof is required before submission', 409, 'crew_photo_required');
    }
    const hasAssignee = Object.prototype.hasOwnProperty.call(req.body, 'assignedTo')
      || Object.prototype.hasOwnProperty.call(req.body, 'assigned_to');
    const hasShift = Object.prototype.hasOwnProperty.call(req.body, 'shiftId')
      || Object.prototype.hasOwnProperty.call(req.body, 'shift_id');
    if (!canManage && (hasAssignee || hasShift)) {
      throw new AppError('Only a manager can reassign a task or change its shift', 403, 'forbidden');
    }
    const assignedTo = hasAssignee ? (req.body.assignedTo || req.body.assigned_to || null) : existing.assigned_to;
    const shiftId = hasShift ? parsePositiveInt(req.body.shiftId || req.body.shift_id) : existing.shift_id;
    if (hasAssignee) await validateCrewAssignee(restaurantId, assignedTo, existing.location_id);
    if (hasShift) await loadCrewShift(restaurantId, shiftId, locationScope);
    const approve = false;
    const task = await withTransaction(pool, async (client) => {
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_crew_tasks
          SET status = COALESCE($1, status),
              proof_url = COALESCE($2, proof_url),
              completion_note = COALESCE($3, completion_note),
              completed_at = CASE
                WHEN COALESCE($1, status) = 'completed' AND completed_at IS NULL THEN NOW()
                WHEN $1 IN ('not_started','in_progress') THEN NULL
                ELSE completed_at
              END,
              approved_by = CASE WHEN $1 IN ('not_started','in_progress') THEN NULL WHEN $4 = TRUE THEN $5 ELSE approved_by END,
              approved_at = CASE WHEN $1 IN ('not_started','in_progress') THEN NULL WHEN $4 = TRUE THEN NOW() ELSE approved_at END,
              assigned_to = $6,
              shift_id = $7,
              updated_at = NOW()
        WHERE restaurant_id = $8 AND id = $9 AND status = $10
          AND assigned_to IS NOT DISTINCT FROM $${locationScope.mode==='assigned'?12:11}::uuid
          AND shift_id IS NOT DISTINCT FROM $${locationScope.mode==='assigned'?13:12}::bigint
          ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($11::bigint[])' : ''}
        RETURNING *`,
      [
        status,
        normalizeString(req.body.proofUrl || req.body.proof_url, 1000),
        normalizeString(req.body.completionNote || req.body.completion_note, 2000),
        approve,
        req.user.id,
        assignedTo,
        shiftId,
        restaurantId,
        taskId,
          existing.status,
          ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : []),
        existing.assigned_to,existing.shift_id,
        ]
      );
      if (!updated) throw new AppError('Crew task changed before this update was applied', 409, 'crew_task_conflict');
      await client.query(
        `INSERT INTO restaurant_crew_task_events
         (restaurant_id, location_id, task_id, actor_user_id, event_type, old_status, new_status, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          restaurantId,
          existing.location_id,
          taskId,
          req.user.id,
          approve ? 'approved' : 'updated',
          existing.status,
          updated.status,
          JSON.stringify({
            proofUrl: updated.proof_url || null,
            hasCompletionNote: Boolean(updated.completion_note),
            previousAssignedTo: existing.assigned_to || null,
            assignedTo: updated.assigned_to || null,
            previousShiftId: existing.shift_id || null,
            shiftId: updated.shift_id || null,
          }),
        ]
      );
      return updated;
    }, 'restaurant_crew_task_update');
    // S-17: the task creator hears when their task is finished (or sent
    // for approval). Skipped when the actor is the creator themselves.
    if (['completed', 'needs_approval'].includes(task.status)
        && task.created_by && String(task.created_by) !== String(req.user.id)) {
      await sendNotification({
        userId: task.created_by,
        type: 'crew_task_completed',
        title: `Task completed at ${restaurant.display_name}`,
        body: task.title,
        action_url: '/restaurants/merchant?tab=myshift', // Dec 2 B1 (S5): was ?tab=tasks, which the merchant page does not accept; crew tasks are listed in the My shift panel
        emailChannel: false,
        data: {
          restaurantId,
          taskId: task.id,
          params: {
            restaurantName: restaurant.display_name,
            taskTitle: task.title,
          },
        },
      }).catch(() => {});
    }
    res.json({ task });
  } catch (err) {
    next(err);
  }
};

exports.reviewCrewTask = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertManage(restaurant, req.user.id);

    const approved = req.body.approved === true || req.body.approve === true || req.body.status === 'approved';
    const rejected = req.body.rejected === true || req.body.reject === true || req.body.status === 'rejected';
    if (approved === rejected) {
      throw new AppError('Validation failed', 400, 'validation_failed', { review: 'Send either approved=true or rejected=true' });
    }
    const note = normalizeString(req.body.note || req.body.reviewNote || req.body.review_note, 2000);
    const taskParams = [restaurantId, taskId];
    const taskLocationFilter = locationScope.mode === 'assigned'
      ? ` AND location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
      : '';
    const { rows: [existing] } = await pool.query(
      `SELECT * FROM restaurant_crew_tasks WHERE restaurant_id = $1 AND id = $2${taskLocationFilter}`,
      taskParams
    );
    if (!existing) throw new AppError('Crew task not found', 404, 'crew_task_not_found');
    if (existing.status !== 'needs_approval') {
      throw new AppError('Only a task awaiting approval can be reviewed', 409, 'crew_task_not_awaiting_approval');
    }
    if (existing.requires_photo) {
      const { rows: [photoProof] } = await pool.query(
        `SELECT 1 FROM restaurant_crew_task_proofs p
           JOIN restaurant_crew_tasks t ON t.id = p.task_id
          WHERE p.restaurant_id = $1 AND p.task_id = $2 AND p.proof_type = 'photo'
            ${locationScope.mode === 'assigned' ? 'AND t.location_id = ANY($3::bigint[])' : ''}
          LIMIT 1`,
        [restaurantId, taskId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!photoProof) throw new AppError('Photo proof is required before approval', 409, 'crew_photo_required');
    }

    const nextStatus = approved ? 'completed' : 'in_progress';
    const task = await withTransaction(pool, async (client) => {
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_crew_tasks
          SET status = $1,
              completed_at=CASE WHEN $2=TRUE THEN COALESCE(completed_at,NOW()) ELSE NULL END,
              approved_by = CASE WHEN $2 = TRUE THEN $3::uuid ELSE NULL END,
              approved_at = CASE WHEN $2 = TRUE THEN NOW() ELSE NULL END,
              completion_note = COALESCE($4, completion_note),
              updated_at = NOW()
        WHERE restaurant_id = $5 AND id = $6 AND status = 'needs_approval'
          ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($7::bigint[])' : ''}
        RETURNING *`,
        [nextStatus, approved, req.user.id, note, restaurantId, taskId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!updated) throw new AppError('Crew task changed before review was applied', 409, 'crew_task_conflict');
      await client.query(
        `INSERT INTO restaurant_crew_task_events
         (restaurant_id, location_id, task_id, actor_user_id, event_type, old_status, new_status, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          restaurantId,
          existing.location_id,
          taskId,
          req.user.id,
          approved ? 'approved' : 'rejected',
          existing.status,
          updated.status,
          JSON.stringify({ note }),
        ]
      );
      return updated;
    }, 'restaurant_crew_task_review');
    // S-17: the assignee hears the verdict on their task.
    if (task.assigned_to && String(task.assigned_to) !== String(req.user.id)) {
      await sendNotification({
        userId: task.assigned_to,
        type: 'crew_task_reviewed',
        title: approved
          ? `Task approved at ${restaurant.display_name}`
          : `Task sent back at ${restaurant.display_name}`,
        body: task.title,
        action_url: '/restaurants/merchant?tab=myshift',
        emailChannel: false,
        data: {
          restaurantId,
          taskId: task.id,
          params: {
            restaurantName: restaurant.display_name,
            taskTitle: task.title,
            approved,
          },
        },
      }).catch(() => {});
    }
    res.json({ task });
  } catch (err) {
    next(err);
  }
};

exports.listCrewTaskEvents = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { rows: events } = await pool.query(
      `SELECT e.*
         FROM restaurant_crew_task_events e
         JOIN restaurant_crew_tasks t ON t.id = e.task_id
        WHERE e.restaurant_id = $1 AND e.task_id = $2
          ${locationScope.mode === 'assigned' ? 'AND t.location_id = ANY($3::bigint[])' : ''}
        ORDER BY e.created_at ASC`,
      [restaurantId, taskId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
    );
    res.json({ events });
  } catch (err) {
    next(err);
  }
};

async function loadCrewProofTask(userId, restaurantId, taskId) {
  const restaurant = await requireRestaurantAccess(userId, restaurantId);
  const locationScope = await getLocationScope(restaurant, userId);
  const taskParams = [restaurantId, taskId];
  const taskLocationFilter = locationScope.mode === 'assigned'
    ? ` AND location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
    : '';
  const { rows: [task] } = await pool.query(
    `SELECT * FROM restaurant_crew_tasks WHERE restaurant_id = $1 AND id = $2${taskLocationFilter}`,
    taskParams
  );
  if (!task) throw new AppError('Crew task not found', 404, 'crew_task_not_found');
  if (!(await hasRestaurantPermission(restaurant, userId, 'crew.manage'))
    && task.assigned_to
    && String(task.assigned_to) !== String(userId)) {
    throw new AppError('You do not have permission to update this task', 403, 'forbidden');
  }
  return task;
}

async function presentCrewProof(proof) {
  if (!proof?.storage_key) return proof;
  const signedUrl = await getSignedDownloadUrl(proof.storage_key, 900);
  return {
    ...proof,
    file_url: signedUrl,
    download_url: signedUrl,
    download_expires_in_seconds: 900,
  };
}

async function persistCrewProof({
  restaurantId,
  task,
  userId,
  proofType,
  storageKey,
  fileUrl,
  fileName,
  fileSize,
  contentType,
  checksumSha256,
  note,
  metadata,
}) {
  const privateReference = storageKey ? `private://${storageKey}` : fileUrl;
  return withTransaction(pool, async (client) => {
    const { rows: [proof] } = await client.query(
      `INSERT INTO restaurant_crew_task_proofs
         (restaurant_id, task_id, submitted_by, proof_type, file_url, storage_key,
          file_name, file_size, content_type, checksum_sha256, note, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [
        restaurantId,
        task.id,
        userId,
        proofType,
        privateReference,
        storageKey || null,
        fileName,
        fileSize,
        contentType,
        checksumSha256,
        note,
        JSON.stringify(metadata),
      ]
    );
    const proofSatisfiesRequirement = !task.requires_photo || proofType === 'photo';
    const nextStatus = proofSatisfiesRequirement
      ? (task.requires_approval ? 'needs_approval' : 'completed')
      : task.status;
    const { rows: [updatedTask] } = await client.query(
      `UPDATE restaurant_crew_tasks
          SET proof_url = COALESCE(proof_url, $1),
              completion_note = COALESCE($2, completion_note),
              status = CASE
                WHEN $6 = TRUE AND status IN ('not_started','in_progress') THEN $3
                ELSE status
              END,
              completed_at = CASE
                WHEN $6 = TRUE AND $3 = 'completed' AND status IN ('not_started','in_progress')
                  THEN COALESCE(completed_at, NOW())
                ELSE completed_at
              END,
              updated_at = NOW()
        WHERE restaurant_id = $4 AND id = $5
          AND location_id = $7
        RETURNING *`,
      [privateReference, note, nextStatus, restaurantId, task.id, proofSatisfiesRequirement, task.location_id]
    );
    await client.query(
      `INSERT INTO restaurant_crew_task_events
         (restaurant_id, location_id, task_id, actor_user_id, event_type, old_status, new_status, metadata)
       VALUES ($1,$2,$3,$4,'proof_submitted',$5,$6,$7)`,
      [
        restaurantId,
        task.location_id,
        task.id,
        userId,
        task.status,
        updatedTask.status,
        JSON.stringify({ proofId: proof.id, proofType, storageKey, checksumSha256, proofSatisfiesRequirement }),
      ]
    );
    return { proof, task: updatedTask };
  });
}

exports.listCrewTaskProofs = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { rows: proofs } = await pool.query(
      `SELECT p.*, u.first_name, u.last_name
         FROM restaurant_crew_task_proofs p
         LEFT JOIN users u ON u.id = p.submitted_by
         JOIN restaurant_crew_tasks t ON t.id = p.task_id
        WHERE p.restaurant_id = $1 AND p.task_id = $2
          ${locationScope.mode === 'assigned' ? 'AND t.location_id = ANY($3::bigint[])' : ''}
        ORDER BY p.created_at ASC`,
      [restaurantId, taskId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
    );
    res.json({ proofs: await Promise.all(proofs.map(presentCrewProof)) });
  } catch (err) {
    next(err);
  }
};

exports.addCrewTaskProof = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const task = await loadCrewProofTask(req.user.id, restaurantId, taskId);
    const storageKey = normalizeString(req.body.storageKey || req.body.storage_key, 1000);
    const fileUrl = normalizeString(req.body.fileUrl || req.body.file_url, 1000);
    const allowedPrefix = `user-uploads/${req.user.id}/`;
    const hasDirectUrl = fileUrl && /^https?:\/\//i.test(fileUrl);
    if (!hasDirectUrl && (!storageKey || !storageKey.startsWith(allowedPrefix))) {
      throw new AppError(
        'Upload the proof first and provide its authenticated storage key',
        400,
        'crew_proof_storage_key_required'
      );
    }
    const proofType = normalizeString(req.body.proofType || req.body.proof_type, 32) || 'photo';
    if (!CREW_PROOF_TYPES.has(proofType)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { proofType: 'Unsupported proof type' });
    }
    const note = normalizeString(req.body.note, 1000);
    const result = await persistCrewProof({
      restaurantId,
      task,
      userId: req.user.id,
      proofType,
      storageKey,
      fileUrl: hasDirectUrl ? fileUrl : null,
      fileName: normalizeString(req.body.fileName || req.body.file_name, 255),
      fileSize: parsePositiveInt(req.body.fileSize || req.body.file_size),
      contentType: normalizeString(req.body.contentType || req.body.content_type, 160),
      checksumSha256: normalizeString(req.body.checksumSha256 || req.body.checksum_sha256, 64),
      note,
      metadata: safeJson(req.body.metadata),
    });
    res.status(201).json({ ...result, proof: await presentCrewProof(result.proof) });
  } catch (err) {
    next(err);
  }
};

exports.uploadCrewTaskProof = async (req, res, next) => {
  let storageKey = null;
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const task = await loadCrewProofTask(req.user.id, restaurantId, taskId);
    if (!req.file) throw new AppError('Proof file is required', 400, 'proof_file_required');
    const proofType = normalizeString(req.body.proofType || req.body.proof_type, 32)
      || (req.file.mimetype.startsWith('image/') ? 'photo'
        : req.file.mimetype === 'application/pdf' ? 'document' : 'other');
    if (!CREW_PROOF_TYPES.has(proofType)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { proofType: 'Unsupported proof type' });
    }
    storageKey = await uploadFile(
      req.file.buffer,
      `restaurant-crew-proofs/${restaurantId}/${taskId}`,
      req.file.originalname,
      req.file.mimetype
    );
    if (!storageKey) throw new AppError('Private file storage is not configured', 503, 'file_storage_not_configured');
    const checksumSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const result = await persistCrewProof({
      restaurantId,
      task,
      userId: req.user.id,
      proofType,
      storageKey,
      fileName: normalizeString(req.file.originalname, 255),
      fileSize: req.file.size,
      contentType: normalizeString(req.file.mimetype, 160),
      checksumSha256,
      note: normalizeString(req.body.note, 1000),
      metadata: safeJson(req.body.metadata),
    });
    res.status(201).json({ ...result, proof: await presentCrewProof(result.proof) });
  } catch (err) {
    if (storageKey) await deleteFile(storageKey).catch(() => {});
    next(err);
  }
};

exports.listCrewTaskComments = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const { rows: comments } = await pool.query(
      `SELECT c.*, u.first_name, u.last_name
         FROM restaurant_crew_task_comments c
         LEFT JOIN users u ON u.id = c.author_user_id
         JOIN restaurant_crew_tasks t ON t.id = c.task_id
        WHERE c.restaurant_id = $1 AND c.task_id = $2
          ${locationScope.mode === 'assigned' ? 'AND t.location_id = ANY($3::bigint[])' : ''}
        ORDER BY c.created_at ASC`,
      [restaurantId, taskId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
    );
    res.json({ comments });
  } catch (err) {
    next(err);
  }
};

exports.addCrewTaskComment = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const comment = normalizeString(req.body.comment, 2000);
    if (!comment) throw new AppError('Validation failed', 400, 'validation_failed', { comment: 'Comment is required' });
    const { rows: [task] } = await pool.query(
      `SELECT id FROM restaurant_crew_tasks
        WHERE id = $1 AND restaurant_id = $2
          ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($3::bigint[])' : ''}`,
      [taskId, restaurantId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
    );
    if (!task) throw new AppError('Crew task not found', 404, 'crew_task_not_found');
    const { rows: [created] } = await pool.query(
      `INSERT INTO restaurant_crew_task_comments
         (restaurant_id, task_id, author_user_id, comment, attachment_url)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING *`,
      [restaurantId, taskId, req.user.id, comment, normalizeString(req.body.attachmentUrl || req.body.attachment_url, 1000)]
    );
    res.status(201).json({ comment: created });
  } catch (err) {
    next(err);
  }
};

exports.updateRunnerDispatch = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const canManage = await hasRestaurantPermission(restaurant, req.user.id, 'runner.manage');
    // Require runner.update permission for dispatch changes (parity with claim).
    await assertRestaurantPermission(restaurant, req.user.id, ['runner.update', 'runner.manage', 'orders.manage']);
    const hasAssignedTo = Object.prototype.hasOwnProperty.call(req.body, 'assignedTo')
      || Object.prototype.hasOwnProperty.call(req.body, 'assigned_to');
    const assignedTo = req.body.assignedTo ?? req.body.assigned_to ?? null;
    const release = asBool(req.body.release, false);
    const markHandoff = asBool(req.body.markHandoff || req.body.mark_handoff, false);
    if (markHandoff) {
      throw new AppError('Customer handoff is recorded by task completion or proof submission', 409, 'runner_proof_required');
    }
    if (assignedTo && !canManage) {
      throw new AppError('You do not have permission to reassign runner tasks', 403, 'forbidden');
    }
    if ((release || (hasAssignedTo && !assignedTo)) && !canManage) {
      throw new AppError('You do not have permission to release runner tasks', 403, 'forbidden');
    }
    const task = await withTransaction(pool, async (client) => {
      const taskParams = [restaurantId, taskId];
      const taskLocationFilter = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [currentTask] } = await client.query(
        `SELECT * FROM restaurant_runner_tasks WHERE restaurant_id = $1 AND id = $2${taskLocationFilter} FOR UPDATE`,
        taskParams
      );
      if (!currentTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      if (!canManage && String(currentTask.assigned_to || '') !== String(req.user.id)) {
        throw new AppError('This runner task is assigned to another user', 403, 'runner_task_not_assigned');
      }
      let assigneeTier = null;
      let assigneeOffer = null;
      if (assignedTo) {
        // Completable assignment only (D-2437): one assignee truth for
        // both tiers. A member must hold a runner-work permission; an
        // independent must be eligible for this job (capacity, cash,
        // bond). Otherwise the job dead-ends on an actor who cannot
        // open it.
        let offer = {
          cash_collection_required: Boolean(currentTask.cash_collection_required),
          total_cents: null,
          currency_code: restaurant.currency_code || null,
        };
        if (currentTask.food_order_id) {
          const { rows: [order] } = await client.query(
            `SELECT total_cents, currency_code, payment_status
               FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
            [currentTask.food_order_id, restaurantId]
          );
          if (order) {
            offer = {
              cash_collection_required: Boolean(currentTask.cash_collection_required)
                || runnerActor.orderCashCollectionRequired(order),
              total_cents: order.total_cents,
              currency_code: order.currency_code || restaurant.currency_code || null,
            };
          }
        }
        assigneeTier = await runnerActor.assertAssigneeCanWork(client, restaurant, assignedTo, { offer });
        assigneeOffer = offer;
      }
      // Phase 1 (D-2318): custody guard. Assign/reassign/unassign only
      // before pickup; picked-up/en-route food is physically with the
      // current runner, Issue recovers through the state machine, and
      // terminal jobs are history. ETA/route-window-only updates by the
      // assignee or a manager remain allowed in any live state.
      const changesAssignment = release || (hasAssignedTo && String(assignedTo || '') !== String(currentTask.assigned_to || ''));
      if (changesAssignment && !runnerDispatch.ASSIGNABLE_STATUSES.has(currentTask.status)) {
        throw new AppError(
          'This delivery can no longer be reassigned',
          409,
          'runner_dispatch_not_assignable',
          { current_status: currentTask.status }
        );
      }
      if (changesAssignment && !canManage) {
        throw new AppError('You do not have permission to reassign runner tasks', 403, 'forbidden');
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_runner_tasks
            SET assigned_to = CASE
                  WHEN $1 = TRUE THEN NULL
                  WHEN $2 = TRUE THEN $3::uuid
                  ELSE assigned_to
                END,
                status = CASE
                  WHEN $1 = TRUE AND status = 'Assigned' THEN 'Queued'
                  WHEN $3::uuid IS NOT NULL AND status = 'Queued' THEN 'Assigned'
                  ELSE status
                END,
                assignment_source = CASE
                  WHEN $1 = TRUE THEN NULL
                  WHEN $3::uuid IS NOT NULL THEN 'manager'
                  ELSE assignment_source
                END,
                accepted_at = CASE
                  WHEN $1 = TRUE THEN NULL
                  WHEN $3::uuid IS NOT NULL THEN COALESCE(accepted_at, NOW())
                  ELSE accepted_at
                END,
                offered_at = CASE WHEN $1 = TRUE THEN NOW() ELSE offered_at END,
                route_window = COALESCE($4, route_window),
                -- ETA must be in the future (prevents backdating); null keeps existing.
                pickup_eta_at = CASE
                  WHEN $5::timestamptz IS NOT NULL AND $5::timestamptz > NOW() THEN $5::timestamptz
                  ELSE pickup_eta_at
                END,
                delivery_eta_at = CASE
                  WHEN $6::timestamptz IS NOT NULL AND $6::timestamptz > NOW() THEN $6::timestamptz
                  ELSE delivery_eta_at
                END,
                -- handoff_at is intentionally left untouched here: markHandoff
                -- requests are rejected above (409 runner_proof_required) so
                -- customer handoff can only be recorded via task completion or
                -- proof submission. The old CASE WHEN $7 branch was dead.
                updated_at = NOW()
          WHERE restaurant_id = $7 AND id = $8
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($9::bigint[])' : ''}
          RETURNING ${runnerContract.TASK_SUMMARY_RETURNING}`,
        [
          release,
          hasAssignedTo,
          assignedTo,
          normalizeString(req.body.routeWindow || req.body.route_window, 80),
          req.body.pickupEtaAt || req.body.pickup_eta_at || null,
          req.body.deliveryEtaAt || req.body.delivery_eta_at || null,
          restaurantId,
          taskId,
          ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : []),
        ]
      );
      if (updated && changesAssignment) {
        const eventType = !updated.assigned_to
          ? 'unassigned'
          : (currentTask.assigned_to ? 'reassigned' : 'assigned');
        await client.query(
          `INSERT INTO restaurant_runner_dispatch_events
             (restaurant_id, location_id, task_id, actor_user_id, event_type,
              from_assigned_to, to_assigned_to, reason)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [restaurantId, updated.location_id, taskId, req.user.id, eventType,
            currentTask.assigned_to, updated.assigned_to,
            normalizeString(req.body.reason, 1000)]
        );
      }
      if (updated && changesAssignment) {
        // D-2681: cover follows custody. The old runner's reservation
        // releases before the new runner's reserves, same transaction,
        // so cover is never double-held or silently transferred.
        await runnerBond.releaseBondForTask(client, {
          taskId, actorUserId: req.user.id,
          reason: updated.assigned_to ? 'reassigned' : 'unassigned',
        });
        if (updated.assigned_to && assigneeTier === 'independent'
          && assigneeOffer?.cash_collection_required) {
          await runnerBond.reserveBondForTask(client, {
            restaurantId, locationId: updated.location_id, taskId,
            runnerUserId: updated.assigned_to, actorUserId: req.user.id,
            amountCents: assigneeOffer.total_cents,
            currency: assigneeOffer.currency_code,
          });
        }
      }
      return updated;
    }, 'runner_dispatch_update');
    if (!task) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
    broadcastRestaurant(restaurant, 'food:runner:dispatch:updated', { taskId: task.id });
    res.json({ task: runnerContract.projectRunnerTaskSummary(task, { canManage, userId: req.user.id }) });
  } catch (err) {
    next(err);
  }
};

exports.completeRunnerHandoff = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const canManage = await hasRestaurantPermission(restaurant, req.user.id, 'runner.manage');
    // Use server time; ignore client-supplied handoffAt (prevents backdating).
    const handoffAt = new Date().toISOString();
    const note = normalizeString(req.body.note || req.body.handoffNote || req.body.handoff_note, 1000);
    // D-2358: count/verify a customer code before the completion
    // transaction so failed guesses consume the attempt budget.
    const requestedProofMethod = normalizeProofMethod(req.body.method || req.body.proofMethod || req.body.proof_method);
    let proofCodeVerified = false;
    if (requestedProofMethod === 'customer_code') {
      const { rows: [actorTask] } = await pool.query(
        'SELECT assigned_to FROM restaurant_runner_tasks WHERE restaurant_id = $1 AND id = $2',
        [restaurantId, taskId]
      );
      if (!actorTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      if (!canManage && String(actorTask.assigned_to || '') !== String(req.user.id)) {
        throw new AppError('This runner task is assigned to another user', 403, 'runner_task_not_assigned');
      }
      proofCodeVerified = await verifyProofCodeAttempt(
        restaurantId, taskId, req.body.code ?? req.body.proofCode ?? req.body.proof_code
      );
    }
    const result = await withTransaction(pool, async (client) => {
      const taskParams = [restaurantId, taskId];
      const taskLocationFilter = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [currentTask] } = await client.query(
        `SELECT *
           FROM restaurant_runner_tasks
          WHERE restaurant_id = $1 AND id = $2${taskLocationFilter}
          FOR UPDATE`,
        taskParams
      );
      if (!currentTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      if (!canManage && String(currentTask.assigned_to || '') !== String(req.user.id)) {
        throw new AppError('This runner task is assigned to another user', 403, 'runner_task_not_assigned');
      }
      if (!currentTask.assigned_to) {
        throw new AppError('Runner handoff requires an assigned runner', 409, 'runner_task_unassigned');
      }
      // Enforce proof requirement: tasks with requires_proof=true must include
      // proof. P2-4-F07: the old gate treated any truthy req.body.metadata
      // (including {}) or any non-empty method string as proof. Proof is
      // self-attested by design, but it must at least be a known method from
      // the shared allowlist with a written note; anything else is a formal
      // bypass and is rejected.
      const proofMethod = normalizeProofMethod(req.body.method || req.body.proofMethod || req.body.proof_method);
      if (currentTask.requires_proof) {
        if (!proofMethod) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            method: 'Proof method must be one of: customer_code, photo, signature, customer_name, delivery, note',
          });
        }
        if (!note) {
          throw new AppError('A proof note is required when logging delivery proof', 400, 'proof_note_required');
        }
      } else if ((req.body.method || req.body.proofMethod || req.body.proof_method) && !proofMethod) {
        // Proof is optional for this task, but a supplied method must still
        // come from the allowlist.
        throw new AppError('Validation failed', 400, 'validation_failed', {
          method: 'Proof method must be one of: customer_code, photo, signature, customer_name, delivery, note',
        });
      }
      // D-2358 proof ladder strength, recipient, and code single-use.
      if (proofMethod) {
        let totalCents = 0;
        if (currentTask.food_order_id) {
          const { rows: [orderRow] } = await client.query(
            'SELECT total_cents FROM food_orders WHERE id = $1 AND restaurant_id = $2',
            [currentTask.food_order_id, restaurantId]
          );
          totalCents = Number(orderRow?.total_cents || 0);
        }
        runnerCashLedger.assertProofStrength(currentTask, totalCents, proofMethod);
        if (proofMethod === 'customer_name'
          && !normalizeString(req.body.recipientName ?? req.body.recipient_name, 200)) {
          throw new AppError('Recipient name is required for this proof method', 400, 'proof_recipient_required');
        }
        if (proofMethod === 'customer_code') {
          if (!proofCodeVerified || !currentTask.proof_code_hash
            || currentTask.proof_code_verified_at
            || !currentTask.proof_code_expires_at
            || new Date(currentTask.proof_code_expires_at).getTime() <= Date.now()) {
            throw new AppError('Customer proof code is invalid or expired', 409, 'runner_proof_code_invalid');
          }
          await client.query(
            `UPDATE restaurant_runner_tasks
                SET proof_code_verified_at = NOW(), proof_code_hash = NULL
              WHERE restaurant_id = $1 AND id = $2`,
            [restaurantId, taskId]
          );
        }
      }
      // M14: only 'En route' may move to 'Completed' (transition map), which
      // also rejects already-terminal tasks.
      assertLegalRunnerCompletion(currentTask.status);
      const { rows: [task] } = await client.query(
        `UPDATE restaurant_runner_tasks
            SET status = 'Completed',
                handoff_at = COALESCE($1::timestamptz, handoff_at, NOW()),
                completed_at = COALESCE(completed_at, COALESCE($1::timestamptz, NOW())),
                updated_at = NOW()
          WHERE restaurant_id = $2 AND id = $3
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($4::bigint[])' : ''}
          RETURNING ${runnerContract.TASK_SUMMARY_RETURNING}`,
        [handoffAt, restaurantId, taskId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      let proof = null;
      // A proof row is recorded only when there is actual proof content
      // (a validated method or a written note). Arbitrary metadata alone no
      // longer mints a proof row.
      if (note || proofMethod) {
        const { rows: [createdProof] } = await client.query(
          `INSERT INTO restaurant_runner_proofs
             (restaurant_id, task_id, method, note, created_by,
              recipient_name, artifact_reference, artifact_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, task_id, method, note, created_by, created_at,
                     recipient_name, dispute_state`,
          [
            restaurantId,
            taskId,
            proofMethod || 'note',
            note || null,
            req.user.id,
            normalizeString(req.body.recipientName ?? req.body.recipient_name, 200),
            normalizeString(req.body.artifactReference ?? req.body.artifact_reference, 500),
            normalizeString(req.body.artifactHash ?? req.body.artifact_hash, 128),
          ]
        );
        proof = createdProof;
      }
      let order = null;
      if (task.food_order_id) {
        // M14: unpaid pay_now orders must not complete on runner handoff.
        const { rows: [orderForHandoff] } = await client.query(
          `SELECT id, payment_status, metadata
             FROM food_orders
            WHERE id = $1 AND restaurant_id = $2 AND fulfillment_type = 'delivery'
            FOR UPDATE`,
          [task.food_order_id, restaurantId]
        );
        if (orderForHandoff) assertFoodOrderPaidForHandoff(orderForHandoff);
        const { rows: [completedOrder] } = await client.query(
          `UPDATE food_orders
              SET status = 'completed',
                  kitchen_stage = 'handed_off',
                  completed_at = COALESCE(completed_at, COALESCE($1::timestamptz, NOW())),
                  handed_off_at = COALESCE(handed_off_at, COALESCE($1::timestamptz, NOW())),
                  handed_off_by = COALESCE(handed_off_by, $2),
                  updated_at = NOW()
            WHERE id = $3 AND restaurant_id = $4 AND fulfillment_type = 'delivery'
              AND status IN ('accepted','preparing','ready')
            RETURNING id, restaurant_id, location_id, status, queue_number, completed_at, handed_off_at`,
          [handoffAt, req.user.id, task.food_order_id, restaurantId]
        );
        order = completedOrder || null;
        if (order) {
          await consumeInventoryForOrder(client, {
            restaurantId,
            orderId: order.id,
            locationId: order.location_id,
            actorUserId: req.user.id,
          });
          await client.query(
            `INSERT INTO restaurant_kitchen_events
               (restaurant_id, food_order_id, event_type, from_status, to_status, reason, metadata, created_by)
             VALUES ($1,$2,'order_delivery_handoff','ready','completed',$3,$4::jsonb,$5)`,
            [restaurantId, order.id, note, JSON.stringify({ runnerTaskId: task.id, proofId: proof?.id || null }), req.user.id]
          );
        }
      }
      return { task, proof, order };
    }, 'restaurant_runner_handoff');
    if (result.order) {
      require('../services/foodCashbackService').hookFoodCashback(result.order.id, 'earn');
    }
    broadcastRestaurant(restaurant, 'food:runner:handoff', { taskId: result.task.id, order: result.order });
    res.status(201).json({
      task: runnerContract.projectRunnerTaskSummary(result.task, { canManage, userId: req.user.id }),
      proof: result.proof,
      order: result.order,
    });
  } catch (err) {
    next(err);
  }
};

exports.listRunnerOffers = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['runner.update', 'runner.manage', 'orders.manage']);
    // Phase 1 (D-2318): explicit offline means not visible to dispatch.
    const { rows: [presenceRow] } = await pool.query(
      `SELECT is_online, gps_status, location_id, online_since, last_seen_at
         FROM restaurant_runner_presence
        WHERE restaurant_id = $1 AND runner_user_id = $2`,
      [restaurantId, req.user.id]
    );
    const presence = runnerDispatch.projectPresence(presenceRow || null);
    // Phase 4 (D-2436): an independent sees only jobs they can claim.
    // Base eligibility blocks the whole pool by name; per-offer
    // capacity/cash/bond filtering happens after projection below.
    const independent = runnerActor.isIndependentActor(restaurant);
    const baseEvaluation = independent
      ? runnerActor.evaluateIndependentActor(restaurant) : null;
    if (!presence.online || (baseEvaluation && !baseEvaluation.eligible)) {
      return res.json({
        offers: [], presence,
        setup_blockers: runnerDispatch.setupBlockers(presence),
        independent_blockers: baseEvaluation ? baseEvaluation.blockers : [],
      });
    }
    const offerParams = [restaurantId, req.user.id];
    const offerLocationFilter = locationScope.mode === 'assigned'
      ? ` AND t.location_id = ANY($${offerParams.push(locationScope.location_ids)}::bigint[])`
      : '';
    // Narrow projection only: trackingToken stripped (never selected;
    // it lives in order metadata, not exposed to runners).
    const { rows: offerRows } = await pool.query(
      `SELECT ${runnerContract.RUNNER_TASK_SELECT}
         FROM restaurant_runner_tasks t
         ${runnerContract.RUNNER_TASK_JOINS}
        WHERE t.restaurant_id = $1
          AND t.assigned_to IS NULL
          AND t.status IN ('Queued','Ready')
          AND (t.offer_expires_at IS NULL OR t.offer_expires_at > NOW())
          AND NOT EXISTS (
            SELECT 1
              FROM restaurant_runner_task_declines d
             WHERE d.task_id = t.id AND d.runner_user_id = $2
          )
          ${offerLocationFilter}
        ORDER BY t.created_at ASC, t.id ASC
        LIMIT 100`,
      offerParams
    );
    // D-2296: offers reveal area/cash/fee/expiry only, never full address,
    // instructions, contact rule, or customer identity before claim.
    // Phase 5 (D-2342): fair order with explained reasons. Ranking never
    // reads decline history, fee, or tip; claim/decline are unchanged.
    // Filter on raw rows, not the projection: the projection zeroes an
    // unknown cash amount, and an unknown amount must block (D-2436),
    // never show as a claimable zero-cash offer.
    let visibleRows = offerRows;
    if (independent) {
      const activeJobs = await runnerActor.countActiveJobs(pool, req.user.id);
      visibleRows = offerRows.filter((row) => runnerActor.evaluateIndependentActor(
        restaurant,
        {
          offer: {
            cash_collection_required: Boolean(row.cash_collection_required)
              || runnerActor.orderCashCollectionRequired(row),
            total_cents: row.total_cents,
            currency_code: row.currency_code || restaurant.currency_code || null,
          },
          activeJobs,
        }
      ).eligible);
    }
    const projected = visibleRows.map((row) => runnerContract.projectRunnerOffer(row));
    const offers = runnerOptimization.optimizationEnabled()
      ? runnerOptimization.rankOffers(projected)
      : projected.map((offer) => ({
        ...offer, eta_assessment: runnerOptimization.assessEta(offer),
      }));
    res.json({
      offers, presence,
      setup_blockers: runnerDispatch.setupBlockers(presence),
      independent_blockers: [],
    });
  } catch (err) {
    next(err);
  }
};

exports.claimRunnerTask = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['runner.update', 'runner.manage', 'orders.manage']);
    const task = await withTransaction(pool, async (client) => {
      let claimBond = null;
      const { rows: [claimPresence] } = await client.query(
        `SELECT is_online FROM restaurant_runner_presence
          WHERE restaurant_id = $1 AND runner_user_id = $2 FOR UPDATE`,
        [restaurantId, req.user.id]
      );
      if (claimPresence && claimPresence.is_online === false) {
        throw new AppError('You are offline and not visible to dispatch', 409, 'runner_offline');
      }
      if (runnerActor.isIndependentActor(restaurant)) {
        // Phase 4 (D-2436): eligibility re-checked inside the claim
        // transaction, standing rows locked, so a suspension, opt-out,
        // capacity fill, or bond change racing the claim cannot slip
        // an ineligible claim through. The atomic UPDATE below remains
        // the double-claim guard.
        const standing = await runnerActor.loadIndependentStanding(
          client, restaurantId, req.user.id, { forUpdate: true }
        );
        if (runnerActor.standingIsRevoked(standing)) {
          throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
        }
        const claimTaskParams = [restaurantId, taskId, req.user.id];
        const claimTaskLocationFilter = locationScope.mode === 'assigned'
          ? ` AND t.location_id = ANY($${claimTaskParams.push(locationScope.location_ids)}::bigint[])`
          : '';
        const { rows: [claimTask] } = await client.query(
          `SELECT t.id, t.assigned_to, t.status, t.offer_expires_at,
                  t.cash_collection_required,
                  o.total_cents, o.currency_code, o.payment_status,
                  EXISTS (SELECT 1 FROM restaurant_runner_task_declines d
                           WHERE d.task_id = t.id AND d.runner_user_id = $3) AS declined
             FROM restaurant_runner_tasks t
             LEFT JOIN food_orders o ON o.id = t.food_order_id
            WHERE t.restaurant_id = $1 AND t.id = $2${claimTaskLocationFilter}
            FOR UPDATE OF t`,
          claimTaskParams
        );
        if (!claimTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
        const claimable = !claimTask.assigned_to
          && ['Queued', 'Ready'].includes(claimTask.status)
          && (!claimTask.offer_expires_at || new Date(claimTask.offer_expires_at) > new Date())
          && !claimTask.declined;
        if (!claimable) {
          throw new AppError('This delivery offer is no longer available', 409, 'runner_offer_unavailable');
        }
        const activeJobs = await runnerActor.countActiveJobs(client, req.user.id);
        const evaluation = runnerActor.evaluateIndependentActor(standing, {
          offer: {
            cash_collection_required: Boolean(claimTask.cash_collection_required)
              || runnerActor.orderCashCollectionRequired(claimTask),
            total_cents: claimTask.total_cents,
            currency_code: claimTask.currency_code || restaurant.currency_code || null,
          },
          activeJobs,
        });
        if (!evaluation.eligible) {
          throw new AppError('You are not eligible for this delivery', 409, 'runner_not_eligible', {
            blockers: evaluation.blockers,
          });
        }
        if (Boolean(claimTask.cash_collection_required)
          || runnerActor.orderCashCollectionRequired(claimTask)) {
          claimBond = {
            amountCents: claimTask.total_cents,
            currency: claimTask.currency_code || restaurant.currency_code || null,
          };
        }
      }
      const taskParams = [req.user.id, restaurantId, taskId];
      const taskLocationFilter = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [claimed] } = await client.query(
        `UPDATE restaurant_runner_tasks
            SET assigned_to = $1,
                status = CASE WHEN status = 'Queued' THEN 'Assigned' ELSE status END,
                assignment_source = 'self_claim',
                accepted_at = NOW(),
                updated_at = NOW()
          WHERE restaurant_id = $2
            AND id = $3
            AND assigned_to IS NULL
            AND status IN ('Queued','Ready')
            AND (offer_expires_at IS NULL OR offer_expires_at > NOW())
            ${taskLocationFilter}
            AND NOT EXISTS (
              SELECT 1
                FROM restaurant_runner_task_declines d
               WHERE d.task_id = restaurant_runner_tasks.id
                 AND d.runner_user_id = $1
            )
          RETURNING ${runnerContract.TASK_SUMMARY_RETURNING}`,
        taskParams
      );
      if (!claimed) {
        const existingParams = [restaurantId, taskId];
        const existingLocationFilter = locationScope.mode === 'assigned'
          ? ` AND location_id = ANY($${existingParams.push(locationScope.location_ids)}::bigint[])`
          : '';
        const { rows: [existing] } = await client.query(
          `SELECT assigned_to, status, offer_expires_at
             FROM restaurant_runner_tasks
            WHERE restaurant_id = $1 AND id = $2${existingLocationFilter}`,
          existingParams
        );
        if (!existing) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
        throw new AppError('This delivery offer is no longer available', 409, 'runner_offer_unavailable');
      }
      if (claimBond) {
        // D-2681: claiming a cash job reserves exactly the cash due,
        // in the claim transaction. Insufficient cover rolls the
        // claim back; the offer stays open for an eligible runner.
        await runnerBond.reserveBondForTask(client, {
          restaurantId, locationId: claimed.location_id, taskId,
          runnerUserId: req.user.id, actorUserId: req.user.id,
          amountCents: claimBond.amountCents, currency: claimBond.currency,
        });
      }
      return claimed;
    });
    broadcastRestaurant(restaurant, 'food:runner:task:claimed', { taskId: task.id, runnerUserId: req.user.id });
    res.json({ task: runnerContract.projectRunnerTaskSummary(task, { userId: req.user.id }) });
  } catch (err) {
    next(err);
  }
};

exports.declineRunnerTask = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['runner.update', 'runner.manage', 'orders.manage']);
    const declineParams = [restaurantId, taskId, req.user.id, normalizeString(req.body.reason, 1000)];
    const declineLocationFilter = locationScope.mode === 'assigned'
      ? ` AND t.location_id = ANY($${declineParams.push(locationScope.location_ids)}::bigint[])`
      : '';
    const { rows: [decline] } = await pool.query(
      `INSERT INTO restaurant_runner_task_declines
         (restaurant_id, task_id, runner_user_id, reason)
       SELECT $1, t.id, $3, $4
         FROM restaurant_runner_tasks t
        WHERE t.restaurant_id = $1
          AND t.id = $2
          AND t.assigned_to IS NULL
          AND t.status IN ('Queued','Ready')
          ${declineLocationFilter}
       ON CONFLICT (task_id, runner_user_id)
       DO UPDATE SET reason = EXCLUDED.reason, created_at = NOW()
       RETURNING id, task_id, runner_user_id, reason, created_at`,
      declineParams
    );
    if (!decline) throw new AppError('This delivery offer is no longer available', 409, 'runner_offer_unavailable');
    broadcastRestaurant(restaurant, 'food:runner:task:declined', { taskId, runnerUserId: req.user.id });
    res.status(201).json({ decline });
  } catch (err) {
    next(err);
  }
};

exports.logRunnerLocation = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId || req.body.taskId || req.body.task_id);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['runner.update', 'runner.manage', 'orders.manage']);
    const latitude = parseFiniteNumber(req.body.latitude ?? req.body.lat, 'latitude');
    const longitude = parseFiniteNumber(req.body.longitude ?? req.body.lng, 'longitude');
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      throw new AppError('Validation failed', 400, 'validation_failed', { location: 'Invalid latitude/longitude' });
    }
    const rawAccuracy = req.body.accuracyMeters ?? req.body.accuracy_meters;
    const accuracyMeters = rawAccuracy === undefined || rawAccuracy === null || rawAccuracy === ''
      ? null
      : Number(rawAccuracy);
    if (accuracyMeters !== null && (!Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 10000)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { accuracyMeters: 'Accuracy must be between 0 and 10000 meters' });
    }
    // D-2296: location is the assigned runner's own en-route signal only.
    // Managers cannot post as another runner; no task, no ping.
    const claimedRunnerId = req.body.runnerUserId || req.body.runner_user_id;
    if (claimedRunnerId && String(claimedRunnerId) !== String(req.user.id)) {
      throw new AppError('Location can only be shared by the assigned runner', 403, 'runner_location_impersonation_forbidden');
    }
    if (!taskId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { taskId: 'Runner task is required' });
    }
    // Lock, re-check assignee + En route, insert ping, and update the
    // task's last location in one transaction: a completion or
    // reassignment racing the check must not record a ping afterwards.
    const ping = await withTransaction(pool, async (client) => {
      const taskParams = [taskId, restaurantId];
      const taskLocationFilter = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [task] } = await client.query(
        `SELECT id, assigned_to, status FROM restaurant_runner_tasks
          WHERE id = $1 AND restaurant_id = $2${taskLocationFilter} FOR UPDATE`,
        taskParams
      );
      if (!task) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      if (String(task.assigned_to || '') !== String(req.user.id)) {
        throw new AppError('This runner task is assigned to another user', 403, 'runner_task_not_assigned');
      }
      if (task.status !== 'En route') {
        throw new AppError('Location sharing is only active while en route', 409, 'runner_location_not_en_route');
      }
      // Always use server time; ignore client capturedAt (prevents backdating).
      const { rows: [createdPing] } = await client.query(
        `INSERT INTO restaurant_runner_location_pings
           (restaurant_id, task_id, runner_user_id, latitude, longitude, accuracy_meters, captured_at)
         VALUES ($1,$2,$3,$4,$5,$6,NOW())
         RETURNING id, task_id, runner_user_id, latitude, longitude, accuracy_meters, captured_at`,
        [restaurantId, taskId, req.user.id, latitude, longitude, accuracyMeters]
      );
      const updateParams = [latitude, longitude, createdPing.captured_at, taskId, restaurantId];
      const updateLocationFilter = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${updateParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      await client.query(
        `UPDATE restaurant_runner_tasks
            SET last_latitude = $1,
                last_longitude = $2,
                last_location_at = $3,
                updated_at = NOW()
          WHERE id = $4 AND restaurant_id = $5 AND status = 'En route'${updateLocationFilter}`,
        updateParams
      );
      return createdPing;
    }, 'runner_location_ping');
    // Identifiers only on the socket: precise coordinates never broadcast.
    broadcastRestaurant(restaurant, 'food:runner:location', {
      taskId: ping.task_id,
      runnerUserId: ping.runner_user_id,
      capturedAt: ping.captured_at,
    });
    res.status(201).json({ ping });
  } catch (err) {
    next(err);
  }
};

exports.listRunnerSettlements = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['runner.update', 'runner.manage', 'orders.manage']);
    const status = normalizeString(req.query.status, 24);
    const params = [restaurantId];
    let filter = '';
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      filter += ` AND s.location_id = ANY($${params.length}::bigint[])`;
    }
    if (status && RUNNER_SETTLEMENT_STATUSES.has(status)) {
      params.push(status);
      filter += ` AND s.status = $${params.length}`;
    }
    const canManage = await hasRestaurantPermission(restaurant, req.user.id, 'runner.manage');
    if (!canManage) {
      params.push(req.user.id);
      filter += ` AND s.runner_user_id = $${params.length}`;
    }
    const { rows } = await pool.query(
      `SELECT s.id, s.restaurant_id, s.location_id, s.task_id, s.food_order_id,
              s.runner_user_id, s.delivery_fee_cents, s.tip_cents,
              s.cash_collected_cents, s.cash_remitted_cents, s.remitted_at,
              s.status, s.note, s.approved_by, s.approved_at, s.paid_at,
              s.payment_reference, s.created_at, s.updated_at,
              s.paid_by, s.single_manager_exception,
              EXISTS (SELECT 1 FROM restaurant_runner_proofs p
                       WHERE p.restaurant_id = s.restaurant_id
                         AND p.task_id = s.task_id
                         AND p.dispute_state = 'open') AS proof_dispute_open,
              COALESCE(o.currency_code, fr.currency_code, 'USD') AS currency_code
         FROM restaurant_runner_settlements s
         LEFT JOIN food_orders o ON o.id = s.food_order_id
         LEFT JOIN food_restaurants fr ON fr.id = s.restaurant_id
        WHERE s.restaurant_id = $1 ${filter}
        ORDER BY s.created_at DESC
        LIMIT 100`,
      params
    );
    // D-2296/D-2297: role-aware actions; blocked work names its blocker.
    const settlements = rows.map((row) => {
      const allowed = [];
      let blockedReasonKey = null;
      if (canManage && ['pending', 'disputed'].includes(row.status)) allowed.push('approve');
      if (canManage && ['pending', 'approved', 'disputed'].includes(row.status)
        && Number(row.cash_collected_cents || 0) > Number(row.cash_remitted_cents || 0)) {
        allowed.push('record_remittance');
      }
      if (canManage && ['pending', 'approved', 'disputed'].includes(row.status)) allowed.push('correct');
      if (canManage && row.status === 'paid') allowed.push('reverse');
      if (canManage && row.status === 'approved') {
        if (row.proof_dispute_open) blockedReasonKey = 'proof_dispute_open';
        else if (!row.approved_by) blockedReasonKey = 'approver_unknown';
        else if (Number(row.cash_collected_cents || 0) > Number(row.cash_remitted_cents || 0)) {
          blockedReasonKey = 'cash_remittance_required';
        } else if (String(row.approved_by) === String(req.user.id)) {
          // D-2359: server re-checks sole-manager eligibility, cap,
          // cash, and dispute at payment; the action only names the path.
          allowed.push('mark_paid_single_manager');
          blockedReasonKey = 'same_approver';
        } else allowed.push('mark_paid');
      }
      if (canManage && ['pending', 'disputed'].includes(row.status) && row.proof_dispute_open) {
        blockedReasonKey = 'proof_dispute_open';
      }
      return { ...row, allowed_actions: allowed, blocked_reason_key: blockedReasonKey };
    });
    res.json({ settlements, viewer: { user_id: req.user.id, can_manage: canManage } });
  } catch (err) {
    next(err);
  }
};

exports.upsertRunnerSettlement = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId || req.body.taskId || req.body.task_id);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    await assertRestaurantPermission(restaurant, req.user.id, ['runner.update', 'runner.manage', 'orders.manage']);
    const canManage = await hasRestaurantPermission(restaurant, req.user.id, 'runner.manage');
    const status = normalizeString(req.body.status, 24) || 'pending';
    if (!RUNNER_SETTLEMENT_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported settlement status' });
    }
    if (!taskId) {
      throw new AppError('Validation failed', 400, 'validation_failed', { taskId: 'Runner task is required' });
    }
    if (['approved', 'paid', 'voided'].includes(status) && !canManage) {
      throw new AppError('You do not have permission to approve settlements', 403, 'forbidden');
    }
    // D-2297: omitted cash is NOT zero. null means "preserve recorded";
    // explicit zero is a recorded fact and is honored as supplied.
    const rawCollected = req.body.cashCollectedCents ?? req.body.cash_collected_cents;
    const suppliedCollected = rawCollected === undefined || rawCollected === null || rawCollected === ''
      ? null
      : parseCents(rawCollected, 'cashCollectedCents');
    const rawRemitted = req.body.cashRemittedCents ?? req.body.cash_remitted_cents;
    const suppliedRemitted = rawRemitted === undefined || rawRemitted === null || rawRemitted === ''
      ? null
      : parseCents(rawRemitted, 'cashRemittedCents');
    if (suppliedRemitted !== null && !canManage) {
      throw new AppError('Only a manager can record cash remittance', 403, 'forbidden');
    }
    const settlementTransitions = {
      pending: new Set(['pending', 'approved', 'disputed', 'voided']),
      disputed: new Set(['pending', 'approved', 'disputed', 'voided']),
      approved: new Set(['approved', 'paid', 'disputed', 'voided']),
      paid: new Set(['paid']),
      voided: new Set(['voided']),
    };
    const settlement = await withTransaction(pool, async (client) => {
      const taskParams = [taskId, restaurantId];
      const taskLocationFilter = locationScope.mode === 'assigned'
        ? ` AND t.location_id = ANY($${taskParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [task] } = await client.query(
        `SELECT t.id, t.location_id, t.food_order_id, t.assigned_to, t.status AS task_status,
                t.handoff_at, t.cash_collection_required,
                fo.delivery_fee_cents, fo.tip_cents, fo.total_cents,
                fo.payment_status, fo.fulfillment_type,
                COALESCE(fo.currency_code, fr.currency_code, 'USD') AS currency_code
           FROM restaurant_runner_tasks t
           JOIN food_restaurants fr ON fr.id = t.restaurant_id
           LEFT JOIN food_orders fo ON fo.id = t.food_order_id
          WHERE t.id = $1 AND t.restaurant_id = $2${taskLocationFilter}
          FOR UPDATE OF t`,
        taskParams
      );
      if (!task) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      if (!canManage && String(task.assigned_to || '') !== String(req.user.id)) {
        throw new AppError('This runner task is assigned to another user', 403, 'runner_task_not_assigned');
      }
      if (!task.assigned_to) throw new AppError('Runner task must be assigned before settlement', 409, 'runner_task_unassigned');
      if (status !== 'voided' && (task.task_status !== 'Completed' || !task.handoff_at)) {
        throw new AppError('Settlement requires a completed customer handoff', 409, 'runner_handoff_incomplete');
      }
      // D-2339: an unresolved offline conflict on this job blocks
      // settlement approval/payment until a manager acknowledges it.
      // Money fails closed; pending/disputed creation stays available
      // so the runner's cash record is never stranded.
      if (['approved', 'paid'].includes(status)) {
        const { rows: [unresolved] } = await client.query(
          `SELECT 1 FROM restaurant_runner_offline_events e
            WHERE e.restaurant_id = $1 AND e.task_id = $2
              AND e.result = 'conflict'
              AND NOT EXISTS (
                SELECT 1 FROM restaurant_runner_offline_conflict_resolutions r
                 WHERE r.event_id = e.event_id)
            LIMIT 1`,
          [restaurantId, taskId]
        );
        if (unresolved) {
          throw new AppError(
            'Settlement is blocked by an unresolved offline sync conflict',
            409,
            'runner_offline_conflict_unresolved'
          );
        }
      }
      // D-2358: an open proof dispute blocks approval/payment until a
      // manager resolves it; money changes only via approved events.
      if (['approved', 'paid'].includes(status)) {
        const { rows: [openDispute] } = await client.query(
          `SELECT 1 FROM restaurant_runner_proofs
            WHERE restaurant_id = $1 AND task_id = $2 AND dispute_state = 'open'
            LIMIT 1`,
          [restaurantId, taskId]
        );
        if (openDispute) {
          throw new AppError(
            'Settlement is blocked by an open proof dispute',
            409,
            'runner_proof_dispute_open'
          );
        }
      }
      const { rows: [existingSettlement] } = await client.query(
        `SELECT * FROM restaurant_runner_settlements
          WHERE restaurant_id = $1 AND task_id = $2
          FOR UPDATE`,
        [restaurantId, taskId]
      );
      if (!existingSettlement && status !== 'pending') {
        throw new AppError('A new settlement must start as pending', 409, 'invalid_settlement_transition');
      }
      if (existingSettlement && !settlementTransitions[existingSettlement.status]?.has(status)) {
        throw new AppError('Settlement status transition is not allowed', 409, 'invalid_settlement_transition');
      }
      const effectiveCollected = suppliedCollected !== null
        ? suppliedCollected
        : Number(existingSettlement?.cash_collected_cents || 0);
      const effectiveRemitted = suppliedRemitted !== null
        ? suppliedRemitted
        : Number(existingSettlement?.cash_remitted_cents || 0);
      // Recorded cash never decreases. Explicit zero (or any lower figure)
      // from a second manager must not erase the runner's reported cash
      // or recorded remittance; corrections go through dispute/void with
      // the figures intact, never a silent rewrite. Once approved, the
      // collected figure is frozen outright.
      if (existingSettlement && suppliedCollected !== null
        && suppliedCollected < Number(existingSettlement.cash_collected_cents || 0)) {
        throw new AppError('Recorded cash collected cannot be reduced', 409, 'cash_collection_cannot_decrease');
      }
      if (existingSettlement && suppliedRemitted !== null
        && suppliedRemitted < Number(existingSettlement.cash_remitted_cents || 0)) {
        throw new AppError('Recorded cash remitted cannot be reduced', 409, 'cash_remittance_cannot_decrease');
      }
      if (existingSettlement?.status === 'approved' && suppliedCollected !== null
        && suppliedCollected !== Number(existingSettlement.cash_collected_cents || 0)) {
        throw new AppError('Approved settlement cash collected is frozen', 409, 'settlement_cash_frozen');
      }
      if (effectiveCollected > 0 && !task.cash_collection_required) {
        throw new AppError('This delivery does not require cash collection', 409, 'cash_collection_not_required');
      }
      if (effectiveCollected > Number(task.total_cents || 0)) {
        throw new AppError('Cash collected exceeds the order total', 409, 'cash_collection_exceeds_order');
      }
      if (effectiveRemitted > effectiveCollected) {
        throw new AppError('Cash remitted cannot exceed cash collected', 409, 'cash_remittance_exceeds_collected');
      }
      if (Number(task.total_cents || 0) > 0 && effectiveRemitted > Number(task.total_cents)) {
        throw new AppError('Cash remitted cannot exceed the order total', 409, 'cash_remittance_exceeds_order');
      }
      // Paid financials frozen: supplied differing figures reject, omitted preserve.
      if (existingSettlement?.status === 'paid' && status === 'paid') {
        if (suppliedCollected !== null && suppliedCollected !== Number(existingSettlement.cash_collected_cents || 0)) {
          throw new AppError('Paid settlement financials are frozen', 409, 'settlement_frozen');
        }
        if (suppliedRemitted !== null && suppliedRemitted !== Number(existingSettlement.cash_remitted_cents || 0)) {
          throw new AppError('Paid settlement financials are frozen', 409, 'settlement_frozen');
        }
      }
      const paymentReference = normalizeString(req.body.paymentReference || req.body.payment_reference, 200);
      const effectiveFeeCents = existingSettlement
        ? Number(existingSettlement.delivery_fee_cents || 0)
        : Number(task.delivery_fee_cents || 0);
      const effectiveTipCents = existingSettlement
        ? Number(existingSettlement.tip_cents || 0)
        : Number(task.tip_cents || 0);
      const totalCents = effectiveFeeCents + effectiveTipCents + effectiveCollected;
      if (status === 'paid' && totalCents > 0 && !paymentReference && !existingSettlement?.payment_reference) {
        throw new AppError('Payment reference is required for paid settlements', 400, 'payment_reference_required');
      }
      // Separation of duties: approver cannot mark paid; unknown
      // approver fails closed. D-2359 single-manager exception: the
      // sole eligible manager may approve and pay with an explicit
      // reason, under the cap, no cash mismatch or open proof dispute
      // (both checked above), audited and owner-notified below. A
      // runner can never use it on their own settlement.
      let singleManagerException = false;
      const exceptionReason = normalizeString(
        req.body.singleManagerExceptionReason ?? req.body.exception_reason, 1000
      );
      if (status === 'paid' && existingSettlement?.status !== 'paid') {
        const approverId = existingSettlement?.approved_by || null;
        if (!approverId) {
          throw new AppError('This settlement was approved before approver recording began; re-approve it first so the approver is recorded', 403, 'runner_settlement_approver_unknown');
        }
        if (String(approverId) === String(req.user.id)) {
          if (String(task.assigned_to || '') === String(req.user.id)) {
            throw new AppError('The approving manager cannot also mark this settlement paid', 403, 'runner_settlement_self_mark_paid');
          }
          const { rows: [eligible] } = await client.query(
            `SELECT COUNT(DISTINCT user_id)::int AS count FROM (
               SELECT b.user_id FROM businesses b WHERE b.id = $1
               UNION SELECT fr.owner_user_id FROM food_restaurants fr WHERE fr.id = $2
               UNION SELECT bm.member_id FROM business_members bm
                      WHERE bm.business_id = $1 AND bm.status = 'active'
                        AND bm.role IN ('manager', 'owner')
                        AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
             ) eligible WHERE user_id IS NOT NULL`,
            [restaurant.business_id, restaurantId]
          );
          const blocked = runnerCashLedger.singleManagerExceptionEligible({
            eligibleManagerCount: eligible?.count,
            amountCents: effectiveFeeCents + effectiveTipCents,
            cashCollectedCents: effectiveCollected,
            cashRemittedCents: effectiveRemitted,
            openProofDispute: false,
            reason: (req.body.singleManagerException === true
              || req.body.single_manager_exception === true) ? exceptionReason : null,
          });
          if (blocked) {
            throw new AppError(
              'The approving manager cannot also mark this settlement paid',
              403,
              'runner_settlement_self_mark_paid',
              { exception_blocked_reason: blocked }
            );
          }
          singleManagerException = true;
        }
      }
      if (status === 'paid' && effectiveCollected > 0 && effectiveRemitted < effectiveCollected) {
        throw new AppError(
          'Cash remittance must cover the reported cash collection before the settlement can be marked paid',
          409,
          'cash_remittance_required'
        );
      }
      const { rows: [updated] } = await client.query(
        `INSERT INTO restaurant_runner_settlements
         (restaurant_id, location_id, task_id, food_order_id, runner_user_id, delivery_fee_cents, tip_cents,
          cash_collected_cents, cash_remitted_cents, remitted_at, remitted_by,
          status, note, approved_by, approved_at, paid_at, payment_reference, metadata,
          paid_by, single_manager_exception, exception_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,
               CASE WHEN $9 > 0 THEN NOW() ELSE NULL END,
               CASE WHEN $9 > 0 THEN $10::uuid ELSE NULL END,
               $11::varchar,$12,$13::uuid,
               CASE WHEN $11::varchar = 'approved' THEN NOW() ELSE NULL END,
               CASE WHEN $11::varchar = 'paid' THEN NOW() ELSE NULL END,
               $15, $14,
               CASE WHEN $11::varchar = 'paid' THEN $10::uuid ELSE NULL END,
               $16::boolean, $17)
       ON CONFLICT (restaurant_id, task_id) WHERE task_id IS NOT NULL
       DO UPDATE SET food_order_id = EXCLUDED.food_order_id,
                     runner_user_id = EXCLUDED.runner_user_id,
                     delivery_fee_cents = CASE WHEN restaurant_runner_settlements.status = 'paid' THEN restaurant_runner_settlements.delivery_fee_cents ELSE EXCLUDED.delivery_fee_cents END,
                     tip_cents = CASE WHEN restaurant_runner_settlements.status = 'paid' THEN restaurant_runner_settlements.tip_cents ELSE EXCLUDED.tip_cents END,
                     cash_collected_cents = CASE WHEN restaurant_runner_settlements.status = 'paid' THEN restaurant_runner_settlements.cash_collected_cents ELSE EXCLUDED.cash_collected_cents END,
                     cash_remitted_cents = CASE WHEN restaurant_runner_settlements.status = 'paid' THEN restaurant_runner_settlements.cash_remitted_cents ELSE EXCLUDED.cash_remitted_cents END,
                     remitted_at = CASE WHEN restaurant_runner_settlements.status = 'paid' THEN restaurant_runner_settlements.remitted_at
                                        WHEN EXCLUDED.cash_remitted_cents IS DISTINCT FROM restaurant_runner_settlements.cash_remitted_cents THEN EXCLUDED.remitted_at
                                        ELSE restaurant_runner_settlements.remitted_at END,
                     remitted_by = CASE WHEN restaurant_runner_settlements.status = 'paid' THEN restaurant_runner_settlements.remitted_by
                                        WHEN EXCLUDED.cash_remitted_cents IS DISTINCT FROM restaurant_runner_settlements.cash_remitted_cents THEN EXCLUDED.remitted_by
                                        ELSE restaurant_runner_settlements.remitted_by END,
                     status = EXCLUDED.status,
                     note = COALESCE(EXCLUDED.note, restaurant_runner_settlements.note),
                     -- Approver is recorded on the transition into approved
                     -- only. Re-approving or recording remittance while
                     -- already approved must not swap the approver (that
                     -- would let the original approver mark it paid), and
                     -- paid never overwrites it.
                     approved_by = CASE WHEN EXCLUDED.status = 'approved'
                                          AND restaurant_runner_settlements.status <> 'approved'
                                        THEN EXCLUDED.approved_by
                                        ELSE restaurant_runner_settlements.approved_by END,
                     approved_at = CASE WHEN EXCLUDED.status = 'approved'
                                          AND restaurant_runner_settlements.status <> 'approved'
                                        THEN NOW() ELSE restaurant_runner_settlements.approved_at END,
                     paid_at = CASE WHEN EXCLUDED.status = 'paid' AND restaurant_runner_settlements.status <> 'paid' THEN NOW() ELSE restaurant_runner_settlements.paid_at END,
                     paid_by = CASE WHEN EXCLUDED.status = 'paid' AND restaurant_runner_settlements.status <> 'paid' THEN EXCLUDED.paid_by ELSE restaurant_runner_settlements.paid_by END,
                     single_manager_exception = CASE WHEN EXCLUDED.status = 'paid' AND restaurant_runner_settlements.status <> 'paid' THEN EXCLUDED.single_manager_exception ELSE restaurant_runner_settlements.single_manager_exception END,
                     exception_reason = CASE WHEN EXCLUDED.status = 'paid' AND restaurant_runner_settlements.status <> 'paid' THEN EXCLUDED.exception_reason ELSE restaurant_runner_settlements.exception_reason END,
                     payment_reference = COALESCE(EXCLUDED.payment_reference, restaurant_runner_settlements.payment_reference),
                     metadata = restaurant_runner_settlements.metadata || EXCLUDED.metadata
       RETURNING id, restaurant_id, location_id, task_id, food_order_id,
                 runner_user_id, delivery_fee_cents, tip_cents,
                 cash_collected_cents, cash_remitted_cents, remitted_at,
                 status, note, approved_by, approved_at, paid_at, paid_by,
                 single_manager_exception,
                 payment_reference, created_at, updated_at`,
        [
          restaurantId,
          task.location_id,
          taskId,
          task.food_order_id,
          task.assigned_to,
          effectiveFeeCents,
          effectiveTipCents,
          effectiveCollected,
          effectiveRemitted,
          req.user.id,
          status,
          normalizeString(req.body.note, 1000),
          status === 'approved' ? req.user.id : null,
          safeJson(req.body.metadata),
          paymentReference || null,
          singleManagerException,
          singleManagerException ? exceptionReason : null,
        ]
      );
      // D-2297 append-only guard: one immutable event per mutation, same tx.
      const eventType = !existingSettlement
        ? 'created'
        : existingSettlement.status !== status
          ? 'status_changed'
          : suppliedRemitted !== null
            ? 'remittance_recorded'
            : suppliedCollected !== null
              ? 'cash_reported'
              : 'updated';
      const { rows: [settlementEvent] } = await client.query(
        `INSERT INTO restaurant_runner_settlement_events
           (restaurant_id, settlement_id, task_id, runner_user_id, actor_user_id, event_type,
            previous_status, new_status, cash_collected_cents, cash_remitted_cents,
            delivery_fee_cents, tip_cents, payment_reference)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING id`,
        [
          restaurantId,
          updated.id,
          taskId,
          updated.runner_user_id,
          req.user.id,
          eventType,
          existingSettlement?.status || null,
          updated.status,
          Number(updated.cash_collected_cents || 0),
          Number(updated.cash_remitted_cents || 0),
          Number(updated.delivery_fee_cents || 0),
          Number(updated.tip_cents || 0),
          updated.payment_reference || null,
        ]
      );
      // D-2356 dual-write: money facts land in the append-only cash
      // ledger in this same transaction; balances derive from it.
      const ledgerEvents = runnerCashLedger.settlementDeltaEvents({
        existing: existingSettlement,
        updated,
        task,
        currencyCode: task.currency_code,
        actorUserId: req.user.id,
        keyPrefix: `settlement-event:${settlementEvent.id}`,
      });
      if (singleManagerException) {
        ledgerEvents.push({
          restaurantId, locationId: updated.location_id,
          settlementId: updated.id, taskId, foodOrderId: updated.food_order_id,
          runnerUserId: updated.runner_user_id, actorUserId: req.user.id,
          eventType: 'single_manager_exception',
          amountCents: Number(updated.delivery_fee_cents || 0) + Number(updated.tip_cents || 0),
          currencyCode: task.currency_code,
          reference: updated.payment_reference, reason: exceptionReason,
          idempotencyKey: `settlement-event:${settlementEvent.id}:single_manager_exception`,
          metadata: { owner_review: 'pending' },
        });
        // Owner notice for later review, same transaction. When the
        // owner is the sole manager the notice lands on their record.
        const ownerId = restaurant.owner_user_id || restaurant.business_owner_id;
        if (ownerId) {
          await client.query(
            `INSERT INTO notifications
               (user_id, type, title, body, data, action_url, delivery_key)
             VALUES ($1, 'runner_single_manager_exception',
                     'Runner settlement paid under single-manager exception',
                     $2, $3::jsonb, $4, $5)
             ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING`,
            [
              ownerId,
              `Settlement ${updated.id} for task ${taskId} was approved and paid by the sole manager. Reason: ${exceptionReason}`,
              JSON.stringify({ restaurant_id: restaurantId, settlement_id: updated.id, task_id: taskId }),
              `/restaurants/${restaurantId}/runner`,
              `runner-single-manager:${updated.id}:${settlementEvent.id}`,
            ]
          );
        }
      }
      await runnerCashLedger.appendLedgerEvents(client, ledgerEvents);
      // D-2681: cover releases when cash is fully remitted or the
      // settlement is voided, never on completion alone.
      await runnerBond.releaseBondForSettlement(client, {
        settlement: updated, actorUserId: req.user.id,
      });
      return updated;
    }, 'restaurant_runner_settlement_upsert');
    res.status(201).json({ settlement });
  } catch (err) {
    next(err);
  }
};

exports.getInventoryHookStatus = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const scope = await getLocationScope(restaurant, req.user.id);
    const params = [restaurantId, ...(scope.mode === 'assigned' ? [scope.location_ids] : [])];
    const itemScope = scope.mode === 'assigned' ? ' AND i.location_id = ANY($2::bigint[])' : '';
    const eventScope = scope.mode === 'assigned' ? ' AND location_id = ANY($2::bigint[])' : '';
    const available = `(fmi.manual_available AND COALESCE(sm.inventory_available, fmi.inventory_available)
      AND (sm.is_available IS DISTINCT FROM FALSE OR COALESCE(sm.available_again_at <= NOW(), FALSE)))`;
    const storeJoin = `LEFT JOIN restaurant_store_menu_overrides sm
      ON sm.restaurant_id = fmi.restaurant_id AND sm.menu_item_id = fmi.id
      AND sm.location_id = i.location_id`;
    const [
      { rows: [summary] },
      { rows: affectedMenuItems },
      { rows: recentEvents },
    ] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS mapped_items,
                COUNT(*) FILTER (WHERE m.auto_manage = TRUE)::int AS auto_managed_items,
                COUNT(DISTINCT fmi.id) FILTER (WHERE NOT ${available})::int AS unavailable_menu_items,
                COUNT(*) FILTER (
                  WHERE ${availableQuantitySql('i', 'lots', 'reserved')} <= 0 OR (i.reorder_point > 0 AND ${availableQuantitySql('i', 'lots', 'reserved')} <= i.reorder_point)
                )::int AS blocked_or_low_inventory_items,
                MAX(GREATEST(i.updated_at, m.created_at)) AS last_mapping_activity_at
           FROM restaurant_inventory_item_mappings m
           JOIN restaurant_inventory_items i
             ON i.id = m.inventory_item_id AND i.restaurant_id = m.restaurant_id
             AND i.is_active = TRUE AND i.deleted_at IS NULL
           JOIN food_menu_items fmi
             ON fmi.id = m.menu_item_id AND fmi.restaurant_id = m.restaurant_id
           LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
           LEFT JOIN ${reservedQuantitySubquery('$1')} reserved ON reserved.inventory_item_id = i.id
           ${storeJoin}
          WHERE m.restaurant_id = $1${itemScope}`,
        params
      ),
      pool.query(
        `SELECT fmi.id AS menu_item_id,
                fmi.name AS menu_item_name,
                ${available} AS is_available,
                i.location_id,
                i.id AS inventory_item_id,
                i.name AS inventory_item_name,
                i.quantity,
                ${usableQuantitySql('i', 'lots')} AS usable_quantity,
                ${availableQuantitySql('i', 'lots', 'reserved')} AS available_quantity,
                i.unit,
                i.reorder_point,
                i.critical_level,
                m.auto_manage
           FROM restaurant_inventory_item_mappings m
           JOIN restaurant_inventory_items i
             ON i.id = m.inventory_item_id AND i.restaurant_id = m.restaurant_id
             AND i.is_active = TRUE AND i.deleted_at IS NULL
           JOIN food_menu_items fmi
             ON fmi.id = m.menu_item_id AND fmi.restaurant_id = m.restaurant_id
           LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
           LEFT JOIN ${reservedQuantitySubquery('$1')} reserved ON reserved.inventory_item_id = i.id
           ${storeJoin}
          WHERE m.restaurant_id = $1${itemScope}
            AND m.auto_manage = TRUE
            AND (${availableQuantitySql('i', 'lots', 'reserved')} <= 0 OR (i.reorder_point > 0 AND ${availableQuantitySql('i', 'lots', 'reserved')} <= i.reorder_point) OR NOT ${available})
          ORDER BY ${availableQuantitySql('i', 'lots', 'reserved')} ASC, fmi.name ASC
          LIMIT 50`,
        params
      ),
      pool.query(
        `SELECT *
           FROM restaurant_inventory_availability_events
          WHERE restaurant_id = $1${eventScope}
          ORDER BY created_at DESC
          LIMIT 50`,
        params
      ),
    ]);
    res.json({
      status: Number(summary?.blocked_or_low_inventory_items || 0) > 0 ? 'attention_required' : 'healthy',
      summary: summary || {
        mapped_items: 0,
        auto_managed_items: 0,
        unavailable_menu_items: 0,
        blocked_or_low_inventory_items: 0,
        last_mapping_activity_at: null,
      },
      affectedMenuItems,
      recentEvents,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.syncMenuAvailability = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const locationId = storeMenu.locationId(req.body.locationId ?? req.body.location_id ?? req.query.locationId);
    if (locationId && locationScope.mode === 'assigned' && !locationScope.location_ids.includes(locationId)) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    const apply = req.body.apply === true || req.query.apply === 'true';
    const result = await withTransaction(pool, async (client) => {
      const { rows: stores } = await client.query(
        `SELECT id FROM restaurant_locations WHERE restaurant_id = $1
           AND ($2::bigint IS NULL OR id = $2)
           ${locationScope.mode === 'assigned' ? 'AND id = ANY($3::bigint[])' : ''}
         ORDER BY id`,
        [restaurantId, locationId, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (locationId && !stores.length) throw new AppError('Store not found', 404, 'location_not_found');
      const changes = [];
      for (const store of stores) {
        const synced = await syncMappedMenuAvailability(client, restaurantId, {
          locationId: store.id, apply, createdBy: req.user.id,
        });
        changes.push(...synced.changes.map((change) => ({ ...change, location_id: store.id })));
      }
      return { changes, applied: apply };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

// Compatibility adapters retain the existing POS/KDS URLs and response shape.
// An omitted store resolves to the primary store; it never changes the brand.
exports.setMenuItemAvailability = async (req, res, next) => {
  try {
    const available = parseOptionalBoolean(req.body.isAvailable ?? req.body.is_available ?? req.body.available, 'isAvailable');
    if (available === null) throw new AppError('Availability is required', 400, 'invalid_store_availability');
    req.params.locationId = storeMenu.locationId(req.body.locationId ?? req.body.location_id);
    const body = { isAvailable: available };
    if (req.body.reason || req.body.note) body.reason = normalizeString(req.body.reason || req.body.note, 1000);
    if (Object.hasOwn(req.body, 'availableAgainAt')) body.availableAgainAt = req.body.availableAgainAt;
    req.body = body;
    return require('./restaurantStoreMenuController').update(req, res, next);
  } catch (error) { next(error); }
};

exports.getPosSyncStatus = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const deviceId = parsePositiveInt(req.query.deviceId || req.query.device_id);
    const params = [restaurantId];
    let deviceFilter = '';
    let locationFilter = '';
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      locationFilter = `AND d.location_id = ANY($${params.length}::bigint[])`;
    }
    if (deviceId) {
      params.push(deviceId);
      deviceFilter = `AND d.id = $${params.length}`;
    }
    const [{ rows: devices }, { rows: [operations] }, { rows: recentOperations }] = await Promise.all([
      pool.query(
        `SELECT d.id, d.restaurant_id, d.app_key, d.device_name, d.mode, d.location_id,
                d.status, d.last_seen_at, d.last_sync_at, d.sync_status, d.sync_error,
                d.config_version, d.app_version, d.platform,
                COUNT(o.id) FILTER (WHERE o.status IN ('received','acked'))::int AS pending_operations,
                COUNT(o.id) FILTER (WHERE o.status = 'failed')::int AS failed_operations,
                MAX(o.acknowledged_at) AS last_operation_ack_at
           FROM restaurant_app_devices d
           LEFT JOIN restaurant_pos_pending_operations o
             ON o.device_id = d.id
            AND o.restaurant_id = d.restaurant_id
          WHERE d.restaurant_id = $1
            AND d.app_key = 'pos'
            ${locationFilter}
            ${deviceFilter}
          GROUP BY d.id
          ORDER BY d.status DESC, d.last_seen_at DESC NULLS LAST, d.device_name ASC`,
        params
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status IN ('received','acked'))::int AS pending_operations,
                COUNT(*) FILTER (WHERE status = 'applied')::int AS applied_operations,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_operations,
                MAX(acknowledged_at) AS last_acknowledged_at
           FROM restaurant_pos_pending_operations
          WHERE restaurant_id = $1${locationScope.mode === 'assigned' ? ' AND location_id = ANY($2::bigint[])' : ''}`,
        locationScope.mode === 'assigned' ? [restaurantId, locationScope.location_ids] : [restaurantId]
      ),
      pool.query(
        `SELECT *
           FROM restaurant_pos_pending_operations
          WHERE restaurant_id = $1${locationScope.mode === 'assigned' ? ' AND location_id = ANY($2::bigint[])' : ''}
          ORDER BY acknowledged_at DESC
          LIMIT 25`,
        locationScope.mode === 'assigned' ? [restaurantId, locationScope.location_ids] : [restaurantId]
      ),
    ]);
    const hasFailed = Number(operations?.failed_operations || 0) > 0
      || devices.some((device) => device.sync_status === 'error');
    const hasDegraded = Number(operations?.pending_operations || 0) > 0
      || devices.some((device) => device.sync_status === 'degraded'
        || (device.status === 'paired' && (!device.last_seen_at || new Date(device.last_seen_at).getTime() < Date.now() - 5 * 60 * 1000)));
    res.json({
      status: hasFailed ? 'error' : hasDegraded ? 'degraded' : 'healthy',
      operations: operations || { pending_operations: 0, applied_operations: 0, failed_operations: 0, last_acknowledged_at: null },
      devices: devices.map(publicDevice),
      recentOperations,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

exports.ackPendingOperations = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const rawOperations = Array.isArray(req.body.operations)
      ? req.body.operations
      : Array.isArray(req.body.pendingOperations || req.body.pending_operations)
        ? (req.body.pendingOperations || req.body.pending_operations)
        : [];
    const operationIds = Array.isArray(req.body.operationIds || req.body.operation_ids)
      ? (req.body.operationIds || req.body.operation_ids)
      : [];
    const operations = rawOperations.length
      ? rawOperations
      : operationIds.map((operationId) => ({ operationId }));
    if (!operations.length) {
      throw new AppError('Validation failed', 400, 'validation_failed', { operations: 'At least one operation is required' });
    }
    if (operations.length > 100) {
      throw new AppError('Validation failed', 400, 'validation_failed', { operations: 'At most 100 operations may be acknowledged at once' });
    }
    const deviceId = parsePositiveInt(req.body.deviceId || req.body.device_id);
    const status = normalizeString(req.body.status, 24) || 'acked';
    if (!['received', 'acked', 'applied', 'failed'].includes(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported sync status' });
    }
    const acked = await withTransaction(pool, async (client) => {
      const rows = [];
      for (const rawOperation of operations) {
        const operation = safeJson(rawOperation, null);
        const clientOperationId = normalizeString(
          operation?.operationId || operation?.operation_id || operation?.id,
          200
        );
        if (!clientOperationId) {
          throw new AppError('Validation failed', 400, 'validation_failed', { operationId: 'Operation id is required' });
        }
        const operationType = normalizeString(operation.type || operation.operationType || operation.operation_type, 80)
          || 'unknown';
        const entityType = normalizeString(operation.entityType || operation.entity_type, 80);
        const entityId = normalizeString(operation.entityId || operation.entity_id, 120);
        const operationStatus = normalizeString(operation.status, 24) || status;
        if (!['received', 'acked', 'applied', 'failed'].includes(operationStatus)) {
          throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported sync status' });
        }
        const operationLocationId = parsePositiveInt(operation.locationId || operation.location_id);
        if (locationScope.mode === 'assigned'
          && (!operationLocationId || !locationScope.location_ids.includes(operationLocationId))) {
          throw new AppError('Each POS operation must name an assigned store', 403, 'location_scope_forbidden');
        }
        const { rows: [ack] } = await client.query(
          `INSERT INTO restaurant_pos_pending_operations
             (restaurant_id, location_id, device_id, client_operation_id, operation_type, entity_type,
              entity_id, status, error_code, error_message, payload, created_by, acknowledged_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,NOW())
           ON CONFLICT (restaurant_id, client_operation_id)
           DO UPDATE SET location_id = COALESCE(EXCLUDED.location_id, restaurant_pos_pending_operations.location_id),
                         device_id = COALESCE(EXCLUDED.device_id, restaurant_pos_pending_operations.device_id),
                         operation_type = EXCLUDED.operation_type,
                         entity_type = COALESCE(EXCLUDED.entity_type, restaurant_pos_pending_operations.entity_type),
                         entity_id = COALESCE(EXCLUDED.entity_id, restaurant_pos_pending_operations.entity_id),
                         status = EXCLUDED.status,
                         error_code = EXCLUDED.error_code,
                         error_message = EXCLUDED.error_message,
                         payload = restaurant_pos_pending_operations.payload || EXCLUDED.payload,
                         acknowledged_at = NOW(),
                         updated_at = NOW()
           RETURNING *`,
          [
            restaurantId,
            operationLocationId,
            deviceId,
            clientOperationId,
            operationType,
            entityType,
            entityId,
            operationStatus,
            normalizeString(operation.errorCode || operation.error_code, 80),
            normalizeString(operation.errorMessage || operation.error_message, 1000),
            JSON.stringify(safeJson(operation.payload, operation)),
            req.user.id,
          ]
        );
        rows.push(ack);
      }
      return rows;
    });
    res.status(200).json({
      acknowledged: acked,
      acked,
      count: acked.length,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

// Shared permission boundary for managed browser screens; no duplicated role rules.
exports.requireScreenStaff = async (userId, restaurantId, manage = false) => {
 const restaurant = await requireRestaurantAccess(userId, restaurantId);
 if (manage) await assertManage(restaurant, userId);
 else await assertRestaurantPermission(restaurant,userId,['kitchen.view','kitchen.update','orders.view','orders.manage','pos.use','display.manage']);
 return restaurant;
};
exports.publicScreenDevice = publicDevice;
// N-07 test seam.
exports._restaurantPermissionArea = restaurantPermissionArea;
exports._RESTAURANT_PERMISSION_DENIALS = RESTAURANT_PERMISSION_DENIALS;
exports._resolvePosTable = resolvePosTable;
exports._assertMutablePosOrders = assertMutablePosOrders;
