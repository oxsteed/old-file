'use strict';

// Extras for the public Careers search page. Kept apart from openings.js so
// it has no dependency on it (employers.js already imports openings.js).
//
//  - responseSpeedBatch: "Usually responds within N days" for many employers
//    in one query (same rules as employers.responseSpeed).
//  - employerSummary: the "Hiring near" strip, grouped from the same filter
//    the result list uses.
//  - summarizeFacts: the verified work profile banner, from profile facts.
//  - quickApplyBlockers: why a role cannot be applied to in one step.

const MIN_RESPONSE_SAMPLE = 5;

/**
 * Median first-response time per business over the last 90 days. A business
 * with fewer than MIN_RESPONSE_SAMPLE answered applications is left out.
 * Returns Map<businessId, { median_hours, days, sample }>.
 */
async function responseSpeedBatch(db, businessIds) {
  const ids = [...new Set((businessIds || [])
    .filter((id) => id !== null && id !== undefined && id !== '')
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))];
  const out = new Map();
  if (!ids.length) return out;
  const { rows } = await db.query(
    `SELECT o.business_id,
            COUNT(*)::int AS n,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (fa.first_action - a.created_at)) / 3600) AS median_hours
       FROM career_applications a
       JOIN career_openings o ON o.id = a.opening_id AND o.business_id = ANY($1::int[])
       CROSS JOIN LATERAL (
         SELECT LEAST(
           a.employer_viewed_at,
           (SELECT MIN(e.created_at) FROM career_application_events e WHERE e.application_id = a.id AND e.actor_user_id IS DISTINCT FROM a.user_id AND e.from_stage IS NOT NULL),
           (SELECT MIN(m.created_at) FROM career_messages m JOIN career_message_threads t ON t.id = m.thread_id WHERE t.application_id = a.id AND m.sender_side = 'employer')
         ) AS first_action
       ) fa
      WHERE a.created_at > NOW() - INTERVAL '90 days' AND fa.first_action IS NOT NULL
      GROUP BY o.business_id`,
    [ids]
  );
  for (const r of rows) {
    if (r.n < MIN_RESPONSE_SAMPLE || r.median_hours == null) continue;
    const hours = Number(r.median_hours);
    out.set(Number(r.business_id), { median_hours: Math.round(hours), days: Math.max(1, Math.ceil(hours / 24)), sample: r.n });
  }
  return out;
}

/** Adds employer_response_days to rows whose employer has enough history. */
async function attachResponseSpeed(db, rows) {
  const speeds = await responseSpeedBatch(db, rows.map((r) => r.business_id).filter((id) => id != null));
  for (const row of rows) {
    const s = row.business_id != null ? speeds.get(Number(row.business_id)) : null;
    row.employer_response_days = s ? s.days : null;
  }
  return rows;
}

/**
 * Employers in the filtered result set: open role count, nearest distance
 * (km, only when the search has a postal centre) and whether any role is
 * hybrid or remote. `fromWhere` is the shared "FROM ... WHERE ..." tail the
 * list queries use; `distanceSql` is a SQL expression in metres or null.
 */
async function employerSummary(db, { whereSql, params, distanceSql, limit = 12 }) {
  const nearest = distanceSql ? `ROUND((MIN(${distanceSql}) / 1000)::numeric, 1)` : 'NULL';
  const { rows } = await db.query(
    `SELECT o.employer_type, o.business_id,
            CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE MAX(b.business_name) END AS name,
            CASE WHEN o.employer_type = 'platform' THEN 'oxsteed'
                 ELSE COALESCE(MAX(b.profile_slug::text), 'b-' || o.business_id::text) END AS slug,
            MAX(b.logo_url) AS logo_url,
            COUNT(*)::int AS open_roles,
            BOOL_OR(o.workplace_type IN ('remote', 'hybrid')) AS has_remote_or_hybrid,
            ${nearest} AS nearest_km
       FROM career_openings o
       LEFT JOIN businesses b ON b.id = o.business_id
       LEFT JOIN users u ON u.id = b.user_id
      WHERE ${whereSql}
      GROUP BY o.employer_type, o.business_id
      ORDER BY ${distanceSql ? 'nearest_km ASC NULLS LAST,' : ''} open_roles DESC, name ASC
      LIMIT ${Number(limit) || 12}`,
    params
  );
  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    logo_url: r.logo_url || null,
    open_roles: r.open_roles,
    has_remote_or_hybrid: Boolean(r.has_remote_or_hybrid),
    nearest_km: r.nearest_km == null ? null : Number(r.nearest_km),
  }));
}

/**
 * Verified work profile summary from the worker's shared profile facts
 * (profileFacts.factsForViewer). Only facts the worker has not hidden are
 * passed in, so the banner never shows more than employers can already see.
 */
function summarizeFacts(facts = []) {
  const byType = (t) => facts.filter((f) => f.fact_type === t);
  const first = (t) => byType(t)[0]?.value || null;
  const jobs = first('completed_jobs');
  const rating = first('avg_rating');
  const onTime = first('on_time_rate');
  const pct = onTime
    ? (Number.isFinite(Number(onTime.rate)) ? Number(onTime.rate) : (onTime.total ? onTime.on_time / onTime.total : null))
    : null;
  return {
    completed_jobs: jobs ? Number(jobs.count) || 0 : 0,
    rating: rating ? { average: Number(rating.average), count: Number(rating.count) || 0 } : null,
    on_time_pct: pct == null ? null : Math.round((pct <= 1 ? pct * 100 : pct)),
    certificates: byType('certificate')
      .map((f) => ({ title: f.value?.title || f.category || null, doc_type: f.value?.doc_type || f.category || null }))
      .filter((c) => c.title)
      .slice(0, 4),
    id_verified: Boolean(first('id_verified')?.verified),
  };
}

/**
 * Reasons a role cannot take a one-step application. Empty means it can.
 * `screenerRequired` is true when the opening has any required screener
 * question; resume or cover-letter text is never required by the apply route.
 */
function quickApplyBlockers({ screenerRequired = false, isGuestOnly = false } = {}) {
  const out = [];
  if (screenerRequired) out.push('screener_required');
  if (isGuestOnly) out.push('guest_only');
  return out;
}

module.exports = {
  MIN_RESPONSE_SAMPLE,
  responseSpeedBatch,
  attachResponseSpeed,
  employerSummary,
  summarizeFacts,
  quickApplyBlockers,
};
