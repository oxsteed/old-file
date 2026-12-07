'use strict';

const express = require('express');
const request = require('supertest');

jest.mock('../middleware/auth', () => ({
  authenticate: (_req, _res, next) => next(),
}));
jest.mock('../db', () => ({
  // Slice C: requireDisputeHelperCapability (inline in routes/disputes.js)
  // looks up the dispute's helper before passing through; no row means
  // the request proceeds as a non-helper party.
  query: jest.fn(async () => ({ rows: [] })),
}));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (_req, _res, next) => next(),
  requirePermission: () => (_req, _res, next) => next(),
}));
jest.mock('../controllers/disputeController', () => ({
  openDispute: (_req, res) => res.status(201).json({ route: 'user-open' }),
  getMyDisputes: (_req, res) => res.json({ route: 'user-list' }),
  getDispute: (req, res) => res.json({ route: 'user-detail', disputeId: req.params.disputeId }),
  submitEvidence: (_req, res) => res.json({ route: 'user-evidence' }),
  // Slice C item 28 (G18-A20): the visibility route must exist for the
  // route file to load; without this the mock leaves the handler
  // undefined and Express throws at registration.
  setEvidenceVisibility: (req, res) => res.json({ route: 'user-evidence-visibility', disputeId: req.params.disputeId, evidenceId: req.params.evidenceId }),
  sendDisputeMessage: (_req, res) => res.json({ route: 'user-message' }),
}));
jest.mock('../controllers/disputeAdminController', () => ({
  getAllDisputes: (_req, res) => res.json({ route: 'admin-list' }),
  startReview: (req, res) => res.json({ route: 'admin-review', disputeId: req.params.disputeId }),
  reopenDispute: (req, res) => res.json({ route: 'admin-reopen', disputeId: req.params.disputeId }),
  resolveDispute: (req, res) => res.json({ route: 'admin-resolve', disputeId: req.params.disputeId }),
}));

const disputeRoutes = require('../routes/disputes');

function buildApp() {
  const app = express();
  app.use('/api/disputes', disputeRoutes);
  return app;
}

test('admin dispute routes are not swallowed by /:disputeId', async () => {
  const app = buildApp();

  await request(app)
    .get('/api/disputes/admin/all')
    .expect(200)
    .expect({ route: 'admin-list' });

  await request(app)
    .post('/api/disputes/admin/123/review')
    .expect(200)
    .expect({ route: 'admin-review', disputeId: '123' });

  await request(app)
    .post('/api/disputes/admin/123/reopen')
    .expect(200)
    .expect({ route: 'admin-reopen', disputeId: '123' });

  // Slice C item 28: the visibility route resolves to its own handler
  // and is not swallowed by /:disputeId.
  await request(app)
    .post('/api/disputes/123/evidence/456/visibility')
    .expect(200)
    .expect({ route: 'user-evidence-visibility', disputeId: '123', evidenceId: '456' });
});
