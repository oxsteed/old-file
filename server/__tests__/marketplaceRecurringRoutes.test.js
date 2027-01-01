'use strict';
const express=require('express');
const request=require('supertest');
const actor='11111111-1111-4111-8111-111111111111';
jest.mock('../middleware/auth',()=>({requireAuth:(req,res,next)=>{
 if(req.get('x-fixture-auth')!=='yes')return res.sendStatus(401);
 req.user={id:'11111111-1111-4111-8111-111111111111'};
 if(req.get('x-fixture-impersonation')==='yes')req.isImpersonated=true;
 next();
}}));
jest.mock('../middleware/rateLimiter',()=>({strictLimiter:(_req,_res,next)=>next()}));
jest.mock('../services/marketplaceRecurringReconciliation',()=>({reconcile:jest.fn(),cancel:jest.fn()}));
const service=require('../services/marketplaceRecurringReconciliation');
const {AppError}=require('../utils/apiError');
function app(){const a=express();a.use(express.json());a.use('/api/products',require('../routes/apiProducts'));return a;}
beforeEach(()=>jest.clearAllMocks());
test('explicit recurring enrollment is unavailable and cannot call provider',async()=>{
 const response=await request(app()).post('/api/products/11/subscribe').set('x-fixture-auth','yes').send({billingType:'recurring',orderId:21,orderItemId:31});
 expect(response.status).toBe(503);expect(response.body.code).toBe('marketplace_recurring_enrollment_unavailable');
 expect(service.reconcile).not.toHaveBeenCalled();expect(service.cancel).not.toHaveBeenCalled();
});
test('reconciliation and cancellation derive actor from authenticated session and deny impersonation',async()=>{
 const endpoint='/api/products/11/recurring/cancel',body={actorId:'untrusted',orderItemId:'31',subscriptionRowId:'41'};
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
