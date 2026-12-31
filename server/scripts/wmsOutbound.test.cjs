'use strict';
// Only reachable through the fresh Unix socket created by the harness.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const {Pool}=require('pg');
const express=require('express');
const request=require('supertest');
const {readTables,appendTables}=require('./wmsRoleChecks.cjs').fixtureTables;
const socket=process.env.WMS_TEST_SOCKET;
assert.ok(process.env.NODE_ENV==='test'&&/^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/.test(socket));
const opts={host:socket,port:5432,user:'synthetic',database:'postgres',max:5};
const owner=new Pool(opts);
const db=new Pool({...opts,options:'-c role=wms_dispatch_fixture -c search_path=pg_catalog,public,pg_temp'});
const q=async(sql,params)=>(await owner.query(sql,params)).rows;
const inject=(name,exports)=>{
  const filename=require.resolve(name);
  require.cache[filename]={id:filename,filename,loaded:true,exports};
};
inject('../db',db);
inject('../utils/logger',new Proxy({},{get:()=>()=>{}}));
const service=require('../services/warehouseCustodyService');
const app=express(),root='/api/logistics/warehouse-custody';
const staff=id(),picker=id(),shipper=id(),unassigned=id(),foreign=id(),other=id(),planner=id(),noGrant=id();
const home=id(),tenant=id(),otherTenant=id(),merchant=id(),client=id(),client2=id(),secondSite=id();
const actor={userId:staff,country:'HT'};
app.use(express.json());
app.use((req,res,next)=>{
  req.user={id:req.get('x-fixture')||staff,role:'employee',internal_access_route:'operations',logistics_role:'warehouse_operator'};
  next();
});
app.get('/api/logistics/capabilities',require('../controllers/logisticsCapabilitiesController').getCapabilities);
app.use(root,require('../routes/warehouseCustody')(db));
app.use((err,req,res,next)=>{
  if(!err.status)console.error(err.code,err.message);
  res.status(err.status||500).json({code:err.code});
});
const post=(body,user=staff,scope=home)=>request(app).post(root+'/'+scope+'/commands')
  .set('x-fixture',user).send({requestId:id(),...body});
const read=(order=null,user=staff,scope=home)=>request(app).post(root+'/'+scope+'/outbound/search')
  .set('x-fixture',user).send({order,after:null});
const board=async(order=null,scope=home)=>(await read(order,staff,scope).expect(200)).body.data;
const state=async order=>(await board(order)).orders[0];
const ok=async(body,user=staff,scope=home)=>{
  const result=await post(body,user,scope);
  assert.equal(result.status,201,JSON.stringify([body.kind,result.body]));
  return result.body.data.operationId;
};
const inventory=async lpn=>(await service.scanContainer(db,actor,home,{code:lpn,bucket:null})).container;
const line=(order,units,barcode='0001',lot=null,serial=null)=>({order,barcode,units,lot,serial});
const create=(...lines)=>({kind:'out_import',lines});
const wave=(wave,...orders)=>({kind:'out_wave',wave,orders});
const cancel=order=>({kind:'out_cancel',order:order.code,orderId:order.id,reason:'withdrawn'});
const pick=(task,wave)=>({kind:'out_pick',order:task.order_code,wave,taskId:task.id,bin:task.path,
  lpn:task.lpn,barcode:task.barcode,units:task.units,lot:task.lot,serial:task.serial});
const finish=(order,kind,packageCode='PK1')=>({kind,orderId:order.id,order:order.code,packageCode,
  ...(kind==='out_pack'?{}:{lane:'Z|A|R|1|OUT'})});
const statuses=results=>results.map(r=>r.status).sort();
const loc=(zoneId,code,bucket)=>({kind:'bin',zoneId,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
let bins,items;
const sku=(code,barcode,trackSerial=false)=>({kind:'sku',sku:code,variantId:null,barcode,baseUom:'EA',
  lengthMm:'2',widthMm:'3',heightMm:'4',weightG:'5',trackLot:true,trackExpiry:true,trackSerial,conversions:[]});
async function receive(label,code,units,lot,expiry,serial=null,bucket='stock'){
  await ok({kind:'receive',reference:label,lpn:label,container:'pallet',policyVersion:'1',toBin:bins.IN,
    lines:[{skuId:items[code],quantity:units,uom:'EA',lot,expiry,serial}]});
  const p=await inventory(label);
  await ok({kind:'putaway',lpnId:p.id,positionEvent:p.position_event,fromBin:bins.IN,
    toBin:bucket==='stock'?bins.STOCK:bins.QA,reason:bucket==='stock'?'passed':'review'});
}

before(async()=>{
  const docs=['wms_out_orders','wms_out_lines','wms_out_steps','wms_waves','wms_pick_tasks'];
  await q(`CREATE ROLE wms_dispatch_fixture NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
    GRANT USAGE ON SCHEMA public TO wms_dispatch_fixture;
    GRANT SELECT ON ${[...readTables,...docs].join(',')},wms_dispatch_grants,wms_out_stock,wms_dispatch_candidates,wms_out_status,wms_next_pick TO wms_dispatch_fixture;
    GRANT INSERT ON ${[...appendTables,...docs].join(',')} TO wms_dispatch_fixture;
    GRANT SELECT(id,country,deleted_at,is_active) ON users TO wms_dispatch_fixture;
    GRANT SELECT(id,business_name,is_active,deleted_at) ON businesses TO wms_dispatch_fixture;
    GRANT SELECT(id,code,name,country,is_active,is_cold_storage) ON warehouses TO wms_dispatch_fixture;
    GRANT SELECT(id,business_id,name,is_active,deleted_at) ON business_products TO wms_dispatch_fixture;
    GRANT SELECT(id,product_id,variant_name) ON business_product_variants TO wms_dispatch_fixture;
    GRANT USAGE ON SEQUENCE wms_movements_seq_seq TO wms_dispatch_fixture;
    GRANT EXECUTE ON FUNCTION wms_lock_scope(uuid,text,uuid),wms_lock_variant(integer,uuid),
      wms_lock_dispatch(uuid,uuid) TO wms_dispatch_fixture`);
  await q("INSERT INTO users(id,country) SELECT x,'HT' FROM unnest($1::uuid[]) x",
    [[staff,other,shipper,picker,unassigned,planner,noGrant]]);
  await q("INSERT INTO users(id,country) VALUES ($1,'US')",[foreign]);
  await q(`INSERT INTO businesses(id,business_name) VALUES (1,'Demo'),(2,'Merchant'),(3,'Other operator');
    INSERT INTO warehouses(id,name,code,country) VALUES (1,'Port','HT1','HT'),(2,'South','HT2','HT')`);
  await q('INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1),($2,3)',[tenant,otherTenant]);
  await q(`INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES
    ($1,$2,'oxsteed',NULL),($3,$4,'merchant',2)`,[client,tenant,client2,otherTenant]);
  await q(`INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id)
    VALUES ($1,$2,$3,1),($4,$5,$6,1),($7,$2,$3,2)`,[home,tenant,client,merchant,otherTenant,client2,secondSite]);
  await q(`INSERT INTO wms_assignments(custody_id,user_id) SELECT $1,x FROM unnest($2::uuid[]) x`,
    [home,[staff,picker,planner,shipper,foreign,noGrant]]);
  await q('INSERT INTO wms_assignments(custody_id,user_id) VALUES ($1,$2),($3,$4)',[merchant,staff,secondSite,other]);
  await q(`INSERT INTO wms_dispatch_grants VALUES ($1,$2,true,true,true),($1,$3,false,true,false),
    ($1,$4,false,false,true),($1,$5,true,false,false),($1,$6,true,true,true),($7,$2,true,true,true)`,
  [home,staff,picker,shipper,planner,foreign,merchant]);
  await q(`INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick)
    SELECT id,1,'FIFO',false,false FROM wms_custodies`);
  await ok({kind:'zone',code:'Z'});
  const zone=(await service.configurationSnapshot(db,actor,home)).zones[0].id;
  for(const [code,bucket] of [['IN','receiving'],['STOCK','stock'],['QA','quarantine'],['OUT','staging']])
    await ok(loc(zone,code,bucket));
  for(const args of [['BULK','0001'],['TRACE','0002',true],['MOBILE','0030'],['RACE','0090']])await ok(sku(...args));
  const snap=await service.configurationSnapshot(db,actor,home);
  bins=Object.fromEntries(snap.bins.map(b=>[b.code,b.id]));
  items=Object.fromEntries(snap.skus.map(s=>[s.sku,s.id]));
  await receive('FIRST','BULK','5','F','2099-02-01');
  await receive('EARLY','BULK','3','E','2098-02-01');
  await receive('HELD','BULK','40','HOLD','2097-02-01',null,'quarantine');
  await receive('SERIAL','TRACE','1','L','2099-01-01','SN1');
  await receive('UIBOX','MOBILE','4','M','2099-03-31');
  await receive('RACEBOX','RACE','9','R','2099-06-01');
});
after(async()=>{await db.end();await owner.end();});

test('restricted runtime can append through the service but cannot grant, rewrite, or publish',async()=>{
  const who=(await db.query('SELECT current_user,session_user')).rows[0];
  assert.deepEqual(who,{current_user:'wms_dispatch_fixture',session_user:'synthetic'});
  for(const statement of ['UPDATE users SET country=NULL','DELETE FROM wms_out_lines',
    'UPDATE wms_dispatch_grants SET can_plan=true','UPDATE wms_movements SET reserve_delta=0',
    'INSERT INTO wms_outbox DEFAULT VALUES','TRUNCATE wms_out_steps','SELECT * FROM business_product_inventory']){
    await assert.rejects(db.query(statement),{code:'42501'});
  }
  const functions=(await db.query(`SELECT proname,prosecdef,proconfig,has_function_privilege(oid,'EXECUTE') permitted
    FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN
    ('wms_lock_dispatch','wms_dispatch_guard','wms_check_dispatch_step','wms_complete_step','wms_validate_manifest')`)).rows;
  assert.equal(functions.length,5);
  for(const fn of functions){
    assert.equal(fn.prosecdef,true);
    assert.deepEqual(fn.proconfig,['search_path=pg_catalog, public, pg_temp']);
    assert.equal(fn.permitted,fn.proname==='wms_lock_dispatch');
  }
});

test('mounted Logistics entry, desktop intake and Arabic 320px pick, retry, pack, stage and ship',
  {skip:process.env.WMS_SKIP_BROWSER==='1'},async()=>{
    await require('../../client/scripts/wmsOutboundMounted.cjs')({app,staff,home,merchant});
    assert.equal((await state('WEB-1')).state,'shipped');
    assert.equal((await inventory('UIBOX')).lines[0].on_hand,'2');
  });

test('custody, country, warehouse and dispatch grants apply independently to reads and writes',async()=>{
  const input=create(line('NO','1'));
  for(const who of [unassigned,foreign,other]){
    await read(null,who).expect(404);
    await post(input,who).expect(404);
  }
  await read(null,staff,secondSite).expect(404);
  await post(input,staff,secondSite).expect(404);
  await read(null,noGrant).expect(403);
  for(const who of [noGrant,picker,shipper])await post(input,who).expect(403);
  assert.deepEqual((await board(null,merchant)).orders,[]);
  await post(input,staff,merchant).expect(409);
  await post({...input,currency:'HTG'}).expect(400);
  await post({kind:'ship'}).expect(400);
  await post({kind:'unreserve',reservationId:id()}).expect(400);
});

test('strict manifests, canonical retry and whole-file rollback including unknown products',async()=>{
  const heading='order,barcode,units,lot,serial';
  for(const csv of ['',heading,'bad,header\nA,0001,1,,',...['=A,0001,2,,','A,0001,-1,,','A,0001,0,,',
    'A,0001,1.1,,','A,0001,9223372036854775808,,','A,0001,2,,SN','A,0001,00,,','A,0001,2,,,',
    'A,0001,1,,\na,0001,2,,','"A",0001,1,,','A,0001,1, ,'].map(v=>heading+'\n'+v)]){
    await post({kind:'out_import',csv}).expect(400);
  }
  await post(create(line('BAD',1))).expect(400);
  await post(create(line('BAD','1','0002'))).expect(400);
  await post(create(line('BAD','1','0001',null,'SN'))).expect(400);
  await post(create(...Array.from({length:13},(_,i)=>line('BAD'+i,'1')))).expect(400);
  await post(create(line('A1','1'),line('Z1','1','UNKNOWN'))).expect(409);
  assert.equal(await state('A1'),undefined);
  const requestId=id();
  const csv='\uFEFF'+heading+'\r\nCSV1,0001,1,,\r\n';
  const [a,b]=await Promise.all([post({kind:'out_import',csv,requestId},planner),
    post({...create(line('csv1','1')),requestId},planner)]);
  assert.deepEqual(statuses([a,b]),[200,201]);
  assert.equal(a.body.data.operationId,b.body.data.operationId);
  await post({...create(line('CSV1','2')),requestId},planner).expect(409);
  await post({...create(line('CSV1','1')),requestId},staff).expect(409);
  await post(create(line('CSV1','1')),planner).expect(409);
  await q('UPDATE wms_dispatch_grants SET can_plan=false WHERE user_id=$1',[planner]);
  await post({kind:'out_import',csv,requestId},planner).expect(403);
  await q('UPDATE wms_dispatch_grants SET can_plan=true WHERE user_id=$1',[planner]);
  await ok(cancel(await state('CSV1')),planner);
});

test('a frozen count, expired or held lot cannot cover demand, even in a multi-order wave',async()=>{
  await receive('OLD','BULK','20','OLD','2020-01-01',null,'quarantine');
  const box=await inventory('FIRST');
  const count=await ok({kind:'count',lineId:box.lines[0].line_id,positionEvent:box.position_event});
  await ok(create(line('FREE','2'),line('FROZEN','1','0001','F'),line('EXPIRED','1','0001','OLD'),
    line('QUAR','1','0001','HOLD'),line('TOO-MANY','9')));
  for(const code of ['FROZEN','EXPIRED','QUAR','TOO-MANY']){
    await post(wave('SHORT','FREE',code)).expect(409);
    assert.equal((await state('FREE')).state,'new');
    assert.equal((await inventory('EARLY')).lines[0].reserved,'0');
  }
  await ok({kind:'observe',countId:count,observed:'5'},picker);
  await post(wave('SHORT','TOO-MANY')).expect(409);
  assert.equal((await inventory('FIRST')).lines[0].reserved,'0');
  assert.equal((await q("SELECT id FROM wms_waves WHERE code='SHORT'")).length,0);
});

test('FIFO pinned at import, reservation protects against floor actions, cancellation releases once',async()=>{
  await ok(create(line('FIFO1','2')));
  await q("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES ($1,2,'FEFO',false,false)",[home]);
  await ok(wave('FIRSTW','FIFO1'),planner);
  const {task,orders:[order]}=await board('FIFO1');
  assert.equal(task.lpn,'FIRST');
  const box=await inventory(task.lpn);
  assert.equal(box.lines[0].available,'3');
  const position={lineId:box.lines[0].line_id,positionEvent:box.position_event};
  await post({kind:'count',...position}).expect(409);
  await post({kind:'hold',lpnId:box.id,positionEvent:box.position_event,fromBin:bins.STOCK,toBin:bins.QA,reason:'review'}).expect(409);
  await q('UPDATE wms_assignments SET can_adjust=true WHERE user_id=$1',[staff]);
  await post({kind:'adjust',...position,delta:'1',reason:'found'}).expect(409);
  await assert.rejects(service.internalMovement(db,actor,home,{kind:'unreserve',requestId:id(),reservationId:task.id}),
    {code:'wms_combination'});
  await post(cancel(order),picker).expect(403);
  await post(cancel(order),staff,merchant).expect(409);
  const command={...cancel(order),requestId:id()};
  assert.deepEqual(statuses(await Promise.all([post(command),post(command)])),[200,201]);
  await post(cancel(order)).expect(409);
  await post(pick(task,'FIRSTW')).expect(409);
  assert.equal((await inventory(task.lpn)).lines[0].available,'5');
});

test('competing waves cannot overallocate or double release a source line',async()=>{
  await ok(create(line('R1','7','0090'),line('R2','7','0090')));
  const results=await Promise.all([post(wave('WR1','R1')),post(wave('WR2','R2'))]);
  assert.deepEqual(statuses(results),[201,409]);
  assert.equal((await inventory('RACEBOX')).lines[0].available,'2');
  const winner=await state(results[0].status===201?'R1':'R2');
  const loser=await state(winner.code==='R1'?'R2':'R1');
  assert.equal(loser.state,'new');
  await ok(cancel(winner));
  const retry={...wave('WR3',loser.code),requestId:id()};
  assert.deepEqual(statuses(await Promise.all([post(retry),post(retry)])),[200,201]);
  assert.equal((await inventory('RACEBOX')).lines[0].reserved,'7');
  await ok(cancel(loser));
  assert.equal((await inventory('RACEBOX')).lines[0].reserved,'0');
});

test('FEFO splits across lots, directs a serialized batch, exact scans and idempotent picks',async()=>{
  await ok(create(line('A','6'),line('B','1','0002','L','SN1')));
  await post(wave('BATCH','A','A')).expect(400);
  await ok(wave('BATCH','A','B'),planner);
  const {task,orders:[a],contents}=await board('A');
  assert.deepEqual(contents.map(c=>[c.lpn,c.units]),[['EARLY','3'],['FIRST','3']]);
  assert.equal((await read('A',shipper)).body.data.task,undefined);
  await post(finish(a,'out_pack')).expect(409);
  const first=pick(task,'BATCH');
  assert.equal(first.lpn,'EARLY');
  await post(first,planner).expect(403);
  await post(first,staff,merchant).expect(409);
  for(const [key,value] of Object.entries({bin:'Z|A|R|1|IN',order:'B',lpn:'FIRST',barcode:'1',
    lot:'F',units:'2',serial:'SN1',wave:'OTHER',taskId:id()})){
    await post({...first,[key]:value},picker).expect(409);
  }
  const command={...first,requestId:id()};
  assert.deepEqual(statuses(await Promise.all([post(command,picker),post(command,picker)])),[200,201]);
  await post(first,picker).expect(409);
  await post(cancel(a)).expect(409);
  assert.equal((await state('A')).state,'picking');
  const picked=(await inventory('EARLY')).lines[0];
  assert.deepEqual([picked.on_hand,picked.available,picked.reserved,picked.picked,picked.at_bin],['3','0','3','3','0']);
  const next=pick((await board('B')).task,'BATCH');
  assert.equal(next.order,'A');
  assert.equal(next.lpn,'FIRST');
  assert.deepEqual(statuses(await Promise.all([post(next,picker),post(next,staff)])),[201,409]);
  const serial=pick((await board('B')).task,'BATCH');
  assert.equal(serial.serial,'SN1');
  await post({...serial,serial:'SN2'}).expect(409);
  await ok(serial,picker);
  assert.equal((await state('A')).state,'picked');
  assert.equal((await state('B')).state,'picked');
});

test('staged lane, unique package, outbox rollback mid-shipment, concurrent confirmations and serial finality',async()=>{
  const a=await state('A'),b=await state('B');
  await post(finish(a,'out_ship')).expect(409);
  await post({...finish(a,'out_pack'),orderId:b.id}).expect(409);
  await ok(finish(a,'out_pack'),picker);
  await post(finish(b,'out_pack'),picker).expect(409);
  await post(finish(a,'out_stage','WRONG')).expect(409);
  await post({...finish(a,'out_stage'),lane:'Z|A|R|1|STOCK'}).expect(409);
  await ok(finish(a,'out_stage'),picker);
  const ship={...finish(a,'out_ship'),requestId:id()};
  await post(ship,picker).expect(403);
  await post({...ship,packageCode:'WRONG'}).expect(409);
  await post({...ship,lane:'Z|A|R|1|QA'}).expect(409);
  const before=(await q('SELECT count(*) n FROM wms_outbox'))[0].n;
  await q(`CREATE FUNCTION fail_second() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type='wms.inventory.ship.v1' AND EXISTS(
        SELECT 1 FROM wms_movements m JOIN wms_movements prior ON prior.command_id=m.command_id
          AND prior.kind='ship' AND prior.id<>m.id WHERE m.id=NEW.event_id
      ) THEN RAISE EXCEPTION 'synthetic outage'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER synthetic_failure BEFORE INSERT ON wms_outbox FOR EACH ROW EXECUTE FUNCTION fail_second()`);
  try{
    await assert.rejects(service.post(db,{userId:shipper,country:'HT'},home,ship),{code:'P0001',message:'synthetic outage'});
  }finally{
    await q('DROP TRIGGER synthetic_failure ON wms_outbox; DROP FUNCTION fail_second()');
  }
  assert.equal((await state('A')).state,'staged');
  assert.equal((await inventory('FIRST')).lines[0].on_hand,'5');
  assert.equal((await inventory('EARLY')).lines[0].reserved,'3');
  assert.equal((await q('SELECT count(*) n FROM wms_outbox'))[0].n,before);
  assert.deepEqual(statuses(await Promise.all([post(ship,shipper),post(ship,shipper)])),[200,201]);
  await post(finish(a,'out_ship'),shipper).expect(409);
  assert.equal((await state('A')).state,'shipped');
  assert.equal((await inventory('FIRST')).lines[0].on_hand,'2');
  assert.equal((await inventory('EARLY')).lines[0].on_hand,'0');
  await ok(finish(b,'out_pack','PK2'));
  await ok(finish(b,'out_stage','PK2'));
  const both=await Promise.all([post(finish(b,'out_ship','PK2')),post(finish(b,'out_ship','PK2'),shipper)]);
  assert.deepEqual(statuses(both),[201,409]);
  const serial=await inventory('SERIAL');
  assert.equal(serial.lines[0].on_hand,'0');
  await post({kind:'adjust',lineId:serial.lines[0].line_id,positionEvent:serial.position_event,delta:'1',reason:'found'}).expect(409);
  await ok(create(line('AGAIN','1','0002','L','SN1')));
  await post(wave('AGAIN','AGAIN')).expect(409);
});

test('competing cancellation and pick have one winner, no orphaned reservation',async()=>{
  await ok(create(line('R3','1','0090')));
  await ok(wave('WR4','R3'));
  const {task,orders:[order]}=await board('R3');
  const result=await Promise.all([post(cancel(order),planner),post(pick(task,'WR4'),picker)]);
  assert.deepEqual(statuses(result),[201,409]);
  const picked=result[1].status===201;
  assert.equal((await state('R3')).state,picked?'picked':'cancelled');
  assert.equal((await inventory('RACEBOX')).lines[0].reserved,picked?'1':'0');
  if(picked){
    for(const action of ['out_pack','out_stage','out_ship'])await ok(finish(order,action,'PK3'));
  }
});

test('merchant scans stay scoped even with matching order and barcode, variant authorization is live',async()=>{
  const product=id(),variant=id();
  await q("INSERT INTO business_products(id,business_id,name) VALUES ($1,2,'Merchant product')",[product]);
  await q("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES ($1,$2,'Standard')",[variant,product]);
  await ok({...sku(null,'0001'),variantId:variant},staff,merchant);
  await ok(create(line('A','1')),staff,merchant);
  assert.equal((await board('A',merchant)).orders[0].state,'new');
  assert.equal((await state('A')).state,'shipped');
  await post(wave('EMPTY','A'),staff,merchant).expect(409);
  await q('UPDATE business_products SET is_active=false WHERE id=$1',[product]);
  await post(create(line('BLOCK','1')),staff,merchant).expect(409);
  assert.deepEqual(await q('SELECT * FROM business_product_inventory'),[]);
});

test('exact lot policy rejects loose demand and prioritizes constrained lines',async()=>{
  await ok(create(line('FLEX','1'),line('TIGHT','1','0001','F')));
  await q("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES ($1,3,'exact_lot',false,false)",[home]);
  await post(create(line('EXACT','1'))).expect(400);
  await ok(create(line('EXACT','1','0001','E')));
  await post(wave('EMPTYLOT','EXACT')).expect(409);
  await ok(wave('PAIR','FLEX','TIGHT'));
  for(const code of ['FLEX','TIGHT'])await ok(cancel(await state(code)));
});

test('cold-chain policy also binds orders, rejects warm lanes and preserves quantities above JS safe integers',async()=>{
  await q('UPDATE warehouses SET is_cold_storage=true WHERE id=1');
  await q(`INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick,min_c,max_c,minimum_days)
    VALUES ($1,4,'FIFO',true,false,2,6,5)`,[home]);
  const zone=(await service.configurationSnapshot(db,actor,home)).zones[0].id;
  for(const [code,bucket] of [['CIN','receiving'],['COLD','stock'],['COUT','staging']])
    await ok({...loc(zone,code,bucket),coldChain:true,minC:'0',maxC:'8'});
  const cold=Object.fromEntries((await service.configurationSnapshot(db,actor,home)).bins.map(b=>[b.code,b.id]));
  await ok(create(line('AMBIENT','1','0001','F')));
  await post(wave('C1','AMBIENT')).expect(409);
  const amount='9007199254740993';
  await ok({kind:'receive',reference:'C1',lpn:'C1',container:'pallet',policyVersion:'4',toBin:cold.CIN,temperatureC:'3',
    lines:[{skuId:items.BULK,quantity:amount,uom:'EA',lot:'CHILL',expiry:'2099-02-04',serial:null}]});
  const box=await inventory('C1');
  await ok({kind:'putaway',lpnId:box.id,positionEvent:box.position_event,fromBin:cold.CIN,
    toBin:cold.COLD,reason:'passed',temperatureC:'3'});
  await ok(create(line('COLD1',amount)));
  await ok(wave('C1','COLD1'));
  const {task,orders:[order]}=await board('COLD1');
  assert.equal(task.units,amount);
  const scan=pick(task,'C1');
  await post(scan).expect(409);
  await post({...scan,temperatureC:'6.1'}).expect(409);
  await ok({...scan,temperatureC:'4.5'});
  await ok({...finish(order,'out_pack','CHILL1'),temperatureC:'5'});
  const stage={...finish(order,'out_stage','CHILL1'),temperatureC:'4'};
  await post(stage).expect(409);
  await ok({...stage,lane:'Z|A|R|1|COUT'});
  const ship={...finish(order,'out_ship','CHILL1'),temperatureC:'4',lane:'Z|A|R|1|COUT'};
  await q('UPDATE warehouses SET is_cold_storage=false WHERE id=1');
  await post(ship).expect(409);
  assert.equal((await inventory('C1')).lines[0].reserved,amount);
  await q('UPDATE warehouses SET is_cold_storage=true WHERE id=1');
  await ok(ship);
  assert.equal((await inventory('C1')).lines[0].on_hand,'0');
});

test('ledger replay equals every balance, each committed movement has one scoped event, immutable history',async()=>{
  assert.deepEqual(await q(`SELECT b.line_id FROM wms_line_balances b JOIN
    (SELECT line_id,sum(book_delta) book,sum(reserve_delta) held FROM wms_inventory_ledger GROUP BY line_id) e USING(line_id)
    WHERE b.on_hand<>e.book OR b.reserved<>e.held OR b.reserved<>0 OR b.picked<>0 OR b.at_bin<>b.on_hand
      OR b.available<0 OR b.on_hand<0 OR b.available>b.on_hand`),[]);
  assert.deepEqual(await q(`SELECT m.id FROM wms_movements m JOIN wms_custodies c ON c.id=m.custody_id
    LEFT JOIN wms_outbox e ON e.event_id=m.id AND e.custody_id=c.id AND e.tenant_id=c.tenant_id
      AND e.client_id=c.client_id AND e.warehouse_id=c.warehouse_id
      AND e.event_type='wms.inventory.'||m.kind||'.v1' AND e.schema_version=1
    WHERE e.event_id IS NULL`),[]);
  assert.deepEqual(await q(`SELECT t.id FROM wms_pick_tasks t LEFT JOIN wms_movements m ON m.task_id=t.id
    GROUP BY t.id HAVING count(*) FILTER (WHERE m.kind='reserve')<>1 OR count(*) FILTER(WHERE m.kind='unreserve')<>1
    OR count(*) FILTER(WHERE m.kind='ship')<>count(*) FILTER(WHERE m.kind='pick')`),[]);
  for(const tbl of ['wms_out_orders','wms_out_lines','wms_out_steps','wms_pick_tasks','wms_waves']){
    await assert.rejects(q('DELETE FROM '+tbl+' WHERE false'),/immutable|append.only/i);
  }
});
