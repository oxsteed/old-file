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
const storage = require('../../utils/storage');
const { uploadFile, generateKey, getSignedDownloadUrl } = storage;
const encryption = require('../../security/accessRequestAttachmentEncryption');
const { enqueueStorageDeletion, refreshStagedUploadReservation } = require('../storageCleanupService');
const access = require('./accessService');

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

// What the content sniffer may report for an allowed file, bound to the
// extension family: a sniffed type that does not match the extension is
// refused, so a renamed file cannot ride an innocent extension. Modern
// Office files sniff as zip; legacy .doc/.xls are OLE2 compound files and
// sniff as application/x-cfb (magic D0 CF 11 E0), allowed only for those
// two extensions and stored under their Office MIME type, never x-cfb.
// Plain text and CSV have no magic bytes, so any sniffed type on a
// .txt/.csv is a mismatch. Anything executable, script-like, or a
// non-office archive is refused even when the extension looks innocent.
const SNIFFED_BY_EXTENSION = Object.freeze({
  pdf: new Set(['application/pdf']),
  png: new Set(['image/png']),
  jpg: new Set(['image/jpeg']),
  jpeg: new Set(['image/jpeg']),
  webp: new Set(['image/webp']),
  gif: new Set(['image/gif']),
  txt: new Set(),
  csv: new Set(),
  doc: new Set(['application/x-cfb']),
  docx: new Set(['application/zip']),
  xls: new Set(['application/x-cfb']),
  xlsx: new Set(['application/zip']),
});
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
  if (!detected && !['txt', 'csv'].includes(extension)) {
    // Magic-byte types must sniff as themselves (D-2420); an undetectable
    // buffer renamed .pdf/.png/.docx is refused, not trusted by extension.
    throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
  }
  if (!detected && ['txt', 'csv'].includes(extension)) {
    // Plain text has no magic bytes: require decodable text without NULs
    // so a binary cannot ride a .txt extension.
    if (buffer.includes(0)) {
      throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
    }
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
    }
  }
  if (detected) {
    const allowed = SNIFFED_BY_EXTENSION[extension];
    if (SNIFFED_REJECTED.has(detected.mime) || !allowed || !allowed.has(detected.mime)) {
      throw err(400, 'validation_failed', 'That file type cannot be attached.', { fields: { file: 'type_not_allowed' } });
    }
    // Zip and CFB are container formats, not the document type: store the
    // extension's Office MIME type so downloads and previews name the
    // document, not its container.
    if (detected.mime === 'application/zip' || detected.mime === 'application/x-cfb') {
      return EXTENSION_MIME[extension];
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
  const fileScanService = require('../fileScanService');
  try {
    await fileScanService.assertBufferScanClean(file.buffer);
  } catch (scanErr) {
    if (scanErr.code === 'malware_scan_unavailable') {
      throw err(503, 'malware_scan_unavailable', 'Upload scanning is temporarily unavailable. Please retry.');
    }
    throw err(400, 'validation_failed', 'That file could not be accepted.', { fields: { file: 'blocked' } });
  }
  const assertCapacity = async (client, row) => {
    assertEditable(row);
    const { rows: counted } = await client.query(
      'SELECT COUNT(*)::bigint AS n FROM access_request_attachments WHERE request_id = $1',
      [row.id],
    );
    if (Number(counted[0].n) >= MAX_ATTACHMENTS) {
      throw err(409, 'attachments_full', 'This application already has the maximum number of files.', { fields: { file: 'too_many' } });
    }
  };
  // Short preflight, before any put. The same owner/state/capacity is checked
  // again under the authoritative request lock at insertion time.
  const request = await access._internal.tx(async client => {
    const row = await loadOwnRequest(client, applicantId, requestId);
    await assertCapacity(client, row);
    return row;
  });
  // The legacy writer remains byte-for-byte unchanged while OFF. A future
  // staged writer may not fall back to its unconditional original PUT.
  if(encryption.STAGE_ACCESS_REQUEST_ATTACHMENT)encryption.requireConditionalStorage(storage);
  const storageKey = generateKey(`access-requests/${request.id}`, fileName, file.buffer);
  const reason = 'access-request-attachment-upload';
  const staged=encryption.STAGE_ACCESS_REQUEST_ATTACHMENT, reservationReason=staged?encryption.CONDITIONAL_HOLD:reason;
  if (!storageKey || !(staged?await encryption.reserveConditionalKey(pool,storageKey):await enqueueStorageDeletion(storageKey, reason))) {
    throw err(500, 'internal_error', 'The file could not be stored.');
  }
  try {
    if (!encryption.STAGE_ACCESS_REQUEST_ATTACHMENT && await uploadFile(storageKey, file.buffer, mimeType, { originalName: fileName }) !== storageKey) {
      throw err(500, 'internal_error', 'The file could not be stored.');
    }
    return await access._internal.tx(async client => {
      const { rows: reservation } = await client.query(
        `SELECT id FROM storage_deletion_queue
          WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL
            AND not_before > clock_timestamp() FOR UPDATE`, [storageKey, reservationReason]);
      if (reservation.length !== 1) throw err(500, 'internal_error', 'The file could not be stored.');
      const row = await loadOwnRequest(client, applicantId, requestId);
      await assertCapacity(client, row);
      // Stage only under the authoritative applicant, editable-state and
      // durable reservation locks. Legacy OFF still writes before this
      // transaction, exactly as before.
      if(encryption.STAGE_ACCESS_REQUEST_ATTACHMENT) {
        await encryption.putExactConditional({storage,key:storageKey,bytes:file.buffer,contentType:mimeType,originalName:fileName});
        await encryption.promoteConditionalReservation(client,storageKey,reason);
      }
      const { rows } = await client.query(
        `INSERT INTO access_request_attachments (request_id, file_name, mime_type, size_bytes, storage_key, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [row.id, fileName, mimeType, file.buffer.length, storageKey, applicantId],
      );
      const attachment = encryption.STAGE_ACCESS_REQUEST_ATTACHMENT
        ? await encryption.stageShadow({row:rows[0],bytes:file.buffer,client,storage,queue:enqueueStorageDeletion,reserve:key=>encryption.reserveConditionalKey(pool,key)})
        : rows[0];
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
      return { status: 201, body: { attachment: toMetadata(attachment) } };
    });
  } catch (error) {
    // An uncertain COMMIT may already have a durable reference; never
    // directly remove the bytes. Do not override a later detach reservation.
    if(!staged)await refreshStagedUploadReservation(storageKey, reason);
    throw error;
  }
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
    // Queue the exact released object atomically with the detach. Rollback
    // retains both the row and its bytes; failure to queue aborts the detach.
    for (const key of [attachment.storage_key, attachment.encrypted_storage_key].filter(Boolean)) {
      if (!await enqueueStorageDeletion(key, 'access-request-attachment-detach', { client })) {
        throw err(500, 'internal_error', 'The file could not be removed.');
      }
    }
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
  _internal: { sniffMime },
};
