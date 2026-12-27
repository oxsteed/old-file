'use strict';
const {Readable}=require('node:stream'),{EventEmitter}=require('node:events');
jest.unmock('../utils/transaction');
jest.mock('../security/careerResumeEncryption',()=>({...jest.requireActual('../security/careerResumeEncryption'),STAGE_CAREER_RESUME_ENCRYPTION:true,READ_CAREER_RESUME_ENCRYPTION:true}));
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../utils/storage',()=>({...jest.requireActual('../utils/storage'),generateKey:jest.fn(),uploadFile:jest.fn(),getObjectStream:jest.fn(),deleteFile:jest.fn(),getSignedDownloadUrl:jest.fn()}));
jest.mock('../services/careers/shareLedger',()=>({...jest.requireActual('../services/careers/shareLedger'),logAccess:jest.fn(async()=>{})}));
jest.mock('../controllers/careers/common',()=>({...jest.requireActual('../controllers/careers/common'),applicationWithAccess:jest.fn()}));
const e=jest.requireActual('../security/careerResumeEncryption'),flags=require('../security/careerResumeEncryption');
const db=require('../db'),storage=require('../utils/storage'),profile=require('../services/careers/profile'),rd=require('../services/careers/resumeDownload');
const worker=require('../controllers/careers/workerController'),employer=require('../controllers/careers/employerController');
const common=require('../controllers/careers/common'),{logAccess}=require('../services/careers/shareLedger');
const {fileTypeFromBuffer}=require('file-type'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='65'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'resumefixture'}))};
const owner='00000000-0000-4000-8000-000000000111',viewer='00000000-0000-4000-8000-000000000222';
const source='career-resumes/'+owner+'/'+ 'a'.repeat(32)+'.pdf',shadow=e.PREFIX+'b'.repeat(64)+'.enc';
const bytes=Buffer.from('%PDF-1.4\n<< /Length 500 >>\nstream\nBT ('+'Synthetic worker experience with kitchen preparation, inventory, food service and customer service. '.repeat(4)+'worker@example.invalid) Tj ET\nendstream\n%%EOF');
const id=e.sourceIdentity(source);
const row={source_fingerprint:id.fingerprint,source_owner_id:owner,encrypted_storage_key:shadow,content_type:'application/pdf',size_bytes:bytes.length,encrypted_payload_format:e.FORMAT};
const app={id:'9',user_id:owner,stage:'offer',hide_identity_until_offer:true,resume_storage_key:source,anonymized_at:null};
const map=new Map();
let previous;beforeAll(()=>{previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);});
afterAll(()=>{for(const[k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;});
beforeEach(()=>{
 jest.clearAllMocks();fileTypeFromBuffer.mockResolvedValue({mime:'application/pdf',ext:'pdf'});
 map.clear();map.set(source,bytes);map.set(shadow,e.seal(bytes,source,row,env));
 storage.generateKey.mockReturnValue(source);
 storage.uploadFile.mockImplementation(async(k,b)=>{map.set(k,b);return k;});
 storage.getObjectStream.mockImplementation(async k=>map.has(k)?Readable.from([map.get(k)]):null);
 storage.deleteFile.mockImplementation(async k=>{map.delete(k);});
 common.applicationWithAccess.mockResolvedValue({app,access:{kind:'business',businessId:17}});
 db.query.mockImplementation(async(sql,p)=>{
   if(sql.includes('FROM users'))return{rows:[{id:p[0],role:'customer',is_active:true,totp_enabled:false,first_name:'Fixture',last_name:'Worker'}]};
   if(sql.includes('FROM career_profiles WHERE user_id'))return{rows:[{resume_storage_key:source,resume_filename:'Fixture.pdf'}]};
   if(sql.includes('FROM career_resume_objects'))return{rows:[row]};
   if(sql.includes('INSERT INTO career_ai_runs'))return{rows:[{id:123}]};
   return{rows:[]};
 });
});
function response(){const r=new EventEmitter();r.status=jest.fn().mockReturnValue(r);r.json=jest.fn();r.set=jest.fn();r.type=jest.fn();r.end=jest.fn(()=>r.emit('finish'));r.destroy=jest.fn(()=>r.emit('close'));return r;}
function req(actor=owner){return {user:{id:actor},params:{id:'9'},headers:{},body:{}};}
test('source fingerprint stable, exact source owner/type/size/shadow authenticated; no retained identity link binding',()=>{
 const ciphertext=e.seal(bytes,source,row,env);expect(e.open(ciphertext,source,row,env)).toEqual(bytes);
 for(const altered of [{source_owner_id:viewer},{source_fingerprint:'0'.repeat(64)},{size_bytes:bytes.length-1},{content_type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'},{encrypted_storage_key:e.PREFIX+'c'.repeat(64)+'.enc'}])
   expect(()=>e.open(ciphertext,source,{...row,...altered},env)).toThrow();
 expect(()=>e.open(ciphertext,source.replace('a'.repeat(32),'d'.repeat(32)),row,env)).toThrow();
 expect(()=>e.seal(bytes,source,row,{ENCRYPTION_KEY:kek})).toThrow();
 expect(()=>e.sourceIdentity('https://synthetic.invalid/resume.pdf')).toThrow();
 expect(e.open(ciphertext,source,{...row,user_id:null,legal_hold:true},env)).toEqual(bytes);
 expect(e.STAGE_CAREER_RESUME_ENCRYPTION).toBe(false);expect(e.READ_CAREER_RESUME_ENCRYPTION).toBe(false);
});
test('strict own metadata and binary handlers use current owner, no URLs/keys and exact authenticated bytes',async()=>{
 let r=response(),next=jest.fn();await worker.downloadResume(req(),r,next);
 expect(next).not.toHaveBeenCalled();expect(r.json.mock.calls[0][0]).toEqual({url:null,download_authenticated:true,size_bytes:bytes.length,filename:'Fixture.pdf'});
 r=response();next=jest.fn();await worker.downloadEncryptedResume(req(),r,next);
 expect(next).not.toHaveBeenCalled();expect(r.end).toHaveBeenCalledWith(bytes);expect(r.set).toHaveBeenCalledWith('Cache-Control','private, no-store');
 expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();expect(storage.getObjectStream).toHaveBeenCalledWith(shadow,expect.objectContaining({abortSignal:expect.anything()}));
 expect(db.query.mock.calls.filter(([sql])=>sql.includes('FROM career_profiles WHERE user_id')).every(([,p])=>p[0]===owner)).toBe(true);
});
test('strict employer binary rechecks actual app access/stage and logs once, identity-hidden and revoked scope deny',async()=>{
 let r=response(),next=jest.fn();await employer.downloadEncryptedResume(req(viewer),r,next);
 expect(next).not.toHaveBeenCalled();expect(r.end).toHaveBeenCalledWith(bytes);
 expect(common.applicationWithAccess).toHaveBeenCalledTimes(2);
 expect(logAccess).toHaveBeenCalledWith(db,{viewerUserId:viewer,businessId:17,subjectUserId:owner,context:'application',applicationId:'9',factTypes:[]});
 common.applicationWithAccess.mockResolvedValue({app:{...app,stage:'received'},access:{businessId:17}});
 storage.getObjectStream.mockClear();r=response();next=jest.fn();await employer.downloadEncryptedResume(req(viewer),r,next);
 expect(next.mock.calls[0][0].code).toBe('identity_hidden');expect(storage.getObjectStream).not.toHaveBeenCalled();
 common.applicationWithAccess.mockResolvedValueOnce({app,access:{businessId:17}}).mockRejectedValueOnce(Object.assign(Error('scope revoked'),{status:404}));
 r=response();next=jest.fn();await employer.downloadEncryptedResume(req(viewer),r,next);expect(r.end).not.toHaveBeenCalled();expect(next).toHaveBeenCalled();
});
test('held identity-unlinked application retains exact source via existing employer access without new subject log',async()=>{
 common.applicationWithAccess.mockResolvedValue({app:{...app,user_id:null,legal_hold:true},access:{businessId:17}});
 const r=response(),next=jest.fn();await employer.downloadEncryptedResume(req(viewer),r,next);
 expect(next).not.toHaveBeenCalled();expect(r.end).toHaveBeenCalledWith(bytes);expect(logAccess).not.toHaveBeenCalled();
});
test('foreign source/profile or stale current own pointer fails before plaintext response',async()=>{
 let r=response(),next=jest.fn();await worker.downloadEncryptedResume(req(viewer),r,next);
 expect(next.mock.calls[0][0].status).toBe(503);expect(storage.getObjectStream).not.toHaveBeenCalled();
 db.query.mockImplementation(async(sql,p)=>{
  if(sql.includes('FROM users'))return{rows:[{id:p[0],role:'customer',is_active:true}]};
  if(sql.includes('FROM career_profiles WHERE user_id'))return{rows:[{resume_storage_key:source,resume_filename:'Fixture.pdf'}]};
  return{rows:[row]};
 });
 storage.getObjectStream.mockImplementationOnce(async()=>{db.query.mockImplementation(async(sql,p)=>sql.includes('FROM users')?{rows:[{id:p[0],is_active:true}]}:{rows:[]});return Readable.from([map.get(shadow)]);});
 r=response();next=jest.fn();await worker.downloadEncryptedResume(req(),r,next);expect(r.end).not.toHaveBeenCalled();expect(next).toHaveBeenCalled();
});
test('strict parser reads only current own authenticated shadow with mock generator; no legacy loader or actual provider',async()=>{
 const resume=require('../services/careers/marketplace/resume');
 const prior=process.env.CAREERS_AI_RESUME_PARSE_ENABLED;process.env.CAREERS_AI_RESUME_PARSE_ENABLED='true';
 const generate=jest.fn(async()=>({output:{work_history:[],education:[],licenses:[],skills:['prep']},model:'fixture',digest:'fixture'}));
 const legacyLoader=jest.fn();
 try{
  const result=await resume.parseResume(db,owner,{generateImpl:generate,loadImpl:legacyLoader,storageImpl:storage});
  expect(result.available).toBe(true);expect(result.verification).toBe('self_reported');
  expect(legacyLoader).not.toHaveBeenCalled();expect(generate).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(generate.mock.calls)).not.toContain('worker@example.invalid');
  map.set(shadow,Buffer.from('corrupt'));generate.mockClear();
  await expect(resume.parseResume(db,owner,{generateImpl:generate,loadImpl:legacyLoader,storageImpl:storage})).rejects.toThrow();
  expect(generate).not.toHaveBeenCalled();
 }finally{if(prior===undefined)delete process.env.CAREERS_AI_RESUME_PARSE_ENABLED;else process.env.CAREERS_AI_RESUME_PARSE_ENABLED=prior;}
});
test('generic storage refuses signing shadow and public URL, source path unchanged',async()=>{
 const actual=jest.requireActual('../utils/storage');
 await expect(actual.getSignedDownloadUrl(shadow)).rejects.toThrow('authenticated download');
 expect(actual.isPublicKeyAllowed(shadow)).toBe(false);
 expect(actual.verifyLocalDownloadSignature(shadow,String(Math.floor(Date.now()/1000)+900),'fixture')).toBe(false);
});

const pgliteModule=process.env.PGLITE_MODULE;
(pgliteModule?test:test.skip)('actual PostgreSQL shared sidecar: two snapshot refs, retained unlinked hold, unique backfill, exact paired cleanup and ambiguity',async()=>{
 const {PGlite}=require(pgliteModule),fs=require('fs'),path=require('path'),pg=new PGlite();
 const proof=require('../services/careers/resumeReadiness'),cleanup=require('../services/storageCleanupService'),refs=require('../services/careers/resumeReferences');
 const {withTransaction}=jest.requireActual('../utils/transaction');
 const q=async(sql,p=[])=>{const r=await pg.query(sql,p);return{rows:r.rows,rowCount:r.affectedRows??r.rows.length};};
 const client={query:q,release(){}};
 const tx=async(_pool,operation)=>{await pg.exec('BEGIN');try{const out=await operation(client);await pg.exec('COMMIT');return out;}catch(err){await pg.exec('ROLLBACK');throw err;}};
 try{
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean,deleted_at timestamptz,profile_photo_url text);
    CREATE TABLE career_profiles(user_id uuid PRIMARY KEY,headline text,summary text,skill_codes text[],languages text[],desired_roles text[],visibility text,resume_storage_key text,resume_filename text,updated_at timestamptz);
    CREATE TABLE career_profile_share_current(user_id uuid PRIMARY KEY);
    CREATE TABLE career_applications(id bigint PRIMARY KEY,user_id uuid,legal_hold boolean,resume_storage_key text);
    CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
    CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
    CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
    CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
    CREATE TABLE marketplace_products(product_image_url text);
    CREATE TABLE qr_codes(logo_url text);
    CREATE TABLE support_conversation_messages(attachment_url text);`);
  for(const migration of ['779_storage_deletion_queue.sql','20261227040800_career_resume_encrypted_objects.sql','20261227040800_career_resume_encrypted_objects.sql'])
    await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8'));
  await q('INSERT INTO users VALUES($1,TRUE,NULL,NULL)',[owner]);
  db.query.mockImplementation(q);db.connect.mockResolvedValue(client);map.clear();
  const options={uploadImpl:storage.uploadFile,generateKeyImpl:()=>source,enqueueDeletion:cleanup.enqueueStorageDeletion,
    refreshReservation:cleanup.refreshStagedUploadReservation,transaction:tx,storage};
  const file={buffer:bytes,size:bytes.length,originalname:'Fixture.pdf',detectedMime:'application/pdf'};
  await profile.saveResume(db,owner,file,options);
  const sidecar=(await q('SELECT * FROM career_resume_objects')).rows[0];
  expect(sidecar.source_fingerprint).toBe(id.fingerprint);expect(sidecar.source_owner_id).toBe(owner);
  expect(JSON.stringify(sidecar)).not.toContain(source);expect(e.open(map.get(sidecar.encrypted_storage_key),source,sidecar,env)).toEqual(bytes);
  await tx(db,async c=>{
    const p=await refs.loadResumeSnapshotProfile(c,owner);
    await c.query('INSERT INTO career_applications VALUES(1,$1,FALSE,$2),(2,NULL,TRUE,$2)',[owner,p.resume_storage_key]);
  });
  expect((await q('SELECT COUNT(*)::int AS n FROM career_resume_objects')).rows[0].n).toBe(1);
  expect(await proof.verifyInternal({db,storage,env})).toMatchObject({verified:1,totalSources:'1',totalMissing:'0'});
  const retiredEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify([
    ...generateExplicitKeyring({newKekHex:kek,version:'resumerotated'}),
    ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(entry=>({...entry,status:'retired'})),
  ])};
  expect(await proof.verifyInternal({db,storage,env:retiredEnv})).toMatchObject({verified:0,retired:1,activationApproved:false});
  await tx(db,c=>profile.deleteResume(c,owner,{enqueueDeletion:cleanup.enqueueStorageDeletion}));
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({kept:2,deleted:0});
  expect(map.has(source)&&map.has(sidecar.encrypted_storage_key)).toBe(true);
  // Exact retained/unlinked pointer prevents reclaim even if older queued
  // before the fix. Synthetic test removes only the nonheld pointer.
  await q('UPDATE career_applications SET resume_storage_key=NULL WHERE id=1');
  await cleanup.enqueueStorageDeletion(source,'careers_erasure');
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({kept:1,deleted:0});
  expect((await q('SELECT legal_hold,resume_storage_key FROM career_applications WHERE id=2')).rows[0]).toEqual({legal_hold:true,resume_storage_key:source});
  // Simulate existing authorized retention unlink after synthetic hold release.
  await tx(db,async c=>{await c.query('UPDATE career_applications SET legal_hold=FALSE,resume_storage_key=NULL WHERE id=2');await refs.queueReleasedResume(c,source,'career_resume_retention_expired',cleanup.enqueueStorageDeletion);});
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({deleted:1});
  expect(map.has(source)||map.has(sidecar.encrypted_storage_key)).toBe(false);
  expect((await q('SELECT COUNT(*)::int AS n FROM career_resume_objects')).rows[0].n).toBe(0);
  // Historical source with two actual refs backfills exactly once. URL-only
  // or noncanonical key never guessed; conflicting linked owner blocks.
  const old='career-resumes/'+owner+'/'+'c'.repeat(32)+'.pdf',foreign='career-resumes/'+owner+'/'+'d'.repeat(32)+'.pdf';
  map.set(old,bytes);map.set(foreign,bytes);
  await q('INSERT INTO career_applications VALUES(3,NULL,TRUE,$1),(4,$2,FALSE,$1),(5,$3,FALSE,$4),(6,NULL,TRUE,$5)',[old,owner,viewer,foreign,'legacy-opaque']);
  const staged=await proof.backfillInternal({db,transaction:tx,storage,queue:cleanup.enqueueStorageDeletion,refresh:cleanup.refreshStagedUploadReservation,env});
  expect(staged).toMatchObject({scanned:3,staged:1,blocked:2});
  expect(await proof.backfillInternal({db,transaction:tx,storage,queue:cleanup.enqueueStorageDeletion,refresh:cleanup.refreshStagedUploadReservation,env})).toMatchObject({staged:0,existing:1,blocked:2});
  const report=await proof.verifyInternal({db,storage,env});
  expect(report).toMatchObject({verified:1,blocked:2,totalSources:'3',totalMissing:'2',activationApproved:false});
  const oldSide=(await q('SELECT * FROM career_resume_objects')).rows[0];
  map.set(oldSide.encrypted_storage_key,Buffer.from('corrupt'));
  expect((await proof.verifyInternal({db,storage,env})).invalid).toBe(1);
  expect((await proof.backfillInternal({db,transaction:tx,storage,queue:cleanup.enqueueStorageDeletion,refresh:cleanup.refreshStagedUploadReservation,env})).staged).toBe(0);
  expect(map.get(oldSide.encrypted_storage_key)).toEqual(Buffer.from('corrupt'));
  // Ambiguous actual commit retains both; rollback reclaims both.
  const uncertain='career-resumes/'+owner+'/'+'e'.repeat(32)+'.pdf';
  await expect(profile.saveResume(db,owner,file,{...options,generateKeyImpl:()=>uncertain,transaction:async(d,fn)=>{await tx(d,fn);throw Error('ack lost');}})).rejects.toThrow('ack lost');
  const uncertainRow=await e.getSidecar(db,uncertain);expect(uncertainRow).not.toBeNull();
  const rolled='career-resumes/'+owner+'/'+'f'.repeat(32)+'.pdf',before=new Set(map.keys());
  await expect(profile.saveResume(db,owner,file,{...options,generateKeyImpl:()=>rolled,transaction:async(d,fn)=>tx(d,async c=>{await fn(c);throw Error('rollback');})})).rejects.toThrow('rollback');
  const rollShadow=[...map.keys()].find(k=>!before.has(k)&&e.isShadowKey(k));
  expect(await e.getSidecar(db,rolled)).toBeNull();expect(rollShadow).toBeTruthy();
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  const drained=await cleanup.processStorageDeletionQueue();
  expect(drained.failed).toBe(0);expect(map.has(uncertain)&&map.has(uncertainRow.encrypted_storage_key)).toBe(true);
  expect(map.has(rolled)||map.has(rollShadow)).toBe(false);
 }finally{await pg.close();}
},30000);
