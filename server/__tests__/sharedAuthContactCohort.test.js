'use strict';
// Full real middleware, real signed JWT and mounted Express route under
// synthetic scoped activation. The production source literal stays false.
jest.mock('../security/userContactReadActivation',()=>({...jest.requireActual('../security/userContactReadActivation'),sharedAuthReads:true}));
const express=require('express'),request=require('supertest'),jwt=require('jsonwebtoken');
const {mockQuery,resetMocks}=require('./setup'),revocation=require('../services/tokenRevocationService');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {authenticate,optionalAuth,authenticateIfPresent,parseAuthIdentity}=require('../middleware/auth');
const {sharedAuthContactRead,userContactRead}=require('../security/userContactRead');
const email='shared-auth@example.invalid',phone='+15550102222';
function fixture(){const id=generateUserId(),x=userContactColumns(id,{email,phone});return {id,role:'customer',is_active:true,email_verified:true,didit_status:'skipped',...x,email:'poisoned-legacy@example.invalid',phone:'+15559990000'};}
function emailOnly(row){const {phone,phone_encrypted,phone_blind_index,...safe}=row;return safe;}
function token(row,extra={}){return jwt.sign({typ:'access',sid:'fixture-session',id:row.id,role:'super_admin',email:'stale-token@example.invalid',...extra},process.env.JWT_SECRET,{algorithm:'HS256'});}
function app(middleware,{stale=false}={}){
 const a=express();if(stale)a.use((req,res,next)=>{req.user={id:'stale',role:'super_admin'};req.isAdmin=true;req.isSuperAdmin=true;req.isImpersonated=true;next();});
 a.get('/protected',middleware,(req,res)=>res.json({user:req.user||null,isAdmin:!!req.isAdmin,isSuperAdmin:!!req.isSuperAdmin,isImpersonated:!!req.isImpersonated,csrfIdentity:req.csrfIdentity||null,csrfSid:req.csrfSid||null}));return a;
}
beforeEach(()=>{resetMocks();revocation.isRevoked.mockResolvedValue(false);});
function assertNoMetadata(user){for(const k of ['email_encrypted','email_blind_index','phone_encrypted','phone_blind_index'])expect(user).not.toHaveProperty(k);}
test('real JWT required auth uses current encrypted contact/role; aggregate and shared source flags remain off',async()=>{
 expect(jest.requireActual('../security/userContactReadActivation')).toMatchObject({encryptedReads:false,primarySessionReads:true,recoveryReads:true,sharedAuthReads:false,verificationResendReads:true,userPasskeyChallengeBinding:false,userPasskeyPostVerifyCommit:false,adminAuthReads:false,adminProfileReads:false});
 expect(sharedAuthContactRead.encrypted).toBe(true);expect(userContactRead.encrypted).toBe(false);
 const row=fixture();mockQuery.mockResolvedValueOnce({rows:[row]});
 const r=await request(app(authenticate)).get('/protected').set('Authorization','Bearer '+token(row));
 expect(r.status).toBe(200);expect(r.body.user).toMatchObject({id:row.id,email,phone,role:'customer'});expect(r.body.isAdmin).toBe(false);assertNoMetadata(r.body.user);
 expect(mockQuery.mock.calls[0][0]).toContain('u.email_encrypted, u.email_blind_index, u.phone_encrypted, u.phone_blind_index');expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.(?:email|phone)\s*,/);expect(mockQuery.mock.calls[0][1]).toEqual([row.id]);
});
test('all three non-rejecting/guest-capable identity wrappers only read encrypted email, never phone',async()=>{
 const row=fixture();for(const middleware of [optionalAuth,authenticateIfPresent,parseAuthIdentity]){
  mockQuery.mockClear();mockQuery.mockResolvedValueOnce({rows:[emailOnly(row)]});
  const r=await request(app(middleware,{stale:true})).get('/protected').set('Cookie','oxsteed_access='+token(row));
  expect(r.status).toBe(200);expect(r.body.user).toMatchObject({id:row.id,email,role:'customer'});expect(r.body.user).not.toHaveProperty('phone');assertNoMetadata(r.body.user);expect(r.body.isAdmin).toBe(false);expect(r.body.isImpersonated).toBe(false);
  expect(mockQuery.mock.calls[0][0]).toContain('u.email_encrypted, u.email_blind_index');expect(mockQuery.mock.calls[0][0]).not.toMatch(/phone_encrypted|phone_blind_index|u\.email\s*,/);
  if(middleware===parseAuthIdentity)expect(r.body).toMatchObject({csrfIdentity:{id:row.id},csrfSid:'fixture-session'});
 }
});
test('corrupt/mismatched or duplicate strict identities deny without stale identity; valid CSRF proof stays separate',async()=>{
 const row=fixture(),bad={...row,email_encrypted:'corrupt'};
 for(const rows of [[bad],[{...row,id:generateUserId()}],[row,row]]){
  mockQuery.mockResolvedValueOnce({rows});
  const r=await request(app(authenticate,{stale:true})).get('/protected').set('Authorization','Bearer '+token(row));expect(r.status).toBe(401);
 }
 for(const middleware of [optionalAuth,parseAuthIdentity,authenticateIfPresent]){
  mockQuery.mockResolvedValueOnce({rows:[emailOnly(bad)]});
  const r=await request(app(middleware,{stale:true})).get('/protected').set('Cookie','oxsteed_access='+token(row));
  if(middleware===authenticateIfPresent){expect(r.status).toBe(401);expect(r.body.code).toBe('session_invalid');}
  else{expect(r.status).toBe(200);expect(r.body.user).toBeNull();expect(r.body.isAdmin).toBe(false);expect(r.body.isImpersonated).toBe(false);if(middleware===parseAuthIdentity)expect(r.body).toMatchObject({csrfIdentity:{id:row.id},csrfSid:'fixture-session'});}
 }
});
test('actual JWT access-type and revocation checks run before strict identity DB projection',async()=>{
 const row=fixture();revocation.isRevoked.mockResolvedValueOnce(true);
 const r=await request(app(authenticateIfPresent)).get('/protected').set('Authorization','Bearer '+token(row));expect(r.status).toBe(401);expect(mockQuery).not.toHaveBeenCalled();
 const mfa=await request(app(optionalAuth,{stale:true})).get('/protected').set('Authorization','Bearer '+token(row,{isMfaToken:true}));expect(mfa.status).toBe(200);expect(mfa.body.user).toBeNull();expect(mockQuery).not.toHaveBeenCalled();
});
