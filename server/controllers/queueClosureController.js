'use strict';

// Slice C item 33 (Q11): queue oversight endpoints. All routes are
// admin-only behind the global manage_operations grant (wired in
// server/routes/queueClosure.js). ADMIN-B9: that grant alone no longer
// opens every queue. Support is scoped like the support list (a
// manage_support grant, region-filtered when the grant is regional),
// compliance is super-admin or global manage_financials only, and
// incident stays global manage_operations. Compliance closes
// additionally require a super-admin actor plus the fresh step-up the
// dedicated compliance route requires (ADM-020); both are enforced in
// the service so the legacy compliance route passes the same gates.

const queueClosure = require('../services/queueClosure');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const { resolvePermissionScope } = require('../middleware/regionAuth');
const incidentStore = require('../services/incidentStore');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');

function sendAppError(res, err) {
  if (err instanceof AppError) {
    return res.status(err.status || 400).json({
      error: err.message, code: err.code || null, ...(err.fields || err.details || {}),
    });
  }
  logger.error('Queue closure error', { err });
  return res.status(500).json({ error: 'Queue operation failed.' });
}

// Per-queue scope for the oversight surface (ADMIN-B9). Throws a 403
// AppError when the actor holds no grant for the queue; the service
// applies the returned scope to support rows.
async function resolveQueueScope(req, queue) {
  if (!queueClosure.QUEUES.includes(queue)) return { type: 'global' }; // service 400s
  if (req.user?.role === 'super_admin') return { type: 'global' };
  if (queue === 'incident') {
    if (await hasGlobalGrant(req.user.id, 'manage_operations')) return { type: 'global' };
    throw new AppError('The incident queue requires a global manage_operations grant.', 403, 'queue_scope_forbidden');
  }
  if (queue === 'compliance') {
    if (await hasGlobalGrant(req.user.id, 'manage_financials')) return { type: 'global' };
    throw new AppError('The compliance queue requires a super-admin or a global manage_financials grant.', 403, 'queue_scope_forbidden');
  }
  const scope = await resolvePermissionScope(req.user.id, 'manage_support');
  if (!scope) {
    throw new AppError('The support queue requires a manage_support grant.', 403, 'queue_scope_forbidden');
  }
  return scope;
}

async function listQueue(req, res) {
  try {
    const scope = await resolveQueueScope(req, req.params.queue);
    const items = await queueClosure.getQueueOverview(null, req.params.queue, {
      overdueOnly: req.query?.overdue === '1' || req.query?.overdue === 'true',
      limit: Math.min(200, Math.max(1, Number.parseInt(req.query?.limit, 10) || 100)),
      scope,
    });
    return res.json({ queue: req.params.queue, items });
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function getChecklist(req, res) {
  try {
    const scope = await resolveQueueScope(req, req.params.queue);
    const checklist = await queueClosure.getClosureChecklist(
      null, req.params.queue, req.params.id, { scope }
    );
    return res.json({ checklist });
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function closeItem(req, res) {
  try {
    const scope = await resolveQueueScope(req, req.params.queue);
    const result = await queueClosure.closeQueueItem(null, req.params.queue, req.params.id, req.user, {
      closingNote: req.body?.closingNote || req.body?.closing_note,
      moneyReference: req.body?.moneyReference || req.body?.money_reference,
      rootCause: req.body?.rootCause || req.body?.root_cause || null,
      stepup: req.body?.stepup || null,
      req,
      scope,
    });
    return res.json(result);
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function reopenItem(req, res) {
  try {
    const scope = await resolveQueueScope(req, req.params.queue);
    const result = await queueClosure.reopenQueueItem(null, req.params.queue, req.params.id, req.user, {
      reason: req.body?.reason,
      req,
      scope,
    });
    return res.json(result);
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function reassignItem(req, res) {
  try {
    const scope = await resolveQueueScope(req, req.params.queue);
    const result = await queueClosure.reassignQueueItem(null, req.params.queue, req.params.id, req.user, {
      toOwnerId: req.body?.toOwnerId || req.body?.to_owner_id,
      reason: req.body?.reason,
      scope,
    });
    return res.json(result);
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function escalateItem(req, res) {
  try {
    const scope = await resolveQueueScope(req, req.params.queue);
    const result = await queueClosure.escalateQueueItem(null, req.params.queue, req.params.id, req.user, {
      reason: req.body?.reason,
      scope,
    });
    return res.json(result);
  } catch (err) {
    return sendAppError(res, err);
  }
}

// Incident second-person verification (draft section 4): a different
// person than the incident commander verifies the service and the
// customer accounting before closure.
async function verifyIncident(req, res) {
  try {
    if (req.params.queue !== 'incident') {
      throw new AppError('Verification applies to incidents only.', 400, 'queue_verify_incident_only');
    }
    await resolveQueueScope(req, req.params.queue);
    const rootCause = String(req.body?.rootCause || req.body?.root_cause || '').trim();
    if (rootCause.length < 3) {
      throw new AppError(
        'A root cause note (at least 3 characters) is required to verify an incident.',
        400, 'queue_verify_root_cause_required'
      );
    }
    if (rootCause.toLowerCase() === 'unknown') {
      throw new AppError(
        'A root cause of "unknown" needs a named follow-up investigation item and owner before closure; record what is known instead.',
        400, 'queue_verify_root_cause_required'
      );
    }
    const verified = await incidentStore.verifyIncident(req.params.id, req.user.id, {
      rootCause,
      moneyAccountedFor: req.body?.moneyAccountedFor ?? req.body?.money_accounted_for ?? null,
    });
    if (!verified) {
      throw new AppError(
        'Incident cannot be verified: it may already be resolved or verified, or you are its commander.',
        409, 'queue_verify_forbidden'
      );
    }
    try {
      const db = require('../db');
      await db.query(
        `INSERT INTO queue_closure_events (queue, item_id, event_type, actor_id)
         VALUES ('incident', $1, 'verified', $2)`,
        [String(req.params.id), req.user.id]
      );
    } catch (eventErr) {
      logger.warn('Queue verify event record failed', { error: eventErr.message });
    }
    return res.json({ incident: verified });
  } catch (err) {
    return sendAppError(res, err);
  }
}

module.exports = {
  listQueue, getChecklist, closeItem, reopenItem, reassignItem, escalateItem, verifyIncident,
  resolveQueueScope,
};
