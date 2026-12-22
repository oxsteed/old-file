'use strict';

const pool = require('../db');
const { isPracticeMode, normalizePracticeUrl } = require('../practice/runtime');
const handoff = require('../services/practiceHandoffService');

async function processPracticeWorldDeletionRequests({ limit = 20, fetchImpl = fetch, env = process.env } = {}) {
  if (isPracticeMode(env)) return { disabled: true, practice: true, attempted: 0, deleted: 0 };
  let practiceUrl;
  try { practiceUrl = normalizePracticeUrl(env.PRACTICE_APP_URL, 'PRACTICE_APP_URL'); } catch {
    return { disabled: true, reason: 'practice_not_configured', attempted: 0, deleted: 0 };
  }
  const secret = String(env.PRACTICE_HANDOFF_SECRET || '');
  if (!secret) return { disabled: true, reason: 'practice_not_configured', attempted: 0, deleted: 0 };

  const { rows } = await pool.query(
    `SELECT id
       FROM practice_account_links
      WHERE status = 'pending_deletion'
        AND deletion_requested_at IS NOT NULL
        AND deletion_sent_at IS NULL
      ORDER BY deletion_requested_at, id
      LIMIT $1`,
    [Math.max(1, Math.min(Number(limit) || 20, 100))],
  );
  let deleted = 0;
  for (const row of rows) {
    const timestamp = String(Date.now());
    const signature = handoff.createWorldDeletionSignature({
      secret,
      linkId: row.id,
      host: practiceUrl.host,
      timestamp,
    });
    try {
      const response = await fetchImpl(new URL('/api/practice/world-delete', practiceUrl.origin), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Oxsteed-Practice-Host': practiceUrl.host,
          'X-Oxsteed-Practice-Timestamp': timestamp,
          'X-Oxsteed-Practice-Signature': signature,
        },
        body: JSON.stringify({ linkId: row.id }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`practice_delete_http_${response.status}`);
      await pool.query(
        `UPDATE practice_account_links
            SET status = 'deleted', deleted_at = COALESCE(deleted_at, NOW()),
                deletion_sent_at = NOW(), deletion_attempts = deletion_attempts + 1,
                deletion_last_error = NULL
          WHERE id = $1 AND status = 'pending_deletion' AND deletion_sent_at IS NULL`,
        [row.id],
      );
      deleted += 1;
    } catch {
      await pool.query(
        `UPDATE practice_account_links
            SET deletion_attempts = deletion_attempts + 1,
                deletion_last_error = 'practice_delete_failed'
          WHERE id = $1 AND status = 'pending_deletion' AND deletion_sent_at IS NULL`,
        [row.id],
      );
    }
  }
  return { attempted: rows.length, deleted };
}

module.exports = { processPracticeWorldDeletionRequests };
