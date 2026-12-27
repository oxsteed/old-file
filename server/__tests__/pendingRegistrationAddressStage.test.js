'use strict';
jest.mock('../security/pendingRegistrationAddressActivation',()=>({dualWrite:true,strictRead:true,ownerMaintenance:false}));
jest.unmock('../utils/transaction');
const fs=require('fs'),path=require('path'),crypto=require('crypto'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup'),auth=require('../controllers/authController'),helper=require('../controllers/helperRegistrationController');
const settings=require('../services/platformSettingsCache');jest.spyOn(settings,'areNewUserRegistrationsEnabled').mockResolvedValue(true);
const bcrypt=require('bcrypt');jest.spyOn(bcrypt,'hash').mockResolvedValue('synthetic-hash');
const {sendOTPEmail}=require('../utils/email');
const e=require('../security/pendingRegistrationAddressEncryption'),ring=require('../utils/encryptionKeyring');
const kek='1'.repeat(64),old=ring.generateExplicitKeyring({newKekHex:kek,version:'fixtureold'}),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const next=ring.generateExplicitKeyring({newKekHex:kek,version:'fixturenew'}),rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...next])};
const valid={email:'synthetic@example.test',password:'Synthetic1',firstName:'Fixture',lastName:'Person',phone:'+19375550100',country:'US',addressLine1:'123 Synthetic Street',city:'Springfield',state:'OH',zip:'45502',ageConfirmed:true,defaultMode:'customer'};
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
const prior={};
beforeAll(()=>{for(const [k,v] of Object.entries(env)){prior[k]=process.env[k];process.env[k]=v;}});
afterAll(()=>{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;});
beforeEach(()=>{resetMocks();sendOTPEmail.mockClear();});
const app=express();app.use(express.json());
app.use('/api/auth',require('../routes/auth'));app.use('/api/helper-registration',require('../routes/helperRegistration'));
const paths={startRegistration:'start',acceptTerms:'accept-terms',resumeRegistration:'resume',verifyRegistrationOTP:'verify-otp',verifyOTP:'verify-otp',acceptPendingTerms:'registration-terms'};
async function call(controller,method,body){
 const isHelper=controller===helper,old=process.env.ACCESS_CUSTOMER_FIRST_SIGNUP;
 if(isHelper)process.env.ACCESS_CUSTOMER_FIRST_SIGNUP='false';
 try{return await request(app).post((isHelper?'/api/helper-registration/':'/api/auth/register/')+paths[method]).send(body);}
 finally{if(old===undefined)delete process.env.ACCESS_CUSTOMER_FIRST_SIGNUP;else process.env.ACCESS_CUSTOMER_FIRST_SIGNUP=old;}
}
async function fixture(){
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite();let failSidecar=false,failUser=false,replaceOnLock=false,lockHelperOnLock=false;const userInserts=[];
 const run=async(sql,args)=>{const out=await pg.query(sql,args);return {...out,rowCount:out.affectedRows??out.rows.length};};
 await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,email text,otp_code text,state varchar(50));');
 for(const name of ['018_customer_registration_flow.sql','089_registration_structured_address.sql','117_users_international.sql','127_add_pending_registrations_address_and_role_fields.sql','128_add_email_unique_to_pending_registrations.sql','067_fix_otp_code_column_types.sql','20261227050800_pending_registration_address_encryption.sql'])
   await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
 await pg.exec(`ALTER TABLE pending_registrations ALTER COLUMN token TYPE varchar(80);
  ALTER TABLE pending_registrations ADD COLUMN default_mode text,ADD COLUMN signup_intent text,ADD COLUMN signup_return_to text,
  ADD COLUMN referral_link_code text,ADD COLUMN email_blind_index text,ADD COLUMN phone_blind_index text,ADD COLUMN otp_last_sent_at timestamptz,
  ADD COLUMN signup_device_fingerprint text,ADD COLUMN user_id uuid,ADD COLUMN account_created boolean DEFAULT false;`);
 mockQuery.mockImplementation(async(sql,args)=>{
  if(sql.includes('INSERT INTO public.pending_registration_address_private')&&failSidecar){failSidecar=false;throw Error('synthetic shadow failure');}
  if(replaceOnLock&&sql.includes('FOR UPDATE OF l')&&sql.includes('pending_registrations')){replaceOnLock=false;await run("UPDATE pending_registrations SET token='synthetic-replaced' WHERE id=$1",[args[0]]);}
  if(lockHelperOnLock&&sql.includes('SELECT id,otp_attempts,otp_locked_until')&&sql.includes('FOR UPDATE')){lockHelperOnLock=false;await run("UPDATE pending_registrations SET otp_locked_until=NOW()+interval '1 hour',otp_attempts=3 WHERE email=$1",[args[0]]);}
  if(sql.includes('INSERT INTO users (')){userInserts.push(args);if(failUser)throw Error('synthetic stop before account mutation');return {rows:[{id:'00000000-0000-4000-8000-000000000099',email:valid.email,role:'customer',country:'US',email_verified:true}]};}
  if(sql.includes('pending_registrations')||sql.includes('pending_registration_address_private')||/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)||sql.includes('information_schema.columns'))return run(sql,args);
  if(sql.includes('FROM users WHERE')||sql.includes('FROM platform_settings'))return {rows:[]};
  return {rows:[],rowCount:0};
 });
 return {pg,run,userInserts,failSidecar:()=>{failSidecar=true;},failUser:()=>{failUser=true;},replaceOnLock:()=>{replaceOnLock=true;},lockHelperOnLock:()=>{lockHelperOnLock=true;}};
}
test('typed row-bound null/empty/postal exact and explicit key',()=>{
 const keys=e.prepareKeys(env),row={id:'00000000-0000-4000-8000-000000000001',address_line1:null,zip_code:''};
 const values=e.testOnly.encode(row,keys);
 expect(e.testOnly.hydrate({...row,...values},row.id,keys,{compareLegacy:true}).row).toMatchObject({address_line1:null,zip_code:''});
 expect(()=>e.testOnly.hydrate({...row,...values,id:'00000000-0000-4000-8000-000000000002'},'00000000-0000-4000-8000-000000000002',keys)).toThrow();
 expect(()=>e.testOnly.hydrate({...row,address_line1_encrypted:values.zip_code_encrypted,zip_code_encrypted:values.address_line1_encrypted},row.id,keys)).toThrow();
 expect(()=>e.prepareKeys({OXSTEED_KEK:kek})).toThrow();
});
pgTest('actual general writer replacement rollback, OTP-authorized resume and exact CAS, corrupt ciphertext blocks rotation and account mutation',async()=>{
 const f=await fixture();
 try{
  const started=await call(auth,'startRegistration',valid);expect(started.statusCode).toBe(200);
  let {rows:[row]}=await f.run('SELECT * FROM pending_registrations');
  const {rows:[shadow]}=await f.run('SELECT * FROM pending_registration_address_private');expect(shadow.registration_id).toBe(row.id);
  expect(e.testOnly.hydrate({...row,...shadow},row.id,e.prepareKeys(),{compareLegacy:true}).row.address_line1).toBe(valid.addressLine1);
  f.failSidecar();expect((await call(auth,'startRegistration',{...valid,addressLine1:'Replacement synthetic street'})).statusCode).toBe(500);
  expect((await f.run('SELECT address_line1 FROM pending_registrations')).rows[0].address_line1).toBe(valid.addressLine1);
  expect((await f.run('SELECT * FROM pending_registration_address_private')).rows[0]).toEqual(shadow);
  const accepted=await call(auth,'acceptTerms',{token:started.body.token,email:valid.email});expect(accepted.statusCode).toBe(200);
  const otp=sendOTPEmail.mock.calls.at(-1)[1];
  const wrong=await call(auth,'resumeRegistration',{email:valid.email,otp:'000000'});expect(wrong.statusCode).toBe(400);
  const resume=await call(auth,'resumeRegistration',{email:valid.email,otp});expect(resume.statusCode).toBe(200);expect(resume.body.draft.addressLine1).toBe(valid.addressLine1);expect(resume.body.draft.zipCode).toBe(valid.zip);expect(resume.body.draft).not.toHaveProperty('password_hash');
  expect((await f.run('SELECT * FROM pending_registration_address_private')).rows[0]).toEqual(shadow);
  const currentToken=(await f.run('SELECT token FROM pending_registrations')).rows[0].token;
  await f.run("UPDATE pending_registration_address_private SET address_line1_encrypted='corrupt'");
  const blocked=await call(auth,'resumeRegistration',{email:valid.email,otp});expect(blocked.statusCode).toBe(500);
  expect((await f.run('SELECT token FROM pending_registrations')).rows[0].token).toBe(currentToken);
  const blockedVerify=await call(auth,'verifyRegistrationOTP',{token:resume.body.token,otp});expect(blockedVerify.statusCode).toBe(500);expect(f.userInserts).toHaveLength(0);
  await f.run('UPDATE pending_registration_address_private SET address_line1_encrypted=$1',[shadow.address_line1_encrypted]);
  f.failUser();expect((await call(auth,'verifyRegistrationOTP',{token:resume.body.token,otp})).statusCode).toBe(500);
  expect(f.userInserts).toHaveLength(1);expect(f.userInserts[0][5]).toBe(valid.zip);expect(f.userInserts[0][8]).toBe(valid.addressLine1);
  // Strict runtime reads never project the plaintext source fields.
  const reads=mockQuery.mock.calls.filter(([sql])=>sql.includes('SELECT')&&sql.includes('pending_registrations')&&!sql.includes('information_schema'));
  for(const [sql] of reads) expect(sql).not.toMatch(/SELECT\s+\* FROM pending_registrations/);
 }finally{await f.pg.close();}
},30000);
pgTest('actual helper writer, terms and role/OTP authorization, exact street/postal copy only after consent',async()=>{
 const f=await fixture();
 try{
  const started=await call(helper,'startRegistration',{...valid,email:'helper@example.test',password:'SecurePass123!'});
  expect(started.statusCode).toBe(201);
  const otp=sendOTPEmail.mock.calls.at(-1)[1],token=started.body.token;
  const row=(await f.run('SELECT * FROM pending_registrations')).rows[0];
  const shadow=(await f.run('SELECT * FROM pending_registration_address_private')).rows[0];
  expect(e.testOnly.hydrate({...row,...shadow},row.id,e.prepareKeys(),{compareLegacy:true}).row.zip_code).toBe(valid.zip);
  expect((await call(auth,'verifyRegistrationOTP',{token,otp})).statusCode).toBe(404);
  expect((await call(helper,'verifyOTP',{token,otp})).body.code).toBe('terms_required');
  expect(f.userInserts).toHaveLength(0);
  expect((await call(helper,'acceptPendingTerms',{token,accepted:true})).statusCode).toBe(200);
  f.failUser();expect((await call(helper,'verifyOTP',{token,otp})).statusCode).toBe(500);
  expect(f.userInserts).toHaveLength(1);expect(f.userInserts[0][5]).toBe(valid.zip);expect(f.userInserts[0][8]).toBe(valid.addressLine1);
  const reader=mockQuery.mock.calls.find(([sql])=>sql.includes("AND role = 'helper'")&&sql.includes('FOR UPDATE')&&sql.includes('SELECT'));
  expect(reader[0]).not.toMatch(/\baddress_line1\b|\bzip_code\b/);
  // Existing completed-helper retry does not need draft address decryption.
  await f.run("UPDATE pending_registrations SET user_id='00000000-0000-4000-8000-000000000099',account_created=true");
  await f.run("UPDATE pending_registration_address_private SET address_line1_encrypted='corrupt'");
  mockQuery.mockClear();await call(helper,'verifyOTP',{token,otp});
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('FOR UPDATE OF l')&&sql.includes('pending_registration_address_private'))).toBe(false);
  expect(f.userInserts).toHaveLength(1);
  await f.run("UPDATE pending_registrations SET otp_locked_until=NULL");
  f.lockHelperOnLock();const restart=await call(helper,'startRegistration',{...valid,email:'helper@example.test',password:'SecurePass123!'});
  expect(restart.statusCode).toBe(429);expect((await f.run('SELECT id FROM pending_registrations')).rows[0].id).toBe(row.id);
 }finally{await f.pg.close();}
},30000);
pgTest('actual owner proof all retained rows, trigger invalidation, rotate/invalid, cascade and no-postal legacy schema proof',async()=>{
 const f=await fixture();
 try{
  const id1='00000000-0000-4000-8000-000000000001',id2='00000000-0000-4000-8000-000000000002';
  const insert=`INSERT INTO pending_registrations(id,token,email,password_hash,first_name,last_name,phone,zip_code,address_line1,expires_at,account_created)
    VALUES($1,$2,$3,'hash','a','b','123',$4,$5,NOW()-interval '1 hour',$6)`;
  await f.run(insert,[id1,'token-one','one@example.test','',null,true]);await f.run(insert,[id2,'token-two','two@example.test','K1A 0B1','  Fixture  ',false]);
  await expect(f.run(insert,['00000000-0000-4000-8000-000000000003','token-three','three@example.test',null,'fixture',false])).rejects.toMatchObject({code:'23502'});
  expect(await e.testOnly.verify(f.pg,{env})).toMatchObject({checked:2,missing:2,ready:false,complete:true});
  expect(await e.testOnly.repairBatch(f.pg,{env})).toMatchObject({changed:2});
  expect(await e.testOnly.verify(f.pg,{env})).toMatchObject({checked:2,authenticatedCurrent:2,ready:true});
  await f.run('ALTER TABLE pending_registrations DISABLE TRIGGER trg_pending_registration_address_private_invalidate');
  await expect(e.testOnly.verify(f.pg,{env})).rejects.toThrow('Pending registration address encryption unavailable');
  await f.run('ALTER TABLE pending_registrations ENABLE TRIGGER trg_pending_registration_address_private_invalidate');
  expect(await e.testOnly.verify(f.pg,{env:rotated})).toMatchObject({authenticatedRetired:2,ready:false});
  expect(await e.testOnly.repairBatch(f.pg,{env:rotated,mode:'rotate'})).toMatchObject({changed:2});
  await f.run("UPDATE pending_registrations SET token='rotated' WHERE id=$1",[id1]);
  expect(await e.testOnly.verify(f.pg,{env:rotated})).toMatchObject({authenticatedCurrent:2,ready:true});
  await f.run("UPDATE pending_registrations SET address_line1='changed' WHERE id=$1",[id1]);
  expect(await e.testOnly.verify(f.pg,{env:rotated})).toMatchObject({missing:1,authenticatedCurrent:1,ready:false});
  await f.run("UPDATE pending_registration_address_private SET zip_code_encrypted='corrupt' WHERE registration_id=$1",[id2]);
  expect(await e.testOnly.verify(f.pg,{env:rotated})).toMatchObject({missing:1,invalid:1,ready:false});
  await f.run('DELETE FROM pending_registrations WHERE expires_at<=NOW()');
  expect((await f.run('SELECT * FROM pending_registration_address_private')).rows).toHaveLength(0);
 }finally{await f.pg.close();}
},30000);

pgTest('strict resume refuses replacement between OTP proof and locked CAS without returning address',async()=>{
 const f=await fixture();
 try{
  const started=await call(auth,'startRegistration',valid);expect(started.statusCode).toBe(200);
  expect((await call(auth,'acceptTerms',{token:started.body.token,email:valid.email})).statusCode).toBe(200);
  const otp=sendOTPEmail.mock.calls.at(-1)[1];f.replaceOnLock();
  const result=await call(auth,'resumeRegistration',{email:valid.email,otp});
  expect(result.statusCode).toBe(400);expect(result.body).not.toHaveProperty('draft');
  expect(f.userInserts).toHaveLength(0);
 }finally{await f.pg.close();}
},30000);
