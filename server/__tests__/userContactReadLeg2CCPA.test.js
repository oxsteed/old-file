'use strict';
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.unmock('../utils/transaction');
jest.mock('../jobs/scheduledDeletionJob',()=>({hardDeleteUser:jest.fn()}));
jest.mock('../services/accountDeletionGuard',()=>({findFinancialBlockers:jest.fn(),cancelSubscriptionsForDeletion:jest.fn()}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn()}));
const {mockQuery,resetMocks}=require('./setup');
const bcrypt=require('bcrypt'),express=require('express'),request=require('supertest');
const {generateTokens}=require('../middleware/auth');
const {errorHandler}=require('../middleware/errorHandler');
const {userContactColumns}=require('../security/contactFields');
const guard=require('../services/accountDeletionGuard'),deletion=require('../jobs/scheduledDeletionJob');
const subject='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',requestId='71';
const email='subject@example.test';
const stored=(id=subject,contact=email)=>{const {email:_e,phone:_p,...row}=userContactColumns(id,{email:contact,phone:null});return row;};
const base={...stored(),email_verified:true,is_active:true,is_banned:false,deleted_at:null,role:'customer',first_name:'Synthetic',didit_status:'verified'};
let passwordHash;
beforeAll(async()=>{passwordHash=await bcrypt.hash('fixture-password',4);});
beforeEach(()=>{resetMocks();guard.cancelSubscriptionsForDeletion.mockClear();deletion.hardDeleteUser.mockClear();});
function app(){const a=express();a.set('trust proxy',1);a.use(express.json());a.use('/api/legal',require('../routes/legalDocuments'));a.use(errorHandler);return a;}
let nextIp=1;
function post(body={confirmation:'DELETE MY ACCOUNT',currentPassword:'fixture-password'},actor=subject){return request(app()).post('/api/legal/ccpa-requests/'+requestId+'/verify-erasure').set('X-Forwarded-For','203.0.113.'+(nextIp++)).set('Authorization','Bearer '+generateTokens({id:actor,email,role:'customer'}).accessToken).send(body);}
function fixture({user=base,requestRow={id:requestId,user_id:subject,request_type:'deletion',email,status:'pending',submitted_at:'2026-01-01T00:00:00Z'},actor=subject}={}){
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users u')&&sql.includes('LEFT JOIN businesses'))return{rows:[{...base,...stored(actor),id:actor}]};
  if(sql.includes('SELECT password_hash'))return{rows:[{password_hash:passwordHash,totp_enabled:false,totp_secret:null}]};
  if(sql.includes('SELECT id,email_encrypted, email_blind_index,email_verified'))return{rows:[user]};
  if(sql.includes('SELECT * FROM ccpa_data_requests WHERE id=$1 AND user_id=$2'))return{rows:requestRow?.user_id===params[1]?[requestRow]:[]};
  if(sql.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id'))return{rows:[{erasure_verified_at:'2026-01-02T00:00:00Z'}]};
  return{rows:[]};
 });
}
function assertNoEffects(){
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id')||sql.includes('INSERT INTO ccpa_erasure_jobs'))).toBe(false);
 expect(deletion.hardDeleteUser).not.toHaveBeenCalled();expect(guard.cancelSubscriptionsForDeletion).not.toHaveBeenCalled();
}
test('actual strict verification route authenticates same subject, locks current encrypted canonical email with BI and never selects users plaintext',async()=>{
 fixture();const result=await post();
 expect(result.status).toBe(200);expect(result.body).toMatchObject({success:true,verified:true,requestId});
 const calls=mockQuery.mock.calls;
 const proof=calls.find(([sql])=>sql.includes('SELECT id,email_encrypted, email_blind_index,email_verified'));
 expect(proof[0]).toContain('FROM users WHERE id=$1 FOR SHARE');expect(proof[1]).toEqual([subject]);
 const req=calls.find(([sql])=>sql.includes('SELECT * FROM ccpa_data_requests WHERE id=$1 AND user_id=$2'));expect(req[0]).toContain('FOR UPDATE');expect(req[1]).toEqual([requestId,subject]);expect(calls.indexOf(proof)).toBeLessThan(calls.indexOf(req));
 for(const [sql] of calls.filter(([sql])=>/FROM users\b/.test(sql)))expect(sql).not.toMatch(/\b(?:u\.)?(?:email|phone)\s*[,=]/i);
 const write=calls.find(([sql])=>sql.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id'));expect(write[1]).toEqual([requestId,subject]);expect(JSON.stringify(result.body)).not.toContain(base.email_blind_index);
 expect(JSON.stringify(result.body)).not.toContain(email);expect(JSON.stringify(calls)).not.toContain('fixture-password');
 expect(calls.some(([sql])=>sql.includes('INSERT INTO ccpa_erasure_jobs'))).toBe(false);expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
});
test.each([
 ['wrong current BI',{user:{...base,email_blind_index:'different-index',email}}],
 ['wrong binding',{user:{...base,email_encrypted:stored(other).email_encrypted,email}}],
 ['missing shadow',{user:{...base,email_encrypted:null,email_blind_index:null,email}}],
 ['invalid ciphertext',{user:{...base,email_encrypted:'bad',email}}],
 ['new canonical contact',{user:{...base,...stored(subject,'different@example.test')}}],
 ['unverified',{user:{...base,email_verified:false}}],
 ['inactive',{user:{...base,is_active:false}}],
 ['deleted',{user:{...base,deleted_at:'2026-01-01'}}],
 ['banned',{user:{...base,is_banned:true}}],
 ['admin',{user:{...base,role:'admin'}}],
 ['other request',{requestRow:{id:requestId,user_id:other,request_type:'deletion',email,status:'pending'}}],
])('strict proof refuses %s despite valid signed-in credentials, no queue/erasure',async(_label,options)=>{
 fixture(options);const result=await post();expect([404,409]).toContain(result.status);assertNoEffects();
});
test('legacy source remains hard-off; the CCPA proof does not activate arbitrary contact mode',()=>{
 expect(jest.requireActual('../security/userContactReadActivation').encryptedReads).toBe(false);
});
