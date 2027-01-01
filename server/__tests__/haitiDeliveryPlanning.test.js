'use strict';
const express=require('express'),request=require('supertest');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
// Isolate per-IP shared counter across synthetic cases; the mounted route
// still references the production strict limiter.
jest.mock('../middleware/rateLimiter',()=>({...jest.requireActual('../middleware/rateLimiter'),strictLimiter:(_req,_res,next)=>next()}));
jest.mock('../middleware/auth',()=>({requireAuth:(req,res,next)=>{if(req.get('x-test-user')!=='customer')return res.status(401).json({code:'unauthorized'});req.user={id:'00000000-0000-4000-8000-000000000123'};next();}}));
jest.mock('../middleware/rejectImpersonated',()=>({rejectImpersonated:(req,res,next)=>req.get('x-test-impersonated')==='1'?res.status(403).end():next()}));
jest.mock('../controllers/geoController',()=>({...jest.requireActual('../controllers/geoController'),geocodeAddress:jest.fn()}));
jest.mock('../services/geoRouteProviderService',()=>({...jest.requireActual('../services/geoRouteProviderService'),calculateRoute:jest.fn()}));
const pool=require('../db'),geo=require('../controllers/geoController'),route=require('../services/geoRouteProviderService');
const {validateTerms}=require('../pricing/operationalPolicies');
const {defaults}=require('../pricing/operationalPolicySpecs/local_delivery_haiti');
const {errorHandler}=require('../middleware/errorHandler');
const app=express();app.use(express.json());app.use('/delivery',require('../routes/localDelivery'));app.use(errorHandler);
const path='/delivery/haiti/planning-quote',status='/delivery/haiti/planning-status';
const body={originAddress:'Synthetic Road A',destinationAddress:'Synthetic Road B',weightGrams:1501};
const terms={...defaults,enabled:1,zoneLatitudeE6:18540000,zoneLongitudeWestE6:72330000,zoneRadiusMeters:3000,maximumRouteMeters:5000,maximumWeightGrams:5000,baseMinorHtg:12000,perKmMinorHtg:2500,perKgMinorHtg:1000,quoteTtlMinutes:15};
const origin={addressLine1:'Fixture A',city:'Fixture city',country:'HT',lat:18.54,lng:-72.33},destination={addressLine1:'Fixture B',city:'Fixture city',country:'HT',lat:18.545,lng:-72.33};
const road={provider:'aws',distanceMeters:1201,durationSeconds:300,geometry:[[-72.33,18.54],[-72.33,18.545]],notices:[]};
const oldGate=process.env.OXSTEED_HAITI_DELIVERY_PLANNING_ENABLED,oldPricing=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
const post=(payload=body)=>request(app).post(path).set('x-test-user','customer').send(payload);
beforeEach(()=>{
 jest.clearAllMocks();process.env.OXSTEED_HAITI_DELIVERY_PLANNING_ENABLED='true';process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
 pool.query.mockImplementation(async(sql,args)=>{expect(sql).toMatch(/^SELECT revision,terms FROM pricing_operational_policies/);expect(args).toEqual(['local_delivery_haiti']);return {rows:[{revision:4,terms}]};});
 geo.geocodeAddress.mockImplementation(async text=>text.includes('Road A')?origin:destination);
 route.calculateRoute.mockResolvedValue(road);
});
afterAll(()=>{if(oldGate==null)delete process.env.OXSTEED_HAITI_DELIVERY_PLANNING_ENABLED;else process.env.OXSTEED_HAITI_DELIVERY_PLANNING_ENABLED=oldGate;if(oldPricing==null)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=oldPricing;});
test('strict authentication and default off do not consult providers',async()=>{
 await request(app).post(path).send(body).expect(401);
 await post().set('x-test-impersonated','1').expect(403);
 delete process.env.OXSTEED_HAITI_DELIVERY_PLANNING_ENABLED;
 const s=await request(app).get(status).set('x-test-user','customer').expect(200);
 expect(s.body).toMatchObject({planningAvailable:false,bookable:false,currency:'HTG',settlement:{paidBooking:false,dispatch:false}});
 await post().expect(503);
 expect(pool.query).not.toHaveBeenCalled();expect(geo.geocodeAddress).not.toHaveBeenCalled();
});
test('reviewed native HTG centimes, trusted geocode and actual road shape; no quote row or payment',async()=>{
 const s=await request(app).get(status).set('x-test-user','customer').expect(200);
 expect(s.body.planningAvailable).toBe(true);
 const r=await post().expect(200);
 expect(r.headers['cache-control']).toBe('no-store');
 expect(r.body.estimate).toMatchObject({policyVersion:4,currency:'HTG',planningFareMinor:16504,finalAmountMinor:null,bookable:false,settlement:{paidBooking:false,dispatch:false},breakdown:{baseMinor:12000,distanceMinor:3003,weightMinor:1501}});
 expect(r.body.estimate.id).toBeUndefined();expect(r.body.estimate.origin).toBeUndefined();
 expect(geo.geocodeAddress).toHaveBeenCalledWith('Synthetic Road A, Haiti');
 expect(route.calculateRoute).toHaveBeenCalledWith({origin:[-72.33,18.54],destination:[-72.33,18.545],travelMode:'Car'});
 expect(pool.query.mock.calls.every(([sql])=>/^SELECT/.test(sql))).toBe(true);
 // The normal create endpoint still cannot transform the Haiti estimate
 // into a bookable order, regardless of client price/currency.
 const ordinary={origin:{address:'Fixture A',state:'X',country:'HT',lat:18.54,lng:-72.33},destination:{address:'Fixture B',state:'X',country:'HT',lat:18.545,lng:-72.33},packageType:'small',weightLbs:5,serviceLevel:'standard',currency:'HTG'};
 await request(app).post('/delivery/jobs').set('x-test-user','customer').send(ordinary).expect(400);
 await request(app).post('/delivery/jobs').set('x-test-user','customer').send({...ordinary,origin:{...ordinary.origin,country:'US'},destination:{...ordinary.destination,country:'US'}}).expect(400);
});
test('reject caller coordinates, provider country mismatch, missing street and beyond zone',async()=>{
 await post({...body,origin:{lat:18.54,lng:-72.33}}).expect(400);
 geo.geocodeAddress.mockResolvedValue({...origin,country:'US'});await post().expect(409);
 geo.geocodeAddress.mockResolvedValue({...origin,addressLine1:''});await post().expect(409);
 geo.geocodeAddress.mockResolvedValue({...origin,lat:19});await post().expect(409);
 expect(route.calculateRoute).not.toHaveBeenCalled();
});
test('refuse unreviewed, overweight, fallback and route leaving approved zone',async()=>{
 pool.query.mockResolvedValueOnce({rows:[]});await post().expect(503);
 await post({...body,weightGrams:5001}).expect(400);
 route.calculateRoute.mockResolvedValueOnce({...road,fallback:true});await post().expect(409);
 route.calculateRoute.mockResolvedValueOnce({...road,geometry:[...road.geometry.slice(0,1),[-72.33,19],road.geometry[1]]});await post().expect(409);
 route.calculateRoute.mockResolvedValueOnce({...road,geometry:[]});await post().expect(409);
 route.calculateRoute.mockResolvedValueOnce({...road,notices:[{code:'road_closed'}]});await post().expect(409);
});
test('policy change during estimate rejects stale result and defaults cannot enable zero tariff',async()=>{
 pool.query.mockResolvedValueOnce({rows:[{revision:4,terms}]}).mockResolvedValueOnce({rows:[{revision:5,terms}]});await post().expect(503);
 expect(()=>validateTerms('local_delivery_haiti',{...defaults,enabled:1})).toThrow();
 expect(validateTerms('local_delivery_haiti',terms)).toEqual(terms);
});
