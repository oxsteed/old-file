'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../services/businessAuditLog',()=>({logBusinessAction:jest.fn()}));
jest.mock('../services/permissionsService',()=>({invalidateCache:jest.fn()}));
jest.mock('../services/access/accessService',()=>({bumpProjection:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/access/signupIntent',()=>({consumeIntent:jest.fn().mockResolvedValue(undefined)}));
const ctrl=require('../controllers/businessMembersController');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const express=require('express'),request=require('supertest');
const {authenticate,generateTokens}=require('../middleware/auth');
const requireEmailVerified=require('../middleware/requireEmailVerified');
const actor=generateUserId(),other=generateUserId(),email='current@example.test';
const account=userContactColumns(actor,{email,phone:null}),otherContact=userContactColumns(other,{email,phone:null});
const token=()=>`Bearer ${generateTokens({id:actor,email:'stale@example.test',role:'customer'}).accessToken}`;
const inviteId='42';
function app(){const a=express();a.get('/api/businesses/invitations',authenticate,requireEmailVerified,ctrl.listMyInvitations);a.post('/api/businesses/invitations/:id/accept',authenticate,requireEmailVerified,ctrl.acceptInvitation);a.post('/api/businesses/invitations/:id/decline',authenticate,requireEmailVerified,ctrl.declineInvitation);return a;}
function fixture({bound=null,verified=true,corrupt=false}={}){
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users WHERE id')&&sql.includes('FOR SHARE'))return{rows:[{...account,email_verified:verified,is_active:true,...(corrupt?{email_encrypted:otherContact.email_encrypted}:{})}]};
  if(sql.includes('FROM users u')||sql.includes('FROM users WHERE id'))return{rows:[{...account,role:'customer',email_verified:true,is_active:true}]};
  if(sql.includes('FROM business_members bm')&&sql.includes("bm.status    = 'pending'"))return{rows:bound===other?[]:[{id:inviteId}]};
  if(sql.includes('FROM business_members')&&sql.includes('rehire_owner_approval_required'))return{rows:bound===other?[]:[{id:inviteId}]};
  if(sql.includes('UPDATE business_members')&&sql.includes("SET status      = 'active'"))return{rows:bound===other?[]:[{id:inviteId,member_id:actor,business_id:17,role:'representative'}]};
  if(sql.includes('UPDATE business_members')&&sql.includes("SET status = 'revoked'"))return{rows:bound===other?[]:[{id:inviteId,business_id:17,role:'representative',invite_email:email}]};
  return{rows:[]};
 });
}
beforeEach(()=>resetMocks());
test.each(['list','accept','decline'])('strict actual verified member invite %s uses locked canonical current email, never bound-other',async action=>{
 for(const bound of [null,other]){
  resetMocks();fixture({bound});
  const a=app();const r=action==='list'?await request(a).get('/api/businesses/invitations').set('Authorization',token()):await request(a).post('/api/businesses/invitations/'+inviteId+'/'+action).set('Authorization',token());
  if(action==='list'){expect(r.status).toBe(200);expect(r.body.invitations).toHaveLength(bound===other?0:1);}
  else expect(r.status).toBe(bound===other?404:200);
  const accountRead=mockQuery.mock.calls.find(([s])=>s.includes('FOR SHARE'));expect(accountRead[0]).toContain('email_encrypted');expect(accountRead[0]).not.toMatch(/\bemail\b/);expect(accountRead[1]).toEqual([actor]);
  const selects=mockQuery.mock.calls.filter(([s])=>s.includes('invite_email')&&s.includes('member_id =')&&!s.includes('SELECT business_id'));
  expect(selects.length).toBeGreaterThan(0);for(const [sql,params] of selects){expect(sql).toMatch(/(?:bm\.)?member_id IS NULL/);expect(params).toContain(email);expect(params).not.toContain('stale@example.test');}
  const property=mockQuery.mock.calls.find(([s])=>s.includes('UPDATE property_staff_assignments'));
  if(action!=='list'&&bound===null){expect(property[0]).toMatch(/(?:a\.)?user_id IS NULL/);expect(property[1]).toContain(email);}else expect(property).toBeUndefined();
 }
});
test.each(['unverified','corrupt'])('strict current contact %s fails before invite reads or changes',async reason=>{
 fixture({verified:reason!=='unverified',corrupt:reason==='corrupt'});
 const r=await request(app()).post('/api/businesses/invitations/'+inviteId+'/accept').set('Authorization',token());expect(r.status).toBe(403);expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE business_members'))).toBe(false);
});
