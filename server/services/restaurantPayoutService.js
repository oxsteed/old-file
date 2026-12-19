'use strict';

/**
 * restaurantPayoutService.js — restaurant wallet-earnings payouts.
 *
 * Card revenue settles directly to the restaurant's Stripe Connect account
 * (destination charges), so OxSteed never holds it. This service moves the
 * wallet/credit slice: balances that accumulated as OxSteed's liability in
 * restaurant_sub_bank(restaurant_id, currency).
 *
 * Lifecycle: requested -> approved -> processing -> completed
 *                         \-> reversed (provider reversal)
 * The journal intent and the provider outbox row are committed before any
 * Stripe call. A worker owns the external call and webhooks are the authority
 * for completed/reversed provider state. This is intentionally asynchronous:
 * a database rollback can no longer hide an already-created transfer.
 */

const { AppError } = require('../middleware/errorHandler');
const pool = require('../db');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const {
  ensureAccount,
  postJournalTransaction,
  assertSupportedCreditCurrency,
  assertCreditRailEnabled,
} = require('./oxsteedCreditService');
const { ensureRestaurantSubBankAccount } = require('./oxsteedCreditSubBankService');
const { sendNotification } = require('./notificationService');
const { logAdminAction } = require('./auditService');
const { displayNamesForUserIds } = require('./statementSnapshotService');
const payoutRails = require('./payoutRails');

const stripe = process.env.STRIPE_SECRET_KEY
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;

const MIN_PAYOUT_CENTS = (() => {
  const parsed = Number.parseInt(process.env.RESTAURANT_PAYOUT_MIN_CENTS || '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1000; // $10 default
})();

const MAX_TRANSFER_ATTEMPTS = 12;
const TRANSFER_LEASE_SECONDS = 300;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function processorEnabled() {
  return process.env.PAYOUT_PROCESSOR_ENABLED === 'true' && !!stripe;
}

function payoutIdempotencyKey(payoutId) {
  return `restaurant-payout:${payoutId}`;
}

function payoutTransferIdempotencyKey(payoutId) {
  return `restaurant-payout-transfer:${payoutId}`;
}

function payoutReversalIdempotencyKey(payoutId) {
  return `restaurant-payout-reversal:${payoutId}`;
}

function transferPayload(payout) {
  return {
    amount: Number(payout.amount_cents),
    currency: String(payout.currency_code).toLowerCase(),
    destination: payout.stripe_account_id,
    description: `OxSteed wallet earnings payout - ${payout.restaurant_id}`,
    metadata: {
      restaurant_payout_id: String(payout.id),
      restaurant_id: String(payout.restaurant_id),
    },
  };
}

function providerTransferMatchesPayout(transfer, payout) {
  if (!transfer) return false;
  const amount = Number(transfer.amount);
  const amountMatches = Number.isSafeInteger(amount) && amount === Number(payout.amount_cents);
  const currencyMatches = typeof transfer.currency === 'string'
    && transfer.currency.trim().length > 0
    && String(transfer.currency).toUpperCase() === String(payout.currency_code).toUpperCase();
  const destination = typeof transfer.destination === 'string'
    ? transfer.destination
    : transfer.destination?.id;
  const destinationMatches = typeof destination === 'string'
    && destination.trim().length > 0
    && destination === payout.stripe_account_id;
  return amountMatches && currencyMatches && destinationMatches;
}

// Finding 2: the restaurant's CURRENT Connect account, read from
// restaurant_connect_accounts at the moment of the check. The payout row
// only snapshots the account at request time; that snapshot is never
// trusted for a transfer on its own.
async function getCurrentConnectAccountId(client, restaurantId) {
  const { rows } = await client.query(
    'SELECT stripe_account_id FROM restaurant_connect_accounts WHERE restaurant_id = $1',
    [restaurantId]
  );
  return rows[0]?.stripe_account_id || null;
}

/**
 * Read the payoutable wallet-earnings balance for a restaurant + currency:
 * the restaurant_sub_bank account balance on the central journal.
 */
async function getPayoutableBalance(client, restaurantId, currencyCode) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  const account = await ensureRestaurantSubBankAccount(client, {
    restaurantId,
    currencyCode: currency,
  });
  return {
    currencyCode: currency,
    balanceCents: Number(account.balance_cents || 0),
    accountId: account.id,
  };
}

async function requireRestaurantOwnership(client, userId, restaurantId) {
  const { rows } = await client.query(
    `SELECT fr.id, fr.display_name, fr.currency_code,
            -- Single Connect source of truth: restaurant_connect_accounts
            -- (one row per restaurant, migration 656; the UI onboards here).
            -- The legacy businesses.stripe_account_id fallback was removed:
            -- checkout, payouts, and top-ups all read this table now. A
            -- restaurant with no row fails closed below
            -- (payout_account_not_connected).
            rca.stripe_account_id AS stripe_account_id,
            COALESCE(rca.payouts_enabled, FALSE) AS stripe_payouts_enabled
       FROM food_restaurants fr
       JOIN businesses b ON b.id = fr.business_id
       LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
      WHERE fr.id = $1
        AND b.user_id = $2
        AND fr.status = 'active'
        AND b.is_active = TRUE
        AND b.deleted_at IS NULL`,
    [restaurantId, userId]
  );
  const row = rows[0];
  if (!row) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return row;
}

// G-18: payout standing for a restaurant actor. The owner always stands;
// a manager of the restaurant's business stands for reads and for
// drafting payout requests (never for executing them). Other staff do not.
async function resolvePayoutActor(client, userId, restaurantId) {
  const { rows } = await client.query(
    `SELECT fr.id, fr.display_name, fr.currency_code,
            rca.stripe_account_id AS stripe_account_id,
            COALESCE(rca.payouts_enabled, FALSE) AS stripe_payouts_enabled,
            b.user_id AS owner_id,
            bm.role AS member_role
       FROM food_restaurants fr
       JOIN businesses b ON b.id = fr.business_id
       LEFT JOIN restaurant_connect_accounts rca ON rca.restaurant_id = fr.id
       LEFT JOIN business_members bm
         ON bm.business_id = b.id AND bm.member_id = $2 AND bm.status = 'active'
      WHERE fr.id = $1
        AND fr.status = 'active'
        AND b.is_active = TRUE
        AND b.deleted_at IS NULL`,
    [restaurantId, userId]
  );
  const row = rows[0];
  if (!row) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const isOwner = String(row.owner_id) === String(userId);
  const isManager = row.member_role === 'manager';
  if (!isOwner && !isManager) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return { ...row, isOwner, isManager };
}

/**
 * Restaurant requests a payout of wallet earnings.
 *
 * Owners create a 'requested' payout, which enters the admin approval
 * queue. Managers create a 'draft' payout (initialStatus 'draft'): it
 * moves no money and reaches no admin until the owner confirms it
 * (confirmDraftPayout). Either way the requester must be the owner or a
 * manager, and the amount is checked against the current balance.
 */
async function requestPayout({ restaurantId, userId, amountCents, currencyCode, idempotencyKey, initialStatus }) {
  const amount = Number(amountCents);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError('Invalid payout amount', 400, 'validation_failed');
  }
  if (amount < MIN_PAYOUT_CENTS) {
    throw new AppError(
      `Minimum payout is ${MIN_PAYOUT_CENTS / 100}`,
      400,
      'payout_below_minimum'
    );
  }
  const key = String(idempotencyKey || '').trim().slice(0, 120);
  if (!key) throw new AppError('Idempotency key is required', 400, 'validation_failed');

  const payout = await withTransaction(pool, async (client) => {
    const restaurant = await resolvePayoutActor(client, userId, restaurantId);
    // A manager may only draft; an owner request goes straight to the
    // admin queue. Never let a caller self-promote a draft to requested.
    const status = restaurant.isOwner ? 'requested' : 'draft';
    if (initialStatus && initialStatus !== status) {
      throw new AppError('Only the restaurant owner can submit a payout for review', 403, 'forbidden');
    }
    const currency = assertSupportedCreditCurrency(currencyCode || restaurant.currency_code);
    if (!restaurant.stripe_account_id) {
      throw new AppError('Connect a Stripe payout account first', 400, 'payout_account_not_connected');
    }

    const { balanceCents } = await getPayoutableBalance(client, restaurantId, currency);
    if (amount > balanceCents) {
      throw new AppError('Payout exceeds available balance', 400, 'payout_exceeds_balance');
    }

    const { rows } = await client.query(
      `INSERT INTO restaurant_payouts
         (restaurant_id, currency_code, amount_cents, stripe_account_id,
          idempotency_key, requested_by, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (restaurant_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [restaurantId, currency, amount, restaurant.stripe_account_id, key, userId, status]
    );
    let created = rows[0];
    if (!created) {
      const { rows: existing } = await client.query(
        `SELECT * FROM restaurant_payouts WHERE restaurant_id = $1 AND idempotency_key = $2`,
        [restaurantId, key]
      );
      created = existing[0];
      if (!created) throw new AppError('Payout could not be created', 500, 'payout_create_failed');
      // Domain 8 #8: a replay must be an exact replay. Same key + a
      // different amount or currency fails closed instead of returning the
      // first payout as if it were the requested one.
      const mismatches = {};
      if (Number(created.amount_cents || 0) !== amount) {
        mismatches.amountCents = { existing: Number(created.amount_cents || 0), requested: amount };
      }
      if (created.currency_code && String(created.currency_code).toUpperCase() !== currency) {
        mismatches.currencyCode = { existing: created.currency_code, requested: currency };
      }
      if (Object.keys(mismatches).length) {
        throw new AppError('Payout idempotency conflict', 409, 'payout_idempotency_conflict', {
          payoutId: String(created.id),
          mismatches,
        });
      }
    }
    // Log the row's actual amount/currency, not the request: on a replay
    // the requested values were never written.
    logger.info('[RestaurantPayout] requested', {
      payoutId: created.id,
      restaurantId,
      amountCents: Number(created.amount_cents || 0),
      currency: created.currency_code || currency,
      replayed: !rows[0],
    });
    return created;
  }, 'restaurant_payout_request');

  // Review P2-3-F09: the owner heard nothing until the money landed or was
  // reversed. Notify on request too (idempotent per payout). A manager
  // draft notifies as a draft awaiting confirmation, not as a request.
  await notifyPayoutOwner(payout, payout.status === 'draft' ? 'payout_draft_created' : 'payout_requested');
  return payout;
}

/**
 * G-18: owner confirmation of a manager-drafted payout. A draft becomes
 * 'requested' and enters the admin approval queue; nothing else changes.
 * Only the restaurant owner confirms, and only a draft can be confirmed,
 * so a manager can never promote their own draft and an already-requested
 * payout cannot be re-confirmed into a second queue entry.
 */
async function confirmDraftPayout({ restaurantId, userId, payoutId }) {
  return withTransaction(pool, async (client) => {
    await requireRestaurantOwnership(client, userId, restaurantId);
    const { rows } = await client.query(
      `UPDATE restaurant_payouts
          SET status = 'requested', confirmed_by_user_id = $3, confirmed_at = NOW(),
              updated_at = NOW()
        WHERE id = $1 AND restaurant_id = $2 AND status = 'draft'
        RETURNING *`,
      [payoutId, restaurantId, userId]
    );
    if (!rows[0]) {
      const { rows: existing } = await client.query(
        'SELECT status FROM restaurant_payouts WHERE id = $1 AND restaurant_id = $2',
        [payoutId, restaurantId]
      );
      if (!existing[0]) throw new AppError('Payout not found', 404, 'payout_not_found');
      throw new AppError(`Payout is ${existing[0].status}, cannot confirm`, 409, 'payout_invalid_status');
    }
    logger.info('[RestaurantPayout] draft confirmed by owner', {
      payoutId, restaurantId, confirmedBy: userId,
    });
    return rows[0];
  }, 'restaurant_payout_confirm_draft');
}

async function listPayouts(client, { restaurantId, userId, status, limit = 50, offset = 0 }) {
  // G-18: managers read the payout list (and balance) too.
  await resolvePayoutActor(client, userId, restaurantId);
  const conditions = ['restaurant_id = $1'];
  const values = [restaurantId];
  if (status) {
    values.push(status);
    conditions.push(`status = $${values.length}`);
  }
  const boundedLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const boundedOffset = Math.max(0, Number(offset) || 0);
  const [{ rows }, { rows: countRows }] = await Promise.all([
    client.query(
      `SELECT * FROM restaurant_payouts
        WHERE ${conditions.join(' AND ')}
        ORDER BY created_at DESC
        LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, boundedLimit, boundedOffset]
    ),
    client.query(
      `SELECT COUNT(*)::int AS total FROM restaurant_payouts
        WHERE ${conditions.join(' AND ')}`,
      values
    ),
  ]);
  return { payouts: rows, total: countRows[0]?.total || 0, limit: boundedLimit, offset: boundedOffset };
}

async function getPayout(client, { restaurantId, userId, payoutId }) {
  // G14-B6: the owner panel had no way to see one payout. Same standing
  // as the list (owner or active manager via resolvePayoutActor); a
  // stranger and a payout from another restaurant are the same 404.
  await resolvePayoutActor(client, userId, restaurantId);
  if (!UUID_RE.test(String(payoutId || ''))) {
    throw new AppError('Payout not found', 404, 'payout_not_found');
  }
  const { rows } = await client.query(
    `SELECT * FROM restaurant_payouts WHERE id = $1 AND restaurant_id = $2`,
    [String(payoutId).toLowerCase(), restaurantId],
  );
  if (!rows[0]) throw new AppError('Payout not found', 404, 'payout_not_found');
  const payout = rows[0];
  // G14-N1: the detail panel showed the reviewer as a raw UUID. Resolve
  // reviewed_by to a display name the same way snapshot deciders are
  // resolved (G14-B5); reviewed_by stays the authority, and a reviewer
  // whose user row is gone reads as null so the client falls back to the
  // id instead of a name it cannot verify.
  let reviewedByName = null;
  if (payout.reviewed_by) {
    const namesById = await displayNamesForUserIds(client, [payout.reviewed_by]);
    reviewedByName = namesById.get(String(payout.reviewed_by)) || null;
  }
  return { ...payout, reviewed_by_name: reviewedByName };
}

async function approvePayout({ payoutId, adminUserId, reviewNote }) {
  if (!processorEnabled()) {
    throw new AppError('Payout processing is not enabled', 503, 'payout_processor_disabled');
  }

  const approved = await withTransaction(pool, async (client) => {
    // Money-flows audit: fiat payout initiation honors the credit-rail
    // kill switch like every other fiat path (2026-10-05 policy). Fail
    // closed while the rail is off or frozen.
    await assertCreditRailEnabled(client);
    const { rows } = await client.query(
      `SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE`,
      [payoutId]
    );
    const payout = rows[0];
    if (!payout) throw new AppError('Payout not found', 404, 'payout_not_found');
    if (payout.status !== 'requested') {
      throw new AppError(`Payout is ${payout.status}, cannot approve`, 409, 'payout_invalid_status');
    }
    // Finding 2: revalidate the CURRENT Connect account at approve time.
    // A transfer must never go to a deleted or replaced account. On a
    // mismatch the payout stays 'requested' (no journal, no transfer) so
    // an admin can reject it and the merchant can re-request against the
    // current account; disconnect fails requested rows outright.
    const currentAccountId = await getCurrentConnectAccountId(client, payout.restaurant_id);
    if (!currentAccountId || currentAccountId !== payout.stripe_account_id) {
      throw new AppError(
        'The restaurant payout account changed since this payout was requested; reject it and ask the restaurant to request again',
        409,
        'payout_destination_changed'
      );
    }

    // Re-validate the balance at execution time: earnings may have moved
    // since the request (refunds, new orders).
    const { balanceCents } = await getPayoutableBalance(
      client,
      payout.restaurant_id,
      payout.currency_code
    );
    if (payout.amount_cents > balanceCents) {
      await client.query(
        `UPDATE restaurant_payouts
            SET status = 'failed', failure_reason = 'insufficient balance at execution',
                reviewed_by = $2, reviewed_at = NOW(), review_note = $3,
                funds_settled = FALSE, updated_at = NOW()
          WHERE id = $1`,
        [payout.id, adminUserId, reviewNote || null]
      );
      // Notifications audit item 3: the failed status must be durable
      // before the owner is told about it. Throwing here would roll the
      // UPDATE back (the payout would stay 'requested' while the owner
      // was told it failed), so return a sentinel and let the caller
      // notify after this transaction commits, then raise.
      return { __insufficientBalance: true, payout };
    }

    // Commit the liability movement before asking Stripe to move money. The
    // outbox row is in the same transaction, so a worker can safely retry the
    // provider call after a crash without creating an unjournaled transfer.
    const subBank = await ensureRestaurantSubBankAccount(client, {
      restaurantId: payout.restaurant_id,
      currencyCode: payout.currency_code,
    });
    const treasury = await ensureAccount(client, {
      accountType: 'platform_treasury',
      currencyCode: payout.currency_code,
    });
    const journal = await postJournalTransaction(client, {
      transactionType: 'sub_bank_payout',
      debitAccountId: subBank.id,
      creditAccountId: treasury.id,
      amountCents: payout.amount_cents,
      currencyCode: payout.currency_code,
      idempotencyKey: payoutIdempotencyKey(payout.id),
      referenceType: 'restaurant_payout',
      referenceId: String(payout.id),
      reason: `Wallet earnings payout to restaurant ${payout.restaurant_id}`,
      metadata: {
        payout_id: String(payout.id),
        stripe_account_id: payout.stripe_account_id,
        provider_state: 'pending',
      },
    });

    await client.query(
      `UPDATE restaurant_payouts
          SET status = 'approved', reviewed_by = $2, reviewed_at = NOW(),
              review_note = $3, ledger_transaction_id = $4,
              failure_reason = NULL, updated_at = NOW()
        WHERE id = $1`,
      [payout.id, adminUserId, reviewNote || null, journal.transaction.id]
    );
    // P3-11-F06: the controller header promises an audit trail keyed on
    // admin identity for approve/reject. Fail closed: logAdminAction throws
    // when given the transaction client, so a dropped audit row rolls the
    // approval back instead of leaving an unaudited payout.
    await logAdminAction({
      client,
      adminId: adminUserId,
      action: 'approve_restaurant_payout',
      targetType: 'restaurant_payout',
      targetId: String(payout.id),
      description: `Admin approved restaurant wallet payout of ${payout.amount_cents} ${payout.currency_code}`,
      before: { status: 'requested', amount_cents: payout.amount_cents, currency_code: payout.currency_code },
      after: {
        status: 'approved',
        amount_cents: payout.amount_cents,
        currency_code: payout.currency_code,
        ledger_transaction_id: journal.transaction.id,
        review_note: reviewNote || null,
      },
    });
    await client.query(
      `INSERT INTO restaurant_payout_outbox (payout_id, available_at)
       VALUES ($1, NOW())
       ON CONFLICT (payout_id) DO UPDATE
         SET status = CASE WHEN restaurant_payout_outbox.status = 'attention' THEN 'pending' ELSE restaurant_payout_outbox.status END,
             available_at = LEAST(restaurant_payout_outbox.available_at, NOW()),
             updated_at = NOW()`,
      [payout.id]
    );

    logger.info('[RestaurantPayout] approved and queued', {
      payoutId: payout.id,
      restaurantId: payout.restaurant_id,
      journalTransactionId: journal.transaction.id,
    });

    const { rows: done } = await client.query(
      `SELECT * FROM restaurant_payouts WHERE id = $1`,
      [payout.id]
    );
    return done[0];
  }, 'restaurant_payout_approve');

  // Review P2-3-F09: notify the owner when their payout is approved.
  // Notifications audit item 3: an insufficient-balance failure is
  // committed by the transaction above (sentinel return), so the owner
  // is told only once the 'failed' status is durable.
  if (approved?.__insufficientBalance) {
    await notifyPayoutOwner(approved.payout, 'payout_failed', {
      failure_reason: 'insufficient balance at execution',
    });
    throw new AppError('Insufficient balance at execution', 409, 'payout_insufficient_balance');
  }
  await notifyPayoutOwner(approved, 'payout_approved');
  return approved;
}

async function claimNextTransferOutbox() {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT o.*, p.restaurant_id, p.currency_code, p.amount_cents,
              p.stripe_account_id, p.stripe_transfer_id, p.ledger_transaction_id,
              p.status AS payout_status
         FROM restaurant_payout_outbox o
         JOIN restaurant_payouts p ON p.id = o.payout_id
        WHERE (
          o.status = 'pending' AND o.available_at <= NOW()
        ) OR (
          o.status = 'processing' AND o.locked_at <= NOW() - ($1::int * INTERVAL '1 second')
        )
        ORDER BY o.available_at ASC, o.created_at ASC
        FOR UPDATE OF o SKIP LOCKED
        LIMIT 1`,
      [TRANSFER_LEASE_SECONDS]
    );
    const item = rows[0];
    if (!item) return null;
    const leaseToken = require('crypto').randomUUID();
    const { rows: claimed } = await client.query(
      `UPDATE restaurant_payout_outbox
          SET status = 'processing', attempts = attempts + 1,
              locked_at = NOW(), lease_token = $2, updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [item.id, leaseToken]
    );
    return claimed[0] ? { ...item, ...claimed[0] } : null;
  }, 'restaurant_payout_outbox_claim');
}

async function updateTransferOutbox(payoutId, leaseToken, update) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE restaurant_payout_outbox
          SET status = $3, available_at = COALESCE($4, available_at),
              locked_at = NULL, lease_token = NULL, last_error = $5,
              updated_at = NOW()
        WHERE payout_id = $1 AND lease_token = $2
        RETURNING *`,
      [payoutId, leaseToken, update.status, update.availableAt || null, update.error || null]
    );
    return rows[0] || null;
  }, 'restaurant_payout_outbox_update');
}

async function processNextTransfer() {
  if (!processorEnabled()) return { skipped: true, reason: 'processor_disabled' };
  // G7-1: the credit rail is the kill switch for money movement. Approval
  // asserted it, but the rail can be killed or frozen between approval and
  // the drain; a worker that only checks the processor would still send
  // the money to Stripe (repeat of Nov 7 money-audit #10, restaurant
  // half). Fail closed before claiming any row: a skipped drain leaves
  // the outbox row pending, so it pays automatically once the rail is
  // restored. No row is claimed and no lease is taken.
  try {
    await assertCreditRailEnabled(pool);
  } catch (error) {
    logger.warn('[RestaurantPayout] credit rail unavailable; transfer withheld', {
      reason: error.code || 'credit_rail_suspended',
    });
    return { skipped: true, reason: error.code || 'credit_rail_suspended' };
  }
  const outbox = await claimNextTransferOutbox();
  if (!outbox) return { processed: false };

  const payout = outbox;
  if (!['approved', 'processing'].includes(payout.payout_status)) {
    await updateTransferOutbox(payout.payout_id, outbox.lease_token, { status: 'completed' });
    return { processed: true, skipped: true, payoutId: payout.payout_id };
  }
  // An outbox row without the journal intent is not safe to send. This can
  // only be a legacy or manually-corrupted record; preserve it for an
  // operator instead of recreating the old Stripe-before-ledger failure.
  if (!payout.ledger_transaction_id) {
    await withTransaction(pool, async (client) => {
      await client.query(
        `UPDATE restaurant_payout_outbox
            SET status = 'attention', locked_at = NULL, lease_token = NULL,
                last_error = $2, updated_at = NOW()
          WHERE payout_id = $1 AND lease_token = $3`,
        [payout.payout_id, 'missing payout journal intent; manual reconciliation required', outbox.lease_token]
      );
    }, 'restaurant_payout_outbox_missing_journal');
    logger.error('[RestaurantPayout] refusing transfer without journal intent', { payoutId: payout.payout_id });
    return { processed: true, payoutId: payout.payout_id, attention: true, reason: 'missing_journal_intent' };
  }

  try {
    // Double-pay guard: check the funds_settled flag before creating a transfer.
    // This is independent of the Stripe idempotency key (which expires after
    // 24h). If funds already left our account, do not create another transfer.
    //
    // Fail closed: if the guard query itself errors (e.g. a transient DB
    // blip), the transfer is withheld and this catch reschedules the outbox
    // row with backoff. Proceeding here would risk a duplicate transfer in
    // exactly the post-24h retry window this guard exists for, where the
    // expired idempotency key is no fallback.
    let settledCheck;
    try {
      settledCheck = await pool.query(
        `SELECT funds_settled FROM restaurant_payouts WHERE id = $1`,
        [payout.payout_id]
      );
    } catch (err) {
      throw new AppError(
        'Payout settlement guard unavailable; transfer withheld for retry',
        503,
        'payout_settlement_guard_unavailable'
      );
    }
    if (settledCheck.rows[0]?.funds_settled === true) {
      logger.warn('[RestaurantPayout] skipping transfer: funds already settled', {
        payoutId: payout.payout_id,
      });
      await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE restaurant_payout_outbox
              SET status = 'completed', locked_at = NULL, lease_token = NULL,
                  last_error = NULL, updated_at = NOW()
            WHERE payout_id = $1 AND lease_token = $2`,
          [payout.payout_id, outbox.lease_token]
        );
      }, 'restaurant_payout_already_settled');
      return { processed: true, payoutId: payout.payout_id, skipped: true, reason: 'already_settled' };
    }

    // Finding 2, worker claim: revalidate the destination a second time,
    // because the account can change between approval and the worker's
    // Stripe call. On a mismatch the transfer is withheld, the payout is
    // parked in 'processing' with a failure reason, and the outbox goes
    // to 'attention' so no retry can send money to the old account. An
    // admin fails it back to a re-requestable state (finding 5), which
    // reverses the approval journal; the money is never sent blind.
    {
      const { rows: currentRows } = await pool.query(
        'SELECT stripe_account_id FROM restaurant_connect_accounts WHERE restaurant_id = $1',
        [payout.restaurant_id]
      );
      const currentAccountId = currentRows[0]?.stripe_account_id || null;
      if (!currentAccountId || currentAccountId !== payout.stripe_account_id) {
        const reason = 'Payout destination changed since approval; transfer withheld';
        await withTransaction(pool, async (client) => {
          await client.query(
            `UPDATE restaurant_payouts
                SET status = 'processing', failure_reason = $2, updated_at = NOW()
              WHERE id = $1`,
            [payout.payout_id, reason]
          );
          await client.query(
            `UPDATE restaurant_payout_outbox
                SET status = 'attention', locked_at = NULL, lease_token = NULL,
                    last_error = $2, updated_at = NOW()
              WHERE payout_id = $1 AND lease_token = $3`,
            [payout.payout_id, reason, outbox.lease_token]
          );
        }, 'restaurant_payout_destination_changed');
        logger.error('[RestaurantPayout] destination changed; transfer withheld', { payoutId: payout.payout_id });
        return { processed: true, payoutId: payout.payout_id, attention: true, reason: 'payout_destination_changed' };
      }
    }

    // G7-1: re-assert the rail immediately before the provider call, so a
    // kill/freeze that lands after the top-of-drain check (between claim
    // and transfer) still withholds the money. A throw here flows through
    // the retry path below: backoff, a visible failure reason, and
    // 'attention' once attempts are exhausted.
    await assertCreditRailEnabled(pool);

    // Through the payout rail registry. A malformed provider response
    // with no durable transfer identity is refused there, so the
    // outbox is never acknowledged and the payout is never marked
    // provider-created without an id for webhook reconciliation.
    const payload = transferPayload({ ...payout, id: payout.payout_id });
    const transfer = await payoutRails.executeTransfer({
      purpose: 'restaurant_payout',
      stripe,
      amountMinor: payload.amount,
      currency: payload.currency,
      destinationAccountId: payload.destination,
      description: payload.description,
      metadata: payload.metadata,
      idempotencyKey: payoutTransferIdempotencyKey(payout.payout_id),
      referenceError: { message: 'Stripe payout transfer did not return an id', status: 503, code: 'payout_transfer_reference_missing' },
    });
    await withTransaction(pool, async (client) => {
      await client.query(
        `UPDATE restaurant_payouts
            SET status = 'processing', stripe_transfer_id = COALESCE(stripe_transfer_id, $2),
                provider_status = 'created', stripe_transfer_created_at = COALESCE(stripe_transfer_created_at, NOW()),
                transfer_attempts = $3, last_transfer_attempt_at = NOW(),
                next_transfer_attempt_at = NULL, failure_reason = NULL, updated_at = NOW()
          WHERE id = $1 AND status IN ('approved', 'processing')`,
        [payout.payout_id, transfer.id, Number(outbox.attempts) || 1]
      );
      await client.query(
        `UPDATE restaurant_payout_outbox
            SET status = 'completed', locked_at = NULL, lease_token = NULL,
                last_error = NULL, updated_at = NOW()
          WHERE payout_id = $1 AND lease_token = $2`,
        [payout.payout_id, outbox.lease_token]
      );
    }, 'restaurant_payout_transfer_created');
    logger.info('[RestaurantPayout] Stripe transfer created; awaiting webhook', {
      payoutId: payout.payout_id,
      transferId: transfer.id,
    });
    return { processed: true, payoutId: payout.payout_id, transferId: transfer.id, awaitingWebhook: true };
  } catch (error) {
    const attempts = Number(outbox.attempts) || 1;
    const attention = attempts >= MAX_TRANSFER_ATTEMPTS;
    const backoffSeconds = Math.min(3600, 30 * (2 ** Math.min(attempts - 1, 7)));
    const availableAt = new Date(Date.now() + backoffSeconds * 1000).toISOString();
    await withTransaction(pool, async (client) => {
      await client.query(
        `UPDATE restaurant_payouts
            SET status = 'processing', transfer_attempts = $2,
                last_transfer_attempt_at = NOW(), next_transfer_attempt_at = $3,
                failure_reason = $4, updated_at = NOW()
          WHERE id = $1 AND status IN ('approved', 'processing')`,
        [payout.payout_id, attempts, availableAt,
          `stripe_transfer_attempt_failed: ${String(error.message || error).slice(0, 500)}`]
      );
      await client.query(
        `UPDATE restaurant_payout_outbox
            SET status = $3, available_at = $4, locked_at = NULL, lease_token = NULL,
                last_error = $5, updated_at = NOW()
          WHERE payout_id = $1 AND lease_token = $2`,
        [payout.payout_id, outbox.lease_token, attention ? 'attention' : 'pending', availableAt,
          String(error.message || error).slice(0, 1000)]
      );
    }, 'restaurant_payout_transfer_retry');
    logger.error('[RestaurantPayout] Stripe transfer attempt failed', {
      payoutId: payout.payout_id,
      attempts,
      attention,
      error: error.message,
    });
    // Notifications audit item 3: retries are exhausted (outbox parked
    // in 'attention'), so the owner is told the payout failed. Retriable
    // failures (attention false) stay silent: the next attempt may still
    // succeed, and a failure notice would be wrong. The outbox row's id
    // is payout_id, not id, so normalize before notifying.
    if (attention) {
      await notifyPayoutOwner({ ...payout, id: payout.payout_id }, 'payout_failed', {
        failure_reason: `stripe_transfer_attempt_failed: ${String(error.message || error).slice(0, 500)}`,
        attempts,
      });
    }
    return { processed: true, payoutId: payout.payout_id, attention, error: error.message };
  }
}

async function notifyPayoutOwner(payout, type, extra = {}) {
  try {
    const { rows } = await pool.query(
      `SELECT b.user_id FROM food_restaurants fr
        JOIN businesses b ON b.id = fr.business_id
       WHERE fr.id = $1`,
      [payout.restaurant_id]
    );
    const ownerId = rows[0]?.user_id;
    if (!ownerId) return;
    await sendNotification({
      userId: ownerId,
      type,
      data: {
        payout_id: String(payout.id),
        restaurant_id: String(payout.restaurant_id),
        amount_cents: payout.amount_cents,
        currency_code: payout.currency_code,
        ...extra,
      },
      action_url: '/food/merchant',
      idempotencyKey: `restaurant-payout:${type}:${payout.id}`,
    });
  } catch (error) {
    logger.warn('[RestaurantPayout] notification failed', { payoutId: payout.id, type, error: error.message });
  }
}

async function applyTransferWebhookEvent({ eventType, transfer }) {
  const payoutId = transfer?.metadata?.restaurant_payout_id;
  if (!payoutId || !transfer?.id) return { handled: false };

  let result = null;
  await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE`,
      [payoutId]
    );
    const payout = rows[0];
    if (!payout) return;
    if ((payout.stripe_transfer_id && payout.stripe_transfer_id !== transfer.id)
        || !providerTransferMatchesPayout(transfer, payout)) {
      throw new AppError('Stripe payout transfer does not match the approved payout', 409, 'payout_transfer_mismatch');
    }

    if (eventType === 'transfer.reversed') {
      let reversalId = payout.reversal_ledger_transaction_id;
      if (!reversalId) {
        const subBank = await ensureRestaurantSubBankAccount(client, {
          restaurantId: payout.restaurant_id,
          currencyCode: payout.currency_code,
        });
        const treasury = await ensureAccount(client, {
          accountType: 'platform_treasury',
          currencyCode: payout.currency_code,
        });
        const reversal = await postJournalTransaction(client, {
          transactionType: 'sub_bank_payout_reversal',
          debitAccountId: treasury.id,
          creditAccountId: subBank.id,
          amountCents: payout.amount_cents,
          currencyCode: payout.currency_code,
          idempotencyKey: payoutReversalIdempotencyKey(payout.id),
          referenceType: 'restaurant_payout_reversal',
          referenceId: String(payout.id),
          reason: `Stripe reversed restaurant payout ${payout.id}`,
          metadata: { payout_id: String(payout.id), stripe_transfer_id: transfer.id },
        });
        reversalId = reversal.transaction.id;
      }
      await client.query(
        `UPDATE restaurant_payouts
            SET status = 'reversed', stripe_transfer_id = COALESCE(stripe_transfer_id, $2),
                provider_status = 'reversed', provider_event_at = NOW(),
                reversal_ledger_transaction_id = $3, completed_at = COALESCE(completed_at, NOW()),
                failure_reason = 'Stripe reversed the payout transfer', updated_at = NOW()
          WHERE id = $1`,
        [payout.id, transfer.id, reversalId]
      );
      await client.query(
        `UPDATE restaurant_payout_outbox SET status = 'completed', locked_at = NULL, lease_token = NULL, updated_at = NOW()
          WHERE payout_id = $1`, [payout.id]
      );
      result = { payout, status: 'reversed', transferId: transfer.id };
      return;
    }

    const transitioned = payout.status !== 'completed';
    // funds_settled is set ONLY here: Stripe has confirmed the transfer.
    // No other code path sets this flag.
    await client.query(
      `UPDATE restaurant_payouts
          SET status = 'completed', stripe_transfer_id = COALESCE(stripe_transfer_id, $2),
              provider_status = $3, provider_event_at = NOW(),
              completed_at = COALESCE(completed_at, NOW()), failure_reason = NULL,
              funds_settled = TRUE, updated_at = NOW()
        WHERE id = $1`,
      [payout.id, transfer.id, eventType]
    );
    await client.query(
      `UPDATE restaurant_payout_outbox SET status = 'completed', locked_at = NULL, lease_token = NULL, updated_at = NOW()
        WHERE payout_id = $1`, [payout.id]
    );
    result = { payout, status: 'completed', transferId: transfer.id, transitioned };
  }, 'restaurant_payout_transfer_webhook');

  if (result?.status === 'completed' && result.transitioned) {
    await notifyPayoutOwner(result.payout, 'payout_deposited', { stripe_transfer_id: result.transferId });
  } else if (result?.status === 'reversed') {
    await notifyPayoutOwner(result.payout, 'payout_reversed', { stripe_transfer_id: result.transferId });
  }
  return result || { handled: true };
}

async function reconcilePayouts({ limit = 50 } = {}) {
  if (!processorEnabled()) return { skipped: true, reason: 'processor_disabled' };
  const boundedLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const { rows } = await pool.query(
    `SELECT * FROM restaurant_payouts
      WHERE status IN ('approved', 'processing')
        AND updated_at < NOW() - INTERVAL '30 seconds'
      ORDER BY updated_at ASC LIMIT $1`, [boundedLimit]
  );
  const summary = { inspected: rows.length, confirmed: 0, requeued: 0, attention: 0, failed: 0 };
  for (const payout of rows) {
    try {
      if (!payout.ledger_transaction_id) {
        // Do not guess whether a pre-outbox payout already moved money. A
        // legacy row without a durable journal reference needs an operator
        // decision, even when it happens to contain a provider transfer ID.
        summary.attention += 1;
        logger.error('[RestaurantPayout] legacy payout requires manual reconciliation', {
          payoutId: payout.id,
          status: payout.status,
          stripeTransferId: payout.stripe_transfer_id || null,
        });
      } else if (payout.stripe_transfer_id) {
        const transfer = await stripe.transfers.retrieve(payout.stripe_transfer_id);
        await applyTransferWebhookEvent({
          eventType: transfer.reversed ? 'transfer.reversed' : 'transfer.updated',
          transfer,
        });
        summary.confirmed += 1;
      } else {
        // Background-jobs audit #38: the outbox row is insert-only here.
        // A row parked in 'attention' (12 failed transfer attempts, or a
        // changed destination) is terminal until an operator acts: flipping
        // it back to 'pending' with available_at = NOW() resurrected it
        // on the next 5-minute tick, so the 12-attempt cap was never
        // terminal, and it reset the exponential backoff for every
        // in-flight payout. ON CONFLICT DO NOTHING leaves an existing
        // row (any status, any available_at) exactly as the drain left it.
        await pool.query(
          `INSERT INTO restaurant_payout_outbox (payout_id, available_at)
           VALUES ($1, NOW()) ON CONFLICT (payout_id) DO NOTHING`, [payout.id]
        );
        summary.requeued += 1;
      }
    } catch (error) {
      summary.failed += 1;
      logger.warn('[RestaurantPayout] reconciliation failed', { payoutId: payout.id, error: error.message });
    }
  }
  return summary;
}

async function rejectPayout({ payoutId, adminUserId, reviewNote }) {
  const { rows } = await withTransaction(pool, async (client) => {
    const locked = await client.query(
      `SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE`,
      [payoutId]
    );
    const payout = locked.rows[0];
    if (!payout) throw new AppError('Payout not found', 404, 'payout_not_found');
    if (payout.status !== 'requested') {
      throw new AppError(`Payout is ${payout.status}, cannot reject`, 409, 'payout_invalid_status');
    }
    const updated = await client.query(
      `UPDATE restaurant_payouts
          SET status = 'rejected', reviewed_by = $2, reviewed_at = NOW(),
              review_note = $3, updated_at = NOW()
        WHERE id = $1
       RETURNING *`,
      [payoutId, adminUserId, reviewNote || null]
    );
    // P3-11-F06: audit the rejection with the same fail-closed contract as
    // the approval above.
    await logAdminAction({
      client,
      adminId: adminUserId,
      action: 'reject_restaurant_payout',
      targetType: 'restaurant_payout',
      targetId: String(payoutId),
      description: `Admin rejected restaurant wallet payout of ${payout.amount_cents} ${payout.currency_code}`,
      before: { status: 'requested', amount_cents: payout.amount_cents, currency_code: payout.currency_code },
      after: {
        status: 'rejected',
        amount_cents: payout.amount_cents,
        currency_code: payout.currency_code,
        review_note: reviewNote || null,
      },
    });
    return updated;
  }, 'restaurant_payout_reject');
  const rejected = rows[0];
  // Review P2-3-F09: notify the owner when their payout is rejected.
  if (rejected) {
    await notifyPayoutOwner(rejected, 'payout_rejected', { review_note: rejected.review_note });
  }
  return rejected;
}

// Finding 5: admin fail/retry for processing payouts. Fail is only safe
// while no Stripe transfer exists and funds have not settled: it reverses
// the approval journal (treasury back to the restaurant sub-bank) and
// returns the payout to 'failed', from which the merchant can request
// again. A payout with a transfer id must wait for the webhook/reversal
// path instead of a second journal movement.
async function failProcessingPayout({ payoutId, adminUserId, reviewNote }) {
  const failed = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE',
      [payoutId]
    );
    const payout = rows[0];
    if (!payout) throw new AppError('Payout not found', 404, 'payout_not_found');
    if (!['processing', 'approved'].includes(payout.status)) {
      throw new AppError(`Payout is ${payout.status}, cannot fail it from the processing queue`, 409, 'payout_invalid_status');
    }
    if (payout.funds_settled === true || payout.stripe_transfer_id) {
      throw new AppError('This payout already has a Stripe transfer; wait for its webhook or reversal instead of failing it', 409, 'payout_transfer_exists');
    }
    if (payout.ledger_transaction_id) {
      const subBank = await ensureRestaurantSubBankAccount(client, {
        restaurantId: payout.restaurant_id,
        currencyCode: payout.currency_code,
      });
      const treasury = await ensureAccount(client, {
        accountType: 'platform_treasury',
        currencyCode: payout.currency_code,
      });
      await postJournalTransaction(client, {
        transactionType: 'sub_bank_payout_reversal',
        debitAccountId: treasury.id,
        creditAccountId: subBank.id,
        amountCents: payout.amount_cents,
        currencyCode: payout.currency_code,
        idempotencyKey: `restaurant-payout-fail-reversal:${payout.id}`,
        referenceType: 'restaurant_payout_fail',
        referenceId: String(payout.id),
        reason: `Admin failed processing restaurant payout ${payout.id}`,
        metadata: { payout_id: String(payout.id), review_note: reviewNote || null },
      });
    }
    const { rows: [updated] } = await client.query(
      `UPDATE restaurant_payouts
          SET status = 'failed', failure_reason = $2, reviewed_by = $3, reviewed_at = NOW(),
              review_note = $4, updated_at = NOW()
        WHERE id = $1
       RETURNING *`,
      [payout.id, reviewNote || 'Failed by admin from the processing queue', adminUserId, reviewNote || null]
    );
    await client.query(
      `UPDATE restaurant_payout_outbox SET status = 'completed', locked_at = NULL, lease_token = NULL, updated_at = NOW()
        WHERE payout_id = $1`,
      [payout.id]
    );
    await logAdminAction({
      client,
      adminId: adminUserId,
      action: 'fail_processing_restaurant_payout',
      targetType: 'restaurant_payout',
      targetId: String(payout.id),
      description: `Admin failed processing restaurant payout of ${payout.amount_cents} ${payout.currency_code}`,
      before: { status: payout.status },
      after: { status: 'failed', review_note: reviewNote || null },
    });
    return updated;
  }, 'restaurant_payout_fail_processing');
  await notifyPayoutOwner(failed, 'payout_rejected', { review_note: failed.review_note });
  return failed;
}

async function retryProcessingPayout({ payoutId, adminUserId, reviewNote }) {
  const retried = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE',
      [payoutId]
    );
    const payout = rows[0];
    if (!payout) throw new AppError('Payout not found', 404, 'payout_not_found');
    if (payout.status !== 'processing') {
      throw new AppError(`Payout is ${payout.status}, cannot retry it from the processing queue`, 409, 'payout_invalid_status');
    }
    if (payout.funds_settled === true || payout.stripe_transfer_id) {
      throw new AppError('This payout already has a Stripe transfer; reconcile it instead of retrying the transfer', 409, 'payout_transfer_exists');
    }
    // The destination is revalidated at worker claim before any transfer,
    // so a retry of a destination-changed payout parks again instead of
    // paying the old account. Still, fail closed here when the account is
    // already known to be gone or different.
    const currentAccountId = await getCurrentConnectAccountId(client, payout.restaurant_id);
    if (!currentAccountId || currentAccountId !== payout.stripe_account_id) {
      throw new AppError('The restaurant payout account changed since approval; fail this payout instead of retrying it', 409, 'payout_destination_changed');
    }
    const { rows: [updated] } = await client.query(
      `UPDATE restaurant_payouts
          SET status = 'approved', failure_reason = NULL, reviewed_by = $2, reviewed_at = NOW(),
              review_note = $3, updated_at = NOW()
        WHERE id = $1
       RETURNING *`,
      [payout.id, adminUserId, reviewNote || null]
    );
    await client.query(
      `INSERT INTO restaurant_payout_outbox (payout_id, available_at)
       VALUES ($1, NOW())
       ON CONFLICT (payout_id) DO UPDATE
         SET status = 'pending', available_at = NOW(), locked_at = NULL, lease_token = NULL, updated_at = NOW()`,
      [payout.id]
    );
    await logAdminAction({
      client,
      adminId: adminUserId,
      action: 'retry_processing_restaurant_payout',
      targetType: 'restaurant_payout',
      targetId: String(payout.id),
      description: `Admin retried processing restaurant payout of ${payout.amount_cents} ${payout.currency_code}`,
      before: { status: 'processing' },
      after: { status: 'approved', review_note: reviewNote || null },
    });
    return updated;
  }, 'restaurant_payout_retry_processing');
  return retried;
}

async function listAdminQueue(client, { status = 'requested', limit = 100, offset = 0 }) {
  // Mirror listPendingMoneyMovementApprovals: the caller pages through the
  // full queue via limit/offset plus a COUNT(*) total. Ordered oldest-first,
  // so without an offset the newest requests past the cap were the hidden
  // ones; the total plus pager now reaches them.
  const parsedLimit = Math.min(500, Math.max(1, Number(limit) || 100));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const { rows } = await client.query(
    `SELECT p.*, fr.display_name AS restaurant_name
       FROM restaurant_payouts p
       JOIN food_restaurants fr ON fr.id = p.restaurant_id
      WHERE p.status = $1
      ORDER BY p.created_at ASC
      LIMIT $2 OFFSET $3`,
    [status, parsedLimit, safeOffset]
  );
  const count = await client.query(
    'SELECT COUNT(*)::int AS total FROM restaurant_payouts WHERE status = $1',
    [status]
  );
  return { payouts: rows, total: Number(count.rows[0]?.total || 0), limit: parsedLimit, offset: safeOffset };
}

module.exports = {
  MIN_PAYOUT_CENTS,
  processorEnabled,
  getPayoutableBalance,
  requestPayout,
  confirmDraftPayout,
  listPayouts,
  getPayout,
  approvePayout,
  processNextTransfer,
  applyTransferWebhookEvent,
  reconcilePayouts,
  rejectPayout,
  failProcessingPayout,
  retryProcessingPayout,
  listAdminQueue,
};
