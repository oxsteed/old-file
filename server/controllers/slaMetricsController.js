const { userContactRead } = require('../security/userContactRead');
const { query } = require('../db');
const { sendError, sendValidationError } = require('../utils/apiError');
const logger = require('../utils/logger');
const supportEmployerService = require('../services/supportEmployerService');
const { supportScopeSatisfies } = require('../middleware/scopeGates');
const { TERMINAL_CONVERSATION_STATUS_SQL } = require('../services/supportConversationTerminal');
const {slaReportColumnsSql,slaOutcomeSql,slaCycleStartSql}=require('../analytics/metricsRegistry');

async function canAccessBusiness(req, businessId, manage = false) {
  // Route gate (requireSupportBusinessAccess) already granted this level.
  if (supportScopeSatisfies(req, businessId, manage ? 'administrate' : 'conversations')) return true;
  if (!businessId) return false;
  if (supportEmployerService.isPlatformAdmin(req.user?.role)) return true;
  return manage
    ? supportEmployerService.userCanAdministrateBusiness(businessId, req.user.id)
    : supportEmployerService.userCanAccessBusinessConversations(businessId, req.user.id, req.user.role);
}

function boundedInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

async function getSLADashboard(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const boundedDays = boundedInteger(days, 30, 1, 365);
    const result = await query(
      `SELECT
        COUNT(*) as total_conversations,
        ${slaReportColumnsSql('first_response','first_response')},
        ${slaReportColumnsSql('resolution','resolution')}
      FROM support_conversations sc
      WHERE business_id = $1 AND status <> 'merged'
        AND ${slaCycleStartSql('sc')} > CURRENT_TIMESTAMP - INTERVAL '1 day' * $2 AND ${slaCycleStartSql('sc')}<NOW()`,
      [businessId, boundedDays]
    );

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('getSLADashboard error', { error: err.message });
    sendError(res, 500, 'Failed to get SLA dashboard');
  }
}

async function getSLABreaches(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const boundedDays = boundedInteger(days, 30, 1, 365);
    const result = await query(
      `SELECT
        sc.id, sc.subject, sc.priority, sc.status,
        CASE WHEN ${slaOutcomeSql('first_response')}='violated' THEN EXTRACT(EPOCH FROM (COALESCE(sc.first_response_at,NOW()) - sc.sla_first_response_target))/3600 END as hours_until_first_response_breach,
        CASE WHEN ${slaOutcomeSql('resolution')}='violated' THEN EXTRACT(EPOCH FROM (COALESCE(sc.resolved_at,NOW()) - sc.sla_resolution_target))/3600 END as hours_until_resolution_breach,
        (${slaOutcomeSql('first_response')}='violated') AS sla_first_response_breached,
        (${slaOutcomeSql('resolution')}='violated') AS sla_resolution_breached,
        sa.user_id,
        COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), ${userContactRead.encrypted ? "'Support agent'" : 'u.email'}) AS agent_name,
        sc.created_at
      FROM support_conversations sc
      LEFT JOIN support_agents sa ON sc.agent_id = sa.id
      LEFT JOIN users u ON sa.user_id = u.id
      WHERE sc.business_id = $1
      AND sc.status <> 'merged'
      AND ${slaCycleStartSql('sc')} > CURRENT_TIMESTAMP - INTERVAL '1 day' * $2 AND ${slaCycleStartSql('sc')}<NOW()
      AND (${slaOutcomeSql('first_response')}='violated' OR ${slaOutcomeSql('resolution')}='violated')
      ORDER BY sc.created_at DESC`,
      [businessId, boundedDays]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getSLABreaches error', { error: err.message });
    sendError(res, 500, 'Failed to get SLA breaches');
  }
}

async function getSLAByPriority(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const boundedDays = boundedInteger(days, 30, 1, 365);
    const result = await query(
      `SELECT
        sc.priority,
        COUNT(*) as total,
        AVG(EXTRACT(EPOCH FROM (sc.first_response_at - ${slaCycleStartSql('sc')}))/60) FILTER(WHERE sc.first_response_at BETWEEN ${slaCycleStartSql('sc')} AND NOW()) as avg_first_response_minutes,
        AVG(EXTRACT(EPOCH FROM (sc.resolved_at - ${slaCycleStartSql('sc')}))/3600) FILTER(WHERE sc.resolved_at BETWEEN ${slaCycleStartSql('sc')} AND NOW() AND sc.status IN ('resolved','closed')) as avg_resolution_hours,
        ${slaReportColumnsSql('first_response','first_response')},
        ${slaReportColumnsSql('resolution','resolution')}
      FROM support_conversations sc
      WHERE sc.business_id = $1 AND sc.status <> 'merged'
        AND ${slaCycleStartSql('sc')} > CURRENT_TIMESTAMP - INTERVAL '1 day' * $2 AND ${slaCycleStartSql('sc')}<NOW()
      GROUP BY sc.priority
      ORDER BY CASE sc.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END`,
      [businessId, boundedDays]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getSLAByPriority error', { error: err.message });
    sendError(res, 500, 'Failed to get SLA by priority');
  }
}

async function getUpcomingBreaches(req, res) {
  try {
    const { businessId } = req.params;
    const { hours = 2 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const boundedHours = boundedInteger(hours, 2, 1, 168);
    const result = await query(
      `WITH active AS (
        SELECT sc.id, sc.subject, sc.priority, sc.agent_id,
          CASE WHEN sc.first_response_at IS NULL
                AND sc.sla_first_response_target AT TIME ZONE 'UTC' > CURRENT_TIMESTAMP
                AND sc.sla_first_response_target AT TIME ZONE 'UTC' <= CURRENT_TIMESTAMP + INTERVAL '1 hour' * $2
               THEN sc.sla_first_response_target AT TIME ZONE 'UTC' END AS response_due,
          CASE WHEN sc.resolved_at IS NULL
                AND sc.sla_resolution_target AT TIME ZONE 'UTC' > CURRENT_TIMESTAMP
                AND sc.sla_resolution_target AT TIME ZONE 'UTC' <= CURRENT_TIMESTAMP + INTERVAL '1 hour' * $2
               THEN sc.sla_resolution_target AT TIME ZONE 'UTC' END AS resolution_due
        FROM support_conversations sc
        WHERE sc.business_id = $1
          AND sc.status NOT IN (${TERMINAL_CONVERSATION_STATUS_SQL}, 'pending_verification')
      )
      SELECT sc.id, sc.subject, sc.priority,
        EXTRACT(EPOCH FROM (sc.response_due - CURRENT_TIMESTAMP))/3600 AS hours_to_first_response_breach,
        EXTRACT(EPOCH FROM (sc.resolution_due - CURRENT_TIMESTAMP))/3600 AS hours_to_resolution_breach,
        sa.user_id,
        COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), ${userContactRead.encrypted ? "'Support agent'" : 'u.email'}) AS agent_name
      FROM active sc
      LEFT JOIN support_agents sa ON sc.agent_id = sa.id
      LEFT JOIN users u ON sa.user_id = u.id
      WHERE sc.response_due IS NOT NULL OR sc.resolution_due IS NOT NULL
      ORDER BY LEAST(sc.response_due, sc.resolution_due) ASC, sc.id ASC`,
      [businessId, boundedHours]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getUpcomingBreaches error', { error: err.message });
    sendError(res, 500, 'Failed to get upcoming breaches');
  }
}

async function updateSLAStatus(req, res) {
  try {
    const { businessId, conversationId } = req.params;

    if (!(await canAccessBusiness(req, businessId, true))) return sendError(res, 403, 'Access denied');

    // The legacy POST refreshes the calculation, not the notification
    // ledger. Breach flags are delivery acknowledgements owned by the
    // monitor; clearing or setting them here can duplicate or suppress alerts.
    const {rows:[current]} = await query(
      `SELECT sc.id,sc.business_id,sc.status,sc.priority,
              sc.sla_first_response_target,sc.sla_resolution_target,
              sc.first_response_at,sc.resolved_at,
              ${slaOutcomeSql('first_response','sc')} AS first_response_outcome,
              ${slaOutcomeSql('resolution','sc')} AS resolution_outcome
         FROM support_conversations sc WHERE sc.id=$1 AND sc.business_id=$2`,
      [conversationId,businessId]
    );
    if (!current) return sendError(res,404,'Conversation not found');
    const breach=outcome=>outcome==='violated'?true:outcome==='met'?false:null;
    return res.json({success:true,data:{
      ...current,
      sla_first_response_breached:breach(current.first_response_outcome),
      sla_resolution_breached:breach(current.resolution_outcome),
    }});
  } catch (err) {
    logger.error('updateSLAStatus error', { error: err.message });
    sendError(res, 500, 'Failed to update SLA status');
  }
}

async function getSLATrends(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const boundedDays = boundedInteger(days, 30, 1, 365);
    const result = await query(
      `SELECT
        DATE(${slaCycleStartSql('sc')}) as date,
        ${slaReportColumnsSql('first_response','first_response')},
        ${slaReportColumnsSql('resolution','resolution')},
        COUNT(*) as conversations
      FROM support_conversations sc
      WHERE sc.business_id = $1 AND ${slaCycleStartSql('sc')} > CURRENT_TIMESTAMP - INTERVAL '1 day' * $2 AND ${slaCycleStartSql('sc')}<NOW()
        AND sc.status <> 'merged'
      GROUP BY DATE(${slaCycleStartSql('sc')})
      ORDER BY DATE(${slaCycleStartSql('sc')}) DESC`,
      [businessId, boundedDays]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getSLATrends error', { error: err.message });
    sendError(res, 500, 'Failed to get SLA trends');
  }
}

module.exports = {
  getSLADashboard, getSLABreaches, getSLAByPriority, getUpcomingBreaches,
  updateSLAStatus, getSLATrends
};
