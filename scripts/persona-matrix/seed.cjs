'use strict';

/**
 * Seeded persona fixtures: plan, apply, cleanup.
 *
 * Apply is schema-tolerant on purpose: it introspects information_schema
 * and inserts only allowlisted columns that exist, reporting each leg
 * as seeded or skipped-with-reason. A migration that renames a column
 * degrades one leg loudly in the receipt instead of corrupting a run
 * or silently seeding nothing.
 *
 * Harmless by construction:
 *  - restaurant seeded status 'active' so tenant workspaces resolve,
 *    but discovery_status 'internal_only' and is_accepting_orders_now
 *    false, with no menu: never publicly listed, never orderable
 *    (D-2530; the earlier 'draft' shape hid it from its own tenant),
 *  - station seeded 'pending_training' with zero bond and no inventory
 *    rows (no money exists to move),
 *  - one marked notification per authenticated persona so right-person
 *    and wrong-person inbox assertions have something to find,
 *  - admin seeded without TOTP: the TOTP hard-block is itself a
 *    permission assertion; enrolling TOTP is an operator step.
 *
 * Cleanup deletes only marked rows, in FK-safe order (credit_stations
 * references users ON DELETE RESTRICT, so stations go before users).
 */

const {
  MARKER_DOMAIN, assertRunId, marker, authenticatedPersonas,
  personaEmail, personaUserId,
} = require('./personas.cjs');
const { assertDisposableDatabase } = require('./guard.cjs');

function buildSeedPlan(runId) {
  assertRunId(runId);
  const m = marker(runId);
  const users = authenticatedPersonas().map((p) => ({
    personaId: p.id,
    id: personaUserId(runId, p.id),
    email: personaEmail(runId, p.id),
    first_name: p.firstName,
    last_name: p.lastName,
    role: p.role,
    locale: p.locale,
  }));
  const byPersona = Object.fromEntries(users.map((u) => [u.personaId, u]));
  return {
    runId,
    marker: m,
    users,
    businesses: [
      { personaId: 'business', user_id: byPersona.business.id,
        business_name: `${m} Business`, business_type: 'llc', is_primary: true, is_active: true },
      { personaId: 'restaurant-owner', user_id: byPersona['restaurant-owner'].id,
        business_name: `${m} Restaurant Business`, business_type: 'llc', is_primary: true, is_active: true },
    ],
    restaurant: {
      personaId: 'restaurant-owner',
      owner_user_id: byPersona['restaurant-owner'].id,
      slug: `persona-matrix-${runId}`,
      display_name: `${m} Restaurant`,
      status: 'active',
      discovery_status: 'internal_only',
      is_accepting_orders_now: false,
      address_country: 'US',
      timezone: 'UTC',
      currency_code: 'USD',
    },
    station: {
      personaId: 'station',
      owner_user_id: byPersona.station.id,
      name: `${m} Station`,
      country_code: 'US',
      tier: 'starter',
      status: 'pending_training',
      bond_minor: 0,
      bond_currency: 'USD',
    },
    // D-2531: tenant linkage through business_members, the same table
    // runner workspaces and listMyRestaurants authorize from. Manager
    // gets the manager role; employee/runner are representatives.
    // invite_email carries the marker domain so cleanup is marked-only.
    linkage: [
      { personaId: 'manager', member_id: byPersona.manager.id, role: 'manager' },
      { personaId: 'employee', member_id: byPersona.employee.id, role: 'representative' },
      { personaId: 'runner', member_id: byPersona.runner.id, role: 'representative' },
    ].map((l) => ({
      ...l,
      owner_id: byPersona['restaurant-owner'].id,
      invite_email: personaEmail(runId, l.personaId),
      status: 'active',
    })),
    notifications: users.map((u) => ({
      personaId: u.personaId,
      user_id: u.id,
      type: 'persona_matrix_probe',
      title: `${m} probe for ${u.personaId}`,
      body: `${m} Right-person notification probe for ${u.personaId}. Harmless test data; safe to delete.`,
      data: { personaMatrix: { runId, personaId: u.personaId } },
      is_read: false,
    })),
  };
}

// Allowlisted columns per table. Values come from the plan plus the
// password hash; anything not listed here is never written.
const USER_COLUMNS = [
  'id', 'email', 'password_hash', 'first_name', 'last_name', 'role',
  'email_verified', 'is_active', 'totp_enabled', 'preferred_language',
  'terms_accepted', 'onboarding_status', 'onboarding_completed',
  'contact_completed', 'profile_completed', 'tier_selected', 'w9_completed',
];
const BUSINESS_COLUMNS = ['user_id', 'business_name', 'business_type', 'is_primary', 'is_active'];
const RESTAURANT_COLUMNS = [
  'business_id', 'owner_user_id', 'slug', 'display_name', 'status',
  'discovery_status', 'is_accepting_orders_now',
  'address_country', 'timezone', 'currency_code',
];
const LINKAGE_COLUMNS = ['business_id', 'owner_id', 'member_id', 'role', 'invite_email', 'status'];
const STATION_COLUMNS = [
  'owner_user_id', 'name', 'country_code', 'tier', 'status', 'bond_minor', 'bond_currency',
];
const NOTIFICATION_COLUMNS = ['user_id', 'type', 'title', 'body', 'data', 'is_read'];

async function existingColumns(query, table) {
  const { rows } = await query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1`,
    [table],
  );
  return new Set(rows.map((r) => r.column_name));
}

function pickColumns(allowlist, existing, values) {
  const cols = allowlist.filter((c) => existing.has(c) && values[c] !== undefined);
  return { cols, params: cols.map((c) => values[c]) };
}

async function insertRow(query, table, allowlist, existing, values, conflictClause = '') {
  const { cols, params } = pickColumns(allowlist, existing, values);
  if (cols.length === 0) return { skipped: `no allowlisted columns exist on ${table}` };
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await query(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders}) ${conflictClause} RETURNING *`,
    params,
  );
  return { row: rows[0] || null, cols };
}

/**
 * Apply the seed plan through an injected query function
 * (text, params) => Promise<{rows, rowCount}> so unit tests can prove
 * the SQL shape without a database.
 */
async function applySeed({ runId, passwordHash, query }) {
  if (!passwordHash) throw new Error('applySeed requires a passwordHash (bcrypt)');
  const plan = buildSeedPlan(runId);
  const legs = [];

  const userCols = await existingColumns(query, 'users');
  if (userCols.size === 0) throw new Error('users table not found; is the database migrated?');
  for (const user of plan.users) {
    // D-2535: re-seeding rotates password_hash, so the manifest the
    // operator holds always matches the stored credential.
    const result = await insertRow(query, 'users', USER_COLUMNS, userCols, {
      ...user,
      password_hash: passwordHash,
      email_verified: true,
      is_active: true,
      totp_enabled: false,
      preferred_language: user.locale || 'en',
      terms_accepted: true,
      onboarding_status: 'onboarding_complete',
      onboarding_completed: true,
      contact_completed: true,
      profile_completed: true,
      tier_selected: true,
      w9_completed: true,
    }, 'ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, role = EXCLUDED.role, is_active = TRUE, password_hash = EXCLUDED.password_hash, preferred_language = EXCLUDED.preferred_language');
    legs.push({ leg: `user:${user.personaId}`, status: result.skipped ? 'skipped' : 'seeded', reason: result.skipped || null });
  }

  const businessIds = {};
  const businessCols = await existingColumns(query, 'businesses');
  for (const business of plan.businesses) {
    if (businessCols.size === 0) {
      legs.push({ leg: `business:${business.personaId}`, status: 'skipped', reason: 'businesses table not found' });
      continue;
    }
    // Idempotent per run: reuse the marked business if it already exists.
    const found = await query(
      'SELECT id FROM businesses WHERE user_id = $1 AND business_name = $2 LIMIT 1',
      [business.user_id, business.business_name],
    );
    if (found.rows[0]) {
      businessIds[business.personaId] = found.rows[0].id;
      legs.push({ leg: `business:${business.personaId}`, status: 'seeded', reason: 'already existed' });
      continue;
    }
    const result = await insertRow(query, 'businesses', BUSINESS_COLUMNS, businessCols, business);
    businessIds[business.personaId] = result.row ? result.row.id : null;
    legs.push({ leg: `business:${business.personaId}`, status: result.skipped ? 'skipped' : 'seeded', reason: result.skipped || null });
  }

  let restaurantId = null;
  const restaurantCols = await existingColumns(query, 'food_restaurants');
  if (restaurantCols.size === 0 || !businessIds['restaurant-owner']) {
    legs.push({
      leg: 'restaurant', status: 'skipped',
      reason: restaurantCols.size === 0 ? 'food_restaurants table not found' : 'restaurant business leg did not seed',
    });
  } else {
    const found = await query('SELECT id FROM food_restaurants WHERE slug = $1 LIMIT 1', [plan.restaurant.slug]);
    if (found.rows[0]) {
      restaurantId = found.rows[0].id;
      legs.push({ leg: 'restaurant', status: 'seeded', reason: 'already existed' });
    } else {
      const result = await insertRow(query, 'food_restaurants', RESTAURANT_COLUMNS, restaurantCols, {
        ...plan.restaurant, business_id: businessIds['restaurant-owner'],
      });
      restaurantId = result.row ? result.row.id : null;
      legs.push({ leg: 'restaurant', status: result.skipped ? 'skipped' : 'seeded', reason: result.skipped || null });
    }
  }

  let stationId = null;
  const stationCols = await existingColumns(query, 'credit_stations');
  if (stationCols.size === 0) {
    legs.push({ leg: 'station', status: 'skipped', reason: 'credit_stations table not found' });
  } else {
    const found = await query(
      'SELECT id FROM credit_stations WHERE owner_user_id = $1 AND name = $2 LIMIT 1',
      [plan.station.owner_user_id, plan.station.name],
    );
    if (found.rows[0]) {
      stationId = found.rows[0].id;
      legs.push({ leg: 'station', status: 'seeded', reason: 'already existed' });
    } else {
      const result = await insertRow(query, 'credit_stations', STATION_COLUMNS, stationCols, plan.station);
      stationId = result.row ? result.row.id : null;
      legs.push({ leg: 'station', status: result.skipped ? 'skipped' : 'seeded', reason: result.skipped || null });
    }
  }

  const notificationIds = {};
  const notificationCols = await existingColumns(query, 'notifications');
  for (const notification of plan.notifications) {
    if (notificationCols.size === 0) {
      legs.push({ leg: `notification:${notification.personaId}`, status: 'skipped', reason: 'notifications table not found' });
      continue;
    }
    const found = await query(
      'SELECT id FROM notifications WHERE user_id = $1 AND title = $2 LIMIT 1',
      [notification.user_id, notification.title],
    );
    if (found.rows[0]) {
      notificationIds[notification.personaId] = found.rows[0].id;
      legs.push({ leg: `notification:${notification.personaId}`, status: 'seeded', reason: 'already existed' });
      continue;
    }
    const result = await insertRow(query, 'notifications', NOTIFICATION_COLUMNS, notificationCols, {
      ...notification, data: JSON.stringify(notification.data),
    });
    if (result.row) notificationIds[notification.personaId] = result.row.id;
    legs.push({ leg: `notification:${notification.personaId}`, status: result.skipped ? 'skipped' : 'seeded', reason: result.skipped || null });
  }

  const linkageCols = await existingColumns(query, 'business_members');
  for (const link of plan.linkage) {
    if (linkageCols.size === 0 || !businessIds['restaurant-owner']) {
      legs.push({
        leg: `linkage:${link.personaId}`, status: 'skipped',
        reason: linkageCols.size === 0
          ? 'business_members table not found'
          : 'restaurant business leg did not seed',
      });
      continue;
    }
    const found = await query(
      'SELECT id FROM business_members WHERE business_id = $1 AND member_id = $2 LIMIT 1',
      [businessIds['restaurant-owner'], link.member_id],
    );
    if (found.rows[0]) {
      legs.push({ leg: `linkage:${link.personaId}`, status: 'seeded', reason: 'already existed' });
      continue;
    }
    const result = await insertRow(query, 'business_members', LINKAGE_COLUMNS, linkageCols, {
      ...link, business_id: businessIds['restaurant-owner'],
    });
    legs.push({
      leg: `linkage:${link.personaId}`,
      status: result.skipped ? 'skipped' : 'seeded',
      reason: result.skipped || null,
    });
  }

  return {
    plan,
    legs,
    ids: { businessIds, restaurantId, stationId, notificationIds },
  };
}

/**
 * Delete only this run's marked rows, FK-safe order. Every statement
 * is scoped by the run marker or the marker email domain plus run id;
 * nothing here can match unmarked data.
 */
async function cleanupSeed({ runId, query }) {
  assertRunId(runId);
  const m = marker(runId);
  const emailPattern = `${runId}.%@${MARKER_DOMAIN}`;
  const statements = [
    ['notifications', 'DELETE FROM notifications WHERE title LIKE $1', [`${m}%`]],
    ['business_members', 'DELETE FROM business_members WHERE invite_email LIKE $1', [emailPattern]],
    ['credit_stations', 'DELETE FROM credit_stations WHERE name LIKE $1', [`${m}%`]],
    ['food_restaurants', 'DELETE FROM food_restaurants WHERE display_name LIKE $1', [`${m}%`]],
    ['businesses', 'DELETE FROM businesses WHERE business_name LIKE $1', [`${m}%`]],
    ['users', 'DELETE FROM users WHERE email LIKE $1', [emailPattern]],
  ];
  const results = [];
  for (const [table, sql, params] of statements) {
    const cols = await existingColumns(query, table);
    if (cols.size === 0) {
      results.push({ table, status: 'skipped', reason: 'table not found', deleted: 0 });
      continue;
    }
    try {
      const { rowCount } = await query(sql, params);
      results.push({ table, status: 'cleaned', deleted: rowCount ?? 0 });
    } catch (err) {
      // One blocked table must not hide the rest of the cleanup
      // receipt; the CLI exits nonzero when any leg failed.
      results.push({ table, status: 'failed', deleted: 0, reason: err.message });
    }
  }
  return results;
}

// D-2535: the manifest holds the seed password. Refuse a path inside
// this repository (a committed manifest is a committed credential) and
// refuse symlinks; permissions are forced to 0600 on every write.
function assertManifestPath(manifestPath) {
  const fs = require('fs');
  const path = require('path');
  const resolved = path.resolve(manifestPath);
  const repoRoot = path.resolve(__dirname, '..', '..');
  if (resolved === repoRoot || resolved.startsWith(`${repoRoot}${path.sep}`)) {
    throw new Error(`persona-matrix manifest must live outside the repository: ${resolved}`);
  }
  try {
    if (fs.lstatSync(resolved).isSymbolicLink()) {
      throw new Error(`persona-matrix manifest path is a symlink: ${resolved}`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return resolved;
}

function loadServerDependency(name) {
  try {
    return require(name);
  } catch {
    return require(require('path').join(__dirname, '..', '..', 'server', 'node_modules', name));
  }
}

async function cli(argv) {
  const [command, ...rest] = argv;
  const arg = (flag) => {
    const i = rest.indexOf(flag);
    return i >= 0 ? rest[i + 1] : null;
  };
  const runId = assertRunId(arg('--run-id') || '');
  const target = assertDisposableDatabase(process.env.DATABASE_URL);
  const { Client } = loadServerDependency('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const query = (text, params) => client.query(text, params);
  try {
    if (command === 'seed') {
      const crypto = require('crypto');
      const password = process.env.PERSONA_MATRIX_PASSWORD
        || crypto.randomBytes(18).toString('base64url');
      let passwordHash = process.env.PERSONA_MATRIX_PASSWORD_HASH;
      if (!passwordHash) {
        const bcrypt = loadServerDependency('bcrypt');
        passwordHash = await bcrypt.hash(password, 10);
      }
      const { plan, legs, ids } = await applySeed({ runId, passwordHash, query });
      const manifestPath = assertManifestPath(arg('--manifest') || `/tmp/persona-matrix-${runId}.json`);
      const manifest = {
        runId,
        marker: plan.marker,
        password: process.env.PERSONA_MATRIX_PASSWORD_HASH ? null : password,
        personas: plan.users.map((u) => ({
          personaId: u.personaId, userId: u.id, email: u.email, role: u.role, locale: u.locale,
        })),
        ids,
        legs,
      };
      const fs = require('fs');
      fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
      fs.chmodSync(manifestPath, 0o600);
      console.log(JSON.stringify({ command, target, runId, manifestPath, legs }, null, 2));
      console.error('Manifest contains the seed password. Keep it out of git; delete after cleanup.');
    } else if (command === 'cleanup') {
      const results = await cleanupSeed({ runId, query });
      console.log(JSON.stringify({ command, target, runId, results }, null, 2));
      if (results.some((r) => r.status === 'failed')) process.exitCode = 1;
    } else {
      throw new Error('Usage: node scripts/persona-matrix/seed.cjs seed|cleanup --run-id <id> [--manifest <path>]');
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  cli(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { buildSeedPlan, applySeed, cleanupSeed, assertManifestPath };
