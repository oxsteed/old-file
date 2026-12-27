'use strict';
const db=require('../../db');
const storage=require('../../utils/storage');
const encryption=require('../../security/lenderProofUploadEncryption');
const {hasGlobalGrant}=require('../../middleware/adminAuth');
const AppError=require('../../utils/appError');
const {pipeline}=require('node:stream/promises');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
async function assertReviewer(actorId){
 const {rows:[user]}=await db.query(`SELECT role,is_active,COALESCE(totp_enabled,FALSE) AS totp_enabled FROM users WHERE id=$1 AND deleted_at IS NULL`,[actorId]);
 if(!user?.is_active||!user.totp_enabled||!['admin','super_admin'].includes(user.role)||
     (user.role!=='super_admin'&&!await hasGlobalGrant(actorId,'review_lender_participation')))throw new AppError('Permission denied.',403,'forbidden');
}
async function loadProof(id){
 const {rows:[row]}=await db.query(`SELECT id,raise_id,lender_user_id,proof_storage_key,proof_encrypted_storage_key,proof_encrypted_payload_format,proof_encrypted_at,proof_mime_type,proof_size_bytes
   FROM lender_commitments WHERE id=$1 AND payment_method='proof' AND status='awaiting_proof_review'`,[id]);
 if(!row)throw new AppError('Proof not found.',404,'not_found');
 return row;
}
async function downloadProof(req,res,next){
 try{
  if(!encryption.READ_LENDER_PROOF||!UUID.test(String(req.params.commitmentId||'')))throw new AppError('Proof not found.',404,'not_found');
  const actorId=req.user.id,id=req.params.commitmentId;
  await assertReviewer(actorId);
  const row=await loadProof(id);
  const stream=await encryption.downloadShadow({row,storage,authorizeRelease:async()=>{
   await assertReviewer(actorId);
   const current=await loadProof(id);
   if(Object.keys(row).some(key=>String(row[key])!==String(current[key])))throw new AppError('Proof not found.',404,'not_found');
  }});
  const extension={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[row.proof_mime_type];
  res.set({'Content-Type':row.proof_mime_type,'Content-Length':String(row.proof_size_bytes),'Content-Disposition':`attachment; filename="lender-proof.${extension}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
  await pipeline(stream,res);
 }catch(err){if(res.headersSent)res.destroy();else next(err);}
}
module.exports={downloadProof};
