'use strict';
const {randomUUID:id}=require('node:crypto');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture,prepareDock,bookCarrier}=require('./fixture.cjs');
const hub=require('../../services/hubOperationsService');
const gate=require('../../services/dockGate');
const floor=require('../../services/warehouseCustodyService');
const quality=require('../../services/hubQualityDispositionService');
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

test('Independent disposition: failed lot rework/recheck and exact disposal with no release',async t=>{
  const native=process.env.HUB_QUALITY_TEST_NATIVE==='1';
  const f=await fixture({operations:true,qualityDisposition:true,nativeQuality:native});
  const {site,pool,owner,operator,qa,worker,buyer,other,clerk,pallet,workstation,input,output,station,job,bins,query}=f;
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
  // A later keep-in-quarantine request blocks the earlier approval; a new
  // actionable request and separate approval are needed.
  const firstDispose=await req('disposal_requested');
  const first={requestId:firstDispose.id,commandId:id(),positionEvent:firstDispose.positionEvent,decision:'approve',quantity:'100'};
  await quality.decide(qp,actor(approver),site,first);
  await send(qa,'qualityDisposition',{planId,disposition:'hold'});
  await assert.rejects(quality.execute(qp,actor(executor),site,{...run,requestId:firstDispose.id,commandId:id(),positionEvent:firstDispose.positionEvent}));
  const dispose=await req('disposal_requested');
  const dec={requestId:dispose.id,commandId:id(),positionEvent:dispose.positionEvent,decision:'approve',quantity:'100'};
  await quality.decide(qp,actor(approver),site,dec);
  const body={...run,requestId:dispose.id,commandId:id(),positionEvent:dispose.positionEvent};
  if(native){
    // Actual direct operational DB role cannot fabricate a disposition event
    // or write its ledger. Canonical routine concurrent replays settle once.
    await assert.rejects(qp.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,$5,'assembly_qa_dispose')",[id(),site,executor,id(),Buffer.alloc(32)]),{code:'23514'});
    await assert.rejects(qp.query("INSERT INTO hub_quality_disposition_executions DEFAULT VALUES"),{code:'42501'});
    const both=await Promise.all([quality.execute(qp,actor(executor),site,body),quality.execute(qp,actor(executor),site,body)]);
    assert.deepEqual(both.map(x=>x.replayed).sort(),[false,true]);
  }else assert.equal((await quality.execute(qp,actor(executor),site,body)).state,'disposed');
  assert.equal((await quality.execute(qp,actor(executor),site,body)).replayed,true);
  await assert.rejects(quality.execute(qp,actor(executor),site,{...body,commandId:id()}));
  const stock=(await view(qa)).stock.find(r=>r.sku_id===output);
  assert.equal(stock.on_hand,'0');assert.equal(stock.available,'0');assert.equal(stock.bucket,'quarantine');
  const {rows:[ledger]}=await query("SELECT sum(book_delta)::text AS n,count(*)::int AS events FROM wms_inventory_ledger WHERE line_id=$1 AND kind='assembly_qa_dispose'",[stock.line_id]);assert.equal(ledger.n,'-100');assert.equal(ledger.events,1);
  assert.equal((await list(approver)).find(x=>x.id===dispose.id).state,'disposed');
  if(native){assert.equal((await api.get().expect(200)).body.data.requests.find(x=>x.id===dispose.id).state,'disposed');}
  assert.equal((await query("SELECT passed FROM wms_assembly_quality_seals WHERE plan_id=$1",[planId])).rows[0].passed,false);
  await assert.rejects(send(qa,'qualityDisposition',{planId,disposition:'disposal_requested'}));
  await assert.rejects(send(qa,'qualityRelease',{planId,positionEvent:stock.position_event,destinationBinId:bins.S}));
});
