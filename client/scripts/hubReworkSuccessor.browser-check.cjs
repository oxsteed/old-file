'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {warehouseFixture}=require('./logisticsWarehouseSourcing.browser-check.cjs');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const site=id(711),requestId=id(712),sourcePlanId=id(713),successorPlanId=id(714),slot=id(715),bin=id(716),job=id(717);
const op='/logistics/hub-operations',rework='/logistics/hub-rework',ok=data=>({data:{data}});
test('actual Hub factory successor: separate merchant proposal/operator exact physical conversion, no release claim',{timeout:90000},async()=>{
 const f=await warehouseFixture({hub:true}),writes=[];f.page.setDefaultTimeout(15000);
 let state='eligible',active=null,linkedJob=null;
 const scope={id:site,business_name:'Synthetic maker',warehouse_name:'Synthetic Hub'};
 const workspace=mode=>({site,mode,currency:'HTG',rentals:[],stock:[],items:[],recipes:[],batches:[],inbound:[],rates:[],jobs:[],bins:mode==='operator'?[{id:bin,bucket:'quarantine',code:'QA'}]:[]});
 try{
  await f.page.exposeFunction('hubRequest',async(method,path,body,actor)=>{
   if(path===op+'/onboarding')return ok({businesses:[],warehouses:[],requests:[]});
   if(path===op+'/merchant'||path===op+'/operator')return ok({sites:[scope]});
   if(path===op+'/merchant/'+site)return ok(workspace('merchant'));
   if(path===op+'/operator/'+site)return ok(workspace('operator'));
   if(path==='/logistics/hub-commerce/orders')return ok([]);
   if(path==='/logistics/hub-quality/'+site)return ok({requests:[]});
   if(path===rework+'/merchant/'+site||path===rework+'/operator/'+site){
    const merchant=path.includes('/merchant/'),canPlan=merchant&&actor==='maker'&&!active&&state==='eligible',canExecute=!merchant&&actor==='converter'&&state==='planned';
    return ok({sources:[{requestId,sourcePlanId,sourceLot:'SOAP-FAILED',quantity:'100',state,successorPlanId:active,successorLot:active?'RW-'+active.toUpperCase():null,hasJob:!!linkedJob,canPlan,canCancel:merchant&&actor==='maker'&&state==='planned',canExecute}],workstations:merchant?[{id:slot,startsAt:'2026-12-31T19:00:00Z',endsAt:'2026-12-31T20:00:00Z'}]:[],bins:merchant?[]:[{id:bin,code:'QA'}],jobs:merchant&&!active?[{id:job,title:'Synthetic rework assignment'}]:[]});
   }
   if(path.endsWith('/plan')){assert.equal(actor,'maker');assert.equal(body.sourceRequestId,requestId);assert.equal(body.workstationReservationId,slot);assert.ok(body.commandId);assert.equal(body.jobId,job);writes.push(path);linkedJob=body.jobId;active=successorPlanId;state='planned';return ok({id:active,state,replayed:false});}
   if(path.endsWith('/cancel')){assert.equal(actor,'maker');assert.equal(body.successorPlanId,active);writes.push(path);active=null;linkedJob=null;state='eligible';return ok({id:successorPlanId,state:'cancelled',replayed:false});}
   if(path.endsWith('/execute')){assert.equal(actor,'converter');assert.equal(body.successorPlanId,active);assert.equal(body.quantity,'100');assert.equal(body.quarantineBinId,bin);assert.equal(body.attested,true);writes.push(path);state='quarantined';return ok({id:active,state,replayed:false});}
   throw Error('Unexpected synthetic request '+path);
  });
  const page=f.page;await page.goto(f.base+'/logistics/warehousing');
  const open=async(actor,mode)=>{await page.evaluate(([a,m])=>window.setUser(a,m==='operator'?'employee':'customer',m==='operator'?{internal_access_route:'operations',logistics_role:'warehouse_operator'}:{logistics_role:'business_buyer'}),[actor,mode]);await page.locator('#warehouse-views-hubOperations').click();const root=page.locator('.hub-trial');await root.waitFor();if(mode==='operator')await root.locator('.hub-tabs').first().getByRole('button',{name:'Operator',exact:true}).click();await root.getByRole('button',{name:'Production',exact:true}).click();const region=root.getByRole('region',{name:'Rework successor lot'});await region.getByText('SOAP-FAILED',{exact:false}).waitFor();return region;};
  let region=await open('maker','merchant');let plan=region.getByRole('button',{name:'Plan successor',exact:true});assert.ok(await plan.isDisabled());
  await region.getByLabel('Occupied workstation').selectOption(slot);await region.getByLabel('Assigned rework job (optional)').selectOption(job);await plan.click();await region.getByText('Planned, not converted',{exact:true}).waitFor();await region.getByText('Labor assignment linked; settlement verified separately').waitFor();
  assert.equal(await region.getByRole('button',{name:'Record entire conversion'}).count(),0);
  await region.getByRole('button',{name:'Cancel unexecuted plan'}).click();await region.getByText('Eligible for planning',{exact:true}).waitFor();
  await region.getByLabel('Occupied workstation').selectOption(slot);await region.getByLabel('Assigned rework job (optional)').selectOption(job);await region.getByRole('button',{name:'Plan successor',exact:true}).click();await region.getByText('Planned, not converted',{exact:true}).waitFor();await region.getByText('Labor assignment linked; settlement verified separately').waitFor();
  region=await open('auditor','operator');assert.equal(await region.getByRole('button',{name:'Record entire conversion'}).count(),0);
  region=await open('converter','operator');let submit=region.getByRole('button',{name:'Record entire conversion'});await submit.waitFor();assert.ok(await submit.isDisabled());
  await region.getByLabel(/Quarantine bin/).selectOption(bin);await region.getByLabel('Independently observed units').fill('99');await region.getByRole('checkbox').check();assert.ok(await submit.isDisabled());
  await region.getByLabel('Independently observed units').fill('100');assert.ok(await submit.isDisabled());await region.getByRole('checkbox').check();await submit.click();await region.getByText('Converted, quarantined',{exact:true}).waitFor();
  assert.equal(await region.getByRole('button',{name:'Record entire conversion'}).count(),0);assert.equal(await region.getByRole('button',{name:/Release/}).count(),0);
  assert.deepEqual(writes,[rework+'/merchant/'+site+'/plan',rework+'/merchant/'+site+'/cancel',rework+'/merchant/'+site+'/plan',rework+'/operator/'+site+'/execute']);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});
