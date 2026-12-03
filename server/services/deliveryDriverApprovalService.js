'use strict';

// D-1 (open build list audit): driver approval is a two-person, identity-
// verified decision. POST /internal/drivers used to set approved = TRUE in a
// single call by any operations user, for any user id, including the
// operator's own and including users who never passed Didit.
//
// An unapproved profile now becomes approved only when:
//   1. the driver passed a fresh, provider-approved Didit check (a skipped
//      check does not count: the driver will carry other people's parcels),
//   2. the approving operator is not the driver (self-approval block), and
//   3. a first operator recorded the approval request and a second, distinct
//      operator confirms it. The same operator cannot play both parts, and a
//      driver edit (self-serve onboarding) clears the pending request so the
//      second operator never signs off on data the first did not review.
// Profiles that are already approved keep their status; operations can still
// edit their capacity fields without a new approval round.

const AppError = require('../utils/appError');
const { isDiditVerificationFresh } = require('../utils/diditGate');

const APPROVAL_MODES = Object.freeze({
  UPDATE: 'update',
  REQUEST: 'request',
  APPROVE: 'approve',
});

function isDriverIdentityVerified(user) {
  return user?.didit_status === 'verified' && isDiditVerificationFresh(user.didit_verified_at);
}

// Decides what an upsert by `actorUserId` means for `driverUserId`'s profile.
// `profile` is the existing row (locked FOR UPDATE by the caller) or
// undefined. Throws AppError when the actor may not take part in the approval.
async function resolveApprovalMode(client, { driverUserId, actorUserId, profile }) {
  if (profile?.approved === true) return APPROVAL_MODES.UPDATE;

  if (String(driverUserId).toLowerCase() === String(actorUserId).toLowerCase()) {
    throw new AppError('Operators cannot approve their own driver profile', 403, 'delivery_driver_self_approval');
  }

  const { rows: [driver] } = await client.query(
    'SELECT id, didit_status, didit_verified_at FROM users WHERE id = $1',
    [driverUserId],
  );
  if (!driver) throw new AppError('Driver user not found', 404, 'delivery_driver_not_found');
  if (!isDriverIdentityVerified(driver)) {
    throw new AppError('The driver must complete Didit identity verification before approval', 403, 'delivery_driver_didit_required');
  }

  const requestedBy = profile?.approval_requested_by_user_id || null;
  if (!requestedBy) return APPROVAL_MODES.REQUEST;
  if (String(requestedBy).toLowerCase() === String(actorUserId).toLowerCase()) {
    throw new AppError(
      'A second operator must approve this driver; the operator who requested approval cannot confirm it',
      403,
      'delivery_driver_second_approver_required',
    );
  }
  return APPROVAL_MODES.APPROVE;
}

module.exports = { APPROVAL_MODES, resolveApprovalMode, isDriverIdentityVerified };
