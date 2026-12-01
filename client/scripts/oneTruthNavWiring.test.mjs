import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Email-audit batch C6 (D-1022): One Truth nav entry is grant-gated,
// UserDetail + Customer360 are GrantGuard-wrapped, and the page header no
// longer says "Super Admin". Wiring assertions on the client + route source
// (the nav filter itself lives in the AdminLayout component).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

test('oneTruth nav entry carries the investigationGrant flag and the filter honors it', () => {
  const layout = read('src/admin/layouts/AdminLayout.jsx');
  assert.match(layout, /tabKey: 'oneTruth'[^}]*investigationGrant: true/);
  assert.match(layout, /!item\.investigationGrant \|\| isSuper \|\| hasOneTruthAccess/);
  assert.match(layout, /useOneTruthNavAccess/);
  const hook = read('src/admin/hooks/useOneTruthNavAccess.js');
  assert.match(hook, /\/admin\/one-truth\/grants\/mine/);
  assert.match(hook, /\(data\?\.active \|\| 0\) > 0/);
  const routes = read('../server/routes/oneTruth.js');
  assert.match(routes, /router\.get\('\/grants\/mine',\s*requireAdmin, ctrl\.getMyGrants\)/);
});

test('UserDetail and Customer360 are GrantGuard-wrapped with their manifest grants', () => {
  const app = read('src/admin/AdminApp.jsx');
  assert.match(
    app,
    /<GrantGuard grant=\{adminRoute\('userDetail'\)\.grant\}><UserDetail \/>/
  );
  assert.match(
    app,
    /<GrantGuard grant=\{adminRoute\('customer360'\)\.grant\}><Customer360 \/>/
  );
});

test('One Truth header uses the Trust and Safety eyebrow, not Super Admin', () => {
  const page = read('src/admin/pages/super/OneTruthPage.jsx');
  assert.match(page, /t\('adminOneTruthEyebrow'\)/);
  assert.doesNotMatch(page, /t\('adminOneTruthSuperAdmin'\)/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const locale = JSON.parse(read(`src/locales/${lang}.json`));
    assert.equal(typeof locale.adminOneTruthEyebrow, 'string', lang);
  }
});
