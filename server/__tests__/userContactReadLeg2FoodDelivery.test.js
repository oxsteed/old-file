'use strict';

// Test-only gate override; all DB/provider effects use the repository mocks.
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
const { userContactColumns, generateUserId, userEmailBlindIndex } = require('../security/contactFields');
const { blindIndex } = require('../utils/blindIndex');
const localDelivery = require('../controllers/localDeliveryController');
const foodWallet = require('../controllers/foodWalletController');
const food = require('../controllers/foodController');
const payroll = require('../services/restaurantPayrollService');
const labor = require('../services/restaurantLaborBorrowService');
const creditAdmin = require('../controllers/restaurantCreditAdminController');
const pos = require('../controllers/restaurantAppFlowController');
const { validateScheduleRecipients } = require('../services/restaurantScheduledReports');
const { listAdjustmentsForPayouts } = require('../services/deliveryPayoutAdjustmentService');
const OWNER = '00000000-0000-4000-8000-000000000123';
function makeContact(email, phone = null) { const { email: _email, phone: _phone, ...row } = userContactColumns(generateUserId(), { email, phone }); return row; }
function joined(prefix, value, fields = ['email'], deleted = null) {
  const stem = `__uc_${prefix}_`;
  return { [`${stem}id`]: value?.id ?? null, [`${stem}deleted_at`]: deleted,
    ...Object.fromEntries(fields.flatMap(field => ['encrypted', 'blind_index'].map(suffix => [`${stem}${field}_${suffix}`, value?.[`${field}_${suffix}`] ?? null]))),
  };
}
function app() {
  const a = express(); a.use(express.json());
  a.use((req, _res, next) => { req.user = { id: OWNER, role: 'super_admin' }; next(); });
  a.get('/dispatch', localDelivery.internalQueue);
  a.get('/wallets/:restaurantId/transfers', foodWallet.listMyWalletTransfers);
  a.get('/wallets/:restaurantId/load-requests', foodWallet.listCustomerWalletLoadRequests);
  a.get('/credit-overview', creditAdmin.getOverview);
  a.get('/orders/:restaurantId', food.listRestaurantOrders);
  a.get('/pos/:restaurantId/customer-wallet', pos.lookupPosCustomerWallet);
  a.use(errorHandler); return a;
}
const access = { id: 3, business_id: 42, display_name: 'Fixture Restaurant', status: 'active', effective_role: 'owner', owner_user_id: OWNER, business_owner_id: OWNER, currency_code: 'USD' };
const noMetadata = body => { const json = JSON.stringify(body); expect(json).not.toMatch(/__uc_|email_encrypted|email_blind_index|phone_encrypted|phone_blind_index|v2\./); };
beforeEach(() => resetMocks());

test('operations dispatch resolves three row-bound aliases and preserves absent internal driver', async () => {
  const customer=makeContact('customer@example.invalid'), helper=makeContact('driver@example.invalid');
  mockQuery.mockResolvedValueOnce({ rows:[{ id:9, proof_pin_digest:'fixture-pin', ...joined('customer',customer), ...joined('helper',helper), ...joined('internal',null) }] }).mockResolvedValueOnce({ rows:[{total:1}] });
  const r=await request(app()).get('/dispatch');
  expect(r.status).toBe(200); expect(r.body.jobs[0]).toEqual(expect.objectContaining({customer_email:'customer@example.invalid',helper_email:'driver@example.invalid',internal_email:null}));
  expect(r.body.jobs[0]).not.toHaveProperty('proof_pin_digest'); noMetadata(r.body);
  const [sql,params]=mockQuery.mock.calls[0];expect(sql).toContain('u.email_encrypted AS __uc_customer_email_encrypted');expect(sql).toContain('hu.id AS __uc_helper_id');expect(sql).not.toMatch(/\b(?:u|hu|iu)\.email\s+AS/);expect(params).toEqual([200,0]);
});

test('operations dispatch fails closed on wrong-owner ciphertext without exposing data', async () => {
  const c=makeContact('customer@example.invalid'), h=makeContact('driver@example.invalid');
  mockQuery.mockResolvedValueOnce({rows:[{id:9,...joined('customer',c),...joined('helper',{...h,id:c.id}),...joined('internal',null)}]}).mockResolvedValueOnce({rows:[{total:1}]});
  const r=await request(app()).get('/dispatch');expect(r.status).toBe(500);noMetadata(r.body);expect(JSON.stringify(r.body)).not.toContain('driver@example.invalid');
});

test('wallet transfer history keeps restaurant and participant scope, decrypts the joined owner and suppresses deleted contact',async()=>{
  const sender=makeContact('self@example.invalid'), recipient=makeContact('retired@example.invalid');
  mockQuery.mockResolvedValueOnce({rows:[{id:'fixture-transfer',restaurant_id:3,sender_customer_id:OWNER,recipient_customer_id:recipient.id,sender_account_id:1,recipient_account_id:2,amount_cents:100,currency_code:'USD',status:'completed',...joined('sender',sender),...joined('recipient',recipient,['email'],'2026-12-01')}]});
  const r=await request(app()).get('/wallets/3/transfers');expect(r.status).toBe(200);expect(r.body.transfers[0].counterpartyEmail).toBeNull();noMetadata(r.body);
  const [sql,params]=mockQuery.mock.calls[0];expect(sql).toContain('t.restaurant_id = $1');expect(sql).toContain('(t.sender_customer_id = $2 OR t.recipient_customer_id = $2)');expect(sql).not.toMatch(/\b(?:su|ru)\.email\s+AS/);expect(params).toEqual([3,OWNER]);
});

test('restaurant wallet customer lookup requires ID AND keyed normalized email and returns safe load request DTO',async()=>{
  const c=makeContact('member@example.invalid');
  mockQuery.mockResolvedValueOnce({rows:[access]}).mockResolvedValueOnce({rows:[{...c,first_name:'Test',last_name:'Member'}]}).mockResolvedValueOnce({rows:[{id:1,restaurant_id:3,customer_id:c.id,currency_code:'USD',status:'pending',customer_name:null,...joined('customer',c)}]});
  const r=await request(app()).get('/wallets/3/load-requests').query({customerId:c.id,customerEmail:'MEMBER@EXAMPLE.INVALID'});expect(r.status).toBe(200);expect(r.body.loadRequests[0]).toEqual(expect.objectContaining({customerEmail:'member@example.invalid',customerName:'member@example.invalid'}));noMetadata(r.body);
  const [lookup,params]=mockQuery.mock.calls.find(([sql])=>sql.includes('FROM users u'));expect(lookup).toContain('u.id = $1::uuid AND u.email_blind_index = $2 AND u.deleted_at IS NULL');expect(lookup).not.toMatch(/LOWER\(u.email\)/);expect(params).toEqual([c.id,c.email_blind_index]);
  const [query,args]=mockQuery.mock.calls.find(([sql])=>sql.includes('FROM food_customer_wallet_load_requests r'));expect(query).toContain('r.restaurant_id = $1');expect(query).toContain('r.customer_id = $3::uuid');expect(args[0]).toBe(3);expect(args[2]).toBe(c.id);
});

test('POS phone and email search retains AND, last verified phone precedence and current canonical BI fallback',async()=>{
  const c=makeContact('member@example.invalid','+15550123');
  mockQuery.mockResolvedValueOnce({rows:[access]}).mockResolvedValueOnce({rows:[{...c,phone_number:null,first_name:'Test',last_name:'Member',wallet_account_id:12,wallet_restaurant_id:3,wallet_currency_code:'USD',wallet_balance_cents:1000,wallet_status:'active'}]});
  const r=await request(app()).get('/pos/3/customer-wallet').query({customerId:c.id,email:'member@example.invalid',phone:'+1 (555) 0123'});expect(r.status).toBe(200);expect(r.body.customer).toEqual(expect.objectContaining({id:c.id,email:'member@example.invalid',phone:'+15550123'}));noMetadata(r.body);
  const [sql,params]=mockQuery.mock.calls.find(([q])=>q.includes('FROM users u'));expect(sql).toContain('u.id = $2 AND u.email_blind_index = $3');expect(sql).toContain('u.phone_number IS NULL AND u.phone_blind_index = $5');expect(sql).not.toMatch(/u\.phone\s*[,)]|LOWER\(u.email\)/);expect(params).toEqual([3,c.id,c.email_blind_index,'+15550123',blindIndex('contact-phone','phone','+15550123')]);
});

test('restaurant scheduled-report validates only authorized member IDs and exact current email index; stale or mismatched contact denied',async()=>{
  const c=makeContact('member@example.invalid');const db={query:jest.fn().mockResolvedValueOnce({rows:[{user_id:c.id}]}).mockResolvedValueOnce({rows:[c]})};
  await expect(validateScheduleRecipients(db,{businessId:42,recipients:[{email:'member@example.invalid'}]})).resolves.toBeUndefined();
  expect(db.query.mock.calls[1][0]).toContain('id = ANY($1::uuid[]) AND email_blind_index = ANY($2::text[]) AND deleted_at IS NULL');expect(db.query.mock.calls[1][1]).toEqual([[c.id],[c.email_blind_index]]);
  const mismatch={query:jest.fn().mockResolvedValueOnce({rows:[{user_id:c.id}]}).mockResolvedValueOnce({rows:[{...c,email_blind_index:'bad'}]})};
  await expect(validateScheduleRecipients(mismatch,{businessId:42,recipients:[{email:'member@example.invalid'}]})).rejects.toMatchObject({code:'user_contact_read_unavailable'});
});

test('driver history does not project or decrypt operator email unless authorized internal view opted in',async()=>{
  const c=makeContact('ops@example.invalid');const db={query:jest.fn().mockResolvedValueOnce({rows:[{payout_id:11,adjusted_by_email:null}]}).mockResolvedValueOnce({rows:[{payout_id:11,...joined('adjuster',c)}]})};
  const own=await listAdjustmentsForPayouts(db,[11]);expect(own.get('11')[0].adjusted_by_email).toBeNull();expect(db.query.mock.calls[0][0]).toContain('NULL::text AS adjusted_by_email');expect(db.query.mock.calls[0][0]).not.toContain('email_encrypted');
  const ops=await listAdjustmentsForPayouts(db,[11],{includeInternalEmail:true});expect(ops.get('11')[0].adjusted_by_email).toBe('ops@example.invalid');noMetadata(ops.get('11'));
});

test('credit overview uses identical exact-email blind-index predicate and filters all summary/detail queries',async()=>{
  const c=makeContact('member@example.invalid');mockQuery.mockImplementation(async sql=>{
    if(sql.includes('SELECT a.id AS account_id'))return {rows:[{account_id:1,restaurant_id:3,customer_id:c.id,currency_code:'USD',customer_name:null,...joined('customer',c)}]};
    return {rows:[]};
  });
  const r=await request(app()).get('/credit-overview').query({q:'member@example.invalid',restaurantId:3,status:'active'});expect(r.status).toBe(200);expect(r.body.wallets[0]).toEqual(expect.objectContaining({customerEmail:'member@example.invalid',customerName:'member@example.invalid'}));noMetadata(r.body);
  const scoped=mockQuery.mock.calls.filter(([sql])=>sql.includes('a.customer_id::text ILIKE'));expect(scoped).toHaveLength(8);for(const [sql,params] of scoped){expect(sql).toContain('u.email_blind_index = $2');expect(sql).toContain('a.restaurant_id = $3');expect(sql).toContain('a.status = $4');expect(sql).not.toMatch(/u\.email\s+ILIKE|u\.email\) ILIKE/);expect(params.slice(0,4)).toEqual(['%member@example.invalid%',userEmailBlindIndex('member@example.invalid'),3,'active']);}
});


test('merchant orders preserve guest contacts and decrypted fallback, exact email filter and tenant scope', async () => {
  const c=makeContact('member@example.invalid','+15550123');
  mockQuery.mockResolvedValueOnce({rows:[access]}).mockResolvedValueOnce({rows:[
    {id:1,restaurant_id:3,guest_email:'guest@example.invalid',guest_phone:'fixture-phone',total_count:2,...joined('order_customer',c,['email','phone'])},
    {id:2,restaurant_id:3,guest_email:null,guest_phone:null,total_count:2,...joined('order_customer',c,['email','phone'])},
  ]});
  const r=await request(app()).get('/orders/3').query({q:'member@example.invalid'});expect(r.status).toBe(200);
  expect(r.body.orders[0]).toEqual(expect.objectContaining({customer_email:'guest@example.invalid',customer_phone:'fixture-phone'}));
  expect(r.body.orders[1]).toEqual(expect.objectContaining({customer_email:'member@example.invalid',customer_phone:'+15550123'}));
  expect(r.body.orders[0]).not.toHaveProperty('registered_customer_email');noMetadata(r.body);
  const [sql,params]=mockQuery.mock.calls.find(([q])=>q.includes('FROM food_orders fo')&&q.includes('GROUP BY fo.id, u.id'));
  expect(sql).toContain('fo.restaurant_id = $1');expect(sql).toContain('u.email_blind_index = $3');expect(sql).not.toMatch(/COALESCE\(u.email|u.email\) ILIKE/);expect(params.slice(0,3)).toEqual([3,'%member@example.invalid%',c.email_blind_index]);
});

test('payroll and labor lists preserve scoped rows and name fallback without contact metadata',async()=>{
  const c=makeContact('staff@example.invalid');
  mockQuery.mockResolvedValueOnce({rows:[{user_id:c.id,name:null,hourly_wage_cents:1440,membership_role:'staff',...joined('staff',c)}]});
  const roster=await payroll.getRoster(42,[8],3);expect(roster[0]).toEqual(expect.objectContaining({name:'staff@example.invalid',hourly_wage_cents:1440}));expect(roster[0]).not.toHaveProperty('staff_contact_email');noMetadata(roster);
  const [sql,params]=mockQuery.mock.calls[0];expect(sql).toContain('bm.business_id = $1');expect(sql).toContain('lm2.location_id=ANY($2::bigint[])');expect(sql).toContain('UNION ALL');expect(sql).not.toMatch(/u\.email\) AS name/);expect(params).toEqual([42,[8],3,8]);
  const db={query:jest.fn().mockResolvedValue({rows:[{id:11,restaurant_id:3,staff_user_id:c.id,staff_name:null,home_location_id:8,borrow_location_id:9,shift_date:'2026-12-26',start_time:'08:00',end_time:'09:00',status:'requested',...joined('staff',c)}]})};
  const borrows=await labor.listBorrows(db,{restaurantId:3,locationIds:[8]});expect(borrows[0]).toEqual(expect.objectContaining({staffName:'staff@example.invalid',staffUserId:c.id}));noMetadata(borrows);expect(db.query.mock.calls[0][0]).toContain('b.restaurant_id = $1');expect(db.query.mock.calls[0][1].slice(0,2)).toEqual([3,[8]]);
});
