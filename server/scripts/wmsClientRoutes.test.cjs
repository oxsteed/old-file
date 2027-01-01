'use strict';
// Check actual routers with synthetic authentication boundaries and no live DB.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const request=require('supertest');
const express=require('express');
const inject=(name,value)=>{
  const filename=require.resolve(name);
  require.cache[filename]={id:filename,filename,loaded:true,exports:value};
};
const user=id(),site=id(),draft=id();
let country='HT',pending=false,seen;
const pool={query:async(sql,args)=>{
  if(sql.includes('SELECT country FROM users'))return {rows:[{country}]};
  if(pending)throw Object.assign(Error('synthetic'),{code:'42P01'});
  if(sql.includes('wms_portal_scopes')){seen=args;return {rows:[]};}
  throw Error('unexpected query');
}};
const pass=(req,res,next)=>next();
inject('../db',pool);
inject('../utils/logger',new Proxy({},{get:()=>()=>{}}));
inject('../middleware/auth',{authenticate:pass});
inject('../middleware/adminAuth',{requireSuperAdmin:(req,res,next)=>req.user?.role==='super_admin'?next():res.sendStatus(403)});
inject('../middleware/rateLimiter',{generalLimiter:pass,strictLimiter:pass});
inject('../middleware/adminActionStepup',{
  issueAdminActionStepup:()=>pass,
  requireAdminActionStepup:action=>(req,res,next)=>req.get('x-fixture-step')===action?next():res.sendStatus(428),
});
const calls=[];
const operation=name=>async(db,actor,scope,body,doc)=>{
  calls.push({name,actor,scope,doc,body});
  return {replay:false};
};
inject('../pricing/warehouseRates',{draft:operation('draft'),approve:operation('approve'),sites:operation('sites'),list:operation('list')});
const mailCalls=[];
const mailOperation=name=>async(db,actor,body,doc)=>{
  mailCalls.push({name,actor,body,doc});
  return {replay:false};
};
inject('../pricing/mailRates',{list:mailOperation('list'),draft:mailOperation('draft'),approve:mailOperation('approve')});
const pilotCalls=[];
const pilotOperation=name=>async(db,actor,body,doc)=>{pilotCalls.push({name,actor,body,doc});return {replay:false};};
inject('../pricing/pilotPlans',{list:pilotOperation('list'),draft:pilotOperation('draft'),approve:pilotOperation('approve')});
const operationalCalls=[];
const operationalOperation=name=>async(db,actor,body,doc)=>{operationalCalls.push({name,actor,body,doc});return {replay:false};};
inject('../pricing/operationalPolicies',{list:operationalOperation('list'),preview:operationalOperation('preview'),draft:operationalOperation('draft'),approve:operationalOperation('approve')});



const app=express();
app.use(express.json());
app.use((req,res,next)=>{
  if(req.get('x-fixture-role'))req.user={id:user,role:req.get('x-fixture-role'),logistics_role:'business_buyer'};
  req.isImpersonated=!!req.get('x-fixture-impersonated');
  next();
});
app.use('/client',require('../routes/warehouseClient')(pool));
app.use('/pricing',require('../routes/pricing'));
app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code}));

test('real portal route restricts impersonation, derives country and actor, and distinguishes pending from empty',async()=>{
  const read=()=>request(app).get('/client?country=US').set('x-fixture-role','customer');
  await request(app).get('/client').expect(401);
  await read().set('x-fixture-impersonated','1').expect(403);
  country=null;
  await read().set('x-buyer-country','HT').expect(428);
  country='HT';
  const response=await read().expect(200);
  assert.deepEqual(seen,[user,'HT']);
  assert.deepEqual(response.body.data,[]);
  assert.match(response.headers['cache-control'],/no-store/);
  pending=true;
  await read().expect(503);
  pending=false;
  for(const path of ['commands','rates','invoices','billing','consume'])
    await request(app).post('/client/'+site+'/'+path).set('x-fixture-role','customer').send({}).expect(404);
});

test('pricing routes require the existing super-admin, impersonation and fee step-up gates on both mutations',async()=>{
  const path='/pricing/admin/warehouse-rates/'+site+'/drafts';
  for(const route of [path,path+'/'+draft+'/approve']){
    const post=role=>request(app).post(route).set('x-fixture-role',role).send({requestId:draft,stepupChallengeId:'fixture-only',stepupCode:'fixture-only',unknownField:'still rejected by strict service'});
    const count=calls.length;
    await post('customer').set('x-fixture-step','fee_config_update').expect(403);
    await post('super_admin').set('x-fixture-impersonated','1').set('x-fixture-step','fee_config_update').expect(403);
    await post('super_admin').expect(428);
    await post('super_admin').set('x-fixture-step','different').expect(428);
    assert.equal(calls.length,count);
    await post('super_admin').set('x-fixture-step','fee_config_update').expect(201);
  }
  const body={requestId:draft,unknownField:'still rejected by strict service'};assert.deepEqual(calls,[{name:'draft',actor:user,scope:site,doc:undefined,body},{name:'approve',actor:user,scope:site,doc:draft,body}]);
  const read=role=>request(app).get('/pricing/admin/warehouse-rates/sites').set('x-fixture-role',role);
  await read('customer').expect(403);await read('super_admin').set('x-fixture-impersonated','1').expect(403);await read('super_admin').expect(201);assert.equal(calls.at(-1).name,'sites');
});


test('real Mail pricing routes fence reads and writes, pass verified actor, strip only step-up transport',async()=>{
  const base='/pricing/admin/mail-rates';
  await request(app).get(base).set('x-fixture-role','customer').expect(403);
  await request(app).get(base).set('x-fixture-role','super_admin').set('x-fixture-impersonated','1').expect(403);
  const read=await request(app).get(base).set('x-fixture-role','super_admin').expect(200);
  assert.match(read.headers['cache-control'],/no-store/);
  const body={requestId:draft,unknownField:'strict service will reject'};
  for(const route of [base+'/drafts',base+'/drafts/'+draft+'/approve']){
    const post=role=>request(app).post(route).set('x-fixture-role',role).send({...body,stepupChallengeId:'synthetic',stepupCode:'synthetic'});
    const count=mailCalls.length;
    await post('customer').set('x-fixture-step','fee_config_update').expect(403);
    await post('super_admin').set('x-fixture-impersonated','1').set('x-fixture-step','fee_config_update').expect(403);
    await post('super_admin').expect(428);
    assert.equal(mailCalls.length,count);
    const response=await post('super_admin').set('x-fixture-step','fee_config_update').expect(201);
    assert.match(response.headers['cache-control'],/no-store/);
  }
  assert.deepEqual(mailCalls.slice(1),[{name:'draft',actor:user,body,doc:undefined},{name:'approve',actor:user,body,doc:draft}]);
});


test('pilot planning routes are private and step-up bound; no activation route',async()=>{
  const base='/pricing/admin/pilot-plans';
  const read=role=>request(app).get(base).set('x-fixture-role',role);
  await read('customer').expect(403);
  await read('super_admin').set('x-fixture-impersonated','1').expect(403);
  assert.match((await read('super_admin').expect(200)).headers['cache-control'],/no-store/);
  const body={requestId:draft,unknownField:'strict service will reject'};
  for(const path of [base+'/drafts',base+'/drafts/'+draft+'/approve']){
    const post=role=>request(app).post(path).set('x-fixture-role',role).send({...body,stepup_challenge_id:'fixture-only',stepup_code:'fixture-only'});
    const count=pilotCalls.length;
    await post('customer').set('x-fixture-step','fee_config_update').expect(403);
    await post('super_admin').set('x-fixture-impersonated','true').set('x-fixture-step','fee_config_update').expect(403);
    await post('super_admin').expect(428);
    assert.equal(pilotCalls.length,count);
    await post('super_admin').set('x-fixture-step','fee_config_update').expect(201);
  }
  assert.deepEqual(pilotCalls.slice(1),[{name:'draft',actor:user,body,doc:undefined},{name:'approve',actor:user,body,doc:draft}]);
  await request(app).post(base+'/drafts/'+draft+'/activate').set('x-fixture-role','super_admin').set('x-fixture-step','fee_config_update').send({requestId:draft}).expect(404);
});

test('operational book uses verified actor and private reads, nonbinding previews, and independent mutation transport',async()=>{
 const base='/pricing/admin/operational-policies',body={requestId:draft,unknownField:'strict contract'};
 const read=role=>request(app).get(base).set('x-fixture-role',role);
 await read('customer').expect(403);await read('super_admin').set('x-fixture-impersonated','1').expect(403);
 assert.match((await read('super_admin').expect(200)).headers['cache-control'],/no-store/);
 const preview=role=>request(app).post(base+'/preview').set('x-fixture-role',role).send(body);
 await preview('customer').expect(403);await preview('super_admin').set('x-fixture-impersonated','1').expect(403);
 await preview('super_admin').expect(200);
 for(const route of [base+'/drafts',base+'/drafts/'+draft+'/approve']){
  const post=role=>request(app).post(route).set('x-fixture-role',role).send({...body,stepupCode:'synthetic'});
  await post('customer').set('x-fixture-step','fee_config_update').expect(403);
  await post('super_admin').set('x-fixture-impersonated','1').set('x-fixture-step','fee_config_update').expect(403);
  await post('super_admin').expect(428);
  const result=await post('super_admin').set('x-fixture-step','fee_config_update').expect(201);
  assert.match(result.headers['cache-control'],/no-store/);
 }
 assert.equal(operationalCalls.length,4);
 assert.deepEqual(operationalCalls.map(x=>x.name),['list','preview','draft','approve']);
 assert.deepEqual(operationalCalls.at(-1),{name:'approve',actor:user,body,doc:draft});
});
