'use strict';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: id } = require('node:crypto');
const { Pool } = require('pg');
const { reserveCapacity, transitionReservation } = require('../staging/wms/capacityReservationRepository');

const socket = process.env.WMS_CAPACITY_TEST_SOCKET;
assert.match(socket || '', /^\/tmp\/oxsteed-wms-capacity\.[a-zA-Z0-9]+$/);
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 4 });
const tenant = id();
const facility = 1;
const operator=id(),owner=id(),owner2=id(),custody=id(),custody2=id(),clientId=id(),client2=id();
const foreignTenant = id();
const resourceId = id();
const draft1=id(),draft2=id(),drafter=id(),approver=id();
let anchor;
const now=Date.now();
const slotTime = days => new Date(now+7*86400000+days*86400000).toISOString();
const [slot1,slot2,slot3]=[0,1,2].map(slotTime);
const base = (overrides = {}) => {const r={
  reservationId: id(), idempotencyKey: `capacity-${id()}`, tenantId: tenant, warehouseId: facility,
  custodyId:custody,clientId,actorId:owner,country:'HT',rateDraftId:draft1,resourceId, resourceKind: 'pallet', units: '1', startsAt: slot1,
  endsAt: slot2, currency: 'HTG', pricingVersion: 1,
  holdSeconds: 60, ...overrides,
}; r.priceMinor=overrides.priceMinor??String(Number(r.units)*13000*(Date.parse(r.endsAt)-Date.parse(r.startsAt))/86400000);return r;};

const op={actorMode:'operator',actorId:operator,country:'HT',custodyId:custody,clientId};
const other={custodyId:custody2,clientId:client2,actorId:owner2,rateDraftId:draft2};
before(async () => {
  await pool.query("INSERT INTO users(id,country) VALUES ($1,'HT'),($2,'HT'),($3,'HT')",[operator,owner,owner2]);
  await pool.query("INSERT INTO businesses(id,user_id,business_name) VALUES (1,$1,'Operator'),(2,$2,'Merchant A'),(3,$3,'Merchant B')",[operator,owner,owner2]);
  await pool.query("INSERT INTO warehouses(id,code,name,country) VALUES (1,'HT1','Hub','HT')");
  await pool.query("INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1)",[tenant]);
  await pool.query("INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES ($1,$3,'merchant',2),($2,$3,'merchant',3)",[clientId,client2,tenant]);
  await pool.query("INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES ($1,$2,$3,1),($4,$2,$5,1)",[custody,tenant,clientId,custody2,client2]);
  await pool.query("INSERT INTO wms_assignments(custody_id,user_id,can_adjust,can_review,can_configure) VALUES ($1,$2,false,false,true),($3,$2,false,false,true)",[custody,operator,custody2]);
  await pool.query("INSERT INTO wms_portal_grants(custody_id,user_id,can_request,can_read_charges) VALUES ($1,$2,true,true),($3,$4,true,true)",[custody,owner,custody2,owner2]);
  await pool.query(`
    INSERT INTO wms_capacity_resources
      (id, tenant_id, warehouse_id, kind, total_units)
    VALUES ($1,$2,$3,'pallet',1)`, [resourceId, tenant, facility]);
  await pool.query("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve,can_cancel) VALUES ($1,$2,$3,$4,1,true,true,true),($1,$2,$5,$6,1,true,true,true)",[resourceId,tenant,clientId,custody,client2,custody2]);
  await pool.query("INSERT INTO wms_capacity_operator_grants(custody_id,user_id,can_confirm,can_occupy,can_cancel,can_release,can_expire) VALUES ($1,$2,true,true,true,true,true)",[custody,operator]);
  await pool.query("INSERT INTO users(id,country,role,totp_enabled) VALUES ($1,'HT','super_admin',true),($2,'HT','super_admin',true)",[drafter,approver]);
  anchor=(await pool.query("INSERT INTO pricing_rules(channel,status,version,country,currency,effective_from) VALUES ('logistics','active',1,'HT','HTG','2020-01-01') RETURNING id")).rows[0].id;
  const from=new Date(now+2*86400000).toISOString().slice(0,10),until=new Date(now+30*86400000).toISOString().slice(0,10);
  for(const [site,draft] of [[custody,draft1],[custody2,draft2]]){
    await pool.query("INSERT INTO wms_rate_reviewers(custody_id,user_id,can_draft,can_approve) VALUES ($1,$2,true,false),($1,$3,false,true)",[site,drafter,approver]);
    await pool.query("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day) VALUES ($1,$2,$3,$4,'HT','HTG',2,$5,$6,0,0,0,0,0,0)",[draft,site,id(),drafter,from,until]);
    await pool.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES ($1,$2,$3,$4,13000,86400)",[draft,site,resourceId,drafter]);
    await pool.query("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version) VALUES ($1,$2,1,$3,$4,$5,1,1)",[draft,site,id(),approver,anchor]);
  }
});

beforeEach(async () => {
  await pool.query('TRUNCATE wms_capacity_reservations');
});

after(async () => pool.end());

test('two independent connections cannot reserve the last unit concurrently', async () => {
  const locker = await pool.connect();
  await locker.query('BEGIN');
  await locker.query('SELECT id FROM wms_capacity_resources WHERE id=$1 FOR UPDATE', [resourceId]);
  let settled = false;
  const waiting = reserveCapacity(pool, base()).then(row => { settled = true; return row; });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(settled, false, 'adapter must wait behind the resource row lock');
  await locker.query('COMMIT');
  locker.release();
  const first = await waiting;
  assert.equal(first.status, 'held');

  await assert.rejects(reserveCapacity(pool, base(other)), error => error.code === 'wms_capacity_unavailable');
});

test('same idempotency key replays exactly, but a changed fingerprint conflicts', async () => {
  const input = base();
  const first = await reserveCapacity(pool, input);
  const replay = await reserveCapacity(pool, input);
  assert.equal(replay.id, first.id);
  assert.equal(replay.replayed, true);
  await assert.rejects(reserveCapacity(pool, { ...input, priceMinor: '14000' }),
    error => error.code === 'wms_idempotency_conflict');
});

test('tenant and warehouse scope are fail-closed and bad pricing rolls back', async () => {
  await assert.rejects(reserveCapacity(pool, base({ tenantId: foreignTenant })),
    error => error.code === 'wms_capacity_scope' && error.status === 404);
  const bad = base({ pricingVersion: 8 });
  await assert.rejects(reserveCapacity(pool, bad), error => error.code === 'wms_pricing_changed');
  const { rows } = await pool.query('SELECT count(*)::int AS count FROM wms_capacity_reservations WHERE id=$1', [bad.reservationId]);
  assert.equal(rows[0].count, 0, 'failed pricing attempt must leave no reservation row');
});

test('expiry and guarded lifecycle transitions are persisted atomically', async () => {
  const input = base();
  const held = await reserveCapacity(pool, input);
  await pool.query(`UPDATE wms_capacity_reservations
      SET created_at=clock_timestamp() - interval '2 seconds',
          expires_at=clock_timestamp() - interval '1 second'
    WHERE id=$1`, [held.id]);
  const expired = await transitionReservation(pool, { ...op,
    reservationId: held.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'expire',
  });
  assert.equal(expired.status, 'expired');
  const replay = await transitionReservation(pool, { ...op,
    reservationId: held.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'expire',
  });
  assert.equal(replay.replayed, true);
  await assert.rejects(transitionReservation(pool, { ...op,
    reservationId: held.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'occupy',
  }), error => error.code === 'wms_state');
});

test('confirmed and occupied rows can be released, but cancellation is guarded', async () => {
  const held = await reserveCapacity(pool, base());
  const confirmed = await transitionReservation(pool, { ...op,
    reservationId: held.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'confirm',
  });
  assert.equal(confirmed.status, 'confirmed');
  const occupied = await transitionReservation(pool, { ...op,
    reservationId: held.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'occupy',
  });
  assert.equal(occupied.status, 'occupied');
  const released = await transitionReservation(pool, { ...op,
    reservationId: held.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'release',
  });
  assert.equal(released.status, 'released');
  await assert.rejects(transitionReservation(pool, { ...op,
    reservationId: held.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'cancel',
  }), error => error.code === 'wms_state');

  const cancellable = await reserveCapacity(pool, base());
  const cancelled = await transitionReservation(pool, { ...op,
    reservationId: cancellable.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'cancel',
    reason: 'customer_request',
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.cancellationReason, 'customer_request');
  assert.equal((await transitionReservation(pool, { ...op,
    reservationId: cancellable.id, tenantId: tenant, warehouseId: facility, resourceId, action: 'cancel',
  })).replayed, true);
});

test('disjoint reservations spanning a larger request count at their maximum simultaneous use',async()=>{
  await pool.query('UPDATE wms_capacity_resources SET total_units=3 WHERE id=$1',[resourceId]);
  try{
    await reserveCapacity(pool,base());
    await reserveCapacity(pool,base({startsAt:slot2,endsAt:slot3}));
    const out=await reserveCapacity(pool,base({startsAt:slot1,endsAt:slot3,units:'2'}));
    assert.equal(out.status,'held');
    await assert.rejects(reserveCapacity(pool,base()),{code:'wms_capacity_unavailable'});
  }finally{
    await pool.query('UPDATE wms_capacity_resources SET total_units=1 WHERE id=$1',[resourceId]);
  }
});

test('expired replay returns expired and a caller clock cannot resurrect a hold',async()=>{
  const input=base();
  const held=await reserveCapacity(pool,input);
  await pool.query(`UPDATE wms_capacity_reservations SET created_at=clock_timestamp()-interval '2 seconds',
      expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`,[held.id]);
  await assert.rejects(transitionReservation(pool,{...op,reservationId:held.id,tenantId:tenant,warehouseId:facility,resourceId,
    action:'confirm',at:'2026-01-01T00:00:00.000Z'}),{code:'wms_client_clock'});
  assert.equal((await reserveCapacity(pool,input)).status,'expired');
  assert.equal((await reserveCapacity(pool,base())).status,'held');
});

test('merchant, custody, client, warehouse and explicit entitlement are all required',async()=>{
  const denied={code:'wms_capacity_scope',status:404};
  await assert.rejects(reserveCapacity(pool,base({actorId:owner2})),denied);
  await assert.rejects(reserveCapacity(pool,base({clientId:client2})),denied);
  await assert.rejects(reserveCapacity(pool,base({warehouseId:2})),denied);
  await assert.rejects(reserveCapacity(pool,base({custodyId:custody2})),denied);
  await pool.query('UPDATE wms_capacity_entitlements SET active=false WHERE custody_id=$1',[custody]);
  try{ await assert.rejects(reserveCapacity(pool,base()),denied); }
  finally{ await pool.query('UPDATE wms_capacity_entitlements SET active=true WHERE custody_id=$1',[custody]); }
  assert.equal((await pool.query('SELECT count(*)::int n FROM wms_capacity_reservations')).rows[0].n,0);
});
test('merchant cannot confirm, and operator needs explicit per-custody grant',async()=>{
  const held=await reserveCapacity(pool,base());
  const tr={...op,reservationId:held.id,tenantId:tenant,warehouseId:facility,resourceId,action:'confirm'};
  await assert.rejects(transitionReservation(pool,{...tr,actorMode:'merchant',actorId:owner}),{code:'wms_capacity_permission'});
  await pool.query('UPDATE wms_capacity_operator_grants SET can_confirm=false WHERE custody_id=$1',[custody]);
  try{await assert.rejects(transitionReservation(pool,tr),{code:'wms_capacity_permission'});}
  finally{await pool.query('UPDATE wms_capacity_operator_grants SET can_confirm=true WHERE custody_id=$1',[custody]);}
  await assert.rejects(transitionReservation(pool,{...tr,custodyId:custody2,clientId:client2}),{code:'wms_capacity_permission'});
  assert.equal((await transitionReservation(pool,tr)).status,'confirmed');
  assert.equal((await transitionReservation(pool,{...tr,actorMode:'merchant',actorId:owner,action:'cancel',reason:'customer_request'})).status,'cancelled');
});
test('same retry key is isolated by custody and never persists in plaintext',async()=>{
  const key='capacity-'+id();
  await pool.query('UPDATE wms_capacity_resources SET total_units=2 WHERE id=$1',[resourceId]);
  try{
    const one=await reserveCapacity(pool,base({idempotencyKey:key}));
    const two=await reserveCapacity(pool,base({...other,idempotencyKey:key}));
    assert.notEqual(one.id,two.id);
    assert.equal((await reserveCapacity(pool,base({...other,idempotencyKey:key}))).id,two.id);
    const rows=(await pool.query('SELECT request_digest FROM wms_capacity_reservations')).rows;
    assert.equal(rows.length,2);
    assert.notEqual(rows[0].request_digest,rows[1].request_digest);
    assert.ok(rows.every(r=>/^[a-f0-9]{64}$/.test(r.request_digest)));
  }finally{await pool.query('UPDATE wms_capacity_resources SET total_units=1 WHERE id=$1',[resourceId]);}
});

test('cancellation reason is bounded and conflicting retries do not change history',async()=>{
  const held=await reserveCapacity(pool,base());
  const cmd={...op,reservationId:held.id,tenantId:tenant,warehouseId:facility,resourceId,action:'cancel'};
  await assert.rejects(transitionReservation(pool,{...cmd,reason:'arbitrary private text'}),{code:'wms_reason'});
  const cancelled=await transitionReservation(pool,{...cmd,reason:'customer_request'});
  assert.equal(cancelled.cancellationReason,'customer_request');
  await assert.rejects(transitionReservation(pool,{...cmd,reason:'capacity_error'}),{code:'wms_idempotency_conflict'});
  assert.equal((await transitionReservation(pool,cmd)).cancellationReason,'customer_request');
});

test('capacity terms extend approved WMS rate cards, without borrowing a logistics fee',async()=>{
  const {readApprovedCapacityTerms}=require('../staging/wms/capacityRateTerms');
  const draft=id();
  const slot={custodyId:custody,resourceId,country:'HT',currency:'HTG',startsAt:slotTime(40),endsAt:slotTime(41),units:'2'};
  const denied={code:'wms_capacity_pricing_unavailable'};
  await assert.rejects(readApprovedCapacityTerms(pool,slot),denied);
  const from=new Date(now+35*86400000).toISOString().slice(0,10),until=new Date(now+60*86400000).toISOString().slice(0,10);
  await pool.query("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day) VALUES ($1,$2,$3,$4,'HT','HTG',2,$5,$6,0,0,0,0,0,0)",[draft,custody,id(),drafter,from,until]);
  await assert.rejects(pool.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES ($1,$2,$3,$4,6500,86400)",[draft,custody,resourceId,approver]),{code:'23514'});
  await pool.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES ($1,$2,$3,$4,6500,86400)",[draft,custody,resourceId,drafter]);
  await assert.rejects(readApprovedCapacityTerms(pool,slot),denied);
  await pool.query("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version) VALUES ($1,$2,2,$3,$4,$5,1,1)",[draft,custody,id(),approver,anchor]);
  const quote=await readApprovedCapacityTerms(pool,slot);
  assert.deepEqual(quote,{rateDraftId:draft,pricingVersion:2,currency:'HTG',unitMinor:'6500',periodSeconds:86400,periodCount:'1',units:'2',priceMinor:'13000',pricingRuleId:String(anchor),pricingRuleVersion:1});
  await assert.rejects(readApprovedCapacityTerms(pool,{...slot,custodyId:custody2}),denied);
  await assert.rejects(readApprovedCapacityTerms(pool,{...slot,currency:'USD'}),denied);
  await assert.rejects(readApprovedCapacityTerms(pool,{...slot,endsAt:new Date(Date.parse(slot.endsAt)+1000).toISOString()}),{code:'wms_capacity_period'});
  await assert.rejects(pool.query("UPDATE wms_capacity_rate_terms SET unit_minor=1 WHERE draft_id=$1",[draft]),{code:'55000'});
  const another=id();
  await pool.query("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES ($1,$2,1,'workstation',1)",[another,tenant]);
  await pool.query("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve) VALUES ($1,$2,$3,$4,1,true,true)",[another,tenant,clientId,custody]);
  await assert.rejects(pool.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES ($1,$2,$3,$4,6500,86400)",[draft,custody,another,drafter]),{code:'23514'});
});

test('reservation uses approved total and persists exact rate identity, rejects forged snapshot',async()=>{
  await assert.rejects(reserveCapacity(pool,base({rateDraftId:draft2})),{code:'wms_pricing_changed'});
  await assert.rejects(reserveCapacity(pool,base({priceMinor:'1'})),{code:'wms_pricing_changed'});
  const held=await reserveCapacity(pool,base());
  assert.equal(held.rateDraftId,draft1);
  assert.equal(held.priceMinor,'13000');
  await assert.rejects(pool.query('UPDATE wms_capacity_reservations SET price_minor=1 WHERE id=$1',[held.id]),{code:'55000'});
  await assert.rejects(pool.query(`INSERT INTO wms_capacity_reservations
    (id,tenant_id,warehouse_id,resource_id,custody_id,client_id,actor_id,rate_draft_id,resource_kind,
     request_digest,units,starts_at,ends_at,currency,price_minor,pricing_version,status,expires_at)
    SELECT $1,tenant_id,warehouse_id,resource_id,custody_id,client_id,actor_id,rate_draft_id,resource_kind,
     repeat('a',64),units,starts_at,ends_at,currency,1,pricing_version,'held',expires_at
    FROM wms_capacity_reservations WHERE id=$2`,[id(),held.id]),{code:'23514'});
  await assert.rejects(reserveCapacity(pool,base({startsAt:slotTime(90),endsAt:slotTime(91)})),{code:'wms_capacity_pricing_unavailable'});
  const check=await pool.query('SELECT count(*)::int n FROM wms_capacity_reservations');
  assert.equal(check.rows[0].n,1);
});
