'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: id } = require('node:crypto');
const { Pool } = require('pg');
const { readCapacityAuthority, readPricingAnchor } = require('../staging/wms/capacityCanonicalEvidence');

const socket = process.env.WMS_CANONICAL_TEST_SOCKET;
assert.match(socket || '', /^\/tmp\/oxsteed-wms-canonical\.[a-zA-Z0-9]+$/);
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 3 });
const operator = id();
const owner = id();
const foreign = id();
const tenant = id();
const client = id();
const custody = id();
const now = new Date().toISOString();

before(async () => {
  await pool.query(`
    ALTER TABLE pricing_rules
      ADD COLUMN fee_type varchar(16), ADD COLUMN rate_bps integer,
      ADD COLUMN max_rate_bps integer, ADD COLUMN flat_minor_usd bigint,
      ADD COLUMN min_minor_usd bigint, ADD COLUMN max_minor_usd bigint`);
  await pool.query(`INSERT INTO users(id,country) VALUES ($1,'HT'),($2,'HT'),($3,'HT')`, [operator, owner, foreign]);
  await pool.query(`INSERT INTO businesses(id,user_id,business_name) VALUES (1,$1,'Operator'),(2,$2,'Merchant')`, [operator, owner]);
  await pool.query(`INSERT INTO warehouses(id,code,name,country) VALUES (1,'HT1','Hub','HT')`);
  await pool.query(`INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1)`, [tenant]);
  await pool.query(`INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES ($1,$2,'merchant',2)`, [client, tenant]);
  await pool.query(`INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES ($1,$2,$3,1)`, [custody, tenant, client]);
  await pool.query(`INSERT INTO wms_assignments(custody_id,user_id,can_adjust,can_review,can_configure)
    VALUES ($1,$2,false,false,true)`, [custody, operator]);
  await pool.query(`INSERT INTO wms_portal_grants(custody_id,user_id,can_request,can_read_charges)
    VALUES ($1,$2,true,true)`, [custody, owner]);
  await pool.query(`INSERT INTO pricing_rules(channel,status,version,country,currency,effective_from,effective_to)
    VALUES ('logistics','active',1,NULL,NULL,$1,NULL)`, ['2020-01-01T00:00:00.000Z']);
});

after(async () => pool.end());

test('operator and merchant authority resolve the same canonical custody intersection', async () => {
  const operatorContext = await readCapacityAuthority(pool, { mode: 'operator', actorId: operator, custodyId: custody, country: 'HT' });
  assert.deepEqual(operatorContext, {
    mode: 'operator', custodyId: custody, tenantId: tenant, clientId: client, warehouseId: 1,
    warehouseCode: 'HT1', country: 'HT', ownerKind: 'merchant', businessId: 2,
    operatorBusinessId: 1, capacityEntitlement: 'not_defined',
  });
  const merchantContext = await readCapacityAuthority(pool, { mode: 'merchant', actorId: owner, custodyId: custody, country: 'HT' });
  assert.deepEqual(merchantContext, { ...operatorContext, mode: 'merchant' });
});

test('wrong actor or country cannot discover custody ownership', async () => {
  await assert.rejects(readCapacityAuthority(pool, { mode: 'operator', actorId: foreign, custodyId: custody, country: 'HT' }),
    error => error.code === 'wms_capacity_scope' && error.status === 404);
  await assert.rejects(readCapacityAuthority(pool, { mode: 'merchant', actorId: owner, custodyId: custody, country: 'US' }),
    error => error.code === 'wms_capacity_scope' && error.status === 404);
});

test('deactivated operator and inactive merchant cannot discover authority despite retained grants',async()=>{
  const access={mode:'operator',actorId:operator,custodyId:custody,country:'HT'};
  await pool.query('UPDATE users SET is_active=false WHERE id=$1',[operator]);
  try{await assert.rejects(readCapacityAuthority(pool,access),{code:'wms_capacity_scope',status:404});}
  finally{await pool.query('UPDATE users SET is_active=true WHERE id=$1',[operator]);}
  await pool.query('UPDATE businesses SET is_active=false WHERE id=2');
  try{
    await assert.rejects(readCapacityAuthority(pool,access),{code:'wms_capacity_scope',status:404});
    await assert.rejects(readCapacityAuthority(pool,{...access,mode:'merchant',actorId:owner}),{code:'wms_capacity_scope',status:404});
  }finally{await pool.query('UPDATE businesses SET is_active=true WHERE id=2');}
});

test('existing pricing registry has no capacity rental channel, so pricing fails closed', async () => {
  await assert.rejects(readPricingAnchor(pool, {
    channel: 'pallet_rental', country: 'HT', currency: 'HTG', at: now,
  }), error => error.code === 'wms_capacity_pricing_unavailable' && error.status === 409);
});

test('a future scoped capacity rule would preserve effective country, currency and version', async () => {
  // Keep the synthetic rule active at this test's explicit evaluation
  // instant, without relying on a particular calendar year.
  const effectiveFrom = new Date(Date.parse(now) - 86400000).toISOString();
  const effectiveTo = new Date(Date.parse(now) + 86400000).toISOString();
  await pool.query(`INSERT INTO pricing_rules(channel,status,version,country,currency,effective_from,effective_to)
    VALUES ('pallet_rental','active',4,'HT','HTG',$1,$2)`, [effectiveFrom, effectiveTo]);
  const anchor = await readPricingAnchor(pool, { channel: 'pallet_rental', country: 'HT', currency: 'HTG', at: now });
  assert.deepEqual(anchor, {
    pricingRuleId: anchor.pricingRuleId, pricingRuleVersion: 4, channel: 'pallet_rental',
    country: 'HT', currency: 'HTG', effectiveFrom,
    effectiveTo, capacityAmountMinor: null, requiresCapacityRateContract: true,
  });
  // Expiry is exclusive; the source must still deny at the exact boundary.
  await assert.rejects(readPricingAnchor(pool, { channel: 'pallet_rental', country: 'HT', currency: 'HTG', at: effectiveTo }),
    error => error.code === 'wms_capacity_pricing_unavailable' && error.status === 409);
});
