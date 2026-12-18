'use strict';

// G12S-A1/B1 (D-2314..D-2317): dead rejected/archived territory guard.
// The G12R-B11 guard tested a status column loadOperatorApplication
// never selected, so a rejected/archived territory's operator and
// members kept full read/write access. These tests prove, against the
// real migrated schema and routes, that a dead territory cannot be
// claimed, assigned, approved, or reactivated except through the
// explicit audited HQ restore, and that cleanup/record-keeping stays
// available.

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
      email: req.get('x-test-email') || `guard-${id}@example.invalid`,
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

describeDb('G12S-A1/B1: dead rejected/archived territory guard', () => {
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
       VALUES ($1, $2, 'x', 'Guard', 'Fixture', $3, $4, TRUE, TRUE, TRUE, 'verified', NOW())`,
      [id, `guard-${id}@example.invalid`, role, role === 'super_admin' ? 'admin' : 'customer'],
    );
    mockRoles.set(id, role);
    userIds.push(id);
    return id;
  }

  async function makeApplication(applicantId) {
    const created = await request(app)
      .post('/api/franchise/applications')
      .set('x-test-user', applicantId)
      .send({
        first_name: 'Fran',
        last_name: 'Chise',
        email: `guard-${applicantId}@example.invalid`,
        desired_country: 'US',
        desired_region: 'Texas',
        desired_city: 'Austin',
      })
      .expect(201);
    applicationIds.push(created.body.application.id);
    return created.body.application.id;
  }

  const adminPatch = (adminId, applicationId, body) => request(app)
    .patch(`/api/franchise/applications/${applicationId}`)
    .set('x-test-user', adminId)
    .send(body);

  test('rejected territory: operator/member access dies, claim/assign/approve refuse, restore is explicit and audited', async () => {
    const admin = await addUser('super_admin');
    const applicant = await addUser();
    const operator = await addUser();
    const member = await addUser();
    const applicationId = await makeApplication(applicant);

    // HQ assigns a different operator (offer) and a member joins, then
    // HQ rejects the territory.
    await adminPatch(admin, applicationId, { owner_user_id: operator, status: 'approved' }).expect(200);
    await db.query(
      `INSERT INTO franchise_territory_invitations (application_id, email, role, invite_token, status, expires_at)
       VALUES ($1, $2, 'member', $3, 'accepted', NOW() + INTERVAL '14 days')`,
      [applicationId, `guard-${member}@example.invalid`, randomUUID().replace(/-/g, '')],
    );
    await adminPatch(admin, applicationId, { status: 'rejected' }).expect(200);

    // Bundle: owner leg closed for the non-applicant operator; the
    // applicant still sees their own rejected status (D-2317).
    await request(app).get(`/api/franchise/my-applications/${applicationId}`)
      .set('x-test-user', operator).expect(404);
    const applicantView = await request(app).get(`/api/franchise/my-applications/${applicationId}`)
      .set('x-test-user', applicant).expect(200);
    expect(applicantView.body.application.status).toBe('rejected');

    // Member read dies with the territory.
    const memberRead = await request(app)
      .get(`/api/franchise/my-applications/${applicationId}/remediations`)
      .set('x-test-user', member);
    expect([403, 404]).toContain(memberRead.status);

    // Claim: the outstanding offer cannot be accepted on a dead territory.
    const claim = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/acceptance`)
      .set('x-test-user', operator)
      .send({ decision: 'accepted' });
    expect(claim.status).toBe(409);
    expect(claim.body.code).toBe('franchise_territory_closed');

    // Operator mutation (invite) refuses.
    const invite = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/invitations`)
      .set('x-test-user', operator)
      .send({ email: 'new-member@example.invalid', role: 'member' });
    expect(invite.status).toBe(409);
    expect(invite.body.code).toBe('franchise_territory_closed');

    // HQ assign/approve paths refuse: announcement, agreement, owner.
    const announcement = await request(app)
      .post(`/api/franchise/applications/${applicationId}/announcements`)
      .set('x-test-user', admin)
      .send({ title: 'Hello', body: 'Dead territory announcement' });
    expect(announcement.status).toBe(409);
    expect(announcement.body.code).toBe('franchise_territory_closed');

    const agreement = await request(app)
      .put(`/api/franchise/applications/${applicationId}/agreement`)
      .set('x-test-user', admin)
      .send({ agreement_version: 'v2' });
    expect(agreement.status).toBe(409);
    expect(agreement.body.code).toBe('franchise_territory_closed');

    const reassign = await adminPatch(admin, applicationId, { owner_user_id: applicant });
    expect(reassign.status).toBe(409);
    expect(reassign.body.code).toBe('franchise_territory_closed');

    // Reactivation: no bare status change, no straight-to-approved.
    const bareRestore = await adminPatch(admin, applicationId, { status: 'screening' });
    expect(bareRestore.status).toBe(409);
    expect(bareRestore.body.code).toBe('territory_restore_required');

    const straightApprove = await adminPatch(admin, applicationId, {
      status: 'approved', restore_territory: true, restore_reason: 'second look',
    });
    expect(straightApprove.status).toBe(409);
    expect(straightApprove.body.code).toBe('territory_restore_target');

    // Cleanup and HQ record-keeping stay available on the dead record.
    await request(app)
      .post(`/api/franchise/applications/${applicationId}/notes`)
      .set('x-test-user', admin)
      .send({ note_text: 'Rejected after review.', visibility: 'internal' })
      .expect(201);

    // Explicit audited restore to the pipeline works and is recorded.
    const restored = await adminPatch(admin, applicationId, {
      status: 'screening', restore_territory: true, restore_reason: 'Applicant supplied missing financials.',
    }).expect(200);
    expect(restored.body.application.status).toBe('screening');
    const { rows: activity } = await db.query(
      `SELECT event_type, event_summary FROM franchise_activity_log
        WHERE application_id = $1 AND event_type = 'territory_restored'`,
      [applicationId],
    );
    expect(activity).toHaveLength(1);
    expect(activity[0].event_summary).toContain('missing financials');
  });

  test('archived territory: operator mutation refuses until restored', async () => {
    const admin = await addUser('super_admin');
    const applicant = await addUser();
    const applicationId = await makeApplication(applicant);
    await adminPatch(admin, applicationId, { status: 'archived' }).expect(200);

    const invite = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/invitations`)
      .set('x-test-user', applicant)
      .send({ email: 'member@example.invalid', role: 'member' });
    expect(invite.status).toBe(409);
    expect(invite.body.code).toBe('franchise_territory_closed');

    await adminPatch(admin, applicationId, {
      status: 'inquiry', restore_territory: true, restore_reason: 'Archived in error.',
    }).expect(200);

    await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/invitations`)
      .set('x-test-user', applicant)
      .send({ email: 'member@example.invalid', role: 'member' })
      .expect(201);
  });
});
