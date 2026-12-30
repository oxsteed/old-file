import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveAuthReturnPath } from '../src/utils/authReturnPath.js';

test('validated returns preserve invoice, screen and campaign route context without accepting external destinations', () => {
  for (const pathname of ['/invoice/p/synthetic', '/restaurants/screens/1/control', '/logistics/campaigns/2']) {
    assert.equal(resolveAuthReturnPath({ pathname, search: '?preview=1', hash: '#section' }), pathname + '?preview=1#section');
  }
  for (const bad of ['//evil.invalid', '/\\evil.invalid', '/\t/evil.invalid', 'https://evil.invalid']) {
    assert.equal(resolveAuthReturnPath(bad), '/dashboard');
  }
});

test('notification fallback matches a registered, protected activity route and filter', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const delivery = readFileSync(new URL('../../server/services/broadcastDeliveryService.js', import.meta.url), 'utf8');
  assert.match(app, /path="\/notifications" element={<Navigate to="\/activity\?filter=notifications" replace/);
  assert.match(app, /path="\/activity"\s+element={<Guarded><ProtectedRoute>/);
  assert.match(delivery, /action_url: '\/activity\?filter=notifications'/);
});
