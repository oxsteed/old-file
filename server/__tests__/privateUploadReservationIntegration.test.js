'use strict';
// Integrated worker must retain every reviewed private family after merging
// the common queue lock. Real disposable PG + synthetic storage only.
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../utils/transaction',()=>({...jest.requireActual('../utils/transaction'),withTransaction:jest.fn()}));
jest.mock('../utils/storage',()=>({deleteFile:jest.fn(),normalizeStorageKey:k=>k}));
const fs=require('fs'),path=require('path'),db=require('../db'),storage=require('../utils/storage');
const {withTransaction}=require('../utils/transaction');
const {processStorageDeletionQueue,refreshStagedUploadReservation}=require('../services/storageCleanupService');
const resume=require('../security/careerResumeEncryption');
const owner='00000000-0000-4000-8000-000000000001';
const privateKeys=[
 'restaurants/21/staff-documents/'+owner+'/'+'a'.repeat(32)+'.pdf',
 'restaurants/21/sop-signatures/'+owner+'/'+'b'.repeat(32)+'.png',
 'private/encrypted-staff-documents/'+'c'.repeat(64)+'.enc',
 'restaurant-support-cases/22/'+'d'.repeat(32)+'.png',
 'private/encrypted-restaurant-support-attachments/'+'e'.repeat(64)+'.enc',
 'credit-dispute-evidence/'+'f'.repeat(32)+'.pdf',
 'private/encrypted-credit-dispute-evidence/'+'0'.repeat(64)+'.enc',
 'career-resumes/'+owner+'/'+'1'.repeat(32)+'.pdf',
 'private/encrypted-career-resumes/'+'2'.repeat(64)+'.enc',
 'access-requests/1/'+'6'.repeat(32)+'.pdf',
 'private/encrypted-access-request-attachments/'+'7'.repeat(64)+'.enc',
 'food-wallet-load-proofs/21/'+owner+'/'+'9'.repeat(32)+'.pdf',
 'private/encrypted-food-wallet-load-proofs/'+'a'.repeat(64)+'.enc',
 'franchise-documents/'+owner+'/'+'c'.repeat(32)+'.pdf',
 'private/encrypted-franchise-application-documents/'+'d'.repeat(64)+'.enc',
 'lender-payment-proofs/00000000-0000-4000-8000-000000000002/'+owner+'/'+'d'.repeat(32)+'.pdf',
 'private/encrypted-lender-proofs/'+'f'.repeat(64)+'.enc',
 'private/encrypted-restaurant-sop-signatures/'+'a'.repeat(64)+'.enc',
 'franchise-standards/signatures/'+owner+'/'+'e'.repeat(32)+'.png',
 'private/encrypted-franchise-standard-signatures/'+'b'.repeat(64)+'.enc',
];
const reasons=['restaurant-staff-document-staged','restaurant-sop-signature-staged','staff-document-encryption-staged','restaurant-support-attachment-upload','restaurant-support-attachment-encryption-staged','credit-dispute-evidence-upload','credit-evidence-encryption-staged','career_resume_upload_staged','career_resume_encryption_staged','access-request-attachment-upload','access-request-attachment-encryption-staged','food-wallet-load-proof-upload','food-wallet-load-proof-encryption-staged','franchise-application-document-upload','franchise-application-document-shadow','lender-proof-upload','lender-proof-shadow','sop-signature-shadow','franchise-standard-signature-staged','franchise-standard-signature-shadow'];
test('all exact private families share row lock and no lookalike prefix gets private special handling',async()=>{
 const rows=privateKeys.map((storage_key,i)=>({storage_key,id:i+1,reason:reasons[i],attempts:0}));
 const lookalike='restaurants/21/staff-documents-other/x';rows.push({storage_key:lookalike,id:privateKeys.length+1,reason:'ordinary',attempts:0});
 withTransaction.mockImplementation(async(_pool,fn)=>fn(db));storage.deleteFile.mockClear();
 db.query.mockImplementation(async(sql,args=[])=>{
  if(sql.includes('SELECT id, storage_key, attempts, reason'))return {rows};
  if(sql.includes('SELECT id, storage_key, reason')){expect(sql).toContain('FOR UPDATE');expect(sql).toContain('not_before <= clock_timestamp()');return {rows:rows.filter(r=>r.id===args[0]&&r.storage_key===args[1])};}
  if(sql.includes('SELECT 1 FROM career_resume_objects'))return {rows:[{}]}; // exact mapped shadow is retained.
  if(sql.includes('SELECT 1 FROM career_profiles'))return {rows:[{}]}; // retained canonical source.
  if(sql.includes('SELECT 1 FROM restaurant_staff_documents'))return {rows:privateKeys.slice(0,3).includes(args[0])?[{}]:[]};
  if(sql.includes('SELECT 1 FROM restaurant_support_case_attachments'))return {rows:privateKeys.slice(3,5).includes(args[0])?[{}]:[]};
  if(sql.includes('SELECT 1 FROM franchise_standard_acknowledgments'))return {rows:privateKeys.slice(18,20).includes(args[0])?[{}]:[]};
  if(sql.includes('SELECT 1 FROM restaurant_sop_acknowledgements WHERE signature_encrypted_storage_key='))return {rows:privateKeys[17]===args[0]?[{}]:[]};
  if(sql.includes('SELECT 1 FROM lender_commitments'))return {rows:privateKeys.slice(15,17).includes(args[0])?[{}]:[]};
  if(sql.includes('SELECT 1 FROM franchise_application_documents'))return {rows:privateKeys.slice(13,15).includes(args[0])?[{}]:[]};
  if(sql.includes('SELECT 1 FROM food_wallet_load_proofs'))return {rows:privateKeys.slice(11,13).includes(args[0])?[{}]:[]};
  if(sql.includes('SELECT 1 FROM access_request_attachments'))return {rows:privateKeys.slice(9,11).includes(args[0])?[{}]:[]};
  if(sql.includes('SELECT 1 FROM oxsteed_credit_dispute_evidence'))return {rows:privateKeys.slice(5,7).includes(args[0])?[{}]:[]};
  return {rows:[]};
 });
 const result=await processStorageDeletionQueue();
 expect(result).toEqual({scanned:21,kept:20,deleted:1,failed:0});
 expect(storage.deleteFile.mock.calls).toEqual([[lookalike]]);
 expect(withTransaction).toHaveBeenCalledTimes(20);
});
const pglite=process.env.PGLITE_MODULE;
(pglite?test:test.skip)('actual shared queue retains live staff/SOP, archived support, credit evidence, restricted access attachments, wallet proof, franchise documents, lender proofs, SOP/franchise signatures and held résumé while deleting only exact orphans',async()=>{
 const {PGlite}=require(pglite),pg=new PGlite();
 const [doc,sop,staffShadow,support,supportShadow,credit,creditShadow,source,shadow,accessSource,accessShadow,walletSource,walletShadow,franchiseSource,franchiseShadow,lenderSource,lenderShadow,sopShadow,franchiseSigSource,franchiseSigShadow]=privateKeys;
 const orphan='private/encrypted-restaurant-support-attachments/'+'3'.repeat(64)+'.enc';
 const accessOrphan='private/encrypted-access-request-attachments/'+'8'.repeat(64)+'.enc';
 const walletOrphan='private/encrypted-food-wallet-load-proofs/'+'b'.repeat(64)+'.enc';
 const lenderOrphan='private/encrypted-lender-proofs/'+'1'.repeat(64)+'.enc';
 const franchiseOrphan='private/encrypted-franchise-application-documents/'+'e'.repeat(64)+'.enc';
 const sopOrphan='private/encrypted-restaurant-sop-signatures/'+'c'.repeat(64)+'.enc';
 const franchiseSigOrphan='private/encrypted-franchise-standard-signatures/'+'d'.repeat(64)+'.enc';
 const obsolete='career-resumes/'+owner+'/'+'4'.repeat(32)+'.pdf',obsoleteShadow='private/encrypted-career-resumes/'+'5'.repeat(64)+'.enc';
 const q=async(sql,p=[])=>{const r=await pg.query(sql,p);return {...r,rowCount:r.affectedRows??r.rows.length};};
 try{
  await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/779_storage_deletion_queue.sql'),'utf8'));
  await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227040800_career_resume_encrypted_objects.sql'),'utf8'));
  await pg.exec(`CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
  CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text,signature_encrypted_storage_key text);
  CREATE TABLE franchise_standard_acknowledgments(signature_storage_key text,signature_encrypted_storage_key text);
  CREATE TABLE restaurant_support_case_attachments(file_key text,file_url text,encrypted_storage_key text);
  CREATE TABLE access_request_attachments(storage_key text,encrypted_storage_key text,restricted boolean);
  CREATE TABLE franchise_application_documents(storage_key text,encrypted_storage_key text);
  CREATE TABLE lender_commitments(proof_storage_key text,proof_encrypted_storage_key text);
  CREATE TABLE food_wallet_load_proofs(storage_key text,encrypted_storage_key text);
  CREATE TABLE oxsteed_credit_dispute_evidence(storage_key text,encrypted_storage_key text);
  CREATE TABLE career_profiles(resume_storage_key text);
  CREATE TABLE career_applications(resume_storage_key text,legal_hold boolean);
  CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
  CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
  CREATE TABLE users(profile_photo_url text);
  CREATE TABLE marketplace_products(product_image_url text);
  CREATE TABLE qr_codes(logo_url text);
  CREATE TABLE support_conversation_messages(attachment_url text);`);
  await q('INSERT INTO restaurant_staff_documents VALUES($1,$2,NULL)',[doc,staffShadow]);await q('INSERT INTO restaurant_sop_acknowledgements VALUES($1,$2)',[sop,sopShadow]);
  await q('INSERT INTO franchise_standard_acknowledgments VALUES($1,$2)',[franchiseSigSource,franchiseSigShadow]);
  await q('INSERT INTO restaurant_support_case_attachments VALUES($1,NULL,$2)',[support,supportShadow]);
  await q('INSERT INTO lender_commitments VALUES($1,$2)',[lenderSource,lenderShadow]);
  await q('INSERT INTO franchise_application_documents VALUES($1,$2)',[franchiseSource,franchiseShadow]);
  await q('INSERT INTO food_wallet_load_proofs VALUES($1,$2)',[walletSource,walletShadow]);
  await q('INSERT INTO access_request_attachments VALUES($1,$2,TRUE)',[accessSource,accessShadow]);
  await q('INSERT INTO oxsteed_credit_dispute_evidence VALUES($1,$2)',[credit,creditShadow]);
  await q('INSERT INTO career_applications VALUES($1,TRUE)',[source]);
  const insert=`INSERT INTO career_resume_objects(source_fingerprint,source_owner_id,encrypted_storage_key,content_type,size_bytes,encrypted_payload_format,encrypted_at)
     VALUES($1,$2,$3,'application/pdf',12,$4,NOW())`;
  for(const [s,h] of [[source,shadow],[obsolete,obsoleteShadow]]){
    const id=resume.sourceIdentity(s);
    await q(insert,[id.fingerprint,owner,h,resume.FORMAT]);
  }
  const keys=[...privateKeys,orphan,obsolete,obsoleteShadow,accessOrphan,walletOrphan,franchiseOrphan,lenderOrphan,sopOrphan,franchiseSigOrphan],rs=[...reasons,'restaurant-support-attachment-encryption-staged','career_resume_retention_expired','career_resume_encryption-staged','access-request-attachment-encryption-staged','food-wallet-load-proof-shadow-orphan','franchise-application-document-shadow-orphan','lender-proof-shadow-orphan','sop-signature-shadow-orphan','franchise-standard-signature-shadow-orphan'];
  for(let i=0;i<keys.length;i++)await q("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,NOW()-INTERVAL '1 hour')",[keys[i],rs[i]]);
  db.query.mockImplementation(q);withTransaction.mockReset();withTransaction.mockImplementation(async(_pool,fn)=>{await pg.exec('BEGIN');try{const result=await fn({query:q});await pg.exec('COMMIT');return result;}catch(e){await pg.exec('ROLLBACK');throw e;}});
  storage.deleteFile.mockClear();
  // An outdated staging refresh cannot postpone an explicit retention reason.
  expect(await refreshStagedUploadReservation(obsolete,'career_resume_upload_staged')).toBe(false);
  expect((await q('SELECT reason,not_before<=NOW() AS due FROM storage_deletion_queue WHERE storage_key=$1',[obsolete])).rows[0]).toEqual({reason:'career_resume_retention_expired',due:true});
  const result=await processStorageDeletionQueue();
  expect(result).toMatchObject({failed:0});
  const deleted=storage.deleteFile.mock.calls.map(([k])=>k);
  expect(new Set(deleted)).toEqual(new Set([orphan,obsolete,obsoleteShadow,accessOrphan,walletOrphan,franchiseOrphan,lenderOrphan,sopOrphan,franchiseSigOrphan]));
  expect(deleted.filter(k=>privateKeys.includes(k))).toHaveLength(0);
  expect((await q('SELECT source_fingerprint FROM career_resume_objects')).rows).toEqual([{source_fingerprint:resume.sourceIdentity(source).fingerprint}]);
  expect((await q('SELECT legal_hold,resume_storage_key FROM career_applications')).rows).toEqual([{legal_hold:true,resume_storage_key:source}]);
 }finally{await pg.close();}
},30000);
