const pool = require('../db');
const { query } = pool;
const { sendError, sendValidationError } = require('../utils/apiError');
const logger = require('../utils/logger');
const supportEmployerService = require('../services/supportEmployerService');
const { supportScopeSatisfies } = require('../middleware/scopeGates');
const { withTransaction } = require('../utils/transaction');

async function canManageBusiness(req, businessId) {
  // Route gate (requireSupportBusinessAccess) already granted this level.
  if (supportScopeSatisfies(req, businessId, 'administrate')) return true;
  if (!businessId) return false;
  if (supportEmployerService.isPlatformAdmin(req.user?.role)) return true;
  return supportEmployerService.userCanAdministrateBusiness(businessId, req.user.id);
}

async function canAccessBusiness(req, businessId) {
  // Route gate (requireSupportBusinessAccess) already granted this level.
  if (supportScopeSatisfies(req, businessId, 'conversations')) return true;
  if (!businessId) return false;
  if (supportEmployerService.isPlatformAdmin(req.user?.role)) return true;
  return supportEmployerService.userCanAccessBusinessConversations(businessId, req.user.id, req.user.role);
}

function normalizeSkills(requiredSkills) {
  if (!Array.isArray(requiredSkills) || requiredSkills.length < 1 || requiredSkills.length > 50) return null;
  const skills = requiredSkills.map((skill) => String(skill).trim()).filter(Boolean);
  if (skills.length !== requiredSkills.length || skills.some((skill) => skill.length > 100)) return null;
  return [...new Set(skills)];
}

// Aggregate independently: each active chat must not multiply the matching
// skill count, and non-requested skills must not improve the rank.
const eligibleSkillAgentSql = `SELECT sa.id, sa.user_id,
        NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name,
        skills.matching_skills, skills.avg_proficiency, workload.active_chats
      FROM support_agents sa
      LEFT JOIN users u ON sa.user_id = u.id
      CROSS JOIN LATERAL (
        SELECT COUNT(DISTINCT ag.skill_name) AS matching_skills,
          AVG(CASE ag.proficiency_level WHEN 'expert' THEN 3 WHEN 'intermediate' THEN 2 ELSE 1 END)::float AS avg_proficiency
        FROM agent_skills ag
        WHERE ag.agent_id = sa.id AND ag.skill_name = ANY($2::text[])
      ) skills
      CROSS JOIN LATERAL (
        SELECT COUNT(*) AS active_chats FROM conversation_assignments ca WHERE ca.agent_id = sa.id AND ca.status = 'active'
      ) workload
      WHERE sa.employer_id = ANY($1::uuid[]) AND sa.status = 'active' AND sa.is_available = true
        AND skills.matching_skills > 0 AND workload.active_chats < sa.max_concurrent_chats
      ORDER BY skills.matching_skills DESC, skills.avg_proficiency DESC, workload.active_chats ASC, sa.id ASC
      LIMIT 1`;

async function findAgentBySkills(req, res) {
  try {
    const { businessId } = req.params;
    const requiredSkills = normalizeSkills(req.body.requiredSkills);

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    if (!requiredSkills) {
      return sendValidationError(res, { requiredSkills: 'Required array of 1 to 50 skills, each no more than 100 characters' });
    }

    const result = await query(
      eligibleSkillAgentSql,
      [await supportEmployerService.employerIdsForConversationBusiness(businessId), requiredSkills]
    );

    if (!result.rows.length) {
      return res.json({ success: true, data: null, message: 'No agents with required skills' });
    }

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('findAgentBySkills error', { error: err.message });
    sendError(res, 500, 'Failed to find agent');
  }
}

async function findTeamBySkills(req, res) {
  try {
    const { businessId } = req.params;
    const requiredSkills = normalizeSkills(req.body.requiredSkills);

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    if (!requiredSkills) {
      return sendValidationError(res, { requiredSkills: 'Required array of 1 to 50 skills, each no more than 100 characters' });
    }

    const result = await query(
      `SELECT
        st.id, st.team_name,
        COUNT(DISTINCT ts.skill_name) FILTER (WHERE ts.skill_name = ANY($2::text[])) as matching_skills,
        COUNT(DISTINCT tm.agent_id) as team_size
      FROM support_teams st
      LEFT JOIN team_skills ts ON st.id = ts.team_id
      LEFT JOIN team_members tm ON st.id = tm.team_id AND tm.is_active = true
      WHERE st.business_id = $1
      AND st.is_active = true
      GROUP BY st.id, st.team_name
      HAVING COUNT(DISTINCT ts.skill_name) FILTER (WHERE ts.skill_name = ANY($2::text[])) > 0
      ORDER BY COUNT(DISTINCT ts.skill_name) FILTER (WHERE ts.skill_name = ANY($2::text[])) DESC, COUNT(DISTINCT tm.agent_id) DESC
      LIMIT 1`,
      [businessId, requiredSkills]
    );

    if (!result.rows.length) {
      return res.json({ success: true, data: null, message: 'No teams with required skills' });
    }

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('findTeamBySkills error', { error: err.message });
    sendError(res, 500, 'Failed to find team');
  }
}

async function routeBySkills(req, res) {
  try {
    const { businessId, conversationId } = req.params;
    const requiredSkills = normalizeSkills(req.body.requiredSkills);

    if (!(await canManageBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    if (!requiredSkills) {
      return sendValidationError(res, { requiredSkills: 'Required array of 1 to 50 skills, each no more than 100 characters' });
    }

    const conv = await query(
      'SELECT * FROM support_conversations WHERE id = $1 AND business_id = $2',
      [conversationId, businessId]
    );

    if (!conv.rows.length) return sendError(res, 404, 'Conversation not found');

    const conversation = conv.rows[0];

    const employerIds = await supportEmployerService.employerIdsForConversationBusiness(
      conversation.business_id
    );

    const agent = await query(
      eligibleSkillAgentSql,
      [employerIds, requiredSkills]
    );

    if (!agent.rows.length) {
      return res.json({ success: true, data: null, message: 'No matching agents' });
    }

    const agentId = agent.rows[0].id;

    const assignment = await withTransaction(pool, async (client) => {
      // Keep skill routing consistent across the assignment, conversation,
      // and queue tables. A partial update would make future routing and the
      // operator view disagree about the active agent.
      const locked = await client.query(
        `SELECT max_concurrent_chats FROM support_agents WHERE id = $1
          AND employer_id = ANY($2::uuid[]) AND status = 'active'
          AND is_available = true FOR UPDATE`, [agentId, employerIds]);
      if (!locked.rows.length) return null;
      const capacity = await client.query(
        "SELECT COUNT(*)::int AS count FROM conversation_assignments WHERE agent_id = $1 AND status = 'active'", [agentId]);
      if (capacity.rows[0].count >= locked.rows[0].max_concurrent_chats) return null;
      const waiting = await client.query(
        `SELECT sq.id FROM support_queue sq
          JOIN support_conversations sc ON sc.id = sq.conversation_id AND sc.business_id = sq.business_id
          WHERE sq.conversation_id = $1 AND sq.business_id = $2 AND sq.status = 'waiting'
            AND sc.agent_id IS NULL AND sc.status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
          ORDER BY sq.queued_at, sq.id LIMIT 1 FOR UPDATE OF sc, sq SKIP LOCKED`, [conversationId, businessId]);
      if (!waiting.rows.length) {
        const error = new Error('QUEUE_ITEM_NOT_FOUND');
        error.code = 'QUEUE_ITEM_NOT_FOUND';
        throw error;
      }
      const claimed = await client.query(
        `UPDATE support_conversations
         SET agent_id = $1, status = $2, assigned_at = CURRENT_TIMESTAMP
         WHERE id = $3 AND business_id = $4 AND agent_id IS NULL
           AND status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
         RETURNING id`,
        [agentId, 'in_progress', conversationId, businessId]
      );
      if (!claimed.rowCount) {
        const error = new Error('CONVERSATION_ALREADY_ASSIGNED');
        error.code = 'CONVERSATION_ALREADY_ASSIGNED';
        throw error;
      }

      const created = await client.query(
        `INSERT INTO conversation_assignments
         (conversation_id, agent_id, business_id, assignment_type, claimed_at, status)
         VALUES ($1, $2, $3, 'auto', CURRENT_TIMESTAMP, 'active')
         RETURNING *`,
        [conversationId, agentId, conversation.business_id]
      );

      const queueUpdate = await client.query(
        `UPDATE support_queue
         SET status = 'assigned', routed_to_agent_id = $1, routing_strategy = 'skill_based', claimed_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND business_id = $3 AND status = 'waiting'`,
        [agentId, waiting.rows[0].id, businessId]
      );
      if (!queueUpdate.rowCount) {
        const error = new Error('QUEUE_ITEM_NOT_FOUND');
        error.code = 'QUEUE_ITEM_NOT_FOUND';
        throw error;
      }

      return created.rows[0];
    });

    if (!assignment) return res.json({ success: true, data: null, message: 'No eligible agent or waiting case' });
    logger.info('Routed by skills', { conversationId, agentId });

    res.json({ success: true, data: { assignment, agent: agent.rows[0] } });
  } catch (err) {
    if (err.code === 'CONVERSATION_ALREADY_ASSIGNED') {
      return sendError(res, 409, 'Conversation already assigned');
    }
    if (err.code === 'QUEUE_ITEM_NOT_FOUND') {
      return sendError(res, 409, 'Queue item is no longer available');
    }
    logger.error('routeBySkills error', { error: err.message });
    sendError(res, 500, 'Failed to route by skills');
  }
}

async function getAgentSkillMatrix(req, res) {
  try {
    const { businessId } = req.params;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    const result = await query(
      `SELECT
        sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name,
        JSON_AGG(JSON_BUILD_OBJECT('skill', ag.skill_name, 'proficiency', ag.proficiency_level, 'years', ag.years_of_experience)) as skills
      FROM support_agents sa
      LEFT JOIN users u ON sa.user_id = u.id
      LEFT JOIN agent_skills ag ON sa.id = ag.agent_id
      WHERE sa.employer_id = $1 AND sa.status = 'active'
      GROUP BY sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '')
      ORDER BY NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '')`,
      [employerId]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getAgentSkillMatrix error', { error: err.message });
    sendError(res, 500, 'Failed to get skill matrix');
  }
}

async function getCoverageBySkill(req, res) {
  try {
    const { businessId } = req.params;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    const result = await query(
      `SELECT
        ag.skill_name,
        COUNT(DISTINCT ag.agent_id) as agents_with_skill,
        SUM(CASE WHEN ag.proficiency_level = 'expert' THEN 1 ELSE 0 END) as experts,
        SUM(CASE WHEN ag.proficiency_level = 'intermediate' THEN 1 ELSE 0 END) as intermediate,
        SUM(CASE WHEN ag.proficiency_level = 'beginner' THEN 1 ELSE 0 END) as beginners
      FROM agent_skills ag
      JOIN support_agents sa ON ag.agent_id = sa.id
      WHERE sa.employer_id = $1
      GROUP BY ag.skill_name
      ORDER BY COUNT(DISTINCT ag.agent_id) DESC`,
      [employerId]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getCoverageBySkill error', { error: err.message });
    sendError(res, 500, 'Failed to get skill coverage');
  }
}

module.exports = {
  findAgentBySkills, findTeamBySkills, routeBySkills,
  getAgentSkillMatrix, getCoverageBySkill
};
