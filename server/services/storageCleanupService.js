'use strict';

// Review P3-914: delete-on-replace for uploaded files. Callers enqueue the
// old object when they replace it; the cleanup worker deletes queued objects
// after a grace period, skipping any key that is still referenced.
const db = require('../db');
const logger = require('../utils/logger');
const storage = require('../utils/storage');
const { withTransaction } = require('../utils/transaction');
const staffEncryption = require('../security/staffDocumentUploadEncryption');
const accessAttachmentEncryption = require('../security/accessRequestAttachmentEncryption');
const foodWalletProofEncryption=require('../security/foodWalletProofUploadEncryption');
const franchiseDocumentEncryption=require('../security/franchiseApplicationDocumentEncryption');
const creditEvidenceEncryption = require('../security/creditDisputeEvidenceUploadEncryption');
const franchiseStandardSignatureEncryption=require('../security/franchiseStandardSignatureEncryption');
const sopSignatureEncryption=require('../security/restaurantSopSignatureEncryption');
const {isStaffReservationKey}=require('../security/staffUploadReservation');
const {isBusinessLaunchPrivateKey}=require('../security/businessLaunchUploadReservation');
const supportEncryption = require('../security/restaurantSupportAttachmentEncryption');
const {isCareerResumeQueue,resumeReferenced}=require('./careers/resumeReferences');
const resumeEncryption=require('../security/careerResumeEncryption');

const lenderProofEncryption=require('../security/lenderProofUploadEncryption');
const MAX_ATTEMPTS = 8;

// The drain runs by default: the queue only ever holds objects an explicit
// replace/clear/erasure path queued, each deletion waits out a grace period
// and re-verifies references right before deleting. Set
// STORAGE_CLEANUP_ENABLED=false to pause the drain (and the orphan sweep)
// without code changes.
function cleanupEnabled() {
  return String(process.env.STORAGE_CLEANUP_ENABLED || '').trim().toLowerCase() !== 'false';
}

function resolveKey(keyOrUrl) {
  const value = String(keyOrUrl || '').trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) {
    // Absolute URLs: S3 presigned URLs resolve through the bucket allowlist;
    // absolute app-host signed download URLs (/api/storage/files/<key>?...)
    // resolve through the app host check.
    return storage.knownObjectKeyFromUrl(value) || storageKeyFromAppHostUrl(value);
  }
  if (value.startsWith('data:')) return null;
  // Relative signed download URLs minted by getSignedDownloadUrl:
  // /api/storage/files/<key>?exp=..&sig=..
  const downloadKey = storageKeyFromRelativeDownloadPath(value);
  if (downloadKey) return downloadKey;
  return storage.normalizeStorageKey(value);
}

// App host, mirrored from utils/storage.js (LOCAL_PUBLIC_BASE_URL), used to
// recognize absolute signed download URLs minted by getSignedDownloadUrl.
function appHostnames() {
  const hosts = [];
  for (const raw of [process.env.APP_URL, process.env.CLIENT_URL]) {
    try {
      const host = new URL(String(raw || '').trim().replace(/\/$/, '')).hostname.toLowerCase();
      if (host) hosts.push(host);
    } catch { /* not a URL */ }
  }
  return hosts;
}

// Extract the storage key from an absolute app-host download URL such as
// https://app.example.com/api/storage/files/<key>?exp=..&sig=.. . Returns
// null for anything else (never resolve keys from untrusted hosts).
function storageKeyFromAppHostUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!appHostnames().includes(url.hostname.toLowerCase())) return null;
  return storageKeyFromDownloadPath(url.pathname);
}

// Extract the storage key from a relative download path such as
// /api/storage/files/<key>?exp=..&sig=.. . Returns null when the path is
// not one of this app's storage download routes.
function storageKeyFromRelativeDownloadPath(value) {
  if (!value.startsWith('/')) return null;
  return storageKeyFromDownloadPath(value.split('?')[0].split('#')[0]);
}

function storageKeyFromDownloadPath(pathname) {
  const match = /^\/api\/storage\/(?:files|public)\/(.+)$/.exec(String(pathname || ''));
  if (!match) return null;
  try {
    // Keys are URI-encoded per segment when minted; slashes are preserved.
    return storage.normalizeStorageKey(decodeURIComponent(match[1]));
  } catch {
    return null;
  }
}

// Never throws: a failed enqueue must not fail the upload that replaced it.
async function enqueueStorageDeletion(keyOrUrl, reason, { client = db, graceHours = 24 } = {}) {
  const key = resolveKey(keyOrUrl);
  if (!key) return false;
  try {
    const scheduled=await client.query(
      `INSERT INTO storage_deletion_queue (storage_key, reason, not_before)
       VALUES ($1, $2, NOW() + ($3::numeric * INTERVAL '1 hour'))
       ON CONFLICT (storage_key) DO UPDATE
         SET reason = EXCLUDED.reason, not_before = EXCLUDED.not_before,
             deleted_at = NULL, attempts = 0, last_error = NULL
         WHERE storage_deletion_queue.reason <> 'access-request-attachment-conditional-unverified'`,
      [key, String(reason || 'replaced').slice(0, 120), graceHours],
    );
    return scheduled?.rowCount!==0;
  } catch (err) {
    logger.warn('Failed to queue replaced file for deletion', { key, reason, error: err.message });
    return false;
  }
}

// Refresh only the same durable staging reservation after a failed or
// uncertain put/commit. Never overwrite a later explicit retention/erase
// reason or recreate a queue row already removed because a reference existed.
async function refreshStagedUploadReservation(key, reason, { client = db, graceHours = 24 } = {}) {
  try {
    const { rows } = await client.query(
      `UPDATE storage_deletion_queue
          SET not_before=NOW()+($3::numeric * INTERVAL '1 hour'),
              deleted_at=NULL, attempts=0, last_error=NULL
        WHERE storage_key=$1 AND reason=$2 RETURNING id`,
      [key, reason, graceHours],
    );
    return rows.length === 1;
  } catch (error) {
    logger.warn('Failed to refresh staged upload reservation', { errorCode: error.code || 'storage_unavailable' });
    return false;
  }
}

// Tables and columns that may still point at a queued object. A key that is
// referenced again (e.g. the owner re-selected it) is dropped from the queue.
// Covers every profile-media column the upload paths can replace or clear,
// plus qr_codes.logo_url (a QR can embed a storage-hosted logo URL), plus
// support_conversation_messages.attachment_url: the retention jobs queue
// attachment objects for deletion, and the drain must not remove one that a
// live (not yet expired) support message still references.
const REFERENCE_CHECKS = [
  ['businesses', 'cover_image_url'],
  ['businesses', 'cover_photo_url'],
  ['businesses', 'logo_url'],
  ['helper_profiles', 'cover_image_url'],
  ['helper_profiles', 'cover_photo_url'],
  ['helper_profiles', 'profile_photo_url'],
  ['users', 'profile_photo_url'],
  ['marketplace_products', 'product_image_url'],
  ['qr_codes', 'logo_url'],
  ['support_conversation_messages', 'attachment_url'],
];

function isCreditEvidenceKey(key) {
  return key.startsWith('credit-dispute-evidence/') || key.startsWith('private/encrypted-credit-dispute-evidence/');
}

function isAccessAttachmentKey(key) {
  return key.startsWith('access-requests/') || key.startsWith('private/encrypted-access-request-attachments/');
}

function isFoodWalletProofKey(key) {
  return key.startsWith('food-wallet-load-proofs/')||key.startsWith('private/encrypted-food-wallet-load-proofs/');
}

function isFranchiseDocumentKey(key){return key.startsWith('franchise-documents/')||key.startsWith('private/encrypted-franchise-application-documents/');}

function isMailDigitalKey(key) {
  return (storage.logicalPracticeObjectKey?.(key)||key).startsWith('private/encrypted-mail-scans/');
}

async function stillReferenced(key, client = db) {
  // Mail scan upload/retention uses the same fenced private reservation.
  // Only an undeleted, still-retained ready scan can protect its exact key.
  if (isMailDigitalKey(key)) {
    const {rows}=await client.query("SELECT 1 FROM oxsteed_mail_digital_scans WHERE encrypted_storage_key=$1 AND state='ready' AND retain_until>clock_timestamp() LIMIT 1",[key]);
    return rows.length>0;
  }
  // Storefront images use stable HTTP references while their underlying
  // restaurant-bound objects remain private. Keep drafts and disabled QR
  // settings too; they may be published or enabled later.
  const storefront = /^restaurant-storefront-images\/(\d+)\/(menu|qr)\/([a-f0-9]{32}\.(?:jpe?g|png|webp|gif))$/.exec(key);
  if (storefront) {
    const [, restaurantId, purpose, name] = storefront;
    const url = `/api/food/restaurants/${restaurantId}/storefront-images/${purpose}/new-${name}`;
    const query = purpose === 'menu'
      ? 'SELECT 1 FROM food_menu_items WHERE restaurant_id=$1 AND image_url=$2 LIMIT 1'
      : "SELECT 1 FROM food_restaurants WHERE id=$1 AND (CASE WHEN settings ? 'externalPaymentQrUrl' THEN settings->>'externalPaymentQrUrl' ELSE settings->>'external_payment_qr_url' END)=$2 LIMIT 1";
    const { rows } = await client.query(query, [restaurantId, url]);
    if (rows.length) return true;
  }
  if((storage.logicalPracticeObjectKey?.(key)||key).startsWith('restaurant-media/')){
    const {rows}=await client.query(`SELECT 1 FROM restaurant_media WHERE storage_key=$1 OR thumbnail_key=$1 OR renditions::jsonb @> jsonb_build_array(jsonb_build_object('storage_key',$1::text))
      UNION ALL SELECT 1 FROM media_post_assets WHERE storage_key=$1 OR thumbnail_key=$1 OR renditions::jsonb @> jsonb_build_array(jsonb_build_object('storage_key',$1::text)) LIMIT 1`,[key]);
    if(rows.length)return true;
  }
  if (isBusinessLaunchPrivateKey(key)) {
    // A source reservation can only be collected after the exact private
    // attachment is absent or tombstoned; never delete a committed live row.
    const { rows } = await client.query('SELECT 1 FROM business_launch_attachments WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1', [key]);
    if (rows.length) return true;
  }
  if(key.startsWith('franchise-standards/signatures/')||key.startsWith('private/encrypted-franchise-standard-signatures/')){
    const {rows}=await client.query('SELECT 1 FROM franchise_standard_acknowledgments WHERE signature_storage_key=$1 OR signature_encrypted_storage_key=$1 LIMIT 1',[key]);
    if(rows.length)return true;
  }
  if(key.startsWith('private/encrypted-restaurant-sop-signatures/')){
    const {rows}=await client.query('SELECT 1 FROM restaurant_sop_acknowledgements WHERE signature_encrypted_storage_key=$1 LIMIT 1',[key]);
    if(rows.length)return true;
  }
  if (isAccessAttachmentKey(key)) {
    const { rows } = await client.query('SELECT 1 FROM access_request_attachments WHERE storage_key=$1 OR encrypted_storage_key=$1 LIMIT 1', [key]);
    if (rows.length) return true;
  }
  if (isFoodWalletProofKey(key)) {
    const {rows}=await client.query('SELECT 1 FROM food_wallet_load_proofs WHERE storage_key=$1 OR encrypted_storage_key=$1 LIMIT 1',[key]);
    if(rows.length)return true;
  }
  if(isFranchiseDocumentKey(key)){
    const {rows}=await client.query('SELECT 1 FROM franchise_application_documents WHERE storage_key=$1 OR encrypted_storage_key=$1 LIMIT 1',[key]);
    if(rows.length)return true;
  }
  if ((key.startsWith('lender-payment-proofs/') || key.startsWith('private/encrypted-lender-proofs/'))) {
    const { rows } = await client.query('SELECT 1 FROM lender_commitments WHERE proof_storage_key=$1 OR proof_encrypted_storage_key=$1 LIMIT 1', [key]);
    if (rows.length) return true;
  }
  // Both the retained original and encrypted shadow are private evidence.
  // The same locked cleanup transaction checks all durable references.
  if (isCreditEvidenceKey(key)) {
    const { rows } = await client.query('SELECT 1 FROM oxsteed_credit_dispute_evidence WHERE storage_key=$1 OR encrypted_storage_key=$1 LIMIT 1', [key]);
    if (rows.length) return true;
  }
  const { rows: restaurantReferences } = await client.query(`SELECT 1 FROM restaurant_staff_documents WHERE (storage_key=$1 OR encrypted_storage_key=$1) AND deleted_at IS NULL UNION ALL SELECT 1 FROM restaurant_sop_acknowledgements WHERE signature_storage_key=$1 LIMIT 1`, [key]);
  if (restaurantReferences.length) return true;
  // New support uploads reserve their private key before writing. Keep any
  // committed attachment, including evidence on an archived case; only an
  // unreferenced reserved object can be removed after its grace period.
  if (key.startsWith('private/encrypted-restaurant-support-attachments/')) {
    const {rows}=await client.query('SELECT 1 FROM restaurant_support_case_attachments WHERE encrypted_storage_key=$1 LIMIT 1',[key]);
    if(rows.length)return true;
  }
  if (key.startsWith('restaurant-support-cases/')) {
    const { rows: supportReferences } = await client.query(
      "SELECT 1 FROM restaurant_support_case_attachments WHERE file_key = $1 OR file_url = 'private://' || $1 LIMIT 1",
      [key],
    );
    if (supportReferences.length) return true;
  }
  for (const [table, column] of REFERENCE_CHECKS) {
    const { rows } = await client.query(
      `SELECT 1 FROM ${table} WHERE ${column} LIKE '%' || $1 LIMIT 1`,
      [key],
    );
    if (rows[0]) return true;
  }
  return false;
}

async function processFencedUploadReservation(row) {
  return withTransaction(db, async client => {
    // Same exact reservation lock as the uploader. If its insert won, its
    // committed reference will be visible before we can remove the object.
    const { rows: locked } = await client.query(
      `SELECT id, storage_key, reason FROM storage_deletion_queue
        WHERE id=$1 AND storage_key=$2 AND deleted_at IS NULL
          AND not_before <= clock_timestamp() AND attempts < $3 FOR UPDATE`,
      [row.id, row.storage_key, MAX_ATTEMPTS],
    );
    if (!locked.length) return 'skipped';
    // An unproved conditional object could be a pre-existing collision.
    // Never turn this new hold into a deletion claim.
    if(locked[0].reason==='access-request-attachment-conditional-unverified')return 'kept';
    if(isMailDigitalKey(row.storage_key)) {
      // A ready object always keeps its durable retention reservation, even
      // if the queue became due early. Do not discard its future deletion.
      const {rows:retained}=await client.query("SELECT retain_until FROM oxsteed_mail_digital_scans WHERE encrypted_storage_key=$1 AND state='ready' AND retain_until>clock_timestamp() LIMIT 1",[row.storage_key]);
      if(retained[0]){
        await client.query("UPDATE storage_deletion_queue SET reason='mail-digital-scan-retention',not_before=$2 WHERE id=$1",[row.id,retained[0].retain_until]);
        return 'kept';
      }
    }
    const career=isCareerResumeQueue(row.storage_key,row.reason)||isCareerResumeQueue(locked[0].storage_key,locked[0].reason);
    const shadow=resumeEncryption.isShadowKey(row.storage_key);
    const source=career&&resumeEncryption.isCanonicalSource(row.storage_key);
    if(source)await resumeEncryption.sourceLock(client,row.storage_key);
    const mappedShadow=shadow?(await client.query('SELECT 1 FROM career_resume_objects WHERE encrypted_storage_key=$1 LIMIT 1',[row.storage_key])).rows.length>0:false;
    if (mappedShadow||(career&&await resumeReferenced(client,row.storage_key))||await stillReferenced(row.storage_key, client)) {
      await client.query('DELETE FROM storage_deletion_queue WHERE id=$1', [row.id]);
      return 'kept';
    }
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
    // A sidecar is removed only by the corresponding unreferenced original
    // cleanup. Never remove a mapped shadow separately, even after account
    // unlink/hold or writer rollback. Both provider acknowledgements precede
    // metadata removal, so an uncertain failure can safely retry.
    const sidecar=source?await resumeEncryption.getSidecar(client,row.storage_key):null;
    await storage.deleteFile(row.storage_key);
    if(sidecar){
      await storage.deleteFile(sidecar.encrypted_storage_key);
      await client.query('DELETE FROM career_resume_objects WHERE source_fingerprint=$1 AND encrypted_storage_key=$2',[sidecar.source_fingerprint,sidecar.encrypted_storage_key]);
    }
    await client.query('UPDATE storage_deletion_queue SET deleted_at=NOW(), last_error=NULL WHERE id=$1', [row.id]);
    return 'deleted';
  }, 'fenced_private_upload_cleanup');
}

async function processStorageDeletionQueue({ limit = 100 } = {}) {
  if (!cleanupEnabled()) return { skipped: true, reason: 'STORAGE_CLEANUP_ENABLED is false' };
  const bounded = Math.max(1, Math.min(Number(limit) || 100, 500));
  const { rows } = await db.query(
    `SELECT id, storage_key, attempts, reason FROM storage_deletion_queue
      WHERE deleted_at IS NULL AND not_before <= NOW() AND attempts < $2
      ORDER BY not_before, id
      LIMIT $1`,
    [bounded, MAX_ATTEMPTS],
  );
  let deleted = 0; let kept = 0; let failed = 0;
  for (const row of rows) {
    try {
      if (isMailDigitalKey(row.storage_key) || row.reason==='restaurant-media-upload-staged' || row.storage_key.startsWith('restaurant-support-cases/') || row.storage_key.startsWith('private/encrypted-restaurant-support-attachments/') || row.storage_key.startsWith('lender-payment-proofs/') || row.storage_key.startsWith('private/encrypted-lender-proofs/') || isCreditEvidenceKey(row.storage_key) || isStaffReservationKey(row.storage_key) || isBusinessLaunchPrivateKey(row.storage_key) || row.storage_key.startsWith('private/encrypted-restaurant-sop-signatures/') || isCareerResumeQueue(row.storage_key,row.reason) || resumeEncryption.isShadowKey(row.storage_key) || isAccessAttachmentKey(row.storage_key) || isFoodWalletProofKey(row.storage_key) || isFranchiseDocumentKey(row.storage_key) || row.storage_key.startsWith('franchise-standards/signatures/') || row.storage_key.startsWith('private/encrypted-franchise-standard-signatures/')) {
        const outcome = await processFencedUploadReservation(row);
        if (outcome === 'kept') kept += 1;
        if (outcome === 'deleted') deleted += 1;
        continue;
      }
      if (await stillReferenced(row.storage_key)) {
        await db.query('DELETE FROM storage_deletion_queue WHERE id = $1', [row.id]);
        kept += 1;
        continue;
      }
      await storage.deleteFile(row.storage_key);
      await db.query('UPDATE storage_deletion_queue SET deleted_at = NOW(), last_error = NULL WHERE id = $1', [row.id]);
      deleted += 1;
    } catch (err) {
      failed += 1;
      await db.query(
        `UPDATE storage_deletion_queue
            SET attempts = attempts + 1, last_error = $2,
                not_before = NOW() + (LEAST(1440, POWER(2, attempts + 1))::int * INTERVAL '1 minute')
          WHERE id = $1`,
        [row.id, String(err.message || err).slice(0, 2000)],
      );
    }
  }
  return { scanned: rows.length, deleted, kept, failed };
}

// Storage prefixes whose objects are fully covered by REFERENCE_CHECKS: every
// DB column that can point at these keys is enumerated there, so a key found
// under one of these prefixes with no referencing row is a genuine orphan
// (e.g. replaced before the deletion queue existed). Gallery and other
// media prefixes are deliberately excluded: their reference columns are not
// enumerated here.
const ORPHAN_SWEEP_PREFIXES = [
  'helper-covers',
  'business-covers',
  'business-logos',
  'avatars',
  'public-uploads/profile-photo',
  'public-uploads/avatar',
  'public-uploads/avatars',
  'public-uploads/business-logo',
  'public-uploads/business-logos',
  'public-uploads/logo',
  'public-uploads/business-cover',
  'public-uploads/business-covers',
  'public-uploads/cover',
  'public-uploads/helper-cover',
  'public-uploads/helper-covers',
  'partner-products',
  'restaurant-storefront-images',
];

// Only the reserved opaque shadow namespace is eligible, and only after
// the separate source-stage gate. A delayed put may land after a previously
// executed compensation deletion; the bounded aged-object sweep requeues it.
// Unknown timestamps, malformed keys or live references are never deleted.
async function sweepEncryptedStaffShadows({ limit = 10, cursor = null } = {}) {
  const result = { scanned: 0, queued: 0, nextCursor: cursor, failed: false };
  if (!staffEncryption.STAGE_STAFF_DOCUMENT_ENCRYPTION || !cleanupEnabled()) return { ...result, skipped: true };
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) return { ...result, failed: true };
  try {
    const page = await storage.listEncryptedStaffShadowPage({ limit, cursor });
    const oldest = Date.now() - 24 * 60 * 60 * 1000;
    for (const candidate of page.objects) {
      result.scanned++;
      const key = candidate.key, modified = candidate.lastModified?.getTime?.();
      if (!staffEncryption.isEncryptedStaffDocumentKey(key) || !Number.isFinite(modified) || modified > oldest) continue;
      const { rows: queued } = await db.query(
        'SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1', [key]);
      if (queued.length || await stillReferenced(key)) continue;
      if (!(await enqueueStorageDeletion(key, 'staff-document-encryption-orphan', { graceHours: 168 })))
        throw new Error('staff shadow orphan queue failed');
      result.queued++;
    }
    result.nextCursor = page.nextCursor;
  } catch (err) {
    // Never advance past a page we could not check; owner can safely retry.
    result.failed = true;
    logger.warn('[storageCleanup] encrypted staff shadow sweep failed', { code: err.code || 'storage_unavailable' });
  }
  return result;
}

// Explicit owner-run page of the reserved shadow namespace only. Never
// sweep legacy support originals or URL-only records. Recover late puts
// after process death without deleting referenced/archived evidence.
async function sweepEncryptedSupportAttachmentShadows({ limit=10,cursor=null }={}){
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  if(!supportEncryption.STAGE_SUPPORT_ATTACHMENT_ENCRYPTION||!cleanupEnabled())return {...result,skipped:true};
  if(!Number.isSafeInteger(limit)||limit<1||limit>10)return {...result,failed:true};
  try{
    const page=await storage.listEncryptedSupportAttachmentShadowPage({limit,cursor});
    const oldest=Date.now()-24*60*60*1000;
    for(const candidate of page.objects){
      result.scanned++;
      const key=candidate.key,modified=candidate.lastModified?.getTime?.();
      if(!supportEncryption.isShadowKey(key)||!Number.isFinite(modified)||modified>oldest)continue;
      const {rows:queued}=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if(queued.length||await stillReferenced(key))continue;
      if(!await enqueueStorageDeletion(key,supportEncryption.REASON,{graceHours:168}))throw Error('Support shadow queue unavailable');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  }catch{result.failed=true;}
  return result;
}
// Opportunistic worker cursor cycles through pages while the process lives.
// Owner command carries its explicit cursor between invocations and is the
// evidence path across restarts; no durable scheduling state is introduced.
let shadowCursor = null;
let shadowInFlight = false;
async function sweepNextEncryptedStaffShadows(limit) {
  if (!staffEncryption.STAGE_STAFF_DOCUMENT_ENCRYPTION || shadowInFlight) return { scanned: 0, queued: 0 };
  shadowInFlight = true;
  try {
    const result = await sweepEncryptedStaffShadows({ limit, cursor: shadowCursor });
    if (!result.failed && !result.skipped) shadowCursor = result.nextCursor;
    return result;
  } finally { shadowInFlight = false; }
}

// Owner-only aged shadow reconciliation; never enumerate original evidence.
async function sweepAccessAttachmentShadows({limit=10,cursor=null}={}) {
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  if(!accessAttachmentEncryption.STAGE_ACCESS_REQUEST_ATTACHMENT || !cleanupEnabled()) return {...result,skipped:true};
  if(!Number.isSafeInteger(limit)||limit<1||limit>10) return {...result,failed:true};
  try {
    const page=await storage.listAccessAttachmentShadowPage({limit,cursor});
    const oldest=Date.now()-24*60*60*1000;
    for(const object of page.objects) {
      result.scanned++;
      const key=object.key, modified=object.lastModified?.getTime?.();
      if(!accessAttachmentEncryption.isShadowKey(key)||!Number.isFinite(modified)||modified>oldest)continue;
      const {rows}=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if(rows.length||await stillReferenced(key))continue;
      if(!await enqueueStorageDeletion(key,'access-request-attachment-shadow-orphan',{graceHours:168}))throw Error('shadow queue unavailable');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  } catch(error) {
    result.failed=true;
    logger.warn('[storageCleanup] access attachment orphan sweep failed',{code:error.code||'storage_unavailable'});
  }
  return result;
}

// Owner-only exact aged shadow reconciliation; never enumerate originals.
async function sweepFoodWalletProofShadows({limit=10,cursor=null}={}){
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  if(!foodWalletProofEncryption.STAGE_FOOD_WALLET_LOAD_PROOF||!cleanupEnabled())return {...result,skipped:true};
  if(!Number.isSafeInteger(limit)||limit<1||limit>10)return {...result,failed:true};
  try{
    const page=await storage.listFoodWalletProofShadowPage({limit,cursor});
    const oldest=Date.now()-24*60*60*1000;
    for(const object of page.objects){
      result.scanned++;
      const key=object.key,modified=object.lastModified?.getTime?.();
      if(!foodWalletProofEncryption.isShadowKey(key)||!Number.isFinite(modified)||modified>oldest)continue;
      const {rows}=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if(rows.length||await stillReferenced(key))continue;
      if(!await enqueueStorageDeletion(key,'food-wallet-load-proof-shadow-orphan',{graceHours:168}))throw Error('shadow queue unavailable');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  }catch(error){result.failed=true;logger.warn('[storageCleanup] food wallet proof shadow sweep failed',{code:error.code||'storage_unavailable'});}
  return result;
}

// Bounded explicit owner-only shadow orphan scan, not a plaintext sweep.
async function sweepFranchiseStandardSignatureShadows({limit=10,cursor=null}={}){
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  if(!franchiseStandardSignatureEncryption.STAGE_FRANCHISE_STANDARD_SIGNATURE||!cleanupEnabled())return {...result,skipped:true};
  if(!Number.isSafeInteger(limit)||limit<1||limit>10)return {...result,failed:true};
  try{
    const page=await storage.listFranchiseStandardSignatureShadowPage({limit,cursor});
    const oldest=Date.now()-24*60*60*1000;
    for(const object of page.objects){
      result.scanned++;
      const key=object.key,modified=object.lastModified?.getTime?.();
      if(!franchiseStandardSignatureEncryption.isShadowKey(key)||!Number.isFinite(modified)||modified>oldest)continue;
      const {rows}=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if(rows.length||await stillReferenced(key))continue;
      if(!await enqueueStorageDeletion(key,'franchise-standard-signature-shadow-orphan',{graceHours:168}))throw Error('shadow queue unavailable');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  }catch(error){result.failed=true;logger.warn('[storageCleanup] franchise standard signature shadow sweep failed',{code:error.code||'storage_unavailable'});}
  return result;
}

async function sweepSopSignatureShadows({limit=10,cursor=null}={}){
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  if(!sopSignatureEncryption.STAGE_SOP_SIGNATURE||!cleanupEnabled())return {...result,skipped:true};
  if(!Number.isSafeInteger(limit)||limit<1||limit>10)return {...result,failed:true};
  try{
    const page=await storage.listSopSignatureShadowPage({limit,cursor});
    const oldest=Date.now()-24*60*60*1000;
    for(const object of page.objects){
      result.scanned++;
      const key=object.key,modified=object.lastModified?.getTime?.();
      if(!sopSignatureEncryption.isShadowKey(key)||!Number.isFinite(modified)||modified>oldest)continue;
      const {rows}=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if(rows.length||await stillReferenced(key))continue;
      if(!await enqueueStorageDeletion(key,'sop-signature-shadow-orphan',{graceHours:168}))throw Error('shadow queue unavailable');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  }catch(error){result.failed=true;logger.warn('[storageCleanup] SOP signature shadow sweep failed',{code:error.code||'storage_unavailable'});}
  return result;
}

async function sweepFranchiseDocumentShadows({limit=10,cursor=null}={}){
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  if(!franchiseDocumentEncryption.STAGE_FRANCHISE_APPLICATION_DOCUMENT||!cleanupEnabled())return {...result,skipped:true};
  if(!Number.isSafeInteger(limit)||limit<1||limit>10)return {...result,failed:true};
  try{
    const page=await storage.listFranchiseDocumentShadowPage({limit,cursor});
    const oldest=Date.now()-24*60*60*1000;
    for(const object of page.objects){
      result.scanned++;
      const key=object.key,modified=object.lastModified?.getTime?.();
      if(!franchiseDocumentEncryption.isShadowKey(key)||!Number.isFinite(modified)||modified>oldest)continue;
      const {rows}=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if(rows.length||await stillReferenced(key))continue;
      if(!await enqueueStorageDeletion(key,'franchise-application-document-shadow-orphan',{graceHours:168}))throw Error('shadow queue unavailable');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  }catch(error){result.failed=true;logger.warn('[storageCleanup] franchise document shadow sweep failed',{code:error.code||'storage_unavailable'});}
  return result;
}

// Exactly two reserved evidence namespaces. Shadow paging may run as
// part of the staged worker; original paging is explicit owner-only and
// never scheduled. Only queue aged exact-shape unreferenced objects.
async function sweepLenderProofShadows({limit=10,cursor=null}={}){
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  if(!lenderProofEncryption.STAGE_LENDER_PROOF||!cleanupEnabled())return {...result,skipped:true};
  if(!Number.isSafeInteger(limit)||limit<1||limit>10)return {...result,failed:true};
  try{
    const page=await storage.listLenderProofShadowPage({limit,cursor});
    const oldest=Date.now()-24*60*60*1000;
    for(const object of page.objects){
      result.scanned++;
      const key=object.key,modified=object.lastModified?.getTime?.();
      if(!lenderProofEncryption.isShadowKey(key)||!Number.isFinite(modified)||modified>oldest)continue;
      const {rows}=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if(rows.length||await stillReferenced(key))continue;
      if(!await enqueueStorageDeletion(key,'lender-proof-shadow-orphan',{graceHours:168}))throw Error('shadow queue unavailable');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  }catch(error){result.failed=true;logger.warn('[storageCleanup] lender proof shadow sweep failed',{code:error.code||'storage_unavailable'});}
  return result;
}

async function sweepEncryptedCreditEvidenceShadows(options = {}) {
  return sweepCreditEvidenceOrphans(false,options);
}
async function sweepCreditEvidenceSourceOrphans(options = {}) {
  return sweepCreditEvidenceOrphans(true,options);
}
async function sweepCreditEvidenceOrphans(source, { limit = 10, cursor = null } = {}) {
  const result = { scanned: 0, queued: 0, nextCursor: cursor, failed: false };
  if (!creditEvidenceEncryption.STAGE_CREDIT_DISPUTE_EVIDENCE || !cleanupEnabled()) return { ...result, skipped: true };
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) return { ...result, failed: true };
  try {
    const page = source ? await storage.listCreditEvidenceSourcePage({limit,cursor}) : await storage.listEncryptedCreditEvidenceShadowPage({limit,cursor});
    const oldest = Date.now() - 24*60*60*1000;
    for (const candidate of page.objects) {
      result.scanned++;
      const key=candidate.key, modified=candidate.lastModified?.getTime?.();
      if (!(source ? creditEvidenceEncryption.isSourceKey(key) : creditEvidenceEncryption.isShadowKey(key)) || !Number.isFinite(modified) || modified>oldest) continue;
      const { rows: queued }=await db.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1',[key]);
      if (queued.length || await stillReferenced(key)) continue;
      if (!await enqueueStorageDeletion(key,source?'credit-dispute-evidence-source-orphan':'credit-dispute-evidence-shadow-orphan',{graceHours:168})) throw new Error('shadow orphan queue failed');
      result.queued++;
    }
    result.nextCursor=page.nextCursor;
  } catch(error) {
    result.failed=true;
    logger.warn('[storageCleanup] credit evidence orphan sweep failed',{source,code:error.code||'storage_unavailable'});
  }
  return result;
}
let creditEvidenceCursor=null, creditEvidenceSweepInFlight=false;
async function sweepNextEncryptedCreditEvidenceShadows(limit) {
  if (!creditEvidenceEncryption.STAGE_CREDIT_DISPUTE_EVIDENCE || creditEvidenceSweepInFlight || limit<1) return {scanned:0,queued:0};
  creditEvidenceSweepInFlight=true;
  try {
    const result=await sweepEncryptedCreditEvidenceShadows({limit,cursor:creditEvidenceCursor});
    if(!result.failed&&!result.skipped)creditEvidenceCursor=result.nextCursor;
    return result;
  } finally {creditEvidenceSweepInFlight=false;}
}

// Orphan-scanning sweeper (P3-6-F03): finds storage objects under the
// profile-media prefixes that no DB row references and enqueues them for
// deletion with a long grace period. Deletion itself still goes through the
// normal drain, which re-verifies references right before deleting. Never
// throws: a failed prefix is skipped and reported.
async function sweepOrphanedProfileMedia({ limit = 500, graceHours = 168 } = {}) {
  if (!cleanupEnabled()) return { skipped: true, reason: 'STORAGE_CLEANUP_ENABLED is false' };
  const bounded = Math.max(1, Math.min(Number(limit) || 500, 2000));
  // Reserve only a small part of the existing bounded sweep for this
  // family; hard-OFF means no new object-store requests in today's runtime.
  const shadow = await sweepNextEncryptedStaffShadows(Math.min(10, bounded));
  const creditShadow=await sweepNextEncryptedCreditEvidenceShadows(Math.min(10,bounded-shadow.scanned));
  let scanned = shadow.scanned+creditShadow.scanned;
  let queued = shadow.queued+creditShadow.queued;
  for (const prefix of ORPHAN_SWEEP_PREFIXES) {
    if (scanned >= bounded) break;
    let keys = [];
    try {
      keys = await storage.listKeysByPrefix(prefix, { limit: bounded - scanned });
    } catch (err) {
      logger.warn('[storageCleanup] orphan sweep listing failed', { prefix, error: err.message });
      continue;
    }
    if (!keys.length) continue;
    let alreadyQueued = new Set();
    try {
      const { rows } = await db.query(
        `SELECT storage_key FROM storage_deletion_queue
          WHERE deleted_at IS NULL AND storage_key = ANY($1::text[])`,
        [keys],
      );
      alreadyQueued = new Set(rows.map((r) => r.storage_key));
    } catch (err) {
      logger.warn('[storageCleanup] orphan sweep queue lookup failed', { prefix, error: err.message });
    }
    for (const key of keys) {
      if (scanned >= bounded) break;
      scanned += 1;
      if (alreadyQueued.has(key)) continue;
      try {
        if (await stillReferenced(key)) continue;
        if (await enqueueStorageDeletion(key, 'orphan_sweep', { graceHours })) queued += 1;
      } catch (err) {
        logger.warn('[storageCleanup] orphan sweep check failed', { key, error: err.message });
      }
    }
    if (scanned >= bounded) break;
  }
  return { scanned, queued };
}

module.exports = { sweepFranchiseStandardSignatureShadows, sweepSopSignatureShadows, sweepLenderProofShadows, sweepFranchiseDocumentShadows, sweepFoodWalletProofShadows, sweepAccessAttachmentShadows, sweepEncryptedStaffShadows, sweepEncryptedSupportAttachmentShadows, sweepEncryptedCreditEvidenceShadows, sweepCreditEvidenceSourceOrphans, enqueueStorageDeletion, refreshStagedUploadReservation, processStorageDeletionQueue, sweepOrphanedProfileMedia, cleanupEnabled, resolveKey, MAX_ATTEMPTS };
