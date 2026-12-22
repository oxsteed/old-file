'use strict';

/**
 * Stripe webhook acknowledge-fast async inbox.
 *
 * The HTTP endpoint verifies the signature, persists the event identity as
 * a 'pending' webhook_event_receipts row, and acknowledges immediately.
 * Processing happens here: a worker claims due rows, re-fetches each event
 * from the Stripe API (never a stored payload, so nothing at rest can be
 * tampered into a money movement), and runs the same verified-event
 * handler the synchronous endpoint used, with its receipt claim, ordering
 * watermark, and idempotent money handlers unchanged.
 *
 * Failure handling is internal, not provider-dependent: a failed attempt
 * is rescheduled with exponential backoff, and after MAX_ATTEMPTS the row
 * becomes 'dead_letter' for operator replay/resolve in the admin receipts
 * page. Money paths fail closed: an event that cannot be re-fetched,
 * does not match its receipt, or fails handling is never marked processed.
 *
 * Kill switch: STRIPE_WEBHOOK_ASYNC_ENABLED=false restores synchronous
 * in-request processing. Default ON; rows already queued keep draining
 * either way, so flipping the switch never strands an acknowledged event.
 */
const db = require('../db');
const logger = require('../utils/logger');
const { webhookEventMeta } = require('../utils/webhookEventMeta');
const { recordException } = require('./reconciliationExceptions');

const JOB_NAME = 'stripe-webhook-inbox';
const MAX_ATTEMPTS = 8;
const DEFAULT_BATCH = 10;
const TIME_BUDGET_MS = 50_000;

function asyncEnabled() {
  return String(process.env.STRIPE_WEBHOOK_ASYNC_ENABLED || '').trim().toLowerCase() !== 'false';
}

// 1m, 5m, 15m, 1h, 4h, 12h, then capped at 12h. Eight attempts span about
// a day and a half, inside Stripe's event-retrieval window.
function backoffSeconds(attempts) {
  const schedule = [60, 300, 900, 3600, 14400, 43200, 43200];
  const index = Math.min(Math.max(Number(attempts) || 1, 1) - 1, schedule.length - 1);
  return schedule[index];
}

function getStripe() {
  return require('../practice/stripeClient.js').getStripeClient();
}

/**
 * Persist a signature-verified event as pending. Idempotent on
 * (provider, event_id): a redelivery of an already-persisted event is
 * acknowledged as a duplicate in whatever state the row is in (pending,
 * processing, processed, failed awaiting retry, dead_letter, resolved),
 * because the event is durably recorded exactly once.
 */
async function enqueueVerifiedStripeEvent(event, destination) {
  const { eventType, objectType, objectId, eventCreated } = webhookEventMeta(event);
  const { rows } = await db.query(
    `INSERT INTO webhook_event_receipts
       (provider, event_id, event_type, object_type, object_id, event_created,
        status, account_id, destination, attempts, next_attempt_at)
     VALUES ('stripe', $1, $2, $3, $4, $5, 'pending', $6, $7, 0, NOW())
     ON CONFLICT (provider, event_id) DO NOTHING
     RETURNING id, status`,
    [String(event.id), eventType, objectType, objectId, eventCreated, event.account || null, destination]
  );
  if (rows.length) return { enqueued: true, duplicate: false, receiptId: rows[0].id, status: rows[0].status };
  const { rows: existing } = await db.query(
    `SELECT id, status FROM webhook_event_receipts WHERE provider = 'stripe' AND event_id = $1`,
    [String(event.id)]
  );
  return {
    enqueued: false,
    duplicate: true,
    receiptId: existing[0]?.id || null,
    status: existing[0]?.status || null,
  };
}

// Atomically claim due rows. The claim increments attempts, so every drain
// attempt (including a failed re-fetch) counts toward the dead-letter cap.
// Ordered oldest-event-first so same-object transitions apply in order;
// processing is sequential for the same reason.
async function claimDueReceipts(limit, receiptId = null) {
  const { rows } = await db.query(
    `WITH due AS (
       SELECT id
         FROM webhook_event_receipts
        WHERE provider = 'stripe'
          AND ($2::bigint IS NULL OR id = $2)
          AND (status = 'pending'
               OR (status = 'failed'
                   AND (next_attempt_at IS NULL OR next_attempt_at <= NOW())))
        ORDER BY event_created ASC NULLS LAST, first_seen_at ASC, id ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED
     )
     UPDATE webhook_event_receipts r
        SET status = 'processing', attempts = r.attempts + 1,
            last_seen_at = NOW(), next_attempt_at = NULL
       FROM due
      WHERE r.id = due.id
      RETURNING r.id, r.event_id, r.event_type, r.status, r.attempts,
                r.account_id, r.destination, r.event_created, r.first_seen_at`,
    [limit, receiptId]
  );
  // UPDATE ... RETURNING does not preserve the due order; restore it here
  // so sequential processing applies same-object events oldest first.
  return rows.sort((a, b) => {
    const aCreated = a.event_created === null ? Number.POSITIVE_INFINITY : Number(a.event_created);
    const bCreated = b.event_created === null ? Number.POSITIVE_INFINITY : Number(b.event_created);
    if (aCreated !== bCreated) return aCreated - bCreated;
    const bySeen = new Date(a.first_seen_at) - new Date(b.first_seen_at);
    return bySeen !== 0 ? bySeen : Number(a.id) - Number(b.id);
  });
}

// Rows claimed but not reached inside the time budget go back to pending
// without burning the attempt the claim counted.
async function releaseClaimed(receiptIds) {
  if (!receiptIds.length) return;
  await db.query(
    `UPDATE webhook_event_receipts
        SET status = 'pending', attempts = GREATEST(attempts - 1, 0),
            next_attempt_at = NOW(), last_seen_at = NOW()
      WHERE id = ANY($1) AND status = 'processing'`,
    [receiptIds]
  );
}

/**
 * After a failed attempt, reschedule with backoff or dead-letter. Only
 * rows still in a failed/processing state transition, so a row an operator
 * resolved mid-attempt is never resurrected. Returns the new status.
 */
async function scheduleRetryOrDeadLetter(receipt, error) {
  const attempts = Number(receipt.attempts) || 1;
  const dead = attempts >= MAX_ATTEMPTS;
  const { rows } = await db.query(
    `UPDATE webhook_event_receipts
        SET status = $2::text,
            next_attempt_at = CASE WHEN $2::text = 'dead_letter' THEN NULL
                                   ELSE NOW() + make_interval(secs => $3::int) END,
            dead_letter_at = CASE WHEN $2::text = 'dead_letter' THEN NOW() ELSE dead_letter_at END,
            last_seen_at = NOW(),
            last_error = LEFT(COALESCE($4, last_error, 'Webhook processing failed'), 1000)
      WHERE id = $1 AND status IN ('failed', 'processing', 'pending')
      RETURNING status`,
    [receipt.id, dead ? 'dead_letter' : 'failed', backoffSeconds(attempts), error?.message || null]
  );
  const status = rows[0]?.status || null;
  if (status === 'dead_letter') {
    logger.error('Stripe webhook event dead-lettered', {
      receiptId: receipt.id, eventId: receipt.event_id, eventType: receipt.event_type, attempts,
    });
    await recordException({
      domain: 'webhook_receipt',
      referenceId: `stripe:${receipt.event_id}`,
      severity: 'warning',
      summary: `Stripe webhook ${receipt.event_type || ''} ${receipt.event_id} dead-lettered after ${attempts} attempts; replay or resolve in admin webhook receipts`,
      details: { receiptId: receipt.id, attempts },
      sourceRunId: JOB_NAME,
    });
  }
  return status;
}

function captureResponse() {
  const out = { statusCode: 200, body: null, error: null };
  const res = {
    status(code) { out.statusCode = code; return res; },
    set() { return res; },
    json(body) { out.body = body; return res; },
  };
  const next = (err) => { out.error = err || null; };
  return { out, res, next };
}

async function processClaimedReceipt(receipt, { stripe, handleEvent }) {
  const client = stripe || getStripe();
  const event = await client.events.retrieve(
    receipt.event_id,
    receipt.account_id ? { stripeAccount: receipt.account_id } : undefined
  );
  // Fail closed on any mismatch between the persisted identity and the
  // re-fetched event: never run a handler for a different event/account.
  if (!event?.id || event.id !== receipt.event_id) {
    throw new Error('Stripe event re-fetch mismatch');
  }
  if (receipt.event_type && event.type !== receipt.event_type) {
    throw new Error('Stripe event type mismatch on re-fetch');
  }
  if (receipt.account_id && event.account && event.account !== receipt.account_id) {
    throw new Error('Stripe event account mismatch on re-fetch');
  }
  if (receipt.account_id && !event.account) event.account = receipt.account_id;
  const destination = receipt.destination === 'connect' || receipt.destination === 'platform'
    ? receipt.destination
    : (receipt.account_id ? 'connect' : 'platform');

  const handler = handleEvent
    || require('../controllers/webhookController').handleVerifiedStripeEvent;
  const { out, res, next } = captureResponse();
  await handler(event, destination, res, next, { preclaimedReceiptId: receipt.id });
  if (out.error || out.statusCode >= 400) {
    throw out.error || new Error(`Webhook handler returned ${out.statusCode}`);
  }
  return out.body;
}

/**
 * Drain due inbox rows sequentially. Injectable stripe/handleEvent for
 * tests; production callers use the defaults. The caller owns the fenced
 * job lock (see jobs/stripeWebhookInbox and kick below).
 */
async function drainStripeWebhookInbox({
  limit = DEFAULT_BATCH, stripe = null, handleEvent = null, timeBudgetMs = TIME_BUDGET_MS,
  receiptId = null,
} = {}) {
  const bounded = Math.min(Math.max(Number(limit) || DEFAULT_BATCH, 1), 100);
  const claimed = await claimDueReceipts(bounded, receiptId ? Number(receiptId) : null);
  const result = { claimed: claimed.length, processed: 0, failed: 0, deadLettered: 0, released: 0 };
  const startedAt = Date.now();
  for (let index = 0; index < claimed.length; index += 1) {
    if (index > 0 && Date.now() - startedAt > timeBudgetMs) {
      const remaining = claimed.slice(index).map((row) => row.id);
      await releaseClaimed(remaining);
      result.released = remaining.length;
      break;
    }
    const receipt = claimed[index];
    try {
      await processClaimedReceipt(receipt, { stripe, handleEvent });
      result.processed += 1;
    } catch (err) {
      const status = await scheduleRetryOrDeadLetter(receipt, err);
      if (status === 'dead_letter') result.deadLettered += 1;
      else if (status) result.failed += 1;
      logger.warn('Stripe webhook inbox attempt failed', {
        receiptId: receipt.id, eventId: receipt.event_id, attempts: receipt.attempts, status, error: err.message,
      });
    }
  }
  return result;
}

// Best-effort immediate drain after an enqueue, so the common case keeps
// near-synchronous latency without blocking the acknowledgement. The cron
// job is the backstop; both run under the same fenced lock, so a kick and
// a tick never drain concurrently. A kick that loses the lock is dropped:
// the lock holder (or the next tick) sees the persisted row.
let kickRunning = false;
let kickAgain = false;
function kickStripeWebhookInbox() {
  if (kickRunning) { kickAgain = true; return; }
  kickRunning = true;
  setImmediate(async () => {
    try {
      const { withFencedJobLock } = require('../jobs/jobLockingService');
      do {
        kickAgain = false;
        await withFencedJobLock(JOB_NAME, async (fence) => {
          fence.assertActive();
          await drainStripeWebhookInbox();
        }, 120, { throwOnLockError: false });
      } while (kickAgain);
    } catch (err) {
      logger.warn('Stripe webhook inbox kick failed; cron will retry', { error: err.message });
    } finally {
      kickRunning = false;
    }
  });
}

module.exports = {
  JOB_NAME,
  MAX_ATTEMPTS,
  asyncEnabled,
  backoffSeconds,
  enqueueVerifiedStripeEvent,
  drainStripeWebhookInbox,
  scheduleRetryOrDeadLetter,
  kickStripeWebhookInbox,
};
