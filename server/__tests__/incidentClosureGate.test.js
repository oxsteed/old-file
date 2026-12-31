'use strict';

// G19R2-B3 / G19R2-B4 / G19R-B15 regression coverage: webhook incident
// scoping, the incident closure gate, and the live resolve route.

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
const { generateTokens } = require('../middleware/auth');
const { canonicalFixtureContact } = require('./helpers/canonicalFixtureContact');
const incidentStore = require('../services/incidentStore');
const queueClosure = require('../services/queueClosure');
const { webhookFailureIncident } = require('../jobs/webhookRetryWorker');
const monitoringRoutes = require('../routes/monitoring');

const COMMANDER_ID = '00000000-0000-4000-8000-000000000991';
const VERIFIER_ID = '00000000-0000-4000-8000-000000000992';

function incidentRow(overrides = {}) {
  return {
    id: 42,
    type: 'webhook_delivery_failed',
    severity: 'warning',
    message: 'Webhook delivery exhausted its retry budget',
    details: { root_cause: 'Endpoint returned 500 for every attempt' },
    commander_id: COMMANDER_ID,
    acknowledged_by: COMMANDER_ID,
    verified_by: VERIFIER_ID,
    verified_at: '2026-12-11T00:00:00.000Z',
    resolved_at: null,
    resolution_notes: null,
    ...overrides,
  };
}

beforeEach(() => resetMocks());

describe('G19R2-B3 webhook incident scoping', () => {
  test('dedupe key is scoped to business and webhook, details carry the failure count', () => {
    const a = webhookFailureIncident({
      delivery: { id: 'delivery-1', webhook_id: 'webhook-1' },
      webhook: { business_id: 7 },
      failureCount: 3,
    });
    const b = webhookFailureIncident({
      delivery: { id: 'delivery-2', webhook_id: 'webhook-2' },
      webhook: { business_id: 8 },
      failureCount: 1,
    });
    expect(a.dedupeKey).toBe('webhook_delivery_failed:7:webhook-1');
    expect(b.dedupeKey).toBe('webhook_delivery_failed:8:webhook-2');
    expect(a.dedupeKey).not.toBe(b.dedupeKey);
    expect(a.details).toMatchObject({
      businessId: 7, webhookId: 'webhook-1', deliveryId: 'delivery-1', failureCount: 3,
    });
  });

  test('same webhook collapses into one incident across deliveries', () => {
    const first = webhookFailureIncident({
      delivery: { id: 'delivery-1', webhook_id: 'webhook-1' },
      webhook: { business_id: 7 },
      failureCount: 1,
    });
    const second = webhookFailureIncident({
      delivery: { id: 'delivery-9', webhook_id: 'webhook-1' },
      webhook: { business_id: 7 },
      failureCount: 2,
    });
    expect(second.dedupeKey).toBe(first.dedupeKey);
    expect(second.details.failureCount).toBe(2);
  });
});

describe('G19R2-B4 incident closure gate', () => {
  test('failure_contained is met by the closing note supplied at close time', async () => {
    const checklist = await queueClosure.getClosureChecklist(
      { query: jest.fn() }, 'incident', 42,
      { row: incidentRow(), closingNote: 'Endpoint fixed and a test delivery succeeded.' }
    );
    expect(checklist.conditions.find((c) => c.key === 'failure_contained').met).toBe(true);
    expect(checklist.canClose).toBe(true);
  });

  test('failure_contained is unmet with no closing note and no stored resolution notes', async () => {
    const checklist = await queueClosure.getClosureChecklist(
      { query: jest.fn() }, 'incident', 42, { row: incidentRow() }
    );
    expect(checklist.missing).toContain('failure_contained');
    expect(checklist.canClose).toBe(false);
  });

  test('failure_contained still honors pre-existing resolution notes', async () => {
    const checklist = await queueClosure.getClosureChecklist(
      { query: jest.fn() }, 'incident', 42,
      { row: incidentRow({ resolution_notes: 'Contained earlier.' }) }
    );
    expect(checklist.conditions.find((c) => c.key === 'failure_contained').met).toBe(true);
  });

  test('close succeeds for a non-commander once verified with a root cause', async () => {
    const client = {
      query: jest.fn(async (sql) => {
        if (/FROM incident_log/.test(sql)) return { rows: [incidentRow()] };
        return { rows: [] };
      }),
    };
    mockQuery.mockResolvedValueOnce({
      rows: [incidentRow({ resolved_at: '2026-12-11T01:00:00.000Z', resolution_notes: 'Fixed.' })],
    });
    const result = await queueClosure.closeQueueItem(
      client, 'incident', 42, { id: VERIFIER_ID },
      { closingNote: 'Endpoint fixed and a test delivery succeeded.' }
    );
    expect(result.incident.resolved_at).toBeTruthy();
    expect(client.query.mock.calls.some(([sql]) => /INSERT INTO queue_closure_events/.test(sql))).toBe(true);
  });

  test('the commander cannot close their own incident', async () => {
    const client = { query: jest.fn(async () => ({ rows: [incidentRow()] })) };
    await expect(queueClosure.closeQueueItem(
      client, 'incident', 42, { id: COMMANDER_ID },
      { closingNote: 'Endpoint fixed and a test delivery succeeded.' }
    )).rejects.toMatchObject({ status: 409, code: 'queue_closure_second_person_required' });
  });

  test('an unacknowledged incident cannot be verified and closed by one person alone', async () => {
    const client = {
      query: jest.fn(async () => ({
        rows: [incidentRow({ commander_id: null, acknowledged_by: null, verified_by: VERIFIER_ID })],
      })),
    };
    await expect(queueClosure.closeQueueItem(
      client, 'incident', 42, { id: VERIFIER_ID },
      { closingNote: 'Endpoint fixed and a test delivery succeeded.' }
    )).rejects.toMatchObject({ status: 409, code: 'queue_closure_second_person_required' });
  });

  test('zero-evidence close is blocked with the missing conditions named', async () => {
    const client = {
      query: jest.fn(async () => ({
        rows: [incidentRow({ details: {}, verified_by: null, verified_at: null })],
      })),
    };
    await expect(queueClosure.closeQueueItem(
      client, 'incident', 42, { id: VERIFIER_ID },
      { closingNote: 'Looks fine to me now.' }
    )).rejects.toMatchObject({
      status: 409,
      code: 'queue_closure_blocked',
      fields: { missing: expect.arrayContaining(['root_cause_noted', 'second_person_verified']) },
    });
  });
});

describe('G19R-B15 auto-resolve evidence', () => {
  test('noteless auto-resolve fails closed without touching the store', async () => {
    await expect(
      incidentStore.resolveOpenIncidentsByDedupeKeys(['some:key'], null)
    ).resolves.toEqual([]);
    await expect(
      incidentStore.resolveOpenIncidentsByDedupeKeys(['some:key'], '   ')
    ).resolves.toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('auto-resolve with a recovery note still resolves', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, dedupe_key: 'some:key' }] });
    await expect(
      incidentStore.resolveOpenIncidentsByDedupeKeys(['some:key'], 'Worker recovered and checkpointed.')
    ).resolves.toMatchObject([{ id: 7 }]);
  });

  test('the same verifier can complete missing verification evidence', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [incidentRow()] });
    await incidentStore.verifyIncident(42, VERIFIER_ID, { rootCause: 'Bad deploy', moneyAccountedFor: true });
    const sql = mockQuery.mock.calls[0][0];
    expect(sql).toContain('(verified_by IS NULL OR verified_by = $2)');
    expect(sql).toContain('IS DISTINCT FROM $2');
  });
});

describe('G19R-B15 live resolve route', () => {
  function buildApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/monitoring', monitoringRoutes);
    app.use(errorHandler);
    return app;
  }

  function authHeader(id) {
    const { accessToken } = generateTokens({ id, email: 'admin@example.com', role: 'super_admin' });
    return `Bearer ${accessToken}`;
  }

  function routeQueryMock(row) {
    return (sql) => {
      if (/FROM users WHERE id/.test(sql)) {
        return Promise.resolve({ rows: [{ id: VERIFIER_ID, role: 'super_admin', is_active: true, totp_enabled: true, ...canonicalFixtureContact(VERIFIER_ID, 'admin@example.com') }] });
      }
      if (/SELECT \* FROM incident_log/.test(sql)) return Promise.resolve({ rows: [row] });
      if (/UPDATE incident_log/.test(sql)) {
        return Promise.resolve({ rows: [{ ...row, resolved_at: '2026-12-11T01:00:00.000Z' }] });
      }
      return Promise.resolve({ rows: [] });
    };
  }

  test('empty resolution notes are refused with 400', async () => {
    mockQuery.mockImplementation(routeQueryMock(incidentRow()));
    const res = await request(buildApp())
      .post('/api/monitoring/incidents/42/resolve')
      .set('Authorization', authHeader(VERIFIER_ID))
      .send({ resolutionNotes: '' });
    expect(res.status).toBe(400);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE incident_log/.test(sql))).toBe(false);
  });

  test('unverified incident close is refused with 409 naming what is missing', async () => {
    mockQuery.mockImplementation(routeQueryMock(
      incidentRow({ details: {}, verified_by: null, verified_at: null })
    ));
    const res = await request(buildApp())
      .post('/api/monitoring/incidents/42/resolve')
      .set('Authorization', authHeader(VERIFIER_ID))
      .send({ resolutionNotes: 'Endpoint fixed and verified working.' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('queue_closure_blocked');
    expect(res.body.missing).toEqual(expect.arrayContaining(['root_cause_noted', 'second_person_verified']));
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE incident_log/.test(sql))).toBe(false);
  });

  test('verified incident with evidence closes through the gate', async () => {
    mockQuery.mockImplementation(routeQueryMock(incidentRow()));
    const res = await request(buildApp())
      .post('/api/monitoring/incidents/42/resolve')
      .set('Authorization', authHeader(VERIFIER_ID))
      .send({ resolutionNotes: 'Endpoint fixed and a test delivery succeeded.' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, incident: { id: 42 } });
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO queue_closure_events/.test(sql))).toBe(true);
  });
});
