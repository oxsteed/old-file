'use strict';
const {randomUUID:id}=require('node:crypto');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture,prepareDock,bookCarrier}=require('./fixture.cjs');
const hub=require('./workflow');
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
  const line=(await hub.workspace(pool,actor(operator),site)).stock.find(l=>l.lpn_id===pallet.id);
  await send(operator,'reconcile',{asnId:asn.id,lastReceipt:line.position_event,outcome:'exact'});
  await send(operator,'putaway',{lpnId:pallet.id,positionEvent:line.position_event,fromBin:bins.IN,toBin:bins.S,reason:'passed'});
  return line.line_id;
}

test('Haiti: rent, book, receive, make 100, QA, sell 10, ship, collect, reconcile 90',async t=>{
  const f=await fixture();
  const {site,pool,owner,operator,qa,worker,buyer,other,clerk,pallet,workstation,input,output,station,job,bins,query}=f;
  t.after(()=>pool.end());
  const send=(user,kind,input,requestId=id())=>hub.execute(pool,actor(user),site,{kind,input,requestId});
  const view=user=>hub.workspace(pool,actor(user),site);
  const scenario=(name,run)=>t.test(name,()=>f.scenario(tx=>run(
    (user,kind,input)=>hub.execute(tx,actor(user),site,{kind,input,requestId:id()}),
    user=>hub.workspace(tx,actor(user),site)
  )));
  await assert.rejects(hub.workspace(pool,actor(id()),site),{code:'hub_scope'});
  await assert.rejects(hub.workspace(pool,{userId:owner,country:'US'},site),{code:'hub_scope'});
  const rates=(await view(owner)).rates;
  assert.equal((await view(owner)).grants.publish,true);
  assert.equal((await view(operator)).grants.review,false);
  assert.equal((await view(qa)).grants.review,true);
  assert.equal((await view(qa)).grants.pick,false);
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
    await send(operator,'confirm',{reservationId});
    await send(operator,'occupy',{reservationId});
  }
  const lineId=await inbound(f,send,slot.id);
  const recipe=await send(owner,'recipe',{outputSkuId:output,outputUnits:'100',
    components:[{skuId:input,units:'100'}],checks:['weight','seal']});
  await send(operator,'approve',{draftId:recipe.id,version:'1'});
  const spec={bomDraftId:recipe.id,workstationReservationId:bench.id,batchCount:'1',inputs:[{lineId,units:'100'}],
    jobId:job,laborMinor:'1000',materialsMinor:'2000'};
  await assert.rejects(send(owner,'plan',{...spec,jobId:id()}),{code:'hub_assignment'});
  const {id:planId}=await send(owner,'plan',spec);
  await send(operator,'issue',{planId});
  await send(operator,'output',{planId,quarantineBinId:bins.QA,lines:[{units:'100',lot:'SOAP1',serial:null,expiry:null}]});
  assert.equal((await view(worker)).balance,'1000');
  const publish={planId,expectedRevision:0,unitMinor:'500'};
  await assert.rejects(send(owner,'publish',publish),{code:'hub_lot'});
  const review={planId,checks:['weight','seal'].map(checkCode=>({checkCode,passed:true}))};
  await assert.rejects(send(operator,'review',review));
  await scenario('one failed QA check prevents release and publication',async(run,inspect)=>{
    const result=await run(qa,'review',{planId,checks:[review.checks[0],{checkCode:'seal',passed:false}]});
    assert.equal(result.state,'failed');
    const [batch]=(await inspect(qa)).batches;
    assert.equal(batch.state,'failed');
    await assert.rejects(run(qa,'qualityRelease',{planId,positionEvent:batch.position_event,destinationBinId:bins.S}));
    await assert.rejects(run(owner,'publish',publish),{code:'hub_lot'});
    assert.equal((await inspect(buyer)).listings.length,0);
  });
  await send(qa,'review',review);
  const {position_event:positionEvent}=(await view(qa)).batches[0];
  await send(qa,'qualityRelease',{planId,positionEvent,destinationBinId:bins.S});
  for(const reservationId of [bench.id,slot.id]) await send(operator,'release',{reservationId});
  const {id:offerId}=await send(owner,'publish',publish);
  assert.equal((await view(buyer)).listings[0].available,'100');
  const cart={offerId,units:'10',stationId:station,acceptedMinor:'5000',assisted:false};
  await assert.rejects(send(buyer,'order',{...cart,acceptedMinor:'1'}),{code:'hub_quote'});
  const {id:orderId}=await send(buyer,'order',cart);
  await send(operator,'reserve',{orderId});
  const selected=async()=> (await view(operator)).orders.find(o=>o.id===orderId);
  const task=await selected();
  const scan={orderId,taskId:task.task_id,bin:task.path,lpn:(await query('SELECT code FROM wms_lpns WHERE assembly_plan_id=$1',[planId])).rows[0].code,
    barcode:'0009',units:'10',lot:'SOAP1',serial:null};
  assert.equal((await view(buyer)).listings[0].available,'90');
  await assert.rejects(send(operator,'pick',scan));
  const terms={orderId,pin:'242462',currency:'HTG',acceptedMinor:'5000'};
  await assert.rejects(send(other,'pay',terms),{code:'hub_scope'});
  await assert.rejects(send(buyer,'pay',{...terms,currency:'USD'}),{code:'hub_quote'});
  await scenario('expired reservation blocks payment and can be released without debiting the buyer',async(run,inspect)=>{
    await query("UPDATE hub_orders SET expires_at=now()-interval '1 minute' WHERE id=$1",[orderId]);
    await assert.rejects(run(buyer,'pay',terms),{code:'hub_expired'});
    await run(operator,'cancel',{orderId});
    assert.equal((await inspect(buyer)).balance,'100000');
    assert.equal((await inspect(buyer)).listings[0].available,'100');
  });
  const payKey=id();
  const paid=await send(buyer,'pay',terms,payKey);
  assert.equal((await send(buyer,'pay',terms,payKey)).ticket,undefined);
  assert.equal((await view(owner)).report.held,'5000');
  const hold=(await query('SELECT w.* FROM wms_out_status w JOIN hub_orders o ON o.hold_id=w.id WHERE o.id=$1',[orderId])).rows[0];
  await assert.rejects(floor.post(pool,actor(operator),site,{kind:'out_cancel',requestId:id(),order:hold.code,orderId:hold.id,reason:'withdrawn'}));
  await assert.rejects(send(operator,'pick',{...scan,barcode:'0008'}));
  await send(operator,'pick',scan);
  await send(operator,'pack',{orderId,packageCode:'BOX1'});
  const parcel={orderId,packageCode:'BOX1',lane:'Z|A|R|1|OUT'};
  await send(operator,'stage',parcel);
  await send(operator,'ship',parcel);
  const shelf={orderId,packageCode:'BOX1',shelf:'A1'};
  await assert.rejects(send(other,'shelve',shelf),{code:'hub_scope'});
  await assert.rejects(send(clerk,'shelve',{...shelf,packageCode:'BOX2'}));
  await send(clerk,'shelve',shelf);
  assert.equal((await view(owner)).report.earned,'0');
  const pickup={orderId,pin:terms.pin,packageCode:'BOX1',ticket:paid.ticket};
  await scenario('unclaimed package goes back through two scans and refunds without a merchant credit',async(run,inspect)=>{
    await query("UPDATE hub_orders SET expires_at=now()-interval '1 minute' WHERE id=$1",[orderId]);
    await assert.rejects(run(clerk,'collect',pickup),{code:'hub_pickup'});
    const box={orderId,packageCode:'BOX1'};
    await run(clerk,'returnPackage',box);
    await run(operator,'acceptReturn',box);
    assert.equal((await inspect(buyer)).balance,'100000');
    const report=await inspect(owner);
    assert.equal(report.report.earned,'0');
    assert.equal(report.report.held,'0');
    assert.equal(report.report.refunded,'5000');
    assert.equal(report.reconciliation.issues,0);
  });
  assert.equal((await send(clerk,'collect',{...pickup,ticket:id()})).state,'invalid_ticket');
  assert.equal((await send(clerk,'collect',{...pickup,pin:'111111'})).state,'invalid_ticket');
  const retry=id();
  await send(clerk,'collect',pickup,retry);
  assert.equal((await send(clerk,'collect',pickup,retry)).replayed,true);
  await assert.rejects(send(clerk,'collect',pickup));
  const result=await view(owner);
  assert.equal(result.stock.find(r=>r.sku_id===output).on_hand,'90');
  assert.equal(result.listings[0].available,'90');
  assert.equal(result.balance,'103250');
  assert.deepEqual(result.reconciliation,{total:5,issues:0});
  assert.equal((await view(buyer)).reconciliation,undefined);
  await t.test('reconciliation catches missing, mismatched and unexpected transfers independently',async()=>{
    // Inject faults only inside a rolled-back transaction in the memory fixture.
    // Never update or delete an existing posting, even in this test.
    const extra=id();
    await query('BEGIN');
    try {
      await query(`INSERT INTO hub_transfers(custody_id,reference_id,kind,to_user,amount_minor)
        VALUES($1,$2,'refund',$3,1),($1,$4,'earning',$3,1)`,[site,orderId,buyer,extra]);
      await query("UPDATE hub_orders SET state='returned' WHERE id=$1",[orderId]);
      const diff=await query(`SELECT result FROM hub_reconciliation WHERE custody_id=$1 AND result<>'matched' ORDER BY result`,[site]);
      assert.deepEqual(diff.rows.map(r=>r.result),['mismatch','missing','unexpected']);
    } finally {await query('ROLLBACK');}
    assert.deepEqual((await view(owner)).reconciliation,{total:5,issues:0});
  });
  assert.deepEqual(result.report,{gross:'5000',earned:'4750',fees:'250',rental:'500',production:'3000',
    cost:'300',unsold:'2700',margin:'3950',held:'0',refunded:'0'});
  assert.equal(JSON.stringify(result).includes(paid.ticket),false);
  const receipt=(await view(buyer)).orders[0];
  assert.deepEqual(receipt.history.map(e=>e.state),['requested','reserved','funded','picked','packed','staged','shipped','ready','collected']);
  assert.equal(receipt.package_code,null);
  assert.equal((await view(other)).orders.length,0);
  assert.equal((await view(buyer)).balance,'95000');
  await t.test('one remaining lot cannot be oversold or silently switched to a later offer',async()=>{
    const big={...cart,units:'90',acceptedMinor:'45000'};
    const one=await send(buyer,'order',big);
    const two=await send(other,'order',big);
    const attempts=await Promise.allSettled([one,two].map(row=>send(operator,'reserve',{orderId:row.id})));
    assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
    assert.equal((await view(buyer)).listings[0].available,'0');
    for (const row of [one,two]) await send(operator,'cancel',{orderId:row.id});
    assert.equal((await view(buyer)).listings[0].available,'90');
  });
  await t.test('withdrawal prevents dispatch and restores the same funds and lot exactly once',async()=>{
    const refr=(await send(buyer,'order',cart)).id;
    const order={orderId:refr};
    await send(operator,'reserve',order);
    await send(buyer,'pay',{...terms,...order});
    await send(buyer,'withdraw',order);
    await assert.rejects(send(operator,'pick',{...scan,...order}));
    const cancelKey=id();
    await send(operator,'cancel',order,cancelKey);
    assert.equal((await send(operator,'cancel',order,cancelKey)).replayed,true);
    await assert.rejects(send(operator,'cancel',{orderId},cancelKey),{code:'hub_conflict'});
    assert.equal((await view(buyer)).balance,'95000');
    assert.equal((await view(buyer)).listings[0].available,'90');
    assert.equal((await view(owner)).report.refunded,'5000');
  });
  await t.test('rejected capture rolls back all writes and returns stay out of available stock',async()=>{
    const request=await send(worker,'order',cart);
    await send(operator,'reserve',{orderId:request.id});
    await assert.rejects(send(worker,'pay',{...terms,orderId:request.id}),{code:'hub_balance'});
    assert.equal((await view(worker)).balance,'1000');
    await send(operator,'cancel',{orderId:request.id});
    await send(buyer,'dispute',{orderId});
    await send(clerk,'returnPackage',{orderId,packageCode:'BOX1'});
    await assert.rejects(send(operator,'acceptReturn',{orderId,packageCode:'BOX2'}),{code:'hub_package'});
    await assert.rejects(send(qa,'acceptReturn',{orderId,packageCode:'BOX1'}));
    await send(operator,'acceptReturn',{orderId,packageCode:'BOX1'});
    assert.equal((await view(buyer)).balance,'100000');
    const after=await view(owner);
    assert.equal(after.listings[0].available,'90');
    assert.equal(after.report.earned,'0');
    assert.equal(after.report.refunded,'10000');
    assert.equal(after.balance,'98500');
    assert.deepEqual(after.reconciliation,{total:9,issues:0});
  });
  await t.test('counter sale works without a phone or address and requires a second clerk',async()=>{
    const {cashier}=f;
    const assisted={...cart,assisted:true};
    await assert.rejects(send(buyer,'order',assisted),{code:'hub_scope'});
    await assert.rejects(send(other,'order',assisted),{code:'hub_scope'});
    const orderId=(await send(cashier,'order',assisted)).id;
    await send(operator,'reserve',{orderId});
    const held=(await view(operator)).orders.find(o=>o.id===orderId);
    const original=await send(cashier,'pay',{...terms,orderId});
    await send(operator,'pick',{...scan,orderId,taskId:held.task_id});
    const parcel={orderId,packageCode:'BOX2'};
    await send(operator,'pack',parcel);
    for(const step of ['stage','ship']) await send(operator,step,{...parcel,lane:'Z|A|R|1|OUT'});
    await send(clerk,'shelve',{...parcel,shelf:'A1'});
    const proof={...parcel,ticket:original.ticket,pin:terms.pin};
    await assert.rejects(send(cashier,'collect',proof),{code:'hub_scope'});
    for(let i=0;i<5;i++)assert.equal((await send(clerk,'collect',{...proof,pin:'111111'})).state,'invalid_ticket');
    await assert.rejects(send(clerk,'collect',proof),{code:'hub_pickup'});
    const replacement=await send(cashier,'ticket',{orderId,pin:proof.pin});
    assert.equal((await send(clerk,'collect',proof)).state,'invalid_ticket');
    await send(clerk,'collect',{...proof,ticket:replacement.ticket});
    assert.equal((await view(owner)).report.earned,'4750');
    assert.equal((await view(cashier)).balance,'95000');
    assert.equal((await view(owner)).listings[0].available,'80');
  });
  await t.test('trial login cannot change upstream authority, erase history or fabricate an opening balance',async()=>{
    for (const sql of ['UPDATE users SET is_active=true','UPDATE hub_transfers SET amount_minor=0',
        'DELETE FROM hub_commands','UPDATE hub_accounts SET opening_minor=500000',
        'UPDATE wms_capacity_operator_grants SET can_confirm=true']) {
      await assert.rejects(query(sql),{code:'42501'});
    }
    await assert.rejects(hub.workspace(pool,{...actor(operator),canOperate:false},site),{code:'hub_scope'});
  });
});
