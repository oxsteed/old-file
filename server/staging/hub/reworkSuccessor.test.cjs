'use strict';
const {randomUUID:id}=require('node:crypto');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture,prepareDock,bookCarrier}=require('./fixture.cjs');
const hub=require('../../services/hubOperationsService');
const gate=require('../../services/dockGate');
const floor=require('../../services/warehouseCustodyService');
const quality=require('../../services/hubQualityDispositionService');
const successor=require('../../services/hubReworkService');
const {bindCommerceProduct}=require('../wms/commerceBindingRepository');
const {draftCommerceOffer}=require('../wms/commerceOfferRepository');
const actor=userId=>({userId,country:'HT'});
const iso=t=>new Date(t).toISOString();

async function inbound(f,send,palletId) {
  const {pool,operator,owner,site,input,bins}=f;
  const {staff,carrier}=f;
  const ops={...actor(operator),mode:'operator'};
  const {day,start}=await prepareDock(f);
  const asn=await send(operator,'asn',{code:'SUPPLY',lines:[{skuId:input,expected:'100',extra:'0',lot:null,expiry:null}]});
  const window=await send(owner,'window',{asnId:asn.id,startsAt:iso(start),endsAt:iso(start+3600000)});
  await send(operator,'invite',{windowId:window.id,grantId:carrier});
  const booking=await bookCarrier(f,day,window.id);
  const receipt={lpn:'PAL1',reference:'DELIVERY',toBin:bins.IN,policyVersion:'1',
    lines:[{skuId:input,quantity:'100',uom:'EA',lot:null,serial:null,expiry:null}]};
  const receive={appointmentId:booking.appointmentId,palletId,receipt};
  await assert.rejects(send(operator,'receive',receive),{code:'hub_arrival'});
  await gate.recordArrival(pool,ops,staff,{requestId:id(),appointmentId:booking.appointmentId,expected:booking.eventId});
  const pallet=await send(operator,'receive',receive);
  const line=(await hub.workspace(pool,actor(operator),site,'operator')).stock.find(l=>l.lpn_id===pallet.id);
  await send(operator,'reconcile',{asnId:asn.id,lastReceipt:line.position_event,outcome:'exact'});
  await send(operator,'putaway',{lpnId:pallet.id,positionEvent:line.position_event,fromBin:bins.IN,toBin:bins.S,reason:'passed'});
  return line.line_id;
}

test('Manufactured rework successor: exact old-lot consumption, independent fresh QA and release',async t=>{
  const native=process.env.HUB_QUALITY_TEST_NATIVE==='1';
  const f=await fixture({operations:true,qualityDisposition:true,nativeQuality:native});
  const {site,pool,owner,operator,qa,worker,buyer,other,clerk,pallet,workstation,input,output,station,job,bins,query,product,variant}=f;
  t.after(()=>pool.end());
  const send=(user,kind,input,requestId=id())=>hub.execute(pool,actor(user),site,{kind,input,requestId});
  const view=user=>hub.workspace(pool,actor(user),site,user===owner?'merchant':'operator');
  await assert.rejects(hub.workspace(pool,actor(id()),site,'merchant'),{code:'hub_scope'});
  await assert.rejects(hub.workspace(pool,{userId:owner,country:'US'},site,'merchant'),{code:'hub_scope'});
  const rates=(await view(owner)).rates;
  const n=Date.now()-30000;
  const rent=(user,resourceId,acceptedMinor,key)=>send(user,'rent',{resourceId,rateDraftId:rates[0].draft_id,
    units:'1',acceptedMinor,startsAt:iso(n),endsAt:iso(n+3600000)},key);
  await assert.rejects(rent(buyer,pallet,'200'),{code:'hub_scope'});
  await assert.rejects(rent(owner,pallet,'1'),{code:'hub_quote'});
  const key=id(),slot=await rent(owner,pallet,'200',key);
  assert.equal((await rent(owner,pallet,'200',key)).replayed,true);
  await assert.rejects(rent(owner,pallet,'200'));
  const bench=await rent(owner,workstation,'300');
  for(const reservationId of [slot.id,bench.id]) {
    await assert.rejects(send(operator,'confirm',{reservationId}),{code:'hub_funding_required'});
    await query("INSERT INTO hub_ops_rental_funding SELECT id,custody_id,actor_id,price_minor,'HTG','paid' FROM wms_capacity_reservations WHERE id=$1",[reservationId]);
    await send(operator,'confirm',{reservationId});
    await send(operator,'occupy',{reservationId});
  }
  const lineId=await inbound(f,send,slot.id);
  await assert.rejects(send(operator,'release',{reservationId:slot.id}),{code:'hub_occupied'});
  const recipe=await send(owner,'recipe',{outputSkuId:output,outputUnits:'100',
    components:[{skuId:input,units:'100'}],checks:['weight','seal']});
  await send(operator,'approve',{draftId:recipe.id,version:'1'});
  const spec={bomDraftId:recipe.id,workstationReservationId:bench.id,batchCount:'1',inputs:[{lineId,units:'100'}],
    jobId:job};
  await assert.rejects(send(owner,'plan',{...spec,jobId:id()}),{code:'hub_assignment'});
  const {id:planId}=await send(owner,'plan',spec);
  await send(operator,'issue',{planId});
  await send(operator,'output',{planId,quarantineBinId:bins.QA,lines:[{units:'100',lot:'SOAP1',serial:null,expiry:null}]});


  await send(qa,'review',{planId,checks:[{checkCode:'weight',passed:false},{checkCode:'seal',passed:true}]});
  const [approver,executor,reviewer]=[id(),id(),id()];
  for(const [user,approval,execution,recheck] of [[approver,true,false,false],[executor,false,true,false],[reviewer,false,false,true],[qa,true,true,true]]){
    if(user!==qa){
      await query("INSERT INTO users(id,country) VALUES($1,'HT')",[user]);
      await query("INSERT INTO wms_assignments(custody_id,user_id,can_review) VALUES($1,$2,true)",[site,user]);
      await query("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_approve_disposition,can_execute_disposition,can_recheck_disposition) VALUES($1,$2,'operator',$3,$4,$5)",[site,user,approval,execution,recheck]);
    }else await query("UPDATE wms_assembly_grants SET can_approve_disposition=true,can_execute_disposition=true,can_recheck_disposition=true WHERE custody_id=$1 AND user_id=$2",[site,user]);
  }
  let qp=pool,api=null,viewer=null;
  if(native){
    // Exact production restricted operator grants (no direct writes to new disposition tables).
    const file=require('node:fs').readFileSync(require('node:path').join(__dirname,'../wms/hub-operations-runtime-roles.sql'),'utf8');
    await query(file);
    await query("ALTER ROLE oxsteed_hub_operator LOGIN");
    qp=new (require('pg').Pool)({host:'127.0.0.1',port:55497,user:'oxsteed_hub_operator',database:'postgres',max:4});
    t.after(()=>qp.end());
    const runtime=require('../../services/hubOperationsRuntime').runtime('operator',{
      ...process.env,NODE_ENV:'test',OXSTEED_HUB_OPERATIONS_ENABLED:'true',WMS_RUNTIME_ENABLED:'true',OXSTEED_HUB_TRIAL:'false',
      DATABASE_URL:'postgresql://synthetic@127.0.0.1:55497/postgres',
      HUB_OPERATOR_DATABASE_URL:'postgresql://oxsteed_hub_operator@127.0.0.1:55497/postgres'
    });t.after(()=>runtime.close());
    process.env.OXSTEED_HUB_OPERATIONS_ENABLED='true';process.env.WMS_RUNTIME_ENABLED='true';process.env.OXSTEED_HUB_TRIAL='false';
    const inject=(name,exports)=>{const f=require.resolve(name);require.cache[f]={id:f,filename:f,loaded:true,exports}};
    inject('../../db',pool);
    inject('../../middleware/auth',{requireAuth:(req,res,next)=>{if(!viewer)return res.sendStatus(401);req.user=viewer;req.isImpersonated=!!req.get('x-fixture-impersonated');next();}});
    delete require.cache[require.resolve('../../middleware/requireLogisticsAccess')];
    const express=require('express'),request=require('supertest'),app=express();app.use(express.json());
    app.use('/api',require('../../routes/hubQualityDisposition')({pool:runtime}));
    app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code||'unknown'}));
    const endpoint='/api/'+site;
    api={get:()=>request(app).get(endpoint),post:(action,body)=>request(app).post(endpoint+'/'+action).send(body)};
    await api.get().expect(401);
    viewer={id:approver,role:'employee',logistics_role:'warehouse_operator'};
    await api.get().set('x-fixture-impersonated','1').expect(403);
    await api.get().expect(200);
  }
  const list=async user=>(await quality.list(qp,actor(user),site)).requests;
  const req=async kind=>{await send(qa,'qualityDisposition',{planId,disposition:kind});return (await list(approver)).find(x=>x.kind===(kind==='rework_requested'?'rework':'dispose')&&x.state==='pending');};
  const rework=await req('rework_requested');assert.ok(rework?.canApprove);
  await assert.rejects(quality.list(qp,actor(owner),site));
  const approve={requestId:rework.id,commandId:id(),positionEvent:rework.positionEvent,decision:'approve',quantity:'100'};
  await assert.rejects(quality.decide(qp,actor(qa),site,approve)); // requestor cannot approve
  await assert.rejects(quality.decide(qp,actor(approver),site,{...approve,quantity:'99'}));
  if(native){assert.equal((await api.post('decision',approve).expect(200)).body.data.state,'approved');}
  else assert.equal((await quality.decide(qp,actor(approver),site,approve)).state,'approved');
  assert.equal((await quality.decide(qp,actor(approver),site,approve)).replayed,true);
  const run={requestId:rework.id,commandId:id(),positionEvent:rework.positionEvent,lines:rework.lines.map(({lineId,units})=>({lineId,units})),attested:true};
  await assert.rejects(quality.execute(qp,actor(approver),site,run));
  await assert.rejects(quality.execute(qp,actor(executor),site,{...run,lines:run.lines.map(x=>({...x,units:'99'}))}));
  await assert.rejects(async()=>quality.execute(qp,actor(executor),site,{...run,attested:false}));
  assert.equal((await quality.execute(qp,actor(executor),site,run)).state,'reworked');
  assert.equal((await quality.execute(qp,actor(executor),site,run)).replayed,true);
  assert.equal((await view(qa)).stock.find(r=>r.sku_id===output).on_hand,'100');
  assert.equal((await view(qa)).stock.find(r=>r.sku_id===output).available,'0');
  const rr=(await list(reviewer)).find(x=>x.id===rework.id);
  const recheck={requestId:rr.id,commandId:id(),positionEvent:rr.positionEvent,checks:[{checkCode:'weight',passed:true},{checkCode:'seal',passed:true}]};
  await assert.rejects(quality.recheck(qp,actor(executor),site,recheck));
  assert.equal((await quality.recheck(qp,actor(reviewer),site,recheck)).state,'rechecked_passed_quarantined');
  await assert.rejects(send(qa,'qualityRelease',{planId,positionEvent:rr.positionEvent,destinationBinId:bins.S}));
  // Same existing source failed seal remains immutable; grant only explicit
  // conservative successor planning and execution to synthetic actors.
  await query("UPDATE wms_assembly_grants SET can_plan_rework_successor=true WHERE custody_id=$1 AND user_id=$2",[site,owner]);
  await query("UPDATE wms_assembly_grants SET can_execute_rework_successor=true,can_issue_batch=true,can_record_output=true WHERE custody_id=$1 AND user_id=$2",[site,executor]);
  await query("UPDATE wms_assembly_grants SET can_review_quality=true WHERE custody_id=$1 AND user_id=$2",[site,approver]);
  await query("UPDATE wms_assembly_grants SET can_release_output=true WHERE custody_id=$1 AND user_id=$2",[site,reviewer]);
  let merchantPool=pool,operatorPool=qp,reworkApi=null;
  if(native){
    await query("ALTER ROLE oxsteed_hub_merchant LOGIN");
    const rt=require('../../services/hubOperationsRuntime');
    const env={...process.env,NODE_ENV:'test',OXSTEED_HUB_OPERATIONS_ENABLED:'true',WMS_RUNTIME_ENABLED:'true',OXSTEED_HUB_TRIAL:'false',
      DATABASE_URL:'postgresql://synthetic@127.0.0.1:55497/postgres',
      HUB_MERCHANT_DATABASE_URL:'postgresql://oxsteed_hub_merchant@127.0.0.1:55497/postgres',
      HUB_OPERATOR_DATABASE_URL:'postgresql://oxsteed_hub_operator@127.0.0.1:55497/postgres'};
    merchantPool=rt.runtime('merchant',env);operatorPool=rt.runtime('operator',env);
    t.after(()=>Promise.all([merchantPool.close(),operatorPool.close()]));
    const express=require('express'),request=require('supertest'),app=express();app.use(express.json());
    app.use('/api',require('../../routes/hubRework')({pools:{merchant:merchantPool,operator:operatorPool}}));
    app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code||'unknown'}));
    reworkApi={get:mode=>request(app).get('/api/'+mode+'/'+site),post:(mode,action,b)=>request(app).post('/api/'+mode+'/'+site+'/'+action).send(b)};
    viewer=null;await reworkApi.get('merchant').expect(401);
    viewer={id:owner,role:'customer',logistics_role:'business_buyer'};
    await reworkApi.get('merchant').set('x-fixture-impersonated','1').expect(403);
    await reworkApi.get('merchant').expect(200);
    await reworkApi.get('operator').expect(403);
  }
  const reworkJob=id(),outsiderJob=id();
  await query("INSERT INTO jobs VALUES($1,$2,$3,'in_progress','Rework'),($4,$5,$3,'in_progress','Unrelated')",[reworkJob,owner,worker,outsiderJob,buyer]);
  const sourceList=await successor.list(merchantPool,actor(owner),site,'merchant');
  assert.deepEqual(sourceList.jobs.map(x=>x.id),[reworkJob]); // source job already used, outsider absent
  const source=sourceList.sources.find(x=>x.requestId===rework.id);
  assert.equal(source.canPlan,true);assert.equal(source.state,'eligible');
  const proposal={sourceRequestId:rework.id,commandId:id(),workstationReservationId:bench.id};
  await assert.rejects(successor.plan(merchantPool,actor(buyer),site,proposal));
  await assert.rejects(successor.plan(merchantPool,actor(owner),site,{...proposal,jobId:job}));
  await assert.rejects(successor.plan(merchantPool,actor(owner),site,{...proposal,jobId:outsiderJob}));
  const first=native?(await reworkApi.post('merchant','plan',proposal).expect(200)).body.data:await successor.plan(merchantPool,actor(owner),site,proposal);
  assert.equal((await successor.plan(merchantPool,actor(owner),site,proposal)).replayed,true);
  await assert.rejects(successor.plan(merchantPool,actor(owner),site,{...proposal,commandId:id()}));
  const cancel={successorPlanId:first.id,commandId:id()};
  assert.equal((await successor.cancel(merchantPool,actor(owner),site,cancel)).state,'cancelled');
  assert.equal((await successor.cancel(merchantPool,actor(owner),site,cancel)).replayed,true);
  assert.deepEqual(await successor.plan(merchantPool,actor(owner),site,proposal),{id:first.id,state:'cancelled',replayed:true});
  await assert.rejects(successor.execute(operatorPool,actor(executor),site,{successorPlanId:first.id,commandId:id(),quantity:'100',quarantineBinId:bins.QA,attested:true}));
  const nextProposal={...proposal,commandId:id(),jobId:reworkJob};
  const next=await successor.plan(merchantPool,actor(owner),site,nextProposal);
  assert.deepEqual(await successor.plan(merchantPool,actor(owner),site,proposal),{id:first.id,state:'cancelled',replayed:true});
  const conversion={successorPlanId:next.id,commandId:id(),quantity:'100',quarantineBinId:bins.QA,attested:true};
  await assert.rejects(successor.plan(merchantPool,actor(owner),site,{...nextProposal,jobId:null}));
  assert.equal((await successor.list(operatorPool,actor(executor),site,'operator')).jobs.length,0);
  await query("UPDATE jobs SET assigned_helper_id=$2 WHERE id=$1",[reworkJob,other]);
  const changed=(await successor.list(operatorPool,actor(executor),site,'operator')).sources.find(x=>x.requestId===rework.id);
  assert.equal(changed.canExecute,false);assert.equal(changed.state,'changed');
  await assert.rejects(successor.execute(operatorPool,actor(executor),site,conversion));
  await query("UPDATE jobs SET assigned_helper_id=$2 WHERE id=$1",[reworkJob,worker]);
  // Generic issue/output APIs cannot consume source quarantine or create
  // successor output before the atomic authorized conversion.
  await assert.rejects(send(executor,'issue',{planId:next.id}));
  await assert.rejects(successor.execute(operatorPool,actor(approver),site,conversion));
  await assert.rejects(successor.execute(operatorPool,actor(executor),site,{...conversion,quantity:'99'}));
  await assert.rejects(successor.execute(operatorPool,actor(executor),site,{...conversion,quarantineBinId:bins.S}));
  if(native){
    viewer={id:executor,role:'employee',logistics_role:'warehouse_operator'};
    await reworkApi.get('operator').expect(200);
    const both=await Promise.all([reworkApi.post('operator','execute',conversion).expect(200).then(r=>r.body.data),successor.execute(operatorPool,actor(executor),site,conversion)]);
    assert.deepEqual(both.map(x=>x.replayed).sort(),[false,true]);
  }else assert.equal((await successor.execute(operatorPool,actor(executor),site,conversion)).state,'quarantined');
  assert.equal((await successor.execute(operatorPool,actor(executor),site,conversion)).replayed,true);
  assert.deepEqual(await successor.plan(merchantPool,actor(owner),site,nextProposal),{id:next.id,state:'quarantined',replayed:true});
  await assert.rejects(successor.execute(operatorPool,actor(executor),site,{...conversion,commandId:id()}));
  await assert.rejects(successor.cancel(merchantPool,actor(owner),site,{successorPlanId:next.id,commandId:id()}));
  const {rows:[lineage]}=await query("SELECT h.*,e.source_operation_id,e.output_operation_id,e.output_lpn_id FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions e USING(successor_plan_id,custody_id) WHERE h.successor_plan_id=$1",[next.id]);
  assert.equal(lineage.source_plan_id,planId);
  assert.deepEqual((await query('SELECT job_id,helper_id FROM hub_ops_batch_jobs WHERE plan_id=$1',[next.id])).rows[0],{job_id:reworkJob,helper_id:worker});
  assert.equal((await query('SELECT count(*)::int n FROM hub_ops_batch_jobs WHERE job_id=$1',[reworkJob])).rows[0].n,1);
  const stock=(await view(qa)).stock;const previous=stock.find(x=>x.lpn_id===lineage.source_lpn_id),replacement=stock.find(x=>x.lpn_id===lineage.output_lpn_id);
  assert.equal(previous.on_hand,'0');assert.equal(previous.available,'0');assert.equal(replacement.on_hand,'100');assert.equal(replacement.available,'0');assert.equal(replacement.bucket,'quarantine');
  assert.notEqual(previous.lot,replacement.lot);assert.equal(previous.sku_id,replacement.sku_id);
  const {rows:events}=await query("SELECT id,sum(book_delta)::text amount FROM wms_inventory_ledger WHERE id IN($1,$2) GROUP BY id",[lineage.source_operation_id,lineage.output_operation_id]);
  assert.equal(events.find(x=>x.id===lineage.source_operation_id).amount,'-100');assert.equal(events.find(x=>x.id===lineage.output_operation_id).amount,'100');
  const commerceActor={userId:owner,country:'HT',businessId:2};
  const bindInput={custodyId:site,productId:product,variantId:variant};
  await assert.rejects(bindCommerceProduct(pool,commerceActor,bindInput));
  const checked={planId:next.id,checks:[{checkCode:'weight',passed:true},{checkCode:'seal',passed:true}]};
  await assert.rejects(send(executor,'review',checked)); // conversion actor not QA
  await assert.rejects(send(reviewer,'review',checked)); // previous recheck reviewer not fresh
  await query("INSERT INTO wms_assignments(custody_id,user_id,can_review) VALUES($1,$2,true)",[site,worker]);
  await query("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_review_quality,can_release_output) VALUES($1,$2,'operator',true,true)",[site,worker]);
  await assert.rejects(send(worker,'review',checked)); // hired worker cannot certify own output
  await send(approver,'review',checked);
  const fresh=(await view(qa)).stock.find(x=>x.lpn_id===lineage.output_lpn_id);
  // QA actor cannot independently release even if given release authority.
  await query("UPDATE wms_assembly_grants SET can_release_output=true WHERE custody_id=$1 AND user_id=$2",[site,approver]);
  await assert.rejects(send(approver,'qualityRelease',{planId:next.id,positionEvent:fresh.position_event,destinationBinId:bins.S}));
  await assert.rejects(send(worker,'qualityRelease',{planId:next.id,positionEvent:fresh.position_event,destinationBinId:bins.S}));
  await send(reviewer,'qualityRelease',{planId:next.id,positionEvent:fresh.position_event,destinationBinId:bins.S});
  const binding=await bindCommerceProduct(pool,commerceActor,bindInput);assert.equal(binding.stockSource,'WMS');
  const offer=await draftCommerceOffer(pool,commerceActor,{productId:product,requestId:id(),expectedRevision:0,currency:'HTG',unitMinor:'500'});assert.equal(offer.currency,'HTG');
  const {rows:eligible}=await query('SELECT lpn_id,available::text FROM wms_commerce_qa_stock WHERE business_product_id=$1',[product]);
  assert.deepEqual(eligible,[{lpn_id:lineage.output_lpn_id,available:'100'}]);
  const ready=(await view(owner)).stock.find(x=>x.line_id===replacement.line_id);
  assert.equal(ready.available,'100');assert.equal(ready.on_hand,'100');
  assert.equal((await query("SELECT passed FROM wms_assembly_quality_seals WHERE plan_id=$1",[planId])).rows[0].passed,false);
  assert.equal((await query("SELECT count(*)::int AS n FROM wms_assembly_quality_releases WHERE plan_id=$1",[planId])).rows[0].n,0);
  const result=(await successor.list(operatorPool,actor(executor),site,'operator')).sources.find(x=>x.requestId===rework.id);assert.equal(result.state,'released');
  assert.deepEqual(await successor.plan(merchantPool,actor(owner),site,nextProposal),{id:next.id,state:'released',replayed:true});
  assert.equal((await successor.execute(operatorPool,actor(executor),site,conversion)).state,'released');
});
