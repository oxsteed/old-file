'use strict';
const guestMessageEncryption = require('../security/guestProfileMessageEncryption');
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

const crypto = require('crypto');
const pool = require('../db');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const { uploadFile, getSignedDownloadUrl, normalizeStorageKey, deleteFile } = require('../utils/storage');
const {
  assertConversationParticipant,
  conversationParticipantSql,
  assertGuestInquiryAccess,
  assertBusinessAccess,
  resolveGuestFromRequest,
  isProviderOnConversation,
  isCustomerOnConversation,
} = require('../services/chatThreadAccess');
const {
  RESPOND_ACTIONS,
  ALLOWED_AGREEMENT_MIMES,
  buildAgreementMarker,
  buildAgreementShareContent,
  canRespondToAgreement,
  normalizeAgreementPayload,
  toPublicAgreementCard,
  redactAgreementForLog,
  scheduleBlockedByAgreements,
} = require('../services/chatAgreements');
const { mirrorLegacyMessage } = require('../services/businessConversationSync');
const { enqueueConversationMessageNotifications, resolveConversationRecipients } = require('../services/messageNotificationService');
const { withTransaction } = require('../utils/transaction');
const { issueBearerToken, matchesBearerToken } = require('../security/bearerTokens');

function bad(res, status, error, code) {
  return res.status(status).json({ error, code: code || 'error' });
}

function sanitizeScopeId(id) {
  return String(id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

// Uploads are scoped to the conversation (or guest session) they belong to, so
// a caller-supplied attachment key is only accepted when it was minted for this
// scope. This prevents attachment_key escalation across conversations.
function scopedUploadFolder(baseFolder, { conversationId, guestSessionId, businessId, userId }) {
  let scope;
  if (conversationId) scope = `c-${sanitizeScopeId(conversationId)}`;
  else if (guestSessionId) scope = `g-${sanitizeScopeId(guestSessionId)}`;
  else if (businessId) scope = `b-${sanitizeScopeId(businessId)}`;
  else scope = `u-${sanitizeScopeId(userId)}`;
  return `${baseFolder}/${scope}`;
}

// Returns the normalized key when it was minted under this scope's folder,
// otherwise null. Uploaded file bytes always win (minted under the same folder
// by construction); this only gates caller-supplied keys.
function scopedAttachmentKey(attachmentKey, uploadFolder) {
  const normalized = normalizeStorageKey(attachmentKey);
  if (!normalized || !normalized.startsWith(`${uploadFolder}/`)) return null;
  return normalized;
}

function hashIp(ip) {
  if (!ip) return null;
  return crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 64);
}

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

function insertAgreementArtifact(client,conversationId,senderId,content,clientMessageId){
  return primaryMessageEncryption.insertMessage(client,'artifact',true,[conversationId,senderId,content,clientMessageId||null]);
}

async function postConversationMessage({ conversationId, senderId, content, senderName, businessId = null, clientMessageId, recipientIds = null }) {
  const { messageRow, replayed } = await withTransaction(pool, async (client) => {
    let messageRow;
    let replayed = false;
    const { rows } = await insertAgreementArtifact(client,conversationId,senderId,content,clientMessageId);
    messageRow = rows[0];
    replayed = !messageRow && Boolean(clientMessageId);
    if (!messageRow && clientMessageId) {
      const replay = await client.query(
      `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages WHERE conversation_id = $1 AND client_message_id = $2`,
      [conversationId, clientMessageId],
      );
      messageRow = replay.rows[0] ? primaryMessageEncryption.present(replay.rows[0], conversationId) : undefined;
    }
    if (!messageRow) throw new Error('Failed to create agreement chat message');
    if (!replayed) {
      await client.query(
    'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
    [conversationId],
      );
      await enqueueConversationMessageNotifications({
        dbClient: client,
        conversationId,
        messageId: messageRow.id,
        senderId,
        senderName,
        body: content,
        actionUrl: `/messages/${conversationId}`,
        recipientIds,
      });
    }
    return { messageRow, replayed };
  }, 'chat_agreement_message');
  if (replayed) return { ...messageRow, sender_name: senderName };
  const message = { ...messageRow, sender_name: senderName };
  socketService.broadcastToConversation(conversationId, 'message:new', { conversationId, message });
  socketService.broadcastToConversation(conversationId, 'profile_chat:new_message', {
    conversationId,
    message,
    senderName,
  });
  try {
    await mirrorLegacyMessage?.({
      legacyConversationId: conversationId,
      businessId,
      message,
      senderName,
    });
  } catch (err) {
    logger.warn('[chatAgreements] business mirror failed', { error: err.message });
  }
  return message;
}

async function postGuestMessage({ guestSessionId, senderName, content, helperId, senderType = 'helper', clientMessageId }) {
  const { rows } = await guestMessageEncryption.insertGuestMessage(pool, 'artifact', [guestSessionId, senderType, senderName, content, clientMessageId || null]);
  let msg = rows[0];
  if (!msg && clientMessageId) {
    const replay = await pool.query(
      `SELECT ${guestMessageEncryption.projection(guestMessageEncryption.ARTIFACT_FIELDS, guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES)}
         FROM guest_profile_chat_messages
        WHERE session_id = $1 AND client_message_id = $2`,
      [guestSessionId, clientMessageId],
    );
    msg = guestMessageEncryption.presentRows(replay.rows, guestMessageEncryption.ARTIFACT_FIELDS,
      guestSessionId, guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES)[0];
  }
  if (!msg) throw new Error('Failed to create agreement guest message');
  if (rows.length === 0) return msg;
  const createdAt = msg.created_at instanceof Date ? msg.created_at.toISOString() : msg.created_at;
  try {
    socketService.io?.to?.(`guest_session_${guestSessionId}`)?.emit?.('profile_chat:new_message', {
      guestInquiry: true,
      guestSessionId,
      message: {
        id: msg.id,
        content,
        sender_type: senderType,
        sender_name: senderName,
        created_at: createdAt,
      },
      senderName,
    });
    if (helperId) {
      socketService.broadcastToUser(helperId, 'profile_chat:new_message', {
        guestInquiry: true,
        guestSessionId,
        message: {
          id: msg.id,
          content,
          sender_type: senderType,
          sender_name: senderName,
          created_at: createdAt,
        },
        senderName,
      });
    }
  } catch (e) {
    logger.warn('[chatAgreements] guest socket emit failed', { error: e.message });
  }
  return msg;
}

async function loadAgreement(id) {
  const { rows } = await pool.query('SELECT * FROM chat_agreements WHERE id = $1', [id]);
  return rows[0] || null;
}

// P2-10-F11: fan the agreement status out to every live surface, including
// token-only acceptances that never post a thread message (no userId) and so
// previously produced no socket event at all. Mirrors respondQuote's
// emitQuoteStatusToThread.
async function emitAgreementStatusToThread({ conversationId, guestSessionId, helperId, customerId, content, meta }) {
  const payload = {
    conversationId: conversationId || null,
    guestSessionId: guestSessionId || null,
    guestInquiry: Boolean(guestSessionId),
    message: {
      content,
      sender_type: 'system',
      sender_name: 'OxSteed',
      ...meta,
    },
    agreementEvent: true,
    ...meta,
  };
  try {
    if (conversationId) {
      socketService.broadcastToConversation(conversationId, 'profile_chat:new_message', payload);
      socketService.broadcastToConversation(conversationId, 'message:new', payload);
    }
    if (guestSessionId) {
      socketService.io?.to?.(`guest_session_${guestSessionId}`)?.emit?.('profile_chat:new_message', payload);
    }
    if (helperId) socketService.broadcastToUser(helperId, 'profile_chat:new_message', payload);
    if (customerId) socketService.broadcastToUser(customerId, 'profile_chat:new_message', payload);
  } catch (e) {
    logger.warn('[chatAgreements] status emit failed', { error: e.message });
  }
}

async function assertProviderCanShare(userId, { conversationId, guestSessionId, businessId, helperId }) {
  if (conversationId) {
    const conv = await assertConversationParticipant(userId, conversationId, { writable: true });
    if (!conv) return { ok: false, status: 403, error: 'Not a conversation participant' };
    const isProvider =
      isProviderOnConversation(userId, conv) ||
      (conv.business_id && (await assertBusinessAccess(userId, conv.business_id)));
    if (!isProvider) return { ok: false, status: 403, error: 'Only the provider can share agreements' };
    return {
      ok: true,
      conversationId,
      helperId: conv.helper_id,
      customerId: conv.customer_id,
      businessId: businessId || conv.business_id,
      conv,
    };
  }
  if (guestSessionId) {
    const g = await assertGuestInquiryAccess(userId, guestSessionId);
    if (!g) return { ok: false, status: 403, error: 'Not allowed for this guest inquiry' };
    return {
      ok: true,
      guestSessionId,
      helperId: g.helper_id,
      businessId: businessId || g.business_id,
      guestInquiry: g,
    };
  }
  if (businessId) {
    const biz = await assertBusinessAccess(userId, businessId);
    if (!biz) return { ok: false, status: 403, error: 'Not allowed for this business' };
    return { ok: true, businessId, helperId: biz.user_id };
  }
  if (helperId && String(helperId) === String(userId)) {
    return { ok: true, helperId: userId };
  }
  return { ok: false, status: 400, error: 'conversationId or guestSessionId required' };
}

async function assertCanViewAgreement(req, row) {
  const userId = req.user?.id;
  const guest = await resolveGuestFromRequest(req);
  const token = String(req.query?.token || req.headers['x-agreement-token'] || req.body?.token || '').trim();
  if (matchesBearerToken(token, row.token)) return { ok: true, via: 'token' }; // legacy marker dual-read (D-2861)
  if (userId && row.conversation_id) {
    const conv = await assertConversationParticipant(userId, row.conversation_id);
    if (conv) return { ok: true, via: 'conversation', conv };
  }
  if (userId && row.guest_session_id) {
    const g = await assertGuestInquiryAccess(userId, row.guest_session_id);
    if (g) return { ok: true, via: 'guest_inquiry' };
  }
  if (userId && row.business_id && (await assertBusinessAccess(userId, row.business_id))) {
    return { ok: true, via: 'business' };
  }
  if (userId && row.helper_id && String(row.helper_id) === String(userId)) {
    return { ok: true, via: 'helper' };
  }
  if (userId && row.shared_by && String(row.shared_by) === String(userId)) {
    return { ok: true, via: 'sharer' };
  }
  if (guest && row.guest_session_id && String(guest.id) === String(row.guest_session_id)) {
    return { ok: true, via: 'guest', guest };
  }
  return { ok: false };
}

async function postAgreementMessage(ctx, content, senderName, userId, clientMessageId) {
  if (ctx.conversationId) {
    return postConversationMessage({
      conversationId: ctx.conversationId,
      senderId: userId,
      content,
      senderName,
      businessId: ctx.businessId,
      clientMessageId,
      recipientIds: [ctx.customerId, ctx.helperId],
    });
  }
  if (ctx.guestSessionId) {
    return postGuestMessage({
      guestSessionId: ctx.guestSessionId,
      senderName,
      content,
      helperId: ctx.helperId,
      senderType: 'helper',
      clientMessageId,
    });
  }
  return null;
}

// Stage-only text agreement share. Attachment uploads and existing object
// references require their own commit-ACK/object ownership proof before this
// writer cohort can be activated. Never delete an object on an uncertain DB
// result. Legacy/guest/standalone pathways are unchanged.
async function shareTextAgreementToConversation(req, res, {conversationId, requestedBusinessId, clientRequestId, normalized}) {
  const userId = req.user.id;
  const conflict = () => Object.assign(new Error('Agreement request conflicts with an existing record'), {status:409,statusCode:409,code:'agreement_request_conflict'});
  const forbidden = () => Object.assign(new Error('Agreement access denied'), {status:403,statusCode:403,code:'forbidden'});
  const senderName = [req.user.first_name,req.user.last_name].filter(Boolean).join(' ') || 'Provider';
  const result = await withTransaction(pool, async client => {
    const {rows:[actor]} = await client.query(
      'SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[userId]);
    if (!actor) throw forbidden();
    const {rows:[conv]} = await client.query(
      `SELECT c.id,c.customer_id,c.helper_id,c.business_id,c.status,c.archived_at FROM conversations c
        WHERE c.id=$1 AND ${conversationParticipantSql('$2',{action:'reply'})} FOR UPDATE OF c`,[conversationId,userId]);
    if (!conv || String(conv.customer_id)===String(userId) ||
      (!conv.business_id && String(conv.helper_id)!==String(userId)) ||
      (requestedBusinessId!=null && String(requestedBusinessId)!==String(conv.business_id))) throw forbidden();
    if (conv.archived_at || ['archived','blocked'].includes(conv.status)) throw conflict();
    const {rows:[customer]} = await client.query(
      'SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[conv.customer_id]);
    if (!customer) throw forbidden();
    const readPrior = async () => (await client.query(
      'SELECT * FROM chat_agreements WHERE shared_by=$1 AND client_request_id=$2 FOR UPDATE',[userId,clientRequestId])).rows[0];
    let agreement = await readPrior();
    let replayed = Boolean(agreement);
    if (!agreement) {
      const {stored} = issueBearerToken();
      const {rows} = await client.query(
        `INSERT INTO chat_agreements(conversation_id,business_id,helper_id,title,body_text,version,token,status,required_before_schedule,shared_by,client_request_id)
          VALUES($1,$2,$3,$4,$5,1,$6,'shared',$7,$8,$9)
          ON CONFLICT(shared_by,client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING RETURNING *`,
        [conversationId,conv.business_id,conv.helper_id||userId,normalized.title,normalized.bodyText,stored,normalized.requiredBeforeSchedule,userId,clientRequestId]);
      agreement = rows[0];
      if (!agreement) {agreement = await readPrior();replayed = true;}
    }
    if (!agreement || String(agreement.conversation_id)!==String(conversationId) ||
      String(agreement.business_id)!==String(conv.business_id) ||
      String(agreement.helper_id)!==String(conv.helper_id||userId) ||
      agreement.guest_session_id!=null || agreement.attachment_key!=null ||
      agreement.version!==1 || agreement.status!=='shared' || agreement.superseded_at!=null ||
      agreement.title!==normalized.title || agreement.body_text!==normalized.bodyText ||
      agreement.required_before_schedule!==normalized.requiredBeforeSchedule) throw conflict();
    const marker = buildAgreementMarker({id:agreement.id,status:agreement.status,version:agreement.version,title:agreement.title});
    const content = buildAgreementShareContent({marker,title:agreement.title,preface:req.body.preface});
    if (replayed) {
      const {rows:[prior]} = await client.query(
        'SELECT * FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE',
        [conversationId,clientRequestId]);
      if (!prior || String(prior.id)!==String(agreement.message_id) ||
        String(prior.sender_id)!==String(userId) || prior.message_type!=='text' ||
        prior.content!==content || prior.deleted_at!=null || prior.reply_to_message_id!=null ||
        (prior.attachments!=null && (!Array.isArray(prior.attachments)||prior.attachments.length))) throw conflict();
      try {await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,prior);}
      catch {throw conflict();}
      return {agreement,marker,message:{...prior,sender_name:senderName},replayed};
    }
    const {rows:[message]} = await insertAgreementArtifact(client,conversationId,userId,content,clientRequestId);
    if (!message) throw conflict();
    const {rows:[bound]} = await client.query(
      'UPDATE chat_agreements SET message_id=$1,updated_at=NOW() WHERE id=$2 RETURNING *',[String(message.id),agreement.id]);
    if (!bound || String(bound.message_id)!==String(message.id)) throw conflict();
    await client.query('UPDATE conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1',[conversationId]);
    // Preserve the agreement's explicit customer/helper recipient set,
    // intersected with the existing live business-message ACL. Do not widen
    // a private agreement notice to every business member.
    const {recipientIds: permitted} = await resolveConversationRecipients({dbClient:client,conversationId,senderId:userId});
    const recipientIds = [conv.customer_id,conv.helper_id].filter(id=>permitted.includes(id));
    await enqueueConversationMessageNotifications({dbClient:client,conversationId,messageId:message.id,senderId:userId,senderName,body:content,actionUrl:`/messages/${conversationId}`,recipientIds});
    return {agreement:bound,marker,message:{...message,sender_name:senderName},replayed};
  },'chat_agreement_stage_share');
  if (!result.replayed) {
    socketService.broadcastToConversation(conversationId,'message:new',{conversationId,message:result.message});
    socketService.broadcastToConversation(conversationId,'profile_chat:new_message',{conversationId,message:result.message,senderName});
    try {await mirrorLegacyMessage?.({legacyConversationId:conversationId,businessId:result.agreement.business_id,message:result.message,senderName});}
    catch(err){logger.warn('[chatAgreements] business mirror failed',{error:err.message});}
  }
  return res.status(result.replayed?200:201).json({agreement:toPublicAgreementCard(result.agreement),message:result.message,marker:result.marker,idempotent:result.replayed});
}

exports.shareAgreement = async (req, res, next) => {
  let uploadedKey = null;
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');

    const conversationId = req.body.conversationId || req.body.conversation_id || null;
    const guestSessionId = req.body.guestSessionId || req.body.guest_session_id || null;
    const businessId = req.body.businessId || req.body.business_id || null;
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return bad(res, 400, 'clientRequestId must be a valid UUID', 'validation_failed');
    }

    const access = await assertProviderCanShare(userId, {
      conversationId,
      guestSessionId,
      businessId,
      helperId: req.body.helperId || userId,
    });
    if (!access.ok) return bad(res, access.status || 403, access.error, 'forbidden');

    const normalized = normalizeAgreementPayload({
      ...req.body,
      hasFile: Boolean(req.file),
      attachment_key: req.body.attachment_key || req.body.attachmentKey,
    });
    if (normalized.error) return bad(res, 400, normalized.error, 'validation_failed');

    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES && conversationId) {
      if (!clientRequestId || guestSessionId) return bad(res,400,'A conversation agreement requires an exact request ID','validation_failed');
      if (req.file || ['attachment_key','attachmentKey','attachment_name','attachmentName','attachment_mime','attachmentMime','attachment_size','attachmentSize'].some(key=>req.body[key]!=null))
        return bad(res,503,'Agreement attachment staging is not ready','agreement_attachment_stage_unavailable');
      return await shareTextAgreementToConversation(req,res,{conversationId,requestedBusinessId:businessId,clientRequestId,normalized});
    }

    let agreement = null;
    let replayed = false;
    if (clientRequestId) {
      const existing = await pool.query(
        'SELECT * FROM chat_agreements WHERE shared_by = $1 AND client_request_id = $2',
        [userId, clientRequestId],
      );
      agreement = existing.rows[0] || null;
      replayed = Boolean(agreement);
    }

    let attachmentKey = agreement?.attachment_key || req.body.attachment_key || req.body.attachmentKey || null;
    let attachmentName = req.body.attachment_name || req.body.attachmentName || null;
    let attachmentMime = req.body.attachment_mime || req.body.attachmentMime || null;
    let attachmentSize = req.body.attachment_size || req.body.attachmentSize || null;

    const uploadFolder = scopedUploadFolder('chat-agreements', {
      conversationId: access.conversationId || conversationId,
      guestSessionId: access.guestSessionId || guestSessionId,
      businessId: access.businessId || businessId,
      userId,
    });

    if (req.file && !agreement) {
      if (!ALLOWED_AGREEMENT_MIMES.has(req.file.mimetype)) {
        return bad(res, 400, 'File type not allowed for agreements', 'invalid_file_type');
      }
      uploadedKey = await uploadFile(req.file.buffer, uploadFolder, req.file.originalname, req.file.mimetype);
      if (!uploadedKey) return bad(res, 503, 'File storage unavailable', 'storage_unavailable');
      attachmentKey = uploadedKey;
      attachmentName = req.file.originalname;
      attachmentMime = req.file.mimetype;
      attachmentSize = req.file.size;
    }

    // No file uploaded in this request but a caller-supplied attachment key is
    // present: only honor it when it was minted for this conversation scope.
    if (!agreement && !req.file && attachmentKey) {
      const scopedKey = scopedAttachmentKey(attachmentKey, uploadFolder);
      if (!scopedKey) {
        return bad(res, 400, 'attachment_key was not issued for this conversation', 'attachment_key_not_issued_here');
      }
      attachmentKey = scopedKey;
    }

    const senderName = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Provider';
    if (!agreement) {
      const { stored: storedToken } = issueBearerToken(); // D-2861: hash at rest, never shown
      const { rows } = await pool.query(
        `INSERT INTO chat_agreements (
           conversation_id, guest_session_id, business_id, helper_id,
           title, body_text, version, token, status, required_before_schedule,
           attachment_key, attachment_name, attachment_mime, attachment_size, shared_by,
           client_request_id
         ) VALUES ($1,$2,$3,$4,$5,$6,1,$7,'shared',$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (shared_by, client_request_id)
         WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING *`,
        [
          access.conversationId || null,
          access.guestSessionId || null,
          access.businessId || null,
          access.helperId || userId,
          normalized.title,
          normalized.bodyText,
          storedToken,
          normalized.requiredBeforeSchedule,
          attachmentKey,
          attachmentName,
          attachmentMime,
          attachmentSize,
          userId,
          clientRequestId,
        ],
      );
      agreement = rows[0] || null;
      if (!agreement && clientRequestId) {
        const replay = await pool.query(
          'SELECT * FROM chat_agreements WHERE shared_by = $1 AND client_request_id = $2',
          [userId, clientRequestId],
        );
        agreement = replay.rows[0] || null;
        replayed = true;
      }
    }
    if (uploadedKey) {
      if (agreement?.attachment_key === uploadedKey) {
        // The new agreement row now owns the object.
        uploadedKey = null;
      } else if (agreement) {
        // A concurrent idempotent replay won the insert; this upload was not
        // referenced and must not remain as an orphan.
        await deleteFile(uploadedKey).catch(() => {});
        uploadedKey = null;
      }
    }
    if (!agreement) throw new Error('Failed to create agreement');
    const marker = buildAgreementMarker({
      id: agreement.id,
      status: agreement.status,
      version: agreement.version,
      title: agreement.title,
    });
    const content = buildAgreementShareContent({
      marker,
      title: agreement.title,
      preface: req.body.preface,
    });
      const messageContext = replayed
      ? {
        conversationId: agreement.conversation_id,
        guestSessionId: agreement.guest_session_id,
        helperId: agreement.helper_id,
        businessId: agreement.business_id,
        recipientIds: [access.conv?.customer_id, access.conv?.helper_id],
      }
      : access;
    const message = await postAgreementMessage(messageContext, content, senderName, userId, clientRequestId);
    if (message) {
      await pool.query('UPDATE chat_agreements SET message_id = $1, updated_at = NOW() WHERE id = $2', [
        String(message.id),
        agreement.id,
      ]);
    }

    logger.info('[chatAgreements] shared', { agreement: redactAgreementForLog(agreement) });
    return res.status(replayed ? 200 : 201).json({
      agreement: toPublicAgreementCard(agreement),
      message,
      marker,
      idempotent: replayed,
    });
  } catch (err) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    next(err);
  }
};

exports.getAgreement = async (req, res, next) => {
  try {
    const row = await loadAgreement(req.params.id);
    if (!row) return bad(res, 404, 'Agreement not found', 'not_found');
    const access = await assertCanViewAgreement(req, row);
    if (!access.ok) return bad(res, 403, 'Not allowed to view this agreement', 'forbidden');
    const card = toPublicAgreementCard(row);
    // Review P1-163: chat agreements and the job records room are separate
    // systems; point job-thread parties at the signed records-room agreement.
    const jobId = access.conv?.job_id;
    if (jobId && req.user?.id) {
      const { rows: [wa] } = await pool.query(
        `SELECT id FROM work_agreements
          WHERE job_id = $1 AND (helper_id = $2 OR customer_id = $2)
          ORDER BY created_at DESC LIMIT 1`,
        [jobId, req.user.id]
      );
      card.jobId = jobId;
      card.recordsRoomAgreementId = wa?.id || null;
    }
    return res.json(card);
  } catch (err) {
    next(err);
  }
};

exports.downloadAgreement = async (req, res, next) => {
  try {
    const row = await loadAgreement(req.params.id);
    if (!row) return bad(res, 404, 'Agreement not found', 'not_found');
    const access = await assertCanViewAgreement(req, row);
    if (!access.ok) return bad(res, 403, 'Not allowed to download', 'forbidden');
    if (!row.attachment_key) return bad(res, 404, 'No attachment on this agreement', 'no_attachment');
    const url = await getSignedDownloadUrl(row.attachment_key, 600);
    if (!url) return bad(res, 503, 'Download unavailable', 'storage_unavailable');
    return res.json({
      url,
      name: row.attachment_name,
      mimeType: row.attachment_mime,
      size: row.attachment_size,
      expiresIn: 600,
    });
  } catch (err) {
    next(err);
  }
};

exports.respondAgreement = async (req, res, next) => {
  try {
    const action = String(req.body?.action || req.body?.response || '').toLowerCase();
    if (!RESPOND_ACTIONS.has(action)) {
      return bad(res, 400, 'action must be acknowledge, accept, or decline', 'validation_failed');
    }
    const row = await loadAgreement(req.params.id);
    if (!row) return bad(res, 404, 'Agreement not found', 'not_found');

    const gate = canRespondToAgreement(row, action);
    if (!gate.ok) return bad(res, 409, `Cannot respond: ${gate.reason}`, gate.reason);

    const userId = req.user?.id;
    let guest = await resolveGuestFromRequest(req);
    const token = String(req.body?.token || req.query?.token || '').trim();

    let allowed = false;
    if (matchesBearerToken(token, row.token)) allowed = true; // legacy marker dual-read (D-2861)
    if (userId && row.conversation_id) {
      const conv = await assertConversationParticipant(userId, row.conversation_id, { writable: true });
      if (conv && isCustomerOnConversation(userId, conv)) allowed = true;
    }
    if (guest && row.guest_session_id && String(guest.id) === String(row.guest_session_id)) {
      allowed = true;
    }
    if (!allowed) {
      if (!userId && !guest) {
        return bad(res, 401, 'Sign in or verify as guest to respond', 'verify_required');
      }
      return bad(res, 403, 'Not allowed to respond to this agreement', 'forbidden');
    }

    // acknowledge is allowed from shared, or as a changed response after a
    // decline; accept/decline from shared or acknowledged
    if (action === 'acknowledge' && row.status !== 'shared' && row.status !== 'declined') {
      return bad(res, 409, 'Already responded', 'invalid_status');
    }

    const nextStatus =
      action === 'acknowledge' ? 'acknowledged' : action === 'accept' ? 'accepted' : 'declined';
    const note = String(req.body?.reason || req.body?.note || '').trim().slice(0, 1000) || null;

    const { rows } = await pool.query(
      `UPDATE chat_agreements
          SET status = $1, decline_reason = CASE WHEN $1 = 'declined' THEN $2 ELSE NULL END,
              updated_at = NOW()
        WHERE id = $3 RETURNING *`,
      [nextStatus, note, row.id],
    );
    const updated = rows[0];

    const actorName = userId
      ? `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Customer'
      : guest?.guest_name || 'Guest';
    const actorEmail = userId ? req.user.email : guest?.guest_email || null;

    await pool.query(
      `INSERT INTO chat_agreement_responses (
         agreement_id, action, actor_user_id, actor_guest_session_id,
         actor_name, actor_email, ip_hash, user_agent, note
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        updated.id,
        action,
        userId || null,
        guest?.id || null,
        actorName,
        actorEmail,
        hashIp(req.ip),
        String(req.headers['user-agent'] || '').slice(0, 500) || null,
        note,
      ],
    );

    const marker = buildAgreementMarker({
      id: updated.id,
      status: updated.status,
      version: updated.version,
      title: updated.title,
    });
    const statusContent = `Agreement ${nextStatus}: ${updated.title}\n${marker}`;

    if (updated.conversation_id && userId) {
      await postConversationMessage({
        conversationId: updated.conversation_id,
        senderId: userId,
        content: statusContent,
        senderName: actorName,
        businessId: updated.business_id,
        recipientIds: [updated.customer_id, updated.helper_id],
      });
    } else if (updated.guest_session_id) {
      await postGuestMessage({
        guestSessionId: updated.guest_session_id,
        senderName: actorName,
        content: statusContent,
        helperId: updated.helper_id,
        senderType: userId ? 'helper' : 'guest',
      });
    }

    // Socket fan-out for every acceptance path, including token-only
    // acceptance (no userId, no thread message possible since
    // messages.sender_id is NOT NULL).
    await emitAgreementStatusToThread({
      conversationId: updated.conversation_id,
      guestSessionId: updated.guest_session_id,
      helperId: updated.helper_id,
      customerId: updated.customer_id || null,
      content: statusContent,
      meta: {
        agreementId: String(updated.id),
        agreementStatus: nextStatus,
        agreementVersion: updated.version,
        title: updated.title,
      },
    });

    return res.json({
      agreement: toPublicAgreementCard(updated),
      evidence_recorded: true,
    });
  } catch (err) {
    next(err);
  }
};

exports.reviseAgreement = async (req, res, next) => {
  let uploadedKey = null;
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const parent = await loadAgreement(req.params.id);
    if (!parent) return bad(res, 404, 'Agreement not found', 'not_found');

    const access = await assertProviderCanShare(userId, {
      conversationId: parent.conversation_id,
      guestSessionId: parent.guest_session_id,
      businessId: parent.business_id,
      helperId: parent.helper_id,
    });
    if (!access.ok) return bad(res, access.status || 403, access.error, 'forbidden');

    // P2-10-F06: an accepted or acknowledged agreement is a settled record.
    // Revising it would silently revert the thread to 'shared' and re-block
    // scheduling (the gate treats accepted/acknowledged as clearing), with
    // only a re-share message as notice. Fail closed: share a new agreement
    // instead of mutating the settled one.
    const parentStatus = String(parent.status || '').toLowerCase();
    if (parent.superseded_at || parentStatus === 'superseded') {
      return bad(res, 409, 'This agreement was already superseded', 'already_superseded');
    }
    if (parentStatus === 'accepted' || parentStatus === 'acknowledged') {
      return bad(
        res,
        409,
        'This agreement has already been accepted and cannot be revised. Share a new agreement instead.',
        'agreement_locked',
      );
    }

    const normalized = normalizeAgreementPayload({
      title: req.body.title || parent.title,
      body_text: req.body.body_text || req.body.bodyText || req.body.terms || parent.body_text,
      required_before_schedule:
        req.body.required_before_schedule ??
        req.body.requiredBeforeSchedule ??
        parent.required_before_schedule,
      hasFile: Boolean(req.file),
      attachment_key: req.body.attachment_key || parent.attachment_key,
    });
    if (normalized.error) return bad(res, 400, normalized.error, 'validation_failed');

    let attachmentKey = parent.attachment_key;
    let attachmentName = parent.attachment_name;
    let attachmentMime = parent.attachment_mime;
    let attachmentSize = parent.attachment_size;

    const uploadFolder = scopedUploadFolder('chat-agreements', {
      conversationId: parent.conversation_id,
      guestSessionId: parent.guest_session_id,
      businessId: parent.business_id,
      userId: parent.helper_id,
    });

    if (req.file) {
      if (!ALLOWED_AGREEMENT_MIMES.has(req.file.mimetype)) {
        return bad(res, 400, 'File type not allowed for agreements', 'invalid_file_type');
      }
      uploadedKey = await uploadFile(req.file.buffer, uploadFolder, req.file.originalname, req.file.mimetype);
      if (!uploadedKey) return bad(res, 503, 'File storage unavailable', 'storage_unavailable');
      attachmentKey = uploadedKey;
      attachmentName = req.file.originalname;
      attachmentMime = req.file.mimetype;
      attachmentSize = req.file.size;
    }

    // No file uploaded in this request but a caller-supplied attachment key is
    // present: only honor it when it was minted for this conversation scope.
    // The parent's stored key is kept as-is (old unscoped keys keep working).
    if (!req.file) {
      const callerKey = req.body.attachment_key || req.body.attachmentKey || null;
      if (callerKey) {
        const scopedKey = scopedAttachmentKey(callerKey, uploadFolder);
        if (!scopedKey) {
          return bad(res, 400, 'attachment_key was not issued for this conversation', 'attachment_key_not_issued_here');
        }
        attachmentKey = scopedKey;
      }
    }

    await pool.query(
      `UPDATE chat_agreements
          SET status = 'superseded', superseded_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [parent.id],
    );

    const { stored: storedToken } = issueBearerToken(); // D-2861
    const version = (parseInt(parent.version, 10) || 1) + 1;
    const { rows } = await pool.query(
      `INSERT INTO chat_agreements (
         conversation_id, guest_session_id, business_id, helper_id,
         title, body_text, version, parent_agreement_id, token, status,
         required_before_schedule, attachment_key, attachment_name, attachment_mime,
         attachment_size, shared_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'shared',$10,$11,$12,$13,$14,$15)
       RETURNING *`,
      [
        parent.conversation_id,
        parent.guest_session_id,
        parent.business_id,
        parent.helper_id,
        normalized.title,
        normalized.bodyText,
        version,
        parent.id,
        storedToken,
        normalized.requiredBeforeSchedule,
        attachmentKey,
        attachmentName,
        attachmentMime,
        attachmentSize,
        userId,
      ],
    );
    const agreement = rows[0];
    // The new revision row now owns the uploaded attachment.
    uploadedKey = null;
    const reShare = req.body.reshare !== false && req.body.reShare !== false;
    let message = null;
    if (reShare) {
      const marker = buildAgreementMarker({
        id: agreement.id,
          status: agreement.status,
        version: agreement.version,
        title: agreement.title,
      });
      const content = buildAgreementShareContent({
        marker,
        title: agreement.title,
        preface: req.body.preface || `Updated agreement (v${version}): ${agreement.title}`,
      });
      const senderName = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Provider';
      message = await postAgreementMessage(
        {
          conversationId: parent.conversation_id,
          guestSessionId: parent.guest_session_id,
          helperId: parent.helper_id,
          customerId: access.customerId,
          recipientIds: [access.customerId, access.helperId],
        },
        content,
        senderName,
        userId,
      );
      if (message) {
        await pool.query('UPDATE chat_agreements SET message_id = $1, updated_at = NOW() WHERE id = $2', [
          String(message.id),
          agreement.id,
        ]);
      }
    }

    return res.status(201).json({
      agreement: toPublicAgreementCard(agreement),
      superseded_id: parent.id,
      message,
    });
  } catch (err) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    next(err);
  }
};

exports.checkScheduleAgreementGate = (args) =>
  require('../services/chatAgreements').checkScheduleAgreementGate(pool, args);
