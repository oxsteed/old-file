'use strict';

/**
 * Audit-fix batch 2026-12-11, Group 2 slice S1 (G2R-A1/A2/A3, G2-A6;
 * decisions D-1989/D-1990), against the real migrated schema through
 * the real household controller:
 *
 *   G2R-A1  setCoordinator / setSubstituteCoordinator /
 *           handoffDelegation / handoffCalendar notify the assignee;
 *           a blank-note substitute assignment is acknowledgeable
 *           (with and without a prior coordinator);
 *   G2R-A2  one coordinator per household: an isCoordinator invite
 *           clears the standing coordinator on accept (not before),
 *           setCoordinator false does not de-coordinate others, a
 *           past until is refused, and an expired-but-accepted row
 *           is not assignable by any of the four writes;
 *   G2R-A3  prefillTemplate carries the listTemplates scope gate:
 *           view_calendar-only and view_records-only delegates 403,
 *           book / schedule / coordinate delegates and the owner pass;
 *   G2-A6   the invite and re-invite emails tell a non-account
 *           invitee to create an account with the invited email.
 *
 * DB: disposable loopback database credit_statement_test only; the
 * suite skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed
 * at it. Coordinator gates run this; slice authors do not (shared DB).
 */
jest.unmock('pg');
jest.unmock('../db');
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable Group 2 S1 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'group2-s1-household-test-secret';
}

const pool = require('../db');
const householdCtrl = require('../controllers/householdController');
const notificationService = require('../services/notificationService');
const emailService = require('../utils/email');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

async function call(fn, req) {
  const res = mockRes();
  let nextErr = null;
  const next = (err) => { nextErr = err; };
  await fn(req, res, next);
  return { res, nextErr };
}

function futureIso(days) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

ddescribe('Group 2 fix 2026-12-11 S1', () => {
  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  async function makeUser() {
    const id = crypto.randomUUID();
    const email = `g2s1-${id.slice(0, 8)}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, onboarding_completed)
       VALUES ($1, $2, 'x', 'Test', 'Customer', 'customer', TRUE, TRUE, FALSE)`,
      [id, email],
    );
    return { id, email };
  }

  async function invite(ownerId, body) {
    return call(householdCtrl.inviteDelegation, { user: { id: ownerId }, body });
  }

  async function makeAccepted(ownerId, delegateId, scopes, extra = {}) {
    const { res } = await invite(ownerId, { delegateUserId: delegateId, scopes, ...extra });
    expect(res.statusCode).toBe(201);
    const id = res.payload.delegation.id;
    const accepted = await call(householdCtrl.acceptDelegation, {
      user: { id: delegateId }, params: { id },
    });
    expect(accepted.res.statusCode).toBe(200);
    expect(accepted.res.payload.delegation.status).toBe('accepted');
    return id;
  }

  function notificationsTo(userId) {
    return notificationService.sendNotification.mock.calls
      .map(([opts]) => opts)
      .filter((opts) => String(opts.userId) === String(userId));
  }

  test('G2R-A1: all four assignments notify the assignee; blank-note substitute ack succeeds', async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    const aId = await makeAccepted(owner.id, a.id, ['coordinate', 'schedule', 'view_calendar']);
    const bId = await makeAccepted(owner.id, b.id, ['coordinate', 'schedule', 'view_calendar']);

    notificationService.sendNotification.mockClear();
    const coord = await call(householdCtrl.setCoordinator, {
      user: { id: owner.id }, params: { id: aId }, body: { isCoordinator: true },
    });
    expect(coord.res.statusCode).toBe(200);
    expect(notificationsTo(a.id).some((n) => /coordinator/.test(n.body))).toBe(true);

    // Blank note: the substitute is notified, the sender is recorded,
    // and acknowledgment is pending without any note text.
    notificationService.sendNotification.mockClear();
    const sub = await call(householdCtrl.setSubstituteCoordinator, {
      user: { id: owner.id }, params: { id: bId }, body: { until: futureIso(7) },
    });
    expect(sub.res.statusCode).toBe(200);
    expect(sub.res.payload.delegation.handoffNote).toBeNull();
    expect(sub.res.payload.delegation.handoffFromDelegationId).toBe(aId);
    expect(sub.res.payload.delegation.handoffPending).toBe(true);
    expect(notificationsTo(b.id).some((n) => /substitute coordinator/.test(n.body))).toBe(true);

    const ack = await call(householdCtrl.acknowledgeHandoff, {
      user: { id: b.id }, params: { id: bId },
    });
    expect(ack.res.statusCode).toBe(200);
    expect(ack.res.payload.delegation.handoffAcknowledgedAt).toBeTruthy();
    expect(ack.res.payload.delegation.handoffPending).toBe(false);

    notificationService.sendNotification.mockClear();
    const handoff = await call(householdCtrl.handoffDelegation, {
      user: { id: owner.id }, params: { id: bId }, body: { toDelegationId: aId },
    });
    expect(handoff.res.statusCode).toBe(200);
    expect(handoff.res.payload.delegation.handoffPending).toBe(true);
    expect(notificationsTo(a.id).some((n) => /handed to you/.test(n.body))).toBe(true);

    notificationService.sendNotification.mockClear();
    const cal = await call(householdCtrl.handoffCalendar, {
      user: { id: owner.id }, body: { fromDelegationId: aId, toDelegationId: bId },
    });
    expect(cal.res.statusCode).toBe(200);
    expect(cal.res.payload.delegation.handoffPending).toBe(true);
    expect(notificationsTo(b.id).some((n) => /calendar was handed to you/.test(n.body))).toBe(true);
  });

  test('G2R-A1: blank-note substitute ack succeeds with no prior coordinator, and records once', async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const aId = await makeAccepted(owner.id, a.id, ['coordinate', 'view_calendar']);

    const sub = await call(householdCtrl.setSubstituteCoordinator, {
      user: { id: owner.id }, params: { id: aId }, body: { until: futureIso(3), note: '   ' },
    });
    expect(sub.res.statusCode).toBe(200);
    expect(sub.res.payload.delegation.handoffNote).toBeNull();
    expect(sub.res.payload.delegation.handoffFromDelegationId).toBeNull();
    expect(sub.res.payload.delegation.handoffPending).toBe(true);

    const ack = await call(householdCtrl.acknowledgeHandoff, {
      user: { id: a.id }, params: { id: aId },
    });
    expect(ack.res.statusCode).toBe(200);
    const at = ack.res.payload.delegation.handoffAcknowledgedAt;
    expect(at).toBeTruthy();
    const again = await call(householdCtrl.acknowledgeHandoff, {
      user: { id: a.id }, params: { id: aId },
    });
    expect(again.res.statusCode).toBe(200);
    expect(new Date(again.res.payload.delegation.handoffAcknowledgedAt).getTime())
      .toBe(new Date(at).getTime());
  });

  test('G2R-A2: isCoordinator invite clears the standing coordinator on accept, not before', async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const c = await makeUser();
    const aId = await makeAccepted(owner.id, a.id, ['coordinate', 'view_calendar']);
    const coord = await call(householdCtrl.setCoordinator, {
      user: { id: owner.id }, params: { id: aId }, body: { isCoordinator: true },
    });
    expect(coord.res.statusCode).toBe(200);

    const { res } = await invite(owner.id, {
      delegateUserId: c.id, scopes: ['coordinate'], isCoordinator: true,
    });
    expect(res.statusCode).toBe(201);
    const cId = res.payload.delegation.id;
    // Pending invite does not de-coordinate the household.
    const before = await pool.query(
      'SELECT is_coordinator FROM household_delegations WHERE id = $1', [aId],
    );
    expect(before.rows[0].is_coordinator).toBe(true);

    const accepted = await call(householdCtrl.acceptDelegation, {
      user: { id: c.id }, params: { id: cId },
    });
    expect(accepted.res.statusCode).toBe(200);
    expect(accepted.res.payload.delegation.isCoordinator).toBe(true);
    const { rows } = await pool.query(
      `SELECT id FROM household_delegations
        WHERE owner_id = $1 AND is_coordinator = TRUE AND status = 'accepted'`,
      [owner.id],
    );
    expect(rows.map((r) => r.id)).toEqual([cId]);
  });

  test('G2R-A2: setCoordinator false does not de-coordinate others; past until is refused', async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    const aId = await makeAccepted(owner.id, a.id, ['coordinate', 'view_calendar']);
    const bId = await makeAccepted(owner.id, b.id, ['coordinate', 'view_calendar']);
    await call(householdCtrl.setCoordinator, {
      user: { id: owner.id }, params: { id: aId }, body: { isCoordinator: true },
    });

    const unsetB = await call(householdCtrl.setCoordinator, {
      user: { id: owner.id }, params: { id: bId }, body: { isCoordinator: false },
    });
    expect(unsetB.res.statusCode).toBe(200);
    const aRow = await pool.query(
      'SELECT is_coordinator FROM household_delegations WHERE id = $1', [aId],
    );
    expect(aRow.rows[0].is_coordinator).toBe(true);

    const past = await call(householdCtrl.setCoordinator, {
      user: { id: owner.id }, params: { id: bId },
      body: { isCoordinator: true, until: new Date(Date.now() - 1000).toISOString() },
    });
    expect(past.res.statusCode).toBe(400);
    const bRow = await pool.query(
      'SELECT is_coordinator FROM household_delegations WHERE id = $1', [bId],
    );
    expect(bRow.rows[0].is_coordinator).toBe(false);
    const aStill = await pool.query(
      'SELECT is_coordinator FROM household_delegations WHERE id = $1', [aId],
    );
    expect(aStill.rows[0].is_coordinator).toBe(true);
  });

  test('G2R-A2: an expired-but-accepted delegation is not assignable by any of the four writes', async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    const aId = await makeAccepted(owner.id, a.id, ['coordinate', 'view_calendar']);
    const bId = await makeAccepted(owner.id, b.id, ['coordinate', 'view_calendar']);
    await pool.query(
      `UPDATE household_delegations SET expires_at = NOW() - interval '1 day' WHERE id = $1`,
      [aId],
    );

    const coord = await call(householdCtrl.setCoordinator, {
      user: { id: owner.id }, params: { id: aId }, body: { isCoordinator: true },
    });
    expect(coord.res.statusCode).toBe(409);

    const sub = await call(householdCtrl.setSubstituteCoordinator, {
      user: { id: owner.id }, params: { id: aId }, body: { until: futureIso(7) },
    });
    expect(sub.res.statusCode).toBe(409);

    const handoff = await call(householdCtrl.handoffDelegation, {
      user: { id: owner.id }, params: { id: bId }, body: { toDelegationId: aId },
    });
    expect(handoff.res.statusCode).toBe(400);

    const cal = await call(householdCtrl.handoffCalendar, {
      user: { id: owner.id }, body: { fromDelegationId: bId, toDelegationId: aId },
    });
    expect(cal.res.statusCode).toBe(400);

    const { rows } = await pool.query(
      'SELECT status, is_coordinator FROM household_delegations WHERE id = $1', [aId],
    );
    expect(rows[0].status).toBe('expired');
    expect(rows[0].is_coordinator).toBe(false);
  });

  test('G2R-A3: prefillTemplate scope gate matches listTemplates', async () => {
    const owner = await makeUser();
    const created = await call(householdCtrl.createTemplate, {
      user: { id: owner.id },
      body: {
        name: 'Weekly check', serviceName: 'Fix the sink', frequency: 'weekly',
        serviceLocation: '12 Main St', recipientName: 'Rita Relative',
        recipientPhone: '555-0100', description: 'Gate code on file',
      },
    });
    expect(created.res.statusCode).toBe(201);
    const templateId = created.res.payload.template.id;

    async function prefillAs(scopes) {
      const delegate = await makeUser();
      await makeAccepted(owner.id, delegate.id, scopes);
      return call(householdCtrl.prefillTemplate, {
        user: { id: delegate.id }, params: { id: templateId },
      });
    }

    const calendarOnly = await prefillAs(['view_calendar']);
    expect(calendarOnly.res.statusCode).toBe(403);
    expect(calendarOnly.res.payload.prefill).toBeUndefined();

    const recordsOnly = await prefillAs(['view_records']);
    expect(recordsOnly.res.statusCode).toBe(403);
    expect(recordsOnly.res.payload.prefill).toBeUndefined();

    for (const scope of ['book', 'schedule', 'coordinate']) {
      const ok = await prefillAs([scope]);
      expect(ok.res.statusCode).toBe(200);
      expect(ok.res.payload.prefill.recipientPhone).toBe('555-0100');
      expect(ok.res.payload.prefill.ownerId).toBe(owner.id);
    }

    const ownerPrefill = await call(householdCtrl.prefillTemplate, {
      user: { id: owner.id }, params: { id: templateId },
    });
    expect(ownerPrefill.res.statusCode).toBe(200);
  });

  test('G2-A6: invite and re-invite emails carry the create-account line', async () => {
    const owner = await makeUser();
    const freshEmail = `g2s1-invite-${crypto.randomUUID().slice(0, 8)}@example.invalid`;
    emailService.sendEmail.mockClear();
    const { res } = await invite(owner.id, { delegateEmail: freshEmail, scopes: ['book'] });
    expect(res.statusCode).toBe(201);
    const inviteMail = emailService.sendEmail.mock.calls
      .map(([opts]) => opts).find((opts) => opts.to === freshEmail);
    expect(inviteMail).toBeTruthy();
    expect(inviteMail.text).toContain('create one with this email first');
    expect(inviteMail.text).toContain('/household');

    const delegate = await makeUser();
    const delegationId = await makeAccepted(owner.id, delegate.id, ['book']);
    const revoked = await call(householdCtrl.revokeDelegation, {
      user: { id: owner.id }, params: { id: delegationId }, body: {},
    });
    expect(revoked.res.statusCode).toBe(200);
    emailService.sendEmail.mockClear();
    const reinvite = await call(householdCtrl.reinviteDelegation, {
      user: { id: owner.id }, params: { id: delegationId }, body: {},
    });
    expect(reinvite.res.statusCode).toBe(201);
    const reinviteMail = emailService.sendEmail.mock.calls
      .map(([opts]) => opts).find((opts) => opts.to === delegate.email);
    expect(reinviteMail).toBeTruthy();
    expect(reinviteMail.text).toContain('create one with this email first');
    expect(reinviteMail.text).toContain('/household');
  });
});
