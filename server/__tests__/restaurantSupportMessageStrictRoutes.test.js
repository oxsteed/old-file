'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/scopeModel', () => ({ resolveRestaurantAccess: jest.fn() }));
jest.mock('../services/restaurantLocationAccessService', () => ({ getLocationScope: jest.fn(), assertLocationAccess: jest.fn() }));
jest.mock('../services/permissionsService', () => ({ hasRestaurantPermission: jest.fn() }));
jest.mock('../security/restaurantSupportMessageEncryption', () => ({ ...jest.requireActual('../security/restaurantSupportMessageEncryption'),
  STAGE_RESTAURANT_SUPPORT_MESSAGES: true, READ_RESTAURANT_SUPPORT_MESSAGES: true }));

const express = require('express');
const request = require('supertest');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../db');
const model = require('../services/scopeModel');
const locations = require('../services/restaurantLocationAccessService');
const permissions = require('../services/permissionsService');
const { generateExplicitKeyring } = require('../utils/encryptionKeyring');
const { AppError } = require('../middleware/errorHandler');
const encryption = require('../security/restaurantSupportMessageEncryption');
const controller = require('../controllers/restaurantSupportController');

const customer = '00000000-0000-4000-8000-000000000111';
const merchant = '00000000-0000-4000-8000-000000000222';
const admin = '00000000-0000-4000-8000-000000000333';
const outsider = '00000000-0000-4000-8000-000000000444';
const supportCase = { id: 7, order_id: 15, restaurant_id: 21, customer_user_id: customer, status: 'awaiting_restaurant', owner_type: 'restaurant' };
let rows, auditFails, wrongRows, assigned, allowed, revokeAfterRead;

function message({ id, sender, type, internal, body, translated = null, caseId = 7 }) {
  const row = { id: String(id), case_id: String(caseId), sender_user_id: sender, sender_type: type, message: body,
    translated_message: translated, internal_note: internal, language: 'en', client_message_id: null, created_at: new Date() };
  const sealed = { ...row, ...encryption.sealRow(row) };
  delete sealed.message; delete sealed.translated_message; // strict SQL projection
  return sealed;
}
beforeEach(() => {
  jest.clearAllMocks();
  process.env.OXSTEED_KEK = '1'.repeat(64);
  process.env.OXSTEED_DEK_KEYRING = JSON.stringify(generateExplicitKeyring({ newKekHex: process.env.OXSTEED_KEK, version:'strictfixture' }));
  rows = [
    message({ id: 1, sender: customer, type: 'customer', internal: false, body: 'synthetic customer body' }),
    message({ id: 2, sender: merchant, type: 'restaurant', internal: false, body: 'synthetic restaurant reply', translated: '' }),
    message({ id: 3, sender: merchant, type: 'restaurant', internal: true, body: 'synthetic internal only' }),
  ];
  auditFails = false; wrongRows = false; assigned = false; allowed = true; revokeAfterRead = false;
  model.resolveRestaurantAccess.mockResolvedValue({ id: 21, business_id: 5 });
  locations.getLocationScope.mockImplementation(async () => assigned ? { mode:'assigned', location_ids:[8] } : {mode:'all'});
  locations.assertLocationAccess.mockImplementation(async () => { if (!allowed) throw new AppError('Denied', 403, 'location_scope_forbidden'); });
  permissions.hasRestaurantPermission.mockImplementation(async () => allowed);
  db.query.mockImplementation(async (sql, params) => {
    if (sql.includes('FROM restaurant_support_cases rsc')) return { rows: params[0] === 7 ? [supportCase] : [] };
    if (sql.includes('FROM food_orders')) return { rows: [{ location_id: 8 }] };
    if (sql.includes('FROM restaurant_support_case_messages')) {
      expect(sql.split('FROM')[0]).not.toMatch(/(?:^|[,\s])message(?:[,\s]|$)/);
      expect(sql).toContain('AND ($2::boolean OR internal_note = FALSE)');
      if (revokeAfterRead) allowed = false;
      return { rows: wrongRows ? rows : rows.filter(row => params[1] || !row.internal_note) };
    }
    if (sql.includes('INSERT INTO security_audit_log')) {
      if (auditFails) throw new Error('synthetic audit failure');
      return { rows: [{id: 1}] };
    }
    if (sql.includes('FROM restaurant_support_case_attachments') || sql.includes('FROM restaurant_support_case_events')) return { rows: [] };
    throw Error('Unexpected fixture query');
  });
});

function app() {
  const a = express();
  // Use the actual exported controllers, isolated authorization adapters;
  // mounted production route middleware is pinned in the static assertion.
  a.use((req,_res,next) => { req.user = { id: req.get('x-fixture-actor') || customer }; next(); });
  a.get('/restaurants/support/cases/:caseId', controller.getMyCase);
  a.get('/restaurants/:restaurantId/support/cases/:caseId', controller.getRestaurantCase);
  a.get('/admin/restaurants/support/cases/:caseId', (req,res,next) => req.user.id === admin ? next() : res.sendStatus(403), controller.adminGetCase);
  a.use((error,_req,res,_next) => res.status(error.statusCode || 500).json({ code: error.code || 'internal_error' }));
  return a;
}
function auditCalls() { return db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO security_audit_log')); }
function caseReads() { return db.query.mock.calls.filter(([sql]) => sql.includes('FROM restaurant_support_case_messages')); }

test('strict customer read returns own public messages only, exact null and empty translation, no ciphertext or privileged audit', async () => {
  const a = app();
  const response = await request(a).get('/restaurants/support/cases/7');
  expect(response.status).toBe(200);
  expect(response.body.messages.map(m => m.message)).toEqual(['synthetic customer body','synthetic restaurant reply']);
  expect(response.body.messages.map(m => m.translated_message)).toEqual([null,'']);
  expect(JSON.stringify(response.body)).not.toContain('synthetic internal only');
  expect(JSON.stringify(response.body)).not.toContain('message_encrypted');
  expect(auditCalls()).toHaveLength(0);
  expect(caseReads()[0][1]).toEqual([7,false]);
  db.query.mockClear();
  expect((await request(a).get('/restaurants/support/cases/7').set('x-fixture-actor',outsider)).status).toBe(404);
  expect(caseReads()).toHaveLength(0);
});

test('strict merchant/admin scoped detail persists minimal audit before response and fails closed on audit error', async () => {
  const a = app();
  const m = await request(a).get('/restaurants/21/support/cases/7').set('x-fixture-actor',merchant);
  expect(m.status).toBe(200);
  expect(m.body.messages.map(r=>r.message)).toContain('synthetic internal only');
  expect(auditCalls()[0][1]).toEqual([merchant,'7',JSON.stringify({view:'restaurant',reason:'case_detail',messageCount:3,internalCount:1})]);
  const adminRead = await request(a).get('/admin/restaurants/support/cases/7').set('x-fixture-actor',admin);
  expect(adminRead.status).toBe(200);
  expect(auditCalls()[1][1]).toEqual([admin,'7',JSON.stringify({view:'admin',reason:'case_detail',messageCount:3,internalCount:1})]);
  auditFails = true;
  for (const [url,actor] of [['/restaurants/21/support/cases/7',merchant], ['/admin/restaurants/support/cases/7',admin]]) {
    const response = await request(a).get(url).set('x-fixture-actor',actor);
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('support_message_audit_unavailable');
    expect(JSON.stringify(response.body)).not.toContain('synthetic');
  }
  // Existing route gates still reject wrong restaurant or assigned store.
  auditFails = false; db.query.mockClear();
  expect((await request(a).get('/restaurants/22/support/cases/7').set('x-fixture-actor',merchant)).status).toBe(404);
  assigned = true; allowed = false;
  expect((await request(a).get('/restaurants/21/support/cases/7').set('x-fixture-actor',merchant)).status).toBe(403);
  expect(caseReads()).toHaveLength(0);
  expect(auditCalls()).toHaveLength(0);
  // Revocation after authorized fetch but before plaintext release is
  // checked again using the exact existing merchant/store policy.
  allowed = true; revokeAfterRead = true;
  const revoked = await request(a).get('/restaurants/21/support/cases/7').set('x-fixture-actor',merchant);
  expect(revoked.status).toBe(403);
  expect(JSON.stringify(revoked.body)).not.toContain('synthetic internal only');
});

test('strict body corruption, wrong case or internal customer row never falls back to plaintext', async () => {
  const a = app();
  rows[0] = {...rows[0], message_encrypted:'invalid', message:'legacy should not return'};
  let response = await request(a).get('/restaurants/support/cases/7');
  expect(response.status).toBe(503);
  expect(JSON.stringify(response.body)).not.toContain('legacy should');
  rows[0] = message({id:1,sender:customer,type:'customer',internal:false,body:'other case',caseId:8});
  response = await request(a).get('/restaurants/support/cases/7');
  expect(response.status).toBe(503);
  rows[0] = message({id:1,sender:customer,type:'customer',internal:false,body:'fixture'});
  wrongRows = true;
  response = await request(a).get('/restaurants/support/cases/7');
  expect(response.status).toBe(503);
  expect(JSON.stringify(response.body)).not.toContain('synthetic internal only');
});

test('legacy OFF path preserves plaintext response and no audit; production gates unchanged', async () => {
  encryption.READ_RESTAURANT_SUPPORT_MESSAGES = false;
  try {
    // Mock actual old query row shape, with additive metadata present.
    db.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM restaurant_support_cases rsc')) return { rows: [supportCase] };
      if (sql.includes('FROM restaurant_support_case_messages')) return { rows: [{ ...rows[0], message:'legacy fixture', translated_message:null }] };
      return { rows: [] };
    });
    const response = await request(app()).get('/restaurants/support/cases/7');
    expect(response.status).toBe(200);
    expect(response.body.messages[0].message).toBe('legacy fixture');
    expect(response.body.messages[0].message_encrypted).toBeUndefined();
    expect(auditCalls()).toHaveLength(0);
  } finally { encryption.READ_RESTAURANT_SUPPORT_MESSAGES = true; }
  const root = path.join(__dirname,'../routes');
  const merchantSource = fs.readFileSync(path.join(root,'restaurantSupport.js'),'utf8');
  const adminSource = fs.readFileSync(path.join(root,'adminRestaurantSupport.js'),'utf8');
  expect(merchantSource).toContain("router.get('/:restaurantId/support/cases/:caseId', requireRestaurantAccess(), ctrl.getRestaurantCase);");
  expect(adminSource).toContain("router.use(requireAdmin, requirePermission('manage_support'), rejectImpersonated);");
});
