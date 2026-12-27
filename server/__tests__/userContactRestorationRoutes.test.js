'use strict';
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
jest.unmock('../utils/transaction');
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined), logUserAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success:true }) }));
jest.mock('../services/superAdminLifecycleNotifications', () => ({ notifyForApprovedRequest: jest.fn().mockResolvedValue({ notified:0 }) }));
const express = require('express');
const request = require('supertest');
const crypto = require('crypto');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { generateTokens } = require('../middleware/auth');
const { requireSuperAdmin } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const superCtrl = require('../controllers/superAdminController');
const service = require('../services/adminAccountRequestService');
const { sendNotification } = require('../services/notificationService');
const { logAdminAction } = require('../services/auditService');
const email='restore@example.test', phone='+15550100000';
const hash=crypto.createHash('sha256').update(email).digest('hex');
const now=new Date(), future=new Date(Date.now()+3600000);
const userId=generateUserId(), approverId=generateUserId(), makerId=generateUserId();
function pending(overrides={}) { return { id:userId, role:'admin', is_active:false, deleted_at:new Date(now-1000), deletion_type:'admin', deletion_scheduled_at:future, deletion_finalized_at:null, original_email_hash:hash, restore_checked_at:now, email_encrypted:null,email_blind_index:null,phone_encrypted:null,phone_blind_index:null,...overrides }; }
function dbFixture({ target=pending(), locked=target, allow=true }={}) {
  const { email:_e,phone:_p,...auth}=userContactColumns(approverId,{email:'admin-fixture@example.test',phone:null});
  const requestRow={id:'request-fixture', action_type:'restore_admin_account',status:'pending',requested_by:makerId,expires_at:future,payload:{user_id:userId}};
  mockQuery.mockImplementation(async(sql,params=[])=>{
    if(['BEGIN','ROLLBACK','COMMIT'].includes(sql))return {rows:[],rowCount:0};
    if(sql.includes('FROM users WHERE id = $1 AND deleted_at IS NULL')&&sql.includes('totp_enabled'))return {rows:[{...auth,id:approverId,role:'super_admin',is_active:true,totp_enabled:true}]};
    if(sql.includes('SET is_suspended')&&sql.includes('RETURNING id'))return {rows:[{id:userId}],rowCount:1};
    if(sql.includes('FROM admin_account_requests')&&sql.includes('FOR UPDATE'))return {rows:[requestRow]};
    if(sql.includes('SELECT id, role, is_active FROM users WHERE id = $1'))return {rows:[{id:approverId,role:'super_admin',is_active:true}]};
    if(sql.includes('admin_account_request_break_glass'))return {rows:[]};
    if(sql.includes('deletion_scheduled_at, deletion_type, deletion_finalized_at FROM users'))return {rows:[target]};
    if(sql.includes('FOR UPDATE')&&sql.includes('restore_checked_at'))return {rows:[locked]};
    if(sql.includes('SELECT email, phone FROM users'))return {rows:[{email,phone}]};
    if(sql.includes('UPDATE users SET email = $1'))return {rowCount:1};
    if(sql.includes('UPDATE users SET deleted_at = NULL'))return {rowCount:allow?1:0};
    if(sql.includes('UPDATE admin_account_requests'))return {rows:[{...requestRow,status:'approved',decided_by:approverId,result_user_id:userId}]};
    throw Error('unexpected fixture SQL: '+sql);
  });
  return generateTokens({id:approverId,role:'super_admin',email:'admin-fixture@example.test'}).accessToken;
}
const queries=()=>mockQuery.mock.calls.map(([q])=>q);
beforeEach(()=>{ resetMocks(); sendNotification.mockClear(); logAdminAction.mockClear(); });

test('direct reactivation of deleted admin cannot bypass approval; preliminary active update rolls back',async()=>{
  const token=dbFixture(); const app=express();app.use(express.json());app.post('/api/admin/users/:userId/reactivate',requireSuperAdmin,rejectImpersonated,superCtrl.reactivateUser);
  const response=await request(app).post(`/api/admin/users/${userId}/reactivate`).set('Authorization',`Bearer ${token}`).send({notes:'Synthetic only'});
  expect(response.status).toBe(409);expect(response.body.code).toBe('user_contact_restore_unavailable');
  expect(queries()).toContain('ROLLBACK'); expect(queries()).not.toContain('COMMIT');
  expect(queries().some(q=>q.includes('SELECT email, phone FROM users'))).toBe(false);
  expect(queries().some(q=>q.includes('UPDATE users SET deleted_at = NULL'))).toBe(false);
  expect(logAdminAction).not.toHaveBeenCalled();expect(sendNotification).not.toHaveBeenCalled();
});

test('approved request executes same locked restoration as authorized admin, then commits audit and approval',async()=>{
  dbFixture();
  const out=await service.approveRequest({requestId:'request-fixture',approverId,freshAuth:{completedAt:now},req:{headers:{}}});
  expect(out.status).toBe('approved');expect(queries()).toContain('COMMIT');
  expect(queries().find(q=>q.includes('FOR UPDATE')&&q.includes('restore_checked_at'))).toContain('role');
  expect(queries().some(q=>q.includes('UPDATE users SET email = $1'))).toBe(true);
  expect(queries().some(q=>q.includes('UPDATE users SET deleted_at = NULL'))).toBe(true);
  expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({action:'user_restoration',targetId:userId}));
});

test('approved admin restore whose target role changed or final state compare fails rolls back request and repair',async()=>{
  for(const options of [{locked:pending({role:'customer'})},{allow:false}]){
    resetMocks();logAdminAction.mockClear();dbFixture(options);
    await expect(service.approveRequest({requestId:'request-fixture',approverId,freshAuth:{completedAt:now},req:{headers:{}}})).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
    expect(queries()).toContain('ROLLBACK');expect(queries()).not.toContain('COMMIT');
    expect(queries().some(q=>q.includes('UPDATE admin_account_requests'))).toBe(false);
    expect(logAdminAction).not.toHaveBeenCalled();
  }
});
