const lastLoginIpActivation = require('../security/lastLoginIpActivation');
const lastLoginIp = require('../security/lastLoginIpEncryption');
const { userContactRead } = require('../security/userContactRead');
const { blindIndex, NORMALIZERS } = require('../utils/blindIndex');
const scopeModel = require('../services/scopeModel');
const pool = require('../db');
const { comparisonMode, linkSignalGroups, PAIRWISE_DEPRECATION } = require('../services/oneTruthPairing');
const logger = require('../utils/logger');
const AppError = require('../utils/appError');
const countriesUtil = require('../utils/countries');
const { userMatchesAnyRegion } = require('../middleware/regionAuth');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const { logAdminAction } = require('../services/auditService');
const {
  listActiveGrants,
  logOneTruthRead,
  requestInvestigationAccess,
  InvestigationAccessError,
} = require('../services/investigationAccessService');

const SUSPECT_THRESHOLD = 2;

const SIGNAL_WEIGHTS = {
  same_ip: 3,
  same_ip_hash: 2,
  same_phone: 3,
  same_name: 1,
  same_device_terms: 2,
  same_didit_hash: 4,
  same_referral: 1,
  close_created: 1,
};

function tableExistsQuery(name) {
  return `SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = $1
  ) AS exists`;
}

const schemaColumns = new Map();
async function columnExists(client, table, column) {
  const prior = schemaColumns.get(table);
  if (prior && prior.expires > Date.now()) return prior.columns.has(column);
  const { rows } = await client.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name=$1`, [table]);
  const columns = new Set(rows.map(row=>row.column_name));
  if (schemaColumns.size>=50) schemaColumns.clear();
  schemaColumns.set(table,{columns,expires:Date.now()+60000});
  return columns.has(column);
}

async function buildUserSelect(client) {
  const always = [
    'id', 'email', 'first_name', 'last_name', 'role',
    'is_active', 'is_banned', 'is_suspended',
    'created_at', 'last_login_at',
  ];
  const optional = [
    'phone', 'phone_number', 'city', 'state', 'country', 'zip_code',
    'latitude', 'longitude', 'last_login_ip', 'last_known_ip_hash',
    'terms_acceptance_ua', 'didit_identity_hash', 'referral_code',
    'referred_by', 'profile_photo_url', 'identity_verified',
    'didit_status', 'background_check_status',
  ];
  const cols = [...always];
  for (const col of optional) {
    if (col==='last_login_ip'&&lastLoginIpActivation.strictRead)continue;
    if (await columnExists(client, 'users', col)) cols.push(col);
  }
  const projection=userContactRead.encrypted ? [...cols.filter(c=>c!=='email'&&c!=='phone').map(c=>`u.${c}`), userContactRead.project(['email','phone'],'u')] : cols.map((c) => `u.${c}`);
  if(lastLoginIpActivation.strictRead)projection.push(lastLoginIp.projection());
  return projection.join(', ');
}

function parseRegionDefinition(region) {
  if (!region?.boundary_definition) return null;
  return typeof region.boundary_definition === 'string'
    ? JSON.parse(region.boundary_definition)
    : region.boundary_definition;
}

function normalizeCountryFilter(raw) {
  if (!raw) return '';
  const upper = String(raw).trim().toUpperCase();
  return countriesUtil.isValidCountry(upper) ? upper : '';
}

// P1 item 13: boundary types One Truth can actually scope to. Anything else
// (geo_radius, unknown types) is rejected with 400 instead of silently
// querying globally.
const SUPPORTED_BOUNDARY_TYPES = new Set(['country_only', 'country_region', 'city_state', 'zip_range']);

function summarizeBoundary(def) {
  if (!def?.type) return 'Custom scope';
  switch (def.type) {
    case 'country_only': {
      const list = def.countries || [];
      if (!list.length) return 'Country scope';
      return list.length <= 3 ? list.join(', ') : `${list.slice(0, 3).join(', ')} +${list.length - 3}`;
    }
    case 'country_region': {
      const list = def.entries || [];
      if (!list.length) return 'Country / region scope';
      const first = list[0];
      return `${first.country}/${first.region}${list.length > 1 ? ` +${list.length - 1}` : ''}`;
    }
    case 'city_state': {
      const list = def.entries || [];
      if (!list.length) return 'City / state scope';
      const first = list[0];
      return `${first.city}, ${first.state}${list.length > 1 ? ` +${list.length - 1}` : ''}`;
    }
    case 'zip_range':
      return `${def.ranges?.length || 0} ZIP range(s)`;
    case 'geo_radius':
      return `${def.radius_miles || 0}mi radius`;
    default:
      return def.type;
  }
}

async function getRegionScope(client, regionId) {
  if (!regionId) return { region: null, def: null, warning: null };
  const { rows } = await client.query(
    'SELECT id, name, description, boundary_definition FROM admin_regions WHERE id = $1',
    [regionId]
  );
  if (!rows.length) {
    return {
      region: null,
      def: null,
      warning: 'Selected region could not be found. Showing unscoped results.',
    };
  }
  const region = rows[0];
  const def = parseRegionDefinition(region);
  return { region, def, warning: null };
}

function buildBoundaryClause(def, fields, startIndex) {
  if (!def?.type) return { clause: '', params: [], nextIndex: startIndex, unsupported: false };

  const params = [];
  const fragments = [];
  let idx = startIndex;
  let unsupported = false;

  if (def.type === 'country_only') {
    if (!fields.country) unsupported = true;
    else if (Array.isArray(def.countries) && def.countries.length) {
      const normalized = def.countries
        .map((country) => normalizeCountryFilter(country))
        .filter(Boolean);
      if (normalized.length) {
        fragments.push(`UPPER(COALESCE(${fields.country}, '')) = ANY($${idx}::text[])`);
        params.push(normalized);
        idx += 1;
      }
    }
  } else if (def.type === 'country_region') {
    if (!fields.country || !fields.state) unsupported = true;
    else if (Array.isArray(def.entries) && def.entries.length) {
      for (const entry of def.entries) {
        const country = normalizeCountryFilter(entry?.country);
        const region = String(entry?.region || '').trim();
        if (!country || !region) continue;
        fragments.push(
          `(UPPER(COALESCE(${fields.country}, '')) = $${idx} AND UPPER(COALESCE(${fields.state}, '')) = UPPER($${idx + 1}))`
        );
        params.push(country, region);
        idx += 2;
      }
    }
  } else if (def.type === 'city_state') {
    if (!fields.city || !fields.state) unsupported = true;
    else if (Array.isArray(def.entries) && def.entries.length) {
      for (const entry of def.entries) {
        const city = String(entry?.city || '').trim();
        const state = String(entry?.state || '').trim();
        if (!city || !state) continue;
        fragments.push(
          `(LOWER(COALESCE(${fields.city}, '')) = LOWER($${idx}) AND UPPER(COALESCE(${fields.state}, '')) = UPPER($${idx + 1}))`
        );
        params.push(city, state);
        idx += 2;
      }
    }
  } else if (def.type === 'zip_range') {
    if (!fields.zip) unsupported = true;
    else if (Array.isArray(def.ranges) && def.ranges.length) {
      for (const range of def.ranges) {
        if (!Number.isFinite(range?.start) || !Number.isFinite(range?.end)) continue;
        // C7 (D-1017, P3-5): compare the digit string as BIGINT with a
        // length guard. A long digit string overflows 32-bit INTEGER and
        // errors the whole query; zip digits are at most a handful long.
        fragments.push(
          `(NULLIF(regexp_replace(COALESCE(${fields.zip}, ''), '\\D', '', 'g'), '') IS NOT NULL AND LENGTH(regexp_replace(COALESCE(${fields.zip}, ''), '\\D', '', 'g')) BETWEEN 1 AND 18 AND CAST(regexp_replace(COALESCE(${fields.zip}, ''), '\\D', '', 'g') AS BIGINT) BETWEEN $${idx} AND $${idx + 1})`
        );
        params.push(range.start, range.end);
        idx += 2;
      }
    }
  } else if (def.type === 'geo_radius') {
    unsupported = true;
  } else {
    unsupported = true;
  }

  if (!fragments.length) {
    return { clause: '', params, nextIndex: idx, unsupported };
  }

  return {
    clause: `(${fragments.join(' OR ')})`,
    params,
    nextIndex: idx,
    unsupported,
  };
}

function combineClauses(parts) {
  const clean = parts.filter(Boolean);
  if (!clean.length) return '';
  return clean.length === 1 ? clean[0] : `(${clean.join(' OR ')})`;
}

// ── P1 item 11: purpose-trail helpers ─────────────────────────────────────

// Fields treated as sensitive on One Truth list reads. Named in the per-read
// audit entry; masked for delegated analysts (super-admins keep full values,
// matching pre-existing behavior).
const SENSITIVE_LIST_FIELDS = [
  'email', 'phone', 'phone_number', 'last_login_ip', 'last_known_ip_hash',
  'didit_identity_hash', 'terms_acceptance_ua',
];

// Email-audit batch A6 (D-1005): analysts see masked emails too (first
// character + domain; the local part stays hidden).
function maskEmailAddress(email) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at <= 0) return value ? '[redacted]' : null;
  return `${value[0]}***@${value.slice(at + 1)}`;
}

// A6: every masked field collapses distinct raw values onto one identical
// placeholder string ('***.***.***.***', '[redacted]'). Those placeholders
// must NEVER be compared for equality: two different IPs, user agents, or
// Didit hashes all read as a "match". Match flags come from
// evidenceMatchesFor below, which compares raw values server-side.
function maskPII(users) {
  return users.map((u) => ({
    ...u,
    email: u.email ? maskEmailAddress(u.email) : null,
    phone: u.phone ? `***${String(u.phone).slice(-4)}` : null,
    phone_number: u.phone_number ? `***${String(u.phone_number).slice(-4)}` : null,
    last_login_ip: u.last_login_ip ? '***.***.***.***' : null,
    last_known_ip_hash: u.last_known_ip_hash ? '[redacted]' : null,
    didit_identity_hash: u.didit_identity_hash ? '[redacted]' : null,
    terms_acceptance_ua: u.terms_acceptance_ua ? '[redacted]' : null,
  }));
}

// C3 (D-1018, P2-2): "verified" is not identity_verified alone. A user
// counts as verified when the identity check passed, Didit verified them,
// or their background check passed. The stats count, the queue badge, the
// drawer evidence row, and the A6 evidence match all use this one
// definition.
function isVerifiedUser(user) {
  if (!user) return false;
  return Boolean(user.identity_verified)
    || user.didit_status === 'verified'
    || user.background_check_status === 'passed';
}

// A6: per-row evidence match flags computed from RAW values, before any
// masking. The drawer renders these flags instead of comparing the
// displayed (possibly masked) strings. Didit matches only when both
// hashes are present AND equal: two users who merely both completed Didit
// are not a match. Identity matches only when both are verified: two
// unverified users are not evidence of duplication. The rest keep the
// drawer's equal-display semantics, now on raw values.
function evidenceMatchesFor(userA, userB) {
  const nameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
  const locationOf = (u) => [u.city, u.state, u.country].filter(Boolean).join(', ').trim();
  const digitsOf = (v) => String(v || '').replace(/\D/g, '');
  const dayOf = (v) => {
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  };
  const nameA = nameOf(userA);
  const nameB = nameOf(userB);
  const emailA = String(userA.email || '').toLowerCase();
  const emailB = String(userB.email || '').toLowerCase();
  const phoneA = digitsOf(userA.phone || userA.phone_number);
  const phoneB = digitsOf(userB.phone || userB.phone_number);
  const ipA = userA.last_login_ip || null;
  const ipB = userB.last_login_ip || null;
  const uaA = userA.terms_acceptance_ua || null;
  const uaB = userB.terms_acceptance_ua || null;
  const diditA = userA.didit_identity_hash || null;
  const diditB = userB.didit_identity_hash || null;
  const referralA = userA.referral_code || userA.referred_by || null;
  const referralB = userB.referral_code || userB.referred_by || null;
  const locationA = locationOf(userA);
  const locationB = locationOf(userB);
  const businessesA = Number(userA.businesses?.length ?? userA.business_count ?? 0);
  const businessesB = Number(userB.businesses?.length ?? userB.business_count ?? 0);
  const jobsA = `${userA.ops?.jobsPosted || 0} / ${userA.ops?.jobsWorked || 0}`;
  const jobsB = `${userB.ops?.jobsPosted || 0} / ${userB.ops?.jobsWorked || 0}`;
  return {
    adminOneTruthEvidenceName: Boolean(nameA && nameB && nameA.toLowerCase() === nameB.toLowerCase()),
    adminOneTruthEvidenceEmail: Boolean(emailA && emailB && emailA === emailB),
    adminOneTruthEvidencePhone: Boolean(phoneA && phoneB && phoneA === phoneB),
    adminOneTruthEvidenceLastIp: Boolean(ipA && ipB && ipA === ipB),
    adminOneTruthEvidenceDevice: Boolean(uaA && uaB && uaA === uaB),
    adminOneTruthEvidenceIdentity: Boolean(isVerifiedUser(userA) && isVerifiedUser(userB)),
    adminOneTruthEvidenceDidit: Boolean(diditA && diditB && diditA === diditB),
    adminOneTruthEvidenceReferral: Boolean(referralA && referralB && String(referralA).toLowerCase() === String(referralB).toLowerCase()),
    adminOneTruthEvidenceCreated: Boolean(dayOf(userA.created_at) && dayOf(userA.created_at) === dayOf(userB.created_at)),
    // C2 (D-1019, P2-5): shared Credit identifiers, from the summaries.
    adminOneTruthEvidenceCreditAccount: Boolean(creditSharedFor(userA, userB)?.sharedAccount),
    adminOneTruthEvidenceCreditCard: Boolean((creditSharedFor(userA, userB)?.sharedCardLast4s || []).length > 0),
    adminOneTruthEvidenceLocation: Boolean(locationA && locationB && locationA.toLowerCase() === locationB.toLowerCase()),
    adminOneTruthEvidenceBusinesses: businessesA === businessesB,
    adminOneTruthEvidenceJobs: jobsA === jobsB,
  };
}

// Delegated analysts only ever see rows for user ids inside their active
// grants (req.oneTruthScopeIds; null = super-admin, unscoped). The clause
// builder now lives in the shared scope model (scope report Area 4).
const withAnalystScope = scopeModel.appendAnalystUserScope;

// P1 item 13: operational errors (e.g. unsupported region types) must
// surface their real status instead of collapsing into a 500.
function sendOneTruthError(res, err, fallbackMessage) {
  logger.error('oneTruth error', { message: err.message, stack: err.stack, code: err.code });
  const status = Number(err.statusCode || err.status) || 500;
  if (status >= 500) {
    return res.status(500).json({ error: fallbackMessage });
  }
  return res.status(status).json({ error: err.message, code: err.code || 'one_truth_error' });
}

// ── P1 item 12.4: suspect-pair review helpers ─────────────────────────────

const PAIR_REVIEW_STATUSES = ['reviewed', 'confirmed', 'dismissed'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Deterministic pair key: the two user ids sorted, joined with ':'.
// Matches the one_truth_pair_reviews primary key (migration 722).
function pairKeyFor(idA, idB) {
  // C7 (D-1017, P3-2): lowercase before sorting. Postgres UUIDs are
  // normally lowercase, but the UUID regex accepts mixed case, and a
  // case-sensitive sort would order the same two ids differently from the
  // user_a_id < user_b_id check on the UUID-typed columns.
  const [a, b] = [String(idA).toLowerCase(), String(idB).toLowerCase()].sort();
  return `${a}:${b}`;
}

// C7 (D-1017, P3-8): 'reviewed' is a triage mark, not a verdict. A pair
// is undecided (still open work) while it has no review or its review is
// 'reviewed'; only 'confirmed' and 'dismissed' decide it.
function isUndecidedReview(review) {
  return !review || review.status === 'reviewed';
}

function earliestOf(a, b) {
  const da = a ? new Date(a) : null;
  const db = b ? new Date(b) : null;
  if (da && !Number.isNaN(da.getTime()) && db && !Number.isNaN(db.getTime())) {
    return da <= db ? a : b;
  }
  return a || b || null;
}

// Account-creation cohort for the suspect queue cohort filter (YYYY-MM).
function cohortOf(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function getPairReviews(client, pairKeys) {
  const map = new Map();
  if (!pairKeys.length) return map;
  const { rows: existsRows } = await client.query(
    tableExistsQuery('one_truth_pair_reviews'),
    ['one_truth_pair_reviews']
  );
  if (!existsRows[0]?.exists) return map;
  const { rows } = await client.query(
    `SELECT pair_key, status, reviewed_by, notes, updated_at
     FROM one_truth_pair_reviews
     WHERE pair_key = ANY($1)`,
    [pairKeys]
  );
  for (const row of rows) map.set(row.pair_key, row);
  // B7 (D-1014): attach two-admin vote counts. A pair with one confirm
  // vote is pending, not confirmed; the review row stays 'reviewed' until
  // the second distinct admin votes.
  const { rows: confirmExists } = await client.query(
    tableExistsQuery('one_truth_pair_confirmations'),
    ['one_truth_pair_confirmations']
  );
  if (confirmExists[0]?.exists) {
    const { rows: votes } = await client.query(
      `SELECT pair_key, action, COUNT(DISTINCT admin_id)::int AS n
         FROM one_truth_pair_confirmations
        WHERE pair_key = ANY($1)
        GROUP BY pair_key, action`,
      [pairKeys]
    );
    for (const v of votes) {
      const review = map.get(v.pair_key);
      if (!review) continue;
      review.confirmations = review.confirmations || { confirm: 0, dismiss: 0 };
      review.confirmations[v.action] = v.n;
    }
    for (const review of map.values()) {
      review.confirmations = review.confirmations || { confirm: 0, dismiss: 0 };
      review.pendingConfirmation =
        (review.status !== 'confirmed' && review.confirmations.confirm === 1)
        || (review.status === 'confirmed' && review.confirmations.dismiss === 1);
    }
  }
  return map;
}

// P1 item 12.1: fraud-case pipeline rollups. Platform-wide (fraud cases are
// platform records, not region-scoped); analyst reads are limited to cases
// whose subject is inside their grant scope.
async function getFraudCaseStats(client, scopeIds) {
  const empty = { open: 0, investigating: 0, resolved: 0, dismissed: 0, total: 0, bySource: [] };
  const { rows: existsRows } = await client.query(tableExistsQuery('fraud_cases'), ['fraud_cases']);
  if (!existsRows[0]?.exists) return empty;

  const params = [];
  let subjectFilter = '';
  if (scopeIds) {
    subjectFilter = `WHERE subject_type = 'user' AND subject_id = ANY($1)`;
    params.push(scopeIds);
  } else {
    subjectFilter = `WHERE subject_type = 'user'`;
  }
  const { rows } = await client.query(
    `SELECT status, COUNT(*)::int AS count FROM fraud_cases ${subjectFilter} GROUP BY status`,
    params
  );
  const stats = { ...empty };
  for (const row of rows) {
    if (row.status in stats) stats[row.status] = row.count;
    stats.total += row.count;
  }
  const { rows: srcRows } = await client.query(
    `SELECT source, COUNT(*)::int AS count FROM fraud_cases ${subjectFilter} GROUP BY source ORDER BY count DESC`,
    params
  );
  stats.bySource = srcRows;
  return stats;
}

function buildUserScopeClause(filters, startIndex) {
  const clauses = [];
  const params = [];
  let idx = startIndex;
  const warnings = [];

  if (filters.country) {
    clauses.push(
      `(UPPER(COALESCE(u.country, '')) = $${idx} OR EXISTS (
        SELECT 1
        FROM businesses b_scope
        WHERE b_scope.user_id = u.id
          AND b_scope.deleted_at IS NULL
          AND UPPER(COALESCE(b_scope.address_country, '')) = $${idx}
      ))`
    );
    params.push(filters.country);
    idx += 1;
  }

  if (filters.regionDef) {
    const userBoundary = buildBoundaryClause(filters.regionDef, {
      country: 'u.country',
      state: 'u.state',
      city: 'u.city',
      zip: 'u.zip_code',
    }, idx);
    idx = userBoundary.nextIndex;

    const businessBoundary = buildBoundaryClause(filters.regionDef, {
      country: 'b_scope.address_country',
      state: 'b_scope.address_state',
      city: 'b_scope.address_city',
      zip: 'b_scope.address_zip',
    }, idx);
    idx = businessBoundary.nextIndex;

    const regionClause = combineClauses([
      userBoundary.clause,
      businessBoundary.clause
        ? `EXISTS (
          SELECT 1
          FROM businesses b_scope
          WHERE b_scope.user_id = u.id
            AND b_scope.deleted_at IS NULL
            AND ${businessBoundary.clause}
        )`
        : '',
    ]);

    params.push(...userBoundary.params, ...businessBoundary.params);

    if (regionClause) clauses.push(regionClause);
    const regionUnusable =
      (userBoundary.unsupported && businessBoundary.unsupported) ||
      (filters.regionDef?.type && !regionClause);
    if (regionUnusable) {
      // P1 item 13: never silently widen scope. A selected-but-unusable
      // region type (geo_radius, unknown types, or a definition with no
      // usable entries) must fail loudly instead of querying everything
      // while the UI shows a region name.
      throw new AppError(
        `Region type "${filters.regionDef.type}" is not supported for One Truth scoping.`,
        400,
        'unsupported_region'
      );
    }
  }

  return { clause: clauses.join(' AND '), params, nextIndex: idx, warnings };
}

function buildEntityScopeClause(filters, fields, startIndex) {
  const clauses = [];
  const params = [];
  let idx = startIndex;
  const warnings = [];

  if (filters.country && fields.country) {
    clauses.push(`UPPER(COALESCE(${fields.country}, '')) = $${idx}`);
    params.push(filters.country);
    idx += 1;
  }

  if (filters.regionDef) {
    const boundary = buildBoundaryClause(filters.regionDef, fields, idx);
    idx = boundary.nextIndex;
    params.push(...boundary.params);
    if (boundary.clause) clauses.push(boundary.clause);
    if (boundary.unsupported) {
      // Audit fix: reject instead of silently going global. A warning is not
      // enough; the UI would show a region name while querying everything.
      throw new AppError(
        `Region type "${filters.regionDef.type}" is not supported for One Truth scoping.`,
        400,
        'unsupported_region'
      );
    }
  }

  return { clause: clauses.join(' AND '), params, nextIndex: idx, warnings };
}

async function resolveScope(client, req) {
  const country = normalizeCountryFilter(req.query.country);
  const { region, def, warning } = await getRegionScope(client, req.query.regionId);
  const warnings = warning ? [warning] : [];
  return {
    country,
    region,
    regionDef: def,
    warnings,
  };
}

function formatScopeMeta(scope) {
  return {
    selectedCountry: scope.country || null,
    selectedRegionId: scope.region?.id || null,
    selectedRegionName: scope.region?.name || null,
    selectedRegionBoundaryType: scope.regionDef?.type || null,
    selectedRegionCoverage: summarizeBoundary(scope.regionDef),
    warnings: Array.from(new Set(scope.warnings || [])),
  };
}

async function getCountryOptions(client) {
  const parts = [];

  if (await columnExists(client, 'users', 'country')) {
    parts.push(`SELECT DISTINCT UPPER(country) AS country_code FROM users WHERE deleted_at IS NULL AND country IS NOT NULL AND TRIM(country) <> ''`);
  }
  if (await columnExists(client, 'businesses', 'address_country')) {
    parts.push(`SELECT DISTINCT UPPER(address_country) AS country_code FROM businesses WHERE deleted_at IS NULL AND address_country IS NOT NULL AND TRIM(address_country) <> ''`);
  }
  if (await columnExists(client, 'jobs', 'location_country')) {
    parts.push(`SELECT DISTINCT UPPER(location_country) AS country_code FROM jobs WHERE location_country IS NOT NULL AND TRIM(location_country) <> ''`);
  }

  if (!parts.length) return [];

  const { rows } = await client.query(
    `${parts.join(' UNION ')} ORDER BY country_code ASC`
  );

  return rows
    .map((row) => row.country_code)
    .filter((code) => countriesUtil.isValidCountry(code))
    .map((code) => ({ code, name: countriesUtil.getCountryName(code) }));
}

async function getRegionOptions(client) {
  const { rows } = await client.query(
    `SELECT id, name, description, boundary_definition
     FROM admin_regions
     ORDER BY name ASC`
  );

  return rows.map((row) => {
    const def = parseRegionDefinition(row);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      boundaryType: def?.type || null,
      coverageLabel: summarizeBoundary(def),
      // P1 item 13: lets the UI flag region types One Truth cannot scope
      // before the request fails loudly with 400 unsupported_region.
      supported: def?.type ? SUPPORTED_BOUNDARY_TYPES.has(def.type) : false,
    };
  });
}

async function attachBusinesses(client, users) {
  if (!users.length) return users;
  const userIds = users.map((user) => user.id);
  const { rows: businesses } = await client.query(
    `SELECT b.id, b.user_id, b.business_name, b.is_active, b.is_primary,
            b.address_city, b.address_state, b.address_country, b.industry_category,
            b.created_at, b.deleted_at
     FROM businesses b
     WHERE b.user_id = ANY($1)
       AND b.deleted_at IS NULL
     ORDER BY b.created_at ASC`,
    [userIds]
  );

  const byUser = new Map();
  for (const business of businesses) {
    if (!byUser.has(business.user_id)) byUser.set(business.user_id, []);
    byUser.get(business.user_id).push(business);
  }

  return users.map((user) => ({
    ...user,
    businesses: byUser.get(user.id) || [],
  }));
}

async function attachOperationalCounts(client, users) {
  if (!users.length) return users;
  const userIds = users.map((user) => user.id);
  const zeroOps = () => ({
    jobsPosted: 0,
    jobsWorked: 0,
    supportTickets: 0,
    orders: 0,
    toolsListed: 0,
    paymentsSent: 0,
    paymentsReceived: 0,
    consultingSessions: 0,
  });
  const opsMap = new Map(userIds.map((id) => [id, zeroOps()]));

  const queries = [];

  const addGroupedCount = async (table, sql, key) => {
    const { rows: existsRows } = await client.query(tableExistsQuery(table), [table]);
    if (!existsRows[0]?.exists) return;
    queries.push(client.query(sql, [userIds]).then(({ rows }) => ({ rows, key })));
  };

  await addGroupedCount(
    'jobs',
    `SELECT client_id AS user_id, COUNT(*)::int AS count
     FROM jobs
     WHERE client_id = ANY($1)
     GROUP BY client_id`,
    'jobsPosted'
  );

  await addGroupedCount(
    'jobs',
    `SELECT assigned_helper_id AS user_id, COUNT(*)::int AS count
     FROM jobs
     WHERE assigned_helper_id = ANY($1)
     GROUP BY assigned_helper_id`,
    'jobsWorked'
  );

  await addGroupedCount(
    'support_tickets',
    `SELECT customer_id AS user_id, COUNT(*)::int AS count
     FROM support_conversations
     WHERE customer_id = ANY($1)
     GROUP BY customer_id`,
    'supportTickets'
  );

  await addGroupedCount(
    'marketplace_orders',
    `SELECT customer_id AS user_id, COUNT(*)::int AS count
     FROM marketplace_orders
     WHERE customer_id = ANY($1)
     GROUP BY customer_id`,
    'orders'
  );

  await addGroupedCount(
    'tool_rentals',
    `SELECT user_id, COUNT(*)::int AS count
     FROM tool_rentals
     WHERE user_id = ANY($1)
     GROUP BY user_id`,
    'toolsListed'
  );

  await addGroupedCount(
    'payments',
    `SELECT payer_id AS user_id, COUNT(*)::int AS count
     FROM payments
     WHERE payer_id = ANY($1)
     GROUP BY payer_id`,
    'paymentsSent'
  );

  await addGroupedCount(
    'payments',
    `SELECT payee_id AS user_id, COUNT(*)::int AS count
     FROM payments
     WHERE payee_id = ANY($1)
     GROUP BY payee_id`,
    'paymentsReceived'
  );

  await addGroupedCount(
    'consulting_sessions',
    `SELECT user_id, COUNT(*)::int AS count
     FROM consulting_sessions
     WHERE user_id = ANY($1)
     GROUP BY user_id`,
    'consultingSessions'
  );
  // C3 (D-1018, P2-11): sessions where the user is the consultant.
  await addGroupedCount(
    'consulting_sessions',
    `SELECT consultant_assigned_id AS user_id, COUNT(*)::int AS count
     FROM consulting_sessions
     WHERE consultant_assigned_id = ANY($1)
     GROUP BY consultant_assigned_id`,
    'consultingSessionsAsConsultant'
  );

  const results = await Promise.all(queries);
  for (const result of results) {
    for (const row of result.rows) {
      if (!opsMap.has(row.user_id)) continue;
      opsMap.get(row.user_id)[result.key] = parseInt(row.count, 10) || 0;
    }
  }

  return users.map((user) => {
    const ops = opsMap.get(user.id) || zeroOps();
    // C3 (D-1018, P2-11): the drawer total is client sessions plus
    // sessions the user consulted on.
    const consultingSessions = (ops.consultingSessions || 0) + (ops.consultingSessionsAsConsultant || 0);
    const { consultingSessionsAsConsultant: _consultantSide, ...rest } = ops;
    return {
      ...user,
      // Every id is seeded above; never fall back to another user's counts.
      ops: { ...rest, consultingSessions },
    };
  });
}

// C2 (D-1019, P2-5): OxSteed Credit summary per user. Only summary
// figures and last-4 identifiers: no full account or card number ever
// leaves the server on this endpoint. Each query is guarded by
// tableExistsQuery so a database predating a Credit table still serves.
async function attachCreditSummary(client, users) {
  if (!users.length) return users;
  const userIds = users.map((user) => user.id);
  const zeroCredit = () => ({
    hasAccount: false,
    accounts: [],
    cards: 0,
    activeCards: 0,
    cardLast4s: [],
    activeHolds: 0,
    activeHoldCents: 0,
    cashouts: 0,
    openCashouts: 0,
    openDisputes: 0,
    sanctionsHits: 0,
  });
  const creditMap = new Map(userIds.map((id) => [id, zeroCredit()]));

  if ((await client.query(tableExistsQuery('oxsteed_credit_accounts'), ['oxsteed_credit_accounts'])).rows[0]?.exists) {
    const { rows } = await client.query(
      `SELECT id, customer_id, account_number, balance_cents, reserved_cents, status, currency_code
       FROM oxsteed_credit_accounts
       WHERE customer_id = ANY($1) AND account_type = 'customer_wallet'`,
      [userIds],
    );
    for (const row of rows) {
      const entry = creditMap.get(row.customer_id);
      if (!entry) continue;
      entry.hasAccount = true;
      entry.accounts.push({
        accountId: row.id,
        accountNumberLast4: row.account_number ? String(row.account_number).slice(-4) : null,
        balanceCents: Number(row.balance_cents) || 0,
        reservedCents: Number(row.reserved_cents) || 0,
        status: row.status,
        currencyCode: row.currency_code,
      });
    }
  }

  if ((await client.query(tableExistsQuery('oxsteed_credit_cards'), ['oxsteed_credit_cards'])).rows[0]?.exists) {
    const { rows } = await client.query(
      `SELECT customer_id, credential_last4, status
       FROM oxsteed_credit_cards WHERE customer_id = ANY($1)`,
      [userIds],
    );
    for (const row of rows) {
      const entry = creditMap.get(row.customer_id);
      if (!entry) continue;
      entry.cards += 1;
      if (row.status === 'active') entry.activeCards += 1;
      if (row.credential_last4) entry.cardLast4s.push(String(row.credential_last4));
    }
  }

  if ((await client.query(tableExistsQuery('oxsteed_credit_holds'), ['oxsteed_credit_holds'])).rows[0]?.exists) {
    const { rows } = await client.query(
      `SELECT customer_id, amount_cents, status
       FROM oxsteed_credit_holds WHERE customer_id = ANY($1)`,
      [userIds],
    );
    for (const row of rows) {
      const entry = creditMap.get(row.customer_id);
      if (!entry || row.status !== 'active') continue;
      entry.activeHolds += 1;
      entry.activeHoldCents += Number(row.amount_cents) || 0;
    }
  }

  if ((await client.query(tableExistsQuery('credit_cashout_requests'), ['credit_cashout_requests'])).rows[0]?.exists) {
    const { rows } = await client.query(
      `SELECT user_id, status FROM credit_cashout_requests WHERE user_id = ANY($1)`,
      [userIds],
    );
    for (const row of rows) {
      const entry = creditMap.get(row.user_id);
      if (!entry) continue;
      entry.cashouts += 1;
      if (['requested', 'held_for_review', 'submitting', 'submitted'].includes(row.status)) entry.openCashouts += 1;
    }
  }

  if ((await client.query(tableExistsQuery('credit_cashout_disputes'), ['credit_cashout_disputes'])).rows[0]?.exists) {
    const { rows } = await client.query(
      `SELECT user_id, status FROM credit_cashout_disputes WHERE user_id = ANY($1)`,
      [userIds],
    );
    for (const row of rows) {
      const entry = creditMap.get(row.user_id);
      if (!entry || row.status !== 'open') continue;
      entry.openDisputes += 1;
    }
  }

  if ((await client.query(tableExistsQuery('credit_sanctions_screening_requests'), ['credit_sanctions_screening_requests'])).rows[0]?.exists) {
    const { rows } = await client.query(
      `SELECT subject_id, outcome FROM credit_sanctions_screening_requests
       WHERE subject_type = 'customer' AND subject_id = ANY($1::text[])`,
      [userIds.map(String)],
    );
    for (const row of rows) {
      const entry = creditMap.get(row.subject_id);
      if (!entry || row.outcome !== 'hit') continue;
      entry.sanctionsHits += 1;
    }
  }

  return users.map((user) => ({
    ...user,
    credit: creditMap.get(user.id) || zeroCredit(),
  }));
}

// C2 (D-1019, P2-5): what the two accounts share on the Credit rail.
// A shared account id or card last-4 is the strongest duplicate signal
// Credit can give; both-sanctioned / both-disputed / both-held are
// corroborating, not conclusive on their own.
function creditSharedFor(userA, userB) {
  const a = userA.credit;
  const b = userB.credit;
  if (!a || !b) return null;
  const aAccountIds = new Set((a.accounts || []).map((x) => x.accountId));
  const sharedAccount = (b.accounts || []).some((x) => aAccountIds.has(x.accountId));
  const aLast4 = new Set(a.cardLast4s || []);
  const sharedCardLast4s = (b.cardLast4s || []).filter((last4) => aLast4.has(last4));
  return {
    sharedAccount,
    sharedCardLast4s,
    bothSanctioned: (a.sanctionsHits || 0) > 0 && (b.sanctionsHits || 0) > 0,
    bothDisputed: (a.openDisputes || 0) > 0 && (b.openDisputes || 0) > 0,
    bothHeld: (a.activeHolds || 0) > 0 && (b.activeHolds || 0) > 0,
  };
}

async function enrichUsers(client, users) {
  const withBusinesses = await attachBusinesses(client, users);
  const withOps = await attachOperationalCounts(client, withBusinesses);
  const withCredit = await attachCreditSummary(client, withOps);
  return withCredit.map((user) => ({ ...user, verified: isVerifiedUser(user) }));
}

/**
 * Build suspect links from indexed GROUP BY ... HAVING COUNT(*) > 1 queries.
 * Finding the groups is O(n) in the database. Decision 10: by default each
 * member is compared to one reference (the group's earliest account), so a
 * group of k users yields k-1 links. `mode: 'pairwise'` keeps the deprecated
 * k(k-1)/2 shape for one release. See services/oneTruthPairing.js.
 */
/**
 * Email-audit batch B1 (D-1008) + B2 (D-1009): discover every declared
 * duplicate signal, not just phone and IP.
 *
 * - same_phone: digits only, on COALESCE(phone_number, phone) (B2), so
 *   '+1 555-123-4567' and '15551234567' group together; fewer than 7
 *   digits is not a phone.
 * - same_ip: last login IP, as before.
 * - same_ip_hash: last_known_ip_hash.
 * - same_name: lowercased, trimmed first + last name.
 * - same_device_terms: the terms-acceptance user agent string.
 * - same_didit_hash: the verified Didit person behind the account,
 *   from identity_verifications rows (provider 'didit'), per decision 8.
 *   The group key is person_public_id: two accounts whose Didit checks
 *   resolved to the same person share it. The hash columns cannot group:
 *   users.didit_identity_hash and identity_verifications
 *   .provider_identity_hash both carry unique partial indexes, so two
 *   users can never share either value.
 * - same_referral: the same referrer (referred_by).
 * - close_created: accounts created on the same calendar day.
 * Staff accounts never reach here: both callers scope to non-admin
 * users (decision 8). Pairing merges all signals for one pair into a
 * single scored card (services/oneTruthPairing.js).
 */
// Bounded keyset batches inside the caller's repeatable-read snapshot.
// Scope is the same existing analyst/geography predicate as every other
// signal. Store only keyed digit-group labels and user IDs/timestamps;
// never store raw or decrypted phone values in the grouping map/result.
async function strictPhoneGroups(client, whereFragment, params) {
  const byKey = new Map();
  const size=1000;let after=null;
  for (;;) {
    const {rows}=await client.query(
      `SELECT u.id,u.created_at,u.phone_number,${userContactRead.project(['phone'],'u')}
        FROM users u WHERE (${whereFragment})
          AND ($${params.length+1}::uuid IS NULL OR u.id > $${params.length+1}::uuid)
          AND (u.phone_number IS NOT NULL OR u.phone_encrypted IS NOT NULL OR u.phone_blind_index IS NOT NULL)
        ORDER BY u.id LIMIT $${params.length+2}`,[...params,after,size]);
    for(const row of rows){
      const phone=row.phone_number ?? userContactRead.hydrate(row,['phone']).phone;
      const digits=String(phone || '').replace(/[^0-9]/g,'');
      if(digits.length<7)continue;
      const key=blindIndex('contact-phone','generic','one-truth-digit-group:'+digits);
      const group=byKey.get(key)||[];
      group.push({id:row.id,created_at:row.created_at});
      byKey.set(key,group);
    }
    if(rows.length<size)break;
    after=rows.at(-1).id;
  }
  return [...byKey.values()].filter(group=>group.length>1).map(group=>{
    group.sort((a,b)=>(a.created_at==null ? Infinity : +new Date(a.created_at))-(b.created_at==null ? Infinity : +new Date(b.created_at)) || String(a.id).localeCompare(String(b.id)));
    return {user_ids:group.map(x=>x.id)};
  });
}
async function discoverSignalGroups(client, whereFragment, params) {
  const groups = [];
  const pushGroups = (rows, signalType, label) => {
    for (const g of rows) {
      groups.push({ signalType, label, weight: SIGNAL_WEIGHTS[signalType], userIds: g.user_ids });
    }
  };

  const phoneGroups = userContactRead.encrypted ? await strictPhoneGroups(client,whereFragment,params) : (await client.query(
    `SELECT regexp_replace(COALESCE(u.phone_number, u.phone), '\\D', '', 'g') AS digits,
            array_agg(u.id ORDER BY u.created_at ASC NULLS LAST, u.id) AS user_ids
     FROM users u WHERE ${whereFragment}
       AND COALESCE(u.phone_number, u.phone) IS NOT NULL
       AND regexp_replace(COALESCE(u.phone_number, u.phone), '\\D', '', 'g') != ''
     GROUP BY digits HAVING COUNT(*) > 1 AND LENGTH(regexp_replace(COALESCE(u.phone_number, u.phone), '\\D', '', 'g')) >= 7`,
    params
  )).rows;
  pushGroups(phoneGroups, 'same_phone', 'Same phone number');

  const ipGroups = lastLoginIpActivation.strictRead ? await lastLoginIp.strictGroups(client,whereFragment,params) : (await client.query(
    `SELECT u.last_login_ip, array_agg(u.id ORDER BY u.created_at ASC NULLS LAST, u.id) AS user_ids
     FROM users u WHERE ${whereFragment} AND u.last_login_ip IS NOT NULL
     GROUP BY u.last_login_ip HAVING COUNT(*) > 1`,
    params
  )).rows;
  pushGroups(ipGroups, 'same_ip', 'Same last login IP');

  const { rows: ipHashGroups } = await client.query(
    `SELECT u.last_known_ip_hash, array_agg(u.id ORDER BY u.created_at ASC NULLS LAST, u.id) AS user_ids
     FROM users u WHERE ${whereFragment} AND u.last_known_ip_hash IS NOT NULL AND u.last_known_ip_hash != ''
     GROUP BY u.last_known_ip_hash HAVING COUNT(*) > 1`,
    params
  );
  pushGroups(ipHashGroups, 'same_ip_hash', 'Same IP hash');

  const { rows: nameGroups } = await client.query(
    `SELECT LOWER(TRIM(u.first_name)) || '|' || LOWER(TRIM(u.last_name)) AS name_key,
            array_agg(u.id ORDER BY u.created_at ASC NULLS LAST, u.id) AS user_ids
     FROM users u WHERE ${whereFragment}
       AND u.first_name IS NOT NULL AND TRIM(u.first_name) != ''
       AND u.last_name IS NOT NULL AND TRIM(u.last_name) != ''
     GROUP BY name_key HAVING COUNT(*) > 1`,
    params
  );
  pushGroups(nameGroups, 'same_name', 'Same name');

  const { rows: deviceGroups } = await client.query(
    `SELECT u.terms_acceptance_ua, array_agg(u.id ORDER BY u.created_at ASC NULLS LAST, u.id) AS user_ids
     FROM users u WHERE ${whereFragment} AND u.terms_acceptance_ua IS NOT NULL AND u.terms_acceptance_ua != ''
     GROUP BY u.terms_acceptance_ua HAVING COUNT(*) > 1`,
    params
  );
  pushGroups(deviceGroups, 'same_device_terms', 'Same device terms');

  const { rows: diditGroups } = await client.query(
    `SELECT person_public_id, array_agg(user_id ORDER BY created_at ASC NULLS LAST, user_id) AS user_ids
     FROM (SELECT DISTINCT iv.person_public_id, u.id AS user_id, u.created_at
           FROM users u JOIN identity_verifications iv ON iv.user_id = u.id
           WHERE ${whereFragment} AND iv.provider = 'didit'
             AND iv.person_public_id IS NOT NULL AND iv.person_public_id != '') sub
     GROUP BY person_public_id HAVING COUNT(*) > 1`,
    params
  );
  pushGroups(diditGroups, 'same_didit_hash', 'Same Didit identity');

  const { rows: referralGroups } = await client.query(
    `SELECT u.referred_by, array_agg(u.id ORDER BY u.created_at ASC NULLS LAST, u.id) AS user_ids
     FROM users u WHERE ${whereFragment} AND u.referred_by IS NOT NULL
     GROUP BY u.referred_by HAVING COUNT(*) > 1`,
    params
  );
  pushGroups(referralGroups, 'same_referral', 'Same referrer');

  const { rows: createdGroups } = await client.query(
    `SELECT DATE(u.created_at) AS created_day, array_agg(u.id ORDER BY u.created_at ASC NULLS LAST, u.id) AS user_ids
     FROM users u WHERE ${whereFragment} AND u.created_at IS NOT NULL
     GROUP BY created_day HAVING COUNT(*) > 1`,
    params
  );
  pushGroups(createdGroups, 'close_created', 'Created the same day');

  return groups;
}

async function buildSuspectPairsIndexed(client, userIds, { mode = 'linear', withGroups = false } = {}) {
  if (!userIds.length) return withGroups ? { pairs: [], groups: [] } : [];
  let groups;
  if(lastLoginIpActivation.strictRead){
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try{groups=await discoverSignalGroups(client,'u.id = ANY($1)',[userIds]);await client.query('COMMIT');}
    catch(err){await client.query('ROLLBACK').catch(()=>{});throw err;}
  }else groups = await discoverSignalGroups(client, 'u.id = ANY($1)', [userIds]);

  // Same bound as the scoped suspect-list path below: without maxPairs,
  // pairs across many small groups are unbounded even in linear mode,
  // and pairwise mode multiplies within every group. The pairwise shape
  // itself stays until its stated one-release deprecation window ends;
  // the cap is what bounds it meanwhile.
  const linked = linkSignalGroups(groups, mode, { maxPairs: oneTruthMaxPairs() });
  return withGroups ? linked : linked.pairs;
}

/**
 * One Truth scale redesign (Q3): the 5,000-row cap is retired, not widened.
 *
 * The old path fetched up to 5,000 user rows and passed their ids as
 * `id = ANY($1)` arrays into the group queries: coverage silently stopped
 * at the newest 5,000 users, and the id arrays themselves grow linearly
 * with the user base (110KB for 5,000 ids; ~132MB at six million, before
 * Postgres even starts). The scoped path instead runs the same two indexed
 * GROUP BY ... HAVING COUNT(*) > 1 queries directly over the scoped user
 * set, with the scope conditions inline. Group discovery is O(scoped users)
 * in the database, no user rows are materialized, and no id array is
 * passed. Pairing stays linear (decision 10), so pairs are O(users in
 * duplicate groups) and the response still paginates.
 *
 * The remaining bound is on materialized pairs, not on coverage: if the
 * pair count would exceed ONE_TRUTH_MAX_PAIRS (default 100,000, ~44MB of
 * pair objects at the measured ~0.44KB each), pairing aborts with a 413
 * asking the analyst to refine scope. That is an explicit refusal, not a
 * silent truncation: every scope under the limit is evaluated completely.
 */
function oneTruthMaxPairs() {
  const raw = parseInt(process.env.ONE_TRUTH_MAX_PAIRS, 10);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return 100000;
}

// Shared scope conditions for suspect discovery (alias `u`), identical to
// the conditions listSuspects and getStats previously built inline.
function buildSuspectScopeWhere(scope, analystIds) {
  const conditions = [`u.deleted_at IS NULL`, `u.role NOT IN ('admin','super_admin')`];
  const params = [];
  let idx = 1;
  const scopeClause = buildUserScopeClause(scope, idx);
  idx = scopeClause.nextIndex;
  params.push(...scopeClause.params);
  if (scopeClause.clause) conditions.push(scopeClause.clause);
  withAnalystScope(conditions, params, 'u.id', analystIds);
  return { where: conditions.join(' AND '), params, warnings: scopeClause.warnings };
}

async function buildSuspectPairsScoped(client, scope, analystIds, { mode = 'linear', withGroups = false } = {}) {
  const { where, params } = buildSuspectScopeWhere(scope, analystIds);
  let groups;
  if (userContactRead.encrypted || lastLoginIpActivation.strictRead) {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try { groups=await discoverSignalGroups(client,where,params); await client.query('COMMIT'); }
    catch(err){await client.query('ROLLBACK').catch(()=>{});throw err;}
  } else groups = await discoverSignalGroups(client, where, params);

  const linked = linkSignalGroups(groups, mode, { maxPairs: oneTruthMaxPairs() });
  return withGroups ? linked : linked.pairs;
}

async function countScopedUsers(client, scope, analystIds) {
  const { where, params } = buildSuspectScopeWhere(scope, analystIds);
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS count FROM users u WHERE ${where}`,
    params
  );
  return rows[0]?.count || 0;
}

async function countUsersWithMultipleBusinesses(client, scope, scopeIds) {
  const base = [`u.deleted_at IS NULL`, `u.role NOT IN ('admin', 'super_admin')`];
  const params = [];
  let idx = 1;
  const scopeClause = buildUserScopeClause(scope, idx);
  idx = scopeClause.nextIndex;
  params.push(...scopeClause.params);
  scope.warnings.push(...scopeClause.warnings);
  if (scopeClause.clause) base.push(scopeClause.clause);
  // P1 item 11/12.2: delegated analysts only count users inside their grant scope.
  withAnalystScope(base, params, 'u.id', scopeIds);

  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS count
     FROM users u
     WHERE ${base.join(' AND ')}
       AND (SELECT COUNT(*) FROM businesses b WHERE b.user_id = u.id AND b.deleted_at IS NULL) > 1`,
    params
  );
  return rows[0]?.count || 0;
}

/**
 * GET /admin/one-truth/grants/mine
 *
 * C6 (D-1022, P2-13): the sidebar shows One Truth only to super-admins
 * and to analysts holding at least one active investigation grant. The
 * count is the nav signal; the page itself stays reachable by URL and
 * offers the access-request form to analysts without a grant.
 */
exports.getMyGrants = async (req, res) => {
  try {
    const grants = await listActiveGrants(req.user.id);
    res.json({ active: grants.length });
  } catch (err) {
    sendOneTruthError(res, err, 'Failed to load investigation grants');
  }
};

exports.getFilters = async (req, res) => {
  const client = await pool.connect();
  try {
    const [countries, regions] = await Promise.all([
      getCountryOptions(client),
      getRegionOptions(client),
    ]);
    // C5 (D-1021, P2-10): the filters read is audit-logged like every
    // other One Truth read (aggregate-level; no per-user PII here).
    await logOneTruthRead({
      readerAdminId: req.user.id,
      grants: req.oneTruthGrants,
      endpoint: 'one_truth_filters',
      resultCount: countries.length + regions.length,
      sensitiveFields: [],
      piiMasked: false,
      req,
    });
    res.json({ countries, regions });
  } catch (err) {
    logger.error('oneTruth.getFilters error', { message: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to load One Truth filters' });
  } finally {
    client.release();
  }
};

exports.listUsers = async (req, res) => {
  const client = await pool.connect();
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;
    const search = (req.query.search || '').trim();

    const scope = await resolveScope(client, req);
    const userSelect = await buildUserSelect(client);

    const conditions = [`u.deleted_at IS NULL`, `u.role NOT IN ('admin','super_admin')`];
    const params = [];
    let idx = 1;

    if (search) {
      // C7 (D-1017, P3-4): search also matches phone (display text or
      // digits), the exact user id, and the Didit identity hash
      // (users.didit_identity_hash or an identity_verifications row).
      const searchClauses = [`u.first_name ILIKE $${idx}`,`u.last_name ILIKE $${idx}`,`(u.first_name || ' ' || u.last_name) ILIKE $${idx}`];
      if(!userContactRead.encrypted)searchClauses.push(`u.email ILIKE $${idx}`,`u.phone ILIKE $${idx}`,`u.phone_number ILIKE $${idx}`);
      params.push(`%${search}%`);idx++;
      const searchDigits=search.replace(/[^0-9]/g,'');
      if(userContactRead.encrypted){
        const exact=userContactRead.exactSearch(search,{alias:'u',param:idx});
        searchClauses.push(...exact.clauses);params.push(...exact.params);idx+=exact.params.length;
        if(/^\+?[0-9(). -]+$/.test(search)&&searchDigits.length>=7&&searchDigits.length<=15){
          searchClauses.push(`regexp_replace(COALESCE(u.phone_number,''),'[^0-9]','','g')=$${idx}`);
          params.push(searchDigits);idx++;
        }
      }else if(searchDigits.length>=7){
        searchClauses.push(`regexp_replace(COALESCE(u.phone, ''), '\\D', '', 'g') LIKE $${idx}`);
        searchClauses.push(`regexp_replace(COALESCE(u.phone_number, ''), '\\D', '', 'g') LIKE $${idx}`);
        params.push(`%${searchDigits}%`);idx++;
      }
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search)) {
        searchClauses.push(`u.id = $${idx}`);
        params.push(search.toLowerCase());
        idx += 1;
      }
      searchClauses.push(`u.didit_identity_hash ILIKE $${idx}`);
      searchClauses.push(`EXISTS (SELECT 1 FROM identity_verifications iv WHERE iv.user_id = u.id AND (iv.provider_identity_hash ILIKE $${idx} OR iv.person_public_id ILIKE $${idx}))`);
      params.push(`%${search}%`);
      idx += 1;
      conditions.push(`(${searchClauses.join('\n        OR ')})`);
    }

    const scopeClause = buildUserScopeClause(scope, idx);
    idx = scopeClause.nextIndex;
    params.push(...scopeClause.params);
    scope.warnings.push(...scopeClause.warnings);
    if (scopeClause.clause) conditions.push(scopeClause.clause);

    // P1 item 11/12.2: delegated analysts only see users inside their grant scope.
    withAnalystScope(conditions, params, 'u.id', req.oneTruthScopeIds);
    idx=params.length+1;

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const countResult = await client.query(
      `SELECT COUNT(*)::int AS count FROM users u ${whereClause}`,
      params
    );
    const total = countResult.rows[0]?.count || 0;

    const { rows } = await client.query(
      `SELECT ${userSelect},
              (SELECT COUNT(*) FROM businesses b WHERE b.user_id = u.id AND b.deleted_at IS NULL) AS business_count
       FROM users u
       ${lastLoginIpActivation.strictRead?lastLoginIp.strictJoin:''}
       ${whereClause}
       ORDER BY u.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );

    const users = await enrichUsers(client, lastLoginIp.hydrateDisplays(rows.map(row=>userContactRead.hydrate(row,['email','phone']))));

    // P1 item 11: analysts get PII-masked rows; every list read is
    // audit-logged with purpose + approver + the sensitive fields served.
    const isAnalyst = Array.isArray(req.oneTruthGrants) && req.oneTruthGrants.length > 0;
    const visibleUsers = isAnalyst ? maskPII(users) : users;
    await logOneTruthRead({
      readerAdminId: req.user.id,
      grants: req.oneTruthGrants,
      endpoint: 'one_truth_list_users',
      resultCount: visibleUsers.length,
      sensitiveFields: SENSITIVE_LIST_FIELDS,
      piiMasked: isAnalyst,
      req,
    });

    res.json({
      users: visibleUsers,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      scope: formatScopeMeta(scope),
    });
  } catch (err) {
    sendOneTruthError(res, err, 'Failed to load users');
  } finally {
    client.release();
  }
};

exports.listSuspects = async (req, res) => {
  const client = await pool.connect();
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;

    const scope = await resolveScope(client, req);
    const userSelect = await buildUserSelect(client);
    const comparison = comparisonMode(req.query.comparison);
    // Q3: scoped discovery evaluates every in-scope user. No 5,000-row cap
    // and no id-array round trip; scope-clause warnings still surface.
    const { warnings: scopeWarnings } = buildSuspectScopeWhere(scope, req.oneTruthScopeIds);
    scope.warnings.push(...scopeWarnings);
    const linked = await buildSuspectPairsScoped(client, scope, req.oneTruthScopeIds, { mode: comparison, withGroups: true });
    const linkedIds = new Set(linked.pairs.flatMap(pair=>[pair.userA.id,pair.userB.id]));
    // Cohorts need only created_at, fetched once for linked users. Full
    // enrichment (businesses, operational counts) is deferred until after
    // filtering + pagination, so only displayed users pay for it.
    let createdAtById = new Map();
    if (linkedIds.size) {
      const { rows: createdRows } = await client.query(
        `SELECT id, created_at FROM users WHERE id = ANY($1)`,
        [[...linkedIds]]
      );
      createdAtById = new Map(createdRows.map((row) => [row.id, row.created_at]));
    }

    // P1 item 12.4: deterministic pair keys + persistent review state.
    const pairKeys = linked.pairs.map((pair) => pairKeyFor(pair.userA.id, pair.userB.id));
    const reviews = await getPairReviews(client, pairKeys);
    const isAnalyst = Array.isArray(req.oneTruthGrants) && req.oneTruthGrants.length > 0;
    let pairs = linked.pairs.map((pair) => {
      const pairKey = pairKeyFor(pair.userA.id, pair.userB.id);
      return {
        ...pair,
        id: pairKey,
        pairKey,
        review: reviews.get(pairKey) || null,
        // C7 (D-1017, P3-7): the pair's cohort is the earlier of the two
        // accounts' creation months, not user A alone.
        cohort: cohortOf(earliestOf(createdAtById.get(pair.userA.id), createdAtById.get(pair.userB.id))),
      };
    });

    // Stable filter options, computed before filtering.
    const filterMeta = {
      signalTypes: [...new Set(pairs.flatMap((p) => p.signals.map((s) => s.type)))].sort(),
      cohorts: [...new Set(pairs.map((p) => p.cohort).filter(Boolean))].sort().reverse(),
      reviewStatuses: ['open', ...PAIR_REVIEW_STATUSES],
    };

    // P1 item 12.4: suspect queue ops filters (signal, score range,
    // reviewed status, cohort). Applied in-memory before pagination.
    const signalFilter = String(req.query.signal || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    const minScore = req.query.minScore !== undefined && req.query.minScore !== ''
      ? Number(req.query.minScore) : null;
    const maxScore = req.query.maxScore !== undefined && req.query.maxScore !== ''
      ? Number(req.query.maxScore) : null;
    const reviewedFilter = String(req.query.reviewed || 'all').trim().toLowerCase();
    const cohortFilter = String(req.query.cohort || '').trim();
    const isOpenPair = (p) => isUndecidedReview(p.review);

    pairs = pairs.filter((pair) => {
      if (signalFilter.length && !pair.signals.some((s) => signalFilter.includes(s.type))) return false;
      if (Number.isFinite(minScore) && pair.score < minScore) return false;
      if (Number.isFinite(maxScore) && pair.score > maxScore) return false;
      if (reviewedFilter === 'open' && !isOpenPair(pair)) return false;
      if (PAIR_REVIEW_STATUSES.includes(reviewedFilter) && pair.review?.status !== reviewedFilter) return false;
      if (cohortFilter && pair.cohort !== cohortFilter) return false;
      return true;
    });

    const total = pairs.length;
    const paged = pairs.slice(offset, offset + limit);

    // Deferred enrichment: only displayed users get businesses + counts.
    const pagedIds = [...new Set(paged.flatMap((pair) => [pair.userA.id, pair.userB.id]))];
    let userMap = new Map();
    if (pagedIds.length) {
      const strictScope=lastLoginIpActivation.strictRead?buildSuspectScopeWhere(scope,req.oneTruthScopeIds):null;
      const { rows: userRows } = strictScope?await client.query(
        `SELECT ${userSelect} FROM users u ${lastLoginIp.strictJoin}
         WHERE (${strictScope.where}) AND u.id = ANY($${strictScope.params.length+1}::uuid[])`,
        [...strictScope.params,pagedIds]
      ):await client.query(
        `SELECT ${userSelect} FROM users u WHERE u.id = ANY($1)`,
        [pagedIds]
      );
      // Never silently emit a partial pair or an out-of-scope display if
      // account eligibility changed since scoped group discovery.
      if(strictScope&&userRows.length!==pagedIds.length)throw new Error('Last login IP encryption unavailable');
      const enrichedUsers = await enrichUsers(client, lastLoginIp.hydrateDisplays(userRows.map(row=>userContactRead.hydrate(row,['email','phone']))));
      userMap = new Map(enrichedUsers.map((user) => [user.id, user]));
    }
    const pagedPairs = paged.map((pair) => {
      const userA = userMap.get(pair.userA.id) || pair.userA;
      const userB = userMap.get(pair.userB.id) || pair.userB;
      // A6: match flags from raw values, computed before masking, so the
      // drawer never compares two identical placeholders (or two
      // "Present" labels) and calls them a match.
      const evidenceMatches = evidenceMatchesFor(userA, userB);
      return {
        ...pair,
        evidenceMatches,
        creditShared: creditSharedFor(userA, userB),
        userA: isAnalyst ? maskPII([userA])[0] : userA,
        userB: isAnalyst ? maskPII([userB])[0] : userB,
      };
    });

    // P1 item 11: every suspect-queue read is audit-logged with purpose +
    // approver + the sensitive fields served.
    await logOneTruthRead({
      readerAdminId: req.user.id,
      grants: req.oneTruthGrants,
      endpoint: 'one_truth_list_suspects',
      resultCount: paged.length,
      sensitiveFields: SENSITIVE_LIST_FIELDS,
      piiMasked: isAnalyst,
      req,
    });

    if (comparison === 'pairwise') {
      // Decision 10: kept for one release only.
      res.set('Deprecation', 'true');
      res.set('Warning', `299 - "${PAIRWISE_DEPRECATION.message}"`);
    }
    res.json({
      pairs: pagedPairs,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      comparison,
      groupCount: linked.groups.length,
      ...(comparison === 'pairwise' ? { deprecation: PAIRWISE_DEPRECATION } : {}),
      scope: formatScopeMeta(scope),
      filterMeta,
      filters: {
        signal: signalFilter,
        minScore: Number.isFinite(minScore) ? minScore : null,
        maxScore: Number.isFinite(maxScore) ? maxScore : null,
        reviewed: reviewedFilter,
        cohort: cohortFilter || null,
      },
    });
  } catch (err) {
    sendOneTruthError(res, err, 'Failed to run duplicate detection');
  } finally {
    client.release();
  }
};

exports.getStats = async (req, res) => {
  const client = await pool.connect();
  try {
    const scope = await resolveScope(client, req);
    // P1 item 11/12.2: null for super-admins (unscoped); delegated analysts
    // are limited to the union of their active grants' scope_user_ids.
    const analystIds = req.oneTruthScopeIds || null;
    const response = {
      ...formatScopeMeta(scope),
      usersWithMultipleBusinesses: 0,
      flaggedPairs: 0,
      totalUsers: 0,
      inactiveUsers: 0,
      bannedUsers: 0,
      totalBusinesses: 0,
      inactiveBusinesses: 0,
      sections: {
        people: {},
        commerce: {},
        marketplace: {},
        support: {},
        rentals: {},
        consulting: {},
        money: {},
        credit: {},
      },
      coverage: null,
    };

    const userScope = buildUserScopeClause(scope, 1);
    scope.warnings.push(...userScope.warnings);
    const userWhereParts = [
      `u.deleted_at IS NULL`,
      `u.role NOT IN ('admin','super_admin')`,
      userScope.clause,
    ].filter(Boolean);
    const userParams = [...userScope.params];
    withAnalystScope(userWhereParts, userParams, 'u.id', analystIds);

    const { rows: userRows } = await client.query(
      `SELECT COUNT(*)::int AS total_users,
              SUM(CASE WHEN u.is_active = false THEN 1 ELSE 0 END)::int AS inactive_users,
              SUM(CASE WHEN u.is_banned = true THEN 1 ELSE 0 END)::int AS banned_users,
              SUM(CASE WHEN COALESCE(u.identity_verified, false) = true OR u.didit_status = 'verified' OR u.background_check_status = 'passed' THEN 1 ELSE 0 END)::int AS verified_users
       FROM users u
       WHERE ${userWhereParts.join(' AND ')}`,
      userParams
    );

    response.totalUsers = userRows[0]?.total_users || 0;
    response.inactiveUsers = userRows[0]?.inactive_users || 0;
    response.bannedUsers = userRows[0]?.banned_users || 0;
    response.sections.people = {
      totalUsers: response.totalUsers,
      activeUsers: Math.max(response.totalUsers - response.inactiveUsers, 0),
      inactiveUsers: response.inactiveUsers,
      bannedUsers: response.bannedUsers,
      verifiedUsers: userRows[0]?.verified_users || 0,
    };

    const businessScope = buildEntityScopeClause(scope, {
      country: 'b.address_country',
      state: 'b.address_state',
      city: 'b.address_city',
      zip: 'b.address_zip',
    }, 1);
    scope.warnings.push(...businessScope.warnings);
    const businessWhereParts = [
      `b.deleted_at IS NULL`,
      businessScope.clause,
    ].filter(Boolean);
    const businessParams = [...businessScope.params];
    withAnalystScope(businessWhereParts, businessParams, 'b.user_id', analystIds);

    const { rows: businessRows } = await client.query(
      `SELECT COUNT(*)::int AS total_businesses,
              SUM(CASE WHEN b.is_active = false THEN 1 ELSE 0 END)::int AS inactive_businesses,
              SUM(CASE WHEN b.is_active = true THEN 1 ELSE 0 END)::int AS active_businesses
       FROM businesses b
       WHERE ${businessWhereParts.join(' AND ')}`,
      businessParams
    );

    response.totalBusinesses = businessRows[0]?.total_businesses || 0;
    response.inactiveBusinesses = businessRows[0]?.inactive_businesses || 0;
    response.usersWithMultipleBusinesses = await countUsersWithMultipleBusinesses(client, scope, analystIds);
    response.sections.people.totalBusinesses = response.totalBusinesses;
    response.sections.people.activeBusinesses = businessRows[0]?.active_businesses || 0;
    response.sections.people.inactiveBusinesses = response.inactiveBusinesses;
    response.sections.people.usersWithMultipleBusinesses = response.usersWithMultipleBusinesses;

    if ((await client.query(tableExistsQuery('jobs'), ['jobs'])).rows[0]?.exists) {
      const jobScope = buildEntityScopeClause(scope, {
        country: 'j.location_country',
        state: 'j.location_state',
        city: 'j.location_city',
        zip: 'j.location_zip',
      }, 1);
      scope.warnings.push(...jobScope.warnings);
      const jobWhereParts = [jobScope.clause].filter(Boolean);
      const jobParams = [...jobScope.params];
      withAnalystScope(jobWhereParts, jobParams, ['j.client_id', 'j.assigned_helper_id'], analystIds);
      const jobWhere = jobWhereParts.length ? `WHERE ${jobWhereParts.join(' AND ')}` : '';
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS total_jobs,
                COUNT(*) FILTER (WHERE status IN ('published', 'matched', 'negotiating', 'accepted'))::int AS open_jobs,
                COUNT(*) FILTER (WHERE status = 'in_progress')::int AS active_jobs,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_jobs,
                COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_jobs
         FROM jobs j
         ${jobWhere}`,
        jobParams
      );
      response.sections.marketplace = {
        totalJobs: rows[0]?.total_jobs || 0,
        openJobs: rows[0]?.open_jobs || 0,
        activeJobs: rows[0]?.active_jobs || 0,
        completedJobs: rows[0]?.completed_jobs || 0,
        cancelledJobs: rows[0]?.cancelled_jobs || 0,
      };
    }

    if ((await client.query(tableExistsQuery('support_conversations'), ['support_conversations'])).rows[0]?.exists) {
      const supportScope = buildEntityScopeClause(scope, {
        country: 'u.country',
        state: 'u.state',
        city: 'u.city',
        zip: 'u.zip_code',
      }, 1);
      scope.warnings.push(...supportScope.warnings);
      const supportWhereParts = [`1 = 1`];
      const supportParams = [...supportScope.params];
      if (supportScope.clause) supportWhereParts.push(`(${supportScope.clause})`);
      withAnalystScope(supportWhereParts, supportParams, 'st.customer_id', analystIds);
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS total_tickets,
                COUNT(*) FILTER (WHERE st.status IN ('open', 'in_progress', 'waiting_for_customer'))::int AS open_tickets,
                COUNT(*) FILTER (WHERE st.priority IN ('high', 'urgent'))::int AS escalated_tickets
         FROM support_conversations st
         LEFT JOIN users u ON u.id = st.customer_id
         WHERE ${supportWhereParts.join(' AND ')}`,
        supportParams
      );
      response.sections.support = {
        totalTickets: rows[0]?.total_tickets || 0,
        openTickets: rows[0]?.open_tickets || 0,
        escalatedTickets: rows[0]?.escalated_tickets || 0,
      };
    }

    if ((await client.query(tableExistsQuery('tool_rentals'), ['tool_rentals'])).rows[0]?.exists) {
      const rentalScope = buildEntityScopeClause(scope, {
        country: 'u.country',
        state: 'tr.location_state',
        city: 'tr.location_city',
        zip: 'u.zip_code',
      }, 1);
      scope.warnings.push(...rentalScope.warnings);
      const rentalWhereParts = [rentalScope.clause].filter(Boolean);
      const rentalParams = [...rentalScope.params];
      withAnalystScope(rentalWhereParts, rentalParams, 'tr.user_id', analystIds);
      const rentalWhere = rentalWhereParts.length ? `WHERE ${rentalWhereParts.join(' AND ')}` : '';
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS total_listings,
                COUNT(*) FILTER (WHERE tr.is_available = true)::int AS available_listings
         FROM tool_rentals tr
         LEFT JOIN users u ON u.id = tr.user_id
         ${rentalWhere}`,
        rentalParams
      );

      let activeBookings = 0;
      if ((await client.query(tableExistsQuery('tool_rentals_bookings'), ['tool_rentals_bookings'])).rows[0]?.exists) {
        const bookingWhereParts = [`tb.status IN ('pending', 'invoice_sent', 'payment_confirmed')`];
        const bookingParams = [];
        if (rentalScope.clause) {
          // Rebuild the rental scope params for this query's numbering.
          const reScope = buildEntityScopeClause(scope, {
            country: 'u.country',
            state: 'tr.location_state',
            city: 'tr.location_city',
            zip: 'u.zip_code',
          }, 1);
          if (reScope.clause) bookingWhereParts.push(`(${reScope.clause})`);
          bookingParams.push(...reScope.params);
        }
        withAnalystScope(bookingWhereParts, bookingParams, 'tr.user_id', analystIds);
        const { rows: bookingRows } = await client.query(
          `SELECT COUNT(*)::int AS active_bookings
           FROM tool_rentals_bookings tb
           JOIN tool_rentals tr ON tr.id = tb.tool_id
           LEFT JOIN users u ON u.id = tr.user_id
           WHERE ${bookingWhereParts.join(' AND ')}`,
          bookingParams
        );
        activeBookings = bookingRows[0]?.active_bookings || 0;
      }

      response.sections.rentals = {
        totalListings: rows[0]?.total_listings || 0,
        availableListings: rows[0]?.available_listings || 0,
        activeBookings,
      };
    }

    if ((await client.query(tableExistsQuery('marketplace_orders'), ['marketplace_orders'])).rows[0]?.exists) {
      const orderScope = buildEntityScopeClause(scope, {
        country: `COALESCE(NULLIF(UPPER(mo.shipping_address->>'country'), ''), UPPER(u.country))`,
        state: `COALESCE(mo.shipping_address->>'state', u.state)`,
        city: `COALESCE(mo.shipping_address->>'city', u.city)`,
        zip: `COALESCE(mo.shipping_address->>'zip', u.zip_code)`,
      }, 1);
      scope.warnings.push(...orderScope.warnings);
      const orderWhereParts = [orderScope.clause].filter(Boolean);
      const orderParams = [...orderScope.params];
      withAnalystScope(orderWhereParts, orderParams, 'mo.customer_id', analystIds);
      const orderWhere = orderWhereParts.length ? `WHERE ${orderWhereParts.join(' AND ')}` : '';
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS total_orders,
                COUNT(*) FILTER (WHERE mo.status IN ('paid', 'processing', 'completed'))::int AS paid_orders
         FROM marketplace_orders mo
         LEFT JOIN users u ON u.id = mo.customer_id
         ${orderWhere}`,
        orderParams
      );
      // P1 item 14: currency-aware volume. Never sum mixed currencies under
      // one label: group by the stored currency (cents stay in cents).
      // C3 (D-1018): no migration ever added a currency column to
      // marketplace_orders (migration 129 puts currency on
      // marketplace_transactions), so the bare mo.currency reference 500d
      // getStats on every migrated database. Group by the stored currency
      // when the column exists, else report the volume as USD.
      const hasOrderCurrency = await columnExists(client, 'marketplace_orders', 'currency');
      const orderCurrencyExpr = hasOrderCurrency ? 'UPPER(mo.currency)' : `'USD'`;
      const { rows: volumeRows } = await client.query(
        `SELECT ${orderCurrencyExpr} AS currency,
                COALESCE(SUM(CASE WHEN mo.status IN ('paid', 'processing', 'completed') THEN mo.total_cents ELSE 0 END), 0)::bigint AS volume_cents
         FROM marketplace_orders mo
         LEFT JOIN users u ON u.id = mo.customer_id
         ${orderWhere}
         GROUP BY 1
         ORDER BY 1`,
        orderParams
      );
      response.sections.commerce = {
        totalOrders: rows[0]?.total_orders || 0,
        paidOrders: rows[0]?.paid_orders || 0,
        volumeByCurrency: volumeRows.map((r) => ({
          currency: r.currency,
          amountCents: parseInt(r.volume_cents, 10) || 0,
        })),
      };
    }

    if ((await client.query(tableExistsQuery('consulting_sessions'), ['consulting_sessions'])).rows[0]?.exists) {
      // C3 (D-1018, P2-11): a session counts when EITHER side is in
      // scope: the client (cs.user_id) or the consultant
      // (cs.consultant_assigned_id). The old query joined and scoped only
      // through cs.user_id, so sessions where the in-scope user was the
      // consultant were never counted.
      const consultingScopeClient = buildEntityScopeClause(scope, {
        country: 'u.country',
        state: 'u.state',
        city: 'u.city',
        zip: 'u.zip_code',
      }, 1);
      const consultingScopeConsultant = buildEntityScopeClause(scope, {
        country: 'cu.country',
        state: 'cu.state',
        city: 'cu.city',
        zip: 'cu.zip_code',
      }, consultingScopeClient.nextIndex);
      scope.warnings.push(...consultingScopeClient.warnings, ...consultingScopeConsultant.warnings);
      const consultingScopeClause = combineClauses([
        consultingScopeClient.clause,
        consultingScopeConsultant.clause,
      ]);
      const consultingWhereParts = [consultingScopeClause].filter(Boolean);
      const consultingParams = [...consultingScopeClient.params, ...consultingScopeConsultant.params];
      withAnalystScope(consultingWhereParts, consultingParams, ['cs.user_id', 'cs.consultant_assigned_id'], analystIds);
      const consultingWhere = consultingWhereParts.length ? `WHERE ${consultingWhereParts.join(' AND ')}` : '';
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS total_sessions,
                COUNT(*) FILTER (WHERE cs.status = 'scheduled')::int AS scheduled_sessions,
                COUNT(*) FILTER (WHERE cs.status = 'completed')::int AS completed_sessions
         FROM consulting_sessions cs
         LEFT JOIN users u ON u.id = cs.user_id
         LEFT JOIN users cu ON cu.id = cs.consultant_assigned_id
         ${consultingWhere}`,
        consultingParams
      );
      response.sections.consulting = {
        totalSessions: rows[0]?.total_sessions || 0,
        scheduledSessions: rows[0]?.scheduled_sessions || 0,
        completedSessions: rows[0]?.completed_sessions || 0,
      };
    }

    if ((await client.query(tableExistsQuery('payments'), ['payments'])).rows[0]?.exists) {
      const paymentScope = buildEntityScopeClause(scope, {
        country: 'payer.country',
        state: 'payer.state',
        city: 'payer.city',
        zip: 'payer.zip_code',
      }, 1);
      scope.warnings.push(...paymentScope.warnings);
      const paymentWhereParts = [paymentScope.clause].filter(Boolean);
      const paymentParams = [...paymentScope.params];
      withAnalystScope(paymentWhereParts, paymentParams, ['p.payer_id', 'p.payee_id'], analystIds);
      const paymentWhere = paymentWhereParts.length ? `WHERE ${paymentWhereParts.join(' AND ')}` : '';
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS total_payments,
                COUNT(*) FILTER (WHERE p.status IN ('pending', 'authorized'))::int AS pending_payments,
                COUNT(*) FILTER (WHERE p.status = 'captured')::int AS completed_payments
         FROM payments p
         JOIN users payer ON payer.id = p.payer_id
         ${paymentWhere}`,
        paymentParams
      );
      // P1 item 14: currency-aware volume. The old code hardcoded
      // 'USD' AS volume_currency while summing mixed rails, and read the
      // wrong result key (volume_amount vs volume_amount_dollars, so it
      // always rendered 0). Group by the stored currency instead; amounts
      // are NUMERIC major units (dollars), never mixed with cents.
      // The column default is 'usd', so a blank currency coalesces to USD.
      const { rows: volumeRows } = await client.query(
        `SELECT UPPER(COALESCE(NULLIF(TRIM(p.currency), ''), 'USD')) AS currency,
                COALESCE(SUM(CASE WHEN p.status = 'captured' THEN p.amount ELSE 0 END), 0) AS volume_amount
         FROM payments p
         JOIN users payer ON payer.id = p.payer_id
         ${paymentWhere}
         GROUP BY 1
         ORDER BY 1`,
        paymentParams
      );
      response.sections.money = {
        totalPayments: rows[0]?.total_payments || 0,
        pendingPayments: rows[0]?.pending_payments || 0,
        completedPayments: rows[0]?.completed_payments || 0,
        volumeByCurrency: volumeRows.map((r) => ({
          currency: r.currency,
          amount: Number(r.volume_amount) || 0,
        })),
      };
    }

    // C2 (D-1019, P2-5): OxSteed Credit rollup, scoped like every other
    // section: the selected country/region plus the analyst grant scope.
    // Each subquery rebuilds its scope params; the joins carry the scope
    // on the user row, mirroring the payments section.
    {
      const creditScopeFor = (customerCol) => {
        const sc = buildEntityScopeClause(scope, {
          country: 'u.country',
          state: 'u.state',
          city: 'u.city',
          zip: 'u.zip_code',
        }, 1);
        const parts = [sc.clause].filter(Boolean);
        const params = [...sc.params];
        withAnalystScope(parts, params, customerCol, analystIds);
        return { where: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
      };
      const credit = {
        totalWallets: 0,
        balanceByCurrency: [],
        activeHolds: 0,
        openCashouts: 0,
        openDisputes: 0,
        sanctionsHits: 0,
      };
      if ((await client.query(tableExistsQuery('oxsteed_credit_accounts'), ['oxsteed_credit_accounts'])).rows[0]?.exists) {
        const { where, params } = creditScopeFor('a.customer_id');
        const { rows } = await client.query(
          `SELECT COUNT(*)::int AS total_wallets
           FROM oxsteed_credit_accounts a
           JOIN users u ON u.id = a.customer_id
           ${where ? `${where} AND a.account_type = 'customer_wallet'` : `WHERE a.account_type = 'customer_wallet'`}`,
          params,
        );
        credit.totalWallets = rows[0]?.total_wallets || 0;
        const { where: balWhere, params: balParams } = creditScopeFor('a.customer_id');
        const { rows: balRows } = await client.query(
          `SELECT UPPER(a.currency_code) AS currency,
                  COALESCE(SUM(a.balance_cents), 0)::bigint AS amount_cents
           FROM oxsteed_credit_accounts a
           JOIN users u ON u.id = a.customer_id
           ${balWhere ? `${balWhere} AND a.account_type = 'customer_wallet'` : `WHERE a.account_type = 'customer_wallet'`}
           GROUP BY 1 ORDER BY 1`,
          balParams,
        );
        credit.balanceByCurrency = balRows.map((r) => ({ currency: r.currency, amountCents: Number(r.amount_cents) || 0 }));
      }
      if ((await client.query(tableExistsQuery('oxsteed_credit_holds'), ['oxsteed_credit_holds'])).rows[0]?.exists) {
        const { where, params } = creditScopeFor('h.customer_id');
        const { rows } = await client.query(
          `SELECT COUNT(*) FILTER (WHERE h.status = 'active')::int AS active_holds
           FROM oxsteed_credit_holds h
           JOIN users u ON u.id = h.customer_id
           ${where}`,
          params,
        );
        credit.activeHolds = rows[0]?.active_holds || 0;
      }
      if ((await client.query(tableExistsQuery('credit_cashout_requests'), ['credit_cashout_requests'])).rows[0]?.exists) {
        const { where, params } = creditScopeFor('r.user_id');
        const { rows } = await client.query(
          `SELECT COUNT(*) FILTER (WHERE r.status IN ('requested', 'held_for_review', 'submitting', 'submitted'))::int AS open_cashouts
           FROM credit_cashout_requests r
           JOIN users u ON u.id = r.user_id
           ${where}`,
          params,
        );
        credit.openCashouts = rows[0]?.open_cashouts || 0;
      }
      if ((await client.query(tableExistsQuery('credit_cashout_disputes'), ['credit_cashout_disputes'])).rows[0]?.exists) {
        const { where, params } = creditScopeFor('d.user_id');
        const { rows } = await client.query(
          `SELECT COUNT(*) FILTER (WHERE d.status = 'open')::int AS open_disputes
           FROM credit_cashout_disputes d
           JOIN users u ON u.id = d.user_id
           ${where}`,
          params,
        );
        credit.openDisputes = rows[0]?.open_disputes || 0;
      }
      if ((await client.query(tableExistsQuery('credit_sanctions_screening_requests'), ['credit_sanctions_screening_requests'])).rows[0]?.exists) {
        // Analyst scope runs on the joined user id: subject_id is text,
        // so a uuid[] comparison against it would error.
        const { where, params } = creditScopeFor('u.id');
        const { rows } = await client.query(
          `SELECT COUNT(*)::int AS sanctions_hits
           FROM credit_sanctions_screening_requests s
           JOIN users u ON u.id::text = s.subject_id
           ${where ? `${where} AND s.subject_type = 'customer' AND s.outcome = 'hit'` : `WHERE s.subject_type = 'customer' AND s.outcome = 'hit'`}`,
          params,
        );
        credit.sanctionsHits = rows[0]?.sanctions_hits || 0;
      }
      response.sections.credit = credit;
    }

    // Q3: scoped discovery evaluates every in-scope user. The 5,000-row cap
    // and its truncation warning are retired; evaluatedUsers is now the
    // true in-scope count (it was previously min(scoped, 5000)).
    const linkedStats = await buildSuspectPairsScoped(client, scope, analystIds, { withGroups: true });
    const evaluatedUsers = await countScopedUsers(client, scope, analystIds);
    const rawPairs = linkedStats.pairs;
    // Decision 10: linear links (each member against its group reference).
    response.flaggedPairs = rawPairs.length;
    response.flaggedGroups = linkedStats.groups.length;
    response.comparison = 'linear';
    response.warnings = Array.from(new Set(scope.warnings));

    // P1 item 12.1: coverage / pipeline watermark KPIs.
    const asOf = new Date().toISOString();
    const pairKeys = rawPairs.map((p) => pairKeyFor(p.userA.id, p.userB.id));
    const pairReviews = await getPairReviews(client, pairKeys);
    const openPairs = rawPairs.filter((p) => {
      const review = pairReviews.get(pairKeyFor(p.userA.id, p.userB.id));
      return isUndecidedReview(review);
    }).length;
    const pairReviewCounts = { reviewed: 0, confirmed: 0, dismissed: 0, total: 0 };
    {
      const { rows: existsRows } = await client.query(
        tableExistsQuery('one_truth_pair_reviews'),
        ['one_truth_pair_reviews']
      );
      if (existsRows[0]?.exists) {
        // C3 (D-1018, P2-1): count reviews only for pairs discovered in
        // the selected scope. The old query had no region filter for
        // super-admins, so a scoped view counted platform-wide reviews.
        const reviewParams = [];
        const reviewClauses = [];
        if (pairKeys.length) {
          reviewClauses.push(`pair_key = ANY($${reviewParams.length + 1})`);
          reviewParams.push(pairKeys);
        } else {
          // No pairs discovered in scope: zero reviews in scope, never a
          // platform-wide count through an empty filter.
          reviewClauses.push('FALSE');
        }
        if (analystIds) {
          reviewClauses.push(`user_a_id = ANY($${reviewParams.length + 1}) AND user_b_id = ANY($${reviewParams.length + 1})`);
          reviewParams.push(analystIds);
        }
        const reviewFilter = reviewClauses.length ? `WHERE ${reviewClauses.join(' AND ')}` : '';
        const { rows: reviewRows } = await client.query(
          `SELECT status, COUNT(*)::int AS count FROM one_truth_pair_reviews ${reviewFilter} GROUP BY status`,
          reviewParams
        );
        for (const row of reviewRows) {
          if (row.status in pairReviewCounts) pairReviewCounts[row.status] = row.count;
          pairReviewCounts.total += row.count;
        }
      }
    }
    const fraud = await getFraudCaseStats(client, analystIds);
    response.coverage = {
      evaluatedUsers: evaluatedUsers,
      unevaluatedUsers: Math.max(response.totalUsers - evaluatedUsers, 0),
      totalPairs: response.flaggedPairs,
      openPairs,
      // C3 (D-1018, P2-1): confirmed cases are the in-scope confirmed
      // pairs only. Fraud resolved stays in fraudCases (scope: 'platform');
      // summing the two mixed a scoped count with a platform-wide one.
      confirmedCases: pairReviewCounts.confirmed,
      pairReviews: pairReviewCounts,
      fraudCases: {
        open: fraud.open,
        investigating: fraud.investigating,
        resolved: fraud.resolved,
        dismissed: fraud.dismissed,
        total: fraud.total,
        // Fraud cases are platform records; they are not region-scoped.
        scope: 'platform',
      },
      sources: [
        {
          key: 'duplicate_detection',
          evaluatedUsers: evaluatedUsers,
          totalPairs: response.flaggedPairs,
          openPairs,
          asOf,
        },
        {
          key: 'fraud_cases',
          total: fraud.total,
          byStatus: {
            open: fraud.open,
            investigating: fraud.investigating,
            resolved: fraud.resolved,
            dismissed: fraud.dismissed,
          },
          bySource: fraud.bySource,
          asOf,
        },
      ],
      asOf,
    };

    // P1 item 11: per-read audit entry for the stats read (aggregate-level;
    // no per-user PII is served here).
    await logOneTruthRead({
      readerAdminId: req.user.id,
      grants: req.oneTruthGrants,
      endpoint: 'one_truth_stats',
      resultCount: response.totalUsers,
      sensitiveFields: ['aggregate_financials'],
      piiMasked: false,
      req,
    });

    res.json(response);
  } catch (err) {
    sendOneTruthError(res, err, 'Failed to load stats');
  } finally {
    client.release();
  }
};

// Test-only exports (no DB): the evidence-match and masking helpers are
// pure functions; the unit suite pins the A6 false-match fixes here.
exports._test = { maskPII, maskEmailAddress, evidenceMatchesFor, strictPhoneGroups };

/**
 * POST /admin/one-truth/access-request
 *
 * P1 item 12.5: the "request investigation access" action for non-granted
 * analysts. Any admin may file the request; the grant still starts
 * 'pending' and only the named approver (a super-admin or manage_users
 * holder, never the requester) can activate it. Emails in the scope are
 * resolved to user ids; the approver is named by email and resolved
 * server-side with a generic error so admin emails are not enumerable.
 */
exports.requestOneTruthAccess = async (req, res, next) => {
  try {
    const body = req.body || {};
    const approverEmail = String(body.approver_email || body.approverEmail || '').trim();
    const purpose = body.purpose;
    const investigationRef = body.investigation_ref || body.investigationRef;
    const expiresAt = body.expires_at || body.expiresAt;
    let scopeEntries = body.scope_user_ids || body.scopeUserIds || body.scope || [];
    if (typeof scopeEntries === 'string') scopeEntries = scopeEntries.split(/[,\n]+/);

    const ids = [];
    const emails = [];
    for (const entry of scopeEntries) {
      const s = String(entry || '').trim();
      if (!s) continue;
      if (UUID_RE.test(s)) ids.push(s);
      else if (s.includes('@')) emails.push(s.toLowerCase());
    }
    if (emails.length) {
      const { rows } = await pool.query(
        userContactRead.encrypted ? `SELECT id,${userContactRead.project(['email'])} FROM users WHERE email_blind_index = ANY($1) AND deleted_at IS NULL` : `SELECT id FROM users WHERE LOWER(email) = ANY($1) AND deleted_at IS NULL`,
        [userContactRead.encrypted ? emails.map(email=>userContactRead.emailLookup(email).params[0]) : emails]
      );
      for (const row of rows) {
        if(userContactRead.encrypted&&!emails.includes(NORMALIZERS.email(userContactRead.hydrate(row,['email']).email)))throw new Error('User contact read unavailable');
        ids.push(row.id);
      }
    }
    const scopeUserIds = [...new Set(ids)];

    if (!approverEmail) {
      return res.status(400).json({ error: 'An approver email is required.', code: 'approver_required' });
    }
    const { rows: approverRows } = await pool.query(
      `SELECT id, role${userContactRead.encrypted ? ', '+userContactRead.project(['email']) : ''} FROM users
        WHERE ${userContactRead.encrypted ? userContactRead.emailLookup(approverEmail).where : 'LOWER(email) = LOWER($1)'}
          AND role IN ('admin', 'super_admin')
          AND is_active = true
          AND deleted_at IS NULL
        LIMIT 1`,
      userContactRead.encrypted ? userContactRead.emailLookup(approverEmail).params : [approverEmail]
    );
    if (!approverRows.length) {
      return res.status(400).json({
        error: 'Approver not found or not authorized to approve investigation access.',
        code: 'approver_not_authorized',
      });
    }

    const approver=userContactRead.encrypted ? userContactRead.hydrate(approverRows[0],['email'],{matchedEmail:approverEmail}) : approverRows[0];
    if (approver.role !== 'super_admin' && !(await hasGlobalGrant(approver.id, 'manage_users'))) {
      return res.status(400).json({
        error: 'Approver not found or not authorized to approve investigation access.',
        code: 'approver_not_authorized',
      });
    }

    const grant = await requestInvestigationAccess({
      requesterId: req.user.id,
      approverId: approver.id,
      purpose,
      scopeUserIds,
      investigationRef,
      expiresAt,
      grantScope: 'fraud_analyst',
      // C5 (D-1021, P2-9): thread req so an impersonated access request is
      // stamped with the impersonator, not attributed to the victim.
      req,
    });
    return res.status(201).json({ grant });
  } catch (err) {
    if (err instanceof InvestigationAccessError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    return next(err);
  }
};

/**
 * POST /admin/one-truth/pairs/review
 *
 * P1 item 12.4: persist analyst triage of a suspect pair. Super-admins may
 * review any pair; delegated analysts only pairs inside their grant scope.
 * The write is audit-logged.
 */
exports.reviewSuspectPair = async (req, res) => {
  const client = await pool.connect();
  try {
    const { userAId, userBId, status, notes } = req.body || {};
    if (!PAIR_REVIEW_STATUSES.includes(status)) {
      return res.status(400).json({
        error: `Status must be one of: ${PAIR_REVIEW_STATUSES.join(', ')}.`,
        code: 'invalid_review_status',
      });
    }
    const aRaw = String(userAId || '');
    const bRaw = String(userBId || '');
    if (!UUID_RE.test(aRaw) || !UUID_RE.test(bRaw) || aRaw.toLowerCase() === bRaw.toLowerCase()) {
      return res.status(400).json({
        error: 'Two distinct user ids are required.',
        code: 'invalid_pair',
      });
    }
    const [a, b] = [aRaw.toLowerCase(), bRaw.toLowerCase()].sort();
    if (
      req.oneTruthScopeIds &&
      (!req.oneTruthScopeIds.includes(a) || !req.oneTruthScopeIds.includes(b))
    ) {
      return res.status(403).json({
        error: 'This pair is outside your investigation grant scope.',
        code: 'grant_scope_exceeded',
      });
    }
    const { rows: existsRows } = await client.query(
      tableExistsQuery('one_truth_pair_reviews'),
      ['one_truth_pair_reviews']
    );
    if (!existsRows[0]?.exists) {
      return res.status(503).json({
        error: 'Pair reviews are unavailable (pending migration).',
        code: 'reviews_unavailable',
      });
    }

    // B7 (D-1014): a reviewer who is one of the pair cannot review it.
    if (req.user.id === a || req.user.id === b) {
      return res.status(403).json({
        error: 'You cannot review a pair you are part of.',
        code: 'reviewer_is_subject',
      });
    }
    // B7 (D-1014): verdicts (confirm / dismiss) need notes; a bare
    // 'reviewed' triage mark does not.
    const cleanNotes = String(notes || '').trim();
    if ((status === 'confirmed' || status === 'dismissed') && cleanNotes.length < 3) {
      return res.status(400).json({
        error: 'Notes are required when confirming or dismissing a pair.',
        code: 'notes_required',
      });
    }

    const pairKey = `${a}:${b}`;
    await client.query('BEGIN');
    try {
      const { rows: currentRows } = await client.query(
        'SELECT status FROM one_truth_pair_reviews WHERE pair_key = $1',
        [pairKey]
      );
      const currentStatus = currentRows[0]?.status || null;

      // B7 (D-1014): two distinct admins must vote the same verdict before
      // it lands. A first 'confirm' vote records the vote and leaves the
      // review row at 'reviewed'; the second distinct admin's vote flips it
      // to 'confirmed' and opens (or links) a fraud case. Dismissing a
      // pair that is already 'confirmed' needs the same two votes, so one
      // admin cannot unwind a two-admin verdict alone. Any other dismiss
      // applies immediately with notes.
      const needsTwoVotes =
        status === 'confirmed' || (status === 'dismissed' && currentStatus === 'confirmed');
      let finalStatus = status;
      let confirmation = null;
      if (needsTwoVotes) {
        const action = status === 'confirmed' ? 'confirm' : 'dismiss';
        // The review row must exist before votes reference it (FK).
        await client.query(
          `INSERT INTO one_truth_pair_reviews
             (pair_key, user_a_id, user_b_id, status, reviewed_by, notes, updated_at)
           VALUES ($1, $2, $3, 'reviewed', $4, $5, NOW())
           ON CONFLICT (pair_key) DO NOTHING`,
          [pairKey, a, b, req.user.id, cleanNotes.slice(0, 2000) || null]
        );
        await client.query(
          `INSERT INTO one_truth_pair_confirmations (pair_key, admin_id, action, notes)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (pair_key, admin_id, action) DO NOTHING`,
          [pairKey, req.user.id, action, cleanNotes.slice(0, 2000)]
        );
        const { rows: voteRows } = await client.query(
          `SELECT COUNT(DISTINCT admin_id)::int AS n
             FROM one_truth_pair_confirmations
            WHERE pair_key = $1 AND action = $2`,
          [pairKey, action]
        );
        const votes = voteRows[0]?.n || 0;
        if (votes < 2) {
          finalStatus = status === 'confirmed' ? 'reviewed' : 'confirmed';
          confirmation = { action, received: votes, required: 2, pending: true };
        }
      }

      const { rows } = await client.query(
        `INSERT INTO one_truth_pair_reviews
           (pair_key, user_a_id, user_b_id, status, reviewed_by, notes, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT (pair_key) DO UPDATE SET
           status = EXCLUDED.status,
           reviewed_by = EXCLUDED.reviewed_by,
           notes = EXCLUDED.notes,
           updated_at = NOW()
         RETURNING *`,
        [pairKey, a, b, finalStatus, req.user.id, cleanNotes.slice(0, 2000) || null]
      );

      // B7 (D-1014): a newly confirmed pair opens a fraud case, or links
      // the open one for the same pair instead of duplicating it.
      let fraudCaseId = null;
      if (finalStatus === 'confirmed' && currentStatus !== 'confirmed') {
        const { rows: existingCases } = await client.query(
          `SELECT id FROM fraud_cases
            WHERE source = 'manual' AND source_ref = $1
              AND status IN ('open', 'investigating')
            ORDER BY created_at ASC LIMIT 1`,
          [pairKey]
        );
        if (existingCases[0]) {
          fraudCaseId = existingCases[0].id;
        } else {
          const { rows: voteAdmins } = await client.query(
            `SELECT DISTINCT admin_id FROM one_truth_pair_confirmations
              WHERE pair_key = $1 AND action = 'confirm'`,
            [pairKey]
          );
          const { rows: caseRows } = await client.query(
            `INSERT INTO fraud_cases
               (subject_type, subject_id, category, severity, status, source, source_ref, summary, evidence)
             VALUES ('user', $1, 'collusion', 'medium', 'open', 'manual', $2, $3, $4)
             RETURNING id`,
            [
              a,
              pairKey,
              `One Truth confirmed duplicate-account pair ${a} / ${b}`,
              JSON.stringify({
                pair_key: pairKey,
                user_a_id: a,
                user_b_id: b,
                confirmed_by: voteAdmins.map((r) => r.admin_id),
                notes: cleanNotes.slice(0, 500),
              }),
            ]
          );
          fraudCaseId = caseRows[0]?.id || null;
        }
      }
      await client.query('COMMIT');

      await logAdminAction({
        adminId: req.user.id,
        action: 'one_truth_pair_reviewed',
        targetType: 'one_truth_pair',
        targetKey: pairKey,
        description: `Marked suspect pair ${pairKey} as ${finalStatus}${confirmation?.pending ? ` (1 of 2 ${confirmation.action} votes)` : ''}`,
        after: { status: finalStatus, notes: cleanNotes.slice(0, 500) || null, confirmation, fraudCaseId },
        req,
      });
      if (fraudCaseId && currentStatus !== 'confirmed') {
        await logAdminAction({
          adminId: req.user.id,
          action: 'one_truth_fraud_case_opened',
          targetType: 'fraud_case',
          targetKey: String(fraudCaseId),
          description: `Fraud case opened for confirmed One Truth pair ${pairKey}`,
          req,
        });
      }

      return res.json({ review: rows[0], confirmation, fraudCaseId });
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    }
  } catch (err) {
    sendOneTruthError(res, err, 'Failed to save pair review');
  } finally {
    client.release();
  }
};

// Test seam (decision 10).
exports._buildSuspectPairsIndexed = buildSuspectPairsIndexed;
exports._buildSuspectPairsScoped = buildSuspectPairsScoped;
exports._countScopedUsers = countScopedUsers;
exports._oneTruthMaxPairs = oneTruthMaxPairs;
