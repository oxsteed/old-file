'use strict';

// D-2291 consultant pricing denomination, DB leg (coordinator runs:
// ACCESS_TEST_DATABASE_URL against the disposable test database after
// migrations). Covers the stored currency, the FX-converted
// eligibility gate failing closed without a posted rate, and the
// proposal allowlist / free-flag constraint.

jest.unmock('pg');
jest.unmock('../utils/transaction');

const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.ACCESS_TEST_DATABASE_URL;
if (dbUrl) {
  const url = new URL(dbUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || !/^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname)) {
    throw new Error('Consultant pricing DB tests require a loopback disposable database');
  }
  process.env.DATABASE_URL = dbUrl;
}

jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = {
      id,
      role: 'customer',
      email: req.get('x-test-email') || `pricing-user-${id}@example.invalid`,
      email_verified: true,
    };
    return next();
  };
  return { authenticate, authenticateIfPresent: (req, res, next) => (
    req.get('x-test-user') ? authenticate(req, res, next) : next()
  ) };
});
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
  sendEmailOrThrow: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const describeDb = dbUrl ? describe : describe.skip;

describeDb('D-2291 consultant pricing denomination', () => {
  let db;
  let app;

  beforeAll(async () => {
    db = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/consulting/contractor', require('../routes/consultantNetwork'));
  });

  afterAll(async () => {
    // Leave the shared FX table as found for sibling suites.
    await db?.query("DELETE FROM credit_station_fx_rates WHERE base_currency = 'USD' AND quote_currency = 'HTG'");
    await db?.end();
  });

  async function addConsultant() {
    const id = randomUUID();
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active, onboarding_completed)
       VALUES ($1, $2, 'x', 'Casey', 'Fixture', 'customer', 'consultant', TRUE, TRUE, TRUE)`,
      [id, `pricing-user-${id}@example.invalid`],
    );
    await db.query(
      `INSERT INTO consultant_contractor_profiles
         (user_id, headline, bio, home_country, coverage_countries, languages, specialties,
          approval_status, is_active, default_oxsteed_cut_bps, accepts_new_referrals, active_referral_limit)
       VALUES ($1, 'Bakery consultant', 'Bio', 'HT', ARRAY['HT'], ARRAY['ht'], ARRAY['Operations'],
               'approved', TRUE, 2000, TRUE, 12)`,
      [id],
    );
    await db.query(
      `INSERT INTO access_grants (user_id, capability, subject_type, subject_key, status, provenance, policy_version)
       VALUES ($1, 'consultant.accept_paying_clients', 'self', 'self', 'active', 'legacy_backfill', 'consultant-policy-1')`,
      [id],
    );
    // Bookable availability for the capacity leg of eligibility.
    await db.query(
      `INSERT INTO consultant_availability (consultant_id, day_of_week, start_time, end_time, is_active)
       SELECT $1, d, '00:00', '23:59', TRUE FROM generate_series(0, 6) AS d`,
      [id],
    );
    return id;
  }

  const profileBody = {
    headline: 'Bakery consultant',
    bio: 'Bio',
    home_country: 'HT',
    coverage_countries: ['HT'],
    languages: ['ht'],
    specialties: ['Operations'],
    default_oxsteed_cut_bps: 2000,
    active_referral_limit: 12,
  };

  test('existing rows carry USD; a fake currency is refused before any write', async () => {
    const consultant = await addConsultant();
    const { rows: [row] } = await db.query(
      'SELECT minimum_package_price_currency FROM consultant_contractor_profiles WHERE user_id = $1',
      [consultant],
    );
    expect(row.minimum_package_price_currency).toBe('USD');

    const res = await request(app)
      .put('/api/consulting/contractor/profile')
      .set('x-test-user', consultant)
      .send({ ...profileBody, minimum_package_price_cents: 50000, minimum_package_price_currency: 'XXX' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('minimum_package_currency_unsupported');
  });

  test('HTG minimum without a posted rate fails closed on save and at the gate', async () => {
    const consultant = await addConsultant();
    await db.query("DELETE FROM credit_station_fx_rates WHERE base_currency = 'USD' AND quote_currency = 'HTG'");

    const res = await request(app)
      .put('/api/consulting/contractor/profile')
      .set('x-test-user', consultant)
      .send({ ...profileBody, minimum_package_price_cents: 50000, minimum_package_price_currency: 'HTG' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('minimum_package_fx_rate_missing');

    // Even a directly stored HTG minimum is not matchable with no rate.
    await db.query(
      `UPDATE consultant_contractor_profiles
          SET minimum_package_price_cents = 50000, minimum_package_price_currency = 'HTG'
        WHERE user_id = $1`,
      [consultant],
    );
    const { checkConsultantEligibility } = require('../services/consultantEligibility');
    const gate = await checkConsultantEligibility(db, consultant, {
      requireAccepting: true, requireCapacity: true,
      packagePriceCents: 10000, packagePriceCurrency: 'USD',
    });
    expect(gate.eligible).toBe(false);
    expect(gate.code).toBe('consultant_minimum_package_fx_missing');
  });

  test('with USD/HTG posted, the HTG minimum saves and converts at the gate', async () => {
    const consultant = await addConsultant();
    await db.query(
      `INSERT INTO credit_station_fx_rates (base_currency, quote_currency, rate_micros, spread_bps)
       VALUES ('USD', 'HTG', 130000000, 0)
       ON CONFLICT (base_currency, quote_currency)
       DO UPDATE SET rate_micros = EXCLUDED.rate_micros`,
    );

    // HTG 500.00 minimum: above the converted USD 100 floor
    // (HTG 13,000.00), so it is raised to the floor equivalent.
    const res = await request(app)
      .put('/api/consulting/contractor/profile')
      .set('x-test-user', consultant)
      .send({ ...profileBody, minimum_package_price_cents: 50000, minimum_package_price_currency: 'HTG' });
    expect(res.status).toBe(200);
    expect(res.body.profile.minimum_package_price_currency).toBe('HTG');
    expect(Number(res.body.profile.minimum_package_price_cents)).toBe(1300000);

    const { checkConsultantEligibility } = require('../services/consultantEligibility');
    const atFloor = await checkConsultantEligibility(db, consultant, {
      requireAccepting: true, requireCapacity: true,
      packagePriceCents: 10000, packagePriceCurrency: 'USD',
    });
    expect(atFloor.eligible).toBe(true);
    const below = await checkConsultantEligibility(db, consultant, {
      requireAccepting: true, requireCapacity: true,
      packagePriceCents: 9999, packagePriceCurrency: 'USD',
    });
    expect(below.eligible).toBe(false);
    expect(below.code).toBe('consultant_minimum_package');
  });

  test('proposal fake currency and zero-without-free are refused; explicit free stores', async () => {
    const consultant = await addConsultant();
    const client = randomUUID();
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active, onboarding_completed)
       VALUES ($1, $2, 'x', 'Casey', 'Client', 'customer', 'customer', TRUE, TRUE, TRUE)`,
      [client, `pricing-client-${client}@example.invalid`],
    );
    const { rows: [referral] } = await db.query(
      `INSERT INTO consulting_requests
         (user_id, email, first_name, last_name, phone, skill_description, target_market,
          consultant_assigned_id, consultant_assignment_status)
       VALUES ($1, $2, 'Casey', 'Client', '555-0100', 'Launch a bakery', 'Local customers', $3, 'assigned')
       RETURNING id`,
      [client, `pricing-client-${client}@example.invalid`, consultant],
    );

    const fake = await request(app)
      .post(`/api/consulting/contractor/referrals/${referral.id}/proposals`)
      .set('x-test-user', consultant)
      .send({ title: 'Engagement', price_cents: 10000, currency: 'XXX' });
    expect(fake.status).toBe(400);
    expect(fake.body.code).toBe('proposal_currency_unsupported');

    const zero = await request(app)
      .post(`/api/consulting/contractor/referrals/${referral.id}/proposals`)
      .set('x-test-user', consultant)
      .send({ title: 'Engagement', price_cents: 0, currency: 'HTG' });
    expect(zero.status).toBe(400);
    expect(zero.body.code).toBe('proposal_price_must_be_positive');

    const free = await request(app)
      .post(`/api/consulting/contractor/referrals/${referral.id}/proposals`)
      .set('x-test-user', consultant)
      .send({ title: 'Engagement', price_cents: 0, currency: 'HTG', is_free: true });
    expect(free.status).toBe(201);
    expect(free.body.proposal.is_free).toBe(true);
    expect(free.body.proposal.currency).toBe('HTG');
  });
});
