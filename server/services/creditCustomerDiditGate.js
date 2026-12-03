'use strict';

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { isDiditIdentitySatisfied } = require('../utils/diditGate');

let thresholdCache = null;
let thresholdCacheAt = 0;

async function loadSpendThresholdCents(client = null) {
  const now = Date.now();
  if (thresholdCache && now - thresholdCacheAt < 30_000) return thresholdCache;
  const runner = client || pool;
  const { rows } = await runner.query(
    `SELECT value FROM platform_config WHERE key = 'credit_customer_didit_spend_threshold_cents' LIMIT 1`
  );
  const n = Number.parseInt(String(rows[0]?.value || '10000'), 10);
  thresholdCache = Number.isSafeInteger(n) && n > 0 ? n : 10000;
  thresholdCacheAt = now;
  return thresholdCache;
}

async function assertCustomerDiditForCreditSpend(client, {
  customerId,
  amountCents,
  purpose = 'credit_spend',
  allowBelowThreshold = true,
}) {
  if (!customerId) return;
  const threshold = await loadSpendThresholdCents(client);
  const amount = Number(amountCents);
  if (allowBelowThreshold && amount < threshold) return;

  const { rows } = await client.query(
    `SELECT id, didit_status, didit_enforcement_required, didit_verified_at
       FROM users WHERE id = $1 AND role IN ('customer', 'helper', 'helper_pro', 'broker') LIMIT 1`,
    [customerId]
  );
  const user = rows[0];
  if (!user) throw new AppError('Customer not found', 404, 'customer_not_found');
  if (!isDiditIdentitySatisfied(user)) {
    throw new AppError('Identity verification is required for this Credit transaction', 403, 'credit_customer_didit_required', {
      purpose,
      thresholdCents: threshold,
    });
  }
}

module.exports = {
  loadSpendThresholdCents,
  assertCustomerDiditForCreditSpend,
};