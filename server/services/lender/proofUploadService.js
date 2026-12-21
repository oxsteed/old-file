'use strict';

const path = require('path');
const { fileTypeFromBuffer } = require('file-type');
const pool = require('../../db');
const AppError = require('../../utils/appError');
const fileScanService = require('../fileScanService');
const { uploadFile, getSignedDownloadUrl, deleteFile } = require('../../utils/storage');

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

function proofFolder(commitmentId, userId) {
  return `lender-payment-proofs/${commitmentId}/${userId}`;
}

async function assertProofFile(file) {
  if (!file) throw new AppError('Proof file is required.', 400, 'validation_failed');
  if (file.size > MAX_BYTES) {
    throw new AppError('Proof file exceeds the maximum size.', 400, 'validation_failed');
  }
  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  const allowedExt = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
  if (ext && !allowedExt.has(ext)) {
    throw new AppError('Unsupported proof file extension.', 400, 'validation_failed');
  }
  const detected = await fileTypeFromBuffer(file.buffer);
  // Sniffed type is required (D-2420): every allowed proof type has magic
  // bytes, so an undetectable buffer is not the declared type.
  const mime = String(detected?.mime || '').toLowerCase();
  if (!ALLOWED_MIME.has(mime)) {
    throw new AppError('Unsupported proof file type.', 400, 'validation_failed');
  }
  file.mimetype = mime;
  try {
    await fileScanService.assertBufferScanClean(file.buffer);
  } catch (scanErr) {
    if (scanErr.code === 'malware_scan_unavailable') {
      throw new AppError('Upload scanning is temporarily unavailable.', 503, 'malware_scan_unavailable');
    }
    throw new AppError('That file could not be accepted.', 400, 'validation_failed');
  }
}

async function attachProofToCommitment({ commitmentId, lenderUserId, file, proofReference }) {
  await assertProofFile(file);
  const { rows } = await pool.query(
    `SELECT id, lender_user_id, status, payment_method, proof_storage_key
       FROM lender_commitments
      WHERE id = $1`,
    [commitmentId],
  );
  const commitment = rows[0];
  if (!commitment || String(commitment.lender_user_id) !== String(lenderUserId)) {
    throw new AppError('Commitment not found.', 404, 'not_found');
  }
  if (commitment.payment_method !== 'proof' || commitment.status !== 'reserved') {
    throw new AppError('This commitment cannot accept proof.', 409, 'lender_commitment_not_confirmable');
  }

  let uploadedKey = null;
  try {
    uploadedKey = await uploadFile(
      file.buffer,
      proofFolder(commitmentId, lenderUserId),
      file.originalname || `lender-proof-${commitmentId}.pdf`,
      file.mimetype,
    );
    if (!uploadedKey) {
      throw new AppError('Secure proof storage is not configured.', 503, 'lender_proof_storage_unavailable');
    }
    const { rows: updated } = await pool.query(
      `UPDATE lender_commitments
          SET status = 'awaiting_proof_review',
              proof_storage_key = $3,
              proof_reference = $4,
              proof_submitted_at = NOW(),
              updated_at = NOW()
        WHERE id = $1 AND lender_user_id = $2
          AND payment_method = 'proof'
          AND status = 'reserved'
        RETURNING *`,
      [commitmentId, lenderUserId, uploadedKey, proofReference || null],
    );
    if (!updated[0]) {
      await deleteFile(uploadedKey).catch(() => {});
      throw new AppError('This commitment cannot accept proof.', 409, 'lender_commitment_not_confirmable');
    }
    if (commitment.proof_storage_key && commitment.proof_storage_key !== uploadedKey) {
      await deleteFile(commitment.proof_storage_key).catch(() => {});
    }
    return updated[0];
  } catch (err) {
    if (uploadedKey) await deleteFile(uploadedKey).catch(() => {});
    throw err;
  }
}

async function mintProofDownloadUrl(storageKey, ttlSeconds = 900) {
  if (!storageKey) return null;
  return getSignedDownloadUrl(storageKey, ttlSeconds);
}

module.exports = {
  attachProofToCommitment,
  mintProofDownloadUrl,
  ALLOWED_MIME,
  MAX_BYTES,
};