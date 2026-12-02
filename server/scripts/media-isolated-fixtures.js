'use strict';

// Extend the established synthetic Credit fixture without moving or funding
// any money. Used only inside the uniquely scoped disposable compose project.
const { encrypt } = require('../utils/encryption');

const personas = Object.freeze({
  admin: '22222222-2222-4222-8222-222222222222',
  // Dec 2 audit batch (A10, D-1103): the media approval needs two distinct
  // admins. The maker is `admin` (super_admin); the checker is the seeded
  // plain admin below, who needs a manage_financials grant to decide the
  // queued action.
  admin2: '11111111-1111-4111-8111-111111111111',
  restaurant: '33333333-3333-4333-8333-333333333333',
  helper: '44444444-4444-4444-8444-444444444444',
  business: '55555555-5555-4555-8555-555555555555',
  customer: '66666666-6666-4666-8666-666666666666',
  blocked: '88888888-8888-4888-8888-888888888888',
});

// Synthetic 20-byte TOTP seed, the same one scripts/credit-isolated-env.sh
// provisions for the isolated admins. Encrypted with the disposable fixture
// key and never used outside the isolated test database; the harness
// computes the checker's fresh step-up code from it.
const SYNTHETIC_ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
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
    const { rows } = await db.query('SELECT id FROM users WHERE id = ANY($1::uuid[])', [Object.values(personas)]);
    if (rows.length !== Object.values(personas).length) throw new Error('Run the isolated Credit seed first');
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
    // Dec 2 audit batch (A10, D-1103): the checker admin needs a
    // manage_financials grant to decide queued oversight actions, and a
    // TOTP secret so the harness can prove the checker's fresh step-up.
    // The isolated env provisions the same secret for local runs; set it
    // here too, so the harness is self-contained in CI, where the env
    // script's seed step does not run.
    await db.query(`INSERT INTO admin_permission_grants (grantor_id, grantee_id, permissions, expires_at)
      SELECT $1, $2, '["manage_financials"]'::jsonb, NOW() + interval '1 day'
      WHERE NOT EXISTS (SELECT 1 FROM admin_permission_grants
        WHERE grantee_id = $2 AND permissions @> '["manage_financials"]'::jsonb
          AND expires_at > NOW() AND revoked_at IS NULL)`, [personas.admin, personas.admin2]);
    await db.query('UPDATE users SET totp_secret = $1, totp_enabled = TRUE WHERE id = $2',
      [encrypt(SYNTHETIC_ADMIN_TOTP_SECRET), personas.admin2]);
    await db.query(`INSERT INTO user_blocks (blocker_id,blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [personas.blocked, personas.helper]);
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  finally { db.release(); }
}
module.exports = { personas, SYNTHETIC_ADMIN_TOTP_SECRET, assertIsolated, seed };
