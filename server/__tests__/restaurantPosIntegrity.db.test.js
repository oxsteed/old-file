'use strict';

/**
 * DB tests: POS integrity and permissions (franchise review F-03, F-04,
 * F-12, F-13, F-16, F-17, F-31).
 *
 *   F-04  createPosOrder replays on a stable client_order_id (migration
 *         942) instead of inserting a duplicate ticket on a pay retry.
 *   F-03  staff with the catalog permission pos.use tender cash/external
 *         payments inside their OWN open drawer shift; refunds stay
 *         manager-only.
 *   F-12  an empty fulfillment_modes array falls back to the schema
 *         default set in createPosOrder.
 *   F-13  table_name / tableName are accepted for table_label.
 *   F-16  an unpaid order cannot be completed by staff or by a kitchen
 *         display token; a manager may override with
 *         complete_unpaid_reason, which is written to the kitchen event
 *         log; paid completion is unaffected.
 *   F-17  kitchen.update / pos.use staff can 86 and restore menu items,
 *         with the canonical store-menu business audit entry.
 *   F-31  ticket hold/reopen and card capture require pos.use (or
 *         orders.manage); membership alone no longer suffices.
 *
 * Run with:
 *   FR_T2_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/fr_t2 \
 *     npx jest __tests__/restaurantPosIntegrity.db.test.js
 * Without it, the DB describes skip (fail closed) instead of touching a DB.
 */
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const { launchFixtureStores } = require('./helpers/launchFixtureStores');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

const RAW_URL = process.env.FR_T2_TEST_DATABASE_URL || '';

function isTrackDatabase(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && url.pathname === '/fr_t2';
  } catch { return false; }
}

const CAN_RUN_DB = isTrackDatabase(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable fr_t2 database', () => {
  expect(isTrackDatabase(RAW_URL)).toBe(CAN_RUN_DB);
  if (process.env.FR_T2_REQUIRE_DB_TESTS === '1') expect(CAN_RUN_DB).toBe(true);
});

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env.JWT_SECRET = 'pos-integrity-test-secret';
}

jest.mock('../services/socketService', () => ({
  broadcastToBusinessInbox: jest.fn(),
  broadcastToRestaurantDisplay: jest.fn(),
  broadcastToUser: jest.fn(),
}));

const { errorHandler } = require('../middleware/errorHandler');
const pool = require('../db');
const appFlow = require('../controllers/restaurantAppFlowController');
const food = require('../controllers/foodController');
const hosting=require('../controllers/restaurantHostingController');
const sharedCart=require('../controllers/sharedCartsController');
const stock=require('../services/restaurantPersona/teamService');
const {buildCartApprovalSnapshot,cartApprovalRevision}=require('../services/cartApprovalRevision');
afterAll(async () => { if (CAN_RUN_DB) await pool.end(); });

jest.setTimeout(60000);

function staffApp(userId) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: userId, email: 'staff@example.com', role: 'customer' };
    next();
  });
  app.post('/api/restaurants/:restaurantId/pos/orders', appFlow.createPosOrder);
  app.post('/api/restaurants/:restaurantId/pos/orders/:orderId/payments', appFlow.recordPosPayment);
  app.post('/api/restaurants/:restaurantId/pos/sync/cash-corrections/preview',appFlow.previewOfflineCashCorrection);
  app.post('/api/restaurants/:restaurantId/pos/sync/cash-corrections',appFlow.confirmOfflineCashCorrection);
  app.get('/api/restaurants/:restaurantId/pos/sync/cash-corrections',appFlow.listOfflineCashCorrections);
  app.post('/api/restaurants/:restaurantId/pos/sync/cash-corrections/hold',appFlow.holdOfflineCashForReview);
  app.get('/api/restaurants/:restaurantId/tables/:tableId',hosting.getTableDetail);
  app.post('/api/shared/by-id/:sharedCartId/approve',sharedCart.approveCart);
  app.get('/api/shared/by-id/:sharedCartId',sharedCart.viewSharedCart);
  app.delete('/api/shared/:sharedCartId',sharedCart.revokeShare);
  app.get('/api/restaurants/:restaurantId/pos/shifts',appFlow.listShifts);
  app.post('/api/restaurants/:restaurantId/pos/orders/:orderId/hold', appFlow.holdPosOrder);
  app.post('/api/restaurants/:restaurantId/pos/orders/:orderId/reopen', appFlow.reopenPosOrder);
  app.post('/api/restaurants/:restaurantId/pos/payments/:paymentId/capture', appFlow.capturePosCardPayment);
  app.post('/api/restaurants/:restaurantId/pos/menu-items/:itemId/sold-out', (req, _res, next) => {
    req.body.isAvailable = false;
    next();
  }, appFlow.setMenuItemAvailability);
  app.patch('/api/restaurants/:restaurantId/menu-items/:itemId/availability', appFlow.setMenuItemAvailability);
  app.patch('/api/food/restaurants/:restaurantId/orders/:orderId/status', food.updateOrderStatus);
  app.use(errorHandler);
  return app;
}

function deviceApp(restaurantId, locationId) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.displayDevice = { pairingId: 7, restaurantId, locationId, label: 'KDS', deviceRole: 'kitchen' };
    next();
  });
  app.patch('/api/food/restaurants/:restaurantId/orders/:orderId/status', food.updateOrderStatus);
  app.use(errorHandler);
  return app;
}

async function newUser(label) {
  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
     VALUES ($1, $2, 'x', 'POS', 'Fixture', 'customer', TRUE, TRUE)`,
    [id, `pos-integrity-${label}-${id}@example.invalid`]
  );
  return id;
}

let queue = 5000;

ddescribe('POS integrity (franchise F-03/F-04/F-12/F-13/F-16/F-17/F-31)', () => {
  let F = {};

  async function seedOrder(overrides = {}) {
    const { rows: [o] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, status, payment_status, fulfillment_type,
          order_source, subtotal_cents, total_cents, currency_code, queue_number, metadata)
       VALUES ($1, $2, $3, $4, $5, 'counter', $6, $6, 'USD', $7, $8::jsonb)
       RETURNING id`,
      [
        overrides.restaurantId || F.restaurantId,
        overrides.businessId || F.businessId,
        overrides.status || 'ready',
        overrides.paymentStatus || 'unpaid',
        overrides.fulfillmentType || 'pickup',
        overrides.totalCents || 1000,
        queue++,
        JSON.stringify(overrides.metadata || { paymentMode: 'pay_at_restaurant' }),
      ]
    );
    return o.id;
  }

  async function createPosOrderAs(userId, body = {}) {
    return request(staffApp(userId))
      .post(`/api/restaurants/${F.restaurantId}/pos/orders`)
      .send({
        orderSource: 'counter',
        fulfillmentType: 'pickup',
        shiftId: F.ownerShiftId,
        items: [{ menuItemId: F.itemId, quantity: 1 }],
        ...body,
      });
  }

  beforeAll(async () => {
    const owner = await newUser('owner');
    const manager = await newUser('manager');
    const employee = await newUser('employee');
    const rep = await newUser('rep');

    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, `POS Integrity ${crypto.randomUUID().slice(0, 8)}`]
    );
    const { rows: [biz2] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, `POS Integrity Fresh ${crypto.randomUUID().slice(0, 8)}`]
    );
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants
         (business_id, owner_user_id, display_name, status, accepts_in_store_orders, fulfillment_modes)
       VALUES ($1, $2, $3, 'active', TRUE, $4::text[])
       RETURNING id`,
      [biz.id, owner, 'POS Integrity Diner', ['pickup', 'dine_in']]
    );
    // F-12 fixture: a restaurant whose onboarding persisted no modes.
    const { rows: [rest2] } = await pool.query(
      `INSERT INTO food_restaurants
         (business_id, owner_user_id, display_name, status, accepts_in_store_orders, fulfillment_modes)
       VALUES ($1, $2, $3, 'active', TRUE, '{}'::text[])
       RETURNING id`,
      [biz2.id, owner, 'POS Integrity Fresh Diner']
    );
    // D-2201: a new first location is born paused; these fixtures model operating stores.
    await launchFixtureStores(pool, rest.id);
    await launchFixtureStores(pool, rest2.id);
    for (const [memberId, role] of [[manager, 'manager'], [employee, 'employee'], [rep, 'representative']]) {
      const { rows: [memberUser] } = await pool.query(
        'SELECT email FROM users WHERE id = $1',
        [memberId]
      );
      await pool.query(
        `INSERT INTO business_members (business_id, owner_id, member_id, invite_email, role, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [biz.id, owner, memberId, memberUser.email, role]
      );
    }
    const { rows: [item] } = await pool.query(
      `INSERT INTO food_menu_items (restaurant_id, name, price_cents)
       VALUES ($1, 'Integrity Burger', 1000) RETURNING id`,
      [rest.id]
    );
    const { rows: [item2] } = await pool.query(
      `INSERT INTO food_menu_items (restaurant_id, name, price_cents)
       VALUES ($1, 'Fresh Fries', 500) RETURNING id`,
      [rest2.id]
    );
    async function openShift(restaurantId, userId) {
      const { rows: [s] } = await pool.query(
        `INSERT INTO restaurant_pos_shifts (restaurant_id, staff_user_id, status)
         VALUES ($1, $2, 'open') RETURNING id`,
        [restaurantId, userId]
      );
      return s.id;
    }
    F = {
      owner, manager, employee, rep,
      businessId: biz.id, business2Id: biz2.id,
      restaurantId: rest.id, restaurant2Id: rest2.id,
      itemId: Number(item.id), item2Id: Number(item2.id),
      ownerShiftId: await openShift(rest.id, owner),
      managerShiftId: await openShift(rest.id, manager),
      employeeShiftId: await openShift(rest.id, employee),
      repShiftId: await openShift(rest.id, rep),
      ownerShift2Id: await openShift(rest2.id, owner),
    };
    F.locationId = (await pool.query(
      'SELECT id FROM restaurant_locations WHERE restaurant_id=$1 AND is_primary=TRUE', [rest.id]
    )).rows[0].id;
  });

  describe('F-04 checkout replay', () => {
    test('a retried create with the same client_order_id returns the original order', async () => {
      const clientOrderId = `checkout-${crypto.randomUUID()}`;
      const first = await createPosOrderAs(F.owner, { clientOrderId });
      expect(first.status).toBe(201);
      const orderId = first.body.order.id;

      const retry = await createPosOrderAs(F.owner, { clientOrderId });
      expect(retry.status).toBe(200);
      expect(retry.body.replayed).toBe(true);
      expect(retry.body.order.id).toBe(orderId);

      const { rows: [count] } = await pool.query(
        'SELECT COUNT(*)::int AS n FROM food_orders WHERE restaurant_id = $1 AND client_order_id = $2',
        [F.restaurantId, clientOrderId]
      );
      expect(count.n).toBe(1);
      // Printer/broadcast side effects fired once: the creation receipt
      // audit exists exactly once for the order.
      const { rows: [events] } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM restaurant_pos_receipt_events
          WHERE food_order_id = $1 AND event_type = 'order_created'`,
        [orderId]
      );
      expect(events.n).toBe(1);
    });

    test('a different client_order_id creates a new order; no id keeps legacy behavior', async () => {
      const a = await createPosOrderAs(F.owner, { clientOrderId: `checkout-${crypto.randomUUID()}` });
      const b = await createPosOrderAs(F.owner, { clientOrderId: `checkout-${crypto.randomUUID()}` });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(a.body.order.id).not.toBe(b.body.order.id);

      const c = await createPosOrderAs(F.owner, {});
      const d = await createPosOrderAs(F.owner, {});
      expect(c.status).toBe(201);
      expect(d.status).toBe(201);
      expect(c.body.order.id).not.toBe(d.body.order.id);
    });
  });

  describe('F-12 / F-13 order creation details', () => {
    test('empty fulfillment_modes falls back to the default set (first dine-in works)', async () => {
      const res = await request(staffApp(F.owner))
        .post(`/api/restaurants/${F.restaurant2Id}/pos/orders`)
        .send({
          orderSource: 'counter',
          fulfillmentType: 'dine_in',
          shiftId: F.ownerShift2Id,
          items: [{ menuItemId: F.item2Id, quantity: 1 }],
        });
      expect(res.status).toBe(201);
      expect(res.body.order.fulfillment_type).toBe('dine_in');
    });

    test('explicit modes still reject an unlisted mode', async () => {
      const res = await createPosOrderAs(F.owner, { fulfillmentType: 'kiosk' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('fulfillment_mode_unavailable');
    });

    test('table_name sent by the web POS lands in table_label', async () => {
      const res = await createPosOrderAs(F.owner, {
        fulfillmentType: 'dine_in',
        table_name: 'Patio 4',
      });
      expect(res.status).toBe(201);
      expect(res.body.order.table_label).toBe('Patio 4');
    });
  });

  test('CT41/42 approval note replay and revocation preserve original history',async()=>{
    const {rows:[cart]}=await pool.query("INSERT INTO shopping_carts(helper_id,name,currency) VALUES($1,'Synthetic cart','USD') RETURNING id,name,description,currency",[F.owner]);
    const {rows:[product]}=await pool.query("INSERT INTO marketplace_products(name,price_cents,currency,is_active,is_available) VALUES('Synthetic bolt',100,'USD',TRUE,TRUE) RETURNING id,name",[ ]);
    const {rows:[line]}=await pool.query("INSERT INTO shopping_cart_items(cart_id,product_id,quantity,unit_price_cents) VALUES($1,$2,1,100) RETURNING *",[cart.id,product.id]);
    const {rows:[share]}=await pool.query("INSERT INTO shared_carts(cart_id,share_token,shared_by,customer_id) VALUES($1,$2,$3,$4) RETURNING id",[cart.id,crypto.randomBytes(24).toString('hex'),F.owner,F.employee]);
    const rev=cartApprovalRevision(buildCartApprovalSnapshot(cart,[{...line,product_name:product.name,is_active:true,is_available:true}]),share.id,F.employee);
    const path=`/api/shared/by-id/${share.id}`;
    const customer=staffApp(F.employee);
    const first=await request(customer).post(path+'/approve').send({reviewRevision:rev,notes:'Original note'});
    expect(first.status).toBe(200);
    const same=await request(customer).post(path+'/approve').send({reviewRevision:rev,notes:'Original note'});
    expect(same.status).toBe(200);expect(same.body.replayed).toBe(true);
    const changed=await request(customer).post(path+'/approve').send({reviewRevision:rev,notes:'Changed note'});
    expect(changed.status).toBe(409);expect(changed.body.code).toBe('shared_cart_approval_note_conflict');
    expect((await request(staffApp(F.owner)).delete('/api/shared/'+share.id)).status).toBe(200);
    expect((await request(customer).get(path)).status).toBe(404);
    expect((await request(customer).post(path+'/approve').send({reviewRevision:rev,notes:'Original note'})).status).toBe(404);
    const {rows}=await pool.query('SELECT customer_notes,review_revision FROM cart_approvals WHERE shared_cart_id=$1',[share.id]);
    expect(rows).toEqual([{customer_notes:'Original note',review_revision:rev}]);
    expect((await pool.query("SELECT COUNT(*)::int AS n FROM shared_cart_views WHERE shared_cart_id=$1 AND action='approve'",[share.id])).rows[0].n).toBe(1);
  });

  test('RH51 empty and seated table detail includes ordered open tickets and totals',async()=>{
    const {rows:[table]}=await pool.query("INSERT INTO restaurant_tables(restaurant_id,location_id,name,capacity) VALUES($1,$2,'Test table',6) RETURNING id",[F.restaurantId,F.locationId]);
    const path=`/api/restaurants/${F.restaurantId}/tables/${table.id}`;
    const owner=staffApp(F.owner);
    const empty=await request(owner).get(path);expect(empty.status).toBe(200);expect(empty.body.tickets).toEqual([]);
    await pool.query("INSERT INTO restaurant_table_seatings(restaurant_id,table_id,party_size) VALUES($1,$2,4)",[F.restaurantId,table.id]);
    for(const cents of [500,700]){
      await pool.query("INSERT INTO food_orders(restaurant_id,business_id,location_id,table_id,covers,queue_number,order_source,fulfillment_type,status,payment_status,subtotal_cents,total_cents) VALUES($1,$2,$3,$4,2,$5,'counter','dine_in','received','unpaid',$6,$6)",[F.restaurantId,F.businessId,F.locationId,table.id,queue++,cents]);
    }
    const detail=await request(owner).get(path);expect(detail.status).toBe(200);expect(detail.body.seatings).toHaveLength(1);
    expect(detail.body.tickets.map(t=>t.total_cents)).toEqual([500,700]);
    expect(detail.body.totals).toMatchObject({open_ticket_count:2,total_cents:1200,covers:4});
  });

  test('RO61 acknowledgement and resolution persist without resolver on acknowledgement',async()=>{
    const ctx={restaurantId:Number(F.restaurantId),restaurant:{id:F.restaurantId,business_id:F.businessId,effective_role:'owner'},userId:F.owner,role:'owner',scope:{mode:'all'}};
    const {rows:[notice]}=await pool.query("INSERT INTO restaurant_stock_notices(restaurant_id,location_id,kind) VALUES($1,$2,'low_stock') RETURNING id",[F.restaurantId,F.locationId]);
    const ack=await stock.updateStockNotice(ctx,notice.id,{status:'acknowledged'});
    expect(ack).toMatchObject({status:'acknowledged',resolved_by:null,resolved_at:null});
    const resolved=await stock.updateStockNotice(ctx,notice.id,{status:'resolved',resolution:'Restocked'});
    expect(resolved).toMatchObject({status:'resolved',resolved_by:F.owner,resolution:'Restocked'});expect(resolved.resolved_at).not.toBeNull();
    expect((await stock.stockNotices(ctx)).notices.find(n=>n.id===notice.id)).toMatchObject({status:'resolved',resolved_by:F.owner});
  });

  test('RO62 claimed printer outcomes persist, second claimant and late ack fail',async()=>{
    const addDevice=async()=> (await pool.query("INSERT INTO restaurant_app_devices(restaurant_id,location_id,app_key,device_name,status) VALUES($1,$2,'kitchen','Synthetic fixture','paired') RETURNING *",[F.restaurantId,F.locationId])).rows[0];
    const a=await addDevice(),b=await addDevice();
    const call=async(device,job,status,errorMessage)=> {
      const app=express();app.use(express.json());app.use((req,_res,next)=>{req.restaurantDevice=device;next();});
      app.patch('/:restaurantId/:jobId',appFlow.updatePrinterJob);app.use(errorHandler);
      return request(app).patch(`/${F.restaurantId}/${job}`).send({status,errorMessage});
    };
    for(const status of ['printed','failed']){
      const {rows:[job]}=await pool.query("INSERT INTO restaurant_printer_jobs(restaurant_id,location_id,status,claimed_by_device_id) VALUES($1,$2,'sent',$3) RETURNING id",[F.restaurantId,F.locationId,a.id]);
      expect((await call(b,job.id,status)).status).toBe(409);
      const done=await call(a,job.id,status,status==='failed'?'Synthetic printer error':undefined);
      expect(done.status).toBe(200);
      expect(done.body.job.status).toBe(status);
      if(status==='printed')expect(done.body.job.printed_at).not.toBeNull();
      else expect(done.body.job).toMatchObject({printed_at:null,error_message:'Synthetic printer error'});
      expect((await call(a,job.id,status)).status).toBe(409);
    }
  });

  test('PO5 concurrent closed-drawer corrections consume one overage, never change closeout or fire kitchen', async () => {
    const {rows:[store]}=await pool.query('SELECT id FROM restaurant_locations WHERE restaurant_id=$1 ORDER BY id LIMIT 1',[F.restaurantId]);
    const closeMetadata={currencyCode:'USD',closingCashCents:2000,expectedCashCents:1000,cashOverShortCents:1000};
    const {rows:[shift]}=await pool.query(
      `INSERT INTO restaurant_pos_shifts(restaurant_id,staff_user_id,location_id,status,opening_cash_cents,closing_cash_cents,opened_at,closed_at,metadata)
       VALUES($1,$2,$3,'closed',1000,2000,NOW()-interval '2 hours',NOW()-interval '1 hour',$4::jsonb) RETURNING *`,
      [F.restaurantId,F.employee,store.id,JSON.stringify(closeMetadata)]);
    const create=async()=>{
      const key=crypto.randomUUID();
      const meta={pos:true,shiftId:shift.id,posCreatedByUserId:F.employee,restaurantPaymentMode:'pay_at_restaurant',kitchenFireMode:'on_pay'};
      const {rows:[order]}=await pool.query(
        `INSERT INTO food_orders(restaurant_id,business_id,status,payment_status,fulfillment_type,order_source,
          subtotal_cents,total_cents,currency_code,queue_number,metadata,location_id,client_order_id,created_at,pos_ticket_state)
         VALUES($1,$2,'received','unpaid','pickup','counter',700,700,'USD',$3,$4::jsonb,$5,$6,NOW()-interval '90 minutes','open') RETURNING id`,
        [F.restaurantId,F.businessId,queue++,JSON.stringify(meta),store.id,key]);
      return {orderId:String(order.id),shiftId:String(shift.id),clientOrderId:key,paymentKey:'pos-payment:'+key,
        originalActorId:F.employee,amountCents:700,currencyCode:'USD',confirmedTender:true};
    };
    const a=await create(),b=await create();
    const root=`/api/restaurants/${F.restaurantId}/pos/sync/cash-corrections`;
    expect((await request(staffApp(F.employee)).post(root+'/preview').send(a)).status).toBe(403);
    const manager=staffApp(F.owner);
    const otherRoot=`/api/restaurants/${F.restaurant2Id}/pos/sync/cash-corrections`;
    expect((await request(manager).post(otherRoot+'/preview').send(a)).status).toBe(409);
    expect((await request(staffApp(F.employee)).get(root)).status).toBe(403);
    expect((await request(manager).post(root+'/preview').send({...a,clientOrderId:b.clientOrderId,paymentKey:b.paymentKey})).status).toBe(409);
    expect((await request(staffApp(F.employee)).post(root+'/hold').send(a)).status).toBe(403);
    expect((await request(manager).post(otherRoot+'/hold').send(a)).status).toBe(409);
    const held=await request(manager).post(root+'/hold').send(a);
    expect(held.status).toBe(200);expect(held.body.hold).toMatchObject({held:true,orderId:a.orderId,managerId:F.owner});
    expect((await pool.query('SELECT payment_status FROM food_orders WHERE id=$1',[a.orderId])).rows[0].payment_status).toBe('unpaid');
    const previewA=await request(manager).post(root+'/preview').send(a);
    const previewB=await request(manager).post(root+'/preview').send(b);
    expect(previewA.status).toBe(200);expect(previewB.status).toBe(200);
    expect(previewA.body.review.remainingOverageCents).toBe(1000);
    const confirm=sale=>({...sale,countReviewed:true,cashTenderVerified:true,reasonCode:'verified_closed_drawer_cash_overage',
      countedCents:2000,expectedCents:1000,overageCents:1000,priorCorrectionsCents:0});
    expect((await request(staffApp(F.employee)).post(root).send(confirm(a))).status).toBe(403);
    expect((await request(manager).post(otherRoot).send(confirm(a))).status).toBe(409);
    const outcomes=await Promise.all([request(manager).post(root).send(confirm(a)),request(manager).post(root).send(confirm(b))]);
    expect(outcomes.map(r=>r.status).sort()).toEqual([201,409]);
    const winner=outcomes[0].status===201?a:b;
    const result=outcomes.find(r=>r.status===201).body.correction;
    const retry=await request(manager).post(root).send(confirm(winner));
    expect(retry.status).toBe(200);expect(retry.body.replayed).toBe(true);
    expect(retry.body.correction.correctionId).toBe(result.correctionId);
    const identical=await Promise.all([request(manager).post(root).send(confirm(winner)),request(manager).post(root).send(confirm(winner))]);
    expect(identical.map(r=>r.status)).toEqual([200,200]);
    expect(identical.every(r=>r.body.correction.correctionId===result.correctionId)).toBe(true);
    expect((await request(manager).post(root).send({...confirm(winner),amountCents:701})).status).toBe(409);
    const {rows:[after]}=await pool.query('SELECT * FROM restaurant_pos_shifts WHERE id=$1',[shift.id]);
    expect(after.metadata).toEqual(shift.metadata);expect(after.closing_cash_cents).toBe(shift.closing_cash_cents);
    const {rows:[paid]}=await pool.query('SELECT payment_status,kitchen_ticket_fired_at FROM food_orders WHERE id=$1',[winner.orderId]);
    expect(paid.payment_status).toBe('paid');expect(paid.kitchen_ticket_fired_at).toBeNull();
    const {rows}=await pool.query('SELECT shift_id,payment_type,status,amount_cents FROM restaurant_pos_payments WHERE food_order_id=$1',[winner.orderId]);
    expect(rows).toEqual([{shift_id:null,payment_type:'cash',status:'recorded',amount_cents:700}]);
    const normalReplay=await request(manager).post(`/api/restaurants/${F.restaurantId}/pos/orders/${winner.orderId}/payments`).send({
      paymentType:'cash',amountCents:700,shiftId:shift.id,idempotencyKey:winner.paymentKey
    });
    expect(normalReplay.status).toBe(200);expect(normalReplay.body.replayed).toBe(true);
    const {rows:[stillPaid]}=await pool.query('SELECT kitchen_ticket_fired_at FROM food_orders WHERE id=$1',[winner.orderId]);
    expect(stillPaid.kitchen_ticket_fired_at).toBeNull();
    const report=await request(manager).get(root);expect(report.status).toBe(200);
    expect(report.body.corrections.find(c=>c.correctionId===result.correctionId)).toMatchObject({shiftId:String(shift.id),amountCents:700});
    const shiftReport=await request(manager).get(`/api/restaurants/${F.restaurantId}/pos/shifts`);
    expect(shiftReport.status).toBe(200);
    expect(shiftReport.body.shifts.find(s=>String(s.id)===String(shift.id))).toMatchObject({
      payments_cents:0,late_cash_correction_cents:700,late_cash_correction_count:1
    });
    expect((await request(manager).get(otherRoot)).body.corrections).toEqual([]);
    await expect(pool.query('UPDATE restaurant_pos_late_cash_corrections SET amount_cents=1 WHERE id=$1',[result.correctionId])).rejects.toMatchObject({code:'23514'});
    await expect(pool.query('DELETE FROM restaurant_pos_late_cash_corrections WHERE id=$1',[result.correctionId])).rejects.toMatchObject({code:'23514'});
  });

  describe('F-03 cashier tender inside own drawer shift', () => {
    async function unpaidOrder() {
      const res = await createPosOrderAs(F.owner, {});
      expect(res.status).toBe(201);
      return res.body.order;
    }

    test('employee with pos.use records a cash payment in their own shift', async () => {
      const order = await unpaidOrder();
      const res = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${order.id}/payments`)
        .send({ paymentType: 'cash', amountCents: order.total_cents, shiftId: F.employeeShiftId });
      expect(res.status).toBe(201);
      expect(res.body.order.payment_status).toBe('paid');
    });

    test('employee payment without a shift is refused', async () => {
      const order = await unpaidOrder();
      const res = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${order.id}/payments`)
        .send({ paymentType: 'cash', amountCents: order.total_cents });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('open_pos_shift_required');
    });

    test('employee payment against another staff member shift is refused', async () => {
      const order = await unpaidOrder();
      const res = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${order.id}/payments`)
        .send({ paymentType: 'cash', amountCents: order.total_cents, shiftId: F.managerShiftId });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('pos_shift_not_owned');
    });

    test('a member without pos.use cannot tender, even in their own shift', async () => {
      const order = await unpaidOrder();
      const res = await request(staffApp(F.rep))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${order.id}/payments`)
        .send({ paymentType: 'cash', amountCents: order.total_cents, shiftId: F.repShiftId });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('forbidden');
    });

    test('refunds stay manager-only; the manager refund succeeds', async () => {
      const order = await unpaidOrder();
      const pay = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${order.id}/payments`)
        .send({ paymentType: 'cash', amountCents: order.total_cents, shiftId: F.employeeShiftId });
      expect(pay.status).toBe(201);

      const denied = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${order.id}/payments`)
        .send({
          paymentType: 'refund',
          amountCents: order.total_cents,
          shiftId: F.employeeShiftId,
          idempotencyKey: `refund-denied-${order.id}`,
        });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('forbidden');

      const refund = await request(staffApp(F.manager))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${order.id}/payments`)
        .send({
          paymentType: 'refund',
          amountCents: order.total_cents,
          shiftId: F.managerShiftId,
          idempotencyKey: `refund-ok-${order.id}`,
        });
      expect(refund.status).toBe(201);
      expect(refund.body.order.payment_status).toBe('refunded');
    });
  });

  describe('F-31 ticket actions and card capture require pos.use', () => {
    test('employee holds and reopens a ticket; a member without pos.use cannot hold', async () => {
      const created = await createPosOrderAs(F.owner, {});
      const orderId = created.body.order.id;

      const denied = await request(staffApp(F.rep))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${orderId}/hold`)
        .send({ reason: 'Waiting' });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('forbidden');

      const held = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${orderId}/hold`)
        .send({ reason: 'Waiting' });
      expect(held.status).toBe(200);
      expect(held.body.order.pos_ticket_state).toBe('held');

      const reopened = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/orders/${orderId}/reopen`)
        .send({});
      expect(reopened.status).toBe(200);
      expect(reopened.body.order.pos_ticket_state).toBe('open');
    });

    test('card capture gate: no pos.use is 403, pos.use reaches the payment lookup', async () => {
      const denied = await request(staffApp(F.rep))
        .post(`/api/restaurants/${F.restaurantId}/pos/payments/999999999/capture`)
        .send({});
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('forbidden');

      const allowed = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/payments/999999999/capture`)
        .send({});
      expect(allowed.status).toBe(404);
      expect(allowed.body.code).toBe('pos_payment_not_found');
    });
  });

  describe('F-17 staff 86 with audit event', () => {
    test('employee can 86 and restore; a member without kitchen/pos permission cannot', async () => {
      const denied = await request(staffApp(F.rep))
        .post(`/api/restaurants/${F.restaurantId}/pos/menu-items/${F.itemId}/sold-out`)
        .send({});
      expect(denied.status).toBe(403);

      const soldOut = await request(staffApp(F.employee))
        .post(`/api/restaurants/${F.restaurantId}/pos/menu-items/${F.itemId}/sold-out`)
        .send({ reason: 'Out of buns' });
      expect(soldOut.status).toBe(200);
      expect(soldOut.body.item.is_available).toBe(false);

      const { rows: [event] } = await pool.query(
        `SELECT * FROM business_audit_log
          WHERE business_id = $1 AND target_id = $2
            AND action = 'restaurant.store_menu.updated'
          ORDER BY id DESC LIMIT 1`,
        [F.businessId, String(F.itemId)]
      );
      expect(event).toBeTruthy();
      expect(String(event.actor_user_id)).toBe(String(F.employee));
      expect(String(event.metadata.location_id)).toBe(String(F.locationId));
      expect(event.after_state.is_available).toBe(false);

      const restored = await request(staffApp(F.employee))
        .patch(`/api/restaurants/${F.restaurantId}/menu-items/${F.itemId}/availability`)
        .send({ isAvailable: true });
      expect(restored.status).toBe(200);
      expect(restored.body.item.is_available).toBe(true);
    });
  });

  describe('F-16 unpaid completion gate', () => {
    test('staff cannot complete an unpaid pay_at_restaurant order', async () => {
      const orderId = await seedOrder();
      const res = await request(staffApp(F.employee))
        .patch(`/api/food/restaurants/${F.restaurantId}/orders/${orderId}/status`)
        .send({ status: 'completed' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('order_unpaid');
      const { rows: [o] } = await pool.query('SELECT status FROM food_orders WHERE id = $1', [orderId]);
      expect(o.status).toBe('ready');
    });

    test('a kitchen display token cannot complete an unpaid order', async () => {
      const orderId = await seedOrder();
      const res = await request(deviceApp(F.restaurantId, F.locationId))
        .patch(`/api/food/restaurants/${F.restaurantId}/orders/${orderId}/status`)
        .send({ status: 'completed' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('order_unpaid');
    });

    test('a manager without a reason cannot complete an unpaid order', async () => {
      const orderId = await seedOrder();
      const res = await request(staffApp(F.manager))
        .patch(`/api/food/restaurants/${F.restaurantId}/orders/${orderId}/status`)
        .send({ status: 'completed' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('order_unpaid');
    });

    test('staff cannot use the override, even with a reason', async () => {
      const orderId = await seedOrder();
      const res = await request(staffApp(F.employee))
        .patch(`/api/food/restaurants/${F.restaurantId}/orders/${orderId}/status`)
        .send({ status: 'completed', complete_unpaid_reason: 'Regular customer, pays Friday' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('order_unpaid');
    });

    test('a manager override with a reason completes and is audit-logged', async () => {
      const orderId = await seedOrder();
      const reason = 'House account guest, billed monthly';
      // The current handoff gate independently requires the generated pickup
      // code. Supply its real fixture value to exercise the unpaid override
      // without bypassing or weakening the code check.
      const { rows: [pickup] } = await pool.query('SELECT pickup_code FROM food_orders WHERE id=$1', [orderId]);
      expect(pickup.pickup_code).toMatch(/^\d{4,6}$/);
      const res = await request(staffApp(F.manager))
        .patch(`/api/food/restaurants/${F.restaurantId}/orders/${orderId}/status`)
        .send({ status: 'completed', complete_unpaid_reason: reason, pickupCode: pickup.pickup_code });
      expect(res.status).toBe(200);
      expect(res.body.order.status).toBe('completed');

      const { rows: [event] } = await pool.query(
        `SELECT * FROM restaurant_kitchen_events
          WHERE food_order_id = $1 AND event_type = 'order_completed'
          ORDER BY id DESC LIMIT 1`,
        [orderId]
      );
      expect(event).toBeTruthy();
      expect(event.reason).toBe(reason);
      expect(event.metadata.completeUnpaidOverride).toBe(true);
      expect(event.metadata.completeUnpaidReason).toBe(reason);
      expect(String(event.created_by)).toBe(String(F.manager));
    });

    test('paid orders complete normally for staff', async () => {
      const orderId = await seedOrder({ paymentStatus: 'paid' });
      const path = `/api/food/restaurants/${F.restaurantId}/orders/${orderId}/status`;
      const denied = await request(staffApp(F.employee)).patch(path).send({ status: 'completed' });
      expect(denied.status).toBe(409);
      expect(denied.body.code).toBe('pickup_code_required');
      const { rows: [pickup] } = await pool.query('SELECT pickup_code FROM food_orders WHERE id=$1', [orderId]);
      expect(pickup.pickup_code).toMatch(/^\d{4,6}$/);
      const res = await request(staffApp(F.employee)).patch(path)
        .send({ status: 'completed', pickupCode: pickup.pickup_code });
      expect(res.status).toBe(200);
      expect(res.body.order.status).toBe('completed');
      const { rows: [completed] } = await pool.query('SELECT pickup_code_verified_at FROM food_orders WHERE id=$1', [orderId]);
      expect(completed.pickup_code_verified_at).not.toBeNull();
    });
  });
});
