'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
process.env.NODE_ENV='test';
const fixtureOwnerGate=require.resolve('../security/messageOwnerMaintenanceGates');
require.cache[fixtureOwnerGate]={id:fixtureOwnerGate,filename:fixtureOwnerGate,loaded:true,exports:Object.freeze({exposeErasureV2Fixture:true})};
const deny=()=>{throw Error('runtime dependency forbidden in isolated proof')};
for(const [name,exports] of [['../db',{query:deny,connect:deny}],['../utils/email',{sendOTPEmail:deny}]])require.cache[require.resolve(name)]={id:require.resolve(name),filename:require.resolve(name),loaded:true,exports};
const primary=require('../security/primaryMessageContentEncryption'),ring=require('../utils/encryptionKeyring');
const v2=primary.testOnlyErasureV2,id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const key='f1'.repeat(32),oldKeys=ring.generateExplicitKeyring({newKekHex:key,version:'eraserold'}),newKeys=ring.generateExplicitKeyring({newKekHex:key,version:'erasernew'});
const oldEnv={OXSTEED_KEK:key,OXSTEED_DEK_KEYRING:JSON.stringify(oldKeys)};
const env={OXSTEED_KEK:key,OXSTEED_DEK_KEYRING:JSON.stringify([...oldKeys.map(k=>({...k,status:'retired'})),...newKeys])};
const retainedIds=new Set([1,2,3,4,10].map(id));
const fixtureMarker=['00001_fixture.sql','applied','a'.repeat(64)];
const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
async function fixture(){
 if(process.argv[2]==='--native-socket'){
  const d=process.argv[3];assert(process.argv.length===4&&/^(?:\/private)?\/tmp\/oxsteed-primary-erasure-v2\.[A-Za-z0-9]+$/.test(d)&&fs.realpathSync(d)===d);
  for(const p of [d,path.join(d,'data')]){const s=fs.lstatSync(p);assert(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o077)===0);}
  const socket=fs.lstatSync(path.join(d,'.s.PGSQL.5432'));assert(socket.isSocket()&&socket.uid===process.getuid());
  const {Client}=require('pg');
  const connect=async user=>{const c=new Client({host:d,port:5432,user,database:'primary_erasure_v2_test',ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});await c.connect();return c;};
  const c=await connect('synthetic');
  const {rows:[r]}=await c.query("SELECT current_database() db,current_user role,current_setting('data_directory') datadir,current_setting('listen_addresses') listen,current_setting('server_version_num')::int version");
  assert(r.db==='primary_erasure_v2_test'&&r.role==='synthetic'&&r.datadir===path.join(d,'data')&&r.listen===''&&r.version>=160000&&r.version<170000);
  return {query:(...args)=>c.query(...args),exec:s=>c.query(s),close:()=>c.end(),open:async user=>{
   const l=await connect(user);const {rows:[meta]}=await l.query("SELECT current_user usr,session_user login,current_database() db,inet_server_addr() IS NULL socket_only");
   assert(meta.usr===user&&meta.login===user&&meta.db==='primary_erasure_v2_test'&&meta.socket_only);
   return {query:(...args)=>l.query(...args),close:()=>l.end()};}};
 }
 assert(process.argv.length===2&&path.isAbsolute(process.env.PGLITE_TEST_MODULE||''));
 const {PGlite}=require(process.env.PGLITE_TEST_MODULE);return new PGlite();
}
async function tx(db,fn){await db.query('BEGIN');try{const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}}
async function main(){
 const db=await fixture(),native=typeof db.open==='function';let writer,reader,competitor;
 try{
  assert(!primary.STAGE_PRIMARY_MESSAGES&&!primary.READ_PRIMARY_MESSAGES&&!primary.PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2&&!primary.PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2_APPROVED);
  await db.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz);CREATE TABLE jobs(id uuid PRIMARY KEY);CREATE TABLE _migrations(filename text PRIMARY KEY,status text,checksum text)');
  for(const n of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','540_message_idempotency.sql','20261227034000_primary_message_content_envelopes.sql'])await db.exec(file(n));
  await db.query('INSERT INTO _migrations VALUES($1,$2,$3)',fixtureMarker);
  const partner=id(999),conv=id(888);await db.query('INSERT INTO users VALUES($1)',[partner]);
  await db.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$2)',[conv,partner]);
  // Exact historical fixtures before proposed fence. Excluded original bytes
  // are synthetic sentinels, used only during setup and never in v2 reads.
  const cases=[
   [1,false,false,false,'normal body',true,false],
   [2,false,false,true,'ordinary soft deleted',false,false],
   [3,false,true,true,'[erased]',true,false],
   [4,false,false,true,'[erased]',false,false],
   [5,true,true,true,'[erased]',false,false],
   [6,true,true,true,'SYNTHETIC FORBIDDEN RETAINED ORIGINAL',true,false],
   [7,true,true,true,'[erased]',true,false],
   [8,true,false,false,'SYNTHETIC FORBIDDEN PARTIAL ORIGINAL',true,false],
   [9,true,true,false,'[erased]',false,false],
   [10,false,false,false,'retired legitimate body',true,true],
  ];
  for(const [n,pseudo,accountDeleted,deleted,content,shadow,retired] of cases){
   const sender=id(100+n);
   await db.query('INSERT INTO users VALUES($1,$2,$3)',[sender,pseudo?'2026-01-01':null,accountDeleted?'2026-01-01':null]);
   await db.query('INSERT INTO messages(id,conversation_id,sender_id,content,message_type,deleted_at) VALUES($1,$2,$3,$4,$5,$6)',[id(n),conv,sender,content,'text',deleted?'2026-01-01':null]);
   if(shadow){
    const row={id:id(n),conversation_id:conv,sender_id:sender,message_type:'text',client_message_id:null,content:n===7?'SYNTHETIC FORBIDDEN OLD SHADOW':content};
    await db.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[id(n),primary.seal(row,retired?oldEnv:env)]);
   }
  }
  await db.exec(fs.readFileSync(path.join(__dirname,'../staging/primary-message-writer-fence/schema.sql'),'utf8'));
  await db.exec(`CREATE ROLE message_writer LOGIN;CREATE ROLE message_census_reader LOGIN;
    GRANT SELECT,UPDATE(id) ON users TO message_writer;GRANT SELECT,UPDATE ON messages TO message_writer;
    GRANT SELECT,INSERT,UPDATE,DELETE ON message_content_envelopes TO message_writer;
    GRANT SELECT ON messages,message_content_envelopes,users,_migrations TO message_census_reader;`);
  writer=native?await db.open('message_writer'):db;
  reader=native?await db.open('message_census_reader'):db;
  if(native)competitor=await db.open('synthetic');
  let lockProof=false;
  const owner={query:async(sql,params)=>{
    if(/^SELECT content FROM messages/.test(sql)||/^SELECT message_id,content_encrypted/.test(sql))
      assert(retainedIds.has(params[0]),'excluded owner body/cipher SELECT');
    if(native&&!lockProof&&/^SELECT content FROM messages/.test(sql)){
      // At the moment before any body projection, another actual login
      // cannot pseudonymize the exact sender nor reparent the locked row.
      await competitor.query("SET lock_timeout='150ms'");
      await assert.rejects(competitor.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[params[1]]),{code:'55P03'});
      await assert.rejects(competitor.query('UPDATE messages SET sender_id=$2 WHERE id=$1',[params[0],partner]),{code:'55P03'});
      lockProof=true;
    }
    const r=await writer.query(sql,params);
    if(/SELECT content FROM messages/.test(sql)||/^SELECT message_id,content_encrypted/.test(sql))
      assert(!JSON.stringify(r.rows).includes('SYNTHETIC FORBIDDEN'));
    return {...r,rowCount:r.rowCount??r.affectedRows??r.rows.length};
  }};
  const run={db:owner,transaction:(c,fn)=>tx(c,fn),limit:100,env};
  const backfill=await v2.ownerRun({...run,mode:'backfill'});
  const pick=x=>Object.fromEntries(['scanned','retainedProcessed','erasedRedacted','erasedBlocked','ambiguousErasure','failed','gone'].map(k=>[k,x[k]]));
  assert.deepEqual(pick(backfill),{scanned:10,retainedProcessed:5,erasedRedacted:1,erasedBlocked:3,ambiguousErasure:1,failed:0,gone:0});
  assert.equal(backfill.staged,2);assert.equal(backfill.skipped,3);
  if(native)assert(lockProof);
  const verify=await v2.ownerRun({...run,mode:'verify'});assert.deepEqual(pick(verify),pick(backfill));assert.equal(verify.verified,4);assert.equal(verify.activeKeyMismatch,1);
  const rotate=await v2.ownerRun({...run,mode:'rotate'});assert.deepEqual(pick(rotate),pick(backfill));assert.equal(rotate.rotated,1);assert.equal(rotate.skipped,4);
  const final=await v2.ownerRun({...run,mode:'verify'});assert.deepEqual(pick(final),pick(backfill));assert.equal(final.verified,5);
  const {rows:[meta]}=await reader.query('SELECT current_database() db,current_user role');
  const expectedScope={databaseName:meta.db,roleName:meta.role,schemaMigrationCount:1,migrationCatalogSha256:crypto.createHash('sha256').update(JSON.stringify([fixtureMarker])).digest('hex')};
  const censusClient={query:async(sql,params)=>{
    const r=await reader.query(sql,params);
    if(sql.includes('AS subject_pseudonymized')&&sql.includes('AS content')){
      for(const row of r.rows){
        if(!retainedIds.has(row.id))assert(row.content===null&&row.body_bytes===null&&row.content_encrypted===null&&row.encryption_version===null,'excluded census bytes projected');
      }
    }
    return r;
  },release(){}};
  const censusArgs={env,expectedScope,expectedMessagingKeyId:ring.keyringStatus(env).activeKeyIds.messaging,batchSize:2,maxRows:10};
  const result=await v2.census({connect:async()=>censusClient},censusArgs);
  assert.equal(result.version,'primary-message-body-census-v2');
  assert.deepEqual(result.counts,{total:10,deletedRows:6,envelopeRows:8,deletedWithEnvelope:5,missing:0,oversizeBody:0,invalidContextOrBody:0,invalidEnvelope:0,mismatchedBody:0,nonCurrentKey:0,verified:5,retainedRows:5,ambiguousErasure:1,erasedRedacted:1,erasedBlocked:3});
  assert(result.readOnly&&result.scopeVerified&&result.censusComplete&&!result.strictReadiness&&!result.stageChanged&&!result.readChanged);
  assert(!JSON.stringify(result).includes('SYNTHETIC FORBIDDEN'));
  await assert.rejects(v2.census({connect:async()=>censusClient},{...censusArgs,maxRows:9}),{code:'primary_message_census_refused'});
  // A bad caller/driver that accidentally exposes excluded payload is
  // refused entirely before decryption or disclosure.
  const poisoned={...censusClient,query:async(sql,args)=>{
    const r=await censusClient.query(sql,args);
    if(sql.includes('AS subject_pseudonymized')&&sql.includes('AS content'))for(const row of r.rows)if(row.id===id(5))row.content='fixture poison';
    return r;
  }};
  await assert.rejects(v2.census({connect:async()=>poisoned},censusArgs),{code:'primary_message_census_refused'});
  const {rows:[unchanged]}=await db.query('SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=ANY($1::uuid[])',[[id(5),id(6),id(7),id(8),id(9)]]);
  assert.equal(unchanged.n,3); // missing erased markers stay missing, blocked shadows unchanged
  // Existing v1 output is tested separately only on retained synthetic rows.
  // Remove the excluded fixtures (no reading/resealing) before invoking v1.
  await db.query('DELETE FROM messages WHERE id=ANY($1::uuid[])',[[id(5),id(6),id(7),id(8),id(9)]]);
  const v1Client={...censusClient,query:async(sql,args)=>{
    assert(!sql.includes('public.users')&&!sql.includes('AS subject_pseudonymized'));
    return reader.query(sql,args);
  }};
  const v1=await primary.censusPrimaryMessageBodies({connect:async()=>v1Client},censusArgs);
  assert.equal(v1.version,'primary-message-body-census-v1');
  assert.deepEqual(v1.counts,{total:5,deletedRows:3,envelopeRows:5,deletedWithEnvelope:3,missing:0,oversizeBody:0,invalidContextOrBody:0,invalidEnvelope:0,mismatchedBody:0,nonCurrentKey:0,verified:5});
  console.log('PASS exact V2 owner backfill/verify/rotate and read-only census, erased/blocked/partial no body or cipher, denominator and native fence; synthetic only');
 }finally{if(native){if(writer)await writer.close();if(reader)await reader.close();if(competitor)await competitor.close();}await db.close();}
}
main().catch(e=>{console.error(e.code||e.name,e.message);process.exitCode=1;});
