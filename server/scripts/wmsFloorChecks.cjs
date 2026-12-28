'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');

module.exports=({q,id,staff,second,other,merchant,house,snapshot,http,write,ok,
  zone,bin,profile,line,receipt,db,service,actor})=>{
  const read=()=>snapshot(house);
  const post=(body,user=staff)=>write(body,house,user);
  const scan=async code=>(await read()).balances.find(b=>b.lpn===code);
  const shape=(p,kind,toBin,extra={})=>({kind,lpnId:p.lpn_id,positionEvent:p.position_event,fromBin:p.bin_id,toBin,...extra});
  const target=(p,kind,extra={})=>({kind,lineId:p.line_id,positionEvent:p.position_event,...extra});
  let sku,dock,store,store2,qa,zoneId,serialSku,ambient;
  const expected=(overrides={})=>({skuId:sku,lot:'LOT-2',expiry:'2099-03-15',expected:'10',extra:'2',...overrides});
  const inbound=(lpn,quantity,extra={})=>receipt({lpn,toBin:dock,
    lines:[line({skuId:sku,quantity,uom:'EA',lot:'LOT-2',expiry:'2099-03-15'})],...extra});
  const place=(p,toBin=store)=>shape(p,'putaway',toBin,{reason:'passed'});
  const correction=(p,delta,reason)=>target(p,'adjust',{delta,reason});
  const statuses=results=>results.map(r=>r.status).sort();
  const rule=(overrides={})=>({kind:'policy',version:'1',directed:true,stockZone:zoneId,requireLot:true,
    minimumDays:'10',coldChain:false,fastPick:true,...overrides});
  test('floor grants are explicit and local, ASN lines cannot cross ownership or duplicate SKU',async()=>{
    await q(`INSERT INTO wms_assignments(custody_id,user_id,can_review,can_adjust,can_configure)
      VALUES ($1,$2,true,true,true),($1,$3,true,false,false)`,[house,second,other]);
    await ok(post(zone('FLOOR')));
    zoneId=(await read()).zones.find(z=>z.code==='FLOOR').id;
    for (const [name,type] of [['IN','receiving'],['Z1','stock'],['Z2','stock'],['CHECK','quarantine']]) {
      await ok(post({...bin(zoneId,name,type),fastPick:name==='Z2'}));
    }
    await ok(post(profile({sku:'T2',barcode:'99888',variantId:null,trackSerial:true})));
    const data=await read();
    [dock,store,store2,qa]=['IN','Z1','Z2','CHECK'].map(code=>data.bins.find(b=>b.code===code).id);
    sku=data.skus.find(s=>s.sku==='RICE').id;
    serialSku=data.skus.find(s=>s.sku==='T2').id;
    ambient=data.bins.find(b=>b.code==='OK1').id;
    const foreign=(await snapshot(merchant)).skus[0];
    await post({kind:'asn',code:'X',lines:[expected()]}).expect(403);
    await post(rule()).expect(403);
    await post({kind:'asn',code:'X',lines:[expected({skuId:foreign.id})]},second).expect(409);
    await post({kind:'asn',code:'X',lines:[expected(),expected()]},second).expect(400);
    await post({kind:'asn',code:'X',lines:[expected({extra:'-1'})]},second).expect(400);
    await post({...rule(),predicate:'arbitrary'},second).expect(400);
    await post(rule({stockZone:(await snapshot(merchant)).zones[0].id}),second).expect(409);
  });

  test('ASN partial and competing over receipts, matching trace, stale close and independent reconciliation',async()=>{
    const asn={kind:'asn',code:'NOTICE',lines:[expected()],requestId:id()};
    const asnId=(await ok(post(asn,second))).operationId;
    await post(asn,second).expect(200);
    await post(inbound('MISS','1',{asnId,lines:[line({skuId:sku})]})).expect(409);
    await post(inbound('MISS','1',{asnId:id()})).expect(409);
    const partial=await ok(post(inbound('FIRST','6',{asnId})));
    const a=(await read()).asns.find(a=>a.id===asnId);
    assert.equal(a.lines[0].received,'6');
    assert.equal(a.variance,'short');
    await post(place(await scan('FIRST'))).expect(409);
    const results=await Promise.all([post(inbound('PLUS1','6',{asnId})),post(inbound('PLUS2','6',{asnId}))]);
    assert.deepEqual(statuses(results),[201,409]);
    const now=(await read()).asns.find(a=>a.id===asnId);
    assert.equal(now.lines[0].received,'12');
    const close={kind:'reconcile',asnId,lastReceipt:now.last_receipt,outcome:'over',requestId:id()};
    await post({...close,lastReceipt:partial.operationId},second).expect(409);
    await post(close).expect(403);
    await q('UPDATE wms_assignments SET can_review=true WHERE user_id=$1 AND custody_id=$2',[staff,house]);
    await post(close).expect(409);
    await ok(post(close,second));
    await post(close,second).expect(200);
    await post(inbound('LATE','1',{asnId})).expect(409);
    await ok(post(place(await scan('FIRST'))));
    assert.equal((await scan('FIRST')).available,'6');
    await q('UPDATE wms_assignments SET can_review=false WHERE user_id=$1 AND custody_id=$2',[staff,house]);
    assert.ok(!(await snapshot(merchant)).asns.some(a=>a.id===asnId));
  });

  test('short and exact notices close against the current receipt without manufacturing missing units',async()=>{
    for (const [label,quantity,outcome] of [['SHORT','8','short'],['EXACT','10','exact']]){
      const asnId=(await ok(post({kind:'asn',code:label,lines:[expected({extra:'0'})]}))).operationId;
      const {operationId:lastReceipt}=await ok(post(inbound(label,quantity,{asnId})));
      const close={kind:'reconcile',asnId,lastReceipt,outcome};
      await post({...close,outcome:'over'},second).expect(409);
      await ok(post(close,second));
      assert.equal((await scan(label)).on_hand,quantity);
    }
  });

  test('blind inspection, QA restriction, independent release, stale scan and competing transfers',async()=>{
    const op=inbound('BLIND','5');
    assert.deepEqual(statuses(await Promise.all([post(op),post(op)])),[200,201]);
    const p=await scan('BLIND');
    await ok(post(shape(p,'inspect',dock)));
    await post(place(p)).expect(409);
    await ok(post(shape(await scan('BLIND'),'hold',qa,{reason:'review'}),second));
    const held=await scan('BLIND');
    assert.equal(held.available,'0');
    await post(place(held)).expect(409);
    await post(shape(held,'transfer',store)).expect(409);
    await post(shape(held,'release',dock)).expect(403);
    await post(shape(held,'release',dock),second).expect(409);
    await ok(post(shape(held,'release',dock),other));
    const released=await scan('BLIND');
    assert.equal(released.available,'0');
    await ok(post(place(released)));
    const at=await scan('BLIND');
    await post(shape(at,'transfer',(await snapshot(merchant)).bins[0].id)).expect(409);
    assert.deepEqual(statuses(await Promise.all([post(shape(at,'transfer',store2)),post(shape(at,'transfer',ambient))])),[201,409]);
    assert.equal((await scan('BLIND')).on_hand,'5');
    await ok(post(shape(await scan('BLIND'),'hold',qa,{reason:'damaged'})));
    assert.equal((await scan('BLIND')).available,'0');
  });

  test('manual corrections require grants, signed exact changes, available units and an unspent position',async()=>{
    const first=await scan('FIRST');
    const change={...correction(first,'-2','loss'),requestId:id()};
    await post(change).expect(403);
    await post(correction(first,'-7','loss'),second).expect(409);
    await post(correction(first,'-1','found'),second).expect(409);
    await post(correction(first,1,'found'),second).expect(400);
    const hold=await service.internalMovement(db,actor,house,{...target(first,'reserve',{units:'5'}),requestId:id()});
    await post(change,second).expect(409);
    await service.internalMovement(db,actor,house,{kind:'unreserve',reservationId:hold.operationId,requestId:id()});
    assert.deepEqual(statuses(await Promise.all([post(change,second),post(change,second)])),[200,201]);
    await post(correction(first,'2','found'),second).expect(409);
    assert.equal((await scan('FIRST')).on_hand,'4');
    assert.equal((await read()).asns.find(a=>a.code==='NOTICE').lines[0].received,'12');
    const serial=line({skuId:serialSku,quantity:'1',uom:'EA',serial:'SERIAL-2'});
    await ok(post(inbound('ONE','1',{lines:[serial]})));
    await post(correction(await scan('ONE'),'1','found'),second).expect(409);
  });

  test('count freeze, separate observation, dual approval race and exact compensating movement',async()=>{
    const p=await scan('FIRST');
    const start=target(p,'count');
    const results=await Promise.all([post(start),post(start)]);
    assert.deepEqual(statuses(results),[201,409]);
    const countId=results.find(r=>r.status===201).body.data.operationId;
    const active=(await read()).counts.find(c=>c.id===countId);
    assert.equal(active.expected,null);
    assert.equal((await scan('FIRST')).available,'0');
    await post(shape(p,'transfer',store2)).expect(409);
    await post(correction(p,'1','found'),second).expect(409);
    await write({kind:'observe',countId,observed:'3'},merchant).expect(409);
    const observation={kind:'observe',countId,observed:'3',requestId:id()};
    const observationId=(await ok(post(observation,second))).operationId;
    await post(observation,second).expect(200);
    await post({...observation,requestId:id(),observed:'1'}).expect(409);
    const approve={kind:'adjust',countId,observationId};
    await post(approve,second).expect(409);
    await post(approve).expect(403);
    await post({...approve,delta:'3'},other).expect(400);
    const race=await Promise.all([post(approve,other),post(approve,other)]);
    assert.deepEqual(statuses(race),[201,409]);
    const final=await scan('FIRST');
    assert.equal(final.on_hand,'3');
    assert.equal(final.available,'3');
    assert.equal((await read()).counts.find(c=>c.id===countId).status,'posted');
    assert.equal((await q('SELECT adjustment_delta FROM wms_movements WHERE count_id=$1',[countId]))[0].adjustment_delta,'-1');
  });

  test('no variance closes directly, rejected observations can be recounted, failed posting rolls back',async()=>{
    const p=await scan('FIRST');
    const start=()=>post(target(p,'count'));
    const first=(await ok(start())).operationId;
    await ok(post({kind:'observe',countId:first,observed:'3'}));
    assert.equal((await read()).counts.find(c=>c.id===first).status,'matched');
    const secondCount=(await ok(start())).operationId;
    const obs=await ok(post({kind:'observe',countId:secondCount,observed:'9'}));
    const reject={kind:'cancel_count',countId:secondCount,reason:'recount',observationId:obs.operationId};
    await post({...reject,observationId:null},other).expect(409);
    await ok(post(reject,other));
    assert.equal((await scan('FIRST')).on_hand,'3');
    const countId=(await ok(start())).operationId;
    const {operationId:observationId}=await ok(post({kind:'observe',countId,observed:'8'}));
    const cmd={kind:'adjust',countId,observationId,requestId:id()};
    await q(`CREATE FUNCTION synthetic_adjust_outage() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$;
      CREATE TRIGGER synthetic_interrupt_adjust BEFORE INSERT ON wms_outbox
        FOR EACH ROW EXECUTE FUNCTION synthetic_adjust_outage()`);
    try {
      await assert.rejects(service.post(db,{...actor,userId:second},house,cmd),{code:'P0001'});
      assert.equal((await read()).counts.find(c=>c.id===countId).status,'variance');
      assert.equal((await scan('FIRST')).on_hand,'3');
    } finally {
      await q('DROP TRIGGER synthetic_interrupt_adjust ON wms_outbox; DROP FUNCTION synthetic_adjust_outage()');
    }
    await ok(post(cmd,second));
    await post(cmd,second).expect(200);
    assert.equal((await scan('FIRST')).on_hand,'8');
  });

  test('directed fast-pick constraints, minimum shelf life and policy version pinning',async()=>{
    const x=await Promise.all([post(rule(),second),post(rule(),second)]);
    assert.deepEqual(statuses(x),[201,409]);
    await post(inbound('P2','4')).expect(409);
    await ok(post(inbound('P2','4',{policyVersion:'2'})));
    const docked=await scan('P2');
    const route=await service.destinations(db,actor,house,docked.lpn_id,docked.position_event);
    assert.deepEqual(route.stock,[store2]);
    await post(place(docked,store)).expect(409);
    await post(place(docked,ambient)).expect(409);
    const expiry=(await q("SELECT ((current_timestamp AT TIME ZONE 'UTC')::date+5)::text AS day"))[0].day;
    await ok(post(inbound('SOON','2',{policyVersion:'2',lines:[line({skuId:sku,expiry})]})));
    await post(place(await scan('SOON'),store2)).expect(409);
    await post(shape(await scan('SOON'),'inspect',dock)).expect(409);
    const boundary=(await q("SELECT ((current_timestamp AT TIME ZONE 'UTC')::date+10)::text AS day"))[0].day;
    await ok(post(inbound('BOUNDARY','2',{policyVersion:'2',lines:[line({skuId:sku,expiry:boundary})]})));
    await ok(post(place(await scan('BOUNDARY'),store2)));
    await ok(post(rule({version:'2',directed:false}),second));
    await post(place(docked,store)).expect(409);
    await ok(post(place(docked,store2)));
    await post(shape(await scan('P2'),'transfer',ambient)).expect(409);
    await ok(post(inbound('P3','2',{policyVersion:'3'})));
    await ok(post(place(await scan('P3'),store)));
  });

  test('temperature evidence, qualified destinations, immutability and ledger reconciliation',async()=>{
    await q('UPDATE warehouses SET is_cold_storage=true WHERE id=1');
    const cold={coldChain:true,minC:'2',maxC:'8'};
    for (const [name,bucket] of [['C-IN','receiving'],['C-OK','stock'],['C-NARROW','stock']]) {
      await ok(post({...bin(zoneId,name,bucket),...cold,maxC:name==='C-NARROW'?'6':'8'}));
    }
    await ok(post(rule({...cold,version:'3'}),second));
    const bins=(await read()).bins;
    const find=name=>bins.find(b=>b.code===name).id;
    const op=inbound('REFRIGERATED','9',{policyVersion:'4',toBin:find('C-IN')});
    await post(op).expect(409);
    await post({...op,temperatureC:'9.1'}).expect(409);
    await ok(post({...op,temperatureC:'4.5'}));
    const position=await scan('REFRIGERATED');
    await post({...place(position,find('C-NARROW')),temperatureC:'4'}).expect(409);
    await post({...place(position,find('C-OK')),temperatureC:'1.9'}).expect(409);
    await ok(post({...place(position,find('C-OK')),temperatureC:'3'}));
    for(const table of ['wms_counts','wms_observations','wms_asns','wms_asn_lines','wms_reconciliations']) {
      await assert.rejects(q('DELETE FROM '+table+' WHERE false'),{code:'55000'});
    }
    assert.deepEqual(await q(`WITH replay AS (
      SELECT line_id,sum(book_delta) units,sum(reserve_delta) held FROM wms_inventory_ledger GROUP BY line_id
      ) SELECT b.line_id FROM replay r FULL JOIN wms_line_balances b USING(line_id)
      WHERE r.units IS DISTINCT FROM b.on_hand OR r.held IS DISTINCT FROM b.reserved
        OR b.available<0 OR b.reserved>b.on_hand OR b.reserved<0 OR b.available>b.on_hand-b.reserved`),[]);
    const contract=require('../staging/wms/contracts.floor.v1.json');
    const emitted=(await q('SELECT DISTINCT event_type FROM wms_outbox')).map(e=>e.event_type);
    for (const event of contract.additionalMovementEvents) assert.ok(emitted.includes(event));
    assert.deepEqual(await q(`SELECT m.id FROM wms_movements m LEFT JOIN wms_outbox e ON e.event_id=m.id
      WHERE e.custody_id IS DISTINCT FROM m.custody_id OR e.event_type<>'wms.inventory.'||m.kind||'.v1'`),[]);
  });
  test('populated Phase 1 upgrade preserves book quantity, position, outbox and the original retry key',
    ()=>require('./wmsUpgradeCheck.cjs')({db,service,id}));
};
