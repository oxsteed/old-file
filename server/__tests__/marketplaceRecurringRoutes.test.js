'use strict';
const express=require('express');
const request=require('supertest');
jest.mock('../db',()=>({query:jest.fn()}));
const db=require('../db');
const actor='11111111-1111-4111-8111-111111111111';
jest.mock('../middleware/auth',()=>({requireAuth:(req,res,next)=>{
 if(req.get('x-fixture-auth')!=='yes')return res.sendStatus(401);
 req.user={id:'11111111-1111-4111-8111-111111111111'};
 if(req.get('x-fixture-impersonation')==='yes')req.isImpersonated=true;
 next();
}}));
jest.mock('../middleware/rateLimiter',()=>({strictLimiter:(_req,_res,next)=>next()}));
jest.mock('../services/marketplaceRecurringReconciliation',()=>({reconcile:jest.fn(),cancel:jest.fn(),listForOrder:jest.fn()}));
const service=require('../services/marketplaceRecurringReconciliation');
const {AppError}=require('../utils/apiError');
function app(){const a=express();a.use(express.json());a.use('/api/products',require('../routes/apiProducts'));a.get('/probe',require('../middleware/apiKeyValidator').validateApiKey,(_r,res)=>res.json({ok:true}));return a;}
beforeEach(()=>jest.clearAllMocks());
test('explicit recurring enrollment is unavailable and cannot call provider',async()=>{
 const response=await request(app()).post('/api/products/11/subscribe').set('x-fixture-auth','yes').send({billingType:'recurring',orderId:21,orderItemId:31});
 expect(response.status).toBe(503);expect(response.body.code).toBe('marketplace_recurring_enrollment_unavailable');
 expect(service.reconcile).not.toHaveBeenCalled();expect(service.cancel).not.toHaveBeenCalled();
});
test('reconciliation and cancellation derive actor from authenticated session and deny impersonation',async()=>{
 const endpoint='/api/products/11/recurring/cancel',body={actorId:'untrusted',orderItemId:'31',subscriptionRowId:'41',confirmPeriodEnd:true};
 expect((await request(app()).post(endpoint).send(body)).status).toBe(401);
 expect((await request(app()).post(endpoint).set('x-fixture-auth','yes').set('x-fixture-impersonation','yes').send(body)).status).toBe(403);
 expect(service.cancel).not.toHaveBeenCalled();
 service.cancel.mockResolvedValueOnce({status:'ending',cancelAtPeriodEnd:true,entitlementGranted:false});
 const response=await request(app()).post(endpoint).set('x-fixture-auth','yes').send(body);
 expect(response.status).toBe(200);expect(response.headers['cache-control']).toBe('no-store');
 expect(service.cancel).toHaveBeenCalledWith(expect.anything(),{actorId:actor,apiProductId:'11',orderItemId:'31',subscriptionRowId:'41'});
 expect(response.body.data.entitlementGranted).toBe(false);
 service.reconcile.mockRejectedValueOnce(new AppError('Not verified',503,'marketplace_recurring_unavailable'));
 const denied=await request(app()).post('/api/products/11/recurring/reconcile').set('x-fixture-auth','yes').send(body);
 expect(denied.status).toBe(503);expect(denied.body.code).toBe('marketplace_recurring_unavailable');
});

test('buyer evidence is authenticated, scoped, no-store and cancellation requires explicit confirmation',async()=>{
 const endpoint='/api/products/orders/21/recurring';
 expect((await request(app()).get(endpoint)).status).toBe(401);
 expect((await request(app()).get(endpoint).set('x-fixture-auth','yes').set('x-fixture-impersonation','yes')).status).toBe(403);
 service.listForOrder.mockResolvedValueOnce({enabled:true,items:[]});
 const result=await request(app()).get(endpoint).set('x-fixture-auth','yes');
 expect(result.status).toBe(200);expect(result.headers['cache-control']).toBe('no-store');
 expect(service.listForOrder).toHaveBeenCalledWith(expect.anything(),{actorId:actor,orderId:'21'});
 const rejected=await request(app()).post('/api/products/11/recurring/cancel').set('x-fixture-auth','yes').send({orderItemId:'31',subscriptionRowId:'41'});
 expect(rejected.status).toBe(400);expect(service.cancel).not.toHaveBeenCalled();
});

test('unlinked recurring product buyer key issuance and existing key use both refuse without entitlement',async()=>{
 db.query.mockReset().mockResolvedValueOnce({rows:[{id:11,pricing_type:'recurring',marketplace_product_id:null}]})
 .mockResolvedValueOnce({rows:[{allowed:false}]});
 const denied=await request(app()).post('/api/products/11/keys/generate').set('x-fixture-auth','yes').send({});
 expect(denied.status).toBe(403);expect(db.query).toHaveBeenCalledTimes(2);
 expect(db.query.mock.calls[1][0]).toContain("pricing_type IS DISTINCT FROM 'recurring'");
 db.query.mockReset().mockResolvedValueOnce({rows:[{id:3,pricing_type:'recurring',marketplace_product_id:null,digital_entitled:false}]});
 expect((await request(app()).get('/probe').set('X-API-Key','synthetic')).status).toBe(403);
 expect(db.query).toHaveBeenCalledTimes(1);
 db.query.mockReset().mockResolvedValueOnce({rows:[{id:3,pricing_type:'recurring',marketplace_product_id:null,digital_entitled:true}]})
 .mockResolvedValueOnce({rowCount:1});
 expect((await request(app()).get('/probe').set('X-API-Key','synthetic')).status).toBe(200);
});
