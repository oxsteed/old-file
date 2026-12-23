import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// D-2767: every direct-load guard recovers in place when verification is
// unavailable instead of bouncing to a login page.
test('all direct-load guards use the shared recovery panel', () => {
  for (const rel of [
    'src/admin/AdminApp.jsx',
    'src/admin/lib/GrantGuard.jsx',
    'src/components/InternalWorkspaceGuard.jsx',
    'src/components/LogisticsOperatorGuard.jsx',
    'src/components/DeviceOrStaffRoute.jsx',
    'src/pages/SupportEscalationPage.jsx',
    'src/components/SupportWidget.jsx',
    'src/admin/pages/Login.jsx',
  ]) {
    const src = read(rel);
    assert.match(src, /SessionRecoveryPanel/, rel);
    assert.match(src, /verificationUnavailable/, rel);
  }
});

test('D-2768: tokenValidator stored-profile gate is deleted', () => {
  assert.equal(existsSync(join(root, 'src/api/tokenValidator.js')), false);
  assert.doesNotMatch(read('src/hooks/useJobs.js'), /withTokenValidation|tokenValidator/);
});

test('D-2763: CSRF bootstrap retry is wired in the auth interceptor', () => {
  const src = read('src/api/auth.js');
  assert.match(src, /_csrfRetry/);
  assert.match(src, /csrf_missing/);
  assert.match(src, /isDefinitiveSessionFailure\(refreshError\)/);
});

test('D-2766: human-activity proactive refresh is wired in AuthContext', () => {
  const src = read('src/context/AuthContext.jsx');
  assert.match(src, /lastHumanActivity/);
  assert.match(src, /authAPI\.refresh\(\)/);
  assert.match(src, /visibilityState/);
});

test('session recovery copy exists in all five locales', () => {
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${locale}.json`));
    const find = (obj) => {
      if (!obj || typeof obj !== 'object') return null;
      if (obj.sessionRecovery?.title) return obj.sessionRecovery;
      for (const value of Object.values(obj)) {
        const hit = find(value);
        if (hit) return hit;
      }
      return null;
    };
    const recovery = find(catalog);
    assert.ok(recovery?.title && recovery?.description && recovery?.retry, locale);
  }
});
