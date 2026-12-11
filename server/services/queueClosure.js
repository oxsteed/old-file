'use strict';

// Slice C item 33 (Q11): closure model enforcement, built on top of
// docs/q11-closure-model.md (approved as written).
//
// One service for the three queues (support, incident, compliance) so
// an item cannot be closed in one queue under a weaker rule than the
// same risk would face in another. Every queue row carries a named
// owner, an age (time since opened plus time since last owner action),
// an escalation band, and a closure checklist; close is rejected by
// the server when a required condition is missing, with the missing
// condition named.
//
// Implementation choices the draft leaves open (recorded as decisions
// D-1311..D-1313):
// - Response bands are calendar maximums: support 1 day, live incident
//   1 hour, compliance 2 days. Band 2 is the next equal span, band 3
//   the one after, band 4 anything older; risk flags (money involved,
//   sanctions hit, money at risk uncontained 24h) raise the band.
// - "No unowned items" is enforced by display: an unassigned row shows
//   the queue lead as the accountable fallback owner and lands in the
//   overdue view for daily review. The queue lead is the fallback, not
//   a substitute for a named owner: reassigning to a person is the fix.
// - Money limits that move an item to the operations lead are the
//   existing money-approval limits by reference: any money-involved
//   item is at least band 3; the draft's open question on exact limits
//   is not answered here with invented numbers.

const db = require('../db');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { transitionTicket } = require('./supportTicketLifecycleService');
const incidentStore = require('./incidentStore');
const { transitionComplianceCase } = require('./complianceCaseService');
const { sendNotification } = require('./notificationService');
const { hasGlobalGrant } = require('../middleware/adminAuth');

const QUEUES = Object.freeze(['support', 'incident', 'compliance']);

// Response bands (maximums, not targets) from the draft section 3.
const BAND_MS = Object.freeze({
  support: 24 * 60 * 60 * 1000,
  incident: 60 * 60 * 1000,
  compliance: 2 * 24 * 60 * 60 * 1000,
});

const REFUND_RESOLUTIONS = new Set(['refund_customer', 'customer_wins', 'split_resolution']);

function msSince(value) {
  if (!value) return null;
  return Date.now() - new Date(value).getTime();
}

// Escalation band from age, with risk and reopen boosts. Bands are
// maximums: band 1 owner action, band 2 queue lead, band 3 operations
// lead, band 4 Emile.
function bandFor({ ageMs, bandMs, riskBand = 1, reopenedUntouched = false }) {
  let band;
  if (ageMs == null) band = 1;
  else if (ageMs <= bandMs) band = 1;
  else if (ageMs <= 2 * bandMs) band = 2;
  else if (ageMs <= 3 * bandMs) band = 3;
  else band = 4;
  band = Math.max(band, riskBand);
  if (reopenedUntouched) band = Math.min(4, band + 1);
  return band;
}

function ownerDisplay(ownerId, ownerName) {
  if (ownerId) return { id: String(ownerId), name: ownerName || 'Unnamed owner', unassigned: false };
  // No unowned items: the queue lead is the accountable fallback
  // owner, and the row lands in the overdue view until a person is
  // named. "Team" is never shown as the owner.
  return { id: null, name: 'Queue lead (unassigned)', unassigned: true };
}

async function recordClosureEvent(client, { queue, itemId, eventType, actorId, fromOwnerId, toOwnerId, reason, closingNote, moneyReference, band }) {
  await client.query(
    `INSERT INTO queue_closure_events
       (queue, item_id, event_type, actor_id, from_owner_id, to_owner_id, reason, closing_note, money_reference, band)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [queue, String(itemId), eventType, actorId || null, fromOwnerId || null, toOwnerId || null,
     reason || null, closingNote || null, moneyReference || null, band || null]
  );
}

async function reopenedCount(client, queue, itemId) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM queue_closure_events
      WHERE queue = $1 AND item_id = $2 AND event_type = 'reopened'`,
    [queue, String(itemId)]
  );
  return rows[0]?.n || 0;
}

async function lastReopenedAt(client, queue, itemId) {
  const { rows } = await client.query(
    `SELECT created_at FROM queue_closure_events
      WHERE queue = $1 AND item_id = $2 AND event_type = 'reopened'
      ORDER BY created_at DESC LIMIT 1`,
    [queue, String(itemId)]
  );
  return rows[0]?.created_at || null;
}

async function fetchQueueRows(client, queue, { itemId = null, limit = 100 } = {}) {
  if (queue === 'support') {
    const { rows } = await client.query(
      `SELECT t.id, t.ticket_number, t.subject, t.status, t.priority,
              t.created_at, t.assigned_to, t.assigned_at, t.first_response_at,
              t.metadata,
              u.first_name || ' ' || u.last_name AS owner_name,
              (SELECT MAX(e.created_at) FROM support_ticket_events e
                WHERE e.ticket_id = t.id
                  AND (t.assigned_to IS NULL OR e.actor_id = t.assigned_to)) AS last_owner_event_at,
              d.id AS linked_dispute_id, d.status AS linked_dispute_status,
              d.resolution AS linked_dispute_resolution, d.refund_amount AS linked_dispute_refund
         FROM support_tickets t
         LEFT JOIN users u ON u.id = t.assigned_to
         LEFT JOIN disputes d ON d.support_ticket_id = t.id
        WHERE t.status NOT IN ('resolved', 'closed')
          AND ($2::uuid IS NULL OR t.id = $2)
        ORDER BY t.created_at ASC
        LIMIT $1`,
      [limit, itemId]
    );
    return rows;
  }
  if (queue === 'incident') {
    const { rows } = await client.query(
      `SELECT i.id, i.type, i.severity, i.message, i.details, i.created_at,
              i.acknowledged_at, i.acknowledged_by, i.commander_id,
              i.verified_by, i.verified_at, i.resolved_at, i.resolution_notes,
              COALESCE(cu.first_name || ' ' || cu.last_name,
                       au.first_name || ' ' || au.last_name) AS owner_name,
              (SELECT MAX(n.created_at) FROM incident_notes n WHERE n.incident_id = i.id) AS last_note_at
         FROM incident_log i
         LEFT JOIN users cu ON cu.id = i.commander_id
         LEFT JOIN users au ON au.id = i.acknowledged_by
        WHERE i.resolved_at IS NULL
          AND ($2::bigint IS NULL OR i.id = $2)
        ORDER BY i.created_at ASC
        LIMIT $1`,
      [limit, itemId]
    );
    return rows;
  }
  const { rows } = await client.query(
    `SELECT c.id, c.case_type, c.subject_type, c.subject_id, c.severity,
            c.status, c.created_at, c.updated_at, c.assigned_to,
            c.evidence, c.sla_due_at,
            u.first_name || ' ' || u.last_name AS owner_name
       FROM oxsteed_credit_compliance_cases c
       LEFT JOIN users u ON u.id = c.assigned_to
      WHERE c.status IN ('open', 'investigating', 'escalated')
        AND ($2::uuid IS NULL OR c.id = $2)
      ORDER BY c.created_at ASC
      LIMIT $1`,
    [limit, itemId]
  );
  return rows;
}

async function presentOverviewRow(client, queue, row) {
  const bandMs = BAND_MS[queue];
  const ownerId = queue === 'support' ? row.assigned_to
    : queue === 'incident' ? (row.commander_id || row.acknowledged_by)
    : row.assigned_to;
  const openedAt = row.created_at;
  const lastOwnerActionAt = queue === 'support'
    ? (row.last_owner_event_at || row.first_response_at || row.assigned_at || row.created_at)
    : queue === 'incident'
      ? (row.last_note_at || row.acknowledged_at || row.created_at)
      : row.updated_at;
  const ageMs = msSince(openedAt);
  const sinceActionMs = msSince(lastOwnerActionAt);
  const reopened = await reopenedCount(client, queue, row.id);
  const reopenedAt = reopened > 0 ? await lastReopenedAt(client, queue, row.id) : null;
  const reopenedUntouched = Boolean(reopenedAt && lastOwnerActionAt
    && new Date(lastOwnerActionAt).getTime() <= new Date(reopenedAt).getTime());
  let riskBand = 1;
  if (queue === 'support' && row.linked_dispute_id && REFUND_RESOLUTIONS.has(row.linked_dispute_resolution)) riskBand = 3;
  if (queue === 'incident' && row.details?.money_at_risk === true) {
    riskBand = 3;
    if (ageMs != null && ageMs > 24 * 60 * 60 * 1000) riskBand = 4;
  }
  if (queue === 'compliance' && row.case_type === 'sanctions_hit') riskBand = 3;
  const band = bandFor({ ageMs: sinceActionMs, bandMs, riskBand, reopenedUntouched });
  const overdue = ownerId == null || sinceActionMs == null || sinceActionMs > bandMs;
  const checklist = await getClosureChecklist(client, queue, row.id, { row });
  return {
    id: row.id,
    queue,
    title: queue === 'support' ? (row.subject || `Ticket #${row.ticket_number}`)
      : queue === 'incident' ? (`${row.type}: ${row.message || ''}`.slice(0, 200))
      : (`${row.case_type} (${row.subject_type} ${row.subject_id})`),
    status: row.status,
    priority: row.priority || row.severity || null,
    owner: ownerDisplay(ownerId, row.owner_name),
    openedAt,
    lastOwnerActionAt,
    ageMs,
    sinceLastOwnerActionMs: sinceActionMs,
    band,
    overdue,
    reopenedCount: reopened,
    checklist: { met: checklist.conditions.filter((c) => c.met).length, total: checklist.conditions.length },
    moneyInvolved: checklist.moneyInvolved,
  };
}

// ─── OVERVIEW ───────────────────────────────────────────────────────
// One row per open item: owner, age, age since last owner action,
// escalation band, closure checklist state. Closed items are excluded
// (the queue is the work, not the archive); overdueOnly keeps the
// daily-review view the queue lead works from.
async function getQueueOverview(dbClient, queue, { overdueOnly = false, limit = 100 } = {}) {
  if (!QUEUES.includes(queue)) throw new AppError(`Unknown queue '${queue}'`, 400, 'queue_unknown');
  const client = dbClient || db;
  const rows = await fetchQueueRows(client, queue, { limit });
  const out = [];
  for (const row of rows) out.push(await presentOverviewRow(client, queue, row));
  return overdueOnly ? out.filter((item) => item.overdue) : out;
}

async function getQueueItemOverview(dbClient, queue, itemId) {
  if (!QUEUES.includes(queue)) throw new AppError(`Unknown queue '${queue}'`, 400, 'queue_unknown');
  const client = dbClient || db;
  const rows = await fetchQueueRows(client, queue, { itemId, limit: 1 });
  if (!rows.length) return null;
  return presentOverviewRow(client, queue, rows[0]);
}

// ─── CLOSURE CHECKLIST ──────────────────────────────────────────────
// Each condition names what is missing. `row` is an internal fast path
// so the overview does not re-read the item per row.
async function getClosureChecklist(dbClient, queue, itemId, { row = null, closingNote = null, moneyReference = null } = {}) {
  if (!QUEUES.includes(queue)) throw new AppError(`Unknown queue '${queue}'`, 400, 'queue_unknown');
  const client = dbClient || db;
  const conditions = [];
  let moneyInvolved = false;
  let secondPersonRequired = false;
  let ownerId = null;
  let openerId = null;

  if (queue === 'support') {
    const item = row || (await client.query(
      `SELECT t.*, d.id AS linked_dispute_id, d.status AS linked_dispute_status,
              d.resolution AS linked_dispute_resolution, d.refund_amount AS linked_dispute_refund
         FROM support_tickets t
         LEFT JOIN disputes d ON d.support_ticket_id = t.id
        WHERE t.id = $1`,
      [itemId]
    )).rows[0];
    if (!item) throw new AppError('Support ticket not found', 404, 'queue_item_not_found');
    ownerId = item.assigned_to;
    openerId = item.user_id;
    const note = (closingNote ?? item.metadata?.resolution_summary ?? '').trim();
    const moneyRef = (moneyReference ?? item.metadata?.money_reference ?? '').trim();
    const dispute = item.linked_dispute_id ? {
      id: item.linked_dispute_id, status: item.linked_dispute_status,
      resolution: item.linked_dispute_resolution, refund: item.linked_dispute_refund,
    } : null;
    moneyInvolved = Boolean(
      dispute && REFUND_RESOLUTIONS.has(dispute.resolution) && Number(dispute.refund || 0) > 0
    ) || Boolean(item.metadata?.money_promised);
    let paymentRefunded = false;
    if (moneyInvolved && dispute) {
      const { rows } = await client.query(
        `SELECT p.status, p.stripe_refund_id FROM payments p
          WHERE p.id = COALESCE(
            (SELECT payment_id FROM disputes WHERE id = $1),
            (SELECT id FROM payments WHERE job_id = (SELECT job_id FROM disputes WHERE id = $1) ORDER BY id DESC LIMIT 1)
          )`,
        [dispute.id]
      );
      paymentRefunded = rows[0]?.status === 'refunded' || Boolean(rows[0]?.stripe_refund_id);
    }
    secondPersonRequired = moneyInvolved
      || Boolean(item.metadata?.involves_access) || Boolean(item.metadata?.involves_sanctions);
    conditions.push(
      { key: 'request_resolved', met: ['resolved', 'closed'].includes(item.status) || note.length > 0,
        detail: 'The customer request is resolved or a documented workaround is accepted (closing note states what was done).' },
      { key: 'money_completed', met: !moneyInvolved || paymentRefunded,
        detail: moneyInvolved ? 'Promised money movement is completed and confirmed, not merely requested.' : 'No money movement was promised on this item.' },
      { key: 'linked_records_agree', met: !dispute || ['resolved', 'closed'].includes(dispute.status),
        detail: dispute ? `Linked dispute is ${dispute.status}; it must show the same outcome as the ticket.` : 'No linked dispute.' },
      { key: 'closing_note', met: note.length > 0 && (!moneyInvolved || moneyRef.length > 0),
        detail: moneyInvolved ? 'Closing note states what was done, what money moved, and the reference for it.' : 'Closing note states what was done.' },
    );
  } else if (queue === 'incident') {
    const item = row || (await client.query(
      'SELECT * FROM incident_log WHERE id = $1', [itemId]
    )).rows[0];
    if (!item) throw new AppError('Incident not found', 404, 'queue_item_not_found');
    ownerId = item.commander_id || item.acknowledged_by;
    const details = item.details || {};
    const moneyAtRisk = details.money_at_risk === true;
    const moneyOwed = Number(details.money_owed_cents || 0) > 0;
    moneyInvolved = moneyAtRisk || moneyOwed;
    const rootCause = String(details.root_cause || '').trim();
    const rootCauseOk = rootCause.length >= 3
      && (rootCause.toLowerCase() !== 'unknown'
        || (details.follow_up_item_id && details.follow_up_owner));
    secondPersonRequired = true; // verification is always second-person (draft section 4)
    // G19R2-B4: the closing note supplied at close time is the
    // containment evidence. Requiring a pre-existing resolution_notes
    // made the gate unreachable, because the only writers of that
    // column set resolved_at in the same update.
    const containmentNote = String(closingNote || item.resolution_notes || '').trim();
    conditions.push(
      { key: 'failure_contained', met: containmentNote.length > 0,
        detail: 'The failure is contained and the affected service is verified working, not merely restarted (resolution note required).' },
      { key: 'money_accounted', met: !moneyInvolved || details.money_accounted_for === true,
        detail: moneyInvolved ? 'Affected customers and money are accounted for: who was affected, what is owed, remediation complete or tracked.' : 'No customer money is at risk on this incident.' },
      { key: 'root_cause_noted', met: rootCauseOk,
        detail: 'A root cause note exists; "unknown" is acceptable only with a named follow-up investigation item and an owner.' },
      { key: 'second_person_verified', met: Boolean(item.verified_by)
        && String(item.verified_by) !== String(item.commander_id || item.acknowledged_by || ''),
        detail: 'A second person (not the incident commander) verified the service and the customer accounting.' },
    );
  } else {
    const item = row || (await client.query(
      'SELECT * FROM oxsteed_credit_compliance_cases WHERE id = $1', [itemId]
    )).rows[0];
    if (!item) throw new AppError('Compliance case not found', 404, 'queue_item_not_found');
    ownerId = item.assigned_to;
    const evidence = item.evidence || {};
    const note = (closingNote ?? item.resolution_note ?? '').trim();
    const moneyBlocked = evidence.money_blocked === true;
    moneyInvolved = moneyBlocked;
    const blockStatus = String(evidence.money_block_status || '');
    const blockOk = !moneyBlocked
      || (blockStatus === 'lifted'
        || (blockStatus === 'sustained' && Boolean(evidence.money_block_review_date)));
    const notifyRequired = ['sanctions_hit', 'manual'].includes(item.case_type);
    const notified = !notifyRequired || Boolean(evidence.notification_reference);
    secondPersonRequired = item.case_type === 'sanctions_hit' || moneyBlocked;
    conditions.push(
      { key: 'decision_recorded', met: note.length > 0,
        detail: 'The decision is recorded with decision maker, reason, evidence relied on, and timestamp (closing note is the reason).' },
      { key: 'audit_record_exists', met: true,
        detail: 'The close transition writes the audit record retrievable by item id.' },
      { key: 'customer_notified', met: notified,
        detail: notifyRequired ? 'The affected customer or partner was notified and the notification is linked to the item (evidence.notification_reference).' : 'No notification is required for this case type.' },
      { key: 'money_block_resolved', met: blockOk,
        detail: moneyBlocked ? 'The money block is lifted through the money workflow or sustained with a written reason and a review date.' : 'This case imposes no money block.' },
    );
  }

  const missing = conditions.filter((c) => !c.met).map((c) => c.key);
  return {
    queue, itemId: String(itemId), moneyInvolved, secondPersonRequired,
    ownerId: ownerId ? String(ownerId) : null, openerId: openerId ? String(openerId) : null,
    conditions, missing, canClose: missing.length === 0,
  };
}

// ─── CLOSE ──────────────────────────────────────────────────────────
// Enforces the checklist and the second-person rule, then closes
// through the queue's own transition (the money workflow still owns
// money movement; this only records the closure).
async function closeQueueItem(dbClient, queue, itemId, actor, { closingNote, moneyReference, stepup = null, req = null } = {}) {
  if (!QUEUES.includes(queue)) throw new AppError(`Unknown queue '${queue}'`, 400, 'queue_unknown');
  if (!actor?.id) throw new AppError('Authentication required', 401, 'authentication_required');
  const note = String(closingNote || '').trim();
  if (note.length < 10) {
    throw new AppError('A closing note (at least 10 characters) is required.', 400, 'validation_failed', {
      closingNote: 'A closing note (at least 10 characters) is required.',
    });
  }
  const checklist = await getClosureChecklist(dbClient, queue, itemId, { closingNote: note, moneyReference });
  if (!checklist.canClose) {
    const err = new AppError(
      `This item cannot be closed yet: ${checklist.missing.join(', ')}.`,
      409, 'queue_closure_blocked', { missing: checklist.missing }
    );
    throw err;
  }
  // An incident with no commander has no second person in the loop:
  // the same admin could verify and close it alone. Require a named
  // commander first (acknowledge), then a different person verifies
  // and closes.
  if (queue === 'incident' && !checklist.ownerId) {
    throw new AppError(
      'Acknowledge this incident first so a commander is named; a second person must then verify and close it.',
      409, 'queue_closure_second_person_required'
    );
  }
  if (checklist.secondPersonRequired && checklist.ownerId
    && String(checklist.ownerId) === String(actor.id)) {
    throw new AppError(
      'A second person must close this item: money, access, or a sanctions decision is involved and the owner cannot close their own item.',
      409, 'queue_closure_second_person_required'
    );
  }
  if (checklist.secondPersonRequired && checklist.openerId
    && String(checklist.openerId) === String(actor.id) && queue === 'support') {
    throw new AppError(
      'The person who opened this item cannot close it when money, access, or a sanctions decision is involved.',
      409, 'queue_closure_second_person_required'
    );
  }

  const client = dbClient || db;
  if (queue === 'support') {
    const { ticket } = await transitionTicket({ ticketId: itemId, actor, status: 'resolved', req });
    await client.query(
      `UPDATE support_tickets
          SET metadata = COALESCE(metadata, '{}'::jsonb)
            || jsonb_build_object('resolution_summary', $2, 'money_reference', $3)
        WHERE id = $1`,
      [itemId, note, moneyReference ? String(moneyReference) : null]
    ).catch((err) => logger.warn('Queue close metadata stamp failed', { queue, itemId, error: err.message }));
    await recordClosureEvent(client, {
      queue, itemId, eventType: 'closed', actorId: actor.id,
      closingNote: note, moneyReference: moneyReference || null,
    });
    return { ticket, checklist };
  }
  if (queue === 'incident') {
    const resolved = await incidentStore.resolveIncident(itemId, actor.id, note);
    if (!resolved) throw new AppError('Incident not found or already resolved', 404, 'queue_item_not_found');
    await recordClosureEvent(client, {
      queue, itemId, eventType: 'closed', actorId: actor.id,
      closingNote: note, moneyReference: moneyReference || null,
    });
    return { incident: resolved, checklist };
  }
  // Compliance: the case transition needs the same fresh step-up as the
  // dedicated route (ADM-020); the caller supplies it.
  if (stepup) {
    const { verifyStepupChallenge } = require('./stepupChallengeService');
    await verifyStepupChallenge({
      challengeId: stepup.challengeId || stepup.challenge_id,
      actorUserId: actor.id,
      actionType: 'compliance_case_transition',
      code: stepup.code || stepup.stepup_code,
    });
  } else {
    throw new AppError('Closing a compliance case requires a fresh step-up challenge.', 400, 'queue_closure_stepup_required');
  }
  const { case: closedCase } = await transitionComplianceCase({
    caseId: itemId, toStatus: 'resolved', actorUserId: actor.id, reason: note,
  });
  await recordClosureEvent(client, {
    queue, itemId, eventType: 'closed', actorId: actor.id,
    closingNote: note, moneyReference: moneyReference || null,
  });
  return { case: closedCase, checklist };
}

// ─── REOPEN ─────────────────────────────────────────────────────────
// Any party may reopen with a reason. The closure record stays intact;
// the age clock resets for response purposes and the item escalates
// one band higher on first review (bandFor reopenedUntouched).
async function reopenQueueItem(dbClient, queue, itemId, actor, { reason, req = null } = {}) {
  if (!QUEUES.includes(queue)) throw new AppError(`Unknown queue '${queue}'`, 400, 'queue_unknown');
  const why = String(reason || '').trim();
  if (why.length < 10 || why.length > 2000) {
    throw new AppError('A reopen reason (10-2000 characters) is required.', 400, 'validation_failed', {
      reason: 'A reopen reason (10-2000 characters) is required.',
    });
  }
  const client = dbClient || db;
  if (queue === 'compliance') {
    // Resolved compliance cases are terminal by design (the service
    // keeps the trail unambiguous: a new case must be opened instead).
    throw new AppError('A resolved compliance case cannot be reopened; open a new case instead.', 409, 'queue_item_terminal');
  }
  if (queue === 'support') {
    await transitionTicket({ ticketId: itemId, actor, status: 'open', req });
  } else {
    const reopened = await incidentStore.reopenIncident(itemId, actor.id);
    if (!reopened) throw new AppError('Incident not found or not resolved', 404, 'queue_item_not_found');
  }
  await recordClosureEvent(client, {
    queue, itemId, eventType: 'reopened', actorId: actor?.id, reason: why,
  });
  return { queue, itemId: String(itemId), status: 'open' };
}

// ─── REASSIGN ───────────────────────────────────────────────────────
// Ownership transfers explicitly: old owner, new owner, reason. There
// is no moment when the item has no owner.
async function reassignQueueItem(dbClient, queue, itemId, actor, { toOwnerId, reason } = {}) {
  if (!QUEUES.includes(queue)) throw new AppError(`Unknown queue '${queue}'`, 400, 'queue_unknown');
  const why = String(reason || '').trim();
  if (!toOwnerId) throw new AppError('A new owner is required.', 400, 'validation_failed', { toOwnerId: 'A new owner is required.' });
  if (why.length < 3 || why.length > 2000) {
    throw new AppError('A reassignment reason (3-2000 characters) is required.', 400, 'validation_failed', {
      reason: 'A reassignment reason (3-2000 characters) is required.',
    });
  }
  const client = dbClient || db;
  const { rows: userRows } = await client.query(
    'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL', [toOwnerId]
  );
  if (!userRows.length) throw new AppError('New owner not found.', 404, 'queue_owner_not_found');

  let fromOwnerId = null;
  if (queue === 'support') {
    const { rows } = await client.query('SELECT assigned_to FROM support_tickets WHERE id = $1', [itemId]);
    if (!rows.length) throw new AppError('Support ticket not found', 404, 'queue_item_not_found');
    fromOwnerId = rows[0].assigned_to;
    await client.query(
      'UPDATE support_tickets SET assigned_to = $1, assigned_at = NOW(), updated_at = NOW() WHERE id = $2',
      [toOwnerId, itemId]
    );
  } else if (queue === 'incident') {
    const { rows } = await client.query(
      'SELECT COALESCE(commander_id, acknowledged_by) AS owner FROM incident_log WHERE id = $1', [itemId]
    );
    if (!rows.length) throw new AppError('Incident not found', 404, 'queue_item_not_found');
    fromOwnerId = rows[0].owner;
    await client.query(
      'UPDATE incident_log SET commander_id = $1 WHERE id = $2', [toOwnerId, itemId]
    );
  } else {
    const { rows } = await client.query('SELECT assigned_to FROM oxsteed_credit_compliance_cases WHERE id = $1', [itemId]);
    if (!rows.length) throw new AppError('Compliance case not found', 404, 'queue_item_not_found');
    fromOwnerId = rows[0].assigned_to;
    await client.query(
      'UPDATE oxsteed_credit_compliance_cases SET assigned_to = $1, updated_at = NOW() WHERE id = $2',
      [toOwnerId, itemId]
    );
  }
  await recordClosureEvent(client, {
    queue, itemId, eventType: 'reassigned', actorId: actor?.id,
    fromOwnerId, toOwnerId, reason: why,
  });
  return { queue, itemId: String(itemId), fromOwnerId, toOwnerId };
}

// ─── ESCALATE ───────────────────────────────────────────────────────
// Escalation adds oversight; it does not remove accountability from
// the owner and it never reassigns. The band is recorded and the next
// band's owner is notified.
async function escalateQueueItem(dbClient, queue, itemId, actor, { reason } = {}) {
  if (!QUEUES.includes(queue)) throw new AppError(`Unknown queue '${queue}'`, 400, 'queue_unknown');
  const why = String(reason || '').trim();
  if (why.length < 3 || why.length > 2000) {
    throw new AppError('An escalation reason (3-2000 characters) is required.', 400, 'validation_failed', {
      reason: 'An escalation reason (3-2000 characters) is required.',
    });
  }
  const client = dbClient || db;
  const item = await getQueueItemOverview(client, queue, itemId);
  if (!item) throw new AppError('Queue item not found or already closed', 404, 'queue_item_not_found');
  const nextBand = Math.min(4, item.band + 1);
  await recordClosureEvent(client, {
    queue, itemId, eventType: 'escalated', actorId: actor?.id, reason: why, band: nextBand,
  });
  // Notify the oversight for the next band: the support staff fan-out
  // for support, all active super-admins otherwise. Best effort.
  try {
    if (queue === 'support') {
      const { notifySupportStaff } = require('./supportNotificationService');
      await notifySupportStaff({
        type: 'queue_item_escalated',
        data: { queue, item_id: String(itemId), band: nextBand },
        action_url: '/admin/queue-oversight',
        idempotencyKeyPrefix: `queue-escalation:${queue}:${itemId}:${nextBand}`,
      });
    } else {
      const { rows: adminRows } = await client.query(
        `SELECT id, role FROM users
           WHERE role = 'super_admin' AND is_active = true AND deleted_at IS NULL`
      );
      await Promise.allSettled(adminRows.map((admin) => sendNotification({
        userId: admin.id,
        type: 'queue_item_escalated',
        data: { queue, item_id: String(itemId), band: nextBand },
        action_url: '/admin/queue-oversight',
        idempotencyKey: `queue-escalation:${queue}:${itemId}:${nextBand}:${admin.id}`,
      })));
    }
  } catch (notifyErr) {
    logger.warn('Queue escalation notification failed', { queue, itemId, error: notifyErr.message });
  }
  return { queue, itemId: String(itemId), band: nextBand };
}

module.exports = {
  QUEUES,
  BAND_MS,
  bandFor,
  getQueueOverview,
  getQueueItemOverview,
  getClosureChecklist,
  closeQueueItem,
  reopenQueueItem,
  reassignQueueItem,
  escalateQueueItem,
};
