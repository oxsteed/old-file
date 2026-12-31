'use strict';

// Extend the established synthetic Credit fixture without moving or funding
// any money. Used only inside the uniquely scoped disposable compose project.
const { encrypt } = require('../utils/encryption');
const { userContactColumns } = require('../security/contactFields');
const { userContactRead } = require('../security/userContactRead');
const assert = require('node:assert/strict');

// The synthetic 20-byte TOTP seed shared by the isolated admin personas.
// credit-isolated-env.sh writes the same value for local runs; fixtures.seed()
// provisions it here too, because the CI harness seeds users from
// credit-isolated-seed.sql only (which sets no totp_secret) and never runs
// the env script's seed step. The pending-approve helper reads it back
// (decrypt) to complete the checker's TOTP step-up.
const SYNTHETIC_ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const personas = Object.freeze({
  admin: '22222222-2222-4222-8222-222222222222',
  // Distinct checker already seeded by scripts/credit-isolated-seed.sql
  // (role admin, TOTP enrolled); fixtures.seed() below provisions the
  // synthetic TOTP secret the pending-approve helper needs.
  // Maker-checker forbids the requesting super-admin from approving their
  // own queued action.
  checker: '11111111-1111-4111-8111-111111111111',
  restaurant: '33333333-3333-4333-8333-333333333333',
  helper: '44444444-4444-4444-8444-444444444444',
  business: '55555555-5555-4555-8555-555555555555',
  customer: '66666666-6666-4666-8666-666666666666',
  blocked: '88888888-8888-4888-8888-888888888888',
});
// Exact eight IDs and addresses from scripts/credit-isolated-seed.sql.
// Include the second Credit customer even though Media does not act as
// that user: admin listings can encounter every disposable seed identity.
const SEED_EMAILS = Object.freeze({
  [personas.checker]: 'credit-admin@example.test',
  [personas.admin]: 'credit-approver@example.test',
  [personas.restaurant]: 'restaurant-one@example.test',
  [personas.helper]: 'restaurant-two@example.test',
  [personas.business]: 'restaurant-staff@example.test',
  [personas.customer]: 'credit-customer-one@example.test',
  '77777777-7777-4777-8777-777777777777': 'credit-customer-two@example.test',
  [personas.blocked]: 'credit-unauthorized@example.test',
});
async function seedContactColumns(db) {
  const ids = Object.keys(SEED_EMAILS);
  const { rows } = await db.query(
    'SELECT id,email,phone,deleted_at FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
  assert.equal(rows.length, ids.length, 'Run the isolated Credit seed first');
  for (const row of rows) {
    // Refuse any nonfixture contact rather than re-encrypt arbitrary records.
    assert.ok(Object.hasOwn(SEED_EMAILS, row.id) && row.email === SEED_EMAILS[row.id] &&
      row.phone === null && row.deleted_at === null, 'Unexpected isolated Credit fixture contact');
    const c = userContactColumns(row.id, {email: row.email, phone: null});
    const updated = await db.query(
      `UPDATE users SET email=$2,email_encrypted=$3,email_blind_index=$4,
         phone=$5,phone_encrypted=$6,phone_blind_index=$7 WHERE id=$1
       RETURNING id,${userContactRead.project(['email','phone'])}`,
      [row.id,c.email,c.email_encrypted,c.email_blind_index,c.phone,c.phone_encrypted,c.phone_blind_index]);
    assert.equal(updated.rowCount,1,'Isolated Credit seed contact vanished');
    const verified = userContactRead.hydrate(updated.rows[0], ['email','phone']);
    assert.ok(verified.email === SEED_EMAILS[row.id] && verified.phone === null,
      'Isolated Credit fixture contact proof failed');
  }
}
function assertIsolated() {
  const database = new URL(process.env.DATABASE_URL || 'http://invalid');
  if (process.env.MEDIA_TEST_MODE !== 'true' || process.env.NODE_ENV !== 'test'
      || !/^oxsteed-credit-test-[a-z0-9-]+$/.test(process.env.CREDIT_TEST_PROJECT || '')
      || database.hostname !== 'postgres' || database.pathname !== '/oxsteed_db') {
    throw new Error('Media fixtures require the disposable Media compose environment');
  }
}
async function seed(pool) {
  assertIsolated();
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await seedContactColumns(db);
    // The CI harness seeds users from credit-isolated-seed.sql only, which
    // sets no totp_secret, and never runs the env script's TOTP step; without
    // this the pending-approve helper throws 'Isolated checker is missing a
    // TOTP secret'. Idempotent: the same encrypted value is written on
    // every seed (both verifier scripts call seed()).
    await db.query(
      `UPDATE users SET totp_secret = $2, totp_enabled = TRUE WHERE id = $1`,
      [personas.checker, encrypt(SYNTHETIC_ADMIN_TOTP_SECRET, { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: personas.checker })]
    );
    // The disposable verifier reaches authenticated Media routes through the
    // normal Didit middleware. Keep the identity gate and Media publisher
    // flag explicit for every synthetic publisher persona; the production
    // path still obtains these values from Didit and entity review.
    await db.query(`UPDATE users
                       SET is_verified = TRUE,
                           didit_status = 'verified',
                           didit_verified_at = COALESCE(didit_verified_at, NOW())
                     WHERE id = ANY($1::uuid[])`, [[personas.helper, personas.business, personas.restaurant]]);
    await db.query(`INSERT INTO helper_profiles (user_id, profile_slug, service_city, service_state, service_lat, service_lng)
      VALUES ($1,'media-synthetic-helper','Springfield','OH',39.9242,-83.8088)
      ON CONFLICT (user_id) DO UPDATE SET profile_slug=EXCLUDED.profile_slug,
        service_city=EXCLUDED.service_city,service_state=EXCLUDED.service_state,
        service_lat=EXCLUDED.service_lat,service_lng=EXCLUDED.service_lng`, [personas.helper]);
    await db.query(`INSERT INTO businesses (id,user_id,business_name,business_type,is_primary,is_active,is_business_verified,address_city,address_state)
      VALUES (905,$1,'Media Synthetic Business','llc',TRUE,TRUE,TRUE,'Springfield','OH')
      ON CONFLICT (id) DO UPDATE SET is_business_verified=TRUE`, [personas.business]);
    await db.query(`UPDATE food_restaurants SET is_verified=TRUE,latitude=39.9242,longitude=-83.8088 WHERE id=901`);
    await db.query(`INSERT INTO media_actors (owner_user_id,actor_type,business_id,restaurant_id,handle,display_name,verified_kind)
      VALUES ($1,'helper',NULL,NULL,'media-synthetic-helper','Synthetic Helper','identity'),
        ($2,'restaurant',901,901,'media-synthetic-restaurant','Synthetic Restaurant','restaurant'),
        ($3,'business',905,NULL,'media-synthetic-business','Synthetic Business','business')
      ON CONFLICT (handle) DO UPDATE SET verified_kind=EXCLUDED.verified_kind`, [personas.helper, personas.restaurant, personas.business]);
    await db.query(`INSERT INTO user_blocks (blocker_id,blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [personas.blocked, personas.helper]);
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  finally { db.release(); }
}
module.exports = { personas, assertIsolated, seed, SYNTHETIC_ADMIN_TOTP_SECRET };
