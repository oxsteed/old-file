'use strict';

// Self-contained disposable native PostgreSQL 16 cluster. No DATABASE_URL,
// inherited PG connection settings, production credentials or preexisting
// server. To run in CI: set PG16_BIN_DIR to the installed PG16 bin directory.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto');
const net=require('node:net');
const {Client}=require('pg');
const {userContactColumns}=require('../security/contactFields');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {setTimeout:delay}=require('node:timers/promises');
const env={ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'classfixture'}));
const OWNER='synthetic_class_owner',WRITER='synthetic_class_stage',LEGACY='synthetic_class_legacy',DB='synthetic_class_fixture';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const id=uuid(1),internal=uuid(2),untouched=uuid(3),other=uuid(4),email='fixture@example.invalid',phone='+15550102222';
const x=userContactColumns(id,{email,phone},env);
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
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-leg3class.'));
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
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_encrypted text,phone_encrypted text,email_blind_index text,phone_blind_index text,
      original_email_hash text,phone_number text,phone_e164 text,phone_verified boolean,phone_verified_at timestamptz,is_active boolean,
      deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,email_verified boolean,otp_code text,otp_expires_at timestamptz,
      reset_token text,reset_token_expires timestamptz,otp_attempts int,otp_locked_until timestamptz,otp_last_sent_at timestamptz,
      updated_at timestamptz,contact_phone_us_shape boolean);`);
  const migration=file=>fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8');
  const staged=file=>fs.readFileSync(path.join(__dirname,'../staging/contact-leg3',file),'utf8');
  await owner.query(migration('20261227025501_user_internal_system_classification.sql'));
  await owner.query(migration('20261227051400_users_contact_successor_indexes.sql'));
  await owner.query(migration('20261231003910_users_contact_credential_generation.sql'));
  for(const role of [WRITER,LEGACY])await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,INSERT,UPDATE,DELETE ON users TO ${role}`);
  await owner.query(`GRANT SELECT,INSERT,UPDATE ON user_contact_successor_indexes TO ${WRITER}`);
  async function seed(uid,addr,flag){
   const y=userContactColumns(uid,{email:addr,phone},env);
   await legacy.query(`INSERT INTO users(id,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index,is_internal_contact_domain,is_active,contact_phone_us_shape)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,true)`,[uid,addr,phone,y.email_encrypted,y.phone_encrypted,y.email_blind_index,y.phone_blind_index,flag]);
  }
  await seed(id,email,true);await seed(internal,'fixture@oxsteed.internal',false);await seed(untouched,'other@example.invalid',true);
  const classification=async uid=>(await owner.query('SELECT is_internal_contact_domain flag FROM users WHERE id=$1',[uid])).rows[0]?.flag;
  const snapshot=async uid=>(await owner.query('SELECT id,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,is_internal_contact_domain,contact_credential_generation FROM users WHERE id=$1',[uid])).rows[0];
  assert.equal(await classification(id),false);assert.equal(await classification(internal),true);
  await legacy.query('UPDATE users SET is_internal_contact_domain=true WHERE id=$1',[id]);assert.equal(await classification(id),false);
  assert.equal((await owner.query("SELECT count(*)::int n FROM pg_trigger WHERE tgrelid='users'::regclass AND tgname='trg_users_internal_system_classification'")).rows[0].n,1);
  const attach=(uid,key,client=stage)=>client.query("INSERT INTO user_contact_successor_indexes(user_id,generation_id,email_blind_index) VALUES($1,'bi-fixture',$2)",[uid,key.repeat(64)]);
  const present=async uid=>(await owner.query('SELECT count(*)::int n FROM user_contact_successor_indexes WHERE user_id=$1',[uid])).rows[0].n===1;
  await attach(id,'a');await attach(internal,'b');await attach(untouched,'c');
  // Actual old plaintext trigger still invalidates on exact source change.
  await legacy.query("UPDATE users SET phone='old-writer-edit' WHERE id=$1",[id]);assert.equal(await present(id),false);assert.equal(await present(internal),true);
  await attach(id,'a');
  await assert.rejects(legacy.query('SELECT * FROM user_contact_successor_indexes'),{code:'42501'});
  await assert.rejects(legacy.query('DELETE FROM user_contact_successor_indexes'),{code:'42501'});
  const classificationSql=staged('internal-classification-negative-bridge.sql'),invalidationSql=staged('successor-index-invalidation-after-retirement.sql');
  for(const sql of [classificationSql,invalidationSql]){await owner.query('BEGIN');await assert.rejects(owner.query(sql),{code:'55000'});await owner.query('ROLLBACK');}
  const before=await Promise.all([id,internal,untouched].map(snapshot));
  // Synthetic-only retirement of this miniature fixture, not production.
  // DROP of the old UPDATE OF email trigger is explicit in this fixture;
  // staged replacements never contain a DROP COLUMN or DROP trigger.
  await owner.query('BEGIN');
  await owner.query('DROP TRIGGER trg_users_internal_system_classification ON users;ALTER TABLE users DROP COLUMN email,DROP COLUMN phone');
  await owner.query(classificationSql);await owner.query(invalidationSql);
  await owner.query(staged('credential-generation-after-retirement.sql'));await owner.query('COMMIT');
  assert.deepEqual(await Promise.all([id,internal,untouched].map(snapshot)),before);
  assert(await present(id));assert(await present(internal));assert(await present(untouched));
  // No trusted writer authority means all new/changed classification and
  // email tuples deny, even when same BI or otherwise plausible ciphertext.
  const rotated=userContactColumns(id,{email,phone},env);
  assert.notEqual(rotated.email_encrypted,x.email_encrypted);assert.equal(rotated.email_blind_index,x.email_blind_index);
  for(const [query,args] of [
    ['UPDATE users SET is_internal_contact_domain=true WHERE id=$1',[id]],
    ['UPDATE users SET is_internal_contact_domain=NULL WHERE id=$1',[internal]],
    ['UPDATE users SET email_encrypted=$2 WHERE id=$1',[id,rotated.email_encrypted]],
    ['UPDATE users SET email_blind_index=$2 WHERE id=$1',[id,'f'.repeat(64)]],
    ['UPDATE users SET email_encrypted=NULL,email_blind_index=NULL,is_internal_contact_domain=NULL WHERE id=$1',[id]],
    ['UPDATE users SET id=$2 WHERE id=$1',[id,other]],
    ['INSERT INTO users(id,email_encrypted,email_blind_index,is_internal_contact_domain) VALUES($1,$2,$3,false)',[other,x.email_encrypted,x.email_blind_index]],
  ])await assert.rejects(legacy.query(query,args),{code:'55000'});
  assert.deepEqual(await Promise.all([id,internal,untouched].map(snapshot)),before);
  assert(await present(id));assert(await present(internal));assert(await present(untouched));
  // Noncontact updates preserve material; no classification inferred.
  await legacy.query('UPDATE users SET updated_at=NOW() WHERE id=$1',[id]);assert.equal(await classification(id),false);assert(await present(id));
  // Restricted original writer changes only phone cipher/BI. Actual AFTER
  // definer invalidates exactly this sidecar despite no direct privilege.
  await legacy.query('BEGIN');await legacy.query('UPDATE users SET phone_encrypted=$2 WHERE id=$1',[id,rotated.phone_encrypted]);
  await legacy.query('ROLLBACK');assert(await present(id));
  await legacy.query('UPDATE users SET phone_encrypted=$2 WHERE id=$1',[id,rotated.phone_encrypted]);
  assert.equal(await present(id),false);assert(await present(internal));assert(await present(untouched));
  await attach(id,'a');
  await legacy.query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[id,'d'.repeat(64)]);assert.equal(await present(id),false);
  await attach(id,'a');
  await legacy.query('UPDATE users SET original_email_hash=$2 WHERE id=$1',[id,'fixture-erasure-marker']);assert.equal(await present(id),false);
  // Real concurrent sidecar writer locks parent through original SHARE
  // guard. Old writer waits, then invalidates exactly newly attached row.
  await stage.query('BEGIN');await attach(id,'a',stage);
  const pending=legacy.query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[id,'e'.repeat(64)]);pending.catch(()=>{});
  async function waitBlocked(blocked,by){
    for(let i=0;i<60;i++){const {rows:[r]}=await owner.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) blocked',[blocked.processID,by.processID]);if(r.blocked)return;await delay(50);}throw Error('Expected actual row lock not observed');
  }
  await waitBlocked(legacy,stage);await stage.query('COMMIT');await pending;assert.equal(await present(id),false);
  // Reverse race: explicit canonical erasure is permitted only as full-null
  // pair+NULL classification+tombstone, no classification inference. Waiting
  // successor writer must deny after the erasure commits.
  await legacy.query('BEGIN');await legacy.query("UPDATE users SET email_encrypted=NULL,email_blind_index=NULL,phone_encrypted=NULL,phone_blind_index=NULL,is_internal_contact_domain=NULL,pseudonymized_at=NOW() WHERE id=$1",[id]);
  const impossible=attach(id,'a');impossible.catch(()=>{});await waitBlocked(stage,legacy);await legacy.query('COMMIT');await assert.rejects(impossible,{code:'23514'});
  assert.equal(await classification(id),null);assert.equal(await present(id),false);assert(await present(internal));assert(await present(untouched));
  await assert.rejects(legacy.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[id]),{code:'55000'});
  // Independent tombstone changes also invalidate without changing the
  // established classification tuple. Parent DELETE retains original FK.
  await legacy.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[internal]);assert.equal(await present(internal),false);assert.equal(await classification(internal),true);
  await assert.rejects(attach(internal,'b'),{code:'23514'});
  await legacy.query('DELETE FROM users WHERE id=$1',[untouched]);assert.equal(await present(untouched),false);
  console.log('PASS PG16 old derivation + scoped BI invalidation, guarded postdrop negative bridge, untrusted classification/email denied, untouched values preserved, restricted AFTER erasure/deletion, two actual reciprocal row locks, rollback and no production authority');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  // A timed-out startup can still have launched a daemon. Never remove a
  // data directory after attempted start unless this exact cluster stopped.
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic PostgreSQL16 contact leg3 classification proof failed:',error.code||error.name);process.exitCode=1;});
