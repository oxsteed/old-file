'use strict';
// This fixture runs only in the socket-only PostgreSQL test cluster owned by
// test-wms-foundation.sh. It never provisions a production database role.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const role='wms_runtime_fixture';
const readTables=Object.freeze([
  'wms_tenants','wms_clients','wms_custodies','wms_assignments','wms_policies','wms_zones','wms_bins',
  'wms_items','wms_uoms','wms_skus','wms_operations','wms_lpns','wms_receipt_lines','wms_movements',
  'wms_outbox','wms_asns','wms_asn_lines','wms_reconciliations','wms_counts','wms_observations','wms_count_cancellations',
  'wms_custody_items','wms_lpn_positions','wms_line_balances','wms_inventory_ledger','wms_asn_status','wms_count_status',
]);
const appendTables=Object.freeze([
  'wms_policies','wms_zones','wms_bins','wms_items','wms_uoms','wms_skus','wms_operations',
  'wms_lpns','wms_receipt_lines','wms_movements','wms_asns','wms_asn_lines','wms_reconciliations',
  'wms_counts','wms_observations','wms_count_cancellations',
]);
module.exports=({q,id,db,service,actor,isolated,other,staff,unassigned,variantId,profile,line,receipt,bin,zone})=>{
  test('restricted runtime role executes real custody commands without rights to rewrite users, assignments, ledger or outbox', {timeout:30000},async()=>{
    assert.ok(process.env.NODE_ENV==='test'&&/^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/.test(process.env.WMS_TEST_SOCKET));
    await q(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
      ALTER TABLE users ADD COLUMN private_fixture text;
      GRANT USAGE ON SCHEMA public TO ${role};
      GRANT SELECT ON ${readTables.join(',')} TO ${role};
      GRANT INSERT ON ${appendTables.join(',')} TO ${role};
      GRANT SELECT(id,country,deleted_at,is_active) ON users TO ${role};
      GRANT SELECT(id,business_name,is_active,deleted_at) ON businesses TO ${role};
      GRANT SELECT(id,code,name,country,is_active,is_cold_storage) ON warehouses TO ${role};
      GRANT SELECT(id,business_id,name,is_active,deleted_at) ON business_products TO ${role};
      GRANT SELECT(id,product_id,variant_name) ON business_product_variants TO ${role};
      GRANT EXECUTE ON FUNCTION wms_lock_scope(uuid,text,uuid),wms_lock_variant(integer,uuid) TO ${role};`);
    // The app doesn't own its tables and has no sequence write/rewind rights.
    const seq=(await q("SELECT pg_get_serial_sequence('wms_movements','seq') AS seq"))[0].seq;
    assert.match(seq,/^public\.[A-Za-z0-9_]+$/);
    await q(`GRANT USAGE ON SEQUENCE ${seq} TO ${role}`);
    const funcs=await q(`SELECT proname,prosecdef,proconfig,has_function_privilege($1,oid,'EXECUTE') can_execute
      FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN
      ('wms_lock_scope','wms_lock_variant','wms_check_cold_bin','wms_verify_variant','wms_validate_line','wms_guard_movement','wms_check_floor','wms_enqueue')`,[role]);
    assert.equal(funcs.length,8);
    for(const f of funcs){
      assert.equal(f.prosecdef,true);
      assert.match(f.proconfig.join(','),/search_path=pg_catalog, public, pg_temp/);
      assert.equal(f.can_execute,['wms_lock_scope','wms_lock_variant'].includes(f.proname));
    }
    assert.equal((await q("SELECT has_schema_privilege($1,'public','CREATE') AS allowed",[role]))[0].allowed,false);
    const acquire=async()=>{
      const c=await db.connect();
      try{
        await c.query(`SET ROLE ${role}; SET search_path TO pg_catalog,public,pg_temp`);
        return {query:c.query.bind(c),release:()=>c.release(true)};
      }catch(e){c.release(true);throw e;}
    };
    const restricted={connect:acquire,query:async(sql,args)=>{
      const client=await acquire();
      try{return await client.query(sql,args);}finally{client.release();}
    }};
    const scopedActor={...actor,userId:other};
    const scopes=await service.list(restricted,scopedActor);
    assert.ok(scopes.some(s=>s.id===isolated));
    assert.ok(!(await service.list(restricted,{...actor,userId:unassigned})).length);
    const before=(await service.configurationSnapshot(restricted,scopedActor,isolated));
    const post=command=>service.post(restricted,scopedActor,isolated,{...command,requestId:id()});
    // Actual locked owner authorization, cold bin trigger, active variant
    // verification, receipt/putaway movement guard and automatic outbox.
    await post(zone('ROLE-TEST'));
    const z=(await service.configurationSnapshot(restricted,scopedActor,isolated)).zones.find(v=>v.code==='ROLE-TEST');
    await post(bin(z.id,'IN','receiving'));
    const receiving=(await service.configurationSnapshot(restricted,scopedActor,isolated)).bins.find(v=>v.zone_id===z.id);
    const product=(await q('SELECT product_id FROM business_product_variants WHERE id=$1',[variantId]))[0].product_id;
    const v=id();
    await q("INSERT INTO business_product_variants(id,product_id,variant_name,sku) VALUES($1,$2,'Role test','SYNTHETIC-ROLE')",[v,product]);
    await post(profile({variantId:v,barcode:'ROLE-ITEM'}));
    const registered=(await service.configurationSnapshot(restricted,scopedActor,isolated)).skus.find(s=>s.variant_id===v);
    assert.match(registered.sku,/^V-[0-9A-F-]{36}$/);
    const received=await post(receipt({reference:'ROLE-RCV',lpn:'ROLE-LPN',toBin:receiving.id,
      lines:[line({skuId:registered.id,quantity:'3',uom:'EA'})]}));
    const current=await service.scanContainer(restricted,scopedActor,isolated,{code:'ROLE-LPN',bucket:'receiving'});
    assert.equal(current.container.lines[0].on_hand,'3');
    const moved=await post({kind:'putaway',lpnId:current.container.id,positionEvent:current.container.position_event,
      fromBin:current.container.bin.id,toBin:current.route.stock[0],reason:'passed'});
    assert.equal((await service.scanContainer(restricted,scopedActor,isolated,{code:'ROLE-LPN',bucket:null})).container.lines[0].available,'3');
    assert.equal((await q('SELECT count(*)::int AS n FROM wms_outbox WHERE event_id=ANY($1::uuid[])',[[received.operationId,moved.operationId]]))[0].n,2);
    assert.equal((await service.configurationSnapshot(restricted,scopedActor,isolated)).balances.length,before.balances.length+1);
    // A separate provisioner assigns the reviewer/configurator. The runtime
    // role can exercise those existing grants but cannot manufacture them.
    await q('INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,true)',[isolated,staff]);
    const reviewer={...actor,userId:staff};
    const review=command=>service.post(restricted,reviewer,isolated,{...command,requestId:id()});
    const stock=await service.scanContainer(restricted,scopedActor,isolated,{code:'ROLE-LPN',bucket:null});
    await post({kind:'hold',lpnId:stock.container.id,positionEvent:stock.container.position_event,
      fromBin:stock.container.bin.id,toBin:stock.route.quarantine[0],reason:'review'});
    const quarantined=await service.scanContainer(restricted,scopedActor,isolated,{code:'ROLE-LPN',bucket:null});
    const release={kind:'release',lpnId:quarantined.container.id,positionEvent:quarantined.container.position_event,
      fromBin:quarantined.container.bin.id,toBin:quarantined.route.receiving[0]};
    await assert.rejects(post(release),{status:403});
    await review(release);
    const returned=await service.scanContainer(restricted,scopedActor,isolated,{code:'ROLE-LPN',bucket:'receiving'});
    await post({kind:'putaway',lpnId:returned.container.id,positionEvent:returned.container.position_event,
      fromBin:returned.container.bin.id,toBin:returned.route.stock[0],reason:'passed'});
    const countable=await service.scanContainer(restricted,scopedActor,isolated,{code:'ROLE-LPN',bucket:null});
    const count=await post({kind:'count',lineId:countable.container.lines[0].line_id,positionEvent:countable.container.position_event});
    const observation=await post({kind:'observe',countId:count.operationId,observed:'4'});
    await assert.rejects(post({kind:'adjust',countId:count.operationId,observationId:observation.operationId}),{status:403});
    await review({kind:'adjust',countId:count.operationId,observationId:observation.operationId});
    assert.equal((await service.scanContainer(restricted,scopedActor,isolated,{code:'ROLE-LPN',bucket:null})).container.lines[0].on_hand,'4');
    const asn=(await post({kind:'asn',code:'ROLE-ASN',lines:[{skuId:registered.id,expected:'1',extra:'0',lot:'LT1',expiry:'2099-08-31'}]})).operationId;
    const asnReceipt=await post(receipt({reference:'ROLE-ASN-RCV',lpn:'ROLE-ASN-LPN',toBin:receiving.id,asnId:asn,
      lines:[line({skuId:registered.id,quantity:'1',uom:'EA'})]}));
    await review({kind:'reconcile',asnId:asn,lastReceipt:asnReceipt.operationId,outcome:'exact'});
    assert.equal((await service.configurationSnapshot(restricted,reviewer,isolated)).asns.find(a=>a.id===asn).outcome,'exact');
    const policy={kind:'policy',version:'1',directed:false,stockZone:null,requireLot:false,minimumDays:null,coldChain:false,fastPick:false};
    await assert.rejects(post(policy),{status:403});
    await review(policy);
    assert.equal((await service.configurationSnapshot(restricted,reviewer,isolated)).scope.policy_version,2);

    for(const sql of [
      'UPDATE wms_assignments SET can_review=true WHERE false',
      'INSERT INTO wms_assignments DEFAULT VALUES',
      'DELETE FROM wms_assignments WHERE false',
      'UPDATE wms_custodies SET active=false WHERE false',
      'UPDATE users SET country=country WHERE false',
      'SELECT private_fixture FROM users',
      'UPDATE business_products SET name=name WHERE false',
      'UPDATE wms_movements SET reason=reason WHERE false',
      'INSERT INTO wms_outbox DEFAULT VALUES',
      'DELETE FROM wms_outbox WHERE false',
      'TRUNCATE wms_movements',
    ]) await assert.rejects(restricted.query(sql),{code:'42501'});
    await assert.rejects(service.post(restricted,{...actor,userId:unassigned},isolated,{...zone('NO'),requestId:id()}),{status:404});
    assert.equal((await restricted.query('SELECT wms_lock_scope($1,$2,$3) allowed',[unassigned,'HT',isolated])).rows[0].allowed,false);
    // Qualified security-definer path is not shadowed by a same-name temporary
    // table: the app role cannot confer access by spoofing an assignment.
    const c=await acquire();
    try{
      await c.query('CREATE TEMP TABLE wms_assignments(custody_id uuid,user_id uuid)');
      await c.query('INSERT INTO pg_temp.wms_assignments VALUES($1,$2)',[isolated,unassigned]);
      assert.equal((await c.query('SELECT wms_lock_scope($1,$2,$3) allowed',[unassigned,'HT',isolated])).rows[0].allowed,false);
    }finally{c.release();}
  });
};
module.exports.fixtureTables={readTables,appendTables};
