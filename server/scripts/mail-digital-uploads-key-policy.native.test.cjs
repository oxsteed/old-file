'use strict';
// Exact production service + capability SQL on disposable PG16 and an
// in-memory synthetic object store. No actual provider, credentials/files.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),Module=require('node:module'),{Readable}=require('node:stream'),{Client,Pool}=require('pg');
const ring=require('../utils/encryptionKeyring'),policy=require('../security/mailDigitalUploadsKeyPolicy');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const recipient=uuid(1),stationOwner=uuid(2),outsider=uuid(3),station=uuid(4),shipment=uuid(5),scan=uuid(6),shipment2=uuid(7),scan2=uuid(8);
function synthetic(){
 const kek=crypto.randomBytes(32),fresh=ring.generateExplicitKeyring({newKekHex:kek.toString('hex'),version:'maildedicated'});
 const id=ring.bootstrapKeyId('uploads'),dek=crypto.randomBytes(32);
 const bootstrap={keyId:id,purpose:'uploads',status:'active',wrapped:ring.wrapDek(kek,id,'uploads',dek)};
 const old={OXSTEED_KEK:kek.toString('hex'),OXSTEED_DEK_KEYRING:JSON.stringify([...fresh.filter(x=>x.purpose!=='uploads'),bootstrap])};
 const current={OXSTEED_KEK:kek.toString('hex'),OXSTEED_DEK_KEYRING:JSON.stringify([...fresh,{...bootstrap,status:'retired'}])};
 kek.fill(0);dek.fill(0);return {old,current};
}
test('dedicated generation and exact current envelope admission, retired legacy remains authenticated',()=>{
 const {old,current}=synthetic(),context={purpose:'uploads',table:'oxsteed_mail_digital_scans',column:'encrypted_scan_object_v2',rowId:uuid(6)};
 assert.throws(()=>policy.requireDedicatedUploadsGeneration(old));
 assert.throws(()=>policy.requireDedicatedUploadsGeneration({OXSTEED_KEK:old.OXSTEED_KEK}));
 const key=policy.requireDedicatedUploadsGeneration(current),oldCipher=ring.encryptValue('legacy fixture',context,old),newCipher=ring.encryptValue('new fixture',context,current);
 policy.requireCurrentUploadEnvelope(newCipher,key,context,'new fixture',current);
 assert.throws(()=>policy.requireCurrentUploadEnvelope(oldCipher,key,context,'legacy fixture',current));
 assert.throws(()=>policy.requireCurrentUploadEnvelope('v2.'+key,key,context,'new fixture',current));
 assert.throws(()=>policy.requireCurrentUploadEnvelope(newCipher,key,context,'new fixture',old));
 assert.equal(ring.decryptValue(oldCipher,context,current),'legacy fixture');
 assert.throws(()=>ring.decryptValue(oldCipher,{...context,rowId:uuid(9)},current));
 assert.throws(()=>policy.requireCurrentUploadEnvelope(newCipher,key,{...context,rowId:uuid(9)},'new fixture',current));
 assert.throws(()=>policy.requireCurrentUploadEnvelope(newCipher,key,context,'wrong body',current));
 const loaded=ring.loadKeyring(current),kek=Buffer.from(current.OXSTEED_KEK,'hex'),legacy=crypto.randomBytes(32);
 const active=loaded.activeByPurpose.get('uploads'),other=loaded.activeByPurpose.get('identity'),prior=[...loaded.keys.values()].find(x=>x.purpose==='uploads'&&x.status==='retired');
 const replace=(material,id=key,extra={})=>({...current,...extra,OXSTEED_DEK_KEYRING:JSON.stringify([...JSON.parse(current.OXSTEED_DEK_KEYRING).filter(x=>x.keyId!==key),{keyId:id,purpose:'uploads',status:'active',wrapped:ring.wrapDek(kek,id,'uploads',material)}])});
 const derived=[...ring.PURPOSES.flatMap(p=>[ring.deriveBootstrapDek(kek,p),ring.deriveBootstrapDek(legacy,p)])];
 try{
  for(const material of [kek,legacy,other.dek,prior.dek,...derived]){
   assert.throws(()=>policy.requireDedicatedUploadsGeneration(replace(material,'uploads-renamed-key',{ENCRYPTION_KEY:legacy.toString('hex')})));
  }
  assert.throws(()=>policy.requireDedicatedUploadsGeneration(replace(other.dek,other.keyId)));
  assert.throws(()=>policy.requireDedicatedUploadsGeneration({...current,OXSTEED_BLIND_INDEX_KEY:active.dek.toString('hex')}));
  assert.throws(()=>policy.requireDedicatedUploadsGeneration({...current,OXSTEED_TIN_HMAC_KEY:active.dek.toString('hex')}));
  // Same ID, different genuinely dedicated material: preflight permits
  // that new ring shape, but it cannot authenticate the prior envelope.
  const changed=crypto.randomBytes(32);try{const changedEnv=replace(changed);assert.equal(policy.requireDedicatedUploadsGeneration(changedEnv),key);
   assert.throws(()=>policy.requireCurrentUploadEnvelope(newCipher,key,context,'new fixture',changedEnv));
  }finally{changed.fill(0);}
 }finally{kek.fill(0);legacy.fill(0);for(const d of derived)d.fill(0);for(const k of loaded.keys.values())k.dek.fill(0);}

});
test('actual Mail service and capability gates: default OFF, bootstrap before scan, generation drift rollback, prior wrapped key read',async()=>{
 assert(!Object.keys(process.env).some(k=>/^(DATABASE_URL$|AWS_|S3_|OXSTEED_)/.test(k)));
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-mail-key-native-')),data=path.join(root,'db'),bin=process.env.PG16_BIN_DIR,port=crypto.randomInt(55000,59000);
 fs.chmodSync(root,0o700);assert(bin&&path.isAbsolute(bin));
 const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root},encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
 let owner,pool,started=false;const originalLoad=Module._load,objects=new Map(),{old,current}=synthetic();
 const setEnv=e=>{process.env.OXSTEED_KEK=e.OXSTEED_KEK;process.env.OXSTEED_DEK_KEYRING=e.OXSTEED_DEK_KEYRING;ring.resetKeyringCacheForTests();};
 const raw=Buffer.from('%PDF-1.4\nSynthetic fixture only\n%%EOF\n');
 let writes=0,reads=0,scans=0,drift=null;
 try{
  run('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale']);started=true;
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
  const config={host:root,port,database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000};
  owner=new Client({...config,user:'fixture_owner'});await owner.connect();
  const {rows:[meta]}=await owner.query("SELECT current_setting('server_version_num')::int v,current_setting('data_directory') d,inet_server_addr() ip");assert(meta.v>=160000&&meta.v<170000);assert.equal(meta.d,data);assert.equal(meta.ip,null);
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean DEFAULT true,deleted_at timestamptz,is_banned boolean DEFAULT false);
   CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid,name text,status text,country_code text,training_completed_at timestamptz,identity_verified_at timestamptz,latitude float,longitude float);
   CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,mail_box_id uuid,recipient_user_id uuid,dest_station_id uuid,currency char(3),tracking_code text,status text,escrow_state text,hub_marketplace_order_id uuid);
   CREATE TABLE logistics_parcel_config(key text PRIMARY KEY,value jsonb);
   CREATE TABLE storage_deletion_queue(id bigserial PRIMARY KEY,storage_key text UNIQUE,reason text NOT NULL,not_before timestamptz NOT NULL DEFAULT NOW()+interval '1 day',deleted_at timestamptz);
   CREATE ROLE fixture_app LOGIN NOSUPERUSER;`);
  for(const f of ['20261231171500_oxsteed_mail_capabilities.sql','20261231171600_oxsteed_mail_digital_scans.sql'])await owner.query(fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8'));
  await owner.query("GRANT USAGE ON SCHEMA public TO fixture_app; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO fixture_app; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO fixture_app;");
  await owner.query('INSERT INTO users(id) VALUES($1),($2),($3)',[recipient,stationOwner,outsider]);
  await owner.query("INSERT INTO credit_stations VALUES($1,$2,'Fixture','active','HT',NOW(),NOW(),18.5,-72.3)",[station,stationOwner]);
  await owner.query("INSERT INTO logistics_parcel_config VALUES ('enabled','true'),('station_parcels_enabled','true'),('mail_boxes_enabled','true'),('storage_free_days','7'),('storage_hold_days','30')");
  for(const [sh,sc] of [[shipment,scan],[shipment2,scan2]]){
   await owner.query("INSERT INTO logistics_shipments(id,mail_box_id,recipient_user_id,dest_station_id,currency,tracking_code,status,escrow_state) VALUES($1,$2,$3,$4,'HTG','fixture','at_dest_station','held')",[sh,uuid(10),recipient,station]);
   await owner.query("INSERT INTO oxsteed_mail_digital_scans(id,shipment_id,recipient_user_id,station_id,capability_revision,currency,consent_version,consent_expires_at) VALUES($1,$2,$3,$4,1,'HTG','mail-digital-v1',NOW()+interval '1 day')",[sc,sh,recipient,station]);
  }
  pool=new Pool({...config,user:'fixture_app',max:2});assert.equal((await pool.query('SELECT current_user AS u')).rows[0].u,'fixture_app');
  const transact=async(_pool,fn)=>{const c=await pool.connect();try{await c.query('BEGIN');const v=await fn(c);await c.query('COMMIT');return v;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
  class AppError extends Error{constructor(message,status,code){super(message);this.code=code;this.status=status;}}
  Module._load=function(request,parent,...rest){
   const name=parent?.filename||'';
   if(name.endsWith('/oxsteedMailDigitalService.js')||name.endsWith('/oxsteedMailCapabilities.js')){
    if(request==='../db')return pool;
    if(request==='../utils/transaction')return {withTransaction:transact};
    if(request==='../middleware/errorHandler')return {AppError};
    if(request==='../practice/runtime')return {isPracticeMode:()=>false};
    if(request==='file-type')return {fileTypeFromBuffer:async b=>b.subarray(0,5).toString()==='%PDF-'?{mime:'application/pdf'}:null};
    if(request==='./fileScanService')return {isConfigured:()=>true,scanBuffer:async()=>{scans++;return {clean:true,provider:'clamav',skipped:false};}};
    if(request==='../utils/storage')return {uploadFile:async(k,b)=>{writes++;objects.set(k,Buffer.from(b));if(drift)setEnv(drift);return k;},getObjectStream:async k=>{reads++;return objects.has(k)?Readable.from([objects.get(k)]):null;}};
    if(request==='./storageCleanupService')return {enqueueStorageDeletion:async(k,reason)=>{await pool.query('INSERT INTO storage_deletion_queue(storage_key,reason) VALUES($1,$2)',[k,reason]);return true;},refreshStagedUploadReservation:async()=>true};
   }return originalLoad.call(this,request,parent,...rest);
  };
  const svc=require('../services/oxsteedMailDigitalService');
  setEnv(old);
  await assert.rejects(svc.authorizeUpload({userId:stationOwner,scanId:scan}),{code:'mail_capability_unavailable'});
  await owner.query("UPDATE oxsteed_mail_capabilities SET enabled=true,approved_at=NOW(),readiness_ref='FIXTURE-ONLY' WHERE capability_key='digital'");
  await assert.rejects(svc.authorizeUpload({userId:stationOwner,scanId:scan}),{code:'mail_digital_unavailable'});
  await assert.rejects(svc.upload({userId:stationOwner,scanId:scan,file:{buffer:raw}}),{code:'mail_digital_unavailable'});
  assert.equal(writes,0);assert.equal(scans,0);assert.equal((await owner.query('SELECT count(*)::int n FROM storage_deletion_queue')).rows[0].n,0);
  setEnv(current);await svc.authorizeUpload({userId:stationOwner,scanId:scan});
  await owner.query('UPDATE logistics_shipments SET hub_marketplace_order_id=$2 WHERE id=$1',[shipment2,uuid(11)]);
  await assert.rejects(svc.authorizeUpload({userId:stationOwner,scanId:scan2}),{code:'mail_digital_not_found'});
  assert.equal(writes,0);assert.equal(scans,0);
  await owner.query('UPDATE logistics_shipments SET hub_marketplace_order_id=NULL WHERE id=$1',[shipment2]);
  await assert.rejects(svc.authorizeUpload({userId:outsider,scanId:scan}),{code:'mail_digital_not_found'});
  drift=old;await assert.rejects(svc.upload({userId:stationOwner,scanId:scan,file:{buffer:raw}}),{code:'mail_digital_unavailable'});
  assert.equal((await owner.query('SELECT state FROM oxsteed_mail_digital_scans WHERE id=$1',[scan])).rows[0].state,'consented');
  assert.equal((await owner.query("SELECT count(*)::int n FROM storage_deletion_queue WHERE reason='mail-digital-scan-staging'")).rows[0].n,1);
  assert.equal(writes,1);drift=null;setEnv(current);
  const changedMaterial=crypto.randomBytes(32),fixtureKek=Buffer.from(current.OXSTEED_KEK,'hex'),keyId=policy.requireDedicatedUploadsGeneration(current);
  try{
   drift={...current,OXSTEED_DEK_KEYRING:JSON.stringify(JSON.parse(current.OXSTEED_DEK_KEYRING).map(k=>k.keyId===keyId?{...k,wrapped:ring.wrapDek(fixtureKek,keyId,'uploads',changedMaterial)}:k))};
   assert.equal(policy.requireDedicatedUploadsGeneration(drift),keyId);
   await assert.rejects(svc.upload({userId:stationOwner,scanId:scan,file:{buffer:raw}}),{code:'mail_digital_unavailable'});
   assert.equal((await owner.query('SELECT state FROM oxsteed_mail_digital_scans WHERE id=$1',[scan])).rows[0].state,'consented');
   assert.equal((await owner.query("SELECT count(*)::int n FROM storage_deletion_queue WHERE reason='mail-digital-scan-staging'")).rows[0].n,2);
   assert.equal(writes,2);
  }finally{changedMaterial.fill(0);fixtureKek.fill(0);drift=null;setEnv(current);}
  const created=await svc.upload({userId:stationOwner,scanId:scan,file:{buffer:raw}});assert.equal(created.state,'ready');
  const {rows:[r]}=await owner.query('SELECT encrypted_storage_key FROM oxsteed_mail_digital_scans WHERE id=$1',[scan]);
  assert.equal(ring.classifyCiphertext(objects.get(r.encrypted_storage_key).toString()).keyId,policy.requireDedicatedUploadsGeneration(current));
  const legacyKey='private/encrypted-mail-scans/'+'a'.repeat(64)+'.enc',context={purpose:'uploads',table:'oxsteed_mail_digital_scans',column:'encrypted_scan_object_v2',rowId:JSON.stringify([scan2,recipient,shipment2,station,legacyKey,raw.length,'application/pdf'])};
  objects.set(legacyKey,Buffer.from(ring.encryptValue(raw.toString('base64'),context,old),'ascii'));
  await owner.query("UPDATE oxsteed_mail_digital_scans SET state='ready',uploaded_at=NOW(),uploaded_by=$2,encrypted_storage_key=$3,mime_type='application/pdf',size_bytes=$4,retain_until=NOW()+interval '30 days' WHERE id=$1",[scan2,stationOwner,legacyKey,raw.length]);
  // Digital initiation OFF again: authenticated previously committed reads
  // retain exact prior behavior. Foreign recipient denied before object read.
  await owner.query("UPDATE oxsteed_mail_capabilities SET enabled=false WHERE capability_key='digital'");
  await assert.rejects(svc.authorizeUpload({userId:stationOwner,scanId:scan}),{code:'mail_capability_unavailable'});
  await assert.rejects(svc.issueTicket({userId:outsider,scanId:scan2}),{code:'mail_digital_not_found'});assert.equal(reads,0);
  const ticket=await svc.issueTicket({userId:recipient,scanId:scan2});
  const result=await svc.download({userId:recipient,scanId:scan2,token:ticket.token});assert(result.buffer.equals(raw));assert.equal(reads,1);
  await assert.rejects(svc.download({userId:recipient,scanId:scan2,token:ticket.token}),{code:'mail_digital_not_found'});assert.equal(reads,1);
 }finally{Module._load=originalLoad;delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;ring.resetKeyringCacheForTests();if(pool)await pool.end();if(owner)await owner.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
