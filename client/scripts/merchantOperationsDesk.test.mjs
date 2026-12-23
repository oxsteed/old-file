import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveOperationsDesk } from '../src/pages/food/merchantOperationsDesk.js';

const managerTools = ['screens', 'hosting', 'checklists', 'inventory', 'sops', 'training', 'audits', 'hq', 'brand-hq', 'accounting', 'store-hub', 'reports', 'help'];
const displayTools = ['screens'];

test('display staff do not activate a manager tool named in the ops query', () => {
  assert.deepEqual(resolveOperationsDesk('inventory', displayTools), {
    active: 'screens',
    rewrite: true,
    nextOps: 'screens',
  });
  assert.deepEqual(resolveOperationsDesk('hq', displayTools), {
    active: 'screens',
    rewrite: true,
    nextOps: 'screens',
  });
  assert.deepEqual(resolveOperationsDesk('screens', displayTools), {
    active: 'screens',
    rewrite: false,
    nextOps: 'screens',
  });
  assert.deepEqual(resolveOperationsDesk(null, displayTools), {
    active: 'screens',
    rewrite: false,
    nextOps: 'screens',
  });
});

test('managers keep a permitted tool and an unknown ops value returns to the board', () => {
  assert.deepEqual(resolveOperationsDesk('inventory', managerTools), {
    active: 'inventory',
    rewrite: false,
    nextOps: 'inventory',
  });
  assert.deepEqual(resolveOperationsDesk('not-a-tool', managerTools), {
    active: null,
    rewrite: true,
    nextOps: null,
  });
  assert.deepEqual(resolveOperationsDesk(null, managerTools), {
    active: null,
    rewrite: false,
    nextOps: null,
  });
});

// D-3216 merchant live IA parity.
test('merchant home truth: accepting badge, pause gated, one setup, tenant title', () => {
  const src = fs.readFileSync(new URL('../src/pages/food/MerchantHomeV2.jsx', import.meta.url), 'utf8');
  assert.match(src, /restaurant\.name \|\| t\('food\.merchantHome\.title'\)/);
  assert.match(src, /stores\.length > 1/);
  assert.match(src, /state\.accepting/);
  assert.equal((src.match(/setupBlockers\.map/g) || []).length, 0);
});
