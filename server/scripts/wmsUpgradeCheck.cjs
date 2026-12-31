'use strict';
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');

// Invoked inside the synthetic socket harness. A second schema gives the
// upgrade case its own populated Phase 1 objects and upstream fixtures.
module.exports=async function check({db,service,id}) {
  const client=await db.connect();
  const query=client.query.bind(client);
  const apply=file=>query(readFileSync(join(__dirname,'../staging/wms',file),'utf8'));
  const pool={connect:async()=>({query,release(){}})};
  const userId=id(),tenant=id(),owner=id(),custody=id(),zone=id(),dock=id(),item=id(),sku=id();
  const operation=id(),lpn=id(),country='HT';
  // The property order and types below are the Phase 1 canonical command.
  const legacy={kind:'receive',requestId:id(),reference:'OLD-1',lpn:'PRIOR',container:'carton',
    toBin:dock,policyVersion:1,lines:[{skuId:sku,quantity:'7',uom:'EA',lot:null,serial:null,expiry:null}]};
  const fingerprint=createHash('sha256').update(JSON.stringify(legacy)).digest();
  try {
    await query('CREATE SCHEMA before_floor; SET search_path TO before_floor');
    await apply('synthetic-base.sql');
    await apply('physical-custody.sql');
    await query('BEGIN');
    await query("INSERT INTO users(id,country) VALUES ($1,'HT')",[userId]);
    await query("INSERT INTO businesses(id,business_name) VALUES (1,'Demo')");
    await query("INSERT INTO warehouses(id,code,name,country) VALUES (1,'SITE','Demo','HT')");
    await query('INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1)',[tenant]);
    await query("INSERT INTO wms_clients(id,tenant_id,owner_kind) VALUES ($1,$2,'oxsteed')",[owner,tenant]);
    await query('INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES ($1,$2,$3,1)',[custody,tenant,owner]);
    await query('INSERT INTO wms_assignments VALUES ($1,$2)',[custody,userId]);
    await query(`INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick)
      VALUES ($1,1,'FIFO',false,false)`,[custody]);
    await query("INSERT INTO wms_zones VALUES ($1,$2,'Z')",[zone,custody]);
    await query(`INSERT INTO wms_bins VALUES ($1,1,$2,$3,'Z','A','R','1','IN','receiving',false,false)`,[dock,custody,zone]);
    await query(`INSERT INTO wms_items VALUES ($1,$2,$3,NULL,'KIT','0002',1,1,1,1,'EA',false,false,false)`,[item,tenant,owner]);
    await query("INSERT INTO wms_uoms VALUES ($1,$2,$3,'EA',1,1)",[tenant,owner,item]);
    await query('INSERT INTO wms_skus VALUES ($1,$2,$3,$4,1,$5)',[sku,custody,tenant,owner,item]);
    await query(`INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind,receipt_ref)
      VALUES ($1,$2,$3,$4,$5,'receive','OLD-1')`,[operation,custody,userId,legacy.requestId,fingerprint]);
    await query(`INSERT INTO wms_lpns(id,custody_id,policy_version,receipt_id,code,container)
      VALUES ($1,$2,1,$3,'PRIOR','carton')`,[lpn,custody,operation]);
    await query(`INSERT INTO wms_receipt_lines(custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,
      sku_id,uom,entered_quantity,book_delta) VALUES ($1,$2,$3,1,$4,$5,$6,'EA','7',7)`,[custody,tenant,owner,lpn,operation,sku]);
    await query(`INSERT INTO wms_movements(id,custody_id,lpn_id,kind,destination_bin,reason)
      VALUES ($1,$2,$3,'receive',$4,'inbound')`,[operation,custody,lpn,dock]);
    await query('COMMIT');
    const before=(await query('SELECT * FROM wms_outbox')).rows;
    await apply('floor-flows.sql');
    const replay=await service.post(pool,{userId,country},custody,{...legacy,policyVersion:'1'});
    assert.deepEqual(replay,{operationId:operation,replay:true});
    const state=await service.configurationSnapshot(pool,{userId,country},custody);
    assert.equal(state.balances.length,1);
    assert.equal(state.balances[0].on_hand,'7');
    assert.equal(state.balances[0].bin_id,dock);
    assert.equal(state.scope.can_review,false);
    assert.equal(state.scope.can_adjust,false);
    assert.equal(state.scope.can_configure,false);
    assert.deepEqual((await query('SELECT * FROM wms_outbox')).rows,before);
  } finally {
    client.release(true);
  }
};
