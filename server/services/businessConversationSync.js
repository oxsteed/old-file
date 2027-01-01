'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const SENDER_CONTACT=[{alias:'u',prefix:'sender',fields:{email:'sender_email'},deleted:'null'}];

/**
 * server/services/businessConversationSync.js
 *
 * Bridges legacy `conversations`/`messages` to the per-business
 * `business_conversations`/`business_messages` tables (migration 219).
 *
 * Why dual-write? The legacy table powers the customer's personal
 * MessagesPage (where they see every thread they're part of, regardless
 * of business). The business_conversations table powers the per-business
 * workspace inbox shared by all team members. Both need the message.
 *
 * This service is intentionally lightweight and tolerant. All operations
 * try-catch internally; if the business-side write fails the legacy flow
 * is unaffected.
 */

const pool = require('../db');
const businessBody = require('../security/businessMessageBodyEncryption');
const logger = require('../utils/logger');
const socketService = require('./socketService');
const { belongsTo } = require('./businessMessageFiles');
const { withTransaction } = require('../utils/transaction');

/**
 * Find or create a `business_conversations` row of type 'customer' for the
 * (business_id, customer_id|customer_email, legacy_conversation_id) tuple.
 *
 * @param {object} args
 * @param {number} args.businessId            REQUIRED integer business id
 * @param {string|null} args.legacyConversationId  Existing conversations.id (UUID)
 * @param {string|null} args.customerId       users.id or null for guests
 * @param {string|null} args.customerName
 * @param {string|null} args.customerEmail    REQUIRED for customer conversations
 * @param {string|null} args.customerPhone
 * @param {string|null} args.subject
 * @param {string|null} args.createdById      Who created the row (defaults to business owner)
 * @returns {Promise<string|null>}            business_conversations.id (UUID) or null on failure
 */
async function ensureBusinessConversation(args, dbClient = null) {
  const {
    businessId,
    legacyConversationId = null,
    customerId = null,
    customerName = null,
    customerEmail,
    customerPhone = null,
    subject = null,
    createdById = null,
    exactLink = false,
    originalCreatedAt = null,
  } = args || {};

  if (!businessId) return null;
  if (!customerEmail && !customerId) return null;

  try {
    const lockScope = `customer:${businessId}:${customerId || String(customerEmail).trim().toLowerCase()}`;

    const write = async (client) => {
      // The lookup and insert must share one connection. Otherwise two app
      // replicas can both observe no row and create duplicate Business Hub
      // threads for the same customer or legacy conversation.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
        [`business-conversation-sync:${lockScope}`]
      );

      if(exactLink&&legacyConversationId){
        const {rows}=await client.query('SELECT id,business_id,customer_id,conversation_type FROM business_conversations WHERE legacy_conversation_id=$1 LIMIT 2',[legacyConversationId]);
        if(rows.length>1||rows.some(r=>String(r.business_id)!==String(businessId)||String(r.customer_id)!==String(customerId)||r.conversation_type!=='customer'))throw Error('Ambiguous business conversation link');
        if(rows[0])return rows[0].id;
      }
      // 1) If we have a legacy conversation id, prefer matching on that.
      if (legacyConversationId) {
        const existing = await client.query(
          `SELECT id FROM business_conversations
           WHERE business_id = $1 AND legacy_conversation_id = $2 AND conversation_type = 'customer'
             AND customer_id IS NOT DISTINCT FROM $3::uuid
           LIMIT 2`,
          [businessId, legacyConversationId, customerId]
        ).catch(() => ({ rows: [] }));
        if (existing.rows.length>1) throw Error('Ambiguous business conversation link');
        if (existing.rows[0]) return existing.rows[0].id;
      }

      // 2) Fall back to matching by (business_id, customer_id) or (business_id, customer_email)
      const byCustomer = exactLink ? {rows:[]} : await client.query(
        customerId
          ? `SELECT id FROM business_conversations
              WHERE business_id = $1 AND conversation_type = 'customer' AND customer_id = $2
                AND ($3::uuid IS NULL OR legacy_conversation_id IS NULL)
              ORDER BY last_message_at DESC NULLS LAST LIMIT 1 FOR UPDATE`
          : `SELECT id FROM business_conversations
              WHERE business_id = $1 AND conversation_type = 'customer' AND customer_email = $2 AND customer_id IS NULL
                AND ($3::uuid IS NULL OR legacy_conversation_id IS NULL)
              ORDER BY last_message_at DESC NULLS LAST LIMIT 1 FOR UPDATE`,
        [businessId, customerId || customerEmail, legacyConversationId]
      );
      if (byCustomer.rows[0]) {
        // Backfill legacy id if missing
        if (legacyConversationId) {
          await client.query(
            `UPDATE business_conversations
               SET legacy_conversation_id = COALESCE(legacy_conversation_id, $1)
             WHERE id = $2`,
            [legacyConversationId, byCustomer.rows[0].id]
          ).catch(() => {});
        }
        return byCustomer.rows[0].id;
      }

      // 3) Resolve a creator for the row (business_conversations.created_by_id is NOT NULL).
      let creatorId = createdById;
      if (!creatorId) {
        const owner = await client.query(
          'SELECT user_id FROM businesses WHERE id = $1',
          [businessId]
        );
        creatorId = owner.rows[0] ? owner.rows[0].user_id : customerId;
      }
      if (!creatorId) return null;

      // 4) Insert. customer_email is required by the CHECK constraint when type='customer'.
      const inserted = await client.query(
        `INSERT INTO business_conversations
           (business_id, conversation_type, customer_id, customer_name, customer_email, customer_phone,
            created_by_id, subject, status, last_message_at, legacy_conversation_id)
         VALUES ($1, 'customer', $2, $3, $4, $5, $6, $7, 'active', COALESCE($9::timestamptz,NOW()), $8)
         RETURNING id`,
        [
          businessId,
          customerId,
          customerName,
          customerEmail || 'unknown@guest.local',
          customerPhone,
          creatorId,
          subject,
          legacyConversationId,
          originalCreatedAt,
        ]
      );
      return inserted.rows[0] ? inserted.rows[0].id : null;
    };
    return dbClient ? await write(dbClient) : await withTransaction(pool,write,'ensure_business_conversation');
  } catch (err) {
    if(dbClient)throw err;
    logger.warn('ensureBusinessConversation failed', {
      err: err && err.message,
      businessId,
      legacyConversationId,
    });
    return null;
  }
}

/**
 * Mirror a single message into business_messages.
 * Caller has already inserted the original into `messages`.
 *
 * @param {object} args
 * @param {string} args.businessConversationId
 * @param {string|null} args.senderId       users.id or null for guest
 * @param {string|null} args.senderName
 * @param {string|null} args.senderEmail
 * @param {'team_member'|'customer'} args.senderType
 * @param {string} args.content
 * @param {'text'|'system'|'action'} [args.messageType='text']
 * @param {string|null} [args.legacyMessageId]
 * @param {string|null} [args.clientMessageId]
 * @returns {Promise<string|null>}
 */
async function mirrorMessage(args, dbClient = null) {
  const {
    businessConversationId,
    senderId = null,
    senderName = null,
    senderEmail = null,
    senderType,
    content,
    messageType = 'text',
    legacyConversationId = null,
    attachments = [],
    legacyMessageId = null,
    clientMessageId = null,
    createdAt = null,
    onMirrored=null,
  } = args || {};

  if (!businessConversationId) return null;
  const files = legacyConversationId && legacyMessageId && Array.isArray(attachments)
    ? attachments.filter(file => belongsTo(file?.key, `chat-attachments/c-${legacyConversationId}`)).slice(0, 10)
    : [];
  if (!senderType || (!content && !files.length)) return null;

  try {
    const writeMessage = async (client) => {
      const stageBusinessId = businessBody.STAGE_BUSINESS_MESSAGE_BODY ? await businessBody.lockParentIfStaged(client, businessConversationId) : null;
      // Legacy status messages can be retried by several artifact endpoints at
      // once. Keep the check and insert on one connection so only one wins.
      if (legacyMessageId) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
          [`business-message-mirror:${businessConversationId}:${legacyMessageId}`],
        );
        const existing = await client.query(
          `SELECT id FROM business_messages
            WHERE conversation_id = $1 AND legacy_message_id = $2
            LIMIT 1`,
          [businessConversationId, legacyMessageId],
        );
        if (existing.rows[0]) return { messageId: existing.rows[0].id, replayed: true };
      }

      const inserted = await client.query(
        `INSERT INTO business_messages
           (conversation_id, sender_id, sender_name, sender_email, sender_type,
            content, message_type, legacy_message_id, client_message_id, created_at)
         SELECT $1, $2, $3, $4, $5::varchar, $6, $7, $8, $9, COALESCE($11::timestamptz,NOW())
          WHERE EXISTS (
            SELECT 1 FROM business_conversations
             WHERE id = $1 AND status NOT IN ('archived', 'spam')
               AND ($10::uuid IS NULL OR (legacy_conversation_id = $10 AND conversation_type = 'customer' AND ($5::varchar='team_member' OR customer_id = $2)))
          )
         ON CONFLICT (conversation_id, client_message_id)
         WHERE client_message_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [
          businessConversationId,
          senderId,
          senderName,
          senderEmail,
          senderType,
          String(content).slice(0, 10000),
          messageType,
          legacyMessageId,
          clientMessageId,
          legacyConversationId,
          createdAt,
        ]
      );
      let messageId = inserted.rows[0] && inserted.rows[0].id;
      let replayed = false;
      if (!messageId && clientMessageId) {
        const existing = await client.query(
          `SELECT id FROM business_messages
            WHERE conversation_id = $1 AND client_message_id = $2 AND deleted_at IS NULL
              AND sender_id IS NOT DISTINCT FROM $3::uuid AND legacy_message_id IS NOT DISTINCT FROM $4::uuid
            LIMIT 1`,
          [businessConversationId, clientMessageId, senderId, legacyMessageId],
        );
        messageId = existing.rows[0] && existing.rows[0].id;
        replayed = Boolean(messageId);
      }
      if (messageId && !replayed && files.length) {
        await client.query(
          `INSERT INTO business_message_attachments (message_id, file_name, file_url, file_size_bytes, file_type)
           SELECT $1, filename, file_url, size, mime FROM jsonb_to_recordset($2::jsonb)
             AS a(filename text, file_url text, size bigint, mime text)`,
          [messageId, JSON.stringify(files.map(file => ({
            filename: file.filename || 'Attachment', file_url: `private://${file.key}`, size: file.size,
            mime: file.type?.slice(0, 100) || null,
          })))],
        );
      }
      if (messageId && !replayed && businessBody.STAGE_BUSINESS_MESSAGE_BODY) await businessBody.captureIfStaged(client, { id: messageId, conversationId: businessConversationId, businessId: stageBusinessId });
      return { messageId, replayed };
    };

    const writeResult = dbClient ? await writeMessage(dbClient) : legacyMessageId || businessBody.STAGE_BUSINESS_MESSAGE_BODY
      ? await withTransaction(pool, writeMessage, 'mirror_business_message')
      : await writeMessage(pool);
    const { messageId, replayed } = writeResult;
    if (!messageId) return null;

    if (replayed) return messageId;

    await (dbClient||pool).query(
      `UPDATE business_conversations
         SET last_message_at = GREATEST(last_message_at,COALESCE($2::timestamptz,NOW())), updated_at = NOW()
       WHERE id = $1`,
      [businessConversationId,createdAt]
    );
    if(onMirrored)onMirrored({conversation_id:businessConversationId,message_id:messageId,sender_type:senderType,created_at:createdAt||new Date().toISOString()});
    if(dbClient)return messageId;

    // Broadcast to the business inbox so all online team members see it in real time.
    try {
      const { rows: bizRows } = await pool.query(
        'SELECT business_id FROM business_conversations WHERE id = $1',
        [businessConversationId]
      );
      const businessId = bizRows[0] && bizRows[0].business_id;
      if (businessId) {
        socketService.broadcastToBusinessInbox(businessId, 'business_inbox:message', {
          conversation_id: businessConversationId,
          message_id: messageId,
          sender_type: senderType,
          created_at: createdAt || new Date().toISOString(),
        });
      }
    } catch (broadcastErr) {
      logger.warn('inbox broadcast failed', { err: broadcastErr && broadcastErr.message });
    }
    return messageId;
  } catch (err) {
    if(dbClient)throw err;
    logger.warn('mirrorMessage failed', {
      err: err && err.message,
      businessConversationId,
    });
    return null;
  }
}

/**
 * Ensure a customer Business Hub thread has the legacy conversation id used
 * by the quote, payment, agreement, and booking tables.
 */
async function ensureLegacyConversationLink({ businessConversationId, businessId }) {
  if (!businessConversationId || !businessId) return null;

  try {
    return await withTransaction(pool, async (client) => {
      const { rows: businessRows } = await client.query(
        `SELECT bc.id, bc.legacy_conversation_id, bc.customer_id, b.user_id AS helper_id
           FROM business_conversations bc
           JOIN businesses b ON b.id = bc.business_id
          WHERE bc.id = $1 AND bc.business_id = $2
            AND bc.conversation_type = 'customer'
          FOR UPDATE`,
        [businessConversationId, businessId],
      );
      const businessConversation = businessRows[0];
      if (!businessConversation?.customer_id || !businessConversation.helper_id) return null;
      if (businessConversation.legacy_conversation_id) return businessConversation.legacy_conversation_id;
      if (String(businessConversation.customer_id) === String(businessConversation.helper_id)) return null;

      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
        [`legacy-conversation-link:${businessId}:${businessConversation.customer_id}`],
      );

      const existing = await client.query(
        `SELECT id FROM conversations
          WHERE business_id = $1 AND customer_id = $2 AND helper_id = $3 AND job_id IS NULL
          ORDER BY updated_at DESC NULLS LAST, created_at DESC
          LIMIT 1`,
        [businessId, businessConversation.customer_id, businessConversation.helper_id],
      );
      let legacyId = existing.rows[0]?.id || null;

      if (!legacyId) {
        const inserted = await client.query(
          `INSERT INTO conversations
             (customer_id, helper_id, business_id, status, last_message_at)
           VALUES ($1, $2, $3, 'active', NOW())
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [businessConversation.customer_id, businessConversation.helper_id, businessId],
        );
        legacyId = inserted.rows[0]?.id || null;
      }

      if (!legacyId) {
        const retry = await client.query(
          `SELECT id FROM conversations
            WHERE business_id = $1 AND customer_id = $2 AND helper_id = $3 AND job_id IS NULL
            ORDER BY updated_at DESC NULLS LAST, created_at DESC
            LIMIT 1`,
          [businessId, businessConversation.customer_id, businessConversation.helper_id],
        );
        legacyId = retry.rows[0]?.id || null;
      }

      if (!legacyId) return null;
      const linked=await client.query('SELECT id FROM business_conversations WHERE legacy_conversation_id=$1 AND id<>$2 LIMIT 1',[legacyId,businessConversationId]);
      if(linked.rows.length)return null;
      await client.query(
        `UPDATE business_conversations
            SET legacy_conversation_id = $1, updated_at = NOW()
          WHERE id = $2`,
        [legacyId, businessConversationId],
      );
      return legacyId;
    }, 'ensure_legacy_conversation_link');
  } catch (err) {
    logger.warn('ensureLegacyConversationLink failed', {
      err: err && err.message,
      businessConversationId,
      businessId,
    });
    return null;
  }
}

/** Mirror an artifact/status message created in the legacy thread. */
async function mirrorLegacyMessage({ legacyConversationId, businessId = null, message, senderName = null }) {
  // Most legacy threads are personal helper chats. Avoid an extra database
  // lookup for those; only business-scoped artifacts need mirroring.
  if (!legacyConversationId || !businessId || !message?.id) return null;

  try {
    const { rows } = await pool.query(
      `SELECT bc.id AS business_conversation_id,
              c.customer_id,
              c.helper_id,
              ${contactRead.projectJoined(SENDER_CONTACT)}
         FROM business_conversations bc
         JOIN conversations c ON c.id = bc.legacy_conversation_id
         LEFT JOIN users u ON u.id = $3
        WHERE bc.legacy_conversation_id = $1 AND bc.business_id = $2
          AND c.business_id = bc.business_id AND c.customer_id = bc.customer_id AND bc.conversation_type = 'customer'
        LIMIT 1`,
      [legacyConversationId, businessId, message.sender_id],
    );
    const link = contactRead.hydrateJoined(rows[0],SENDER_CONTACT);
    if (!link) return null;

    return mirrorMessage({
      businessConversationId: link.business_conversation_id,
      senderId: message.sender_id,
      senderName,
      senderEmail: link.sender_email || null,
      senderType: String(message.sender_id) === String(link.customer_id) ? 'customer' : 'team_member',
      content: message.content,
      messageType: message.message_type || 'text',
      legacyMessageId: message.id,
      clientMessageId: message.client_message_id || null,
    });
  } catch (err) {
    logger.warn('mirrorLegacyMessage failed', {
      err: err && err.message,
      legacyConversationId,
      legacyMessageId: message?.id,
    });
    return null;
  }
}

// Only explicit business-scoped canonical rows are eligible. New senders
// have already passed the legacy endpoint's permission checks. Recovery of
// old history is limited to a unique existing link and exact source IDs.
async function mirrorExactPrimaryMessage({businessId,conversationId,message,allowCreate=false,onMirrored=null},db=pool){
 if(!businessId||!conversationId||!message?.id)return null;
 if(db===pool){
   // Re-read and lock the canonical message before copying a post-commit
   // send or queued retry. A later delete/edit must serialize with this
   // copy, rather than resurrecting a stale in-memory body.
   let event=null;
   const id=await withTransaction(pool,async client=>{
     const primary=require('../security/primaryMessageContentEncryption');
     const {rows:[current]}=await client.query(`SELECT ${primary.fullProjection('m')} FROM messages m
       JOIN conversations c ON c.id=m.conversation_id AND c.business_id=$3
       WHERE m.id=$1 AND m.conversation_id=$2 AND m.deleted_at IS NULL FOR SHARE OF m`,[message.id,conversationId,businessId]);
     return current?mirrorExactPrimaryMessage({businessId,conversationId,message:primary.present(current,conversationId),allowCreate,onMirrored:value=>{event=value;}},client):null;
   },'mirror_exact_primary_message');
   if(event)await socketService.broadcastToBusinessInbox(businessId,'business_inbox:message',event);
   return id;
 }
 const {rows:[source]}=await db.query(`SELECT c.id,c.business_id,c.customer_id,c.helper_id,b.user_id AS business_owner,
   u.first_name,u.last_name,${contactRead.projectJoined([{alias:'u',prefix:'customer',fields:{email:'customer_email'},deleted:'null'}])}
   FROM conversations c JOIN businesses b ON b.id=c.business_id AND b.is_active AND b.deleted_at IS NULL
   JOIN users u ON u.id=c.customer_id AND u.deleted_at IS NULL
   WHERE c.id=$1 AND c.business_id=$2 AND c.customer_id<>c.helper_id`,[conversationId,businessId]);
 if(!source||String(message.conversation_id)!==String(source.id)||message.deleted_at||!['text','system','action','attachment'].includes(message.message_type||'text'))return null;
 const sender=String(message.sender_id);
 // Do not treat arbitrary crew/support or nonparticipant history as a
 // business team message. Exact customer/helper or historical accepted
 // business membership only (accepted before the original send).
 if(sender!==String(source.customer_id)&&sender!==String(source.helper_id)&&!(allowCreate&&sender===String(source.business_owner))){
   const {rows}=await db.query(`SELECT id FROM business_members WHERE business_id=$1 AND member_id=$2
     AND accepted_at IS NOT NULL AND accepted_at<=$3::timestamptz LIMIT 1`,[businessId,message.sender_id,message.created_at]);
   if(!rows.length)return null;
 }
 const {rows:links}=await db.query(`SELECT id,business_id,customer_id,conversation_type,status FROM business_conversations
   WHERE legacy_conversation_id=$1 LIMIT 2`,[conversationId]);
 if(links.length>1)return null;
 let link=links[0];
 if(link&&(String(link.business_id)!==String(businessId)||String(link.customer_id)!==String(source.customer_id)||link.conversation_type!=='customer'||['archived','spam'].includes(link.status)))return null;
 const customer=contactRead.hydrateJoined(source,[{alias:'u',prefix:'customer',fields:{email:'customer_email'},deleted:'null'}]);
 const name=[customer.first_name,customer.last_name].filter(Boolean).join(' ')||null;
 const tx=db===pool?null:db;
 if(!link&&allowCreate){
   const id=await ensureBusinessConversation({businessId,legacyConversationId:conversationId,customerId:source.customer_id,customerName:name,
      customerEmail:customer.customer_email||`${source.customer_id}@user.local`,exactLink:true,originalCreatedAt:message.created_at},tx);
   if(id)link={id};
 }
 if(!link)return null;
 return mirrorMessage({businessConversationId:link.id,legacyConversationId:conversationId,legacyMessageId:message.id,
   senderId:message.sender_id,senderName:sender===String(source.customer_id)?name:null,senderEmail:sender===String(source.customer_id)?customer.customer_email:null,
   senderType:sender===String(source.customer_id)?'customer':'team_member',content:message.content,messageType:message.message_type==='attachment'?'text':message.message_type||'text',
   attachments:message.attachments||[],clientMessageId:message.client_message_id||null,createdAt:message.created_at,onMirrored},tx);
}
async function reconcileLinkedBusinessConversation(db,{businessId,businessConversationId,limit=50,dryRun=false}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('Invalid reconciliation limit');
 const {rows:[link]}=await db.query(`SELECT bc.id,bc.legacy_conversation_id,c.id AS primary_id
   FROM business_conversations bc JOIN conversations c ON c.id=bc.legacy_conversation_id AND c.business_id=bc.business_id AND c.customer_id=bc.customer_id
   WHERE bc.id=$1 AND bc.business_id=$2 AND bc.conversation_type='customer' AND bc.status NOT IN('archived','spam')
   AND NOT EXISTS(SELECT 1 FROM business_conversations other WHERE other.legacy_conversation_id=bc.legacy_conversation_id AND other.id<>bc.id)
   FOR UPDATE OF bc`,[businessConversationId,businessId]);
 if(!link)return {eligible:false,examined:0,recovered:0,unresolved:0,more:false};
 const primary=require('../security/primaryMessageContentEncryption');
 const {rows}=await db.query(`SELECT ${dryRun?'m.id':primary.fullProjection('m')} FROM messages m
   WHERE m.conversation_id=$1 AND m.deleted_at IS NULL
     AND NOT EXISTS(SELECT 1 FROM business_messages bm WHERE bm.legacy_message_id=m.id AND bm.conversation_id=$2)
   ORDER BY m.created_at,m.id LIMIT $3 ${dryRun?'':'FOR SHARE OF m SKIP LOCKED'}`,[link.primary_id,link.id,limit+1]);
 let recovered=0,unresolved=0;
 for(const row of rows.slice(0,limit)){
   if(dryRun)continue;
   const message=primary.present(row,link.primary_id);
   if(await mirrorExactPrimaryMessage({businessId,conversationId:link.primary_id,message},db))recovered++;
   else unresolved++;
 }
 return {eligible:true,examined:Math.min(rows.length,limit),recovered,unresolved,more:rows.length>limit,dryRun};
}

async function enqueueBusinessMessageSync(db,{businessId,conversationId,messageId}){
 if(!businessId||!messageId)return;
 await db.query(`INSERT INTO business_message_sync_queue(primary_message_id,conversation_id,business_id)
  SELECT m.id,c.id,c.business_id FROM messages m JOIN conversations c ON c.id=m.conversation_id
  WHERE m.id=$1 AND c.id=$2 AND c.business_id=$3 AND m.deleted_at IS NULL ON CONFLICT(primary_message_id) DO NOTHING`,[messageId,conversationId,businessId]);
}
async function clearBusinessMessageSync(db,{businessId,conversationId,messageId}){
 await db.query(`DELETE FROM business_message_sync_queue q WHERE q.primary_message_id=$1 AND q.conversation_id=$2 AND q.business_id=$3
 AND EXISTS(SELECT 1 FROM business_conversations bc JOIN business_messages bm ON bm.conversation_id=bc.id
 JOIN conversations c ON c.id=bc.legacy_conversation_id AND c.business_id=bc.business_id AND c.customer_id=bc.customer_id
 WHERE c.id=q.conversation_id AND bc.business_id=q.business_id AND bm.legacy_message_id=q.primary_message_id AND bm.deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM business_conversations other WHERE other.legacy_conversation_id=c.id AND other.id<>bc.id))`,[messageId,conversationId,businessId]);
}
async function recoverPendingBusinessMessages(db,{businessId,limit=20,dryRun=false}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('Invalid reconciliation limit');
 const primary=require('../security/primaryMessageContentEncryption');
 const {rows}=await db.query(`SELECT q.primary_message_id,q.conversation_id,q.business_id,m.deleted_at,
 ${dryRun?'m.id':primary.fullProjection('m')} FROM business_message_sync_queue q
 JOIN conversations c ON c.id=q.conversation_id AND c.business_id=q.business_id
 JOIN messages m ON m.id=q.primary_message_id AND m.conversation_id=c.id
 WHERE q.business_id=$1 ORDER BY q.queued_at,q.primary_message_id LIMIT $2`,[businessId,limit+1]);
 let recovered=0,unresolved=0;
 for(const row of rows.slice(0,limit)){
   if(dryRun)continue;
   if(row.deleted_at){await db.query('DELETE FROM business_message_sync_queue WHERE primary_message_id=$1 AND business_id=$2',[row.primary_message_id,businessId]);continue;}
   const message=primary.present(row,row.conversation_id);
   const id=await mirrorExactPrimaryMessage({businessId,conversationId:row.conversation_id,message,allowCreate:true},db);
   if(id){await clearBusinessMessageSync(db,{businessId,conversationId:row.conversation_id,messageId:row.primary_message_id});recovered++;}
   else unresolved++;
 }
 return {examined:Math.min(rows.length,limit),recovered,unresolved,more:rows.length>limit,dryRun};
}
module.exports = {
  ensureBusinessConversation,
  ensureLegacyConversationLink,
  mirrorMessage,
  mirrorLegacyMessage,
  mirrorExactPrimaryMessage,reconcileLinkedBusinessConversation,enqueueBusinessMessageSync,clearBusinessMessageSync,recoverPendingBusinessMessages,
};
