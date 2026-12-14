'use strict';
// G19R3-B1 (D-2111): completing an ownership transfer must move the
// owner-keyed rows that still name the former owner, in the same
// transaction as businesses.user_id. food_restaurants.owner_user_id
// drives the owner listing permissions (['*']) and customer message
// routing; business_integrations.production_owner_id is set-once
// through its endpoint, so a stale former owner there was
// uncorrectable. A production owner who is a still-active manager
// keeps the designation: only former-owner and new-owner rows flip.
// Residuals: the entity_links owns graph (read by admin Customer
// 360) closes the former owner's links and grants the successor's
// for the business and each flipped restaurant, and a
// restaurant_brands owner flips only when the brand is the former
// owner's and every restaurant in it belongs to the transferred
// business (a cross-business brand keeps its owner).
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
let bizId, restaurantId, secondRestaurantId, otherBizId, mainBrandId, crossBrandId;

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
    ({ rows: [{ id: restaurantId, brand_id: mainBrandId }] } = await pool.query(
      "INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status) VALUES($1,$2,'Transfer Bistro','active') RETURNING id, brand_id",
      [bizId, former],
    ));
    ({ rows: [{ id: secondRestaurantId }] } = await pool.query(
      "INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status) VALUES($1,$2,'Transfer Bistro Two','active') RETURNING id",
      [bizId, former],
    ));
    // A second business whose restaurant shares a brand with the
    // transferred business's second restaurant: that cross-business
    // brand must keep the former owner, while the main brand (only
    // the first restaurant, all in the transferred business) flips.
    ({ rows: [{ id: otherBizId }] } = await pool.query(
      "INSERT INTO businesses(user_id,business_name,business_kind,business_mode,is_active) VALUES($1,'Other Bistro','restaurant','food',TRUE) RETURNING id",
      [keeper],
    ));
    const { rows: [{ id: otherRestaurantId }] } = await pool.query(
      "INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status) VALUES($1,$2,'Other Bistro','active') RETURNING id",
      [otherBizId, keeper],
    );
    ({ rows: [{ id: crossBrandId }] } = await pool.query(
      "INSERT INTO restaurant_brands(name,slug,owner_user_id,created_by) VALUES('Cross Brand',$1,$2,$2) RETURNING id",
      [`brand-cross-${bizId}-${otherBizId}`, former],
    ));
    await pool.query(
      'UPDATE food_restaurants SET brand_id=$1 WHERE id = ANY($2::bigint[])',
      [crossBrandId, [secondRestaurantId, otherRestaurantId]],
    );
    // The ownership graph as creation minted it: the former owner
    // owns the business and both of its restaurants.
    const { getOrMintEntityId, grantLink } = require('../lib/entityIds');
    const formerPersonId = await getOrMintEntityId(pool, 'person', former);
    await getOrMintEntityId(pool, 'person', successor);
    for (const [type, key] of [['business', bizId], ['restaurant', restaurantId], ['restaurant', secondRestaurantId]]) {
      await grantLink(pool, {
        subjectId: formerPersonId,
        objectId: await getOrMintEntityId(pool, type, key),
        relation: 'owns',
      });
    }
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
    if (otherBizId) await pool.query('UPDATE businesses SET deleted_at=NOW(), is_active=FALSE WHERE id=$1', [otherBizId]);
    await pool.end();
  });

  test('former owner loses owner listing permissions and production ownership; new owner gains both', async () => {
    const before = await listMine(former);
    expect(before).toHaveLength(2);
    expect(before[0].permissions).toEqual(['*']);

    const svc = require('../services/businessOwner/continuityService');
    const transfer = await svc.requestTransfer(bizId, former, { to_user_id: successor, confirm_name: 'Transfer Bistro' });
    const done = await svc.respondTransfer(bizId, successor, transfer.id, true);
    expect(done.status).toBe('completed');
    expect(done.owner_rows_reassigned).toEqual({
      food_restaurants: 2,
      production_owners: 2,
      restaurant_brands: 1,
      entity_links_closed: 3,
      entity_links_granted: 3,
    });

    const { rows: [restaurant] } = await pool.query(
      'SELECT owner_user_id FROM food_restaurants WHERE id=$1', [restaurantId],
    );
    expect(restaurant.owner_user_id).toBe(successor);

    // The permission flip, through the real owner listing: the former
    // owner no longer sees the restaurant at all, and the new owner
    // holds the owner permission set.
    expect(await listMine(former)).toEqual([]);
    const mine = await listMine(successor);
    expect(mine).toHaveLength(2);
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

    // Brand owners: the single-business brand flips to the successor;
    // the cross-business brand keeps the former owner.
    const { rows: brands } = await pool.query(
      'SELECT id, owner_user_id FROM restaurant_brands WHERE id = ANY($1::bigint[]) ORDER BY id',
      [[mainBrandId, crossBrandId]],
    );
    expect(brands).toEqual([
      { id: mainBrandId, owner_user_id: successor },
      { id: crossBrandId, owner_user_id: former },
    ].sort((a, b) => Number(a.id) - Number(b.id)));

    // Ownership graph: the successor now owns the business and both
    // restaurants; the former owner owns none of them, and their
    // closed links remain as history.
    const { rows: currentLinks } = await pool.query(
      `SELECT subj.entity_key AS user_id, obj.entity_type, obj.entity_key
         FROM entity_links l
         JOIN entity_ids subj ON subj.public_id = l.subject_id
         JOIN entity_ids obj ON obj.public_id = l.object_id
        WHERE l.relation = 'owns' AND l.valid_to IS NULL
          AND subj.entity_key = ANY($1::text[])
        ORDER BY obj.entity_type, obj.entity_key`,
      [[former, successor]],
    );
    expect(currentLinks).toEqual([
      { user_id: successor, entity_type: 'business', entity_key: String(bizId) },
      { user_id: successor, entity_type: 'restaurant', entity_key: String(restaurantId) },
      { user_id: successor, entity_type: 'restaurant', entity_key: String(secondRestaurantId) },
    ].sort((a, b) => a.entity_type.localeCompare(b.entity_type)
      || a.entity_key.localeCompare(b.entity_key)));
    const { rows: [{ closed }] } = await pool.query(
      `SELECT COUNT(*)::int AS closed
         FROM entity_links l
         JOIN entity_ids subj ON subj.public_id = l.subject_id
        WHERE l.relation = 'owns' AND l.valid_to IS NOT NULL
          AND subj.entity_key = $1`,
      [former],
    );
    expect(closed).toBe(3);

    // The counts land in the completion audit row, not only the return.
    const { rows: [auditRow] } = await pool.query(
      `SELECT after_state FROM business_audit_log
        WHERE business_id=$1 AND action='business.ownership_transfer.completed'
        ORDER BY id DESC LIMIT 1`,
      [bizId],
    );
    const afterState = typeof auditRow.after_state === 'string'
      ? JSON.parse(auditRow.after_state)
      : auditRow.after_state;
    expect(afterState.owner_rows_reassigned).toEqual(done.owner_rows_reassigned);
  });
});
