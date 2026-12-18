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
const mentoring = require('../services/learnerMentoring');
const storage = require('../utils/storage');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
// the existing id, and the learner revises through the 808 flow.
// D-1303 (26): one file attachment per submission (multipart field
// 'attachment', 10MB, image/pdf/doc/video/audio per the shared upload
// allow-list). The file is stored under the private learn-submissions/
// target and starts pending moderation in the Learn submissions admin
// queue; the storage key is never exposed to the client.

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
    // Check for an existing first submission before storing the file,
    // so a 409 does not orphan a stored object.
    const { rows: existingRows } = await pool.query(
      `SELECT s.*, g.title AS guide_title
         FROM learner_practice_submissions s
         LEFT JOIN learn_guides g ON g.id = s.guide_id
        WHERE s.user_id = $1 AND s.guide_id = $2 AND s.revision_of_id IS NULL`,
      [req.user.id, id],
    );
    if (existingRows.length) {
      return res.status(409).json({
        error: 'A practice submission already exists for this lesson; request a revision to submit a new version',
        code: 'submission_exists',
        submissionId: String(existingRows[0].id),
      });
    }
    let attachment = null;
    if (req.file) {
      try {
        attachment = await training.storeSubmissionAttachment(req.file);
      } catch (storeErr) {
        logger.error('Error storing practice attachment', { error: storeErr });
        return next(new AppError('Failed to store the attachment', 500, 'practice_attachment_failed'));
      }
    }
    const { rows } = await pool.query(
      `INSERT INTO learner_practice_submissions
         (user_id, guide_id, body, link_url, attachment_key, attachment_name, attachment_mime, attachment_size)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [req.user.id, id, text, link, attachment?.key || null, attachment?.name || null, attachment?.mime || null, attachment?.size || null],
    );
    const guide = guides.find((g) => g.id === id);
    return res.status(201).json({
      submission: training.serializePracticeSubmission({ ...rows[0], guide_title: guide?.title || null }),
    });
  } catch (err) {
    if (err?.code === '23505') {
      // Race with a concurrent first submission: fetch the existing row
      // to name it in the 409.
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
    const rootId = row.revision_of_id || row.id;
    const versions = await training.loadPracticeVersions(pool, req.user.id, rootId);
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

// ── 808: Revision request ──────────────────────────────────────────────
// D-890: a revision request is a stored record (reason 1-1000, status
// open/withdrawn/superseded) that never edits the original submission.
// The request attaches to the thread root; submitting a new version
// creates a new submission row linked by revision_of_id and supersedes
// the request in the same transaction. In this slice the requester is
// the submission owner; mentor/assessor requests belong to later
// sections (811-820).

async function requestPracticeRevision(req, res, next) {
  const submissionId = String(req.params.id || '');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 1 || reason.length > 1000) {
    return validationFailed(res, 'reason must be 1-1000 characters');
  }
  try {
    const row = await training.loadOwnedPracticeSubmission(pool, req.user.id, submissionId);
    if (!row) {
      return next(new AppError('Practice submission not found', 404, 'practice_submission_not_found'));
    }
    const rootId = row.revision_of_id || row.id;
    const { rows: open } = await pool.query(
      `SELECT id FROM learner_practice_revision_requests
        WHERE submission_id = $1 AND status = 'open'`,
      [rootId],
    );
    if (open.length) {
      return res.status(409).json({
        error: 'A revision request is already open for this practice work',
        code: 'revision_request_open',
        revisionRequestId: String(open[0].id),
      });
    }
    const { rows } = await pool.query(
      `INSERT INTO learner_practice_revision_requests (submission_id, requested_by, reason)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [rootId, req.user.id, reason],
    );
    return res.status(201).json({ revisionRequest: training.serializeRevisionRequest(rows[0]) });
  } catch (err) {
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'A revision request is already open for this practice work', code: 'revision_request_open' });
    }
    logger.error('Error requesting practice revision', { error: err });
    return next(new AppError('Failed to request a revision', 500, 'practice_revision_failed'));
  }
}

async function listPracticeRevisionRequests(req, res, next) {
  const submissionId = String(req.params.id || '');
  try {
    const row = await training.loadOwnedPracticeSubmission(pool, req.user.id, submissionId);
    if (!row) {
      return next(new AppError('Practice submission not found', 404, 'practice_submission_not_found'));
    }
    const rootId = row.revision_of_id || row.id;
    const { rows } = await pool.query(
      `SELECT * FROM learner_practice_revision_requests
        WHERE submission_id = $1
        ORDER BY created_at DESC`,
      [rootId],
    );
    return res.json({ revisionRequests: rows.map(training.serializeRevisionRequest) });
  } catch (err) {
    logger.error('Error listing practice revision requests', { error: err });
    return next(new AppError('Failed to list revision requests', 500, 'practice_revision_failed'));
  }
}

async function withdrawPracticeRevisionRequest(req, res, next) {
  const requestId = String(req.params.requestId || '');
  try {
    const { rows } = await pool.query(
      `UPDATE learner_practice_revision_requests
          SET status = 'withdrawn', resolved_at = NOW()
        WHERE id = $1 AND requested_by = $2 AND status = 'open'
        RETURNING *`,
      [requestId, req.user.id],
    );
    if (!rows.length) {
      const { rows: exists } = await pool.query(
        `SELECT id FROM learner_practice_revision_requests WHERE id = $1 AND requested_by = $2`,
        [requestId, req.user.id],
      );
      if (!exists.length) {
        return next(new AppError('Revision request not found', 404, 'revision_request_not_found'));
      }
      return res.status(409).json({
        error: 'Only an open revision request can be withdrawn',
        code: 'revision_request_not_open',
      });
    }
    return res.json({ revisionRequest: training.serializeRevisionRequest(rows[0]) });
  } catch (err) {
    logger.error('Error withdrawing practice revision request', { error: err });
    return next(new AppError('Failed to withdraw the revision request', 500, 'practice_revision_failed'));
  }
}

async function submitPracticeRevision(req, res, next) {  const submissionId = String(req.params.id || '');
  const { revision_request_id: revisionRequestId, body, link_url: linkUrl } = req.body || {};
  const text = typeof body === 'string' ? body.trim() : '';
  if (text.length < 1 || text.length > 5000) {
    return validationFailed(res, 'body must be 1-5000 characters');
  }
  const link = validLinkUrl(linkUrl);
  if (link === false) {
    return validationFailed(res, 'link_url must be an http(s) URL of 500 characters or fewer');
  }
  if (!revisionRequestId) {
    return validationFailed(res, 'revision_request_id is required');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: subRows } = await client.query(
      `SELECT * FROM learner_practice_submissions
        WHERE id = $1 AND user_id = $2
        FOR UPDATE`,
      [submissionId, req.user.id],
    );
    if (!subRows.length) {
      await client.query('ROLLBACK');
      return next(new AppError('Practice submission not found', 404, 'practice_submission_not_found'));
    }
    const root = subRows[0];
    const rootId = root.revision_of_id || root.id;
    const { rows: reqRows } = await client.query(
      `SELECT * FROM learner_practice_revision_requests
        WHERE id = $1 AND submission_id = $2
        FOR UPDATE`,
      [revisionRequestId, rootId],
    );
    // D-896 (814): the requester is the owner, or the matched mentor
    // who asked for the revision through feedback (active match plus a
    // granted consent covering 'submissions'). Anyone else — including
    // a mentor whose match closed or whose consent was revoked — gets
    // the same 409 as a missing open request.
    let requesterOk = false;
    if (reqRows.length && reqRows[0].status === 'open') {
      if (reqRows[0].requested_by === req.user.id) {
        requesterOk = true;
      } else {
        requesterOk = await mentoring.mentorMayReviewSubmission(
          client, reqRows[0].requested_by, req.user.id,
        );
      }
    }
    if (!requesterOk) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'A new version needs an open revision request for this practice work',
        code: 'revision_request_not_open',
      });
    }
    const { rows: versionRows } = await client.query(
      `SELECT COALESCE(MAX(version), 0) + 1 AS next_version
         FROM learner_practice_submissions
        WHERE user_id = $1 AND guide_id = $2`,
      [req.user.id, root.guide_id],
    );
    const nextVersion = Number(versionRows[0].next_version);
    // D-1303 (26): a revised version may carry its own single file,
    // stored before the insert so a storage failure aborts the version.
    let attachment = null;
    if (req.file) {
      try {
        attachment = await training.storeSubmissionAttachment(req.file);
      } catch (storeErr) {
        await client.query('ROLLBACK');
        logger.error('Error storing practice revision attachment', { error: storeErr });
        return next(new AppError('Failed to store the attachment', 500, 'practice_attachment_failed'));
      }
    }
    const { rows } = await client.query(
      `INSERT INTO learner_practice_submissions
         (user_id, guide_id, body, link_url, version, revision_of_id,
          attachment_key, attachment_name, attachment_mime, attachment_size)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [req.user.id, root.guide_id, text, link, nextVersion, rootId,
        attachment?.key || null, attachment?.name || null, attachment?.mime || null, attachment?.size || null],
    );
    await client.query(
      `UPDATE learner_practice_revision_requests
          SET status = 'superseded', resolved_at = NOW()
        WHERE id = $1`,
      [revisionRequestId],
    );
    const { rows: guideRows } = await client.query(
      `SELECT title FROM learn_guides WHERE id = $1`,
      [root.guide_id],
    );
    await client.query('COMMIT');
    return res.status(201).json({
      submission: training.serializePracticeSubmission({
        ...rows[0],
        guide_title: guideRows[0]?.title || null,
      }),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('Error submitting practice revision', { error: err });
    return next(new AppError('Failed to submit a revised version', 500, 'practice_revision_failed'));
  } finally {
    client.release();
  }
}

// ── 809: Completion receipt ────────────────────────────────────────────
// D-891: a receipt is derived live from stored facts — the completion
// row, the XP event, the category badge, and the goal / enrollment it
// counts toward. A lesson that is not completed is the same 404 as a
// missing one; a stranger's completion is 404 too. Nothing is stored.

async function getCompletionReceipt(req, res, next) {
  const guideId = String(req.params.guideId || '').trim();
  if (!guideId) return validationFailed(res, 'guide_id is required');
  try {
    const receipt = await training.buildCompletionReceipt(pool, req.user.id, guideId);
    if (!receipt) {
      return next(new AppError('No completion receipt for this lesson', 404, 'receipt_not_found'));
    }
    if (receipt.missingGuide) {
      return next(new AppError('Guide not found', 404, 'guide_not_found'));
    }
    return res.json({ receipt });
  } catch (err) {
    logger.error('Error loading completion receipt', { error: err });
    return next(new AppError('Failed to load completion receipt', 500, 'completion_receipt_failed'));
  }
}

async function listCompletionReceipts(req, res, next) {
  try {
    const receipts = await training.listCompletionReceipts(pool, req.user.id);
    return res.json({ receipts });
  } catch (err) {
    logger.error('Error listing completion receipts', { error: err });
    return next(new AppError('Failed to list completion receipts', 500, 'completion_receipt_failed'));
  }
}

// ── 810: Learning reminder settings ────────────────────────────────────
// D-892: learning reminder settings are one stored row per user
// (enabled, cadence daily/weekly, continue nudges, milestone reminders),
// default ON. No notice type is registered and no delivery worker is
// built here: no sender exists yet, and a type with no sender is dead
// config. When a worker is built it reads this row, and the existing
// per-type opt-out mechanism (notification_type_opt_outs) still gates
// the actual send per type+channel. Delivery is a sibling gap.

const REMINDER_DEFAULTS = {
  enabled: true,
  cadence: 'daily',
  continueNudges: true,
  milestoneReminders: true,
};

function serializeReminderSettings(row) {
  if (!row) return { ...REMINDER_DEFAULTS, stored: false, updatedAt: null };
  return {
    enabled: row.enabled === true,
    cadence: row.cadence,
    continueNudges: row.continue_nudges === true,
    milestoneReminders: row.milestone_reminders === true,
    stored: true,
    updatedAt: row.updated_at,
  };
}

async function getReminderSettings(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM learner_reminder_settings WHERE user_id = $1`,
      [req.user.id],
    );
    return res.json({ settings: serializeReminderSettings(rows[0] || null) });
  } catch (err) {
    logger.error('Error loading reminder settings', { error: err });
    return next(new AppError('Failed to load reminder settings', 500, 'reminder_settings_failed'));
  }
}

async function putReminderSettings(req, res, next) {
  const body = req.body || {};
  const updates = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') return validationFailed(res, 'enabled must be a boolean');
    updates.enabled = body.enabled;
  }
  if (body.cadence !== undefined) {
    if (body.cadence !== 'daily' && body.cadence !== 'weekly') {
      return validationFailed(res, "cadence must be 'daily' or 'weekly'");
    }
    updates.cadence = body.cadence;
  }
  if (body.continue_nudges !== undefined) {
    if (typeof body.continue_nudges !== 'boolean') return validationFailed(res, 'continue_nudges must be a boolean');
    updates.continue_nudges = body.continue_nudges;
  }
  if (body.milestone_reminders !== undefined) {
    if (typeof body.milestone_reminders !== 'boolean') return validationFailed(res, 'milestone_reminders must be a boolean');
    updates.milestone_reminders = body.milestone_reminders;
  }
  if (!Object.keys(updates).length) {
    return validationFailed(res, 'No settings to update');
  }
  try {
    // Merge with the stored row (or the defaults) in JS: a partial PUT
    // must never reset an omitted field to its default.
    const { rows: existing } = await pool.query(
      `SELECT * FROM learner_reminder_settings WHERE user_id = $1`,
      [req.user.id],
    );
    const current = existing[0] || null;
    const merged = {
      enabled: updates.enabled ?? (current ? current.enabled : true),
      cadence: updates.cadence ?? (current ? current.cadence : 'daily'),
      continue_nudges: updates.continue_nudges ?? (current ? current.continue_nudges : true),
      milestone_reminders: updates.milestone_reminders ?? (current ? current.milestone_reminders : true),
    };
    const { rows } = await pool.query(
      `INSERT INTO learner_reminder_settings
         (user_id, enabled, cadence, continue_nudges, milestone_reminders)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         cadence = EXCLUDED.cadence,
         continue_nudges = EXCLUDED.continue_nudges,
         milestone_reminders = EXCLUDED.milestone_reminders,
         updated_at = NOW()
       RETURNING *`,
      [req.user.id, merged.enabled, merged.cadence, merged.continue_nudges, merged.milestone_reminders],
    );
    return res.json({ settings: serializeReminderSettings(rows[0]) });
  } catch (err) {
    logger.error('Error saving reminder settings', { error: err });
    return next(new AppError('Failed to save reminder settings', 500, 'reminder_settings_failed'));
  }
}

// ── D-1303 (26): attachment downloads + moderation ────────────────────
// The file is private: the key is never exposed, and every download
// mints a short-lived signed URL after an access check. The owner may
// always fetch their own file; a mentor may fetch it only with an
// active consent covering 'submissions' and only once moderation
// approved it (pending or rejected stays hidden from the mentor);
// an admin may fetch any attachment to moderate it.
async function getPracticeAttachment(req, res, next) {
  const submissionId = String(req.params.id || '');
  try {
    const row = await training.loadOwnedPracticeSubmission(pool, req.user.id, submissionId);
    if (!row || !row.attachment_key) {
      return next(new AppError('Attachment not found', 404, 'practice_attachment_not_found'));
    }
    const url = await storage.getSignedDownloadUrl(row.attachment_key, 3600);
    return res.json({
      downloadUrl: url,
      name: row.attachment_name || null,
      mime: row.attachment_mime || null,
      size: row.attachment_size == null ? null : Number(row.attachment_size),
      moderationStatus: row.moderation_status || 'pending',
    });
  } catch (err) {
    logger.error('Error loading practice attachment', { error: err });
    return next(new AppError('Failed to load attachment', 500, 'practice_attachment_failed'));
  }
}

async function getPracticeAttachmentForMentor(req, res, next) {
  const learnerId = String(req.params.learnerId || '');
  const submissionId = String(req.params.submissionId || '');
  if (!UUID_RE.test(learnerId)) {
    return next(new AppError('Learner not found', 404, 'shared_learner_not_found'));
  }
  try {
    const mayReview = await mentoring.mentorMayReviewSubmission(pool, req.user.id, learnerId);
    if (!mayReview) {
      return next(new AppError('Learner not found', 404, 'shared_learner_not_found'));
    }
    const { rows } = await pool.query(
      `SELECT * FROM learner_practice_submissions WHERE id = $1 AND user_id = $2`,
      [submissionId, learnerId],
    );
    const row = rows[0];
    if (!row || !row.attachment_key) {
      return next(new AppError('Attachment not found', 404, 'practice_attachment_not_found'));
    }
    // Fail closed: a pending or rejected attachment is invisible to the
    // mentor until an admin approves it in the review queue.
    if (row.moderation_status !== 'approved') {
      return next(new AppError('Attachment not found', 404, 'practice_attachment_not_found'));
    }
    const url = await storage.getSignedDownloadUrl(row.attachment_key, 3600);
    return res.json({
      downloadUrl: url,
      name: row.attachment_name || null,
      mime: row.attachment_mime || null,
      size: row.attachment_size == null ? null : Number(row.attachment_size),
      moderationStatus: row.moderation_status,
    });
  } catch (err) {
    logger.error('Error loading practice attachment for mentor', { error: err });
    return next(new AppError('Failed to load attachment', 500, 'practice_attachment_failed'));
  }
}

// Admin moderation through the existing Learn submissions review queue
// (same moderate_content gate as the guide-submission queue).
async function adminListPracticeAttachments(req, res, next) {
  const status = req.query.status || 'pending';
  if (!['pending', 'approved', 'rejected', 'all'].includes(status)) {
    return validationFailed(res, 'status must be pending, approved, rejected, or all');
  }
  try {
    const rows = await training.listPracticeAttachmentsAdmin(pool, status === 'all' ? null : status);
    return res.json({
      attachments: rows.map((r) => ({
        ...training.serializePracticeSubmission({ ...r, guide_title: r.guide_title }),
        learnerName: [r.learner_first_name, r.learner_last_name].filter(Boolean).join(' ') || null,
        learnerEmail: r.learner_email || null,
        moderationNote: r.moderation_note || null,
        reviewedBy: [r.reviewer_first_name, r.reviewer_last_name].filter(Boolean).join(' ') || null,
        reviewedAt: r.reviewed_at || null,
      })),
    });
  } catch (err) {
    logger.error('Error listing practice attachments', { error: err });
    return next(new AppError('Failed to list practice attachments', 500, 'practice_attachments_failed'));
  }
}

async function adminReviewPracticeAttachment(req, res, next) {
  const submissionId = String(req.params.id || '');
  const decision = req.body?.decision === 'approve' ? 'approve'
    : req.body?.decision === 'reject' ? 'reject' : null;
  if (!decision) {
    return validationFailed(res, 'decision must be approve or reject');
  }
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (decision === 'reject' && note.length < 1) {
    return validationFailed(res, 'note is required when rejecting an attachment');
  }
  if (note.length > 500) {
    return validationFailed(res, 'note must be 500 characters or fewer');
  }
  try {
    const row = await training.reviewPracticeAttachment(pool, submissionId, req.user.id, decision, note || null);
    if (!row) {
      return next(new AppError('Attachment not found', 404, 'practice_attachment_not_found'));
    }
    return res.json({ submission: training.serializePracticeSubmission(row) });
  } catch (err) {
    logger.error('Error reviewing practice attachment', { error: err });
    return next(new AppError('Failed to review attachment', 500, 'practice_attachment_failed'));
  }
}

async function adminGetPracticeAttachment(req, res, next) {
  const submissionId = String(req.params.id || '');
  try {
    const { rows } = await pool.query(
      `SELECT * FROM learner_practice_submissions WHERE id = $1 AND attachment_key IS NOT NULL`,
      [submissionId],
    );
    const row = rows[0];
    if (!row) {
      return next(new AppError('Attachment not found', 404, 'practice_attachment_not_found'));
    }
    const url = await storage.getSignedDownloadUrl(row.attachment_key, 3600);
    return res.json({
      downloadUrl: url,
      name: row.attachment_name || null,
      mime: row.attachment_mime || null,
      size: row.attachment_size == null ? null : Number(row.attachment_size),
      moderationStatus: row.moderation_status || 'pending',
    });
  } catch (err) {
    logger.error('Error loading practice attachment for admin', { error: err });
    return next(new AppError('Failed to load attachment', 500, 'practice_attachment_failed'));
  }
}

module.exports = {
  createPracticeSubmission,
  listPracticeSubmissions,
  getPracticeSubmission,
  requestPracticeRevision,
  listPracticeRevisionRequests,
  withdrawPracticeRevisionRequest,
  submitPracticeRevision,
  getCompletionReceipt,
  listCompletionReceipts,
  getReminderSettings,
  putReminderSettings,
  getPracticeAttachment,
  getPracticeAttachmentForMentor,
  adminListPracticeAttachments,
  adminReviewPracticeAttachment,
  adminGetPracticeAttachment,
};
