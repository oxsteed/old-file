'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net');
const {Client}=require('pg');
const proof=require('../security/businessLaunchAttachmentProof');
const gateway=require('../security/businessLaunchAttachmentSqlGateway');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {createHash}=require('node:crypto');
const {Readable}=require('node:stream');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'gatewayfixture'}));
const OWNER='synthetic_gateway_owner',WRITER='synthetic_gateway_reader',LEGACY='synthetic_gateway_legacy',DB='synthetic_gateway_fixture';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const request=uuid(1),applicant=uuid(2),consultant=uuid(3),other=uuid(4),adminId=uuid(5),attachment=uuid(6);
const source='business-launch/private/'+request+'/'+ 'a'.repeat(32)+'.pdf',shadow='private/encrypted-business-launch-attachments/'+'b'.repeat(64)+'.enc';
const bytes=Buffer.from('synthetic private attachment bytes'),sha=createHash('sha256').update(bytes).digest('hex');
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
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-native-launch-gateway.'));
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
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz);
    CREATE TABLE consulting_requests(id uuid PRIMARY KEY,user_id uuid NOT NULL,consultant_assigned_id uuid);`);
  await owner.query(fs.readFileSync(path.join(__dirname,'../migrations/20261116163000_business_launch_attachments.sql'),'utf8'));
  await owner.query(fs.readFileSync(path.join(__dirname,'../staging/business-launch-attachment-gateway/schema.sql'),'utf8'));
  await owner.query(`GRANT USAGE ON SCHEMA public TO ${WRITER},${LEGACY};
    GRANT SELECT ON users,consulting_requests,business_launch_attachments,business_launch_attachment_envelopes,business_launch_attachment_shadow_ownership TO ${WRITER};
    GRANT SELECT,UPDATE,DELETE ON users,consulting_requests,business_launch_attachments TO ${LEGACY}`);
  await owner.query("INSERT INTO users(id,role) VALUES($1,'customer'),($2,'helper'),($3,'customer'),($4,'admin')",[applicant,consultant,other,adminId]);
  await owner.query('INSERT INTO consulting_requests VALUES($1,$2,$3)',[request,applicant,consultant]);
  const insertSource=()=>owner.query(`INSERT INTO business_launch_attachments(id,request_id,uploaded_by,storage_key,original_name,content_type,size_bytes,sha256,visibility)
    VALUES($1,$2,$3,$4,'fixture.pdf','application/pdf',$5,$6,'shared')`,[attachment,request,applicant,source,bytes.length,sha]);
  await insertSource();
  const reserve=()=>owner.query('INSERT INTO business_launch_attachment_shadow_ownership(shadow_key,attachment_id,request_id,source_key) VALUES($1,$2,$3,$4)',[shadow,attachment,request,source]);
  const claim=()=>owner.query("INSERT INTO business_launch_attachment_envelopes(attachment_id,request_id,source_key,encrypted_storage_key,encrypted_payload_format) VALUES($1,$2,$3,$4,'business-launch-attachment-v2')",[attachment,request,source,shadow]);
  const state=async()=>(await owner.query('SELECT state FROM business_launch_attachment_shadow_ownership WHERE shadow_key=$1',[shadow])).rows[0]?.state;
  await assert.rejects(claim(),{code:'23514'});
  await reserve();assert.equal(await state(),'reserved');
  await owner.query('BEGIN');await claim();assert.equal(await state(),'attached');await owner.query('ROLLBACK');assert.equal(await state(),'reserved');
  await claim();assert.equal(await state(),'attached');
  await assert.rejects(legacy.query('SELECT * FROM business_launch_attachment_envelopes'),{code:'42501'});
  await assert.rejects(legacy.query("UPDATE business_launch_attachment_shadow_ownership SET state='reserved'"),{code:'42501'});
  await assert.rejects(stage.query('DELETE FROM business_launch_attachment_shadow_ownership'),{code:'42501'});
  const {row}=await gateway.testOnly.loadCurrent(stage,attachment,applicant);
  const cipher=proof.testOnly.seal(bytes,row,shadow,env);assert(!cipher.includes(bytes));
  let reads=0,nextBytes=cipher,onRead=null;
  const adapter={getObjectStream:async(key)=>{assert.equal(key,shadow);reads++;if(onRead)await onRead();return Readable.from([nextBytes]);}};
  const read=async actor=>{const stream=await gateway.testOnly.fixtureContent({client:stage,attachmentId:attachment,authenticatedActorId:actor,adapter,env});const result=[];for await(const chunk of stream)result.push(chunk);return Buffer.concat(result);};
  assert.equal(gateway.SQL_BUSINESS_LAUNCH_GATEWAY_ENABLED,false);await assert.rejects(gateway.disabledGateway(),/unavailable/);
  assert.deepEqual(await read(applicant),bytes);assert.deepEqual(await read(consultant),bytes);assert.deepEqual(await read(adminId),bytes);
  const before=reads;await assert.rejects(read(other),/unavailable/);assert.equal(reads,before);
  // Real committed update during bounded byte read. The second SQL snapshot
  // must deny assignment, visibility, and active actor revocation.
  onRead=async()=>legacy.query('UPDATE consulting_requests SET consultant_assigned_id=$2 WHERE id=$1',[request,other]);
  await assert.rejects(read(consultant),/unavailable/);
  await legacy.query('UPDATE consulting_requests SET consultant_assigned_id=$2 WHERE id=$1',[request,consultant]);
  onRead=async()=>legacy.query("UPDATE business_launch_attachments SET visibility='applicant_only' WHERE id=$1",[attachment]);await assert.rejects(read(consultant),/unavailable/);
  await legacy.query("UPDATE business_launch_attachments SET visibility='shared' WHERE id=$1",[attachment]);
  onRead=async()=>legacy.query('UPDATE users SET is_active=false WHERE id=$1',[adminId]);await assert.rejects(read(adminId),/unavailable/);
  await legacy.query('UPDATE users SET is_active=true WHERE id=$1',[adminId]);
  onRead=null;nextBytes=Buffer.from(cipher);nextBytes[nextBytes.length-1]^=1;await assert.rejects(read(applicant),/unavailable/);nextBytes=cipher;
  // Old-writer tombstone invalidates metadata and retains an independent
  // receipt instead of enabling deletion or resurrecting plaintext.
  onRead=async()=>legacy.query('UPDATE business_launch_attachments SET deleted_at=clock_timestamp() WHERE id=$1',[attachment]);
  await assert.rejects(read(applicant),/unavailable/);assert.equal(await state(),'retention_pending');
  assert.equal((await owner.query('SELECT count(*)::int n FROM business_launch_attachment_envelopes')).rows[0].n,0);
  await assert.rejects(claim(),{code:'23514'});
  // A separate fixture receipt for parent cascade proves the ownership row
  // survives FK deletion; there is deliberately no transition to delete.
  await legacy.query('UPDATE business_launch_attachments SET deleted_at=NULL WHERE id=$1',[attachment]);
  const shadow2=shadow.replace('b'.repeat(64),'c'.repeat(64));
  await owner.query('INSERT INTO business_launch_attachment_shadow_ownership(shadow_key,attachment_id,request_id,source_key) VALUES($1,$2,$3,$4)',[shadow2,attachment,request,source]);
  await owner.query("INSERT INTO business_launch_attachment_envelopes(attachment_id,request_id,source_key,encrypted_storage_key,encrypted_payload_format) VALUES($1,$2,$3,$4,'business-launch-attachment-v2')",[attachment,request,source,shadow2]);
  await legacy.query('DELETE FROM consulting_requests WHERE id=$1',[request]);
  assert.equal((await owner.query('SELECT count(*)::int n FROM business_launch_attachments')).rows[0].n,0);
  assert.equal((await owner.query('SELECT state FROM business_launch_attachment_shadow_ownership WHERE shadow_key=$1',[shadow2])).rows[0].state,'retention_pending');
  assert.equal(await state(),'retention_pending');onRead=null;await assert.rejects(read(applicant),/unavailable/);
  console.log('PASS native PostgreSQL16: exact source DDL, restricted LOGINs, independent reservation/rollback, scoped byte parity, no wrong-party object read, current role/assignment/visibility/tombstone revocation, tamper deny, retained receipt across cascade, gate off');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  // A timed-out startup can still have launched a daemon. Never remove a
  // data directory after attempted start unless this exact cluster stopped.
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic PostgreSQL16 business launch gateway proof failed:',error.code||error.name);process.exitCode=1;});
