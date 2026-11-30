'use strict';

// Group 16 Slice 8b (806-810): Complete training — practice task
// submissions (807), revision requests (808), completion receipts (809),
// learning reminder settings (810).
//
// Owner-scoped throughout: every row is keyed by req.user.id, and an id
// in the path that belongs to another learner (or does not exist) is the
// same 404 as a missing one. No money moves anywhere in this slice.
// Mentor/assessor review belongs to later sections (811-820); nothing
// here invents a review state or a reviewer.

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const learner = require('../services/learnerPath');
const training = require('../services/learnerTraining');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

function validLinkUrl(value) {
  if (value === undefined || value === null || value === '') return null;
  const url = String(value).trim();
  if (url.length > 500) return false;
  return /^https?:\/\/\S+$/.test(url) ? url : false;
}

// ── 807: Practice task submission ──────────────────────────────────────
// D-889: a practice submission is the learner's own text work for a
// published lesson (body 1-5000 chars, optional http(s) link), one first
// submission per (user, guide); a second first submission is 409 with
// the existing id, and the learner revises through the 808 flow. No file
// upload: the platform upload middleware is memory-storage with no Learn
// storage target. The submission is the learner's record; review is a
// later section and no review state is invented here.

async function createPracticeSubmission(req, res, next) {
  const { guide_id: guideId, body, link_url: linkUrl } = req.body || {};
  const text = typeof body === 'string' ? body.trim() : '';
  if (text.length < 1 || text.length > 5000) {
    return validationFailed(res, 'body must be 1-5000 characters');
  }
  const link = validLinkUrl(linkUrl);
  if (link === false) {
    return validationFailed(res, 'link_url must be an http(s) URL of 500 characters or fewer');
  }
  const id = String(guideId || '').trim();
  if (!id) return validationFailed(res, 'guide_id is required');
  try {
    const guides = await learner.loadPublishedGuides(pool);
    if (!guides.some((g) => g.id === id)) {
      return next(new AppError('Guide not found', 404, 'guide_not_found'));
    }
    const { rows } = await pool.query(
      `INSERT INTO learner_practice_submissions (user_id, guide_id, body, link_url)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [req.user.id, id, text, link],
    );
    const guide = guides.find((g) => g.id === id);
    return res.status(201).json({
      submission: training.serializePracticeSubmission({ ...rows[0], guide_title: guide?.title || null }),
    });
  } catch (err) {
    if (err?.code === '23505') {
      // The unique index is (user_id, guide_id) for first submissions;
      // fetch the existing row to name it in the 409.
      const { rows } = await pool.query(
        `SELECT s.*, g.title AS guide_title
           FROM learner_practice_submissions s
           LEFT JOIN learn_guides g ON g.id = s.guide_id
          WHERE s.user_id = $1 AND s.guide_id = $2 AND s.revision_of_id IS NULL`,
        [req.user.id, id],
      ).catch(() => ({ rows: [] }));
      return res.status(409).json({
        error: 'A practice submission already exists for this lesson; request a revision to submit a new version',
        code: 'submission_exists',
        submissionId: rows[0] ? String(rows[0].id) : null,
      });
    }
    logger.error('Error creating practice submission', { error: err });
    return next(new AppError('Failed to submit practice work', 500, 'practice_submission_failed'));
  }
}

async function listPracticeSubmissions(req, res, next) {
  try {
    const rows = await training.listOwnedPracticeSubmissions(pool, req.user.id);
    return res.json({ submissions: rows.map(training.serializePracticeSubmission) });
  } catch (err) {
    logger.error('Error listing practice submissions', { error: err });
    return next(new AppError('Failed to list practice work', 500, 'practice_submissions_failed'));
  }
}

async function getPracticeSubmission(req, res, next) {
  const submissionId = String(req.params.id || '');
  try {
    const row = await training.loadOwnedPracticeSubmission(pool, req.user.id, submissionId);
    if (!row) {
      return next(new AppError('Practice submission not found', 404, 'practice_submission_not_found'));
    }
    const versions = await training.loadPracticeVersions(pool, req.user.id, row.id);
    const openRequests = await training.loadOpenRevisionRequests(
      pool, versions.map((v) => v.id),
    );
    return res.json({
      submission: training.serializePracticeSubmission(row),
      versions: versions.map(training.serializePracticeSubmission),
      openRevisionRequests: openRequests.map(training.serializeRevisionRequest),
    });
  } catch (err) {
    logger.error('Error loading practice submission', { error: err });
    return next(new AppError('Failed to load practice work', 500, 'practice_submission_failed'));
  }
}

module.exports = {
  createPracticeSubmission,
  listPracticeSubmissions,
  getPracticeSubmission,
};
