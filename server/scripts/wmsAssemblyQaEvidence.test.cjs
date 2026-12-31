'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const setup = require('./wmsClientChecks.cjs');
const floor = require('../services/warehouseCustodyService');
const { readCanonicalStockEvidence, assessAssemblyHandoff } = require('../staging/wms/assemblyQaEvidence');

const socket = process.env.WMS_ASSEMBLY_TEST_SOCKET;
assert.equal(process.env.NODE_ENV, 'test');
assert.match(socket || '', /^\/tmp\/oxsteed-wms-assembly\.[a-zA-Z0-9]+$/);
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 4 });
const rolePool = user => new Pool({ host: socket, port: 5432, user, database: 'postgres', max: 2 });
const operatorPool = rolePool('proof_operator'), clientPool = rolePool('proof_client');
let fixture, actor, staff, reader, bins, skuId, trackedId, ordinary, tracked;
const snapshot = () => floor.configurationSnapshot(operatorPool, staff, fixture.site);
const post = command => floor.post(operatorPool, staff, fixture.site, { requestId: randomUUID(), ...command });
const balance = async lpn => (await snapshot()).balances.find(row => row.lpn === lpn);
const lookup = (sku = skuId, who = actor, site = fixture.site) =>
  readCanonicalStockEvidence(reader, who, { custodyId: site, skuId: sku });
const assess = (inputs, outputUnits = '1', who = actor) =>
  assessAssemblyHandoff(reader, who, { custodyId: fixture.site, inputs, outputUnits });
const countMovements = async () => (await reader.query('SELECT count(*)::int AS n FROM wms_movements')).rows[0].n;

before(async () => {
  fixture = await setup({ pool, concurrent: false });
  const { rows: [site] } = await pool.query('SELECT tenant_id, warehouse_id FROM wms_custodies WHERE id=$1', [fixture.site]);
  actor = { userId: fixture.owner, country: 'HT', businessId: 2, tenantId: site.tenant_id, warehouseId: site.warehouse_id };
  staff = { userId: fixture.operator, country: 'HT' };
  const initial = await snapshot();
  skuId = initial.skus[0].id;
  await post({ kind: 'bin', zoneId: initial.zones[0].id, code: 'QA', bucket: 'quarantine',
    aisle: 'A', rack: 'R', level: '1', coldChain: false, fastPick: false });
  bins = Object.fromEntries((await snapshot()).bins.map(bin => [bin.code, bin.id]));
  const { rows: [variant] } = await pool.query("INSERT INTO business_product_variants(id, product_id, variant_name) SELECT gen_random_uuid(), id, 'Trace' FROM business_products WHERE business_id=2 RETURNING id");
  await post({ kind: 'sku', sku: null, barcode: '0099', variantId: variant.id, baseUom: 'EA',
    lengthMm: '1', widthMm: '1', heightMm: '1', weightG: '1', trackLot: true,
    trackExpiry: true, trackSerial: true, conversions: [] });
  trackedId = (await snapshot()).skus.find(s => s.barcode === '0099').id;
  await post({ kind: 'receive', reference: 'TRACER1', lpn: 'TRACE1', container: 'pallet',
    policyVersion: '1', toBin: bins.IN, lines: [{ skuId: trackedId, quantity: '1', uom: 'EA',
      lot: 'LOT1', serial: 'SER1', expiry: '2099-08-31' }] });
  const row = await balance('TRACE1');
  await post({ kind: 'putaway', lpnId: row.lpn_id, positionEvent: row.position_event,
    fromBin: bins.IN, toBin: bins.S, reason: 'passed' });
  ordinary = { skuId, lineId: (await balance('PAL1')).line_id, units: '2' };
  tracked = { skuId: trackedId, lineId: row.line_id, units: '1' };
  reader = await pool.connect();
  await reader.query('SET default_transaction_read_only = on');
});

after(async () => {
  reader?.release(true);
  await operatorPool.end(); await clientPool.end();
  await pool.end();
});

test('merchant inventory preserves quantities without exposing staff, bins or position tokens', async () => {
  assert.equal((await reader.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on');
  const stock = await lookup();
  assert.deepEqual(stock.stockTotals, { onHand: '4', reserved: '0', picked: '0', available: '4' });
  assert.equal(stock.lines.length, 2);
  for (const line of stock.lines) {
    assert.deepEqual(Object.keys(line).sort(), ['lineId','lot','serial','expiresOn','bucket',
      'onHand','reserved','picked','available','countFrozen'].sort());
    assert.equal(Object.isFrozen(line), true);
  }
  assert.equal((await assess([ordinary], '2')).inputUnits, '2');
  await assert.rejects(assess([ordinary], '3'), { code: 'wms_yield' });
});

test('the existing limited portal role cannot perform the additional catalog and client checks', async () => {
  await reader.query('BEGIN READ ONLY');
  try {
    await reader.query('SET LOCAL ROLE wms_portal_test');
    await assert.rejects(lookup(), { code: '42501' });
  } finally {
    await reader.query('ROLLBACK');
  }
});

test('a line must belong to this owner, tenant, merchant, country, facility, custody and requested SKU', async () => {
  for (const change of [{ userId: fixture.operator }, { tenantId: randomUUID() }, { businessId: 1 },
    { warehouseId: 2 }, { country: 'US' }]) {
    const who = { ...actor, ...change };
    await assert.rejects(lookup(skuId, who), { code: 'wms_scope', status: 404 });
    await assert.rejects(assess([ordinary], '1', who), { code: 'wms_scope', status: 404 });
  }
  await assert.rejects(lookup(skuId, actor, fixture.foreign), { code: 'wms_scope' });
  await assert.rejects(assess([ordinary, { ...tracked, lineId: randomUUID() }]), { code: 'wms_scope' });
  await assert.rejects(assess([{ ...tracked, skuId }]), { code: 'wms_scope' });
});

test('mixed input lots retain SKU and serial identity without inferring yield, issuing stock or publishing', async () => {
  const before = await countMovements();
  const stock = await lookup(trackedId);
  assert.deepEqual(stock.tracking, { lot: true, serial: true, expiry: true });
  const result = await assess([ordinary, tracked]);
  assert.deepEqual(result.inputs.find(row => row.skuId === trackedId), {
    ...tracked, variantId: stock.variantId, baseUom: 'EA', lot: 'LOT1', serial: 'SER1', expiresOn: '2099-08-31',
  });
  assert.equal(result.inputUnits, null);
  assert.equal(result.yieldVerified, false);
  assert.equal(result.evidenceOnly, true);
  assert.equal(result.canConsumeInputs, false);
  assert.equal(result.publishable, false);
  assert.equal(result.qaStatus, 'not_recorded');
  assert.deepEqual(result.issues, ['workstation_entitlement_unverified', 'bom_unverified',
    'assembly_ledger_missing', 'qa_release_record_missing', 'catalog_stock_link_missing']);
  assert.equal(Object.isFrozen(result.inputs[0]), true);
  assert.deepEqual(await assess([ordinary, tracked]), result);
  assert.equal(await countMovements(), before);
  assert.deepEqual((await reader.query('SELECT * FROM business_product_inventory')).rows, []);
});

test('rejects duplicate lines, fabricated availability, invalid base units and serial overdraw', async () => {
  await assert.rejects(assess([ordinary, { ...ordinary, lineId: ordinary.lineId.toUpperCase() }]), { code: 'wms_duplicate_input' });
  await assert.rejects(assess([{ ...ordinary, available: '999' }]), { code: 'wms_invalid' });
  await assert.rejects(assess([{ ...tracked, units: '2' }]), { code: 'wms_insufficient_stock' });
  for (const value of [1, '0', '0.5', '-1', '01', '9223372036854775808']) {
    await assert.rejects(assess([{ ...ordinary, units: value }]), { code: 'wms_quantity' });
    await assert.rejects(assess([ordinary], value), { code: 'wms_quantity' });
  }
});

test('a real count freezes a previously valid selection until a matching observation', async () => {
  const row = await balance('PAL1');
  await assess([ordinary]);
  const count = await post({ kind: 'count', lineId: row.line_id, positionEvent: row.position_event });
  const frozen = await lookup();
  assert.equal(frozen.lines.find(line => line.lineId === ordinary.lineId).countFrozen, true);
  assert.equal(frozen.stockTotals.available, '2');
  await assert.rejects(assess([ordinary]), { code: 'wms_qa_not_released' });
  await post({ kind: 'observe', countId: count.operationId, observed: '2' });
  assert.equal((await assess([ordinary])).inputUnits, '2');
});

test('an active warehouse hold removes a previously selected line and the operator cannot self-release', async () => {
  const row = await balance('PAL2');
  const heldInput = { skuId, lineId: row.line_id, units: '1' };
  await assess([heldInput]);
  await post({ kind: 'hold', lpnId: row.lpn_id, positionEvent: row.position_event,
    fromBin: bins.S, toBin: bins.QA, reason: 'review' });
  assert.equal((await lookup()).stockTotals.available, '2');
  await assert.rejects(assess([ordinary, heldInput]), { code: 'wms_qa_not_released' });
  const held = await balance('PAL2');
  await assert.rejects(post({ kind: 'release', lpnId: held.lpn_id, positionEvent: held.position_event,
    fromBin: bins.QA, toBin: bins.IN }), { status: 403 });
  await assert.rejects(assess([heldInput]), { code: 'wms_qa_not_released' });
});

test('an outbound reservation removes units from fresh assembly evidence', async () => {
  await assess([ordinary]);
  await post({ kind: 'out_import', lines: [{ order: 'SYNTH1', barcode: '0008', units: '2', lot: null, serial: null }] });
  await post({ kind: 'out_wave', wave: 'W1', orders: ['SYNTH1'] });
  assert.equal((await lookup()).stockTotals.reserved, '2');
  await assert.rejects(assess([ordinary]), { code: 'wms_insufficient_stock' });
});

test('a large SKU never presents a partial total and exact selections remain usable', async () => {
  for (const code of ['BULK1', 'BULK2']) {
    await post({ kind: 'receive', reference: code, lpn: code, container: 'pallet',
      policyVersion: '1', toBin: bins.IN, lines: Array.from({ length: 50 }, (_, index) => ({
        skuId: trackedId, quantity: '1', uom: 'EA', lot: code, serial: code + '-' + index, expiry: '2099-08-31',
      })) });
  }
  await assert.rejects(lookup(trackedId), { code: 'wms_stock_scope_too_large' });
  assert.equal((await assess([tracked])).inputs[0].serial, 'SER1');
});

test('inactive catalog products invalidate previously available receipt lines', async () => {
  await assess([tracked]);
  await pool.query('UPDATE business_products SET is_active=false WHERE business_id=2');
  await assert.rejects(lookup(trackedId), { code: 'wms_scope' });
  await assert.rejects(assess([tracked]), { code: 'wms_scope' });
});

test('BOM approval uses real custody, distinct active reviewer, sealed components and required QA checks',async()=>{
  const draft=randomUUID(),cycle=randomUUID(),empty=randomUUID();
  const newDraft=(id,sku=trackedId)=>pool.query("INSERT INTO wms_assembly_bom_drafts(id,custody_id,output_sku_id,output_units_per_batch,authored_by,actor_mode,country) VALUES ($1,$2,$3,2,$4,'merchant','HT')",[id,fixture.site,sku,fixture.owner]);
  const component=(id,sku)=>pool.query("INSERT INTO wms_assembly_bom_components(draft_id,custody_id,component_sku_id,units_per_batch) VALUES ($1,$2,$3,3)",[id,fixture.site,sku]);
  const check=(id,code='finished_weight')=>pool.query("INSERT INTO wms_assembly_bom_checks(draft_id,custody_id,check_code) VALUES ($1,$2,$3)",[id,fixture.site,code]);
  const approve=(id,who=fixture.operator,version=1)=>pool.query("INSERT INTO wms_assembly_bom_approvals(draft_id,custody_id,approved_by,version) VALUES ($1,$2,$3,$4)",[id,fixture.site,who,version]);
  // The portal permission alone is not manufacturing authority.
  await assert.rejects(newDraft(draft),{code:'23514'});
  await pool.query("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_draft_bom,can_approve_bom) VALUES ($1,$2,'merchant',true,false),($1,$3,'operator',false,true)",[fixture.site,fixture.owner,fixture.operator]);
  await assert.rejects(newDraft(draft),{code:'23514'}); // prior fixture deactivated catalog
  await pool.query('UPDATE business_products SET is_active=true WHERE business_id=2');
  await newDraft(draft);
  await assert.rejects(component(draft,trackedId),{code:'23514'});
  await component(draft,skuId);
  await assert.rejects(approve(draft),{code:'23514'}); // no criteria
  await check(draft);
  await assert.rejects(approve(draft,fixture.owner),{code:'23514'});
  await assert.rejects(approve(draft,fixture.operator,2),{code:'23514'});
  await pool.query("UPDATE wms_assembly_grants SET can_approve_bom=false WHERE custody_id=$1 AND user_id=$2",[fixture.site,fixture.operator]);
  try{await assert.rejects(approve(draft),{code:'23514'});}
  finally{await pool.query("UPDATE wms_assembly_grants SET can_approve_bom=true WHERE custody_id=$1 AND user_id=$2",[fixture.site,fixture.operator]);}
  await approve(draft);
  await assert.rejects(check(draft,'new_check'),{code:'23514'});
  await assert.rejects(pool.query('UPDATE wms_assembly_bom_components SET units_per_batch=1 WHERE draft_id=$1',[draft]),{code:'55000'});
  await newDraft(empty);
  await check(empty);
  await assert.rejects(approve(empty,fixture.operator,2),{code:'23514'}); // no components
  await newDraft(cycle,skuId);
  await component(cycle,trackedId);await check(cycle);
  await assert.rejects(approve(cycle),{code:'23514'}); // indirect two-SKU cycle
  assert.equal((await pool.query('SELECT count(*)::int n FROM wms_assembly_bom_approvals')).rows[0].n,1);
  // Approval and append share the custody lock even across real connections.
  const next=randomUUID();await newDraft(next);await component(next,skuId);await check(next);
  const approving=await pool.connect();let pending;
  try{
    await approving.query('BEGIN');
    await approving.query("INSERT INTO wms_assembly_bom_approvals(draft_id,custody_id,approved_by,version) VALUES($1,$2,$3,2)",[next,fixture.site,fixture.operator]);
    let finished=false;
    pending=check(next,'late_append').then(()=>({ok:true}),error=>({error})).finally(()=>{finished=true;});
    await new Promise(r=>setTimeout(r,100));
    assert.equal(finished,false);
    await approving.query('COMMIT');
    assert.equal((await pending).error?.code,'23514');
  }finally{await approving.query('ROLLBACK').catch(()=>{}); approving.release();if(pending)await pending;}
  assert.equal((await pool.query('SELECT count(*)::int n FROM wms_assembly_bom_checks WHERE draft_id=$1',[next])).rows[0].n,1);
});

test('valid workstation commitment and approved BOM seal a proposal without issuing inventory',async()=>{
  const {prepareAssemblyPlan}=require('../staging/wms/assemblyPlanRepository');
  const {reserveCapacity,transitionReservation}=require('../staging/wms/capacityReservationRepository');
  const q=(sql,args)=>pool.query(sql,args);
  const scope=(await q('SELECT id,tenant_id,client_id,warehouse_id FROM wms_custodies WHERE id=$1',[fixture.site])).rows[0];
  const bom=(await q('SELECT a.draft_id FROM wms_assembly_bom_approvals a JOIN wms_assembly_bom_drafts d ON d.id=a.draft_id WHERE d.custody_id=$1 AND d.output_sku_id=$2 ORDER BY a.version DESC LIMIT 1',[scope.id,trackedId])).rows[0].draft_id;
  const resource=randomUUID(),rateDraft=randomUUID();
  await q("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES($1,$2,$3,'workstation',1)",[resource,scope.tenant_id,scope.warehouse_id]);
  await q("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve) VALUES($1,$2,$3,$4,$5,true,true)",[resource,scope.tenant_id,scope.client_id,scope.id,scope.warehouse_id]);
  await q("INSERT INTO wms_capacity_operator_grants(custody_id,user_id,can_confirm,can_cancel,can_occupy) VALUES($1,$2,true,true,true)",[scope.id,fixture.operator]);
  const reviewers=(await q('SELECT user_id FROM wms_rate_reviewers WHERE custody_id=$1 AND can_draft AND can_approve ORDER BY user_id',[scope.id])).rows;
  assert.equal(reviewers.length,2);
  const anchor=(await q("SELECT id,version FROM pricing_rules WHERE channel='logistics' AND country IS NULL AND currency IS NULL")).rows[0];
  const now=Date.now(),day=n=>new Date(now+n*86400000).toISOString().slice(0,10);
  await q("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day) VALUES($1,$2,$3,$4,'HT','HTG',2,$5,$6,0,0,0,0,0,0)",[rateDraft,scope.id,randomUUID(),reviewers[0].user_id,day(5),day(30)]);
  await q("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,100,86400)",[rateDraft,scope.id,resource,reviewers[0].user_id]);
  await q("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version) VALUES($1,$2,3,$3,$4,$5,$6,1)",[rateDraft,scope.id,randomUUID(),reviewers[1].user_id,anchor.id,anchor.version]);
  const held=await reserveCapacity(pool,{reservationId:randomUUID(),idempotencyKey:randomUUID(),tenantId:scope.tenant_id,
    warehouseId:scope.warehouse_id,custodyId:scope.id,clientId:scope.client_id,rateDraftId:rateDraft,actorId:fixture.owner,country:'HT',resourceId:resource,
    resourceKind:'workstation',units:'1',startsAt:day(6)+'T00:00:00.000Z',endsAt:day(7)+'T00:00:00.000Z',currency:'HTG',priceMinor:'100',pricingVersion:3});
  await post({kind:'receive',reference:'ASSEMBLY1',lpn:'ASSEMBLY1',container:'pallet',policyVersion:'1',toBin:bins.IN,
    lines:[{skuId,quantity:'6',uom:'EA',lot:null,serial:null,expiry:null}]});
  const received=await balance('ASSEMBLY1');
  await post({kind:'putaway',lpnId:received.lpn_id,positionEvent:received.position_event,fromBin:bins.IN,toBin:bins.S,reason:'passed'});
  const draft={requestId:randomUUID(),custodyId:scope.id,bomDraftId:bom,workstationReservationId:held.id,
    batchCount:'1',inputs:[{lineId:received.line_id,units:'3'}]};
  const owner={userId:fixture.owner,country:'HT'};
  await assert.rejects(prepareAssemblyPlan(clientPool,owner,draft),{code:'wms_assembly_scope'});
  await q("UPDATE wms_assembly_grants SET can_plan_batch=true WHERE custody_id=$1 AND user_id=$2 AND actor_mode='merchant'",[scope.id,fixture.owner]);
  await assert.rejects(prepareAssemblyPlan(clientPool,owner,draft),{code:'wms_assembly_changed'}); // held, not confirmed
  await transitionReservation(pool,{reservationId:held.id,tenantId:scope.tenant_id,warehouseId:scope.warehouse_id,custodyId:scope.id,
    clientId:scope.client_id,resourceId:resource,actorMode:'operator',actorId:fixture.operator,country:'HT',action:'confirm'});
  await assert.rejects(prepareAssemblyPlan(clientPool,staff,draft),{code:'wms_assembly_scope'});
  await assert.rejects(prepareAssemblyPlan(clientPool,owner,{...draft,inputs:[{lineId:received.line_id,units:'2'}]}),{code:'wms_assembly_changed'});
  assert.equal((await q('SELECT count(*)::int n FROM wms_assembly_plans')).rows[0].n,0);
  const moves=await countMovements();
  const [first,replay]=await Promise.all([prepareAssemblyPlan(clientPool,owner,draft),prepareAssemblyPlan(clientPool,owner,draft)]);
  assert.equal(first.planId,replay.planId);
  assert.deepEqual([first.replayed,replay.replayed].sort(),[false,true]);
  assert.equal(first.outputUnits,'2');assert.equal(first.stockReserved,false);assert.equal(first.canConsumeInputs,false);
  assert.equal(await countMovements(),moves);
  assert.equal((await q('SELECT available FROM wms_line_balances WHERE line_id=$1',[received.line_id])).rows[0].available,'6');
  await assert.rejects(prepareAssemblyPlan(clientPool,owner,{...draft,batchCount:'2'}),{code:'wms_idempotency_conflict'});
  await assert.rejects(q("INSERT INTO wms_assembly_plan_inputs(plan_id,custody_id,line_id,lpn_id,sku_id,position_event,units) VALUES ($1,$2,$3,$4,$5,$6,1)",[first.planId,scope.id,received.line_id,received.lpn_id,skuId,received.position_event]),{code:'23514'});
  const unsealed=randomUUID();
  await assert.rejects(q(`INSERT INTO wms_assembly_plans(id,custody_id,bom_draft_id,workstation_reservation_id,batch_count,output_units,actor_id,country,request_digest,fingerprint)
    VALUES($1,$2,$3,$4,1,2,$5,'HT',decode(repeat('aa',32),'hex'),decode(repeat('bb',32),'hex'))`,[unsealed,scope.id,bom,held.id,fixture.owner]),{code:'23503'});
  assert.equal((await q('SELECT count(*)::int n FROM wms_assembly_plan_seals')).rows[0].n,1);
});

// The one-hour occupied slot spans UTC midnight when the test starts late.
// Derive the historical card's UTC date bounds from the actual slot, not
// today's date; valid_until is a midnight boundary, not end-of-day.
function occupiedAssemblySlot(now) {
  const startsAt=new Date(now-15*60000).toISOString();
  const endsAt=new Date(now+45*60000).toISOString();
  const validFrom=new Date(Date.parse(startsAt)-86400000).toISOString().slice(0,10);
  const validUntil=new Date(Date.parse(endsAt)+86400000).toISOString().slice(0,10);
  return {startsAt,endsAt,validFrom,validUntil};
}

test('occupied assembly fixture derives approved bounds across UTC year rollover',()=>{
  assert.deepEqual(occupiedAssemblySlot(Date.parse('2026-12-31T23:50:00.000Z')),{
    startsAt:'2026-12-31T23:35:00.000Z',endsAt:'2027-01-01T00:35:00.000Z',
    validFrom:'2026-12-30',validUntil:'2027-01-02',
  });
});

test('occupied workstation and live stock are required for exact, once-only canonical component issue',async()=>{
  const {prepareAssemblyPlan}=require('../staging/wms/assemblyPlanRepository');
  const {issueAssemblyPlan}=require('../staging/wms/assemblyIssueRepository');
  const {reserveCapacity,transitionReservation}=require('../staging/wms/capacityReservationRepository');
  const q=(sql,args)=>pool.query(sql,args);
  const scope=(await q('SELECT id,tenant_id,client_id,warehouse_id FROM wms_custodies WHERE id=$1',[fixture.site])).rows[0];
  const prior=(await q('SELECT id,bom_draft_id FROM wms_assembly_plans WHERE custody_id=$1',[scope.id])).rows[0];
  await assert.rejects(issueAssemblyPlan(operatorPool,staff,{planId:prior.id,custodyId:scope.id}),{code:'wms_assembly_scope'});
  await q("UPDATE wms_assembly_grants SET can_issue_batch=true WHERE custody_id=$1 AND user_id=$2 AND actor_mode='operator'",[scope.id,fixture.operator]);
  await assert.rejects(issueAssemblyPlan(operatorPool,staff,{planId:prior.id,custodyId:scope.id}),{code:'wms_assembly_changed'});
  const resource=randomUUID(),rateDraft=randomUUID();
  await q("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES($1,$2,$3,'workstation',1)",[resource,scope.tenant_id,scope.warehouse_id]);
  await q("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve) VALUES($1,$2,$3,$4,$5,true,true)",[resource,scope.tenant_id,scope.client_id,scope.id,scope.warehouse_id]);
  const reviewers=(await q('SELECT user_id FROM wms_rate_reviewers WHERE custody_id=$1 AND can_draft AND can_approve ORDER BY user_id',[scope.id])).rows;
  const anchor=(await q("SELECT id,version FROM pricing_rules WHERE channel='logistics' AND country IS NULL AND currency IS NULL")).rows[0];
  const {startsAt,endsAt,validFrom,validUntil}=occupiedAssemblySlot(Date.now());
  // Seed a *historical already-approved* card in the disposable-only fixture.
  // The normal rate API refuses backdating, and cannot simulate yesterday's
  // approval. All booking, plan, occupancy and issue writes below are real.
  const seed=await pool.connect();
  try{
    await seed.query('BEGIN');
    await seed.query("SET LOCAL session_replication_role=replica");
    await seed.query("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day,created_at) VALUES($1,$2,$3,$4,'HT','HTG',2,$5,$6,0,0,0,0,0,0,clock_timestamp()-interval '2 days')",[rateDraft,scope.id,randomUUID(),reviewers[0].user_id,validFrom,validUntil]);
    await seed.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,300,3600)",[rateDraft,scope.id,resource,reviewers[0].user_id]);
    await seed.query("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version,approved_at) VALUES($1,$2,4,$3,$4,$5,$6,1,clock_timestamp()-interval '2 days')",[rateDraft,scope.id,randomUUID(),reviewers[1].user_id,anchor.id,anchor.version]);
    await seed.query('COMMIT');
  }catch(e){await seed.query('ROLLBACK');throw e;}finally{seed.release();}
  const request={reservationId:randomUUID(),idempotencyKey:randomUUID(),tenantId:scope.tenant_id,
    warehouseId:scope.warehouse_id,custodyId:scope.id,clientId:scope.client_id,rateDraftId:rateDraft,actorId:fixture.owner,country:'HT',resourceId:resource,
    resourceKind:'workstation',units:'1',startsAt,endsAt,currency:'HTG',priceMinor:'300',pricingVersion:4};
  // The fixture card is valid for the intended live slot, not indefinitely.
  const expiry=validUntil+'T00:00:00.000Z';
  await assert.rejects(reserveCapacity(pool,{...request,reservationId:randomUUID(),idempotencyKey:randomUUID(),
    startsAt:expiry,endsAt:new Date(Date.parse(expiry)+3600000).toISOString()}),{code:'wms_capacity_pricing_unavailable'});
  const held=await reserveCapacity(pool,request);
  const t={reservationId:held.id,tenantId:scope.tenant_id,warehouseId:scope.warehouse_id,custodyId:scope.id,
    clientId:scope.client_id,resourceId:resource,actorMode:'operator',actorId:fixture.operator,country:'HT'};
  await transitionReservation(pool,{...t,action:'confirm'});
  await transitionReservation(pool,{...t,action:'occupy'});
  const line=await balance('ASSEMBLY1');
  const payload={requestId:randomUUID(),custodyId:scope.id,bomDraftId:prior.bom_draft_id,workstationReservationId:held.id,batchCount:'1',
    inputs:[{lineId:line.line_id,units:'3'}]};
  const owner={userId:fixture.owner,country:'HT'};
  const stale=await prepareAssemblyPlan(clientPool,owner,payload);
  const initial=await snapshot();
  await post({kind:'bin',zoneId:initial.zones[0].id,code:'ASSEMBLY-STOCK',bucket:'stock',aisle:'B',rack:'R',level:'1',coldChain:false,fastPick:false});
  const dest=(await snapshot()).bins.find(b=>b.code==='ASSEMBLY-STOCK').id;
  await post({kind:'transfer',lpnId:line.lpn_id,positionEvent:line.position_event,fromBin:bins.S,toBin:dest});
  const movesBefore=await countMovements();
  await assert.rejects(issueAssemblyPlan(operatorPool,staff,{planId:stale.planId,custodyId:scope.id}),{code:'wms_assembly_changed'});
  assert.equal(await countMovements(),movesBefore);
  const ready=await prepareAssemblyPlan(clientPool,owner,{...payload,requestId:randomUUID()});
  await assert.rejects(issueAssemblyPlan(operatorPool,owner,{planId:ready.planId,custodyId:scope.id}),{code:'wms_assembly_scope'});
  const result=await Promise.all([issueAssemblyPlan(operatorPool,staff,{planId:ready.planId,custodyId:scope.id}),issueAssemblyPlan(operatorPool,staff,{planId:ready.planId,custodyId:scope.id})]);
  assert.deepEqual(result.map(x=>x.replayed).sort(),[false,true]);
  assert.ok(result.every(x=>x.status==='components_issued'&&!x.outputCreatedByIssue));
  assert.equal(await countMovements(),movesBefore+1);
  const current=await q("SELECT on_hand,available,position_event FROM wms_line_balances WHERE line_id=$1",[line.line_id]);
  assert.equal(current.rows[0].on_hand,'3');assert.equal(current.rows[0].available,'3');
  const ledger=(await q("SELECT l.book_delta,l.kind,o.event_type,l.line_id FROM wms_inventory_ledger l JOIN wms_outbox o ON o.event_id=l.id WHERE l.id=$1",[current.rows[0].position_event])).rows;
  assert.deepEqual(ledger,[{book_delta:'-3',kind:'assembly_issue',event_type:'wms.inventory.assembly_issue.v1',line_id:line.line_id}]);
  assert.equal((await q('SELECT count(*)::int n FROM wms_pending_charges WHERE event_id=$1',[current.rows[0].position_event])).rows[0].n,0);
  assert.equal((await q('SELECT count(*)::int n FROM wms_assembly_issue_seals')).rows[0].n,1);
  assert.equal((await q('SELECT count(*)::int n FROM business_product_inventory')).rows[0].n,0);
  // A second batch spans two separate receipt lines. One stale line must
  // abort the entire issue, leaving even the otherwise valid input intact.
  await post({kind:'receive',reference:'ASSEMBLY2',lpn:'ASSEMBLY2',container:'pallet',policyVersion:'1',toBin:bins.IN,
    lines:[{skuId,quantity:'3',uom:'EA',lot:null,serial:null,expiry:null}]});
  const secondLine=await balance('ASSEMBLY2');
  await post({kind:'putaway',lpnId:secondLine.lpn_id,positionEvent:secondLine.position_event,fromBin:bins.IN,toBin:bins.S,reason:'passed'});
  const mixed={...payload,requestId:randomUUID(),inputs:[{lineId:line.line_id,units:'1'},{lineId:secondLine.line_id,units:'2'}]};
  const staleMixed=await prepareAssemblyPlan(clientPool,owner,mixed);
  const moved=await balance('ASSEMBLY2');
  await post({kind:'transfer',lpnId:moved.lpn_id,positionEvent:moved.position_event,fromBin:bins.S,toBin:dest});
  const afterMove=await countMovements();
  await assert.rejects(issueAssemblyPlan(operatorPool,staff,{planId:staleMixed.planId,custodyId:scope.id}),{code:'wms_assembly_changed'});
  assert.equal(await countMovements(),afterMove);
  const freshMixed=await prepareAssemblyPlan(clientPool,owner,{...mixed,requestId:randomUUID()});
  await issueAssemblyPlan(operatorPool,staff,{planId:freshMixed.planId,custodyId:scope.id});
  assert.equal(await countMovements(),afterMove+2);
  const amounts=(await q("SELECT line_id,on_hand FROM wms_line_balances WHERE line_id=ANY($1::uuid[])",[[line.line_id,secondLine.line_id]])).rows;
  assert.equal(amounts.find(x=>x.line_id===line.line_id).on_hand,'2');
  assert.equal(amounts.find(x=>x.line_id===secondLine.line_id).on_hand,'1');
});

test('manufactured output is produced into quarantine exactly once with distinct provenance, not a supplier receipt',async()=>{
  const {recordAssemblyOutput}=require('../staging/wms/assemblyOutputRepository');
  const q=(sql,args)=>pool.query(sql,args);
  const issue=(await q('SELECT plan_id,custody_id FROM wms_assembly_issue_seals ORDER BY sealed_at LIMIT 1')).rows[0];
  const input={planId:issue.plan_id,custodyId:issue.custody_id,quarantineBinId:bins.QA,
    lines:[{units:'1',lot:'MFG-LOT1',serial:'MFG-SER1',expiry:'2099-08-31'},{units:'1',lot:'MFG-LOT1',serial:'MFG-SER2',expiry:'2099-08-31'}]};
  await assert.rejects(recordAssemblyOutput(operatorPool,staff,input),{code:'wms_assembly_scope'});
  await q("UPDATE wms_assembly_grants SET can_record_output=true WHERE custody_id=$1 AND user_id=$2 AND actor_mode='operator'",[issue.custody_id,fixture.operator]);
  await assert.rejects(recordAssemblyOutput(operatorPool,actor,input),{code:'wms_assembly_scope'});
  await assert.rejects(recordAssemblyOutput(operatorPool,staff,{...input,lines:input.lines.slice(0,1)}),{code:'wms_output_tracking'});
  await assert.rejects(recordAssemblyOutput(operatorPool,staff,{...input,quarantineBinId:bins.S}),{code:'wms_assembly_changed'});
  assert.equal((await q('SELECT count(*)::int n FROM wms_assembly_outputs')).rows[0].n,0);
  const before=await countMovements();
  const [one,two]=await Promise.all([recordAssemblyOutput(operatorPool,staff,input),recordAssemblyOutput(operatorPool,staff,{...input,lines:[...input.lines].reverse()})]);
  assert.equal(one.lpnId,two.lpnId);assert.deepEqual([one.replayed,two.replayed].sort(),[false,true]);assert.equal(one.status,'output_recorded');assert.equal(one.initialBucket,'quarantine');
  assert.equal(await countMovements(),before+1);
  const stock=(await q('SELECT line_id,lpn_id,position_event,on_hand,available,bucket,serial FROM wms_line_balances WHERE lpn_id=$1 ORDER BY serial',[one.lpnId])).rows;
  assert.deepEqual(stock.map(x=>[x.on_hand,x.available,x.bucket,x.serial]),[['1','0','quarantine','MFG-SER1'],['1','0','quarantine','MFG-SER2']]);
  const ledger=(await q('SELECT kind,book_delta,sku_id FROM wms_inventory_ledger WHERE lpn_id=$1',[one.lpnId])).rows;
  assert.deepEqual(ledger,[{kind:'assembly_output',book_delta:'1',sku_id:trackedId},{kind:'assembly_output',book_delta:'1',sku_id:trackedId}]);
  const origin=(await q('SELECT l.receipt_kind,l.asn_id,e.event_type FROM wms_lpns l JOIN wms_outbox e ON e.event_id=l.receipt_id WHERE l.id=$1',[one.lpnId])).rows[0];
  assert.deepEqual(origin,{receipt_kind:'assembly_output',asn_id:null,event_type:'wms.inventory.assembly_output.v1'});
  assert.equal((await q('SELECT count(*)::int n FROM wms_pending_charges WHERE event_id=$1',[stock[0].position_event])).rows[0].n,0);
  await assert.rejects(recordAssemblyOutput(operatorPool,staff,{...input,lines:[...input.lines.slice(0,1),{...input.lines[1],serial:'OTHER'}]}),{code:'wms_output_conflict'});
  await q('UPDATE wms_assignments SET can_review=true WHERE custody_id=$1 AND user_id=$2',[issue.custody_id,fixture.operator]);
  await assert.rejects(post({kind:'release',lpnId:one.lpnId,positionEvent:stock[0].position_event,fromBin:bins.QA,toBin:bins.IN}),{code:'wms_combination'});
  assert.equal((await q('SELECT count(*)::int n FROM business_product_inventory')).rows[0].n,0);
});

test('independent exact QA decision precedes one canonical stock release; failed QA remains quarantined',async()=>{
  const {reviewAssemblyOutput,releaseAssemblyOutput}=require('../staging/wms/assemblyQualityRepository');
  const {recordAssemblyOutput}=require('../staging/wms/assemblyOutputRepository');
  const q=(sql,args)=>pool.query(sql,args);
  const output=(await q('SELECT plan_id,custody_id,lpn_id,operation_id FROM wms_assembly_outputs')).rows[0];
  const reviewerId=randomUUID(),reviewer={userId:reviewerId,country:'HT'};
  await q("INSERT INTO users(id,country) VALUES($1,'HT')",[reviewerId]);
  await q('INSERT INTO wms_assignments(custody_id,user_id,can_review) VALUES($1,$2,true)',[output.custody_id,reviewerId]);
  const checks={planId:output.plan_id,custodyId:output.custody_id,checks:[{checkCode:'finished_weight',passed:true}]};
  await assert.rejects(reviewAssemblyOutput(operatorPool,reviewer,checks),{code:'wms_assembly_scope'});
  await q("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_review_quality,can_release_output) VALUES($1,$2,'operator',true,true)",[output.custody_id,reviewerId]);
  await q("UPDATE wms_assembly_grants SET can_review_quality=true WHERE custody_id=$1 AND user_id=$2 AND actor_mode='operator'",[output.custody_id,fixture.operator]);
  await assert.rejects(reviewAssemblyOutput(operatorPool,staff,checks),{code:'wms_assembly_changed'}); // operator who made the lot cannot review it
  const release={planId:output.plan_id,custodyId:output.custody_id,positionEvent:output.operation_id,destinationBinId:bins.S};
  await assert.rejects(releaseAssemblyOutput(operatorPool,reviewer,release),{code:'wms_assembly_changed'}); // unchecked
  await assert.rejects(reviewAssemblyOutput(operatorPool,reviewer,{...checks,checks:[{checkCode:'not_in_recipe',passed:true}]}),{code:'wms_assembly_changed'});
  assert.equal((await q('SELECT count(*)::int n FROM wms_assembly_quality_reviews')).rows[0].n,0);
  const decisions=await Promise.all([reviewAssemblyOutput(operatorPool,reviewer,checks),reviewAssemblyOutput(operatorPool,reviewer,checks)]);
  assert.deepEqual(decisions.map(x=>x.replayed).sort(),[false,true]);assert.ok(decisions.every(x=>x.passed&&x.reviewDoesNotReleaseStock));
  assert.equal((await q("SELECT sum(available)::text n FROM wms_line_balances WHERE lpn_id=$1",[output.lpn_id])).rows[0].n,'0');
  await assert.rejects(reviewAssemblyOutput(operatorPool,reviewer,{...checks,checks:[{checkCode:'finished_weight',passed:false}]}),{code:'wms_quality_conflict'});
  await assert.rejects(releaseAssemblyOutput(operatorPool,reviewer,{...release,destinationBinId:bins.IN}),{code:'wms_assembly_changed'});
  const before=await countMovements();
  const releases=await Promise.all([releaseAssemblyOutput(operatorPool,reviewer,release),releaseAssemblyOutput(operatorPool,reviewer,release)]);
  assert.deepEqual(releases.map(x=>x.replayed).sort(),[false,true]);
  assert.equal(releases[0].operationId,releases[1].operationId);assert.ok(releases.every(x=>x.status==='quality_release_recorded'&&!x.catalogPublished));
  assert.equal(await countMovements(),before+1);
  const available=(await q("SELECT sum(on_hand)::text book,sum(available)::text available,min(bucket) bucket FROM wms_line_balances WHERE lpn_id=$1",[output.lpn_id])).rows[0];
  assert.deepEqual(available,{book:'2',available:'2',bucket:'stock'});
  const event=(await q("SELECT kind,book_delta FROM wms_inventory_ledger WHERE id=$1 ORDER BY line_id",[releases[0].operationId])).rows;
  assert.deepEqual(event,[{kind:'assembly_qa_release',book_delta:'0'},{kind:'assembly_qa_release',book_delta:'0'}]);
  assert.equal((await q('SELECT count(*)::int n FROM wms_pending_charges WHERE event_id=$1',[releases[0].operationId])).rows[0].n,0);
  await assert.rejects(releaseAssemblyOutput(operatorPool,reviewer,{...release,destinationBinId:bins.OUT}),{code:'wms_release_conflict'});
  // A second already-issued batch fails its immutable checklist. The
  // manufactured stock stays quarantined; no alternate release is possible.
  const second=(await q('SELECT plan_id,custody_id FROM wms_assembly_issue_seals WHERE plan_id<>$1',[output.plan_id])).rows[0];
  const made=await recordAssemblyOutput(operatorPool,staff,{planId:second.plan_id,custodyId:second.custody_id,quarantineBinId:bins.QA,
    lines:[{units:'1',lot:'MFG-LOT2',serial:'MFG-SER3',expiry:'2099-08-31'},{units:'1',lot:'MFG-LOT2',serial:'MFG-SER4',expiry:'2099-08-31'}]});
  const rejected=await reviewAssemblyOutput(operatorPool,reviewer,{planId:second.plan_id,custodyId:second.custody_id,checks:[{checkCode:'finished_weight',passed:false}]});
  assert.equal(rejected.passed,false);
  const pos=(await q('SELECT position_event FROM wms_lpn_positions WHERE lpn_id=$1',[made.lpnId])).rows[0].position_event;
  await assert.rejects(releaseAssemblyOutput(operatorPool,reviewer,{planId:second.plan_id,custodyId:second.custody_id,positionEvent:pos,destinationBinId:bins.S}),{code:'wms_assembly_changed'});
  assert.deepEqual((await q("SELECT sum(on_hand)::text book,sum(available)::text available,min(bucket) bucket FROM wms_line_balances WHERE lpn_id=$1",[made.lpnId])).rows[0],{book:'2',available:'0',bucket:'quarantine'});
  assert.equal((await q('SELECT count(*)::int n FROM business_product_inventory')).rows[0].n,0);
});

test('QA-released manufacturing SKU can bind one new catalog product; legacy inventory and publication cannot double-allocate',async()=>{
  const q=(sql,args)=>pool.query(sql,args);
  const scope=fixture.site;
  const item=(await q('SELECT variant_id FROM wms_custody_items WHERE id=$1 AND custody_id=$2',[trackedId,scope])).rows[0];
  const existing=(await q('SELECT product_id FROM business_product_variants WHERE id=$1',[item.variant_id])).rows[0].product_id;
  const bind=(product,actorId=fixture.owner)=>q("INSERT INTO wms_commerce_bindings(business_product_id,custody_id,variant_id,sku_id,country,actor_id) VALUES($1,$2,$3,$4,'HT',$5)",[product,scope,item.variant_id,trackedId,actorId]);
  await assert.rejects(bind(existing),{code:'23514'});
  await q('INSERT INTO wms_commerce_grants(custody_id,user_id,can_bind) VALUES($1,$2,true)',[scope,fixture.owner]);
  await assert.rejects(bind(existing),{code:'23514'}); // multi-variant legacy checkout cannot choose exact stock
  // Test merchant has a separate single-variant product, a clean catalog
  // product without any past listing. Existing WMS variant ownership remains
  // the same business. This is a disposable synthetic setup, not migration
  // of any existing real product or listing.
  const product=randomUUID();
  await q("INSERT INTO business_products(id,business_id,name) VALUES($1,2,'Manufactured goods fixture')",[product]);
  await q('UPDATE business_product_variants SET product_id=$1 WHERE id=$2',[product,item.variant_id]);
  await q('INSERT INTO business_product_inventory(variant_id,stock_quantity,reserved_quantity) VALUES($1,5,0)',[item.variant_id]);
  await assert.rejects(bind(product),{code:'23514'}); // never take over existing local stock
  await q('UPDATE business_product_inventory SET stock_quantity=0 WHERE variant_id=$1',[item.variant_id]);
  await assert.rejects(bind(product,fixture.operator),{code:'23514'});
  // Two real connections: the legacy stock write must wait behind the
  // product binding lock and then see the newly committed binding.
  const binder=await clientPool.connect();let blocked;
  try{
    await binder.query('BEGIN');
    await binder.query("INSERT INTO wms_commerce_bindings(business_product_id,custody_id,variant_id,sku_id,country,actor_id) VALUES($1,$2,$3,$4,'HT',$5)",[product,scope,item.variant_id,trackedId,fixture.owner]);
    let done=false;
    blocked=q("UPDATE business_product_inventory SET stock_quantity=2 WHERE variant_id=$1",[item.variant_id]).then(()=>({ok:true}),error=>({error})).finally(()=>{done=true;});
    await new Promise(r=>setTimeout(r,100));assert.equal(done,false);
    await binder.query('COMMIT');
    assert.equal((await blocked).error?.code,'23514');
  }finally{await binder.query('ROLLBACK').catch(()=>{});binder.release();if(blocked)await blocked;}
  const {bindCommerceProduct}=require('../staging/wms/commerceBindingRepository');
  const linked=await bindCommerceProduct(clientPool,{userId:fixture.owner,country:'HT',businessId:2},{custodyId:scope,productId:product,variantId:item.variant_id});
  assert.deepEqual(linked,{productId:product,variantId:item.variant_id,custodyId:scope,replayed:true,stockSource:'WMS',checkoutEnabled:false});
  await assert.rejects(bindCommerceProduct(clientPool,{userId:fixture.owner,country:'HT',businessId:1},{custodyId:scope,productId:product,variantId:item.variant_id}),{code:'wms_commerce_scope'});
  await assert.rejects(q("UPDATE business_product_inventory SET stock_quantity=2 WHERE variant_id=$1",[item.variant_id]),{code:'23514'});
  await assert.rejects(q("UPDATE business_product_inventory SET reserved_quantity=1 WHERE variant_id=$1",[item.variant_id]),{code:'23514'});
  await assert.rejects(q("INSERT INTO marketplace_products(source,source_business_id,business_product_id,is_active,is_available,quantity_available,reserved_quantity) VALUES('business',2,$1,true,true,2,0)",[product]),{code:'23514'});
  await assert.rejects(q('UPDATE business_products SET marketplace_product_id=$1 WHERE id=$2',[randomUUID(),product]),{code:'23514'});
  await assert.rejects(q("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES($1,$2,'Other')",[randomUUID(),product]),{code:'23514'});
  await assert.rejects(q('UPDATE business_product_variants SET product_id=$1 WHERE id=$2',[existing,item.variant_id]),{code:'23514'});
  assert.equal((await q('SELECT count(*)::int n FROM marketplace_products')).rows[0].n,0);
  assert.deepEqual((await q('SELECT stock_quantity,reserved_quantity FROM business_product_inventory WHERE variant_id=$1',[item.variant_id])).rows[0],{stock_quantity:0,reserved_quantity:0});
  // The unrelated non-bound product still uses the ordinary catalog path.
  const other=(await q('SELECT id FROM business_product_variants WHERE product_id=$1',[existing])).rows[0].id;
  await q('INSERT INTO business_product_inventory(variant_id,stock_quantity,reserved_quantity) VALUES($1,3,0)',[other]);
  await q('UPDATE business_product_inventory SET stock_quantity=4 WHERE variant_id=$1',[other]);
  assert.equal((await q('SELECT stock_quantity FROM business_product_inventory WHERE variant_id=$1',[other])).rows[0].stock_quantity,4);
});

test('native merchant offer revisions preserve exact Haiti currency and derive only currently eligible QA stock',async()=>{
 const q=(sql,args)=>pool.query(sql,args);
 const b=(await q('SELECT * FROM wms_commerce_bindings')).rows[0];
 const put=(revision,currency,actorId=fixture.owner,decimals=2,amount='12500',requestId=randomUUID())=>q(
  'INSERT INTO wms_commerce_offers(business_product_id,revision,request_id,actor_id,currency,decimals,unit_minor) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
  [b.business_product_id,revision,requestId,actorId,currency,decimals,amount]);
 await assert.rejects(put(1,'USD'),{code:'23514'});
 await assert.rejects(put(1,'HTG',fixture.operator),{code:'23514'});
 await assert.rejects(put(1,'HTG',fixture.owner,0),{code:'23514'});
 const first=(await put(1,'HTG')).rows[0].id;
 await assert.rejects(put(1,'HTG'),{code:'23514'});
 await assert.rejects(put(3,'HTG'),{code:'23514'});
 const second=(await put(2,'HTG',fixture.owner,2,'15000')).rows[0].id;
 const ready=()=>q('SELECT id,revision,currency,unit_minor::text,available::text,country_status,checkout_enabled FROM wms_commerce_offer_readiness');
 assert.deepEqual((await ready()).rows,[{id:second,revision:2,currency:'HTG',unit_minor:'15000',available:'2',country_status:'coming_soon',checkout_enabled:false}]);
 assert.equal((await q('SELECT count(*)::int n FROM wms_commerce_offers')).rows[0].n,2);
 await assert.rejects(q('UPDATE wms_commerce_offers SET unit_minor=1 WHERE id=$1',[first]),{code:'55000'});
 await q("UPDATE country_packs SET status='disabled' WHERE code='HT'");
 assert.deepEqual((await ready()).rows,[]);
 await assert.rejects(put(3,'HTG'),{code:'23514'});
 await q("UPDATE country_packs SET status='coming_soon' WHERE code='HT'");
 await q('UPDATE wms_commerce_grants SET can_bind=false WHERE custody_id=$1 AND user_id=$2',[b.custody_id,fixture.owner]);
 assert.deepEqual((await ready()).rows,[]);
 await assert.rejects(put(3,'HTG'),{code:'23514'});
 await q('UPDATE wms_commerce_grants SET can_bind=true WHERE custody_id=$1 AND user_id=$2',[b.custody_id,fixture.owner]);
 assert.equal((await ready()).rows.length,1);
 assert.equal((await q('SELECT count(*)::int n FROM marketplace_products')).rows[0].n,0);
});

test('offer repository is exact-replay safe under concurrent requests; no country or price inference',async()=>{
 const {draftCommerceOffer}=require('../staging/wms/commerceOfferRepository');
 const q=(sql,args)=>pool.query(sql,args);
 const b=(await q('SELECT * FROM wms_commerce_bindings')).rows[0];
 const request={productId:b.business_product_id,requestId:randomUUID(),expectedRevision:2,currency:'HTG',unitMinor:'17250'};
 await assert.rejects(draftCommerceOffer(clientPool,{...actor,businessId:1},request),{code:'wms_commerce_scope'});
 await assert.rejects(draftCommerceOffer(clientPool,actor,{...request,currency:'USD'}),{code:'wms_offer_denomination'});
 await assert.rejects(draftCommerceOffer(clientPool,actor,{...request,unitMinor:17250}),{code:'wms_request'});
 const [a,z]=await Promise.all([draftCommerceOffer(clientPool,actor,request),draftCommerceOffer(clientPool,actor,request)]);
 assert.equal(a.offerId,z.offerId);assert.deepEqual([a.replayed,z.replayed].sort(),[false,true]);assert.equal(a.unitMinor,'17250');assert.equal(a.currency,'HTG');assert.equal(a.checkoutEnabled,false);
 await assert.rejects(draftCommerceOffer(clientPool,actor,{...request,unitMinor:'17251'}),{code:'wms_offer_conflict'});
 await assert.rejects(draftCommerceOffer(clientPool,actor,{...request,requestId:randomUUID()}),{code:'wms_offer_conflict'});
 await assert.rejects(q('UPDATE business_products SET business_id=1 WHERE id=$1',[b.business_product_id]),{code:'23514'});
 assert.equal((await q('SELECT count(*)::int n FROM wms_commerce_offers')).rows[0].n,3);
});

test('exact commercial holds use only QA-released variant stock, never a supplier lot or generic outbound reservation',async()=>{
 const {prepareCommerceOrderHold}=require('../staging/wms/commerceOrderHoldRepository');
 const q=(sql,args)=>pool.query(sql,args);
 const b=(await q('SELECT * FROM wms_commerce_bindings')).rows[0];
 const offers=(await q('SELECT id FROM wms_commerce_offers ORDER BY revision DESC')).rows;
 const req={custodyId:b.custody_id,productId:b.business_product_id,variantId:b.variant_id,offerId:offers[0].id,
   requestId:randomUUID(),units:'1',lot:'MFG-LOT1',serial:'MFG-SER1'};
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,req),{code:'wms_commerce_scope'});
 await q('INSERT INTO wms_commerce_hold_grants(custody_id,user_id,can_prepare) VALUES($1,$2,true)',[b.custody_id,staff.userId]);
 for(const [who,change] of [[actor,{}],[{...staff,country:'US'},{}],[staff,{custodyId:fixture.foreign}],
    [staff,{variantId:randomUUID()}],[staff,{productId:randomUUID()}]]) {
   await assert.rejects(prepareCommerceOrderHold(operatorPool,who,{...req,...change}),{code:'wms_commerce_scope'});
 }
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,{...req,currency:'USD'}),{code:'wms_invalid'});
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,{...req,units:1}),{code:'wms_request'});
 const before=await countMovements();
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,{...req,offerId:offers[1].id}),{code:'wms_commerce_changed'});
 // The same SKU also has older ordinary received (non-manufactured) stock.
 // Requesting that actual serial cannot be fulfilled from the QA pool.
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,{...req,lot:'LOT1',serial:'SER1'}),{code:'wms_unavailable'});
 await assert.rejects(post({kind:'out_import',lines:[{order:'BYPASS1',barcode:'0099',units:'1',lot:'MFG-LOT1',serial:'MFG-SER1'}]}),{code:'wms_combination'});
 const supplier=await balance('TRACE1');
 await assert.rejects(floor.internalMovement(operatorPool,staff,b.custody_id,{kind:'reserve',requestId:randomUUID(),
    lineId:supplier.line_id,positionEvent:supplier.position_event,units:'1'}),{code:'wms_combination'});
 assert.equal(await countMovements(),before);
 assert.equal((await q('SELECT count(*)::int n FROM wms_commerce_order_holds')).rows[0].n,0);
 // Exact concurrent replay consumes one reservation. A competing request for
 // that same physical serial cannot create another order or movement.
 const [one,two]=await Promise.all([prepareCommerceOrderHold(operatorPool,staff,req),prepareCommerceOrderHold(operatorPool,staff,req)]);
 assert.equal(one.orderId,two.orderId);assert.deepEqual([one.replayed,two.replayed].sort(),[false,true]);
 assert.equal(one.offerId,req.offerId);assert.equal(one.variantId,b.variant_id);assert.equal(one.currency,'HTG');
 assert.equal(one.unitMinor,'17250');assert.equal(one.state,'allocated');assert.equal(one.checkoutEnabled,false);assert.equal(one.dispatchAuthorized,false);
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,{...req,serial:'MFG-SER2'}),{code:'wms_commerce_conflict'});
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,{...req,requestId:randomUUID()}),{code:'wms_unavailable'});
 assert.equal(await countMovements(),before+1);
 const ledger=(await q(`SELECT r.kind,t.order_id,l.serial,l.sku_id,r.reserve_delta::text,
    l.kind AS receipt_kind,k.book_delta::text FROM wms_movements r JOIN wms_pick_tasks t ON t.id=r.task_id
    JOIN wms_receipt_lines l ON l.id=t.receipt_line JOIN wms_inventory_ledger k ON k.id=r.id
    WHERE t.order_id=$1`,[one.orderId])).rows;
 assert.deepEqual(ledger,[{kind:'reserve',order_id:one.orderId,serial:'MFG-SER1',sku_id:b.sku_id,
   reserve_delta:'1',receipt_kind:'assembly_output',book_delta:'0'}]);
 assert.equal((await q('SELECT available::text FROM wms_commerce_offer_readiness')).rows[0].available,'1');
 assert.equal((await q('SELECT count(*)::int n FROM wms_pending_charges WHERE event_id IN (SELECT id FROM wms_pick_tasks WHERE order_id=$1)',[one.orderId])).rows[0].n,0);
 // Actual canonical scanner entry point and direct SQL phase writes both fail
 // closed: a reserved order is not a sale or dispatch authorization.
 const board=await floor.outboundBoard(operatorPool,staff,b.custody_id,{order:one.orderCode,after:null});
 const task=board.task;assert.equal(task.serial,'MFG-SER1');assert.equal(task.units,'1');
 await assert.rejects(post({kind:'out_pick',wave:board.orders[0].wave_code,order:one.orderCode,taskId:task.id,
    bin:task.path,lpn:task.lpn,barcode:task.barcode,units:'1',lot:task.lot,serial:task.serial}),{code:'wms_combination'});
 const forged=await operatorPool.connect();
 try{
   await forged.query('BEGIN');
   const cmd=(await forged.query(`INSERT INTO wms_operations(custody_id,actor_id,request_id,fingerprint,kind)
      VALUES($1,$2,gen_random_uuid(),decode(repeat('00',32),'hex'),'out_ship') RETURNING id`,[b.custody_id,staff.userId])).rows[0].id;
   await assert.rejects(forged.query("INSERT INTO wms_out_steps(order_id,custody_id,command_id,phase) VALUES($1,$2,$3,'shipped')",[one.orderId,b.custody_id,cmd]),{code:'23514'});
 }finally{await forged.query('ROLLBACK');forged.release();}
 assert.equal(await countMovements(),before+1);
 // Cancellation is available even when a merchant/offer is no longer
 // eligible; no replacement order or automatic repricing is created.
 await q('UPDATE wms_commerce_grants SET can_bind=false WHERE custody_id=$1 AND user_id=$2',[b.custody_id,fixture.owner]);
 await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,{...req,requestId:randomUUID(),serial:'MFG-SER2'}),{code:'wms_commerce_changed'});
 await post({kind:'out_cancel',order:one.orderCode,orderId:one.orderId,reason:'withdrawn'});
 const cancelled=await prepareCommerceOrderHold(operatorPool,staff,req);
 assert.equal(cancelled.state,'cancelled');assert.equal(cancelled.replayed,true);
 await q('UPDATE wms_commerce_grants SET can_bind=true WHERE custody_id=$1 AND user_id=$2',[b.custody_id,fixture.owner]);
 assert.equal((await q('SELECT available::text FROM wms_commerce_offer_readiness')).rows[0].available,'2');
 assert.equal((await q('SELECT count(*)::int n FROM marketplace_products')).rows[0].n,0);
 assert.equal((await q('SELECT count(*)::int n FROM wms_movements WHERE kind IN (\'pick\',\'pack\',\'stage\',\'ship\') AND task_id IN (SELECT id FROM wms_pick_tasks WHERE order_id=$1)',[one.orderId])).rows[0].n,0);
});

test('two different concurrent commercial orders cannot reserve one exact QA serial; orphan and immutable writes fail',async()=>{
 const {prepareCommerceOrderHold}=require('../staging/wms/commerceOrderHoldRepository');
 const q=(sql,args)=>pool.query(sql,args);
 const b=(await q('SELECT * FROM wms_commerce_bindings')).rows[0];
 const offer=(await q('SELECT id FROM wms_commerce_offers ORDER BY revision DESC LIMIT 1')).rows[0].id;
 const req={custodyId:b.custody_id,productId:b.business_product_id,variantId:b.variant_id,offerId:offer,units:'1',
    lot:'MFG-LOT1',serial:'MFG-SER2',requestId:randomUUID()};
 const initial=(await q('SELECT count(*)::int n FROM wms_out_orders')).rows[0].n;
 const initialMoves=await countMovements();
 const requests=[req,{...req,requestId:randomUUID()}];
 const results=await Promise.allSettled(requests.map(x=>prepareCommerceOrderHold(operatorPool,staff,x)));
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.find(x=>x.status==='rejected').reason.code,'wms_unavailable');
 const held=results.find(x=>x.status==='fulfilled').value;
 assert.equal((await q('SELECT count(*)::int n FROM wms_out_orders')).rows[0].n,initial+1);
 assert.equal(await countMovements(),initialMoves+1);
 await assert.rejects(q('UPDATE wms_commerce_order_holds SET units=2 WHERE order_id=$1',[held.orderId]),{code:'55000'});
 await assert.rejects(q('DELETE FROM wms_commerce_order_holds WHERE order_id=$1',[held.orderId]),{code:'55000'});
 await post({kind:'out_cancel',order:held.orderCode,orderId:held.orderId,reason:'withdrawn'});
 // A restricted operator direct insert still cannot commit an order hold
 // without its exact manifest and full canonical allocation.
 const forged=await operatorPool.connect();
 try{
   await forged.query('BEGIN');
   const requestId=randomUUID(),fingerprint=Buffer.alloc(32),orderId=randomUUID();
   const cmd=(await forged.query(`INSERT INTO wms_operations(custody_id,actor_id,request_id,fingerprint,kind)
      VALUES($1,$2,$3,$4,'out_import') RETURNING id`,[b.custody_id,staff.userId,requestId,fingerprint])).rows[0].id;
   await forged.query("INSERT INTO wms_out_orders(id,custody_id,import_id,code,policy_version,line_count) VALUES($1,$2,$3,'H-ORPHAN',1,1)",[orderId,b.custody_id,cmd]);
   await forged.query(`INSERT INTO wms_commerce_order_holds(order_id,custody_id,business_product_id,variant_id,sku_id,offer_id,actor_id,request_id,units,lot,serial,fingerprint)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,'MFG-LOT1','MFG-SER2',$9)`,[orderId,b.custody_id,b.business_product_id,b.variant_id,b.sku_id,offer,staff.userId,requestId,fingerprint]);
   await assert.rejects(forged.query("INSERT INTO wms_out_lines(custody_id,order_id,sku_id,units,lot,serial) VALUES($1,$2,$3,1,'MFG-LOT1','MFG-SER1')",[b.custody_id,orderId,b.sku_id]),{code:'23514'});
   await forged.query('ROLLBACK');
   // Distinct transaction: show a correct manifest alone still cannot commit.
   await forged.query('BEGIN');
   const second=(await forged.query("INSERT INTO wms_operations(custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,'out_import') RETURNING id",[b.custody_id,staff.userId,requestId,fingerprint])).rows[0].id;
   await forged.query("INSERT INTO wms_out_orders(id,custody_id,import_id,code,policy_version,line_count) VALUES($1,$2,$3,'H-ORPHAN',1,1)",[orderId,b.custody_id,second]);
   await forged.query(`INSERT INTO wms_commerce_order_holds(order_id,custody_id,business_product_id,variant_id,sku_id,offer_id,actor_id,request_id,units,lot,serial,fingerprint)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,'MFG-LOT1','MFG-SER2',$9)`,[orderId,b.custody_id,b.business_product_id,b.variant_id,b.sku_id,offer,staff.userId,requestId,fingerprint]);
   await forged.query("INSERT INTO wms_out_lines(custody_id,order_id,sku_id,units,lot,serial) VALUES($1,$2,$3,1,'MFG-LOT1','MFG-SER2')",[b.custody_id,orderId,b.sku_id]);
   await assert.rejects(forged.query('COMMIT'),{code:'23514'});
 }finally{await forged.query('ROLLBACK').catch(()=>{});forged.release();}
 assert.equal((await q('SELECT count(*)::int n FROM wms_out_orders')).rows[0].n,initial+1);
 assert.equal(await countMovements(),initialMoves+2);
 // Existing portal and billing roles have no new access to these contracts.
 const restricted=await pool.connect();
 try{
   for(const role of ['wms_portal_test','wms_consumer_test','wms_review_test']){
     await restricted.query('BEGIN');
     await restricted.query('SET LOCAL ROLE '+role);
     await assert.rejects(restricted.query('SELECT * FROM wms_commerce_order_holds'),{code:'42501'});
     await restricted.query('ROLLBACK');
   }
 }finally{await restricted.query('ROLLBACK').catch(()=>{});restricted.release();}
});

test('funded legacy order cannot authorize an unrelated canonical manufacturing hold',async()=>{
 const {inspectFundedOrderCustody}=require('../staging/wms/fundedOrderCustodyEvidence');
 const {prepareCommerceOrderHold}=require('../staging/wms/commerceOrderHoldRepository');
 const b=(await pool.query('SELECT * FROM wms_commerce_bindings')).rows[0];
 const offer=(await pool.query('SELECT id,unit_minor::text FROM wms_commerce_offers ORDER BY revision DESC LIMIT 1')).rows[0];
 const held=await prepareCommerceOrderHold(operatorPool,staff,{custodyId:b.custody_id,productId:b.business_product_id,
   variantId:b.variant_id,offerId:offer.id,requestId:randomUUID(),units:'1',lot:'MFG-LOT1',serial:'MFG-SER1'});
 const legacy=(await pool.query('SELECT id FROM business_products WHERE business_id=2 AND id<>$1 LIMIT 1',[b.business_product_id])).rows[0].id;
 const market=randomUUID();
 await pool.query(`INSERT INTO marketplace_products(id,source,source_business_id,business_product_id,is_active,is_available,quantity_available,reserved_quantity,currency,is_digital)
     VALUES($1,'business',2,$2,true,true,1,0,'USD',false)`,[market,legacy]);
 await pool.query("INSERT INTO marketplace_orders(id,customer_id,status,currency_code,total_cents,subtotal_cents,payment_method) VALUES(101,$1,'paid','USD',$2,$2,'card')",[fixture.owner,offer.unit_minor]);
 await pool.query(`INSERT INTO marketplace_suborders(id,order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents)
   VALUES(201,101,2,$1,'paid','USD',$2,$2)`,[fixture.owner,offer.unit_minor]);
 await pool.query('INSERT INTO marketplace_order_items(id,order_id,suborder_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES(301,101,201,$1,1,$2,$2)',[market,offer.unit_minor]);
 await pool.query(`INSERT INTO marketplace_transactions(id,order_id,payment_intent_id,status,currency,amount_cents,completed_at)
   VALUES(401,101,'pi_SYNTHETIC','succeeded','usd',$1,clock_timestamp())`,[offer.unit_minor]);
 await pool.query('INSERT INTO marketplace_stock_reservations VALUES(101,$1)',[market]);
 const readRole=rolePool('proof_funded_reader');
 try{
   const req={custodyId:b.custody_id,holdOrderId:held.orderId,marketplaceOrderId:'101',marketplaceOrderItemId:'301'};
   const movementBefore=await countMovements();
   const check=()=>inspectFundedOrderCustody(readRole,staff,req);
   const evidence=await check();
   assert.equal(evidence.recordedCardState,'matching_local_card_record');
   assert.equal(evidence.verifiedFunding,false);assert.equal(evidence.allocationAuthorized,false);
   assert.equal(evidence.dispatchAuthorized,false);assert.equal(evidence.pickupAuthorized,false);assert.equal(evidence.settlementAuthorized,false);
   assert.ok(evidence.issues.includes('product_binding_mismatch'));assert.ok(evidence.issues.includes('currency_mismatch'));
   assert.ok(evidence.issues.includes('legacy_stock_not_wms_custody'));assert.ok(evidence.issues.includes('checkout_binding_missing'));
   assert.ok(!evidence.issues.includes('custody_hold_unavailable'));
   assert.deepEqual(await check(),evidence);
   for(const change of [{custodyId:fixture.foreign},{marketplaceOrderItemId:'302'},{marketplaceOrderId:'102'},{holdOrderId:randomUUID()}])
     await assert.rejects(inspectFundedOrderCustody(readRole,staff,{...req,...change}),{code:'wms_commerce_scope'});
   await assert.rejects(inspectFundedOrderCustody(readRole,actor,req),{code:'wms_commerce_scope'});
   await pool.query('UPDATE marketplace_suborders SET seller_business_id=1,seller_owner_id=$1 WHERE id=201',[fixture.operator]);
   await assert.rejects(check(),{code:'wms_commerce_scope'});
   await pool.query('UPDATE marketplace_suborders SET seller_business_id=2,seller_owner_id=$1 WHERE id=201',[fixture.owner]);
   // Existing staging fence refuses placing even an otherwise plausible
   // legacy marketplace product against a WMS-bound manufactured variant.
   await assert.rejects(pool.query(`INSERT INTO marketplace_products(source,source_business_id,business_product_id,is_active,is_available,quantity_available,reserved_quantity,currency)
     VALUES('business',2,$1,true,true,1,0,'HTG')`,[b.business_product_id]),{code:'23514'});
   await assert.rejects(inspectFundedOrderCustody(readRole,staff,{...req,verifiedFunding:true}),{code:'wms_invalid'});
   await pool.query('UPDATE marketplace_order_items SET quantity=2,total_price_cents=unit_price_cents*2 WHERE id=301');
   assert.ok((await check()).issues.includes('line_amount_mismatch'));
   await pool.query('UPDATE marketplace_order_items SET quantity=1,total_price_cents=unit_price_cents WHERE id=301');
   await pool.query('UPDATE marketplace_transactions SET amount_cents=amount_cents-1 WHERE id=401');
   assert.equal((await check()).recordedCardState,'unconfirmed');
   await pool.query('UPDATE marketplace_transactions SET amount_cents=amount_cents+1 WHERE id=401');
   await pool.query('INSERT INTO marketplace_transaction_refunds VALUES(501,101,401)');
   assert.ok((await check()).issues.includes('refund_or_dispute_review'));
   await pool.query('DELETE FROM marketplace_transaction_refunds WHERE id=501');
   await pool.query('INSERT INTO marketplace_manual_payments VALUES(601,101)');
   assert.ok((await check()).issues.includes('separate_tender_review'));
   await pool.query('DELETE FROM marketplace_manual_payments WHERE id=601');
   await assert.rejects(readRole.query("UPDATE marketplace_orders SET status='paid' WHERE id=101"),{code:'42501'});
   await assert.rejects(readRole.query('INSERT INTO wms_movements DEFAULT VALUES'),{code:'42501'});
   await assert.rejects(readRole.query('SELECT client_secret,receipt_email FROM marketplace_transactions'),{code:'42501'});
   await assert.rejects(readRole.query('SELECT customer_id FROM marketplace_orders'),{code:'42501'});
   assert.equal(await countMovements(),movementBefore);
   // The actual canonical scanner still refuses this order despite the paid record.
   const board=await floor.outboundBoard(operatorPool,staff,b.custody_id,{order:held.orderCode,after:null}),task=board.task;
   await assert.rejects(post({kind:'out_pick',wave:board.orders[0].wave_code,order:held.orderCode,taskId:task.id,
     bin:task.path,lpn:task.lpn,barcode:task.barcode,units:'1',lot:task.lot,serial:task.serial}),{code:'wms_combination'});
   await post({kind:'out_cancel',order:held.orderCode,orderId:held.orderId,reason:'withdrawn'});
   assert.ok((await check()).issues.includes('custody_hold_unavailable'));
 }finally{await readRole.end();}
});

test('W09 actual marketplace fulfillment helpers refuse named station, Haiti shipping and non-USD checkout',()=>{
 const {parseFulfillment}=require('../services/checkoutFulfillment');
 const {buildPickupLocations}=require('../services/checkoutPickupLocations');
 const {assertUsdCheckoutCurrency}=require('../services/marketplaceCheckoutCurrency');
 const address={street:'Synthetic street',city:'Jacmel',zip:'00000',country:'HT'};
 assert.ok(parseFulfillment({fulfillmentMethod:'station_pickup',stationId:randomUUID()}).error.fulfillmentMethod);
 assert.match(parseFulfillment({fulfillmentMethod:'shipping',shippingAddress:address}).error.shippingAddress,/not available/);
 const pickup=parseFulfillment({fulfillmentMethod:'pickup',stationId:randomUUID()});
 assert.equal(pickup.shippingAddress,null);assert.equal(Object.hasOwn(pickup,'stationId'),false);
 assert.equal(buildPickupLocations([{source_business_id:2,pickup_business_name:'No storefront',pickup_country:'HT',name:'Synthetic SKU'}]).pickupAvailable,false);
 assert.throws(()=>assertUsdCheckoutCurrency('HTG'),{code:'checkout_currency_unsupported'});
 assert.throws(()=>assertUsdCheckoutCurrency(null),{code:'checkout_currency_unsupported'});
});

test('restricted future checkout writer binds exact immutable order item and already-held QA stock once, never dispatch or funds',async()=>{
 const {bindRehearsalCheckout}=require('../staging/wms/checkoutHoldBindingRepository');
 const {prepareCommerceOrderHold}=require('../staging/wms/commerceOrderHoldRepository');
 const q=(sql,args)=>pool.query(sql,args);
 const b=(await q('SELECT * FROM wms_commerce_bindings')).rows[0];
 const offer=(await q('SELECT id,revision,currency,decimals,unit_minor::text,actor_id FROM wms_commerce_offers ORDER BY revision DESC LIMIT 1')).rows[0];
 const held=await prepareCommerceOrderHold(operatorPool,staff,{custodyId:b.custody_id,
   productId:b.business_product_id,variantId:b.variant_id,offerId:offer.id,requestId:randomUUID(),units:'1',lot:'MFG-LOT1',serial:'MFG-SER2'});
 const hold=(await q('SELECT * FROM wms_commerce_order_holds WHERE order_id=$1',[held.orderId])).rows[0];
 const c=(await q('SELECT * FROM wms_custodies WHERE id=$1',[b.custody_id])).rows[0];
 const buyer=randomUUID(),market=randomUUID(),intent=randomUUID(),request=randomUUID(),allocation=randomUUID();
 const station=randomUUID(),foreignStation=randomUUID(),quoteId=randomUUID(),identityId=randomUUID();

 const seed=await pool.connect();
 try{
 await seed.query('BEGIN');
 const seedQ=(sql,args)=>seed.query(sql,args);
 await seedQ("INSERT INTO users(id,country) VALUES($1,'HT')",[buyer]);
 // Explicit synthetic future catalog identity: deliberately inactive,
 // unavailable, zero stock, no business_product_id legacy mapping. No
 // production listing or checkout integration is asserted.
 await seedQ(`INSERT INTO marketplace_products(id,source,source_business_id,business_product_id,is_active,is_available,quantity_available,reserved_quantity,currency,is_digital)
   VALUES($1,'wms_checkout_rehearsal',2,NULL,false,false,0,0,$2,false)`,[market,offer.currency]);
 await seedQ("INSERT INTO marketplace_orders(id,customer_id,status,currency_code,total_cents,subtotal_cents,payment_method) VALUES(1101,$1,'pending',$2,$3,$3,'card')",[buyer,offer.currency,offer.unit_minor]);
 await seedQ(`INSERT INTO marketplace_suborders(id,order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents)
   VALUES(1201,1101,2,$1,'pending',$2,$3,$3)`,[offer.actor_id,offer.currency,offer.unit_minor]);
 await seedQ('INSERT INTO marketplace_order_items(id,order_id,suborder_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES(1301,1101,1201,$1,1,$2,$2)',[market,offer.unit_minor]);
 const insertIntent=(actorId=buyer,requestId=request,holdFingerprint=hold.fingerprint)=>seedQ(`INSERT INTO wms_checkout_line_intents
   (id,checkout_request_id,marketplace_order_id,marketplace_suborder_id,marketplace_order_item_id,buyer_id,merchant_business_id,
    merchant_owner_id,marketplace_product_id,business_product_id,variant_id,sku_id,tenant_id,client_id,custody_id,warehouse_id,
    offer_id,offer_revision,hold_order_id,hold_request_id,hold_fingerprint,quantity,lot,serial,currency,minor_exponent,unit_minor,line_minor,
    accepted_total_minor,tender_allocation_id)
    VALUES($1,$2,1101,1201,1301,$3,2,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,1,$18,$19,$20,$21,$22,$22,$22,$23)`,
    [intent,requestId,actorId,offer.actor_id,market,b.business_product_id,b.variant_id,b.sku_id,c.tenant_id,c.client_id,c.id,c.warehouse_id,
    offer.id,offer.revision,held.orderId,hold.request_id,holdFingerprint,hold.lot,hold.serial,offer.currency,offer.decimals,offer.unit_minor,allocation]);
 await insertIntent();
 await seed.query('COMMIT');
 }catch(e){await seed.query('ROLLBACK');throw e;}finally{seed.release();}
 const writer=rolePool('proof_checkout_writer');
 const handoffReader=rolePool('proof_station_handoff_reader');
 const handoffArgs=[intent,c.id,station,fixture.operator];
 const handoffQuery='SELECT * FROM wms_inspect_station_handoff($1,$2,$3,$4)';
 const inspectHandoff=async(args=handoffArgs,db=handoffReader)=>{
   const tx=await db.connect();
   try{
     await tx.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
     const {rows}=await tx.query(handoffQuery,args);
     await tx.query('COMMIT');
     assert.equal(rows.length,1);
     return rows[0];
   }catch(e){await tx.query('ROLLBACK').catch(()=>{});throw e;}finally{tx.release();}
 };
 const assertHandoffNoAuthority=review=>{
   assert.equal(review.synthetic_rehearsal,true);
   for(const flag of ['verified_funding','dispatch_authorized','station_receipt_verified','pickup_authorized','earnings_authorized','settlement_authorized'])
     assert.equal(review[flag],false,flag);
   for(const issue of ['verified_rail_capture_missing','commercial_dispatch_disabled','order_specific_package_station_receipt_missing','verified_recipient_pickup_missing','merchant_earnings_reconciliation_missing'])assert.ok(review.issues.includes(issue),issue);
   assert.deepEqual(Object.keys(review).sort(),['checkpoint','warehouse_phase','issues','synthetic_rehearsal','verified_funding','dispatch_authorized','station_receipt_verified','pickup_authorized','earnings_authorized','settlement_authorized'].sort());
 };
 try{
   const req={intentId:intent,checkoutRequestId:request,marketplaceOrderItemId:'1301',holdOrderId:held.orderId};
   const call=()=>bindRehearsalCheckout(writer,{userId:buyer},req);
   const count=async()=>Number((await q('SELECT count(*) n FROM wms_checkout_bound_items')).rows[0].n);
   const before=await countMovements();
   // W09 selection must precede synthetic tender, use exact active Station,
   // separate buyer identity/consent and zero-fee fixture quote. No order
   // mutation/dispatch/rail/provider action occurs inside the review.
   const stationArgs=[intent,request,buyer,2,'1301',held.orderId,station,quoteId,identityId,'station_pickup','select'];
   const stationCall=(args=stationArgs,db=writer)=>db.query('SELECT * FROM wms_rehearse_station_promise($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',args);
   const changed=(idx,value,source=stationArgs)=>source.map((entry,j)=>j===idx?value:entry);
   const deny=async args=>assert.rejects(stationCall(args),{code:'23514'});
   const nSelected=async()=>Number((await q('SELECT count(*) n FROM wms_station_selected_promises')).rows[0].n);
   const nReviewed=async()=>Number((await q('SELECT count(*) n FROM wms_station_confirmed_promises')).rows[0].n);
   await q("INSERT INTO credit_stations VALUES($1,$2,'HT','Mache Santral','active'),($3,$2,'HT','Other Station','active')",[station,offer.actor_id,foreignStation]);
   await q("INSERT INTO wms_station_seller_eligibility VALUES($1,$2,$3,$4,$5,2,true,now()+interval '1 hour')",
      [station,c.id,c.tenant_id,c.client_id,c.warehouse_id]);
   await q(`INSERT INTO wms_station_quote_intents(id,intent_id,station_id,station_public_name,station_country,revision,mode,currency,item_minor,tax_minor,shipping_minor,
     station_fee_minor,total_minor,tender,authority,valid_until) VALUES($1,$2,$3,'Mache Santral','HT',1,'station_pickup',$4,$5,0,0,0,$5,'card','synthetic_rehearsal_only',now()+interval '10 minutes')`,
     [quoteId,intent,station,offer.currency,offer.unit_minor]);
   await deny(stationArgs); // No identity authority for no-phone claim.
   await q("INSERT INTO wms_station_buyer_attestations VALUES($1,$2,$3,$4,'assisted_no_phone_identity_review','synthetic_rehearsal_only',clock_timestamp(),now()+interval '10 minutes',false)",
      [identityId,intent,station,buyer]);
   for(const [field,value] of [[0,randomUUID()],[1,randomUUID()],[2,fixture.owner],[3,999],[4,'1302'],[5,randomUUID()],[6,foreignStation],[7,randomUUID()],[8,randomUUID()],[9,'local_delivery'],[10,'review']])
     await deny(changed(field,value));
   await assert.rejects(stationCall(stationArgs,operatorPool),{code:'42501'});
   for(const sql of ['SELECT * FROM wms_station_buyer_attestations','INSERT INTO wms_station_selected_promises DEFAULT VALUES',
    'INSERT INTO wms_station_confirmed_promises DEFAULT VALUES','INSERT INTO wms_station_quote_intents DEFAULT VALUES','SET ROLE proof_schema_owner'])
     await assert.rejects(writer.query(sql),{code:'42501'});
   const stationChecks=[
    ["UPDATE credit_stations SET name='Renamed' WHERE id=$1","UPDATE credit_stations SET name='Mache Santral' WHERE id=$1",[station]],
    ["UPDATE credit_stations SET status='inactive' WHERE id=$1","UPDATE credit_stations SET status='active' WHERE id=$1",[station]],
    ["UPDATE credit_stations SET country_code='US' WHERE id=$1","UPDATE credit_stations SET country_code='HT' WHERE id=$1",[station]],
    ["UPDATE wms_station_seller_eligibility SET active=false WHERE station_id=$1","UPDATE wms_station_seller_eligibility SET active=true WHERE station_id=$1",[station]],
    ["UPDATE wms_station_buyer_attestations SET revoked=true WHERE id=$1","UPDATE wms_station_buyer_attestations SET revoked=false WHERE id=$1",[identityId]],
    ["UPDATE wms_station_buyer_attestations SET buyer_id=$2 WHERE id=$1","UPDATE wms_station_buyer_attestations SET buyer_id=$3 WHERE id=$1 AND buyer_id=$2",[identityId,fixture.owner,buyer]],
    ["UPDATE marketplace_orders SET payment_method='credit' WHERE id=1101","UPDATE marketplace_orders SET payment_method='card' WHERE id=1101",[]],
    ["UPDATE marketplace_orders SET currency_code='USD' WHERE id=1101","UPDATE marketplace_orders SET currency_code='HTG' WHERE id=1101",[]],
   ];
   for(const [bad,restore,args] of stationChecks){
     const countParams=x=>Math.max(0,...Array.from(x.matchAll(/\$(\d+)/g),m=>Number(m[1])));
     await q(bad,args.slice(0,countParams(bad)));await deny(stationArgs);await q(restore,args.slice(0,countParams(restore)));
   }
   // A second eligible Station cannot replace the buyer's exact quoted
   // site. No unsupported mixed seller/consolidation may be promised.
   await q("INSERT INTO wms_station_seller_eligibility VALUES($1,$2,$3,$4,$5,2,true,now()+interval '1 hour')",
      [foreignStation,c.id,c.tenant_id,c.client_id,c.warehouse_id]);
   await deny(changed(6,foreignStation));
   await q("INSERT INTO marketplace_suborders(id,order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents) VALUES(1999,1101,2,$1,'pending',$2,$3,$3)",
      [offer.actor_id,offer.currency,offer.unit_minor]);
   await deny(stationArgs);
   await q('DELETE FROM marketplace_suborders WHERE id=1999');
   const originalIdentity=(await q('SELECT consented_at,valid_until FROM wms_station_buyer_attestations WHERE id=$1',[identityId])).rows[0];
   await q("UPDATE wms_station_buyer_attestations SET consented_at=now()-interval '2 hours',valid_until=now()-interval '1 hour' WHERE id=$1",[identityId]);
   await deny(stationArgs);
   await q('UPDATE wms_station_buyer_attestations SET consented_at=$2,valid_until=$3 WHERE id=$1',[identityId,originalIdentity.consented_at,originalIdentity.valid_until]);
   assert.equal(await nSelected(),0);assert.equal(await nReviewed(),0);
   const otherConn=await writer.connect();
   try{
     await otherConn.query('BEGIN');
     await stationCall(stationArgs,otherConn);
     await otherConn.query('ROLLBACK');
   }finally{otherConn.release();}
   assert.equal(await nSelected(),0);
   const selection=await Promise.all([stationCall(),stationCall()]);
   assert.deepEqual(selection.map(x=>x.rows[0].replayed).sort(),[false,true]);
   assert.equal(await nSelected(),1);assert.equal(await nReviewed(),0);
   const unconfirmed=await inspectHandoff();
   assert.equal(unconfirmed.checkpoint,'awaiting_confirmed_promise');assert.equal(unconfirmed.warehouse_phase,'allocated');
   assertHandoffNoAuthority(unconfirmed);assert.ok(unconfirmed.issues.includes('immutable_review_missing'));
   assert.ok(selection.every(x=>x.rows[0].synthetic_rehearsal&&!x.rows[0].verified_funding&&!x.rows[0].payment_authorized&&!x.rows[0].dispatch_authorized&&!x.rows[0].pickup_authorized&&!x.rows[0].settlement_authorized));
   assert.equal(await countMovements(),before);
   await assert.rejects(q('UPDATE wms_station_selected_promises SET station_id=$1',[foreignStation]),{code:'55000'});
   await q("UPDATE marketplace_orders SET status='paid' WHERE id=1101");
   await q("UPDATE marketplace_suborders SET status='paid' WHERE id=1201");
   await q(`INSERT INTO marketplace_transactions(id,order_id,payment_intent_id,status,currency,amount_cents,completed_at)
      VALUES(1401,1101,'pi_SYNTHETICREHEARSAL','succeeded',$1,$2,clock_timestamp())`,[offer.currency,offer.unit_minor]);
   await deny(stationArgs); // No post-payment selection/replay.
   const reviewArgs=changed(10,'review');
   await deny(reviewArgs); // Recorded local payment alone is not rail authority.
   assert.equal(await count(),0);
   // Existing local paid row is not a synthetic rail authority, much less
   // real provider proof. The separate trusted fixture record is mandatory.
   await assert.rejects(call(),{code:'wms_checkout_binding'});
   await assert.rejects(writer.query('INSERT INTO wms_checkout_tender_attestations DEFAULT VALUES'),{code:'42501'});
   await assert.rejects(writer.query('INSERT INTO wms_checkout_line_intents DEFAULT VALUES'),{code:'42501'});
   await assert.rejects(writer.query('INSERT INTO wms_checkout_bound_items DEFAULT VALUES'),{code:'42501'});
   await assert.rejects(writer.query('INSERT INTO wms_movements DEFAULT VALUES'),{code:'42501'});
   await assert.rejects(writer.query('SELECT * FROM marketplace_transactions'),{code:'42501'});
   await assert.rejects(operatorPool.query('SELECT * FROM wms_rehearse_checkout_bind($1,$2,$3,$4,$5)',[intent,request,buyer,'1301',held.orderId]),{code:'42501'});
   const role=await writer.query(`SELECT current_user::text AS current,session_user::text AS session,rolsuper,rolcreaterole,rolcreatedb,
     rolbypassrls,pg_has_role(current_user,'proof_schema_owner','MEMBER') AS owner,
     has_schema_privilege(current_user,'public','CREATE') AS ddl FROM pg_roles WHERE rolname=current_user`);
   assert.deepEqual(role.rows,[{current:'proof_checkout_writer',session:'proof_checkout_writer',rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolbypassrls:false,owner:false,ddl:false}]);
   // Fixture owner attestation explicitly NOT a real provider or rail event.
   await q(`INSERT INTO wms_checkout_tender_attestations VALUES($1,1401,1101,$2,$3,$4,decode(repeat('a5',32),'hex'),'synthetic_rehearsal_only')`,
     [allocation,buyer,offer.currency,offer.unit_minor]);
   for(const change of [{intentId:randomUUID()},{checkoutRequestId:randomUUID()},{marketplaceOrderItemId:'1302'},{holdOrderId:randomUUID()}])
      await assert.rejects(bindRehearsalCheckout(writer,{userId:buyer},{...req,...change}),{code:'wms_checkout_binding'});
   await assert.rejects(bindRehearsalCheckout(writer,{userId:fixture.owner},req),{code:'wms_checkout_binding'});
   await assert.rejects(bindRehearsalCheckout(writer,{userId:buyer},{...req,verifiedFunding:true}),{code:'wms_invalid'});
   const checks=[
     ["UPDATE marketplace_orders SET status='pending' WHERE id=1101","UPDATE marketplace_orders SET status='paid' WHERE id=1101"],
     ['UPDATE marketplace_transactions SET amount_cents=amount_cents-1 WHERE id=1401','UPDATE marketplace_transactions SET amount_cents=amount_cents+1 WHERE id=1401'],
     ['UPDATE marketplace_order_items SET quantity=2 WHERE id=1301','UPDATE marketplace_order_items SET quantity=1 WHERE id=1301'],
     ["UPDATE marketplace_order_items SET fulfilled_quantity=1 WHERE id=1301","UPDATE marketplace_order_items SET fulfilled_quantity=0 WHERE id=1301"],
     ["UPDATE marketplace_suborders SET currency_code='USD' WHERE id=1201","UPDATE marketplace_suborders SET currency_code='HTG' WHERE id=1201"],
     ["UPDATE marketplace_products SET source='business' WHERE id=$1","UPDATE marketplace_products SET source='wms_checkout_rehearsal' WHERE id=$1",[market]],
     ["UPDATE wms_commerce_grants SET can_bind=false WHERE custody_id=$1 AND user_id=$2","UPDATE wms_commerce_grants SET can_bind=true WHERE custody_id=$1 AND user_id=$2",[c.id,offer.actor_id]],
   ];
   for(const [change,undo,args] of checks){await q(change,args);await assert.rejects(call(),{code:'wms_checkout_binding'});await q(undo,args);}
   await q('INSERT INTO marketplace_transaction_refunds VALUES(1501,1101,1401)');
   await assert.rejects(call(),{code:'wms_checkout_binding'});
   await q('DELETE FROM marketplace_transaction_refunds WHERE id=1501');
   await q('INSERT INTO marketplace_stock_reservations VALUES(1101,$1)',[market]);
   await assert.rejects(call(),{code:'wms_checkout_binding'});
   await q('DELETE FROM marketplace_stock_reservations WHERE order_id=1101');
   assert.equal(await count(),0);
   // Force a failure after validation and inside the actual bind transaction.
   await q(`CREATE FUNCTION fail_checkout_test() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic commit failure' USING ERRCODE='23514'; END$$;
     CREATE TRIGGER fail_checkout_test BEFORE INSERT ON wms_checkout_bound_items FOR EACH ROW EXECUTE FUNCTION fail_checkout_test()`);
   await assert.rejects(call(),{code:'wms_checkout_binding'});assert.equal(await count(),0);
   await deny(reviewArgs);assert.equal(await count(),0);assert.equal(await nReviewed(),0);
   await q('DROP TRIGGER fail_checkout_test ON wms_checkout_bound_items; DROP FUNCTION fail_checkout_test()');
   // A changed/expired/revoked Station promise, unsupported tender or current
   // refund cannot create a binding or renew a prior promise.
   for(const [field,value] of [[2,fixture.owner],[3,999],[6,foreignStation],[7,randomUUID()],[8,randomUUID()],[9,'shipping']])
     await deny(changed(field,value,reviewArgs));
   await q('UPDATE wms_station_buyer_attestations SET revoked=true WHERE id=$1',[identityId]);
   await deny(reviewArgs);
   await q('UPDATE wms_station_buyer_attestations SET revoked=false WHERE id=$1',[identityId]);
   await q("UPDATE marketplace_transactions SET completed_at=(SELECT selected_at-interval '1 second' FROM wms_station_selected_promises WHERE intent_id=$1) WHERE id=1401",[intent]);
   await deny(reviewArgs);
   await q('UPDATE marketplace_transactions SET completed_at=clock_timestamp() WHERE id=1401');
   await q('INSERT INTO marketplace_transaction_refunds VALUES(1502,1101,1401)');
   await deny(reviewArgs);
   await q('DELETE FROM marketplace_transaction_refunds WHERE id=1502');
   // A concurrent refund insertion cannot cross the synthetic reader's
   // source-lock window; rollback leaves neither new bound nor review row.
   const stationTx=await writer.connect(), refundTx=await pool.connect();
   try{
     await stationTx.query('BEGIN');
     await stationCall(reviewArgs,stationTx);
     await refundTx.query('BEGIN');
     await refundTx.query("SET LOCAL lock_timeout='100ms'");
     await assert.rejects(refundTx.query('INSERT INTO marketplace_transaction_refunds VALUES(1503,1101,1401)'),{code:'55P03'});
   }finally{
     await refundTx.query('ROLLBACK');refundTx.release();
     await stationTx.query('ROLLBACK');stationTx.release();
   }
   assert.equal(await nReviewed(),0);assert.equal(await count(),0);
   const reviewed=await Promise.all([stationCall(reviewArgs),stationCall(reviewArgs)]);
   assert.deepEqual(reviewed.map(x=>x.rows[0].replayed).sort(),[false,true]);
   assert.ok(reviewed.every(x=>x.rows[0].reviewed_intent===intent&&x.rows[0].station_id===station&&x.rows[0].synthetic_rehearsal
      &&!x.rows[0].verified_funding&&!x.rows[0].payment_authorized&&!x.rows[0].dispatch_authorized&&!x.rows[0].pickup_authorized&&!x.rows[0].settlement_authorized));
   assert.equal(await nReviewed(),1);assert.equal(await count(),1);assert.equal(await countMovements(),before);
   // Exact confirmed named Station + bound item are still not authority to
   // pick, ship, receive or reconcile. A separate read-only operator role
   // sees diagnostics, no buyer, amount, proof IDs, provider or package data.
   const reserved=await inspectHandoff();
   assert.equal(reserved.checkpoint,'reserved_review_only');assert.equal(reserved.warehouse_phase,'allocated');
   assertHandoffNoAuthority(reserved);assert.equal(reserved.issues.length,5);
   assert.deepEqual(await inspectHandoff(),reserved);
   await assert.rejects(handoffReader.query(handoffQuery,handoffArgs),{code:'42501'});
   for(const db of [writer,operatorPool,clientPool])await assert.rejects(inspectHandoff(handoffArgs,db),{code:'42501'});
   for(const [idx,bad] of [[0,randomUUID()],[1,randomUUID()],[2,foreignStation],[3,buyer],[3,fixture.owner]])
     await assert.rejects(inspectHandoff(handoffArgs.map((v,j)=>j===idx?bad:v)),{code:'23514'});
   for(const sql of ['SELECT * FROM wms_checkout_line_intents','SELECT * FROM marketplace_transactions',
     'SELECT * FROM wms_station_buyer_attestations','INSERT INTO wms_movements DEFAULT VALUES',
     'SELECT * FROM wms_rehearse_checkout_bind(NULL,NULL,NULL,NULL,NULL)','SET ROLE proof_schema_owner','SET ROLE proof_checkout_writer'])
     await assert.rejects(handoffReader.query(sql),{code:'42501'},sql);
   const handoffRole=(await handoffReader.query(`SELECT current_user::text AS current,session_user::text AS session,
      rolsuper,rolcreaterole,rolcreatedb,rolbypassrls,
      pg_has_role(current_user,'proof_schema_owner','MEMBER') AS owner,
      has_schema_privilege(current_user,'public','CREATE') AS ddl FROM pg_roles WHERE rolname=current_user`)).rows[0];
   assert.deepEqual(handoffRole,{current:'proof_station_handoff_reader',session:'proof_station_handoff_reader',rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolbypassrls:false,owner:false,ddl:false});
   await q('UPDATE wms_dispatch_grants SET can_ship=false WHERE custody_id=$1 AND user_id=$2',[c.id,fixture.operator]);
   await assert.rejects(inspectHandoff(),{code:'23514'});
   await q('UPDATE wms_dispatch_grants SET can_ship=true WHERE custody_id=$1 AND user_id=$2',[c.id,fixture.operator]);
   await q('UPDATE wms_station_buyer_attestations SET revoked=true WHERE id=$1',[identityId]);
   let stale=await inspectHandoff();assertHandoffNoAuthority(stale);assert.equal(stale.checkpoint,'blocked_review');assert.ok(stale.issues.includes('station_or_identity_review_stale'));
   await q('UPDATE wms_station_buyer_attestations SET revoked=false WHERE id=$1',[identityId]);
   await q('INSERT INTO marketplace_transaction_refunds VALUES(1504,1101,1401)');
   stale=await inspectHandoff();assertHandoffNoAuthority(stale);assert.equal(stale.checkpoint,'blocked_review');assert.ok(stale.issues.includes('order_or_tender_review_stale'));
   await q('DELETE FROM marketplace_transaction_refunds WHERE id=1504');
   // A read-only snapshot can become stale; no cached result authorizes any
   // subsequent write. New snapshots see committed evidence changes.
   const staleTx=await handoffReader.connect();
   try{
     await staleTx.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
     assert.deepEqual((await staleTx.query(handoffQuery,handoffArgs)).rows[0],reserved);
     await q('INSERT INTO marketplace_transaction_refunds VALUES(1505,1101,1401)');
     assert.deepEqual((await staleTx.query(handoffQuery,handoffArgs)).rows[0],reserved);
     assert.ok((await inspectHandoff()).issues.includes('order_or_tender_review_stale'));
     await q('DELETE FROM marketplace_transaction_refunds WHERE id=1505');
     await staleTx.query('COMMIT');
   }finally{await staleTx.query('ROLLBACK').catch(()=>{});staleTx.release();}
   assert.equal(await countMovements(),before);
   const results=await Promise.all([call(),call()]);
   assert.deepEqual(results.map(x=>x.replayed),[true,true]);
   assert.ok(results.every(x=>x.syntheticRehearsal&&!x.verifiedFunding&&!x.dispatchAuthorized&&!x.pickupAuthorized&&!x.settlementAuthorized));
   await assert.rejects(q('DELETE FROM wms_station_confirmed_promises'),{code:'55000'});
   assert.deepEqual((await q('SELECT intent_id,order_id,order_item_id,hold_order_id,tender_allocation_id,transaction_id FROM wms_checkout_bound_items')).rows,
     [{intent_id:intent,order_id:'1101',order_item_id:'1301',hold_order_id:held.orderId,tender_allocation_id:allocation,transaction_id:'1401'}]);
   await assert.rejects(q('UPDATE wms_checkout_bound_items SET order_item_id=1302'),{code:'55000'});
   await assert.rejects(q('DELETE FROM wms_checkout_line_intents'),{code:'55000'});
   await assert.rejects(q('DELETE FROM wms_checkout_tender_attestations'),{code:'55000'});
   // A second immutable checkout line cannot reuse the canonical hold (even
   // a privileged fixture author with a separately valid order/item).
   await q("INSERT INTO marketplace_orders(id,customer_id,status,currency_code,total_cents,subtotal_cents,payment_method) VALUES(1102,$1,'paid',$2,$3,$3,'card')",[buyer,offer.currency,offer.unit_minor]);
   await q(`INSERT INTO marketplace_suborders(id,order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents)
     VALUES(1202,1102,2,$1,'paid',$2,$3,$3)`,[offer.actor_id,offer.currency,offer.unit_minor]);
   await q('INSERT INTO marketplace_order_items(id,order_id,suborder_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES(1302,1102,1202,$1,1,$2,$2)',[market,offer.unit_minor]);
   await assert.rejects(q(`INSERT INTO wms_checkout_line_intents
     SELECT gen_random_uuid(),gen_random_uuid(),1102,1202,1302,buyer_id,merchant_business_id,merchant_owner_id,marketplace_product_id,
       business_product_id,variant_id,sku_id,tenant_id,client_id,custody_id,warehouse_id,offer_id,offer_revision,hold_order_id,
       hold_request_id,hold_fingerprint,quantity,lot,serial,currency,minor_exponent,unit_minor,line_minor,accepted_total_minor,gen_random_uuid()
     FROM wms_checkout_line_intents WHERE id=$1`,[intent]),{code:'23505'});
   // Separate trusted synthetic checkout intents are constructed with a
   // legitimately new hold and item but the wrong variant or fingerprint.
   // The immutable snapshot itself is not authority to substitute identity.
   const wrongVariant=(await q('SELECT id FROM business_product_variants WHERE id<>$1 LIMIT 1',[b.variant_id])).rows[0].id;
   for(const [idx,kind] of [[2,'variant'],[3,'fingerprint']]){
     const wrongHold=await prepareCommerceOrderHold(operatorPool,staff,{custodyId:c.id,
       productId:b.business_product_id,variantId:b.variant_id,offerId:offer.id,requestId:randomUUID(),units:'1',lot:'MFG-LOT1',serial:'MFG-SER1'});
     const wh=(await q('SELECT * FROM wms_commerce_order_holds WHERE order_id=$1',[wrongHold.orderId])).rows[0];
     const oi=1100+idx,si=1200+idx,li=1300+idx,bi=randomUUID(),br=randomUUID(),ba=randomUUID();
     if(idx===3){
       await q("INSERT INTO marketplace_orders(id,customer_id,status,currency_code,total_cents,subtotal_cents,payment_method) VALUES($1,$2,'paid',$3,$4,$4,'card')",[oi,buyer,offer.currency,offer.unit_minor]);
       await q(`INSERT INTO marketplace_suborders(id,order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents)
         VALUES($1,$2,2,$3,'paid',$4,$5,$5)`,[si,oi,offer.actor_id,offer.currency,offer.unit_minor]);
       await q('INSERT INTO marketplace_order_items(id,order_id,suborder_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,$3,$4,1,$5,$5)',[li,oi,si,market,offer.unit_minor]);
     }
     await q(`INSERT INTO wms_checkout_line_intents
       SELECT $2,$3,$4,$5,$6,buyer_id,merchant_business_id,merchant_owner_id,marketplace_product_id,
       business_product_id,$7,sku_id,tenant_id,client_id,custody_id,warehouse_id,offer_id,offer_revision,$8,
       $9,$10,quantity,lot,$11,currency,minor_exponent,unit_minor,line_minor,accepted_total_minor,$12
       FROM wms_checkout_line_intents WHERE id=$1`,[intent,bi,br,oi,si,li,kind==='variant'?wrongVariant:b.variant_id,
       wrongHold.orderId,wh.request_id,kind==='fingerprint'?Buffer.alloc(32):wh.fingerprint,wh.serial,ba]);
     await assert.rejects(writer.query('SELECT * FROM wms_rehearse_checkout_bind($1,$2,$3,$4,$5)',[bi,br,buyer,String(li),wrongHold.orderId]),
       err=>err.code==='23514'&&err.message==='checkout hold identity invalid');
     await post({kind:'out_cancel',order:wrongHold.orderCode,orderId:wrongHold.orderId,reason:'withdrawn'});
   }
   const board=await floor.outboundBoard(operatorPool,staff,c.id,{order:held.orderCode,after:null}),task=board.task;
   await assert.rejects(post({kind:'out_pick',wave:board.orders[0].wave_code,order:held.orderCode,taskId:task.id,
      bin:task.path,lpn:task.lpn,barcode:task.barcode,units:'1',lot:task.lot,serial:task.serial}),{code:'wms_combination'});
   await post({kind:'out_cancel',order:held.orderCode,orderId:held.orderId,reason:'withdrawn'});
   await assert.rejects(call(),{code:'wms_checkout_binding'});
   await deny(reviewArgs);assert.equal(await nReviewed(),1);
   const cancelled=await inspectHandoff();assertHandoffNoAuthority(cancelled);
   assert.equal(cancelled.checkpoint,'blocked_review');assert.equal(cancelled.warehouse_phase,'cancelled');
   assert.ok(cancelled.issues.includes('hold_cancelled'));assert.ok(cancelled.issues.includes('reserved_qa_custody_unavailable'));
   assert.equal(await count(),1); // immutable historical record, not renewed authority
 }finally{await writer.end();await handoffReader.end();}
});

test('QA-released manufactured stock cannot be increased by generic found or count variance corrections',async()=>{
 const q=(sql,args)=>pool.query(sql,args);
 const line=(await q(`SELECT l.line_id,l.lpn_id FROM wms_line_balances l JOIN wms_assembly_outputs o ON o.lpn_id=l.lpn_id
   JOIN wms_assembly_quality_releases r ON r.plan_id=o.plan_id WHERE l.serial='MFG-SER1'`)).rows[0];
 assert.ok(line);
 const read=async()=> (await q('SELECT line_id,lpn_id,bin_id,position_event,on_hand,reserved,available FROM wms_line_balances WHERE line_id=$1',[line.line_id])).rows[0];
 const available=async()=> (await q('SELECT available::text FROM wms_commerce_offer_readiness')).rows[0].available;
 const correct=(row,delta,reason)=>post({kind:'adjust',lineId:row.line_id,positionEvent:row.position_event,delta,reason});
 await q('UPDATE wms_assignments SET can_adjust=true WHERE custody_id=$1 AND user_id=$2',[fixture.site,fixture.operator]);
 const prior=await read(),offered=Number(await available());
 assert.equal(prior.on_hand,'1');assert.equal(prior.reserved,'0');assert.equal(prior.available,'1');
 // Legitimate physical loss/damage remains an append-only negative correction.
 await correct(prior,'-1','damage');
 const afterLoss=await read();
 assert.equal(afterLoss.on_hand,'0');assert.equal(afterLoss.available,'0');assert.equal(Number(await available()),offered-1);
 const movesAfterLoss=await countMovements();
 // An ordinary found correction (even a serial that was once present) is not
 // fresh independent QA evidence. No unverified stock may become sellable.
 await assert.rejects(correct(afterLoss,'1','found'),{code:'wms_combination'});
 assert.equal(await countMovements(),movesAfterLoss);
 assert.equal((await read()).on_hand,'0');assert.equal(Number(await available()),offered-1);
 // Direct SQL, using a real authorized operator and otherwise valid ledger
 // movement, is subject to the same provenance decision.
 const forged=await operatorPool.connect();
 try{
   await forged.query('BEGIN');
   const id=(await forged.query(`INSERT INTO wms_operations(custody_id,actor_id,request_id,fingerprint,kind)
     VALUES($1,$2,gen_random_uuid(),decode(repeat('00',32),'hex'),'adjust') RETURNING id`,[fixture.site,staff.userId])).rows[0].id;
   await assert.rejects(forged.query(`INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason,adjustment_line,adjustment_delta)
     VALUES($1,$2,$3,'adjust',$4,$4,'found',$5,1)`,[id,fixture.site,line.lpn_id,afterLoss.bin_id,line.line_id]),{code:'23514'});
 }finally{await forged.query('ROLLBACK');forged.release();}
 // A second reviewer can reconcile verified negative variances normally,
 // but even a dual-approved POSITIVE count is quantity, not product QA.
 const countId=(await post({kind:'count',lineId:line.line_id,positionEvent:afterLoss.position_event})).operationId;
 const observationId=(await post({kind:'observe',countId,observed:'1'})).operationId;
 const reviewer={userId:(await q('SELECT reviewer_id FROM wms_assembly_quality_reviews WHERE plan_id=(SELECT plan_id FROM wms_assembly_outputs WHERE lpn_id=$1)',[line.lpn_id])).rows[0].reviewer_id,country:'HT'};
 await assert.rejects(floor.post(pool,reviewer,fixture.site,{requestId:randomUUID(),kind:'adjust',countId,observationId}),{code:'wms_combination'});
 assert.equal((await q('SELECT status FROM wms_count_status WHERE id=$1',[countId])).rows[0].status,'variance');
 await floor.post(pool,reviewer,fixture.site,{requestId:randomUUID(),kind:'cancel_count',countId,observationId,reason:'recount'});
 assert.equal(await countMovements(),movesAfterLoss);
 assert.equal((await read()).on_hand,'0');assert.equal(Number(await available()),offered-1);
 // A late extra receipt line, mutating a sealed line's initial quantity or
 // relabeling the LPN as supplier inventory cannot manufacture QA stock.
 await assert.rejects(q(`INSERT INTO wms_receipt_lines(custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,kind,sku_id,uom,entered_quantity,book_delta,lot,serial,expires_on,assembly_plan_id)
   SELECT custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,kind,sku_id,uom,entered_quantity,book_delta,lot,'MFG-LATE',expires_on,assembly_plan_id
   FROM wms_receipt_lines WHERE id=$1`,[line.line_id]),{code:'23514'});
 await assert.rejects(q('UPDATE wms_receipt_lines SET book_delta=2 WHERE id=$1',[line.line_id]),{code:'55000'});
 await assert.rejects(q("UPDATE wms_lpns SET receipt_kind='receive',assembly_plan_id=NULL WHERE id=$1",[line.lpn_id]),{code:'55000'});
 await assert.rejects(q('UPDATE wms_movements SET adjustment_delta=1 WHERE id=$1',[afterLoss.position_event]),{code:'55000'});
 assert.equal((await read()).on_hand,'0');assert.equal(Number(await available()),offered-1);
 // Dual-reviewed negative variance on the other serial is still valid and
 // decreases availability without any manufactured output or QA rewrite.
 const second=(await q(`SELECT line_id,position_event FROM wms_line_balances WHERE lpn_id=$1 AND serial='MFG-SER2'`,[line.lpn_id])).rows[0];
 const negativeCount=(await post({kind:'count',...{lineId:second.line_id,positionEvent:second.position_event}})).operationId;
 const negativeObs=(await post({kind:'observe',countId:negativeCount,observed:'0'})).operationId;
 await floor.post(pool,reviewer,fixture.site,{requestId:randomUUID(),kind:'adjust',countId:negativeCount,observationId:negativeObs});
 assert.equal((await q('SELECT status FROM wms_count_status WHERE id=$1',[negativeCount])).rows[0].status,'posted');
 assert.equal((await q('SELECT on_hand FROM wms_line_balances WHERE line_id=$1',[second.line_id])).rows[0].on_hand,'0');
 assert.equal(await countMovements(),movesAfterLoss+1);assert.equal(Number(await available()),offered-2);
 // The new restriction is specifically manufactured provenance. Existing
 // supplier inventory retains its authorized generic correction workflow.
 const ordinaryRow=(await q(`SELECT b.line_id,b.position_event,b.on_hand FROM wms_line_balances b
   JOIN wms_lpns l ON l.id=b.lpn_id WHERE l.receipt_kind='receive' AND b.serial IS NULL AND b.bucket='stock'
   AND b.reserved=0 AND b.available>0 ORDER BY b.line_id LIMIT 1`)).rows[0];
 assert.ok(ordinaryRow);
 await correct(ordinaryRow,'1','found');
 assert.equal((await q('SELECT on_hand FROM wms_line_balances WHERE line_id=$1',[ordinaryRow.line_id])).rows[0].on_hand,String(BigInt(ordinaryRow.on_hand)+1n));
});

test('actual restricted logins cannot inherit ownership, inspect sensitive columns, alter grants or use counterpart lock adapters',async()=>{
  const admin=await pool.query(`SELECT n.nspname,r.rolname,r.rolsuper,r.rolcanlogin FROM pg_namespace n
    JOIN pg_roles r ON r.oid=n.nspowner WHERE n.nspname='public'`);
  assert.deepEqual(admin.rows,[{nspname:'public',rolname:'proof_schema_owner',rolsuper:false,rolcanlogin:false}]);
  for(const [db,login] of [[operatorPool,'proof_operator'],[clientPool,'proof_client']]){
    const r=await db.query(`SELECT current_user::text AS current,session_user::text AS session,
      rolsuper,rolcreaterole,rolcreatedb,rolbypassrls,rolreplication,rolcanlogin,
      pg_has_role(current_user,'proof_schema_owner','MEMBER') AS owner,
      has_schema_privilege(current_user,'public','CREATE') AS creates
      FROM pg_roles WHERE rolname=current_user`);
    assert.deepEqual(r.rows,[{current:login,session:login,rolsuper:false,rolcreaterole:false,rolcreatedb:false,
      rolbypassrls:false,rolreplication:false,rolcanlogin:true,owner:false,creates:false}]);
    for(const sql of [
      'SELECT role FROM users','SELECT totp_enabled FROM users','SELECT user_id FROM businesses',
      'UPDATE wms_assembly_grants SET can_issue_batch=true','UPDATE wms_commerce_grants SET can_bind=true',
      'UPDATE wms_dispatch_grants SET can_plan=true','UPDATE wms_commerce_hold_grants SET can_prepare=true',
      'UPDATE business_products SET is_active=false','UPDATE country_packs SET status=\'active\'',
      'UPDATE currency_minor_units SET exponent=0','DELETE FROM wms_assembly_quality_releases',
      'DELETE FROM wms_movements','TRUNCATE wms_assembly_plans',
      'ALTER TABLE wms_assembly_plans DISABLE TRIGGER ALL','CREATE TABLE public.proof_intruder(id integer)',
      'SET ROLE proof_schema_owner','SELECT wms_check_assembly_quality_header()',
      'SELECT wms_guard_commerce_hold()','SELECT wms_legacy_inventory_fence()',
    ]) await assert.rejects(db.query(sql),{code:'42501'},sql);
    const owned=await db.query(`SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname='public' AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)`);
    assert.equal(owned.rows[0].n,0);
  }
  const funcs=await pool.query(`SELECT p.proname,r.rolname,p.prosecdef,p.proconfig,
    EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_exec
    FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.proname IN
    ('wms_lock_commerce_merchant','wms_lock_commerce_denom','wms_lock_commerce_hold') ORDER BY p.proname`);
  assert.equal(funcs.rows.length,3);
  for(const x of funcs.rows){assert.equal(x.rolname,'proof_schema_owner');assert.equal(x.prosecdef,true);assert.equal(x.public_exec,false);assert.deepEqual(x.proconfig,['search_path=pg_catalog, public, pg_temp']);}
  await assert.rejects(operatorPool.query('SELECT wms_lock_commerce_merchant($1,$2,$3,$4,$5)',[fixture.site,fixture.owner,'HT',2,randomUUID()]),{code:'42501'});
  await assert.rejects(clientPool.query('SELECT wms_lock_commerce_hold($1,$2,$3)',[fixture.site,fixture.operator,'HT']),{code:'42501'});
  await assert.rejects(clientPool.query('INSERT INTO wms_assembly_quality_releases DEFAULT VALUES'),{code:'42501'});
  await assert.rejects(operatorPool.query('INSERT INTO wms_assembly_plans DEFAULT VALUES'),{code:'42501'});
  await assert.rejects(clientPool.query('INSERT INTO wms_movements DEFAULT VALUES'),{code:'42501'});
  await assert.rejects(operatorPool.query('INSERT INTO wms_commerce_offers DEFAULT VALUES'),{code:'42501'});
});

test('lock adapters and repositories deny a genuinely different tenant under restricted runtime logins',async()=>{
  const foreignActor=randomUUID(),foreignMerchant=randomUUID(),tenant=randomUUID(),client=randomUUID(),site=randomUUID();
  await pool.query("INSERT INTO users(id,country) VALUES($1,'HT'),($2,'HT')",[foreignActor,foreignMerchant]);
  await pool.query("INSERT INTO businesses(id,user_id,business_name) VALUES(3,$1,'Other operator'),(4,$2,'Other merchant')",[foreignActor,foreignMerchant]);
  await pool.query("INSERT INTO warehouses(id,code,name,country) VALUES(3,'OTHER','Other site','HT')");
  await pool.query("INSERT INTO wms_tenants(id,operator_business_id) VALUES($1,3)",[tenant]);
  await pool.query("INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES($1,$2,'merchant',4)",[client,tenant]);
  await pool.query("INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,3)",[site,tenant,client]);
  await pool.query("INSERT INTO wms_assignments(custody_id,user_id) VALUES($1,$2)",[site,foreignActor]);
  await pool.query("INSERT INTO wms_dispatch_grants VALUES($1,$2,true,true,true)",[site,foreignActor]);
  await pool.query("INSERT INTO wms_commerce_hold_grants VALUES($1,$2,true)",[site,foreignActor]);
  const b=(await pool.query('SELECT * FROM wms_commerce_bindings')).rows[0];
  const q=(await pool.query('SELECT id FROM wms_commerce_offers ORDER BY revision DESC LIMIT 1')).rows[0];
  const count=(await pool.query('SELECT count(*)::int n FROM wms_commerce_order_holds')).rows[0].n;
  assert.equal((await operatorPool.query('SELECT wms_lock_commerce_hold($1,$2,$3) allowed',[site,fixture.operator,'HT'])).rows[0].allowed,false);
  assert.equal((await operatorPool.query('SELECT wms_lock_commerce_hold($1,$2,$3) allowed',[fixture.site,foreignActor,'HT'])).rows[0].allowed,false);
  assert.equal((await operatorPool.query('SELECT wms_lock_commerce_hold($1,$2,$3) allowed',[site,foreignActor,'HT'])).rows[0].allowed,true);
  assert.equal((await clientPool.query('SELECT wms_lock_commerce_merchant($1,$2,$3,$4,$5) allowed',[site,fixture.owner,'HT',2,b.business_product_id])).rows[0].allowed,false);
  assert.equal((await clientPool.query('SELECT wms_lock_commerce_merchant($1,$2,$3,$4,$5) allowed',[fixture.site,fixture.owner,'HT',4,b.business_product_id])).rows[0].allowed,false);
  assert.equal((await clientPool.query('SELECT * FROM wms_lock_commerce_denom($1,$2,$3,$4,$5)',[site,fixture.owner,'HT',2,b.business_product_id])).rowCount,0);
  const {prepareCommerceOrderHold}=require('../staging/wms/commerceOrderHoldRepository');
  const {draftCommerceOffer}=require('../staging/wms/commerceOfferRepository');
  const request={custodyId:site,productId:b.business_product_id,variantId:b.variant_id,offerId:q.id,requestId:randomUUID(),units:'1',lot:'MFG-LOT1',serial:'MFG-SER1'};
  await assert.rejects(prepareCommerceOrderHold(operatorPool,staff,request),{code:'wms_commerce_scope'});
  await assert.rejects(prepareCommerceOrderHold(operatorPool,{userId:foreignActor,country:'HT'},{...request,custodyId:fixture.site}),{code:'wms_commerce_scope'});
  await assert.rejects(draftCommerceOffer(clientPool,{userId:foreignMerchant,country:'HT',businessId:4},
    {productId:b.business_product_id,requestId:randomUUID(),expectedRevision:3,currency:'HTG',unitMinor:'100'}),{code:'wms_commerce_scope'});
  assert.equal((await pool.query('SELECT count(*)::int n FROM wms_commerce_order_holds')).rows[0].n,count);
});

test('owner-definer row locks preserve transaction-wide grant, product and currency consistency without granting UPDATE',async()=>{
  const b=(await pool.query('SELECT * FROM wms_commerce_bindings')).rows[0];
  await assert.rejects(operatorPool.query('SELECT custody_id FROM wms_dispatch_grants WHERE custody_id=$1 FOR SHARE',[fixture.site]),{code:'42501'});
  await assert.rejects(clientPool.query('SELECT id FROM business_products WHERE id=$1 FOR UPDATE',[b.business_product_id]),{code:'42501'});
  const merchant=await clientPool.connect(),operator=await operatorPool.connect(),admin=await pool.connect();
  const checkBlocked=async(sql,args)=>{
    await admin.query('BEGIN');await admin.query("SET LOCAL lock_timeout='100ms'");
    try{await assert.rejects(admin.query(sql,args),{code:'55P03'});}finally{await admin.query('ROLLBACK');}
  };
  try{
    await merchant.query('BEGIN');
    const args=[fixture.site,fixture.owner,'HT',2,b.business_product_id];
    assert.equal((await merchant.query('SELECT wms_lock_commerce_merchant($1,$2,$3,$4,$5) allowed',args)).rows[0].allowed,true);
    assert.deepEqual((await merchant.query('SELECT * FROM wms_lock_commerce_denom($1,$2,$3,$4,$5)',args)).rows,[{currency_code:'HTG',exponent:2}]);
    await checkBlocked('UPDATE wms_commerce_grants SET can_bind=false WHERE custody_id=$1 AND user_id=$2',[fixture.site,fixture.owner]);
    await checkBlocked('UPDATE business_products SET is_active=false WHERE id=$1',[b.business_product_id]);
    await checkBlocked("UPDATE country_packs SET status='disabled' WHERE code='HT'");
    await checkBlocked("UPDATE currency_minor_units SET exponent=0 WHERE currency_code='HTG'");
    await merchant.query('COMMIT');
    // The normal administrative writer can proceed once locks are released.
    await admin.query('BEGIN');await admin.query("SET LOCAL lock_timeout='100ms'");
    await admin.query('UPDATE business_products SET is_active=false WHERE id=$1',[b.business_product_id]);await admin.query('ROLLBACK');
    await operator.query('BEGIN');
    assert.equal((await operator.query('SELECT wms_lock_commerce_hold($1,$2,$3) allowed',[fixture.site,fixture.operator,'HT'])).rows[0].allowed,true);
    await checkBlocked('UPDATE wms_commerce_hold_grants SET can_prepare=false WHERE custody_id=$1 AND user_id=$2',[fixture.site,fixture.operator]);
    await checkBlocked('UPDATE wms_dispatch_grants SET can_plan=false WHERE custody_id=$1 AND user_id=$2',[fixture.site,fixture.operator]);
    await operator.query('COMMIT');
    await admin.query('BEGIN');await admin.query("SET LOCAL lock_timeout='100ms'");
    await admin.query('UPDATE wms_commerce_hold_grants SET can_prepare=false WHERE custody_id=$1 AND user_id=$2',[fixture.site,fixture.operator]);await admin.query('ROLLBACK');
  }finally{
    for(const db of [merchant,operator,admin]){await db.query('ROLLBACK').catch(()=>{});db.release();}
  }
});
