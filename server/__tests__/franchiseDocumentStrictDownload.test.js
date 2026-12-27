'use strict';
const express=require('express'),request=require('supertest'),{Readable}=require('node:stream');
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../middleware/adminAuth',()=>({...jest.requireActual('../middleware/adminAuth'),hasGlobalGrant:jest.fn(async()=>true)}));
jest.mock('../utils/storage',()=>({getSignedDownloadUrl:jest.fn(async()=>'/synthetic-signed'),getObjectStream:jest.fn()}));
jest.mock('../security/franchiseApplicationDocumentEncryption',()=>({...jest.requireActual('../security/franchiseApplicationDocumentEncryption'),READ_FRANCHISE_APPLICATION_DOCUMENT:true}));
const db=require('../db'),storage=require('../utils/storage'),{hasGlobalGrant}=require('../middleware/adminAuth');
const encryption=require('../security/franchiseApplicationDocumentEncryption'),ring=require('../utils/encryptionKeyring');
const controller=require('../controllers/franchiseController');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const applicant=uuid(1),owner=uuid(2),hq=uuid(3),id=uuid(4),docId=uuid(5);
const bytes=Buffer.from('%PDF synthetic identity');
const row={id:docId,application_id:id,category:'identity',file_name:'fixture.pdf',mime_type:'application/pdf',file_size_bytes:bytes.length,uploaded_by:applicant,
 storage_key:'franchise-documents/'+id+'/'+'a'.repeat(32)+'.pdf',encrypted_storage_key:'private/encrypted-franchise-application-documents/'+'b'.repeat(64)+'.enc',
 encrypted_payload_format:encryption.FORMAT,encrypted_at:new Date('2026-12-01')};
let actual,application,users,env;
const app=express();
app.use((req,res,next)=>{req.user={id:req.get('x-actor')||owner,role:req.get('x-role')||'customer'};next();});
app.get('/my-applications/:id/documents/:docId/download-url',(req,res)=>controller.getDocumentDownloadUrl(req,res));
app.get('/applications/:id/documents/:docId/download-url',(req,res)=>controller.getDocumentDownloadUrl(req,res,{asAdmin:true}));
const fetch=(actor=owner,{admin=false,content=true,applicationId=id,documentId=docId,role}={})=>request(app).get((admin?'/applications/':'/my-applications/')+applicationId+'/documents/'+documentId+'/download-url'+(content?'?content=1':'')).set('x-actor',actor).set('x-role',role||(admin?'admin':'customer'));
beforeEach(()=>{
 jest.clearAllMocks();actual={...row};application={id,applicant_user_id:applicant,owner_user_id:owner,status:'approved'};
 users=new Map([applicant,owner,hq].map(actor=>[actor,{id:actor,role:actor===hq?'admin':'customer',is_active:true,deleted_at:null,totp_enabled:actor===hq}]));
 const kek='5'.repeat(64);env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'franchisefixture'}))};
 process.env.OXSTEED_KEK=env.OXSTEED_KEK;process.env.OXSTEED_DEK_KEYRING=env.OXSTEED_DEK_KEYRING;
 hasGlobalGrant.mockResolvedValue(true);
 db.query.mockImplementation(async(sql,args)=>{
  if(sql.includes('FROM users'))return {rows:users.has(args[0])?[users.get(args[0])]:[]};
  if(sql.includes('FROM franchise_applications'))return {rows:args[0]===id?[application]:[]};
  if(sql.includes('FROM franchise_application_documents'))return {rows:args[0]===actual.id&&args[1]===actual.application_id?[actual]:[]};
  throw Error('Unexpected query');
 });
 storage.getObjectStream.mockImplementation(async key=>{expect(key).toBe(row.encrypted_storage_key);return Readable.from([encryption.seal(bytes,row,key,env)]);});
});
afterEach(()=>{delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;});
test('strict metadata has no bearer or shadow pointer; current owner and globally granted HQ download exact bytes',async()=>{
 const meta=await fetch(owner,{content:false});
 expect(meta.status).toBe(200);expect(meta.body).toEqual({download_url:null,download_authenticated:true,file_name:'fixture.pdf',mime_type:'application/pdf',size_bytes:bytes.length});
 expect(storage.getObjectStream).not.toHaveBeenCalled();
 for(const [actor,admin] of [[owner,false],[hq,true]]){
  const result=await fetch(actor,{admin}).buffer(true).parse((res,cb)=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>cb(null,Buffer.concat(chunks)));});
  expect(result.status).toBe(200);expect(result.body).toEqual(bytes);
  expect(result.headers['cache-control']).toBe('private, no-store');expect(result.headers['content-disposition']).toBe('attachment; filename="fixture.pdf"');expect(result.headers['x-content-type-options']).toBe('nosniff');
 }
 expect(hasGlobalGrant).toHaveBeenCalledWith(hq,'manage_operations');
 expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});
test('former applicant/refused HQ grant/TOTP and mismatched application/doc blocked before storage',async()=>{
 expect((await fetch(applicant)).status).toBe(404);
 hasGlobalGrant.mockResolvedValueOnce(false);expect((await fetch(hq,{admin:true})).status).toBe(403);
 users.get(hq).totp_enabled=false;expect((await fetch(hq,{admin:true})).status).toBe(403);
 expect((await fetch(owner,{documentId:uuid(99)})).status).toBe(404);
 expect((await fetch(owner,{applicationId:uuid(99)})).status).toBe(404);
 expect(storage.getObjectStream).not.toHaveBeenCalled();
 application.status='archived';expect((await fetch(applicant,{content:false})).status).toBe(200);expect((await fetch(owner,{content:false})).status).toBe(404);
});
test.each(['handoff','account','doc','grant','totp','role'])('changed %s after decrypt begins blocks actual bytes',async change=>{
 const isAdmin=['grant','totp','role'].includes(change);
 storage.getObjectStream.mockImplementationOnce(async key=>{
  const ciphertext=encryption.seal(bytes,row,key,env);
  if(change==='handoff')application.owner_user_id=uuid(99);
  if(change==='account')users.get(owner).is_active=false;
  if(change==='doc')actual.category='financials';
  if(change==='grant')hasGlobalGrant.mockResolvedValue(false);
  if(change==='totp')users.get(hq).totp_enabled=false;
  if(change==='role')users.get(hq).role='customer';
  return Readable.from([ciphertext]);
 });
 const result=await fetch(isAdmin?hq:owner,{admin:isAdmin});expect(result.status).toBeGreaterThanOrEqual(400);
 expect(result.headers['content-disposition']).toBeUndefined();expect(storage.getObjectStream).toHaveBeenCalledTimes(1);
});
test('corrupt/missing strict object fails; disabled mode preserves exact legacy URL and denies content before DB',async()=>{
 actual.encrypted_storage_key=null;expect((await fetch()).status).toBe(503);
 actual={...row};storage.getObjectStream.mockResolvedValueOnce(Readable.from([Buffer.from('corrupt')]));
 expect((await fetch()).status).toBe(503);
 encryption.READ_FRANCHISE_APPLICATION_DOCUMENT=false;
 try{
  const result=await fetch(owner,{content:false});expect(result.status).toBe(200);expect(result.body).toEqual({download_url:'/synthetic-signed'});
  const queries=db.query.mock.calls.length;expect((await fetch()).status).toBe(404);expect(db.query).toHaveBeenCalledTimes(queries);
 }finally{encryption.READ_FRANCHISE_APPLICATION_DOCUMENT=true;}
});
