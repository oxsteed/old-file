'use strict';
const { mode: openingBackground } = require('../security/careerOpeningBackground');

// Group 16 Slice 8f (826-830): Find opportunities — readiness match
// (826), location filters (827), prerequisite gap display (828),
// opportunity shortlist (829), apply-later reminders (830).
//
// Verify-first: the opportunity source already exists — career_openings
// through the public listing (openings.listPublic: status open,
// moderation ok, not internal, inside its window). The careers side
// already has a transparent worker-side match
// (services/careers/matching.js jobsForYou, spec section 10.3), but
// it is driven by career_profiles and shared profile facts; a learner
// has no career_profile row, and the learner's readiness facts are
// different (verified skills from decided assessments, completed
// guides, baseline levels, goal category, preferred language,
// city/state/country on users). So the learner match derives from
// those facts instead of reusing the careers profile. Nothing here
// moves money: finding, shortlisting, and reminding are free.
//
// Fail-closed scope (see fail_closed_money_and_scope): every row this
// service reads or writes is learner-scoped (learner_id = the
// caller). A shortlist or reminder id that belongs to someone else
// (or does not exist) is the same 404 as a missing one.

// D-975 (826): the match is a transparent score 0-100 with documented
// weights — category 0.30, credentials 0.25, location 0.20, language
// 0.10, experience 0.15 — computed live from stored facts on every
// read, so a new verification or completion changes the match at
// once. Missing data stays neutral (0.5) instead of counting against
// the learner; a required credential with no proof reads as not
// shown, never failed. Reasons are codes the client localizes.
// Promoted openings never enter the learner list (R10).
// D-976 (827): the list defaults to the learner's stored filters;
// query params override per request. City and region filter in
// memory after the public listing (it has no city/region text
// filter); no radius is offered (no postal code on the learner
// record). A remote opening always passes location filters.
// D-977 (828): gaps derive live from the same facts as the match.
// Experience bands from stored facts: starting (0 verified skills
// and under 3 completed guides), building (1-2 verified or 3-9
// completed), ready (3+ verified or 10+ completed). Where the
// opening's department maps to a guide category, uncompleted guides
// in that category list as suggested preparation; the only verified
// overlaps are logistics, sales, and support.

const pool = require('../db');
const path = require('./learnerPath');
const portfolio = require('./learnerPortfolio');
const openings = require('./careers/openings');
const { DEPARTMENTS, WORKPLACE_TYPES, EXPERIENCE_LEVELS } = require('./careerCatalog');

const MATCH_WEIGHTS = Object.freeze({
  category: 0.30,
  credential: 0.25,
  location: 0.20,
  language: 0.10,
  experience: 0.15,
});

// Department -> guide category, the only verified overlaps between
// the careers department vocabulary and the guide category
// vocabulary (D-977). Every other department reads as no mapped
// guides instead of inventing a mapping.
const DEPARTMENT_GUIDE_CATEGORY = Object.freeze({
  logistics: 'logistics',
  sales: 'sales',
  support: 'support',
});

const EXPERIENCE_FIT_LEVELS = Object.freeze({
  no_experience: 'any',
  internship: 'any',
  entry: 'any',
  mid: 'building',
  senior: 'ready',
  manager: 'ready',
  executive: 'ready',
});

const BAND_ORDER = Object.freeze({ starting: 0, building: 1, ready: 2 });

function lower(value) {
  return String(value || '').trim().toLowerCase();
}

// G16-B13: place names arrive as free text on both sides (stored
// opening city/region and the learner's filter or stored city), so
// "Springfield" vs "springfield, oh" must read as the same place
// while "Springfield" vs "Springfield Township" must not. Normalize
// by lowercasing, collapsing whitespace, dropping a trailing
// comma qualifier (", oh", ", usa"), and stripping trailing
// punctuation. Different names still differ after normalization.
function normalizePlace(value) {
  let text = lower(value).replace(/\s+/g, ' ').trim();
  const comma = text.indexOf(',');
  if (comma >= 0) text = text.slice(0, comma).trim();
  return text.replace(/[.,;:]+$/g, '').trim();
}

function langPrefix(value) {
  return lower(value).split(':')[0].split('-')[0].slice(0, 3);
}

// ── Learner readiness facts (all derived from stored facts) ──────────

async function loadReadiness(client, learnerId) {
  const [verifiedSkills, guides, completions, baselineRows, goalRow, userRows, languages] = await Promise.all([
    portfolio.buildVerifiedSkills(client, learnerId),
    path.loadPublishedGuides(client),
    path.loadCompletions(client, learnerId),
    path.loadBaseline(client, learnerId),
    path.loadCurrentGoal(client, learnerId),
    client.query(
      `SELECT city, state, country, preferred_language FROM users WHERE id = $1`,
      [learnerId],
    ),
    // D-1300 (23): matching scores against every language the learner
    // speaks, not only the preferred one.
    path.loadLearnerLanguages(client, learnerId),
  ]);
  const user = userRows.rows[0] || {};
  const verified = verifiedSkills.filter((s) => s.verified);
  const completedGuides = guides.filter((g) => completions.has(g.id));
  const completedSkills = new Set(completedGuides.flatMap((g) => g.skills.map(lower)));
  const completedCategories = new Set(completedGuides.map((g) => g.category));
  const baseline = new Map(baselineRows.map((r) => [lower(r.skill_name), r.level]));
  const verifiedNames = new Set(verified.map((s) => lower(s.skillName)));
  const band = verified.length >= 3 || completedGuides.length >= 10
    ? 'ready'
    : (verified.length >= 1 || completedGuides.length >= 3 ? 'building' : 'starting');
  return {
    verifiedSkills: verified,
    verifiedNames,
    completedGuides,
    completedSkills,
    completedCategories,
    allGuides: guides,
    baseline,
    goalCategory: goalRow ? (goalRow.category || goalRow.program_category || null) : null,
    preferredLanguage: path.normalizePreferredLanguage(user.preferred_language),
    languages: (Array.isArray(languages) && languages.length
      ? languages
      : [path.normalizePreferredLanguage(user.preferred_language)]),
    location: {
      city: user.city || null,
      state: user.state || null,
      country: user.country || null,
    },
    band,
  };
}

// ── Match parts (D-975) ───────────────────────────────────────────────

function categoryPart(opening, readiness) {
  const department = lower(opening.department);
  const reasons = [];
  if (readiness.goalCategory && lower(readiness.goalCategory) === department) {
    reasons.push('goal_category');
    return { value: 1, reasons };
  }
  if (readiness.completedCategories.has(department)) {
    reasons.push('completed_category');
    return { value: 0.75, reasons };
  }
  if (!readiness.goalCategory) return { value: 0.5, reasons };
  return { value: 0.25, reasons };
}

function credentialStatus(code, readiness) {
  const wanted = lower(code);
  if (readiness.verifiedNames.has(wanted) || readiness.completedSkills.has(wanted)) return 'met';
  if (readiness.baseline.get(wanted) === 'know') return 'self_declared';
  return 'not_shown';
}

function credentialPart(opening, readiness) {
  const required = Array.isArray(opening.required_credentials) ? opening.required_credentials : [];
  const reasons = [];
  if (!required.length) return { value: 1, reasons };
  let met = 0;
  for (const code of required) {
    const status = credentialStatus(code, readiness);
    if (status === 'met') met += 1;
    else if (status === 'self_declared') met += 0.5;
  }
  const value = met / required.length;
  if (value === 1) reasons.push('has_credentials');
  return { value, reasons };
}

function locationPart(opening, readiness) {
  const reasons = [];
  if (lower(opening.workplace_type) === 'remote') {
    reasons.push('remote');
    return { value: 1, reasons };
  }
  const loc = readiness.location;
  if (!loc.city && !loc.state && !loc.country) return { value: 0.5, reasons };
  // G16-B13: the stored city/region and the learner's stored city
  // are both free text; compare normalized, not exact.
  if (loc.city && normalizePlace(opening.city) && normalizePlace(opening.city) === normalizePlace(loc.city)) {
    reasons.push('same_city');
    return { value: 1, reasons };
  }
  if (loc.state && normalizePlace(opening.region) && normalizePlace(opening.region) === normalizePlace(loc.state)) {
    reasons.push('same_region');
    return { value: 0.85, reasons };
  }
  if (loc.country && lower(opening.country_code) && lower(opening.country_code) === lower(loc.country)) {
    reasons.push('same_country');
    return { value: 0.7, reasons };
  }
  return { value: 0.25, reasons };
}

function languagePart(opening, readiness) {
  const required = Array.isArray(opening.required_languages) ? opening.required_languages : [];
  const reasons = [];
  if (!required.length) return { value: 1, reasons };
  // D-1300 (23): a required language counts as met when ANY of the
  // learner's languages matches it — a bilingual learner is no longer
  // scored down for the language they did not pick as preferred.
  const spoken = new Set(
    (readiness.languages || [readiness.preferredLanguage]).map((l) => langPrefix(l)),
  );
  const met = required.filter((lang) => spoken.has(langPrefix(lang))).length;
  const value = met / required.length;
  if (value === 1) reasons.push('speaks_languages');
  return { value, reasons };
}

function experiencePart(opening, readiness) {
  const level = lower(opening.experience_level);
  const reasons = [];
  if (!level || !(level in EXPERIENCE_FIT_LEVELS)) return { value: 1, reasons };
  const needed = EXPERIENCE_FIT_LEVELS[level];
  if (needed === 'any' || BAND_ORDER[readiness.band] >= BAND_ORDER[needed]) {
    reasons.push('experience_fits');
    return { value: 1, reasons };
  }
  return { value: 0, reasons };
}

function scoreOpening(opening, readiness) {
  const parts = {
    category: categoryPart(opening, readiness),
    credential: credentialPart(opening, readiness),
    location: locationPart(opening, readiness),
    language: languagePart(opening, readiness),
    experience: experiencePart(opening, readiness),
  };
  const total = Object.entries(MATCH_WEIGHTS)
    .reduce((sum, [key, weight]) => sum + weight * parts[key].value, 0);
  const reasons = Object.values(parts).flatMap((p) => p.reasons);
  return {
    score: Math.round(total * 100),
    parts: Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, p.value])),
    reasons,
  };
}

// ── Prerequisite gaps (D-977) ─────────────────────────────────────────

function buildGaps(opening, readiness) {
  const gaps = [];
  const required = Array.isArray(opening.required_credentials) ? opening.required_credentials : [];
  for (const code of required) {
    gaps.push({ kind: 'credential', code, required: true, status: credentialStatus(code, readiness) });
  }
  const preferred = Array.isArray(opening.preferred_credentials) ? opening.preferred_credentials : [];
  for (const code of preferred) {
    gaps.push({ kind: 'credential', code, required: false, status: credentialStatus(code, readiness) });
  }
  const languages = Array.isArray(opening.required_languages) ? opening.required_languages : [];
  const spoken = new Set(
    (readiness.languages || [readiness.preferredLanguage]).map((l) => langPrefix(l)),
  );
  for (const lang of languages) {
    gaps.push({
      kind: 'language',
      code: langPrefix(lang),
      required: true,
      status: spoken.has(langPrefix(lang)) ? 'met' : 'not_shown',
    });
  }
  const level = lower(opening.experience_level);
  if (level && level in EXPERIENCE_FIT_LEVELS && EXPERIENCE_FIT_LEVELS[level] !== 'any') {
    const needed = EXPERIENCE_FIT_LEVELS[level];
    gaps.push({
      kind: 'experience',
      code: level,
      required: true,
      status: BAND_ORDER[readiness.band] >= BAND_ORDER[needed] ? 'met' : 'not_shown',
      band: readiness.band,
      neededBand: needed,
    });
  }
  const guideCategory = DEPARTMENT_GUIDE_CATEGORY[lower(opening.department)];
  if (!guideCategory) {
    gaps.push({ kind: 'guides', code: null, required: false, status: 'no_mapped_guides' });
  } else {
    // readiness.allGuides is the published guide catalog (loaded by
    // the caller); pending guides are the ones in this category the
    // learner has not completed.
    const all = readiness.allGuides || [];
    const pending = all
      .filter((g) => g.category === guideCategory && !readiness.completedGuides.some((c) => c.id === g.id))
      .slice(0, 5)
      .map((g) => ({ guideId: String(g.id), title: g.title }));
    const totalPending = all.filter(
      (g) => g.category === guideCategory && !readiness.completedGuides.some((c) => c.id === g.id),
    ).length;
    gaps.push({
      kind: 'guides',
      code: guideCategory,
      required: false,
      status: totalPending === 0 ? 'met' : 'not_shown',
      guides: pending,
      remaining: totalPending,
    });
  }
  return gaps;
}

// ── Public opening summary (shared with shortlist + reminders) ────────

function publicOpeningSummary(opening) {
  if (!opening) return null;
  return {
    id: String(opening.id),
    title: opening.title,
    department: opening.department,
    industry: opening.industry || null,
    experienceLevel: opening.experience_level || null,
    employmentType: opening.employment_type,
    workplaceType: opening.workplace_type,
    countryCode: opening.country_code || null,
    region: opening.region || null,
    city: opening.city || null,
    employerName: opening.employer_name || null,
    isOpen: opening.status === 'open',
  };
}

// An opening is an opportunity only while the public listing would
// show it: open, moderated ok, not internal, inside its window.
// G16-B2 residual: a promoted opening (promoted_until in the future,
// the same predicate the public listing computes is_promoted from)
// is refused here too, so detail, shortlist, and reminder reads by
// id cannot bypass the matched list's promoted exclusion. Callers
// already map a null here to the same 404 as a missing opening.
async function loadOpenOpening(client, openingId, { includePromoted = false } = {}) {
  const { rows } = await client.query(
    `SELECT ${openingBackground.projection('o')}
       FROM career_openings o
      WHERE o.id = $1
        AND o.status = 'open'
        AND o.moderation_status = 'ok'
        AND o.is_internal = FALSE
        AND ($2::boolean OR o.promoted_until IS NULL OR o.promoted_until <= NOW())
        AND (o.opens_at IS NULL OR o.opens_at <= NOW())
        AND (COALESCE(o.applications_close_at, o.closes_at) IS NULL
             OR COALESCE(o.applications_close_at, o.closes_at) >= NOW())`,
    [openingId, includePromoted],
  );
  return rows[0] || null;
}

async function loadOpeningRow(client, openingId) {
  const { rows } = await client.query(
    `SELECT ${openingBackground.projection('o')}, CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE b.business_name END AS employer_name
       FROM career_openings o
       LEFT JOIN businesses b ON b.id = o.business_id
      WHERE o.id = $1`,
    [openingId],
  );
  return rows[0] || null;
}

// ── Location filters (D-976) ──────────────────────────────────────────

function cleanFilters(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = { countryCode: null, region: null, city: null, workplaceTypes: [] };
  if (value.countryCode !== undefined && value.countryCode !== null && value.countryCode !== '') {
    if (typeof value.countryCode !== 'string' || !/^[A-Za-z]{2}$/.test(value.countryCode.trim())) return false;
    out.countryCode = value.countryCode.trim().toUpperCase();
  }
  for (const key of ['region', 'city']) {
    const field = key === 'region' ? 'region' : 'city';
    if (value[field] !== undefined && value[field] !== null && value[field] !== '') {
      if (typeof value[field] !== 'string') return false;
      const text = value[field].trim();
      if (text.length < 1 || text.length > 100) return false;
      out[field] = text;
    }
  }
  if (value.workplaceTypes !== undefined && value.workplaceTypes !== null) {
    if (!Array.isArray(value.workplaceTypes)) return false;
    const seen = new Set();
    for (const w of value.workplaceTypes) {
      if (typeof w !== 'string' || !WORKPLACE_TYPES.includes(w)) return false;
      seen.add(w);
    }
    out.workplaceTypes = [...seen];
  }
  return out;
}

function serializeFilters(row) {
  if (!row) return { countryCode: null, region: null, city: null, workplaceTypes: [] };
  return {
    countryCode: row.country_code || null,
    region: row.region || null,
    city: row.city || null,
    workplaceTypes: Array.isArray(row.workplace_types) ? row.workplace_types : [],
  };
}

async function loadFilters(client, learnerId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_opportunity_filters WHERE learner_id = $1`,
    [learnerId],
  );
  return rows[0] || null;
}

// Stored filters are the defaults; a query param overrides that field
// for this request only.
function effectiveFilters(stored, query) {
  const base = serializeFilters(stored);
  const out = { ...base };
  if (query.country !== undefined && query.country !== '') out.countryCode = String(query.country).toUpperCase().slice(0, 2);
  if (query.region !== undefined && query.region !== '') out.region = String(query.region).slice(0, 100);
  if (query.city !== undefined && query.city !== '') out.city = String(query.city).slice(0, 100);
  if (query.workplace !== undefined && query.workplace !== '') {
    const types = String(query.workplace).split(',').map((w) => w.trim()).filter((w) => WORKPLACE_TYPES.includes(w));
    if (types.length) out.workplaceTypes = types;
  }
  return out;
}

// ── Matched list (D-975 + D-976) ──────────────────────────────────────

// G16-B7: the list pages the scored results, following the public
// listing's page_size pattern (10/20/50, default 20). The page is
// clamped to the last page, so a request past the end renders the
// last page instead of an empty list for a non-empty result.
const MATCH_PAGE_SIZES = Object.freeze([10, 20, 50]);
const MATCH_DEFAULT_PAGE_SIZE = 20;
// G16-B23: the candidate walk is bounded. Scoring stays exact for
// the scanned set (the most recent candidates, the public listing's
// order); when the listing holds more than the cap, the response
// says so (truncated + scanned/total) instead of silently claiming
// a complete match over an unbounded in-memory walk.
const MATCH_MAX_CANDIDATES = 500;

function parseMatchPage(query) {
  const pageSize = MATCH_PAGE_SIZES.includes(Number(query.page_size))
    ? Number(query.page_size)
    : MATCH_DEFAULT_PAGE_SIZE;
  const page = Math.min(Math.max(Number.parseInt(query.page, 10) || 1, 1), 500);
  return { page, pageSize };
}

async function listMatchedOpenings(learnerId, query = {}) {
  const readiness = await loadReadiness(pool, learnerId);
  const stored = await loadFilters(pool, learnerId);
  const filters = effectiveFilters(stored, query);
  const listQuery = {};
  if (filters.countryCode) listQuery.country = filters.countryCode;
  if (filters.workplaceTypes.length === 1) listQuery.workplace = filters.workplaceTypes[0];
  else if (filters.workplaceTypes.length > 1) listQuery.workplaces = filters.workplaceTypes.join(',');
  if (query.department && DEPARTMENTS.includes(String(query.department))) listQuery.department = query.department;
  if (query.industry) listQuery.industry = String(query.industry);
  if (query.experience && EXPERIENCE_LEVELS.includes(String(query.experience))) listQuery.experience = query.experience;
  if (query.q) listQuery.q = String(query.q).slice(0, 120);
  // G16-B7: score the candidate set first, then page. The public
  // listing pages at 50, so walk its pages instead of capping at
  // the newest 50 before scoring, which hid older high-match
  // openings. G16-B23: the walk stops at MATCH_MAX_CANDIDATES; the
  // listing's own total rides back so truncation is honest.
  const candidates = [];
  let pageNo = 1;
  let pages = 1;
  let candidatesTotal = 0;
  do {
    const res = await openings.listPublic(pool, { ...listQuery, page: pageNo, page_size: 50 });
    candidates.push(...res.openings);
    pages = res.pages || 1;
    if (Number.isFinite(res.total)) candidatesTotal = res.total;
    pageNo += 1;
  } while (pageNo <= pages && candidates.length < MATCH_MAX_CANDIDATES);
  const scanned = candidates.slice(0, MATCH_MAX_CANDIDATES);
  const candidatesScanned = scanned.length;
  if (!candidatesTotal) candidatesTotal = candidatesScanned;
  const truncated = candidatesScanned < candidatesTotal;
  // G16-B2: promoted openings never enter the learner list. The
  // public listing returns them inside `openings` as well as in its
  // own labeled `promoted` list, so exclude them here by the
  // is_promoted flag instead of trusting the listing shape.
  let matched = scanned.filter((o) => !o.is_promoted);
  // City and region filter in memory: the public listing has no
  // city/region text filter (D-976). A remote opening always passes.
  // G16-B13: compare normalized on both sides.
  if (filters.city) {
    const city = normalizePlace(filters.city);
    matched = matched.filter((o) => lower(o.workplace_type) === 'remote' || normalizePlace(o.city) === city);
  }
  if (filters.region) {
    const region = normalizePlace(filters.region);
    matched = matched.filter((o) => lower(o.workplace_type) === 'remote' || normalizePlace(o.region) === region);
  }
  const items = matched.map((o) => {
    const match = scoreOpening(o, readiness);
    return { opening: publicOpeningSummary({ ...o, status: 'open' }), match };
  });
  items.sort((a, b) => b.match.score - a.match.score || a.opening.title.localeCompare(b.opening.title));
  const { page: requestedPage, pageSize } = parseMatchPage(query);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  return {
    readiness: {
      band: readiness.band,
      verifiedSkills: readiness.verifiedSkills.map((s) => s.skillName),
      completedGuides: readiness.completedGuides.length,
      goalCategory: readiness.goalCategory,
      location: readiness.location,
    },
    filters,
    total,
    // G16-B23: total counts matches inside the scanned set only;
    // truncated says the listing held more candidates than scanned.
    truncated,
    candidatesScanned,
    candidatesTotal,
    page,
    pageSize,
    pages: totalPages,
    openings: items.slice((page - 1) * pageSize, page * pageSize),
  };
}

async function getMatchedOpening(learnerId, openingId, opts = {}) {
  const readiness = await loadReadiness(pool, learnerId);
  const opening = await loadOpenOpening(pool, openingId, opts);
  if (!opening) return null;
  const row = await loadOpeningRow(pool, openingId);
  return {
    opening: publicOpeningSummary(row),
    match: scoreOpening(opening, readiness),
    gaps: buildGaps(opening, readiness),
  };
}

module.exports = {
  MATCH_WEIGHTS,
  DEPARTMENT_GUIDE_CATEGORY,
  BAND_ORDER,
  MATCH_PAGE_SIZES,
  MATCH_DEFAULT_PAGE_SIZE,
  MATCH_MAX_CANDIDATES,
  normalizePlace,
  loadReadiness,
  scoreOpening,
  buildGaps,
  publicOpeningSummary,
  loadOpenOpening,
  loadOpeningRow,
  cleanFilters,
  serializeFilters,
  loadFilters,
  effectiveFilters,
  listMatchedOpenings,
  getMatchedOpening,
  pool,
};
