// G7 slice 4 (B-7, F-A4, F-A5, F-A6): static source contracts for the
// property console client legs. The panel is hook and API driven, so
// these assert the wiring the audit found missing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const panel = readFileSync(new URL('../src/components/businessHub/g56/PropertyConsolePanel.jsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('B-7 calendar schedule rows expose Done, Edit, and Deactivate', () => {
  assert.match(panel, /schedules\/\$\{row\.id\}\/done/);
  assert.match(panel, /cal\.send\('patch', `\$\{base\}\/schedules\/\$\{row\.id\}`, body\)/);
  assert.match(panel, /\{ active: false \}/);
  assert.match(panel, /scheduleDeactivateConfirm/);
});

test('F-A4 external owners reach approvals and incidents at /my-properties', () => {
  assert.match(panel, /export function PropertyOwnerHome\(\)/);
  assert.match(app, /path="\/my-properties"/);
  assert.match(app, /<ProtectedRoute><RouteErrorBoundary><PageShell><PropertyOwnerHome \/>/);
});

test('F-A5 rejected quotes are not selectable and vendor pickers filter unusable vendors', () => {
  assert.match(panel, /!\['selected', 'rejected'\]\.includes\(quote\.status\)/);
  assert.match(panel, /vendor\.status === 'approved' && !vendor\.insurance_expired/);
  assert.ok((panel.match(/usableVendors\(/g) || []).length >= 4, 'pickers use usableVendors');
});

test('F-A6 stripped finance fields render a dash, never NaN or hardcoded USD', () => {
  assert.match(panel, /!Number\.isFinite\(Number\(c\)\) \? '—' : moneyFmt/);
  assert.doesNotMatch(panel, /currency: 'USD'/);
  assert.match(panel, /\(co\.data\.properties \|\| \[\]\)\.map/);
  assert.match(panel, /\(w\.data\.work_orders \|\| \[\]\)\.map/);
});

test('schedule action keys exist in all five locales', () => {
  for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
    const data = JSON.parse(readFileSync(new URL(`../src/locales/${loc}.json`, import.meta.url), 'utf8'));
    for (const key of ['scheduleDone', 'scheduleEdit', 'scheduleDeactivate', 'scheduleDeactivateConfirm']) {
      assert.ok(data.bizG56.properties[key], `${loc} missing ${key}`);
      assert.ok(!data.bizG56.properties[key].includes('—'), `${loc} ${key} has an em dash`);
    }
  }
});
