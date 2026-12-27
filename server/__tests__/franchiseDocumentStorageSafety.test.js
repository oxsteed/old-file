'use strict';
jest.unmock('../utils/transaction');
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../middleware/auth',()=>({authenticate:(req,res,next)=>{req.user={id:req.get('x-fixture-actor'),role:req.get('x-fixture-role')||'customer'};next();}}));
jest.mock('../middleware/adminAuth',()=>({...jest.requireActual('../middleware/adminAuth'),requireAdmin:(req,res,next)=>req.user.role==='super_admin'?next():res.sendStatus(403),requirePermission:()=> (req,res,next)=>next()}));
jest.mock('../middleware/featureFlags',()=>({requireFeatureEnabled:()=> (req,res,next)=>next()}));
jest.mock('../middleware/validateFileUpload',()=> (req,res,next)=>next());
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn(async()=>{})}));
jest.mock('../utils/storage',()=>({generateKey:jest.fn(),uploadFile:jest.fn(),deleteFile:jest.fn(),getSignedDownloadUrl:jest.fn(async()=>'/fixture-signed'),normalizeStorageKey:key=>key}));
const db=require('../db'),storage=require('../utils/storage'),docs=require('../services/franchiseDocumentStorage'),cleanup=require('../services/storageCleanupService');
const {sendNotification}=require('../services/notificationService');
const applicant='00000000-0000-4000-8000-000000000001',owner='00000000-0000-4000-8000-000000000002',admin='00000000-0000-4000-8000-000000000003',stranger='00000000-0000-4000-8000-000000000004';
const application='00000000-0000-4000-8000-000000000005',docId='00000000-0000-4000-8000-000000000006';
const key='franchise-documents/'+application+'/'+'a'.repeat(32)+'.pdf';
const bytes=Buffer.from('%PDF fixture document'),file={buffer:bytes,size:bytes.length,originalname:'fixture.pdf',mimetype:'application/pdf'};
const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const app=express();app.use(express.json());app.use('/api/franchise',require('../routes/franchise'));app.use(require('../middleware/errorHandler').errorHandler);
const base='/api/franchise';
const get=(actor,id=docId,hq=false)=>request(app).get(base+(hq?'/applications/':'/my-applications/')+application+'/documents/'+id+'/download-url').set('x-fixture-actor',actor).set('x-fixture-role',hq?'super_admin':'customer');
const put=actor=>request(app).post(base+'/my-applications/'+application+'/documents').set('x-fixture-actor',actor).field('category','identity').attach('file',bytes,'fixture.pdf');
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
async function fixture(){
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite();const objects=new Map();let fault=null,closeAfterGate=false;
 const run=(sql,args)=>pg.query(sql,args);
 await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,profile_photo_url text);
   CREATE TABLE franchise_applications(id uuid PRIMARY KEY,applicant_user_id uuid,owner_user_id uuid,status text);
   CREATE TABLE franchise_activity_log(id bigserial PRIMARY KEY,application_id uuid,actor_id uuid,event_type text,event_summary text,metadata jsonb);
   CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
   CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
   CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
   CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
   CREATE TABLE marketplace_products(product_image_url text);CREATE TABLE qr_codes(logo_url text);CREATE TABLE support_conversation_messages(attachment_url text);`);
 for(const name of ['20261124050000_group12_slice3a_franchise_interview_documents_followup.sql','779_storage_deletion_queue.sql','20261227043800_franchise_application_document_encryption.sql']) await pg.exec(migration(name));
 await run('INSERT INTO users(id) VALUES($1),($2),($3),($4)',[applicant,owner,admin,stranger]);
 await run("INSERT INTO franchise_applications VALUES($1,$2,$3,'approved')",[application,applicant,owner]);
 await run('INSERT INTO franchise_application_documents(id,application_id,category,file_name,storage_key,mime_type,file_size_bytes,uploaded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[docId,application,'identity',file.originalname,key,file.mimetype,bytes.length,applicant]);
 objects.set(key,bytes);
 db.query.mockImplementation(async(sql,args)=>{
   const result=await run(sql,args);
   if(closeAfterGate&&sql.includes('SELECT status, applicant_user_id, owner_user_id FROM franchise_applications')){
     closeAfterGate=false;await run("UPDATE franchise_applications SET status='archived' WHERE id=$1",[application]);
   }
   return result;
 });
 db.connect.mockImplementation(async()=>({query:async(sql,args)=>{
   if(sql==='COMMIT'&&fault==='rollback'){fault=null;await run('ROLLBACK');throw Error('synthetic rollback');}
   const result=await run(sql,args);
   if(sql==='COMMIT'&&fault==='lost'){fault=null;throw Error('synthetic commit acknowledgement lost');}
   return result;
 },release:()=>{}}));
 storage.generateKey.mockReturnValue(key.replace('a'.repeat(32),'b'.repeat(32)));
 storage.uploadFile.mockImplementation(async(k,b)=>{
   if(Buffer.isBuffer(k)){b=k;k=storage.generateKey();}
   expect((await run('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1',[k])).rows).toHaveLength(1);
   objects.set(k,b);return k;
 });
 storage.deleteFile.mockImplementation(async k=>objects.delete(k));
 return {pg,run,objects,setFault:value=>{fault=value;},closeAfterGate:()=>{closeAfterGate=true;}};
}
beforeEach(()=>jest.clearAllMocks());
pgTest('actual remint routes preserve approved handoff, HQ and original rejected applicant read only',async()=>{
 const f=await fixture();
 try{
  expect((await get(applicant)).status).toBe(404);
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
  expect((await get(owner)).status).toBe(200);
  expect((await get(admin,docId,true)).status).toBe(200);
  expect((await get(stranger)).status).toBe(404);
  expect((await put(applicant)).status).toBe(404);
  expect(storage.uploadFile).not.toHaveBeenCalled();
  await f.run("UPDATE franchise_applications SET status='archived' WHERE id=$1",[application]);
  expect((await get(applicant)).status).toBe(200);
  expect((await get(owner)).status).toBe(404);
  expect((await get(admin,docId,true)).status).toBe(200);
  const denied=await put(applicant);expect(denied.status).toBe(409);expect(denied.body.code).toBe('franchise_territory_closed');
  expect(storage.uploadFile).not.toHaveBeenCalled();
 }finally{await f.pg.close();}
},30000);
pgTest('actual route open-state race: territory archived after middleware read must not review a document',async()=>{
 const f=await fixture();
 try{
  f.closeAfterGate();
  const result=await request(app).patch(base+'/applications/'+application+'/documents/'+docId)
    .set('x-fixture-actor',admin).set('x-fixture-role','super_admin').send({status:'accepted'});
  expect((await f.run('SELECT status FROM franchise_application_documents WHERE id=$1',[docId])).rows[0].status).toBe('pending');
  expect(result.status).toBe(409);expect(result.body.code).toBe('franchise_territory_closed');
  expect((await f.run('SELECT COUNT(*)::int n FROM franchise_activity_log')).rows[0].n).toBe(0);
  expect(sendNotification).not.toHaveBeenCalled();
 }finally{await f.pg.close();}
},30000);
pgTest('reserved source, lost committed row retained, rollback removed only after fenced cleanup; handoff during put denied',async()=>{
 const f=await fixture();
 try{
  const args={applicationId:application,userId:owner,category:'identity',file,writeActivity:async(client,doc)=>client.query("INSERT INTO franchise_activity_log(application_id,actor_id,event_type,event_summary,metadata) VALUES($1,$2,'document_uploaded','fixture','{}')",[application,owner])};
  const staged=storage.generateKey();
  f.setFault('lost');await expect(docs.addDocument(args)).rejects.toThrow('commit acknowledgement lost');
  expect((await f.run('SELECT 1 FROM franchise_application_documents WHERE storage_key=$1',[staged])).rows).toHaveLength(1);
  await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
  expect((await cleanup.processStorageDeletionQueue()).kept).toBe(1);expect(f.objects.has(staged)).toBe(true);
  const shadow='private/encrypted-franchise-application-documents/'+'e'.repeat(64)+'.enc';
  await f.run("UPDATE franchise_application_documents SET encrypted_storage_key=$1,encrypted_payload_format='franchise-application-document-v2',encrypted_at=NOW(),status='rejected',uploaded_by=NULL WHERE storage_key=$2",[shadow,staged]);
  f.objects.set(shadow,Buffer.from('synthetic shadow'));
  await f.run("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,'fixture',NOW()-interval '1 hour')",[shadow]);
  expect((await cleanup.processStorageDeletionQueue()).kept).toBe(1);expect(f.objects.has(shadow)).toBe(true);
  const loser=key.replace('a'.repeat(32),'c'.repeat(32));storage.generateKey.mockReturnValue(loser);
  f.setFault('rollback');await expect(docs.addDocument(args)).rejects.toThrow('rollback');
  expect((await f.run('SELECT 1 FROM franchise_application_documents WHERE storage_key=$1',[loser])).rows).toHaveLength(0);
  await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
  expect((await cleanup.processStorageDeletionQueue()).deleted).toBe(1);expect(f.objects.has(loser)).toBe(false);
  const racing=key.replace('a'.repeat(32),'d'.repeat(32));storage.generateKey.mockReturnValue(racing);
  storage.uploadFile.mockImplementationOnce(async(k,b)=>{f.objects.set(k,b);await f.run('UPDATE franchise_applications SET owner_user_id=$1 WHERE id=$2',[stranger,application]);return k;});
  await expect(docs.addDocument(args)).rejects.toMatchObject({status:404});
  expect((await f.run('SELECT 1 FROM franchise_application_documents WHERE storage_key=$1',[racing])).rows).toHaveLength(0);
  expect(f.objects.has(racing)).toBe(true);
 }finally{await f.pg.close();}
},30000);
