'use strict';
// OxSteed Stations (approved spec 2026-12-15 sections 12-15).
// Quality and long-term stability over speed. Money fails closed:
// no confirmation, no movement; no offline crediting; par cash-in;
// cash-out inside the platform band; inventory prepaid and separate.
const crypto = require('crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const cashback = require('./creditCashbackService');

function fail(msg, code, status = 400) { throw new AppError(msg, status, code); }
function currency(v) {
  const c = String(v || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) fail('currencyCode is required', 'station_currency_required');
  return c;
}
function minor(v, name) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) fail(`${name} must be a positive minor-unit integer`, 'station_amount_invalid');
  return n;
}
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
function verifyPinHash(stored, pin) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const calc = crypto.scryptSync(String(pin), parts[1], 64);
  const expected = Buffer.from(parts[2], 'hex');
  return calc.length === expected.length && crypto.timingSafeEqual(calc, expected);
}
function wholesalePrice({ amountMinor, discountBps }) {
  return amountMinor - Math.floor((amountMinor * discountBps) / 10000);
}
function cashOutCash({ amountMinor, spreadBps, maxSpreadBps = 100 }) {
  if (spreadBps < 0 || spreadBps > maxSpreadBps) fail('Cash-out spread is outside the platform band', 'station_spread_out_of_band');
  return amountMinor - Math.floor((amountMinor * spreadBps) / 10000);
}
const TIER_DAILY_CAP = { starter: 200000, station: 2000000, master: 10000000 };

async function setPin({ userId, pin }) {
  if (!/^\d{4,8}$/.test(String(pin || ''))) fail('PIN must be 4 to 8 digits', 'pin_invalid');
  await pool.query(
    `INSERT INTO credit_user_pins (user_id, pin_hash) VALUES ($1,$2)
     ON CONFLICT (user_id) DO UPDATE SET pin_hash=EXCLUDED.pin_hash, failed_attempts=0, locked_until=NULL, updated_at=NOW()`,
    [userId, hashPin(pin)]);
  return { pinSet: true };
}
// PIN attempt/lockout writes commit on the pool, outside any failing
// money transaction, so a rolled-back confirm still counts the attempt.
async function verifyPin(userId, pin) {
  const { rows } = await pool.query('SELECT * FROM credit_user_pins WHERE user_id=$1', [userId]);
  if (!rows[0]) fail('No PIN is set for this account', 'pin_not_set', 409);
  if (rows[0].locked_until && new Date(rows[0].locked_until) > new Date()) fail('PIN is locked. Try again later.', 'pin_locked', 423);
  if (!verifyPinHash(rows[0].pin_hash, pin)) {
    const upd = await pool.query(
      `UPDATE credit_user_pins SET failed_attempts = failed_attempts + 1,
         locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN NOW() + INTERVAL '1 hour' ELSE locked_until END,
         updated_at=NOW() WHERE user_id=$1 RETURNING failed_attempts`, [userId]);
    fail('Incorrect PIN', 'pin_incorrect', 403);
  }
  await pool.query('UPDATE credit_user_pins SET failed_attempts=0, locked_until=NULL WHERE user_id=$1', [userId]);
  return true;
}

async function registerStation(input) {
  await cashback.assertEnabled();
  if (!input.ownerUserId || !input.name || !/^[A-Z]{2}$/.test(String(input.countryCode || '').toUpperCase())) {
    fail('owner, name and country are required', 'station_invalid');
  }
  // Tier, bond and identity are never self-asserted: every station
  // starts starter with no bond; identity comes from Didit state on
  // the owner account, training/bond/tier from admin verification.
  const owner = await pool.query('SELECT didit_status, didit_verified_at FROM users WHERE id=$1', [input.ownerUserId]);
  const { isDiditIdentitySatisfied } = require('../utils/diditGate');
  const identityVerifiedAt = owner.rows[0] && isDiditIdentitySatisfied({ ...owner.rows[0], didit_enforcement_required: true })
    ? owner.rows[0].didit_verified_at : null;
  const { rows } = await pool.query(
    `INSERT INTO credit_stations
       (owner_user_id, master_station_id, name, country_code, address, latitude, longitude, hours, tier,
        bond_minor, bond_currency, territory, discreet_branding, identity_verified_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'starter',0,$9,$10,$11,$12) RETURNING *`,
    [input.ownerUserId, input.masterStationId || null, String(input.name).slice(0, 160),
     String(input.countryCode).toUpperCase(), input.address || null, input.latitude ?? null, input.longitude ?? null,
     JSON.stringify(input.hours || {}), currency(input.bondCurrency || 'USD'),
     input.territory || null, Boolean(input.discreetBranding), identityVerifiedAt]);
  return rows[0];
}
// Admin verification: training completion, bond posting, tier grant and
// identity override are admin acts, recorded with the admin id.
async function adminVerifyStation({ stationId, adminUserId, trainingCompleted, bondMinor, bondCurrency, tier, identityVerified }) {
  const station = await getStation(pool, stationId);
  const nextTier = tier && ['starter', 'station', 'master'].includes(tier) ? tier : station.tier;
  const bond = bondMinor != null ? Number(bondMinor) : Number(station.bond_minor);
  if (nextTier !== 'starter' && !(bond > 0)) fail('A verified bond is required to unlock higher station limits', 'station_bond_required', 409);
  const { rows } = await pool.query(
    `UPDATE credit_stations SET
       training_completed_at = CASE WHEN $3::boolean THEN NOW() ELSE training_completed_at END,
       training_verified_by = CASE WHEN $3::boolean THEN $2::uuid ELSE training_verified_by END,
       bond_minor = $4::bigint, bond_currency = COALESCE($5::char(3), bond_currency),
       bond_verified_at = CASE WHEN $4::bigint > 0 THEN NOW() ELSE bond_verified_at END,
       bond_verified_by = CASE WHEN $4::bigint > 0 THEN $2::uuid ELSE bond_verified_by END,
       tier = $6::varchar, tier_granted_by = CASE WHEN $6::varchar <> tier THEN $2::uuid ELSE tier_granted_by END,
       identity_verified_at = CASE WHEN $7::boolean THEN NOW() ELSE identity_verified_at END,
       identity_verified_by = CASE WHEN $7::boolean THEN $2::uuid ELSE identity_verified_by END,
       status = CASE WHEN status = 'pending_training'
                      AND (training_completed_at IS NOT NULL OR $3::boolean)
                      AND (identity_verified_at IS NOT NULL OR $7::boolean) THEN 'active' ELSE status END,
       updated_at = NOW()
     WHERE id=$1 RETURNING *`,
    [stationId, adminUserId, Boolean(trainingCompleted), bond, bondCurrency ? currency(bondCurrency) : null,
     nextTier, Boolean(identityVerified)]);
  return rows[0];
}
async function completeTraining({ stationId, ownerUserId }) {
  // Owner signals training done; activation needs admin verification.
  const { rows } = await pool.query(
    `SELECT * FROM credit_stations WHERE id=$1 AND owner_user_id=$2`, [stationId, ownerUserId]);
  if (!rows[0]) fail('Station not found', 'station_not_found', 404);
  await pool.query('INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
    [stationId, 'training_verification_requested', JSON.stringify({ ownerUserId })]);
  return { ...rows[0], trainingVerificationRequested: true };
}
async function getStation(client, stationId, forUpdate = false) {
  const { rows } = await client.query(`SELECT * FROM credit_stations WHERE id=$1 ${forUpdate ? 'FOR UPDATE' : ''}`, [stationId]);
  if (!rows[0]) fail('Station not found', 'station_not_found', 404);
  return rows[0];
}
async function inventoryRow(client, stationId, cur) {
  await client.query('INSERT INTO credit_station_inventory (station_id, currency_code) VALUES ($1,$2) ON CONFLICT DO NOTHING', [stationId, cur]);
  const { rows } = await client.query('SELECT * FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2 FOR UPDATE', [stationId, cur]);
  return rows[0];
}

// Wholesale inventory purchase: the wholesale price is debited from
// the agent's real wallet through the journal in the same transaction
// that credits inventory. No caller-asserted funds flag exists; Haiti
// launch discount derives from station country plus config window /
// first-N agents, never from the request.
async function buyInventory({ stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey }) {
  const cfg = await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  if (!idempotencyKey) fail('idempotencyKey is required', 'station_idempotency_required');
  return withTransaction(pool, async (client) => {
    const prior = await client.query('SELECT * FROM credit_station_transactions WHERE idempotency_key=$1', [idempotencyKey]);
    if (prior.rows[0]) return { replay: true, transaction: prior.rows[0] };
    const station = await getStation(client, stationId, true);
    if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    let discountBps = cfg.station_wholesale_discount_bps ?? 300;
    if (station.country_code === 'HT') {
      const until = cfg.station_haiti_launch_until ? Date.parse(cfg.station_haiti_launch_until) : null;
      const count = await client.query(
        `SELECT COUNT(*)::int AS n FROM credit_stations WHERE country_code='HT' AND created_at <= $1`, [station.created_at]);
      if ((until && Date.now() < until) || count.rows[0].n <= (cfg.station_haiti_launch_max_agents ?? 100)) {
        discountBps = cfg.station_haiti_launch_discount_bps ?? 400;
      }
    }
    const price = wholesalePrice({ amountMinor: amount, discountBps });
    await cashback.walletMove(client, { fromUserId: ownerUserId, amountMinor: price, currencyCode: cur,
      idempotencyKey: `station-wholesale:${idempotencyKey}`, referenceType: 'station_wholesale', referenceId: stationId,
      reason: 'Station wholesale inventory purchase' });
    await inventoryRow(client, stationId, cur);
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur, amount]);
    const { rows } = await client.query(
      `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, fee_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,'wholesale_buy',$2,$3,$4,$5,$6::jsonb) RETURNING *`,
      [stationId, amount, amount - price, cur, idempotencyKey, JSON.stringify({ priceMinor: price, discountBps })]);
    return { transaction: rows[0], priceMinor: price, discountBps };
  }, 'station_wholesale');
}

// Live QR session: single use, 2-minute expiry, bound to station+amount.
// Token and agent code returned once; only hashes stored.
async function createSession({ stationId, ownerUserId, kind, amountMinor, currencyCode, spreadBps = 0 }) {
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  if (!['cash_in', 'cash_out'].includes(kind)) fail('kind must be cash_in or cash_out', 'station_kind_invalid');
  const cfg = await cashback.assertEnabled();
  if (kind === 'cash_out') cashOutCash({ amountMinor: amount, spreadBps, maxSpreadBps: cfg.station_cashout_max_spread_bps ?? 100 });
  const station = await getStation(pool, stationId);
  if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
  if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
  if (kind === 'cash_in') {
    const inv = await pool.query('SELECT * FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2', [stationId, cur]);
    const available = inv.rows[0] ? Number(inv.rows[0].balance_minor - inv.rows[0].reserved_minor) : 0;
    if (available < amount) fail('Station does not have enough inventory for this cash-in', 'station_inventory_insufficient', 409);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const agentCode = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const { rows } = await pool.query(
    `INSERT INTO credit_station_sessions
       (station_id, kind, amount_minor, currency_code, spread_bps, token_hash, agent_code_hash, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,NOW() + INTERVAL '2 minutes') RETURNING id, expires_at`,
    [stationId, kind, amount, cur, kind === 'cash_out' ? spreadBps : 0, sha256(token), sha256(agentCode)]);
  return {
    sessionId: rows[0].id, token, agentCode, expiresAt: rows[0].expires_at,
    qrPayload: `/oxsteed-credit/station-confirm?t=${token}`,
    station: { id: station.id, name: station.name },
    kind, amountMinor: amount, currencyCode: cur,
    cashMinor: kind === 'cash_out' ? cashOutCash({ amountMinor: amount, spreadBps, maxSpreadBps: cfg.station_cashout_max_spread_bps ?? 100 }) : amount,
  };
}

async function amlFlag(stationId, customerUserId, reasonCode, detail) {
  // AML flags commit on the pool so a refused transaction still leaves
  // the flag for review.
  await pool.query('INSERT INTO credit_station_aml_flags (station_id, customer_user_id, reason_code, detail) VALUES ($1,$2,$3,$4::jsonb)',
    [stationId, customerUserId || null, reasonCode, JSON.stringify(detail || {})]).catch(() => {});
}
async function amlCheck(client, { station, customerUserId, amountMinor, currencyCode, cfg, pinWeb = false }) {
  const tierCaps = cfg.station_tier_daily_caps_minor || TIER_DAILY_CAP;
  const cap = Math.min(tierCaps[station.tier] || TIER_DAILY_CAP.starter, cfg.station_aml_daily_cap_minor ?? Number.MAX_SAFE_INTEGER);
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
      WHERE station_id=$1 AND currency_code=$2 AND kind IN ('cash_in','cash_out') AND created_at >= date_trunc('day', NOW())`,
    [station.id, currencyCode]);
  if (Number(rows[0].total) + amountMinor > cap) {
    const err = new AppError('Station daily limit reached', 409, 'station_daily_limit');
    err.amlFlag = { stationId: station.id, customerUserId, reasonCode: 'station_daily_cap', detail: { cap, amountMinor, currencyCode } };
    throw err;
  }
  if (customerUserId) {
    const cust = await client.query(
      `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
        WHERE customer_user_id=$1 AND currency_code=$2 AND kind IN ('cash_in','cash_out') AND created_at >= date_trunc('day', NOW())`,
      [customerUserId, currencyCode]);
    const customerCap = pinWeb
      ? (cfg.station_pin_web_daily_cap_minor ?? 50000)
      : (cfg.station_customer_daily_cap_minor ?? 200000);
    if (Number(cust.rows[0].total) + amountMinor > customerCap) {
      const err = new AppError('Customer daily station limit reached', 409, 'station_customer_daily_limit');
      err.amlFlag = { stationId: station.id, customerUserId, reasonCode: 'customer_daily_cap', detail: { cap: customerCap, amountMinor, currencyCode, pinWeb } };
      throw err;
    }
  }
}

// Provisional account: phone + PIN on the spot. Haiti ceiling HTG
// 15,000/month simplified due diligence (BRH Circular 121), config
// station_provisional_monthly_cap_htg_minor, flippable decision D-2220.
async function provisionalMonthlyUsedHtg(client, userId) {
  const { rows } = await client.query(
    `SELECT currency_code, COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
      WHERE customer_user_id=$1 AND kind IN ('cash_in','cash_out')
        AND created_at >= date_trunc('month', NOW()) GROUP BY currency_code`, [userId]);
  let totalHtg = 0;
  for (const r of rows) {
    if (r.currency_code === 'HTG') { totalHtg += Number(r.total); continue; }
    const fx = await client.query(
      'SELECT rate_micros FROM credit_station_fx_rates WHERE base_currency=$1 AND quote_currency=$2',
      [r.currency_code, 'HTG']);
    if (!fx.rows[0]) return null; // cannot prove under ceiling: fail closed
    totalHtg += Math.ceil((Number(r.total) * Number(fx.rows[0].rate_micros)) / 1000000);
  }
  return totalHtg;
}
async function toHtgMinor(client, amountMinor, currencyCode) {
  if (currencyCode === 'HTG') return amountMinor;
  const fx = await client.query(
    'SELECT rate_micros FROM credit_station_fx_rates WHERE base_currency=$1 AND quote_currency=$2',
    [currencyCode, 'HTG']);
  if (!fx.rows[0]) return null;
  return Math.ceil((amountMinor * Number(fx.rows[0].rate_micros)) / 1000000);
}
// Admin identity verification for provisional accounts: the verified_at
// path that lifts the BRH ceiling.
async function verifyProvisional({ phone, adminUserId }) {
  const { rows } = await pool.query(
    'UPDATE credit_provisional_accounts SET verified_at=NOW() WHERE phone=$1 RETURNING *', [String(phone)]);
  if (!rows[0]) fail('Provisional account not found', 'station_provisional_not_found', 404);
  await amlFlag(null, rows[0].user_id, 'provisional_identity_verified', { adminUserId });
  return rows[0];
}

// Confirm a session. Identity: signed-in user + PIN, or provisional
// phone+PIN. Unauthenticated confirm can only create a brand-new
// provisional identity server-side; it can never attach to an existing
// user or set an existing user's PIN. No client-asserted passkey flag:
// PIN is required until real WebAuthn verification is wired.
async function confirmSession(input) {
  const cfg = await cashback.assertEnabled();
  // Session lookup and agent-code attempts commit outside the money
  // transaction so the 3-strike cancel persists on failure.
  const found = await pool.query('SELECT * FROM credit_station_sessions WHERE token_hash=$1', [sha256(input.token || '')]);
  const session0 = found.rows[0];
  if (!session0) fail('Station session not found', 'station_session_not_found', 404);
  if (session0.status !== 'open') fail('Station session is no longer open', 'station_session_closed', 409);
  if (new Date(session0.expires_at) <= new Date()) {
    await pool.query(`UPDATE credit_station_sessions SET status='expired' WHERE id=$1 AND status='open'`, [session0.id]);
    fail('Station session expired. Ask the agent for a fresh code.', 'station_session_expired', 410);
  }
  if (sha256(input.agentCode || '') !== session0.agent_code_hash) {
    await pool.query(
      `UPDATE credit_station_sessions SET attempts = attempts + 1,
         status = CASE WHEN attempts + 1 >= 3 THEN 'cancelled' ELSE status END WHERE id=$1`, [session0.id]);
    fail('Incorrect agent code', 'station_agent_code_incorrect', 403);
  }
  // Resolve identity before the money transaction. PIN verification
  // persists lockout state on the pool.
  let customerUserId = input.customerUserId || null;
  let provisional = null;
  if (!customerUserId && input.phone) {
    const phone = String(input.phone).trim();
    const existing = await pool.query('SELECT * FROM credit_provisional_accounts WHERE phone=$1', [phone]);
    provisional = existing.rows[0] || null;
    if (!provisional) {
      if (!/^\d{4,8}$/.test(String(input.pin || ''))) fail('Choose a 4 to 8 digit PIN', 'pin_invalid');
      // Brand-new provisional identity only. A phone already tied to a
      // real account (users.phone) cannot be claimed provisionally.
      const clash = await pool.query(
        `SELECT id FROM users WHERE phone=$1 AND deleted_at IS NULL LIMIT 1`, [phone]).catch(() => ({ rows: [] }));
      if (clash.rows[0]) fail('This phone belongs to an existing account. Sign in to continue.', 'station_provisional_phone_taken', 409);
      provisional = await withTransaction(pool, async (client) => {
        const email = `provisional-${sha256(phone).slice(0, 24)}@provisional.oxsteed.invalid`;
        const u = await client.query(
          `INSERT INTO users (email, password_hash, first_name, last_name, role, phone)
           VALUES ($1,'provisional-no-password','OxSteed','Customer','customer',$2) RETURNING id`,
          [email, phone]);
        const ins = await client.query(
          'INSERT INTO credit_provisional_accounts (phone, user_id, country_code) VALUES ($1,$2,$3) RETURNING *',
          [phone, u.rows[0].id, input.countryCode || null]);
        await client.query('INSERT INTO credit_user_pins (user_id, pin_hash) VALUES ($1,$2)',
          [u.rows[0].id, hashPin(input.pin)]);
        return ins.rows[0];
      }, 'station_provisional_create');
      customerUserId = provisional.user_id;
    } else {
      customerUserId = provisional.user_id;
      await verifyPin(customerUserId, input.pin);
    }
  } else if (customerUserId) {
    await verifyPin(customerUserId, input.pin);
    const prov = await pool.query('SELECT * FROM credit_provisional_accounts WHERE user_id=$1', [customerUserId]);
    provisional = prov.rows[0] || null;
  }
  if (!customerUserId) fail('Customer identity is required', 'station_customer_required', 401);
  const pinWeb = !input.customerUserId || Boolean(provisional && !provisional.verified_at);
  try {
  return await withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM credit_station_sessions WHERE id=$1 FOR UPDATE', [session0.id]);
    const session = rows[0];
    if (session.status !== 'open') fail('Station session is no longer open', 'station_session_closed', 409);
    if (new Date(session.expires_at) <= new Date()) fail('Station session expired. Ask the agent for a fresh code.', 'station_session_expired', 410);
    const station = await getStation(client, session.station_id, true);
    if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    const amount = Number(session.amount_minor);
    await amlCheck(client, { station, customerUserId, amountMinor: amount, currencyCode: session.currency_code, cfg, pinWeb });
    if (provisional && !provisional.verified_at) {
      const caps = cfg.station_provisional_caps_minor || {};
      const capHtg = caps.HTG ?? cfg.station_provisional_monthly_cap_htg_minor ?? 1500000;
      const usedHtg = await provisionalMonthlyUsedHtg(client, customerUserId);
      const amountHtg = await toHtgMinor(client, amount, session.currency_code);
      if (usedHtg === null || amountHtg === null || usedHtg + amountHtg > capHtg) {
        const err = new AppError('Provisional account monthly limit reached. Full identification is required above this limit.', 409, 'station_provisional_limit');
        err.amlFlag = { stationId: station.id, customerUserId, reasonCode: 'provisional_ceiling', detail: { amountMinor: amount, currencyCode: session.currency_code } };
        throw err;
      }
    }
    const inv = await inventoryRow(client, session.station_id, session.currency_code);
    const cashMinor = session.kind === 'cash_out'
      ? cashOutCash({ amountMinor: amount, spreadBps: session.spread_bps, maxSpreadBps: cfg.station_cashout_max_spread_bps ?? 100 })
      : amount;
    const ins = await client.query(
      `INSERT INTO credit_station_transactions
         (station_id, customer_user_id, kind, amount_minor, fee_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING *`,
      [session.station_id, customerUserId, session.kind, amount, amount - cashMinor, session.currency_code,
       `station-session:${session.id}`, JSON.stringify({ cashMinor, provisional: Boolean(provisional && !provisional.verified_at) })]);
    // Wallet movement is atomic with session completion: cash-in loads
    // the customer from treasury against station inventory; cash-out
    // debits the customer to treasury and credits inventory. Inventory
    // XOR owner wallet: the owner wallet is never a leg.
    if (session.kind === 'cash_in') {
      if (Number(inv.balance_minor - inv.reserved_minor) < amount) fail('Station inventory is insufficient', 'station_inventory_insufficient', 409);
      await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor - $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
        [session.station_id, session.currency_code, amount]);
      await cashback.walletMove(client, { toUserId: customerUserId, amountMinor: amount, currencyCode: session.currency_code,
        idempotencyKey: `station-cash-in:${session.id}`, referenceType: 'station_transaction', referenceId: ins.rows[0].id,
        reason: 'Station cash-in at par' });
    } else {
      await cashback.walletMove(client, { fromUserId: customerUserId, amountMinor: amount, currencyCode: session.currency_code,
        idempotencyKey: `station-cash-out:${session.id}`, referenceType: 'station_transaction', referenceId: ins.rows[0].id,
        reason: 'Station cash-out' });
      await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
        [session.station_id, session.currency_code, amount]);
    }
    if (input.reservationId) {
      await fulfilReservation(client, { reservationId: input.reservationId, customerUserId, stationId: session.station_id, transactionId: ins.rows[0].id });
    }
    await client.query(`UPDATE credit_station_sessions SET status='completed', customer_user_id=$2, transaction_id=$3, completed_at=NOW() WHERE id=$1`,
      [session.id, customerUserId, ins.rows[0].id]);
    return { transaction: ins.rows[0], cashMinor, customerUserId };
  }, 'station_confirm');
  } catch (err) {
    // AML flag commits after rollback, outside the failing transaction.
    if (err.amlFlag) await amlFlag(err.amlFlag.stationId, err.amlFlag.customerUserId, err.amlFlag.reasonCode, err.amlFlag.detail);
    throw err;
  }
}

async function finder({ countryCode, latitude, longitude, kind } = {}) {
  const { rows } = await pool.query(
    `SELECT s.id, s.name, s.country_code, s.address, s.latitude, s.longitude, s.hours, s.tier,
            s.cash_in_available, s.cash_out_available, s.discreet_branding,
            s.rating_sum, s.rating_count,
            COALESCE(json_agg(json_build_object('currency', i.currency_code,
              'available', i.balance_minor - i.reserved_minor)) FILTER (WHERE i.station_id IS NOT NULL), '[]') AS inventory
       FROM credit_stations s LEFT JOIN credit_station_inventory i ON i.station_id = s.id
      WHERE s.status='active' AND ($1::text IS NULL OR s.country_code=$1)
      GROUP BY s.id ORDER BY s.name LIMIT 200`, [countryCode || null]);
  return rows.map((r) => {
    const inv = typeof r.inventory === 'string' ? JSON.parse(r.inventory) : r.inventory;
    const hasInventory = inv.some((i) => Number(i.available) > 0);
    let distanceKm = null;
    if (latitude != null && longitude != null && r.latitude != null) {
      const rad = (d) => (d * Math.PI) / 180;
      const dLat = rad(r.latitude - latitude); const dLon = rad(r.longitude - longitude);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(latitude)) * Math.cos(rad(r.latitude)) * Math.sin(dLon / 2) ** 2;
      distanceKm = Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
    }
    return {
      ...r, inventory: inv.map((i) => ({ currency: i.currency, available: Number(i.available) > 0 })),
      cashInAvailable: Boolean(r.cash_in_available && hasInventory),
      cashOutAvailable: Boolean(r.cash_out_available),
      rating: r.rating_count ? Math.round((r.rating_sum / r.rating_count) * 10) / 10 : null,
      distanceKm,
    };
  }).filter((s) => (kind === 'cash_in' ? s.cashInAvailable : kind === 'cash_out' ? s.cashOutAvailable : true))
    .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));
}

async function expireReservations(client = pool) {
  const { rows } = await client.query(
    `UPDATE credit_station_reservations SET status='expired'
      WHERE status='active' AND expires_at <= NOW() RETURNING *`);
  for (const r of rows) {
    if (r.kind === 'cash_in') {
      await client.query('UPDATE credit_station_inventory SET reserved_minor = GREATEST(0, reserved_minor - $3) WHERE station_id=$1 AND currency_code=$2',
        [r.station_id, r.currency_code, r.amount_minor]);
    }
  }
  return { expired: rows.length };
}
async function fulfilReservation(client, { reservationId, customerUserId, stationId, transactionId }) {
  const { rows } = await client.query('SELECT * FROM credit_station_reservations WHERE id=$1 FOR UPDATE', [reservationId]);
  const r = rows[0];
  if (!r || r.status !== 'active' || String(r.customer_user_id) !== String(customerUserId) || String(r.station_id) !== String(stationId)) {
    fail('Reservation is not active for this customer and station', 'station_reservation_invalid', 409);
  }
  if (new Date(r.expires_at) <= new Date()) fail('Reservation expired', 'station_reservation_expired', 410);
  if (r.kind === 'cash_in') {
    await client.query('UPDATE credit_station_inventory SET reserved_minor = GREATEST(0, reserved_minor - $3) WHERE station_id=$1 AND currency_code=$2',
      [r.station_id, r.currency_code, r.amount_minor]);
  }
  await client.query(`UPDATE credit_station_reservations SET status='fulfilled', fulfilled_transaction_id=$2 WHERE id=$1`,
    [reservationId, transactionId || null]);
  return r;
}
async function cancelReservation({ reservationId, customerUserId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM credit_station_reservations WHERE id=$1 FOR UPDATE', [reservationId]);
    const r = rows[0];
    if (!r || String(r.customer_user_id) !== String(customerUserId)) fail('Reservation not found', 'station_reservation_not_found', 404);
    if (r.status !== 'active') return r;
    if (r.kind === 'cash_in') {
      await client.query('UPDATE credit_station_inventory SET reserved_minor = GREATEST(0, reserved_minor - $3) WHERE station_id=$1 AND currency_code=$2',
        [r.station_id, r.currency_code, r.amount_minor]);
    }
    const upd = await client.query(`UPDATE credit_station_reservations SET status='cancelled' WHERE id=$1 RETURNING *`, [reservationId]);
    return upd.rows[0];
  }, 'station_reservation_cancel');
}
async function reserve({ stationId, customerUserId, kind, amountMinor, currencyCode }) {
  await cashback.assertEnabled();
  await expireReservations();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    if (kind === 'cash_in') {
      const inv = await inventoryRow(client, stationId, cur);
      if (Number(inv.balance_minor - inv.reserved_minor) < amount) fail('Station inventory is insufficient', 'station_inventory_insufficient', 409);
      await client.query('UPDATE credit_station_inventory SET reserved_minor = reserved_minor + $3 WHERE station_id=$1 AND currency_code=$2', [stationId, cur, amount]);
    }
    const { rows } = await client.query(
      `INSERT INTO credit_station_reservations (station_id, customer_user_id, kind, amount_minor, currency_code, expires_at)
       VALUES ($1,$2,$3,$4,$5,NOW() + INTERVAL '2 hours') RETURNING *`,
      [stationId, customerUserId, kind, amount, cur]);
    return rows[0];
  }, 'station_reserve');
}

async function reverseSameDay({ transactionId, actorUserId }) {
  await cashback.assertEnabled();
  // Both parties confirm separately as themselves; no body-supplied
  // counterparty id. First confirmation records and waits, second
  // executes inventory and wallet reversal atomically.
  const found = await pool.query('SELECT * FROM credit_station_transactions WHERE id=$1', [transactionId]);
  const tx0 = found.rows[0];
  if (!tx0 || tx0.status !== 'completed') fail('Transaction cannot be reversed', 'station_reversal_invalid', 409);
  if (new Date(tx0.created_at).toDateString() !== new Date().toDateString()) {
    fail('Same-day reversal window has passed. Contact support.', 'station_reversal_window', 409);
  }
  const station0 = await getStation(pool, tx0.station_id);
  const role = String(tx0.customer_user_id) === String(actorUserId) ? 'customer'
    : String(station0.owner_user_id) === String(actorUserId) ? 'station_owner' : null;
  if (!role) fail('Reversal needs both parties confirming', 'station_reversal_both_parties', 403);
  await pool.query(
    `INSERT INTO credit_station_reversal_confirmations (transaction_id, user_id, party_role)
     VALUES ($1,$2,$3) ON CONFLICT (transaction_id, party_role) DO NOTHING`,
    [transactionId, actorUserId, role]);
  const confs = await pool.query(
    'SELECT party_role FROM credit_station_reversal_confirmations WHERE transaction_id=$1', [transactionId]);
  if (confs.rows.length < 2) return { pendingConfirmation: true, confirmedBy: role, waitingFor: role === 'customer' ? 'station_owner' : 'customer' };
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM credit_station_transactions WHERE id=$1 FOR UPDATE', [transactionId]);
    const tx = rows[0];
    if (!tx || tx.status !== 'completed') fail('Transaction cannot be reversed', 'station_reversal_invalid', 409);
    const amount = Number(tx.amount_minor);
    const delta = tx.kind === 'cash_in' ? amount : -amount;
    const inv = await inventoryRow(client, tx.station_id, tx.currency_code);
    if (Number(inv.balance_minor) + delta < 0) fail('Inventory cannot cover this reversal', 'station_inventory_insufficient', 409);
    // Wallet leg mirrors the original: cash-in reversal debits the
    // customer back to treasury; cash-out reversal reloads them.
    if (tx.kind === 'cash_in') {
      await cashback.walletMove(client, { fromUserId: tx.customer_user_id, amountMinor: amount, currencyCode: tx.currency_code,
        idempotencyKey: `station-reversal:${tx.id}`, referenceType: 'station_reversal', referenceId: tx.id, reason: 'Station cash-in reversal' });
    } else if (tx.kind === 'cash_out') {
      await cashback.walletMove(client, { toUserId: tx.customer_user_id, amountMinor: amount, currencyCode: tx.currency_code,
        idempotencyKey: `station-reversal:${tx.id}`, referenceType: 'station_reversal', referenceId: tx.id, reason: 'Station cash-out reversal' });
    } else {
      fail('Only cash-in and cash-out transactions reverse this way', 'station_reversal_invalid', 409);
    }
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3 WHERE station_id=$1 AND currency_code=$2',
      [tx.station_id, tx.currency_code, delta]);
    await client.query(`UPDATE credit_station_transactions SET status='reversed' WHERE id=$1`, [tx.id]);
    const ins = await client.query(
      `INSERT INTO credit_station_transactions (station_id, customer_user_id, kind, amount_minor, currency_code, idempotency_key, reversal_of)
       VALUES ($1,$2,'reversal',$3,$4,$5,$6) RETURNING *`,
      [tx.station_id, tx.customer_user_id, tx.amount_minor, tx.currency_code, `reversal:${tx.id}`, tx.id]);
    return { reversal: ins.rows[0] };
  }, 'station_reverse');
}

async function rateStation({ stationId, customerUserId, rating }) {
  const r = Number(rating);
  if (!Number.isInteger(r) || r < 1 || r > 5) fail('Rating must be 1 to 5', 'station_rating_invalid');
  const { rows } = await pool.query(
    'UPDATE credit_stations SET rating_sum = rating_sum + $2, rating_count = rating_count + 1 WHERE id=$1 RETURNING rating_sum, rating_count',
    [stationId, r]);
  if (!rows[0]) fail('Station not found', 'station_not_found', 404);
  return { rating: Math.round((rows[0].rating_sum / rows[0].rating_count) * 10) / 10, count: rows[0].rating_count };
}
async function complain({ stationId, customerUserId, transactionId, category, body }) {
  const { rows } = await pool.query(
    'INSERT INTO credit_station_complaints (station_id, customer_user_id, transaction_id, category, body) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [stationId, customerUserId || null, transactionId || null, String(category || 'other').slice(0, 48), body || null]);
  return rows[0];
}
async function setAvailability({ stationId, ownerUserId, cashInAvailable, cashOutAvailable }) {
  const { rows } = await pool.query(
    `UPDATE credit_stations SET cash_in_available=COALESCE($3,cash_in_available),
       cash_out_available=COALESCE($4,cash_out_available), updated_at=NOW()
     WHERE id=$1 AND owner_user_id=$2 RETURNING *`,
    [stationId, ownerUserId, cashInAvailable ?? null, cashOutAvailable ?? null]);
  if (!rows[0]) fail('Station not found', 'station_not_found', 404);
  return rows[0];
}
async function suspendStation({ stationId, reason }) {
  const { rows } = await pool.query(`UPDATE credit_stations SET status='suspended', updated_at=NOW() WHERE id=$1 RETURNING *`, [stationId]);
  if (!rows[0]) fail('Station not found', 'station_not_found', 404);
  await pool.query('INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
    [stationId, 'station_suspended', JSON.stringify({ reason: reason || null })]);
  return rows[0];
}
async function myStations(ownerUserId) {
  const { rows } = await pool.query(
    `SELECT s.*, COALESCE(json_agg(json_build_object('currency', i.currency_code, 'balance', i.balance_minor, 'reserved', i.reserved_minor))
       FILTER (WHERE i.station_id IS NOT NULL), '[]') AS inventory
       FROM credit_stations s LEFT JOIN credit_station_inventory i ON i.station_id=s.id
      WHERE s.owner_user_id=$1 GROUP BY s.id ORDER BY s.created_at DESC`, [ownerUserId]);
  return rows;
}
async function stationHistory(stationId, ownerUserId) {
  const station = await getStation(pool, stationId);
  if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
  const { rows } = await pool.query('SELECT * FROM credit_station_transactions WHERE station_id=$1 ORDER BY created_at DESC LIMIT 100', [stationId]);
  const earnings = await pool.query(
    `SELECT currency_code, COALESCE(SUM(fee_minor),0)::bigint AS spread_and_discount
       FROM credit_station_transactions WHERE station_id=$1 GROUP BY currency_code`, [stationId]);
  return { transactions: rows, earnings: earnings.rows };
}

// Float credit line draw/repay for proven agents (bond collateralized).
async function floatLine({ stationId, currencyCode, limitMinor, adminUserId }) {
  const station = await getStation(pool, stationId);
  if (Number(station.bond_minor) <= 0 || !station.bond_verified_at) fail('Float lines require a verified bond', 'station_bond_required', 409);
  const { rows } = await pool.query(
    'INSERT INTO credit_station_float_lines (station_id, currency_code, limit_minor) VALUES ($1,$2,$3) RETURNING *',
    [stationId, currency(currencyCode), minor(limitMinor, 'limitMinor')]);
  return rows[0];
}
async function drawFloat({ stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey }) {
  await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    const line = await client.query(
      `SELECT * FROM credit_station_float_lines WHERE station_id=$1 AND currency_code=$2 AND status='active' ORDER BY created_at LIMIT 1 FOR UPDATE`,
      [stationId, cur]);
    if (!line.rows[0] || Number(line.rows[0].drawn_minor) + amount > Number(line.rows[0].limit_minor)) {
      fail('Float line limit reached', 'station_float_limit', 409);
    }
    await client.query('UPDATE credit_station_float_lines SET drawn_minor = drawn_minor + $2 WHERE id=$1', [line.rows[0].id, amount]);
    await inventoryRow(client, stationId, cur);
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3 WHERE station_id=$1 AND currency_code=$2', [stationId, cur, amount]);
    const { rows } = await client.query(
      `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, currency_code, idempotency_key)
       VALUES ($1,'float_draw',$2,$3,$4) RETURNING *`, [stationId, amount, cur, idempotencyKey]);
    return rows[0];
  }, 'station_float_draw');
}

// Savings circles: contributions debit member wallets into treasury
// escrow atomically with the entry; payout loads the recipient from
// escrow in the same transaction. Unique (circle, cycle, member, kind)
// makes inflated or duplicate pots impossible; solo circles cannot pay.
async function createCircle({ name, currencyCode, contributionMinor, cycleDays, createdBy, memberUserIds }) {
  await cashback.assertEnabled();
  const members = [createdBy, ...(memberUserIds || []).filter((id) => String(id) !== String(createdBy))];
  if (members.length < 2) fail('A savings circle needs at least two members', 'circle_members_required', 409);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'INSERT INTO credit_savings_circles (name, currency_code, contribution_minor, cycle_days, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [String(name).slice(0, 160), currency(currencyCode), minor(contributionMinor, 'contributionMinor'), cycleDays || 30, createdBy]);
    for (let i = 0; i < members.length; i += 1) {
      await client.query('INSERT INTO credit_savings_circle_members (circle_id, user_id, payout_order) VALUES ($1,$2,$3)',
        [rows[0].id, members[i], i + 1]);
    }
    return { ...rows[0], members };
  }, 'savings_circle_create');
}
async function circleContribute({ circleId, userId, idempotencyKey }) {
  await cashback.assertEnabled();
  if (!idempotencyKey) fail('idempotencyKey is required', 'circle_idempotency_required');
  return withTransaction(pool, async (client) => {
    const circle = await client.query('SELECT * FROM credit_savings_circles WHERE id=$1 FOR UPDATE', [circleId]);
    if (!circle.rows[0] || circle.rows[0].status !== 'active') fail('Circle is not active', 'circle_inactive', 409);
    const member = await client.query('SELECT * FROM credit_savings_circle_members WHERE circle_id=$1 AND user_id=$2 AND status=$3', [circleId, userId, 'active']);
    if (!member.rows[0]) fail('Not a circle member', 'circle_forbidden', 403);
    const prior = await client.query('SELECT * FROM credit_savings_circle_entries WHERE idempotency_key=$1', [idempotencyKey]);
    if (prior.rows[0]) return { replay: true, entry: prior.rows[0] };
    const dup = await client.query(
      `SELECT * FROM credit_savings_circle_entries WHERE circle_id=$1 AND cycle=$2 AND user_id=$3 AND kind='contribution'`,
      [circleId, circle.rows[0].current_cycle, userId]);
    if (dup.rows[0]) return { replay: true, entry: dup.rows[0] };
    await cashback.walletMove(client, { fromUserId: userId, amountMinor: Number(circle.rows[0].contribution_minor),
      currencyCode: circle.rows[0].currency_code, idempotencyKey: `circle-contrib:${idempotencyKey}`,
      referenceType: 'savings_circle', referenceId: circleId, reason: 'Savings circle contribution' });
    const { rows } = await client.query(
      `INSERT INTO credit_savings_circle_entries (circle_id, user_id, kind, cycle, amount_minor, idempotency_key)
       VALUES ($1,$2,'contribution',$3,$4,$5) RETURNING *`,
      [circleId, userId, circle.rows[0].current_cycle, circle.rows[0].contribution_minor, idempotencyKey]);
    return { entry: rows[0] };
  }, 'savings_circle_contribute');
}
async function circlePayout({ circleId, actorUserId }) {
  await cashback.assertEnabled();
  return withTransaction(pool, async (client) => {
    const circle = await client.query('SELECT * FROM credit_savings_circles WHERE id=$1 FOR UPDATE', [circleId]);
    if (!circle.rows[0] || circle.rows[0].status !== 'active') fail('Circle is not active', 'circle_inactive', 409);
    const c = circle.rows[0];
    const existing = await client.query(
      'SELECT * FROM credit_savings_circle_entries WHERE idempotency_key=$1',
      [`circle-payout:${circleId}:${c.current_cycle}`]);
    if (existing.rows[0]) return { payout: existing.rows[0], replay: true };
    const members = await client.query(
      `SELECT * FROM credit_savings_circle_members WHERE circle_id=$1 AND status='active' ORDER BY payout_order`, [circleId]);
    if (members.rows.length < 2) fail('A savings circle needs at least two members', 'circle_members_required', 409);
    const paid = await client.query(
      `SELECT user_id FROM credit_savings_circle_entries WHERE circle_id=$1 AND kind='payout'`, [circleId]);
    const paidIds = new Set(paid.rows.map((r) => String(r.user_id)));
    const next = members.rows.find((m) => !paidIds.has(String(m.user_id))) || members.rows[0];
    const contribs = await client.query(
      `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total, COUNT(DISTINCT user_id)::int AS contributors
         FROM credit_savings_circle_entries WHERE circle_id=$1 AND kind='contribution' AND cycle=$2`,
      [circleId, c.current_cycle]);
    if (Number(contribs.rows[0].contributors) < members.rows.length) {
      fail('Cycle contributions are not complete', 'circle_cycle_incomplete', 409);
    }
    const amount = Number(contribs.rows[0].total);
    const expected = Number(c.contribution_minor) * members.rows.length;
    if (amount !== expected) fail('Circle pot does not match member contributions', 'circle_pot_mismatch', 409);
    await cashback.walletMove(client, { toUserId: next.user_id, amountMinor: amount, currencyCode: c.currency_code,
      idempotencyKey: `circle-payout-load:${circleId}:${c.current_cycle}`,
      referenceType: 'savings_circle', referenceId: circleId, reason: 'Savings circle rotating payout' });
    const { rows } = await client.query(
      `INSERT INTO credit_savings_circle_entries (circle_id, user_id, kind, cycle, amount_minor, idempotency_key)
       VALUES ($1,$2,'payout',$3,$4,$5) RETURNING *`,
      [circleId, next.user_id, c.current_cycle, amount, `circle-payout:${circleId}:${c.current_cycle}`]);
    await client.query('UPDATE credit_savings_circles SET current_cycle = current_cycle + 1 WHERE id=$1', [circleId]);
    return { payout: rows[0], recipientUserId: next.user_id, amountMinor: amount, currencyCode: c.currency_code };
  }, 'savings_circle_payout');
}

// Diaspora payer: topup row and wallet transfer commit atomically;
// the unique idempotency key arbitrates races, replay returns the row.
async function diasporaTopup({ senderUserId, recipientUserId, amountMinor, currencyCode, purpose, idempotencyKey }) {
  await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  if (!idempotencyKey) fail('idempotencyKey is required', 'diaspora_idempotency_required');
  if (String(senderUserId) === String(recipientUserId)) fail('Cannot top up yourself', 'diaspora_same_user', 409);
  return withTransaction(pool, async (client) => {
    const ins = await client.query(
      `INSERT INTO credit_diaspora_topups (sender_user_id, recipient_user_id, amount_minor, currency_code, purpose, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
      [senderUserId, recipientUserId, amount, cur, purpose || 'family', idempotencyKey]);
    if (!ins.rows[0]) {
      const prior = await client.query('SELECT * FROM credit_diaspora_topups WHERE idempotency_key=$1', [idempotencyKey]);
      return { replay: true, topup: prior.rows[0] };
    }
    const credit = require('./oxsteedCreditService');
    await credit.transferCreditInTransaction(client, {
      senderCustomerId: senderUserId, recipientCustomerId: recipientUserId, amountCents: amount,
      currencyCode: cur, idempotencyKey: `diaspora:${idempotencyKey}`, actorUserId: senderUserId,
      referenceType: 'diaspora_topup', referenceId: ins.rows[0].id, description: 'Diaspora top-up',
    });
    return { topup: ins.rows[0] };
  }, 'diaspora_topup');
}

async function adminStations() {
  const stations = await pool.query('SELECT * FROM credit_stations ORDER BY created_at DESC LIMIT 200');
  const flags = await pool.query(`SELECT * FROM credit_station_aml_flags WHERE status='open' ORDER BY created_at DESC LIMIT 100`);
  const complaints = await pool.query(`SELECT * FROM credit_station_complaints WHERE status='open' ORDER BY created_at DESC LIMIT 100`);
  const liquidity = await pool.query(
    `SELECT s.country_code, i.currency_code, COALESCE(SUM(i.balance_minor),0)::bigint AS inventory,
            COUNT(DISTINCT s.id)::int AS stations
       FROM credit_stations s LEFT JOIN credit_station_inventory i ON i.station_id=s.id
      WHERE s.status='active' GROUP BY s.country_code, i.currency_code`);
  return { stations: stations.rows, amlFlags: flags.rows, complaints: complaints.rows, liquidity: liquidity.rows };
}

module.exports = {
  hashPin, verifyPinHash, wholesalePrice, cashOutCash, TIER_DAILY_CAP,
  setPin, registerStation, completeTraining, buyInventory, createSession,
  confirmSession, finder, reserve, reverseSameDay, rateStation, complain,
  setAvailability, suspendStation, myStations, stationHistory,
  floatLine, drawFloat, createCircle, circleContribute, circlePayout,
  diasporaTopup, adminStations, adminVerifyStation, verifyProvisional,
  expireReservations, cancelReservation, amlFlag, verifyPin,
};
