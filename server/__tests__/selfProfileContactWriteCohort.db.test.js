'use strict';
// Full actual Express routes/auth and migrated disposable PostgreSQL.
// Only the new independent source selection is overridden in this test.
jest.mock('../security/userContactReadActivation',()=>({...jest.requireActual('../security/userContactReadActivation'),selfProfileContactWrites:true}));
jest.unmock('pg');
const {disposableDatabaseOptIn,isDisposableDatabase}=require('./helpers/statementTestDatabase');
const url=disposableDatabaseOptIn('STATEMENT_TEST_DATABASE_URL');
const canRun=isDisposableDatabase(url);
if(canRun)process.env.DATABASE_URL=url;
const express=require('express'),request=require('supertest'),crypto=require('crypto');
const {fixtureContactParams}=require('./helpers/canonicalFixtureContact');
const {generateTokens,parseAuthIdentity}=require('../middleware/auth');
jest.setTimeout(60000);
test('self profile write literal remains off outside the isolated route proof',()=>{
 expect(jest.requireActual('../security/userContactReadActivation').selfProfileContactWrites).toBe(false);
 expect(require('../security/userContactRead').selfProfileContactRead.encrypted).toBe(true);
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
 const invoke=(actor,path,method,body)=>request(app)[method](path).set('Authorization','Bearer '+generateTokens(actor).accessToken).send(body);
 beforeAll(()=>{
  pool=require('../db');app=express();app.use(express.json());app.use(parseAuthIdentity);
  app.use('/api/auth',require('../routes/auth'));app.use('/api/users',require('../routes/users'));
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
