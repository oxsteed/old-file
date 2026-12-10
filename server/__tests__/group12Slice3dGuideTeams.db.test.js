'use strict';

// Group 12 Slice 3d acceptance: Guide teams (616-620).
// Runs against a dedicated fresh database (credit_statement_test_g12d) so
// slice-local fixtures never pollute the shared credit_statement_test DB.
//
// 616: territory invitations (D-316) — territory-scoped invites by email
//   (operator or HQ), accept/decline by token with the invitee's account
//   email matching, cancel by operator/HQ. An invite never grants
//   business-wide access.
// 617: location manager assignments (D-318) — HQ-only assignment of a
//   territory member as a location's manager (one per location,
//   reassignment replaces), shown on the location and in HQ.
// 618: training task distribution (D-317) — territory-scoped assignment
//   of training modules/tasks to territory members, completion tracked
//   per person; the catalogue is the existing restaurant training
//   modules, the assignment state lives in franchise_training_assignments.
// 619: coverage planning (D-319) — read-only 14-day rollup of the linked
//   business's staff shifts per day, gaps flagged; per-location coverage
//   is manager + opening-team presence.
// 620: territory announcement feed (D-320) — HQ broadcast announcements
//   to a territory, operators read the feed on the territory ops page
//   with read tracking; expired announcements hide from the operator
//   feed but stay visible to HQ.

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.GROUP12_SLICE3D_TEST_DATABASE_URL;
if (dbUrl) {
  const url = new URL(dbUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/credit_statement_test_g12d') {
    throw new Error('Group 12 Slice 3d DB tests require the loopback credit_statement_test_g12d database');
  }
  process.env.DATABASE_URL = dbUrl;
}

const mockRoles = new Map();
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = {
      id,
      role: mockRoles.get(id) || 'customer',
      email: req.get('x-test-email') || `g12d-${id}@example.invalid`,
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

const describeDb = dbUrl ? describe : describe.skip;

describeDb('Group 12 Slice 3d: Guide teams (616-620)', () => {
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
    const email = `g12d-${id}@example.invalid`;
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
  // the applicant is also the operator, as in the 3c fixtures.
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

  function adminBundle(admin, applicationId) {
    return request(app)
      .get(`/api/franchise/applications/${applicationId}`)
      .set('x-test-user', admin.id);
  }

  // Invites an email to the territory as the operator and returns the
  // invite row plus the token handed back on create.
  async function inviteAsOperator(operator, applicationId, email, role = 'member') {
    const res = await request(app)
      .post(`/api/franchise/my-applications/${applicationId}/invitations`)
      .set('x-test-user', operator.id)
      .send({ email, role })
      .expect(201);
    const invite = res.body.territory_invitations.find((row) => row.email === email.toLowerCase());
    expect(invite).toBeDefined();
    expect(res.body.new_invite_token).toBeTruthy();
    return { invite, token: res.body.new_invite_token };
  }

  function acceptInvite(invitee, token, response = 'accepted') {
    return request(app)
      .post(`/api/franchise/invitations/${token}/respond`)
      .set('x-test-user', invitee.id)
      .set('x-test-email', invitee.email)
      .send({ response });
  }

  describe('616: territory invitations', () => {
    test('operator invites by email; the invite rides the detail and HQ bundle without its token', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);

      const { invite, token } = await inviteAsOperator(operator, applicationId, 'Teammate@Example.invalid', 'manager');
      expect(invite.email).toBe('teammate@example.invalid');
      expect(invite.role).toBe('manager');
      expect(invite.status).toBe('invited');
      expect(invite.invite_token).toBeUndefined();
      expect(invite.expires_at).toBeTruthy();
      expect(token).toMatch(/^[0-9a-f]{48}$/);

      const detail = await applicantDetail(operator, applicationId).expect(200);
      expect(detail.body.territory_invitations).toHaveLength(1);
      expect(detail.body.territory_invitations[0].invite_token).toBeUndefined();

      const bundle = await adminBundle(admin, applicationId).expect(200);
      expect(bundle.body.territory_invitations).toHaveLength(1);
      expect(bundle.body.territory_invitations[0].status).toBe('invited');
    });

    test('G12-C3: a pending invite keeps its accept link on the list row until it is answered', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const invitee = await addUser();
      const applicationId = await makeApplication(operator);

      const { invite, token } = await inviteAsOperator(operator, applicationId, invitee.email, 'manager');
      expect(invite.invite_token).toBeUndefined();
      // The row carries the recoverable link (not the raw token).
      expect(invite.invite_link).toBe(`/franchise/invitations/${token}`);

      const detail = await applicantDetail(operator, applicationId).expect(200);
      expect(detail.body.territory_invitations[0].invite_link).toBe(`/franchise/invitations/${token}`);
      const bundle = await adminBundle(admin, applicationId).expect(200);
      expect(bundle.body.territory_invitations[0].invite_link).toBe(`/franchise/invitations/${token}`);

      // Once accepted, the link is gone: there is nothing left to share.
      await acceptInvite(invitee, token).expect(200);
      const after = await applicantDetail(operator, applicationId).expect(200);
      expect(after.body.territory_invitations[0].status).toBe('accepted');
      expect(after.body.territory_invitations[0].invite_link).toBeUndefined();
      expect(after.body.territory_invitations[0].invite_token).toBeUndefined();
    });

    test('duplicate outstanding invite, bad email, and bad role are refused', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      await inviteAsOperator(operator, applicationId, 'dup@example.invalid');

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/invitations`)
        .set('x-test-user', operator.id)
        .send({ email: 'DUP@example.invalid' })
        .expect(409)
        .then((res) => expect(res.body.code).toBe('territory_invite_exists'));

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/invitations`)
        .set('x-test-user', operator.id)
        .send({ email: 'not-an-email' })
        .expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_invite_email'));

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/invitations`)
        .set('x-test-user', operator.id)
        .send({ email: 'other@example.invalid', role: 'superuser' })
        .expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_invite_role'));
    });

    test('applicant record alone gets 403, a stranger gets 404', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const applicationId = await makeApplication(applicant, operator);
      // Intake is authenticated-only (D-643), so the row is already owned
      // by the applicant; the applicant record alone is not the operator.

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/invitations`)
        .set('x-test-user', applicant.id)
        .send({ email: 'a@example.invalid' })
        .expect(403)
        .then((res) => expect(res.body.code).toBe('franchise_operator_only'));

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/invitations`)
        .set('x-test-user', stranger.id)
        .send({ email: 'a@example.invalid' })
        .expect(404);
    });

    test('invitee accepts by token; a second answer and a wrong-email answer are refused', async () => {
      const operator = await addUser();
      const invitee = await addUser();
      const applicationId = await makeApplication(operator);
      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);

      const accepted = await acceptInvite(invitee, token).expect(200);
      expect(accepted.body.invitation.status).toBe('accepted');
      expect(accepted.body.invitation.responded_at).toBeTruthy();

      await acceptInvite(invitee, token).expect(409)
        .then((res) => expect(res.body.code).toBe('territory_invite_not_pending'));

      const other = await addUser();
      const { token: token2 } = await inviteAsOperator(operator, applicationId, other.email);
      const wrongEmail = await addUser();
      await request(app)
        .post(`/api/franchise/invitations/${token2}/respond`)
        .set('x-test-user', wrongEmail.id)
        .set('x-test-email', wrongEmail.email)
        .send({ response: 'accepted' })
        .expect(403)
        .then((res) => expect(res.body.code).toBe('territory_invite_email_mismatch'));

      await request(app)
        .post('/api/franchise/invitations/does-not-exist/respond')
        .set('x-test-user', other.id)
        .set('x-test-email', other.email)
        .send({ response: 'accepted' })
        .expect(404);
    });

    test('invitee declines; the decline is tracked and frees the email for a fresh invite', async () => {
      const operator = await addUser();
      const invitee = await addUser();
      const applicationId = await makeApplication(operator);
      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);

      const declined = await acceptInvite(invitee, token, 'declined').expect(200);
      expect(declined.body.invitation.status).toBe('declined');

      const { invite } = await inviteAsOperator(operator, applicationId, invitee.email);
      expect(invite.status).toBe('invited');
    });

    // G12-A1 (D-640): the invite is delivered. This suite mocks the
    // notification service at the boundary, so the assertion is on the
    // send call itself; the real send path is proven by the
    // franchise_territory_invitation test in notificationsPrefsToggles.
    test('inviting an existing account holder sends the notice with the accept link; a non-account email sends nothing', async () => {
      const { sendNotification } = require('../services/notificationService');
      const operator = await addUser();
      const invitee = await addUser();
      const applicationId = await makeApplication(operator);
      sendNotification.mockClear();

      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);
      expect(sendNotification).toHaveBeenCalledTimes(1);
      const call = sendNotification.mock.calls[0][0];
      expect(call).toMatchObject({
        userId: invitee.id,
        type: 'franchise_territory_invitation',
        action_url: `/franchise/invitations/${token}`,
      });
      expect(call.idempotencyKey).toMatch(/^franchise-territory-invite:/);
      expect(call.data.params.inviterName).toBeTruthy();

      sendNotification.mockClear();
      await inviteAsOperator(operator, applicationId, 'nobody-here@example.invalid');
      expect(sendNotification).not.toHaveBeenCalled();
    });

    test('the accept page loads the invite by token; unknown and malformed tokens 404', async () => {
      const operator = await addUser();
      const invitee = await addUser();
      const applicationId = await makeApplication(operator);
      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);

      const loaded = await request(app)
        .get(`/api/franchise/invitations/${token}`)
        .expect(200);
      expect(loaded.body.invitation.email).toBe(invitee.email);
      expect(loaded.body.invitation.role).toBe('member');
      expect(loaded.body.invitation.status).toBe('invited');
      expect(loaded.body.invitation.invite_token).toBeUndefined();
      expect(loaded.body.territory.desired_city).toBe('Austin');
      expect(loaded.body.territory.desired_country).toBe('US');
      expect(loaded.body.inviter.first_name).toBe('Franchise');

      await request(app)
        .get(`/api/franchise/invitations/${'a'.repeat(48)}`)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('territory_invite_not_found'));
      await request(app)
        .get('/api/franchise/invitations/not-a-token')
        .expect(404)
        .then((res) => expect(res.body.code).toBe('territory_invite_not_found'));
    });

    test('operator cancels an outstanding invite; cancelling again is a 409', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);
      const { invite } = await inviteAsOperator(operator, applicationId, 'cancel@example.invalid');

      const cancelled = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/invitations/${invite.id}/cancel`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(cancelled.body.territory_invitations[0].status).toBe('cancelled');

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/invitations/${invite.id}/cancel`)
        .set('x-test-user', operator.id)
        .expect(409)
        .then((res) => expect(res.body.code).toBe('territory_invite_not_pending'));
    });

    test('HQ invites and cancels; a non-admin cannot use the HQ endpoints', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);

      const created = await request(app)
        .post(`/api/franchise/applications/${applicationId}/invitations`)
        .set('x-test-user', admin.id)
        .send({ email: 'hq-invite@example.invalid', role: 'member' })
        .expect(201);
      expect(created.body.new_invite_token).toBeTruthy();
      const invite = created.body.territory_invitations[0];
      expect(invite.status).toBe('invited');

      await request(app)
        .post(`/api/franchise/applications/${applicationId}/invitations`)
        .set('x-test-user', operator.id)
        .send({ email: 'nope@example.invalid' })
        .expect(403);

      const cancelled = await request(app)
        .post(`/api/franchise/applications/${applicationId}/invitations/${invite.id}/cancel`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(cancelled.body.territory_invitations[0].status).toBe('cancelled');
    });
  });

  describe('617: location manager assignments', () => {
    function assignManager(admin, applicationId, locationId, managerUserId) {
      return request(app)
        .post(`/api/franchise/applications/${applicationId}/locations/${locationId}/manager`)
        .set('x-test-user', admin.id)
        .send({ manager_user_id: managerUserId });
    }

    test('HQ assigns the operator as manager; the manager rides the location on both payloads', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);

      const assigned = await assignManager(admin, applicationId,
        (await applicantDetail(operator, applicationId).expect(200)).body.locations[0].id,
        operator.id).expect(201);
      const location = assigned.body.locations[0];
      expect(location.manager.manager_user_id).toBe(operator.id);
      expect(location.manager.manager_email).toBe(operator.email);

      const detail = await applicantDetail(operator, applicationId).expect(200);
      expect(detail.body.locations[0].manager.manager_user_id).toBe(operator.id);
    });

    test('HQ assigns an accepted invitee; a pending invitee and a stranger are not members', async () => {
      const operator = await addUser();
      const invitee = await addUser();
      const pendingInvitee = await addUser();
      const stranger = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const locationId = (await applicantDetail(operator, applicationId).expect(200)).body.locations[0].id;

      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);
      await acceptInvite(invitee, token).expect(200);
      await inviteAsOperator(operator, applicationId, pendingInvitee.email);

      await assignManager(admin, applicationId, locationId, invitee.id).expect(201);

      await assignManager(admin, applicationId, locationId, pendingInvitee.id).expect(404)
        .then((res) => expect(res.body.code).toBe('location_manager_not_member'));
      await assignManager(admin, applicationId, locationId, stranger.id).expect(404)
        .then((res) => expect(res.body.code).toBe('location_manager_not_member'));
    });

    test('reassignment replaces the manager (one per location); removal clears it and a second removal is a 404', async () => {
      const operator = await addUser();
      const invitee = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const locationId = (await applicantDetail(operator, applicationId).expect(200)).body.locations[0].id;
      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);
      await acceptInvite(invitee, token).expect(200);

      await assignManager(admin, applicationId, locationId, operator.id).expect(201);
      const reassigned = await assignManager(admin, applicationId, locationId, invitee.id).expect(201);
      expect(reassigned.body.locations[0].manager.manager_user_id).toBe(invitee.id);
      const managers = await db.query(
        'SELECT COUNT(*)::int AS n FROM franchise_location_managers WHERE location_id = $1', [locationId]);
      expect(managers.rows[0].n).toBe(1);

      const removed = await request(app)
        .delete(`/api/franchise/applications/${applicationId}/locations/${locationId}/manager`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(removed.body.locations[0].manager).toBeNull();

      await request(app)
        .delete(`/api/franchise/applications/${applicationId}/locations/${locationId}/manager`)
        .set('x-test-user', admin.id)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('location_manager_not_assigned'));
    });

    test('manager assignment is HQ-only: the operator gets 403 on the admin endpoint', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const locationId = (await applicantDetail(operator, applicationId).expect(200)).body.locations[0].id;

      await assignManager(operator, applicationId, locationId, operator.id).expect(403);
      await request(app)
        .post(`/api/franchise/applications/00000000-0000-0000-0000-000000000000/locations/${locationId}/manager`)
        .set('x-test-user', admin.id)
        .send({ manager_user_id: operator.id })
        .expect(404);
      await assignManager(admin, applicationId, '00000000-0000-0000-0000-000000000000', operator.id).expect(404);
    });
  });

  describe('618: training task distribution', () => {
    async function setupTraining() {
      const operator = await addUser();
      const invitee = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const locationId = (await applicantDetail(operator, applicationId).expect(200)).body.locations[0].id;
      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);
      await acceptInvite(invitee, token).expect(200);
      return { operator, invitee, admin, applicationId, locationId };
    }

    function assignTrainingAs(user, applicationId, body) {
      return request(app)
        .post(`/api/franchise/my-applications/${applicationId}/training`)
        .set('x-test-user', user.id)
        .send(body);
    }

    test('operator assigns training to themself and to an accepted invitee; assignments ride both payloads', async () => {
      const { operator, invitee, admin, applicationId, locationId } = await setupTraining();

      const assigned = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics',
      }).expect(201);
      expect(assigned.body.training_assignments).toHaveLength(1);
      expect(assigned.body.training_assignments[0].module_title).toBe('Food safety basics');
      expect(assigned.body.training_assignments[0].status).toBe('assigned');
      expect(assigned.body.training_assignments[0].assignee_email).toBe(operator.email);

      const assigned2 = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: invitee.id, module_title: 'Customer service',
        location_id: locationId, due_date: '2026-12-15',
      }).expect(201);
      expect(assigned2.body.training_assignments).toHaveLength(2);
      const inviteeAssignment = assigned2.body.training_assignments.find(
        (row) => row.assignee_user_id === invitee.id);
      expect(inviteeAssignment.location_id).toBe(locationId);
      expect(String(inviteeAssignment.due_date).slice(0, 10)).toBe('2026-12-15');

      const bundle = await adminBundle(admin, applicationId).expect(200);
      expect(bundle.body.training_assignments).toHaveLength(2);
    });

    test('non-members, unknown users, duplicates, and bad input are refused', async () => {
      const { operator, applicationId, locationId } = await setupTraining();
      const stranger = await addUser();

      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: stranger.id, module_title: 'Food safety basics',
      }).expect(404)
        .then((res) => expect(res.body.code).toBe('training_assignee_not_member'));
      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: '00000000-0000-0000-0000-000000000000', module_title: 'Food safety basics',
      }).expect(404)
        .then((res) => expect(res.body.code).toBe('training_assignee_not_found'));
      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics',
        module_id: 999999999,
      }).expect(404)
        .then((res) => expect(res.body.code).toBe('training_module_not_found'));
      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id,
      }).expect(400)
        .then((res) => expect(res.body.code).toBe('training_module_title_required'));
      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics', due_date: '15/12/2026',
      }).expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_training_due_date'));

      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics',
      }).expect(201);
      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics',
      }).expect(409)
        .then((res) => expect(res.body.code).toBe('training_already_assigned'));
      // The same title at a different location is a different scope.
      await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics', location_id: locationId,
      }).expect(201);
    });

    test('the assignee marks their own training complete; the operator can too; strangers get 404', async () => {
      const { operator, invitee, applicationId } = await setupTraining();
      const stranger = await addUser();
      const assigned = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: invitee.id, module_title: 'Customer service',
      }).expect(201);
      const assignmentId = assigned.body.training_assignments.find(
        (row) => row.assignee_user_id === invitee.id).id;

      // The assignee is not the operator, so the response carries the
      // updated assignment instead of the operator detail payload.
      const completed = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/training/${assignmentId}/complete`)
        .set('x-test-user', invitee.id)
        .expect(200);
      expect(completed.body.assignment.status).toBe('completed');
      expect(completed.body.assignment.completed_at).toBeTruthy();

      // Completing again is idempotent, not an error.
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/training/${assignmentId}/complete`)
        .set('x-test-user', invitee.id)
        .expect(200);

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/training/${assignmentId}/complete`)
        .set('x-test-user', stranger.id)
        .expect(404);

      const assigned2 = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics',
      }).expect(201);
      const assignment2Id = assigned2.body.training_assignments.find(
        (row) => row.assignee_user_id === operator.id).id;
      // The invitee cannot complete someone else's training.
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/training/${assignment2Id}/complete`)
        .set('x-test-user', invitee.id)
        .expect(404);
      // The operator completes it.
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/training/${assignment2Id}/complete`)
        .set('x-test-user', operator.id)
        .expect(200);
    });

    test('operator removes an assignment; a second removal is a 404', async () => {
      const { operator, applicationId } = await setupTraining();
      const assigned = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Food safety basics',
      }).expect(201);
      const assignmentId = assigned.body.training_assignments[0].id;

      const removed = await request(app)
        .delete(`/api/franchise/my-applications/${applicationId}/training/${assignmentId}`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(removed.body.training_assignments).toHaveLength(0);

      await request(app)
        .delete(`/api/franchise/my-applications/${applicationId}/training/${assignmentId}`)
        .set('x-test-user', operator.id)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('training_assignment_not_found'));
    });

    test('HQ assigns, completes, and removes training; a non-admin cannot use the HQ endpoints', async () => {
      const { operator, invitee, admin, applicationId } = await setupTraining();

      const assigned = await request(app)
        .post(`/api/franchise/applications/${applicationId}/training`)
        .set('x-test-user', admin.id)
        .send({ assignee_user_id: invitee.id, module_title: 'Customer service' })
        .expect(201);
      const assignmentId = assigned.body.training_assignments[0].id;

      await request(app)
        .post(`/api/franchise/applications/${applicationId}/training`)
        .set('x-test-user', operator.id)
        .send({ assignee_user_id: invitee.id, module_title: 'Other module' })
        .expect(403);

      const completed = await request(app)
        .post(`/api/franchise/applications/${applicationId}/training/${assignmentId}/complete`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(completed.body.training_assignments[0].status).toBe('completed');

      const removed = await request(app)
        .delete(`/api/franchise/applications/${applicationId}/training/${assignmentId}`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(removed.body.training_assignments).toHaveLength(0);
    });

    // G12-A5 (D-649): the assign form's catalogue picker.
    async function addBusiness(owner) {
      const { rows } = await db.query(
        'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
        [owner.id, 'G12d Training Business'],
      );
      return rows[0].id;
    }

    async function addRestaurant(businessId, owner, name) {
      const { rows } = await db.query(
        `INSERT INTO food_restaurants (business_id, owner_user_id, display_name)
         VALUES ($1, $2, $3) RETURNING id`,
        [businessId, owner.id, name],
      );
      return rows[0].id;
    }

    async function addModule(restaurantId, title, category, isActive = true) {
      const { rows } = await db.query(
        `INSERT INTO restaurant_training_modules (restaurant_id, title, category, is_active)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [restaurantId, title, category, isActive],
      );
      return rows[0].id;
    }

    async function linkBusiness(applicationId, businessId) {
      await db.query(
        'UPDATE franchise_applications SET linked_business_id = $1 WHERE id = $2',
        [businessId, applicationId],
      );
    }

    function modulesFor(user, applicationId) {
      return request(app)
        .get(`/api/franchise/my-applications/${applicationId}/training-modules`)
        .set('x-test-user', user.id);
    }

    test('the modules endpoint lists only the linked business active modules; HQ sees the same list', async () => {
      const { operator, admin, applicationId } = await setupTraining();
      const businessId = await addBusiness(operator);
      await linkBusiness(applicationId, businessId);
      const restaurantA = await addRestaurant(businessId, operator, 'Downtown');
      const restaurantB = await addRestaurant(businessId, operator, 'Uptown');
      const activeA = await addModule(restaurantA, 'Food safety basics', 'food_safety');
      const activeB = await addModule(restaurantB, 'Knife skills', 'kitchen');
      await addModule(restaurantA, 'Retired module', 'general', false);
      // Another business's module must not leak in.
      const otherBusinessId = await addBusiness(operator);
      const otherRestaurant = await addRestaurant(otherBusinessId, operator, 'Elsewhere');
      await addModule(otherRestaurant, 'Foreign module', 'general');

      const listed = await modulesFor(operator, applicationId).expect(200);
      expect(listed.body.training_modules.map((row) => row.id).sort()).toEqual([activeA, activeB].sort());
      expect(listed.body.training_modules.find((row) => row.id === activeA)).toMatchObject({
        title: 'Food safety basics', category: 'food_safety', restaurant_name: 'Downtown',
      });

      const adminListed = await request(app)
        .get(`/api/franchise/applications/${applicationId}/training-modules`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(adminListed.body.training_modules.map((row) => row.id).sort()).toEqual([activeA, activeB].sort());
    });

    test('no linked business means an empty catalogue; strangers get 404 and the applicant gets 403', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const applicationId = await makeApplication(applicant, operator);

      const empty = await modulesFor(operator, applicationId).expect(200);
      expect(empty.body.training_modules).toEqual([]);

      await modulesFor(stranger, applicationId).expect(404);
      await modulesFor(applicant, applicationId)
        .expect(403)
        .then((res) => expect(res.body.code).toBe('franchise_operator_only'));
    });

    test('assigning a catalogue module resolves its title and category; an explicit category wins', async () => {
      const { operator, applicationId } = await setupTraining();
      const businessId = await addBusiness(operator);
      await linkBusiness(applicationId, businessId);
      const restaurantId = await addRestaurant(businessId, operator, 'Downtown');
      const moduleId = await addModule(restaurantId, 'Food safety basics', 'food_safety');

      // Module only: title and category come from the catalogue.
      const assigned = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_id: moduleId,
      }).expect(201);
      const row = assigned.body.training_assignments[0];
      expect(row.module_id).toBe(moduleId);
      expect(row.module_title).toBe('Food safety basics');
      expect(row.category).toBe('food_safety');

      // Explicit category overrides the module's category.
      const invitee = await addUser();
      const { token } = await inviteAsOperator(operator, applicationId, invitee.email);
      await acceptInvite(invitee, token).expect(200);
      const overridden = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: invitee.id, module_id: moduleId, category: 'kitchen',
      }).expect(201);
      const overrideRow = overridden.body.training_assignments.find(
        (entry) => entry.assignee_user_id === invitee.id);
      expect(overrideRow.module_id).toBe(moduleId);
      expect(overrideRow.module_title).toBe('Food safety basics');
      expect(overrideRow.category).toBe('kitchen');
    });

    test('free-text training carries an explicit category', async () => {
      const { operator, applicationId } = await setupTraining();

      const assigned = await assignTrainingAs(operator, applicationId, {
        assignee_user_id: operator.id, module_title: 'Knife skills', category: 'kitchen',
      }).expect(201);
      const row = assigned.body.training_assignments[0];
      expect(row.module_id).toBeNull();
      expect(row.module_title).toBe('Knife skills');
      expect(row.category).toBe('kitchen');
    });
  });

  describe('619: coverage planning', () => {
    function isoDate(offsetDays) {
      const date = new Date();
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() + offsetDays);
      return date.toISOString().slice(0, 10);
    }

    async function addBusiness(owner) {
      const { rows } = await db.query(
        'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
        [owner.id, 'G12d Coverage Business'],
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

    test('without a linked business the rollup says so explicitly, with locations listed', async () => {
      const operator = await addUser();
      const applicationId = await makeApplication(operator);

      const coverage = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/coverage`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(coverage.body.linked_business_id).toBeNull();
      expect(coverage.body.days).toEqual([]);
      expect(coverage.body.locations).toHaveLength(1);
      expect(coverage.body.locations[0].manager).toBeNull();
      expect(coverage.body.locations[0].opening_team_count).toBe(0);
    });

    test('14-day rollup counts shifts and staff per day, flags gaps, and ignores cancelled shifts', async () => {
      const operator = await addUser();
      const worker = await addUser();
      const applicationId = await makeApplication(operator);
      const businessId = await addBusiness(operator);
      await db.query('UPDATE franchise_applications SET linked_business_id = $1 WHERE id = $2', [businessId, applicationId]);

      // Today: two shifts, two staff. Tomorrow: one shift. Day +3: two
      // shifts, one staff. Day +5: only a cancelled shift — still a gap.
      await addShift(businessId, operator.id, isoDate(0));
      await addShift(businessId, worker.id, isoDate(0));
      await addShift(businessId, operator.id, isoDate(1));
      await addShift(businessId, operator.id, isoDate(3));
      await addShift(businessId, operator.id, isoDate(3));
      await addShift(businessId, operator.id, isoDate(5), true);

      const coverage = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/coverage`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(coverage.body.linked_business_id).toBe(businessId);
      expect(coverage.body.coverage_start).toBe(isoDate(0));
      expect(coverage.body.coverage_end).toBe(isoDate(13));
      expect(coverage.body.days).toHaveLength(14);
      const byDate = new Map(coverage.body.days.map((day) => [day.date, day]));
      expect(byDate.get(isoDate(0))).toEqual({ date: isoDate(0), shifts: 2, staff: 2, gap: false });
      expect(byDate.get(isoDate(1))).toEqual({ date: isoDate(1), shifts: 1, staff: 1, gap: false });
      expect(byDate.get(isoDate(2))).toEqual({ date: isoDate(2), shifts: 0, staff: 0, gap: true });
      expect(byDate.get(isoDate(3))).toEqual({ date: isoDate(3), shifts: 2, staff: 1, gap: false });
      expect(byDate.get(isoDate(5))).toEqual({ date: isoDate(5), shifts: 0, staff: 0, gap: true });
      expect(byDate.get(isoDate(13))).toEqual({ date: isoDate(13), shifts: 0, staff: 0, gap: true });
    });

    test('per-location coverage carries the manager and the opening-team count', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const locationId = (await applicantDetail(operator, applicationId).expect(200)).body.locations[0].id;

      const helper = await addUser();
      await db.query(
        `INSERT INTO helper_profiles (user_id, service_city, service_state, avg_rating, total_reviews, is_available_now)
         VALUES ($1, 'Austin', 'TX', 4.9, 1, TRUE)`,
        [helper.id],
      );
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/opening-team`)
        .set('x-test-user', operator.id)
        .send({ helper_user_id: helper.id, location_id: locationId, role: 'member' })
        .expect(201);
      await request(app)
        .post(`/api/franchise/applications/${applicationId}/locations/${locationId}/manager`)
        .set('x-test-user', admin.id)
        .send({ manager_user_id: operator.id })
        .expect(201);

      const coverage = await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/coverage`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(coverage.body.locations).toHaveLength(1);
      expect(coverage.body.locations[0].manager.user_id).toBe(operator.id);
      expect(coverage.body.locations[0].manager.name).toBeTruthy();
      expect(coverage.body.locations[0].opening_team_count).toBe(1);
    });

    test('coverage is operator- or HQ-only: applicant record gets 403, a stranger gets 404', async () => {
      const applicant = await addUser();
      const operator = await addUser();
      const stranger = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(applicant, operator);
      await db.query('UPDATE franchise_applications SET applicant_user_id = $1 WHERE id = $2', [applicant.id, applicationId]);

      await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/coverage`)
        .set('x-test-user', applicant.id)
        .expect(403)
        .then((res) => expect(res.body.code).toBe('franchise_operator_only'));
      await request(app)
        .get(`/api/franchise/my-applications/${applicationId}/coverage`)
        .set('x-test-user', stranger.id)
        .expect(404);
      await request(app)
        .get(`/api/franchise/applications/${applicationId}/coverage`)
        .set('x-test-user', admin.id)
        .expect(200);
      await request(app)
        .get(`/api/franchise/applications/${applicationId}/coverage`)
        .set('x-test-user', operator.id)
        .expect(403);
    });
  });

  describe('620: territory announcement feed', () => {
    function postAnnouncementAs(admin, applicationId, body) {
      return request(app)
        .post(`/api/franchise/applications/${applicationId}/announcements`)
        .set('x-test-user', admin.id)
        .send(body);
    }

    test('HQ posts an announcement; the operator sees it unread, HQ sees the read count', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);

      const posted = await postAnnouncementAs(admin, applicationId, {
        title: 'New brand guidelines', body: 'Please read the updated brand guide.',
      }).expect(201);
      expect(posted.body.announcements).toHaveLength(1);
      expect(posted.body.announcements[0].title).toBe('New brand guidelines');
      expect(posted.body.announcements[0].read_count).toBe(0);

      const detail = await applicantDetail(operator, applicationId).expect(200);
      expect(detail.body.announcements).toHaveLength(1);
      expect(detail.body.announcements[0].read_by_me).toBe(false);
      expect(detail.body.announcements[0].expired).toBe(false);
    });

    test('operator marks an announcement read; marking again is idempotent', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const posted = await postAnnouncementAs(admin, applicationId, {
        title: 'New brand guidelines', body: 'Please read the updated brand guide.',
      }).expect(201);
      const announcementId = posted.body.announcements[0].id;

      const read = await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/announcements/${announcementId}/read`)
        .set('x-test-user', operator.id)
        .expect(200);
      expect(read.body.announcements[0].read_by_me).toBe(true);

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/announcements/${announcementId}/read`)
        .set('x-test-user', operator.id)
        .expect(200);
      const bundle = await adminBundle(admin, applicationId).expect(200);
      expect(bundle.body.announcements[0].read_count).toBe(1);
    });

    test('an expired announcement hides from the operator feed but stays visible to HQ', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      await postAnnouncementAs(admin, applicationId, {
        title: 'Old news', body: 'This already expired.', expires_at: past,
      }).expect(201);
      await postAnnouncementAs(admin, applicationId, {
        title: 'Current news', body: 'Still live.', expires_at: future,
      }).expect(201);

      const detail = await applicantDetail(operator, applicationId).expect(200);
      expect(detail.body.announcements.map((row) => row.title)).toEqual(['Current news']);

      const bundle = await adminBundle(admin, applicationId).expect(200);
      expect(bundle.body.announcements).toHaveLength(2);
      const expired = bundle.body.announcements.find((row) => row.title === 'Old news');
      expect(expired.expired).toBe(true);
    });

    test('posting validates title, body, and expiry; the operator cannot post or delete', async () => {
      const operator = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);

      await postAnnouncementAs(admin, applicationId, { body: 'No title.' }).expect(400)
        .then((res) => expect(res.body.code).toBe('announcement_title_required'));
      await postAnnouncementAs(admin, applicationId, { title: 'No body.' }).expect(400)
        .then((res) => expect(res.body.code).toBe('announcement_body_required'));
      await postAnnouncementAs(admin, applicationId, {
        title: 'Bad expiry', body: 'x', expires_at: 'not-a-date',
      }).expect(400)
        .then((res) => expect(res.body.code).toBe('invalid_announcement_expiry'));

      await request(app)
        .post(`/api/franchise/applications/${applicationId}/announcements`)
        .set('x-test-user', operator.id)
        .send({ title: 'Nope', body: 'Operators cannot post.' })
        .expect(403);
      await request(app)
        .delete(`/api/franchise/applications/${applicationId}/announcements/00000000-0000-0000-0000-000000000000`)
        .set('x-test-user', operator.id)
        .expect(403);
    });

    test('HQ deletes an announcement; deleting again is a 404, and a stranger cannot mark read', async () => {
      const operator = await addUser();
      const stranger = await addUser();
      const admin = await addUser('super_admin');
      const applicationId = await makeApplication(operator);
      const posted = await postAnnouncementAs(admin, applicationId, {
        title: 'To remove', body: 'Bye.',
      }).expect(201);
      const announcementId = posted.body.announcements[0].id;

      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/announcements/${announcementId}/read`)
        .set('x-test-user', stranger.id)
        .expect(404);
      await request(app)
        .post(`/api/franchise/my-applications/${applicationId}/announcements/00000000-0000-0000-0000-000000000000/read`)
        .set('x-test-user', operator.id)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('announcement_not_found'));

      const removed = await request(app)
        .delete(`/api/franchise/applications/${applicationId}/announcements/${announcementId}`)
        .set('x-test-user', admin.id)
        .expect(200);
      expect(removed.body.announcements).toHaveLength(0);

      await request(app)
        .delete(`/api/franchise/applications/${applicationId}/announcements/${announcementId}`)
        .set('x-test-user', admin.id)
        .expect(404)
        .then((res) => expect(res.body.code).toBe('announcement_not_found'));
    });
  });
});
