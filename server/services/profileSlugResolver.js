'use strict';

// Root slug identity/routing resolver (D-2361..D-2363).
//
// One door for "which public profile owns this slug": current slugs on
// helper_profiles and businesses plus profile_slug_history (replaced slugs
// resolve forever). A claimed slug's canonical URL is /:slug; legacy typed
// URLs redirect there. The same slug may pre-exist on both a helper and a
// business (separate namespaces before the root checkpoint): the resolver
// reports that as ambiguous and never guesses, so /:slug renders a chooser
// and typed URLs keep rendering their own profile. New claims check both
// namespaces (profileSlugController), so ambiguity cannot grow.
//
// Visibility mirrors the public profile endpoints: a profile that would 404
// on its typed public page does not resolve at the root either, and its
// existence is not leaked through the chooser.

const pool = require('../db');
const accessFlags = require('./access/flags');
const { validateSlug, rootSlugPath, typedProfilePath } = require('../utils/profileSlug');

function helperStandingPredicate(alias = 'u') {
  const legacy = `${alias}.role IN ('helper', 'helper_pro', 'broker')`;
  if (!accessFlags.projectionEnabled()) return legacy;
  return `(${legacy}
    OR EXISTS (
      SELECT 1 FROM access_grants ag
       WHERE ag.user_id = ${alias}.id
         AND ag.capability = 'helper.offer_services'
         AND ag.subject_type = 'self'
         AND ag.status = 'active'
         AND (ag.expires_at IS NULL OR ag.expires_at > NOW())
    ))`;
}

const HELPER_PUBLIC_WHERE = `
  u.deleted_at IS NULL
  AND u.is_active = TRUE
  AND u.email_verified = TRUE
  AND u.onboarding_completed = TRUE
  AND hp.is_listed IS TRUE
  AND COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE`;

const BUSINESS_PUBLIC_WHERE = `
  b.deleted_at IS NULL
  AND u.deleted_at IS NULL
  AND b.is_active = TRUE
  AND b.is_listed = TRUE
  AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
  AND b.setup_status = 'active'
  AND b.business_kind = 'service'
  AND u.is_active = TRUE
  AND u.email_verified = TRUE
  AND u.onboarding_completed = TRUE`;

function helperCandidate(row, viaHistory) {
  const slug = row.profile_slug ? String(row.profile_slug).toLowerCase() : null;
  return {
    type: 'helper',
    id: row.user_id,
    slug,
    displayName: row.primary_business_name
      || [row.first_name, row.last_name].filter(Boolean).join(' ')
      || null,
    viaHistory: Boolean(viaHistory),
  };
}

function businessCandidate(row, viaHistory) {
  const slug = row.profile_slug ? String(row.profile_slug).toLowerCase() : null;
  return {
    type: 'business',
    id: row.id,
    slug,
    displayName: row.business_name || null,
    viaHistory: Boolean(viaHistory),
  };
}

async function currentHelperBySlug(query, slug) {
  const { rows } = await query(
    `SELECT hp.user_id, hp.profile_slug, u.first_name, u.last_name,
            pb.business_name AS primary_business_name
       FROM helper_profiles hp
       JOIN users u ON u.id = hp.user_id
       LEFT JOIN businesses pb ON pb.user_id = u.id AND pb.is_primary = TRUE AND pb.is_active = TRUE
      WHERE hp.profile_slug = $1
        AND ${HELPER_PUBLIC_WHERE}
        AND ${helperStandingPredicate('u')}
      LIMIT 1`,
    [slug],
  );
  return rows[0] ? helperCandidate(rows[0], false) : null;
}

async function currentBusinessBySlug(query, slug) {
  const { rows } = await query(
    `SELECT b.id, b.profile_slug, b.business_name
       FROM businesses b
       JOIN users u ON u.id = b.user_id
      WHERE b.profile_slug = $1
        AND ${BUSINESS_PUBLIC_WHERE}
      LIMIT 1`,
    [slug],
  );
  return rows[0] ? businessCandidate(rows[0], false) : null;
}

async function historyCandidates(query, slug) {
  let rows;
  try {
    ({ rows } = await query(
      `SELECT profile_type, profile_key FROM profile_slug_history WHERE slug = $1`,
      [slug],
    ));
  } catch {
    return [];
  }
  const candidates = [];
  for (const row of rows || []) {
    if (row.profile_type === 'helper') {
      // eslint-disable-next-line no-await-in-loop
      const { rows: found } = await query(
        `SELECT hp.user_id, hp.profile_slug, u.first_name, u.last_name,
                pb.business_name AS primary_business_name
           FROM helper_profiles hp
           JOIN users u ON u.id = hp.user_id
           LEFT JOIN businesses pb ON pb.user_id = u.id AND pb.is_primary = TRUE AND pb.is_active = TRUE
          WHERE hp.user_id = $1::uuid
            AND ${HELPER_PUBLIC_WHERE}
            AND ${helperStandingPredicate('u')}
          LIMIT 1`,
        [String(row.profile_key)],
      );
      if (found[0]) candidates.push(helperCandidate(found[0], true));
    } else if (row.profile_type === 'business') {
      const businessId = Number(row.profile_key);
      if (!Number.isInteger(businessId)) continue;
      // eslint-disable-next-line no-await-in-loop
      const { rows: found } = await query(
        `SELECT b.id, b.profile_slug, b.business_name
           FROM businesses b
           JOIN users u ON u.id = b.user_id
          WHERE b.id = $1
            AND ${BUSINESS_PUBLIC_WHERE}
          LIMIT 1`,
        [businessId],
      );
      if (found[0]) candidates.push(businessCandidate(found[0], true));
    }
  }
  return candidates;
}

// Resolve one slug across both namespaces.
// Returns one of:
//   { status: 'invalid'|'reserved'|'not_found', slug }
//   { status: 'found', slug, profile, canonicalPath, redirectPath|null }
//   { status: 'ambiguous', slug, candidates }  (candidates carry typed paths)
// redirectPath is set when the requested slug is a replaced (history) slug
// or differs only by case from the current slug.
async function resolveRootSlug(rawSlug, query = pool.query.bind(pool)) {
  const { ok, slug, reason } = validateSlug(rawSlug);
  if (!ok) {
    return { status: reason === 'reserved' ? 'reserved' : 'invalid', slug, reason };
  }

  const [helper, business, history] = await Promise.all([
    currentHelperBySlug(query, slug),
    currentBusinessBySlug(query, slug),
    historyCandidates(query, slug),
  ]);

  // D-3120 duplicate rename: a current owner wins over another profile's
  // history for the same slug. That state only arises when a pre-existing
  // cross-type duplicate renames away: the remaining owner must become the
  // sole root resolution, not stay ambiguous forever. History still blocks
  // reclaim (profileSlugController.slugTaken) and still resolves when no
  // profile currently owns the slug.
  const current = [helper, business].filter(Boolean);
  const effectiveHistory = current.length
    ? history.filter((candidate) => current.some(
      (owner) => owner.type === candidate.type && String(owner.id) === String(candidate.id),
    ))
    : history;
  const byKey = new Map();
  for (const candidate of [...current, ...effectiveHistory]) {
    if (!candidate) continue;
    const key = `${candidate.type}:${candidate.id}`;
    const existing = byKey.get(key);
    // A current-slug match wins over a history match for the same profile.
    if (!existing || (existing.viaHistory && !candidate.viaHistory)) {
      byKey.set(key, candidate);
    }
  }
  const candidates = [...byKey.values()];

  if (candidates.length === 0) return { status: 'not_found', slug };

  if (candidates.length > 1) {
    return {
      status: 'ambiguous',
      slug,
      candidates: candidates.map((candidate) => ({
        ...candidate,
        canonicalPath: typedProfilePath(candidate.type, candidate.slug, candidate.id),
      })),
    };
  }

  const profile = candidates[0];
  const canonicalPath = profile.slug
    ? rootSlugPath(profile.slug)
    : typedProfilePath(profile.type, null, profile.id);
  const requested = String(rawSlug || '').trim();
  const redirectPath = requested !== profile.slug ? canonicalPath : null;
  return {
    status: 'found',
    slug,
    profile: { ...profile, canonicalPath },
    canonicalPath,
    redirectPath,
  };
}

// Canonical path for one known profile, ambiguity-aware: the root slug when
// this profile solely owns it, otherwise its typed path (D-2363). Used by
// profile payloads so client canonicalization never bounces a typed page
// into the root chooser.
async function canonicalPathForProfile(type, slug, id, query = pool.query.bind(pool)) {
  if (!slug) return typedProfilePath(type, null, id);
  let resolved;
  try {
    resolved = await resolveRootSlug(slug, query);
  } catch {
    // Canonicalization must never break the profile payload: typed path
    // still resolves and redirects once the resolver is healthy again.
    return typedProfilePath(type, slug, id);
  }
  if (resolved.status === 'found' && resolved.profile.type === type
    && String(resolved.profile.id) === String(id)) {
    return resolved.canonicalPath;
  }
  return typedProfilePath(type, slug, id);
}

module.exports = {
  resolveRootSlug,
  canonicalPathForProfile,
};
