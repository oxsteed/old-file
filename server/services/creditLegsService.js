'use strict';
// Credit legs checkpoint (D-2373..D-2379, 2026-12-19): the parked
// follow-ups from the cashback handoffs, smallest safe slice each.
// Quality and long-term stability over speed. Money fails closed:
// claim codes escrow prepaid station inventory and redeem once into
// a wallet; liquidity, mystery, and retail payable are read models
// or registries that never move money or promise a rail that does
// not exist.
const crypto = require('crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const cashback = require('./creditCashbackService');
const stations = require('./creditStationsService');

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

// --- Claim codes (D-2373) -------------------------------------------
// Printed code for a customer with no phone: 16 Crockford base32
// characters (80 bits), grouped for reading aloud and typing later.
// Only the hash is stored; the code itself is returned once at issue
// and never again, including on an idempotent replay.
const CLAIM_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CLAIM_TTL_DAYS = 90;
function generateClaimCode() {
  const bytes = crypto.randomBytes(10); // 80 bits -> 16 base32 chars
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let raw = '';
  for (let i = 0; i < 16; i += 1) {
    raw = CLAIM_ALPHABET[Number(bits & 31n)] + raw;
    bits >>= 5n;
  }
  return raw.replace(/(.{4})(?=.)/g, '$1-');
}
function normalizeClaimCode(code) {
  const raw = String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(raw) ? raw : null;
}
function claimCodeHash(code) {
  const raw = normalizeClaimCode(code);
  return raw ? sha256(`station-claim:${raw}`) : null;
}
function publicClaim(row) {
  if (!row) return null;
  return {
    id: row.id, stationId: row.station_id,
    amountMinor: Number(row.amount_minor), currencyCode: row.currency_code,
    status: row.status, expiresAt: row.expires_at, createdAt: row.created_at,
    redeemedAt: row.redeemed_at || null,
  };
}
async function getStationForUpdate(client, stationId) {
  const { rows } = await client.query('SELECT * FROM credit_stations WHERE id=$1 FOR UPDATE', [stationId]);
  if (!rows[0]) fail('Station not found', 'station_not_found', 404);
  return rows[0];
}
async function inventoryForUpdate(client, stationId, cur) {
  await client.query(
    'INSERT INTO credit_station_inventory (station_id, currency_code) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [stationId, cur]);
  const { rows } = await client.query(
    'SELECT * FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2 FOR UPDATE',
    [stationId, cur]);
  return rows[0];
}
async function stationTx(client, { stationId, customerUserId = null, kind, amountMinor, currencyCode, idempotencyKey, metadata = {} }) {
  const { rows } = await client.query(
    `INSERT INTO credit_station_transactions
       (station_id, customer_user_id, kind, amount_minor, fee_minor, currency_code, idempotency_key, metadata)
     VALUES ($1,$2,$3,$4,0,$5,$6,$7::jsonb) RETURNING *`,
    [stationId, customerUserId, kind, amountMinor, currencyCode, idempotencyKey, JSON.stringify(metadata)]);
  return rows[0];
}
// Daily caps: claim issue counts against the station cap (cash was
// collected at the counter), claim redeem counts against the
// customer cap (value lands in a wallet). Same currency-aware caps
// as live station transactions; reversed/returned flow never counts.
async function assertStationClaimCap(client, { station, amountMinor, currencyCode, cfg }) {
  const { stationCap } = stations.amlCapsMinor(cfg, { tier: station.tier, currencyCode });
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
      WHERE station_id=$1 AND currency_code=$2
        AND kind IN ('cash_in','cash_out','claim_issue')
        AND status IN ('completed','reversed')
        AND created_at >= date_trunc('day', NOW())`,
    [station.id, currencyCode]);
  if (Number(rows[0].total) + amountMinor > stationCap) {
    fail('Station daily limit reached', 'station_daily_limit', 409);
  }
}
async function assertCustomerClaimCap(client, { station, customerUserId, amountMinor, currencyCode, cfg }) {
  const { customerCap } = stations.amlCapsMinor(cfg, { tier: station.tier, currencyCode });
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
      WHERE customer_user_id=$1 AND currency_code=$2
        AND kind IN ('cash_in','cash_out','claim_redeem')
        AND status IN ('completed','reversed')
        AND created_at >= date_trunc('day', NOW())`,
    [customerUserId, currencyCode]);
  if (Number(rows[0].total) + amountMinor > customerCap) {
    fail('Customer daily station limit reached', 'station_customer_daily_limit', 409);
  }
}

async function issueClaimCode({ stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey }) {
  const cfg = await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  if (!idempotencyKey || String(idempotencyKey).trim().length > 200) {
    fail('idempotencyKey is required', 'station_idempotency_required');
  }
  const storedKey = `station-claim-issue:${String(stationId).toLowerCase()}:`
    + sha256(`claim_issue|${String(stationId).toLowerCase()}|${String(idempotencyKey).trim()}`);
  return withTransaction(pool, async (client) => {
    const station = await getStationForUpdate(client, stationId);
    if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [storedKey]);
    const prior = await client.query(
      'SELECT * FROM credit_station_claim_codes WHERE idempotency_key=$1', [storedKey]);
    if (prior.rows[0]) {
      const row = prior.rows[0];
      if (Number(row.amount_minor) !== amount || row.currency_code !== cur) {
        fail('Idempotency key already used for another claim code', 'station_idempotency_conflict', 409);
      }
      // The printed code is shown once; a replay can cancel and
      // reissue, it can never recover the code from the hash.
      return { replay: true, claim: publicClaim(row), code: null };
    }
    if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    await assertStationClaimCap(client, { station, amountMinor: amount, currencyCode: cur, cfg });
    const inv = await inventoryForUpdate(client, stationId, cur);
    if (Number(inv.balance_minor - inv.reserved_minor) < amount) {
      fail('Station inventory is insufficient', 'station_inventory_insufficient', 409);
    }
    await client.query(
      'UPDATE credit_station_inventory SET balance_minor = balance_minor - $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur, amount]);
    const code = generateClaimCode();
    const tx = await stationTx(client, {
      stationId, kind: 'claim_issue', amountMinor: amount, currencyCode: cur,
      idempotencyKey: `station-internal:claim-issue:${sha256(storedKey)}`,
      metadata: { claimEscrow: true },
    });
    const { rows } = await client.query(
      `INSERT INTO credit_station_claim_codes
         (station_id, issued_by_user_id, amount_minor, currency_code, code_hash,
          idempotency_key, issue_transaction_id, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() + make_interval(days => $8)) RETURNING *`,
      [stationId, ownerUserId, amount, cur, claimCodeHash(code), storedKey, tx.id, CLAIM_TTL_DAYS]);
    return { replay: false, claim: publicClaim(rows[0]), code };
  }, 'station_claim_issue');
}

// Return an issued claim's escrow to station inventory exactly once.
// The status transition is the guard; callers hold the claim row lock.
async function returnClaimEscrow(client, claim, status) {
  const { rows } = await client.query(
    `UPDATE credit_station_claim_codes
        SET status=$2::text, cancelled_at = CASE WHEN $2::text='cancelled' THEN NOW() ELSE cancelled_at END,
            updated_at=NOW()
      WHERE id=$1 AND status='issued' RETURNING *`,
    [claim.id, status]);
  if (!rows[0]) return null;
  await inventoryForUpdate(client, claim.station_id, claim.currency_code);
  await client.query(
    'UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
    [claim.station_id, claim.currency_code, Number(claim.amount_minor)]);
  await stationTx(client, {
    stationId: claim.station_id, kind: 'claim_return',
    amountMinor: Number(claim.amount_minor), currencyCode: claim.currency_code,
    idempotencyKey: `station-internal:claim-return:${claim.id}`,
    metadata: { claimId: claim.id, reason: status },
  });
  return rows[0];
}

async function cancelClaimCode({ claimId, ownerUserId }) {
  await cashback.assertEnabled();
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM credit_station_claim_codes WHERE id=$1 FOR UPDATE', [claimId]);
    const claim = rows[0];
    if (!claim) fail('Claim code not found', 'station_claim_not_found', 404);
    const station = await getStationForUpdate(client, claim.station_id);
    if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    if (claim.status !== 'issued') fail('Claim code is no longer open', 'station_claim_closed', 409);
    const returned = await returnClaimEscrow(client, claim, 'cancelled');
    return { claim: publicClaim(returned) };
  }, 'station_claim_cancel');
}

async function listMyClaimCodes({ stationId, ownerUserId }) {
  const { rows: stationRows } = await pool.query(
    'SELECT id, owner_user_id FROM credit_stations WHERE id=$1', [stationId]);
  if (!stationRows[0]) fail('Station not found', 'station_not_found', 404);
  if (String(stationRows[0].owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
  const { rows } = await pool.query(
    `SELECT * FROM credit_station_claim_codes WHERE station_id=$1
      ORDER BY created_at DESC LIMIT 100`, [stationId]);
  return rows.map(publicClaim);
}

async function redeemClaimCode({ code, customerUserId, pin }) {
  const cfg = await cashback.assertEnabled();
  const hash = claimCodeHash(code);
  if (!hash) fail('Claim code is not valid', 'station_claim_invalid', 400);
  if (!customerUserId) fail('Sign in to redeem a claim code', 'station_claim_signin_required', 401);
  // PIN binds the bearer code to the account holder and burns the
  // same atomic attempt budget as station confirm. No PIN set means
  // no redemption until one is set; never a PIN-less wallet credit.
  await stations.verifyPin(customerUserId, pin);
  // Cash-in restriction gate, same as station cash-in.
  const { rows: restr } = await pool.query(
    `SELECT 1 FROM user_restrictions WHERE user_id=$1 AND restriction_type IN ('checkout','all')
       AND is_active = TRUE AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`, [customerUserId]);
  const { rows: susp } = await pool.query(
    'SELECT is_suspended, suspended_until FROM users WHERE id=$1', [customerUserId]);
  const suspended = susp[0]?.is_suspended && (!susp[0].suspended_until || new Date(susp[0].suspended_until) > new Date());
  if (restr[0] || suspended) fail('Your account is restricted from cashing in', 'station_cash_in_restricted', 403);
  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM credit_station_claim_codes WHERE code_hash=$1 FOR UPDATE', [hash]);
    const claim = rows[0];
    if (!claim) fail('Claim code is not valid', 'station_claim_invalid', 404);
    if (claim.status !== 'issued') fail('Claim code is no longer open', 'station_claim_closed', 409);
    if (new Date(claim.expires_at) <= new Date()) {
      await returnClaimEscrow(client, claim, 'expired');
      return { expired: true };
    }
    const station = await getStationForUpdate(client, claim.station_id);
    if (String(station.owner_user_id) === String(customerUserId)) {
      fail('You cannot redeem a claim code from your own station', 'station_self_transaction', 403);
    }
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`station-customer:${customerUserId}`]);
    await assertCustomerClaimCap(client, {
      station, customerUserId,
      amountMinor: Number(claim.amount_minor), currencyCode: claim.currency_code, cfg,
    });
    // Provisional ceiling (D-2220) applies to claim redemption the
    // same as station cash-in: an unverified provisional account
    // cannot use a printed code to bypass simplified-due-diligence
    // limits. Unknown conversion fails closed.
    const { rows: provRows } = await client.query(
      'SELECT verified_at FROM credit_provisional_accounts WHERE user_id=$1', [customerUserId]);
    if (provRows[0] && !provRows[0].verified_at) {
      const caps = cfg.station_provisional_caps_minor || {};
      const capHtg = caps.HTG ?? cfg.station_provisional_monthly_cap_htg_minor ?? 1500000;
      const usedHtg = await stations.provisionalMonthlyUsedHtg(client, customerUserId);
      const amountHtg = await stations.toHtgMinor(client, Number(claim.amount_minor), claim.currency_code);
      if (usedHtg === null || amountHtg === null || usedHtg + amountHtg > capHtg) {
        fail('Provisional account monthly limit reached. Full identification is required above this limit.', 'station_provisional_limit', 409);
      }
    }
    const tx = await stationTx(client, {
      stationId: claim.station_id, customerUserId, kind: 'claim_redeem',
      amountMinor: Number(claim.amount_minor), currencyCode: claim.currency_code,
      idempotencyKey: `station-internal:claim-redeem:${claim.id}`,
      metadata: { claimId: claim.id },
    });
    const moved = await cashback.walletMove(client, {
      toUserId: customerUserId, amountMinor: Number(claim.amount_minor),
      currencyCode: claim.currency_code,
      idempotencyKey: `station-claim-redeem:${claim.id}`,
      referenceType: 'station_transaction', referenceId: tx.id,
      reason: 'Station claim code redemption at par',
    });
    if (moved && (moved.replayed || (moved.transaction && moved.transaction.replayed))) {
      fail('Claim redemption already posted', 'station_claim_closed', 409);
    }
    const { rows: updated } = await client.query(
      `UPDATE credit_station_claim_codes
          SET status='redeemed', redeemed_by_user_id=$2, redeemed_at=NOW(),
              redeem_transaction_id=$3, updated_at=NOW()
        WHERE id=$1 AND status='issued' RETURNING *`,
      [claim.id, customerUserId, tx.id]);
    if (!updated[0]) fail('Claim code is no longer open', 'station_claim_closed', 409);
    return { claim: publicClaim(updated[0]) };
  }, 'station_claim_redeem');
  if (result.expired) fail('Claim code has expired. Return to the station for a refund or a new code.', 'station_claim_expired', 410);
  return result;
}

async function expireClaimCodes({ limit = 200 } = {}) {
  const { rows } = await pool.query(
    `SELECT id FROM credit_station_claim_codes
      WHERE status='issued' AND expires_at <= NOW() ORDER BY expires_at LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 200, 1), 1000)]);
  let expired = 0;
  for (const { id } of rows) {
    // One transaction per claim so a single bad row never strands
    // the rest of the sweep.
    const done = await withTransaction(pool, async (client) => {
      const { rows: locked } = await client.query(
        'SELECT * FROM credit_station_claim_codes WHERE id=$1 FOR UPDATE', [id]);
      const claim = locked[0];
      if (!claim || claim.status !== 'issued' || new Date(claim.expires_at) > new Date()) return false;
      return Boolean(await returnClaimEscrow(client, claim, 'expired'));
    }, 'station_claim_expire').catch(() => false);
    if (done) expired += 1;
  }
  return { scanned: rows.length, expired };
}

// --- Liquidity forecast (D-2375) ------------------------------------
// Pure forecast math: net daily outflow over the window drives days
// of cover. No outflow history is `unknown`, never zero-risk; a
// station taking in more than it pays out is `surplus`, not a
// negative cover number.
function liquidityForecast({ inventoryMinor, reservedMinor = 0, cashInMinor = 0, cashOutMinor = 0, claimIssueMinor = 0, claimReturnMinor = 0, windowDays = 28 }) {
  const availableMinor = Math.max(0, Number(inventoryMinor || 0) - Number(reservedMinor || 0));
  const outflowMinor = Number(cashInMinor || 0) + Number(claimIssueMinor || 0);
    const inflowMinor = Number(cashOutMinor || 0) + Number(claimReturnMinor || 0);
  const netOutflowMinor = outflowMinor - inflowMinor;
  if (outflowMinor <= 0 && inflowMinor <= 0) {
    return { availableMinor, netDailyOutflowMinor: null, daysOfCover: null, risk: 'unknown' };
  }
  if (netOutflowMinor <= 0) {
    return { availableMinor, netDailyOutflowMinor: 0, daysOfCover: null, risk: 'surplus' };
  }
  const netDailyOutflowMinor = Math.ceil(netOutflowMinor / Math.max(1, windowDays));
  const daysOfCover = Math.floor(availableMinor / netDailyOutflowMinor);
  const risk = daysOfCover < 3 ? 'critical' : daysOfCover < 7 ? 'low' : 'ok';
  return { availableMinor, netDailyOutflowMinor, daysOfCover, risk };
}

async function adminLiquidityForecast({ windowDays = 28 } = {}) {
  const days = Math.min(Math.max(Number(windowDays) || 28, 1), 90);
  const { rows } = await pool.query(
    `SELECT s.id AS station_id, s.name, s.country_code, s.status,
            i.currency_code, i.balance_minor, i.reserved_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.kind='cash_in'),0)::bigint AS cash_in_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.kind='cash_out'),0)::bigint AS cash_out_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.kind='claim_issue'),0)::bigint AS claim_issue_minor,
            COALESCE(SUM(t.amount_minor) FILTER (WHERE t.kind='claim_return'),0)::bigint AS claim_return_minor
       FROM credit_stations s
       JOIN credit_station_inventory i ON i.station_id = s.id
       LEFT JOIN credit_station_transactions t
         ON t.station_id = s.id AND t.currency_code = i.currency_code
        AND t.status IN ('completed','reversed')
        AND t.created_at >= NOW() - make_interval(days => $1)
      WHERE s.status = 'active'
      GROUP BY s.id, s.name, s.country_code, s.status,
               i.currency_code, i.balance_minor, i.reserved_minor
      ORDER BY s.country_code, s.name, i.currency_code
      LIMIT 500`, [days]);
  return {
    windowDays: days,
    stations: rows.map((r) => ({
      stationId: r.station_id, name: r.name, countryCode: r.country_code,
      currencyCode: r.currency_code,
      inventoryMinor: Number(r.balance_minor), reservedMinor: Number(r.reserved_minor),
      ...liquidityForecast({
        inventoryMinor: Number(r.balance_minor), reservedMinor: Number(r.reserved_minor),
        cashInMinor: Number(r.cash_in_minor), cashOutMinor: Number(r.cash_out_minor),
        claimIssueMinor: Number(r.claim_issue_minor), claimReturnMinor: Number(r.claim_return_minor),
        windowDays: days,
      }),
    })),
  };
}

// --- Mystery checks (D-2376) ----------------------------------------
const MYSTERY_FIELDS = ['parPricingHonored', 'receiptGiven', 'pinNotRequested', 'availabilityHonest'];
function mysteryOutcome(input = {}) {
  const values = {};
  for (const field of MYSTERY_FIELDS) {
    if (typeof input[field] !== 'boolean') {
      fail(`Mystery check outcome requires ${field}`, 'station_mystery_outcome_invalid');
    }
    values[field] = input[field];
  }
  return { ...values, status: MYSTERY_FIELDS.every((f) => values[f]) ? 'passed' : 'failed' };
}
async function scheduleMysteryCheck({ stationId, adminUserId, kind = 'cash_in' }) {
  if (!['cash_in', 'cash_out'].includes(kind)) fail('kind must be cash_in or cash_out', 'station_kind_invalid');
  const { rows: stationRows } = await pool.query('SELECT id FROM credit_stations WHERE id=$1', [stationId]);
  if (!stationRows[0]) fail('Station not found', 'station_not_found', 404);
  const { rows } = await pool.query(
    `INSERT INTO credit_station_mystery_checks (station_id, scheduled_by_user_id, kind)
     VALUES ($1,$2,$3) RETURNING *`, [stationId, adminUserId, kind]);
  return { check: rows[0] };
}
async function recordMysteryCheck({ checkId, adminUserId, outcome = {}, note = null }) {
  const resolved = mysteryOutcome(outcome);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE credit_station_mystery_checks
          SET status=$2, par_pricing_honored=$3, receipt_given=$4,
              pin_not_requested=$5, availability_honest=$6,
              note=$7, recorded_by_user_id=$8, recorded_at=NOW(), updated_at=NOW()
        WHERE id=$1 AND status='scheduled' RETURNING *`,
      [checkId, resolved.status, resolved.parPricingHonored, resolved.receiptGiven,
        resolved.pinNotRequested, resolved.availabilityHonest,
        note ? String(note).slice(0, 1000) : null, adminUserId]);
    if (!rows[0]) fail('Mystery check is not open', 'station_mystery_closed', 409);
    if (resolved.status === 'failed') {
      // Flag for human review through the existing queue. A mystery
      // failure never auto-suspends and never touches inventory.
      await client.query(
        'INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
        [rows[0].station_id, 'mystery_check_failed', JSON.stringify({
          checkId: rows[0].id, kind: rows[0].kind, adminUserId, outcome: resolved,
        })]);
    }
    return { check: rows[0] };
  }, 'station_mystery_record');
}
async function listMysteryChecks({ limit = 100 } = {}) {
  const { rows } = await pool.query(
    `SELECT c.*, s.name AS station_name, s.country_code
       FROM credit_station_mystery_checks c
       JOIN credit_stations s ON s.id = c.station_id
      ORDER BY c.created_at DESC LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 100, 1), 500)]);
  return { checks: rows };
}

// --- Retail seller payable read model (D-2377) ----------------------
// Pure payable math for one seller line set on one order: the
// seller share of the refunded fraction comes off the line total;
// an unknown platform fee stays unknown, never zero-filled into a
// payout promise.
function retailSellerPayable({ lineTotalMinor, orderTotalMinor, refundedMinor = 0, platformFeeMinor = null }) {
  const line = Math.max(0, Number(lineTotalMinor) || 0);
  const total = Math.max(0, Number(orderTotalMinor) || 0);
  const refunded = Math.min(total, Math.max(0, Number(refundedMinor) || 0));
  const refundShareMinor = total > 0 ? Math.floor((line * refunded) / total) : 0;
  return {
    grossMinor: line,
    refundShareMinor,
    payableMinor: Math.max(0, line - refundShareMinor),
    platformFeeKnown: platformFeeMinor != null,
    payoutState: 'rail_not_available',
  };
}
async function adminRetailSellerPayables({ limit = 100 } = {}) {
  const { rows } = await pool.query(
    `SELECT mp.source_business_id AS business_id, b.business_name AS business_name,
            o.currency_code,
            COALESCE(SUM(oi.total_price_cents),0)::bigint AS line_total_minor,
            COALESCE(SUM(CASE WHEN COALESCE(o.total_cents,0) > 0
              THEN FLOOR(oi.total_price_cents::numeric
                         * LEAST(COALESCE(mt.refunded_amount_cents,0), o.total_cents)
                         / o.total_cents)
              ELSE 0 END),0)::bigint AS refund_share_minor,
            COUNT(DISTINCT o.id)::int AS orders,
            BOOL_AND(o.platform_fee_cents IS NOT NULL) AS platform_fee_known
       FROM marketplace_orders o
       JOIN marketplace_order_items oi ON oi.order_id = o.id
       JOIN marketplace_products mp ON mp.id = oi.product_id
       LEFT JOIN businesses b ON b.id = mp.source_business_id
       LEFT JOIN LATERAL (
         SELECT refunded_amount_cents FROM marketplace_transactions
          WHERE order_id = o.id AND status IN ('succeeded','refunded')
          ORDER BY created_at DESC, id DESC LIMIT 1
       ) mt ON TRUE
      WHERE mp.source_business_id IS NOT NULL
        AND o.status IN ('paid','processing','completed','refunded')
      GROUP BY mp.source_business_id, b.business_name, o.currency_code
      ORDER BY line_total_minor DESC
      LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 100, 1), 500)]).catch((err) => {
    // A schema without the retail columns yet must fail closed with
    // an empty read model, never a guessed payable.
    if (err && (err.code === '42P01' || err.code === '42703')) return { rows: [] };
    throw err;
  });
  return {
    sellers: rows.map((r) => ({
      businessId: r.business_id, businessName: r.business_name || null,
      currencyCode: r.currency_code, orders: r.orders,
      grossMinor: Number(r.line_total_minor),
      refundShareMinor: Number(r.refund_share_minor),
      payableMinor: Math.max(0, Number(r.line_total_minor) - Number(r.refund_share_minor)),
      platformFeeKnown: Boolean(r.platform_fee_known),
      payoutState: 'rail_not_available',
    })),
  };
}

module.exports = {
  CLAIM_TTL_DAYS, generateClaimCode, normalizeClaimCode, claimCodeHash,
  issueClaimCode, cancelClaimCode, listMyClaimCodes, redeemClaimCode,
  expireClaimCodes, liquidityForecast, adminLiquidityForecast,
  mysteryOutcome, scheduleMysteryCheck, recordMysteryCheck, listMysteryChecks,
  retailSellerPayable, adminRetailSellerPayables,
};
