'use strict';

// Stripe webhook acknowledge-fast async inbox: signature-verified events are
// persisted pending and acknowledged without running the money handler in
// the request; the worker re-fetches from Stripe, retries with backoff, and
// dead-letters after MAX_ATTEMPTS. Default ON: these tests unset the flag
// the shared setup pins to 'false' for synchronous handler suites.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/reconciliationExceptions', () => ({
  recordException: jest.fn().mockResolvedValue(1),
}));
// The post-ack kick is fire-and-forget; keep it from draining against the
// mock DB so endpoint assertions stay deterministic. Drain itself is
// covered directly below.
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../jobs/jobLockingService', () => ({
  withFencedJobLock: jest.fn(async () => {}),
}));

const express = require('express');
const request = require('supertest');
const stripe = require('stripe')();
const webhookRoutes = require('../routes/webhook');
const inbox = require('../services/stripeWebhookInboxService');
const recovery = require('../services/webhookReceiptRecoveryService');
const { recordException } = require('../services/reconciliationExceptions');

function buildApp() {
  const app = express();
  app.use('/api/webhooks', webhookRoutes);
  return app;
}

function sendEvent(eventObj, path = '/api/webhooks/stripe') {
  stripe.webhooks.constructEvent.mockReturnValueOnce(eventObj);
  return request(buildApp())
    .post(path)
    .set('stripe-signature', 'test-sig')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify(eventObj));
}

const flushKick = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  delete process.env.STRIPE_WEBHOOK_ASYNC_ENABLED;
});

afterAll(() => {
  process.env.STRIPE_WEBHOOK_ASYNC_ENABLED = 'false';
});

test('async inbox is default ON and only an explicit false flips it off', () => {
  expect(inbox.asyncEnabled()).toBe(true);
  process.env.STRIPE_WEBHOOK_ASYNC_ENABLED = 'true';
  expect(inbox.asyncEnabled()).toBe(true);
  process.env.STRIPE_WEBHOOK_ASYNC_ENABLED = 'false';
  expect(inbox.asyncEnabled()).toBe(false);
});

test('backoff grows and caps', () => {
  expect(inbox.backoffSeconds(1)).toBe(60);
  expect(inbox.backoffSeconds(2)).toBe(300);
  expect(inbox.backoffSeconds(4)).toBe(3600);
  expect(inbox.backoffSeconds(99)).toBe(43200);
});

test('verified event is persisted pending and acknowledged without processing', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 41, status: 'pending' }] });
  const event = {
    id: 'evt_async_1', type: 'payment_intent.succeeded', created: 1700000000,
    data: { object: { id: 'pi_1' } },
  };
  const res = await sendEvent(event);
  await flushKick();
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ received: true, queued: true, duplicate: false });
  // Exactly one write: the pending inbox row. No handler queries ran.
  expect(mockQuery).toHaveBeenCalledTimes(1);
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toMatch(/'pending'/);
  expect(sql).toMatch(/ON CONFLICT \(provider, event_id\) DO NOTHING/);
  expect(params).toEqual(['evt_async_1', 'payment_intent.succeeded', 'payment_intent', 'pi_1', 1700000000, null, 'platform']);
});

test('redelivery of a persisted event acknowledges as duplicate in any state', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 41, status: 'dead_letter' }] });
  const res = await sendEvent({
    id: 'evt_async_1', type: 'payment_intent.succeeded', created: 1700000000,
    data: { object: { id: 'pi_1' } },
  });
  await flushKick();
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ received: true, queued: false, duplicate: true });
});

test('enqueue failure answers 500 so the provider redelivers, never a false ack', async () => {
  mockQuery.mockRejectedValueOnce(new Error('db down'));
  const res = await sendEvent({
    id: 'evt_async_2', type: 'payment_intent.succeeded', created: 1700000000,
    data: { object: { id: 'pi_2' } },
  });
  await flushKick();
  expect(res.status).toBe(500);
});

test('event without an id fails closed before any write', async () => {
  const res = await sendEvent({ type: 'payment_intent.succeeded', data: { object: { id: 'pi_3' } } });
  await flushKick();
  expect(res.status).toBe(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('connected-account event on the platform destination is never enqueued', async () => {
  const res = await sendEvent({
    id: 'evt_async_3', account: 'acct_1', type: 'account.updated', created: 1700000000,
    data: { object: { id: 'acct_1' } },
  });
  await flushKick();
  expect(res.status).toBe(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('kill switch restores synchronous processing', async () => {
  process.env.STRIPE_WEBHOOK_ASYNC_ENABLED = 'false';
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 42 }] }) // begin claim
    .mockResolvedValueOnce({ rows: [{ event_id: 'evt_sync_1' }] }) // watermark
    .mockResolvedValueOnce({ rows: [] }); // mark processed
  const res = await sendEvent({
    id: 'evt_sync_1', type: 'test.unhandled', created: 1700000000,
    data: { object: { id: 'thing_1' } },
  });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ received: true });
  expect(mockQuery.mock.calls[0][0]).toMatch(/'processing'/);
});

test('drain claims due rows, re-fetches from Stripe, and runs the handler preclaimed', async () => {
  mockQuery.mockResolvedValueOnce({
    rows: [{
      id: 51, event_id: 'evt_drain_1', event_type: 'payment_intent.succeeded',
      status: 'processing', attempts: 1, account_id: null, destination: 'platform', ord: 1,
    }],
  });
  const event = { id: 'evt_drain_1', type: 'payment_intent.succeeded', data: { object: { id: 'pi_1' } } };
  const stripeStub = { events: { retrieve: jest.fn().mockResolvedValue(event) } };
  const handleEvent = jest.fn(async (_event, _destination, res) => res.json({ received: true }));
  const out = await inbox.drainStripeWebhookInbox({ stripe: stripeStub, handleEvent });
  expect(out).toMatchObject({ claimed: 1, processed: 1, failed: 0, deadLettered: 0 });
  expect(stripeStub.events.retrieve).toHaveBeenCalledWith('evt_drain_1', undefined);
  expect(handleEvent).toHaveBeenCalledWith(event, 'platform', expect.anything(), expect.anything(), { preclaimedReceiptId: 51 });
  const [claimSql] = mockQuery.mock.calls[0];
  expect(claimSql).toMatch(/status = 'pending'/);
  expect(claimSql).toMatch(/FOR UPDATE SKIP LOCKED/);
});

test('drain re-fetch failure reschedules with backoff and never processes', async () => {
  mockQuery
    .mockResolvedValueOnce({
      rows: [{
        id: 52, event_id: 'evt_drain_2', event_type: 'payment_intent.succeeded',
        status: 'processing', attempts: 2, account_id: 'acct_9', destination: 'connect', ord: 1,
      }],
    })
    .mockResolvedValueOnce({ rows: [{ status: 'failed' }] });
  const stripeStub = { events: { retrieve: jest.fn().mockRejectedValue(new Error('stripe unavailable')) } };
  const handleEvent = jest.fn();
  const out = await inbox.drainStripeWebhookInbox({ stripe: stripeStub, handleEvent });
  expect(out).toMatchObject({ claimed: 1, processed: 0, failed: 1, deadLettered: 0 });
  expect(stripeStub.events.retrieve).toHaveBeenCalledWith('evt_drain_2', { stripeAccount: 'acct_9' });
  expect(handleEvent).not.toHaveBeenCalled();
  const [, params] = mockQuery.mock.calls[1];
  expect(params[1]).toBe('failed');
  expect(params[2]).toBe(300); // attempt 2 backoff
});

test('drain fails closed when the re-fetched event does not match the receipt', async () => {
  mockQuery
    .mockResolvedValueOnce({
      rows: [{
        id: 53, event_id: 'evt_drain_3', event_type: 'payment_intent.succeeded',
        status: 'processing', attempts: 1, account_id: null, destination: 'platform', ord: 1,
      }],
    })
    .mockResolvedValueOnce({ rows: [{ status: 'failed' }] });
  const stripeStub = {
    events: { retrieve: jest.fn().mockResolvedValue({ id: 'evt_other', type: 'payment_intent.succeeded', data: { object: {} } }) },
  };
  const handleEvent = jest.fn();
  const out = await inbox.drainStripeWebhookInbox({ stripe: stripeStub, handleEvent });
  expect(out.failed).toBe(1);
  expect(handleEvent).not.toHaveBeenCalled();
});

test('exhausted attempts dead-letter and raise an operator exception', async () => {
  mockQuery
    .mockResolvedValueOnce({
      rows: [{
        id: 54, event_id: 'evt_drain_4', event_type: 'charge.refunded',
        status: 'processing', attempts: inbox.MAX_ATTEMPTS, account_id: null, destination: 'platform', ord: 1,
      }],
    })
    .mockResolvedValueOnce({ rows: [{ status: 'dead_letter' }] });
  const event = { id: 'evt_drain_4', type: 'charge.refunded', data: { object: { id: 'ch_1' } } };
  const stripeStub = { events: { retrieve: jest.fn().mockResolvedValue(event) } };
  const handleEvent = jest.fn(async (_event, _destination, _res, next) => next(new Error('handler boom')));
  const out = await inbox.drainStripeWebhookInbox({ stripe: stripeStub, handleEvent });
  expect(out).toMatchObject({ processed: 0, deadLettered: 1 });
  const [, params] = mockQuery.mock.calls[1];
  expect(params[1]).toBe('dead_letter');
  expect(recordException).toHaveBeenCalledWith(expect.objectContaining({
    domain: 'webhook_receipt', referenceId: 'stripe:evt_drain_4',
  }));
});

test('admin list filters pending and dead_letter and defaults to actionable rows', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ total: 1 }] })
    .mockResolvedValueOnce({ rows: [{ id: 61, status: 'dead_letter' }] });
  const out = await recovery.listFailedReceipts({ status: 'dead_letter' });
  expect(out.total).toBe(1);
  expect(mockQuery.mock.calls[0][0]).toMatch(/status = 'dead_letter'/);
  expect(mockQuery.mock.calls[1][0]).toMatch(/next_attempt_at, dead_letter_at/);

  mockQuery
    .mockResolvedValueOnce({ rows: [{ total: 0 }] })
    .mockResolvedValueOnce({ rows: [] });
  await recovery.listFailedReceipts({});
  expect(mockQuery.mock.calls[2][0]).toMatch(/status IN \('failed', 'dead_letter'\)/);
  expect(mockQuery.mock.calls[2][0]).toMatch(/status IN \('processing', 'pending'\)/);
});

test('resolve closes a dead-lettered receipt without claiming processing', async () => {
  mockQuery.mockResolvedValueOnce({
    rows: [{ id: 62, provider: 'stripe', event_id: 'evt_dead', event_type: 'charge.refunded', status: 'resolved' }],
  });
  const out = await recovery.resolveReceipt(62, { adminId: 'admin-1', note: 'Handled in Stripe dashboard', req: null });
  expect(out.ok).toBe(true);
  expect(mockQuery.mock.calls[0][0]).toMatch(/status IN \('failed', 'processing', 'pending', 'dead_letter'\)/);
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/processed_at = NOW/);
});
