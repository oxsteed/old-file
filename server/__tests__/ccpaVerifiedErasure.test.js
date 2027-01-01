'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../jobs/scheduledDeletionJob',()=>({hardDeleteUser:jest.fn()}));
jest.mock('../services/accountDeletionGuard',()=>({findFinancialBlockers:jest.fn(),cancelSubscriptionsForDeletion:jest.fn()}));
jest.mock('../services/incidentStore',()=>({recordIncident:jest.fn()}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn()}));
const bcrypt=require('bcrypt'),express=require('express'),request=require('supertest');
const {generateTokens}=require('../middleware/auth');
const {errorHandler}=require('../middleware/errorHandler');
const {userContactColumns}=require('../security/contactFields');
const service=require('../services/ccpaErasureService');
const guard=require('../services/accountDeletionGuard'),deletion=require('../jobs/scheduledDeletionJob');
const subject='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',requestId='71';
const email='subject@example.test',contact=userContactColumns(subject,{email});
let hash;
beforeAll(async()=>{hash=await bcrypt.hash('fixture-password',4);});
beforeEach(()=>{resetMocks();deletion.hardDeleteUser.mockReset();guard.findFinancialBlockers.mockReset();guard.findFinancialBlockers.mockResolvedValue([]);guard.cancelSubscriptionsForDeletion.mockClear();});
const submitted='2026-01-01T00:00:00Z',verified='2026-01-02T00:00:00Z';
function row(overrides={}){return {id:requestId,user_id:subject,request_type:'deletion',email,status:'pending',submitted_at:submitted,...overrides};}
function proved(overrides={}){return row({erasure_verified_subject_id:subject,erasure_verified_at:verified,erasure_verification_method:'account_reauth',...overrides});}
function app(){const app=express();app.set('trust proxy',1);app.use(express.json());app.use('/api/legal',require('../routes/legalDocuments'));app.use(errorHandler);return app;}
function bearer(id=subject){return 'Bearer '+generateTokens({id,email,role:'customer'}).accessToken;}
function installProofFixture({userOverride={},requestRow=row(),authId=subject}={}){
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users u')&&sql.includes('LEFT JOIN businesses'))return{rows:[{id:authId,email,first_name:'Fixture',role:'customer',is_active:true,email_verified:true,didit_status:'verified',...userOverride}]};
  if(sql.includes('SELECT password_hash'))return{rows:[{password_hash:hash,totp_enabled:false,totp_secret:null}]};
  if(sql.includes('SELECT id,email,email_encrypted,email_verified'))return{rows:[{...contact,id:authId,email_verified:true,is_active:true,role:'customer',...userOverride}]};
  if(sql.includes('SELECT * FROM ccpa_data_requests WHERE id=$1 AND user_id=$2'))return{rows:requestRow?.user_id===params[1]?[requestRow]:[]};
  if(sql.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id'))return{rows:[{erasure_verified_at:verified}]};
  return{rows:[]};
 });
}
const proofBody={confirmation:'DELETE MY ACCOUNT',currentPassword:'fixture-password'};
let nextIp=1;
function verify(token,body=proofBody){const r=request(app()).post('/api/legal/ccpa-requests/'+requestId+'/verify-erasure').set('X-Forwarded-For','203.0.113.'+(nextIp++));if(token)r.set('Authorization',token);return r.send(body);}
test('actual proof endpoint requires signed-in account credentials and explicit confirmation, no request mutation on rejection',async()=>{
 installProofFixture();
 expect((await verify(null)).status).toBe(401);
 expect((await verify(bearer(),{confirmation:proofBody.confirmation})).body.code).toBe('reauth_password_required');
 expect((await verify(bearer(),{...proofBody,currentPassword:'wrong'})).body.code).toBe('reauth_invalid');
 expect((await verify(bearer(),{...proofBody,confirmation:'anything else'})).body.code).toBe('ccpa_erasure_confirmation_required');
 expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id'))).toBe(false);
});
test('actual reauth of same current verified account records proof only, no queue/erasure/secret storage',async()=>{
 installProofFixture();const r=await verify(bearer());
 expect(r.status).toBe(200);expect(r.body).toMatchObject({success:true,requestId,verified:true});
 const calls=mockQuery.mock.calls;const user=calls.find(([s])=>s.includes('SELECT id,email,email_encrypted'));expect(user[0]).toContain('FOR SHARE');expect(user[1]).toEqual([subject]);
 const locked=calls.find(([s])=>s.includes('SELECT * FROM ccpa_data_requests WHERE id=$1 AND user_id=$2'));expect(locked[0]).toContain('FOR UPDATE');expect(locked[1]).toEqual([requestId,subject]);
 expect(calls.indexOf(user)).toBeLessThan(calls.indexOf(locked));
 const write=calls.find(([s])=>s.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id'));expect(write[1]).toEqual([requestId,subject]);expect(write[0]).toContain("erasure_verification_method='account_reauth'");
 expect(JSON.stringify(calls)).not.toContain(proofBody.currentPassword);expect(calls.some(([s])=>s.includes('INSERT INTO ccpa_erasure_jobs'))).toBe(false);expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
});
test('disabled contact gate preserves authorized legacy-only proof, rejects current ciphertext/plaintext drift',async()=>{
 installProofFixture({userOverride:{email_encrypted:null}});
 expect((await verify(bearer())).status).toBe(200);
 resetMocks();
 installProofFixture({userOverride:{email_encrypted:userContactColumns(subject,{email:'drift@example.test'}).email_encrypted}});
 const r=await verify(bearer());expect(r.status).toBe(409);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id'))).toBe(false);
});
test.each([
 ['other subject',{authId:other},404],
 ['different request email',{requestRow:row({email:'other@example.test'})},409],
 ['unverified current email',{userOverride:{email_verified:false}},409],
 ['corrupt current ciphertext',{userOverride:{email_encrypted:'garbage'}},409],
 ['wrong ciphertext owner',{userOverride:{email_encrypted:userContactColumns(other,{email}).email_encrypted}},409],
 ['banned account',{userOverride:{is_banned:true}},409],
 ['admin account',{userOverride:{role:'admin'}},409],
 ['terminal request',{requestRow:row({status:'denied'})},409],
])('proof refuses %s without queue or verification write',async(_label,options,status)=>{
 installProofFixture(options);const r=await verify(bearer(options.authId||subject));
 expect([status,403]).toContain(r.status);expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE ccpa_data_requests SET erasure_verified_subject_id')||s.includes('INSERT INTO ccpa_erasure_jobs'))).toBe(false);
});
function queueFixture(requestRow,matching=true){mockQuery.mockImplementation(async sql=>({rows:sql.includes('SELECT * FROM ccpa_data_requests')?[requestRow]:sql.includes('INSERT INTO ccpa_erasure_jobs')&&matching?[{request_id:requestId}]:[]}));}
test('guest/legacy associated request and mismatched persisted subject cannot queue irreversible erasure',async()=>{
 for(const candidate of [row(),proved({erasure_verified_subject_id:other}),proved({erasure_verification_method:'arbitrary'}),proved({erasure_verified_at:'2025-01-01'}),proved({erasure_verified_at:'2099-01-01'})]){
  resetMocks();queueFixture(candidate);await expect(service.completeRequest(requestId,other)).rejects.toMatchObject({code:'ccpa_subject_verification_required',status:409});expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO ccpa_erasure_jobs'))).toBe(false);
 }
});
test('valid proof queues only original subject; existing different job cannot be rebound',async()=>{
 queueFixture(proved());expect(await service.completeRequest(requestId,other)).toMatchObject({queued:true});const insert=mockQuery.mock.calls.find(([s])=>s.includes('INSERT INTO ccpa_erasure_jobs'));expect(insert[1]).toEqual([requestId,subject,other]);expect(insert[0]).toContain('ccpa_erasure_jobs.subject_id=EXCLUDED.subject_id');expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
 resetMocks();queueFixture(proved(),false);await expect(service.completeRequest(requestId,other)).rejects.toMatchObject({code:'ccpa_subject_verification_required'});expect(mockQuery.mock.calls.some(([s])=>s.includes("UPDATE ccpa_data_requests SET status='processing'"))).toBe(false);
});
function workerFixture({requestRow=proved({status:'processing'}),role='customer',lease=true,changedAtFinal=false,changedBeforeCancel=false}={}){
 let requestReads=0;
 mockQuery.mockImplementation(async sql=>{
  if(sql.startsWith('SELECT id,role,is_banned FROM users'))return{rows:[{id:subject,role,is_banned:false}]};
  if(sql.startsWith('SELECT * FROM ccpa_data_requests')){requestReads++;return{rows:[((changedAtFinal&&requestReads>2)||(changedBeforeCancel&&requestReads>1))?{...requestRow,erasure_verified_subject_id:other}:requestRow]};}
  if(sql.includes('SELECT request_id FROM ccpa_erasure_jobs'))return{rows:lease?[{request_id:requestId}]:[]};
  if(sql.includes('UPDATE ccpa_erasure_jobs SET status=\'completed\''))return{rowCount:1,rows:[{request_id:requestId}]};
  return{rows:[]};
 });
 const db={query:jest.fn().mockResolvedValueOnce({rows:[{request_id:requestId,subject_id:subject,attempts:1}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{count:0}]})};return db;
}
test.each([['unproved legacy job',row({status:'processing'})],['different subject',proved({status:'processing',erasure_verified_subject_id:other})],['terminal request',proved({status:'denied'})]])('worker parks %s before financial/provider/erasure actions',async(_label,requestRow)=>{
 const db=workerFixture({requestRow});await service.processErasureJobs({db});
 expect(db.query.mock.calls[1][1][2]).toBe('needs_review');expect(db.query.mock.calls[1][1][3]).toBe('ccpa_subject_verification_required');expect(guard.findFinancialBlockers).not.toHaveBeenCalled();expect(guard.cancelSubscriptionsForDeletion).not.toHaveBeenCalled();expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
});
test('worker maintains existing money and role blockers even when proof exists',async()=>{
 let db=workerFixture({role:'super_admin'});await service.processErasureJobs({db});expect(db.query.mock.calls[1][1][2]).toBe('needs_review');expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
 resetMocks();guard.findFinancialBlockers.mockResolvedValue(['pending_money']);db=workerFixture();await service.processErasureJobs({db});expect(db.query.mock.calls[1][1][3]).toBe('ccpa_financial_review');expect(deletion.hardDeleteUser).not.toHaveBeenCalled();expect(guard.cancelSubscriptionsForDeletion).not.toHaveBeenCalled();
});
test('verified rights request parks current parcel custody before provider or data erasure',async()=>{
 guard.findFinancialBlockers.mockResolvedValue(['active_parcel_custody']);
 const db=workerFixture();await service.processErasureJobs({db});
 expect(db.query.mock.calls[1][1][2]).toBe('needs_review');
 expect(db.query.mock.calls[1][1][3]).toBe('ccpa_active_custody');
 expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
 expect(guard.cancelSubscriptionsForDeletion).not.toHaveBeenCalled();
});
test('right proof permits existing execution guard but a changed proof at final callback blocks before deletion',async()=>{
 const db=workerFixture({changedAtFinal:true});let executed=false;
 deletion.hardDeleteUser.mockImplementation(async(_user,{beforeErase})=>{await beforeErase({query:mockQuery});executed=true;});
 await service.processErasureJobs({db});expect(executed).toBe(false);expect(db.query.mock.calls[1][1][2]).toBe('needs_review');expect(db.query.mock.calls[1][1][3]).toBe('ccpa_subject_verification_required');
 expect(mockQuery.mock.calls.some(([s])=>s.includes("UPDATE ccpa_data_requests SET status='completed'"))).toBe(false);
});
test('hardDeleteUser runs supplied final proof guard under the subject lock before any financial or data write',async()=>{
 const actual=jest.requireActual('../jobs/scheduledDeletionJob');
 const guardCheck=jest.fn(async client=>{
  expect(typeof client.query).toBe("function");
  expect(mockQuery.mock.calls.map(([s])=>s)).toEqual(['BEGIN','SELECT id FROM users WHERE id=$1 FOR UPDATE']);
  throw Object.assign(new Error('fixture changed proof'),{code:'ccpa_subject_verification_required',statusCode:409});
 });
 await expect(actual.hardDeleteUser({id:subject},{throwOnError:true,beforeErase:guardCheck})).rejects.toMatchObject({code:'ccpa_subject_verification_required'});
 expect(guardCheck).toHaveBeenCalledTimes(1);expect(guard.findFinancialBlockers).not.toHaveBeenCalled();expect(mockQuery.mock.calls.map(([s])=>s)).toEqual(['BEGIN','SELECT id FROM users WHERE id=$1 FOR UPDATE','ROLLBACK']);
});
test('properly proved request may reach final guarded worker execution; complete only after the synthetic callback succeeds',async()=>{
 const db=workerFixture();let executed=false;
 deletion.hardDeleteUser.mockImplementation(async(_user,{beforeErase})=>{await beforeErase({query:mockQuery});executed=true;});
 await service.processErasureJobs({db});expect(executed).toBe(true);
 expect(mockQuery.mock.calls.some(([s])=>s.includes("UPDATE ccpa_data_requests SET status='completed'"))).toBe(true);
 expect(mockQuery.mock.calls.filter(([s])=>s.includes('SELECT request_id FROM ccpa_erasure_jobs'))).toHaveLength(3);
});
test('worker loss of the exact claimed lease cannot run money guards or erase',async()=>{
 const db=workerFixture({lease:false});await service.processErasureJobs({db});
 expect(guard.findFinancialBlockers).not.toHaveBeenCalled();expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
 expect(db.query.mock.calls[1][0]).toContain('WHERE request_id=$1 AND lease_token=$2');
});

test('proof changed after preliminary blocker reads cannot call subscription provider',async()=>{
 const db=workerFixture({changedBeforeCancel:true});
 await service.processErasureJobs({db});
 expect(guard.findFinancialBlockers).toHaveBeenCalled();
 expect(guard.cancelSubscriptionsForDeletion).not.toHaveBeenCalled();
 expect(deletion.hardDeleteUser).not.toHaveBeenCalled();
 expect(db.query.mock.calls[1][1][3]).toBe('ccpa_subject_verification_required');
});
test('subscription cancellation receives locked transaction client and rechecks wall-clock lease inside transaction',async()=>{
 const db=workerFixture();
 guard.cancelSubscriptionsForDeletion.mockImplementationOnce(async(id,{db:client,beforeCancel})=>{
  expect(id).toBe(subject);
  const calls=mockQuery.mock.calls.map(([s])=>s);
  expect(calls[0]).toBe('BEGIN');
  expect(calls[1]).toContain('FOR UPDATE');
  expect(calls[2]).toContain('ccpa_data_requests WHERE id=$1 FOR UPDATE');
  expect(calls[3]).toContain('lease_until>clock_timestamp() FOR UPDATE');
  expect(calls).not.toContain('COMMIT');
  await beforeCancel();
  expect(mockQuery.mock.calls.at(-1)[0]).toContain('clock_timestamp()');
  expect(typeof client.query).toBe('function');
 });
 deletion.hardDeleteUser.mockImplementation(async(_user,{beforeErase})=>beforeErase({query:mockQuery}));
 await service.processErasureJobs({db});
 expect(guard.cancelSubscriptionsForDeletion).toHaveBeenCalledTimes(1);
 expect(deletion.hardDeleteUser).toHaveBeenCalledTimes(1);
});
test('actual subscription guard invokes proof callback before every provider cancel; lost claim means no next provider mutation',async()=>{
 const actual=jest.requireActual('../services/accountDeletionGuard');
 const cancel=jest.fn().mockResolvedValue({});
 const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:1,stripe_subscription_id:'sub_fixture_1'},{id:2,stripe_subscription_id:'sub_fixture_2'}]}).mockResolvedValue({rows:[]})};
 const beforeCancel=jest.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('lease lost'));
 await expect(actual.cancelSubscriptionsForDeletion(subject,{db:client,stripe:{subscriptions:{cancel}},beforeCancel})).rejects.toThrow('lease lost');
 expect(cancel).toHaveBeenCalledTimes(1);
 expect(cancel).toHaveBeenCalledWith('sub_fixture_1',{invoice_now:false,prorate:false});
 expect(beforeCancel).toHaveBeenCalledTimes(2);
});
