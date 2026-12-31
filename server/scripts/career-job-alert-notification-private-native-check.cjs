'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net'),{setTimeout:delay}=require('node:timers/promises');
const {Client}=require('pg');
const family=require('../security/careerJobAlertNotificationPrivate');
const {insertStaged,open,parity}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'alertfixture'}));
const OWNER='synthetic_alert_owner',WRITER='synthetic_alert_stage',LEGACY='synthetic_alert_legacy',DB='synthetic_alert_fixture';
const recipient='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const name='Synthetic private search name',title='1 new jobs for "'+name+'"';
const data={params:{alertName:name,count:1,firstTitle:'Synthetic opening',employerName:'Synthetic employer'},careers:true};
const values=(opening='9',user=recipient)=>[user,'career_job_alert',title,'Synthetic body',JSON.stringify(data),'/careers/'+opening,'career_job_alert:7:'+opening];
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
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-native-career-alert.'));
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
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,pseudonymized_at timestamptz);
    CREATE TABLE career_job_alerts(id bigint PRIMARY KEY,user_id uuid REFERENCES users(id),name text);
    CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid REFERENCES users(id),type text,title text,body text,data jsonb,action_url text,delivery_key text,is_read boolean DEFAULT false);
    CREATE UNIQUE INDEX fixture_delivery_key ON notifications(delivery_key) WHERE delivery_key IS NOT NULL;`);
  await owner.query(migration('20261231004320_career_job_alert_notification_private.sql'));
  for(const role of [WRITER,LEGACY]){
   await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,UPDATE ON users,career_job_alerts,notifications TO ${role};GRANT INSERT ON notifications TO ${role};GRANT USAGE ON SEQUENCE notifications_id_seq TO ${role}`);
  }
  // Future dedicated writer grant is fixture-only; no such role provisioned
  // in the migration or live database.
  await owner.query(`GRANT SELECT,INSERT ON career_job_alert_notification_private TO ${WRITER}`);
  await owner.query('INSERT INTO users(id) VALUES($1),($2)',[recipient,other]);
  await owner.query('INSERT INTO career_job_alerts VALUES(7,$1,$2)',[recipient,name]);
  const row=async(opening)=>(await owner.query('SELECT id::text AS id,user_id,type,title,data,action_url,delivery_key FROM notifications WHERE delivery_key=$1',['career_job_alert:7:'+opening])).rows[0];
  const shadow=async(id)=>(await owner.query('SELECT * FROM career_job_alert_notification_private WHERE notification_id=$1',[id])).rows[0];
  assert.equal(family.STAGE_CAREER_JOB_ALERT_PRIVATE,false);
  assert.equal((await family.insertCareerNotification(legacy,values('8'))).rowCount,1);
  assert.equal((await insertStaged(stage,values('8'),env)).rowCount,0);
  assert.equal(await shadow((await row('8')).id),undefined);
  const {rows:[acl]}=await legacy.query(`SELECT has_table_privilege(current_user,'public.career_job_alert_notification_private','SELECT') AS read,
    has_table_privilege(current_user,'public.career_job_alert_notification_private','INSERT') AS write,
    has_function_privilege(current_user,'public.invalidate_career_job_alert_private()','EXECUTE') AS invalidate_exec,
    has_function_privilege(current_user,'public.erase_career_job_alert_private()','EXECUTE') AS erase_exec`);
  assert.deepEqual(acl,{read:false,write:false,invalidate_exec:false,erase_exec:false});
  await assert.rejects(legacy.query('SELECT * FROM career_job_alert_notification_private'),{code:'42501'});
  // Race: two separate actual restricted stage connections deliver same key.
  // The first writer retains exact transaction and the second blocks on its
  // unique-key insertion, then returns zero without replacing the shadow.
  const stage2=await connect(WRITER,DB);
  await stage.query('BEGIN');assert.equal((await insertStaged(stage,values(),env)).rowCount,1);
  const replay=insertStaged(stage2,values(),env);replay.catch(()=>{});
  await waitBlocked(owner,stage2,stage);
  await stage.query('COMMIT');assert.equal((await replay).rowCount,0);
  const r=await row('9'),s=await shadow(r.id);
  assert(parity(r,s,env));assert.deepEqual(open(r,s,env),{alertName:name,title});
  assert.equal((await insertStaged(stage,values(),env)).rowCount,0);assert.deepEqual(await shadow(r.id),s);
  // A legacy read flag preserves the snapshot; changed source invalidates
  // it even when the caller cannot directly read/write the private table.
  await legacy.query('UPDATE notifications SET is_read=true WHERE id=$1',[r.id]);assert.deepEqual(await shadow(r.id),s);
  await legacy.query('UPDATE notifications SET title=$2 WHERE id=$1',[r.id,'changed title']);assert.equal(await shadow(r.id),undefined);
  // Reverse owner race: old writer changes the source current owner while
  // holding its row lock. New stage must actually block and deny stale owner.
  await legacy.query('BEGIN');await legacy.query('UPDATE career_job_alerts SET user_id=$1 WHERE id=7',[other]);
  const stale=insertStaged(stage,values('10'),env);stale.catch(()=>{});
  await waitBlocked(owner,stage,legacy);
  await legacy.query('COMMIT');await assert.rejects(stale,/unavailable/);assert.equal(await row('10'),undefined);
  // Valid new owner, then an old source rename must wait until staged writer
  // transaction commits: current source identity/name are locked at capture.
  await stage.query('BEGIN');assert.equal((await insertStaged(stage,values('10',other),env)).rowCount,1);
  const rename=legacy.query('UPDATE career_job_alerts SET name=$1 WHERE id=7',['changed fixture name']);rename.catch(()=>{});
  await waitBlocked(owner,legacy,stage);
  await stage.query('COMMIT');await rename;
  const r10=await row('10');assert(parity(r10,await shadow(r10.id),env));
  await assert.rejects(insertStaged(stage,values('11',other),env),/unavailable/);assert.equal(await row('11'),undefined);
  await legacy.query('UPDATE career_job_alerts SET name=$1 WHERE id=7',[name]);
  // Erasure initiated after capture must wait on recipient lock, then delete
  // the new derived copy, without modifying legacy notification source.
  await stage.query('BEGIN');assert.equal((await insertStaged(stage,values('11',other),env)).rowCount,1);
  const erase=legacy.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[other]);erase.catch(()=>{});
  await waitBlocked(owner,legacy,stage);await stage.query('COMMIT');await erase;
  const r11=await row('11');assert.equal(await shadow(r11.id),undefined);assert.equal(await shadow(r10.id),undefined);
  assert.equal(r11.data.params.alertName,name);
  await assert.rejects(insertStaged(stage,values('12',other),env),/unavailable/);
  // Rollback of a capture must leave both source and shadow absent. Actual
  // retention deletion cascades to its own private copy.
  await legacy.query('UPDATE career_job_alerts SET user_id=$1 WHERE id=7',[recipient]);
  await stage.query('BEGIN');assert.equal((await insertStaged(stage,values('12'),env)).rowCount,1);
  await stage.query('ROLLBACK');assert.equal(await row('12'),undefined);
  assert.equal((await insertStaged(stage,values('12'),env)).rowCount,1);
  const r12=await row('12');assert(parity(r12,await shadow(r12.id),env));
  await owner.query('DELETE FROM notifications WHERE id=$1',[r12.id]);assert.equal(await shadow(r12.id),undefined);
  console.log('PASS native PostgreSQL16 synthetic: actual separate restricted LOGINs, four observed unique/source/recipient lock waits, current ownership, atomic replay/rollback, old writer invalidation, erasure/retention, staged source OFF');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  // A timed-out startup can still have launched a daemon. Never remove a
  // data directory after attempted start unless this exact cluster stopped.
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic PostgreSQL16 career alert proof failed:',error.code||error.name);process.exitCode=1;});
