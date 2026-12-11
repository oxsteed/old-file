// G17-B9: the provisioning exception tracker rows open their case, a
// tracker load failure shows an error with retry (a 403 stays the quiet
// scope answer), and an issuance-status filter narrows the loaded rows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const queue = read('src/admin/pages/AccessRequestsQueue.jsx');

test('G17-B9: tracker rows are buttons that open the case in place', () => {
  assert.match(queue, /openProvTrackerCase\(ex\.requestId\)/);
  assert.match(queue, /openProvTrackerCase\(r\.id\)/);
  assert.match(queue, /adminGetProvisioningRequest\(requestId\)/);
  // The opened case reuses the queue's own row component.
  assert.match(queue, /req=\{provTrackerCase\}/);
  assert.match(queue, /tracker\.closeCase/);
});

test('G17-B9: tracker load failure is visible with retry, 403 stays quiet', () => {
  assert.match(queue, /setProvTrackerFailed\(err\?\.response\?\.status !== 403\)/);
  assert.match(queue, /tracker\.loadFailed/);
  assert.match(queue, /provisioning_tracker_retry/);
  assert.doesNotMatch(queue, /catch \{ setProvTracker\(null\); \}/);
});

test('G17-B9: issuance filter narrows loaded rows, empty states kept', () => {
  assert.match(queue, /ex\.issuanceStatus === provTrackerIssuance/);
  assert.match(queue, /r\.issuanceStatus === provTrackerIssuance/);
  assert.match(queue, /tracker\.issuanceFilter/);
  assert.match(queue, /tracker\.filteredEmpty/);
  assert.match(queue, /tracker\.empty/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/i18n/locales/${lang}/common.json`));
    const tracker = catalog.progressiveAccess.admin.provisioning.tracker;
    for (const key of ['issuanceFilter', 'openCase', 'closeCase', 'filteredEmpty', 'loadFailed']) {
      assert.ok(tracker[key], `${lang} tracker.${key}`);
      assert.ok(!tracker[key].includes('—'), `${lang} tracker.${key} has no em dash`);
    }
  }
});
