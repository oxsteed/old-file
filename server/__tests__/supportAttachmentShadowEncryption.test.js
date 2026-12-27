'use strict';
const {Readable}=require('node:stream');
const {EventEmitter}=require('node:events');
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../security/restaurantSupportAttachmentEncryption',()=>({...jest.requireActual('../security/restaurantSupportAttachmentEncryption'),STAGE_SUPPORT_ATTACHMENT_ENCRYPTION:true,READ_SUPPORT_ATTACHMENT_ENCRYPTION:true,
 presentAttachment:(row,options)=>jest.requireActual('../security/restaurantSupportAttachmentEncryption').presentAttachment(row,{...options,strict:true})}));
jest.mock('../utils/storage',()=>({...jest.requireActual('../utils/storage'),uploadFile:jest.fn(),generateKey:jest.fn(),getObjectStream:jest.fn(),getSignedDownloadUrl:jest.fn(),deleteFile:jest.fn()}));
jest.mock('../utils/transaction',()=>({withTransaction:jest.fn()}));
jest.mock('../services/scopeModel',()=>({resolveRestaurantAccess:jest.fn()}));
jest.mock('../services/restaurantLocationAccessService',()=>({getLocationScope:jest.fn(),assertLocationAccess:jest.fn()}));
jest.mock('../services/permissionsService',()=>({hasRestaurantPermission:jest.fn()}));
jest.mock('../middleware/adminAuth',()=>({hasGlobalGrant:jest.fn()}));
const db=require('../db'),storage=require('../utils/storage'),ctrl=require('../controllers/restaurantSupportController');
const {withTransaction}=require('../utils/transaction');
const scopeModel=require('../services/scopeModel'),locations=require('../services/restaurantLocationAccessService');
const perms=require('../services/permissionsService'),admin=require('../middleware/adminAuth');
const real=jest.requireActual('../security/restaurantSupportAttachmentEncryption');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='52'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'supportfixture'}))};
const bytes=Buffer.from('synthetic private attachment');
const owner='00000000-0000-4000-8000-000000000111',merchant='00000000-0000-4000-8000-000000000222',staff='00000000-0000-4000-8000-000000000333';
const source='restaurant-support-cases/'+'a'.repeat(32)+'.pdf',shadow=real.PREFIX+'b'.repeat(64)+'.enc';
const row={id:'9',case_id:'42',restaurant_id:'7',file_key:source,file_url:'private://'+source,file_type:'application/pdf',file_size:bytes.length,
 attachment_type:'proof',uploaded_by_user_id:owner,file_name:'proof-file.pdf',encrypted_storage_key:shadow,encrypted_payload_format:real.FORMAT,encrypted_at:new Date()};
const caseRow={id:'42',restaurant_id:'7',customer_user_id:owner,order_id:'11'};
let previous;beforeAll(()=>{previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);});
afterAll(()=>{for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;});
function response(){const r=new EventEmitter();r.status=jest.fn().mockReturnValue(r);r.json=jest.fn();r.set=jest.fn();r.type=jest.fn();r.destroy=jest.fn(()=>r.emit('close'));r.end=jest.fn(()=>r.emit('finish'));return r;}
function req(actor=owner,extra={}){return {params:{caseId:'42',attachmentId:'9',restaurantId:'7'},user:{id:actor},body:{attachmentType:'proof'},file:{buffer:bytes,originalname:'proof-file.pdf',size:bytes.length,detectedMime:'application/pdf'},...extra};}
const objectMap=new Map();
beforeEach(()=>{
 jest.clearAllMocks();objectMap.clear();objectMap.set(source,bytes);objectMap.set(shadow,real.seal(bytes,row,shadow,env));
 storage.generateKey.mockReturnValue(source);storage.uploadFile.mockImplementation(async(key,value)=>{objectMap.set(key,value);return key;});
 storage.getObjectStream.mockImplementation(async key=>objectMap.has(key)?Readable.from([objectMap.get(key)]):null);
 withTransaction.mockImplementation(async(_db,callback)=>callback(db));
 scopeModel.resolveRestaurantAccess.mockResolvedValue({id:7});locations.getLocationScope.mockResolvedValue({mode:'assigned',location_ids:['3']});
 locations.assertLocationAccess.mockResolvedValue(true);perms.hasRestaurantPermission.mockResolvedValue(true);admin.hasGlobalGrant.mockResolvedValue(true);
});
function fixture({actor=owner,currentRow=row,caseData=caseRow}={}){
 db.query.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users WHERE'))return {rows:[{id:actor,role:actor===staff?'admin':'customer',is_active:true,totp_enabled:true}]};
  if(sql.includes('FROM restaurant_support_cases rsc'))return {rows:[caseData]};
  if(sql.includes('FROM food_orders'))return {rows:[{location_id:'3'}]};
  if(sql.includes('FROM restaurant_support_case_attachments'))return {rows:[currentRow]};
  return {rows:[]};
 });
}
test('exact bytes with authenticated type/size/source/case/restaurant/row/kind and no mutable account/archive binding',()=>{
 const ciphertext=real.seal(bytes,row,shadow,env);expect(real.open(ciphertext,row,shadow,env)).toEqual(bytes);
 for(const changed of [{id:'10'},{case_id:'43'},{restaurant_id:'8'},{attachment_type:'receipt'},{file_type:'image/png'},{file_size:bytes.length-1},{file_key:source.replace('a'.repeat(32),'c'.repeat(32))}])
  expect(()=>real.open(ciphertext,{...row,...changed},shadow,env)).toThrow();
 expect(()=>real.open(ciphertext,row,shadow.replace('b'.repeat(64),'c'.repeat(64)),env)).toThrow();
 expect(real.open(ciphertext,{...row,uploaded_by_user_id:null,archived_at:new Date()},shadow,env)).toEqual(bytes);
 expect(()=>real.seal(bytes,row,shadow,{ENCRYPTION_KEY:kek})).toThrow();
 expect(()=>real.scope({...row,file_key:null,file_url:'legacy-signed-link'})).toThrow();
 expect(()=>real.scope({...row,file_size:null})).toThrow();
 const parts=ciphertext.toString().split('.');parts[4]+='=';expect(()=>real.open(Buffer.from(parts.join('.')),row,shadow,env)).toThrow();
});
test('actual source gates remain OFF, shadow DTO no locator or bearer, legacy DTO preserved minus new crypto metadata',()=>{
 expect(real.STAGE_SUPPORT_ATTACHMENT_ENCRYPTION).toBe(false);expect(real.READ_SUPPORT_ATTACHMENT_ENCRYPTION).toBe(false);
 const legacy=real.presentAttachment(row);expect(legacy.file_url).toBe(row.file_url);expect(legacy.file_key).toBe(source);expect(legacy).not.toHaveProperty('encrypted_storage_key');
 const strict=real.presentAttachment(row,{strict:true});expect(strict).toMatchObject({file_url:null,download_authenticated:true});
 expect(strict).not.toHaveProperty('file_key');expect(JSON.stringify(strict)).not.toContain(shadow);expect(JSON.stringify(strict)).not.toContain(source);
 expect(real.presentAttachment({...row,encrypted_storage_key:null},{strict:true}).download_authenticated).toBe(false);
});
test.each([[ctrl.downloadCustomerAttachment,owner],[ctrl.downloadRestaurantAttachment,merchant],[ctrl.downloadAdminAttachment,staff]])('actual authorized scoped route reads exact private bytes not signed URL',async(handler,actor)=>{
 fixture({actor});const r=response(),next=jest.fn();await handler(req(actor),r,next);
 expect(next).not.toHaveBeenCalled();expect(r.end).toHaveBeenCalledWith(bytes);expect(r.set).toHaveBeenCalledWith('Cache-Control','private, no-store');
 expect(r.set).toHaveBeenCalledWith('Content-Disposition','attachment; filename="proof-file.pdf"');
 expect(storage.getObjectStream).toHaveBeenCalledWith(shadow,expect.objectContaining({abortSignal:expect.anything()}));expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
 const expected=['9','42','7',...(actor===owner?[owner]:actor===merchant?['11']:[])];
 expect(db.query.mock.calls.filter(([s])=>s.includes('FROM restaurant_support_case_attachments')).map(([,p])=>p)).toEqual([expected,expected]);
 if(actor===merchant){expect(perms.hasRestaurantPermission).toHaveBeenCalledTimes(2);expect(locations.assertLocationAccess).toHaveBeenCalledTimes(2);}
 if(actor===staff)expect(admin.hasGlobalGrant).toHaveBeenCalledTimes(2);
});
test('foreign case, wrong attachment, merchant grant and admin grant deny before storage',async()=>{
 fixture({actor:merchant});let r=response(),next=jest.fn();await ctrl.downloadCustomerAttachment(req(merchant),r,next);expect(next.mock.calls[0][0].status).toBe(404);
 fixture({currentRow:{...row,case_id:'43'}});r=response();next=jest.fn();await ctrl.downloadCustomerAttachment(req(),r,next);expect(next.mock.calls[0][0].status).toBe(404);
 fixture({actor:merchant});perms.hasRestaurantPermission.mockResolvedValue(false);r=response();next=jest.fn();await ctrl.downloadRestaurantAttachment(req(merchant),r,next);expect(next.mock.calls[0][0].status).toBe(403);
 fixture({actor:staff});admin.hasGlobalGrant.mockResolvedValue(false);r=response();next=jest.fn();await ctrl.downloadAdminAttachment(req(staff),r,next);expect(next.mock.calls[0][0].status).toBe(404);
 expect(storage.getObjectStream).not.toHaveBeenCalled();
});
test('revoked scope during decrypt or wrong AAD cannot send plaintext',async()=>{
 fixture({actor:staff});admin.hasGlobalGrant.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
 let r=response(),next=jest.fn();await ctrl.downloadAdminAttachment(req(staff),r,next);expect(next.mock.calls[0][0].status).toBe(404);expect(r.end).not.toHaveBeenCalled();
 fixture();objectMap.set(shadow,real.seal(bytes,{...row,id:'10'},shadow,env));r=response();next=jest.fn();
 await ctrl.downloadCustomerAttachment(req(),r,next);expect(next.mock.calls[0][0].status).toBe(503);expect(r.end).not.toHaveBeenCalled();
});
test('actual staged customer upload reserves source/shadow then validates persisted bytes, locks both, commits exact row and no bearer',async()=>{
 objectMap.clear();const seen=[];
 db.query.mockImplementation(async(sql,p)=>{
  if(sql.includes('FROM restaurant_support_cases rsc'))return{rows:[caseRow]};
  if(sql.includes('INSERT INTO storage_deletion_queue')){seen.push('reserve:'+p[0]);return{rows:[],rowCount:1};}
  if(sql.includes('nextval('))return{rows:[{id:'9'}]};
  if(sql.includes('SELECT id FROM storage_deletion_queue')){seen.push('lock:'+p[0]);return{rows:[{id:1}]};}
  if(sql.includes('INSERT INTO restaurant_support_case_attachments')){seen.push('insert');return{rows:[{...row,encrypted_storage_key:p[9]}]};}
  return{rows:[]};
 });
 storage.uploadFile.mockImplementation(async(key,value)=>{seen.push('put:'+key);objectMap.set(key,value);return key;});
 const r=response(),next=jest.fn();await ctrl.addAttachment(req(),r,next);
 expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(201);
 const key=[...objectMap.keys()].find(k=>real.isShadowKey(k));
 expect(seen).toEqual(['reserve:'+source,'reserve:'+key,'put:'+source,'put:'+key,'lock:'+key,'lock:'+source,'insert']);
 expect(real.open(objectMap.get(key),row,key,env)).toEqual(bytes);
 expect(r.json.mock.calls[0][0].attachment.file_url).toBeNull();expect(JSON.stringify(r.json.mock.calls)).not.toContain(key);
 expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();expect(storage.deleteFile).not.toHaveBeenCalled();
});
test('failed persisted source congruence prevents shadow put/insert',async()=>{
 objectMap.set(source,Buffer.from('wrong source'));const target=real.createShadowKey();
 await expect(real.prepareShadow({row:{...row,encrypted_storage_key:null,encrypted_payload_format:null,encrypted_at:null},bytes,key:target,storage,env})).rejects.toThrow();
 expect(storage.uploadFile).not.toHaveBeenCalled();
});

const pgliteModule=process.env.PGLITE_MODULE;
(pgliteModule?test:test.skip)('actual PostgreSQL: staged writer, archive-inclusive proof, legacy blocked, exact queue cleanup after commit/rollback',async()=>{
 const fs=require('fs'),path=require('path'),{PGlite}=require(pgliteModule),sql=new PGlite();
 const readiness=require('../services/supportAttachmentReadiness'),{processStorageDeletionQueue}=require('../services/storageCleanupService');
 const q=async(text,params=[])=>{const r=await sql.query(text,params);return{rows:r.rows,rowCount:r.affectedRows??r.rows.length};};
 const tx=async(_db,operation)=>{await sql.exec('BEGIN');try{const value=await operation(db);await sql.exec('COMMIT');return value;}catch(error){await sql.exec('ROLLBACK');throw error;}};
 const migrate=name=>sql.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
 const reservedKeys=[];
 try{
  await sql.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active boolean,deleted_at timestamptz,totp_enabled boolean,profile_photo_url text);
    CREATE TABLE food_restaurants(id bigint PRIMARY KEY,display_name text,business_id bigint);
    CREATE TABLE restaurant_support_cases(id bigint PRIMARY KEY,customer_user_id uuid REFERENCES users(id),restaurant_id bigint REFERENCES food_restaurants(id),archived_at timestamptz,order_id bigint);
    CREATE TABLE restaurant_support_case_events(case_id bigint,actor_user_id uuid,actor_type text,event_type text,old_value text,new_value text,metadata jsonb);
    CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
    CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
    CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
    CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
    CREATE TABLE marketplace_products(product_image_url text);
    CREATE TABLE qr_codes(logo_url text);
    CREATE TABLE support_conversation_messages(attachment_url text);`);
  const schema=fs.readFileSync(path.join(__dirname,'../migrations/320_restaurant_support_cases.sql'),'utf8');
  await sql.exec(schema.match(/CREATE TABLE IF NOT EXISTS restaurant_support_case_attachments \([\s\S]*?\n\);/)[0]);
  await migrate('20261031085628_restaurant_support_case_attachment_file_key.sql');await migrate('779_storage_deletion_queue.sql');
  await migrate('20261227040600_restaurant_support_attachment_encryption.sql');await migrate('20261227040600_restaurant_support_attachment_encryption.sql');
  await q("INSERT INTO users VALUES($1,'customer',TRUE,NULL,FALSE,NULL)",[owner]);
  await sql.exec("INSERT INTO food_restaurants VALUES(7,'Synthetic restaurant',1)");
  await q("INSERT INTO restaurant_support_cases VALUES(42,$1,7,NULL,NULL),(43,$1,7,NOW(),NULL)",[owner]);
  await assertReject(q("INSERT INTO restaurant_support_case_attachments(case_id,file_url,encrypted_storage_key) VALUES(42,'private://x','invalid')"),'23514');
  db.query.mockImplementation(q);withTransaction.mockImplementation(tx);
  objectMap.clear();
  const request=req();const r=response(),next=jest.fn();await ctrl.addAttachment(request,r,next);
  expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(201);
  const [{encrypted_storage_key:key,id}]=(await q('SELECT * FROM restaurant_support_case_attachments')).rows;
  reservedKeys.push(key);expect(real.isShadowKey(key)).toBe(true);
  const actual=(await q('SELECT a.*,rsc.restaurant_id FROM restaurant_support_case_attachments a JOIN restaurant_support_cases rsc ON rsc.id=a.case_id WHERE a.id=$1',[id])).rows[0];
  expect(real.open(objectMap.get(key),actual,key,env)).toEqual(bytes);
  const proof=await readiness.verifyBatchInternal({db,transaction:tx,storage,env,limit:10});
  expect(proof).toMatchObject({verified:1,totalRetained:'1',remainingMissing:'0',activationApproved:false});
  const rotatedEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify([
    ...generateExplicitKeyring({newKekHex:kek,version:'supportrotated'}),
    ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(entry=>({...entry,status:'retired'})),
  ])};
  const retired=await readiness.verifyBatchInternal({db,transaction:tx,storage,env:rotatedEnv});
  expect(retired).toMatchObject({verified:0,retired:1,activationApproved:false});
  // New dual-object writer must preserve both objects when COMMIT succeeded
  // but the acknowledgement was lost, and reclaim both when rolled back.
  const ackSource='restaurant-support-cases/'+'d'.repeat(32)+'.pdf';
  storage.generateKey.mockReturnValue(ackSource);
  withTransaction.mockImplementation(async(_db,operation)=>{await tx(_db,operation);throw Error('synthetic commit acknowledgement lost');});
  const ackNext=jest.fn();await ctrl.addAttachment(req(),response(),ackNext);
  expect(ackNext.mock.calls[0][0].message).toBe('synthetic commit acknowledgement lost');
  const acknowledged=(await q('SELECT * FROM restaurant_support_case_attachments WHERE file_key=$1',[ackSource])).rows[0];
  expect(real.isShadowKey(acknowledged.encrypted_storage_key)).toBe(true);
  const rollbackSource='restaurant-support-cases/'+'e'.repeat(32)+'.pdf';
  storage.generateKey.mockReturnValue(rollbackSource);
  const prior=new Set(objectMap.keys());
  withTransaction.mockImplementation(async(_db,operation)=>{await sql.exec('BEGIN');try{await operation(db);}finally{await sql.exec('ROLLBACK');}throw Error('synthetic rollback');});
  const rollbackNext=jest.fn();await ctrl.addAttachment(req(),response(),rollbackNext);
  expect(rollbackNext.mock.calls[0][0].message).toBe('synthetic rollback');
  const rollbackShadow=[...objectMap.keys()].find(key=>!prior.has(key)&&real.isShadowKey(key));
  expect(rollbackShadow).toBeTruthy();
  expect((await q('SELECT id FROM restaurant_support_case_attachments WHERE file_key=$1',[rollbackSource])).rows).toEqual([]);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  withTransaction.mockImplementation(tx);

  // Existing retained archive can be staged, but no new API authority.
  const archivedSource='restaurant-support-cases/'+'c'.repeat(32)+'.pdf';
  objectMap.set(archivedSource,bytes);
  const archived=(await q("INSERT INTO restaurant_support_case_attachments(case_id,uploaded_by_user_id,file_url,file_key,file_type,file_name,file_size,attachment_type) VALUES(43,$1,$2,$3,'application/pdf','archive.pdf',$4,'document') RETURNING id",[owner,'private://'+archivedSource,archivedSource,bytes.length])).rows[0];
  await q("INSERT INTO restaurant_support_case_attachments(case_id,file_url) VALUES(43,'https://synthetic.invalid/legacy-old')");
  const ownerQueue=async(k,reason)=>{await q("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,NOW()+INTERVAL '24 hours') ON CONFLICT(storage_key) DO UPDATE SET deleted_at=NULL,not_before=EXCLUDED.not_before",[k,reason]);return true;};
  const staged=await readiness.backfillBatchInternal({db,transaction:tx,storage,queue:ownerQueue,env});
  expect(staged).toMatchObject({scanned:2,staged:1,blocked:1});
  const archivedRow=(await q('SELECT * FROM restaurant_support_case_attachments WHERE id=$1',[archived.id])).rows[0];
  expect(real.isShadowKey(archivedRow.encrypted_storage_key)).toBe(true);
  const archivedRes=response(),archivedNext=jest.fn();await ctrl.downloadCustomerAttachment(req(owner,{params:{caseId:'43',attachmentId:String(archived.id)}}),archivedRes,archivedNext);
  expect(archivedNext.mock.calls[0][0].status).toBe(404);expect(archivedRes.end).not.toHaveBeenCalled();
  const complete=await readiness.verifyBatchInternal({db,transaction:tx,storage,env});
  expect(complete).toMatchObject({verified:3,blocked:1,totalRetained:'4',activationApproved:false});
  // Both archived committed evidence and current committed bytes survive
  // worker; an unlinked shadow from unsuccessful upload is reclaimed.
  const orphan=real.createShadowKey();objectMap.set(orphan,Buffer.from('orphan'));await ownerQueue(orphan,'fixture');
  await sql.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  storage.deleteFile.mockImplementation(async key=>objectMap.delete(key));
  const drained=await processStorageDeletionQueue();
  expect(drained).toMatchObject({kept:5,deleted:3,failed:0});
  expect(new Set(storage.deleteFile.mock.calls.map(([key])=>key))).toEqual(new Set([orphan,rollbackSource,rollbackShadow]));
  expect(objectMap.has(ackSource)&&objectMap.has(acknowledged.encrypted_storage_key)).toBe(true);
  expect(objectMap.has(key)).toBe(true);expect(objectMap.has(archivedRow.encrypted_storage_key)).toBe(true);
  // Present corrupt ciphertext is never rewritten; drift blocks proof.
  objectMap.set(archivedRow.encrypted_storage_key,Buffer.from('invalid ciphertext'));
  const corrupt=await readiness.verifyBatchInternal({db,transaction:tx,storage,env});
  expect(corrupt.invalid).toBe(1);
  const retry=await readiness.backfillBatchInternal({db,transaction:tx,storage,queue:ownerQueue,env});
  expect(retry.staged).toBe(0);expect(retry.blocked).toBe(1);
 }finally{await sql.close();}
},30000);
async function assertReject(promise,code){await expect(promise).rejects.toMatchObject({code});}

test('generic local/S3 signer entry points refuse opaque support ciphertext; no public route',async()=>{
 const actual=jest.requireActual('../utils/storage');
 await expect(actual.getSignedDownloadUrl(shadow,900)).rejects.toThrow('authenticated download');
 expect(actual.isPublicKeyAllowed(shadow)).toBe(false);
 expect(actual.verifyLocalDownloadSignature(shadow,String(Math.floor(Date.now()/1000)+900),'fixture')).toBe(false);
 expect(()=>actual.getPublicUrl(shadow)).toThrow();
});
test('bounded provider calls pass cancellation and cannot link a late response',async()=>{
 jest.useFakeTimers();
 try{
  const stalled={uploadFile:jest.fn((key,_bytes,_type,{abortSignal})=>new Promise((resolve,reject)=>{
    abortSignal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
  }))};
  const put=real.putBounded(stalled,shadow,bytes,'application/octet-stream');
  const rejection=expect(put).rejects.toThrow('support_attachment_encryption_unavailable');
  await jest.advanceTimersByTimeAsync(120000);await rejection;
  const reader={getObjectStream:jest.fn((key,{abortSignal})=>new Promise(resolve=>{
    abortSignal.addEventListener('abort',()=>resolve(null),{once:true});
  }))};
  const read=real.readBounded(reader,shadow,1000);
  const readFailure=expect(read).rejects.toThrow('support_attachment_encryption_unavailable');
  await jest.advanceTimersByTimeAsync(120000);await readFailure;
 }finally{jest.useRealTimers();}
});
