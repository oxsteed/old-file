'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),{Readable}=require('node:stream');
const old=process.env.NODE_ENV;process.env.NODE_ENV='test';const api=require('./reservation.cjs'),s=api.testOnly;if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333',AG='44444444-4444-4444-8444-444444444444',J='55555555-5555-4555-8555-555555555555';
const deny=p=>a.rejects(p,{code:'work_agreement_reservation_unavailable'});
test('public stage fails before I/O',()=>{a(Object.values(api.gate).every(x=>x===false));for(const f of ['reserve','upload','commit','deleteProviderObject'])a.throws(()=>api[f]({approved:true}),{code:'work_agreement_reservation_unavailable'});});
test('native durable fresh PDF source reservation, exact readback, lost ACK and cascade retention',async()=>{
 const bin=process.env.PG16_BIN_DIR;a(bin&&path.isAbsolute(bin));const {Pool}=require(process.env.WORK_AGREEMENT_NATIVE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-agreement-reserve-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 a.match(run('postgres',['--version']),/PostgreSQL\) 16\./);let started=false,pool,proofClient;
 const raw=Buffer.from('%PDF-1.4\nSynthetic private fixture\n%%EOF\n'),values=new Map(),writes=[];
 const provider={async putObjectIfAbsent(key,v){writes.push(key);if(values.has(key))return {stored:false};values.set(key,Buffer.from(v));return {stored:true};},async getObjectStream(key){if(!values.has(key))throw Error('missing fixture');return Readable.from([values.get(key)]);}};
 const digest=crypto.createHash('sha256').update(raw).digest('hex');
 try{
  run('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_owner',database:'postgres',max:3});proofClient=await pool.connect();
  await pool.query('CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean NOT NULL,deleted_at timestamptz);CREATE TABLE jobs(id uuid PRIMARY KEY);CREATE ROLE reservation_restricted LOGIN');
  for(const f of ['697_work_agreement_records_room.sql','776_work_agreement_file_storage.sql'])await pool.query(fs.readFileSync(path.join(__dirname,'../../migrations',f),'utf8'));
  await pool.query(fs.readFileSync(path.join(__dirname,'reservation-schema.sql'),'utf8'));
  await pool.query('INSERT INTO users VALUES($1,true,NULL),($2,true,NULL),($3,true,NULL)',[A,B,C]);await pool.query('INSERT INTO jobs VALUES($1)',[J]);await pool.query('INSERT INTO work_agreements(id,job_id,helper_id,customer_id) VALUES($1,$2,$3,$4)',[AG,J,B,A]);
  const opts=(extra={})=>({client:pool,proofClient,documentId:crypto.randomUUID(),operationId:crypto.randomUUID(),agreementId:AG,actorId:A,filename:'fixture.pdf',input:raw,provider,...extra});
  const foreign=opts({actorId:C}),n=writes.length;await deny(s.fixtureUpload(foreign));a.equal(writes.length,n);
  const open=opts(),tx=await pool.connect();try{await tx.query('BEGIN');await deny(s.fixtureUpload({...open,client:tx}));a.equal(writes.length,n);await tx.query('ROLLBACK');}finally{tx.release();}
  const good=opts(),receipt=await s.fixtureUpload(good);a.equal(receipt.syntheticOnly,true);a.equal(receipt.sha256,digest);a.deepEqual(values.get(receipt.sourceKey),raw);
  await deny(s.fixtureUpload(good));a.equal(writes.length,n+1);
  const lost=opts(),lostClient={query:async(q,args)=>{const r=await pool.query(q,args);if(q.includes('commit_upload'))throw Error('synthetic lost DB ACK');return r;}};
  await deny(s.fixtureUpload({...lost,client:lostClient}));const committed=(await pool.query('SELECT state,source_key FROM work_agreement_document_stage.reservations WHERE document_id=$1',[lost.documentId])).rows[0];a.equal(committed.state,'committed');a(values.has(committed.source_key));const count=writes.length;await deny(s.fixtureUpload(lost));a.equal(writes.length,count);
  const revoked=opts({actorId:B}),revoker={...provider,putObjectIfAbsent:async(...args)=>{const r=await provider.putObjectIfAbsent(...args);await pool.query('UPDATE users SET is_active=false WHERE id=$1',[B]);return r;}};
  await deny(s.fixtureUpload({...revoked,provider:revoker}));const pending=(await pool.query('SELECT * FROM work_agreement_document_stage.reservations WHERE document_id=$1',[revoked.documentId])).rows[0];a.equal(pending.state,'reserved');a(values.has(pending.source_key));
  await deny(s.fixtureUpload(opts({actorId:B})));
  // Wrong operation/version, old inactive actor, and foreign actor cannot finalize.
  for(const args of [[crypto.randomUUID(),1,B],[pending.operation_id,2,B],[pending.operation_id,1,C],[pending.operation_id,1,B]])await a.rejects(pool.query('SELECT work_agreement_document_stage.commit_upload($1,$2,$3,$4,$5,$6,$7,$8)',[revoked.documentId,args[0],args[1],AG,args[2],pending.source_key,raw.length,digest]));
  const unknown=opts(),unknownProvider={...provider,putObjectIfAbsent:async(...args)=>{await provider.putObjectIfAbsent(...args);throw Error('synthetic lost provider ACK');}};
  await deny(s.fixtureUpload({...unknown,provider:unknownProvider}));const orphan=(await pool.query('SELECT state,source_key FROM work_agreement_document_stage.reservations WHERE document_id=$1',[unknown.documentId])).rows[0];a.equal(orphan.state,'reserved');a(values.has(orphan.source_key));
  // Actual legacy document source is never adopted even by its current party.
  const oldId=crypto.randomUUID(),oldKey='private/work-agreements/documents/'+crypto.randomBytes(16).toString('hex')+'.pdf';
  await pool.query("INSERT INTO work_agreement_documents(id,agreement_id,file_url,storage_key,content_type,file_name,uploaded_by) VALUES($1,$2,NULL,$3,'application/pdf','old.pdf',$4)",[oldId,AG,oldKey,A]);
  await a.rejects(pool.query("SELECT work_agreement_document_stage.reserve_upload($1,$2,1,$3,$4,$5,$6,$7,'old.pdf','application/pdf')",[oldId,crypto.randomUUID(),AG,A,oldKey,raw.length,digest]));
  const low=new Pool({host:socket,port,user:'reservation_restricted',database:'postgres',max:1});try{await a.rejects(low.query('SELECT * FROM work_agreement_document_stage.reservations'),{code:'42501'});}finally{await low.end();}
  await pool.query('DELETE FROM work_agreements WHERE id=$1',[AG]);a.equal((await pool.query('SELECT count(*)::int n FROM work_agreement_documents')).rows[0].n,0);a.equal((await pool.query('SELECT count(*)::int n FROM work_agreement_document_stage.reservations')).rows[0].n,4);for(const key of [receipt.sourceKey,committed.source_key,pending.source_key,orphan.source_key])a(values.has(key));
 }finally{if(proofClient)proofClient.release();if(pool)await pool.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
