'use strict';

const AppError = require('../utils/appError');
const auditService = require('./auditService');

/**
 * Dec 2 audit batch (A10, D-1103): a Media verification approval unlocks
 * posting, so it needs two distinct admins. The first admin's approval
 * queues a `media_verification_approve` oversight action (see
 * oxsteedCreditPendingActionService); a second, distinct admin decides it
 * in the approvals queue, and this executor applies the decision inside
 * the checker's transaction. Oversight actions never get the
 * single-super-admin break-glass: two distinct administrators are always
 * required, and the decision path refuses self-approval.
 *
 * Runs inside the checker's decision transaction on the provided client;
 * never opens or commits its own transaction. Re-checks the request and
 * the entity under lock, so a request decided or an entity changed since
 * queue time fails closed instead of applying stale.
 */
async function executeVerificationApproval({ client, payload, actorUserId, requestIp }) {
  const requestId = payload?.requestId || payload?.request_id;
  if (!requestId) throw new AppError('A verification request id is required.', 400, 'media_verification_request_required');
  if (payload?.requesterUserId && String(payload.requesterUserId) === String(actorUserId)) {
    throw new AppError('The requesting administrator cannot approve their own verification.', 403, 'media_verification_self_approval');
  }

  const { rows } = await client.query(
    `SELECT * FROM media_verification_requests WHERE id = $1 FOR UPDATE`,
    [requestId]
  );
  const request = rows[0];
  if (!request) throw new AppError('Verification request not found.', 404, 'media_verification_request_not_found');
  if (['approved', 'rejected', 'withdrawn'].includes(request.status)) {
    throw new AppError('This verification request has already been decided.', 409, 'media_verification_already_decided');
  }
  if (String(request.requester_user_id) === String(actorUserId)) {
    throw new AppError('The requesting administrator cannot approve their own verification.', 403, 'media_verification_self_approval');
  }

  let entity;
  if (request.entity_type === 'business') {
    const result = await client.query(
      `SELECT id::text, business_name AS display_name, COALESCE(is_business_verified, FALSE) AS is_verified
         FROM businesses
        WHERE id::text = $1 AND user_id = $2 AND COALESCE(deleted_at IS NULL, TRUE)
        FOR UPDATE`,
      [request.entity_id, request.requester_user_id]
    );
    entity = result.rows[0];
  } else if (request.entity_type === 'restaurant') {
    const result = await client.query(
      `SELECT id::text, display_name, COALESCE(is_verified, FALSE) AS is_verified
         FROM food_restaurants
        WHERE id::text = $1 AND owner_user_id = $2 AND status <> 'suspended'
        FOR UPDATE`,
      [request.entity_id, request.requester_user_id]
    );
    entity = result.rows[0];
  }
  if (!entity) {
    throw new AppError('The linked entity is no longer available for verification.', 409, 'media_verification_entity_unavailable');
  }

  const note = typeof payload?.note === 'string' ? payload.note.trim().slice(0, 4000) : '';
  if (!entity.is_verified) {
    const table = request.entity_type === 'business' ? 'businesses' : 'food_restaurants';
    const flag = request.entity_type === 'business' ? 'is_business_verified' : 'is_verified';
    await client.query(
      `UPDATE ${table} SET ${flag} = TRUE, updated_at = NOW() WHERE id::text = $1`,
      [request.entity_id]
    );
  }
  await client.query(
    `UPDATE media_verification_requests
        SET status = 'approved', reviewed_by = $2, reviewer_note = $3, reviewed_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [request.id, actorUserId, note || null]
  );
  await auditService.logAdminAction({
    adminId: actorUserId,
    action: 'media_verification_approved',
    targetType: request.entity_type,
    targetId: request.entity_id,
    targetKey: request.id,
    description: `Media ${request.entity_type} verification request approved by a second administrator.`,
    before: { status: request.status, verified: entity.is_verified },
    after: { status: 'approved', entity_type: request.entity_type, entity_id: request.entity_id, note: note || null },
    req: requestIp ? { ip: requestIp, headers: {} } : null,
    client,
    throwOnError: true,
  });
  return { requestId: request.id, status: 'approved', entityType: request.entity_type, entityId: request.entity_id };
}

function registerOversightActions(register) {
  register('media_verification_approve', executeVerificationApproval);
}

module.exports = { executeVerificationApproval, registerOversightActions };
