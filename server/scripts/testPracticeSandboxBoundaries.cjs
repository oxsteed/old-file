'use strict';

// Dependency-free source tests; optional in-memory PGlite SQL rehearsal.
// Run: node --test scripts/testPracticeSandboxBoundaries.cjs
// To include the SQL rehearsal, set PRACTICE_PGLITE_MODULE to an installed
// local @electric-sql/pglite package (no network access or production data).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getStripeClient, forgetPracticeWorldPaymentState } = require('../practice/stripeClient');
const { withPracticeWorld, withPracticeSystemContext } = require('../practice/worldScope');
const { scopeNormalizedKey, logicalNormalizedKey } = require('../practice/storageBoundary');
const { userContactColumns, decryptUserContact } = require('../security/contactFields');
const { getPracticeConfigurationErrors } = require('../utils/validateEnv');
const { ensurePracticeWorldIsolation, verifyPracticeWorldIsolation } = require('../practice/worldIsolation');
const { validatePracticeMigrationTarget, assertStandardDatabaseTarget, isDedicatedPracticeBucket } = require('../practice/runtime');
const { deletePracticeWorldRows } = require('../practice/cleanup');
const { wrapPracticePool } = require('../practice/dbContext');
const { currentPracticeContext } = require('../practice/worldScope');

const A = '89abcdef-0123-4567-89ab-cdef01234567';
const B = 'fedcba98-7654-4321-89ab-cdef01234567';
const practice = async fn => {
  const prior = process.env.OXSTEED_APP_MODE;
  process.env.OXSTEED_APP_MODE = 'practice';
  try { return await fn(); } finally {
    if (prior == null) delete process.env.OXSTEED_APP_MODE;
    else process.env.OXSTEED_APP_MODE = prior;
  }
};
const as = (world, persona, fn) => withPracticeWorld(world, fn, persona);

test('practice never constructs Stripe even when a key is accidentally injected', async () => practice(async () => {
  const prior = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_synthetic_invalid_no_network';
  try {
    const stripe = getStripeClient();
    assert.equal((await as(A, 'customer', () => stripe.paymentIntents.create({ amount: 250 }))).livemode, false);
    assert.ok(getPracticeConfigurationErrors({ STRIPE_SECRET_KEY: 'sk_test_synthetic_invalid_no_network' }).some(e => /STRIPE_SECRET_KEY must be unset/.test(e)));
    assert.ok(getPracticeConfigurationErrors({ STRIPE_PUBLISHABLE_KEY: 'pk_test_synthetic' }).some(e => /STRIPE_PUBLISHABLE_KEY must be unset/.test(e)));
  } finally {
    if (prior == null) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prior;
  }
}));

test('Stripe simulator contains state and idempotency by world AND persona', async () => practice(async () => {
  const stripe = getStripeClient();
  const params = { amount: 250, metadata: { reference: 'A-private' } };
  const opt = { idempotencyKey: 'payment-retry-shared-by-worlds' };
  const a = await as(A, 'customer', () => stripe.paymentIntents.create(params, opt));
  a.metadata.reference = 'tampering';
  assert.equal((await as(A, 'customer', () => stripe.paymentIntents.create(params, opt))).metadata.reference, 'A-private');
  assert.equal((await as(A, 'customer', () => stripe.paymentIntents.create(params, opt))).id, a.id);
  await assert.rejects(as(A, 'customer', () => stripe.paymentIntents.create({ amount: 999 }, opt)), { code: 'idempotency_key_in_use' });
  const b = await as(B, 'customer', () => stripe.paymentIntents.create({ amount: 500 }, opt));
  const helper = await as(A, 'helper', () => stripe.paymentIntents.create(params, opt));
  assert.notEqual(a.id, b.id); assert.notEqual(a.id, helper.id);
  for (const other of [fn => as(B, 'customer', fn), fn => as(A, 'helper', fn)]) {
    for (const op of ['retrieve', 'update', 'del', 'cancel', 'capture', 'confirm', 'expire']) {
      await assert.rejects(other(() => stripe.paymentIntents[op](a.id, { amount: 999 })), { code: 'resource_missing' });
    }
  }
  assert.equal((await as(A, 'customer', () => stripe.paymentIntents.retrieve(a.id))).amount, 250);
  await assert.rejects(stripe.paymentIntents.create(params), { code: 'practice_stripe_scope_required' });
  await assert.rejects(withPracticeSystemContext(() => stripe.paymentIntents.create(params)), { code: 'practice_stripe_scope_required' });
  await assert.rejects(as(A, 'admin', () => stripe.paymentIntents.create(params)), { code: 'practice_stripe_scope_required' });
}));

test('unknown or foreign payment references cannot manufacture successful records', async () => practice(async () => {
  const stripe = getStripeClient();
  for (const op of ['retrieve', 'capture', 'confirm', 'update', 'cancel']) {
    await assert.rejects(as(A, 'customer', () => stripe.paymentIntents[op]('pi_nonexistent')), { code: 'resource_missing' });
  }
  const pi = await as(A, 'customer', () => stripe.paymentIntents.create({ amount: 1200 }));
  await assert.rejects(as(B, 'customer', () => stripe.refunds.create({ payment_intent: pi.id })), { code: 'resource_missing' });
  const refund = await as(A, 'helper', () => stripe.refunds.create({ payment_intent: pi.id, amount: 200 }));
  assert.equal(refund.livemode, false);
  await assert.rejects(as(A, 'customer', () => stripe.refunds.retrieve(refund.id)), { code: 'resource_missing' });
  await as(A, 'customer', () => stripe.paymentIntents.cancel(pi.id));
  await assert.rejects(as(A, 'customer', () => stripe.paymentIntents.capture(pi.id)), { code: 'practice_stripe_invalid_state' });
}));

test('trusted retirement forgets only the retired world’s fake payment state', async () => practice(async () => {
  const stripe = getStripeClient();
  const a = await as(A, 'customer', () => stripe.paymentIntents.create({ amount: 100 }));
  const b = await as(B, 'customer', () => stripe.paymentIntents.create({ amount: 200 }));
  assert.throws(() => as(B, 'customer', () => forgetPracticeWorldPaymentState(A)), { code: 'practice_stripe_scope_required' });
  withPracticeSystemContext(() => forgetPracticeWorldPaymentState(A));
  await assert.rejects(as(A, 'customer', () => stripe.paymentIntents.retrieve(a.id)), { code: 'resource_missing' });
  assert.equal((await as(B, 'customer', () => stripe.paymentIntents.retrieve(b.id))).amount, 200);
}));

test('storage scope preserves inner encrypted namespace; only an explicitly scoped list can use a world root', async () => practice(async () => {
  const encrypted = 'private/encrypted-career-resumes/abc.enc';
  const scoped = as(A, 'customer', () => scopeNormalizedKey(encrypted));
  assert.equal(scoped, `practice-worlds/${A}/${encrypted}`);
  assert.equal(as(A, 'helper', () => logicalNormalizedKey(scoped)), encrypted);
  assert.throws(() => logicalNormalizedKey(scoped), /another world/);
  assert.throws(() => as(B, 'customer', () => logicalNormalizedKey(scoped)), /another world/);
  assert.throws(() => as(A, 'customer', () => scopeNormalizedKey(`practice-worlds/${A}`)), /object key/);
  assert.equal(as(A, 'customer', () => scopeNormalizedKey(`practice-worlds/${A}`, { allowWorldRoot: true })), `practice-worlds/${A}`);
  assert.throws(() => as(B, 'customer', () => scopeNormalizedKey(`practice-worlds/${A}`, { allowWorldRoot: true })), /another world/);
  assert.throws(() => withPracticeSystemContext(() => scopeNormalizedKey('avatars/example.png')), /world-scoped key/);
}));

test('canonical contact writer produces bound ciphertext and a blind index for a synthetic practice user', () => {
  const env = { ENCRYPTION_KEY: 'a'.repeat(64), OXSTEED_BLIND_INDEX_KEY: 'b'.repeat(64) };
  const email = 'practice-example@users.invalid';
  const row = userContactColumns(A, { email }, env);
  assert.equal(row.email, email);
  assert.ok(row.email_encrypted.startsWith('v2.'));
  assert.ok(!row.email_encrypted.includes(email));
  assert.ok(row.email_blind_index);
  assert.equal(decryptUserContact(row, env).email, email);
  assert.throws(() => decryptUserContact({ ...row, id: B }, env));
  assert.throws(() => userContactColumns(A, { email }, {}), { code: 'user_contact_encryption_unavailable' });
});

const maintenance = { OXSTEED_APP_MODE: 'practice', PRACTICE_DEPLOYMENT: 'true', PRACTICE_DATABASE_NAME: 'practice_app', PRACTICE_APP_DB_ROLE: 'practice_app', MIGRATION_DATABASE_URL: 'postgresql://practice_migrator:synthetic@practice-db:5432/practice_app' };

test('maintenance fences a misconfigured target before any database operation and refuses active-world cleanup', async () => {
  assert.doesNotThrow(() => validatePracticeMigrationTarget(maintenance));
  for (const env of [
    { ...maintenance, OXSTEED_APP_MODE: 'standard' },
    { ...maintenance, PRACTICE_DEPLOYMENT: 'false' },
    { ...maintenance, PRACTICE_DATABASE_NAME: 'postgres', MIGRATION_DATABASE_URL: 'postgresql://owner:synthetic@practice-db/postgres' },
    { ...maintenance, MIGRATION_DATABASE_URL: 'postgresql://owner:synthetic@production-db/practice_app' },
    { ...maintenance, MIGRATION_DATABASE_URL: 'postgresql://practice_app:synthetic@practice-db/practice_app' },
    { ...maintenance, MIGRATION_DATABASE_URL: 'postgresql://owner:synthetic@practice-db/practice_app?host=production-db' },
  ]) {
    let queries = 0;
    await assert.rejects(deletePracticeWorldRows({ query: async () => { queries++; } }, A, { env }), /[Pp]ractice/);
    assert.equal(queries, 0);
  }
  const sql = [];
  const client = { query: async (text) => {
    sql.push(text);
    return text.includes('FROM pg_roles') ? { rows: [{ database_name: 'practice_app', role_name: 'practice_migrator', rolsuper: true }] } : { rows: [] };
  } };
  await assert.rejects(deletePracticeWorldRows(client, A, { env: maintenance }), /previously retired world/);
  assert.ok(!sql.some(s => /DISABLE TRIGGER|DELETE FROM/.test(s)));
});

test('inverse database fence preserves ordinary targets and rejects practice host, role, database, migration and environment targets', () => {
  const standard = { OXSTEED_APP_MODE: 'standard', DATABASE_URL: 'postgres://fixture_standard:synthetic@fixture-standard-db/fixture_standard' };
  assert.doesNotThrow(() => assertStandardDatabaseTarget(standard));
  for (const env of [
    { ...standard, DATABASE_URL: 'postgres://fixture_standard:synthetic@practice-db/fixture_standard' },
    { ...standard, DATABASE_URL: 'postgres://fixture_standard:synthetic@fixture-standard-db/practice_app' },
    { ...standard, DATABASE_URL: 'postgres://practice_fixture_app:synthetic@fixture-standard-db/fixture_standard' },
    { ...standard, MIGRATION_DATABASE_URL: 'postgres://owner:synthetic@practice-db/fixture_standard' },
    { ...standard, DATABASE_URL: `${standard.DATABASE_URL}?dbname=practice_app` },
    { ...standard, PGHOST: 'practice-db' }, { ...standard, PGDATABASE: 'practice_app' },
    { ...standard, PRACTICE_DEPLOYMENT: 'true' },
  ]) assert.throws(() => assertStandardDatabaseTarget(env), /practice database/i);
  assert.doesNotThrow(() => assertStandardDatabaseTarget(maintenance));
  assert.ok(isDedicatedPracticeBucket('oxsteed-practice-fixture'));
  assert.ok(!isDedicatedPracticeBucket('fixture-foreign-bucket'));
});

test('seed transaction acquires an exclusive world lease directly without a shared-lock upgrade', async () => {
  const calls = [];
  const client = { query: async (sql) => { calls.push(sql); return { rows: [{ ok: 1 }], rowCount: 1 }; }, release() {} };
  const pool = { query: async () => {}, connect: async () => client };
  wrapPracticePool(pool, { currentContext: currentPracticeContext });
  await withPracticeWorld(A, async () => {
    const scoped = await pool.connect();
    await scoped.query('BEGIN');
    await scoped.query('SELECT id FROM users');
    await scoped.query('COMMIT');
    await scoped.release();
  }, null, { exclusive: true });
  assert.ok(calls.some(sql => sql.includes('pg_advisory_xact_lock(hashtextextended')));
  assert.ok(!calls.some(sql => sql.includes('pg_advisory_xact_lock_shared')));
});

test('practice RLS rehearsal fences foreign rows, foreign keys, materialized views and security definer routines', { skip: !process.env.PRACTICE_PGLITE_MODULE }, async () => {
  const { PGlite } = require(process.env.PRACTICE_PGLITE_MODULE);
  const db = new PGlite(); // in-memory fixture only, never a DSN
  const pool = { connect: async () => ({ query: (...args) => db.query(...args), release() {} }) };
  const env = { OXSTEED_APP_MODE: 'practice', PRACTICE_DATABASE_NAME: 'postgres', PRACTICE_APP_DB_ROLE: 'practice_app' };
  try {
    await db.exec(`CREATE ROLE practice_app LOGIN NOSUPERUSER NOBYPASSRLS;
      CREATE TABLE _migrations(id integer PRIMARY KEY);
      CREATE TABLE feature_flags(key text PRIMARY KEY,is_enabled bool,updated_by uuid,updated_at timestamptz);
      INSERT INTO feature_flags VALUES ('oxsteed_credit_enabled',true,null,now());
      CREATE TABLE practice_worlds(practice_world_id uuid PRIMARY KEY,status text NOT NULL);
      CREATE TABLE users(id integer PRIMARY KEY,practice_world_id uuid);
      CREATE TABLE child(id integer PRIMARY KEY,user_id integer REFERENCES users(id),practice_world_id uuid);
      INSERT INTO practice_worlds VALUES ('${A}','active'),('${B}','active');
      INSERT INTO users VALUES (1,'${A}'),(2,'${B}');
      CREATE VIEW ordinary AS SELECT * FROM users;
      CREATE MATERIALIZED VIEW cached AS SELECT * FROM users;
      GRANT SELECT ON cached TO PUBLIC;
      CREATE FUNCTION owner_read() RETURNS bigint LANGUAGE SQL SECURITY DEFINER AS $$SELECT count(*) FROM users$$;`);
    const installed = await ensurePracticeWorldIsolation(pool, { env });
    assert.equal(installed.applied, true);
    assert.equal((await db.query("SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'")).rows[0].is_enabled,false);
    await db.exec('SET ROLE practice_app');
    assert.equal((await verifyPracticeWorldIsolation(pool, { env })).ready, true);
    assert.equal((await db.query("SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'")).rows[0].is_enabled,false);
    await db.exec(`BEGIN; SELECT set_config('app.practice_world_id', '${A}', true), set_config('app.practice_system','off',true);`);
    assert.deepEqual((await db.query('SELECT id FROM users ORDER BY id')).rows, [{ id: 1 }]);
    assert.deepEqual((await db.query('SELECT id FROM ordinary ORDER BY id')).rows, [{ id: 1 }]);
    assert.equal((await db.query('UPDATE users SET id = 3 WHERE id = 2')).affectedRows, 0);
    assert.equal((await db.query('DELETE FROM users WHERE id = 2')).affectedRows, 0);
    await db.exec('SAVEPOINT cross_world');
    await assert.rejects(db.query(`INSERT INTO child VALUES (1,2,'${A}')`), /practice world foreign-key boundary violation/);
    await db.exec('ROLLBACK TO SAVEPOINT cross_world;');
    await db.exec('SAVEPOINT materialized');
    await assert.rejects(db.query('SELECT * FROM cached'), /permission denied/);
    await db.exec('ROLLBACK TO SAVEPOINT materialized;');
    await db.exec('SAVEPOINT routine');
    await assert.rejects(db.query('SELECT owner_read()'), /permission denied/);
    await db.exec('ROLLBACK TO SAVEPOINT routine; ROLLBACK; RESET ROLE;');
    // Readiness must detect a later migration accidentally giving PUBLIC
    // owner-executed access again, not merely report RLS present.
    await db.exec('GRANT EXECUTE ON FUNCTION owner_read() TO PUBLIC; SET ROLE practice_app;');
    await assert.rejects(verifyPracticeWorldIsolation(pool, { env }), /owner-privileged routine/);
    await db.exec('RESET ROLE;');
  } finally { await db.close(); }
});

test('actual standard-side handoff SQL denies inactive and current privileged/support assignments at issue and redemption', { skip: !process.env.PRACTICE_PGLITE_MODULE }, async () => {
  const { PGlite } = require(process.env.PRACTICE_PGLITE_MODULE);
  const { issueHandoffCode, redeemHandoffCode, isPracticeHandoffRoleEligible } = require('../services/practiceHandoffService');
  const { randomUUID } = require('node:crypto');
  const db = new PGlite(); // disposable in-memory database, no external DSN
  const pool={connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
  const host='practice.test';
  try {
    await db.exec(`CREATE TABLE users (id uuid PRIMARY KEY, role text, is_active boolean, deleted_at timestamptz,
      first_name text, last_name text, preferred_language text, country text);
      CREATE TABLE support_agents (user_id uuid, status text);
      CREATE TABLE business_members (member_id uuid, role text, status text);
      CREATE TABLE practice_account_links (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid UNIQUE NOT NULL,
        status text, deleted_at timestamptz, last_used_at timestamptz);
      CREATE TABLE practice_handoff_codes (code_hash char(64) PRIMARY KEY, link_id uuid NOT NULL,
        practice_host text NOT NULL, expires_at timestamptz NOT NULL, redeemed_at timestamptz);`);
    const create=async(role='customer',active=true,deleted=false)=>{
      const id=randomUUID();await db.query(`INSERT INTO users VALUES($1,$2,$3,
        CASE WHEN $4::boolean THEN now() ELSE NULL END,'Synthetic','Persona','en','US')`,[id,role,active,deleted]);return id;
    };
    const issue=userId=>issueHandoffCode(pool,{userId,practiceHost:host});
    const redeem=code=>redeemHandoffCode(pool,{code,practiceHost:host});
    const total=async()=>Number((await db.query('SELECT count(*) FROM practice_account_links')).rows[0].count);
    for(const role of ['admin','super_admin','employee','support_agent','']){
      assert.equal(isPracticeHandoffRoleEligible(role),false);assert.equal(await issue(await create(role)),null);
    }
    assert.equal(await issue(await create('customer',false)),null);
    assert.equal(await issue(await create('customer',true,true)),null);
    for(const status of ['active','training','paused']){
      const id=await create('helper');await db.query('INSERT INTO support_agents VALUES($1,$2)',[id,status]);assert.equal(await issue(id),null);
    }
    const businessSupport=await create('helper');await db.query("INSERT INTO business_members VALUES($1,'support_agent','active')",[businessSupport]);assert.equal(await issue(businessSupport),null);
    assert.equal(await total(),0,'ineligible issue must never create link');
    const ordinary=await create('helper');await db.query("INSERT INTO support_agents VALUES($1,'inactive')",[ordinary]);
    await db.query("INSERT INTO business_members VALUES($1,'support_agent','revoked'),($1,'manager','active')",[ordinary]);
    const valid=await issue(ordinary);assert.ok(valid?.code);assert.deepEqual(await redeem(valid.code),{linkId:valid.linkId,displayName:'Synthetic Persona',language:'en',country:'US'});
    assert.equal(await redeem(valid.code),null,'single use remains enforced');
    const transitions=[
      ["UPDATE users SET role='admin' WHERE id=$1"],
      ["UPDATE users SET role='super_admin' WHERE id=$1"],
      ["UPDATE users SET role='employee' WHERE id=$1"],
      ["UPDATE users SET role='support_agent' WHERE id=$1"],
      ['UPDATE users SET is_active=false WHERE id=$1'],
      ['UPDATE users SET deleted_at=now() WHERE id=$1'],
      ["INSERT INTO support_agents VALUES($1,'active')"],
      ["INSERT INTO support_agents VALUES($1,'training')"],
      ["INSERT INTO support_agents VALUES($1,'paused')"],
      ["INSERT INTO business_members VALUES($1,'support_agent','active')"],
    ];
    for(const [change] of transitions){
      const id=await create();const code=await issue(id);assert.ok(code?.code);
      await db.query(change,[id]);assert.equal(await redeem(code.code),null,'post-issuance current authorization must be checked');
      const state=await db.query('SELECT last_used_at FROM practice_account_links WHERE id=$1',[code.linkId]);
      assert.equal(state.rows[0].last_used_at,null,'denied redemption must not expose profile or touch link');
      assert.equal(await issue(id),null,'changed state must also refuse new issue');
    }
  } finally { await db.close(); }
});
