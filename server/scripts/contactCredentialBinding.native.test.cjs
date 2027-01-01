'use strict';
// Native isolated socket-only PG. Never accepts a target DSN or credentials.
const test=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), cp=require('node:child_process'), crypto=require('node:crypto');
const bin=process.env.CONTACT_CREDENTIAL_NATIVE_PG_BIN;
const source=fs.readFileSync(path.join(__dirname,'../controllers/authController.js'),'utf8');
function sqlWithin(start,end,fragment){
 const f=source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
 const tokens=[...f.matchAll(/(?:`([\s\S]*?)`|'([^'\n]*)')/g)].map(m=>m[1]||m[2]);
 const found=tokens.filter(s=>s.includes(fragment)&&s.includes('UPDATE users'));
 a.equal(found.length,1,fragment);return found[0];
}
// Recovery is selected in this proposed release. Retain the prior rollback
// SQL generation proof: render only the one exact
// reviewed optional strict fragment from each real controller SQL template;
// refuse any other interpolation instead of evaluating source code.
a.equal(require('../security/userContactReadActivation').recoveryReads,true);
function legacyRecoverySQL(sql,fragment){
 a.equal(sql.split(fragment).length,2);const rendered=sql.replace(fragment,'');
 a(!rendered.includes('${'));return rendered;
}
// Purpose mode remains source-OFF. Render only the exact reviewed optional
// fragments and refuse missing/extra interpolation in these rollback proofs.
a.equal(require('../security/usersOtpPurpose').enabled(),false);
function renderPurposeOff(template,consume=false){
 const fragments=["${purposeMode?usersOtpPurpose.statePredicate(purpose):''}", ...(consume?["${purposeMode?', role, country, membership_tier':''}"]:[])];
 for(const fragment of fragments){a.equal(template.split(fragment).length,2);template=template.replace(fragment,'');}
 return template;
}
const otpIssue=legacyRecoverySQL(renderPurposeOff(sqlWithin('async function requestOTP(', 'async function verifyOTP(', 'SET otp_code = $1')),'${claimPredicate(6)}');
const otpConsume=legacyRecoverySQL(renderPurposeOff(sqlWithin('async function verifyOTP(', '// Hard cap on a refresh-token','SET email_verified = true'),true),'${verifiedPredicate(4)}');
const resetIssue=legacyRecoverySQL(sqlWithin('async function forgotPassword(', 'async function resetPassword(', 'SET reset_token = $1'),"\${recoveryContactRead.encrypted ? ' AND email_blind_index = $5 AND email_encrypted = $6' : ''}");
const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8');
test('controller SQL binds actual OTP and reset claims, OTP consumes; send cooldown before delivery',()=>{
 a.match(otpIssue,/contact_credential_generation = \$5/);
 a.match(otpIssue,/otp_last_sent_at = NOW\(\)/);
 a.match(otpConsume,/contact_credential_generation = \$3/);
 a.match(resetIssue,/contact_credential_generation = \$4/);
 a.match(source,/const matchedSmsTarget = wantsSms && canonicalPhone && canonicalPhone === verifiedPhone\s*\? recoveryContactRead\.verifiedSmsTarget\(pending\) : null/);
 a.match(source,/const smsTarget = recoveryContactRead\.encrypted\s*\? \(matchedSmsTarget && pending\.email_verified === true[\s\S]*?canonicalPhone : null\)\s*: matchedSmsTarget/);
 a.match(source,/phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM/);
 a.match(source,/WHERE id = \$3 AND contact_credential_generation = \$5\s+AND is_active IS TRUE AND deleted_at IS NULL\s+AND email_verified IS NOT TRUE/);
});
test('native restricted old writer and real controller exact SQL stale-contact races', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'contactcred-'))),data=path.join(root,'d'),socket=path.join(root,'s'), port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const env={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(prog,args,input)=>cp.execFileSync(path.join(bin,prog),args,{env,input,encoding:'utf8',timeout:60000,stdio:['pipe','pipe','pipe']});
 const args=['-X','-qAt','-v','ON_ERROR_STOP=1','-h',socket,'-p',String(port),'-U','fixture_admin','-d','postgres'];
 let started=false;const q=(sql)=>run('psql',[...args,'-c',sql]).trim();
 const prepared=(name,sql,vals)=>`PREPARE ${name} AS ${sql}; EXECUTE ${name}(${vals});`;
 const reset=(id,gen)=>prepared('r',resetIssue,`'new-reset',now()+interval '1 hour',${id},${gen}`);
 const issue=(id,gen)=>prepared('i',otpIssue,`'new-otp',now()+interval '10 min',${id},60000,${gen}`);
 const consume=(id,gen)=>prepared('c',otpConsume,`${id},'new-otp',${gen}`);
 const state=(id=1)=>q(`select contact_credential_generation,coalesce(otp_code,'-'),coalesce(reset_token,'-'),otp_attempts,otp_locked_until IS NOT NULL,otp_last_sent_at IS NOT NULL from users where id=${id}`);
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  q(`create table public.users(id int primary key,email text,phone text,email_encrypted text,phone_encrypted text,email_blind_index text,phone_blind_index text,phone_number text,phone_verified boolean,phone_verified_at timestamptz,is_active boolean,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,email_verified boolean,otp_code text,otp_expires_at timestamptz,reset_token text,reset_token_expires timestamptz,otp_attempts int,otp_locked_until timestamptz,otp_last_sent_at timestamptz,updated_at timestamptz);
  insert into users(id,email,phone,is_active,email_verified,otp_code,otp_expires_at,reset_token,reset_token_expires,otp_attempts,otp_locked_until,otp_last_sent_at) values(1,'old@example.invalid','+15559990000',true,true,'old-otp',now()+interval '10 min','old-reset',now()+interval '1 hour',2,now()+interval '1 hour',now()),(2,'fresh@example.invalid',null,true,false,null,null,null,null,0,null,null);`);
  q(migration);
  q('create role old_writer nologin; grant select,insert,update on users to old_writer');
  q("set role old_writer; insert into users(id,email,is_active,otp_code,reset_token,otp_attempts,contact_credential_generation) values(3,'insert-spoof@example.invalid',true,'initial-otp','initial-reset',1,999); insert into users(id,email,is_active,otp_code,reset_token,otp_attempts) values(4,'insert-default@example.invalid',true,'initial-otp','initial-reset',1)");
  a.equal(state(3),'0|initial-otp|initial-reset|1|f|f');
  a.equal(state(4),'0|initial-otp|initial-reset|1|f|f');
  a.equal(q("select has_function_privilege('old_writer','public.users_invalidate_contact_credentials()','EXECUTE')"),'f');
  q("set role old_writer; update users set email='new@example.invalid', contact_credential_generation=999,otp_attempts=0,otp_locked_until=null,otp_last_sent_at=null where id=1");
  a.equal(state(),'1|-|-|2|t|t');
  q("update users set updated_at=now(), contact_credential_generation=0 where id=1");a.equal(state(),'1|-|-|2|t|t');
  // Same-generation genuine issue works (unlocked fresh account); a second
  // request cannot claim the recently set cooldown before delivery.
  a.equal(q(issue(2,0)),'2');a.equal(q(issue(2,0)),'');a.equal(q(reset(2,0)),'2');
  // Real row-lock contention, not sequential mock: wait until a distinct
  // psql session takes transaction lock, then issue from stale generation.
  const holder=cp.spawn(path.join(bin,'psql'),args,{env,stdio:['pipe','pipe','pipe']});
  let out='';const exited=new Promise((resolve,reject)=>{holder.on('error',reject);holder.on('exit',code=>code===0?resolve():reject(Error('holder failed')));});
  holder.stdout.on('data',d=>out+=d);holder.stdin.write("BEGIN; UPDATE users SET email='changed@example.invalid' WHERE id=2; SELECT 'holder-ready';\n");
  for(let i=0;i<200&&!out.includes('holder-ready');i++)await new Promise(r=>setTimeout(r,10));
  a(out.includes('holder-ready'));
  const blocked=cp.spawn(path.join(bin,'psql'),[...args,'-c',reset(2,0)],{env,stdio:['ignore','pipe','pipe']});
  let blockedOut='',done=false;blocked.stdout.on('data',d=>blockedOut+=d);const donePromise=new Promise((res,rej)=>{blocked.on('error',rej);blocked.on('exit',c=>{done=true;c===0?res():rej(Error('claim failed'));});});
  let waiting=false;
  for(let i=0;i<100;i++){if(Number(q("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'PREPARE r%'"))>0){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}
  a.equal(waiting,true,'actual stale claim must wait on the separate writer transaction');a.equal(done,false);
  holder.stdin.end('COMMIT;\n');await exited;await donePromise;
  a.equal(blockedOut.trim(),'');a.equal(state(2),'1|-|-|0|f|t');
  a.equal(q(consume(2,0)),'');a.equal(q(issue(2,0)),'');
  q("update users set otp_last_sent_at=now()-interval '2 min' where id=2");
  a.equal(q(issue(2,1)),'2');a.equal(q(reset(2,1)),'2');a.equal(q(consume(2,1)),'2');
  a.equal(state(2),'1|-|new-reset|0|f|t');
  // Each representation and verified-phone binding invalidates old bearers,
  // even if an older writer changes only that representation.
  for(const change of ["phone='changed'","phone_number='confirmed'","phone_verified=true","phone_verified_at=now()","email_encrypted='changed'","phone_encrypted='changed'","email_blind_index='changed'","phone_blind_index='changed'","is_active=false","deleted_at=now()","pseudonymized_at=now()","deletion_finalized_at=now()"]){
   q("update users set otp_code='seed',reset_token='seed',otp_expires_at=now(),reset_token_expires=now() where id=2");
   const old=Number(state(2).split('|')[0]);q(`update users set ${change} where id=2`);a.equal(state(2).split('|').slice(0,3).join('|'),`${old+1}|-|-`);
  }
 }finally{if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});}
});
