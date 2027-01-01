'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{Client}=require('pg'),{Readable}=require('node:stream');
const {PutObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3'),remote=require('./remote-conditional.cjs'),contract=require('./retained-custody.cjs');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),source=n=>'access-requests/1/'+n.toString(16).padStart(32,'0')+'.pdf',shadow=n=>'private/encrypted-access-request-attachments/'+n.toString(16).padStart(64,'0')+'.enc';
const config={provider:'r2',region:'auto',endpoint:'https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com',bucket:'synthetic-private-custody',forcePathStyle:true};
const bytes=Buffer.from('%PDF-1.4 synthetic no personal data'),cipher=Buffer.from('synthetic ciphertext fixture only');
function wire(){
 const objects=new Map(),calls=[];let hook=null;
 const send=async command=>{
  const i=command.input;a.equal(i.Bucket,config.bucket);calls.push({type:command.constructor.name,key:i.Key});
  if(command instanceof PutObjectCommand){
   a.equal(i.IfNoneMatch,'*');if(objects.has(i.Key))throw Error('synthetic collision');
   const body=Buffer.from(i.Body),etag='"'+crypto.createHash('sha256').update(body).digest('hex').slice(0,32)+'"';
   objects.set(i.Key,{body,etag,metadata:{...i.Metadata},type:i.ContentType});return {$metadata:{httpStatusCode:200},ETag:etag};
  }
  a(command instanceof GetObjectCommand);
  const o=objects.get(i.Key);if(!o||i.IfMatch!==o.etag)throw Error('synthetic missing or changed');
  if(hook)await hook();
  return {$metadata:{httpStatusCode:200},ContentLength:o.body.length,ContentType:o.type,ETag:o.etag,Metadata:o.metadata,Body:Readable.from([o.body])};
 };
 return {objects,calls,send,setHook:f=>hook=f};
}
test('fresh conditional same-provider receipts persist only with both canonical holds; restart, historical and revoke refusal',async()=>{
 const bin=process.env.PG16_BIN_DIR;a(bin&&path.isAbsolute(bin));a(!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|OXSTEED_)/.test(k)));
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-access-receipt-')),data=path.join(root,'db'),port=crypto.randomInt(54000,59000);
 fs.chmodSync(root,0o700);const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root},encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false;const conns=[],adapters=[];
 const w=wire(),create=cfg=>{const v=remote.testOnly.commandFixture({config:cfg,send:w.send});adapters.push(v);return v;};
 try{
  a.equal(remote.ENABLED,false);a.equal(contract.ENABLED,false);a.throws(()=>contract.create());
  run('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale']);started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
  const opts={host:root,port,user:'fixture_owner',database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000};
  const boot=new Client(opts);await boot.connect();await boot.query('CREATE DATABASE access_receipt_fixture');await boot.end();
  const connect=async user=>{const c=new Client({...opts,database:'access_receipt_fixture',user});conns.push(c);await c.connect();return c;};
  const owner=await connect('fixture_owner'),{rows:[native]}=await owner.query("SELECT current_setting('server_version_num')::int v,current_setting('data_directory') d,inet_server_addr() ip");
  a(native.v>=160000&&native.v<170000);a.equal(native.d,data);a.equal(native.ip,null);
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL DEFAULT 'customer',is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz);
   CREATE TABLE access_requests(id bigint PRIMARY KEY,applicant_id uuid NOT NULL REFERENCES users,status varchar(30) NOT NULL,capability varchar(80),assigned_reviewer_id uuid REFERENCES users);
   CREATE TABLE signup_provisioning_requests(id uuid PRIMARY KEY);
   CREATE ROLE access_receipt_writer LOGIN NOSUPERUSER;CREATE ROLE access_receipt_reader LOGIN NOSUPERUSER;`);
  for(const f of ['779_storage_deletion_queue.sql','20261201151132_reviewer_read_applications.sql','20261201233400_reviewer_protect_evidence.sql','20261227042400_access_request_attachment_encryption.sql'])
   await owner.query(fs.readFileSync(path.join(__dirname,'../../migrations',f),'utf8'));
  await owner.query(fs.readFileSync(path.join(__dirname,'retained-receipt.sql'),'utf8'));
  // Trusted synthetic canonical writer, not a browser or public DB role.
  await owner.query('GRANT INSERT,SELECT,DELETE ON access_request_attachments TO access_receipt_writer;GRANT SELECT,UPDATE(reason,not_before) ON storage_deletion_queue TO access_receipt_writer');
  const [applicant,reviewer,foreign]=[id(1),id(2),id(3)];await owner.query("INSERT INTO users(id,role) VALUES($1,'customer'),($2,'admin'),($3,'admin')",[applicant,reviewer,foreign]);
  await owner.query("INSERT INTO access_requests VALUES(1,$1,'draft','helper.offer_services',$2)",[applicant,reviewer]);
  await owner.query("INSERT INTO access_upload_receipt_stage.reviewer_fixture VALUES($1,'helper.offer_services',true),($2,'helper.offer_services',true)",[reviewer,foreign]);
  const writer=await connect('access_receipt_writer'),reader=await connect('access_receipt_reader'),adapter=create(config);
  let authorized=true;const authorize=async scope=>authorized&&scope.actorId===reviewer?{shadowKey:shadow(Number(scope.attachmentId)),scopeFingerprint:'synthetic exact canonical resolver witness'}:null;
  const reserve=async key=>(await owner.query("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,'access-request-attachment-conditional-unverified','infinity') ON CONFLICT DO NOTHING RETURNING id",[key])).rows.length===1;
  const authorizeDetach=async scope=>scope.applicantId===applicant;
  const service=contract.testOnly.fixture({adapter,authorize,reserve,authorizeDetach}),s=n=>({attachmentId:String(n),requestId:'1',applicantId:applicant}),
    readScope=(n,actorId=reviewer)=>({attachmentId:String(n),requestId:'1',actorId});
  const canonical=async n=>writer.query("INSERT INTO access_request_attachments(id,request_id,uploaded_by,file_name,mime_type,size_bytes,storage_key,encrypted_storage_key,encrypted_payload_format,encrypted_at) VALUES($1,1,$2,'fixture.pdf','application/pdf',$3,$4,$5,'access-request-attachment-v2',now())",[n,applicant,bytes.length,source(n),shadow(n)]);
  const promote=async n=>writer.query("UPDATE storage_deletion_queue SET reason=CASE WHEN storage_key=$1 THEN 'access-request-attachment-upload' ELSE 'access-request-attachment-shadow' END,not_before=now()+interval '24 hours' WHERE storage_key=ANY($2::text[])",[source(n),[source(n),shadow(n)]]);
  const reject=async p=>a.rejects(p);
  await a.rejects(reader.query('SELECT * FROM access_upload_receipt_stage.receipts'),{code:'42501'});
  const first=await service.write(source(1),bytes,'application/pdf');await service.write(shadow(1),cipher,'application/octet-stream');
  await writer.query('BEGIN');await canonical(1);await service.persist(writer,s(1),'source',first);
  await a.rejects(writer.query('COMMIT'),{code:'23514'});
  a.equal((await owner.query('SELECT count(*)::int n FROM access_upload_receipt_stage.receipts')).rows[0].n,0);
  a.equal((await owner.query("SELECT count(*)::int n FROM storage_deletion_queue WHERE not_before='infinity'")).rows[0].n,2);
  await reject(service.persist(writer,s(1),'source',first)); // rolled back witness never reused
  const callsAfterRollback=w.calls.length;await reject(service.write(source(1),bytes,'application/pdf'));a.equal(w.calls.length,callsAfterRollback);
  const orig=await service.write(source(2),bytes,'application/pdf'),enc=await service.write(shadow(2),cipher,'application/octet-stream');
  await writer.query('BEGIN');await canonical(2);
  await reject(service.persist(writer,s(2),'source',{...orig})); // unbranded copied arbitrary JSON
  await service.persist(writer,s(2),'source',orig);await service.persist(writer,s(2),'shadow',enc);await promote(2);await writer.query('COMMIT');
  a.equal((await owner.query('SELECT count(*)::int n FROM access_upload_receipt_stage.receipts')).rows[0].n,2);
  adapter.close();const restarted=create(config),fresh=contract.testOnly.fixture({adapter:restarted,authorize,reserve,authorizeDetach});
  a.deepEqual(await fresh.open(reader,readScope(2)),cipher);
  const before=w.calls.length;await reject(fresh.open(reader,readScope(2,foreign)));await reject(fresh.open(reader,{...readScope(2),requestId:'3'}));a.equal(w.calls.length,before);
  // Historic row may have pointers, even a real-looking shape, but no
  // independently verified conditional receipt: no provider GET.
  await canonical(3);w.objects.set(shadow(3),w.objects.get(shadow(2)));
  await reject(fresh.open(reader,readScope(3)));a.equal(w.calls.length,before);
  const wrongAdapter=create({...config,endpoint:'https://'+'b'.repeat(32)+'.r2.cloudflarestorage.com'}),wrong=contract.testOnly.fixture({adapter:wrongAdapter,authorize,reserve,authorizeDetach});
  await reject(wrong.open(reader,readScope(2)));a.equal(w.calls.length,before);
  // A mixed provider pair may have two independently successful writes,
  // but cannot commit as one canonical attachment.
  const mixedSource=await fresh.write(source(4),bytes,'application/pdf'),mixedShadow=await wrong.write(shadow(4),cipher,'application/octet-stream');
  await writer.query('BEGIN');await canonical(4);await fresh.persist(writer,s(4),'source',mixedSource);
  await wrong.persist(writer,s(4),'shadow',mixedShadow);await promote(4);
  await a.rejects(writer.query('COMMIT'),{code:'23514'});
  a.equal((await owner.query("SELECT count(*)::int n FROM storage_deletion_queue WHERE storage_key=ANY($1::text[]) AND not_before='infinity'",[[source(4),shadow(4)]])).rows[0].n,2);
  const noGet=w.calls.length;await owner.query('UPDATE access_request_attachments SET size_bytes=size_bytes+1 WHERE id=2');
  await reject(fresh.open(reader,readScope(2)));a.equal(w.calls.length,noGet);
  await owner.query('UPDATE access_request_attachments SET size_bytes=size_bytes-1 WHERE id=2');
  const object=w.objects.get(shadow(2)),old={...object.metadata};
  object.metadata['write-id']=id(99);await reject(fresh.open(reader,readScope(2)));object.metadata=old;
  authorized=false;const blocked=w.calls.length;await reject(fresh.open(reader,readScope(2)));a.equal(w.calls.length,blocked);authorized=true;
  w.setHook(async()=>owner.query("UPDATE access_upload_receipt_stage.reviewer_fixture SET allowed=false WHERE actor=$1",[reviewer]));
  await reject(fresh.open(reader,readScope(2)));w.setHook(null);
  const after=w.calls.length;await reject(fresh.open(reader,readScope(2)));a.equal(w.calls.length,after);
  a(w.objects.has(source(1))&&w.objects.has(source(2))&&w.objects.has(shadow(2))); // no deletion
  await owner.query("UPDATE access_upload_receipt_stage.reviewer_fixture SET allowed=true WHERE actor=$1",[reviewer]);
  // Direct metadata deletion cannot erase retained proof; legacy row with
  // no receipt remains unchanged by the staged fence.
  await a.rejects(owner.query('DELETE FROM access_request_attachments WHERE id=2'),{code:'23514'});
  await owner.query('DELETE FROM access_request_attachments WHERE id=3');
  const detachStart=w.calls.length;
  await reject(fresh.prepareDetach(writer,{...s(2),applicantId:foreign}));
  await owner.query("UPDATE access_requests SET status='submitted' WHERE id=1");
  await reject(fresh.prepareDetach(writer,s(2)));await owner.query("UPDATE access_requests SET status='draft' WHERE id=1");
  // Unknown existing queue custody conflicts, entire detach rolls back
  // including any preceding hold promotion.
  await owner.query("UPDATE storage_deletion_queue SET reason='other-retention' WHERE storage_key=$1",[shadow(2)]);
  await a.rejects(fresh.prepareDetach(writer,s(2)),{code:'23514'});
  a.equal((await owner.query('SELECT count(*)::int n FROM access_request_attachments WHERE id=2')).rows[0].n,1);
  a.equal((await owner.query('SELECT count(*)::int n FROM access_upload_receipt_stage.detached')).rows[0].n,0);
  await owner.query("UPDATE storage_deletion_queue SET reason='access-request-attachment-shadow' WHERE storage_key=$1",[shadow(2)]);
  // Explicit transaction rollback preserves metadata, receipt and prior
  // finite holds; no provider operations occur.
  // Preparation without the canonical metadata delete may never commit.
  await writer.query('BEGIN');a.deepEqual(await fresh.prepareDetach(writer,s(2)),{prepared:true,objectDeletionAuthorized:false});
  await a.rejects(writer.query('COMMIT'),{code:'23514'});
  await writer.query('BEGIN');a.deepEqual(await fresh.prepareDetach(writer,s(2)),{prepared:true,objectDeletionAuthorized:false});
  a.equal((await writer.query('DELETE FROM access_request_attachments WHERE id=2')).rowCount,1);await writer.query('ROLLBACK');
  a.equal((await owner.query('SELECT count(*)::int n FROM access_request_attachments WHERE id=2')).rows[0].n,1);
  a.equal((await owner.query("SELECT count(*)::int n FROM storage_deletion_queue WHERE storage_key=ANY($1::text[]) AND isfinite(not_before)",[[source(2),shadow(2)]])).rows[0].n,2);
  // Existing finite source queue removed by retained-reference worker is
  // permitted: detach creates new indefinite hold rather than deleting.
  await owner.query('DELETE FROM storage_deletion_queue WHERE storage_key=$1',[source(2)]);
  await writer.query('BEGIN');a.deepEqual(await fresh.prepareDetach(writer,s(2)),{prepared:true,objectDeletionAuthorized:false});
  a.equal((await writer.query('DELETE FROM access_request_attachments WHERE id=2')).rowCount,1);await writer.query('COMMIT');
  a.equal((await owner.query('SELECT count(*)::int n FROM access_request_attachments WHERE id=2')).rows[0].n,0);
  a.equal((await owner.query('SELECT count(*)::int n FROM access_upload_receipt_stage.receipts WHERE attachment_id=2')).rows[0].n,2);
  a.equal((await owner.query('SELECT count(*)::int n FROM access_upload_receipt_stage.detached')).rows[0].n,1);
  a.equal((await owner.query("SELECT count(*)::int n FROM storage_deletion_queue WHERE storage_key=ANY($1::text[]) AND reason='access-request-attachment-retained-detached' AND not_before='infinity'",[[source(2),shadow(2)]])).rows[0].n,2);
  a.equal(w.calls.length,detachStart);
  // Generic queue promotion/deletion and even fixture owner truncate cannot
  // release indefinite retained-object holds.
  await a.rejects(owner.query("UPDATE storage_deletion_queue SET reason='replaced',not_before=now() WHERE storage_key=$1",[source(2)]),{code:'23514'});
  await a.rejects(owner.query('DELETE FROM storage_deletion_queue WHERE storage_key=$1',[shadow(2)]),{code:'23514'});
  await a.rejects(owner.query('TRUNCATE storage_deletion_queue'),{code:'23514'});
  await reject(fresh.open(reader,readScope(2)));a.equal(w.calls.length,detachStart);
  // Reintroduced historical pointer cannot revive a tombstone's receipt.
  await canonical(2);await reject(fresh.open(reader,readScope(2)));a.equal(w.calls.length,detachStart);
  a(w.objects.has(source(2))&&w.objects.has(shadow(2)));
 }finally{for(const v of adapters)v.close();for(const c of conns)await c.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
