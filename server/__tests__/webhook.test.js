'use strict';

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/localDeliveryPaymentService', () => ({
  handleStripeEvent: jest.fn().mockResolvedValue({ handled: false }),
}));

jest.mock('../controllers/verificationController', () => ({
  recalculateBadges: jest.fn().mockResolvedValue(true),
}));

const express = require('express');
const request = require('supertest');

// Pull the stripe mock so we can control constructEvent
const stripe = require('stripe')();

const webhookRoutes = require('../routes/webhook');

function buildApp() {
  const app = express();
  // Webhook routes use express.raw() internally - mount as-is
  app.use('/api/webhooks', webhookRoutes);
  return app;
}

// Helper: send a fake signed webhook event
function sendEvent(app, eventObj) {
  stripe.webhooks.constructEvent.mockReturnValueOnce(eventObj);
  return request(app)
    .post('/api/webhooks/stripe')
    .set('stripe-signature', 'test-sig')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify(eventObj));
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('verified delivery event uses delivery service before generic handlers and marks receipt processed', async () => {
  const delivery = require('../services/localDeliveryPaymentService');
  const event = { id: 'evt_delivery', type: 'checkout.session.completed', data: {
    object: { id: 'cs_delivery', metadata: { source: 'local_delivery_v1' } },
  } };
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 88 }] });
  delivery.handleStripeEvent.mockResolvedValueOnce({ handled: true });
  const response = await sendEvent(buildApp(), event);
  expect(response.status).toBe(200);
  expect(delivery.handleStripeEvent).toHaveBeenCalledWith(event);
  expect(mockQuery).toHaveBeenCalledTimes(2);
  expect(mockQuery.mock.calls[1][0]).toContain("SET status = 'processed'");
});

test('delivery verification errors mark webhook failed for provider retry', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 88 }] });
  require('../services/localDeliveryPaymentService').handleStripeEvent.mockRejectedValueOnce(new Error('delivery mismatch'));
  const response = await sendEvent(buildApp(), { id: 'evt_delivery_bad', type: 'checkout.session.completed',
    data: { object: { id: 'cs_delivery' } } });
  expect(response.status).toBe(500);
  expect(mockQuery.mock.calls[1][0]).toContain("SET status = 'failed'");
});

// ── Signature failure ─────────────────────────────────────────────────────────
describe('Stripe webhook signature', () => {
  test('returns 400 when signature is invalid', async () => {
    stripe.webhooks.constructEvent.mockImplementationOnce(() => {
      throw new Error('Invalid signature');
    });
    const res = await request(buildApp())
      .post('/api/webhooks/stripe')
      .set('stripe-signature', 'bad-sig')
      .set('Content-Type', 'application/json')
      .send('{}');
    expect(res.status).toBe(400);
  });
});

describe('Stripe destination isolation and modern snapshots', () => {
  test('platform destination rejects connected-account events before database writes', async () => {
    const response = await sendEvent(buildApp(), { account: 'acct_connected', type: 'account.updated', data: { object: { id: 'acct_connected' } } });
    expect(response.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('unconfigured Connect destination fails closed without database writes', async () => {
    const previous = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    try {
      const response = await request(buildApp()).post('/api/webhooks/stripe/connect')
        .set('Content-Type', 'application/json').send('{}');
      expect(response.status).toBe(503);
      expect(mockQuery).not.toHaveBeenCalled();
    } finally {
      if (previous !== undefined) process.env.STRIPE_CONNECT_WEBHOOK_SECRET = previous;
    }
  });

  test('Connect uses its own signing secret and requires an account source', async () => {
    const previous = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_isolated_connect_fixture';
    try {
      stripe.webhooks.constructEvent.mockReturnValueOnce({ type: 'account.updated', data: { object: { id: 'acct_platform' } } });
      const response = await request(buildApp()).post('/api/webhooks/stripe/connect')
        .set('stripe-signature', 'fixture').set('Content-Type', 'application/json').send('{}');
      expect(response.status).toBe(400);
      expect(stripe.webhooks.constructEvent).toHaveBeenCalledWith(expect.any(Buffer), 'fixture', 'whsec_isolated_connect_fixture');
      expect(mockQuery).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
      else process.env.STRIPE_CONNECT_WEBHOOK_SECRET = previous;
    }
  });

  test('connected recurring invoice event never enters the platform invoice handler', async () => {
    const previous=process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET='whsec_connected_recurring_fixture';
    const reconcile=jest.spyOn(require('../services/marketplaceRecurringReconciliation'),'handleVerifiedEvent').mockResolvedValueOnce({handled:true});
    try{
      const event={id:'evt_connected_recurring',account:'acct_connected',type:'invoice.paid',data:{object:{id:'in_recurring',subscription:'sub_recurring'}}};
      mockQuery.mockResolvedValueOnce({rows:[{id:88}]});
      stripe.webhooks.constructEvent.mockReturnValueOnce(event);
      const response=await request(buildApp()).post('/api/webhooks/stripe/connect')
        .set('stripe-signature','fixture').set('Content-Type','application/json').send('{}');
      expect(response.status).toBe(200);
      expect(reconcile).toHaveBeenCalledWith(expect.anything(),event,expect.anything());
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
      expect(mockQuery.mock.calls[1][0]).toContain("SET status = 'processed'");
    }finally{
      reconcile.mockRestore();
      if(previous===undefined)delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;else process.env.STRIPE_CONNECT_WEBHOOK_SECRET=previous;
    }
  });

  test('invoice.paid recognizes the Clover parent subscription and item billing period', async () => {
    stripe.subscriptions.retrieve.mockResolvedValueOnce({ id: 'sub_clover', status: 'active', cancel_at_period_end: false,
      items: { data: [{ current_period_start: 1700000000, current_period_end: 1702678400 }] } });
    const response = await sendEvent(buildApp(), { type: 'invoice.paid', data: { object: {
      id: 'in_clover', parent: { subscription_details: { subscription: { id: 'sub_clover' } } },
    } } });
    expect(response.status).toBe(200);
    expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith('sub_clover');
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('UPDATE subscriptions'),
      ['active', 1700000000, 1702678400, false, 'sub_clover']);
  });

  test('connected-account updates bind all parameters and scope the current account', async () => {
    const previous = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_isolated_connect_fixture';
    try {
      stripe.webhooks.constructEvent.mockReturnValueOnce({ account: 'acct_connected', type: 'account.updated', data: {
        object: { id: 'acct_connected', charges_enabled: true, payouts_enabled: true, details_submitted: true },
      } });
      mockQuery.mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ user_id: 'user_fixture' }] });
      const response = await request(buildApp()).post('/api/webhooks/stripe/connect')
        .set('Content-Type', 'application/json').send('{}');
      expect(response.status).toBe(200);
      expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('WHERE stripe_account_id = $1 AND user_id = $5'),
        ['acct_connected', true, true, true, 'user_fixture']);
    } finally {
      if (previous === undefined) delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
      else process.env.STRIPE_CONNECT_WEBHOOK_SECRET = previous;
    }
  });

  test('renewal provider failure is retried instead of acknowledging an unapplied renewal', async () => {
    stripe.subscriptions.retrieve.mockRejectedValueOnce(new Error('temporary provider failure'));
    const response = await sendEvent(buildApp(), { type: 'invoice.paid', data: { object: { subscription: 'sub_retry' } } });
    expect(response.status).toBe(500);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('UPDATE subscriptions'))).toBe(false);
  });
});

describe('Stripe webhook replay protection', () => {
  test('different refunds on the same intent use independent watermarks', async () => {
    const event = { id: 'evt_refund_independent', created: 100, type: 'refund.updated',
      data: { object: { id: 're_independent', payment_intent: 'pi_shared', status: 'pending' } } };
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 81 }] })
      .mockResolvedValueOnce({ rows: [{ event_id: event.id }] });
    const response = await sendEvent(buildApp(), event);
    expect(response.status).toBe(200);
    const watermark = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO webhook_event_watermarks'));
    expect(watermark[1]).toEqual(['stripe', 'refund', 're_independent', 100, event.id]);
  });
  test('ignores already processed event ids without running side effects', async () => {
    const event = {
      id: 'evt_duplicate',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_test', metadata: { job_id: '10' } } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // claim refused
      .mockResolvedValueOnce({ rows: [{ status: 'processed' }] }); // receipt state

    const res = await sendEvent(buildApp(), event);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ received: true, duplicate: true });
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  test('P3-888: a redelivery while the receipt is still processing is not acknowledged', async () => {
    const event = {
      id: 'evt_inflight',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_test', metadata: { job_id: '10' } } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // claim refused (fresh processing)
      .mockResolvedValueOnce({ rows: [{ status: 'processing' }] });

    const res = await sendEvent(buildApp(), event);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('webhook_in_flight');
    expect(res.headers['retry-after']).toBe('60');
  });

  test('ignores an older event for the same provider object', async () => {
    const latest = {
      id: 'evt_latest',
      created: 200,
      type: 'payment_intent.unknown',
      data: { object: { id: 'pi_ordered' } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 10 }] }) // beginWebhookEvent
      .mockResolvedValueOnce({ rows: [{ event_id: latest.id }] }) // watermark advances
      .mockResolvedValueOnce({ rows: [] }); // mark processed

    const latestResponse = await sendEvent(buildApp(), latest);
    expect(latestResponse.status).toBe(200);

    const older = {
      id: 'evt_older',
      created: 100,
      type: 'payment_intent.unknown',
      data: { object: { id: 'pi_ordered' } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 11 }] }) // beginWebhookEvent
      .mockResolvedValueOnce({ rows: [] }) // watermark rejects stale event
      .mockResolvedValueOnce({ rows: [] }); // stale receipt is finalized

    const olderResponse = await sendEvent(buildApp(), older);
    expect(olderResponse.status).toBe(200);
    expect(olderResponse.body).toMatchObject({ received: true, duplicate: true, stale: true });
  });

  test('allows the same failed event to retry after it advances the watermark', async () => {
    const event = {
      id: 'evt_retry_ordered',
      created: 300,
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_retry_ordered', metadata: { job_id: '10' } } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 12 }] }) // beginWebhookEvent
      .mockResolvedValueOnce({ rows: [{ event_id: event.id }] }) // watermark advances
      .mockRejectedValueOnce(new Error('database temporarily unavailable')) // payment update
      .mockResolvedValueOnce({ rows: [] }); // mark failed

    const failedResponse = await sendEvent(buildApp(), event);
    expect(failedResponse.status).toBe(500);

    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 12 }] }) // failed receipt is claimable
      .mockResolvedValueOnce({ rows: [{ event_id: event.id }] }) // same watermark is retryable
      .mockResolvedValueOnce({ rows: [] }) // payment update
      .mockResolvedValueOnce({ rows: [] }) // job update
      .mockResolvedValueOnce({ rows: [] }); // mark processed

    const retryResponse = await sendEvent(buildApp(), event);
    expect(retryResponse.status).toBe(200);
    expect(retryResponse.body).toMatchObject({ received: true });
  });
});

// ── checkout.session.completed ────────────────────────────────────────────────
describe('checkout.session.completed', () => {
  test('creates subscription and updates user tier', async () => {
    const event = {
      type: 'checkout.session.completed',
      data: { object: {
        mode: 'subscription',
        subscription: 'sub_123',
        customer: 'cus_123',
        metadata: { userId: '42', planId: '1' },
      }},
    };

    stripe.subscriptions = { retrieve: jest.fn().mockResolvedValueOnce({
      id: 'sub_123', status: 'active',
      current_period_start: 1700000000,
      current_period_end:   1702678400,
    })};

    mockQuery
      .mockResolvedValueOnce({ rows: [] })                              // advisory lock
      .mockResolvedValueOnce({ rows: [] })                              // duplicate active-subscription check
      .mockResolvedValueOnce({ rows: [] })                              // INSERT subscription
      .mockResolvedValueOnce({ rows: [{ slug: 'pro', tier_slug: 'pro' }] }) // SELECT plan
      .mockResolvedValueOnce({ rows: [] });                             // UPDATE users tier

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO subscriptions/.test(sql))).toBe(true);
  });

  test('refuses a second active subscription and cancels the duplicate at Stripe (P2-6-F07)', async () => {
    const event = {
      type: 'checkout.session.completed',
      data: { object: {
        mode: 'subscription',
        subscription: 'sub_dup_2',
        customer: 'cus_123',
        metadata: { userId: '42', planId: '1' },
      }},
    };

    stripe.subscriptions = {
      retrieve: jest.fn().mockResolvedValueOnce({
        id: 'sub_dup_2', status: 'active',
        current_period_start: 1700000000,
        current_period_end:   1702678400,
      }),
      cancel: jest.fn().mockResolvedValueOnce({ id: 'sub_dup_2', status: 'canceled' }),
    };

    mockQuery
      .mockResolvedValueOnce({ rows: [] })                              // advisory lock
      .mockResolvedValueOnce({ rows: [{ id: 'row-1', stripe_subscription_id: 'sub_dup_1' }] }); // existing active sub

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    // No second subscription row is inserted...
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO subscriptions/.test(sql))).toBe(false);
    // ...and the duplicate is cancelled at Stripe so the user is not double-billed.
    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_dup_2');
  });

  test('marks a food order paid when Stripe reports a completed checkout session', async () => {
    const event = {
      type: 'checkout.session.completed',
      data: { object: {
        mode: 'payment',
        payment_status: 'paid',
        amount_total: 1000,
        currency: 'usd',
        payment_intent: 'pi_food_123',
        metadata: { food_order_id: '88' },
      }},
    };

    mockQuery
      .mockResolvedValueOnce({ rows: [{ payment_status: 'requires_payment', total_cents: 1000, currency_code: 'USD' }] }) // locked order snapshot
      .mockResolvedValueOnce({
        rows: [{
          id: 88,
          restaurant_id: 3,
          business_id: 42,
          queue_number: 9,
          status: 'received',
          payment_status: 'requires_payment',
          total_cents: 1000,
          currency_code: 'USD',
        }],
      })
      .mockResolvedValueOnce({ rows: [] }); // mark processed

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE food_orders/.test(sql))).toBe(true);
  });
});

// ── customer.subscription.updated ────────────────────────────────────────────
describe('customer.subscription.updated', () => {
  test('updates subscription status and user', async () => {
    const event = {
      type: 'customer.subscription.updated',
      data: { object: {
        id: 'sub_123', status: 'active',
        current_period_start: 1700000000,
        current_period_end:   1702678400,
        cancel_at_period_end: false,
      }},
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [] })                    // UPDATE subscriptions
      .mockResolvedValueOnce({ rows: [{ user_id: 42 }] })    // SELECT user_id
      .mockResolvedValueOnce({ rows: [] });                   // UPDATE users

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
  });
});

// ── customer.subscription.deleted ────────────────────────────────────────────
describe('customer.subscription.deleted', () => {
  test('cancels subscription and reverts user to free tier', async () => {
    const event = {
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_123' } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [] })                    // UPDATE subscriptions cancelled
      .mockResolvedValueOnce({ rows: [{ user_id: 42 }] })    // SELECT user_id
      .mockResolvedValueOnce({ rows: [] })                    // UPDATE users tier=free
      .mockResolvedValueOnce({ rows: [] });                   // UPDATE badges

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
  });
});

// ── invoice.payment_failed ────────────────────────────────────────────────────
describe('invoice.payment_failed', () => {
  test('marks subscription past_due', async () => {
    const event = {
      type: 'invoice.payment_failed',
      data: { object: { subscription: 'sub_123' } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [] })                    // UPDATE subscriptions past_due
      .mockResolvedValueOnce({ rows: [{ user_id: 42 }] })    // SELECT user_id
      .mockResolvedValueOnce({ rows: [] });                   // UPDATE users

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
  });
});

// ── payment_intent.amount_capturable_updated (Tier 3) ─────────────────────────
describe('payment_intent.amount_capturable_updated', () => {
  test('marks payment authorized', async () => {
    const event = {
      type: 'payment_intent.amount_capturable_updated',
      data: { object: {
        id: 'pi_test',
        amount: 8000,
        amount_capturable: 8000,
        currency: 'usd',
        metadata: { job_id: '10' },
      } },
    };
    mockQuery.mockImplementation(async (sql) => {
      if (/SELECT id, payer_id, amount, currency, capture_amount_cents, metadata/.test(sql)) {
        return { rows: [{ id: 1, payer_id: 'user-1', amount: '80.00', currency: 'usd', capture_amount_cents: null, metadata: {} }] };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("status = 'authorized'"),
      expect.arrayContaining(['pi_test'])
    );
  });

  test('records an authorization mismatch without marking payment authorized', async () => {
    const event = {
      type: 'payment_intent.amount_capturable_updated',
      data: { object: {
        id: 'pi_authorization_mismatch',
        amount: 7900,
        amount_capturable: 7900,
        currency: 'usd',
        metadata: { job_id: '10' },
      } },
    };
    mockQuery.mockImplementation(async (sql) => {
      if (/SELECT id, payer_id, amount, currency, capture_amount_cents, metadata/.test(sql)) {
        return { rows: [{ id: 1, payer_id: 'user-1', amount: '80.00', currency: 'usd', capture_amount_cents: null, metadata: {} }] };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'authorized'/.test(sql))).toBe(false);
    const exceptionCall = mockQuery.mock.calls.find(([sql]) => /INSERT INTO reconciliation_exceptions/.test(sql));
    expect(exceptionCall).toBeDefined();
    expect(exceptionCall[1][0]).toBe('payment_authorization');
  });
});

// ── payment_intent.succeeded (Tier 3) ─────────────────────────────────────────
describe('payment_intent.succeeded', () => {
  const paymentRow = {
    id: 1,
    payer_id: 'user-1',
    amount: '80.00',
    currency: 'usd',
    capture_amount_cents: null,
    status: 'authorized',
    metadata: {},
  };
  function succeededEvent(overrides = {}) {
    return {
      type: 'payment_intent.succeeded',
      data: { object: {
        id: 'pi_test',
        amount_received: 8000,
        currency: 'usd',
        metadata: { job_id: '10' },
        ...overrides,
      } },
    };
  }
  // First query inside the capture transaction: the locked payment row.
  function queuePaymentRow(row) {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM payments WHERE stripe_payment_intent_id/.test(sql)) return { rows: row ? [row] : [] };
      return { rows: [], rowCount: 0 };
    });
  }

  test('marks payment captured and releases escrow when the amount matches', async () => {
    queuePaymentRow(paymentRow);
    const res = await sendEvent(buildApp(), succeededEvent());
    expect(res.status).toBe(200);
    const captureCall = mockQuery.mock.calls.find(([sql]) => /SET status = 'captured'/.test(sql));
    expect(captureCall).toBeDefined();
    expect(captureCall[1]).toEqual([1]);
    expect(mockQuery.mock.calls.some(([sql]) => /SET escrow_status = 'released'/.test(sql))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO reconciliation_exceptions/.test(sql))).toBe(false);
  });

  test('fails closed on amount mismatch: no capture, no escrow release, exception recorded', async () => {
    queuePaymentRow(paymentRow);
    const res = await sendEvent(buildApp(), succeededEvent({ amount_received: 9000 }));
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'captured'/.test(sql))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /SET escrow_status = 'released'/.test(sql))).toBe(false);
    const exCall = mockQuery.mock.calls.find(([sql]) => /INSERT INTO reconciliation_exceptions/.test(sql));
    expect(exCall).toBeDefined();
    expect(exCall[1][0]).toBe('payment_capture');
  });

  test('fails closed when no payments row exists: exception recorded, escrow untouched', async () => {
    queuePaymentRow(null);
    const res = await sendEvent(buildApp(), succeededEvent());
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'captured'/.test(sql))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /SET escrow_status = 'released'/.test(sql))).toBe(false);
    const exCall = mockQuery.mock.calls.find(([sql]) => /INSERT INTO reconciliation_exceptions/.test(sql));
    expect(exCall).toBeDefined();
    expect(exCall[1][0]).toBe('payment_capture');
  });

  test('ignores a replay for an already-captured payment', async () => {
    queuePaymentRow({ ...paymentRow, status: 'captured' });
    const res = await sendEvent(buildApp(), succeededEvent());
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'captured'/.test(sql))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO reconciliation_exceptions/.test(sql))).toBe(false);
  });

  test('honors a partial-capture ceiling from capture_amount_cents', async () => {
    queuePaymentRow({ ...paymentRow, capture_amount_cents: 5000 });
    const res = await sendEvent(buildApp(), succeededEvent({ amount_received: 5000 }));
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'captured'/.test(sql))).toBe(true);
  });

  test('marks a food order paid when the Stripe payment intent succeeds', async () => {
    const event = {
      type: 'payment_intent.succeeded',
      data: { object: {
        id: 'pi_food_999',
          amount: 1000,
          amount_received: 1000,
          currency: 'usd',
        metadata: { food_order_id: '88' },
      } },
    };

    mockQuery
      .mockResolvedValueOnce({ rows: [{ payment_status: 'requires_payment', total_cents: 1000, currency_code: 'USD' }] }) // locked order snapshot
      .mockResolvedValueOnce({
        rows: [{
          id: 88,
          restaurant_id: 3,
          business_id: 42,
          queue_number: 9,
          status: 'received',
          payment_status: 'requires_payment',
          total_cents: 1000,
          currency_code: 'USD',
        }],
      })
      .mockResolvedValueOnce({ rows: [] }); // mark processed

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE food_orders/.test(sql))).toBe(true);
  });

  function marketFixture(intentId,{total=2400}={}){
    const order={id:91,status:'pending',customer_id:'customer-91',cart_id:'cart-91',currency_code:'USD',total_cents:total,bonus_paid_minor:0,credit_paid_minor:0};
    const transaction={id:12,payment_intent_id:intentId,amount_cents:2400,currency:'usd',status:'requires_payment_method'};
    mockQuery.mockImplementation(async(sql,args)=>{
      if(sql.includes('INSERT INTO webhook_event_receipts'))return {rows:[{id:99}]};
      if(sql.includes('INSERT INTO webhook_event_watermarks'))return {rows:[{event_id:'evt_market_fixture'}]};
      if(sql.includes('SELECT order_id FROM marketplace_transactions WHERE payment_intent_id'))return {rows:[{order_id:91}]};
      if(sql.includes('SELECT * FROM marketplace_orders')&&sql.includes('FOR UPDATE'))return {rows:[{...order}]};
      if(sql.includes('SELECT id,payment_intent_id,amount_cents,currency,status FROM marketplace_transactions'))return {rows:[{...transaction}]};
      if(sql.includes('SELECT product_id,SUM(quantity)'))return {rows:[{product_id:'prod',quantity:2}]};
      if(sql.includes('FROM marketplace_stock_reservations r'))return {rows:[{product_id:'prod',quantity:2,status:'reserved',quantity_available:2,reserved_quantity:2}]};
      if(sql.includes("UPDATE marketplace_orders SET status='paid'")){order.status='paid';return {rows:[{...order}]};}
      if(sql.includes("UPDATE marketplace_transactions SET status='succeeded'")){transaction.status='succeeded';return {rows:[]};}
      if(sql.includes('UPDATE marketplace_stock_reservations'))return {rows:[{product_id:'prod',quantity:2}]};
      if(sql.includes('SELECT business_product_id'))return {rows:[{business_product_id:null}]};
      if(sql.includes('SET checkout_cart_cleaned_at'))return {rows:[{id:91}]};
      if(sql.includes('SELECT id FROM shopping_carts'))return {rows:[{id:'cart-91'}]};
      if(sql.includes('INSERT INTO reconciliation_exceptions'))return {rows:[{id:'recon-fixture'}]};
      return {rows:[],rowCount:1};
    });
  }

  test('marks a marketplace order paid only when the stored transaction and order ledger match', async () => {
    const event={id:'evt_market_fixture',created:1702678400,type:'payment_intent.succeeded',data:{object:{
      object:'payment_intent',id:'pi_market_999',status:'succeeded',amount:2400,amount_received:2400,currency:'usd',
      metadata:{orderId:'91',userId:'customer-91'},
    }}};
    marketFixture('pi_market_999');
    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_orders/.test(sql))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_transactions/.test(sql))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /DELETE FROM shopping_cart_items/.test(sql))).toBe(true);
  });

  test('does not mark a marketplace order paid when Stripe evidence or order ledger mismatches', async () => {
    for(const [total,currency,amount] of [[2400,'eur',2399],[2401,'usd',2400]]){
      mockQuery.mockClear();marketFixture('pi_market_bad',{total});
      const event={id:'evt_market_bad_'+total,created:1702678400,type:'payment_intent.succeeded',data:{object:{
        object:'payment_intent',id:'pi_market_bad',status:'succeeded',amount,amount_received:amount,currency,
        metadata:{orderId:'91',userId:'customer-91'},
      }}};
      const res = await sendEvent(buildApp(), event);
      expect(res.status).toBe(500);
      expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_orders/.test(sql))).toBe(false);
      expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_transactions/.test(sql))).toBe(false);
      expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO reconciliation_exceptions/.test(sql))).toBe(true);
      expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'failed'/.test(sql))).toBe(true);
    }
  });

  test('a signed payment without order metadata resolves only the exact stored marketplace transaction',async()=>{
    marketFixture('pi_market_stamp_failed');
    const res=await sendEvent(buildApp(),{id:'evt_market_stamp_failed',created:1702678400,type:'payment_intent.succeeded',data:{object:{
      object:'payment_intent',id:'pi_market_stamp_failed',status:'succeeded',amount:2400,amount_received:2400,currency:'usd',
      metadata:{userId:'customer-91',cartId:'cart-91'},
    }}});
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.find(([sql])=>sql.includes('SELECT order_id FROM marketplace_transactions'))[1]).toEqual(['pi_market_stamp_failed']);
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes("UPDATE marketplace_orders SET status='paid'"))).toBe(true);
  });

});

describe('payment_intent.payment_failed', () => {
  test('marks a food order failed when Stripe payment intent fails', async () => {
    const event = {
      type: 'payment_intent.payment_failed',
      data: { object: {
        id: 'pi_food_999',
        metadata: { food_order_id: '88' },
        last_payment_error: { message: 'Card declined' },
      } },
    };

    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // beginWebhookEvent
      .mockResolvedValueOnce({
        rows: [{
          id: 88,
          restaurant_id: 3,
          business_id: 42,
          queue_number: 9,
          status: 'received',
          payment_status: 'requires_payment',
        }],
      })
      .mockResolvedValueOnce({ rows: [] }); // mark processed

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE food_orders/.test(sql))).toBe(true);
  });
});

// ── payment_intent.payment_failed (Tier 3) ────────────────────────────────────
describe('payment_intent.payment_failed', () => {
  test('marks payment failed and reopens escrow', async () => {
    const event = {
      type: 'payment_intent.payment_failed',
      data: { object: {
        id: 'pi_test',
        metadata: { job_id: '10' },
        last_payment_error: { message: 'Card declined' },
      }},
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // UPDATE payments failed
      .mockResolvedValueOnce({ rows: [] }); // UPDATE jobs escrow=none

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("status = 'failed'"),
      expect.arrayContaining(['pi_test'])
    );
  });

  test('does not overwrite a terminal payment on a late failure event', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/UPDATE payments SET status = 'failed'/.test(String(sql))) return { rows: [] };
      return { rows: [] };
    });
    const res = await sendEvent(buildApp(), {
      type: 'payment_intent.payment_failed',
      data: { object: { id: 'pi_terminal', metadata: { job_id: '10' } } },
    });
    expect(res.status).toBe(200);
    const update = mockQuery.mock.calls.find(([sql]) => /UPDATE payments SET status = 'failed'/.test(String(sql)));
    expect(update[0]).toContain("status IN ('pending', 'authorized')");
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE jobs SET escrow_status = 'none'/.test(String(sql)))).toBe(false);
  });
});

describe('payment_intent.canceled', () => {
  test('does not overwrite a terminal payment on a late cancel event', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/UPDATE payments SET status = 'canceled'/.test(String(sql))) return { rows: [] };
      return { rows: [] };
    });
    const res = await sendEvent(buildApp(), {
      type: 'payment_intent.canceled',
      data: { object: { id: 'pi_terminal_cancel', metadata: { job_id: '10' } } },
    });
    expect(res.status).toBe(200);
    const update = mockQuery.mock.calls.find(([sql]) => /UPDATE payments SET status = 'canceled'/.test(String(sql)));
    expect(update[0]).toContain("status IN ('pending', 'authorized')");
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE jobs SET escrow_status = 'none'/.test(String(sql)))).toBe(false);
  });
});

describe('account.updated', () => {
  test('syncs connected account readiness back to the business record', async () => {
    const event = {
      id: 'evt_acct_123',
      type: 'account.updated',
      data: { object: {
        id: 'acct_123',
        charges_enabled: true,
        payouts_enabled: true,
        details_submitted: true,
        default_currency: 'usd',
        country: 'US',
        requirements: { currently_due: [] },
      } },
    };

    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 1 }] }) // beginWebhookEvent
      .mockResolvedValueOnce({ rows: [{ id: 42 }] }) // sync business lookup
      .mockResolvedValueOnce({ rows: [] }) // UPDATE businesses
      .mockResolvedValueOnce({ rows: [] }) // UPDATE business_integrations
      .mockResolvedValueOnce({ rows: [] }); // mark processed

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE businesses/.test(sql))).toBe(true);
    const integrationUpdate = mockQuery.mock.calls.find(([sql]) => sql.includes('UPDATE business_integrations'));
    expect(integrationUpdate[0]).toContain("config_json->>'account_id' = $1::text");
    expect(integrationUpdate[0]).not.toContain('is_enabled = TRUE');
    expect(integrationUpdate[1][0]).toBe('acct_123');
    expect(integrationUpdate[1][2]).toBe(42);
  });

  test('updates every business mapped to the account, not an arbitrary first match', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 11 }, { id: 12 }] });
    const res = await sendEvent(buildApp(), { type: 'account.updated', data: { object: {
      id: 'acct_shared', charges_enabled: true, payouts_enabled: false, details_submitted: true,
    } } });
    expect(res.status).toBe(200);
    const updates = mockQuery.mock.calls.filter(([sql]) => sql.includes('UPDATE businesses'));
    expect(updates.map(([, values]) => values[4])).toEqual([11, 12]);
    const lookup = mockQuery.mock.calls[0][0];
    expect(lookup).toContain('FOR UPDATE OF b');
    expect(lookup).not.toContain('LIMIT 1');
  });

  test('integration update failure is not swallowed and remains retryable', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 81 }] })
      .mockResolvedValueOnce({ rows: [{ id: 42 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('integration write unavailable'));
    const res = await sendEvent(buildApp(), { id: 'evt_business_retry', type: 'account.updated',
      data: { object: { id: 'acct_retry', charges_enabled: true, payouts_enabled: true } } });
    expect(res.status).toBe(500);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes("SET status = 'failed'"))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes("SET status = 'processed'"))).toBe(false);
  });
});

// ── charge.refunded (Tier 3) ──────────────────────────────────────────────────
describe('charge.refunded', () => {
  test('marks payment refunded', async () => {
    const event = {
      type: 'charge.refunded',
      data: { object: { id: 'ch_test', payment_intent: 'pi_test', amount: 1000, amount_refunded: 1000, currency: 'usd' } },
    };
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE payments

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
  });

  test('verifies POS refund before changing the food-order payment state', async () => {
    const event = {
      type: 'charge.refunded',
      data: { object: {
        id: 'ch_pos_mismatch',
        payment_intent: 'pi_pos_mismatch',
        amount: 1000,
        amount_refunded: 1000,
        currency: 'eur',
        metadata: { food_order_id: '88' },
      } },
    };
    mockQuery.mockImplementation(async (sql) => {
      if (/SELECT p\.\*, fo\.currency_code/.test(sql)) {
        return { rows: [{
          id: 901,
          food_order_id: 88,
          amount_cents: 1000,
          provider_payment_intent_id: 'pi_pos_mismatch',
          provider_account_id: null,
          order_currency: 'USD',
        }] };
      }
      if (/UPDATE webhook_events SET status = 'failed'/.test(sql)) return { rows: [] };
      return { rows: [{ id: 1 }] };
    });

    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(500);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE food_orders/.test(sql))).toBe(false);
  });
});

describe('Stripe webhook failure recovery', () => {
  test('records a failed delivery and allows the same event to retry successfully', async () => {
    const event = {
      id: 'evt_retry_after_failure',
      type: 'account.updated',
      data: { object: {
        id: 'acct_retry',
        charges_enabled: true,
        payouts_enabled: true,
        details_submitted: true,
        requirements: { currently_due: [] },
      } },
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 77 }] }) // beginWebhookEvent
      .mockRejectedValueOnce(new Error('database temporarily unavailable'))
      .mockResolvedValueOnce({ rows: [] }); // markWebhookEventFailed

    const failed = await sendEvent(buildApp(), event);
    expect(failed.status).toBe(500);
    expect(mockQuery.mock.calls.some(([sql]) => /status = 'failed'/.test(sql))).toBe(true);

    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 77 }] }) // failed receipt is claimable
      .mockResolvedValueOnce({ rows: [{ id: 42 }] }) // business lookup
      .mockResolvedValueOnce({ rows: [] }) // UPDATE businesses
      .mockResolvedValueOnce({ rows: [] }) // UPDATE business_integrations
      .mockResolvedValueOnce({ rows: [] }); // mark processed

    const retried = await sendEvent(buildApp(), event);
    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ received: true });
    expect(mockQuery.mock.calls.some(([sql]) => /status = 'processed'/.test(sql))).toBe(true);
  });
});

// ── Unknown event type ────────────────────────────────────────────────────────
describe('unknown event type', () => {
  test('returns 200 and ignores unknown event', async () => {
    const event = { type: 'some.unknown.event', data: { object: {} } };
    const res = await sendEvent(buildApp(), event);
    expect(res.status).toBe(200);
  });
});
