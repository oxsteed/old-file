'use strict';

// Run in a fresh process with an empty environment except the explicit
// loopback CI test server, NODE_ENV=test and PATH. Only a new database is written.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const express = require('express');
const http = require('supertest');
const { authenticator } = require('@otplib/v12-adapter');
const keyring = require('../utils/encryptionKeyring');
const literal = require('../security/privateRecordActivation');
const gate = Object.fromEntries(Object.entries(literal).map(([k, flags]) => [k, { ...flags }]));
const display = { dualWrite: false, ownerMaintenance: false };
const name = 'private_records_test_' + crypto.randomBytes(8).toString('hex');
const key = () => crypto.randomBytes(32).toString('hex');
let admin, db, created = false, auth, app, records, notices = 0;
const sessions = new Map();
const query = async (sql, args) => (await db.query(sql, args)).rows;
const one = async (sql, args) => {
  const rows = await query(sql, args);
  assert.equal(rows.length, 1);
  return rows[0];
};
function inject(id, exports) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
function mount(enabled, strict = enabled) {
  // The only switch override is a process-local module substitution in this
  // test. No environment variable, HTTP argument or test mode enables it.
  for (const flags of Object.values(gate)) {
    flags.dualWrite = flags.ownerMaintenance = enabled;
    flags.strictRead = strict;
  }
  display.dualWrite = display.ownerMaintenance = enabled;
  for (const file of [
    '../security/privateRecords', '../security/privatePayoutMethods', '../security/w9PrivateFields',
    '../security/w9AddressEncryption', '../security/w9IpAuditEncryption',
    '../controllers/PayoutController', '../controllers/helperRegistrationController',
    '../controllers/mainAppController', '../services/clinicBillingService', '../controllers/clinicBillingController',
    '../routes/helperRegistration', '../routes/clinic', '../routes/payoutRoutes', '../routes/mainApp',
  ]) delete require.cache[require.resolve(file)];
  records = require('../security/privateRecords');
  app = express();
  app.use(express.json());
  app.use('/clinic', require('../routes/clinic'));
  app.use('/registration', require('../routes/helperRegistration'));
  app.use('/payout', require('../routes/payoutRoutes'));
  app.use('/main', require('../routes/mainApp'));
  // These handlers have no public routes. Exercise them only in this harness.
  const history = require('../controllers/PayoutController');
  app.get('/fixture/history', auth.requireAuth, history.getPayouts);
  app.get('/fixture/history/:payout_id', auth.requireAuth, history.getPayout);
  app.use((err, req, res, next) => res.status(500).json({ error: 'unavailable' }));
}

before(async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  for (const id of ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'OXSTEED_KEK', 'OXSTEED_DEK_KEYRING', 'ENCRYPTION_KEY', 'JWT_SECRET']) {
    assert.equal(Boolean(process.env[id]), false, 'Isolated test environment required');
  }
  for (const dir of [process.cwd(), path.resolve(__dirname, '..'), path.resolve(__dirname, '../..')]) {
    assert(!fs.existsSync(path.join(dir, '.env')), 'Refusing local runtime configuration');
  }
  const url = new URL(process.env.PRIVATE_RECORD_TEST_DATABASE_URL);
  assert(['postgresql:', 'postgres:'].includes(url.protocol) && url.hostname === '127.0.0.1' &&
    url.pathname === '/credit_statement_test' && !url.hash && ['', '?sslmode=disable'].includes(url.search),
    'Explicit disposable loopback test server required');
  delete process.env.PRIVATE_RECORD_TEST_DATABASE_URL;
  url.pathname = '/postgres';
  admin = new Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 5000 });
  // Isolate fixtures from other DB suites even when they hold open sessions.
  await admin.query(`CREATE DATABASE ${name} TEMPLATE template0`);
  created = true;
  url.pathname = '/' + name;
  const migration = spawnSync(process.execPath, ['migrate.js'], {
    cwd: path.resolve(__dirname, '..'), timeout: 180000, stdio: 'ignore',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', DATABASE_URL: url.href },
  });
  assert.equal(migration.status, 0, 'Failed to migrate the empty synthetic database');
  db = new Pool({ connectionString: url.href, max: 12, statement_timeout: 8000 });
  assert.equal((await one('SELECT current_database() AS db')).db, name);
  const sql = fs.readFileSync(path.resolve(__dirname,
    '../staging/clinic-w9-payout-private/20270101113200_clinic_w9_payout_private.sql'), 'utf8');
  await db.query(sql);
  process.env.JWT_SECRET = key();
  process.env.ENCRYPTION_KEY = key();
  process.env.OXSTEED_KEK = key();
  process.env.OXSTEED_DEK_KEYRING = JSON.stringify(keyring.generateExplicitKeyring({
    newKekHex: process.env.OXSTEED_KEK, oldEncryptionKeyHex: process.env.ENCRYPTION_KEY, version: 'fixture1',
  }));
  process.env.OXSTEED_CLINIC_RUNTIME_ENABLED = 'true';
  inject('../db', db);
  inject('../security/privateRecordActivation', gate);
  inject('../security/legacyPayoutDisplayActivation', display);
  inject('../services/tokenRevocationService', { isRevoked: async () => false });
  inject('../services/auditService', { logUserAction: async () => {} });
  inject('../services/notificationService', { sendNotification: async () => { notices++; } });
  // No submitted private content belongs in test output or network traffic.
  inject('../utils/logger', { info() {}, debug() {}, warn() {}, error() {} });
  auth = require('../middleware/auth');
  mount(false);
});
after(async () => {
  await db?.end();
  try { if (created) await admin.query(`DROP DATABASE ${name}`); }
  finally { await admin?.end(); }
});

async function actor() {
  const id = crypto.randomUUID();
  const secret = authenticator.generateSecret();
  const cipher = keyring.encryptValue(secret, { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: id });
  await db.query(`INSERT INTO users(id,first_name,last_name,email,password_hash,role,email_verified,
        is_active,onboarding_completed,totp_enabled,totp_secret)
    VALUES($1,'Fixture','Person',$2,'synthetic-only','helper',true,true,true,true,$3)`,
  [id, id + '@example.invalid', cipher]);
  await db.query(`UPDATE users SET id_verified=true, didit_status='verified', didit_verified_at=now(),
      terms_accepted=true, terms_accepted_at=now(), terms_version=$2 WHERE id=$1`,
    [id,require('../services/helperOnboarding').CURRENT_HELPER_TERMS_VERSION]);
  await db.query(`INSERT INTO access_grants(user_id,capability,subject_type,subject_key,status,provenance,policy_version)
    VALUES($1,'helper.offer_services','self','self','active','legacy_backfill','helper-policy-1')`, [id]);
  sessions.set(id, { token: auth.generateTokens({ id, role: 'helper' }).accessToken, secret });
  return id;
}
function request(id, verb, route, body) {
  let req = http(app)[verb](route);
  if (id) req = req.set('Authorization', 'Bearer ' + sessions.get(id).token);
  return body ? req.send(body) : req;
}
async function stepUp(id) {
  // Simulate a new authenticator interval only in this disposable database.
  await db.query('DELETE FROM totp_used_counters WHERE user_id=$1', [id]);
  return { totp_code: authenticator.generate(sessions.get(id).secret) };
}
async function clinic(id) {
  const { id: cid } = await one(`INSERT INTO clinics(owner_user_id,name)
    VALUES($1,'Fixture clinic') RETURNING id`, [id]);
  await db.query("INSERT INTO clinic_staff(clinic_id,user_id,role) VALUES ($1,$2,'owner')", [cid,id]);
  const { id: patientId } = await one(`INSERT INTO clinic_patients(clinic_id,patient_code,identity_encrypted)
    VALUES($1,'F1','unused-fixture') RETURNING id`, [cid]);
  const invoices = '/clinic/' + cid + '/invoices';
  const res = await request(id,'post',invoices,{patientId,currency:'HTG'}).expect(201);
  return { cid, patientId, invoices, invoice: res.body.id, url: invoices + '/' + res.body.id };
}
const line = { lineType: 'consultation', description: 'Synthetic visit – privé', unitAmount: 5 };
const filing = { legalName: '  Fixture 法  ', taxClassification: 'individual', tin: '000000017',
  address: 'Fixture only', signatureData: 'synthetic mark', certify: true };
const bank = { method_type:'bank_account', bank_name:'Synthetic Bank', account_holder_name:'  Helper é  ',
  account_last_four:'0017', routing_number_last_four:'0030', paypal_email:'Case+Fixture@example.invalid' };
const payoutPath = '/payout/payout-methods';
const w9Path = '/registration/w9';
function assertPublic(dto) {
  assert.doesNotMatch(JSON.stringify(dto), /_encrypted|sidecar_id|shadow_id|v2\.[a-z0-9-]+\./);
}
test('literal gates are frozen OFF and mounted legacy flows ignore unavailable companions',async () => {
  assert(Object.isFrozen(literal));
  for (const flags of Object.values(literal)) {
    assert(Object.isFrozen(flags));
    assert.deepEqual(flags,{dualWrite:false,strictRead:false,ownerMaintenance:false});
  }
  await assert.rejects(records.maintain(db,'clinic'),{code:'PRIVATE_RECORD_UNAVAILABLE'});
  const user = await actor();
  const tables = ['clinic_invoice_line_private', 'w9_filing_private', 'payout_method_owner_private'];
  for (const table of tables) await db.query(`ALTER TABLE public.${table} RENAME TO ${table}_unavailable`);
  const c = await clinic(user);
  await request(null,'post',w9Path,filing).expect(401);
  await request(null,'get',payoutPath).expect(401);
  await request(user,'post',payoutPath,bank).expect(403);
  const result = await request(user,'post',c.url+'/lines',line).expect(201);
  assert.equal(result.body.line.description,line.description);
  await request(user,'post',w9Path,filing).expect(200);
  await request(user,'post',payoutPath,{...bank,...await stepUp(user)}).expect(201);
  assert.equal((await request(user,'get',c.url).expect(200)).body.lines[0].description,line.description);
  assert.equal((await request(user,'get',payoutPath).expect(200)).body.payout_methods[0].paypal_email,bank.paypal_email);
  for (const table of tables) {
    await db.query(`ALTER TABLE public.${table}_unavailable RENAME TO ${table}`);
    assert.equal((await query(`SELECT 1 FROM public.${table} LIMIT 1`)).length,0);
  }
});

const denied = { code: 'PRIVATE_RECORD_UNAVAILABLE' };
function altered(cipher) {
  const parts = cipher.split('.');
  parts[4] = (parts[4][0] === 'A' ? 'B' : 'A') + parts[4].slice(1);
  return parts.join('.');
}
test('staged tables have no public privileges and strict readers cannot run without their writers', async () => {
  const acl = await query(`SELECT c.relname, grants.grantee
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) grants ON grants.grantee=0
    WHERE n.nspname='public' AND c.relname IN
      ('clinic_invoice_line_private','w9_filing_private','payout_method_owner_private')`);
  assert.equal(acl.length, 3);
  assert(acl.every(row => row.grantee === null));
  mount(false, true);
  try {
    for (const name of Object.keys(gate)) assert.throws(() => records[name].begin(), denied);
    await assert.rejects(require('../security/privatePayoutMethods').list(db, crypto.randomUUID()), denied);
  } finally { mount(false); }
});

test('strict reads refuse absent copies, maintenance fills only missing rows and retries safely',async () => {
  mount(true);
  const method = await one('SELECT helper_id FROM payout_methods LIMIT 1');
  const invoice = await one('SELECT id,clinic_id,created_by_user_id FROM clinic_invoices LIMIT 1');
  const url = `/clinic/${invoice.clinic_id}/invoices/${invoice.id}`;
  await request(invoice.created_by_user_id,'get',url).expect(500);
  await request(method.helper_id,'get',payoutPath).expect(500);
  for (const name of ['clinic','filing','payout']) {
    const missing = await records.maintain(db,name);
    assert.equal(missing.missing,1);
    const attempts = await Promise.allSettled([1,2].map(() => records.maintain(db,name,{mode:'apply'})));
    assert.equal(attempts.reduce((n,a) => n+(a.value?.changed||0),0),1);
    assert.equal((await records.maintain(db,name,{mode:'apply'})).changed,0);
    assert.equal((await records.maintain(db,name)).current,1);
  }
  const legacy = require('../security/legacyPayoutDisplayEncryption');
  await legacy.runOwnerMaintenance({pool:db,mode:'apply'});
  await request(invoice.created_by_user_id,'get',url).expect(200);
  await request(method.helper_id,'get',payoutPath).expect(200);
});

test('clinic manual lines enforce membership, clinic and invoice binding, tamper rejection and deletion',async () => {
  const user = await actor(), outsider = await actor();
  const a = await clinic(user), b = await clinic(outsider);
  await request(outsider,'get',a.url).expect(403);
  await request(outsider,'post',a.url+'/lines',line).expect(403);
  const add = async (id,c) => (await request(id,'post',c.url+'/lines',line).expect(201)).body.line;
  const [first,second,foreign] = await Promise.all([add(user,a),add(user,a),add(outsider,b)]);
  assert.notEqual(first.id,second.id);
  const detail = (await request(user,'get',a.url).expect(200)).body;
  assertPublic(detail);
  assert.equal(detail.lines.length,2);
  assert.equal(detail.lines[0].description,line.description);
  const stored = async id => (await one('SELECT description_encrypted AS value FROM clinic_invoice_line_private WHERE line_id=$1',[id])).value;
  const set = value => db.query('UPDATE clinic_invoice_line_private SET description_encrypted=$1 WHERE line_id=$2',[value,first.id]);
  const cipher = await stored(first.id);
  assert.match(cipher,/^v2\.identity-/);
  const correct = {purpose:'identity',table:'clinic_invoice_line_private',column:'description_encrypted',
    rowId:JSON.stringify([first.id,a.cid,a.invoice,'consultation',null,null,null])};
  assert(keyring.decryptValue(cipher,correct).includes(line.description));
  for (const rowId of [[first.id,b.cid,a.invoice],[first.id,a.cid,b.invoice]]) {
    assert.throws(()=>keyring.decryptValue(cipher,{...correct,rowId:JSON.stringify([...rowId,'consultation',null,null,null])}));
  }
  for(const bad of ['invalid',altered(cipher),await stored(second.id),await stored(foreign.id)]) {
    await set(bad);
    const response = await request(user,'get',a.url).expect(500);
    assert(!response.text.includes(line.description));
    await assert.rejects(records.maintain(db,'clinic',{mode:'apply'}),denied);
    assert.equal(await stored(first.id),bad);
  }
  await set(cipher);
  await db.query("UPDATE clinic_invoice_lines SET description='changed by legacy writer' WHERE id=$1",[first.id]);
  await request(user,'get',a.url).expect(500);
  await db.query('UPDATE clinic_invoice_lines SET description=$1 WHERE id=$2',[line.description,first.id]);
  await request(user,'delete',a.url+'/lines/'+first.id).expect(200);
  assert.equal((await query('SELECT 1 FROM clinic_invoice_line_private WHERE line_id=$1',[first.id])).length,0);
  await db.query('UPDATE clinic_staff SET is_active=false WHERE clinic_id=$1 AND user_id=$2',[a.cid,user]);
  await request(user,'get',a.url).expect(403);
});

test('catalog medication and resulted lab charges use the same private writer and do not double bill',async () => {
  const user = await actor(), c = await clinic(user);
  const {id:visit} = await one('INSERT INTO clinic_visits(clinic_id,patient_id,visit_date) VALUES($1,$2,current_date) RETURNING id',[c.cid,c.patientId]);
  const pharmacy = require('../services/clinicPharmacyService');
  const med = await pharmacy.createMedication(c.cid,user,{name:'Fixture tablet',strength:'2 mg'});
  await pharmacy.setMedicationPrice(c.cid,user,med.id,{salePrice:5,saleCurrency:'HTG'});
  await pharmacy.receiveStock(c.cid,user,med.id,{quantity:5});
  const rx = await pharmacy.prescribe(c.cid,user,visit,{medicationId:med.id,quantity:1});
  await pharmacy.dispense(c.cid,user,{operationId:crypto.randomUUID(),prescriptionId:rx.id,quantity:1});
  const lab = await one(`INSERT INTO clinic_lab_tests(clinic_id,name,price,price_currency)
    VALUES($1,'Synthetic lab',7,'HTG') RETURNING id`,[c.cid]);
  const labs = require('../services/clinicLabService');
  const order = await labs.orderLab(c.cid,user,visit,{labTestId:lab.id});
  await labs.collectSample(c.cid,user,order.id);
  await labs.resultLab(c.cid,user,order.id,{resultValue:'13.2',resultFlag:'normal'});
  const create = () => request(user,'post',c.invoices,{patientId:c.patientId,visitId:visit,currency:'HTG'}).expect(201);
  const invoices = await Promise.all([create(),create()]);
  const read = await Promise.all(invoices.map(r=>request(user,'get',c.invoices+'/'+r.body.id).expect(200)));
  const lines = read.flatMap(r=>r.body.lines);
  assert.deepEqual(lines.map(l=>l.description).sort(),['Fixture tablet 2 mg','Synthetic lab']);
  assert.equal(read.reduce((sum,r)=>sum+r.body.total,0),12);
  assertPublic(lines);
});

test('W-9 concurrent filings preserve exact identity and minimum response, reject replay across filings and owners',async () => {
  const id = await actor(), other = await actor();
  const responses = await Promise.all([id,id,other].map(user=>request(user,'post',w9Path,filing).expect(200)));
  for (const response of responses) assert.deepEqual(Object.keys(response.body),['message']);
  const rows = await query(`SELECT s.id,s.user_id,s.year_applicable,extract(epoch FROM s.signed_at)::text AS signed_epoch,
      s.legal_name,s.business_name,s.ssn_last4,s.tax_classification,${records.filing.projection}
      FROM w9_records s ${records.filing.join} WHERE s.user_id=ANY($1) ORDER BY s.id`,[[id,other]]);
  assert.equal(rows.length,3);
  const session = records.filing.begin();
  for(const row of rows) {
    const clear = session.read(row,{userId:row.user_id});
    assert.equal(clear.legal_name,filing.legalName);
    assert.equal(clear.tax_classification,filing.taxClassification);
    assert.equal(clear.business_name,null);
    assert.equal(clear.ssn_last4,'0017');
    assertPublic(clear);
    assert.match(row.legal_name_encrypted,/^v2\.tax-/);
    assert.throws(()=>session.read(row,{userId:crypto.randomUUID()}),denied);
  }
  const [a,b] = rows.filter(row=>row.user_id===id);
  const foreign = rows.find(row=>row.user_id===other);
  for (const bad of [a.tax_classification_encrypted,b.legal_name_encrypted,foreign.legal_name_encrypted,
    altered(a.legal_name_encrypted),'v2.malformed']) {
    assert.throws(()=>session.read({...a,legal_name_encrypted:bad},{userId:id}),denied);
  }
  assert.throws(()=>session.read({...a,signed_epoch:'1.000000'},{userId:id}),denied);
  assert.equal((await one('SELECT w9_completed FROM users WHERE id=$1',[id])).w9_completed,true);
  const summary = await request(id,'get','/main/tax-documents').expect(200);
  assertPublic(summary.body);
  assert(!summary.text.includes(filing.legalName));
});

async function createMethod(id, input=bank) {
  return (await request(id,'post',payoutPath,{...input,...await stepUp(id)}).expect(201)).body.payout_method;
}

test('payout methods enforce actual step-up, owner scope, DTO, billing, history and minimal CSV',async () => {
  const user = await actor(), other = await actor();
  const proof = await stepUp(user);
  const results = await Promise.all([1,2].map(()=>request(user,'post',payoutPath,{...bank,...proof})));
  assert.deepEqual(results.map(r=>r.status).sort(),[201,403]);
  const method = results.find(r=>r.status===201).body.payout_method;
  assertPublic(method);
  for (const [field,value] of Object.entries(bank)) assert.equal(method[field],value);
  const unrelated = await createMethod(other);
  const path = payoutPath + '/' + method.id;
  await request(other,'put',path,{status:'inactive',...await stepUp(other)}).expect(404);
  const list = await request(user,'get',payoutPath).expect(200);
  assertPublic(list.body);
  assert.deepEqual(list.body.payout_methods,[method]);
  const billing = (await request(user,'get','/main/billing').expect(200)).body;
  assertPublic(billing);
  assert.equal(billing.payoutMethods[0].label,bank.bank_name);
  assert.equal(billing.payoutMethods[0].detail,'•••• 0017');
  assert(!JSON.stringify(billing).includes(bank.account_holder_name));
  const {id:program} = await one(`INSERT INTO affiliate_programs(helper_id,program_type)
    VALUES($1,'custom') RETURNING id`,[user]);
  const {id:payout} = await one(`INSERT INTO affiliate_payouts(affiliate_program_id,period_start,period_end,
    total_commission_cents,commission_count,payout_method_id)
    VALUES($1,current_date-1,current_date,450,1,$2) RETURNING id`,[program,method.id]);
  const exports = require('../services/ExportService');
  const csv = await exports.exportPayoutsCSV(user);
  assert(csv.includes(String(payout)) && csv.includes('bank_account') && /\d{4}-\d{2}-\d{2}T/.test(csv));
  for (const field of ['account_holder_name','bank_name','paypal_email']) assert(!csv.includes(bank[field]));
  assert(!(await exports.exportPayoutsCSV(other)).includes('bank_account'));
  const pdf = await exports.generatePayoutPDF(user, [payout]);
  assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
  const payouts = (await request(user, 'get', '/fixture/history').expect(200)).body;
  const detail = (await request(user, 'get', '/fixture/history/' + payout).expect(200)).body;
  assert.equal(payouts.payouts[0].account_holder_name, bank.account_holder_name);
  assert.equal(detail.payout.paypal_email, bank.paypal_email);
  assertPublic([payouts, detail]);
  await request(other, 'get', '/fixture/history/' + payout).expect(404);
  const privateMethods = require('../security/privatePayoutMethods');
  const history = [{payout_method_id:method.id}];
  await privateMethods.hydrateHistory(db,user,history);
  assert.equal(history[0].paypal_email,bank.paypal_email);
  await assert.rejects(privateMethods.hydrateHistory(db,user,[{payout_method_id:unrelated.id}]),denied);
  const changed = await request(user,'put',path,{...await stepUp(user),status:'inactive'}).expect(200);
  assert.equal(changed.body.payout_method.status,'inactive');
  assertPublic(changed.body);
});

test('wrong owner ciphertext, purpose, noncanonical encoding, stale sources and tag changes fail closed',async () => {
  const user = await actor(), other = await actor();
  const method = await createMethod(user), foreign = await createMethod(other);
  const read = id=>one('SELECT * FROM payout_method_owner_private WHERE method_id=$1',[id]);
  const row = await read(method.id), peer = await read(foreign.id);
  assert.match(row.account_holder_name_encrypted,/^v2\.payout-/);
  assert.match(row.paypal_email_encrypted,/^v2\.contact-/);
  const original = row.account_last_four_encrypted;
  const set = value=>db.query('UPDATE payout_method_owner_private SET account_last_four_encrypted=$1 WHERE method_id=$2',[value,method.id]);
  const wrongPurpose = keyring.encryptValue('private-record:v1:"0017"',{
    purpose:'tax',table:'payout_method_owner_private',column:'account_last_four_encrypted',
    rowId: JSON.stringify([method.id,user,bank.method_type]),
  });
  const before = notices;
  for (const bad of [wrongPurpose,original+'=',altered(original),row.account_holder_name_encrypted,peer.account_last_four_encrypted]) {
    await set(bad);
    const fail = await request(user,'get',payoutPath).expect(500);
    assert(!fail.text.includes(bank.paypal_email));
    await request(user,'get','/main/billing').expect(500);
    await assert.rejects(records.maintain(db,'payout',{mode:'rotate'}),denied);
  }
  await request(user,'put',payoutPath+'/'+method.id,{...await stepUp(user),status:'inactive'}).expect(500);
  assert.equal((await one('SELECT status FROM payout_methods WHERE id=$1',[method.id])).status,'pending');
  assert.equal(notices,before);
  await set(original);
  await db.query('UPDATE payout_methods SET account_holder_name=trim(account_holder_name) WHERE id=$1',[method.id]);
  await request(user,'get',payoutPath).expect(500);
  await db.query('UPDATE payout_methods SET account_holder_name=$1 WHERE id=$2',[bank.account_holder_name,method.id]);
  await db.query("UPDATE payout_method_display_private SET bank_name_encrypted='broken' WHERE method_id=$1",[method.id]);
  await request(user,'get',payoutPath).expect(500);
  await request(user,'delete',payoutPath+'/'+method.id,await stepUp(user)).expect(200);
  assert.equal((await query('SELECT 1 FROM payout_method_owner_private WHERE method_id=$1',[method.id])).length,0);
});

test('rejected companion inserts roll back invoice lines, W-9 completion and primary method changes', async () => {
  const user = await actor(), c = await clinic(user);
  const primary = await createMethod(user);
  const before = notices;
  async function rejectInsert(table, action) {
    await db.query(`ALTER TABLE public.${table} ADD CONSTRAINT fixture_reject CHECK (false) NOT VALID`);
    try { await action(); }
    finally { await db.query(`ALTER TABLE public.${table} DROP CONSTRAINT fixture_reject`); }
  }
  await rejectInsert('clinic_invoice_line_private', () =>
    request(user, 'post', c.url + '/lines', line).expect(500));
  const detail = (await request(user, 'get', c.url).expect(200)).body;
  assert.equal(detail.total, 0);
  assert.equal(detail.lines.length, 0);
  await rejectInsert('w9_filing_private', () => request(user, 'post', w9Path, filing).expect(500));
  assert.equal((await query('SELECT 1 FROM w9_records WHERE user_id=$1', [user])).length, 0);
  assert(!(await one('SELECT w9_completed FROM users WHERE id=$1', [user])).w9_completed);
  const proof = await stepUp(user);
  await rejectInsert('payout_method_owner_private', () =>
    request(user, 'post', payoutPath, { ...bank, ...proof }).expect(500));
  assert.deepEqual(await one('SELECT id,is_primary FROM payout_methods WHERE helper_id=$1', [user]),
    { id: primary.id, is_primary: true });
  assert.equal(notices, before);
  await request(user, 'post', c.url + '/lines', line).expect(201);
  await request(user, 'post', w9Path, filing).expect(200);
  await createMethod(user, { method_type: 'paypal', paypal_email: bank.paypal_email });
});

test('filing maintenance rejects damaged persisted evidence without replacing it', async () => {
  const { record_id, business_name_encrypted: original } = await one(
    'SELECT record_id,business_name_encrypted FROM w9_filing_private ORDER BY record_id LIMIT 1');
  const set = value => db.query('UPDATE w9_filing_private SET business_name_encrypted=$1 WHERE record_id=$2',
    [value, record_id]);
  try {
    for (const bad of ['v2.invalid', altered(original)]) {
      await set(bad);
      for (const mode of ['verify', 'apply', 'rotate']) {
        await assert.rejects(records.maintain(db, 'filing', { mode }), denied);
      }
      const same = await one(
        'SELECT business_name_encrypted=$1 AS unchanged FROM w9_filing_private WHERE record_id=$2',
        [bad, record_id]);
      assert(same.unchanged);
    }
  } finally { await set(original); }
});

test('write-only staging preserves legacy reads and composes with both independent W-9 writers', async () => {
  const w9Stages = ['../security/w9AddressActivation', '../security/w9IpAuditActivation'];
  const saved = w9Stages.map(id => require(id));
  for (const stage of w9Stages) inject(stage, { dualWrite: true, ownerMaintenance: false });
  mount(true, false);
  try {
    const user = await actor(), c = await clinic(user);
    await request(user, 'post', w9Path, { ...filing, businessName: 'Fixture LLC' }).expect(200);
    await one(`SELECT 1 FROM w9_records w
      JOIN w9_address_private a ON a.w9_record_id=w.id
      JOIN w9_ip_audit_private i ON i.w9_record_id=w.id
      JOIN w9_filing_private f ON f.record_id=w.id WHERE w.user_id=$1`, [user]);
    const method = await createMethod(user);
    const { id } = (await request(user, 'post', c.url + '/lines', line).expect(201)).body.line;
    await one('SELECT 1 FROM clinic_invoice_line_private WHERE line_id=$1', [id]);
    await one('SELECT 1 FROM payout_method_owner_private WHERE method_id=$1', [method.id]);
    await db.query('DELETE FROM clinic_invoice_line_private WHERE line_id=$1', [id]);
    await db.query('DELETE FROM payout_method_owner_private WHERE method_id=$1', [method.id]);
    assert.equal((await request(user, 'get', c.url).expect(200)).body.lines[0].description, line.description);
    assert.equal((await request(user, 'get', payoutPath).expect(200)).body.payout_methods[0].account_last_four, '0017');
    for (const name of ['clinic', 'payout']) {
      assert.equal((await records.maintain(db, name, {mode: 'apply'})).changed, 1);
    }
  } finally {
    w9Stages.forEach((id, index) => inject(id, saved[index]));
    mount(true);
  }
});

test('no bootstrap fallback, retained-key reads and bounded rotation for all three cohorts', async () => {
  const previous = JSON.parse(process.env.OXSTEED_DEK_KEYRING);
  const next = keyring.generateExplicitKeyring({ newKekHex: process.env.OXSTEED_KEK, version: 'fixture2' });
  const names = ['clinic', 'filing', 'payout'];
  delete process.env.OXSTEED_DEK_KEYRING;
  for (const name of names) assert.throws(() => records[name].begin(), denied);
  process.env.OXSTEED_DEK_KEYRING = JSON.stringify(next);
  for (const name of names) await assert.rejects(records.maintain(db, name, {mode: 'apply'}), denied);
  process.env.OXSTEED_DEK_KEYRING = JSON.stringify([
    ...next, ...previous.map(item => ({ ...item, status: 'retired' })),
  ]);
  const {helper_id} = await one('SELECT helper_id FROM payout_methods LIMIT 1');
  await request(helper_id, 'get', payoutPath).expect(200);
  for (const name of names) {
    const baseline = await records.maintain(db, name);
    assert(baseline.checked > 1 && baseline.retired === baseline.checked);
    let after = null, changed = 0;
    do {
      const page = await records.maintain(db, name, { mode: 'rotate', limit: 1, after });
      assert.equal(page.checked, 1);
      changed += page.changed;
      after = page.next;
    } while (after !== null && changed <= baseline.checked);
    assert.equal(changed, baseline.checked);
    assert.equal((await records.maintain(db, name, { mode: 'rotate' })).changed, 0);
    assert.equal((await records.maintain(db, name)).current, baseline.checked);
  }
  await require('../security/legacyPayoutDisplayEncryption').runOwnerMaintenance({ pool: db, mode: 'rotate' });
  await request(helper_id, 'get', payoutPath).expect(200);
});
