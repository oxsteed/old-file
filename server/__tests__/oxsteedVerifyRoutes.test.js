'use strict';
// OxSteed Verify route wiring (PR #1048 review H1/M1): the route
// must hand the service the evidence and tenantId the caller sent.
// A dropped field here silently makes Tier 3 unreachable and
// assisted tenant sessions unpriced, with service tests still green.
const express = require('express');
const request = require('supertest');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = { id: 'user-1' }; next(); },
}));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, res, next) => next(),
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
  requireSensitiveReauth: (req, res, next) => next(),
}));
jest.mock('../services/oxsteedVerifyService', () => ({
  rejectRawImages: jest.fn(),
  requestTier3: jest.fn(async () => ({ tier: 2, reviewId: 'r1' })),
  revokeConsent: jest.fn(async () => ({ revoked: true })),
  startEnrollmentSession: jest.fn(async () => ({ id: 's1' })),
  stationRecoveryQueue: jest.fn(async () => ({ stations: [], requests: [] })),
  decideRecovery: jest.fn(async () => ({ status: 'approved' })),
}));

const verify = require('../services/oxsteedVerifyService');
const router = require('../routes/oxsteedVerify');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/verify', router);
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message }));
  return app;
}

beforeEach(() => jest.clearAllMocks());

test('tier3 request route passes the evidence through', async () => {
  const evidence = {
    kind: 'business', evidenceRef: 'license-123',
    bondAttested: true, trainingAttested: true,
  };
  const res = await request(buildApp())
    .post('/api/verify/tier3/request').send({ evidence });
  expect(res.status).toBe(200);
  expect(verify.requestTier3).toHaveBeenCalledWith({ userId: 'user-1', evidence });
});

test('enrollment session route passes tenantId through', async () => {
  const res = await request(buildApp())
    .post('/api/verify/enrollment-sessions')
    .send({ kind: 'assisted', stationId: 'station-1', tenantId: 'tenant-1' });
  expect(res.status).toBe(201);
  expect(verify.startEnrollmentSession).toHaveBeenCalledWith({
    userId: 'user-1', kind: 'assisted', stationId: 'station-1', tenantId: 'tenant-1',
  });
});

test('consent revoke route passes tenantId through', async () => {
  const res = await request(buildApp())
    .post('/api/verify/consent/revoke')
    .send({ purpose: 'tier_attestation', tenantId: 'tenant-1' });
  expect(res.status).toBe(200);
  expect(verify.revokeConsent).toHaveBeenCalledWith({
    userId: 'user-1', purpose: 'tier_attestation', tenantId: 'tenant-1',
  });
});

test('station recovery discovery passes operator and presented ID through', async () => {
  const res = await request(buildApp())
    .get('/api/verify/recovery/station-pending')
    .query({ oxsteedId: 'OXP-1234-5678-9012' });
  expect(res.status).toBe(200);
  expect(verify.stationRecoveryQueue).toHaveBeenCalledWith({
    operatorUserId: 'user-1', oxsteedId: 'OXP-1234-5678-9012',
  });
});

test('station decide route passes station and note as operator decision', async () => {
  const res = await request(buildApp())
    .post('/api/verify/recovery/rec-1/station-decide')
    .send({ approve: true, stationId: 'station-1', note: 'in-person check' });
  expect(res.status).toBe(200);
  expect(verify.decideRecovery).toHaveBeenCalledWith({
    recoveryId: 'rec-1', deciderUserId: 'user-1', approve: true,
    viaStationOperator: true, stationId: 'station-1', note: 'in-person check',
  });
});
