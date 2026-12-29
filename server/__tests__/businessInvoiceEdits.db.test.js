'use strict';

// Run with bash server/scripts/test-business-invoice-edits.sh.
// Only the temporary Unix socket created by that runner is accepted.
const express = require('express');
const request = require('supertest');
const { realpathSync, readFileSync } = require('node:fs');
const pathModule = require('node:path');
const { Pool } = jest.requireActual('pg');
const socket = process.env.INVOICE_EDIT_TEST_SOCKET && realpathSync(process.env.INVOICE_EDIT_TEST_SOCKET);
if (socket && !/^\/(?:private\/)?tmp\/oxsteed-invoice-edits\.[A-Za-z0-9]{8}$/.test(socket)) {
  throw new Error('Expected a disposable invoice fixture socket');
}

jest.unmock('../utils/transaction');
jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../middleware/auth', () => {
  function fixture(req, _res, next) {
    req.user = { id: req.get('x-fixture-user'), role: 'customer', email_verified: true };
    next();
  }
  return { ...jest.requireActual('../middleware/auth'), authenticate: fixture, optionalAuth: fixture };
});
jest.mock('../services/access/accessService', () => ({
  ...jest.requireActual('../services/access/accessService'),
  can: async (user, code) => ({ allowed: code === 'helper.offer_services' && ['owner', 'other'].includes(user) }),
}));
jest.mock('../utils/businessInvoiceEmail', () => ({ sendBusinessInvoiceEmail: jest.fn().mockResolvedValue({ success: true }) }));
// Only the unified inbox's read lookup is substituted for this focused
// action test; the actual route's issuer/member checks and write run below.
jest.mock('../services/userInvoicesService', () => ({
  ...jest.requireActual('../services/userInvoicesService'),
  getUserInvoiceById: jest.fn(async ({ compositeId }) => ({
    invoice_kind: 'business', source_id: Number(compositeId), perspective: 'issued',
  })),
  listFinanceReadableBusinessIds: jest.fn().mockResolvedValue([1]),
}));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn() }));
jest.mock('../services/businessAuditLog', () => ({ logBusinessAction: jest.fn() }));
jest.mock('../services/auditService', () => ({
  ...jest.requireActual('../services/auditService'), logAdminAction: jest.fn(),
}));
jest.mock('../middleware/adminAuth', () => ({
  ...jest.requireActual('../middleware/adminAuth'),
  requireSuperAdmin: (req, res, next) => req.user.id === 'fixture-admin' ? next() : res.sendStatus(403),
}));
jest.mock('../security/bearerTokens', () => ({
  ...jest.requireActual('../security/bearerTokens'),
  issueBearerToken: () => ({ token: 'synthetic-only', stored: 'fixture' }),
}));

const db = require('../db');
const app = express();
app.use(express.json());
app.use('/api/businesses', require('../routes/businesses'));
app.use('/api/helpers', require('../routes/helpers'));
app.use('/api/invoices', require('../routes/invoices'));

const business = '/api/businesses/1/invoices/';
const helper = '/api/helpers/invoices/';
const edit = (path, data, user = 'owner') => request(app).put(path).set('x-fixture-user', user).send(data);
const action = (path, data = {}, user = 'owner') => request(app).post(path).set('x-fixture-user', user).send(data);
const admin = (id, action, data = {}, user = 'fixture-admin') => request(app).patch('/api/invoices/' + id + '/' + action).set('x-fixture-user', user).send(data);
const lines = [{ description: 'New', quantity: 2, unit_price: 50, type: 'item' }];
const draftChange = { client_name: 'Edited', notes: 'Edited', line_items: lines, invoice_tax_rate: 5 };
const surfaces = [['Business Hub', business, 1], ['personal helper', helper, 11]];

(socket ? describe : describe.skip)('ordinary invoice edits on native PostgreSQL', () => {
  let pool;
  const read = async id => (await pool.query('SELECT * FROM business_invoices WHERE id=$1', [id])).rows[0];

  beforeAll(async () => {
    pool = new Pool({ host: socket, port: 5432, database: 'invoice_edit_test', user: 'synthetic',
      max: 6, statement_timeout: 8000, connectionTimeoutMillis: 3000 });
    const { rows: [fixture] } = await pool.query("SELECT current_database() AS db, inet_server_addr() AS ip, current_setting('data_directory') AS dir");
    expect(fixture).toMatchObject({ db: 'invoice_edit_test', ip: null });
    expect(realpathSync(fixture.dir)).toBe(socket + '/data');
    db.query.mockImplementation((...args) => pool.query(...args));
    db.connect.mockImplementation(() => pool.connect());
    await pool.query(`
      CREATE TABLE businesses(id int PRIMARY KEY,user_id text,business_name text,is_primary bool,tax_rate numeric,is_active bool,deleted_at timestamptz,business_type text,description text,website text,phone text,logo_url text,is_listed bool,business_kind text,business_mode text,setup_status text,currency_code text,address_country text);
      INSERT INTO businesses(id,user_id,business_name,is_primary,tax_rate,is_active,currency_code) VALUES
        (1,'owner','Fixture One',true,0,true,'KWD'),(2,'other','Fixture Two',true,0,true,'USD');
      CREATE TABLE users(id text PRIMARY KEY,first_name text,last_name text,preferred_language text);
      INSERT INTO users VALUES ('owner','Fixture','One','en'),('other','Fixture','Two','en');
      CREATE TABLE business_members(id int,business_id int,member_id text,owner_id text,role text,status text,access_valid_until timestamptz,accepted_at timestamptz);
      INSERT INTO business_members VALUES
        (1,1,'reader','owner','representative','active',now()+interval '1 day',now()),
        (2,1,'writer','owner','manager','active',now()+interval '1 day',now());
      CREATE TABLE team_roles(id int,code text);
      INSERT INTO team_roles VALUES(1,'representative'),(2,'manager');
      CREATE TABLE team_permissions(id int,code text);
      INSERT INTO team_permissions VALUES(1,'payments.view'),(2,'invoices.create');
      CREATE TABLE team_role_permissions(role_id int,permission_id int,allow bool);
      INSERT INTO team_role_permissions VALUES(1,1,true),(2,1,true),(2,2,true);
      CREATE TABLE membership_permission_overrides(membership_id int,permission_id int,effect text,expires_at timestamptz);
      CREATE TABLE admin_audit_log(admin_id text,action text,target_type text,description text,after_state jsonb);
      CREATE TABLE jobs(id uuid,assigned_helper_id uuid,currency_code text);
      CREATE TABLE payments(id integer,payee_id uuid,currency text);
      CREATE TABLE business_expenses(id bigint,business_id integer);
      CREATE TABLE business_invoices(
        id bigint PRIMARY KEY,business_id int,user_id text NOT NULL,invoice_number text,client_name text,
        client_email text,client_company text,status varchar(20) NOT NULL
          CHECK(status IN ('draft','sent','paid','overdue','cancelled','partial')),
        due_date date,subtotal numeric(12,2),total numeric(12,2),amount_paid numeric(12,2),
        invoice_tax_rate numeric(5,2),tax_amount numeric(12,2),currency_code text,notes text,line_items jsonb,
        sent_at timestamptz,paid_at timestamptz,updated_at timestamptz,public_token text,
        payment_proof_reference text,payment_proof_attachment text,payment_proof_submitted_at timestamptz,
        payment_proof_submitted_by text,mark_paid_confirmed_by text,mark_paid_confirmed_at timestamptz);
    `);
    // Apply the real source-history and proof-use migrations, not a mock
    // of their financial observation / append-only behavior.
    for (const migration of ['694_settlement_source_history.sql','20261229124900_business_invoice_proof_use_history.sql']) {
      await pool.query(readFileSync(pathModule.join(__dirname, '../migrations', migration), 'utf8'));
    }
  });
  afterAll(async () => { await pool?.end(); });

  beforeEach(async () => {
    require('../utils/businessInvoiceEmail').sendBusinessInvoiceEmail.mockClear();
    await pool.query(`
      -- Fixture-only reset, before every test. Guards are re-enabled before
      -- the actual business HTTP request and dedicated immutability checks.
      ALTER TABLE business_invoice_payment_proof_uses DISABLE TRIGGER USER;
      ALTER TABLE settlement_source_history DISABLE TRIGGER USER;
      TRUNCATE business_invoice_payment_proof_uses, settlement_source_history;
      ALTER TABLE business_invoice_payment_proof_uses ENABLE TRIGGER USER;
      ALTER TABLE settlement_source_history ENABLE TRIGGER USER;
      TRUNCATE business_invoices, admin_audit_log;
      INSERT INTO business_invoices(id,business_id,user_id,invoice_number,client_name,status,
        subtotal,total,amount_paid,invoice_tax_rate,tax_amount,currency_code,notes,line_items,updated_at)
      SELECT id,biz,issuer,'SYN-'||id,'Original','draft',20,20,0,0,0,'KWD','Original',
        '[{"description":"Original","quantity":1,"unit_price":20}]'::jsonb,now()
      FROM (VALUES (1,1,'owner'), (2,2,'other'), (11,NULL,'owner'), (12,NULL,'other')) AS t(id,biz,issuer);
    `);
  });

  test('real business grants, issuer identity, helper capability and tenant boundaries still apply', async () => {
    await edit(business + 1, draftChange, 'reader').expect(403);
    await edit(business + 2, draftChange).expect(404);
    await edit(business + 11, draftChange).expect(404);
    await edit(helper + 1, draftChange).expect(404);
    await edit(helper + 11, draftChange, 'reader').expect(403);
    await edit(helper + 12, draftChange).expect(404);
    for (const id of [1, 2, 11, 12]) expect((await read(id)).total).toBe('20.00');
    await edit(business + 1, { notes: 'Delegate' }, 'writer').expect(200);
    expect(await read(1)).toMatchObject({ user_id: 'owner', notes: 'Delegate' });
  });

  test('inline and unattributed business payment proofs cannot satisfy maker-checker', async () => {
    await action(business + '1/send').expect(200);
    const before = await read(1);
    await action(business + '1/pay', { paymentProofReference: 'SELF' }).expect(409);
    await action(business + '1/pay', { ...await review(), amount: '20', paymentProofReference: 'SELF' }).expect(403);
    expect(await read(1)).toEqual(before);
    await pool.query("UPDATE business_invoices SET payment_proof_reference='UNATTRIBUTED' WHERE id=1");
    await action(business + '1/pay', { ...await review(), amount: '20' }).expect(403);
    expect(await read(1)).toMatchObject({ status: 'sent', amount_paid: '0.00', payment_proof_submitted_by: null });
  });

  const review = async (user = 'owner') => {
    const { body } = await request(app).get(business + 1).set('x-fixture-user', user).expect(200);
    const version = body.invoice.payment_review_version;
    expect(typeof version).toBe('string');
    expect(version.length).toBeGreaterThan(0);
    return { expectedPaymentVersion: version };
  };

  test('Hub proof submission and confirmation are separate scoped actions on a reviewed invoice', async () => {
    const path = business + 1;
    await action(path + '/send').expect(200);
    const first = await review('writer');
    const proof = { ...first, amount: '5.00', paymentProofReference: 'SYN-123', paymentProofAttachment: 'Synthetic receipt' };
    await action(path + '/pay/proof', proof, 'reader').expect(403);
    await action(business + '2/pay/proof', proof).expect(404);
    const pending = await action(path + '/pay/proof', proof, 'writer').expect(200);
    expect(pending.body.pendingApproval).toBe(true);
    expect(await read(1)).toMatchObject({ amount_paid: '0.00', status: 'sent', payment_proof_submitted_by: 'writer' });
    const current = await review();
    await action(path + '/pay/proof', proof, 'writer').expect(409);
    await action(path + '/pay', current, 'writer').expect(403);
    await action(path + '/pay', current, 'reader').expect(403);
    await action(path + '/pay', { ...current, amount: '5.00' }).expect(200);
    const partial = await read(1);
    expect(partial).toMatchObject({ status: 'partial', amount_paid: '5.00', mark_paid_confirmed_by: 'owner' });
    await action(path + '/pay', { ...current, amount: '5.00' }).expect(409);
    expect(await read(1)).toEqual(partial);
  });

  test.each(['owner', 'second-reviewer'])('concurrent partial confirmation by %s records the amount only once', async other => {
    const path = business + 1;
    if (other !== 'owner') {
      await pool.query(`INSERT INTO business_members VALUES
        (3,1,'second-reviewer','owner','manager','active',now()+interval '1 day',now())`);
    }
    await action(path + '/send').expect(200);
    await action(path + '/pay/proof', { ...await review('writer'), amount: '5.00', paymentProofReference: 'ONCE' }, 'writer').expect(200);
    const payment = { ...await review(), amount: '5.00' };
    const secondPayment = { ...await review(other), amount: '5.00' };
    const results = await Promise.all([action(path + '/pay', payment), action(path + '/pay', secondPayment, other)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(results.find(r => r.status === 409).body.code).toBe('invoice_review_changed');
    expect(await read(1)).toMatchObject({ status: 'partial', amount_paid: '5.00' });
    const nextProof = { ...await review('writer'), amount: '15.00', paymentProofReference: 'NEXT' };
    await action(path + '/pay/proof', nextProof, 'writer').expect(200);
    await action(path + '/pay', { ...await review(), amount: '15.00' }).expect(200);
    expect(await read(1)).toMatchObject({ status: 'paid', amount_paid: '20.00' });
  });

  test('a queued confirmation cannot approve replacement proof or a different draft total', async () => {
    const path = business + 1;
    const before = await review();
    await edit(path, draftChange).expect(200);
    await action(path + '/pay/proof', { ...before, amount: '20.00', paymentProofReference: 'STALE' }, 'writer').expect(409);
    await action(path + '/pay/proof', { ...await review(), amount: '105.00', paymentProofReference: 'ORIGINAL' }, 'writer').expect(200);
    const current = await review();
    const blocker = await pool.connect();
    const pending = [];
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM business_invoices WHERE id=1 FOR UPDATE');
      pending.push(action(path + '/pay/proof', { ...current, amount: '105.00', paymentProofReference: 'REPLACED' }, 'writer').then(r => r));
      await waitForLocks(1);
      pending.push(action(path + '/pay', { ...current, amount: '105.00' }).then(r => r));
      await waitForLocks(2);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await Promise.allSettled(pending);
    }
    expect((await Promise.all(pending)).map(r => r.status)).toEqual([200, 409]);
    expect(await read(1)).toMatchObject({ payment_proof_reference: 'REPLACED', amount_paid: '0.00', status: 'draft' });
    await action(path + '/pay', { expectedPaymentVersion: null }).expect(400);
    await action(path + '/pay', { ...await review(), amount: '105.00' }).expect(200);
    expect(await read(1)).toMatchObject({ amount_paid: '105.00', status: 'paid' });
  });

  test('confirmed proofs cannot be recorded twice, even using new versions or A-B-A resubmission', async () => {
    const path = business + 1;
    await action(path + '/send').expect(200);
    const submit = async (ref, amount) => action(path + '/pay/proof', { ...await review('writer'), amount, paymentProofReference: ref }, 'writer');
    const pay = async amount => action(path + '/pay', { ...await review(), amount });
    expect((await submit('WIRE-A', '5.00')).status).toBe(200);
    expect((await pay('4.00')).status).toBe(409);
    expect((await pay('5.00')).status).toBe(200);
    expect(require('../services/notificationService').sendNotification).toHaveBeenLastCalledWith(
      expect.objectContaining({type:'business_invoice_partial',title:'Invoice partial payment recorded'}));
    expect((await pay('5.00')).body.code).toBe('invoice_mark_paid_already_confirmed');
    expect((await submit(' WIRE-A ', '5.00')).body.code).toBe('invoice_proof_already_used');
    expect((await submit('WIRE-B', '5.00')).status).toBe(200);
    expect((await pay('5.00')).status).toBe(200);
    expect((await submit('wire-a', '10.00')).body.code).toBe('invoice_proof_already_used');
    expect(await read(1)).toMatchObject({ amount_paid: '10.00', status: 'partial' });
    const { rows } = await pool.query('SELECT * FROM business_invoice_payment_proof_uses ORDER BY previous_paid_minor');
    expect(rows.map(r => [r.previous_paid_minor, r.amount_minor, r.currency_code])).toEqual([['0','5000','KWD'],['5000','5000','KWD']]);
    for (const r of rows) expect(r.proof_ref_encrypted).toMatch(/^v2\./);
    expect(JSON.stringify(rows)).not.toMatch(/WIRE-[AB]/i);
    await expect(pool.query('UPDATE business_invoice_payment_proof_uses SET amount_minor=1')).rejects.toThrow(/immutable/);
    await expect(pool.query('DELETE FROM business_invoice_payment_proof_uses')).rejects.toThrow(/immutable/);
    await expect(pool.query('TRUNCATE business_invoice_payment_proof_uses')).rejects.toThrow(/immutable/);
  });

  test('older proof writers cannot preserve the bound amount or consume a proof without the same-transaction ledger', async () => {
    const path = business + 1;
    await action(path+'/send').expect(200);
    await action(path+'/pay/proof',{...await review('writer'),amount:'5',paymentProofReference:'NEW'},'writer').expect(200);
    expect((await read(1)).payment_proof_binding_id).toBeTruthy();
    await pool.query("UPDATE business_invoices SET payment_proof_reference='LEGACY', payment_proof_submitted_at=now(),payment_proof_submitted_by='writer' WHERE id=1");
    expect(await read(1)).toMatchObject({payment_proof_binding_id:null,payment_proof_amount_minor:null});
    await action(path+'/pay',{...await review(),amount:'5'}).expect(409);
    await expect(pool.query("UPDATE business_invoices SET amount_paid=5,status='partial',mark_paid_confirmed_at=now(),mark_paid_confirmed_by='owner' WHERE id=1"))
      .rejects.toThrow(/requires bound proof consumption/);
    expect((await read(1)).amount_paid).toBe('0.00');
    await action(path+'/pay/proof',{...await review('writer'),amount:'5',paymentProofReference:'FRESH'},'writer').expect(200);
    await action(path+'/pay',{...await review(),amount:'5'}).expect(200);
    // An older identical-marker update is still a manual confirmation; a
    // historical row cannot stand in for a current transaction's receipt.
    await expect(pool.query("UPDATE business_invoices SET amount_paid=10,mark_paid_confirmed_at=mark_paid_confirmed_at,mark_paid_confirmed_by=mark_paid_confirmed_by WHERE id=1"))
      .rejects.toThrow(/requires bound proof consumption/);
    expect((await read(1)).amount_paid).toBe('5.00');
    // Non-manual/provider/admin amount writers don't touch confirmer fields.
    await pool.query("UPDATE business_invoices SET amount_paid=10 WHERE id=1");
    expect((await read(1)).amount_paid).toBe('10.00');
    await action(path+'/pay/proof',{...await review('writer'),amount:'5',paymentProofReference:'AFTER-GAP'},'writer').expect(409);
  });

  test('rotating the active payout DEK preserves A replay rejection; losing a retired key fails closed', async () => {
    const path=business+1;
    await action(path+'/send').expect(200);
    const submit=async (ref,amount)=>action(path+'/pay/proof',{...await review('writer'),amount,paymentProofReference:ref},'writer');
    const pay=async amount=>action(path+'/pay',{...await review(),amount});
    expect((await submit('ROTATE-A','5')).status).toBe(200);
    expect((await pay('5')).status).toBe(200);
    const old={kek:process.env.OXSTEED_KEK,ring:process.env.OXSTEED_DEK_KEYRING,key:process.env.ENCRYPTION_KEY};
    try {
      const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
      const newKek='b'.repeat(64);
      const wrapped=generateExplicitKeyring({newKekHex:newKek,oldEncryptionKeyHex:old.key,version:'fixture2'});
      process.env.OXSTEED_KEK=newKek;process.env.OXSTEED_DEK_KEYRING=JSON.stringify(wrapped);
      delete process.env.ENCRYPTION_KEY;
      expect((await submit('rotate-a','5')).body.code).toBe('invoice_proof_already_used');
      expect((await submit('ROTATE-B','5')).status).toBe(200);
      expect((await pay('5')).status).toBe(200);
      const {rows}=await pool.query('SELECT proof_ref_encrypted FROM business_invoice_payment_proof_uses ORDER BY previous_paid_minor');
      expect(rows[0].proof_ref_encrypted).toMatch(/^v2\.payout-bootstrap-1\./);
      expect(rows[1].proof_ref_encrypted).toMatch(/^v2\.payout-fixture2\./);
      expect((await submit('ROTATE-A','5')).body.code).toBe('invoice_proof_already_used');
      // Losing the old decrypt key is not permission to ignore earlier uses.
      process.env.OXSTEED_DEK_KEYRING=JSON.stringify(wrapped.filter(k=>k.status==='active'));
      expect((await submit('ROTATE-C','5')).body.code).toBe('invoice_payment_evidence_unavailable');
      expect(await read(1)).toMatchObject({ amount_paid:'10.00', payment_proof_reference:'ROTATE-B' });
    } finally {
      for(const [name,value] of [['OXSTEED_KEK',old.kek],['OXSTEED_DEK_KEYRING',old.ring],['ENCRYPTION_KEY',old.key]]) {
        if(value===undefined)delete process.env[name];else process.env[name]=value;
      }
    }
  });

  test('maker binds exact amount and currency; no rounding of KWD or JPY', async () => {
    const path = business + 1;
    await action(path + '/send').expect(200);
    const submit = async (ref, amount) => action(path + '/pay/proof', { ...await review('writer'), amount, paymentProofReference: ref }, 'writer');
    const pay = async amount => action(path + '/pay', { ...await review(), amount });
    expect((await submit('KWD-invalid', '0.001')).status).toBe(400);
    expect((await submit('KWD-partial', '19.99')).status).toBe(200);
    expect((await pay('19.99')).status).toBe(200);
    expect(await read(1)).toMatchObject({ amount_paid: '19.99', status: 'partial', paid_at: null });
    expect((await submit('KWD-final', '0.01')).status).toBe(200);
    expect((await pay('0.01')).status).toBe(200);
    expect(await read(1)).toMatchObject({ amount_paid: '20.00', status: 'paid' });
    await pool.query("UPDATE business_invoices SET currency_code='JPY' WHERE id=1");
    // Separate fresh JPY invoice to prove fractional input is rejected.
    await pool.query(`INSERT INTO business_invoices(id,business_id,user_id,invoice_number,client_name,status,total,amount_paid,currency_code)
      VALUES(3,1,'owner','JPY-3','Fixture','sent',20,0,'JPY')`);
    const getJPY = async () => (await request(app).get(business+3).set('x-fixture-user','writer').expect(200)).body.invoice.payment_review_version;
    await action(business+3+'/pay/proof',{ expectedPaymentVersion:await getJPY(), paymentProofReference:'JPY-invalid',amount:'1.01'},'writer').expect(400);
    await action(business+3+'/pay/proof',{ expectedPaymentVersion:await getJPY(), paymentProofReference:'JPY-ok',amount:'1'},'writer').expect(200);
    await action(business+3+'/pay',{ expectedPaymentVersion:await getJPY(), amount:'1'}).expect(200);
    expect(await read(3)).toMatchObject({amount_paid:'1.00',status:'partial'});
  });

  test('historical positive and corrected-to-zero balance, missing keys or failed audit are blocked', async () => {
    const path = business + 1;
    await action(path + '/send').expect(200);
    const submit = async (ref, amount) => action(path + '/pay/proof', { ...await review('writer'), amount, paymentProofReference: ref }, 'writer');
    await pool.query("UPDATE business_invoices SET amount_paid=5,status='partial' WHERE id=1");
    expect((await submit('OLD','5.00')).body.code).toBe('invoice_history_unverified');
    await pool.query("UPDATE business_invoices SET amount_paid=0,status='sent' WHERE id=1");
    expect((await submit('OLD','5.00')).body.code).toBe('invoice_history_unverified');
    // A pre-observation zero baseline is not proof that a legacy invoice
    // was never paid/corrected, even with no current confirmer metadata.
    await pool.query("ALTER TABLE business_invoices DISABLE TRIGGER business_invoice_source_history");
    await pool.query(`INSERT INTO business_invoices(id,business_id,user_id,invoice_number,client_name,status,total,amount_paid,currency_code)
      VALUES(5,1,'owner','BASE-5','Fixture','sent',20,0,'USD')`);
    await pool.query("ALTER TABLE business_invoices ENABLE TRIGGER business_invoice_source_history");
    await pool.query("ALTER TABLE settlement_source_history DISABLE TRIGGER settlement_source_history_capture_only");
    await pool.query("INSERT INTO settlement_source_history(source_kind,source_id,scope_id,currency_code,operation,source) VALUES('business_invoice','5','1','USD','baseline','{\"amount_paid\":0}'::jsonb)");
    await pool.query("ALTER TABLE settlement_source_history ENABLE TRIGGER settlement_source_history_capture_only");
    const oldVersion=(await request(app).get(business+5).set('x-fixture-user','writer').expect(200)).body.invoice.payment_review_version;
    await action(business+5+'/pay/proof',{expectedPaymentVersion:oldVersion,amount:'5',paymentProofReference:'UNKNOWN-BASE'},'writer').expect(409);
    // Fresh and separately scoped fixture, with the key unavailable.
    await pool.query(`INSERT INTO business_invoices(id,business_id,user_id,invoice_number,client_name,status,total,amount_paid,currency_code)
      VALUES(4,1,'owner','KEY-4','Fixture','sent',20,0,'USD')`);
    const version = async () => (await request(app).get(business+4).set('x-fixture-user','writer').expect(200)).body.invoice.payment_review_version;
    const saved = process.env.ENCRYPTION_KEY;
    try {
      delete process.env.ENCRYPTION_KEY;
      await action(business+4+'/pay/proof',{ expectedPaymentVersion:await version(), paymentProofReference:'KEY',amount:'5'},'writer').expect(503);
      expect((await read(4)).payment_proof_reference).toBeNull();
    } finally { process.env.ENCRYPTION_KEY = saved; }
    await action(business+4+'/pay/proof',{ expectedPaymentVersion:await version(), paymentProofReference:'KEY',amount:'5'},'writer').expect(200);
    const audit = require('../services/businessAuditLog').logBusinessAction;
    audit.mockRejectedValueOnce(new Error('fixture audit failure'));
    await action(business+4+'/pay',{ expectedPaymentVersion:await version(),amount:'5'}).expect(503);
    expect((await read(4)).amount_paid).toBe('0.00');
    expect((await pool.query('SELECT count(*)::int AS n FROM business_invoice_payment_proof_uses WHERE invoice_id=4')).rows[0].n).toBe(0);
  });

  describe.each(surfaces)('%s', (_name, base, id) => {
    const path = base + id;

    test('draft cannot become paid through PUT without proof or a payment', async () => {
      const before = await read(id);
      const response = await edit(path, { status: 'paid', ...draftChange });
      const after = await read(id);
      expect([response.status, after.status, after.amount_paid, after.paid_at, after.payment_proof_reference])
        .toEqual([400, 'draft', '0.00', null, null]);
      expect(after).toEqual(before);
    });

    test('all lifecycle changes are refused, unchanged status and draft edits remain valid', async () => {
      for (const status of ['sent','cancelled','partial','overdue','UNKNOWN',['draft'],false]) {
        await edit(path, { status, ...draftChange }).expect(400);
      }
      await edit(path, { ...draftChange, status: 'draft' }).expect(200);
      expect(await read(id)).toMatchObject({ status: 'draft', sent_at: null, line_items: lines,
        total: '105.00', subtotal: '100.00', tax_amount: '5.00', currency_code: 'KWD' });
      await edit(path, { notes: 'Only metadata' }).expect(200);
      expect((await read(id)).total).toBe('105.00');
    });

    test('sent, overdue and partial invoices retain metadata edits only, final states reject edits', async () => {
      for (const status of ['sent', 'overdue', 'partial', 'cancelled', 'paid']) {
        await pool.query('UPDATE business_invoices SET status=$1,sent_at=now() WHERE id=$2', [status, id]);
        const before = await read(id);
        await edit(path, draftChange).expect(400);
        await edit(path, { invoice_tax_rate: 9 }).expect(400);
        await edit(path, { status: 'cancelled', notes: 'Forged' }).expect(400);
        const editable = !['paid', 'cancelled'].includes(status);
        await edit(path, { notes: status, status }).expect(editable ? 200 : 400);
        const after = await read(id);
        expect(after).toEqual(editable ? { ...before, notes: status, updated_at: after.updated_at } : before);
      }
    });

    test('a draft with prior send evidence cannot be repriced', async () => {
      await pool.query('UPDATE business_invoices SET sent_at=now() WHERE id=$1', [id]);
      const before = await read(id);
      await edit(path, draftChange).expect(400);
      expect(await read(id)).toEqual(before);
    });

    test('dedicated actions reject missing void reasons and invalid payment requests', async () => {
      const before = await read(id);
      await action(path + '/void', {}).expect(400);
      await action(path + '/pay', {}).expect(409);
      expect(await read(id)).toEqual(before);
    });

    // Direct fixture transitions independently exercise the edit predicate;
    // real action routes are additionally verified below.
    const transitions = ['cancelled', 'sent timestamp only'];
    if (base === helper) transitions.push('paid');
    test.each(transitions)('concurrent fixture change to %s blocks the entire PUT', async transition => {
      if (transition === 'paid') await action(path + '/send').expect(200);
      const blocker = await pool.connect();
      let pending;
      let expected;
      try {
        await blocker.query('BEGIN');
        const sql = {
          cancelled: "UPDATE business_invoices SET status='cancelled', notes='Voided' WHERE id=$1 RETURNING *",
          'sent timestamp only': 'UPDATE business_invoices SET sent_at=now() WHERE id=$1 RETURNING *',
          paid: "UPDATE business_invoices SET status='paid', amount_paid=total, paid_at=now() WHERE id=$1 RETURNING *",
        }[transition];
        expected = (await blocker.query(sql, [id])).rows[0];
        pending = edit(path, transition === 'paid' ? { notes: 'Edited' } : draftChange).then(res => res);
        const [waiting] = await waitForLocks(1);
        expect(waiting).not.toBe(blocker.processID);
        await blocker.query('COMMIT');
      } finally {
        blocker.release(true);
        if (pending) await pending;
      }
      expect((await pending).status).toBe(409);
      expect(await read(id)).toEqual(expected);
    });

    async function submitFixtureProof(amount = '20.00', reference = 'FIXTURE') {
      if (base === business) await action(path + '/pay/proof',
        { ...await review('writer'), amount, paymentProofReference: reference }, 'writer').expect(200);
    }
    async function preparePayment(amount) {
      await action(path + '/send').expect(200);
      await submitFixtureProof(amount);
    }
    async function paymentRequest(body = {}, user = 'owner') {
      if (base === business) {
        const data = { ...await review(user), amount: '20.00', ...body };
        return action(path + '/pay', data, user);
      }
      return action(path + '/pay', body, user);
    }

    test('real void clears the public token, retains the record and prevents later payment', async () => {
      await preparePayment();
      await action(path + '/void', { reason: 'Fixture cancellation' }).expect(200);
      expect(await read(id)).toMatchObject({ status: 'cancelled', public_token: null, amount_paid: '0.00' });
      expect((await read(id)).notes).toContain('Fixture cancellation');
      expect((await paymentRequest()).status).toBe(409);
      await action(path + '/send').expect(400);
      expect((await read(id)).status).toBe('cancelled');
    });

    test('real partial payment and resend preserve partial state, then full payment completes', async () => {
      await preparePayment('5.00');
      expect((await paymentRequest({ amount: 5 })).status).toBe(200);
      expect(await read(id)).toMatchObject({ status: 'partial', amount_paid: '5.00', paid_at: null });
      await action(path + '/send').expect(200);
      expect(await read(id)).toMatchObject({ status: 'partial', amount_paid: '5.00', paid_at: null });
      await submitFixtureProof('15.00','FIXTURE-NEXT');
      expect((await paymentRequest({ amount: 15 })).status).toBe(200);
      expect(await read(id)).toMatchObject({ status: 'paid', amount_paid: '20.00' });
      expect((await read(id)).paid_at).not.toBeNull();
    });

    test.each(['send', 'void', 'admin status', 'admin mark-paid'])('queued payment wins over stale %s', async kind => {
      await preparePayment();
      const blocker = await pool.connect();
      const pending = [];
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT id FROM business_invoices WHERE id=$1 FOR UPDATE', [id]);
        pending.push(paymentRequest().then(res => res));
        await waitForLocks(1);
        const next = kind === 'admin status' ? admin(id, 'status', { status: 'cancelled' })
          : kind === 'admin mark-paid' ? admin(id, 'mark-paid')
          : action(path + '/' + kind, { reason: 'Stale void' });
        pending.push(next.then(res => res));
        await waitForLocks(2);
      } finally {
        await blocker.query('ROLLBACK');
        blocker.release();
        await Promise.allSettled(pending);
      }
      const [payment, stale] = await Promise.all(pending);
      expect(payment.status).toBe(200);
      expect(stale.status).toBe(kind === 'send' ? 400 : 409);
      expect(await read(id)).toMatchObject({ status: 'paid', amount_paid: '20.00' });
      expect((await read(id)).paid_at).not.toBeNull();
    });

    test('queued void wins over payment and never resurrects a cancelled invoice', async () => {
      await preparePayment();
      const blocker = await pool.connect();
      const pending = [];
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT id FROM business_invoices WHERE id=$1 FOR UPDATE', [id]);
        pending.push(action(path + '/void', { reason: 'Fixture cancellation' }).then(res => res));
        await waitForLocks(1);
        pending.push(paymentRequest().then(res => res));
        await waitForLocks(2);
      } finally {
        await blocker.query('ROLLBACK');
        blocker.release();
        await Promise.allSettled(pending);
      }
      const [voided, payment] = await Promise.all(pending);
      expect([voided.status, payment.status]).toEqual([200, 409]);
      expect(await read(id)).toMatchObject({ status: 'cancelled', amount_paid: '0.00', public_token: null });
    });

    test('email resend rejects stale recipient and uses the current invoice on retry', async () => {
      await pool.query("UPDATE business_invoices SET client_email='old@example.invalid' WHERE id=$1", [id]);
      const blocker = await pool.connect();
      const send = require('../utils/businessInvoiceEmail').sendBusinessInvoiceEmail;
      let pending;
      try {
        await blocker.query('BEGIN');
        await blocker.query("UPDATE business_invoices SET client_email='new@example.invalid' WHERE id=$1", [id]);
        pending = action('/api/invoices/' + id + '/resend-email').then(res => res);
        await waitForLocks(1);
        await blocker.query('COMMIT');
      } finally {
        blocker.release(true);
        if (pending) await pending;
      }
      expect((await pending).status).toBe(409);
      expect(send).not.toHaveBeenCalled();
      expect((await read(id)).public_token).toBeNull();
      await action('/api/invoices/' + id + '/resend-email').expect(200);
      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        recipientEmail: 'new@example.invalid', invoice: expect.objectContaining({ status: 'sent', total: '20.00', client_email: 'new@example.invalid' }),
      }));
    });

    test('real admin transitions remain authorized and type-safe', async () => {
      await admin(id, 'status', { status: 'sent' }, 'owner').expect(403);
      await admin(id, 'status', { status: 'sent' }).expect(200);
      await admin(id, 'mark-paid').expect(200);
      expect(await read(id)).toMatchObject({ status: 'paid', amount_paid: '20.00' });
      await admin(id, 'status', { status: 'cancelled' }).expect(400);
    });

    // The blocker orders two real HTTP requests. The action queues first.
    // The edit reads the previous committed state, then its UPDATE blocks.
    const actions = base === business ? ['send', 'pay', 'pay draft'] : ['send'];
    test.each(actions)('a queued %s wins over stale PUT without a partial write', async scenario => {
      const kind = scenario === 'pay draft' ? 'pay' : scenario;
      if (kind === 'pay') {
        if (scenario === 'pay') await action(path + '/send').expect(200);
        await submitFixtureProof();
        expect((await paymentRequest({}, 'writer')).status).toBe(403);
      }
      const before = await read(id);
      const blocker = await pool.connect();
      const pending = [];
      try {
        await blocker.query('BEGIN');
        await blocker.query('SELECT id FROM business_invoices WHERE id=$1 FOR UPDATE', [id]);
        const first = (kind === 'pay' ? paymentRequest() : action(path + '/' + kind)).then(res => res);
        pending.push(first);
        const [actionPid] = await waitForLocks(1);
        const second = edit(path, scenario === 'pay' ? { notes: 'Edited' } : draftChange).then(res => res);
        pending.push(second);
        const waiting = await waitForLocks(2);
        expect(waiting).toContain(actionPid);
        expect(new Set([...waiting, blocker.processID]).size).toBe(3);
      } finally {
        await blocker.query('ROLLBACK');
        blocker.release();
        await Promise.allSettled(pending);
      }
      const [result, stale] = await Promise.all(pending);
      const after = await read(id);
      expect(result.status).toBe(200);
      expect([stale.status, after.status, after.total, after.notes === 'Edited'])
        .toEqual([409, { send: 'sent', pay: 'paid' }[kind], before.total, false]);
      for (const field of ['line_items','invoice_tax_rate','subtotal','tax_amount','currency_code','client_name']) {
        expect(after[field]).toEqual(before[field]);
      }
      if (kind === 'send') expect(after.sent_at).not.toBeNull();
      if (kind === 'pay') {
        expect(after.amount_paid).toBe('20.00');
        expect(after.paid_at).not.toBeNull();
        expect(after.mark_paid_confirmed_by).toBe('owner');
      }
    });
  });

  async function waitForLocks(n) {
    const deadline = Date.now() + 3500;
    do {
      const { rows } = await pool.query(`SELECT pid FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock'
          AND query ILIKE '%business_invoices%' AND cardinality(pg_blocking_pids(pid)) > 0`);
      if (rows.length === n) return rows.map(row => row.pid);
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < deadline);
    throw new Error('Invoice requests did not queue on ' + n + ' distinct database connections');
  }
});
