// Support Agents Controller
// Manages agent lifecycle: hiring, onboarding, status changes, availability tracking

const pool = require('../db');
const {userContactRead: contactRead}=require('../security/userContactRead');
const AGENT_CONTACT=[{alias:'u',prefix:'agent',fields:{email:'email'},deleted:'null'}];
function agentContact(raw){const row=contactRead.hydrateJoined(raw,AGENT_CONTACT);return contactRead.encrypted?{...row,name:row.name||row.email||'Support staff'}:row;}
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

async function canManageAgent(req, agent) {
  if (req.user.id === agent.user_id) return true;
  if (supportEmployerService.isPlatformAdmin(req.user.role)) return true;
  return supportEmployerService.userCanManageEmployer(
    agent.employer_id,
    req.user.id,
    req.user.role
  );
}

async function listAgents(req, res) {
  try {
    const { businessId } = req.params;
    const { status, role, department } = req.query;

    const can = await canManageBusiness(req, businessId);
    if (!can) return sendError(res, 403, 'Access denied');

    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    let sql = `
      SELECT
        sa.id, sa.employer_id, sa.business_id, sa.user_id,
        COALESCE(
          NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
          ${contactRead.encrypted ? 'NULL' : 'u.email'}
        ) AS name,
        ${contactRead.encrypted ? contactRead.projectJoined(AGENT_CONTACT) : 'u.email'}, u.profile_photo_url AS avatar_url,
        sa.hire_date, sa.status, sa.role, sa.department,
        sa.max_concurrent_chats, sa.is_available,
        sa.total_conversations_handled, sa.total_resolved_count,
        sa.avg_rating, sa.created_at, sa.updated_at
      FROM support_agents sa
      JOIN users u ON sa.user_id = u.id
      WHERE sa.employer_id = $1
    `;
    const params = [employerId];

    if (status) {
      sql += ` AND sa.status = $${params.length + 1}`;
      params.push(status);
    }
    if (role) {
      sql += ` AND sa.role = $${params.length + 1}`;
      params.push(role);
    }
    if (department) {
      sql += ` AND sa.department = $${params.length + 1}`;
      params.push(department);
    }

    sql += ' ORDER BY sa.created_at DESC';

    const result = await query(sql, params);
    const agents=result.rows.map(agentContact);
    res.json({ success: true, agents, data: agents });
  } catch (err) {
    logger.error('listAgents error', { error: err.message });
    sendError(res, 500, 'Failed to list agents');
  }
}

async function getAgent(req, res) {
  try {
    const { agentId } = req.params;

    const result = await query(
      `SELECT
        sa.id, sa.employer_id, sa.business_id, sa.user_id,
        COALESCE(
          NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
          ${contactRead.encrypted ? 'NULL' : 'u.email'}
        ) AS name,
        ${contactRead.encrypted ? contactRead.projectJoined(AGENT_CONTACT) : 'u.email'}, u.profile_photo_url AS avatar_url,
        sa.hire_date, sa.status, sa.role, sa.department,
        sa.max_concurrent_chats, sa.is_available,
        sa.total_conversations_handled, sa.total_resolved_count,
        sa.avg_rating, sa.created_at, sa.updated_at
      FROM support_agents sa
      JOIN users u ON sa.user_id = u.id
      WHERE sa.id = $1
        AND ($2::bigint IS NULL OR sa.business_id = $2)`,
      [agentId, req.params.businessId || null]
    );

    if (!result.rows.length) return sendError(res, 404, 'Agent not found');

    const agent = result.rows[0];

    if (!(await canManageAgent(req, agent))) return sendError(res, 403, 'Access denied');

    const skillsResult = await query(
      `SELECT skill_name, proficiency_level, years_of_experience, verified
       FROM agent_skills WHERE agent_id = $1 ORDER BY skill_name`,
      [agentId]
    );

    res.json({
      success: true,
      data: {
        ...agentContact(agent),
        skills: skillsResult.rows
      }
    });
  } catch (err) {
    logger.error('getAgent error', { error: err.message });
    sendError(res, 500, 'Failed to get agent');
  }
}

async function hireAgent(req, res) {
  try {
    const { applicationId } = req.params;
    const { businessId } = req.body;

    if (!businessId) {
      return sendValidationError(res, { businessId: 'Required' });
    }

    const can = await canManageBusiness(req, businessId);
    if (!can) return sendError(res, 403, 'Access denied');

    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    const appResult = await query(
      'SELECT * FROM agent_applications WHERE id = $1 AND employer_id = $2',
      [applicationId, employerId]
    );
    if (!appResult.rows.length) return sendError(res, 404, 'Application not found');

    const app = appResult.rows[0];
    if (app.status !== 'pending') {
      return sendError(res, 400, 'Application already processed');
    }

    const existing = await query(
      'SELECT id FROM support_agents WHERE user_id = $1 AND employer_id = $2',
      [app.user_id, employerId]
    );
    if (existing.rows.length) {
      return sendError(res, 400, 'User is already an agent');
    }

    const hiredAgent = await withTransaction(pool, async (client) => {
      // Hiring is one lifecycle transition. If the application update fails
      // after the insert, the person would be an active agent with a pending
      // application and could be hired twice.
      const agentResult = await client.query(
        `INSERT INTO support_agents
         (employer_id, business_id, user_id, hire_date, status, role)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP, 'active', 'agent')
         RETURNING *`,
        [employerId, businessId, app.user_id]
      );

      await client.query(
        `UPDATE agent_applications
         SET status = 'hired', reviewed_by = $1, reviewed_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [req.user.id, applicationId]
      );

      return agentResult.rows[0];
    }, 'hire_support_agent');

    logger.info('Agent hired', { agentId: hiredAgent.id, userId: app.user_id });

    res.json({ success: true, data: hiredAgent });
  } catch (err) {
    logger.error('hireAgent error', { error: err.message });
    sendError(res, 500, 'Failed to hire agent');
  }
}

async function updateAgentStatus(req, res) {
  try {
    const { agentId } = req.params;
    const { status } = req.body;

    const validStatuses = ['active', 'inactive', 'paused', 'training'];
    if (!validStatuses.includes(status)) {
      return sendValidationError(res, { status: 'Invalid status' });
    }

    const agentResult = await query(
      'SELECT employer_id, user_id FROM support_agents WHERE id = $1 AND ($2::integer IS NULL OR business_id = $2::integer)',
      [agentId, req.params.businessId || null]
    );
    if (!agentResult.rows.length) return sendError(res, 404, 'Agent not found');

    const { employer_id: employerId } = agentResult.rows[0];
    if (!(await canManageAgent(req, { ...agentResult.rows[0], employer_id: employerId }))) return sendError(res, 403, 'Access denied');

    const result = await query(
      `UPDATE support_agents SET status = $1, updated_at = CURRENT_TIMESTAMP
      WHERE id = $2 AND ($3::integer IS NULL OR business_id = $3::integer) RETURNING *`,
      [status, agentId, req.params.businessId || null]
    );

    logger.info('Agent status updated', { agentId, status });

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('updateAgentStatus error', { error: err.message });
    sendError(res, 500, 'Failed to update agent status');
  }
}

async function setAgentAvailability(req, res) {
  try {
    const { agentId } = req.params;
    const { isAvailable, reason } = req.body;

    if (typeof isAvailable !== 'boolean') {
      return sendValidationError(res, { isAvailable: 'Must be boolean' });
    }
    if (reason != null && String(reason).length > 500) {
      return sendValidationError(res, { reason: 'Must be 500 characters or fewer' });
    }

    const agentResult = await query(
      'SELECT * FROM support_agents WHERE id = $1 AND ($2::integer IS NULL OR business_id = $2::integer)',
      [agentId, req.params.businessId || null]
    );
    if (!agentResult.rows.length) return sendError(res, 404, 'Agent not found');

    const agent = agentResult.rows[0];

    if (!(await canManageAgent(req, agent))) return sendError(res, 403, 'Access denied');

    const status = isAvailable ? 'available' : 'offline';
    const updatedAgent = await withTransaction(pool, async (client) => {
      const result = await client.query(
        `UPDATE support_agents SET is_available = $1, updated_at = CURRENT_TIMESTAMP
        WHERE id = $2 AND ($3::integer IS NULL OR business_id = $3::integer) RETURNING *`,
        [isAvailable, agentId, req.params.businessId || null]
      );
      if (!result.rows.length) return null;

      await client.query(
        `INSERT INTO agent_availability_log (agent_id, status, reason)
         VALUES ($1, $2, $3)`,
        [agentId, status, reason ? String(reason).trim() : null]
      );
      return result.rows[0];
    }, 'set_support_agent_availability');
    if (!updatedAgent) return sendError(res, 404, 'Agent not found');

    logger.info('Agent availability changed', { agentId, isAvailable });

    res.json({ success: true, data: updatedAgent });
  } catch (err) {
    logger.error('setAgentAvailability error', { error: err.message });
    sendError(res, 500, 'Failed to set availability');
  }
}

async function addAgentSkill(req, res) {
  try {
    const { agentId } = req.params;
    const { skillName, proficiencyLevel, yearsOfExperience } = req.body;

    if (!skillName || String(skillName).trim().length > 100) {
      return sendValidationError(res, { skillName: 'Required and must be 100 characters or fewer' });
    }

    const validLevels = ['beginner', 'intermediate', 'expert'];
    if (proficiencyLevel && !validLevels.includes(String(proficiencyLevel).toLowerCase())) {
      return sendValidationError(res, { proficiencyLevel: 'Invalid level' });
    }
    const years = yearsOfExperience == null ? null : Number(yearsOfExperience);
    if (years != null && (!Number.isFinite(years) || years < 0 || years > 80)) {
      return sendValidationError(res, { yearsOfExperience: 'Must be between 0 and 80 years' });
    }

    const agentResult = await query(
      'SELECT id, employer_id, user_id, business_id FROM support_agents WHERE id = $1 AND business_id = $2',
      [agentId, req.params.businessId]
    );
    if (!agentResult.rows.length) return sendError(res, 404, 'Agent not found');
    const agent = agentResult.rows[0];
    if (!(await canManageAgent(req, agent))) return sendError(res, 403, 'Access denied');

    const result = await query(
      `INSERT INTO agent_skills (agent_id, skill_name, proficiency_level, years_of_experience)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (agent_id, skill_name) DO UPDATE SET
        proficiency_level = $3,
        years_of_experience = $4
       RETURNING *`,
      [agentId, String(skillName).trim(), proficiencyLevel ? String(proficiencyLevel).toLowerCase() : 'intermediate', years]
    );

    logger.info('Skill added to agent', { agentId, skillName });

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('addAgentSkill error', { error: err.message });
    sendError(res, 500, 'Failed to add skill');
  }
}

async function getAvailabilityLog(req, res) {
  try {
    const { agentId } = req.params;
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const agentResult = await query(
      'SELECT id, employer_id, user_id FROM support_agents WHERE id = $1 AND business_id = $2',
      [agentId, req.params.businessId]
    );
    if (!agentResult.rows.length) return sendError(res, 404, 'Agent not found');
    const agent = agentResult.rows[0];
    if (!(await canManageAgent(req, agent))) return sendError(res, 403, 'Access denied');

    const result = await query(
      `SELECT * FROM agent_availability_log
       WHERE agent_id = $1
       ORDER BY status_changed_at DESC
       LIMIT $2`,
      [agentId, limit]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getAvailabilityLog error', { error: err.message });
    sendError(res, 500, 'Failed to get availability log');
  }
}

module.exports = {
  listAgents,
  getAgent,
  hireAgent,
  updateAgentStatus,
  setAgentAvailability,
  addAgentSkill,
  getAvailabilityLog
};
