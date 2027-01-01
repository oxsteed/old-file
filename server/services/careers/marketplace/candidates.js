'use strict';

// New-matching-candidate alerts and talent shortlists
// (docs/careers/marketplace.md §13). Both sit on top of the existing
// talent-search consent model: only workers whose profile visibility is
// "searchable" (or who already worked with the business, for shortlists)
// are ever counted or listed; mutes, bans and search locks apply.
// Alert notices carry a COUNT and the alert name only — never names,
// distances or facts — and link back to the logged talent search.

const { AppError } = require('../../../middleware/errorHandler');
const { codeList } = require('../validation');
const { locationsInScope, resolveHiringAccess, resolveAgencyAccess } = require('../access');
const { businessPoint, isKnownTo } = require('../talent');
const { logAccess } = require('../shareLedger');
const plans = require('./plans');
const { deliver } = require('./delivery');
const { hiringWorkspaceUrl } = require('../notify');
const { cleanUserText, requireId, notFound } = require('./common');

const MAX_RADIUS_KM = 100;

// Domain 9 cost audit (2026-11-13) item 6: one broad alert could insert
// 100k hits per hourly run. Cap the hits inserted per alert per run; a run
// that hits the cap is flagged on the alert row (last_run_truncated) so the
// dropped matches are visible instead of silent.
const MAX_HITS_PER_ALERT_RUN = 1000;

// Shared match predicate for the hits INSERT and the truncation probe
// below. Parameters: $1 alert_id, $2 business_id, $3 longitude, $4 latitude,
// $5 radius metres, $6 skill codes, $7 available_now only.
const CANDIDATE_MATCH_SQL = `
  FROM career_profiles p
  JOIN career_profile_share_current sc ON sc.user_id = p.user_id AND sc.visibility = 'searchable'
  JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL AND COALESCE(u.is_banned, FALSE) = FALSE
  JOIN geo_postal_centroids gc ON gc.id = p.postal_centroid_id
 WHERE ST_DWithin(gc.geog, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, $5)
   AND NOT EXISTS (SELECT 1 FROM career_profile_mutes m WHERE m.user_id = p.user_id AND m.business_id = $2)
   AND NOT EXISTS (SELECT 1 FROM business_members bm WHERE bm.business_id = $2 AND bm.member_id = p.user_id AND bm.status = 'active')
   AND (cardinality($6::text[]) = 0 OR p.skill_codes && $6::text[] OR p.desired_roles && $6::text[])
   AND (NOT $7::boolean OR p.available_now_until > NOW())`;

async function parseAlert(db, access, body) {
  const name = cleanUserText(body.name, 80).text;
  if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name this alert' });
  const c = body.criteria && typeof body.criteria === 'object' ? body.criteria : {};
  const radius = c.radius_km == null ? 25 : Number(c.radius_km);
  if (!Number.isFinite(radius) || radius < 1 || radius > MAX_RADIUS_KM) throw new AppError('Validation failed', 400, 'validation_failed', { 'criteria.radius_km': `Between 1 and ${MAX_RADIUS_KM} km` });
  const near = c.near_location === 'business' ? 'business' : Number(c.near_location);
  if (near === 'business' && !locationsInScope(access, [])) throw notFound('Store not found');
  if (near !== 'business') {
    if (!Number.isInteger(near) || near <= 0) throw new AppError('Validation failed', 400, 'validation_failed', { 'criteria.near_location': 'Pick a store or your business location' });
    const { rows: [store] } = await db.query(
      `SELECT l.id FROM restaurant_locations l JOIN food_restaurants fr ON fr.id = l.restaurant_id WHERE l.id = $1 AND fr.business_id = $2`,
      [near, access.businessId]
    );
    if (!store || !locationsInScope(access, [near])) throw notFound('Store not found');
  }
  let openingId = null;
  if (body.opening_id != null && body.opening_id !== '') {
    openingId = requireId(body.opening_id, 'Opening not found');
    const { rows: [o] } = await db.query('SELECT id, location_ids, posted_by_agency_id FROM career_openings WHERE id = $1 AND business_id = $2', [openingId, access.businessId]);
    if (!o || !locationsInScope(access, o.location_ids) || (access.scope?.mode === 'agency' && String(o.posted_by_agency_id) !== String(access.agencyBusinessId))) throw notFound('Opening not found');
  }
  if (access.scope?.mode === 'agency' && !openingId) throw notFound('Opening not found');
  return {
    name,
    openingId,
    criteria: { near_location: near, radius_km: radius, skills: codeList(c.skills, 10), available_now: Boolean(c.available_now) },
  };
}

function alertScope(access, params) {
  if (access.isOwner || ['business','brand'].includes(access.scope?.mode)) return '';
  if (access.scope?.mode === 'agency') {
    params.push(access.agencyBusinessId);
    return ` AND EXISTS (SELECT 1 FROM career_openings o WHERE o.id=a.opening_id AND o.business_id=a.business_id AND o.posted_by_agency_id=$${params.length})`;
  }
  params.push(access.scope?.locationIds || []);
  const p = '$'+params.length;
  return ` AND a.criteria->>'near_location'=ANY(${p}::bigint[]::text[])
    AND (a.opening_id IS NULL OR EXISTS (SELECT 1 FROM career_openings o WHERE o.id=a.opening_id AND o.business_id=a.business_id AND cardinality(o.location_ids)>0 AND o.location_ids <@ ${p}::bigint[]))`;
}

async function listAlerts(db, access) {
  const params = [access.businessId];
  const scope = alertScope(access, params);
  const { rows } = await db.query(
    `SELECT a.id, a.name, a.opening_id, a.criteria, a.paused, a.last_run_at, a.last_run_truncated, a.last_run_hits, a.created_at,
            (SELECT COUNT(*)::int FROM career_candidate_alert_hits h WHERE h.alert_id = a.id) AS matched
       FROM career_candidate_alerts a WHERE a.business_id = $1${scope} ORDER BY a.created_at DESC`,
    params
  );
  return rows;
}

async function createAlert(db, { access, actor, body }) {
  const v = await parseAlert(db, access, body);
  const { rows: [{ n }] } = await db.query('SELECT COUNT(*)::int AS n FROM career_candidate_alerts WHERE business_id = $1', [access.businessId]);
  await plans.assertWithin(db, access.businessId, 'candidate_alerts', n);
  const { rows: [row] } = await db.query(
    `INSERT INTO career_candidate_alerts (business_id, opening_id, created_by, name, criteria) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [access.businessId, v.openingId, actor.id, v.name, JSON.stringify(v.criteria)]
  );
  return row;
}

async function updateAlert(db, { access, alertId, body }) {
  const id = requireId(alertId, 'Alert not found');
  const params = [id, access.businessId];
  const scope = alertScope(access, params);
  const { rows: [existing] } = await db.query(`SELECT a.* FROM career_candidate_alerts a WHERE a.id=$1 AND a.business_id=$2${scope} FOR UPDATE OF a`, params);
  if (!existing) throw notFound('Alert not found');
  const v = body.criteria || body.name || Object.hasOwn(body,'opening_id') ? await parseAlert(db, access, { name: existing.name, criteria: existing.criteria, opening_id: existing.opening_id, ...body }) : null;
  const { rows: [row] } = await db.query(
    `UPDATE career_candidate_alerts SET name = COALESCE($3, name), criteria = COALESCE($4, criteria), paused = COALESCE($5, paused), opening_id = CASE WHEN $6 THEN $7 ELSE opening_id END
      WHERE id = $1 AND business_id = $2 RETURNING *`,
    [id, access.businessId, v?.name || null, v ? JSON.stringify(v.criteria) : null, typeof body.paused === 'boolean' ? body.paused : null, Boolean(v), v?.openingId ?? null]
  );
  return row;
}

async function deleteAlert(db, { access, alertId }) {
  const params = [requireId(alertId, 'Alert not found'), access.businessId];
  const scope = alertScope(access, params);
  const { rowCount } = await db.query(`DELETE FROM career_candidate_alerts a WHERE a.id=$1 AND a.business_id=$2${scope}`, params);
  if (!rowCount) throw notFound('Alert not found');
  return { deleted: true };
}

// The scope may change after scheduling; do not deliver a store alert
// to a departed or reassigned creator. A linked agency must still hold
// the sourcing grant and its exact opening. This is a read-only recheck.
async function creatorMayReceive(db, alert) {
  if (!alert.created_by) return false;
  let access=await resolveHiringAccess({id:alert.created_by},alert.business_id,{db});
  if(!access?.canHire)access=await resolveAgencyAccess({id:alert.created_by},alert.business_id,'source_talent',{db});
  if(!access?.canHire)return false;
  const params=[alert.id,alert.business_id];
  const scope=alertScope(access,params);
  const {rows}=await db.query(`SELECT 1 FROM career_candidate_alerts a WHERE a.id=$1 AND a.business_id=$2 AND NOT a.paused${scope}`,params);
  return Boolean(rows.length);
}

async function pointFor(db, alert) {
  const near = alert.criteria?.near_location;
  if (near === 'business') return businessPoint(db, alert.business_id);
  const { rows: [l] } = await db.query('SELECT l.latitude,l.longitude FROM restaurant_locations l JOIN food_restaurants fr ON fr.id=l.restaurant_id WHERE l.id=$1 AND fr.business_id=$2', [near,alert.business_id]);
  return l && l.latitude != null ? { latitude: Number(l.latitude), longitude: Number(l.longitude) } : null;
}

/** Hourly job: count new searchable matches per alert and notify the creator. */
async function runCandidateAlerts(db, { limit = 200 } = {}) {
  const { rows: alerts } = await db.query(
    `SELECT a.* FROM career_candidate_alerts a JOIN businesses b ON b.id = a.business_id
      WHERE NOT a.paused AND b.is_business_verified = TRUE AND b.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM career_talent_search_locks k WHERE k.business_id = a.business_id AND k.released_at IS NULL)
        AND a.last_run_at < NOW() - INTERVAL '55 minutes'
      ORDER BY a.last_run_at LIMIT $1`,
    [limit]
  );
  let notified = 0;
  let truncated = 0;
  for (const alert of alerts) {
    const point = await pointFor(db, alert);
    const startedAt = new Date();
    let hits = [];
    let runTruncated = false;
    if (point) {
      const c = alert.criteria || {};
      const matchParams = [alert.id, alert.business_id, point.longitude, point.latitude, Number(c.radius_km || 25) * 1000, c.skills || [], Boolean(c.available_now)];
      ({ rows: hits } = await db.query(
        `INSERT INTO career_candidate_alert_hits (alert_id, user_id)
         SELECT $1, p.user_id ${CANDIDATE_MATCH_SQL}
          LIMIT $8
         ON CONFLICT DO NOTHING
         RETURNING user_id`,
        [...matchParams, MAX_HITS_PER_ALERT_RUN]
      ));
      // Only a run that filled the cap can have dropped matches; probe for
      // one more new match instead of paying a full COUNT on every run.
      if (hits.length >= MAX_HITS_PER_ALERT_RUN) {
        const { rows: [more] } = await db.query(
          `SELECT 1 ${CANDIDATE_MATCH_SQL}
            AND NOT EXISTS (SELECT 1 FROM career_candidate_alert_hits h WHERE h.alert_id = $1 AND h.user_id = p.user_id)
           LIMIT 1`,
          matchParams
        );
        runTruncated = Boolean(more);
      }
      if (runTruncated) truncated += 1;
      if (hits.length && alert.created_by && await creatorMayReceive(db,alert)) {
        const r = await deliver(db, {
          userId: alert.created_by,
          type: 'career_candidate_alert',
          params: { count: hits.length, alertName: alert.name },
          actionUrl: hiringWorkspaceUrl({ businessId: alert.business_id, hireTab: 'talent', alert: alert.id }),
          deliveryKey: `career_cand_alert:${alert.id}:${startedAt.toISOString().slice(0, 13)}`,
          channels: ['in_app', 'email', 'push'],
        });
        if (r.inserted) notified += 1;
      }
    }
    await db.query(
      'UPDATE career_candidate_alerts SET last_run_at = $2, last_run_truncated = $3, last_run_hits = $4 WHERE id = $1',
      [alert.id, startedAt, runTruncated, hits.length]
    );
  }
  return { alerts: alerts.length, notified, truncated };
}

// ── Shortlists ──────────────────────────────────────────────────────────────

async function listShortlists(db, businessId) {
  const { rows } = await db.query(
    `SELECT s.id, s.name, s.created_at, (SELECT COUNT(*)::int FROM career_talent_shortlist_members m WHERE m.shortlist_id = s.id) AS members
       FROM career_talent_shortlists s WHERE s.business_id = $1 AND s.deleted_at IS NULL ORDER BY s.created_at DESC`,
    [businessId]
  );
  return rows;
}

async function createShortlist(db, { access, actor, body }) {
  const name = cleanUserText(body.name, 80).text;
  if (!name) throw new AppError('Validation failed', 400, 'validation_failed', { name: 'Name this list' });
  const { rows: [{ n }] } = await db.query('SELECT COUNT(*)::int AS n FROM career_talent_shortlists WHERE business_id = $1 AND deleted_at IS NULL', [access.businessId]);
  await plans.assertWithin(db, access.businessId, 'shortlists', n);
  const { rows: [row] } = await db.query(
    'INSERT INTO career_talent_shortlists (business_id, name, created_by) VALUES ($1, $2, $3) RETURNING id, name, created_at',
    [access.businessId, name, actor.id]
  );
  return row;
}

async function deleteShortlist(db, { access, shortlistId }) {
  const { rowCount } = await db.query(
    'UPDATE career_talent_shortlists SET deleted_at = NOW() WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL',
    [requireId(shortlistId, 'List not found'), access.businessId]
  );
  if (!rowCount) throw notFound('List not found');
  await db.query('DELETE FROM career_talent_shortlist_members WHERE shortlist_id = $1', [shortlistId]);
  return { deleted: true };
}

async function ownShortlist(db, access, shortlistId) {
  const { rows: [s] } = await db.query(
    'SELECT id FROM career_talent_shortlists WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL',
    [requireId(shortlistId, 'List not found'), access.businessId]
  );
  if (!s) throw notFound('List not found');
  return s;
}

async function visibleTo(db, businessId, userId) {
  const { rows: [muted] } = await db.query('SELECT 1 FROM career_profile_mutes WHERE user_id = $1 AND business_id = $2', [userId, businessId]);
  if (muted) return false;
  const { rows: [sc] } = await db.query('SELECT visibility FROM career_profile_share_current WHERE user_id = $1', [userId]);
  if (sc?.visibility === 'searchable') return true;
  return Boolean(await isKnownTo(db, businessId, userId));
}

async function addMember(db, { access, actor, shortlistId, body }) {
  const s = await ownShortlist(db, access, shortlistId);
  const userId = String(body.user_id || '');
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new AppError('Validation failed', 400, 'validation_failed', { user_id: 'Pick a person' });
  if (!(await visibleTo(db, access.businessId, userId))) throw notFound('Person not found');
  await db.query(
    `INSERT INTO career_talent_shortlist_members (shortlist_id, user_id, added_by, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (shortlist_id, user_id) DO UPDATE SET note = EXCLUDED.note`,
    [s.id, userId, actor.id, cleanUserText(body.note, 500).text || null]
  );
  return { added: true };
}

async function removeMember(db, { access, shortlistId, userId }) {
  const s = await ownShortlist(db, access, shortlistId);
  await db.query('DELETE FROM career_talent_shortlist_members WHERE shortlist_id = $1 AND user_id = $2', [s.id, String(userId)]);
  return { removed: true };
}

/** Members, re-checked for consent at read time; access is logged. */
async function listMembers(db, { access, viewer, shortlistId }) {
  const s = await ownShortlist(db, access, shortlistId);
  const { rows } = await db.query(
    `SELECT m.user_id, m.note, m.added_at, u.first_name, u.last_name, p.headline, p.skill_codes, p.available_now_until, p.show_online_status
       FROM career_talent_shortlist_members m
       JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
       LEFT JOIN career_profiles p ON p.user_id = m.user_id
      WHERE m.shortlist_id = $1 ORDER BY m.added_at DESC`,
    [s.id]
  );
  const out = [];
  for (const r of rows) {
    if (!(await visibleTo(db, access.businessId, r.user_id))) {
      out.push({ user_id: r.user_id, hidden: true, added_at: r.added_at });
      continue;
    }
    await logAccess(db, { viewerUserId: viewer.id, businessId: access.businessId, subjectUserId: r.user_id, context: 'talent_pool', factTypes: [] });
    out.push({
      user_id: r.user_id,
      display_name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
      headline: r.headline,
      skill_codes: r.skill_codes || [],
      available_now: Boolean(r.show_online_status && r.available_now_until && new Date(r.available_now_until) > new Date()),
      note: r.note,
      added_at: r.added_at,
    });
  }
  return out;
}

module.exports = {
  MAX_HITS_PER_ALERT_RUN,
  listAlerts,
  createAlert,
  updateAlert,
  deleteAlert,
  runCandidateAlerts,
  listShortlists,
  createShortlist,
  deleteShortlist,
  addMember,
  removeMember,
  listMembers,
};
