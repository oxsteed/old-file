'use strict';

const logger = require('../utils/logger');
const clinicService = require('../services/clinicService');
const reminders = require('../services/clinicReminderService');

function handle(res, promise, status = 200) {
  res.set('Cache-Control', 'private, no-store');
  return promise
    .then((data) => res.status(status).json(data))
    .catch((err) => {
      if (err instanceof clinicService.ClinicError) {
        return res.status(err.status).json({ error: err.message });
      }
      // Avoid database error details or decrypted content in logs.
      logger.error('Clinic reminder request failed');
      return res.status(500).json({ error: 'Clinic reminder request failed' });
    });
}

function requireUser(req, res) {
  if (!req.user?.id) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  return req.user.id;
}

exports.createReminder = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    reminders.createReminder(req.params.clinicId, userId, req.body || {}), 201);
};

exports.listDue = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, reminders.listDueReminders(req.params.clinicId, userId, {
    days: req.query.days,
  }));
};

exports.listForPatient = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, reminders.listPatientReminders(
    req.params.clinicId, userId, req.params.patientId));
};

exports.markSent = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, reminders.markReminderSent(
    req.params.clinicId, userId, req.params.reminderId, req.body || {}));
};

exports.markDone = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, reminders.markReminderDone(
    req.params.clinicId, userId, req.params.reminderId));
};

exports.cancel = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, reminders.cancelReminder(
    req.params.clinicId, userId, req.params.reminderId));
};
