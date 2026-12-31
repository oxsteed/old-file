'use strict';
const guestMessageEncryption = require('../security/guestProfileMessageEncryption');
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

const pool = require('../db');
const { isDeepStrictEqual } = require('node:util');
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
} = require('../services/chatThreadAccess');
const {
  CONFIRM_ACTIONS,
  ALLOWED_POP_MIMES,
  buildPopMarker,
  buildPopShareContent,
  normalizePopPayload,
  toPublicPopCard,
  redactPopForLog,
} = require('../services/chatProofOfPayment');
const { closePaymentRequestAsPaid } = require('../services/chatPaymentRequestExpiry');
const { mirrorLegacyMessage } = require('../services/businessConversationSync');
const { enqueueConversationMessageNotifications, resolveConversationRecipients } = require('../services/messageNotificationService');
const { withTransaction } = require('../utils/transaction');
const { sameChatId,bindChatPaymentQuote,chatPaymentPayeeMatches,chatQuoteMatchesPayment,CREDIT_PAY_METHOD } = require('../services/chatOxsteedCreditPayment');
const { PLATFORM_CURRENCY_MINOR_UNITS } = require('../utils/platformCurrencies');
const { canAccessBusinessThread } = require('../services/businessMemberScope');
const quotePolicy = require('../services/businessOwner/policyService');
const { isQuoteExpired } = require('../services/chatQuotes');
const { isImpersonatedRequest } = require('../middleware/rejectImpersonated');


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

function insertPopArtifact(client,conversationId,senderId,content,clientMessageId){
  return primaryMessageEncryption.insertMessage(client,'artifact',true,[conversationId,senderId,content,clientMessageId||null]);
}

async function postConversationMessage({ conversationId, senderId, content, senderName, businessId = null, clientMessageId, recipientIds = null }) {
  const { messageRow, replayed } = await withTransaction(pool, async (client) => {
    let messageRow;
    let replayed = false;
    const { rows } = await insertPopArtifact(client,conversationId,senderId,content,clientMessageId);
    messageRow = rows[0];
    replayed = !messageRow && Boolean(clientMessageId);
    if (!messageRow && clientMessageId) {
      const replay = await client.query(
      `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages WHERE conversation_id = $1 AND client_message_id = $2`,
      [conversationId, clientMessageId],
      );
      messageRow = replay.rows[0] ? primaryMessageEncryption.present(replay.rows[0], conversationId) : undefined;
    }
    if (!messageRow) throw new Error('Failed to create proof-of-payment chat message');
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
  }, 'chat_proof_of_payment_message');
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
    logger.warn('[chatProofOfPayment] business mirror failed', { error: err.message });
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
  if (!msg) throw new Error('Failed to create proof-of-payment guest message');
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
    logger.warn('[chatPop] guest socket emit failed', { error: e.message });
  }
  return msg;
}

async function loadPop(id) {
  const { rows } = await pool.query('SELECT * FROM chat_proof_of_payments WHERE id = $1', [id]);
  return rows[0] || null;
}

async function assertCanViewPop(req, pop) {
  const userId = req.user?.id;
  const guest = await resolveGuestFromRequest(req);
  if (userId && pop.conversation_id) {
    const conv = await assertConversationParticipant(userId, pop.conversation_id);
    if (conv) return { ok: true, role: isProviderOnConversation(userId, conv) ? 'provider' : 'customer', conv };
  }
  if (userId && pop.guest_session_id) {
    const g = await assertGuestInquiryAccess(userId, pop.guest_session_id);
    if (g) return { ok: true, role: 'provider', guestInquiry: g };
  }
  if (userId && pop.business_id) {
    const biz = await assertBusinessAccess(userId, pop.business_id);
    if (biz) return { ok: true, role: 'provider' };
  }
  if (userId && pop.helper_id && String(pop.helper_id) === String(userId)) {
    return { ok: true, role: 'provider' };
  }
  if (userId && pop.submitted_by && String(pop.submitted_by) === String(userId)) {
    return { ok: true, role: 'submitter' };
  }
  if (guest && pop.guest_session_id && String(guest.id) === String(pop.guest_session_id)) {
    return { ok: true, role: 'guest', guest };
  }
  return { ok: false };
}

// A manual proof is an unverified submitted claim, never a Credit ledger
// receipt or a settlement. Keep that claim and its primary chat artifact
// together in the staged conversation lane; do not alter payment state.
async function stageConversationPop(req,res,{conversationId,clientRequestId,normalized}) {
  const userId=req.user.id;
  const senderName=[req.user.first_name,req.user.last_name].filter(Boolean).join(' ')||'Member';
  if(!clientRequestId)return bad(res,400,'Proof request ID is required','validation_failed');
  if(PLATFORM_CURRENCY_MINOR_UNITS[normalized.currency]!==2||String(req.body.currency||'USD').trim().toUpperCase()!==normalized.currency)return bad(res,400,'Unsupported evidence currency','invalid_currency');
  if(String(normalized.paymentMethod||'').trim().toLowerCase()===CREDIT_PAY_METHOD||
    ['credit_txn_id','creditTxnId','confirmed_by','confirmedBy','confirmed_at','status','paid_pop_id','refund_credit_txn_id'].some(key=>req.body[key]!=null))
    return bad(res,400,'Manual proof cannot claim verified platform settlement','manual_proof_only');
  if(typeof req.body.preface==='string'&&/\[pop:/i.test(req.body.preface))
    return bad(res,400,'Proof preface contains a reserved marker','validation_failed');
  const denied=()=>Object.assign(new Error('Proof access denied'),{status:403,statusCode:403,code:'forbidden'});
  const conflict=()=>Object.assign(new Error('Proof request conflicts with an existing record'),{status:409,statusCode:409,code:'pop_request_conflict'});
  const result=await withTransaction(pool,async client=>{
    const {rows:[actor]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[userId]);
    if(!actor)throw denied();
    // Match the existing money-path ordering: request before conversation.
    const paymentRequest=normalized.paymentRequestId?(await client.query(
      'SELECT *,expires_at>NOW() AS unexpired FROM chat_payment_requests WHERE id::text=$1 FOR UPDATE',[normalized.paymentRequestId])).rows[0]:null;
    const {rows:[conv]}=await client.query(
      `SELECT c.id,c.customer_id,c.helper_id,c.business_id,c.status,c.archived_at FROM conversations c
        WHERE c.id=$1 AND ${conversationParticipantSql('$2',{action:'reply'})} FOR UPDATE OF c`,[conversationId,userId]);
    if(!conv||!conv.customer_id||conv.archived_at||['archived','blocked'].includes(conv.status))throw denied();
    const requestedBusiness=req.body.businessId??req.body.business_id??null;
    const requestedHelper=req.body.helperId??req.body.helper_id??null;
    if((requestedBusiness!=null&&!sameChatId(requestedBusiness,conv.business_id))||
      (requestedHelper!=null&&!sameChatId(requestedHelper,conv.helper_id)))throw denied();
    const {rows:[customer]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[conv.customer_id]);
    if(!customer)throw denied();
    if(normalized.paymentRequestId&&!paymentRequest)return {error:[404,'Payment request not found','not_found']};

    if(conv.business_id!=null){
      const {rows:[business]}=await client.query('SELECT user_id FROM businesses WHERE id=$1 AND is_active=TRUE FOR SHARE NOWAIT',[conv.business_id]);
      if(!business)throw denied();
      const currentBusinessOwner=business.user_id;
      const pinMember=async memberId=>{
        const {rows:[member]}=await client.query(
          `SELECT member_id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
            AND (access_valid_until IS NULL OR access_valid_until>statement_timestamp())
            AND (expires_at IS NULL OR expires_at>statement_timestamp()) FOR SHARE NOWAIT`,[conv.business_id,memberId]);
        if(!member)throw denied();
      };
      const pins=[conv.helper_id,userId,paymentRequest?.requested_by].filter(memberId=>memberId!=null&&
        !sameChatId(memberId,currentBusinessOwner)&&!sameChatId(memberId,conv.customer_id));
      for(const memberId of [...new Set(pins)].sort())await pinMember(memberId);
    }
    if(conv.helper_id){
      const {rows:[helper]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[conv.helper_id]);
      if(!helper)throw denied();
    }else if(!conv.business_id)throw denied();
    if(paymentRequest){
      if(!sameChatId(paymentRequest.conversation_id,conversationId)||paymentRequest.guest_session_id!=null||
        !chatPaymentPayeeMatches(paymentRequest,conv)||!sameChatId(userId,conv.customer_id))throw denied();
      // An inconsistent or revoked requester is not authoritative simply
      // because its row says open. This is only evidence linkage.
      if(sameChatId(paymentRequest.requested_by,conv.customer_id)||
        (conv.business_id!=null?!await canAccessBusinessThread(paymentRequest.requested_by,conv.business_id,{
          assignedHelperId:conv.helper_id,action:'reply',client,fresh:true
        }):!sameChatId(paymentRequest.requested_by,conv.helper_id)))throw denied();
      const {rows:[requester]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[paymentRequest.requested_by]);
      if(!requester)throw denied();
      if(paymentRequest.status!=='open'||paymentRequest.paid_pop_id!=null||paymentRequest.paid_at!=null||paymentRequest.credit_txn_id!=null)
        return {error:[409,'Payment request is no longer open','invalid_status']};
      if(paymentRequest.unexpired!==true)return {error:[410,'Payment request has expired or is unavailable','payment_request_expired']};
      if(Number(paymentRequest.amount_cents)!==normalized.amountCents)return {error:[409,'Amount does not match the payment request','amount_mismatch']};
      if(paymentRequest.currency!==normalized.currency)return {error:[409,'Currency does not match the payment request','currency_mismatch']};
    }
    // Pure reference checks only, not payment approval or ledger posting.
    const quoteRef=bindChatPaymentQuote(normalized,paymentRequest);
    if(!quoteRef)return {error:[409,'Quote does not match the payment request','quote_thread_mismatch']};
    const {quoteKind,quoteId}=quoteRef;
    if(quoteKind){
      const {rows:[quote]}=quoteKind==='business'
        ?await client.query('SELECT * FROM business_quotes WHERE id::text=$1 FOR SHARE NOWAIT',[quoteId])
        :await client.query('SELECT * FROM helper_quotes WHERE id::text=$1 FOR SHARE NOWAIT',[quoteId]);
      if(!chatQuoteMatchesPayment(quote,{quoteKind,quoteId,conversationId,guestSessionId:null,businessId:conv.business_id,helperId:conv.helper_id})||
        (quote.client_user_id!=null&&!sameChatId(quote.client_user_id,conv.customer_id)))
        return {error:[409,'Quote does not match this conversation','quote_thread_mismatch']};
      if(quote.currency_code!==normalized.currency)return {error:[409,'Quote currency does not match this proof','quote_currency_unverified']};
      // Evidence can report an erroneous or historic payment. It does not
      // authorize a new charge; do not infer payability/balance here.
    }
    if(normalized.bookingRequestId){
      const {rows:[booking]}=await client.query('SELECT * FROM booking_requests WHERE id::text=$1 FOR SHARE NOWAIT',[normalized.bookingRequestId]);
      if(!booking||!sameChatId(booking.conversation_id,conversationId)||booking.guest_session_id!=null||
        !sameChatId(booking.business_id,conv.business_id)||!sameChatId(booking.helper_id,conv.helper_id)||
        !sameChatId(booking.customer_id,conv.customer_id))throw denied();
    }
    const priorPop=async()=>(await client.query(
      'SELECT *,paid_on::text AS paid_on_text FROM chat_proof_of_payments WHERE submitted_by=$1 AND client_request_id=$2 FOR UPDATE',[userId,clientRequestId])).rows[0];
    let pop=await priorPop(),replayed=Boolean(pop);
    if(!pop){
      const {rows}=await client.query(
        `INSERT INTO chat_proof_of_payments(conversation_id,business_id,helper_id,quote_kind,quote_id,booking_request_id,
          amount_cents,currency,payment_method,transaction_id,paid_on,notes,submitted_by,submitted_by_guest,status,client_request_id,payment_request_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,FALSE,'submitted',$14,$15)
          ON CONFLICT DO NOTHING RETURNING *,paid_on::text AS paid_on_text`,
        [conversationId,conv.business_id,conv.helper_id,quoteKind,quoteId,normalized.bookingRequestId,
         normalized.amountCents,normalized.currency,normalized.paymentMethod,normalized.transactionId,normalized.paidOn,normalized.notes,userId,clientRequestId,paymentRequest?.id||null]);
      pop=rows[0];
      if(!pop){pop=await priorPop();replayed=true;}
    }
    if(!pop||!sameChatId(pop.conversation_id,conversationId)||pop.guest_session_id!=null||
      !sameChatId(pop.business_id,conv.business_id)||!sameChatId(pop.helper_id,conv.helper_id)||
      !sameChatId(pop.submitted_by,userId)||pop.submitted_by_guest!==false||
      !sameChatId(pop.quote_kind,quoteKind)||!sameChatId(pop.quote_id,quoteId)||
      !sameChatId(pop.booking_request_id,normalized.bookingRequestId)||!sameChatId(pop.payment_request_id,paymentRequest?.id)||
      pop.status!=='submitted'||pop.confirmed_by!=null||pop.confirmed_at!=null||pop.credit_txn_id!=null||
      pop.attachment_key!=null||pop.attachment_name!=null||pop.attachment_mime!=null||pop.attachment_size!=null||
      Number(pop.amount_cents)!==normalized.amountCents||pop.currency!==normalized.currency||
      pop.payment_method!==normalized.paymentMethod||pop.transaction_id!==normalized.transactionId||
      pop.paid_on_text!==normalized.paidOn||pop.notes!==normalized.notes)throw conflict();
    const marker=buildPopMarker({id:pop.id,status:pop.status,amountCents:pop.amount_cents,paymentMethod:pop.payment_method,
      transactionId:pop.transaction_id,paidOn:pop.paid_on,quoteKind:pop.quote_kind,quoteId:pop.quote_id});
    // The old default dollar sign is misleading for non-USD evidence.
    // Preserve an explicit user preface and the USD display; label other
    // native cents explicitly without conversion.
    const preface=typeof req.body.preface==='string'&&req.body.preface.trim()?req.body.preface:
      pop.currency==='USD'?null:`Proof of payment: ${pop.currency} ${(Number(pop.amount_cents)/100).toFixed(2)}${pop.payment_method?' via '+pop.payment_method:''}`;
    const content=buildPopShareContent({marker,amountCents:pop.amount_cents,paymentMethod:pop.payment_method,preface});
    if(replayed){
      const {rows:[prior]}=await client.query('SELECT * FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE',[conversationId,clientRequestId]);
      if(!prior||!sameChatId(prior.id,pop.message_id)||!sameChatId(prior.sender_id,userId)||prior.message_type!=='text'||
        prior.content!==content||prior.deleted_at!=null||prior.reply_to_message_id!=null||
        (prior.attachments!=null&&(!Array.isArray(prior.attachments)||prior.attachments.length)))throw conflict();
      try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,prior);}catch{throw conflict();}
      return {pop,marker,message:{...prior,sender_name:senderName},replayed};
    }
    const {rows:[message]}=await insertPopArtifact(client,conversationId,userId,content,clientRequestId);
    if(!message)throw conflict();
    const {rows:[bound]}=await client.query('UPDATE chat_proof_of_payments SET message_id=$1,updated_at=NOW() WHERE id=$2 RETURNING *',[String(message.id),pop.id]);
    if(!bound||!sameChatId(bound.message_id,message.id)||bound.status!=='submitted'||bound.credit_txn_id!=null)throw conflict();
    await client.query('UPDATE conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1',[conversationId]);
    const {recipientIds:permitted}=await resolveConversationRecipients({dbClient:client,conversationId,senderId:userId});
    const recipientIds=[conv.customer_id,conv.helper_id].filter(id=>permitted.includes(id));
    await enqueueConversationMessageNotifications({dbClient:client,conversationId,messageId:message.id,senderId:userId,senderName,body:content,actionUrl:`/messages/${conversationId}`,recipientIds});
    return {pop:bound,marker,message:{...message,sender_name:senderName},replayed};
  },'chat_pop_stage_share');
  if(result.error)return bad(res,...result.error);
  if(!result.replayed){
    socketService.broadcastToConversation(conversationId,'message:new',{conversationId,message:result.message});
    socketService.broadcastToConversation(conversationId,'profile_chat:new_message',{conversationId,message:result.message,senderName});
    try{await mirrorLegacyMessage?.({legacyConversationId:conversationId,businessId:result.pop.business_id,message:result.message,senderName});}
    catch(err){logger.warn('[chatProofOfPayment] business mirror failed',{error:err.message});}
  }
  return res.status(result.replayed?200:201).json({pop:toPublicPopCard(result.pop),message:result.message,marker:result.marker,idempotent:result.replayed});
}

exports.sharePop = async (req, res, next) => {
  let uploadedKey = null;
  try {
    const userId = req.user?.id;
    const guest = await resolveGuestFromRequest(req);
    if (!userId && !guest) return bad(res, 401, 'Authentication required', 'auth_required');

    const conversationId = req.body.conversationId || req.body.conversation_id || null;
    const guestSessionId = req.body.guestSessionId || req.body.guest_session_id || null;
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return bad(res, 400, 'clientRequestId must be a valid UUID', 'validation_failed');
    }
    if (!conversationId && !guestSessionId) {
      return bad(res, 400, 'conversationId or guestSessionId required', 'validation_failed');
    }

    const normalized = normalizePopPayload({
      ...req.body,
      hasFile: Boolean(req.file),
      attachment_key: req.body.attachment_key || req.body.attachmentKey,
    });
    if (normalized.error) return bad(res, 400, normalized.error, 'validation_failed');
    if(primaryMessageEncryption.STAGE_PRIMARY_MESSAGES&&conversationId){
      if(!userId||guestSessionId)return bad(res,403,'Sign in to the exact conversation','forbidden');
      // Uploaded bytes and existing keys need authenticated object ownership,
      // unknown-ACK and cleanup semantics before this lane can be enabled.
      if(req.file||['attachment_key','attachmentKey','attachment_name','attachmentName','attachment_mime','attachmentMime','attachment_size','attachmentSize'].some(key=>req.body[key]!=null))
        return bad(res,503,'Proof attachment staging is not ready','pop_attachment_stage_unavailable');
      return await stageConversationPop(req,res,{conversationId,clientRequestId,normalized});
    }


    let helperId = null;
    let businessId = req.body.businessId || req.body.business_id || null;
    let conversationParticipants = null;
    let senderName = req.user
      ? `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Member'
      : guest?.guest_name || 'Guest';
    let convRecord = null;

    if (conversationId) {
      if (!userId) return bad(res, 401, 'Sign in to share on this conversation', 'auth_required');
      const conv = await assertConversationParticipant(userId, conversationId, { writable: true });
      if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');
      convRecord = conv;
      conversationParticipants = [conv.customer_id, conv.helper_id];
      helperId = conv.helper_id;
      businessId = businessId || conv.business_id;
    } else if (guestSessionId) {
      if (userId) {
        const guestInquiry = await assertGuestInquiryAccess(userId, guestSessionId);
        if (!guestInquiry) return bad(res, 403, 'Not allowed for this guest inquiry', 'forbidden');
        helperId = guestInquiry.helper_id;
        businessId = businessId || guestInquiry.business_id;
      } else if (guest && String(guest.id) === String(guestSessionId)) {
        helperId = guest.helper_id;
        businessId = businessId || guest.business_id;
      } else {
        return bad(res, 403, 'Guest session mismatch', 'forbidden');
      }
    }

    // Optional: link this proof to an open chat payment request. The request
    // is closed (open -> paid) when the provider confirms the proof, so the
    // guards here mirror the credit-pay path: the request must exist, belong
    // to this conversation/session, still be open, and match the amount.
    // The provider cannot submit proof for their own request: the payer does.
    let linkedPaymentRequest = null;
    if (normalized.paymentRequestId) {
      const { rows: payReqRows } = await pool.query(
        'SELECT * FROM chat_payment_requests WHERE id = $1',
        [normalized.paymentRequestId]
      );
      linkedPaymentRequest = payReqRows[0] || null;
      if (!linkedPaymentRequest) {
        return bad(res, 404, 'Payment request not found', 'not_found');
      }
      const sameScope = conversationId
        ? String(linkedPaymentRequest.conversation_id) === String(conversationId)
        : String(linkedPaymentRequest.guest_session_id) === String(guestSessionId);
      if (!sameScope) {
        return bad(res, 403, 'Payment request does not belong to this conversation', 'forbidden');
      }
      if (linkedPaymentRequest.status !== 'open') {
        return bad(res, 409, 'Payment request is no longer open', 'invalid_status');
      }
      if (Number(linkedPaymentRequest.amount_cents) !== Number(normalized.amountCents)) {
        return bad(res, 409, 'Amount does not match the payment request', 'amount_mismatch');
      }
      if (conversationId && userId && convRecord && isProviderOnConversation(userId, convRecord)) {
        return bad(res, 403, 'Only the payer can submit proof of payment', 'provider_only');
      }
    }

    let pop = null;
    let replayed = false;
    if (clientRequestId) {
      const existing = userId
        ? await pool.query(
          'SELECT * FROM chat_proof_of_payments WHERE submitted_by = $1 AND client_request_id = $2',
          [userId, clientRequestId],
        )
        : await pool.query(
          `SELECT * FROM chat_proof_of_payments
            WHERE submitted_by IS NULL AND guest_session_id = $1 AND client_request_id = $2`,
          [guestSessionId, clientRequestId],
        );
      pop = existing.rows[0] || null;
      replayed = Boolean(pop);
    }

    let attachmentKey = req.body.attachment_key || req.body.attachmentKey || null;
    let attachmentName = req.body.attachment_name || req.body.attachmentName || null;
    let attachmentMime = req.body.attachment_mime || req.body.attachmentMime || null;
    let attachmentSize = req.body.attachment_size || req.body.attachmentSize || null;

    const uploadFolder = scopedUploadFolder('chat-pop', { conversationId, guestSessionId });

    if (req.file && !pop) {
      if (!ALLOWED_POP_MIMES.has(req.file.mimetype)) {
        return bad(res, 400, 'File type not allowed for proof of payment', 'invalid_file_type');
      }
      uploadedKey = await uploadFile(req.file.buffer, uploadFolder, req.file.originalname, req.file.mimetype);
      if (uploadedKey) {
        attachmentKey = uploadedKey;
        attachmentName = req.file.originalname;
        attachmentMime = req.file.mimetype;
        attachmentSize = req.file.size;
      } else {
        return bad(res, 503, 'File storage unavailable', 'storage_unavailable');
      }
    }

    // No file uploaded in this request but a caller-supplied attachment key is
    // present: only honor it when it was minted for this conversation scope.
    if (!pop && !req.file && attachmentKey) {
      const scopedKey = scopedAttachmentKey(attachmentKey, uploadFolder);
      if (!scopedKey) {
        return bad(res, 400, 'attachment_key was not issued for this conversation', 'attachment_key_not_issued_here');
      }
      attachmentKey = scopedKey;
    }

    if (!pop) {
      const { rows } = await pool.query(
        `INSERT INTO chat_proof_of_payments (
           conversation_id, guest_session_id, business_id, helper_id,
           quote_kind, quote_id, booking_request_id,
           amount_cents, currency, payment_method, transaction_id, paid_on, notes,
           attachment_key, attachment_name, attachment_mime, attachment_size,
           submitted_by, submitted_by_guest, status, client_request_id,
           payment_request_id
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'submitted',$20,$21
         )
         ON CONFLICT DO NOTHING
         RETURNING *`,
        [
          conversationId,
          guestSessionId,
          businessId,
          helperId || null,
          normalized.quoteKind,
          normalized.quoteId,
          normalized.bookingRequestId,
          normalized.amountCents,
          normalized.currency,
          normalized.paymentMethod,
          normalized.transactionId,
          normalized.paidOn,
          normalized.notes,
          attachmentKey,
          attachmentName,
          attachmentMime,
          attachmentSize,
          userId || null,
          Boolean(guest && !userId),
          clientRequestId,
          linkedPaymentRequest ? linkedPaymentRequest.id : null,
        ],
      );
      pop = rows[0] || null;
      if (!pop && clientRequestId) {
        const replay = userId
          ? await pool.query(
            'SELECT * FROM chat_proof_of_payments WHERE submitted_by = $1 AND client_request_id = $2',
            [userId, clientRequestId],
          )
          : await pool.query(
            `SELECT * FROM chat_proof_of_payments
              WHERE submitted_by IS NULL AND guest_session_id = $1 AND client_request_id = $2`,
            [guestSessionId, clientRequestId],
          );
        pop = replay.rows[0] || null;
        replayed = true;
      }
    }
    if (uploadedKey) {
      if (pop?.attachment_key === uploadedKey) {
        // The proof row now owns the object.
        uploadedKey = null;
      } else if (pop) {
        // An idempotent replay already owns the request; discard this unused
        // upload rather than leaving an object with no database reference.
        await deleteFile(uploadedKey).catch(() => {});
        uploadedKey = null;
      }
    }
    if (!pop) throw new Error('Failed to create proof of payment');
    const marker = buildPopMarker({
      id: pop.id,
      status: pop.status,
      amountCents: pop.amount_cents,
      paymentMethod: pop.payment_method,
      transactionId: pop.transaction_id,
      paidOn: pop.paid_on,
      quoteKind: pop.quote_kind,
      quoteId: pop.quote_id,
    });
    const content = buildPopShareContent({
      marker,
      amountCents: pop.amount_cents,
      paymentMethod: pop.payment_method,
      preface: req.body.preface,
    });

    let message = null;
    const messageConversationId = replayed ? pop.conversation_id : conversationId;
    const messageGuestSessionId = replayed ? pop.guest_session_id : guestSessionId;
    const messageHelperId = replayed ? pop.helper_id : helperId;
    if (messageConversationId) {
      message = await postConversationMessage({
        conversationId: messageConversationId,
        senderId: userId,
        content,
        senderName,
        businessId: replayed ? pop.business_id : businessId,
        clientMessageId: clientRequestId,
        recipientIds: conversationParticipants || [pop.customer_id, pop.helper_id],
      });
      await pool.query('UPDATE chat_proof_of_payments SET message_id = $1, updated_at = NOW() WHERE id = $2', [
        String(message.id),
        pop.id,
      ]);
    } else if (messageGuestSessionId) {
      const senderType = pop.submitted_by_guest ? 'guest' : userId ? 'helper' : 'guest';
      message = await postGuestMessage({
        guestSessionId: messageGuestSessionId,
        senderName,
        content,
        helperId: messageHelperId,
        senderType,
        clientMessageId: clientRequestId,
      });
      await pool.query('UPDATE chat_proof_of_payments SET message_id = $1, updated_at = NOW() WHERE id = $2', [
        String(message.id),
        pop.id,
      ]);
    }

    logger.info('[chatPop] shared', { pop: redactPopForLog(pop) });
    return res.status(replayed ? 200 : 201).json({
      pop: toPublicPopCard(pop),
      message,
      marker,
      idempotent: replayed,
    });
  } catch (err) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    next(err);
  }
};

exports.getPop = async (req, res, next) => {
  try {
    const pop = await loadPop(req.params.id);
    if (!pop) return bad(res, 404, 'Proof of payment not found', 'not_found');
    const access = await assertCanViewPop(req, pop);
    if (!access.ok) return bad(res, 403, 'Not allowed to view this proof of payment', 'forbidden');
    return res.json(toPublicPopCard(pop));
  } catch (err) {
    next(err);
  }
};

exports.downloadPop = async (req, res, next) => {
  try {
    const pop = await loadPop(req.params.id);
    if (!pop) return bad(res, 404, 'Proof of payment not found', 'not_found');
    const access = await assertCanViewPop(req, pop);
    if (!access.ok) return bad(res, 403, 'Not allowed to download', 'forbidden');
    if (!pop.attachment_key) return bad(res, 404, 'No attachment on this proof of payment', 'no_attachment');
    const url = await getSignedDownloadUrl(pop.attachment_key, 600);
    if (!url) return bad(res, 503, 'Download unavailable', 'storage_unavailable');
    return res.json({
      url,
      name: pop.attachment_name,
      mimeType: pop.attachment_mime,
      size: pop.attachment_size,
      expiresIn: 600,
    });
  } catch (err) {
    next(err);
  }
};

// Stage-only confirmation records the existing off-platform acknowledgement.
// It cannot prove funds moved, write Credit/provider ledgers, or authorize
// quote/booking settlement. Fail closed on incomplete historical proof and
// ambiguous staff financial authority; no new ACL role is invented here.
function sameUntouchedFields(before,after,allowed){
  if(!after)return false;
  const keep=row=>Object.fromEntries(Object.entries(row).filter(([key])=>!allowed.includes(key)));
  return isDeepStrictEqual(keep(before),keep(after));
}

async function stageConfirmConversationPop(req,res,{initial,action}){
  const userId=req.user.id;
  if(isImpersonatedRequest(req))return bad(res,403,'Impersonated sessions cannot perform this action','impersonation_blocked');
  const denied=()=>Object.assign(new Error('Proof confirmation access denied'),{status:403,statusCode:403,code:'forbidden'});
  const conflict=(code='pop_confirmation_conflict')=>Object.assign(new Error('Proof cannot be confirmed in its current context'),{status:409,statusCode:409,code});
  const nextStatus=action==='confirm'?'confirmed':'rejected';
  const reason=action==='reject'?String(req.body?.reason||'').trim().slice(0,1000):null;
  if(reason&&/\[pop:/i.test(reason))return bad(res,400,'Proof reason contains a reserved marker','validation_failed');
  const displayName=[req.user.first_name,req.user.last_name].filter(Boolean).join(' ')||'Provider';
  const result=await withTransaction(pool,async client=>{
    const {rows:[actor]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[userId]);
    if(!actor)throw denied();
    const paymentRequest=initial.payment_request_id?(await client.query(
      'SELECT *,expires_at>clock_timestamp() AS unexpired FROM chat_payment_requests WHERE id=$1 FOR UPDATE',[initial.payment_request_id])).rows[0]:null;
    const {rows:[conv]}=await client.query(
      `SELECT c.id,c.customer_id,c.helper_id,c.business_id,c.status,c.archived_at FROM conversations c
        WHERE c.id=$1 AND ${conversationParticipantSql('$2',{action:'reply'})} FOR UPDATE OF c`,[initial.conversation_id,userId]);
    if(!conv||!conv.customer_id||sameChatId(conv.customer_id,userId)||
      conv.archived_at||['archived','blocked'].includes(conv.status))throw denied();
    const {rows:[pop]}=await client.query('SELECT * FROM chat_proof_of_payments WHERE id=$1 FOR UPDATE',[initial.id]);
    if(!pop||!sameChatId(pop.conversation_id,conv.id)||pop.guest_session_id!=null||
      !sameChatId(pop.business_id,conv.business_id)||!sameChatId(pop.helper_id,conv.helper_id)||
      !sameChatId(pop.payment_request_id,initial.payment_request_id)||
      !sameChatId(pop.submitted_by,conv.customer_id)||pop.submitted_by_guest!==false||
      sameChatId(pop.submitted_by,userId))throw denied();
    if(conv.business_id!=null){
      const {rows:[business]}=await client.query('SELECT user_id FROM businesses WHERE id=$1 AND is_active=TRUE FOR SHARE NOWAIT',[conv.business_id]);
      // Existing message permissions alone are not a reviewed permission
      // to mark a request paid; only the current business owner is proven.
      if(!business||!sameChatId(business.user_id,userId))throw denied();
      const pins=[conv.helper_id,paymentRequest?.requested_by].filter(id=>id!=null&&!sameChatId(id,business.user_id));
      for(const memberId of [...new Set(pins)].sort()){
        const {rows:[member]}=await client.query(
          `SELECT member_id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
            AND (access_valid_until IS NULL OR access_valid_until>statement_timestamp())
            AND (expires_at IS NULL OR expires_at>statement_timestamp()) FOR SHARE NOWAIT`,[conv.business_id,memberId]);
        if(!member)throw denied();
      }
    }else if(!sameChatId(conv.helper_id,userId))throw denied();
    for(const id of [...new Set([conv.customer_id,conv.helper_id,paymentRequest?.requested_by].filter(Boolean))].sort()){
      const {rows:[retained]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[id]);
      if(!retained)throw denied();
    }
    // Repeats/concurrent attempts retain the existing resolved response
    // (409), never another status message or closure. There is no durable
    // status-message link to authenticate a historical 200 replay.
    if(pop.status!=='submitted')throw conflict('invalid_status');
    if(pop.confirmed_by!=null||pop.confirmed_at!=null||pop.credit_txn_id!=null||
      pop.refund_credit_txn_id!=null||Number(pop.refunded_amount_cents||0)!==0||
      String(pop.payment_method||'').trim().toLowerCase()===CREDIT_PAY_METHOD||
      pop.attachment_key!=null||pop.attachment_name!=null||pop.attachment_mime!=null||pop.attachment_size!=null||
      !pop.client_request_id||!pop.message_id||PLATFORM_CURRENCY_MINOR_UNITS[pop.currency]!==2||
      !Number.isSafeInteger(Number(pop.amount_cents))||Number(pop.amount_cents)<0)throw conflict();
    if(pop.payment_request_id&&!paymentRequest)throw conflict('payment_request_changed');
    if(paymentRequest){
      if(!sameChatId(paymentRequest.conversation_id,conv.id)||paymentRequest.guest_session_id!=null||
        !chatPaymentPayeeMatches(paymentRequest,conv)||sameChatId(paymentRequest.requested_by,conv.customer_id)||
        (conv.business_id!=null?!await canAccessBusinessThread(paymentRequest.requested_by,conv.business_id,{
          assignedHelperId:conv.helper_id,action:'reply',client,fresh:true
        }):!sameChatId(paymentRequest.requested_by,conv.helper_id)))throw conflict('payment_request_changed');
      if(paymentRequest.status!=='open'||paymentRequest.paid_pop_id!=null||paymentRequest.paid_at!=null||
        paymentRequest.credit_txn_id!=null||paymentRequest.refund_credit_txn_id!=null||
        Number(paymentRequest.refunded_amount_cents||0)!==0)throw conflict('invalid_status');
      if(paymentRequest.unexpired!==true)throw conflict('payment_request_expired');
      if(Number(paymentRequest.amount_cents)!==Number(pop.amount_cents)||paymentRequest.currency!==pop.currency)
        throw conflict('payment_request_changed');
    }else if(action==='confirm'){
      // A standalone manual proof can be submitted or rejected, but the
      // staged confirmation has no authoritative request to close.
      throw conflict('manual_proof_request_required');
    }
    const quoteRef=bindChatPaymentQuote({quoteKind:pop.quote_kind,quoteId:pop.quote_id},paymentRequest);
    if(!quoteRef||!sameChatId(quoteRef.quoteKind,pop.quote_kind)||!sameChatId(quoteRef.quoteId,pop.quote_id))throw conflict('quote_thread_mismatch');
    if(quoteRef.quoteKind){
      const kind=quoteRef.quoteKind;
      const policy=action==='confirm'&&kind==='business'?await quotePolicy.lockQuotePolicy(client,conv.business_id):null;
      const {rows:[quote]}=kind==='business'
        ?await client.query('SELECT * FROM business_quotes WHERE id::text=$1 FOR SHARE NOWAIT',[quoteRef.quoteId])
        :await client.query('SELECT * FROM helper_quotes WHERE id::text=$1 FOR SHARE NOWAIT',[quoteRef.quoteId]);
      if(!chatQuoteMatchesPayment(quote,{...quoteRef,conversationId:conv.id,guestSessionId:null,businessId:conv.business_id,helperId:conv.helper_id})||
        (quote.client_user_id!=null&&!sameChatId(quote.client_user_id,conv.customer_id)))throw conflict('quote_thread_mismatch');
      if(quote.currency_code!==pop.currency)throw conflict('quote_currency_unverified');
      if(action==='confirm'){
        if(quote.superseded_at||isQuoteExpired(quote)||!['sent','approved','accepted'].includes(quote.status))throw conflict('quote_locked');
        const total=Number(quote.total_cents),paid=Number(quote.amount_paid_cents);
        if(!Number.isSafeInteger(total)||!Number.isSafeInteger(paid)||paid<0||paid+Number(pop.amount_cents)>total)
          throw conflict('quote_amount_mismatch');
        if(policy)await quotePolicy.assertQuoteAcceptanceAllowed(client,quote,{policy});
      }
    }
    if(pop.booking_request_id){
      const {rows:[booking]}=await client.query('SELECT * FROM booking_requests WHERE id=$1 FOR SHARE NOWAIT',[pop.booking_request_id]);
      if(!booking||!sameChatId(booking.conversation_id,conv.id)||booking.guest_session_id!=null||
        !sameChatId(booking.business_id,conv.business_id)||!sameChatId(booking.helper_id,conv.helper_id)||
        !sameChatId(booking.customer_id,conv.customer_id)||
        ((booking.quote_kind!=null||booking.quote_id!=null)&&
          (!sameChatId(booking.quote_kind,pop.quote_kind)||!sameChatId(booking.quote_id,pop.quote_id))))throw conflict('booking_scope_mismatch');
      if(action==='confirm'&&!['pending','counter_proposed','accepted','completed'].includes(booking.status))throw conflict('booking_scope_mismatch');
    }
    // The initial submission marker is part of the authenticated original;
    // keep its link unchanged. No status artifact is adopted on replay.
    const initialMarker=buildPopMarker({id:pop.id,status:pop.status,amountCents:pop.amount_cents,paymentMethod:pop.payment_method,
      transactionId:pop.transaction_id,paidOn:pop.paid_on,quoteKind:pop.quote_kind,quoteId:pop.quote_id});
    const {rows:[prior]}=await client.query('SELECT * FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE',[conv.id,pop.client_request_id]);
    if(!prior||!sameChatId(prior.id,pop.message_id)||!sameChatId(prior.sender_id,pop.submitted_by)||
      prior.message_type!=='text'||prior.deleted_at!=null||prior.reply_to_message_id!=null||
      (prior.attachments!=null&&(!Array.isArray(prior.attachments)||prior.attachments.length))||
      typeof prior.content!=='string'||!prior.content.endsWith('\n'+initialMarker)||(prior.content.match(/\[pop:/gi)||[]).length!==1)throw conflict();
    try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,prior);}catch{throw conflict();}
    // Existing close helper records only manual request state. It is a hard
    // transaction gate: zero rows or a substituted receipt means rollback
    // of the whole operation. Recheck DB wall-clock expiry rather than rely
    // solely on the helper's transaction-start NOW().
    if(action==='confirm'){
      const {rows:[expiry]}=await client.query('SELECT expires_at>clock_timestamp() AS unexpired FROM chat_payment_requests WHERE id=$1',[paymentRequest.id]);
      if(expiry?.unexpired!==true)throw conflict('payment_request_expired');
      const closed=await closePaymentRequestAsPaid(client,paymentRequest.id,{popId:pop.id});
      const {rows:[closedExpiry]}=await client.query('SELECT expires_at>clock_timestamp() AS unexpired FROM chat_payment_requests WHERE id=$1',[paymentRequest.id]);
      if(!closed||!sameChatId(closed.id,paymentRequest.id)||closed.status!=='paid'||!sameChatId(closed.paid_pop_id,pop.id)||
        closed.paid_at==null||closed.credit_txn_id!=null||closed.currency!==pop.currency||
        Number(closed.amount_cents)!==Number(pop.amount_cents)||!sameChatId(closed.conversation_id,conv.id)||
        !chatPaymentPayeeMatches(closed,conv)||!sameChatId(closed.quote_kind,pop.quote_kind)||!sameChatId(closed.quote_id,pop.quote_id)||
        closedExpiry?.unexpired!==true||!sameUntouchedFields(paymentRequest,closed,['status','paid_pop_id','paid_at','credit_txn_id','updated_at','unexpired']))throw conflict('payment_request_changed');
    }
    const {rows:[updated]}=await client.query(
      `UPDATE chat_proof_of_payments SET status=$1,confirmed_by=$2,confirmed_at=NOW(),reject_reason=$3,updated_at=NOW()
        WHERE id=$4 AND status='submitted' AND confirmed_by IS NULL AND confirmed_at IS NULL AND credit_txn_id IS NULL RETURNING *`,
      [nextStatus,userId,reason,pop.id]);
    if(!updated||updated.status!==nextStatus||!sameChatId(updated.confirmed_by,userId)||updated.confirmed_at==null||
      updated.reject_reason!==reason||!sameChatId(updated.message_id,pop.message_id)||updated.credit_txn_id!=null||
      !sameChatId(updated.payment_request_id,pop.payment_request_id)||updated.currency!==pop.currency||
      Number(updated.amount_cents)!==Number(pop.amount_cents)||
      !sameUntouchedFields(pop,updated,['status','confirmed_by','confirmed_at','reject_reason','updated_at']))throw conflict();
    const marker=buildPopMarker({id:updated.id,status:updated.status,amountCents:updated.amount_cents,paymentMethod:updated.payment_method,
      transactionId:updated.transaction_id,paidOn:updated.paid_on,quoteKind:updated.quote_kind,quoteId:updated.quote_id});
    const content=`Proof of payment ${nextStatus}${reason?`: ${reason}`:''}\n${marker}`;
    const {rows:[message]}=await insertPopArtifact(client,conv.id,userId,content,null);
    if(!message)throw conflict();
    await client.query('UPDATE conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1',[conv.id]);
    const {recipientIds:permitted}=await resolveConversationRecipients({dbClient:client,conversationId:conv.id,senderId:userId});
    const recipientIds=[conv.customer_id,conv.helper_id].filter(id=>permitted.includes(id));
    await enqueueConversationMessageNotifications({dbClient:client,conversationId:conv.id,messageId:message.id,senderId:userId,senderName:displayName,body:content,actionUrl:`/messages/${conv.id}`,recipientIds});
    return {pop:updated,message:{...message,sender_name:displayName}};
  },'chat_pop_stage_confirm');
  socketService.broadcastToConversation(result.pop.conversation_id,'message:new',{conversationId:result.pop.conversation_id,message:result.message});
  socketService.broadcastToConversation(result.pop.conversation_id,'profile_chat:new_message',{conversationId:result.pop.conversation_id,message:result.message,senderName:displayName});
  try{await mirrorLegacyMessage?.({legacyConversationId:result.pop.conversation_id,businessId:result.pop.business_id,message:result.message,senderName:displayName});}
  catch(err){logger.warn('[chatProofOfPayment] business mirror failed',{error:err.message});}
  return res.json({pop:toPublicPopCard(result.pop)});
}

exports.confirmPop = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');
    const action = String(req.body?.action || '').toLowerCase();
    if (!CONFIRM_ACTIONS.has(action)) {
      return bad(res, 400, 'action must be confirm or reject', 'validation_failed');
    }
    const pop = await loadPop(req.params.id);
    if (!pop) return bad(res, 404, 'Proof of payment not found', 'not_found');
    if(primaryMessageEncryption.STAGE_PRIMARY_MESSAGES&&pop.conversation_id)return await stageConfirmConversationPop(req,res,{initial:pop,action});
    if (pop.status !== 'submitted') {
      return bad(res, 409, 'Proof of payment already resolved', 'invalid_status');
    }

    let allowed = false;
    let conversationParticipants = null;
    if (pop.conversation_id) {
      const conv = await assertConversationParticipant(userId, pop.conversation_id, { writable: true });
      conversationParticipants = conv ? [conv.customer_id, conv.helper_id] : null;
      if (conv && isProviderOnConversation(userId, conv)) allowed = true;
      if (conv && conv.business_id) {
        const biz = await assertBusinessAccess(userId, conv.business_id);
        if (biz) allowed = true;
      }
    }
    if (pop.guest_session_id) {
      const g = await assertGuestInquiryAccess(userId, pop.guest_session_id);
      if (g) allowed = true;
    }
    if (pop.helper_id && String(pop.helper_id) === String(userId)) allowed = true;
    if (pop.business_id) {
      const biz = await assertBusinessAccess(userId, pop.business_id);
      if (biz) allowed = true;
    }
    if (!allowed) return bad(res, 403, 'Only the provider can confirm or reject', 'forbidden');

    const nextStatus = action === 'confirm' ? 'confirmed' : 'rejected';
    const reason = action === 'reject' ? String(req.body?.reason || '').trim().slice(0, 1000) : null;
    const { rows } = await pool.query(
      `UPDATE chat_proof_of_payments
          SET status = $1, confirmed_by = $2, confirmed_at = NOW(),
              reject_reason = $3, updated_at = NOW()
        WHERE id = $4 RETURNING *`,
      [nextStatus, userId, reason, pop.id],
    );
    const updated = rows[0];

    // Off-platform settlement: a confirmed proof closes the linked payment
    // request (open -> paid) with the same AND status='open' guard the
    // credit-pay path uses, so a POP confirm can never double-pay a request
    // the credit path already closed. A rejected proof leaves the request
    // open for the payer to retry. P2-10-F01: the shared close also enforces
    // the request TTL, so an expired request cannot settle here.
    if (action === 'confirm' && updated.payment_request_id) {
      await closePaymentRequestAsPaid(pool, updated.payment_request_id, {
        popId: updated.id,
      });
    }

    const marker = buildPopMarker({
      id: updated.id,
      status: updated.status,
      amountCents: updated.amount_cents,
      paymentMethod: updated.payment_method,
      transactionId: updated.transaction_id,
      paidOn: updated.paid_on,
      quoteKind: updated.quote_kind,
      quoteId: updated.quote_id,
    });
    const statusContent = `Proof of payment ${nextStatus}${reason ? `: ${reason}` : ''}\n${marker}`;
    const displayName = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Provider';

    if (updated.conversation_id) {
      await postConversationMessage({
        conversationId: updated.conversation_id,
        senderId: userId,
        content: statusContent,
        senderName: displayName,
        businessId: updated.business_id,
        recipientIds: conversationParticipants || [updated.customer_id, updated.helper_id],
      });
    } else if (updated.guest_session_id) {
      await postGuestMessage({
        guestSessionId: updated.guest_session_id,
        senderName: displayName,
        content: statusContent,
        helperId: updated.helper_id,
        senderType: 'helper',
      });
    }

    return res.json({ pop: toPublicPopCard(updated) });
  } catch (err) {
    next(err);
  }
};
