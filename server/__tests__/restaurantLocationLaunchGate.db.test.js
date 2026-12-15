'use strict';
// Review follow-up (D-2201): no path activates a restaurant location
// before it launched. The default-store trigger creates the first
// location paused, inserts asking for active are born paused, and any
// transition into active without launched_at is refused by the database.

jest.unmock('pg'); jest.unmock('../db');
const crypto = require('crypto');

const raw = process.env.ACCESS_TEST_DATABASE_URL;
const describeDb = raw ? describe : describe.skip;

describeDb('restaurant location launch gate (D-2201)', () => {
  let pool;
  let owner; let businessId;
  const newRestaurant = async () => (await pool.query(
    "INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status) VALUES($1,$2,'Launch gate','active') RETURNING id",
    [businessId, owner],
  )).rows[0].id;
  const locations = async (rid) => (await pool.query('SELECT id, status FROM restaurant_locations WHERE restaurant_id=$1 ORDER BY id', [rid])).rows;
  beforeAll(async () => {
    const parsed = new URL(raw);
    if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) throw new Error('Disposable database required');
    process.env.DATABASE_URL = raw;
    pool = require('../db');
    owner = crypto.randomUUID();
    await pool.query("INSERT INTO users (id,email,password_hash,first_name,last_name,role,email_verified,is_active) VALUES ($1,$2,'x','L','G','customer',TRUE,TRUE)", [owner, `launch-gate-${owner}@example.invalid`]);
    businessId = (await pool.query("INSERT INTO businesses (user_id,business_name) VALUES ($1,'Launch gate biz') RETURNING id", [owner])).rows[0].id;
  });
  afterAll(async () => { if (pool) await pool.end(); });

  test('the first location created by the restaurant trigger is born paused', async () => {
    const rid = await newRestaurant();
    const rows = await locations(rid);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('paused');
  });

  test('an insert that asks for active, or omits status, is born paused', async () => {
    const rid = await newRestaurant();
    const a = (await pool.query("INSERT INTO restaurant_locations(restaurant_id,name,status) VALUES($1,'Asked active','active') RETURNING status", [rid])).rows[0];
    const b = (await pool.query("INSERT INTO restaurant_locations(restaurant_id,name) VALUES($1,'Default') RETURNING status", [rid])).rows[0];
    expect(a.status).toBe('paused');
    expect(b.status).toBe('paused');
  });

  test('a never-launched paused location cannot be activated by a direct status update', async () => {
    const rid = await newRestaurant();
    const [first] = await locations(rid);
    await expect(pool.query("UPDATE restaurant_locations SET status='active' WHERE id=$1", [first.id]))
      .rejects.toThrow(/location_launch_required/);
    expect((await locations(rid))[0].status).toBe('paused');
  });

  test('after launch is recorded the location can be activated, and paused again and reactivated', async () => {
    const rid = await newRestaurant();
    const [first] = await locations(rid);
    await pool.query('INSERT INTO restaurant_location_readiness(location_id, restaurant_id, launched_at) VALUES($1,$2,NOW()) ON CONFLICT (location_id) DO UPDATE SET launched_at=NOW()', [first.id, rid]);
    await pool.query("UPDATE restaurant_locations SET status='active' WHERE id=$1", [first.id]);
    await pool.query("UPDATE restaurant_locations SET status='paused' WHERE id=$1", [first.id]);
    await pool.query("UPDATE restaurant_locations SET status='active' WHERE id=$1", [first.id]);
    expect((await locations(rid))[0].status).toBe('active');
  });

  test('pausing or closing a never-launched location is still allowed', async () => {
    const rid = await newRestaurant();
    const [first] = await locations(rid);
    await pool.query("UPDATE restaurant_locations SET status='closed' WHERE id=$1", [first.id]);
    expect((await locations(rid))[0].status).toBe('closed');
  });
});
