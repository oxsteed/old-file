'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net'),{setTimeout:delay}=require('node:timers/promises');
const {Client,Pool}=require('pg');
const family=require('../security/guestIntakeJsonbEncryption');
const {capture,open,parity,readCurrent,proveExactOneIntake}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'intakefixture'}));
const OWNER='synthetic_intake_owner',WRITER='synthetic_intake_stage',LEGACY='synthetic_intake_legacy',MAINT='synthetic_intake_maintenance',DB='synthetic_guest_intake_fixture';
const id='00000000-0000-4000-8000-000000000001',parent='00000000-0000-4000-8000-000000000002',helper='00000000-0000-4000-8000-000000000003',other='00000000-0000-4000-8000-000000000004';
const fields=[{id:'Case',label:'Synthetic private field',type:'text',required:false,options:[]},{id:'case',label:'Synthetic followup',type:'text',required:false,options:[]}];
function executable(name){const bin=process.env.PG16_BIN_DIR;assert(bin&&path.isAbsolute(bin),'Provide absolute PG16_BIN_DIR');return path.join(bin,name);}
function command(name,args){return execFileSync(executable(name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});}
async function freePort(){
 const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
const password=()=>randomBytes(32).toString('hex');
function migration(file){return fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8');}
async function verifyConnection(client,dir,role,database){
 const {rows:[r]}=await client.query("SELECT current_database() db,current_user role,host(inet_server_addr()) addr,current_setting('server_version_num')::int v");
 assert.equal(r.db,database);assert.equal(r.role,role);assert.equal(r.addr,'127.0.0.1');
 assert(r.v>=160000&&r.v<170000);
 if(role===OWNER){const {rows:[d]}=await client.query('SHOW data_directory');assert.equal(fs.realpathSync(d.data_directory),fs.realpathSync(dir));}
}
async function waitBlocked(owner,blocked,by){
 for(let i=0;i<60;i++){
  const {rows:[r]}=await owner.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) blocked',[blocked.processID,by.processID]);
  if(r.blocked)return;
  await delay(50);
 }
 throw new Error('Expected actual lock wait was not observed');
}
async function main(){
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-native-guest-intake.'));
 fs.chmodSync(root,0o700);
 const dir=path.join(root,'data'),pwfile=path.join(root,'synthetic-pw'),port=await freePort();
 const secrets={[OWNER]:password(),[WRITER]:password(),[LEGACY]:password(),[MAINT]:password()};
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
  for(const role of [WRITER,LEGACY,MAINT])await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${secrets[role]}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
  const owner=await connect(OWNER,DB),stage=await connect(WRITER,DB),legacy=await connect(LEGACY,DB);
  const {rows:actualRoles}=await owner.query('SELECT pid,usename,datname FROM pg_stat_activity WHERE pid=ANY($1::int[]) ORDER BY usename',[[stage.processID,legacy.processID]]);
  assert.deepEqual(actualRoles,[{pid:legacy.processID,usename:LEGACY,datname:DB},{pid:stage.processID,usename:WRITER,datname:DB}]);
  await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await owner.query('CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz);CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active boolean DEFAULT true,deleted_at timestamptz);CREATE TABLE guest_profile_chat_inbound(id uuid PRIMARY KEY,helper_id uuid REFERENCES users(id),business_id int REFERENCES businesses(id))');
  await owner.query(migration('562_guest_chat_client_intakes.sql'));
  await owner.query(migration('20261231004120_guest_intake_jsonb_envelopes.sql'));
  for(const role of [WRITER,LEGACY]){
    await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,UPDATE ON guest_profile_chat_inbound,guest_profile_chat_intakes TO ${role}`);
  }
  await owner.query(`GRANT SELECT,INSERT,UPDATE ON guest_intake_jsonb_envelopes TO ${WRITER}`);
  await owner.query('INSERT INTO users(id) VALUES($1),($2)',[helper,other]);
  await owner.query('INSERT INTO guest_profile_chat_inbound VALUES($1,$2,NULL)',[parent,helper]);
  await owner.query('INSERT INTO guest_profile_chat_intakes(id,session_id,helper_id,title,fields,responses) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[id,parent,helper,'Synthetic title',JSON.stringify(fields),JSON.stringify({Case:'0',case:''})]);
  const shadow=async()=>(await owner.query('SELECT * FROM guest_intake_jsonb_envelopes WHERE intake_id=$1',[id])).rows[0];
  const source=async()=>(await owner.query('SELECT id,session_id,helper_id,business_id,fields::text fields_text,responses::text responses_text FROM guest_profile_chat_intakes WHERE id=$1',[id])).rows[0];
  const parentLock=client=>client.query('SELECT id FROM guest_profile_chat_inbound WHERE id=$1 FOR UPDATE',[parent]);
  async function recapture(){
   await stage.query('BEGIN');try{await parentLock(stage);await capture(stage,id,parent,env);await stage.query('COMMIT');}catch(e){await stage.query('ROLLBACK');throw e;}
  }
  assert.deepEqual([family.STAGE_GUEST_INTAKE_JSONB,family.STRICT_GUEST_INTAKE_JSONB_READS,family.EXACT_GUEST_INTAKE_MAINTENANCE],[false,false,false]);
  await family.captureIfStaged(stage,id,parent);assert.equal(await shadow(),undefined);
  await recapture();assert(parity(await source(),await shadow(),env));
  // Writer-first compatibility receipt: an actual trigger-corrupted copy
  // must roll back even before strict route readers are activated.
  const priorWriterCopy=await shadow();
  await owner.query(`CREATE FUNCTION synthetic_writer_copy_drift() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
   NEW.responses_encrypted='v2.'||repeat('a',100);RETURN NEW;END$$;
   CREATE TRIGGER synthetic_writer_copy_drift BEFORE UPDATE ON guest_intake_jsonb_envelopes FOR EACH ROW EXECUTE FUNCTION synthetic_writer_copy_drift()`);
  await assert.rejects(recapture(),/unavailable/);
  assert.deepEqual(await shadow(),priorWriterCopy);
  await owner.query('DROP TRIGGER synthetic_writer_copy_drift ON guest_intake_jsonb_envelopes;DROP FUNCTION synthetic_writer_copy_drift()');
  const initial=await shadow();
  assert.equal(open(await source(),initial,env).responses_text,'{"Case": "0", "case": ""}');
  // Genuine restricted logins, not SET ROLE by a superuser. Old writer has
  // no sidecar read/update privilege and no direct trigger execution grant.
  const {rows:[acl]}=await legacy.query(`SELECT has_table_privilege(current_user,'public.guest_intake_jsonb_envelopes','SELECT') AS read,
    has_table_privilege(current_user,'public.guest_intake_jsonb_envelopes','UPDATE') AS write,
    has_function_privilege(current_user,'public.invalidate_guest_intake_jsonb_envelope()','EXECUTE') AS trigger_exec,
    has_function_privilege(current_user,'public.invalidate_guest_intake_jsonb_parent_scope()','EXECUTE') AS parent_exec`);
  assert.deepEqual(acl,{read:false,write:false,trigger_exec:false,parent_exec:false});
  await assert.rejects(legacy.query('SELECT * FROM guest_intake_jsonb_envelopes'),{code:'42501'});
  await assert.rejects(legacy.query('UPDATE guest_intake_jsonb_envelopes SET fields_encrypted=$2 WHERE intake_id=$1',[id,'v2.synthetic']),{code:'42501'});
  // Stage holds parent then intake. An actual concurrent old-writer update
  // must wait for intake lock, then invalidate the just-committed snapshot.
  await stage.query('BEGIN');await parentLock(stage);await capture(stage,id,parent,env);
  const oldWrite=legacy.query('UPDATE guest_profile_chat_intakes SET responses=NULL WHERE id=$1',[id]);
  oldWrite.catch(()=>{});
  await waitBlocked(owner,legacy,stage);
  await stage.query('COMMIT');assert.equal((await oldWrite).rowCount,1);
  assert.equal(await shadow(),undefined);assert.equal((await source()).responses_text,null);
  await recapture();assert.equal(open(await source(),await shadow(),env).responses_text,null);
  // Reverse race: legacy changes only parent provider while holding parent
  // lock. Staged capture waits at parent and rejects new mismatched owner.
  await legacy.query('BEGIN');await legacy.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[parent,other]);
  await stage.query('BEGIN');const waiting=parentLock(stage);waiting.catch(()=>{});
  await waitBlocked(owner,stage,legacy);
  await legacy.query('COMMIT');await waiting;
  await assert.rejects(capture(stage,id,parent,env),/unavailable/);
  await stage.query('ROLLBACK');assert.equal(await shadow(),undefined);
  await legacy.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[parent,helper]);await recapture();
  const before=await shadow();
  // Reject owner/key or field substitution; a snapshot cannot be used by
  // another session, another business, or under a different wrapped key.
  const sourceRow=await source();
  for(const identity of [{id:other},{session_id:other},{helper_id:other},{business_id:9}]){
   assert.throws(()=>open({...sourceRow,...identity},before,env),/unavailable/);
  }
  assert.throws(()=>open(sourceRow,{...before,responses_encrypted:before.fields_encrypted},env),/unavailable/);
  const wrongEnv={OXSTEED_KEK:'45'.repeat(32)};
  wrongEnv.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrongEnv.OXSTEED_KEK,version:'intakefixture'}));
  assert.throws(()=>open(sourceRow,before,wrongEnv),/unavailable/);
  // Actual legacy JSONB can contain an inherited property name from its
  // controller. Staged capture must refuse it; transaction rollback must
  // retain the original source and previously authenticated snapshot.
  for(const reserved of [...Object.getOwnPropertyNames(Object.prototype),'prototype']){
   await stage.query('BEGIN');await parentLock(stage);
   await stage.query('UPDATE guest_profile_chat_intakes SET fields=$2::jsonb WHERE id=$1',[id,JSON.stringify([{...fields[0],id:reserved}])]);
   await assert.rejects(capture(stage,id,parent,env),/unavailable/);
   await stage.query('ROLLBACK');
   assert.deepEqual(await shadow(),before);
   assert.deepEqual(await source(),sourceRow);
  }
  // Post-capture marker failure rolls back exact old source and envelope.
  await stage.query('BEGIN');await parentLock(stage);
  await stage.query("UPDATE guest_profile_chat_intakes SET responses='null'::jsonb WHERE id=$1",[id]);await capture(stage,id,parent,env);
  await stage.query('ROLLBACK');assert.deepEqual(await shadow(),before);assert.equal((await source()).responses_text,null);
  await stage.query('BEGIN');await parentLock(stage);
  await stage.query("UPDATE guest_profile_chat_intakes SET responses='null'::jsonb WHERE id=$1",[id]);await capture(stage,id,parent,env);
  await stage.query('COMMIT');assert.equal(open(await source(),await shadow(),env).responses_text,'null');
  // Real-shaped single row has a response object. Old writer invalidates
  // the sidecar, so one-shot must create both envelopes atomically.
  await legacy.query('UPDATE guest_profile_chat_intakes SET responses=$2::jsonb WHERE id=$1',[id,JSON.stringify({Case:'0',case:''})]);
  assert.equal(await shadow(),undefined);
  const unchanged=await source();
  await owner.query(`GRANT USAGE ON SCHEMA public TO ${MAINT};GRANT SELECT,UPDATE ON guest_profile_chat_inbound,guest_profile_chat_intakes TO ${MAINT};
   GRANT SELECT,INSERT,UPDATE ON guest_intake_jsonb_envelopes TO ${MAINT};GRANT SELECT,UPDATE(id) ON users,businesses TO ${MAINT}`);
  const poolFor=role=>new Pool({host:'127.0.0.1',port,user:role,password:secrets[role],database:DB,ssl:false,max:1});
  const maint=poolFor(MAINT),filtered=poolFor(LEGACY);
  try{
   for(const [pool,role] of [[maint,MAINT],[filtered,LEGACY]]){
    const client=await pool.connect();try{await verifyConnection(client,dir,role,DB);}finally{client.release();}
   }
   await assert.rejects(family.exactGuestIntakeMaintenance({connect(){throw Error('must not connect')}},{apply:true}),/unavailable/);
   await assert.rejects(proveExactOneIntake(filtered,{apply:true,env}),/unavailable/);
   const trial=await proveExactOneIntake(maint,{apply:false,env});
   assert.deepEqual(trial,{total:1,converted:0,authenticatedCurrent:0,pending:1,activeKeyId:'jsonb-intakefixture',strictReady:false});
   assert.equal(await shadow(),undefined);assert.deepEqual(await source(),unchanged);
   await legacy.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[parent,other]);
   await assert.rejects(proveExactOneIntake(maint,{apply:true,env}),/unavailable/);
   await legacy.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[parent,helper]);
   await owner.query('UPDATE users SET is_active=false WHERE id=$1',[helper]);
   await assert.rejects(proveExactOneIntake(maint,{apply:true,env}),/unavailable/);
   await owner.query('UPDATE users SET is_active=true WHERE id=$1',[helper]);
   await owner.query('INSERT INTO businesses VALUES(9,$1,true,NULL)',[other]);
   await legacy.query('UPDATE guest_profile_chat_inbound SET business_id=9 WHERE id=$1',[parent]);
   await legacy.query('UPDATE guest_profile_chat_intakes SET business_id=9 WHERE id=$1',[id]);
   await assert.rejects(proveExactOneIntake(maint,{apply:true,env}),/unavailable/);
   await legacy.query('UPDATE guest_profile_chat_inbound SET business_id=NULL WHERE id=$1',[parent]);
   await legacy.query('UPDATE guest_profile_chat_intakes SET business_id=NULL WHERE id=$1',[id]);
   await legacy.query('UPDATE guest_profile_chat_intakes SET fields=$2::jsonb WHERE id=$1',[id,JSON.stringify([{...fields[0],id:'toString'}])]);
   await assert.rejects(proveExactOneIntake(maint,{apply:true,env}),/unavailable/);
   await legacy.query('UPDATE guest_profile_chat_intakes SET fields=$2::jsonb WHERE id=$1',[id,JSON.stringify(fields)]);
   // A synthetic trigger corrupting the new shadow cannot produce a
   // strict-ready receipt or partial conversion.
   await owner.query(`CREATE FUNCTION synthetic_bad_intake_cipher() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
    NEW.responses_encrypted='v2.'||repeat('a',100);RETURN NEW;END$$;
    CREATE TRIGGER synthetic_bad_intake_cipher BEFORE INSERT ON guest_intake_jsonb_envelopes FOR EACH ROW EXECUTE FUNCTION synthetic_bad_intake_cipher()`);
   await assert.rejects(proveExactOneIntake(maint,{apply:true,env}),/unavailable/);
   assert.equal(await shadow(),undefined);assert.deepEqual(await source(),unchanged);
   await owner.query('DROP TRIGGER synthetic_bad_intake_cipher ON guest_intake_jsonb_envelopes;DROP FUNCTION synthetic_bad_intake_cipher()');
   const receipt=await proveExactOneIntake(maint,{apply:true,env});
   assert.deepEqual(receipt,{total:1,converted:1,authenticatedCurrent:1,pending:0,activeKeyId:'jsonb-intakefixture',strictReady:true});
   const replay=await proveExactOneIntake(maint,{apply:true,env});
   assert.equal(replay.converted,0);assert.equal(replay.strictReady,true);
   await stage.query('BEGIN');await parentLock(stage);
   const current=await readCurrent(stage,id,parent,env);
   assert.deepEqual(current.decoded,{fields_text:unchanged.fields_text,responses_text:unchanged.responses_text});
   await assert.rejects(readCurrent(stage,id,other,env),/unavailable/);
   await stage.query('ROLLBACK');
   const rotated={OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:JSON.stringify([
    ...generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture2'}),
    ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))])};
   await assert.rejects(proveExactOneIntake(maint,{apply:true,env:rotated}),/unavailable/);
   assert.deepEqual(await source(),unchanged);
  }finally{await maint.end();await filtered.end();}
  await owner.query('DELETE FROM guest_profile_chat_inbound WHERE id=$1',[parent]);assert.equal(await shadow(),undefined);
  console.log('PASS native PostgreSQL16: exact migrations, actual restricted LOGIN ACLs, two observed concurrent lock waits, old writer/parent scope invalidation, null parity, wrong owner/key, prototype IDs quarantined, rollback, cascade, exact-one maintenance receipt, unknown owner and malformed shadow rollback, idempotence, retired-key refusal, source off');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  // A timed-out startup can still have launched a daemon. Never remove a
  // data directory after attempted start unless this exact cluster stopped.
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic PostgreSQL16 intake proof failed:',error.code||error.name);process.exitCode=1;});
