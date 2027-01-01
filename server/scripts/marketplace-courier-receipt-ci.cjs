'use strict';
// Mandatory hosted proof. Templates and every created database below are
// disposable, loopback-only and named explicitly. No live configuration.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Client, Pool } = require('pg');
const { loadStandardLegacyLayout } = require('../services/migrationLegacyAdmission');

const root = path.resolve(__dirname, '..');
const raw = process.env.MARKETPLACE_COURIER_CI_TEMPLATE_URL;
const url = raw && new URL(raw);
assert.equal(process.env.NODE_ENV, 'test');
assert.ok(url && ['postgres:', 'postgresql:'].includes(url.protocol) &&
  ['127.0.0.1', 'localhost'].includes(url.hostname) &&
  url.pathname === '/credit_statement_test' && !url.search && !url.hash,
'Explicit disposable loopback credit_statement_test template required');
const adminUrl = new URL(url); adminUrl.pathname = '/postgres';
const roles = ['oxsteed_hub_merchant', 'oxsteed_hub_operator', 'oxsteed_hub_commerce'];
const functions = [
  'marketplace_courier_manifest_guard', 'marketplace_courier_line_guard',
  'marketplace_courier_receipt_guard', 'marketplace_courier_shipment_link_guard',
  'marketplace_courier_received_line_guard', 'marketplace_courier_received_shipment_guard',
];
const dbNames = ['hub_composed_test', 'marketplace_courier_receipt_test',
  'marketplace_fulfillment_test', 'delivery_custody_test'];
const isolatedEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test' };
const dbUrl = name => { const target = new URL(url); target.pathname = '/' + name; return target; };
function child(args, extra, capture = false) {
  return execFileSync(process.execPath, args, {
    cwd: root, env: { ...isolatedEnv, ...extra }, encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', maxBuffer: 16 * 1024 * 1024,
  });
}
function jest(file, env, min, tmp) {
  const output = path.join(tmp, file + '.json');
  child([path.join(root, 'node_modules/jest/bin/jest.js'), '--runInBand', '--detectOpenHandles',
    '--forceExit', '--runTestsByPath', path.join(root, '__tests__', file),
    '--json', '--outputFile', output], env);
  const r = JSON.parse(fs.readFileSync(output, 'utf8'));
  assert.equal(r.success, true);
  assert.equal(r.numPendingTests, 0);
  assert.equal(r.numFailedTests, 0);
  assert.ok(r.numPassedTests >= min && r.numPassedTests === r.numTotalTests);
  assert.equal(r.testResults.length, 1);
  assert.ok(r.testResults[0].assertionResults.every(a => a.status === 'passed'));
}
async function assertMigratedTemplate() {
  const template = new Pool({ connectionString: url.href });
  try {
    const { rows: [identity] } = await template.query('SELECT current_database() name');
    assert.equal(identity.name, 'credit_statement_test');
    const layout = loadStandardLegacyLayout();
    const { rows } = await template.query('SELECT filename,status,checksum FROM _migrations');
    assert.equal(rows.length, layout.catalog.files.length);
    const journal = new Map(rows.map(r => [r.filename, r]));
    for (const {filename} of layout.catalog.files) {
      const r = journal.get(filename);
      assert.equal(r?.status, 'applied', filename);
      assert.equal(r.checksum, crypto.createHash('sha256').update(String(layout.readSql(filename))).digest('hex'), filename);
    }
    assert.ok(journal.has('20270101113110_marketplace_courier_receipts.sql'));
    assert.ok(journal.has('20270101113120_delivery_custody_subject_lifecycle.sql'));
    console.log('Exact migrated template journal verified: %d migrations', rows.length);
  } finally { await template.end(); }
}
async function checkAcl(hubUrl) {
  const pool = new Pool({ connectionString: hubUrl.href });
  try {
    const {rows: actual} = await pool.query(`
      SELECT p.proname,p.prosecdef,p.proconfig,
      NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS no_public,
      NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname=ANY($2::text[])
        AND has_function_privilege(r.oid,p.oid,'EXECUTE')) AS no_restricted_execute
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname=ANY($1::text[])`, [functions, roles]);
    assert.deepEqual(actual.map(r=>r.proname).sort(), [...functions].sort());
    for (const r of actual) {
      assert.equal(r.prosecdef, true, r.proname);
      assert.deepEqual(r.proconfig, ['search_path=pg_catalog, public, pg_temp']);
      assert.equal(r.no_public, true, r.proname);
      assert.equal(r.no_restricted_execute, true, r.proname);
    }
    const { rows: scoped } = await pool.query(`
      SELECT rolname,rolcanlogin,NOT has_schema_privilege(oid,'public','CREATE') no_create,
      NOT has_table_privilege(oid,'public.marketplace_courier_manifests','SELECT') no_manifest,
      NOT has_table_privilege(oid,'public.marketplace_courier_receipts','SELECT') no_receipt
      FROM pg_roles WHERE rolname=ANY($1::text[])`, [roles]);
    assert.deepEqual(scoped.map(r=>r.rolname).sort(), [...roles].sort());
    for (const r of scoped) assert.ok(!r.rolcanlogin && r.no_create && r.no_manifest && r.no_receipt, r.rolname);
    const { rows: [schema] } = await pool.query(`
      SELECT NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(nspacl,acldefault('n',nspowner))) a
        WHERE a.grantee=0 AND a.privilege_type='CREATE') AS no_create
      FROM pg_namespace WHERE nspname='public'`);
    assert.equal(schema.no_create, true);

    const admin = await pool.connect();
    try {
      for (const role of roles) {
        // Prove actual TCP authentication of the same restricted roles on
        // the actual hosted database. A trust-authenticated test must fail.
        const password = crypto.randomBytes(32).toString('hex');
        await admin.query(`SET password_encryption='scram-sha-256'; ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
        try {
          const badUrl = new URL(hubUrl); badUrl.username = role; badUrl.password = crypto.randomBytes(32).toString('hex');
          const bad = new Client({ connectionString: badUrl.href });
          try { await assert.rejects(bad.connect(), e => e.code === '28P01'); } finally { await bad.end(); }
          const goodUrl = new URL(hubUrl); goodUrl.username = role; goodUrl.password = password;
          const good = new Client({ connectionString: goodUrl.href });
          try {
            await good.connect();
            assert.equal((await good.query('SELECT current_user AS name')).rows[0].name, role);
          } finally { await good.end(); }
        } finally { await admin.query(`ALTER ROLE ${role} NOLOGIN PASSWORD NULL`); }

        // Direct SQL under the restricted role, not just metadata inspection.
        for (const statement of [
          ...functions.map(name=>`SELECT public.${name}()`),
          'SELECT * FROM public.marketplace_courier_manifests LIMIT 1',
          'SELECT * FROM public.marketplace_courier_receipts LIMIT 1',
          'CREATE TABLE public.courier_acl_probe(id integer)',
        ]) {
          await admin.query('BEGIN');
          try {
            await admin.query(`SET LOCAL ROLE ${role}`);
            await assert.rejects(admin.query(statement), e => e.code === '42501', `${role}: ${statement}`);
          } finally { await admin.query('ROLLBACK'); }
        }
      }
    } finally { admin.release(); }
    console.log('Verified six SECURITY DEFINER functions, revoked PUBLIC execute, three authenticated restricted Hub roles and 27 direct SQL denials');
  } finally { await pool.end(); }
}
async function main() {
  await assertMigratedTemplate();
  const admin = new Pool({ connectionString: adminUrl.href });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marketplace-courier-ci-'));
  try {
    assert.equal((await admin.query('SELECT datname FROM pg_database WHERE datname=ANY($1::text[])',[dbNames])).rowCount, 0,
      'Refuse preexisting fixture databases');
    assert.equal((await admin.query("SELECT rolname FROM pg_roles WHERE rolname='custody_fixture'")).rowCount,0,
      'Refuse preexisting custody role');
    async function clone(name, run) {
      // All name values are fixed test-only constants above.
      await admin.query(`CREATE DATABASE ${name} TEMPLATE credit_statement_test`);
      try { await run(dbUrl(name)); }
      finally { await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); }
    }
    await clone('hub_composed_test', async target => {
      jest('hubComposedNative.db.test.js', {
        HUB_COMPOSED_TEST_DATABASE_URL: target.href, HUB_COMPOSED_REQUIRE_DB_TESTS: 'true',
      }, 1, tmp);
      await checkAcl(target);
    });
    await clone('marketplace_courier_receipt_test', async target => {
      const stdout = child([path.join(__dirname,'marketplaceCourierReceipt.native.test.cjs')],
        { STATEMENT_TEST_DATABASE_URL: target.href }, true);
      process.stdout.write(stdout);
      assert.match(stdout,/PASS: actual goods settlement and courier proof; explicit authenticated buyer line receipt/);
    });
    await clone('marketplace_fulfillment_test', async target => {
      jest('marketplaceFulfillment.db.test.js',{ MARKETPLACE_FULFILLMENT_FIXTURE_URL: target.href },5,tmp);
    });
    const custPassword = crypto.randomBytes(32).toString('hex');
    await admin.query(`SET password_encryption='scram-sha-256'; CREATE ROLE custody_fixture LOGIN PASSWORD '${custPassword}'`);
    try {
      await admin.query('CREATE DATABASE delivery_custody_test OWNER custody_fixture TEMPLATE template0');
      try {
        const target = dbUrl('delivery_custody_test');
        target.username = 'custody_fixture'; target.password = custPassword;
        const stdout = child(['--test','--test-reporter=tap',path.join(__dirname,'deliveryCustodyLifecycle.native.test.cjs')],
          { DELIVERY_CUSTODY_TEST_DSN: target.href }, true);
        process.stdout.write(stdout);
        assert.match(stdout, /^# tests 1\s*$/m);
        assert.match(stdout, /^# pass 1\s*$/m);
        assert.match(stdout, /^# skipped 0\s*$/m);
      } finally { await admin.query('DROP DATABASE delivery_custody_test WITH (FORCE)'); }
    } finally { await admin.query('DROP ROLE custody_fixture'); }
    console.log('Required composed Hub, courier receipt, ordinary seller fulfillment and native custody race proofs passed');
  } finally { await admin.end(); fs.rmSync(tmp,{recursive:true,force:true}); }
}
main().catch(error => { console.error('Mandatory courier receipt / custody native gate failed:', error.message); process.exitCode=1; });
