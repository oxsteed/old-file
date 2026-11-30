'use strict';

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
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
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

module.exports = {
  serializePracticeSubmission,
  serializeRevisionRequest,
  loadOwnedPracticeSubmission,
  listOwnedPracticeSubmissions,
  loadPracticeVersions,
  loadOpenRevisionRequests,
  pool,
};
