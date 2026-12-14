'use strict';
/**
 * G5 slice S4 items 13/16: BO-B5/B6/B10/B12/B15/B16/B17(server leg)/B18,
 * BOR-B4 residual caps. DB-backed; skipped without ACCESS_TEST_DATABASE_URL.
 */
const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const parsed = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || !/^\/credit_statement_test$/.test(parsed.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
jest.unmock('pg'); jest.unmock('../db'); jest.unmock('../utils/transaction');
const crypto = require('crypto');
const pool = require('../db');
const finance = require('../services/businessOwner/financeService');
const performance = require('../services/businessOwner/performanceService');
const policies = require('../services/businessOwner/policyService');
const describeDb = raw ? describe : describe.skip;

const owner = crypto.randomUUID();
let bizId, serviceId;

describeDb('G5 S4 finance honesty', () => {
  beforeAll(async () => {
    await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,$2,'x','S4','Owner','customer',TRUE,TRUE)", [owner, `g5s4-${owner}@example.invalid`]);
    ({ rows: [{ id: bizId }] } = await pool.query(
      "INSERT INTO businesses(user_id,business_name,business_kind,is_active,currency_code) VALUES($1,'S4 Co','service',TRUE,'EUR') RETURNING id", [owner]));
    ({ rows: [{ id: serviceId }] } = await pool.query(
      "INSERT INTO business_services(business_id,name,base_price_cents,duration_minutes,is_active) VALUES($1,'Clean',10000,60,TRUE) RETURNING id", [bizId]));
  });
  afterAll(async () => {
    await pool.query('DELETE FROM business_audit_log WHERE business_id=$1', [bizId]);
    await pool.query('DELETE FROM businesses WHERE id=$1', [bizId]);
    await pool.end();
  });

  const invoice = (n, status, total, paid, currency, extra = '') => pool.query(
    `INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,status,total,amount_paid,issue_date,due_date,currency_code ${extra ? ',stripe_payment_intent_id,paid_at' : ''})
     VALUES($1,$2,$3,'C',$4,$5,$6,CURRENT_DATE,CURRENT_DATE+5,$7 ${extra ? `,'pi_s4_${n}',NOW()` : ''}) RETURNING id`,
    [owner, bizId, n, status, total, paid, currency]);

  test('BO-B10: invoice overview groups by currency, no mixed sum', async () => {
    await invoice(`S4-${bizId}-eur`, 'sent', 100, 0, 'EUR');
    await invoice(`S4-${bizId}-usd`, 'sent', 200, 50, 'USD');
    const r = await finance.invoiceOverview(bizId);
    expect(r.mixed_currency).toBe(true);
    expect(r.totals.outstanding_cents).toBeNull();
    const by = Object.fromEntries(r.by_currency.map((c) => [c.currency_code, c.totals]));
    expect(Number(by.EUR.outstanding_cents)).toBe(10000);
    expect(Number(by.USD.outstanding_cents)).toBe(15000);
    expect(r.totals.open_count).toBe(2);
  });

  test('BO-B6/B12: cash and legacy paid appointments are reconciliation items, labeled', async () => {
    const appt = (method, paidAt, cents) => pool.query(
      `INSERT INTO business_appointments(business_id,service_id,customer_name,start_time,end_time,status,payment_status,base_price_cents,final_price_cents,payment_method,paid_at)
       VALUES($1,$2,'Cash Cust',NOW()-INTERVAL '1 day',NOW(), 'completed','paid',$3,$3,$4,$5) RETURNING id`,
      [bizId, serviceId, cents, method, paidAt]);
    const cash = (await appt('cash', new Date(), 8000)).rows[0].id;
    const legacy = (await appt(null, null, 5000)).rows[0].id;
    await invoice(`S4-${bizId}-stripe`, 'paid', 300, 300, 'USD', 'stripe');
    const r = await finance.reconciliation(bizId);
    const byId = Object.fromEntries(r.unmatched.map((u) => [u.source_id, u]));
    expect(byId[cash]).toMatchObject({ source: 'appointment', payment_method: 'cash', currency_code: 'EUR' });
    expect(byId[cash].paid_at).toBeTruthy();
    expect(byId[legacy]).toMatchObject({ payment_method: 'unknown', paid_at: null });
    // Mixed EUR appointments + USD invoice: no single unmatched sum.
    expect(r.mixed_currency).toBe(true);
    expect(r.unmatched_cents).toBeNull();
    const byCur = Object.fromEntries(r.unmatched_by_currency.map((c) => [c.currency_code, Number(c.cents)]));
    expect(byCur.EUR).toBe(13000);
    expect(byCur.USD).toBe(30000);
    // BOR-B4 residual: creditInvoices cap is reported honestly.
    expect(r.credit_invoices_total).toBe(0);
    expect(r.credit_invoices_truncated).toBe(false);
  });

  test('BO-B10: a deposit cannot match items across currencies', async () => {
    const r = await finance.reconciliation(bizId);
    const items = r.unmatched.map((u) => ({ source: u.source, source_id: u.source_id }));
    await expect(finance.recordDeposit(bizId, owner, {
      amount_cents: 43000, deposited_on: new Date().toISOString().slice(0, 10), items,
    })).rejects.toMatchObject({ code: 'mixed_currency_deposit' });
  });

  test('BOR-B4: decisions report total and truncation', async () => {
    for (let i = 0; i < 3; i += 1) {
      await pool.query(
        "INSERT INTO business_audit_log(business_id,actor_user_id,action,target_type,target_id,after_state) VALUES($1,$2,'business.approval.quote_approved','quote',$3,'{}')",
        [bizId, owner, String(i)]);
    }
    const r = await policies.decisions(bizId);
    expect(r.total).toBe(3);
    expect(r.truncated).toBe(false);
    expect(r.decisions).toHaveLength(3);
  });

  test('BO-B15: utilization excludes members past access_valid_until', async () => {
    const expired = crypto.randomUUID();
    await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,$2,'x','Exp','Member','customer',TRUE,TRUE)", [expired, `g5s4-${expired}@example.invalid`]);
    await pool.query(
      "INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status,access_valid_until) VALUES($1,$2,$3,$4,'employee','active',NOW()-INTERVAL '1 day')",
      [bizId, owner, expired, `g5s4-${expired}@x.invalid`]);
    const u = await performance.utilization(bizId, { period: '30d' });
    expect(u.people.map((p) => p.user_id)).not.toContain(expired);
    await pool.query('DELETE FROM business_members WHERE business_id=$1 AND member_id=$2', [bizId, expired]);
  });

  test('BO-B16: quality rating does not double-count reviews and appointment feedback', async () => {
    await pool.query(
      "INSERT INTO business_reviews(business_id,customer_id,rating,testimonial) VALUES($1,$2,5,'great')", [bizId, owner]);
    await pool.query(
      `INSERT INTO business_appointments(business_id,service_id,customer_name,start_time,end_time,status,payment_status,base_price_cents,final_price_cents,feedback_rating)
       VALUES($1,$2,'Rated',NOW(),NOW()+INTERVAL '1 hour','completed','pending',100,100,1)`, [bizId, serviceId]);
    const q = await performance.qualityTrends(bizId);
    const month = q.months[q.months.length - 1];
    expect(month.avg_rating).toBe(5);
    expect(month.ratings).toBe(1);
    expect(month.feedback_avg_rating).toBe(1);
    expect(month.feedback_ratings).toBe(1);
  });

  test('BO-B18: churn uses cancelled_at, legacy null is unknown-date', async () => {
    const plan = (status, cancelledAt, updatedDaysAgo) => pool.query(
      `INSERT INTO business_recurring_billing(business_id,client_name,description,amount_cents,frequency,next_billing_date,status,cancelled_at,updated_at)
       VALUES($1,'P','d',10000,'monthly',CURRENT_DATE+30,$2,$3,NOW()-make_interval(days=>$4)) RETURNING id`,
      [bizId, status, cancelledAt, updatedDaysAgo]);
    await plan('cancelled', new Date(), 200); // churned now, touched long ago
    await plan('cancelled', new Date(Date.now() - 200 * 864e5), 0); // churned long ago, touched now
    await plan('cancelled', null, 0); // legacy unknown
    const r = await performance.recurringRevenue(bizId);
    expect(r.churned_90d).toBe(1);
    expect(r.churned_unknown_date).toBe(1);
  });

  test('BO-B18 writer: cancelling a plan stamps cancelled_at, reactivating clears it', async () => {
    const recurring = require('../controllers/businessRecurringBillingController');
    const { rows: [plan] } = await pool.query(
      `INSERT INTO business_recurring_billing(business_id,client_name,description,amount_cents,frequency,next_billing_date,status)
       VALUES($1,'W','d',5000,'monthly',CURRENT_DATE+30,'active') RETURNING id`, [bizId]);
    const call = (body) => new Promise((resolve) => {
      const res = { statusCode: 200, body: null };
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (b) => { res.body = b; resolve(res); return res; };
      recurring.updateRecurring({ params: { businessId: bizId, id: plan.id }, body, user: { id: owner } }, res, resolve);
    });
    const cancelled = await call({ status: 'cancelled' });
    expect(cancelled.body.cancelled_at).toBeTruthy();
    const back = await call({ status: 'active' });
    expect(back.body.cancelled_at).toBeNull();
  });

  test('BO-B10: cost revenue breaks down by currency and snapshot refuses mixed', async () => {
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    // Paid USD invoice this month (from reconciliation test) + EUR business.
    await invoice(`S4-${bizId}-eurpaid`, 'paid', 100, 100, 'EUR', 'stripe');
    const c = await performance.costSnapshots(bizId, { month });
    expect(c.live.mixed_currency).toBe(true);
    expect(c.live.revenue_cents).toBeNull();
    const byCur = Object.fromEntries(c.live.revenue_by_currency.map((r) => [r.currency_code, Number(r.revenue_cents)]));
    expect(byCur.USD).toBeGreaterThan(0);
    expect(byCur.EUR).toBeGreaterThan(0);
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const prevMonth = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
    await pool.query(
      `INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,status,total,amount_paid,issue_date,due_date,currency_code,paid_at)
       VALUES($1,$2,$3,'C','paid',10,10,$4::date,$4::date,'USD',$4::date + INTERVAL '1 day')`,
      [owner, bizId, `S4-${bizId}-prevusd`, `${prevMonth}-01`]);
    await pool.query(
      `INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,status,total,amount_paid,issue_date,due_date,currency_code,paid_at)
       VALUES($1,$2,$3,'C','paid',10,10,$4::date,$4::date,'EUR',$4::date + INTERVAL '1 day')`,
      [owner, bizId, `S4-${bizId}-preveur`, `${prevMonth}-01`]);
    await expect(performance.takeSnapshot(bizId, owner, { month: prevMonth }))
      .rejects.toMatchObject({ code: 'mixed_currency_snapshot' });
  });
});
