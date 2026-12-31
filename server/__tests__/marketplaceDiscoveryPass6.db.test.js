'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');
// MP51–53: real migrated PostgreSQL and actual public/admin routes. The
// only destructive setup is explicitly confined to a disposable audit DB.
jest.unmock('pg');
const database = process.env.PUBLIC_AUDIT_TEST_DATABASE_URL || '';
const disposableName = /^\/pass6_public_(?:test|[a-f0-9]{16})$/;
if (database) {
  const url = new URL(database);
  if (process.env.NODE_ENV !== 'test' || !['postgres:', 'postgresql:'].includes(url.protocol)
      || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.username !== 'oxsteed'
      || !disposableName.test(url.pathname) || url.hash
      || [...url.searchParams].some(([key,value])=>key!=='sslmode'||value!=='disable')) {
    throw new Error('Public audit DB must be an explicit owned loopback pass6_public_test or pass6_public_<16 hex> disposable database');
  }
  process.env.DATABASE_URL = database;
}
const describeDb = database ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

test('public audit native fixture is explicitly opt-in', () => {
  expect(!database || disposableName.test(new URL(database).pathname)).toBe(true);
});

describeDb('marketplace discovery on migrated PostgreSQL (MP51/52/53)', () => {
  let pool, app, admin, first, second, productA, productB;
  const auth = (call, user) => call.set('Authorization', `Bearer ${require('../middleware/auth').generateTokens(user).accessToken}`);
  const stats = () => auth(request(app).get('/api/admin/products/stats'), admin);
  const reviews = (id, query = '') => request(app).get(`/api/marketplace/products/${id}/reviews${query}`);
  async function user(role) {
    const id = crypto.randomUUID(), email = `${id}@example.invalid`;
    await pool.query(`INSERT INTO users (id,email,password_hash,first_name,last_name,role,email_verified,is_active,totp_enabled,onboarding_completed,
        email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
      VALUES ($1,$2,'synthetic','Public','Fixture',$3,TRUE,TRUE,TRUE,TRUE,$4,$5,$6,$7)`,[id,email,role,...fixtureContactParams(id,email)]);
    return {id,email,role};
  }
  async function product(name, category, price, rating, count, carts) {
    const {rows,rowCount}=await pool.query(`INSERT INTO marketplace_products (name,category,price_cents,currency,avg_rating,rating_count,in_carts_count,is_active,is_available)
      VALUES ($1,$2,$3,'USD',$4,$5,$6,TRUE,TRUE) RETURNING id`,[name,category,price,rating,count,carts]);
    expect(rowCount).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    return rows[0].id;
  }
  // MP51 and MP52 must have valid product fixtures even if a previous
  // MP53 assertion fails before creating them. Never hide a seed error.
  async function ensureProducts() {
    if (!productA) productA=await product('Public drill','tools',1000,5,1,2);
    if (!productB) productB=await product('Public supplies','materials',2000,3,3,5);
    expect(productA).not.toBe(productB);
  }
  beforeAll(async () => {
    pool=require('../db');
    expect((await pool.query('SELECT current_database() AS name')).rows[0].name).toBe(new URL(database).pathname.slice(1));
    const cols=(await pool.query(`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('marketplace_products','helper_profiles','user_skills')`)).rows;
    expect(cols).toContainEqual({table_name:'helper_profiles',column_name:'completed_jobs_count'});
    expect(cols).not.toContainEqual({table_name:'helper_profiles',column_name:'jobs_completed'});
    expect(cols).not.toContainEqual({table_name:'user_skills',column_name:'skill_id'});
    expect(cols).not.toContainEqual({table_name:'marketplace_products',column_name:'rating'});
    // Only migration 662's internal kit SKUs belong to this empty-catalog
    // setup. Cascading a table reset would reach immutable Hub custody
    // history even in an empty clone. Leave its guards and all other rows intact.
    await pool.query(`DELETE FROM marketplace_products p
      WHERE p.source = 'internal' AND p.business_product_id IS NULL
        AND EXISTS (SELECT 1 FROM job_kit_definitions k WHERE k.sku = p.sku)`);
    admin=await user('super_admin'); first=await user('helper'); second=await user('helper');
    app=express();app.use(express.json());app.use(require('../middleware/auth').parseAuthIdentity);
    app.use('/api/marketplace/products',require('../routes/marketplaceProducts'));
    app.use('/api/admin/products',require('../routes/adminProducts'));
    app.use(require('../middleware/errorHandler').errorHandler);
  });
  afterAll(async()=>{if(pool)await pool.end()});

  test('MP53 empty and weighted rating summary preserve other aggregates and auth',async()=>{
    expect((await request(app).get('/api/admin/products/stats')).status).toBe(401);
    expect((await auth(request(app).get('/api/admin/products/stats'),first)).status).toBe(403);
    const empty=await stats();expect(empty.status).toBe(200);
    expect(Number(empty.body.data.total_products)).toBe(0);
    expect(empty.body.data.avg_rating).toBeNull();expect(empty.body.data.avg_price_cents).toBeNull();
    await ensureProducts();
    const filled=await stats();expect(filled.status).toBe(200);
    expect(Number(filled.body.data.total_products)).toBe(2);
    expect(Number(filled.body.data.avg_price_cents)).toBe(1500);
    expect(Number(filled.body.data.avg_rating)).toBe(3.5);
    expect(Number(filled.body.data.total_in_carts)).toBe(7);
    expect(Number(filled.body.data.total_categories)).toBe(2);
  });

  test('MP51 recommendations use canonical active name mapping, isolated per actor',async()=>{
    await ensureProducts();
    const tag=crypto.randomUUID().slice(0,8);
    const [a,b,disabled]=await Promise.all([
      pool.query(`INSERT INTO skills_lookup (name,is_active) VALUES ($1,TRUE) RETURNING id`,[`Audit ${tag} Alpha`]),
      pool.query(`INSERT INTO skills_lookup (name,is_active) VALUES ($1,TRUE) RETURNING id`,[`Audit ${tag} Beta`]),
      pool.query(`INSERT INTO skills_lookup (name,is_active) VALUES ($1,FALSE) RETURNING id`,[`audit ${tag} alpha`]),
    ]);
    await pool.query('INSERT INTO user_skills (user_id,skill_name) VALUES ($1,$2),($1,$3),($4,$5)',[first.id,`  AUDIT ${tag.toUpperCase()} ALPHA  `,`Audit ${tag} Alpha`,second.id,`Audit ${tag} Beta`]);
    await pool.query('INSERT INTO marketplace_product_skills (product_id,skill_id) VALUES ($1,$2),($3,$4),($3,$5)',[productA,a.rows[0].id,productB,b.rows[0].id,disabled.rows[0].id]);
    const get=who=>auth(request(app).get('/api/marketplace/products/recommended'),who);
    const alpha=await get(first);expect(alpha.status).toBe(200);expect(alpha.body.data.map(p=>p.id)).toEqual([productA]);expect(Number(alpha.body.data[0].matching_skills)).toBe(1);
    const beta=await get(second);expect(beta.status).toBe(200);expect(beta.body.data.map(p=>p.id)).toEqual([productB]);
    expect((await request(app).get('/api/marketplace/products/recommended')).status).toBe(401);
    const browse=await request(app).get('/api/marketplace/products/browse');expect(browse.status).toBe(200);expect(browse.body.data).toHaveLength(2);
  });

  test('MP52 empty, profiled and unprofiled reviews preserve public shape and paging',async()=>{
    await ensureProducts();
    const empty=await reviews(productB);expect(empty.status).toBe(200);expect(empty.body.data).toEqual([]);expect(empty.body.pagination.total).toBe(0);
    await pool.query('INSERT INTO helper_profiles (user_id,completed_jobs_count) VALUES ($1,9)',[first.id]);
    // Preserve the verified-purchase trigger: give each synthetic reviewer
    // a fully paid/delivered order for this product older than one day.
    for(const buyer of [first,second]) {
      const {rows:[order]}=await pool.query(`INSERT INTO marketplace_orders
        (customer_id,total_cents,subtotal_cents,status,payment_method,fulfillment_method,currency_code,shipping_address,created_at,completed_at,delivered_at)
        VALUES ($1,1000,1000,'completed','card','pickup','USD','{}'::jsonb,NOW()-INTERVAL '3 days',NOW()-INTERVAL '2 days',NOW()-INTERVAL '2 days') RETURNING id`,[buyer.id]);
      await pool.query(`INSERT INTO marketplace_order_items (order_id,product_id,quantity,unit_price_cents,total_price_cents,fulfilled_quantity)
        VALUES ($1,$2,1,1000,1000,1)`,[order.id,productA]);
      await pool.query(`INSERT INTO marketplace_transactions (order_id,payment_intent_id,amount_cents,currency,status,completed_at)
        VALUES ($1,$2,1000,'usd','succeeded',NOW()-INTERVAL '3 days')`,[order.id,`pi_synthetic_${crypto.randomUUID()}`]);
    }

    await pool.query('INSERT INTO product_reviews (product_id,helper_id,rating,review_text,helpful_count) VALUES ($1,$2,5,$3,2),($1,$4,3,$5,1)',[productA,first.id,'Synthetic profiled review',second.id,'Synthetic unprofiled review']);
    const firstPage=await reviews(productA,'?page=1&limit=1');expect(firstPage.status).toBe(200);expect(firstPage.body.pagination).toEqual({page:1,limit:1,total:2,hasMore:true});expect(firstPage.body.data[0].helper_info.jobs_completed).toBe(9);
    const secondPage=await reviews(productA,'?page=2&limit=1');expect(secondPage.status).toBe(200);expect(secondPage.body.pagination.hasMore).toBe(false);expect(secondPage.body.data[0].helper_info).toEqual({id:null,avg_rating:null,jobs_completed:null});
    expect((await reviews(productA,'?page=0&limit=1')).status).toBe(400);
  });
});
