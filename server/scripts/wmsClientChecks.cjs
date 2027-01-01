'use strict';
// Disposable fixture only. No production connection is constructed here.
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const logger=require.resolve('../utils/logger');
require.cache[logger]={id:logger,filename:logger,loaded:true,exports:new Proxy({},{get:()=>()=>{}})};
const client=require('../services/warehouseClient');
const rates=require('../pricing/warehouseRates');
const billing=require('../services/warehouseBilling');
const floor=require('../services/warehouseCustodyService');

async function rolePool(pool,role){
  const connect=async()=>{
    const db=await pool.connect();
    return {query:async(sql,args)=>{
      const result=await db.query(sql,args);
      if(sql==='BEGIN')await db.query('SET LOCAL ROLE '+role);
      return result;
    },release:()=>db.release()};
  };
  const query=async(sql,args)=>{
    const db=await connect();
    try{await db.query('BEGIN');return await db.query(sql,args);}
    finally{await db.query('ROLLBACK');db.release();}
  };
  return {connect,query};
}

module.exports=async function checks({pool,advance,concurrent=false}){
  assert.equal(process.env.NODE_ENV,'test');
  const q=async(sql,args)=>(await pool.query(sql,args)).rows;
  const [operator,owner,other,author,reviewer,tenant,clientId,site,foreign,house,internal,variant,product]=
    Array.from({length:13},()=>id());
  const actor={userId:owner,country:'HT'},staff={userId:operator,country:'HT'};
  const now=Date.now(),day=n=>new Date(now+n*86400000).toISOString().slice(0,10);
  await q(`CREATE ROLE wms_portal_test NOLOGIN;
    CREATE ROLE wms_consumer_test NOLOGIN;
    CREATE ROLE wms_review_test NOLOGIN;
    GRANT USAGE ON SCHEMA public TO wms_portal_test,wms_consumer_test,wms_review_test;
    GRANT SELECT ON wms_portal_scopes,wms_line_balances,wms_custody_items,wms_out_status,wms_out_lines,
      wms_lpns,wms_asns,wms_asn_status,wms_reconciliations,wms_inbound_windows,wms_charge_history TO wms_portal_test;
    GRANT INSERT ON wms_inbound_windows TO wms_portal_test;
    GRANT EXECUTE ON FUNCTION wms_lock_portal(uuid,uuid,text) TO wms_portal_test;
    GRANT SELECT,INSERT ON wms_rate_drafts,wms_rate_cards,wms_capacity_rate_terms TO wms_review_test;
    GRANT SELECT ON wms_capacity_entitlements,wms_capacity_resources TO wms_review_test;
    GRANT SELECT(id,version,country,currency,status,channel,effective_from,effective_to) ON pricing_rules TO wms_review_test;
    GRANT EXECUTE ON FUNCTION wms_lock_rate_review(uuid,uuid,text) TO wms_review_test;
    GRANT SELECT ON wms_pending_charges TO wms_consumer_test;
    GRANT EXECUTE ON FUNCTION wms_record_charge(uuid,uuid,date) TO wms_consumer_test`);
  const portal=await rolePool(pool,'wms_portal_test'),worker=await rolePool(pool,'wms_consumer_test'),
    pricing=await rolePool(pool,'wms_review_test');
  await q(`INSERT INTO users(id,country) VALUES($1,'HT'),($2,'HT'),($3,'HT'),($4,'HT'),($5,'HT')`,
    [owner,other,operator,author,reviewer]);
  await q("UPDATE users SET role='super_admin',totp_enabled=true WHERE id IN ($1,$2)",[author,reviewer]);
  await q("INSERT INTO businesses(id,user_id,business_name) VALUES (1,$1,'Operator'),(2,$2,'Client')",[operator,owner]);
  await q("INSERT INTO warehouses(id,name,code,country) VALUES (1,'One','HT1','HT'),(2,'Two','HT2','HT')");
  await q('INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1)',[tenant]);
  await q(`INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES
    ($1,$2,'merchant',2),($3,$2,'oxsteed',NULL)`,[clientId,tenant,house]);
  await q(`INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id)
    VALUES ($1,$2,$3,1),($4,$2,$3,2),($5,$2,$6,1)`,[site,tenant,clientId,foreign,internal,house]);
  await q('INSERT INTO wms_assignments(custody_id,user_id) VALUES ($1,$2)',[site,operator]);
  await q('INSERT INTO wms_dispatch_grants VALUES ($1,$2,true,true,true)',[site,operator]);
  await q("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES ($1,1,'FIFO',false,false)",[site]);
  await q("INSERT INTO business_products(id,business_id,name) VALUES ($1,2,'Client product')",[product]);
  await q("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES ($1,$2,'Blue')",[variant,product]);
  await q(`INSERT INTO wms_portal_grants VALUES ($1,$2,true,true),($1,$3,true,true),($4,$2,true,true)`,
    [site,owner,other,internal]);
  await q('INSERT INTO wms_rate_reviewers VALUES ($1,$2,true,true),($1,$3,true,true)',[site,author,reviewer]);
  await q(`INSERT INTO pricing_rules(channel,status,version,country,currency,effective_from)
    VALUES ('logistics','active',1,NULL,NULL,'2020-01-01'),('logistics','active',3,'HT','KWD','2020-01-01')`);
  const post=command=>floor.post(pool,staff,site,{requestId:id(),...command});
  const search=(section,scope=site,who=actor)=>client.search(portal,who,scope,{section,after:null});
  const rows=async section=>(await search(section)).records;
  const dual=async fn=>concurrent?Promise.all([fn(),fn()]):[await fn(),await fn()];
  assert.deepEqual((await client.list(portal,actor)).map(r=>r.id),[site]);
  assert.deepEqual(await client.list(portal,{...actor,userId:other}),[]);
  for(const who of [staff,{...actor,userId:other},{...actor,country:'US'}])
    await assert.rejects(search('inventory',site,who),{status:404});
  for(const denied of [foreign,internal])await assert.rejects(search('orders',denied),{status:404});
  for(const db of [portal,worker,pricing])for(const sql of ['INSERT INTO wms_unbilled DEFAULT VALUES',
    'UPDATE wms_portal_grants SET can_read_charges=true','DELETE FROM wms_rate_cards']){
    await assert.rejects(db.query(sql),{code:'42501'});
  }
  for(const db of [portal,worker]){
    await assert.rejects(db.query('SELECT * FROM wms_capacity_rate_terms'),{code:'42501'});
    await assert.rejects(db.query('INSERT INTO wms_capacity_rate_terms DEFAULT VALUES'),{code:'42501'});
  }
  await assert.rejects(pricing.query('UPDATE wms_capacity_rate_terms SET unit_minor=1 WHERE false'),{code:'42501'});
  await assert.rejects(billing.snapshot(portal,site,day(-1)),{code:'42501'});
  await assert.rejects(billing.snapshot(worker,internal,day(-1)),{code:'23514'});
  await assert.rejects(billing.snapshot(worker,site,day(0)),{code:'23514'});
  assert.equal((await billing.snapshot(worker,site,day(-1))).outcome,'unpriced');
  assert.equal((await q('SELECT * FROM wms_unbilled')).length,0);

  await post({kind:'zone',code:'Z'});
  const zoneId=(await floor.configurationSnapshot(pool,staff,site)).zones[0].id;
  for(const [code,bucket] of [['IN','receiving'],['S','stock'],['OUT','staging']]){
    await post({kind:'bin',zoneId,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
  }
  await post({kind:'sku',sku:null,barcode:'0008',variantId:variant,baseUom:'EA',lengthMm:'1',widthMm:'1',
    heightMm:'1',weightG:'1',trackLot:false,trackExpiry:false,trackSerial:false,conversions:[]});
  const snap=await floor.configurationSnapshot(pool,staff,site);
  const skuId=snap.skus[0].id,bins=Object.fromEntries(snap.bins.map(b=>[b.code,b.id]));
  await post({kind:'asn',code:'ARRIVAL',lines:[{skuId,expected:'4',extra:'0',lot:null,expiry:null}]});
  const asnId=(await rows('inbound'))[0].id;
  const window={requestId:id(),asnId,startsAt:day(2)+'T10:00:00.000Z',endsAt:day(2)+'T11:00:00.000Z'};
  const handoff=body=>client.requestWindow(portal,actor,site,body);
  await assert.rejects(handoff({...window,asnId:id()}),{code:'23514'});
  const pair=await dual(()=>handoff(window));
  assert.equal(pair[0].id,pair[1].id);
  assert.deepEqual(pair.map(r=>r.replay).sort(),[false,true]);
  await assert.rejects(handoff({...window,endsAt:day(2)+'T12:00:00.000Z'}),{status:409});
  await assert.rejects(handoff({...window,requestId:id()}),{code:'23505'});
  assert.equal((await floor.inboundWindows(pool,staff,site)).windows[0].asn_id,asnId);
  assert.equal((await rows('inventory')).length,0);
  await q('UPDATE wms_portal_grants SET can_request=false,can_read_charges=false WHERE user_id=$1',[owner]);
  await assert.rejects(handoff(window),{status:404});
  await assert.rejects(rows('charges'),{status:403});
  await q('UPDATE wms_portal_grants SET can_request=true,can_read_charges=true WHERE user_id=$1',[owner]);

  const terms={country:'HT',currency:'KWD',requestId:id(),validFrom:day(1),validUntil:day(2),
    rates:{receive_lpn:'111',putaway_lpn:'0',pick_unit:'9007199254740993',pack_order:'4',ship_order:'5',on_hand_lpn_day:'9'}};
  const create=v=>rates.draft(pricing,author,site,v);
  const activate=(draftId,user=reviewer,requestId=id())=>rates.approve(pricing,user,site,{requestId},draftId);
  await assert.rejects(create({...terms,validFrom:day(0)}),{code:'23514'});
  await assert.rejects(create({...terms,country:'US'}),{status:404});
  const first=await create(terms);
  assert.equal((await create(terms)).replay,true);
  await assert.rejects(create({...terms,currency:'JPY'}),{status:409});
  await assert.rejects(activate(first.id,author),{status:403});
  const approval=id();
  const approvals=await dual(()=>activate(first.id,reviewer,approval));
  assert.deepEqual(approvals.map(a=>a.replay).sort(),[false,true]);
  await assert.rejects(activate(first.id),{status:409});
  const overlap=await create({...terms,requestId:id(),currency:'JPY'});
  await assert.rejects(activate(overlap.id),{code:'23514'});
  const second=await create({...terms,requestId:id(),currency:'JPY',validFrom:day(2),validUntil:day(3)});
  assert.equal((await activate(second.id)).version,2);
  const history=(await rates.list(pricing,reviewer,site)).records;
  assert.equal(history.find(r=>r.id===first.id).pricing_rule_version,3);
  assert.equal(history.find(r=>r.id===second.id).decimals,0);
  console.log('PASS owner, grant, country, house, site, restricted role, ASN handoff and two-person rate checks');

  let mixed=[];
  if(advance){
    advance(1);
    const variant2=id();
    await q("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES ($1,$2,'Bulk')",[variant2,product]);
    await post({kind:'sku',sku:null,barcode:'0099',variantId:variant2,baseUom:'KG',lengthMm:'1',widthMm:'1',
      heightMm:'1',weightG:'1',trackLot:false,trackExpiry:false,trackSerial:false,conversions:[]});
    const bulk=(await floor.configurationSnapshot(pool,staff,site)).skus.find(s=>s.barcode==='0099');
    mixed=[{skuId:bulk.id,quantity:'9',uom:'KG',lot:null,serial:null,expiry:null}];
  }
  for(const lpn of ['PAL1','PAL2']){
    await post({kind:'receive',reference:lpn,lpn,container:'pallet',policyVersion:'1',toBin:bins.IN,
      lines:[{skuId,quantity:'2',uom:'EA',lot:null,serial:null,expiry:null},...(lpn==='PAL2'?mixed:[])]});
    const b=(await floor.configurationSnapshot(pool,staff,site)).balances.find(r=>r.lpn===lpn);
    await post({kind:'putaway',lpnId:b.lpn_id,positionEvent:b.position_event,fromBin:bins.IN,toBin:bins.S,reason:'passed'});
  }
  const received=await rows('inventory');
  assert.equal(received.length,2+mixed.length);
  assert.deepEqual([...new Set(received.map(r=>r.lpn))].sort(),['PAL1','PAL2']);
  assert.ok(received.every(r=>r.available===(r.barcode==='0099'?'9':'2')&&!('bin_id' in r)&&!('actor_id' in r)));
  const events=await q("SELECT event_id FROM wms_charge_sources WHERE meter='receive_lpn'");
  const event=events[0].event_id;
  await assert.rejects(billing.consume(worker,foreign,event),{code:'23514'});
  if(!advance){
    const unpriced=await dual(()=>billing.consume(worker,site,event));
    assert.ok(unpriced.every(a=>a.outcome==='unpriced'));
    // Two independent connections target one closed, unpriced day.
    await dual(()=>billing.snapshot(worker,site,day(-2)));
    assert.equal((await q('SELECT * FROM wms_storage_days WHERE custody_id=$1 AND storage_day=$2',[site,day(-2)])).length,1);
    await post({kind:'asn',code:'MOBILE',lines:[{skuId,expected:'2',extra:'0',lot:null,expiry:null}]});
    await q('INSERT INTO wms_portal_grants(custody_id,user_id) VALUES ($1,$2)',[foreign,owner]);
    return {site,owner,operator,window,foreign};
  }
  const recorded=await billing.consume(worker,site,event);
  assert.equal(recorded.outcome,'recorded');
  assert.deepEqual(await billing.consume(worker,site,event),{outcome:'replay',charge_id:recorded.charge_id});
  await post({kind:'out_import',lines:[{order:'BO1',barcode:'0008',units:'3',lot:null,serial:null}]});
  await post({kind:'out_wave',wave:'W1',orders:['BO1']});
  for(let n=0;n<2;n++){
    const {task}=await floor.outboundBoard(pool,staff,site,{order:'BO1',after:null});
    await post({kind:'out_pick',order:'BO1',wave:'W1',taskId:task.id,bin:task.path,lpn:task.lpn,
      barcode:task.barcode,units:task.units,lot:null,serial:null});
  }
  assert.equal((await rows('orders'))[0].state,'picked');
  const orderId=(await rows('orders'))[0].id;
  advance(2);
  for(const kind of ['out_pack','out_stage','out_ship']){
    await post({kind,orderId,order:'BO1',packageCode:'BOX',...(kind==='out_pack'?{}:{lane:'Z|A|R|1|OUT'})});
  }
  assert.equal((await rows('orders'))[0].state,'shipped');
  assert.deepEqual((await rows('inventory')).map(i=>i.on_hand).sort(),['1','9']);
  await q(`CREATE FUNCTION stop_entry() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN RAISE EXCEPTION 'simulated ledger failure'; END $$;
     CREATE TRIGGER stop_entry BEFORE INSERT ON wms_unbilled FOR EACH ROW EXECUTE FUNCTION stop_entry()`);
  try{
    await assert.rejects(billing.snapshot(worker,site,day(1)),{code:'P0001'});
    await assert.rejects(billing.consume(worker,site,events[1].event_id),{code:'P0001'});
    assert.equal((await q('SELECT * FROM wms_storage_days WHERE storage_day=$1',[day(1)])).length,0);
  }finally{await q('DROP TRIGGER stop_entry ON wms_unbilled; DROP FUNCTION stop_entry()');}
  assert.equal((await billing.snapshot(worker,site,day(1))).outcome,'recorded');
  assert.equal((await billing.snapshot(worker,site,day(1))).outcome,'replay');
  const contents=await q('SELECT line_id,on_hand::text FROM wms_storage_contents WHERE custody_id=$1 AND storage_day=$2',[site,day(1)]);
  assert.deepEqual(contents.map(r=>r.on_hand).sort(),['2','2','9']);
  assert.equal(new Set(contents.map(r=>r.line_id)).size,3);
  const batch=await billing.batch(worker,site);
  assert.equal(batch.results.length,7);
  assert.equal((await billing.batch(worker,site)).results.length,0);
  advance(3);
  await billing.snapshot(worker,site,day(2));
  const entries=await rows('charges');
  assert.equal(entries.length,10);
  const charges=meter=>entries.filter(r=>r.meter===meter);
  assert.equal(charges('ship_order').length,1);
  assert.equal(charges('ship_order')[0].reference,'BO1');
  assert.equal(charges('pack_order').length,1);
  assert.equal(charges('pick_unit').reduce((n,r)=>n+BigInt(r.amount_minor),0n),27021597764222979n);
  assert.ok(charges('putaway_lpn').every(r=>r.amount_minor==='0'));
  assert.deepEqual(charges('on_hand_lpn_day').map(r=>[r.quantity,r.amount_minor,r.currency,r.decimals]),
    [['1','9','JPY',0],['2','18','KWD',3]]);
  assert.ok(entries.every(r=>r.service_day===day(1)?r.currency==='KWD':r.currency==='JPY'));
  assert.deepEqual(await q('SELECT * FROM business_product_inventory'),[]);
  for(const relation of ['wms_unbilled','wms_storage_days','wms_storage_contents','wms_rate_cards','wms_rate_drafts','wms_inbound_windows'])
    await assert.rejects(q('DELETE FROM '+relation+' WHERE false'),{code:'55000'});
  console.log('PASS event replay, rollback, price boundary, split picks, single pack/ship, closed-day snapshots and precision');
  return {site,owner,operator,window};
};
