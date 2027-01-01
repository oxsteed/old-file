'use strict';
// Actual native PostgreSQL and mounted real business product/finance routes.
// Only authentication is the synthetic fixture header; all existing tenant,
// member permissions, DB constraints and controller writes remain real.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../middleware/auth',()=>{
 const authenticate=(req,_res,next)=>{req.user={id:req.get('x-fixture-user'),role:'customer',email_verified:true};next();};
 return {...jest.requireActual('../middleware/auth'),authenticate,requireAuth:authenticate,optionalAuth:authenticate};
});
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
jest.mock('../utils/businessInvoiceEmail',()=>({sendBusinessInvoiceEmail:jest.fn().mockResolvedValue({success:true})}));
const id=()=>require('node:crypto').randomUUID(),raw=process.env.BH_FINANCE_TEST_DATABASE_URL;
if(raw){
 const u=new URL(raw);if(process.env.NODE_ENV!=='test'||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/bh_finance_test'||u.search||u.hash)throw Error('Disposable bh_finance_test only');
 process.env.DATABASE_URL=raw;
}else if(process.env.BH_FINANCE_REQUIRE_DB_TESTS==='true')throw Error('Disposable native fixture required');
(raw?describe:describe.skip)('Business Hub native catalog and draft integrity',()=>{
 let pool,app,owner,other,biz,otherBiz,request;
 const row=async(sql,params=[])=> (await pool.query(sql,params)).rows[0];
 const get=(path,actor=owner)=>request(app).get('/api/businesses/'+path).set('x-fixture-user',actor);
 const post=(path,body,key=id(),actor=owner)=>request(app).post('/api/businesses/'+path).set('x-fixture-user',actor).set('Idempotency-Key',key).send(body);
 const put=(path,body,actor=owner)=>request(app).put('/api/businesses/'+path).set('x-fixture-user',actor).send(body);
 beforeAll(async()=>{
  pool=require('../db');expect((await row('SELECT current_database() AS db')).db).toBe('bh_finance_test');
  request=require('supertest');app=require('express')();app.use(require('express').json());
  app.use('/api/businesses',require('../routes/businessProducts'));
  app.use('/api/businesses',require('../routes/businessFinance'));
  app.use('/api/businesses',require('../routes/businesses'));app.use(require('../middleware/errorHandler').errorHandler);
  [owner,other]=[id(),id()];
  for(const uid of [owner,other])await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country) VALUES($1,$2,'synthetic-unusable','Synthetic','Business','customer',true,'HT')",[uid,uid+'@example.invalid']);
  biz=(await row("INSERT INTO businesses(user_id,business_name,currency_code) VALUES($1,'Synthetic finance','HTG') RETURNING id",[owner])).id;
  otherBiz=(await row("INSERT INTO businesses(user_id,business_name,currency_code) VALUES($1,'Synthetic outside','USD') RETURNING id",[other])).id;
 },30000);
 afterAll(async()=>{await pool?.end();});
 test('actual product rows count stock once despite approved reviews, page scope, exact detail and idempotent adjustment',async()=>{
  const create=name=>post(biz+'/products',{name,category:'Synthetic',sku:'SKU-'+name,price:12.34,cost:2});
  const a=await create('A');expect(a.status).toBe(201);
  const p=a.body.data.id;
  const v=await post(biz+'/products/'+p+'/variants',{variantName:'A variant',sku:'VAR-A',stock:7,reorderLevel:2,priceAdjustment:0});
  expect(v.status).toBe(201);const variant=v.body.data.id;
  for(const rating of [4,5])await pool.query("INSERT INTO business_product_reviews(product_id,rating,is_approved) VALUES($1,$2,true)",[p,rating]);
  const b=await create('B');expect(b.status).toBe(201);
  const list=await get(biz+'/products?inStock=true&limit=1');expect(list.status).toBe(200);
  expect(list.body.total).toBe(1);expect(list.body.data[0]).toMatchObject({id:p,totalStock:7,availableStock:7,reviewCount:2,currencyCode:'USD'});
  const detail=await get(biz+'/products/'+p);expect(detail.status).toBe(200);expect(detail.body.data.variants[0]).toMatchObject({id:variant,stock:7});
  const outside=await get(otherBiz+'/products/'+p,other);expect(outside.status).toBe(404);
  const url=biz+'/products/'+p+'/variants/'+variant+'/inventory',requestId=id(),body={quantityChange:3,reason:'Synthetic adjustment',requestId};
  const both=await Promise.all([put(url,body),put(url,body)]);expect(both.map(r=>r.status)).toEqual([200,200]);
  expect((await row('SELECT stock_quantity FROM business_product_inventory WHERE variant_id=$1',[variant])).stock_quantity).toBe(10);
  expect((await row("SELECT count(*)::int AS n FROM business_product_stock_history WHERE variant_id=$1 AND reference_type='hub_manual_adjustment'",[variant])).n).toBe(1);
  expect((await put(url,{...body,quantityChange:4})).status).toBe(409);
  expect((await put(url,{quantityChange:1.5,reason:'Invalid'})).status).toBe(400);
 });
 test('invoice exact creation retries, wrong currency fail closed, zero quantity and partial mixed balance, stale/tax-only edit',async()=>{
  const payload={client_name:'Synthetic payer',due_date:'2099-01-01',line_items:[{description:'Zero line',quantity:0,unit_price:5},{description:'Actual',quantity:2,unit_price:12.34}],invoice_tax_rate:0,status:'draft',expected_currency_code:'HTG'};
  const key=id(),url=biz+'/invoices';
  const both=await Promise.all([post(url,payload,key),post(url,payload,key)]);expect(both.map(r=>r.status).sort()).toEqual([200,201]);
  const a=both[0].body.invoice;expect(Number(a.total)).toBe(24.68);expect(a.currency_code).toBe('HTG');expect(a.create_request_digest).toBeUndefined();
  expect((await post(url,{...payload,client_name:'Changed'},key)).status).toBe(409);
  expect((await post(url,{...payload,expected_currency_code:'USD'})).status).toBe(409);
  const detail=await get(url+'/'+a.id);expect(detail.status).toBe(200);
  const version=detail.body.invoice.payment_review_version;
  const edit=await put(url+'/'+a.id,{invoice_tax_rate:10,expected_edit_version:version});expect(edit.status).toBe(200);expect(Number(edit.body.invoice.total)).toBe(27.15);
  expect((await put(url+'/'+a.id,{notes:'Stale',expected_edit_version:version})).status).toBe(409);
  expect((await put(url+'/'+a.id,{invoice_tax_rate:101})).status).toBe(400);
  // Fixture-only historical invoice observations, not a payment/credit
  // operation: verify read aggregation includes partial and isolates money.
  await pool.query("UPDATE business_invoices SET status='partial',amount_paid=7.15 WHERE id=$1",[a.id]);
  await pool.query("INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,status,total,amount_paid,currency_code) VALUES($1,$2,'SYN-USD','Synthetic outside total','sent',10,0,'USD')",[owner,biz]);
  const listing=await get(url+'?status=partial&search=Synthetic');expect(listing.status).toBe(200);expect(listing.body.invoices).toHaveLength(1);
  expect(listing.body.summary.outstandingByCurrency.map(r=>[r.currency_code,Number(r.outstanding_total)])).toEqual([['HTG',20],['USD',10]]);
  expect(Number(listing.body.summary.partial)).toBe(1);
  expect((await get(otherBiz+'/invoices/'+a.id,other)).status).toBe(404);
 });
 test('quote creation exact replay binds actor/terms and immutable original currency; no public token replay',async()=>{
  const url=biz+'/quotes',key=id(),payload={client_name:'Synthetic',title:'Synthetic quote',line_items:[{description:'Line',quantity:1.5,unit_price_cents:1001}],tax_rate:10,expected_currency_code:'HTG'};
  const responses=await Promise.all([post(url,payload,key),post(url,payload,key)]);expect(responses.map(r=>r.status).sort()).toEqual([200,201]);
  const made=responses.find(r=>r.status===201).body,replay=responses.find(r=>r.status===200).body;
  expect(made).toMatchObject({currency_code:'HTG',total_cents:1652});expect(replay.id).toBe(made.id);expect(replay.token).toBeUndefined();
  expect(replay.create_request_digest).toBeUndefined();expect((await post(url,{...payload,title:'Different'},key)).status).toBe(409);
  expect((await post(url,{...payload,line_items:[{description:'Blank price',quantity:1,unit_price_cents:''}]})).status).toBe(400);
 });
});
