'use strict';
// D-1279 (BO-A5): the shared readiness function counts Credit as
// launch-ready. The payouts check passes when the Credit rail is on even
// with no Stripe setup, and the launch status page agrees with the
// publish gate because both read the same function.
const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const parsed = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)
    || !/^\/((credit_statement_test|pa_g\d+))$/.test(parsed.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.unmock('pg');
jest.unmock('../db');
const crypto = require('crypto');
const pool = require('../db');
const { loadBusinessSetupReadiness, loadBusinessReadiness } = require('../services/businessSetupReadiness');
const launchService = require('../services/businessOwner/launchService');
const describeDb = raw ? describe : describe.skip;

const ownerId = crypto.randomUUID();
let businessId;

async function payoutsCheck() {
  const readiness = await loadBusinessSetupReadiness(pool, businessId);
  return readiness.checks.find((c) => c.id === 'payouts');
}

describeDb('BO-A5: Credit counts as launch-ready', () => {
  beforeAll(async () => {
    await pool.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified)
      VALUES($1,$2,'x','BO','A5','customer',TRUE,TRUE)`, [ownerId, `boa5-${ownerId}@example.invalid`]);
    const { rows: [b] } = await pool.query(`INSERT INTO businesses(user_id,business_name,business_type,industry_category,
        business_mode,address_city,address_state,address_country,description)
      VALUES($1,'BO-A5 Fixture','Handyman','home_services','services_marketplace','Springfield','OH','US','Fixture description.')
      RETURNING id`, [ownerId]);
    businessId = b.id;
    await pool.query(`INSERT INTO business_services(business_id,name,description,base_price_cents,duration_minutes,is_active,allow_online_booking)
      VALUES($1,'Fixture service','A fixture service description that is long enough.',5000,60,TRUE,FALSE)`, [businessId]);
  });
  afterAll(async () => {
    // The fixture user is left in place: deleting any user from this DB
    // fails with "referential integrity query ... gave unexpected result"
    // (the no-delete RULE on oxsteed_credit_partner_funding_records).
    // Only the owned business rows are removed; the user id is a unique
    // synthetic UUID, so nothing leaks into other suites.
    await pool.query('DELETE FROM business_services WHERE business_id = $1', [businessId]);
    await pool.query('DELETE FROM businesses WHERE id = $1', [businessId]);
    await pool.end();
  });
  beforeEach(() => { delete process.env.FEATURE_RAIL_CREDIT; });
  afterEach(() => { delete process.env.FEATURE_RAIL_CREDIT; });

  test('payouts fails with no Stripe and the Credit rail off, and publish is blocked', async () => {
    expect(await payoutsCheck()).toMatchObject({ complete: false, required: true });
    const readiness = await loadBusinessSetupReadiness(pool, businessId);
    expect(readiness.readyToPublish).toBe(false);
    expect(await loadBusinessReadiness(pool, businessId).then((r) => r.checks.find((c) => c.id === 'category'))).toMatchObject({ complete: true, required: true });
  });

  test('payouts passes on the Credit rail with no Stripe setup, and publish is ready', async () => {
    process.env.FEATURE_RAIL_CREDIT = 'true';
    expect(await payoutsCheck()).toMatchObject({ complete: true, required: true });
    expect((await loadBusinessSetupReadiness(pool, businessId)).readyToPublish).toBe(true);
  });

  test('payouts passes on Stripe setup even with the Credit rail off', async () => {
    await pool.query('UPDATE businesses SET stripe_charges_enabled = TRUE, stripe_payouts_enabled = TRUE WHERE id = $1', [businessId]);
    try {
      expect(await payoutsCheck()).toMatchObject({ complete: true, required: true });
    } finally {
      await pool.query('UPDATE businesses SET stripe_charges_enabled = FALSE, stripe_payouts_enabled = FALSE WHERE id = $1', [businessId]);
    }
  });

  // BOR-A2 (D-2032): the publish gate must not count a service the launch
  // checklist would reject. A paused, under-described, unpriced or
  // duration-less only service leaves nothing orderable, so publish stays
  // blocked even with payouts ready.
  test('BOR-A2: publish blocked when the only service is paused or unpublishable', async () => {
    process.env.FEATURE_RAIL_CREDIT = 'true';
    const svc = async (set) => pool.query(`UPDATE business_services SET ${set} WHERE business_id=$1`, [businessId]);
    const serviceCheck = async () => (await loadBusinessSetupReadiness(pool, businessId)).checks.find((c) => c.id === 'service');
    try {
      await svc('paused_at = NOW(), paused_until = NULL');
      expect(await serviceCheck()).toMatchObject({ complete: false, required: true });
      expect((await loadBusinessSetupReadiness(pool, businessId)).readyToPublish).toBe(false);
      const launch = await launchService.readiness(businessId);
      expect(launch.status).not.toBe('ready_to_publish');
      await svc('paused_at = NULL, description = $2'.replace('$2', "'Too short.'"));
      expect((await serviceCheck()).complete).toBe(false);
      await svc("description = 'A fixture service description that is long enough.', base_price_cents = 0, price = 0");
      expect((await serviceCheck()).complete).toBe(false);
      await svc('base_price_cents = 5000, duration_minutes = NULL, duration = NULL');
      expect((await serviceCheck()).complete).toBe(false);
      await svc('duration_minutes = 60');
      expect((await serviceCheck()).complete).toBe(true);
      expect((await loadBusinessSetupReadiness(pool, businessId)).readyToPublish).toBe(true);
    } finally {
      await svc("paused_at = NULL, paused_until = NULL, description = 'A fixture service description that is long enough.', base_price_cents = 5000, duration_minutes = 60");
    }
  });

  test('launch status agrees with the publish gate on the Credit rail', async () => {
    process.env.FEATURE_RAIL_CREDIT = 'true';
    const out = await launchService.readiness(businessId);
    expect(out.verification.find((c) => c.key === 'payouts')).toMatchObject({ ok: true, required: true });
    expect(out.verification.find((c) => c.key === 'category')).toMatchObject({ ok: true, required: true });
    expect(out.status).toBe('ready_to_publish');
  });
});
