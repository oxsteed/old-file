'use strict';

/**
 * #19 (D-1572): private payment-proof uploads for manual Restaurant Credit
 * loads.
 *
 * The customer uploads a receipt photo or PDF (validated by type, magic
 * bytes and the malware scan in validateFileUpload, then stored under a
 * private key — never a public URL). The load request references the
 * upload by id; the restaurant reviewing that request gets a short-lived
 * signed link. Proofs are owned by one customer at one restaurant and can
 * back only one request.
 */

const crypto = require('crypto');
const path = require('path');
const pool = require('../db');
const AppError = require('../utils/appError');
const storage=require('../utils/storage');
const { uploadFile, generateKey, getSignedDownloadUrl } = storage;
const encryption=require('../security/foodWalletProofUploadEncryption');
const { enqueueStorageDeletion, refreshStagedUploadReservation } = require('./storageCleanupService');
const { withTransaction } = require('../utils/transaction');

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_URL_SECONDS = 300;

function assertProofFile(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw new AppError('Choose a photo or PDF of your receipt', 400, 'validation_failed', { file: 'required' });
  }
  if (file.size > MAX_BYTES || file.buffer.length > MAX_BYTES) {
    throw new AppError('This file is larger than 10 MB', 400, 'validation_failed', { file: 'too_large' });
  }
  const mime = String(file.detectedMime || file.mimetype || '').toLowerCase();
  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  if (!ALLOWED_MIME.has(mime) || (ext && !ALLOWED_EXT.has(ext))) {
    throw new AppError('Use a JPG, PNG, WebP or PDF file', 400, 'validation_failed', { file: 'type' });
  }
  return mime;
}

function safeName(name) {
  return String(name || 'receipt').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'receipt';
}

async function uploadProof({ restaurantId, customerId, file }) {
  const mime = assertProofFile(file);
  const { rows } = await pool.query(
    "SELECT id FROM food_restaurants WHERE id = $1 AND status = 'active'",
    [restaurantId],
  );
  if (!rows[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const fileName=safeName(file.originalname);
  const key=generateKey(`food-wallet-load-proofs/${restaurantId}/${customerId}`,fileName,file.buffer);
  const reason='food-wallet-load-proof-upload';
  if(!key||!await enqueueStorageDeletion(key,reason))throw new AppError('Upload failed. Try again.',502,'proof_upload_failed');
  let row;
  try {
    if(await uploadFile(key,file.buffer,mime,{originalName:fileName})!==key)throw new AppError('Upload failed. Try again.',502,'proof_upload_failed');
    row=await withTransaction(pool,async client=>{
      const {rows:reservation}=await client.query(
        `SELECT id FROM storage_deletion_queue WHERE storage_key=$1 AND reason=$2
           AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,[key,reason]);
      if(reservation.length!==1)throw new AppError('Upload failed. Try again.',502,'proof_upload_failed');
      const {rows:active}=await client.query("SELECT id FROM food_restaurants WHERE id=$1 AND status='active' FOR SHARE",[restaurantId]);
      if(!active.length)throw new AppError('Restaurant not found',404,'restaurant_not_found');
      const {rows:inserted}=await client.query(
        `INSERT INTO food_wallet_load_proofs
           (restaurant_id, customer_id, storage_key, mime_type, size_bytes, file_name, sha256)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING *`,
        [restaurantId,customerId,key,mime,file.buffer.length,fileName,sha256]);
      if(!inserted[0])throw new AppError('Upload failed. Try again.',502,'proof_upload_failed');
      return encryption.STAGE_FOOD_WALLET_LOAD_PROOF
        ? await encryption.stageShadow({row:inserted[0],bytes:file.buffer,client,storage,queue:enqueueStorageDeletion})
        : inserted[0];
    },'food_wallet_proof_upload');
  }catch(error){
    // Unknown commit outcome may mean the source is retained. The worker
    // checks the exact durable proof row before removing an expired key.
    await refreshStagedUploadReservation(key,reason);
    throw error;
  }
  return {
    id: row.id,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    fileName: row.file_name,
    createdAt: row.created_at,
  };
}

/** Verifies a proof id belongs to this customer/restaurant and is unused. */
async function assertClaimableProof(client, { proofId, customerId, restaurantId, lock=false }) {
  if (!proofId) return null;
  if (!UUID_RE.test(String(proofId))) {
    throw new AppError('Receipt upload not found', 404, 'proof_upload_not_found');
  }
  const { rows } = await (client || pool).query(
    `SELECT id, request_id FROM food_wallet_load_proofs
      WHERE id = $1 AND customer_id = $2 AND restaurant_id = $3${lock?' FOR UPDATE':''}`,
    [proofId, customerId, restaurantId],
  );
  if (!rows[0]) throw new AppError('Receipt upload not found', 404, 'proof_upload_not_found');
  return rows[0];
}

/** Binds the proof to the request (first request wins; replays are fine). */
async function bindProofToRequest(client, { proofId, requestId }) {
  if (!proofId || !requestId) return false;
  const { rowCount } = await (client || pool).query(
    `UPDATE food_wallet_load_proofs p SET request_id=$2
       FROM food_customer_wallet_load_requests r
      WHERE p.id=$1 AND (p.request_id IS NULL OR p.request_id=$2)
        AND r.id=$2 AND r.proof_upload_id=p.id AND r.customer_id=p.customer_id
        AND r.restaurant_id=p.restaurant_id`,
    [proofId, requestId],
  );
  if (!rowCount) {
    throw new AppError('This receipt is already attached to another request', 409, 'proof_upload_in_use');
  }
  return true;
}

/** Restaurant staff (already access-checked) open a request's proof. */
async function loadBoundProof({restaurantId,requestId}) {
  const {rows}=await pool.query(
    `SELECT p.*
       FROM food_customer_wallet_load_requests r
       JOIN food_wallet_load_proofs p ON p.id=r.proof_upload_id AND p.restaurant_id=r.restaurant_id
          AND p.customer_id=r.customer_id AND p.request_id=r.id
      WHERE r.id=$1 AND r.restaurant_id=$2`,[requestId,restaurantId]);
  if(!rows[0])throw new AppError('Receipt not found',404,'proof_upload_not_found');
  return rows[0];
}
async function signedProofUrlForRequest({restaurantId,requestId,content=false,authorizeRelease}) {
  if(content&&!encryption.READ_FOOD_WALLET_LOAD_PROOF)throw new AppError('Receipt not found',404,'proof_upload_not_found');
  const row=await loadBoundProof({restaurantId,requestId});
  const metadata={mimeType:row.mime_type,fileName:row.file_name};
  if(!encryption.READ_FOOD_WALLET_LOAD_PROOF)
    return {...metadata,url:await getSignedDownloadUrl(row.storage_key,SIGNED_URL_SECONDS),expiresInSeconds:SIGNED_URL_SECONDS};
  if(!encryption.metadataReady(row))throw encryption.failure();
  if(!content)return {...metadata,url:null,downloadAuthenticated:true,sizeBytes:Number(row.size_bytes)};
  const stream=await encryption.downloadShadow({row,storage,authorizeRelease:async()=>{
    if(typeof authorizeRelease!=='function')throw encryption.failure();
    await authorizeRelease();
    const current=await loadBoundProof({restaurantId,requestId});
    for(const field of ['id','restaurant_id','customer_id','request_id','storage_key','mime_type','file_name','size_bytes','sha256','encrypted_storage_key','encrypted_payload_format','encrypted_at']){
      const exact=value=>value==null?null:String(value);
      if(exact(current[field])!==exact(row[field]))throw encryption.failure();
    }
  }});
  return {...metadata,stream,sizeBytes:Number(row.size_bytes)};
}

module.exports = {
  MAX_BYTES,
  assertProofFile,
  uploadProof,
  assertClaimableProof,
  bindProofToRequest,
  signedProofUrlForRequest,
};
