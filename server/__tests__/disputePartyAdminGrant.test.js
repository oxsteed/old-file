'use strict';

// G18R2-A1: dispute party routes (detail, evidence submit, evidence
// visibility, message) treated any admin role as a dispute admin with
// no manage_disputes grant. An ungranted admin could read admin-only
// evidence, notes, and the opener email, and share or unshare anyone's
// evidence. Dispute-admin treatment now requires super_admin or a
// global manage_disputes grant, matching the admin routes.

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');

jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(),
  getSignedDownloadUrl: jest.fn().mockResolvedValue(null),
  deleteFile: jest.fn().mockResolvedValue(undefined),
}));

const disputeController = require('../controllers/disputeController');

const PARTY_ID = '00000000-0000-4000-8000-000000000111';
const OTHER_ID = '00000000-0000-4000-8000-000000000222';
const ADMIN_ID = '00000000-0000-4000-8000-000000000333';

const disputeRow = {
  id: '41',
  opened_by: PARTY_ID,
  against_user: OTHER_ID,
  client_id: PARTY_ID,
  assigned_helper_id: OTHER_ID,
  status: 'open',
  admin_notes: 'internal note',
  resolution_notes: 'internal resolution',
  opened_by_email: 'party@example.com',
};

let grantRows = [];

function routeQueries() {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('admin_permission_grants')) return { rows: grantRows };
    if (text.includes('FROM businesses')) return { rows: [] };
    if (text.includes('WHERE d.id = $1')) return { rows: [disputeRow] };
    if (text.includes('UPDATE dispute_evidence')) {
      return { rows: [{ id: '7', dispute_id: '41', submitted_by: PARTY_ID, visibility: 'shared', file_url: null }] };
    }
    if (text.includes('FROM dispute_evidence de')) {
      if (text.includes('de.id = $1')) {
        return { rows: [{ id: '7', dispute_id: '41', submitted_by: PARTY_ID, opened_by: PARTY_ID, against_user: OTHER_ID, client_id: PARTY_ID, assigned_helper_id: OTHER_ID, file_url: null }] };
      }
      return { rows: [] };
    }
    if (text.includes('FROM dispute_messages')) return { rows: [] };
    if (text.includes('FROM disputes')) return { rows: [disputeRow] };
    return { rows: [] };
  });
}

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.get('/api/disputes/:disputeId', disputeController.getDispute);
  app.post('/api/disputes/:disputeId/evidence', disputeController.submitEvidence);
  app.patch('/api/disputes/:disputeId/evidence/:evidenceId/visibility', disputeController.setEvidenceVisibility);
  app.post('/api/disputes/:disputeId/messages', disputeController.sendDisputeMessage);
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  grantRows = [];
  routeQueries();
});

describe('G18R2-A1 dispute party routes require manage_disputes for admin treatment', () => {
  test('ungranted admin cannot read a dispute they are not a party to', async () => {
    const res = await request(buildApp({ id: ADMIN_ID, role: 'admin' })).get('/api/disputes/41');
    expect(res.status).toBe(403);
  });

  test('granted admin reads the dispute with admin fields', async () => {
    grantRows = [{ id: 'g1', region_id: null }];
    const res = await request(buildApp({ id: ADMIN_ID, role: 'admin' })).get('/api/disputes/41');
    expect(res.status).toBe(200);
    expect(res.body.dispute.admin_notes).toBe('internal note');
    expect(res.body.dispute.opened_by_email).toBe('party@example.com');
  });

  test('region-scoped grant does not confer dispute-admin treatment', async () => {
    grantRows = [{ id: 'g1', region_id: 'region-1' }];
    const res = await request(buildApp({ id: ADMIN_ID, role: 'admin' })).get('/api/disputes/41');
    expect(res.status).toBe(403);
  });

  test('super_admin reads without a grant lookup', async () => {
    const res = await request(buildApp({ id: ADMIN_ID, role: 'super_admin' })).get('/api/disputes/41');
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('admin_permission_grants'))).toBe(false);
  });

  test('party keeps party access with admin fields stripped', async () => {
    const res = await request(buildApp({ id: PARTY_ID, role: 'customer' })).get('/api/disputes/41');
    expect(res.status).toBe(200);
    expect(res.body.dispute.admin_notes).toBeUndefined();
    expect(res.body.dispute.opened_by_email).toBeUndefined();
  });

  test('ungranted admin who is a party reads as a party, not as admin', async () => {
    const res = await request(buildApp({ id: PARTY_ID, role: 'admin' })).get('/api/disputes/41');
    expect(res.status).toBe(200);
    expect(res.body.dispute.admin_notes).toBeUndefined();
    expect(res.body.dispute.opened_by_email).toBeUndefined();
  });

  test('ungranted admin cannot submit evidence, message, or change visibility', async () => {
    const app = buildApp({ id: ADMIN_ID, role: 'admin' });
    const evidence = await request(app).post('/api/disputes/41/evidence').send({ content: 'note' });
    expect(evidence.status).toBe(403);
    const message = await request(app).post('/api/disputes/41/messages').send({ message: 'hello' });
    expect(message.status).toBe(403);
    const visibility = await request(app)
      .patch('/api/disputes/41/evidence/7/visibility')
      .send({ visibility: 'shared' });
    expect(visibility.status).toBe(403);
  });

  test('granted admin can change evidence visibility', async () => {
    grantRows = [{ id: 'g1', region_id: null }];
    const res = await request(buildApp({ id: ADMIN_ID, role: 'admin' }))
      .patch('/api/disputes/41/evidence/7/visibility')
      .send({ visibility: 'shared' });
    expect(res.status).toBe(200);
    expect(res.body.evidence.visibility).toBe('shared');
  });

  test('submitter party can still change own evidence visibility', async () => {
    const res = await request(buildApp({ id: PARTY_ID, role: 'customer' }))
      .patch('/api/disputes/41/evidence/7/visibility')
      .send({ visibility: 'shared' });
    expect(res.status).toBe(200);
  });
});
