const { query } = require('../db');
const { sendError } = require('../utils/apiError');
const {slaOutcomeSql,slaCycleStartSql}=require('../analytics/metricsRegistry');
const cycle=slaCycleStartSql('sc');
const ratio=kind=>{const outcome=slaOutcomeSql(kind,'sc');return `COUNT(*) FILTER(WHERE ${outcome}='met')::numeric / NULLIF(COUNT(*) FILTER(WHERE ${outcome} IN ('met','violated')),0)`;};
const currentWindow=(days='$2')=>`${cycle}>CURRENT_DATE-INTERVAL '1 day'*${days} AND ${cycle}<NOW() AND sc.status<>'merged'`;
const memberOfTeam=team=>`EXISTS(SELECT 1 FROM team_members tm WHERE tm.agent_id=sc.agent_id AND tm.team_id=${team} AND tm.joined_at<=${cycle} AND (tm.left_at IS NULL OR tm.left_at>=${cycle}))`;
const logger = require('../utils/logger');
const supportEmployerService = require('../services/supportEmployerService');
const { supportScopeSatisfies } = require('../middleware/scopeGates');

async function canAccessBusiness(req, businessId) {
  // Route gate (requireSupportBusinessAccess) already granted this level.
  if (supportScopeSatisfies(req, businessId, 'conversations')) return true;
  if (!businessId) return false;
  if (supportEmployerService.isPlatformAdmin(req.user?.role)) return true;
  return supportEmployerService.userCanAccessBusinessConversations(businessId, req.user.id, req.user.role);
}

function boundedDays(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return 30;
  return Math.min(365, Math.max(1, parsed));
}

async function agentBelongsToBusiness(agentId, businessId) {
  const result = await query(
    `SELECT sa.id FROM support_agents sa
     JOIN support_employers se ON se.id = sa.employer_id
     WHERE sa.id = $1 AND (se.kind = 'platform' OR (se.kind = 'business' AND se.business_id = $2))
     LIMIT 1`,
    [agentId, businessId]
  );
  return result.rows.length > 0;
}

async function getAgentLeaderboard(req, res) {
  try {
    const { businessId } = req.params;
    const { orderBy = 'csat', days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const reportDays = boundedDays(days);
    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    let orderClause = 'avg_csat DESC';
    if (orderBy === 'response_time') orderClause = 'avg_first_response_minutes ASC';
    if (orderBy === 'resolution_time') orderClause = 'avg_resolution_hours ASC';
    if (orderBy === 'volume') orderClause = 'total_conversations DESC';

    const result = await query(
      `SELECT
        sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name, u.profile_photo_url AS avatar_url,
        SUM(adp.conversations_handled) as total_conversations,
        SUM(adp.conversations_resolved) as total_resolved,
        ROUND(AVG(adp.avg_csat_score), 2) as avg_csat,
        ROUND(AVG(adp.avg_first_response_seconds)/60, 1) as avg_first_response_minutes,
        ROUND(AVG(adp.avg_resolution_seconds)/3600, 1) as avg_resolution_hours,
        (SELECT ROUND(100.0*(${ratio('first_response')}),2) FROM support_conversations sc WHERE sc.agent_id=sa.id AND sc.business_id=$3 AND ${currentWindow()}) as sla_compliance
      FROM support_agents sa
      LEFT JOIN users u ON sa.user_id = u.id
      LEFT JOIN agent_daily_performance adp ON sa.id = adp.agent_id
      WHERE sa.employer_id = $1
      AND adp.business_id=$3 AND adp.performance_date > CURRENT_DATE - INTERVAL '1 day' * $2
      GROUP BY sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), u.profile_photo_url
      ORDER BY ${orderClause}`,
      [employerId, reportDays,businessId]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getAgentLeaderboard error', { error: err.message });
    sendError(res, 500, 'Failed to get leaderboard');
  }
}

async function getAgentMetrics(req, res) {
  try {
    const { businessId, agentId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    if (!(await agentBelongsToBusiness(agentId, businessId))) return sendError(res, 404, 'Agent not found');
    const reportDays = boundedDays(days);
    const result = await query(
      `SELECT
        adp.performance_date,
        adp.conversations_handled,
        adp.conversations_resolved,
        ROUND(adp.avg_csat_score, 2) as avg_csat,
        ROUND(adp.avg_first_response_seconds/60, 1) as avg_first_response_minutes,
        ROUND(adp.avg_resolution_seconds/3600, 1) as avg_resolution_hours,
        (SELECT ROUND(100.0*(${ratio('first_response')}),2) FROM support_conversations sc WHERE sc.agent_id=$1 AND sc.business_id=$3 AND ${cycle}>=adp.performance_date AND ${cycle}<adp.performance_date+1 AND sc.status<>'merged') AS sla_compliance,
        adp.total_worked_minutes,
        adp.conversations_escalated
      FROM agent_daily_performance adp
      WHERE adp.agent_id = $1 AND adp.business_id=$3 AND adp.performance_date > CURRENT_DATE - INTERVAL '1 day' * $2
      ORDER BY adp.performance_date DESC`,
      [agentId, reportDays,businessId]
    );

    const summary = await query(
      `SELECT
        SUM(conversations_handled) as total_handled,
        SUM(conversations_resolved) as total_resolved,
        ROUND(AVG(avg_csat_score), 2) as avg_csat,
        ROUND(AVG(avg_first_response_seconds)/60, 1) as avg_first_response_minutes,
        ROUND(AVG(avg_resolution_seconds)/3600, 1) as avg_resolution_hours,
        SUM(conversations_escalated) as total_escalations
      FROM agent_daily_performance
      WHERE agent_id = $1 AND business_id=$3 AND performance_date > CURRENT_DATE - INTERVAL '1 day' * $2`,
      [agentId, reportDays,businessId]
    );

    res.json({
      success: true,
      data: {
        dailyMetrics: result.rows,
        summary: summary.rows[0]
      }
    });
  } catch (err) {
    logger.error('getAgentMetrics error', { error: err.message });
    sendError(res, 500, 'Failed to get agent metrics');
  }
}

async function getTeamPerformance(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const reportDays = boundedDays(days);
    const result = await query(
      `SELECT
        st.id, st.team_name,
        SUM(tdp.conversations_handled) as total_conversations,
        SUM(tdp.conversations_resolved) as total_resolved,
        ROUND(AVG(tdp.avg_csat_score), 2) as avg_csat,
        ROUND(AVG(tdp.avg_resolution_time_seconds)/3600, 1) as avg_resolution_hours,
        (SELECT ROUND(${ratio('first_response')},2) FROM support_conversations sc WHERE sc.business_id=$1 AND ${memberOfTeam('st.id')} AND ${currentWindow()}) AS sla_compliance,
        SUM(tdp.escalations_received) as escalations_received,
        SUM(tdp.escalations_sent_to_next_level) as escalations_sent
      FROM support_teams st
      LEFT JOIN team_daily_performance tdp ON st.id = tdp.team_id
      WHERE st.business_id = $1 AND tdp.performance_date > CURRENT_DATE - INTERVAL '1 day' * $2
      GROUP BY st.id, st.team_name
      ORDER BY ROUND(AVG(tdp.avg_csat_score), 2) DESC`,
      [businessId, reportDays]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getTeamPerformance error', { error: err.message });
    sendError(res, 500, 'Failed to get team performance');
  }
}

async function getBusinessMetrics(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const reportDays = boundedDays(days);
    const result = await query(
      `SELECT
        SUM(total_conversations_created) as total_created,
        SUM(total_conversations_resolved) as total_resolved,
        ROUND(AVG(avg_first_response_seconds)/60, 1) as avg_first_response_minutes,
        ROUND(AVG(avg_resolution_seconds)/3600, 1) as avg_resolution_hours,
        ROUND(AVG(avg_csat_score), 2) as avg_csat,
        (SELECT ROUND(${ratio('first_response')},2) FROM support_conversations sc WHERE sc.business_id=$1 AND ${currentWindow()}) AS sla_first_response_compliance,
        (SELECT ROUND(${ratio('resolution')},2) FROM support_conversations sc WHERE sc.business_id=$1 AND ${currentWindow()}) AS sla_resolution_compliance,
        AVG(queue_length_avg) as avg_queue_length,
        AVG(avg_wait_time_seconds) as avg_wait_time_seconds
      FROM business_daily_metrics
      WHERE business_id = $1 AND metric_date > CURRENT_DATE - INTERVAL '1 day' * $2`,
      [businessId, reportDays]
    );

    const trends = await query(
      `SELECT
        metric_date,
        total_conversations_created,
        total_conversations_resolved,
        avg_csat_score,
        (SELECT ROUND(${ratio('first_response')},2) FROM support_conversations sc WHERE sc.business_id=$1 AND ${cycle}>=bdm.metric_date AND ${cycle}<bdm.metric_date+1 AND sc.status<>'merged') AS sla_first_response_compliance,
        (SELECT ROUND(${ratio('resolution')},2) FROM support_conversations sc WHERE sc.business_id=$1 AND ${cycle}>=bdm.metric_date AND ${cycle}<bdm.metric_date+1 AND sc.status<>'merged') AS sla_resolution_compliance,
        queue_length_peak
      FROM business_daily_metrics bdm
      WHERE business_id = $1 AND metric_date > CURRENT_DATE - INTERVAL '1 day' * $2
      ORDER BY metric_date DESC`,
      [businessId, reportDays]
    );

    res.json({
      success: true,
      data: {
        summary: result.rows[0],
        trends: trends.rows
      }
    });
  } catch (err) {
    logger.error('getBusinessMetrics error', { error: err.message });
    sendError(res, 500, 'Failed to get business metrics');
  }
}

async function getConversationMetrics(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const reportDays = boundedDays(days);
    const result = await query(
      `SELECT
        DATE(sc.resolved_at) as date,
        COUNT(*) as total,
        SUM(CASE WHEN cm.customer_satisfaction_score >= 4 THEN 1 ELSE 0 END) as high_satisfaction,
        ROUND(AVG(cm.first_response_time_seconds)/60, 1) as avg_first_response_minutes,
        ROUND(AVG(cm.resolution_time_seconds)/3600, 1) as avg_resolution_hours,
        SUM(CASE WHEN cm.reopened_count > 0 THEN 1 ELSE 0 END) as reopened
      FROM support_conversations sc
      LEFT JOIN conversation_metrics cm ON sc.id = cm.conversation_id
      WHERE sc.business_id = $1 AND sc.resolved_at > CURRENT_TIMESTAMP - INTERVAL '1 day' * $2
      GROUP BY DATE(sc.resolved_at)
      ORDER BY DATE(sc.resolved_at) DESC`,
      [businessId, reportDays]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getConversationMetrics error', { error: err.message });
    sendError(res, 500, 'Failed to get conversation metrics');
  }
}

async function getAgentUtilization(req, res) {
  try {
    const { businessId } = req.params;
    const { days = 30 } = req.query;

    if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const reportDays = boundedDays(days);
    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    const result = await query(
      `SELECT
        sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name,
        ROUND(100.0 * SUM(adp.total_chat_minutes) / NULLIF(SUM(adp.total_worked_minutes), 0), 2) as utilization_percent,
        SUM(adp.conversations_handled) as conversations_handled,
        SUM(adp.total_worked_minutes) as total_worked_minutes,
        SUM(adp.total_chat_minutes) as total_chat_minutes
      FROM support_agents sa
      LEFT JOIN users u ON sa.user_id = u.id
      LEFT JOIN agent_daily_performance adp ON sa.id = adp.agent_id
      WHERE sa.employer_id = $1 AND adp.performance_date > CURRENT_DATE - INTERVAL '1 day' * $2
      GROUP BY sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '')
      ORDER BY ROUND(100.0 * SUM(adp.total_chat_minutes) / NULLIF(SUM(adp.total_worked_minutes), 0), 2) DESC`,
      [employerId, reportDays]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getAgentUtilization error', { error: err.message });
    sendError(res, 500, 'Failed to get agent utilization');
  }
}

module.exports = {
  getAgentLeaderboard, getAgentMetrics, getTeamPerformance,
  getBusinessMetrics, getConversationMetrics, getAgentUtilization
};
