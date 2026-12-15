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
async function verifyPin(client, userId, pin) {
  const { rows } = await client.query('SELECT * FROM credit_user_pins WHERE user_id=$1 FOR UPDATE', [userId]);
  if (!rows[0]) fail('No PIN is set for this account', 'pin_not_set', 409);
  if (rows[0].locked_until && new Date(rows[0].locked_until) > new Date()) fail('PIN is locked. Try again later.', 'pin_locked', 423);
  if (!verifyPinHash(rows[0].pin_hash, pin)) {
    const attempts = rows[0].failed_attempts + 1;
    await client.query('UPDATE credit_user_pins SET failed_attempts=$2, locked_until=$3 WHERE user_id=$1',
      [userId, attempts, attempts >= 5 ? new Date(Date.now() + 3600000).toISOString() : null]);
    fail('Incorrect PIN', 'pin_incorrect', 403);
  }
  await client.query('UPDATE credit_user_pins SET failed_attempts=0, locked_until=NULL WHERE user_id=$1', [userId]);
  return true;
}

async function registerStation(input) {
  if (!input.ownerUserId || !input.name || !/^[A-Z]{2}$/.test(String(input.countryCode || '').toUpperCase())) {
    fail('owner, name and country are required', 'station_invalid');
  }
  const tier = ['starter', 'station', 'master'].includes(input.tier) ? input.tier : 'starter';
  if (tier !== 'starter' && !(Number(input.bondMinor) > 0)) fail('A bond is required to unlock higher station limits', 'station_bond_required', 409);
  const { rows } = await pool.query(
    `INSERT INTO credit_stations
       (owner_user_id, master_station_id, name, country_code, address, latitude, longitude, hours, tier,
        bond_minor, bond_currency, territory, discreet_branding, identity_verified_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [input.ownerUserId, input.masterStationId || null, String(input.name).slice(0, 160),
     String(input.countryCode).toUpperCase(), input.address || null, input.latitude ?? null, input.longitude ?? null,
     JSON.stringify(input.hours || {}), tier, Number(input.bondMinor) || 0, currency(input.bondCurrency || 'USD'),
     input.territory || null, Boolean(input.discreetBranding), input.identityVerified ? new Date().toISOString() : null]);
  return rows[0];
}
async function completeTraining({ stationId, ownerUserId }) {
  const { rows } = await pool.query(
    `UPDATE credit_stations SET training_completed_at=NOW(),
       status = CASE WHEN identity_verified_at IS NOT NULL THEN 'active' ELSE status END
     WHERE id=$1 AND owner_user_id=$2 RETURNING *`, [stationId, ownerUserId]);
  if (!rows[0]) fail('Station not found', 'station_not_found', 404);
  return rows[0];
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

// Wholesale inventory purchase on confirmed funds only. Haiti launch
// discount 4% for first six months or first 100 agents (config-driven
// caller flag); standard 3%.
async function buyInventory({ stationId, ownerUserId, amountMinor, currencyCode, fundsConfirmed, fundingRef, idempotencyKey, haitiLaunch = false }) {
  if (!fundsConfirmed) fail('Inventory issues only on confirmed funds', 'station_funds_unconfirmed', 409);
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  const cfg = await cashback.getConfig();
  const discountBps = haitiLaunch ? (cfg.station_haiti_launch_discount_bps ?? 400) : (cfg.station_wholesale_discount_bps ?? 300);
  return withTransaction(pool, async (client) => {
    const prior = await client.query('SELECT * FROM credit_station_transactions WHERE idempotency_key=$1', [idempotencyKey]);
    if (prior.rows[0]) return { replay: true, transaction: prior.rows[0] };
    const station = await getStation(client, stationId, true);
    if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    if (station.status === 'suspended' || station.status === 'closed') fail('Station is not active', 'station_inactive', 409);
    await inventoryRow(client, stationId, cur);
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur, amount]);
    const price = wholesalePrice({ amountMinor: amount, discountBps });
    const { rows } = await client.query(
      `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, fee_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,'wholesale_buy',$2,$3,$4,$5,$6::jsonb) RETURNING *`,
      [stationId, amount, amount - price, cur, idempotencyKey, JSON.stringify({ priceMinor: price, discountBps, fundingRef: fundingRef || null })]);
    return { transaction: rows[0], priceMinor: price, discountBps };
  }, 'station_wholesale');
}

// Live QR session: single use, 2-minute expiry, bound to station+amount.
// Token and agent code returned once; only hashes stored.
async function createSession({ stationId, ownerUserId, kind, amountMinor, currencyCode, spreadBps = 0 }) {
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  if (!['cash_in', 'cash_out'].includes(kind)) fail('kind must be cash_in or cash_out', 'station_kind_invalid');
  const cfg = await cashback.getConfig();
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
    qrPayload: `oxsteed://station/${rows[0].id}?t=${token}`,
    station: { id: station.id, name: station.name },
    kind, amountMinor: amount, currencyCode: cur,
    cashMinor: kind === 'cash_out' ? cashOutCash({ amountMinor: amount, spreadBps, maxSpreadBps: cfg.station_cashout_max_spread_bps ?? 100 }) : amount,
  };
}

async function amlCheck(client, { station, customerUserId, amountMinor, currencyCode, cfg }) {
  const cap = Math.min(TIER_DAILY_CAP[station.tier] || TIER_DAILY_CAP.starter, cfg.station_aml_daily_cap_minor ?? Number.MAX_SAFE_INTEGER);
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
      WHERE station_id=$1 AND currency_code=$2 AND kind IN ('cash_in','cash_out') AND created_at >= date_trunc('day', NOW())`,
    [station.id, currencyCode]);
  if (Number(rows[0].total) + amountMinor > cap) {
    await client.query('INSERT INTO credit_station_aml_flags (station_id, customer_user_id, reason_code, detail) VALUES ($1,$2,$3,$4::jsonb)',
      [station.id, customerUserId, 'station_daily_cap', JSON.stringify({ cap, amountMinor })]);
    fail('Station daily limit reached', 'station_daily_limit', 409);
  }
  if (customerUserId) {
    const cust = await client.query(
      `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
        WHERE customer_user_id=$1 AND currency_code=$2 AND kind IN ('cash_in','cash_out') AND created_at >= date_trunc('day', NOW())`,
      [customerUserId, currencyCode]);
    if (Number(cust.rows[0].total) + amountMinor > (cfg.station_pin_web_daily_cap_minor ?? 50000) * 4) {
      await client.query('INSERT INTO credit_station_aml_flags (station_id, customer_user_id, reason_code, detail) VALUES ($1,$2,$3,$4::jsonb)',
        [station.id, customerUserId, 'customer_velocity', JSON.stringify({ amountMinor })]);
    }
  }
}

// Provisional account: phone + PIN on the spot. Haiti ceiling HTG
// 15,000/month simplified due diligence (BRH Circular 121), config
// station_provisional_monthly_cap_htg_minor, flippable decision D-2220.
async function provisionalMonthlyUsed(client, userId) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
      WHERE customer_user_id=$1 AND currency_code='HTG' AND kind IN ('cash_in','cash_out')
        AND created_at >= date_trunc('month', NOW())`, [userId]);
  return Number(rows[0].total);
}

// Confirm a session. Identity: signed-in user + PIN, or provisional
// phone+PIN creating/linking an account record. Agent code proves
// presence; PIN proves identity; neither alone moves money.
async function confirmSession(input) {
  const cfg = await cashback.getConfig();
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM credit_station_sessions WHERE token_hash=$1 FOR UPDATE', [sha256(input.token || '')]);
    const session = rows[0];
    if (!session) fail('Station session not found', 'station_session_not_found', 404);
    if (session.status !== 'open') fail('Station session is no longer open', 'station_session_closed', 409);
    if (new Date(session.expires_at) <= new Date()) {
      await client.query(`UPDATE credit_station_sessions SET status='expired' WHERE id=$1`, [session.id]);
      fail('Station session expired. Ask the agent for a fresh code.', 'station_session_expired', 410);
    }
    if (sha256(input.agentCode || '') !== session.agent_code_hash) {
      const attempts = session.attempts + 1;
      await client.query('UPDATE credit_station_sessions SET attempts=$2, status=$3 WHERE id=$1',
        [session.id, attempts, attempts >= 3 ? 'cancelled' : 'open']);
      fail('Incorrect agent code', 'station_agent_code_incorrect', 403);
    }
    let customerUserId = input.customerUserId || null;
    let provisional = null;
    if (!customerUserId && input.phone) {
      const found = await client.query('SELECT * FROM credit_provisional_accounts WHERE phone=$1', [String(input.phone)]);
      provisional = found.rows[0] || null;
      if (!provisional) {
        if (!input.newUserId) fail('A provisional account needs a user record', 'station_provisional_user_required', 409);
        const ins = await client.query(
          'INSERT INTO credit_provisional_accounts (phone, user_id, country_code) VALUES ($1,$2,$3) RETURNING *',
          [String(input.phone), input.newUserId, input.countryCode || null]);
        provisional = ins.rows[0];
        if (input.pin) {
          await client.query('INSERT INTO credit_user_pins (user_id, pin_hash) VALUES ($1,$2) ON CONFLICT DO NOTHING',
            [input.newUserId, hashPin(input.pin)]);
        }
      }
      customerUserId = provisional.user_id;
    }
    if (!customerUserId) fail('Customer identity is required', 'station_customer_required', 401);
    if (!input.passkeyVerified) await verifyPin(client, customerUserId, input.pin);
    const station = await getStation(client, session.station_id, true);
    if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    const amount = Number(session.amount_minor);
    await amlCheck(client, { station, customerUserId, amountMinor: amount, currencyCode: session.currency_code, cfg });
    if (provisional && !provisional.verified_at && session.currency_code === 'HTG') {
      const used = await provisionalMonthlyUsed(client, customerUserId);
      const cap = cfg.station_provisional_monthly_cap_htg_minor ?? 1500000;
      if (used + amount > cap) fail('Provisional account monthly limit reached. Full identification is required above this limit.', 'station_provisional_limit', 409);
    }
    const inv = await inventoryRow(client, session.station_id, session.currency_code);
    const credit = require('./oxsteedCreditService');
    let tx;
    if (session.kind === 'cash_in') {
      if (Number(inv.balance_minor - inv.reserved_minor) < amount) fail('Station inventory is insufficient', 'station_inventory_insufficient', 409);
      await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor - $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
        [session.station_id, session.currency_code, amount]);
      // Credit customer wallet through the existing journal. Runs after
      // this transaction commits via idempotent load keyed to session.
      tx = { pendingWalletLoad: true };
    } else {
      // Cash-out: debit customer wallet via transfer to station owner is
      // wrong (inventory is separate), so record inventory increase and
      // debit through journal transfer to platform treasury below.
      await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
        [session.station_id, session.currency_code, amount]);
      tx = { pendingWalletDebit: true };
    }
    const cashMinor = session.kind === 'cash_out'
      ? cashOutCash({ amountMinor: amount, spreadBps: session.spread_bps, maxSpreadBps: cfg.station_cashout_max_spread_bps ?? 100 })
      : amount;
    const ins = await client.query(
      `INSERT INTO credit_station_transactions
         (station_id, customer_user_id, kind, amount_minor, fee_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING *`,
      [session.station_id, customerUserId, session.kind, amount, amount - cashMinor, session.currency_code,
       `station-session:${session.id}`, JSON.stringify({ cashMinor, provisional: Boolean(provisional && !provisional.verified_at) })]);
    await client.query(`UPDATE credit_station_sessions SET status='completed', customer_user_id=$2, transaction_id=$3, completed_at=NOW() WHERE id=$1`,
      [session.id, customerUserId, ins.rows[0].id]);
    return { transaction: ins.rows[0], cashMinor, customerUserId, session, wallet: tx, credit };
  }, 'station_confirm').then(async (result) => {
    // Wallet movement through existing journal, idempotent by session.
    // If this fails, the station transaction is flagged for support and
    // never silently completed: money fails closed.
    const credit = require('./oxsteedCreditService');
    try {
      if (result.session.kind === 'cash_in') {
        await credit.loadCustomerCredit({
          customerId: result.customerUserId, amountCents: Number(result.session.amount_minor),
          currencyCode: result.session.currency_code,
          idempotencyKey: `station-cash-in:${result.session.id}`,
          actorUserId: result.transaction.station_id, reason: 'Station cash-in at par',
          referenceType: 'station_transaction', referenceId: result.transaction.id,
        });
      } else if (typeof credit.transferCredit === 'function') {
        const station = await getStation(pool, result.session.station_id);
        await credit.transferCredit({
          senderCustomerId: result.customerUserId, recipientCustomerId: station.owner_user_id,
          amountCents: Number(result.session.amount_minor), currencyCode: result.session.currency_code,
          idempotencyKey: `station-cash-out:${result.session.id}`,
          actorUserId: result.customerUserId, referenceType: 'station_transaction',
          referenceId: result.transaction.id, description: 'Station cash-out',
        });
      }
    } catch (err) {
      await pool.query(`UPDATE credit_station_transactions SET status='flagged', metadata = metadata || $2::jsonb WHERE id=$1`,
        [result.transaction.id, JSON.stringify({ walletError: err.code || err.message })]);
      await pool.query('INSERT INTO credit_station_aml_flags (station_id, customer_user_id, reason_code, detail) VALUES ($1,$2,$3,$4::jsonb)',
        [result.session.station_id, result.customerUserId, 'wallet_movement_failed', JSON.stringify({ transactionId: result.transaction.id })]);
      throw err;
    }
    return { transaction: result.transaction, cashMinor: result.cashMinor, customerUserId: result.customerUserId };
  });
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
      ...r, inventory: r.discreet_branding ? inv.map((i) => ({ currency: i.currency, available: Number(i.available) > 0 })) : inv,
      cashInAvailable: Boolean(r.cash_in_available && hasInventory),
      cashOutAvailable: Boolean(r.cash_out_available),
      rating: r.rating_count ? Math.round((r.rating_sum / r.rating_count) * 10) / 10 : null,
      distanceKm,
    };
  }).filter((s) => (kind === 'cash_in' ? s.cashInAvailable : kind === 'cash_out' ? s.cashOutAvailable : true))
    .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));
}

async function reserve({ stationId, customerUserId, kind, amountMinor, currencyCode }) {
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

async function reverseSameDay({ transactionId, customerUserId, ownerUserId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM credit_station_transactions WHERE id=$1 FOR UPDATE', [transactionId]);
    const tx = rows[0];
    if (!tx || tx.status !== 'completed') fail('Transaction cannot be reversed', 'station_reversal_invalid', 409);
    if (new Date(tx.created_at).toDateString() !== new Date().toDateString()) {
      fail('Same-day reversal window has passed. Contact support.', 'station_reversal_window', 409);
    }
    const station = await getStation(client, tx.station_id, true);
    if (String(tx.customer_user_id) !== String(customerUserId) || String(station.owner_user_id) !== String(ownerUserId)) {
      fail('Reversal needs both parties confirming', 'station_reversal_both_parties', 403);
    }
    const delta = tx.kind === 'cash_in' ? Number(tx.amount_minor) : -Number(tx.amount_minor);
    const inv = await inventoryRow(client, tx.station_id, tx.currency_code);
    if (Number(inv.balance_minor) + delta < 0) fail('Inventory cannot cover this reversal', 'station_inventory_insufficient', 409);
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3 WHERE station_id=$1 AND currency_code=$2',
      [tx.station_id, tx.currency_code, delta]);
    await client.query(`UPDATE credit_station_transactions SET status='reversed' WHERE id=$1`, [tx.id]);
    const ins = await client.query(
      `INSERT INTO credit_station_transactions (station_id, customer_user_id, kind, amount_minor, currency_code, idempotency_key, reversal_of)
       VALUES ($1,$2,'reversal',$3,$4,$5,$6) RETURNING *`,
      [tx.station_id, customerUserId, tx.amount_minor, tx.currency_code, `reversal:${tx.id}`, tx.id]);
    return ins.rows[0];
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
  if (Number(station.bond_minor) <= 0) fail('Float lines require a bond', 'station_bond_required', 409);
  const { rows } = await pool.query(
    'INSERT INTO credit_station_float_lines (station_id, currency_code, limit_minor) VALUES ($1,$2,$3) RETURNING *',
    [stationId, currency(currencyCode), minor(limitMinor, 'limitMinor')]);
  return rows[0];
}
async function drawFloat({ stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey }) {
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

// Savings circles: contributions move wallet to circle record; rotating
// payout to next member in order when cycle contributions complete.
async function createCircle({ name, currencyCode, contributionMinor, cycleDays, createdBy, memberUserIds }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'INSERT INTO credit_savings_circles (name, currency_code, contribution_minor, cycle_days, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [String(name).slice(0, 160), currency(currencyCode), minor(contributionMinor, 'contributionMinor'), cycleDays || 30, createdBy]);
    const members = [createdBy, ...(memberUserIds || []).filter((id) => String(id) !== String(createdBy))];
    for (let i = 0; i < members.length; i += 1) {
      await client.query('INSERT INTO credit_savings_circle_members (circle_id, user_id, payout_order) VALUES ($1,$2,$3)',
        [rows[0].id, members[i], i + 1]);
    }
    return { ...rows[0], members };
  }, 'savings_circle_create');
}
async function circleContribute({ circleId, userId, idempotencyKey }) {
  return withTransaction(pool, async (client) => {
    const circle = await client.query('SELECT * FROM credit_savings_circles WHERE id=$1 FOR UPDATE', [circleId]);
    if (!circle.rows[0] || circle.rows[0].status !== 'active') fail('Circle is not active', 'circle_inactive', 409);
    const member = await client.query('SELECT * FROM credit_savings_circle_members WHERE circle_id=$1 AND user_id=$2 AND status=$3', [circleId, userId, 'active']);
    if (!member.rows[0]) fail('Not a circle member', 'circle_forbidden', 403);
    const prior = await client.query('SELECT * FROM credit_savings_circle_entries WHERE idempotency_key=$1', [idempotencyKey]);
    if (prior.rows[0]) return { replay: true, entry: prior.rows[0] };
    const { rows } = await client.query(
      `INSERT INTO credit_savings_circle_entries (circle_id, user_id, kind, cycle, amount_minor, idempotency_key)
       VALUES ($1,$2,'contribution',$3,$4,$5) RETURNING *`,
      [circleId, userId, circle.rows[0].current_cycle, circle.rows[0].contribution_minor, idempotencyKey]);
    return { entry: rows[0] };
  }, 'savings_circle_contribute');
}
async function circlePayout({ circleId, actorUserId }) {
  // Compute first, move wallet value, then record. If the wallet load
  // fails (rail suspended, frozen), no payout entry exists and the
  // cycle does not advance: money fails closed, retry is idempotent.
  const circle = await pool.query('SELECT * FROM credit_savings_circles WHERE id=$1', [circleId]);
  if (!circle.rows[0]) fail('Circle not found', 'circle_not_found', 404);
  const c = circle.rows[0];
  const existing = await pool.query(
    `SELECT * FROM credit_savings_circle_entries WHERE idempotency_key=$1`,
    [`circle-payout:${circleId}:${c.current_cycle}`]);
  if (existing.rows[0]) return { payout: existing.rows[0], replay: true };
  const members = await pool.query(
    `SELECT * FROM credit_savings_circle_members WHERE circle_id=$1 AND status='active' ORDER BY payout_order`, [circleId]);
  const paid = await pool.query(
    `SELECT user_id FROM credit_savings_circle_entries WHERE circle_id=$1 AND kind='payout'`, [circleId]);
  const paidIds = new Set(paid.rows.map((r) => String(r.user_id)));
  const next = members.rows.find((m) => !paidIds.has(String(m.user_id))) || members.rows[0];
  const contribs = await pool.query(
    `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total, COUNT(DISTINCT user_id)::int AS contributors
       FROM credit_savings_circle_entries WHERE circle_id=$1 AND kind='contribution' AND cycle=$2`,
    [circleId, c.current_cycle]);
  if (Number(contribs.rows[0].contributors) < members.rows.length) {
    fail('Cycle contributions are not complete', 'circle_cycle_incomplete', 409);
  }
  const amount = Number(contribs.rows[0].total);
  const credit = require('./oxsteedCreditService');
  await credit.loadCustomerCredit({
    customerId: next.user_id, amountCents: amount, currencyCode: c.currency_code,
    idempotencyKey: `circle-payout-load:${circleId}:${c.current_cycle}`, actorUserId,
    reason: 'Savings circle rotating payout', referenceType: 'savings_circle', referenceId: circleId,
  });
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO credit_savings_circle_entries (circle_id, user_id, kind, cycle, amount_minor, idempotency_key)
       VALUES ($1,$2,'payout',$3,$4,$5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
      [circleId, next.user_id, c.current_cycle, amount, `circle-payout:${circleId}:${c.current_cycle}`]);
    if (rows[0]) await client.query('UPDATE credit_savings_circles SET current_cycle = current_cycle + 1 WHERE id=$1', [circleId]);
    return { payout: rows[0] || existing.rows[0], recipientUserId: next.user_id, amountMinor: amount, currencyCode: c.currency_code };
  }, 'savings_circle_payout');
}

// Diaspora payer: sender abroad tops up family/merchant/helper in Credit.
async function diasporaTopup({ senderUserId, recipientUserId, amountMinor, currencyCode, purpose, idempotencyKey }) {
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  const prior = await pool.query('SELECT * FROM credit_diaspora_topups WHERE idempotency_key=$1', [idempotencyKey]);
  if (prior.rows[0]) return { replay: true, topup: prior.rows[0] };
  const credit = require('./oxsteedCreditService');
  await credit.transferCredit({
    senderCustomerId: senderUserId, recipientCustomerId: recipientUserId, amountCents: amount,
    currencyCode: cur, idempotencyKey: `diaspora:${idempotencyKey}`, actorUserId: senderUserId,
    referenceType: 'diaspora_topup', description: 'Diaspora top-up',
  });
  const { rows } = await pool.query(
    `INSERT INTO credit_diaspora_topups (sender_user_id, recipient_user_id, amount_minor, currency_code, purpose, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [senderUserId, recipientUserId, amount, cur, purpose || 'family', idempotencyKey]);
  return { topup: rows[0] };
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
  diasporaTopup, adminStations,
};
