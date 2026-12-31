'use strict';
const guestMessageEncryption = require('../security/guestProfileMessageEncryption');
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

const { userContactRead: contactRead } = require('../security/userContactRead');
const crypto = require('crypto');
const { isDeepStrictEqual } = require('node:util');
const { PLATFORM_CURRENCY_MINOR_UNITS } = require('../utils/platformCurrencies');
const pool = require('../db');
const logger = require('../utils/logger');
const AppError = require('../utils/appError');
const socketService = require('../services/socketService');
const guestProfileVerify = require('../services/guestProfileChatVerification');
const {
  QUOTE_KINDS,
  RESPOND_ACTIONS,
  toDbAcceptStatus,
  canRespond,
  isQuoteExpired,
  buildQuoteMarker,
  buildShareMessageContent,
  buildRequestChangesMessage,
  normalizeLineItems,
  calculateTotals,
  toPublicQuoteCard,
  toChatStatus,
} = require('../services/chatQuotes');
const { canAccessBusinessThread,resolveMemberScopes } = require('../services/businessMemberScope');
const quotePolicy=require('../services/businessOwner/policyService');
const {isImpersonatedRequest}=require('../middleware/rejectImpersonated');
const { checkScheduleAgreementGate } = require('../services/chatAgreements');
const { issueBearerToken, matchesBearerToken } = require('../security/bearerTokens');
const bookingLifecycle = require('../services/bookingRequestLifecycle');
const { mirrorLegacyMessage } = require('../services/businessConversationSync');
const { enqueueConversationMessageNotifications, resolveConversationRecipients } = require('../services/messageNotificationService');
const { withTransaction } = require('../utils/transaction');
const { emitDomainEvent, serviceEventProps } = require('../growth/emit');
// D-2486: canonical conversation/guest/business access. The local shadow
// copies that admitted any active business member (no expiry, no message
// permission scope) are deleted; these are the only implementations.
const {
  assertConversationParticipant,
  assertGuestInquiryAccess,
  assertBusinessAccess,
} = require('../services/chatThreadAccess');


function bad(res, status, error, code, extra = {}) {
  return res.status(status).json({ error, code: code || 'error', ...extra });
}

function getClientRequestId(req) {
  const value = req.get?.('Idempotency-Key')
    || req.body?.clientRequestId
    || req.body?.client_request_id
    || null;
  if (!value) return null;
  const id = String(value).trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
    ? id.toLowerCase()
    : false;
}

async function loadQuote(kind, id, client = pool, lock = false) {
  if (kind === 'business') {
    const { rows } = await client.query('SELECT * FROM business_quotes WHERE id = $1' + (lock ? ' FOR UPDATE' : ''), [id]);
    return rows[0] || null;
  }
  const { rows } = await client.query('SELECT * FROM helper_quotes WHERE id = $1' + (lock ? ' FOR UPDATE' : ''), [id]);
  return rows[0] || null;
}

async function assertProviderAccess(userId, { kind, businessId, helperId, conversationId, guestSessionId }) {
  if (kind === 'business') {
    if (!businessId) return { ok: false, status: 400, error: 'businessId is required' };
    const business = await assertBusinessAccess(userId, businessId);
    if (!business) return { ok: false, status: 403, error: 'Not allowed for this business' };
    return { ok: true, business, helperId: business.user_id };
  }

  // helper kind
  const hid = helperId || userId;
  if (String(hid) !== String(userId)) {
    return { ok: false, status: 403, error: 'Not allowed to share helper quotes for another user' };
  }
  return { ok: true, helperId: hid };
}

async function requireBusinessQuoteScope(userId,businessId,{client=pool,create=false,edit=false}={}){
  const scope=(await resolveMemberScopes(userId,{client,fresh:true})).get(Number(businessId));
  if(!scope || (scope.role!=='owner' && (!scope.permissions.has('quotes.send')
      || (create && !scope.permissions.has('quotes.create')) || (edit && !scope.permissions.has('quotes.edit'))))){
    throw new AppError('Quote send or create permission is required',403,'business_finance_write_required');
  }
  return scope;
}

async function postConversationMessage({
  conversationId,
  senderId,
  content,
  senderName,
  isProfileChat,
  businessId = null,
  clientMessageId = null,
  verifyShare = false,
  recipientIds = null,
  transactionClient = null,
  afterCommit = null,
}) {
  const insert = async (client) => {
    let messageRow;
    let replayed = false;
    const { rows } = await primaryMessageEncryption.insertMessage(client, 'artifact', true,
    [conversationId, senderId, content, clientMessageId],
    );
    messageRow = rows[0];
    replayed = !messageRow && Boolean(clientMessageId);
    if (!messageRow && clientMessageId) {
      const replay = await client.query(
      `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages WHERE conversation_id = $1 AND client_message_id = $2`,
      [conversationId, clientMessageId],
      );
      messageRow = replay.rows[0] ? primaryMessageEncryption.present(replay.rows[0], conversationId) : undefined;
    }
    // A partial retry shares the client ID namespace with ordinary sends.
    // Never link a different sender's message or an unrelated body as proof.
    if (verifyShare && replayed) {
      throw new AppError('Quote message does not match this request', 409, 'quote_message_mismatch');
    }
    if (!messageRow) throw new Error('Failed to create quote chat message');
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
  };
  const { messageRow, replayed } = transactionClient ? await insert(transactionClient)
    : await withTransaction(pool, insert, 'chat_quote_message');
  if (replayed) return { ...messageRow, sender_name: senderName };
  const message = { ...messageRow, sender_name: senderName };
  const publish = async () => {
  socketService.broadcastToConversation(conversationId, 'message:new', {
    conversationId,
    message,
  });
  if (isProfileChat !== false) {
    socketService.broadcastToConversation(conversationId, 'profile_chat:new_message', {
      conversationId,
      message,
      senderName,
    });
  }
  try {
    await mirrorLegacyMessage?.({
      legacyConversationId: conversationId,
      businessId,
      message,
      senderName,
    });
  } catch (err) {
    logger.warn('[chatQuotes] business mirror failed', { error: err.message });
  }
  };
  if (afterCommit) afterCommit.push(publish); else await publish();
  return message;
}

async function postGuestMessage({
  guestSessionId,
  senderName,
  content,
  helperId,
  senderType = 'helper',
  clientMessageId = null,
  verifyShare = false,
  transactionClient = pool,
  afterCommit = null,
}) {
  const { rows } = await guestMessageEncryption.insertGuestMessage(transactionClient, 'artifact', [guestSessionId, senderType, senderName, content, clientMessageId],
    { transactional: transactionClient !== pool });
  let msg = rows[0];
  const replayed = !msg && Boolean(clientMessageId);
  if (!msg && clientMessageId) {
    const replay = await transactionClient.query(
      `SELECT ${guestMessageEncryption.projection(guestMessageEncryption.ARTIFACT_FIELDS, guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES)}
         FROM guest_profile_chat_messages
        WHERE session_id = $1 AND client_message_id = $2`,
      [guestSessionId, clientMessageId],
    );
    msg = guestMessageEncryption.presentRows(replay.rows, guestMessageEncryption.ARTIFACT_FIELDS,
      guestSessionId, guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES)[0];
  }
  if (verifyShare && replayed) {
    throw new AppError('Quote message does not match this request', 409, 'quote_message_mismatch');
  }
  if (!msg) throw new Error('Failed to create guest quote message');
  if (replayed) return msg;
  const publish = async () => {
  const createdAt = msg.created_at instanceof Date ? msg.created_at.toISOString() : msg.created_at;
  try {
    if (typeof socketService.broadcastGuestChatMessage === 'function') {
      socketService.broadcastGuestChatMessage(guestSessionId, {
        messageId: msg.id,
        senderType,
        senderName,
        message: content,
        createdAt,
      });
    }
  } catch {
    /* optional */
  }
  try {
    socketService.io?.to?.(`guest_session_${guestSessionId}`)?.emit?.('profile_chat:new_message', {
      guestInquiry: true,
      guestSessionId,
      message: {
        id: msg.id,
        content,
        sender_type: 'helper',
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
    logger.warn('[chatQuotes] guest socket emit failed', { error: e.message });
  }
  };
  if (afterCommit) afterCommit.push(publish); else await publish();
  return msg;
}

async function emitQuoteStatusToThread({ conversationId, guestSessionId, helperId, customerId, content, meta }) {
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
    quoteEvent: true,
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
    logger.warn('[chatQuotes] status emit failed', { error: e.message });
  }
}

async function loadLinkedBooking(quote) {
  if (!quote?.booking_request_id) return null;
  const { rows } = await pool.query(
    'SELECT * FROM booking_requests WHERE id = $1',
    [quote.booking_request_id],
  );
  return rows[0] || null;
}

/**
 * POST /api/chat/quotes/share
 */
// A new quote replay compares everything the original create INSERT
// actually persisted. Selected existing quotes instead use their authoritative
// stored terms (the client sends display metadata even when selecting one).
async function matchesStagedCreatedQuote(client,kind,quote,body) {
  const normalized=normalizeLineItems(body.line_items||body.lineItems);
  const taxRate=Number(body.tax_rate??body.taxRate??0);
  if(normalized.error||!Number.isFinite(taxRate)||taxRate<0||taxRate>100)return false;
  const {subtotal,tax,total}=calculateTotals(normalized.items,taxRate);
  const title=String(body.title||'Service quote').trim().slice(0,300);
  const clientName=String(body.client_name||body.clientName||'Customer').trim().slice(0,200);
  const clientEmail=String(body.client_email||body.clientEmail||'').trim().slice(0,255)||null;
  if(!isDeepStrictEqual(quote.line_items,normalized.items)||quote.title!==title||
    quote.client_name!==clientName||quote.client_email!==clientEmail||
    Number(quote.subtotal_cents)!==subtotal||Number(quote.total_cents)!==total)return false;
  if(kind==='helper'&&(Number(quote.tax_cents)!==tax||quote.notes!==(body.notes||null)||
    String(quote.job_id)!==String(body.job_id||body.jobId||null)||
    String(quote.client_user_id)!==String(body.client_user_id||body.clientUserId||null)))return false;
  // Match the exact existing column type/date semantics, not a new FX or
  // rounding policy. The amount calculation above stays unchanged.
  const {rows:[matches]}=kind==='business'
    ?await client.query('SELECT tax_rate IS NOT DISTINCT FROM $2::numeric(5,2) AND valid_until IS NOT DISTINCT FROM $3::date AS same FROM business_quotes WHERE id=$1',[quote.id,taxRate,body.valid_until||body.validUntil||null])
    :await client.query('SELECT tax_rate IS NOT DISTINCT FROM $2::numeric(6,5) AND valid_until IS NOT DISTINCT FROM $3::timestamptz AS same FROM helper_quotes WHERE id=$1',[quote.id,taxRate/100,body.valid_until||body.validUntil||null]);
  return matches?.same===true;
}

exports.shareQuote = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_error');

    const body = req.body || {};
    const kind = String(body.kind || body.quoteKind || '').toLowerCase();
    if(kind==='business'&&isImpersonatedRequest(req))return bad(res,403,'Impersonated sessions cannot perform this action','impersonation_blocked');
    if (!QUOTE_KINDS.has(kind)) return bad(res, 400, 'kind must be business or helper', 'validation_failed');
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return bad(res, 400, 'clientRequestId must be a valid UUID', 'validation_failed');
    }

    const conversationId = body.conversationId || body.conversation_id || null;
    const guestSessionId = body.guestSessionId || body.guest_session_id || null;
    if (Boolean(conversationId) === Boolean(guestSessionId)) {
      return bad(res, 400, 'Choose one destination', 'validation_failed');
    }

    const staged=Boolean(conversationId&&primaryMessageEncryption.STAGE_PRIMARY_MESSAGES);
    if(staged&&!clientRequestId)return bad(res,400,'Quote request ID is required','validation_failed');
    if(staged&&typeof body.preface==='string'&&/\[quote:/i.test(body.preface))return bad(res,400,'Quote preface contains a reserved marker','validation_failed');
    const afterCommit = [];
    const result = await withTransaction(pool, async client => {
    const abort = (status, error, code) => { throw new AppError(error, status, code); };
    // Same actor/key serializes across every provider and thread. All quote,
    // message, outbox, and share rows use this single transaction.
    if (clientRequestId) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [`chat-quote-share:${userId}:${clientRequestId.toLowerCase()}`]);
    }
    if(staged){
      const {rows:[actor]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[userId]);
      if(!actor)return abort(403,'Quote access denied','forbidden');
    }
    // Membership alone includes customers and booking site contacts. Resolve
    // the provider exclusively from the writable destination, including retries.
    const thread = conversationId
      ? await assertConversationParticipant(userId, conversationId, { writable: true, client, lock: true })
      : await assertGuestInquiryAccess(userId, guestSessionId, 'reply', { client, lock: true });
    const businessId = thread?.business_id ?? null;
    const helperId = thread?.helper_id;
    const same = (a, b) => a == null || b == null ? a == null && b == null : String(a) === String(b);
    const requestedBusiness = body.businessId ?? body.business_id ?? businessId;
    if (!thread || !same(businessId, requestedBusiness)
        || (kind === 'business') !== (businessId != null)
        || (kind === 'helper' && !same(helperId, userId))
        || (businessId != null && !await canAccessBusinessThread(userId, businessId, {
          assignedHelperId: helperId, action: 'reply', fresh: true, client,
        }))) {
      return abort(403, 'Not a provider on this thread', 'forbidden');
    }
    if(staged){
      if(!thread.customer_id||same(thread.customer_id,userId))return abort(403,'Quote access denied','forbidden');
      const {rows:[recipient]}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[thread.customer_id]);
      if(!recipient)return abort(403,'Quote access denied','forbidden');
    }
    let access;
    if(staged&&kind==='business'){
      const {rows:[business]}=await client.query(
        'SELECT id,user_id,business_name,currency_code FROM businesses WHERE id=$1 AND is_active=TRUE FOR SHARE NOWAIT',[businessId]);
      if(!business)return abort(403,'Quote access denied','forbidden');
      // Scope has already been checked through the real canonical reply
      // and permission functions. Pin the provider membership/owner, too.
      if(!same(business.user_id,userId)){
        const {rows:[member]}=await client.query(
          `SELECT member_id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
            AND (access_valid_until IS NULL OR access_valid_until>statement_timestamp())
            AND (expires_at IS NULL OR expires_at>statement_timestamp()) FOR SHARE NOWAIT`,[businessId,userId]);
        if(!member)return abort(403,'Quote access denied','forbidden');
      }
      access={ok:true,business,helperId:business.user_id};
    }else access=await assertProviderAccess(userId,{kind,businessId,helperId});
    if(!access.ok)return abort(access.status,access.error,'forbidden');

    const requestedId = body.quoteId || body.quote_id || null;
    const quoteScope=kind==='business'?await requireBusinessQuoteScope(userId,businessId,{client,create:!requestedId}):null;
    const conflict = () => abort(409, 'Quote or request belongs to a different context', 'quote_thread_mismatch');
    const matchesDestination = row => same(row.conversation_id, conversationId) && same(row.guest_session_id, guestSessionId);
    const matchesProvider = row => kind === 'helper'
      ? same(row.helper_id, userId) : same(row.business_id, businessId);
    const matchesClient = row => (!row.client_user_id || same(row.client_user_id, thread.customer_id))
      && (!row.customer_id || same(row.customer_id, thread.customer_id))
      && (!row.job_id || same(row.job_id, thread.job_id));
    if (!matchesClient({ client_user_id: body.client_user_id ?? body.clientUserId, job_id: body.job_id ?? body.jobId })) {
      return conflict();
    }

    if (clientRequestId) {
      const { rows: existingShares } = await client.query(
        `SELECT * FROM chat_quote_shares
          WHERE shared_by = $1 AND client_request_id = $2
          LIMIT 1${staged?' FOR UPDATE':''}`,
        [userId, clientRequestId],
      );
      const existingShare = existingShares[0];
      if (existingShare) {
        if (!matchesDestination(existingShare) || existingShare.quote_kind !== kind
            || (requestedId && !same(existingShare.quote_id, requestedId))) return conflict();
        const existingQuote = await loadQuote(kind, existingShare.quote_id, client, true);
        if (!existingQuote || !matchesDestination(existingQuote) || !matchesProvider(existingQuote)
            || !matchesClient(existingQuote)) return conflict();
        if (body.expected_currency_code!=null && existingQuote.currency_code!==body.expected_currency_code) return abort(409,'Quote currency changed','quote_currency_unverified');
        const existingCard = toPublicQuoteCard(kind, existingQuote);
        const existingMarker = buildQuoteMarker({
          kind,
          id: existingQuote.id,
          status: existingQuote.status,
          totalCents: existingQuote.total_cents,
          title: existingQuote.title || existingCard.title,
          validUntil: existingQuote.valid_until,
          version: existingQuote.version,
        });
        if(staged){
          if(existingQuote.superseded_at||
            existingShare.status_at_share!==toChatStatus(kind,existingQuote.status)||
            PLATFORM_CURRENCY_MINOR_UNITS[existingQuote.currency_code]!==2||
            (kind==='helper'&&existingQuote.negotiation_managed))return conflict();
          const createdByThisRequest=same(existingQuote.client_request_id,clientRequestId);
          if(createdByThisRequest){
            if(requestedId||!await matchesStagedCreatedQuote(client,kind,existingQuote,body))return conflict();
          }else if(!requestedId||!same(requestedId,existingQuote.id))return conflict();
          const expectedBody=buildShareMessageContent({marker:existingMarker,title:existingCard.title,totalCents:existingCard.total_cents,currency:existingCard.currency,tPreface:body.preface||null});
          const {rows:[prior]}=await client.query('SELECT * FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE',[conversationId,clientRequestId]);
          if(!prior||!same(prior.id,existingShare.message_id)||!same(prior.sender_id,userId)||
            prior.message_type!=='text'||prior.content!==expectedBody||prior.deleted_at!=null||prior.reply_to_message_id!=null||
            (prior.attachments!=null&&(!Array.isArray(prior.attachments)||prior.attachments.length)))return conflict();
          try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,prior);}catch{return conflict();}
        }
        return { status: 200, body: {
          quote: existingCard,
          marker: existingMarker,
          message: existingShare.message_id ? { id: existingShare.message_id } : null,
          idempotent: true,
        }};
      }
    }

    if (clientRequestId) {
      const { rows: partials } = await client.query(
        `SELECT 'helper' AS kind, id::text, conversation_id, guest_session_id, helper_id::text, NULL::text AS business_id
           FROM helper_quotes WHERE helper_id=$1 AND client_request_id=$2
         UNION ALL
         SELECT 'business' AS kind, id::text, conversation_id, guest_session_id, NULL::text AS helper_id, business_id::text
           FROM business_quotes WHERE (created_by=$1 OR business_id=$3) AND client_request_id=$2`,
        [userId, clientRequestId, businessId],
      );
      // Pre-atomic orphaned artifacts need explicit reconciliation; never infer
      // an authoritative share from an independently committed quote.
      if (partials.length) return conflict();
    }
    const currentPolicy=kind==='business'?await quotePolicy.lockQuotePolicy(client,businessId):null;
    // No draft or artifact is created when quick-build requires approval.
    if (kind==='business' && !requestedId) await quotePolicy.assertQuoteSendAllowed(client,businessId,null,quoteScope.role,quoteScope.permissions,{quote:{created_by:userId},policy:currentPolicy});
    let quote = null;
    let quoteId = requestedId;

    if (quoteId) {
      quote = await loadQuote(kind, quoteId, client, true);
      if (!quote) return abort(404, 'Quote not found', 'not_found');
      if (kind === 'helper' && quote.negotiation_managed) return bad(res,409,'Open the job quote workspace for these terms','use_job_quote_workspace');
      if (kind === 'business' && String(quote.business_id) !== String(businessId)) {
        return abort(403, 'Quote does not belong to this business', 'forbidden');
      }
      if (kind === 'helper' && String(quote.helper_id) !== String(access.helperId || userId)) {
        return abort(403, 'Quote does not belong to this helper', 'forbidden');
      }
    } else {
      // Create from line items
      const normalized = normalizeLineItems(body.line_items || body.lineItems);
      if (normalized.error) return abort(400, normalized.error, 'validation_failed');
      const taxRate = Number(body.tax_rate ?? body.taxRate ?? 0);
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
        return abort(400, 'Tax rate must be between 0 and 100', 'validation_failed');
      }
      const { subtotal, tax, total } = calculateTotals(normalized.items, taxRate);
      const title = String(body.title || 'Service quote').trim().slice(0, 300);
      const validUntil = body.valid_until || body.validUntil || null;
      const clientName = String(body.client_name || body.clientName || 'Customer').trim().slice(0, 200);
      const clientEmail = String(body.client_email || body.clientEmail || '').trim().slice(0, 255) || null;
      const { stored: storedToken } = issueBearerToken();

      if (kind === 'business') {
        const bid = businessId;
        if (clientRequestId) {
          const { rows: existingQuotes } = await client.query(
            'SELECT * FROM business_quotes WHERE business_id = $1 AND client_request_id = $2 LIMIT 1',
            [bid, clientRequestId],
          );
          if (existingQuotes[0]) return conflict();
        }
        if (!quote) {
          const { rows } = await client.query(
            `INSERT INTO business_quotes
             (business_id, client_name, client_email, title, line_items, subtotal_cents, tax_rate, total_cents,
              valid_until, token, status, conversation_id, guest_session_id, created_by, version, client_request_id,currency_code)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'sent',$11,$12,$13,1,$14,public.business_quote_currency_snapshot($1::integer,NULL,$15))
             ON CONFLICT (business_id, client_request_id)
             WHERE client_request_id IS NOT NULL DO NOTHING
             RETURNING *`,
            [
              bid, clientName, clientEmail, title, JSON.stringify(normalized.items),
              subtotal, taxRate, total, validUntil, storedToken,
              conversationId, guestSessionId, userId, clientRequestId,body.expected_currency_code??null,
            ],
          );
          quote = rows[0] || null;
          if (!quote && clientRequestId) return conflict();
        }
      } else {
        const hid = access.helperId || userId;
        if (clientRequestId) {
          const { rows: existingQuotes } = await client.query(
            'SELECT * FROM helper_quotes WHERE helper_id = $1 AND client_request_id = $2 LIMIT 1',
            [hid, clientRequestId],
          );
          if (existingQuotes[0]) return conflict();
        }
        if (!quote) {
          const { rows } = await client.query(
            `INSERT INTO helper_quotes
             (job_id, helper_id, line_items, tax_rate, subtotal_cents, tax_cents, total_cents,
              notes, status, valid_until, conversation_id, guest_session_id, client_user_id,
              client_name, client_email, title, token, version, client_request_id)
           VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,'sent',$9,$10,$11,$12,$13,$14,$15,$16,1,$17)
           ON CONFLICT (helper_id, client_request_id)
           WHERE client_request_id IS NOT NULL DO NOTHING
           RETURNING *`,
            [
              body.job_id || body.jobId || null,
              hid,
              JSON.stringify(normalized.items),
              taxRate / 100, // helper table historically stores 0–1
              subtotal, tax, total,
              body.notes || null,
              validUntil,
              conversationId, guestSessionId,
              body.client_user_id || body.clientUserId || null,
              clientName, clientEmail, title, storedToken, clientRequestId,
            ],
          );
          quote = rows[0] || null;
          if (!quote && clientRequestId) return conflict();
        }
      }
    }

    if (quote && body.expected_currency_code!=null && quote.currency_code!==body.expected_currency_code) return abort(409,'Quote currency changed','quote_currency_unverified');
    if (quote?.superseded_at) return abort(409,'Quote was superseded','quote_locked');
    if (quote && PLATFORM_CURRENCY_MINOR_UNITS[quote.currency_code]!==2) return abort(409,'Quote currency requires reconciliation','quote_currency_unverified');
    if (!quote || !matchesProvider(quote) || !matchesClient(quote)
        || ((quote.conversation_id || quote.guest_session_id) && !matchesDestination(quote))) return conflict();

    if (kind==='business') {
      if (['draft','sent'].includes(quote.status)) await quotePolicy.authorizeQuotePublication(client,quote,quoteScope.role,quoteScope.permissions,userId,{policy:currentPolicy});
      else await quotePolicy.assertQuoteSendAllowed(client,businessId,quote.id,quoteScope.role,quoteScope.permissions,{quote,policy:currentPolicy});
    }
    // A concurrent first share may have claimed an unlinked draft since
    // the read. Never fall back to the stale row if the write lost.

    if (kind === 'business') {
      const { rows } = await client.query(
        `UPDATE business_quotes
            SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
                conversation_id = COALESCE($2, conversation_id),
                guest_session_id = COALESCE($3, guest_session_id),
                updated_at = NOW()
          WHERE id = $1 AND (conversation_id IS NULL OR conversation_id = $2)
            AND (guest_session_id IS NULL OR guest_session_id = $3) RETURNING *`,
        [quote.id, conversationId, guestSessionId],
      );
      if (!rows[0]) return conflict();
      quote = rows[0];
    } else {
      if (!quote.token) {
        const { stored: storedToken } = issueBearerToken();
        await client.query('UPDATE helper_quotes SET token = $2 WHERE id = $1', [quote.id, storedToken]);
        quote.token = storedToken;
      }
      const { rows } = await client.query(
        `UPDATE helper_quotes
            SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
                conversation_id = COALESCE($2, conversation_id),
                guest_session_id = COALESCE($3, guest_session_id),
                updated_at = NOW()
          WHERE id = $1 AND (conversation_id IS NULL OR conversation_id = $2)
            AND (guest_session_id IS NULL OR guest_session_id = $3) RETURNING *`,
        [quote.id, conversationId, guestSessionId],
      );
      if (!rows[0]) return conflict();
      quote = rows[0];
    }

    if(staged&&!requestedId&&!await matchesStagedCreatedQuote(client,kind,quote,body))return conflict();
    const card = toPublicQuoteCard(kind, quote);
    const marker = buildQuoteMarker({
      kind,
      id: quote.id,
      status: quote.status,
      totalCents: quote.total_cents,
      title: quote.title || card.title,
      validUntil: quote.valid_until,
      version: quote.version,
    });
    const content = buildShareMessageContent({
      marker,
      title: card.title,
      totalCents: card.total_cents,
      currency: card.currency,
      tPreface: body.preface || null,
    });

    const senderName =
      (access.business && access.business.business_name) ||
      `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() ||
      'Provider';

    let message = null;
    if (conversationId) {
      const conv = await assertConversationParticipant(userId, conversationId, { writable: true, client, lock: true });
      if (!conv || !same(conv.helper_id, helperId) || !same(conv.business_id, businessId)
          || !same(conv.customer_id, thread.customer_id)) return conflict();
      let recipientIds=[conv.customer_id,conv.helper_id];
      if(staged){
        const {recipientIds:permitted}=await resolveConversationRecipients({dbClient:client,conversationId,senderId:userId});
        recipientIds=recipientIds.filter(id=>permitted.includes(id));
      }
      message = await postConversationMessage({
        conversationId,
        senderId: userId,
        content,
        senderName,
        isProfileChat: !conv?.job_id,
        businessId,
        clientMessageId: clientRequestId,
        verifyShare: true,
        transactionClient: client, afterCommit,
        recipientIds,
      });
    } else if (guestSessionId) {
      message = await postGuestMessage({
        guestSessionId,
        senderName,
        content,
        helperId: access.helperId || helperId,
        clientMessageId: clientRequestId,
        verifyShare: true,
        transactionClient: client, afterCommit,
      });
    }

    let shareCreated = true;
    {
      const { rows: shareRows } = await client.query(
        `INSERT INTO chat_quote_shares
           (quote_kind, quote_id, conversation_id, guest_session_id, message_id, shared_by, status_at_share, client_request_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (shared_by, client_request_id)
         WHERE shared_by IS NOT NULL AND client_request_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [
          kind,
          String(quote.id),
          conversationId,
          guestSessionId,
          message?.id != null ? String(message.id) : null,
          userId,
          toChatStatus(kind, quote.status),
          clientRequestId,
        ],
      );
      shareCreated = shareRows.length > 0;
      // A concurrent legacy writer that bypassed the advisory lock owns
      // the key. Roll back every artifact rather than inferring success.
      if (!shareCreated && clientRequestId) return conflict();
      if (!shareCreated && !clientRequestId) throw new Error('Quote share audit not created');
      if(staged){
        const {rows:[bound]}=await client.query('SELECT * FROM chat_quote_shares WHERE id=$1',[shareRows[0].id]);
        if(!bound||!same(bound.quote_id,quote.id)||bound.quote_kind!==kind||
          !matchesDestination(bound)||!same(bound.shared_by,userId)||!same(bound.client_request_id,clientRequestId)||
          !same(bound.message_id,message.id)||bound.status_at_share!==toChatStatus(kind,quote.status))return conflict();
      }
    }

    return { status: shareCreated ? 201 : 200, body: {
      quote: card,
      marker,
      message,
      content,
      idempotent: !shareCreated,
    }};
    }, 'chat_quote_share');
    // No socket, legacy mirror, or guest notification before commit.
    for (const publish of afterCommit) {
      try { await publish(); } catch (err) { logger.warn('[chatQuotes] committed share publish failed', { error: err.message }); }
    }
    return res.status(result.status).json(result.body);
  } catch (err) {
    if (err.code==='23514' && /business quote currency/.test(err.message)) return bad(res,409,'Quote currency changed or is unavailable','quote_currency_unverified');
    if (err instanceof AppError && err.status < 500) return bad(res, err.status, err.message, err.code);
    next(err);
  }
};

/**
 * GET /api/chat/quotes/:kind/:id
 */
exports.getQuote = async (req, res, next) => {
  try {
    const kind = String(req.params.kind || '').toLowerCase();
    if (!QUOTE_KINDS.has(kind)) return bad(res, 400, 'Invalid kind');
    const quote = await loadQuote(kind, req.params.id);
    if (!quote) return bad(res, 404, 'Quote not found', 'not_found');

    const token = String(req.query.token || req.headers['x-quote-token'] || '').trim();
    const userId = req.user?.id;
    let allowed = false;

    if (matchesBearerToken(token, quote.token)) allowed = true; // legacy marker dual-read (D-2822)
    if (userId) {
      if (kind === 'helper' && String(quote.helper_id) === String(userId)) allowed = true;
      if (kind === 'helper' && quote.client_user_id && String(quote.client_user_id) === String(userId)) allowed = true;
      if (kind === 'business') {
        const access = await assertProviderAccess(userId, { kind, businessId: quote.business_id });
        if (access.ok) allowed = true;
      }
      if (quote.conversation_id) {
        const conv = await assertConversationParticipant(userId, quote.conversation_id);
        if (conv) allowed = true;
      }
    }

    // Verified guest bound to session
    const guest = req.guestSession;
    if (guest && quote.guest_session_id && String(guest.id) === String(quote.guest_session_id)) {
      allowed = true;
    }

    if (!allowed) return bad(res, 403, 'Not allowed to view this quote', 'forbidden');

    // Auto-expire on read
    if (isQuoteExpired(quote) && String(quote.status) === 'sent') {
      const table = kind === 'business' ? 'business_quotes' : 'helper_quotes';
      await pool.query(`UPDATE ${table} SET status = 'expired', updated_at = NOW() WHERE id = $1`, [quote.id]);
      quote.status = 'expired';
    }

    return res.json(toPublicQuoteCard(kind, quote));
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/chat/quotes/:kind/:id/respond
 * body: { action: 'accept'|'decline'|'request_changes', reason?, token? }
 */
exports.respondQuote = async (req, res, next) => {
  try {
    const kind = String(req.params.kind || '').toLowerCase();
    if(kind==='business'&&isImpersonatedRequest(req))return bad(res,403,'Impersonated sessions cannot perform this action','impersonation_blocked');
    if (!QUOTE_KINDS.has(kind)) return bad(res, 400, 'Invalid kind');
    const action = String(req.body?.action || req.body?.response || '').toLowerCase();
    if (!RESPOND_ACTIONS.has(action)) {
      return bad(res, 400, 'action must be accept, decline, or request_changes', 'validation_failed');
    }
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return bad(res, 400, 'clientRequestId must be a valid UUID', 'validation_failed');
    }

    const quote = await loadQuote(kind, req.params.id);
    if (!quote) return bad(res, 404, 'Quote not found', 'not_found');

    const token = String(req.body?.token || req.query.token || '').trim();
    const userId = req.user?.id;
    let guest = req.guestSession || null;
    if (!guest && !userId) {
      const extracted = guestProfileVerify.extractGuestAuth(req);
      if (extracted.token && extracted.sessionId) {
        guest = await guestProfileVerify.loadVerifiedGuestSession(extracted.token, extracted.sessionId);
      }
    }

    let allowed = false;
    let participantConversation = null;
    if (matchesBearerToken(token, quote.token)) allowed = true; // legacy marker dual-read (D-2822)
    if (userId && quote.conversation_id) {
      const conv = await assertConversationParticipant(userId, quote.conversation_id, { writable: true });
      participantConversation = conv;
      if (conv && String(conv.customer_id) === String(userId)) allowed = true;
    }
    if (userId && kind === 'helper' && quote.client_user_id && String(quote.client_user_id) === String(userId)) {
      allowed = true;
    }
    if (guest && quote.guest_session_id && String(guest.id) === String(quote.guest_session_id)) {
      allowed = true;
    }
    // A verified address may have several guest sessions. Only the
    // session bound to this quote may act through guest authentication.
    if (!allowed) {
      if (!userId && !guest) {
        return bad(res, 401, 'Sign in or verify as guest to respond', 'verify_required');
      }
      return bad(res, 403, 'Not allowed to respond to this quote', 'forbidden');
    }

    if (kind === 'helper' && quote.negotiation_managed) {
      if (!userId || !['accept','decline'].includes(action)) return bad(res,409,'Open the job quote workspace to negotiate these terms','use_job_quote_workspace');
      const updated = await require('../services/helperQuoteNegotiation').respond(quote.id,userId,{
        status:action==='accept'?'accepted':'declined',expectedVersion:req.body?.expectedVersion,
      });
      return res.json({quote:toPublicQuoteCard(kind,updated),action,openAvailability:false,
        jobBid:updated.bid_id?{bidId:updated.bid_id,jobId:updated.job_id}:null});
    }

    let replayed = false;
    if (clientRequestId && String(quote.response_client_request_id || '') === String(clientRequestId)) {
      if (String(quote.response_action || '') !== action) {
        return bad(res, 409, 'Idempotency key is already used for another quote response', 'idempotency_conflict');
      }
      replayed = true;
    }

    if (!replayed && action==='accept' && kind==='business' && !quote.currency_code)
      return bad(res,409,'Quote currency requires reconciliation','quote_currency_unverified');
    const gate = replayed ? { ok: true } : canRespond(quote);
    if (!gate.ok) {
      return bad(res, 409, `Cannot respond: ${gate.reason}`, gate.reason);
    }

    const reason = String(req.body?.reason || '').trim().slice(0, 1000) || null;
    let nextStatus;
    if (action === 'accept') nextStatus = toDbAcceptStatus(kind);
    else nextStatus = 'declined'; // decline + request_changes

    const table = kind === 'business' ? 'business_quotes' : 'helper_quotes';
    let updated = replayed ? quote : null;
    if (!updated) {
      const update = async client => {
      if (kind==='business' && action==='accept') {
        const policy=await quotePolicy.lockQuotePolicy(client,quote.business_id);
        const current=await loadQuote(kind,quote.id,client,true);
        if(!current || current.status!=='sent' || current.superseded_at || Number(current.total_cents)!==Number(quote.total_cents)
          || current.currency_code!==quote.currency_code || Number(current.version||1)!==Number(quote.version||1)) return {rows:[]};
        await quotePolicy.assertQuoteAcceptanceAllowed(client,current,{policy});
      }
      return client.query(
        `UPDATE ${table}
            SET status = $2,
                decline_reason = $3,
                response_client_request_id = COALESCE($4, response_client_request_id),
                response_action = COALESCE($5, response_action),
                updated_at = NOW()
          WHERE id = $1 AND status = 'sent'
          RETURNING *`,
        [quote.id, nextStatus, action === 'accept' ? null : reason, clientRequestId, action],
      );
      };
      const {rows}=kind==='business'&&action==='accept'?await withTransaction(pool,update,'chat_quote_accept_policy'):await update(pool);
      updated = rows[0] || null;
      if (!updated && clientRequestId) {
        const current = await loadQuote(kind, quote.id);
        if (
          current
          && String(current.response_client_request_id || '') === String(clientRequestId)
        ) {
          if (String(current.response_action || '') !== action) {
            return bad(res, 409, 'Idempotency key is already used for another quote response', 'idempotency_conflict');
          }
          updated = current;
          replayed = true;
        }
      }
    }
    if (!updated) return bad(res, 409, 'Quote already responded or unavailable', 'conflict');
    // Review P1-134: a helper quote on a job becomes the helper's bid.
    let linkedBidId = null;
    if (kind === 'helper' && action === 'accept' && updated.job_id) {
      try {
        linkedBidId = await require('../services/jobQuoteBridge').bidFromAcceptedQuote(updated);
      } catch (bridgeErr) {
        logger.warn('chat quote -> bid bridge failed', { quoteId: updated.id, error: bridgeErr.message });
      }
    }
    const card = toPublicQuoteCard(kind, updated);

    const chatStatus = action === 'accept' ? 'accepted' : action === 'request_changes' ? 'declined' : 'declined';
    const statusLabel =
      action === 'accept'
        ? `Quote accepted: ${card.title}`
        : action === 'request_changes'
          ? `Changes requested on quote: ${card.title}`
          : `Quote declined: ${card.title}`;

    // Post status into thread when possible
    const statusContent = `[quote_status:${kind}|${updated.id}|${chatStatus}]\n${statusLabel}`;
    let followUpMessage = null;
    if (action === 'request_changes') {
      followUpMessage = buildRequestChangesMessage({ title: card.title, reason });
    }

    if (updated.conversation_id && userId) {
      try {
        await postConversationMessage({
          conversationId: updated.conversation_id,
          senderId: userId,
          content: followUpMessage ? `${statusContent}\n${followUpMessage}` : statusContent,
          senderName: 'Customer',
          isProfileChat: true,
          businessId: updated.business_id,
          clientMessageId: clientRequestId,
          recipientIds: [participantConversation?.customer_id, participantConversation?.helper_id, updated.customer_id, updated.helper_id],
        });
      } catch (e) {
        logger.warn('[chatQuotes] status message failed', { error: e.message });
      }
    } else if (updated.guest_session_id && guest) {
      try {
        await postGuestMessage({
          guestSessionId: updated.guest_session_id,
          senderName: guest.guest_name || 'Guest',
          content: followUpMessage ? `${statusContent}\n${followUpMessage}` : statusContent,
          helperId: kind === 'helper' ? updated.helper_id : null,
          senderType: 'guest',
          clientMessageId: clientRequestId,
        });
      } catch (e) {
        logger.warn('[chatQuotes] guest status message failed', { error: e.message });
      }
    }

    if (!replayed) {
      await emitQuoteStatusToThread({
        conversationId: updated.conversation_id,
        guestSessionId: updated.guest_session_id,
        helperId: kind === 'helper' ? updated.helper_id : null,
        customerId: userId || null,
        content: statusLabel,
        meta: { quoteKind: kind, quoteId: String(updated.id), quoteStatus: chatStatus },
      });
    }

    return res.json({
      quote: card,
      action,
      openAvailability: action === 'accept' && !linkedBidId,
      jobBid: linkedBidId ? { bidId: linkedBidId, jobId: updated.job_id } : null,
      idempotent: replayed,
    });
  } catch (err) {
    if (err instanceof AppError && err.status<500) return bad(res,err.status,err.message,err.code);
    next(err);
  }
};

/**
 * POST /api/chat/quotes/:kind/:id/revise
 * Provider creates a new version (or updates draft) and optionally re-shares.
 */
exports.reviseQuote = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_error');
    const kind = String(req.params.kind || '').toLowerCase();
    if(kind==='business'&&isImpersonatedRequest(req))return bad(res,403,'Impersonated sessions cannot perform this action','impersonation_blocked');
    if (!QUOTE_KINDS.has(kind)) return bad(res, 400, 'Invalid kind');

    const parent = await loadQuote(kind, req.params.id);
    if (!parent) return bad(res, 404, 'Quote not found', 'not_found');

    if (kind === 'helper' && parent.negotiation_managed) return bad(res,409,'Revise these terms in the job quote workspace','use_job_quote_workspace');

    const businessId = kind === 'business' ? parent.business_id : null;
    const access = await assertProviderAccess(userId, {
      kind,
      businessId,
      helperId: kind === 'helper' ? parent.helper_id : userId,
    });
    if (!access.ok) return bad(res, access.status, access.error, 'forbidden');
    if (parent.conversation_id) {
      const conversation = await assertConversationParticipant(userId, parent.conversation_id, { writable: true });
      if (!conversation) return bad(res, 403, 'No access to this thread', 'forbidden');
    }
    if (parent.guest_session_id && !await assertGuestInquiryAccess(userId, parent.guest_session_id, 'reply')) {
      return bad(res, 403, 'No access to this guest inquiry', 'forbidden');
    }

    // P2-10-F05: a quote that left the negotiable states must not be
    // superseded. Revising an accepted/approved quote forks the chain: the
    // customer holds an accepted v1 while a v2 circulates. Declined quotes
    // stay revisable (the request-changes flow depends on it).
    const parentChatStatus = toChatStatus(kind, parent.status);
    if (parent.superseded_at || !['draft', 'sent', 'declined'].includes(parentChatStatus)) {
      return bad(res, 409, 'This quote can no longer be revised', 'quote_locked');
    }
    // Defense in depth: a quote already linked to a booking request must not
    // fork either, even if its status row is stale.
    if (parent.booking_request_id) {
      return bad(res, 409, 'This quote is already linked to a booking and cannot be revised', 'quote_locked');
    }

    const normalized = normalizeLineItems(req.body?.line_items || req.body?.lineItems || parent.line_items);
    if (normalized.error) return bad(res, 400, normalized.error, 'validation_failed');
    const taxRate =
      kind === 'helper'
        ? Number(req.body?.tax_rate ?? req.body?.taxRate ?? (Number(parent.tax_rate) <= 1 ? Number(parent.tax_rate) * 100 : parent.tax_rate) ?? 0)
        : Number(req.body?.tax_rate ?? req.body?.taxRate ?? parent.tax_rate ?? 0);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      return bad(res, 400, 'Tax rate must be between 0 and 100', 'validation_failed');
    }
    const { subtotal, tax, total } = calculateTotals(normalized.items, taxRate);
    const title = String(req.body?.title || parent.title || 'Service quote').trim().slice(0, 300);
    const validUntil = req.body?.valid_until || req.body?.validUntil || parent.valid_until || null;
    const { stored: storedToken } = issueBearerToken();
    const nextVersion = (Number(parent.version) || 1) + 1;

    if (PLATFORM_CURRENCY_MINOR_UNITS[parent.currency_code]!==2) return bad(res,409,'Quote currency requires reconciliation','quote_currency_unverified');
    let created;
    if (kind === 'business') {
      created=await withTransaction(pool,async client=>{
      // Match share's lock order: destination first, then policy, then quote.
      if(parent.conversation_id){
        const conv=await assertConversationParticipant(userId,parent.conversation_id,{writable:true,client,lock:true});
        if(!conv||String(conv.business_id)!==String(businessId)||!await canAccessBusinessThread(userId,businessId,{assignedHelperId:conv.helper_id,client,fresh:true,action:'reply'}))
          throw new AppError('No access to this thread',403,'forbidden');
      }
      if(parent.guest_session_id && !await assertGuestInquiryAccess(userId,parent.guest_session_id,'reply',{client,lock:true}))
        throw new AppError('No access to this guest inquiry',403,'forbidden');
      const scope=await requireBusinessQuoteScope(userId,businessId,{client,create:true,edit:true});
      const policy=await quotePolicy.lockQuotePolicy(client,businessId);
      const current=await loadQuote(kind,parent.id,client,true);
      if(!current||current.superseded_at||current.status!==parent.status||current.booking_request_id
          || Number(current.total_cents)!==Number(parent.total_cents)||current.currency_code!==parent.currency_code
          || Number(current.version||1)!==Number(parent.version||1)||String(current.updated_at)!==String(parent.updated_at)
          || String(current.conversation_id)!==String(parent.conversation_id)||String(current.guest_session_id)!==String(parent.guest_session_id))
        throw new AppError('Quote changed before revision',409,'quote_locked');
      // Parent approval cannot authorize different terms. Fail before
      // inserting or superseding when independent approval is required.
      await quotePolicy.assertQuoteSendAllowed(client,businessId,null,scope.role,scope.permissions,{quote:{created_by:userId,total_cents:total,currency_code:current.currency_code},policy});
      const { rows } = await client.query(
        `INSERT INTO business_quotes
           (business_id, client_name, client_email, title, line_items, subtotal_cents, tax_rate, total_cents,
            valid_until, token, status, conversation_id, guest_session_id, created_by, parent_quote_id, version,
            booking_request_id,currency_code)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'sent',$11,$12,$13,$14,$15,$16,public.business_quote_currency_snapshot($1::integer,$14))
         RETURNING *`,
        [
          parent.business_id,
          parent.client_name,
          parent.client_email,
          title,
          JSON.stringify(normalized.items),
          subtotal,
          taxRate,
          total,
          validUntil,
          storedToken,
          parent.conversation_id,
          parent.guest_session_id,
          userId,
          parent.id,
          nextVersion,
          // P2-10-F05: carry the link so accept->schedule on a revised quote
          // reuses the existing booking request instead of forking a second.
          parent.booking_request_id || null,
        ],
      );
      const revision=rows[0];
      if(!revision) throw new Error('Quote revision was not created');
      await quotePolicy.authorizeQuotePublication(client,revision,scope.role,scope.permissions,userId,{policy});
      await client.query('UPDATE business_quotes SET superseded_at = NOW(), updated_at = NOW() WHERE id = $1',[current.id]);
      return revision;
      },'business_chat_quote_revision');
    } else {
      await pool.query('UPDATE helper_quotes SET superseded_at = NOW(), updated_at = NOW() WHERE id = $1',[parent.id]);
      const { rows } = await pool.query(
        `INSERT INTO helper_quotes
           (job_id, helper_id, line_items, tax_rate, subtotal_cents, tax_cents, total_cents,
            notes, status, valid_until, conversation_id, guest_session_id, client_user_id,
            client_name, client_email, title, token, parent_quote_id, version, booking_request_id,currency_code)
         VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,'sent',$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         RETURNING *`,
        [
          parent.job_id,
          parent.helper_id,
          JSON.stringify(normalized.items),
          taxRate / 100,
          subtotal,
          tax,
          total,
          req.body?.notes || parent.notes || null,
          validUntil,
          parent.conversation_id,
          parent.guest_session_id,
          parent.client_user_id,
          parent.client_name,
          parent.client_email,
          title,
          storedToken,
          parent.id,
          nextVersion,
          // P2-10-F05: carry the link so accept->schedule on a revised quote
          // reuses the existing booking request instead of forking a second.
          parent.booking_request_id || null,parent.currency_code,
        ],
      );
      created = rows[0];
    }

    const reshare = req.body?.reshare !== false;
    let shareResult = null;
    if (reshare && (created.conversation_id || created.guest_session_id)) {
      req.body = {
        kind,
        quoteId: created.id,
        conversationId: created.conversation_id,
        guestSessionId: created.guest_session_id,
        businessId: created.business_id,
        helperId: created.helper_id,
        preface: `Updated quote (v${nextVersion}): ${title}`,
      };
      // Delegate to shareQuote logic inline via recursive call pattern — call share internals
      const card = toPublicQuoteCard(kind, created);
      const marker = buildQuoteMarker({
        kind,
        id: created.id,
        status: created.status,
        totalCents: created.total_cents,
        title,
        validUntil: created.valid_until,
        version: nextVersion,
      });
      const content = buildShareMessageContent({
        marker,
        title,
        totalCents: created.total_cents,
        currency: created.currency_code,
        tPreface: `Updated quote (v${nextVersion}): ${title}`,
      });
      const senderName =
        (access.business && access.business.business_name) ||
        `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() ||
        'Provider';
      let message = null;
      if (created.conversation_id) {
        message = await postConversationMessage({
          conversationId: created.conversation_id,
          senderId: userId,
          content,
          senderName,
          isProfileChat: true,
          businessId: created.business_id,
        });
      } else if (created.guest_session_id) {
        message = await postGuestMessage({
          guestSessionId: created.guest_session_id,
          senderName,
          content,
          helperId: created.helper_id,
        });
      }
      shareResult = { marker, message, content, quote: card };
    }

    return res.status(201).json({
      quote: toPublicQuoteCard(kind, created),
      parentId: String(parent.id),
      share: shareResult,
    });
  } catch (err) {
    if (err instanceof AppError && err.status<500) return bad(res,err.status,err.message,err.code);
    next(err);
  }
};

/**
 * POST /api/chat/quotes/:kind/:id/schedule
 * After accept: create pending booking/appointment linked to quote.
 */
exports.scheduleFromQuote = async (req, res, next) => {
  try {
    const kind = String(req.params.kind || '').toLowerCase();
    if (!QUOTE_KINDS.has(kind)) return bad(res, 400, 'Invalid kind');
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      return bad(res, 400, 'clientRequestId must be a valid UUID', 'validation_failed');
    }
    const quote = await loadQuote(kind, req.params.id);
    if (!quote) return bad(res, 404, 'Quote not found', 'not_found');

    const chatStatus = toChatStatus(kind, quote.status);
    if (chatStatus !== 'accepted') {
      return bad(res, 409, 'Quote must be accepted before scheduling', 'not_accepted');
    }

    // An accepted quote past its valid_until must not be schedulable at a
    // stale price: fail closed with 409. The chatQuoteExpiry sweeper flips
    // such rows to 'expired', but the check here is the enforcement point
    // (it also covers rows the sweeper has not visited yet).
    if (isQuoteExpired(quote)) {
      return bad(res, 409, 'This quote has expired and can no longer be scheduled', 'quote_expired');
    }

    const token = String(req.body?.token || '').trim();
    const userId = req.user?.id;
    let guest = req.guestSession || null;
    if (!guest && !userId) {
      const extracted = guestProfileVerify.extractGuestAuth(req);
      if (extracted.token && extracted.sessionId) {
        guest = await guestProfileVerify.loadVerifiedGuestSession(extracted.token, extracted.sessionId);
      }
    }

    let allowed = false;
    let participantConversation = null;
    if (matchesBearerToken(token, quote.token)) allowed = true; // legacy marker dual-read (D-2822)
    if (userId && quote.conversation_id) {
      const conv = await assertConversationParticipant(userId, quote.conversation_id, { writable: true });
      participantConversation = conv;
      if (conv && String(conv.customer_id) === String(userId)) allowed = true;
    }
    if (guest && quote.guest_session_id && String(guest.id) === String(quote.guest_session_id)) {
      allowed = true;
    }
    if (!allowed) {
      if (!userId && !guest) return bad(res, 401, 'Sign in or verify as guest', 'verify_required');
      return bad(res, 403, 'Not allowed', 'forbidden');
    }

    // Optional: block schedule until required agreements are accepted
    {
      const gate = await checkScheduleAgreementGate(pool, {
        conversationId: quote.conversation_id,
        guestSessionId: quote.guest_session_id,
      });
      if (gate.blocked) {
        return bad(res, 409, 'Accept the required agreement before scheduling', 'agreement_required', { agreements: gate.agreements });
      }
    }


    let booking = await loadLinkedBooking(quote);
    let replayed = Boolean(booking);
    if (!booking && clientRequestId) {
      const scopeColumn = quote.conversation_id ? 'conversation_id' : 'guest_session_id';
      const scopeValue = quote.conversation_id || quote.guest_session_id;
      if (scopeValue) {
        const { rows } = await pool.query(
          `SELECT * FROM booking_requests
            WHERE ${scopeColumn} = $1 AND client_request_id = $2
            LIMIT 1`,
          [scopeValue, clientRequestId],
        );
        booking = rows[0] || null;
        replayed = Boolean(booking);
      }
    }

    const body = req.body || {};
    const date = String(body.requestedDate || body.date || booking?.requested_date || '').slice(0, 10);
    const start = String(body.requestedStartTime || body.start || booking?.requested_start_time || '').slice(0, 8);
    const end = String(body.requestedEndTime || body.end || booking?.requested_end_time || '').slice(0, 8);
    if (!date || !start || !end) {
      return bad(res, 400, 'requestedDate, start, and end are required', 'validation_failed');
    }

    const serviceName = String(
      body.serviceName || body.service_name || booking?.service_name || quote.title || 'Quoted service',
    ).trim().slice(0, 200);
    const description = [
      `source=quote_schedule`,
      `quote_kind=${kind}`,
      `quote_id=${quote.id}`,
      body.description ? String(body.description).slice(0, 500) : null,
    ].filter(Boolean).join(' | ');

    let helperId =
      kind === 'helper'
        ? quote.helper_id
        : body.helperId || body.helper_id || null;
    const businessId =
      kind === 'business'
        ? quote.business_id
        : body.businessId ?? body.business_id ?? null;

    if (businessId && !helperId) {
      const biz = await pool.query('SELECT user_id FROM businesses WHERE id = $1', [businessId]);
      helperId = biz.rows[0]?.user_id;
    }
    if (!helperId) return bad(res, 400, 'Could not resolve helper for booking', 'validation_failed');

    // Review P1-6-F03: the helper's "allow booking" privacy switch must be
    // enforced on quote-schedule too. Skipped for business quotes the same
    // way bookingController does: business bookings follow the business's
    // own listing state instead of the helper's privacy switch.
    if (kind === 'helper' && !businessId) {
      const prefRes = await pool.query(
        'SELECT COALESCE(allow_booking, TRUE) AS allow_booking FROM helper_profiles WHERE user_id = $1',
        [helperId],
      );
      if (prefRes.rows[0] && prefRes.rows[0].allow_booking === false) {
        return bad(res, 403, 'This helper is not taking bookings right now', 'BOOKING_DISABLED');
      }
    }

    // A quote schedule commits to a concrete time: verify it is truly free
    // before the request exists (skipped for idempotent replays).
    if (!replayed) {
      const slotCheck = await bookingLifecycle.validateBookingSlot({
        helperId: businessId ? null : helperId,
        businessId: businessId || null,
        date,
        start,
        end,
      });
      if (!slotCheck.ok) {
        return bad(res, 409, slotCheck.message || 'Requested time is not available', slotCheck.code, {
          reason: slotCheck.reason,
        });
      }
    }

    if (booking?.quote_id && (
      String(booking.quote_kind || '') !== kind
      || String(booking.quote_id) !== String(quote.id)
    )) {
      return bad(res, 409, 'Idempotency key is already used for another quote schedule', 'idempotency_conflict');
    }

    let bookingId = booking?.id || null;
    let appointmentId = null;
    if (booking?.appointment_id) appointmentId = booking.appointment_id;

    if (userId && !guest && !booking) {
      bookingId = crypto.randomUUID();
      const hours = 24;
      const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
      const { rows } = await withTransaction(pool, async (client) => {
        const inserted = await client.query(
        `INSERT INTO booking_requests (
           id, customer_id, helper_id, business_id, service_name, requested_date,
           requested_start_time, requested_end_time, service_location,
           description, expires_at, confirmation_hours,
           conversation_id, guest_session_id, quote_kind, quote_id, source, client_request_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (conversation_id, client_request_id)
         WHERE conversation_id IS NOT NULL AND client_request_id IS NOT NULL DO NOTHING
         RETURNING *`,
        [
          bookingId,
          userId,
          helperId,
          businessId || null,
          serviceName,
          date,
          start.length === 5 ? `${start}:00` : start,
          end.length === 5 ? `${end}:00` : end,
          null,
          description,
          expiresAt,
          hours,
          quote.conversation_id || null,
          quote.guest_session_id || null,
          kind,
          String(quote.id),
          'quote_schedule',
          clientRequestId,
        ],
        );
        if (inserted.rows.length) {
          await emitDomainEvent(client, 'booking.requested', serviceEventProps({ service_id: quote.service_id }), {
            userId,
            req,
          });
        }
        return inserted;
      }, 'quote_booking_requested_growth');
      booking = rows[0];
      if (!booking && clientRequestId) {
        const replay = await pool.query(
          `SELECT * FROM booking_requests
            WHERE conversation_id = $1 AND client_request_id = $2
            LIMIT 1`,
          [quote.conversation_id, clientRequestId],
        );
        booking = replay.rows[0] || null;
        replayed = Boolean(booking);
      }
      if (!booking) return bad(res, 500, 'Could not create booking request', 'booking_failed');
      bookingId = booking.id;
      try {
        if (!replayed) socketService.broadcastToUser(helperId, 'booking:requested', { booking });
      } catch { /* ignore */ }
    } else if (!booking) {
      // Guest path — reuse messenger booking helper.
      // P2-10-F03: create the durable booking_request FIRST so a later
      // appointment failure cannot orphan an appointment with no request row
      // (and the quote link below can never point at an appointment id).
      const chatBookingReq = require('./chatBookingRequestsController');
      let guestBooking = null;
      try {
        guestBooking = await chatBookingReq.createGuestChatBookingRequest({
          helperId,
          businessId,
          guestSessionId: guest?.id || quote.guest_session_id || null,
          serviceName,
          date,
          start,
          end,
          description,
          appointmentId: null,
          clientRequestId,
          source: 'quote_schedule',
          conversationId: quote.conversation_id || null,
        });
      } catch (e) {
        logger.error('[chatQuotes] guest booking_request create failed', { error: e.message });
        return bad(res, 500, 'Could not create booking', 'booking_failed');
      }
      if (!guestBooking?.id) {
        return bad(res, 500, 'Could not create booking', 'booking_failed');
      }
      const startIso = body.startIso || `${date}T${start.length === 5 ? start + ':00' : start}`;
      const endIso = body.endIso || `${date}T${end.length === 5 ? end + ':00' : end}`;
      const { createAiBookingFromAction } = require('./chatController');
      const guestName = guest?.guest_name || '';
      const guestEmail = guest?.guest_email || '';
      const threadId = `quote:${kind}:${quote.id}:${date}|${start}|${end}`;
      const result = await createAiBookingFromAction(
        {
          guest_name: guestName,
          guest_email: guestEmail,
          service_description: serviceName,
          scheduled_start_time: startIso,
          scheduled_end_time: endIso,
          estimated_duration_minutes: 60,
          customer_notes: description,
        },
        helperId,
        threadId,
        null,
        { name: guestName, email: guestEmail },
      );
      if (!result?.ok) {
        if (result?.reason === 'conflict') {
          return res.status(409).json({ error: 'That time is no longer available', code: 'conflict' });
        }
        return bad(res, 500, 'Could not create booking', 'booking_failed');
      }
      appointmentId = result.appointment?.id;
      // Link the appointment (and this quote) back to the durable request.
      const linked = await chatBookingReq
        .linkBookingToChat(guestBooking.id, {
          appointmentId,
          quoteKind: kind,
          quoteId: String(quote.id),
          source: 'quote_schedule',
        })
        .catch((e) => {
          logger.warn('[chatQuotes] guest booking link failed', { error: e.message });
          return null;
        });
      bookingId = guestBooking.id;
      booking = linked || { ...guestBooking, appointment_id: appointmentId };
    }

    if (!booking) return bad(res, 500, 'Could not create booking request', 'booking_failed');

    const table = kind === 'business' ? 'business_quotes' : 'helper_quotes';
    const linkedBookingId = booking.id || bookingId;
    const linkedAppointmentId = appointmentId || booking.appointment_id || null;
    if (
      String(quote.booking_request_id || '') !== String(linkedBookingId || '')
      || String(quote.appointment_id || '') !== String(linkedAppointmentId || '')
    ) {
      await pool.query(
        `UPDATE ${table}
            SET booking_request_id = COALESCE($2, booking_request_id),
                appointment_id = COALESCE($3, appointment_id),
                updated_at = NOW()
          WHERE id = $1`,
        [quote.id, linkedBookingId, linkedAppointmentId],
      );
    }

    const chatBookingReq = require('./chatBookingRequestsController');
    const bookingMarker = linkedBookingId
      ? chatBookingReq.buildBookingRequestMarker({
          id: linkedBookingId,
          status: booking.status || 'pending',
          date: booking.requested_date || date,
          start: booking.requested_start_time || start,
          end: booking.requested_end_time || end,
          serviceName: booking.service_name || serviceName,
        })
      : '';
    const statusLabel = `Appointment requested from quote: ${quote.title || 'Quote'} · ${date} ${start}–${end}`;
    const threadContent = bookingMarker ? `${bookingMarker}
${statusLabel}` : statusLabel;
    if (!replayed) {
      await emitQuoteStatusToThread({
        conversationId: quote.conversation_id,
        guestSessionId: quote.guest_session_id,
        helperId,
        customerId: userId || null,
        content: threadContent,
        meta: {
          quoteKind: kind,
          quoteId: String(quote.id),
          quoteStatus: 'scheduled',
          bookingId: linkedBookingId,
          appointmentId: linkedAppointmentId,
        },
      });
    }

    if (quote.conversation_id && userId) {
      try {
        await postConversationMessage({
          conversationId: quote.conversation_id,
          senderId: userId,
          content: `[quote_status:${kind}|${quote.id}|scheduled]
${threadContent}`,
          senderName: 'Customer',
          isProfileChat: true,
          businessId: quote.business_id,
          clientMessageId: clientRequestId,
          recipientIds: [participantConversation?.customer_id, participantConversation?.helper_id, quote.customer_id, quote.helper_id],
        });
      } catch { /* ignore */ }
    } else if (quote.guest_session_id && guest) {
      try {
        await postGuestMessage({
          guestSessionId: quote.guest_session_id,
          senderName: guest.guest_name || 'Guest',
          content: `[quote_status:${kind}|${quote.id}|scheduled]\n${threadContent}`,
          helperId,
          senderType: 'guest',
          clientMessageId: clientRequestId,
        });
      } catch { /* ignore */ }
    }

    return res.status(replayed ? 200 : 201).json({
      success: true,
      bookingId: linkedBookingId,
      appointmentId: linkedAppointmentId,
      booking,
      quote: toPublicQuoteCard(kind, { ...quote, booking_request_id: linkedBookingId, appointment_id: linkedAppointmentId }),
      idempotent: replayed,
    });
  } catch (err) {
    if (err.code === 'SCHEDULING_CONFLICT') {
      return res.status(409).json({ error: 'That time is no longer available', code: 'conflict' });
    }
    next(err);
  }
};

/**
 * GET /api/chat/quotes/list — provider lists quotes shareable in a thread context
 */
exports.listForThread = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_error');
    const kind = String(req.query.kind || '').toLowerCase();
    const businessId = req.query.businessId || req.query.business_id || null;
    const limit = Math.min(parseInt(req.query.limit, 10) || 30, 100);

    if (kind === 'business') {
      if (!businessId) return bad(res, 400, 'businessId required');
      const access = await assertProviderAccess(userId, { kind, businessId });
      if (!access.ok) return bad(res, access.status, access.error);
      const { rows } = await pool.query(
        `SELECT * FROM business_quotes
          WHERE business_id = $1 AND superseded_at IS NULL
            AND status IN ('draft','sent','approved','declined')
          ORDER BY updated_at DESC NULLS LAST, created_at DESC
          LIMIT $2`,
        [businessId, limit],
      );
      return res.json({ quotes: rows.map((r) => toPublicQuoteCard('business', r)), newQuoteCurrency: PLATFORM_CURRENCY_MINOR_UNITS[access.business.currency_code]===2?access.business.currency_code:null });
    }

    // helper
    const { rows } = await pool.query(
      `SELECT * FROM helper_quotes
        WHERE helper_id = $1 AND superseded_at IS NULL
          AND status IN ('draft','sent','accepted','declined')
        ORDER BY updated_at DESC NULLS LAST, created_at DESC
        LIMIT $2`,
      [userId, limit],
    );
    return res.json({ quotes: rows.map((r) => toPublicQuoteCard('helper', r)), newQuoteCurrency:'USD' });
  } catch (err) {
    next(err);
  }
};

function historyQuote(kind, row) {
  const card = toPublicQuoteCard(kind, row);
  if (!card) return null;
  return {
    ...card,
    status: row.superseded_at ? 'superseded' : card.status,
    recipient_name: row.recipient_name || row.client_name || row.guest_name || null,
    job_id: row.history_job_id || row.job_id || null,
    job_title: row.job_title || null,
    business_id: row.business_id || null,
    business_name: row.business_name || null,
    business_workspace_conversation_id: row.business_workspace_conversation_id || null,
  };
}

/** GET /api/chat/quotes/history — sent quotes for the signed-in provider. */
exports.listHistory = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_error');

    const kind = String(req.query.kind || 'all').toLowerCase();
    if (!['all', 'helper', 'business'].includes(kind)) {
      return bad(res, 400, 'kind must be all, helper, or business', 'validation_failed');
    }
    const businessId = req.query.businessId || req.query.business_id || null;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const history = [];

    if (kind === 'all' || kind === 'helper') {
      const { rows } = await pool.query(
        `SELECT hq.*,
                COALESCE(NULLIF(hq.client_name, ''), NULLIF(g.guest_name, ''),
                         NULLIF(TRIM(CONCAT(cu.first_name, ' ', cu.last_name)), ''), ${contactRead.encrypted ? "'Customer'" : 'cu.email'}) AS recipient_name,
                COALESCE(hq.job_id, c.job_id) AS history_job_id,
                j.title AS job_title,
                NULL::INTEGER AS business_id,
                NULL::TEXT AS business_name
           FROM helper_quotes hq
           LEFT JOIN guest_profile_chat_inbound g ON g.id = hq.guest_session_id
           LEFT JOIN conversations c ON c.id = hq.conversation_id
           LEFT JOIN users cu ON cu.id = COALESCE(hq.client_user_id, c.customer_id)
           LEFT JOIN jobs j ON j.id = COALESCE(hq.job_id, c.job_id)
          WHERE hq.helper_id = $1 AND hq.status <> 'draft'
          ORDER BY hq.updated_at DESC NULLS LAST, hq.created_at DESC
          LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      );
      history.push(...rows.map((row) => historyQuote('helper', row)));
    }

    if (kind === 'all' || kind === 'business') {
      const { rows: accessibleBusinesses } = await pool.query(
        `SELECT DISTINCT b.id
           FROM businesses b
          WHERE b.is_active = TRUE
            AND (b.user_id = $1 OR EXISTS (
              SELECT 1 FROM business_members bm
               WHERE bm.business_id = b.id AND bm.member_id = $1 AND bm.status = 'active'
                 AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
                 AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
            ))
            AND ($2::INTEGER IS NULL OR b.id = $2::INTEGER)`,
        [userId, businessId ? parseInt(businessId, 10) || null : null],
      );
      const businessIds = accessibleBusinesses.map((row) => row.id);
      if (businessId && !businessIds.some((id) => String(id) === String(businessId))) {
        return bad(res, 403, 'Not allowed for this business', 'forbidden');
      }
      if (businessIds.length) {
        const { rows } = await pool.query(
          `SELECT bq.*, b.business_name,
                  COALESCE(NULLIF(bq.client_name, ''), NULLIF(g.guest_name, ''),
                           NULLIF(TRIM(CONCAT(cu.first_name, ' ', cu.last_name)), ''), ${contactRead.encrypted ? "'Customer'" : 'cu.email'}) AS recipient_name,
                  c.job_id AS history_job_id,
                  j.title AS job_title,
                  bc.id AS business_workspace_conversation_id
             FROM business_quotes bq
             JOIN businesses b ON b.id = bq.business_id
             LEFT JOIN guest_profile_chat_inbound g ON g.id = bq.guest_session_id
             LEFT JOIN conversations c ON c.id = bq.conversation_id
             LEFT JOIN business_conversations bc
               ON bc.business_id = bq.business_id
              AND bc.legacy_conversation_id = bq.conversation_id
             LEFT JOIN users cu ON cu.id = c.customer_id
             LEFT JOIN jobs j ON j.id = c.job_id
            WHERE bq.business_id = ANY($1::INTEGER[]) AND bq.status <> 'draft'
            ORDER BY bq.updated_at DESC NULLS LAST, bq.created_at DESC
            LIMIT $2 OFFSET $3`,
          [businessIds, limit, offset],
        );
        history.push(...rows.map((row) => historyQuote('business', row)));
      }
    }

    history.sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));
    return res.json({ quotes: history.slice(0, limit) });
  } catch (err) {
    next(err);
  }
};

/** GET /api/chat/quotes/guest-history — quotes belonging to the verified guest session. */
exports.listGuestHistory = async (req, res, next) => {
  try {
    const guest = req.guestSession;
    if (!guest?.id) return bad(res, 401, 'Verify your email to view quote history', 'verify_required');

    const [helperQuotes, businessQuotes] = await Promise.all([
      pool.query(
        `SELECT hq.*, COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), ${contactRead.encrypted ? "'Helper'" : 'u.email'}) AS provider_name
           FROM helper_quotes hq
           JOIN users u ON u.id = hq.helper_id
          WHERE hq.guest_session_id = $1 AND hq.status <> 'draft'
          ORDER BY hq.created_at DESC`,
        [guest.id],
      ),
      pool.query(
        `SELECT bq.*, b.business_name AS provider_name
           FROM business_quotes bq
           JOIN businesses b ON b.id = bq.business_id
          WHERE bq.guest_session_id = $1 AND bq.status <> 'draft'
          ORDER BY bq.created_at DESC`,
        [guest.id],
      ),
    ]);

    const quotes = [
      ...helperQuotes.rows.map((row) => ({ ...historyQuote('helper', row), provider_name: row.provider_name })),
      ...businessQuotes.rows.map((row) => ({ ...historyQuote('business', row), provider_name: row.provider_name })),
    ].filter(Boolean).sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));

    return res.json({ quotes });
  } catch (err) {
    next(err);
  }
};
