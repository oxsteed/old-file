'use strict';

// Opt-in only: an independent, freshly created PG16 fixture must already
// have ALL migrations, the practice ACL installer, two synthetic worlds and
// a private database comment marker. Never accepts DATABASE_URL or a live
// application DSN as a fallback. No connection is made when invoked normally.
const assert = require('node:assert/strict');
const DATABASE = 'practice_acceptance';
const OWNER = 'practice_fixture_owner';
const APP = 'practice_fixture_app';
const STANDARD_PROBE = 'practice_fixture_standard_probe';
const { verifyPracticeWorldIsolation } = require('../practice/worldIsolation');
const { validatePracticeMigrationTarget } = require('../practice/runtime');
const { PRACTICE_PERSONAS, normalizeWorldId } = require('../practice/worldScope');

function validateFixtureDsn(raw, username) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('An explicit disposable fixture DSN is required'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'practice-db' || (url.port && url.port !== '5432')
    || url.pathname !== `/${DATABASE}` || decodeURIComponent(url.username) !== username || !url.password
    || url.hash || [...url.searchParams.keys()].some(k => k !== 'sslmode')) {
    throw new Error('Fixture requires the literal practice-db / practice_acceptance service and dedicated fixture login');
  }
  return raw;
}
async function actualFixtureIdentity(client, role, marker) {
  const { rows: [row] } = await client.query(`SELECT current_database() AS database_name, current_user AS role_name,
    current_setting('server_version_num')::integer AS server_version,
    shobj_description(d.oid, 'pg_database') AS fixture_marker
    FROM pg_database d WHERE d.datname=current_database()`);
  if (row?.database_name !== DATABASE || row?.role_name !== role || row?.server_version < 160000 || row?.server_version >= 170000
    || row?.fixture_marker !== `oxsteed-disposable-practice:${marker}`) {
    throw new Error('Connected database identity, PG16 version or independent disposable fixture marker did not match');
  }
}
async function main() {
  if (!process.argv.includes('--run-disposable-native')) throw new Error('Refusing to connect: use --run-disposable-native only in the isolated synthetic acceptance network');
  const env = process.env;
  if (env.PRACTICE_NATIVE_DISPOSABLE !== 'true' || !/^fixture-[0-9a-f]{32}$/.test(String(env.PRACTICE_NATIVE_MARKER || ''))) {
    throw new Error('An explicit disposable fixture marker is required');
  }
  const ownerUrl = validateFixtureDsn(env.PRACTICE_NATIVE_OWNER_URL, OWNER);
  const appUrl = validateFixtureDsn(env.PRACTICE_NATIVE_APP_URL, APP);
  const probeUrl = validateFixtureDsn(env.PRACTICE_NATIVE_STANDARD_PROBE_URL, STANDARD_PROBE);
  const practiceEnv = { OXSTEED_APP_MODE: 'practice', PRACTICE_DEPLOYMENT: 'true', PRACTICE_DATABASE_NAME: DATABASE,
    PRACTICE_APP_DB_ROLE: APP, MIGRATION_DATABASE_URL: ownerUrl };
  validatePracticeMigrationTarget(practiceEnv);
  const { Client } = require('pg'); // existing repository dependency, no install here
  const client = connectionString => new Client({ connectionString, connectionTimeoutMillis: 4000, statement_timeout: 8000 });
  const owner = client(ownerUrl); const app = client(appUrl);
  let ownerConnected = false, appConnected = false;
  try {
    await owner.connect(); ownerConnected = true;
    await actualFixtureIdentity(owner, OWNER, env.PRACTICE_NATIVE_MARKER);
    const { rows: [acl] } = await owner.query(`SELECT
      EXISTS(SELECT 1 FROM aclexplode(COALESCE(datacl, acldefault('d', datdba))) WHERE grantee=0 AND privilege_type='CONNECT') AS public_connect,
      has_database_privilege($1, oid, 'CONNECT') AS standard_connect,
      has_database_privilege($2, oid, 'CONNECT') AS app_connect,
      pg_has_role($2, $3, 'MEMBER') AS app_owner_member
      FROM pg_database WHERE datname=current_database()`, [STANDARD_PROBE, APP, OWNER]);
    assert.equal(acl.public_connect, false, 'practice database must revoke PUBLIC CONNECT');
    assert.equal(acl.standard_connect, false, 'synthetic ordinary role must have no CONNECT');
    assert.equal(acl.app_connect, true); assert.equal(acl.app_owner_member, false);
    const {rows:[creditFlag]}=await owner.query("SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'");
    assert.equal(creditFlag?.is_enabled,false,'practice Credit rail must remain fail-closed without separately approved simulation');
    // Actual connection denial on the verified disposable *same service*,
    // not a request to any production host. Authentication/DNS failures are
    // not evidence of the database CONNECT fence.
    const probe = client(probeUrl);
    try { await assert.rejects(probe.connect(), error => error.code === '42501'); }
    finally { await probe.end().catch(() => {}); }
    if (process.argv.includes('--preflight-only')) {
      await app.connect(); appConnected = true;
      await actualFixtureIdentity(app, APP, env.PRACTICE_NATIVE_MARKER);
      const pool = { connect: async () => ({ query: (...args) => app.query(...args), release() {} }) };
      const isolation = await verifyPracticeWorldIsolation(pool, { env: practiceEnv });
      assert.equal(isolation.ready, true);
      console.log(JSON.stringify({ ready:true, fixture:'native-pg16-preflight', publicConnect:'denied', standardRoleConnect:'denied', protectedTables:isolation.tableCount }));
      return;
    }

    const { rows: worlds } = await owner.query(`SELECT practice_world_id AS id FROM practice_worlds WHERE status='active' ORDER BY practice_world_id LIMIT 3`);
    assert.equal(worlds.length, 2, 'fixture must have exactly two synthetic active worlds');
    assert.ok(worlds.every(row => !!normalizeWorldId(row.id)));
    const expected = new Map();
    for (const world of worlds) {
      const { rows: personas } = await owner.query('SELECT persona FROM practice_world_personas WHERE practice_world_id=$1 ORDER BY persona', [world.id]);
      assert.deepEqual(personas.map(r => r.persona).sort(), [...PRACTICE_PERSONAS].sort());
      const { rows: [count] } = await owner.query('SELECT count(*)::int AS n FROM practice_inbox_messages WHERE practice_world_id=$1', [world.id]);
      assert.ok(count.n > 0, 'seed at least one synthetic captured message per world before verifying'); expected.set(world.id, count.n);
    }
    await app.connect(); appConnected = true;
    await actualFixtureIdentity(app, APP, env.PRACTICE_NATIVE_MARKER);
    const pool = { connect: async () => ({ query: (...args) => app.query(...args), release() {} }) };
    const isolation = await verifyPracticeWorldIsolation(pool, { env: practiceEnv });
    assert.equal(isolation.ready, true);
    for (const [own, other] of [worlds, [worlds[1], worlds[0]]]) {
      await app.query('BEGIN');
      try {
        await app.query("SELECT set_config('app.practice_world_id',$1,true),set_config('app.practice_system','off',true)", [own.id]);
        const { rows: [personas] } = await app.query('SELECT count(*)::int AS n FROM practice_world_personas WHERE practice_world_id=$1', [own.id]);
        const { rows: [messages] } = await app.query('SELECT count(*)::int AS n FROM practice_inbox_messages WHERE practice_world_id=$1', [own.id]);
        const { rows: [foreign] } = await app.query('SELECT count(*)::int AS n FROM practice_inbox_messages WHERE practice_world_id=$1', [other.id]);
        assert.equal(personas.n, PRACTICE_PERSONAS.length); assert.equal(messages.n, expected.get(own.id)); assert.equal(foreign.n, 0);
        assert.equal((await app.query('UPDATE practice_inbox_messages SET read_at=read_at WHERE practice_world_id=$1', [other.id])).rowCount, 0);
        assert.equal((await app.query('DELETE FROM practice_inbox_messages WHERE practice_world_id=$1', [other.id])).rowCount, 0);
      } finally { await app.query('ROLLBACK'); }
    }
    console.log(JSON.stringify({ ready: true, fixture: 'native-pg16', worldCount: worlds.length, personasPerWorld: PRACTICE_PERSONAS.length,
      protectedTables: isolation.tableCount, standardRoleConnect: 'denied', crossWorldInbox: 'read/update/delete denied',
      limits: 'RLS fixture only; browser sign-in/reset, cleanup object deletion, provider-deny network and full migration provenance must be checked separately' }));
  } finally {
    if (appConnected) await app.end().catch(() => {});
    if (ownerConnected) await owner.end().catch(() => {});
  }
}
if (require.main === module) main().catch(error => { console.error('Native fixture gate failed:', error.message); process.exitCode = 1; });
module.exports = { validateFixtureDsn, actualFixtureIdentity };
