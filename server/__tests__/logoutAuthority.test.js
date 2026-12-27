'use strict';

// Synthetic fixture route only: no actual accounts, tokens or sign-outs.
const {mockQuery,resetMocks}=require('./setup');
// Exercise real transaction wrapper against the suite's fake PG client.
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
const express=require('express');
const request=require('supertest');
const jwt=require('jsonwebtoken');
const crypto=require('crypto');
const revocation=require('../services/tokenRevocationService');
const support=require('../services/supportChatThreads');
const csrf=require('../middleware/csrf');
const authRoutes=require('../routes/auth');
const A='00000000-0000-4000-8000-0000000000a1',B='00000000-0000-4000-8000-0000000000b1';
const SA='fixture-sid-a',SB='fixture-sid-b',OTHER='fixture-unrelated-sid';
const refresh='fixture-refresh-only';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const sign=(payload,options={})=>jwt.sign(payload,process.env.JWT_SECRET,{algorithm:'HS256',expiresIn:'15m',...options});
const access=(id=A,sid=SA)=>sign({id,typ:'access',sid,jti:crypto.randomUUID()});
function app({identity=null}={}) {
 const a=express();a.use(express.json());
 if(identity) a.use((req,_res,next)=>{req.csrfIdentity={id:identity.id};req.csrfSid=identity.sid;next();});
 a.use('/api/auth',authRoutes);return a;
}
let clear;
beforeEach(()=>{
 resetMocks();jest.clearAllMocks();revocation.isRevoked.mockResolvedValue(false);
 revocation.revokeAllUserTokens.mockResolvedValue(undefined);revocation.revokeRefreshToken.mockResolvedValue(undefined);
 revocation.revokeAccessToken.mockResolvedValue(undefined);
 clear=jest.spyOn(support,'clearSupportThread').mockResolvedValue(undefined);
});
afterEach(()=>clear.mockRestore());
const globalWrites=()=>mockQuery.mock.calls.filter(([sql])=>/UPDATE sessions.*WHERE user_id/.test(String(sql)));
const bearerWrites=()=>mockQuery.mock.calls.filter(([sql])=>String(sql).includes('WHERE user_id::text'));
function expectNoAuthority() {
 expect(globalWrites()).toHaveLength(0);
 expect(bearerWrites()).toHaveLength(0);
 expect(revocation.revokeAllUserTokens).not.toHaveBeenCalled();
 expect(revocation.revokeAccessToken).not.toHaveBeenCalled();
 expect(clear).not.toHaveBeenCalled();
}
function fixtureRefresh(row) {
 mockQuery.mockImplementation(async(sql,params)=>{
  if(String(sql).includes('WHERE refresh_token')) {
   expect(params).toEqual([hash(refresh)]);
   // Simulate the actual semantics of the current-row predicate.
   if(String(sql).includes('is_valid IS TRUE') && (row.is_valid!==true||row.is_revoked===true||
      (row.expires_at&&row.expires_at<=new Date())||(row.absolute_expires_at&&row.absolute_expires_at<=new Date()))) return {rows:[]};
   return {rows:[row]};
  }
  return {rows:[{id:'1'}]};
 });
}
function live(over={}) {return {id:'1',user_id:A,csrf_sid:SA,is_valid:true,is_revoked:false,expires_at:new Date(Date.now()+60000),absolute_expires_at:null,...over};}
test.each([
 ['refresh',{id:A,type:'refresh'}],['MFA',{id:A,isMfaToken:true}],
 ['passkey',{id:A,isPasskeyToken:true,typ:'passkey_login',aud:'oxsteed:passkey-login'}],
 ['internal',{id:A,isInternalAccessToken:true}],
 ['unlabelled',{id:A}],['impersonation',{id:A,typ:'access',impersonation:true,impersonated_by:B,jti:'fixture-jti'}],
])('non-session-authority %s bearer only clears local credentials',async(_label,payload)=>{
 const res=await request(app()).post('/api/auth/logout').set('Authorization','Bearer '+sign(payload)).send({});
 expect(res.status).toBe(200);expect(res.body).toEqual({message:'Logged out'});
 expect(res.headers['set-cookie'].join(';')).toContain('oxsteed_access=;');
 expectNoAuthority();
});
test('wrong algorithm access-shaped bearer cannot authorize session mutation',async()=>{
 const token=jwt.sign({id:A,typ:'access',sid:SA,jti:crypto.randomUUID()},process.env.JWT_SECRET,{algorithm:'HS384',expiresIn:'15m'});
 const res=await request(app()).post('/api/auth/logout').set('Authorization','Bearer '+token).send({});
 expect(res.status).toBe(200);expectNoAuthority();
 expect(revocation.isRevoked).not.toHaveBeenCalled();
});
test('current access bearer-only keeps all-session behavior and accepted SID only',async()=>{
 const current=await csrf.getOrGenerateToken(A,SA), unrelated=await csrf.getOrGenerateToken(A,OTHER);
 mockQuery.mockResolvedValue({rows:[{id:'1'}]});
 const token=access();
 const res=await request(app({identity:{id:A,sid:OTHER}})).post('/api/auth/logout').set('Authorization','Bearer '+token).send({});
 expect(res.status).toBe(200);
 expect(revocation.isRevoked).toHaveBeenCalledWith(hash(token),A,expect.any(Number));
 expect(bearerWrites()).toHaveLength(1);
 expect(revocation.revokeAllUserTokens).toHaveBeenCalledWith(A);
 expect(clear).toHaveBeenCalledWith(A);
 expect(await csrf.validateToken(A,current,SA)).toBe(false);
 expect(await csrf.validateToken(A,unrelated,OTHER)).toBe(true);
});
test('already revoked access has no session authority and idempotently clears local cookies',async()=>{
 revocation.isRevoked.mockResolvedValue(true);
 const res=await request(app()).post('/api/auth/logout').set('Authorization','Bearer '+access()).send({});
 expect(res.status).toBe(200);expectNoAuthority();
});
test('revocation store failure blocks bearer mutation',async()=>{
 revocation.isRevoked.mockRejectedValue(Object.assign(new Error('fixture unavailable'),{code:'token_revocation_unavailable'}));
 const res=await request(app()).post('/api/auth/logout').set('Authorization','Bearer '+access()).send({});
 expect(res.status).toBe(500);expectNoAuthority();
});
test.each([['same-owner',()=>access()],['other-owner',()=>access(B,SB)],['invalid',()=> 'invalid-fixture'],['impersonation',()=>sign({id:B,typ:'access',impersonation:true,impersonated_by:A,jti:'fixture-jti'})]])(
 'native valid refresh remains authoritative with %s bearer',async(_label,token)=>{
  fixtureRefresh(live());
  const other=await csrf.getOrGenerateToken(B,SB);
  const res=await request(app({identity:{id:B,sid:SB}})).post('/api/auth/logout')
    .set('X-OxSteed-Client','android').set('Authorization','Bearer '+token()).send({refreshToken:refresh});
  expect(res.status).toBe(200);
  expect(revocation.revokeRefreshToken).toHaveBeenCalledWith(hash(refresh));
  expect(revocation.revokeAllUserTokens).toHaveBeenCalledTimes(1);
  expect(revocation.revokeAllUserTokens).toHaveBeenCalledWith(A);
  expect(clear).toHaveBeenCalledWith(A);
  expect(await csrf.validateToken(B,other,SB)).toBe(true);
  expect(bearerWrites()).toHaveLength(0);
 });
test('browser refresh cookie with legacy nullable expiry and CSRF SID preserves exact scope',async()=>{
 fixtureRefresh(live({csrf_sid:null,expires_at:null,is_revoked:null}));
 const legacy=await csrf.getOrGenerateToken(A,null),current=await csrf.getOrGenerateToken(A,SA);
 const res=await request(app({identity:{id:B,sid:SB}})).post('/api/auth/logout')
  .set('Cookie','oxsteed_rt='+refresh).send({});
 expect(res.status).toBe(200);
 expect(revocation.revokeAllUserTokens).toHaveBeenCalledWith(A);
 expect(await csrf.getOrGenerateToken(A,null)).not.toBe(legacy);
 expect(await csrf.validateToken(A,current,SA)).toBe(true);
});
test.each([
 {is_valid:false},{is_revoked:true},{expires_at:new Date(0)},{absolute_expires_at:new Date(0)},
])('refresh replay/expiry cannot authorize all-session mutation (%p)',async(over)=>{
 fixtureRefresh(live(over));
 const res=await request(app()).post('/api/auth/logout').send({refreshToken:refresh});
 expect(res.status).toBe(200);expectNoAuthority();
 expect(revocation.revokeRefreshToken).not.toHaveBeenCalled();
});
test('unmatched refresh does not block a different independently current bearer',async()=>{
 fixtureRefresh(live({is_valid:false}));
 const token=access(B,SB);
 const res=await request(app()).post('/api/auth/logout').set('Authorization','Bearer '+token).send({refreshToken:refresh});
 expect(res.status).toBe(200);
 expect(revocation.isRevoked).toHaveBeenCalledWith(hash(token),B,expect.any(Number));
 expect(bearerWrites()).toHaveLength(1);
 expect(revocation.revokeAllUserTokens).toHaveBeenCalledWith(B);
 expect(revocation.revokeRefreshToken).not.toHaveBeenCalled();
 expect(clear).toHaveBeenCalledWith(B);
});
test.each([A,B])('ambiguous refresh claim rolls back without revocation or scope mutation (%s)',async(secondUser)=>{
 const firstCsrf=await csrf.getOrGenerateToken(A,SA);
 const secondCsrf=await csrf.getOrGenerateToken(secondUser,SB);
 mockQuery.mockImplementation(async(sql)=>{
  if(String(sql).includes('WHERE refresh_token')) return {rows:[live(),live({id:'2',user_id:secondUser,csrf_sid:SB})]};
  return {rows:[]};
 });
 const res=await request(app()).post('/api/auth/logout').set('Authorization','Bearer '+access(B,SB)).send({refreshToken:refresh});
 expect(res.status).toBe(500);
 expect(res.body).toEqual({error:'Logout failed'});
 expect(mockQuery.mock.calls.map(([sql])=>sql)).toContain('ROLLBACK');
 expect(mockQuery.mock.calls.map(([sql])=>sql)).not.toContain('COMMIT');
 expectNoAuthority();
 expect(revocation.revokeRefreshToken).not.toHaveBeenCalled();
 expect(revocation.isRevoked).not.toHaveBeenCalled();
 expect(await csrf.validateToken(A,firstCsrf,SA)).toBe(true);
 expect(await csrf.validateToken(secondUser,secondCsrf,SB)).toBe(true);
});
test('refresh global marker failure rolls back actual transaction wrapper; valid retry can complete',async()=>{
 let active=true,claimed=false;
 mockQuery.mockImplementation(async(sql)=>{
  if(sql==='BEGIN'){claimed=false;return{rows:[]};}
  if(sql==='ROLLBACK'){claimed=false;return{rows:[]};}
  if(sql==='COMMIT'){if(claimed)active=false;return{rows:[]};}
  if(String(sql).includes('WHERE refresh_token')) {
   if(!active)return{rows:[]};
   claimed=true;return{rows:[live()]};
  }
  return{rows:[]};
 });
 const down=Object.assign(new Error('fixture marker unavailable'),{code:'token_revocation_unavailable'});
 revocation.revokeAllUserTokens.mockRejectedValueOnce(down);
 const logout=()=>request(app()).post('/api/auth/logout').send({refreshToken:refresh});
 const first=await logout();
 expect(first.status).toBe(500);expect(active).toBe(true);
 expect(mockQuery.mock.calls.map(([sql])=>sql)).toContain('ROLLBACK');
 expect(revocation.revokeRefreshToken).not.toHaveBeenCalled();
 expect(clear).not.toHaveBeenCalled();
 const retry=await logout();
 expect(retry.status).toBe(200);expect(active).toBe(false);
 const markerOrder=revocation.revokeAllUserTokens.mock.invocationCallOrder.at(-1);
 const refreshOrder=revocation.revokeRefreshToken.mock.invocationCallOrder.at(-1);
 const commitIndex=mockQuery.mock.calls.findIndex(([sql])=>sql==='COMMIT');
 expect(markerOrder).toBeLessThan(refreshOrder);
 expect(refreshOrder).toBeLessThan(mockQuery.mock.invocationCallOrder[commitIndex]);
 const repeated=await logout();
 expect(repeated.status).toBe(200);
 expect(revocation.revokeAllUserTokens).toHaveBeenCalledTimes(2);
 expect(revocation.revokeRefreshToken).toHaveBeenCalledTimes(1);
});
test('bearer marker failure leaves per-token revocation unconsumed and retry succeeds',async()=>{
 mockQuery.mockResolvedValue({rows:[{id:'1'}]});
 const token=access();
 revocation.revokeAllUserTokens.mockRejectedValueOnce(Object.assign(new Error('fixture marker unavailable'),{code:'token_revocation_unavailable'}));
 const logout=()=>request(app()).post('/api/auth/logout').set('Authorization','Bearer '+token).send({});
 expect((await logout()).status).toBe(500);
 expect(revocation.revokeAccessToken).not.toHaveBeenCalled();
 expect(clear).not.toHaveBeenCalled();
 expect((await logout()).status).toBe(200);
 expect(revocation.revokeAllUserTokens.mock.invocationCallOrder.at(-1)).toBeLessThan(revocation.revokeAccessToken.mock.invocationCallOrder.at(-1));
});
test('unknown/expired/malformed credentials remain idempotent; missing both retains 400',async()=>{
 for(const token of ['invalid-fixture',sign({id:A,typ:'access',sid:SA},{expiresIn:-1})]) {
  const res=await request(app()).post('/api/auth/logout').set('Authorization','Bearer '+token).send({});
  expect(res.status).toBe(200);expectNoAuthority();
 }
 const malformed=await request(app()).post('/api/auth/logout').send({refreshToken:{invalid:true}});
 expect(malformed.status).toBe(200);expectNoAuthority();
 const missing=await request(app()).post('/api/auth/logout').send({});
 expect(missing.status).toBe(400);
});
