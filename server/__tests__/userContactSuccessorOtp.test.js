'use strict';
const fs=require('node:fs');
const path=require('node:path');
const { mockQuery,resetMocks }=require('./setup');
const { userContactColumns }=require('../security/contactFields');
const { generateExplicitKeyring }=require('../utils/encryptionKeyring');
const { hashLowEntropyCode }=require('../security/bearerTokens');
jest.unmock('../utils/transaction');
jest.mock('../services/awsSmsProviderService',()=>({isEnabled:jest.fn(),getConfiguration:jest.fn(),sendVerificationCode:jest.fn()}));
jest.mock('twilio',()=>jest.fn());
jest.mock('../security/userContactSuccessor',()=>{
 const actual=jest.requireActual('../security/userContactSuccessor');
 return {...actual,finishUserContactSuccessorWrite:jest.fn(actual.finishUserContactSuccessorWrite),
  runUserContactVerificationBoundary:jest.fn(actual.runUserContactVerificationBoundary)};
});
const actual=jest.requireActual('../security/userContactSuccessor');
const {finishUserContactSuccessorWrite:hook,runUserContactVerificationBoundary:boundary}=require('../security/userContactSuccessor');
const {withTransaction}=require('../utils/transaction');
const admin=require('../services/adminPhoneVerificationService');
const sms=require('../services/smsNotificationService');
const ctrl=require('../controllers/smsNotificationController');
const provider=require('../services/awsSmsProviderService');
const twilio=require('twilio');
const old='51'.repeat(32),kek='52'.repeat(32),next='53'.repeat(32);
const env=Object.freeze({ENCRYPTION_KEY:old,OXSTEED_KEK:kek,
 OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'otpfixture'})),
 OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-otp-fixture-2'});
const expected=actual.testOnly.createSyntheticProof(env),opts={env,expectedKeyProof:expected};
const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const phone='+15550102222',otherPhone='+15550103333',code='123456';

test('source-off verification never calls candidate transaction function',async()=>{
 const legacy=jest.fn().mockResolvedValue('legacy'),candidate=jest.fn(),pool={connect:jest.fn()};
 await expect(actual.runUserContactVerificationBoundary(pool,legacy,candidate,'test')).resolves.toBe('legacy');
 expect(legacy).toHaveBeenCalledTimes(1);expect(candidate).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
});

const pg=process.env.PGLITE_MODULE;
const socket=process.env.CONTACT_OTP_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-contact-otp-native\.[A-Za-z0-9]+\/socket$/.test(socket)
 && fs.existsSync(path.join(socket,'..','db','PG_VERSION'))
 && fs.realpathSync(socket)===socket);
if(socket&&!native)throw new Error('Explicit isolated OTP fixture socket required');
(pg||native?describe:describe.skip)('actual OTP entrypoints with disposable SQL and no provider',()=>{
 let db,query,prior;
 const users=async()=> (await query('SELECT * FROM users ORDER BY id')).rows;
 const side=async()=> (await query('SELECT * FROM user_contact_successor_indexes ORDER BY user_id')).rows;
 const smsRows=async()=> (await query('SELECT * FROM sms_opt_in_tokens ORDER BY id')).rows;
 const adminRows=async()=> (await query('SELECT * FROM admin_phone_verification_challenges ORDER BY id')).rows;
 const enable=(bad=false)=>{
   boundary.mockImplementation((pool,legacy,success,name)=>withTransaction(pool,success,name));
   hook.mockImplementation((client,contact,returnedId)=>actual.testOnly.finishWrite(client,contact,returnedId,
    bad?{env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}}:opts));
 };
 const seed=async(uid,email)=>{
  const x=userContactColumns(uid,{email,phone:'+15550101111'},env);
  await query('INSERT INTO users(id,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [uid,x.email,x.phone,x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index]);
  return x;
 };
 const smsToken=async(uid=id,num=phone,otp=code,expired=false)=>{
  await query('INSERT INTO sms_opt_in_tokens(user_id,phone_number,token,expires_at) VALUES($1,$2,$3,clock_timestamp()+$4::interval)',
   [uid,num,hashLowEntropyCode(otp),expired?'-1 minute':'15 minutes']);
 };
 const adminToken=async({uid=id,num=phone,otp=code,expired=false,attempts=0}={})=>{
  await query('INSERT INTO admin_phone_verification_challenges(user_id,phone_number,code_hash,attempts,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+$5::interval)',
   [uid,num,admin.hashCode(otp),attempts,expired?'-1 minute':'15 minutes']);
 };
 beforeEach(async()=>{
  resetMocks();hook.mockReset().mockImplementation(actual.finishUserContactSuccessorWrite);boundary.mockReset().mockImplementation(actual.runUserContactVerificationBoundary);
  provider.sendVerificationCode.mockClear();
  prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
  if(native){
    const {Pool}=jest.requireActual('pg');
    const realPool=new Pool({host:socket,port:55483,user:'fixture',database:'successor_otp_fixture',
      max:4,statement_timeout:10000,lock_timeout:5000});
    db={exec:sql=>realPool.query(sql),close:()=>realPool.end()};
    query=(sql,args)=>realPool.query(sql,args);
    require('pg').Pool.mockConnect.mockImplementation(()=>realPool.connect());
    await db.exec('DROP TABLE IF EXISTS public.admin_phone_verification_challenges,public.sms_opt_in_tokens,public.user_contact_successor_indexes,public.users CASCADE');
  }else{
    const {PGlite}=require(pg);db=new PGlite();
    query=async(sql,args)=>{const r=await db.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
  }
  await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,phone_number text,phone_verified bool,phone_verified_at timestamptz,
    email_blind_index text,phone_blind_index text,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,original_email_hash text);
    CREATE UNIQUE INDEX uq_users_email_lower ON users(lower(email));
    CREATE TABLE sms_opt_in_tokens(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,user_id uuid REFERENCES users(id) ON DELETE CASCADE,
      phone_number text,token text,verified bool DEFAULT FALSE,expires_at timestamptz,verified_at timestamptz,UNIQUE(user_id,phone_number));
    CREATE TABLE admin_phone_verification_challenges(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES users(id) ON DELETE CASCADE,
      phone_number text,code_hash char(64),attempts int DEFAULT 0,max_attempts int DEFAULT 5,expires_at timestamptz,
      delivery_status text DEFAULT 'sent',verified_at timestamptz,created_at timestamptz DEFAULT NOW());`);
  for(const f of ['20261223093000_encryption_users_contact_leg1.sql','20261227025501_user_internal_system_classification.sql','20261227051400_users_contact_successor_indexes.sql'])await db.exec(read(f));
  await seed(id,'one@example.invalid');await seed(other,'two@example.invalid');
  mockQuery.mockImplementation(query);
 });
 afterEach(async()=>{
  expect(provider.sendVerificationCode).not.toHaveBeenCalled();
  expect(twilio).not.toHaveBeenCalled();
  for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
  if(db)await db.close();
 });

 test('source-off both actual verify methods retain original queries and no sidecar writes',async()=>{
  await smsToken();await adminToken({uid:other,num:otherPhone});
  await expect(sms.verifyPhoneWithOTP(id,code)).resolves.toEqual({success:true,phoneNumber:phone});
  await expect(admin.verifyAdminChallenge(other,code)).resolves.toEqual({success:true,phoneNumber:otherPhone});
  expect(await side()).toEqual([]);expect(hook).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.every(([q])=>!q.includes('SAVEPOINT')&&!q.includes('FOR UPDATE')&&q!=='BEGIN')).toBe(true);
 });
 test('synthetic SMS challenge consumes exact user/token and stages candidate; replay fails',async()=>{
  await smsToken();await smsToken(other,otherPhone);enable();
  await expect(sms.verifyPhoneWithOTP(id,code)).resolves.toEqual({success:true,phoneNumber:phone});
  expect((await users()).find(r=>r.id===id)).toMatchObject({phone,phone_number:phone,phone_verified:true});
  expect((await users()).find(r=>r.id===other).phone).toBe('+15550101111');
  expect((await smsRows()).map(r=>r.verified)).toEqual([true,false]);
  expect((await side()).map(r=>r.user_id)).toEqual([id]);
  await expect(sms.verifyPhoneWithOTP(id,code)).rejects.toThrow('Invalid or expired OTP');
  expect(hook).toHaveBeenCalledTimes(1);
 });
 test('ambiguous or expired SMS token refused; candidate failure restores token and source',async()=>{
  await smsToken();await smsToken(id,otherPhone);enable();
  await expect(sms.verifyPhoneWithOTP(id,code)).rejects.toThrow('Invalid or expired OTP');
  await query('UPDATE sms_opt_in_tokens SET expires_at=NOW()-INTERVAL \'1 minute\' WHERE phone_number=$1',[otherPhone]);
  const before=await users(),tokens=await smsRows();enable(true);
  await expect(sms.verifyPhoneWithOTP(id,code)).rejects.toMatchObject({code:'contact_successor_key_continuity_required'});
  expect(await users()).toEqual(before);expect(await smsRows()).toEqual(tokens);expect(await side()).toEqual([]);
 });
 test('admin invalid attempt accounting commits and max attempt blocks; expired accounting commits',async()=>{
  await adminToken({attempts:4});await adminToken({uid:other,expired:true});enable();
  await expect(admin.verifyAdminChallenge(id,'999999')).rejects.toThrow('Invalid or expired OTP');
  expect((await adminRows()).find(r=>r.user_id===id).attempts).toBe(5);
  await expect(admin.verifyAdminChallenge(id,code)).rejects.toThrow('Too many invalid');
  await expect(admin.verifyAdminChallenge(other,code)).rejects.toThrow('Invalid or expired OTP');
  expect((await adminRows()).find(r=>r.user_id===other).delivery_status).toBe('expired');
  expect(await side()).toEqual([]);expect(hook).not.toHaveBeenCalled();
 });
 test('admin success stages contact and consumes challenge; bad proof rolls back all, replay yields no admin result',async()=>{
  await adminToken();const before=await users(),tokens=await adminRows();enable(true);
  await expect(admin.verifyAdminChallenge(id,code)).rejects.toMatchObject({code:'contact_successor_key_continuity_required'});
  expect(await users()).toEqual(before);expect(await adminRows()).toEqual(tokens);expect(await side()).toEqual([]);
  enable();
  await expect(admin.verifyAdminChallenge(id,code)).resolves.toEqual({success:true,phoneNumber:phone});
  expect((await adminRows())[0].delivery_status).toBe('verified');expect((await side()).map(r=>r.user_id)).toEqual([id]);
  await expect(admin.verifyAdminChallenge(id,code)).resolves.toBeNull();
 });
 test('deleted or pseudonymized parent cannot consume challenge or regain canonical contact',async()=>{
  await smsToken();await adminToken({uid:other});enable();
  await query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[id]);
  await query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[other]);
  await expect(sms.verifyPhoneWithOTP(id,code)).rejects.toThrow('Invalid or expired OTP');
  await expect(admin.verifyAdminChallenge(other,code)).rejects.toThrow('Invalid or expired OTP');
  expect((await smsRows())[0].verified).toBe(false);
  expect((await adminRows())[0].delivery_status).toBe('sent');
  expect(await side()).toEqual([]);expect(hook).not.toHaveBeenCalled();
 });
 test('downstream canonical-write constraint failure rolls back consumed SMS and admin tokens',async()=>{
  await smsToken();await adminToken({uid:other});enable();
  const before=await users(),smsBefore=await smsRows(),adminBefore=await adminRows();
  await db.exec("ALTER TABLE users ADD CHECK(phone_number IS NULL)");
  await expect(sms.verifyPhoneWithOTP(id,code)).rejects.toMatchObject({code:'23514'});
  await expect(admin.verifyAdminChallenge(other,code)).rejects.toMatchObject({code:'23514'});
  expect(await users()).toEqual(before);expect(await smsRows()).toEqual(smsBefore);expect(await adminRows()).toEqual(adminBefore);
  expect(await side()).toEqual([]);
 });
 (native?test:test.skip)('native separate-connection concurrent replay and invalid attempts are serialized',async()=>{
  await smsToken();await adminToken({uid:other,attempts:4});enable();
  const smsResults=await Promise.allSettled([sms.verifyPhoneWithOTP(id,code),sms.verifyPhoneWithOTP(id,code)]);
  expect(smsResults.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(smsResults.filter(r=>r.status==='rejected')).toHaveLength(1);
  expect((await smsRows())[0].verified).toBe(true);
  const attempts=await Promise.allSettled([admin.verifyAdminChallenge(other,'999999'),admin.verifyAdminChallenge(other,'999999')]);
  expect(attempts.every(r=>r.status==='rejected')).toBe(true);
  expect(attempts.map(r=>r.reason.message).sort()).toEqual(['Invalid or expired OTP','Too many invalid verification attempts. Please request a new code.'].sort());
  expect((await adminRows())[0].attempts).toBe(5);
  await query('UPDATE admin_phone_verification_challenges SET attempts=0 WHERE user_id=$1',[other]);
  const adminResults=await Promise.all([admin.verifyAdminChallenge(other,code),admin.verifyAdminChallenge(other,code)]);
  expect(adminResults.filter(r=>r?.success)).toHaveLength(1);expect(adminResults.filter(r=>r===null)).toHaveLength(1);
  expect((await adminRows())[0].delivery_status).toBe('verified');expect(await side()).toHaveLength(2);
 });
 test('actual controller preserves admin-first fallback, invalid admin challenge does not consume valid SMS token',async()=>{
  await smsToken();await adminToken({num:otherPhone,otp:'654321'});enable();
  const denied=res();await ctrl.verifyPhone({user:{id},body:{otp:code}},denied);
  expect(denied.status).toHaveBeenCalledWith(400);expect((await smsRows())[0].verified).toBe(false);
  expect((await adminRows())[0].attempts).toBe(1);expect(await side()).toEqual([]);
  await query("UPDATE admin_phone_verification_challenges SET delivery_status='expired'");
  const allowed=res();await ctrl.verifyPhone({user:{id},body:{otp:code}},allowed);
  expect(allowed.json).toHaveBeenCalledWith(expect.objectContaining({success:true,data:expect.objectContaining({verified:true,phoneNumber:phone})}));
  expect((await smsRows())[0].verified).toBe(true);expect(await side()).toHaveLength(1);
 });
});
