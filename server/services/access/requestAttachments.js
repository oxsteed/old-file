'use strict';

/**
 * Supporting files on an access application (Group 17 slice 3, 862,
 * D-1040).
 *
 * Metadata only in the table; bytes live in object storage under the
 * storage key. A reviewer reads metadata and downloads through a signed
 * URL; the storage key is never sent to a client.
 *
 * Attachments can only change while the case is not decidable (draft or
 * needs_information), so a reviewer can never decide against evidence
 * they have not seen. Adding or removing a file still bumps the case
 * version and evidence revision, so a reviewer who opened the case
 * before the change gets a version conflict and re-reads instead of
 * deciding on a stale view.
 */

const pool = require('../../db');
const { fileTypeFromBuffer } = require('file-type');
const { uploadFile, getSignedDownloadUrl, deleteFile } = require('../../utils/storage');
const access = require('./accessService');
const logger = require('../../utils/logger');

const { err } = access._internal;

const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

// Extension allowlist: documents, images, plain text. No executables,
// scripts, or archives — an application attachment is supporting evidence,
// not a program.
const EXTENSION_MIME = Object.freeze({
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
});

// What the content sniffer may report for an allowed file. Office files
// sniff as zip; anything executable, script-like, or a non-office archive
// is refused even when the extension looks innocent.
const SNIFFED_ALLOWED = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/zip',
]);
const SNIFFED_ZIP_EXTENSIONS = new Set(['docx', 'xlsx']);
const SNIFFED_REJECTED = new Set([
  'application/x-msdownload',
  'application/x-executable',
  'application/x-mach-binary',
  'application/x-elf',
  'application/x-sh',
  'application/x-csh',
  'text/javascript',
  'application/javascript',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/gzip',
  'application/x-tar',
  'application/x-bzip2',
  'application/x-xz',
]);

function cleanFileName(name) {
  const base = String(name || 'file').split(/[\\/]/).pop().trim();
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 200);
  return cleaned || 'file';
}

function extensionOf(name) {
  const parts = String(name || '').split('.');
  return parts.length > 1 ? parts.pop().toLowerCase() : '';
}

function toMetadata(row) {
  return {
    id: String(row.id),
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    uploadedBy: String(row.uploaded_by),
    uploadedAt: row.created_at,
    // D-1056 (Group 17 slice 6, 878): whether the file is restricted to
    // the assigned reviewer and super_admins. The applicant sees the
    // flag on their own file; the download gate is server-side.
    restricted: !!row.restricted,
    restrictedAt: row.restricted_at || null,
  };
}

async function sniffMime(buffer, extension) {
  let detected = null;
  try {
    detected = await fileTypeFromBuffer(buffer);
  } catch {
    detected = null;
  }
  if (detected) {
    if (SNIFFED_REJECTED.has(detected.mime)) {
      throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
    }
    if (detected.mime === 'application/zip' && !SNIFFED_ZIP_EXTENSIONS.has(extension)) {
      throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
    }
    if (!SNIFFED_ALLOWED.has(detected.mime)) {
      throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
    }
    return detected.mime;
  }
  return EXTENSION_MIME[extension];
}

async function loadOwnRequest(client, applicantId, requestId) {
  if (!/^\d{1,18}$/.test(String(requestId))) throw err(404, 'access_request_not_found', 'Application not found.');
  const { rows } = await client.query(
    'SELECT * FROM access_requests WHERE id = $1 AND applicant_id = $2 FOR UPDATE',
    [requestId, applicantId],
  );
  if (!rows.length) throw err(404, 'access_request_not_found', 'Application not found.');
  return rows[0];
}

function assertEditable(row) {
  if (!['draft', 'needs_information'].includes(row.status)) {
    throw err(409, 'invalid_transition', 'Files can only change while the application is a draft or waiting for information.', { current: row.status });
  }
}

/** Applicant: attach one file. Bumps version + evidence revision (see header). */
async function addAttachment(applicantId, requestId, file) {
  if (!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length) {
    throw err(400, 'validation_failed', 'A file is required.', { fields: { file: 'required' } });
  }
  if (file.buffer.length > MAX_FILE_BYTES) {
    throw err(400, 'validation_failed', 'The file is too large.', { fields: { file: 'too_large' } });
  }
  const fileName = cleanFileName(file.originalname);
  const extension = extensionOf(fileName);
  if (!Object.prototype.hasOwnProperty.call(EXTENSION_MIME, extension)) {
    throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
  }
  const mimeType = await sniffMime(file.buffer, extension);
  return access._internal.tx(async (client) => {
    const row = await loadOwnRequest(client, applicantId, requestId);
    assertEditable(row);
    const { rows: counted } = await client.query(
      'SELECT COUNT(*)::bigint AS n FROM access_request_attachments WHERE request_id = $1',
      [row.id],
    );
    if (Number(counted[0].n) >= MAX_ATTACHMENTS) {
      throw err(409, 'attachments_full', 'This application already has the maximum number of files.', { fields: { file: 'too_many' } });
    }
    const storageKey = await uploadFile(file.buffer, `access-requests/${row.id}`, fileName, mimeType);
    if (!storageKey) throw err(500, 'internal_error', 'The file could not be stored.');
    try {
      const { rows } = await client.query(
        `INSERT INTO access_request_attachments (request_id, file_name, mime_type, size_bytes, storage_key, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [row.id, fileName, mimeType, file.buffer.length, storageKey, applicantId],
      );
      await access._internal.writeDecision(client, row, {
        action: 'attach', toStatus: row.status, actorId: applicantId, actorType: 'applicant',
        note: fileName,
      });
      await client.query(
        `UPDATE access_requests
            SET version = version + 1, evidence_revision = evidence_revision + 1, updated_at = NOW()
          WHERE id = $1`,
        [row.id],
      );
      return { status: 201, body: { attachment: toMetadata(rows[0]) } };
    } catch (e) {
      // The bytes landed but the row did not: remove the orphan so a
      // failed attach leaves nothing behind.
      await deleteFile(storageKey).catch(() => {});
      throw e;
    }
  });
}

/** Applicant: metadata for their own application's files. */
async function listForApplicant(applicantId, requestId, db = pool) {
  if (!/^\d{1,18}$/.test(String(requestId))) throw err(404, 'access_request_not_found', 'Application not found.');
  const { rows: owned } = await db.query(
    'SELECT id FROM access_requests WHERE id = $1 AND applicant_id = $2',
    [requestId, applicantId],
  );
  if (!owned.length) throw err(404, 'access_request_not_found', 'Application not found.');
  const { rows } = await db.query(
    `SELECT * FROM access_request_attachments WHERE request_id = $1 ORDER BY created_at ASC, id ASC`,
    [requestId],
  );
  return rows.map(toMetadata);
}

/** Applicant: remove one of their files (draft / needs_information only). */
async function deleteForApplicant(applicantId, requestId, attachmentId) {
  return access._internal.tx(async (client) => {
    const row = await loadOwnRequest(client, applicantId, requestId);
    assertEditable(row);
    const { rows } = await client.query(
      'SELECT * FROM access_request_attachments WHERE id = $1 AND request_id = $2 FOR UPDATE',
      [attachmentId, row.id],
    );
    const attachment = rows[0];
    if (!attachment) throw err(404, 'attachment_not_found', 'File not found.');
    await client.query('DELETE FROM access_request_attachments WHERE id = $1', [attachment.id]);
    await access._internal.writeDecision(client, row, {
      action: 'detach', toStatus: row.status, actorId: applicantId, actorType: 'applicant',
      note: attachment.file_name,
    });
    await client.query(
      `UPDATE access_requests
          SET version = version + 1, evidence_revision = evidence_revision + 1, updated_at = NOW()
        WHERE id = $1`,
      [row.id],
    );
    // Best effort: a storage miss never fails the removal itself.
    await deleteFile(attachment.storage_key).catch((e) => logger.warn('access attachment storage cleanup failed', { id: attachment.id, error: e.message }));
    return { status: 200, body: { removed: String(attachment.id) } };
  });
}

/** Reviewer reads: metadata only, no storage keys. The caller checks scope. */
async function listMetadata(requestId, db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM access_request_attachments WHERE request_id = $1 ORDER BY created_at ASC, id ASC`,
    [requestId],
  );
  return rows.map(toMetadata);
}

async function getRow(requestId, attachmentId, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM access_request_attachments WHERE id = $1 AND request_id = $2',
    [attachmentId, requestId],
  );
  return rows[0] || null;
}

module.exports = {
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  EXTENSION_MIME,
  toMetadata,
  addAttachment,
  listForApplicant,
  deleteForApplicant,
  listMetadata,
  getRow,
  getSignedDownloadUrl,
};
