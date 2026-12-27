'use strict';

/**
 * Two-person approval queue for admin and super-admin account lifecycle
 * (email-audit batch A2, decision D-1001).
 *
 * Creating, enabling, restoring, or promoting an admin / super-admin
 * account is a request first: the maker files it with fresh step-up, and
 * the account only changes when a second, distinct super-admin approves
 * it with their own fresh step-up. The approval executes the action in
 * the same transaction that marks the request approved, so a crash cannot
 * approve without executing, nor execute without approving.
 *
 * Lone-super-admin form (ADMIN-A4, Emile approved 2026-12-11, restoring
 * the 2026-11-30 exception; this supersedes the later "decision #5: no
 * self-approval path" reading): while exactly one active super-admin
 * exists, the lone super-admin may approve their own request, but only
 * with a fresh step-up proof. The approval is audit-marked self-approved
 * (self_approved = true on the row and in the audit log) and the
 * two-person rule snaps back automatically when a second super-admin
 * joins, because the active count is derived live at approval time, not
 * stored as a flag and not read at request time. The
 * last-active-super-admin lock below is absolute and unaffected: the
 * lone super-admin still can never disable or demote themselves (or be
 * disabled or demoted) into zero active super-admins.
 *
 * Dec 1 audit batch (D-1113): the safeguard extension is now built —
 * disabling or demoting a super-admin is a request too
 * (`disable_super_admin`, `demote_super_admin`), and promotion to
 * super-admin through the full-edit surface files a
 * `promote_to_super_admin` request. The executors enforce the
 * last-active-super-admin lock at execution time, so the last active
 * super-admin can never be disabled or demoted even by an approved
 * request.
 *
 * The temporary password for a create request is stored as a bcrypt hash,
 * never plaintext: the maker hashes it at request time and communicates
 * the plaintext to the new admin out of band.
 */

const { userContactRead: contactRead } = require('../security/userContactRead');
const { contactWrite } = require('../security/userContactWriteMode');
const bcrypt = require('bcrypt');
const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const { logAdminAction } = require('./auditService');
const { generateUserId, userContactColumns } = require('../security/contactFields');

const ACTION_TYPES = [
  'create_admin_account',
  'enable_admin_account',
  'restore_admin_account',
  'promote_to_admin',
  'promote_to_super_admin',
  'disable_super_admin',
  'demote_super_admin',
];
const REQUEST_TTL_DAYS = 7;

function fail(message, code, status = 400) {
  throw new AppError(message, status, code);
}

async function countActiveSuperAdmins(client) {
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS n FROM users WHERE role = 'super_admin' AND is_active = TRUE"
  );
  return rows[0].n;
}

// ADMIN-B2: the serialized payload is an allowlist, never the stored
// payload verbatim. Create payloads carry password_hash (the bcrypt hash
// of the temporary password), which must stay in the DB row and the
// executor only: returning it to the maker, to any super-admin listing
// requests, or in approve/reject/cancel responses hands out an offline
// cracking target for a credential the two-person model assumes only
// the maker and the new admin know. An allowlist (rather than deleting
// password_hash) also keeps any future secret payload field from
// leaking by default. The UI reads payload.email / payload.user_id.
const SERIALIZED_PAYLOAD_FIELDS = [
  'email',
  'first_name',
  'last_name',
  'role',
  'user_id',
  'reason',
];

function serializePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  const out = {};
  for (const field of SERIALIZED_PAYLOAD_FIELDS) {
    if (payload[field] !== undefined) out[field] = payload[field];
  }
  return out;
}

function serialize(row) {
  if (!row) return null;
  return {
    id: row.id,
    action_type: row.action_type,
    payload: serializePayload(row.payload),
    requested_by: row.requested_by,
    requested_by_email: row.requested_by_email || null,
    requested_at: row.requested_at,
    status: row.status,
    decided_by: row.decided_by,
    decided_by_email: row.decided_by_email || null,
    decided_at: row.decided_at,
    self_approved: row.self_approved,
    reject_reason: row.reject_reason,
    expires_at: row.expires_at,
    executed_at: row.executed_at,
    result_user_id: row.result_user_id,
  };
}

async function getRequestForUpdate(client, requestId) {
  const { rows } = await client.query(
    'SELECT * FROM admin_account_requests WHERE id = $1 FOR UPDATE',
    [requestId]
  );
  return rows[0] || null;
}

async function expireIfStale(client, row) {
  if (row.status === 'pending' && new Date(row.expires_at) <= new Date()) {
    const { rows } = await client.query(
      `UPDATE admin_account_requests
          SET status = 'expired', decided_at = NOW()
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [row.id]
    );
    return rows[0] || row;
  }
  return row;
}

// ─── Request ──────────────────────────────────────────────────────────

function validatePayload(actionType, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('A request payload is required.', 'admin_account_request_invalid', 400);
  }
  if (actionType === 'create_admin_account') {
    const { email, first_name, last_name, role } = payload;
    if (!email || !first_name || !last_name) {
      fail('email, first_name, and last_name are required.', 'admin_account_request_invalid', 400);
    }
    if (!['admin', 'super_admin'].includes(role)) {
      fail('role must be admin or super_admin.', 'admin_account_request_invalid', 400);
    }
    if (!payload.password_hash || typeof payload.password_hash !== 'string') {
      fail('A hashed temporary password is required.', 'admin_account_request_invalid', 400);
    }
  } else {
    if (!payload.user_id || typeof payload.user_id !== 'string') {
      fail('user_id is required.', 'admin_account_request_invalid', 400);
    }
    if (actionType === 'promote_to_admin' && payload.role !== 'admin') {
      fail('promote_to_admin targets role admin.', 'admin_account_request_invalid', 400);
    }
    if (actionType === 'promote_to_super_admin' && payload.role !== undefined && payload.role !== 'super_admin') {
      fail('promote_to_super_admin targets role super_admin.', 'admin_account_request_invalid', 400);
    }
    if (actionType === 'demote_super_admin') {
      // The destination role is the demoted standing: admin keeps admin
      // standing (grants intact); any non-admin role is a full demotion
      // and runs the grant-revocation logic on execution.
      if (!['customer', 'helper', 'helper_pro', 'broker', 'admin', 'employee'].includes(payload.role)) {
        fail('demote_super_admin needs a destination role (admin or a non-admin role).', 'admin_account_request_invalid', 400);
      }
    }
    if (actionType === 'disable_super_admin' && payload.reason !== undefined
      && (typeof payload.reason !== 'string' || payload.reason.length > 500)) {
      fail('reason must be 500 characters or fewer.', 'admin_account_request_invalid', 400);
    }
  }
}

async function createRequest({ actionType, payload, requestedBy, req }) {
  if (!ACTION_TYPES.includes(actionType)) {
    fail('Unknown admin account request type.', 'admin_account_request_invalid', 400);
  }
  validatePayload(actionType, payload);
  const targetKey = actionType === 'create_admin_account'
    ? String(payload.email).toLowerCase()
    : String(payload.user_id);
  const normalizedPayload = actionType === 'create_admin_account'
    ? { ...payload, email: targetKey }
    : { ...payload, user_id: targetKey };
  const row = await withTransaction(pool, async (client) => {
    const { rows: dupes } = await client.query(
      `SELECT id FROM admin_account_requests
        WHERE action_type = $1
          AND COALESCE(payload->>'email', payload->>'user_id') = $2
          AND status = 'pending'`,
      [actionType, targetKey]
    );
    if (dupes.length) {
      fail('An identical admin account request is already pending.', 'admin_account_request_duplicate', 409);
    }
    const { rows } = await client.query(
      `INSERT INTO admin_account_requests (action_type, payload, requested_by, expires_at)
       VALUES ($1, $2::jsonb, $3, NOW() + ($4 || ' days')::interval)
       RETURNING *`,
      [actionType, JSON.stringify(normalizedPayload), requestedBy, String(REQUEST_TTL_DAYS)]
    );
    await logAdminAction({
      client,
      adminId: requestedBy,
      action: 'admin_account_request_created',
      targetType: 'admin_account_request',
      targetId: rows[0].id,
      description: `Requested ${actionType} for ${targetKey}; awaiting a second super-admin approval.`,
      after: { action_type: actionType, target: targetKey },
      req,
    });
    return rows[0];
  }, 'admin_account_request_create');
  // ADMIN-A5 (D-1970): notify the other active super-admins that a
  // request awaits their approval. Runs only after the create commits,
  // so a duplicate (409) never notifies, and is best-effort contained so
  // a delivery failure never fails the filed request. Only a safe
  // summary crosses over: never the payload, which for creates carries
  // password_hash.
  try {
    const { notifySuperAdminsOfPendingRequest } = require('./superAdminLifecycleNotifications');
    await notifySuperAdminsOfPendingRequest({
      requestId: row.id,
      actionType,
      requestedBy,
      targetEmail: actionType === 'create_admin_account' ? targetKey : null,
      targetUserId: actionType === 'create_admin_account' ? null : targetKey,
      targetRole: normalizedPayload.role || null,
    });
  } catch (err) {
    const logger = require('../utils/logger');
    logger.warn('admin_account_request pending notification failed', { err: err.message, requestId: row.id });
  }
  return serialize(row);
}

// ─── Executors (run inside the approval transaction) ──────────────────

async function executeCreate(client, payload, { makerId, approverId, selfApproved, req }) {
  const { email, first_name, last_name, role, password_hash } = payload;
  const lookup = contactRead.emailLookup(email);
  const existing = await client.query(`SELECT id FROM users WHERE ${lookup.where}`, lookup.params);
  if (existing.rows.length) {
    fail('Email already in use.', 'admin_account_request_target_taken', 409);
  }
  const contact = userContactColumns(generateUserId(), { email });
  const { rows } = await client.query(
    contactWrite.choose(`INSERT INTO users (email, password_hash, first_name, last_name, role, is_active, email_verified,
                        id, email_encrypted, email_blind_index)
     VALUES ($1, $2, $3, $4, $5, true, true, $6, $7, $8)
     RETURNING id, ${contactRead.project(['email'])}, first_name, last_name, role, is_active, created_at`, `INSERT INTO users (is_internal_contact_domain, password_hash, first_name, last_name, role, is_active, email_verified,
                        id, email_encrypted, email_blind_index, contact_phone_us_shape)
     VALUES ($1, $2, $3, $4, $5, true, true, $6, $7, $8, FALSE)
     RETURNING id, ${contactRead.project(['email'])}, first_name, last_name, role, is_active, created_at`),
    [contactWrite.value(contact, 'email'), password_hash, String(first_name).trim(), String(last_name).trim(), role,
      contact.id, contact.email_encrypted, contact.email_blind_index]
  );
  await logAdminAction({
    client,
    adminId: approverId,
    action: 'admin_account_created',
    targetType: 'user',
    targetId: rows[0].id,
    description: `Created ${role} account for ${email} (requested by ${makerId}${selfApproved ? '; self-approved: only one active super-admin' : ''}). They must change their password on first login.`,
    after: { email, role, requested_by: makerId, self_approved: selfApproved },
    req,
  });
  return contactRead.hydrate(rows[0], ['email']);
}

async function executeEnable(client, payload, { makerId, approverId, selfApproved, req }) {
  const { rows } = await client.query(
    `SELECT id, role, is_active, ${contactRead.project(['email'])} FROM users WHERE id = $1 AND role IN ('admin', 'super_admin')${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
    [payload.user_id]
  );
  if (!rows.length) fail('Admin account not found.', 'admin_account_request_target_missing', 404);
  if (rows[0].is_active) fail('Admin account is already enabled.', 'admin_account_request_target_state', 409);
  const target = contactRead.hydrate(rows[0], ['email']);
  await client.query(
    'UPDATE users SET is_active = true, updated_at = NOW() WHERE id = $1 AND is_active = false',
    [target.id]
  );
  await logAdminAction({
    client,
    adminId: approverId,
    action: 'admin_account_enabled',
    targetType: 'user',
    targetId: target.id,
    description: `Enabled ${target.role} account for ${target.email} (requested by ${makerId}${selfApproved ? '; self-approved: only one active super-admin' : ''}).`,
    before: { is_active: false, email: target.email },
    after: { is_active: true, requested_by: makerId, self_approved: selfApproved },
    req,
  });
  return target;
}

async function executeRestore(client, payload, { makerId, approverId, selfApproved, req }) {
  const { rows } = await client.query(
    `SELECT id, role, ${contactRead.encrypted ? '' : 'email, '}deleted_at, deletion_scheduled_at, deletion_type, deletion_finalized_at FROM users WHERE id::text = $1`,
    [String(payload.user_id)]
  );
  if (!rows.length) fail('User not found.', 'admin_account_request_target_missing', 404);
  const target = rows[0];
  if (!['admin', 'super_admin'].includes(target.role)) {
    fail('Restore approval only applies to admin accounts.', 'admin_account_request_invalid', 400);
  }
  if (target.deletion_finalized_at) {
    fail('This account has already been permanently deleted and cannot be restored.', 'admin_account_request_target_state', 409);
  }
  if (target.deletion_type === 'self') {
    fail('This account was self-deleted. Admin restoration is not permitted for self-deletes.', 'admin_account_request_target_state', 409);
  }
  if (!target.deleted_at && !target.deletion_scheduled_at) {
    fail('This account is not currently scheduled for deletion.', 'admin_account_request_target_state', 409);
  }
  if (target.deletion_scheduled_at && new Date() >= new Date(target.deletion_scheduled_at)) {
    fail('The 30-day recovery window has expired. This account has been permanently deleted and cannot be restored.', 'admin_account_request_target_state', 409);
  }
  // The reinstatement helper lives in the controller module; require it
  // lazily so the service stays decoupled from the controller.
  const { reinstateAfterPendingAdminDeletion } = require('../controllers/superAdminController');
  const restored = await reinstateAfterPendingAdminDeletion(target.id, client, { adminRestoreApproved: true });
  if (contactRead.encrypted) target.email = restored.email;
  await logAdminAction({
    client,
    adminId: approverId,
    action: 'user_restoration',
    targetType: 'user',
    targetId: target.id,
    description: `Restored account for ${target.email} (requested by ${makerId}${selfApproved ? '; self-approved: only one active super-admin' : ''})${payload.reason ? `. Reason: ${payload.reason}` : ''}.`,
    before: { deleted_at: target.deleted_at, deletion_scheduled_at: target.deletion_scheduled_at },
    after: { deleted_at: null, is_active: true, requested_by: makerId, self_approved: selfApproved },
    req,
  });
  return target;
}

async function executePromote(client, payload, { makerId, approverId, selfApproved, req }) {
  const { rows: before } = await client.query(`SELECT id, role, ${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [payload.user_id]);
  if (!before.length) fail('User not found.', 'admin_account_request_target_missing', 404);
  const target = contactRead.hydrate(before[0], ['email']);
  if (['admin', 'super_admin'].includes(target.role)) {
    fail('User is already an admin.', 'admin_account_request_target_state', 409);
  }
  const { rows: updated } = await client.query(
    'UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2 AND role = $3 RETURNING id',
    ['admin', target.id, target.role]
  );
  if (!updated.length) {
    fail('User role changed during update.', 'admin_account_request_target_state', 409);
  }
  await logAdminAction({
    client,
    adminId: approverId,
    action: 'user_role_changed',
    targetType: 'user',
    targetId: target.id,
    description: `Promoted ${target.email} to admin (requested by ${makerId}${selfApproved ? '; self-approved: only one active super-admin' : ''}).`,
    before: { role: target.role },
    after: { role: 'admin', requested_by: makerId, self_approved: selfApproved },
    req,
  });
  return target;
}

async function executePromoteToSuperAdmin(client, payload, { makerId, approverId, selfApproved, req }) {
  const { rows: before } = await client.query(`SELECT id, role, ${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [payload.user_id]);
  if (!before.length) fail('User not found.', 'admin_account_request_target_missing', 404);
  const target = contactRead.hydrate(before[0], ['email']);
  if (target.role === 'super_admin') {
    fail('User is already a super_admin.', 'admin_account_request_target_state', 409);
  }
  const { rows: updated } = await client.query(
    'UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2 AND role = $3 RETURNING id',
    ['super_admin', target.id, target.role]
  );
  if (!updated.length) {
    fail('User role changed during update.', 'admin_account_request_target_state', 409);
  }
  await logAdminAction({
    client,
    adminId: approverId,
    action: 'user_role_changed',
    targetType: 'user',
    targetId: target.id,
    description: `Promoted ${target.email} to super_admin (requested by ${makerId}${selfApproved ? '; self-approved: only one active super-admin' : ''}).`,
    before: { role: target.role },
    after: { role: 'super_admin', requested_by: makerId, self_approved: selfApproved },
    req,
  });
  return target;
}

async function assertNotLastActiveSuperAdmin(client, targetId) {
  // The last-active-super-admin lock is enforced at execution time, not
  // request time: the count may have changed while the request was pending.
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS n FROM users WHERE role = 'super_admin' AND is_active = TRUE AND id <> $1",
    [targetId]
  );
  if (rows[0].n === 0) {
    fail('Cannot disable or demote the last remaining active super_admin.', 'last_super_admin', 400);
  }
}

async function executeDisableSuperAdmin(client, payload, { makerId, approverId, selfApproved, req }) {
  const { rows } = await client.query(
    `SELECT id, role, ${contactRead.project(['email'])}, is_active FROM users WHERE id = $1 AND role = 'super_admin'${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
    [payload.user_id]
  );
  if (!rows.length) fail('Super-admin account not found.', 'admin_account_request_target_missing', 404);
  const target = contactRead.hydrate(rows[0], ['email']);
  if (!target.is_active) fail('Super-admin account is already disabled.', 'admin_account_request_target_state', 409);
  await assertNotLastActiveSuperAdmin(client, target.id);
  const { disableAdminAccountInTransaction } = require('./adminAccountLifecycle');
  await disableAdminAccountInTransaction(client, {
    userId: target.id,
    actorId: approverId,
    reason: payload.reason || null,
    req,
  });
  // The shared helper logs admin_account_disabled; approveRequest logs the
  // approval itself after the executor returns. No extra row here.
  return target;
}

async function executeDemoteSuperAdmin(client, payload, { makerId, approverId, selfApproved, req }) {
  const { rows: before } = await client.query(`SELECT id, role, ${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [payload.user_id]);
  if (!before.length) fail('User not found.', 'admin_account_request_target_missing', 404);
  const target = contactRead.hydrate(before[0], ['email']);
  if (target.role !== 'super_admin') {
    fail('Demote approval only applies to super-admin accounts.', 'admin_account_request_invalid', 400);
  }
  await assertNotLastActiveSuperAdmin(client, target.id);
  const { rows: updated } = await client.query(
    'UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2 AND role = $3 RETURNING id',
    [payload.role, target.id, 'super_admin']
  );
  if (!updated.length) {
    fail('User role changed during update.', 'admin_account_request_target_state', 409);
  }
  // A full demotion (to a non-admin role) runs the same grant-revocation
  // logic as a direct demotion; super_admin to admin keeps admin standing.
  const isFullDemotion = !['admin', 'super_admin'].includes(payload.role);
  if (isFullDemotion) {
    const { revokeGrantsOnDemotion } = require('./adminAccountLifecycle');
    const { revokedDirectGrants, revokedDelegations } = await revokeGrantsOnDemotion(client, target.id, approverId);
    if (revokedDirectGrants > 0 || revokedDelegations > 0) {
      await logAdminAction({
        client,
        adminId: approverId,
        action: 'admin_grants_revoked_on_role_demotion',
        targetType: 'user',
        targetId: target.id,
        description: `Role demoted from super_admin to ${payload.role}: revoked ${revokedDirectGrants} direct grant(s) and ${revokedDelegations} delegation(s) so they cannot resurrect on re-promotion.`,
        before: { role: 'super_admin' },
        after: { role: payload.role, revokedDirectGrants, revokedDelegations },
        req,
      });
    }
  }
  await logAdminAction({
    client,
    adminId: approverId,
    action: 'user_role_changed',
    targetType: 'user',
    targetId: target.id,
    description: `Demoted ${target.email} from super_admin to ${payload.role} (requested by ${makerId}${selfApproved ? '; self-approved: only one active super-admin' : ''}).`,
    before: { role: 'super_admin' },
    after: { role: payload.role, requested_by: makerId, self_approved: selfApproved },
    req,
  });
  return target;
}

const EXECUTORS = {
  create_admin_account: executeCreate,
  enable_admin_account: executeEnable,
  restore_admin_account: executeRestore,
  promote_to_admin: executePromote,
  promote_to_super_admin: executePromoteToSuperAdmin,
  disable_super_admin: executeDisableSuperAdmin,
  demote_super_admin: executeDemoteSuperAdmin,
};

// ─── Approve / reject / cancel / list ─────────────────────────────────

async function approveRequest({ requestId, approverId, freshAuth, req }) {
  const row = await withTransaction(pool, async (client) => {
    let pending = await getRequestForUpdate(client, requestId);
    if (!pending) fail('Admin account request not found.', 'admin_account_request_not_found', 404);
    pending = await expireIfStale(client, pending);
    if (pending.status === 'expired') {
      fail('This admin account request has expired. File a new request.', 'admin_account_request_expired', 410);
    }
    if (pending.status !== 'pending') {
      fail('This admin account request is no longer pending.', 'admin_account_request_not_pending', 409);
    }
    const { rows: approverRows } = await client.query(
      'SELECT id, role, is_active FROM users WHERE id = $1',
      [approverId]
    );
    if (!approverRows.length || approverRows[0].role !== 'super_admin' || !approverRows[0].is_active) {
      fail('Only an active super-admin can approve an admin account request.', 'admin_account_approval_forbidden', 403);
    }
    const isSelf = String(pending.requested_by) === String(approverId);
    let selfApproved = false;
    if (isSelf) {
      // ADMIN-A4 (Emile approved 2026-12-11): the lone-super-admin
      // exception. Self-approval is allowed only while exactly one
      // active super-admin exists (derived live here, so it snaps back
      // the moment a second super-admin joins) and only with a fresh
      // step-up proof, which the approve route consumes via
      // requireFreshAuth('admin_account_approve'); the service re-checks
      // its presence so no caller can bypass the route. With two or
      // more active super-admins, self-approval stays refused.
      const activeSuperAdmins = await countActiveSuperAdmins(client);
      if (activeSuperAdmins !== 1) {
        fail('A second super-admin must approve this request.', 'admin_account_second_approver_required', 403);
      }
      if (!freshAuth || !freshAuth.completedAt) {
        fail('Fresh step-up authentication is required to self-approve as the lone super-admin.', 'admin_account_self_approval_stepup_required', 401);
      }
      selfApproved = true;
    }
    const { rows: breakGlassRows } = await client.query(
      `SELECT id, sealed_by, unlocked_by FROM admin_account_request_break_glass WHERE request_id = $1 LIMIT 1`,
      [pending.id]
    );
    const breakGlass = breakGlassRows[0];
    if (breakGlass && !breakGlass.unlocked_by) {
      fail('This request is sealed for break-glass and must be unlocked by a distinct super-admin first.', 'admin_account_break_glass_sealed', 403);
    }
    if (breakGlass?.unlocked_by && String(breakGlass.unlocked_by) === String(approverId)) {
      fail('The break-glass unlocker cannot also approve this request.', 'admin_account_break_glass_unlocker_may_not_approve', 403);
    }
    const executor = EXECUTORS[pending.action_type];
    const result = await executor(client, pending.payload, {
      makerId: pending.requested_by,
      approverId,
      selfApproved,
      req,
    });
    const { rows } = await client.query(
      `UPDATE admin_account_requests
          SET status = 'approved', decided_by = $2, decided_at = NOW(),
              self_approved = $3, executed_at = NOW(), result_user_id = $4
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [pending.id, approverId, selfApproved, result.id || null]
    );
    if (!rows.length) {
      fail('This admin account request is no longer pending.', 'admin_account_request_not_pending', 409);
    }
    await logAdminAction({
      client,
      adminId: approverId,
      action: 'admin_account_request_approved',
      targetType: 'admin_account_request',
      targetId: pending.id,
      description: `Approved ${pending.action_type}${selfApproved ? ' (self-approved: only one active super-admin)' : ''}.`,
      before: { status: 'pending', requested_by: pending.requested_by },
      after: {
        status: 'approved',
        self_approved: selfApproved,
        result_user_id: result.id || null,
        fresh_auth_at: freshAuth?.completedAt || null,
      },
      req,
    });
    return rows[0];
  }, 'admin_account_request_approve');
  // Email-audit batch notifications addition (D-1028): every other active
  // super-admin is notified (in-app + email) of the lifecycle change. The
  // notify call runs after the transaction commits and is best-effort, so
  // a delivery failure can never roll back the approval.
  const decided = serialize(row);
  if (decided.action_type === 'disable_super_admin' && decided.result_user_id) {
    // The socket broadcast must happen after the transaction commits, so a
    // live session is force-logged-out exactly once the disable is durable.
    try {
      const socketService = require('./socketService');
      socketService.broadcastToUser(decided.result_user_id, 'force_logout', { reason: 'account_disabled' });
    } catch (err) {
      const logger = require('../utils/logger');
      logger.warn('admin_account_request disable force_logout broadcast failed', { err: err.message });
    }
  }
  if (decided.result_user_id) {
    const { notifyForApprovedRequest } = require('./superAdminLifecycleNotifications');
    const extra = decided.action_type === 'demote_super_admin'
      ? { fromRole: 'super_admin', toRole: row.payload?.role || null }
      : undefined;
    await notifyForApprovedRequest({
      actionType: decided.action_type,
      targetUserId: decided.result_user_id,
      actorId: approverId,
      extra,
    });
  }
  return decided;
}

async function rejectRequest({ requestId, approverId, reason, req }) {
  if (!reason || typeof reason !== 'string' || reason.trim().length < 1 || reason.trim().length > 500) {
    fail('A rejection reason of 1-500 characters is required.', 'admin_account_request_invalid', 400);
  }
  const row = await withTransaction(pool, async (client) => {
    let pending = await getRequestForUpdate(client, requestId);
    if (!pending) fail('Admin account request not found.', 'admin_account_request_not_found', 404);
    pending = await expireIfStale(client, pending);
    if (pending.status === 'expired') {
      fail('This admin account request has expired.', 'admin_account_request_expired', 410);
    }
    if (pending.status !== 'pending') {
      fail('This admin account request is no longer pending.', 'admin_account_request_not_pending', 409);
    }
    if (String(pending.requested_by) === String(approverId)) {
      fail('The requester cannot reject their own request; cancel it instead.', 'admin_account_reject_forbidden', 403);
    }
    const { rows: approverRows } = await client.query(
      'SELECT id, role, is_active FROM users WHERE id = $1',
      [approverId]
    );
    if (!approverRows.length || approverRows[0].role !== 'super_admin' || !approverRows[0].is_active) {
      fail('Only an active super-admin can reject an admin account request.', 'admin_account_approval_forbidden', 403);
    }
    const { rows } = await client.query(
      `UPDATE admin_account_requests
          SET status = 'rejected', decided_by = $2, decided_at = NOW(), reject_reason = $3
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [pending.id, approverId, reason.trim()]
    );
    if (!rows.length) {
      fail('This admin account request is no longer pending.', 'admin_account_request_not_pending', 409);
    }
    await logAdminAction({
      client,
      adminId: approverId,
      action: 'admin_account_request_rejected',
      targetType: 'admin_account_request',
      targetId: pending.id,
      description: `Rejected ${pending.action_type}: ${reason.trim()}`,
      before: { status: 'pending', requested_by: pending.requested_by },
      after: { status: 'rejected', reject_reason: reason.trim() },
      req,
    });
    return rows[0];
  }, 'admin_account_request_reject');
  return serialize(row);
}

async function cancelRequest({ requestId, requesterId, req }) {
  const row = await withTransaction(pool, async (client) => {
    let pending = await getRequestForUpdate(client, requestId);
    if (!pending) fail('Admin account request not found.', 'admin_account_request_not_found', 404);
    pending = await expireIfStale(client, pending);
    if (pending.status !== 'pending') {
      fail('This admin account request is no longer pending.', 'admin_account_request_not_pending', 409);
    }
    if (String(pending.requested_by) !== String(requesterId)) {
      fail('Only the requester can cancel this request.', 'admin_account_cancel_forbidden', 403);
    }
    const { rows } = await client.query(
      `UPDATE admin_account_requests
          SET status = 'cancelled', decided_by = $2, decided_at = NOW()
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [pending.id, requesterId]
    );
    if (!rows.length) {
      fail('This admin account request is no longer pending.', 'admin_account_request_not_pending', 409);
    }
    await logAdminAction({
      client,
      adminId: requesterId,
      action: 'admin_account_request_cancelled',
      targetType: 'admin_account_request',
      targetId: pending.id,
      description: `Cancelled ${pending.action_type}.`,
      before: { status: 'pending' },
      after: { status: 'cancelled' },
      req,
    });
    return rows[0];
  }, 'admin_account_request_cancel');
  return serialize(row);
}

const ADMIN_REQUEST_CONTACTS = [{ alias: 'req', prefix: 'requester', fields: { email: 'requested_by_email' }, deleted: 'null' }, { alias: 'dec', prefix: 'decider', fields: { email: 'decided_by_email' }, deleted: 'null' }];

async function listRequests({ limit = 50 } = {}) {
  const capped = Math.max(1, Math.min(parseInt(limit, 10) || 50, 100));
  const { rows } = await pool.query(
    `SELECT r.*,
            ${contactRead.projectJoined(ADMIN_REQUEST_CONTACTS)}
       FROM admin_account_requests r
       JOIN users req ON req.id = r.requested_by
       LEFT JOIN users dec ON dec.id = r.decided_by
      ORDER BY (r.status = 'pending') DESC, r.requested_at DESC
      LIMIT $1`,
    [capped]
  );
  const superAdminCount = await countActiveSuperAdmins(pool);
  return { requests: rows.map(row => serialize(contactRead.hydrateJoined(row, ADMIN_REQUEST_CONTACTS))), active_super_admin_count: superAdminCount };
}

async function hashTemporaryPassword(temporaryPassword) {
  return bcrypt.hash(temporaryPassword, 12);
}

async function sealBreakGlass({ requestId, sealedBy, reason, req }) {
  const row = await withTransaction(pool, async (client) => {
    const pending = await getRequestForUpdate(client, requestId);
    if (!pending) fail('Admin account request not found.', 'admin_account_request_not_found', 404);
    if (pending.status !== 'pending') {
      fail('Only a pending request can be sealed.', 'admin_account_request_not_pending', 409);
    }
    if (String(pending.requested_by) !== String(sealedBy)) {
      fail('Only the request maker can seal break-glass.', 'admin_account_break_glass_maker_only', 403);
    }
    const normalizedReason = String(reason || '').trim();
    if (normalizedReason.length < 10) {
      fail('A detailed break-glass reason is required.', 'admin_account_break_glass_reason_required', 400);
    }
    const { rows } = await client.query(
      `INSERT INTO admin_account_request_break_glass (request_id, sealed_by, seal_reason)
       VALUES ($1, $2, $3)
       ON CONFLICT (request_id) DO UPDATE
          SET sealed_by = EXCLUDED.sealed_by, sealed_at = NOW(), seal_reason = EXCLUDED.seal_reason,
              unlocked_by = NULL, unlocked_at = NULL, unlock_reason = NULL
       RETURNING *`,
      [pending.id, sealedBy, normalizedReason.slice(0, 2000)]
    );
    await logAdminAction({
      client,
      adminId: sealedBy,
      action: 'admin_account_break_glass_sealed',
      targetType: 'admin_account_request',
      targetId: pending.id,
      description: `Break-glass sealed: ${normalizedReason.slice(0, 240)}`,
      before: { status: 'pending' },
      after: { break_glass_id: rows[0].id, sealed_by: sealedBy },
      req,
    });
    return rows[0];
  }, 'admin_account_break_glass_seal');
  const { notifySuperAdminsOfBreakGlass } = require('./superAdminLifecycleNotifications');
  await notifySuperAdminsOfBreakGlass({ kind: 'sealed', requestId, sealedBy: row.sealed_by }).catch(() => {});
  return row;
}

async function unlockBreakGlass({ requestId, unlockedBy, reason, req }) {
  const row = await withTransaction(pool, async (client) => {
    const pending = await getRequestForUpdate(client, requestId);
    if (!pending) fail('Admin account request not found.', 'admin_account_request_not_found', 404);
    if (pending.status !== 'pending') {
      fail('Only a pending request can be unlocked.', 'admin_account_request_not_pending', 409);
    }
    const { rows: sealRows } = await client.query(
      `SELECT * FROM admin_account_request_break_glass WHERE request_id = $1 FOR UPDATE`,
      [pending.id]
    );
    const seal = sealRows[0];
    if (!seal) fail('No break-glass seal exists for this request.', 'admin_account_break_glass_not_sealed', 404);
    if (seal.unlocked_at) {
      return seal;
    }
    if (String(seal.sealed_by) === String(unlockedBy)) {
      fail('A distinct super-admin must unlock break-glass.', 'admin_account_break_glass_second_person_required', 403);
    }
    if (String(pending.requested_by) === String(unlockedBy)) {
      fail('The request maker cannot unlock their own break-glass seal.', 'admin_account_break_glass_maker_cannot_unlock', 403);
    }
    const normalizedReason = String(reason || '').trim();
    if (normalizedReason.length < 10) {
      fail('A detailed unlock reason is required.', 'admin_account_break_glass_reason_required', 400);
    }
    const { rows } = await client.query(
      `UPDATE admin_account_request_break_glass
          SET unlocked_by = $2, unlocked_at = NOW(), unlock_reason = $3, alert_sent_at = COALESCE(alert_sent_at, NOW())
        WHERE request_id = $1
        RETURNING *`,
      [pending.id, unlockedBy, normalizedReason.slice(0, 2000)]
    );
    await logAdminAction({
      client,
      adminId: unlockedBy,
      action: 'admin_account_break_glass_unlocked',
      targetType: 'admin_account_request',
      targetId: pending.id,
      description: `Break-glass unlocked: ${normalizedReason.slice(0, 240)}`,
      before: { sealed_by: seal.sealed_by },
      after: { unlocked_by: unlockedBy, break_glass: { admin_id: unlockedBy } },
      req,
    });
    return rows[0];
  }, 'admin_account_break_glass_unlock');
  const { notifySuperAdminsOfBreakGlass } = require('./superAdminLifecycleNotifications');
  await notifySuperAdminsOfBreakGlass({ kind: 'unlocked', requestId, unlockedBy: row.unlocked_by }).catch(() => {});
  return row;
}

module.exports = {
  ACTION_TYPES,
  REQUEST_TTL_DAYS,
  serialize,
  countActiveSuperAdmins,
  createRequest,
  approveRequest,
  rejectRequest,
  cancelRequest,
  listRequests,
  hashTemporaryPassword,
  sealBreakGlass,
  unlockBreakGlass,
};
