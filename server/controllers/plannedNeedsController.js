const homeAddressActivation = require('../security/userHomeAddressActivation');
const homeAddressCrypto = require('../security/userHomeAddressEncryption');
const db     = require('../db');
const logger = require('../utils/logger');
const { ownedLifeReferences } = require('../utils/ownedLifeReferences');
const { AppError } = require('../middleware/errorHandler');
const { resolvePublicDisplayName } = require('../utils/publicDisplayName');
const { withTransaction } = require('../utils/transaction');
const { emitDomainEvent } = require('../growth/emit');
const { getClientRequestId } = require('../utils/idempotency');
const { fingerprintFor, lookupIdempotency, storeIdempotency } = require('../utils/idempotencyStore');
const { placePlannedNeedCreditHold } = require('../services/plannedNeedCreditHoldService');

// ── helpers ────────────────────────────────────────────────────────────────

const VALID_CATEGORIES = ['car_care', 'personal_care', 'other'];
const VALID_STATUSES   = ['planned', 'funding', 'activating_soon', 'published', 'cancelled', 'completed', 'regenerated'];
const VALID_RECURRENCE = ['none', 'fixed', 'floating'];

// Length caps applied at controller-edge to free-text fields. The DB columns
// are TEXT/VARCHAR(...) — these limits also defend against bloat / ReDoS.
const MAX_TITLE_LEN = 200;
const MAX_DESCRIPTION_LEN = 4000;
const MAX_NOTES_LEN = 4000;

const WINDOW_DAYS = {
  '1w':  7,
  '2w':  14,
  '1m':  30,
  '3m':  90,
  '6m':  180,
  '1y':  365,
  '5y':  1825,
  '10y': 3650,
};

/** Derive initial status from cost and timing */
function deriveInitialStatus(estimatedCost, dueDateStr, leadTimeDays) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dueDate = new Date(dueDateStr);
  const activationDate = new Date(dueDate);
  activationDate.setDate(activationDate.getDate() - leadTimeDays);

  if (activationDate <= today) return 'activating_soon'; // already within lead time
  if (estimatedCost && parseFloat(estimatedCost) > 0) return 'funding';
  return 'planned';
}

/** Category label → category_name used when auto-posting a job */
function categoryToJobName(category) {
  const map = {
    car_care:      'Auto Repair',
    personal_care: 'General Labor',
    other:         'Other / Specify in Description',
  };
  return map[category] || 'Other / Specify in Description';
}

// ═══════════════════════════════════════════════════════════════════════════
// LIST
// ═══════════════════════════════════════════════════════════════════════════

exports.listPlannedNeeds = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { status, category, limit = 100, offset = 0 } = req.query;

    const conditions = ['pn.user_id = $1'];
    const params = [userId];

    if (status) {
      const statuses = status.split(',').filter(s => VALID_STATUSES.includes(s));
      if (statuses.length) {
        params.push(statuses);
        conditions.push(`pn.status = ANY($${params.length})`);
      }
    }
    if (category && VALID_CATEGORIES.includes(category)) {
      params.push(category);
      conditions.push(`pn.category = $${params.length}`);
    }

    params.push(Math.min(parseInt(limit) || 100, 200), Math.max(parseInt(offset) || 0, 0));

    const { rows: needs } = await db.query(`
      SELECT
        pn.*,
        COALESCE(pn.is_paused, FALSE) AS is_paused,
        (pn.due_date - CURRENT_DATE) AS days_until_due,
        CASE
          WHEN pn.estimated_cost > 0 AND pn.due_date > CURRENT_DATE
          THEN ROUND(
            (pn.estimated_cost - pn.reserved_amount) /
            GREATEST(pn.due_date - CURRENT_DATE, 1)
            * 30, 2
          )
          ELSE 0
        END AS sinking_fund_per_month,
        CASE
          WHEN pn.estimated_cost > 0 AND pn.due_date > CURRENT_DATE
          THEN ROUND(
            (pn.estimated_cost - pn.reserved_amount) /
            GREATEST(pn.due_date - CURRENT_DATE, 1)
            * 7, 2
          )
          ELSE 0
        END AS sinking_fund_per_week,
        CASE
          WHEN pn.estimated_cost > 0 AND pn.due_date > CURRENT_DATE
          THEN ROUND(
            (pn.estimated_cost - pn.reserved_amount) /
            GREATEST(pn.due_date - CURRENT_DATE, 1)
            , 2
          )
          ELSE 0
        END AS sinking_fund_per_day,
        CASE WHEN published_job.held_for_helper_id=pn.preferred_helper_id
          AND published_job.hold_expires_at>CURRENT_TIMESTAMP
          AND published_job.status='published' THEN published_job.hold_expires_at END AS preferred_hold_until,
        ph.first_name AS preferred_helper_first_name,
        ph.last_name  AS preferred_helper_last_name,
        ph.display_name_preference AS preferred_helper_display_name_preference,
        pb.business_name AS preferred_helper_primary_business_name,
        COALESCE(uv.nickname, uv.make_name || ' ' || uv.model_name) AS vehicle_name,
        ${homeAddressActivation.strictRead?homeAddressCrypto.linkedNameSelect:'COALESCE(uh.nickname, uh.address) AS home_name'}
      FROM planned_needs pn
      LEFT JOIN jobs published_job ON published_job.id=pn.published_job_id
      LEFT JOIN users ph ON ph.id = pn.preferred_helper_id
      LEFT JOIN businesses pb ON pb.user_id = ph.id AND pb.is_primary = TRUE AND pb.is_active = TRUE
      LEFT JOIN user_vehicles uv ON uv.id = pn.vehicle_id AND uv.user_id = pn.user_id
      LEFT JOIN user_homes uh ON uh.id = pn.home_id AND uh.user_id = pn.user_id
      ${homeAddressActivation.strictRead?homeAddressCrypto.linkedNameJoin:""}
      WHERE ${conditions.join(' AND ')}
      ORDER BY
        CASE pn.status
          WHEN 'activating_soon' THEN 0
          WHEN 'funding'         THEN 1
          WHEN 'planned'         THEN 2
          WHEN 'published'       THEN 3
          WHEN 'completed'       THEN 4
          WHEN 'cancelled'       THEN 5
          ELSE 6
        END,
        pn.due_date ASC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);

    res.json({
      planned_needs: (homeAddressActivation.strictRead?homeAddressCrypto.hydrateLinkedNames(needs,userId):needs).map((need) => ({
        ...need,
        preferred_helper_display_name: need.preferred_helper_id
          ? resolvePublicDisplayName({
              display_name_preference: need.preferred_helper_display_name_preference,
              first_name: need.preferred_helper_first_name,
              last_name: need.preferred_helper_last_name,
              primary_business_name: need.preferred_helper_primary_business_name,
            })
          : null,
        preferred_helper_last_name: null,
        preferred_helper_display_name_preference: undefined,
        preferred_helper_primary_business_name: undefined,
      })),
    });
  } catch (err) {
    logger.error('listPlannedNeeds error', { userId: req.user?.id, error: err.message });
    next(new AppError('Failed to fetch planned needs.', 500, 'fetch_planned_needs_failed'));
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// CREATE
// ═══════════════════════════════════════════════════════════════════════════

exports.createPlannedNeed = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const {
      title,
      description,
      category = 'other',
      due_date,
      estimated_cost,
      lead_time_days = 7,
      recurrence_type = 'none',
      recurrence_interval_days,
      preferred_helper_id,
      notes,
      vehicle_id,
      home_id,
    } = req.body;

    const fields = {};
    if (!title || !String(title).trim()) fields.title = 'Title is required.';
    else if (String(title).length > MAX_TITLE_LEN) fields.title = `Title must be ${MAX_TITLE_LEN} characters or fewer.`;
    if (!due_date) fields.due_date = 'Due date is required.';
    if (!VALID_CATEGORIES.includes(category)) fields.category = 'Invalid category.';
    if (!VALID_RECURRENCE.includes(recurrence_type)) fields.recurrence_type = 'Invalid recurrence_type.';
    if (recurrence_type !== 'none' && !recurrence_interval_days) fields.recurrence_interval_days = 'Required when recurrence is enabled.';
    if (description && String(description).length > MAX_DESCRIPTION_LEN) fields.description = `Description must be ${MAX_DESCRIPTION_LEN} characters or fewer.`;
    if (notes && String(notes).length > MAX_NOTES_LEN) fields.notes = `Notes must be ${MAX_NOTES_LEN} characters or fewer.`;
    if (estimated_cost !== undefined && estimated_cost !== null && estimated_cost !== '') {
      const ec = Number(estimated_cost);
      if (!Number.isFinite(ec) || ec < 0 || ec > 10_000_000) fields.estimated_cost = 'Estimated cost must be a non-negative number ≤ 10M.';
    }
    if (Object.keys(fields).length) throw new AppError('Validation failed', 400, 'validation_failed', fields);

    const dueDate = new Date(due_date);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (Number.isNaN(dueDate.getTime()) || dueDate < today) {
      throw new AppError('Due date must be a valid date in the future.', 400, 'validation_failed', { due_date: 'Must be in the future' });
    }

    const status = deriveInitialStatus(estimated_cost, due_date, parseInt(lead_time_days));

    const { rows } = await withTransaction(db, async (client) => {
      const { error, vehicleId, homeId } = await ownedLifeReferences(client, userId, vehicle_id, home_id);
      if (error) throw new AppError('The selected vehicle or home does not belong to this account.', 400, error);
      const result = await client.query(`
        INSERT INTO planned_needs
          (user_id, title, description, category, status, due_date, estimated_cost,
           lead_time_days, recurrence_type, recurrence_interval_days,
           preferred_helper_id, notes, vehicle_id, home_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        RETURNING *
      `, [
        userId, String(title).trim(), description || null, category, status, due_date,
        estimated_cost || null, parseInt(lead_time_days), recurrence_type,
        recurrence_interval_days || null,
        preferred_helper_id || null, notes || null,
        vehicleId,
        homeId,
      ]);
      const dueMonth = /^\d{4}-\d{2}/.test(String(due_date)) ? String(due_date).slice(0, 7) : undefined;
      await emitDomainEvent(client, 'planned_need.created', {
        category,
        ...(dueMonth ? { due_month: dueMonth } : {}),
      }, { userId, req });
      return result;
    }, 'planned_need_created_growth');

    res.status(201).json(rows[0]);
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('createPlannedNeed error', { userId: req.user?.id, error: err.message });
    next(new AppError('Failed to create planned need.', 500, 'create_planned_need_failed'));
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// UPDATE
// ═══════════════════════════════════════════════════════════════════════════

exports.updatePlannedNeed = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;
    const {
      title,
      description,
      category,
      due_date,
      estimated_cost,
      lead_time_days,
      recurrence_type,
      recurrence_interval_days,
      preferred_helper_id,
      notes,
      vehicle_id,
      home_id,
      is_paused,
    } = req.body;

    // Serialize edits with scheduler publication and concurrent edits.
    const result = await withTransaction(db, async client => {
      // Verify ownership and editability
      const { rows: existing } = await client.query(
        'SELECT * FROM planned_needs WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      if (!existing.length) throw new AppError('Planned need not found.', 404, 'not_found');

      const need = existing[0];
      if (need.published_job_id || ['published', 'completed', 'cancelled'].includes(need.status)) {
        throw new AppError(`Cannot edit a ${need.status} planned need.`, 400, 'invalid_state');
      }
      if (category && !VALID_CATEGORIES.includes(category)) {
        throw new AppError('Invalid category.', 400, 'validation_failed', { category: 'Invalid' });
      }
      if (recurrence_type && !VALID_RECURRENCE.includes(recurrence_type)) {
        throw new AppError('Invalid recurrence_type.', 400, 'validation_failed', { recurrence_type: 'Invalid' });
      }
      if (title !== undefined && String(title).length > MAX_TITLE_LEN) {
        throw new AppError(`Title must be ${MAX_TITLE_LEN} characters or fewer.`, 400, 'validation_failed', { title: 'Too long' });
      }
      if (description !== undefined && description !== null && String(description).length > MAX_DESCRIPTION_LEN) {
        throw new AppError(`Description must be ${MAX_DESCRIPTION_LEN} characters or fewer.`, 400, 'validation_failed', { description: 'Too long' });
      }
      if (notes !== undefined && notes !== null && String(notes).length > MAX_NOTES_LEN) {
        throw new AppError(`Notes must be ${MAX_NOTES_LEN} characters or fewer.`, 400, 'validation_failed', { notes: 'Too long' });
      }
      const effectiveRecurrence = recurrence_type || need.recurrence_type;
      const effectiveInterval   = recurrence_interval_days !== undefined ? recurrence_interval_days : need.recurrence_interval_days;
      if (effectiveRecurrence !== 'none' && !effectiveInterval) {
        throw new AppError('recurrence_interval_days is required when recurrence is enabled.', 400, 'validation_failed', { recurrence_interval_days: 'Required' });
      }

      // Re-derive status if cost or lead_time changed
      const newDueDate    = due_date    || need.due_date;
      const newCost       = estimated_cost !== undefined ? estimated_cost : need.estimated_cost;
      const newLeadTime   = lead_time_days !== undefined ? lead_time_days : need.lead_time_days;
      const newPaused = 'is_paused' in req.body ? Boolean(is_paused) : Boolean(need.is_paused);
      const newStatus = newPaused
        ? need.status
        : deriveInitialStatus(newCost, newDueDate, parseInt(newLeadTime));

      // vehicle_id and home_id use explicit assignment (not COALESCE) so callers can pass
      // null/0 to *clear* an existing link. Fields absent from req.body fall back to the
      // current DB value so partial patches still work.
      const hasVehicle = 'vehicle_id' in req.body;
      const hasHome    = 'home_id'    in req.body;
      const { error, vehicleId, homeId } = await ownedLifeReferences(client, userId,
        hasVehicle ? vehicle_id : null, hasHome ? home_id : null);
      if (error) throw new AppError('The selected vehicle or home does not belong to this account.', 400, error);
      const newVehicleId = hasVehicle ? vehicleId : need.vehicle_id;
      const newHomeId    = hasHome ? homeId : need.home_id;

      const { rows } = await client.query(`
        UPDATE planned_needs
        SET title                    = COALESCE($3,  title),
            description              = COALESCE($4,  description),
            category                 = COALESCE($5,  category),
            status                   = $6,
            due_date                 = COALESCE($7,  due_date),
            estimated_cost           = COALESCE($8,  estimated_cost),
            lead_time_days           = COALESCE($9,  lead_time_days),
            recurrence_type          = COALESCE($10, recurrence_type),
            recurrence_interval_days = COALESCE($11, recurrence_interval_days),
            preferred_helper_id      = $12,
            preferred_helper_status  = CASE WHEN preferred_helper_id IS DISTINCT FROM $12::uuid THEN NULL ELSE preferred_helper_status END,
            helper_notified_at       = CASE WHEN preferred_helper_id IS DISTINCT FROM $12::uuid THEN NULL ELSE helper_notified_at END,
            notes                    = COALESCE($13, notes),
            vehicle_id               = $14,
            home_id                  = $15,
            is_paused                = $16,
            updated_at               = NOW()
        WHERE id = $1 AND user_id = $2
        RETURNING *
      `, [
        id, userId, title, description, category, newStatus, due_date,
        estimated_cost, lead_time_days, recurrence_type,
        recurrence_interval_days, 'preferred_helper_id' in req.body ? preferred_helper_id || null : need.preferred_helper_id, notes,
        newVehicleId, newHomeId, newPaused,
      ]);

      return rows[0];
    }, 'planned_need_update');
    res.json(result);
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('updatePlannedNeed error', { needId: req.params?.id, userId: req.user?.id, error: err.message });
    next(new AppError('Failed to update planned need.', 500, 'update_planned_need_failed'));
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// CANCEL
// ═══════════════════════════════════════════════════════════════════════════

exports.cancelPlannedNeed = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;

    // G1R2-B1 (D-1984): cancelling a published need must also end its
    // published job while the job is still pre-acceptance, otherwise the
    // job stays live (and hireable) after the customer cancelled the
    // need behind it. The job cancellation runs through the shared
    // cancelJobTransaction core, which releases the need's Credit hold
    // and returns the need to a paused funding state in its own
    // transaction; the need cancellation below then releases again
    // (a no-op) and marks the need cancelled. If the second step fails,
    // the job is already cancelled and the hold already released, so a
    // retry of this endpoint finishes the need cancellation safely.
    // A job that already has a helper (accepted or later) cannot be
    // cancelled through the need: the customer cancels the job itself,
    // where the fee and refund rules live.
    const { rows: peek } = await db.query(
      'SELECT status, published_job_id FROM planned_needs WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    if (!peek.length) throw new AppError('Planned need not found.', 404, 'not_found');
    if (peek[0].status === 'published' && peek[0].published_job_id) {
      const { rows: jobRows } = await db.query(
        'SELECT status FROM jobs WHERE id = $1',
        [peek[0].published_job_id]
      );
      const jobStatus = jobRows[0]?.status;
      if (['draft', 'published', 'matched', 'negotiating'].includes(jobStatus)) {
        const { cancelJobTransaction, finalizeJobCancellation } = require('../services/jobCancellationService');
        const result = await cancelJobTransaction({
          jobId: peek[0].published_job_id,
          actorId: userId,
          actorKind: 'customer',
          reason: 'planned_need_cancelled',
          req,
        });
        // finalizeJobCancellation never throws (post-commit side effects).
        await finalizeJobCancellation(result);
      } else if (jobStatus && !['cancelled', 'closed'].includes(jobStatus)) {
        throw new AppError(
          'This need already has a helper on its job. Cancel the job itself instead.',
          409,
          'invalid_state'
        );
      }
    }

    // G1-B1 (D-719): cancelling a need releases its Credit holds in the same
    // transaction as the status change, so a cancelled need can never keep
    // money held. A release failure rolls the cancel back (fail closed).
    const { releasePlannedNeedCreditHolds } = require('../services/plannedNeedCreditHoldService');
    const cancelled = await withTransaction(db, async (client) => {
      const { rows: existing } = await client.query(
        'SELECT * FROM planned_needs WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      if (!existing.length) throw new AppError('Planned need not found.', 404, 'not_found');
      if (existing[0].status === 'cancelled') {
        throw new AppError('Already cancelled.', 400, 'invalid_state');
      }
      if (['completed', 'regenerated'].includes(existing[0].status)) {
        throw new AppError('Cannot cancel a completed need.', 400, 'invalid_state');
      }
      // A published need whose job is still live here means the job
      // state changed under us; refuse rather than cancel the need
      // behind a live job. The customer retries and the pre-step above
      // ends the job first.
      if (existing[0].status === 'published' && existing[0].published_job_id) {
        const { rows: liveJob } = await client.query(
          `SELECT id FROM jobs WHERE id = $1
             AND status IN ('draft', 'published', 'matched', 'negotiating', 'accepted', 'in_progress')`,
          [existing[0].published_job_id]
        );
        if (liveJob.length) {
          throw new AppError('This need still has a live job. Please retry.', 409, 'state_conflict');
        }
      }

      const { rows } = await client.query(`
        UPDATE planned_needs
        SET status = 'cancelled', cancelled_at = NOW(), reserved_amount = 0, updated_at = NOW()
        WHERE id = $1 AND user_id = $2
        RETURNING *
      `, [id, userId]);

      await releasePlannedNeedCreditHolds(client, {
        needId: id,
        reason: 'need_cancelled',
        actorUserId: userId,
      });
      return rows[0];
    }, 'cancel_planned_need');

    res.json(cancelled);
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('cancelPlannedNeed error', { needId: req.params?.id, userId: req.user?.id, error: err.message });
    next(new AppError('Failed to cancel planned need.', 500, 'cancel_planned_need_failed'));
  }
};

// ═══════════════════════════════════════════════════════════════════════════

exports.completePlannedNeed = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;
    const { actual_cost } = req.body;

    // G1R3-B1: actual_cost reaches a money-adjacent column and the
    // history totals. Refuse anything that is not a finite,
    // non-negative amount before any state changes (fail closed).
    let actualCost = null;
    if (actual_cost !== undefined && actual_cost !== null && actual_cost !== '') {
      const parsed = typeof actual_cost === 'number' || typeof actual_cost === 'string'
        ? Number(actual_cost)
        : NaN;
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new AppError('Actual cost must be a number of 0 or more.', 400, 'validation_failed');
      }
      actualCost = parsed;
    }

    // G1-D2 (D-1984): completing a need releases its Credit hold in the
    // same transaction as the status change. Before this, completion ran
    // outside any transaction and never released, so a funded need that
    // was completed (or regenerated) stranded its hold forever and the
    // regenerated need inherited a funding picture that was not real.
    // The regenerated need starts honestly unfunded (reserved_amount 0,
    // status derived from cost and due date); the released money returns
    // to the spendable balance and the customer funds the next cycle
    // explicitly. A release failure rolls the completion back.
    const { releasePlannedNeedCreditHolds } = require('../services/plannedNeedCreditHoldService');
    const { completed, next_need: nextNeed } = await withTransaction(db, async (client) => {
      const { rows: existing } = await client.query(
        'SELECT * FROM planned_needs WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      if (!existing.length) throw new AppError('Planned need not found.', 404, 'not_found');

      const need = existing[0];
      if (['cancelled', 'completed', 'regenerated'].includes(need.status)) {
        throw new AppError(`Cannot complete a ${need.status} need.`, 400, 'invalid_state');
      }
      // G1R3-B1: a published need has a live job behind it. Completing
      // it here would release the Credit hold while that job stays
      // biddable and hireable, and the need would leave the published
      // state the terminal-job reset keys off, so the hold could never
      // be reconciled. Mirror the cancel path's live-job guard: the
      // customer cancels the need (which ends the pre-acceptance job)
      // or finishes the job itself.
      if (need.status === 'published') {
        throw new AppError(
          'This need is published as a live job. Cancel the need or finish the job itself instead.',
          409,
          'invalid_state'
        );
      }

      // Determine final status (regenerated if recurring, else completed)
      let finalStatus = 'completed';
      let regenerated = null;

      // Auto-regenerate if recurring
      if (need.recurrence_type !== 'none' && need.recurrence_interval_days) {
        const completedAt = new Date();
        let nextDueDate;

        if (need.recurrence_type === 'floating') {
          // Next due = completion date + interval
          nextDueDate = new Date(completedAt);
          nextDueDate.setDate(nextDueDate.getDate() + need.recurrence_interval_days);
        } else {
          // fixed: next due = original due_date + interval
          nextDueDate = new Date(need.due_date);
          nextDueDate.setDate(nextDueDate.getDate() + need.recurrence_interval_days);
        }

        const nextDueDateStr = nextDueDate.toISOString().split('T')[0];
        const nextStatus = deriveInitialStatus(need.estimated_cost, nextDueDateStr, need.lead_time_days);

        const { rows: nextRows } = await client.query(`
          INSERT INTO planned_needs
            (user_id, title, description, category, status, due_date, estimated_cost,
             reserved_amount, lead_time_days, recurrence_type, recurrence_interval_days, notes, parent_need_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,$11,$12)
          RETURNING *
        `, [
          userId, need.title, need.description, need.category, nextStatus,
          nextDueDateStr, need.estimated_cost, need.lead_time_days,
          need.recurrence_type, need.recurrence_interval_days, need.notes, need.id,
        ]);
        regenerated = nextRows[0];
        finalStatus = 'regenerated';
      }

      // Mark complete with final status; reserved_amount resets because
      // the hold behind it is released below in this transaction.
      const { rows } = await client.query(`
        UPDATE planned_needs
        SET status = $3,
            actual_cost = COALESCE($4, actual_cost),
            reserved_amount = 0,
            completed_at = NOW(),
            updated_at = NOW()
        WHERE id = $1 AND user_id = $2
        RETURNING *
      `, [id, userId, finalStatus, actualCost]);

      await releasePlannedNeedCreditHolds(client, {
        needId: id,
        reason: 'need_completed',
        actorUserId: userId,
      });

      return { completed: rows[0], next_need: regenerated };
    }, 'complete_planned_need');

    res.json({ completed, next_need: nextNeed });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('completePlannedNeed error', { needId: req.params?.id, userId: req.user?.id, error: err.message });
    next(new AppError('Failed to complete planned need.', 500, 'complete_planned_need_failed'));
  }
};

// ═══════════════════════════════════════════════════════════════════════════

exports.deletePlannedNeed = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;

    // G13-A1: a funded need carries a real Credit hold (G1-B1). Deleting
    // the need must release the hold in the SAME transaction as the
    // delete — otherwise the reservation stays active forever, the money
    // stays unspendable, and the need it belonged to is gone. Releasing
    // first means a release failure rolls the delete back: a failed
    // release never deletes a funded need and orphans the hold.
    const { releasePlannedNeedCreditHolds } = require('../services/plannedNeedCreditHoldService');
    await withTransaction(db, async (client) => {
      const { rows: existing } = await client.query(
        'SELECT status FROM planned_needs WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      if (!existing.length) throw new AppError('Planned need not found.', 404, 'not_found');

      if (!['planned', 'funding'].includes(existing[0].status)) {
        throw new AppError('Only planned or funding needs can be deleted. Use cancel instead.', 400, 'invalid_state');
      }

      await releasePlannedNeedCreditHolds(client, {
        needId: id,
        reason: 'need_deleted',
        actorUserId: userId,
      });

      // Delete with RETURNING to verify deletion
      const delResult = await client.query('DELETE FROM planned_needs WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
      if (!delResult.rows.length) throw new AppError('Delete failed unexpectedly', 500, 'delete_failed');
    }, 'delete_planned_need');
    res.json({ message: 'Planned need deleted.' });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('deletePlannedNeed error', { needId: req.params?.id, userId: req.user?.id, error: err.message });
    next(new AppError('Failed to delete planned need.', 500, 'delete_planned_need_failed'));
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// LIFE PULSE PROJECTION
// ═══════════════════════════════════════════════════════════════════════════

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function buildNeedsProjectionRows(needs, windowDays) {
  let totalSinkingFundForWindow = 0;
  let autoPublishingCount = 0;
  const autoPublishingList = [];

  const needsWithProjection = needs.map((need) => {
    const daysUntilDue = Math.max(0, parseInt(need.days_until_due || 0, 10));
    const cost = parseFloat(need.estimated_cost || 0);
    const reserved = parseFloat(need.reserved_amount || 0);
    const remaining = Math.max(0, cost - reserved);
    const daysToFund = Math.max(daysUntilDue, 1);
    const dailyContrib = remaining / daysToFund;
    const daysInWindow = Math.min(windowDays, daysUntilDue);
    const windowCost = dailyContrib * daysInWindow;
    const monthlyContrib = dailyContrib * 30;

    totalSinkingFundForWindow += windowCost;

    const activationDays = daysUntilDue - parseInt(need.lead_time_days || 7, 10);
    const isActivatingSoon = activationDays <= windowDays && activationDays >= 0;
    if (isActivatingSoon) {
      autoPublishingCount++;
      autoPublishingList.push({
        id: need.id,
        title: need.title,
        due_date: need.due_date,
        activates_in_days: activationDays,
        status: need.status,
      });
    }

    return {
      id: need.id,
      title: need.title,
      category: need.category,
      status: need.status,
      due_date: need.due_date,
      estimated_cost: cost,
      reserved_amount: reserved,
      days_until_due: daysUntilDue,
      sinking_fund_per_month: round2(monthlyContrib),
      window_cost: round2(windowCost),
      funding_pct: cost > 0 ? Math.min(100, Math.round((reserved / cost) * 100)) : 0,
      activates_in_days: activationDays,
      is_activating_soon: isActivatingSoon,
    };
  });

  return {
    needsWithProjection,
    totalSinkingFundForWindow,
    autoPublishingCount,
    autoPublishingList,
  };
}

exports.getProjection = async (req, res) => {
  try {
    const userId = req.user.id;
    const windowKey = req.query.window || '1m';
    const windowDays = WINDOW_DAYS[windowKey];

    if (!windowDays) {
      return res.status(400).json({
        error: `Invalid window. Valid values: ${Object.keys(WINDOW_DAYS).join(', ')}`,
      });
    }

    const { rows: avgRows } = await db.query(`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'income' AND occurred_at >= CURRENT_DATE - INTERVAL '90 days'
          THEN amount ELSE 0 END), 0) / 90 AS avg_daily_income,
        COALESCE(SUM(CASE WHEN type = 'expense' AND occurred_at >= CURRENT_DATE - INTERVAL '90 days'
          THEN amount ELSE 0 END), 0) / 90 AS avg_daily_expense,
        COALESCE(SUM(CASE WHEN type = 'income' AND occurred_at >= CURRENT_DATE - INTERVAL '180 days'
          AND occurred_at < CURRENT_DATE - INTERVAL '90 days' THEN amount ELSE 0 END), 0) / 90 AS prior_avg_daily_income,
        COALESCE(SUM(CASE WHEN type = 'expense' AND occurred_at >= CURRENT_DATE - INTERVAL '180 days'
          AND occurred_at < CURRENT_DATE - INTERVAL '90 days' THEN amount ELSE 0 END), 0) / 90 AS prior_avg_daily_expense
      FROM expenses
      WHERE user_id = $1
        AND occurred_at >= CURRENT_DATE - INTERVAL '180 days'
    `, [userId]);

    const avgDailyIncome = parseFloat(avgRows[0].avg_daily_income || 0);
    const avgDailyExpense = parseFloat(avgRows[0].avg_daily_expense || 0);
    const priorAvgDailyIncome = parseFloat(avgRows[0].prior_avg_daily_income || 0);
    const priorAvgDailyExpense = parseFloat(avgRows[0].prior_avg_daily_expense || 0);

    const { rows: needs } = await db.query(`
      SELECT
        id, title, category, status, due_date, estimated_cost,
        reserved_amount, lead_time_days,
        (due_date - CURRENT_DATE) AS days_until_due
      FROM planned_needs
      WHERE user_id = $1
        AND status IN ('planned', 'funding', 'activating_soon')
        AND COALESCE(is_paused, FALSE) = FALSE
        AND due_date >= CURRENT_DATE
      ORDER BY due_date ASC
    `, [userId]);

    const {
      needsWithProjection,
      totalSinkingFundForWindow,
      autoPublishingCount,
      autoPublishingList,
    } = buildNeedsProjectionRows(needs, windowDays);

    const projectedIncome = round2(avgDailyIncome * windowDays);
    const projectedExpenses = round2(avgDailyExpense * windowDays);
    const priorProjectedIncome = round2(priorAvgDailyIncome * windowDays);
    const priorProjectedExpenses = round2(priorAvgDailyExpense * windowDays);
    const priorTotalPlanned = round2(totalSinkingFundForWindow);
    const totalPlannedCost = round2(totalSinkingFundForWindow);
    const netAvailable = round2(projectedIncome - projectedExpenses - totalPlannedCost);
    const denominator = projectedExpenses + totalPlannedCost;
    const coverageRatio = denominator > 0
      ? round2(projectedIncome / denominator)
      : null;

    const priorNet = round2(priorProjectedIncome - priorProjectedExpenses - priorTotalPlanned);
    const priorDen = priorProjectedExpenses + priorTotalPlanned;
    const priorCoverage = priorDen > 0 ? round2(priorProjectedIncome / priorDen) : null;

    const stepDays = windowDays <= 14 ? 1 : windowDays <= 90 ? Math.max(1, Math.floor(windowDays / 14)) : Math.max(7, Math.floor(windowDays / 12));
    const timeline = [];
    const sinkAtDay = (d) => {
      let cumSink = 0;
      for (const n of needs) {
        const daysUntilDue = Math.max(0, parseInt(n.days_until_due || 0, 10));
        const cost = parseFloat(n.estimated_cost || 0);
        const reserved = parseFloat(n.reserved_amount || 0);
        const remaining = Math.max(0, cost - reserved);
        const daysToFund = Math.max(daysUntilDue, 1);
        const dailyContrib = remaining / daysToFund;
        cumSink += dailyContrib * Math.min(d, daysUntilDue);
      }
      return cumSink;
    };
    for (let d = 0; d <= windowDays; d += stepDays) {
      timeline.push({
        day: d,
        projected_income: round2(avgDailyIncome * d),
        projected_fixed_expenses: round2(avgDailyExpense * d),
        sinking_funds_cumulative: round2(sinkAtDay(d)),
      });
    }
    if (timeline.length && timeline[timeline.length - 1].day !== windowDays) {
      const d = windowDays;
      timeline.push({
        day: d,
        projected_income: round2(avgDailyIncome * d),
        projected_fixed_expenses: round2(avgDailyExpense * d),
        sinking_funds_cumulative: round2(sinkAtDay(d)),
      });
    }

    const trend = {
      projected_income_pct: priorProjectedIncome > 0
        ? round2(((projectedIncome - priorProjectedIncome) / priorProjectedIncome) * 100)
        : null,
      projected_expenses_pct: priorProjectedExpenses > 0
        ? round2(((projectedExpenses - priorProjectedExpenses) / priorProjectedExpenses) * 100)
        : null,
      sinking_funds_pct: null,
      net_available_pct: Math.abs(priorNet) > 0.01
        ? round2(((netAvailable - priorNet) / Math.abs(priorNet)) * 100)
        : null,
      coverage_ratio_pct:
        priorCoverage != null && coverageRatio != null && priorCoverage > 0
          ? round2(((coverageRatio - priorCoverage) / priorCoverage) * 100)
          : null,
    };

    res.json({
      window: windowKey,
      window_days: windowDays,
      avg_daily_income: round2(avgDailyIncome),
      avg_daily_expense: round2(avgDailyExpense),
      prior_avg_daily_income: round2(priorAvgDailyIncome),
      prior_avg_daily_expense: round2(priorAvgDailyExpense),
      projected_income: projectedIncome,
      projected_fixed_expenses: projectedExpenses,
      prior_projected_income: priorProjectedIncome,
      prior_projected_fixed_expenses: priorProjectedExpenses,
      sinking_fund_for_window: totalPlannedCost,
      prior_sinking_fund_for_window: priorTotalPlanned,
      net_available: netAvailable,
      prior_net_available: priorNet,
      coverage_ratio: coverageRatio,
      auto_publishing_in_window: autoPublishingCount,
      auto_publishing_needs: autoPublishingList,
      needs: needsWithProjection,
      timeline,
      trend,
    });
  } catch (err) {
    logger.error('getProjection error', { message: err.message });
    res.status(500).json({ error: 'Failed to generate projection.' });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// TASK 2: HELPER ACCEPT preferred-helper request
// ═══════════════════════════════════════════════════════════════════════════
async function decidePreferredOffer(req, res, decision) {
  try {
    const helperId = req.user.id;
    const { id } = req.params;
    const outcome = await withTransaction(db, async client => {
      const { rows:[need] } = await client.query(
        'SELECT * FROM planned_needs WHERE id=$1 AND preferred_helper_id=$2 FOR UPDATE', [id,helperId]);
      if (!need) return { status:404, error:'Planned need not found or you are not the preferred helper.' };
      if (!req.body?.jobId || String(req.body.jobId)!==String(need.published_job_id)) return {status:409,error:'This offer changed; reload before responding.'};
      if (need.preferred_helper_status === decision) return { need, replay:true };
      if (need.status !== 'published' || need.preferred_helper_status !== 'pending' || !need.published_job_id)
        return {status:409,error:'This offer is no longer pending.'};
      // Use the actual job hold deadline, not a reconstructed notification
      // time. Lock order matches publication, cancellation and expiry.
      const {rows:[job]} = await client.query(`
        SELECT id FROM jobs
        WHERE id=$1 AND planned_need_id=$2 AND held_for_helper_id=$3
          AND hold_expires_at > clock_timestamp()
          AND status='published' AND deleted_at IS NULL
        FOR UPDATE`, [need.published_job_id,id,helperId]);
      if (!job) return {status:409,error:'This offer has expired or is no longer available.'};
      const {rows:[updated]}=await client.query(`
        UPDATE planned_needs SET preferred_helper_status=$3, updated_at=NOW()
        WHERE id=$1 AND preferred_helper_id=$2 AND preferred_helper_status='pending'
        RETURNING *`, [id,helperId,decision]);
      if (!updated) return {status:409,error:'This offer is no longer pending.'};
      if (decision==='declined') {
        await client.query(`UPDATE jobs SET held_for_helper_id=NULL,hold_expires_at=NULL,updated_at=NOW()
          WHERE id=$1 AND held_for_helper_id=$2`,[job.id,helperId]);
      }
      // Accept records availability/interest, not an assignment, payment
      // or an indefinite reservation. The helper can bid during the original hold.
      return {need:updated};
    },'planned_need_preferred_decision');
    if (outcome.error) return res.status(outcome.status).json({error:outcome.error});
    const need=outcome.need;
    if (!outcome.replay) {
      const { sendNotification }=require('../services/notificationService');
      try {
        await sendNotification({
          userId:need.user_id,
          type:decision==='accepted'?'preferred_helper_accepted':'preferred_helper_declined',
          title:decision==='accepted'?'Your preferred helper is available':'Preferred helper declined',
          body:decision==='accepted'
            ? `Your preferred helper confirmed availability for "${need.title}". Review their bid before hiring.`
            : `Your preferred helper declined "${need.title}". The job is now open to all helpers.`,
          data:{planned_need_id:need.id,job_id:need.published_job_id},
          action_url:`/jobs/${need.published_job_id}`,
          idempotencyKey:`planned-need-preferred-decision:${need.id}:${need.published_job_id}:${decision}`,
        });
      } catch (_) { logger.warn('Preferred offer decision notification failed', {needId:need.id}); }
    }
    return res.json({message:decision==='accepted'?'Availability confirmed. Submit a bid to proceed.':'Declined. Job is now open to all helpers.',planned_need_id:need.id,status:decision});
  } catch(err) {
    logger.error('Preferred helper decision failed',{message:err.message});
    return res.status(500).json({error:'Failed to record decision.'});
  }
}
exports.helperAccept = (req,res) => decidePreferredOffer(req,res,'accepted');
exports.helperDecline = (req,res) => decidePreferredOffer(req,res,'declined');

// ═══════════════════════════════════════════════════════════════════════════
// TASK 3: GET OFFERS FOR HELPER (jobs held for this helper)
// ═══════════════════════════════════════════════════════════════════════════
exports.getHelperOffers = async (req, res) => {
  try {
    const helperId = req.user.id;
    const { rows } = await db.query(`
      SELECT
        pn.id, pn.title, pn.description, pn.category, pn.due_date,
        pn.estimated_cost, pn.preferred_helper_status,
        pn.helper_notified_at, pn.published_job_id,
        j.id AS job_id, j.title AS job_title, j.status AS job_status,
        j.held_for_helper_id, j.hold_expires_at,
        u.first_name AS customer_first_name,
        LEFT(u.last_name, 1) || '.' AS customer_last_initial
      FROM planned_needs pn
      JOIN users u ON u.id = pn.user_id
      LEFT JOIN jobs j ON j.id = pn.published_job_id
      WHERE pn.preferred_helper_id = $1
        AND pn.preferred_helper_status = 'pending'
        AND pn.status='published' AND j.status='published' AND j.deleted_at IS NULL
        AND j.held_for_helper_id=$1 AND j.hold_expires_at>CURRENT_TIMESTAMP
      ORDER BY pn.helper_notified_at ASC
    `, [helperId]);

    // Add countdown info
    const offers = rows.map(r => {
      const expiresAt = new Date(r.hold_expires_at);
      const hoursRemaining = Math.max(0, (expiresAt - new Date()) / (1000 * 60 * 60));
      return {
        ...r,
        expires_at: expiresAt.toISOString(),
        hours_remaining: Math.round(hoursRemaining * 10) / 10,
      };
    });

    res.json({ offers });
  } catch (err) {
    logger.error('getHelperOffers error', { message: err.message });
    res.status(500).json({ error: 'Failed to fetch offers.' });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// TASK 5: CUSTOMER BROADCAST NOW (cancel hold early)
// ═══════════════════════════════════════════════════════════════════════════
exports.broadcastNow = async (req,res) => {
  try {
    const {id}=req.params,userId=req.user.id;
    const outcome=await withTransaction(db,async client=>{
      const {rows:[need]}=await client.query('SELECT * FROM planned_needs WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,userId]);
      if(!need)return 404;
      if(need.status!=='published'||!['pending','accepted'].includes(need.preferred_helper_status)||!need.published_job_id)return 409;
      const {rowCount}=await client.query(`UPDATE jobs SET held_for_helper_id=NULL,hold_expires_at=NULL,updated_at=NOW()
        WHERE id=$1 AND held_for_helper_id=$2 AND status='published'`,[need.published_job_id,need.preferred_helper_id]);
      if(!rowCount)return 409;
      // Preserve an accepted availability decision while ending the hold.
      if(need.preferred_helper_status==='pending')await client.query(
        "UPDATE planned_needs SET preferred_helper_status='broadcast',updated_at=NOW() WHERE id=$1",[id]);
      return 200;
    },'planned_need_broadcast');
    if(outcome!==200)return res.status(outcome).json({error:outcome===404?'Not found.':'No active hold to cancel.'});
    return res.json({message:'Job is now open to all helpers.'});
  } catch(err) {
    logger.error('broadcastNow error',{message:err.message});
    return res.status(500).json({error:'Failed to broadcast.'});
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// TASK 6: UPDATE RESERVED AMOUNT (add to sinking fund)
// ═══════════════════════════════════════════════════════════════════════════
exports.addToFund = async (req, res, next) => {
  let client;
  try {
    client = await db.connect();
    const userId = req.user.id;
    const { id } = req.params;
    const { amount } = req.body;
    const parsedAmount = Number(amount);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 10_000_000) {
      throw new AppError('Amount must be a positive number no greater than 10M.', 400, 'validation_failed', {
        amount: 'Amount must be positive and no greater than 10M.',
      });
    }

    // N11: a replayed Idempotency-Key returns the original result without
    // re-incrementing reserved_amount. Same shape as openDispute: the key
    // is a UUID from the Idempotency-Key header (or clientRequestId body
    // field), optional, and a non-UUID key is a 400. Dedupe scope is per
    // need + key: the stored key is namespaced with the need id, and the
    // fingerprint covers the amount, so the same key for a different
    // amount is a 422 instead of a silent replay.
    const clientRequestId = getClientRequestId(req);
    if (clientRequestId === false) {
      throw new AppError('clientRequestId must be a valid UUID', 400, 'validation_failed', {
        clientRequestId: 'Must be a valid UUID',
      });
    }
    const idemKey = clientRequestId ? `planned-need-fund:${id}:${clientRequestId}` : null;
    const idemAction = 'planned_need_fund';
    const idemPayload = { amount: parsedAmount };
    const idemFingerprint = idemKey ? fingerprintFor(idemAction, id, idemPayload) : null;

    await client.query('BEGIN');

    const { rows: existing } = await client.query(`
      SELECT id, status, estimated_cost, reserved_amount
      FROM planned_needs
      WHERE id = $1 AND user_id = $2
      FOR UPDATE
    `, [id, userId]);

    if (!existing.length) {
      throw new AppError('Planned need not found.', 404, 'not_found');
    }

    if (!['planned', 'funding', 'activating_soon'].includes(existing[0].status)) {
      throw new AppError('Only active planned needs can be updated.', 400, 'invalid_state');
    }

    // The FOR UPDATE lock above serializes concurrent fund calls on this
    // need, so a replayed key is always seen before any second increment.
    if (idemKey) {
      const prior = await lookupIdempotency(client, {
        actorId: userId, key: idemKey, action: idemAction, target: id, payload: idemPayload,
      });
      if (prior && prior.mismatch) {
        throw new AppError('This request key was already used for a different request.', 422, 'idempotency_key_reused');
      }
      if (prior) {
        await client.query('COMMIT');
        return res.status(prior.status).json(prior.body);
      }
    }

    // G1-B1 (D-718): funding a goal places a real Credit hold, not just the
    // reserved_amount increment. The hold runs inside this same transaction
    // and before the increment, so any hold failure rolls the whole fund
    // back: insufficient balance, a frozen rail, an unsupported currency,
    // or any service error refuses with a clear error and never silently
    // falls back to a reservation. The hold amount is the capped increment
    // the reservation below actually records, so the two can never diverge.
    // A need already funded to its estimate records no further hold (the
    // existing 200 no-op). A sub-cent fund rounds to zero holdable cents
    // and is refused rather than recording money no hold can represent.
    const estimatedCost = Number(existing[0].estimated_cost) || 0;
    const alreadyReserved = Number(existing[0].reserved_amount) || 0;
    const holdableIncrement = estimatedCost > 0
      ? Math.min(estimatedCost - alreadyReserved, parsedAmount)
      : parsedAmount;
    if (holdableIncrement > 0) {
      const amountCents = Math.round(holdableIncrement * 100);
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
        throw new AppError('Amount is below the smallest holdable unit.', 400, 'validation_failed', {
          amount: 'Amount is below the smallest holdable unit.',
        });
      }
      const { rows: ownerRows } = await client.query(
        'SELECT preferred_currency FROM users WHERE id = $1',
        [userId]
      );
      await placePlannedNeedCreditHold(client, {
        needId: id,
        customerId: userId,
        amountCents,
        currencyCode: ownerRows[0]?.preferred_currency || 'USD',
        idempotencyKey: clientRequestId ? `planned-need-hold:${id}:${clientRequestId}` : null,
        actorUserId: userId,
      });
    }

    const { rows } = await client.query(`
      UPDATE planned_needs
      SET reserved_amount = CASE
            WHEN COALESCE(estimated_cost, 0) > 0
              THEN LEAST(COALESCE(estimated_cost, 0), COALESCE(reserved_amount, 0) + $3)
            ELSE COALESCE(reserved_amount, 0) + $3
          END,
          updated_at = NOW()
      WHERE id = $1 AND user_id = $2
      RETURNING *
    `, [id, userId, parsedAmount]);

    if (idemKey) {
      const stored = await storeIdempotency(client, {
        actorId: userId, key: idemKey, action: idemAction,
        fingerprint: idemFingerprint, status: 200, body: rows[0],
      });
      if (!stored) {
        // A concurrent request with the same key stored first; return its
        // result instead of incrementing a second time.
        const prior = await lookupIdempotency(client, {
          actorId: userId, key: idemKey, action: idemAction, target: id, payload: idemPayload,
        });
        if (prior && !prior.mismatch) {
          await client.query('COMMIT');
          return res.status(prior.status).json(prior.body);
        }
      }
    }

    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    logger.error('addToFund error', { userId: req.user?.id, needId: req.params?.id, error: err.message });
    next(new AppError('Failed to update fund.', 500, 'fund_planned_need_failed'));
  } finally {
    if (client) client.release();
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// TASK 8: GET COST HISTORY for a recurring need
// ═══════════════════════════════════════════════════════════════════════════
exports.getCostHistory = async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;

    // Get history across all generations of this need (parent chain)
    const { rows } = await db.query(`
      WITH RECURSIVE need_chain AS (
        SELECT id, parent_need_id FROM planned_needs WHERE id = $1 AND user_id = $2
        UNION ALL
        SELECT pn.id, pn.parent_need_id
        FROM planned_needs pn
        JOIN need_chain nc ON pn.id = nc.parent_need_id
      )
      SELECT ch.actual_cost, ch.completed_at, ch.notes
      FROM planned_need_cost_history ch
      WHERE ch.planned_need_id IN (SELECT id FROM need_chain)
      ORDER BY ch.completed_at DESC
      LIMIT 20
    `, [id, userId]);

    // Compute smart estimate
    const costs = rows.map(r => parseFloat(r.actual_cost)).filter(c => c > 0);
    const smartEstimate = costs.length > 0
      ? Math.round((costs.reduce((a, b) => a + b, 0) / costs.length) * 100) / 100
      : null;

    res.json({ history: rows, smart_estimate: smartEstimate, sample_size: costs.length });
  } catch (err) {
    logger.error('getCostHistory error', { message: err.message });
    res.status(500).json({ error: 'Failed to fetch cost history.' });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// TASK 9: GET TEMPLATES (quick-add)
// ═══════════════════════════════════════════════════════════════════════════
exports.getTemplates = async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT * FROM planned_need_templates
      WHERE is_active = true
      ORDER BY sort_order ASC
    `);
    res.json({ templates: rows });
  } catch (err) {
    logger.error('getTemplates error', { message: err.message });
    res.status(500).json({ error: 'Failed to fetch templates.' });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// GROUP 1, ITEM 29: SEASONAL TASK PACKS
// Curated bundles of the seeded planned-need templates, one per season.
// Applying a pack creates planned needs from the templates; a need whose
// title the customer already has (open) is skipped, so re-applying a pack
// never duplicates work. Due dates default to 30 days out, inside the
// season. No new data model: packs are views over planned_need_templates.
// ═══════════════════════════════════════════════════════════════════════════

const SEASONAL_PACKS = {
  spring: ['HVAC Service', 'Lawn Care', 'Oil Change'],
  summer: ['Tire Rotation', 'Lawn Care', 'Dentist Visit'],
  fall: ['HVAC Service', 'Brake Inspection', 'Oil Change'],
  winter: ['Annual Checkup', 'Brake Inspection', 'Haircut'],
};

exports.getSeasonalPacks = async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT * FROM planned_need_templates
      WHERE is_active = true
      ORDER BY sort_order ASC
    `);
    const byName = new Map(rows.map((r) => [r.name, r]));
    const packs = Object.entries(SEASONAL_PACKS).map(([season, names]) => ({
      season,
      templates: names.map((name) => byName.get(name)).filter(Boolean),
    }));
    res.json({ packs });
  } catch (err) {
    logger.error('getSeasonalPacks error', { message: err.message });
    res.status(500).json({ error: 'Failed to fetch seasonal packs.' });
  }
};

exports.applySeasonalPack = async (req, res) => {
  try {
    const season = String(req.params.season || '').toLowerCase();
    const names = SEASONAL_PACKS[season];
    if (!names) return res.status(400).json({ error: 'Unknown season.' });
    const userId = req.user.id;

    const { rows: templates } = await db.query(`
      SELECT * FROM planned_need_templates
      WHERE is_active = true AND name = ANY($1)
    `, [names]);
    const { rows: existing } = await db.query(`
      SELECT title FROM planned_needs
      WHERE user_id = $1 AND status NOT IN ('cancelled', 'completed')
    `, [userId]);
    const existingTitles = new Set(existing.map((r) => r.title));

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 30);
    const dueDateStr = dueDate.toISOString().slice(0, 10);

    const created = [];
    const skipped = [];
    for (const tpl of templates) {
      if (existingTitles.has(tpl.default_title)) {
        skipped.push({ title: tpl.default_title, reason: 'already_planned' });
        continue;
      }
      const status = deriveInitialStatus(
        tpl.default_estimated_cost, dueDateStr, tpl.default_lead_time_days || 7,
      );
      const { rows } = await db.query(`
        INSERT INTO planned_needs
          (user_id, title, description, category, status, due_date, estimated_cost,
           lead_time_days, recurrence_type, recurrence_interval_days)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        RETURNING *
      `, [
        userId, tpl.default_title, tpl.default_description || null, tpl.category, status,
        dueDateStr, tpl.default_estimated_cost || null, tpl.default_lead_time_days || 7,
        tpl.default_recurrence_type || 'none', tpl.default_recurrence_interval_days || null,
      ]);
      created.push(rows[0]);
      existingTitles.add(tpl.default_title);
    }
    res.status(201).json({ season, created, skipped });
  } catch (err) {
    logger.error('applySeasonalPack error', { message: err.message });
    res.status(500).json({ error: 'Failed to apply seasonal pack.' });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// TASK 12: HELPER PREFERRED-BY COUNT (social proof)
// ═══════════════════════════════════════════════════════════════════════════
exports.getPreferredByCount = async (req, res) => {
  try {
    const helperId = req.user.id;
    const { rows } = await db.query(`
      SELECT COUNT(DISTINCT user_id) AS preferred_by_count
      FROM planned_needs
      WHERE preferred_helper_id = $1
        AND status NOT IN ('cancelled')
    `, [helperId]);
    res.json({ preferred_by_count: parseInt(rows[0].preferred_by_count) });
  } catch (err) {
    logger.error('getPreferredByCount error', { message: err.message });
    res.status(500).json({ error: 'Failed to fetch count.' });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// SUGGESTED PLANNED NEEDS (job history + category fallbacks)
// ═══════════════════════════════════════════════════════════════════════════
exports.getSuggestions = async (req, res) => {
  try {
    const userId = req.user.id;
    const { rows: jobRows } = await db.query(`
      SELECT j.id, j.title, j.category_name, j.completed_at
      FROM jobs j
      WHERE j.client_id = $1
        AND j.status = 'completed'
        AND j.completed_at IS NOT NULL
      ORDER BY j.completed_at DESC
      LIMIT 12
    `, [userId]);

    const suggestions = [];
    const now = Date.now();
    for (const j of jobRows) {
      const completed = j.completed_at ? new Date(j.completed_at).getTime() : 0;
      const daysSince = completed ? Math.floor((now - completed) / (86400000)) : 0;
      if (daysSince < 120) continue;
      const cat = mapJobCategoryToPlanned(j.category_name);
      suggestions.push({
        type: 'repeat_job',
        title: j.title,
        category: cat,
        days_since_completed: daysSince,
        source_job_id: j.id,
      });
    }

    const defaults = [
      { type: 'template', title: 'HVAC filter change', category: 'other', recurrence_days: 90 },
      { type: 'template', title: 'Gutter cleaning', category: 'other', recurrence_days: 180 },
      { type: 'template', title: 'Oil change', category: 'car_care', recurrence_days: 90 },
      { type: 'template', title: 'Dental cleaning', category: 'personal_care', recurrence_days: 180 },
      { type: 'template', title: 'Smoke detector batteries', category: 'other', recurrence_days: 365 },
    ];

    res.json({ suggestions: suggestions.slice(0, 5), defaults });
  } catch (err) {
    logger.error('getSuggestions error', { userId: req.user?.id, error: err.message });
    res.status(500).json({ error: 'Failed to load suggestions.' });
  }
};

function mapJobCategoryToPlanned(categoryName) {
  if (!categoryName) return 'other';
  const n = String(categoryName).toLowerCase();
  if (n.includes('auto') || n.includes('car') || n.includes('vehicle')) return 'car_care';
  if (n.includes('clean') || n.includes('dental') || n.includes('health') || n.includes('personal')) return 'personal_care';
  return 'other';
}
