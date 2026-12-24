import api from './axios';

// Statement-level follow-up endpoints owned by the Group C workstream:
// statement reports, correction diffs, and case follow-up messaging.
//
// The investigation router is mounted at /api (see
// server/routes/statementInvestigation.js); the axios client already
// prefixes /api. Product is always explicit in these URLs so a report or
// diff can never be filed against the wrong archive.

function productBase(product, documentId) {
  if (!product || !documentId) throw new Error('Invalid statement reference');
  return `/statements/${encodeURIComponent(String(product))}/documents/${encodeURIComponent(String(documentId))}`;
}

// reportType: 'missing_transaction' | 'wrong_opening_balance' |
// 'incomplete_period' | 'other_statement_problem'.
export function createStatementReport(product, documentId, { reportType, description = '' } = {}) {
  return api.post(`${productBase(product, documentId)}/reports`, { reportType, description })
    .then((response) => response.data);
}

export function listStatementReports(product, documentId, { signal } = {}) {
  return api.get(`${productBase(product, documentId)}/reports`, { signal })
    .then((response) => response.data);
}

export function getCorrectionDiff(product, documentId, correctionId, { signal } = {}) {
  if (!correctionId) throw new Error('Invalid correction reference');
  return api.get(
    `${productBase(product, documentId)}/corrections/${encodeURIComponent(String(correctionId))}/diff`,
    { signal },
  ).then((response) => response.data);
}

// Case follow-up messaging uses the One Case endpoints (Phase 2):
// statement cases are support cases, so the thread and reply live on
// /support/my-cases. The response is mapped back to the { ticket,
// messages } shape this module's consumers already read, with the
// case carrying ticket_number as an alias of case_number.
// Idempotency-Key dedupes retried replies server-side.
export function getSupportTicket(ticketId, { signal } = {}) {
  if (!ticketId) throw new Error('Invalid support case');
  return api.get(`/support/my-cases/${encodeURIComponent(String(ticketId))}`, { signal })
    .then((response) => {
      const data = response.data || {};
      return { ticket: data.case || null, messages: data.messages || [] };
    });
}

export function replyToSupportTicket(ticketId, content, { idempotencyKey } = {}) {
  if (!ticketId) throw new Error('Invalid support case');
  return api.post(
    `/support/my-cases/${encodeURIComponent(String(ticketId))}/reply`,
    { content },
    idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined,
  ).then((response) => response.data);
}

// Statement dispute messaging: GET/POST /api/statements/disputes/:disputeId/messages.
// The dispute id is the oxsteed_credit_disputes row id carried on the
// credit_disputes caseRef. The POST body carries the idempotency key; the
// response echoes { message, replayed }.
export function listDisputeMessages(disputeId, { signal } = {}) {
  if (!disputeId) throw new Error('Invalid statement dispute');
  return api.get(`/statements/disputes/${encodeURIComponent(String(disputeId))}/messages`, { signal })
    .then((response) => response.data);
}

export function postDisputeMessage(disputeId, { message, evidenceText, evidenceFileUrl, idempotencyKey } = {}) {
  if (!disputeId) throw new Error('Invalid statement dispute');
  return api.post(
    `/statements/disputes/${encodeURIComponent(String(disputeId))}/messages`,
    {
      message,
      ...(evidenceText ? { evidenceText } : {}),
      ...(evidenceFileUrl ? { evidenceFileUrl } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    },
  ).then((response) => response.data);
}
