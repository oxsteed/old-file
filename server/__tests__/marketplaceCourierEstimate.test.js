'use strict';
const express=require('express'),request=require('supertest');
const mockQuery=jest.fn(),mockGeocode=jest.fn(),mockRoute=jest.fn();
jest.mock('../db',()=>({query:(...args)=>mockQuery(...args)}));
jest.mock('../controllers/geoController',()=>({geocodeAddress:(...args)=>mockGeocode(...args)}));
jest.mock('../services/geoRouteProviderService',()=>({calculateRoute:(...args)=>mockRoute(...args)}));
jest.mock('../pricing/operationalPolicies',()=>({...jest.requireActual('../pricing/operationalPolicies'),loadOperationalPolicy:jest.fn(async()=>({source:'legacy',version:0,values:{}}))}));
jest.mock('../middleware/auth',()=>({requireAuth:(req,res,next)=>{if(!req.get('x-actor'))return res.sendStatus(401);req.user={id:req.get('x-actor')};req.isImpersonated=req.get('x-impersonate')==='yes';next();}}));
jest.mock('../middleware/rateLimiter',()=>({paymentsLimiter:(_req,_res,next)=>next()}));
jest.mock('../middleware/requireEmailVerified',()=> (_req,_res,next)=>next());
jest.mock('../middleware/requireTermsAcceptance',()=> (_req,_res,next)=>next());
jest.mock('../middleware/checkRestrictions',()=>()=> (_req,_res,next)=>next());
jest.mock('../controllers/cartCheckoutController',()=>({}));
const routes=require('../routes/cartCheckout');
const app=express();app.use(express.json());app.use('/carts',routes);
app.use((error,_req,res,_next)=>res.status(error.status||500).json({code:error.code||'unexpected'}));
const actor='00000000-0000-4000-8000-000000000001',cart='00000000-0000-4000-8000-000000000002';
const body={shippingAddress:{street:'10 Main St',unit:'2A',city:'Springfield',state:'OH',zip:'45501',country:'US'},packageType:'small',weightLbs:5,serviceLevel:'standard'};
const sellerItem={product_id:'fixture',quantity:2,product_currency:'USD',source:'business',is_active:true,is_available:true,is_digital:false,affiliate_url:null,seller_id:99,address_street:'100 Main St',address_city:'Springfield',address_state:'OH',address_zip:'45502',address_country:'US'};
const flags=['MARKETPLACE_COURIER_ESTIMATE_ENABLED','DELIVERY_SOURCE_BINDINGS_ENABLED','MARKETPLACE_VARIANT_CHECKOUT_ENABLED'];
const oldFlags=Object.fromEntries(flags.map(key=>[key,process.env[key]]));
let ready,owner,items,linked;
beforeEach(()=>{
 jest.clearAllMocks();ready=true;owner=actor;items=[{...sellerItem}];linked=false;
 process.env.MARKETPLACE_COURIER_ESTIMATE_ENABLED='true';process.env.DELIVERY_SOURCE_BINDINGS_ENABLED='true';delete process.env.MARKETPLACE_VARIANT_CHECKOUT_ENABLED;
 mockQuery.mockImplementation(async(sql,args)=>{
   if(sql.includes('to_regclass'))return {rows:[{ready}]};
   if(sql.startsWith('SELECT id,currency,job_id'))return {rows:args[1]===owner?[{id:cart,currency:'USD',job_id:null}]:[]};
   if(sql.includes('FROM shared_carts'))return {rows:[{linked}]};
   if(sql.includes('FROM shopping_cart_items sci'))return {rows:items};
   throw new Error('Unexpected DB side effect: '+sql);
 });
 mockGeocode.mockImplementation(async address=>({addressLine1:address.startsWith('100')?'100 Main St':'10 Main St',city:'Springfield',state:'OH',country:'United States',zip:address.startsWith('100')?'45502':'45501',lat:39.9,lng:address.startsWith('100')?-83.8:-83.9}));
 mockRoute.mockResolvedValue({distanceMeters:8000,durationSeconds:600});
});
afterAll(()=>{for(const key of flags){if(oldFlags[key]===undefined)delete process.env[key];else process.env[key]=oldFlags[key];}});
const post=(payload=body,who=actor)=>request(app).post('/carts/'+cart+'/courier-estimate').set('x-actor',who).send(payload);
test('mounted real route uses server-owned seller location, canonical delivery pricing, and no booking or payment',async()=>{
 const r=await post();expect(r.status).toBe(200);expect(r.headers['cache-control']).toBe('no-store');
 const expected=require('../services/localDeliveryPricing').calculateLocalDeliveryPrice({distanceMiles:8000/1609.344,packageType:'small',weightLbs:5,serviceLevel:'standard'}).cents.customerTotal;
 expect(r.body.data).toEqual({mode:'estimate_only',currency:'USD',amountCents:expected,bookable:false,charged:false,separateSellerBooking:true,distanceApproximate:false,packageType:'small',weightLbs:5,serviceLevel:'standard'});
 expect(mockGeocode).toHaveBeenCalledWith('100 Main St, Springfield, OH, 45502, US');
 expect(mockGeocode).toHaveBeenCalledWith('10 Main St, Springfield, OH, 45501, US');
 expect(mockRoute).toHaveBeenCalledTimes(1);
 expect(mockQuery.mock.calls.every(([sql])=>sql.trim().startsWith('SELECT'))).toBe(true);
});
test.each([
 ['feature off',()=>{delete process.env.MARKETPLACE_COURIER_ESTIMATE_ENABLED;}],
 ['delivery gate off',()=>{delete process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;}],
 ['unmerged delivery migration',()=>{ready=false;}],
 ['shared payer handoff',()=>{linked=true;}],
 ['multi seller',()=>{items.push({...sellerItem,seller_id:88});}],
 ['digital item',()=>{items[0].is_digital=true;}],
 ['affiliate item',()=>{items[0].affiliate_url='https://example.invalid';}],
 ['missing seller',()=>{items[0].seller_id=null;}],
 ['not USD',()=>{items[0].product_currency='HTG';}],
 ['Hub item',()=>{items[0].source='hub_wms';}],
])('%s fails closed before any geocode/provider work',async(_name,change)=>{
 change();const r=await post();expect(r.status).toBe(409);
 expect(mockGeocode).not.toHaveBeenCalled();expect(mockRoute).not.toHaveBeenCalled();
});
test('foreign cart, client origin/amount override, and impersonation cannot call routing',async()=>{
 expect((await post(body,'00000000-0000-4000-8000-000000000003')).status).toBe(404);
 expect((await post({...body,origin:{address:'private'},amountCents:1})).status).toBe(409);
 expect((await request(app).post('/carts/'+cart+'/courier-estimate').set('x-actor',actor).set('x-impersonate','yes').send(body)).status).toBe(403);
 expect(mockGeocode).not.toHaveBeenCalled();expect(mockRoute).not.toHaveBeenCalled();
});
test('wrong geocoded ZIP or out-of-area route never issues an estimate',async()=>{
 mockGeocode.mockResolvedValueOnce({addressLine1:'100 Main St',city:'Springfield',state:'OH',country:'US',zip:'99999',lat:39.9,lng:-83.8});
 expect((await post()).status).toBe(409);expect(mockRoute).not.toHaveBeenCalled();
 mockRoute.mockResolvedValue({distanceMeters:800000,durationSeconds:3600});
 expect((await post()).status).toBe(409);
});
