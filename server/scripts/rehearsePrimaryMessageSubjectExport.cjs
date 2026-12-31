'use strict';
// Isolated PostgreSQL-compatible in-memory fixture; no live DB/credentials.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
// These transitively imported modules are not used in this proof. Deny
// any accidental runtime DB or provider call before requiring production crypto.
const deny=()=>{throw Error('runtime dependency forbidden in isolated test')};
for(const [name,exports] of [['../db',{query:deny,connect:deny}],['../utils/email',{sendOTPEmail:deny}]])require.cache[require.resolve(name)]={id:require.resolve(name),filename:require.resolve(name),loaded:true,exports};
process.env.NODE_ENV='test';
const cohort=require('../services/primaryMessageSubjectExport');
const {readSubjectExport:read}=cohort.testOnly;
const primary=require('../security/primaryMessageContentEncryption'),ring=require('../utils/encryptionKeyring');
const user='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',rep='33333333-3333-4333-8333-333333333333',third='44444444-4444-4444-8444-444444444444';
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const key='a'.repeat(64),env={OXSTEED_KEK:key,ENCRYPTION_KEY:'b'.repeat(64),OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:key,version:'exportfixture'}))};
async function fixture(){
 if(process.argv[2]==='--native-socket'){
  const d=process.argv[3];assert(process.argv.length===4&&/^(?:\/private)?\/tmp\/oxsteed-message-export\.[A-Za-z0-9]+$/.test(d)&&fs.realpathSync(d)===d);
  for(const p of [d,path.join(d,'data')]){
   const s=fs.lstatSync(p);assert(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o077)===0);
  }
  const socket=fs.lstatSync(path.join(d,'.s.PGSQL.5432'));assert(socket.isSocket()&&socket.uid===process.getuid());
  const {Client}=require('pg'),c=new Client({host:d,port:5432,user:'synthetic',database:'message_subject_export_test',ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});
  await c.connect();
  try{
   const {rows}=await c.query("SELECT current_database() db,current_user usr,current_setting('data_directory') datadir,current_setting('listen_addresses') listen,current_setting('server_version_num')::int version");
   const r=rows[0];assert(rows.length===1&&r.db==='message_subject_export_test'&&r.usr==='synthetic'&&r.datadir===path.join(d,'data')&&r.listen===''&&r.version>=160000&&r.version<170000);
   return {exec:q=>c.query(q),query:(...args)=>c.query(...args),close:()=>c.end(),connectRestricted:async()=>{
    const reader=new Client({host:d,port:5432,user:'export_reader',database:'message_subject_export_test',ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});
    await reader.connect();
    try{
      const {rows}=await reader.query("SELECT current_user AS usr,current_database() AS db,inet_server_addr() IS NULL AS socket_only");
      assert(rows.length===1&&rows[0].usr==='export_reader'&&rows[0].db==='message_subject_export_test'&&rows[0].socket_only===true);
      return {query:(...args)=>reader.query(...args),close:()=>reader.end()};
    }catch(e){await reader.end();throw e;}
   }};
  }catch(e){await c.end();throw e;}
 }
 assert(process.argv.length===2&&path.isAbsolute(process.env.PGLITE_TEST_MODULE||''));
 const {PGlite}=require(process.env.PGLITE_TEST_MODULE);return new PGlite();
}
async function main(){
 const db=await fixture();
 try{
  await db.exec(`CREATE TABLE conversations(id UUID PRIMARY KEY,customer_id UUID NOT NULL,helper_id UUID NOT NULL,business_id INT);
  CREATE TABLE messages(id UUID PRIMARY KEY,conversation_id UUID NOT NULL REFERENCES conversations(id),sender_id UUID NOT NULL,content TEXT NOT NULL,message_type VARCHAR(20),client_message_id UUID,created_at timestamptz,deleted_at timestamptz);
`);
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227034000_primary_message_content_envelopes.sql'),'utf8'));
  const convo=(id,a,b,biz=null)=>db.query('INSERT INTO conversations VALUES($1,$2,$3,$4)',[id,a,b,biz]);
  async function msg(n,c,s,body,deleted=false){
   const id=u(n),row={id,conversation_id:c,sender_id:s,content:body,message_type:'text',client_message_id:null};
   await db.query("INSERT INTO messages VALUES($1,$2,$3,$4,'text',NULL,'2026-01-01',$5)",[id,c,s,body,deleted?'2026-01-02':null]);
   await db.query('INSERT INTO message_content_envelopes VALUES($1,$2,2)',[id,primary.seal(row,env)]);
  }
  await convo(u(1),user,other);await convo(u(2),user,rep,7);await convo(u(3),third,other);
  await msg(11,u(1),user,'outgoing');await msg(12,u(1),other,'incoming');
  await msg(13,u(2),user,'to business');await msg(14,u(2),rep,'from business');
  await msg(15,u(1),other,'deleted content',true);await msg(16,u(3),third,'foreign content');
  const queries=[],tracked={query:(sql,params)=>{queries.push([sql,params]);return db.query(sql,params);}};
  const expected=[['from business',user,7],['to business',null,7],['incoming',user,null],['outgoing',other,null]];
  for(const strict of [false,true]){
   const rows=await read(tracked,user,{strict,env});
   assert.deepEqual(rows.map(r=>[r.content,r.receiver_id,r.business_id]),expected);
   assert(rows.every(r=>Object.keys(r).sort().join(',')==='business_id,content,conversation_id,created_at,id,receiver_id,sender_id'));
   assert(!JSON.stringify(rows).includes('foreign content')&&!JSON.stringify(rows).includes('deleted content'));
  }
  assert(!/\bm\.content\b/.test(queries[1][0]));assert(queries[1][0].includes('message_content_envelopes'));
  assert.deepEqual(queries.map(q=>q[1]),[[user],[user]]);
  assert.equal(cohort.READ_PRIMARY_SUBJECT_EXPORT,false);assert.equal(cohort.PRIMARY_SUBJECT_EXPORT_APPROVED,false);
  const beforeWrapper=queries.length;
  assert.deepEqual((await cohort.exportPrimaryMessages(tracked,user,{strict:true,env})).map(r=>r.content),expected.map(r=>r[0]));
  assert.match(queries[beforeWrapper][0],/\bm\.content\b/); // no caller override
  // Execute literal variants in memory only against fixture dependencies.
  // No checked-in or installed gate changes. The narrow approval must not
  // borrow global read authority, and the unstaged writer cannot activate.
  const Module=require('node:module'), cohortFile=require.resolve('../services/primaryMessageSubjectExport');
  const cohortSource=fs.readFileSync(cohortFile,'utf8');
  function variant({approved,stage}) {
    const loaded=new Module(cohortFile,module);
    loaded.filename=cohortFile;loaded.paths=module.paths;
    const actualRequire=Module.createRequire(cohortFile);
    loaded.require=name=>name==='../security/primaryMessageContentEncryption'
      ? {...primary,STAGE_PRIMARY_MESSAGES:stage,READ_PRIMARY_MESSAGES:false} : actualRequire(name);
    assert(cohortSource.includes('const READ_PRIMARY_SUBJECT_EXPORT=false;'));
    assert(cohortSource.includes('const PRIMARY_SUBJECT_EXPORT_APPROVED=false;'));
    loaded._compile(cohortSource.replace('const READ_PRIMARY_SUBJECT_EXPORT=false;','const READ_PRIMARY_SUBJECT_EXPORT=true;')
      .replace('const PRIMARY_SUBJECT_EXPORT_APPROVED=false;',`const PRIMARY_SUBJECT_EXPORT_APPROVED=${approved};`),cohortFile);
    return loaded.exports;
  }
  assert.throws(()=>variant({approved:false,stage:true}),/primary_message_export_cutover_not_approved/);
  assert.throws(()=>variant({approved:true,stage:false}),/primary_message_export_cutover_not_approved/);
  const syntheticEnabled=variant({approved:true,stage:true});
  assert.equal(syntheticEnabled.READ_PRIMARY_SUBJECT_EXPORT,true);
  assert.equal(primary.READ_PRIMARY_MESSAGES,false);
  const savedEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    Object.assign(process.env,env);
    const at=queries.length;
    assert.deepEqual((await syntheticEnabled.exportPrimaryMessages(tracked,user)).map(r=>r.content),expected.map(r=>r[0]));
    assert(!/\bm\.content\b/.test(queries[at][0]));
  }finally{for(const [k,v] of Object.entries(savedEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  // Actual migration invalidates old-writer edits (even same value). No
  // original plaintext fallback or resurrection from a stale envelope.
  await db.query("UPDATE messages SET content=content WHERE id=$1",[u(12)]);
  assert.equal((await db.query('SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=$1',[u(12)])).rows[0].n,0);
  await assert.rejects(read(db,user,{strict:true,env}),{code:'primary_message_export_unavailable'});
  const row={id:u(12),conversation_id:u(1),sender_id:other,content:'incoming',message_type:'text',client_message_id:null};
  await db.query('INSERT INTO message_content_envelopes VALUES($1,$2,2)',[u(12),primary.seal(row,env)]);
  // Wrong AAD must fail the complete export.
  await db.query('UPDATE message_content_envelopes SET content_encrypted=(SELECT content_encrypted FROM message_content_envelopes WHERE message_id=$1) WHERE message_id=$2',[u(11),u(12)]);
  await assert.rejects(read(db,user,{strict:true,env}),{code:'primary_message_export_unavailable'});
  await db.query('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[primary.seal(row,env),u(12)]);
  // Business-side export must not disclose customers' company conversation.
  for(const strict of [false,true])await assert.rejects(read(db,rep,{strict,env}),{code:'primary_message_export_scope_review_required'});
  // An authored message in a shared noncanonical thread does not imply a
  // personal recipient, even if it is an otherwise unrelated conversation.
  await msg(17,u(3),user,'shared authored');
  for(const strict of [false,true])await assert.rejects(read(db,user,{strict,env}),{code:'primary_message_export_scope_review_required'});
  await db.query('UPDATE messages SET deleted_at=NOW() WHERE id=$1',[u(17)]);
  await msg(18,u(1),rep,'ambiguous third author');
  await assert.rejects(read(db,user,{strict:true,env}),{code:'primary_message_export_scope_review_required'});
  await db.query('UPDATE messages SET deleted_at=NOW() WHERE id=$1',[u(18)]);
  assert.equal((await read(db,user,{strict:true,env})).length,4);
  await assert.rejects(read(db,'invalid',{strict:true,env}),{code:'primary_message_export_unavailable'});
  await db.query("UPDATE messages SET content=repeat('x',17*1024*1024) WHERE id=$1",[u(12)]);
  await assert.rejects(read(db,user,{strict:false,env}),{code:'primary_message_export_limit'});
  await assert.rejects(read(db,user,{strict:true,env}),{code:'primary_message_export_unavailable'});
  await db.query("UPDATE messages SET content='incoming' WHERE id=$1",[u(12)]);
  await db.query('INSERT INTO message_content_envelopes VALUES($1,$2,2)',[u(12),primary.seal(row,env)]);
  // Ciphertext budget is independent of original plaintext byte length.
  await db.query("UPDATE message_content_envelopes SET content_encrypted=repeat('x',17*1024*1024) WHERE message_id=$1",[u(12)]);
  await assert.rejects(read(db,user,{strict:true,env}),{code:'primary_message_export_limit'});
  await db.query('UPDATE message_content_envelopes SET content_encrypted=$1 WHERE message_id=$2',[primary.seal(row,env),u(12)]);
  // Restrict the actual reader to metadata and shadow columns only. The
  // positive strict SQL works without SELECT on canonical content, and the
  // legacy SQL fails explicitly rather than returning an empty export.
  await db.exec(`CREATE ROLE export_reader LOGIN;
    GRANT SELECT(id,conversation_id,sender_id,message_type,client_message_id,created_at,deleted_at) ON messages TO export_reader;
    GRANT SELECT(id,customer_id,helper_id,business_id) ON conversations TO export_reader;
    GRANT SELECT(message_id,content_encrypted,encryption_version) ON message_content_envelopes TO export_reader;`);
  const separateLogin=typeof db.connectRestricted==='function';
  const reader=separateLogin?await db.connectRestricted():db;
  if(!separateLogin)await db.exec('SET ROLE export_reader');
  try{
    await assert.rejects(reader.query('SELECT content FROM messages LIMIT 1'),{code:'42501'});
    assert.equal((await read(reader,user,{strict:true,env})).length,4);
    await assert.rejects(read(reader,user,{strict:false,env}),{code:'primary_message_export_unavailable'});
  }finally{if(separateLogin)await reader.close();else await db.exec('RESET ROLE');}
  await db.query("INSERT INTO messages(id,conversation_id,sender_id,content,message_type,created_at) SELECT ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1,$2,'small','text',NOW() FROM generate_series(1,10001)n",[u(1),user]);
  for(const strict of [false,true])await assert.rejects(read(db,user,{strict,env}),{code:'primary_message_export_limit'});
  console.log('PASS actual SQL, strict authenticated bodies, personal/business customer recipient scope, erased/foreign and ambiguous author denial; synthetic only');
 }finally{await db.close();}
}
main().catch(e=>{console.error(e.code||e.name);process.exitCode=1;});
