'use strict';
// OxSteed Verify station-operator recovery route suite (PR #1048
// review M7 follow-up): station-procedure approval is bound to the
// operator of the station that ran it, and that operator is usually
// not an admin, so the decide path must be reachable by an
// authenticated station owner with fresh step-up, with discovery of
// the pending request by the OxSteed ID presented in person.
// Auth, admin, and step-up middleware are header stubs here (their
// own suites cover them); the router, service, and database are
// real. Runs where STATEMENT_TEST_DATABASE_URL points at the
// migrated disposable database.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_URL && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
}
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (TEST_URL && !valid && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL must be the loopback credit_statement_test database');
}
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

process.env.VERIFY_EMBEDDING_KEY_B64 =
  Buffer.from('oxsteed-verify-test-key-32byte!!').toString('base64');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    const id = req.get('x-test-user-id');
    if (!id) return res.status(401).json({ error: 'Authentication required' });
    req.user = { id, role: req.get('x-test-role') || 'customer' };
    return next();
  },
}));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, res, next) => (req.user && req.user.role === 'admin'
    ? next() : res.status(403).json({ error: 'Admin required' })),
  requirePermission: () => (req, res, next) => next(),
}));
jest.mock('../middleware/rejectImpersonated', () => ({
  rejectImpersonated: (req, res, next) => next(),
}));
jest.mock('../middleware/rateLimiter', () => ({
  strictLimiter: (req, res, next) => next(),
  authenticatedLimiter: (req, res, next) => next(),
}));
jest.mock('../middleware/requireSensitiveReauth', () => ({
  requireSensitiveReauth: (req, res, next) => {
    if (!req.body || req.body.currentPassword !== 'step-up-ok') {
      return res.status(401).json({ error: 'Enter your current password to confirm.', code: 'reauth_password_required' });
    }
    delete req.body.currentPassword;
    delete req.body.totpCode;
    req.sensitiveReauthAt = new Date();
    return next();
  },
}));

const express = require('express');
const request = require('supertest');

describeDb('oxsteed verify station-operator recovery routes', () => {
  jest.setTimeout(60000);
  let pool; let verify; let app;
  let owner; let otherOwner; let admin; let bystander; let ownerStation; let otherStation;
  const tag = `vs${Date.now()}`;

  const as = (userId, role = 'customer') => ({
    'x-test-user-id': userId, 'x-test-role': role,
  });
  const mkUser = async (name, role = 'customer') => {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
      [`${tag}-${name}@example.invalid`, name, role]);
    return rows[0].id;
  };
  const mkStation = async (ownerId, name) => {
    const { rows } = await pool.query(
      `INSERT INTO credit_stations(owner_user_id, name, country_code, status)
       VALUES ($1,$2,'HT','active') RETURNING id`, [ownerId, `${tag} ${name}`]);
    return rows[0].id;
  };
  // A fresh identity plus a pending station-procedure request from a
  // requester who holds no identity, so approval can rebind.
  const pendingStationRecovery = async (name) => {
    const victim = await mkUser(`${name}-victim`);
    const requester = await mkUser(`${name}-requester`);
    const identity = (await verify.enroll({
      userId: victim, dateOfBirth: '1990-05-01', countryCode: 'HT',
    })).identity;
    await verify.requestRecovery({
      requesterUserId: requester, oxsteedId: identity.oxsteedId,
      method: 'station_procedure',
    });
    const { rows } = await pool.query(
      `SELECT r.id FROM verify_recovery_requests r
       JOIN verify_identities i ON i.id=r.identity_id
       WHERE i.oxsteed_id=$1 AND r.method='station_procedure' AND r.status='pending'`,
      [identity.oxsteedId]);
    return { victim, requester, identity, recoveryId: rows[0].id };
  };
  const statusOf = async (recoveryId) => {
    const { rows } = await pool.query(
      'SELECT status FROM verify_recovery_requests WHERE id=$1', [recoveryId]);
    return rows[0].status;
  };

  beforeAll(async () => {
    pool = require('../db');
    verify = require('../services/oxsteedVerifyService');
    app = express();
    app.use(express.json());
    app.use('/api/verify', require('../routes/oxsteedVerify'));
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => res
      .status(err.statusCode || 500).json({ error: err.message, code: err.code }));
    owner = await mkUser('owner');
    otherOwner = await mkUser('other-owner');
    admin = await mkUser('admin', 'admin');
    bystander = await mkUser('bystander');
    ownerStation = await mkStation(owner, 'owner station');
    otherStation = await mkStation(otherOwner, 'other station');
  });

  test('non-admin station owner discovers and approves, fresh step-up required', async () => {
    const { requester, identity, recoveryId } = await pendingStationRecovery('approve');
    const found = await request(app)
      .get('/api/verify/recovery/station-pending')
      .query({ oxsteedId: identity.oxsteedId })
      .set(as(owner));
    expect(found.status).toBe(200);
    expect(found.body.stations.map((s) => s.id)).toContain(ownerStation);
    expect(found.body.requests).toHaveLength(1);
    expect(found.body.requests[0]).toMatchObject({
      id: recoveryId, oxsteedId: identity.oxsteedId, requestedByMe: false,
    });
    expect(found.body.requests[0].requesterEmailMasked).toContain('***@');
    expect(found.body.requests[0].requesterEmailMasked).not.toContain(tag);

    const noStepUp = await request(app)
      .post(`/api/verify/recovery/${recoveryId}/station-decide`)
      .set(as(owner))
      .send({ approve: true, stationId: ownerStation, note: 'in-person check' });
    expect(noStepUp.status).toBe(401);
    expect(await statusOf(recoveryId)).toBe('pending');

    const decided = await request(app)
      .post(`/api/verify/recovery/${recoveryId}/station-decide`)
      .set(as(owner))
      .send({
        approve: true, stationId: ownerStation,
        note: 'in-person check with two documents',
        currentPassword: 'step-up-ok',
      });
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({ status: 'approved', oxsteedId: identity.oxsteedId });
    expect((await verify.getMyIdentity(requester)).identity.oxsteedId)
      .toBe(identity.oxsteedId);
  });

  test('non-owner citing another operator station gets 403; no-station caller discovers nothing', async () => {
    const { identity, recoveryId } = await pendingStationRecovery('nonowner');
    const blind = await request(app)
      .get('/api/verify/recovery/station-pending')
      .query({ oxsteedId: identity.oxsteedId })
      .set(as(bystander));
    expect(blind.status).toBe(200);
    expect(blind.body).toEqual({ stations: [], requests: [] });

    const refused = await request(app)
      .post(`/api/verify/recovery/${recoveryId}/station-decide`)
      .set(as(otherOwner))
      .send({
        approve: true, stationId: ownerStation,
        note: 'citing a station I do not operate',
        currentPassword: 'step-up-ok',
      });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('verify_recovery_station_decider_mismatch');
    expect(await statusOf(recoveryId)).toBe('pending');

    // Admin who does not operate the station cannot approve it
    // either, but admin reject still works.
    const adminStationApprove = await request(app)
      .post(`/api/verify/admin/recovery/${recoveryId}/decide`)
      .set(as(admin, 'admin'))
      .send({ approve: true, stationId: ownerStation, note: 'admin attesting another station' });
    expect(adminStationApprove.status).toBe(403);
    expect(adminStationApprove.body.code).toBe('verify_recovery_station_decider_mismatch');
    expect(await statusOf(recoveryId)).toBe('pending');
    const adminReject = await request(app)
      .post(`/api/verify/admin/recovery/${recoveryId}/decide`)
      .set(as(admin, 'admin'))
      .send({ approve: false, note: 'procedure not proven' });
    expect(adminReject.status).toBe(200);
    expect(adminReject.body).toEqual({ status: 'rejected' });
    expect(await statusOf(recoveryId)).toBe('rejected');
  });

  test('requester who operates the station cannot approve their own recovery', async () => {
    const victim = await mkUser('self-victim');
    const identity = (await verify.enroll({
      userId: victim, dateOfBirth: '1990-05-01', countryCode: 'HT',
    })).identity;
    await verify.requestRecovery({
      requesterUserId: owner, oxsteedId: identity.oxsteedId,
      method: 'station_procedure',
    });
    const { rows } = await pool.query(
      `SELECT r.id FROM verify_recovery_requests r
       JOIN verify_identities i ON i.id=r.identity_id
       WHERE i.oxsteed_id=$1 AND r.requester_user_id=$2 AND r.status='pending'`,
      [identity.oxsteedId, owner]);
    const recoveryId = rows[0].id;
    const found = await request(app)
      .get('/api/verify/recovery/station-pending')
      .query({ oxsteedId: identity.oxsteedId })
      .set(as(owner));
    expect(found.body.requests[0].requestedByMe).toBe(true);
    const refused = await request(app)
      .post(`/api/verify/recovery/${recoveryId}/station-decide`)
      .set(as(owner))
      .send({
        approve: true, stationId: ownerStation, note: 'my own request',
        currentPassword: 'step-up-ok',
      });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('verify_recovery_self_approve');
    expect(await statusOf(recoveryId)).toBe('pending');
  });

  test('station operator can reject, and cannot decide other methods', async () => {
    const { recoveryId } = await pendingStationRecovery('reject');
    const rejected = await request(app)
      .post(`/api/verify/recovery/${recoveryId}/station-decide`)
      .set(as(otherOwner))
      .send({
        approve: false, stationId: otherStation, note: 'person could not prove identity',
        currentPassword: 'step-up-ok',
      });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toEqual({ status: 'rejected' });

    const victim = await mkUser('facepin-victim');
    const requester = await mkUser('facepin-requester');
    const identity = (await verify.enroll({
      userId: victim, dateOfBirth: '1990-05-01', countryCode: 'HT',
    })).identity;
    await verify.requestRecovery({
      requesterUserId: requester, oxsteedId: identity.oxsteedId, method: 'face_pin',
    });
    const { rows } = await pool.query(
      `SELECT id FROM verify_recovery_requests
       WHERE requester_user_id=$1 AND method='face_pin' AND status='pending'`,
      [requester]);
    const refused = await request(app)
      .post(`/api/verify/recovery/${rows[0].id}/station-decide`)
      .set(as(owner))
      .send({
        approve: true, stationId: ownerStation, note: 'wrong method',
        currentPassword: 'step-up-ok',
      });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('verify_recovery_forbidden');
    expect(await statusOf(rows[0].id)).toBe('pending');
  });
});
