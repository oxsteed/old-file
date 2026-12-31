'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net');
const {Client}=require('pg');
const family=require('../security/restaurantStaffSessionMetadataPrivate');
const {seal,open,convert}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'34'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'stafffixture'}));
const OWNER='synthetic_staff_owner',WRITER='synthetic_staff_stage',LEGACY='synthetic_staff_other',DB='synthetic_staff_session_fixture';
const uid='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const good={idleMinutes:10,maxHours:8,staffLabel:'Synthetic private label',roleLabel:null};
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
async function main(){
 assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-native-staff-session.'));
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
  await owner.query('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE food_restaurants(id bigint PRIMARY KEY);CREATE TABLE restaurant_app_devices(id bigint PRIMARY KEY);CREATE TABLE restaurant_staff_pins(id bigint PRIMARY KEY)');
  const sql=migration('948_restaurant_staff_sessions_approvals_timeclock.sql');
  const exact=sql.match(/CREATE TABLE IF NOT EXISTS restaurant_staff_sessions \([\s\S]+?\n\);/);
  assert(exact);await owner.query(exact[0]);
  // Synthetic least-privilege roles exercise isolation; these are not
  // production grants or RLS policy, and the real migration is unchanged.
  await owner.query('ALTER TABLE restaurant_staff_sessions ENABLE ROW LEVEL SECURITY');
  for(const [role,scope] of [[WRITER,4],[LEGACY,9]]){
   await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,UPDATE(metadata) ON restaurant_staff_sessions TO ${role};CREATE POLICY p_${role} ON restaurant_staff_sessions TO ${role} USING (restaurant_id=${scope}) WITH CHECK (restaurant_id=${scope})`);
  }
  await owner.query('INSERT INTO users VALUES($1),($2)',[uid,other]);
  await owner.query('INSERT INTO food_restaurants VALUES(4),(9);INSERT INTO restaurant_staff_pins VALUES(5),(6);INSERT INTO restaurant_app_devices VALUES(7)');
  const id='9007199254740993',foreign='9007199254740994';
  await owner.query(`INSERT INTO restaurant_staff_sessions(id,restaurant_id,staff_pin_id,device_id,staff_user_id,token_hash,expires_at,metadata)
    VALUES($1,4,5,7,$3,'synthetic-hash-a',NOW()+interval '1 hour',$5::jsonb),($2,9,6,NULL,$4,'synthetic-hash-b',NOW()+interval '1 hour',$5::jsonb)`,[id,foreign,uid,other,JSON.stringify(good)]);
  const read=async(client,target=id)=>(await client.query('SELECT id::text,restaurant_id::text,staff_pin_id::text,device_id::text,staff_user_id,metadata,expires_at::text,last_activity_at::text,ended_at,end_reason FROM restaurant_staff_sessions WHERE id=$1',[target])).rows[0];
  const before=await read(stage);assert.equal(await read(stage,foreign),undefined);assert.equal(await read(legacy,id),undefined);
  assert.equal(family.STAGE_STAFF_SESSION_METADATA,false);
  assert.equal(await convert(legacy,before,env),false);
  await stage.query('BEGIN');assert.equal(await convert(stage,before,env),true);
  const staged=await read(stage),encoded=staged.metadata;
  assert(!JSON.stringify(encoded).includes(good.staffLabel));assert.deepEqual(open(before,encoded,env),good);
  // Keep expiry enforcement and operational metadata byte-equivalent.
  assert.equal(staged.expires_at,before.expires_at);assert.equal(staged.last_activity_at,before.last_activity_at);
  assert.equal(encoded.idleMinutes,good.idleMinutes);assert.equal(encoded.maxHours,good.maxHours);
  for(const changed of [{id:foreign},{restaurant_id:'9'},{staff_pin_id:'6'},{device_id:null},{staff_user_id:other}]){
   assert.throws(()=>open({...before,...changed},encoded,env),/JSONB|unavailable/);
  }
  assert.throws(()=>open(before,{...encoded,roleLabel:encoded.staffLabel},env),/JSONB|unavailable/);
  const wrong={OXSTEED_KEK:'45'.repeat(32)};wrong.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrong.OXSTEED_KEK,version:'stafffixture'}));
  assert.throws(()=>open(before,encoded,wrong),/JSONB|unavailable/);
  for(const metadata of [{...good,staffLabel:{private:'synthetic'}},{...good,unknown:'synthetic'},{...good,maxHours:'8'},{idleMinutes:10,maxHours:8,staffLabel:'synthetic'}]){
   assert.throws(()=>seal({...before,metadata},env),/unavailable/);
  }
  await stage.query('ROLLBACK');assert.deepEqual(await read(stage),before);
  // Concurrent logout wins over captured metadata; CAS cannot revive or
  // overwrite an ended session, even under the restricted writer.
  await owner.query("UPDATE restaurant_staff_sessions SET ended_at=NOW(),end_reason='synthetic_logout' WHERE id=$1",[id]);
  assert.equal(await convert(stage,before,env),false);assert.deepEqual((await read(stage)).metadata,good);
  assert.equal((await read(stage)).end_reason,'synthetic_logout');
  assert.deepEqual((await read(owner,foreign)).metadata,good);
  console.log('PASS native synthetic staff session labels: exact existing table, restricted LOGIN/RLS, exact row/restaurant/PIN/device/subject/path/key binding, nullable labels, operational TTL preservation, nested path denial, rollback and ended-session CAS; source OFF');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic staff session proof failed:',error.code||error.name);process.exitCode=1;});
