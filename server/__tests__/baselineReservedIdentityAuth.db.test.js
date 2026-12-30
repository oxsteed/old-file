'use strict';
// Native synthetic clone only; no production or reference parity DB.
// No user emails, token/hash values, or credentials in test diagnostics.
jest.unmock('pg');
jest.unmock('../utils/transaction');
const crypto=require('node:crypto');
const fs=require('node:fs');
const raw=process.env.BASELINE_RESERVED_TEST_DATABASE_URL||'';
const allowed=(()=>{
 if(process.platform!=='linux'||process.env.PRACTICE_NATIVE_DISPOSABLE!=='true'||process.env.PRACTICE_NO_EGRESS_NET!==fs.readlinkSync('/proc/self/ns/net'))return false;
 try{const u=new URL(raw);return u.protocol==='postgresql:'&&u.hostname==='127.0.0.1'&&u.port==='5432'&&u.pathname==='/baseline_auth_fixture'&&u.username==='baseline_fixture_owner';}catch{return false;}
})();
if(raw&&!allowed)throw Error('Baseline reserved auth test requires exact isolated disposable clone');
if(allowed)process.env.DATABASE_URL=raw;
process.env.OTP_HMAC_SECRET='synthetic-baseline-reserved-otp-secret';
const ddescribe=allowed?describe:describe.skip;
const {issueBearerToken}=require('../security/bearerTokens');
const {sendPasswordResetEmail,sendOTPEmail}=require('../utils/email');
const {sendOTPSMS}=require('../utils/sms');
const revocation=require('../services/tokenRevocationService');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function response(){const r={};r.status=jest.fn().mockReturnValue(r);r.json=jest.fn().mockReturnValue(r);return r;}
const request=body=>({body,headers:{},ip:'127.0.0.1'});
jest.setTimeout(30000);
ddescribe('two exact inactive baseline system identities refuse actual auth recovery in isolated clone',()=>{
 let pool,auth,ids;
 beforeAll(async()=>{
  pool=require('../db');auth=require('../controllers/authController');
  const system=require('../../scripts/migration-baseline-system-seeds.cjs').identitySeeds();
  ids=[system.idA.slice(1,-1),system.idB.slice(1,-1)];
  const db=(await pool.query('SELECT current_database() AS name,session_user AS role')).rows[0];
  expect(db.name==='baseline_auth_fixture'&&db.role==='baseline_fixture_owner').toBe(true);
 });
 afterAll(async()=>{if(pool)await pool.end();});
 beforeEach(()=>{sendPasswordResetEmail.mockClear();sendOTPEmail.mockClear();sendOTPSMS.mockClear();revocation.revokeAllUserTokens.mockClear();});
 async function state(id){return hash((await pool.query('SELECT password_hash,is_active,reset_token,reset_token_expires,otp_code,otp_expires_at,email_verified,otp_attempts FROM users WHERE id=$1',[id])).rows[0]);}
 async function grants(id){return (await pool.query('SELECT count(*)::int AS n FROM platform_feature_grants WHERE user_id=$1',[id])).rows[0].n;}
 test('actual inactive reserved accounts deny password login, reset issuance and OTP issuance without send or row changes',async()=>{
  const rows=(await pool.query('SELECT id,email,is_active,reset_token,otp_code FROM users WHERE id=ANY($1::uuid[])',[ids])).rows;
  expect(rows.length).toBe(2);
  for(const user of rows){
   expect(user.is_active===false&&user.reset_token===null&&user.otp_code===null).toBe(true);
   const before=await state(user.id),n=await grants(user.id);
   const login=response(),next=jest.fn();await auth.login(request({email:user.email,password:'synthetic-nonretained-password'}),login,next);
   const err=next.mock.calls[0]?.[0];expect(Boolean(err&&(err.statusCode===401||err.status===401))).toBe(true);
   const reset=response();await auth.forgotPassword(request({email:user.email}),reset);
   expect(reset.json).toHaveBeenCalledWith({message:'If that email exists, a reset link has been sent.'});
   const otp=response();await auth.requestOTP(request({email:user.email}),otp);
   expect(otp.json).toHaveBeenCalledWith({message:'OTP sent'});
   expect(await state(user.id)).toBe(before);expect(await grants(user.id)).toBe(n);
  }
  expect(sendPasswordResetEmail).not.toHaveBeenCalled();expect(sendOTPEmail).not.toHaveBeenCalled();expect(sendOTPSMS).not.toHaveBeenCalled();expect(revocation.revokeAllUserTokens).not.toHaveBeenCalled();
 });
 test('actual inactive reserved accounts cannot redeem adversarially preseeded reset/OTP material',async()=>{
  const rows=(await pool.query('SELECT id,email,is_active FROM users WHERE id=ANY($1::uuid[])',[ids])).rows;
  expect(rows.length).toBe(2);
  for(const user of rows){
   expect(user.is_active).toBe(false);
   const bearer=issueBearerToken(),otp='123456',otpHash=crypto.createHmac('sha256',process.env.OTP_HMAC_SECRET).update(otp).digest('hex');
   // Disposable clone only; never mutate original baseline parity fixture.
   await pool.query("UPDATE users SET reset_token=$2,reset_token_expires=NOW()+interval '15 minutes',otp_code=$3,otp_expires_at=NOW()+interval '15 minutes' WHERE id=$1 AND is_active=false",[user.id,bearer.stored,otpHash]);
   const before=await state(user.id),n=await grants(user.id);
   const reset=response();await auth.resetPassword(request({token:bearer.token,password:'NewPass123!'}),reset);
   expect(reset.status).toHaveBeenCalledWith(400);expect(reset.json).toHaveBeenCalledWith({error:'Reset link is invalid or expired.'});
   const verified=response();await auth.verifyOTP(request({email:user.email,otp}),verified);
   expect(verified.status).toHaveBeenCalledWith(400);expect(verified.json).toHaveBeenCalledWith({error:'Invalid or expired OTP'});
   expect(await state(user.id)).toBe(before);expect(await grants(user.id)).toBe(n);
  }
  expect(sendPasswordResetEmail).not.toHaveBeenCalled();expect(sendOTPEmail).not.toHaveBeenCalled();expect(sendOTPSMS).not.toHaveBeenCalled();expect(revocation.revokeAllUserTokens).not.toHaveBeenCalled();
 });
});
