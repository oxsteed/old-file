'use strict';
// Canonical access request writer SQL, real native disposable PG16 and
// synthetic exclusive object adapter only. No provider, real data or keys.
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),Module=require('node:module'),{Client,Pool}=require('pg'),{Readable}=require('node:stream');
const keys=require('../utils/encryptionKeyring');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const ownerId=id(1),other=id(2),reviewer=id(3),otherReviewer=id(4);
const raw=Buffer.from('%PDF-1.4\nSynthetic only\n%%EOF\n');
test('actual access request upload, conditional source+shadow, native custody and strict scoped read',async()=>{
 a(!Object.keys(process.env).some(k=>/^(DATABASE_URL$|AWS_|S3_|OXSTEED_)/.test(k)));
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-access-conditional-')),data=path.join(root,'db'),bin=process.env.PG16_BIN_DIR,port=crypto.randomInt(55000,59000);
 fs.chmodSync(root,0o700);a(bin&&path.isAbsolute(bin));
 const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root},encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
 const kek=crypto.randomBytes(32),ring=keys.generateExplicitKeyring({newKekHex:kek.toString('hex'),version:'accessfixture'}),env={OXSTEED_KEK:kek.toString('hex'),OXSTEED_DEK_KEYRING:JSON.stringify(ring)};
 let owner,pool,started=false;const load=Module._load,objects=new Map(),queued=new Set();
 let staged=false,strict=false,legacyWrites=0,conditionalWrites=0,sourceNum=1,mode='ok',storage,readHook=null,objectReads=0;
 try{
  process.env.OXSTEED_KEK=env.OXSTEED_KEK;process.env.OXSTEED_DEK_KEYRING=env.OXSTEED_DEK_KEYRING;
  run('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale']);started=true;
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
  const cfg={host:root,port,database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000};
  owner=new Client({...cfg,user:'fixture_owner'});await owner.connect();const {rows:[meta]}=await owner.query("SELECT current_setting('server_version_num')::int v,current_setting('data_directory') d,inet_server_addr() ip");a(meta.v>=160000&&meta.v<170000);a.equal(meta.d,data);a.equal(meta.ip,null);
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL DEFAULT 'customer',is_active boolean DEFAULT true,deleted_at timestamptz);
   CREATE TABLE access_requests(id bigint PRIMARY KEY,applicant_id uuid NOT NULL,status text NOT NULL,capability text DEFAULT 'helper.offer_services',assigned_reviewer_id uuid,version int NOT NULL DEFAULT 1,evidence_revision int NOT NULL DEFAULT 0,updated_at timestamptz DEFAULT NOW());
   CREATE TABLE signup_provisioning_requests(id uuid PRIMARY KEY);
   CREATE TABLE fixture_decisions(request_id bigint,action text,actor_id uuid);
   CREATE ROLE fixture_app LOGIN NOSUPERUSER;`);
  for(const f of ['779_storage_deletion_queue.sql','20261201151132_reviewer_read_applications.sql','20261201233400_reviewer_protect_evidence.sql','20261227042400_access_request_attachment_encryption.sql'])await owner.query(fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8'));
  await owner.query('GRANT USAGE ON SCHEMA public TO fixture_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO fixture_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO fixture_app');
  await owner.query("INSERT INTO users(id,role) VALUES($1,'customer'),($2,'customer'),($3,'admin'),($4,'admin')",[ownerId,other,reviewer,otherReviewer]);await owner.query("INSERT INTO access_requests(id,applicant_id,status) VALUES(1,$1,'draft'),(2,$2,'draft'),(3,$1,'submitted')",[ownerId,other]);
  pool=new Pool({...cfg,user:'fixture_app',max:4});a.equal((await pool.query('SELECT current_user u')).rows[0].u,'fixture_app');
  const tx=async fn=>{const c=await pool.connect();try{await c.query('BEGIN');const v=await fn(c);await c.query('COMMIT');return v;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
  const err=(status,code,message)=>Object.assign(Error(message),{status,code});
  class AppError extends Error{constructor(message,status,code){super(message);this.status=status;this.code=code;}}
  const queue=async(key,reason,{client}={})=>{queued.add(key);await (client||pool).query("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,NOW()+interval '24 hours') ON CONFLICT(storage_key) DO UPDATE SET reason=EXCLUDED.reason",[key,reason]);return true;};
  storage={
   generateKey:(folder,name)=>folder+'/'+String(sourceNum++).padStart(32,'0')+'.pdf',
   uploadFile:async(k,b)=>{legacyWrites++;objects.set(k,Buffer.from(b));return k;},
   getObjectStream:async k=>{objectReads++;if(readHook)await readHook(k);return objects.has(k)?Readable.from([Buffer.from(objects.get(k))]):null;},
   putObjectIfAbsent:async(k,b)=>{
    conditionalWrites++;const {rows:[held]}=await owner.query("SELECT reason,not_before='infinity'::timestamptz AS held FROM storage_deletion_queue WHERE storage_key=$1",[k]);a(held?.held&&held.reason==='access-request-attachment-conditional-unverified');if(objects.has(k)||mode==='shadow-collision'&&k.includes('encrypted-'))return {stored:false};
    objects.set(k,Buffer.from(b));if(mode==='shadow-lost'&&k.includes('encrypted-'))throw Error('synthetic lost acknowledgement');return {stored:true};
   },
   readExact:async(k,{size,sha256})=>{const b=objects.get(k);if(!b||b.length!==size||crypto.createHash('sha256').update(b).digest('hex')!==sha256)throw Error('unavailable');return Buffer.from(b);},
   getSignedDownloadUrl:async()=>'/fixture-legacy-signed',
  };
  Module._load=function(request,parent,...rest){const f=parent?.filename||'';
   if(f.endsWith('/accessRequestAttachmentEncryption.js')&&request==='../middleware/errorHandler')return {AppError};
   if(f.endsWith('/reviewService.js')){
    if(request==='../../db')return pool;
    if(request==='../../security/userContactRead')return {userContactRead:{encrypted:false}};
    if(request==='../../security/accessRequestAttachmentEncryption'){const actual=load.call(this,request,parent,...rest);return {...actual,READ_ACCESS_REQUEST_ATTACHMENT:strict};}
    if(request==='../../utils/storage')return storage;
    if(request==='../../middleware/adminAuth')return {lookupGrants:async who=>[reviewer,otherReviewer].includes(who)?[{region_id:null}]:[]};
    if(request==='./accessService')return {_internal:{err,tx}};
    if(['./lifecycle','./triage','./questionTemplates','./informationRounds','./privateNotes','./retention','./grantReconciliation'].includes(request))return {};
   }
   if(f.endsWith('/requestAttachments.js')){
    if(request==='../../db')return pool;
    if(request==='file-type')return {fileTypeFromBuffer:async()=>({mime:'application/pdf'})};
    if(request==='../../utils/storage')return storage;
    if(request==='../../security/accessRequestAttachmentEncryption'){const actual=load.call(this,request,parent,...rest);return {...actual,STAGE_ACCESS_REQUEST_ATTACHMENT:staged};}
    if(request==='../storageCleanupService')return {enqueueStorageDeletion:queue,refreshStagedUploadReservation:async()=>true};
    if(request==='../fileScanService')return {assertBufferScanClean:async()=>{}};
    if(request==='./accessService')return {_internal:{err,tx,writeDecision:async(c,row,v)=>c.query('INSERT INTO fixture_decisions VALUES($1,$2,$3)',[row.id,v.action,v.actorId])}};
   }return load.call(this,request,parent,...rest);
  };
  const enc=require('../security/accessRequestAttachmentEncryption');a.equal(enc.STAGE_ACCESS_REQUEST_ATTACHMENT,false);a.equal(enc.READ_ACCESS_REQUEST_ATTACHMENT,false);
  const getService=()=>{delete require.cache[require.resolve('../services/access/requestAttachments')];return require('../services/access/requestAttachments');};
  const file=()=>({buffer:Buffer.from(raw),originalname:'fixture.pdf'});
  // OFF original route remains unchanged and no conditional capability is required.
  let svc=getService();const legacy=await svc.addAttachment(ownerId,'1',file());a.equal(legacy.status,201);a.equal(legacyWrites,1);a.equal(conditionalWrites,0);
  staged=true;svc=getService();
  const conditional=storage.putObjectIfAbsent;delete storage.putObjectIfAbsent;
  await a.rejects(svc.addAttachment(ownerId,'1',file()),{code:'access_attachment_conditional_storage_unavailable'});a.equal(legacyWrites,1);a.equal(conditionalWrites,0);
  storage.putObjectIfAbsent=conditional;
  await a.rejects(svc.addAttachment(other,'1',file()),{code:'access_request_not_found'});await a.rejects(svc.addAttachment(ownerId,'3',file()),{code:'invalid_transition'});a.equal(conditionalWrites,0);
  // Exact reserved source collision: no legacy PUT, no overwrite.
  const collision='access-requests/1/'+String(sourceNum).padStart(32,'0')+'.pdf';objects.set(collision,Buffer.from('prior synthetic object'));
  await a.rejects(svc.addAttachment(ownerId,'1',file()),{code:'access_attachment_conditional_collision_or_uncertain'});a.equal(objects.get(collision).toString(),'prior synthetic object');
  const hold=await owner.query("SELECT reason,not_before='infinity'::timestamptz AS held FROM storage_deletion_queue WHERE storage_key=$1",[collision]);a.equal(hold.rows[0].held,true);a.equal(hold.rows[0].reason,enc.CONDITIONAL_HOLD);
  // Existing canonical queue UPSERT may never overwrite an unproved hold.
  const cleanupSource=fs.readFileSync(path.join(__dirname,'../services/storageCleanupService.js'),'utf8');
  const upsert=cleanupSource.match(/INSERT INTO storage_deletion_queue \(storage_key, reason, not_before\)[\s\S]*?WHERE storage_deletion_queue.reason <> 'access-request-attachment-conditional-unverified'/)[0];
  const ordinary='business-covers/synthetic-fixture.jpg';
  a.equal((await pool.query(upsert,[ordinary,'synthetic ordinary insert',24])).rowCount,1);
  a.equal((await pool.query(upsert,[ordinary,'synthetic ordinary update',24])).rowCount,1);
  a.equal((await owner.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[ordinary])).rows[0].reason,'synthetic ordinary update');
  a.equal((await pool.query(upsert,[collision,'synthetic cleanup',0])).rowCount,0);
  a.equal((await owner.query("SELECT reason FROM storage_deletion_queue WHERE storage_key=$1",[collision])).rows[0].reason,enc.CONDITIONAL_HOLD);
  a.equal(objects.get(collision).toString(),'prior synthetic object');
  const alreadyQueued='access-requests/1/'+String(sourceNum).padStart(32,'0')+'.pdf';
  await queue(alreadyQueued,'synthetic pre-existing queue');const beforeCount=conditionalWrites;
  await a.rejects(svc.addAttachment(ownerId,'1',file()));a.equal(conditionalWrites,beforeCount);
  a.equal((await owner.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[alreadyQueued])).rows[0].reason,'synthetic pre-existing queue');
  const before=(await owner.query('SELECT version,evidence_revision FROM access_requests WHERE id=1')).rows[0];
  for(const fault of ['shadow-collision','shadow-lost']){
   mode=fault;await a.rejects(svc.addAttachment(ownerId,'1',file()));
   a.deepEqual((await owner.query('SELECT version,evidence_revision FROM access_requests WHERE id=1')).rows[0],before);
   a.equal((await owner.query('SELECT count(*)::int n FROM access_request_attachments WHERE request_id=1')).rows[0].n,1);
  }
  const {rows:[holds]}=await owner.query("SELECT count(*)::int n,count(*) FILTER(WHERE not_before<=clock_timestamp())::int due FROM storage_deletion_queue WHERE reason=$1",[enc.CONDITIONAL_HOLD]);
  a(holds.n>=5);a.equal(holds.due,0);
  mode='ok';const result=await svc.addAttachment(ownerId,'1',file());a.equal(result.status,201);a(!JSON.stringify(result).includes('private/encrypted'));a.equal(legacyWrites,1);
  const {rows:[row]}=await owner.query('SELECT * FROM access_request_attachments WHERE id=$1',[result.body.attachment.id]);a(enc.metadataReady(row));a(objects.get(row.storage_key).equals(raw));a(!objects.get(row.encrypted_storage_key).includes(raw));
  a.equal((await owner.query('SELECT evidence_revision FROM access_requests WHERE id=1')).rows[0].evidence_revision,before.evidence_revision+1);
  const {rows:admitted}=await owner.query("SELECT reason,not_before<'infinity'::timestamptz AS finite FROM storage_deletion_queue WHERE storage_key=ANY($1::text[])",[[row.storage_key,row.encrypted_storage_key]]);
  a.equal(admitted.length,2);a(admitted.every(x=>x.finite&&['access-request-attachment-upload','access-request-attachment-shadow'].includes(x.reason)));
  const collect=async stream=>{const b=[];for await(const p of stream)b.push(p);return Buffer.concat(b);};
  // Existing actual reviewer service/registry/resolver, native live SQL:
  // restricted assigned admin only, fresh second authorization after read.
  await owner.query('UPDATE access_requests SET assigned_reviewer_id=$1 WHERE id=1',[reviewer]);
  await owner.query('UPDATE access_request_attachments SET restricted=true WHERE id=$1',[row.id]);
  const review=require('../services/access/reviewService');
  const readsBefore=objectReads;strict=false;
  a.equal((await review.attachmentDownload({id:reviewer},'1',String(row.id))).downloadUrl,'/fixture-legacy-signed');
  await a.rejects(review.attachmentDownload({id:reviewer},'1',String(row.id),{content:true}),{status:404});a.equal(objectReads,readsBefore);
  strict=true;
  const info=await review.attachmentDownload({id:reviewer},'1',String(row.id));a.equal(info.downloadUrl,null);a.equal(info.downloadAuthenticated,true);a.equal(objectReads,readsBefore);
  await a.rejects(review.attachmentDownload({id:otherReviewer},'1',String(row.id),{content:true}),{status:403});a.equal(objectReads,readsBefore);
  await a.rejects(review.attachmentDownload({id:ownerId},'1',String(row.id),{content:true}),{status:404});a.equal(objectReads,readsBefore);
  await a.rejects(review.attachmentDownload({id:reviewer},'2',String(row.id),{content:true}),{status:404});a.equal(objectReads,readsBefore);
  a((await collect((await review.attachmentDownload({id:reviewer},'1',String(row.id),{content:true})).stream)).equals(raw));
  readHook=async()=>{await owner.query('UPDATE users SET is_active=false WHERE id=$1',[reviewer]);};
  await a.rejects(review.attachmentDownload({id:reviewer},'1',String(row.id),{content:true}),{status:404});
  readHook=null;await owner.query('UPDATE users SET is_active=true WHERE id=$1',[reviewer]);
  readHook=async()=>{await owner.query('UPDATE access_requests SET assigned_reviewer_id=$1 WHERE id=1',[otherReviewer]);};
  await a.rejects(review.attachmentDownload({id:reviewer},'1',String(row.id),{content:true}),{status:403});
  readHook=null;await owner.query('UPDATE access_requests SET assigned_reviewer_id=$1 WHERE id=1',[reviewer]);
  const encrypted=objects.get(row.encrypted_storage_key);objects.set(row.encrypted_storage_key,Buffer.from('tamper'));
  await a.rejects(review.attachmentDownload({id:reviewer},'1',String(row.id),{content:true}));objects.set(row.encrypted_storage_key,encrypted);
  // Actual detach remains transactional and owns exact compensation keys.
  await svc.deleteForApplicant(ownerId,'1',String(row.id));
  a.equal((await owner.query('SELECT count(*)::int n FROM access_request_attachments WHERE id=$1',[row.id])).rows[0].n,0);
  const {rows:deletions}=await owner.query("SELECT reason FROM storage_deletion_queue WHERE storage_key=ANY($1::text[])",[[row.storage_key,row.encrypted_storage_key]]);
  a.equal(deletions.length,2);a(deletions.every(x=>x.reason==='access-request-attachment-detach'));a(objects.has(row.storage_key)&&objects.has(row.encrypted_storage_key));
 }finally{Module._load=load;delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;keys.resetKeyringCacheForTests();kek.fill(0);if(pool)await pool.end();if(owner)await owner.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
