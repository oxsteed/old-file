'use strict';
// Full actual Express routes/auth and migrated disposable PostgreSQL.
// Strict routes select the real source literals. The mobile rollback case
// explicitly selects OFF only after strict mounted read/write proof.
let mockMobileStrict=true;
jest.mock('../security/mobileProfileContactCohort',()=>{
 const actual=jest.requireActual('../security/mobileProfileContactCohort');
 return {...actual,enabled:()=>mockMobileStrict&&actual.enabled()};
});
jest.unmock('pg');
const {disposableDatabaseOptIn,isDisposableDatabase}=require('./helpers/statementTestDatabase');
const url=disposableDatabaseOptIn('STATEMENT_TEST_DATABASE_URL');
const canRun=isDisposableDatabase(url);
if(canRun)process.env.DATABASE_URL=url;
const express=require('express'),request=require('supertest'),crypto=require('crypto');
const {fixtureContactParams}=require('./helpers/canonicalFixtureContact');
const {generateTokens,parseAuthIdentity}=require('../middleware/auth');
jest.setTimeout(60000);
test('exact self profile write and mobile literals are selected; broader contact gates remain unchanged',()=>{
 expect(jest.requireActual('../security/userContactReadActivation')).toMatchObject({selfProfileContactWrites:true,primarySessionReads:true,encryptedReads:false,sharedAuthReads:false,recoveryReads:true,verificationResendReads:true,userPasskeyChallengeBinding:false,userPasskeyPostVerifyCommit:false});
 expect(require('../security/userContactRead').selfProfileContactRead.encrypted).toBe(true);
 expect(jest.requireActual('../security/mobileProfileContactCohort').enabled()).toBe(true);
 expect(jest.requireActual('../security/usersOtpPurpose').enabled()).toBe(false);
});
(canRun?describe:describe.skip)('actual self profile write aliases on disposable DB',()=>{
 let pool,app;
 const phone='+15550101111';
 async function seed(){
  const id=crypto.randomUUID(),email=`${id}@example.invalid`,legacy=`legacy-${id}@example.invalid`;
  await pool.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,default_mode,country,
      phone,phone_number,phone_verified,phone_verified_at,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
    VALUES($1,$2,'synthetic-unusable','Self','Fixture','customer',TRUE,TRUE,'customer','US',
      '+19999999999',$3,TRUE,NOW(),$4,$5,$6,$7)`,
   [id,legacy,phone,...fixtureContactParams(id,email,phone)]);
  return {id,email,legacy,role:'customer'};
 }
 const invoke=(actor,path,method,body)=>{const req=request(app)[method](path).set('Authorization','Bearer '+generateTokens(actor).accessToken);return body===undefined?req:req.send(body);};
 beforeAll(()=>{
  pool=require('../db');app=express();app.use(express.json());app.use(parseAuthIdentity);
  app.use('/api/auth',require('../routes/auth'));app.use('/api/users',require('../routes/users'));app.use('/api/mobile',require('../routes/mobile'));
  app.use(require('../middleware/errorHandler').errorHandler);
 });
 afterAll(async()=>{if(pool)await pool.end();});
 test.each([['/api/auth/profile','put'],['/api/auth/me','patch'],['/api/users/me','patch']])('actual %s preserves canonical current pair and resets verified phone on real change',async(path,method)=>{
  const actor=await seed(),changed='+15550102222';
  const result=await invoke(actor,path,method,{phone:changed,bio:'fixture'});
  expect(result.status).toBe(200);expect(result.body.user).toMatchObject({id:actor.id,email:actor.email,phone:changed,bio:'fixture'});
  expect(result.body.user).not.toHaveProperty('profile_generation');expect(result.body.user).not.toHaveProperty('phone_encrypted');
  const {rows:[row]}=await pool.query('SELECT phone,phone_number,phone_verified,phone_verified_at,contact_credential_generation FROM users WHERE id=$1',[actor.id]);
  expect(row).toEqual({phone:changed,phone_number:phone,phone_verified:false,phone_verified_at:null,contact_credential_generation:'1'});
 });
 test('actual mobile GET/PATCH canonical pair, verification reset and literal-OFF rollback proof',async()=>{
  const actor=await seed(),changed='+15550102222';
  const read=await invoke(actor,'/api/mobile/profile','get');
  expect(read.status).toBe(200);expect(read.body.data.profile).toMatchObject({id:actor.id,email:actor.email,phone});
  const write=await invoke(actor,'/api/mobile/profile','patch',{phone:changed,preferredLanguage:'fr'});
  expect(write.status).toBe(200);expect(write.body.data.profile).toMatchObject({id:actor.id,email:actor.email,phone:changed,preferences:{language:'fr'}});
  expect(write.body.data.profile).not.toHaveProperty('phone_encrypted');
  const {rows:[row]}=await pool.query('SELECT phone,phone_number,phone_verified,phone_verified_at,contact_credential_generation FROM users WHERE id=$1',[actor.id]);
  expect(row).toEqual({phone:changed,phone_number:phone,phone_verified:false,phone_verified_at:null,contact_credential_generation:'1'});
  const old=await seed();
  try {
   mockMobileStrict=false;
   const result=await invoke(old,'/api/mobile/profile','get');
   expect(result.status).toBe(200);expect(result.body.data.profile).toMatchObject({id:old.id,email:old.legacy,phone:'+19999999999'});
  }finally{mockMobileStrict=true;}
 });
 test('actual mobile GET/PATCH deny corrupted current tuple and restricted actor, no contact disclosure or mutation',async()=>{
  const actor=await seed(),pair=fixtureContactParams(actor.id,actor.email,phone),wrongIndex=(pair[3][0]==='0'?'1':'0')+pair[3].slice(1);
  try {
   await pool.query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[actor.id,wrongIndex]);
   for(const [method,body] of [['get',undefined],['patch',{phone:'+15550102222'}]]){
    const denied=await invoke(actor,'/api/mobile/profile',method,body);
    expect(denied.status).toBe(500);expect(denied.body.data?.profile).toBeUndefined();
   }
  }finally{await pool.query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[actor.id,pair[3]]);}
  await pool.query('UPDATE users SET is_restricted=TRUE WHERE id=$1',[actor.id]);
  const contactSnapshot=async()=>(await pool.query(
   'SELECT email,phone,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,phone_number,phone_verified,phone_verified_at,contact_credential_generation FROM users WHERE id=$1',
   [actor.id])).rows[0];
  const before=await contactSnapshot();
  for(const method of ['get','patch']){
   const denied=await invoke(actor,'/api/mobile/profile',method,method==='patch'?{phone:'+15550102222'}:undefined);
   // The mounted non-auth mobile route deliberately stops a restricted
   // account in authenticate before the profile controller. The native
   // controller proof separately covers a restriction after admission (409).
   expect(denied.status).toBe(403);
   expect(denied.body).toEqual({error:'Your account is restricted.',code:'ACCOUNT_RESTRICTED',restrictionReason:null});
   expect(denied.body.data?.profile).toBeUndefined();
   expect(denied.body).not.toHaveProperty('user');
   expect(await contactSnapshot()).toEqual(before);
  }
  expect(before).toMatchObject({phone:'+19999999999',phone_number:phone,phone_verified:true});
 });
 test('actual internal-access credentials never gain profile mutation or mobile contact disclosure',async()=>{
  const actor=await seed();
  const snapshot=async()=>(await pool.query('SELECT phone,phone_number,phone_verified,phone_verified_at,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,contact_credential_generation FROM users WHERE id=$1',[actor.id])).rows[0];
  const before=await snapshot();
  const bearer=generateTokens(actor,{internalAccessId:crypto.randomUUID(),internalAccessRoute:'fixture'}).accessToken;
  for(const [method,path] of [['put','/api/auth/profile'],['patch','/api/auth/me'],['patch','/api/users/me'],['get','/api/mobile/profile'],['patch','/api/mobile/profile']]){
   let q=request(app)[method](path).set('Authorization','Bearer '+bearer);
   if(method!=='get')q=q.send({phone:'+15550102222'});
   const outcome=await q;
   expect(outcome.status).toBe(403);
   expect(outcome.body.data?.profile).toBeUndefined();
   expect(outcome.body.user).toBeUndefined();
   expect(await snapshot()).toEqual(before);
  }
 });
 test('actual auth profile rejects corrupted current contact and restricted write, leaving existing phone untouched',async()=>{
  const actor=await seed();
  const pair=fixtureContactParams(actor.id,actor.email,phone);
  // Actual migrated schema rejects malformed BI storage. Keep the wrong
  // index structurally valid while proving current key/AAD congruence denies.
  expect(pair[3]).toMatch(/^[0-9a-f]{64}$/);
  const wrongIndex=(pair[3][0]==='0'?'1':'0')+pair[3].slice(1);
  expect(wrongIndex).not.toBe(pair[3]);
  try{
   await pool.query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[actor.id,wrongIndex]);
   const corrupt=await invoke(actor,'/api/auth/profile','put',{phone:'+15550102222'});
   expect(corrupt.status).toBe(500);expect(corrupt.body).not.toHaveProperty('user');
  }finally{await pool.query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[actor.id,pair[3]]);}
  await pool.query('UPDATE users SET is_restricted=TRUE WHERE id=$1',[actor.id]);
  const restricted=await invoke(actor,'/api/auth/profile','put',{phone:'+15550102222'});
  expect(restricted.status).toBe(409);expect(restricted.body.error).toBe('profile_state_conflict');
  const {rows:[row]}=await pool.query('SELECT phone,phone_number,phone_verified FROM users WHERE id=$1',[actor.id]);
  expect(row).toEqual({phone:'+19999999999',phone_number:phone,phone_verified:true});
 });
});
