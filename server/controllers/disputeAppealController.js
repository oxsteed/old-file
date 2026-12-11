'use strict';

// Slice C item 27 (G18-A5/G18-B9): dispute appeal intake + admin queue,
// and reopen of resolved disputes with a reason.
//
// Money rule: neither path moves money. An approved appeal only returns
// the dispute to under_review for a fresh decision; a reopen only
// returns it to open. Any refund or reversal still goes through the
// resolve path (executeDisputeResolution), and a resolved-dispute
// reopen first records the confirmed refund state so a later decision
// cannot be taken against an unknown money state.

const db = require('../db');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const { sendNotification } = require('../services/notificationService');
const { notifyDisputeParties } = require('../services/disputeNotifications');
const { logAdminAction } = require('../services/auditService');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const { isDisputeParty } = require('../utils/disputeView');
const { isBusinessDisputeParty } = require('../services/businessDisputeAccess');

const APPEAL_REASON_MIN = 20;
const APPEAL_REASON_MAX = 2000;

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

// disputes.id is a SERIAL integer. A non-numeric id would reach Postgres as a
// cast error (500) and an out-of-range one as an overflow error.
function isDisputeId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647;
}

// ─── PARTY: FILE AN APPEAL ON A RESOLVED DISPUTE ────────────────────
// POST /disputes/:disputeId/appeal
async function submitAppeal(req, res, next) {
  try {
    const userId = req.user.id;
    const { disputeId } = req.params;
    const reason = String(req.body?.reason || '').trim();

    if (!isDisputeId(String(disputeId))) {
      throw new AppError('Dispute not found', 404, 'not_found');
    }
    if (reason.length < APPEAL_REASON_MIN || reason.length > APPEAL_REASON_MAX) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        reason: `Appeal reason must be ${APPEAL_REASON_MIN}-${APPEAL_REASON_MAX} characters.`,
      });
    }

    const appeal = await withTransaction(db, async (client) => {
      const { rows: disputeRows } = await client.query(
        `SELECT d.*, j.client_id, j.assigned_helper_id
           FROM disputes d LEFT JOIN jobs j ON j.id = d.job_id
          WHERE d.id = $1 FOR UPDATE OF d`,
        [disputeId]
      );
      if (!disputeRows.length) {
        throw new AppError('Dispute not found', 404, 'not_found');
      }
      const dispute = disputeRows[0];
      // Authorize before saying anything about the dispute's state, so a
      // stranger cannot probe whether a dispute is resolved or under appeal.
      if (!isDisputeParty(dispute, userId)
        && !(await isBusinessDisputeParty(userId, dispute.client_id))) {
        throw new AppError('Not authorized', 403, 'forbidden');
      }
      // Check the pending appeal first: a dispute in appeal_pending
      // status always has one, and the caller deserves the specific
      // reason ("already pending") rather than "not appealable".
      const { rows: pendingRows } = await client.query(
        `SELECT id FROM dispute_appeals
          WHERE dispute_id = $1 AND status = 'pending' LIMIT 1`,
        [disputeId]
      );
      if (pendingRows.length) {
        throw new AppError('This dispute already has a pending appeal.', 409, 'appeal_already_pending');
      }
      if (dispute.status !== 'resolved') {
        throw new AppError(
          `Only a resolved dispute can be appealed (current: '${dispute.status}').`,
          409,
          'dispute_not_appealable'
        );
      }
      // G18R-A3 / D-1949: one appeal per appellant per resolution. A
      // denied appeal returns the dispute to 'resolved' with resolved_at
      // unchanged, so a denied appeal filed at or after resolved_at was
      // decided against this exact resolution and cannot be re-filed
      // against it. An approved appeal returns the dispute to
      // under_review and a fresh resolution stamps a new resolved_at,
      // which reopens one appeal for each party. A legacy resolved row
      // with no resolved_at treats any prior denied appeal by this
      // appellant as decided against the current resolution (fail
      // closed) until a fresh resolution stamps resolved_at.
      const { rows: decidedRows } = await client.query(
        `SELECT id FROM dispute_appeals
          WHERE dispute_id = $1 AND appellant_id = $2 AND status = 'denied'
            AND ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
          LIMIT 1`,
        [disputeId, userId, dispute.resolved_at || null]
      );
      if (decidedRows.length) {
        throw new AppError(
          'Your appeal of this resolution was already decided. A new appeal is possible only if the dispute is resolved again.',
          409,
          'appeal_already_decided_for_resolution'
        );
      }
      const { rows } = await client.query(
        `INSERT INTO dispute_appeals (dispute_id, appellant_id, reason)
         VALUES ($1, $2, $3) RETURNING *`,
        [disputeId, userId, reason]
      );
      // New dispute state: the dispute is in appeal until an admin
      // decides. The original resolution stays on the row as history.
      await client.query(
        `UPDATE disputes SET status = 'appeal_pending', updated_at = NOW() WHERE id = $1`,
        [disputeId]
      );
      return rows[0];
    }, 'submit_dispute_appeal');

    // Notify the deciding admin and the other admins with the queue:
    // the decider is told an appeal exists but may not decide it.
    try {
      const { rows: adminRows } = await db.query(
        `SELECT id, role FROM users
           WHERE role IN ('admin', 'super_admin')
             AND is_active = true AND deleted_at IS NULL`
      );
      const eligible = (await Promise.all(
        adminRows.map(async (admin) => (
          admin.role === 'super_admin' || await hasGlobalGrant(admin.id, 'manage_disputes') ? admin : null
        ))
      )).filter(Boolean);
      await Promise.allSettled(eligible.map((admin) => sendNotification({
        userId: admin.id,
        type: 'dispute_appeal_filed',
        data: { dispute_id: String(disputeId), appeal_id: String(appeal.id) },
        action_url: `/admin/disputes/${disputeId}`,
        idempotencyKey: `dispute:${disputeId}:appeal:${appeal.id}:admin:${admin.id}`,
      })));
    } catch (notifErr) {
      logger.warn('Dispute appeal admin notification failed', { disputeId, error: notifErr.message });
    }

    return res.status(201).json({ appeal, disputeStatus: 'appeal_pending' });
  } catch (err) {
    return next(err);
  }
}

// ─── ADMIN: APPEAL QUEUE ────────────────────────────────────────────
// GET /disputes/admin/appeals?status=pending
async function listAppeals(req, res) {
  try {
    const status = String(req.query?.status || 'pending').toLowerCase();
    if (!['pending', 'approved', 'denied', 'all'].includes(status)) {
      return res.status(400).json({ error: 'Unsupported appeal status. Use: pending, approved, denied, or all.' });
    }
    const { rows } = await db.query(
      `SELECT a.*,
              d.job_id, d.status AS dispute_status, d.resolution, d.resolved_by,
              d.refund_amount, d.resolved_at,
              j.title AS job_title,
              u_app.first_name || ' ' || u_app.last_name AS appellant_name,
              u_res.first_name || ' ' || u_res.last_name AS resolved_by_name,
              u_dec.first_name || ' ' || u_dec.last_name AS decided_by_name
         FROM dispute_appeals a
         JOIN disputes d ON d.id = a.dispute_id
         LEFT JOIN jobs j ON j.id = d.job_id
         LEFT JOIN users u_app ON u_app.id = a.appellant_id
         LEFT JOIN users u_res ON u_res.id = d.resolved_by
         LEFT JOIN users u_dec ON u_dec.id = a.decided_by
        WHERE ($1 = 'all' OR a.status = $1)
        ORDER BY a.created_at DESC
        LIMIT 100`,
      [status]
    );
    return res.json({ appeals: rows });
  } catch (err) {
    logger.error('List dispute appeals error', { err });
    return res.status(500).json({ error: 'Failed to fetch appeals' });
  }
}

// ─── ADMIN: DECIDE AN APPEAL ────────────────────────────────────────
// POST /disputes/admin/appeals/:appealId/decide
// The deciding admin cannot decide the appeal of their own decision:
// decided_by must differ from the dispute's resolved_by. Approved
// returns the dispute to under_review for a fresh decision (no money
// moves here); denied returns it to resolved.
async function decideAppeal(req, res) {
  try {
    const { appealId } = req.params;
    const adminId = req.user.id;
    const decision = String(req.body?.decision || '').trim().toLowerCase();
    const note = String(req.body?.note || '').trim() || null;

    if (!['approved', 'denied'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved or denied.' });
    }
    if (note && note.length > APPEAL_REASON_MAX) {
      return res.status(400).json({ error: 'Decision note must be 2000 characters or fewer.' });
    }
    if (!isUuid(appealId)) {
      return res.status(400).json({ error: 'Invalid appeal id.' });
    }

    const result = await withTransaction(db, async (client) => {
      const { rows: appealRows } = await client.query(
        `SELECT a.*, d.status AS dispute_status, d.resolved_by
           FROM dispute_appeals a JOIN disputes d ON d.id = a.dispute_id
          WHERE a.id = $1 FOR UPDATE OF a`,
        [appealId]
      );
      if (!appealRows.length) {
        const err = new Error('Appeal not found');
        err.status = 404;
        throw err;
      }
      const appeal = appealRows[0];
      if (appeal.status !== 'pending') {
        const err = new Error(`Appeal has already been decided (${appeal.status}).`);
        err.status = 409;
        throw err;
      }
      if (appeal.dispute_status !== 'appeal_pending') {
        const err = new Error(`Dispute is in '${appeal.dispute_status}' status; the appeal cannot be decided.`);
        err.status = 409;
        throw err;
      }
      // Independence: the admin who decided the dispute cannot decide
      // the appeal of their own decision.
      if (appeal.resolved_by && String(appeal.resolved_by) === String(adminId)) {
        const err = new Error('The admin who decided this dispute cannot decide its appeal. Another admin must decide it.');
        err.status = 409;
        err.code = 'appeal_self_decision_forbidden';
        throw err;
      }
      const { rows: updated } = await client.query(
        `UPDATE dispute_appeals
            SET status = $1, decided_by = $2, decided_at = NOW(),
                decision_note = $3, updated_at = NOW()
          WHERE id = $4 AND status = 'pending' RETURNING *`,
        [decision, adminId, note, appealId]
      );
      if (!updated.length) {
        throw new Error('Appeal state changed during decision');
      }
      // Approved: back to under_review for a fresh decision. Denied:
      // back to resolved. Either way no money moves in this step.
      const nextStatus = decision === 'approved' ? 'under_review' : 'resolved';
      // G18-A4 (D-1960): an approved appeal reopens the evidence window
      // with the dispute; a denied appeal leaves the original window.
      await client.query(
        `UPDATE disputes
            SET status = $1::varchar, updated_at = NOW(),
                reopened_at = CASE WHEN $1 = 'under_review' THEN NOW() ELSE reopened_at END
          WHERE id = $2`,
        [nextStatus, appeal.dispute_id]
      );
      return { appeal: updated[0], disputeId: appeal.dispute_id, nextStatus };
    }, 'decide_dispute_appeal');

    try {
      await logAdminAction({
        adminId,
        action: 'decide_dispute_appeal',
        targetType: 'dispute_appeal',
        targetId: appealId,
        details: { decision, disputeId: result.disputeId },
        req,
      });
    } catch (logErr) {
      logger.error('Failed to log appeal decision', { err: logErr });
    }

    // The decision is committed; a notification failure must not turn it
    // into a 500 that invites the admin to retry a decided appeal.
    try {
      await notifyDisputeParties(result.disputeId, 'dispute_appeal_decided', { decision });
    } catch (notifErr) {
      logger.warn('Dispute appeal decision notification failed', { disputeId: result.disputeId, error: notifErr.message });
    }

    return res.json({
      appeal: result.appeal,
      dispute: { id: result.disputeId, status: result.nextStatus },
    });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    if (err.status === 409) {
      return res.status(409).json({ error: err.message, code: err.code || 'appeal_conflict' });
    }
    logger.error('Decide dispute appeal error', { err });
    return res.status(500).json({ error: 'Failed to decide appeal' });
  }
}

module.exports = { submitAppeal, listAppeals, decideAppeal };
