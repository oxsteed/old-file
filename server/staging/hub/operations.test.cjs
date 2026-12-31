'use strict';
const {randomUUID:id}=require('node:crypto');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture,prepareDock,bookCarrier}=require('./fixture.cjs');
const hub=require('../../services/hubOperationsService');
const gate=require('../../services/dockGate');
const floor=require('../../services/warehouseCustodyService');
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

test('Operational Hub: actual WMS commands, paid-evidence fence, Dock arrival, 100 quarantined and independent release',async t=>{
  const f=await fixture({operations:true});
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

  const before=await view(qa);
  assert.equal(before.stock.find(r=>r.sku_id===output).available,'0');
  assert.equal(before.batches[0].state,'quarantine');
  const review={planId,checks:['weight','seal'].map(checkCode=>({checkCode,passed:true}))};
  await assert.rejects(send(operator,'review',review));
  await send(qa,'review',review);
  const {position_event:positionEvent}=(await view(qa)).batches[0];
  assert.equal((await view(owner)).batches[0].position_event,null);
  await send(qa,'qualityRelease',{planId,positionEvent,destinationBinId:bins.S});
  assert.equal((await view(owner)).stock.find(r=>r.sku_id===output).on_hand,'100');
  assert.equal((await view(owner)).stock.find(r=>r.sku_id===output).available,'100');
});
