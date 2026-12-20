// server/controllers/profileSlugController.js
// Vanity profile slugs: availability checks, root-slug resolution, and owner
// claim endpoints. Helpers claim via /api/helper-profile/slug (their own
// profile). Businesses claim via /api/businesses/:id/slug (requires business
// access). A claimed slug's canonical URL is the root /:slug (D-2361), and
// the namespace is shared across helpers and businesses (D-2362): a slug
// taken or previously used by either type can never be claimed by the other.

'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const {
  validateSlug,
  suggestSlugs,
  rootSlugPath,
  SLUG_CHANGE_COOLDOWN_MS,
} = require('../utils/profileSlug');
const { resolveRootSlug } = require('../services/profileSlugResolver');

const TABLES = {
  helper: 'helper_profiles',
  business: 'businesses',
};

function tableFor(type) {
  const table = TABLES[type];
  if (!table) {
    const err = new Error('type must be "helper" or "business"');
    err.status = 400;
    throw err;
  }
  return table;
}

// One namespace (D-2362): check both profile tables and both slug histories,
// excluding only the claiming profile itself. `query` lets the claim path
// re-check inside its transaction after taking the per-slug advisory lock.
async function slugTaken(type, slug, { excludeUserId = null, excludeBusinessId = null, query = pool.query.bind(pool), strictHistory = false } = {}) {
  tableFor(type);
  const helper = await query(
'SELECT 1 FROM helper_profiles WHERE profile_slug = $1 AND ($2::uuid IS NULL OR user_id <> $2::uuid) LIMIT 1',
    [slug, excludeUserId || null],
  );
  if (helper.rows.length > 0) return true;
  const business = await query(
'SELECT 1 FROM businesses WHERE profile_slug = $1 AND ($2::bigint IS NULL OR id <> $2::bigint) LIMIT 1',
    [slug, excludeBusinessId != null ? Number(excludeBusinessId) : null],
  );
  if (business.rows.length > 0) return true;
  // A slug another profile used before stays reserved for that profile
  // forever (old links resolve, nobody can hijack the name), across types.
  try {
    const ownerType = excludeUserId ? 'helper' : (excludeBusinessId != null ? 'business' : null);
    const ownerKey = excludeUserId ? String(excludeUserId)
      : (excludeBusinessId != null ? String(excludeBusinessId) : null);
    const hist = await query(
      `SELECT 1 FROM profile_slug_history
        WHERE slug = $1
          AND ($2::text IS NULL OR profile_type <> $2 OR profile_key <> $3) LIMIT 1`,
      [slug, ownerType, ownerKey],
    );
    return hist.rows.length > 0;
  } catch (err) {
    // Inside the claim transaction a failed history check must fail closed:
    // swallowing it would leave the transaction aborted and COMMIT would
    // silently roll the claim back.
    if (strictHistory) throw err;
    return false;
  }
}

// GET /api/profile-slugs/check?slug=mike-plumber&type=helper
// Public. Reports whether a slug is claimable and suggests alternatives.
async function checkSlugAvailability(req, res, next) {
  try {
    const type = String(req.query.type || 'helper').toLowerCase();
    tableFor(type);
    const { slug, ok, reason } = validateSlug(req.query.slug);

    if (!ok) {
      return res.json({ slug, type, available: false, reason, suggestions: [] });
    }

    const taken = await slugTaken(type, slug);
    const suggestions = taken
      ? await suggestSlugs(slug, {
          count: 3,
          isTaken: (candidate) => slugTaken(type, candidate),
        })
      : [];

    return res.json({
      slug,
      type,
      available: !taken,
      reason: taken ? 'taken' : undefined,
      suggestions,
    });
  } catch (err) {
    return next(err);
  }
}

// GET /api/profile-slugs/resolve/:slug
// Public. Resolves a root slug to its owning public profile. Ambiguous
// pre-existing duplicates return both candidates with typed paths (D-2363);
// unknown, reserved, and non-public slugs are a plain 404.
async function resolveSlug(req, res, next) {
  try {
    const resolved = await resolveRootSlug(req.params.slug);
    if (resolved.status === 'found') {
      return res.json({
        slug: resolved.slug,
        status: 'found',
        profile: resolved.profile,
        canonicalPath: resolved.canonicalPath,
        redirectPath: resolved.redirectPath,
      });
    }
    if (resolved.status === 'ambiguous') {
      return res.json({
        slug: resolved.slug,
        status: 'ambiguous',
        candidates: resolved.candidates,
      });
    }
    return res.status(404).json({ error: 'Profile not found', code: 'slug_not_found' });
  } catch (err) {
    return next(err);
  }
}

async function claimSlug({ type, slug, userId, businessId }) {
  const table = tableFor(type);
  const idColumn = type === 'helper' ? 'user_id' : 'id';
  const idValue = type === 'helper' ? userId : businessId;

  // Serialize claims for one slug across both tables (D-2362): the advisory
  // lock plus the in-transaction re-check close the helper-vs-business race
  // that per-table unique indexes cannot see. History is written in the same
  // transaction so a replaced slug can never be lost or hijacked.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`profile-slug:${slug}`]);

    const { rows } = await client.query(
      `SELECT profile_slug, profile_slug_updated_at FROM ${table} WHERE ${idColumn} = $1`,
      [idValue]
    );
    const current = rows[0] || {};

    if (current.profile_slug === slug) {
      await client.query('COMMIT');
      return { slug, unchanged: true, changeAvailableAt: null };
    }

    if (current.profile_slug_updated_at) {
      const nextChangeAt = new Date(current.profile_slug_updated_at).getTime() + SLUG_CHANGE_COOLDOWN_MS;
      if (Date.now() < nextChangeAt) {
        const err = new Error('Slug was changed recently');
        err.status = 429;
        err.code = 'slug_cooldown';
        err.changeAvailableAt = new Date(nextChangeAt).toISOString();
        throw err;
      }
    }

    const taken = await slugTaken(type, slug, {
      excludeUserId: type === 'helper' ? userId : null,
      excludeBusinessId: type === 'business' ? businessId : null,
      query: client.query.bind(client),
      strictHistory: true,
    });
    if (taken) {
      const err = new Error('Slug is already taken');
      err.status = 409;
      err.code = 'slug_taken';
      throw err;
    }

    try {
      if (type === 'helper') {
        await client.query(
          `INSERT INTO helper_profiles (user_id, profile_slug, profile_slug_updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (user_id)
           DO UPDATE SET profile_slug = EXCLUDED.profile_slug,
                         profile_slug_updated_at = NOW()`,
          [userId, slug]
        );
      } else {
        const updated = await client.query(
          `UPDATE businesses
           SET profile_slug = $2, profile_slug_updated_at = NOW()
           WHERE id = $1`,
          [businessId, slug]
        );
        if (updated.rowCount === 0) {
          const err = new Error('Business not found');
          err.status = 404;
          throw err;
        }
      }
    } catch (err) {
      // Race: someone claimed the slug between check and claim.
      if (err.code === '23505') {
        const takenErr = new Error('Slug is already taken');
        takenErr.status = 409;
        takenErr.code = 'slug_taken';
        throw takenErr;
      }
      throw err;
    }

    if (current.profile_slug && current.profile_slug !== slug) {
      await client.query(
        `INSERT INTO profile_slug_history (profile_type, profile_key, slug)
         VALUES ($1, $2, $3)
         ON CONFLICT (profile_type, slug) DO UPDATE SET profile_key = EXCLUDED.profile_key, replaced_at = NOW()`,
        [type, String(idValue), current.profile_slug]
      );
    }
    await client.query('COMMIT');
    return { slug, unchanged: false, changeAvailableAt: null };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  } finally {
    client.release();
  }
}

function handleClaimError(err, res, next) {
  if (err.status === 409 || err.status === 429 || err.status === 404) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
      changeAvailableAt: err.changeAvailableAt || undefined,
    });
  }
  return next(err);
}

// PUT /api/helper-profile/slug  { slug }  — helperOnly
async function setHelperSlug(req, res, next) {
  try {
    const { slug, ok, reason } = validateSlug(req.body && req.body.slug);
    if (!ok) {
      return res.status(400).json({ error: `Invalid slug: ${reason}`, code: `slug_${reason}` });
    }
    if (await slugTaken('helper', slug, { excludeUserId: req.user.id })) {
      const suggestions = await suggestSlugs(slug, {
        count: 3,
        isTaken: (candidate) => slugTaken('helper', candidate, { excludeUserId: req.user.id }),
      });
      return res.status(409).json({ error: 'Slug is already taken', code: 'slug_taken', suggestions });
    }
    const result = await claimSlug({ type: 'helper', slug, userId: req.user.id });
    return res.json({ ok: true, ...result, profileUrl: rootSlugPath(slug) });
  } catch (err) {
    if (err.status) return handleClaimError(err, res, next);
    logger.error({ err }, 'setHelperSlug failed');
    return next(err);
  }
}

// PUT /api/businesses/:id/slug  { slug }  — bizIdAccess()
async function setBusinessSlug(req, res, next) {
  try {
    const businessId = Number(req.params.id);
    if (!Number.isInteger(businessId)) {
      return res.status(400).json({ error: 'Invalid business id' });
    }
    const { slug, ok, reason } = validateSlug(req.body && req.body.slug);
    if (!ok) {
      return res.status(400).json({ error: `Invalid slug: ${reason}`, code: `slug_${reason}` });
    }
    if (await slugTaken('business', slug, { excludeBusinessId: businessId })) {
      const suggestions = await suggestSlugs(slug, {
        count: 3,
        isTaken: (candidate) => slugTaken('business', candidate, { excludeBusinessId: businessId }),
      });
      return res.status(409).json({ error: 'Slug is already taken', code: 'slug_taken', suggestions });
    }
    const result = await claimSlug({ type: 'business', slug, businessId });
    return res.json({ ok: true, ...result, profileUrl: rootSlugPath(slug) });
  } catch (err) {
    if (err.status) return handleClaimError(err, res, next);
    logger.error({ err }, 'setBusinessSlug failed');
    return next(err);
  }
}

module.exports = {
  checkSlugAvailability,
  resolveSlug,
  setHelperSlug,
  setBusinessSlug,
  slugTaken,
};
