'use strict';

jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../services/fileScanService',()=>({assertBufferScanClean:jest.fn(async()=>{})}));
jest.mock('../services/auditService',()=>({...jest.requireActual('../services/auditService'),logAdminAction:jest.fn()}));
jest.mock('../utils/storage',()=>({generateKey:jest.fn(),uploadFile:jest.fn(),getObjectStream:jest.fn(),
  deleteFile:jest.fn(),normalizeStorageKey:k=>k,knownObjectKeyFromUrl:()=>null}));
jest.mock('../services/storageCleanupService',()=>({enqueueStorageDeletion:jest.fn(),refreshStagedUploadReservation:jest.fn()}));
jest.mock('../utils/transaction',()=>({...jest.requireActual('../utils/transaction'),withTransaction:jest.fn()}));
// Synthetic switch only in this test, not a production configuration.
jest.mock('../security/creditDisputeEvidenceUploadEncryption',()=>({
  ...jest.requireActual('../security/creditDisputeEvidenceUploadEncryption'),
  STAGE_CREDIT_DISPUTE_EVIDENCE:true,READ_CREDIT_DISPUTE_EVIDENCE:true,
}));
const {Readable}=require('node:stream');
const crypto=require('node:crypto');
const express=require('express'),request=require('supertest'),multer=require('multer');
const db=require('../db'),storage=require('../utils/storage');
const {withTransaction}=require('../utils/transaction');
const {enqueueStorageDeletion}=require('../services/storageCleanupService');
const {logAdminAction}=require('../services/auditService');
const encryption=require('../security/creditDisputeEvidenceUploadEncryption');
const controller=require('../controllers/oxsteedCreditController');
const {errorHandler}=require('../middleware/errorHandler');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const customer=uuid(1),other=uuid(2),admin=uuid(3),dispute=uuid(4),id=uuid(5);
const source='credit-dispute-evidence/'+'a'.repeat(32)+'.jpg',shadow='private/encrypted-credit-dispute-evidence/'+'b'.repeat(64)+'.enc';
const data=Buffer.from([255,216,255,224,0,41,0,2,255,217]);
const row={id,customer_id:customer,dispute_id:dispute,kind:'file',note:null,original_filename:'fixture.jpg',content_type:'image/jpeg',
  size_bytes:String(data.length),storage_key:source,encrypted_storage_key:shadow,encrypted_payload_format:encryption.FORMAT,encrypted_at:new Date()};
let current,objects,queued,reads,changeAfterRead,parentOwner,parentOwnerAfterRead,parentReads;
beforeEach(()=>{
  jest.clearAllMocks();
  process.env.OXSTEED_KEK='3'.repeat(64);
  process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'fixtureevidence'}));
  process.env.SIGNED_URL_SECRET='synthetic-strict-evidence-link';
  current={...row};objects=new Map([[source,data],[shadow,encryption.seal(data,row,shadow)]]);
  queued=new Set();reads=0;changeAfterRead=null;parentOwner=customer;parentOwnerAfterRead=null;parentReads=0;
  logAdminAction.mockResolvedValue(undefined);
  enqueueStorageDeletion.mockImplementation(async k=>{queued.add(k);return true;});
  storage.generateKey.mockReturnValue(source);
  storage.uploadFile.mockImplementation(async(k,bytes)=>{expect(queued.has(k)).toBe(true);objects.set(k,bytes);return k;});
  storage.getObjectStream.mockImplementation(async k=>objects.has(k)?Readable.from([objects.get(k)]):null);
  withTransaction.mockImplementation(async(pool,fn)=>fn(pool));
  db.query.mockImplementation(async(sql,p)=>{
    if(sql.startsWith('SET LOCAL'))return {};
    if(sql.includes('SELECT id FROM storage_deletion_queue'))return {rows:queued.has(p[0])?[{id:1}]:[]};
    if(sql.includes('SELECT id, customer_id, status FROM oxsteed_credit_disputes')){
      parentReads++;
      if(parentReads===2&&parentOwnerAfterRead)parentOwner=parentOwnerAfterRead;
      return {rows:p[0]===dispute?[{id:dispute,customer_id:parentOwner,status:'open'}]:[]};
    }
    if(sql.includes('WHERE id = $1 AND dispute_id = $2')||sql.includes('WHERE id=$1 AND dispute_id=$2')){
      reads++;
      if(reads===2&&changeAfterRead)current={...current,...changeAfterRead};
      return {rows:current&&p[0]===id&&p[1]===current.dispute_id?[current]:[]};
    }
    if(sql.includes('WHERE dispute_id = $1'))return {rows:current&&p[0]===dispute?[current]:[]};
    if(sql.includes('INSERT INTO oxsteed_credit_dispute_evidence')){
      current={...row,encrypted_storage_key:null,encrypted_payload_format:null,encrypted_at:null,storage_key:p[5]};
      return {rows:[current]};
    }
    if(sql.includes('UPDATE oxsteed_credit_dispute_evidence')){
      expect(p.slice(2)).toEqual([encryption.FORMAT,dispute,customer,source]);
      current={...current,encrypted_storage_key:p[1],encrypted_payload_format:p[2],encrypted_at:new Date()};
      return {rows:[current]};
    }
    return {rows:[]};
  });
});

function app(){
  const a=express();
  // Explicit synthetic identities; actual production route grants remain
  // in routes/admin.js and routes/oxsteedCredit.js and are not modified.
  a.use((req,res,next)=>{const actor=req.headers['x-fixture-user'];if(!actor)return res.sendStatus(401);req.user={id:actor};next();});
  const guard=(req,res,next)=>req.user.id===admin?next():res.sendStatus(403);
  const base='/api/oxsteed-credit/disputes/:disputeId/evidence';
  const adminBase='/api/admin/super/oxsteed-credit/disputes/:disputeId/evidence';
  a.get(base,controller.listMyDisputeEvidence);
  a.post(base,multer({storage:multer.memoryStorage()}).single('file'),controller.submitMyDisputeEvidence);
  a.get(base+'/:evidenceId/download',controller.downloadMyDisputeEvidence);
  a.get(adminBase,guard,controller.listAdminDisputeEvidence);
  a.get(adminBase+'/:evidenceId/download',guard,controller.downloadAdminDisputeEvidence);
  a.use(errorHandler);
  return a;
}
function signedUrl(isAdmin=false,disputeId=dispute,evidenceId=id){
  const exp=Math.floor(Date.now()/1000)+600;
  const sig=crypto.createHmac('sha256',process.env.SIGNED_URL_SECRET).update(`credit-dispute-evidence-download:${disputeId}:${evidenceId}:${exp}`).digest('hex');
  return `/api/${isAdmin?'admin/super/':''}oxsteed-credit/disputes/${disputeId}/evidence/${evidenceId}/download?exp=${exp}&sig=${sig}`;
}
function download(a,url,actor){return request(a).get(url).set('x-fixture-user',actor).buffer(true).parse((res,cb)=>{
  const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>cb(null,Buffer.concat(chunks)));
});}
test('actual customer/admin controller uses id-only signed URLs and private authenticated bytes',async()=>{
  const a=app(),list=await request(a).get(`/api/oxsteed-credit/disputes/${dispute}/evidence`).set('x-fixture-user',customer);
  expect(list.status).toBe(200);
  expect(JSON.stringify(list.body)).not.toContain(source);
  expect(JSON.stringify(list.body)).not.toContain(shadow);
  const owner=await download(a,list.body.evidence[0].downloadUrl,customer);
  expect(owner.status).toBe(200);
  expect(owner.headers['cache-control']).toBe('private, no-store');
  expect(owner.headers['content-type']).toMatch(/image\/jpeg/);
  expect(owner.headers['content-length']).toBe(String(data.length));
  expect(owner.body).toEqual(data);
  expect(logAdminAction).not.toHaveBeenCalled();
  const privileged=await download(a,signedUrl(true),admin);
  expect(privileged.status).toBe(200);
  expect(privileged.body).toEqual(data);
  expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({adminId:admin,targetId:id,
    after:{disputeId:dispute,customerId:customer},throwOnError:true}));
  expect(storage.getObjectStream.mock.calls.map(([k])=>k)).toEqual([shadow,shadow]);
});

test('unsigned, foreign owner, wrong dispute, missing admin standing and corrupt shadow fail before any plaintext',async()=>{
  const a=app();
  const failed=[
    await download(a,signedUrl().replace(/sig=.+/,'sig=invalid'),customer),
    await download(a,signedUrl(),other),
    await download(a,signedUrl(false,uuid(9)),customer),
    await download(a,signedUrl(true),other),
  ];
  expect(failed.map(r=>r.status)).toEqual([403,404,404,403]);
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  objects.set(shadow,Buffer.from('tamper'));
  expect((await download(a,signedUrl(),customer)).status).toBe(503);
  expect(storage.getObjectStream).toHaveBeenCalledWith(shadow);
  expect(storage.getObjectStream).not.toHaveBeenCalledWith(source);
  expect(logAdminAction).not.toHaveBeenCalled();
});

test('strict missing metadata/list, stale owner after decrypt, and failed privileged audit never expose legacy bytes',async()=>{
  const a=app();
  current={...row,encrypted_storage_key:null};
  expect((await request(a).get(`/api/oxsteed-credit/disputes/${dispute}/evidence`).set('x-fixture-user',customer)).status).toBe(503);
  expect((await download(a,signedUrl(),customer)).status).toBe(503);
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  current={...row};reads=0;changeAfterRead={customer_id:other};
  expect((await download(a,signedUrl(),customer)).status).toBe(404);
  current={...row};reads=0;changeAfterRead=null;
  logAdminAction.mockRejectedValueOnce(new Error('synthetic audit failure'));
  const denied=await download(a,signedUrl(true),admin);
  expect(denied.status).toBe(500);
  expect(denied.body.equals(data)).toBe(false);
  expect(storage.getObjectStream).not.toHaveBeenCalledWith(source);
  // Failed audit releases the slot; subsequent permitted requests work.
  expect((await download(a,signedUrl(true),admin)).body).toEqual(data);
});

test('strict scope derives current parent dispute as well as child; changed parent owner stops storage/release',async()=>{
  const a=app();
  parentOwner=other;
  expect((await download(a,signedUrl(),customer)).status).toBe(404);
  expect((await download(a,signedUrl(true),admin)).status).toBe(404);
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  expect(logAdminAction).not.toHaveBeenCalled();
  expect((await request(a).get(`/api/admin/super/oxsteed-credit/disputes/${dispute}/evidence`).set('x-fixture-user',admin)).status).toBe(404);
  parentOwner=customer;parentReads=0;reads=0;parentOwnerAfterRead=other;
  expect((await download(a,signedUrl(true),admin)).status).toBe(404);
  expect(storage.getObjectStream).toHaveBeenCalledWith(shadow);
  expect(logAdminAction).not.toHaveBeenCalled();
});

test('actual submission handler stages intact original and shadow before DTO; same replay creates no new put',async()=>{
  const a=app();current=null;objects.clear();
  const post=()=>request(a).post(`/api/oxsteed-credit/disputes/${dispute}/evidence`)
    .set('x-fixture-user',customer).set('Idempotency-Key','fixture-request').attach('file',data,{filename:'fixture.jpg',contentType:'image/jpeg'});
  const first=await post();
  expect(first.status).toBe(201);
  expect(first.body.replayed).toBe(false);
  expect(queued.has(source)).toBe(true);
  expect(queued.has(current.encrypted_storage_key)).toBe(true);
  expect(objects.get(source)).toEqual(data);
  expect(encryption.open(objects.get(current.encrypted_storage_key),current,current.encrypted_storage_key)).toEqual(data);
  expect(JSON.stringify(first.body)).not.toContain(current.encrypted_storage_key);
  const retry=await post();
  expect(retry.status).toBe(200);
  expect(retry.body.replayed).toBe(true);
  expect(storage.uploadFile).toHaveBeenCalledTimes(2);
  expect(storage.deleteFile).not.toHaveBeenCalled();
});
