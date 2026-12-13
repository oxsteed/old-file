'use strict';

// Item 28 (Emile, 2026-12-13): admin country block, allowlist model.
// Only countries an admin has opened are reachable; every other country is
// blocked for everyone, admins included. US and HT are seeded open by
// migration 20261213151000_country_access_allowlist.sql.
//
// Visitor country comes from the Cloudflare edge header CF-IPCountry (same
// signal siteVisitService and growth/jurisdictionSignals read). When the
// header is absent, invalid, or unknown (XX/T1) the request FAILS OPEN:
// local, dev, and direct-origin traffic has no edge header and must never
// lock out. The same fail-open applies when the allowlist cannot be read
// and no cached copy exists yet (a DB blip must not lock out the world;
// downstream handlers fail on their own when the DB is down). A stale
// cached copy, when one exists, keeps enforcing during a DB blip.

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
// country, so neither can be opened or blocked by code.
const UNKNOWN_CODES = { XX: true, T1: true };

const CACHE_TTL_MS = 30 * 1000;
const ERROR_RETRY_MS = 5 * 1000;

// Plain-object cache (no module-scope Map/Set; see processStateRegistry).
// open: { CC: true } for currently open countries. everLoaded distinguishes
// "table read, nothing open" (block everything) from "never read" (fail open).
let cache = { open: Object.create(null), loadedAt: 0, everLoaded: false };
let loadInFlight = null;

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

async function loadOpenCountries() {
  const now = Date.now();
  if (cache.everLoaded && now - cache.loadedAt < CACHE_TTL_MS) return cache.open;
  if (!cache.everLoaded && cache.loadedAt && now - cache.loadedAt < ERROR_RETRY_MS) return null;
  if (loadInFlight) return loadInFlight;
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
      cache = { open, loadedAt: Date.now(), everLoaded: true };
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
        cache = {
          open: cache.open,
          loadedAt: Date.now() - CACHE_TTL_MS + ERROR_RETRY_MS,
          everLoaded: true,
        };
        return cache.open;
      }
      cache = { open: cache.open, loadedAt: Date.now(), everLoaded: false };
      return null;
    } finally {
      loadInFlight = null;
    }
  })();
  return loadInFlight;
}

// True when the country may reach OxSteed. Unknown/absent country and an
// unreadable allowlist (with no cached copy) both fail open by design.
async function isCountryOpen(code) {
  const normalized = normalizeCountryCode(code);
  if (!normalized) return true;
  const open = await loadOpenCountries();
  if (open === null) return true;
  return open[normalized] === true;
}

function invalidateCache() {
  cache = { open: cache.open, loadedAt: 0, everLoaded: cache.everLoaded };
}

// Full country list for the admin page: every ISO code merged with its
// stored state (closed by default), plus any non-ISO code an admin opened
// (for example EU, which some edges emit) so it stays manageable.
async function listCountries() {
  const { rows } = await db.query(
    `SELECT ca.country_code, ca.is_open, ca.reason, ca.updated_at,
            ca.updated_by, u.first_name, u.last_name, u.email
       FROM country_access ca
       LEFT JOIN users u ON u.id = ca.updated_by
      ORDER BY ca.country_code`
  );
  const stored = Object.create(null);
  for (const row of rows) stored[row.country_code] = row;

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
            a.actor_id, a.created_at, u.first_name, u.last_name, u.email
       FROM country_access_audit a
       LEFT JOIN users u ON u.id = a.actor_id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $1`,
    [bounded]
  );
  return rows.map((row) => ({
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
}

module.exports = {
  ISO_COUNTRY_CODES,
  CACHE_TTL_MS,
  normalizeCountryCode,
  countryFromHeaders,
  countryName,
  isCountryOpen,
  listCountries,
  listAudit,
  setCountryAccess,
  invalidateCache,
  _resetCacheForTests,
};
