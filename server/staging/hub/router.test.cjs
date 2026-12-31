'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const request=require('supertest');
const express=require('express');
const {router,connection,mount}=require('./router');
const {fixture}=require('./fixture.cjs');

test('test pool cannot use production mode, a remote or shared account, another DB, or URL overrides',()=>{
  const root='@127.0.0.1/oxsteed_hub_test_synthetic';
  const env={NODE_ENV:'development',OXSTEED_HUB_TRIAL:'true',DATABASE_URL:'postgres://app'+root,
    HUB_TRIAL_DATABASE_URL:'postgres://oxsteed_hub_trial'+root};
  assert.equal(connection(env).user,'oxsteed_hub_trial');
  for(const mod of [{NODE_ENV:'production'},{NODE_ENV:''},{OXSTEED_HUB_TRIAL:'false'},
    {HUB_TRIAL_DATABASE_URL:env.HUB_TRIAL_DATABASE_URL+'?options=-csearch_path=evil'},
    {HUB_TRIAL_DATABASE_URL:env.HUB_TRIAL_DATABASE_URL+'?host=example.org'},
    {DATABASE_URL:env.HUB_TRIAL_DATABASE_URL},{DATABASE_URL:env.DATABASE_URL+'_other'},
    {DATABASE_URL:'postgres://app@remote/oxsteed_hub_test_synthetic',
     HUB_TRIAL_DATABASE_URL:'postgres://oxsteed_hub_trial@remote/oxsteed_hub_test_synthetic'}]){
    assert.equal(connection({...env,...mod}),null);
  }
  mount({use(){assert.fail('production mounted trial code');}},{...env,NODE_ENV:'production'});
});

test('HTTP adapter uses the session, country, capability, impersonation and checkout gates',async t=>{
  const f=await fixture();
  t.after(()=>f.pool.end());
  const app=express();
  let user=null,manage=false,verified=false;
  const pass=(req,res,next)=>next();
  app.use(express.json());
  app.use('/hub',router(f.pool,{
    auth(req,res,next){
      if(!user)return res.sendStatus(401);
      req.user={id:user};
      req.isImpersonated=req.get('x-fixture-impersonated')==='yes';
      next();
    },
    view(req,res,next){req.logisticsCapabilities={warehouse:{manage}};next();},
    country(req,res,next){req.buyerCountry='HT';next();},
    operate(req,res,next){return manage?next():res.sendStatus(403);},
    checkout:[pass,(req,res,next)=>verified?next():res.sendStatus(403)],
  }));
  const path='/hub/'+f.site;
  const post=body=>request(app).post(path+'/commands').send(body);
  await request(app).get('/hub').expect(401);
  user=f.owner;
  await request(app).get(path).set('x-fixture-impersonated','yes').expect(403);
  const merchant=await request(app).get(path).expect(200).expect('Cache-Control','private, no-store');
  const rate=merchant.body.data.rates[0],start=Date.now()+60000;
  const rent={requestId:randomUUID(),kind:'rent',input:{resourceId:rate.id,rateDraftId:rate.draft_id,
    acceptedMinor:rate.unit_minor,units:'1',startsAt:new Date(start).toISOString(),endsAt:new Date(start+3600000).toISOString()}};
  await post(rent).expect(403);
  verified=true;
  await post({...rent,actorId:f.operator}).expect(400);
  const held=await post(rent).expect(200);
  const reservationId=held.body.data.id;
  assert.equal(held.body.data.state,'held');
  const confirm={requestId:randomUUID(),kind:'confirm',input:{reservationId}};
  await post(confirm).expect(403);
  user=f.operator;
  await request(app).get(path).expect(404);
  manage=true;
  await post(confirm).expect(200);
  user=f.owner;
  manage=false;
  await post({kind:'cancelRental',requestId:randomUUID(),input:{reservationId}}).expect(200);
  const summary=(await request(app).get(path).expect(200)).body.data;
  assert.equal(summary.balance,'100000');
  assert.equal(summary.report.rental,'0');
  assert.deepEqual(summary.reconciliation,{total:2,issues:0});
  user=f.buyer;
  const shopper=(await request(app).get(path).expect(200)).body.data;
  for(const key of ['stock','rates','report','jobs','batches','bins','gate','inbound'])assert.equal(shopper[key],undefined);
  await post({kind:'__proto__',requestId:randomUUID(),input:{}}).expect(400);
});
