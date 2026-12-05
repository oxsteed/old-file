'use strict';

/**
 * Control-state slice 3 (D-1243): the shared two-admin approval
 * mechanism for access decisions.
 *
 * Built on the same patterns as server/services/lender/dualApproval.js
 * (assertDistinctAdmins, assertFirstApprovalPresent, first/second stage
 * resolution) and the super-admin safeguard's file-a-request flow: a
 * decision needs a FIRST approval by one admin and a SECOND approval by
 * a DIFFERENT admin before it takes effect. Self-approval is forbidden:
 * the admin whose access is requested, or the admin who filed the
 * request, can never count as either stage, and an admin cannot be both
 * stages.
 *
 * This service is intentionally generic over the record shape so slice 4
 * can reuse the same mechanism for feature tier changes (graduate /
 * demote): a record only needs first_approved_by / second_approved_by
 * (plus *_at) fields and a status the caller maps to stages. The
 * grant-request flow in featureAccessService.js is the first caller.
 *
 * NOTE (accepted limitation, same as the super-admin safeguard): two
 * admins is currently Emile's two accounts, so this rule blocks a
 * compromised session and mistaken clicks, not a second human.
 */

const AppError = require('../../utils/appError');
const { assertDistinctAdmins, assertFirstApprovalPresent } = require('../lender/dualApproval');

const SELF_CODE = 'access_control_self_approval_forbidden';
const WRONG_STATE_CODE = 'access_control_approval_wrong_state';

/**
 * The requesting admin (or an admin approving their own access) can
 * never count as either approval stage.
 * @param {object} requester { userId, adminId } — either may be null
 * @param {string} adminId the acting admin
 */
function assertNotSelfApproval(requester, adminId, code = SELF_CODE) {
  const acting = String(adminId || '');
  if (!acting) throw new AppError('An administrator is required.', 401, 'admin_required');
  for (const id of [requester?.userId, requester?.adminId]) {
    if (id != null && String(id) === acting) {
      throw new AppError(
        'You cannot approve your own access request. A different administrator must approve it.',
        403,
        code,
      );
    }
  }
}

/** The second approver must differ from the first. */
function assertSecondApproverDistinct(firstApproverId, adminId, code = SELF_CODE) {
  assertFirstApprovalPresent(firstApproverId, 'access_control_first_approval_required');
  assertDistinctAdmins(firstApproverId, adminId, code);
}

/**
 * Resolve which approval stage applies from the record state (the
 * caller cannot skip the first stage).
 * @param {object} record { first_approved_by, second_approved_by }
 * @returns {'first'|'second'}
 */
function resolveAccessApprovalStage(record) {
  if (!record) throw new AppError('Request not found.', 404, 'request_not_found');
  if (record.second_approved_by != null) {
    throw new AppError('This request already has both approvals.', 409, WRONG_STATE_CODE);
  }
  if (record.first_approved_by == null) return 'first';
  return 'second';
}

/**
 * Approval fields for recording one stage, without touching the row.
 * @param {object} record the current approval state
 * @param {string} adminId the acting admin
 * @returns {{ stage:'first'|'second', fields: object }}
 */
function approvalFieldsFor(record, adminId, now = new Date()) {
  const stage = resolveAccessApprovalStage(record);
  if (stage === 'first') {
    return { stage, fields: { first_approved_by: adminId, first_approved_at: now } };
  }
  assertSecondApproverDistinct(record.first_approved_by, adminId);
  return { stage, fields: { second_approved_by: adminId, second_approved_at: now } };
}

/** True when both distinct approvals are recorded. */
function hasBothApprovals(record) {
  return record?.first_approved_by != null
    && record?.second_approved_by != null
    && String(record.first_approved_by) !== String(record.second_approved_by);
}

/** True when this admin already approved this record at either stage. */
function hasApproved(record, adminId) {
  const acting = String(adminId || '');
  return [record?.first_approved_by, record?.second_approved_by]
    .some((id) => id != null && String(id) === acting);
}

module.exports = {
  SELF_CODE,
  WRONG_STATE_CODE,
  assertNotSelfApproval,
  assertSecondApproverDistinct,
  resolveAccessApprovalStage,
  approvalFieldsFor,
  hasBothApprovals,
  hasApproved,
};
