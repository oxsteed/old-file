'use strict';

// Franchise remainder (D-2441..D-2446): B5 list pagination, B7
// duplicate/promotion races, B9 actor PII, A3 capital currency, A5
// notices, B6 candidate promotion, sweep C escalations list and
// training-escalation own-scope. Real migrated schema and routes.

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const canRun = (() => {
  try {
    const url = new URL(dbUrl);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && url.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (canRun) process.env.DATABASE_URL = dbUrl;

const mockRoles = new Map();
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = {
      id,
      role: mockRoles.get(id) || 'customer',
      email: req.get('x-test-email') || `ffind-${id}@example.invalid`,
      email_verified: true,
    };
    return next();
  };
  return { authenticate, authenticateIfPresent: (req, res, next) => (
    req.get('x-test-user') ? authenticate(req, res, next) : next()
  ) };
});
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, res, next) => {
    if (req.user?.role !== 'super_admin') return res.sendStatus(403);
    req.isSuper = true;
    return next();
  },
  requirePermission: () => (req, res, next) => next(),
  hasGlobalGrant: async () => false,
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
  sendEmailOrThrow: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../growth/emit', () => ({
  emitDomainEvent: jest.fn().mockResolvedValue(undefined),
  commerceEventProps: (value) => value,
}));

const describeDb = canRun ? describe : describe.skip;

describeDb('franchise findings checkpoint D-2394..D-2397', () => {
  let db;
  let app;
  const userIds = [];
  const applicationIds = [];

  beforeAll(async () => {
    process.env.ACCESS_REQUESTS_ENABLED = 'true';
    db = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/franchise', require('../routes/franchise'));
    app.use(require('../middleware/errorHandler').errorHandler);
  });

  afterAll(async () => {
    if (db) {
      for (const id of applicationIds) {
        await db.query('DELETE FROM franchise_applications WHERE id = $1', [id]).catch(() => {});
      }
      for (const id of userIds) {
        await db.query('DELETE FROM users WHERE id = $1', [id]).catch(() => {});
      }
      await db.end();
    }
  });

  async function addUser(role = 'customer') {
    const id = randomUUID();
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active, onboarding_completed, didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', 'Fran', 'Fixture', $3, $4, TRUE, TRUE, TRUE, 'verified', NOW())`,
      [id, `ffind-${id}@example.invalid`, role, role === 'super_admin' ? 'admin' : 'customer'],
    );
    mockRoles.set(id, role);
    userIds.push(id);
    return id;
  }

  async function makeTerritory() {
    const admin = await addUser('super_admin');
    const operator = await addUser();
    const member = await addUser();
    const created = await request(app)
      .post('/api/franchise/applications')
      .set('x-test-user', operator)
      .send({
        first_name: 'Fran', last_name: 'Chise',
        email: `ffind-${operator}@example.invalid`,
        desired_country: 'US', desired_region: 'Texas', desired_city: 'Austin',
      })
      .expect(201);
    const applicationId = created.body.application.id;
    applicationIds.push(applicationId);
    await db.query(
      `INSERT INTO franchise_territory_invitations (application_id, email, role, invite_token, status, expires_at)
       VALUES ($1, $2, 'member', $3, 'accepted', NOW() + INTERVAL '14 days')`,
      [applicationId, `ffind-${member}@example.invalid`, randomUUID().replace(/-/g, '')],
    );
    return { admin, operator, member, applicationId };
  }

  test('D-2443 A3: capital currency stamps at intake, validates, HQ corrects', async () => {
    const operator = await addUser();
    const bad = await request(app)
      .post('/api/franchise/applications')
      .set('x-test-user', operator)
      .send({
        first_name: 'Fran', last_name: 'Chise',
        email: `ffind-${operator}@example.invalid`,
        desired_country: 'HT', desired_city: 'Port-au-Prince',
        available_capital: 50000, capital_currency: 'gourde',
      });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('invalid_capital_currency');

    const created = await request(app)
      .post('/api/franchise/applications')
      .set('x-test-user', operator)
      .send({
        first_name: 'Fran', last_name: 'Chise',
        email: `ffind-${operator}@example.invalid`,
        desired_country: 'HT', desired_city: 'Port-au-Prince',
        available_capital: 50000, liquid_capital: 20000, capital_currency: 'htg',
      })
      .expect(201);
    const applicationId = created.body.application.id;
    applicationIds.push(applicationId);
    expect(created.body.application.capital_currency).toBe('HTG');
    expect(Number(created.body.application.available_capital_cents)).toBe(5000000);

    const mine = await request(app)
      .get('/api/franchise/my-applications')
      .set('x-test-user', operator).expect(200);
    expect(mine.body.applications[0].capital_currency).toBe('HTG');
    expect(mine.body.total).toBe(1);
    expect(mine.body.has_more).toBe(false);

    const admin = await addUser('super_admin');
    const patched = await request(app)
      .patch(`/api/franchise/applications/${applicationId}`)
      .set('x-test-user', admin)
      .send({ capital_currency: 'eur' })
      .expect(200);
    expect(patched.body.application.capital_currency).toBe('EUR');
    const badPatch = await request(app)
      .patch(`/api/franchise/applications/${applicationId}`)
      .set('x-test-user', admin)
      .send({ capital_currency: 'EURO' });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.code).toBe('invalid_capital_currency');
  });

  test('D-2441/D-2442 B5/B9: candidate list pages honestly and strips actor PII for operator', async () => {
    const { admin, operator, applicationId } = await makeTerritory();
    for (const name of ['North', 'South', 'East']) {
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/candidate-locations`)
        .set('x-test-user', operator)
        .send({ proposed_name: `Austin ${name}`, city: 'Austin', region: 'Texas', country: 'US' })
        .expect(201);
    }
    const page1 = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/candidate-locations?limit=2&offset=0`)
      .set('x-test-user', operator).expect(200);
    expect(page1.body.candidate_locations).toHaveLength(2);
    expect(page1.body.total).toBe(3);
    expect(page1.body.limit).toBe(2);
    expect(page1.body.has_more).toBe(true);
    expect(page1.body.candidate_locations[0].proposer_email).toBeUndefined();
    expect(page1.body.candidate_locations[0].proposed_by_name).toBe('Fran Fixture');

    const page2 = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/candidate-locations?limit=2&offset=2`)
      .set('x-test-user', operator).expect(200);
    expect(page2.body.candidate_locations).toHaveLength(1);
    expect(page2.body.has_more).toBe(false);

    const hq = await request(app)
      .get(`/api/franchise/applications/${applicationId}/candidate-locations?limit=1`)
      .set('x-test-user', admin).expect(200);
    expect(hq.body.candidate_locations[0].proposer_email).toContain('@example.invalid');

    // Sweep C: escalations list used to 500 on an undefined variable.
    const escalations = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/escalations`)
      .set('x-test-user', operator).expect(200);
    expect(escalations.body.total).toBe(0);
    expect(escalations.body.has_more).toBe(false);
  });

  test('D-2444/D-2445 B6/A5: approved candidate promotes exactly once with notice', async () => {
    const { admin, operator, applicationId } = await makeTerritory();
    const created = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/candidate-locations`)
      .set('x-test-user', operator)
      .send({ proposed_name: 'Austin North', city: 'Austin', region: 'Texas', country: 'US' })
      .expect(201);
    const candidateId = created.body.candidate_location.id;

    const early = await request(app)
      .post(`/api/franchise/applications/${applicationId}/candidate-locations/${candidateId}/promote`)
      .set('x-test-user', admin);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('candidate_not_approved');

    await request(app)
      .patch(`/api/franchise/my-applications/${applicationId}/candidate-locations/${candidateId}`)
      .set('x-test-user', operator).send({ status: 'shortlisted' }).expect(200);
    await request(app)
      .patch(`/api/franchise/applications/${applicationId}/candidate-locations/${candidateId}`)
      .set('x-test-user', admin).send({ status: 'approved' }).expect(200);

    const { sendNotification } = require('../services/notificationService');
    sendNotification.mockClear();
    const promoted = await request(app)
      .post(`/api/franchise/applications/${applicationId}/candidate-locations/${candidateId}/promote`)
      .set('x-test-user', admin).expect(201);
    expect(promoted.body.location.name).toBe('Austin North');
    expect(promoted.body.location.candidate_location_id).toBe(candidateId);
    expect(promoted.body.candidate_locations.candidate_locations[0].promoted_location_id)
      .toBe(promoted.body.location.id);
    const types = sendNotification.mock.calls.map((c) => c[0].type);
    expect(types).toContain('franchise_candidate_promoted');

    const again = await request(app)
      .post(`/api/franchise/applications/${applicationId}/candidate-locations/${candidateId}/promote`)
      .set('x-test-user', admin);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('candidate_already_promoted');
    expect(again.body.location_id).toBe(promoted.body.location.id);
    const { rows } = await db.query(
      'SELECT COUNT(*)::int AS n FROM franchise_locations WHERE candidate_location_id = $1',
      [candidateId]);
    expect(rows[0].n).toBe(1);
  });

  test('D-2444/D-2445 B7/A5: HQ add-location refuses duplicates and notifies operator', async () => {
    const { admin, applicationId } = await makeTerritory();
    const { sendNotification } = require('../services/notificationService');
    sendNotification.mockClear();
    await request(app)
      .post(`/api/franchise/applications/${applicationId}/locations`)
      .set('x-test-user', admin)
      .send({ name: 'Austin Central', city: 'Austin', region: 'Texas', country: 'US' })
      .expect(201);
    const types = sendNotification.mock.calls.map((c) => c[0].type);
    expect(types).toContain('franchise_location_added');

    const duplicate = await request(app)
      .post(`/api/franchise/applications/${applicationId}/locations`)
      .set('x-test-user', admin)
      .send({ name: 'austin central', city: 'Austin', region: 'Texas', country: 'US' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('location_duplicate');
  });

  test('sweep C: member training-escalation list is own-scope only', async () => {
    const { operator, member, applicationId } = await makeTerritory();
    await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/training-escalations`)
      .set('x-test-user', operator)
      .send({ member_user_id: operator, module_title: 'Food safety', reason: 'Operator escalation' })
      .expect(201);
    const memberList = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/training-escalations`)
      .set('x-test-user', member).expect(200);
    expect(memberList.body.total).toBe(0);
    expect(memberList.body.training_escalations).toHaveLength(0);
    const operatorList = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/training-escalations`)
      .set('x-test-user', operator).expect(200);
    expect(operatorList.body.total).toBe(1);
    expect(operatorList.body.training_escalations[0].member_email).toBeUndefined();
  });
});
