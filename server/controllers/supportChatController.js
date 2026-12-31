const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const {userContactRead: contactRead}=require('../security/userContactRead');
const pool = require('../db');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const { enqueueMessageNotification, enqueueConversationMessageNotifications } = require('../services/messageNotificationService');
const { withTransaction } = require('../utils/transaction');
const { maskEmail } = require('../utils/directQuote');
const { absoluteUrl } = require('../utils/publicSiteUrl');
const { hasGlobalGrant, lookupGrants } = require('../middleware/adminAuth');
const { isImpersonatedRequest } = require('../middleware/rejectImpersonated');
const { createSupportCase } = require('../services/supportCaseService');

function getClientRequestId(req) {
  const value = req.get?.('Idempotency-Key')
    || req.body?.clientRequestId
    || req.body?.client_request_id
    || null;
  if (!value) return null;
  const id = String(value).trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ? id
    : false;
}

/**
 * Check if any admins are online via Socket.IO
 */
async function getOnlineAdminCount() {
  const adminSocketCount = await socketService.getSocketCount('admins');
  return adminSocketCount > 0 ? adminSocketCount : 0;
}

/**
 * POST /api/support-chat/initiate
 *
 * Initiates a support chat session. Routes to live admin if admins are online,
 * otherwise creates a support ticket and returns escalation info.
 */
async function initiateSupportChat(req, res) {
  try {
    const { message, visitorName, visitorEmail } = req.body;
    const userId = req.user?.id; // Null for guests
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return res.status(400).json({ error: 'clientRequestId must be a valid UUID', code: 'validation_failed' });
    }
    
    // Validate input
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }
    if (!visitorName || !visitorName.trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (!visitorEmail || !visitorEmail.trim()) {
      return res.status(400).json({ error: 'Email is required' });
    }
    const adminCount = await getOnlineAdminCount();

    // The legacy live-chat tables require an authenticated customer_id and
    // sender_id. Guests use the verified support escalation flow instead of
    // reaching a guaranteed database failure.
    if (!userId) {
      return handleTicketEscalation(req, res, visitorName, visitorEmail, message, null, clientRequestId);
    }
    
    if (adminCount > 0) {
      // Route to live admin support
      return handleLiveAdminChat(req, res, userId, visitorName, visitorEmail, message, clientRequestId);
    } else {
      // No admins online - escalate to support ticket
      return handleTicketEscalation(req, res, visitorName, visitorEmail, message, userId, clientRequestId);
    }
  } catch (err) {
    logger.error('initiateSupport Chat error', { message: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to initiate support chat' });
  }
}

/**
 * Handle live chat with admin
 */
async function handleLiveAdminChat(req, res, userId, visitorName, visitorEmail, message, clientRequestId = null) {
  try {
    // Assign the conversation to an admin who is actually online (socket
    // presence), not just the first admin row in the database. Prefer
    // super_admin, then regular admin. Falls back to ticket escalation when
    // no admin socket is connected.
    const { rows: admins } = await pool.query(
      `SELECT u.id, u.role FROM users u
       WHERE u.role IN ('super_admin', 'admin')
       AND u.is_active = TRUE
       AND u.deleted_at IS NULL
       ORDER BY u.role = 'super_admin' DESC, u.id ASC
       LIMIT 100`
    );
    const supportAdmins = [];
    for (const candidate of admins) {
      if (candidate.role === 'super_admin' || await hasGlobalGrant(candidate.id, 'manage_support')) {
        supportAdmins.push(candidate);
      }
    }
    const admin = supportAdmins.find((candidate) => socketService.isOnline(candidate.id)) || null;

    if (!admin) {
      // No online admin found, escalate to ticket
      return handleTicketEscalation(req, res, visitorName, visitorEmail, message, userId, clientRequestId);
    }

    let conversationId = null;
    let replayed = false;
    if (clientRequestId) {
      const { rows: existing } = await pool.query(
        `SELECT id FROM conversations
          WHERE customer_id = $1 AND support_client_request_id = $2
          LIMIT 1`,
        [userId, clientRequestId],
      );
      conversationId = existing[0]?.id || null;
      replayed = Boolean(conversationId);
    }

    // Create a support conversation
    // For support chats, customer_id is the visitor and helper_id is the admin
    if (!conversationId) {
      const { rows } = await pool.query(
        `INSERT INTO conversations (
          customer_id, helper_id, job_id, status, created_at, last_message_at, support_client_request_id
        ) VALUES ($1, $2, NULL, $3, NOW(), NOW(), $4)
        ON CONFLICT (customer_id, support_client_request_id)
        WHERE support_client_request_id IS NOT NULL DO NOTHING
        RETURNING id`,
        [userId || null, admin.id, 'active', clientRequestId]
      );
      conversationId = rows[0]?.id || null;
      if (!conversationId && clientRequestId) {
        const { rows: replay } = await pool.query(
          `SELECT id FROM conversations
            WHERE customer_id = $1 AND support_client_request_id = $2
            LIMIT 1`,
          [userId, clientRequestId],
        );
        conversationId = replay[0]?.id || null;
        replayed = Boolean(conversationId);
      }
    }
    if (!conversationId) throw new Error('Failed to create support conversation');

    // Insert the message and durable notification intent atomically. The
    // realtime broadcast remains a post-commit side effect.
    const transactionResult = await withTransaction(pool, async (client) => {
      const { rows: messageRows } = await primaryMessageEncryption.insertMessage(client, 'supportKeyedId', true,
        [conversationId, userId, message, clientRequestId]
      );
      let messageId = messageRows[0]?.id || null;
      const wasReplayed = !messageId && Boolean(clientRequestId);
      if (wasReplayed) {
        const { rows: existingMessage } = await client.query(
          `SELECT id FROM messages
             WHERE conversation_id = $1 AND client_message_id = $2
             LIMIT 1`,
          [conversationId, clientRequestId]
        );
        messageId = existingMessage[0]?.id || null;
      }
      if (!messageId) throw new Error('Failed to create support message');
      if (!wasReplayed) {
        await client.query(
          `UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [conversationId]
        );
        await enqueueMessageNotification({
          dbClient: client,
          messageId,
          conversationId,
          recipientId: admin.id,
          senderName: visitorName || 'OxSteed customer',
          body: message,
          actionUrl: `/messages/${conversationId}`,
        });
      }
      return { messageId, wasReplayed };
    }, 'support_live_message');
    replayed = transactionResult.wasReplayed;

    // Notify all online admins about new support chat
    if (!replayed) {
      socketService.broadcastToAdmins('support:new_chat', {
        conversationId,
        visitorName,
        visitorEmail,
        message,
        userId,
        timestamp: new Date().toISOString(),
      });
    }

    res.status(replayed ? 200 : 201).json({
      success: true,
      routedTo: 'live_admin',
      conversationId,
      message: 'Connected with support team',
      timestamp: new Date().toISOString(),
      idempotent: replayed,
    });
  } catch (err) {
    logger.error('handleLiveAdminChat error', { message: err.message });
    // Fall back to ticket escalation if chat creation fails
    handleTicketEscalation(req, res, visitorName, visitorEmail, message, userId, clientRequestId);
  }
}

/**
 * Handle support ticket escalation
 */
async function handleTicketEscalation(
  req,
  res,
  visitorName,
  visitorEmail,
  message,
  userId = null,
  clientRequestId = null,
) {
  try {
    // One Case: the widget escalation fallback opens a support case
    // through the single creation path (first message and
    // clientRequestId replay handled inside). The response keeps its
    // ticket-era shape; ticketNumber is the case number.
    const ticket = await createSupportCase(pool, {
      userId,
      name: visitorName,
      email: visitorEmail,
      subject: 'Support request',
      message,
      category: 'general',
      priority: 'normal',
      metadata: { source: 'widget' },
      clientRequestId: clientRequestId || null,
      clientMessageId: clientRequestId || null,
    });
    const replayed = ticket.replayed;

    // Respond FIRST so a slow mail provider never blocks the user, then fan
    // out the admin emails off the request path (fire-and-forget with error
    // logging). Replays never re-send.
    res.status(replayed ? 200 : 201).json({
      success: true,
      routedTo: 'support_ticket',
      ticketNumber: ticket.ticket_number,
      message: 'Your request has been recorded. We\'ll get back to you soon.',
      timestamp: new Date().toISOString(),
      idempotent: replayed,
    });

    if (!replayed) {
      sendTicketEscalationEmails({
        ticketNumber: ticket.ticket_number,
        visitorName,
        visitorEmail,
        message,
      }).catch((err) => {
        logger.warn('Support ticket escalation emails failed', { message: err.message });
      });
      // Customer 360 watchlist: notify watching admins (best-effort, skip guests).
      if (userId) {
        try {
          const { notifyWatchers } = require('./customer360Controller');
          await notifyWatchers({
            targetUserIds: [String(userId)],
            eventType: 'ticket',
            refId: ticket.id,
            title: 'Support request',
          });
        } catch (watchErr) { /* never fail the response */ }
      }
    }
  } catch (err) {
    logger.error('handleTicketEscalation error', { message: err.message });
    res.status(500).json({ error: 'Failed to create support request' });
  }
}

/**
 * Fire-and-forget fan-out for a freshly escalated support ticket: one email
 * to the support inbox plus one per admin/super_admin. Never awaited on the
 * request path; every failure is logged via the structured logger.
 */
async function sendTicketEscalationEmails({ ticketNumber, visitorName, visitorEmail, message }) {
  try {
    const emailService = require('../utils/email');
    await emailService.sendEmail({
      to: 'support@oxsteed.com',
      subject: `New Support Request from ${visitorName}`,
      text: `Name: ${visitorName}\nEmail: ${visitorEmail}\nMessage: ${message}`,
    });

    const { rows: admins } = await pool.query(
      `SELECT id, ${contactRead.encrypted?'':'email, '}first_name, role
         FROM users
        WHERE role IN ('admin', 'super_admin')
          AND is_active = TRUE
          AND deleted_at IS NULL
          AND ${contactRead.emailPresent()}`
    );
    const supportAdmins = [];
    for (const admin of admins) {
      if (admin.role === 'super_admin' || await hasGlobalGrant(admin.id, 'manage_support')) {
        if (!contactRead.encrypted) supportAdmins.push(admin);
        else {
          try {
            const {rows:[row]}=await pool.query(`SELECT id, ${contactRead.project(['email'])} FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL`,[admin.id]);
            if(row) supportAdmins.push({...admin,email:contactRead.hydrate(row,['email']).email});
          } catch(err) { logger.warn('Support ticket contact unavailable',{userId:admin.id,code:err.code}); }
        }
      }
    }
    await Promise.all(supportAdmins.map((admin) =>
      emailService.sendEmail({
        to: admin.email,
        subject: `[Ticket #${ticketNumber}] New support ticket opened`,
        text: `Hi ${admin.first_name || 'there'},\n\nA new support ticket has been opened via chat escalation.\n\nTicket number: #${ticketNumber}\nVisitor: ${visitorName} (${visitorEmail})\nMessage: ${message}\n\nView in Admin Dashboard: ${absoluteUrl('/support/agent')}`,
      }).catch((err) => { logger.warn('Failed to email admin about new ticket', { message: err.message, admin: maskEmail(admin.email) }); })
    ));
  } catch (emailErr) {
    logger.warn('Failed to send support ticket email notification', { message: emailErr.message });
  }
}

/**
 * POST /api/support-chat/messages
 *
 * Send a message in support chat (guest or authenticated user)
 */
// Reuse the exact global grant lookup, then pin the returned authority
// while this private support follow-up commits. Delegated support access
// remains valid only while its original grantor retains global authority.
async function pinSupportGrant(client,adminId){
  const grants=await lookupGrants(adminId,'manage_support',client);
  const grant=grants.find(row=>row.region_id==null);
  if(!grant)return false;
  const direct=async(grantee,grantId=null)=>{
    const {rows:[row]}=await client.query(
      `SELECT id FROM admin_permission_grants WHERE grantee_id=$1 AND ($2::bigint IS NULL OR id=$2)
        AND region_id IS NULL AND permissions ? 'manage_support' AND revoked_at IS NULL
        AND expires_at>clock_timestamp() ORDER BY id LIMIT 1 FOR SHARE NOWAIT`,[grantee,grantId]);
    return Boolean(row);
  };
  if(grant.grant_source==='direct')return direct(adminId,grant.id);
  if(grant.grant_source!=='delegated')return false;
  const {rows:[delegation]}=await client.query(
    `SELECT grantor_admin_id FROM delegation_grants WHERE id=$1 AND grantee_admin_id=$2
      AND scopes @> ARRAY['manage_support']::text[] AND status='active' AND revoked_at IS NULL
      AND expires_at>clock_timestamp() FOR SHARE NOWAIT`,[grant.id,adminId]);
  if(!delegation)return false;
  const {rows:[grantor]}=await client.query('SELECT id,role FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE NOWAIT',[delegation.grantor_admin_id]);
  if(!grantor)return false;
  return grantor.role==='super_admin'||(grantor.role==='admin'&&await direct(grantor.id));
}

// Stage-only: a support follow-up must belong to an actual traceable
// support chat, not every ordinary customer/helper conversation. Legacy
// threads without the existing initiation request identifier need separate
// provenance review; do not infer support identity from an admin role alone.
async function sendStageSupportMessage(req,res,{conversationId,message,clientRequestId,userId}){
  const denied=()=>Object.assign(new Error('Support conversation unavailable'),{status:403,code:'support_scope_denied'});
  const conflict=()=>Object.assign(new Error('Support message retry does not match'),{status:409,code:'support_request_conflict'});
  if(!clientRequestId)return res.status(400).json({error:'A support message request ID is required',code:'validation_failed'});
  if(isImpersonatedRequest(req))return res.status(403).json({error:'Impersonated sessions cannot send support messages',code:'impersonation_blocked'});
  try{
    const {msg,replayed}=await withTransaction(pool,async client=>{
      const {rows:[actor]}=await client.query('SELECT id,role FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE NOWAIT',[userId]);
      if(!actor)throw denied();
      const {rows:[conv]}=await client.query(
        `SELECT id,customer_id,helper_id,status,archived_at,support_client_request_id FROM conversations WHERE id=$1
          AND (customer_id=$2 OR helper_id=$2) AND business_id IS NULL AND job_id IS NULL
          AND support_client_request_id IS NOT NULL FOR UPDATE`,[conversationId,userId]);
      if(!conv||!conv.customer_id||!conv.helper_id||String(conv.customer_id)===String(conv.helper_id)||
        conv.status!=='active'||conv.archived_at)throw denied();
      const {rows:[customer]}=await client.query('SELECT id FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE NOWAIT',[conv.customer_id]);
      const {rows:[admin]}=await client.query('SELECT id,role FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE NOWAIT',[conv.helper_id]);
      if(!customer||!admin||!['admin','super_admin'].includes(admin.role)||
        (admin.role==='admin'&&!await pinSupportGrant(client,admin.id)))throw denied();
      // The old initiation could commit an empty parent before its message
      // transaction. Prove the existing keyed customer message itself.
      const {rows:[opening]}=await client.query(
        'SELECT * FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR SHARE NOWAIT',
        [conversationId,conv.support_client_request_id]);
      if(!opening||String(opening.sender_id)!==String(customer.id)||opening.message_type!=='text'||opening.deleted_at!=null||
        opening.reply_to_message_id!=null||(opening.attachments!=null&&(!Array.isArray(opening.attachments)||opening.attachments.length)))throw denied();
      try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,opening);}catch{throw denied();}
      if(String(clientRequestId).toLowerCase()===String(conv.support_client_request_id).toLowerCase())throw conflict();
      const recipientId=String(userId)===String(customer.id)?admin.id:customer.id;
      const {rows:[prior]}=await client.query('SELECT * FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE',[conversationId,clientRequestId]);
      if(prior){
        if(String(prior.sender_id)!==String(userId)||prior.message_type!=='text'||prior.content!==message||
          prior.deleted_at!=null||prior.reply_to_message_id!=null||
          (prior.attachments!=null&&(!Array.isArray(prior.attachments)||prior.attachments.length)))throw conflict();
        try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,prior);}catch{throw conflict();}
        return {msg:prior,replayed:true};
      }
      const {rows:[msg]}=await insertSupportFollowup(client,conversationId,userId,message,clientRequestId);
      if(!msg)throw conflict();
      await client.query('UPDATE conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1',[conversationId]);
      await enqueueConversationMessageNotifications({dbClient:client,messageId:msg.id,conversationId,recipientIds:[recipientId],senderId:userId,
        senderName:String(userId)===String(admin.id)?'OxSteed support':'OxSteed customer',body:message,actionUrl:`/messages/${conversationId}`});
      return {msg,replayed:false};
    },'support_stage_followup');
    if(!replayed){
      socketService.broadcastToConversation(conversationId,'message:new',{conversationId,messageId:msg.id,senderId:userId,content:message,timestamp:msg.created_at});
    }
    return res.status(replayed?200:201).json({success:true,messageId:msg.id,timestamp:msg.created_at,idempotent:replayed});
  }catch(error){
    if(error?.status===403||error?.status===409)return res.status(error.status).json({error:error.message,code:error.code});
    if(error?.code==='55P03'||error?.status===503||error?.statusCode===503)return res.status(503).json({error:'Support message temporarily unavailable',code:'support_message_unavailable'});
    logger.error('Staged support message failed',{code:error?.code||'support_message_error'});
    return res.status(500).json({error:'Failed to send message'});
  }
}

function insertSupportFollowup(client,conversationId,userId,message,clientRequestId){
  return primaryMessageEncryption.insertMessage(client,'supportKeyedBody',true,[conversationId,userId,message,clientRequestId]);
}

async function sendSupportMessage(req, res) {
  try {
    const { conversationId, message } = req.body;
    const userId = req.user?.id;
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return res.status(400).json({ error: 'clientRequestId must be a valid UUID', code: 'validation_failed' });
    }

    if (!userId) {
      return res.status(401).json({ error: 'Sign in to continue a live support chat' });
    }

    if (!conversationId || !message || !message.trim()) {
      return res.status(400).json({ error: 'Conversation ID and message are required' });
    }

    if(primaryMessageEncryption.STAGE_PRIMARY_MESSAGES)return await sendStageSupportMessage(req,res,{conversationId,message,clientRequestId,userId});

    // Verify user has access to this conversation (customer, helper, or admin)
    const { rows: [conv] } = await pool.query(
      `SELECT id, customer_id, helper_id, status FROM conversations
       WHERE id = $1 AND (customer_id = $2 OR helper_id = $2)`,
      [conversationId, userId]
    );

    if (!conv) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { msg, replayed } = await withTransaction(pool, async (client) => {
      const { rows: inserted } = await insertSupportFollowup(client,conversationId,userId,message,clientRequestId);
      let msg = inserted[0] || null;
      const replayed = !msg && Boolean(clientRequestId);
      if (!msg && clientRequestId) {
        const { rows: existing } = await client.query(
          `SELECT id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection() : 'content'}, created_at FROM messages
            WHERE conversation_id = $1 AND client_message_id = $2`,
          [conversationId, clientRequestId],
        );
        msg = existing[0] ? primaryMessageEncryption.present(existing[0], conversationId) : null;
      }
      if (!msg) throw new Error('Failed to send message');
      if (!replayed) {
        await client.query(
          `UPDATE conversations SET last_message_at = NOW(), updated_at = NOW()
           WHERE id = $1`,
          [conversationId]
        );
        await enqueueConversationMessageNotifications({
          dbClient: client,
          messageId: msg.id,
          conversationId,
          recipientIds: [conv.customer_id, conv.helper_id],
          senderId: userId,
          senderName: 'OxSteed customer',
          body: message,
          actionUrl: `/messages/${conversationId}`,
        });
      }
      return { msg, replayed };
    }, 'support_followup_message');

    if (!msg) return res.status(500).json({ error: 'Failed to send message' });

    if (!replayed) {

      // Emit via Socket.IO to both participants.
      socketService.broadcastToConversation(conversationId, 'message:new', {
        conversationId,
        messageId: msg.id,
        senderId: userId,
        content: message,
        timestamp: msg.created_at,
      });
    }

    res.status(replayed ? 200 : 201).json({
      success: true,
      messageId: msg.id,
      timestamp: msg.created_at,
      idempotent: replayed,
    });
  } catch (err) {
    logger.error('sendSupportMessage error', { message: err.message });
    res.status(500).json({ error: 'Failed to send message' });
  }
}

/**
 * GET /api/support-chat/admin-status
 *
 * Check if admins are currently online. Returns only a boolean: the exact
 * online admin count is internal and must not leak to unauthenticated
 * callers. The widget uses `available` to decide whether to offer live chat.
 */
async function getAdminStatus(req, res) {
  try {
    const onlineCount = await getOnlineAdminCount();
    const available = onlineCount > 0;
    res.json({
      adminsOnline: available,
      available,
      estimatedWaitTime: available ? '< 2 minutes' : null,
    });
  } catch (err) {
    logger.error('getAdminStatus error', { message: err.message });
    res.status(500).json({ error: 'Failed to get admin status' });
  }
}

module.exports = {
  initiateSupportChat,
  sendSupportMessage,
  getAdminStatus,
};
