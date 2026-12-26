'use strict';

// Group 12 Slice 3f acceptance: Monitor locations (626-630).
// Runs against a dedicated fresh database (credit_statement_test_g12f) so
// slice-local fixtures never pollute the shared credit_statement_test DB.
//
// 626: permitted performance rollup — EXISTS, verified by the survey
//   (`GET /franchise/territory-stats`, KPI grid in
//   `FranchiseTerritoryOpsPage.jsx`); no build, no test here.
// 628: service exception summary (D-327) — a franchise "exception" is a
//   support ticket attached to a territory (D-293: tickets own
//   exceptions, no parallel exception store). The operator links one of
//   their own tickets by ticket number (location optional, must belong
//   to the territory); HQ links any ticket. The summary derives on read.
// 627: per-location health view (D-328) — per-location status, KPIs, and
//   compliance, derived from the open locations plus their linked
//   tickets; operator-facing and territory-scoped.
// 629: open support requests (D-329) — the territory ticket queue: a
//   territory filter over the linked tickets, each carrying its
//   application/location link.
// 630: shift coverage trends (D-330) — a territory-level coverage trend
//   over time, derived from the linked business's staff shifts.

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.GROUP12_SLICE3F_TEST_DATABASE_URL;
if (dbUrl) {
  const url = new URL(dbUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/credit_statement_test_g12f') {
    throw new Error('Group 12 Slice 3f DB tests require the loopback credit_statement_test_g12f database');
  }
  process.env.DATABASE_URL = 'postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test_g12f';
}
// Uploads land in a scratch dir (as in the 3a fixtures), never in the
// shared local upload dir.
process.env.LOCAL_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'g12f-uploads-'));

const mockRoles = new Map();
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = {
      id,
      role: mockRoles.get(id) || 'customer',
      email: req.get('x-test-email') || `g12f-${id}@example.invalid`,
      email_verified: !req.get('x-test-unverified'),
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
jest.mock('../middleware/validateFileUpload', () => (req, res, next) => next());

const describeDb = dbUrl ? describe : describe.skip;

describeDb('Group 12 Slice 3f: Monitor locations (626-630)', () => {
  let db;
  let app;

  beforeAll(async () => {
    process.env.ACCESS_REQUESTS_ENABLED = 'true';
    db = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/franchise', require('../routes/franchise'));
    app.use(require('../middleware/errorHandler').errorHandler);
  });

  afterAll(async () => { await db?.end(); });

  async function addUser(role = 'customer') {
    const id = randomUUID();
    const email = `g12f-${id}@example.invalid`;
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active, onboarding_completed, didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', 'Franchise', 'Fixture', $3, $4, TRUE, TRUE, TRUE, 'verified', NOW())`,
      [id, email, role, role === 'super_admin' ? 'admin' : 'customer'],
    );
    mockRoles.set(id, role);
    return { id, email };
  }

  // Creates an application whose applicant record is `applicant` and
  // whose assigned operator (owner) is `owner`. When owner is omitted
  // the applicant is also the operator, as in the 3c/3d fixtures.
  async function makeApplication(applicant, owner = null) {
    const operator = owner || applicant;
    const created = await request(app)
      .post('/api/franchise/applications')
      .set('x-test-user', applicant.id)
      .send({
        first_name: 'Fran',
        last_name: 'Chise',
        email: applicant.email,
        desired_country: 'US',
        desired_region: 'Texas',
        desired_city: 'Austin',
      })
      .expect(201);
    const applicationId = created.body.application.id;
    const admin = await addUser('super_admin');
    await request(app)
      .patch(`/api/franchise/applications/${applicationId}`)
      .set('x-test-user', admin.id)
      .send({ owner_user_id: operator.id })
      .expect(200);
    return applicationId;
  }

  function applicantDetail(user, applicationId) {
    return request(app)
      .get(`/api/franchise/my-applications/${applicationId}`)
      .set('x-test-user', user.id);
  }

  async function locationIdFor(operator, applicationId) {
    const detail = await applicantDetail(operator, applicationId).expect(200);
    expect(detail.body.locations).toHaveLength(1);
    return detail.body.locations[0].id;
  }

  // Inserts a support ticket directly. When applicationId is given the
  // ticket is already linked to that territory (and optionally one of
  // its locations); otherwise it is an unlinked ticket the operator can
  // attach with the link endpoint.
  async function addTicket(user, {
    applicationId = null,
    locationId = null,
    category = 'general',
    priority = 'normal',
    status = 'open',
    subject = 'Help needed',
  } = {}) {
    const { rows } = await db.query(
      `INSERT INTO support_conversations
         (customer_id, guest_name, guest_email, subject, category, priority, status,
          franchise_application_id, franchise_location_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, case_number AS ticket_number, status, priority, category`,
      [user.id, 'Franchise Fixture', user.email, subject, category, priority, status, applicationId, locationId],
    );
    return rows[0];
  }

  describe('628: service exception summary', () => {
    test('an unlinked territory reports an empty summary', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);

      const summary = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(summary.body.total).toBe(0);
      expect(summary.body.open_count).toBe(0);
      expect(summary.body.open_urgent_count).toBe(0);
      expect(summary.body.closed_count).toBe(0);
      expect(summary.body.oldest_open_at).toBeNull();
      expect(summary.body.by_status).toEqual([]);
      expect(summary.body.by_category).toEqual([]);
      expect(summary.body.by_priority).toEqual([]);
      expect(summary.body.by_location).toEqual([]);
      expect(summary.body.recent_open).toEqual([]);
    });

    test('the operator links their own ticket by number; the summary aggregates it and rides the detail bundle', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const locationId = await locationIdFor(operator, applicationId);
      const ticket = await addTicket(operator, { category: 'technical', priority: 'high' });

      const linked = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/${ticket.ticket_number}/link`)
        .set('x-test-user', operator.id)
        .send({ location_id: locationId })
        .expect(200);
      expect(linked.body.ticket.ticket_number).toBe(ticket.ticket_number);
      expect(linked.body.exception_summary.open_count).toBe(1);
      expect(linked.body.exception_summary.open_urgent_count).toBe(1);

      const summary = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(summary.body.total).toBe(1);
      expect(summary.body.open_count).toBe(1);
      expect(summary.body.by_category).toEqual([{ category: 'technical', count: 1 }]);
      expect(summary.body.by_priority).toEqual([{ priority: 'high', count: 1 }]);
      expect(summary.body.by_status).toEqual([{ status: 'open', count: 1 }]);
      expect(summary.body.by_location).toHaveLength(1);
      expect(summary.body.by_location[0].location_id).toBe(locationId);
      expect(summary.body.by_location[0].open_count).toBe(1);
      expect(summary.body.recent_open).toHaveLength(1);
      expect(summary.body.recent_open[0].ticket_number).toBe(ticket.ticket_number);
      expect(summary.body.recent_open[0].location_id).toBe(locationId);
      expect(summary.body.oldest_open_at).toBeTruthy();

      const detail = await applicantDetail(operator, applicationId).expect(200);
      expect(detail.body.exception_summary.open_count).toBe(1);
      expect(detail.body.exception_summary.total).toBe(1);
    });

    test('resolved tickets close the exception but stay in the totals', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      await addTicket(operator, { applicationId, status: 'resolved', priority: 'urgent' });
      await addTicket(operator, { applicationId, status: 'open', priority: 'low' });

      const summary = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(summary.body.total).toBe(2);
      expect(summary.body.open_count).toBe(1);
      expect(summary.body.closed_count).toBe(1);
      expect(summary.body.open_urgent_count).toBe(0);
    });

    test('linking refuses a stranger ticket, an unknown ticket, and a location from another territory', async () => {
      const operator = await addUser();
      const other = await addUser();
      const applicationId = await makeApplication(operator);
      const otherApplicationId = await makeApplication(other);
      const foreignLocationId = await locationIdFor(other, otherApplicationId);
      const strangerTicket = await addTicket(other);
      const ownTicket = await addTicket(operator);

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/${strangerTicket.ticket_number}/link`)
        .set('x-test-user', operator.id)
        .send({})
        .expect(404)
        .then((res) => expect(res.body.code).toBe('ticket_not_found'));
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/999999/link`)
        .set('x-test-user', operator.id)
        .send({})
        .expect(404)
        .then((res) => expect(res.body.code).toBe('ticket_not_found'));
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/${ownTicket.ticket_number}/link`)
        .set('x-test-user', operator.id)
        .send({ location_id: foreignLocationId })
        .expect(404)
        .then((res) => expect(res.body.code).toBe('location_not_found'));

      // Nothing was linked by the refused attempts.
      const summary = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(summary.body.total).toBe(0);
    });

    test('the operator links an applicant-filed ticket and a stranger ticket tied to a location (G12-B3)', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const applicationId = await makeApplication(applicant, operator);
      const locationId = await locationIdFor(operator, applicationId);
      const applicantTicket = await addTicket(applicant, { category: 'technical' });
      const strangerTicket = await addTicket(stranger, { category: 'technical' });

      // The applicant filed about their own application: associated filer.
      const linkedApplicant = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/${applicantTicket.ticket_number}/link`)
        .set('x-test-user', operator.id)
        .send({})
        .expect(200);
      expect(linkedApplicant.body.ticket.ticket_number).toBe(applicantTicket.ticket_number);

      // A stranger ticket the operator ties to one of their locations.
      const linkedStranger = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/${strangerTicket.ticket_number}/link`)
        .set('x-test-user', operator.id)
        .send({ location_id: locationId })
        .expect(200);
      expect(linkedStranger.body.ticket.ticket_number).toBe(strangerTicket.ticket_number);

      const summary = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(summary.body.total).toBe(2);
    });

    test('unlinking drops the exception and leaves the ticket itself untouched', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const ticket = await addTicket(operator, { applicationId });

      const unlinked = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/${ticket.id}/unlink`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(unlinked.body.exception_summary.total).toBe(0);

      const { rows } = await db.query('SELECT * FROM support_conversations WHERE id = $1', [ticket.id]);
      expect(rows).toHaveLength(1);
      expect(rows[0].franchise_application_id).toBeNull();
      expect(rows[0].status).toBe('open');

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/support-tickets/${ticket.id}/unlink`)
        .set('x-test-user', operator.id)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('ticket_not_found'));
    });

    test('a stranger gets 404, a non-operator applicant 403, HQ reads and links any ticket', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant, operator);
      // Intake is authenticated-only (D-643), so the row is already owned
      // by the applicant.
      const ticket = await addTicket(applicant, { priority: 'urgent' });

      await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', stranger.id)
        .expect(404);
      await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', applicant.id)
        .expect(403)
        .then((res) => expect(res.body.code).toBe('franchise_operator_only'));

      // HQ links the applicant's ticket: the operator then sees it in
      // their territory summary, including tickets filed by others.
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/support-tickets/${ticket.ticket_number}/link`)
        .set('x-test-user', admin.id)
        .send({})
        .expect(200);
      const adminSummary = await request(app)
        .get(`/api/franchise/applications/${applicationId}/exceptions`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(adminSummary.body.open_count).toBe(1);
      expect(adminSummary.body.open_urgent_count).toBe(1);
      expect(adminSummary.body.by_location).toHaveLength(1);
      expect(adminSummary.body.by_location[0].location_id).toBeNull();
      expect(adminSummary.body.by_location[0].location_name).toBeNull();

      const operatorSummary = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/exceptions`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(operatorSummary.body.open_count).toBe(1);
      expect(operatorSummary.body.recent_open[0].requester_name).toBe('Franchise Fixture');

      // HQ unlink clears it again; the admin detail bundle carries it too.
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/support-tickets/${ticket.id}/unlink`)
        .set('x-test-user', admin.id)
        .expect(200);
      const bundle = await request(app)
        .get(`/api/franchise/applications/${applicationId}`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(bundle.body.exception_summary.total).toBe(0);
    });
  });

  describe('627: per-location health view', () => {
    function healthFor(user, applicationId) {
      return request(app)
        .get(`/api/franchise/my-applications/${applicationId}/location-health`)
        .set('x-test-user', user.id);
    }

    async function addMilestone(admin, applicationId, locationId, title) {
      const added = await request(app)
        .post(`/api/franchise/applications/${applicationId}/locations/${locationId}/milestones`)
        .set('x-test-user', admin.id)
        .send({ title })
        .expect(201);
      return added.body.locations[0].milestones[0].id;
    }

    test('a fresh location is attention: not launched, no manager, no milestones yet', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const locationId = await locationIdFor(operator, applicationId);

      const health = await healthFor(operator, applicationId).expect(200);
      expect(health.body.total).toBe(1);
      expect(health.body.healthy).toBe(0);
      expect(health.body.attention).toBe(1);
      expect(health.body.at_risk).toBe(0);
      const location = health.body.locations[0];
      expect(location.id).toBe(locationId);
      expect(location.health).toBe('attention');
      expect(location.reasons).toEqual(expect.arrayContaining(['not_launched', 'no_manager']));
      expect(location.milestones).toEqual({ total: 0, done: 0, blocked: 0 });
      expect(location.services).toEqual({ total: 0, available: 0, unavailable: 0 });
      expect(location.manager).toBeNull();
      expect(location.launch_complete).toBe(false);
      expect(location.exceptions).toEqual({ total: 0, open: 0, open_urgent: 0 });
    });

    test('a blocked milestone makes the location at risk; completing it clears the risk', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const locationId = await locationIdFor(operator, applicationId);
      const milestoneId = await addMilestone(admin, applicationId, locationId, 'Sign the lease');

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/locations/${locationId}/milestones/${milestoneId}/status`)
        .set('x-test-user', operator.id)
        .send({ status: 'blocked' })
        .expect(200);

      const atRisk = await healthFor(operator, applicationId).expect(200);
      expect(atRisk.body.at_risk).toBe(1);
      const location = atRisk.body.locations[0];
      expect(location.health).toBe('at_risk');
      expect(location.reasons).toContain('blocked_milestone');
      expect(location.milestones).toEqual({ total: 1, done: 0, blocked: 1 });

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/locations/${locationId}/milestones/${milestoneId}/status`)
        .set('x-test-user', operator.id)
        .send({ status: 'completed' })
        .expect(200);

      const cleared = await healthFor(operator, applicationId).expect(200);
      expect(cleared.body.locations[0].health).toBe('attention');
      expect(cleared.body.locations[0].reasons).not.toContain('blocked_milestone');
      expect(cleared.body.locations[0].milestones).toEqual({ total: 1, done: 1, blocked: 0 });
    });

    test('an open urgent exception linked to the location makes it at risk; a low one only draws attention', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const locationId = await locationIdFor(operator, applicationId);
      await addTicket(operator, { applicationId, locationId, priority: 'low' });

      const attention = await healthFor(operator, applicationId).expect(200);
      expect(attention.body.locations[0].health).toBe('attention');
      expect(attention.body.locations[0].reasons).toContain('open_exception');
      expect(attention.body.locations[0].reasons).not.toContain('open_urgent_exception');
      expect(attention.body.locations[0].exceptions).toEqual({ total: 1, open: 1, open_urgent: 0 });

      await addTicket(operator, { applicationId, locationId, priority: 'urgent' });
      const atRisk = await healthFor(operator, applicationId).expect(200);
      expect(atRisk.body.locations[0].health).toBe('at_risk');
      expect(atRisk.body.locations[0].reasons).toContain('open_urgent_exception');
      expect(atRisk.body.locations[0].exceptions).toEqual({ total: 2, open: 2, open_urgent: 1 });

      // A ticket linked territory-wide does not sicken a location.
      await addTicket(operator, { applicationId, priority: 'urgent' });
      const still = await healthFor(operator, applicationId).expect(200);
      expect(still.body.locations[0].exceptions).toEqual({ total: 2, open: 2, open_urgent: 1 });
    });

    test('a launched, confirmed, managed location with all services available is healthy', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const locationId = await locationIdFor(operator, applicationId);

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/locations/${locationId}/services`)
        .set('x-test-user', operator.id)
        .send({ service_name: 'Plumbing', available: true })
        .expect(201);
      // Launching a location requires the application itself to be
      // launched (the activation flow is covered by the 3c suite).
      await db.query("UPDATE franchise_applications SET status = 'launched' WHERE id = $1", [applicationId]);
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/locations/${locationId}/launch`)
        .set('x-test-user', operator.id)
        .expect(200);
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/locations/${locationId}/confirm-opening`)
        .set('x-test-user', operator.id)
        .send({ opened_date: '2026-11-24' })
        .expect(201);
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/locations/${locationId}/manager`)
        .set('x-test-user', admin.id)
        .send({ manager_user_id: operator.id })
        .expect(201);

      const health = await healthFor(operator, applicationId).expect(200);
      expect(health.body.healthy).toBe(1);
      const location = health.body.locations[0];
      expect(location.health).toBe('healthy');
      expect(location.reasons).toEqual([]);
      expect(location.launch_complete).toBe(true);
      expect(String(location.opened_date).slice(0, 10)).toBe('2026-11-24');
      expect(location.manager.user_id).toBe(operator.id);
      expect(location.services).toEqual({ total: 1, available: 1, unavailable: 0 });
      expect(location.opening_team_count).toBe(0);

      // Health rides the operator detail bundle and the HQ read.
      const detail = await applicantDetail(operator, applicationId).expect(200);
      expect(detail.body.location_health.healthy).toBe(1);
      const adminHealth = await request(app)
        .get(`/api/franchise/applications/${applicationId}/location-health`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(adminHealth.body.locations[0].health).toBe('healthy');
    });

    test('an unavailable service draws attention with its reason', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const locationId = await locationIdFor(operator, applicationId);

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/locations/${locationId}/services`)
        .set('x-test-user', operator.id)
        .send({ service_name: 'Roofing', available: false, reason: 'No roofer yet' })
        .expect(201);

      const health = await healthFor(operator, applicationId).expect(200);
      const location = health.body.locations[0];
      expect(location.health).toBe('attention');
      expect(location.reasons).toContain('unavailable_service');
      expect(location.services).toEqual({ total: 1, available: 0, unavailable: 1 });
    });

    test('a stranger gets 404 and a non-operator applicant 403 on the health read', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const applicationId = await makeApplication(applicant, operator);
      await db.query('UPDATE franchise_applications SET applicant_user_id = $1 WHERE id = $2', [applicant.id, applicationId]);

      await healthFor(stranger, applicationId).expect(404);
      await healthFor(applicant, applicationId)
        .expect(403)
        .then((res) => expect(res.body.code).toBe('franchise_operator_only'));
    });
  });


  describe('629: open support requests', () => {
    function queueFor(user, applicationId, query = '') {
      return request(app)
        .get(`/api/franchise/my-applications/${applicationId}/support-tickets${query}`)
        .set('x-test-user', user.id);
    }

    test('the queue defaults to open requests, newest first, each carrying its franchise link', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const locationId = await locationIdFor(operator, applicationId);
      const older = await addTicket(operator, { applicationId, locationId, subject: 'Older request', priority: 'low' });
      const newer = await addTicket(operator, { applicationId, subject: 'Newer request', priority: 'high' });
      await addTicket(operator, { applicationId, status: 'resolved', subject: 'Already resolved' });

      const queue = await queueFor(operator, applicationId).expect(200);
      expect(queue.body.application_id).toBe(applicationId);
      expect(queue.body.total).toBe(2);
      expect(queue.body.tickets.map((t) => t.ticket_number)).toEqual([newer.ticket_number, older.ticket_number]);
      const [first, second] = queue.body.tickets;
      expect(first.application_id).toBe(applicationId);
      expect(first.location_id).toBeNull();
      expect(first.location_name).toBeNull();
      expect(first.requester_name).toBe('Franchise Fixture');
      expect(second.location_id).toBe(locationId);
      expect(second.location_name).toBeTruthy();
    });

    test('status=all shows resolved tickets; a concrete status narrows to it; an unknown status is 400', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      await addTicket(operator, { applicationId, status: 'open' });
      await addTicket(operator, { applicationId, status: 'resolved' });
      await addTicket(operator, { applicationId, status: 'closed' });

      expect((await queueFor(operator, applicationId, '?status=all').expect(200)).body.total).toBe(3);
      const resolved = await queueFor(operator, applicationId, '?status=resolved').expect(200);
      expect(resolved.body.total).toBe(1);
      expect(resolved.body.tickets[0].status).toBe('resolved');
      const closed = await queueFor(operator, applicationId, '?status=closed').expect(200);
      expect(closed.body.total).toBe(1);
      await queueFor(operator, applicationId, '?status=bogus')
        .expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_ticket_status'));
    });

    test('the location filter narrows to one location or to territory-wide tickets, and refuses foreign locations', async () => {
      const operator = await addUser();
      const other = await addUser();
      const applicationId = await makeApplication(operator);
      const otherApplicationId = await makeApplication(other);
      const locationId = await locationIdFor(operator, applicationId);
      const foreignLocationId = await locationIdFor(other, otherApplicationId);
      await addTicket(operator, { applicationId, locationId });
      await addTicket(operator, { applicationId });
      await addTicket(other, { applicationId: otherApplicationId, locationId: foreignLocationId });

      const byLocation = await queueFor(operator, applicationId, `?location_id=${locationId}`).expect(200);
      expect(byLocation.body.total).toBe(1);
      expect(byLocation.body.tickets[0].location_id).toBe(locationId);
      const unassigned = await queueFor(operator, applicationId, '?location_id=unassigned').expect(200);
      expect(unassigned.body.total).toBe(1);
      expect(unassigned.body.tickets[0].location_id).toBeNull();
      await queueFor(operator, applicationId, `?location_id=${foreignLocationId}`)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('location_not_found'));
      await queueFor(operator, applicationId, '?location_id=not-a-uuid')
        .expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_location_id'));
    });

    test('another territory queue never leaks across, and HQ reads each per-territory queue', async () => {
      const operator = await addUser();
      const other = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const otherApplicationId = await makeApplication(other);
      await addTicket(operator, { applicationId });
      await addTicket(other, { applicationId: otherApplicationId });

      expect((await queueFor(operator, applicationId).expect(200)).body.total).toBe(1);
      expect((await queueFor(other, otherApplicationId).expect(200)).body.total).toBe(1);

      const hqQueue = await request(app)
        .get(`/api/franchise/applications/${applicationId}/support-tickets`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(hqQueue.body.total).toBe(1);
      expect(hqQueue.body.tickets[0].application_id).toBe(applicationId);
      const hqOther = await request(app)
        .get(`/api/franchise/applications/${otherApplicationId}/support-tickets?status=all`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(hqOther.body.total).toBe(1);
      await request(app)
        .get(`/api/franchise/applications/${applicationId}/support-tickets`)
        .set('x-test-user', operator.id)
        .expect(403);
    });

    test('a stranger gets 404 and a non-operator applicant 403 on the queue', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const applicationId = await makeApplication(applicant, operator);
      await db.query('UPDATE franchise_applications SET applicant_user_id = $1 WHERE id = $2', [applicant.id, applicationId]);

      await queueFor(stranger, applicationId).expect(404);
      await queueFor(applicant, applicationId)
        .expect(403)
        .then((res) => expect(res.body.code).toBe('franchise_operator_only'));
    });

    test('the queue pages with a cursor and reports the true total (G12-B6)', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      await addTicket(operator, { applicationId, subject: 'First' });
      await addTicket(operator, { applicationId, subject: 'Second' });
      await addTicket(operator, { applicationId, subject: 'Third' });

      const first = await queueFor(operator, applicationId, '?limit=2').expect(200);
      expect(first.body.tickets).toHaveLength(2);
      expect(first.body.total).toBe(3);
      expect(first.body.next_before).toBeTruthy();
      const lastId = first.body.tickets[first.body.tickets.length - 1].id;

      const second = await queueFor(operator, applicationId, `?limit=2&before=${lastId}`).expect(200);
      expect(second.body.tickets).toHaveLength(1);
      expect(second.body.total).toBe(3);
      expect(second.body.next_before).toBeNull();
      const firstIds = new Set(first.body.tickets.map((t) => t.id));
      expect(second.body.tickets.every((t) => !firstIds.has(t.id))).toBe(true);

      await queueFor(operator, applicationId, '?before=not-a-uuid')
        .expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_ticket_cursor'));
      await queueFor(operator, applicationId, `?before=${randomUUID()}`)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('ticket_cursor_not_found'));
    });
  });


  describe('630: shift coverage trends', () => {
    function isoDate(offsetDays) {
      const date = new Date();
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() + offsetDays);
      return date.toISOString().slice(0, 10);
    }

    async function addBusiness(owner) {
      const { rows } = await db.query(
        'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
        [owner.id, 'G12f Coverage Business'],
      );
      return rows[0].id;
    }

    async function addShift(businessId, userId, date, cancelled = false) {
      await db.query(
        `INSERT INTO business_staff_shifts (business_id, user_id, shift_date, start_time, end_time, role_label, cancelled_at)
         VALUES ($1, $2, $3, '09:00', '17:00', 'crew', $4)`,
        [businessId, userId, date, cancelled ? new Date().toISOString() : null],
      );
    }

    async function linkBusiness(applicationId, businessId) {
      await db.query('UPDATE franchise_applications SET linked_business_id = $1 WHERE id = $2', [businessId, applicationId]);
    }

    function trendFor(user, applicationId, query = '') {
      return request(app)
        .get(`/api/franchise/my-applications/${applicationId}/coverage-trend${query}`)
        .set('x-test-user', user.id);
    }

    test('without a linked business the trend says so explicitly', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);

      const trend = await trendFor(operator, applicationId).expect(200);
      expect(trend.body.linked_business_id).toBeNull();
      expect(trend.body.days).toEqual([]);
      expect(trend.body.weeks).toEqual([]);
      expect(trend.body.coverage_pct).toBeNull();
      expect(trend.body.from).toBe(isoDate(-27));
      expect(trend.body.to).toBe(isoDate(0));
    });

    test('the default 28-day window buckets into weeks; cancelled shifts never count', async () => {
      const operator = await addUser();
      const other = await addUser();
      const applicationId = await makeApplication(operator);
      const businessId = await addBusiness(operator);
      const otherBusinessId = await addBusiness(other);
      await linkBusiness(applicationId, businessId);

      // Covered: -27, -26, -25 (week 1: 3 of 7), -20 (week 2: 1 of 7),
      // -1 and 0 (week 4: 2 of 7). A cancelled shift on -19 and a shift
      // on another business on -18 must not count.
      await addShift(businessId, operator.id, isoDate(-27));
      await addShift(businessId, operator.id, isoDate(-26));
      await addShift(businessId, operator.id, isoDate(-25));
      await addShift(businessId, operator.id, isoDate(-20));
      await addShift(businessId, operator.id, isoDate(-19), true);
      await addShift(otherBusinessId, other.id, isoDate(-18));
      await addShift(businessId, operator.id, isoDate(-1));
      await addShift(businessId, operator.id, isoDate(0));
      // Two staff on one day: still one covered day, staff 2.
      await addShift(businessId, other.id, isoDate(0));

      const trend = await trendFor(operator, applicationId).expect(200);
      expect(trend.body.linked_business_id).toBe(businessId);
      expect(trend.body.days).toHaveLength(28);
      expect(trend.body.days.filter((d) => d.covered)).toHaveLength(6);
      expect(trend.body.coverage_pct).toBe(21);
      const today = trend.body.days.find((d) => d.date === isoDate(0));
      expect(today).toMatchObject({ shifts: 2, staff: 2, covered: true });
      const cancelledDay = trend.body.days.find((d) => d.date === isoDate(-19));
      expect(cancelledDay).toMatchObject({ shifts: 0, staff: 0, covered: false });
      const foreignDay = trend.body.days.find((d) => d.date === isoDate(-18));
      expect(foreignDay).toMatchObject({ shifts: 0, covered: false });

      expect(trend.body.weeks).toHaveLength(4);
      expect(trend.body.weeks[0]).toMatchObject({ days: 7, covered_days: 3, coverage_pct: 43 });
      expect(trend.body.weeks[1]).toMatchObject({ days: 7, covered_days: 1, coverage_pct: 14 });
      expect(trend.body.weeks[2]).toMatchObject({ days: 7, covered_days: 0, coverage_pct: 0 });
      expect(trend.body.weeks[3]).toMatchObject({ days: 7, covered_days: 2, coverage_pct: 29 });
      expect(trend.body.weeks[0].week_start).toBe(isoDate(-27));
      expect(trend.body.weeks[3].week_end).toBe(isoDate(0));
    });

    test('an explicit from/to window is respected, with a partial final week', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const businessId = await addBusiness(operator);
      await linkBusiness(applicationId, businessId);
      await addShift(businessId, operator.id, isoDate(-9));
      await addShift(businessId, operator.id, isoDate(-5));

      const trend = await trendFor(operator, applicationId, `?from=${isoDate(-9)}&to=${isoDate(0)}`).expect(200);
      expect(trend.body.days).toHaveLength(10);
      expect(trend.body.weeks).toHaveLength(2);
      expect(trend.body.weeks[0]).toMatchObject({ days: 7, covered_days: 2, coverage_pct: 29 });
      expect(trend.body.weeks[1]).toMatchObject({ days: 3, covered_days: 0, coverage_pct: 0 });
      expect(trend.body.coverage_pct).toBe(20);
    });

    test('an invalid range and a range over 93 days are 400', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const businessId = await addBusiness(operator);
      await linkBusiness(applicationId, businessId);

      await trendFor(operator, applicationId, '?from=2026-13-01&to=2026-11-24')
        .expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_coverage_trend_range'));
      await trendFor(operator, applicationId, `?from=${isoDate(-10)}&to=${isoDate(-11)}`)
        .expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_coverage_trend_range'));
      await trendFor(operator, applicationId, `?from=${isoDate(-100)}&to=${isoDate(0)}`)
        .expect(400)
        .then((res) => expect(res.body.code).toBe('coverage_trend_range_too_long'));
    });

    test('a stranger gets 404, a non-operator applicant 403, HQ reads the trend', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant, operator);
      await db.query('UPDATE franchise_applications SET applicant_user_id = $1 WHERE id = $2', [applicant.id, applicationId]);
      const businessId = await addBusiness(operator);
      await linkBusiness(applicationId, businessId);
      await addShift(businessId, operator.id, isoDate(0));

      await trendFor(stranger, applicationId).expect(404);
      await trendFor(applicant, applicationId)
        .expect(403)
        .then((res) => expect(res.body.code).toBe('franchise_operator_only'));
      const adminTrend = await request(app)
        .get(`/api/franchise/applications/${applicationId}/coverage-trend`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(adminTrend.body.coverage_pct).toBe(4);
      expect(adminTrend.body.days).toHaveLength(28);
    });
  });

  describe('626: permitted performance rollup (G12-B4, D-648)', () => {
    // Same as the 3b acceptance describe: the territory-stats route sits
    // behind the franchise capability gate (enforce by default). The
    // grant path is covered by franchiseRouteAccess.test.js; here the
    // gate is off so the rollup values themselves are exercised.
    beforeAll(() => {
      process.env.ACCESS_FRANCHISE_ENFORCEMENT = 'off';
    });

    async function approveApplication(applicationId) {
      await db.query(
        `UPDATE franchise_applications
            SET status = 'approved', acceptance_status = 'accepted'
          WHERE id = $1`,
        [applicationId],
      );
    }

    async function addHelper({ city = 'Austin', state = 'TX', verified = false, rating = 0, reviews = 0 } = {}) {
      const user = await addUser();
      await db.query(
        `INSERT INTO helper_profiles
           (user_id, service_city, service_state, avg_rating, total_reviews,
            is_identity_verified, is_background_checked)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [user.id, city, state, rating, reviews, verified],
      );
      return user;
    }

    async function addJob(client, { city = 'Austin', state = 'TX', status = 'completed', daysAgo = 0 } = {}) {
      const { rows } = await db.query(
        `INSERT INTO jobs (client_id, title, description, status, location_city, location_state, created_at)
         VALUES ($1, 'Fixture job', 'Fixture job', $2, $3, $4, now() - ($5 || ' days')::interval)
         RETURNING id`,
        [client.id, status, city, state, String(daysAgo)],
      );
      return rows[0];
    }

    function statsFor(operator, applicationId) {
      return request(app)
        .get(`/api/franchise/territory-stats?application_id=${applicationId}`)
        .set('x-test-user', operator.id);
    }

    test('helpers are the territory roster, not every helper in the city', async () => {
      const operatorA = await addUser();
      const applicationA = await makeApplication(operatorA);
      await approveApplication(applicationA);
      const locationA = await locationIdFor(operatorA, applicationA);

      // On the team: a verified opening-team member and an accepted invitee.
      const onTeam = await addHelper({ verified: true, rating: 4.8, reviews: 5 });
      await db.query(
        `INSERT INTO franchise_opening_team_members (application_id, helper_user_id, location_id, role)
         VALUES ($1, $2, $3, 'member')`,
        [applicationA, onTeam.id, locationA],
      );
      const invitee = await addHelper({ verified: false, rating: 4.0, reviews: 4 });
      await db.query(
        `INSERT INTO franchise_territory_invitations (application_id, email, status, invite_token, role, invited_by)
         VALUES ($1, $2, 'accepted', $3, 'member', $4)`,
        [applicationA, invitee.email, randomUUID(), operatorA.id],
      );
      // In the same city but on no roster: must not leak into the rollup.
      await addHelper({ verified: true, rating: 5.0, reviews: 9 });
      await addHelper({ city: 'Dallas', state: 'TX', verified: true, rating: 5.0, reviews: 9 });

      const statsA = await statsFor(operatorA, applicationA).expect(200);
      expect(statsA.body.has_territory).toBe(true);
      expect(statsA.body.territory_kpis.helpers_total).toBe(2);
      expect(statsA.body.territory_kpis.helpers_verified).toBe(1);
      expect(statsA.body.territory_kpis.avg_rating).toBe(4.4);
      expect(statsA.body.data_unavailable).toEqual([]);

      // A second operator in the same city, with an empty roster, sees
      // an empty team — not the first operator's helpers.
      const operatorB = await addUser();
      const applicationB = await makeApplication(operatorB);
      await approveApplication(applicationB);
      const statsB = await statsFor(operatorB, applicationB).expect(200);
      expect(statsB.body.territory_kpis.helpers_total).toBe(0);
      expect(statsB.body.territory_kpis.helpers_verified).toBe(0);
      expect(statsB.body.territory_kpis.avg_rating).toBeNull();
    });

    // The g12f database persists between runs, so a jobs test scoped to
    // a fixed city would count jobs left behind by earlier runs. Each
    // run uses its own city, which the application create seeds as the
    // territory's location.
    async function makeApplicationInCity(operator, city) {
      const created = await request(app)
        .post('/api/franchise/applications')
        .set('x-test-user', operator.id)
        .send({
          first_name: 'Fran',
          last_name: 'Chise',
          email: operator.email,
          desired_country: 'US',
          desired_region: 'Texas',
          desired_city: city,
        })
        .expect(201);
      const applicationId = created.body.application.id;
      const admin = await addUser('super_admin');
      await request(app)
        .patch(`/api/franchise/applications/${applicationId}`)
        .set('x-test-user', admin.id)
        .send({ owner_user_id: operator.id })
        .expect(200);
      return applicationId;
    }

    test('jobs are the territory locations with one 30-day window, broken down per location', async () => {
      const operator = await addUser();
      const city = `B4City-${randomUUID().slice(0, 8)}`;
      const applicationId = await makeApplicationInCity(operator, city);
      await approveApplication(applicationId);
      const locationId = await locationIdFor(operator, applicationId);

      await addJob(operator, { city, status: 'completed', daysAgo: 10 });
      // Outside the 30-day window: counts in neither posted nor completed.
      await addJob(operator, { city, status: 'completed', daysAgo: 40 });
      await addJob(operator, { city, status: 'cancelled', daysAgo: 5 });
      await addJob(operator, { city, status: 'in_progress', daysAgo: 0 });
      // Another city entirely: not a territory location, excluded.
      await addJob(operator, { city: 'Dallas', state: 'TX', status: 'completed', daysAgo: 5 });

      const stats = await statsFor(operator, applicationId).expect(200);
      const kpis = stats.body.territory_kpis;
      expect(kpis.jobs_posted_30d).toBe(3);
      expect(kpis.jobs_completed).toBe(1);
      expect(kpis.jobs_active).toBe(1);
      expect(kpis.completion_rate).toBe(50);
      expect(stats.body.locations).toHaveLength(1);
      const loc = stats.body.locations[0];
      expect(loc.location_id).toBe(locationId);
      expect(loc.jobs_posted_30d).toBe(3);
      expect(loc.jobs_completed_30d).toBe(1);
      expect(loc.jobs_cancelled_30d).toBe(1);
      expect(loc.jobs_active).toBe(1);
      expect(loc.completion_rate).toBe(50);
      expect(stats.body.data_unavailable).toEqual([]);
    });

    test('G12-D2: two locations in one city do not double-count the same jobs', async () => {
      const operator = await addUser();
      const city = `D2City-${randomUUID().slice(0, 8)}`;
      const applicationId = await makeApplicationInCity(operator, city);
      await approveApplication(applicationId);
      const firstLocationId = await locationIdFor(operator, applicationId);

      // A second location in the same city, created after the seeded one.
      const { rows: [second] } = await db.query(
        `INSERT INTO franchise_locations (application_id, name, city, region, country, status)
         VALUES ($1, 'Second store', $2, 'Texas', 'US', 'planned')
         RETURNING id`,
        [applicationId, city],
      );
      const secondLocationId = second.id;

      await addJob(operator, { city, status: 'completed', daysAgo: 2 });
      await addJob(operator, { city, status: 'cancelled', daysAgo: 1 });
      await addJob(operator, { city, status: 'in_progress', daysAgo: 0 });

      const stats = await statsFor(operator, applicationId).expect(200);
      expect(stats.body.territory_kpis.jobs_posted_30d).toBe(3);
      expect(stats.body.locations).toHaveLength(2);
      const byId = new Map(stats.body.locations.map((row) => [row.location_id, row]));
      // Each job is attributed once, to the earliest-created location.
      expect(byId.get(firstLocationId).jobs_posted_30d).toBe(3);
      expect(byId.get(firstLocationId).jobs_completed_30d).toBe(1);
      expect(byId.get(firstLocationId).jobs_cancelled_30d).toBe(1);
      expect(byId.get(firstLocationId).jobs_active).toBe(1);
      expect(byId.get(secondLocationId).jobs_posted_30d).toBe(0);
      expect(byId.get(secondLocationId).jobs_completed_30d).toBe(0);
      expect(byId.get(secondLocationId).jobs_active).toBe(0);
      // The per-location rows sum to the territory total, not above it.
      const postedSum = stats.body.locations.reduce((sum, row) => sum + row.jobs_posted_30d, 0);
      expect(postedSum).toBe(stats.body.territory_kpis.jobs_posted_30d);
      expect(stats.body.data_unavailable).toEqual([]);
    });

    test('royalty and marketing-fee accruals surface read-only, scoped to this territory', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      await approveApplication(applicationId);
      const otherOperator = await addUser();
      const otherApplicationId = await makeApplication(otherOperator);
      await approveApplication(otherApplicationId);

      const { rows: agreementRows } = await db.query(
        'SELECT id FROM franchise_agreements WHERE application_id = $1',
        [applicationId],
      );
      expect(agreementRows).toHaveLength(1);
      const agreementId = agreementRows[0].id;
      await db.query(
        `UPDATE franchise_agreements
            SET royalty_bps = 500, marketing_fee_bps = 200,
                marketing_fee_accrued_cents = 1200, currency = 'USD'
          WHERE id = $1`,
        [agreementId],
      );
      const ledgerMeta = JSON.stringify({ application_id: applicationId, agreement_id: agreementId });
      await db.query(
        `INSERT INTO platform_ledger
           (user_id, type, amount_cents, description, metadata, source_type, idempotency_key, created_at)
         VALUES ($1, 'franchise_royalty', 5000, 'Territory royalty', $2::jsonb, 'franchise_royalty', $3, now() - interval '5 days')`,
        [operator.id, ledgerMeta, randomUUID()],
      );
      await db.query(
        `INSERT INTO platform_ledger
           (user_id, type, amount_cents, description, metadata, source_type, idempotency_key, created_at)
         VALUES ($1, 'franchise_royalty', 2000, 'Territory royalty', $2::jsonb, 'franchise_royalty', $3, now() - interval '40 days')`,
        [operator.id, ledgerMeta, randomUUID()],
      );
      // Same owner, another territory's application id: must not count here.
      await db.query(
        `INSERT INTO platform_ledger
           (user_id, type, amount_cents, description, metadata, source_type, idempotency_key, created_at)
         VALUES ($1, 'franchise_royalty', 9000, 'Territory royalty', $2::jsonb, 'franchise_royalty', $3, now() - interval '5 days')`,
        [operator.id, JSON.stringify({ application_id: otherApplicationId }), randomUUID()],
      );
      await db.query(
        `INSERT INTO franchise_marketing_fee_accruals (agreement_id, source_type, source_id, marketing_cents, created_at)
         VALUES ($1, 'job', 'g12b4-fee-recent', 300, now() - interval '5 days'),
                ($1, 'job', 'g12b4-fee-old', 100, now() - interval '40 days')`,
        [agreementId],
      );

      const stats = await statsFor(operator, applicationId).expect(200);
      expect(stats.body.royalties).toEqual({
        royalty_bps: 500,
        marketing_fee_bps: 200,
        royalty_30d_cents: 5000,
        royalty_total_cents: 7000,
        marketing_fee_30d_cents: 300,
        marketing_fee_total_cents: 1200,
        currency_code: 'USD',
      });
      expect(stats.body.data_unavailable).toEqual([]);
    });
  });

  // G12-B9 (D-1329): the member-scoped read — a location manager sees
  // only the locations where they are manager of record, each with its
  // health and its open ticket queue. No new trust model: the manager
  // row is the membership proof.
  describe('G12-B9: member-scoped reads for my locations', () => {
    function myLocationsFor(user) {
      return request(app)
        .get('/api/franchise/my-locations')
        .set('x-test-user', user.id);
    }

    async function assignManager(admin, applicationId, locationId, managerId) {
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/locations/${locationId}/manager`)
        .set('x-test-user', admin.id)
        .send({ manager_user_id: managerId })
        .expect(201);
    }

    test('a manager sees only their own location with its health and open tickets', async () => {
      const operatorOne = await addUser();
      const operatorTwo = await addUser();
      const admin = await addUser('super_admin');
      const applicationOne = await makeApplication(operatorOne);
      const applicationTwo = await makeApplication(operatorTwo);
      const locationOne = await locationIdFor(operatorOne, applicationOne);
      const locationTwo = await locationIdFor(operatorTwo, applicationTwo);
      // The owner is a territory member, so HQ can assign them as manager.
      await assignManager(admin, applicationOne, locationOne, operatorOne.id);
      await assignManager(admin, applicationTwo, locationTwo, operatorTwo.id);
      const openTicket = await addTicket(operatorOne, {
        applicationId: applicationOne, locationId: locationOne, priority: 'high', status: 'open', subject: 'Fridge down',
      });
      await addTicket(operatorOne, {
        applicationId: applicationOne, locationId: locationOne, priority: 'low', status: 'resolved', subject: 'Old leak',
      });
      await addTicket(operatorTwo, {
        applicationId: applicationTwo, locationId: locationTwo, priority: 'normal', status: 'open', subject: 'Other territory',
      });

      const mine = await myLocationsFor(operatorOne).expect(200);
      expect(mine.body.total).toBe(1);
      expect(mine.body.locations).toHaveLength(1);
      const location = mine.body.locations[0];
      expect(location.id).toBe(locationOne);
      expect(location.application_id).toBe(applicationOne);
      // The open high-priority ticket linked to the location makes it
      // at risk (open urgent/high exception), on top of not launched.
      expect(location.health).toBe('at_risk');
      expect(location.reasons).toEqual(expect.arrayContaining(['not_launched', 'open_urgent_exception']));
      expect(location.manager.user_id).toBe(operatorOne.id);
      expect(location.open_tickets).toHaveLength(1);
      expect(location.open_tickets[0].ticket_number).toBe(openTicket.ticket_number);
      expect(location.open_tickets[0].subject).toBe('Fridge down');

      const theirs = await myLocationsFor(operatorTwo).expect(200);
      expect(theirs.body.total).toBe(1);
      expect(theirs.body.locations[0].id).toBe(locationTwo);
      expect(theirs.body.locations[0].open_tickets).toHaveLength(1);
      expect(theirs.body.locations[0].open_tickets[0].subject).toBe('Other territory');
    });

    test('a user who manages nothing sees an empty list', async () => {
      const stranger = await addUser();
      const res = await myLocationsFor(stranger).expect(200);
      expect(res.body).toEqual({ locations: [], total: 0 });
    });

    test('unauthenticated callers are refused', async () => {
      await request(app).get('/api/franchise/my-locations').expect(401);
    });
  });
});
