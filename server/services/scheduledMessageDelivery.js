'use strict';
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const scheduledMessageEncryption = require('../security/scheduledMessageContentEncryption');

// Slice C (msg 26): delivery of scheduled messages. Claimed with
// FOR UPDATE SKIP LOCKED inside one transaction per sweep, so several
// replicas (or the worker and a thread-load due-check) can never deliver
// the same row twice. The message insert is keyed by the row's
// client_message_id with ON CONFLICT DO NOTHING, so even a crash between
// claim and insert cannot double-send on the next pass.
//
// Validation mirrors sendMessage (participant, archived/blocked, deleted
// recipient) and the off-platform contact masking runs at delivery time,
// so a scheduled message cannot bypass the checks a live send would hit.
// A row that fails validation is marked failed with a reason instead of
// retrying forever.

const logger = require('../utils/logger');
const { isDeepStrictEqual } = require('node:util');
const { conversationParticipantSql } = require('./chatThreadAccess');
const { withTransaction } = require('../utils/transaction');
const { sanitizeMessageMetadata } = require('../utils/messageMetadata');
const contactMasking = require('../services/contactMaskingService');
const { ensureBusinessConversation,mirrorMessage }=require('./businessConversationSync');
const { userContactRead:contactRead }=require('../security/userContactRead');
const { hasConversationBlock } = require('./conversationSendPolicy');
const socketService = require('../services/socketService');
const { enqueueMessageNotifications } = require('../services/messageNotificationService');

const MAX_DELIVER_PER_RUN = 50;

async function markFailed(client, id, reason) {
  await client.query(
    `UPDATE scheduled_messages
        SET status = 'failed', failure_reason = $2, updated_at = NOW()
      WHERE id = $1`,
    [id, String(reason).slice(0, 500)],
  );
}

async function scheduledRecipients(dbClient,conv,senderId,conversationId) {
  const recipients = new Set([conv.customer_id,conv.helper_id]
    .filter(recipient=>recipient&&String(recipient)!==String(senderId)).map(String));
  const {rows:leavers}=await dbClient.query('SELECT user_id FROM msg_conversation_leaves WHERE conversation_id=$1',[conversationId]);
  for(const row of leavers)recipients.delete(String(row.user_id));
  return recipients;
}

async function deliverOne(client, row) {
  const stagePrimary=primaryMessageEncryption.STAGE_PRIMARY_MESSAGES;
  const convResult = await client.query(
    `SELECT c.customer_id, c.helper_id, c.business_id, c.job_id, c.status, c.archived_at,
            b.business_name
       FROM conversations c
       LEFT JOIN businesses b ON b.id = c.business_id AND b.is_active = TRUE
       JOIN users sender ON sender.id = $2 AND sender.is_active = TRUE AND sender.deleted_at IS NULL
      WHERE c.id = $1 AND ${conversationParticipantSql('$2', { action: 'reply' })}
        AND NOT EXISTS(SELECT 1 FROM msg_conversation_leaves l WHERE l.conversation_id=c.id AND l.user_id=$2) FOR UPDATE OF c`,
    [row.conversation_id, row.sender_id],
  );
  if (convResult.rows.length === 0) {
    await markFailed(client, row.id, 'sender_no_longer_participant');
    return { failed: true, reason: 'sender_no_longer_participant' };
  }
  const conv = convResult.rows[0];
  if (conv.status === 'archived' || conv.archived_at) {
    await markFailed(client, row.id, 'conversation_archived');
    return { failed: true, reason: 'conversation_archived' };
  }
  if (conv.status === 'blocked') {
    await markFailed(client, row.id, 'conversation_blocked');
    return { failed: true, reason: 'conversation_blocked' };
  }

  if (await hasConversationBlock(client, row.conversation_id, row.sender_id)) {
    await markFailed(client,row.id,'blocked_by_user');
    return {failed:true,reason:'blocked_by_user'};
  }
  const pause = await client.query("SELECT 1 FROM msg_conversation_pauses WHERE conversation_id=$1 AND resumed_at IS NULL AND expires_at>NOW()",[row.conversation_id]);
  if (pause.rows.length) {
    await markFailed(client,row.id,'conversation_paused');
    return {failed:true,reason:'conversation_paused'};
  }
  const counterpartId = String(row.sender_id) === String(conv.customer_id)
    ? conv.helper_id
    : conv.customer_id;
  if (counterpartId) {
    const recipientResult = await client.query(
      'SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NOT NULL',
      [counterpartId],
    );
    if (recipientResult.rows.length > 0) {
      await markFailed(client, row.id, 'recipient_inactive');
      return { failed: true, reason: 'recipient_inactive' };
    }
  }

  // Contact details are hidden until a hire, exactly as on a live send.
  // A strict schedule may not copy a verified body into an unready
  // primary storage/read path. Existing notification mirrors remain a
  // separate cutover blocker; no source switch is enabled here.
  if (scheduledMessageEncryption.READ_SCHEDULED_MESSAGES
    && (!primaryMessageEncryption.STAGE_PRIMARY_MESSAGES || !primaryMessageEncryption.READ_PRIMARY_MESSAGES)) {
    throw scheduledMessageEncryption.failure('scheduled_message_primary_cutover_unavailable');
  }
  let content = scheduledMessageEncryption.present(row,row.conversation_id,row.sender_id).content;
  const masking = await contactMasking.evaluate(client, conv);
  if (masking.mask && contactMasking.hasContactDetails(content)) {
    content = contactMasking.maskContactDetails(content);
  }

  const metadata = sanitizeMessageMetadata(row.metadata);
  const attachments = Array.isArray(row.attachments) ? row.attachments : [];
  const messageType = attachments.length > 0 && !content ? 'attachment' : 'text';

  const inserted = await primaryMessageEncryption.insertMessage(client, 'scheduledFull', true,
    [row.conversation_id, row.sender_id, content, messageType,
      JSON.stringify(attachments), JSON.stringify(metadata), row.client_message_id],
  );

  let message = inserted.rows[0] || null;
  const replayed=!message;
  if (!message) {
    // A previous pass inserted the message but crashed before marking the
    // row sent: adopt the existing row instead of sending a duplicate.
    const replay = await client.query(
      `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages WHERE conversation_id = $1 AND client_message_id = $2${stagePrimary?' FOR UPDATE':''}`,
      [row.conversation_id, row.client_message_id],
    );
    message = replay.rows[0] ? primaryMessageEncryption.present(replay.rows[0], row.conversation_id) : null;
    if (!message) throw new Error('Failed to create scheduled message');
    // A caller knowing this key cannot make a different actor/body or
    // deleted message appear to be the successful scheduled delivery.
    if (String(message.conversation_id) !== String(row.conversation_id)
      || String(message.sender_id) !== String(row.sender_id)
      || String(message.client_message_id) !== String(row.client_message_id)
      || message.deleted_at != null || message.content !== content || message.message_type !== messageType
      || !isDeepStrictEqual(message.attachments || [], attachments)
      || !isDeepStrictEqual(message.metadata || {}, metadata)) {
      throw Object.assign(new Error('Scheduled message replay conflict'), { code: 'scheduled_message_replay_conflict' });
    }
    if(stagePrimary) await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,message);
  }

  let businessConversationId=null;
  if(conv.business_id&&!(stagePrimary&&replayed)){
    const {rows:[raw]}=await client.query(`SELECT id,first_name,last_name,${contactRead.project(['email'])} FROM users WHERE id=$1`,[conv.customer_id]);
    const customer=contactRead.hydrate(raw,['email']);
    businessConversationId=await ensureBusinessConversation({businessId:conv.business_id,legacyConversationId:row.conversation_id,
      customerId:conv.customer_id,customerName:[customer?.first_name,customer?.last_name].filter(Boolean).join(' '),customerEmail:customer?.email||`${conv.customer_id}@user.local`},client);
    if(!businessConversationId)throw Error('Business thread unavailable');
    const customerSender=String(row.sender_id)===String(conv.customer_id);
    const mirror=await mirrorMessage({businessConversationId,legacyConversationId:row.conversation_id,legacyMessageId:message.id,clientMessageId:row.client_message_id,
      senderId:row.sender_id,senderType:customerSender?'customer':'team_member',senderName:[row.sender_first_name,row.sender_last_name].filter(Boolean).join(' '),
      senderEmail:customerSender?customer?.email:null,content,messageType:'text',attachments},client);
    if(!mirror)throw Error('Business message mirror unavailable');
  }

  await client.query(
    'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
    [row.conversation_id],
  );
  await client.query(
    `UPDATE scheduled_messages
        SET status = 'sent', sent_message_id = $2, updated_at = NOW()
      WHERE id = $1`,
    [row.id, message.id],
  );

  const senderName = (conv.business_id && conv.business_name)
    ? conv.business_name
    : `${row.sender_first_name || ''} ${row.sender_last_name || ''}`.trim();
  if(stagePrimary&&!replayed){
    // Existing intent API is database-only. Persist exact selected and
    // authorized recipient intent inside the same claimed-row savepoint.
    // Any SQL/crypto failure rolls the body, envelope and sent status back.
    await enqueueMessageNotifications({dbClient:client,messageId:message.id,
      conversationId:row.conversation_id,recipientIds:await scheduledRecipients(client,conv,row.sender_id,row.conversation_id),
      senderId:row.sender_id,senderName,body:message.content,actionUrl:'/messages/'+row.conversation_id});
  }
  return {
    failed: false,
    stagePrimary,replayed,
    message: { ...message, sender_name: senderName },
    conv,
    businessConversationId,
    senderName,
  };
}

async function deliverDueScheduledMessages(db, { conversationId = null, limit = MAX_DELIVER_PER_RUN, resolveConversationId = null } = {}) {
  if(resolveConversationId!==null&&(typeof resolveConversationId!=='function'||conversationId!==null)) throw new TypeError('Invalid due-message scope resolver');
  const boundedLimit = Math.min(Math.max(parseInt(limit, 10) || MAX_DELIVER_PER_RUN, 1), 200);
  const delivered = await withTransaction(db, async (client) => {
    const targetConversationId=resolveConversationId?await resolveConversationId(client):conversationId;
    if(resolveConversationId&&!targetConversationId)throw new Error('Scheduled conversation scope unavailable');
    const params = [boundedLimit];
    let where = `status = 'pending' AND scheduled_for <= NOW() AND (next_attempt_at IS NULL OR next_attempt_at<=NOW())`;
    if (targetConversationId) {
      params.push(targetConversationId);
      where += ` AND conversation_id = $${params.length}`;
    }
    const claimed = await client.query(
      `SELECT ${scheduledMessageEncryption.fullProjection('sm')}, u.first_name AS sender_first_name, u.last_name AS sender_last_name
         FROM scheduled_messages sm
         LEFT JOIN users u ON u.id = sm.sender_id
        WHERE ${where}
        ORDER BY sm.scheduled_for ASC
        LIMIT $1
        FOR UPDATE OF sm SKIP LOCKED`,
      params,
    );
    const out = [];
    let failed = 0;
    for (const row of claimed.rows) {
      // Claim locks predate this savepoint and remain held. A PostgreSQL
      // statement error poisons the whole transaction unless recovered:
      // without this boundary COMMIT could roll back previous successes
      // while post-commit fan-out mistakenly publishes phantom messages.
      await client.query('SAVEPOINT scheduled_delivery_row');
      let result;
      try {
        result = await deliverOne(client, row);
        await client.query('RELEASE SAVEPOINT scheduled_delivery_row');
      } catch (err) {
        // If recovery itself fails, propagate; outer transaction rolls
        // back and no fan-out is returned. Only recovered row failures retry.
        await client.query('ROLLBACK TO SAVEPOINT scheduled_delivery_row');
        await client.query('RELEASE SAVEPOINT scheduled_delivery_row');
        if(err.code==='scheduled_message_replay_conflict') await markFailed(client,row.id,err.code);
        else await client.query(`UPDATE scheduled_messages SET attempt_count=attempt_count+1,
          next_attempt_at=NOW()+INTERVAL '1 minute'*(attempt_count+1),
          status=CASE WHEN attempt_count>=4 THEN 'failed' ELSE 'pending' END,
          failure_reason=CASE WHEN attempt_count>=4 THEN 'delivery_attempts_exhausted' ELSE NULL END
          WHERE id=$1`,[row.id]);
        logger.warn('Scheduled message delivery attempt failed', {
          scheduledMessageId: row.id,
          error: err.message,
        });
        failed += 1;
        continue;
      }
      if (result.failed) failed += 1;
      else out.push(result);
    }
    return { delivered: out, failed };
  }, 'deliver_scheduled_messages');

  // Broadcasts and notifications happen after commit, mirroring sendMessage.
  for (const item of delivered.delivered) {
    const { message, conv, senderName, businessConversationId, stagePrimary, replayed } = item;
    // An existing message may previously have been published; absence of
    // an old intent is not proof it was never sent. Never recreate intent
    // or fanout on a staged replay. Legacy OFF behavior is unchanged.
    if(stagePrimary&&replayed)continue;
    const fullMessage = { ...message, sender_name: senderName };
    try {
      // Subject erasure/inactivation may have completed after the DB
      // delivery committed. Suppress known stale sender fan-out. External
      // notifications still have their own separate delivery-time race.
      const { rows: liveSender } = await db.query(
        'SELECT id FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL',[message.sender_id]);
      if (!liveSender.length) continue;
      socketService.broadcastToConversation(message.conversation_id, 'message:new', {
        conversationId: message.conversation_id,
        message: fullMessage,
      });
      if(businessConversationId)socketService.broadcastToBusinessInbox(conv.business_id,'business_inbox:message',{business_id:conv.business_id,conversation_id:businessConversationId,message_id:message.id,created_at:message.created_at});
      const recipients = await scheduledRecipients(db,conv,message.sender_id,message.conversation_id);
      for (const recipientId of recipients) {
        socketService.broadcastToUser(recipientId, 'message:new', {
          conversationId: message.conversation_id,
          message: fullMessage,
        });
      }
      if(!stagePrimary) await enqueueMessageNotifications({
        dbClient: db,
        messageId: message.id,
        conversationId: message.conversation_id,
        recipientIds: recipients,
        senderId: message.sender_id,
        senderName,
        body: message.content,
        actionUrl: `/messages/${message.conversation_id}`,
      });
    } catch (err) {
      logger.warn('Scheduled message post-delivery fan-out failed', {
        messageId: message.id,
        error: err.message,
      });
    }
  }

  return { delivered: delivered.delivered.length, failed: delivered.failed };
}

module.exports = { deliverDueScheduledMessages, MAX_DELIVER_PER_RUN };
