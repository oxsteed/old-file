'use strict';
// D-3166: main OxSteed Credit tender at marketplace checkout.
// Partial or full, fail closed, idempotent spend through the shared
// creditSpendAdapter (surface products, participant product_seller),
// restore through the ledger refund-by-reference. Single-seller carts
// only: a multi-seller split is never guessed.
const { AppError } = require('../middleware/errorHandler');


function parseCreditRequest(body = {}) {
  const useCredit = body.useCredit === true || body.use_credit === true;
  const raw = body.creditAmountMinor ?? body.credit_amount_minor;
  let requestedMinor = null;
  if (raw !== undefined && raw !== null && raw !== '') {
    requestedMinor = Number(raw);
    if (!Number.isSafeInteger(requestedMinor) || requestedMinor < 0) {
      throw new AppError('creditAmountMinor must be a non-negative integer', 400, 'credit_amount_invalid');
    }
  }
  return { useCredit, requestedMinor };
}

function computeCreditTender({ availableMinor, totalMinor, requestedMinor = null, useCredit = false }) {
  if (!useCredit) return 0;
  const cap = Math.min(Math.max(0, Math.floor(availableMinor) || 0), Math.max(0, Math.floor(totalMinor) || 0));
  return requestedMinor == null ? cap : Math.min(cap, requestedMinor);
}

function singleSellerBusinessId(items) {
  const ids = [...new Set((items || []).map((i) => i.source_business_id).filter((v) => v != null))];
  return ids.length === 1 && (items || []).every((i) => i.source_business_id != null) ? ids[0] : null;
}

async function creditBalanceMinor(userId, currencyCode = 'USD') {
  const { rows } = await require('../db').query(
    `SELECT balance_cents, reserved_cents FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = $2
        AND status = 'active' LIMIT 1`, [userId, currencyCode]);
  if (!rows[0]) return 0;
  return Math.max(0, Number(rows[0].balance_cents || 0) - Number(rows[0].reserved_cents || 0));
}

async function quoteCreditTender({ userId, items, totalMinor, body = {} }) {
  const { useCredit, requestedMinor } = parseCreditRequest(body);
  const sellerBusinessId = singleSellerBusinessId(items);
  const availableMinor = userId ? await creditBalanceMinor(userId).catch(() => 0) : 0;
  const eligible = Boolean(sellerBusinessId) && availableMinor > 0;
  if (useCredit && !eligible) {
    throw new AppError('OxSteed Credit is not available for this order', 409, 'credit_tender_unavailable');
  }
  return {
    availableMinor, sellerBusinessId, eligible, useCredit, requestedMinor,
    creditMinor: computeCreditTender({ availableMinor, totalMinor, requestedMinor, useCredit }),
  };
}

async function spendCreditTender({ userId, sellerBusinessId, amountMinor, orderId, isImpersonated = false }) {
  const { spendWithCredit } = require('./creditSpendAdapter');
  return spendWithCredit({
    participantRef: { type: 'product_seller', subjectId: String(sellerBusinessId) },
    customerId: String(userId), amountCents: amountMinor, currency: 'USD',
    surface: 'products', referenceType: 'marketplace_order', referenceId: String(orderId),
    idempotencyKey: `marketplace-credit:${orderId}`, isImpersonated,
    description: `Marketplace order ${orderId} OxSteed Credit tender`,
  });
}

async function restoreCreditTender({ orderId, amountMinor, reason = 'checkout_retired' }) {
  if (!amountMinor || amountMinor <= 0) return null;
  const creditService = require('./oxsteedCreditService');
  return require('../utils/transaction').withTransaction(require('../db'), (client) => creditService.refundCreditForReferenceInTransaction(client, {
    referenceType: 'marketplace_order', referenceId: String(orderId),
    amountCents: amountMinor, idempotencyKey: `marketplace-credit-restore:${orderId}`,
    actorType: 'system', reason, metadata: { marketplaceCreditRestore: true },
  }), 'marketplace_credit_restore');
}

module.exports = { parseCreditRequest, computeCreditTender, singleSellerBusinessId, quoteCreditTender, spendCreditTender, restoreCreditTender };
