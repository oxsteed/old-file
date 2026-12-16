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
const { minorUnitDecimals } = require('../utils/currencyPrecision');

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
// Station idempotency (HIGH9): the station transaction key column is
// VARCHAR(200) while journal keys cap at 160. Keys are stored in full
// here and hashed in full for the journal (cashback.journalKey), so
// long keys sharing a prefix can never collide into a journal replay
// that still credits inventory or drawn float. Overlong keys fail
// closed instead of dying on the column width mid-transaction.
function assertIdempotencyKey(idempotencyKey) {
  if (!idempotencyKey) fail('idempotencyKey is required', 'station_idempotency_required');
  const key = String(idempotencyKey).trim();
  if (!key) fail('idempotencyKey is required', 'station_idempotency_required');
  if (key.length > 200) fail('idempotencyKey is too long', 'station_idempotency_too_long');
  return key;
}
// Serialize same-key station operations and return the prior station
// transaction, validating it is the same operation. A key reused for
// a different kind, station, amount or currency is a conflict, never
// a silent replay of a different money movement.
async function priorStationTx(client, { idempotencyKey, kind, stationId, amountMinor, currencyCode }) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`station-idem:${idempotencyKey}`]);
  const prior = await client.query(
    'SELECT * FROM credit_station_transactions WHERE idempotency_key=$1', [idempotencyKey]);
  const row = prior.rows[0];
  if (!row) return null;
  if (row.kind !== kind || String(row.station_id) !== String(stationId)
      || Number(row.amount_minor) !== Number(amountMinor) || row.currency_code !== currencyCode) {
    fail('Idempotency key already used for another transaction', 'station_idempotency_conflict', 409);
  }
  return row;
}
// A journal replay with no prior station transaction (checked above,
// under the advisory lock) means the journal leg already posted for
// some other operation: abort rather than credit inventory/float
// against money that did not move in this transaction.
function assertJournalPosted(result) {
  if (result && (result.replayed || (result.transaction && result.transaction.replayed))) {
    fail('Journal leg already posted without a station transaction', 'station_journal_replay_without_transaction', 409);
  }
}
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
// Posted FX: rate_micros means 1 major unit of base = rate_micros/1e6
// major units of quote. Conversion is exponent-correct (JPY 0dp,
// KWD 3dp) and BigInt-exact; quotes floor, cap checks ceil so a
// ceiling is never understated. No rate row means no conversion:
// callers fail closed, no invented rate anywhere.
function convertMinor(amountMinor, fromCurrency, toCurrency, rateMicros, { ceil = false } = {}) {
  const amount = BigInt(amountMinor);
  const rate = BigInt(rateMicros);
  const expDiff = minorUnitDecimals(toCurrency) - minorUnitDecimals(fromCurrency);
  let numerator = amount * rate;
  let denominator = 1000000n;
  if (expDiff >= 0) numerator *= 10n ** BigInt(expDiff);
  else denominator *= 10n ** BigInt(-expDiff);
  const q = numerator / denominator;
  const r = numerator % denominator;
  return Number(ceil && r > 0n ? q + 1n : q);
}
async function fxRateRow(client, baseCurrency, quoteCurrency) {
  if (baseCurrency === quoteCurrency) return { rate_micros: 1000000, spread_bps: 0 };
  const { rows } = await client.query(
    'SELECT * FROM credit_station_fx_rates WHERE base_currency=$1 AND quote_currency=$2',
    [baseCurrency, quoteCurrency]);
  return rows[0] || null;
}
// Convert or fail closed. Spread (posted, bps) is deducted from the
// converted amount on customer quotes; cap/collateral conversions use
// ceil with no spread so obligations are never understated.
async function convertOrFail(client, amountMinor, fromCurrency, toCurrency, { ceil = false, applySpread = false } = {}) {
  if (fromCurrency === toCurrency) return amountMinor;
  const row = await fxRateRow(client, fromCurrency, toCurrency);
  if (!row) {
    fail(`No posted FX rate for ${fromCurrency}/${toCurrency}. An admin must post a rate before this can proceed.`,
      'station_fx_rate_missing', 409);
  }
  let converted = convertMinor(amountMinor, fromCurrency, toCurrency, row.rate_micros, { ceil });
  if (applySpread && row.spread_bps > 0) {
    converted -= Math.floor((converted * row.spread_bps) / 10000);
  }
  return converted;
}
async function listFxRates() {
  const { rows } = await pool.query(
    'SELECT base_currency, quote_currency, rate_micros, spread_bps, updated_at FROM credit_station_fx_rates ORDER BY base_currency, quote_currency');
  return rows.map((r) => ({
    baseCurrency: r.base_currency, quoteCurrency: r.quote_currency,
    rateMicros: Number(r.rate_micros), spreadBps: r.spread_bps, updatedAt: r.updated_at,
  }));
}
async function setFxRate({ baseCurrency, quoteCurrency, rateMicros, spreadBps = 0, adminUserId }) {
  const base = currency(baseCurrency); const quote = currency(quoteCurrency);
  if (base === quote) fail('FX base and quote must differ', 'station_fx_invalid');
  const rate = Number(rateMicros);
  if (!Number.isSafeInteger(rate) || rate <= 0 || rate > 1000000000000) {
    fail('rateMicros must be a positive integer (rate x 1,000,000)', 'station_fx_invalid');
  }
  const spread = Number(spreadBps);
  if (!Number.isSafeInteger(spread) || spread < 0 || spread > 1000) {
    fail('spreadBps must be between 0 and 1000', 'station_fx_invalid');
  }
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO credit_station_fx_rates (base_currency, quote_currency, rate_micros, spread_bps, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (base_currency, quote_currency) DO UPDATE
         SET rate_micros=EXCLUDED.rate_micros, spread_bps=EXCLUDED.spread_bps,
             updated_by=EXCLUDED.updated_by, updated_at=NOW()
       RETURNING *`, [base, quote, rate, spread, adminUserId || null]);
    // Cross-currency float margin: an FX move can leave float limits
    // worth more than the collected bond. Recheck every station whose
    // float converts at this rate into its bond currency, in the same
    // transaction, and freeze + flag any breach (fail closed: draws
    // stop, repays stay open) instead of discovering it at draw time.
    const affected = await client.query(
      `SELECT DISTINCT s.id FROM credit_stations s
         JOIN credit_station_float_lines f ON f.station_id = s.id
        WHERE f.status IN ('active','frozen') AND f.currency_code = $1
          AND s.bond_currency = $2 AND s.bond_state = 'collected'
        ORDER BY s.id`, [base, quote]);
    const floatMarginBreaches = [];
    const floatMarginUnfrozen = [];
    for (const row of affected.rows) {
      const station = await getStation(client, row.id, true);
      const check = await checkFloatMargin(client, station, 'fx_rate_change');
      if (check.breach) floatMarginBreaches.push(station.id);
      if (check.unfroze > 0) floatMarginUnfrozen.push(station.id);
    }
    const r = rows[0];
    return { baseCurrency: r.base_currency, quoteCurrency: r.quote_currency,
      rateMicros: Number(r.rate_micros), spreadBps: r.spread_bps, updatedAt: r.updated_at,
      floatMarginBreaches, floatMarginUnfrozen };
  }, 'station_fx_rate_set');
}
async function fxQuote({ amountMinor, fromCurrency, toCurrency }) {
  const from = currency(fromCurrency); const to = currency(toCurrency);
  const amount = minor(amountMinor, 'amountMinor');
  const row = await fxRateRow(pool, from, to);
  if (!row) {
    fail(`No posted FX rate for ${from}/${to}. An admin must post a rate before conversion.`,
      'station_fx_rate_missing', 409);
  }
  const convertedMinor = await convertOrFail(pool, amount, from, to, { applySpread: true });
  return {
    amountMinor: amount, fromCurrency: from, toCurrency: to,
    convertedMinor, rateMicros: Number(row.rate_micros), spreadBps: row.spread_bps || 0,
  };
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
  // Atomic attempt claim BEFORE comparing: parallel guesses each burn
  // one of the five attempts, so concurrency cannot widen the budget.
  const claim = await pool.query(
    `UPDATE credit_user_pins
        SET failed_attempts = CASE WHEN locked_until IS NOT NULL AND locked_until <= NOW()
                                   THEN 1 ELSE failed_attempts + 1 END,
            locked_until = CASE WHEN locked_until IS NOT NULL AND locked_until <= NOW()
                                THEN NULL ELSE locked_until END,
            updated_at=NOW()
      WHERE user_id=$1
        AND (locked_until IS NULL OR locked_until <= NOW())
        AND (failed_attempts < 5 OR (locked_until IS NOT NULL AND locked_until <= NOW()))
      RETURNING pin_hash, failed_attempts`, [userId]);
  if (!claim.rows[0]) {
    const { rows } = await pool.query('SELECT locked_until, failed_attempts FROM credit_user_pins WHERE user_id=$1', [userId]);
    if (!rows[0]) fail('No PIN is set for this account', 'pin_not_set', 409);
    if (rows[0].locked_until && new Date(rows[0].locked_until) > new Date()) {
      fail('PIN is locked. Try again later.', 'pin_locked', 423);
    }
    // Five claims spent but lock not yet stamped (a concurrent wrong
    // attempt is stamping it): refuse as locked, never compare.
    fail('PIN is locked. Try again later.', 'pin_locked', 423);
  }
  if (!verifyPinHash(claim.rows[0].pin_hash, pin)) {
    if (claim.rows[0].failed_attempts >= 5) {
      await pool.query(
        `UPDATE credit_user_pins SET locked_until = NOW() + INTERVAL '1 hour', updated_at=NOW() WHERE user_id=$1`,
        [userId]);
    }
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
  const countryCode = String(input.countryCode).toUpperCase();
  // A named master must be a real, active, master-tier station in the
  // same country, owned by someone else. Consent starts pending: the
  // master owner approves before any wholesale runs (slice E).
  let masterStationId = null;
  if (input.masterStationId) {
    const master = await getStation(pool, input.masterStationId);
    if (master.tier !== 'master' || master.status !== 'active') {
      fail('Master station must be an active master-tier station', 'station_master_invalid', 409);
    }
    if (master.country_code !== countryCode) {
      fail('Master station must be in the same country', 'station_master_country', 409);
    }
    if (String(master.owner_user_id) === String(input.ownerUserId)) {
      fail('A station cannot be its own master', 'station_master_self', 409);
    }
    masterStationId = master.id;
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
       (owner_user_id, master_station_id, master_consent_state, name, country_code, address, latitude, longitude, hours, tier,
        bond_minor, bond_currency, territory, discreet_branding, identity_verified_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'starter',0,$10,$11,$12,$13) RETURNING *`,
    [input.ownerUserId, masterStationId, masterStationId ? 'pending' : 'none',
     String(input.name).slice(0, 160), countryCode, input.address || null,
     input.latitude ?? null, input.longitude ?? null,
     JSON.stringify(input.hours || {}), currency(input.bondCurrency || 'USD'),
     input.territory || null, Boolean(input.discreetBranding), identityVerifiedAt]);
  return rows[0];
}
// Total float exposure converted into the bond currency, ceil, FX
// fail closed. Bond collateral math never guesses a rate and never
// understates the obligation. Fix round 4 (exposure dedup): only one
// line per currency can ever be active, so summing every duplicate
// limit double-counted unreachable headroom and deadlocked margin,
// draw, and unfreeze. Per currency the effective limit is the winner
// line's limit (active line, else the drawn-first eligible frozen
// line reopenFrozenLines would pick) plus the drawn debt of every
// non-winner line: debt is never deduped away, so an undrawn winner
// beside a fully drawn duplicate still counts both. With no eligible
// winner (only forfeit/legacy freezes, unless countAllFrozen on the
// manual unfreeze path) exposure is the drawn debt alone, so margin
// never proves on a line it cannot reopen and an undrawn forfeit
// limit cannot deadlock other currencies (fix round 5).
async function floatExposureInBondCurrency(client, station, { autoOnly = false, countAllFrozen = false } = {}) {
  const { rows } = await client.query(
    `SELECT currency_code, status, frozen_reason, limit_minor, drawn_minor
       FROM credit_station_float_lines
      WHERE station_id=$1 AND status IN ('active','frozen')
      ORDER BY currency_code, drawn_minor DESC, created_at, id`,
    [station.id]);
  const byCurrency = new Map();
  for (const r of rows) {
    if (!byCurrency.has(r.currency_code)) byCurrency.set(r.currency_code, []);
    byCurrency.get(r.currency_code).push(r);
  }
  let limits = 0; let drawn = 0;
  for (const [cur, lines] of byCurrency) {
    const drawnTotal = lines.reduce((sum, l) => sum + Number(l.drawn_minor), 0);
    // Fix round 5 MED: a forfeit/legacy frozen line cannot reopen
    // without explicit admin unfreeze, and that unfreeze re-proves
    // exposure counting its limit then. Counting its undrawn limit
    // in draw / new-line / bond math deadlocked every other
    // currency while margin (autoOnly) proved fine. Only the
    // manual unfreeze path (countAllFrozen) counts it; margin
    // freezes count everywhere because they auto-reopen.
    const winner = lines.find((l) => l.status === 'active')
      || lines.find((l) => countAllFrozen || l.frozen_reason === 'margin')
      || null;
    const effective = winner
      ? Math.max(Number(winner.limit_minor), Number(winner.drawn_minor))
        + (drawnTotal - Number(winner.drawn_minor))
      : drawnTotal;
    // Zero converts to zero in any currency; demanding an FX rate
    // for it froze active lines as unverifiable (fix round 5 MED).
    if (effective > 0) {
      limits += await convertOrFail(client, effective, cur, station.bond_currency, { ceil: true });
    }
    if (drawnTotal > 0) {
      drawn += await convertOrFail(client, drawnTotal, cur, station.bond_currency, { ceil: true });
    }
  }
  return { limits, drawn };
}

// Fix round 3 MED1 (unfreeze deadlock): several frozen lines can
// share one currency (freeze, new line, freeze again), and the
// one-active-line unique index makes a bulk frozen->active UPDATE
// abort the whole transaction (FX set, bond change, repay), while
// superseded undrawn frozen lines counted in exposure forever and
// blocked margin recovery, new lines, and bond release. Rules:
// at most one line per currency reopens (earliest frozen); frozen
// lines that can never reopen beside an active/reopened line and
// carry no drawn debt are closed (a limit is permission, not
// money); drawn frozen lines always stay frozen until repaid.
async function closeSupersededFrozenLines(client, stationId) {
  const { rows } = await client.query(
    `UPDATE credit_station_float_lines f SET status='closed'
      WHERE f.station_id=$1 AND f.status='frozen' AND f.drawn_minor=0
        AND EXISTS (SELECT 1 FROM credit_station_float_lines a
                     WHERE a.station_id=f.station_id
                       AND a.currency_code=f.currency_code
                       AND a.status='active')
      RETURNING f.id`, [stationId]);
  return rows.map((r) => r.id);
}
async function reopenFrozenLines(client, stationId, { autoOnly = false } = {}) {
  const closedIds = await closeSupersededFrozenLines(client, stationId);
  // Fix round 4 (unfreeze drawn duplicate): seed currencies that
  // already have an active line, so a drawn frozen duplicate beside
  // it stays frozen and is reported instead of violating the
  // one-active-line unique index and aborting the transaction.
  // Drawn lines reopen before undrawn duplicates so the debt line
  // is the one that becomes active.
  const { rows: activeRows } = await client.query(
    `SELECT DISTINCT currency_code FROM credit_station_float_lines
      WHERE station_id=$1 AND status='active'`, [stationId]);
  const { rows: frozen } = await client.query(
    `SELECT * FROM credit_station_float_lines
      WHERE station_id=$1 AND status='frozen'
      ORDER BY drawn_minor DESC, created_at, id FOR UPDATE`,
    [stationId]);
  const unfrozen = [];
  const seenCurrency = new Set(activeRows.map((r) => r.currency_code));
  for (const line of frozen) {
    if (autoOnly && line.frozen_reason !== 'margin') {
      // Forfeit/legacy freezes never auto-resurrect on a fresh bond;
      // explicit admin unfreeze only (fix round 3 MED). They neither
      // block a margin duplicate in the same currency nor get closed
      // by the auto pass.
      continue;
    }
    if (!seenCurrency.has(line.currency_code)) {
      seenCurrency.add(line.currency_code);
      const upd = await client.query(
        `UPDATE credit_station_float_lines SET status='active', frozen_reason=NULL
          WHERE id=$1 AND status='frozen' RETURNING *`, [line.id]);
      if (upd.rows[0]) unfrozen.push(upd.rows[0]);
    } else if (Number(line.drawn_minor) === 0 && !autoOnly) {
      await client.query(
        `UPDATE credit_station_float_lines SET status='closed' WHERE id=$1`, [line.id]);
      closedIds.push(line.id);
    }
    // Drawn duplicates stay frozen: debt is never closed away.
  }
  const { rows: stillFrozen } = await client.query(
    `SELECT id, currency_code FROM credit_station_float_lines
      WHERE station_id=$1 AND status='frozen' ORDER BY created_at`, [stationId]);
  return { unfrozen, closedIds, stillFrozen };
}
// Float margin recheck: total float limits converted into the bond
// currency must fit inside the collected bond. On breach (or when a
// needed FX rate is missing and margin cannot be proven) active lines
// freeze and an AML flag records why; drawn float stays owed and
// repayable. Returns { breach, froze }.
async function checkFloatMargin(client, station, source) {
  if (station.bond_state !== 'collected') return { breach: false, froze: 0, unfroze: 0 };
  await closeSupersededFrozenLines(client, station.id);
  let exposure = null;
  try {
    exposure = await floatExposureInBondCurrency(client, station, { autoOnly: true });
  } catch (err) {
    if (!err || err.code !== 'station_fx_rate_missing') throw err;
  }
  const bond = Number(station.bond_collected_minor);
  if (exposure && exposure.limits <= bond) {
    // Margin is proven again (rate moved back inside the band, bond
    // raised, or limits repaid): frozen lines reopen automatically
    // instead of staying frozen forever with no path back. A frozen
    // line whose currency already has an active line stays frozen
    // (one active line per station and currency); the audit flag
    // records what reopened and why.
    const reopened = await reopenFrozenLines(client, station.id, { autoOnly: true });
    const unfrozen = { rows: reopened.unfrozen };
    if (unfrozen.rows.length > 0 || reopened.closedIds.length > 0) {
      await client.query(
        'INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
        [station.id, 'float_margin_restored',
         JSON.stringify({ source, bondMinor: bond, bondCurrency: station.bond_currency,
           limitsInBondMinor: exposure.limits, drawnInBondMinor: exposure.drawn,
           unfrozenLineIds: unfrozen.rows.map((r) => r.id),
           closedSupersededLineIds: reopened.closedIds })]);
    }
    return { breach: false, froze: 0, unfroze: unfrozen.rows.length };
  }
  const frozen = await client.query(
    `UPDATE credit_station_float_lines SET status='frozen', frozen_reason='margin'
      WHERE station_id=$1 AND status='active' RETURNING id`, [station.id]);
  if (frozen.rows.length > 0) {
    await client.query(
      'INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
      [station.id, exposure ? 'float_margin_breach' : 'float_margin_unverifiable',
       JSON.stringify({ source, bondMinor: bond, bondCurrency: station.bond_currency,
         limitsInBondMinor: exposure ? exposure.limits : null,
         drawnInBondMinor: exposure ? exposure.drawn : null })]);
  }
  return { breach: true, froze: frozen.rows.length, unfroze: 0 };
}
// Admin unfreeze for margin-frozen float lines: the manual path
// beside the automatic reopen in checkFloatMargin. Fails closed
// unless the bond is collected and total limits, FX-converted into
// the bond currency, provably fit inside it. Audited with the
// admin id; a line whose currency already has an active line
// stays frozen and is reported, never silently merged.
async function unfreezeFloatLines({ stationId, adminUserId }) {
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    assertBondCollected(station);
    await closeSupersededFrozenLines(client, stationId);
    const exposure = await floatExposureInBondCurrency(client, station, { countAllFrozen: true });
    if (exposure.limits > Number(station.bond_collected_minor)) {
      fail('Float limits still exceed the collected bond', 'station_float_exceeds_bond', 409);
    }
    const reopened = await reopenFrozenLines(client, stationId);
    const unfrozen = { rows: reopened.unfrozen };
    const stillFrozen = { rows: reopened.stillFrozen };
    await client.query(
      'INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
      [stationId, 'float_lines_unfrozen_by_admin',
       JSON.stringify({ adminUserId, bondMinor: Number(station.bond_collected_minor),
         bondCurrency: station.bond_currency, limitsInBondMinor: exposure.limits,
         unfrozenLineIds: unfrozen.rows.map((r) => r.id),
         stillFrozenLineIds: stillFrozen.rows.map((r) => r.id) })]);
    return { unfrozen: unfrozen.rows, stillFrozen: stillFrozen.rows,
             closedSuperseded: reopened.closedIds };
  }, 'station_float_unfreeze');
}
function assertBondCollected(station) {
  if (station.bond_state !== 'collected' || Number(station.bond_collected_minor) <= 0
      || !station.bond_verified_at) {
    fail('A collected bond held in escrow is required', 'station_bond_not_collected', 409);
  }
}

// Admin verification: training completion, bond posting, tier grant and
// identity override are admin acts, recorded with the admin id. Bond
// money actually moves: setting or raising the bond collects the delta
// from the owner wallet into treasury escrow in this transaction;
// lowering refunds the excess; zero refunds everything, clears the
// verified stamp and downgrades tier to starter. A reduction below
// drawn + limits (converted, FX fail closed) is blocked.
async function adminVerifyStation({ stationId, adminUserId, trainingCompleted, bondMinor, bondCurrency, tier, identityVerified }) {
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    let nextTier = tier && ['starter', 'station', 'master'].includes(tier) ? tier : station.tier;
    const bond = bondMinor != null ? Number(bondMinor) : Number(station.bond_minor);
    if (!Number.isSafeInteger(bond) || bond < 0) fail('bondMinor must be a non-negative integer', 'station_bond_invalid');
    const nextBondCurrency = bondCurrency ? currency(bondCurrency) : station.bond_currency;
    if (nextBondCurrency !== station.bond_currency && Number(station.bond_collected_minor) > 0) {
      fail('Release the collected bond before changing its currency', 'station_bond_currency_locked', 409);
    }
    if (nextBondCurrency !== station.bond_currency) {
      const exposure = await floatExposureInBondCurrency(client, { ...station, bond_currency: nextBondCurrency });
      if (exposure.limits > bond) {
        fail('Float limits exceed the bond in the new currency', 'station_float_exceeds_bond', 409);
      }
    }
    const collected = Number(station.bond_collected_minor);
    const seq = Number(station.bond_collection_seq) + 1;
    let nextCollected = collected;
    let nextState = station.bond_state;
    if (bond < Number(station.bond_minor)) {
      const exposure = await floatExposureInBondCurrency(client, { ...station, bond_currency: nextBondCurrency });
      // Effective limits already include non-winner drawn debt
      // (fix round 4 exposure dedup); adding drawn again would
      // double-count it.
      if (bond < exposure.limits) {
        fail('Bond cannot drop below float exposure', 'station_bond_below_float', 409);
      }
    }
    // Bond money moves only when the admin explicitly sets the bond in
    // this call; a training or identity verify never debits the owner
    // for a legacy pending bond.
    if (bondMinor != null && bond > collected) {
      // Collect the delta (full amount for a pending legacy bond).
      assertJournalPosted(await cashback.walletMove(client, { fromUserId: station.owner_user_id,
        amountMinor: bond - collected, currencyCode: nextBondCurrency,
        idempotencyKey: `station-bond-collect:${station.id}:${seq}`,
        referenceType: 'station_bond', referenceId: station.id,
        reason: 'Station bond collected into escrow' }));
      nextCollected = bond; nextState = 'collected';
    } else if (bondMinor != null && bond < collected) {
      assertJournalPosted(await cashback.walletMove(client, { toUserId: station.owner_user_id,
        amountMinor: collected - bond, currencyCode: nextBondCurrency,
        idempotencyKey: `station-bond-refund:${station.id}:${seq}`,
        referenceType: 'station_bond', referenceId: station.id,
        reason: bond === 0 ? 'Station bond released' : 'Station bond excess refunded' }));
      nextCollected = bond;
      nextState = bond === 0 ? 'released' : 'collected';
    } else if (bondMinor != null && bond > 0 && bond === collected && nextState !== 'collected') {
      nextState = 'collected';
    }
    if (bondMinor != null && bond === 0) {
      nextTier = 'starter';
      if (nextState === 'collected') nextState = collected > 0 ? 'released' : 'pending';
    }
    if (nextTier !== 'starter' && !(bond > 0 && nextCollected >= bond && nextState === 'collected')) {
      fail('A collected bond is required to unlock higher station limits', 'station_bond_required', 409);
    }
    const bondChanged = bond !== Number(station.bond_minor) || nextCollected !== collected
      || nextState !== station.bond_state || nextBondCurrency !== station.bond_currency;
    const { rows } = await client.query(
      `UPDATE credit_stations SET
         training_completed_at = CASE WHEN $3::boolean THEN NOW() ELSE training_completed_at END,
         training_verified_by = CASE WHEN $3::boolean THEN $2::uuid ELSE training_verified_by END,
         bond_minor = $4::bigint, bond_currency = $5::char(3),
         bond_collected_minor = $6::bigint, bond_state = $7::varchar,
         bond_collection_seq = CASE WHEN $8::boolean THEN bond_collection_seq + 1 ELSE bond_collection_seq END,
         bond_verified_at = CASE WHEN $6::bigint > 0 AND $7::varchar = 'collected' THEN NOW()
                                 WHEN $4::bigint = 0 AND $6::bigint = 0 THEN NULL ELSE bond_verified_at END,
         bond_verified_by = CASE WHEN $6::bigint > 0 AND $7::varchar = 'collected' THEN $2::uuid
                                 WHEN $4::bigint = 0 AND $6::bigint = 0 THEN NULL ELSE bond_verified_by END,
         tier = $9::varchar, tier_granted_by = CASE WHEN $9::varchar <> tier THEN $2::uuid ELSE tier_granted_by END,
         identity_verified_at = CASE WHEN $10::boolean THEN NOW() ELSE identity_verified_at END,
         identity_verified_by = CASE WHEN $10::boolean THEN $2::uuid ELSE identity_verified_by END,
         status = CASE WHEN status = 'pending_training'
                        AND (training_completed_at IS NOT NULL OR $3::boolean)
                        AND (identity_verified_at IS NOT NULL OR $10::boolean) THEN 'active' ELSE status END,
         updated_at = NOW()
       WHERE id=$1 RETURNING *`,
      [stationId, adminUserId, Boolean(trainingCompleted), bond, nextBondCurrency,
       nextCollected, nextState, bondChanged, nextTier, Boolean(identityVerified)]);
    // A bond raise can restore margin: reopen margin-frozen lines
    // in the same transaction (checkFloatMargin audits the reopen
    // and still freezes on a proven or unverifiable breach).
    if (bondChanged) await checkFloatMargin(client, rows[0], 'bond_change');
    return rows[0];
  }, 'station_admin_verify');
}
// Release: refund the whole escrowed bond, close undrawn float lines,
// clear verified/tier. Drawn float blocks release (money fails closed).
async function releaseBond({ stationId, adminUserId }) {
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    const drawn = await client.query(
      `SELECT COALESCE(SUM(drawn_minor),0)::bigint AS drawn FROM credit_station_float_lines
        WHERE station_id=$1 AND status IN ('active','frozen')`, [stationId]);
    if (Number(drawn.rows[0].drawn) > 0) {
      fail('Float is still drawn against this bond', 'station_bond_float_drawn', 409);
    }
    const collected = Number(station.bond_collected_minor);
    const seq = Number(station.bond_collection_seq) + 1;
    if (collected > 0) {
      assertJournalPosted(await cashback.walletMove(client, { toUserId: station.owner_user_id,
        amountMinor: collected, currencyCode: station.bond_currency,
        idempotencyKey: `station-bond-refund:${station.id}:${seq}`,
        referenceType: 'station_bond', referenceId: station.id,
        reason: 'Station bond released by admin' }));
    }
    await client.query(
      `UPDATE credit_station_float_lines SET status='closed'
        WHERE station_id=$1 AND status IN ('active','frozen') AND drawn_minor=0`, [stationId]);
    const { rows } = await client.query(
      `UPDATE credit_stations SET bond_minor=0, bond_collected_minor=0,
         bond_state='released', bond_verified_at=NULL, bond_verified_by=NULL,
         bond_collection_seq=bond_collection_seq+1, tier='starter', updated_at=NOW()
       WHERE id=$1 RETURNING *`, [stationId]);
    await client.query(
      'INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
      [stationId, 'bond_released', JSON.stringify({ adminUserId, refundedMinor: collected, currency: station.bond_currency })]);
    return rows[0];
  }, 'station_bond_release');
}
// Forfeit: escrowed bond becomes a treasury claim for proven losses.
// The money already sits in treasury; the claim, reason and amount are
// recorded, tier drops, float lines freeze, drawn float stays owed.
async function forfeitBond({ stationId, adminUserId, reason }) {
  if (!reason || !String(reason).trim()) fail('A forfeit reason is required', 'station_bond_forfeit_reason_required');
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    if (station.bond_state !== 'collected' || Number(station.bond_collected_minor) <= 0) {
      fail('No collected bond to forfeit', 'station_bond_not_collected', 409);
    }
    const collected = Number(station.bond_collected_minor);
    await client.query(
      // Fix round 4 (forfeit relabel): already-frozen margin/legacy
      // lines relabel to 'forfeit' too, or a fresh bond would
      // auto-reopen them past the explicit admin unfreeze gate.
      `UPDATE credit_station_float_lines SET status='frozen', frozen_reason='forfeit'
        WHERE station_id=$1 AND status IN ('active','frozen')`, [stationId]);
    const { rows } = await client.query(
      `UPDATE credit_stations SET bond_minor=0, bond_collected_minor=0,
         bond_forfeited_minor=bond_forfeited_minor+$2, bond_state='forfeited',
         bond_forfeit_reason=$3, bond_verified_at=NULL, bond_verified_by=NULL,
         bond_collection_seq=bond_collection_seq+1, tier='starter', updated_at=NOW()
       WHERE id=$1 RETURNING *`, [stationId, collected, String(reason).slice(0, 500)]);
    await client.query(
      'INSERT INTO credit_station_aml_flags (station_id, reason_code, detail) VALUES ($1,$2,$3::jsonb)',
      [stationId, 'bond_forfeited', JSON.stringify({
        adminUserId, forfeitedMinor: collected, currency: station.bond_currency,
        reason: String(reason).slice(0, 500),
      })]);
    return rows[0];
  }, 'station_bond_forfeit');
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
  const idem = assertIdempotencyKey(idempotencyKey);
  return withTransaction(pool, async (client) => {
    const prior = await priorStationTx(client,
      { idempotencyKey: idem, kind: 'wholesale_buy', stationId, amountMinor: amount, currencyCode: cur });
    if (prior) return { replay: true, transaction: prior };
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
    assertJournalPosted(await cashback.walletMove(client, { fromUserId: ownerUserId, amountMinor: price, currencyCode: cur,
      idempotencyKey: `station-wholesale:${idem}`, referenceType: 'station_wholesale', referenceId: stationId,
      reason: 'Station wholesale inventory purchase' }));
    await inventoryRow(client, stationId, cur);
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur, amount]);
    const { rows } = await client.query(
      `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, fee_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,'wholesale_buy',$2,$3,$4,$5,$6::jsonb) RETURNING *`,
      [stationId, amount, amount - price, cur, idem, JSON.stringify({ priceMinor: price, discountBps })]);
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
    // Balance, not balance-minus-reserved: a session fulfilling the
    // customer's own reservation must be creatable while fully
    // reserved. Confirm rechecks availability and fails closed.
    const available = inv.rows[0] ? Number(inv.rows[0].balance_minor) : 0;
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
// Station AML daily caps are currency-aware, per currency: the
// scalar config values and tier defaults are USD-minor denominated
// and exponent-scaled (a 200000 starter cap is 2,000.00 USD,
// 2,000 JPY, 2,000.000 KWD, never a flat minor count), and a
// per-currency map entry in that currency's own minor units wins
// over the scaled scalar. Usage is summed per currency, so a cap
// in one currency never silently authorizes the same minor count
// in a currency where it is worth far more. Cross-currency
// aggregation would need a posted FX rate for every pair and is
// deliberately not invented here.
function amlCapsMinor(cfg, { tier, currencyCode, pinWeb = false }) {
  const tierCaps = cfg.station_tier_daily_caps_minor || TIER_DAILY_CAP;
  const tierCap = cashback.capForCurrency({
    scalarValue: tierCaps[tier] ?? TIER_DAILY_CAP.starter,
    mapValue: (cfg.station_tier_daily_caps_by_currency_minor || {})[tier] || null,
    currencyCode,
  });
  const amlCap = cashback.capForCurrency({
    scalarValue: cfg.station_aml_daily_cap_minor ?? null,
    mapValue: cfg.station_aml_daily_caps_minor || null, currencyCode,
  });
  const stationCap = Math.min(
    tierCap ?? Number.MAX_SAFE_INTEGER, amlCap ?? Number.MAX_SAFE_INTEGER);
  const customerCap = cashback.capForCurrency({
    scalarValue: pinWeb
      ? (cfg.station_pin_web_daily_cap_minor ?? 50000)
      : (cfg.station_customer_daily_cap_minor ?? 200000),
    mapValue: (pinWeb
      ? cfg.station_pin_web_daily_caps_minor
      : cfg.station_customer_daily_caps_minor) || null,
    currencyCode,
  });
  return { stationCap, customerCap };
}
async function amlCheck(client, { station, customerUserId, amountMinor, currencyCode, cfg, pinWeb = false }) {
  const { stationCap: cap, customerCap } = amlCapsMinor(cfg,
    { tier: station.tier, currencyCode, pinWeb });
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
      WHERE station_id=$1 AND currency_code=$2 AND kind IN ('cash_in','cash_out') AND status IN ('completed','reversed') AND created_at >= date_trunc('day', NOW())`,
    [station.id, currencyCode]);
  if (Number(rows[0].total) + amountMinor > cap) {
    const err = new AppError('Station daily limit reached', 409, 'station_daily_limit');
    err.amlFlag = { stationId: station.id, customerUserId, reasonCode: 'station_daily_cap', detail: { cap, amountMinor, currencyCode } };
    throw err;
  }
  if (customerUserId) {
    const cust = await client.query(
      `SELECT COALESCE(SUM(amount_minor),0)::bigint AS total FROM credit_station_transactions
        WHERE customer_user_id=$1 AND currency_code=$2 AND kind IN ('cash_in','cash_out') AND status IN ('completed','reversed') AND created_at >= date_trunc('day', NOW())`,
      [customerUserId, currencyCode]);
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
      WHERE customer_user_id=$1 AND kind IN ('cash_in','cash_out') AND status IN ('completed','reversed')
        AND created_at >= date_trunc('month', NOW()) GROUP BY currency_code`, [userId]);
  let totalHtg = 0;
  for (const r of rows) {
    const converted = await toHtgMinor(client, Number(r.total), r.currency_code);
    if (converted === null) return null; // cannot prove under ceiling: fail closed
    totalHtg += converted;
  }
  return totalHtg;
}
async function toHtgMinor(client, amountMinor, currencyCode) {
  if (currencyCode === 'HTG') return amountMinor;
  const row = await fxRateRow(client, currencyCode, 'HTG');
  if (!row) return null;
  // Exponent-correct and ceiled: JPY (0dp) or KWD (3dp) amounts can
  // never slip under the HTG ceiling through a scale error.
  return convertMinor(amountMinor, currencyCode, 'HTG', row.rate_micros, { ceil: true });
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
  // Atomic attempt claim BEFORE comparing the agent code: parallel
  // guesses each burn one of three attempts, never more.
  const claim = await pool.query(
    `UPDATE credit_station_sessions SET attempts = attempts + 1
      WHERE id=$1 AND status='open' AND attempts < 3
      RETURNING attempts, agent_code_hash`, [session0.id]);
  if (!claim.rows[0]) {
    await pool.query(`UPDATE credit_station_sessions SET status='cancelled' WHERE id=$1 AND status='open'`, [session0.id]);
    fail('Station session is no longer open', 'station_session_closed', 409);
  }
  if (sha256(input.agentCode || '') !== claim.rows[0].agent_code_hash) {
    if (claim.rows[0].attempts >= 3) {
      await pool.query(`UPDATE credit_station_sessions SET status='cancelled' WHERE id=$1 AND status='open'`, [session0.id]);
    }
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
    if (String(station.owner_user_id) === String(customerUserId)) {
      fail('You cannot transact at your own station', 'station_self_transaction', 403);
    }
    // Serialize cap accounting per customer across stations: daily and
    // provisional ceilings read sums that concurrent confirms must not
    // both pass.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`station-customer:${customerUserId}`]);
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
    // Fulfil the customer's own reservation first: its hold is credited
    // back before the inventory check, and kind/amount/currency must
    // match this session exactly or nothing moves.
    if (input.reservationId) {
      await fulfilReservation(client, {
        reservationId: input.reservationId, customerUserId, stationId: session.station_id,
        kind: session.kind, amountMinor: amount, currencyCode: session.currency_code,
      });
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
      assertJournalPosted(await cashback.walletMove(client, { toUserId: customerUserId, amountMinor: amount, currencyCode: session.currency_code,
        idempotencyKey: `station-cash-in:${session.id}`, referenceType: 'station_transaction', referenceId: ins.rows[0].id,
        reason: 'Station cash-in at par' }));
    } else {
      assertJournalPosted(await cashback.walletMove(client, { fromUserId: customerUserId, amountMinor: amount, currencyCode: session.currency_code,
        idempotencyKey: `station-cash-out:${session.id}`, referenceType: 'station_transaction', referenceId: ins.rows[0].id,
        reason: 'Station cash-out' }));
      await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
        [session.station_id, session.currency_code, amount]);
    }
    if (input.reservationId) {
      await client.query(
        'UPDATE credit_station_reservations SET fulfilled_transaction_id=$2 WHERE id=$1',
        [input.reservationId, ins.rows[0].id]);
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
async function fulfilReservation(client, { reservationId, customerUserId, stationId, kind, amountMinor, currencyCode }) {
  const { rows } = await client.query('SELECT * FROM credit_station_reservations WHERE id=$1 FOR UPDATE', [reservationId]);
  const r = rows[0];
  if (!r || r.status !== 'active' || String(r.customer_user_id) !== String(customerUserId) || String(r.station_id) !== String(stationId)) {
    fail('Reservation is not active for this customer and station', 'station_reservation_invalid', 409);
  }
  if (r.kind !== kind || Number(r.amount_minor) !== Number(amountMinor) || r.currency_code !== currencyCode) {
    fail('Reservation does not match this transaction', 'station_reservation_mismatch', 409);
  }
  if (new Date(r.expires_at) <= new Date()) fail('Reservation expired', 'station_reservation_expired', 410);
  if (r.kind === 'cash_in') {
    // Credit the customer's own hold back so the inventory check sees
    // balance minus other customers' reservations only.
    await client.query('UPDATE credit_station_inventory SET reserved_minor = GREATEST(0, reserved_minor - $3) WHERE station_id=$1 AND currency_code=$2',
      [r.station_id, r.currency_code, r.amount_minor]);
  }
  await client.query(`UPDATE credit_station_reservations SET status='fulfilled' WHERE id=$1`, [reservationId]);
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
  if (!['cash_in', 'cash_out'].includes(kind)) fail('kind must be cash_in or cash_out', 'station_kind_invalid');
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    if (String(station.owner_user_id) === String(customerUserId)) {
      fail('You cannot reserve at your own station', 'station_self_transaction', 403);
    }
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
  const isCustomer = String(tx0.customer_user_id) === String(actorUserId);
  const isOwner = String(station0.owner_user_id) === String(actorUserId);
  const role = isCustomer ? 'customer' : isOwner ? 'station_owner' : null;
  if (!role) fail('Reversal needs both parties confirming', 'station_reversal_both_parties', 403);
  // Legacy self-transaction (customer is the station owner, created
  // before self-transactions were blocked): both parties are the same
  // person, so one confirmation executes instead of deadlocking.
  const legacySelf = String(tx0.customer_user_id) === String(station0.owner_user_id);
  const roles = legacySelf ? ['customer', 'station_owner'] : [role];
  for (const r of roles) {
    await pool.query(
      `INSERT INTO credit_station_reversal_confirmations (transaction_id, user_id, party_role)
       VALUES ($1,$2,$3) ON CONFLICT (transaction_id, party_role) DO NOTHING`,
      [transactionId, actorUserId, r]);
  }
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
      assertJournalPosted(await cashback.walletMove(client, { fromUserId: tx.customer_user_id, amountMinor: amount, currencyCode: tx.currency_code,
        idempotencyKey: `station-reversal:${tx.id}`, referenceType: 'station_reversal', referenceId: tx.id, reason: 'Station cash-in reversal' }));
    } else if (tx.kind === 'cash_out') {
      assertJournalPosted(await cashback.walletMove(client, { toUserId: tx.customer_user_id, amountMinor: amount, currencyCode: tx.currency_code,
        idempotencyKey: `station-reversal:${tx.id}`, referenceType: 'station_reversal', referenceId: tx.id, reason: 'Station cash-out reversal' }));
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
    `SELECT s.*, COALESCE(json_agg(DISTINCT jsonb_build_object('currency', i.currency_code, 'balance', i.balance_minor, 'reserved', i.reserved_minor))
       FILTER (WHERE i.station_id IS NOT NULL), '[]') AS inventory
       FROM credit_stations s LEFT JOIN credit_station_inventory i ON i.station_id=s.id
      WHERE s.owner_user_id=$1 GROUP BY s.id ORDER BY s.created_at DESC`, [ownerUserId]);
  for (const station of rows) {
    const lines = await pool.query(
      `SELECT * FROM credit_station_float_lines WHERE station_id=$1 AND status IN ('active','frozen') ORDER BY created_at`,
      [station.id]);
    station.float_lines = lines.rows;
    const subs = await pool.query(
      `SELECT id, name, country_code, tier, status, master_consent_state, created_at
         FROM credit_stations WHERE master_station_id=$1 ORDER BY created_at DESC`, [station.id]);
    station.sub_agents = subs.rows;
  }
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

// Float credit lines for proven agents, collateralized by the
// collected bond: total active limits, FX-converted into the bond
// currency, never exceed the escrowed bond. A line in another
// currency needs a posted FX rate or it fails closed. One active
// line per station and currency (unique partial index backs this).
async function floatLine({ stationId, currencyCode, limitMinor, adminUserId }) {
  const cur = currency(currencyCode); const limit = minor(limitMinor, 'limitMinor');
  return withTransaction(pool, async (client) => {
    const station = await getStation(client, stationId, true);
    assertBondCollected(station);
    const existing = await client.query(
      `SELECT * FROM credit_station_float_lines WHERE station_id=$1 AND currency_code=$2 AND status='active' FOR UPDATE`,
      [stationId, cur]);
    if (existing.rows[0]) {
      fail('An active float line already exists for this currency', 'station_float_line_exists', 409);
    }
    // A frozen line in this currency: undrawn ones are superseded
    // by the new line (closed, else they deadlock unfreeze and
    // exposure); a drawn frozen line is debt and must be repaid
    // or unfrozen first, never bypassed with a second line.
    const frozenSame = await client.query(
      `SELECT * FROM credit_station_float_lines
        WHERE station_id=$1 AND currency_code=$2 AND status='frozen' FOR UPDATE`,
      [stationId, cur]);
    if (frozenSame.rows.some((l) => Number(l.drawn_minor) > 0)) {
      fail('A frozen float line with drawn float exists for this currency; repay or unfreeze it first',
        'station_float_line_frozen_drawn', 409);
    }
    if (frozenSame.rows.length) {
      await client.query(
        `UPDATE credit_station_float_lines SET status='closed'
          WHERE station_id=$1 AND currency_code=$2 AND status='frozen' AND drawn_minor=0`,
        [stationId, cur]);
    }
    const exposure = await floatExposureInBondCurrency(client, station);
    const newLimitInBond = await convertOrFail(client, limit, cur, station.bond_currency, { ceil: true });
    if (exposure.limits + newLimitInBond > Number(station.bond_collected_minor)) {
      fail('Total float limits would exceed the collected bond', 'station_float_exceeds_bond', 409);
    }
    const { rows } = await client.query(
      'INSERT INTO credit_station_float_lines (station_id, currency_code, limit_minor) VALUES ($1,$2,$3) RETURNING *',
      [stationId, cur, limit]);
    return rows[0];
  }, 'station_float_line');
}
// Journal liability leg: treasury <-> station_float_liability. The
// agent wallet is never credited on draw (inventory is the mirror),
// so float cannot be withdrawn as spendable Credit.
async function floatJournal(client, { stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey, draw }) {
  const credit = require('./oxsteedCreditService');
  await credit.assertCreditRailEnabled(client);
  const treasury = await credit.ensureAccount(client, { accountType: 'platform_treasury', currencyCode });
  const liability = await credit.ensureAccount(client, { accountType: 'station_float_liability', currencyCode });
  return credit.postJournalTransaction(client, {
    transactionType: draw ? 'station_float_draw' : 'station_float_repay',
    debitAccountId: draw ? treasury.id : liability.id,
    creditAccountId: draw ? liability.id : treasury.id,
    amountCents: amountMinor, currencyCode,
    idempotencyKey: cashback.journalKey(idempotencyKey),
    actorType: 'system', actorUserId: ownerUserId,
    referenceType: 'station_float', referenceId: String(stationId),
    reason: draw ? 'Station float draw liability' : 'Station float repay liability release',
    description: draw ? 'Station float draw liability' : 'Station float repay liability release',
    metadata: { cashbackStations: true },
  });
}
// Legacy drawn float (drawn before the liability journal leg existed)
// has drawn_minor with no matching station_float_liability balance;
// repaying it would debit a liability that was never credited.
// liability_posted_minor tracks how much of drawn_minor the journal
// actually carries (migration 20261216180000 initializes it from the
// existing journal). Backfill posts the shortfall treasury ->
// liability before any further draw/repay on the line, in the same
// transaction, with a deterministic key so a retry replays the same
// posting instead of double-crediting the liability.
async function backfillLineLiability(client, station, line) {
  const drawn = Number(line.drawn_minor);
  const posted = Number(line.liability_posted_minor || 0);
  if (posted > drawn) {
    fail('Float liability journal exceeds drawn float', 'station_float_liability_mismatch', 409);
  }
  const shortfall = drawn - posted;
  if (shortfall <= 0) return 0;
  // A replay here is the one safe journal replay in this file: the
  // deterministic system key can only have posted this exact
  // shortfall for this line, so marking it posted reconciles the
  // journal instead of crediting anything new. No user-supplied
  // key reaches this prefix.
  await floatJournal(client, { stationId: station.id, ownerUserId: station.owner_user_id,
    amountMinor: shortfall, currencyCode: line.currency_code,
    idempotencyKey: `station-float-liability-backfill:${line.id}:${posted}:${drawn}`, draw: true });
  await client.query(
    'UPDATE credit_station_float_lines SET liability_posted_minor = drawn_minor WHERE id=$1', [line.id]);
  line.liability_posted_minor = drawn;
  return shortfall;
}
// Sweep every line with an unposted legacy shortfall. Each line posts
// in its own transaction; one failure never blocks the rest and is
// reported, never silently skipped.
async function backfillLegacyFloatLiability() {
  const { rows } = await pool.query(
    `SELECT id FROM credit_station_float_lines
      WHERE drawn_minor > liability_posted_minor AND status IN ('active','frozen')
      ORDER BY created_at, id`);
  const backfilled = []; const errors = [];
  for (const row of rows) {
    try {
      const done = await withTransaction(pool, async (client) => {
        // Lock station before line, the same order draw/repay use.
        const peek = await client.query(
          'SELECT station_id FROM credit_station_float_lines WHERE id=$1', [row.id]);
        if (!peek.rows[0]) return null;
        const station = await getStation(client, peek.rows[0].station_id, true);
        const lineRows = await client.query(
          'SELECT * FROM credit_station_float_lines WHERE id=$1 FOR UPDATE', [row.id]);
        const line = lineRows.rows[0];
        if (!line) return null;
        const amountMinor = await backfillLineLiability(client, station, line);
        return amountMinor > 0
          ? { stationId: station.id, floatLineId: line.id, currencyCode: line.currency_code, amountMinor }
          : null;
      }, 'station_float_liability_backfill');
      if (done) backfilled.push(done);
    } catch (err) {
      errors.push({ floatLineId: row.id, code: err.code || 'float_liability_backfill_failed' });
    }
  }
  return { backfilled, errors };
}
async function drawFloat({ stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey }) {
  await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  const idem = assertIdempotencyKey(idempotencyKey);
  return withTransaction(pool, async (client) => {
    const prior = await priorStationTx(client,
      { idempotencyKey: idem, kind: 'float_draw', stationId, amountMinor: amount, currencyCode: cur });
    if (prior) return { replay: true, transaction: prior };
    const station = await getStation(client, stationId, true);
    if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    if (station.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    assertBondCollected(station);
    const line = await client.query(
      `SELECT * FROM credit_station_float_lines WHERE station_id=$1 AND currency_code=$2 AND status='active' FOR UPDATE`,
      [stationId, cur]);
    if (!line.rows[0] || Number(line.rows[0].drawn_minor) + amount > Number(line.rows[0].limit_minor)) {
      fail('Float line limit reached', 'station_float_limit', 409);
    }
    // Recheck collateral at draw time: limits converted must still fit
    // inside the collected bond (FX moves or bond changes since the
    // line was granted fail closed here).
    const exposure = await floatExposureInBondCurrency(client, station);
    if (exposure.limits > Number(station.bond_collected_minor)) {
      fail('Float limits exceed the collected bond', 'station_float_exceeds_bond', 409);
    }
    await backfillLineLiability(client, station, line.rows[0]);
    assertJournalPosted(await floatJournal(client, { stationId, ownerUserId, amountMinor: amount, currencyCode: cur,
      idempotencyKey: `station-float-draw:${idem}`, draw: true }));
    await client.query(
      'UPDATE credit_station_float_lines SET drawn_minor = drawn_minor + $2, liability_posted_minor = liability_posted_minor + $2 WHERE id=$1',
      [line.rows[0].id, amount]);
    await inventoryRow(client, stationId, cur);
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3 WHERE station_id=$1 AND currency_code=$2', [stationId, cur, amount]);
    const { rows } = await client.query(
      `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,'float_draw',$2,$3,$4,$5::jsonb) RETURNING *`,
      [stationId, amount, cur, idem, JSON.stringify({ floatLineId: line.rows[0].id })]);
    return { transaction: rows[0] };
  }, 'station_float_draw');
}
// Repay: debit inventory (never below other customers' reservations),
// drawn decreases, liability leg releases. Idempotent; allowed while
// suspended or bond forfeited because repaying debt is always safe.
async function repayFloat({ stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey }) {
  await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  const idem = assertIdempotencyKey(idempotencyKey);
  return withTransaction(pool, async (client) => {
    const prior = await priorStationTx(client,
      { idempotencyKey: idem, kind: 'float_repay', stationId, amountMinor: amount, currencyCode: cur });
    if (prior) return { replay: true, transaction: prior };
    const station = await getStation(client, stationId, true);
    if (String(station.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    const lines = await client.query(
      `SELECT * FROM credit_station_float_lines WHERE station_id=$1 AND currency_code=$2
        AND status IN ('active','frozen') ORDER BY created_at FOR UPDATE`,
      [stationId, cur]);
    const line = { rows: [lines.rows.find((l) => Number(l.drawn_minor) >= amount)] };
    if (!line.rows[0]) {
      fail('Repay amount exceeds drawn float', 'station_float_repay_exceeds_drawn', 409);
    }
    const inv = await inventoryRow(client, stationId, cur);
    if (Number(inv.balance_minor - inv.reserved_minor) < amount) {
      fail('Station inventory cannot cover this repay', 'station_inventory_insufficient', 409);
    }
    await backfillLineLiability(client, station, line.rows[0]);
    assertJournalPosted(await floatJournal(client, { stationId, ownerUserId, amountMinor: amount, currencyCode: cur,
      idempotencyKey: `station-float-repay:${idem}`, draw: false }));
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor - $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur, amount]);
    const upd = await client.query(
      `UPDATE credit_station_float_lines
          SET drawn_minor = drawn_minor - $2, liability_posted_minor = liability_posted_minor - $2
        WHERE id=$1 RETURNING *`,
      [line.rows[0].id, amount]);
    // FX may have moved since the line was granted: a repay always
    // lands (debt reduction is safe), then margin is rechecked and a
    // breach freezes further draws and flags for admin review.
    await checkFloatMargin(client, station, 'float_repay');
    const { rows } = await client.query(
      `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,'float_repay',$2,$3,$4,$5::jsonb) RETURNING *`,
      [stationId, amount, cur, idem, JSON.stringify({ floatLineId: line.rows[0].id })]);
    return { transaction: rows[0], floatLine: upd.rows[0] };
  }, 'station_float_repay');
}

// Master-agent wholesale: the sub-agent owner pays the master owner
// the wholesale price wallet-to-wallet; inventory moves master ->
// sub in the same transaction. Consent, tier, country and activity
// are rechecked at purchase time, never trusted from registration.
async function masterConsent({ stationId, masterOwnerUserId, approve }) {
  return withTransaction(pool, async (client) => {
    const sub = await getStation(client, stationId, true);
    if (!sub.master_station_id) fail('Station has no master', 'station_master_none', 409);
    const master = await getStation(client, sub.master_station_id, true);
    if (String(master.owner_user_id) !== String(masterOwnerUserId)) {
      fail('Only the master owner can consent', 'station_forbidden', 403);
    }
    if (approve && (master.tier !== 'master' || master.status !== 'active')) {
      fail('Master station must be an active master-tier station', 'station_master_invalid', 409);
    }
    const { rows } = await client.query(
      `UPDATE credit_stations SET master_consent_state=$2, updated_at=NOW() WHERE id=$1 RETURNING *`,
      [stationId, approve ? 'approved' : 'rejected']);
    return rows[0];
  }, 'station_master_consent');
}
async function subAgents({ stationId, ownerUserId }) {
  const master = await getStation(pool, stationId);
  if (String(master.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
  const { rows } = await pool.query(
    `SELECT id, name, country_code, tier, status, master_consent_state, created_at
       FROM credit_stations WHERE master_station_id=$1 ORDER BY created_at DESC`, [stationId]);
  return rows;
}
async function masterWholesale({ stationId, ownerUserId, amountMinor, currencyCode, idempotencyKey }) {
  const cfg = await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  const idem = assertIdempotencyKey(idempotencyKey);
  return withTransaction(pool, async (client) => {
    const prior = await priorStationTx(client,
      { idempotencyKey: idem, kind: 'master_wholesale', stationId, amountMinor: amount, currencyCode: cur });
    if (prior) return { replay: true, transaction: prior };
    const sub = await getStation(client, stationId, true);
    if (String(sub.owner_user_id) !== String(ownerUserId)) fail('Not your station', 'station_forbidden', 403);
    if (sub.status !== 'active') fail('Station is not active', 'station_inactive', 409);
    if (!sub.master_station_id || sub.master_consent_state !== 'approved') {
      fail('Master consent is required before wholesale', 'station_master_consent_required', 409);
    }
    const master = await getStation(client, sub.master_station_id, true);
    if (master.tier !== 'master' || master.status !== 'active') {
      fail('Master station must be an active master-tier station', 'station_master_invalid', 409);
    }
    if (master.country_code !== sub.country_code) {
      fail('Master station must be in the same country', 'station_master_country', 409);
    }
    if (String(master.owner_user_id) === String(sub.owner_user_id)) {
      fail('A station cannot buy wholesale from itself', 'station_master_self', 409);
    }
    const discountBps = cfg.station_master_wholesale_discount_bps
      ?? cfg.station_wholesale_discount_bps ?? 300;
    const price = wholesalePrice({ amountMinor: amount, discountBps });
    const masterInv = await inventoryRow(client, master.id, cur);
    if (Number(masterInv.balance_minor - masterInv.reserved_minor) < amount) {
      fail('Master station inventory is insufficient', 'station_inventory_insufficient', 409);
    }
    assertJournalPosted(await cashback.walletMove(client, { fromUserId: sub.owner_user_id, toUserId: master.owner_user_id,
      amountMinor: price, currencyCode: cur,
      idempotencyKey: `station-master-wholesale:${idem}`,
      referenceType: 'station_master_wholesale', referenceId: stationId,
      reason: 'Master-agent wholesale inventory purchase' }));
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor - $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
      [master.id, cur, amount]);
    await inventoryRow(client, stationId, cur);
    await client.query('UPDATE credit_station_inventory SET balance_minor = balance_minor + $3, updated_at=NOW() WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur, amount]);
    const { rows } = await client.query(
      `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, fee_minor, currency_code, idempotency_key, metadata)
       VALUES ($1,'master_wholesale',$2,$3,$4,$5,$6::jsonb) RETURNING *`,
      [stationId, amount, amount - price, cur, idem,
       JSON.stringify({ masterStationId: master.id, priceMinor: price, discountBps })]);
    return { transaction: rows[0], priceMinor: price, discountBps };
  }, 'station_master_wholesale');
}

// Monthly volume bonus (HIGH10, wash-resistant): bps of NET station
// volume, never gross cash-in. Netting rules, all fail-closed:
// - Cash-out subtracts from cash-in in the same period, and a
//   reversal executed in a later period than its original nets
//   against the reversal period (signed by the original kind), so
//   cycling the same money in and out earns nothing.
// - Related-party volume never counts: the station owner, any other
//   station owner, and unverified provisional customers (flagged in
//   transaction metadata or still unverified) are excluded on both
//   legs, so a colluding agent/provisional identity cannot wash.
// - Volume aggregates per OWNER across all their stations (and the
//   monthly cap applies per owner/currency), so cash-in at one of an
//   owner's stations and cash-out at another nets to zero and
//   splitting stations cannot multiply the cap.
// - Eligibility is cumulative over a trailing 12-month window minus
//   volume already bonused, so cash-in one month and cash-out the
//   next cannot be re-earned by rotating stations or months; a
//   negative month offsets future positive volume.
// - The cap has a shipped default (500 major units per owner,
//   currency and month, exponent-correct); config NULL/absent means
//   that default, never uncapped. An explicit config value (incl. 0)
//   overrides it.
// Unique (station, month, currency) makes reruns replays, never
// double pay; already-paid volume/bonus for the owner counts against
// both remaining eligibility and the cap on a rerun.
// Period order is part of the accounting: a later period's payment
// already consumed cumulative eligibility that includes earlier
// months, so running an earlier period after a later one for the
// same owner/currency would pay the same cumulative volume twice
// (cash-in, cash-out, cash-in across months). Such a group is
// refused with station_volume_period_out_of_order and pays
// nothing; periods must run in chronological order per owner and
// currency. The per-owner advisory lock no longer includes the
// period, so concurrent runs of different periods serialize and
// the later-period check re-runs under that lock.
const VOLUME_BONUS_DEFAULT_CAP_MAJOR = 500;
function volumeBonusCapMinor(cfg, currencyCode) {
  if (cfg.station_volume_bonus_monthly_cap_minor != null) {
    return Number(cfg.station_volume_bonus_monthly_cap_minor);
  }
  return VOLUME_BONUS_DEFAULT_CAP_MAJOR * (10 ** minorUnitDecimals(currencyCode));
}
async function runVolumeBonuses({ periodMonth = null } = {}) {
  const cfg = await cashback.assertEnabled();
  const bps = cfg.station_volume_bonus_bps ?? 50;
  if (periodMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodMonth).slice(0, 7))) {
    fail('periodMonth must be YYYY-MM', 'station_volume_period_invalid');
  }
  const period = periodMonth
    ? new Date(`${String(periodMonth).slice(0, 7)}-01T00:00:00Z`)
    : (() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)); })();
  const periodKey = period.toISOString().slice(0, 10);
  // Fix round 3 MED: never pay an unclosed period. A mid-month run
  // pays on a snapshot net that same-month cash-outs then wash,
  // with no clawback.
  const periodClose = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 1));
  if (periodClose > new Date()) {
    fail('Volume bonus period has not closed yet', 'station_volume_period_not_closed', 409);
  }
  // Signed, related/provisional-excluded net volume per station for
  // the period itself and cumulatively over the trailing window.
  const netVolumeSql = (includeReversals) => `
    SELECT t.station_id, s.owner_user_id, t.currency_code,
           COALESCE(SUM(t.signed_minor),0)::bigint AS volume
      FROM (
        SELECT station_id, customer_user_id, currency_code, metadata,
               CASE WHEN kind='cash_in' THEN amount_minor ELSE -amount_minor END AS signed_minor
          FROM credit_station_transactions
         WHERE kind IN ('cash_in','cash_out') AND status='completed'
           AND created_at >= $1::date AND created_at < $2::date
        ${includeReversals ? `
        UNION ALL
        SELECT r.station_id, r.customer_user_id, r.currency_code, o.metadata,
               CASE WHEN o.kind='cash_in' THEN -r.amount_minor ELSE r.amount_minor END
          FROM credit_station_transactions r
          JOIN credit_station_transactions o ON o.id = r.reversal_of
         WHERE r.kind='reversal' AND o.kind IN ('cash_in','cash_out')
           AND r.created_at >= $1::date AND r.created_at < $2::date
           AND o.created_at < $1::date` : ''}
      ) t
      JOIN credit_stations s ON s.id = t.station_id
     WHERE t.customer_user_id IS NULL OR NOT (
       t.customer_user_id = s.owner_user_id
       OR COALESCE(t.metadata->>'provisional','') = 'true'
       OR EXISTS (SELECT 1 FROM credit_stations cs WHERE cs.owner_user_id = t.customer_user_id)
       OR EXISTS (SELECT 1 FROM credit_provisional_accounts pa
                   WHERE pa.user_id = t.customer_user_id AND pa.verified_at IS NULL)
     )
     GROUP BY t.station_id, s.owner_user_id, t.currency_code`;
  const periodEnd = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 1))
    .toISOString().slice(0, 10);
  const windowStart = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() - 11, 1))
    .toISOString().slice(0, 10);
  const { rows: periodRows } = await pool.query(netVolumeSql(true), [periodKey, periodEnd]);
  const { rows: cumulativeRows } = await pool.query(netVolumeSql(false), [windowStart, periodEnd]);
  const { rows: paidRows } = await pool.query(
    `SELECT s.owner_user_id, b.currency_code,
            COALESCE(SUM(b.volume_minor),0)::bigint AS bonused_volume,
            COALESCE(SUM(b.bonus_minor) FILTER (WHERE b.period_month = $1::date),0)::bigint AS paid_this_period
       FROM credit_station_volume_bonuses b
       JOIN credit_stations s ON s.id = b.station_id
      WHERE b.period_month >= $2::date AND b.period_month <= $1::date
        AND b.status IN ('paid', 'held')
      GROUP BY s.owner_user_id, b.currency_code`, [periodKey, windowStart]);
  const { rows: paidStationRows } = await pool.query(
    `SELECT b.station_id, b.currency_code, b.status, b.volume_minor, b.bonus_minor,
            b.rate_bps, s.owner_user_id
       FROM credit_station_volume_bonuses b
       JOIN credit_stations s ON s.id = b.station_id
      WHERE b.period_month = $1::date`, [periodKey]);
  const { rows: laterPaidRows } = await pool.query(
    `SELECT DISTINCT s.owner_user_id, b.currency_code
       FROM credit_station_volume_bonuses b
       JOIN credit_stations s ON s.id = b.station_id
      WHERE b.period_month > $1::date AND b.status IN ('paid', 'held')`, [periodKey]);
  const laterPaid = new Set(laterPaidRows.map((r) => `${r.owner_user_id}:${r.currency_code}`));
  const paidStations = new Set(paidStationRows.filter((r) => r.status === 'paid')
    .map((r) => `${r.station_id}:${r.currency_code}`));
  // Fix round 4 (volume hold forfeit): a held row is a durable
  // entitlement snapshot. Its volume/bonus already count in the
  // paid/held sums above, reserving eligibility and cap room, so
  // a later period cannot double-spend it and the held period can
  // still pay after later periods have paid.
  const heldStations = new Map(paidStationRows.filter((r) => r.status === 'held')
    .map((r) => [`${r.station_id}:${r.currency_code}`, r]));

  const ownerKey = (ownerId, cur) => `${ownerId}:${cur}`;
  const cumulativeNet = new Map();
  for (const r of cumulativeRows) {
    const k = ownerKey(r.owner_user_id, r.currency_code);
    cumulativeNet.set(k, (cumulativeNet.get(k) || 0) + Number(r.volume));
  }
  const bonused = new Map(paidRows.map((r) => [ownerKey(r.owner_user_id, r.currency_code), r]));
  // Group this period's stations by owner/currency, deterministic order.
  const groups = new Map();
  for (const r of [...periodRows].sort((a, b) => String(a.station_id).localeCompare(String(b.station_id)))) {
    const k = ownerKey(r.owner_user_id, r.currency_code);
    if (!groups.has(k)) {
      groups.set(k, { ownerUserId: r.owner_user_id, currencyCode: r.currency_code, stations: [] });
    }
    groups.get(k).stations.push({ stationId: r.station_id, net: Number(r.volume) });
  }
  // Fix round 5 (held stranding): a held station whose period net
  // shrank to no row at all (full reversal, related-party
  // reclassification) was never grouped, never visited, and its
  // reservation suppressed later eligibility forever while catch-up
  // reran the period silently. Seed every held row into its group.
  for (const r of heldStations.values()) {
    const k = ownerKey(r.owner_user_id, r.currency_code);
    if (!groups.has(k)) {
      groups.set(k, { ownerUserId: r.owner_user_id, currencyCode: r.currency_code, stations: [] });
    }
    const group = groups.get(k);
    if (!group.stations.some((st) => String(st.stationId) === String(r.station_id))) {
      group.stations.push({ stationId: r.station_id, net: 0 });
    }
  }
  for (const group of groups.values()) {
    // Held rows first: their reservation already consumed remaining
    // eligibility/cap in the sums above, and a shrink/void must free
    // that room before a rowless sibling is judged exhausted in the
    // same run (fix round 5). Station id breaks ties deterministically.
    group.stations.sort((a, b) => {
      const aHeld = heldStations.has(`${a.stationId}:${group.currencyCode}`) ? 0 : 1;
      const bHeld = heldStations.has(`${b.stationId}:${group.currencyCode}`) ? 0 : 1;
      return aHeld - bHeld || String(a.stationId).localeCompare(String(b.stationId));
    });
  }

  const paid = [];
  const errors = [];
  for (const group of groups.values()) {
    const k = ownerKey(group.ownerUserId, group.currencyCode);
    const groupHasHeld = group.stations.some(
      (st) => heldStations.has(`${st.stationId}:${group.currencyCode}`));
    if (laterPaid.has(k) && !groupHasHeld) {
      errors.push({ ownerUserId: group.ownerUserId, currencyCode: group.currencyCode,
        code: 'station_volume_period_out_of_order' });
      continue;
    }
    const prior = bonused.get(k);
    // Remaining eligible volume: cumulative net (cash-out/reversal
    // months offset) minus volume already bonused in the window,
    // and never more than this period's positive station net.
    const positivePeriodNet = group.stations.reduce((sum, st) => sum + Math.max(0, st.net), 0);
    let remainingVolume = Math.max(0, Math.min(
      positivePeriodNet,
      (cumulativeNet.get(k) || 0) - Number(prior ? prior.bonused_volume : 0)));
    let capRoom = Math.max(0, volumeBonusCapMinor(cfg, group.currencyCode)
      - Number(prior ? prior.paid_this_period : 0));
    for (const st of group.stations) {
      const heldRow = heldStations.get(`${st.stationId}:${group.currencyCode}`) || null;
      if (!heldRow && (remainingVolume <= 0 || capRoom <= 0)) continue;
      if (paidStations.has(`${st.stationId}:${group.currencyCode}`)) continue;
      if (!heldRow && st.net <= 0) continue;
      if (!heldRow && laterPaid.has(k)) continue; // rowless earlier period beside a held sibling
      // Held stations pay at most their snapshot; eligibility and cap
      // were reserved when the held row was written, and the inner
      // transaction revalidates against current net (fix round 5).
      const volume = heldRow ? Number(heldRow.volume_minor) : Math.min(st.net, remainingVolume);
      const bonus = heldRow ? Number(heldRow.bonus_minor)
        : Math.min(Math.floor((volume * bps) / 10000), capRoom);
      if (bonus <= 0) continue;
      let result;
      try {
        result = await withTransaction(pool, async (client) => {
          // Serialize per owner/currency/period so concurrent runs
          // cannot both spend the same eligibility or cap room.
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
            [`station-volume-bonus:${group.ownerUserId}:${group.currencyCode}`]);
          const own = await client.query(
            `SELECT * FROM credit_station_volume_bonuses
              WHERE station_id = $1 AND period_month = $2::date AND currency_code = $3
              FOR UPDATE`,
            [st.stationId, periodKey, group.currencyCode]);
          if (own.rows[0] && (own.rows[0].status === 'paid' || own.rows[0].status === 'void')) return null; // replay
          const ownHeld = own.rows[0] && own.rows[0].status === 'held' ? own.rows[0] : null;
          if (!ownHeld) {
            const later = await client.query(
              `SELECT 1 FROM credit_station_volume_bonuses b
                 JOIN credit_stations s ON s.id = b.station_id
                WHERE s.owner_user_id = $1 AND b.currency_code = $2
                  AND b.period_month > $3::date AND b.status IN ('paid', 'held') LIMIT 1`,
              [group.ownerUserId, group.currencyCode, periodKey]);
            if (later.rows[0]) return { outOfOrder: true };
          }
          const already = await client.query(
            `SELECT COALESCE(SUM(b.bonus_minor),0)::bigint AS paid_bonus,
                    COALESCE(SUM(b.volume_minor),0)::bigint AS paid_volume
               FROM credit_station_volume_bonuses b
               JOIN credit_stations s ON s.id = b.station_id
              WHERE s.owner_user_id = $1 AND b.currency_code = $2
                AND b.period_month >= $3::date AND b.period_month <= $4::date
                AND b.status IN ('paid', 'held')`,
            [group.ownerUserId, group.currencyCode, windowStart, periodKey]);
          const paidThisPeriod = await client.query(
            `SELECT COALESCE(SUM(b.bonus_minor),0)::bigint AS paid_bonus
               FROM credit_station_volume_bonuses b
               JOIN credit_stations s ON s.id = b.station_id
              WHERE s.owner_user_id = $1 AND b.currency_code = $2 AND b.period_month = $3::date
                AND b.status IN ('paid', 'held')`,
            [group.ownerUserId, group.currencyCode, periodKey]);
          // Re-derive eligibility/cap under the lock; a concurrent
          // run may have consumed them since the snapshot above.
          let liveRemaining;
          let liveBonus;
          const liveCapRoom = Math.max(0, volumeBonusCapMinor(cfg, group.currencyCode)
            - Number(paidThisPeriod.rows[0].paid_bonus));
          if (ownHeld) {
            // Fix round 5 (held reversal): the snapshot is a ceiling,
            // not a promise against volume that no longer exists. A
            // reversal (support/manual, month-boundary timezone edge)
            // or related-party reclassification after the held row
            // was written shrinks current period net and cumulative
            // eligibility; paying the snapshot blindly bonused
            // reversed volume. Revalidate fresh under the lock:
            // allowed is the snapshot capped at the station's
            // current period net and at cumulative net minus other
            // bonused volume. Later-period cash-outs do not shrink
            // it (the reservation already blocked re-earning), and
            // an unchanged net pays the exact snapshot.
            const freshPeriod = await client.query(netVolumeSql(true), [periodKey, periodEnd]);
            const freshCumulative = await client.query(netVolumeSql(false), [windowStart, periodEnd]);
            const stationNet = freshPeriod.rows
              .filter((r) => String(r.station_id) === String(st.stationId)
                && r.currency_code === group.currencyCode)
              .reduce((sum, r) => sum + Number(r.volume), 0);
            const ownerCumulative = freshCumulative.rows
              .filter((r) => String(r.owner_user_id) === String(group.ownerUserId)
                && r.currency_code === group.currencyCode)
              .reduce((sum, r) => sum + Number(r.volume), 0);
            const otherBonused = Number(already.rows[0].paid_volume) - Number(ownHeld.volume_minor);
            liveRemaining = Math.min(Number(ownHeld.volume_minor),
              Math.max(0, stationNet), Math.max(0, ownerCumulative - otherBonused));
            liveBonus = Math.min(Number(ownHeld.bonus_minor),
              Math.floor((liveRemaining * Number(ownHeld.rate_bps)) / 10000));
            if (liveRemaining <= 0 || liveBonus <= 0) {
              // Void, never delete: audit snapshot stays, reservation
              // frees (void excluded from every sum), catch-up stops
              // rerunning a dead entitlement silently.
              await client.query(
                `UPDATE credit_station_volume_bonuses
                    SET status = 'void', held_reason = 'station_volume_held_void_shrunk'
                  WHERE id = $1 AND status = 'held'`, [ownHeld.id]);
              return { void: 'station_volume_held_void_shrunk',
                volumeMinor: 0, bonusMinor: 0 };
            }
            if (liveRemaining !== Number(ownHeld.volume_minor)
              || liveBonus !== Number(ownHeld.bonus_minor)) {
              await client.query(
                `UPDATE credit_station_volume_bonuses
                    SET volume_minor = $2, bonus_minor = $3
                  WHERE id = $1 AND status = 'held'`,
                [ownHeld.id, liveRemaining, liveBonus]);
            }
          } else {
            liveRemaining = Math.max(0, Math.min(volume,
              (cumulativeNet.get(k) || 0) - Number(already.rows[0].paid_volume)));
            liveBonus = Math.min(Math.floor((liveRemaining * bps) / 10000), liveCapRoom);
          }
          if (liveRemaining <= 0 || liveBonus <= 0) return null;
          const stationRow = await getStation(client, st.stationId, true);
          const drawnRows = await client.query(
            `SELECT COALESCE(SUM(drawn_minor),0)::bigint AS drawn
               FROM credit_station_float_lines
              WHERE station_id=$1 AND status IN ('active','frozen')`, [st.stationId]);
          if (stationRow.status === 'suspended' || stationRow.bond_state === 'forfeited'
            || Number(drawnRows.rows[0].drawn) > 0) {
            // Held, not paid and not forfeited (fix round 4): write
            // the durable held entitlement snapshot so later periods
            // reserve against it and this period pays once the hold
            // clears, even after later periods paid or the catch-up
            // window passed. No wallet leg until paid.
            const heldCode = stationRow.status === 'suspended'
              ? 'station_volume_held_suspended'
              : stationRow.bond_state === 'forfeited'
                ? 'station_volume_held_forfeited' : 'station_volume_held_float_drawn';
            if (ownHeld) {
              await client.query(
                `UPDATE credit_station_volume_bonuses SET held_reason = $2 WHERE id = $1`,
                [ownHeld.id, heldCode]);
            } else {
              await client.query(
                `INSERT INTO credit_station_volume_bonuses
                   (station_id, period_month, currency_code, volume_minor, bonus_minor, rate_bps, status, held_reason)
                 VALUES ($1,$2::date,$3,$4,$5,$6,'held',$7)
                 ON CONFLICT (station_id, period_month, currency_code) DO NOTHING`,
                [st.stationId, periodKey, group.currencyCode, liveRemaining, liveBonus, bps, heldCode]);
            }
            return { held: heldCode, volumeMinor: liveRemaining, bonusMinor: liveBonus };
          }
          const ins = ownHeld
            ? await client.query(
              `UPDATE credit_station_volume_bonuses
                  SET status = 'paid', held_reason = NULL,
                      volume_minor = $2, bonus_minor = $3
                WHERE id = $1 AND status = 'held' RETURNING *`,
              [ownHeld.id, liveRemaining, liveBonus])
            : await client.query(
              `INSERT INTO credit_station_volume_bonuses
                 (station_id, period_month, currency_code, volume_minor, bonus_minor, rate_bps)
               VALUES ($1,$2::date,$3,$4,$5,$6)
               ON CONFLICT (station_id, period_month, currency_code) DO NOTHING RETURNING *`,
              [st.stationId, periodKey, group.currencyCode, liveRemaining, liveBonus, bps]);
          if (!ins.rows[0]) return null; // already paid: replay
          const station = stationRow;
          assertJournalPosted(await cashback.walletMove(client, { toUserId: station.owner_user_id,
            amountMinor: liveBonus, currencyCode: group.currencyCode,
            idempotencyKey: `station-volume-bonus:${st.stationId}:${periodKey}:${group.currencyCode}`,
            referenceType: 'station_volume_bonus', referenceId: ins.rows[0].id,
            reason: 'Station monthly volume bonus' }));
          await client.query(
            `INSERT INTO credit_station_transactions (station_id, kind, amount_minor, currency_code, idempotency_key, metadata)
             VALUES ($1,'volume_bonus',$2,$3,$4,$5::jsonb)`,
            [st.stationId, liveBonus, group.currencyCode,
             `volume-bonus:${st.stationId}:${periodKey}:${group.currencyCode}`,
             JSON.stringify({ periodMonth: periodKey, volumeMinor: liveRemaining,
               rateBps: ownHeld ? Number(ownHeld.rate_bps) : bps })]);
          return ins.rows[0];
        }, 'station_volume_bonus');
      } catch (err) {
        // One station failing (for example a wallet limit) never blocks
        // the rest of the month; the admin run can retry that station.
        errors.push({ stationId: st.stationId, currencyCode: group.currencyCode, code: err.code || 'volume_bonus_failed' });
        continue;
      }
      if (result && result.void) {
        errors.push({ stationId: st.stationId, currencyCode: group.currencyCode, code: result.void });
        // Freed reservation is consumable by a rowless sibling in
        // this same period/run (inner sums re-derive fresh); a
        // later period already paid against it cannot top up, and
        // rowless siblings stay blocked when laterPaid (fail-closed,
        // no double-spend of eligibility the later period consumed).
        if (heldRow) {
          remainingVolume += Number(heldRow.volume_minor);
          capRoom += Number(heldRow.bonus_minor);
        }
        continue;
      }
      if (result && result.held) {
        errors.push({ stationId: st.stationId, currencyCode: group.currencyCode, code: result.held });
        if (heldRow) {
          remainingVolume += Number(heldRow.volume_minor) - Number(result.volumeMinor || 0);
          capRoom += Number(heldRow.bonus_minor) - Number(result.bonusMinor || 0);
        }
        continue;
      }
      if (result && result.outOfOrder) {
        errors.push({ ownerUserId: group.ownerUserId, currencyCode: group.currencyCode,
          code: 'station_volume_period_out_of_order' });
        continue;
      }
      if (result) {
        paid.push(result);
        if (heldRow) {
          // Reservation already deducted from remaining/cap in the
          // paid/held sums; only the shrink frees room. Subtracting
          // the full held payment again starved siblings by sort
          // order (fix round 5 MED).
          remainingVolume += Number(heldRow.volume_minor) - Number(result.volume_minor);
          capRoom += Number(heldRow.bonus_minor) - Number(result.bonus_minor);
        } else {
          remainingVolume -= Number(result.volume_minor);
          capRoom -= Number(result.bonus_minor);
        }
      }
    }
  }
  return { periodMonth: periodKey, rateBps: bps,
    capMinor: cfg.station_volume_bonus_monthly_cap_minor ?? null,
    defaultCapMajor: VOLUME_BONUS_DEFAULT_CAP_MAJOR, paid, errors };
}
// Fix round 3 MED: chronological catch-up. A missed monthly run
// (worker down, one station erroring) must not forfeit the period
// or trip the out-of-order guard forever: run the trailing closed
// months oldest-first; paid rows replay as no-ops.
async function runVolumeBonusesCatchUp({ months = 13 } = {}) {
  const results = [];
  const now = new Date();
  const periods = new Set();
  for (let back = months; back >= 1; back -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    periods.add(d.toISOString().slice(0, 7));
  }
  // Held entitlements pay when they clear regardless of age; a hold
  // older than the trailing window must not forfeit (fix round 4).
  const { rows: heldPeriods } = await pool.query(
    `SELECT DISTINCT to_char(period_month, 'YYYY-MM') AS period
       FROM credit_station_volume_bonuses WHERE status = 'held'`);
  for (const r of heldPeriods) periods.add(r.period);
  for (const periodMonth of [...periods].sort()) {
    results.push(await runVolumeBonuses({ periodMonth }));
  }
  return results;
}
async function volumeBonusReport() {
  const { rows } = await pool.query(
    `SELECT b.*, s.name AS station_name FROM credit_station_volume_bonuses b
       JOIN credit_stations s ON s.id=b.station_id
      ORDER BY b.period_month DESC, b.created_at DESC LIMIT 200`);
  return rows;
}

// Savings circles: contributions debit member wallets into treasury
// escrow atomically with the entry; payout loads the recipient from
// escrow in the same transaction. Unique (circle, cycle, member, kind)
// makes inflated or duplicate pots impossible; solo circles cannot pay.
async function createCircle({ name, currencyCode, contributionMinor, cycleDays, createdBy, memberUserIds }) {
  await cashback.assertEnabled();
  if (memberUserIds != null && !Array.isArray(memberUserIds)) {
    fail('memberUserIds must be an array', 'circle_members_invalid');
  }
  const cleanName = String(name || '').trim();
  if (!cleanName) fail('name is required', 'circle_name_required');
  const days = cycleDays == null ? 30 : Number(cycleDays);
  if (!Number.isSafeInteger(days) || days < 1 || days > 366) {
    fail('cycleDays must be an integer between 1 and 366', 'circle_cycle_days_invalid');
  }
  // Fix round 6: dedupe members (duplicate ids died on the PK as
  // a 500) and bound the circle so the pot stays payable.
  const seen = new Set();
  const members = [createdBy, ...(memberUserIds || [])].filter((id) => {
    const k = String(id);
    if (!id || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (members.length < 2) fail('A savings circle needs at least two members', 'circle_members_required', 409);
  if (members.length > 100) fail('A savings circle is capped at 100 members', 'circle_members_too_many', 409);
  return withTransaction(pool, async (client) => {
    const { rows: userRows } = await client.query(
      'SELECT id FROM users WHERE id = ANY($1::uuid[])', [members]).catch(() => ({ rows: [] }));
    if (userRows.length !== members.length) {
      fail('Every circle member must be an existing user', 'circle_member_unknown', 400);
    }
    const { rows } = await client.query(
      'INSERT INTO credit_savings_circles (name, currency_code, contribution_minor, cycle_days, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [cleanName.slice(0, 160), currency(currencyCode), minor(contributionMinor, 'contributionMinor'), days, createdBy]);
    for (let i = 0; i < members.length; i += 1) {
      await client.query('INSERT INTO credit_savings_circle_members (circle_id, user_id, payout_order) VALUES ($1,$2,$3)',
        [rows[0].id, members[i], i + 1]);
    }
    return { ...rows[0], members };
  }, 'savings_circle_create');
}
async function circleContribute({ circleId, userId, idempotencyKey, expectedCycle = null, expectedAmountMinor = null }) {
  await cashback.assertEnabled();
  if (!idempotencyKey) fail('idempotencyKey is required', 'circle_idempotency_required');
  if (String(idempotencyKey).length > 200) fail('idempotencyKey is too long', 'circle_idempotency_too_long');
  return withTransaction(pool, async (client) => {
    const circle = await client.query('SELECT * FROM credit_savings_circles WHERE id=$1 FOR UPDATE', [circleId]);
    if (!circle.rows[0]) fail('Circle is not active', 'circle_inactive', 409);
    const prior = await client.query('SELECT * FROM credit_savings_circle_entries WHERE idempotency_key=$1', [idempotencyKey]);
    if (prior.rows[0]) {
      const row = prior.rows[0];
      if (String(row.circle_id) !== String(circleId) || String(row.user_id) !== String(userId)
          || row.kind !== 'contribution') {
        fail('Idempotency key already used for another entry', 'circle_idempotency_conflict', 409);
      }
      return { replay: true, entry: row };
    }
    if (circle.rows[0].status !== 'active') fail('Circle is not active', 'circle_inactive', 409);
    const member = await client.query('SELECT * FROM credit_savings_circle_members WHERE circle_id=$1 AND user_id=$2 AND status=$3', [circleId, userId, 'active']);
    if (!member.rows[0]) fail('Not a circle member', 'circle_forbidden', 403);
    if (expectedCycle != null && Number(expectedCycle) !== Number(circle.rows[0].current_cycle)) {
      fail('Circle cycle has moved; reload before contributing', 'circle_cycle_mismatch', 409);
    }
    if (expectedAmountMinor != null
        && Number(expectedAmountMinor) !== Number(circle.rows[0].contribution_minor)) {
      fail('Circle contribution amount does not match', 'circle_amount_mismatch', 409);
    }
    const dup = await client.query(
      `SELECT * FROM credit_savings_circle_entries WHERE circle_id=$1 AND cycle=$2 AND user_id=$3 AND kind='contribution'`,
      [circleId, circle.rows[0].current_cycle, userId]);
    if (dup.rows[0]) return { replay: true, entry: dup.rows[0] };
    assertJournalPosted(await cashback.walletMove(client, { fromUserId: userId, amountMinor: Number(circle.rows[0].contribution_minor),
      currencyCode: circle.rows[0].currency_code, idempotencyKey: `circle-contrib:${idempotencyKey}`,
      referenceType: 'savings_circle', referenceId: circleId, reason: 'Savings circle contribution' }));
    const { rows } = await client.query(
      `INSERT INTO credit_savings_circle_entries (circle_id, user_id, kind, cycle, amount_minor, idempotency_key)
       VALUES ($1,$2,'contribution',$3,$4,$5) RETURNING *`,
      [circleId, userId, circle.rows[0].current_cycle, circle.rows[0].contribution_minor, idempotencyKey]);
    return { entry: rows[0] };
  }, 'savings_circle_contribute');
}
async function circlePayout({ circleId, actorUserId, expectedCycle = null }) {
  await cashback.assertEnabled();
  return withTransaction(pool, async (client) => {
    const circle = await client.query('SELECT * FROM credit_savings_circles WHERE id=$1 FOR UPDATE', [circleId]);
    if (!circle.rows[0] || circle.rows[0].status !== 'active') fail('Circle is not active', 'circle_inactive', 409);
    const c = circle.rows[0];
    // Only a member, the creator, or an admin may trigger payout; a
    // stranger who learns the circle id cannot force the rotation.
    const actorMember = await client.query(
      `SELECT 1 FROM credit_savings_circle_members WHERE circle_id=$1 AND user_id=$2 AND status='active'`,
      [circleId, actorUserId]);
    let actorAllowed = actorMember.rows.length > 0 || String(c.created_by) === String(actorUserId);
    if (!actorAllowed && actorUserId) {
      const actor = await client.query('SELECT role FROM users WHERE id=$1', [actorUserId]);
      actorAllowed = ['admin', 'super_admin'].includes(actor.rows[0]?.role);
    }
    if (!actorAllowed) fail('Only a circle member or admin can run the payout', 'circle_forbidden', 403);
    // Fix round 6 MED: payout retry binding. A caller naming the
    // cycle it meant gets that payout back as a replay instead
    // of silently triggering the next cycle early.
    if (expectedCycle != null && Number(expectedCycle) !== Number(c.current_cycle)) {
      const priorPayout = await client.query(
        `SELECT * FROM credit_savings_circle_entries
          WHERE circle_id=$1 AND cycle=$2 AND kind='payout'`, [circleId, Number(expectedCycle)]);
      if (priorPayout.rows[0]) return { payout: priorPayout.rows[0], replay: true };
      fail('Circle cycle has moved; reload before payout', 'circle_cycle_mismatch', 409);
    }
    const existing = await client.query(
      'SELECT * FROM credit_savings_circle_entries WHERE idempotency_key=$1',
      [`circle-payout:${circleId}:${c.current_cycle}`]);
    if (existing.rows[0]) return { payout: existing.rows[0], replay: true };
    const members = await client.query(
      `SELECT * FROM credit_savings_circle_members WHERE circle_id=$1 AND status='active' ORDER BY payout_order`, [circleId]);
    if (members.rows.length < 2) fail('A savings circle needs at least two members', 'circle_members_required', 409);
    // Fix round 6 HIGH: rotation by fewest payouts received,
    // then payout_order. The old first-never-paid fallback paid
    // member #1 every cycle after round one forever.
    const paid = await client.query(
      `SELECT user_id, COUNT(*)::int AS n FROM credit_savings_circle_entries
        WHERE circle_id=$1 AND kind='payout' GROUP BY user_id`, [circleId]);
    const paidCount = new Map(paid.rows.map((r) => [String(r.user_id), Number(r.n)]));
    const next = [...members.rows].sort((a, b) =>
      ((paidCount.get(String(a.user_id)) || 0) - (paidCount.get(String(b.user_id)) || 0))
      || (Number(a.payout_order) - Number(b.payout_order)))[0];
    const contribs = await client.query(
      `SELECT COALESCE(SUM(e.amount_minor),0)::bigint AS total, COUNT(DISTINCT e.user_id)::int AS contributors
         FROM credit_savings_circle_entries e
         JOIN credit_savings_circle_members m
           ON m.circle_id = e.circle_id AND m.user_id = e.user_id AND m.status = 'active'
        WHERE e.circle_id=$1 AND e.kind='contribution' AND e.cycle=$2`,
      [circleId, c.current_cycle]);
    if (Number(contribs.rows[0].contributors) < members.rows.length) {
      fail('Cycle contributions are not complete', 'circle_cycle_incomplete', 409);
    }
    const amount = Number(contribs.rows[0].total);
    const expected = Number(c.contribution_minor) * members.rows.length;
    if (amount !== expected) fail('Circle pot does not match member contributions', 'circle_pot_mismatch', 409);
    assertJournalPosted(await cashback.walletMove(client, { toUserId: next.user_id, amountMinor: amount, currencyCode: c.currency_code,
      idempotencyKey: `circle-payout-load:${circleId}:${c.current_cycle}`,
      referenceType: 'savings_circle', referenceId: circleId, reason: 'Savings circle rotating payout' }));
    const { rows } = await client.query(
      `INSERT INTO credit_savings_circle_entries (circle_id, user_id, kind, cycle, amount_minor, idempotency_key)
       VALUES ($1,$2,'payout',$3,$4,$5) RETURNING *`,
      [circleId, next.user_id, c.current_cycle, amount, `circle-payout:${circleId}:${c.current_cycle}`]);
    await client.query('UPDATE credit_savings_circles SET current_cycle = current_cycle + 1 WHERE id=$1', [circleId]);
    return { payout: rows[0], recipientUserId: next.user_id, amountMinor: amount, currencyCode: c.currency_code };
  }, 'savings_circle_payout');
}

// Fix round 6 HIGH: members can see the terms they are funding
// (amount, order, cycle) before contributing; no public listing.
async function getCircle({ circleId, userId }) {
  const { rows } = await pool.query(
    'SELECT * FROM credit_savings_circles WHERE id=$1', [circleId]);
  const circle = rows[0];
  if (!circle) fail('Circle not found', 'circle_not_found', 404);
  const members = await pool.query(
    `SELECT user_id, payout_order, status FROM credit_savings_circle_members
      WHERE circle_id=$1 ORDER BY payout_order`, [circleId]);
  const isMember = members.rows.some((m) => String(m.user_id) === String(userId));
  if (!isMember && String(circle.created_by) !== String(userId)) {
    const actor = await pool.query('SELECT role FROM users WHERE id=$1', [userId]).catch(() => ({ rows: [] }));
    if (!['admin', 'super_admin'].includes(actor.rows[0]?.role)) {
      fail('Not a circle member', 'circle_forbidden', 403);
    }
  }
  const entries = await pool.query(
    `SELECT user_id, kind, cycle, amount_minor, created_at
       FROM credit_savings_circle_entries WHERE circle_id=$1
      ORDER BY cycle, created_at`, [circleId]);
  return { circle, members: members.rows, entries: entries.rows };
}

// Fix round 6 HIGH: escrow trap exit. Creator/admin may close
// anytime; any member may close once the current cycle is past
// its cycle_days deadline (from circle creation or last payout)
// with contributions incomplete, so a defaulting creator cannot
// trap the pot. Current-cycle contributions refund to their
// contributors in the same transaction; prior cycles settled.
async function closeCircle({ circleId, actorUserId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM credit_savings_circles WHERE id=$1 FOR UPDATE', [circleId]);
    const c = rows[0];
    if (!c) fail('Circle not found', 'circle_not_found', 404);
    if (c.status === 'closed') return { circle: c, replay: true, refunded: [] };
    const member = await client.query(
      `SELECT 1 FROM credit_savings_circle_members
        WHERE circle_id=$1 AND user_id=$2 AND status='active'`, [circleId, actorUserId]);
    let allowed = member.rows.length > 0 || String(c.created_by) === String(actorUserId);
    let isAdmin = false;
    if (actorUserId) {
      const actor = await client.query('SELECT role FROM users WHERE id=$1', [actorUserId])
        .catch(() => ({ rows: [] }));
      isAdmin = ['admin', 'super_admin'].includes(actor.rows[0]?.role);
      allowed = allowed || isAdmin;
    }
    if (!allowed) fail('Only a circle member or admin can close the circle', 'circle_forbidden', 403);
    const isCreator = String(c.created_by) === String(actorUserId);
    if (!isCreator && !isAdmin) {
      const { rows: [anchor] } = await client.query(
        `SELECT COALESCE(
                  (SELECT MAX(created_at) FROM credit_savings_circle_entries
                    WHERE circle_id=$1 AND kind='payout'),
                  (SELECT created_at FROM credit_savings_circles WHERE id=$1)) AS since`,
        [circleId]);
      const deadline = new Date(anchor.since).getTime() + Number(c.cycle_days) * 86400000;
      if (Date.now() < deadline) {
        fail('Circle cycle has not reached its deadline', 'circle_close_too_early', 409);
      }
    }
    const contribs = await client.query(
      `SELECT user_id, amount_minor FROM credit_savings_circle_entries
        WHERE circle_id=$1 AND cycle=$2 AND kind='contribution'
          AND NOT EXISTS (SELECT 1 FROM credit_savings_circle_entries r
                           WHERE r.circle_id=$1 AND r.cycle=$2
                             AND r.user_id = credit_savings_circle_entries.user_id
                             AND r.kind='refund')
        ORDER BY user_id`, [circleId, c.current_cycle]);
    const refunded = [];
    for (const row of contribs.rows) {
      assertJournalPosted(await cashback.walletMove(client, {
        toUserId: row.user_id, amountMinor: Number(row.amount_minor),
        currencyCode: c.currency_code,
        idempotencyKey: `circle-refund-load:${circleId}:${c.current_cycle}:${row.user_id}`,
        referenceType: 'savings_circle', referenceId: circleId,
        reason: 'Savings circle close refund',
      }));
      const { rows: [entry] } = await client.query(
        `INSERT INTO credit_savings_circle_entries
           (circle_id, user_id, kind, cycle, amount_minor, idempotency_key)
         VALUES ($1,$2,'refund',$3,$4,$5) RETURNING *`,
        [circleId, row.user_id, c.current_cycle, row.amount_minor,
         `circle-refund:${circleId}:${c.current_cycle}:${row.user_id}`]);
      refunded.push(entry);
    }
    const { rows: [closed] } = await client.query(
      `UPDATE credit_savings_circles SET status='closed' WHERE id=$1 RETURNING *`, [circleId]);
    return { circle: closed, refunded };
  }, 'savings_circle_close');
}

// Diaspora payer: topup row and wallet transfer commit atomically;
// the unique idempotency key arbitrates races, replay returns the row.
async function diasporaTopup({ senderUserId, recipientUserId, amountMinor, currencyCode, purpose, idempotencyKey }) {
  await cashback.assertEnabled();
  const cur = currency(currencyCode); const amount = minor(amountMinor, 'amountMinor');
  if (!idempotencyKey) fail('idempotencyKey is required', 'diaspora_idempotency_required');
  if (String(idempotencyKey).length > 200) fail('idempotencyKey is too long', 'diaspora_idempotency_too_long');
  if (String(senderUserId) === String(recipientUserId)) fail('Cannot top up yourself', 'diaspora_same_user', 409);
  return withTransaction(pool, async (client) => {
    const ins = await client.query(
      `INSERT INTO credit_diaspora_topups (sender_user_id, recipient_user_id, amount_minor, currency_code, purpose, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
      [senderUserId, recipientUserId, amount, cur, purpose || 'family', idempotencyKey]);
    if (!ins.rows[0]) {
      const prior = await client.query('SELECT * FROM credit_diaspora_topups WHERE idempotency_key=$1', [idempotencyKey]);
      const row = prior.rows[0];
      if (!row || String(row.sender_user_id) !== String(senderUserId)
          || String(row.recipient_user_id) !== String(recipientUserId)
          || Number(row.amount_minor) !== amount || row.currency_code !== cur) {
        fail('Idempotency key already used for another top-up', 'diaspora_idempotency_conflict', 409);
      }
      return { replay: true, topup: row };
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
  const floatLines = await pool.query(
    `SELECT * FROM credit_station_float_lines WHERE status IN ('active','frozen') ORDER BY created_at DESC LIMIT 200`);
  return {
    stations: stations.rows, amlFlags: flags.rows, complaints: complaints.rows,
    liquidity: liquidity.rows, floatLines: floatLines.rows,
    fxRates: await listFxRates(), volumeBonuses: await volumeBonusReport(),
  };
}

module.exports = {
  hashPin, verifyPinHash, wholesalePrice, cashOutCash, TIER_DAILY_CAP,
  setPin, registerStation, completeTraining, buyInventory, createSession,
  confirmSession, finder, reserve, reverseSameDay, rateStation, complain,
  setAvailability, suspendStation, myStations, stationHistory,
  floatLine, drawFloat, repayFloat, createCircle, circleContribute, circlePayout, getCircle, closeCircle,
  diasporaTopup, adminStations, adminVerifyStation, verifyProvisional,
  expireReservations, cancelReservation, amlFlag, verifyPin,
  releaseBond, forfeitBond, masterConsent, subAgents, masterWholesale,
  runVolumeBonuses, runVolumeBonusesCatchUp, volumeBonusReport, listFxRates, setFxRate, fxQuote,
  backfillLegacyFloatLiability, unfreezeFloatLines, amlCapsMinor,
  convertMinor,
};
