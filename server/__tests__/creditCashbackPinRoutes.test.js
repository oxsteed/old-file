'use strict';
// Station PIN route wiring (D-2283): POST /api/credit-cashback/pin
// must match the recovery PIN endpoint protection, in order:
// strictLimiter, rejectImpersonated, requireSensitiveReauth. A
// stolen session alone can never reset the station PIN or clear its
// lockout. Deny-capable mocks prove each gate stops the service.
const express = require('express');
const request = require('supertest');

const order = [];
jest.mock('../middleware/auth', () => ({
  authenticate: (req, res, next) => { req.user = { id: 'user-1' }; next(); },
}));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, res, next) => next(),
  // This fixture exercises customer PIN routes, never the retail admin queue.
  requireSuperAdmin: (req, res) => res.sendStatus(403),
  requirePermission: () => (req, res, next) => next(),
}));
jest.mock('../middleware/rejectImpersonated', () => ({
  rejectImpersonated: jest.fn((req, res, next) => { order.push('impersonated'); next(); }),
}));
jest.mock('../middleware/rateLimiter', () => ({
  strictLimiter: jest.fn((req, res, next) => { order.push('strict'); next(); }),
  authenticatedLimiter: jest.fn((req, res, next) => { order.push('authenticated'); next(); }),
  // The consent-preview route mounts generalLimiter ahead of
  // authenticatedLimiter; the router fails to load without it.
  generalLimiter: jest.fn((req, res, next) => { order.push('general'); next(); }),
}));
jest.mock('../middleware/requireSensitiveReauth', () => ({
  requireSensitiveReauth: jest.fn((req, res, next) => {
    order.push('reauth');
    delete req.body.currentPassword;
    delete req.body.totpCode;
    next();
  }),
}));
jest.mock('../services/creditCashbackService', () => ({}));
jest.mock('../services/creditBonusNotifications', () => ({}));
jest.mock('../services/creditStationsService', () => ({
  setPin: jest.fn(async () => ({ pinSet: true, reset: true, lockoutCleared: true })),
  pinStatus: jest.fn(async () => ({ pinSet: true, pinLocked: false })),
}));
jest.mock('../services/auditLoggerService', () => ({
  logSecurityEvent: jest.fn(),
  extractRequestDetails: jest.fn(() => ({ ipAddress: '127.0.0.1', userAgent: 'jest' })),
}));
jest.mock('../db', () => ({ query: jest.fn(async () => ({ rows: [] })) }));

const stations = require('../services/creditStationsService');
const { logSecurityEvent } = require('../services/auditLoggerService');
const { strictLimiter, authenticatedLimiter, generalLimiter } = require('../middleware/rateLimiter');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireSensitiveReauth } = require('../middleware/requireSensitiveReauth');
const router = require('../routes/creditCashbackStations');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/credit-cashback', router);
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));
  return app;
}

beforeEach(() => {
  jest.clearAllMocks();
  order.length = 0;
  strictLimiter.mockImplementation((req, res, next) => { order.push('strict'); next(); });
  authenticatedLimiter.mockImplementation((req, res, next) => { order.push('authenticated'); next(); });
  generalLimiter.mockImplementation((req, res, next) => { order.push('general'); next(); });
  rejectImpersonated.mockImplementation((req, res, next) => { order.push('impersonated'); next(); });
  requireSensitiveReauth.mockImplementation((req, res, next) => {
    order.push('reauth');
    delete req.body.currentPassword;
    delete req.body.totpCode;
    next();
  });
  stations.setPin.mockResolvedValue({ pinSet: true, reset: true, lockoutCleared: true });
  stations.pinStatus.mockResolvedValue({ pinSet: true, pinLocked: false });
});

test('step-up denies: session alone cannot set the station PIN', async () => {
  requireSensitiveReauth.mockImplementation((req, res) => res.status(401).json({
    error: 'Enter your current password to confirm.', code: 'reauth_password_required',
  }));
  const res = await request(buildApp()).post('/api/credit-cashback/pin').send({ pin: '1234' });
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('reauth_password_required');
  expect(stations.setPin).not.toHaveBeenCalled();
  expect(logSecurityEvent).not.toHaveBeenCalled();
});

test('rate limiter denies before impersonation check, step-up, and service', async () => {
  strictLimiter.mockImplementation((req, res) => res.status(429).json({ error: 'Rate limit exceeded' }));
  const res = await request(buildApp()).post('/api/credit-cashback/pin')
    .send({ pin: '1234', currentPassword: 'secret' });
  expect(res.status).toBe(429);
  expect(rejectImpersonated).not.toHaveBeenCalled();
  expect(requireSensitiveReauth).not.toHaveBeenCalled();
  expect(stations.setPin).not.toHaveBeenCalled();
});

test('impersonated session is denied and the service never runs', async () => {
  rejectImpersonated.mockImplementation((req, res) => res.status(403).json({
    error: 'Impersonated sessions cannot perform this action.', code: 'impersonation_blocked',
  }));
  const res = await request(buildApp()).post('/api/credit-cashback/pin')
    .send({ pin: '1234', currentPassword: 'secret' });
  expect(res.status).toBe(403);
  expect(requireSensitiveReauth).not.toHaveBeenCalled();
  expect(stations.setPin).not.toHaveBeenCalled();
});

test('success: gates run in order, credentials never reach the service, audit has no PIN', async () => {
  const res = await request(buildApp()).post('/api/credit-cashback/pin')
    .send({ pin: '1234', currentPassword: 'secret', totpCode: '654321' });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ pinSet: true, reset: true, lockoutCleared: true });
  expect(order).toEqual(['strict', 'impersonated', 'reauth']);
  expect(stations.setPin).toHaveBeenCalledTimes(1);
  expect(stations.setPin).toHaveBeenCalledWith({ userId: 'user-1', pin: '1234' });
  expect(logSecurityEvent).toHaveBeenCalledTimes(1);
  const [action, options] = logSecurityEvent.mock.calls[0];
  expect(action).toBe('station_pin_set');
  expect(options.details).toEqual({ reset: true, lockoutCleared: true });
  expect(JSON.stringify(options)).not.toContain('1234');
  expect(JSON.stringify(options)).not.toContain('secret');
  expect(JSON.stringify(options)).not.toContain('654321');
});

test('GET /pin returns booleans only, behind the authenticated limiter', async () => {
  const res = await request(buildApp()).get('/api/credit-cashback/pin');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ pinSet: true, pinLocked: false });
  expect(Object.keys(res.body).sort()).toEqual(['pinLocked', 'pinSet']);
  expect(authenticatedLimiter).toHaveBeenCalled();
  expect(stations.pinStatus).toHaveBeenCalledWith('user-1');
  expect(requireSensitiveReauth).not.toHaveBeenCalled();
});
