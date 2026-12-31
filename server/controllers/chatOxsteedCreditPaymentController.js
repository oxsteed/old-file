'use strict';
const guestMessageEncryption = require('../security/guestProfileMessageEncryption');
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

const pool = require('../db');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const creditService = require('../services/oxsteedCreditService');
const {
  spendWithCreditInTransaction,
  resolveSpendParticipant,
} = require('../services/creditSpendAdapter');
const quotePolicy=require('../services/businessOwner/policyService');
const { PLATFORM_CURRENCY_MINOR_UNITS } = require('../utils/platformCurrencies');
const { canAccessBusinessThread } = require('../services/businessMemberScope');
const {
  assertConversationParticipant,
  assertGuestInquiryAccess,
  isProviderOnConversation,
  isCustomerOnConversation,
} = require('../services/chatThreadAccess');
const {
  buildPopMarker,
  buildPopShareContent,
  toPublicPopCard,
  redactPopForLog,
} = require('../services/chatProofOfPayment');
const {
  CREDIT_PAY_METHOD,
  sameChatId, validChatQuoteTuple, sameChatQuote, chatPaymentPayeeMatches, bindChatPaymentQuote, chatQuoteMatchesPayment,
  normalizeCreditPayPayload,
  normalizePaymentRequestPayload,
  buildPaymentRequestMarker,
  buildPaymentRequestShareContent,
  toPublicPaymentRequestCard,
  canPayWithOxsteedCredit,
  deriveQuotePaymentStatus,
  assertMembershipForCustomerPay,
  resolveChatPurchaseOrderType,
  normalizeCreditRefundPayload,
  buildCreditRefundMarker,
  buildCreditRefundShareContent,
  toPublicCreditRefundCard,
  chatPayJournalKey,
  chatRefundJournalKey,
  chatRequestStoredKey,
  chatRequestMessageClientId,
  chatPayMessageClientId,
  chatRefundMessageClientId,
  legacyChatRequestMessageClientId,
} = require('../services/chatOxsteedCreditPayment');
const {
  findChatPayReplay,
  legacyChatPayJournalOurs,
  findChatRefundReplay,
  legacyChatRefundJournalOurs,
  findChatRequestReplay,
} = require('../services/chatCreditIdempotency');
const {
  paymentRequestExpiresAt,
  isPaymentRequestExpired,
  closePaymentRequestAsPaid,
} = require('../services/chatPaymentRequestExpiry');
const { mirrorLegacyMessage } = require('../services/businessConversationSync');
const { enqueueConversationMessageNotifications, resolveConversationRecipients } = require('../services/messageNotificationService');
const { isQuoteExpired } = require('../services/chatQuotes');
const { isImpersonatedRequest } = require('../middleware/rejectImpersonated');
const { notifyRefundIssued } = require('../services/refundNotification');
const { creditRemainder } = require('../utils/creditRemainder');

function bad(res, status, error, code, extra = {}) {
  return res.status(status).json({ error, code: code || 'error', ...extra });
}

function requestIp(req) {
  return (
    req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() ||
    req.ip ||
    req.socket?.remoteAddress ||
    null
  );
}

async function postConversationMessage(client, {
  conversationId,
  senderId,
  content,
  senderName,
  businessId = null,
  clientMessageId = null,
  recipientIds = null,
  stageRequestEffects = null,
}) {
  const staged=primaryMessageEncryption.STAGE_PRIMARY_MESSAGES;
  // Charge/refund have their own ledger and postcommit proof still pending.
  // Only the exact reviewed non-spending request caller owns these effects.
  if (staged && (!client || !Array.isArray(stageRequestEffects) || !clientMessageId))
    throw new AppError('Payment message path is unavailable',503,'payment_message_stage_unavailable');
  const db = client || pool;
  const { rows } = await primaryMessageEncryption.insertMessage(db, 'artifact', Boolean(client),
    [conversationId, senderId, content, clientMessageId],
  );
  let messageRow = rows[0];
  const replayed = !messageRow && Boolean(clientMessageId);
  if (staged && !messageRow) throw new AppError('Payment request message key conflicts',409,'chat_idempotency_conflict');
  if (!messageRow && clientMessageId) {
    const replay = await db.query(
      `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages WHERE conversation_id = $1 AND client_message_id = $2`,
      [conversationId, clientMessageId],
    );
    messageRow = replay.rows[0] ? primaryMessageEncryption.present(replay.rows[0], conversationId) : undefined;
  }
  if (!messageRow) throw new Error('Failed to create chat payment message');
  if (replayed) return { ...messageRow, sender_name: senderName };
  await db.query(
    'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
    [conversationId],
  );
  const message = { ...messageRow, sender_name: senderName };
  await enqueueConversationMessageNotifications({
    dbClient: db,
    conversationId,
    messageId: messageRow.id,
    senderId,
    senderName,
    body: content,
    actionUrl: `/messages/${conversationId}`,
    recipientIds,
    bestEffort: !staged,
  });
  const emit=async()=>{
  try {
    socketService.broadcastToConversation(conversationId, 'message:new', { conversationId, message });
    socketService.broadcastToConversation(conversationId, 'profile_chat:new_message', {
      conversationId,
      message,
      senderName,
    });
  } catch (e) {
    logger.warn('[chatCreditPay] socket emit failed', staged ? {} : { error: e.message });
  }
  try {
    await mirrorLegacyMessage?.({
      legacyConversationId: conversationId,
      businessId,
      message,
      senderName,
    });
  } catch (e) {
    logger.warn('[chatCreditPay] business mirror failed', staged ? {} : { error: e.message });
  }
  };
  if (staged) stageRequestEffects.push(emit);
  else await emit();
  return message;
}

async function postGuestMessage({
  guestSessionId,
  senderName,
  content,
  helperId,
  senderType = 'helper',
  clientMessageId = null,
}) {
  const { rows } = await guestMessageEncryption.insertGuestMessage(pool, 'artifact', [guestSessionId, senderType, senderName, content, clientMessageId]);
  let msg = rows[0];
  const replayed = !msg && Boolean(clientMessageId);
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
  if (!msg) throw new Error('Failed to create guest chat payment message');
  if (replayed) return msg;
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
    logger.warn('[chatCreditPay] guest socket emit failed', { error: e.message });
  }
  return msg;
}


/**
 * Resolve an active OxSteed Credit partner for a chat payee.
 * 1) Direct business_id on partners
 * 2) Helper → owned/member businesses that have an active partner (documented fallback)
 */
async function resolveCreditPartner({ businessId, helperId, client = pool } = {}) {
  const db = client || pool;

  async function partnerForBusiness(bizId) {
    if (!bizId) return null;
    const { rows } = await db.query(
      `SELECT p.id, p.restaurant_id, p.business_id, p.status, p.settlement_currency_code
         FROM oxsteed_credit_partners p
         JOIN food_restaurants fr ON fr.id = p.restaurant_id
        WHERE p.business_id = $1
          AND p.status = 'active'
          AND fr.status = 'active'
        ORDER BY p.updated_at DESC NULLS LAST
        LIMIT 1`,
      [bizId],
    );
    return rows[0] || null;
  }

  if (businessId) {
    const partner = await partnerForBusiness(businessId);
    if (partner) {
      return { ok: true, partner, resolvedBusinessId: businessId, resolution: 'business_id' };
    }
  }

  if (helperId) {
    const { rows: bizRows } = await db.query(
      `SELECT b.id
         FROM businesses b
        WHERE b.is_active = TRUE
          AND (
            b.user_id = $1
            OR EXISTS (
              SELECT 1 FROM business_members bm
               WHERE bm.business_id = b.id
                 AND bm.member_id = $1
                 AND bm.status = 'active'
                 AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
                 AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
            )
          )
        ORDER BY b.is_primary DESC NULLS LAST, b.updated_at DESC NULLS LAST
        LIMIT 25`,
      [helperId],
    );
    for (const row of bizRows) {
      const partner = await partnerForBusiness(row.id);
      if (partner) {
        return {
          ok: true,
          partner,
          resolvedBusinessId: row.id,
          resolution: 'helper_linked_business',
        };
      }
    }
  }

  if (!businessId && !helperId) {
    return {
      ok: false,
      code: 'credit_provider_not_eligible',
      error:
        'This provider cannot receive OxSteed Credit. Credit payments require an eligible partner business.',
    };
  }
  return {
    ok: false,
    code: 'credit_provider_not_eligible',
    error:
      'This provider is not enrolled to receive OxSteed Credit. Ask them to link an eligible partner business, or use another payment method / upload proof of payment.',
  };
}

/**
 * Resolve a chat payee to a Credit participant via the shared spend adapter.
 * Locked decision #8: chat works without a restaurant row — resolution goes
 * through credit_participants, not oxsteed_credit_partners.restaurant_id.
 *
 * Tries in order: direct business participant → direct helper participant →
 * helper's businesses as business participants. Returns { participantRef,
 * partnerId } or throws credit_provider_not_eligible.
 */
async function resolveChatParticipant({ businessId, helperId, client = pool } = {}) {
  const db = client || pool;

  async function tryParticipant(type, subjectId) {
    if (subjectId === null || subjectId === undefined) return null;
    try {
      const resolved = await resolveSpendParticipant(db, { type, subjectId: String(subjectId) }, 'chat');
      return { participantRef: { type, subjectId: String(subjectId) }, partnerId: resolved.partnerId };
    } catch (e) {
      if (e.code === 'credit_participant_not_found') return null;
      throw e;
    }
  }

  if (businessId) {
    const found = await tryParticipant('business', businessId);
    if (found) return found;
    throw new AppError('This business is not enrolled for OxSteed Credit',403,'credit_provider_not_eligible');
  }

  if (helperId) {
    const found = await tryParticipant('helper', helperId);
    if (found) return found;

    // Fallback: helper's businesses as business participants.
    const { rows: bizRows } = await db.query(
      `SELECT b.id
         FROM businesses b
        WHERE b.is_active = TRUE
          AND (
            b.user_id = $1
            OR EXISTS (
              SELECT 1 FROM business_members bm
               WHERE bm.business_id = b.id
                 AND bm.member_id = $1
                 AND bm.status = 'active'
                 AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
                 AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
            )
          )
        ORDER BY b.is_primary DESC NULLS LAST, b.updated_at DESC NULLS LAST
        LIMIT 25`,
      [helperId],
    );
    for (const row of bizRows) {
      const bizFound = await tryParticipant('business', row.id);
      if (bizFound) return bizFound;
    }
  }

  throw new AppError(
    'This provider is not enrolled to receive OxSteed Credit. Ask them to enroll as a Credit participant, or use another payment method / upload proof of payment.',
    403,
    'credit_provider_not_eligible'
  );
}

async function loadPartnerAllowedOrderTypes(partnerId, client = pool) {
  if (!partnerId) return [];
  try {
    const { rows } = await client.query(
      `SELECT a.allowed_order_types
         FROM oxsteed_credit_partner_agreements a
        WHERE a.partner_id = $1
          AND a.status = 'active'
          AND a.starts_at <= NOW()
          AND (a.ends_at IS NULL OR a.ends_at > NOW())
        ORDER BY a.version DESC
        LIMIT 1`,
      [partnerId],
    );
    return rows[0]?.allowed_order_types || [];
  } catch (err) {
    logger.error('[chatCreditPay] partner agreement lookup failed', {
      partnerId,
      error: err.message,
    });
    // An empty allow-list means unrestricted in the agreement model. Never
    // use that meaning when the lookup itself failed: payment must fail closed
    // until the agreement can be read authoritatively.
    throw new AppError(
      'Credit partner agreement is temporarily unavailable. Please retry.',
      503,
      'credit_agreement_unavailable',
    );
  }
}

async function loadPaymentRequest(id, client = pool) {
  const { rows } = await client.query('SELECT * FROM chat_payment_requests WHERE id = $1', [id]);
  return rows[0] || null;
}

// P2-10-F07: resolve a caller-supplied quote reference to its owning thread
// so payment metadata can never be attached to an unrelated quote.
async function loadChatQuote(quoteKind, quoteId, client = pool, lock = false) {
  if (!quoteKind || quoteId == null || String(quoteId).trim() === '') return null;
  const table = quoteKind === 'business' ? 'business_quotes' : 'helper_quotes';
  const idParam = quoteKind === 'business' ? '$1::bigint' : '$1';
  // Fix12 B: helper_quotes has no business_id and business_quotes
  // has no helper_id; selecting both poisoned the pay transaction
  // (the catch swallowed the error, Postgres aborted the txn, and
  // the message insert then failed). Select per kind.
  const ownerColumns = quoteKind === 'business'
    ? 'business_id, NULL::uuid AS helper_id, currency_code,version,approved_by,approved_total_cents,created_by'
    : 'NULL::bigint AS business_id, helper_id, currency_code';
  const { rows } = await client.query(
    `SELECT id, conversation_id, guest_session_id, ${ownerColumns},
            status, total_cents, amount_paid_cents,superseded_at
       FROM ${table} WHERE id = ${idParam} LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [String(quoteId)],
  ).catch(() => ({ rows: [] }));
  return rows[0] || null;
}

async function requireExactPaymentQuote(client,context) {
  if (!validChatQuoteTuple(context.quoteKind,context.quoteId))
    throw new AppError('Invalid payment quote reference',409,'quote_thread_mismatch');
  if (!context.quoteKind) return null;
  const policy=context.quoteKind==='business'&&!context.refund?await quotePolicy.lockQuotePolicy(client,context.businessId):null;
  const quote=await loadChatQuote(context.quoteKind,context.quoteId,client,true);
  if (!chatQuoteMatchesPayment(quote,context))
    throw new AppError('Quote does not match this payment context',409,'quote_thread_mismatch');
  if (PLATFORM_CURRENCY_MINOR_UNITS[quote.currency_code] !== 2 || quote.currency_code !== context.currency)
    throw new AppError('Quote currency cannot be verified for this payment',409,'quote_currency_unverified');
  if (!context.refund && (quote.superseded_at || !['sent','accepted','approved'].includes(quote.status)))
    throw new AppError('Quote is no longer payable',409,'quote_locked');
  if (policy) await quotePolicy.assertQuoteAcceptanceAllowed(client,quote,{policy});
  const total=Number(quote.total_cents), paid=Number(quote.amount_paid_cents??0), amount=context.amountCents;
  if (!Number.isSafeInteger(total)||total<0||!Number.isSafeInteger(paid)||paid<0||!Number.isSafeInteger(amount)||amount<=0
      || (context.refund ? paid < amount : paid+amount>total))
    throw new AppError('Quote payment exceeds verified balance',409,'quote_amount_mismatch');
  return quote;
}

async function updateQuotePaymentMetadata(client,context,amountCents,creditTxnId,decrement=false) {
  if (!context.quoteKind) return null;
  // The exact row was locked and ownership checked before any Credit
  // posting. Require the same row and full scoped identity on update.
  const table=context.quoteKind==='business'?'business_quotes':'helper_quotes';
  const owner=context.quoteKind==='business'?'business_id':'helper_id';
  const ownerId=context.quoteKind==='business'?context.businessId:context.helperId;
  const {rows}=await client.query(
    `UPDATE ${table} SET
       amount_paid_cents = ${decrement?'GREATEST(0,COALESCE(amount_paid_cents,0)-$2)':'COALESCE(amount_paid_cents,0)+$2'},
       updated_at=NOW()${decrement?'':', last_payment_method=$6,last_payment_at=NOW(),last_credit_txn_id=$7'}
      WHERE id=${context.quoteKind==='business'?'$1::bigint':'$1'}
        AND conversation_id=$3 AND guest_session_id IS NOT DISTINCT FROM $4
        AND ${owner}=$5 RETURNING id,total_cents,amount_paid_cents,status`,
    [String(context.quoteId),Math.round(amountCents),context.conversationId,context.guestSessionId??null,ownerId,
      ...(!decrement?[CREDIT_PAY_METHOD,String(creditTxnId)]:[])]);
  if (!rows[0]) throw new AppError('Payment quote changed',409,'quote_thread_mismatch');
  const row=rows[0],paymentStatus=deriveQuotePaymentStatus(row.total_cents,row.amount_paid_cents);
  await client.query(`UPDATE ${table} SET payment_status=$2 WHERE id=$1`,[row.id,paymentStatus]);
  return {...row,payment_status:paymentStatus};
}

/**
 * POST /api/chat/payments/oxsteed-credit
 * Auth customer pays provider via existing credit ledger; auto-posts confirmed POP.
 */
exports.payWithOxsteedCredit = async (req, res, next) => {
  try {
    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES)
      return bad(res,503,'Credit settlement messaging is unavailable','payment_message_stage_unavailable');
    const userId = req.user?.id;
    const gate = canPayWithOxsteedCredit({
      isAuthenticated: Boolean(userId),
      guestVerified: Boolean(req.guestSession),
      guestCreditAvailable: false,
    });
    if (!gate.ok) {
      return bad(res, 401, gate.message, gate.reason, { signInRequired: true });
    }

    const normalized = normalizeCreditPayPayload(req.body || {});
    if (normalized.error) return bad(res, 400, normalized.error, normalized.code);

    const conv = await assertConversationParticipant(userId, normalized.conversationId, { writable: true });
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');

    const member = assertMembershipForCustomerPay(userId, conv);
    if (!member.ok) return bad(res, 403, member.error, member.code);

    // Optional: bind to an existing payment request
    let paymentRequest = null;
    if (normalized.paymentRequestId) {
      paymentRequest = await loadPaymentRequest(normalized.paymentRequestId);
      if (!paymentRequest) return bad(res, 404, 'Payment request not found', 'not_found');
      if (String(paymentRequest.conversation_id) !== String(normalized.conversationId)) {
        return bad(res, 403, 'Payment request does not belong to this conversation', 'forbidden');
      }
      // Status/expiry/amount gates run after the replay probe below
      // (fix12 B): a bound retry of a completed pay must return the
      // original POP, not 409 on the now-paid request.
    }

    // Dec 1 audit batch (A3, decision 3): the payee is pinned. Client-
    // supplied payee ids are ignored entirely: the payment request's
    // helper/business win when a request is bound, otherwise the
    // conversation's. If the request and the conversation disagree on the
    // payee, the payment is refused rather than paid to the wrong
    // provider (fail closed, money path).
    const businessId=conv.business_id??null,helperId=conv.helper_id??null;
    if(paymentRequest && (!chatPaymentPayeeMatches(paymentRequest,conv) || paymentRequest.guest_session_id!=null)) {
      return bad(res,409,'Payment request payee does not match this conversation','payee_mismatch');
    }
    const boundQuote=bindChatPaymentQuote(normalized,paymentRequest);
    if(!boundQuote) return bad(res,409,'Payment quote does not match this request','quote_thread_mismatch');
    const {quoteKind,quoteId}=boundQuote;
    const quoteContext={quoteKind,quoteId,conversationId:normalized.conversationId,guestSessionId:null,businessId,helperId,currency:normalized.currency,amountCents:normalized.amountCents};

    // Resolve the payee to a Credit participant (no restaurant row required).
    let participantRef;
    let partnerId;
    try {
      const resolved = await resolveChatParticipant({ businessId, helperId });
      participantRef = resolved.participantRef;
      partnerId = resolved.partnerId;
    } catch (e) {
      return bad(res, e.status || 403, e.message, e.code || 'credit_provider_not_eligible');
    }
    const allowedOrderTypes = await loadPartnerAllowedOrderTypes(partnerId);
    const chatOrderType = resolveChatPurchaseOrderType(allowedOrderTypes);

    // Fix12 B key planting: the journal key is scoped by payer +
    // conversation and carries only a hash of the raw user key, so
    // a planted deterministic key (food-order:<id>:oxsteed-credit)
    // or another payer's key can never block or replay this pay.
    const rawKey = normalized.idempotencyKey;
    const scopedKey = chatPayJournalKey(userId, normalized.conversationId, rawKey);
    const payReplayArgs = {
      payerId: userId,
      partnerId,
      conversationId: normalized.conversationId,
      paymentRequestId: paymentRequest?.id || null,
      amountCents: normalized.amountCents,
      currency: normalized.currency,
      rawKey,
    };

    if (paymentRequest) {
      // Replay probe before the status/expiry/amount gates: a bound
      // retry returns the original POP from the transaction below
      // instead of failing on the paid/expired request. A payload
      // conflict on the same operation identity still 409s here.
      let priorPay = null;
      try {
        priorPay = await findChatPayReplay(pool, payReplayArgs);
      } catch (err) {
        if (err instanceof AppError || err?.isOperational) {
          return bad(res, err.status || err.statusCode || 409, err.message, err.code || 'chat_idempotency_conflict');
        }
        throw err;
      }
      if (!priorPay) {
        if (paymentRequest.status !== 'open') {
          return bad(res, 409, 'Payment request is no longer open', 'invalid_status');
        }
        // P2-10-F01: a past-expiry request cannot be paid even if the sweeper
        // has not flipped it to 'expired' yet.
        if (isPaymentRequestExpired(paymentRequest)) {
          return bad(res, 410, 'Payment request has expired', 'payment_request_expired');
        }
        if (paymentRequest.currency !== normalized.currency) return bad(res,409,'Currency does not match payment request','currency_mismatch');
        if (Number(paymentRequest.amount_cents) !== Number(normalized.amountCents)) {
          return bad(res, 409, 'Amount does not match the payment request', 'amount_mismatch');
        }
      }
    }

    const senderName =
      `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Customer';
    const correlationId = `chat-credit-${scopedKey}`.slice(0, 160);
    const paidOn = new Date().toISOString().slice(0, 10);

    // A replay returns the original POP with no new POP, quote
    // increment or message (the phantom-replay defect inserted all
    // three beside a journal replay that moved no money).
    const replayResult = async (client, replay) => {
      const pop = replay.pop;
      if(!pop || !sameChatId(pop.conversation_id,quoteContext.conversationId) ||
         !sameChatId(pop.payment_request_id,paymentRequest?.id) ||
         !sameChatQuote(pop.quote_kind??null,pop.quote_id??null,quoteKind,quoteId) ||
         !chatPaymentPayeeMatches(pop,conv)) {
        throw new AppError('Payment retry belongs to a different context',409,'chat_idempotency_conflict');
      }
      let message = null;
      if (pop.message_id) {
        const { rows } = await client.query(
          `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages WHERE id = $1 AND conversation_id = $2`,
          [pop.message_id, normalized.conversationId],
        );
        message = rows[0] ? { ...primaryMessageEncryption.present(rows[0], normalized.conversationId), sender_name: senderName } : null;
      }
      const marker = buildPopMarker({
        id: pop.id,
        status: pop.status,
        amountCents: pop.amount_cents,
        paymentMethod: CREDIT_PAY_METHOD,
        transactionId: replay.creditTxnId,
        paidOn: pop.paid_on,
        quoteKind: pop.quote_kind,
        quoteId: pop.quote_id,
      });
      return {
        pop,
        message,
        marker,
        creditTxnId: replay.creditTxnId,
        quoteMeta: null,
        purchase: null,
        replayed: true,
      };
    };

    let result;
    try {
      result = await withTransaction(
        pool,
        async (client) => {
          // Serialize same-raw-key chat money operations so the
          // legacy check and the scoped posting are atomic against
          // other scoped writers.
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
            [`credit-raw-idem:${rawKey}`]);
          const priorPay = await findChatPayReplay(client, payReplayArgs);
          if (priorPay) return replayResult(client, priorPay);

          // Different keys can address the same open request. Serialize
          // them on that request before spending, after the replay probe.
          if (paymentRequest) {
            const { rows: [locked] } = await client.query(
              'SELECT * FROM chat_payment_requests WHERE id = $1 FOR UPDATE', [paymentRequest.id],
            );
            const pinned = ['conversation_id', 'guest_session_id', 'business_id', 'helper_id', 'quote_kind', 'quote_id', 'currency', 'amount_cents'];
            if (!locked || locked.status !== 'open' || isPaymentRequestExpired(locked)
                || pinned.some(field => !sameChatId(locked[field],paymentRequest[field]))
                || locked.currency !== normalized.currency) {
              throw new AppError('Payment request changed', 409, 'payment_request_changed');
            }
          }

          const lockedConv = await assertConversationParticipant(userId, normalized.conversationId,
            { writable: true, client, lock: true });
          if (!lockedConv || !chatPaymentPayeeMatches(lockedConv,conv) || !sameChatId(lockedConv.customer_id,conv.customer_id)) {
            throw new AppError('Conversation changed before payment',409,'payment_request_changed');
          }
          await requireExactPaymentQuote(client,quoteContext);

          const spendResult = await spendWithCreditInTransaction(client, {
            participantRef,
            customerId: userId,
            amountCents: normalized.amountCents,
            currency: normalized.currency,
            surface: 'chat',
            referenceType: 'chat_payment',
            referenceId: paymentRequest?.id || normalized.conversationId,
            idempotencyKey: scopedKey,
            actorUserId: userId,
            isImpersonated: !!req.isImpersonated,
            orderType: chatOrderType,
            category: 'chat_payment',
            correlationId,
            requestIp: requestIp(req),
            description: normalized.memo || `Chat payment${quoteId ? ` for quote ${quoteId}` : ''}`,
            metadata: {
              conversationId: normalized.conversationId,
              paymentRequestId: paymentRequest?.id || null,
              quoteKind,
              quoteId,
              helperId,
              businessId,
              channel: 'live_messenger',
              chatOrderTypeMapped: chatOrderType,
              partnerId,
            },
          });
          const purchase = spendResult.purchase;

          const creditTxnId =
            purchase?.transaction?.id != null
              ? String(purchase.transaction.id)
              : purchase?.id != null
                ? String(purchase.id)
                : null;

          if (!creditTxnId) throw new AppError('Missing purchase transaction', 409, 'credit_purchase_unconfirmed');

          // Honor a journal replay exactly like the pre-spend
          // replay check: original POP, no new POP/quote/message.
          // A replay with no POP aborts instead of phantom-posting.
          if (purchase?.replayed || purchase?.transaction?.replayed) {
            const replay = await findChatPayReplay(client, payReplayArgs);
            if (!replay || replay.creditTxnId !== creditTxnId) {
              throw new AppError(
                'Chat payment journal already posted without a payment record',
                409,
                'chat_journal_replay_without_record',
              );
            }
            return replayResult(client, replay);
          }
          // A legacy writer that committed this same pay under the
          // raw key while the scoped leg waited on account locks
          // means the money already moved: abort so the scoped leg
          // rolls back instead of double-debiting.
          if (await legacyChatPayJournalOurs(client, payReplayArgs)) {
            throw new AppError(
              'Chat payment journal already posted without a payment record',
              409,
              'chat_journal_replay_without_record',
            );
          }

          // Dec 1 audit batch (B9, D-1139): chat_proof_of_payments
          // .business_id is BIGINT since migration 20261202130100, so the
          // integer business id is stored directly (the old UUID-shape
          // gate silently wrote NULL for every real business).
          const popBusinessId =
            businessId != null && Number.isFinite(Number(businessId))
              ? Number(businessId)
              : null;

          const { rows: popRows } = await client.query(
            `INSERT INTO chat_proof_of_payments (
               conversation_id, business_id, helper_id,
               quote_kind, quote_id,
               amount_cents, currency, payment_method, transaction_id, paid_on, notes,
               submitted_by, submitted_by_guest, status,
               payment_request_id, credit_txn_id
             ) VALUES (
               $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,FALSE,'confirmed',$13,$14
             ) RETURNING *`,
            [
              normalized.conversationId,
              popBusinessId,
              helperId,
              quoteKind,
              quoteId,
              normalized.amountCents,
              normalized.currency,
              CREDIT_PAY_METHOD,
              creditTxnId,
              paidOn,
              normalized.memo,
              userId,
              paymentRequest?.id || null,
              creditTxnId,
            ],
          );
          const pop = popRows[0];

          if (paymentRequest) {
            // A zero-row close must roll back the entire transaction.
            const closed = await closePaymentRequestAsPaid(client, paymentRequest.id, {
              popId: pop.id,
              creditTxnId,
            });
            if (!closed) throw new AppError('Payment request changed', 409, 'payment_request_changed');
          }

          const quoteMeta=await updateQuotePaymentMetadata(client,quoteContext,normalized.amountCents,creditTxnId);

          const marker = buildPopMarker({
            id: pop.id,
            status: pop.status,
            amountCents: pop.amount_cents,
            paymentMethod: CREDIT_PAY_METHOD,
            transactionId: creditTxnId,
            paidOn,
            quoteKind,
            quoteId,
          });
          const content = buildPopShareContent({
            marker,
            amountCents: pop.amount_cents,
            paymentMethod: 'OxSteed Credit',
            preface: `Paid with OxSteed Credit`,
          });

          const message = await postConversationMessage(client, {
            conversationId: normalized.conversationId,
            senderId: userId,
            content,
            senderName,
            clientMessageId: chatPayMessageClientId(userId, normalized.conversationId, rawKey),
            recipientIds: [conv.customer_id, conv.helper_id],
          });
          await client.query(
            'UPDATE chat_proof_of_payments SET message_id = $1, updated_at = NOW() WHERE id = $2',
            [String(message.id), pop.id],
          );

          return {
            pop: { ...pop, message_id: String(message.id) },
            message,
            marker,
            creditTxnId,
            quoteMeta,
            purchase,
            replayed: false,
          };
        },
        'chat_oxsteed_credit_pay',
      );
    } catch (err) {
      if (err instanceof AppError || err?.isOperational) {
        return bad(res, err.status || err.statusCode || 400, err.message, err.code || 'credit_error', err.fields);
      }
      throw err;
    }

    logger.info('[chatCreditPay] paid', {
      pop: redactPopForLog(result.pop),
      creditTxnId: result.creditTxnId,
      conversationId: normalized.conversationId,
    });

    return res.status(result.replayed ? 200 : 201).json({
      pop: toPublicPopCard(result.pop),
      message: result.message,
      marker: result.marker,
      creditTransactionId: result.creditTxnId,
      replayed: Boolean(result.replayed),
      quotePayment: result.quoteMeta
        ? {
            quote_kind: quoteKind,
            quote_id: quoteId,
            amount_paid_cents: result.quoteMeta.amount_paid_cents,
            payment_status: result.quoteMeta.payment_status,
          }
        : null,
      method: CREDIT_PAY_METHOD,
    });
  } catch (err) {
    next(err);
  }
};

// Non-spending provider payment-request card. The real request row, exact
// existing financial reference, canonical destination and primary artifact
// are one transaction; no Credit posting, provider call or quote mutation.
async function stageConversationRequest(req,res,normalized) {
  const userId=req.user.id,conversationId=normalized.conversationId;
  const rawKey=normalized.idempotencyKey;
  const rawCurrency=String(req.body?.currency||'USD').trim().toUpperCase();
  const conflict=()=>new AppError('Payment request conflicts with existing record',409,'chat_idempotency_conflict');
  const denied=()=>new AppError('Only the current provider can request payment',403,'provider_only');
  if (req.impersonatedBy || isImpersonatedRequest(req)) throw denied();
  if (!rawKey || rawKey.length<8 || String(req.body.idempotencyKey||req.body.idempotency_key||'').trim()!==rawKey)
    return bad(res,400,'Payment request idempotency key is required','idempotency_required');
  if (rawCurrency!==normalized.currency || PLATFORM_CURRENCY_MINOR_UNITS[normalized.currency]!==2)
    return bad(res,400,'Unsupported payment request currency','invalid_currency');
  if ([normalized.memo,normalized.preface].some(value=>/\[(?:payment_req|pop|tip|credit_refund|quote):/i.test(value||'')))
    return bad(res,400,'Payment request contains a reserved artifact marker','validation_failed');
  const storedKey=chatRequestStoredKey('payment',userId,conversationId,rawKey);
  const messageClientId=chatRequestMessageClientId('payment',userId,conversationId,rawKey);
  const afterCommit=[];
  const outcome=await withTransaction(pool,async client=>{
    const {rows:[actor]}=await client.query('SELECT id,first_name,last_name FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[userId]);
    if(!actor)throw denied();
    const senderName=[actor.first_name,actor.last_name].filter(Boolean).join(' ')||'Provider';
    // Request before conversation lock follows the existing money path.
    // Scoped advisory serializes missing keys; old writers must drain.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[storedKey]);
    const prior=await findChatRequestReplay(client,{
      kind:'payment',userId,conversationId,guestSessionId:null,amountCents:normalized.amountCents,
      currency:normalized.currency,quoteKind:normalized.quoteKind,quoteId:normalized.quoteId,rawKey,
    });
    if(prior?.legacy)throw conflict();
    let payReq=prior?(await client.query('SELECT * FROM chat_payment_requests WHERE id=$1 FOR UPDATE',[prior.row.id])).rows[0]:null;
    if(prior&&!payReq)throw conflict();
    const conv=await assertConversationParticipant(userId,conversationId,{writable:true,client,lock:true});
    if(!conv || conv.status!=='active'||conv.archived_at||!conv.customer_id||sameChatId(userId,conv.customer_id))throw denied();
    // The participant helper admits site contacts; only the actual current
    // provider may issue a payment request. Ignore supplied payee overrides
    // exactly as the existing financial contract does.
    const businessId=conv.business_id??null,helperId=conv.helper_id??null;
    const parties=[...new Set([conv.customer_id,helperId].filter(Boolean))].sort();
    const {rows:retained}=await client.query(
      'SELECT id FROM users WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE ORDER BY id FOR SHARE NOWAIT',[parties]);
    if(retained.length!==parties.length)throw denied();
    if(businessId!=null){
      const {rows:[business]}=await client.query('SELECT user_id FROM businesses WHERE id=$1 AND is_active=TRUE FOR SHARE NOWAIT',[businessId]);
      if(!business)throw denied();
      for(const member of [...new Set([userId,helperId].filter(id=>id!=null&&!sameChatId(id,business.user_id)))].sort()){
        const {rows:[pin]}=await client.query(
          `SELECT member_id FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
             AND (expires_at IS NULL OR expires_at>clock_timestamp())
             AND (access_valid_until IS NULL OR access_valid_until>clock_timestamp()) FOR SHARE NOWAIT`,[businessId,member]);
        if(!pin)throw denied();
      }
      if(!await canAccessBusinessThread(userId,businessId,{assignedHelperId:helperId,action:'reply',client,fresh:true}))throw denied();
    }else if(!sameChatId(userId,helperId))throw denied();

    if(normalized.quoteKind){
      const kind=normalized.quoteKind;
      if((kind==='business')!==(businessId!=null)) throw new AppError('Quote does not match this payment context',409,'quote_thread_mismatch');
      const policy=kind==='business'?await quotePolicy.lockQuotePolicy(client,businessId):null;
      const {rows:[quote]}=kind==='business'
        ?await client.query('SELECT * FROM business_quotes WHERE id::text=$1 FOR SHARE NOWAIT',[normalized.quoteId])
        :await client.query('SELECT * FROM helper_quotes WHERE id::text=$1 FOR SHARE NOWAIT',[normalized.quoteId]);
      if(!chatQuoteMatchesPayment(quote,{quoteKind:kind,quoteId:normalized.quoteId,conversationId,guestSessionId:null,businessId,helperId})||
        (quote.client_user_id!=null&&!sameChatId(quote.client_user_id,conv.customer_id)))
        throw new AppError('Quote does not match this payment context',409,'quote_thread_mismatch');
      if(quote.currency_code!==normalized.currency)throw new AppError('Quote currency cannot be verified',409,'quote_currency_unverified');
      const {rows:[clock]}=await client.query('SELECT clock_timestamp() AS now');
      if(quote.superseded_at||isQuoteExpired(quote,clock.now)||!['sent','accepted','approved'].includes(quote.status))
        throw new AppError('Quote is no longer payable',409,'quote_locked');
      const total=Number(quote.total_cents),paid=Number(quote.amount_paid_cents);
      if(!Number.isSafeInteger(total)||!Number.isSafeInteger(paid)||paid<0||paid+normalized.amountCents>total)
        throw new AppError('Quote payment exceeds verified balance',409,'quote_amount_mismatch');
      if(policy)await quotePolicy.assertQuoteAcceptanceAllowed(client,quote,{policy});
    }

    const validRequest=row=>row&&sameChatId(row.requested_by,userId)&&sameChatId(row.conversation_id,conversationId)
      &&row.guest_session_id==null&&chatPaymentPayeeMatches(row,conv)
      &&sameChatQuote(row.quote_kind,row.quote_id,normalized.quoteKind,normalized.quoteId)
      &&row.request_type==='payment'&&row.idempotency_key===storedKey
      &&Number(row.amount_cents)===normalized.amountCents&&row.currency===normalized.currency
      &&row.memo===normalized.memo&&row.status==='open'&&row.expires_at!=null
      &&row.paid_pop_id==null&&row.paid_at==null&&row.credit_txn_id==null
      &&Number(row.refunded_amount_cents)===0&&row.refund_credit_txn_id==null&&row.refunded_at==null;
    const replayed=Boolean(payReq);
    if(!payReq){
      const {rows:[clock]}=await client.query('SELECT clock_timestamp() AS now');
      const expires=paymentRequestExpiresAt(clock.now);
      ({rows:[payReq]}=await client.query(
        `INSERT INTO chat_payment_requests(conversation_id,guest_session_id,business_id,helper_id,quote_kind,quote_id,amount_cents,currency,memo,
           requested_by,idempotency_key,status,expires_at,request_type)
          VALUES($1,NULL,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open',$11,'payment')
          ON CONFLICT(requested_by,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING *`,
        [conversationId,businessId,helperId,normalized.quoteKind,normalized.quoteId,normalized.amountCents,normalized.currency,normalized.memo,userId,storedKey,expires]));
      if(!payReq||payReq.message_id!=null||new Date(payReq.expires_at).getTime()!==expires.getTime())throw conflict();
    }
    if(!validRequest(payReq))throw conflict();
    async function stillOpen(){
      const {rows:[clock]}=await client.query('SELECT expires_at>clock_timestamp() AS unexpired FROM chat_payment_requests WHERE id=$1',[payReq.id]);
      if(clock?.unexpired!==true)throw new AppError('Payment request has expired',410,'payment_request_expired');
    }
    await stillOpen();
    const marker=buildPaymentRequestMarker({id:payReq.id,amountCents:payReq.amount_cents,currency:payReq.currency,status:payReq.status,
      memo:payReq.memo,quoteKind:payReq.quote_kind,quoteId:payReq.quote_id});
    const content=buildPaymentRequestShareContent({marker,amountCents:payReq.amount_cents,currency:payReq.currency,memo:payReq.memo,preface:normalized.preface});
    if(replayed){
      // Never repair an old orphan, adopt an unrelated same-key message or
      // regenerate the old open marker after settlement/cancellation.
      if(!payReq.message_id)throw conflict();
      const {rows:[row]}=await client.query(
        'SELECT * FROM messages WHERE id::text=$1 AND conversation_id=$2 AND client_message_id=$3 FOR UPDATE',
        [String(payReq.message_id),conversationId,messageClientId]);
      if(!row||!sameChatId(row.sender_id,userId)||row.message_type!=='text'||row.deleted_at||row.edited_at||row.content!==content)throw conflict();
      try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,row);}catch{throw conflict();}
      return {payReq,message:{id:row.id},marker,replayed:true};
    }
    const {recipientIds:permitted}=await resolveConversationRecipients({dbClient:client,conversationId,senderId:userId});
    const recipientIds=[conv.customer_id,helperId].filter(id=>id!=null&&permitted.includes(id));
    if(!recipientIds.includes(conv.customer_id))throw denied();
    const message=await postConversationMessage(client,{conversationId,senderId:userId,content,senderName,businessId,
      clientMessageId:messageClientId,recipientIds,stageRequestEffects:afterCommit});
    const {rows:[bound]}=await client.query(
      'UPDATE chat_payment_requests SET message_id=$1,updated_at=NOW() WHERE id=$2 AND message_id IS NULL RETURNING *',
      [String(message.id),payReq.id]);
    if(!validRequest(bound)||!sameChatId(bound.message_id,message.id)||!sameChatId(bound.id,payReq.id)
      ||new Date(bound.expires_at).getTime()!==new Date(payReq.expires_at).getTime())throw conflict();
    await stillOpen();
    return {payReq:bound,message,marker,replayed:false};
  },'chat_payment_request_stage');
  for(const effect of afterCommit)await effect();
  return res.status(outcome.replayed?200:201).json({
    paymentRequest:toPublicPaymentRequestCard(outcome.payReq),message:outcome.message,marker:outcome.marker,replayed:outcome.replayed,
  });
}

/**
 * POST /api/chat/payments/request — provider sends a payment-request card.
 */
exports.requestPayment = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');

    const normalized = normalizePaymentRequestPayload(req.body || {});
    if (normalized.error) return bad(res, 400, normalized.error, normalized.code);
    if(primaryMessageEncryption.STAGE_PRIMARY_MESSAGES&&normalized.conversationId)
      return await stageConversationRequest(req,res,normalized);

    let helperId = null;
    // Dec 1 audit batch (A3, MSG-X1): a client-supplied businessId is
    // ignored. The request always names the conversation's (or guest
    // inquiry's) business, so a provider can no longer file a payment
    // request naming another business; at pay time that request's
    // business_id is the payee fallback, so the override used to credit
    // the named business.
    let businessId = null;
    let conversationParticipants = null;
    const senderName =
      `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Provider';

    if (normalized.conversationId) {
      const conv = await assertConversationParticipant(userId, normalized.conversationId, { writable: true });
      if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');
      conversationParticipants = [conv.customer_id, conv.helper_id];
      const isProvider =
        conv.business_id != null
        ? await canAccessBusinessThread(userId, conv.business_id, { assignedHelperId: conv.helper_id, action: 'reply', fresh: true })
        : isProviderOnConversation(userId, conv);
      if (!isProvider && isCustomerOnConversation(userId, conv)) {
        return bad(res, 403, 'Only the provider can request payment', 'provider_only');
      }
      if (!isProvider) return bad(res, 403, 'Only the provider can request payment', 'provider_only');
      helperId = conv.helper_id;
      businessId = businessId || conv.business_id;
    } else if (normalized.guestSessionId) {
      const guestInquiry = await assertGuestInquiryAccess(userId, normalized.guestSessionId, 'reply');
      if (!guestInquiry) return bad(res, 403, 'Not allowed for this guest inquiry', 'forbidden');
      helperId = guestInquiry.helper_id;
      businessId = businessId || guestInquiry.business_id;
    }

    // P2-10-F07: a quote bound to a payment request must belong to this thread
    // and to this provider. A caller-supplied quote id is never trusted
    // verbatim; on mismatch the request is refused (fail closed).
    let availableQuoteAmount = null;
    if (normalized.quoteKind && normalized.quoteId) {
      const quoted = await loadChatQuote(normalized.quoteKind, normalized.quoteId);
      if (!quoted) {
        return bad(res, 404, 'Quote not found', 'not_found');
      }
      if (!chatQuoteMatchesPayment(quoted,{quoteKind:normalized.quoteKind,quoteId:normalized.quoteId,
        conversationId:normalized.conversationId,guestSessionId:normalized.guestSessionId,businessId,helperId})) {
        return bad(res,403,'This quote does not belong to this conversation','quote_thread_mismatch');
      }
      // Legacy business quotes have no immutable stored currency. Never
      // infer it from a mutable profile (or nominal USD) at settlement.
      if (PLATFORM_CURRENCY_MINOR_UNITS[quoted.currency_code] !== 2 || quoted.currency_code !== normalized.currency)
        return bad(res,409,'Quote currency cannot be verified for this payment','quote_currency_unverified');
      if (quoted.superseded_at || !['sent','accepted','approved'].includes(quoted.status)) return bad(res,409,'Quote is no longer payable','quote_locked');
      if(normalized.quoteKind==='business') await withTransaction(pool,async client=>{
        const policy=await quotePolicy.lockQuotePolicy(client,businessId);
        const current=await loadChatQuote('business',quoted.id,client,true);
        if(!chatQuoteMatchesPayment(current,{quoteKind:'business',quoteId:quoted.id,conversationId:normalized.conversationId,guestSessionId:normalized.guestSessionId,businessId,helperId})) throw new AppError('Quote changed before request',409,'quote_thread_mismatch');
        await quotePolicy.assertQuoteAcceptanceAllowed(client,current,{policy});
      },'business_chat_payment_request_policy');
      const total=Number(quoted.total_cents),paid=Number(quoted.amount_paid_cents??0);
      availableQuoteAmount=Number.isSafeInteger(total)&&Number.isSafeInteger(paid)&&paid>=0 ? total-paid : -1;
    }

    // Idempotent replay for provider request. The message is repaired below if
    // the original request committed its payment row before the chat insert.
    // Fix12 B: the stored key is scoped by kind + user + entity, so a
    // tip reusing this raw key (or this request reusing a tip key)
    // stays an independent row; a legacy raw row replays only on a
    // full kind/entity/amount/currency match.
    const requestEntityId = normalized.conversationId || normalized.guestSessionId;
    const storedKey = normalized.idempotencyKey
      ? chatRequestStoredKey('payment', userId, requestEntityId, normalized.idempotencyKey)
      : null;
    let payReq = null;
    let replayed = false;
    let legacyReplay = false;
    if (normalized.idempotencyKey) {
      try {
        const prior = await findChatRequestReplay(pool, {
          kind: 'payment',
          userId,
          conversationId: normalized.conversationId,
          guestSessionId: normalized.guestSessionId,
          amountCents: normalized.amountCents,
          currency: normalized.currency,
          quoteKind: normalized.quoteKind,
          quoteId: normalized.quoteId,
          rawKey: normalized.idempotencyKey,
        });
        if (prior) {
          payReq = prior.row;
          replayed = true;
          legacyReplay = prior.legacy;
        }
      } catch (err) {
        if (err instanceof AppError || err?.isOperational) {
          return bad(res, err.status || err.statusCode || 409, err.message, err.code || 'chat_idempotency_conflict');
        }
        throw err;
      }
    }

    if (!payReq) {
      if (availableQuoteAmount!==null && normalized.amountCents>availableQuoteAmount)
        return bad(res,409,'Quote payment exceeds verified balance','quote_amount_mismatch');
      const { rows } = await pool.query(
        `INSERT INTO chat_payment_requests (
           conversation_id, guest_session_id, business_id, helper_id,
           quote_kind, quote_id, amount_cents, currency, memo,
           requested_by, idempotency_key, status, expires_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'open',$12)
         ON CONFLICT (requested_by, idempotency_key)
         WHERE idempotency_key IS NOT NULL DO NOTHING
         RETURNING *`,
        [
          normalized.conversationId,
          normalized.guestSessionId,
          businessId,
          helperId,
          normalized.quoteKind,
          normalized.quoteId,
          normalized.amountCents,
          normalized.currency,
          normalized.memo,
          userId,
          storedKey,
          paymentRequestExpiresAt(),
        ],
      );
      payReq = rows[0] || null;
      if (!payReq && storedKey) {
        // Concurrent scoped insert won the race: replay only after
        // payload validation, so a same-key different-amount race
        // 409s instead of returning the other request.
        try {
          const prior = await findChatRequestReplay(pool, {
            kind: 'payment',
            userId,
            conversationId: normalized.conversationId,
            guestSessionId: normalized.guestSessionId,
            amountCents: normalized.amountCents,
            currency: normalized.currency,
            quoteKind: normalized.quoteKind,
            quoteId: normalized.quoteId,
            rawKey: normalized.idempotencyKey,
          });
          payReq = prior?.row || null;
          replayed = Boolean(payReq);
          legacyReplay = Boolean(prior?.legacy);
        } catch (err) {
          if (err instanceof AppError || err?.isOperational) {
            return bad(res, err.status || err.statusCode || 409, err.message, err.code || 'chat_idempotency_conflict');
          }
          throw err;
        }
      }
    }
    if (!payReq) throw new Error('Failed to create chat payment request');
    if (!chatPaymentPayeeMatches(payReq,{business_id:businessId,helper_id:helperId}) ||
      !sameChatId(payReq.conversation_id,normalized.conversationId) || !sameChatId(payReq.guest_session_id,normalized.guestSessionId) ||
      !sameChatQuote(payReq.quote_kind??null,payReq.quote_id??null,normalized.quoteKind,normalized.quoteId))
      return bad(res,409,'Payment request belongs to a different context','payee_mismatch');


    const marker = buildPaymentRequestMarker({
      id: payReq.id,
      amountCents: payReq.amount_cents,
      currency: payReq.currency,
      status: payReq.status,
      memo: payReq.memo,
      quoteKind: payReq.quote_kind,
      quoteId: payReq.quote_id,
    });
    const content = buildPaymentRequestShareContent({
      marker,
      amountCents: payReq.amount_cents,
      currency: payReq.currency,
      memo: payReq.memo,
      preface: normalized.preface,
    });

    let message = null;
    // Message dedupe binds kind + user + entity + raw key. A legacy
    // row being repaired keeps the pre-fix message id so the repair
    // dedupes against the original card instead of posting a second.
    const messageClientId = normalized.idempotencyKey
      ? (legacyReplay
        ? legacyChatRequestMessageClientId(
          normalized.conversationId || `guest:${normalized.guestSessionId}`,
          normalized.idempotencyKey,
        )
        : chatRequestMessageClientId('payment', userId, requestEntityId, normalized.idempotencyKey))
      : null;
    if (payReq.message_id) {
      message = { id: payReq.message_id };
    } else if (normalized.conversationId) {
      message = await postConversationMessage(null, {
        conversationId: normalized.conversationId,
        senderId: userId,
        content,
        senderName,
        businessId,
        clientMessageId: messageClientId,
        recipientIds: conversationParticipants,
      });
      await pool.query(
        'UPDATE chat_payment_requests SET message_id = $1, updated_at = NOW() WHERE id = $2 AND message_id IS NULL',
        [String(message.id), payReq.id],
      );
    } else if (normalized.guestSessionId) {
      message = await postGuestMessage({
        guestSessionId: normalized.guestSessionId,
        senderName,
        content,
        helperId,
        senderType: 'helper',
        clientMessageId: messageClientId,
      });
      await pool.query(
        'UPDATE chat_payment_requests SET message_id = $1, updated_at = NOW() WHERE id = $2 AND message_id IS NULL',
        [String(message.id), payReq.id],
      );
    }

    return res.status(replayed ? 200 : 201).json({
      paymentRequest: toPublicPaymentRequestCard({ ...payReq, message_id: message?.id || payReq.message_id }),
      message,
      marker,
      replayed,
    });
  } catch (err) {
    if(err instanceof AppError&&err.status<500)return bad(res,err.status,err.message,err.code);
    if(primaryMessageEncryption.STAGE_PRIMARY_MESSAGES&&err.code==='55P03')
      return bad(res,503,'Payment request temporarily unavailable','payment_request_unavailable');
    next(err);
  }
};

exports.getPaymentRequest = async (req, res, next) => {
  try {
    const payReq = await loadPaymentRequest(req.params.id);
    if (!payReq) return bad(res, 404, 'Payment request not found', 'not_found');

    const userId = req.user?.id;
    let allowed = false;
    if (userId && payReq.conversation_id) {
      const conv = await assertConversationParticipant(userId, payReq.conversation_id);
      if (conv) allowed = true;
    }
    if (userId && payReq.guest_session_id) {
      const g = await assertGuestInquiryAccess(userId, payReq.guest_session_id);
      if (g) allowed = true;
    }
    if (userId && payReq.requested_by && String(payReq.requested_by) === String(userId)) {
      allowed = true;
    }
    if (!allowed) return bad(res, 403, 'Not allowed to view this payment request', 'forbidden');

    // Slice E (item 46): attach the refund status line from stored refund
    // rows so the card shows Refunded / Partially refunded / Refund failed
    // without opening the refund panel.
    const card = toPublicPaymentRequestCard(payReq);
    const { deriveRefundStatus } = require('../services/msgMoneyContext');
    const { rows: refundRows } = await pool.query(
      `SELECT status, amount_cents FROM chat_credit_refunds WHERE payment_request_id = $1`,
      [payReq.id],
    ).catch(() => ({ rows: [] }));
    return res.json({
      ...card,
      requestType: payReq.request_type || 'payment',
      refundedAmountCents: Number(payReq.refunded_amount_cents || 0),
      refundStatus: deriveRefundStatus({
        amountCents: payReq.amount_cents,
        refundedAmountCents: payReq.refunded_amount_cents,
        refunds: refundRows,
      }),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/chat/payments/credit-hint — balance + partner eligibility for the thread.
 */
exports.getCreditPayHint = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return bad(res, 401, 'Sign in to see OxSteed Credit balance', 'auth_required_for_credit', {
        signInRequired: true,
      });
    }
    const conversationId = req.query.conversationId || req.query.conversation_id;
    if (!conversationId) return bad(res, 400, 'conversationId required', 'validation_failed');

    const conv = await assertConversationParticipant(userId, conversationId, { writable: true });
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');

    // Dec 1 audit batch (B10, D-1140): the hint answers for the thread's
    // pinned payee only (decision 3). Client-supplied payee ids are
    // ignored, matching payWithOxsteedCredit: a client helperId must not
    // make the hint report eligibility for a provider the pay path would
    // never pay.
    const businessId = conv.business_id || null;
    const helperId = conv.helper_id || null;
    let partnerEligible = false;
    let partnerError = null;
    let partnerCode = null;
    try {
      await resolveChatParticipant({ businessId, helperId });
      partnerEligible = true;
    } catch (e) {
      partnerError = e.message;
      partnerCode = e.code || 'credit_provider_not_eligible';
    }
    let account = null;
    try {
      account = await creditService.getCustomerCreditAccount(userId);
    } catch {
      account = null;
    }

    // Group 13, item 667 (D-365): when the modal knows the amount, the
    // hint also carries the remainder (order total minus Credit applied),
    // so the amount is shown with what is still due before confirming.
    // An unknown or invalid amount simply omits the fields.
    const requestedAmount = Number(req.query.amountCents || req.query.amount_cents);
    const balanceCents = account?.availableBalanceCents ?? account?.balanceCents ?? null;
    const remainder = Number.isSafeInteger(requestedAmount) && requestedAmount > 0
      && Number.isSafeInteger(balanceCents)
      ? creditRemainder({ totalCents: requestedAmount, availableCents: balanceCents })
      : null;

    return res.json({
      canPay: Boolean(partnerEligible && isCustomerOnConversation(userId, conv)),
      isCustomer: isCustomerOnConversation(userId, conv),
      partnerEligible,
      partnerError,
      partnerCode,
      balanceCents,
      currency: account?.currencyCode || creditService.CREDIT_CURRENCY || 'USD',
      method: CREDIT_PAY_METHOD,
      ...(remainder ? { creditAppliedCents: remainder.creditAppliedCents, remainderCents: remainder.remainderCents } : {}),
    });
  } catch (err) {
    next(err);
  }
};


/**
 * POST /api/chat/payments/:id/refund
 * Provider refunds an in-chat OxSteed Credit payment (full or partial).
 * :id may be a payment_request id; body may also supply popId / creditTxnId.
 */
exports.refundChatCreditPayment = async (req, res, next) => {
  try {
    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES)
      return bad(res,503,'Credit settlement messaging is unavailable','payment_message_stage_unavailable');
    const userId = req.user?.id;
    if (!userId) return bad(res, 401, 'Authentication required', 'auth_required');

    const paymentRequestIdParam = req.params.id === 'by-pop' ? null : req.params.id || null;
    const normalized = normalizeCreditRefundPayload({
      ...(req.body || {}),
      paymentRequestId: (req.body || {}).paymentRequestId || (req.body || {}).payment_request_id || paymentRequestIdParam,
    });
    if (normalized.error) return bad(res, 400, normalized.error, normalized.code);

    if ((paymentRequestIdParam && String(paymentRequestIdParam) !== normalized.paymentRequestId)
        || (req.params.id === 'by-pop' && !normalized.popId)) {
      return bad(res, 409, 'Payment request does not match the refund target', 'credit_txn_mismatch');
    }
    let paymentRequest = null;
    if (normalized.paymentRequestId) {
      paymentRequest = await loadPaymentRequest(normalized.paymentRequestId);
    }

    let pop = null;
    if (normalized.popId) {
      const { rows } = await pool.query('SELECT * FROM chat_proof_of_payments WHERE id = $1', [normalized.popId]);
      pop = rows[0] || null;
    } else if (paymentRequest?.paid_pop_id) {
      const { rows } = await pool.query('SELECT * FROM chat_proof_of_payments WHERE id = $1', [paymentRequest.paid_pop_id]);
      pop = rows[0] || null;
    } else if (paymentRequest?.id) {
      const { rows } = await pool.query(
        `SELECT * FROM chat_proof_of_payments
          WHERE payment_request_id = $1 AND payment_method = $2
          ORDER BY created_at DESC LIMIT 1`,
        [paymentRequest.id, CREDIT_PAY_METHOD],
      );
      pop = rows[0] || null;
    }

    if (!pop && !paymentRequest && !normalized.creditTxnId) {
      return bad(res, 404, 'Payment not found to refund', 'not_found');
    }

    const conversationId =
      pop?.conversation_id || paymentRequest?.conversation_id || req.body?.conversationId || null;
    if (!conversationId) {
      return bad(res, 400, 'conversationId required for refund', 'validation_failed');
    }

    // A body-supplied pop/paymentRequest must belong to the requested
    // conversation; otherwise one provider could refund a payment from a
    // conversation they were never part of.
    const requestedConversationId = req.body?.conversationId || req.body?.conversation_id || null;
    for (const [label, record] of [['payment', pop], ['paymentRequest', paymentRequest]]) {
      if (record && requestedConversationId && record.conversation_id && String(record.conversation_id) !== String(requestedConversationId)) {
        return bad(res, 403, `This ${label} does not belong to the requested conversation`, 'forbidden');
      }
    }

    // Dec 1 audit batch (A8): a refund is a write, so a blocked or
    // archived thread refuses it like every other write path.
    const conv = await assertConversationParticipant(userId, conversationId, { writable: true });
    if (!conv) return bad(res, 403, 'Not a conversation participant', 'forbidden');

    const isProvider =
      conv.business_id != null
      ? await canAccessBusinessThread(userId, conv.business_id, { assignedHelperId: conv.helper_id, action: 'reply', fresh: true })
      : isProviderOnConversation(userId, conv);
    if (!isProvider) {
      return bad(res, 403, 'Only the provider can refund chat credit payments', 'provider_only');
    }

    // transaction_id is free text on uploaded receipts. Only the Credit
    // posting path populates credit_txn_id. Never derive a purchase from
    // the request, the receipt text or a conversation-wide reference.
    const purchaseTxnId = pop?.credit_txn_id;
    if (!normalized.paymentRequestId && pop?.payment_request_id) {
      paymentRequest = await loadPaymentRequest(pop.payment_request_id);
    }
    const same = (a, b) => String(a ?? '') === String(b ?? '');
    const matchesPayment = (proof, request) => {
      if (!proof?.credit_txn_id || !same(proof.credit_txn_id, purchaseTxnId)
          || proof.payment_method !== CREDIT_PAY_METHOD || !same(proof.conversation_id, conversationId)
          || proof.guest_session_id!=null || !chatPaymentPayeeMatches(proof,conv)
          || !validChatQuoteTuple(proof.quote_kind??null,proof.quote_id??null)
          || !['confirmed', 'partially_refunded', 'refunded'].includes(proof.status)
          || !same(proof.payment_request_id, request?.id)) return false;
      if (!request) return !normalized.paymentRequestId;
      return same(request.conversation_id, conversationId) && request.guest_session_id==null
        && chatPaymentPayeeMatches(request,conv)
        && sameChatQuote(request.quote_kind??null,request.quote_id??null,proof.quote_kind??null,proof.quote_id??null)
        && same(request.paid_pop_id, proof.id)
        && same(request.credit_txn_id, purchaseTxnId) && ['paid', 'refunded'].includes(request.status)
        && Number(request.amount_cents) === Number(proof.amount_cents)
        && same(request.currency, proof.currency)
        && Number(request.refunded_amount_cents || 0) === Number(proof.refunded_amount_cents || 0);
    };
    if (!matchesPayment(pop, paymentRequest)
        || (normalized.creditTxnId && !same(normalized.creditTxnId, purchaseTxnId))) {
      return bad(res, 409, 'Refund requires a matching chat Credit payment', 'credit_txn_mismatch');
    }

    // Fix12 B key planting: journal and stored keys are scoped by
    // provider + purchase and carry only a hash of the raw key, so
    // a planted purchase/food-order key or another kind's key can
    // never block this refund, and a replay validates pop, purchase,
    // amount and conversation instead of phantom-succeeding.
    const rawKey = normalized.idempotencyKey;
    const scopedKey = chatRefundJournalKey(userId, purchaseTxnId, rawKey);
    const refundReplayArgs = {
      providerId: userId,
      purchaseTxnId,
      conversationId,
      popId: pop?.id || null,
      paymentRequestId: paymentRequest?.id || null,
      amountCents: normalized.amountCents,
      rawKey,
    };
    // Replay check before the remaining gate: a true full-refund
    // retry returns the original refund instead of 409ing on the
    // now-zero remaining balance.
    try {
      const priorRefund = await findChatRefundReplay(pool, refundReplayArgs);
      if (priorRefund) {
        return res.status(200).json({
          refund: toPublicCreditRefundCard(priorRefund.row),
          pop: pop ? toPublicPopCard(pop) : null,
          paymentRequest: paymentRequest ? toPublicPaymentRequestCard(paymentRequest) : null,
          message: null,
          replay: true,
        });
      }
    } catch (err) {
      if (err instanceof AppError || err?.isOperational) {
        return bad(res, err.status || err.statusCode || 409, err.message, err.code || 'chat_idempotency_conflict');
      }
      throw err;
    }

    const maxRefundable = Number(pop?.amount_cents || paymentRequest?.amount_cents || 0);
    const alreadyRefunded = Number(pop?.refunded_amount_cents || paymentRequest?.refunded_amount_cents || 0);
    const remaining = pop.status === 'refunded' ? 0 : Math.max(0, maxRefundable - alreadyRefunded);
    if (remaining <= 0) {
      return bad(res, 409, 'Payment is already fully refunded', 'already_refunded');
    }
    const refundAmount = normalized.amountCents != null ? normalized.amountCents : remaining;
    if (refundAmount <= 0 || refundAmount > remaining) {
      return bad(res, 400, 'Refund amount exceeds remaining refundable balance', 'invalid_amount');
    }

    const correlationId = `chat-credit-refund-${scopedKey}`.slice(0, 160);
    const senderName =
      `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Provider';

    let result;
    try {
      result = await withTransaction(pool, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
          [`credit-raw-idem:${rawKey}`]);
        // Authoritative replay check under the lock, validating
        // pop/purchase/amount/conversation.
        const priorRefund = await findChatRefundReplay(client, refundReplayArgs);
        if (priorRefund) {
          return { refundRow: priorRefund.row, replay: true, message: null, pop, paymentRequest };
        }
        // A pre-fix journal leg under the raw key that is verifiably
        // this refund, with no refund row, aborts: posting the
        // scoped leg would refund twice. Other rows are ignored.
        if (await legacyChatRefundJournalOurs(client, { purchaseTxnId, rawKey })) {
          throw new AppError(
            'Chat refund journal already posted without a refund record',
            409,
            'chat_journal_replay_without_record',
          );
        }

        // Different retry keys can target the same partial balance.
        // Serialize on the actual rows and reject a changed snapshot.
        const lockedRequest = paymentRequest ? (await client.query(
          'SELECT * FROM chat_payment_requests WHERE id = $1 FOR UPDATE', [paymentRequest.id],
        )).rows[0] : null;
        const { rows: [lockedPop] } = await client.query(
          'SELECT * FROM chat_proof_of_payments WHERE id = $1 FOR UPDATE', [pop.id],
        );
        if (!matchesPayment(lockedPop, lockedRequest) || lockedPop.status !== pop.status
            || !same(lockedPop.payment_request_id, pop.payment_request_id)
            || !sameChatQuote(lockedPop.quote_kind??null,lockedPop.quote_id??null,pop.quote_kind??null,pop.quote_id??null)
            || Number(lockedPop.amount_cents) !== maxRefundable || lockedPop.currency !== pop.currency
            || Number(lockedPop.refunded_amount_cents || 0) !== alreadyRefunded) {
          throw new AppError('Payment changed before refund', 409, 'credit_refund_changed');
        }
        const lockedConv = await assertConversationParticipant(userId, conversationId,
          { writable: true, client, lock: true });
        if (!lockedConv || !chatPaymentPayeeMatches(lockedConv,conv) || !sameChatId(lockedConv.customer_id,conv.customer_id)) {
          throw new AppError('Conversation changed before refund',409,'credit_refund_changed');
        }
        if (lockedConv.business_id != null && !await canAccessBusinessThread(userId, lockedConv.business_id,
          { assignedHelperId: lockedConv.helper_id, action:'reply', fresh:true, client })) {
          throw new AppError('Provider access changed before refund',403,'provider_only');
        }
        const refundQuoteContext={quoteKind:lockedPop.quote_kind??null,quoteId:lockedPop.quote_id??null,
          conversationId,guestSessionId:null,businessId:conv.business_id??null,helperId:conv.helper_id??null,currency:lockedPop.currency,amountCents:refundAmount,refund:true};
        await requireExactPaymentQuote(client,refundQuoteContext);
        const refundTxn = await creditService.refundCreditInTransaction(client, {
          purchaseTransactionId: purchaseTxnId,
          amountCents: refundAmount,
          idempotencyKey: scopedKey,
          actorUserId: userId,
          actorType: 'provider',
          reason: normalized.reason,
          correlationId,
          requestIp: requestIp(req),
          metadata: {
            conversationId,
            paymentRequestId: paymentRequest?.id || null,
            popId: pop?.id || null,
            channel: 'live_messenger',
          },
        });

        const refundTxnId =
          refundTxn?.transaction?.id != null
            ? String(refundTxn.transaction.id)
            : refundTxn?.id != null
              ? String(refundTxn.id)
              : null;

        if (!refundTxnId) throw new AppError('Missing refund transaction', 409, 'credit_refund_unconfirmed');

        // A journal replay with no refund row (checked above under
        // the lock) or a legacy leg that landed while the scoped
        // leg waited means money already moved once: abort rather
        // than stamp the pop/quote and insert a phantom refund.
        if (refundTxn?.replayed || refundTxn?.transaction?.replayed
          || await legacyChatRefundJournalOurs(client, { purchaseTxnId, rawKey })) {
          throw new AppError(
            'Chat refund journal already posted without a refund record',
            409,
            'chat_journal_replay_without_record',
          );
        }

        const newRefundedTotal = alreadyRefunded + refundAmount;
        const fullyRefunded = newRefundedTotal >= maxRefundable;
        const popStatus = fullyRefunded ? 'refunded' : 'partially_refunded';

        let updatedPop = pop;
        if (pop?.id) {
          const { rows } = await client.query(
            `UPDATE chat_proof_of_payments
                SET status = $2,
                    refunded_amount_cents = $3,
                    refund_credit_txn_id = $4,
                    refunded_at = NOW(),
                    refund_reason = $5,
                    updated_at = NOW()
              WHERE id = $1
              RETURNING *`,
            [pop.id, popStatus, newRefundedTotal, refundTxnId, normalized.reason],
          );
          if (!rows[0]) throw new AppError('Missing payment proof', 409, 'credit_refund_changed');
          updatedPop = rows[0];
        }

        let updatedPayReq = paymentRequest;
        if (paymentRequest?.id) {
          const { rows } = await client.query(
            `UPDATE chat_payment_requests
                SET status = CASE WHEN $2 THEN 'refunded' ELSE status END,
                    refunded_amount_cents = $3,
                    refund_credit_txn_id = $4,
                    refunded_at = NOW(),
                    updated_at = NOW()
              WHERE id = $1
              RETURNING *`,
            [paymentRequest.id, fullyRefunded, newRefundedTotal, refundTxnId],
          );
          if (!rows[0]) throw new AppError('Missing payment request', 409, 'credit_refund_changed');
          updatedPayReq = rows[0];
        }

        // P2-10-F08: roll the quote's paid metadata back by the refunded
        // amount so a refunded quote does not keep payment_status='paid'.
        // Idempotent replays return before this point, so a replay never
        // decrements twice.
        await updateQuotePaymentMetadata(client,refundQuoteContext,refundAmount,refundTxnId,true);

        const { rows: refundRows } = await client.query(
          `INSERT INTO chat_credit_refunds (
             conversation_id, payment_request_id, pop_id,
             purchase_txn_id, refund_txn_id, amount_cents, currency,
             reason, status, requested_by, idempotency_key, metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'posted',$9,$10,$11::jsonb)
           RETURNING *`,
          [
            conversationId,
            updatedPayReq?.id || null,
            updatedPop?.id || null,
            String(purchaseTxnId),
            refundTxnId,
            refundAmount,
            updatedPop?.currency || updatedPayReq?.currency || 'USD',
            normalized.reason,
            userId,
            scopedKey,
            JSON.stringify({
              fullyRefunded,
              channel: 'live_messenger',
            }),
          ],
        );
        const refundRow = refundRows[0];

        const marker = buildCreditRefundMarker({
          id: refundRow.id,
          amountCents: refundAmount,
          currency: refundRow.currency,
          status: 'posted',
          popId: updatedPop?.id,
          refundTxnId,
        });
        const content = buildCreditRefundShareContent({
          marker,
          amountCents: refundAmount,
          currency: refundRow.currency,
          reason: normalized.reason,
        });
        const message = await postConversationMessage(client, {
          conversationId,
          senderId: userId,
          content,
          senderName,
          clientMessageId: chatRefundMessageClientId(userId, purchaseTxnId, rawKey),
        });
        await client.query(
          `UPDATE chat_credit_refunds SET message_id = $2 WHERE id = $1`,
          [refundRow.id, message?.id != null ? String(message.id) : null],
        );

        return {
          refundRow: { ...refundRow, message_id: message?.id },
          replay: false,
          message,
          pop: updatedPop,
          paymentRequest: updatedPayReq,
          fullyRefunded,
        };
      });
    } catch (err) {
      if (err.code || err.status || err.statusCode) {
        return bad(
          res,
          err.status || err.statusCode || 400,
          err.message,
          err.code || 'credit_refund_failed',
        );
      }
      throw err;
    }

    // P3-3-F07: the customer learns their credit refund was issued (in-app +
    // email). Replays are deduped by the idempotency key; best-effort so a
    // notification outage never blocks the refund response.
    if (!result.replay && conv?.customer_id) {
      notifyRefundIssued({
        userId: conv.customer_id,
        idempotencyKey: `chat-credit-refund:${result.refundRow?.id || scopedKey}:issued`,
        amountCents: refundAmount,
        currency: result.refundRow?.currency || 'USD',
        surface: 'chat_credit_payment',
        referenceId: paymentRequest?.id || pop?.id || conversationId,
        refundId: result.refundRow?.refund_txn_id || null,
        actionUrl: null,
      }).catch((err) => logger.warn('[chatCreditPay] refund notification failed', {
        paymentRequestId: paymentRequest?.id || null,
        error: err.message,
      }));
    }

    return res.status(result.replay ? 200 : 201).json({
      refund: toPublicCreditRefundCard(result.refundRow),
      pop: result.pop ? toPublicPopCard(result.pop) : null,
      paymentRequest: result.paymentRequest
        ? toPublicPaymentRequestCard(result.paymentRequest)
        : null,
      message: result.message || null,
      replay: Boolean(result.replay),
    });
  } catch (err) {
    next(err);
  }
};


exports.resolveCreditPartner = resolveCreditPartner;
exports._loadPartnerAllowedOrderTypes = loadPartnerAllowedOrderTypes;
