'use strict';

// Optional real PostgreSQL-engine verification without a server, credentials or
// network. Install @electric-sql/pglite in a disposable directory, then set
// DELIVERY_PAYMENT_TEST_PGLITE to that package's absolute directory and run Jest
// with NODE_OPTIONS=--experimental-vm-modules. The normal
// suite can skip this harness; hook delegation tests run without this dependency.
const fs = require('fs');
const path = require('path');
jest.unmock('../utils/transaction');
const { createService } = require('../services/localDeliveryPaymentService');

const enginePath = process.env.DELIVERY_PAYMENT_TEST_PGLITE;
const nativeUrl = process.env.DELIVERY_PAYMENT_TEST_DATABASE_URL;
if (nativeUrl) {
  const url = new URL(nativeUrl);
  if (process.env.NODE_ENV !== 'test' || !['127.0.0.1','localhost'].includes(url.hostname)
    || url.pathname !== '/delivery_payment_test' || url.search || url.hash
    || !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('Delivery payment native tests require a dedicated empty loopback delivery_payment_test database');
  }
}
const describeWithEngine = enginePath || nativeUrl ? describe : describe.skip;
const customer = '00000000-0000-4000-8000-000000000001';
const admin = '00000000-0000-4000-8000-000000000002';
const copy = value => JSON.parse(JSON.stringify(value));

describeWithEngine('local delivery payment service against isolated PostgreSQL engine', () => {
  let pg, db, service, stripe, issueRefund, sessions, refunds, checkoutKeys, refundKeys;
  let time, jobId, extraId, pendingRefund;
  const read = name => fs.readFileSync(path.join(__dirname, '../migrations', name), 'utf8');
  const run = (sql, values) => pg.query(sql, values);
  const row = async (sql, values = []) => (await run(sql, values)).rows[0];
  const base = extra => service.createBaseCheckout({ deliveryJobId: jobId, customerUserId: customer, ...extra });
  const extra = args => service.createExtraCheckout({ extraId, customerUserId: customer, ...args });
  const sync = paymentId => service.syncPayment({ paymentId, customerUserId: customer });
  const refund = (paymentId, target, args = {}) => service.refundPayment({ paymentId,
    actor: { id: admin, role: 'admin' }, targetRefundedAmountCents: target, reason: 'Approved adjustment', ...args });
  const paymentRow = id => row('SELECT * FROM delivery_payments WHERE id = $1', [id]);
  const ledgerRows = async () => (await run('SELECT * FROM platform_ledger ORDER BY id')).rows;
  const latestSession = () => [...sessions.values()].at(-1);

  function settle(session = latestSession(), refunded = 0) {
    session.status = 'complete';
    session.payment_status = 'paid';
    session.url = null;
    session.payment_intent = {
      id: `pi_${session.id}`, metadata: copy(session.metadata), amount: session.amount_total,
      amount_received: session.amount_total, currency: session.currency, status: 'succeeded',
      latest_charge: { id: `ch_${session.id}`, payment_intent: `pi_${session.id}`,
        amount: session.amount_total, currency: session.currency, paid: true, captured: true,
        amount_refunded: refunded, receipt_url: 'https://pay.stripe.com/receipts/test' },
    };
    return session;
  }

  beforeAll(async () => {
    if (nativeUrl) {
      const postgres = jest.requireActual('pg');
      const native = new postgres.Pool({connectionString:nativeUrl, max:5});
      // Test-only parser for small synthetic generated identifiers/counts.
      const config = postgres.types.getTypeParser(20);
      postgres.types.setTypeParser(20, Number);
      pg = {query:(...args)=>native.query(...args),exec:sql=>native.query(sql),
        close:async()=>{ await native.end(); postgres.types.setTypeParser(20,config); }};
      const actual = (await native.query("SELECT current_database() AS name, (SELECT count(*) FROM pg_tables WHERE schemaname='public') AS tables")).rows[0];
      if (actual.name !== 'delivery_payment_test' || Number(actual.tables)!==0) throw new Error('Refusing nonempty delivery payment test database');
      db = native;
    } else {
      const { PGlite } = require(enginePath);
      pg = new PGlite();
    }
    await pg.exec(`CREATE TABLE users (id UUID PRIMARY KEY);
      CREATE TABLE jobs (id UUID PRIMARY KEY);
      INSERT INTO users VALUES ('${customer}'), ('${admin}');`);
    const initial = read('001_initial_schema.sql');
    await pg.exec(initial.slice(initial.indexOf('CREATE TABLE platform_ledger ('),
      initial.indexOf('-- ─── NOTIFICATIONS')));
    // The actual payment service now writes transactional immutable audit
    // evidence. Project the initial audit table and later columns needed
    // by that writer; don't mock or swallow the write.
    await pg.exec(initial.slice(initial.indexOf('CREATE TABLE admin_audit_log ('),
      initial.indexOf('-- ─── FEATURE FLAGS')));
    await pg.exec(`ALTER TABLE admin_audit_log
      ADD COLUMN description TEXT, ADD COLUMN ip_address INET,
      ADD COLUMN user_agent TEXT, ADD COLUMN target_key VARCHAR(160),
      ADD COLUMN impersonated_by UUID REFERENCES users(id), ADD COLUMN target_bigint BIGINT;`);
    for (const name of ['566_local_delivery_mvp.sql', '570_local_delivery_operations.sql',
      '571_local_delivery_integrity.sql', '574_local_delivery_payment_service.sql', '604_delivery_payment_state_integrity.sql', '20270101113020_delivery_expired_checkout_retry.sql']) await pg.exec(read(name));
    // One PGlite connection: serialize whole transactions. This checks actual SQL
    // and rollback, but does NOT claim to test PostgreSQL multi-connection locks.
    if (nativeUrl) return;
    let tail = Promise.resolve();
    db = {
      query: (...args) => pg.query(...args),
      connect: async () => {
        const previous = tail;
        let release;
        tail = new Promise(resolve => { release = resolve; });
        await previous;
        return { query: (...args) => db.query(...args), release };
      },
    };
  }, 60000);

  afterAll(async () => { if (pg) await pg.close(); });

  beforeEach(async () => {
    await pg.exec('TRUNCATE delivery_jobs, delivery_quotes, platform_ledger RESTART IDENTITY CASCADE');
    time = 0;
    sessions = new Map(); refunds = new Map(); checkoutKeys = new Map(); refundKeys = new Map();
    pendingRefund = false;
    jobId = (await row(`INSERT INTO delivery_jobs
      (reference, customer_user_id, origin_address, origin_lat, origin_lng,
       destination_address, destination_lat, destination_lng, distance_miles,
       package_type, price_snapshot, customer_total_cents, driver_payout_cents)
      VALUES ('TEST-1',$1,'Origin',1,1,'Destination',2,2,5,'small','{}',2000,1200) RETURNING id`, [customer])).id;
    const quote = await row(`INSERT INTO delivery_quotes
      (delivery_job_id, customer_user_id, request_hash, input_snapshot, price_snapshot,
       customer_total_cents, driver_payout_cents, expires_at, accepted_at, accepted_by_user_id)
      VALUES ($1,$2,$3,'{}','{}',2000,1200,NOW() + INTERVAL '15 minutes', NOW(),$2) RETURNING id`,
    [jobId, customer, 'a'.repeat(64)]);
    await run('UPDATE delivery_jobs SET quote_id = $2 WHERE id = $1', [jobId, quote.id]);
    extraId = (await row(`INSERT INTO delivery_extras
      (delivery_job_id, category, amount_cents, approved_amount_cents, notes, status,
       reviewed_by_user_id, reviewed_at, payment_status)
      VALUES ($1,'tolls',900,500,'Approved reduced toll amount','approved',$2,NOW(),'requires_action') RETURNING id`,
    [jobId, customer])).id;
    stripe = {
      checkout: { sessions: {
        create: jest.fn(async (request, options) => {
          if (checkoutKeys.has(options.idempotencyKey)) return copy(sessions.get(checkoutKeys.get(options.idempotencyKey)));
          const session = { id: `cs_${sessions.size + 1}`, mode: request.mode, status: 'open',
            payment_status: 'unpaid', payment_intent: null, client_reference_id: request.client_reference_id,
            metadata: copy(request.metadata), amount_total: request.line_items[0].price_data.unit_amount,
            currency: request.line_items[0].price_data.currency, url: 'https://checkout.stripe.com/test' };
          sessions.set(session.id, session); checkoutKeys.set(options.idempotencyKey, session.id);
          return copy(session);
        }),
        retrieve: jest.fn(async id => copy(sessions.get(id))),
      } },
      paymentIntents: { retrieve: jest.fn(async id => copy([...sessions.values()].find(s => s.payment_intent?.id === id)?.payment_intent)) },
      charges: { retrieve: jest.fn(async id => copy([...sessions.values()].find(s => s.payment_intent?.latest_charge?.id === id)?.payment_intent.latest_charge)) },
      refunds: { retrieve: jest.fn(async id => copy(refunds.get(id))) },
    };
    issueRefund = jest.fn(async (intent, amount, key) => {
      if (refundKeys.has(key)) return copy(refunds.get(refundKeys.get(key)));
      const session = [...sessions.values()].find(s => s.payment_intent?.id === intent);
      const result = { id: `re_${refunds.size + 1}`, payment_intent: intent, amount,
        currency: 'usd', status: pendingRefund ? 'pending' : 'succeeded' };
      if (!pendingRefund) session.payment_intent.latest_charge.amount_refunded += amount;
      refunds.set(result.id, result); refundKeys.set(key, result.id);
      return copy(result);
    });
    service = createService({ db, getStripe: () => stripe, issueRefund,
      now: () => Date.now() + time, appUrl: () => 'https://example.test', paymentsEnabled: () => true });
  });

  test('migration is additive and re-applicable', async () => {
    await pg.exec(read('574_local_delivery_payment_service.sql'));
    expect((await extra()).payment.amount_cents).toBe(500);
  });

  test('base and approved extra amounts come from database, ignoring caller amount/key/redirect', async () => {
    const a = await base({ amountCents: 1, currency: 'JPY', idempotencyKey: 'caller-a', appUrl: 'https://evil.test' });
    const b = await extra({ amountCents: 1, idempotencyKey: 'caller-b' });
    expect(a.payment.amount_cents).toBe(2000);
    expect(b.payment.amount_cents).toBe(500);
    expect(b.payment.receipt_url).toBeNull();
    expect(b.checkoutUrl).toBe('https://checkout.stripe.com/test');
    expect(stripe.checkout.sessions.create.mock.calls[0][0].success_url).toMatch(/^https:\/\/example.test\//);
    expect(stripe.checkout.sessions.create.mock.calls[1][0].payment_intent_data.metadata).toEqual(latestSession().metadata);
  });

  test('different caller keys and simultaneous checkout requests share one obligation/session', async () => {
    const results = await Promise.all([base({ idempotencyKey: 'one' }), base({ idempotencyKey: 'two' }), base()]);
    expect(new Set(results.map(r => r.payment.id)).size).toBe(1);
    expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    expect(sessions.size).toBe(1);
  });

  test('database uniqueness rejects duplicate financial obligations', async () => {
    await base();
    await expect(run(`INSERT INTO delivery_payments
      (delivery_job_id,customer_user_id,amount_cents,idempotency_key,service_version)
      VALUES ($1,$2,2000,'another-key',1)`, [jobId, customer])).rejects.toMatchObject({ code: '23505' });
  });

  test.each(['pending', 'rejected', 'voided'])('rejects %s extras', async status => {
    await run('UPDATE delivery_extras SET status = $1 WHERE id = $2', [status, extraId]);
    await expect(extra()).rejects.toMatchObject({ code: 'delivery_extra_not_approved' });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  test('requires approved amount, accepted quote, owner and supported currency', async () => {
    await run('UPDATE delivery_extras SET approved_amount_cents = NULL WHERE id = $1', [extraId]);
    await expect(extra()).rejects.toMatchObject({ code: 'delivery_payment_amount_invalid' });
    await expect(base({ customerUserId: admin })).rejects.toMatchObject({ status: 404 });
    await run("UPDATE delivery_quotes SET currency = 'JPY'");
    await expect(base()).rejects.toMatchObject({ code: 'delivery_payment_currency_unsupported' });
    await run("UPDATE delivery_quotes SET currency = 'USD', accepted_at = NULL");
    await expect(base()).rejects.toMatchObject({ code: 'delivery_payment_quote_required' });
    expect(sessions.size).toBe(0);
  });

  test('legacy sessions block new charges regardless of caller key', async () => {
    await run(`INSERT INTO delivery_payments (delivery_job_id,customer_user_id,amount_cents,idempotency_key)
      VALUES ($1,$2,2000,'old-controller-key')`, [jobId, customer]);
    await expect(base()).rejects.toMatchObject({ code: 'delivery_payment_reconciliation_required' });
    expect(sessions.size).toBe(0);
  });

  test('lost Stripe response retries the committed attempt with unchanged key and payload', async () => {
    const create = stripe.checkout.sessions.create.getMockImplementation();
    stripe.checkout.sessions.create.mockImplementationOnce(async (...args) => { await create(...args); throw new Error('network lost'); });
    await expect(base()).rejects.toThrow('network lost');
    expect((await row('SELECT COUNT(*) AS n FROM delivery_payment_attempts')).n).toBe(1);
    await base({ idempotencyKey: 'different' });
    expect(stripe.checkout.sessions.create.mock.calls[0]).toEqual(stripe.checkout.sessions.create.mock.calls[1]);
    expect(sessions.size).toBe(1);
  });

  test('uncertain creation older than safe retry window fails closed', async () => {
    stripe.checkout.sessions.create.mockRejectedValueOnce(new Error('network lost'));
    await expect(base()).rejects.toThrow('network lost');
    time += 24 * 60 * 60 * 1000;
    await expect(base()).rejects.toMatchObject({ code: 'delivery_payment_reconciliation_required' });
    expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
  });

  test('completed webhook recovers a lost session response and posts ledger once', async () => {
    const create = stripe.checkout.sessions.create.getMockImplementation();
    stripe.checkout.sessions.create.mockImplementationOnce(async (...args) => { await create(...args); throw new Error('network lost'); });
    await expect(base()).rejects.toThrow();
    const session = settle();
    const event = { type: 'checkout.session.completed', data: { object: copy(session) } };
    await service.handleStripeEvent(event);
    await service.handleStripeEvent(event);
    expect(await ledgerRows()).toHaveLength(1);
    expect((await paymentRow(1)).status).toBe('paid');
  });

  test('failed open checkout can later settle, including already fully refunded provider charge', async () => {
    const first = await base();
    const session = latestSession();
    session.payment_intent = {
      id: `pi_${session.id}`, metadata: copy(session.metadata), amount: session.amount_total,
      currency: session.currency, status: 'requires_payment_method', last_payment_error: { message: 'decline' },
    };
    expect((await sync(first.payment.id)).payment.status).toBe('failed');
    settle(session, session.amount_total);
    expect((await sync(first.payment.id)).payment.status).toBe('refunded');
    expect((await ledgerRows()).map(r => Number(r.amount_cents))).toEqual([2000,-2000]);
    expect(Number((await row('SELECT COUNT(*) AS n FROM admin_audit_log')).n)).toBeGreaterThan(0);
  });

  test('historical expired-and-cancelled checkout recovers one obligation, unrelated cancellation stays terminal', async () => {
    const first = await base();
    latestSession().status = 'expired';
    // Reproduce exact old service persistence before corrected retry code.
    await run("UPDATE delivery_payment_attempts SET status='expired' WHERE payment_id=$1", [first.payment.id]);
    await run("UPDATE delivery_payments SET status='cancelled' WHERE id=$1", [first.payment.id]);
    await expect(run("UPDATE delivery_payments SET status='pending' WHERE id=$1", [first.payment.id])).rejects.toMatchObject({code:'23514'});
    const second = await base();
    expect(second.payment.id).toBe(first.payment.id);
    expect(second.payment.status).toBe('pending');
    expect(sessions.size).toBe(2);
  });

  (nativeUrl ? test : test.skip)('real concurrent refund reservation is observed by next locked pickup and no full refund race wins', async () => {
    const {assertDeliveryFunding}=require('../services/localDeliveryFunding');
    const first=await base(); settle(); await sync(first.payment.id);
    const refundClient=await db.connect();
    const pickupClient=await db.connect();
    try {
      await refundClient.query('BEGIN');
      await refundClient.query('SELECT id FROM delivery_jobs WHERE id=$1 FOR UPDATE',[jobId]);
      await refundClient.query(`INSERT INTO delivery_payment_refunds(payment_id,target_refunded_cents,amount_cents,idempotency_key,actor_user_id,reason)
        VALUES($1,2000,2000,'native-race-refund-1',$2,'Synthetic full refund')`,[first.payment.id,admin]);
      await pickupClient.query('BEGIN');
      let locked=false;
      const next=pickupClient.query('SELECT * FROM delivery_jobs WHERE id=$1 FOR UPDATE',[jobId]).then(r=>{locked=true;return r.rows[0]});
      await new Promise(r=>setTimeout(r,40));
      expect(locked).toBe(false);
      await refundClient.query('COMMIT');
      const job=await next;
      await expect(assertDeliveryFunding(pickupClient,job)).rejects.toMatchObject({code:'delivery_unpaid'});
      await pickupClient.query('ROLLBACK');
    } finally {
      await refundClient.query('ROLLBACK');
      await pickupClient.query('ROLLBACK');
      refundClient.release();pickupClient.release();
    }
  });

  test('current funding prevents claim/pickup after full or pending full refund, not partial; historic payout depends on funded custody', async () => {
    const { fundingState, assertDeliveryFunding, deliveryPayoutEligible } = require('../services/localDeliveryFunding');
    const first=await base();
    const job=()=>row("SELECT * FROM delivery_jobs WHERE id=$1",[jobId]);
    expect(await fundingState(db,await job())).toBe(false);
    settle(); await sync(first.payment.id);
    expect(await fundingState(db,await job())).toBe(true);
    await refund(first.payment.id,500);
    expect(await fundingState(db,await job())).toBe(true);
    pendingRefund=true; await refund(first.payment.id,2000);
    await expect(assertDeliveryFunding(db,await job())).rejects.toMatchObject({code:'delivery_unpaid'});
    // Simulate a later provider-authoritative full refund, not fake funds.
    settle(latestSession(),2000); await sync(first.payment.id);
    expect(await fundingState(db,await job())).toBe(false);
    await run("UPDATE delivery_jobs SET picked_up_at=clock_timestamp()+interval '1 second' WHERE id=$1",[jobId]);
    expect(await deliveryPayoutEligible(db,await job())).toBe(false);
    // Legacy funded pickup before refund is distinguishable from a new
    // fully refunded parcel; all actuated times derived from DB evidence.
    await run("UPDATE delivery_jobs SET picked_up_at=(SELECT captured_at FROM delivery_payments WHERE id=$2) WHERE id=$1",[jobId,first.payment.id]);
    expect(await deliveryPayoutEligible(db,await job())).toBe(true);
    expect(await fundingState(db,await job())).toBe(false);
  });

  test('only definitively expired unpaid session gets a new canonical generation', async () => {
    const first = await base();
    latestSession().status = 'expired';
    const second = await base();
    expect(first.payment.id).toBe(second.payment.id);
    expect(sessions.size).toBe(2);
    expect(stripe.checkout.sessions.create.mock.calls[1][1].idempotencyKey).toMatch(/checkout:2$/);
    expect((await run('SELECT status FROM delivery_payment_attempts ORDER BY generation')).rows.map(r => r.status)).toEqual(['expired', 'open']);
  });

  test('approved amount changes cannot silently create a replacement charge', async () => {
    await extra();
    await run('UPDATE delivery_extras SET approved_amount_cents = 600 WHERE id = $1', [extraId]);
    await expect(extra()).rejects.toMatchObject({ code: 'delivery_payment_amount_conflict' });
    expect(sessions.size).toBe(1);
  });

  test.each([
    ['session identity', s => { s.id = 'cs_other'; }],
    ['client identity', s => { s.client_reference_id = '999'; }],
    ['customer metadata', s => { s.metadata.customerUserId = admin; }],
    ['job metadata', s => { s.metadata.deliveryJobId = '999'; }],
    ['extra metadata', s => { s.metadata.deliveryExtraId = '999'; }],
    ['amount', s => { s.amount_total = 1; }],
    ['currency', s => { s.currency = 'eur'; }],
    ['intent amount', s => { s.payment_intent.amount = 1; }],
    ['intent metadata', s => { s.payment_intent.metadata.source = 'other'; }],
    ['received amount', s => { s.payment_intent.amount_received = 1; }],
    ['charge identity', s => { s.payment_intent.latest_charge.payment_intent = 'pi_other'; }],
    ['charge amount', s => { s.payment_intent.latest_charge.amount = 1; }],
    ['charge currency', s => { s.payment_intent.latest_charge.currency = 'eur'; }],
    ['charge capture', s => { s.payment_intent.latest_charge.captured = false; }],
    ['refund overflow', s => { s.payment_intent.latest_charge.amount_refunded = 9999; }],
  ])('rejects mismatched %s without ledger or paid mutation', async (_name, mutate) => {
    const result = await base();
    mutate(settle());
    await expect(sync(result.payment.id)).rejects.toMatchObject({ code: 'delivery_payment_verification_failed' });
    expect(await ledgerRows()).toHaveLength(0);
    expect((await paymentRow(result.payment.id)).status).toBe('pending');
  });

  test('capture records real receipt and duplicate/late failed events do not regress state', async () => {
    const result = await extra(); settle();
    const paid = await sync(result.payment.id);
    expect(paid.payment.receipt_url).toBe('https://pay.stripe.com/receipts/test');
    expect(paid.checkoutUrl).toBeNull();
    await sync(result.payment.id);
    await service.handleStripeEvent({ type: 'payment_intent.payment_failed', data: { object: {
      ...copy(latestSession().payment_intent), status: 'requires_payment_method', last_payment_error: { message: 'stale' },
    } } });
    expect((await paymentRow(result.payment.id)).status).toBe('paid');
    expect(await ledgerRows()).toHaveLength(1);
    expect((await row('SELECT payment_status FROM delivery_extras WHERE id = $1', [extraId])).payment_status).toBe('captured');
  });

  test('partial, duplicate, full and out-of-order refund events append only incremental ledger amounts', async () => {
    const result = await base(); settle();
    const charge = latestSession().payment_intent.latest_charge;
    charge.amount_refunded = 400;
    const event = { type: 'charge.refunded', data: { object: copy(charge) } };
    await service.handleStripeEvent(event); await service.handleStripeEvent(event);
    expect((await paymentRow(result.payment.id)).status).toBe('paid');
    charge.amount_refunded = 2000;
    await service.handleStripeEvent({ ...event, data: { object: copy(charge) } });
    await service.handleStripeEvent(event);
    expect((await ledgerRows()).map(r => r.amount_cents)).toEqual([2000, -400, -1600]);
    expect((await sync(result.payment.id)).payment.status).toBe('refunded');
    expect(sessions.size).toBe(1);
  });

  test('database rollback after Stripe success recovers without duplicated ledger', async () => {
    const result = await base(); settle();
    const connect = db.connect;
    let failOnce = true;
    db.connect = async (...args) => {
      const client = await connect.apply(db,args);
      return { release:client.release.bind(client), query:async (sql, values) => {
        if (failOnce && sql.includes('UPDATE delivery_payments SET status = $2')) { failOnce = false; throw new Error('DB outage'); }
        return client.query(sql, values);
      }};
    };
    try { await expect(sync(result.payment.id)).rejects.toThrow('DB outage'); } finally { db.connect = connect; }
    expect(await ledgerRows()).toHaveLength(0);
    await sync(result.payment.id);
    expect(await ledgerRows()).toHaveLength(1);
  });

  test('refunds reuse authoritative refund service and canonical cumulative target', async () => {
    const result = await base(); settle(); await sync(result.payment.id);
    const a = await refund(result.payment.id, 500);
    expect(a.payment.refunded_amount_cents).toBe(500);
    await refund(result.payment.id, 500);
    await refund(result.payment.id);
    expect(issueRefund.mock.calls.map(c => c[1])).toEqual([500, 1500]);
    expect(issueRefund.mock.calls[0][2]).toMatch(/refund-total:500:v1$/);
    expect((await ledgerRows()).map(r => r.amount_cents)).toEqual([2000, -500, -1500]);
  });

  test('pending refunds are not treated as succeeded and block a different target', async () => {
    const result = await base(); settle(); await sync(result.payment.id); pendingRefund = true;
    const response = await refund(result.payment.id, 500);
    expect(response.refundStatus).toBe('pending');
    expect(response.payment.refunded_amount_cents).toBe(0);
    const evidence=await row("SELECT action,after_state FROM admin_audit_log ORDER BY id DESC LIMIT 1");
    expect(evidence.action).toBe('delivery_payment_refund_reviewed');
    expect(evidence.after_state).toMatchObject({refunded_amount_cents:0,target_refunded_cents:500,provider_status:'pending'});
    await expect(refund(result.payment.id, 1000)).rejects.toMatchObject({ code: 'delivery_refund_pending' });
    await refund(result.payment.id, 500);
    expect(issueRefund).toHaveBeenCalledTimes(1);
    const provider = refunds.get(response.refundId); provider.status = 'succeeded';
    latestSession().payment_intent.latest_charge.amount_refunded = 500;
    await service.handleStripeEvent({ type: 'refund.updated', data: { object: copy(provider) } });
    expect((await row('SELECT status FROM delivery_payment_refunds')).status).toBe('succeeded');
    expect((await paymentRow(result.payment.id)).refunded_amount_cents).toBe(500);
  });

  test('uncertain refund response can be replayed without a second provider refund', async () => {
    const result = await base(); settle(); await sync(result.payment.id);
    const create = issueRefund.getMockImplementation();
    issueRefund.mockImplementationOnce(async (...args) => { await create(...args); throw new Error('refund response lost'); });
    await expect(refund(result.payment.id, 500)).rejects.toThrow('refund response lost');
    await refund(result.payment.id, 500);
    expect(refunds.size).toBe(1);
    expect((await paymentRow(result.payment.id)).refunded_amount_cents).toBe(500);
  });

  test('unsupported Credit or COD tender is refused before any checkout reservation', async () => {
    await expect(base({paymentMethod:'credit'})).rejects.toMatchObject({code:'delivery_payment_method_unsupported'});
    await expect(extra({paymentMethod:'cod'})).rejects.toMatchObject({code:'delivery_payment_method_unsupported'});
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(Number((await row('SELECT COUNT(*) AS n FROM delivery_payments')).n)).toBe(0);
  });

  test('linked checkout reserves and creates only with fresh source approval; sync and refund remain truthful', async () => {
    const {AppError}=require('../middleware/errorHandler');
    let calls=0; let allowed=true;
    const blocked=()=>new AppError('Source closed',409,'delivery_source_ineligible');
    const guarded=createService({db,getStripe:()=>stripe,issueRefund,
      now:()=>Date.now()+time,appUrl:()=> 'https://example.test', paymentsEnabled:()=>true,
      assertSource:async (_client,job)=>{
        expect(String(job.id)).toBe(String(jobId));
        calls++; if(!allowed)throw blocked();
      }});
    const checkout=()=>guarded.createBaseCheckout({deliveryJobId:jobId,customerUserId:customer,paymentMethod:'card'});
    allowed=false;
    await expect(checkout()).rejects.toMatchObject({code:'delivery_source_ineligible'});
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    allowed=true;
    const opened=await checkout();
    expect(calls).toBeGreaterThanOrEqual(3); // blocked reserve + accepted reserve + execute
    allowed=false;
    const outstanding=await guarded.syncPayment({paymentId:opened.payment.id,customerUserId:customer});
    expect(outstanding.checkoutUrl).toBeNull();
    expect(outstanding.checkoutUnavailable).toBe(true);
    await expect(checkout()).rejects.toMatchObject({code:'delivery_source_ineligible'});
    // An earlier already-issued URL may settle; preserve actual funds and
    // allow refund after the source changes rather than discard receipts.
    settle();
    expect((await guarded.syncPayment({paymentId:opened.payment.id,customerUserId:customer})).payment.status).toBe('paid');
    const reversed=await guarded.refundPayment({paymentId:opened.payment.id,actor:{id:admin,role:'admin'},reason:'Closed source'});
    expect(reversed.payment.status).toBe('refunded');
  });

  test('linked source change between durable reservation and provider execution refuses new charge', async () => {
    const {AppError}=require('../middleware/errorHandler');
    let calls=0;
    const guarded=createService({db,getStripe:()=>stripe,issueRefund,
      appUrl:()=> 'https://example.test',paymentsEnabled:()=>true,
      assertSource:async ()=>{if(++calls===2)throw new AppError('Source closed',409,'delivery_source_ineligible')}});
    await expect(guarded.createBaseCheckout({deliveryJobId:jobId,customerUserId:customer})).rejects.toMatchObject({code:'delivery_source_ineligible'});
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(Number((await row('SELECT COUNT(*) AS n FROM delivery_payments')).n)).toBe(1);
    expect((await row('SELECT status FROM delivery_payments')).status).toBe('pending');
  });

  test('authorization and feature gate reject before a provider write', async () => {
    const result = await base();
    await expect(service.syncPayment({ paymentId: result.payment.id, customerUserId: admin })).rejects.toMatchObject({ status: 404 });
    await expect(refund(result.payment.id, 100, { actor: { id: customer, role: 'customer' } })).rejects.toMatchObject({ status: 403 });
    const disabled = createService({ db, getStripe: () => stripe, paymentsEnabled: () => false });
    await expect(disabled.createBaseCheckout({ deliveryJobId: jobId, customerUserId: customer })).rejects.toMatchObject({ code: 'feature_disabled' });
    expect(issueRefund).not.toHaveBeenCalled();
  });

  test('platform event scope, foreign provider identities and unknown tagged payments fail closed', async () => {
    await base(); settle();
    const event = { type: 'checkout.session.completed', data: { object: copy(latestSession()) } };
    await expect(service.handleStripeEvent({ ...event, account: 'acct_foreign' })).rejects.toMatchObject({ code: 'delivery_payment_verification_failed' });
    event.data.object.metadata.deliveryPaymentId = '999'; event.data.object.id = 'cs_unknown';
    await expect(service.handleStripeEvent(event)).rejects.toMatchObject({ code: 'delivery_payment_reconciliation_required' });
    expect(await ledgerRows()).toHaveLength(0);
    await expect(service.handleStripeEvent({ type: 'payment_intent.succeeded', data: { object: { id: 'pi_unrelated' } } })).resolves.toEqual({ handled: false });
  });
});
