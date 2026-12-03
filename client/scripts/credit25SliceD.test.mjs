// Slice D items 22-23: team members must see readable permission labels
// (not raw codes), correct role labels in the hub switcher, and no owner
// default when the role is unknown; the role-dashboard copy must exist in
// all five shipped locales.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Same convention as adminRouteContracts.test.mjs: paths resolve from the
// client/ working directory.
const read = (file) => readFileSync(path.resolve(file), 'utf8');
const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const locale = (lang) => JSON.parse(read(`src/locales/${lang}.json`));

// The permission catalog is team_permissions (migration 245 plus later
// inserts). Derive the code list from the migrations so a new catalog code
// without labels fails this test instead of rendering as a raw code.
function catalogCodes() {
  const codes = new Set();
  for (const file of readdirSync(path.resolve('../server/migrations'))) {
    if (!file.endsWith('.sql')) continue;
    const sql = read(`../server/migrations/${file}`);
    for (const stmt of sql.match(/INSERT INTO team_permissions[^;]*?;/gs) || []) {
      for (const [, code] of stmt.matchAll(/\(\s*'([a-z0-9_.]+)'\s*,\s*'[a-z0-9_]+'\s*,/g)) {
        codes.add(code);
      }
    }
  }
  return [...codes].sort();
}

function nestedLabel(root, code) {
  let node = root;
  for (const part of code.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

test('slice D item 22: hub switcher labels every role from the role map, never a representative fallback', () => {
  const hub = read('src/pages/BusinessHubPage.jsx');
  assert.doesNotMatch(
    hub,
    /b\._role === 'manager' \? t\('businessHub\.roleManager'\) : t\('businessHub\.roleRepresentative'\)/,
    'switcher still labels any non-manager role Representative',
  );
  assert.doesNotMatch(
    hub,
    /currentRole === 'manager' \? t\('businessHub\.tagManager'\) : t\('businessHub\.tagRepresentative'\)/,
    'current-business tag still labels any non-manager role Representative',
  );
  assert.match(hub, /ROLE_LABEL_KEYS\[b\._role\]/, 'switcher does not use the role label map');
  assert.match(hub, /ROLE_LABEL_KEYS\[currentRole\]/, 'current-business tag does not use the role label map');
});

test('slice D item 22: unknown role is not treated as owner', () => {
  const hub = read('src/pages/BusinessHubPage.jsx');
  assert.doesNotMatch(
    hub,
    /const currentRole = currentBiz\?\._role \|\| 'owner'/,
    'currentRole still defaults to owner when the role is unknown',
  );
  assert.match(
    hub,
    /const currentRole = currentBiz\?\._role \|\| null/,
    'currentRole must be null (fail closed) when the role is unknown',
  );
  // The role tag must not render for an unknown role.
  assert.match(hub, /ROLE_LABEL_KEYS\[currentRole\]/);
  assert.doesNotMatch(
    hub,
    /\{currentRole !== 'owner' && \(\s*<span className="bh-primary-tag"/,
    'role tag still renders for an unknown (non-owner) role',
  );
});

test('slice D item 22: role card shows readable permission labels, not raw codes', () => {
  const base = read('src/pages/BusinessRoleDashboardBase.jsx');
  assert.doesNotMatch(
    base,
    /membership\.permissions\.join\(', '\)/,
    'role card still joins raw permission codes',
  );
  assert.match(
    base,
    /businessPermissionLabels\.\$\{permission\}/,
    'role card does not look permission labels up from the catalog',
  );
  // The role itself is labeled too, not printed as a raw code.
  assert.doesNotMatch(
    base,
    /\{t\('businessRoleDashboard\.roleLabel'\)\} \{membership\.role \|\| business\.role\}/,
    'role card still prints the raw role code',
  );
});

test('slice D item 23: role dashboard and operations copy exists in all five shipped locales', () => {
  const en = locale('en');
  for (const ns of ['businessOperations', 'businessRoleDashboard']) {
    const keys = Object.keys(en[ns]);
    assert.ok(keys.length > 0, `${ns} is empty in en`);
    for (const lang of LOCALES) {
      const other = locale(lang)[ns];
      assert.ok(other, `${ns} missing in ${lang}`);
      assert.deepEqual(Object.keys(other).sort(), keys.sort(), `${ns} keys differ in ${lang}`);
      for (const key of keys) {
        if (typeof en[ns][key] === 'string') {
          assert.equal(typeof other[key], 'string', `${ns}.${key} is not a string in ${lang}`);
          assert.ok(other[key].trim().length > 0, `${ns}.${key} is empty in ${lang}`);
        }
      }
    }
  }
});

test('slice D item 19: new admin nav labels exist in all five shipped locales', () => {
  for (const key of ['disputes', 'learnAssessments', 'learnCohorts', 'learnCorrections', 'franchiseRoyaltyFailures']) {
    for (const lang of LOCALES) {
      const value = locale(lang).adminNav?.[key];
      assert.equal(typeof value, 'string', `adminNav.${key} missing in ${lang}`);
      assert.ok(value.trim().length > 0, `adminNav.${key} empty in ${lang}`);
      assert.doesNotMatch(value, /—/, `adminNav.${key} uses an em dash in ${lang}`);
    }
  }
});

test('slice D item 22: every catalog permission code has a readable label in all five shipped locales', () => {
  const codes = catalogCodes();
  assert.ok(codes.length >= 100, `catalog derivation found only ${codes.length} codes`);
  for (const lang of LOCALES) {
    const labels = locale(lang).businessPermissionLabels;
    assert.ok(labels, `businessPermissionLabels missing in ${lang}`);
    for (const code of codes) {
      const label = nestedLabel(labels, code);
      assert.equal(typeof label, 'string', `businessPermissionLabels.${code} missing in ${lang}`);
      assert.ok(label.trim().length > 0, `businessPermissionLabels.${code} empty in ${lang}`);
      assert.ok(!label.includes('.') || label.includes(' '), `businessPermissionLabels.${code} looks like a raw code in ${lang}`);
    }
  }
});
