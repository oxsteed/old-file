'use strict';
// Actual Express route wiring; synthetic auth/permission/step-up boundaries.
require('./setup');
const express=require('express'),request=require('supertest');
jest.mock('../services/marketplaceRetailSettlementReview',()=>({listReviews:jest.fn(async()=>({enabled:true,payoutEnabled:false,entries:[]})),propose:jest.fn(async()=>({state:'pending_review'})),decide:jest.fn(async()=>({state:'evidence_confirmed'}))}));
jest.mock('../middleware/auth',()=>{const original=jest.requireActual('../middleware/auth');const authenticate=(req,res,next)=>{if(!req.headers['x-role'])return res.sendStatus(401);req.user={id:'synthetic-actor',role:req.headers['x-role']};req.isImpersonated=req.headers['x-impersonated']==='yes';next();};return {...original,authenticate,requireAuth:authenticate};});
jest.mock('../middleware/adminAuth',()=>{const pass=(req,res,next)=>next();return {...jest.requireActual('../middleware/adminAuth'),requireAdmin:pass,requireSuperAdmin:(req,res,next)=>req.user?.role==='super_admin'?next():res.sendStatus(403),requirePermission:grant=>(req,res,next)=>String(req.headers['x-grants']||'').split(',').includes(grant)?next():res.sendStatus(403)};});
jest.mock('../middleware/requireBusinessAccess',()=>options=>(req,res,next)=>{if(options.minRole==='owner'&&(req.user?.role!=='owner'||req.params.businessId!=='4'))return res.sendStatus(403);req.business={id:4};next();});
jest.mock('../middleware/requirePermission',()=>grant=>(req,res,next)=>String(req.headers['x-grants']||'').split(',').includes(grant)?next():res.sendStatus(403));
jest.mock('../middleware/requireSensitiveReauth',()=>({requireSensitiveReauth:(req,res,next)=>{if(req.headers['x-stepup']!=='verified')return res.sendStatus(401);delete req.body.currentPassword;delete req.body.totpCode;return next();}}));
const review=require('../services/marketplaceRetailSettlementReview'),app=express();
app.use(express.json());
app.use('/credit-cashback',require('../routes/creditCashbackStations'));
app.use('/businesses',require('../routes/businessProducts'));
app.use((error,req,res,next)=>res.status(error.statusCode||500).json({code:error.code}));
const base='/credit-cashback/admin/retail-settlement-reviews';
beforeEach(()=>jest.clearAllMocks());
test('actual admin get requires super-admin financial read and no impersonation',async()=>{
 await request(app).get(base).expect(401);await request(app).get(base).set('x-role','admin').set('x-grants','view_financials').expect(403);
 await request(app).get(base).set('x-role','super_admin').expect(403);
 await request(app).get(base).set('x-role','super_admin').set('x-grants','view_financials').set('x-impersonated','yes').expect(403);
 await request(app).get(base).set('x-role','super_admin').set('x-grants','view_financials').expect('Cache-Control','no-store').expect(200);
 expect(review.listReviews).toHaveBeenCalledTimes(1);
});
test('actual propose requires write grant + reauth, strips secrets before service',async()=>{
 const payload={evidenceHash:'a'.repeat(64),confirm:true,currentPassword:'synthetic',totpCode:'123456'};
 await request(app).post(base+'/11/propose').set('x-role','super_admin').set('x-grants','view_financials').send(payload).expect(403);
 await request(app).post(base+'/11/propose').set('x-role','super_admin').set('x-grants','manage_financials').send(payload).expect(401);
 await request(app).post(base+'/11/propose').set('x-role','super_admin').set('x-grants','manage_financials').set('x-stepup','verified').send(payload).expect(201);
 expect(review.propose).toHaveBeenCalledTimes(1);expect(review.propose.mock.calls[0].slice(1)).toEqual(['11',{evidenceHash:'a'.repeat(64),confirm:true}]);
});
test('owner only reads exact business scope; merchant never receives write enable',async()=>{
 const path='/businesses/4/retail-settlement-statement';
 await request(app).get(path).set('x-role','manager').set('x-grants','payouts.view').expect(403);
 await request(app).get('/businesses/5/retail-settlement-statement').set('x-role','owner').set('x-grants','payouts.view').expect(403);
 const response=await request(app).get(path).set('x-role','owner').set('x-grants','payouts.view').expect('Cache-Control','no-store').expect(200);
 expect(response.body.enabled).toBe(false);expect(review.listReviews).toHaveBeenCalledWith({businessId:4,limit:undefined,offset:undefined});
});
