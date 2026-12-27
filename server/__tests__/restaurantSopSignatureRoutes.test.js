'use strict';
jest.unmock('../utils/transaction');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../services/scopeModel',()=>({resolveRestaurantAccess:jest.fn()}));
jest.mock('../services/permissionsService',()=>({hasRestaurantPermission:jest.fn()}));
jest.mock('../services/restaurantLocationAccessService',()=>({getLocationScope:jest.fn()}));
jest.mock('../services/businessAuditLog',()=>({logBusinessAction:jest.fn()}));
jest.mock('../utils/storage',()=>({uploadFile:jest.fn(),generateKey:jest.fn(),getSignedDownloadUrl:jest.fn(),getObjectStream:jest.fn(),deleteFile:jest.fn(),normalizeStorageKey:key=>key}));
jest.mock('../security/restaurantSopSignatureEncryption',()=>({...jest.requireActual('../security/restaurantSopSignatureEncryption'),STAGE_SOP_SIGNATURE:true,READ_SOP_SIGNATURE:true}));
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest'),multer=require('multer'),{Readable}=require('stream');
const db=require('../db'),storage=require('../utils/storage'),scope=require('../services/scopeModel'),permissions=require('../services/permissionsService'),locations=require('../services/restaurantLocationAccessService'),controller=require('../controllers/restaurantStaffDocumentsController'),cleanup=require('../services/storageCleanupService');
const user='00000000-0000-4000-8000-000000000111',manager='00000000-0000-4000-8000-000000000222',other='00000000-0000-4000-8000-000000000333',assigned='00000000-0000-4000-8000-000000000444';
const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('synthetic non-signature')]);
const key=(actor,n)=>'restaurants/21/sop-signatures/'+actor+'/'+String(n).padStart(32,'0')+'.png';
const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:req.get('x-fixture-actor'),role:'customer'};next();});
app.post('/restaurants/:restaurantId/sops/:sopId/acknowledge',multer().single('signature'),controller.acknowledgeSop);
app.get('/restaurants/:restaurantId/sop-acknowledgements',controller.listSopAcknowledgements);
app.get('/restaurants/:restaurantId/sop-acknowledgements/:ackId/signature',controller.downloadSopSignature);
app.use(require('../middleware/errorHandler').errorHandler);
const post=(actor=user,signature=true,version=1)=>{const q=request(app).post('/restaurants/21/sops/9/acknowledge').set('x-fixture-actor',actor);return signature?q.field('sopVersion',String(version)).attach('signature',bytes,'fixture.png'):q.send({sopVersion:version});};
const get=(actor,id,restaurant=21)=>request(app).get('/restaurants/'+restaurant+'/sop-acknowledgements/'+id+'/signature').set('x-fixture-actor',actor);
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
const backup={};
beforeAll(()=>{for(const k of ['OXSTEED_KEK','OXSTEED_DEK_KEYRING'])backup[k]=process.env[k];process.env.OXSTEED_KEK='1'.repeat(64);process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'fixture'}));});
afterAll(()=>{for(const [k,v] of Object.entries(backup))if(v===undefined)delete process.env[k];else process.env[k]=v;});
async function fixture(){
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite(),objects=new Map();let fault=null,seq=0;
 const run=(sql,args)=>pg.query(sql,args);
 await pg.exec(`CREATE TABLE restaurant_sops(id bigint PRIMARY KEY,restaurant_id bigint,version integer,title text,body text,is_published bool,archived_at timestamptz);
 CREATE TABLE restaurant_sop_versions(sop_id bigint,version int,title text,body text,UNIQUE(sop_id,version));
 CREATE TABLE restaurant_sop_acknowledgements(id bigserial PRIMARY KEY,restaurant_id bigint NOT NULL,sop_id bigint NOT NULL,user_id uuid NOT NULL,sop_version integer NOT NULL,acknowledged_at timestamptz DEFAULT NOW(),UNIQUE(sop_id,user_id,sop_version));
 CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active bool,deleted_at timestamptz,first_name text,last_name text,profile_photo_url text);
 CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,status text);
 CREATE TABLE restaurant_location_memberships(membership_id bigint,restaurant_id bigint,location_id bigint,status text);
 CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
 CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
 CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
 CREATE TABLE marketplace_products(product_image_url text);CREATE TABLE qr_codes(logo_url text);CREATE TABLE support_conversation_messages(attachment_url text);`);
 for(const name of ['779_storage_deletion_queue.sql','99909_sop_acknowledgement_signature.sql','20261227045800_restaurant_sop_signature_encryption.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
 await run("INSERT INTO restaurant_sops VALUES(9,21,1,'Fixture SOP','immutable version',true,NULL)");
 for(const id of [user,manager,other,assigned])await run("INSERT INTO users(id,role,is_active,first_name) VALUES($1,'customer',true,'Fixture')",[id]);
 await run("INSERT INTO business_members VALUES(1,91,$1,'active'),(2,91,$2,'active')",[user,other]);
 await run("INSERT INTO restaurant_location_memberships VALUES(1,21,13,'active'),(2,21,14,'active')");
 db.query.mockImplementation(run);
 db.connect.mockImplementation(async()=>({query:async(sql,args)=>{
  if(sql==='COMMIT'&&fault==='rollback'){fault=null;await run('ROLLBACK');throw Error('synthetic rollback');}
  const result=await run(sql,args);
  if(sql==='COMMIT'&&fault==='lost'){fault=null;throw Error('synthetic lost acknowledgement');}
  return result;
 },release:()=>{}}));
 scope.resolveRestaurantAccess.mockImplementation(async(actor,id)=>({id,business_id:91}));
 permissions.hasRestaurantPermission.mockImplementation(async(r,actor)=>actor===manager||actor===assigned);
 locations.getLocationScope.mockImplementation(async(r,actor)=>({mode:actor===assigned?'assigned':'all',location_ids:actor===assigned?[13]:[]}));
 storage.generateKey.mockImplementation(folder=>folder+'/'+String(++seq).padStart(32,'0')+'.png');
 storage.uploadFile.mockImplementation(async(k,b)=>{expect((await run('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1',[k])).rows).toHaveLength(1);objects.set(k,b);return k;});
 storage.getObjectStream.mockImplementation(async k=>objects.has(k)?Readable.from([objects.get(k)]):null);
 storage.deleteFile.mockImplementation(async k=>objects.delete(k));
 return {pg,run,objects,fault:value=>{fault=value;}};
}
beforeEach(()=>jest.clearAllMocks());
pgTest('real acknowledgement SQL: new, NULL upgrade, immutable same-version replay, version snapshot, strict same audience and historical version',async()=>{
 const f=await fixture();
 try{
  const legacy=await post(user,false);expect(legacy.status).toBe(201);const id=legacy.body.acknowledgement.id;
  expect(legacy.body.acknowledgement.signature_authenticated).toBe(false);
  expect(storage.uploadFile).not.toHaveBeenCalled();
  const upgrade=await post();expect(upgrade.status).toBe(200);expect(upgrade.body.acknowledgement.id).toBe(id);expect(upgrade.body.acknowledgement.signature_authenticated).toBe(true);
  expect(upgrade.body.acknowledgement).not.toHaveProperty('signature_storage_key');expect(upgrade.body.acknowledgement).not.toHaveProperty('signature_encrypted_storage_key');
  const current=(await f.run('SELECT * FROM restaurant_sop_acknowledgements WHERE id=$1',[id])).rows[0];
  const replay=await post();expect(replay.status).toBe(200);expect(storage.uploadFile).toHaveBeenCalledTimes(2);
  const replayRow=(await f.run('SELECT * FROM restaurant_sop_acknowledgements WHERE id=$1',[id])).rows[0];expect(replayRow).toEqual(current);
  const newAck=await post(other);expect(newAck.status).toBe(201);const otherId=newAck.body.acknowledgement.id;
  expect((await get(user,id)).status).toBe(200);expect((await get(manager,id)).body).toEqual(bytes);expect((await get(assigned,id)).status).toBe(200);
  expect((await get(user,otherId)).status).toBe(404);expect((await get(assigned,otherId)).status).toBe(404);expect((await get(manager,id,22)).status).toBe(404);
  await f.run("UPDATE restaurant_sops SET version=2,title='changed',body='changed',archived_at=NOW() WHERE id=9");
  expect((await get(manager,id)).status).toBe(200);const list=await request(app).get('/restaurants/21/sop-acknowledgements').set('x-fixture-actor',manager);
  expect(list.body.acknowledgements.find(a=>a.id===id)).toMatchObject({signed_body:'immutable version',is_current:false,signature_url:null,signature_authenticated:true});
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
  storage.getObjectStream.mockImplementationOnce(async k=>{await f.run("UPDATE restaurant_location_memberships SET status='revoked' WHERE membership_id=1");return Readable.from([f.objects.get(k)]);});
  expect((await get(assigned,id)).status).toBe(404);
  expect((await get(assigned,id)).status).toBe(404);
  storage.getObjectStream.mockImplementationOnce(async k=>{await f.run("UPDATE users SET is_active=false WHERE id=$1",[manager]);return Readable.from([f.objects.get(k)]);});
  expect((await get(manager,id)).status).toBe(404);
 }finally{await f.pg.close();}
},30000);
pgTest('actual rollback leaves NULL ack and durable source reservation; uncertain committed acknowledgement retained',async()=>{
 const f=await fixture();
 try{
  const legacy=await post(user,false);expect(legacy.status).toBe(201);
  f.fault('rollback');expect((await post()).status).toBe(500);
  expect((await f.run('SELECT signature_storage_key FROM restaurant_sop_acknowledgements WHERE id=$1',[legacy.body.acknowledgement.id])).rows[0].signature_storage_key).toBeNull();
  expect(storage.deleteFile).not.toHaveBeenCalled();
  f.fault('lost');expect((await post()).status).toBe(500);
  const {rows:[current]}=await f.run('SELECT * FROM restaurant_sop_acknowledgements');
  expect(current.signature_storage_key).toBeTruthy();expect(current.signature_encrypted_storage_key).toBeTruthy();
  await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
  const result=await cleanup.processStorageDeletionQueue();
  expect(result.kept).toBe(2);expect(f.objects.has(current.signature_storage_key)).toBe(true);expect(f.objects.has(current.signature_encrypted_storage_key)).toBe(true);
 }finally{await f.pg.close();}
},30000);
