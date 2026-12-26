'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { payoutDerivationJoinSql } = require('../services/jobPayoutState');
const { withTransaction } = require('../utils/transaction');

const PAYOUT_MINIMUM_CENTS = 1000;

const PAYMENT_REQUEST_EVENT_TYPES = new Set([
  'created',
  'proof_submitted',
  'confirmed',
  'cancelled',
  'expired',
  'note_added',
  'viewed',
]);

// Honest currency: a missing/invalid code is null, never an invented
// USD label (G4R2-B5 adjacent fallback).
function normalizeCurrency(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function normalizeAttachment(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const url = String(value.url || value.href || '').trim();
  if (!url) return null;
  return {
    url,
    key: value.key || null,
    name: value.name || value.filename || null,
    type: value.type || value.mimeType || null,
    sizeBytes: Number.isFinite(Number(value.sizeBytes ?? value.size_bytes ?? value.size)) ? Number(value.sizeBytes ?? value.size_bytes ?? value.size) : null,
  };
}

function serializePayoutRequest(row) {
  return {
    id: String(row.id),
    amountCents: Number(row.amount_cents || 0),
    currencyCode: normalizeCurrency(row.currency_code),
    payoutMethod: row.payout_method,
    status: row.status,
    note: row.note || null,
    externalPayoutId: row.external_payout_id || null,
    ledgerEntryId: row.ledger_entry_id ? String(row.ledger_entry_id) : null,
    requestedAt: toIso(row.requested_at),
    processedAt: toIso(row.processed_at),
    cancelledAt: toIso(row.cancelled_at),
    idempotencyKey: row.idempotency_key || null,
  };
}

function serializePaymentRequest(row) {
  const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
    ? row.metadata
    : {};
  const clientMetadata = metadata.clientMetadata && typeof metadata.clientMetadata === 'object' && !Array.isArray(metadata.clientMetadata)
    ? metadata.clientMetadata
    : {};
  const proofAttachment = normalizeAttachment(metadata.proofAttachment) || normalizeAttachment(clientMetadata.proofAttachment);
  const proofLink = metadata.proofLink || clientMetadata.proofLink || proofAttachment?.url || null;
  return {
    id: String(row.id),
    sourceType: row.source_type,
    sourceId: row.source_id || null,
    payerId: row.payer_id ? String(row.payer_id) : null,
    payeeId: row.payee_id ? String(row.payee_id) : null,
    businessId: row.business_id === null || row.business_id === undefined ? null : Number(row.business_id),
    amountCents: Number(row.amount_cents || 0),
    currencyCode: normalizeCurrency(row.currency_code),
    status: row.status,
    settlementMode: row.settlement_mode,
    externalProvider: row.external_provider || null,
    processorPaymentId: row.processor_payment_id || null,
    description: row.description || null,
    idempotencyKey: row.idempotency_key || null,
    expiresAt: toIso(row.expires_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    metadata,
    confirmationCode: metadata.confirmationCode || clientMetadata.confirmationCode || null,
    proofLink,
    proofAttachment,
    proofSubmittedAt: toIso(metadata.proofSubmittedAt),
    proofSubmittedByUserId: metadata.proofSubmittedByUserId ? String(metadata.proofSubmittedByUserId) : null,
    confirmationNote: metadata.confirmationNote || metadata.note || clientMetadata.confirmationNote || clientMetadata.note || null,
    marketplaceOrderId: metadata.marketplaceOrderId || null,
    // Outside money is recorded, never held or guaranteed; no
    // surface may render a guarantee badge for a manual record.
    guaranteeStatus: metadata.checkoutCart ? 'not_guaranteed' : null,
    paymentGuaranteed: metadata.checkoutCart ? false : null,
    promoCode: metadata.promoCode || null,
    promoDiscountCents: Number.isSafeInteger(Number(metadata.promoDiscountCents))
      ? Number(metadata.promoDiscountCents) : null,
    promoStatus: metadata.promoStatus || null,
    confirmedAt: toIso(metadata.confirmedAt),
    confirmedByUserId: metadata.confirmedByUserId ? String(metadata.confirmedByUserId) : null,
  };
}

function serializeServicePackage(row) {
  const services = Array.isArray(row.services) ? row.services : [];
  return {
    id: String(row.id),
    businessId: Number(row.business_id),
    name: row.name,
    description: row.description || null,
    serviceId: row.service_id ? String(row.service_id) : null,
    services,
    sessionCount: Number(row.total_sessions ?? row.session_count ?? 1),
    priceCents: Number(row.price_cents || 0),
    originalPriceCents: row.original_price_cents === null || row.original_price_cents === undefined ? null : Number(row.original_price_cents),
    validityDays: Number(row.validity_days ?? row.valid_days ?? 365),
    sortOrder: Number(row.sort_order || 0),
    isActive: row.is_active !== false,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

// G4R-B1 + G4R2-B1/B2: per-currency balances derived from rail
// settlement records (jobPayoutState amount splits), never summed
// across currencies under MAX(currency_code). A completed job already
// settled by Stripe/Credit/offline is paid and can never fund a manual
// payout request (double-pay guard); money still held on a rail is
// pending; a partial capture leaves only its residual earned; a
// refunded share is neither paid nor earned. Pending payout requests
// subtract from the available amount of their own currency only.
async function queryPayoutBalancesByCurrency(runner, userId) {
  const { rows } = await runner.query(
    `WITH job_earnings AS (
       SELECT pd.currency_code,
              COALESCE(SUM(pd.earned_cents), 0)::bigint AS earned_cents,
              COALESCE(SUM(pd.pending_cents), 0)::bigint AS job_pending_cents,
              COALESCE(SUM(pd.paid_cents), 0)::bigint AS paid_cents
         FROM jobs j
         ${payoutDerivationJoinSql('j', 'pd')}
        WHERE j.assigned_helper_id = $1
          AND j.status = 'completed'
          AND j.deleted_at IS NULL
        GROUP BY pd.currency_code
     ),
     request_totals AS (
       SELECT UPPER(currency_code) AS currency_code,
              COALESCE(SUM(amount_cents) FILTER (
                WHERE status IN ('pending', 'processing')), 0)::bigint
                AS requested_cents
         FROM main_app_payout_requests
        WHERE user_id = $1
        GROUP BY UPPER(currency_code)
     )
     SELECT COALESCE(je.currency_code, rt.currency_code) AS currency_code,
            COALESCE(je.earned_cents, 0)::bigint AS earned_cents,
            COALESCE(je.job_pending_cents, 0)::bigint AS job_pending_cents,
            COALESCE(je.paid_cents, 0)::bigint AS paid_cents,
            COALESCE(rt.requested_cents, 0)::bigint AS requested_cents,
            GREATEST(COALESCE(je.earned_cents, 0)
              - COALESCE(rt.requested_cents, 0), 0)::bigint AS available_cents
       FROM job_earnings je
       FULL OUTER JOIN request_totals rt
         ON rt.currency_code IS NOT DISTINCT FROM je.currency_code
      ORDER BY available_cents DESC, currency_code NULLS LAST`,
    [userId]
  );
  return rows;
}

async function getPayoutBalancesByCurrency(userId) {
  return queryPayoutBalancesByCurrency(pool, userId);
}

// Back-compatible single-row view: the currency with the most available
// (amounts are that currency's only, never a cross-currency sum), plus
// the full per-currency list under `currencies`.
async function getPayoutBalances(userId) {
  const currencies = await getPayoutBalancesByCurrency(userId);
  const primary = currencies[0] || {
    earned_cents: 0,
    job_pending_cents: 0,
    paid_cents: 0,
    requested_cents: 0,
    available_cents: 0,
    currency_code: null,
  };
  return { ...primary, currencies };
}

const PAYOUT_REQUEST_COLUMNS = `id, amount_cents, currency_code, payout_method,
  status, note, external_payout_id, ledger_entry_id, requested_at,
  processed_at, cancelled_at, idempotency_key`;

// G4R2-B1 guard leg: payout request creation is one transaction under a
// per-user lock (advisory lock plus the user row FOR UPDATE), so the
// per-currency balance check and the insert cannot race a concurrent
// request into over-committing the same available amount. The request
// currency must be a currency the helper actually earned in (never a
// face-value conversion); when the caller omits it, it is taken only
// when exactly one currency has available balance. A client
// idempotency key replays the original request instead of inserting a
// second one. No processor is built here and no money moves: the row
// stays pending for out-of-band settlement (Emile's parked call).
// Returns { request, replayed } or { error: { code, ... } }.
async function createPayoutRequestGuarded({
  userId, amountCents, currencyCode, payoutMethod, note, metadata,
  idempotencyKey,
}) {
  const requestedCurrency = currencyCode == null || currencyCode === ''
    ? null : normalizeCurrency(currencyCode);
  if (currencyCode != null && currencyCode !== '' && !requestedCurrency) {
    return { error: { code: 'payout_currency_invalid' } };
  }
  const key = idempotencyKey == null || idempotencyKey === ''
    ? null : String(idempotencyKey).slice(0, 160);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('main-app-payout-request:' || $1::text, 0))",
      [userId]
    );
    const { rows: userRows } = await client.query(
      'SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (!userRows[0]) {
      await client.query('ROLLBACK');
      return { error: { code: 'payout_user_not_found' } };
    }
    if (key) {
      const { rows: existing } = await client.query(
        `SELECT ${PAYOUT_REQUEST_COLUMNS} FROM main_app_payout_requests
          WHERE user_id = $1 AND idempotency_key = $2`,
        [userId, key]
      );
      if (existing[0]) {
        await client.query('COMMIT');
        return { request: existing[0], replayed: true };
      }
    }
    const balances = await queryPayoutBalancesByCurrency(client, userId);
    const withAvailable = balances.filter(
      (b) => b.currency_code && Number(b.available_cents) > 0);
    let balance = null;
    if (requestedCurrency) {
      balance = balances.find((b) => b.currency_code === requestedCurrency) || null;
      if (!balance) {
        await client.query('ROLLBACK');
        return {
          error: {
            code: 'payout_currency_mismatch',
            currencyCode: requestedCurrency,
            availableCents: 0,
            currencies: balances.map((b) => b.currency_code).filter(Boolean),
          },
        };
      }
    } else if (withAvailable.length === 1) {
      [balance] = withAvailable;
    } else if (withAvailable.length > 1) {
      await client.query('ROLLBACK');
      return {
        error: {
          code: 'payout_currency_required',
          currencies: withAvailable.map((b) => b.currency_code),
        },
      };
    } else {
      // No currency has available balance: report against the primary
      // row (or the unknown-currency row) so the caller can fail closed
      // with the honest available amount.
      balance = balances[0] || null;
      if (!balance || !balance.currency_code) {
        await client.query('ROLLBACK');
        return {
          error: {
            code: 'payout_currency_unknown',
            availableCents: Number(balance?.available_cents || 0),
          },
        };
      }
    }
    const availableCents = Number(balance.available_cents || 0);
    if (amountCents > availableCents) {
      await client.query('ROLLBACK');
      return {
        error: {
          code: 'insufficient_withdrawable_balance',
          currencyCode: balance.currency_code,
          availableCents,
          settledCents: Number(balance.paid_cents || 0),
          pendingCents: Number(balance.job_pending_cents || 0),
        },
      };
    }
    const { rows } = await client.query(
      `INSERT INTO main_app_payout_requests
         (user_id, amount_cents, currency_code, payout_method, status, note,
          metadata, idempotency_key)
       VALUES ($1, $2, $3, $4, 'pending', $5, $6::jsonb, $7)
       ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL
       DO UPDATE SET updated_at = main_app_payout_requests.updated_at
       RETURNING ${PAYOUT_REQUEST_COLUMNS}, (xmax = 0) AS was_inserted`,
      [
        userId,
        amountCents,
        balance.currency_code,
        payoutMethod || 'bank_transfer',
        note || null,
        JSON.stringify(metadata || {}),
        key,
      ]
    );
    await client.query('COMMIT');
    return { request: rows[0], replayed: rows[0]?.was_inserted === false };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function cancelPayoutRequest({ userId, requestId, reason }) {
  const { rows } = await pool.query(
    `UPDATE main_app_payout_requests
        SET status = 'cancelled',
            note = COALESCE($3, note),
            cancelled_at = NOW(),
            processed_at = COALESCE(processed_at, NOW()),
            updated_at = NOW()
      WHERE id = $1
        AND user_id = $2
        AND status IN ('pending', 'failed')
      RETURNING id, amount_cents, currency_code, payout_method, status, note,
                external_payout_id, ledger_entry_id, requested_at, processed_at, cancelled_at, idempotency_key`,
    [requestId, userId, reason || null]
  );
  return rows[0] || null;
}

async function createPaymentRequest({
  requesterId,
  payerId,
  payeeId,
  businessId,
  sourceType,
  sourceId,
  amountCents,
  currencyCode,
  description,
  settlementMode,
  externalProvider,
  idempotencyKey,
  metadata,
  onCreate = null,
  expiresAt = null,
}) {
  // D-2581: a caller composing money state with the record (the
  // manual-proof promo reserve) runs inside this transaction, so the
  // payment request and the reservation commit or roll back together.
  const run = async (runner) => {
  const { rows } = await runner.query(
    `INSERT INTO main_app_payment_requests
       (requester_id, payer_id, payee_id, business_id, source_type, source_id,
        amount_cents, currency_code, status, settlement_mode, external_provider,
        description, idempotency_key, metadata, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'requested', $9, $10, $11, $12, $13::jsonb, $14)
     ON CONFLICT (requester_id, idempotency_key)
     WHERE idempotency_key IS NOT NULL
     DO UPDATE SET updated_at = main_app_payment_requests.updated_at
     RETURNING id, source_type, source_id, payer_id, payee_id, business_id,
               amount_cents, currency_code, status, settlement_mode, external_provider,
               processor_payment_id, description, idempotency_key, expires_at, metadata,
               created_at, updated_at, (xmax = 0) AS was_inserted`,
    [
      requesterId,
      payerId || null,
      payeeId || null,
      businessId || null,
      sourceType,
      sourceId || null,
      amountCents,
      normalizeCurrency(currencyCode),
      settlementMode || 'external_pending',
      externalProvider || null,
      description || null,
      idempotencyKey || null,
      JSON.stringify(metadata || {}),
      expiresAt || null,
    ]
  );
  const row = rows[0];
  if (row && onCreate) await onCreate(runner, row);
  // Only log 'created' for genuine inserts, not idempotent replays.
  if (row && row.was_inserted !== false) {
    await auditPaymentRequestEvent({
      paymentRequestId: row.id,
      actorUserId: requesterId,
      eventType: 'created',
      details: {
        amount_cents: Number(row.amount_cents || 0),
        currency_code: normalizeCurrency(row.currency_code),
        settlement_mode: row.settlement_mode,
        external_provider: row.external_provider || null,
      },
    }, onCreate ? runner : null);
  }
  return row;
  };
  return onCreate ? withTransaction(pool, run, 'payment_request_create_composed') : run(pool);
}

async function listPaymentRequests(userId, limit) {
  const { rows } = await pool.query(
    `SELECT id, source_type, source_id, payer_id, payee_id, business_id,
            amount_cents, currency_code, status, settlement_mode, external_provider,
            processor_payment_id, description, idempotency_key, expires_at, metadata,
            created_at, updated_at
       FROM main_app_payment_requests
      WHERE requester_id = $1
         OR payer_id = $1
         OR payee_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [userId, limit]
  );
  return rows;
}

async function confirmPaymentRequest({
  requestId,
  userId,
  confirmationCode,
  proofLink,
  proofAttachment,
  note,
  onConfirm = null,
}) {
  const confirmationMetadata = {
    confirmedAt: new Date().toISOString(),
    confirmedByUserId: String(userId),
    ...(confirmationCode ? { confirmationCode } : {}),
    ...(proofLink ? { proofLink } : {}),
    ...(proofAttachment ? { proofAttachment } : {}),
    ...(note ? { confirmationNote: note } : {}),
  };

  const run = async (runner) => {
  const { rows } = await runner.query(
    `UPDATE main_app_payment_requests
        SET status = 'confirmed',
            metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
            updated_at = NOW()
      WHERE id = $1
        AND payee_id = $2
        AND status IN ('requested', 'viewed')
      RETURNING id, source_type, source_id, payer_id, payee_id, business_id,
                amount_cents, currency_code, status, settlement_mode, external_provider,
                processor_payment_id, description, idempotency_key, expires_at, metadata,
                created_at, updated_at`,
    [requestId, userId, JSON.stringify(confirmationMetadata)]
  );

  const row = rows[0] || null;
  if (row && onConfirm) await onConfirm(runner, row);
  if (row) {
    await auditPaymentRequestEvent({
      paymentRequestId: row.id,
      actorUserId: userId,
      eventType: 'confirmed',
      details: {},
    }, onConfirm ? runner : null);
  }

  return row;
  };
  return onConfirm ? withTransaction(pool, run, 'payment_request_confirm_composed') : run(pool);
}

// D-2581: cancelling a pending manual proof releases whatever the
// caller composed with it (the promo reserve) in the same
// transaction. Either participant may cancel while it is pending;
// a confirmed record can never be cancelled back.
async function cancelPaymentRequest({ requestId, userId, onCancel = null }) {
  const run = async (runner) => {
    const { rows } = await runner.query(
      `UPDATE main_app_payment_requests
          SET status = 'cancelled',
              metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
              updated_at = NOW()
        WHERE id = $1
          AND (payer_id = $2 OR payee_id = $2 OR requester_id = $2)
          AND status IN ('requested', 'viewed')
        RETURNING id, source_type, source_id, payer_id, payee_id, business_id,
                  amount_cents, currency_code, status, settlement_mode, external_provider,
                  processor_payment_id, description, idempotency_key, expires_at, metadata,
                  created_at, updated_at`,
      [requestId, userId, JSON.stringify({
        cancelledAt: new Date().toISOString(), cancelledByUserId: String(userId),
      })]
    );
    const row = rows[0] || null;
    if (row && onCancel) await onCancel(runner, row);
    if (row) {
      await auditPaymentRequestEvent({
        paymentRequestId: row.id, actorUserId: userId,
        eventType: 'cancelled', details: {},
      }, onCancel ? runner : null);
    }
    return row;
  };
  return onCancel ? withTransaction(pool, run, 'payment_request_cancel_composed') : run(pool);
}

async function submitPaymentProof({
  requestId,
  userId,
  proofLink,
  proofAttachment,
  confirmationCode,
  note,
}) {
  const proofMetadata = {
    proofSubmittedAt: new Date().toISOString(),
    proofSubmittedByUserId: String(userId),
    ...(proofLink ? { proofLink } : {}),
    ...(proofAttachment ? { proofAttachment } : {}),
    ...(confirmationCode ? { confirmationCode } : {}),
    ...(note ? { proofNote: note } : {}),
  };

  const { rows } = await pool.query(
    `UPDATE main_app_payment_requests
        SET metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
            updated_at = NOW()
      WHERE id = $1
        AND payer_id = $2
        AND status IN ('requested', 'viewed')
      RETURNING id, source_type, source_id, payer_id, payee_id, business_id,
                amount_cents, currency_code, status, settlement_mode, external_provider,
                processor_payment_id, description, idempotency_key, expires_at, metadata,
                created_at, updated_at`,
    [requestId, userId, JSON.stringify(proofMetadata)]
  );

  const row = rows[0] || null;
  if (row) {
    await auditPaymentRequestEvent({
      paymentRequestId: row.id,
      actorUserId: userId,
      eventType: 'proof_submitted',
      details: {},
    });
  }

  return row;
}

async function listPublicServicePackages({ businessId, serviceId, limit }) {
  const params = [];
  let where = 'WHERE p.is_active = TRUE';
  if (businessId) {
    params.push(businessId);
    where += ` AND p.business_id = $${params.length}`;
  }
  if (serviceId) {
    params.push(serviceId);
    where += ` AND (p.service_id::text = $${params.length} OR p.services @> jsonb_build_array(jsonb_build_object('serviceId', $${params.length}::text)))`;
  }
  params.push(limit);

  const { rows } = await pool.query(
    `SELECT p.id, p.business_id, p.name, p.description, p.service_id,
            COALESCE(p.services, '[]'::jsonb) AS services,
            COALESCE(p.total_sessions, p.session_count, 1) AS total_sessions,
            p.price_cents, p.original_price_cents,
            COALESCE(p.validity_days, p.valid_days, 365) AS validity_days,
            COALESCE(p.sort_order, 0) AS sort_order,
            p.is_active, p.created_at, p.updated_at
       FROM business_service_packages p
       JOIN businesses b ON b.id = p.business_id
       JOIN users owner ON owner.id = b.user_id
       ${where}
         AND b.deleted_at IS NULL
         AND b.is_active = TRUE
         AND b.is_listed = TRUE
         AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
         AND b.setup_status = 'active'
         AND b.business_kind = 'service'
         AND owner.deleted_at IS NULL
         AND owner.is_active = TRUE
         AND owner.email_verified = TRUE
         AND owner.onboarding_completed = TRUE
      ORDER BY COALESCE(p.sort_order, 0), p.price_cents, p.name
      LIMIT $${params.length}`,
    params
  );
  return rows;
}

/**
 * Audit logging must never break a payment operation: if the event write
 * fails (e.g. the audit table is not yet migrated), warn and continue.
 */
async function auditPaymentRequestEvent(args, runner = null) {
  try {
    await logPaymentRequestEvent(args, runner);
  } catch (err) {
    logger.warn('Failed to write payment request audit event', {
      paymentRequestId: args && args.paymentRequestId,
      eventType: args && args.eventType,
      error: err && err.message,
    });
  }
}

/**
 * Append an immutable audit event to a payment request's history.
 * The events table is protected by DB rules against UPDATE/DELETE.
 */
async function logPaymentRequestEvent({ paymentRequestId, actorUserId, eventType, details }, runner = null) {
  if (!PAYMENT_REQUEST_EVENT_TYPES.has(eventType)) {
    throw new Error(`Unsupported payment request event type: ${eventType}`);
  }
  const { rows } = await (runner || pool).query(
    `INSERT INTO main_app_payment_request_events
       (payment_request_id, actor_user_id, event_type, details)
     VALUES ($1, $2, $3, $4::jsonb)
     RETURNING id, payment_request_id, actor_user_id, event_type, details, created_at`,
    [paymentRequestId, actorUserId || null, eventType, JSON.stringify(details || {})]
  );
  return rows[0];
}

/**
 * Full audit history for a payment request, oldest first.
 * Actor names are display-only (first name + last initial, never email).
 */
async function getPaymentRequestEvents(paymentRequestId) {
  const { rows } = await pool.query(
    `SELECT e.id, e.payment_request_id, e.actor_user_id, e.event_type, e.details, e.created_at,
            u.first_name, u.last_name
       FROM main_app_payment_request_events e
       LEFT JOIN users u ON u.id = e.actor_user_id
      WHERE e.payment_request_id = $1
      ORDER BY e.created_at ASC, e.id ASC`,
    [paymentRequestId]
  );
  return rows.map((row) => {
    const firstName = String(row.first_name || '').trim();
    const lastInitial = String(row.last_name || '').trim().charAt(0);
    return {
      id: String(row.id),
      eventType: row.event_type,
      details: row.details && typeof row.details === 'object' ? row.details : {},
      createdAt: toIso(row.created_at),
      actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
      actorName: firstName ? (lastInitial ? `${firstName} ${lastInitial}.` : firstName) : null,
    };
  });
}

module.exports = {
  PAYOUT_MINIMUM_CENTS,
  PAYMENT_REQUEST_EVENT_TYPES,
  normalizeCurrency,
  serializePayoutRequest,
  serializePaymentRequest,
  submitPaymentProof,
  confirmPaymentRequest,
  cancelPaymentRequest,
  serializeServicePackage,
  getPayoutBalances,
  getPayoutBalancesByCurrency,
  createPayoutRequestGuarded,
  cancelPayoutRequest,
  createPaymentRequest,
  listPaymentRequests,
  logPaymentRequestEvent,
  getPaymentRequestEvents,
  listPublicServicePackages,
};
