'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const ACTOR_CONTACT=[{alias:'u',prefix:'actor',fields:{email:'email'},deleted:'null'}];

// Item 28 (Emile, 2026-12-13): admin country block, allowlist model.
// Only countries an admin has opened are reachable; every other country is
// blocked for everyone, admins included. US and HT are seeded open by
// migration 20261213151000_country_access_allowlist.sql.
//
// Visitor country comes from the Cloudflare edge header CF-IPCountry (same
// signal siteVisitService and growth/jurisdictionSignals read).
//
// D-2107 (C-1 safe legs, amending D-2104): explicit unknown (XX) and Tor
// (T1) signals are BLOCKED in production. They are not US or HT, and
// Emile's rule locks every other country with no exemptions; letting Tor
// pass was an open door from any closed country. Outside production they
// still pass so local work never locks out. An absent or invalid header
// still FAILS OPEN everywhere, including production: flipping that leg
// closed before Emile verifies CF-IPCountry reaches the production app
// could lock out the open countries too, so it stays parked. Instead the
// absent/invalid case logs loudly in production (rate-limited) so a
// missing edge header is visible rather than a silent no-op gate. The
// same fail-open applies when the allowlist cannot be read and no cached
// copy exists yet (a DB blip must not lock out the world; downstream
// handlers fail on their own when the DB is down). A stale cached copy,
// when one exists, keeps enforcing during a DB blip.

const db = require('../db');
const logger = require('../utils/logger');

// ISO 3166-1 alpha-2 officially assigned codes (249).
const ISO_COUNTRY_CODES = Object.freeze((
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
  'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG ' +
  'UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' '));

const ISO_CODE_LOOKUP = Object.create(null);
for (const code of ISO_COUNTRY_CODES) ISO_CODE_LOOKUP[code] = true;

// Cloudflare sends XX for unknown and T1 for Tor exit nodes; neither is a
// country an admin can open or close by code. In production both are
// blocked outright (D-2107); see classifyCountrySignal.
const UNKNOWN_CODES = { XX: true, T1: true };

// C-4: EU is not an ISO country, but some edges emit it for European
// Union addresses, so it stays manageable (openable/closable) alongside
// the ISO list. It is closed by default like every non-seeded code.
const EXTRA_EDGE_CODES = { EU: true };

function isManageableCountryCode(code) {
  return ISO_CODE_LOOKUP[code] === true || EXTRA_EDGE_CODES[code] === true;
}

function isProduction() {
  return (process.env.NODE_ENV || 'production') === 'production';
}

const CACHE_TTL_MS = 30 * 1000;
const ERROR_RETRY_MS = 5 * 1000;

// Plain-object cache (no module-scope Map/Set; see processStateRegistry).
// open: { CC: true } for currently open countries. everLoaded distinguishes
// "table read, nothing open" (block everything) from "never read" (fail open).
let cache = { open: Object.create(null), loadedAt: 0, everLoaded: false };
let loadInFlight = null;
// C-3: generation counter. invalidateCache bumps it; a load that started
// before an admin change must not re-cache the pre-change set for a fresh
// TTL when it completes after the invalidation.
let cacheGeneration = 0;
// D-2107: rate limit for the absent/invalid-header production log.
const ABSENT_LOG_INTERVAL_MS = 60 * 1000;
let absentLog = { lastAt: 0, suppressed: 0 };

let displayNames = null;
function countryName(code) {
  try {
    if (!displayNames) displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
    return displayNames.of(code) || code;
  } catch (_) {
    return code;
  }
}

// Normalize a raw country value. Returns the alpha-2 code, or null when the
// value is absent, malformed, or an unknown marker (all fail-open inputs).
function normalizeCountryCode(raw) {
  if (Array.isArray(raw)) raw = raw[0];
  const code = String(raw || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  if (UNKNOWN_CODES[code]) return null;
  return code;
}

function countryFromHeaders(req) {
  const headers = (req && req.headers) || {};
  return normalizeCountryCode(headers['cf-ipcountry']);
}

/**
 * Classify a raw CF-IPCountry value without losing why it is unusable:
 *   code    a two-letter country code to check against the allowlist
 *   tor     T1, a Tor exit node
 *   unknown XX, the edge could not determine a country
 *   absent  no header at all
 *   invalid a header value that is none of the above
 * The gate treats tor/unknown differently from absent/invalid in
 * production (D-2107), so normalizeCountryCode alone is not enough.
 */
function classifyCountrySignal(raw) {
  if (Array.isArray(raw)) raw = raw[0];
  const value = String(raw || '').trim().toUpperCase();
  if (!value) return { kind: 'absent', code: null };
  if (value === 'T1') return { kind: 'tor', code: 'T1' };
  if (value === 'XX') return { kind: 'unknown', code: 'XX' };
  if (/^[A-Z]{2}$/.test(value)) return { kind: 'code', code: value };
  return { kind: 'invalid', code: null };
}

function countrySignalFromHeaders(req) {
  const headers = (req && req.headers) || {};
  return classifyCountrySignal(headers['cf-ipcountry']);
}

// D-2107: absent/invalid header in production fails open (the flip to
// fail-closed is parked pending Emile's production header check), but
// it must never be silent: if CF-IPCountry stops reaching the app, the
// gate would otherwise do nothing for everyone with no signal. One
// structured warn per interval, with the suppressed count, so a flood
// of headerless traffic cannot flood the log either.
function logAbsentSignal(signal) {
  if (!isProduction()) return;
  const now = Date.now();
  if (now - absentLog.lastAt < ABSENT_LOG_INTERVAL_MS) {
    absentLog.suppressed += 1;
    return;
  }
  logger.warn('countryAccess: CF-IPCountry absent or invalid in production, gate failing open', {
    signal: signal.kind,
    suppressedSinceLastLog: absentLog.suppressed,
  });
  absentLog = { lastAt: now, suppressed: 0 };
}

async function loadOpenCountries() {
  const now = Date.now();
  if (cache.everLoaded && now - cache.loadedAt < CACHE_TTL_MS) return cache.open;
  if (!cache.everLoaded && cache.loadedAt && now - cache.loadedAt < ERROR_RETRY_MS) return null;
  if (loadInFlight) return loadInFlight;
  const generation = cacheGeneration;
  loadInFlight = (async () => {
    try {
      const { rows } = await db.query(
        'SELECT country_code FROM country_access WHERE is_open = TRUE'
      );
      const open = Object.create(null);
      for (const row of rows) {
        const code = normalizeCountryCode(row.country_code);
        if (code) open[code] = true;
      }
      // C-3: only cache when no admin change invalidated mid-load. A
      // stale-generation result still answers this request, and the
      // next request reloads the post-change set.
      if (generation === cacheGeneration) {
        cache = { open, loadedAt: Date.now(), everLoaded: true };
      }
      return open;
    } catch (err) {
      // Fail open only when we have never successfully read the allowlist
      // (for example before the migration has run). With a stale copy we
      // keep enforcing it rather than opening every country on a blip.
      logger.error('countryAccess: allowlist read failed', {
        error: err.message,
        enforcingStaleCache: cache.everLoaded,
      });
      if (cache.everLoaded) {
        // Keep enforcing the stale copy, but only retry the DB every
        // ERROR_RETRY_MS instead of on every request during the blip.
        if (generation === cacheGeneration) {
          cache = {
            open: cache.open,
            loadedAt: Date.now() - CACHE_TTL_MS + ERROR_RETRY_MS,
            everLoaded: true,
          };
        }
        return cache.open;
      }
      if (generation === cacheGeneration) {
        cache = { open: cache.open, loadedAt: Date.now(), everLoaded: false };
      }
      return null;
    } finally {
      loadInFlight = null;
    }
  })();
  return loadInFlight;
}

// True when the country may reach OxSteed. An unreadable allowlist (with
// no cached copy) fails open by design. Raw XX/T1 inputs follow the
// D-2107 signal rules so direct callers get the same answer as the gate.
async function isCountryOpen(code) {
  const signal = classifyCountrySignal(code);
  if (signal.kind !== 'code') return isCountrySignalOpen(signal);
  const open = await loadOpenCountries();
  if (open === null) return true;
  return open[signal.code] === true;
}

/**
 * D-2107: the gate decision for a classified CF-IPCountry signal.
 * Explicit Tor (T1) and unknown (XX) are blocked in production and pass
 * outside it. Absent/invalid passes everywhere (parked flip) with a
 * loud rate-limited production log.
 */
async function isCountrySignalOpen(signal) {
  if (!signal || signal.kind === 'absent' || signal.kind === 'invalid') {
    logAbsentSignal(signal || { kind: 'absent' });
    return true;
  }
  if (signal.kind === 'tor' || signal.kind === 'unknown') {
    return !isProduction();
  }
  return isCountryOpen(signal.code);
}

function invalidateCache() {
  cacheGeneration += 1;
  cache = { open: cache.open, loadedAt: 0, everLoaded: cache.everLoaded };
}

// Full country list for the admin page: every ISO code merged with its
// stored state (closed by default), plus any non-ISO code an admin opened
// (for example EU, which some edges emit) so it stays manageable.
async function listCountries() {
  const { rows } = await db.query(
    `SELECT ca.country_code, ca.is_open, ca.reason, ca.updated_at,
            ca.updated_by, u.first_name, u.last_name, ${contactRead.encrypted?contactRead.projectJoined(ACTOR_CONTACT):'u.email'}
       FROM country_access ca
       LEFT JOIN users u ON u.id = ca.updated_by
      ORDER BY ca.country_code`
  );
  const stored = Object.create(null);
  for (const row of rows) stored[row.country_code] = contactRead.hydrateJoined(row,ACTOR_CONTACT);

  const toEntry = (code) => {
    const row = stored[code];
    const updatedByName = row && (row.first_name || row.last_name)
      ? `${row.first_name || ''} ${row.last_name || ''}`.trim()
      : null;
    return {
      code,
      name: countryName(code),
      isOpen: row ? row.is_open === true : false,
      reason: row ? row.reason : null,
      updatedAt: row ? row.updated_at : null,
      updatedBy: row && row.updated_by
        ? { id: row.updated_by, name: updatedByName, email: row.email || null }
        : null,
    };
  };

  const countries = ISO_COUNTRY_CODES.map(toEntry);
  for (const row of rows) {
    if (!ISO_CODE_LOOKUP[row.country_code]) countries.push(toEntry(row.country_code));
  }
  countries.sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
  return countries;
}

async function listAudit(limit = 50) {
  const bounded = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
  const { rows } = await db.query(
    `SELECT a.id, a.country_code, a.action, a.previous_is_open, a.reason,
            a.actor_id, a.created_at, u.first_name, u.last_name, ${contactRead.encrypted?contactRead.projectJoined(ACTOR_CONTACT):'u.email'}
       FROM country_access_audit a
       LEFT JOIN users u ON u.id = a.actor_id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $1`,
    [bounded]
  );
  return rows.map(row=>contactRead.hydrateJoined(row,ACTOR_CONTACT)).map((row) => ({
    id: row.id,
    code: row.country_code,
    name: countryName(row.country_code),
    action: row.action,
    previousIsOpen: row.previous_is_open,
    reason: row.reason,
    actor: row.actor_id
      ? {
          id: row.actor_id,
          name: (row.first_name || row.last_name)
            ? `${row.first_name || ''} ${row.last_name || ''}`.trim()
            : null,
          email: row.email || null,
        }
      : null,
    createdAt: row.created_at,
  }));
}

// Open or close one country. The state change and its audit row commit in
// one transaction; the in-memory cache is invalidated so this process
// enforces the change immediately (other processes within the cache TTL).
async function setCountryAccess({ code, isOpen, reason, actorId }) {
  const normalized = normalizeCountryCode(code);
  if (!normalized) {
    const err = new Error('A valid two-letter country code is required.');
    err.code = 'invalid_country_code';
    err.status = 400;
    throw err;
  }
  // C-4: only ISO 3166 alpha-2 codes (plus the EU edge code) are
  // manageable. Closing a non-ISO code like UK would audit as closed
  // while Cloudflare keeps sending GB open, so refuse it honestly.
  if (!isManageableCountryCode(normalized)) {
    const hint = normalized === 'UK'
      ? ' Cloudflare reports the United Kingdom as GB.'
      : '';
    const err = new Error(`${normalized} is not an ISO 3166 country code.${hint}`);
    err.code = 'invalid_country_code';
    err.status = 400;
    throw err;
  }
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    const err = new Error('A reason is required to open or close a country.');
    err.code = 'reason_required';
    err.status = 400;
    throw err;
  }
  if (cleanReason.length > 500) {
    const err = new Error('Reason must be 500 characters or fewer.');
    err.code = 'reason_too_long';
    err.status = 400;
    throw err;
  }
  const open = isOpen === true;

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: existing } = await client.query(
      'SELECT is_open FROM country_access WHERE country_code = $1 FOR UPDATE',
      [normalized]
    );
    const previousIsOpen = existing.length ? existing[0].is_open === true : false;
    const { rows } = await client.query(
      `INSERT INTO country_access (country_code, is_open, reason, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (country_code) DO UPDATE
         SET is_open = EXCLUDED.is_open,
             reason = EXCLUDED.reason,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       RETURNING country_code, is_open, reason, updated_at, updated_by`,
      [normalized, open, cleanReason, actorId || null]
    );
    await client.query(
      `INSERT INTO country_access_audit
         (country_code, action, previous_is_open, reason, actor_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [normalized, open ? 'open' : 'close', previousIsOpen, cleanReason, actorId || null]
    );
    await client.query('COMMIT');
    invalidateCache();
    const row = rows[0];
    return {
      code: row.country_code,
      name: countryName(row.country_code),
      isOpen: row.is_open === true,
      previousIsOpen,
      reason: row.reason,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by ? { id: row.updated_by } : null,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function _resetCacheForTests() {
  cache = { open: Object.create(null), loadedAt: 0, everLoaded: false };
  loadInFlight = null;
  cacheGeneration = 0;
  absentLog = { lastAt: 0, suppressed: 0 };
}

module.exports = {
  ISO_COUNTRY_CODES,
  CACHE_TTL_MS,
  normalizeCountryCode,
  countryFromHeaders,
  classifyCountrySignal,
  countrySignalFromHeaders,
  isManageableCountryCode,
  countryName,
  isCountryOpen,
  isCountrySignalOpen,
  listCountries,
  listAudit,
  setCountryAccess,
  invalidateCache,
  _resetCacheForTests,
};
