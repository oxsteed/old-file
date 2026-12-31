'use strict';
// Actual controller endpoints + native disposable PG16; no preexisting DSN,
// no provider; both selected recovery and resend are the actual source literals.
jest.unmock('../utils/transaction');
jest.mock('../utils/redis',()=>null);
jest.mock('../services/auditLoggerService',()=>({...jest.requireActual('../services/auditLoggerService'),logSecurityEvent:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../growth/emit',()=>({emitDomainEvent:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/access/inviteAutoGrant',()=>({mintVerifiedInviteGrants:jest.fn().mockResolvedValue({feature:[],investor:[]})}));
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process');
const {mockQuery,resetMocks}=require('./setup');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring'),{userContactColumns}=require('../security/contactFields');
const {sendOTPEmail,sendPasswordResetEmail}=require('../utils/email'),{sendOTPSMS}=require('../utils/sms');
const {mintVerifiedInviteGrants}=require('../services/access/inviteAutoGrant');
const {Pool}=jest.requireActual('pg');
const express=require('express'),request=require('supertest'),revocation=require('../services/tokenRevocationService');
const binEnv=process.env.CONTACT_RECOVERY_NATIVE_PG_BIN||'';
const otp='123456',secret='synthetic-recovery-cohort-hmac-only';
const hashOtp=x=>crypto.createHmac('sha256',secret).update(x).digest('hex');
const generic={message:'If that email exists, a reset link has been sent.'};
const neutral={message:'OTP sent'};
const invalid={error:'Invalid or expired OTP'};
const env={ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'recoveryfixture'}));
function res(){const r={};r.status=jest.fn().mockReturnValue(r);r.json=jest.fn().mockReturnValue(r);return r;}
const req=body=>({body,headers:{},ip:'127.0.0.1'});
test('actual recovery and resend source selections true; aggregate and shared remain off',()=>{
 const declared=jest.requireActual('../security/userContactReadActivation');
 expect(declared.recoveryReads).toBe(true);expect(declared.verificationResendReads).toBe(true);expect(declared.encryptedReads).toBe(false);
 expect(declared.primarySessionReads).toBe(true);
 expect(require('../security/userContactRead').recoveryContactRead.encrypted).toBe(true);
 expect(require('../security/userContactRead').verificationResendContactRead.encrypted).toBe(true);
 expect(require('../security/userContactRead').userContactRead.encrypted).toBe(false);
});
const native=binEnv?describe:describe.skip;
native('strict OTP and password recovery native authenticated contact/race parity',()=>{
 let root,data,socket,port,real,auth,app,bin,started=false,prior;
 const sql=(q,p)=>real.query(q,p);
 function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',LC_ALL:'C',HOME:root},stdio:'pipe',timeout:30000});}
 beforeAll(async()=>{
  expect(process.getuid()).not.toBe(0);bin=fs.realpathSync(binEnv);expect(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'})).toMatch(/^postgres \(PostgreSQL\) 16\./);
  root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-recovery-cohort-')));data=path.join(root,'data');socket=path.join(root,'socket');fs.mkdirSync(socket,{mode:0o700});
  port=22000+process.pid%20000;
  run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
  const opts={host:socket,port,user:'fixture',database:'postgres',password:'',ssl:false,max:6,connectionTimeoutMillis:3000,statement_timeout:10000,lock_timeout:8000};
  const bootstrap=new Pool(opts);try{await bootstrap.query('CREATE DATABASE recovery_cohort_fixture');}finally{await bootstrap.end();}
  real=new Pool({...opts,database:'recovery_cohort_fixture'});
  const physical=(await sql("SELECT current_database() db,host(inet_server_addr()) addr,current_setting('data_directory') dir,current_setting('listen_addresses') listen")).rows[0];
  expect(physical).toEqual({db:'recovery_cohort_fixture',addr:null,dir:data,listen:''});
  await sql(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_blind_index text,phone_blind_index text,deleted_at timestamptz,is_active bool NOT NULL DEFAULT true,
     preferred_language text DEFAULT 'ht',phone_verified bool DEFAULT false,phone_number text,phone_verified_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,otp_code text,otp_expires_at timestamptz,otp_attempts int DEFAULT 0,
     otp_locked_until timestamptz,otp_last_sent_at timestamptz,email_verified bool DEFAULT false,role text DEFAULT 'customer',country text DEFAULT 'HT',membership_tier text DEFAULT 'starter',
     reset_token text,reset_token_expires timestamptz,updated_at timestamptz DEFAULT NOW(),password_hash text DEFAULT 'synthetic-old-password');CREATE TABLE sessions(user_id uuid,is_valid bool DEFAULT true,is_revoked bool DEFAULT false);CREATE UNIQUE INDEX uq_users_email_lower ON users(lower(email));`);
  await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
  await sql(fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8'));
  await sql(fs.readFileSync(path.join(__dirname,'../migrations/643_user_passkeys.sql'),'utf8'));
  await sql(fs.readFileSync(path.join(__dirname,'../migrations/410_admin_passkeys.sql'),'utf8'));
  prior=Object.fromEntries([...Object.keys(env),'OTP_HMAC_SECRET'].map(k=>[k,process.env[k]]));Object.assign(process.env,env,{OTP_HMAC_SECRET:secret});
  auth=require('../controllers/authController');
  app=express();app.use(express.json());app.use('/api/auth',require('../routes/auth'));app.use(require('../middleware/errorHandler').errorHandler);
 },30000);
 afterAll(async()=>{
  if(prior)for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
  if(real)await real.end();if(started||(data&&fs.existsSync(path.join(data,'postmaster.pid'))))try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch(_){}if(root)fs.rmSync(root,{recursive:true,force:true});
 });
 beforeEach(async()=>{
  resetMocks();await sql('TRUNCATE users,sessions,user_passkeys,user_passkey_challenges,admin_passkeys,admin_passkey_challenges');revocation.revokeAllUserTokens.mockClear();
  mockQuery.mockImplementation(sql);
  require('pg').Pool.mockConnect.mockImplementation(()=>real.connect());
  for(const f of [sendOTPEmail,sendOTPSMS,sendPasswordResetEmail,mintVerifiedInviteGrants])f.mockClear();
  sendOTPEmail.mockResolvedValue({success:true});sendOTPSMS.mockResolvedValue({success:true});sendPasswordResetEmail.mockResolvedValue({success:true});
 });
 async function seed({deleted=false,active=true,corrupt=false,verifiedPhone=true,verifiedEmail=false,phone='+15550102222'}={}){
  const id=crypto.randomUUID(),email='recovery-'+id+'@example.invalid',x=userContactColumns(id,{email,phone},env),decoy='legacy-'+id+'@example.invalid';
  await sql(`INSERT INTO users(id,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index,deleted_at,is_active,phone_number,phone_verified,otp_code,otp_expires_at,reset_token,reset_token_expires,email_verified)
    VALUES($1,$2,'+15559990000',$3,$4,$5,$6,CASE WHEN $7 THEN NOW() ELSE NULL END,$8,$9,$10,$11,NOW()+interval '15 minutes','synthetic-existing-token',NOW()+interval '15 minutes',$12)`,
    [id,decoy,corrupt?'invalid':x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index,deleted,active,phone,verifiedPhone,hashOtp(otp),verifiedEmail]);
  return {id,email,phone,decoy,x};
 }
 async function read(u){return (await sql('SELECT otp_code,otp_attempts,otp_last_sent_at,email_verified,reset_token,contact_credential_generation FROM users WHERE id=$1',[u.id])).rows[0];}
 function assertStrictLookup(u){const [q,args]=mockQuery.mock.calls[0];expect(q).toContain('email_blind_index = $1');expect(q).not.toMatch(/\bemail\s*=|\bphone\s*[,=]/i);expect(args).toEqual([u.x.email_blind_index]);}
 async function concurrentChange(u,kind,call){
  const c=await real.connect();let p;
  try{
   await c.query('BEGIN');const pid=(await c.query('SELECT pg_backend_pid() pid')).rows[0].pid;
   if(kind==='email'){
    const next=userContactColumns(u.id,{email:'replacement-'+u.id+'@example.invalid',phone:u.phone},env);
    await c.query('UPDATE users SET email=$1,email_encrypted=$2,email_blind_index=$3 WHERE id=$4',[next.email,next.email_encrypted,next.email_blind_index,u.id]);
   }else if(kind==='email-cipher')await c.query("UPDATE users SET email_encrypted='corrupt-concurrent' WHERE id=$1",[u.id]);
   else if(kind==='phone'){
    const next=userContactColumns(u.id,{email:u.email,phone:'+15550103333'},env);
    await c.query('UPDATE users SET phone=$1,phone_encrypted=$2,phone_blind_index=$3,phone_number=$1 WHERE id=$4',[next.phone,next.phone_encrypted,next.phone_blind_index,u.id]);
   }else if(kind==='verification')await c.query('UPDATE users SET phone_verified=false WHERE id=$1',[u.id]);
   else await c.query('UPDATE users SET is_active=false WHERE id=$1',[u.id]);
   p=call();let blocked=false;const deadline=Date.now()+5000;
   while(Date.now()<deadline&&!blocked){blocked=(await sql('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))) blocked',[pid])).rows[0].blocked;if(!blocked)await new Promise(r=>setTimeout(r,20));}
   expect(blocked).toBe(true);await c.query('COMMIT');await p;
  }finally{await c.query('ROLLBACK').catch(()=>{});c.release();if(p)await p;}
 }
 test('email OTP and reset issue only authenticated canonical destination, never poisoned plaintext',async()=>{
  const u=await seed();let r=res();await auth.requestOTP(req({email:u.email.toUpperCase()}),r);assertStrictLookup(u);expect(r.json).toHaveBeenCalledWith(neutral);
  expect(sendOTPEmail).toHaveBeenCalledWith(u.email,expect.stringMatching(/^\d{6}$/),'ht');expect(sendOTPSMS).not.toHaveBeenCalled();expect((await read(u)).otp_code).not.toBe(hashOtp(otp));
  mockQuery.mockClear();r=res();await auth.forgotPassword(req({email:u.email}),r);assertStrictLookup(u);expect(r.json).toHaveBeenCalledWith(generic);expect(sendPasswordResetEmail).toHaveBeenCalledWith(u.email,expect.stringContaining('/reset-password/'),'ht');expect((await read(u)).reset_token).not.toBe('synthetic-existing-token');
 });
 test('SMS uses verified encrypted canonical number, ignores caller-supplied and poisoned legacy phone',async()=>{
  const u=await seed({verifiedEmail:true}),r=res();await auth.requestOTP(req({email:u.email,channel:'sms',phone:'+15559997777'}),r);assertStrictLookup(u);expect(sendOTPSMS).toHaveBeenCalledWith(u.phone,expect.stringMatching(/^\d{6}$/));expect(sendOTPEmail).not.toHaveBeenCalled();
 });
 test('valid code verified and invite grant bound to exact decrypted email; replay denied',async()=>{
  const u=await seed(),r=res();await auth.verifyOTP(req({email:u.email,otp}),r);assertStrictLookup(u);expect(r.json).toHaveBeenCalledWith({message:'Email verified'});expect((await read(u)).email_verified).toBe(true);expect(mintVerifiedInviteGrants).toHaveBeenCalledWith(expect.anything(),{userId:u.id,email:u.email});
  const replay=res();await auth.verifyOTP(req({email:u.email,otp}),replay);expect(replay.status).toHaveBeenCalledWith(400);expect(mintVerifiedInviteGrants).toHaveBeenCalledTimes(1);
 });
 test('wrong/legacy-only/corrupt/inactive/deleted contacts never issue or verify',async()=>{
  const good=await seed(),bad=await seed({corrupt:true}),inactive=await seed({active:false}),deleted=await seed({deleted:true});
  for(const email of [good.decoy,bad.email,inactive.email,deleted.email,'missing@example.invalid']){
   let r=res();await auth.requestOTP(req({email}),r);expect(r.json).toHaveBeenCalledWith(neutral);
   r=res();await auth.forgotPassword(req({email}),r);expect(r.json).toHaveBeenCalledWith(generic);
   r=res();await auth.verifyOTP(req({email,otp}),r);expect(r.status).toHaveBeenCalledWith(400);expect(r.json).toHaveBeenCalledWith(invalid);
  }
  for(const f of [sendOTPEmail,sendOTPSMS,sendPasswordResetEmail,mintVerifiedInviteGrants])expect(f).not.toHaveBeenCalled();
  for(const u of [good,bad,inactive,deleted])expect(await read(u)).toMatchObject({otp_code:hashOtp(otp),email_verified:false,reset_token:'synthetic-existing-token'});
 });
 for(const [kind,action] of [['email','otp'],['email-cipher','otp'],['phone','sms'],['verification','sms'],['email','reset'],['email-cipher','reset'],['email','verify'],['email','attempt'],['inactive','reset']])test('real concurrent '+kind+' change defeats '+action+' claim',async()=>{
  const u=await seed({verifiedEmail:action==='sms'}),before=await read(u),r=res(),body={email:u.email,otp:action==='attempt'?'000000':otp,...(action==='sms'?{channel:'sms'}:{})};
  await concurrentChange(u,kind,()=>action==='reset'?auth.forgotPassword(req(body),r):['verify','attempt'].includes(action)?auth.verifyOTP(req(body),r):auth.requestOTP(req(body),r));
  expect(await read(u)).toEqual({...before,otp_code:null,reset_token:null,contact_credential_generation:String(BigInt(before.contact_credential_generation)+1n)});for(const f of [sendOTPEmail,sendOTPSMS,sendPasswordResetEmail,mintVerifiedInviteGrants])expect(f).not.toHaveBeenCalled();
  if(action==='reset')expect(r.json).toHaveBeenCalledWith(generic);else if(['verify','attempt'].includes(action)){expect(r.status).toHaveBeenCalledWith(400);expect(r.json).toHaveBeenCalledWith(invalid);}else expect(r.json).toHaveBeenCalledWith(neutral);
 },15000);
 test('mounted exact strict recovery routes use native SQL, no SMS-to-new-email proof, one-time OTP grant',async()=>{
  const u=await seed();const issued=await request(app).post('/api/auth/otp/request').send({email:u.email,channel:'sms',phone:'+15559997777'});
  expect(issued.status).toBe(200);expect(issued.body).toEqual(neutral);expect(sendOTPSMS).not.toHaveBeenCalled();expect(sendOTPEmail).toHaveBeenCalledWith(u.email,expect.stringMatching(/^\d{6}$/),'ht');
  const code=sendOTPEmail.mock.calls[0][1],verified=await request(app).post('/api/auth/verify-otp').send({email:u.email,otp:code});
  expect(verified.status).toBe(200);expect(verified.body).toEqual({message:'Email verified'});expect(mintVerifiedInviteGrants).toHaveBeenCalledWith(expect.anything(),{userId:u.id,email:u.email});
  expect((await request(app).post('/api/auth/otp/verify').send({email:u.email,otp:code})).status).toBe(400);expect(mintVerifiedInviteGrants).toHaveBeenCalledTimes(1);
 });
 test('mounted verified international SMS only to enrolled current alias and consumes once',async()=>{
  const u=await seed({verifiedEmail:true,phone:'+509 1234 5678'});
  const issued=await request(app).post('/api/auth/request-otp').send({email:u.email,channel:'sms',phone:'+15559997777'});
  expect(issued.status).toBe(200);expect(issued.body).toEqual(neutral);
  expect(sendOTPSMS).toHaveBeenCalledWith('+50912345678',expect.stringMatching(/^\d{6}$/));
  expect(sendOTPEmail).not.toHaveBeenCalled();
  const check=mockQuery.mock.calls.find(([q])=>q.includes('FOR SHARE')&&q.includes('phone_number IS NOT DISTINCT FROM'));
  expect(check[1][8]).toBe(u.phone);
  const code=sendOTPSMS.mock.calls[0][1];
  const consume=()=>request(app).post('/api/auth/otp/verify').send({email:u.email,otp:code});
  expect((await consume()).status).toBe(200);expect((await read(u)).otp_code).toBeNull();
  expect((await consume()).status).toBe(400);
 });
 test('mounted actual limiter shares trimmed/casefolded identity budget; issued reset redeems actual native session/passkey rows once',async()=>{
  const u=await seed();
  await sql('INSERT INTO sessions(user_id) VALUES($1)',[u.id]);
  for(const table of ['user_passkeys','admin_passkeys'])await sql(`INSERT INTO ${table}(user_id,credential_id,public_key) VALUES($1,$2,$3)`,[u.id,'fixture-'+table,Buffer.from([1,2,3])]);
  for(const email of [u.email,' '+u.email.toUpperCase(),u.email+'  ']){
   const r=await request(app).post('/api/auth/forgot-password').send({email});expect(r.status).toBe(200);expect(r.body).toEqual(generic);
  }
  const blocked=await request(app).post('/api/auth/forgot-password').send({email:'  '+u.email.toUpperCase()+' '});expect(blocked.status).toBe(429);expect(sendPasswordResetEmail).toHaveBeenCalledTimes(3);
  const latest=sendPasswordResetEmail.mock.calls.at(-1)[1].split('/').at(-1),r=await request(app).post('/api/auth/reset-password').send({token:latest,password:'NewPass123!'});
  expect(r.status).toBe(200);expect(r.body).toEqual({message:'Password reset successful.'});expect(revocation.revokeAllUserTokens).toHaveBeenCalledWith(u.id);
  expect((await sql('SELECT is_valid,is_revoked FROM sessions WHERE user_id=$1',[u.id])).rows).toEqual([{is_valid:false,is_revoked:true}]);
  for(const table of ['user_passkeys','admin_passkeys'])expect((await sql(`SELECT revoked_at IS NOT NULL revoked FROM ${table} WHERE user_id=$1`,[u.id])).rows[0].revoked).toBe(true);
  expect((await request(app).post('/api/auth/reset-password').send({token:latest,password:'NewPass123!'})).status).toBe(400);expect(revocation.revokeAllUserTokens).toHaveBeenCalledTimes(1);
 },15000);

 test('mounted postclaim contact change suppresses email, verified SMS and reset; legacy aliases still neutral',async()=>{
  for(const [route,kind] of [['/request-otp','email'],['/otp/request','sms'],['/forgot-password','reset']]){
   const u=await seed({verifiedEmail:kind==='sms'});
   let changed=false;
   mockQuery.mockImplementation(async(q,args)=>{
    const result=await sql(q,args);
    if(!changed&&/UPDATE users\s+SET (?:otp_code|reset_token)/.test(q)&&args?.includes(u.id)&&result.rows.length===1){
     changed=true;await sql('UPDATE users SET phone_verified=false WHERE id=$1',[u.id]);
    }
    return result;
   });
   const r=await request(app).post('/api/auth'+route).send({email:u.email,...(kind==='sms'?{channel:'sms',phone:'+15559997777'}:{})});
   expect(changed).toBe(true);expect(r.status).toBe(200);expect(r.body).toEqual(kind==='reset'?generic:neutral);
   expect((await read(u)).otp_code).toBeNull();expect((await read(u)).reset_token).toBeNull();
   expect(mockQuery.mock.calls.some(([q])=>q.includes('FOR SHARE')&&q.includes('contact_credential_generation = $2'))).toBe(true);
  }
  for(const f of [sendOTPEmail,sendOTPSMS,sendPasswordResetEmail])expect(f).not.toHaveBeenCalled();
 });
 test('mounted provider exceptions never distinguish existing account; malformed reset email remains a validation error',async()=>{
  const u=await seed(),v=await seed();
  sendOTPEmail.mockRejectedValueOnce(new Error('synthetic transport error'));
  sendPasswordResetEmail.mockRejectedValueOnce(new Error('synthetic transport error'));
  for(const [path,user,message] of [['/otp/request',u,neutral],['/forgot-password',v,generic]]){
   const r=await request(app).post('/api/auth'+path).send({email:user.email});
   expect(r.status).toBe(200);expect(r.body).toEqual(message);
  }
  const invalidReset=await request(app).post('/api/auth/forgot-password').send({email:['valid@example.invalid']});
  expect(invalidReset.status).toBe(400);expect(invalidReset.body.error).toBe('validation_failed');
 });

});
