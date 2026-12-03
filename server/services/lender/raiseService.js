'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');

async function createRaise({ title, goalCents, annualRateBps, termMonths, deadlineAt, minimumSliceCents, createdBy }) {
  if (!title || !Number.isSafeInteger(goalCents) || goalCents <= 0) {
    throw new AppError('Raise title and goal amount are required.', 400, 'validation_failed');
  }
  if (!Number.isSafeInteger(annualRateBps) || annualRateBps < 0 || annualRateBps > 100_000) {
    throw new AppError('annualRateBps is invalid.', 400, 'validation_failed');
  }
  if (!Number.isSafeInteger(termMonths) || termMonths <= 0 || termMonths > 600) {
    throw new AppError('termMonths is invalid.', 400, 'validation_failed');
  }
  if (minimumSliceCents != null) {
    if (!Number.isSafeInteger(minimumSliceCents) || minimumSliceCents <= 0 || minimumSliceCents > goalCents) {
      throw new AppError('minimumSliceCents is invalid.', 400, 'validation_failed');
    }
  }
  if (deadlineAt) {
    const deadline = new Date(deadlineAt);
    if (Number.isNaN(deadline.getTime()) || deadline <= new Date()) {
      throw new AppError('deadlineAt must be a future date.', 400, 'validation_failed');
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO lender_raises (
       title, goal_cents, annual_rate_bps, term_months, deadline_at, minimum_slice_cents,
       status, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7)
     RETURNING *`,
    [
      String(title).trim().slice(0, 200),
      goalCents,
      annualRateBps,
      termMonths,
      deadlineAt || null,
      minimumSliceCents || null,
      createdBy,
    ],
  );
  await recordLenderAudit(null, {
    eventType: 'lender_raise_created',
    entityType: 'lender_raise',
    entityId: rows[0].id,
    actorUserId: createdBy,
    payload: { goalCents },
  });
  return rows[0];
}

async function submitRaiseForOpen({ raiseId, requesterId }) {
  const { rows } = await pool.query(
    `UPDATE lender_raises
        SET status = 'pending_open_approval',
            open_requested_by = $2,
            updated_at = NOW()
      WHERE id = $1 AND status = 'draft'
      RETURNING *`,
    [raiseId, requesterId],
  );
  if (!rows[0]) throw new AppError('Raise cannot be submitted for opening.', 409, 'lender_raise_not_submittable');
  await recordLenderAudit(null, {
    eventType: 'lender_raise_submitted_for_open',
    entityType: 'lender_raise',
    entityId: raiseId,
    actorUserId: requesterId,
    payload: {},
  });
  return rows[0];
}

async function approveRaiseOpen({ raiseId, approverId, stage }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_raises WHERE id = $1 FOR UPDATE', [raiseId]);
    const row = rows[0];
    if (!row || row.status !== 'pending_open_approval') {
      throw new AppError('Raise is not awaiting open approval.', 409, 'lender_raise_not_approvable');
    }
    if (stage === 'first') {
      assertDistinctAdmins(row.open_requested_by, approverId);
      const { rows: updated } = await client.query(
        `UPDATE lender_raises SET open_first_approved_by = $2, open_first_approved_at = NOW(), updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [raiseId, approverId],
      );
      return updated[0];
    }
    if (stage === 'second') {
      assertDistinctAdmins(row.open_requested_by, approverId);
      assertDistinctAdmins(row.open_first_approved_by, approverId);
      const { rows: updated } = await client.query(
        `UPDATE lender_raises
            SET open_second_approved_by = $2,
                open_second_approved_at = NOW(),
                status = 'open',
                opened_at = NOW(),
                updated_at = NOW()
          WHERE id = $1 AND status = 'pending_open_approval' AND open_first_approved_by IS NOT NULL
          RETURNING *`,
        [raiseId, approverId],
      );
      if (!updated[0]) {
        throw new AppError('First administrator approval is required before opening the raise.', 409, 'lender_first_approval_required');
      }
      await recordLenderAudit(client, {
        eventType: 'lender_raise_opened',
        entityType: 'lender_raise',
        entityId: raiseId,
        actorUserId: approverId,
        payload: {},
      });
      return updated[0];
    }
    throw new AppError('Invalid approval stage.', 400, 'validation_failed');
  }, 'lender_raise_open_approve');
}

async function closeRaiseEarly({ raiseId, adminId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_raises WHERE id = $1 FOR UPDATE', [raiseId]);
    const row = rows[0];
    if (!row || !['open', 'fully_funded'].includes(row.status)) {
      throw new AppError('Raise cannot be closed.', 409, 'lender_raise_not_closable');
    }
    const { rows: updated } = await client.query(
      `UPDATE lender_raises
          SET status = 'closed', closed_at = NOW(), close_early_kept = TRUE, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [raiseId],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_raise_closed_early',
      entityType: 'lender_raise',
      entityId: raiseId,
      actorUserId: adminId,
      payload: { fundedCents: row.funded_cents, reservedCents: row.reserved_cents },
    });
    return updated[0];
  }, 'lender_raise_close');
}

async function getRaiseForLender(raiseId) {
  const { rows } = await pool.query(
    `SELECT id, title, goal_cents, annual_rate_bps, term_months, deadline_at, minimum_slice_cents,
            status, reserved_cents, funded_cents, opened_at, closed_at
       FROM lender_raises WHERE id = $1 AND status IN ('open', 'fully_funded', 'closed')`,
    [raiseId],
  );
  return rows[0] || null;
}

async function listOpenRaises() {
  const { rows } = await pool.query(
    `SELECT id, title, goal_cents, annual_rate_bps, term_months, deadline_at, minimum_slice_cents,
            status, reserved_cents, funded_cents, opened_at
       FROM lender_raises
      WHERE status IN ('open', 'fully_funded')
      ORDER BY opened_at DESC NULLS LAST, created_at DESC`,
  );
  return rows;
}

module.exports = {
  createRaise,
  submitRaiseForOpen,
  approveRaiseOpen,
  closeRaiseEarly,
  getRaiseForLender,
  listOpenRaises,
};