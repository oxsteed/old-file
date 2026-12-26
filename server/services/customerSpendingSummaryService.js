'use strict';

// Customer spending is a derived overview, not a replacement for any ledger
// statement. Charges are dated when they post. Refunds are dated when the
// refund settles, so a refund reduces the month in which the customer gets it.

const pool = require('../db');
const AppError = require('../utils/appError');

const PERIOD_RE = /^20\d\d-(0[1-9]|1[0-2])$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

function periodBounds(period) {
  if (!PERIOD_RE.test(String(period || ''))) {
    throw new AppError('Invalid statement period', 400, 'statement_invalid_period');
  }
  const [year, month] = String(period).split('-').map(Number);
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  return { period: String(period), from: `${period}-01`, to: next };
}

function integer(value) {
  const number = Number(value || 0);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function sourceTotals(rows, source) {
  return rows.map((row) => ({
    source,
    currency: String(row.currency_code || '').toUpperCase(),
    grossCents: integer(row.gross_cents),
    refundsCents: integer(row.refunds_cents),
    transactionCount: integer(row.transaction_count),
  })).filter((row) => CURRENCY_RE.test(row.currency));
}

function addSource(byCurrency, row) {
  const bucket = byCurrency.get(row.currency) || {
    currency: row.currency,
    grossCents: 0,
    refundsCents: 0,
    transactionCount: 0,
    sources: new Map(),
  };
  bucket.grossCents += row.grossCents;
  bucket.refundsCents += row.refundsCents;
  bucket.transactionCount += row.transactionCount;
  const source = bucket.sources.get(row.source) || { ...row, grossCents: 0, refundsCents: 0, transactionCount: 0 };
  source.grossCents += row.grossCents;
  source.refundsCents += row.refundsCents;
  source.transactionCount += row.transactionCount;
  bucket.sources.set(row.source, source);
  byCurrency.set(row.currency, bucket);
}

async function queryOxsteedCredit(userId, bounds) {
  const { rows } = await pool.query(
    `SELECT t.currency_code,
            COALESCE(SUM(e.amount_cents) FILTER (WHERE e.entry_side = 'debit'), 0)::bigint AS gross_cents,
            COALESCE(SUM(e.amount_cents) FILTER (WHERE e.entry_side = 'credit' AND t.transaction_type = 'refund'), 0)::bigint AS refunds_cents,
            COUNT(*) FILTER (WHERE e.entry_side = 'debit')::int AS transaction_count
       FROM oxsteed_credit_transaction_entries e
       JOIN oxsteed_credit_transactions t ON t.id = e.transaction_id
       JOIN oxsteed_credit_accounts a ON a.id = e.account_id
      WHERE a.customer_id = $1 AND a.account_type = 'customer_wallet'
        AND t.status IN ('posted', 'reversed')
        AND COALESCE(t.posted_at, t.created_at) >= $2::timestamptz
        AND COALESCE(t.posted_at, t.created_at) < $3::timestamptz
      GROUP BY t.currency_code`, [userId, `${bounds.from}T00:00:00.000Z`, `${bounds.to}T00:00:00.000Z`]);
  return sourceTotals(rows, 'OxSteed Credit');
}

async function queryRestaurantCredit(userId, bounds) {
  const { rows } = await pool.query(
    `SELECT currency_code,
            COALESCE(SUM(amount_cents) FILTER (WHERE entry_type = 'debit'), 0)::bigint AS gross_cents,
            COALESCE(SUM(amount_cents) FILTER (WHERE entry_type = 'refund'), 0)::bigint AS refunds_cents,
            COUNT(*) FILTER (WHERE entry_type = 'debit')::int AS transaction_count
       FROM food_customer_wallet_ledger
      WHERE customer_id = $1
        AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
      GROUP BY currency_code`, [userId, `${bounds.from}T00:00:00.000Z`, `${bounds.to}T00:00:00.000Z`]);
  return sourceTotals(rows, 'Restaurant Credit');
}

async function queryPayments(userId, bounds) {
  const { rows } = await pool.query(
    `WITH gross AS (
       SELECT UPPER(currency) AS currency_code, ROUND(amount * 100)::bigint AS amount_cents
         FROM payments
        WHERE payer_id = $1 AND status IN ('captured', 'released', 'refunded')
          AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
     ), refunds AS (
       SELECT UPPER(p.currency) AS currency_code, pra.amount_cents
         FROM payment_refund_attempts pra
         JOIN payments p ON p.id = pra.payment_id
        WHERE p.payer_id = $1 AND pra.status = 'succeeded'
          AND pra.settled_at >= $2::timestamptz AND pra.settled_at < $3::timestamptz
     ), fallback_refunds AS (
       SELECT UPPER(p.currency) AS currency_code, ROUND(COALESCE(p.refunded_amount, p.refund_amount, 0) * 100)::bigint AS amount_cents
         FROM payments p
        WHERE p.payer_id = $1 AND p.refunded_at >= $2::timestamptz AND p.refunded_at < $3::timestamptz
          AND COALESCE(p.refunded_amount, p.refund_amount, 0) > 0
          AND NOT EXISTS (SELECT 1 FROM payment_refund_attempts pra WHERE pra.payment_id = p.id AND pra.status = 'succeeded')
     )
     SELECT currency_code, SUM(amount_cents)::bigint AS gross_cents, 0::bigint AS refunds_cents,
            COUNT(*)::int AS transaction_count FROM gross GROUP BY currency_code
     UNION ALL
     SELECT currency_code, 0::bigint, SUM(amount_cents)::bigint, 0::int FROM refunds GROUP BY currency_code
     UNION ALL
     SELECT currency_code, 0::bigint, SUM(amount_cents)::bigint, 0::int FROM fallback_refunds GROUP BY currency_code`,
    [userId, `${bounds.from}T00:00:00.000Z`, `${bounds.to}T00:00:00.000Z`]);
  return sourceTotals(rows, 'Job payments');
}

async function queryFoodOrders(userId, bounds) {
  const { rows } = await pool.query(
    `SELECT UPPER(currency_code) AS currency_code,
            COALESCE(SUM(CASE WHEN created_at >= $2::timestamptz AND created_at < $3::timestamptz
              AND payment_status IN ('paid', 'refunded', 'partially_refunded') THEN total_cents ELSE 0 END), 0)::bigint AS gross_cents,
            COALESCE(SUM(CASE WHEN refunded_at >= $2::timestamptz AND refunded_at < $3::timestamptz
              THEN CASE WHEN status = 'refunded' THEN total_cents
                        WHEN metadata->>'refundAmountCents' ~ '^\\d+$' THEN (metadata->>'refundAmountCents')::bigint
                        ELSE 0 END ELSE 0 END), 0)::bigint AS refunds_cents,
            COUNT(*) FILTER (WHERE created_at >= $2::timestamptz AND created_at < $3::timestamptz
              AND payment_status IN ('paid', 'refunded', 'partially_refunded'))::int AS transaction_count
       FROM food_orders
      WHERE customer_id = $1
        AND ((created_at >= $2::timestamptz AND created_at < $3::timestamptz)
          OR (refunded_at >= $2::timestamptz AND refunded_at < $3::timestamptz))
      GROUP BY UPPER(currency_code)`, [userId, `${bounds.from}T00:00:00.000Z`, `${bounds.to}T00:00:00.000Z`]);
  return sourceTotals(rows, 'Food orders');
}

async function queryMarketplace(userId, bounds) {
  const { rows } = await pool.query(
    `WITH gross AS (
       SELECT UPPER(mt.currency) AS currency_code, mt.amount_cents
         FROM marketplace_transactions mt
         JOIN marketplace_orders mo ON mo.id = mt.order_id
        WHERE mo.customer_id = $1 AND mt.status = 'succeeded'
          AND mt.created_at >= $2::timestamptz AND mt.created_at < $3::timestamptz
     ), refunds AS (
       SELECT UPPER(mt.currency) AS currency_code, mr.amount_cents
         FROM marketplace_transaction_refunds mr
         JOIN marketplace_transactions mt ON mt.id = mr.transaction_id
         JOIN marketplace_orders mo ON mo.id = mr.order_id
        WHERE mo.customer_id = $1 AND mr.status = 'succeeded'
          AND mr.settled_at >= $2::timestamptz AND mr.settled_at < $3::timestamptz
     )
     SELECT currency_code, SUM(amount_cents)::bigint AS gross_cents, 0::bigint AS refunds_cents,
            COUNT(*)::int AS transaction_count FROM gross GROUP BY currency_code
     UNION ALL
     SELECT currency_code, 0::bigint, SUM(amount_cents)::bigint, 0::int FROM refunds GROUP BY currency_code`,
    [userId, `${bounds.from}T00:00:00.000Z`, `${bounds.to}T00:00:00.000Z`]);
  return sourceTotals(rows, 'Marketplace');
}

async function queryDelivery(userId, bounds) {
  const { rows } = await pool.query(
    `WITH gross AS (
       SELECT UPPER(currency) AS currency_code, amount_cents
         FROM delivery_payments
        WHERE customer_user_id = $1 AND status IN ('paid', 'refunded')
          AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
     ), refunds AS (
       SELECT UPPER(p.currency) AS currency_code, r.amount_cents
         FROM delivery_payment_refunds r
         JOIN delivery_payments p ON p.id = r.payment_id
        WHERE p.customer_user_id = $1 AND r.status = 'succeeded'
          AND r.created_at >= $2::timestamptz AND r.created_at < $3::timestamptz
     )
     SELECT currency_code, SUM(amount_cents)::bigint AS gross_cents, 0::bigint AS refunds_cents,
            COUNT(*)::int AS transaction_count FROM gross GROUP BY currency_code
     UNION ALL
     SELECT currency_code, 0::bigint, SUM(amount_cents)::bigint, 0::int FROM refunds GROUP BY currency_code`,
    [userId, `${bounds.from}T00:00:00.000Z`, `${bounds.to}T00:00:00.000Z`]);
  return sourceTotals(rows, 'Local delivery');
}

async function getCustomerSpendingSummary(userId, { period } = {}) {
  const bounds = periodBounds(period);
  const results = await Promise.all([
    queryOxsteedCredit(userId, bounds),
    queryRestaurantCredit(userId, bounds),
    queryPayments(userId, bounds),
    queryFoodOrders(userId, bounds),
    queryMarketplace(userId, bounds),
    queryDelivery(userId, bounds),
  ]);
  const byCurrency = new Map();
  for (const rows of results) for (const row of rows) addSource(byCurrency, row);
  return {
    period: bounds.period,
    currencies: [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)).map((row) => ({
      currency: row.currency,
      grossCents: row.grossCents,
      refundsCents: row.refundsCents,
      netCents: row.grossCents - row.refundsCents,
      transactionCount: row.transactionCount,
      sources: [...row.sources.values()].map((source) => ({
        source: source.source,
        grossCents: source.grossCents,
        refundsCents: source.refundsCents,
        netCents: source.grossCents - source.refundsCents,
        transactionCount: source.transactionCount,
      })),
    })),
  };
}

module.exports = {
  getCustomerSpendingSummary,
  periodBounds,
};
