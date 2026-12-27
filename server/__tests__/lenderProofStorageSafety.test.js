'use strict';
jest.unmock('../utils/transaction');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../services/fileScanService',()=>({assertBufferScanClean:jest.fn(async()=>{})}));
jest.mock('../utils/storage',()=>({generateKey:jest.fn(),uploadFile:jest.fn(),deleteFile:jest.fn(),normalizeStorageKey:key=>key}));
const fs=require('fs'),path=require('path');
const db=require('../db'),storage=require('../utils/storage'),{attachProofToCommitment}=require('../services/lender/proofUploadService'),cleanup=require('../services/storageCleanupService');
const id='00000000-0000-4000-8000-000000000001',owner='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003',another='00000000-0000-4000-8000-000000000004';
const source=letter=>'lender-payment-proofs/'+id+'/'+owner+'/'+letter.repeat(32)+'.pdf';
const old=source('a'),next=source('b'),bytes=Buffer.from('%PDF fixture');
const args={commitmentId:id,lenderUserId:owner,file:{buffer:bytes,size:bytes.length,mimetype:'application/pdf',originalname:'fixture.pdf'},proofReference:'synthetic'};
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
async function fixture(){
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite(),objects=new Map([[old,bytes]]);let fault=null;
 const run=(sql,args)=>pg.query(sql,args);
 await pg.exec(`CREATE TABLE lender_commitments(id uuid PRIMARY KEY,lender_user_id uuid,status text,payment_method text,proof_reference text,proof_submitted_at timestamptz,updated_at timestamptz);
 CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
 CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
 CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
 CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
 CREATE TABLE users(profile_photo_url text);CREATE TABLE marketplace_products(product_image_url text);
 CREATE TABLE qr_codes(logo_url text);CREATE TABLE support_conversation_messages(attachment_url text);`);
 for(const name of ['20261202180000_lender_proof_storage.sql','779_storage_deletion_queue.sql','20261227044600_lender_proof_upload_encryption.sql']) await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
 await run("INSERT INTO lender_commitments(id,lender_user_id,status,payment_method,proof_storage_key) VALUES($1,$2,'reserved','proof',$3),($4,$5,'active','proof',$3)",[id,owner,old,another,other]);
 db.query.mockImplementation(run);
 db.connect.mockImplementation(async()=>({query:async(sql,args)=>{
  if(sql==='COMMIT'&&fault==='rollback'){fault=null;await run('ROLLBACK');throw Error('synthetic rollback');}
  const result=await run(sql,args);
  if(sql==='COMMIT'&&fault==='lost'){fault=null;throw Error('synthetic lost acknowledgement');}
  return result;
 },release:()=>{}}));
 storage.generateKey.mockReturnValue(next);
 storage.uploadFile.mockImplementation(async(k,b)=>{expect((await run('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1',[k])).rows).toHaveLength(1);objects.set(k,b);return k;});
 storage.deleteFile.mockImplementation(async k=>objects.delete(k));
 return {pg,run,objects,setFault:value=>{fault=value;}};
}
beforeEach(()=>jest.clearAllMocks());
pgTest('commit acknowledgement loss retains new proof and old pointer shared by another retained row; replay cannot replace',async()=>{
 const f=await fixture();
 try{
  f.setFault('lost');await expect(attachProofToCommitment(args)).rejects.toThrow('lost acknowledgement');
  expect((await f.run('SELECT status,proof_storage_key,proof_reference FROM lender_commitments WHERE id=$1',[id])).rows[0]).toEqual({status:'awaiting_proof_review',proof_storage_key:next,proof_reference:'synthetic'});
  expect(storage.deleteFile).not.toHaveBeenCalled();
  await expect(attachProofToCommitment(args)).rejects.toMatchObject({status:409});
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
  await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
  expect((await cleanup.processStorageDeletionQueue()).kept).toBe(2);
  expect(f.objects.has(old)).toBe(true);expect(f.objects.has(next)).toBe(true);
 }finally{await f.pg.close();}
},30000);
pgTest('rollback preserves old row and queues only uncommitted new object; owner/state rechecked after put',async()=>{
 const f=await fixture();
 try{
  await expect(attachProofToCommitment({...args,lenderUserId:other})).rejects.toMatchObject({status:404});
  expect(storage.uploadFile).not.toHaveBeenCalled();
  f.setFault('rollback');await expect(attachProofToCommitment(args)).rejects.toThrow('rollback');
  expect((await f.run('SELECT status,proof_storage_key FROM lender_commitments WHERE id=$1',[id])).rows[0]).toEqual({status:'reserved',proof_storage_key:old});
  expect((await f.run('SELECT storage_key FROM storage_deletion_queue')).rows).toEqual([{storage_key:next}]);
  await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
  expect((await cleanup.processStorageDeletionQueue()).deleted).toBe(1);expect(f.objects.has(next)).toBe(false);
  storage.generateKey.mockReturnValue(source('c'));
  storage.uploadFile.mockImplementationOnce(async(k,b)=>{f.objects.set(k,b);await f.run("UPDATE lender_commitments SET status='cancelled' WHERE id=$1",[id]);return k;});
  await expect(attachProofToCommitment(args)).rejects.toMatchObject({status:409});
  expect((await f.run('SELECT proof_storage_key FROM lender_commitments WHERE id=$1',[id])).rows[0].proof_storage_key).toBe(old);
 }finally{await f.pg.close();}
},30000);

pgTest('cleanup protects exact shadow in a retained active commitment and deletes only detached source',async()=>{
 const f=await fixture();
 try{
  const shadow='private/encrypted-lender-proofs/'+'e'.repeat(64)+'.enc';
  await f.run("UPDATE lender_commitments SET proof_encrypted_storage_key=$1,proof_encrypted_payload_format='lender-proof-v2',proof_encrypted_at=NOW(),proof_mime_type='application/pdf',proof_size_bytes=$2 WHERE id=$3",[shadow,bytes.length,another]);
  f.objects.set(shadow,bytes);
  await f.run("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,'fixture',NOW()-interval '1 hour')",[shadow]);
  expect((await cleanup.processStorageDeletionQueue()).kept).toBe(1);expect(f.objects.has(shadow)).toBe(true);
  const dto=require('../services/lender/proofUploadService').presentCommitment((await f.run('SELECT * FROM lender_commitments WHERE id=$1',[another])).rows[0]);
  expect(dto.proof_storage_key).toBe(old);expect(dto).not.toHaveProperty('proof_encrypted_storage_key');expect(dto).not.toHaveProperty('proof_size_bytes');
 }finally{await f.pg.close();}
},30000);
