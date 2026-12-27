'use strict';
jest.unmock('../utils/transaction');
const {Readable}=require('stream');
jest.mock('../security/franchiseStandardSignatureEncryption',()=>({...jest.requireActual('../security/franchiseStandardSignatureEncryption'),STAGE_FRANCHISE_STANDARD_SIGNATURE:true}));
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../middleware/auth',()=>({authenticate:(req,res,next)=>{req.user={id:req.get('x-fixture-actor'),role:'customer'};next();}}));
jest.mock('../middleware/adminAuth',()=>({...jest.requireActual('../middleware/adminAuth'),requireAdmin:(req,res,next)=>res.sendStatus(403),requirePermission:()=> (req,res,next)=>next()}));
jest.mock('../middleware/featureFlags',()=>({requireFeatureEnabled:()=> (req,res,next)=>next()}));
jest.mock('../middleware/validateFileUpload',()=> (req,res,next)=>next());
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn(async()=>{})}));
jest.mock('../utils/storage',()=>({generateKey:jest.fn(),uploadFile:jest.fn(),deleteFile:jest.fn(),getSignedDownloadUrl:jest.fn(),getObjectStream:jest.fn(),normalizeStorageKey:k=>k}));
const db=require('../db'),storage=require('../utils/storage'),cleanup=require('../services/storageCleanupService');
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',stranger='00000000-0000-4000-8000-000000000003';
const application='00000000-0000-4000-8000-000000000004',application2='00000000-0000-4000-8000-000000000005',standard='00000000-0000-4000-8000-000000000006';
const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('synthetic non-signature')]);
const app=express();app.use(express.json());app.use('/api/franchise',require('../routes/franchise'));app.use(require('../middleware/errorHandler').errorHandler);
const sign=(actor=owner,version=1,territory=application)=>request(app).post('/api/franchise/my-applications/'+territory+'/standards/'+standard+'/acknowledge').set('x-fixture-actor',actor).field('version',String(version)).attach('signature',bytes,'fixture.png');
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
async function fixture(){
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite(),objects=new Map();let fault=null,seq=0,revokeOnPut=false;
 const run=(sql,args)=>pg.query(sql,args);
 await pg.exec(`CREATE TABLE franchise_applications(id uuid PRIMARY KEY,applicant_user_id uuid,owner_user_id uuid,status text);
 CREATE TABLE users(id uuid PRIMARY KEY,email text,profile_photo_url text);
 CREATE TABLE franchise_territory_invitations(application_id uuid,email text,status text);
 CREATE TABLE franchise_opening_team_members(application_id uuid,helper_user_id uuid);
 CREATE TABLE franchise_location_managers(application_id uuid,manager_user_id uuid);
 CREATE TABLE franchise_standards(id uuid PRIMARY KEY,application_id uuid,version int);
 CREATE TABLE franchise_activity_log(id bigserial PRIMARY KEY,application_id uuid,actor_id uuid,event_type text,event_summary text,metadata jsonb);
 CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
 CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
 CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
 CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
 CREATE TABLE marketplace_products(product_image_url text);CREATE TABLE qr_codes(logo_url text);CREATE TABLE support_conversation_messages(attachment_url text);`);
 for(const name of ['779_storage_deletion_queue.sql','20261124090100_group12_slice3e_standard_acknowledgments.sql','20261227050000_franchise_standard_signature_encryption.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
 for(const id of [owner,other,stranger])await run('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);
 await run("INSERT INTO franchise_applications VALUES($1,$2,$2,'approved'),($3,$2,$2,'approved')",[application,owner,application2]);
 await run('INSERT INTO franchise_standards VALUES($1,NULL,1)',[standard]);
 db.query.mockImplementation(async(sql,args)=>{
  // Existing unrelated applicant bundle loader is deliberately stubbed
  // after commit; all authorization/version/ack/activity/queue SQL is actual.
  if(sql.includes('fa.desired_country')&&sql.includes('fa.linked_business_id'))return {rows:[]};
  return run(sql,args);
 });
 db.connect.mockImplementation(async()=>({query:async(sql,args)=>{
  if(sql==='COMMIT'&&fault==='rollback'){fault=null;await run('ROLLBACK');throw Error('synthetic rollback');}
  if(sql.includes('INSERT INTO franchise_activity_log')&&fault==='activity'){fault=null;await run('SELECT 1/0');}
  const result=await run(sql,args);
  if(sql==='COMMIT'&&fault==='lost'){fault=null;throw Error('synthetic commit acknowledgement lost');}
  return result;
 },release:()=>{}}));
 storage.generateKey.mockImplementation(folder=>folder+'/'+String(++seq).padStart(32,'0')+'.png');
 storage.uploadFile.mockImplementation(async(k,b)=>{
  if(Buffer.isBuffer(k)){const original=k;k=storage.generateKey(b);b=original;}
  expect((await run('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1',[k])).rows).toHaveLength(1);
  objects.set(k,b);
  if(revokeOnPut){revokeOnPut=false;await run('UPDATE franchise_applications SET owner_user_id=$1 WHERE id=$2',[other,application]);}
  return k;
 });
 storage.getObjectStream.mockImplementation(async k=>objects.has(k)?Readable.from([objects.get(k)]):null);
 storage.deleteFile.mockImplementation(async k=>objects.delete(k));
 return {pg,run,objects,fault:value=>{fault=value;},revoke:()=>{revokeOnPut=true;}};
}
const prior={};
beforeAll(()=>{for(const k of ['OXSTEED_KEK','OXSTEED_DEK_KEYRING'])prior[k]=process.env[k];process.env.OXSTEED_KEK='1'.repeat(64);process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'fixture'}));});
afterAll(()=>{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;});
beforeEach(()=>jest.clearAllMocks());
pgTest('actual staged writer new global acknowledgement, lost commit response retains exact source and shadow, replay no new signatures',async()=>{
 const f=await fixture();
 try{
  expect((await sign(stranger)).status).toBe(404);expect((await sign(owner,2)).status).toBe(409);expect(storage.uploadFile).not.toHaveBeenCalled();
  f.fault('lost');expect((await sign()).status).toBe(500);
  const {rows:[ack]}=await f.run('SELECT * FROM franchise_standard_acknowledgments');
  expect(ack.signature_encrypted_storage_key).toBeTruthy();expect(ack.signature_size_bytes).toBe(bytes.length);
  const encryption=require('../security/franchiseStandardSignatureEncryption');
  expect(encryption.open(f.objects.get(ack.signature_encrypted_storage_key),ack,ack.signature_encrypted_storage_key)).toEqual(bytes);
  await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
  expect((await cleanup.processStorageDeletionQueue()).kept).toBe(2);expect(f.objects.has(ack.signature_storage_key)).toBe(true);expect(f.objects.has(ack.signature_encrypted_storage_key)).toBe(true);
  expect((await sign(owner,1,application2)).status).toBe(200);expect(storage.uploadFile).toHaveBeenCalledTimes(2);
  expect((await f.run('SELECT * FROM franchise_standard_acknowledgments')).rows).toEqual([ack]);
 }finally{await f.pg.close();}
},30000);
pgTest('actual staged rollback leaves no acknowledgement or activity, no direct deletion',async()=>{
 const f=await fixture();
 try{
  f.fault('activity');expect((await sign()).status).toBe(500);
  expect((await f.run('SELECT * FROM franchise_standard_acknowledgments')).rows).toHaveLength(0);
  expect((await f.run('SELECT * FROM franchise_activity_log')).rows).toHaveLength(0);
  expect(f.objects.size).toBe(2);expect(storage.deleteFile).not.toHaveBeenCalled();
  // PGlite single connection models the shadow reservation in its writer
  // transaction; real production queue callback uses independent pool query.
  const original=[...f.objects.keys()].find(k=>k.startsWith('franchise-standards/signatures/'));
  expect((await f.run('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1',[original])).rows).toHaveLength(1);
 }finally{await f.pg.close();}
},30000);
