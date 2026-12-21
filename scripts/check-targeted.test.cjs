'use strict';
/* Selection tests for scripts/check-targeted.cjs: sample diffs prove
 * which iteration checks are selected. These tests are the regression
 * gate for the targeted-check system; the final gate (full server
 * suite + client build:ci + CI green on the exact head) is unchanged. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { planChecks, targetedDbEnv, TARGETED_DB } = require('./check-targeted.cjs');

const inventory = {
  serverTests: [
    { path: 'server/__tests__/foodPricing.test.js', content: "require('../utils/foodPricing')" },
    { path: 'server/__tests__/statementCore.db.test.js', content: 'process.env.STATEMENT_TEST_DATABASE_URL' },
    { path: 'server/__tests__/unrelatedThing.test.js', content: "require('../utils/other')" },
  ],
  clientTests: [
    { path: 'client/scripts/tenantIdentity.test.mjs', content: '' },
    { path: 'client/scripts/brandAssets.test.mjs', content: '' },
    { path: 'client/scripts/themeContrast.test.mjs', content: '' },
    { path: 'client/scripts/designSystemTemplates.test.mjs', content: '' },
    { path: 'client/scripts/i18nBootstrap.test.mjs', content: '' },
    { path: 'client/scripts/i18nDebtGates.test.mjs', content: '' },
    { path: 'client/scripts/localeShardLoaders.test.mjs', content: '' },
    { path: 'client/scripts/growthRouteReferences.test.mjs', content: '' },
    { path: 'client/scripts/messengerShell.test.mjs', content: "read('client/src/components/messaging/MessengerShell.jsx')" },
  ],
  rootTests: [
    { path: 'scripts/check-targeted.test.cjs', content: '' },
    { path: 'scripts/deploy-coolify.test.cjs', content: '' },
  ],
};
const ids = (plan) => plan.checks.map((c) => c.id);
const check = (plan, id) => plan.checks.find((c) => c.id === id);

test('locale diff selects i18n verify, locale suites and tenant gate, not jest', () => {
  const plan = planChecks(['client/src/locales/en.json'], inventory);
  assert.ok(ids(plan).includes('i18n-client'));
  assert.ok(ids(plan).includes('tenant-identity'));
  assert.ok(ids(plan).includes('json-parse'));
  assert.ok(check(plan, 'client-tests').files.includes('client/scripts/i18nBootstrap.test.mjs'));
  assert.ok(!ids(plan).some((id) => id.startsWith('server-jest')));
});

test('server locale diff selects server i18n verify only', () => {
  const plan = planChecks(['server/locales/es.json'], inventory);
  assert.deepEqual(ids(plan).sort(), ['i18n-server', 'json-parse']);
});

test('growth diff selects growth instrumentation and route references', () => {
  const plan = planChecks(['client/src/growth/OfferCard.jsx'], inventory);
  assert.ok(ids(plan).includes('growth-instrumentation'));
  assert.ok(check(plan, 'client-tests').files.includes('client/scripts/growthRouteReferences.test.mjs'));
  assert.ok(ids(plan).includes('client-typecheck'));
  const serverPlan = planChecks(['server/growth/emit.js'], inventory);
  assert.ok(ids(serverPlan).includes('growth-instrumentation'));
});

test('tenant surface diff selects tenant identity gate', () => {
  const plan = planChecks(['client/src/pages/food/RestaurantPOSPage.jsx'], inventory);
  assert.ok(ids(plan).includes('tenant-identity'));
  assert.ok(ids(plan).includes('client-typecheck'));
});

test('brand/logo diff selects brand asset gate', () => {
  const plan = planChecks(['client/public/icons/icon-192.png'], inventory);
  assert.deepEqual(ids(plan), ['brand-assets']);
});

test('css diff selects contrast gate and theme suites', () => {
  const plan = planChecks(['client/src/components/Footer.css'], inventory);
  assert.ok(ids(plan).includes('contrast-gate'));
  assert.ok(check(plan, 'client-tests').files.includes('client/scripts/themeContrast.test.mjs'));
  assert.ok(!ids(plan).includes('client-typecheck'));
});

test('server util diff selects only content-related jest suites with own cache', () => {
  const plan = planChecks(['server/utils/foodPricing.js'], inventory);
  const jest = check(plan, 'server-jest');
  assert.deepEqual(jest.files, ['server/__tests__/foodPricing.test.js']);
  assert.ok(jest.command.some((part) => part.includes('.jest-cache-check-targeted')));
  assert.ok(ids(plan).includes('syntax'));
});

test('client component diff selects typecheck, references and related suite', () => {
  const plan = planChecks(['client/src/components/messaging/MessengerShell.jsx'], inventory);
  assert.ok(ids(plan).includes('client-typecheck'));
  assert.ok(ids(plan).includes('client-frontend-references'));
  assert.ok(check(plan, 'client-tests').files.includes('client/scripts/messengerShell.test.mjs'));
});

test('db suite is explicitly skipped without a test database url, run with one', () => {
  const skipped = planChecks(['server/__tests__/statementCore.db.test.js'], inventory);
  assert.equal(skipped.skipped.length, 1);
  assert.match(skipped.skipped[0].reason, /credit_statement_test_targeted/);
  assert.ok(!ids(skipped).includes('server-jest-db'));
  const included = planChecks(['server/__tests__/statementCore.db.test.js'], inventory, { includeDb: true });
  assert.ok(ids(included).includes('server-jest-db'));
  assert.equal(included.skipped.length, 0);
});

test('targeted db env honors host and credentials, rewrites database name', () => {
  const env = targetedDbEnv({ STATEMENT_TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/credit_statement_test' });
  assert.equal(new URL(env.STATEMENT_TEST_DATABASE_URL).pathname, `/${TARGETED_DB}`);
  assert.equal(new URL(env.DATABASE_URL).host, '127.0.0.1:5432');
  assert.equal(targetedDbEnv({}), null);
});

test('migration diff selects migration history checks', () => {
  const plan = planChecks(['server/migrations/20261221120000_example.sql'], inventory);
  assert.ok(ids(plan).includes('migration-history'));
  assert.ok(ids(plan).includes('migration-history-run'));
});

test('unknown file class falls back to broader set and is named', () => {
  const plan = planChecks(['infra/whatever.tf'], inventory);
  assert.deepEqual(plan.fallbackFiles, ['infra/whatever.tf']);
  for (const id of ['client-typecheck', 'i18n-client', 'growth-instrumentation',
    'tenant-identity', 'brand-assets', 'contrast-gate', 'server-jest-full']) {
    assert.ok(ids(plan).includes(id), id);
  }
  assert.ok(plan.notes.some((n) => n.includes('never silently skipped')));
});

test('server file with no related suite falls back to full server suite', () => {
  const plan = planChecks(['server/utils/orphanModule.js'], inventory);
  assert.ok(ids(plan).includes('server-jest-full'));
  assert.deepEqual(plan.fallbackFiles, ['server/utils/orphanModule.js']);
});

test('package.json diff falls back broader, docs-only selects nothing but says so', () => {
  const pkg = planChecks(['server/package.json'], inventory);
  assert.ok(ids(pkg).includes('server-jest-full'));
  assert.ok(ids(pkg).includes('i18n-client'));
  const docs = planChecks(['docs/build-speed-targeted-check.md'], inventory);
  assert.equal(docs.checks.length, 0);
  assert.ok(docs.notes.some((n) => n.includes('Docs-only')));
  assert.match(docs.finalGate, /full server suite \+ client build:ci/);
});

test('native diff is an explicit skip, never silent', () => {
  const plan = planChecks(['android/app/src/main/java/com/oxsteed/Main.kt'], inventory);
  assert.equal(plan.skipped.length, 1);
  assert.match(plan.skipped[0].reason, /never silently skipped/);
});

test('deleted file gets no syntax check but still selects related suites', () => {
  const plan = planChecks(['server/utils/foodPricing.js'], inventory,
    { deletedFiles: ['server/utils/foodPricing.js'] });
  assert.ok(!ids(plan).includes('syntax'));
  assert.ok(ids(plan).includes('server-jest'));
});

test('own diff selects own selection tests', () => {
  const plan = planChecks(['scripts/check-targeted.cjs', 'docs/build-speed-targeted-check.md'], inventory);
  assert.deepEqual(check(plan, 'root-tests').files, ['scripts/check-targeted.test.cjs']);
});

test('cli dry-run json prints a plan for explicit files', () => {
  const root = path.join(__dirname, '..');
  const out = execFileSync(process.execPath,
    ['scripts/check-targeted.cjs', '--dry-run', '--json', 'client/src/locales/en.json'],
    { cwd: root, encoding: 'utf8' });
  const plan = JSON.parse(out);
  assert.ok(plan.checks.some((c) => c.id === 'i18n-client'));
  assert.match(plan.finalGate, /CI green on the exact head/);
});
