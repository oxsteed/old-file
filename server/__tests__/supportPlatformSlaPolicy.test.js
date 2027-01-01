'use strict';
const express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const {errorHandler}=require('../middleware/errorHandler');
const mockAudit=jest.fn(async()=>{});
jest.mock('../services/auditService',()=>({logAdminAction:(...args)=>mockAudit(...args)}));
jest.mock('../middleware/adminAuth',()=>({requireSuperAdmin:(req,res,next)=>{if(req.get('x-role')!=='super_admin')return res.sendStatus(403);req.user={id:'00000000-0000-4000-8000-000000000001',role:'super_admin'};req.isImpersonated=req.get('x-impersonated')==='yes';next();}}));
jest.mock('../middleware/requireSensitiveReauth',()=>({requireSensitiveReauth:(req,res,next)=>{if(req.get('x-step')!=='fresh')return res.status(401).json({code:'reauth_totp_required'});delete req.body.currentPassword;delete req.body.totpCode;next();}}));
jest.mock('../middleware/rateLimiter',()=>({strictLimiter:(req,res,next)=>next()}));
const router=require('../routes/supportPlatformSlaPolicy'),policy=require('../services/supportPlatformSlaPolicy');
const app=express();app.use(express.json());app.use('/policy',router);app.use(errorHandler);
const auth=r=>r.set('x-role','super_admin').set('x-step','fresh');
const body={confirm:true,expectedVersion:null,claimMinutes:30,firstResponseMinutes:60,resolutionHours:12};
const key='/policy/safety/urgent';
beforeEach(()=>{resetMocks();mockAudit.mockClear();});
test('actual mounted policy router rejects regular admin and impersonated session; no step-up means no write',async()=>{
 expect((await request(app).get('/policy').set('x-role','admin')).status).toBe(403);
 expect((await auth(request(app).get('/policy')).set('x-impersonated','yes')).status).toBe(403);
 expect((await request(app).put(key).set('x-role','super_admin').send(body)).status).toBe(401);
 expect(mockQuery).not.toHaveBeenCalled();expect(mockAudit).not.toHaveBeenCalled();
});
test('policy GET reads same canonical 36-cell resolver and never fabricates fallback',async()=>{
 mockQuery.mockResolvedValue({rows:policy.AREAS.flatMap(area=>policy.PRIORITIES.map(priority=>({area,priority,claim_minutes:60,first_response_minutes:60,resolution_hours:12,baseline_claim_minutes:60,baseline_first_response_minutes:60,baseline_resolution_hours:12,version:null})))});
 const ok=await auth(request(app).get('/policy'));expect(ok.status).toBe(200);expect(ok.body.policies).toHaveLength(36);expect(ok.body.policies[0].baseline).toEqual({claimMinutes:60,firstResponseMinutes:60,resolutionHours:12});expect(ok.headers['cache-control']).toBe('no-store');
 expect(mockQuery.mock.calls[0][0]).toContain('support_sla_policy(NULL::integer,a.area,a.area,p.priority)');
 mockQuery.mockResolvedValue({rows:[]});expect((await auth(request(app).get('/policy'))).status).toBe(503);
});
test('literal business picker exposes only names and IDs, uses bounded parameterized escaped search',async()=>{
 mockQuery.mockResolvedValue({rows:[{id:7,business_name:'Fixture'}]});
 const ok=await auth(request(app).get('/policy/businesses').query({search:'__% Test'}));expect(ok.body).toEqual({businesses:[{id:7,business_name:'Fixture'}]});
 const [sql,params]=mockQuery.mock.calls[0];expect(sql).toContain('SELECT id,business_name FROM businesses');expect(sql).toContain('LIMIT 20');expect(sql).not.toMatch(/email|phone|address/i);expect(params[0]).toBe('%\\_\\_\\% Test%');
});
test('invalid ordering, unsafe safety caps, implicit and unknown policy keys refuse before transaction',async()=>{
 for(const payload of [{...body,confirm:false},{...body,claimMinutes:90},{...body,resolutionHours:0},{...body,firstResponseMinutes:61},{...body,recipient:'user'}]){
  expect((await auth(request(app).put(key)).send(payload)).status).toBe(400);
 }
 expect((await auth(request(app).put('/policy/safety/critical')).send(body)).status).toBe(400);
 expect(mockQuery).not.toHaveBeenCalled();
});
test('exact create-only save, audit bound to transaction, stale write and racing creation refuse',async()=>{
 const saved={area:'safety',priority:'urgent',claim_minutes:30,first_response_minutes:60,resolution_hours:12,version:'2030-01-01 00:00:00+00'};
 mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{claim_minutes:60,first_response_minutes:60,resolution_hours:12}]}).mockResolvedValueOnce({rowCount:1,rows:[saved]});
 const ok=await auth(request(app).put(key)).send({...body,currentPassword:'synthetic',totpCode:'111111'});
 expect(ok.status).toBe(200);expect(ok.body.saved).toEqual(saved);
 expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({targetKey:'safety:urgent',before:null,after:saved,client:expect.any(Object),throwOnError:true}));
 mockQuery.mockClear();mockAudit.mockClear();mockQuery.mockResolvedValueOnce({rows:[saved]});
 expect((await auth(request(app).put(key)).send(body)).status).toBe(409);expect(mockAudit).not.toHaveBeenCalled();
 mockQuery.mockClear();mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{claim_minutes:60,first_response_minutes:60,resolution_hours:12}]}).mockResolvedValueOnce({rows:[],rowCount:0});
 expect((await auth(request(app).put(key)).send(body)).status).toBe(409);
});
test('reset only exact observed override; audit failure is never reported successful',async()=>{
 const previous={area:'safety',priority:'urgent',claim_minutes:30,first_response_minutes:60,resolution_hours:12,version:'2030-01-01 00:00:00+00'};
 mockQuery.mockResolvedValueOnce({rows:[previous]}).mockResolvedValueOnce({rows:[{claim_minutes:60,first_response_minutes:60,resolution_hours:12}]}).mockResolvedValueOnce({rows:[{area:'safety',priority:'urgent'}],rowCount:1});
 mockAudit.mockRejectedValueOnce(new Error('audit unavailable'));
 expect((await auth(request(app).put(key)).send({reset:true,confirm:true,expectedVersion:previous.version,expectedBaseline:{claimMinutes:60,firstResponseMinutes:60,resolutionHours:12}})).status).toBe(500);
 expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({action:'support_sla_policy_reset',before:previous,after:{area:'safety',priority:'urgent',source:'legacy',baseline:{claimMinutes:60,firstResponseMinutes:60,resolutionHours:12}}}));
});

test('reviewed override cannot extend existing baseline promise',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{claim_minutes:60,first_response_minutes:60,resolution_hours:12}]});
 const response=await auth(request(app).put('/policy/technical/urgent')).send({...body,firstResponseMinutes:90});
 expect(response.status).toBe(400);expect(mockAudit).not.toHaveBeenCalled();expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('reset refuses stale reviewed baseline without deleting or auditing',async()=>{
 const previous={area:'safety',priority:'urgent',claim_minutes:30,first_response_minutes:60,resolution_hours:12,version:'2030-01-01T00:00:00.000001Z'};
 mockQuery.mockResolvedValueOnce({rows:[previous]}).mockResolvedValueOnce({rows:[{claim_minutes:60,first_response_minutes:60,resolution_hours:12}]});
 const res=await auth(request(app).put(key)).send({reset:true,confirm:true,expectedVersion:previous.version,
  expectedBaseline:{claimMinutes:60,firstResponseMinutes:60,resolutionHours:24}});
 expect(res.status).toBe(409);
 expect(mockQuery.mock.calls.some(([sql])=>/DELETE FROM support_platform_sla_overrides/.test(sql))).toBe(false);
 expect(mockAudit).not.toHaveBeenCalled();
});
