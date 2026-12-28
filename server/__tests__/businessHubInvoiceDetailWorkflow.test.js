'use strict';
const express = require('express');
const request = require('supertest');
jest.mock('../middleware/auth', () => {
  const real = jest.requireActual('../middleware/auth');
  const fixtureAuth = (req, _res, next) => { req.user = {id:req.get('x-fixture-user'),role:'customer',email_verified:true}; next(); };
  return {...real,authenticate:fixtureAuth,optionalAuth:fixtureAuth};
});
jest.mock('../utils/businessListRestaurantEnrichment',()=>({enrichBusinessesWithRestaurantFields:jest.fn(async (_db,rows)=>rows)}));
const { mockQuery, resetMocks } = require('./setup');
const router = require('../routes/businesses');
const app = express();
app.use(express.json());app.use('/api/businesses',router);
const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual scoped invoice detail and metadata-only update preserve stored lines/totals; expired managed membership denied',async()=>{
  const {PGlite}=require(modulePath),db=new PGlite();
  try {
    await db.exec(`
      CREATE TABLE businesses(id bigint PRIMARY KEY,user_id text,business_name text,is_primary bool,tax_rate numeric,is_active bool,deleted_at timestamptz,business_type text,description text,website text,phone text,logo_url text,is_listed bool,business_kind text,business_mode text,setup_status text,currency_code text,address_country text);
      INSERT INTO businesses(id,user_id,business_name,is_primary,tax_rate,is_active,currency_code) VALUES(1,'owner1','Fixture One',true,0,true,'KWD'),(2,'owner2','Fixture Two',true,0,true,'USD');
      CREATE TABLE users(id text PRIMARY KEY,first_name text,last_name text);
      INSERT INTO users VALUES('owner1','Fixture','One'),('owner2','Fixture','Two');
      CREATE TABLE business_members(id bigint,business_id bigint,member_id text,owner_id text,role text,status text,access_valid_until timestamptz,accepted_at timestamptz);
      INSERT INTO business_members VALUES(1,1,'reader','owner1','representative','active',now()+interval '1 day',now()),(2,2,'reader','owner2','representative','active',now()-interval '1 day',now());
      CREATE TABLE team_roles(id bigint,code text);INSERT INTO team_roles VALUES(1,'representative');
      CREATE TABLE team_permissions(id bigint,code text);INSERT INTO team_permissions VALUES(1,'payments.view'),(2,'invoices.create');
      CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);INSERT INTO team_role_permissions VALUES(1,1,true);
      CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
      CREATE TABLE business_invoices(id bigint,business_id bigint,user_id text,invoice_number text,client_name text,client_email text,client_company text,status text,due_date date,subtotal numeric(12,2),total numeric(12,2),amount_paid numeric(12,2),invoice_tax_rate numeric(5,2),tax_amount numeric(12,2),currency_code text,notes text,line_items jsonb,sent_at timestamptz,paid_at timestamptz,updated_at timestamptz);
      INSERT INTO business_invoices VALUES
        (1,1,'owner1','DRAFT','Fixture draft',null,null,'draft','2026-12-29',23.68,23.68,0,0,0,'KWD','Original','[{"description":"Original item","quantity":2,"unit_price":12.34,"type":"item","amount":24.68},{"description":"Original discount","quantity":1,"unit_price":1,"type":"discount","amount":1}]',null,null,now()),
        (2,1,'owner1','SENT','Fixture sent',null,null,'sent','2026-12-29',23.68,23.68,0,0,0,'KWD','Original','[{"description":"Original item","quantity":2,"unit_price":12.34,"type":"item","amount":24.68},{"description":"Original discount","quantity":1,"unit_price":1,"type":"discount","amount":1}]',now(),null,now()),
        (3,2,'owner2','OTHER','Other tenant',null,null,'draft','2026-12-29',100,100,0,0,0,'USD','Private','[]',null,null,now());
    `);
    resetMocks();mockQuery.mockImplementation((q,p)=>db.query(q,p));
    const get=(user,path)=>request(app).get('/api/businesses'+path).set('x-fixture-user',user);
    const put=(user,path,body)=>request(app).put('/api/businesses'+path).set('x-fixture-user',user).send(body);
    const managed=await get('reader','/managed').expect(200);
    expect(managed.body.businesses.map(b=>Number(b.id))).toEqual([1]);
    const before = (await get('reader','/1/invoices/1').expect(200)).body.invoice;
    expect(before.line_items).toHaveLength(2);
    expect(before.currencyMinorUnits).toBe(3);
    await get('reader','/2/invoices/3').expect(404);
    await get('owner1','/1/invoices/3').expect(404);
    await put('reader','/1/invoices/1',{notes:'Not permitted'}).expect(403);
    const draft = (await put('owner1','/1/invoices/1',{client_name:'Metadata only',notes:'Updated draft'}).expect(200)).body.invoice;
    expect(draft.line_items).toEqual(before.line_items);
    expect(draft.total).toBe(before.total);
    expect(draft.status).toBe('draft');
    expect(draft.sent_at).toBeNull();
    const sentBefore=(await get('owner1','/1/invoices/2').expect(200)).body.invoice;
    const sent=(await put('owner1','/1/invoices/2',{notes:'Sent metadata only'}).expect(200)).body.invoice;
    expect(sent.line_items).toEqual(sentBefore.line_items);
    expect(sent.total).toEqual(sentBefore.total);
    expect(sent.status).toBe('sent');
    expect(sent.sent_at).toEqual(sentBefore.sent_at);
    await put('owner1','/1/invoices/2',{line_items:[{description:'Wrong',quantity:1,unit_price:1}]}).expect(400);
    const after=(await get('owner1','/1/invoices/2').expect(200)).body.invoice;
    expect(after.line_items).toEqual(sentBefore.line_items);
    expect(after.amount_paid).toEqual(sentBefore.amount_paid);
    expect(after.paid_at).toBeNull();
  }finally{await db.close();}
},30000);
