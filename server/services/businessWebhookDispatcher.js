'use strict';

/**
 * server/services/businessWebhookDispatcher.js
 *
 * Outbound business webhook dispatcher (Group 19 slice 1, finding G19-A1).
 *
 * Until this slice, no server code ever inserted into webhook_delivery_log:
 * owners could register webhooks, but nothing was ever delivered and the
 * retry worker always found zero rows. The dispatcher closes that gap by
 * writing one pending delivery row per subscribed event at event time and
 * letting the existing webhook retry worker deliver due rows (it already
 * handles attempts, exponential backoff, the 8-attempt budget and the 24h
 * cap, which this slice does not change).
 *
 * Shape decision (D-1349): rows are written pending at event time, never
 * POSTed synchronously. A synchronous POST would duplicate the worker's
 * retry/backoff logic on the request path and lose the delivery entirely
 * if the process restarts mid-request; a queued row survives restarts and
 * is delivered by the single existing delivery path (worker + admin retry
 * + test-send all flow through attemptWebhookRedelivery).
 *
 * Delivery row lifecycle (derived from the columns migration 227 already
 * provides; no status column is added):
 *   pending   completed_at IS NULL and attempt_number < 8 and next_retry_at
 *             is set (due) or NULL (parked, see below)
 *   delivered completed_at IS NOT NULL
 *   failed    attempt_number >= 8 (budget exhausted; the worker records an
 *             incident) or parked with an error_message and next_retry_at
 *             NULL because the parent webhook was deleted/deactivated
 * Attempts, next_retry_at, http_status_code and response_body are stored
 * on every attempt by attemptWebhookRedelivery. Only ACTIVE webhooks
 * (is_active = true) subscribed to the event ever receive rows, and the
 * worker parks rows whose webhook was deactivated after enqueue instead
 * of dispatching to them.
 *
 * No signing or idempotency headers are added here (slice 2). Delivery is
 * notification only: this slice moves no money.
 */

const pool = require('../db');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { MAX_WEBHOOK_ATTEMPTS } = require('../controllers/opsActionsController');
const { isPracticeMode } = require('../practice/runtime');

/**
 * Deliverable event catalog (D-1350). These are exactly the event types
 * the owner UI already offers for subscription
 * (BusinessIntegrations.jsx WEBHOOK_EVENTS); no new business events are
 * invented here. Only the wired subset is actually emitted today (see
 * WIRED_EVENT_TYPES); the rest are subscribable and will emit once their
 * source is wired by a later slice.
 */
const WEBHOOK_EVENT_TYPES = Object.freeze([
  'appointment.created',
  'appointment.confirmed',
  'appointment.completed',
  'appointment.cancelled',
  'payment.received',
  'customer.joined',
  'review.received',
]);

/**
 * Events with a live emission point in this slice. review.received is
 * emitted by reviewsController.submitReview after a business_reviews row
 * is stored. The others stay unwired (D-1351): appointments carry no
 * business_id, food-order payment transitions are scattered across
 * money paths this slice must not touch, and there is no single
 * first-customer-of-a-business write to hook customer.joined to.
 */
const WIRED_EVENT_TYPES = Object.freeze(['review.received']);

/** Event type used by the owner test-send endpoint (D-1352). */
const TEST_EVENT_TYPE = 'webhook.test';

function isKnownWebhookEventType(eventType) {
  return typeof eventType === 'string' && WEBHOOK_EVENT_TYPES.includes(eventType);
}

/**
 * Derived delivery status for reads. The table carries no status column;
 * the lifecycle is fully determined by completed_at / attempt_number /
 * next_retry_at (see the header comment).
 */
function getDeliveryStatus(row) {
  if (!row) return null;
  if (row.completed_at) return 'delivered';
  if (Number(row.attempt_number) >= MAX_WEBHOOK_ATTEMPTS) return 'failed';
  if (row.next_retry_at === null && row.error_message) return 'failed';
  return 'pending';
}

const SSRF_BLOCKED_ERROR_HINTS = [
  'non_public_ip',
  'pinned_ip_mismatch',
  'dns_resolution',
  'https_required',
  'invalid_url',
  'webhook_redirect',
];

function serializeDelivery(row) {
  if (!row) return null;
  const status = getDeliveryStatus(row);
  const errMsg = String(row.error_message || '').toLowerCase();
  const blocked = SSRF_BLOCKED_ERROR_HINTS.some((hint) => errMsg.includes(hint));
  const response_body = blocked ? null : row.response_body;
  return { ...row, response_body, status };
}

/**
 * Write one pending delivery row per ACTIVE webhook of the business that
 * subscribes to the event. Rows start at attempt_number 0 with
 * next_retry_at = NOW() so the retry worker picks them up on its next
 * 2-minute run.
 *
 * @param {object} args
 * @param {number|string} args.businessId
 * @param {string} args.eventType must be in WEBHOOK_EVENT_TYPES
 * @param {object} args.payload JSON payload delivered as the POST body
 * @param {object} [args.client] pg client for in-transaction enqueue
 * @returns {Promise<object[]>} the inserted delivery rows (empty when no
 *   active webhook subscribes to the event)
 * @throws AppError 400 unknown_event_type
 */
async function enqueueBusinessWebhookEvent({ businessId, eventType, payload, client = null }) {
  if (!isKnownWebhookEventType(eventType)) {
    throw new AppError(`Unknown webhook event type: ${eventType}`, 400, 'unknown_event_type');
  }
  if (businessId === undefined || businessId === null || businessId === '') {
    throw new AppError('businessId is required', 400, 'validation_failed');
  }
  const db = client || pool;
  // Group 19 slice 5 (970; D-1382): production events enqueue only to
  // PRODUCTION webhooks. A test webhook never receives a production
  // event, and a production webhook never receives a test event through
  // this path (test sends are per-webhook manual actions via
  // enqueueTestDelivery, which targets the webhook the owner chose).
  const practice = isPracticeMode();
  const environment = practice ? 'test' : 'production';
  const { rows } = await db.query(
    `INSERT INTO webhook_delivery_log
       (webhook_id, event_type, payload, attempt_number, next_retry_at, is_test)
     SELECT w.id, $2::text, $3::jsonb, 0, NOW(), FALSE
       FROM business_webhooks w
      WHERE w.business_id::text = $1::text
        AND w.is_active = TRUE
        AND w.environment = $4
        AND $2::text = ANY (w.event_types)
     RETURNING *`,
    [String(businessId), eventType, JSON.stringify(payload || {}), environment]
  );
  if (practice && rows.length) {
    await db.query(
      `UPDATE webhook_delivery_log SET is_test = TRUE WHERE id = ANY($1::uuid[])`,
      [rows.map((row) => row.id)],
    );
  }
  return rows;
}

/**
 * Best-effort dispatch from a domain write: enqueue, but never fail the
 * caller's request when the dispatcher cannot write (the notification is
 * advisory; the business write already committed). Failures are logged.
 *
 * @returns {Promise<object[]|null>} inserted rows, or null when enqueue failed
 */
async function dispatchBusinessWebhookEvent(args) {
  try {
    return await enqueueBusinessWebhookEvent(args);
  } catch (err) {
    logger.warn('Business webhook dispatch failed (event not queued)', {
      businessId: args && args.businessId,
      eventType: args && args.eventType,
      error: err && err.message,
    });
    return null;
  }
}

/**
 * Write a single test delivery row for one webhook (owner test-send).
 * The row uses the synthetic webhook.test event with a test payload and
 * is_test = TRUE so history surfaces (slice 3) can tell it apart from
 * real event deliveries. Delivery itself goes through the normal worker
 * path; this only queues it.
 *
 * @param {object} args
 * @param {string} args.webhookId business_webhooks id (UUID)
 * @param {object} [args.client] pg client for in-transaction enqueue
 * @returns {Promise<object>} the inserted delivery row
 * @throws AppError 404 webhook_not_found / 409 webhook_not_active
 */
async function enqueueTestDelivery({ webhookId, client = null }) {
  const db = client || pool;
  const { rows: webhookRows } = await db.query(
    `SELECT id, business_id, webhook_url, event_types, is_active
       FROM business_webhooks
      WHERE id = $1`,
    [webhookId]
  );
  const webhook = webhookRows[0];
  if (!webhook) {
    throw new AppError('Webhook not found', 404, 'webhook_not_found');
  }
  if (!webhook.is_active) {
    throw new AppError('Webhook is not active', 409, 'webhook_not_active');
  }
  const payload = {
    test: true,
    event: TEST_EVENT_TYPE,
    webhook_id: webhook.id,
    business_id: webhook.business_id,
    sent_at: new Date().toISOString(),
  };
  const { rows } = await db.query(
    `INSERT INTO webhook_delivery_log
       (webhook_id, event_type, payload, attempt_number, next_retry_at, is_test)
     VALUES ($1, $2, $3::jsonb, 0, NOW(), TRUE)
     RETURNING *`,
    [webhook.id, TEST_EVENT_TYPE, JSON.stringify(payload)]
  );
  return rows[0];
}

module.exports = {
  WEBHOOK_EVENT_TYPES,
  WIRED_EVENT_TYPES,
  TEST_EVENT_TYPE,
  isKnownWebhookEventType,
  getDeliveryStatus,
  serializeDelivery,
  enqueueBusinessWebhookEvent,
  dispatchBusinessWebhookEvent,
  enqueueTestDelivery,
};
