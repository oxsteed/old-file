'use strict';
// G8-N2/N3/N4 (slice S3): pickup code reaches only the customer holding the
// tracking token; handoff completion requires verification, an inline code,
// or a manager override with reason; a locked code is manager-resettable.
// Pickers return human labels scoped to the caller's stores.
const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const parsed = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || !/^\/(credit_statement_test|pa_g\d+|g56)$/.test(parsed.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => { const id = req.get('x-user'); if (!id) return res.sendStatus(401); req.user = { id }; next(); };
  return { authenticate, requireAuth: authenticate, optionalAuth: (req, res, next) => next() };
});
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
jest.unmock('pg'); jest.unmock('../db'); jest.unmock('../utils/transaction');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const pool = require('../db');
const describeDb = raw ? describe : describe.skip;
const owner = crypto.randomUUID(), cook = crypto.randomUUID(), stranger = crypto.randomUUID();
let app, bizId, rid, locA, itemId;
const as = (u) => ({ 'x-user': u });
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

describeDb('G8 S3 pickup handoff', () => {
  beforeAll(async () => {
    for (const id of [owner, cook, stranger]) await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,$2,'x','Pick','User','customer',TRUE,TRUE)", [id, `g8s3-${id}@example.invalid`]);
    ({ rows: [{ id: bizId }] } = await pool.query("INSERT INTO businesses(user_id,business_name) VALUES($1,'G8S3 Diner') RETURNING id", [owner]));
    await pool.query("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,accepted_at) VALUES($1,$2,$3,$4,'employee','active',NOW())", [bizId, owner, cook, `g8s3-${cook}@x.invalid`]);
    ({ rows: [{ id: rid }] } = await pool.query("INSERT INTO food_restaurants(business_id,owner_user_id,display_name,timezone,slug,status) VALUES($1,$2,'G8S3 Diner','UTC',$3,'active') RETURNING id", [bizId, owner, `g8s3-${bizId}`]));
    ({ rows: [{ id: locA } = {}] } = await pool.query('SELECT id FROM restaurant_locations WHERE restaurant_id=$1 AND is_primary', [rid]));
    if (!locA) ({ rows: [{ id: locA }] } = await pool.query("INSERT INTO restaurant_locations(restaurant_id,name,is_primary,status) VALUES($1,'Main',TRUE,'active') RETURNING id", [rid]));
    await pool.query("INSERT INTO restaurant_location_readiness(location_id, restaurant_id, launched_at) SELECT id, restaurant_id, NOW() FROM restaurant_locations WHERE restaurant_id=$1 ON CONFLICT (location_id) DO UPDATE SET launched_at=COALESCE(restaurant_location_readiness.launched_at, NOW())", [rid]); // fixture: operating stores are launched (D-2201 gate)
    await pool.query("UPDATE restaurant_locations SET status='active' WHERE id=$1", [locA]);
    ({ rows: [{ id: itemId }] } = await pool.query("INSERT INTO food_menu_items(restaurant_id,name,price_cents) VALUES($1,'Burger',1000) RETURNING id", [rid]));
    const ctrl = require('../controllers/foodController');
    app = express(); app.use(express.json());
    app.use('/api/restaurants', require('../routes/restaurantPersona'));
    app.patch('/api/food/restaurants/:restaurantId/orders/:orderId/status', (req, res, next) => { req.user = { id: req.get('x-user') }; next(); }, ctrl.updateOrderStatus);
    app.get('/api/food/orders/track/:trackingToken', ctrl.getTrackedOrder);
    app.use((err, req, res, next) => res.status(err.statusCode || err.status || 500).json({ code: err.code, message: err.message })); // eslint-disable-line no-unused-vars
  });
  afterAll(async () => { await pool.query('DELETE FROM food_restaurants WHERE id=$1', [rid]).catch(() => {}); await pool.end(); });
  const S = () => `/api/restaurants/${rid}/shift`;
  const complete = (u, orderId, body = {}) => request(app).patch(`/api/food/restaurants/${rid}/orders/${orderId}/status`).set(as(u)).send({ status: 'completed', action: 'handoff', ...body });
  const mkOrder = (extra = {}) => pool.query(`INSERT INTO food_orders(restaurant_id,business_id,order_source,fulfillment_type,status,payment_status,subtotal_cents,total_cents,location_id,queue_number,guest_name,metadata)
    VALUES($1,$2,'web',$3,$4,'paid',1000,1000,$5,$6,'Ana Guest',$7::jsonb) RETURNING *`,
  [rid, bizId, extra.fulfillment || 'pickup', extra.status || 'ready', locA, Math.floor(Math.random() * 900 + 100),
    JSON.stringify(extra.token ? { trackingToken: sha(extra.token), tracking_token: 'hashed' } : {})]).then((r) => r.rows[0]);

  test('N3 pickers: labelled orders/items/teammates, stranger gets nothing', async () => {
    const o = await mkOrder();
    await request(app).post(`${S()}/start`).set(as(cook)).send({ location_id: locA }).expect(200);
    const pick = (await request(app).get(`${S()}/pickers?location_id=${locA}`).set(as(cook)).expect(200)).body;
    const row = pick.orders.find((x) => Number(x.id) === Number(o.id));
    expect(row).toMatchObject({ queue_number: o.queue_number, status: 'ready', customer: 'Ana G.' });
    expect(row).not.toHaveProperty('pickup_code');
    expect(pick.menu_items.map((i) => i.name)).toContain('Burger');
    expect(pick.teammates.map((m) => m.user_id)).toContain(cook);
    await request(app).get(`${S()}/pickers`).set(as(stranger)).expect(404);
  });

  test('N2 tracked order: token holder sees code, wrong token and delivery do not', async () => {
    const tok1 = `s3-${crypto.randomUUID()}`;
    const o = await mkOrder({ token: tok1 });
    const tracked = (await request(app).get(`/api/food/orders/track/${tok1}`).expect(200)).body.order;
    expect(tracked.pickup_code).toBe(o.pickup_code);
    await request(app).get('/api/food/orders/track/not-the-token').expect(404);
    const tok2 = `s3-${crypto.randomUUID()}`;
    const d = await mkOrder({ fulfillment: 'delivery', token: tok2 });
    await pool.query('UPDATE food_orders SET pickup_code=$2 WHERE id=$1', [d.id, '9999']);
    const trackedDelivery = (await request(app).get(`/api/food/orders/track/${tok2}`).expect(200)).body.order;
    expect(trackedDelivery.pickup_code).toBeNull();
  });

  test('N4 completion blocked unverified, inline wrong code counts, inline right code completes', async () => {
    const o = await mkOrder();
    const blocked = await complete(cook, o.id).expect(409);
    expect(blocked.body.code).toBe('pickup_code_required');
    const wrong = o.pickup_code === '0000' ? '1111' : '0000';
    const bad = await complete(cook, o.id, { pickup_code: wrong }).expect(409);
    expect(bad.body.code).toBe('pickup_code_invalid');
    const { rows: [after] } = await pool.query('SELECT status, metadata FROM food_orders WHERE id=$1', [o.id]);
    expect(after.status).toBe('ready');
    expect(after.metadata.pickupCodeAttempts).toBe(1);
    await complete(cook, o.id, { pickup_code: o.pickup_code }).expect(200);
    const { rows: [done] } = await pool.query('SELECT status, pickup_code_verified_at FROM food_orders WHERE id=$1', [o.id]);
    expect(done.status).toBe('completed');
    expect(done.pickup_code_verified_at).toBeTruthy();
  });

  test('N4 lockout: 5 wrong tries lock, cook cannot reset or override, manager reset recovers', async () => {
    const o = await mkOrder();
    const wrong = o.pickup_code === '0000' ? '1111' : '0000';
    for (let i = 0; i < 5; i += 1) {
      expect((await request(app).post(`${S()}/orders/${o.id}/pickup-code`).set(as(cook)).send({ code: wrong }).expect(200)).body.verified).toBe(false);
    }
    await request(app).post(`${S()}/orders/${o.id}/pickup-code`).set(as(cook)).send({ code: o.pickup_code }).expect(429);
    const ticket = (await request(app).get(`${S()}/orders/${o.id}/ticket`).set(as(cook)).expect(200)).body;
    expect(ticket.pickup).toMatchObject({ locked: true, attempts: 5 });
    expect(ticket).not.toHaveProperty('pickup_code');
    await request(app).post(`${S()}/orders/${o.id}/pickup-code/reset`).set(as(cook)).send({ reason: 'customer here' }).expect(403);
    const overrideByCook = await complete(cook, o.id, { pickup_code_override_reason: 'regular customer' }).expect(409);
    expect(overrideByCook.body.code).toBe('pickup_code_locked');
    await request(app).post(`${S()}/orders/${o.id}/pickup-code/reset`).set(as(owner)).send({ reason: 'ID checked at counter' }).expect(200);
    const { rows: [reset] } = await pool.query('SELECT metadata FROM food_orders WHERE id=$1', [o.id]);
    expect(reset.metadata.pickupCodeAttempts).toBe(0);
    expect(reset.metadata.pickupCodeResetReason).toBe('ID checked at counter');
    expect((await request(app).post(`${S()}/orders/${o.id}/pickup-code`).set(as(cook)).send({ code: o.pickup_code }).expect(200)).body.verified).toBe(true);
    await complete(cook, o.id).expect(200);
  });

  test('N4 manager override completes without code and is audited; dine-in unaffected', async () => {
    const o = await mkOrder();
    await complete(owner, o.id, { pickup_code_override_reason: 'code lost, ID matched order name' }).expect(200);
    const { rows: [ev] } = await pool.query("SELECT reason, metadata FROM restaurant_kitchen_events WHERE food_order_id=$1 AND to_status='completed' ORDER BY id DESC LIMIT 1", [o.id]);
    expect(ev.reason).toBe('code lost, ID matched order name');
    expect(ev.metadata.pickupCodeOverride).toBe(true);
    const dine = await mkOrder({ fulfillment: 'dine_in' });
    await complete(cook, dine.id).expect(200);
  });
});
