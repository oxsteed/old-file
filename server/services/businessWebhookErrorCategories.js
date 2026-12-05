'use strict';

/**
 * server/services/businessWebhookErrorCategories.js
 *
 * Delivery failure taxonomy (Group 19 slice 3, item 964 / G19-A14).
 *
 * Failures are classified at write time by the shared send path
 * (opsActionsController.attemptWebhookRedelivery) and the retry worker's
 * park path, and stored on the delivery row (webhook_delivery_log
 * .error_category, migration 20261205212500) so the owner failed view can
 * filter and group by cause without parsing free-text error messages.
 *
 * Taxonomy (D-1362), decided from the failure modes in the send path:
 *   auth     receiver refused the delivery for credentials (HTTP 401/403)
 *   provider receiver endpoint failed or was unreachable (HTTP 3xx, 429,
 *            5xx, DNS/connection errors, or an unclassifiable attempt
 *            error with no status: the receiver side is the only side
 *            that can still be at fault)
 *   payload  receiver rejected the request itself (other HTTP 4xx)
 *   timeout  the attempt exceeded the delivery timeout (abort)
 *   config   the delivery could not be attempted for an OxSteed-side
 *            configuration reason (no signing secret, safety-blocked
 *            target, webhook deactivated/deleted)
 *
 * This module is dependency-free on purpose: both the dispatcher side
 * (via opsActionsController) and the worker import it, and the dispatcher
 * already imports MAX_WEBHOOK_ATTEMPTS from opsActionsController, so a
 * classifier living in either of those modules would create a require
 * cycle.
 */

const ERROR_CATEGORIES = Object.freeze(['auth', 'provider', 'payload', 'timeout', 'config']);

/** HTTP 4xx codes that mean the receiver rejected the request itself. */
const PAYLOAD_STATUS_CODES = new Set([400, 404, 405, 406, 409, 410, 411, 412, 413, 414, 415, 422]);

function isTimeoutMessage(message) {
  return /abort|timed?\s?out|timeout/i.test(String(message || ''));
}

function isNetworkMessage(message) {
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket hang up|fetch failed|network/i
    .test(String(message || ''));
}

/**
 * Classify one failed delivery attempt.
 *
 * @param {object} args
 * @param {number|null} [args.status] HTTP status of the attempt, null when
 *   no response was received
 * @param {string} [args.errorMessage] recorded error text (response body
 *   on a failed status, fetch error text otherwise)
 * @param {string|null} [args.blockedReason] set when the attempt was
 *   refused before any fetch (no signing secret)
 * @param {string|null} [args.safetyBlockReason] set when the SSRF safety
 *   check refused the target before any fetch
 * @returns {string} one of ERROR_CATEGORIES
 */
function classifyDeliveryError({ status = null, errorMessage = '', blockedReason = null, safetyBlockReason = null } = {}) {
  if (blockedReason || safetyBlockReason) return 'config';
  const message = String(errorMessage || '');
  if (/webhook deactivated|webhook deleted/.test(message)) return 'config';
  if (/secret unavailable|signing secret|safety check/.test(message)) return 'config';
  if (status === 401 || status === 403) return 'auth';
  if (status === 408 || (status === null && isTimeoutMessage(message))) return 'timeout';
  if (status !== null && PAYLOAD_STATUS_CODES.has(status)) return 'payload';
  if (status !== null && (status >= 500 || status === 429 || (status >= 300 && status < 400))) return 'provider';
  if (status === null && isNetworkMessage(message)) return 'provider';
  if (status !== null && status >= 400 && status < 500) return 'payload';
  return 'provider';
}

module.exports = {
  ERROR_CATEGORIES,
  classifyDeliveryError,
};
