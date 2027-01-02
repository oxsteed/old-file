const { businessFileFolder, normalizeBusinessFiles, businessFileUrl, sameBusinessFiles } = require('../services/businessMessageFiles');
const { messageScopeClause } = require('../middleware/requireBusinessMessageAccess');
// Business messaging controller
// Handles team and customer messaging conversations per business

const {userContactRead:contactRead}=require('../security/userContactRead');
const pool = require('../db');
const businessBody = require('../security/businessMessageBodyEncryption');
const { isPrimaryMessageSenderContention } = require('../security/primaryMessageContentEncryption');
const { AppError } = require('../utils/apiError');
const logger = require('../utils/logger');
const { canAccessBusinessTeam } = require('../utils/businessOwnership');
const { getClientRequestId } = require('../utils/idempotency');
const { likeContains } = require('../utils/likeEscape');
const { withTransaction } = require('../utils/transaction');
const socketService = require('../services/socketService');
const { messageRecipientsSql } = require('../services/businessMemberScope');
const { prepareConversationSend, insertConversationMessage,isCanonicalPrimaryText,lockCanonicalPrimaryScope,verifyCanonicalLinkedMirror } = require('../services/conversationSendPolicy');
const { enqueueMessageNotifications } = require('../services/messageNotificationService');
const { sendNotification } = require('../services/notificationService');
const { uploadFile, getSignedDownloadUrl, deleteFile } = require('../utils/storage');
const { ensureLegacyConversationLink } = require('../services/businessConversationSync');
const { msgMediaKind } = require('../utils/msgMediaKind');
const { recordScan } = require('../services/msgMediaScanRecord');
const { ACTIVE_ORDER_STATUSES, MAX_RAIL_ITEMS, resolveBusinessOrderRail } = require('../utils/businessOrderRail');

function senderNameSql(alias = 'u') {
  return `NULLIF(TRIM(BOTH FROM CONCAT(COALESCE(${alias}.first_name, ''), ' ', COALESCE(${alias}.last_name, ''))), '')`;
}

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function scheduleBusinessMessageNotifications({ businessId, conversationId, message, senderId, customerId }) {
  setImmediate(async () => {
    try {
      const { rows: recipientRows } = await pool.query(
        messageRecipientsSql(true),
        [businessId, conversationId]
      );
      const recipients = recipientRows
        .map((row) => row.member_id)
        .filter(id => id && String(id) !== String(senderId) && String(id) !== String(customerId));
      await Promise.allSettled(recipients.map((recipientId) => sendNotification({
        userId: recipientId,
        type: 'new_message',
        title: 'New business message',
        body: 'You received a new message.',
        data: {
          businessId: String(businessId),
          conversationId: String(conversationId),
          messageId: String(message.id),
        },
        action_url: `/business/${businessId}/workspace/messages`,
        idempotencyKey: `business-message:${businessId}:${message.id}:${recipientId}`,
      })));
    } catch (notificationError) {
      logger.warn('Business message notification fan-out failed', {
        businessId,
        conversationId,
        messageId: message.id,
        error: notificationError.message,
      });
    }
  });
}

async function assertBusinessAccess(req, businessId) {
  if (req.business && String(req.business.id) === String(businessId)) return true;
  const access = await canAccessBusinessTeam(req.user.id, businessId);
  if (!access) {
    throw new AppError('Unauthorized', 403, 'forbidden');
  }
  return true;
}

async function getConversations(req, res, next) {
  try {
    const { businessId } = req.params;
    const {
      type = 'all',
      search = '',
      limit = 50,
      offset = 0,
      include_archived: includeArchived = 'false',
      archived_only: archivedOnly = 'false',
    } = req.query;
    await assertBusinessAccess(req, businessId);
    // Only full authorized business readers can recover new queued links;
    // assigned-only readers reconcile solely their own linked conversation.
    // No historical unlinked or personal chat is admitted by this queue.
    let syncStatus=null;
    if(req.messageAccess?.all===true){
      try{syncStatus=await require('../services/businessConversationSync').recoverPendingBusinessMessages(pool,{businessId,limit:20});}
      catch{syncStatus={unavailable:true};}
    }

    const requestedLimit = Number.parseInt(limit, 10);
    const requestedOffset = Number.parseInt(offset, 10);
    const safeLimit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 50;
    const safeOffset = Number.isSafeInteger(requestedOffset) ? Math.max(requestedOffset, 0) : 0;
    const statusFilter = archivedOnly === 'true'
      ? "bc.status = 'archived'"
      : includeArchived === 'true'
        ? "bc.status IN ('active', 'resolved', 'archived')"
        : "bc.status IN ('active', 'resolved')";
    const filters = ['bc.business_id = $1', statusFilter];
    const filterParams = [businessId, req.user.id];
    if (type !== 'all') {
      filters.push(`bc.conversation_type = $${filterParams.length + 1}`);
      filterParams.push(type);
    }
    const searchPattern = search ? likeContains(search) : null;
    if (searchPattern) {
      filters.push(`(bc.subject ILIKE $${filterParams.length + 1} ESCAPE '\\' OR bc.customer_name ILIKE $${filterParams.length + 1} ESCAPE '\\')`);
      filterParams.push(searchPattern);
    }

    const scope = messageScopeClause(req, filterParams, 'bc');
    let query = `
      SELECT
        bc.id, bc.business_id, bc.conversation_type, bc.status,
        bc.customer_id, bc.customer_name, bc.customer_email, bc.subject,
        bc.assigned_to_user_id, bc.assigned_at,
        bc.legacy_conversation_id,
        bc.last_message_at, bc.created_at,
        (SELECT COUNT(*) FROM business_messages bm
          WHERE bm.conversation_id = bc.id AND bm.deleted_at IS NULL) AS message_count
        ,(SELECT COUNT(*) FROM business_messages bm_unread
          LEFT JOIN business_conversation_participants bcp
            ON bcp.conversation_id = bc.id AND bcp.user_id = $2
          WHERE bm_unread.conversation_id = bc.id
            AND bm_unread.deleted_at IS NULL
            AND bm_unread.sender_id IS DISTINCT FROM $2
            AND (bcp.last_read_at IS NULL OR bm_unread.created_at > bcp.last_read_at)
        ) AS unread_count
        ,${businessBody.previewProjection()}
      FROM business_conversations bc
      WHERE ${filters.join(' AND ')}${scope}
    `;
    const params = [...filterParams];

    query += ` ORDER BY bc.last_message_at DESC NULLS LAST, bc.created_at DESC, bc.id DESC
               LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(safeLimit, safeOffset);

    const result = await pool.query(query, params);
    const totalFilters = ['business_id = $1', statusFilter.replace('bc.', '')];
    const totalParams = [businessId];
    if (type !== 'all') {
      totalFilters.push(`conversation_type = $${totalParams.length + 1}`);
      totalParams.push(type);
    }
    if (searchPattern) {
      totalFilters.push(`(subject ILIKE $${totalParams.length + 1} ESCAPE '\\' OR customer_name ILIKE $${totalParams.length + 1} ESCAPE '\\')`);
      totalParams.push(searchPattern);
    }
    const totalScope = messageScopeClause(req, totalParams);
    const totalResult = await pool.query(
      `SELECT COUNT(*) FROM business_conversations
       WHERE ${totalFilters.join(' AND ')}${totalScope}`,
      totalParams
    );

    res.json({
      syncStatus, conversations: result.rows.map(row => businessBody.hydratePreview(row, businessId)),
      ...(req.messageAccess ? { permissions: req.messageAccess } : {}),
      total: parseInt(totalResult.rows[0].count, 10),
      limit: safeLimit,
      offset: safeOffset,
    });
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error fetching conversations', { error: error.message, businessId: req.params.businessId });
    next(new AppError('Failed to fetch conversations', 500));
  }
}

async function getConversation(req, res, next) {
  try {
    const { businessId, conversationId } = req.params;
    const { limit = 50, offset = 0 } = req.query;
    await assertBusinessAccess(req, businessId);

    const conversationParams = [conversationId, businessId];
    const conversationScope = messageScopeClause(req, conversationParams);
    let convCheck = await pool.query(
      `SELECT * FROM business_conversations WHERE id = $1 AND business_id = $2${conversationScope}`,
      conversationParams
    );
    if (!convCheck.rows.length) {
      return next(new AppError('Conversation not found', 404, 'not_found'));
    }

    if (!businessBody.READ_BUSINESS_MESSAGE_THREAD && convCheck.rows[0].conversation_type === 'customer' && !convCheck.rows[0].legacy_conversation_id) {
      await ensureLegacyConversationLink({ businessConversationId: conversationId, businessId });
      convCheck = await pool.query(
        `SELECT * FROM business_conversations WHERE id = $1 AND business_id = $2${conversationScope}`,
        conversationParams,
      );
    }

    if (!convCheck.rows.length) return next(new AppError('Conversation not found',404,'not_found'));
    // Repair only uniquely linked explicit business threads, under the
    // same assignment scope and transaction lock as ordinary reads.
    // A missing/unlinked/ambiguous thread never imports personal history.
    let reconciliation=null;
    if(convCheck.rows[0].legacy_conversation_id && convCheck.rows[0].conversation_type==='customer'){
      reconciliation=await withTransaction(pool,async client=>{
        const args=[conversationId,businessId],scope=messageScopeClause(req,args);
        const {rows}=await client.query(`SELECT id FROM business_conversations WHERE id=$1 AND business_id=$2${scope} FOR UPDATE`,args);
        if(!rows.length)throw new AppError('Conversation not found',404,'not_found');
        return require('../services/businessConversationSync').reconcileLinkedBusinessConversation(client,{businessId,businessConversationId:conversationId,limit:50});
      },'reconcile_linked_business_thread');
    }

    const requestedLimit = Number.parseInt(limit,10), requestedOffset = Number.parseInt(offset,10);
    const safeLimit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit,1),100) : 50;
    const safeOffset = Number.isFinite(requestedOffset) ? Math.max(requestedOffset,0) : 0;
    const markRead = !['false', '0'].includes(String(req.query.markRead ?? req.query.mark_read ?? 'true'));
    const messageParams = [conversationId,safeLimit,safeOffset,req.user.id,businessId];
    const messageScope = messageScopeClause(req,messageParams);
    const strictThread = businessBody.READ_BUSINESS_MESSAGE_THREAD
      ? await withTransaction(pool, client => businessBody.readThreadStrict(client, {
        req, businessId, conversationId, userId: req.user.id, limit: safeLimit, offset: safeOffset, markRead,
      }), 'read_business_message_thread') : null;
    if (strictThread) convCheck = { rows: [strictThread.conversation] };
    const messages = strictThread || await pool.query(
      `WITH allowed_conversation AS (
         SELECT id FROM business_conversations WHERE id = $1 AND business_id = $5${messageScope} AND $4::uuid IS NOT NULL
       )${markRead ? `, latest_message AS (
         SELECT m.id, m.created_at
         FROM business_messages m JOIN allowed_conversation c ON c.id = m.conversation_id
         WHERE m.conversation_id = $1 AND m.deleted_at IS NULL
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT 1
       ), mark_read AS (
         INSERT INTO business_conversation_participants
           (conversation_id, user_id, last_read_message_id, last_read_at)
         SELECT $1, $4, id, created_at FROM latest_message
         ON CONFLICT (conversation_id, user_id) DO UPDATE
           SET last_read_message_id = EXCLUDED.last_read_message_id,
               last_read_at = EXCLUDED.last_read_at
           WHERE business_conversation_participants.last_read_at IS NULL
              OR business_conversation_participants.last_read_at <= EXCLUDED.last_read_at
       )` : ''}
       SELECT
         bm.id, bm.sender_id, bm.sender_type, bm.content, bm.message_type, bm.created_at,bm.edited_at,
         COALESCE(NULLIF(bm.sender_name, ''), ${senderNameSql('u')}) AS sender_name,
         COALESCE(attachments.items, '[]'::json) AS attachments
       FROM business_messages bm
       LEFT JOIN users u ON u.id = bm.sender_id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', bma.id,
           'file_name', bma.file_name,
           'file_url', bma.file_url,
           'file_size_bytes', bma.file_size_bytes,
           'file_type', bma.file_type
         ) ORDER BY bma.created_at ASC) AS items
         FROM business_message_attachments bma
         WHERE bma.message_id = bm.id
       ) attachments ON TRUE
       WHERE bm.conversation_id = $1 AND bm.deleted_at IS NULL
         AND bm.conversation_id IN (SELECT id FROM allowed_conversation)
       ORDER BY bm.created_at DESC, bm.id DESC
       LIMIT $2 OFFSET $3`,
      messageParams
    );

    const folder = businessFileFolder(businessId, conversationId, convCheck.rows[0]);
    const hydratedMessages = await Promise.all(messages.rows.map(async (message) => {
      const attachments = await Promise.all((Array.isArray(message.attachments) ? message.attachments : []).map(async (attachment) => {
        return { ...attachment, file_url: await businessFileUrl(attachment.file_url, folder) };
      }));
      return { ...message, attachments };
    }));

    // Messages legs (D-2369..D-2371): order rail + assignee name for the
    // business thread hero. Both read only from the already-authorized
    // conversation row (business + customer), so no cross-business or
    // cross-customer facts can ride this payload. Team conversations
    // and customer threads without a customer account get no rail.
    const conversation = convCheck.rows[0];
    let assignedName = null;
    if (conversation.assigned_to_user_id) {
      const assigned = await pool.query(
        `SELECT ${senderNameSql('u')} AS assigned_name FROM users u WHERE u.id = $1`,
        [conversation.assigned_to_user_id]
      );
      assignedName = assigned.rows[0]?.assigned_name || null;
    }
    let orderRail = null;
    const canViewOrders = req.businessRole === 'owner'
      || ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update'].some(code => req.permissions?.has(code));
    if (canViewOrders && conversation.conversation_type === 'customer' && conversation.customer_id) {
      // Store boundary: a location-assigned member only sees rail orders
      // at their assigned locations (mirrors needsAttention countFoodOrders);
      // the owner and members with no location assignment keep all stores.
      const orderParams = [businessId, conversation.customer_id, ACTIVE_ORDER_STATUSES, req.user.id, conversationId];
      const orderScope = messageScopeClause(req, orderParams, 'bc');
      const activeOrders = await pool.query(
        `SELECT fo.id, fo.status, fo.fulfillment_type, fo.payment_status,
                fo.total_cents, fo.currency_code, fo.queue_number,
                fo.promised_at, NULLIF(fo.pickup_code::text, '') IS NOT NULL AS has_pickup_code,
                fo.pickup_code_verified_at
           FROM food_orders fo
          WHERE fo.business_id = $1 AND fo.customer_id = $2
            AND fo.status = ANY($3::text[])
            AND EXISTS (SELECT 1 FROM business_conversations bc
                         WHERE bc.id = $5 AND bc.business_id = fo.business_id
                           AND bc.customer_id = fo.customer_id${orderScope})
            AND (
              EXISTS (SELECT 1 FROM businesses b
                       WHERE b.id = fo.business_id AND b.user_id = $4)
              OR NOT EXISTS (
                SELECT 1 FROM business_members bm
                  JOIN restaurant_location_memberships lm
                    ON lm.membership_id = bm.id
                   AND lm.restaurant_id = fo.restaurant_id
                   AND lm.status = 'active'
                 WHERE bm.business_id = fo.business_id
                   AND bm.member_id = $4 AND bm.status = 'active')
              OR fo.location_id IN (
                SELECT lm.location_id FROM business_members bm
                  JOIN restaurant_location_memberships lm
                    ON lm.membership_id = bm.id
                   AND lm.restaurant_id = fo.restaurant_id
                   AND lm.status = 'active'
                 WHERE bm.business_id = fo.business_id
                   AND bm.member_id = $4 AND bm.status = 'active')
            )
          ORDER BY fo.created_at DESC, fo.id DESC
          LIMIT 2`,
        orderParams
      );
      let itemRows = [];
      if (activeOrders.rows.length === 1) {
        const items = await pool.query(
          `SELECT item_name, quantity, line_total_cents
             FROM food_order_items
            WHERE order_id = $1
            ORDER BY id ASC
            LIMIT $2`,
          [activeOrders.rows[0].id, MAX_RAIL_ITEMS + 1]
        );
        itemRows = items.rows;
      }
      orderRail = resolveBusinessOrderRail(activeOrders.rows, itemRows);
    }

    let teamMessageActions=false;
    if(conversation.conversation_type==='team'&&!conversation.legacy_conversation_id){
      const result=await withTransaction(pool,client=>require('../services/businessTeamMessageActions').readActions(client,
        {businessId,conversationId,actorId:req.user.id},hydratedMessages.map(m=>m.id)),'business_team_actions_read');
      teamMessageActions=result.canWrite&&!require('../middleware/rejectImpersonated').isImpersonatedRequest(req);
      for(const m of hydratedMessages){m.teamActionAllowed=result.allowed.some(id=>String(id)===String(m.id));m.teamReportAllowed=(result.reportable||[]).some(id=>String(id)===String(m.id));m.reactions=result.rows.filter(r=>String(r.message_id)===String(m.id)).map(({message_id,...r})=>r);}
    }
    const canDeliver = conversation.conversation_type !== 'customer'
      || Boolean(conversation.customer_id && conversation.legacy_conversation_id);
    res.json({
      ...conversation,
      reconciliation,
      assigned_name: assignedName,
      order_rail: orderRail,
      messages: hydratedMessages.reverse(),
      teamMessageActions,
      ...(req.messageAccess ? { permissions: { ...req.messageAccess, canReply: req.messageAccess.canReply && canDeliver } } : {}),
    });
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error fetching conversation', { error: error.message, conversationId: req.params.conversationId });
    next(new AppError('Failed to fetch conversation', 500));
  }
}

async function sendMessage(req, res, next) {
  try {
    // Cookie auth can change in another tab before an offline replay is
    // transmitted. The client-provided sender is an assertion only; the
    // authenticated session and existing access checks remain authoritative.
    if (req.body?.expectedSenderId != null && String(req.body.expectedSenderId) !== String(req.user.id)) {
      throw new AppError('The sending account changed', 409, 'outbox_sender_changed');
    }
    const { businessId, conversationId } = req.params;
    const { content, message_type = 'text', attachments = [] } = req.body;
    let normalizedContent = typeof content === 'string' ? content.trim() : '';
    if (!Array.isArray(attachments) || attachments.length > 10) {
      throw new AppError('Invalid attachments', 400, 'validation_failed');
    }
    const clientMessageId = req.get('Idempotency-Key')
      || req.body.clientMessageId
      || req.body.client_message_id
      || null;
    await assertBusinessAccess(req, businessId);

    if (!normalizedContent && attachments.length === 0) {
      return next(new AppError('Message content or attachment is required', 400, 'validation_failed'));
    }
    if (normalizedContent.length > 4000) {
      return next(new AppError('Message too long (max 4000 characters)', 400, 'validation_failed'));
    }
    if (clientMessageId && !isUuid(clientMessageId)) {
      return next(new AppError('Invalid client message id', 400, 'validation_failed'));
    }

    const { message, replayed, delivery } = await withTransaction(pool, async (client) => {
      const conversationParams = [conversationId, businessId];
      const conversationScope = messageScopeClause(req, conversationParams);
      const convCheck = await client.query(
        `SELECT * FROM business_conversations WHERE id = $1 AND business_id = $2${conversationScope} FOR UPDATE`,
        conversationParams
      );
      if (!convCheck.rows.length) throw new AppError('Conversation not found',404,'not_found');
      if (convCheck.rows[0].status === 'archived') throw new AppError('Conversation is archived',409,'conversation_archived');

      const thread = convCheck.rows[0];
      if (thread.status === 'spam' || message_type !== 'text') {
        throw new AppError('Message cannot be sent', 409, 'message_not_allowed');
      }
      const linkedId = thread.legacy_conversation_id;
      let linked = null;
      if (thread.conversation_type === 'customer') {
        // The workspace grant covers the locked assignment. Never accept a
        // client-provided destination or guess a thread by customer alone.
        if (!linkedId || !thread.customer_id || String(thread.customer_id) === String(req.user.id)) {
          throw new AppError('Customer conversation unavailable', 409, 'customer_thread_unavailable');
        }
        const result = await client.query(
          `SELECT c.*, b.business_name FROM conversations c
           JOIN businesses b ON b.id = c.business_id AND b.is_active = TRUE
           WHERE c.id = $1 AND c.business_id = $2 AND c.customer_id = $3
           FOR UPDATE OF c`,
          [linkedId, businessId, thread.customer_id]
        );
        linked = result.rows[0];
        if (!linked) throw new AppError('Customer conversation unavailable', 409, 'customer_thread_unavailable');
        ({ content: normalizedContent } = await prepareConversationSend(client, {
          conv: linked, conversationId: linkedId, userId: req.user.id, rawContent: normalizedContent,
        }));
      }

      const folder = businessFileFolder(businessId, conversationId, thread);
      const normalizedAttachments = normalizeBusinessFiles(attachments, folder);
      const canonicalStage=Boolean(linked)&&isCanonicalPrimaryText({route:'hub',conv:linked,thread,userId:req.user.id,req,
        content:normalizedContent,attachments:normalizedAttachments,clientMessageId});
      if(canonicalStage)await lockCanonicalPrimaryScope(client,{route:'hub',conversationId:linkedId,userId:req.user.id,conv:linked,thread,req});
      const msgResult = await client.query(
        `INSERT INTO business_messages
           (conversation_id, sender_id, sender_name, sender_type, content, message_type, client_message_id)
         VALUES (
           $1, $2,
           (SELECT ${senderNameSql('u')} FROM users u WHERE u.id = $2),
           'team_member', $3, $4, $5
         )
         ON CONFLICT (conversation_id, client_message_id)
         WHERE client_message_id IS NOT NULL DO NOTHING
         RETURNING *`,
        [conversationId, req.user.id, normalizedContent, message_type, clientMessageId]
      );

      if (!msgResult.rows.length) {
        if (businessBody.READ_BUSINESS_MESSAGE_REPLAY) {
          const args = { req, idempotencyId: clientMessageId, businessId, conversationId,
            userId: req.user.id, linkedId: linked ? linkedId : null };
          const previous = await businessBody.readReplayStrict(client, args);
          const message = businessBody.authenticateReplay(previous, {
            ...args, content: normalizedContent, messageType: message_type,
            filesMatch: files => sameBusinessFiles(files, normalizedAttachments),
          });
          if(canonicalStage)await verifyCanonicalLinkedMirror(client,{id:message.id,conversationId,businessId,linkedId,
            primaryId:message.legacy_message_id,userId:req.user.id,clientMessageId,content:normalizedContent});
          return { message, replayed: true };
        }
        const replay = await client.query(
          `SELECT bm.*, ARRAY(SELECT json_build_array(a.file_url, a.file_name, a.file_size_bytes, a.file_type)
                              FROM business_message_attachments a WHERE a.message_id = bm.id) AS saved_files
           FROM business_messages bm
           WHERE bm.conversation_id = $1 AND bm.client_message_id = $2`,
          [conversationId, clientMessageId]
        );
        const previous = replay.rows[0];
        if (!previous || (linked && !previous.legacy_message_id) || previous.deleted_at || String(previous.sender_id) !== String(req.user.id)
            || !sameBusinessFiles(previous.saved_files || [], normalizedAttachments)
            || previous.content !== normalizedContent || previous.message_type !== message_type) {
          throw new AppError('Message retry does not match', 409, 'message_retry_mismatch');
        }
        if(canonicalStage)await verifyCanonicalLinkedMirror(client,{id:previous.id,conversationId,businessId,linkedId,
          primaryId:previous.legacy_message_id,userId:req.user.id,clientMessageId,content:normalizedContent});
        const { saved_files, ...message } = previous;
        return { message, replayed: true };
      }

      await client.query(
        'UPDATE business_conversations SET last_message_at = NOW() WHERE id = $1',
        [conversationId]
      );

      if (normalizedAttachments.length > 0) {
        // One multi-row insert: the old per-attachment loop held the
        // conversation lock and pooled client for up to 10 round trips.
        const values = [];
        const params = [];
        normalizedAttachments.forEach((att) => {
          const base = params.length;
          values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`);
          params.push(msgResult.rows[0].id, att.file_name, att.file_url, att.file_size_bytes, att.file_type);
        });
        await client.query(
          `INSERT INTO business_message_attachments (message_id, file_name, file_url, file_size_bytes, file_type) VALUES ${values.join(', ')}`,
          params
        );
      }

      const saved = msgResult.rows[0];
      if (!linked) {
        if (businessBody.STAGE_BUSINESS_MESSAGE_BODY) await businessBody.captureIfStaged(client, { id: saved.id, conversationId, businessId });
        return { message: saved, replayed: false };
      }
      const customerAttachments = normalizedAttachments.map(file => ({
        key: file.file_url.slice('private://'.length), filename: file.file_name,
        type: file.file_type, size: file.file_size_bytes, url: null,
      }));
      const inserted = await insertConversationMessage(client, {
        conversationId: linkedId, userId: req.user.id, content: normalizedContent,
        attachments: customerAttachments, clientMessageId,...(canonicalStage?{canonicalStage:true}:{}),
      });
      const primary = inserted.rows[0];
      // A conflict here did not match the locked workspace row. Do not
      // adopt an existing primary message, even for the same sender.
      if (!primary) throw new AppError('Message retry does not match', 409, 'message_retry_mismatch');
      await client.query('UPDATE business_messages SET legacy_message_id = $1 WHERE id = $2', [primary.id, saved.id]);
      if(canonicalStage)await verifyCanonicalLinkedMirror(client,{id:saved.id,conversationId,businessId,linkedId,
        primaryId:primary.id,userId:req.user.id,clientMessageId,content:normalizedContent});
      if (businessBody.STAGE_BUSINESS_MESSAGE_BODY) await businessBody.captureIfStaged(client, { id: saved.id, conversationId, businessId });
      await client.query('UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1', [linkedId]);
      const senderName = linked.business_name || 'OxSteed';
      await enqueueMessageNotifications({
        dbClient: client, messageId: primary.id, conversationId: linkedId, recipientIds: [linked.customer_id],
        senderId: req.user.id, senderName, body: normalizedContent, actionUrl: `/messages/${linkedId}`,
      });
      return {
        message: { ...saved, legacy_message_id: primary.id }, replayed: false,
        delivery: { customerId: linked.customer_id, conversationId: linkedId, message: { ...primary, sender_name: senderName } },
      };
    }, 'send_business_message');

    if (!replayed) {
      if (delivery) {
        // Re-sign only after commit. A temporary storage failure must
        // not turn a committed send into an apparent failed delivery.
        const files = await Promise.all((delivery.message.attachments || []).map(async file => ({
          ...file, url: await getSignedDownloadUrl(file.key, 3600).catch(() => null),
        })));
        const payload = { conversationId: delivery.conversationId, message: { ...delivery.message, attachments: files } };
        socketService.broadcastToConversation(delivery.conversationId, 'message:new', payload);
        socketService.broadcastToUser(delivery.customerId, 'message:new', payload);
      }
      socketService.broadcastToBusinessInbox(businessId, 'business_inbox:message', {
        business_id: businessId,
        conversation_id: conversationId,
        message_id: message.id,
        sender_id: req.user.id,
        created_at: message.created_at || new Date().toISOString(),
      });

      scheduleBusinessMessageNotifications({
        businessId,
        conversationId,
        message,
        senderId: req.user.id,
        customerId: delivery?.customerId,
      });
    }

    res.status(replayed ? 200 : 201).json(message);
  } catch (error) {
    if (error instanceof AppError) return next(error);
    // This exact error can only be branded by the stage-on primary
    // sender lifecycle lock. withTransaction has already rolled back;
    // do not retry/fan out or leak internal SQL/row-lock details.
    if (isPrimaryMessageSenderContention(error))
      return next(new AppError('Message temporarily unavailable. Please try again.', 503, 'primary_message_sender_busy'));
    logger.error('Error sending message', { error: error.message, conversationId: req.params.conversationId });
    next(new AppError('Failed to send message', 500));
  }
}

async function uploadAttachment(req, res, next) {
  let uploadedKey = null;
  try {
    const { businessId, conversationId } = req.params;
    await assertBusinessAccess(req, businessId);

    if (!req.file) {
      return next(new AppError('No file provided', 400, 'validation_failed'));
    }

    const params = [conversationId, businessId];
    const scope = messageScopeClause(req, params);
    const conversation = await pool.query(
      `SELECT id, conversation_type, legacy_conversation_id FROM business_conversations
       WHERE id = $1 AND business_id = $2${scope}`,
      params,
    );
    if (!conversation.rows.length) {
      return next(new AppError('Conversation not found', 404, 'not_found'));
    }

    const { buffer, originalname, mimetype, size } = req.file;
    const folder = businessFileFolder(businessId, conversationId, conversation.rows[0]);
    uploadedKey = await uploadFile(buffer, folder, originalname, mimetype);
    if (!uploadedKey) return next(new AppError('File storage unavailable', 503, 'storage_unavailable'));
    const url = await getSignedDownloadUrl(uploadedKey, 900);
    if (!url) throw new AppError('File storage unavailable', 503, 'storage_unavailable');
    // Slice D (item 40): audit-record the scan verdict set by
    // validateFileUpload. Best-effort; never fails the upload.
    const scan = req.file.scan && typeof req.file.scan === 'object' ? req.file.scan : null;
    if (scan && scan.clean === true) {
      await recordScan(pool, {
        conversationId,
        filename: originalname,
        mimeType: mimetype,
        sizeBytes: size,
        provider: scan.provider,
        clean: true,
        signature: scan.signature || null,
      });
    }
    const key = uploadedKey;
    uploadedKey = null;
    return res.json({ url, key, name: originalname, size, mimeType: mimetype });
  } catch (error) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    if (error instanceof AppError) return next(error);
    logger.error('Error uploading business message attachment', {
      error: error.message,
      businessId: req.params.businessId,
      conversationId: req.params.conversationId,
    });
    return next(new AppError('Upload failed', 500));
  }
}

/**
 * GET /businesses/:businessId/messages/:conversationId/attachments
 * Slice D (item 36): shared-files list for a business conversation, newest
 * first, with the same ?type= and ?q= filters as the main thread endpoint.
 * private:// URLs are re-signed on read. No zip here: business attachments
 * store private:// URLs rather than storage keys, so download-all on the
 * client downloads the signed URLs one by one (D-1491).
 */
async function listConversationAttachments(req, res, next) {
  try {
    const { businessId, conversationId } = req.params;
    await assertBusinessAccess(req, businessId);

    const params = [conversationId, businessId];
    const scope = messageScopeClause(req, params);
    const conversation = await pool.query(
      `SELECT id, conversation_type, legacy_conversation_id FROM business_conversations
       WHERE id = $1 AND business_id = $2${scope}`,
      params,
    );
    if (!conversation.rows.length) {
      return next(new AppError('Conversation not found', 404, 'not_found'));
    }

    // Bounded scan (pool saturation lane): newest 500 attachments with
    // a +1 sentinel for an honest `truncated` flag. This used to load
    // and re-sign every attachment in the conversation's history.
    const ATTACHMENT_LIST_LIMIT = 500;
    const { rows: scannedRows } = await pool.query(
      `SELECT bma.id, bma.message_id, bma.file_name, bma.file_url,
              bma.file_size_bytes, bma.file_type, bma.created_at,
              bm.sender_id, bm.created_at AS message_created_at
       FROM business_message_attachments bma
       JOIN business_messages bm ON bm.id = bma.message_id
       WHERE bm.conversation_id = $1 AND bm.deleted_at IS NULL
       ORDER BY bm.created_at DESC, bm.id DESC, bma.created_at ASC, bma.id ASC
       LIMIT $2`,
      [conversationId, ATTACHMENT_LIST_LIMIT + 1]
    );
    const attachmentsTruncated = scannedRows.length > ATTACHMENT_LIST_LIMIT;
    const rows = attachmentsTruncated ? scannedRows.slice(0, ATTACHMENT_LIST_LIMIT) : scannedRows;

    const folder = businessFileFolder(businessId, conversationId, conversation.rows[0]);
    let attachments = await Promise.all(rows.map(async (row) => {
      const url = await businessFileUrl(row.file_url, folder);
      return {
        messageId: row.message_id,
        senderId: row.sender_id,
        createdAt: row.message_created_at,
        url: url || null,
        key: null,
        type: row.file_type || null,
        filename: row.file_name || null,
        size: Number.isFinite(Number(row.file_size_bytes)) ? Number(row.file_size_bytes) : null,
        caption: null,
        kind: msgMediaKind(row.file_type, row.file_name),
      };
    }));
    attachments = attachments.filter((item) => item.url);

    const kind = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    if (['image', 'video', 'pdf', 'document', 'other'].includes(kind)) {
      attachments = attachments.filter((item) => item.kind === kind);
    }
    if (q) {
      attachments = attachments.filter((item) =>
        String(item.filename || '').toLowerCase().includes(q));
    }
    res.json({ attachments, total: attachments.length, ...(attachmentsTruncated ? { truncated: true } : {}) });
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error listing business conversation attachments', {
      error: error.message,
      businessId: req.params.businessId,
      conversationId: req.params.conversationId,
    });
    return next(new AppError('Failed to list attachments', 500));
  }
}

async function createConversation(req, res, next) {
  try {
    const { businessId } = req.params;
    const { conversation_type, customer_email, subject, customer_name, customer_phone } = req.body;
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return next(new AppError('Invalid client request id', 400, 'validation_failed'));
    }
    await assertBusinessAccess(req, businessId);

    if (!['team', 'customer'].includes(conversation_type)) {
      return next(new AppError('Invalid conversation type', 400, 'validation_failed'));
    }

    if (conversation_type === 'customer' && !customer_email) {
      return next(new AppError('Customer email is required for customer conversations', 400, 'validation_failed'));
    }

    const insert=async client=>{
      let customerId=null;
      if(contactRead.encrypted){
        // A replay is returned from the current actor/business/scope before
        // a fresh contact lookup (which may since have changed).
        if(clientRequestId){
          const replayParams=[businessId,req.user.id,clientRequestId];
          const scope=messageScopeClause(req,replayParams);
          const prior=await client.query(`SELECT * FROM business_conversations WHERE business_id=$1 AND created_by_id=$2 AND client_request_id=$3${scope} LIMIT 1`,replayParams);
          if(prior.rows[0])return {rows:[],replayRow:prior.rows[0]};
        }
        if(customer_email){
          const lookup=contactRead.emailLookup(customer_email);
          const {rows}=await client.query(`SELECT id, ${contactRead.project(['email'])} FROM users WHERE ${lookup.where} LIMIT 2 FOR SHARE`,lookup.params);
          if(rows.length>1)throw new AppError('Customer contact unavailable',503,'user_contact_unavailable');
          if(rows[0])customerId=contactRead.hydrate(rows[0],['email'],{matchedEmail:customer_email}).id;
        }
      }
      return client.query(
      `INSERT INTO business_conversations
       (business_id, conversation_type, customer_id, customer_email, customer_name, customer_phone, subject, created_by_id, client_request_id, assigned_to_user_id, assigned_at)
       VALUES (
         $1, $2,
         ${contactRead.encrypted?'$10::uuid':'(SELECT id FROM users WHERE LOWER(email) = LOWER($3) AND deleted_at IS NULL LIMIT 1)'},
         $3, $4, $5, $6, $7, $8, $9, CASE WHEN $9::uuid IS NULL THEN NULL ELSE NOW() END
       )
       ON CONFLICT (business_id, created_by_id, client_request_id)
       WHERE client_request_id IS NOT NULL DO NOTHING
       RETURNING *`,
      [businessId, conversation_type, customer_email || null, customer_name || null, customer_phone || null, subject || null, req.user.id, clientRequestId, req.messageAccess?.all === false ? req.user.id : null,...(contactRead.encrypted?[customerId]:[])]
    );
    };
    const result=contactRead.encrypted?await withTransaction(pool,insert,'business_conversation_contact_create'):await insert(pool);

    let conversation = result.rows[0]||result.replayRow;
    let replayed = Boolean(result.replayRow);
    if (!conversation && clientRequestId) {
      const params = [businessId, req.user.id, clientRequestId];
      const scope = messageScopeClause(req, params);
      const existing = await pool.query(
        `SELECT * FROM business_conversations
          WHERE business_id = $1 AND created_by_id = $2 AND client_request_id = $3${scope}
          LIMIT 1`,
        params,
      );
      conversation = existing.rows[0];
      replayed = Boolean(conversation);
    }
    if (!conversation) return next(new AppError('Conversation retry could not be recovered', 409, 'conversation_retry_failed'));

    res.status(replayed ? 200 : 201).json({ ...conversation, idempotent: replayed });
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error creating conversation', { error: error.message, businessId: req.params.businessId });
    next(new AppError('Failed to create conversation', 500));
  }
}

async function archiveConversation(req, res, next) {
  try {
    const { businessId, conversationId } = req.params;
    await assertBusinessAccess(req, businessId);

    const params = [conversationId, businessId];
    const scope = messageScopeClause(req, params);
    const result = await withTransaction(pool, async (client) => {
      const archived = await client.query(
        `UPDATE business_conversations
            SET status = 'archived', updated_at = NOW()
          WHERE id = $1 AND business_id = $2${scope}
          RETURNING *`,
        params,
      );
      if (!archived.rows.length) return null;
      const legacyConversationId = archived.rows[0].legacy_conversation_id;
      if (legacyConversationId) {
        await client.query(
          `UPDATE conversations
              SET status = 'archived', archived_at = NOW(), archived_by = $2, updated_at = NOW()
            WHERE id = $1 AND status <> 'blocked' AND business_id = $3 AND customer_id = $4`,
          [legacyConversationId, req.user.id, businessId, archived.rows[0].customer_id],
        );
      }
      return archived.rows[0];
    }, 'archive_business_conversation');

    if (!result) {
      return next(new AppError('Conversation not found', 404, 'not_found'));
    }

    socketService.broadcastToBusinessInbox(businessId, 'business_inbox:conversation', {
      business_id: businessId,
      conversation_id: conversationId,
      status: 'archived',
    });

    res.json(result);
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error archiving conversation', { error: error.message });
    next(new AppError('Failed to archive conversation', 500));
  }
}

async function restoreConversation(req, res, next) {
  try {
    const { businessId, conversationId } = req.params;
    await assertBusinessAccess(req, businessId);

    const params = [conversationId, businessId];
    const scope = messageScopeClause(req, params);
    const result = await withTransaction(pool, async (client) => {
      const restored = await client.query(
        `UPDATE business_conversations
            SET status = 'active', updated_at = NOW()
          WHERE id = $1 AND business_id = $2 AND status = 'archived'${scope}
          RETURNING *`,
        params,
      );
      if (!restored.rows.length) return null;
      const legacyConversationId = restored.rows[0].legacy_conversation_id;
      if (legacyConversationId) {
        await client.query(
          `UPDATE conversations
              SET status = 'active', archived_at = NULL, archived_by = NULL, updated_at = NOW()
            WHERE id = $1 AND status <> 'blocked' AND (archived_at IS NOT NULL OR status = 'archived')
              AND business_id = $2 AND customer_id = $3`,
          [legacyConversationId, businessId, restored.rows[0].customer_id],
        );
      }
      return restored.rows[0];
    }, 'restore_business_conversation');
    if (!result) {
      return next(new AppError('Archived conversation not found', 404, 'not_found'));
    }
    socketService.broadcastToBusinessInbox(businessId, 'business_inbox:conversation', {
      business_id: businessId,
      conversation_id: conversationId,
      status: 'active',
    });
    return res.json(result);
  } catch (error) {
    if (error instanceof AppError) return next(error);
    logger.error('Error restoring conversation', { error: error.message, conversationId: req.params.conversationId });
    return next(new AppError('Failed to restore conversation', 500));
  }
}

module.exports = {
  getConversations,
  getConversation,
  sendMessage,
  uploadAttachment,
  listConversationAttachments,
  createConversation,
  archiveConversation,
  restoreConversation,
};
