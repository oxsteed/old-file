'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const CUSTOMER_CONTACT = [{ alias: 'u', prefix: 'customer', fields: { email: 'customer_email' }, deleted: 'null' }];
const TRANSFER_CONTACTS = [
  { alias: 'su', prefix: 'sender', fields: { email: 'sender_email' }, deleted: 'null' },
  { alias: 'ru', prefix: 'recipient', fields: { email: 'recipient_email' }, deleted: 'null' },
];
const FRAUD_CONTACTS = [...CUSTOMER_CONTACT, { alias: 'ru', prefix: 'reviewer', fields: { email: 'reviewed_by_email' }, deleted: 'null' }];
function hydrateWalletCustomer(raw) {
  const row = contactRead.hydrateJoined(raw, CUSTOMER_CONTACT);
  if (contactRead.encrypted && row && row.customer_name == null) row.customer_name = row.customer_email;
  return row;
}

const crypto = require('crypto');
const pool = require('../db');
const stripe = process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const { logFoodWalletOperatorAudit } = require('../services/foodWalletAuditService');
const { evaluateFundingCompliance } = require('../services/fiatComplianceService');
const foodCreditFraudService = require('../services/foodCreditFraudService');
// Phase 4: opt-in pre-purchase credit reserve. Restaurants WITH a reserve
// row are capped at issuance; restaurants without one continue under the
// trial-tier cap (Phase 5 owns that).
const { debitCreditReserveForIssuance } = require('../services/restaurantCreditReserveService');
// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// Replaces the former local requireRestaurantAccess copy: same ownership
// CASE, same 404, plus the union of columns the variants selected.
const { resolveRestaurantAccess: requireRestaurantAccess } = require('../services/scopeModel');
const revocationService = require('../services/restaurantCreditRevocationService');
const { requestMoneyMovementApproval, getLatestDecidedApprovalId } = require('../services/dualApprovalService');
const { sendMoneyMovementGateResult } = require('../utils/dualApprovalHttp');
const { logAdminAction } = require('../services/auditService');
const foodWalletProofService = require('../services/foodWalletProofService');
// Phase 5: trial-tier credit cap + FIFO derisking. Applies ONLY to
// restaurants WITHOUT a Phase 4 reserve row (no double-enforcement: the
// reserve system governs enrolled restaurants).
const {
  getCreditExposure,
  assertTrialCapAllows,
  getFifoQueue,
  deriskOldest,
} = require('../services/restaurantCreditDeriskService');
const {
  creditFoodWallet,
  debitFoodWallet,
  loadWalletAccountsForUser,
  verifyWalletIntegrityForCustomer,
} = require('../services/foodWalletService');
const {
  createWalletHold,
  captureWalletHold,
  releaseWalletHold,
  transferWalletCredit,
  formatHold,
  formatTransfer,
  formatLedgerRow,
} = require('../services/foodWalletOperationsService');

const WALLET_LOAD_APPROVAL_THRESHOLD_CENTS = Math.max(
  1,
  Number.parseInt(process.env.FOOD_WALLET_LOAD_APPROVAL_THRESHOLD_CENTS || '50000', 10)
);

function normalizeString(value, max = 255) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function normalizeCurrency(value) {
  const raw = normalizeString(value, 3);
  return raw ? raw.toUpperCase() : 'USD';
}

function looksLikeUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function parsePositiveInt(value, fallback = null) {
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseLimit(value, fallback = 100, max = 500) {
  const n = parsePositiveInt(value, fallback);
  return Math.min(n, max);
}

function parsePositiveMoneyCents(body) {
  if (body?.amountCents !== undefined || body?.amount_cents !== undefined) {
    const raw = body.amountCents ?? body.amount_cents;
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        amountCents: 'Amount must be a positive number of cents',
      });
    }
    return n;
  }
  if (body?.amount !== undefined) {
    const dollars = Number(body.amount);
    if (!Number.isFinite(dollars) || dollars <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        amount: 'Amount must be a positive number',
      });
    }
    return Math.round(dollars * 100);
  }
  throw new AppError('Validation failed', 400, 'validation_failed', {
    amountCents: 'Amount is required',
  });
}

function parseDateBoundary(value, fallback) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      dateRange: 'from and to must be valid ISO date strings',
    });
  }
  return date;
}

function signedLedgerAmount(entryType, amountCents) {
  const amount = Number(amountCents || 0);
  return entryType === 'debit' ? -Math.abs(amount) : Math.abs(amount);
}

function hashPaymentSessionToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function createPaymentSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function paymentSessionPayload(token) {
  return `oxsteed://restaurant-credit/pay?token=${encodeURIComponent(token)}`;
}

function parseOptionalMoneyCents(body) {
  if (!body || (body.amountCents === undefined && body.amount_cents === undefined && body.amount === undefined)) {
    return null;
  }
  return parsePositiveMoneyCents(body);
}

function buildStatementId({ restaurantId, customerId, from, to, generatedAt }) {
  return crypto
    .createHash('sha256')
    .update([
      'food-wallet-statement-v1',
      restaurantId,
      customerId || 'all-customers',
      from.toISOString(),
      to.toISOString(),
      generatedAt,
    ].join('|'))
    .digest('hex')
    .slice(0, 32);
}

function formatWalletLoadRequest(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    businessId: row.business_id ? String(row.business_id) : null,
    customerId: row.customer_id,
    requestedByUserId: row.requested_by_user_id || null,
    approvedByUserId: row.approved_by_user_id || null,
    cancelledByUserId: row.cancelled_by_user_id || null,
    amountCents: Number(row.amount_cents || 0),
    amount: Number(row.amount_cents || 0) / 100,
    currencyCode: row.currency_code,
    status: row.status,
    note: row.note || null,
    referenceId: row.reference_id || null,
    idempotencyKey: row.idempotency_key || null,
    correlationId: row.correlation_id || null,
    metadata: row.metadata || {},
    proofUploadId: row.proof_upload_id || null,
    hasProof: Boolean(row.proof_upload_id),
    approvedAt: row.approved_at || null,
    cancelledAt: row.cancelled_at || null,
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assertWalletLoadRequestReplayMatches(existing, { customerId, amountCents, currencyCode }) {
  const mismatches = {};
  if (String(existing.customer_id) !== String(customerId)) {
    mismatches.customerId = { existing: existing.customer_id, requested: customerId };
  }
  if (Number(existing.amount_cents || 0) !== Number(amountCents || 0)) {
    mismatches.amountCents = { existing: Number(existing.amount_cents || 0), requested: Number(amountCents || 0) };
  }
  if (normalizeCurrency(existing.currency_code) !== normalizeCurrency(currencyCode)) {
    mismatches.currencyCode = {
      existing: normalizeCurrency(existing.currency_code),
      requested: normalizeCurrency(currencyCode),
    };
  }
  if (Object.keys(mismatches).length) {
    throw new AppError(
      'Wallet load request idempotency conflict',
      409,
      'wallet_load_request_idempotency_conflict',
      { mismatches }
    );
  }
}

function parseWalletLoadRequestStatuses(value) {
  const allowed = new Set(['pending', 'approved', 'cancelled', 'expired']);
  const raw = value ? String(value).split(',').map((part) => part.trim()).filter(Boolean) : ['pending'];
  const statuses = raw.filter((status) => allowed.has(status));
  if (statuses.length !== raw.length) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      status: 'Status must be one of pending, approved, cancelled, expired',
    });
  }
  return statuses;
}

const WALLET_OPERATOR_ROLES = new Set(['owner', 'manager']);

function assertWalletOperator(restaurant) {
  if (!WALLET_OPERATOR_ROLES.has(restaurant.effective_role)) {
    throw new AppError('Owner or manager access required', 403, 'forbidden');
  }
}

function extractCustomerLookup(source = {}) {
  return {
    customerId: normalizeString(source.customerId || source.customer_id, 80),
    customerEmail: normalizeString(source.customerEmail || source.customer_email, 255)?.toLowerCase(),
  };
}

async function resolveCustomer(source) {
  const { customerId, customerEmail } = extractCustomerLookup(source);
  if (!customerId && !customerEmail) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      customerId: 'customerId or customerEmail is required',
    });
  }
  if (customerId && !looksLikeUuid(customerId)) {
    throw new AppError('Invalid customer id', 400, 'invalid_customer_id');
  }

  const emailMatch = customerEmail ? contactRead.emailLookup(customerEmail, { alias: 'u', legacyLower: true, param: customerId ? 2 : 1 }) : null;
  const lookup = customerId && emailMatch
    ? `u.id = $1::uuid AND ${emailMatch.where}`
    : customerId
      ? `u.id = $1::uuid${contactRead.encrypted ? ' AND u.deleted_at IS NULL' : ''}`
      : emailMatch.where;
  // The original predicate referenced u but omitted the FROM alias. Bind
  // both ID and email when both were supplied; strict uses only the index.
  const { rows } = await pool.query(
    `SELECT id, first_name, last_name, ${contactRead.project(['email'])}
       FROM users u
      WHERE ${lookup}
      LIMIT 1`,
    customerId && emailMatch ? [customerId, ...emailMatch.params]
      : customerId ? [customerId] : emailMatch.params
  );
  if (!rows[0]) {
    throw new AppError('Customer not found', 404, 'customer_not_found');
  }
  return contactRead.hydrate(rows[0], ['email'], customerEmail ? { matchedEmail: customerEmail } : {});
}

async function loadWalletAccountForOperator(client, restaurantId, customerId) {
  const { rows } = await client.query(
    `SELECT a.*,
            fr.display_name AS restaurant_name,
            fr.logo_url AS restaurant_logo_url
       FROM food_customer_wallet_accounts a
       JOIN food_restaurants fr ON fr.id = a.restaurant_id
      WHERE a.restaurant_id = $1
        AND a.customer_id = $2
      FOR UPDATE`,
    [restaurantId, customerId]
  );
  if (!rows[0]) {
    throw new AppError('Wallet account not found', 404, 'wallet_not_found');
  }
  return rows[0];
}

async function lockWalletAfterIntegrityFailure({
  audit,
  restaurantId,
  businessId = null,
  customerId,
  operatorUserId = null,
  correlationId,
  requestIp,
  initiatedBy,
}) {
  if (audit.valid || audit.wallet.status !== 'active') {
    return false;
  }

  return withTransaction(pool, async (client) => {
    const { rows: [updated] } = await client.query(
      `UPDATE food_customer_wallet_accounts
          SET status = 'suspended',
              updated_at = NOW()
        WHERE id = $1
          AND status = 'active'
        RETURNING *`,
      [audit.wallet.accountId]
    );
    if (!updated) return false;

    await logFoodWalletOperatorAudit(client, {
      restaurantId,
      businessId,
      walletAccountId: audit.wallet.accountId,
      customerId,
      operatorUserId,
      actionType: 'wallet_integrity_failed_lock',
      amountCents: null,
      currencyCode: audit.wallet.currencyCode,
      correlationId,
      requestIp,
      metadata: {
        initiatedBy,
        valid: false,
        issueCount: audit.issues.length,
        issueCodes: audit.issues.map((issue) => issue.code),
        checkedAt: audit.checkedAt,
      },
    });
    audit.wallet.status = 'suspended';
    return true;
  }, 'food_wallet_integrity_failure_lock');
}

exports.listCustomerWallets = async (req, res, next) => {
  try {
    const wallets = await loadWalletAccountsForUser(req.user.id, {
      transactionLimit: 8,
      includeInactive: true,
    });
    res.json({ wallets });
  } catch (err) {
    next(err);
  }
};

exports.verifyCustomerWalletIntegrity = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const customer = await resolveCustomer(req.query);
    const audit = await verifyWalletIntegrityForCustomer(restaurantId, customer.id);
    const correlationId = normalizeString(
      req.query.correlationId || req.query.correlation_id || `wallet-integrity:${restaurantId}:${customer.id}:${Date.now()}`,
      120
    );
    const locked = await lockWalletAfterIntegrityFailure({
      audit,
      restaurantId,
      businessId: restaurant.business_id,
      customerId: customer.id,
      operatorUserId: req.user.id,
      correlationId,
      requestIp: req.ip || null,
      initiatedBy: 'operator_integrity_check',
    });
    await withTransaction(pool, async (client) => {
      await logFoodWalletOperatorAudit(client, {
        restaurantId,
        businessId: restaurant.business_id,
        walletAccountId: audit.wallet.accountId,
        customerId: customer.id,
        operatorUserId: req.user.id,
        actionType: 'integrity_check',
        amountCents: null,
        currencyCode: audit.wallet.currencyCode,
        correlationId,
        requestIp: req.ip || null,
        metadata: {
          valid: audit.valid,
          issueCount: audit.issues.length,
          issueCodes: audit.issues.map((issue) => issue.code),
          checkedAt: audit.checkedAt,
          requestedCustomerEmail: customer.email,
          locked,
        },
      });
    }, 'food_wallet_integrity_audit');
    res.json({
      customer: {
        id: customer.id,
        firstName: customer.first_name,
        lastName: customer.last_name,
        email: customer.email,
      },
      audit,
      locked,
    });
  } catch (err) {
    next(err);
  }
};

exports.verifyMyWalletIntegrity = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }

    const audit = await verifyWalletIntegrityForCustomer(restaurantId, req.user.id);
    const correlationId = `customer-wallet-integrity:${restaurantId}:${req.user.id}:${Date.now()}`;
    const locked = await lockWalletAfterIntegrityFailure({
      audit,
      restaurantId,
      customerId: req.user.id,
      correlationId,
      requestIp: req.ip || null,
      initiatedBy: 'customer_integrity_check',
    });
    res.json({
      audit: {
        valid: audit.valid,
        checkedAt: audit.checkedAt,
        entryCount: audit.entryCount,
        issueCount: audit.issues.length,
        issueCodes: audit.issues.map((issue) => issue.code),
        currentHashAlgorithm: audit.currentHashAlgorithm,
        locked,
        wallet: {
          id: audit.wallet.id,
          accountId: audit.wallet.accountId,
          restaurantId: audit.wallet.restaurantId,
          restaurantName: audit.wallet.restaurantName,
          currencyCode: audit.wallet.currencyCode,
          balanceCents: audit.wallet.balanceCents,
          status: audit.wallet.status,
          ledgerVersion: audit.wallet.ledgerVersion,
          lastEntryHash: audit.wallet.lastEntryHash,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.getCustomerWallet = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const wallets = await loadWalletAccountsForUser(req.user.id, {
      restaurantId,
      transactionLimit: 25,
      includeInactive: true,
    });
    res.json({ wallet: wallets[0] || null });
  } catch (err) {
    next(err);
  }
};

exports.createCustomerWalletPaymentSession = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const wallets = await loadWalletAccountsForUser(req.user.id, {
      restaurantId,
      transactionLimit: 0,
      includeInactive: true,
    });
    const wallet = wallets[0];
    if (!wallet) {
      throw new AppError('Restaurant credit wallet not found', 404, 'wallet_not_found');
    }
    if (wallet.status !== 'active') {
      throw new AppError('Restaurant credit wallet is not active', 409, 'wallet_inactive', { status: wallet.status });
    }

    const amountCents = parseOptionalMoneyCents(req.body);
    if (amountCents && amountCents > Number(wallet.availableBalanceCents || 0)) {
      throw new AppError('Insufficient available restaurant wallet balance', 409, 'wallet_insufficient_available_funds', {
        balanceCents: String(wallet.balanceCents || 0),
        reservedCents: String(wallet.reservedCents || 0),
        availableBalanceCents: String(wallet.availableBalanceCents || 0),
        requestedCents: String(amountCents),
      });
    }
    const requestedTtl = Number.parseInt(String(req.body?.ttlSeconds || req.body?.ttl_seconds || 180), 10);
    const ttlSeconds = Math.min(Math.max(Number.isFinite(requestedTtl) ? requestedTtl : 180, 30), 600);
    const foodOrderId = parsePositiveInt(req.body?.orderId || req.body?.order_id);
    const sessionId = crypto.randomUUID();
    const token = createPaymentSessionToken();
    const tokenHash = hashPaymentSessionToken(token);
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const walletAccountId = wallet.accountId || wallet.id || null;

    const { rows: [session] } = await withTransaction(pool, async (client) => {
      const { rows: replacedSessions } = await client.query(
        `SELECT id, wallet_hold_id
           FROM food_wallet_payment_sessions
          WHERE restaurant_id = $1
            AND customer_id = $2
            AND status = 'active'
          FOR UPDATE`,
        [restaurantId, req.user.id]
      );
      for (const replacedSession of replacedSessions) {
        if (replacedSession.wallet_hold_id) {
          await releaseWalletHold(client, {
            holdId: replacedSession.wallet_hold_id,
            restaurantId,
            customerId: req.user.id,
          });
        }
      }
      await client.query(
        `UPDATE food_wallet_payment_sessions
            SET status = CASE
                  WHEN expires_at <= NOW() THEN 'expired'
                  ELSE 'cancelled'
                END,
                metadata = COALESCE(metadata, '{}'::jsonb)
                  || jsonb_build_object(
                       'replacedByNewSession', true,
                       'replacedAt', NOW()
                     ),
                updated_at = NOW()
          WHERE restaurant_id = $1
            AND customer_id = $2
            AND status = 'active'`,
        [restaurantId, req.user.id]
      );

      const holdResult = amountCents
        ? await createWalletHold(client, {
            restaurantId,
            customerId: req.user.id,
            currencyCode: normalizeCurrency(wallet.currencyCode),
            amountCents,
            expiresAt,
            purpose: 'wallet_payment_session',
            referenceType: 'wallet_payment_session',
            referenceId: sessionId,
            idempotencyKey: `wallet-payment-session:${sessionId}`,
            correlationId: sessionId,
            createdByUserId: req.user.id,
            metadata: {
              source: 'customer_wallet_qr',
              foodOrderId: foodOrderId ? String(foodOrderId) : null,
            },
          })
        : null;

      return client.query(
        `INSERT INTO food_wallet_payment_sessions
           (id, token_hash, restaurant_id, customer_id, wallet_account_id, wallet_hold_id,
            food_order_id, amount_cents, currency_code, expires_at, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
         RETURNING id, restaurant_id, customer_id, wallet_account_id, food_order_id,
                   wallet_hold_id, amount_cents, currency_code, status, expires_at, created_at`,
        [
          sessionId,
          tokenHash,
          restaurantId,
          req.user.id,
          walletAccountId,
          holdResult?.hold?.id || null,
          foodOrderId,
          amountCents,
          normalizeCurrency(wallet.currencyCode),
          expiresAt,
          JSON.stringify({
            source: 'customer_wallet_qr',
            app: req.body?.app || 'oxsteed',
            requestedAmountCents: amountCents,
          }),
        ]
      );
    });

    const refreshedWallets = await loadWalletAccountsForUser(req.user.id, {
      restaurantId,
      transactionLimit: 0,
      includeInactive: true,
    });
    res.status(201).json({
      session: {
        id: session.id,
        restaurantId: String(session.restaurant_id),
        customerId: session.customer_id,
        walletAccountId: session.wallet_account_id ? String(session.wallet_account_id) : null,
        walletHoldId: session.wallet_hold_id ? String(session.wallet_hold_id) : null,
        orderId: session.food_order_id ? String(session.food_order_id) : null,
        amountCents: session.amount_cents === null ? null : Number(session.amount_cents),
        currencyCode: session.currency_code,
        status: session.status,
        expiresAt: session.expires_at,
        createdAt: session.created_at,
      },
      token,
      qrPayload: paymentSessionPayload(token),
      wallet: refreshedWallets[0] || wallet,
    });
  } catch (err) {
    next(err);
  }
};

exports.cancelCustomerWalletPaymentSession = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const sessionId = normalizeString(req.params.sessionId, 80);
    if (!restaurantId || !sessionId) {
      throw new AppError('Payment session not found', 404, 'payment_session_not_found');
    }
    const session = await withTransaction(pool, async (client) => {
      const { rows: [current] } = await client.query(
        `SELECT *
           FROM food_wallet_payment_sessions
          WHERE id = $1
            AND restaurant_id = $2
            AND customer_id = $3
          FOR UPDATE`,
        [sessionId, restaurantId, req.user.id]
      );
      if (!current) return null;
      if (current.status === 'active' && current.wallet_hold_id) {
        await releaseWalletHold(client, {
          holdId: current.wallet_hold_id,
          restaurantId,
          customerId: req.user.id,
        });
      }
      const { rows: [updated] } = await client.query(
        `UPDATE food_wallet_payment_sessions
            SET status = CASE WHEN status = 'active' THEN 'cancelled' ELSE status END,
                updated_at = NOW()
          WHERE id = $1
          RETURNING id, restaurant_id, customer_id, status, expires_at`,
        [sessionId]
      );
      return updated;
    }, 'food_wallet_cancel_payment_session');
    if (!session) {
      throw new AppError('Payment session not found', 404, 'payment_session_not_found');
    }
    res.json({
      session: {
        id: session.id,
        restaurantId: String(session.restaurant_id),
        customerId: session.customer_id,
        status: session.status,
        expiresAt: session.expires_at,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.createMyWalletHold = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const wallets = await loadWalletAccountsForUser(req.user.id, {
      restaurantId,
      transactionLimit: 0,
      includeInactive: true,
    });
    const wallet = wallets[0];
    if (!wallet) throw new AppError('Restaurant credit wallet not found', 404, 'wallet_not_found');
    const amountCents = parsePositiveMoneyCents(req.body);
    const requestedTtl = Number.parseInt(String(req.body?.ttlSeconds || req.body?.ttl_seconds || 900), 10);
    const ttlSeconds = Math.min(Math.max(Number.isFinite(requestedTtl) ? requestedTtl : 900, 30), 1800);
    const idempotencyKey = normalizeString(req.body?.idempotencyKey || req.body?.idempotency_key, 120);
    if (!idempotencyKey) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        idempotencyKey: 'A client idempotency key is required',
      });
    }
    const result = await withTransaction(pool, (client) => createWalletHold(client, {
      restaurantId,
      customerId: req.user.id,
      currencyCode: wallet.currencyCode,
      amountCents,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      purpose: req.body?.purpose || 'customer_payment',
      referenceType: req.body?.referenceType || req.body?.reference_type,
      referenceId: req.body?.referenceId || req.body?.reference_id,
      idempotencyKey,
      correlationId: req.body?.correlationId || req.body?.correlation_id || idempotencyKey,
      createdByUserId: req.user.id,
      metadata: { source: 'customer_wallet_hold', ...(req.body?.metadata || {}) },
    }), 'food_wallet_create_customer_hold');
    res.status(result.replayed ? 200 : 201).json({
      hold: formatHold(result.hold),
      replayed: result.replayed,
    });
  } catch (err) {
    next(err);
  }
};

exports.listMyWalletHolds = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows } = await pool.query(
      `SELECT * FROM food_customer_wallet_holds
        WHERE restaurant_id = $1 AND customer_id = $2
        ORDER BY created_at DESC LIMIT 100`,
      [restaurantId, req.user.id]
    );
    res.json({ holds: rows.map(formatHold) });
  } catch (err) {
    next(err);
  }
};

exports.releaseMyWalletHold = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const holdId = normalizeString(req.params.holdId, 80);
    if (!restaurantId || !holdId) throw new AppError('Wallet hold not found', 404, 'wallet_hold_not_found');
    const result = await withTransaction(pool, (client) => releaseWalletHold(client, {
      holdId,
      restaurantId,
      customerId: req.user.id,
    }), 'food_wallet_release_customer_hold');
    res.json({ hold: formatHold(result.hold), changed: result.changed });
  } catch (err) {
    next(err);
  }
};

exports.captureCustomerWalletHold = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const holdId = normalizeString(req.params.holdId, 80);
    if (!restaurantId || !holdId) throw new AppError('Wallet hold not found', 404, 'wallet_hold_not_found');
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const result = await withTransaction(pool, (client) => captureWalletHold(client, {
      holdId,
      restaurantId,
      createdByUserId: req.user.id,
      actorType: 'restaurant_staff',
      description: normalizeString(req.body?.description, 255),
      metadata: { source: 'merchant_hold_capture', ...(req.body?.metadata || {}) },
    }), 'food_wallet_capture_customer_hold');
    res.json({
      hold: formatHold(result.hold),
      ledgerEntry: result.entry ? formatLedgerRow(result.entry) : null,
      replayed: result.replayed,
    });
  } catch (err) {
    next(err);
  }
};

exports.releaseCustomerWalletHold = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const holdId = normalizeString(req.params.holdId, 80);
    if (!restaurantId || !holdId) throw new AppError('Wallet hold not found', 404, 'wallet_hold_not_found');
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const result = await withTransaction(pool, (client) => releaseWalletHold(client, {
      holdId,
      restaurantId,
    }), 'food_wallet_release_merchant_hold');
    res.json({ hold: formatHold(result.hold), changed: result.changed });
  } catch (err) {
    next(err);
  }
};

// Pentest fix (recipient oracle): the transfer response used to echo the
// recipient's full name and email, so any authenticated user could probe
// arbitrary customer IDs/emails and learn who they belong to. The response
// now carries only a masked confirmation: first name, last initial, and a
// masked email. The sender already chose the recipient, so confirmation
// UX is preserved without disclosing full PII for probed identities.
function maskTransferEmail(email) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at <= 0) return '***';
  return `${value[0]}***${value.slice(at)}`;
}

function maskTransferLastName(lastName) {
  const value = String(lastName || '').trim();
  if (!value) return '';
  return `${value[0]}.`;
}

exports.createMyWalletTransfer = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const senderWallets = await loadWalletAccountsForUser(req.user.id, {
      restaurantId,
      transactionLimit: 0,
      includeInactive: true,
    });
    const senderWallet = senderWallets[0];
    if (!senderWallet) throw new AppError('Restaurant credit wallet not found', 404, 'wallet_not_found');
    const recipient = await resolveCustomer({
      customerId: req.body?.recipientCustomerId || req.body?.recipient_customer_id,
      customerEmail: req.body?.recipientEmail || req.body?.recipient_email,
    });
    const idempotencyKey = normalizeString(req.body?.idempotencyKey || req.body?.idempotency_key, 120);
    const result = await withTransaction(pool, (client) => transferWalletCredit(client, {
      restaurantId,
      senderCustomerId: req.user.id,
      recipientCustomerId: recipient.id,
      currencyCode: senderWallet.currencyCode,
      amountCents: parsePositiveMoneyCents(req.body),
      memo: req.body?.memo || req.body?.note,
      idempotencyKey,
      correlationId: req.body?.correlationId || req.body?.correlation_id || idempotencyKey,
      metadata: { source: 'customer_wallet_transfer' },
    }), 'food_wallet_customer_transfer');
    const wallets = await loadWalletAccountsForUser(req.user.id, {
      restaurantId,
      transactionLimit: 25,
      includeInactive: true,
    });
    res.status(result.replayed ? 200 : 201).json({
      transfer: formatTransfer(result.transfer),
      recipient: {
        id: recipient.id,
        firstName: recipient.first_name,
        lastName: maskTransferLastName(recipient.last_name),
        email: maskTransferEmail(recipient.email),
      },
      wallet: wallets[0] || null,
      replayed: result.replayed,
    });
  } catch (err) {
    next(err);
  }
};

exports.listMyWalletTransfers = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows } = await pool.query(
      `SELECT t.*,
              ${contactRead.projectJoined(TRANSFER_CONTACTS)}
         FROM food_customer_wallet_transfers t
         LEFT JOIN users su ON su.id = t.sender_customer_id
         LEFT JOIN users ru ON ru.id = t.recipient_customer_id
        WHERE t.restaurant_id = $1
          AND (t.sender_customer_id = $2 OR t.recipient_customer_id = $2)
        ORDER BY t.created_at DESC LIMIT 100`,
      [restaurantId, req.user.id]
    );
    res.json({
      transfers: rows.map(raw => contactRead.hydrateJoined(raw, TRANSFER_CONTACTS)).map((row) => ({
        ...formatTransfer(row),
        direction: row.sender_customer_id === req.user.id ? 'sent' : 'received',
        counterpartyEmail: row.sender_customer_id === req.user.id ? row.recipient_email : row.sender_email,
      })),
    });
  } catch (err) {
    next(err);
  }
};

exports.createMyWalletLoadRequest = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows: restaurantRows } = await pool.query(
      `SELECT id, business_id, display_name, currency_code, status
         FROM food_restaurants WHERE id = $1 LIMIT 1`,
      [restaurantId]
    );
    const restaurant = restaurantRows[0];
    if (!restaurant || restaurant.status !== 'active') {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    // Phase 6 revocation path: a revoked or suspended restaurant (or one that
    // was never approved) cannot take new credit requests. Fail closed.
    await revocationService.assertNewRestaurantCreditAllowed(pool, restaurantId);
    // #76 (D-1566): the money-in direction can be paused on its own.
    await require('../services/creditDirectionFreezeService').assertDirectionOpen(pool, 'money_in');
    // D-1571: the restaurant's load policy — a card-only restaurant takes
    // no counter (manual) requests.
    const loadPolicy = await require('../services/restaurantTopupService').getLoadPolicy(pool, restaurantId);
    if (!require('../services/restaurantTopupService').policyAllowsManual(loadPolicy)) {
      throw new AppError('This restaurant takes Credit loads by card in the app.', 409, 'restaurant_manual_load_not_offered', { loadPolicy });
    }
    const amountCents = parsePositiveMoneyCents(req.body);
    const idempotencyKey = normalizeString(req.body?.idempotencyKey || req.body?.idempotency_key, 120);
    if (!idempotencyKey) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        idempotencyKey: 'A client idempotency key is required',
      });
    }
    const paymentReference = normalizeString(req.body?.paymentReference || req.body?.payment_reference, 160);
    // D-1572: proof is a private upload referenced by id. A legacy
    // free-text link from an older app build is still accepted for now but
    // recorded as unverified.
    const proofUploadId = normalizeString(req.body?.proofUploadId || req.body?.proof_upload_id, 64);
    const proofAttachmentUrl = proofUploadId
      ? null
      : normalizeString(req.body?.proofAttachmentUrl || req.body?.proof_attachment_url, 2000);
    if (proofUploadId) {
      await foodWalletProofService.assertClaimableProof(pool, {
        proofId: proofUploadId, customerId: req.user.id, restaurantId,
      });
    }
    const note = normalizeString(req.body?.note, 255);
    if (!paymentReference && !proofAttachmentUrl && !proofUploadId && !note) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        paymentProof: 'Add a payment reference, proof attachment, or note for the restaurant',
      });
    }
    // Phase 3 fraud controls: customer/restaurant velocity limits and the
    // identity-verification gate for large requests. Blocks throw AppError
    // (429/403) and fail closed; unexpected infra errors inside the service
    // fail open so a logging outage cannot wedge legitimate requests.
    await foodCreditFraudService.screenLoadRequest(pool, {
      customerId: req.user.id,
      restaurantId,
      amountCents,
    });
    const createOrReplay = async (client) => {
      // A proof can back exactly one request, even when two clients race.
      // Validate its current owner/restaurant under lock before lookup/insert.
      const proof=proofUploadId ? await foodWalletProofService.assertClaimableProof(client,{
        proofId:proofUploadId,customerId:req.user.id,restaurantId,lock:true,
      }):null;
      const assertProofReplay = existing => {
        if(String(existing.proof_upload_id||'').toLowerCase()!==String(proofUploadId||'').toLowerCase()) {
          throw new AppError('Wallet load request idempotency conflict',409,'wallet_load_request_idempotency_conflict');
        }
        if(proof && String(proof.request_id||'')!==String(existing.id)) {
          throw new AppError('This receipt is already attached to another request',409,'proof_upload_in_use');
        }
      };
      let requestRow = null;
      let replayed = false;
      const existingResult = await client.query(
        `SELECT *
           FROM food_customer_wallet_load_requests
          WHERE restaurant_id = $1 AND idempotency_key = $2
          LIMIT 1`,
        [restaurantId, idempotencyKey]
      );
      if (existingResult.rows[0]) {
        assertWalletLoadRequestReplayMatches(existingResult.rows[0], {
          customerId: req.user.id,
          amountCents,
          currencyCode: normalizeCurrency(restaurant.currency_code),
        });
        assertProofReplay(existingResult.rows[0]);
        requestRow = existingResult.rows[0];
        replayed = true;
      } else {
        // Phase 5 trial-tier cap: block NEW credit requests when a
        // reserve-less restaurant is at capacity (409
        // restaurant_credit_at_capacity). Reserve restaurants skip this
        // entirely (Phase 4 governs them); idempotency replays above never
        // block, so a retried request is not wedged by a later cap hit.
        if(proof?.request_id!=null)throw new AppError('This receipt is already attached to another request',409,'proof_upload_in_use');
        await assertTrialCapAllows(restaurantId);
        const { rows } = await client.query(
          `INSERT INTO food_customer_wallet_load_requests
           (restaurant_id, business_id, customer_id, requested_by_user_id,
            amount_cents, currency_code, status, note, reference_id, idempotency_key,
            correlation_id, request_ip, metadata, expires_at, proof_upload_id)
         VALUES ($1,$2,$3,$3,$4,$5,'pending',$6,$7,$8,$8,$9,$10::jsonb,NOW() + INTERVAL '7 days',$11)
         ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
         DO NOTHING
         RETURNING *`,
          [
            restaurantId,
            restaurant.business_id,
            req.user.id,
            amountCents,
            normalizeCurrency(restaurant.currency_code),
            note,
            paymentReference || idempotencyKey,
            idempotencyKey,
            req.ip || null,
            JSON.stringify({
              source: 'customer_credit_request',
              restaurantName: restaurant.display_name,
              paymentReference,
              proofAttachmentUrl,
              ...(proofAttachmentUrl ? { proofUnverifiedLink: true } : {}),
              hasProofUpload: Boolean(proofUploadId),
              fundingMethod: normalizeString(req.body?.fundingMethod || req.body?.funding_method, 80),
            }),
            proofUploadId || null,
          ]
        );
        requestRow = rows[0] || null;
        if (!requestRow) {
          const concurrentResult = await client.query(
            `SELECT *
               FROM food_customer_wallet_load_requests
              WHERE restaurant_id = $1 AND idempotency_key = $2
              LIMIT 1`,
            [restaurantId, idempotencyKey]
          );
          if (!concurrentResult.rows[0]) {
            throw new AppError('Wallet load request could not be created', 409, 'wallet_load_request_conflict');
          }
          assertWalletLoadRequestReplayMatches(concurrentResult.rows[0], {
            customerId: req.user.id,
            amountCents,
            currencyCode: normalizeCurrency(restaurant.currency_code),
          });
          assertProofReplay(concurrentResult.rows[0]);
          requestRow = concurrentResult.rows[0];
          replayed = true;
        }
      }
      if (!replayed && requestRow && proofUploadId) {
        await foodWalletProofService.bindProofToRequest(client, { proofId: proofUploadId, requestId: requestRow.id });
      }
      return {requestRow,replayed};
    };
    // Keep the no-proof legacy path unchanged; proof creation and binding
    // must be one atomic transaction. A failed bind cannot leave a request.
    const {requestRow,replayed}=proofUploadId?await withTransaction(pool,createOrReplay,'food_wallet_load_request_proof_claim'):await createOrReplay(pool);
    res.status(replayed ? 200 : 201).json({ loadRequest: formatWalletLoadRequest(requestRow), replayed });
    // Phase 3 anomaly detection: logs warn-only fraud signals for freshly
    // created requests. Never blocks; fail-open by design. Skipped on
    // idempotency replays so a retried request is not scored twice.
    if (!replayed && requestRow) {
      await foodCreditFraudService.screenPostCreateAnomalies(pool, {
        customerId: req.user.id,
        restaurantId,
        amountCents,
        loadRequestId: requestRow.id,
      });
    }
  } catch (err) {
    next(err);
  }
};

exports.listMyWalletLoadRequests = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows } = await pool.query(
      `SELECT r.*, fr.display_name AS restaurant_name
         FROM food_customer_wallet_load_requests r
         JOIN food_restaurants fr ON fr.id = r.restaurant_id
        WHERE r.restaurant_id = $1 AND r.customer_id = $2
        ORDER BY r.created_at DESC LIMIT 100`,
      [restaurantId, req.user.id]
    );
    res.json({
      loadRequests: rows.map((row) => ({ ...formatWalletLoadRequest(row), restaurantName: row.restaurant_name })),
    });
  } catch (err) {
    next(err);
  }
};

exports.cancelMyWalletLoadRequest = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const requestId = parsePositiveInt(req.params.requestId);
    if (!restaurantId || !requestId) {
      throw new AppError('Wallet load request not found', 404, 'wallet_load_request_not_found');
    }
    const { rows } = await pool.query(
      `UPDATE food_customer_wallet_load_requests
          SET status = 'cancelled', cancelled_by_user_id = $1, cancelled_at = NOW(), updated_at = NOW()
        WHERE id = $2 AND restaurant_id = $3 AND customer_id = $1 AND status = 'pending'
        RETURNING *`,
      [req.user.id, requestId, restaurantId]
    );
    if (!rows[0]) throw new AppError('Pending wallet load request not found', 404, 'wallet_load_request_not_found');
    res.json({ loadRequest: formatWalletLoadRequest(rows[0]) });
  } catch (err) {
    next(err);
  }
};

// Phase 3 fraud controls: admin review surface for food_credit_fraud_signals.
// Mounted at GET /api/food/admin/fraud-signals behind requireAdmin +
// requirePermission('view_financials') (finding 22: previously bare
// requireAdmin, unlike every neighbouring admin route).
exports.listFraudSignals = async (req, res, next) => {
  try {
    const reviewedParam = String(req.query.reviewed ?? '').toLowerCase();
    const severities = String(req.query.severity ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => ['info', 'warn', 'block'].includes(s));
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const conditions = [];
    const params = [];
    if (reviewedParam === 'true' || reviewedParam === 'false') {
      params.push(reviewedParam === 'true');
      conditions.push(`s.reviewed = $${params.length}`);
    }
    if (severities.length) {
      params.push(severities);
      conditions.push(`s.severity = ANY($${params.length})`);
    }
    const restaurantId = Number.parseInt(req.query.restaurantId || req.query.restaurant_id, 10);
    if (Number.isInteger(restaurantId) && restaurantId > 0) {
      params.push(restaurantId);
      conditions.push(`s.restaurant_id = $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const listParams = [...params, limit, offset];
    const [{ rows: countRows }, { rows }] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total FROM food_credit_fraud_signals s ${where}`,
        params
      ),
      pool.query(
        `SELECT s.*, fr.display_name AS restaurant_name, ${contactRead.projectJoined(FRAUD_CONTACTS)},
                s.details->'review'->>'note' AS review_note,
                s.details->'review'->>'reviewedAt' AS reviewed_at
           FROM food_credit_fraud_signals s
           LEFT JOIN food_restaurants fr ON fr.id = s.restaurant_id
           LEFT JOIN users u ON u.id = s.customer_id
           LEFT JOIN users ru ON ru.id = (s.details->'review'->>'reviewedBy')::uuid
          ${where}
          ORDER BY s.created_at DESC
          LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      ),
    ]);
    res.json({ signals: rows.map(raw => contactRead.hydrateJoined(raw, FRAUD_CONTACTS)), total: countRows[0]?.total || 0, limit, offset });
  } catch (err) {
    next(err);
  }
};

// Phase 3 fraud controls: mark a signal reviewed.
// Mounted at POST /api/food/admin/fraud-signals/:id/review behind
// requireAdmin + requirePermission('manage_financials'). Review records the
// reviewer, a note, and a timestamp in the signal's details review block
// and writes a fail-closed admin audit row in the same transaction, so a
// review can never again be an anonymous, untraced flip of a boolean.
exports.reviewFraudSignal = async (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      throw new AppError('Fraud signal not found', 404, 'fraud_signal_not_found');
    }
    const note = normalizeString(req.body?.note, 1000);
    const signal = await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE food_credit_fraud_signals
            SET reviewed = TRUE,
                details = COALESCE(details, '{}'::jsonb) || jsonb_build_object('review', jsonb_build_object(
                  'reviewedBy', $2::uuid,
                  'reviewedAt', NOW(),
                  'note', $3::text
                ))
          WHERE id = $1 AND reviewed = FALSE
          RETURNING *`,
        [id, req.user.id, note]
      );
      if (!rows[0]) {
        const { rows: existing } = await client.query('SELECT * FROM food_credit_fraud_signals WHERE id = $1', [id]);
        if (!existing[0]) throw new AppError('Fraud signal not found', 404, 'fraud_signal_not_found');
        throw new AppError('Fraud signal was already reviewed', 409, 'fraud_signal_already_reviewed');
      }
      const { logAdminAction } = require('../services/auditService');
      await logAdminAction({
        adminId: req.user.id,
        action: 'food_fraud_signal_reviewed',
        targetType: 'food_credit_fraud_signal',
        targetBigint: String(id),
        description: note,
        before: { reviewed: false },
        after: { reviewed: true, note },
        req,
        client,
        throwOnError: true,
      });
      return rows[0];
    }, 'food_fraud_signal_review');
    res.json({ signal });
  } catch (err) {
    next(err);
  }
};

exports.loadCustomerWallet = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const customer = await resolveCustomer(req.body);
    const amountCents = parsePositiveMoneyCents(req.body);
    const currencyCode = normalizeCurrency(req.body.currencyCode || req.body.currency_code || restaurant.currency_code);
    const idempotencyKey = normalizeString(
      req.body.idempotencyKey || req.body.idempotency_key || req.body.clientReferenceId || req.body.client_reference_id,
      120
    );
    const note = normalizeString(req.body.note || req.body.description, 255);
    const paymentReference = normalizeString(req.body.paymentReference || req.body.payment_reference, 160);
    const proofAttachmentUrl = normalizeString(req.body.proofAttachmentUrl || req.body.proof_attachment_url, 2000);
    if (!note && !paymentReference && !proofAttachmentUrl) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        paymentProof: 'Add an explanation note, payment reference, or proof attachment for this credit grant',
      });
    }
    const generatedLoadReference = `merchant-load:${crypto.randomUUID()}`;
    const referenceId = normalizeString(req.body.referenceId || req.body.reference_id, 120)
      || idempotencyKey
      || generatedLoadReference;
    const correlationId = normalizeString(
      req.body.correlationId || req.body.correlation_id || idempotencyKey || referenceId,
      120
    );

    if (amountCents >= WALLET_LOAD_APPROVAL_THRESHOLD_CENTS) {
      if (!idempotencyKey) {
        throw new AppError('Idempotency-Key is required for high-value wallet loads', 400, 'idempotency_key_required');
      }
      const loadRequest = await withTransaction(pool, async (client) => {
        if (idempotencyKey) {
          await client.query(
            `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
            [`wallet-load-request:${restaurantId}:${idempotencyKey}`]
          );
        }
        const { rows: existingRows } = idempotencyKey
          ? await client.query(
            `SELECT *
               FROM food_customer_wallet_load_requests
              WHERE restaurant_id = $1
                AND idempotency_key = $2
              LIMIT 1`,
            [restaurantId, idempotencyKey]
          )
          : { rows: [] };
        if (existingRows[0]) {
          assertWalletLoadRequestReplayMatches(existingRows[0], {
            customerId: customer.id,
            amountCents,
            currencyCode,
          });
          return existingRows[0];
        }

        const { rows: [requestRow] } = await client.query(
          `INSERT INTO food_customer_wallet_load_requests
             (restaurant_id, business_id, customer_id, requested_by_user_id,
              amount_cents, currency_code, status, note, reference_id, idempotency_key,
              correlation_id, request_ip, metadata, expires_at)
           VALUES
             ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9, $10, $11,
              $12::jsonb, NOW() + INTERVAL '7 days')
           RETURNING *`,
          [
            restaurantId,
            restaurant.business_id,
            customer.id,
            req.user.id,
            amountCents,
            currencyCode,
            note,
            referenceId,
            idempotencyKey,
            correlationId,
            req.ip || null,
            JSON.stringify({
              source: 'merchant_load_request',
              approvalThresholdCents: WALLET_LOAD_APPROVAL_THRESHOLD_CENTS,
              restaurantName: restaurant.display_name,
              customerEmail: customer.email,
              paymentReference: paymentReference || null,
              proofAttachmentUrl: proofAttachmentUrl || null,
            }),
          ]
        );
        await logFoodWalletOperatorAudit(client, {
          restaurantId,
          businessId: restaurant.business_id,
          walletAccountId: null,
          customerId: customer.id,
          operatorUserId: req.user.id,
          actionType: 'merchant_load_requested',
          amountCents,
          currencyCode,
          correlationId,
          requestIp: req.ip || null,
          metadata: {
            loadRequestId: String(requestRow.id),
            approvalThresholdCents: WALLET_LOAD_APPROVAL_THRESHOLD_CENTS,
            referenceId,
            idempotencyKey: idempotencyKey || null,
            note: note || null,
            paymentReference: paymentReference || null,
            proofAttachmentUrl: proofAttachmentUrl || null,
            customerEmail: customer.email,
          },
        });
        return requestRow;
      }, 'food_wallet_request_large_load');

      return res.status(202).json({
        pendingApproval: true,
        approvalThresholdCents: WALLET_LOAD_APPROVAL_THRESHOLD_CENTS,
        loadRequest: formatWalletLoadRequest(loadRequest),
        customer: {
          id: customer.id,
          firstName: customer.first_name,
          lastName: customer.last_name,
          email: customer.email,
        },
      });
    }

    const result = await withTransaction(pool, async (client) => {
      // A merchant wallet load increases customer stored value. Apply the
      // shared identity, sanctions, rail, and issuance-capacity gate before
      // the ledger write so a single operator cannot bypass KYC/AML on a
      // below-threshold direct load.
      await evaluateFundingCompliance({
        customerId: customer.id,
        amountCents,
        currencyCode,
        fundingMethod: 'restaurant_wallet_load',
        actorUserId: req.user.id,
        requestIp: req.ip || null,
        correlationId,
      });

      const walletResult = await creditFoodWallet(client, {
        restaurantId,
        customerId: customer.id,
        currencyCode,
        amountCents,
        description: note || `Wallet credit loaded at ${restaurant.display_name}`,
        referenceType: 'merchant_load',
        referenceId,
        idempotencyKey,
        createdByUserId: req.user.id,
        correlationId,
        actorType: 'restaurant_staff',
        metadata: {
          source: 'merchant_load',
          restaurantName: restaurant.display_name,
          customerEmail: customer.email,
          note: note || null,
          paymentReference: paymentReference || null,
          proofAttachmentUrl: proofAttachmentUrl || null,
          loadedByUserId: req.user.id,
          requestIp: req.ip || null,
        },
      });
      // Phase 4: opt-in pre-purchase reserve cap. Runs inside the SAME
      // transaction as the wallet credit: when the restaurant has opted in
      // (a reserve row exists), the row is locked and drawn down here; a
      // 409 insufficient_credit_reserve rolls the wallet credit back with it
      // (fail closed). Replays skip the drawdown because the original
      // issuance already drew it down.
      if (!walletResult.replayed) {
        await debitCreditReserveForIssuance(client, {
          restaurantId,
          amountCents,
          referenceType: 'issuance',
          referenceId,
        });
      }
      if (!walletResult.replayed) {
        await logFoodWalletOperatorAudit(client, {
          restaurantId,
          businessId: restaurant.business_id,
          walletAccountId: walletResult.account.id,
          customerId: customer.id,
          operatorUserId: req.user.id,
          actionType: 'merchant_load',
          amountCents,
          currencyCode,
          correlationId,
          requestIp: req.ip || null,
          metadata: {
            replayed: false,
            referenceId,
            idempotencyKey: idempotencyKey || null,
            note: note || null,
            paymentReference: paymentReference || null,
            proofAttachmentUrl: proofAttachmentUrl || null,
            restaurantName: restaurant.display_name,
            customerEmail: customer.email,
          },
        });
      }
      return walletResult;
    }, 'food_wallet_load_customer');

    const wallets = await loadWalletAccountsForUser(customer.id, {
      restaurantId,
      transactionLimit: 25,
    });

    res.status(result.replayed ? 200 : 201).json({
      wallet: wallets[0] || null,
      customer: {
        id: customer.id,
        firstName: customer.first_name,
        lastName: customer.last_name,
        email: customer.email,
      },
      replayed: Boolean(result.replayed),
      // Truthful dual-post state: when the credit rail is disabled the wallet
      // write fails OPEN and the central-journal mirror is queued for
      // backfill (dualPost.backfilled), not posted.
      centralJournal: result.dualPost?.backfilled
        ? { posted: false, queuedForBackfill: true, reason: result.dualPost.reason }
        : { posted: result.dualPost?.posted !== false },
    });
  } catch (err) {
    next(err);
  }
};

exports.updateCustomerWalletStatus = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const customer = await resolveCustomer(req.body);
    const nextStatus = normalizeString(req.body.status, 20);
    if (!['active', 'suspended'].includes(nextStatus)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'Status must be active or suspended',
      });
    }
    const reason = normalizeString(req.body.reason, 500);
    if (nextStatus === 'suspended' && !reason) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        reason: 'Reason is required when suspending a wallet',
      });
    }
    const correlationId = normalizeString(
      req.body.correlationId || req.body.correlation_id || `wallet-status:${restaurantId}:${customer.id}:${Date.now()}`,
      120
    );

    const result = await withTransaction(pool, async (client) => {
      const account = await loadWalletAccountForOperator(client, restaurantId, customer.id);
      if (account.status === 'closed') {
        throw new AppError('Closed wallets cannot be reactivated', 409, 'wallet_closed');
      }
      // Optimistic locking: if the caller saw a status and it changed under
      // them, fail instead of silently overwriting another operator's change.
      const expectedStatus = normalizeString(req.body.expectedStatus || req.body.expected_status, 20);
      if (expectedStatus && account.status !== expectedStatus) {
        throw new AppError(
          `Wallet status changed since you loaded it (expected '${expectedStatus}', now '${account.status}'). Reload and try again.`,
          409,
          'wallet_status_conflict',
          { expectedStatus, currentStatus: account.status }
        );
      }
      if (account.status === nextStatus) {
        return { account, changed: false };
      }

      const { rows: [updated] } = await client.query(
        `UPDATE food_customer_wallet_accounts
            SET status = $1,
                updated_at = NOW()
          WHERE id = $2
          RETURNING *`,
        [nextStatus, account.id]
      );
      await logFoodWalletOperatorAudit(client, {
        restaurantId,
        businessId: restaurant.business_id,
        walletAccountId: account.id,
        customerId: customer.id,
        operatorUserId: req.user.id,
        actionType: nextStatus === 'suspended' ? 'wallet_suspended' : 'wallet_reactivated',
        amountCents: null,
        currencyCode: account.currency_code,
        correlationId,
        requestIp: req.ip || null,
        metadata: {
          previousStatus: account.status,
          nextStatus,
          reason: reason || null,
          customerEmail: customer.email,
          restaurantName: restaurant.display_name,
        },
      });
      return { account: updated, changed: true };
    }, 'food_wallet_update_status');

    const wallets = await loadWalletAccountsForUser(customer.id, {
      restaurantId,
      transactionLimit: 25,
      includeInactive: true,
    });

    res.json({
      wallet: wallets[0] || {
        id: String(result.account.restaurant_id),
        accountId: String(result.account.id),
        restaurantId: String(result.account.restaurant_id),
        restaurantName: restaurant.display_name,
        currencyCode: result.account.currency_code,
        balanceCents: Number(result.account.balance_cents || 0),
        balance: Number(result.account.balance_cents || 0) / 100,
        status: result.account.status,
        ledgerVersion: Number(result.account.ledger_version || 0),
        lastEntryHash: result.account.last_entry_hash || null,
        transactions: [],
      },
      customer: {
        id: customer.id,
        firstName: customer.first_name,
        lastName: customer.last_name,
        email: customer.email,
      },
      changed: result.changed,
    });
  } catch (err) {
    next(err);
  }
};

exports.listCustomerWalletLoadRequests = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const limit = parseLimit(req.query.limit, 50, 200);
    const statuses = parseWalletLoadRequestStatuses(req.query.status);
    const hasCustomerFilter = Boolean(req.query.customerId || req.query.customer_id || req.query.customerEmail || req.query.customer_email);
    const customer = hasCustomerFilter ? await resolveCustomer(req.query) : null;

    const { rows } = await pool.query(
      `SELECT r.*,
              ${contactRead.encrypted ? `NULLIF(TRIM(u.first_name || ' ' || u.last_name), '')` : `COALESCE(NULLIF(TRIM(u.first_name || ' ' || u.last_name), ''), u.email)`} AS customer_name,
              ${contactRead.projectJoined(CUSTOMER_CONTACT)}
         FROM food_customer_wallet_load_requests r
         LEFT JOIN users u ON u.id = r.customer_id
        WHERE r.restaurant_id = $1
          AND r.status = ANY($2::text[])
          AND ($3::uuid IS NULL OR r.customer_id = $3::uuid)
        ORDER BY r.created_at DESC
        LIMIT $4`,
      [restaurantId, statuses, customer?.id || null, limit]
    );

    res.json({
      restaurant: {
        id: String(restaurant.id),
        businessId: restaurant.business_id ? String(restaurant.business_id) : null,
        name: restaurant.display_name,
      },
      filters: {
        statuses,
        customerId: customer?.id || null,
        limit,
      },
      loadRequests: rows.map(hydrateWalletCustomer).map((row) => ({
        ...formatWalletLoadRequest(row),
        customerName: row.customer_name || null,
        customerEmail: row.customer_email || null,
      })),
    });
  } catch (err) {
    next(err);
  }
};

exports.approveCustomerWalletLoadRequest = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const requestId = parsePositiveInt(req.params.requestId);
    if (!restaurantId || !requestId) {
      throw new AppError('Wallet load request not found', 404, 'wallet_load_request_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    // Phase 6 revocation path: cannot approve new credit while the
    // restaurant's platform approval is revoked/suspended. Fail closed.
    await revocationService.assertNewRestaurantCreditAllowed(pool, restaurantId);
    // #76 (D-1566): approving a load request moves money in, so the
    // money-in pause applies here too (a request created before the
    // freeze cannot be approved until the freeze lifts).
    await require('../services/creditDirectionFreezeService').assertDirectionOpen(pool, 'money_in');
    const approvalNote = normalizeString(req.body?.approvalNote || req.body?.approval_note, 500);
    const result = await withTransaction(pool, async (client) => {
      const { rows: [requestRow] } = await client.query(
        `SELECT *
           FROM food_customer_wallet_load_requests
          WHERE id = $1
            AND restaurant_id = $2
          FOR UPDATE`,
        [requestId, restaurantId]
      );
      if (!requestRow) {
        throw new AppError('Wallet load request not found', 404, 'wallet_load_request_not_found');
      }
      if (requestRow.status !== 'pending') {
        throw new AppError('Wallet load request is not pending', 409, 'wallet_load_request_not_pending', {
          status: requestRow.status,
        });
      }
      if (requestRow.expires_at && new Date(requestRow.expires_at) < new Date()) {
        await client.query(
          `UPDATE food_customer_wallet_load_requests
              SET status = 'expired'
            WHERE id = $1`,
          [requestRow.id]
        );
        throw new AppError('Wallet load request expired', 409, 'wallet_load_request_expired');
      }
      if (requestRow.requested_by_user_id === req.user.id) {
        throw new AppError('A second wallet operator must approve this load', 409, 'wallet_load_requires_second_operator');
      }

      // A restaurant wallet load increases customer stored value. Apply the
      // shared identity, sanctions, rail, and issuance-capacity gate before
      // the ledger write so the approving operator cannot bypass KYC/AML.
      await evaluateFundingCompliance({
        customerId: requestRow.customer_id,
        amountCents: Number(requestRow.amount_cents || 0),
        currencyCode: requestRow.currency_code,
        fundingMethod: 'restaurant_wallet_load',
        actorUserId: req.user.id,
        requestIp: req.ip || null,
        correlationId: requestRow.correlation_id,
      });

      const walletResult = await creditFoodWallet(client, {
        restaurantId,
        customerId: requestRow.customer_id,
        currencyCode: requestRow.currency_code,
        amountCents: Number(requestRow.amount_cents || 0),
        description: requestRow.note || `Approved wallet credit at ${restaurant.display_name}`,
        referenceType: 'merchant_load_request',
        referenceId: String(requestRow.id),
        idempotencyKey: requestRow.idempotency_key || `wallet-load-request:${requestRow.id}`,
        createdByUserId: req.user.id,
        correlationId: requestRow.correlation_id,
        actorType: 'restaurant_staff',
        metadata: {
          ...(requestRow.metadata || {}),
          source: 'merchant_load_request_approval',
          loadRequestId: String(requestRow.id),
          requestedByUserId: requestRow.requested_by_user_id,
          approvedByUserId: req.user.id,
          approvalNote: approvalNote || null,
        },
      });

      // Phase 4: opt-in pre-purchase reserve cap. Runs inside the SAME
      // transaction as the wallet credit: when the restaurant has opted in
      // (a reserve row exists), the row is locked and drawn down here; a
      // 409 insufficient_credit_reserve rolls the wallet credit back with it
      // (fail closed). Replays skip the drawdown because the original
      // issuance already drew it down.
      if (!walletResult.replayed) {
        await debitCreditReserveForIssuance(client, {
          restaurantId,
          amountCents: Number(requestRow.amount_cents || 0),
          referenceType: 'issuance',
          referenceId: String(requestRow.id),
        });
      }

      const { rows: [updatedRequest] } = await client.query(
        `UPDATE food_customer_wallet_load_requests
            SET status = 'approved',
                approved_by_user_id = $1,
                approved_at = NOW(),
                metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
          WHERE id = $3
          RETURNING *`,
        [
          req.user.id,
          JSON.stringify({
            approvalNote: approvalNote || null,
            ledgerEntryId: walletResult.entry ? String(walletResult.entry.id) : null,
            walletAccountId: walletResult.account ? String(walletResult.account.id) : null,
            replayed: Boolean(walletResult.replayed),
          }),
          requestRow.id,
        ]
      );

      await logFoodWalletOperatorAudit(client, {
        restaurantId,
        businessId: restaurant.business_id,
        walletAccountId: walletResult.account?.id || null,
        customerId: requestRow.customer_id,
        operatorUserId: req.user.id,
        actionType: 'merchant_load_approved',
        amountCents: Number(requestRow.amount_cents || 0),
        currencyCode: requestRow.currency_code,
        correlationId: requestRow.correlation_id,
        requestIp: req.ip || null,
        metadata: {
          loadRequestId: String(requestRow.id),
          requestedByUserId: requestRow.requested_by_user_id,
          approvalNote: approvalNote || null,
          ledgerEntryId: walletResult.entry ? String(walletResult.entry.id) : null,
          replayed: Boolean(walletResult.replayed),
        },
      });

      return { loadRequest: updatedRequest, walletResult };
    }, 'food_wallet_approve_large_load');

    const wallets = await loadWalletAccountsForUser(result.loadRequest.customer_id, {
      restaurantId,
      transactionLimit: 25,
      includeInactive: true,
    });

    res.json({
      approved: true,
      loadRequest: formatWalletLoadRequest(result.loadRequest),
      wallet: wallets[0] || null,
      replayed: Boolean(result.walletResult.replayed),
    });
  } catch (err) {
    next(err);
  }
};

exports.cancelCustomerWalletLoadRequest = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const requestId = parsePositiveInt(req.params.requestId);
    if (!restaurantId || !requestId) {
      throw new AppError('Wallet load request not found', 404, 'wallet_load_request_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const reason = normalizeString(req.body?.reason, 500);
    if (!reason) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        reason: 'Cancellation reason is required',
      });
    }
    const result = await withTransaction(pool, async (client) => {
      const { rows: [requestRow] } = await client.query(
        `SELECT *
           FROM food_customer_wallet_load_requests
          WHERE id = $1
            AND restaurant_id = $2
          FOR UPDATE`,
        [requestId, restaurantId]
      );
      if (!requestRow) {
        throw new AppError('Wallet load request not found', 404, 'wallet_load_request_not_found');
      }
      if (requestRow.status !== 'pending') {
        throw new AppError('Wallet load request is not pending', 409, 'wallet_load_request_not_pending', {
          status: requestRow.status,
        });
      }

      const { rows: [updatedRequest] } = await client.query(
        `UPDATE food_customer_wallet_load_requests
            SET status = 'cancelled',
                cancelled_by_user_id = $1,
                cancelled_at = NOW(),
                metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
          WHERE id = $3
          RETURNING *`,
        [
          req.user.id,
          JSON.stringify({ cancellationReason: reason }),
          requestRow.id,
        ]
      );

      await logFoodWalletOperatorAudit(client, {
        restaurantId,
        businessId: restaurant.business_id,
        walletAccountId: null,
        customerId: requestRow.customer_id,
        operatorUserId: req.user.id,
        actionType: 'merchant_load_cancelled',
        amountCents: Number(requestRow.amount_cents || 0),
        currencyCode: requestRow.currency_code,
        correlationId: requestRow.correlation_id,
        requestIp: req.ip || null,
        metadata: {
          loadRequestId: String(requestRow.id),
          requestedByUserId: requestRow.requested_by_user_id,
          reason,
        },
      });

      return updatedRequest;
    }, 'food_wallet_cancel_large_load');

    res.json({
      cancelled: true,
      loadRequest: formatWalletLoadRequest(result),
    });
  } catch (err) {
    next(err);
  }
};

exports.getCustomerWalletReconciliation = async (req, res, next) => {
  try {
    const auditLimit = Math.min(100, Math.max(1, parseInt(req.query.auditLimit, 10) || 25));
    const auditOffset = Math.max(0, parseInt(req.query.auditOffset, 10) || 0);
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);

    const to = parseDateBoundary(req.query.to, new Date());
    const from = parseDateBoundary(
      req.query.from,
      new Date(to.getTime() - (30 * 24 * 60 * 60 * 1000))
    );
    if (from > to) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        dateRange: 'from must be before to',
      });
    }

    const [accountSummary, ledgerSummary, auditEvents, posSummary, qrSessionSummary, receiptSummary] = await Promise.all([
      pool.query(
        `SELECT currency_code,
                COUNT(*)::int AS total_accounts,
                COUNT(*) FILTER (WHERE status = 'active')::int AS active_accounts,
                COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_accounts,
                COUNT(*) FILTER (WHERE status = 'closed')::int AS closed_accounts,
                COALESCE(SUM(balance_cents), 0)::bigint AS total_balance_cents,
                COALESCE(SUM(balance_cents) FILTER (WHERE status = 'active'), 0)::bigint AS active_balance_cents,
                COALESCE(SUM(balance_cents) FILTER (WHERE status IN ('suspended', 'closed')), 0)::bigint AS locked_balance_cents
           FROM food_customer_wallet_accounts
          WHERE restaurant_id = $1
          GROUP BY currency_code
          ORDER BY currency_code`,
        [restaurantId]
      ),
      pool.query(
        `SELECT currency_code,
                entry_type,
                COUNT(*)::int AS entry_count,
                COALESCE(SUM(amount_cents), 0)::bigint AS amount_cents
           FROM food_customer_wallet_ledger
          WHERE restaurant_id = $1
            AND created_at >= $2
            AND created_at <= $3
          GROUP BY currency_code, entry_type
          ORDER BY currency_code, entry_type`,
        [restaurantId, from.toISOString(), to.toISOString()]
      ),
      pool.query(
        `SELECT id,
                wallet_account_id,
                customer_id,
                operator_user_id,
                action_type,
                amount_cents,
                currency_code,
                correlation_id,
                metadata,
                created_at
           FROM food_customer_wallet_operator_audit_events
          WHERE restaurant_id = $1
            AND created_at >= $2
            AND created_at <= $3
          ORDER BY created_at DESC, id DESC
          LIMIT $4 OFFSET $5`,
        [restaurantId, from.toISOString(), to.toISOString(), auditLimit + 1, auditOffset]
      ),
      pool.query(
        `SELECT COALESCE(o.currency_code, fr.currency_code, p.metadata->>'currencyCode', 'USD') AS currency_code,
                COUNT(*)::int AS payment_count,
                COUNT(*) FILTER (WHERE p.payment_type = 'wallet_credit')::int AS wallet_credit_payment_count,
                COUNT(*) FILTER (WHERE p.payment_type = 'refund' AND p.provider = 'food_wallet')::int AS wallet_refund_count,
                COALESCE(SUM(p.amount_cents) FILTER (
                  WHERE p.payment_type = 'wallet_credit'
                    AND p.status IN ('recorded','captured')
                ), 0)::bigint AS wallet_credit_paid_cents,
                COALESCE(SUM(p.amount_cents) FILTER (
                  WHERE p.payment_type = 'refund'
                    AND p.provider = 'food_wallet'
                    AND p.status IN ('recorded','captured','refunded')
                ), 0)::bigint AS wallet_credit_refunded_cents,
                COUNT(DISTINCT NULLIF(p.metadata->>'paymentSessionId', ''))::int AS qr_session_redemptions,
                COUNT(*) FILTER (WHERE p.status = 'pending')::int AS pending_count,
                COUNT(*) FILTER (WHERE p.status = 'failed')::int AS failed_count,
                MIN(p.created_at) AS first_payment_at,
                MAX(p.created_at) AS last_payment_at
           FROM restaurant_pos_payments p
           JOIN food_orders o ON o.id = p.food_order_id
           LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
          WHERE p.restaurant_id = $1
            AND p.created_at >= $2
            AND p.created_at <= $3
            AND (p.payment_type = 'wallet_credit' OR (p.payment_type = 'refund' AND p.provider = 'food_wallet'))
          GROUP BY COALESCE(o.currency_code, fr.currency_code, p.metadata->>'currencyCode', 'USD')
          ORDER BY currency_code`,
        [restaurantId, from.toISOString(), to.toISOString()]
      ),
      pool.query(
        `SELECT currency_code,
                status,
                COUNT(*)::int AS session_count,
                COUNT(*) FILTER (WHERE expires_at < NOW() AND status = 'active')::int AS stale_active_count,
                COALESCE(SUM(amount_cents), 0)::bigint AS amount_cents,
                MIN(created_at) AS first_created_at,
                MAX(created_at) AS last_created_at
           FROM food_wallet_payment_sessions
          WHERE restaurant_id = $1
            AND created_at >= $2
            AND created_at <= $3
          GROUP BY currency_code, status
          ORDER BY currency_code, status`,
        [restaurantId, from.toISOString(), to.toISOString()]
      ),
      pool.query(
        `SELECT COALESCE(o.currency_code, fr.currency_code, 'USD') AS currency_code,
                e.event_type,
                e.payment_status,
                COUNT(*)::int AS event_count,
                COALESCE(SUM(e.total_cents), 0)::bigint AS total_cents,
                MAX(e.created_at) AS last_event_at
           FROM restaurant_pos_receipt_events e
           LEFT JOIN food_orders o ON o.id = e.food_order_id
           LEFT JOIN food_restaurants fr ON fr.id = e.restaurant_id
          WHERE e.restaurant_id = $1
            AND e.created_at >= $2
            AND e.created_at <= $3
          GROUP BY COALESCE(o.currency_code, fr.currency_code, 'USD'), e.event_type, e.payment_status
          ORDER BY currency_code, e.event_type, e.payment_status`,
        [restaurantId, from.toISOString(), to.toISOString()]
      ),
    ]);

    const balances = accountSummary.rows.map((row) => ({
      currencyCode: row.currency_code,
      totalAccounts: Number(row.total_accounts || 0),
      activeAccounts: Number(row.active_accounts || 0),
      suspendedAccounts: Number(row.suspended_accounts || 0),
      closedAccounts: Number(row.closed_accounts || 0),
      totalBalanceCents: Number(row.total_balance_cents || 0),
      activeBalanceCents: Number(row.active_balance_cents || 0),
      lockedBalanceCents: Number(row.locked_balance_cents || 0),
    }));
    const movements = ledgerSummary.rows.map((row) => ({
      currencyCode: row.currency_code,
      entryType: row.entry_type,
      count: Number(row.entry_count || 0),
      amountCents: Number(row.amount_cents || 0),
    }));
    const posPayments = posSummary.rows.map((row) => {
      const paidCents = Number(row.wallet_credit_paid_cents || 0);
      const refundedCents = Number(row.wallet_credit_refunded_cents || 0);
      return {
        currencyCode: row.currency_code || restaurant.currency_code || 'USD',
        paymentCount: Number(row.payment_count || 0),
        walletCreditPaymentCount: Number(row.wallet_credit_payment_count || 0),
        walletRefundCount: Number(row.wallet_refund_count || 0),
        walletCreditPaidCents: paidCents,
        walletCreditRefundedCents: refundedCents,
        netWalletCreditSettledCents: paidCents - refundedCents,
        qrSessionRedemptions: Number(row.qr_session_redemptions || 0),
        pendingCount: Number(row.pending_count || 0),
        failedCount: Number(row.failed_count || 0),
        firstPaymentAt: row.first_payment_at || null,
        lastPaymentAt: row.last_payment_at || null,
      };
    });
    const qrSessions = qrSessionSummary.rows.map((row) => ({
      currencyCode: row.currency_code || restaurant.currency_code || 'USD',
      status: row.status,
      count: Number(row.session_count || 0),
      staleActiveCount: Number(row.stale_active_count || 0),
      amountCents: Number(row.amount_cents || 0),
      firstCreatedAt: row.first_created_at || null,
      lastCreatedAt: row.last_created_at || null,
    }));
    const receiptEvents = receiptSummary.rows.map((row) => ({
      currencyCode: row.currency_code || restaurant.currency_code || 'USD',
      eventType: row.event_type,
      paymentStatus: row.payment_status,
      count: Number(row.event_count || 0),
      totalCents: Number(row.total_cents || 0),
      lastEventAt: row.last_event_at || null,
    }));
    const recentAuditEvents = auditEvents.rows.slice(0, auditLimit).map((row) => ({
      id: String(row.id),
      walletAccountId: row.wallet_account_id ? String(row.wallet_account_id) : null,
      customerId: row.customer_id,
      operatorUserId: row.operator_user_id,
      actionType: row.action_type,
      amountCents: row.amount_cents === null || row.amount_cents === undefined ? null : Number(row.amount_cents),
      currencyCode: row.currency_code,
      correlationId: row.correlation_id,
      metadata: row.metadata || {},
      createdAt: row.created_at,
    }));
    const totals = balances.reduce((acc, row) => {
      acc.totalAccounts += row.totalAccounts;
      acc.activeAccounts += row.activeAccounts;
      acc.suspendedAccounts += row.suspendedAccounts;
      acc.closedAccounts += row.closedAccounts;
      return acc;
    }, {
      totalAccounts: 0,
      activeAccounts: 0,
      suspendedAccounts: 0,
      closedAccounts: 0,
    });
    const movementByCurrency = new Map();
    movements.forEach((row) => {
      const currency = row.currencyCode || restaurant.currency_code || 'USD';
      const current = movementByCurrency.get(currency) || { debitCents: 0, refundCents: 0, creditCents: 0, adjustmentCents: 0 };
      if (row.entryType === 'debit') current.debitCents += row.amountCents;
      if (row.entryType === 'refund') current.refundCents += row.amountCents;
      if (row.entryType === 'credit') current.creditCents += row.amountCents;
      if (row.entryType === 'adjustment') current.adjustmentCents += row.amountCents;
      movementByCurrency.set(currency, current);
    });
    const posByCurrency = new Map(posPayments.map((row) => [row.currencyCode, row]));
    const currencyCodes = Array.from(new Set([
      ...movementByCurrency.keys(),
      ...posByCurrency.keys(),
      ...balances.map((row) => row.currencyCode),
    ])).sort();
    const variances = currencyCodes.map((currencyCode) => {
      const wallet = movementByCurrency.get(currencyCode) || { debitCents: 0, refundCents: 0, creditCents: 0, adjustmentCents: 0 };
      const pos = posByCurrency.get(currencyCode) || {
        walletCreditPaidCents: 0,
        walletCreditRefundedCents: 0,
        pendingCount: 0,
        failedCount: 0,
      };
      const debitVarianceCents = wallet.debitCents - Number(pos.walletCreditPaidCents || 0);
      const refundVarianceCents = wallet.refundCents - Number(pos.walletCreditRefundedCents || 0);
      return {
        currencyCode,
        walletDebitCents: wallet.debitCents,
        posWalletCreditPaidCents: Number(pos.walletCreditPaidCents || 0),
        walletRefundCents: wallet.refundCents,
        posWalletCreditRefundedCents: Number(pos.walletCreditRefundedCents || 0),
        debitVarianceCents,
        refundVarianceCents,
        pendingPosPaymentCount: Number(pos.pendingCount || 0),
        failedPosPaymentCount: Number(pos.failedCount || 0),
        balanced: debitVarianceCents === 0 && refundVarianceCents === 0,
      };
    });
    const staleActiveQrSessions = qrSessions.reduce((sum, row) => sum + row.staleActiveCount, 0);
    const unbalancedCurrencies = variances.filter((row) => !row.balanced);

    res.json({
      restaurant: {
        id: String(restaurant.id),
        businessId: restaurant.business_id ? String(restaurant.business_id) : null,
        name: restaurant.display_name,
      },
      period: {
        from: from.toISOString(),
        to: to.toISOString(),
      },
      generatedAt: new Date().toISOString(),
      accounts: {
        ...totals,
        balances,
      },
      ledger: {
        movements,
      },
      pos: {
        walletCreditPayments: posPayments,
        receiptEvents,
      },
      qrPaymentSessions: {
        statuses: qrSessions,
        staleActiveCount: staleActiveQrSessions,
      },
      reconciliation: {
        version: 'restaurant-credit-reconciliation-v2',
        generatedAt: new Date().toISOString(),
        variances,
        balanced: unbalancedCurrencies.length === 0,
        unbalancedCurrencies: unbalancedCurrencies.map((row) => row.currencyCode),
      },
      auditEvents: recentAuditEvents,
      auditPagination: { limit: auditLimit, offset: auditOffset,
        hasMore: auditEvents.rows.length > auditLimit,
        nextOffset: auditEvents.rows.length > auditLimit ? auditOffset + auditLimit : null },
      requiresAttention: totals.suspendedAccounts > 0
        || staleActiveQrSessions > 0
        || unbalancedCurrencies.length > 0
        || posPayments.some((row) => row.pendingCount > 0 || row.failedCount > 0)
        || recentAuditEvents.some((event) => event.actionType === 'wallet_integrity_failed_lock'),
    });
  } catch (err) {
    next(err);
  }
};

exports.getCustomerWalletStatement = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);

    const to = parseDateBoundary(req.query.to, new Date());
    const from = parseDateBoundary(
      req.query.from,
      new Date(to.getTime() - (30 * 24 * 60 * 60 * 1000))
    );
    if (from > to) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        dateRange: 'from must be before to',
      });
    }

    const limit = parseLimit(req.query.limit, 100, 500);
    const hasCustomerFilter = Boolean(req.query.customerId || req.query.customer_id || req.query.customerEmail || req.query.customer_email);
    const customer = hasCustomerFilter ? await resolveCustomer(req.query) : null;
    const customerId = customer?.id || null;
    const fromIso = from.toISOString();
    const toIso = to.toISOString();

    const [ledgerEntries, movementSummary, currentBalances] = await Promise.all([
      pool.query(
        `SELECT l.id,
                l.account_id,
                l.restaurant_id,
                l.customer_id,
                ${contactRead.encrypted ? `NULLIF(TRIM(u.first_name || ' ' || u.last_name), '')` : `COALESCE(NULLIF(TRIM(u.first_name || ' ' || u.last_name), ''), u.email)`} AS customer_name,
                ${contactRead.projectJoined(CUSTOMER_CONTACT)},
                l.entry_type,
                l.amount_cents,
                l.balance_after_cents,
                l.currency_code,
                l.description,
                l.reference_type,
                l.reference_id,
                l.correlation_id,
                l.metadata,
                l.entry_sequence,
                l.previous_entry_hash,
                l.entry_hash,
                l.hash_algorithm,
                l.created_by_user_id,
                l.actor_type,
                l.created_at
           FROM food_customer_wallet_ledger l
           LEFT JOIN users u ON u.id = l.customer_id
          WHERE l.restaurant_id = $1
            AND l.created_at >= $2
            AND l.created_at <= $3
            AND ($4::uuid IS NULL OR l.customer_id = $4::uuid)
          ORDER BY l.created_at ASC, l.entry_sequence ASC
          LIMIT $5`,
        [restaurantId, fromIso, toIso, customerId, limit]
      ),
      pool.query(
        `SELECT currency_code,
                entry_type,
                COUNT(*)::int AS entry_count,
                COALESCE(SUM(amount_cents), 0)::bigint AS amount_cents
           FROM food_customer_wallet_ledger
          WHERE restaurant_id = $1
            AND created_at >= $2
            AND created_at <= $3
            AND ($4::uuid IS NULL OR customer_id = $4::uuid)
          GROUP BY currency_code, entry_type
          ORDER BY currency_code, entry_type`,
        [restaurantId, fromIso, toIso, customerId]
      ),
      pool.query(
        `SELECT currency_code,
                COUNT(*)::int AS wallet_count,
                COUNT(*) FILTER (WHERE status = 'active')::int AS active_wallet_count,
                COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_wallet_count,
                COUNT(*) FILTER (WHERE status = 'closed')::int AS closed_wallet_count,
                COALESCE(SUM(balance_cents), 0)::bigint AS balance_cents
           FROM food_customer_wallet_accounts
          WHERE restaurant_id = $1
            AND ($2::uuid IS NULL OR customer_id = $2::uuid)
          GROUP BY currency_code
          ORDER BY currency_code`,
        [restaurantId, customerId]
      ),
    ]);

    const generatedAt = new Date().toISOString();
    const reportId = buildStatementId({ restaurantId, customerId, from, to, generatedAt });
    const entries = ledgerEntries.rows.map(hydrateWalletCustomer).map((row) => ({
      id: String(row.id),
      accountId: row.account_id ? String(row.account_id) : null,
      customerId: row.customer_id,
      customerName: row.customer_name || null,
      customerEmail: row.customer_email || null,
      entryType: row.entry_type,
      amountCents: Number(row.amount_cents || 0),
      signedAmountCents: signedLedgerAmount(row.entry_type, row.amount_cents),
      balanceAfterCents: Number(row.balance_after_cents || 0),
      currencyCode: row.currency_code || restaurant.currency_code || 'USD',
      description: row.description || null,
      referenceType: row.reference_type || null,
      referenceId: row.reference_id || null,
      correlationId: row.correlation_id || null,
      metadata: row.metadata || {},
      entrySequence: Number(row.entry_sequence || 0),
      previousEntryHash: row.previous_entry_hash || null,
      entryHash: row.entry_hash || null,
      hashAlgorithm: row.hash_algorithm || null,
      createdByUserId: row.created_by_user_id || null,
      actorType: row.actor_type || null,
      createdAt: row.created_at,
    }));
    const movements = movementSummary.rows.map((row) => ({
      currencyCode: row.currency_code || restaurant.currency_code || 'USD',
      entryType: row.entry_type,
      count: Number(row.entry_count || 0),
      amountCents: Number(row.amount_cents || 0),
      signedAmountCents: signedLedgerAmount(row.entry_type, row.amount_cents),
    }));
    const balances = currentBalances.rows.map((row) => ({
      currencyCode: row.currency_code || restaurant.currency_code || 'USD',
      walletCount: Number(row.wallet_count || 0),
      activeWalletCount: Number(row.active_wallet_count || 0),
      suspendedWalletCount: Number(row.suspended_wallet_count || 0),
      closedWalletCount: Number(row.closed_wallet_count || 0),
      balanceCents: Number(row.balance_cents || 0),
    }));

    res.json({
      statement: {
        id: reportId,
        version: 'food-wallet-statement-v1',
        generatedAt,
        generatedByUserId: req.user.id,
        limit,
        truncated: ledgerEntries.rows.length >= limit,
      },
      restaurant: {
        id: String(restaurant.id),
        businessId: restaurant.business_id ? String(restaurant.business_id) : null,
        name: restaurant.display_name,
      },
      customer: customer ? {
        id: customer.id,
        firstName: customer.first_name,
        lastName: customer.last_name,
        email: customer.email,
      } : null,
      period: {
        from: fromIso,
        to: toIso,
      },
      currentBalances: balances,
      movements,
      entries,
      audit: {
        hashChainIncluded: true,
        entryCount: entries.length,
        filters: {
          customerScoped: Boolean(customer),
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

// ─── Phase 2: restaurant-initiated credit refunds ────────────────────────────
// A refund deducts credit from the customer's food wallet and pushes the money
// back to the customer over Stripe. Money code fails closed: the wallet
// deduction and the Stripe leg run in one transaction, and if Stripe cannot
// complete, the deduction is rolled back to a savepoint so the customer's
// balance is unchanged while the refund row persists as 'failed' for audit.

const FOOD_WALLET_REFUND_MAX_CENTS = Math.max(
  1,
  Number.parseInt(process.env.FOOD_WALLET_REFUND_MAX_CENTS || '100000', 10)
);
const FOOD_WALLET_REFUND_WINDOW_DAYS = Math.max(
  1,
  Number.parseInt(process.env.FOOD_WALLET_REFUND_WINDOW_DAYS || '30', 10)
);

class StripeRefundLegError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'StripeRefundLegError';
    this.reason = reason;
  }
}

function formatCreditRefund(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    walletId: row.wallet_id ? String(row.wallet_id) : null,
    restaurantId: String(row.restaurant_id),
    customerId: row.customer_id,
    customerName: row.customer_name || null,
    customerEmail: row.customer_email || null,
    amountCents: Number(row.amount_cents || 0),
    amount: Number(row.amount_cents || 0) / 100,
    currencyCode: row.currency_code,
    status: row.status,
    stripeRefundId: row.stripe_refund_id || null,
    idempotencyKey: row.idempotency_key,
    reason: row.reason || null,
    initiatedBy: row.initiated_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    processedAt: row.processed_at || null,
  };
}

function assertCreditRefundReplayMatches(existing, { customerId, amountCents, currencyCode }) {
  const mismatches = {};
  if (String(existing.customer_id) !== String(customerId)) {
    mismatches.customerId = { existing: existing.customer_id, requested: customerId };
  }
  if (Number(existing.amount_cents || 0) !== Number(amountCents || 0)) {
    mismatches.amountCents = { existing: Number(existing.amount_cents || 0), requested: Number(amountCents || 0) };
  }
  if (normalizeCurrency(existing.currency_code) !== normalizeCurrency(currencyCode)) {
    mismatches.currencyCode = {
      existing: normalizeCurrency(existing.currency_code),
      requested: normalizeCurrency(currencyCode),
    };
  }
  if (Object.keys(mismatches).length) {
    throw new AppError('Refund idempotency conflict', 409, 'wallet_refund_idempotency_conflict', { mismatches });
  }
}

async function findCreditRefundByIdempotencyKey(client, restaurantId, idempotencyKey) {
  const { rows } = await client.query(
    `SELECT * FROM food_credit_refunds
      WHERE restaurant_id = $1 AND idempotency_key = $2
      LIMIT 1`,
    [restaurantId, idempotencyKey]
  );
  return rows[0] || null;
}

// The Stripe leg reverses the customer's most recent card charge at this
// restaurant. Wallet credit itself was issued off-platform, so there is no
// original charge to reverse; a recent paid food_orders charge is the only
// card rail available to push money back. When none exists the leg fails
// closed and the wallet is left untouched.
async function attemptStripeCreditRefund({ client, restaurantId, customerId, amountCents, idempotencyKey }) {
  if (!stripe) {
    throw new StripeRefundLegError('stripe_not_configured', 'Card refunds are not configured for this restaurant');
  }
  const { rows } = await client.query(
    `SELECT id, stripe_payment_intent_id, metadata
       FROM food_orders
      WHERE restaurant_id = $1
        AND customer_id = $2
        AND stripe_payment_intent_id IS NOT NULL
        AND payment_status IN ('paid', 'partially_refunded')
      ORDER BY created_at DESC
      LIMIT 1`,
    [restaurantId, customerId]
  );
  const order = rows[0];
  if (!order) {
    throw new StripeRefundLegError(
      'no_stripe_payment_method_on_file',
      'No card payment on file for this customer at this restaurant'
    );
  }
  const metadata = (order.metadata && typeof order.metadata === 'object') ? order.metadata : {};
  const checkoutMeta = metadata.stripeCheckout || metadata.stripe_checkout || {};
  const connectedAccountId = checkoutMeta.connectedAccountId || null;
  const destinationCharge = checkoutMeta.destinationCharge === true;
  try {
    const refundParams = { payment_intent: order.stripe_payment_intent_id, amount: amountCents };
    if (destinationCharge && !connectedAccountId) {
      refundParams.reverse_transfer = true;
      refundParams.refund_application_fee = true;
    }
    const refund = await stripe.refunds.create(
      refundParams,
      {
        stripeAccount: (!destinationCharge && connectedAccountId) ? connectedAccountId : undefined,
        idempotencyKey: `food-credit-refund:${idempotencyKey}`,
      }
    );
    if (!refund || !refund.id) {
      throw new Error('Stripe returned an empty refund');
    }
    if (refund.status === 'failed' || refund.status === 'canceled' || refund.status === 'cancelled') {
      throw new Error(`Stripe refund came back ${refund.status}`);
    }
    if (Number(refund.amount) !== Number(amountCents)) {
      throw new Error('Stripe refund amount did not match the requested amount');
    }
    return refund;
  } catch (err) {
    if (err instanceof StripeRefundLegError) throw err;
    throw new StripeRefundLegError('stripe_refund_failed', err.message || 'The card refund could not be processed');
  }
}

exports.createCustomerWalletRefund = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const customer = await resolveCustomer(req.body);
    const amountCents = parsePositiveMoneyCents(req.body);
    const currencyCode = normalizeCurrency(req.body.currencyCode || req.body.currency_code || restaurant.currency_code);
    const idempotencyKey = normalizeString(req.body.idempotencyKey || req.body.idempotency_key, 120);
    if (!idempotencyKey) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        idempotencyKey: 'A client idempotency key is required',
      });
    }
    if (amountCents > FOOD_WALLET_REFUND_MAX_CENTS) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        amountCents: `Refund amount exceeds the maximum of ${FOOD_WALLET_REFUND_MAX_CENTS} cents`,
      });
    }
    const reason = normalizeString(req.body.reason, 500);
    const correlationId = normalizeString(
      req.body.correlationId || req.body.correlation_id || idempotencyKey,
      120
    );

    // Fast path: the same idempotency key with the same params replays the
    // existing row. A previously 'failed' row falls through so the operator
    // can retry the money movement with the same key.
    const preExisting = await findCreditRefundByIdempotencyKey(pool, restaurantId, idempotencyKey);
    if (preExisting && preExisting.status !== 'failed') {
      assertCreditRefundReplayMatches(preExisting, { customerId: customer.id, amountCents, currencyCode });
      return res.status(200).json({ refund: formatCreditRefund(preExisting), replayed: true });
    }

    const result = await withTransaction(pool, async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
        [`food-credit-refund:${restaurantId}:${idempotencyKey}`]
      );
      let refundRow = await findCreditRefundByIdempotencyKey(client, restaurantId, idempotencyKey);
      if (refundRow && refundRow.status !== 'failed') {
        assertCreditRefundReplayMatches(refundRow, { customerId: customer.id, amountCents, currencyCode });
        return { refundRow, replayed: true };
      }
      if (refundRow) {
        assertCreditRefundReplayMatches(refundRow, { customerId: customer.id, amountCents, currencyCode });
      }

      // Lock the wallet account first; every check below fails closed.
      const account = await loadWalletAccountForOperator(client, restaurantId, customer.id);
      if (account.status !== 'active') {
        throw new AppError('Restaurant credit wallet is not active', 409, 'wallet_inactive', {
          status: account.status,
        });
      }
      if (normalizeCurrency(account.currency_code) !== currencyCode) {
        throw new AppError('Wallet currency mismatch', 409, 'wallet_currency_mismatch', {
          expectedCurrencyCode: normalizeCurrency(account.currency_code),
          receivedCurrencyCode: currencyCode,
        });
      }
      const reservedCents = Number(account.reserved_cents || 0);
      const availableCents = Number(account.balance_cents || 0) - reservedCents;
      if (availableCents < amountCents) {
        throw new AppError('Insufficient restaurant wallet balance', 409, 'wallet_insufficient_funds', {
          balanceCents: String(account.balance_cents || 0),
          reservedCents: String(reservedCents),
          availableBalanceCents: String(Math.max(0, availableCents)),
          requestedCents: String(amountCents),
        });
      }

      // 30-day issuance rule: only credit issued within the window is
      // refundable, measured from the hash-chained wallet ledger. The rule is
      // approximate when the customer spent and re-topped-up inside the
      // window (old credit and new credit are fungible in the balance); the
      // configurable per-refund max is the backstop for that case.
      const { rows: issuedRows } = await client.query(
        `SELECT COALESCE(SUM(amount_cents), 0) AS issued_cents
           FROM food_customer_wallet_ledger
          WHERE account_id = $1
            AND entry_type = 'credit'
            AND created_at >= NOW() - make_interval(days => $2)`,
        [account.id, FOOD_WALLET_REFUND_WINDOW_DAYS]
      );
      const issuedCents = Number(issuedRows[0]?.issued_cents || 0);
      if (issuedCents < amountCents) {
        throw new AppError(
          `Only credit issued in the last ${FOOD_WALLET_REFUND_WINDOW_DAYS} days can be refunded`,
          409,
          'wallet_refund_outside_window',
          {
            issuedInWindowCents: String(issuedCents),
            requestedCents: String(amountCents),
            windowDays: FOOD_WALLET_REFUND_WINDOW_DAYS,
          }
        );
      }

      if (refundRow && refundRow.status === 'failed') {
        const { rows: [reopened] } = await client.query(
          `UPDATE food_credit_refunds
              SET status = 'pending', reason = $2, stripe_refund_id = NULL, updated_at = NOW()
            WHERE id = $1
            RETURNING *`,
          [refundRow.id, reason]
        );
        refundRow = reopened;
      } else {
        const { rows: [inserted] } = await client.query(
          `INSERT INTO food_credit_refunds
             (wallet_id, customer_id, restaurant_id, amount_cents, currency_code,
              status, reason, idempotency_key, initiated_by)
           VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,$8)
           RETURNING *`,
          [account.id, customer.id, restaurantId, amountCents, currencyCode, reason, idempotencyKey, req.user.id]
        );
        refundRow = inserted;
      }

      // Move the money under a savepoint: deduct the wallet, then attempt the
      // Stripe leg. If Stripe cannot complete, roll back to the savepoint so
      // the customer's balance is unchanged and persist the row as 'failed'.
      await client.query('SAVEPOINT food_credit_refund_money');
      const debitResult = await debitFoodWallet(client, {
        restaurantId,
        customerId: customer.id,
        currencyCode,
        amountCents,
        description: normalizeString(`Credit refund${reason ? `: ${reason}` : ''}`, 255)
          || 'Credit refund',
        referenceType: 'credit_refund',
        referenceId: `credit-refund:${refundRow.id}`,
        idempotencyKey: `credit-refund-debit:${idempotencyKey}`,
        createdByUserId: req.user.id,
        correlationId,
        actorType: 'restaurant_staff',
        metadata: {
          source: 'merchant_credit_refund',
          refundId: String(refundRow.id),
          restaurantName: restaurant.display_name,
          customerEmail: customer.email,
        },
      });

      let stripeFailure = null;
      let stripeRefund = null;
      try {
        stripeRefund = await attemptStripeCreditRefund({
          client,
          restaurantId,
          customerId: customer.id,
          amountCents,
          idempotencyKey,
        });
      } catch (err) {
        stripeFailure = err;
      }

      if (stripeFailure) {
        await client.query('ROLLBACK TO SAVEPOINT food_credit_refund_money');
        const failureMessage = normalizeString(stripeFailure.message, 500) || 'The card refund could not be processed';
        const { rows: [failed] } = await client.query(
          `UPDATE food_credit_refunds
              SET status = 'failed', reason = $2, updated_at = NOW()
            WHERE id = $1
            RETURNING *`,
          [refundRow.id, `${stripeFailure.reason}: ${failureMessage}`.slice(0, 500)]
        );
        await logFoodWalletOperatorAudit(client, {
          restaurantId,
          businessId: restaurant.business_id,
          walletAccountId: account.id,
          customerId: customer.id,
          operatorUserId: req.user.id,
          actionType: 'credit_refund_failed',
          amountCents,
          currencyCode,
          correlationId,
          requestIp: req.ip || null,
          metadata: {
            refundId: String(refundRow.id),
            failureReason: stripeFailure.reason,
            idempotencyKey,
            reason: reason || null,
            customerEmail: customer.email,
          },
        });
        return { refundRow: failed, replayed: false, stripeFailure };
      }

      const { rows: [processed] } = await client.query(
        `UPDATE food_credit_refunds
            SET status = 'processed', stripe_refund_id = $2, processed_at = NOW(), updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [refundRow.id, stripeRefund.id]
      );
      await client.query('RELEASE SAVEPOINT food_credit_refund_money');
      await logFoodWalletOperatorAudit(client, {
        restaurantId,
        businessId: restaurant.business_id,
        walletAccountId: account.id,
        customerId: customer.id,
        operatorUserId: req.user.id,
        actionType: 'credit_refund',
        amountCents,
        currencyCode,
        correlationId,
        requestIp: req.ip || null,
        metadata: {
          refundId: String(refundRow.id),
          stripeRefundId: stripeRefund.id,
          idempotencyKey,
          reason: reason || null,
          customerEmail: customer.email,
          restaurantName: restaurant.display_name,
        },
      });
      return { refundRow: processed, replayed: false, wallet: debitResult.account };
    }, 'food_wallet_credit_refund');

    if (result.replayed) {
      return res.status(200).json({ refund: formatCreditRefund(result.refundRow), replayed: true });
    }
    if (result.stripeFailure) {
      const failed = result.stripeFailure;
      const gatewayError = failed.reason === 'stripe_refund_failed';
      throw new AppError(
        gatewayError ? 'The card refund could not be processed' : failed.message,
        gatewayError ? 502 : 409,
        gatewayError ? 'stripe_refund_failed' : 'refund_no_payment_rail',
        {
          refundId: String(result.refundRow.id),
          failureReason: failed.reason,
        }
      );
    }
    res.status(201).json({
      refund: formatCreditRefund(result.refundRow),
      wallet: result.wallet
        ? {
            accountId: String(result.wallet.id),
            balanceCents: Number(result.wallet.balance_cents || 0),
            currencyCode: result.wallet.currency_code,
            status: result.wallet.status,
          }
        : null,
      replayed: false,
    });
  } catch (err) {
    // A cross-restaurant idempotency key collision (the key is globally
    // unique) surfaces as a conflict rather than a 500.
    if (err && err.code === '23505' && /food_credit_refunds/.test(String(err.constraint || err.message || ''))) {
      return next(new AppError('Refund idempotency key already used', 409, 'wallet_refund_idempotency_conflict'));
    }
    next(err);
  }
};

exports.listRestaurantWalletRefunds = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const allowed = new Set(['pending', 'processed', 'failed']);
    const requested = String(req.query.status || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const statuses = requested.length ? requested : [...allowed];
    if (statuses.some((status) => !allowed.has(status))) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'Status must be one of pending, processed, failed',
      });
    }
    const limit = parseLimit(req.query.limit, 50, 200);
    const { rows } = await pool.query(
      `SELECT r.*,
              ${contactRead.encrypted ? `NULLIF(TRIM(u.first_name || ' ' || u.last_name), '')` : `COALESCE(NULLIF(TRIM(u.first_name || ' ' || u.last_name), ''), u.email)`} AS customer_name,
              ${contactRead.projectJoined(CUSTOMER_CONTACT)}
         FROM food_credit_refunds r
         LEFT JOIN users u ON u.id = r.customer_id
        WHERE r.restaurant_id = $1
          AND r.status = ANY($2::text[])
        ORDER BY r.created_at DESC
        LIMIT $3`,
      [restaurantId, statuses, limit]
    );
    res.json({
      restaurant: { id: String(restaurant.id), name: restaurant.display_name },
      refunds: rows.map(hydrateWalletCustomer).map(formatCreditRefund),
    });
  } catch (err) {
    next(err);
  }
};

exports.listMyWalletRefunds = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    }
    const { rows } = await pool.query(
      `SELECT r.*,
              fr.display_name AS restaurant_name
         FROM food_credit_refunds r
         JOIN food_restaurants fr ON fr.id = r.restaurant_id
        WHERE r.restaurant_id = $1
          AND r.customer_id = $2
        ORDER BY r.created_at DESC
        LIMIT 100`,
      [restaurantId, req.user.id]
    );
    res.json({
      refunds: rows.map((row) => ({ ...formatCreditRefund(row), restaurantName: row.restaurant_name || null })),
    });
  } catch (err) {
    next(err);
  }
};

// Phase 5: customer-facing trial-cap pre-check. Lets the RequestCreditModal
// show the "at capacity" notice instead of payment instructions. Enforcement
// is authoritative on the request path (createMyWalletLoadRequest); this
// endpoint only informs the UI.
exports.getCreditCapacity = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows: restaurantRows } = await pool.query(
      `SELECT id FROM food_restaurants WHERE id = $1 AND status = 'active' LIMIT 1`,
      [restaurantId]
    );
    if (!restaurantRows[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const exposure = await getCreditExposure(restaurantId);
    res.json({
      at_capacity: exposure.at_capacity,
      outstanding_cents: exposure.outstanding_cents,
      cap_cents: exposure.cap_cents,
      trial_cap_applies: exposure.trial_cap_applies,
    });
  } catch (err) {
    next(err);
  }
};

// Phase 5: merchant exposure dashboard. Operator-only (owner/manager).
// Returns the trial-cap state plus the FIFO derisk queue (top 10 oldest
// balances) so the merchant can see what would be derisked first.
exports.getCreditExposure = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const exposure = await getCreditExposure(restaurantId);
    const fifoQueue = await getFifoQueue(restaurantId, { limit: 10 });
    res.json({
      restaurant_id: restaurantId,
      outstanding_cents: exposure.outstanding_cents,
      cap_cents: exposure.cap_cents,
      at_capacity: exposure.at_capacity,
      trial_cap_applies: exposure.trial_cap_applies,
      fifo_queue: fifoQueue.map((entry) => ({
        customer_id: entry.customer_id,
        customer_email: entry.customer_email,
        customer_name: entry.customer_name,
        balance_cents: entry.balance_cents,
        oldest_activity_at: entry.oldest_activity_at,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// Phase 5: FIFO derisking. Operator-only (owner/manager). Migrates oldest
// customer balances to OxSteed Credit until target_cents is covered. Each
// customer migrates atomically; failures are reported in `skipped` without
// aborting the run. Every migrated customer is written to the operator
// audit trail.
exports.deriskCredit = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    assertWalletOperator(restaurant);
    const rawTarget = req.body?.target_cents ?? req.body?.targetCents;
    const targetCents = Math.round(Number(rawTarget));
    if (!Number.isSafeInteger(targetCents) || targetCents <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        target_cents: 'Target must be a positive number of cents',
      });
    }
    const result = await deriskOldest({ restaurantId, targetCents, operatorId: req.user.id });
    await withTransaction(pool, async (client) => {
      for (const migration of result.migrations) {
        await logFoodWalletOperatorAudit(client, {
          restaurantId,
          businessId: restaurant.business_id,
          walletAccountId: migration.wallet_account_id || null,
          customerId: migration.customer_id,
          operatorUserId: req.user.id,
          actionType: 'credit_derisk',
          amountCents: migration.amount_cents,
          currencyCode: 'USD',
          correlationId: result.batch_id,
          requestIp: req.ip || null,
          metadata: {
            batchId: result.batch_id,
            skippedCount: result.skipped.length,
          },
        });
      }
    }, 'credit_derisk_audit');
    res.json({
      batch_id: result.batch_id,
      derisked_cents: result.derisked_cents,
      migrations: result.migrations.map((migration) => ({
        customer_id: migration.customer_id,
        amount_cents: migration.amount_cents,
      })),
      skipped: result.skipped,
    });
  } catch (err) {
    next(err);
  }
};

// Phase 4: shared with the credit-reserve controller, which enforces the
// same merchant-surface authorization (requireRestaurantAccess +
// assertWalletOperator) on the reserve purchase/balance/ledger endpoints.
exports.requireRestaurantAccess = requireRestaurantAccess;
exports.assertWalletOperator = assertWalletOperator;

// ── Phase 6: restaurant credit approvals (the revocation path) ──────────────
// Admins set a restaurant's platform approval to offer credit; customers and
// merchants are blocked from new credit while approval is not 'approved'
// (see revocationService.assertNewRestaurantCreditAllowed).

const CREDIT_APPROVAL_ADMIN_STATUSES = new Set(['approved', 'suspended', 'revoked']);

function formatCreditApprovalResponse(approvalRow, restaurant) {
  const approval = revocationService.formatApproval(approvalRow);
  return {
    ...approval,
    restaurantId: Number(restaurant.id),
    restaurantName: restaurant.display_name || null,
  };
}

const CREDIT_APPROVAL_MOVEMENT = 'restaurant_credit_approval';

/**
 * Owners whose identity gates a restaurant's credit approval: the
 * restaurant's own owner and the owner of its business. Same subjects the
 * credit-participant activation gate resolves for a restaurant participant.
 */
async function resolveRestaurantOwnerUserIds(client, restaurantId) {
  const { rows } = await client.query(
    `SELECT fr.owner_user_id, b.user_id AS business_owner_user_id
       FROM food_restaurants fr
       LEFT JOIN businesses b ON b.id = fr.business_id
      WHERE fr.id = $1`,
    [restaurantId]
  );
  const row = rows[0];
  if (!row) return [];
  return [...new Set([row.owner_user_id, row.business_owner_user_id].filter(Boolean).map(String))];
}

/**
 * R-3: a restaurant may only be approved to offer platform credit when
 * every owner has a fresh Didit verification (same rule as OxSteed Credit
 * participant activation). Fails closed when no owner can be resolved.
 */
async function assertRestaurantOwnersDiditVerified(client, restaurantId) {
  const { assertOwnersDiditVerified } = require('../services/oxsteedCreditParticipantService');
  const ownerUserIds = await resolveRestaurantOwnerUserIds(client, restaurantId);
  try {
    await assertOwnersDiditVerified(client, { ownerUserIds, participantId: `restaurant:${restaurantId}` });
  } catch (err) {
    if (err instanceof AppError && err.code === 'credit_participant_didit_required') {
      throw new AppError(
        'Owner identity verification (Didit) is required before this restaurant can be approved for credit',
        409,
        'credit_approval_didit_required',
        { restaurantId: String(restaurantId), unverifiedOwners: err.fields?.unverifiedOwners }
      );
    }
    if (err instanceof AppError && err.code === 'credit_participant_owner_required') {
      throw new AppError(
        'Cannot verify owner identity: no owner is linked to this restaurant',
        409,
        'credit_approval_owner_required',
        { restaurantId: String(restaurantId) }
      );
    }
    throw err;
  }
}

async function determineFundingPathAfterApproval(restaurantId) {
  // When newly approved, determine the funding path so the admin response
  // tells the restaurant exactly how to fund its reserve. Approval isn't
  // complete until funding_status flips to 'funded'. Failure here must not
  // break the approval itself; the merchant can fetch it via the
  // funding-path endpoint.
  // R-6: the owner hears about the approval regardless of the funding path.
  await require('../services/restaurantCreditOwnerNotices').notifyRestaurantOwner({
    restaurantId,
    event: 'credit_approved',
    referenceId: `approval-${Date.now()}`,
  });
  try {
    const fundingService = require('../services/restaurantCreditFundingService');
    const fundingPath = await fundingService.determineFundingPath({ restaurantId });
    await pool.query(
      `UPDATE restaurant_credit_approvals
          SET funding_method = $2, updated_at = NOW()
        WHERE restaurant_id = $1 AND funding_method IS NULL`,
      [restaurantId, fundingPath.method]
    );
    return fundingPath;
  } catch (fundingErr) {
    const logger = require('../utils/logger');
    logger.warn('funding path determination failed after approval', {
      restaurantId,
      error: fundingErr.message,
    });
    return null;
  }
}

/**
 * Write an 'approved' credit approval and its operator audit row on the
 * caller's transaction client. Only reachable as the dual-approval executor
 * (R-3); the route never calls it directly.
 */
async function writeRestaurantCreditApproved(client, { restaurantId, restaurant, actorUserId, requestIp, extraAuditMetadata = {} }) {
  // Re-approval clears the revoked/suspended state (and the grace
  // clock). Money already migrated stays migrated.
  const { rows } = await client.query(
    `INSERT INTO restaurant_credit_approvals
       (restaurant_id, status, approved_at, revoked_at, revocation_reason,
        grace_period_ends_at, updated_by_user_id, updated_at)
     VALUES ($1, 'approved', NOW(), NULL, NULL, NULL, $2, NOW())
     ON CONFLICT (restaurant_id) DO UPDATE
       SET status = 'approved',
           approved_at = NOW(),
           revoked_at = NULL,
           revocation_reason = NULL,
           grace_period_ends_at = NULL,
           updated_by_user_id = EXCLUDED.updated_by_user_id,
           updated_at = NOW()
     RETURNING *`,
    [restaurantId, actorUserId]
  );
  const approvalRow = rows[0];
  await logFoodWalletOperatorAudit(client, {
    restaurantId,
    businessId: restaurant.business_id,
    walletAccountId: null,
    customerId: null,
    operatorUserId: actorUserId,
    actionType: 'credit_approval_changed',
    amountCents: null,
    currencyCode: null,
    correlationId: `credit-approval:${restaurantId}:${Date.now()}`,
    requestIp: requestIp || null,
    metadata: {
      status: 'approved',
      reason: null,
      gracePeriodEndsAt: null,
      ...extraAuditMetadata,
    },
  });
  return approvalRow;
}

/**
 * Dual-approval executor for 'restaurant_credit_approval' (R-3). Runs
 * inside the decide transaction: the approval row, the operator audit row
 * and the money-approval flip commit or roll back together. Didit is
 * re-checked here, not trusted from the maker's request, so an owner whose
 * verification lapsed (or was never completed) between request and
 * approval fails closed and the request stays pending for a reject.
 */
async function executeRestaurantCreditApproval({ payload, approverId, requestedBy, client }) {
  const restaurantId = parsePositiveInt(payload?.restaurantId);
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const { rows: restaurantRows } = await client.query(
    `SELECT id, business_id, display_name FROM food_restaurants WHERE id = $1 LIMIT 1`,
    [restaurantId]
  );
  const restaurant = restaurantRows[0];
  if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  await assertRestaurantOwnersDiditVerified(client, restaurantId);
  const approvalRow = await writeRestaurantCreditApproved(client, {
    restaurantId,
    restaurant,
    actorUserId: approverId,
    requestIp: null,
    extraAuditMetadata: { requestedByAdminId: String(requestedBy || payload?.makerAdminId || ''), approvedByAdminId: String(approverId), dualApproved: true },
  });
  await logAdminAction({
    client,
    adminId: approverId,
    action: 'restaurant_credit_approval_dual_approved',
    targetType: 'restaurant_credit_approval',
    targetId: String(restaurantId),
    description: `Dual-approved credit approval for restaurant ${restaurantId} (requested by ${requestedBy || payload?.makerAdminId}, approved by ${approverId})`,
    before: { status: payload?.previousStatus || null },
    after: { status: 'approved', requested_by: requestedBy || payload?.makerAdminId || null, approved_by: approverId },
    throwOnError: true,
  });
  const result = { restaurantId, status: approvalRow.status };
  Object.defineProperty(result, 'afterCommit', {
    value: () => determineFundingPathAfterApproval(restaurantId),
  });
  return result;
}

exports.executeRestaurantCreditApproval = executeRestaurantCreditApproval;

exports.setRestaurantCreditApproval = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const status = (req.body?.status || '').toString().trim().toLowerCase();
    if (!CREDIT_APPROVAL_ADMIN_STATUSES.has(status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'status must be one of approved, suspended, revoked',
      });
    }
    const reason = normalizeString(req.body?.reason, 500);
    if ((status === 'revoked' || status === 'suspended') && !reason) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        reason: `A reason is required when setting status to ${status}`,
      });
    }
    const { rows: restaurantRows } = await pool.query(
      `SELECT id, business_id, display_name FROM food_restaurants WHERE id = $1 LIMIT 1`,
      [restaurantId]
    );
    const restaurant = restaurantRows[0];
    if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');

    if (status === 'approved') {
      // R-3: granting a restaurant platform credit exposes customer funds
      // to it, so it is never a single-admin action. Fail fast on Didit so
      // an ineligible restaurant never reaches the checker, then queue a
      // second-admin approval (always; forceQueue). The grant, the funding
      // path and the operator audit row are written by the executor only
      // when a DIFFERENT admin approves in Money Approvals.
      await assertRestaurantOwnersDiditVerified(pool, restaurantId);
      const current = await revocationService.getCreditApproval(pool, restaurantId);
      const referenceKey = `restaurant-credit-approval:${restaurantId}`;
      const decidedId = await getLatestDecidedApprovalId(CREDIT_APPROVAL_MOVEMENT, referenceKey);
      const suppliedKey = String(req.get?.('Idempotency-Key') || req.body?.idempotencyKey || '').trim();
      const gate = await requestMoneyMovementApproval({
        movementType: CREDIT_APPROVAL_MOVEMENT,
        forceQueue: true,
        referenceKey,
        // Approval moves no money; amount 1 is the queue placeholder (same
        // convention as fee_config_change). The UI renders no amount.
        amountCents: 1,
        currencyCode: 'USD',
        requestedBy: req.user.id,
        idempotencyKey: suppliedKey || `${referenceKey}:${decidedId}`,
        payload: {
          restaurantId,
          restaurantName: restaurant.display_name || null,
          previousStatus: current?.status || null,
          reason,
          makerAdminId: req.user.id,
        },
      });
      if (!gate.queued) {
        throw new AppError('Credit approval was not queued for dual approval', 500, 'credit_approval_not_queued');
      }
      if (!gate.replay) {
        await logAdminAction({
          adminId: req.user.id,
          action: 'restaurant_credit_approval_requested',
          targetType: 'restaurant_credit_approval',
          targetId: String(restaurantId),
          description: `Queued credit approval for restaurant ${restaurantId} for second-admin approval`,
          before: { status: current?.status || null },
          after: { status: 'pending_approval', approval_id: gate.approval?.id || null },
          req,
          throwOnError: true,
        });
      }
      return sendMoneyMovementGateResult(res, gate);
    }

    const approval = await withTransaction(pool, async (client) => {
      let approvalRow;
      if (status === 'revoked') {
        // Revocation starts the 30-day grace clock immediately and resets any
        // prior migration marker so the grace-period worker picks it up.
        const { rows } = await client.query(
          `INSERT INTO restaurant_credit_approvals
             (restaurant_id, status, revoked_at, revocation_reason,
              grace_period_ends_at, approved_at, migrated_at, updated_by_user_id, updated_at)
           VALUES ($1, 'revoked', NOW(), $2, NOW() + INTERVAL '30 days', NULL, NULL, $3, NOW())
           ON CONFLICT (restaurant_id) DO UPDATE
             SET status = 'revoked',
                 revoked_at = NOW(),
                 revocation_reason = EXCLUDED.revocation_reason,
                 grace_period_ends_at = NOW() + INTERVAL '30 days',
                 approved_at = NULL,
                 migrated_at = NULL,
                 updated_by_user_id = EXCLUDED.updated_by_user_id,
                 updated_at = NOW()
           RETURNING *`,
          [restaurantId, reason, req.user.id]
        );
        approvalRow = rows[0];
      } else {
        // Suspension is reversible: it blocks new credit but does not start
        // (or reset) the grace clock. It is a risk-reducing stop, so it
        // stays a single-admin action; lifting it (approved) is dual.
        const { rows } = await client.query(
          `INSERT INTO restaurant_credit_approvals
             (restaurant_id, status, revocation_reason, approved_at, updated_by_user_id, updated_at)
           VALUES ($1, 'suspended', $2, NULL, $3, NOW())
           ON CONFLICT (restaurant_id) DO UPDATE
             SET status = 'suspended',
                 revocation_reason = EXCLUDED.revocation_reason,
                 approved_at = NULL,
                 updated_by_user_id = EXCLUDED.updated_by_user_id,
                 updated_at = NOW()
           RETURNING *`,
          [restaurantId, reason, req.user.id]
        );
        approvalRow = rows[0];
      }

      await logFoodWalletOperatorAudit(client, {
        restaurantId,
        businessId: restaurant.business_id,
        walletAccountId: null,
        customerId: null,
        operatorUserId: req.user.id,
        actionType: 'credit_approval_changed',
        amountCents: null,
        currencyCode: null,
        correlationId: `credit-approval:${restaurantId}:${Date.now()}`,
        requestIp: req.ip || null,
        metadata: {
          status,
          reason: reason || null,
          gracePeriodEndsAt: approvalRow.grace_period_ends_at
            ? new Date(approvalRow.grace_period_ends_at).toISOString()
            : null,
        },
      });
      return approvalRow;
    }, 'food_credit_approval_update');

    await require('../services/restaurantCreditOwnerNotices').notifyRestaurantOwner({
      restaurantId,
      event: status === 'revoked' ? 'credit_revoked' : 'credit_suspended',
      referenceId: `${status}-${approval?.updated_at ? new Date(approval.updated_at).getTime() : Date.now()}`,
    });

    res.json({
      approval: formatCreditApprovalResponse(approval, restaurant),
      fundingPath: null,
    });
  } catch (err) {
    next(err);
  }
};

exports.getRestaurantCreditApproval = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const { rows: restaurantRows } = await pool.query(
      `SELECT id, display_name FROM food_restaurants WHERE id = $1 LIMIT 1`,
      [restaurantId]
    );
    if (!restaurantRows[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const approval = await revocationService.getCreditApproval(pool, restaurantId);
    res.json({ approval: formatCreditApprovalResponse(approval, restaurantRows[0]) });
  } catch (err) {
    next(err);
  }
};

// Merchant read model: every restaurant the signed-in operator can access,
// with its platform credit-approval status so they know where they stand.
exports.getMyRestaurantCreditApproval = async (req, res, next) => {
  try {
    const { rows: restaurants } = await pool.query(
      `SELECT fr.id, fr.display_name, fr.currency_code,
              CASE
                WHEN b.user_id = $1 OR fr.owner_user_id = $1 THEN 'owner'
                ELSE (
                  SELECT bm.role
                    FROM business_members bm
                   WHERE bm.business_id = fr.business_id
                     AND bm.member_id = $1
                     AND bm.status = 'active'
                   LIMIT 1
                )
              END AS effective_role
         FROM food_restaurants fr
         JOIN businesses b ON b.id = fr.business_id
        WHERE b.user_id = $1
           OR fr.owner_user_id = $1
           OR EXISTS (
             SELECT 1 FROM business_members bm
              WHERE bm.business_id = fr.business_id
                AND bm.member_id = $1
                AND bm.status = 'active'
           )
        ORDER BY fr.display_name ASC`,
      [req.user.id]
    );
    const restaurantIds = restaurants.map((row) => Number(row.id));
    let approvalsByRestaurant = {};
    if (restaurantIds.length) {
      const { rows: approvals } = await pool.query(
        `SELECT * FROM restaurant_credit_approvals WHERE restaurant_id = ANY($1::bigint[])`,
        [restaurantIds]
      );
      approvalsByRestaurant = Object.fromEntries(
        approvals.map((row) => [Number(row.restaurant_id), row])
      );
    }
    res.json({
      restaurants: restaurants.map((row) => ({
        ...revocationService.formatApproval(approvalsByRestaurant[Number(row.id)] || null),
        restaurantId: Number(row.id),
        restaurantName: row.display_name,
        currencyCode: row.currency_code,
        effectiveRole: row.effective_role,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// D-1572: customer uploads a private receipt for a manual load.
exports.uploadMyWalletLoadProof = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    const proof = await foodWalletProofService.uploadProof({
      restaurantId,
      customerId: req.user.id,
      file: req.file,
    });
    res.status(201).json({ proof });
  } catch (err) {
    next(err);
  }
};

// D-1572: restaurant staff open the receipt behind a load request.
exports.getCustomerWalletLoadRequestProof = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const requestId = parsePositiveInt(req.params.requestId);
    if (!restaurantId || !requestId) throw new AppError('Receipt not found', 404, 'proof_upload_not_found');
    const encryption=require('../security/foodWalletProofUploadEncryption');
    const content=req.query?.content==='1';
    if(content&&!encryption.READ_FOOD_WALLET_LOAD_PROOF)throw new AppError('Receipt not found',404,'proof_upload_not_found');
    const restaurant=await requireRestaurantAccess(req.user.id,restaurantId);
    assertWalletOperator(restaurant);
    // The route has already audited any platform-admin standing. Check the
    // current user role before using that request-context standing and again
    // after decryption. Subsequent scopeModel calls consume no cached gate row.
    const authorizeRelease=async()=>{
      const {rows:[actor]}=await pool.query('SELECT id,role,is_active,deleted_at FROM users WHERE id=$1',[req.user.id]);
      if(!actor||actor.deleted_at||actor.is_active!==true||actor.role!==req.user.role)throw new AppError('Receipt not found',404,'proof_upload_not_found');
      assertWalletOperator(await requireRestaurantAccess(req.user.id,restaurantId));
    };
    if(encryption.READ_FOOD_WALLET_LOAD_PROOF)await authorizeRelease();
    res.set('Cache-Control', 'no-store');
    const result=await foodWalletProofService.signedProofUrlForRequest({restaurantId,requestId,content,authorizeRelease});
    if(!result.stream)return res.json(result);
    const {stream,mimeType,fileName,sizeBytes}=result;
    res.set({'Content-Type':mimeType,'Content-Length':String(sizeBytes),
      'Content-Disposition':`attachment; filename="${String(fileName||'receipt').replace(/[^A-Za-z0-9._ -]/g,'_')}"`,
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
    if(req.aborted||res.destroyed){stream.destroy();return;}
    try{await require('node:stream/promises').pipeline(stream,res);}catch{res.destroy();}finally{stream.destroy();}
  } catch (err) {
    next(err);
  }
};
