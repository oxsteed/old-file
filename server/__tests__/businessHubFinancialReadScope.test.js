'use strict';
const {mockQuery, resetMocks} = require('./setup');
const { listBusinessCreditRevenue } = require('../services/oxsteedCreditParticipantService');
const { listBusinessTopups } = require('../services/oxsteedCreditTopupService');
const { listInvoices, getInvoicePayments } = require('../controllers/businessInvoiceController');
const { canReadBusinessFinance, canWriteBusinessFinance } = require('../utils/businessOwnership');

const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual PostgreSQL read aggregates across entire scoped history, exact currency, pagination, finance roles and tenants', async () => {
  const {PGlite} = require(modulePath);
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE businesses(id bigint PRIMARY KEY,user_id text,business_name text,is_primary bool,tax_rate numeric,is_active bool,deleted_at timestamptz);
      INSERT INTO businesses VALUES(1,'owner1','One',true,0,true,null),(2,'owner2','Two',true,0,true,null),(3,'approver','Approver One',true,0,true,null),(4,'approver','Approver Two',false,0,true,null),(5,'owner5','Empty',true,0,true,null),(6,'owner6','Extra currencies',true,0,true,null);
      CREATE TABLE users(id text PRIMARY KEY,first_name text,last_name text,email text,display_name_preference text);
      INSERT INTO users VALUES('approver','Fixture','Approver','approver@example.invalid','business_name');
      CREATE TABLE business_members(id bigint, business_id bigint,member_id text,role text,status text,access_valid_until timestamptz);
      INSERT INTO business_members VALUES(1,1,'reader','representative','active',null),(2,2,'reader','employee','active',null);
      CREATE TABLE team_roles(id bigint,code text); INSERT INTO team_roles VALUES(1,'representative'),(2,'employee');
      CREATE TABLE team_permissions(id bigint,code text); INSERT INTO team_permissions VALUES(1,'invoices.view'),(2,'invoices.create');
      CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool); INSERT INTO team_role_permissions VALUES(1,1,true),(2,1,false);
      CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
      CREATE TABLE food_restaurants(id bigint,display_name text);
      CREATE TABLE oxsteed_credit_partners(id bigint PRIMARY KEY,business_id bigint,restaurant_id bigint,status text,settlement_currency_code text);
      INSERT INTO oxsteed_credit_partners VALUES(10,1,null,'active','JPY'),(11,1,null,'active','KWD'),(20,2,null,'active','USD'),(60,6,null,'active','AED'),(61,6,null,'active','IQD'),(62,6,null,'active','VUV');
      CREATE TABLE credit_participants(id bigint,partner_id bigint,business_id bigint,participant_type text,status text,didit_verified bool,created_at timestamptz);
      INSERT INTO credit_participants VALUES(1,10,1,'business','active',true,now()),(2,20,2,'business','active',true,now());
      CREATE TABLE oxsteed_credit_pending_actions(payload jsonb,action_type text,status text);
      CREATE TABLE oxsteed_credit_settlements(id bigint,partner_id bigint,currency_code text,gross_cents bigint,net_cents bigint,status text,period_start date,period_end date,created_at timestamptz,approved_by text);
      INSERT INTO oxsteed_credit_settlements SELECT n,10,'JPY',1234,1200,'paid','2026-01-01','2026-02-01',now(),'approver' FROM generate_series(1,105) n;
      INSERT INTO oxsteed_credit_settlements VALUES(106,11,'KWD',4567,4500,'approved','2026-01-01','2026-02-02',now(),'approver'),(107,11,'KWD',1000,900,'reversed','2026-01-01','2026-02-03',now(),null),(108,20,'USD',8000,7000,'paid','2026-01-01','2026-02-04',now(),null),(109,60,'AED',1234,1234,'paid','2026-01-01','2026-02-04',now(),null),(110,61,'IQD',1234,1234,'paid','2026-01-01','2026-02-04',now(),null),(111,62,'VUV',1234,1234,'paid','2026-01-01','2026-02-04',now(),null);
      CREATE TABLE oxsteed_credit_topups(id bigint,amount_cents bigint,currency_code text,funded_by_business_id bigint,funded_by_user_id text,created_at timestamptz);
      INSERT INTO oxsteed_credit_topups SELECT n,1234,'JPY',1,'approver',now() FROM generate_series(1,21) n;
      INSERT INTO oxsteed_credit_topups VALUES(22,4567,'KWD',2,'approver',now());
      CREATE TABLE business_invoices(id bigint,business_id bigint,invoice_number text,client_name text,client_email text,client_company text,status text,issue_date date,due_date date,subtotal numeric(12,2),total numeric(12,2),amount_paid numeric(12,2),invoice_tax_rate numeric,currency_code text,notes text,job_id uuid,sent_at timestamptz,paid_at timestamptz,created_at timestamptz);
      INSERT INTO business_invoices(id,business_id,invoice_number,status,total,amount_paid,currency_code,created_at)
      VALUES(1,1,'JPY','sent',1234,100,'JPY',now()),(2,1,'KWD','overdue',4.56,0.56,'KWD',now()),(3,1,'Paid','paid',100,100,'USD',now()),(4,2,'Other','sent',9000,0,'USD',now()),(5,1,'Draft','draft',900,0,'USD',now());
      CREATE TABLE business_invoice_payment_links(id bigint,invoice_id bigint,business_id bigint,payment_type text,payment_reference text,amount numeric(12,2),currency_code text,linked_by text,created_at timestamptz);
      INSERT INTO business_invoice_payment_links VALUES(1,1,1,'manual_reference','same-currency',100,'JPY','owner1',now()),(2,1,1,'manual_reference','historical-currency-conflict',1.00,'KWD','owner1',now()),(3,4,2,'manual_reference','other-business-same-currency',123,'USD','owner2',now());
    `);
    resetMocks();
    const queries = [];
    mockQuery.mockImplementation((sql,p) => { queries.push(sql); return db.query(sql,p); });
    const mixed = await listBusinessCreditRevenue(1, {limit: 2});
    expect(mixed.totals).toBeNull();
    expect(mixed.totalsByCurrency).toEqual([
      {currencyCode:'JPY',currencyMinorUnits:0,settlementCount:'105',receivedGrossCents:String(105*1234),pendingNetCents:'0',paidNetCents:String(105*1200),reversedNetCents:'0'},
      {currencyCode:'KWD',currencyMinorUnits:3,settlementCount:'2',receivedGrossCents:'5567',pendingNetCents:'4500',paidNetCents:'0',reversedNetCents:'900'},
    ]);
    expect(mixed.settlements.map(s=>s.id)).toEqual([107,106]);
    expect(mixed.pagination.hasMore).toBe(true);
    const later = await listBusinessCreditRevenue(1, {offset:100});
    expect(later.settlements).toHaveLength(7);
    expect(later.totalsByCurrency).toEqual(mixed.totalsByCurrency);
    expect(later.settlements.every(s=>s.businessId==='1')).toBe(true);
    const single = await listBusinessCreditRevenue(2);
    expect(single.totals).toEqual({receivedGrossCents:8000,pendingNetCents:0,paidNetCents:7000,reversedNetCents:0});
    expect((await listBusinessCreditRevenue(5)).totalsByCurrency).toEqual([]);
    const extra = await listBusinessCreditRevenue(6);
    expect(extra.totalsByCurrency.map(r=>[r.currencyCode,r.currencyMinorUnits])).toEqual([['AED',2],['IQD',3],['VUV',0]]);
    expect(extra.settlements.map(r=>[r.currencyCode,r.currencyMinorUnits]).sort()).toEqual([['AED',2],['IQD',3],['VUV',0]]);
    const funding = await listBusinessTopups({businessId:1,includePagination:true});
    expect(funding.rows).toHaveLength(20);
    expect(funding.pagination.nextOffset).toBe(20);
    expect((await listBusinessTopups({businessId:1,offset:20,includePagination:true})).rows).toHaveLength(1);
    expect((await listBusinessTopups({businessId:2}))[0].currency_code).toBe('KWD');

    const read = async (id,userId,query={}) => {
      const res={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
      await listInvoices({params:{id},user:{id:userId},query},res);
      return res;
    };
    expect(await canWriteBusinessFinance('reader',1)).toBeNull();
    expect(await canReadBusinessFinance('reader',1)).not.toBeNull();
    const result = (await read(1,'reader',{status:'sent',limit:1})).json.mock.calls[0][0];
    expect(result.invoices).toHaveLength(1);
    expect(result.pagination.hasMore).toBe(false);
    const firstPage=(await read(1,'reader',{limit:2})).json.mock.calls[0][0];
    const secondPage=(await read(1,'reader',{limit:2,offset:2})).json.mock.calls[0][0];
    expect(firstPage.pagination.nextOffset).toBe(2);
    expect(firstPage.invoices.some(i=>secondPage.invoices.some(j=>j.id===i.id))).toBe(false);
    expect(firstPage.summary).toEqual(secondPage.summary);
    expect(result.invoices[0].currency_code).toBe('JPY');
    expect(result.summary.outstanding_total).toBeNull();
    expect(result.summary.outstandingByCurrency).toEqual([{currency_code:'JPY',currencyMinorUnits:0,outstanding_total:'1134.00'},{currency_code:'KWD',currencyMinorUnits:3,outstanding_total:'4.00'}]);
    expect((await read(2,'reader')).status).toHaveBeenCalledWith(404);
    expect((await read(2,'owner1')).status).toHaveBeenCalledWith(404);
    const other = (await read(2,'owner2')).json.mock.calls[0][0];
    expect(Number(other.summary.outstanding_total)).toBe(9000);
    expect(other.summary.outstandingByCurrency).toEqual([{currency_code:'USD',currencyMinorUnits:2,outstanding_total:'9000.00'}]);
    const payments = async (businessId,invoiceId,userId) => {
      const res={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
      await getInvoicePayments({params:{id:businessId,invoiceId},user:{id:userId}},res);
      return res;
    };
    const mismatch = (await payments(1,1,'reader')).json.mock.calls[0][0];
    expect(mismatch.payments.map(p=>p.currencyCode)).toEqual(['JPY','KWD']);
    expect(mismatch.matchingAmountsAvailable).toBe(false);
    expect(mismatch.linkedTotal).toBeNull();
    expect(mismatch.remaining).toBeNull();
    expect(mismatch.fullyMatched).toBeNull();
    const matched = (await payments(2,4,'owner2')).json.mock.calls[0][0];
    expect(matched.matchingAmountsAvailable).toBe(true);
    expect(matched.linkedTotal).toBe(123);
    expect((await payments(2,4,'reader')).status).toHaveBeenCalledWith(404);
    await db.query("INSERT INTO business_invoice_payment_links VALUES(4,4,1,'manual_reference','cross-tenant corruption',100,'USD','owner1',now())");
    const badScope = await payments(2,4,'owner2');
    expect(badScope.status).toHaveBeenCalledWith(409);
    expect(badScope.json.mock.calls[0][0].code).toBe('business_invoice_payment_scope_mismatch');
    expect(badScope.json.mock.calls[0][0].payments).toBeUndefined();
    expect(queries.some(sql=>/^\s*(UPDATE|INSERT|DELETE)\b/i.test(sql))).toBe(false);
  } finally { await db.close(); }
},30000);
