"use strict";
const AppError = require('../utils/appError');
const auditService = require('./auditService');
const { queueCreatorNotification } = require('./mediaCreatorNotificationService');
const { getActiveReservation, releaseReservation } = require('./oxsteedCreditReservationService');

async function activeWorkReview(client, kind, referenceId) {
  const { rows } = await client.query(
    `SELECT * FROM media_creator_work_reviews WHERE kind = $1 AND reference_id = $2 AND status = 'open'`,
    [kind, referenceId]
  );
  return rows[0] || null;
}

// Caller locks the gig/sponsorship first. That lock serializes cancellation,
// submission, settlement, and administrative resolution for the same work.
async function openWorkReview(client, { kind, referenceId, requesterUserId, payerUserId, creatorUserId, reason }) {
  const existing = await activeWorkReview(client, kind, referenceId);
  if (existing) return existing;
  const { rows } = await client.query(
    `INSERT INTO media_creator_work_reviews
       (kind, reference_id, requester_user_id, payer_user_id, creator_user_id, reason)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [kind, referenceId, requesterUserId, payerUserId, creatorUserId, reason]
  );
  if (!rows[0]) throw new AppError('The creator work review could not be saved.', 503, 'media_creator_work_review_transition_failed');
  return rows[0];
}

async function assertNoWorkReview(client, kind, referenceId) {
  if (await activeWorkReview(client, kind, referenceId)) {
    throw new AppError('This creator work is awaiting administrator review.', 409, 'media_creator_work_review_pending');
  }
}

/**
 * Dec 2 audit batch (A5): the money-moving half of a work-review release.
 *
 * A `release` decision moves reserved Credit, so it executes only as the
 * checker half of maker-checker, via the Credit pending-action path
 * (actionType `media_creator_work_release`). The requesting admin queues;
 * a distinct admin approves; this runs inside the approver's decision
 * transaction, on the provided client — it never opens or commits its own
 * transaction. The `resume` decision moves no money and stays a direct
 * controller path (see mediaCreatorWorkAdminController.resolveWorkReview).
 *
 * Notifications are queued as in-app rows inside the same transaction;
 * the live socket/push delivery that the direct path does after COMMIT
 * does not run here (there is no post-commit hook in the decision flow),
 * so a checker-approved release lands in-app without the live push.
 */
async function executeWorkReviewRelease({ client, reviewId, reason, adminId, requestIp = null }) {
  const { rows: pointers } = await client.query(
    'SELECT kind, reference_id FROM media_creator_work_reviews WHERE id = $1',
    [reviewId],
  );
  if (!pointers[0]) throw new AppError('Creator work review not found.', 404, 'media_creator_work_review_not_found');
  const { kind, reference_id: referenceId } = pointers[0];
  const table = kind === 'gig' ? 'media_creator_gigs' : 'media_creator_sponsorships';
  // Lock work before its review, matching publishing/cancellation order.
  const { rows: works } = await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [referenceId]);
  const { rows: reviews } = await client.query('SELECT * FROM media_creator_work_reviews WHERE id = $1 FOR UPDATE', [reviewId]);
  const review = reviews[0];
  const work = works[0];
  if (!review || !work) throw new AppError('Creator work review not found.', 404, 'media_creator_work_review_not_found');
  if (review.status !== 'open') {
    if (review.status !== 'released' || review.decision_reason !== reason) {
      throw new AppError('This review was resolved with a different decision.', 409, 'media_creator_work_review_conflict');
    }
    return { workReview: review, replayed: true };
  }
  if (work.credit_transaction_id || ['completed', 'cancelled'].includes(work.status)) {
    throw new AppError('Creator work no longer has an unresolved reservation.', 409, 'media_creator_work_review_state_invalid');
  }
  const reservation = await getActiveReservation(client, { referenceType: `media_creator_${kind}`, referenceId });
  const amount = kind === 'gig' ? work.award_amount_cents : work.amount_cents;
  if (!reservation || String(reservation.id) !== String(work.credit_reservation_id) || Number(reservation.amountCents) !== Number(amount)) {
    throw new AppError('Credit reservation does not match the work under review.', 409, 'media_creator_reservation_mismatch');
  }
  const released = await releaseReservation(client, { reservationId: reservation.id, reason: `Admin work review: ${reason}` });
  if (!released.released) throw new AppError('The reserved Credit could not be released.', 409, 'media_creator_reservation_mismatch');
  await client.query(`UPDATE ${table} SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [referenceId]);
  if (kind === 'gig') {
    await client.query(
      "UPDATE media_creator_applications SET status = 'rejected', updated_at = NOW() WHERE gig_id = $1 AND status IN ('awarded','delivered')",
      [referenceId],
    );
  }
  const { rows: updated } = await client.query(
    `UPDATE media_creator_work_reviews SET status = $2, decision_reason = $3, resolved_by = $4, resolved_at = NOW()
      WHERE id = $1 AND status = 'open' RETURNING *`,
    [review.id, 'released', reason, adminId],
  );
  if (!updated[0]) throw new AppError('Work review resolution could not be saved.', 503, 'media_creator_work_review_transition_failed');
  await auditService.logAdminAction({
    adminId,
    action: 'media_creator_work_released',
    targetType: 'media_creator_work_review',
    targetId: review.id,
    description: reason,
    before: review,
    after: updated[0],
    req: requestIp ? { ip: requestIp, headers: {} } : null,
    client,
    throwOnError: true,
  });
  await Promise.all([review.payer_user_id, review.creator_user_id].map((userId) => queueCreatorNotification(client, {
    userId,
    event: 'work_released',
    referenceId: review.id,
  })));
  return { workReview: updated[0] };
}

module.exports = { activeWorkReview, openWorkReview, assertNoWorkReview, executeWorkReviewRelease };
