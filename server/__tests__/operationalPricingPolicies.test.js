'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
let mockDb;
jest.mock('../utils/transaction',()=>({withTransaction:(_pool,fn)=>mockDb.transaction(fn)}));
const policies=require('../pricing/operationalPolicies');
const id=()=>crypto.randomUUID();
const pg=process.env.PGLITE_MODULE;
test('all supported domain specs have exact defaults, validated fields and nonbinding previews',async()=>{
 for(const key of ['local_delivery','retail_shipping','job_cancellation','qr_export','restaurant_reserve']){
  const spec=policies.getSpec(key);
  expect(policies.validateTerms(key,spec.defaults)).toEqual(spec.defaults);
  expect(()=>policies.validateTerms(key,{...spec.defaults,unknown:1})).toThrow();
  const field=spec.fields[0];expect(()=>policies.validateTerms(key,{...spec.defaults,[field.key]:'1'})).toThrow();
  expect(typeof spec.preview).toBe('function');
  expect(spec.previewFields.length).toBeGreaterThan(0);
 }
 expect(policies.getSpec('job_cancellation').planningOnly).toBe(true);
});
(pg?test:test.skip)('real SQL requires independent latest review, never backdates, pins effective intervals, and fences planning-only policy',async()=>{
 const {PGlite}=require(pg);mockDb=new PGlite();
 const gate=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
 try{
  await mockDb.exec('CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active bool DEFAULT true,deleted_at timestamptz,is_banned bool DEFAULT false,is_restricted bool DEFAULT false,is_suspended bool DEFAULT false)');
  await mockDb.exec(fs.readFileSync(path.join(__dirname,'../migrations/20270101014500_operational_pricing_policies.sql'),'utf8'));
  const maker=id(),checker=id(),user=id(),restricted=id();
  for(const [actor,role] of [[maker,'super_admin'],[checker,'super_admin'],[user,'customer'],[restricted,'super_admin']])await mockDb.query('INSERT INTO users(id,role) VALUES($1,$2)',[actor,role]);
  await mockDb.query('UPDATE users SET is_restricted=true WHERE id=$1',[restricted]);
  delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
  const key='qr_export',values={...policies.getSpec(key).defaults,svg:250};
  const requestId=id(),body={requestId,policyKey:key,values,effectiveFrom:null};
  expect(await policies.loadOperationalPolicy(null,key)).toMatchObject({version:0,source:'legacy',values:{svg:100}});
  await expect(policies.list(null,user)).rejects.toMatchObject({status:403});
  await expect(policies.list(null,restricted)).rejects.toMatchObject({status:403});
  const a=await policies.draft(null,maker,body);
  expect(a).toMatchObject({version:1,status:'draft',replay:false});
  expect(await policies.draft(null,maker,body)).toMatchObject({id:a.id,replay:true});
  await expect(policies.draft(null,checker,body)).rejects.toMatchObject({status:409});
  await expect(policies.approve(null,maker,{requestId:id(),confirmed:true},a.id)).rejects.toMatchObject({status:403});
  const b=await policies.draft(null,maker,{...body,requestId:id()});
  await expect(policies.approve(null,checker,{requestId:id(),confirmed:true},a.id)).rejects.toMatchObject({status:409});
  const approve={requestId:id(),confirmed:true},accepted=await policies.approve(null,checker,approve,b.id);
  expect(accepted).toMatchObject({version:2,status:'active',gateEnabled:false});
  expect(new Date(accepted.effectiveFrom).getTime()).toBeGreaterThanOrEqual(new Date(accepted.approvedAt).getTime());
  expect(await policies.approve(null,checker,approve,b.id)).toMatchObject({replay:true,id:b.id});
  expect(await policies.loadOperationalPolicy(null,key)).toMatchObject({version:0,values:{svg:100}});
  process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
  expect(await policies.loadOperationalPolicy(mockDb,key)).toMatchObject({version:2,values:{svg:250}});
  const plannedAt=new Date(Date.now()+3600000).toISOString();
  const c=await policies.draft(null,maker,{...body,requestId:id(),effectiveFrom:plannedAt,values:{...values,svg:400}});
  await policies.approve(null,checker,{requestId:id(),confirmed:true},c.id);
  expect(await policies.loadOperationalPolicy(mockDb,key)).toMatchObject({version:2,values:{svg:250}});
  const next=await policies.draft(null,maker,{...body,requestId:id()});
  await expect(policies.approve(null,checker,{requestId:id(),confirmed:true},next.id)).rejects.toMatchObject({code:'operational_pricing_schedule_conflict'});
  expect(await policies.preview(null,maker,{policyKey:key,values,input:{format:'svg'}})).toMatchObject({mode:'nonbinding_preview',result:{amountCents:250,currency:'USD'}});
  const job='job_cancellation',jobValues=policies.getSpec(job).defaults;
  const p=await policies.draft(null,maker,{requestId:id(),policyKey:job,values:jobValues,effectiveFrom:null});
  expect(await policies.approve(null,checker,{requestId:id(),confirmed:true},p.id)).toMatchObject({status:'reviewed',effectiveFrom:null});
  expect(await policies.loadOperationalPolicy(null,job)).toMatchObject({source:'legacy',version:0});
  await expect(mockDb.query("UPDATE pricing_operational_policies SET terms='{}' WHERE id=$1",[b.id])).rejects.toThrow();
  await expect(mockDb.query('DELETE FROM pricing_operational_policies WHERE id=$1',[b.id])).rejects.toThrow();
  await expect(mockDb.exec('TRUNCATE pricing_operational_policies')).rejects.toThrow();
  expect(await policies.list(null,checker)).toMatchObject({gateEnabled:true,policies:expect.arrayContaining([expect.objectContaining({key,hasPreview:true}),expect.objectContaining({key:job,planningOnly:true})])});
 }finally{if(gate===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=gate;await mockDb.close();}
},60000);
