'use strict';

// Email-audit batch, notifications addition (D-1028; approved by Emile
// 2026-11-30 ~21:09 EST): whenever a super-admin is created, an account
// is promoted to admin/super-admin, demoted, or disabled/enabled, every
// OTHER active super-admin is notified in-app AND by email. The actor is
// never notified of their own action.
//
// Delivery rides notificationService.sendNotification, which delivers
// in-app and email (Resend) by default. Delivery is best-effort: a
// notification failure must never roll back or fail the lifecycle change
// itself, so every send is contained here and failures are logged.
const { userContactRead: contactRead } = require('../security/userContactRead');
const db = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');

const TYPE = 'super_admin_lifecycle';
const ADMIN_ACCOUNTS_URL = '/admin/super/admin-accounts';

const COPY = {
  super_admin_created: (target, actor) => ({
    title: 'New super admin created',
    body: `${target.email} was created as a super admin by ${actor}.`,
  }),
  admin_created: (target, actor) => ({
    title: 'New admin created',
    body: `${target.email} was created as an admin by ${actor}.`,
  }),
  promoted_to_admin: (target, actor) => ({
    title: 'Account promoted to admin',
    body: `${target.email} was promoted to admin by ${actor}.`,
  }),
  promoted_to_super_admin: (target, actor) => ({
    title: 'Account promoted to super admin',
    body: `${target.email} was promoted to super admin by ${actor}.`,
  }),
  demoted: (target, actor, extra) => ({
    title: 'Admin demoted',
    body: `${target.email} was demoted from ${extra.fromRole} to ${extra.toRole} by ${actor}.`,
  }),
  admin_disabled: (target, actor) => ({
    title: 'Admin account disabled',
    body: `${target.email} (${target.role}) was disabled by ${actor}.`,
  }),
  admin_enabled: (target, actor) => ({
    title: 'Admin account enabled',
    body: `${target.email} (${target.role}) was enabled by ${actor}.`,
  }),
  admin_restored: (target, actor) => ({
    title: 'Admin account restored',
    body: `${target.email} (${target.role}) was restored by ${actor}.`,
  }),
};

// Map an approved A2 admin-account request to its lifecycle event. The
// target's current role decides the create variant: a super-admin creation
// notifies as such, an admin creation as an admin creation.
function eventForApprovedRequest(actionType, targetRole) {
  switch (actionType) {
    case 'create_admin_account':
      return targetRole === 'super_admin' ? 'super_admin_created' : 'admin_created';
    case 'promote_to_admin':
      return 'promoted_to_admin';
    case 'promote_to_super_admin':
      return 'promoted_to_super_admin';
    case 'enable_admin_account':
      return 'admin_enabled';
    case 'restore_admin_account':
      return 'admin_restored';
    case 'disable_super_admin':
      return 'admin_disabled';
    case 'demote_super_admin':
      return 'demoted';
    default:
      return null;
  }
}

async function notifyOtherSuperAdmins({ event, targetUserId, actorId, extra = {} }) {
  try {
    if (!COPY[event]) return { notified: 0, reason: 'unknown_event' };
    const { rows: targetRows } = await db.query(
      `SELECT id, ${contactRead.project(['email'])}, role FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
      [targetUserId],
    );
    if (!targetRows.length) return { notified: 0, reason: 'target_missing' };
    const target = contactRead.hydrate(targetRows[0], ['email']);
    const { rows: actorRows } = await db.query(`SELECT ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [actorId]);
    const actor = contactRead.hydrate(actorRows[0], ['email'])?.email || 'a super admin';
    const { rows: recipients } = await db.query(
      `SELECT id FROM users
        WHERE role = 'super_admin' AND is_active = TRUE AND id <> $1`,
      [actorId],
    );
    const copy = COPY[event](target, actor, extra);
    let notified = 0;
    for (const { id } of recipients) {
      try {
        await sendNotification({
          userId: id,
          type: TYPE,
          title: copy.title,
          body: copy.body,
          data: {
            event,
            targetUserId: target.id,
            targetEmail: target.email,
            targetRole: target.role,
            actorId,
            ...extra,
          },
          action_url: ADMIN_ACCOUNTS_URL,
        });
        notified += 1;
      } catch (err) {
        logger.warn('super_admin_lifecycle notification failed for one recipient', {
          err, recipientId: id, event,
        });
      }
    }
    return { notified, recipients: recipients.length };
  } catch (err) {
    logger.warn('super_admin_lifecycle notification failed', { err, event, targetUserId });
    return { notified: 0, reason: 'failed' };
  }
}

// Notify for an approved A2 admin-account request. Call after the approval
// transaction commits; the target role is read fresh so the create variant
// matches the account that was actually created. `extra` carries the
// from/to roles for demotions, whose copy needs them.
async function notifyForApprovedRequest({ actionType, targetUserId, actorId, extra = {} }) {
  const { rows } = await db.query('SELECT role FROM users WHERE id = $1', [targetUserId]);
  if (!rows.length) return { notified: 0, reason: 'target_missing' };
  const event = eventForApprovedRequest(actionType, rows[0].role);
  if (!event) return { notified: 0, reason: 'unknown_action' };
  return notifyOtherSuperAdmins({ event, targetUserId, actorId, extra });
}

async function notifySuperAdminsOfBreakGlass({ kind, requestId, sealedBy, unlockedBy }) {
  const actorId = unlockedBy || sealedBy;
  const copy = kind === 'unlocked'
    ? { title: 'Admin break-glass unlocked', body: `Request ${requestId} was unlocked by a second super-admin.` }
    : { title: 'Admin break-glass sealed', body: `Request ${requestId} was sealed for emergency bootstrap.` };
  try {
    const { rows } = await db.query(
      `SELECT id FROM users WHERE role = 'super_admin' AND is_active = TRUE AND id <> $1::uuid`,
      [actorId]
    );
    for (const { id } of rows) {
      await sendNotification({
        userId: id,
        type: TYPE,
        title: copy.title,
        body: copy.body,
        action_url: ADMIN_ACCOUNTS_URL,
        data: { event: `break_glass_${kind}`, break_glass: kind, request_id: requestId },
      });
    }
    return { notified: rows.length };
  } catch (err) {
    logger.warn('admin_account_break_glass notification failed', { err, kind, requestId });
    return { notified: 0, reason: 'failed' };
  }
}

const PENDING_ACTION_LABELS = {
  create_admin_account: 'creation of an admin account',
  enable_admin_account: 'enabling of an admin account',
  restore_admin_account: 'restoration of an admin account',
  promote_to_admin: 'promotion to admin',
  promote_to_super_admin: 'promotion to super admin',
  disable_super_admin: 'disabling of a super admin',
  demote_super_admin: 'demotion of a super admin',
};

// ADMIN-A5 (D-1970): approvers learn a request is pending instead of
// discovering it only by opening Admin Accounts (requests expire in 7
// days). Every OTHER active super-admin is notified in-app and by email,
// including the target when the target is a super-admin: a disable or
// demote request about you is exactly what you should hear about. The
// summary is built from the action type and a target label only; the
// request payload (which for creates carries password_hash) is never
// passed in or forwarded. Best-effort like every lifecycle notice.
async function notifySuperAdminsOfPendingRequest({
  requestId, actionType, requestedBy, targetEmail = null, targetUserId = null, targetRole = null,
}) {
  try {
    const { rows: actorRows } = await db.query(`SELECT ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [requestedBy]);
    const actor = contactRead.hydrate(actorRows[0], ['email'])?.email || 'A super admin';
    let label = targetEmail;
    if (!label && targetUserId) {
      const { rows } = await db.query(`SELECT ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['email'])}, role FROM users WHERE id::text = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [String(targetUserId)]);
      label = contactRead.hydrate(rows[0], ['email'])?.email || 'an admin account';
    }
    if (!label) label = 'an admin account';
    const action = PENDING_ACTION_LABELS[actionType] || 'an admin account change';
    const roleNote = targetRole ? ` (${targetRole})` : '';
    const { rows: recipients } = await db.query(
      `SELECT id FROM users
        WHERE role = 'super_admin' AND is_active = TRUE AND id <> $1`,
      [requestedBy],
    );
    let notified = 0;
    for (const { id } of recipients) {
      try {
        await sendNotification({
          userId: id,
          type: TYPE,
          title: 'Admin account request pending approval',
          body: `${actor} requested ${action} for ${label}${roleNote}. A second super-admin must approve it before it expires.`,
          data: {
            event: 'admin_account_request_pending',
            requestId,
            actionType,
            actorId: requestedBy,
          },
          action_url: ADMIN_ACCOUNTS_URL,
        });
        notified += 1;
      } catch (err) {
        logger.warn('admin_account_request_pending notification failed for one recipient', {
          err, recipientId: id, requestId,
        });
      }
    }
    return { notified, recipients: recipients.length };
  } catch (err) {
    logger.warn('admin_account_request_pending notification failed', { err, requestId });
    return { notified: 0, reason: 'failed' };
  }
}

module.exports = {
  TYPE,
  notifyOtherSuperAdmins,
  notifyForApprovedRequest,
  eventForApprovedRequest,
  notifySuperAdminsOfBreakGlass,
  notifySuperAdminsOfPendingRequest,
};
