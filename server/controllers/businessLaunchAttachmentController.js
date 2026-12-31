'use strict';

const crypto = require('node:crypto');
const db = require('../db');
const logger = require('../utils/logger');
const { uploadFile, getSignedDownloadUrl, generateKey, scopePracticeObjectKey } = require('../utils/storage');
const { withTransaction } = require('../utils/transaction');
const { reserveSource, lockSource, refreshSource, isBusinessLaunchPrivateKey, isBusinessLaunchRequestKey } = require('../security/businessLaunchUploadReservation');
const { enqueueStorageDeletion } = require('../services/storageCleanupService');

const VISIBILITIES = new Set(['shared', 'applicant_only', 'consultant_only', 'internal']);

function isAdmin(req) {
  return Boolean(req.isSuper || ['admin', 'super_admin'].includes(req.user?.role));
}

async function loadRequest(id, client = db, lock = false) {
  const { rows } = await client.query(
    `SELECT id, user_id, consultant_assigned_id
       FROM consulting_requests WHERE id = $1${lock ? ' FOR SHARE' : ''}`, [id],
  );
  return rows[0] || null;
}

function actorType(req, launchRequest) {
  if (isAdmin(req)) return 'admin';
  if (String(req.user?.id) === String(launchRequest.user_id)) return 'applicant';
  if (String(req.user?.id) === String(launchRequest.consultant_assigned_id)) return 'consultant';
  return null;
}

function visibleClause(type) {
  if (type === 'admin') return 'TRUE';
  if (type === 'applicant') return `visibility IN ('shared', 'applicant_only')`;
  if (type === 'consultant') return `visibility IN ('shared', 'consultant_only')`;
  return 'FALSE';
}

function present(row) {
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    originalName: row.original_name,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    visibility: row.visibility,
    uploadedBy: String(row.uploaded_by),
    createdAt: row.created_at,
  };
}

// The durable reservation is made before a writer connection is held.
// Only two provider writes per process can occupy a transaction at once.
let activeUploads = 0;
const MAX_ACTIVE_UPLOADS = 2;
function canUploadVisibility(type, visibility) {
  return type === 'admin' || (type === 'applicant' && ['shared', 'applicant_only'].includes(visibility))
    || (type === 'consultant' && ['shared', 'consultant_only'].includes(visibility));
}
function lifecycleError(status, code) {
  const error = new Error(code); error.status = status; error.code = code; return error;
}
async function uploadAttachment(req, res) {
  let reservedKey = null;
  let acquired = false;
  try {
    const launchRequest = await loadRequest(req.params.id);
    const type = launchRequest && actorType(req, launchRequest);
    if (!type) return res.status(404).json({ error: 'Request not found' });
    if (!req.file) return res.status(400).json({ error: 'file is required', code: 'attachment_required' });

    const requested = String(req.body?.visibility || 'shared').trim().toLowerCase();
    if (!VISIBILITIES.has(requested)) return res.status(400).json({ error: 'Invalid attachment visibility', code: 'invalid_visibility' });
    if (type === 'applicant' && ['consultant_only', 'internal'].includes(requested)) {
      return res.status(403).json({ error: 'Applicants cannot create adviser-only files', code: 'visibility_forbidden' });
    }
    if (type === 'consultant' && ['applicant_only', 'internal'].includes(requested)) {
      return res.status(403).json({ error: 'Consultants cannot create applicant-only files', code: 'visibility_forbidden' });
    }

    if (activeUploads >= MAX_ACTIVE_UPLOADS) return res.status(503).json({ error: 'Upload temporarily busy', code: 'upload_busy' });
    activeUploads += 1;
    acquired = true;
    const key = scopePracticeObjectKey(generateKey(
      `business-launch/private/${launchRequest.id}`, req.file.originalname, req.file.buffer,
    ));
    await reserveSource(db, key);
    reservedKey = key;
    const digest = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const created = await withTransaction(db, async client => {
      // Lock the exact queue row first: cleanup uses the same fence. The
      // authoritative current assignment cannot change until the insert.
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '45s'");
      await lockSource(client, key);
      const current = await loadRequest(launchRequest.id, client, true);
      const currentType = current && actorType(req, current);
      if (!currentType) throw lifecycleError(404, 'attachment_request_unavailable');
      if (!canUploadVisibility(currentType, requested)) throw lifecycleError(403, 'visibility_forbidden');
      let stored;
      try {
        stored = await uploadFile(key, req.file.buffer, req.file.mimetype, {
          originalName: req.file.originalname || 'file',
          abortSignal: AbortSignal.timeout(30000),
        });
      } catch { throw lifecycleError(503, 'storage_unavailable'); }
      if (stored !== key) throw lifecycleError(503, 'storage_unavailable');
      const { rows } = await client.query(
        `INSERT INTO business_launch_attachments
           (request_id, uploaded_by, storage_key, original_name, content_type, size_bytes, sha256, visibility)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, request_id, uploaded_by, original_name, content_type, size_bytes, visibility, created_at`,
        [current.id, req.user.id, key, String(req.file.originalname || 'file').slice(0, 255), req.file.mimetype, req.file.size, digest, requested],
      );
      if (rows.length !== 1) throw lifecycleError(503, 'attachment_write_unavailable');
      return rows[0];
    }, 'business_launch_attachment_upload');
    reservedKey = null;
    return res.status(201).json({ attachment: present(created) });
  } catch (err) {
    if (reservedKey) await refreshSource(db, reservedKey);
    logger.error('Business Launch attachment upload failed', { code: err.code });
    if (err.status) return res.status(err.status).json({ error: 'Failed to upload attachment', code: err.code });
    if (err.code === 'business_launch_attachment_reservation_unavailable') return res.status(503).json({ error: 'File storage is temporarily unavailable', code: 'storage_unavailable' });
    return res.status(500).json({ error: 'Failed to upload attachment' });
  } finally {
    if (acquired) activeUploads -= 1;
  }
}

async function listAttachments(req, res) {
  try {
    const launchRequest = await loadRequest(req.params.id);
    const type = launchRequest && actorType(req, launchRequest);
    if (!type) return res.status(404).json({ error: 'Request not found' });
    const { rows } = await db.query(
      `SELECT id, request_id, uploaded_by, original_name, content_type, size_bytes, visibility, created_at
         FROM business_launch_attachments
        WHERE request_id = $1 AND deleted_at IS NULL AND (${visibleClause(type)})
        ORDER BY created_at DESC, id DESC`, [launchRequest.id],
    );
    res.set('Cache-Control', 'private, no-store');
    return res.json({ attachments: rows.map(present) });
  } catch (err) {
    logger.error('Business Launch attachment list failed', { requestId: req.params.id, code: err.code });
    return res.status(500).json({ error: 'Failed to load attachments' });
  }
}

async function loadDownloadRow(attachmentId) {
  const { rows } = await db.query(
    `SELECT a.id, a.request_id, a.storage_key, a.visibility, cr.user_id, cr.consultant_assigned_id
       FROM business_launch_attachments a
       JOIN consulting_requests cr ON cr.id = a.request_id
      WHERE a.id = $1 AND a.deleted_at IS NULL`, [attachmentId],
  );
  return rows.length === 1 ? rows[0] : null;
}

function canDownload(req, row) {
  const type = row && actorType(req, row);
  return type === 'admin' || (type === 'applicant' && ['shared', 'applicant_only'].includes(row.visibility))
    || (type === 'consultant' && ['shared', 'consultant_only'].includes(row.visibility));
}

async function downloadAttachment(req, res) {
  try {
    const row = await loadDownloadRow(req.params.attachmentId);
    if (!canDownload(req, row)) return res.status(404).json({ error: 'Attachment not found' });
    if (!isBusinessLaunchRequestKey(row.storage_key, String(row.request_id), scopePracticeObjectKey)) {
      return res.status(404).json({ error: 'Attachment not found' });
    }
    const url = await getSignedDownloadUrl(row.storage_key, 900);
    if (!url) return res.status(503).json({ error: 'File download is temporarily unavailable', code: 'storage_unavailable' });
    // Signing can suspend while credentials resolve. Do not release a bearer
    // token if a current assignment, visibility, row, key, or tombstone
    // changed while suspended. Existing links remain subject to their TTL.
    const current = await loadDownloadRow(req.params.attachmentId);
    if (!canDownload(req, current) || ['id','request_id','storage_key','visibility','user_id','consultant_assigned_id']
        .some(field => current[field] !== row[field])
        || !isBusinessLaunchRequestKey(current.storage_key, String(current.request_id), scopePracticeObjectKey)) {
      return res.status(404).json({ error: 'Attachment not found' });
    }
    res.set('Cache-Control', 'private, no-store');
    return res.json({ url });
  } catch (err) {
    logger.error('Business Launch attachment download failed', { attachmentId: req.params.attachmentId, code: err.code });
    return res.status(500).json({ error: 'Failed to prepare download' });
  }
}

async function deleteAttachment(req, res) {
  try {
    const outcome = await withTransaction(db, async client => {
      // Lock current parent assignment and attachment so concurrent deletion
      // cannot reassign custody or replace the first remover's evidence.
      const { rows } = await client.query(
        `SELECT a.id, a.storage_key, a.uploaded_by, cr.user_id, cr.consultant_assigned_id
           FROM business_launch_attachments a
           JOIN consulting_requests cr ON cr.id = a.request_id
          WHERE a.id = $1 AND a.deleted_at IS NULL FOR UPDATE OF a FOR SHARE OF cr`, [req.params.attachmentId],
      );
      const row = rows[0];
      const type = row && actorType(req, row);
      if (!row || !type) return 'missing';
      if (!isAdmin(req) && String(row.uploaded_by) !== String(req.user.id)) return 'forbidden';
      if (!isBusinessLaunchPrivateKey(row.storage_key)) throw lifecycleError(503, 'attachment_key_unavailable');
      await client.query('UPDATE business_launch_attachments SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1', [row.id, req.user.id]);
      if (!await enqueueStorageDeletion(row.storage_key, 'business_launch_attachment_deleted', { client })) {
        throw lifecycleError(503, 'attachment_cleanup_unavailable');
      }
      return 'deleted';
    }, 'business_launch_attachment_delete');
    if (outcome === 'missing') return res.status(404).json({ error: 'Attachment not found' });
    if (outcome === 'forbidden') return res.status(403).json({ error: 'Only the uploader or an administrator can remove this attachment', code: 'attachment_delete_forbidden' });
    return res.json({ deleted: true });
  } catch (err) {
    logger.error('Business Launch attachment delete failed', { code: err.code });
    return res.status(err.status || 500).json({ error: 'Failed to remove attachment' });
  }
}

module.exports = { uploadAttachment, listAttachments, downloadAttachment, deleteAttachment };
