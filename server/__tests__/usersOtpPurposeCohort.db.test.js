'use strict';
// Actual migrated disposable database, actual mounted routes/auth/limiter,
// synthetic providers. Only this test's independent source literal differs.
jest.unmock('pg');
jest.unmock('../utils/transaction');
jest.mock('../utils/redis',()=>null);
jest.mock('../security/usersOtpPurpose',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../security/usersOtpPurpose.js'),'utf8');
 if(source.split('const ENABLED=false;').length!==2)throw Error('purpose source literal changed');
 const module={exports:{}};
 vm.runInNewContext(source.replace('const ENABLED=false;','const ENABLED=true;'),{module,exports:module.exports,require(name){
  if(name==='node:crypto')return require('node:crypto');
  if(name==='../practice/runtime')return jest.requireActual('../practice/runtime');
  throw Error('Unexpected users OTP purpose fixture dependency');
 }});
 return module.exports;
});
const crypto=require('node:crypto'),express=require('express'),request=require('supertest'),jwt=require('jsonwebtoken');
const {disposableDatabaseOptIn,assertMigratedSchema}=require('./helpers/statementTestDatabase');
const url=disposableDatabaseOptIn('VERIFICATION_RESEND_TEST_DATABASE_URL');
const exact='postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test?sslmode=disable';
if(url&&url!==exact)throw Error('Users OTP purpose proof requires exact disposable CI database');
const native=url?describe:describe.skip;
test('users OTP purpose stays actual default OFF outside the isolated route proof',()=>{
 expect(jest.requireActual('../security/usersOtpPurpose').enabled()).toBe(false);
 expect(require('../security/usersOtpPurpose').enabled()).toBe(true);
 expect(jest.requireActual('../security/userContactReadActivation')).toMatchObject({recoveryReads:true,verificationResendReads:true,encryptedReads:false,sharedAuthReads:false});
});
native('actual mounted users OTP purpose and issuer/consumer matrix',()=>{
 let pool,app,sendOTPEmail,sendOTPSMS,prior,admin,ip=1;
 const keys={ENCRYPTION_KEY:'81'.repeat(32),OXSTEED_KEK:'82'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'83'.repeat(32),OTP_HMAC_SECRET:'synthetic-users-otp-purpose-mounted'};
 const query=(q,a)=>pool.query(q,a);
 beforeAll(async()=>{
  expect(process.env.NODE_ENV).toBe('test');
  keys.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:keys.OXSTEED_KEK,oldEncryptionKeyHex:keys.ENCRYPTION_KEY,version:'otppurposefixture'}));
  prior=Object.fromEntries([...Object.keys(keys),'DATABASE_URL'].map(k=>[k,process.env[k]]));Object.assign(process.env,keys,{DATABASE_URL:url});
  pool=require('../db');expect((await query('SELECT current_database() db')).rows[0]).toEqual({db:'credit_statement_test'});await assertMigratedSchema(pool);
  sendOTPEmail=require('../utils/email').sendOTPEmail;sendOTPSMS=require('../utils/sms').sendOTPSMS;
  expect(jest.isMockFunction(sendOTPEmail)).toBe(true);expect(jest.isMockFunction(sendOTPSMS)).toBe(true);
  app=express();app.set('trust proxy',1);app.use(express.json());app.use('/api/auth',require('../routes/auth'));app.use('/api/admin',require('../routes/admin'));app.use(require('../middleware/errorHandler').errorHandler);
  admin=await seed({role:'super_admin',verified:true});
 },60000);
 afterAll(async()=>{if(pool)await pool.end();if(prior)for(const [k,v]of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 beforeEach(()=>{sendOTPEmail.mockReset().mockResolvedValue({success:true});sendOTPSMS.mockReset().mockResolvedValue({success:true});});
 function token(u,extra={}){return jwt.sign({typ:'access',sid:crypto.randomUUID(),id:u.id,role:u.role,...extra},process.env.JWT_SECRET,{algorithm:'HS256',expiresIn:'15m'});}
 function call(path,body,u,extra={}){
  let q=request(app).post('/api/auth'+path).set('X-Forwarded-For',`127.0.1.${++ip}`);
  if(u)q=q.set('Authorization','Bearer '+token(u,extra));
  return q.send(body);
 }
 async function seed({role='customer',verified=false,internal=false}={}){
  const id=crypto.randomUUID(),email=`otp-purpose-${id}@${internal?'oxsteed.internal':'example.invalid'}`,decoy=`legacy-${email}`,phone='+15550102222';
  const c=require('../security/contactFields').userContactColumns(id,{email,phone},keys);
  await query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,totp_enabled,preferred_language,
   default_mode,country,phone,phone_number,phone_verified,phone_verified_at,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
   VALUES($1,$2,'synthetic-unusable','Purpose','Fixture',$3,$4,TRUE,TRUE,'ht','customer','US','+19999999999',$5,TRUE,NOW(),$6,$7,$8,$9)`,
   [id,decoy,role,verified,phone,c.email_encrypted,c.email_blind_index,c.phone_encrypted,c.phone_blind_index]);
  return{id,email,decoy,role,phone};
 }
 const credential=async u=>(await query('SELECT otp_code,otp_attempts,otp_last_sent_at,email_verified,contact_credential_generation FROM users WHERE id=$1',[u.id])).rows[0];
 async function invite(u){return(await query("INSERT INTO platform_feature_invites(feature_key,email,user_id,code_hash,expires_at) VALUES('templates',$1,$2,$3,NOW()+interval '15 minutes') RETURNING id",[u.email,u.id,crypto.randomUUID()])).rows[0].id;}
 const inviteState=async id=>(await query('SELECT status,redeemed_by FROM platform_feature_invites WHERE id=$1',[id])).rows[0];
 test('main signed typed request denies unsigned, wrong owner, unknown purpose, typed SMS and internal access; no foreign delivery',async()=>{
  const a=await seed(),b=await seed();
  expect((await call('/otp/request',{email:a.email,type:'email_verification'})).status).toBe(401);
  const expired=jwt.sign({typ:'access',sid:crypto.randomUUID(),id:a.id,role:a.role},process.env.JWT_SECRET,{algorithm:'HS256',expiresIn:-1});
  expect((await request(app).post('/api/auth/otp/request').set('Authorization','Bearer '+expired).send({email:a.email,type:'email_verification'})).status).toBe(401);
  // Actual authenticate prefers the valid ordinary cookie over an unrelated
  // ordinary bearer. The typed actor is the cookie owner, not the body.
  const shadow=await request(app).post('/api/auth/otp/request')
   .set('Cookie','oxsteed_access='+encodeURIComponent(token(a))).set('Authorization','Bearer '+token(b))
   .send({email:b.email,type:'email_verification'});
  expect(shadow.status).toBe(200);expect(shadow.body).toEqual({message:'OTP sent'});

  for(const [body,actor] of [[{email:a.email,type:'email_verification'},b],[{email:a.email,channel:'sms',type:'email_verification'},a],[{email:a.email,phone:'+15550999999',type:'email_verification'},a],[{email:a.email,type:'login'},a],[{email:a.email},null]]){
   const r=await call('/otp/request',body,actor);expect(r.status).toBe(200);expect(r.body).toEqual({message:'OTP sent'});
  }
  expect((await call('/otp/request',{email:a.email,type:'email_verification'},a,{internalAccessRoute:'fixture',internalAccessId:crypto.randomUUID()})).status).toBe(403);
  expect(sendOTPEmail).not.toHaveBeenCalled();expect(sendOTPSMS).not.toHaveBeenCalled();expect((await credential(a)).otp_code).toBeNull();
 });
 test.each(['request','signed','staff'])('actual %s email issuer selected purpose, typed signed consumer once across aliases, real invite grant',async(issuer)=>{
  const u=await seed();const id=await invite(u);let result;
  if(issuer==='request')result=await call('/otp/request',{email:u.email,type:'email_verification'},u);
  else if(issuer==='signed')result=await call('/resend-verification',{},u);
  else result=await request(app).post(`/api/admin/users/${u.id}/workspace/playbooks/verification_help/run`).set('Authorization','Bearer '+token(admin)).set('Idempotency-Key',crypto.randomUUID()).send({confirm:true});
  expect(result.status).toBe(issuer==='staff'?201:200);
  expect(sendOTPEmail).toHaveBeenCalledTimes(1);expect(sendOTPEmail).toHaveBeenCalledWith(u.email,expect.stringMatching(/^\d{6}$/),'ht');
  expect((await credential(u)).otp_code).toMatch(/^ev1\.e\.[0-9a-f]{64}$/);
  const code=sendOTPEmail.mock.calls[0][1];
  expect((await call('/verify-otp',{email:u.email,otp:code})).status).toBe(400);
  expect((await call('/otp/verify',{email:u.email,otp:code,type:'email_verification'})).status).toBe(401);
  const other=await seed();expect((await call('/otp/verify',{email:u.email,otp:code,type:'email_verification'},other)).status).toBe(400);
  const consume=path=>call(path,{email:u.email,otp:code,type:'email_verification'},u);
  const outcomes=await Promise.all([consume('/otp/verify'),consume('/verify-otp')]);
  expect(outcomes.map(x=>x.status).sort()).toEqual([200,400]);
  expect((await credential(u)).email_verified).toBe(true);expect((await credential(u)).otp_code).toBeNull();
  expect(await inviteState(id)).toEqual({status:'redeemed',redeemed_by:u.id});
  expect((await query("SELECT count(*)::int n FROM platform_feature_grants WHERE user_id=$1 AND source='invite' AND source_id=$2",[u.id,id])).rows[0].n).toBe(1);
 });
 test.each(['sms','email'])('actual untyped verified %s challenge remains distinct: no email grant or typed consumer',async channel=>{
  const u=await seed({verified:true}),id=await invite(u);
  const sent=await call('/request-otp',{email:u.email,channel,...(channel==='sms'?{phone:'+15559997777'}:{})});
  expect(sent.status).toBe(200);
  if(channel==='sms'){expect(sendOTPSMS).toHaveBeenCalledWith(u.phone,expect.stringMatching(/^\d{6}$/));expect(sendOTPEmail).not.toHaveBeenCalled();}
  else{expect(sendOTPEmail).toHaveBeenCalledWith(u.email,expect.stringMatching(/^\d{6}$/),'ht');expect(sendOTPSMS).not.toHaveBeenCalled();}
  expect((await credential(u)).otp_code).toMatch(channel==='sms'?/^vc1\.s\.[0-9a-f]{64}$/:/^vc1\.e\.[0-9a-f]{64}$/);
  const code=(channel==='sms'?sendOTPSMS:sendOTPEmail).mock.calls[0][1];expect((await call('/otp/verify',{email:u.email,otp:code,type:'email_verification'},u)).status).toBe(400);
  const done=await call('/verify-otp',{email:u.email,otp:code});expect(done.status).toBe(200);expect(done.body).toEqual({message:'OTP verified'});
  expect((await call('/otp/verify',{email:u.email,otp:code})).status).toBe(400);
  expect(await inviteState(id)).toEqual({status:'sent',redeemed_by:null});
  expect((await query("SELECT count(*)::int n FROM platform_feature_grants WHERE user_id=$1 AND source='invite' AND source_id=$2",[u.id,id])).rows[0].n).toBe(0);
 });
 test('current generation/eligibility changes suppress provider or consumption; old hash and owner transplant cannot verify',async()=>{
  const u=await seed(),v=await seed();
  await query('UPDATE users SET otp_code=$2,otp_expires_at=NOW()+interval \'5 minutes\' WHERE id=$1',[u.id,crypto.createHmac('sha256',keys.OTP_HMAC_SECRET).update('123456').digest('hex')]);
  const old=await call('/otp/verify',{email:u.email,otp:'123456',type:'email_verification'},u);expect(old.status).toBe(400);expect((await credential(u)).otp_attempts).toBe(0);
  const sent=await call('/request-otp',{email:u.email,type:'email_verification'},u);expect(sent.status).toBe(200);const code=sendOTPEmail.mock.calls[0][1],stored=(await credential(u)).otp_code;
  await query('UPDATE users SET otp_code=$2,otp_expires_at=NOW()+interval \'5 minutes\' WHERE id=$1',[v.id,stored]);
  expect((await call('/otp/verify',{email:v.email,otp:code,type:'email_verification'},v)).status).toBe(400);
  await query('UPDATE users SET phone_verified=FALSE WHERE id=$1',[u.id]);
  expect((await call('/verify-otp',{email:u.email,otp:code,type:'email_verification'},u)).status).toBe(400);expect((await credential(u)).otp_code).toBeNull();
  const drift=await seed(),nativeQuery=pool.query.bind(pool);sendOTPEmail.mockClear();let changed=false;
  const spy=jest.spyOn(pool,'query').mockImplementation(async(q,params)=>{
   const result=await nativeQuery(q,params);
   if(!changed&&typeof q==='string'&&/UPDATE users\s+SET otp_code/.test(q)&&params?.includes(drift.id)&&result.rows.length===1){changed=true;await nativeQuery('UPDATE users SET is_restricted=TRUE WHERE id=$1',[drift.id]);}
   return result;
  });
  try{expect((await call('/otp/request',{email:drift.email,type:'email_verification'},drift)).body).toEqual({message:'OTP sent'});expect(changed).toBe(true);expect(sendOTPEmail).not.toHaveBeenCalled();}finally{spy.mockRestore();}
 });
});
