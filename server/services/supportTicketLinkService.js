'use strict';

// One Door, One Case (Phase 1): this service used to insert into
// support_tickets. It now delegates to the single case-creation path so
// every contextual door (disputes, food, delivery, statements) creates
// a Case. The exported name and return shape are unchanged for the
// existing call sites; Phase 4 removes this shim once callers import
// supportCaseService directly.

const { createSupportCase } = require('./supportCaseService');

async function createLinkedSupportTicket(client, {
  userId,
  name,
  email,
  subject,
  category = 'general',
  priority = 'normal',
  source = 'direct',
  metadata = {},
  initialMessage,
  clientRequestId = null,
}) {
  const linkedType = metadata.linked_type || metadata.linkedType || null;
  const linkedId = metadata.linked_id || metadata.linkedId || null;
  return createSupportCase(client, {
    userId: userId || null,
    name,
    email,
    subject,
    message: initialMessage || subject,
    area: category,
    category,
    priority,
    linkedType,
    linkedId,
    metadata,
    clientRequestId,
    clientMessageId: clientRequestId,
    channel: source === 'email' ? 'email' : 'web_chat',
  });
}

module.exports = { createLinkedSupportTicket };
