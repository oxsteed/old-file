'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
jest.mock('../middleware/auth', () => {
  const real = jest.requireActual('../middleware/auth');
  const identify = (req, _res, next) => { req.user = { id: req.get('x-fixture-user'), role: 'customer', email_verified: true }; next(); };
  return { ...real, authenticate: identify, optionalAuth: identify };
});
const { Pool: MockPool } = require('pg');
const { mockQuery, resetMocks } = require('./setup');
const { linkInvoicePayment } = require('../controllers/businessInvoiceController');
const actualRouter = require('../routes/businesses');
const { parseLegacyAmount, invoiceLinkMinor, exactStoredCreditMinor } = require('../utils/businessInvoiceLinkAmount');

const app = express();
app.use(express.json());
app.use('/api/businesses', actualRouter);
const routeLink = (businessId, invoiceId, userId, paymentType, paymentReference, amount) =>
  request(app).post(`/api/businesses/${businessId}/invoices/${invoiceId}/link-payment`)
    .set('x-fixture-user',userId).send({paymentType,paymentReference,amount});
const tx = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const setup = async query => {
  await query(`
    CREATE TABLE businesses(id bigint,user_id text,business_name text,is_primary bool,tax_rate numeric,is_active bool,deleted_at timestamptz);
    INSERT INTO businesses VALUES(1,'owner1','Fixture One',true,0,true,null),(2,'owner2','Fixture Two',true,0,true,null);
    CREATE TABLE business_members(id bigint,business_id bigint,member_id text,role text,status text,access_valid_until timestamptz);
    INSERT INTO business_members VALUES(1,1,'reader','representative','active',null);
    CREATE TABLE team_roles(id bigint,code text);INSERT INTO team_roles VALUES(1,'representative');
    CREATE TABLE team_permissions(id bigint,code text);INSERT INTO team_permissions VALUES(1,'invoices.view'),(2,'invoices.create');
    CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);INSERT INTO team_role_permissions VALUES(1,1,true);
    CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
    CREATE TABLE food_restaurants(id bigint,business_id bigint);
    CREATE TABLE oxsteed_credit_partners(id bigint,business_id bigint,restaurant_id bigint);
    INSERT INTO oxsteed_credit_partners VALUES(11,1,null),(22,2,null);
    CREATE TABLE oxsteed_credit_accounts(id bigint,partner_id bigint,customer_id text);
    INSERT INTO oxsteed_credit_accounts VALUES(1,11,null),(2,22,null),(3,null,'owner1');
    CREATE TABLE oxsteed_credit_transactions(id uuid,amount_cents bigint,currency_code text,debit_account_id bigint,credit_account_id bigint);
    INSERT INTO oxsteed_credit_transactions VALUES
      ('${tx(1)}',1234,'JPY',1,1),('${tx(2)}',1234,'KWD',2,2),('${tx(3)}',1234,'USD',1,1),
      ('${tx(4)}',1234,'KWD',1,1),('${tx(5)}',0,'USD',1,1),('${tx(6)}',1234,'ZZZ',1,1),
      ('${tx(7)}',1234,'IQD',1,1),('${tx(8)}',1234,'USD',3,3),('${tx(9)}',1234,'USD',1,1);
    CREATE TABLE business_invoices(id bigint,business_id bigint,status text,total numeric(12,2),currency_code text,amount_paid numeric(12,2) DEFAULT 0,paid_at timestamptz);
    INSERT INTO business_invoices(id,business_id,status,total,currency_code) VALUES
      (1,1,'sent',2000,'JPY'),(2,2,'sent',20,'KWD'),(3,1,'sent',100,'USD'),
      (4,1,'sent',4,'ZZZ'),(5,1,'sent',20.50,'JPY'),(6,1,'sent',100,'JPY'),
      (7,1,'sent',10,'USD'),(8,1,'sent',10,'USD'),(9,1,'cancelled',100,'USD'),
      (10,1,'sent',100,'USD'),(11,1,'sent',100,'USD'),(12,1,'sent',100,'IQD'),
      (13,1,'sent',100,'USD'),(14,1,'sent',100,'USD'),(15,1,'sent',100,'JPY');
    UPDATE business_invoices SET amount_paid=1.01 WHERE id=15;
    CREATE TABLE business_invoice_payment_links(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invoice_id bigint,business_id bigint,payment_type text,payment_reference text,
      amount numeric(12,2) NOT NULL CHECK(amount>0),currency_code text,linked_by text,created_at timestamptz DEFAULT now(),
      UNIQUE(invoice_id,payment_type,payment_reference));
    INSERT INTO business_invoice_payment_links(invoice_id,business_id,payment_type,payment_reference,amount,currency_code,linked_by) VALUES
      (6,1,'manual_reference','fractional-legacy-jpy',1.01,'JPY','owner1'),
      (7,1,'manual_reference','existing-partial-1',4.00,'USD','owner1'),
      (7,1,'stripe_payment_intent','pi_fixture2',3.00,'USD','owner1'),
      (13,1,'manual_reference','mixed-historic',2.00,'KWD','owner1'),
      (14,2,'manual_reference','other-tenant-historic',2.00,'USD','owner2');
  `);
};
const link = async (businessId, invoiceId, userId, paymentType, paymentReference, amount) => {
  const res = {status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
  await linkInvoicePayment({params:{id:businessId,invoiceId},user:{id:userId},body:{paymentType,paymentReference,amount}},res);
  return {status:res.status.mock.calls[0]?.[0],body:res.json.mock.calls[0]?.[0]};
};
const credit = (businessId,invoiceId,userId,n,amount) => link(businessId,invoiceId,userId,'credit_transaction',tx(n),amount);
const manual = (businessId,invoiceId,userId,ref,amount) => link(businessId,invoiceId,userId,'manual_reference',ref,amount);

test('exact legacy two-place scale and authoritative minor-unit conversion; no rounding or unsafe integer',()=>{
  expect(invoiceLinkMinor(parseLegacyAmount('100'),'JPY')).toBe(100n);
  expect(invoiceLinkMinor(parseLegacyAmount('1.23'),'KWD')).toBe(1230n);
  expect(invoiceLinkMinor(parseLegacyAmount('1.23'),'IQD')).toBe(1230n);
  expect(invoiceLinkMinor(parseLegacyAmount('0.29'),'USD')).toBe(29n);
  expect(invoiceLinkMinor(parseLegacyAmount('1.01'),'JPY')).toBeNull();
  expect(invoiceLinkMinor(parseLegacyAmount('1.00'),'ZZZ')).toBeNull();
  expect(parseLegacyAmount('1.234')).toBeNull();
  expect(parseLegacyAmount(1.234)).toBeNull();
  expect(parseLegacyAmount('12oops')).toBeNull();
  expect(parseLegacyAmount('10000000000.00')).toBeNull();
  expect(invoiceLinkMinor(parseLegacyAmount('9999999999.99'),'KWD')).toBe(9999999999990n);
  expect(exactStoredCreditMinor('9223372036854775807')).toBe(9223372036854775807n);
  expect(exactStoredCreditMinor('9223372036854775808')).toBeNull();
  expect(exactStoredCreditMinor(9007199254740992)).toBeNull();
  expect(exactStoredCreditMinor('0')).toBeNull();
});

const runCases = async query => {
  // Reproduction flipped: valid JPY now accepted; KWD oversized denied.
  expect((await credit(1,1,'owner1',1,100)).status).toBe(201);
  expect((await credit(1,1,'owner1',1,1250)).body.code).toBe('business_invoice_payment_amount_mismatch');
  expect((await credit(1,1,'owner1',1,100.01)).body.code).toBe('business_invoice_payment_precision_invalid');
  expect((await credit(2,2,'owner2',2,10)).body.code).toBe('business_invoice_payment_amount_mismatch');
  expect((await credit(2,2,'owner2',2,1.234)).body.code).toBe('business_invoice_payment_precision_invalid');
  expect((await credit(2,2,'owner2',2,'1.24')).body.code).toBe('business_invoice_payment_amount_mismatch');
  const kwd = await credit(2,2,'owner2',2,'1.23');
  expect(kwd.status).toBe(201);expect(kwd.body.payment.amount).toBe(1.23);
  expect((await credit(1,3,'owner1',3,12.34)).status).toBe(201);
  expect((await credit(1,3,'owner1',3,12.35)).body.code).toBe('business_invoice_payment_amount_mismatch');
  expect((await credit(1,3,'owner1',3,'1')).body.code).toBe('business_invoice_payment_already_linked');
  expect((await credit(1,3,'owner1',4,1)).body.code).toBe('business_invoice_payment_currency_mismatch');
  expect((await credit(1,3,'owner1',5,1)).body.code).toBe('business_invoice_payment_amount_mismatch');
  expect((await credit(1,3,'owner1',6,1)).body.code).toBe('business_invoice_payment_currency_mismatch');
  expect((await credit(1,3,'owner1',2,1)).status).toBe(404);
  expect((await credit(1,3,'owner2',3,1)).status).toBe(404);
  expect((await credit(1,3,'reader',3,1)).status).toBe(404);
  expect((await credit(1,4,'owner1',6,1)).body.code).toBe('business_invoice_payment_precision_unavailable');
  expect((await manual(1,5,'owner1','invalid-legacy-total',1)).body.code).toBe('business_invoice_payment_precision_unavailable');
  expect((await manual(1,15,'owner1','invalid-stored-paid-jpy',1)).body.code).toBe('business_invoice_payment_precision_unavailable');
  expect((await manual(1,6,'owner1','invalid-existing-jpy',1)).body.code).toBe('business_invoice_payment_precision_unavailable');
  expect((await credit(1,7,'owner1',9,3)).status).toBe(201);
  expect((await manual(1,7,'owner1','overflow-partials',0.01)).body.code).toBe('business_invoice_payment_over_total');
  expect((await manual(1,9,'owner1','cancelled',1)).status).toBe(409);
  // Both party paths are still allowed: tx(8) belongs to the owner's wallet.
  expect((await credit(1,10,'owner1',8,'1.00')).status).toBe(201);
  expect((await link(1,10,'owner1','stripe_payment_intent','not-an-intent',1)).status).toBe(400);
  expect((await link(1,10,'owner1','stripe_payment_intent','pi_fixture3','2.00')).status).toBe(201);
  expect((await credit(1,12,'owner1',7,'1.23')).status).toBe(201);
  expect((await manual(1,13,'owner1','mixed-old',1)).body.code).toBe('business_invoice_payment_precision_unavailable');
  expect((await manual(1,14,'owner1','cross-tenant-old',1)).body.code).toBe('business_invoice_payment_precision_unavailable');
  // This route remains a bookkeeping assertion; separate invoice references
  // may reuse a transaction under existing policy. Do not imply global allocation.
  expect((await credit(1,11,'owner1',3,1)).status).toBe(201);
  const {rows: invoices} = await query('SELECT id,amount_paid,paid_at FROM business_invoices ORDER BY id');
  expect(invoices.every(i=>Number(i.amount_paid)===(Number(i.id)===15?1.01:0) && i.paid_at===null)).toBe(true);
  const {rows: links} = await query('SELECT amount,currency_code FROM business_invoice_payment_links WHERE invoice_id=2');
  expect(links).toEqual([{amount:'1.23',currency_code:'KWD'}]);
};

const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual PostgreSQL writer policy with exact currency, partial links and rollback',async()=>{
  const {PGlite}=require(modulePath),db=new PGlite();
  try{
    await setup(q=>db.exec(q));
    resetMocks();
    mockQuery.mockImplementation((q,p)=>db.query(q,p));
    await runCases((q,p)=>db.query(q,p));
    // Real mounted route + business/permission middleware with synthetic authentication.
    expect((await routeLink(1,11,'reader','manual_reference','reader-denied',1)).status).toBe(403);
    expect((await routeLink(1,11,'owner2','manual_reference','tenant-denied',1)).status).toBe(404);
    expect((await routeLink(1,11,'owner1','manual_reference','route-validated',1)).status).toBe(201);
  } finally { await db.close(); }
},30000);

const socket = process.env.BUSINESS_HUB_LINK_TEST_SOCKET;
const port = Number(process.env.BUSINESS_HUB_LINK_TEST_PORT);
(socket ? test : test.skip)('native isolated PostgreSQL 16: real two-connection invoice lock and injected rollback',async()=>{
  const actualSocket = fs.realpathSync(socket);
  if (!/^\/(?:private\/)?tmp\/ox-bh-link\.[A-Za-z0-9]+\/socket$/.test(actualSocket)
      || !fs.existsSync(path.join(path.dirname(actualSocket),'synthetic-only'))
      || !Number.isSafeInteger(port) || port<1024 || port>65535) throw new Error('Refusing non-isolated native fixture');
  const {Pool}=jest.requireActual('pg');
  const local = new Pool({host:actualSocket,port,database:'business_hub_link_test',user:'fixture',max:6,connectionTimeoutMillis:3000});
  try {
    const {rows:[env]} = await local.query("SELECT current_database() AS db, inet_server_addr() AS addr, current_setting('server_version_num')::int AS version");
    expect(env).toMatchObject({db:'business_hub_link_test',addr:null});expect(env.version).toBeGreaterThanOrEqual(160000);expect(env.version).toBeLessThan(170000);
    await setup(q=>local.query(q));
    resetMocks();
    mockQuery.mockImplementation((q,p)=>local.query(q,p));
    MockPool.mockConnect.mockImplementation(()=>local.connect());
    await runCases((q,p)=>local.query(q,p));
    const [a,b] = await Promise.all([routeLink(1,8,'owner1','manual_reference','concurrent-a',6),routeLink(1,8,'owner1','manual_reference','concurrent-b',6)]);
    expect([a.status,b.status].sort()).toEqual([201,409]);
    expect((a.status===409?a:b).body.code).toBe('business_invoice_payment_over_total');
    const {rows:[total]}=await local.query('SELECT COUNT(*) AS count,SUM(amount) AS amount FROM business_invoice_payment_links WHERE invoice_id=8');
    expect(total).toEqual({count:'1',amount:'6.00'});
    await local.query(`CREATE FUNCTION fixture_fail_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.payment_reference='rollback-probe' THEN RAISE EXCEPTION 'synthetic failure'; END IF;
      RETURN NEW; END $$;
      CREATE TRIGGER fixture_fail_insert BEFORE INSERT ON business_invoice_payment_links FOR EACH ROW EXECUTE FUNCTION fixture_fail_insert();`);
    expect((await manual(1,8,'owner1','rollback-probe',2)).status).toBe(500);
    expect((await local.query("SELECT COUNT(*) AS count FROM business_invoice_payment_links WHERE payment_reference='rollback-probe'")).rows[0].count).toBe('0');
    expect((await manual(1,8,'owner1','after-rollback',4)).status).toBe(201);
    expect((await local.query('SELECT SUM(amount) AS amount FROM business_invoice_payment_links WHERE invoice_id=8')).rows[0].amount).toBe('10.00');
  } finally {
    MockPool.mockConnect.mockResolvedValue({query:mockQuery,release:MockPool.mockRelease});
    await local.end();
  }
},30000);
