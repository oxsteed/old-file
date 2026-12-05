'use strict';

// Group 16 Slice 8j (846-850): Close access — learner data download
// (847), training record correction (849), program exit plan (850).
//
// Owner-scoped throughout: a correction or exit that belongs to
// someone else (or does not exist) is the same 404 as a missing one.
// Admin correction review lives on the /admin routes
// (moderate_content, like the assessment appeals). No money moves
// anywhere in this slice: downloads, corrections, and exits are free.

const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const closeAccess = require('../services/learnerCloseAccess');
const { sendNotification } = require('../services/notificationService');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function idParam(req, name) {
  const raw = String(req.params[name] || '');
  if (!UUID_RE.test(raw)) return null;
  return raw;
}

function cleanText(value, max, required) {
  if (value === undefined || value === null || value === '') return required ? false : null;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 1 && text.length <= max ? text : false;
}

function fail(res, next, err, message, code) {
  if (err instanceof AppError) return next(err);
  logger.error(message, { error: err });
  return next(new AppError(message, 500, code));
}

module.exports = {
  downloadLearnerData,
  requestCorrection,
  listMyCorrections,
  withdrawCorrection,
  listCorrectionsAdmin,
  decideCorrection,
  requestProgramExit,
  listMyExits,
  getExit,
};

// ── 847: Learner data download ────────────────────────────────────────
// D-996: the download is a JSON file of the learner's own Learn data,
// generated on demand. No stored copy; link tokens are never
// included (metadata only). The route carries its own tight bucket
// (10 downloads per hour per account) because the export fans out
// across the learner's whole record.

async function downloadLearnerData(req, res, next) {
  try {
    const download = await closeAccess.buildLearnerDataDownload(req.user.id);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="oxsteed-learning-data-${stamp}.json"`);
    return res.json(download);
  } catch (err) {
    return fail(res, next, err, 'Failed to build learning data download', 'learner_data_download_failed');
  }
}

// ── 849: Training record correction ────────────────────────────────────
// D-998: a correction is a learner request to void a guide completion
// recorded in error. One open request per (learner, guide); an admin
// decides it. The learner can withdraw an open request.

async function requestCorrection(req, res, next) {
  const guideId = typeof req.body?.guide_id === 'string' ? req.body.guide_id.trim() : '';
  if (guideId.length < 1 || guideId.length > 100) {
    return validationFailed(res, 'guide_id must be 1-100 characters');
  }
  const reason = cleanText(req.body?.reason, 500, true);
  if (reason === false) {
    return validationFailed(res, 'reason must be 1-500 characters');
  }
  try {
    const correction = await closeAccess.requestCorrection(req.user.id, guideId, reason);
    return res.status(201).json({ correction });
  } catch (err) {
    return fail(res, next, err, 'Failed to request a training record correction', 'training_correction_failed');
  }
}

async function listMyCorrections(req, res, next) {
  try {
    const corrections = await closeAccess.listMyCorrections(req.user.id);
    return res.json({ corrections });
  } catch (err) {
    return fail(res, next, err, 'Failed to list training record corrections', 'training_corrections_failed');
  }
}

async function withdrawCorrection(req, res, next) {
  const correctionId = idParam(req, 'id');
  if (correctionId === null) return next(notFound('Correction request not found', 'correction_not_found'));
  try {
    const correction = await closeAccess.withdrawCorrection(req.user.id, correctionId);
    return res.json({ correction });
  } catch (err) {
    return fail(res, next, err, 'Failed to withdraw a training record correction', 'training_correction_failed');
  }
}

async function listCorrectionsAdmin(req, res, next) {
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  if (status && !['open', 'approved', 'rejected', 'withdrawn'].includes(status)) {
    return validationFailed(res, 'status must be open, approved, rejected, or withdrawn');
  }
  try {
    const corrections = await closeAccess.listCorrectionsAdmin(status || null);
    return res.json({ corrections });
  } catch (err) {
    return fail(res, next, err, 'Failed to list training record corrections', 'training_corrections_failed');
  }
}

async function decideCorrection(req, res, next) {
  const correctionId = idParam(req, 'id');
  if (correctionId === null) return next(notFound('Correction request not found', 'correction_not_found'));
  const decision = req.body?.decision === 'approved' ? 'approved'
    : req.body?.decision === 'rejected' ? 'rejected' : null;
  if (!decision) {
    return validationFailed(res, 'decision must be approved or rejected');
  }
  // A rejection must say why; an approval may carry a note.
  const note = cleanText(req.body?.note, 500, decision === 'rejected');
  if (note === false) {
    return validationFailed(res, 'note must be 1-500 characters');
  }
  const client = await closeAccess.pool.connect();
  try {
    await client.query('BEGIN');
    const correction = await closeAccess.decideCorrection(client, correctionId, req.user.id, decision, note);
    await client.query('COMMIT');
    return res.json({ correction });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return fail(res, next, err, 'Failed to decide a training record correction', 'training_correction_failed');
  } finally {
    client.release();
  }
}

// ── 850: Program exit plan ────────────────────────────────────────────
// D-999: an exit is a stored plan. The enrollment moves to exited,
// active cohort enrollments in that program's cohorts are withdrawn,
// and the current program goal is archived, all in one transaction.
// The learner's completions, receipts, verified skills, portfolio,
// and assessments are kept.

async function requestProgramExit(req, res, next) {
  const slug = String(req.params.slug || '').slice(0, 80);
  if (!slug) return next(notFound('Program not found', 'program_not_found'));
  const reason = cleanText(req.body?.reason, 500, true);
  if (reason === false) {
    return validationFailed(res, 'reason must be 1-500 characters');
  }
  const client = await closeAccess.pool.connect();
  try {
    await client.query('BEGIN');
    const exit = await closeAccess.requestProgramExit(client, req.user.id, slug, reason);
    await client.query('COMMIT');
    // D-1296 (19): notify after the commit, best-effort. A failed send
    // never rolls back a completed exit. Mentors learn their sessions
    // were cancelled and their access revoked; assessors of open
    // assessments learn the learner left so they can decide or withdraw.
    const notices = exit.notices || { mentorIds: [], assessorIds: [] };
    for (const mentorId of notices.mentorIds || []) {
      try {
        await sendNotification({
          userId: mentorId,
          type: 'learn_program_exit_mentor',
          data: { learner_id: req.user.id, exit_id: exit.id },
          action_url: '/learn',
          idempotencyKey: `learn-program-exit-mentor:${exit.id}:${mentorId}`,
        });
      } catch (notifyErr) {
        logger.warn('Program exit mentor notice failed (non-fatal)', { error: notifyErr.message });
      }
    }
    for (const assessorId of notices.assessorIds || []) {
      try {
        await sendNotification({
          userId: assessorId,
          type: 'learn_program_exit_assessor',
          data: { learner_id: req.user.id, exit_id: exit.id },
          action_url: '/learn',
          idempotencyKey: `learn-program-exit-assessor:${exit.id}:${assessorId}`,
        });
      } catch (notifyErr) {
        logger.warn('Program exit assessor notice failed (non-fatal)', { error: notifyErr.message });
      }
    }
    return res.status(201).json({ exit });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return fail(res, next, err, 'Failed to exit the program', 'program_exit_failed');
  } finally {
    client.release();
  }
}

async function listMyExits(req, res, next) {
  try {
    const exits = await closeAccess.listMyExits(req.user.id);
    return res.json({ exits });
  } catch (err) {
    return fail(res, next, err, 'Failed to list program exits', 'program_exits_failed');
  }
}

async function getExit(req, res, next) {
  const exitId = idParam(req, 'id');
  if (exitId === null) return next(notFound('Program exit not found', 'program_exit_not_found'));
  try {
    const exit = await closeAccess.loadExitForLearner(req.user.id, exitId);
    if (!exit) return next(notFound('Program exit not found', 'program_exit_not_found'));
    return res.json({ exit });
  } catch (err) {
    return fail(res, next, err, 'Failed to load a program exit', 'program_exit_failed');
  }
}
