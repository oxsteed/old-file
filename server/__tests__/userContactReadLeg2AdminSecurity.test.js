'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const express=require('express'), request=require('supertest');
const {generateTokens}=require('../middleware/auth');
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const search=require('../controllers/adminSearchController');
const settings=require('../controllers/adminSelfSettingsController');
const {setup2FA}=require('../controllers/twoFactorController');
const bcrypt=require('bcrypt');
const {authenticator}=require('@otplib/v12-adapter');
const adminId=generateUserId(), otherId=generateUserId();
const email='other@example.test', phone='+15550100000';
const admin=userContactColumns(adminId,{email:'operator@example.test',phone:null});
const other=userContactColumns(otherId,{email,phone});
const token=()=>`Bearer ${generateTokens({id:adminId,email:admin.email,role:'super_admin'}).accessToken}`;
const actor=()=>({rows:[{...admin,role:'super_admin',is_active:true,totp_enabled:true}]});
function app(){const a=express();a.use(express.json());a.get('/api/admin/search',requireAdmin,requirePermission('view_search_logs'),search.search);a.get('/api/admin/settings/me',requireAdmin,settings.getMyProfile);a.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code}));return a;}
function joined(prefix,override={}){return{[`__uc_${prefix}_id`]:otherId,[`__uc_${prefix}_deleted_at`]:null,[`__uc_${prefix}_email_encrypted`]:other.email_encrypted,[`__uc_${prefix}_email_blind_index`]:other.email_blind_index,...override};}
beforeEach(()=>resetMocks());

test('exact contact search preserves grants/scope and redacts audit query; all owner projections use ciphertext',async()=>{
 for(const q of [email,phone,'Other']){
  resetMocks();mockQuery.mockResolvedValueOnce(actor()).mockResolvedValueOnce({rows:[{id:otherId,total_count:1,...joined('user'),...(q===phone?{__uc_user_phone_encrypted:other.phone_encrypted,__uc_user_phone_blind_index:other.phone_blind_index}:{})}]}).mockResolvedValueOnce({rows:[{id:'job-fixture',total_count:1,...joined('client')}]}).mockResolvedValueOnce({rows:[]});
  const r=await request(app()).get('/api/admin/search').query({q,types:'users,jobs'}).set('Authorization',token());expect(r.status).toBe(200);
  expect(r.body.results.users).toEqual([{id:otherId,email}]);expect(r.body.results.jobs).toEqual([{id:'job-fixture',client_email:email}]);
  expect(r.body.contact_search.mode).toBe('exact_email_phone');
  const [users,jobs,log]=mockQuery.mock.calls.slice(1);expect(users[0]).toContain('u.is_internal_contact_domain IS FALSE');expect(jobs[0]).not.toContain('is_internal_contact_domain');expect(users[0]).not.toMatch(/u\.(email|phone)\b/);expect(jobs[0]).not.toMatch(/u\.(email|phone)\b/);
  expect(users[1].slice(3)).toEqual(q===email?[other.email_blind_index]:q===phone?[other.phone_blind_index]:[]);expect(jobs[1].slice(3)).toEqual(q===email?[other.email_blind_index]:[]);
  expect(log[0]).toContain('INSERT INTO admin_search_log');expect(log[1][1]).toBe(q==='Other'?q:'[contact query]');
 }
});
test('corrupt joined record becomes unavailable, never leaks storage metadata or falls back',async()=>{
 mockQuery.mockResolvedValueOnce(actor()).mockResolvedValueOnce({rows:[{id:otherId,total_count:1,email:'legacy-leak@example.test',...joined('user',{__uc_user_id:adminId})}]}).mockResolvedValueOnce({rows:[]});
 const r=await request(app()).get('/api/admin/search').query({q:email,types:'users'}).set('Authorization',token());expect(r.status).toBe(200);expect(r.body.results.users).toEqual([]);expect(r.body.source_status.users).toBe('unavailable');expect(JSON.stringify(r.body)).not.toContain('legacy-leak');
});
test('self profile uses current actor binding and never returns storage metadata',async()=>{
 mockQuery.mockResolvedValueOnce(actor()).mockResolvedValueOnce({rows:[{...admin,first_name:'Fixture',role:'super_admin',totp_enabled:true}]});
 const r=await request(app()).get('/api/admin/settings/me').set('Authorization',token());expect(r.status).toBe(200);expect(r.body.email).toBe(admin.email);expect(r.body.phone).toBeNull();expect(r.body).not.toHaveProperty('email_encrypted');expect(r.body).not.toHaveProperty('totp_enabled');expect(mockQuery.mock.calls[1][0]).toContain('deleted_at IS NULL');expect(mockQuery.mock.calls[1][0]).toContain('totp_enabled IS TRUE');expect(mockQuery.mock.calls[1][1]).toEqual([adminId]);
});
test('TOTP enrollment binds decrypted email after password verification and refuses corrupt contact before secret write',async()=>{
 const password='fixture-password', password_hash=await bcrypt.hash(password,4);
 const req={user:{id:adminId},body:{password},headers:{}};const res={json:jest.fn()},next=jest.fn();
 mockQuery.mockResolvedValueOnce({rows:[{...admin,password_hash,totp_enabled:false,totp_secret:null}]}).mockResolvedValueOnce({rows:[],rowCount:1}).mockResolvedValue({rows:[]});
 await setup2FA(req,res,next);expect(next).not.toHaveBeenCalled();expect(authenticator.keyuri).toHaveBeenCalledWith(admin.email,expect.any(String),expect.any(String));expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE users SET totp_secret'))).toBe(true);
 resetMocks();res.json.mockClear();next.mockClear();mockQuery.mockResolvedValueOnce({rows:[{...admin,password_hash,email_encrypted:other.email_encrypted,totp_enabled:false}]});
 await setup2FA(req,res,next);expect(next).toHaveBeenCalled();expect(res.json).not.toHaveBeenCalled();expect(mockQuery).toHaveBeenCalledTimes(1);
});
test('stalled verification service binds current contact and whitelists output; pending verification preserves historical deleted-account null',async()=>{
 const stalled=require('../services/adminDiditStalledService');
 const identity=require('../services/identityVerificationService');
 const queryable={query:jest.fn().mockResolvedValueOnce({rows:[{...other,didit_status:'pending'}]}).mockResolvedValueOnce({rows:[{total:1}]})};
 const r=await stalled.listStalledDiditVerifications({queryable});expect(r.verifications[0].email).toBe(email);expect(r.verifications[0]).not.toHaveProperty('phone_encrypted');expect(queryable.query.mock.calls[0][0]).not.toMatch(/u\.email\b/);
 const query=jest.fn().mockResolvedValueOnce({rows:[{id:'verification-fixture',customer_id:otherId,...joined('customer')},{id:'deleted-fixture',customer_id:otherId,...joined('customer',{__uc_customer_deleted_at:'2026-01-01'})}]});
 const rows=await identity.listPendingVerifications({query});expect(rows.map(r=>r.customerEmail)).toEqual([email,null]);expect(query.mock.calls[0][0]).not.toMatch(/u\.email\b/);
});
test('card security challenge rejects corrupted canonical contact before card, limit, or delivery side effects',async()=>{
 const security=require('../services/oxsteedCreditCardSecurity');
 const {sendOTPEmail}=require('../utils/email');
 const args={customerId:otherId,actorUserId:otherId,cardId:generateUserId(),sessionBinding:'fixture-session',action:'unfreeze',password:'fixture-password'};
 mockQuery.mockResolvedValueOnce({rows:[{...other,email_encrypted:admin.email_encrypted,is_active:true,email_verified:true,password_hash:'fixture'}]});
 await expect(security.issueChallenge(args)).rejects.toBeTruthy();
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('FROM users'))).toBe(true);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('oxsteed_credit_card_security_limits'))).toBe(false);
 expect(sendOTPEmail).not.toHaveBeenCalled();
});
