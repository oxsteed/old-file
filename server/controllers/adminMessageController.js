const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
/**
 * Admin Messaging Controller
 *
 * Handles the full admin→user and user→admin messaging flow.
 * Separate from the regular message controller so admin conversations are
 * clearly scoped and audited.
 *
 * Routes (all require requireAdmin):
 *   GET  /api/admin/messages/recipients
 *   GET  /api/admin/messages/conversations
 *   GET  /api/admin/messages/conversations/:userId
 *   POST /api/admin/messages/conversations/:userId/send
 */

const { userContactRead: contactRead, adminMessageRecipientContactRead, adminAuthContactRead } = require('../security/userContactRead');
const { adminMessageRecipientReads } = require('../security/userContactReadActivation');
const db             = require('../db');
const logger         = require('../utils/logger');
const socketService  = require('../services/socketService');
const { logAdminAction } = require('../services/auditService');
const { sanitizeMessage } = require('../utils/messageSanitizer');
const { enqueueMessageNotification } = require('../services/messageNotificationService');
// Dec 1 audit batch (B2, D-1133): conversation user search uses the shared LIKE escaper.
const { likeContains } = require('../utils/likeEscape');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const {pinAdminMessageGrant,stagedDenied,sameId,exactAdminMessageAudit}=require('../services/adminMessageStageAuthority');
const { isImpersonatedRequest } = require('../middleware/rejectImpersonated');

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// The chosen counterpart is relative to the current admin. Select only that
// owner's ciphertext/index and binding ID, not both contacts or a guessed ID.
const COUNTERPART_CONTACT = [{ alias: 'u', prefix: 'other', fields: { email: 'user_email' }, deleted: 'null' }];
function counterpartProjection(adminParam, legacyProjection) {
  if (!contactRead.encrypted) return legacyProjection;
  return ['id', 'deleted_at', 'email_encrypted', 'email_blind_index'].map(field =>
    `CASE WHEN c.helper_id = ${adminParam} THEN a.${field} ELSE u.${field} END AS __uc_other_${field}`).join(', ');
}
function counterpartSearch(q, adminParam, offset) {
  if (!contactRead.encrypted) return { sql: `(CASE WHEN c.helper_id = ${adminParam} THEN a.email ELSE u.email END) ILIKE $4 ESCAPE '\\'`, params: [] };
  const a = contactRead.exactSearch(q, { alias: 'a', param: offset, fields: ['email'] });
  const u = contactRead.exactSearch(q, { alias: 'u', param: offset, fields: ['email'] });
  const clauses = [`(CASE WHEN c.helper_id = ${adminParam} THEN a.id::text ELSE u.id::text END) ILIKE $4 ESCAPE '\\'`];
  if (a.clauses.length) {
    // Same exact bound HMAC applies to only the selected counterpart. CASE
    // ELSE includes NULL helper comparison, matching the existing projection.
    clauses.push(`((c.helper_id = ${adminParam} AND ${a.clauses[0]}) OR ((c.helper_id = ${adminParam}) IS NOT TRUE AND ${u.clauses[0]}))`);
  }
  return { sql: clauses.join(' OR '), params: a.params };
}

function getClientMessageId(req) {
  return req.get?.('Idempotency-Key')
    || req.body?.clientMessageId
    || req.body?.client_message_id
    || null;
}

/**
 * GET /api/admin/messages/conversations
 * Returns all conversations that have at least one admin participant.
 * Super-admins see all; regular admins see only their own.
 */
exports.listConversations = async (req, res) => {
  try {
    const adminId  = req.user.id;
    const isSuper  = req.user.role === 'super_admin';
    const { limit = 50, offset = 0 } = req.query;
    const limitN  = Math.min(Math.max(1, parseInt(limit, 10)  || 50), 200);
    const offsetN = Math.min(1_000_000, Math.max(0, parseInt(offset, 10) || 0));
    const q = String(req.query.q || '').trim().slice(0, 120);
    const counterpartyId = String(req.query.counterpartyId || '').trim();
    if (counterpartyId && !UUID_RE.test(counterpartyId)) return res.status(400).json({ error: 'counterpartyId must be a valid UUID.' });
    const listSearch = counterpartSearch(q, '$1', 7);
    const countSearch = counterpartSearch(q, '$2', 5);
    const listCounterparty = counterpartyId ? `AND (CASE WHEN c.helper_id = $1 THEN a.id ELSE u.id END) = $${7 + listSearch.params.length}::uuid` : '';
    const countCounterparty = counterpartyId ? `AND (CASE WHEN c.helper_id = $2 THEN a.id ELSE u.id END) = $${5 + countSearch.params.length}::uuid` : '';

    // ADMIN-A1 (D-1971): the helper side may be another admin. The
    // customer side is always the admin who opened the thread, so the
    // counterpart is the helper unless the current admin IS the helper,
    // in which case the counterpart is the customer-side admin. Plain
    // admins see threads they opened plus admin-to-admin threads where
    // they are the helper side; super-admins see all.
    const rows = await db.query(
      `SELECT
         c.id,
         c.status,
         c.last_message_at,
         c.created_at,
         -- Counterpart participant (relative to the current admin)
         CASE WHEN c.helper_id = $1 THEN a.id ELSE u.id END           AS user_id,
         CASE WHEN c.helper_id = $1 THEN a.first_name ELSE u.first_name END AS user_first_name,
         CASE WHEN c.helper_id = $1 THEN a.last_name ELSE u.last_name END   AS user_last_name,
         ${counterpartProjection('$1', 'CASE WHEN c.helper_id = $1 THEN a.email ELSE u.email END     AS user_email')},
         CASE WHEN c.helper_id = $1 THEN a.role ELSE u.role END       AS user_role,
         -- Admin participant (customer side)
         a.id          AS admin_id,
         a.first_name  AS admin_first_name,
         a.last_name   AS admin_last_name,
         -- Last message preview
         ${primaryMessageEncryption.READ_PRIMARY_MESSAGES
          ? `(SELECT row_to_json(latest) FROM (SELECT ${primaryMessageEncryption.bodyProjection('', 'latest')} FROM messages WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1) latest) AS _body_latest_row`
          : `(SELECT content FROM messages
          WHERE conversation_id = c.id
          ORDER BY created_at DESC LIMIT 1) AS last_message`},
         -- Unread count (messages not from the current admin)
         (SELECT COUNT(*) FROM messages
          WHERE conversation_id = c.id
            AND sender_id != $1
            AND is_read = FALSE)::int AS unread_count
       FROM conversations c
       -- admin is always stored as customer_id
       JOIN users a ON a.id = c.customer_id AND a.role IN ('admin','super_admin')
       -- counterpart is helper_id (a user, or another admin: ADMIN-A1)
       JOIN users u ON u.id = c.helper_id
       WHERE c.job_id IS NULL
         AND c.business_id IS NULL
         AND ($2 OR c.customer_id = $1 OR (c.helper_id = $1 AND a.role IN ('admin','super_admin')))
         AND ($3 = ''
           OR (CASE WHEN c.helper_id = $1 THEN a.first_name ELSE u.first_name END) ILIKE $4 ESCAPE '\\'
           OR (CASE WHEN c.helper_id = $1 THEN a.last_name ELSE u.last_name END) ILIKE $4 ESCAPE '\\'
           OR ${listSearch.sql})
         ${listCounterparty}
       ORDER BY c.last_message_at DESC NULLS LAST
       LIMIT $5 OFFSET $6`,
      [adminId, isSuper, q, likeContains(q), limitN, offsetN, ...listSearch.params, ...(counterpartyId ? [counterpartyId] : [])]
    );

    const total = await db.query(
      `SELECT COUNT(*) FROM conversations c
       JOIN users a ON a.id = c.customer_id AND a.role IN ('admin','super_admin')
       JOIN users u ON u.id = c.helper_id
       WHERE c.job_id IS NULL
         AND c.business_id IS NULL
         AND ($1 OR c.customer_id = $2 OR (c.helper_id = $2 AND a.role IN ('admin','super_admin')))
         AND ($3 = ''
           OR (CASE WHEN c.helper_id = $2 THEN a.first_name ELSE u.first_name END) ILIKE $4 ESCAPE '\\'
           OR (CASE WHEN c.helper_id = $2 THEN a.last_name ELSE u.last_name END) ILIKE $4 ESCAPE '\\'
           OR ${countSearch.sql})
         ${countCounterparty}`,
      [isSuper, adminId, q, likeContains(q), ...countSearch.params, ...(counterpartyId ? [counterpartyId] : [])]
    );

    res.json({
      conversations: rows.rows.map(row => {
        const hydrated = contactRead.hydrateJoined(row, COUNTERPART_CONTACT);
        if (!primaryMessageEncryption.READ_PRIMARY_MESSAGES) return hydrated;
        return { ...primaryMessageEncryption.stripInternal(hydrated), last_message: row._body_latest_row
          ? primaryMessageEncryption.readBody(row._body_latest_row,row.id,'latest') : null };
      }),
      ...(contactRead.encrypted ? { contact_search: { mode: 'exact_email', partial: ['first_name', 'last_name', 'id'] } } : {}),
      total:         parseInt(total.rows[0].count),
      limit:         limitN,
      offset:        offsetN,
    });
  } catch (err) {
    logger.error('adminMessages.listConversations error', { err: err.message });
    res.status(500).json({ error: 'Failed to load conversations.' });
  }
};

/**
 * GET /api/admin/messages/conversations/:userId
 * Returns the full message thread between the current admin and a specific user.
 * Super-admin list rows may supply ?conversationId=... to open the exact
 * conversation owned by another admin instead of resolving the current
 * admin's parallel thread with that user.
 */
exports.getThread = async (req, res) => {
  try {
    const adminId  = req.user.id;
    const isSuper  = req.user.role === 'super_admin';
    const { userId } = req.params;
    const requestedConversationId = String(req.query.conversationId || '').trim();
    const { limit = 50, offset = 0 } = req.query;
    const limitN  = Math.min(Math.max(1, parseInt(limit, 10) || 50), 200);
    const offsetN = Math.min(1_000_000, Math.max(0, parseInt(offset, 10) || 0));

    let targetRows;
    let conversationId;
    if (requestedConversationId) {
      if (!UUID_RE.test(requestedConversationId)) {
        return res.status(400).json({ error: 'conversationId must be a valid UUID.' });
      }
      // Resolve the selected row by conversation identity. A super-admin may
      // inspect another admin's thread; regular admins remain owner-scoped.
      const { rows } = await db.query(
        `SELECT c.id AS conversation_id, c.customer_id, c.helper_id,
                u.id AS user_id, u.first_name, u.last_name, ${contactRead.encrypted ? '' : 'u.email, '}u.role,
                a.id AS admin_user_id, a.first_name AS admin_first_name,
                a.last_name AS admin_last_name, ${counterpartProjection('$3', 'a.email AS admin_email')}, a.role AS admin_role
           FROM conversations c
           JOIN users a ON a.id = c.customer_id AND a.role IN ('admin','super_admin')
           JOIN users u ON u.id = c.helper_id AND u.deleted_at IS NULL
          WHERE c.id = $1
            AND c.job_id IS NULL
            AND c.business_id IS NULL
            AND ($2 OR c.customer_id = $3 OR (c.helper_id = $3 AND a.role IN ('admin','super_admin')))
          LIMIT 1`,
        [requestedConversationId, isSuper, adminId]
      );
      if (!rows.length) return res.status(404).json({ error: 'Conversation not found.' });
      const selected = contactRead.encrypted ? contactRead.hydrateJoined(rows[0], COUNTERPART_CONTACT) : rows[0];
      conversationId = selected.conversation_id;
      // ADMIN-A1 (D-1971): counterpart-relative user. When the current
      // admin is the helper side of an admin-to-admin thread, the
      // counterpart is the customer-side admin, not themselves.
      targetRows = [String(rows[0].helper_id) === String(adminId)
        ? {
          id: rows[0].admin_user_id,
          first_name: rows[0].admin_first_name,
          last_name: rows[0].admin_last_name,
          email: contactRead.encrypted ? selected.user_email : rows[0].admin_email,
          role: rows[0].admin_role,
        }
        : {
          id: rows[0].user_id,
          first_name: rows[0].first_name,
          last_name: rows[0].last_name,
          email: contactRead.encrypted ? selected.user_email : rows[0].email,
          role: rows[0].role,
        }];
    } else {
      // Verify target user (must not be soft-deleted — reinstate first if scheduled for deletion)
      const result = await db.query(
        `SELECT id, first_name, last_name, ${contactRead.project(['email'])}, role FROM users
         WHERE id::text = $1 AND deleted_at IS NULL`,
        [String(userId)]
      );
      targetRows = result.rows.map(row => contactRead.hydrate(row, ['email']));
      if (!targetRows.length) return res.status(404).json({ error: 'User not found.' });

      // Find conversation (admin is customer_id, user is helper_id,
      // job_id IS NULL). ADMIN-A1 (D-1971): for an admin target the
      // thread may have been opened by the other admin, so look in
      // both directions; whoever opened it stays customer_id.
      const targetIsAdmin = ['admin', 'super_admin'].includes(targetRows[0].role);
      const { rows: convRows } = targetIsAdmin
        ? await db.query(
          `SELECT id FROM conversations
           WHERE job_id IS NULL AND business_id IS NULL
             AND ((customer_id = $1 AND helper_id = $2)
               OR (customer_id = $2 AND helper_id = $1))
           LIMIT 1`,
          [adminId, userId]
        )
        : await db.query(
          `SELECT id FROM conversations
           WHERE job_id IS NULL AND customer_id = $1 AND helper_id = $2
           LIMIT 1`,
          [adminId, userId]
        );

      if (!convRows.length) {
        // No conversation yet - return empty thread with user info
        return res.json({
          conversation_id: null,
          user:            targetRows[0],
          messages:        [],
          total:           0,
        });
      }
      conversationId = convRows[0].id;
    }

    const { rows: fetchedMessages } = await db.query(
      `SELECT m.id, m.sender_id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m') : 'm.content'}, m.message_type, m.is_read,
              m.created_at, m.updated_at, m.read_at,
              u.first_name AS sender_first_name, u.last_name AS sender_last_name,
              u.role AS sender_role
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = $1
       ORDER BY m.created_at ASC
       LIMIT $2 OFFSET $3`,
      [conversationId, limitN, offsetN]
    );

    const msgs = primaryMessageEncryption.presentRows(fetchedMessages,conversationId);

    // A paginated thread must acknowledge only the messages that were
    // actually delivered. Marking the whole conversation read here loses
    // unread state for pages the operator has not viewed yet. read_at is the
    // durable acknowledgement and updated_at preserves the existing message
    // timestamp contract.
    const visibleMessageIds = msgs.map((message) => message.id).filter(Boolean);
    if (visibleMessageIds.length) {
      await db.query(
        `UPDATE messages
            SET is_read = TRUE, read_at = COALESCE(read_at, NOW()), updated_at = NOW()
          WHERE id = ANY($1::uuid[])
            AND sender_id != $2
            AND is_read = FALSE`,
        [visibleMessageIds, adminId]
      );
    }

    const { rows: countRows } = await db.query(
      `SELECT COUNT(*) FROM messages WHERE conversation_id = $1`,
      [conversationId]
    );

    res.json({
      conversation_id: conversationId,
      user:            targetRows[0],
      messages:        msgs,
      total:           parseInt(countRows[0].count),
    });
  } catch (err) {
    logger.error('adminMessages.getThread error', { err: err.message });
    res.status(500).json({ error: 'Failed to load thread.' });
  }
};

/**
 * POST /api/admin/messages/conversations/:userId/send
 * Send a message from an admin to a user.
 * Also emits `admin:message` socket event to the target user.
 */
exports.send = async (req, res) => {
  try {
    const adminId  = req.user.id;
    let { userId } = req.params;
    const rawContent = (req.body.content || '').trim();
    const clientMessageId = getClientMessageId(req);
    const staged=primaryMessageEncryption.STAGE_PRIMARY_MESSAGES;
    if (staged && typeof userId==='string') userId=userId.toLowerCase();
    if (staged && (req.impersonatedBy || isImpersonatedRequest(req)))
      return res.status(403).json({error:'Impersonated sessions cannot perform this action.'});
    if (staged && (!UUID_RE.test(String(userId)) || !clientMessageId || !UUID_RE.test(String(clientMessageId))))
      return res.status(400).json({error:'Valid target and clientMessageId are required.'});

    if (!rawContent) return res.status(400).json({ error: 'Message content is required.' });
    if (rawContent.length > 4000) return res.status(400).json({ error: 'Message must be 4000 characters or fewer.' });
    if (clientMessageId && !UUID_RE.test(String(clientMessageId).trim())) {
      return res.status(400).json({ error: 'clientMessageId must be a valid UUID' });
    }

    const content = sanitizeMessage(rawContent);

    // ADMIN-A1 (D-1971): admin targets are allowed; messaging yourself
    // is not a conversation.
    if (staged ? sameId(userId,adminId) : String(userId) === String(adminId)) {
      return res.status(400).json({ error: 'You cannot send a message to yourself.' });
    }

    // Verify target user (must not be soft-deleted)
    let targetRows=[],targetIsAdmin=false,currentAdmin=req.user;
    if (!staged) {
    ({ rows: targetRows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.encrypted ? '' : 'email, '}role, is_active FROM users
       WHERE id::text = $1 AND deleted_at IS NULL`,
      [String(userId)]
    ));
    if (!targetRows.length) return res.status(404).json({ error: 'User not found.' });
    targetIsAdmin = ['admin', 'super_admin'].includes(targetRows[0].role);

    // ADMIN-B1 (D-2114): an admin target who cannot open the admin
    // inbox must not be offered or messaged. Every inbox leg requires
    // the global message_users grant (super-admins bypass, disabled
    // admins cannot sign in at all), so a plain admin without that
    // grant, or any disabled admin, could never read or reply and the
    // sender would never be told. Filtered out of recipient search and
    // refused here fail-closed (the grant may have been revoked after
    // the search). hasGlobalGrant mirrors requirePermission exactly:
    // direct global grants plus delegated grants with grantor-authority
    // verification. Non-admin recipients are unchanged.
    if (targetIsAdmin) {
      const target = targetRows[0];
      const eligible = target.is_active === true
        && (target.role === 'super_admin'
          || await hasGlobalGrant(target.id, 'message_users'));
      if (!eligible) {
        return res.status(403).json({
          error: 'This admin cannot open the admin inbox, so they cannot receive admin messages.',
          code: 'admin_recipient_ineligible',
        });
      }
    }

    }
    const client = await db.connect();
    let conversationId, msgRow, replayed = false;
    try {
      await client.query('BEGIN');

      if (staged) {
        const {rows: current}=await client.query(
          `SELECT id,role,first_name,last_name,is_internal_contact_domain,totp_enabled FROM users
             WHERE id=ANY($1::uuid[]) AND is_active=TRUE AND deleted_at IS NULL
               AND pseudonymized_at IS NULL ORDER BY id FOR SHARE NOWAIT`,[[adminId,userId]]);
        currentAdmin=current.find(row=>sameId(row.id,adminId));
        const target=current.find(row=>sameId(row.id,userId));
        if (!currentAdmin || currentAdmin.role!==req.user.role || !await pinAdminMessageGrant(client,currentAdmin))
          throw stagedDenied();
        if (!target || target.is_internal_contact_domain!==false || sameId(target.id,AI_BOOKING_PLACEHOLDER_USER_ID))
          throw stagedDenied('User not found.',404);
        targetRows=[target];
        targetIsAdmin=['admin','super_admin'].includes(target.role);
        if (targetIsAdmin && !await pinAdminMessageGrant(client,target))
          throw stagedDenied('This admin cannot open the admin inbox.');
      }

      // ADMIN-A1 (D-1971): an admin-to-admin pair shares ONE thread
      // whichever side opened it (customer_id is the opener). The
      // advisory lock on the sorted pair serializes two admins opening
      // the thread at the same moment in opposite directions, which
      // the (customer_id, helper_id) unique index alone cannot stop.
      if (staged || targetIsAdmin) {
        const [pairLo, pairHi] = (staged?[String(adminId).toLowerCase(),String(userId).toLowerCase()]:[String(adminId),String(userId)]).sort();
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
          [`admin-message:${pairLo}`, pairHi]
        );
      }
      const findConversation = () => staged
        ? client.query(
          `SELECT id,customer_id,helper_id,status,archived_at,support_client_request_id FROM conversations
             WHERE job_id IS NULL AND business_id IS NULL
               AND ((customer_id=$1 AND helper_id=$2) OR ($3 AND customer_id=$2 AND helper_id=$1))
             ORDER BY id FOR UPDATE`,[adminId,userId,targetIsAdmin])
        : (targetIsAdmin
        ? client.query(
          `SELECT id FROM conversations
           WHERE job_id IS NULL AND business_id IS NULL
             AND ((customer_id = $1 AND helper_id = $2)
               OR (customer_id = $2 AND helper_id = $1))
           LIMIT 1 FOR UPDATE`,
          [adminId, userId]
        )
        : client.query(
          `SELECT id FROM conversations
           WHERE job_id IS NULL AND customer_id = $1 AND helper_id = $2
           LIMIT 1 FOR UPDATE`,
          [adminId, userId]
        ));

      // Find-or-create admin conversation (SELECT FOR UPDATE to prevent duplicates)
      const { rows: existing } = await findConversation();

      const checkThread=rows=>{
        if (staged && (rows.length!==1 || rows[0].status!=='active' || rows[0].archived_at || rows[0].support_client_request_id))
          throw stagedDenied('Admin conversation is unavailable.',409);
        return rows[0]?.id;
      };
      if (existing.length) {
        conversationId = checkThread(existing);
      } else {
        const { rows: newConv } = await client.query(
          `INSERT INTO conversations (customer_id, helper_id, job_id, status)
           VALUES ($1, $2, NULL, 'active')
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [adminId, userId]
        );
        conversationId = newConv[0]?.id;
        if (!conversationId) {
          const { rows: raced } = await findConversation();
          conversationId = staged ? checkThread(raced) : raced[0]?.id;
        }
      }

      if (!conversationId) throw new Error('Failed to resolve admin conversation');
      if (staged && !sameId(checkThread((await findConversation()).rows),conversationId))
        throw stagedDenied('Admin conversation is unavailable.',409);

      const auditEvidence=messageId=>exactAdminMessageAudit(client,{
        adminId,targetId:userId,conversationId,messageId,writer:'admin_inbox',
      });
      if (staged && (!await pinAdminMessageGrant(client,currentAdmin)
        || (targetIsAdmin && !await pinAdminMessageGrant(client,targetRows[0])))) throw stagedDenied();

      const { rows: inserted } = await primaryMessageEncryption.insertMessage(client, 'systemKeyedIdTime', true,
        [conversationId, adminId, content, clientMessageId]
      );
      msgRow = inserted[0];
      replayed = !msgRow && Boolean(clientMessageId);
      if (!msgRow && clientMessageId) {
        const { rows: existingMessage } = await client.query(
          staged
            ? `SELECT id,created_at,conversation_id,sender_id,content,message_type,client_message_id,deleted_at,edited_at
                 FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE`
            : `SELECT id, created_at FROM messages
           WHERE conversation_id = $1 AND client_message_id = $2`,
          [conversationId, clientMessageId]
        );
        msgRow = existingMessage[0];
        if (staged) {
          if (!msgRow || !sameId(msgRow.conversation_id,conversationId)
            || !sameId(msgRow.sender_id,adminId) || !sameId(msgRow.client_message_id,clientMessageId)
            || msgRow.message_type!=='system' || msgRow.deleted_at || msgRow.edited_at || msgRow.content!==content)
            throw stagedDenied('Admin message retry does not match.',409);
          try { await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,msgRow); }
          catch { throw stagedDenied('Admin message retry does not match.',409); }
          if (!await auditEvidence(msgRow.id)) throw stagedDenied('Admin message retry does not match.',409);
        }
      }
      if (!msgRow) throw new Error('Message insert did not return a row');

      if (!replayed) {
        await client.query(
          `UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [conversationId]
        );
        // ADMIN-A1 (D-1971): an admin recipient sees who actually wrote
        // to them and lands in the admin inbox; a regular user still
        // sees the generic OxSteed Admin sender.
        const senderName = targetIsAdmin
          ? (`${currentAdmin.first_name || ''} ${currentAdmin.last_name || ''}`.trim() || 'OxSteed Admin')
          : 'OxSteed Admin';
        await enqueueMessageNotification({
          dbClient: client,
          messageId: msgRow.id,
          conversationId,
          recipientId: userId,
          senderName,
          body: content,
          actionUrl: targetIsAdmin
            ? `/admin/messages?conversation=${conversationId}`
            : `/messages/${conversationId}`,
        });
        if (staged) {
          await logAdminAction({
            client,orderedClock:true,adminId,action:'admin_message_sent',targetType:'user',targetId:userId,
            description:'Admin message sent',after:{conversation_id:conversationId,message_id:msgRow.id,writer:'admin_inbox'},req,
          });
          if (!await auditEvidence(msgRow.id)) throw Error('Admin message audit evidence unavailable');
        }
      }

      if (staged && (!await pinAdminMessageGrant(client,currentAdmin)
        || (targetIsAdmin && !await pinAdminMessageGrant(client,targetRows[0])))) throw stagedDenied();
      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }

    const messagePayload = {
      id:              msgRow.id,
      conversation_id: conversationId,
      sender_id:       adminId,
      content,
      message_type:    'system',
      is_read:         false,
      created_at:      msgRow.created_at,
      sender_first_name: currentAdmin.first_name,
      sender_last_name:  currentAdmin.last_name,
      sender_role:       currentAdmin.role,
    };

    if (!replayed) {
      try {
      // Standard inbox event (user's MessagesPage picks this up)
      socketService.broadcastToUser(userId, 'message:new', {
        conversationId,
        message: {
          ...messagePayload,
          sender_name: targetIsAdmin
            ? (`${currentAdmin.first_name || ''} ${currentAdmin.last_name || ''}`.trim() || 'OxSteed Admin')
            : 'OxSteed Admin',
        },
      });

      // Dedicated admin:message event so user can show a distinct notification
      socketService.broadcastToUser(userId, 'admin:message', {
        conversationId,
        message: messagePayload,
        admin: {
          id:         adminId,
          first_name: currentAdmin.first_name,
          last_name:  currentAdmin.last_name,
          role:       currentAdmin.role,
        },
      });

      } catch (error) {
        if (!staged) throw error;
        logger.warn('Staged admin message committed; realtime delivery unavailable');
      }
      if (!staged) await logAdminAction({
        adminId,
        action:      'admin_message_sent',
        targetType:  'user',
        targetId:    userId,
        description: `Admin message sent to ${contactRead.encrypted ? userId : targetRows[0].email}`,
        after: {
          conversation_id: conversationId,
          message_id:      msgRow.id,
          preview:         content.slice(0, 100),
        },
        req,
      });
    }

    res.status(replayed ? 200 : 201).json({
      conversation_id: conversationId,
      message_id:      msgRow.id,
      created_at:      msgRow.created_at,
      ...(replayed ? { idempotent: true } : {}),
    });
  } catch (err) {
    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES) {
      if (err.code==='admin_stage_denied') return res.status(err.status).json({error:err.message});
      if (err.code==='55P03' || err.status===503) return res.status(503).json({error:'Admin messaging temporarily unavailable.'});
      logger.error('Staged admin message failed',{code:err.code || 'failed'});
      return res.status(500).json({error:'Failed to send message.'});
    }
    logger.error('adminMessages.send error', { err: err.message });
    res.status(500).json({ error: 'Failed to send message.' });
  }
};

/**
 * GET /api/admin/messages/recipients?q=&limit=
 * ADMIN-A2 (D-1972): recipient search for the new-conversation modal,
 * under the page's own message_users grant instead of manage_users.
 * Honors q (the old /admin/users call ignored it), includes admins
 * (ADMIN-A1), and returns a minimal projection only: this grant must
 * not become a user-directory read. Self, soft-deleted, the AI booking
 * placeholder, and internal system accounts never appear. Admins sort
 * first so the other admin is easy to reach.
 *
 * ADMIN-B1 (D-2114): admin recipients are filtered to those who can
 * actually open the inbox: active super-admins, and active plain
 * admins holding a global message_users grant. The EXISTS legs mirror
 * hasGlobalGrant / GRANT_LOOKUP_SQL in adminAuth (direct global grant,
 * or delegated grant whose grantor is an active super-admin or holds
 * the global grant themselves). Non-admin recipients are unchanged.
 */
const AI_BOOKING_PLACEHOLDER_USER_ID = '00000000-0000-4000-8000-000000000001';

// Independent recipient-selection read scope. This cannot enable sending,
// conversation/body reads, or the aggregate contact reader.
async function currentRecipientSearchActor(client, req) {
  const id = req.user?.id;
  if (!adminAuthContactRead.encrypted || req.isAdmin !== true ||
      typeof id !== 'string' || !UUID_RE.test(id) ||
      req.isImpersonated || req.impersonatedBy != null || req.impersonationJti != null ||
      !['admin','super_admin'].includes(req.user.role) ||
      req.isSuper !== (req.user.role === 'super_admin')) return false;
  const { rows } = await client.query(
    `SELECT id, role FROM users WHERE id=$1 AND deleted_at IS NULL AND is_active IS TRUE
       AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
       AND role IN ('admin','super_admin') AND totp_enabled IS TRUE
       AND is_restricted IS NOT TRUE
       AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until <= NOW()))`, [id]);
  if (rows.length !== 1 || rows[0].id !== id || rows[0].role !== req.user.role) return false;
  if (req.isSuper) return true;
  const { lookupGrants } = require('../middleware/adminAuth');
  return (await lookupGrants(id, 'message_users', client)).some(grant => grant.region_id == null);
}

exports.searchRecipients = async (req, res) => {
  const reader = adminMessageRecipientContactRead;
  // The aggregate candidate retains its existing independent behavior; this
  // literal only stages the separately reviewed recipient cohort.
  const scoped = adminMessageRecipientReads === true;
  let client, transaction = false;
  try {
    const q = String(req.query.q || '').trim().slice(0, 120);
    if (q.length < 2) return res.json({ users: [] });
    const limitN = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 10), 25);
    if (scoped) {
      client = await db.connect();
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); transaction = true;
      if (!await currentRecipientSearchActor(client, req)) {
        await client.query('ROLLBACK'); transaction = false;
        return res.status(403).json({error:'Recipient access denied.'});
      }
    }
    const exact = reader.exactSearch(q, { param: 5, fields: ['email'] });
    const strictSearch = [`id::text ILIKE $2 ESCAPE '\\'`, ...exact.clauses].join(' OR ');
    const query = `SELECT id, first_name, last_name, ${reader.project(['email'])}, role
         FROM users
        WHERE deleted_at IS NULL${scoped ? ' AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL' : ''}
          AND id::text <> $1
          AND id::text <> '${AI_BOOKING_PLACEHOLDER_USER_ID}'
          AND ${reader.encrypted ? 'is_internal_contact_domain IS FALSE' : "LOWER(email) NOT LIKE '%@oxsteed.internal'"}
          AND (first_name ILIKE $2 ESCAPE '\\'
            OR last_name ILIKE $2 ESCAPE '\\'
            OR ${reader.encrypted ? strictSearch : "email ILIKE $2 ESCAPE '\\'"})
          AND (role NOT IN ('admin', 'super_admin')
            OR (is_active = TRUE
              AND (role = 'super_admin'
                OR EXISTS (
                  SELECT 1 FROM admin_permission_grants g
                   WHERE g.grantee_id = users.id
                     AND g.permissions ? $4
                     AND g.region_id IS NULL
                     AND g.expires_at > NOW()
                     AND g.revoked_at IS NULL)
                OR EXISTS (
                  SELECT 1 FROM delegation_grants d
                    JOIN users grantor ON grantor.id = d.grantor_admin_id
                    LEFT JOIN admin_permission_grants grantor_grant
                      ON grantor_grant.grantee_id = d.grantor_admin_id
                     AND grantor_grant.permissions ? $4
                     AND grantor_grant.expires_at > NOW()
                     AND grantor_grant.revoked_at IS NULL
                     AND grantor_grant.region_id IS NULL
                   WHERE d.grantee_admin_id = users.id
                     AND d.scopes @> ARRAY[$4]::text[]
                     AND d.status = 'active'
                     AND d.expires_at > NOW()
                     AND grantor.is_active = TRUE
                     AND grantor.deleted_at IS NULL
                     AND grantor.role IN ('admin', 'super_admin')
                     AND (grantor.role = 'super_admin' OR grantor_grant.id IS NOT NULL)))))
        ORDER BY (role IN ('admin', 'super_admin')) DESC, first_name ASC, last_name ASC${reader.encrypted ? ', id ASC' : ''}
        LIMIT $3`;
    const params = [String(req.user.id), likeContains(q), limitN, 'message_users', ...exact.params];
    const { rows } = await (client || db).query(query, params);
    if (scoped) {
      await client.query('COMMIT'); transaction = false;
      if (!await currentRecipientSearchActor(client, req)) return res.status(403).json({error:'Recipient access denied.'});
      // An actual committed target erasure, policy/classification change or
      // contact rotation during the snapshot must not disclose stale data.
      // Verify the exact same bounded result and tuple before decrypting.
      const current = await client.query(query, params);
      if (current.rows.length !== rows.length || current.rows.some((row,i) =>
          ['id','first_name','last_name','role','email_encrypted','email_blind_index'].some(field => row[field] !== rows[i][field])))
        return res.status(409).json({error:'Recipient search changed. Try again.'});
      res.set('Cache-Control', 'private, no-store');
    }
    const users = rows.map(row => reader.hydrate(row, ['email']));
    // A current classification must agree with authenticated contact.
    // A stale false flag must not reveal an internal account.
    if (scoped && users.some(u => typeof u.email !== 'string' || u.email.toLowerCase().endsWith('@oxsteed.internal')))
      throw new Error('Recipient contact unavailable');
    res.json({ users, ...(reader.encrypted ? { contact_search: { mode: 'exact_email', partial: ['first_name', 'last_name', 'id'] } } : {}) });
  } catch (err) {
    if (transaction) { try { await client.query('ROLLBACK'); } catch (_) { /* release broken connection */ } transaction = false; }
    if (scoped) logger.error('Scoped recipient contact read unavailable');
    else logger.error('adminMessages.searchRecipients error', { err: err.message });
    res.status(500).json({ error: 'Failed to search recipients.' });
  } finally { if (client) client.release(); }
};
