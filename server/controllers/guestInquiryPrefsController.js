'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { translatePrefsRow, validateTranslatePatch, saveTranslatePrefs } = require('./messageDisplayPrefsController');
const { NOTIFICATION_LEVELS } = require('../services/msgNotifyService');
const svc = require('../services/guestInquiryPrefs');

function validateId(req, res) {
  if (!svc.UUID_PATTERN.test(String(req.params.id || ''))) {
    res.status(400).json({ error: 'Invalid guest inquiry ID' });
    return false;
  }
  return true;
}

function errors(handler) {
  return async (req, res) => {
    if (!validateId(req, res)) return;
    try {
      return await handler(req, res);
    } catch (err) {
      logger.error('Guest inquiry preference request failed', { message: err.message });
      return res.status(500).json({ error: 'Failed to access guest inquiry preferences' });
    }
  };
}

function denied(res) {
  return res.status(403).json({ error: 'Access denied' });
}

const getTranslatePrefs = errors(async (req, res) => {
  const row = await svc.getGuestViewerPrefs(pool, req.user.id, req.params.id);
  return row ? res.json({ prefs: translatePrefsRow(row) }) : denied(res);
});

const patchTranslatePrefs = errors(async (req, res) => {
  const patch = validateTranslatePatch(req.body, res);
  if (!patch) return;
  const row = await withTransaction(pool, async client => {
    if (!await svc.getGuestViewerPrefs(client, req.user.id, req.params.id, { lock: true })) return null;
    return saveTranslatePrefs(client, 'guest', req.user.id, req.params.id, patch);
  }, 'guest_translate_prefs');
  return row ? res.json({ prefs: translatePrefsRow(row) }) : denied(res);
});

const getNotificationPrefs = errors(async (req, res) => {
  const row = await svc.getGuestViewerPrefs(pool, req.user.id, req.params.id);
  return row ? res.json(svc.notificationPrefsRow(row)) : denied(res);
});

const patchNotificationPrefs = errors(async (req, res) => {
  const { level, email_digest } = req.body || {};
  if ((level !== undefined && !NOTIFICATION_LEVELS.has(level)) ||
      (email_digest !== undefined && typeof email_digest !== 'boolean')) {
    return res.status(400).json({ error: 'Invalid notification preference' });
  }
  const row = await withTransaction(pool, async client => {
    if (!(await svc.getGuestViewerPrefs(client, req.user.id, req.params.id, { lock: true }))) return null;
    return svc.updateGuestNotificationPrefs(client, req.user.id, req.params.id, { level, email_digest });
  }, 'guest_notify_prefs');
  return row ? res.json(svc.notificationPrefsRow(row)) : denied(res);
});

module.exports = { getTranslatePrefs, patchTranslatePrefs, getNotificationPrefs, patchNotificationPrefs };
