'use strict';
// G19R3-B1 (D-2111): completing an ownership transfer must move the
// owner-keyed rows that still name the former owner, in the same
// transaction as businesses.user_id. food_restaurants.owner_user_id
// drives the owner listing permissions (['*']) and customer message
// routing; business_integrations.production_owner_id is set-once
// through its endpoint, so a stale former owner there was
// uncorrectable. A production owner who is a still-active manager
// keeps the designation: only former-owner and new-owner rows flip.
const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const parsed = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || !/^\/(credit_statement_test|pa_g\d+|g56)$/.test(parsed.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
jest.unmock('pg'); jest.unmock('../db'); jest.unmock('../utils/transaction');
const crypto = require('crypto');
const pool = require('../db');
const describeDb = raw ? describe : describe.skip;
const former = crypto.randomUUID(), successor = crypto.randomUUID(), keeper = crypto.randomUUID();
let bizId, restaurantId;

async function listMine(userId) {
  const { listMyRestaurants } = require('../controllers/foodController');
  let body; let failure;
  await listMyRestaurants(
    { user: { id: userId } },
    { json: (payload) => { body = payload; } },
    (err) => { failure = err; },
  );
  if (failure) throw failure;
  return body.restaurants;
}

describeDb('ownership transfer owner rows (G19R3-B1, D-2111)', () => {
  beforeAll(async () => {
    for (const id of [former, successor, keeper]) {
      await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,$2,'x','Own','User','customer',TRUE,TRUE)", [id, `g19b1-${id}@example.invalid`]);
    }
    ({ rows: [{ id: bizId }] } = await pool.query(
      "INSERT INTO businesses(user_id,business_name,business_kind,business_mode,is_active) VALUES($1,'Transfer Bistro','restaurant','food',TRUE) RETURNING id",
      [former],
    ));
    for (const id of [successor, keeper]) {
      await pool.query(
        "INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status) VALUES($1,$2,$3,$4,'manager','active')",
        [bizId, former, id, `g19b1-${id}@x.invalid`],
      );
    }
    ({ rows: [{ id: restaurantId }] } = await pool.query(
      "INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status) VALUES($1,$2,'Transfer Bistro','active') RETURNING id",
      [bizId, former],
    ));
    // Production owners: the former owner, the successor (still recorded
    // with their pre-transfer manager role), and a manager who stays.
    const integrations = [
      ['sms_notifications', former, 'owner'],
      ['slack', successor, 'manager'],
      ['square', keeper, 'manager'],
      ['zapier', null, null],
    ];
    for (const [type, ownerId, role] of integrations) {
      await pool.query(
        `INSERT INTO business_integrations(business_id,integration_type,integration_name,environment,created_by_id,production_owner_id,production_owner_role)
         VALUES($1,$2,$2,'production',$3,$4,$5)`,
        [bizId, type, former, ownerId, role],
      );
    }
  });
  afterAll(async () => {
    // business_audit_log is append-only, so tombstone instead of deleting.
    if (bizId) await pool.query('UPDATE businesses SET deleted_at=NOW(), is_active=FALSE WHERE id=$1', [bizId]);
    await pool.end();
  });

  test('former owner loses owner listing permissions and production ownership; new owner gains both', async () => {
    const before = await listMine(former);
    expect(before).toHaveLength(1);
    expect(before[0].permissions).toEqual(['*']);

    const svc = require('../services/businessOwner/continuityService');
    const transfer = await svc.requestTransfer(bizId, former, { to_user_id: successor, confirm_name: 'Transfer Bistro' });
    const done = await svc.respondTransfer(bizId, successor, transfer.id, true);
    expect(done.status).toBe('completed');
    expect(done.owner_rows_reassigned).toEqual({ food_restaurants: 1, production_owners: 2 });

    const { rows: [restaurant] } = await pool.query(
      'SELECT owner_user_id FROM food_restaurants WHERE id=$1', [restaurantId],
    );
    expect(restaurant.owner_user_id).toBe(successor);

    // The permission flip, through the real owner listing: the former
    // owner no longer sees the restaurant at all, and the new owner
    // holds the owner permission set.
    expect(await listMine(former)).toEqual([]);
    const mine = await listMine(successor);
    expect(mine).toHaveLength(1);
    expect(mine[0].effective_role).toBe('owner');
    expect(mine[0].permissions).toEqual(['*']);

    const { rows } = await pool.query(
      `SELECT integration_type, production_owner_id, production_owner_role
         FROM business_integrations WHERE business_id=$1 ORDER BY integration_type`,
      [bizId],
    );
    expect(rows).toEqual([
      { integration_type: 'slack', production_owner_id: successor, production_owner_role: 'owner' },
      { integration_type: 'sms_notifications', production_owner_id: successor, production_owner_role: 'owner' },
      { integration_type: 'square', production_owner_id: keeper, production_owner_role: 'manager' },
      { integration_type: 'zapier', production_owner_id: null, production_owner_role: null },
    ]);
  });
});
