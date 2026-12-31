'use strict';
// Run only through scripts/test-wms-foundation.sh, which owns the socket.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: id } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { Pool } = require('pg');
const socket = process.env.WMS_TEST_SOCKET;
assert.ok(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/.test(socket));
const db = new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:10});
// Stub only the pool, logging and upstream authentication. The real access
// middleware reads its country and assignments from disposable PostgreSQL.
function inject(path,exports) {
  const filename = require.resolve(path);
  require.cache[filename] = {id:filename,filename,loaded:true,exports};
}
inject('../db',db);
inject('../utils/logger',new Proxy({}, { get:()=>()=>{} }));
const router = require('../routes/warehouseCustody');
const service = require('../services/warehouseCustodyService');
const staff=id(), other=id(), unassigned=id(), buyer=id(), foreign=id(), missing=id(), second=id();
const merchant=id(), house=id(), another=id(), elsewhere=id(), isolated=id(), tenant=id(), client=id();
const variantId=id(), variant2=id(), actor={userId:staff,country:'HT'};
const app=express(), root='/api/logistics/warehouse-custody';
app.use(express.json());
app.use((req,res,next)=>{
  const who=req.get('x-fixture') || staff;
  req.user={id:who,role:'employee',internal_access_route:'operations',
    logistics_role:who===buyer ? 'business_buyer' : 'warehouse_operator'};
  req.isImpersonated=!!req.get('x-impersonated');
  next();
});
app.get('/api/logistics/capabilities',require('../controllers/logisticsCapabilitiesController').getCapabilities);
app.use(root,router(db));
app.use((err,req,res,next)=>{
  if (!err.status) console.error(err.code,err.message);
  res.status(err.status||500).json({code:err.code});
});
const scope = (key=merchant) => root+'/'+key;
const http = (body,key=merchant,who=staff) => request(app).post(scope(key)+'/commands').set('x-fixture',who).send(body);
const write = (body,key=merchant,who=staff) => http({requestId:id(),...body},key,who);
const snapshot = (key=merchant,who=staff) => service.configurationSnapshot(db,{...actor,userId:who},key);
const internal = body => service.internalMovement(db,actor,merchant,{requestId:id(),...body});
const q = async (sql,args=[]) => (await db.query(sql,args)).rows;
const zone = code => ({kind:'zone',code});
const bin = (zoneId,code,bucket) => ({kind:'bin',code,zoneId,bucket,aisle:'A',rack:'04',level:'1',coldChain:false,fastPick:false});
const profile = (overrides={}) => ({ kind:'sku',sku:null,barcode:'001234',variantId,
  lengthMm:'10',widthMm:'20',heightMm:'30',weightG:'50',baseUom:'EA',trackLot:true,trackSerial:false,trackExpiry:true,
  conversions:[{code:'BOX',numerator:'12',denominator:'1'},{code:'RATIO',numerator:'3',denominator:'2'}],...overrides });
let sku,serialSku,dock,stock,quarantine,stock2,zoneId,otherSku,otherBin,position;
const line = (overrides={}) => ({skuId:sku,quantity:'1.5',uom:'BOX',lot:'LT1',serial:null,expiry:'2099-08-31',...overrides});
const serial = s => line({skuId:serialSku,quantity:'1',uom:'EA',serial:s});
const receipt = (overrides={}) => ({kind:'receive',requestId:id(),reference:id(),lpn:id(),container:'pallet',
  toBin:dock,lines:[line()],policyVersion:'1',...overrides});
const put = (p,overrides={}) => ({kind:'putaway',lpnId:p.lpn_id,positionEvent:p.position_event,
  fromBin:p.bin_id,toBin:stock,reason:'passed',...overrides});
const ok = async response => {
  const result=await response;
  assert.equal(result.status,201,JSON.stringify(result.body));
  return result.body.data;
};
before(async()=>{
  await q(`INSERT INTO users(id,country) SELECT u,'HT' FROM unnest($1::uuid[]) u`,[[staff,other,unassigned,buyer,second]]);
  await q(`INSERT INTO users(id,country) VALUES ($1,'US'),($2,NULL)`,[foreign,missing]);
  await q(`INSERT INTO warehouses(id,name,code,country) VALUES (1,'Port','HT-1','HT'),(2,'Valley','HT-2','HT')`);
  await q(`INSERT INTO businesses(id,business_name) VALUES (1,'Operator'),(2,'Merchant A'),(3,'Merchant B'),(4,'Other operator')`);
  const otherTenant=id(), houseClient=id(), otherClient=id(), isolatedClient=id();
  await q(`INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1),($2,4)`,[tenant,otherTenant]);
  await q(`INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id)
    VALUES ($1,$2,'merchant',2),($3,$2,'oxsteed',NULL),($4,$2,'merchant',3),($5,$6,'merchant',2)`,
    [client,tenant,houseClient,otherClient,isolatedClient,otherTenant]);
  await q(`INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id)
    VALUES ($1,$2,$3,1),($4,$2,$5,1),($6,$2,$7,1),($8,$2,$3,2),($9,$10,$11,1)`,
    [merchant,tenant,client,house,houseClient,another,otherClient,elsewhere,isolated,otherTenant,isolatedClient]);
  await q(`INSERT INTO wms_assignments(custody_id,user_id)
    VALUES ($1,$2),($1,$3),($1,$4),($1,$5),($1,$6),($7,$2),($8,$9),($10,$9),($11,$9)`,
    [merchant,staff,second,buyer,foreign,missing,house,another,other,elsewhere,isolated]);
  await q(`INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick)
    SELECT id,1,'FIFO',false,false FROM wms_custodies`);
  const pa=id(),pb=id();
  await q(`INSERT INTO business_products(id,business_id,name) VALUES ($1,2,'Grain'),($2,3,'Other')`,[pa,pb]);
  await q(`INSERT INTO business_product_variants(id,product_id,variant_name,sku)
    VALUES ($1,$2,'Unit','SYNTHETIC arbitrary legacy SKU'),($3,$2,'Tracked','TRACK'),($4,$5,'Other','RICE')`,[variantId,pa,variant2,id(),pb]);
  await q(`INSERT INTO business_product_inventory VALUES ($1,7)`,[variantId]);
});
after(async()=>{await db.end()});

test('deactivated operator retains no custody read or command authority despite assignment',async()=>{
  await q('UPDATE users SET is_active=false WHERE id=$1',[second]);
  try{
    const actor={userId:second,country:'HT'};
    assert.equal((await service.list(db,actor)).length,0);
    await request(app).get(scope(merchant)).set('x-fixture',second).expect(404);
    await write(zone('DISABLED'),merchant,second).expect(404);
    assert.equal((await q("SELECT count(*)::int AS n FROM wms_zones WHERE code='DISABLED'"))[0].n,0);
  }finally{
    await q('UPDATE users SET is_active=true WHERE id=$1',[second]);
  }
});

test('capability, impersonation, live country, client, facility and tenant are independent', async()=>{
  const list=await request(app).get(root).expect(200);
  assert.deepEqual(list.body.data.map(x=>x.id).sort(),[house,merchant].sort());
  assert.equal((await request(app).get(root).set('x-fixture',unassigned)).body.data.length,0);
  await request(app).get(root).set('x-fixture',buyer).expect(403);
  await request(app).get(root).set('x-fixture',missing).expect(428);
  await request(app).get(root).set('x-impersonated','yes').expect(403);
  for(const [key,who] of [[merchant,foreign],[merchant,other],[elsewhere,staff],[isolated,staff],[another,staff]]) {
    await request(app).get(scope(key)+'?country=HT').set('x-fixture',who).expect(404);
    await write(zone('NOT-MINE'),key,who).expect(404);
  }
  await write({...zone('X'),businessId:3}).expect(400);
});

test('locations and variants use exact assignments, even for the same warehouse',async()=>{
  await ok(write(zone('front')));
  zoneId=(await snapshot()).zones[0].id;
  for (const [code,bucket] of [['DOCK','receiving'],['A1','stock'],['A2','stock'],['QA','quarantine']]) {
    await ok(write(bin(zoneId,code,bucket)));
  }
  await write(bin(zoneId,'WRONG','stock'),house).expect(409);
  [stock,stock2,dock,quarantine]=(await snapshot()).bins.map(b=>b.id);
  await write(profile({variantId:(await snapshot(another,other)).variants[0].id})).expect(409);
  await ok(write(profile()));
  await ok(write(profile({variantId:variant2,barcode:'000777',trackSerial:true})));
  await write(profile()).expect(409);
  await write(profile(),house).expect(409);
  await ok(write(profile({sku:'RICE',variantId:null}),house));
  await ok(write(zone('HOUSE'),house));
  await ok(write(bin((await snapshot(house)).zones[0].id,'H','receiving'),house));
  otherSku=(await snapshot(house)).skus[0].id;
  otherBin=(await snapshot(house)).bins[0].id;
  const scoped=await snapshot();
  const ordinary=scoped.skus.find(s=>s.variant_id===variantId);
  const tracked=scoped.skus.find(s=>s.variant_id===variant2);
  sku=ordinary.id; serialSku=tracked.id;
  assert.equal(ordinary.barcode,'001234');
  assert.equal(ordinary.sku,'V-'+variantId.toUpperCase());
  assert.equal(ordinary.display_label,'Grain · Unit');
  assert.equal(tracked.sku,'V-'+variant2.toUpperCase());
  assert.ok(scoped.variants.every(v=>!Object.hasOwn(v,'sku')));
  assert.doesNotMatch(JSON.stringify(scoped),/SYNTHETIC arbitrary legacy SKU/);
  assert.equal((await q("SELECT count(*)::int n FROM wms_items WHERE sku LIKE 'SYNTHETIC%'"))[0].n,0);
  // Even a direct insertion cannot create another plaintext merchant SKU.
  await assert.rejects(q(`INSERT INTO wms_items
    (tenant_id,client_id,variant_id,sku,barcode,length_mm,width_mm,height_mm,weight_g,base_uom,track_lot,track_serial,track_expiry)
    VALUES ($1,$2,$3,'LEGACY-CODE','12355',1,1,1,1,'EA',false,false,false)`,
    [tenant,client,variantId]),{code:'23514'});
});

test('receiving setup and exact item read use scoped current operational catalog, not historic or foreign SKU',async()=>{
  const initial=(await request(app).get(scope(merchant)+'/receiving/setup').expect(200)).body.data;
  assert.equal(initial.scope.id,merchant);
  assert.ok(initial.bins.every(b=>b.bucket==='receiving'));
  assert.equal(initial.policies.length,1);
  assert.ok(!Object.hasOwn(initial,'balances')&&!Object.hasOwn(initial,'skus')&&!Object.hasOwn(initial,'movements'));
  const directory=(search='',after=null,who=staff,key=merchant)=>request(app).post(scope(key)+'/items/directory')
    .set('x-fixture',who).send({search,after});
  const scan=(barcode,who=staff,key=merchant)=>request(app).post(scope(key)+'/items/scan')
    .set('x-fixture',who).send({barcode});
  const found=await scan('000777').expect(200);
  assert.match(found.headers['cache-control'],/no-store/);
  assert.equal(found.body.data.item.id,serialSku);
  assert.equal(found.body.data.item.track_serial,true);
  assert.ok(found.body.data.item.uoms.some(u=>u.code==='EA'));
  assert.equal((await directory('Grain · Tracked').expect(200)).body.data.items.length,1);
  assert.equal((await directory('SYNTHETIC arbitrary legacy SKU').expect(200)).body.data.items.length,0);
  assert.equal((await directory('%').expect(200)).body.data.items.length,0);
  await scan('00077').expect(404);
  await scan('000777',staff,house).expect(404);
  await scan('000777',unassigned).expect(404);
  await scan('000777',buyer).expect(403);
  await scan('000777',foreign).expect(404);
  await scan('ß').expect(400);
  await directory('',null,unassigned).expect(404);
  await q('UPDATE business_products SET is_active=false WHERE business_id=2');
  try {
    await scan('000777').expect(404);
    assert.equal((await directory().expect(200)).body.data.items.length,0);
  } finally {await q('UPDATE business_products SET is_active=true WHERE business_id=2');}
  await scan('000777').expect(200);
});

test('reject malformed, fractional base, mismatched bins/owner, tracking and duplicate inputs with no partial line',async()=>{
  for (const quantity of ['0','-2','0.01','1e4','001','1.0000001',0.5,1,true,'9999999999999999999']) {
    await http(receipt({lines:[line({quantity})]})).expect(400);
  }
  for (const fields of [{lot:null},{serial:'S1'},{expiry:'2027-02-29'},{expiry:null}]) {
    await http(receipt({lines:[line(fields)]})).expect(400);
  }
  await http(receipt({lines:[line(),line()]})).expect(400);
  await http(receipt({lines:[line(),serial('DUP'),serial('DUP')]})).expect(400);
  await http(receipt({lines:[line({quantity:'2',skuId:serialSku,uom:'EA',serial:'SER'})]})).expect(400);
  for(const input of [{toBin:stock},{toBin:otherBin},{policyVersion:'2'},{lines:[line(),line({skuId:otherSku})]}]) {
    await http(receipt(input)).expect(409);
  }
  for (const table of ['wms_lpns','wms_receipt_lines','wms_movements','wms_outbox']) {
    assert.equal((await q('SELECT 1 FROM '+table)).length,0);
  }
});

test('parallel identical receipt posts once, changed replay and duplicate external references fail',async()=>{
  const op=receipt({reference:'REF1',lpn:'PALLET1',lines:[line(),serial('S1'),serial('S2')]});
  const answers=await Promise.all(Array.from({length:6},()=>http(op)));
  assert.deepEqual(answers.map(r=>r.status).sort(),[200,200,200,200,200,201]);
  assert.equal(new Set(answers.map(r=>r.body.data.operationId)).size,1);
  await http({...op,lpn:'NEW'}).expect(409);
  await http(op,merchant,second).expect(409);
  await http(receipt({reference:'REF1'})).expect(409);
  await http(receipt({lpn:'PALLET1'})).expect(409);
  await http(receipt({lines:[line(),serial('S1')]})).expect(409);
  const state=await snapshot();
  assert.equal(state.balances.length,3);
  position=state.balances.find(l=>l.sku_id===sku);
  assert.equal(position.on_hand,'18');
  assert.ok(state.balances.every(l=>l.available==='0' && l.bin_id===dock));
  assert.equal((await snapshot(house)).balances.length,0);
  assert.equal((await q('SELECT * FROM wms_outbox')).length,1);
});

test('the database rejects an unpositioned LPN and additions to a sealed receipt',async()=>{
  await assert.rejects(q(`INSERT INTO wms_lpns(custody_id,policy_version,receipt_id,code,container)
    VALUES ($1,1,$2,'UNPLACED','carton')`,[merchant,id()]),{code:'23503',constraint:'wms_first_position'});
  await assert.rejects(q(`INSERT INTO wms_receipt_lines
    (custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,sku_id,uom,entered_quantity,book_delta,lot,expires_on)
    SELECT custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,sku_id,uom,entered_quantity,book_delta,
      'LATE',expires_on FROM wms_receipt_lines WHERE id=$1`,[position.line_id]),{code:'23514'});
  const current=await snapshot();
  assert.equal(current.balances.length,3);
  assert.equal(current.balances.find(b=>b.line_id===position.line_id).on_hand,'18');
});

test('competing putaways cannot fork an LPN, including rejected cross-scope and stale scans',async()=>{
  await write(put(position,{toBin:otherBin})).expect(409);
  await write(put(position,{reason:'damaged'})).expect(409);
  const op={...put(position),requestId:id()};
  const replies=await Promise.all([http(op),write(put(position,{toBin:stock2}))]);
  assert.deepEqual(replies.map(r=>r.status).sort(),[201,409]);
  await write(put(position)).expect(409);
  const state=await snapshot();
  position=state.balances.find(l=>l.sku_id===sku);
  assert.equal(position.available,'18');
  assert.equal(new Set(state.balances.map(l=>l.bin_id)).size,1);
  assert.equal(state.movements.length,2);
  assert.equal((await q('SELECT count(*) FROM wms_lpn_positions'))[0].count,'1');
});

test('concurrent reservations compete for real stock, cancellation is exact and a pallet move preserves every unit',async()=>{
  const hold={kind:'reserve',lineId:position.line_id,positionEvent:position.position_event,units:'10'};
  await write(hold).expect(400);
  const replies=await Promise.allSettled([internal(hold),internal(hold)]);
  const success=replies.filter(r=>r.status==='fulfilled');
  assert.equal(success.length,1);
  assert.equal(replies.find(r=>r.status==='rejected').reason.code,'wms_unavailable');
  const move={kind:'transfer',lpnId:position.lpn_id,fromBin:position.bin_id,positionEvent:position.position_event,
    toBin:position.bin_id===stock ? stock2 : stock};
  await assert.rejects(internal(move),{code:'wms_combination'});
  const undo={kind:'unreserve',reservationId:success[0].value.operationId};
  await internal(undo);
  await assert.rejects(internal(undo),{code:'wms_duplicate'});
  await internal(move);
  await assert.rejects(internal(move),{code:'wms_changed'});
  const state=await snapshot();
  assert.ok(state.balances.every(l=>l.bin_id===move.toBin && l.reserved==='0'));
  assert.deepEqual(state.balances.map(l=>l.on_hand).sort(),['1','1','18']);
  assert.deepEqual(state.balances.map(l=>l.serial).filter(Boolean).sort(),['S1','S2']);
  assert.equal((await q('SELECT stock_quantity FROM business_product_inventory'))[0].stock_quantity,7);
});

test('quarantine, expired lots and rational conversions are enforced in the database',async()=>{
  await ok(http(receipt({lpn:'EXPIRED',lines:[line({expiry:'2020-01-01',quantity:'2',uom:'RATIO'})]})));
  const state=(await snapshot()).balances.find(b=>b.lpn==='EXPIRED');
  assert.equal(state.on_hand,'3');
  await write(put(state)).expect(409);
  await ok(write(put(state,{reason:'expired',toBin:quarantine})));
  const held=(await snapshot()).balances.find(b=>b.lpn==='EXPIRED');
  assert.equal(held.available,'0');
  await assert.rejects(internal({kind:'reserve',lineId:held.line_id,positionEvent:held.position_event,units:'1'}));
  await write(put(held)).expect(409);
});


test('destination reads are lazy, exact-position scoped, private and side-effect free',async()=>{
  const current=await snapshot();
  assert.equal(Object.hasOwn(current,'routes'),false);
  const active=current.balances.find(b=>b.sku_id===sku && b.bucket==='stock');
  const path=(custody,lpn,event)=>scope(custody)+'/containers/'+lpn+'/destinations/'+event;
  const address=path(merchant,active.lpn_id,active.position_event);
  const before=(await q('SELECT count(*) FROM wms_operations'))[0].count;
  const result=await request(app).get(address).expect(200);
  assert.match(result.headers['cache-control'],/no-store/);
  assert.equal(result.body.data.custody_id,merchant);
  assert.equal(result.body.data.lpn_id,active.lpn_id);
  assert.equal(result.body.data.position_event,active.position_event);
  assert.ok(result.body.data.transfers.every(v=>[stock,stock2].includes(v)&&v!==active.bin_id));
  for(const [who,status] of [[unassigned,404],[foreign,404],[buyer,403]]) {
    await request(app).get(address).set('x-fixture',who).expect(status);
  }
  await request(app).get(address).set('x-impersonated','yes').expect(403);
  await request(app).get(path(house,active.lpn_id,active.position_event)).expect(409);
  await request(app).get(path(merchant,id(),active.position_event)).expect(409);
  await request(app).get(path(merchant,active.lpn_id,id())).expect(409);
  await request(app).get(path(merchant,active.lpn_id,'invalid')).expect(400);
  assert.equal((await q('SELECT count(*) FROM wms_operations'))[0].count,before);
  // In the disposable database, force the expensive helper to fail.
  // Ordinary snapshots must not depend on it, while destination reads fail
  // honestly (rather than returning empty or stale destination candidates).
  const original=(await q("SELECT pg_get_functiondef('wms_destinations(uuid,uuid,text,boolean)'::regprocedure) AS ddl"))[0].ddl;
  await q(`CREATE OR REPLACE FUNCTION wms_destinations(scope_id uuid,label_id uuid,use_type text,direct boolean)
    RETURNS TABLE(bin_id uuid) LANGUAGE plpgsql STABLE AS $$ BEGIN RAISE EXCEPTION 'synthetic destination error'; END $$`);
  try {
    assert.deepEqual((await snapshot()).balances,current.balances);
    await request(app).get(address).expect(500);
  } finally {await q(original);}
  await request(app).get(address).expect(200);
});

test('bounded balance search is scoped, literal, complete-container, and read-only',async()=>{
  const path=scope(merchant)+'/balances/search';
  const read=(search='',after=null,who=staff,key=merchant)=>request(app).post(scope(key)+'/balances/search').set('x-fixture',who).send({search,after});
  const before=(await q('SELECT count(*) FROM wms_operations'))[0].count;
  const page=(await read('S1').expect(200));
  assert.match(page.headers['cache-control'],/no-store/);
  assert.equal(page.body.data.scope.id,merchant);
  assert.equal(page.body.data.total,'1');
  const container=page.body.data.containers[0];
  assert.ok(container.lines.some(l=>l.serial==='S1'));
  assert.ok(container.lines.some(l=>l.serial==='S2'));
  assert.equal(container.lines.length,3);
  assert.equal((await read('%').expect(200)).body.data.total,'0');
  assert.equal((await read('SYNTHETIC arbitrary legacy SKU').expect(200)).body.data.total,'0');
  assert.equal((await read('Grain · Unit').expect(200)).body.data.total,'2');
  assert.equal((await read('S1',null,staff,house).expect(200)).body.data.total,'0');
  await read('',null,unassigned).expect(404);
  await read('',null,buyer).expect(403);
  await read('',null,foreign).expect(404);
  await request(app).post(path).set('x-impersonated','yes').send({search:'',after:null}).expect(403);
  for(const body of [{search:'',after:null,limit:999},{search:['S1'],after:null},{search:'a'.repeat(101),after:null},{search:'',after:'bad cursor'}])
    await request(app).post(path).send(body).expect(400);
  assert.equal((await q('SELECT count(*) FROM wms_operations'))[0].count,before);
});

test('exact scanner and bounded operation directory honor current custody, position and receiving filter',async()=>{
  const before=(await q('SELECT count(*) FROM wms_operations'))[0].count;
  const read=await snapshot(merchant);
  const active=read.balances.find(l=>l.bucket==='stock');
  assert.ok(active);
  const scan=(code,bucket=null,who=staff,key=merchant)=>request(app).post(scope(key)+'/containers/scan')
    .set('x-fixture',who).send({code,bucket});
  const dir=(after=null,bucket=null,who=staff,key=merchant)=>request(app).post(scope(key)+'/containers/directory')
    .set('x-fixture',who).send({after,bucket});
  const found=await scan(active.lpn.toLowerCase()).expect(200);
  assert.match(found.headers['cache-control'],/no-store/);
  const data=found.body.data;
  assert.equal(data.scope.id,merchant);
  assert.equal(data.container.position_event,active.position_event);
  assert.equal(data.container.bin.id,active.bin_id);
  assert.equal(data.route.position_event,active.position_event);
  assert.ok(data.container.lines.some(l=>l.line_id===active.line_id));
  assert.equal(typeof data.container.frozen,'boolean');
  await scan(active.lpn.slice(0,-1)).expect(404);
  await scan(active.lpn,'receiving').expect(404);
  await scan(active.lpn,null,staff,house).expect(404);
  await scan(active.lpn,null,unassigned).expect(404);
  await scan(active.lpn,null,buyer).expect(403);
  await scan('bad code').expect(400);
  await scan('ß').expect(400);
  await scan('%').expect(400);
  await dir(null,'receiving',unassigned).expect(404);
  await dir(null,null,foreign).expect(404);
  await dir(null,null,buyer).expect(403);
  const list=(await dir().expect(200)).body.data;
  assert.ok(list.containers.some(c=>c.code===active.lpn&&c.bucket==='stock'));
  assert.ok(list.containers.every(c=>Object.keys(c).sort().join(',')==='bucket,code,id'));
  const receiving=(await dir(null,'receiving').expect(200)).body.data;
  assert.ok(receiving.containers.every(c=>c.bucket==='receiving'));
  const operationCount=(await q('SELECT count(*) FROM wms_operations'))[0].count;
  assert.equal(operationCount,before);
});

test('mounted Logistics warehouse room, receipt retry, account isolation, desktop, mobile and RTL',
  {timeout:210000},async()=>{
    const permissions=enabled=>q(`UPDATE wms_assignments SET can_adjust=$1,can_review=$1,can_configure=$1
      WHERE custody_id=$2 AND user_id=$3`,[enabled,house,staff]);
    await permissions(true);
    try { await require('../../client/scripts/wmsMounted.cjs')({app,staff,merchant,house,unassigned}); }
    finally { await permissions(false); }
  });
test('each committed movement has one versioned outbox envelope with matching scope and no payload',async()=>{
  const contract=require('../staging/wms/contracts.v1.json');
  const events=await q(`SELECT e.* FROM wms_outbox e JOIN wms_movements m ON m.id=e.event_id
    WHERE e.custody_id=$1 AND m.custody_id=e.custody_id`,[merchant]);
  assert.ok(events.length>0);
  assert.equal(events.length,(await q('SELECT 1 FROM wms_movements WHERE custody_id=$1',[merchant])).length);
  for(const event of events) {
    assert.deepEqual(Object.keys(event).sort(),['client_id','custody_id','event_id','event_type','occurred_at',
      'schema_version','tenant_id','warehouse_id']);
    assert.equal(event.tenant_id,tenant);
    assert.equal(event.client_id,client);
    assert.equal(event.warehouse_id,1);
    assert.ok(contract.outbox.eventTypes.includes(event.event_type));
    assert.equal(event.schema_version,contract.outbox.schemaVersion);
  }
  for(const name of ['wms_movements','wms_receipt_lines','wms_operations','wms_lpns','wms_outbox']) {
    await assert.rejects(q('DELETE FROM '+name+' WHERE false'),{code:'55000'});
  }
  await assert.rejects(q('UPDATE wms_movements SET reason=reason WHERE false'),{code:'55000'});
  const balances=await q(`WITH replay AS (
    SELECT line_id,sum(book_delta) on_hand,sum(reserve_delta) reserved FROM wms_inventory_ledger GROUP BY line_id
    ) SELECT * FROM replay r FULL JOIN wms_line_balances b USING(line_id)
      WHERE r.on_hand IS DISTINCT FROM b.on_hand OR r.reserved IS DISTINCT FROM b.reserved
        OR b.reserved<0 OR b.available<0 OR b.reserved>b.on_hand`);
  assert.deepEqual(balances,[]);
  const ledger=await q(`SELECT lpn_id, destination_bin FROM wms_movements
    WHERE kind IN ('receive','putaway','transfer') ORDER BY seq`);
  const rebuilt=new Map(ledger.map(l=>[l.lpn_id,l.destination_bin]));
  const locations=await q('SELECT * FROM wms_lpn_positions');
  assert.equal(locations.length,rebuilt.size);
  for (const row of locations) assert.equal(row.bin_id,rebuilt.get(row.lpn_id));
});

test('outbox write failure rolls every line back and retry succeeds with the same request',async()=>{
  const cmd=receipt({reference:'RECOVERY',lpn:'RETRYBOX',lines:[line(),serial('RECOVERY')]});
  await q(`CREATE FUNCTION synthetic_interrupt() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$;
    CREATE TRIGGER synthetic_outage BEFORE INSERT ON wms_outbox FOR EACH ROW EXECUTE FUNCTION synthetic_interrupt()`);
  try {
    await assert.rejects(service.post(db,actor,merchant,cmd),{code:'P0001'});
    assert.deepEqual(await q("SELECT 1 FROM wms_lpns WHERE code='RETRYBOX'"),[]);
    assert.deepEqual(await q('SELECT 1 FROM wms_operations WHERE request_id=$1',[cmd.requestId]),[]);
    assert.deepEqual(await q("SELECT 1 FROM wms_receipt_lines WHERE serial='RECOVERY'"),[]);
  } finally {
    await q('DROP TRIGGER synthetic_outage ON wms_outbox');
  }
  const result=await ok(http(cmd));
  assert.equal((await q('SELECT 1 FROM wms_outbox WHERE event_id=$1',[result.operationId])).length,1);
});

test('same serial competes once even across warehouses and a failed request grants no ownership',async()=>{
  const race=await Promise.all([http(receipt({lines:[serial('RACE')]})),http(receipt({lines:[serial('RACE')]}))]);
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
  await ok(write(zone('HIGH'),elsewhere,other));
  const z=(await snapshot(elsewhere,other)).zones[0];
  await ok(write(bin(z.id,'IN','receiving'),elsewhere,other));
  const tracked=profile({variantId:variant2,barcode:'000777',trackSerial:true});
  await write({...tracked,trackSerial:false},elsewhere,other).expect(409);
  await write({...tracked,conversions:[{code:'BOX',numerator:'6',denominator:'1'}]},elsewhere,other).expect(409);
  await ok(write(tracked,elsewhere,other));
  const remote=await snapshot(elsewhere,other);
  assert.equal(remote.skus[0].item_id,(await snapshot()).skus.find(s=>s.id===serialSku).item_id);
  assert.notEqual(remote.skus[0].id,serialSku);
  await http(receipt({toBin:remote.bins[0].id,lines:[serial('NEW')]}),elsewhere,other).expect(409);
  const cmd=receipt({toBin:remote.bins[0].id,lines:[{...serial('RACE'),skuId:remote.skus[0].id}]});
  await http(cmd,elsewhere,other).expect(409);
  assert.equal((await snapshot(elsewhere,other)).balances.length,0);
});

test('no command can alter historic scope, sell stock or bypass current assignment or active catalog',async()=>{
  for(const kind of ['pick','ship','adjust','release','transfer','reserve','unreserve'])await write({kind}).expect(400);
  await assert.rejects(q('UPDATE wms_custodies SET client_id=$1 WHERE id=$2',[client,house]),{code:'55000'});
  await q('UPDATE business_products SET is_active=false WHERE business_id=2');
  try { await http(receipt()).expect(409); }
  finally { await q('UPDATE business_products SET is_active=true WHERE business_id=2'); }
  // Changes to the legacy SKU string cannot alter the immutable WMS
  // product association or make a valid variant receipt fail.
  await q("UPDATE business_product_variants SET sku='SYNTHETIC-CATALOG-CHANGED' WHERE id=$1",[variantId]);
  const cmd=receipt();
  await ok(http(cmd,merchant,second));
  assert.equal((await snapshot()).skus.find(i=>i.variant_id===variantId).sku,'V-'+variantId.toUpperCase());
  assert.doesNotMatch(JSON.stringify(await snapshot()),/SYNTHETIC-CATALOG-CHANGED/);
  await q('DELETE FROM wms_assignments WHERE user_id=$1',[second]);
  await http(cmd,merchant,second).expect(404);
  await q('UPDATE warehouses SET is_active=false WHERE id=1');
  try { await http(receipt()).expect(404); }
  finally { await q('UPDATE warehouses SET is_active=true WHERE id=1'); }
});

test('exact base quantity beyond JavaScript safe integers and explicit cold-chain placement', async()=>{
  const huge=receipt({lpn:'BIG',lines:[line({quantity:'9007199254740993',uom:'EA'})]});
  await ok(http(huge));
  assert.equal((await snapshot()).balances.find(l=>l.lpn==='BIG').on_hand,'9007199254740993');
  const provisioner=await db.connect();
  let committed=false;
  try {
    await provisioner.query('BEGIN');
    await provisioner.query(`INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick)
      VALUES ($1,2,'FEFO',true,false)`,[merchant]);
    const pending=service.post(db,actor,merchant,receipt()).then(()=>null,e=>e.code);
    let waiting=false;
    // pg_stat_activity may cache a snapshot before the second connection opens.
    // Observe the live wait on this transaction, independent of pool reuse.
    for(let attempt=0;attempt<300&&!waiting;attempt++) {
      const result=await provisioner.query(`SELECT 1 FROM pg_locks
        WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`);
      waiting=!!result.rowCount;
      if(!waiting)await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(waiting,true);
    await provisioner.query('COMMIT');
    committed=true;
    assert.equal(await pending,'wms_policy');
  } finally {
    if(!committed)await provisioner.query('ROLLBACK');
    provisioner.release();
  }
  await http(receipt()).expect(409);
  await http(receipt({policyVersion:'2'})).expect(409);
  await write({...bin(zoneId,'COLD','receiving'),coldChain:true}).expect(409);
  await q('UPDATE warehouses SET is_cold_storage=true WHERE id=1');
  await ok(write({...bin(zoneId,'COLD','receiving'),coldChain:true}));
  const cold=(await snapshot()).bins.find(b=>b.code==='COLD');
  await ok(http(receipt({lpn:'CHILL',toBin:cold.id,policyVersion:'2'})));
  const item=(await snapshot()).balances.find(l=>l.lpn==='CHILL');
  assert.equal(item.policy_version,2);
  await write(put(item)).expect(409);
  await ok(write({...bin(zoneId,'CHILLED','stock'),coldChain:true}));
  const dest=(await snapshot()).bins.find(b=>b.code==='CHILLED');
  await ok(write(put(item,{toBin:dest.id})));
  assert.equal((await snapshot()).balances.find(l=>l.lpn==='CHILL').available,'18');
  await q('UPDATE warehouses SET is_cold_storage=false WHERE id=1');
  const stopped=(await snapshot()).balances.find(l=>l.lpn==='CHILL');
  assert.equal(stopped.on_hand,'18');
  assert.equal(stopped.available,'0');
  await http(receipt({toBin:cold.id,policyVersion:'2'})).expect(409);
});

require('./wmsFloorChecks.cjs')({q,id,staff,second,other,merchant,house,snapshot,http,write,ok,
  zone,bin,profile,line,receipt,db,service,actor});

test('many-container destination payload grows only with the selected LPN, not every LPN', {timeout:60000},async()=>{
  const scopedActor={...actor,userId:other};
  await ok(write(zone('SCALE'),isolated,other));
  const scopeZone=(await snapshot(isolated,other)).zones[0].id;
  await ok(write(bin(scopeZone,'DOCK','receiving'),isolated,other));
  for(let i=0;i<40;i++)await ok(write(bin(scopeZone,'S-'+i,'stock'),isolated,other));
  for(let i=0;i<12;i++)await ok(write(bin(scopeZone,'Q-'+i,'quarantine'),isolated,other));
  await ok(write(profile(),isolated,other));
  const fixture=await snapshot(isolated,other);
  const toBin=fixture.bins.find(b=>b.bucket==='receiving').id;
  for(let i=0;i<100;i++){
    await ok(http(receipt({lpn:'SCALE-'+i,toBin,lines:[line({skuId:fixture.skus[0].id,quantity:'1',uom:'EA'})]}),isolated,other));
  }
  const start=performance.now();
  const state=await snapshot(isolated,other);
  const snapshotMs=performance.now()-start;
  assert.equal(state.balances.length,100);
  assert.equal(Object.hasOwn(state,'routes'),false);
  const pageStart=performance.now();
  const first=await service.balancePage(db,scopedActor,isolated,{search:'',after:null});
  const pageMs=performance.now()-pageStart;
  assert.equal(first.total,'100');assert.equal(first.containers.length,50);
  assert.equal(first.next_after,first.containers.at(-1).code);
  const last=await service.balancePage(db,scopedActor,isolated,{search:'',after:first.next_after});
  assert.equal(last.containers.length,50);assert.equal(last.next_after,null);
  assert.ok((await q("SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND indexname='wms_container_page'")).length===1);
  assert.ok(Buffer.byteLength(JSON.stringify(first))<Buffer.byteLength(JSON.stringify(state)));
  console.log('synthetic WMS balance pagination',JSON.stringify({total:first.total,firstPage:first.containers.length,
    nextPage:last.containers.length,firstPageBytes:Buffer.byteLength(JSON.stringify(first)),
    oldFullSnapshotBytes:Buffer.byteLength(JSON.stringify(state)),firstPageMs:Math.round(pageMs)}));
  const allIds=[...first.containers,...last.containers].map(c=>c.id);
  assert.equal(new Set(allIds).size,100);
  const tail=await service.balancePage(db,scopedActor,isolated,{search:'SCALE-99',after:null});
  assert.equal(tail.total,'1');assert.equal(tail.containers[0].code,'SCALE-99');
  const selected=state.balances[50];
  // A different operator adds one destination after this snapshot. The next
  // destination read must include its authoritative path without a desk reload.
  await ok(write(bin(scopeZone,'S-NEW','stock'),isolated,other));
  const t=performance.now();
  const current=await service.destinations(db,scopedActor,isolated,selected.lpn_id,selected.position_event);
  const oneMs=performance.now()-t;
  assert.equal(current.stock.length,41);
  assert.equal(current.quarantine.length,12);
  assert.equal(current.receiving.length,1);
  const legacyStart=performance.now();
  const previous=await q(`SELECT l.id AS lpn_id,l.asn_id,p.directed,p.min_c::text,p.max_c::text,
    ARRAY(SELECT bin_id FROM wms_destinations(l.custody_id,l.id,'stock',p.directed)) stock,
    ARRAY(SELECT bin_id FROM wms_destinations(l.custody_id,l.id,'quarantine',false)) quarantine,
    ARRAY(SELECT bin_id FROM wms_destinations(l.custody_id,l.id,'receiving',false)) receiving,
    ARRAY(SELECT dest.bin_id FROM wms_destinations(l.custody_id,l.id,b.bucket,false) dest WHERE dest.bin_id<>b.id) transfers
    FROM wms_lpns l JOIN wms_policies p ON p.custody_id=l.custody_id AND p.version=l.policy_version
    JOIN wms_lpn_positions pos ON pos.lpn_id=l.id JOIN wms_bins b ON b.id=pos.bin_id
    WHERE l.custody_id=$1`,[isolated]);
  const legacyMs=performance.now()-legacyStart;
  assert.equal(previous.length,100);
  const match=previous.find(r=>r.lpn_id===current.lpn_id);
  for(const key of ['stock','quarantine','receiving','transfers'])assert.deepEqual(current[key],match[key]);
  const bytes=v=>Buffer.byteLength(JSON.stringify(v));
  assert.ok(bytes(previous)>10*bytes(current));
  assert.equal(current.bins.length,54);
  const newBin=current.bins.find(b=>b.code==='S-NEW');
  assert.ok(newBin && current.stock.includes(newBin.id) && !state.bins.some(b=>b.id===newBin.id));
  assert.equal(current.asn_pending,false);
  console.log('synthetic WMS destination comparison',JSON.stringify({lpns:100,bins:54,
    previousDestinationBytes:bytes(previous),selectedDestinationBytes:bytes(current),snapshotMs:Math.round(snapshotMs),
    previousAllDestinationMs:Math.round(legacyMs),selectedDestinationMs:Math.round(oneMs)}));
  // Add another 900 synthetic records. The page size and exact code lookup
  // stay bounded, while the complete warehouse overview necessarily grows.
  for(let i=100;i<1000;i++){
    await ok(http(receipt({lpn:'SCALE-'+i,toBin,lines:[line({skuId:fixture.skus[0].id,quantity:'1',uom:'EA'})]}),isolated,other));
  }
  const largeStart=performance.now();
  const large=await service.balancePage(db,scopedActor,isolated,{search:'',after:null});
  const largePageMs=performance.now()-largeStart;
  assert.equal(large.total,'1000');assert.equal(large.containers.length,50);
  const directory=await service.containerDirectory(db,scopedActor,isolated,{after:null,bucket:'receiving'});
  assert.equal(directory.containers.length,50);
  assert.ok(directory.next_after);
  assert.ok(!directory.containers.some(c=>c.code==='SCALE-999'));
  const exact=await service.scanContainer(db,scopedActor,isolated,{code:'scale-999',bucket:'receiving'});
  assert.equal(exact.container.code,'SCALE-999');assert.equal(exact.container.lines[0].on_hand,'1');
  assert.equal(exact.container.position_event,exact.route.position_event);
  const find=await service.balancePage(db,scopedActor,isolated,{search:'SCALE-999',after:null});
  assert.equal(find.total,'1');assert.equal(find.containers[0].code,'SCALE-999');
  const largeSnapshotStart=performance.now();
  const largeSnapshot=await snapshot(isolated,other);
  const largeSnapshotMs=performance.now()-largeSnapshotStart;
  assert.equal(largeSnapshot.balances.length,1000);
  assert.ok(bytes(largeSnapshot)>10*bytes(large));
  console.log('synthetic WMS growing warehouse comparison',JSON.stringify({lpns:1000,page:large.containers.length,
    pageBytes:bytes(large),fullSnapshotBytes:bytes(largeSnapshot),pageMs:Math.round(largePageMs),snapshotMs:Math.round(largeSnapshotMs)}));
  // A fresh scan after another operator's committed movement supplies a new
  // current position; the old receiving scan and stale move are rejected.
  const cmd={kind:'putaway',lpnId:exact.container.id,positionEvent:exact.container.position_event,
    fromBin:exact.container.bin.id,toBin:exact.route.stock[0],reason:'passed'};
  await ok(write(cmd,isolated,other));
  await assert.rejects(service.scanContainer(db,scopedActor,isolated,{code:'SCALE-999',bucket:'receiving'}),{status:404});
  const moved=await service.scanContainer(db,scopedActor,isolated,{code:'SCALE-999',bucket:null});
  assert.equal(moved.container.bucket,'stock');
  assert.notEqual(moved.container.position_event,exact.container.position_event);
  await write(cmd,isolated,other).expect(409);
  assert.equal(moved.container.lines[0].available,'1');
  console.log('synthetic WMS exact scan outside directory page',JSON.stringify({directoryRows:directory.containers.length,lpns:1000,
    directoryBytes:bytes(directory),selectedDetailAndRouteBytes:bytes(exact)}));
  // Register 55 distinct merchant variants, all with legacy SKU debt that
  // never becomes a warehouse code. Exact barcode lookup works beyond page 1.
  const product=(await q('SELECT product_id FROM business_product_variants WHERE id=$1',[variantId]))[0].product_id;
  const codes=[];
  for(let n=1;n<=55;n++){
    const v=id(), barcode='ITEM-SCALE-'+String(n).padStart(3,'0');
    await q('INSERT INTO business_product_variants(id,product_id,variant_name,sku) VALUES($1,$2,$3,$4)',[v,product,'Synthetic item '+n,'SYNTHETIC-LEGACY-'+n]);
    await ok(write(profile({variantId:v,barcode}),isolated,other));codes.push(barcode);
  }
  const itemPage=await service.receiptItemDirectory(db,scopedActor,isolated,{search:'',after:null});
  assert.equal(itemPage.items.length,50);assert.ok(itemPage.next_after);
  const secondPage=await service.receiptItemDirectory(db,scopedActor,isolated,{search:'',after:itemPage.next_after});
  assert.equal(secondPage.items.length,6);assert.equal(secondPage.next_after,null);
  const omitted=codes.find(code=>!itemPage.items.some(i=>i.barcode===code));
  assert.ok(omitted);
  const item=await service.scanReceiptItem(db,scopedActor,isolated,{barcode:omitted.toLowerCase()});
  assert.equal(item.item.barcode,omitted);
  assert.match(item.item.sku,/^V-[0-9A-F-]{36}$/);
  assert.doesNotMatch(JSON.stringify(item),/SYNTHETIC-LEGACY/);
  const setup=await service.receivingSetup(db,scopedActor,isolated);
  assert.ok(!Object.hasOwn(setup,'balances')&&!Object.hasOwn(setup,'skus'));
  console.log('synthetic WMS receiving exact item lookup',JSON.stringify({registered:56,itemDirectoryRows:itemPage.items.length,
    itemDirectoryBytes:bytes(itemPage),selectedItemBytes:bytes(item),setupBytes:bytes(setup)}));
});

require('./wmsRoleChecks.cjs')({q,id,db,service,actor,isolated,other,staff,unassigned,variantId,profile,line,receipt,bin,zone});
