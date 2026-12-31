// Queue Controller
// Manages support queue: FIFO routing, queue status, next available agent routing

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
  if (supportEmployerService.isPlatformAdmin(req.user.role)) return true;
  return supportEmployerService.userCanAdministrateBusiness(businessId, req.user.id);
}

function boundedHours(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return 24;
  return Math.min(168, Math.max(1, parsed));
}

// Get queue status for a business
async function getQueueStatus(req, res) {
  try {
    const { businessId } = req.params;

    const can = await canManageBusiness(req, businessId);
    if (!can) return sendError(res, 403, 'Access denied');

    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    // Get queue stats
    const queueStats = await query(
      `SELECT
        COUNT(*) as total_waiting,
        SUM(CASE WHEN sq.priority = 'urgent' THEN 1 ELSE 0 END) as urgent_count,
        SUM(CASE WHEN sq.priority = 'high' THEN 1 ELSE 0 END) as high_count,
        SUM(CASE WHEN sq.priority = 'normal' THEN 1 ELSE 0 END) as normal_count,
        SUM(CASE WHEN sq.priority = 'low' THEN 1 ELSE 0 END) as low_count,
        MAX(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - sq.queued_at))/60) as longest_wait_minutes
      FROM support_queue sq
      JOIN support_conversations sc ON sc.id = sq.conversation_id AND sc.business_id = sq.business_id
      WHERE sq.business_id = $1 AND sq.status = 'waiting' AND sc.agent_id IS NULL
        AND sc.status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')`,
      [businessId]
    );

    // Get available agents
    const agents = await query(
      `SELECT
        COUNT(*) as total_agents,
        SUM(CASE WHEN is_available = true THEN 1 ELSE 0 END) as available_agents,
        SUM(CASE WHEN is_available = false THEN 1 ELSE 0 END) as busy_agents
      FROM support_agents
      WHERE employer_id = $1 AND status = 'active'`,
      [employerId]
    );

    // Get next items in queue
    const queueItems = await query(
      `SELECT
        sq.id, sq.conversation_id, sq.priority,
        sc.subject, sc.customer_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS customer_name,
        EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - sq.queued_at))/60 as wait_minutes
      FROM support_queue sq
      JOIN support_conversations sc ON sq.conversation_id = sc.id AND sc.business_id = sq.business_id
      LEFT JOIN users u ON sc.customer_id = u.id
      WHERE sq.business_id = $1 AND sq.status = 'waiting' AND sc.agent_id IS NULL
        AND sc.status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
      ORDER BY
        CASE sq.priority
          WHEN 'urgent' THEN 1
          WHEN 'high' THEN 2
          WHEN 'normal' THEN 3
          WHEN 'low' THEN 4
        END,
        sq.queued_at ASC
      LIMIT 10`,
      [businessId]
    );

    res.json({
      success: true,
      data: {
        queueStats: queueStats.rows[0],
        agentStats: agents.rows[0],
        nextInQueue: queueItems.rows
      }
    });
  } catch (err) {
    logger.error('getQueueStatus error', { error: err.message });
    sendError(res, 500, 'Failed to get queue status');
  }
}

// Get next available agent (round-robin FIFO)
async function getNextAvailableAgent(req, res) {
  try {
    const { businessId } = req.params;
    if (!(await canManageBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    const agents = await query(
      `SELECT
        sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name,
        COUNT(ca.id) as active_chats
      FROM support_agents sa
      LEFT JOIN users u ON sa.user_id = u.id
      LEFT JOIN conversation_assignments ca ON sa.id = ca.agent_id AND ca.status = 'active'
      WHERE sa.employer_id = $1
      AND sa.status = 'active'
      AND sa.is_available = true
      GROUP BY sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), sa.max_concurrent_chats
      HAVING COUNT(ca.id) < sa.max_concurrent_chats
      ORDER BY COUNT(ca.id) ASC, sa.id ASC
      LIMIT 1`,
      [employerId]
    );

    if (!agents.rows.length) {
      return res.json({
        success: true,
        data: null, // No agents available
        message: 'No available agents'
      });
    }

    res.json({ success: true, data: agents.rows[0] });
  } catch (err) {
    logger.error('getNextAvailableAgent error', { error: err.message });
    sendError(res, 500, 'Failed to get next agent');
  }
}

// Route next conversation from queue to available agent
async function routeNextConversation(req, res) {
  try {
    const { businessId } = req.params;
    if (!(await canManageBusiness(req, businessId))) return sendError(res, 403, 'Access denied');

    // Get next waiting conversation (by priority, then FIFO)
    const convResult = await query(
      `SELECT sq.id as queue_id, sq.conversation_id
      FROM support_queue sq
      JOIN support_conversations sc ON sc.id = sq.conversation_id AND sc.business_id = sq.business_id
      WHERE sq.business_id = $1 AND sq.status = 'waiting'
        AND sc.agent_id IS NULL
        AND sc.status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
      ORDER BY
        CASE sq.priority
          WHEN 'urgent' THEN 1
          WHEN 'high' THEN 2
          WHEN 'normal' THEN 3
          WHEN 'low' THEN 4
        END,
        sq.queued_at ASC
      LIMIT 1`,
      [businessId]
    );

    if (!convResult.rows.length) {
      return res.json({
        success: true,
        data: null,
        message: 'No conversations in queue'
      });
    }


    const employerId = await supportEmployerService.ensureBusinessEmployer(businessId);

    const agents = await query(
      `SELECT
        sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name,
        COUNT(ca.id) as active_chats
      FROM support_agents sa
      LEFT JOIN users u ON sa.user_id = u.id
      LEFT JOIN conversation_assignments ca ON sa.id = ca.agent_id AND ca.status = 'active'
      WHERE sa.employer_id = $1
      AND sa.status = 'active'
      AND sa.is_available = true
      GROUP BY sa.id, sa.user_id, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), sa.max_concurrent_chats
      HAVING COUNT(ca.id) < sa.max_concurrent_chats
      ORDER BY COUNT(ca.id) ASC, sa.id ASC
      LIMIT 1`,
      [employerId]
    );

    if (!agents.rows.length) {
      return res.json({
        success: true,
        data: null,
        message: 'No available agents'
      });
    }

    const agent = agents.rows[0];

    const assignment = await withTransaction(pool, async (client) => {
      // The agent row is the same lock used by shift punches. Recheck
      // availability and capacity after acquiring it, so a newly started
      // break cannot be assigned work by an earlier queue selection.
      const lockedAgent = await client.query(
        `SELECT id, max_concurrent_chats FROM support_agents
          WHERE id = $1 AND employer_id = $2 AND status = 'active'
            AND is_available = true FOR UPDATE`, [agent.id, employerId]);
      if (!lockedAgent.rows.length) return null;
      const active = await client.query(
        "SELECT COUNT(*)::int AS count FROM conversation_assignments WHERE agent_id = $1 AND status = 'active'", [agent.id]);
      if (active.rows[0].count >= lockedAgent.rows[0].max_concurrent_chats) return null;
      // Select the highest eligible conversation inside the claim
      // transaction; stale and concurrently claimed/resolved rows cannot
      // monopolize routing. The earlier read is only an empty-queue hint.
      const next = await client.query(
        `SELECT sq.id AS queue_id, sq.conversation_id FROM support_queue sq
          JOIN support_conversations sc ON sc.id = sq.conversation_id AND sc.business_id = sq.business_id
          WHERE sq.business_id = $1 AND sq.status = 'waiting' AND sc.agent_id IS NULL
            AND sc.status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
          ORDER BY CASE sq.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 WHEN 'low' THEN 4 END,
            sq.queued_at, sq.id LIMIT 1 FOR UPDATE OF sc, sq SKIP LOCKED`, [businessId]);
      if (!next.rows.length) return null;
      const { queue_id, conversation_id } = next.rows[0];
      // Assignment, conversation ownership, and queue visibility must move
      // together. Otherwise a failed second write leaves the router and the
      // support UI disagreeing about who owns the conversation.
      const claimed = await client.query(
        `UPDATE support_conversations
         SET agent_id = $1, status = 'in_progress', assigned_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND business_id = $3 AND agent_id IS NULL
           AND status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
         RETURNING id`,
        [agent.id, conversation_id, businessId]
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
        [conversation_id, agent.id, businessId]
      );

      const queueUpdate = await client.query(
        `UPDATE support_queue
         SET status = 'assigned', routed_to_agent_id = $1, claimed_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND business_id = $3 AND status = 'waiting'`,
        [agent.id, queue_id, businessId]
      );
      if (!queueUpdate.rowCount) {
        const error = new Error('QUEUE_ITEM_NOT_FOUND');
        error.code = 'QUEUE_ITEM_NOT_FOUND';
        throw error;
      }

      return created.rows[0];
    });

    if (!assignment) return res.json({ success: true, data: null, message: 'No conversations or agents currently available' });
    logger.info('Conversation routed to agent', {
      conversationId: assignment.conversation_id,
      agentId: agent.id
    });

    res.json({
      success: true,
      data: {
        assignment,
        agent: agent
      }
    });
  } catch (err) {
    if (err.code === 'CONVERSATION_ALREADY_ASSIGNED') {
      return sendError(res, 409, 'Conversation already assigned');
    }
    if (err.code === 'QUEUE_ITEM_NOT_FOUND') {
      return sendError(res, 409, 'Queue item is no longer available');
    }
    logger.error('routeNextConversation error', { error: err.message });
    sendError(res, 500, 'Failed to route conversation');
  }
}

// Remove conversation from queue
async function removeFromQueue(req, res) {
  try {
    const { businessId } = req.params;
    const { conversationId } = req.params;
    const { reason } = req.body;

    if (!(await canManageBusiness(req, businessId))) return sendError(res, 403, 'Access denied');
    if (reason != null && String(reason).length > 500) {
      return sendValidationError(res, { reason: 'Must be 500 characters or fewer' });
    }

    const result = await query(
      `UPDATE support_queue
       SET status = 'removed', removed_at = CURRENT_TIMESTAMP, reason_removed = $1
       WHERE conversation_id = $2 AND business_id = $3 AND status = 'waiting'
       RETURNING *`,
      [reason ? String(reason).trim() : 'unknown', conversationId, businessId]
    );

    if (!result.rows.length) {
      return sendError(res, 404, 'Queue item not found');
    }

    logger.info('Removed from queue', { conversationId, reason });

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('removeFromQueue error', { error: err.message });
    sendError(res, 500, 'Failed to remove from queue');
  }
}

// Get queue analytics
async function getQueueAnalytics(req, res) {
  try {
    const { businessId } = req.params;
    const { hours = 24 } = req.query;

    const can = await canManageBusiness(req, businessId);
    if (!can) return sendError(res, 403, 'Access denied');
    const reportHours = boundedHours(hours);

    // Get analytics
    const analytics = await query(
      `SELECT
        COUNT(*) as total_conversations_routed,
        AVG(EXTRACT(EPOCH FROM (claimed_at - queued_at))/60) as avg_wait_to_agent_minutes,
        MAX(EXTRACT(EPOCH FROM (claimed_at - queued_at))/60) as min_wait_minutes,
        MAX(EXTRACT(EPOCH FROM (claimed_at - queued_at))/60) as max_wait_minutes,
        SUM(CASE WHEN routing_strategy = 'round_robin' THEN 1 ELSE 0 END) as round_robin_count,
        SUM(CASE WHEN routing_strategy = 'skill_based' THEN 1 ELSE 0 END) as skill_based_count,
        SUM(CASE WHEN routing_strategy = 'manual' THEN 1 ELSE 0 END) as manual_count
      FROM support_queue
      WHERE business_id = $1
      AND claimed_at > CURRENT_TIMESTAMP - INTERVAL '1 hour' * $2`,
      [businessId, reportHours]
    );

    res.json({ success: true, data: analytics.rows[0] });
  } catch (err) {
    logger.error('getQueueAnalytics error', { error: err.message });
    sendError(res, 500, 'Failed to get analytics');
  }
}

module.exports = {
  getQueueStatus,
  getNextAvailableAgent,
  routeNextConversation,
  removeFromQueue,
  getQueueAnalytics
};
