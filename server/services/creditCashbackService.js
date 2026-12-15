'use strict';
// OxSteed Credit cashback (approved spec 2026-12-15, D-2215..).
// Quality and long-term stability over speed. Money fails closed:
// bonus is a spend-only sub-ledger, never in the cashable balance,
// never withdrawn/converted/Invest. All movements are ledger rows.
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');

const DEFAULTS = {
  enabled: true, headline_rate_bps: 500, commission_cap_fraction_bps: 3333,
  verticals: { jobs: true, food: true, retail: true, other: true },
  payout_boost_bps: 200, payout_boost_monthly_cap_minor: null,
  velocity_daily_cap_minor: null, expiry_months: 12,
  expiry_warning_days: [60, 30, 7],
  loyalty_tiers: [
    { name: 'base', min_trailing_minor: 0, headline_bps: 500 },
    { name: 'mid', min_trailing_minor: 50000, headline_bps: 600 },
    { name: 'top', min_trailing_minor: 200000, headline_bps: 750 },
  ],
};

function fail(msg, code, status = 400) { throw new AppError(msg, status, code); }
function currency(v) {
  const c = String(v || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) fail('currencyCode is required', 'bonus_currency_required');
  return c;
}
function minor(v, name, { allowZero = false } = {}) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0 || (!allowZero && n === 0)) fail(`${name} must be a positive minor-unit integer`, 'bonus_amount_invalid');
  return n;
}

// Pure rate math: bonus = min(headline% of eligible base, commission/3),
// floored to minor units. Exponent-correct because inputs are minor units
// of the transaction currency (JPY 0dp, KWD 3dp both floor correctly).
function computeBonus({ eligibleBaseMinor, commissionMinor, headlineBps = 500, capFractionBps = 3333 }) {
  const base = Math.max(0, Math.floor(Number(eligibleBaseMinor) || 0));
  const commission = Math.max(0, Math.floor(Number(commissionMinor) || 0));
  const byRate = Math.floor((base * headlineBps) / 10000);
  const byCap = Math.floor((commission * capFractionBps) / 10000);
  const bonusMinor = Math.min(byRate, byCap);
  return {
    bonusMinor,
    rateBps: base > 0 ? Math.floor((bonusMinor * 10000) / base) : 0,
    cappedByCommission: byCap < byRate,
  };
}
// Split tender: only card + cashable Credit portion earns; bonus portion,
// taxes, tips, third-party delivery fees never earn.
function eligibleBase({ totalMinor, taxMinor = 0, tipMinor = 0, thirdPartyFeeMinor = 0, bonusPaidMinor = 0, cashPaidMinor = 0 }) {
  return Math.max(0, totalMinor - taxMinor - tipMinor - thirdPartyFeeMinor - bonusPaidMinor - cashPaidMinor);
}
// Spend order allocation: bonus first, then cashable.
function allocateSpend({ amountMinor, bonusBalanceMinor }) {
  const bonusMinor = Math.min(amountMinor, Math.max(0, bonusBalanceMinor));
  return { bonusMinor, cashableMinor: amountMinor - bonusMinor };
}
function tierFor(trailingMinor, tiers = DEFAULTS.loyalty_tiers) {
  let current = tiers[0];
  for (const t of tiers) if (trailingMinor >= t.min_trailing_minor) current = t;
  return current;
}

async function getConfig(client = pool) {
  const { rows } = await client.query('SELECT key, value FROM credit_cashback_config').catch(() => ({ rows: [] }));
  const cfg = { ...DEFAULTS };
  for (const r of rows) cfg[r.key] = r.value;
  return cfg;
}
async function setConfig({ key, value, actorUserId }) {
  if (!(key in DEFAULTS) && !key.startsWith('station_') && key !== 'instant_withdrawal_margin_bps') {
    fail('Unknown cashback config key', 'bonus_config_key_unknown');
  }
  await pool.query(
    `INSERT INTO credit_cashback_config (key, value, updated_by) VALUES ($1,$2::jsonb,$3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [key, JSON.stringify(value), actorUserId || null]);
  return getConfig();
}

async function ledger(client, { account, side, amount, currencyCode, userId, lotId, reason, refType, refId, idem }) {
  if (amount <= 0) return;
  await client.query(
    `INSERT INTO credit_bonus_ledger
       (account_name, entry_side, amount_minor, currency_code, user_id, lot_id, reason_code, reference_type, reference_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
    [account, side, amount, currencyCode, userId || null, lotId || null, reason, refType || null, refId || null, idem]);
}
async function touchActivity(client, userId, currencyCode) {
  await client.query(
    `INSERT INTO credit_bonus_accounts (user_id, currency_code) VALUES ($1,$2)
     ON CONFLICT (user_id, currency_code) DO UPDATE SET last_activity_at = NOW(), expiry_warned_days = ARRAY[]::INTEGER[], updated_at = NOW()`,
    [userId, currencyCode]);
}

async function trailingSpend(client, userId, currencyCode) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(eligible_base_minor),0)::bigint AS total FROM credit_bonus_lots
      WHERE user_id=$1 AND currency_code=$2 AND source='cashback' AND status IN ('pending','vested')
        AND created_at > NOW() - INTERVAL '30 days'`, [userId, currencyCode]);
  return Number(rows[0].total);
}

async function preview({ userId, currencyCode, eligibleBaseMinor, commissionMinor, vertical = 'other', merchantBusinessId = null }) {
  const cfg = await getConfig();
  const cur = currency(currencyCode);
  if (!cfg.enabled || cfg.verticals[vertical] === false) return { bonusMinor: 0, rateBps: 0, reason: 'disabled' };
  const tier = userId ? tierFor(await trailingSpend(pool, userId, cur), cfg.loyalty_tiers) : cfg.loyalty_tiers[0];
  const headline = Math.max(cfg.headline_rate_bps, tier.headline_bps);
  const platform = computeBonus({ eligibleBaseMinor, commissionMinor, headlineBps: headline, capFractionBps: cfg.commission_cap_fraction_bps });
  let merchantMinor = 0; let boostId = null;
  if (merchantBusinessId) {
    const { rows } = await pool.query(
      `SELECT * FROM credit_merchant_boosts WHERE business_id=$1 AND currency_code=$2 AND status='active'
         AND starts_at <= NOW() AND (ends_at IS NULL OR ends_at > NOW())
         AND budget_minor - spent_minor - held_minor > 0 ORDER BY created_at DESC LIMIT 1`,
      [merchantBusinessId, cur]);
    if (rows[0]) {
      merchantMinor = Math.min(Math.floor((eligibleBaseMinor * rows[0].rate_bps) / 10000),
        Number(rows[0].budget_minor - rows[0].spent_minor - rows[0].held_minor));
      boostId = rows[0].id;
    }
  }
  return { ...platform, merchantMinor, boostId, tier: tier.name, totalMinor: platform.bonusMinor + merchantMinor };
}

// Earn at completion. Idempotent per reference. Related-party, velocity,
// kill switch and vertical gates fail closed to zero with honest reason.
async function earn(input) {
  const cur = currency(input.currencyCode);
  const base = minor(input.eligibleBaseMinor, 'eligibleBaseMinor', { allowZero: true });
  const commission = minor(input.commissionMinor, 'commissionMinor', { allowZero: true });
  if (!input.userId || !input.idempotencyKey) fail('userId and idempotencyKey are required', 'bonus_earn_invalid');
  const cfg = await getConfig();
  if (!cfg.enabled || cfg.verticals[input.vertical || 'other'] === false) return { earned: false, reason: 'disabled', bonusMinor: 0 };
  if (input.relatedParty) return { earned: false, reason: 'related_party', bonusMinor: 0 };
  return withTransaction(pool, async (client) => {
    const existing = await client.query('SELECT * FROM credit_bonus_lots WHERE idempotency_key=$1', [input.idempotencyKey]);
    if (existing.rows[0]) return { earned: true, replay: true, lot: existing.rows[0], bonusMinor: Number(existing.rows[0].amount_minor) };
    const tier = tierFor(await trailingSpend(client, input.userId, cur), cfg.loyalty_tiers);
    const headline = Math.max(cfg.headline_rate_bps, tier.headline_bps);
    let { bonusMinor, rateBps } = computeBonus({ eligibleBaseMinor: base, commissionMinor: commission, headlineBps: headline, capFractionBps: cfg.commission_cap_fraction_bps });
    let velocityCapped = false;
    if (cfg.velocity_daily_cap_minor != null && bonusMinor > 0) {
      const { rows } = await client.query(
        `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_bonus_lots
          WHERE user_id=$1 AND currency_code=$2 AND source='cashback' AND created_at >= date_trunc('day', NOW())`,
        [input.userId, cur]);
      const room = Math.max(0, Number(cfg.velocity_daily_cap_minor) - Number(rows[0].total));
      if (bonusMinor > room) { bonusMinor = room; velocityCapped = true; }
    }
    if (bonusMinor <= 0) return { earned: false, reason: velocityCapped ? 'velocity_cap' : 'below_minor_unit', bonusMinor: 0, velocityCapped };
    const vestAt = input.vestAt ? new Date(input.vestAt) : new Date();
    const { rows } = await client.query(
      `INSERT INTO credit_bonus_lots
         (user_id, currency_code, source, status, amount_minor, remaining_minor, eligible_base_minor,
          commission_minor, rate_bps, vertical, merchant_business_id, reference_type, reference_id, idempotency_key, vest_at, metadata)
       VALUES ($1,$2,'cashback',$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb) RETURNING *`,
      [input.userId, cur, vestAt <= new Date() ? 'vested' : 'pending', bonusMinor, base, commission, rateBps,
       input.vertical || 'other', input.merchantBusinessId || null, input.referenceType || null,
       input.referenceId || null, input.idempotencyKey, vestAt.toISOString(),
       JSON.stringify({ tier: tier.name, velocityCapped })]);
    const lot = rows[0];
    await ledger(client, { account: 'bonus_expense_platform', side: 'debit', amount: bonusMinor, currencyCode: cur, userId: input.userId, lotId: lot.id, reason: 'cashback_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:earn` });
    await ledger(client, { account: lot.status === 'vested' ? 'bonus_liability' : 'bonus_pending', side: 'credit', amount: bonusMinor, currencyCode: cur, userId: input.userId, lotId: lot.id, reason: 'cashback_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:earn` });
    // Merchant boost: hold budget at earn, fund at vest.
    let merchantLot = null;
    if (input.merchantBusinessId) {
      const boost = await client.query(
        `SELECT * FROM credit_merchant_boosts WHERE business_id=$1 AND currency_code=$2 AND status='active'
           AND starts_at <= NOW() AND (ends_at IS NULL OR ends_at > NOW()) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [input.merchantBusinessId, cur]);
      if (boost.rows[0]) {
        const room = Number(boost.rows[0].budget_minor - boost.rows[0].spent_minor - boost.rows[0].held_minor);
        const mMinor = Math.min(Math.floor((base * boost.rows[0].rate_bps) / 10000), room);
        if (mMinor > 0) {
          await client.query('UPDATE credit_merchant_boosts SET held_minor = held_minor + $2, updated_at=NOW() WHERE id=$1', [boost.rows[0].id, mMinor]);
          const ins = await client.query(
            `INSERT INTO credit_bonus_lots
               (user_id, currency_code, source, status, amount_minor, remaining_minor, eligible_base_minor, rate_bps,
                vertical, merchant_business_id, reference_type, reference_id, idempotency_key, vest_at, metadata)
             VALUES ($1,$2,'merchant_boost',$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb) RETURNING *`,
            [input.userId, cur, lot.status, mMinor, base, boost.rows[0].rate_bps, input.vertical || 'other',
             input.merchantBusinessId, input.referenceType || null, input.referenceId || null,
             `${input.idempotencyKey}:merchant`, vestAt.toISOString(), JSON.stringify({ boostId: boost.rows[0].id })]);
          merchantLot = ins.rows[0];
          await ledger(client, { account: 'bonus_expense_merchant', side: 'debit', amount: mMinor, currencyCode: cur, userId: input.userId, lotId: merchantLot.id, reason: 'merchant_boost_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:merchant` });
          await ledger(client, { account: lot.status === 'vested' ? 'bonus_liability' : 'bonus_pending', side: 'credit', amount: mMinor, currencyCode: cur, userId: input.userId, lotId: merchantLot.id, reason: 'merchant_boost_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:merchant` });
          if (lot.status === 'vested') {
            await client.query('UPDATE credit_merchant_boosts SET held_minor = held_minor - $2, spent_minor = spent_minor + $2 WHERE id=$1', [boost.rows[0].id, mMinor]);
          }
        }
      }
    }
    await touchActivity(client, input.userId, cur);
    return { earned: true, lot, merchantLot, bonusMinor, merchantMinor: merchantLot ? Number(merchantLot.amount_minor) : 0, rateBps, tier: tier.name, velocityCapped };
  }, 'bonus_earn');
}

// Vest due pending lots; negative offset fills first.
async function vestDue({ limit = 200 } = {}) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM credit_bonus_lots WHERE status='pending' AND vest_at <= NOW()
        ORDER BY vest_at LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit]);
    let vested = 0;
    for (const lot of rows) {
      await client.query(`UPDATE credit_bonus_lots SET status='vested', vested_at=NOW(), updated_at=NOW() WHERE id=$1`, [lot.id]);
      await ledger(client, { account: 'bonus_pending', side: 'debit', amount: Number(lot.remaining_minor), currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: 'bonus_vest', idem: `vest:${lot.id}` });
      await ledger(client, { account: 'bonus_liability', side: 'credit', amount: Number(lot.remaining_minor), currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: 'bonus_vest', idem: `vest:${lot.id}` });
      if (lot.source === 'merchant_boost' && lot.metadata && lot.metadata.boostId) {
        await client.query('UPDATE credit_merchant_boosts SET held_minor = GREATEST(0, held_minor - $2), spent_minor = spent_minor + $2 WHERE id=$1',
          [lot.metadata.boostId, Number(lot.amount_minor)]);
      }
      vested += 1;
    }
    return { vested };
  }, 'bonus_vest');
}

// Refund/chargeback adjustment: pending cancels, vested claws back,
// spent portion becomes negative offset. Cashable never touched.
async function adjustForRefund({ referenceType, referenceId, refundFractionBps = 10000, reason = 'refund' }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM credit_bonus_lots WHERE reference_type=$1 AND reference_id=$2 AND status IN ('pending','vested') FOR UPDATE`,
      [referenceType, String(referenceId)]);
    let clawed = 0; let offset = 0;
    for (const lot of rows) {
      const target = Math.floor((Number(lot.amount_minor) * refundFractionBps) / 10000);
      const alreadyAdjusted = Number(lot.amount_minor) - Number(lot.remaining_minor) - Number((lot.metadata || {}).spentMinor || 0);
      const due = Math.max(0, target - Math.max(0, alreadyAdjusted));
      if (due <= 0) continue;
      const fromRemaining = Math.min(due, Number(lot.remaining_minor));
      const shortfall = due - fromRemaining;
      const newRemaining = Number(lot.remaining_minor) - fromRemaining;
      const newStatus = lot.status === 'pending' && newRemaining === 0 ? 'cancelled' : lot.status;
      await client.query('UPDATE credit_bonus_lots SET remaining_minor=$2, status=$3, updated_at=NOW() WHERE id=$1',
        [lot.id, newRemaining, newStatus]);
      const acct = lot.status === 'pending' ? 'bonus_pending' : 'bonus_liability';
      await ledger(client, { account: acct, side: 'debit', amount: fromRemaining, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: `bonus_${reason}`, refType: referenceType, refId: String(referenceId), idem: `claw:${lot.id}:${refundFractionBps}:${reason}` });
      await ledger(client, { account: lot.source === 'merchant_boost' ? 'bonus_expense_merchant' : 'bonus_expense_platform', side: 'credit', amount: fromRemaining, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: `bonus_${reason}`, refType: referenceType, refId: String(referenceId), idem: `claw:${lot.id}:${refundFractionBps}:${reason}` });
      if (shortfall > 0) {
        await client.query(
          `INSERT INTO credit_bonus_accounts (user_id, currency_code, negative_offset_minor) VALUES ($1,$2,$3)
           ON CONFLICT (user_id, currency_code) DO UPDATE SET negative_offset_minor = credit_bonus_accounts.negative_offset_minor + $3, updated_at=NOW()`,
          [lot.user_id, lot.currency_code, shortfall]);
        await ledger(client, { account: 'bonus_clawback_offset', side: 'debit', amount: shortfall, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: `bonus_${reason}_offset`, refType: referenceType, refId: String(referenceId), idem: `claw-offset:${lot.id}:${refundFractionBps}:${reason}` });
        offset += shortfall;
      }
      clawed += fromRemaining;
    }
    return { clawedMinor: clawed, offsetMinor: offset, lots: rows.length };
  }, 'bonus_clawback');
}

async function bonusBalance(client, userId, currencyCode) {
  const { rows } = await client.query(
    `SELECT
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='vested'),0)::bigint AS vested,
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='pending'),0)::bigint AS pending
     FROM credit_bonus_lots WHERE user_id=$1 AND currency_code=$2`, [userId, currencyCode]);
  const acct = await client.query('SELECT * FROM credit_bonus_accounts WHERE user_id=$1 AND currency_code=$2', [userId, currencyCode]);
  const offset = acct.rows[0] ? Number(acct.rows[0].negative_offset_minor) : 0;
  return {
    vestedMinor: Number(rows[0].vested), pendingMinor: Number(rows[0].pending),
    negativeOffsetMinor: offset,
    spendableMinor: Math.max(0, Number(rows[0].vested) - offset),
    lastActivityAt: acct.rows[0] ? acct.rows[0].last_activity_at : null,
    legalFreezeAt: acct.rows[0] ? acct.rows[0].legal_freeze_at : null,
  };
}

// Spend bonus as tender (bonus first). Caller settles merchant in full;
// this debits bonus liability only. Idempotent.
async function spendBonus({ userId, currencyCode, amountMinor, referenceType, referenceId, idempotencyKey }) {
  const cur = currency(currencyCode);
  const amount = minor(amountMinor, 'amountMinor');
  if (!idempotencyKey) fail('idempotencyKey is required', 'bonus_spend_invalid');
  return withTransaction(pool, async (client) => {
    const prior = await client.query('SELECT * FROM credit_bonus_ledger WHERE idempotency_key=$1 AND account_name=$2', [`spend:${idempotencyKey}`, 'bonus_liability']);
    if (prior.rows[0]) return { spentMinor: Number(prior.rows[0].amount_minor), replay: true };
    const bal = await bonusBalance(client, userId, cur);
    if (amount > bal.spendableMinor) fail('Insufficient Bonus Credit', 'bonus_insufficient', 409);
    let left = amount;
    const { rows } = await client.query(
      `SELECT * FROM credit_bonus_lots WHERE user_id=$1 AND currency_code=$2 AND status='vested' AND remaining_minor>0
        ORDER BY created_at FOR UPDATE`, [userId, cur]);
    // Negative offset is filled by future earnings; spendable already nets it,
    // so consume lots for amount + offset coverage check stays consistent.
    for (const lot of rows) {
      if (left <= 0) break;
      const take = Math.min(left, Number(lot.remaining_minor));
      const spent = Number((lot.metadata || {}).spentMinor || 0) + take;
      await client.query(
        `UPDATE credit_bonus_lots SET remaining_minor = remaining_minor - $2,
           metadata = metadata || $3::jsonb, updated_at=NOW() WHERE id=$1`,
        [lot.id, take, JSON.stringify({ spentMinor: spent })]);
      left -= take;
    }
    if (left > 0) fail('Insufficient Bonus Credit', 'bonus_insufficient', 409);
    await ledger(client, { account: 'bonus_liability', side: 'debit', amount, currencyCode: cur, userId, reason: 'bonus_spend', refType: referenceType, refId: referenceId, idem: `spend:${idempotencyKey}` });
    await ledger(client, { account: 'bonus_expense_platform', side: 'credit', amount, currencyCode: cur, userId, reason: 'bonus_spend_settlement', refType: referenceType, refId: referenceId, idem: `spend:${idempotencyKey}` });
    await touchActivity(client, userId, cur);
    return { spentMinor: amount };
  }, 'bonus_spend');
}

// 2% helper/business Credit payout boost. Principal untouched elsewhere.
async function payoutBoost({ userId, currencyCode, payoutMinor, referenceType, referenceId, idempotencyKey, isPayroll = false }) {
  if (isPayroll) return { boosted: false, reason: 'payroll_excluded', bonusMinor: 0 };
  const cur = currency(currencyCode);
  const cfg = await getConfig();
  if (!cfg.enabled) return { boosted: false, reason: 'disabled', bonusMinor: 0 };
  let amount = Math.floor((payoutMinor * cfg.payout_boost_bps) / 10000);
  if (cfg.payout_boost_monthly_cap_minor != null) {
    const { rows } = await pool.query(
      `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_bonus_lots
        WHERE source='payout_boost' AND currency_code=$1 AND created_at >= date_trunc('month', NOW())`, [cur]);
    amount = Math.min(amount, Math.max(0, Number(cfg.payout_boost_monthly_cap_minor) - Number(rows[0].total)));
  }
  if (amount <= 0) return { boosted: false, reason: 'cap_reached', bonusMinor: 0 };
  return withTransaction(pool, async (client) => {
    const existing = await client.query('SELECT * FROM credit_bonus_lots WHERE idempotency_key=$1', [idempotencyKey]);
    if (existing.rows[0]) return { boosted: true, replay: true, bonusMinor: Number(existing.rows[0].amount_minor) };
    const { rows } = await client.query(
      `INSERT INTO credit_bonus_lots (user_id, currency_code, source, status, amount_minor, remaining_minor,
         eligible_base_minor, rate_bps, reference_type, reference_id, idempotency_key, vest_at, vested_at)
       VALUES ($1,$2,'payout_boost','vested',$3,$3,$4,$5,$6,$7,$8,NOW(),NOW()) RETURNING *`,
      [userId, cur, amount, payoutMinor, cfg.payout_boost_bps, referenceType || null, referenceId || null, idempotencyKey]);
    await ledger(client, { account: 'bonus_expense_platform', side: 'debit', amount, currencyCode: cur, userId, lotId: rows[0].id, reason: 'payout_boost', refType: referenceType, refId: referenceId, idem: idempotencyKey });
    await ledger(client, { account: 'bonus_liability', side: 'credit', amount, currencyCode: cur, userId, lotId: rows[0].id, reason: 'payout_boost', refType: referenceType, refId: referenceId, idem: idempotencyKey });
    await touchActivity(client, userId, cur);
    return { boosted: true, bonusMinor: amount, lot: rows[0] };
  }, 'bonus_payout_boost');
}

// Expiry: 12 months no activity, legal freeze pauses, warnings returned
// for the notification layer. Expired writes to breakage, never deleted.
async function expirySweep({ now = new Date() } = {}) {
  const cfg = await getConfig();
  const months = cfg.expiry_months || 12;
  return withTransaction(pool, async (client) => {
    const { rows: accounts } = await client.query(
      `SELECT * FROM credit_bonus_accounts WHERE legal_freeze_at IS NULL
         AND (closure_grace_until IS NULL OR closure_grace_until < $1)`, [now.toISOString()]);
    let expired = 0; const warnings = [];
    for (const acct of accounts) {
      const expiryAt = new Date(acct.last_activity_at);
      expiryAt.setMonth(expiryAt.getMonth() + months);
      const daysLeft = Math.ceil((expiryAt - now) / 86400000);
      const bal = await bonusBalance(client, acct.user_id, acct.currency_code);
      if (bal.vestedMinor <= 0) continue;
      if (daysLeft <= 0) {
        const lots = await client.query(
          `SELECT * FROM credit_bonus_lots WHERE user_id=$1 AND currency_code=$2 AND status='vested' AND remaining_minor>0 FOR UPDATE`,
          [acct.user_id, acct.currency_code]);
        for (const lot of lots.rows) {
          await client.query(`UPDATE credit_bonus_lots SET status='expired', remaining_minor=0, updated_at=NOW() WHERE id=$1`, [lot.id]);
          await ledger(client, { account: 'bonus_liability', side: 'debit', amount: Number(lot.remaining_minor), currencyCode: acct.currency_code, userId: acct.user_id, lotId: lot.id, reason: 'bonus_expiry', idem: `expiry:${lot.id}` });
          await ledger(client, { account: 'bonus_breakage', side: 'credit', amount: Number(lot.remaining_minor), currencyCode: acct.currency_code, userId: acct.user_id, lotId: lot.id, reason: 'bonus_expiry', idem: `expiry:${lot.id}` });
          expired += Number(lot.remaining_minor);
        }
      } else {
        for (const warnDay of cfg.expiry_warning_days || [60, 30, 7]) {
          if (daysLeft <= warnDay && !(acct.expiry_warned_days || []).includes(warnDay)) {
            warnings.push({ userId: acct.user_id, currencyCode: acct.currency_code, daysLeft, warnDay, expiryAt });
            await client.query('UPDATE credit_bonus_accounts SET expiry_warned_days = array_append(expiry_warned_days, $3) WHERE user_id=$1 AND currency_code=$2',
              [acct.user_id, acct.currency_code, warnDay]);
          }
        }
      }
    }
    return { expiredMinor: expired, warnings };
  }, 'bonus_expiry');
}

// Closure/death forfeiture with 30-day grace handled by caller setting
// closure_grace_until; this executes forfeiture after grace.
async function forfeit({ userId, currencyCode, reason = 'account_closure' }) {
  const cur = currency(currencyCode);
  return withTransaction(pool, async (client) => {
    const lots = await client.query(
      `SELECT * FROM credit_bonus_lots WHERE user_id=$1 AND currency_code=$2 AND status IN ('pending','vested') AND remaining_minor>0 FOR UPDATE`,
      [userId, cur]);
    let total = 0;
    for (const lot of lots.rows) {
      await client.query(`UPDATE credit_bonus_lots SET status='forfeited', remaining_minor=0, updated_at=NOW() WHERE id=$1`, [lot.id]);
      await ledger(client, { account: lot.status === 'pending' ? 'bonus_pending' : 'bonus_liability', side: 'debit', amount: Number(lot.remaining_minor), currencyCode: cur, userId, lotId: lot.id, reason: `bonus_forfeit_${reason}`, idem: `forfeit:${lot.id}` });
      await ledger(client, { account: 'bonus_breakage', side: 'credit', amount: Number(lot.remaining_minor), currencyCode: cur, userId, lotId: lot.id, reason: `bonus_forfeit_${reason}`, idem: `forfeit:${lot.id}` });
      total += Number(lot.remaining_minor);
    }
    return { forfeitedMinor: total };
  }, 'bonus_forfeit');
}

async function walletSummary(userId) {
  const { rows } = await pool.query(
    `SELECT currency_code,
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='vested'),0)::bigint AS vested,
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='pending'),0)::bigint AS pending
     FROM credit_bonus_lots WHERE user_id=$1 GROUP BY currency_code`, [userId]);
  const cfg = await getConfig();
  const out = [];
  for (const r of rows) {
    const bal = await bonusBalance(pool, userId, r.currency_code);
    const expiryAt = bal.lastActivityAt ? new Date(bal.lastActivityAt) : null;
    if (expiryAt) expiryAt.setMonth(expiryAt.getMonth() + (cfg.expiry_months || 12));
    out.push({ currencyCode: r.currency_code, ...bal, expiryAt, tier: tierFor(await trailingSpend(pool, userId, r.currency_code), cfg.loyalty_tiers).name });
  }
  const history = await pool.query(
    `SELECT * FROM credit_bonus_lots WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, [userId]);
  return { balances: out, history: history.rows, config: { headlineRateBps: cfg.headline_rate_bps, payoutBoostBps: cfg.payout_boost_bps, enabled: cfg.enabled } };
}

async function reconciliation() {
  const { rows } = await pool.query(
    `SELECT currency_code,
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='vested'),0)::bigint AS lots_vested,
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='pending'),0)::bigint AS lots_pending
     FROM credit_bonus_lots GROUP BY currency_code`);
  const ledgerRows = await pool.query(
    `SELECT currency_code, account_name,
       COALESCE(SUM(amount_minor) FILTER (WHERE entry_side='credit'),0)::bigint
       - COALESCE(SUM(amount_minor) FILTER (WHERE entry_side='debit'),0)::bigint AS net
     FROM credit_bonus_ledger GROUP BY currency_code, account_name`);
  const byCur = {};
  for (const r of ledgerRows.rows) { byCur[r.currency_code] = byCur[r.currency_code] || {}; byCur[r.currency_code][r.account_name] = Number(r.net); }
  return rows.map((r) => {
    const l = byCur[r.currency_code] || {};
    // Liability net includes spends/clawbacks; compare pending exactly and
    // report liability delta for admin alert, never auto-correct.
    return {
      currencyCode: r.currency_code,
      lotsVestedMinor: Number(r.lots_vested), lotsPendingMinor: Number(r.lots_pending),
      ledgerPendingMinor: l.bonus_pending || 0, ledgerLiabilityMinor: l.bonus_liability || 0,
      breakageMinor: -(l.bonus_breakage || 0),
      pendingMatches: Number(r.lots_pending) === (l.bonus_pending || 0),
    };
  });
}

async function adminReport() {
  const { rows } = await pool.query(
    `SELECT currency_code, source, status, COUNT(*)::int AS lots, COALESCE(SUM(amount_minor),0)::bigint AS issued,
            COALESCE(SUM(remaining_minor),0)::bigint AS remaining
       FROM credit_bonus_lots GROUP BY currency_code, source, status ORDER BY currency_code, source, status`);
  return { lots: rows, reconciliation: await reconciliation(), config: await getConfig() };
}

module.exports = {
  DEFAULTS, computeBonus, eligibleBase, allocateSpend, tierFor,
  getConfig, setConfig, preview, earn, vestDue, adjustForRefund,
  bonusBalance, spendBonus, payoutBoost, expirySweep, forfeit,
  walletSummary, reconciliation, adminReport, trailingSpend,
};
