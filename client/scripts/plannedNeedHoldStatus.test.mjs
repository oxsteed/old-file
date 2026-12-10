/**
 * G1-D4 — the 72h preferred-helper hold countdown + broadcast button never
 * render. The mount condition in PlannedNeedsPage.jsx was
 * `isActive && need.preferred_helper_id && need.status === 'published'`,
 * but isActive excludes 'published', so the condition could never be true
 * and PlannedNeedHoldStatus had no other mount. Its inline fund form
 * would fail anyway: addToFund rejects 'published' and the form posts
 * without an Idempotency-Key, so the form must not survive in the
 * component either.
 *
 * Source-level guard (no jsdom in this repo's node --test client suite):
 *  - the PlannedNeedHoldStatus mount no longer requires isActive;
 *  - PlannedNeedHoldStatus posts no /fund request.
 *
 * Run: node --test scripts/plannedNeedHoldStatus.test.mjs (from client/)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const page = readFileSync(path.join(root, '..', 'src', 'pages', 'PlannedNeedsPage.jsx'), 'utf8');
const hold = readFileSync(path.join(root, '..', 'src', 'components', 'PlannedNeedHoldStatus.jsx'), 'utf8');

test('G1-D4: PlannedNeedHoldStatus mounts for published needs with a preferred helper', () => {
  const mount = page.split('\n').find((line) => line.includes('PlannedNeedHoldStatus need='));
  assert.ok(mount, 'PlannedNeedHoldStatus mount not found in PlannedNeedsPage.jsx');
  assert.ok(mount.includes("need.status === 'published'"), 'mount must require published status');
  assert.ok(mount.includes('need.preferred_helper_id'), 'mount must require a preferred helper');
  assert.ok(!mount.includes('isActive'), 'mount must not require isActive (it excludes published)');
});

test('G1-D4: PlannedNeedHoldStatus has no fund form that could post to a published need', () => {
  assert.ok(!hold.includes('/fund'), 'PlannedNeedHoldStatus must not post to the /fund endpoint');
  assert.ok(!hold.includes('handleAddFund'), 'PlannedNeedHoldStatus must not keep the dead fund handler');
});
