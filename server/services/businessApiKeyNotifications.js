'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const notificationService = require('./notificationService');

// Group 19 slice 4 (G19-A15, D-1376): tell the business owner their
// API key was regenerated. Best-effort and never throws: a
// notification failure must not undo or fail the rotation. The
// idempotency key binds the send to one regeneration (business +
// regenerated_at), so a retry dedupes instead of notifying twice.
// The literal `type:` keeps the notification catalog sync test
// (notificationsPrefsToggles) able to see this send site.
async function notifyBusinessApiKeyRegenerated({ businessId, regeneratedAt, db = pool }) {
  try {
    if (!businessId) return { sent: false, reason: 'no_business' };
    const { rows: [business] } = await db.query(
      'SELECT user_id FROM businesses WHERE id = $1',
      [businessId],
    );
    const ownerId = business?.user_id;
    if (!ownerId) return { sent: false, reason: 'no_owner' };
    const at = regeneratedAt instanceof Date ? regeneratedAt : new Date(regeneratedAt || Date.now());
    await notificationService.sendNotification({
      userId: ownerId,
      type: 'business_api_key_regenerated',
      title: '',
      body: '',
      data: { businessId: String(businessId) },
      action_url: `/business/${businessId}/workspace`,
      idempotencyKey: `business-api-key-regenerated:${businessId}:${at.toISOString()}`,
    });
    return { sent: true };
  } catch (error) {
    logger.warn('business api key regeneration notice failed', { businessId, error: error.message });
    return { sent: false, reason: 'error' };
  }
}

module.exports = { notifyBusinessApiKeyRegenerated };
