'use strict';
const express=require('express');
const request=require('supertest');
const jwt=require('jsonwebtoken');
const mockController=jest.fn((_req,res)=>res.json({fixtureReached:true}));
const mockAuth=jest.fn((req,res,next)=>{
  if(!req.get('x-fixture-user'))return res.sendStatus(401);
  req.user={id:'synthetic',role:req.get('x-fixture-role')||'customer'};
  if(req.get('x-fixture-practice'))req.user.practice_world_id='synthetic-world';
  if(req.get('x-fixture-impersonated'))req.isImpersonated=true;
  next();
});
jest.mock('../middleware/auth',()=>({authenticate:(...args)=>mockAuth(...args)}));
jest.mock('../controllers/clinicController',()=>new Proxy({},{get:()=>mockController}));
jest.mock('../controllers/clinicPharmacyController',()=>new Proxy({},{get:()=>mockController}));
jest.mock('../controllers/clinicBillingController',()=>new Proxy({},{get:()=>mockController}));
jest.mock('../controllers/clinicLabController',()=>new Proxy({},{get:()=>mockController}));
jest.mock('../controllers/clinicReminderController',()=>new Proxy({},{get:()=>mockController}));
const router=require('../routes/clinic');
const app=express();
app.use(express.json());
app.use('/api/clinic',router);
const saved=Object.fromEntries(['OXSTEED_CLINIC_RUNTIME_ENABLED','OXSTEED_APP_MODE','LAUNCH_GATE_DISABLED'].map(k=>[k,process.env[k]]));
afterAll(()=>{for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
beforeEach(()=>{
  for(const k of Object.keys(saved))delete process.env[k];
  mockAuth.mockClear();mockController.mockClear();
});
const base='/api/clinic';
const probe=()=>request(app).get(base+'/availability');
const ctx=r=>r.set('x-fixture-user','synthetic');
const endpoints=router.stack.filter(l=>l.route&&l.route.path!=='/availability').flatMap(l=>
  Object.keys(l.route.methods).map(m=>[m,l.route.path.replace(/:[a-zA-Z]+/g,'00000000-0000-0000-0000-000000000001')]));
test.each([undefined,'','false','1','TRUE','yes','invalid'])('default-off clinic rejects every mounted API before auth/controller (%s)',async value=>{
  if(value!==undefined)process.env.OXSTEED_CLINIC_RUNTIME_ENABLED=value;
  process.env.LAUNCH_GATE_DISABLED='true';
  expect(endpoints.length).toBeGreaterThan(50);
  for(const [method,path] of endpoints){
    const r=await ctx(request(app)[method](base+(path==='/'?'':path))).expect(503);
    expect(r.body).toEqual({code:'clinic_unavailable'});
    expect(r.headers['cache-control']).toBe('private, no-store');
  }
  expect((await probe().expect(200)).body).toEqual({available:false,provisioningAvailable:false});
  expect(mockAuth).not.toHaveBeenCalled();expect(mockController).not.toHaveBeenCalled();
});
test('literal runtime on never enables self-provisioning; only authenticated existing routes reach controller',async()=>{
  process.env.OXSTEED_CLINIC_RUNTIME_ENABLED='true';
  await probe().expect(401);
  expect((await ctx(probe()).expect(200)).body).toEqual({available:true,provisioningAvailable:false});
  for(const role of ['customer','admin','super_admin'])
    expect((await ctx(request(app).post(base)).set('x-fixture-role',role).expect(503)).body).toEqual({code:'clinic_provisioning_unavailable'});
  await request(app).get(base+'/mine').expect(401);
  expect(mockController).not.toHaveBeenCalled();
  const r=await ctx(request(app).get(base+'/mine')).expect(200);
  expect(r.body).toEqual({fixtureReached:true});
  expect(r.headers['cache-control']).toBe('private, no-store');
  expect(mockController).toHaveBeenCalledTimes(1);
});
test.each(['practice',' PRACTICE ','unknown'])('runtime cannot launch in nonstandard application mode %s',async mode=>{
  process.env.OXSTEED_CLINIC_RUNTIME_ENABLED='true';process.env.OXSTEED_APP_MODE=mode;
  await ctx(request(app).get(base+'/mine')).expect(503);
  expect((await probe().expect(200)).body.available).toBe(false);
  expect(mockAuth).not.toHaveBeenCalled();expect(mockController).not.toHaveBeenCalled();
});
test('enabled runtime rejects impersonation and actual practice world/persona markers in both credentials and user context',async()=>{
  process.env.OXSTEED_CLINIC_RUNTIME_ENABLED='true';
  const token=jwt.sign({practice_world_id:'synthetic-world',practice_persona:'guest'},'synthetic-test-only');
  const roleToken=jwt.sign({impersonation:true},'synthetic-test-only');
  for(const headers of [
    {'x-fixture-impersonated':'yes'}, {'x-fixture-practice':'yes'},
    {authorization:'Bearer '+token},{cookie:'oxsteed_access='+encodeURIComponent(token)},
    {authorization:'Bearer '+roleToken},{cookie:'oxsteed_access='+encodeURIComponent(roleToken)},
  ]){
    for(const [method,path] of [['get','/availability'],['get','/mine'],['post','/00000000-0000-0000-0000-000000000001/patients']]){
      const r=await ctx(request(app)[method](base+path)).set(headers).expect(403);
      expect(r.headers['cache-control']).toBe('private, no-store');
    }
  }
  expect(mockController).not.toHaveBeenCalled();
});

test('legacy query lookups cannot reach a controller; POST only and no-store',async()=>{
  process.env.OXSTEED_CLINIC_RUNTIME_ENABLED='true';
  for(const key of ['phone','code']){
    const path=base+'/00000000-0000-0000-0000-000000000001/patients/by-'+key;
    const legacy=await ctx(request(app).get(path).query({[key]:'synthetic'})).expect(405);
    expect(legacy.headers.allow).toBe('POST');expect(legacy.headers['cache-control']).toBe('private, no-store');
    expect(legacy.body).toEqual({code:'clinic_lookup_post_required'});
    const next=await ctx(request(app).post(path).set('Content-Type','application/json').send(JSON.stringify({[key]:'synthetic'}))).expect(200);
    expect(next.headers['cache-control']).toBe('private, no-store');
  }
  expect(mockController).toHaveBeenCalledTimes(2);
});
