'use strict';

const db = require('../db');
const crypto = require('crypto');
const logger = require('../utils/logger');
const { sendEmail } = require('../utils/email');

const MAX_ATTEMPTS = 8;
const STALE_LOCK_MINUTES = 15;

function normalizePayload(payload) {
  return {
    to: String(payload.to || '').trim().slice(0, 320),
    from: payload.from ? String(payload.from).trim().slice(0, 320) : undefined,
    fromName: payload.fromName ? String(payload.fromName).trim().slice(0, 120) : undefined,
    subject: String(payload.subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200),
    text: String(payload.text || '').slice(0, 20000),
    html: String(payload.html || '').slice(0, 50000),
    idempotencyKey: String(payload.idempotencyKey || '').trim().slice(0, 255),
  };
}

async function enqueueSupportEmail({ conversationId = null, kind, ...payload }, client = db) {
  const normalized = normalizePayload(payload);
  if (!normalized.to || !normalized.subject || !normalized.idempotencyKey) {
    throw new Error('Support email outbox payload is incomplete');
  }

  const result = await client.query(
    `INSERT INTO support_email_outbox
       (conversation_id, kind, recipient, subject, payload, idempotency_key)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id, status`,
    [conversationId, String(kind || 'support').slice(0, 40), normalized.to, normalized.subject, JSON.stringify(normalized), normalized.idempotencyKey]
  );
  return result.rows[0] || { id: null, status: 'existing' };
}

async function sendSupportEmail(payload) {
  const normalized = normalizePayload(payload);
  const result = await sendEmail(normalized);
  if (result?.success) return result;

  try {
    await enqueueSupportEmail(payload);
  } catch (error) {
    logger.warn('Failed to enqueue support email retry', {
      conversationId: payload.conversationId || null,
      idempotencyKey: normalized.idempotencyKey,
      error: error.message,
    });
  }
  return result;
}

async function claimSupportEmails(limit = 25) {
  const boundedLimit = Math.max(1, Math.min(Number(limit) || 25, 100));
  const leaseToken = crypto.randomUUID();
  const result = await db.query(
    `WITH exhausted AS (
       UPDATE support_email_outbox SET status = 'failed', locked_at = NULL, lease_token = NULL,
         last_error = 'Delivery outcome uncertain; manual reconciliation required', updated_at = NOW()
       WHERE status = 'sending' AND (attempts >= $4 OR created_at <= NOW() - INTERVAL '23 hours')
         AND locked_at < NOW() - ($2::integer * INTERVAL '1 minute')
     ), candidates AS (
       SELECT id
       FROM support_email_outbox
       WHERE attempts < $4 AND ((status = 'pending' AND next_attempt_at <= NOW())
          OR (status = 'sending' AND created_at > NOW() - INTERVAL '23 hours'
              AND locked_at < NOW() - ($2::integer * INTERVAL '1 minute')))
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT $1
     )
     UPDATE support_email_outbox outbox
     SET status = 'sending', attempts = outbox.attempts + 1,
         locked_at = NOW(), lease_token = $3, updated_at = NOW()
     FROM candidates
     WHERE outbox.id = candidates.id
     RETURNING outbox.id, outbox.payload, outbox.attempts, outbox.lease_token, outbox.kind`,
    [boundedLimit, STALE_LOCK_MINUTES, leaseToken, MAX_ATTEMPTS]
  );
  return result.rows;
}

async function finishSupportEmail(id, attempts, result, leaseToken) {
  const succeeded = Boolean(result?.success);
  const terminal = !succeeded && attempts >= MAX_ATTEMPTS;
  const status = succeeded ? 'sent' : terminal ? 'failed' : 'pending';
  const retryMinutes = Math.min(60, 2 ** Math.max(0, attempts - 1));
  const updateResult = await db.query(
    `UPDATE support_email_outbox
     SET status = $1::varchar,
         sent_at = CASE WHEN $1::varchar = 'sent' THEN NOW() ELSE sent_at END,
         locked_at = NULL,
         lease_token = NULL,
         last_error = $2,
         next_attempt_at = CASE WHEN $1::varchar = 'pending' THEN NOW() + ($3::integer * INTERVAL '1 minute') ELSE next_attempt_at END,
         updated_at = NOW()
     WHERE id = $4
       AND status = 'sending'
       AND attempts = $5
       AND lease_token = $6`,
    [status, succeeded ? null : String(result?.error || 'Email send failed').slice(0, 2000), retryMinutes, id, attempts, leaseToken || null]
  );
  return leaseToken ? (updateResult.rowCount === 1 ? status : 'stale') : status;
}

async function processSupportEmailOutbox() {
  const rows = await claimSupportEmails();
  let sent = 0;
  let retried = 0;
  let failed = 0;
  for (const row of rows) {
    let result;
    try {
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      if (row.kind === 'customer360') {
        // Serialize with customer erasure. A previously claimed job cannot
        // retain a usable payload after the customer is erased.
        const client = await db.connect();
        try {
          await client.query('BEGIN');
          const linked = await client.query(
            `SELECT u.id FROM customer_outbound_messages o JOIN users u ON u.id=o.customer_id
              JOIN support_email_outbox e ON e.id=$1 AND (e.id=o.outbox_id OR e.idempotency_key='customer360:'||o.id::text)
              WHERE o.erased_at IS NULL AND u.deleted_at IS NULL FOR SHARE OF u`,[row.id]);
          const active=await client.query(
            "SELECT payload FROM support_email_outbox WHERE id=$1 AND status='sending' AND lease_token=$2 FOR UPDATE",[row.id,row.lease_token]);
          if (!linked.rows.length || !active.rows.length) { await client.query('COMMIT'); continue; }
          result = await sendEmail(active.rows[0].payload);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch(()=>{});
          throw error;
        } finally { client.release(); }
      } else result = await sendEmail(payload);
    } catch (error) {
      result = { success: false, error: error.message };
    }
    try {
      let status;
      // If persistence fails after provider acceptance, retry the exact
      // completion against this lease, never rewrite it as a send failure.
      try { status = await finishSupportEmail(row.id, Number(row.attempts || 0), result, row.lease_token); }
      catch { status = await finishSupportEmail(row.id, Number(row.attempts || 0), result, row.lease_token); }
      if (status === 'stale') continue;
      if (status === 'sent') sent += 1;
      else if (status === 'pending') retried += 1;
      else failed += 1;
    } catch (error) {
      // Lease remains reclaimable using the original provider idempotency
      // key; a broken row must not block subsequent emails in the batch.
      logger.error('Support email finalization deferred', { id: row.id, error: error.message });
    }
  }
  return { claimed: rows.length, sent, retried, failed };
}

async function retryFailedSupportEmails(conversationId) {
  const result = await db.query(
    `UPDATE support_email_outbox
     SET status = 'pending', attempts = 0, next_attempt_at = NOW(),
         locked_at = NULL, last_error = NULL, updated_at = NOW()
     WHERE conversation_id = $1 AND status = 'failed'
       AND last_error IS DISTINCT FROM 'Delivery outcome uncertain; manual reconciliation required'
       AND last_error IS DISTINCT FROM 'Customer erased; do not retry'
     RETURNING id`,
    [conversationId]
  );
  return { queued: result.rows.length };
}

module.exports = {
  MAX_ATTEMPTS,
  enqueueSupportEmail,
  sendSupportEmail,
  processSupportEmailOutbox,
  retryFailedSupportEmails,
};
