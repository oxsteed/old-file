'use strict';

const crypto = require('crypto');
const AppError = require('../utils/appError');
const { createSupportCase } = require('./supportCaseService');

const KINDS = Object.freeze({
  issue: { table: 'delivery_issues', owner: 'reported_by_user_id', category: 'delivery_exception', linkedType: 'delivery_issue' },
  dispute: { table: 'delivery_driver_disputes', owner: 'driver_user_id', category: 'delivery_dispute', linkedType: 'delivery_dispute' },
});

function configuration(kind) {
  if (!Object.hasOwn(KINDS, kind)) throw new TypeError('Invalid delivery support record kind');
  return KINDS[kind];
}
function requestId(kind, jobId, recordId, actorId) {
  const hash = crypto.createHash('sha256').update(JSON.stringify(['delivery-support-v2',kind,String(jobId),String(recordId),String(actorId)])).digest('hex');
  return [hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join('-');
}

function publicCase(row) {
  return { id: row.id, caseNumber: row.case_number, ticket_number: row.case_number, status: row.status, priority: row.priority, created_at: row.created_at };
}
function matches(row, record, { actorId, jobId, kind, allowLegacy = false }) {
  const cfg = configuration(kind);
  if (!row || !record || String(record[cfg.owner]) !== String(actorId) ||
      String(record.delivery_job_id) !== String(jobId) || String(row.customer_id) !== String(actorId) ||
      row.category !== cfg.category || String(row.metadata?.deliveryJobId) !== String(jobId)) return false;
  if (row.linked_type === cfg.linkedType && String(row.linked_id) === String(record.id)) return true;
  // Cases created before explicit record links are shown only with exact
  // owner/job/category evidence and a unique referencing record.
  return allowLegacy && row.linked_type == null && row.linked_id == null && Number(row.reference_count) === 1;
}

async function createDeliverySupportCase(client, { kind, job, record, actorId, subject, message, priority, metadata = {} }) {
  const cfg = configuration(kind);
  if (!record || String(record[cfg.owner]) !== String(actorId) || String(record.delivery_job_id) !== String(job.id)) {
    throw new AppError('Delivery support context is unavailable', 409, 'delivery_support_context_conflict');
  }
  const key = requestId(kind, job.id, record.id, actorId);
  const ticket = await createSupportCase(client, {
    userId: actorId,
    subject, message, priority,
    category: cfg.category, area: 'logistics_stations',
    linkedType: cfg.linkedType, linkedId: String(record.id),
    metadata: { ...metadata, deliveryJobId: String(job.id), deliveryReference: job.reference },
    clientRequestId: key, clientMessageId: key,
  });
  // The common case store deduplicates globally by client_request_id.
  // Before linking the result, validate our exact actor and record identity.
  const { rows: [row] } = await client.query(
    'SELECT id, customer_id, category, linked_type, linked_id, metadata FROM support_conversations WHERE id=$1',
    [ticket.id],
  );
  if (!matches(row, record, { actorId, jobId: job.id, kind })) {
    throw new AppError('Delivery support context is unavailable', 409, 'delivery_support_context_conflict');
  }
  return ticket;
}

async function ownedCases(db, { kind, jobId, actorId, records }) {
  const cfg = configuration(kind);
  const ids = [...new Set(records.filter(r => r.support_ticket_id &&
    String(r[cfg.owner]) === String(actorId) && (jobId == null || String(r.delivery_job_id) === String(jobId)))
    .map(r => r.support_ticket_id))];
  if (!ids.length) return new Map();
  // Metadata is used only for the scope check and never sent to a participant.
  // Only the exact support case owner can see its identifier or status.
  const { rows } = await db.query(
    `SELECT c.id,c.case_number,c.customer_id,c.status,c.priority,c.created_at,c.category,
            c.linked_type,c.linked_id,c.metadata,
            (SELECT COUNT(*) FROM ${cfg.table} d WHERE d.support_ticket_id=c.id) AS reference_count
       FROM support_conversations c
      WHERE c.id=ANY($1::uuid[]) AND c.customer_id=$2`,
    [ids, actorId],
  );
  const byId = new Map(rows.map(row => [String(row.id),row]));
  return new Map(records.flatMap(record => {
    const row = byId.get(String(record.support_ticket_id));
    return matches(row, record, { actorId, jobId:jobId ?? record.delivery_job_id, kind, allowLegacy: true }) ? [[String(record.id),publicCase(row)]] : [];
  }));
}

async function projectDeliverySupportRecords(db, { kind, jobId, actorId, records }) {
  const cases = await ownedCases(db, { kind, jobId, actorId, records });
  return records.map(record => {
    const supportCase = cases.get(String(record.id)) || null;
    // The FK is not authorization. Remove any other actor's ID even
    // from legacy rows that were linked through a colliding request key.
    return {...record, support_ticket_id: supportCase?.id || null, supportCase};
  });
}

async function requireOwnedDeliverySupportCase(db, { kind, jobId, actorId, recordId }) {
  const cfg = configuration(kind);
  const { rows: [record] } = await db.query(
    `SELECT * FROM ${cfg.table} WHERE id=$1 AND delivery_job_id=$2 AND ${cfg.owner}=$3`,
    [recordId,jobId,actorId],
  );
  if (!record) throw new AppError('Delivery support context is unavailable',409,'delivery_support_context_conflict');
  const [projected] = await projectDeliverySupportRecords(db,{kind,jobId,actorId,records:[record]});
  if (!projected.supportCase) throw new AppError('Delivery support context is unavailable',409,'delivery_support_context_conflict');
  return {record:projected, supportTicket:projected.supportCase};
}
function stripPrivateSupportActivity(row) {
  if (row?.event_type !== 'delivery_exception_reported' || !row.payload || typeof row.payload !== 'object') return row;
  const {supportTicketId, supportCaseId, ...payload} = row.payload;
  return {...row,payload};
}

module.exports = { createDeliverySupportCase, projectDeliverySupportRecords, requireOwnedDeliverySupportCase, stripPrivateSupportActivity };
