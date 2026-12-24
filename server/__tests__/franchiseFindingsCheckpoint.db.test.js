'use strict';

// Franchise findings checkpoint (D-2394..D-2397): agreement bps
// bounds and exclusivity tri-state with operator notice (G12S-A2),
// member own-scope read-back for policy questions, training
// escalations, and manager remediations (G12S-B4), candidate edit
// territory check (G12S-B6), re-waive refusal and past due-date edit
// refusal (G12S-A4, G12R-A5 residual). Real migrated schema and routes.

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

  test('G12S-A2: bps bounds, combined cap, exclusivity tri-state, operator notice', async () => {
    const { admin, applicationId } = await makeTerritory();
    const put = (body) => request(app)
      .put(`/api/franchise/applications/${applicationId}/agreement`)
      .set('x-test-user', admin).send(body);

    const over = await put({ royalty_bps: 50000 });
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('invalid_agreement_bps');

    await put({ royalty_bps: 600, marketing_fee_bps: 200, territory_exclusive: true }).expect(200);
    // Combined merged rate above 100% refuses even editing one leg.
    const combined = await put({ royalty_bps: 9900 });
    expect(combined.status).toBe(400);
    expect(combined.body.code).toBe('invalid_agreement_bps');
    // Omitted exclusivity keeps the stored value.
    const notesOnly = await put({ notes: 'reviewed' }).expect(200);
    expect(notesOnly.body.agreement.territory_exclusive).toBe(true);
    expect(notesOnly.body.agreement.royalty_bps).toBe(600);
    // Non-boolean exclusivity refuses instead of silently flipping.
    const badExclusive = await put({ territory_exclusive: 'yes' });
    expect(badExclusive.status).toBe(400);
    expect(badExclusive.body.code).toBe('invalid_agreement_exclusivity');
    // Economics change notifies the operator.
    const { sendNotification } = require('../services/notificationService');
    sendNotification.mockClear();
    await put({ royalty_bps: 700 }).expect(200);
    const types = sendNotification.mock.calls.map((c) => c[0].type);
    expect(types).toContain('franchise_agreement_updated');
  });

  test('G12S-A4: re-waive refuses and keeps the original waiver record', async () => {
    const { admin, applicationId } = await makeTerritory();
    const collect = (body) => request(app)
      .post(`/api/franchise/applications/${applicationId}/agreement/collect-fee`)
      .set('x-test-user', admin).send(body);
    await collect({ waived: true, reason: 'pilot territory' }).expect(200);
    const again = await collect({ waived: true, reason: 'overwrite attempt' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('fee_already_waived');
    const { rows } = await db.query(
      'SELECT initial_fee_waived_reason FROM franchise_agreements WHERE application_id = $1',
      [applicationId]);
    expect(rows[0].initial_fee_waived_reason).toBe('pilot territory');
  });

  test('G12S-B4: member creates and reads back own policy question and training escalation only', async () => {
    const { operator, member, applicationId } = await makeTerritory();
    // Operator asks first so the territory list is not only the member's.
    await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/policy-questions`)
      .set('x-test-user', operator)
      .send({ subject: 'Operator question', question: 'Operator only?' })
      .expect(201);
    const memberAsk = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/policy-questions`)
      .set('x-test-user', member)
      .send({ subject: 'Member question', question: 'Mine?' })
      .expect(201);
    expect(memberAsk.body.total).toBe(1);
    expect(memberAsk.body.policy_questions[0].subject).toBe('Member question');

    const memberList = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/policy-questions`)
      .set('x-test-user', member).expect(200);
    expect(memberList.body.total).toBe(1);
    const operatorList = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/policy-questions`)
      .set('x-test-user', operator).expect(200);
    expect(operatorList.body.total).toBe(2);

    const memberEscalation = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/training-escalations`)
      .set('x-test-user', member)
      .send({ module_title: 'Food safety', reason: 'No session scheduled' })
      .expect(201);
    expect(memberEscalation.body.total).toBe(1);
    const memberEscalations = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/training-escalations`)
      .set('x-test-user', member).expect(200);
    expect(memberEscalations.body.total).toBe(1);
    expect(memberEscalations.body.training_escalations[0].member_user_id).toBe(member);
  });

  test('G12S-B4: manager-only remediation owner sees the assignment in my-remediations', async () => {
    const { operator, applicationId } = await makeTerritory();
    const manager = await addUser();
    const { rows: [location] } = await db.query(
      `INSERT INTO franchise_locations (application_id, name, status)
       VALUES ($1, 'Austin One', 'planned') RETURNING id`, [applicationId]);
    await db.query(
      `INSERT INTO franchise_location_managers (application_id, location_id, manager_user_id)
       VALUES ($1, $2, $3)`, [applicationId, location.id, manager]);
    const { rows: [ticket] } = await db.query(
      `INSERT INTO support_conversations (customer_id, guest_name, guest_email, subject, category, status, franchise_application_id)
       VALUES ($1, 'Fran', $2, 'Broken sign', 'general', 'open', $3) RETURNING id`,
      [operator, `ffind-${operator}@example.invalid`, applicationId]);
    await db.query(
      `INSERT INTO franchise_remediations (application_id, ticket_id, owner_user_id, due_date, assigned_by)
       VALUES ($1, $2, $3, CURRENT_DATE + 7, $4)`,
      [applicationId, ticket.id, manager, operator]);
    const mine = await request(app)
      .get('/api/franchise/my-remediations')
      .set('x-test-user', manager).expect(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.remediations[0].ticket_id).toBe(ticket.id);
  });

  test('G12S-B6: candidate edit cannot move outside the territory', async () => {
    const { operator, applicationId } = await makeTerritory();
    await db.query(
      `INSERT INTO franchise_territory_areas (application_id, area_type, country, region, city)
       VALUES ($1, 'included', 'US', 'Texas', 'Austin')`, [applicationId]);
    const created = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/candidate-locations`)
      .set('x-test-user', operator)
      .send({ proposed_name: 'Austin North', city: 'Austin', region: 'Texas', country: 'US' })
      .expect(201);
    const candidateId = created.body.candidate_location.id;
    const moved = await request(app)
      .patch(`/api/franchise/my-applications/${applicationId}/candidate-locations/${candidateId}`)
      .set('x-test-user', operator)
      .send({ city: 'Dallas' });
    expect(moved.status).toBe(409);
    expect(moved.body.code).toBe('candidate_outside_territory');
    // A notes-only edit still works.
    await request(app)
      .patch(`/api/franchise/my-applications/${applicationId}/candidate-locations/${candidateId}`)
      .set('x-test-user', operator)
      .send({ notes: 'near transit' })
      .expect(200);
  });

  test('G12R-A5 residual: launch-plan and milestone due-date edits refuse past dates', async () => {
    const { admin, applicationId } = await makeTerritory();
    await request(app)
      .post(`/api/franchise/applications/${applicationId}/launch-plan`)
      .set('x-test-user', admin)
      .send({ title: 'Sign lease', due_date: '2999-01-01' })
      .expect(201);
    const { rows: [stepRow] } = await db.query(
      "SELECT id FROM franchise_launch_plan_steps WHERE application_id = $1 AND title = 'Sign lease'",
      [applicationId]);
    const stepId = stepRow.id;
    const pastStep = await request(app)
      .patch(`/api/franchise/applications/${applicationId}/launch-plan/${stepId}`)
      .set('x-test-user', admin)
      .send({ due_date: '2000-01-01' });
    expect(pastStep.status).toBe(400);
    expect(pastStep.body.code).toBe('invalid_launch_plan_due_date');

    const { rows: [location] } = await db.query(
      `INSERT INTO franchise_locations (application_id, name, status)
       VALUES ($1, 'Austin One', 'planned') RETURNING id`, [applicationId]);
    await request(app)
      .post(`/api/franchise/applications/${applicationId}/locations/${location.id}/milestones`)
      .set('x-test-user', admin)
      .send({ title: 'Permits', due_date: '2999-01-01' })
      .expect(201);
    const { rows: [milestoneRow] } = await db.query(
      "SELECT id FROM franchise_location_milestones WHERE application_id = $1 AND title = 'Permits'",
      [applicationId]);
    const milestoneId = milestoneRow.id;
    const pastMilestone = await request(app)
      .patch(`/api/franchise/applications/${applicationId}/locations/${location.id}/milestones/${milestoneId}`)
      .set('x-test-user', admin)
      .send({ due_date: '2000-01-01' });
    expect(pastMilestone.status).toBe(400);
    expect(pastMilestone.body.code).toBe('invalid_milestone_due_date');
  });
});
