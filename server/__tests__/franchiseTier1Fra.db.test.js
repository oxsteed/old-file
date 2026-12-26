'use strict';

// Franchise Tier 1 (FRA-01 / FRA-02, D-1621..D-1627): one-admin launch,
// self-approval, acceptance/agreement/readiness gates, maker-checker,
// and the Didit gate on intake, offer acceptance, launch, and the
// franchise.operate grant.
// Runs against a dedicated fresh database (credit_statement_test_fra) so
// slice-local fixtures never pollute the shared credit_statement_test DB.

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.FRANCHISE_T1_FRA_TEST_DATABASE_URL;
if (dbUrl) {
  const url = new URL(dbUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/credit_statement_test_fra') {
    throw new Error('Franchise Tier 1 FRA tests require the loopback credit_statement_test_fra database');
  }
  process.env.DATABASE_URL = dbUrl;
}

const mockRoles = new Map();
const mockReviewPermissions = new Set();
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = {
      id,
      role: mockRoles.get(id) || 'customer',
      email: req.get('x-test-email') || `fra-${id}@example.invalid`,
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
    if (req.user?.role !== 'super_admin' && req.user?.role !== 'admin') return res.sendStatus(403);
    req.isSuper = req.user.role === 'super_admin';
    return next();
  },
  requirePermission: () => (req, res, next) => next(),
  // D-1621: only the mocked reviewers hold review_franchise_access.
  hasGlobalGrant: async (userId, permission) => (
    permission === 'review_franchise_access' && mockReviewPermissions.has(userId)
  ),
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

const describeDb = dbUrl ? describe : describe.skip;

describeDb('Franchise Tier 1: FRA-01 launch maker-checker + FRA-02 Didit', () => {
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

  afterAll(async () => {
    if (db) {
      // This suite shares its dedicated database with other suites
      // (royalty, location agreement), and it commits its fixtures:
      // remove every fixture row so list queries in those suites see
      // a clean store. Application children are deleted first, in
      // three passes so a foreign key only delays a table to the next
      // pass instead of aborting the cleanup.
      for (let pass = 0; pass < 3; pass++) {
        await db.query(`
          DO $$
          DECLARE
            r RECORD;
          BEGIN
            FOR r IN
              SELECT c.conrelid::regclass AS tbl, a.attname AS col
                FROM pg_constraint c
                JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
               WHERE c.confrelid = 'franchise_applications'::regclass AND c.contype = 'f'
            LOOP
              BEGIN
                EXECUTE format('DELETE FROM %s WHERE %I IN (SELECT id FROM franchise_applications WHERE email LIKE $1)', r.tbl, r.col)
                  USING 'fra-%@example.invalid';
              EXCEPTION WHEN foreign_key_violation THEN
                NULL;
              END;
            END LOOP;
          END $$`);
      }
      await db.query(`DELETE FROM access_grants WHERE subject_id IN (SELECT id::text FROM franchise_applications WHERE email LIKE 'fra-%@example.invalid') OR user_id IN (SELECT id FROM users WHERE email LIKE 'fra-%@example.invalid')`);
      await db.query(`DELETE FROM franchise_applications WHERE email LIKE 'fra-%@example.invalid'`);
      await db.query(`DELETE FROM businesses WHERE business_name = 'FRA Test Business'`);
    }
    await db?.end();
  });

  async function addUser(role = 'customer', didit = 'verified') {
    const id = randomUUID();
    const verifiedAt = didit === 'verified' ? 'NOW()' : didit === 'stale' ? "NOW() - INTERVAL '3 years'" : 'NULL';
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active, onboarding_completed, didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', 'Franchise', 'Fixture', $3, $4, TRUE, TRUE, TRUE, $5, ${verifiedAt})`,
      [id, `fra-${id}@example.invalid`, role, role === 'super_admin' ? 'admin' : 'customer', didit === 'stale' ? 'verified' : didit],
    );
    mockRoles.set(id, role);
    return id;
  }

  async function setDidit(userId, didit) {
    const verifiedAt = didit === 'verified' ? 'NOW()' : didit === 'stale' ? "NOW() - INTERVAL '3 years'" : 'NULL';
    await db.query(
      `UPDATE users SET didit_status = $2, didit_verified_at = ${verifiedAt} WHERE id = $1`,
      [userId, didit === 'stale' ? 'verified' : didit],
    );
  }

  async function makeApplication(applicantId, overrides = {}) {
    const created = await request(app)
      .post('/api/franchise/applications')
      .set('x-test-user', applicantId)
      .send({
        first_name: 'Fran',
        last_name: 'Chise',
        email: `fra-${applicantId}@example.invalid`,
        desired_country: 'US',
        desired_region: 'Texas',
        desired_city: 'Austin',
        ...overrides,
      })
      .expect(201);
    return created.body.application.id;
  }

  function adminPatch(adminId, applicationId, body) {
    return request(app)
      .patch(`/api/franchise/applications/${applicationId}`)
      .set('x-test-user', adminId)
      .send(body);
  }

  function adminBundle(adminId, applicationId) {
    return request(app)
      .get(`/api/franchise/applications/${applicationId}`)
      .set('x-test-user', adminId);
  }

  function review(adminId, applicationId, body) {
    return request(app)
      .post(`/api/franchise/applications/${applicationId}/readiness-review`)
      .set('x-test-user', adminId)
      .send(body);
  }

  function accept(operatorId, applicationId) {
    return request(app)
      .post(`/api/franchise/my-applications/${applicationId}/acceptance`)
      .set('x-test-user', operatorId)
      .send({ decision: 'accepted' });
  }

  async function linkBusiness(applicationId, ownerId) {
    const { rows: [business] } = await db.query(
      `INSERT INTO businesses (user_id, business_name, is_active, is_listed)
       VALUES ($1, 'FRA Test Business', TRUE, TRUE) RETURNING id`,
      [ownerId],
    );
    await db.query(
      'UPDATE franchise_applications SET linked_business_id = $2 WHERE id = $1',
      [applicationId, business.id],
    );
    return business.id;
  }

  async function grantStatus(userId, applicationId) {
    const { rows } = await db.query(
      `SELECT status FROM access_grants
        WHERE user_id = $1 AND capability = 'franchise.operate'
          AND subject_type = 'franchise_application' AND subject_id = $2`,
      [userId, String(applicationId)],
    );
    return rows[0]?.status || null;
  }

  async function launchRow(applicationId) {
    const { rows: [row] } = await db.query(
      `SELECT status, launch_requested_by, launch_requested_at, launch_approved_by, launch_approved_at
         FROM franchise_applications WHERE id = $1`,
      [applicationId],
    );
    return row;
  }

  // Drives an application to the launch gate: approve (offers the
  // territory), operator accepts, agreement signed, fee waived,
  // checklist complete, readiness passed. When `link` is set, a
  // business is linked first so the launch mints the grant.
  async function driveToLaunchReady(applicant, admin, applicationId, { link = false } = {}) {
    if (link) await linkBusiness(applicationId, applicant);
    await adminPatch(admin, applicationId, { status: 'approved', training_status: 'completed' }).expect(200);
    await accept(applicant, applicationId).expect(200);
    await request(app)
      .post(`/api/franchise/applications/${applicationId}/agreement/sign`)
      .set('x-test-user', applicant)
      .send({ signed_by_name: 'Franchise Fixture' })
      .expect(200);
    await request(app)
      .post(`/api/franchise/applications/${applicationId}/agreement/collect-fee`)
      .set('x-test-user', admin)
      .send({ waived: true, reason: 'Founding operator' })
      .expect(200);
    const bundle = await adminBundle(admin, applicationId).expect(200);
    for (const item of bundle.body.checklist) {
      await request(app)
        .patch(`/api/franchise/applications/${applicationId}/checklist/${item.id}`)
        .set('x-test-user', admin)
        .send({ status: 'completed' })
        .expect(200);
    }
    await review(admin, applicationId, { outcome: 'passed', notes: 'Ready to open.' }).expect(201);
  }

  describe('FRA-01: PATCH launch is a state machine, not a status set', () => {
    test('a single admin cannot activate: the first PATCH records a request and the launch waits', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, admin, applicationId, { link: true });

      const requested = await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      expect(requested.body.code).toBe('second_approver_required');
      expect(requested.body.approvals).toBe(1);
      const row = await launchRow(applicationId);
      expect(row.status).toBe('approved');
      expect(String(row.launch_requested_by)).toBe(admin);
      expect(row.launch_requested_at).toBeTruthy();
      expect(await grantStatus(applicant, applicationId)).toBeNull();
    });

    test('G12-C1: the maker request is visible — activity row, HQ list, and bundle carry the requester', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, admin, applicationId, { link: true });

      await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);

      // The activity history (applicant side) shows the request.
      const history = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/activity`)
        .set('x-test-user', applicant)
        .expect(200);
      const requestedEvents = history.body.activity.filter((row) => row.event_type === 'launch_requested');
      expect(requestedEvents).toHaveLength(1);
      expect(requestedEvents[0].event_summary).toMatch(/second admin/);

      // The admin bundle carries the same row plus the requester email.
      const bundle = await adminBundle(admin, applicationId).expect(200);
      expect(bundle.body.activity.some((row) => row.event_type === 'launch_requested')).toBe(true);
      expect(bundle.body.application.launch_requested_by).toBe(admin);
      expect(bundle.body.application.launch_requested_by_email).toBe(`fra-${admin}@example.invalid`);

      // The HQ review queue lists the pending request with requester
      // and timestamp.
      const list = await request(app)
        .get('/api/franchise/applications')
        .set('x-test-user', admin)
        .expect(200);
      const listed = list.body.data.find((row) => row.id === applicationId);
      expect(listed).toBeTruthy();
      expect(listed.launch_requested_by).toBe(admin);
      expect(listed.launch_requested_at).toBeTruthy();
      expect(listed.launch_requested_by_email).toBe(`fra-${admin}@example.invalid`);

      // A repeat ask by the same maker records no second activity row.
      await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      const historyAgain = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/activity`)
        .set('x-test-user', applicant)
        .expect(200);
      expect(historyAgain.body.activity.filter((row) => row.event_type === 'launch_requested')).toHaveLength(1);
    });

    test('the same admin asking again still cannot launch', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, admin, applicationId);

      await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      const again = await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      expect(again.body.code).toBe('second_approver_required');
      expect((await launchRow(applicationId)).status).toBe('approved');
    });

    test('a second, different admin completes the launch and the grant mints', async () => {
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const checker = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId, { link: true });

      await adminPatch(maker, applicationId, { status: 'launched' }).expect(409);
      const launched = await adminPatch(checker, applicationId, { status: 'launched' }).expect(200);
      expect(launched.body.application.status).toBe('launched');
      expect(launched.body.application.launched_at).toBeTruthy();
      const row = await launchRow(applicationId);
      expect(String(row.launch_requested_by)).toBe(maker);
      expect(String(row.launch_approved_by)).toBe(checker);
      expect(row.launch_approved_at).toBeTruthy();
      expect(await grantStatus(applicant, applicationId)).toBe('active');
    });

    test('an admin cannot approve their own territory', async () => {
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId);

      // The applicant acting as an admin cannot even record a request.
      mockRoles.set(applicant, 'super_admin');
      const selfRequest = await adminPatch(applicant, applicationId, { status: 'launched' }).expect(403);
      expect(selfRequest.body.code).toBe('launch_self_approval');
      mockRoles.set(applicant, 'customer');

      // And a completing admin cannot name themselves the operator.
      await adminPatch(maker, applicationId, { status: 'launched' }).expect(409);
      const checker = await addUser('super_admin');
      const selfComplete = await adminPatch(checker, applicationId, { status: 'launched', owner_user_id: checker }).expect(403);
      expect(selfComplete.body.code).toBe('launch_self_approval');
      expect((await launchRow(applicationId)).status).toBe('approved');
    });

    test('a jump from inquiry to launched is rejected', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);

      const refused = await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      expect(refused.body.code).toBe('launch_requires_acceptance');
      expect((await launchRow(applicationId)).status).toBe('inquiry');
    });

    test('HQ generic PATCH cannot assert applicant signature or use that assertion to launch', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await adminPatch(admin, applicationId, { status: 'approved', training_status: 'completed' }).expect(200);
      await accept(applicant, applicationId).expect(200);
      const before = (await adminBundle(admin, applicationId).expect(200)).body;
      expect(before.application.agreement_status).not.toBe('signed');

      for (const fields of [{ agreement_status: 'signed' }, { status: 'launched', agreement_status: 'signed' }]) {
        const rejected = await adminPatch(admin, applicationId, fields).expect(409);
        expect(rejected.body.code).toBe('franchise_signature_requires_applicant');
      }
      const after = (await adminBundle(admin, applicationId).expect(200)).body;
      expect(after.application.status).toBe('approved');
      expect(after.application.agreement_status).toBe(before.application.agreement_status);
      expect(after.agreement?.signed_at ?? null).toBe(before.agreement?.signed_at ?? null);
      expect(await grantStatus(applicant, applicationId)).toBeNull();

      await request(app)
        .post(`/api/franchise/applications/${applicationId}/agreement/sign`)
        .set('x-test-user', applicant)
        .send({ signed_by_name: 'Franchise Fixture' })
        .expect(200);
      // Normal HQ review still works; preserving an existing signature
      // must not require an admin to re-assert applicant consent.
      await adminPatch(admin, applicationId, { training_status: 'completed' }).expect(200);
      const signed = (await adminBundle(admin, applicationId).expect(200)).body;
      expect(signed.application.agreement_status).toBe('signed');
      expect(signed.agreement.signed_at).toBeTruthy();
    });

    test('a launch without an accepted agreement is rejected', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await adminPatch(admin, applicationId, { status: 'approved', training_status: 'completed' }).expect(200);
      await accept(applicant, applicationId).expect(200);
      await review(admin, applicationId, { outcome: 'passed', notes: 'Ready.' }).expect(201);

      const refused = await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      expect(refused.body.code).toBe('launch_requires_agreement');
    });

    test('a launch without a passed readiness review is rejected', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await adminPatch(admin, applicationId, { status: 'approved', training_status: 'completed' }).expect(200);
      await accept(applicant, applicationId).expect(200);
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/agreement/sign`)
        .set('x-test-user', applicant)
        .send({ signed_by_name: 'Franchise Fixture' })
        .expect(200);

      const refused = await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      expect(refused.body.code).toBe('launch_requires_readiness');
    });

    test('a launch with a blocked milestone is rejected', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, admin, applicationId);

      const bundle = await adminBundle(admin, applicationId).expect(200);
      const locationId = bundle.body.locations[0].id;
      const milestone = await request(app)
        .post(`/api/franchise/applications/${applicationId}/locations/${locationId}/milestones`)
        .set('x-test-user', admin)
        .send({ title: 'Signage', due_date: '2026-12-20' })
        .expect(201);
      const milestoneId = milestone.body.locations[0].milestones[0].id;
      await request(app)
        .patch(`/api/franchise/applications/${applicationId}/locations/${locationId}/milestones/${milestoneId}`)
        .set('x-test-user', admin)
        .send({ status: 'blocked' })
        .expect(200);

      const refused = await adminPatch(admin, applicationId, { status: 'launched' }).expect(409);
      expect(refused.body.code).toBe('launch_blocked_dependencies');
      expect(refused.body.blocked_dependencies).toEqual(['milestones']);
    });

    test('a non-super completing admin needs the review permission (D-1621)', async () => {
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const checker = await addUser('admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId);

      await adminPatch(maker, applicationId, { status: 'launched' }).expect(409);
      const denied = await adminPatch(checker, applicationId, { status: 'launched' }).expect(403);
      expect(denied.body.code).toBe('launch_reviewer_permission_required');
      expect((await launchRow(applicationId)).status).toBe('approved');

      mockReviewPermissions.add(checker);
      const launched = await adminPatch(checker, applicationId, { status: 'launched' }).expect(200);
      expect(launched.body.application.status).toBe('launched');
      mockReviewPermissions.delete(checker);
    });

    test('a launch request is voided when the owner changes', async () => {
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId);
      const newOperator = await addUser();

      await adminPatch(maker, applicationId, { status: 'launched' }).expect(409);
      await adminPatch(maker, applicationId, { owner_user_id: newOperator }).expect(200);
      const row = await launchRow(applicationId);
      expect(row.launch_requested_by).toBeNull();

      // The new operator accepts the re-offer, but the old request is
      // gone: the next admin becomes the maker, not the checker.
      await accept(newOperator, applicationId).expect(200);
      const checker = await addUser('super_admin');
      const requested = await adminPatch(checker, applicationId, { status: 'launched' }).expect(409);
      expect(requested.body.code).toBe('second_approver_required');
      expect(String((await launchRow(applicationId)).launch_requested_by)).toBe(checker);
    });

    test('a launch requested by PATCH can complete through activate-store (D-1622)', async () => {
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const checker = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId);

      await adminPatch(maker, applicationId, { status: 'launched' }).expect(409);
      const launched = await request(app)
        .post(`/api/franchise/applications/${applicationId}/activate-store`)
        .set('x-test-user', checker)
        .expect(201);
      expect(launched.body.application.status).toBe('launched');
      expect(String((await launchRow(applicationId)).launch_approved_by)).toBe(checker);
    });
  });

  describe('FRA-01: activate-store is maker-checker too', () => {
    test('one admin records the request; a second completes the activation', async () => {
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const checker = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId);

      const requested = await request(app)
        .post(`/api/franchise/applications/${applicationId}/activate-store`)
        .set('x-test-user', maker)
        .expect(409);
      expect(requested.body.code).toBe('second_approver_required');
      expect((await launchRow(applicationId)).status).toBe('approved');

      const launched = await request(app)
        .post(`/api/franchise/applications/${applicationId}/activate-store`)
        .set('x-test-user', checker)
        .expect(201);
      expect(launched.body.application.status).toBe('launched');
      expect(await grantStatus(applicant, applicationId)).toBe('active');
    });

    test('activation without an accepted offer is refused', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await adminPatch(admin, applicationId, { status: 'approved', training_status: 'completed' }).expect(200);
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/agreement/sign`)
        .set('x-test-user', applicant)
        .send({ signed_by_name: 'Franchise Fixture' })
        .expect(200);
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/agreement/collect-fee`)
        .set('x-test-user', admin)
        .send({ waived: true, reason: 'Founding operator' })
        .expect(200);
      const bundle = await adminBundle(admin, applicationId).expect(200);
      for (const item of bundle.body.checklist) {
        await request(app)
          .patch(`/api/franchise/applications/${applicationId}/checklist/${item.id}`)
          .set('x-test-user', admin)
          .send({ status: 'completed' })
          .expect(200);
      }
      await review(admin, applicationId, { outcome: 'passed', notes: 'Ready.' }).expect(201);

      const refused = await request(app)
        .post(`/api/franchise/applications/${applicationId}/activate-store`)
        .set('x-test-user', admin)
        .expect(409);
      expect(refused.body.code).toBe('launch_requires_acceptance');
    });
  });

  describe('FRA-02: Didit is mandatory before a participant is active', () => {
    test('an unverified applicant cannot file an application', async () => {
      const applicant = await addUser('customer', 'pending');
      const res = await request(app)
        .post('/api/franchise/applications')
        .set('x-test-user', applicant)
        .send({
          first_name: 'Fran', last_name: 'Chise',
          email: `fra-${applicant}@example.invalid`,
          desired_country: 'US', desired_region: 'Texas', desired_city: 'Austin',
        })
        .expect(403);
      expect(res.body.code).toBe('identity_not_verified');
      const { rows } = await db.query('SELECT count(*) FROM franchise_applications WHERE applicant_user_id = $1', [applicant]);
      expect(Number(rows[0].count)).toBe(0);
    });

    test('a stale Didit check cannot file either', async () => {
      const applicant = await addUser('customer', 'stale');
      await request(app)
        .post('/api/franchise/applications')
        .set('x-test-user', applicant)
        .send({
          first_name: 'Fran', last_name: 'Chise',
          email: `fra-${applicant}@example.invalid`,
          desired_country: 'US', desired_region: 'Texas', desired_city: 'Austin',
        })
        .expect(403);
    });

    test('an unverified operator cannot accept a territory offer, but can decline it', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await adminPatch(admin, applicationId, { status: 'approved', training_status: 'completed' }).expect(200);

      await setDidit(applicant, 'pending');
      const refused = await accept(applicant, applicationId).expect(403);
      expect(refused.body.code).toBe('identity_not_verified');

      const declined = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/acceptance`)
        .set('x-test-user', applicant)
        .send({ decision: 'declined', reason: 'Not verified yet' })
        .expect(200);
      expect(declined.body.application.acceptance_status).toBe('declined');
    });

    test('an unverified operator cannot be launched', async () => {
      const applicant = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, admin, applicationId, { link: true });

      await setDidit(applicant, 'pending');
      const refused = await adminPatch(admin, applicationId, { status: 'launched' }).expect(403);
      expect(refused.body.code).toBe('identity_not_verified');
      expect((await launchRow(applicationId)).status).toBe('approved');
    });

    test('an unverified operator cannot hold the grant: it revokes, and re-verifying restores it', async () => {
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const checker = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId, { link: true });
      await adminPatch(maker, applicationId, { status: 'launched' }).expect(409);
      await adminPatch(checker, applicationId, { status: 'launched' }).expect(200);
      expect(await grantStatus(applicant, applicationId)).toBe('active');

      // The check lapses: any later sync revokes the grant (fail closed).
      await setDidit(applicant, 'pending');
      await adminPatch(maker, applicationId, { risk_notes: 'Recheck' }).expect(200);
      expect(await grantStatus(applicant, applicationId)).toBe('revoked');

      // Re-verified: the next sync mints it again.
      await setDidit(applicant, 'verified');
      await adminPatch(maker, applicationId, { risk_notes: 'Rechecked' }).expect(200);
      expect(await grantStatus(applicant, applicationId)).toBe('active');
    });

    test('the registry activation for franchise.operate requires identity (D-1626)', async () => {
      const { activationFor } = require('../services/access/activation');
      const applicant = await addUser();
      const maker = await addUser('super_admin');
      const checker = await addUser('super_admin');
      const applicationId = await makeApplication(applicant);
      await driveToLaunchReady(applicant, maker, applicationId, { link: true });
      await adminPatch(maker, applicationId, { status: 'launched' }).expect(409);
      await adminPatch(checker, applicationId, { status: 'launched' }).expect(200);

      const ready = await activationFor('franchise.operate', applicant, db);
      expect(ready).toMatchObject({ ready: true, missing: [] });

      await setDidit(applicant, 'pending');
      const blocked = await activationFor('franchise.operate', applicant, db);
      expect(blocked.ready).toBe(false);
      expect(blocked.missing).toContain('identity_verified');
    });
  });
});
