'use strict';
const test=require('node:test'),a=require('node:assert/strict'),cp=require('node:child_process'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{Readable}=require('node:stream');
const prev=process.env.NODE_ENV;process.env.NODE_ENV='test';const bytes=require('./bytes.cjs').testOnly,api=require('./durable.cjs'),s=api.testOnly;
if(prev===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;
const {generateExplicitKeyring}=require('../../utils/encryptionKeyring'),A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const reject=p=>a.rejects(p,{code:'consulting_shadow_proof_unavailable'});
test('detached public entrypoints hard-off',()=>{a(Object.values(api.gate).every(v=>v===false));for(const op of ['stage','read','deleteProviderObject'])a.throws(()=>api[op]({approved:true}),{code:'consulting_shadow_proof_unavailable'});});
test('native durable reservation/receipt, exact authenticated readback, lost ACK and scope revoke preserve bytes',async()=>{
 const bin=process.env.CONSULTING_DOCUMENT_NATIVE_PG_BIN;a(bin&&path.isAbsolute(bin));
 const {Pool}=require(process.env.CONSULTING_DOCUMENT_NATIVE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-consult-durable-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(p,args)=>cp.execFileSync(path.join(bin,p),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 a.match(run('postgres',['--version']),/PostgreSQL\) 16\./);let started=false,pool,proofClient;
 const raw=Buffer.concat([Buffer.from('%PDF fixture bytes\n'),Buffer.from([0,128,255])]),sha=crypto.createHash('sha256').update(raw).digest('hex');
 const e={OXSTEED_KEK:crypto.randomBytes(32).toString('hex')};e.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:e.OXSTEED_KEK}));const k=bytes.keys(e);
 const values=new Map(),writes=[],reads=[];const provider={async getObjectStream(key){reads.push(key);if(!values.has(key))throw Error('missing fixture');return Readable.from([values.get(key)]);},async putObjectIfAbsent(key,v){writes.push(key);if(values.has(key))return {stored:false};values.set(key,Buffer.from(v));return {stored:true};}};
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:3});
  await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL,is_active boolean NOT NULL,deleted_at timestamptz);
   CREATE TABLE consulting_sessions(id bigint PRIMARY KEY,user_id uuid REFERENCES users,consultant_assigned_id uuid REFERENCES users,status text);
   CREATE TABLE consulting_deliverables(id bigint PRIMARY KEY,session_id bigint REFERENCES consulting_sessions ON DELETE CASCADE);
   CREATE TABLE consulting_session_participants(session_id bigint,user_id uuid,removed_at timestamptz,PRIMARY KEY(session_id,user_id));
   CREATE ROLE shadow_restricted LOGIN`);
  const file=fs.readFileSync(path.join(__dirname,'../../migrations/20261121172700_group10_slice_e_deliver.sql'),'utf8');
  await pool.query(file.match(/CREATE TABLE IF NOT EXISTS consulting_deliverable_documents[\s\S]*?\n\);/)[0]);
  await pool.query('ALTER TABLE consulting_deliverable_documents ADD COLUMN expires_at timestamptz; CREATE TABLE consulting_document_shares(document_id uuid REFERENCES consulting_deliverable_documents ON DELETE CASCADE,user_id uuid,PRIMARY KEY(document_id,user_id));');
  for(const name of ['schema.sql','shadow-schema.sql'])await pool.query(fs.readFileSync(path.join(__dirname,name),'utf8'));
  await pool.query('INSERT INTO users VALUES($1,\'customer\',true,NULL),($2,\'helper\',true,NULL)',[A,B]);await pool.query("INSERT INTO consulting_sessions VALUES(11,$1,$2,'active');".replace(';',''),[A,B]);await pool.query('INSERT INTO consulting_deliverables VALUES(22,11)');
  const doc=async()=>{
   const id=crypto.randomUUID(),key='consulting-deliverables/private/22/'+crypto.randomBytes(16).toString('hex')+'.pdf';
   await pool.query("SELECT consulting_document_retention_stage.reserve_source($1,11,22,$2,$3,$4,$5,'shared')",[key,A,id,sha,raw.length]);
   await pool.query("SELECT consulting_document_retention_stage.commit_metadata($1,$2,$3,'fixture.pdf','application/pdf')",[key,id,A]);values.set(key,Buffer.from(raw));return {id,key};
  };
  proofClient=await pool.connect();
  const invoke=(d,custom=provider,client=pool)=>s.stage({client,proofClient,documentId:d.id,actorId:A,provider:custom,k});
  // An outer transaction cannot make an uncommitted reservation look durable.
  const heldDoc=await doc(),tx=await pool.connect();try{await tx.query('BEGIN');const n=writes.length;await reject(invoke(heldDoc,provider,tx));a.equal(writes.length,n);await tx.query('ROLLBACK');}finally{tx.release();}
  a.equal((await pool.query('SELECT count(*)::int n FROM consulting_document_retention_stage.shadow_intents WHERE document_id=$1',[heldDoc.id])).rows[0].n,0);
  const first=await doc(),result=await invoke(first);
  a.equal(result.activationReady,false);a.equal(result.shadowVersion,1);a.equal(values.get(result.shadow).toString().slice(0,3),'v2.');
  const r=await s.load(pool,first.id,A);a.equal(r.receipt.objectSha256,result.objectSha256);
  const read=await s.read({client:pool,documentId:first.id,actorId:B,provider,k});const chunks=[];for await(const v of read.body)chunks.push(v);a.deepEqual(Buffer.concat(chunks),raw);
  a.deepEqual(values.get(first.key),raw);
  const n=writes.length;await reject(invoke(first));a.equal(writes.length,n);
  const lost=await doc(),loss={query:async(sql,params)=>{const x=await pool.query(sql,params);if(sql.includes('commit_shadow'))throw Error('synthetic lost commit ACK');return x;}};
  await reject(invoke(lost,provider,loss));const durable=await s.load(pool,lost.id,A);a.equal(durable.receipt.syntheticOnly,true);a(values.has(durable.receipt.shadow));const before=writes.length;await reject(invoke(lost));a.equal(writes.length,before);
  const revoked=await doc(),revoker={...provider,putObjectIfAbsent:async(...args)=>{const x=await provider.putObjectIfAbsent(...args);await pool.query("UPDATE consulting_deliverable_documents SET deleted_at=clock_timestamp() WHERE id=$1",[revoked.id]);return x;}};
  await reject(invoke(revoked,revoker));const state=await pool.query('SELECT state,shadow_key FROM consulting_document_retention_stage.shadow_intents WHERE document_id=$1',[revoked.id]);a.equal(state.rows[0].state,'reserved');a(values.has(state.rows[0].shadow_key));a(values.has(revoked.key));await reject(s.read({client:pool,documentId:revoked.id,actorId:A,provider,k}));
  const pending=await doc(),badReadback={...provider,getObjectStream:async key=>key===pending.key?provider.getObjectStream(key):Readable.from([Buffer.from('corrupt fixture')])};
  await reject(invoke(pending,badReadback));const held=(await pool.query('SELECT * FROM consulting_document_retention_stage.shadow_intents WHERE document_id=$1',[pending.id])).rows[0];a.equal(held.state,'reserved');
  // Wrong nonce/version/AAD and restricted role cannot commit a receipt.
  for(const args of [[crypto.randomUUID(),1,held.aad_sha256],[held.intent_id,2,held.aad_sha256],[held.intent_id,1,'0'.repeat(64)]])await a.rejects(pool.query('SELECT consulting_document_retention_stage.commit_shadow($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[args[0],args[1],pending.key,pending.id,A,held.shadow_key,args[2],'1'.repeat(64),100,'uploads-fixture']));
  const low=new Pool({host:socket,port,user:'shadow_restricted',database:'postgres',max:1});try{await a.rejects(low.query('SELECT * FROM consulting_document_retention_stage.shadow_intents'),{code:'42501'});}finally{await low.end();}
  // Live authorization recheck after provider read, no source fallback.
  const current=await doc();await invoke(current);let changed=false;const afterRead={...provider,getObjectStream:async key=>{const st=await provider.getObjectStream(key);if(!changed){changed=true;await pool.query('UPDATE users SET is_active=false WHERE id=$1',[B]);}return st;}};
  await reject(s.read({client:pool,documentId:current.id,actorId:B,provider:afterRead,k}));a(changed);
  // Canonical cascade leaves durable retained metadata and bytes; no delete authority.
  await pool.query('DELETE FROM consulting_sessions WHERE id=11');a.equal((await pool.query('SELECT count(*)::int n FROM consulting_document_retention_stage.shadow_intents')).rows[0].n,5);a(values.has(result.shadow));await reject(s.read({client:pool,documentId:first.id,actorId:A,provider,k}));
 }finally{
  if(proofClient)proofClient.release();if(pool)await pool.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});
 }
});
