'use strict';

const logger = require('../utils/logger');

/**
 * Slice D (message-page build, item 40): best-effort audit record for an
 * attachment malware-scan verdict. Recording must never block or fail an
 * upload: a scan-table outage is logged and the upload proceeds, because
 * the verdict itself (clean / rejected) was already enforced upstream in
 * validateFileUpload.
 */
async function recordScan(pool, {
  conversationId,
  filename,
  mimeType,
  sizeBytes,
  provider,
  clean,
  signature,
}) {
  if (!pool || typeof pool.query !== 'function') return null;
  if (!conversationId || !filename || !provider || typeof clean !== 'boolean') return null;
  try {
    const { rows } = await pool.query(
      `INSERT INTO msg_media_scan_records
         (conversation_id, filename, mime_type, size_bytes, provider, clean, signature)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        String(conversationId),
        String(filename).slice(0, 255),
        mimeType ? String(mimeType).slice(0, 120) : null,
        Number.isFinite(sizeBytes) ? Math.trunc(sizeBytes) : null,
        String(provider).slice(0, 40),
        clean,
        signature ? String(signature).slice(0, 255) : null,
      ],
    );
    return rows[0]?.id || null;
  } catch (err) {
    logger.warn('msg_media_scan_records insert failed; continuing upload', {
      error: err.message,
    });
    return null;
  }
}

module.exports = { recordScan };
