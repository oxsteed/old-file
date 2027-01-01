'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {connection,id,erpText,shopText,interchange} = require('./wmsIntegrationFixture.cjs');
const {receiver} = require('../services/warehouseIntegrations/inbound');
const {publisher} = require('../services/warehouseIntegrations/outbound');
const parcel = require('../services/warehouseIntegrations/parcelRates');
const floor = require('../services/warehouseCustodyService');
const setup = require('./wmsClientChecks.cjs');

// Default to a private, in-memory database. The native variant uses only
// the socket created by scripts/test-wms-foundation.sh --integrations.
const native = process.env.WMS_INTEGRATION_NATIVE === '1';
async function database() {
  if (native) {
    const socket = process.env.WMS_TEST_SOCKET;
    assert.match(socket,/^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/);
    const {Pool} = require('pg');
    return new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:4});
  }
  const {PGlite} = require('@electric-sql/pglite');
  const db = new PGlite('memory://',{parsers:{20:v=>v,1700:v=>v}});
  for (const name of ['synthetic-base','physical-custody','floor-flows','outbound','synthetic-client','client-billing','capacity-reservations','capacity-rate-terms','integrations']) {
    await db.exec(readFileSync(join(__dirname,'../staging/wms/'+name+'.sql'),'utf8'));
  }
  const pool = {connect:async()=>pool,release(){},end:()=>db.close(),query:async(sql,args)=>{
    if (!args && sql.trim().replace(/;$/,'').includes(';')) return (await db.exec(sql)).at(-1);
    const result = await db.query(sql,args);
    return {...result,rowCount:result.affectedRows || result.rows.length};
  }};
  return pool;
}
function limited(pool,role) {
  return {async connect() {
    const client = await pool.connect();
    return {release:()=>client.release(),query:async(sql,args)=>{
      const result = await client.query(sql,args);
      if (sql === 'BEGIN') await client.query('SET LOCAL ROLE '+role);
      return result;
    }};
  }};
}

// Exact envelope and line values protect against leaked fields and another
// connection's item mapping. Opaque UUIDs are allowed to contain the letters
// 'fee'; a substring search over serialized JSON is not a privacy assertion.
function assertShopReceipt(body,{deliveryId,connectionId,sourceId,occurredAt}){
  assert.deepEqual(JSON.parse(body),{
    version:1,deliveryId,connectionId,provider:'shopify',eventType:'wms.book.receive.v1',
    sourceId,occurredAt,reference:'NEW',
    lines:[{item:'43',uom:'EA',bookDelta:'2'},{item:'9007199254740995',uom:'EA',bookDelta:'2'}],
  });
}

test('receipt privacy assertions accept opaque UUID substrings but reject leaked fields and mappings',()=>{
  const ids={deliveryId:'11111111-1111-4111-8111-111111111111',
    connectionId:'22222222-2222-4222-8222-222222222222',
    sourceId:'beaf6752-9699-4d18-8a3c-8fbd6fee7e60',occurredAt:'2026-12-29T00:00:00.000Z'};
  const valid={version:1,deliveryId:ids.deliveryId,connectionId:ids.connectionId,provider:'shopify',
    eventType:'wms.book.receive.v1',sourceId:ids.sourceId,occurredAt:ids.occurredAt,reference:'NEW',
    lines:[{item:'43',uom:'EA',bookDelta:'2'},{item:'9007199254740995',uom:'EA',bookDelta:'2'}]};
  // This exact legitimate UUID caused the original flaky /fee/ assertion.
  assert.match(JSON.stringify(valid),/fee/);
  assertShopReceipt(JSON.stringify(valid),ids);
  for(const key of ['actor','customer','price','fee']){
    assert.throws(()=>assertShopReceipt(JSON.stringify({...valid,[key]:'synthetic_private'}),ids));
    assert.throws(()=>assertShopReceipt(JSON.stringify({...valid,lines:[{...valid.lines[0],[key]:'synthetic_private'},valid.lines[1]]}),ids));
  }
  assert.throws(()=>assertShopReceipt(JSON.stringify({...valid,lines:[{...valid.lines[0],item:'PART1'},valid.lines[1]]}),ids));
  assert.throws(()=>assertShopReceipt(JSON.stringify({...valid,sourceId:'33333333-3333-4333-8333-333333333333'}),ids));
});

test('scoped staging and canonical export on '+(native?'independent native connections':'isolated PostgreSQL WASM'),async t=>{
  const pool = await database();
  t.after(()=>pool.end());
  const q = async (sql,args)=>(await pool.query(sql,args)).rows;
  const {site,owner,operator,foreign} = await setup({pool,concurrent:native});
  const staff = {userId:operator,country:'HT'};
  const post = data=>floor.post(pool,staff,site,{requestId:id(),...data});
  const sku = (await floor.configurationSnapshot(pool,staff,site)).skus[0];
  const old = (await q("SELECT event_id FROM wms_integration_sources WHERE kind='receive' LIMIT 1"))[0].event_id;
  const erp = connection('erp'), shop = connection('shopify'), edi = connection('x12'), other = connection('erp');
  const ingress = limited(pool,'wms_inbound_test'), egress = limited(pool,'wms_export_test');
  const send = (link,text,delivery)=>receiver(ingress,link.resolve)(...link.signed(text,delivery));
  const out = link=>publisher(egress,link.resolve);
  const pair = async fn=>native ? Promise.all([fn(),fn()]) : [await fn(),await fn()];
  await q(`CREATE ROLE wms_inbound_test NOLOGIN; CREATE ROLE wms_export_test NOLOGIN;
    GRANT USAGE ON SCHEMA public TO wms_inbound_test,wms_export_test;
    GRANT EXECUTE ON FUNCTION wms_stage_inbound(uuid,text,text,text,text,text,text,text,text,text,text,text,text[],bigint[],text[])
      TO wms_inbound_test;
    GRANT EXECUTE ON FUNCTION wms_pending_exports(uuid,text,uuid),wms_prepare_export(uuid,text,uuid),
      wms_prepared_exports(uuid,text,uuid) TO wms_export_test`);
  for (const [link,partner,scope] of [[erp,'ERP1',site],[shop,'demo-shop.myshopify.com',site],
    [edi,'VENDOR',site],[other,'ERP1',foreign]]) {
    await q(`INSERT INTO wms_connections(id,custody_id,owner_id,country,provider,partner,receiver,active,inbound,outbound)
      VALUES($1,$2,$3,'HT',$4,$5,$6,true,true,$7)`,[link.connectionId,scope,owner,link.provider,partner,
      link===edi?'OPERATOR':null,link!==edi]);
  }
  const map = (link,scope=site,skuId=sku.id,item=link===shop?'9007199254740995':'PART1')=>
    q('INSERT INTO wms_connection_items VALUES($1,$2,$3,$4,$5)',[link.connectionId,scope,link.provider,item,skuId]);
  for (const link of [erp,shop,edi]) await map(link);
  const count = async table=>(await q('SELECT count(*)::int AS n FROM '+table))[0].n;
  const initial = await count('wms_outbox');

  await t.test('delivery and business-key replay, conflicting bytes, exact integers and no hidden execution',async()=>{
    const delivery = id();
    const replies = await pair(()=>send(erp,erpText,delivery));
    assert.deepEqual(replies.map(r=>r.replay).sort(),[false,true]);
    assert.equal(replies[0].id,replies[1].id);
    const alias = id();
    assert.equal((await send(erp,erpText,alias)).replay,true);
    await assert.rejects(send(erp,erpText.replace('ERP1','ERP2'),alias),{code:'23505'});
    await assert.rejects(send(erp,erpText.replace('993','991')),{code:'23505'});
    const result = (await q('SELECT quantity::text FROM wms_integration_lines WHERE document_id=$1',[replies[0].id]))[0];
    assert.equal(result.quantity,'9007199254740993');
    assert.equal((await send(erp,erpText.replace('order.created','asn.created'))).replay,false);
    assert.equal((await send(shop,shopText)).replay,false);
    assert.equal((await send(shop,shopText)).replay,true);
    for (const kind of ['850','856','940','945']) {
      const response = await send(edi,interchange(kind));
      assert.equal(response.replay,false);
      assert.deepEqual(await send(edi,interchange(kind)),{id:response.id,replay:true});
    }
    await assert.rejects(send(edi,interchange('940').replaceAll('000000940','000000945').replace('WH1','WH2')),{code:'23505'});
    assert.equal(await count('wms_integration_documents'),7);
    assert.equal(await count('wms_integration_lines'),7);
    assert.equal(await count('wms_out_orders'),0);
    assert.equal(await count('wms_asns'),2);
    assert.equal(await count('wms_outbox'),initial);
    assert.equal(await count('wms_unbilled'),0);
  });

  await t.test('warehouse mapping, country, owner and scope revocation deny retries and partial documents',async()=>{
    await assert.rejects(map(other,foreign),{code:'23503'});
    await assert.rejects(send(other,erpText),{code:'23514'});
    await assert.rejects(send(erp,erpText.replace('ERP1','BADUOM').replace('EA','KG')),{code:'23514'});
    await assert.rejects(send(shop,shopText.replace('9007199254740993','9007199254740992')),{status:400});
    const wrong = shop.signed(shopText);
    wrong[1]['x-shopify-shop-domain']='wrong.myshopify.com';
    await assert.rejects(receiver(ingress,shop.resolve)(...wrong),{constraint:'wms_connection_denied'});
    await assert.rejects(send(edi,interchange('856').replaceAll('VENDOR','OTHERS')),{constraint:'wms_connection_denied'});
    const partial = JSON.parse(erpText);
    partial.reference = 'PARTIAL';
    partial.lines.push({...partial.lines[0],item:'UNKNOWN'});
    await assert.rejects(send(erp,JSON.stringify(partial)),{code:'23514'});
    assert.equal(await count('wms_integration_documents'),7);
    assert.equal(await count('wms_integration_lines'),7);
    for (const [sql,undo] of [
      ["UPDATE users SET country='US' WHERE id=$1","UPDATE users SET country='HT' WHERE id=$1"],
      ['UPDATE businesses SET user_id=NULL WHERE id=2 AND user_id=$1','UPDATE businesses SET user_id=$1 WHERE id=2'],
      ['UPDATE wms_connections SET active=false WHERE owner_id=$1','UPDATE wms_connections SET active=true WHERE owner_id=$1'],
    ]) {
      await q(sql,[owner]);
      await assert.rejects(send(erp,erpText),{constraint:'wms_connection_denied'});
      await q(undo,[owner]);
    }
    await assert.rejects(receiver(egress,erp.resolve)(...erp.signed(erpText)),{code:'42501'});
    await assert.rejects(publisher(ingress,erp.resolve).pending(erp.connectionId,'erp'),{code:'42501'});
    for (const role of [ingress,egress]) {
      const db = await role.connect();
      try {
        await db.query('BEGIN');
        await assert.rejects(db.query('INSERT INTO wms_integration_documents DEFAULT VALUES'),{code:'42501'});
      } finally { await db.query('ROLLBACK');db.release(); }
    }
    for (const name of ['wms_integration_lines','wms_integration_documents','wms_integration_receipts',
      'wms_connection_items','wms_connections','wms_integration_exports']) {
      await assert.rejects(q('DELETE FROM '+name+' WHERE false'),{code:'55000'});
    }
  });

  await t.test('independent merchant on the same physical warehouse cannot reuse a signed document or item',async()=>{
    const [anotherUser,anotherTenant,anotherClient,anotherSite] = [id(),id(),id(),id()];
    const neighbor = connection('erp');
    await q("INSERT INTO users(id,country) VALUES($1,'HT')",[anotherUser]);
    await q("INSERT INTO businesses(id,business_name,user_id) VALUES(3,'New operator',$1),(4,'Other client',$1)",[anotherUser]);
    await q('INSERT INTO wms_tenants(id,operator_business_id) VALUES($1,3)',[anotherTenant]);
    await q("INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES($1,$2,'merchant',4)",[anotherClient,anotherTenant]);
    await q('INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,1)',
      [anotherSite,anotherTenant,anotherClient]);
    await q('INSERT INTO wms_portal_grants(custody_id,user_id) VALUES($1,$2)',[anotherSite,anotherUser]);
    await q(`INSERT INTO wms_connections(id,custody_id,owner_id,country,provider,partner,active,inbound,outbound)
      VALUES($1,$2,$3,'HT','erp','ERP1',true,true,true)`,[neighbor.connectionId,anotherSite,anotherUser]);
    await assert.rejects(map(neighbor,anotherSite),{code:'23503'});
    const [,headers,raw] = erp.signed(erpText);
    await assert.rejects(receiver(ingress,neighbor.resolve)(neighbor.connectionId,headers,raw),{status:401});
    await assert.rejects(send(neighbor,erpText),{code:'23514'});
    assert.equal(await count('wms_integration_documents'),7);
    await q('DELETE FROM wms_portal_grants WHERE custody_id=$1',[anotherSite]);
    await assert.rejects(send(neighbor,erpText),{constraint:'wms_connection_denied'});
  });

  await t.test('signed scoped receipt exports, prior history excluded, missing item rolls back the entire event',async()=>{
    const pub = out(erp);
    const pending = link=>out(link).pending(link.connectionId,link.provider);
    assert.deepEqual((await pending(erp)).sources,[]);
    await assert.rejects(pub.pending(other.connectionId,'erp'),{status:401});
    await assert.rejects(pub.prepared(shop.connectionId,'shopify'),{status:401});
    await assert.rejects(pub.prepare(erp.connectionId,old),{code:'23514'});
    const bin = (await floor.configurationSnapshot(pool,staff,site)).bins.find(b=>b.code==='IN');
    const extra = id();
    await q("INSERT INTO business_product_variants(id,product_id,variant_name) SELECT $1,product_id,'Orange' FROM business_product_variants LIMIT 1",[extra]);
    await post({kind:'sku',sku:null,barcode:'0009',variantId:extra,baseUom:'EA',lengthMm:'1',widthMm:'1',
      heightMm:'1',weightG:'1',trackLot:false,trackExpiry:false,trackSerial:false,conversions:[]});
    const newSku = (await floor.configurationSnapshot(pool,staff,site)).skus.find(s=>s.barcode==='0009');
    await post({kind:'receive',reference:'NEW',lpn:'NEW',container:'pallet',policyVersion:'1',toBin:bin.id,
      lines:[sku.id,newSku.id].map(skuId=>({skuId,quantity:'2',uom:'EA',lot:null,serial:null,expiry:null}))});
    const [source] = (await pending(erp)).sources;
    assert.ok(source);
    await assert.rejects(pub.prepare(erp.connectionId,source),{code:'23514'});
    assert.equal(await count('wms_integration_exports'),0);
    await map(erp,site,newSku.id,'PART2');
    await map(shop,site,newSku.id,'43');
    const [a,b] = await pair(()=>pub.prepare(erp.connectionId,source));
    assert.deepEqual(a,b);
    assert.ok(erp.authentic(a));
    assert.equal(a.headers['Idempotency-Key'],JSON.parse(a.body).deliveryId);
    assert.deepEqual(JSON.parse(a.body).lines,[{item:'PART1',bookDelta:'2',uom:'EA'},{item:'PART2',bookDelta:'2',uom:'EA'}]);
    assert.equal((await pending(erp)).sources.length,0);
    const replay = await pub.prepared(erp.connectionId,'erp');
    assert.deepEqual(replay.records,[{sourceId:source,id:a.headers['Idempotency-Key']}]);
    assert.deepEqual(await pub.prepare(erp.connectionId,replay.records[0].sourceId),a);
    assert.deepEqual((await pub.prepared(erp.connectionId,'erp',replay.records[0].id)).records,[]);
    await assert.rejects(out(other).prepared(other.connectionId,'erp',replay.records[0].id),{code:'23514'});
    await assert.rejects(out(other).prepare(other.connectionId,source),{code:'23514'});
    const scoped = await out(shop).prepare(shop.connectionId,source);
    assert.ok(shop.authentic(scoped));
    assert.notEqual(scoped.headers['Idempotency-Key'],a.headers['Idempotency-Key']);
    const [shopExport] = await q('SELECT id FROM wms_integration_exports WHERE connection_id=$1 AND source_id=$2',
      [shop.connectionId,source]);
    const [sourceEvent] = await q('SELECT occurred_at FROM wms_integration_sources WHERE event_id=$1',[source]);
    assert.equal(scoped.headers['Idempotency-Key'],shopExport.id);
    assertShopReceipt(scoped.body,{deliveryId:shopExport.id,connectionId:shop.connectionId,
      sourceId:source,occurredAt:sourceEvent.occurred_at.toISOString()});
    await q('UPDATE wms_connections SET outbound=false WHERE id=$1',[erp.connectionId]);
    await assert.rejects(pub.prepare(erp.connectionId,source),{constraint:'wms_connection_denied'});
    assert.equal(await count('wms_integration_exports'),2);
    await q('UPDATE wms_connections SET outbound=true WHERE id=$1',[erp.connectionId]);
    assert.deepEqual((await pub.prepared(erp.connectionId,'erp')).records,[]);
    await assert.rejects(pub.prepare(erp.connectionId,source),{code:'23514'});
  });

  await t.test('operator-only package request and one immutable export for a split-pick shipment',async()=>{
    await post({kind:'out_import',lines:[{order:'SPLIT',barcode:'0008',units:'3',lot:null,serial:null}]});
    await post({kind:'out_wave',wave:'WAVE',orders:['SPLIT']});
    for (let i=0;i<2;i++) {
      const {task} = await floor.outboundBoard(pool,staff,site,{order:'SPLIT',after:null});
      await post({kind:'out_pick',order:'SPLIT',wave:'WAVE',taskId:task.id,bin:task.path,lpn:task.lpn,
        barcode:task.barcode,units:task.units,lot:null,serial:null});
    }
    const orderId = (await q("SELECT id FROM wms_out_orders WHERE code='SPLIT'"))[0].id;
    const pack = {order:'SPLIT',orderId,packageCode:'BOX'};
    const m = {orderId,packageCode:'BOX',originStationId:id(),destinationStationId:id(),weightGrams:1000,
      lengthMm:100,widthMm:60,heightMm:40,insurance:false,declaredValueMinor:0,currency:'HTG',category:'BOOKS',urgency:'standard'};
    const rate = (actor=staff,scope=site,data=m)=>parcel.request(pool,actor,scope,data);
    await assert.rejects(rate(),{status:404});
    await post({kind:'out_pack',...pack});
    await assert.rejects(rate({userId:owner,country:'HT'}),{status:404});
    await assert.rejects(rate(staff,foreign),{status:404});
    await assert.rejects(rate(staff,site,{...m,currency:null}),{status:400});
    const input = await rate();
    assert.equal(input.currency,'HTG');
    assert.notEqual(input.requestId,(await rate(staff,site,{...m,lengthMm:110})).requestId);
    assert.deepEqual(parcel.compare(input,[]),[]);
    for (const kind of ['out_stage','out_ship']) await post({kind,...pack,lane:'Z|A|R|1|OUT'});
    await assert.rejects(rate(),{status:404});
    const pub = out(erp);
    const {sources} = await pub.pending(erp.connectionId,'erp');
    assert.equal(sources.length,1);
    const message = await pub.prepare(erp.connectionId,sources[0]);
    const record = JSON.parse(message.body);
    assert.equal(record.reference,'SPLIT');
    assert.equal(record.eventType,'wms.book.ship.v1');
    assert.deepEqual(record.lines,[{item:'PART1',uom:'EA',bookDelta:'-3'}]);
    assert.equal(await count('wms_unbilled'),0);
    assert.equal(await count('business_product_inventory'),0);
  });

  await t.test('adjustment projection preserves signed units and never posts a second adjustment',async()=>{
    await q('UPDATE wms_assignments SET can_adjust=true WHERE custody_id=$1 AND user_id=$2',[site,operator]);
    const b = (await floor.configurationSnapshot(pool,staff,site)).balances.find(r=>r.bucket==='stock' && r.on_hand==='1');
    await post({kind:'adjust',lineId:b.line_id,positionEvent:b.position_event,delta:'-1',reason:'damage'});
    const before = await count('wms_movements');
    const pub = out(erp);
    const {sources} = await pub.pending(erp.connectionId,'erp');
    assert.equal(sources.length,1);
    const signed = await pub.prepare(erp.connectionId,sources[0]);
    assert.ok(erp.authentic(signed));
    const event = JSON.parse(signed.body);
    assert.equal(event.eventType,'wms.book.adjust.v1');
    assert.deepEqual(event.lines,[{item:'PART1',uom:'EA',bookDelta:'-1'}]);
    assert.equal(await count('wms_movements'),before);
  });
});
