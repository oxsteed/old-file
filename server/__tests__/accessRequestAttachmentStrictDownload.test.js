'use strict';

const {Readable}=require('node:stream');
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../middleware/adminAuth',()=>({...jest.requireActual('../middleware/adminAuth'),lookupGrants:jest.fn(async()=>[{region_id:null}])}));
jest.mock('../utils/storage',()=>({getSignedDownloadUrl:jest.fn(async()=>'/legacy-signed'),getObjectStream:jest.fn()}));
jest.mock('../security/accessRequestAttachmentEncryption',()=>({...jest.requireActual('../security/accessRequestAttachmentEncryption'),READ_ACCESS_REQUEST_ATTACHMENT:true}));
const encryption=require('../security/accessRequestAttachmentEncryption');
const db=require('../db'),storage=require('../utils/storage');
const ring=require('../utils/encryptionKeyring');
const review=require('../services/access/reviewService');
const actor='00000000-0000-4000-8000-000000000001',owner='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
const bytes=Buffer.from('%PDF synthetic');
const row={id:'5',request_id:'9',uploaded_by:owner,file_name:'fixture.pdf',mime_type:'application/pdf',size_bytes:bytes.length,
 storage_key:'access-requests/9/'+'a'.repeat(32)+'.pdf',encrypted_storage_key:'private/encrypted-access-request-attachments/'+'b'.repeat(64)+'.enc',
 encrypted_payload_format:encryption.FORMAT,encrypted_at:new Date('2026-12-01'),restricted:true};
let env,actual,request,user;
beforeEach(()=>{
  jest.clearAllMocks();
  const kek='7'.repeat(64);
  env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'reviewfixture'}))};
  process.env.OXSTEED_KEK=env.OXSTEED_KEK;
  process.env.OXSTEED_DEK_KEYRING=env.OXSTEED_DEK_KEYRING;
  actual={...row};request={id:'9',applicant_id:owner,capability:'helper.offer_services',assigned_reviewer_id:actor};
  user={id:actor,role:'admin',is_active:true,deleted_at:null};
  db.query.mockImplementation(async(sql,args)=>{
    if(sql.includes('FROM users'))return {rows:args[0]===actor?[user]:[]};
    if(sql.includes('FROM access_requests'))return {rows:String(args[0])==='9'?[request]:[]};
    if(sql.includes('FROM access_request_attachments'))return {rows:String(args[0])==='5'&&String(args[1])==='9'?[actual]:[]};
    throw Error('unexpected SQL');
  });
  storage.getObjectStream.mockImplementation(async key=>{
    expect(key).toBe(row.encrypted_storage_key);
    return Readable.from([encryption.seal(bytes,row,key,env)]);
  });
});
afterEach(()=>{delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;});
test('strict metadata no bearer link or key; assigned reviewer decrypts real authenticated bytes',async()=>{
  const meta=await review.attachmentDownload({id:actor},'9','5');
  expect(meta).toEqual({fileName:'fixture.pdf',mimeType:'application/pdf',sizeBytes:bytes.length,downloadUrl:null,downloadAuthenticated:true});
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  const {stream}=await review.attachmentDownload({id:actor},'9','5',{content:true});
  const chunks=[];for await(const chunk of stream)chunks.push(chunk);
  expect(Buffer.concat(chunks)).toEqual(bytes);
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});
test('unassigned restricted reviewer cannot download; super admin may, but self-review still forbidden',async()=>{
  request.assigned_reviewer_id=other;
  await expect(review.attachmentDownload({id:actor},'9','5',{content:true})).rejects.toMatchObject({status:403});
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  user.role='super_admin';
  await expect(review.attachmentDownload({id:actor},'9','5')).resolves.toMatchObject({downloadAuthenticated:true});
  request.applicant_id=actor;
  await expect(review.attachmentDownload({id:actor},'9','5',{content:true})).rejects.toMatchObject({status:404});
});
test.each(['assignment','role','source','request'])('changed %s while decrypting fails before releasing bytes',async change=>{
  storage.getObjectStream.mockImplementationOnce(async key=>{
    const ciphertext=encryption.seal(bytes,row,key,env);
    if(change==='assignment')request.assigned_reviewer_id=other;
    if(change==='role')user.is_active=false;
    if(change==='source')actual.storage_key=actual.storage_key.replace('a'.repeat(32),'c'.repeat(32));
    if(change==='request')request.applicant_id=actor;
    return Readable.from([ciphertext]);
  });
  await expect(review.attachmentDownload({id:actor},'9','5',{content:true})).rejects.toThrow();
  expect(storage.getObjectStream).toHaveBeenCalledTimes(1);
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});
test('missing/corrupt ciphertext fails closed, foreign parent cannot read',async()=>{
  await expect(review.attachmentDownload({id:actor},'8','5',{content:true})).rejects.toMatchObject({status:404});
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  actual.encrypted_storage_key=null;
  await expect(review.attachmentDownload({id:actor},'9','5',{content:true})).rejects.toThrow();
  actual={...row};
  storage.getObjectStream.mockResolvedValueOnce(Readable.from([Buffer.from('corrupt')]));
  await expect(review.attachmentDownload({id:actor},'9','5',{content:true})).rejects.toThrow();
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});

test('actual HTTP controller streams only scoped authorized attachment with no-store and attachment headers',async()=>{
  const express=require('express'),supertest=require('supertest');
  const app=express();
  app.get('/api/admin/access-requests/:id/attachments/:attachmentId/download',
    (req,res,next)=>{req.user={id:actor};next();},require('../controllers/progressiveAccessController').reviewAttachmentDownload);
  const response=await supertest(app).get('/api/admin/access-requests/9/attachments/5/download?content=1').buffer(true)
    .parse((res,cb)=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>cb(null,Buffer.concat(chunks)));});
  expect(response.status).toBe(200);
  expect(response.body).toEqual(bytes);
  expect(response.headers['content-disposition']).toBe('attachment; filename="fixture.pdf"');
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  request.assigned_reviewer_id=other;
  const denied=await supertest(app).get('/api/admin/access-requests/9/attachments/5/download?content=1');
  expect(denied.status).toBe(403);
  expect(denied.body.code).toBe('attachment_restricted');
  expect(storage.getObjectStream).toHaveBeenCalledTimes(1);
});

test('disabled reader preserves legacy signed link and refuses content before querying or storage',async()=>{
  encryption.READ_ACCESS_REQUEST_ATTACHMENT=false; // explicit test injection only; source constant remains false
  try{
    const meta=await review.attachmentDownload({id:actor},'9','5');
    expect(meta).toEqual({fileName:'fixture.pdf',mimeType:'application/pdf',sizeBytes:bytes.length,downloadUrl:'/legacy-signed'});
    const calls=db.query.mock.calls.length;
    await expect(review.attachmentDownload({id:actor},'9','5',{content:true})).rejects.toMatchObject({status:404});
    expect(db.query).toHaveBeenCalledTimes(calls);
    expect(storage.getObjectStream).not.toHaveBeenCalled();
  }finally{encryption.READ_ACCESS_REQUEST_ATTACHMENT=true;}
});
