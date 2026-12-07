import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('opsIntegrations route is registered with GrantGuard and manage_operations grant', () => {
  const manifest = read('src/admin/adminRouteManifest.js');
  assert.match(
    manifest,
    /opsIntegrations:\s*defineRoute\('\/admin\/operations\/integrations',\s*\{\s*grant:\s*'manage_operations'\s*\}\)/
  );
  const app = read('src/admin/AdminApp.jsx');
  assert.match(app, /const OpsIntegrationsPage = lazyWithRetry\(\(\) => import\('\.\/pages\/OpsIntegrationsPage'\)\)/);
  assert.match(
    app,
    /path=\{adminRoute\('opsIntegrations'\)\.relative\}\s+element=\{\s*<GrantGuard grant=\{adminRoute\('opsIntegrations'\)\.grant\}><OpsIntegrationsPage \/><\/GrantGuard>\s*\}/s
  );
  const allowlist = read('../server/utils/adminSpaRoutes.js');
  assert.match(allowlist, /'\/admin\/operations\/integrations'/);
  const model = read('src/admin/lib/unifiedDashboardModel.js');
  assert.match(model, /opsIntegrations: 'safety'/);
});

test('OperationsOverview links the integrations card to the ops integrations page', () => {
  const overview = read('src/admin/pages/OperationsOverview.jsx');
  assert.match(overview, /section\.key === 'integrations' && \(/);
  assert.match(overview, /to=\{adminRoute\('opsIntegrations'\)\.path\}/);
});

test('server ops integrations routes are admin-only with the manage_operations grant', () => {
  const route = read('../server/routes/opsIntegrations.js');
  assert.match(route, /requireAdmin,\s*requirePermission\('manage_operations'\)/);
  assert.match(route, /router\.get\(\s*'\/',[\s\S]{0,200}?opsIntegrationsController\.listIntegrations\s*\)/);
  assert.match(route, /router\.post\(\s*'\/:id\/test',[\s\S]{0,200}?opsIntegrationsController\.testIntegration\s*\)/);
  assert.match(route, /router\.get\(\s*'\/:id\/tests',[\s\S]{0,200}?opsIntegrationsController\.listIntegrationTests\s*\)/);
  assert.match(route, /router\.post\(\s*'\/:id\/reconnect',[\s\S]{0,200}?opsIntegrationsController\.reconnectIntegration\s*\)/);
  const index = read('../server/index.js');
  assert.match(index, /app\.use\('\/api\/admin\/ops\/integrations', opsIntegrationsRoutes\)/);
});

test('page renders every contract field: environment, status, production owner, failed count, last test, test trace', () => {
  const page = read('src/admin/pages/OpsIntegrationsPage.jsx');
  for (const key of [
    'adminOpsIntegrations.columns.environment',
    'adminOpsIntegrations.columns.status',
    'adminOpsIntegrations.columns.productionOwner',
    'adminOpsIntegrations.columns.failed24h',
    'adminOpsIntegrations.columns.lastTest',
    'adminOpsIntegrations.testUntestable',
    'adminOpsIntegrations.environment.test',
    'adminOpsIntegrations.environment.production',
  ]) {
    assert.ok(page.includes(key), `page must render ${key}`);
  }
  // The test-status pill resolves its key dynamically from the run
  // status, so assert the template rather than one literal key.
  assert.ok(page.includes('adminOpsIntegrations.testStatus.${status}'), 'page must render the test status pill');
  assert.match(page, /adminApi\.get\('\/admin\/ops\/integrations'/);
  assert.match(page, /adminApi\.post\(`\/admin\/ops\/integrations\/\$\{integrationId\}\/test`\)/);
  assert.match(page, /adminApi\.get\(`\/admin\/ops\/integrations\/\$\{integrationId\}\/tests`/);
  assert.match(page, /adminApi\.post\(`\/admin\/ops\/integrations\/\$\{integration\.id\}\/reconnect`\)/);
});
