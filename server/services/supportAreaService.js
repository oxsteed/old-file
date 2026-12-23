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

async function queueAndWait(query, categories) {
  const { rows } = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status IN ('open','assigned','in_progress','waiting_user'))::int AS open_queue,
       COUNT(*) FILTER (WHERE first_response_at IS NOT NULL AND created_at > NOW() - INTERVAL '7 days')::int AS wait_sample,
       PERCENTILE_CONT(0.5) WITHIN GROUP (
         ORDER BY EXTRACT(EPOCH FROM (first_response_at - created_at)) / 60.0
       ) FILTER (WHERE first_response_at IS NOT NULL AND created_at > NOW() - INTERVAL '7 days') AS median_wait_minutes
     FROM support_tickets WHERE category = ANY($1::text[])`,
    [categories]
  );
  const row = rows[0] || {};
  return {
    openQueue: row.open_queue || 0,
    waitSample: row.wait_sample || 0,
    medianWaitMinutes: row.wait_sample >= MIN_WAIT_SAMPLE && row.median_wait_minutes != null
      ? Math.round(Number(row.median_wait_minutes))
      : null,
  };
}

async function getSupportAreas(query = db.query.bind(db)) {
  const [generalStaff, skillCounts] = await Promise.all([
    generalStaffCount(query),
    areaStaffCounts(query),
  ]);
  const areas = [];
  for (const area of SUPPORT_AREAS) {
    const staffedCount = area.id === 'general'
      ? generalStaff
      : Math.max(0, ...area.skills.map((skill) => skillCounts.get(skill) || 0));
    const { openQueue, medianWaitMinutes } = await queueAndWait(query, area.categories);
    const staffed = staffedCount > 0;
    areas.push({
      id: area.id,
      skills: area.skills,
      slaHours: area.slaHours,
      macroCategory: area.id,
      escalation: area.id === 'general' ? 'admin_sla' : 'general',
      staffed,
      staffedCount,
      // Completable = a real queue accepts it: its own staffed queue,
      // or the general escalation fallback when general is staffed.
      // Ticket intake itself stays open either way (async), and the
      // hub says so plainly instead of promising a specialist.
      routedTo: staffed ? area.id : 'general',
      fallbackStaffed: generalStaff > 0,
      openQueue,
      medianWaitMinutes,
    });
  }
  return { areas, generalStaffed: generalStaff > 0 };
}

module.exports = { getSupportAreas, MIN_WAIT_SAMPLE };
