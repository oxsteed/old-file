'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net');
const {Client}=require('pg');
const bodies=require('../security/supportConversationBodyEncryption');
const {readTranscriptAfterAuthorization}=require('../security/supportTranscriptRead');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'exportfixture'}));
const OWNER='synthetic_export_owner',WRITER='synthetic_export_stage',LEGACY='synthetic_export_legacy',DB='synthetic_export_fixture';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const conversation=uuid(1),foreign=uuid(2),token='a'.repeat(64);
function executable(name){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin),'Provide absolute PG16_BIN_DIR');return path.join(bin,name);}
function command(name,args){return execFileSync(executable(name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function freePort(){
 const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
const password=()=>randomBytes(32).toString('hex');
async function verifyConnection(client,dir,role,database){
 const {rows:[r]}=await client.query("SELECT current_database() db,current_user role,host(inet_server_addr()) addr,current_setting('server_version_num')::int v");
 assert.equal(r.db,database);assert.equal(r.role,role);assert.equal(r.addr,'127.0.0.1');
 assert(r.v>=160000&&r.v<170000);
 if(role===OWNER){const {rows:[d]}=await client.query('SHOW data_directory');assert.equal(fs.realpathSync(d.data_directory),fs.realpathSync(dir));}
}
async function main(){
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-native-support-export.'));
 fs.chmodSync(root,0o700);
 const dir=path.join(root,'data'),pwfile=path.join(root,'synthetic-pw'),port=await freePort();
 const secrets={[OWNER]:password(),[WRITER]:password(),[LEGACY]:password()};
 fs.writeFileSync(pwfile,secrets[OWNER]+'\n',{mode:0o600});
 let startAttempted=false,stopped=false;const connections=[];
 async function connect(role,database){
  const client=new Client({host:'127.0.0.1',port,user:role,password:secrets[role],database,ssl:false,connectionTimeoutMillis:3000,query_timeout:10000,statement_timeout:8000});
  await client.connect();connections.push(client);await verifyConnection(client,dir,role,database);return client;
 }
 try {
  command('initdb',['-D',dir,'--username='+OWNER,'--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);
  fs.unlinkSync(pwfile);
  startAttempted=true;
  command('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${root} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);
  const admin=await connect(OWNER,'postgres');
  await admin.query('CREATE DATABASE '+DB);
  for(const role of [WRITER,LEGACY])await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${secrets[role]}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
  const owner=await connect(OWNER,DB),stage=await connect(WRITER,DB),legacy=await connect(LEGACY,DB);
  const {rows:actualRoles}=await owner.query('SELECT pid,usename,datname FROM pg_stat_activity WHERE pid=ANY($1::int[]) ORDER BY usename',[[stage.processID,legacy.processID]]);
  assert.deepEqual(actualRoles,[{pid:legacy.processID,usename:LEGACY,datname:DB},{pid:stage.processID,usename:WRITER,datname:DB}]);
  await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await owner.query(`CREATE TABLE support_conversations(id uuid PRIMARY KEY,guest_access_token_hash text,guest_token_expires_at timestamptz);
    CREATE TABLE support_conversation_messages(id uuid PRIMARY KEY,conversation_id uuid NOT NULL REFERENCES support_conversations(id),sender_id uuid,message_type text,
      channel text,is_agent boolean,is_ai boolean,edit_count integer NOT NULL DEFAULT 0,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      edited_at timestamptz,expires_at timestamptz NOT NULL,redacted_at timestamptz,content text NOT NULL,original_content text,attachment_name text);`);
  await owner.query(fs.readFileSync(path.join(__dirname,'../staging/support-conversation-body-encryption/schema.sql'),'utf8'));
  for(const role of [WRITER,LEGACY]) await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT ON support_conversations,support_conversation_messages TO ${role}`);
  await owner.query(`GRANT SELECT ON support_conversation_body_envelopes TO ${WRITER}`);
  await owner.query(`INSERT INTO support_conversations VALUES($1,$3,NOW()+INTERVAL '1 hour'),($2,$3,NOW()+INTERVAL '1 hour')`,[conversation,foreign,token]);
  async function insert(n,scope,type,body,expiry,redacted=false){
   await owner.query(`INSERT INTO support_conversation_messages(id,conversation_id,message_type,channel,is_agent,is_ai,expires_at,redacted_at,content,attachment_name)
     VALUES($1,$2,$3,'web',true,false,NOW()+$5::interval,CASE WHEN $6 THEN NOW() END,$4,$7)`,[uuid(n),scope,type,body,expiry,redacted,'fixture attachment '+n]);
  }
  await insert(3,conversation,'text','retained public','1 hour');
  await insert(4,conversation,'internal_note','retained internal','1 hour');
  await insert(5,conversation,'text','expired PRIVATE','-1 hour');
  await insert(6,conversation,'text','redacted PRIVATE','1 hour',true);
  await insert(7,foreign,'text','foreign PRIVATE','1 hour');
  const {rows:sealable}=await owner.query(`SELECT *,EXTRACT(EPOCH FROM created_at)::numeric(24,6)::text created_epoch,
    EXTRACT(EPOCH FROM edited_at)::numeric(24,6)::text edited_epoch,EXTRACT(EPOCH FROM expires_at)::numeric(24,6)::text expiry_epoch,true retained
    FROM support_conversation_messages WHERE id IN ($1,$2,$3)`,[uuid(3),uuid(4),uuid(7)]);
  for(const row of sealable){const s=bodies.sealRow(row,{env});await owner.query('INSERT INTO support_conversation_body_envelopes VALUES($1,$2,$3,$4,$5)',[row.id,s.content_encrypted,s.original_content_encrypted,s.original_present,s.encryption_version]);}
  assert.equal(bodies.READ_SUPPORT_CONVERSATION_BODIES,false);
  await assert.rejects(legacy.query('SELECT * FROM support_conversation_body_envelopes'),{code:'42501'});
  const legacyRows=await readTranscriptAfterAuthorization(legacy,conversation);
  assert.deepEqual(legacyRows.map(r=>r.content),['retained public','[Message removed under retention policy]','[Message redacted]']);
  assert.deepEqual(legacyRows.map(r=>r.attachment_name),['fixture attachment 3',null,null]);
  const strict=await readTranscriptAfterAuthorization(stage,conversation,{strict:true,env});
  assert.deepEqual(strict,legacyRows);
  const staff=await readTranscriptAfterAuthorization(stage,conversation,{includeInternal:true,strict:true,env});
  assert.equal(staff.length,4);assert.equal(staff[1].content,'retained internal');
  assert.deepEqual(await readTranscriptAfterAuthorization(stage,conversation,{guestTokenHash:token,strict:true,env}),legacyRows);
  assert.deepEqual(await readTranscriptAfterAuthorization(stage,conversation,{guestTokenHash:'b'.repeat(64),strict:true,env}),[]);
  await assert.rejects(readTranscriptAfterAuthorization(stage,conversation,{includeInternal:true,guestTokenHash:token,strict:true,env}),/scope unavailable/);
  await owner.query(`UPDATE support_conversations SET guest_token_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1`,[conversation]);
  assert.deepEqual(await readTranscriptAfterAuthorization(stage,conversation,{guestTokenHash:token}),[]);
  await owner.query('DELETE FROM support_conversation_body_envelopes WHERE message_id=$1',[uuid(3)]);
  await assert.rejects(readTranscriptAfterAuthorization(stage,conversation,{strict:true,env}),/unavailable/);
  // Old plaintext remains present but must never substitute for missing
  // authenticated ciphertext on the future strict path.
  const row=sealable.find(r=>r.id===uuid(3)); const other=sealable.find(r=>r.id===uuid(7));
  const s=bodies.sealRow(other,{env});await owner.query('INSERT INTO support_conversation_body_envelopes VALUES($1,$2,$3,$4,$5)',[row.id,s.content_encrypted,s.original_content_encrypted,s.original_present,s.encryption_version]);
  await assert.rejects(readTranscriptAfterAuthorization(stage,conversation,{strict:true,env}),/unavailable/);
  console.log('PASS native PostgreSQL16: legacy retention masking, separate restricted LOGIN, internal scope, guest-token recheck, exact envelope binding, missing/cross-message ciphertext deny, no raw original, source off');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  // A timed-out startup can still have launched a daemon. Never remove a
  // data directory after attempted start unless this exact cluster stopped.
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic PostgreSQL16 support export proof failed:',error.code||error.name);process.exitCode=1;});
