'use strict';

// G18-B8 (D-1957): an ordinary admin permission grant create/revoke tells
// the affected admin, in-app and by email, following the super-admin
// lifecycle notice model (superAdminLifecycleNotifications). Delivery
// rides notificationService.sendNotification (in-app + email by default)
// and is best-effort: it runs after the grant change commits and a failure
// here must never fail or roll back the grant change itself.
const logger = require('../utils/logger');

const ADMIN_HOME_URL = '/admin';

function permissionList(permissions) {
  const list = Array.isArray(permissions) ? permissions.filter(Boolean) : [];
  return list.length ? list.join(', ') : 'admin permissions';
}

// event: 'created' | 'revoked'
async function notifyGrantChange({ event, granteeId, grantId, permissions, expiresAt, actorId }) {
  try {
    if (!granteeId || !['created', 'revoked'].includes(event)) {
      return { notified: 0, reason: 'invalid_event' };
    }
    // Lazy: notificationService is heavy and only needed on this path.
    const { sendNotification } = require('./notificationService');
    const revoked = event === 'revoked';
    const expiry = expiresAt ? new Date(expiresAt) : null;
    const expiryText = expiry && !Number.isNaN(expiry.getTime())
      ? ` It expires on ${expiry.toISOString().slice(0, 10)}.`
      : '';
    await sendNotification({
      userId: granteeId,
      type: revoked ? 'admin_permission_grant_revoked' : 'admin_permission_grant_created',
      title: revoked ? 'Admin permission grant revoked' : 'Admin permission grant added',
      body: revoked
        ? `Your admin permission grant (${permissionList(permissions)}) was revoked. If you did not expect this, contact a super admin.`
        : `You were granted admin permissions: ${permissionList(permissions)}.${expiryText} If you did not expect this, contact a super admin.`,
      data: {
        event,
        grantId: grantId || null,
        permissions: Array.isArray(permissions) ? permissions : [],
        expiresAt: expiry && !Number.isNaN(expiry.getTime()) ? expiry.toISOString() : null,
        actorId: actorId || null,
      },
      action_url: ADMIN_HOME_URL,
    });
    return { notified: 1 };
  } catch (err) {
    logger.warn('admin permission grant notification failed', { err, event, granteeId, grantId });
    return { notified: 0, reason: 'failed' };
  }
}

module.exports = { notifyGrantChange, ADMIN_HOME_URL };
