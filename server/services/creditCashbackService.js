'use strict';
// OxSteed Credit cashback (approved spec 2026-12-15, D-2215..).
// Quality and long-term stability over speed. Money fails closed:
// bonus is a spend-only sub-ledger, never in the cashable balance,
// never withdrawn/converted/Invest. All movements are ledger rows.
const crypto = require('crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const money = require('../validation/money');

const DEFAULTS = {
  enabled: true, headline_rate_bps: 500, commission_cap_fraction_bps: 3333,
  verticals: { jobs: true, food: true, retail: true, other: true },
  payout_boost_bps: 200, payout_boost_monthly_cap_minor: null,
  velocity_daily_cap_minor: null, expiry_months: 12,
  // Per-currency cap overrides (minor units of that currency).
  // The legacy scalar caps are USD-minor denominated and are
  // exponent-scaled for other currencies (capForCurrency), so a
  // 10000 cap is 100.00 USD, 100 JPY and 100.000 KWD in major
  // terms, never a flat minor count across exponents. An explicit
  // per-currency entry wins over the scaled scalar.
  payout_boost_monthly_caps_minor: null,
  velocity_daily_caps_minor: null,
  // Station AML daily caps: per-currency minor-unit maps. The legacy
  // scalars (station_aml_daily_cap_minor, station_customer_daily_
  // cap_minor, station_pin_web_daily_cap_minor and the tier caps) are
  // USD-minor denominated and exponent-scaled per currency, exactly
  // like the velocity/boost caps above; a map entry wins.
  station_aml_daily_caps_minor: null,
  station_customer_daily_caps_minor: null,
  station_pin_web_daily_caps_minor: null,
  station_tier_daily_caps_by_currency_minor: null,
  // Jobs bonus stays pending through the dispute/review window
  // (72h helper-completion confirm / Credit auto-release), D-2224.
  vest_delay_days_jobs: 3,
  // Food bonus stays pending one day past completion (no coded
  // dispute window exists for food orders; refunds claw back at any
  // time), retail through the return window. D-2228/D-2229.
  vest_delay_days_food: 1,
  vest_delay_days_retail: 14,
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
// Currency-aware cap resolution. mapValue is an optional
// { CUR: minor } override in that currency's own minor units;
// scalarValue is the legacy USD-minor cap, exponent-scaled so the
// major-unit ceiling is the same in 0dp/2dp/3dp currencies.
// Returns null when uncapped.
function capForCurrency({ scalarValue = null, mapValue = null, currencyCode }) {
  const cur = String(currencyCode || '').trim().toUpperCase();
  if (mapValue && typeof mapValue === 'object'
    && Number.isSafeInteger(mapValue[cur]) && mapValue[cur] >= 0) {
    return mapValue[cur];
  }
  if (scalarValue == null) return null;
  const scalar = Number(scalarValue);
  if (!Number.isSafeInteger(scalar) || scalar < 0) return null;
  const shift = money.currencyExponent(cur) - 2;
  if (shift === 0) return scalar;
  if (shift > 0) return scalar * (10 ** shift);
  return Math.floor(scalar / (10 ** (-shift)));
}

// These base limits are seeded, not optional. Per-currency override
// maps are intentionally absent until configured (or explicitly null).
const STATION_CONFIRM_REQUIRED = [
  'station_aml_daily_cap_minor', 'station_customer_daily_cap_minor',
  'station_pin_web_daily_cap_minor', 'station_provisional_monthly_cap_htg_minor',
  'station_tier_daily_caps_minor', 'station_provisional_caps_minor',
];
async function getConfig(client = pool, { lockForConfirmation = false } = {}) {
  try {
    if (lockForConfirmation) {
      // This must be the first operation inside the confirmation money
      // transaction: fresh statement snapshot after any preceding writer.
      // A row lock misses INSERT of an absent override. SHARE table mode
      // allows concurrent readers/confirmations but conflicts with the
      // ROW EXCLUSIVE lock automatically taken by every config UPSERT,
      // including old binaries that have not learned this lock protocol.
      await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await client.query('LOCK TABLE credit_cashback_config IN SHARE MODE');
    }
    const { rows } = await client.query('SELECT key, value FROM credit_cashback_config');
    const stored = Object.create(null);
    for (const row of rows) {
      if (typeof row?.key !== 'string' || Object.hasOwn(stored, row.key)) throw Error('invalid config row');
      validateConfigValue(row.key, row.value);
      stored[row.key] = row.value;
    }
    // Treat failure, corruption and an absent master switch as unknown
    // permission. Never invent an enabled decision or a zero earn outcome.
    if (typeof stored.enabled !== 'boolean') throw Error('missing config switch');
    // The pause decision itself requires no money authority. If enabled,
    // every seeded Station control must be present before confirmation.
    if (lockForConfirmation && stored.enabled &&
        STATION_CONFIRM_REQUIRED.some(key => !Object.hasOwn(stored, key))) {
      throw Error('missing Station confirmation controls');
    }
    return { ...DEFAULTS, ...stored };
  } catch {
    fail('Station and cashback settings are unavailable', 'bonus_config_unavailable', 503);
  }
}
const CONFIG_RANGES = {
  headline_rate_bps: [0, 10000], commission_cap_fraction_bps: [0, 10000],
  payout_boost_bps: [0, 10000], expiry_months: [1, 120],
  vest_delay_days_jobs: [0, 90], vest_delay_days_food: [0, 90],
  vest_delay_days_retail: [0, 90],
  station_wholesale_discount_bps: [0, 5000], station_haiti_launch_discount_bps: [0, 5000],
  station_cashout_max_spread_bps: [0, 1000], instant_withdrawal_margin_bps: [0, 10000],
  station_pin_web_daily_cap_minor: [0, 100000000], station_aml_daily_cap_minor: [0, 1000000000],
  station_provisional_monthly_cap_htg_minor: [0, 100000000],
  station_customer_daily_cap_minor: [0, 1000000000], station_haiti_launch_max_agents: [0, 100000],
  payout_boost_monthly_cap_minor: [0, 1000000000], velocity_daily_cap_minor: [0, 1000000000],
  station_master_wholesale_discount_bps: [0, 5000], station_volume_bonus_bps: [0, 5000],
  station_volume_bonus_monthly_cap_minor: [0, 1000000000],
};
function validateConfigValue(key, value) {
  if (key === 'enabled') { if (typeof value !== 'boolean') fail('enabled must be boolean', 'bonus_config_invalid'); return; }
  if (Object.hasOwn(CONFIG_RANGES, key)) {
    if (value === null && ['payout_boost_monthly_cap_minor','velocity_daily_cap_minor','station_master_wholesale_discount_bps','station_volume_bonus_monthly_cap_minor'].includes(key)) return;
    const [lo, hi] = CONFIG_RANGES[key];
    if (!Number.isSafeInteger(value) || value < lo || value > hi) fail(`${key} out of range`, 'bonus_config_invalid');
    return;
  }
  if (key === 'verticals') {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some((v) => typeof v !== 'boolean')) fail('verticals invalid', 'bonus_config_invalid');
    return;
  }
  if (key === 'expiry_warning_days') {
    if (!Array.isArray(value) || value.some((v) => !Number.isSafeInteger(v) || v < 0 || v > 365)) fail('expiry_warning_days invalid', 'bonus_config_invalid');
    return;
  }
  if (key === 'loyalty_tiers') {
    if (!Array.isArray(value) || !value.length || value.some((t) => !t || typeof t.name !== 'string'
      || !Number.isSafeInteger(t.min_trailing_minor) || t.min_trailing_minor < 0
      || !Number.isSafeInteger(t.headline_bps) || t.headline_bps < 0 || t.headline_bps > 10000)) fail('loyalty_tiers invalid', 'bonus_config_invalid');
    return;
  }
  if (key === 'velocity_daily_caps_minor' || key === 'payout_boost_monthly_caps_minor'
    || key === 'station_aml_daily_caps_minor' || key === 'station_customer_daily_caps_minor'
    || key === 'station_pin_web_daily_caps_minor') {
    if (value === null) return;
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.entries(value).some(([cur, v]) => !/^[A-Z]{3}$/.test(cur)
        || !Number.isSafeInteger(v) || v < 0 || v > 1000000000)) {
      fail(`${key} invalid`, 'bonus_config_invalid');
    }
    return;
  }
  if (key === 'station_tier_daily_caps_by_currency_minor') {
    if (value === null) return;
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.entries(value).some(([tier, caps]) => !['starter', 'station', 'master'].includes(tier)
        || !caps || typeof caps !== 'object' || Array.isArray(caps)
        || Object.entries(caps).some(([cur, v]) => !/^[A-Z]{3}$/.test(cur)
          || !Number.isSafeInteger(v) || v < 0 || v > 1000000000))) {
      fail(`${key} invalid`, 'bonus_config_invalid');
    }
    return;
  }
  if (key === 'station_provisional_caps_minor' || key === 'station_tier_daily_caps_minor') {
    // Base station maps contain integer native minor-unit or USD-minor
    // amounts. Never accept arrays/coerced strings/malformed keys as a
    // configured limit and then silently fall back during confirmation.
    const validKey = key === 'station_provisional_caps_minor'
      ? (name) => /^[A-Z]{3}$/.test(name) : (name) => ['starter', 'station', 'master'].includes(name);
    const max = key === 'station_tier_daily_caps_minor'
      ? Math.floor(Number.MAX_SAFE_INTEGER / 10) : Number.MAX_SAFE_INTEGER;
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.entries(value).some(([name, v]) => !validKey(name) || !Number.isSafeInteger(v) || v < 0 || v > max)) {
      fail(`${key} invalid`, 'bonus_config_invalid');
    }
    return;
  }
  if (key === 'station_haiti_launch_until') {
    if (value !== null && (typeof value !== 'string' || Number.isNaN(Date.parse(value)))) fail('station_haiti_launch_until invalid', 'bonus_config_invalid');
  }
}
async function assertEnabled(client = pool, options) {
  const cfg = await getConfig(client, options);
  if (!cfg.enabled) fail('OxSteed Credit cashback and Stations are paused', 'bonus_disabled', 503);
  return cfg;
}
// Journal idempotency keys are capped at 160 chars downstream
// (postJournalTransaction truncates). Truncating a long key makes
// distinct keys that share a 160-char prefix collide: the second
// posting replays the first journal leg while the caller still
// credits inventory/drawn float, creating money. Hash the FULL key
// instead: short keys pass through unchanged (existing replays keep
// working), long keys become prefix + sha256(full key), so two keys
// differing anywhere never share a journal key. Every caller that
// derives a journal key from a user-supplied idempotency key must go
// through this helper (walletMove below, station float journal).
const HASHED_JOURNAL_KEY = /^[^:]{0,40}:h:[0-9a-f]{64}$|^h:[0-9a-f]{64}$/;
function journalKey(key) {
  const full = String(key);
  // A short user-supplied key that literally spells the hashed form
  // (prefix:h:sha256-of-a-long-key) must never collide with that
  // long key's journal leg: hash it again so the crafted spelling
  // lands in a different journal key and the debit actually posts.
  // Only the exact hashed shape is transformed; ordinary short keys
  // pass through so existing replays keep working.
  if (full.length <= 160 && !HASHED_JOURNAL_KEY.test(full)) return full;
  const hash = crypto.createHash('sha256').update(full).digest('hex');
  const prefix = full.split(':')[0].slice(0, 40);
  return prefix ? `${prefix}:h:${hash}` : `h:${hash}`;
}
// A journal replay in a caller that has no prior record of its own
// (boost fund/adjust/close, circle contribution) means the money
// leg already posted for some other operation: abort rather than
// record budget/contribution against money that did not move in
// this transaction. Callers with a prior record validate and
// return that record before ever reaching walletMove.
function assertJournalPosted(result) {
  if (result && (result.replayed || (result.transaction && result.transaction.replayed))) {
    fail('Journal leg already posted without a matching record',
      'bonus_journal_replay_without_record', 409);
  }
}

// One balanced journal leg inside the caller's transaction. Exactly one
// of fromUserId/toUserId may be null (platform treasury escrow leg);
// both set is a wallet-to-wallet transfer. Never both, never neither
// counted twice: inventory/circle/boost records mirror this leg only.
async function walletMove(client, { fromUserId = null, toUserId = null, amountMinor, currencyCode, idempotencyKey, referenceType, referenceId, reason }) {
  const credit = require('./oxsteedCreditService');
  await credit.assertCreditRailEnabled(client);
  const treasury = await credit.ensureAccount(client, { accountType: 'platform_treasury', currencyCode });
  const from = fromUserId ? await credit.ensureAccount(client, { accountType: 'customer_wallet', customerId: fromUserId, currencyCode, allowNonCustomerOwner: true }) : treasury;
  const to = toUserId ? await credit.ensureAccount(client, { accountType: 'customer_wallet', customerId: toUserId, currencyCode, allowNonCustomerOwner: true }) : treasury;
  const type = fromUserId && toUserId ? 'transfer' : fromUserId ? 'cash_out' : 'load';
  // Treasury issuance ('load') requires an administrator actor in the
  // journal guard; the configured service admin is that identity and
  // absence fails closed rather than minting unattributed Credit.
  const serviceAdminId = process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID || null;
  if (type === 'load' && !serviceAdminId) fail('Credit service admin is not configured', 'credit_service_admin_required', 503);
  return credit.postJournalTransaction(client, {
    transactionType: type, debitAccountId: from.id, creditAccountId: to.id,
    amountCents: amountMinor, currencyCode, idempotencyKey: journalKey(idempotencyKey),
    actorType: type === 'load' ? 'admin' : 'system',
    actorUserId: type === 'load' ? serviceAdminId : (fromUserId || toUserId || null),
    referenceType, referenceId: referenceId ? String(referenceId) : null,
    reason, description: reason, metadata: { cashbackStations: true },
  });
}

// Merchant boost journal keys (fix11 B, key planting): the journal
// idempotency namespace is global, and boost fund/refund/close keys
// were `boost-fund|boost-refund|boost-close:<rawKey>` with a
// user-supplied (or fully predictable default boostId[:budget]) raw
// key. Another owner could plant a victim's predictable key through
// their own boost operation; the victim walletMove then replayed and
// assertJournalPosted aborted, blocking funding/adjust/close. The
// stored journal key is now scoped by kind + owner + business/boost
// entity and carries only sha256(kind|owner|entity|rawKey), mirroring
// fix10 station scoping: the same raw key executes independently per
// owner, entity and kind (create vs increase vs decrease vs close),
// a crafted raw key (including the exact hashed journalKey shape)
// cannot spell another operation's key, and same owner+entity+kind+
// raw retry still replays and aborts with no double fund/refund.
// Legacy rows posted pre-fix under the unscoped key are checked
// before (and again after, to catch a concurrent legacy writer that
// committed while our walletMove waited on the account locks; the
// abort then rolls the scoped leg back) posting: a legacy row that
// is verifiably THIS operation (merchant_boost reference to this
// boost, or for create to a boost of this owner+business, matching
// reason and the owner wallet on the money side) aborts the retry
// instead of posting money twice; a legacy row belonging to another
// owner/entity/kind (including a planted one) is ignored and never
// blocks the scoped operation.
const BOOST_OP_LEGACY_PREFIX = {
  create: 'boost-fund', increase: 'boost-fund',
  decrease: 'boost-refund', close: 'boost-close',
};
function boostOpJournalKey(kind, ownerUserId, entityId, rawKey) {
  const digest = crypto.createHash('sha256')
    .update(`${kind}|${String(ownerUserId).toLowerCase()}|${String(entityId).toLowerCase()}|${String(rawKey)}`)
    .digest('hex');
  return `boost-op:${kind}:${digest}`;
}
async function legacyBoostJournalOurs(client, { kind, ownerUserId, entityId, rawKey, reason, ownerSide }) {
  const legacyKey = journalKey(`${BOOST_OP_LEGACY_PREFIX[kind]}:${String(rawKey)}`);
  const { rows } = await client.query(
    `SELECT t.reference_id, t.reason,
            debit.customer_id AS debit_customer_id,
            credit.customer_id AS credit_customer_id
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts debit ON debit.id = t.debit_account_id
       JOIN oxsteed_credit_accounts credit ON credit.id = t.credit_account_id
      WHERE t.idempotency_key = $1 AND t.reference_type = 'merchant_boost'`,
    [legacyKey]);
  const row = rows[0];
  if (!row || row.reason !== reason || !row.reference_id) return false;
  const ownerAccountCustomer = ownerSide === 'debit' ? row.debit_customer_id : row.credit_customer_id;
  if (String(ownerAccountCustomer) !== String(ownerUserId)) return false;
  if (kind !== 'create') {
    return String(row.reference_id).toLowerCase() === String(entityId).toLowerCase();
  }
  // Create references the boost it funded: ours only if that boost
  // belongs to this owner and business (entityId is the business).
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.reference_id)) return false;
  const boost = await client.query(
    'SELECT id FROM credit_merchant_boosts WHERE id=$1 AND owner_user_id=$2 AND business_id=$3',
    [row.reference_id, ownerUserId, entityId]);
  return !!boost.rows[0];
}
async function boostWalletMove(client, { kind, ownerUserId, entityId, rawKey, reason, ...move }) {
  const ownerSide = move.fromUserId ? 'debit' : 'credit';
  const legacyArgs = { kind, ownerUserId, entityId, rawKey, reason, ownerSide };
  // Serialize same-raw-key boost operations (also against a retry of
  // our own operation) so the legacy check and scoped posting are
  // atomic with respect to other scoped writers.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
    [`boost-idem:${BOOST_OP_LEGACY_PREFIX[kind]}:${String(rawKey)}`]);
  if (await legacyBoostJournalOurs(client, legacyArgs)) {
    fail('Journal leg already posted without a matching record',
      'bonus_journal_replay_without_record', 409);
  }
  const result = await walletMove(client, {
    ...move, reason,
    idempotencyKey: boostOpJournalKey(kind, ownerUserId, entityId, rawKey),
  });
  assertJournalPosted(result);
  if (await legacyBoostJournalOurs(client, legacyArgs)) {
    fail('Journal leg already posted without a matching record',
      'bonus_journal_replay_without_record', 409);
  }
  return result;
}
async function setConfig({ key, value, actorUserId }) {
  if (!(key in DEFAULTS) && !key.startsWith('station_') && key !== 'instant_withdrawal_margin_bps') {
    fail('Unknown cashback config key', 'bonus_config_key_unknown');
  }
  validateConfigValue(key, value);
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
  const headline = cfg.headline_rate_bps + Math.max(0, tier.headline_bps - (cfg.loyalty_tiers[0]?.headline_bps || 0));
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

// Future bonus fills the negative clawback offset first: the lot's
// remaining is reduced and the journal balances liability against the
// offset receivable. Returns the filled amount.
async function fillNegativeOffset(client, lot, idemBase) {
  if (lot.status !== 'vested' || Number(lot.remaining_minor) <= 0) return 0;
  const acct = await client.query(
    'SELECT negative_offset_minor FROM credit_bonus_accounts WHERE user_id=$1 AND currency_code=$2 FOR UPDATE',
    [lot.user_id, lot.currency_code]);
  const offset = acct.rows[0] ? Number(acct.rows[0].negative_offset_minor) : 0;
  const fill = Math.min(offset, Number(lot.remaining_minor));
  if (fill <= 0) return 0;
  await client.query('UPDATE credit_bonus_accounts SET negative_offset_minor = negative_offset_minor - $3, updated_at=NOW() WHERE user_id=$1 AND currency_code=$2',
    [lot.user_id, lot.currency_code, fill]);
  await client.query('UPDATE credit_bonus_lots SET remaining_minor = remaining_minor - $2, updated_at=NOW() WHERE id=$1', [lot.id, fill]);
  lot.remaining_minor = Number(lot.remaining_minor) - fill;
  await ledger(client, { account: 'bonus_liability', side: 'debit', amount: fill, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: 'bonus_offset_fill', idem: `${idemBase}:offset-fill` });
  await ledger(client, { account: 'bonus_clawback_offset', side: 'credit', amount: fill, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: 'bonus_offset_fill', idem: `${idemBase}:offset-fill` });
  return fill;
}

// Earn at completion. Idempotent per idempotency key: EVERY outcome,
// including zero earns, is recorded in credit_bonus_earn_events and a
// replay returns the recorded outcome instead of re-deciding. That
// matters when the platform bonus is zero but a merchant boost issued
// (no platform lot exists to replay on) and when a zero was decided
// while the kill switch was off. Related-party, velocity, kill switch
// and vertical gates fail closed to zero with an honest reason. The
// velocity cap applies to the PLATFORM bonus only; a merchant boost
// is merchant-funded and issues even when platform bonus is zero
// (zero-commission food/retail orders).
//
// DECISION (D-2243, flippable): a recorded zero is TERMINAL for
// that idempotency key, including kill-switch-off, vertical-off
// and velocity-cap zeros. Re-enabling the program or waiting for
// the next velocity day does not retroactively earn a completed
// transaction on replay; that keeps replay from re-deciding (and
// from double-issuing a merchant boost) and matches preview,
// which hid the bonus while the gate was closed. Flipping this
// needs a superseding earn-event design, not a replay change.
async function recordEarnEvent(client, input, cur, base, commission, outcome) {
  const { rows } = await client.query(
    `INSERT INTO credit_bonus_earn_events
       (user_id, currency_code, vertical, merchant_business_id, reference_type, reference_id,
        eligible_base_minor, commission_minor, platform_bonus_minor, merchant_bonus_minor,
        outcome, reason, idempotency_key, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb) RETURNING *`,
    [input.userId, cur, input.vertical || 'other', input.merchantBusinessId || null,
     input.referenceType || null, input.referenceId || null, base, commission,
     outcome.bonusMinor || 0, outcome.merchantMinor || 0,
     outcome.earned ? 'earned' : 'zero', outcome.reason || outcome.platformReason || null,
     input.idempotencyKey,
     JSON.stringify({
       tier: outcome.tier || null, velocityCapped: !!outcome.velocityCapped,
       rateBps: outcome.rateBps || 0, platformReason: outcome.platformReason || null,
       platformLotId: outcome.lot ? outcome.lot.id : null,
       merchantLotId: outcome.merchantLot ? outcome.merchantLot.id : null,
     })]);
  return rows[0];
}
async function earnReplay(client, event) {
  const meta = event.metadata || {};
  const lotById = async (id) => {
    if (!id) return null;
    const { rows } = await client.query('SELECT * FROM credit_bonus_lots WHERE id=$1', [id]);
    return rows[0] || null;
  };
  const lot = await lotById(meta.platformLotId);
  const merchantLot = await lotById(meta.merchantLotId);
  const bonusMinor = Number(event.platform_bonus_minor);
  const merchantMinor = Number(event.merchant_bonus_minor);
  return {
    earned: event.outcome === 'earned', replay: true, event,
    reason: event.outcome === 'earned' ? undefined : event.reason,
    platformReason: meta.platformReason || undefined,
    lot, merchantLot, bonusMinor, merchantMinor,
    totalMinor: bonusMinor + merchantMinor,
    rateBps: meta.rateBps || 0, tier: meta.tier || undefined,
    velocityCapped: !!meta.velocityCapped,
  };
}
async function earn(input) {
  const cur = currency(input.currencyCode);
  const base = minor(input.eligibleBaseMinor, 'eligibleBaseMinor', { allowZero: true });
  const commission = minor(input.commissionMinor, 'commissionMinor', { allowZero: true });
  if (!input.userId || !input.idempotencyKey) fail('userId and idempotencyKey are required', 'bonus_earn_invalid');
  const cfg = await getConfig();
  return withTransaction(pool, async (client) => {
    // Serialize same-key earns so a concurrent retry replays the
    // recorded outcome instead of racing the unique constraints.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bonus-earn:${input.idempotencyKey}`]);
    const priorEvent = await client.query(
      'SELECT * FROM credit_bonus_earn_events WHERE idempotency_key=$1', [input.idempotencyKey]);
    if (priorEvent.rows[0]) return earnReplay(client, priorEvent.rows[0]);
    // Pre-wiring earns have lots but no event row; replay on the lot.
    const existing = await client.query('SELECT * FROM credit_bonus_lots WHERE idempotency_key=$1', [input.idempotencyKey]);
    if (existing.rows[0]) {
      const merchant = await client.query('SELECT * FROM credit_bonus_lots WHERE idempotency_key=$1', [`${input.idempotencyKey}:merchant`]);
      const merchantLot = merchant.rows[0] || null;
      return {
        earned: true, replay: true, lot: existing.rows[0], merchantLot,
        bonusMinor: Number(existing.rows[0].amount_minor),
        merchantMinor: merchantLot ? Number(merchantLot.amount_minor) : 0,
        totalMinor: Number(existing.rows[0].amount_minor) + (merchantLot ? Number(merchantLot.amount_minor) : 0),
      };
    }
    const zero = async (reason, extra = {}) => {
      const outcome = { earned: false, reason, bonusMinor: 0, merchantMinor: 0, totalMinor: 0, ...extra };
      outcome.event = await recordEarnEvent(client, input, cur, base, commission, outcome);
      return outcome;
    };
    if (!cfg.enabled || cfg.verticals[input.vertical || 'other'] === false) return zero('disabled');
    // Caller-declared ineligibility that is not a rate outcome (for
    // example a cash/offline job, D-2223): recorded durably with its
    // honest reason instead of a misleading below_minor_unit, and no
    // merchant boost issues on an ineligible transaction.
    if (input.zeroReason) {
      if (!['cash_paid', 'comped'].includes(input.zeroReason)) fail('zeroReason is not recognized', 'bonus_earn_invalid');
      return zero(input.zeroReason);
    }
    // Platform-only ineligibility (food/retail orders with no real
    // platform commission, D-2227): platform bonus is zero with its
    // honest reason, but a merchant-funded boost may still issue
    // because the merchant, not the platform, funds it.
    let platformZeroReason = null;
    if (input.platformZeroReason) {
      if (!['no_platform_commission'].includes(input.platformZeroReason)) fail('platformZeroReason is not recognized', 'bonus_earn_invalid');
      platformZeroReason = input.platformZeroReason;
    }
    if (input.relatedParty) return zero('related_party');
    const tier = tierFor(await trailingSpend(client, input.userId, cur), cfg.loyalty_tiers);
    const headline = cfg.headline_rate_bps + Math.max(0, tier.headline_bps - (cfg.loyalty_tiers[0]?.headline_bps || 0));
    let { bonusMinor, rateBps } = platformZeroReason
      ? { bonusMinor: 0, rateBps: 0 }
      : computeBonus({ eligibleBaseMinor: base, commissionMinor: commission, headlineBps: headline, capFractionBps: cfg.commission_cap_fraction_bps });
    let velocityCapped = false;
    const velocityCapMinor = capForCurrency({
      scalarValue: cfg.velocity_daily_cap_minor,
      mapValue: cfg.velocity_daily_caps_minor, currencyCode: cur,
    });
    if (velocityCapMinor != null && bonusMinor > 0) {
      // Serialize velocity accounting per user/currency (fix
      // round 2 MED): the same-key lock above does not stop two
      // concurrent earns under different keys from both reading
      // the same daily total and both issuing past the cap.
      // Held to transaction end, so the second earn sums the
      // first earn's committed lot. Only taken when a cap is
      // configured, so uncapped earns stay parallel.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [`bonus-velocity:${input.userId}:${cur}`]);
      const { rows } = await client.query(
        `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_bonus_lots
          WHERE user_id=$1 AND currency_code=$2 AND source='cashback' AND created_at >= date_trunc('day', NOW())`,
        [input.userId, cur]);
      const room = Math.max(0, velocityCapMinor - Number(rows[0].total));
      if (bonusMinor > room) { bonusMinor = room; velocityCapped = true; }
    }
    const platformReason = bonusMinor > 0 ? undefined
      : platformZeroReason || (velocityCapped ? 'velocity_cap' : 'below_minor_unit');
    const vestAt = input.vestAt ? new Date(input.vestAt) : new Date();
    const status = vestAt <= new Date() ? 'vested' : 'pending';
    let lot = null;
    if (bonusMinor > 0) {
      const { rows } = await client.query(
        `INSERT INTO credit_bonus_lots
           (user_id, currency_code, source, status, amount_minor, remaining_minor, eligible_base_minor,
            commission_minor, rate_bps, vertical, merchant_business_id, reference_type, reference_id, idempotency_key, vest_at, metadata)
         VALUES ($1,$2,'cashback',$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb) RETURNING *`,
        [input.userId, cur, status, bonusMinor, base, commission, rateBps,
         input.vertical || 'other', input.merchantBusinessId || null, input.referenceType || null,
         input.referenceId || null, input.idempotencyKey, vestAt.toISOString(),
         JSON.stringify({ tier: tier.name, velocityCapped })]);
      lot = rows[0];
      await ledger(client, { account: 'bonus_expense_platform', side: 'debit', amount: bonusMinor, currencyCode: cur, userId: input.userId, lotId: lot.id, reason: 'cashback_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:earn` });
      await ledger(client, { account: status === 'vested' ? 'bonus_liability' : 'bonus_pending', side: 'credit', amount: bonusMinor, currencyCode: cur, userId: input.userId, lotId: lot.id, reason: 'cashback_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:earn` });
    }
    // Merchant boost: hold budget at earn, fund at vest. Issues even
    // when the platform bonus is zero; the velocity cap never applies
    // to merchant-funded bonus.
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
            [input.userId, cur, status, mMinor, base, boost.rows[0].rate_bps, input.vertical || 'other',
             input.merchantBusinessId, input.referenceType || null, input.referenceId || null,
             `${input.idempotencyKey}:merchant`, vestAt.toISOString(), JSON.stringify({ boostId: boost.rows[0].id })]);
          merchantLot = ins.rows[0];
          await ledger(client, { account: 'bonus_expense_merchant', side: 'debit', amount: mMinor, currencyCode: cur, userId: input.userId, lotId: merchantLot.id, reason: 'merchant_boost_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:merchant` });
          await ledger(client, { account: status === 'vested' ? 'bonus_liability' : 'bonus_pending', side: 'credit', amount: mMinor, currencyCode: cur, userId: input.userId, lotId: merchantLot.id, reason: 'merchant_boost_earn', refType: input.referenceType, refId: input.referenceId, idem: `${input.idempotencyKey}:merchant` });
          if (status === 'vested') {
            await client.query('UPDATE credit_merchant_boosts SET held_minor = held_minor - $2, spent_minor = spent_minor + $2 WHERE id=$1', [boost.rows[0].id, mMinor]);
          }
        }
      }
    }
    const merchantMinor = merchantLot ? Number(merchantLot.amount_minor) : 0;
    if (bonusMinor <= 0 && merchantMinor <= 0) {
      return zero(platformReason, { tier: tier.name, velocityCapped, rateBps });
    }
    if (lot) await fillNegativeOffset(client, lot, input.idempotencyKey);
    if (merchantLot) await fillNegativeOffset(client, merchantLot, `${input.idempotencyKey}:merchant`);
    await touchActivity(client, input.userId, cur);
    const outcome = {
      earned: true, lot, merchantLot, bonusMinor, merchantMinor,
      totalMinor: bonusMinor + merchantMinor, rateBps, tier: tier.name,
      velocityCapped, platformReason,
    };
    outcome.event = await recordEarnEvent(client, input, cur, base, commission, outcome);
    return outcome;
  }, 'bonus_earn');
}

// Vest due pending lots; negative offset fills first.
// Returns { vested, lots: [{ userId, currencyCode, amountMinor,
// grossMinor, lotId, source }] } where amountMinor is the spendable
// increment after any negative-offset fill (what a vest notification
// may honestly claim) and grossMinor is the lot remaining at vest.
async function vestDue({ limit = 200 } = {}) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM credit_bonus_lots WHERE status='pending' AND vest_at <= NOW()
        ORDER BY vest_at LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit]);
    let vested = 0; const lots = [];
    for (const lot of rows) {
      await client.query(`UPDATE credit_bonus_lots SET status='vested', vested_at=NOW(), updated_at=NOW() WHERE id=$1`, [lot.id]);
      await ledger(client, { account: 'bonus_pending', side: 'debit', amount: Number(lot.remaining_minor), currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: 'bonus_vest', idem: `vest:${lot.id}` });
      await ledger(client, { account: 'bonus_liability', side: 'credit', amount: Number(lot.remaining_minor), currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: 'bonus_vest', idem: `vest:${lot.id}` });
      if (lot.source === 'merchant_boost' && lot.metadata && lot.metadata.boostId) {
        // Vest spends the actual remaining (partial clawback may have
        // shrunk it); the clawed part was already released from held.
        await client.query('UPDATE credit_merchant_boosts SET held_minor = GREATEST(0, held_minor - $2), spent_minor = spent_minor + $2 WHERE id=$1',
          [lot.metadata.boostId, Number(lot.remaining_minor)]);
      }
      lot.status = 'vested';
      const grossMinor = Number(lot.remaining_minor);
      await fillNegativeOffset(client, lot, `vest:${lot.id}`);
      lots.push({
        userId: lot.user_id, currencyCode: lot.currency_code,
        amountMinor: Number(lot.remaining_minor), grossMinor,
        lotId: lot.id, source: lot.source,
      });
      vested += 1;
    }
    return { vested, lots };
  }, 'bonus_vest');
}

// Refund/chargeback adjustment: pending cancels, vested claws back,
// spent portion becomes negative offset. Cashable never touched.
//
// Cumulative idempotency (HIGH1): the lot metadata records
// clawedMinor (from-remaining + offset) and offsetMinor actually
// applied, and the due amount is target minus that record. The old
// derivation (amount - remaining - spentMinor) ignored the offset
// leg, so replaying a refund whose lot was spent re-applied the
// negative offset and the merchant escrow release on every replay.
// Lots clawed before clawedMinor existed fall back to the ledger:
// the expense-credit legs of claw:/claw-offset: entries sum to the
// due amounts already applied. The recorded value is the max of
// the two, capped at the lot amount, so neither source can make a
// replay claw twice and a lower later fraction is a no-op.
async function adjustForRefund({ referenceType, referenceId, refundFractionBps = 10000, reason = 'refund' }) {
  const bps = Math.min(10000, Math.max(0, Math.floor(Number(refundFractionBps) || 0)));
  return withTransaction(pool, async (client) => {
    // Serialize adjustments for one reference so concurrent refund
    // hooks cannot both read the same clawedMinor and double-apply.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
      [`bonus-claw:${referenceType}:${referenceId}`]);
    // Restore lots created before they carried the earn reference
    // are found through restoredFromLotId lineage to this
    // reference's lots, so restored bonus is clawed on the next
    // refund of the earn transaction either way.
    const { rows } = await client.query(
      `SELECT * FROM credit_bonus_lots
        WHERE status IN ('pending','vested','expired','forfeited')
          AND ((reference_type=$1 AND reference_id=$2)
            OR (source='restore' AND metadata->>'restoredFromLotId' IN (
                  SELECT id::text FROM credit_bonus_lots
                   WHERE reference_type=$1 AND reference_id=$2 AND source <> 'restore')))
        ORDER BY id FOR UPDATE`,
      [referenceType, String(referenceId)]);
    let clawed = 0; let offset = 0; const details = [];
    // Restore lots carry the spent share of a dead original lot;
    // the original's terminal claw must not take that share again.
    const restoredByOriginal = new Map();
    for (const r of rows) {
      if (r.source === 'restore' && r.metadata?.restoredFromLotId) {
        const k = String(r.metadata.restoredFromLotId);
        restoredByOriginal.set(k, (restoredByOriginal.get(k) || 0) + Number(r.amount_minor));
      }
    }
    for (const lot of rows) {
      const amount = Number(lot.amount_minor);
      const target = Math.floor((amount * bps) / 10000);
      const meta = lot.metadata || {};
      let alreadyAdjusted = Math.max(0, Math.floor(Number(meta.clawedMinor) || 0));
      if (target > 0) {
        // Cumulative cap across claw paths (fix round 2 MED):
        // already-clawed is the max of the metadata record
        // (which includes any inherited offset on a restore lot)
        // and the ledger claw legs, capped at the lot amount
        // below, so no combination of partial claw, expiry and
        // restore-lot lineage can claw more than the lot holds.
        // Expired/forfeited lots are excluded from the selection
        // above, so their terminal remaining is never re-clawed
        // as offset either.
        const { rows: ledgerRows } = await client.query(
          `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total
             FROM credit_bonus_ledger
            WHERE lot_id=$1 AND entry_side='credit'
              AND account_name IN ('bonus_expense_platform','bonus_expense_merchant')
              AND (idempotency_key LIKE 'claw:' || $1::text || ':%'
                OR idempotency_key LIKE 'claw-offset:' || $1::text || ':%')`,
          [lot.id]);
        alreadyAdjusted = Math.max(alreadyAdjusted, Number(ledgerRows[0]?.total || 0));
      }
      alreadyAdjusted = Math.min(amount, alreadyAdjusted);
      // Expired/forfeited lots: terminal remaining already went to
      // breakage and is never re-clawed, but the spent share still
      // owes offset on an earn-refund (fix round 3 MED).
      const terminalRemaining = ['expired', 'forfeited'].includes(lot.status)
        ? Math.max(0, Math.floor(Number(meta.expiredMinor ?? meta.forfeitedMinor) || 0))
        : 0;
      const restoredShare = terminalRemaining > 0 || ['expired', 'forfeited'].includes(lot.status)
        ? (restoredByOriginal.get(String(lot.id)) || 0) : 0;
      const due = Math.max(0,
        Math.min(target, amount - terminalRemaining - restoredShare) - alreadyAdjusted);
      if (due <= 0) continue;
      const fromRemaining = Math.min(due, Number(lot.remaining_minor));
      const shortfall = due - fromRemaining;
      const newRemaining = Number(lot.remaining_minor) - fromRemaining;
      const newStatus = lot.status === 'pending' && newRemaining === 0 ? 'cancelled' : lot.status;
      const isMerchant = lot.source === 'merchant_boost' || Boolean(meta.boostId);
      const expenseAccount = isMerchant ? 'bonus_expense_merchant' : 'bonus_expense_platform';
      await client.query(
        `UPDATE credit_bonus_lots
            SET remaining_minor=$2, status=$3,
                metadata = metadata || $4::jsonb, updated_at=NOW()
          WHERE id=$1`,
        [lot.id, newRemaining, newStatus, JSON.stringify({
          clawedMinor: alreadyAdjusted + due,
          offsetMinor: Math.max(0, Math.floor(Number(meta.offsetMinor) || 0)) + shortfall,
        })]);
      const acct = lot.status === 'pending' ? 'bonus_pending' : 'bonus_liability';
      await ledger(client, { account: acct, side: 'debit', amount: fromRemaining, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: `bonus_${reason}`, refType: referenceType, refId: String(referenceId), idem: `claw:${lot.id}:${bps}:${reason}` });
      await ledger(client, { account: expenseAccount, side: 'credit', amount: fromRemaining, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: `bonus_${reason}`, refType: referenceType, refId: String(referenceId), idem: `claw:${lot.id}:${bps}:${reason}` });
      if (shortfall > 0) {
        await client.query(
          `INSERT INTO credit_bonus_accounts (user_id, currency_code, negative_offset_minor) VALUES ($1,$2,$3)
           ON CONFLICT (user_id, currency_code) DO UPDATE SET negative_offset_minor = credit_bonus_accounts.negative_offset_minor + $3, updated_at=NOW()`,
          [lot.user_id, lot.currency_code, shortfall]);
        await ledger(client, { account: 'bonus_clawback_offset', side: 'debit', amount: shortfall, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: `bonus_${reason}_offset`, refType: referenceType, refId: String(referenceId), idem: `claw-offset:${lot.id}:${bps}:${reason}` });
        await ledger(client, { account: expenseAccount, side: 'credit', amount: shortfall, currencyCode: lot.currency_code, userId: lot.user_id, lotId: lot.id, reason: `bonus_${reason}_offset`, refType: referenceType, refId: String(referenceId), idem: `claw-offset:${lot.id}:${bps}:${reason}` });
        offset += shortfall;
      }
      if (meta.boostId && due > 0) {
        // Restore the merchant escrow: pending lots release held, vested
        // lots release spent. Funds stay in treasury escrow for the boost
        // (or return to the owner on close), never double-counted. A
        // restore lot carrying the original boostId releases the same
        // escrow when the earn reference is refunded after a restore.
        const col = lot.status === 'pending' ? 'held_minor' : 'spent_minor';
        await client.query(`UPDATE credit_merchant_boosts SET ${col} = GREATEST(0, ${col} - $2), updated_at=NOW() WHERE id=$1`,
          [meta.boostId, due]);
      }
      clawed += fromRemaining;
      details.push({
        userId: lot.user_id, currencyCode: lot.currency_code, lotId: lot.id,
        source: lot.source, clawedMinor: fromRemaining, offsetMinor: shortfall,
      });
    }
    // details lets the notification layer tell each owner exactly
    // what was clawed (clawedMinor + offsetMinor per lot).
    return { clawedMinor: clawed, offsetMinor: offset, lots: rows.length, details };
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

// Shared spend/restore serialization (fix round 2 HIGH): spend
// (fresh and replay) and restore for one purchase reference take
// the same advisory lock, in the same order (own idempotency-key
// lock first, then this reference lock, then allocation/lot rows).
// A replay therefore never reads restored_minor while a restore
// for the same reference is mid-flight, and a restore never walks
// allocations a replay is re-binding. The lock is transaction
// scoped; the stale hire-failed restore that lands after a
// successful re-hire is stopped separately by the job-row guard in
// restoreSpentBonus, which serializes against the whole hire
// transaction instead of only the spend transaction.
function spendRestoreLockKey(userId, cur, referenceType, referenceId) {
  return `bonus-restore-ref:${userId}:${cur}:${referenceType}:${referenceId}`;
}
async function lockSpendRestoreRef(client, userId, cur, referenceType, referenceId) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
    [spendRestoreLockKey(userId, cur, referenceType, referenceId)]);
}

// Allocations for one purchase reference joined to their lots,
// locked in allocation order. Caller must hold the reference lock.
async function loadAllocationsForRestore(client, {
  userId, cur, referenceType, referenceId, spendIdempotencyKey = null,
}) {
  const { rows } = await client.query(
    `SELECT a.*, l.status AS lot_status, l.remaining_minor AS lot_remaining_minor,
            l.amount_minor AS lot_amount_minor, l.metadata AS lot_metadata, l.source AS lot_source,
            l.reference_type AS lot_reference_type, l.reference_id AS lot_reference_id
       FROM credit_bonus_spend_allocations a
       JOIN credit_bonus_lots l ON l.id = a.lot_id
      WHERE a.user_id=$1 AND a.currency_code=$2 AND a.reference_type=$3 AND a.reference_id=$4
        AND ($5::text IS NULL OR a.spend_idempotency_key = $5)
      ORDER BY a.lot_id, a.id FOR UPDATE OF a, l`,
    [userId, cur, referenceType, String(referenceId), spendIdempotencyKey]);
  // Lock order stays lot-id (global, deadlock-free); application
  // order is spend order (allocation id). Sorting by the random
  // lot UUID alone made partial restores re-credit lots in coin-
  // flip order instead of exact spend order (fix round 4 CI).
  return rows.sort((x, y) => Number(x.id) - Number(y.id));
}

// Re-credit up to `due` of unrestored allocation amount, exact
// lots in spend order; a dead original lot lands in a new vested
// restore lot carrying the earn reference. Shared by
// restoreSpentBonus and by the spend-replay excess cap, so both
// paths restore identically inside their own transaction.
async function applyRestoreAllocations(client, {
  userId, cur, referenceType, referenceId, allocs, due, idempotencyKey,
}) {
  const restoredAllocations = [];
  let restored = 0;
  let left = due;
  for (const alloc of allocs) {
    if (left <= 0) break;
    const unrestored = Number(alloc.amount_minor) - Number(alloc.restored_minor);
    if (unrestored <= 0) continue;
    const give = Math.min(left, unrestored);
    let restoredLotId = alloc.lot_id;
    if (alloc.lot_status === 'vested') {
      // Re-credit the exact lot. remaining + give can never exceed
      // the lot amount (give <= spent from this lot not yet
      // restored); the guard fails closed if that invariant broke.
      const upd = await client.query(
        `UPDATE credit_bonus_lots
            SET remaining_minor = remaining_minor + $2,
                metadata = metadata || $3::jsonb, updated_at = NOW()
          WHERE id = $1 AND remaining_minor + $2 <= amount_minor
          RETURNING remaining_minor`,
        [alloc.lot_id, give, JSON.stringify({
          spentMinor: Math.max(0, Number((alloc.lot_metadata || {}).spentMinor || 0) - give),
        })]);
      if (!upd.rows[0]) fail('Bonus lot restore would exceed the lot amount', 'bonus_restore_exceeds_lot', 409);
    } else {
      // Expired, forfeited or cancelled original: new vested
      // restore lot. It carries the ORIGINAL lot's earn reference
      // (and boostId), not the spend reference, so a later refund
      // of the earn transaction claws the restored bonus back via
      // adjustForRefund instead of it surviving in a lot no claw
      // path can see. The spend reference stays in metadata and
      // on the allocation, which is what restore accounting keys
      // on. Lots with no earn reference keep the spend reference.
      //
      // Inherited claw (fix round 2 MED): a partial earn-refund
      // claw that landed while this bonus was spent recorded its
      // spent share as offsetMinor on the original lot. That
      // share was already clawed once, so the restore lot starts
      // with clawedMinor/offsetMinor at the inherited offset and
      // a later full claw takes only the difference; without
      // this, partial claw 50 (offset) + expiry + restore 100 +
      // full claw 100 clawed 150 on a 100 lot. Only the offset
      // share inherits, never the from-remaining share: that
      // share came out of unspent remaining and is not part of
      // the restored amount. Sibling restore lots from the same
      // original share one inherited budget, capped at the
      // original offset, so splitting a restore cannot multiply
      // the inheritance.
      const origOffset = Math.max(0, Math.floor(Number((alloc.lot_metadata || {}).offsetMinor) || 0));
      let inherited = 0;
      if (origOffset > 0) {
        const { rows: sib } = await client.query(
          `SELECT COALESCE(SUM((metadata->>'inheritedOffsetMinor')::bigint),0)::bigint AS total
             FROM credit_bonus_lots
            WHERE source='restore' AND metadata->>'restoredFromLotId' = $1
              AND COALESCE(metadata->>'inheritedOffsetMinor', '') ~ '^[0-9]+$'`,
          [String(alloc.lot_id)]);
        inherited = Math.min(give, Math.max(0, origOffset - Number(sib[0]?.total || 0)));
      }
      const ins = await client.query(
        `INSERT INTO credit_bonus_lots
           (user_id, currency_code, source, status, amount_minor, remaining_minor,
            reference_type, reference_id, idempotency_key, vest_at, vested_at, metadata)
         VALUES ($1,$2,'restore','vested',$3,$3,$4,$5,$6,NOW(),NOW(),$7::jsonb) RETURNING id`,
        [userId, cur, give,
         alloc.lot_reference_type || referenceType,
         alloc.lot_reference_id || String(referenceId),
         `${journalKey(`restore-lot:${idempotencyKey}`)}:${alloc.id}`,
         JSON.stringify({
           restoredFromLotId: alloc.lot_id, allocationId: alloc.id,
           originalLotStatus: alloc.lot_status,
           spendReferenceType: referenceType,
           spendReferenceId: String(referenceId),
           clawedMinor: inherited, offsetMinor: inherited,
           inheritedOffsetMinor: inherited,
           ...((alloc.lot_metadata || {}).boostId
             ? { boostId: alloc.lot_metadata.boostId } : {}),
         })]);
      restoredLotId = ins.rows[0].id;
    }
    await client.query(
      'UPDATE credit_bonus_spend_allocations SET restored_minor = restored_minor + $2, updated_at=NOW() WHERE id=$1',
      [alloc.id, give]);
    alloc.restored_minor = Number(alloc.restored_minor) + give;
    // Balanced reversal of the spend settlement leg.
    await ledger(client, { account: 'bonus_expense_platform', side: 'debit', amount: give, currencyCode: cur, userId, lotId: restoredLotId, reason: 'bonus_spend_restore', refType: referenceType, refId: String(referenceId), idem: journalKey(`restore:${idempotencyKey}:${alloc.id}`) });
    await ledger(client, { account: 'bonus_liability', side: 'credit', amount: give, currencyCode: cur, userId, lotId: restoredLotId, reason: 'bonus_spend_restore', refType: referenceType, refId: String(referenceId), idem: journalKey(`restore:${idempotencyKey}:${alloc.id}`) });
    restoredAllocations.push({ allocationId: alloc.id, lotId: alloc.lot_id, restoredLotId, amountMinor: give });
    restored += give;
    left -= give;
  }
  return { restored, restoredAllocations };
}

// Spend bonus as tender (bonus first). Caller settles merchant in full;
// this debits bonus liability only. Idempotent. Every lot consumed
// writes a credit_bonus_spend_allocations row so a later refund can
// restore the exact lots via restoreSpentBonus.
async function spendBonus({ userId, currencyCode, amountMinor, referenceType, referenceId, idempotencyKey }) {
  const cur = currency(currencyCode);
  const amount = minor(amountMinor, 'amountMinor');
  if (!idempotencyKey) fail('idempotencyKey is required', 'bonus_spend_invalid');
  if (!referenceType || !referenceId) fail('A real purchase reference is required to spend Bonus Credit', 'bonus_spend_reference_required', 409);
  await assertEnabled();
  return withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bonus-spend:${idempotencyKey}`]);
    // Serialize against restores of this reference before reading
    // any allocation state (fix round 2 HIGH).
    await lockSpendRestoreRef(client, userId, cur, referenceType, referenceId);
    const prior = await client.query('SELECT * FROM credit_bonus_ledger WHERE idempotency_key=$1 AND account_name=$2', [`spend:${idempotencyKey}`, 'bonus_liability']);
    if (prior.rows[0]) {
      // A replay binds to the original spender/currency/reference;
      // the same key presented by anyone else fails closed instead
      // of handing them the original tender as a discount.
      const priorRow = prior.rows[0];
      if (String(priorRow.user_id || '') !== String(userId)
        || String(priorRow.currency_code || '').toUpperCase() !== cur
        || String(priorRow.reference_type || '') !== String(referenceType)
        || String(priorRow.reference_id || '') !== String(referenceId)) {
        fail('Bonus spend idempotency key was already used for a different purchase', 'bonus_spend_idempotency_conflict', 409);
      }
      const allocs = await loadAllocationsForRestore(client, {
        userId, cur, referenceType, referenceId, spendIdempotencyKey: idempotencyKey,
      });
      const grossMinor = Number(priorRow.amount_minor);
      let restoredMinor = allocs.reduce(
        (sum, a) => sum + Math.max(0, Number(a.restored_minor) || 0), 0);
      // HIGH3: a replay returns the NET live tender (gross minus
      // what a refund/abandon restore already gave back), never
      // the gross. Returning gross after a restore let the caller
      // discount a fresh charge by bonus the customer already
      // holds again: a double-spend. Callers bind spentMinor as
      // the bonus portion and charge total minus spentMinor, so
      // net is the only amount settlement can top up honestly.
      // We deliberately do not re-debit the restored portion:
      // the reference was unwound, and silently re-spending on a
      // retry could bind bonus to terms the customer changed.
      // Parked (fix round 7 slice B decision): a fresh spend on
      // the same reference after a FULL restore therefore
      // replays zero. Versioning the spend key by epoch would
      // also require epoch-scoping every cumulative restore
      // target and restore-event key across all verticals;
      // until that lands as its own change, the money-safe
      // outcome stands: the customer holds the restored bonus
      // and the new leg charges full cash, never a double
      // discount. Revisit with epoch-scoped restore semantics.
      //
      // Re-cap (fix round 2 HIGH): the replay is also capped at
      // the amount the caller is binding NOW (amountMinor, the
      // fresh quote against the current bid/total). A re-hire at
      // a lower bid must never bind the original larger tender:
      // bonus_paid_minor would exceed the price and the cash leg
      // would go negative. The excess over the cap is restored
      // in this same transaction, so it is neither stranded
      // spent nor discounting the new terms; a later full
      // restore then returns only the capped live share.
      const netMinor = Math.max(0, grossMinor - restoredMinor);
      const cappedMinor = Math.min(netMinor, amount);
      let excessRestoredMinor = 0;
      if (netMinor > cappedMinor) {
        const excess = netMinor - cappedMinor;
        const applied = await applyRestoreAllocations(client, {
          userId, cur, referenceType, referenceId, allocs,
          due: excess, idempotencyKey: `replay-excess:${idempotencyKey}:${restoredMinor + excess}`,
        });
        excessRestoredMinor = applied.restored;
        if (excessRestoredMinor !== excess) {
          fail('Bonus replay excess could not be restored', 'bonus_replay_excess_restore_failed', 409);
        }
        restoredMinor += excessRestoredMinor;
        await touchActivity(client, userId, cur);
        await client.query(
          `INSERT INTO credit_bonus_restore_events
             (user_id, currency_code, reference_type, reference_id, target_restored_minor,
              restored_minor, cumulative_restored_minor, reason, idempotency_key, metadata)
           VALUES ($1,$2,$3,$4,$5,$6,$5,'replay_excess_cap',$7,$8::jsonb)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [userId, cur, referenceType, String(referenceId), restoredMinor,
           excessRestoredMinor, journalKey(`restore-excess:${idempotencyKey}:${restoredMinor}`),
           JSON.stringify({ allocations: applied.restoredAllocations, cappedMinor })]);
      }
      return {
        spentMinor: cappedMinor,
        grossSpentMinor: grossMinor, restoredMinor, excessRestoredMinor, replay: true,
        allocations: allocs.map((a) => ({
          lotId: a.lot_id, amountMinor: Number(a.amount_minor), restoredMinor: Number(a.restored_minor),
        })),
      };
    }
    const bal = await bonusBalance(client, userId, cur);
    if (amount > bal.spendableMinor) fail('Insufficient Bonus Credit', 'bonus_insufficient', 409);
    let left = amount;
    const allocations = [];
    // Global lot-lock order is lot id ascending everywhere (claw,
    // restore, spend) so concurrent paths cannot deadlock; FIFO
    // consumption order is applied in memory after locking.
    const { rows: lockedRows } = await client.query(
      `SELECT * FROM credit_bonus_lots WHERE user_id=$1 AND currency_code=$2 AND status='vested' AND remaining_minor>0
        ORDER BY id FOR UPDATE`, [userId, cur]);
    const rows = [...lockedRows].sort((a, b) =>
      new Date(a.created_at) - new Date(b.created_at) || String(a.id).localeCompare(String(b.id)));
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
      const ins = await client.query(
        `INSERT INTO credit_bonus_spend_allocations
           (lot_id, user_id, currency_code, amount_minor, reference_type, reference_id, spend_idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [lot.id, userId, cur, take, referenceType, String(referenceId), idempotencyKey]);
      allocations.push({ allocationId: ins.rows[0].id, lotId: lot.id, amountMinor: take, restoredMinor: 0 });
      left -= take;
    }
    if (left > 0) fail('Insufficient Bonus Credit', 'bonus_insufficient', 409);
    await ledger(client, { account: 'bonus_liability', side: 'debit', amount, currencyCode: cur, userId, reason: 'bonus_spend', refType: referenceType, refId: referenceId, idem: `spend:${idempotencyKey}` });
    await ledger(client, { account: 'bonus_expense_platform', side: 'credit', amount, currencyCode: cur, userId, reason: 'bonus_spend_settlement', refType: referenceType, refId: referenceId, idem: `spend:${idempotencyKey}` });
    await touchActivity(client, userId, cur);
    return { spentMinor: amount, allocations };
  }, 'bonus_spend');
}

// Restore bonus tender spent on a purchase when that purchase is
// refunded. Cumulative-target semantics (flippable decision): the
// caller states how much of the bonus spent on this reference should
// be restored IN TOTAL so far, via targetRestoredMinor (amountMinor
// is accepted as the same cumulative target), fractionBps, or
// fraction (0..1). A partial refund followed by a full refund
// therefore restores only the difference, and replaying any call, or
// repeating a target under a new idempotency key, never restores
// twice. The target is capped at the bonus actually spent on the
// reference (allocations), never more: money fails closed.
// Exact lots are re-credited in spend order. If the original lot has
// expired or been forfeited since the spend (dispute windows can
// outlive the expiry clock), the restored amount lands in a NEW
// vested lot with source 'restore' and the activity clock touches,
// so the customer is not robbed by expiry during a dispute and dead
// lots are never resurrected. Restored bonus does not fill a
// negative clawback offset directly; spendable balance already nets
// the offset, so the economics are identical without rewriting lots.
// Not gated by the cashback kill switch: returning a customer's own
// spent bonus on a refund must not strand it while earning is paused.
// Spends from before allocation tracking have no allocation rows;
// those restore zero with reason 'no_spend_allocations' recorded
// durably rather than inventing lots.
function parseRestoreInput(input) {
  const cur = currency(input.currencyCode);
  if (!input.userId || !input.idempotencyKey) fail('userId and idempotencyKey are required', 'bonus_restore_invalid');
  if (!input.referenceType || !input.referenceId) fail('A real purchase reference is required to restore Bonus Credit', 'bonus_restore_reference_required', 409);
  const hasTarget = input.targetRestoredMinor != null || input.amountMinor != null;
  const hasFraction = input.fractionBps != null || input.fraction != null;
  if (!hasTarget && !hasFraction) fail('targetRestoredMinor, amountMinor, fractionBps or fraction is required', 'bonus_restore_target_required');
  let targetMinor = null;
  if (hasTarget) {
    targetMinor = minor(
      input.targetRestoredMinor != null ? input.targetRestoredMinor : input.amountMinor,
      'targetRestoredMinor', { allowZero: true });
  }
  let fractionBps = null;
  if (input.fractionBps != null) {
    fractionBps = Number(input.fractionBps);
    if (!Number.isSafeInteger(fractionBps) || fractionBps < 0 || fractionBps > 10000) fail('fractionBps must be 0..10000', 'bonus_restore_fraction_invalid');
  } else if (input.fraction != null) {
    const f = Number(input.fraction);
    if (!Number.isFinite(f) || f < 0 || f > 1) fail('fraction must be 0..1', 'bonus_restore_fraction_invalid');
    fractionBps = Math.floor(f * 10000);
  }
  return { cur, targetMinor, fractionBps };
}

// Idempotency-key lock plus prior-event replay, on the caller's
// client. Returns the replay result or null.
async function priorRestoreReplay(client, input) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bonus-restore:${input.idempotencyKey}`]);
  const prior = await client.query(
    'SELECT * FROM credit_bonus_restore_events WHERE idempotency_key=$1', [input.idempotencyKey]);
  if (!prior.rows[0]) return null;
  const e = prior.rows[0];
  return {
    restoredMinor: Number(e.restored_minor),
    cumulativeRestoredMinor: Number(e.cumulative_restored_minor),
    targetRestoredMinor: Number(e.target_restored_minor),
    reason: e.reason || undefined, replay: true, event: e,
    allocations: (e.metadata || {}).allocations || [],
  };
}

// Cumulative-target restore body. Caller has done the prior-event
// check (and any job-row guard, in job -> reference lock order);
// this takes the spend/restore reference lock, then allocation
// and lot rows. Re-taking the reference lock on a client that
// already holds it (bind path, fix round 8) is a no-op acquire
// in the same transaction.
async function restoreTargetOnClient(client, input, { cur, targetMinor, fractionBps }) {
  // Serialize restores (and spends) for the same purchase so
  // two concurrent partial refunds cannot both restore the
  // same difference and a replay cannot read mid-restore.
  await lockSpendRestoreRef(client, input.userId, cur, input.referenceType, input.referenceId);
  const allocs = await loadAllocationsForRestore(client, {
    userId: input.userId, cur,
    referenceType: input.referenceType, referenceId: input.referenceId,
  });
  const totalSpent = allocs.reduce((sum, a) => sum + Number(a.amount_minor), 0);
  const alreadyRestored = allocs.reduce((sum, a) => sum + Number(a.restored_minor), 0);
  let target = targetMinor;
  if (fractionBps != null) {
    const byFraction = Math.floor((totalSpent * fractionBps) / 10000);
    target = target == null ? byFraction : Math.min(target, byFraction);
  }
  const cappedTarget = Math.min(target, totalSpent);
  const due = Math.max(0, cappedTarget - alreadyRestored);
  const { restored, restoredAllocations } = await applyRestoreAllocations(client, {
    userId: input.userId, cur, referenceType: input.referenceType,
    referenceId: input.referenceId, allocs, due,
    idempotencyKey: input.idempotencyKey,
  });
  const reason = allocs.length === 0 ? 'no_spend_allocations'
    : target > totalSpent ? 'capped_at_spent'
      : restored === 0 ? 'already_restored' : undefined;
  if (restored > 0) await touchActivity(client, input.userId, cur);
  const cumulativeRestoredMinor = alreadyRestored + restored;
  const { rows: eventRows } = await client.query(
    `INSERT INTO credit_bonus_restore_events
       (user_id, currency_code, reference_type, reference_id, target_restored_minor,
        restored_minor, cumulative_restored_minor, reason, idempotency_key, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING *`,
    [input.userId, cur, input.referenceType, String(input.referenceId), cappedTarget,
     restored, cumulativeRestoredMinor, reason || null, input.idempotencyKey,
     JSON.stringify({ allocations: restoredAllocations, totalSpentMinor: totalSpent, requestedTargetMinor: target })]);
  return {
    restoredMinor: restored, cumulativeRestoredMinor,
    targetRestoredMinor: cappedTarget, totalSpentMinor: totalSpent,
    reason, allocations: restoredAllocations, event: eventRows[0],
  };
}

// Restore inside the caller's transaction (fix round 8 slice B):
// the job bonus bind holds the spend/restore reference lock while
// it reads net tender, so its excess-cap restore must land on the
// same client. Calling restoreSpentBonus there opened a second
// transaction that waited on the bind's lock while the bind
// waited on it. No hire-failed guard here: that guard must take
// the job row before the reference lock, which only the
// standalone path can order; in-transaction callers already hold
// the job lock or are not hire-failed restores.
async function restoreSpentBonusInTransaction(client, input) {
  const parsed = parseRestoreInput(input);
  const replay = await priorRestoreReplay(client, input);
  if (replay) return replay;
  return restoreTargetOnClient(client, input, parsed);
}

async function restoreSpentBonus(input) {
  const parsed = parseRestoreInput(input);
  return withTransaction(pool, async (client) => {
    const replay = await priorRestoreReplay(client, input);
    if (replay) return replay;
    // Stale hire-failed guard (fix round 2 HIGH): a failed hire
    // restores its tender from the hire catch block, but a
    // concurrent re-hire may already have re-bound the same
    // spend (replay net) and committed bonus_paid_minor on the
    // job. Restoring then would hand the bonus back while the
    // job keeps the discount: a double-spend. Lock the job row
    // BEFORE the reference lock (the hire transaction holds the
    // job row while it spends, so this serializes against the
    // whole hire, not only the spend transaction, and the lock
    // order job -> reference matches the hire path, so no
    // deadlock cycle). If the job is live with bonus bound,
    // this restore is stale: skip WITHOUT recording a restore
    // event, so a later genuine failure/cancel restore under
    // the same key still executes. A cancelled/open job, or a
    // live job with no bonus bound, restores normally.
    if (input.reason === 'hire_failed' && input.referenceType === 'job'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(String(input.referenceId))) {
      const { rows: jobRows } = await client.query(
        'SELECT status::text AS status, bonus_paid_minor FROM jobs WHERE id=$1::uuid FOR UPDATE',
        [String(input.referenceId)]);
      const job = jobRows[0];
      if (job && Number(job.bonus_paid_minor) > 0
        && ['accepted', 'in_progress', 'completed', 'closed'].includes(job.status)) {
        return {
          restoredMinor: 0, cumulativeRestoredMinor: null,
          targetRestoredMinor: null, reason: 'stale_hire_restore_bound',
          skipped: true, allocations: [],
        };
      }
    }
    return restoreTargetOnClient(client, input, parsed);
  }, 'bonus_restore');
}

// 2% helper/business Credit payout boost. Principal untouched
// elsewhere. Every outcome is recorded durably in
// credit_bonus_earn_events under the boost idempotency key
// (metadata.kind='payout_boost'), including zeros: a process
// death or a thrown hook leaves NO event, which is exactly what
// the job/food sweeps scan for to retry the boost; a recorded
// zero (disabled, vertical off, related party, payroll, cap) is
// terminal on replay per D-2243 and the sweep stops retrying it.
// Related-party and per-vertical kill-switch gates mirror earn():
// self-dealing and a paused vertical never boost.
// Payout boost key scope (fix11 B, checked, left unscoped): callers
// derive the key system-side from the payout entity
// (payout-boost:job:<id> / payout-boost:food_order:<id>) and the
// user from that entity; no user-supplied key reaches
// credit_bonus_earn_events (only earn() with cashback:<vertical>:<id>
// keys and payoutBoost itself write it, and no route exposes either),
// so another user cannot plant a payout-boost key to block or steal
// the outcome. The user/currency conflict check below stays as the
// fail-closed backstop, and the sweep scans match the raw key.
async function payoutBoost({ userId, currencyCode, payoutMinor, referenceType, referenceId, idempotencyKey, isPayroll = false, relatedParty = false, vertical = 'other' }) {
  const cur = currency(currencyCode);
  if (!userId || !idempotencyKey) fail('userId and idempotencyKey are required', 'bonus_boost_invalid');
  const payout = minor(payoutMinor, 'payoutMinor', { allowZero: true });
  const cfg = await getConfig();
  return withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bonus-boost:${idempotencyKey}`]);
    const recordOutcome = async (outcome) => {
      await client.query(
        `INSERT INTO credit_bonus_earn_events
           (user_id, currency_code, vertical, reference_type, reference_id,
            eligible_base_minor, commission_minor, platform_bonus_minor,
            merchant_bonus_minor, outcome, reason, idempotency_key, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,0,$7,0,$8,$9,$10,$11::jsonb)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [userId, cur, vertical || 'other', referenceType || null,
         referenceId != null ? String(referenceId) : null, payout,
         outcome.bonusMinor || 0, outcome.boosted ? 'earned' : 'zero',
         outcome.reason || null, idempotencyKey,
         JSON.stringify({ kind: 'payout_boost', lotId: outcome.lot ? outcome.lot.id : null })]);
    };
    const priorEvent = await client.query(
      'SELECT * FROM credit_bonus_earn_events WHERE idempotency_key=$1', [idempotencyKey]);
    if (priorEvent.rows[0]) {
      const e = priorEvent.rows[0];
      if (String(e.user_id) !== String(userId) || e.currency_code !== cur) {
        fail('Payout boost idempotency key was already used for a different payout', 'bonus_boost_idempotency_conflict', 409);
      }
      return {
        boosted: e.outcome === 'earned', replay: true,
        reason: e.outcome === 'earned' ? undefined : e.reason,
        bonusMinor: Number(e.platform_bonus_minor) || 0, event: e,
      };
    }
    const existing = await client.query('SELECT * FROM credit_bonus_lots WHERE idempotency_key=$1', [idempotencyKey]);
    if (existing.rows[0]) {
      // Pre-event boost lot: backfill the durable outcome so the
      // sweep retry scan can stop, then replay the issued amount.
      const outcome = { boosted: true, replay: true, bonusMinor: Number(existing.rows[0].amount_minor), lot: existing.rows[0] };
      await recordOutcome(outcome);
      return outcome;
    }
    const zero = async (reason) => {
      const outcome = { boosted: false, reason, bonusMinor: 0 };
      await recordOutcome(outcome);
      return outcome;
    };
    if (isPayroll) return zero('payroll_excluded');
    if (!cfg.enabled || cfg.verticals?.[vertical || 'other'] === false) return zero('disabled');
    if (relatedParty) return zero('related_party');
    let amount = Math.floor((payout * cfg.payout_boost_bps) / 10000);
    const monthlyCapMinor = capForCurrency({
      scalarValue: cfg.payout_boost_monthly_cap_minor,
      mapValue: cfg.payout_boost_monthly_caps_minor, currencyCode: cur,
    });
    if (monthlyCapMinor != null && amount > 0) {
      // Serialize cap accounting per currency/month so concurrent
      // boosts cannot both spend the same remaining cap room.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [`bonus-boost-cap:${cur}:${new Date().toISOString().slice(0, 7)}`]);
      const { rows } = await client.query(
        `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_bonus_lots
          WHERE source='payout_boost' AND currency_code=$1 AND created_at >= date_trunc('month', NOW())`, [cur]);
      amount = Math.min(amount, Math.max(0, monthlyCapMinor - Number(rows[0].total)));
    }
    if (amount <= 0) return zero('cap_reached');
    const { rows } = await client.query(
      `INSERT INTO credit_bonus_lots (user_id, currency_code, source, status, amount_minor, remaining_minor,
         eligible_base_minor, rate_bps, reference_type, reference_id, idempotency_key, vest_at, vested_at)
       VALUES ($1,$2,'payout_boost','vested',$3,$3,$4,$5,$6,$7,$8,NOW(),NOW()) RETURNING *`,
      [userId, cur, amount, payout, cfg.payout_boost_bps, referenceType || null, referenceId != null ? String(referenceId) : null, idempotencyKey]);
    await ledger(client, { account: 'bonus_expense_platform', side: 'debit', amount, currencyCode: cur, userId, lotId: rows[0].id, reason: 'payout_boost', refType: referenceType, refId: referenceId, idem: idempotencyKey });
    await ledger(client, { account: 'bonus_liability', side: 'credit', amount, currencyCode: cur, userId, lotId: rows[0].id, reason: 'payout_boost', refType: referenceType, refId: referenceId, idem: idempotencyKey });
    await fillNegativeOffset(client, rows[0], idempotencyKey);
    await touchActivity(client, userId, cur);
    const outcome = { boosted: true, bonusMinor: amount, lot: rows[0] };
    await recordOutcome(outcome);
    return outcome;
  }, 'bonus_payout_boost');
}

// Expiry: 12 months no activity, legal freeze pauses, warnings returned
// for the notification layer. Expired writes to breakage, never deleted.
// Returns { expiredMinor, forfeitedMinor, warnings: [{ userId,
// currencyCode, daysLeft, warnDay, expiryAt, balanceMinor,
// spendableMinor }] }; each warnDay fires once per activity cycle
// (expiry_warned_days, reset by touchActivity).
async function expirySweep({ now = new Date(), limit = 500 } = {}) {
  const cfg = await getConfig();
  const months = cfg.expiry_months || 12;
  const maxWarn = Math.max(...(cfg.expiry_warning_days || [60, 30, 7]), 0);
  return withTransaction(pool, async (client) => {
    // Closure forfeiture caller: grace elapsed accounts forfeit here,
    // so forfeit() is never dead code waiting on a manual call.
    const { rows: closing } = await client.query(
      `SELECT user_id, currency_code FROM credit_bonus_accounts
        WHERE closure_grace_until IS NOT NULL AND closure_grace_until < $1 LIMIT $2`,
      [now.toISOString(), limit]);
    let forfeited = 0;
    for (const acct of closing) {
      const lots = await client.query(
        `SELECT * FROM credit_bonus_lots WHERE user_id=$1 AND currency_code=$2 AND status IN ('pending','vested') AND remaining_minor>0 FOR UPDATE`,
        [acct.user_id, acct.currency_code]);
      for (const lot of lots.rows) {
        await client.query(`UPDATE credit_bonus_lots SET status='forfeited', remaining_minor=0, metadata = metadata || jsonb_build_object('forfeitedMinor', $2::bigint), updated_at=NOW() WHERE id=$1`, [lot.id, Number(lot.remaining_minor)]);
        await ledger(client, { account: lot.status === 'pending' ? 'bonus_pending' : 'bonus_liability', side: 'debit', amount: Number(lot.remaining_minor), currencyCode: acct.currency_code, userId: acct.user_id, lotId: lot.id, reason: 'bonus_forfeit_account_closure', idem: `forfeit:${lot.id}` });
        await ledger(client, { account: 'bonus_breakage', side: 'credit', amount: Number(lot.remaining_minor), currencyCode: acct.currency_code, userId: acct.user_id, lotId: lot.id, reason: 'bonus_forfeit_account_closure', idem: `forfeit:${lot.id}` });
        forfeited += Number(lot.remaining_minor);
      }
      await client.query('UPDATE credit_bonus_accounts SET closure_grace_until=NULL WHERE user_id=$1 AND currency_code=$2',
        [acct.user_id, acct.currency_code]);
    }
    // Scale: only accounts inside the warning/expiry window are scanned,
    // batched with SKIP LOCKED so concurrent sweeps partition work.
    const { rows: accounts } = await client.query(
      `SELECT * FROM credit_bonus_accounts WHERE legal_freeze_at IS NULL
         AND closure_grace_until IS NULL
         AND last_activity_at < $1::timestamptz - ($2 || ' months')::interval + ($3 || ' days')::interval
       ORDER BY last_activity_at LIMIT $4 FOR UPDATE SKIP LOCKED`,
      [now.toISOString(), String(months), String(maxWarn), limit]);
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
          await client.query(`UPDATE credit_bonus_lots SET status='expired', remaining_minor=0, metadata = metadata || jsonb_build_object('expiredMinor', $2::bigint), updated_at=NOW() WHERE id=$1`, [lot.id, Number(lot.remaining_minor)]);
          await ledger(client, { account: 'bonus_liability', side: 'debit', amount: Number(lot.remaining_minor), currencyCode: acct.currency_code, userId: acct.user_id, lotId: lot.id, reason: 'bonus_expiry', idem: `expiry:${lot.id}` });
          await ledger(client, { account: 'bonus_breakage', side: 'credit', amount: Number(lot.remaining_minor), currencyCode: acct.currency_code, userId: acct.user_id, lotId: lot.id, reason: 'bonus_expiry', idem: `expiry:${lot.id}` });
          expired += Number(lot.remaining_minor);
        }
      } else {
        for (const warnDay of cfg.expiry_warning_days || [60, 30, 7]) {
          if (daysLeft <= warnDay && !(acct.expiry_warned_days || []).includes(warnDay)) {
            warnings.push({
              userId: acct.user_id, currencyCode: acct.currency_code, daysLeft, warnDay, expiryAt,
              balanceMinor: bal.vestedMinor, spendableMinor: bal.spendableMinor,
            });
            await client.query('UPDATE credit_bonus_accounts SET expiry_warned_days = array_append(expiry_warned_days, $3) WHERE user_id=$1 AND currency_code=$2',
              [acct.user_id, acct.currency_code, warnDay]);
          }
        }
      }
    }
    return { expiredMinor: expired, forfeitedMinor: forfeited, warnings };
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
      await client.query(`UPDATE credit_bonus_lots SET status='forfeited', remaining_minor=0, metadata = metadata || jsonb_build_object('forfeitedMinor', $2::bigint), updated_at=NOW() WHERE id=$1`, [lot.id, Number(lot.remaining_minor)]);
      await ledger(client, { account: lot.status === 'pending' ? 'bonus_pending' : 'bonus_liability', side: 'debit', amount: Number(lot.remaining_minor), currencyCode: cur, userId, lotId: lot.id, reason: `bonus_forfeit_${reason}`, idem: `forfeit:${lot.id}` });
      await ledger(client, { account: 'bonus_breakage', side: 'credit', amount: Number(lot.remaining_minor), currencyCode: cur, userId, lotId: lot.id, reason: `bonus_forfeit_${reason}`, idem: `forfeit:${lot.id}` });
      total += Number(lot.remaining_minor);
    }
    return { forfeitedMinor: total };
  }, 'bonus_forfeit');
}

// Merchant boost funding: budget is debited from the owner wallet into
// treasury escrow at creation (and on budget increase); decreases and
// close refund the unspent, unheld escrow. Earn holds, vest spends,
// refund clawback restores held/spent. No unfunded boost can issue.
async function createBoost({ businessId, ownerUserId, rateBps, currencyCode, budgetMinor, startsAt, endsAt, idempotencyKey }) {
  await assertEnabled();
  const cur = currency(currencyCode);
  const budget = minor(budgetMinor, 'budgetMinor');
  if (!Number.isSafeInteger(rateBps) || rateBps <= 0 || rateBps > 10000) fail('rateBps invalid', 'boost_rate_invalid');
  if (!idempotencyKey) fail('idempotencyKey is required', 'boost_idempotency_required');
  return withTransaction(pool, async (client) => {
    const biz = await client.query('SELECT id FROM businesses WHERE id=$1 AND user_id=$2', [businessId, ownerUserId]);
    if (!biz.rows[0]) fail('Not your business', 'boost_forbidden', 403);
    const { rows } = await client.query(
      `INSERT INTO credit_merchant_boosts (business_id, owner_user_id, rate_bps, currency_code, budget_minor, funded_minor, starts_at, ends_at)
       VALUES ($1,$2,$3,$4,$5,$5,COALESCE($6,NOW()),$7) RETURNING *`,
      [businessId, ownerUserId, rateBps, cur, budget, startsAt || null, endsAt || null]);
    await boostWalletMove(client, { kind: 'create', ownerUserId, entityId: businessId, rawKey: idempotencyKey,
      fromUserId: ownerUserId, amountMinor: budget, currencyCode: cur,
      referenceType: 'merchant_boost', referenceId: rows[0].id,
      reason: 'Merchant boost budget funding' });
    return rows[0];
  }, 'merchant_boost_create');
}
async function adjustBoost({ boostId, ownerUserId, status, budgetMinor, idempotencyKey }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM credit_merchant_boosts WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [boostId, ownerUserId]);
    const boost = rows[0];
    if (!boost) fail('Boost not found', 'boost_not_found', 404);
    let budget = Number(boost.budget_minor);
    if (budgetMinor != null) {
      budget = minor(budgetMinor, 'budgetMinor', { allowZero: true });
      const committed = Number(boost.spent_minor) + Number(boost.held_minor);
      if (budget < committed) fail('Budget cannot go below held plus spent', 'boost_budget_below_committed', 409);
      const delta = budget - Number(boost.budget_minor);
      if (delta > 0) {
        await assertEnabled(client);
        await boostWalletMove(client, { kind: 'increase', ownerUserId, entityId: boostId,
          rawKey: idempotencyKey || `${boostId}:${budget}`,
          fromUserId: ownerUserId, amountMinor: delta, currencyCode: boost.currency_code,
          referenceType: 'merchant_boost', referenceId: boostId,
          reason: 'Merchant boost budget increase' });
      } else if (delta < 0) {
        await boostWalletMove(client, { kind: 'decrease', ownerUserId, entityId: boostId,
          rawKey: idempotencyKey || `${boostId}:${budget}`,
          toUserId: ownerUserId, amountMinor: -delta, currencyCode: boost.currency_code,
          referenceType: 'merchant_boost', referenceId: boostId,
          reason: 'Merchant boost budget decrease refund' });
      }
    }
    const upd = await client.query(
      `UPDATE credit_merchant_boosts SET status=COALESCE($3,status), budget_minor=$4, funded_minor=$4, updated_at=NOW()
        WHERE id=$1 AND owner_user_id=$2 RETURNING *`,
      [boostId, ownerUserId, status || null, budget]);
    return upd.rows[0];
  }, 'merchant_boost_adjust');
}
async function closeBoost({ boostId, ownerUserId, idempotencyKey }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM credit_merchant_boosts WHERE id=$1 AND owner_user_id=$2 FOR UPDATE', [boostId, ownerUserId]);
    const boost = rows[0];
    if (!boost) fail('Boost not found', 'boost_not_found', 404);
    if (Number(boost.held_minor) > 0) fail('Boost has held funds pending vesting', 'boost_held_pending', 409);
    const refund = Number(boost.funded_minor) - Number(boost.spent_minor);
    if (refund > 0) {
      await boostWalletMove(client, { kind: 'close', ownerUserId, entityId: boostId,
        rawKey: idempotencyKey || `${boostId}`,
        toUserId: ownerUserId, amountMinor: refund, currencyCode: boost.currency_code,
        referenceType: 'merchant_boost', referenceId: boostId,
        reason: 'Merchant boost close refund' });
    }
    const upd = await client.query(
      `UPDATE credit_merchant_boosts SET status='ended', budget_minor=spent_minor, funded_minor=spent_minor, updated_at=NOW()
        WHERE id=$1 RETURNING *`, [boostId]);
    return { boost: upd.rows[0], refundedMinor: Math.max(0, refund) };
  }, 'merchant_boost_close');
}

async function walletSummary(userId) {
  const { rows } = await pool.query(
    `SELECT currency_code,
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='vested'),0)::bigint AS vested,
       COALESCE(SUM(remaining_minor) FILTER (WHERE status='pending'),0)::bigint AS pending
     FROM credit_bonus_lots WHERE user_id=$1 GROUP BY currency_code ORDER BY currency_code`, [userId]);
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
      breakageMinor: l.bonus_breakage || 0,
      liabilityMatches: Number(r.lots_vested) === (l.bonus_liability || 0),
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

const releaseFence = require('./stationParcelReleaseFence');
module.exports = {
  DEFAULTS, computeBonus, eligibleBase, allocateSpend, tierFor, capForCurrency,
  getConfig, setConfig: releaseFence.wrap('cashbackConfigWrite', setConfig), preview, earn, vestDue, adjustForRefund,
  bonusBalance, spendBonus, restoreSpentBonus, restoreSpentBonusInTransaction,
  lockSpendRestoreRef, spendRestoreLockKey, payoutBoost, expirySweep, forfeit,
  walletSummary, reconciliation, adminReport, trailingSpend,
  assertEnabled, walletMove, journalKey, assertJournalPosted, boostOpJournalKey, validateConfigValue, createBoost, adjustBoost, closeBoost, fillNegativeOffset,
};
