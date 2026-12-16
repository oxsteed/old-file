'use strict';

// Chat Credit idempotency replay resolution (fix12 B, key planting).
// Scoped keys live in chatOxsteedCreditPayment.js; this module owns
// the database side: finding the prior operation for a scoped key,
// and deciding whether a pre-fix row stored under the raw user key
// is verifiably THIS operation (replay it), the same operation with
// a different payload (409, money fails closed), or somebody else's
// row (ignore it, never let planting block the scoped operation).
// Callers serialize same-raw-key operations with an advisory lock on
// the raw key inside their transaction and re-run the legacy check
// after posting, so a concurrent legacy writer that committed while
// the scoped leg waited on account locks aborts the scoped leg
// instead of double-moving money (fix11 boost pattern).

const { AppError } = require('../middleware/errorHandler');
const {
  chatPayJournalKey,
  chatRefundJournalKey,
  chatRequestStoredKey,
  isScopedIdempotencyKeySpelling,
} = require('./chatOxsteedCreditPayment');

function conflict(message = 'Idempotency key already used for another transaction') {
  return new AppError(message, 409, 'chat_idempotency_conflict');
}

function sameId(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function parseMetadata(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
}

async function journalRowByKey(db, idempotencyKey) {
  const { rows } = await db.query(
    `SELECT t.*,
            debit.customer_id AS debit_customer_id,
            credit.customer_id AS credit_customer_id
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts debit ON debit.id = t.debit_account_id
       JOIN oxsteed_credit_accounts credit ON credit.id = t.credit_account_id
      WHERE t.idempotency_key = $1
      LIMIT 1`,
    [idempotencyKey],
  );
  return rows[0] || null;
}

// Classify a journal row found under a chat-pay key. 'ours' only
// when every identity field matches this operation: purchase,
// chat_payment reference, this payer on the debit side, this
// partner, this conversation. Amount/currency mismatch on an
// otherwise identical operation is a conflict, not a replay and
// not ignorable: the same operation identity must never move a
// second, different amount.
function classifyChatPayJournal(row, {
  payerId, partnerId, conversationId, paymentRequestId, amountCents, currency,
}) {
  if (!row) return 'none';
  if (row.transaction_type !== 'purchase' || row.reference_type !== 'chat_payment') return 'other';
  if (!sameId(row.debit_customer_id, payerId)) return 'other';
  if (!sameId(row.partner_id, partnerId)) return 'other';
  const metadata = parseMetadata(row.metadata);
  const metadataConversationId = metadata.conversationId || metadata.conversation_id || null;
  if (metadataConversationId) {
    if (!sameId(metadataConversationId, conversationId)) return 'other';
  } else if (!sameId(row.reference_id, conversationId)
    && !(paymentRequestId && sameId(row.reference_id, paymentRequestId))) {
    return 'other';
  }
  if (row.status !== 'posted') return 'conflict';
  if (Number(row.amount_cents) !== Number(amountCents)
    || String(row.currency_code || '').toUpperCase() !== String(currency || '').toUpperCase()) {
    return 'conflict';
  }
  return 'ours';
}

async function popForJournal(db, journalId, conversationId) {
  const { rows } = await db.query(
    `SELECT * FROM chat_proof_of_payments
      WHERE credit_txn_id = $1 AND conversation_id = $2
      ORDER BY created_at ASC LIMIT 1`,
    [String(journalId), conversationId],
  );
  return rows[0] || null;
}

// Resolve a prior chat pay for (payer, conversation, rawKey).
// Returns { pop, creditTxnId, legacy } or null when no prior
// operation exists. Throws 409 on payload conflict, on a scoped
// row that is not verifiably this operation, and on a verified
// journal leg with no POP (posting again would double-debit).
async function findChatPayReplay(db, {
  payerId, partnerId, conversationId, paymentRequestId = null,
  amountCents, currency, rawKey,
}) {
  const scopedKey = chatPayJournalKey(payerId, conversationId, rawKey);
  const args = {
    payerId, partnerId, conversationId, paymentRequestId, amountCents, currency,
  };
  const scopedRow = await journalRowByKey(db, scopedKey);
  if (scopedRow) {
    if (classifyChatPayJournal(scopedRow, args) !== 'ours') throw conflict();
    const pop = await popForJournal(db, scopedRow.id, conversationId);
    if (!pop) {
      throw new AppError(
        'Chat payment journal already posted without a payment record',
        409,
        'chat_journal_replay_without_record',
      );
    }
    if (paymentRequestId && !sameId(pop.payment_request_id, paymentRequestId)) throw conflict();
    return { pop, creditTxnId: String(scopedRow.id), legacy: false };
  }
  if (isScopedIdempotencyKeySpelling(rawKey)) return null;
  const legacyRow = await journalRowByKey(db, rawKey);
  const verdict = classifyChatPayJournal(legacyRow, args);
  if (verdict === 'conflict') throw conflict();
  if (verdict !== 'ours') return null;
  const pop = await popForJournal(db, legacyRow.id, conversationId);
  if (!pop) {
    throw new AppError(
      'Chat payment journal already posted without a payment record',
      409,
      'chat_journal_replay_without_record',
    );
  }
  if (paymentRequestId && !sameId(pop.payment_request_id, paymentRequestId)) throw conflict();
  return { pop, creditTxnId: String(legacyRow.id), legacy: true };
}

// True when a legacy raw-key journal row is this chat pay (or the
// same operation identity with a different amount). Checked again
// after the scoped spend posts: a hit means a legacy writer moved
// the money first and the scoped leg must roll back.
async function legacyChatPayJournalOurs(db, args) {
  if (isScopedIdempotencyKeySpelling(args.rawKey)) return false;
  const row = await journalRowByKey(db, args.rawKey);
  const verdict = classifyChatPayJournal(row, args);
  return verdict === 'ours' || verdict === 'conflict';
}

// Resolve a prior chat refund row for (provider, purchase, rawKey).
// A scoped row is this operation by construction, so any payload
// mismatch (pop, purchase, amount, conversation) is a 409, never a
// phantom success against a different payment. A legacy raw row
// replays only when it matches this operation; a legacy row for a
// different purchase/pop/conversation is ignored so cross-kind and
// cross-payment key reuse executes instead of replaying.
async function findChatRefundReplay(db, {
  providerId, purchaseTxnId, conversationId, popId = null,
  paymentRequestId = null, amountCents = null, rawKey,
}) {
  const scopedKey = chatRefundJournalKey(providerId, purchaseTxnId, rawKey);
  const { rows } = await db.query(
    `SELECT * FROM chat_credit_refunds
      WHERE requested_by = $1 AND idempotency_key IN ($2, $3)
      ORDER BY (idempotency_key = $2) DESC
      LIMIT 2`,
    [providerId, scopedKey, rawKey],
  );
  const scopedRow = rows.find((row) => row.idempotency_key === scopedKey) || null;
  const legacyRow = isScopedIdempotencyKeySpelling(rawKey)
    ? null
    : rows.find((row) => row.idempotency_key === rawKey) || null;

  const amountMatches = (row) => amountCents === null || amountCents === undefined
    || Number(row.amount_cents) === Number(amountCents);
  const popMatches = (row) => !popId || !row.pop_id || sameId(row.pop_id, popId);
  const requestMatches = (row) => !paymentRequestId || !row.payment_request_id
    || sameId(row.payment_request_id, paymentRequestId);

  if (scopedRow) {
    if (!sameId(scopedRow.purchase_txn_id, purchaseTxnId)
      || !sameId(scopedRow.conversation_id, conversationId)
      || !popMatches(scopedRow)
      || !requestMatches(scopedRow)
      || !amountMatches(scopedRow)) {
      throw conflict('Idempotency key already used for another refund');
    }
    return { row: scopedRow, legacy: false };
  }
  if (!legacyRow) return null;
  const identityMatches = sameId(legacyRow.purchase_txn_id, purchaseTxnId)
    && sameId(legacyRow.conversation_id, conversationId)
    && popMatches(legacyRow)
    && requestMatches(legacyRow);
  if (!identityMatches) return null;
  if (!amountMatches(legacyRow)) {
    throw conflict('Idempotency key already used for another refund');
  }
  return { row: legacyRow, legacy: true };
}

// True when the raw key already journaled a refund of THIS
// purchase (a pre-fix refund whose refund row is missing, or a
// concurrent legacy writer). The caller aborts with 409 rather
// than posting a second refund under the scoped key. A raw row
// for another purchase or kind is ignored.
async function legacyChatRefundJournalOurs(db, { purchaseTxnId, rawKey }) {
  if (isScopedIdempotencyKeySpelling(rawKey)) return false;
  const row = await journalRowByKey(db, rawKey);
  return Boolean(row)
    && row.transaction_type === 'refund'
    && row.reference_type === 'oxsteed_credit_purchase'
    && sameId(row.reference_id, purchaseTxnId);
}

// Resolve a prior payment-request/tip row for
// (kind, user, entity, rawKey). Scoped rows validate payload and
// 409 on mismatch; legacy raw rows replay only on a full
// kind/entity/amount/currency (and quote) match, otherwise they
// are ignored and the caller inserts under the scoped key, so a
// tip and a payment request sharing one raw key stay independent.
async function findChatRequestReplay(db, {
  kind, userId, conversationId = null, guestSessionId = null,
  amountCents, currency, quoteKind = null, quoteId = null, rawKey,
}) {
  const entityId = conversationId || guestSessionId;
  const scopedKey = chatRequestStoredKey(kind, userId, entityId, rawKey);
  const { rows } = await db.query(
    `SELECT * FROM chat_payment_requests
      WHERE requested_by = $1 AND idempotency_key IN ($2, $3)
      ORDER BY (idempotency_key = $2) DESC
      LIMIT 2`,
    [userId, scopedKey, rawKey],
  );
  const scopedRow = rows.find((row) => row.idempotency_key === scopedKey) || null;
  const legacyRow = isScopedIdempotencyKeySpelling(rawKey)
    ? null
    : rows.find((row) => row.idempotency_key === rawKey) || null;

  const sameNullableId = (a, b) => (!a && !b) || sameId(a, b);
  const matches = (row) => (row.request_type || 'payment') === kind
    && sameNullableId(row.conversation_id, conversationId)
    && sameNullableId(row.guest_session_id, guestSessionId)
    && Number(row.amount_cents) === Number(amountCents)
    && String(row.currency || '').toUpperCase() === String(currency || '').toUpperCase()
    && (row.quote_kind || null) === (quoteKind || null)
    && sameNullableId(row.quote_id, quoteId);

  if (scopedRow) {
    if (!matches(scopedRow)) {
      throw conflict('Idempotency key already used for another payment request');
    }
    return { row: scopedRow, legacy: false };
  }
  if (legacyRow && matches(legacyRow)) return { row: legacyRow, legacy: true };
  return null;
}

module.exports = {
  journalRowByKey,
  classifyChatPayJournal,
  findChatPayReplay,
  legacyChatPayJournalOurs,
  findChatRefundReplay,
  legacyChatRefundJournalOurs,
  findChatRequestReplay,
};
