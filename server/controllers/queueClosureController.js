'use strict';

// Slice C item 33 (Q11): queue oversight endpoints. All routes are
// admin-only behind the manage_operations grant (wired in
// server/routes/queueClosure.js). Compliance closes additionally
// require a super-admin actor plus the fresh step-up the dedicated
// compliance route requires (ADM-020); the service enforces the
// step-up, this controller enforces the role.

const queueClosure = require('../services/queueClosure');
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

async function listQueue(req, res) {
  try {
    const items = await queueClosure.getQueueOverview(null, req.params.queue, {
      overdueOnly: req.query?.overdue === '1' || req.query?.overdue === 'true',
      limit: Math.min(200, Math.max(1, Number.parseInt(req.query?.limit, 10) || 100)),
    });
    return res.json({ queue: req.params.queue, items });
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function getChecklist(req, res) {
  try {
    const checklist = await queueClosure.getClosureChecklist(
      null, req.params.queue, req.params.id
    );
    return res.json({ checklist });
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function closeItem(req, res) {
  try {
    if (req.params.queue === 'compliance' && req.user?.role !== 'super_admin') {
      throw new AppError('Only a super-admin closes compliance cases.', 403, 'queue_closure_super_admin_required');
    }
    const result = await queueClosure.closeQueueItem(null, req.params.queue, req.params.id, req.user, {
      closingNote: req.body?.closingNote || req.body?.closing_note,
      moneyReference: req.body?.moneyReference || req.body?.money_reference,
      stepup: req.body?.stepup || null,
      req,
    });
    return res.json(result);
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function reopenItem(req, res) {
  try {
    const result = await queueClosure.reopenQueueItem(null, req.params.queue, req.params.id, req.user, {
      reason: req.body?.reason,
      req,
    });
    return res.json(result);
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function reassignItem(req, res) {
  try {
    const result = await queueClosure.reassignQueueItem(null, req.params.queue, req.params.id, req.user, {
      toOwnerId: req.body?.toOwnerId || req.body?.to_owner_id,
      reason: req.body?.reason,
    });
    return res.json(result);
  } catch (err) {
    return sendAppError(res, err);
  }
}

async function escalateItem(req, res) {
  try {
    const result = await queueClosure.escalateQueueItem(null, req.params.queue, req.params.id, req.user, {
      reason: req.body?.reason,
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
};
