'use strict';

const cron = require('node-cron');
const crypto = require('crypto');
const logger = require('../utils/logger');
const db = require('../db');
const { eligibleRecipientSql } = require('../services/messageNotificationAccess');
const outboxEncryption = require('../security/messageNotificationOutboxEncryption');
const { sendNotification } = require('../services/notificationService');
const { withFencedJobLock } = require('./jobLockingService');

const CRON_EXPRESSION = '55 * * * * *';
const JOB_NAME = 'message-notification-outbox';
const MAX_ATTEMPTS = 8;
const STALE_LOCK_MINUTES = 15;

async function claimMessageNotifications(limit = 100) {
  const boundedLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
  const leaseToken = crypto.randomUUID();
  const { rows } = await db.query(
    `WITH candidates AS (
       SELECT id
       FROM message_notification_outbox
       WHERE (status = 'pending' AND next_attempt_at <= NOW())
          OR (status = 'sending' AND locked_at < NOW() - ($2::integer * INTERVAL '1 minute'))
       ORDER BY created_at, id
       FOR UPDATE SKIP LOCKED
       LIMIT $1
     )
     UPDATE message_notification_outbox outbox
       SET status = 'sending', attempts = outbox.attempts + 1,
            locked_at = NOW(), lease_token = $3, updated_at = NOW()
       FROM candidates
      WHERE outbox.id = candidates.id
      RETURNING outbox.id, outbox.message_id, outbox.conversation_id,
                outbox.recipient_id, outbox.attempts,
                outbox.lease_token`,
    [boundedLimit, STALE_LOCK_MINUTES, leaseToken]
  );
  return rows || [];
}

// Recheck the exact currently leased recipient/message scope before
// loading a queued snapshot, and again immediately before provider I/O.
// A lost lease can never complete the newer worker's attempt.
async function authorizedClaim(row, includePayload=false) {
  const { rows } = await db.query(
    `SELECT ${includePayload ? outboxEncryption.payloadProjection() : 'outbox.id'}
       FROM message_notification_outbox outbox
      WHERE outbox.id=$1 AND outbox.message_id=$2 AND outbox.conversation_id=$3
        AND outbox.recipient_id=$4 AND outbox.status='sending'
        AND outbox.attempts=$5 AND outbox.lease_token=$6
        AND ${eligibleRecipientSql('$2','$3','$4','$7')}`,
    [row.id,row.message_id,row.conversation_id,row.recipient_id,row.attempts,row.lease_token,String(row.conversation_id)]);
  return rows[0] || null;
}

async function finishMessageNotification(id, attempts, result, leaseToken) {
  const succeeded = result?.success !== false;
  const terminal = !succeeded && attempts >= MAX_ATTEMPTS;
  const status = succeeded ? 'sent' : terminal ? 'failed' : 'pending';
  const retryMinutes = Math.min(60, 2 ** Math.max(0, attempts - 1));
  const updateResult = await db.query(
    `UPDATE message_notification_outbox
        SET status = $1,
            sent_at = CASE WHEN $5::boolean THEN NOW() ELSE sent_at END,
            locked_at = NULL,
            lease_token = NULL,
            last_error = $2,
            next_attempt_at = CASE WHEN $6::boolean THEN NOW() + ($3::integer * INTERVAL '1 minute') ELSE next_attempt_at END,
            updated_at = NOW()
      WHERE id = $4
        AND status = 'sending'
        AND attempts = $7
        AND lease_token = $8`,
    [
      status,
      succeeded ? null : String(result?.error || 'Message notification delivery failed').slice(0, 2000),
      retryMinutes,
      id,
      succeeded,
      status === 'pending',
      attempts,
      leaseToken || null,
    ]
  );
  const outcome = leaseToken ? (updateResult.rowCount === 1 ? status : 'stale') : status;
  if (outcome === 'failed') {
    // P1-268: terminal rows are now listed and retryable from the admin
    // Conversations page; the error log line is the alert hook.
    logger.error('Message notification dead-lettered', { outboxId: id, attempts, error: String(result?.error || '').slice(0, 300) });
  }
  return outcome;
}

async function listFailedMessageNotifications({ limit = 50, offset = 0 } = {}) {
  const boundedLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const boundedOffset = Math.max(0, Number(offset) || 0);
  const [{ rows }, { rows: [count] }] = await Promise.all([
    db.query(
      `SELECT id, message_id, conversation_id, recipient_id, attempts, last_error, created_at, updated_at
         FROM message_notification_outbox
        WHERE status = 'failed'
        ORDER BY updated_at DESC, id DESC
        LIMIT $1 OFFSET $2`,
      [boundedLimit, boundedOffset]
    ),
    db.query(`SELECT COUNT(*)::int AS total FROM message_notification_outbox WHERE status = 'failed'`),
  ]);
  return { items: rows || [], total: count?.total || 0, limit: boundedLimit, offset: boundedOffset };
}

// Moves dead-lettered rows back to pending with a fresh attempt budget. Only
// 'failed' rows are touched, so a retry can never double-send a sent row or
// steal a live lease.
async function retryFailedMessageNotifications(ids) {
  const list = Array.isArray(ids) ? ids.map(String).filter(Boolean).slice(0, 500) : null;
  const { rows } = await db.query(
    `WITH batch AS (
       SELECT id FROM message_notification_outbox
        WHERE status = 'failed' AND ($1::text[] IS NULL OR id::text = ANY($1::text[]))
        ORDER BY updated_at, id FOR UPDATE SKIP LOCKED LIMIT 500
     ) UPDATE message_notification_outbox
        SET status = 'pending', attempts = 0, next_attempt_at = NOW(),
            locked_at = NULL, lease_token = NULL, updated_at = NOW()
      WHERE status = 'failed'
        AND id IN (SELECT id FROM batch)
      RETURNING id`,
    [list]
  );
  return rows.map((r) => r.id);
}

function normalizePayload(payload) {
  const value = typeof payload === 'string' ? JSON.parse(payload) : (payload || {});
  const conversationId = value.conversationId || null;
  const messageId = value.messageId || null;
  // Slice H (item 78): push/in-app deep link opens the exact conversation
  // and scrolls to the new message (#msg-<messageId>, consumed by the
  // thread's hash scroll). Slice H (item 74): digestDelayed marks rows held
  // 1 hour for the per-conversation email digest.
  const deepLink = conversationId && messageId
    ? `/messages/${conversationId}#msg-${messageId}`
    : null;
  return {
    conversationId,
    messageId,
    senderName: String(value.senderName || 'OxSteed user').slice(0, 255),
    body: String(value.body || 'New message').slice(0, 500),
    actionUrl: deepLink
      || (typeof value.actionUrl === 'string' && value.actionUrl.startsWith('/')
        ? value.actionUrl.slice(0, 500)
        : null),
    deepLink,
    digestDelayed: value.digestDelayed === true,
  };
}

// Slice H (items 73, 76): release a claimed row back to pending at the end
// of the DND window instead of sending or dropping it.
async function deferMessageNotification(id, deferUntil, leaseToken) {
  const updateResult = await db.query(
    `UPDATE message_notification_outbox
        SET status = 'pending',
            next_attempt_at = $2,
            locked_at = NULL,
            lease_token = NULL,
            updated_at = NOW()
      WHERE id = $1
        AND status = 'sending'
        AND lease_token = $3`,
    [id, deferUntil, leaseToken || null]
  );
  return updateResult.rowCount === 1 ? 'deferred' : 'stale';
}

async function processMessageNotificationOutbox(limit = 100) {
  const rows = await claimMessageNotifications(limit);
  let sent = 0;
  let retried = 0;
  let failed = 0;
  let suppressed = 0;
  let deferred = 0;

  for (const row of rows) {
    try {
      const current = await authorizedClaim(row, true);
      if (!current) {
        const status = await finishMessageNotification(row.id, Number(row.attempts || 0), { success: true }, row.lease_token);
        if (status !== 'stale') suppressed += 1;
        continue;
      }
      const payload = normalizePayload(outboxEncryption.present(row,current));
      if ((payload.conversationId && String(payload.conversationId) !== String(row.conversation_id))
        || (payload.messageId && String(payload.messageId) !== String(row.message_id))) {
        throw new Error('Message notification scope mismatch');
      }
      // Slice H (items 73, 74, 76): per-conversation level, 1-hour digest
      // (send only if still unread), and DND deferral. The gate fails open
      // to send when its own lookups error, so a prefs failure never drops
      // a notification silently.
      let gate = { action: 'send', reason: 'ok' };
      try {
        const { applyOutboxGate } = require('../services/msgNotifyService');
        gate = await applyOutboxGate({ row, payload });
      } catch (gateError) {
        logger.warn('Message notification gate failed; sending', { error: gateError.message });
      }
      if (gate.action === 'suppress') {
        const status = await finishMessageNotification(row.id, Number(row.attempts || 0), { success: true }, row.lease_token);
        if (status !== 'stale') suppressed += 1;
        continue;
      }
      if (gate.action === 'defer') {
        const outcome = await deferMessageNotification(row.id, gate.deferUntil, row.lease_token);
        if (outcome === 'deferred') deferred += 1;
        continue;
      }
      if (!(await authorizedClaim(row))) {
        const status = await finishMessageNotification(row.id, Number(row.attempts || 0), { success: true }, row.lease_token);
        if (status !== 'stale') suppressed += 1;
        continue;
      }
      const result = await sendNotification({
        userId: row.recipient_id,
        type: 'new_message',
        title: `New message from ${payload.senderName}`,
        body: payload.body,
        data: {
          conversationId: payload.conversationId || row.conversation_id,
          messageId: payload.messageId || row.message_id,
          deepLink: payload.deepLink,
        },
        action_url: payload.actionUrl || `/messages/${payload.conversationId || row.conversation_id}`,
        idempotencyKey: `message:${row.message_id}:${row.recipient_id}`,
      });
      const status = await finishMessageNotification(row.id, Number(row.attempts || 0), result, row.lease_token);
      if (status === 'stale') continue;
      if (status === 'sent') sent += 1;
      else if (status === 'pending') retried += 1;
      else failed += 1;
    } catch (error) {
      const status = await finishMessageNotification(row.id, Number(row.attempts || 0), {
        success: false,
        error: error.message,
      }, row.lease_token);
      if (status === 'stale') continue;
      if (status === 'pending') retried += 1;
      else failed += 1;
    }
  }

  return { claimed: rows.length, sent, retried, failed, suppressed, deferred };
}

async function runMessageNotificationOutbox() {
  let result = { claimed: 0, sent: 0, retried: 0, failed: 0 };
  await withFencedJobLock(JOB_NAME, async (fence) => {
    fence.assertActive(); // E03: abort the run if the job lease was lost
    result = await processMessageNotificationOutbox();
    if (result.claimed) logger.info('Message notification outbox processed', result);
  }, 120, { throwOnLockError: true });
  return result;
}

function startMessageNotificationOutboxJob() {
  cron.schedule(CRON_EXPRESSION, () => {
    runMessageNotificationOutbox().catch((error) => {
      logger.error('Message notification outbox worker failed', { error: error.message });
    });
  });
  logger.info('Message notification outbox job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  CRON_EXPRESSION,
  JOB_NAME,
  MAX_ATTEMPTS,
  claimMessageNotifications,
  finishMessageNotification,
  deferMessageNotification,
  listFailedMessageNotifications,
  retryFailedMessageNotifications,
  normalizePayload,
  processMessageNotificationOutbox,
  runMessageNotificationOutbox,
  startMessageNotificationOutboxJob,
};
