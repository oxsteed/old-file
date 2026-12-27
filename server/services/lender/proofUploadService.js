'use strict';

const path = require('path');
const { fileTypeFromBuffer } = require('file-type');
const pool = require('../../db');
const AppError = require('../../utils/appError');
const fileScanService = require('../fileScanService');
const { uploadFile, getSignedDownloadUrl, generateKey } = require('../../utils/storage');
const { withTransaction } = require('../../utils/transaction');
const { enqueueStorageDeletion, refreshStagedUploadReservation } = require('../storageCleanupService');
const encryption=require('../../security/lenderProofUploadEncryption');
const storage=require('../../utils/storage');
const STAGING_REASON = 'lender-proof-upload';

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

  const originalName = file.originalname || `lender-proof-${commitmentId}.pdf`;
  const uploadedKey = generateKey(proofFolder(commitmentId, lenderUserId), originalName, file.buffer);
  const unavailable = () => new AppError('Secure proof storage is not configured.', 503, 'lender_proof_storage_unavailable');
  if (!uploadedKey || !await enqueueStorageDeletion(uploadedKey, STAGING_REASON)) throw unavailable();
  try {
    if (await uploadFile(uploadedKey, file.buffer, file.mimetype, { originalName }) !== uploadedKey) throw unavailable();
    return await withTransaction(pool, async client => {
      const { rows: reservations } = await client.query(
        `SELECT id FROM storage_deletion_queue WHERE storage_key=$1 AND reason=$2
          AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,
        [uploadedKey, STAGING_REASON],
      );
      if (!reservations.length) throw unavailable();
      const { rows: current } = await client.query(
        `SELECT id, lender_user_id, status, payment_method, proof_storage_key, proof_encrypted_storage_key
           FROM lender_commitments WHERE id=$1 FOR UPDATE`, [commitmentId],
      );
      const locked = current[0];
      if (!locked || String(locked.lender_user_id) !== String(lenderUserId)) {
        throw new AppError('Commitment not found.', 404, 'not_found');
      }
      if (locked.payment_method !== 'proof' || locked.status !== 'reserved') {
        throw new AppError('This commitment cannot accept proof.', 409, 'lender_commitment_not_confirmable');
      }
      const { rows: updated } = await client.query(
        `UPDATE lender_commitments
            SET status='awaiting_proof_review', proof_storage_key=$3,
                proof_reference=$4, proof_submitted_at=NOW(), updated_at=NOW(),
                proof_encrypted_storage_key=NULL,proof_encrypted_payload_format=NULL,proof_encrypted_at=NULL,proof_mime_type=NULL,proof_size_bytes=NULL
          WHERE id=$1 AND lender_user_id=$2 AND payment_method='proof' AND status='reserved'
          RETURNING *`, [commitmentId, lenderUserId, uploadedKey, proofReference || null],
      );
      if (!updated[0]) throw new AppError('This commitment cannot accept proof.', 409, 'lender_commitment_not_confirmable');
      // Queue only the previous reference actually read under the commitment lock.
      if (locked.proof_storage_key && locked.proof_storage_key !== uploadedKey &&
          !await enqueueStorageDeletion(locked.proof_storage_key, 'lender-proof-replaced', { client })) {
        throw unavailable();
      }
      if (locked.proof_encrypted_storage_key &&
          (!encryption.isShadowKey(locked.proof_encrypted_storage_key) ||
           !await enqueueStorageDeletion(locked.proof_encrypted_storage_key,'lender-proof-replaced-shadow',{client}))) throw unavailable();
      if(encryption.STAGE_LENDER_PROOF) return encryption.stageShadow({row:updated[0],bytes:file.buffer,client,storage,queue:enqueueStorageDeletion});
      return updated[0];
    }, 'attach_lender_proof');
  } catch (err) {
    // A commit acknowledgement or put may have been lost. Never delete directly.
    await refreshStagedUploadReservation(uploadedKey, STAGING_REASON);
    throw err;
  }
}

function presentCommitment(row){
  if(!row)return row;
  const {proof_encrypted_storage_key,proof_encrypted_payload_format,proof_encrypted_at,proof_mime_type,proof_size_bytes,...result}=row;
  if(encryption.READ_LENDER_PROOF)delete result.proof_storage_key;
  return result;
}
async function mintProofDownloadUrl(storageKey, ttlSeconds = 900) {
  if (encryption.READ_LENDER_PROOF || !storageKey) return null;
  return getSignedDownloadUrl(storageKey, ttlSeconds);
}

module.exports = {
  attachProofToCommitment,
  presentCommitment,
  mintProofDownloadUrl,
  ALLOWED_MIME,
  MAX_BYTES,
};