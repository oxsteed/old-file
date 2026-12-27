/**
 * Public "Discover" unified search - helpers, jobs, businesses, tools, products.
 * GET /api/discover  (no auth)
 * Saved alerts: GET/POST/DELETE /api/discover/alerts (auth)
 */

const crypto = require('crypto');
const pool = require('../db');
const logger = require('../utils/logger');
const escapeHtml = require('../utils/escapeHtml');
const { loadDigestRecipient, decideEmailDelivery, deliverDigestEmail } = require('../services/digestDelivery');
const { discoverSearchIpHash } = require('../security/discoverSearchIpHash');
const { resolvePublicDisplayName } = require('../utils/publicDisplayName');
const { publicHelperStandingPredicate } = require('./helpersController');
const accessRegistry = require('../services/access/featureRegistry');
const { sectorForResultType } = require('../services/access/sectorCatalog');
const { isPageHidden } = require('../services/pageVisibility');
const { rootSlugPath, typedProfilePath } = require('../utils/profileSlug');
const { publicToolGateSql } = require('../utils/toolRentalVisibility');
const { formatRentalMoney } = require('../utils/toolRentalCurrency');

// Page Visibility (D-1756): drop results whose detail URL is a hidden
// page. Result URLs carry no query string except tool rows
// ("/tool-rentals?openTool=..."), which is stripped before the check.
// SWEEP-1: signed-in admins see every page as normal (D-1756 model line),
// so the filter is skipped for them; the public and signed-in non-admins
// still lose hidden pages. Admin status comes from the global
// parseAuthIdentity middleware (server/index.js), the same source the SPA
// fallback uses.
function isAdminRequester(req) {
  if (req.isAdmin === true || req.isSuperAdmin === true) return true;
  const role = req.user && req.user.role;
  return role === 'admin' || role === 'super_admin';
}

async function filterHiddenPages(results, req) {
  if (req && isAdminRequester(req)) return results || [];
  const visible = [];
  for (const result of results || []) {
    const url = typeof result.url === 'string' ? result.url.split('?')[0] : null;
    if (url && (await isPageHidden(url))) continue;
    // Root slug URLs (D-2361) must not evade a hide rule placed on the
    // typed profile route: check the typed aliases too (D-2364).
    if (url && /^\/[^/]+$/.test(url) && (result.type === 'business' || result.type === 'helper')) {
      const slug = url.slice(1);
      const aliases = result.type === 'business'
        ? [`/b/${slug}`, `/businesses/public/${result.id}`]
        : [`/helpers/${slug}`];
      let hidden = false;
      for (const alias of aliases) {
        // eslint-disable-next-line no-await-in-loop
        if (await isPageHidden(alias)) { hidden = true; break; }
      }
      if (hidden) continue;
    }
    visible.push(result);
  }
  return visible;
}

/**
 * Access control center: drop results whose owning sector this person may
 * not use (a sector set to Off disappears from search for everyone; an
 * invite-only sector only for people without an invite). Fails closed: an
 * error resolving a sector drops that sector's results.
 */
async function filterBySectorAccess(results, user, previewAs) {
  const types = [...new Set((results || []).map((r) => r.type))];
  const allowed = new Map();
  await Promise.all(types.map(async (type) => {
    const sector = sectorForResultType(type);
    if (!sector) { allowed.set(type, true); return; }
    try {
      const decision = await accessRegistry.resolveSectorAccess(sector, user || null, { previewAs });
      allowed.set(type, decision.allowed);
    } catch (err) {
      logger.warn?.('[discover] sector access failed', { sector, err: err.message });
      allowed.set(type, false);
    }
  }));
  return (results || []).filter((r) => allowed.get(r.type) !== false);
}

// Related helper suggestions are public discovery results too. Check both the
// parent and each nested result against the exact same sector and page rules.
// A set of the original row references keeps children from becoming top-level
// results or changing the existing order/count/pagination.
async function visibleDiscoverResults(results, req) {
  const top = results || [];
  const candidates = top.flatMap((row) => [row, ...(Array.isArray(row.related) ? row.related : [])]);
  const allowed = new Set(await filterHiddenPages(
    await filterBySectorAccess(candidates, req?.user, req?.get?.('X-OxSteed-Preview-As') ?? null),
    req,
  ));
  return top.filter((row) => allowed.has(row)).map((row) => Array.isArray(row.related)
    ? { ...row, related: row.related.filter((child) => allowed.has(child)) }
    : row);
}

// Scheduled alerts are public customer discovery, without a staff page-hide
// exemption or an ephemeral browser preview. Use the same identity/scope for
// creating the baseline and checking later digests.
const digestRequester = (userId) => ({ user: userId ? { id: userId, role: 'customer' } : null });

const previewAsOf = (req) => (req.get ? req.get('X-OxSteed-Preview-As') : null);

const DEFAULT_RADIUS = 60;
const MAX_RADIUS = 150;
const MAX_RESULTS = 80;
const MAX_PATTERNS = 24;
const BUSINESS_CITY = "COALESCE(NULLIF(b.service_city, ''), NULLIF(b.address_city, ''), hp.service_city)";
const BUSINESS_STATE = "COALESCE(NULLIF(b.service_state, ''), NULLIF(b.address_state, ''), hp.service_state)";
const BUSINESS_LAT = 'COALESCE(b.service_lat, hp.service_lat)';
const BUSINESS_LNG = 'COALESCE(b.service_lng, hp.service_lng)';

function businessLocationFilter(query) {
  let city = typeof query.city === 'string' ? query.city.trim().toLowerCase().slice(0, 120) : '';
  let state = typeof query.state === 'string' ? query.state.trim().toLowerCase().slice(0, 120) : '';
  // D-2475: typed location text is a real filter, never silently dropped.
  // "City, ST" resolves to the city/state filter; bare text matches the
  // result locality string.
  const locationText = typeof query.location === 'string' ? query.location.trim().toLowerCase().slice(0, 120) : '';
  if (!city && locationText.includes(',')) {
    const [c, st] = locationText.split(',').map((x) => x.trim());
    if (c && st) { city = c; state = st; }
  }
  if (Boolean(city) !== Boolean(state)) throw Object.assign(new Error('Choose a city and state'), { status: 400 });
  return { city, state, locationText: city ? '' : locationText };
}

// Apply typed locality before each bounded listing query. Filtering the
// newest/ranked global subset afterward loses valid local matches. All
// user text stays in bound parameters; column expressions are static.
function localityWhere(locality, params, cityColumn, stateColumn) {
  if (locality.city) {
    params.push(locality.city, locality.state);
    return `AND LOWER(TRIM(${cityColumn})) = $${params.length - 1} AND LOWER(TRIM(${stateColumn})) = $${params.length}`;
  }
  if (locality.locationText) {
    params.push(locality.locationText);
    return `AND STRPOS(LOWER(CONCAT_WS(', ', NULLIF(TRIM(${cityColumn}), ''), NULLIF(TRIM(${stateColumn}), ''))), $${params.length}) > 0`;
  }
  return '';
}

function locationMeta(city, state) {
  return [city, state].map((part) => typeof part === 'string' ? part.trim() : '').filter(Boolean).join(', ') || null;
}

function daysSinceDate(d) {
  if (!d) return null;
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}

function relativeFreshnessKey(days) {
  if (days == null) return null;
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return 'days';
  if (days < 30) return 'weeks';
  return 'older';
}

async function logDiscoverQuery({ req, query, radius, latNum, lngNum, resultCount }) {
  try {
    const ipHash = discoverSearchIpHash(req.ip || '');
    await pool.query(
      `INSERT INTO discover_search_log (query_normalized, result_count, radius_miles, ip_hash, user_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        require('../growth/events/validate').scrubQuery(normalizeQuery(query)),
        resultCount,
        radius,
        ipHash || '',
        req.user?.id || null,
      ],
    );
  } catch (e) {
    logger.warn('[discover] analytics log skipped', { message: e.message });
  }
}

function collectMatchReasons(row) {
  const reasons = [];
  if (row.matched_skill) reasons.push('skill');
  if (row.matched_name) reasons.push('name');
  if (row.matched_profile) reasons.push('profile');
  if (row.matched_title) reasons.push('title');
  if (row.matched_description) reasons.push('description');
  if (row.matched_category) reasons.push('category');
  return [...new Set(reasons)];
}

/** Trade / category synonyms for broader matching (v1 heuristic). */
const SYNONYM_GROUPS = [
  ['plumber', 'plumbing', 'pipes', 'drain'],
  ['electric', 'electrical', 'wiring', 'outlet'],
  ['hvac', 'heating', 'cooling', 'air conditioning', 'ac repair', 'furnace'],
  ['clean', 'cleaning', 'maid', 'housekeeping'],
  ['landscape', 'landscaping', 'lawn', 'mowing'],
  ['paint', 'painting', 'painter'],
  ['roof', 'roofing', 'gutter'],
  ['move', 'moving', 'movers', 'relocation'],
  ['carpent', 'carpentry', 'woodwork', 'trim'],
  ['weld', 'welding', 'metalwork'],
  ['pest', 'exterminator', 'rodent'],
  ['pressure wash', 'power wash', 'pressure washer'],
];

function normalizeQuery(q) {
  return String(q || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

function expandSearchTerms(raw) {
  const n = normalizeQuery(raw).toLowerCase();
  if (!n) return [];
  const tokens = n.split(/[^a-z0-9+]+/).filter((t) => t.length >= 2);
  const out = new Set();
  for (const t of tokens) {
    out.add(t);
    for (const group of SYNONYM_GROUPS) {
      if (group.some((g) => t.includes(g) || g.includes(t))) {
        group.forEach((g) => out.add(g));
      }
    }
  }
  return [...out].slice(0, 12);
}

function buildPatterns(terms) {
  const pats = [];
  for (const t of terms) {
    pats.push(`%${t}%`);
    if (pats.length >= MAX_PATTERNS) break;
  }
  return pats;
}

function haversineMiles(lat1, lng1, lat2, lng2) {
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;
  const R = 3958.8;
  const r1 = (lat1 * Math.PI) / 180;
  const r2 = (lat2 * Math.PI) / 180;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(r1) * Math.cos(r2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function fingerprintForResults(results) {
  const sig = results
    .map((r) => `${r.type}:${r.id}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(sig).digest('hex');
}

function alertFingerprint(userId, query, radius, lat, lng) {
  const base = [
    userId,
    normalizeQuery(query).toLowerCase(),
    String(radius),
    lat != null ? Number(lat).toFixed(4) : '',
    lng != null ? Number(lng).toFixed(4) : '',
  ].join('|');
  return crypto.createHash('sha256').update(base).digest('hex');
}

/**
 * Run unified discover search. Returns { results: DiscoverResult[] }.
 */

// F-19: saved-search digest HTML. Every value is escaped; result URLs must
// be app-relative paths ("/..."), anything else is dropped to plain text.
function digestHtml(alert, results) {
  const base = process.env.APP_URL || process.env.CLIENT_URL || 'https://oxsteed.com';
  const items = results.slice(0, 12).map((r) => {
    const url = typeof r.url === 'string' && /^\/(?!\/)/.test(r.url) ? `${base}${r.url}` : null;
    const title = escapeHtml(String(r.title ?? ''));
    const type = escapeHtml(String(r.type ?? ''));
    const link = url ? `<a href="${escapeHtml(url)}">${title}</a>` : title;
    return `<li>${link} <small>(${type})</small></li>`;
  }).join('');
  return `<p>Hi ${escapeHtml(String(alert.first_name ?? ''))},</p>`
    + `<p>Updates for your saved search <strong>${escapeHtml(String(alert.query ?? ''))}</strong>`
    + ` (≈${escapeHtml(String(alert.radius_miles ?? ''))} mi).</p><ul>${items}</ul>`;
}

async function runDiscoverSearch({ query, lat, lng, radiusMiles = DEFAULT_RADIUS, resultType = null, locality = {} }) {
  const terms = expandSearchTerms(query);
  const patterns = buildPatterns(terms.length ? terms : [normalizeQuery(query).toLowerCase()].filter(Boolean));
  if (!patterns.length) {
    return { results: [] };
  }

  const latN = lat != null && !Number.isNaN(parseFloat(lat)) ? parseFloat(lat) : null;
  const lngN = lng != null && !Number.isNaN(parseFloat(lng)) ? parseFloat(lng) : null;
  const radius = Math.min(MAX_RADIUS, Math.max(5, parseInt(radiusMiles, 10) || DEFAULT_RADIUS));
  const hasGeo = latN != null && lngN != null;

  const results = [];

  try {
    // ── Helpers ─────────────────────────────────────────────────────────────
    const helperParams = [patterns];
    let helperGeo = '';
    if (hasGeo) {
      helperParams.push(latN, lngN, radius);
      helperGeo = ` AND (
        hp.service_lat IS NULL OR hp.service_lng IS NULL OR
        3958.8 * acos(
          GREATEST(-1.0, LEAST(1.0,
            sin(radians($${helperParams.length - 2}::float8)) * sin(radians(hp.service_lat::float8)) +
            cos(radians($${helperParams.length - 2}::float8)) * cos(radians(hp.service_lat::float8)) *
            cos(radians(hp.service_lng::float8 - $${helperParams.length - 1}::float8))
          ))
        ) <= $${helperParams.length}
      )`;
    }
    const helperLocality = localityWhere(locality, helperParams, 'hp.service_city', 'hp.service_state');
    helperParams.push(12);
    const helperLimitIdx = helperParams.length;
    const { rows: helpers } = await pool.query(
      `SELECT u.id,
              u.first_name, u.last_name, u.display_name_preference,
              pb.business_name AS primary_business_name,
              COALESCE(hp.profile_headline, hp.bio_short, '') AS subtitle,
              hp.profile_photo_url AS image_url,
              hp.service_city, hp.service_state,
              hp.service_lat::float8 AS lat, hp.service_lng::float8 AS lng,
              hp.avg_rating, hp.total_reviews,
              hp.is_identity_verified, hp.is_background_checked, hp.is_available_now,
              hp.updated_at AS freshness_ts,
              (
                CASE
                  WHEN u.display_name_preference = 'full_name' THEN LOWER(TRIM(u.first_name || ' ' || u.last_name))
                  WHEN u.display_name_preference = 'business_name'
                    AND pb.business_name IS NOT NULL AND TRIM(pb.business_name) <> ''
                    THEN LOWER(TRIM(pb.business_name))
                  ELSE LOWER(TRIM(u.first_name))
                END
              ) LIKE ANY($1::text[]) AS matched_name,
              EXISTS (
                SELECT 1 FROM helper_skills hs
                WHERE hs.user_id = u.id AND LOWER(hs.skill_name) LIKE ANY($1::text[])
              ) AS matched_skill,
              (
                LOWER(COALESCE(hp.bio_short, '')) LIKE ANY($1::text[]) OR
                LOWER(COALESCE(hp.profile_headline, '')) LIKE ANY($1::text[])
              ) AS matched_profile
       FROM users u
       JOIN helper_profiles hp ON hp.user_id = u.id
       LEFT JOIN businesses pb ON pb.user_id = u.id AND pb.is_primary = TRUE AND pb.is_active = TRUE
       WHERE u.deleted_at IS NULL AND u.is_active = TRUE AND ${publicHelperStandingPredicate('u')}
         AND u.email_verified = TRUE AND u.onboarding_completed = TRUE
         AND COALESCE(hp.is_listed, TRUE) = TRUE
         AND COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE
         AND (
           (
             CASE
               WHEN u.display_name_preference = 'full_name' THEN LOWER(TRIM(u.first_name || ' ' || u.last_name))
               WHEN u.display_name_preference = 'business_name'
                 AND pb.business_name IS NOT NULL AND TRIM(pb.business_name) <> ''
                 THEN LOWER(TRIM(pb.business_name))
               ELSE LOWER(TRIM(u.first_name))
             END
           ) LIKE ANY($1::text[])
           OR LOWER(COALESCE(hp.bio_short, '')) LIKE ANY($1::text[])
           OR LOWER(COALESCE(hp.profile_headline, '')) LIKE ANY($1::text[])
           OR EXISTS (
             SELECT 1 FROM helper_skills hs
             WHERE hs.user_id = u.id AND LOWER(hs.skill_name) LIKE ANY($1::text[])
           )
         )
         ${helperGeo}
         ${helperLocality}
       ORDER BY hp.avg_rating DESC NULLS LAST
       LIMIT $${helperLimitIdx}`,
      helperParams,
    );
    for (const h of helpers) {
      const d = hasGeo && h.lat != null && h.lng != null ? haversineMiles(latN, lngN, h.lat, h.lng) : null;
      const fd = daysSinceDate(h.freshness_ts);
      const displayTitle = resolvePublicDisplayName(h);
      results.push({
        type: 'helper',
        id: String(h.id),
        title: displayTitle,
        subtitle: (h.subtitle || '').slice(0, 160),
        url: `/helpers/${h.id}`,
        imageUrl: h.image_url || null,
        meta: locationMeta(h.service_city, h.service_state),
        distanceMiles: d,
        lat: h.lat ?? null,
        lng: h.lng ?? null,
        freshnessDays: fd,
        freshnessKey: relativeFreshnessKey(fd),
        rating: h.avg_rating != null ? parseFloat(h.avg_rating) : null,
        reviewCount: h.total_reviews != null ? parseInt(h.total_reviews, 10) : 0,
        verified: !!h.is_identity_verified,
        backgroundChecked: !!h.is_background_checked,
        availableToday: !!h.is_available_now,
        matchReasons: collectMatchReasons(h),
        primaryAction: 'view',
      });
    }

    // ── Jobs ────────────────────────────────────────────────────────────────
    const jobParams = [patterns, ['published', 'matched']];
    let jobGeo = '';
    if (hasGeo) {
      jobParams.push(latN, lngN, radius);
      jobGeo = ` AND j.location_approx_lat IS NOT NULL AND j.location_approx_lng IS NOT NULL
        AND (
          3958.8 * acos(
            GREATEST(-1.0, LEAST(1.0,
              sin(radians($${jobParams.length - 2}::float8)) * sin(radians(j.location_approx_lat::float8)) +
              cos(radians($${jobParams.length - 2}::float8)) * cos(radians(j.location_approx_lat::float8)) *
              cos(radians(j.location_approx_lng::float8 - $${jobParams.length - 1}::float8))
            ))
          ) <= $${jobParams.length}
        )`;
    }
    const jobLocality = localityWhere(locality, jobParams, 'j.location_city', 'j.location_state');
    jobParams.push(10);
    const jobLimitIdx = jobParams.length;
    const { rows: jobs } = await pool.query(
      `SELECT j.id, j.title,
              COALESCE(j.category_name, '') AS category,
              j.location_city, j.location_state,
              j.location_approx_lat::float8 AS lat, j.location_approx_lng::float8 AS lng,
              j.location_city, j.location_state, j.created_at AS freshness_ts,
              (LOWER(j.title) LIKE ANY($1::text[])) AS matched_title,
              (LOWER(COALESCE(j.description, '')) LIKE ANY($1::text[])) AS matched_description,
              (LOWER(COALESCE(j.category_name, '')) LIKE ANY($1::text[])) AS matched_category
       FROM jobs j
       JOIN users u ON j.client_id = u.id
       WHERE u.is_active = TRUE
         AND u.deleted_at IS NULL
         AND u.email_verified = TRUE
         AND u.onboarding_completed = TRUE
         AND j.deleted_at IS NULL
         AND j.status::text = ANY($2::text[])
         AND (j.expires_at IS NULL OR j.expires_at > NOW())
         AND (
           LOWER(j.title) LIKE ANY($1::text[])
           OR LOWER(COALESCE(j.description, '')) LIKE ANY($1::text[])
           OR LOWER(COALESCE(j.category_name, '')) LIKE ANY($1::text[])
         )
         ${jobGeo}
         ${jobLocality}
       ORDER BY j.created_at DESC
       LIMIT $${jobLimitIdx}`,
      jobParams,
    );
    for (const j of jobs) {
      const d = hasGeo && j.lat != null && j.lng != null ? haversineMiles(latN, lngN, j.lat, j.lng) : null;
      const fd = daysSinceDate(j.freshness_ts);
      results.push({
        type: 'job',
        id: String(j.id),
        title: j.title,
        subtitle: j.category || '',
        url: `/jobs/public/${j.id}`,
        meta: locationMeta(j.location_city, j.location_state),
        distanceMiles: d,
        lat: j.lat ?? null,
        lng: j.lng ?? null,
        freshnessDays: fd,
        freshnessKey: relativeFreshnessKey(fd),
        matchReasons: collectMatchReasons(j),
        primaryAction: 'bid',
      });
    }

    // ── Businesses ─────────────────────────────────────────────────────────
    const bizParams = [patterns];
    let bizGeo = '';
    if (hasGeo) {
      bizParams.push(latN, lngN, radius);
      bizGeo = ` AND (
        ${BUSINESS_LAT} IS NULL OR ${BUSINESS_LNG} IS NULL OR
        3958.8 * acos(
          GREATEST(-1.0, LEAST(1.0,
            sin(radians($${bizParams.length - 2}::float8)) * sin(radians(${BUSINESS_LAT}::float8)) +
            cos(radians($${bizParams.length - 2}::float8)) * cos(radians(${BUSINESS_LAT}::float8)) *
            cos(radians(${BUSINESS_LNG}::float8 - $${bizParams.length - 1}::float8))
          ))
        ) <= $${bizParams.length}
      )`;
    }
    const businessCityWhere = localityWhere(locality, bizParams, BUSINESS_CITY, BUSINESS_STATE);
    bizParams.push(8);
    const bizLimitIdx = bizParams.length;
    const { rows: businesses } = await pool.query(
      `SELECT b.id, b.business_name AS title,
              COALESCE(b.description, hp.profile_headline, '') AS subtitle,
              b.profile_slug,
              (b.profile_slug IS NOT NULL AND (
             EXISTS (SELECT 1 FROM helper_profiles hx WHERE hx.profile_slug = b.profile_slug)
           )) AS root_slug_ambiguous,
              b.logo_url AS image_url,
              ${BUSINESS_CITY} AS service_city, ${BUSINESS_STATE} AS service_state,
              ${BUSINESS_LAT}::float8 AS lat, ${BUSINESS_LNG}::float8 AS lng,
              b.updated_at AS freshness_ts,
              (LOWER(b.business_name) LIKE ANY($1::text[])) AS matched_title,
              (LOWER(COALESCE(b.description, '')) LIKE ANY($1::text[])) AS matched_description
       FROM businesses b
       JOIN users u ON u.id = b.user_id AND u.is_active = TRUE
       LEFT JOIN helper_profiles hp ON hp.user_id = b.user_id
       WHERE b.deleted_at IS NULL
         AND b.is_active = TRUE
         AND b.is_listed = TRUE
         AND COALESCE(b.setup_status, 'active') = 'active'
         AND b.business_kind = 'service'
         AND u.deleted_at IS NULL
         AND u.email_verified = TRUE
         AND u.onboarding_completed = TRUE
         AND (hp.user_id IS NULL OR COALESCE(hp.is_listed, TRUE) = TRUE)
         AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
         AND (
           LOWER(b.business_name) LIKE ANY($1::text[])
           OR LOWER(COALESCE(b.description, '')) LIKE ANY($1::text[])
         )
         ${bizGeo}
         ${businessCityWhere}
       ORDER BY b.is_primary DESC NULLS LAST, b.created_at DESC
       LIMIT $${bizLimitIdx}`,
      bizParams,
    );
    for (const b of businesses) {
      const d = hasGeo && b.lat != null && b.lng != null ? haversineMiles(latN, lngN, b.lat, b.lng) : null;
      const fd = daysSinceDate(b.freshness_ts);
      results.push({
        type: 'business',
        id: String(b.id),
        title: b.title,
        subtitle: (b.subtitle || '').slice(0, 160),
        url: b.profile_slug && !b.root_slug_ambiguous ? rootSlugPath(b.profile_slug) : typedProfilePath('business', b.profile_slug, b.id),
        imageUrl: b.image_url || null,
        meta: locationMeta(b.service_city, b.service_state),
        distanceMiles: d,
        lat: b.lat ?? null,
        lng: b.lng ?? null,
        freshnessDays: fd,
        freshnessKey: relativeFreshnessKey(fd),
        matchReasons: collectMatchReasons(b),
        primaryAction: 'view',
      });
    }

    // ── Tool rentals ────────────────────────────────────────────────────────
    const toolParams = [patterns];
    const toolLocality = localityWhere(locality, toolParams, 't.location_city', 't.location_state');
    const { rows: tools } = await pool.query(
      `SELECT t.id, t.name AS title,
              COALESCE(t.category, '') || CASE WHEN t.description IS NOT NULL AND LENGTH(t.description) > 0
                THEN ' · ' || LEFT(t.description, 120) ELSE '' END AS subtitle,
              t.location_city, t.location_state, t.category,
              t.daily_rate, t.currency,
              t.created_at AS freshness_ts,
              (LOWER(t.name) LIKE ANY($1::text[])) AS matched_title,
              (LOWER(COALESCE(t.description, '')) LIKE ANY($1::text[])) AS matched_description,
              (LOWER(COALESCE(t.category, '')) LIKE ANY($1::text[])) AS matched_category
       FROM tool_rentals t
       JOIN users u ON u.id = t.user_id AND u.is_active = TRUE
       WHERE t.is_available = TRUE
         AND NOT t.moderation_hold
         AND u.deleted_at IS NULL
         AND u.email_verified = TRUE
         AND u.onboarding_completed = TRUE
         ${publicToolGateSql('t')}
         AND (
           LOWER(t.name) LIKE ANY($1::text[])
           OR LOWER(COALESCE(t.description, '')) LIKE ANY($1::text[])
           OR LOWER(COALESCE(t.category, '')) LIKE ANY($1::text[])
         )
         ${toolLocality}
       ORDER BY t.created_at DESC
       LIMIT 10`,
      toolParams,
    );
    for (const t of tools) {
      const fd = daysSinceDate(t.freshness_ts);
      results.push({
        type: 'tool',
        id: String(t.id),
        title: t.title,
        subtitle: (t.subtitle || '').slice(0, 160),
        url: `/tool-rentals?openTool=${t.id}`,
        meta: locationMeta(t.location_city, t.location_state),
        priceHint: Number(t.daily_rate) > 0 ? `${formatRentalMoney(t.daily_rate, t.currency, 'en-US', { fractionDigits: 0 })}/day` : null,
        freshnessDays: fd,
        freshnessKey: relativeFreshnessKey(fd),
        matchReasons: collectMatchReasons(t),
        primaryAction: 'rent',
      });
    }

    // ── Helper products (public) ───────────────────────────────────────────
    const { rows: products } = await pool.query(
      `SELECT p.id, p.helper_id, p.name AS title,
              LEFT(COALESCE(p.description, ''), 140) AS subtitle,
              p.price_cents, p.category,
              p.created_at AS freshness_ts,
              (LOWER(p.name) LIKE ANY($1::text[])) AS matched_title,
              (LOWER(COALESCE(p.description, '')) LIKE ANY($1::text[])) AS matched_description,
              (LOWER(COALESCE(p.category, '')) LIKE ANY($1::text[])) AS matched_category
       FROM helper_products p
       JOIN users u ON u.id = p.helper_id AND u.is_active = TRUE
       JOIN helper_profiles hp ON hp.user_id = p.helper_id
       WHERE p.is_available = TRUE
         AND u.deleted_at IS NULL
         AND COALESCE(hp.is_listed, TRUE) = TRUE
         AND COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE
         AND ${publicHelperStandingPredicate('u')}
         AND u.email_verified = TRUE AND u.onboarding_completed = TRUE
         AND (
           LOWER(p.name) LIKE ANY($1::text[])
           OR LOWER(COALESCE(p.description, '')) LIKE ANY($1::text[])
           OR LOWER(COALESCE(p.category, '')) LIKE ANY($1::text[])
         )
       ORDER BY p.created_at DESC
       LIMIT 10`,
      [patterns],
    );
    for (const p of products) {
      const price = p.price_cents ? `$${(p.price_cents / 100).toFixed(2)}` : null;
      const fd = daysSinceDate(p.freshness_ts);
      results.push({
        type: 'product',
        id: String(p.id),
        title: p.title,
        subtitle: (p.subtitle || p.category || '').slice(0, 160),
        url: `/helpers/${p.helper_id}`,
        meta: price,
        freshnessDays: fd,
        freshnessKey: relativeFreshnessKey(fd),
        matchReasons: collectMatchReasons(p),
        primaryAction: 'view',
      });
    }
  } catch (err) {
    logger.error('[discover] search error', { err: err.message });
    throw err;
  }

  // Rank: text match density proxy + distance when geo
  const qlow = normalizeQuery(query).toLowerCase();
  const scoreRow = (r) => {
    let s = 0;
    const blob = `${r.title} ${r.subtitle}`.toLowerCase();
    if (qlow && blob.includes(qlow)) s += 50;
    terms.forEach((t) => {
      if (t && blob.includes(t)) s += 8;
    });
    if (r.distanceMiles != null && !Number.isNaN(r.distanceMiles)) {
      s += Math.max(0, 25 - Math.min(r.distanceMiles, 100) / 4);
    }
    if (r.type === 'helper') s += 3;
    return s;
  };

  results.sort((a, b) => scoreRow(b) - scoreRow(a));
  const ranked = results.filter(result => (!resultType || result.type === resultType)
    && (!(locality.city || locality.locationText) || result.type !== 'product')
    && (!locality.city || String(result.meta || '').toLowerCase() === `${locality.city}, ${locality.state}`)
    && (!locality.locationText || String(result.meta || '').toLowerCase().includes(locality.locationText))).slice(0, MAX_RESULTS);

  // Cross-links: for tool rows, suggest helpers with overlapping skill/category terms
  const toolRows = ranked.filter((r) => r.type === 'tool');
  if (toolRows.length && patterns.length) {
    for (const tr of toolRows.slice(0, 3)) {
      try {
        const { rows: rel } = await pool.query(
          `SELECT u.id, u.first_name, u.last_name, u.display_name_preference,
                  pb.business_name AS primary_business_name
           FROM users u
           JOIN helper_profiles hp ON hp.user_id = u.id
           JOIN helper_skills hs ON hs.user_id = u.id
           LEFT JOIN businesses pb ON pb.user_id = u.id AND pb.is_primary = TRUE AND pb.is_active = TRUE
           WHERE u.deleted_at IS NULL AND u.is_active = TRUE AND ${publicHelperStandingPredicate('u')}
             AND u.email_verified AND u.onboarding_completed
             AND COALESCE(hp.is_listed, TRUE) = TRUE
             AND COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE
             AND LOWER(hs.skill_name) LIKE ANY($1::text[])
           GROUP BY u.id, u.first_name, u.last_name, u.display_name_preference, pb.business_name
           LIMIT 4`,
          [patterns],
        );
        tr.related = rel.map((x) => ({
          type: 'helper',
          title: resolvePublicDisplayName(x),
          url: `/helpers/${x.id}`,
        }));
      } catch {
        tr.related = [];
      }
    }
  }

  return { results: ranked };
}

exports.discoverSearch = async (req, res) => {
  try {
    const locality = businessLocationFilter(req.query);
    const q = req.query.q || req.query.query || '';
    const lat = req.query.lat;
    const lng = req.query.lng;
    const radius = req.query.radius || DEFAULT_RADIUS;
    const limit = Math.min(40, Math.max(5, parseInt(req.query.limit, 10) || 20));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const qn = normalizeQuery(q);
    const latN = lat != null && !Number.isNaN(parseFloat(lat)) ? parseFloat(lat) : null;
    const lngN = lng != null && !Number.isNaN(parseFloat(lng)) ? parseFloat(lng) : null;
    const radiusNum = Math.min(MAX_RADIUS, Math.max(5, parseInt(radius, 10) || DEFAULT_RADIUS));

    if (!qn) {
      return res.json({
        results: [],
        query: '',
        contentSignature: '',
        expandedTerms: [],
        total: 0,
        offset: 0,
        limit,
        hasMore: false,
      });
    }
    const resultType = ['helper', 'job', 'tool', 'business', 'product'].includes(req.query.type) ? req.query.type : null;
    const { results: unfiltered } = await runDiscoverSearch({
      query: q,
      lat,
      lng,
      radiusMiles: radius,
      resultType,
      locality,
    });
    const visible = await visibleDiscoverResults(unfiltered, req);
    const contentSignature = fingerprintForResults(visible.slice(0, 60));
    const page = visible.slice(offset, offset + limit);
    await logDiscoverQuery({
      req,
      query: qn,
      radius: radiusNum,
      latNum: latN,
      lngNum: lngN,
      resultCount: visible.length,
    });
    return res.json({
      query: qn,
      expandedTerms: expandSearchTerms(q),
      radiusMiles: radiusNum,
      results: page,
      contentSignature,
      total: visible.length,
      offset,
      limit,
      hasMore: offset + limit < visible.length,
    });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    logger.error('[discover] discoverSearch', { err: err.message });
    return res.status(500).json({ error: 'Search temporarily unavailable' });
  }
};

/**
 * Popular listings near optional lat/lng (no text query) - homepage /discover empty state.
 */
exports.discoverPopular = async (req, res) => {
  try {
    const locality = businessLocationFilter(req.query);
    const lat = req.query.lat;
    const lng = req.query.lng;
    const radius = Math.min(MAX_RADIUS, Math.max(5, parseInt(req.query.radius, 10) || DEFAULT_RADIUS));
    const latN = lat != null && !Number.isNaN(parseFloat(lat)) ? parseFloat(lat) : null;
    const lngN = lng != null && !Number.isNaN(parseFloat(lng)) ? parseFloat(lng) : null;
    const hasGeo = latN != null && lngN != null;

    const out = [];

    const helperGeo = hasGeo
      ? ` AND (
        hp.service_lat IS NULL OR hp.service_lng IS NULL OR
        3958.8 * acos(
          GREATEST(-1.0, LEAST(1.0,
            sin(radians($1::float8)) * sin(radians(hp.service_lat::float8)) +
            cos(radians($1::float8)) * cos(radians(hp.service_lat::float8)) *
            cos(radians(hp.service_lng::float8 - $2::float8))
          ))
        ) <= $3
      )`
      : '';
    const hp = hasGeo ? [latN, lngN, radius] : [];
    const helperLocality = localityWhere(locality, hp, 'hp.service_city', 'hp.service_state');
    const { rows: helpers } = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.display_name_preference,
              pb.business_name AS primary_business_name,
              COALESCE(hp.profile_headline, '') AS subtitle,
              hp.service_lat::float8 AS lat, hp.service_lng::float8 AS lng,
              hp.avg_rating, hp.total_reviews, hp.is_identity_verified, hp.is_background_checked, hp.service_city, hp.service_state
       FROM users u
       JOIN helper_profiles hp ON hp.user_id = u.id
       LEFT JOIN businesses pb ON pb.user_id = u.id AND pb.is_primary = TRUE AND pb.is_active = TRUE
       WHERE u.deleted_at IS NULL AND u.is_active = TRUE AND ${publicHelperStandingPredicate('u')}
         AND u.email_verified AND u.onboarding_completed
         AND COALESCE(hp.is_listed, TRUE) = TRUE
         AND COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE
         ${helperGeo}
         ${helperLocality}
       ORDER BY hp.total_reviews DESC NULLS LAST, hp.avg_rating DESC NULLS LAST
       LIMIT 6`,
      hp,
    );
    for (const h of helpers) {
      const d = hasGeo && h.lat != null && h.lng != null ? haversineMiles(latN, lngN, h.lat, h.lng) : null;
      out.push({
        type: 'helper',
        id: String(h.id),
        title: resolvePublicDisplayName(h),
        subtitle: (h.subtitle || '').slice(0, 120),
        url: `/helpers/${h.id}`,
        distanceMiles: d,
        lat: h.lat ?? null,
        lng: h.lng ?? null,
        rating: h.avg_rating != null ? parseFloat(h.avg_rating) : null,
        reviewCount: h.total_reviews || 0,
        verified: !!h.is_identity_verified,
        backgroundChecked: !!h.is_background_checked,
        meta: locationMeta(h.service_city, h.service_state),
        primaryAction: 'view',
      });
    }

    const jobGeo = hasGeo
      ? ` AND j.location_approx_lat IS NOT NULL AND j.location_approx_lng IS NOT NULL
        AND (
          3958.8 * acos(
            GREATEST(-1.0, LEAST(1.0,
              sin(radians($1::float8)) * sin(radians(j.location_approx_lat::float8)) +
              cos(radians($1::float8)) * cos(radians(j.location_approx_lat::float8)) *
              cos(radians(j.location_approx_lng::float8 - $2::float8))
            ))
          ) <= $3
        )`
      : '';
    const jp = hasGeo ? [latN, lngN, radius] : [];
    const jobLocality = localityWhere(locality, jp, 'j.location_city', 'j.location_state');
    const { rows: jobs } = await pool.query(
      `SELECT j.id, j.title, COALESCE(j.category_name, '') AS subtitle,
              j.location_approx_lat::float8 AS lat, j.location_approx_lng::float8 AS lng,
              j.location_city, j.location_state, j.created_at
       FROM jobs j JOIN users u ON j.client_id = u.id
       WHERE u.is_active
         AND u.deleted_at IS NULL
         AND u.email_verified = TRUE
         AND u.onboarding_completed = TRUE
         AND j.deleted_at IS NULL
         AND j.status IN ('published', 'matched')
         AND (j.expires_at IS NULL OR j.expires_at > NOW())
         ${jobGeo}
         ${jobLocality}
       ORDER BY j.created_at DESC LIMIT 5`,
      jp,
    );
    for (const j of jobs) {
      const d = hasGeo && j.lat != null && j.lng != null ? haversineMiles(latN, lngN, j.lat, j.lng) : null;
      out.push({
        type: 'job',
        id: String(j.id),
        title: j.title,
        subtitle: j.subtitle || '',
        url: `/jobs/public/${j.id}`,
        distanceMiles: d,
        lat: j.lat ?? null,
        lng: j.lng ?? null,
        freshnessDays: daysSinceDate(j.created_at),
        meta: locationMeta(j.location_city, j.location_state),
        primaryAction: 'bid',
      });
    }

    const toolParams = [];
    const toolLocality = localityWhere(locality, toolParams, 't.location_city', 't.location_state');
    const { rows: tools } = await pool.query(
      `SELECT t.id, t.name AS title, t.category AS subtitle, t.location_city, t.location_state, t.created_at
       FROM tool_rentals t JOIN users u ON u.id = t.user_id
       WHERE t.is_available
         AND NOT t.moderation_hold
         AND u.is_active
         AND u.deleted_at IS NULL
         AND u.email_verified = TRUE
         AND u.onboarding_completed = TRUE
         ${publicToolGateSql('t')}
         ${toolLocality}
       ORDER BY t.created_at DESC LIMIT 5`,
      toolParams,
    );
    for (const t of tools) {
      out.push({
        type: 'tool',
        id: String(t.id),
        title: t.title,
        subtitle: t.subtitle || '',
        url: `/tool-rentals?openTool=${t.id}`,
        meta: locationMeta(t.location_city, t.location_state),
        freshnessDays: daysSinceDate(t.created_at),
        primaryAction: 'rent',
      });
    }

    const bizGeo = hasGeo
      ? ` AND (
        ${BUSINESS_LAT} IS NULL OR ${BUSINESS_LNG} IS NULL OR
        3958.8 * acos(
          GREATEST(-1.0, LEAST(1.0,
            sin(radians($1::float8)) * sin(radians(${BUSINESS_LAT}::float8)) +
            cos(radians($1::float8)) * cos(radians(${BUSINESS_LAT}::float8)) *
            cos(radians(${BUSINESS_LNG}::float8 - $2::float8))
          ))
        ) <= $3
      )`
      : '';
    const bp = hasGeo ? [latN, lngN, radius] : [];
    const businessCityWhere = localityWhere(locality, bp, BUSINESS_CITY, BUSINESS_STATE);
    const { rows: biz } = await pool.query(
      `SELECT b.id, b.business_name AS title,
              LEFT(COALESCE(b.description, ''), 100) AS subtitle,
              b.profile_slug,
              (b.profile_slug IS NOT NULL AND (
             EXISTS (SELECT 1 FROM helper_profiles hx WHERE hx.profile_slug = b.profile_slug)
           )) AS root_slug_ambiguous,
              ${BUSINESS_LAT}::float8 AS lat, ${BUSINESS_LNG}::float8 AS lng,
              ${BUSINESS_CITY} AS service_city, ${BUSINESS_STATE} AS service_state
       FROM businesses b
       JOIN users u ON u.id = b.user_id AND u.is_active AND u.deleted_at IS NULL
       LEFT JOIN helper_profiles hp ON hp.user_id = b.user_id
       WHERE b.deleted_at IS NULL
         AND b.is_active
         AND b.is_listed = TRUE
         AND COALESCE(b.setup_status, 'active') = 'active'
         AND b.business_kind = 'service'
         AND u.email_verified = TRUE
         AND u.onboarding_completed = TRUE
         AND (hp.user_id IS NULL OR COALESCE(hp.is_listed, TRUE) = TRUE)
         AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
         ${bizGeo}
         ${businessCityWhere}
       ORDER BY b.updated_at DESC NULLS LAST LIMIT 4`,
      bp,
    );
    for (const b of biz) {
      const d = hasGeo && b.lat != null && b.lng != null ? haversineMiles(latN, lngN, b.lat, b.lng) : null;
      out.push({
        type: 'business',
        id: String(b.id),
        title: b.title,
        subtitle: (b.subtitle || '').slice(0, 120),
        url: b.profile_slug && !b.root_slug_ambiguous ? rootSlugPath(b.profile_slug) : typedProfilePath('business', b.profile_slug, b.id),
        distanceMiles: d,
        lat: b.lat ?? null,
        lng: b.lng ?? null,
        meta: locationMeta(b.service_city, b.service_state),
        primaryAction: 'view',
      });
    }

    out.sort((a, b) => {
      const da = a.distanceMiles != null ? a.distanceMiles : 9999;
      const db = b.distanceMiles != null ? b.distanceMiles : 9999;
      if (da !== db) return da - db;
      return 0;
    });

    const resultType = ['helper', 'job', 'tool', 'business', 'product'].includes(req.query.type) ? req.query.type : null;
    const located = out.filter((result) => (!locality.city || String(result.meta || '').toLowerCase() === `${locality.city}, ${locality.state}`)
      && (!locality.locationText || String(result.meta || '').toLowerCase().includes(locality.locationText)));
    const visible = await filterHiddenPages(await filterBySectorAccess(located, req.user, previewAsOf(req)), req);
    return res.json({ results: (resultType ? visible.filter(result => result.type === resultType) : visible).slice(0, 16), radiusMiles: radius });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    logger.error('[discover] popular', { err: err.message });
    return res.status(500).json({ error: 'Failed to load popular listings' });
  }
};

exports.listDiscoverAlerts = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, query, radius_miles, lat, lng, created_at, last_sent_at
       FROM discover_search_alerts WHERE user_id = $1 ORDER BY created_at DESC`,
      [req.user.id],
    );
    return res.json({ alerts: rows });
  } catch (err) {
    logger.error('[discover] list alerts', { err: err.message });
    return res.status(500).json({ error: 'Failed to load alerts' });
  }
};

exports.createDiscoverAlert = async (req, res) => {
  try {
    const { query, radius_miles = 25, lat, lng } = req.body || {};
    const qn = normalizeQuery(query);
    if (!qn) return res.status(400).json({ error: 'query is required' });
    const r = Math.min(200, Math.max(1, parseInt(radius_miles, 10) || 25));
    const latN = lat != null && !Number.isNaN(parseFloat(lat)) ? parseFloat(lat) : null;
    const lngN = lng != null && !Number.isNaN(parseFloat(lng)) ? parseFloat(lng) : null;
    const fp = alertFingerprint(req.user.id, qn, r, latN, lngN);
    const { results } = await runDiscoverSearch({
      query: qn,
      lat: latN,
      lng: lngN,
      radiusMiles: r,
    });
    const visible = await visibleDiscoverResults(results, digestRequester(req.user.id));
    const contentSignature = fingerprintForResults(visible.slice(0, 60));

    const { rows } = await pool.query(
      `INSERT INTO discover_search_alerts (user_id, query, radius_miles, lat, lng, fingerprint, last_signature)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, fingerprint) DO UPDATE
         SET query = EXCLUDED.query,
             radius_miles = EXCLUDED.radius_miles,
             lat = EXCLUDED.lat,
             lng = EXCLUDED.lng
       RETURNING *`,
      [req.user.id, qn, r, latN, lngN, fp, contentSignature || ''],
    );
    return res.status(201).json({ alert: rows[0] });
  } catch (err) {
    logger.error('[discover] create alert', { err: err.message });
    return res.status(500).json({ error: 'Failed to save alert' });
  }
};

exports.deleteDiscoverAlert = async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM discover_search_alerts WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.user.id],
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Alert not found' });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('[discover] delete alert', { userId: req.user?.id, alertId: req.params?.id, err: err.message });
    return res.status(500).json({ error: 'Failed to delete alert' });
  }
};

/**
 * Cron: compare content signatures and email users when discover results change.
 */
exports.runDiscoverDigestTick = async ({ fence, limit = 100 } = {}) => {
  const digestDb = fence?.db || pool;
  const batchLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));
  const { rows: alerts } = await digestDb.query(
    `SELECT a.*, u.email, u.first_name
     FROM discover_search_alerts a
     JOIN users u ON u.id = a.user_id AND u.is_active = TRUE
     WHERE a.last_checked_at IS NULL OR a.last_checked_at < NOW() - INTERVAL '1 day'
     ORDER BY a.last_checked_at ASC NULLS FIRST, a.id LIMIT $1`, [batchLimit],
  );
  let sent = 0;
  for (const a of alerts) {
    fence?.assertActive();
    try {
      // Item 16: the digest used to mail via direct sendEmail with no
      // notification_preferences check, so unsubscribed / email-off /
      // frequency-off users were mailed anyway. Route through the shared
      // digestDelivery helper BEFORE the search: a prefs skip is a
      // completed check (stamp last_checked_at so the row sleeps a day
      // instead of crowding every 10-minute tick); the signature is
      // untouched, so re-subscribing resumes delivery on the next due
      // tick. (The last_checked_at half of item 16 was already fixed by
      // Domain 7 #27: a failed send stamps nothing and stays due.)
      const recipient = await loadDigestRecipient(digestDb, a.user_id);
      const preDecision = decideEmailDelivery(recipient, { type: 'discover_digest' });
      if (preDecision.action === 'skip') {
        await digestDb.query(
          'UPDATE discover_search_alerts SET last_checked_at = NOW() WHERE id = $1',
          [a.id],
        );
        continue;
      }
      // Domain 7 #27: last_checked_at used to be stamped BEFORE the search
      // and send, so a failed send left the row un-due for 24h (the
      // due-only filter above) with the signature unchanged — the mail was
      // only delayed, but up to a day. Stamp only after a completed check:
      // first signature store, unchanged signature, or successful send.
      // A failed send (or a thrown search) stamps nothing, so the row
      // stays due and the next tick retries it.
      const { results: allResults } = await runDiscoverSearch({
        query: a.query,
        lat: a.lat,
        lng: a.lng,
        radiusMiles: a.radius_miles,
      });
      // Digest emails never list results from sectors this person cannot
      // use, and the change signature covers only what they can see.
      const results = await visibleDiscoverResults(allResults, digestRequester(a.user_id));
      const contentSignature = fingerprintForResults(results.slice(0, 60));
      if (!a.last_signature) {
        await digestDb.query(
          `UPDATE discover_search_alerts SET last_signature = $2, last_checked_at = NOW() WHERE id = $1`,
          [a.id, contentSignature],
        );
        continue;
      }
      if (a.last_signature === contentSignature) {
        await digestDb.query(
          'UPDATE discover_search_alerts SET last_checked_at = NOW() WHERE id = $1',
          [a.id],
        );
        continue;
      }

      const lines = results.slice(0, 12).map((r) => `• ${r.title} (${r.type}) - ${r.url}`);
      const subject = `OxSteed: new matches for "${a.query}"`;
      const text = `Hi ${a.first_name},

We found updates for your saved Discover search "${a.query}" (within ~${a.radius_miles} mi).

${lines.join('\n')}

Open OxSteed to see more: ${process.env.APP_URL || process.env.CLIENT_URL || 'https://oxsteed.com'}/discover?q=${encodeURIComponent(a.query)}

- OxSteed`;

      fence?.assertActive();
      // Item 16: deliver through the shared digestDelivery helper so
      // daily/weekly-frequency users are queued for the digest batch
      // instead of mailed immediately. The content-signature dedupe above
      // only skips when the last run persisted its signature. If the send
      // succeeded but the UPDATE below failed, the next tick would resend;
      // the key makes that retry a provider-level no-op.
      const delivery = await deliverDigestEmail(digestDb, {
        userId: a.user_id,
        recipient,
        type: 'discover_digest',
        subject,
        text,
        // F-19: every interpolated value is HTML-escaped (listing titles come
        // from other users), and links are limited to app-relative paths.
        html: digestHtml(a, results),
        deliveryKey: `discover-digest:${a.id}:${contentSignature}`,
      });

      if (!delivery.delivered && !delivery.queued) continue;

      if (delivery.queued) {
        // Delegated to the digest batch: advance the signature so the
        // change is not re-queued, but do NOT claim it was sent.
        await digestDb.query(
          `UPDATE discover_search_alerts SET last_signature = $2, last_checked_at = NOW() WHERE id = $1`,
          [a.id, contentSignature],
        );
      } else {
        await digestDb.query(
          `UPDATE discover_search_alerts SET last_signature = $2, last_sent_at = NOW(), last_checked_at = NOW() WHERE id = $1`,
          [a.id, contentSignature],
        );
      }
      // Global marketing caps (growth spec 17.2): the Discover digest is a
      // platform marketing send and counts toward the same per-person caps.
      await require('../growth/marketingLog').recordMarketingContact(digestDb, {
        userId: a.user_id,
        source: 'discover_digest',
        channel: 'email',
      });
      sent++;
    } catch (e) {
      logger.error('[discover] digest row failed', { alertId: a.id, err: e.message });
    }
  }
  logger.info('[discover] digest complete', { checked: alerts.length, emailsSent: sent });
};

module.exports = {
  _digestHtml: digestHtml,
  discoverSearch: exports.discoverSearch,
  discoverPopular: exports.discoverPopular,
  listDiscoverAlerts: exports.listDiscoverAlerts,
  createDiscoverAlert: exports.createDiscoverAlert,
  deleteDiscoverAlert: exports.deleteDiscoverAlert,
  runDiscoverDigestTick: exports.runDiscoverDigestTick,
  runDiscoverSearch,
};
