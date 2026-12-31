/**
 * Support Routing Controller
 * Handles ticket creation with 3-layer routing
 */

const pool = require('../db');
const {userContactRead: contactRead}=require('../security/userContactRead');
const AGENT_CONTACT=[{alias:'au',prefix:'agent',fields:{email:'agent_email'},deleted:'null'}];
const { scopedBusinessId } = require('../middleware/scopeGates');
const logger = require('../utils/logger');
const { sendError, sendValidationError } = require('../utils/apiError');
const SupportRoutingService = require('../services/supportRoutingService');
const WebSocketService = require('../services/websocketService');
const { waitingState } = require('../services/supportWaitService');
const supportConversationsController = require('./supportConversationsController');
const supportEmployerService = require('../services/supportEmployerService');
const { withTransaction } = require('../utils/transaction');
const { sendNotification } = require('../services/notificationService');
const {
  TERMINAL_CONVERSATION_STATUS_SQL,
  isTerminalConversationStatus,
} = require('../services/supportConversationTerminal');
const { getClientRequestId } = require('../utils/idempotency');

async function canViewConversation(conversation, user) {
  if (!conversation || !user) return false;
  if (supportEmployerService.isPlatformAdmin(user.role)) return true;
  if (conversation.customer_id === user.id) return true;

  if (conversation.agent_id) {
    const { rows } = await pool.query(
      'SELECT 1 FROM support_agents WHERE id = $1 AND user_id = $2 AND status = \'active\'',
      [conversation.agent_id, user.id]
    );
    if (rows.length) return true;
  }

  return supportEmployerService.userCanAccessBusinessConversations(
    conversation.business_id,
    user.id,
    user.role
  );
}

async function canManageConversation(conversation, user) {
  if (!conversation || !user) return false;
  if (supportEmployerService.isPlatformAdmin(user.role)) return true;

  if (conversation.agent_id) {
    const { rows } = await pool.query(
      'SELECT 1 FROM support_agents WHERE id = $1 AND user_id = $2 AND status = \'active\'',
      [conversation.agent_id, user.id]
    );
    if (rows.length) return true;
  }

  return supportEmployerService.userCanAdministrateBusiness(
    conversation.business_id,
    user.id
  );
}

function assignedAgentFromRow(row) {
  if (!row?.agent_id) return null;
  const name = [row.agent_first_name, row.agent_last_name].filter(Boolean).join(' ').trim();
  return {
    id: row.agent_id,
    name: name || row.agent_name || row.agent_email || 'Support specialist',
    email: row.agent_email || null,
  };
}

async function loadConversationMessages(ticketId) {
  const { rows } = await pool.query(
    `SELECT id, sender_id, content, message_type, attachment_url, attachment_name, is_agent, created_at
     FROM support_conversation_messages
     WHERE conversation_id = $1
       AND message_type <> 'internal_note'
     ORDER BY created_at ASC`,
    [ticketId]
  );
  return rows;
}

async function findOrCreateActiveConversation({ customerId, businessId, category, priority, accessRequestId = null }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1::text), hashtext($2::text))',
      [customerId, businessId]
    );

    let ownedAccessRequestId = null;
    if (/^\d{1,18}$/.test(String(accessRequestId || ''))) {
      const { rows: accessRows } = await client.query(
        `SELECT id
           FROM access_requests
          WHERE id = $1
            AND applicant_id = $2
            AND status IN ('draft', 'submitted', 'in_review', 'needs_information')
          LIMIT 1`,
        [String(accessRequestId), customerId],
      );
      ownedAccessRequestId = accessRows[0]?.id || null;
    }

    const existingResult = await client.query(
      `SELECT
         sc.id, sc.status, sc.agent_id, sc.access_request_id,
         COALESCE(
           NULLIF(BTRIM(CONCAT_WS(' ', au.first_name, au.last_name)), ''),
           ${contactRead.encrypted ? 'NULL' : 'au.email'}
         ) AS agent_name,
         au.first_name AS agent_first_name,
         au.last_name AS agent_last_name,
         ${contactRead.projectJoined(AGENT_CONTACT)}
       FROM support_conversations sc
       LEFT JOIN support_agents sa ON sa.id = sc.agent_id
       LEFT JOIN users au ON au.id = sa.user_id
       WHERE sc.customer_id = $1
         AND sc.business_id = $2
         AND sc.status IN ('open', 'in_progress', 'waiting_for_customer', 'waiting_for_agent')
       ORDER BY sc.updated_at DESC, sc.created_at DESC
       LIMIT 1`,
      [customerId, businessId]
    );

    let conversation = contactRead.hydrateJoined(existingResult.rows[0],AGENT_CONTACT) || null;
    if (!conversation) {
      const { rows } = await client.query(
        `INSERT INTO support_conversations (
           customer_id, business_id, subject, description, category, priority, status,
           access_request_id, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, NOW(), NOW())
         RETURNING id, status, agent_id, access_request_id`,
        [
          customerId,
          businessId,
          'Live Support Request',
          'Customer opened live support.',
          category,
          priority,
          ownedAccessRequestId,
        ]
      );
      conversation = rows[0];
    } else if (!conversation.access_request_id && ownedAccessRequestId) {
      const { rows } = await client.query(
        `UPDATE support_conversations
            SET access_request_id = $2, updated_at = NOW()
          WHERE id = $1
          RETURNING access_request_id`,
        [conversation.id, ownedAccessRequestId],
      );
      conversation.access_request_id = rows[0]?.access_request_id || null;
    }

    await client.query('COMMIT');
    return { conversation, resumed: existingResult.rows.length > 0 };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function routeConversation({ ticketId, customerId, businessId, category, message, priority, visitorName, visitorEmail }) {
  const routing = await SupportRoutingService.routeTicket({
    customerId,
    businessId,
    category,
    message,
    priority,
  });

  const response = {
    ticketId,
    routedTo: routing.routedTo,
    confidence: routing.confidence,
  };

  if (routing.routedTo === 'agent' && routing.agentId) {
    const assigned = await withTransaction(pool, async (client) => {
      const locked = await client.query("SELECT id FROM support_agents WHERE id=$1 AND status='active' AND is_available=true FOR UPDATE", [routing.agentId]);
      if (!locked.rows.length) return false;
      const assignmentResult = await client.query(
        `UPDATE support_conversations
         SET agent_id = $1, status = 'in_progress', assigned_at = COALESCE(assigned_at, NOW()), updated_at = NOW()
         WHERE id = $2
           AND agent_id IS NULL
           AND status NOT IN (${TERMINAL_CONVERSATION_STATUS_SQL})
           AND (
             SELECT COUNT(*)
             FROM support_conversations active_conversations
             WHERE active_conversations.agent_id = $1
               AND active_conversations.status NOT IN (${TERMINAL_CONVERSATION_STATUS_SQL})
               AND active_conversations.id <> $2
           ) < COALESCE((
             SELECT max_concurrent_chats FROM support_agents WHERE id = $1
           ), 3)
         RETURNING id`,
        [routing.agentId, ticketId]
      );

      if (!assignmentResult.rows.length) return false;

      await client.query(
        `INSERT INTO conversation_assignments
         (conversation_id, agent_id, business_id, assignment_type, claimed_at, status)
         SELECT $1, $2, $3, 'auto', NOW(), 'active'
         WHERE NOT EXISTS (
           SELECT 1 FROM conversation_assignments
           WHERE conversation_id = $1 AND status = 'active'
         )`,
        [ticketId, routing.agentId, businessId]
      );
      return true;
    }, 'support_auto_route_assignment');

    if (assigned) {
      response.assignedAgent = {
        id: routing.agent.id,
        name: [routing.agent.first_name, routing.agent.last_name].filter(Boolean).join(' ').trim()
          || routing.agent.email
          || 'Support specialist',
        email: routing.agent.email || null,
      };

      WebSocketService.notifyAgent(routing.agentId, 'ticket:new-assignment', {
        ticketId,
        customerName: visitorName,
        customerEmail: visitorEmail,
        category,
        message,
        timestamp: new Date().toISOString(),
      });
    } else {
      // The agent filled up between availability lookup and assignment.
      // Use the normal queue path rather than promising a live response.
      response.routedTo = 'queue';
    }
  }

  if (response.routedTo !== 'agent') {
    const waitingConversation = await withTransaction(pool, async (client) => {
      // The waiting state and its queue entry are one logical transition. If
      // the queue insert fails after the conversation update, the next router
      // pass would never see this ticket even though the UI says it is queued.
      const { rows: waitingRows } = await client.query(
        `UPDATE support_conversations
         SET status = 'waiting_for_agent',
             live_wait_started_at = COALESCE(live_wait_started_at, NOW()),
             live_wait_expires_at = COALESCE(live_wait_expires_at, NOW() + INTERVAL '5 minutes'),
             updated_at = NOW()
         WHERE id = $1
         RETURNING status, agent_id, live_wait_expires_at, live_wait_ended_at`,
        [ticketId]
      );
      if (!waitingRows.length) {
        const error = new Error('CONVERSATION_NOT_FOUND');
        error.code = 'CONVERSATION_NOT_FOUND';
        throw error;
      }

      await client.query(
        `INSERT INTO support_queue (business_id, conversation_id, priority, status, queued_at)
         VALUES ($1, $2, $3, 'waiting', NOW())
         ON CONFLICT DO NOTHING`,
        [businessId, ticketId, priority]
      );

      return waitingRows[0];
    }, 'support_queue_waiting_transition');
    response.routedTo = 'queue';
    response.message = 'Your request is in the support queue. An agent will help you shortly.';
    response.waiting = waitingState(waitingConversation);
  }

  WebSocketService.broadcastToAdmins('ticket:created', {
    ticketId,
    customer: { id: customerId, name: visitorName, email: visitorEmail },
    category,
    priority,
    routedTo: response.routedTo,
    timestamp: new Date().toISOString(),
  });

  return response;
}

// Establish or resume the signed-in customer's live support session. This is
// intentionally idempotent so refreshes and React Strict Mode cannot create
// duplicate empty tickets.
exports.connectConversation = async (req, res) => {
  try {
    const customerId = req.user.id;
    const businessId = req.params.businessId;
    const category = 'support_request';
    const priority = 'normal';
    const visitorName = req.user.name
      || [req.user.first_name, req.user.last_name].filter(Boolean).join(' ').trim()
      || req.user.email
      || 'Customer';
    const visitorEmail = req.user.email || null;

    const { conversation: existing, resumed } = await findOrCreateActiveConversation({
      customerId,
      businessId,
      category,
      priority,
      accessRequestId: req.body?.accessRequestId || req.body?.access_request_id,
    });
    if (existing?.agent_id) {
      return res.json({
        ticketId: existing.id,
        routedTo: 'agent',
        resumed,
        assignedAgent: assignedAgentFromRow(existing),
        messages: await loadConversationMessages(existing.id),
      });
    }

    const ticketId = existing.id;

    // A reconnect must not route an already waiting conversation again. The
    // customer may refresh or reconnect while the worker is coordinating an
    // agent; repeating routing would duplicate broadcasts and notifications.
    if (resumed && !existing.agent_id && existing.status !== 'open') {
      return res.json({
        ticketId,
        routedTo: existing.status === 'waiting_for_agent' ? 'queue' : 'message',
        resumed: true,
        waiting: waitingState(existing),
        messages: await loadConversationMessages(ticketId),
      });
    }

    const response = await routeConversation({
      ticketId,
      customerId,
      businessId,
      category,
      message: 'Customer requested live support.',
      priority,
      visitorName,
      visitorEmail,
    });

    response.resumed = resumed;
    response.messages = await loadConversationMessages(ticketId);
    return res.json(response);
  } catch (err) {
    if (err.code === 'CONVERSATION_NOT_FOUND') {
      return sendError(res, 404, 'Conversation not found');
    }
    logger.error('Connect support conversation error', { error: err.message, userId: req.user?.id });
    return sendError(res, 500, 'Failed to connect to support');
  }
};

// Create support conversation (customer initiates)
exports.createConversation = async (req, res) => {
  try {
    const { visitorEmail, visitorName, message, category, priority } = req.body || {};
    const accessRequestId = req.body?.accessRequestId || req.body?.access_request_id || null;
    const customerId = req.user.id;
    const businessId = req.params.businessId;
    const normalizedMessage = typeof message === 'string' ? message.trim() : '';
    const normalizedCategory = typeof category === 'string' ? category.trim().toLowerCase() : '';
    const normalizedPriority = typeof priority === 'string' ? priority.trim().toLowerCase() : 'normal';
    const normalizedVisitorName = typeof visitorName === 'string' ? visitorName.trim().slice(0, 255) : '';
    const normalizedVisitorEmail = typeof visitorEmail === 'string' ? visitorEmail.trim().slice(0, 255) : '';
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return sendValidationError(res, { clientRequestId: 'Must be a valid UUID' });
    }
    const validCategories = new Set(['billing', 'technical', 'sales', 'account', 'general', 'support_request', 'escalation', 'accessibility']);
    const validPriorities = new Set(['low', 'normal', 'high', 'urgent']);

    // Validate input
    if (!normalizedMessage || normalizedMessage.length > 5000 || !validCategories.has(normalizedCategory)) {
      return sendValidationError(res, {
        message: 'Message is required and must be 5000 characters or fewer',
        category: 'Invalid support category',
      });
    }
    if (!validPriorities.has(normalizedPriority)) {
      return sendValidationError(res, { priority: 'Invalid priority' });
    }

    // G1-B7: booking-linked support. A customer filing from a booking or
    // job detail may pass job_id / booking_id. Both are validated against
    // the caller's own records and fail closed (403) when the id is not
    // theirs; a malformed id is a 400. The linkage is stored on the
    // conversation's channel_metadata JSONB (migration 403), so no new
    // column and no new migration is needed. The missing side is derived:
    // a job resolves its booking via booking_requests.converted_to_job_id
    // and a booking resolves its job the same way, each side re-checked
    // for ownership before it is attached.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const rawJobId = req.body?.job_id ?? req.body?.jobId ?? null;
    const rawBookingId = req.body?.booking_id ?? req.body?.bookingId ?? null;
    if (rawJobId != null && !UUID_RE.test(String(rawJobId))) {
      return sendValidationError(res, { jobId: 'Must be a valid UUID' });
    }
    if (rawBookingId != null && !UUID_RE.test(String(rawBookingId))) {
      return sendValidationError(res, { bookingId: 'Must be a valid UUID' });
    }
    let linkedJobId = rawJobId ? String(rawJobId) : null;
    let linkedBookingId = rawBookingId ? String(rawBookingId) : null;
    if (linkedBookingId) {
      const { rows: bookingRows } = await pool.query(
        `SELECT id, customer_id, booked_by_user_id, converted_to_job_id
           FROM booking_requests WHERE id = $1`,
        [linkedBookingId]
      );
      const booking = bookingRows[0];
      if (!booking || (String(booking.customer_id) !== String(customerId)
          && String(booking.booked_by_user_id || '') !== String(customerId))) {
        return sendError(res, 403, 'Access denied');
      }
      if (!linkedJobId && booking.converted_to_job_id) linkedJobId = String(booking.converted_to_job_id);
    }
    if (linkedJobId) {
      const { rows: jobRows } = await pool.query(
        `SELECT id, client_id, assigned_helper_id FROM jobs
          WHERE id = $1 AND deleted_at IS NULL`,
        [linkedJobId]
      );
      const job = jobRows[0];
      if (!job || (String(job.client_id) !== String(customerId)
          && String(job.assigned_helper_id || '') !== String(customerId))) {
        return sendError(res, 403, 'Access denied');
      }
      if (!linkedBookingId) {
        const { rows: derivedRows } = await pool.query(
          `SELECT id, customer_id, booked_by_user_id FROM booking_requests
            WHERE converted_to_job_id = $1 LIMIT 1`,
          [linkedJobId]
        );
        const derived = derivedRows[0];
        if (derived && (String(derived.customer_id) === String(customerId)
            || String(derived.booked_by_user_id || '') === String(customerId))) {
          linkedBookingId = String(derived.id);
        }
      }
    }
    // G1-D14: tool-rental booking linkage. Tool-booking ids are
    // BIGSERIAL integers, not UUIDs, so they ride a separate leg: the
    // renter (tool_rentals_bookings.customer_id) may attach their own
    // rental; the tool owner and strangers fail closed (403). No job
    // or helper booking is ever derived from a tool booking.
    const rawToolBookingId = req.body?.tool_booking_id ?? req.body?.toolBookingId ?? null;
    if (rawToolBookingId != null && !/^\d{1,18}$/.test(String(rawToolBookingId))) {
      return sendValidationError(res, { toolBookingId: 'Must be a valid tool booking id' });
    }
    let linkedToolBookingId = rawToolBookingId ? String(rawToolBookingId) : null;
    if (linkedToolBookingId) {
      const { rows: toolBookingRows } = await pool.query(
        `SELECT id, customer_id, owner_id FROM tool_rentals_bookings WHERE id = $1`,
        [linkedToolBookingId]
      );
      const toolBooking = toolBookingRows[0];
      if (!toolBooking || String(toolBooking.customer_id) !== String(customerId)) {
        return sendError(res, 403, 'Access denied');
      }
    }
    const linkedMetadata = {};
    if (linkedJobId) linkedMetadata.job_id = linkedJobId;
    if (linkedBookingId) linkedMetadata.booking_id = linkedBookingId;
    if (linkedToolBookingId) linkedMetadata.tool_booking_id = linkedToolBookingId;
    if (visitorEmail != null && (String(visitorEmail).trim().length > 255 || !normalizedVisitorEmail || !/^\S+@\S+\.\S+$/.test(normalizedVisitorEmail))) {
      return sendValidationError(res, { visitorEmail: 'Must be a valid email address' });
    }
    if (visitorName != null && (String(visitorName).trim().length > 255 || !normalizedVisitorName)) {
      return sendValidationError(res, { visitorName: 'Must not be empty' });
    }

    // Create the durable conversation and first message before routing. Both
    // customer and admin surfaces read these same tables.
    const conversationQuery = clientRequestId ? `
      INSERT INTO support_conversations (
        customer_id, business_id, subject, description, category, priority, status, access_request_id, created_at, client_request_id, channel_metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, NOW(), $8, $9::jsonb)
      ON CONFLICT (client_request_id)
      WHERE client_request_id IS NOT NULL DO NOTHING
      RETURNING id, created_at, status, agent_id
    ` : `
      INSERT INTO support_conversations (
        customer_id, business_id, subject, description, category, priority, status, access_request_id, created_at, channel_metadata
      ) VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, NOW(), $8::jsonb)
      RETURNING id, created_at
    `;

    // Persist the opening message in the canonical conversation message table.
    const messageQuery = `
      INSERT INTO support_conversation_messages
      (conversation_id, sender_id, content, message_type, is_agent, created_at)
      VALUES ($1, $2, $3, 'text', false, NOW())
      RETURNING id
    `;

    const createdConversation = await withTransaction(pool, async (client) => {
      let ownedAccessRequestId = null;
      if (/^\d{1,18}$/.test(String(accessRequestId || ''))) {
        const { rows: accessRows } = await client.query(
          `SELECT id
             FROM access_requests
            WHERE id = $1
              AND applicant_id = $2
              AND status IN ('draft', 'submitted', 'in_review', 'needs_information')
            LIMIT 1`,
          [String(accessRequestId), customerId],
        );
        ownedAccessRequestId = accessRows[0]?.id || null;
      }

      const conversationResult = await client.query(conversationQuery, [
        customerId,
        businessId,
        `${normalizedCategory.charAt(0).toUpperCase() + normalizedCategory.slice(1)} Support Request`,
        normalizedMessage,
        normalizedCategory,
        normalizedPriority,
        ownedAccessRequestId,
        ...(clientRequestId ? [clientRequestId] : []),
        JSON.stringify(linkedMetadata),
      ]);

      if (!conversationResult.rows[0] && clientRequestId) {
        const existing = await client.query(
          `SELECT id, created_at, status, agent_id
             FROM support_conversations
            WHERE customer_id = $1 AND client_request_id = $2
            LIMIT 1`,
          [customerId, clientRequestId],
        );
        if (!existing.rows[0]) throw new Error('Support conversation retry could not be recovered');
        return { ...existing.rows[0], replayed: true };
      }

      const ticketId = conversationResult.rows[0].id;
      const openingMessageQuery = clientRequestId ? `
        INSERT INTO support_conversation_messages
        (conversation_id, sender_id, content, message_type, is_agent, created_at, client_message_id)
        VALUES ($1, $2, $3, 'text', false, NOW(), $4)
        ON CONFLICT (conversation_id, client_message_id)
        WHERE client_message_id IS NOT NULL DO NOTHING
        RETURNING id
      ` : messageQuery;
      await client.query(openingMessageQuery, [
        ticketId,
        customerId,
        normalizedMessage,
        ...(clientRequestId ? [clientRequestId] : []),
      ]);
      await client.query(
        `UPDATE support_conversations
         SET message_count = 1, customer_message_count = 1, updated_at = NOW()
         WHERE id = $1`,
        [ticketId]
      );

      return { ...conversationResult.rows[0], replayed: false };
    }, 'create_support_conversation');

    const ticketId = createdConversation.id;

    if (createdConversation.replayed) {
      return res.status(200).json({
        ticketId,
        routedTo: createdConversation.agent_id ? 'agent' : 'queue',
        resumed: true,
        idempotent: true,
        ...(linkedJobId ? { jobId: linkedJobId } : {}),
        ...(linkedBookingId ? { bookingId: linkedBookingId } : {}),
        ...(linkedToolBookingId ? { toolBookingId: linkedToolBookingId } : {}),
      });
    }

    // Layer 1-3 Routing
    const routing = await SupportRoutingService.routeTicket({
      customerId,
      businessId,
      category: normalizedCategory,
      message: normalizedMessage,
      priority: normalizedPriority,
    });

    let assignedAgentId = null;
    let response = {
      ticketId,
      routedTo: routing.routedTo,
      confidence: routing.confidence,
      ...(linkedJobId ? { jobId: linkedJobId } : {}),
      ...(linkedBookingId ? { bookingId: linkedBookingId } : {}),
      ...(linkedToolBookingId ? { toolBookingId: linkedToolBookingId } : {}),
    };

    // If routed to agent, assign immediately
    if (routing.routedTo === 'agent' && routing.agentId) {
      assignedAgentId = routing.agentId;
      await withTransaction(pool, async (client) => {
        // The conversation and assignment history are the same state change.
        // Conditional ownership prevents a concurrent router from creating a
        // second assignment for the same ticket.
        const claimed = await client.query(
          `UPDATE support_conversations
           SET agent_id = $1, status = 'in_progress', assigned_at = NOW(), updated_at = NOW()
           WHERE id = $2 AND agent_id IS NULL
             AND status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
           RETURNING id`,
          [assignedAgentId, ticketId]
        );
        if (!claimed.rows.length) {
          const error = new Error('CONVERSATION_ALREADY_ASSIGNED');
          error.code = 'CONVERSATION_ALREADY_ASSIGNED';
          throw error;
        }

        await client.query(
          `INSERT INTO conversation_assignments
           (conversation_id, agent_id, business_id, assignment_type, claimed_at, status)
           VALUES ($1, $2, $3, 'auto', NOW(), 'active')`,
          [ticketId, assignedAgentId, businessId]
        );

        // A retried/legacy ticket may already have a queue row. Keep that
        // row's routing state aligned without requiring one to exist.
        await client.query(
          `UPDATE support_queue
           SET status = 'assigned', routed_to_agent_id = $1, claimed_at = NOW()
           WHERE conversation_id = $2 AND business_id = $3`,
          [assignedAgentId, ticketId, businessId]
        );
      }, 'route_created_support_conversation_to_agent');

      response.assignedAgent = {
        id: routing.agent.id,
        name: `${routing.agent.first_name} ${routing.agent.last_name}`,
        email: routing.agent.email,
      };

      // Notify agent via WebSocket
      WebSocketService.notifyAgent(assignedAgentId, 'ticket:new-assignment', {
        ticketId,
        customerName: normalizedVisitorName,
        customerEmail: normalizedVisitorEmail,
        category: normalizedCategory,
        message: normalizedMessage,
        timestamp: new Date().toISOString(),
      });
      try {
        const { rows: agentUsers } = await pool.query(
          'SELECT user_id FROM support_agents WHERE id = $1',
          [assignedAgentId]
        );
        if (agentUsers[0]?.user_id) {
          void sendNotification({
            userId: agentUsers[0].user_id,
            type: 'new_message',
            title: 'New support conversation assigned',
            body: normalizedMessage,
            data: { supportConversationId: String(ticketId) },
            action_url: '/support/agent',
            idempotencyKey: `support-assignment:${ticketId}:${assignedAgentId}`,
          }).catch((error) => {
            logger.warn('Support assignment notification failed', { ticketId, error: error.message });
          });
        }
      } catch (notificationLookupError) {
        logger.warn('Support assignment notification lookup failed', {
          ticketId,
          error: notificationLookupError.message,
        });
      }

      logger.info('Ticket routed to agent', {
        ticketId,
        agentId: assignedAgentId,
        category: normalizedCategory,
      });
    } else if (routing.routedTo === 'queue') {
      const waitingConversation = await withTransaction(pool, async (client) => {
        const { rows: waitingRows } = await client.query(
          `UPDATE support_conversations
           SET status = 'waiting_for_agent',
               live_wait_started_at = COALESCE(live_wait_started_at, NOW()),
               live_wait_expires_at = COALESCE(live_wait_expires_at, NOW() + INTERVAL '5 minutes'),
               updated_at = NOW()
           WHERE id = $1 AND agent_id IS NULL
             AND status NOT IN ('resolved', 'closed', 'merged', 'pending_verification')
           RETURNING status, agent_id, live_wait_expires_at, live_wait_ended_at`,
          [ticketId]
        );
        if (!waitingRows.length) {
          const error = new Error('CONVERSATION_ALREADY_ASSIGNED');
          error.code = 'CONVERSATION_ALREADY_ASSIGNED';
          throw error;
        }

        await client.query(
          `INSERT INTO support_queue (business_id, conversation_id, priority, status, queued_at)
           VALUES ($1, $2, $3, 'waiting', NOW())
           ON CONFLICT DO NOTHING`,
          [businessId, ticketId, normalizedPriority]
        );
        return waitingRows[0];
      }, 'queue_created_support_conversation');

      response.message = 'Your request has been queued. An agent will help you shortly.';
      response.waiting = waitingState(waitingConversation);

      logger.info('Ticket queued', { ticketId, category: normalizedCategory });
    } else if (routing.routedTo === 'ai') {
      // Handled by the customer widget. Plain wording only: this response
      // must never claim an assistant that may not be available (item 13).
      response.message = 'Your request has been received. Support will help you shortly.';
    }

    // Broadcast to admins
    WebSocketService.broadcastToAdmins('ticket:created', {
      ticketId,
      customer: { id: customerId, name: normalizedVisitorName, email: normalizedVisitorEmail },
      category: normalizedCategory,
      priority: normalizedPriority,
      routedTo: routing.routedTo,
      timestamp: new Date().toISOString(),
    });

    res.json(response);
  } catch (err) {
    if (err.code === 'CONVERSATION_ALREADY_ASSIGNED') {
      return sendError(res, 409, 'Conversation was already routed');
    }
    logger.error('Create conversation error', { error: err.message });
    sendError(res, 500, 'Failed to create support conversation');
  }
};

// Get conversation details
exports.getConversation = async (req, res) => {
  try {
    const { ticketId } = req.params;

    const query = `
      SELECT
        sc.id, sc.customer_id, sc.business_id, sc.subject, sc.category,
        sc.priority, sc.status, sc.agent_id, sc.created_at,
        au.first_name as agent_first_name, au.last_name as agent_last_name, ${contactRead.projectJoined(AGENT_CONTACT)}
      FROM support_conversations sc
      LEFT JOIN support_agents sa ON sc.agent_id = sa.id
      LEFT JOIN users au ON au.id = sa.user_id
      WHERE sc.id = $1
    `;

    const result = await pool.query(query, [ticketId]);
    if (result.rows.length === 0) {
      return sendError(res, 404, 'Conversation not found');
    }

    const conversation = result.rows[0];
    if (!(await canViewConversation(conversation, req.user))) {
      return sendError(res, 403, 'Access denied');
    }

    // Get the case's messages (excluding redacted ones). One Case:
    // the thread lives in support_conversation_messages; sender_type
    // and sender_name are derived the way the case surfaces derive
    // them (agent flag + the sender's user record).
    const messagesQuery = `
      SELECT m.id,
             CASE WHEN m.is_agent THEN 'agent' ELSE 'customer' END AS sender_type,
             m.sender_id,
             COALESCE(NULLIF(trim(concat_ws(' ', u.first_name, u.last_name)), ''), sc.guest_name) AS sender_name,
             m.content, m.message_type, m.created_at, NULL::timestamptz AS expires_at
      FROM support_conversation_messages m
      JOIN support_conversations sc ON sc.id = m.conversation_id
      LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = $1 AND m.redacted_at IS NULL
      ORDER BY m.created_at ASC
    `;
    const messagesResult = await pool.query(messagesQuery, [ticketId]);

    res.json({
      conversation:contactRead.hydrateJoined(conversation,AGENT_CONTACT),
      messages: messagesResult.rows,
    });
  } catch (err) {
    logger.error('Get conversation error', { error: err.message });
    sendError(res, 500, 'Failed to fetch conversation');
  }
};

// Send message
exports.sendMessage = async (req, res) => {
  req.params.conversationId = req.params.ticketId;
  req.body = {
    ...req.body,
    content: req.body.content || req.body.message,
    isInternal: false,
  };
  return supportConversationsController.addMessage(req, res);
};

// Update conversation status
exports.updateStatus = async (req, res) => {
  try {
    const { ticketId } = req.params;
    const { status } = req.body;

    const validStatuses = ['open', 'assigned', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
    if (!validStatuses.includes(status)) {
      return sendValidationError(res, { status: 'Invalid status' });
    }

    const conversationResult = await pool.query(
      'SELECT id, business_id, customer_id, agent_id, status FROM support_conversations WHERE id = $1',
      [ticketId]
    );
    if (!conversationResult.rows.length) {
      return sendError(res, 404, 'Conversation not found');
    }
    if (!(await canManageConversation(conversationResult.rows[0], req.user))) {
      return sendError(res, 403, 'Access denied');
    }
    if (isTerminalConversationStatus(conversationResult.rows[0].status)) {
      return sendError(res, 409, 'Closed conversations cannot change status');
    }

    const normalizedStatus = status === 'waiting_customer' ? 'waiting_for_customer' : status;
    const result = await withTransaction(pool, async (client) => {
      const updated = await client.query(
        `UPDATE support_conversations SET status = $1::varchar, updated_at = NOW(),
          resolved_at = CASE WHEN $1::varchar = 'resolved' THEN NOW() ELSE resolved_at END,
          closed_at = CASE WHEN $1::varchar = 'closed' THEN NOW() ELSE closed_at END
          WHERE id = $2 AND status = $3 AND agent_id IS NOT DISTINCT FROM $4
          RETURNING *`, [normalizedStatus, ticketId, conversationResult.rows[0].status, conversationResult.rows[0].agent_id]);
      if (!updated.rows.length) return null;
      if (['resolved', 'closed'].includes(normalizedStatus)) {
        await client.query(`UPDATE support_queue SET status = 'removed', removed_at = NOW(), reason_removed = $2
          WHERE conversation_id = $1 AND status <> 'removed'`, [ticketId, normalizedStatus]);
        await client.query(`UPDATE conversation_assignments SET status = 'completed',
          released_at = COALESCE(released_at,NOW()),
          duration_seconds = COALESCE(duration_seconds, EXTRACT(EPOCH FROM NOW()-claimed_at)::integer)
          WHERE conversation_id = $1 AND status = 'active'`, [ticketId]);
      }
      return updated;
    }, 'legacy_support_status');
    if (!result) return sendError(res, 409, 'Conversation changed before status update');

    // Broadcast status change
    WebSocketService.broadcastToTicket(ticketId, 'ticket:status-changed', {
      ticketId,
      status,
      timestamp: new Date().toISOString(),
    });

    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Update status error', { error: err.message });
    sendError(res, 500, 'Failed to update status');
  }
};

// Assign ticket to agent
exports.assignToAgent = async (req, res) => {
  try {
    const { ticketId } = req.params;
    const { agentId } = req.body;

    const conversationResult = await pool.query(
      'SELECT id, business_id, customer_id, agent_id, status FROM support_conversations WHERE id = $1',
      [ticketId]
    );
    if (!conversationResult.rows.length) {
      return sendError(res, 404, 'Conversation not found');
    }
    const canAssign = supportEmployerService.isPlatformAdmin(req.user.role)
      || await supportEmployerService.userCanAdministrateBusiness(
        conversationResult.rows[0].business_id,
        req.user.id
      );
    if (!canAssign) return sendError(res, 403, 'Access denied');
    if (isTerminalConversationStatus(conversationResult.rows[0].status)) {
      return sendError(res, 409, 'Closed conversations cannot be assigned');
    }

    // Manual assignment must use the same connected, fresh, capacity-aware
    // eligibility view as automatic routing.
    const availability = await SupportRoutingService.getLiveAvailability(
      conversationResult.rows[0].business_id
    );
    const selectedAgent = availability.liveAgents.find((agent) => agent.id === agentId);
    if (!selectedAgent) {
      return sendError(res, 409, 'Agent is not live-ready or has no remaining capacity');
    }

    // Verify the selected agent still exists and is active before writing.
    const agentQuery = `
      SELECT sa.id, u.id AS user_id, u.first_name, u.last_name
      FROM support_agents sa
      JOIN users u ON u.id = sa.user_id
      WHERE sa.id = $1 AND sa.status = 'active' AND sa.is_available = true AND u.is_active = true
    `;
    const agentResult = await pool.query(agentQuery, [agentId]);
    if (agentResult.rows.length === 0) {
      return sendError(res, 404, 'Agent not found or inactive');
    }

    // Assign
    const assignQuery = `
      UPDATE support_conversations
      SET agent_id = $1, status = 'in_progress', assigned_at = NOW(), updated_at = NOW()
      WHERE id = $2
        AND status NOT IN (${TERMINAL_CONVERSATION_STATUS_SQL})
        AND (
          SELECT COUNT(*)
          FROM support_conversations active_conversations
          WHERE active_conversations.agent_id = $1
            AND active_conversations.status NOT IN (${TERMINAL_CONVERSATION_STATUS_SQL})
            AND active_conversations.id <> $2
        ) < COALESCE((
          SELECT max_concurrent_chats FROM support_agents WHERE id = $1
        ), 3)
      RETURNING *
    `;

    const result = await withTransaction(pool, async (client) => {
      // All routing paths coordinate capacity using the selected agent lock.
      const locked = await client.query(
        `SELECT sa.id FROM support_agents sa JOIN users u ON u.id=sa.user_id
           WHERE sa.id=$1 AND sa.status='active' AND sa.is_available=true AND u.is_active=true FOR UPDATE OF sa`, [agentId]);
      if (!locked.rows.length) return null;
      const conversation = await client.query(
        `SELECT agent_id, business_id, status FROM support_conversations WHERE id=$1 FOR UPDATE`,[ticketId]);
      const row = conversation.rows[0];
      if (!row || row.business_id !== conversationResult.rows[0].business_id || isTerminalConversationStatus(row.status)) return null;
      const updated = await client.query(assignQuery, [agentId, ticketId]);
      if (!updated.rows.length) return null;
      await client.query(`UPDATE conversation_assignments SET status='completed',
        released_at=COALESCE(released_at,NOW()),
        duration_seconds=COALESCE(duration_seconds, EXTRACT(EPOCH FROM NOW()-claimed_at)::integer)
        WHERE conversation_id=$1 AND status='active' AND agent_id <> $2`, [ticketId, agentId]);
      await client.query(`INSERT INTO conversation_assignments
        (conversation_id, agent_id, business_id, assignment_type, claimed_at, status)
        SELECT $1,$2,$3,'manual',NOW(),'active' WHERE NOT EXISTS
          (SELECT 1 FROM conversation_assignments WHERE conversation_id=$1 AND agent_id=$2 AND status='active')`,
        [ticketId, agentId, row.business_id]);
      await client.query(`UPDATE support_queue SET status='assigned', routed_to_agent_id=$2, claimed_at=NOW()
        WHERE conversation_id=$1 AND status IN ('waiting','assigned','routed')`, [ticketId, agentId]);
      return updated;
    }, 'support_manual_assignment');
    if (!result) return sendError(res, 409, 'Agent reached capacity or conversation changed');

    // Notify agent via WebSocket
    WebSocketService.notifyAgent(agentId, 'ticket:assigned-to-you', {
      ticketId,
      timestamp: new Date().toISOString(),
    });
    if (agentResult.rows[0]?.user_id) {
      void sendNotification({
        userId: agentResult.rows[0].user_id,
        type: 'new_message',
        title: 'Support conversation assigned',
        body: 'A support conversation was assigned to you.',
        data: { supportConversationId: String(ticketId) },
        action_url: '/support/agent',
        idempotencyKey: `support-assignment:${ticketId}:${agentId}`,
      }).catch((error) => {
        logger.warn('Manual support assignment notification failed', { ticketId, error: error.message });
      });
    }

    // Notify customer
    WebSocketService.broadcastToTicket(ticketId, 'agent:assigned', {
      ticketId,
      agentName: `${agentResult.rows[0].first_name} ${agentResult.rows[0].last_name}`,
      timestamp: new Date().toISOString(),
    });

    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Assign agent error', { error: err.message });
    sendError(res, 500, 'Failed to assign agent');
  }
};

// Get connection status (for admin dashboard)
exports.getStatus = async (req, res) => {
  try {
    // /:businessId/status runs behind requireSupportBusinessAccess and reports
    // that business only; /status (no id) keeps the platform-wide view.
    const businessId = req.params.businessId ? scopedBusinessId(req) : null;
    const availability = await SupportRoutingService.getLiveAvailability(businessId);
    if (businessId) {
      return res.json({
        businessId,
        agents: availability.liveAvailableAgents,
        liveAvailableAgents: availability.liveAvailableAgents,
        onlineAgents: availability.onlineAgents,
        availableCapacity: availability.availableCapacity,
        markedAvailableAgents: availability.markedAvailableAgents,
        diagnostics: availability.diagnostics,
        socketAgents: availability.onlineAgents,
      });
    }
    const status = WebSocketService.getConnectionStatus();

    res.json({
      ...status,
      agents: availability.liveAvailableAgents,
      liveAvailableAgents: availability.liveAvailableAgents,
      onlineAgents: availability.onlineAgents,
      availableCapacity: availability.availableCapacity,
      markedAvailableAgents: availability.markedAvailableAgents,
      diagnostics: availability.diagnostics,
      socketAgents: status.agents,
    });
  } catch (err) {
    logger.error('Get status error', { error: err.message });
    sendError(res, 500, 'Failed to fetch status');
  }
};
