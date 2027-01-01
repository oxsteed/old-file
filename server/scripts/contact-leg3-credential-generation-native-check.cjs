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
const {createUserContactReader}=require('../security/userContactRead');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {setTimeout:delay}=require('node:timers/promises');
const env={ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'credfixture'}));
const strict=createUserContactReader({encrypted:true,env});
const OWNER='synthetic_generation_owner',WRITER='synthetic_generation_claim',LEGACY='synthetic_generation_writer',DB='synthetic_generation_fixture';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const id=uuid(1), other=uuid(2), email='synthetic@example.invalid', phone='+15550102222';
const x=userContactColumns(id,{email,phone},env);
const src=fs.readFileSync(path.join(__dirname,'../controllers/authController.js'),'utf8');
function sqlWithin(start,end,fragment){
 const f=src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
 const tokens=[...f.matchAll(/(?:`([^`]*?)`|'([^'\n]*)')/g)].map(m=>m[1]||m[2]);
 const found=tokens.filter(s=>s.includes(fragment)&&s.includes('UPDATE users'));
 assert.equal(found.length,1,fragment);return found[0];
}
// Purpose mode remains source-OFF. Render only the exact reviewed optional
// fragments and refuse missing/extra interpolation in these rollback proofs.
assert.equal(require('../security/usersOtpPurpose').enabled(),false);
function renderPurposeOff(template,consume=false){
 const fragments=["${purposeMode?usersOtpPurpose.statePredicate(purpose):''}", ...(consume?["${purposeMode?', role, country, membership_tier':''}"]:[])];
 for(const fragment of fragments){assert.equal(template.split(fragment).length,2);template=template.replace(fragment,'');}
 return template;
}
const issueTemplate=renderPurposeOff(sqlWithin('async function requestOTP(', 'async function verifyOTP(', 'SET otp_code = $1'));
const consumeTemplate=renderPurposeOff(sqlWithin('async function verifyOTP(', '// Hard cap on a refresh-token','SET email_verified = true'),true);
const resetTemplate=sqlWithin('async function forgotPassword(', 'async function resetPassword(', 'SET reset_token = $1');
function replaceExact(template,fragment,replacement){
 assert.equal(template.split(fragment).length,2);const out=template.replace(fragment,replacement);assert(!out.includes('${'));return out;
}
const claimEmail=' AND email_blind_index = $6 AND email_encrypted = $7';
const claimPhone=' AND phone_blind_index = $8 AND phone_encrypted = $9 AND phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM $10';
assert(src.includes('AND email_blind_index = $${param} AND email_encrypted = $${param + 1}'));
assert(src.includes('AND phone_blind_index = $${param + 2} AND phone_encrypted = $${param + 3} AND phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM $${param + 4}'));
const issue=replaceExact(issueTemplate,'${claimPredicate(6)}',claimEmail+claimPhone);
const consume=replaceExact(consumeTemplate,'${verifiedPredicate(4)}',' AND email_blind_index = $4 AND email_encrypted = $5');
const reset=replaceExact(resetTemplate,"\${recoveryContactRead.encrypted ? ' AND email_blind_index = $5 AND email_encrypted = $6' : ''}",' AND email_blind_index = $5 AND email_encrypted = $6');
const legacyIssue=replaceExact(issueTemplate,'${claimPredicate(6)}','');
const legacyReset=replaceExact(resetTemplate,"\${recoveryContactRead.encrypted ? ' AND email_blind_index = $5 AND email_encrypted = $6' : ''}",'');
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
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-leg3gen.'));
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
  assert.deepEqual(actualRoles,[{pid:stage.processID,usename:WRITER,datname:DB},{pid:legacy.processID,usename:LEGACY,datname:DB}]);
  await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_encrypted text,phone_encrypted text,email_blind_index text,phone_blind_index text,
    phone_number text,phone_e164 text,phone_verified boolean,phone_verified_at timestamptz,is_active boolean,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,
    email_verified boolean,otp_code text,otp_expires_at timestamptz,reset_token text,reset_token_expires timestamptz,otp_attempts int,otp_locked_until timestamptz,otp_last_sent_at timestamptz,
    updated_at timestamptz,is_internal_contact_domain boolean,contact_phone_us_shape boolean);`);
  await owner.query(fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8'));
  for(const role of [WRITER,LEGACY])await owner.query(`GRANT USAGE ON SCHEMA public TO ${role};GRANT SELECT,INSERT,UPDATE ON users TO ${role}`);
  await legacy.query(`INSERT INTO users(id,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index,phone_number,phone_e164,phone_verified,is_active,email_verified,
    otp_code,reset_token,otp_attempts,otp_locked_until,otp_last_sent_at,contact_credential_generation,is_internal_contact_domain,contact_phone_us_shape)
    VALUES($1,$2,$3,$4,$5,$6,$7,$3,$3,true,true,true,'old-otp','old-reset',2,NOW()+interval '1 hour',NOW(),999,false,true)`,
    [id,email,phone,x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index]);
  const read=async()=>(await owner.query('SELECT contact_credential_generation g,otp_code,otp_expires_at,reset_token,reset_token_expires,otp_attempts,otp_locked_until,otp_last_sent_at,email_verified FROM users WHERE id=$1',[id])).rows[0];
  assert.equal((await read()).g,'0');assert.equal((await read()).otp_code,'old-otp');
  const old=await read();
  await legacy.query("UPDATE users SET email='changed-legacy@example.invalid',otp_attempts=0,otp_locked_until=NULL,otp_last_sent_at=NULL WHERE id=$1",[id]);
  let state=await read();assert.equal(state.g,'1');assert.equal(state.otp_code,null);assert.equal(state.reset_token,null);assert.equal(state.otp_attempts,old.otp_attempts);
  assert.deepEqual(state.otp_locked_until,old.otp_locked_until);assert.deepEqual(state.otp_last_sent_at,old.otp_last_sent_at);
  await legacy.query('UPDATE users SET contact_credential_generation=0,updated_at=NOW() WHERE id=$1',[id]);assert.equal((await read()).g,'1');
  const successor=fs.readFileSync(path.join(__dirname,'../staging/contact-leg3/credential-generation-after-retirement.sql'),'utf8');
  await owner.query('BEGIN');await assert.rejects(owner.query(successor),{code:'55000'});await owner.query('ROLLBACK');
  // Exact legacy CAS still works with the original trigger before retirement.
  await legacy.query('UPDATE users SET otp_locked_until=NULL,otp_last_sent_at=NULL WHERE id=$1',[id]);
  const expire=new Date(Date.now()+600000);
  assert.equal((await stage.query(legacyIssue,['legacy-otp',expire,id,60000,'1'])).rowCount,1);
  assert.equal((await stage.query(legacyIssue,['legacy-otp',expire,id,60000,'1'])).rowCount,0);
  assert.equal((await stage.query(legacyReset,['legacy-reset',expire,id,'1'])).rowCount,1);
  const beforeDrop=await read();
  // Synthetic fixture only; real retirement must fence all writers/other
  // triggers, prove parity and preserve recovery separately. Exact transaction
  // must replace trigger before any post-drop writes occur.
  await owner.query('BEGIN');await owner.query('ALTER TABLE users DROP COLUMN email,DROP COLUMN phone');
  await owner.query(successor);await owner.query('COMMIT');
  assert.deepEqual(await read(),beforeDrop); // installing never wipes existing claims
  await assert.rejects(legacy.query('UPDATE users SET email=$2 WHERE id=$1',[id,email]),{code:'42703'});
  assert.equal((await legacy.query("SELECT has_function_privilege(current_user,'public.users_invalidate_contact_credentials()','EXECUTE') exec")).rows[0].exec,false);
  const lookup=strict.emailLookup(email);const hydrate=async()=>{const {rows}=await stage.query(`SELECT id,${strict.project(['email','phone'])},phone_number,phone_verified FROM users WHERE ${lookup.where}`,lookup.params);assert.equal(rows.length,1);return strict.hydrate(rows[0],['email','phone'],{matchedEmail:email});};
  assert.equal((await hydrate()).email,email);assert.equal(strict.verifiedSmsTarget(await hydrate()),phone);
  // Current strict OTP/SMS/reset issuance and consumption use real deployed
  // controller SQL templates. Old contact body columns no longer exist.
  await legacy.query('UPDATE users SET otp_last_sent_at=NULL WHERE id=$1',[id]);
  const issueParams=['exact-otp',expire,id,60000,'1',x.email_blind_index,x.email_encrypted,x.phone_blind_index,x.phone_encrypted,phone];
  assert.equal((await stage.query(issue,issueParams)).rowCount,1);
  assert.equal((await stage.query(issue,issueParams)).rowCount,0);
  assert.equal((await stage.query(reset,['exact-reset',expire,id,'1',x.email_blind_index,x.email_encrypted])).rowCount,1);
  assert.equal((await stage.query(consume,[id,'exact-otp','1',x.email_blind_index,x.email_encrypted])).rowCount,1);
  assert.equal((await stage.query(consume,[id,'exact-otp','1',x.email_blind_index,x.email_encrypted])).rowCount,0);
  assert.equal((await read()).g,'1');assert.equal((await read()).otp_attempts,0);
  // Exact ciphertext-only update with same BI is conservatively invalidating;
  // stale concurrent claim waits for the actual row lock, then returns zero.
  const rotated=userContactColumns(id,{email,phone},env);
  assert.notEqual(rotated.email_encrypted,x.email_encrypted);assert.equal(rotated.email_blind_index,x.email_blind_index);
  await legacy.query('BEGIN');await legacy.query('UPDATE users SET email_encrypted=$2 WHERE id=$1',[id,rotated.email_encrypted]);
  const stale=stage.query(reset,['stale-reset',expire,id,'1',x.email_blind_index,x.email_encrypted]);stale.catch(()=>{});
  let blocked=false;for(let i=0;i<60;i++){const {rows:[r]}=await owner.query('SELECT $2::int=ANY(pg_blocking_pids($1::int)) blocked',[stage.processID,legacy.processID]);if(r.blocked){blocked=true;break;}await delay(50);}
  assert(blocked);await legacy.query('COMMIT');assert.equal((await stale).rowCount,0);
  assert.equal((await read()).g,'2');assert.equal((await read()).reset_token,null);
  assert.equal((await stage.query(reset,['bad-cipher',expire,id,'2',x.email_blind_index,x.email_encrypted])).rowCount,0);
  assert.equal((await stage.query(reset,['bad-owner',expire,other,'2',rotated.email_blind_index,rotated.email_encrypted])).rowCount,0);
  assert.equal((await stage.query(reset,['current',expire,id,'2',rotated.email_blind_index,rotated.email_encrypted])).rowCount,1);
  assert.equal((await stage.query(reset,['bad-index',expire,id,'2','f'.repeat(64),rotated.email_encrypted])).rowCount,0);
  await legacy.query("UPDATE users SET phone_number='+15550104444',otp_last_sent_at=NULL WHERE id=$1",[id]);
  assert.equal(strict.verifiedSmsTarget(await hydrate()),null);
  // Even the newly current generation cannot claim against the old verified
  // alias. A trusted application must use email fallback, never the edited or
  // caller-supplied number.
  const wrongAlias=['no-sms',expire,id,60000,'3',rotated.email_blind_index,rotated.email_encrypted,x.phone_blind_index,x.phone_encrypted,phone];
  assert.equal((await stage.query(issue,wrongAlias)).rowCount,0);
  await legacy.query('UPDATE users SET phone_number=$2 WHERE id=$1',[id,phone]);
  assert.equal(strict.verifiedSmsTarget(await hydrate()),phone);
  // Current exact generation, ciphertext, BI and alias alone cannot
  // authorize an SMS OTP while the canonical email is unverified.
  await legacy.query('UPDATE users SET email_verified=false WHERE id=$1',[id]);
  await legacy.query('UPDATE users SET otp_last_sent_at=NULL WHERE id=$1',[id]);
  const unverified=await read();
  assert.equal((await stage.query(issue,['no-email-proof',expire,id,60000,unverified.g,rotated.email_blind_index,rotated.email_encrypted,x.phone_blind_index,x.phone_encrypted,phone])).rowCount,0);
  await legacy.query('UPDATE users SET email_verified=true WHERE id=$1',[id]);

  // Test exact affected field changes and budget preservation; none can
  // reset attempts/lock/cooldown while invalidating a credential.
  const changes=["phone_encrypted='changed'","phone_blind_index='changed'","email_blind_index='changed'","phone_number='+15550103333'","phone_e164='+15550103333'","phone_verified=false","phone_verified_at=NOW()","is_internal_contact_domain=true","contact_phone_us_shape=false","email_verified=false","is_active=false","deleted_at=NOW()","pseudonymized_at=NOW()","deletion_finalized_at=NOW()"];
  for(const change of changes){
   await owner.query("UPDATE users SET otp_code='seed',otp_expires_at=NOW()+interval '1 hour',reset_token='seed',reset_token_expires=NOW()+interval '1 hour',otp_attempts=2,otp_locked_until=NOW()+interval '1 hour',otp_last_sent_at=NOW() WHERE id=$1",[id]);
   const prior=await read();
   await legacy.query(`UPDATE users SET ${change},contact_credential_generation=999,otp_attempts=0,otp_locked_until=NULL,otp_last_sent_at=NULL WHERE id=$1`,[id]);
   state=await read();assert.equal(state.g,String(BigInt(prior.g)+1n));assert.equal(state.otp_code,null);assert.equal(state.otp_expires_at,null);assert.equal(state.reset_token,null);assert.equal(state.reset_token_expires,null);
   assert.equal(state.otp_attempts,prior.otp_attempts);assert.deepEqual(state.otp_locked_until,prior.otp_locked_until);assert.deepEqual(state.otp_last_sent_at,prior.otp_last_sent_at);
  }
  // Source-only replacement cannot bless a wrong-row ciphertext. The
  // unchanged authenticated contact reader rejects copied envelope/BI.
  await legacy.query('INSERT INTO users(id,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,contact_credential_generation,otp_code,otp_attempts,is_active) VALUES($1,$2,$3,$4,$5,99,$6,2,true)',[other,rotated.email_encrypted,rotated.email_blind_index,rotated.phone_encrypted,rotated.phone_blind_index,'initial']);
  const {rows:[bad]}=await stage.query(`SELECT id,${strict.project(['email'])},contact_credential_generation,otp_code FROM users WHERE id=$1`,[other]);
  assert.equal(bad.contact_credential_generation,'0');assert.equal(bad.otp_code,'initial');assert.throws(()=>strict.hydrate(bad,['email']),/unavailable/);
  console.log('PASS PG16 staged contact generation: legacy exact SQL, guarded replacement, no data rewrite, encrypted-only exact OTP/SMS/reset CAS, actual stale lock race, owner/AAD, all credential invalidators and fraud budget preserved');
 }finally{
  for(const client of connections.reverse())await client.end().catch(()=>{});
  // A timed-out startup can still have launched a daemon. Never remove a
  // data directory after attempted start unless this exact cluster stopped.
  if(startAttempted){try{command('pg_ctl',['-D',dir,'-m','fast','-w','stop']);stopped=true;}catch{console.error('Disposable PostgreSQL cleanup unproven; fixture directory retained');process.exitCode=1;}}
  if(!startAttempted||stopped)fs.rmSync(root,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error('Synthetic PostgreSQL16 contact leg3 generation proof failed:',error.code||error.name);process.exitCode=1;});
