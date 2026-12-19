'use strict';

// Shared identity extraction for inbound webhook receipts. The async inbox
// enqueue and the processing claim must derive the same object identity, or
// the ordering watermark would key on a different object than the inbox row
// an operator sees.
function webhookEventMeta(event) {
  const object = event?.data?.object || {};
  const eventType = String(event?.type || 'unknown');
  const objectType = eventType.startsWith('charge.dispute.') ? 'dispute'
    : eventType.split('.', 1)[0] || 'unknown';
  // Each refund/dispute/session has an independent lifecycle. Sharing the PI
  // watermark loses a valid older refund when another refund arrives first.
  const objectId = object.id ? String(object.id) : null;
  const eventCreated = Number.isSafeInteger(Number(event?.created)) ? Number(event.created) : null;
  return { eventType, objectType, objectId, eventCreated };
}

module.exports = { webhookEventMeta };
