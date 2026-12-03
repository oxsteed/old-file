"use strict";
const pool = require('../db');
const AppError = require('../utils/appError');
const auditService = require('../services/auditService');
const { queueCreatorNotification, deliverCreatorNotification } = require('../services/mediaCreatorNotificationService');
const { getActiveReservation } = require('../services/oxsteedCreditReservationService');
const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');
const crypto = require('crypto');

async function listWorkReviews(req, res, next) {
  try {
    const status = req.query.status || 'open';
    if (!['open','released','resumed'].includes(status)) throw new AppError('Work review status is invalid.', 400, 'media_creator_work_review_status_invalid');
    const { rows } = await pool.query(
      `SELECT r.*, CONCAT_WS(' ', payer.first_name, payer.last_name) AS payer_name, CONCAT_WS(' ', creator.first_name, creator.last_name) AS creator_name
         FROM media_creator_work_reviews r JOIN users payer ON payer.id = r.payer_user_id
         JOIN users creator ON creator.id = r.creator_user_id
        WHERE r.status = $1 ORDER BY r.created_at, r.id LIMIT 100`, [status]
    );
    res.json({ workReviews: rows });
  } catch (err) { next(err); }
}

async function resolveWorkReview(req, res, next) {
  const decision = req.body?.decision;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!['release', 'resume'].includes(decision) || reason.length < 3 || reason.length > 4000) {
    return next(new AppError('A release or resume decision and reason are required.', 400, 'media_creator_work_review_decision_invalid'));
  }
  // Dec 2 audit batch (A5): a `release` decision moves reserved Credit, so
  // it queues for a distinct second admin via the Credit pending-action
  // path (actionType media_creator_work_release) instead of releasing
  // immediately. The resolver is never the requester: the decision path
  // refuses self-approval (credit_self_approval_forbidden). `resume`
  // moves no money and stays a direct, audited decision below.
  if (decision === 'release') {
    try {
      const { rows: pointers } = await pool.query(
        'SELECT kind, reference_id FROM media_creator_work_reviews WHERE id = $1',
        [req.params.reviewId],
      );
      if (!pointers[0]) throw new AppError('Creator work review not found.', 404, 'media_creator_work_review_not_found');
      const { kind, reference_id: referenceId } = pointers[0];
      const table = kind === 'gig' ? 'media_creator_gigs' : 'media_creator_sponsorships';
      const { rows: works } = await pool.query(`SELECT * FROM ${table} WHERE id = $1`, [referenceId]);
      const { rows: reviews } = await pool.query('SELECT * FROM media_creator_work_reviews WHERE id = $1', [req.params.reviewId]);
      const review = reviews[0];
      const work = works[0];
      if (!review || !work) throw new AppError('Creator work review not found.', 404, 'media_creator_work_review_not_found');
      if (review.status !== 'open') throw new AppError('This review was resolved with a different decision.', 409, 'media_creator_work_review_conflict');
      if (work.credit_transaction_id || ['completed', 'cancelled'].includes(work.status)) {
        throw new AppError('Creator work no longer has an unresolved reservation.', 409, 'media_creator_work_review_state_invalid');
      }
      const reservation = await getActiveReservation(pool, { referenceType: `media_creator_${kind}`, referenceId });
      const amount = kind === 'gig' ? work.award_amount_cents : work.amount_cents;
      if (!reservation || String(reservation.id) !== String(work.credit_reservation_id) || Number(reservation.amountCents) !== Number(amount)) {
        throw new AppError('Credit reservation does not match the work under review.', 409, 'media_creator_reservation_mismatch');
      }
      const idempotencyKey = (typeof req.get === 'function' && req.get('Idempotency-Key'))
        || req.body?.idempotencyKey || req.body?.idempotency_key
        || `media-creator-work-release:${req.params.reviewId}:${crypto.createHash('sha256').update(reason).digest('hex').slice(0, 16)}`;
      const result = await requestPendingAction({
        actionType: 'media_creator_work_release',
        payload: { reviewId: req.params.reviewId, reason, amountCents: Number(amount) },
        requestedBy: req.user.id,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey.slice(0, 160) : '',
        requestIp: req.ip || null,
        correlationId: req.correlationId || req.get('X-Request-ID') || null,
      });
      if (result.executed) {
        return res.status(result.result && result.result.replayed ? 200 : 201).json(result.result);
      }
      return res.status(result.replayed ? 200 : 202).json({
        pendingAction: result.pendingAction,
        replayed: Boolean(result.replayed),
      });
    } catch (err) { return next(err); }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: pointers } = await client.query(`SELECT kind, reference_id FROM media_creator_work_reviews WHERE id = $1`, [req.params.reviewId]);
    if (!pointers[0]) throw new AppError('Creator work review not found.', 404, 'media_creator_work_review_not_found');
    const { kind, reference_id: referenceId } = pointers[0];
    const table = kind === 'gig' ? 'media_creator_gigs' : 'media_creator_sponsorships';
    // Lock work before its review, matching publishing/cancellation order.
    const { rows: works } = await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [referenceId]);
    const { rows: reviews } = await client.query(`SELECT * FROM media_creator_work_reviews WHERE id = $1 FOR UPDATE`, [req.params.reviewId]);
    const review = reviews[0]; const work = works[0];
    if (!review || !work) throw new AppError('Creator work review not found.', 404, 'media_creator_work_review_not_found');
    // From here on the decision is always `resume` (`release` returned
    // above via the pending-action queue); this path moves no money.
    const targetStatus = 'resumed';
    if (review.status !== 'open') {
      if (review.status !== targetStatus || review.decision_reason !== reason) throw new AppError('This review was resolved with a different decision.', 409, 'media_creator_work_review_conflict');
      await client.query('COMMIT'); return res.json({ workReview: review, replayed: true });
    }
    if (work.credit_transaction_id || ['completed', 'cancelled'].includes(work.status)) throw new AppError('Creator work no longer has an unresolved reservation.', 409, 'media_creator_work_review_state_invalid');
    if (kind === 'gig') {
      await client.query(`UPDATE media_creator_deliverables SET status = 'changes_requested', reviewed_at = NOW() WHERE application_id IN (SELECT id FROM media_creator_applications WHERE gig_id = $1 AND status IN ('awarded','delivered')) AND status IN ('submitted','rejected')`, [referenceId]);
      await client.query(`UPDATE media_creator_applications SET status = 'awarded', updated_at = NOW() WHERE gig_id = $1 AND status = 'delivered'`, [referenceId]);
    } else {
      await client.query(`UPDATE media_creator_sponsorships SET status = 'accepted', review_note = $2, updated_at = NOW() WHERE id = $1`, [referenceId, reason]);
    }
    const { rows: updated } = await client.query(
      `UPDATE media_creator_work_reviews SET status = $2, decision_reason = $3, resolved_by = $4, resolved_at = NOW()
        WHERE id = $1 AND status = 'open' RETURNING *`, [review.id, targetStatus, reason, req.user.id]
    );
    if (!updated[0]) throw new AppError('Work review resolution could not be saved.', 503, 'media_creator_work_review_transition_failed');
    await auditService.logAdminAction({ adminId: req.user.id, action: `media_creator_work_${targetStatus}`, targetType: 'media_creator_work_review', targetId: review.id, description: reason, before: review, after: updated[0], req, client, throwOnError: true });
    const notifications = await Promise.all([review.payer_user_id, review.creator_user_id].map(userId => queueCreatorNotification(client, { userId, event: `work_${targetStatus}`, referenceId: review.id })));
    await client.query('COMMIT');
    await Promise.all(notifications.map(deliverCreatorNotification));
    res.json({ workReview: updated[0] });
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); next(err); }
  finally { client.release(); }
}
module.exports = { listWorkReviews, resolveWorkReview };
