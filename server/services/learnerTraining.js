'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const learnerContact=[{alias:'u',prefix:'learner',fields:{email:'learner_email'},deleted:'null'}];


// Group 16 Slice 8b (806-810): Complete training — practice submissions,
// revision requests, completion receipts, reminder settings.
//
// Verify-first: no practice-task model exists. guide_submissions is guide
// authoring (helper/consultant-gated, admin review, publishes to the
// catalog) — not learner practice work. submitGuideVideo is community
// video for a guide. A practice submission is the learner's own record
// of practice work for a published lesson: text body plus an optional
// link, stored with its lesson, author, and timestamp. No file upload:
// the platform upload middleware is memory-storage with no Learn storage
// target, so a file would need a storage decision that is out of scope.
// Mentor/assessor review belongs to later sections (811-820); the
// submission here is the learner's record, and nothing in this service
// invents a review state.

const pool = require('../db');
const storage = require('../utils/storage');

function serializePracticeSubmission(row) {
  return {
    id: String(row.id),
    guideId: String(row.guide_id),
    guideTitle: row.guide_title || null,
    body: row.body,
    linkUrl: row.link_url || null,
    version: Number(row.version),
    revisionOfId: row.revision_of_id ? String(row.revision_of_id) : null,
    status: row.status,
    // D-1303 (26): one file attachment per submission. The storage key
    // is never exposed: downloads go through a signed-URL endpoint
    // that checks owner / mentor-consent / admin first.
    hasAttachment: !!row.attachment_key,
    attachment: row.attachment_key
      ? {
          name: row.attachment_name || null,
          mime: row.attachment_mime || null,
          size: row.attachment_size == null ? null : Number(row.attachment_size),
          moderationStatus: row.moderation_status || 'pending',
        }
      : null,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
}

// D-1303 (26): store one practice file under the private
// learn-submissions/ target. Returns the stored attachment columns, or
// null when no file was supplied. A file over the 10MB middleware limit
// never reaches here (multer refuses it first).
async function storeSubmissionAttachment(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length) return null;
  const key = await storage.uploadFile(
    file.buffer,
    storage.LEARN_SUBMISSION_FOLDER,
    file.originalname,
    file.mimetype,
  );
  if (!key) throw new Error('Failed to store practice attachment');
  return {
    key,
    name: String(file.originalname || 'file').slice(0, 255),
    mime: String(file.mimetype || 'application/octet-stream').slice(0, 100),
    size: Number(file.size || file.buffer.length),
  };
}

// D-1303 (26): the moderation leg of the existing Learn submissions
// review queue. An attachment starts pending; an admin approves or
// rejects it with a note. A rejected attachment stays on the row but
// is hidden from mentors (the owner and admins can still fetch it).
async function listPracticeAttachmentsAdmin(client, statusFilter) {
  const conditions = ['s.attachment_key IS NOT NULL'];
  const params = [];
  if (statusFilter) {
    params.push(statusFilter);
    conditions.push(`s.moderation_status = $${params.length}`);
  }
  const { rows } = await client.query(
    `SELECT s.*, g.title AS guide_title,
            u.first_name AS learner_first_name, u.last_name AS learner_last_name, ${contactRead.projectJoined(learnerContact)},
            rv.first_name AS reviewer_first_name, rv.last_name AS reviewer_last_name
       FROM learner_practice_submissions s
       LEFT JOIN learn_guides g ON g.id = s.guide_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN users rv ON rv.id = s.reviewed_by
      WHERE ${conditions.join(' AND ')}
      ORDER BY s.submitted_at DESC
      LIMIT 100`,
    params,
  );
  return rows.map(row=>contactRead.hydrateJoined(row,learnerContact));
}

async function reviewPracticeAttachment(client, submissionId, adminId, decision, note) {
  const status = decision === 'approve' ? 'approved' : 'rejected';
  const { rows } = await client.query(
    `UPDATE learner_practice_submissions
        SET moderation_status = $2, moderation_note = $3,
            reviewed_by = $4, reviewed_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND attachment_key IS NOT NULL
      RETURNING *`,
    [submissionId, status, note ? String(note).trim().slice(0, 500) : null, adminId],
  );
  return rows[0] || null;
}

async function loadOwnedPracticeSubmission(client, userId, submissionId) {
  const { rows } = await client.query(
    `SELECT s.*, g.title AS guide_title
       FROM learner_practice_submissions s
       LEFT JOIN learn_guides g ON g.id = s.guide_id
      WHERE s.id = $1 AND s.user_id = $2`,
    [submissionId, userId],
  );
  return rows[0] || null;
}

async function listOwnedPracticeSubmissions(client, userId) {
  const { rows } = await client.query(
    `SELECT s.*, g.title AS guide_title
       FROM learner_practice_submissions s
       LEFT JOIN learn_guides g ON g.id = s.guide_id
      WHERE s.user_id = $1
      ORDER BY s.submitted_at DESC, s.version DESC`,
    [userId],
  );
  return rows;
}

// All versions of one practice thread: the first submission plus every
// revision that links to it, oldest first.
async function loadPracticeVersions(client, userId, firstSubmissionId) {
  const { rows } = await client.query(
    `SELECT s.*, g.title AS guide_title
       FROM learner_practice_submissions s
       LEFT JOIN learn_guides g ON g.id = s.guide_id
      WHERE s.user_id = $1 AND (s.id = $2 OR s.revision_of_id = $2)
      ORDER BY s.version ASC`,
    [userId, firstSubmissionId],
  );
  return rows;
}

async function loadOpenRevisionRequests(client, submissionIds) {
  if (!submissionIds.length) return [];
  const { rows } = await client.query(
    `SELECT * FROM learner_practice_revision_requests
      WHERE submission_id = ANY($1) AND status = 'open'
      ORDER BY created_at DESC`,
    [submissionIds],
  );
  return rows;
}

function serializeRevisionRequest(row) {
  return {
    id: String(row.id),
    submissionId: String(row.submission_id),
    requestedBy: row.requested_by ? String(row.requested_by) : null,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

// ── 809: Completion receipt ────────────────────────────────────────────
// D-891: a receipt is derived live from stored facts — the completion
// row, the XP event, the category badge, and the goal / enrollment it
// counts toward — never stored, never invented. A missing XP event
// renders as no XP, never a recomputed number. The guide is read from
// learn_guides in any status (a receipt must survive a guide being
// drafted after completion); the JSON catalog is the fallback when the
// row is gone entirely.

const LearnGuidesData = require('../data/learnGuides.json');
const JSON_GUIDES = Array.isArray(LearnGuidesData?.guides) ? LearnGuidesData.guides : [];

async function loadGuideRowForReceipt(client, guideId) {
  const { rows } = await client.query(
    `SELECT id, title, category, difficulty, minutes, xp
       FROM learn_guides WHERE id = $1`,
    [guideId],
  );
  if (rows.length) return rows[0];
  const fallback = JSON_GUIDES.find((g) => String(g.id) === String(guideId));
  return fallback || null;
}

async function buildCompletionReceipt(client, userId, guideId) {
  const { rows: completionRows } = await client.query(
    `SELECT guide_id, completed_at FROM user_guide_completions
      WHERE user_id = $1 AND guide_id = $2`,
    [userId, guideId],
  );
  if (!completionRows.length) return null;
  const guide = await loadGuideRowForReceipt(client, guideId);
  if (!guide) return { missingGuide: true };
  const { rows: xpRows } = await client.query(
    `SELECT xp_awarded FROM pulse_score_events
      WHERE user_id = $1 AND event_type = 'learn_guide_completion' AND source_id = $2`,
    [userId, guideId],
  );
  const { rows: badgeRows } = await client.query(
    `SELECT category, awarded_at FROM skill_badges
      WHERE user_id = $1 AND category = $2`,
    [userId, guide.category],
  );
  const { rows: goalRows } = await client.query(
    `SELECT g.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_goals g
       LEFT JOIN learn_programs p ON p.id = g.program_id
      WHERE g.user_id = $1 AND g.status = 'active' AND g.is_current = TRUE
      LIMIT 1`,
    [userId],
  );
  const goalRow = goalRows[0] || null;
  const goalCategory = goalRow ? (goalRow.category || goalRow.program_category || null) : null;
  const { rows: enrollmentRows } = await client.query(
    `SELECT e.status, e.completed_at, p.slug
       FROM learn_enrollments e
       JOIN learn_programs p ON p.id = e.program_id
      WHERE e.user_id = $1 AND p.category = $2
      ORDER BY e.enrolled_at DESC LIMIT 1`,
    [userId, guide.category],
  );
  const { rows: prereqRows } = await client.query(
    `SELECT p.prerequisite_guide_id AS id, g.title AS title,
            EXISTS (SELECT 1 FROM user_guide_completions c
                     WHERE c.user_id = $2 AND c.guide_id = p.prerequisite_guide_id) AS met
       FROM learn_guide_prerequisites p
       LEFT JOIN learn_guides g ON g.id = p.prerequisite_guide_id
      WHERE p.guide_id = $1
      ORDER BY p.prerequisite_guide_id ASC`,
    [guideId, userId],
  );
  return {
    guideId: String(guide.id),
    title: guide.title,
    category: String(guide.category),
    difficulty: guide.difficulty || 'Easy',
    minutes: guide.minutes == null ? null : Number(guide.minutes),
    xp: guide.xp == null ? null : Number(guide.xp),
    completedAt: completionRows[0].completed_at,
    xpAwarded: xpRows.length ? Number(xpRows[0].xp_awarded) : null,
    badge: badgeRows.length
      ? { category: badgeRows[0].category, awardedAt: badgeRows[0].awarded_at }
      : null,
    countsToward: {
      goal: goalCategory === guide.category
        ? {
            id: String(goalRow.id),
            kind: goalRow.kind,
            category: goalCategory,
            title: goalRow.program_slug || goalCategory,
          }
        : null,
      enrollment: enrollmentRows.length
        ? {
            programSlug: enrollmentRows[0].slug,
            status: enrollmentRows[0].status,
            completedAt: enrollmentRows[0].completed_at,
          }
        : null,
    },
    prerequisites: prereqRows.map((r) => ({
      id: String(r.id),
      title: r.title || String(r.id),
      met: r.met === true,
    })),
  };
}

async function listCompletionReceipts(client, userId) {
  const { rows } = await client.query(
    `SELECT c.guide_id, c.completed_at, g.title, g.category,
            (SELECT xp_awarded FROM pulse_score_events p
              WHERE p.user_id = $1 AND p.event_type = 'learn_guide_completion'
                AND p.source_id = c.guide_id) AS xp_awarded,
            EXISTS (SELECT 1 FROM skill_badges b
                     WHERE b.user_id = $1 AND b.category = g.category) AS badge_awarded
       FROM user_guide_completions c
       JOIN learn_guides g ON g.id = c.guide_id
      WHERE c.user_id = $1
      ORDER BY c.completed_at DESC`,
    [userId],
  );
  return rows.map((r) => ({
    guideId: String(r.guide_id),
    title: r.title,
    category: String(r.category),
    completedAt: r.completed_at,
    xpAwarded: r.xp_awarded == null ? null : Number(r.xp_awarded),
    badgeAwarded: r.badge_awarded === true,
  }));
}

module.exports = {
  serializePracticeSubmission,
  serializeRevisionRequest,
  loadOwnedPracticeSubmission,
  listOwnedPracticeSubmissions,
  loadPracticeVersions,
  loadOpenRevisionRequests,
  buildCompletionReceipt,
  listCompletionReceipts,
  storeSubmissionAttachment,
  listPracticeAttachmentsAdmin,
  reviewPracticeAttachment,
  pool,
};
