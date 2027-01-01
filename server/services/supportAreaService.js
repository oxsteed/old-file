'use strict';

// Support hub staffing truth (D-2750). Staffed means real available
// agents carry the area skill (or department); general staff means
// active super-admins plus admins holding a global manage_support
// grant, the same people the admin inbox admits. Waits are measured
// median first response over 7 days with a minimum sample, otherwise
// null. Nothing here invents a team or a wait.
const db = require('../db');
const { SUPPORT_AREAS } = require('../validation/supportAreas');

const MIN_WAIT_SAMPLE = 5;

async function generalStaffCount(query) {
  const { rows } = await query(
    `SELECT COUNT(DISTINCT u.id)::int AS n
       FROM users u
       LEFT JOIN admin_permission_grants g
         ON g.grantee_id = u.id AND g.permissions ? 'manage_support'
        AND g.region_id IS NULL AND g.expires_at > NOW() AND g.revoked_at IS NULL
      WHERE u.is_active = TRUE AND u.deleted_at IS NULL
        AND (u.role = 'super_admin' OR (u.role = 'admin' AND g.id IS NOT NULL))`
  );
  return rows[0]?.n || 0;
}

async function areaStaffCounts(query) {
  const { rows } = await query(
    `SELECT LOWER(COALESCE(s.skill_name, a.department)) AS skill,
            COUNT(DISTINCT a.id)::int AS n
       FROM support_agents a
       LEFT JOIN agent_skills s ON s.agent_id = a.id
      WHERE a.status = 'active' AND a.is_available = TRUE
        AND COALESCE(s.skill_name, a.department) IS NOT NULL
      GROUP BY 1`
  );
  return new Map(rows.map((row) => [row.skill, row.n]));
}

// One grouped query for every area (Sentry 3Z N+1: this used to run
// queueAndWait once per area). Waits come back as per-category minute
// arrays so the exact median over an area's categories is computed
// here, identical to the old PERCENTILE_CONT(0.5).
async function queueAndWaits(query) {
  const categories = [...new Set(SUPPORT_AREAS.flatMap((area) => area.categories))];
  const { rows } = await query(
    `SELECT category,
       COUNT(*) FILTER (WHERE status IN ('open','in_progress','waiting_for_customer'))::int AS open_queue,
       COALESCE(ARRAY_AGG(EXTRACT(EPOCH FROM (first_response_at - created_at)) / 60.0)
         FILTER (WHERE first_response_at IS NOT NULL AND created_at > NOW() - INTERVAL '7 days'),
         '{}') AS wait_minutes
     FROM support_conversations WHERE category = ANY($1::text[])
     GROUP BY category`,
    [categories]
  );
  return new Map(rows.map((row) => [row.category, row]));
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Intake displays the same policy lookup that persists case deadlines.
// It is a global/public estimate, not access to any business's private
// policy. Existing slaHours stays the first-reply value for old clients.
async function firstReplyPolicies(query) {
  const { rows } = await query(`
    SELECT a.area, p.priority, policy.first_response_minutes
      FROM unnest($1::text[]) AS a(area)
      CROSS JOIN unnest(ARRAY['urgent','high','normal','low']::text[]) AS p(priority)
      CROSS JOIN LATERAL support_sla_policy(NULL::integer, a.area, a.area, p.priority) policy`,
    [SUPPORT_AREAS.map(area => area.id)]);
  const policies = new Map();
  for (const row of rows) {
    const minutes = Number(row.first_response_minutes);
    if (!Number.isSafeInteger(minutes) || minutes <= 0 || !SUPPORT_AREAS.some(area=>area.id===row.area)) continue;
    if (!policies.has(row.area)) policies.set(row.area, {});
    policies.get(row.area)[row.priority] = minutes;
  }
  return policies;
}

async function getSupportAreas(query = db.query.bind(db)) {
  const [generalStaff, skillCounts, byCategory, replyPolicies] = await Promise.all([
    generalStaffCount(query),
    areaStaffCounts(query),
    queueAndWaits(query),
    firstReplyPolicies(query),
  ]);
  const areas = SUPPORT_AREAS.map((area) => {
    const staffedCount = area.id === 'general'
      ? generalStaff
      : Math.max(0, ...area.skills.map((skill) => skillCounts.get(skill) || 0));
    const rows = area.categories.map((c) => byCategory.get(c)).filter(Boolean);
    const openQueue = rows.reduce((sum, row) => sum + (row.open_queue || 0), 0);
    const waits = rows.flatMap((row) => (row.wait_minutes || []).map(Number));
    const staffed = staffedCount > 0;
    const firstReplyMinutes = replyPolicies.get(area.id) || {};
    return {
      id: area.id,
      skills: area.skills,
      firstReplyMinutes,
      slaHours: Object.fromEntries(Object.entries(firstReplyMinutes).map(([priority, minutes]) => [priority, minutes / 60])),
      macroCategory: area.id,
      escalation: area.id === 'general' ? 'admin_sla' : 'general',
      staffed,
      staffedCount,
      routedTo: staffed ? area.id : 'general',
      fallbackStaffed: generalStaff > 0,
      openQueue,
      medianWaitMinutes: waits.length >= MIN_WAIT_SAMPLE
        ? Math.round(median(waits))
        : null,
    };
  });
  return { areas, generalStaffed: generalStaff > 0 };
}

module.exports = { getSupportAreas, MIN_WAIT_SAMPLE };
