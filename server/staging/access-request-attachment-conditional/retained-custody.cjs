'use strict';
const crypto=require('node:crypto');
const ENABLED=false;
const fail=()=>Object.assign(Error('Conditional receipt custody unavailable'),{code:'conditional_receipt_custody_unavailable'});
const need=x=>{if(!x)throw fail();};
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const id=/^[1-9][0-9]{0,18}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SOURCE=/^access-requests\/[1-9][0-9]{0,18}\/[a-f0-9]{32}(\.[a-z0-9]{1,8})?$/;
const SHADOW=/^private\/encrypted-access-request-attachments\/[a-f0-9]{64}\.enc$/;
const fields=['key','profileHash','writeId','sha256','size','contentType','etag','version'];
const same=(x,y)=>x&&y&&fields.every(f=>x[f]===y[f]);
function fixture({adapter,authorize,reserve,authorizeDetach}={}){
 need(process.env.NODE_ENV==='test'&&adapter&&/^[a-f0-9]{64}$/.test(adapter.profileHash)
  &&typeof adapter.putObjectIfAbsent==='function'&&typeof adapter.readExactWithReceipt==='function'
  &&typeof adapter.readVerifiedReceipt==='function'&&typeof authorize==='function'&&typeof reserve==='function');
 const receipts=new WeakSet();
 async function write(key,bytes,contentType){
  need(typeof key==='string'&&(SOURCE.test(key)||SHADOW.test(key))&&Buffer.isBuffer(bytes)&&bytes.length>0);
  // Independent autocommit exclusive reservation must win before the
  // first provider I/O. Never adopt an existing hold or compensate by delete.
  need(await reserve(key)===true);
  const expected=digest(bytes),ack=await adapter.putObjectIfAbsent(key,bytes,{contentType});need(ack?.stored===true);
  const r=await adapter.readExactWithReceipt(key,{size:bytes.length,sha256:expected});
  try{
   need(Buffer.isBuffer(r?.bytes)&&r.bytes.equals(bytes)&&r.receipt?.profileHash===adapter.profileHash
    &&r.receipt.key===key&&r.receipt.sha256===expected&&r.receipt.size===bytes.length&&r.receipt.contentType===contentType);
   const receipt=Object.freeze({...r.receipt});receipts.add(receipt);return receipt;
  }finally{r?.bytes?.fill(0);}
 }
 async function persist(client,scope,kind,receipt){
  // Same in-process object issued only after verified conditional PUT and
  // readback. No arbitrary JSON/historical receipt supplied by external caller.
  need(receipts.has(receipt)&&id.test(scope?.attachmentId)&&id.test(scope?.requestId)&&uuid.test(scope?.applicantId)&&['source','shadow'].includes(kind));
  receipts.delete(receipt); // no second admission even on rollback
  need(kind==='source'?SOURCE.test(receipt.key):SHADOW.test(receipt.key));
  const {rows:[r]}=await client.query('SELECT access_upload_receipt_stage.store($1,$2,$3,$4,$5::jsonb) ok',
   [scope.attachmentId,scope.requestId,scope.applicantId,kind,JSON.stringify(receipt)]);
  need(r?.ok===true);return true;
 }
 async function open(client,scope){
  need(id.test(scope?.attachmentId)&&id.test(scope?.requestId)&&uuid.test(scope?.actorId));
  // Existing runtime resolver, not a newly invented role or generic storage
  // lookup; fixture callback represents this separate mandatory authority.
  const current=await authorize(scope);need(current&&SHADOW.test(current.shadowKey)&&typeof current.scopeFingerprint==='string'&&current.scopeFingerprint.length>0);
  const args=[scope.attachmentId,scope.requestId,scope.actorId];
  const read=async()=>(await client.query('SELECT access_upload_receipt_stage.read_shadow($1,$2,$3) proof',args)).rows[0]?.proof;
  const r=await read();
  need(r&&r.key===current.shadowKey&&r.profileHash===adapter.profileHash);
  const bytes=await adapter.readVerifiedReceipt(r);
  try{
   need(Buffer.isBuffer(bytes)&&bytes.length===r.size&&digest(bytes)===r.sha256);
   const now=await authorize(scope),again=await read();
   need(now&&now.shadowKey===current.shadowKey&&now.scopeFingerprint===current.scopeFingerprint&&same(r,again));
   // Still ciphertext only. Existing AEAD/AAD, exact generation and reviewer
   // release checks must run before any plaintext stream response.
   return bytes;
  }catch(e){bytes?.fill(0);throw fail();}
 }
 async function prepareDetach(client,scope){
  // Actual canonical applicant resolver is a separate mandatory boundary.
  // The detached SQL additionally checks current exact owner/editable row.
  need(typeof authorizeDetach==='function'&&id.test(scope?.attachmentId)&&id.test(scope?.requestId)&&uuid.test(scope?.applicantId)
    &&await authorizeDetach(scope)===true);
  const {rows:[r]}=await client.query('SELECT access_upload_receipt_stage.prepare_detach($1,$2,$3) ok',[scope.attachmentId,scope.requestId,scope.applicantId]);
  need(r?.ok===true);return Object.freeze({prepared:true,objectDeletionAuthorized:false});
 }
 return Object.freeze({write,persist,open,prepareDetach});
}
// Lender uses a separate provider receipt domain and canonical reviewer
// boundary. These callbacks stand for future authoritative locked receipt
// and role queries only; no canonical runtime table or provider is wired here.
const LENDER_SOURCE=/^lender-payment-proofs\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/[a-f0-9]{32}(\.[a-z0-9]{1,8})?$/;
const LENDER_SHADOW=/^private\/encrypted-lender-proofs\/[a-f0-9]{64}\.enc$/;
const LENDER_MIME=new Set(['application/pdf','image/jpeg','image/png','image/webp']);
const LENDER_MAX_SOURCE=10*1024*1024,LENDER_MAX_SHADOW=Math.ceil(Math.ceil(LENDER_MAX_SOURCE/3)*4/3)*4+4096;
const validLenderReceipt=(r,max)=>r&&Object.keys(r).length===fields.length&&fields.every(f=>Object.hasOwn(r,f))
 &&typeof r.etag==='string'&&/^"[^"\r\n\x00-\x1f\x7f]{1,128}"$/.test(r.etag)
 &&(r.version===null||(typeof r.version==='string'&&r.version.length>0&&r.version.length<=1024))
 &&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=max;
function lenderFixture({adapter,loadCustody,loadReviewer,hasGlobalGrant}={}){
 need(process.env.NODE_ENV==='test'&&adapter&&/^[a-f0-9]{64}$/.test(adapter.profileHash)
  &&typeof adapter.readVerifiedReceipt==='function'&&typeof loadCustody==='function'
  &&typeof loadReviewer==='function'&&typeof hasGlobalGrant==='function');
 const review=async actor=>{
  const u=await loadReviewer(actor);
  need(u?.id===actor&&u.is_active===true&&u.totp_enabled===true&&u.deleted_at===null
   &&(u.role==='super_admin'||(u.role==='admin'&&await hasGlobalGrant(actor,'review_lender_participation')===true)));
 };
 const measure=async scope=>{
  const c=await loadCustody(scope),r=c?.row,source=c?.sourceReceipt,shadow=c?.shadowReceipt;
  const ownerKey=LENDER_SOURCE.exec(r?.proof_storage_key||'');
  need(r?.id===scope.commitmentId&&uuid.test(r.raise_id)&&uuid.test(r.lender_user_id)
   &&r.payment_method==='proof'&&r.status==='awaiting_proof_review'&&ownerKey?.[1]===r.id&&ownerKey?.[2]===r.lender_user_id
   &&LENDER_SHADOW.test(r.proof_encrypted_storage_key)&&r.proof_encrypted_payload_format==='lender-proof-v2'
   &&typeof r.proof_encrypted_at==='string'&&r.proof_encrypted_at.length>0
   &&LENDER_MIME.has(r.proof_mime_type)&&Number.isSafeInteger(r.proof_size_bytes)&&r.proof_size_bytes>0
   &&validLenderReceipt(source,LENDER_MAX_SOURCE)&&validLenderReceipt(shadow,LENDER_MAX_SHADOW)
   &&source.key===r.proof_storage_key&&shadow.key===r.proof_encrypted_storage_key
   &&source.profileHash===adapter.profileHash&&shadow.profileHash===adapter.profileHash
   &&source.size===r.proof_size_bytes&&source.contentType===r.proof_mime_type
   &&shadow.contentType==='application/octet-stream'&&Number.isSafeInteger(shadow.size)&&shadow.size>0
   &&/^[a-f0-9]{64}$/.test(source.sha256)&&/^[a-f0-9]{64}$/.test(shadow.sha256)
   &&uuid.test(source.writeId)&&uuid.test(shadow.writeId)&&source.writeId!==shadow.writeId
   &&typeof c.custodyFingerprint==='string'&&/^[a-f0-9]{64}$/.test(c.custodyFingerprint));
  return {fingerprint:JSON.stringify([r.id,r.raise_id,r.lender_user_id,r.payment_method,r.status,
   r.proof_storage_key,r.proof_encrypted_storage_key,r.proof_encrypted_payload_format,r.proof_encrypted_at,
   r.proof_mime_type,r.proof_size_bytes,c.custodyFingerprint,fields.map(f=>source[f]),fields.map(f=>shadow[f])]),
   receipt:Object.freeze({...shadow})};
 };
 async function open(scope){
  need(uuid.test(scope?.commitmentId)&&uuid.test(scope?.actorId));
  // No generic GET or original-file read. Verify *ciphertext* only; a
  // future caller must still authenticate the existing lender AAD and key
  // before returning plaintext. Preserve the original and both receipts.
  const snapshot=Object.freeze({commitmentId:scope.commitmentId,actorId:scope.actorId});
  await review(snapshot.actorId);const current=await measure(snapshot);
  let bytes;
  try{
   bytes=await adapter.readVerifiedReceipt(current.receipt);
   need(Buffer.isBuffer(bytes)&&bytes.length===current.receipt.size&&digest(bytes)===current.receipt.sha256);
   await review(snapshot.actorId);const now=await measure(snapshot);
   need(now.fingerprint===current.fingerprint&&same(now.receipt,current.receipt));
   return bytes;
  }catch{bytes?.fill(0);throw fail();}
 }
 return Object.freeze({open});
}

module.exports=Object.freeze({ENABLED,create:()=>{throw fail();},createLender:()=>{throw fail();},...(process.env.NODE_ENV==='test'?{testOnly:{fixture,lenderFixture}}:{})});
