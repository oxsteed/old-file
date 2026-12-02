'use strict';

/**
 * Retention summary for a review case (Group 17 slice 6, 880, D-1058).
 *
 * The policy is stated honestly from the code: decisions and request
 * rows are retained indefinitely for audit and legal retention —
 * privacy.revokeForDeletion revokes the grants but keeps the records —
 * attachments are retained with the case, and no deletion is performed
 * or promised anywhere in this slice. Counts are live per case.
 */

const pool = require('../../db');

const RETENTION_POLICY = Object.freeze({
  decisions: {
    kept: 'indefinitely',
    note: 'Decision history is append-only and kept for audit and legal retention.',
  },
  request: {
    kept: 'indefinitely',
    note: 'The application record is kept with its decision history.',
  },
  attachments: {
    kept: 'with the case',
    note: 'Supporting files stay with the case. The applicant can only remove a file while the case is a draft or waiting for information.',
  },
  privateNote: {
    kept: 'with the case',
    note: 'The reviewer private note is kept with the case and is never shown to the applicant.',
  },
  accountDeletion: {
    kept: 'records kept',
    note: 'Deleting the account revokes the grants and fails pending notices, but the request and decision records are retained.',
  },
});

async function accessCounts(requestId, db = pool) {
  const [{ rows: historyRows }, { rows: attachmentRows }, note] = await Promise.all([
    db.query('SELECT COUNT(*)::bigint AS n FROM access_request_decisions WHERE request_id = $1', [requestId]),
    db.query(
      `SELECT COUNT(*)::bigint AS n, COALESCE(SUM(size_bytes), 0)::bigint AS bytes,
              COUNT(*) FILTER (WHERE restricted)::bigint AS restricted
         FROM access_request_attachments WHERE request_id = $1`,
      [requestId],
    ),
    require('./privateNotes').getNote('access', requestId, db),
  ]);
  return {
    historyRows: Number(historyRows[0].n),
    attachments: Number(attachmentRows[0].n),
    attachmentBytes: Number(attachmentRows[0].bytes),
    restrictedAttachments: Number(attachmentRows[0].restricted),
    privateNotePresent: note != null,
  };
}

async function provisioningCounts(requestId, db = pool) {
  const [{ rows: historyRows }, note] = await Promise.all([
    db.query('SELECT COUNT(*)::bigint AS n FROM signup_provisioning_decisions WHERE request_id = $1', [requestId]),
    require('./privateNotes').getNote('provisioning', requestId, db),
  ]);
  return {
    historyRows: Number(historyRows[0].n),
    attachments: 0,
    attachmentBytes: 0,
    restrictedAttachments: 0,
    privateNotePresent: note != null,
  };
}

function summary(counts) {
  return { policy: RETENTION_POLICY, counts };
}

module.exports = { RETENTION_POLICY, accessCounts, provisioningCounts, summary };
