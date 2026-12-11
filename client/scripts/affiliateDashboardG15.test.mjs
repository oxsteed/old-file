// Group 15 fix loop (G15-B13, 781; D-1930, D-1931) — affiliate dashboard contract.
//
// Run: node --test scripts/affiliateDashboardG15.test.mjs
//
// The contract:
//   1. The payout modal warns that only the fulfilled share is paid and
//      fulfillment recorded after the claim is not paid on that payout
//      (the warn leg: no defer, no top-up rows).
//   2. The kit create form picks a skill over GET /helpers/skills and
//      posts its skillId; the kit detail shows skillName and edits the
//      skill with a PATCH.
//   3. Every new user-visible string exists in all five locales with key
//      parity, is referenced via t('ns.key') with no defaultValue, and
//      contains no em dash.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(p, 'utf8');

const page = read(path.join(root, 'src', 'pages', 'AffiliateDashboardPage.jsx'));
const locales = ['en', 'es', 'fr', 'ht', 'ar'].map((l) =>
  JSON.parse(read(path.join(root, 'src', 'locales', `${l}.json`)))
);
const SKILL_KEYS = ['title', 'searchPlaceholder', 'none', 'save', 'clear', 'saveFailed'];

test('payout modal warns that fulfillment after the claim is not paid', () => {
  const warnAt = page.indexOf('affiliateDashboard.payout.partialFulfillmentWarning');
  assert.ok(warnAt > -1, 'warning key is rendered');
  // The warning sits in the payout modal, between the claim-all toggle
  // and the Stripe note, so the owner reads it before claiming.
  const claimAllAt = page.indexOf('affiliateDashboard.payout.claimAll');
  const noteAt = page.indexOf("t('affiliateDashboard.payout.note')");
  assert.ok(warnAt > claimAllAt && warnAt < noteAt, 'warning renders inside the payout modal');
  const warnLine = page.split('\n').find((l) => l.includes('partialFulfillmentWarning'));
  assert.match(warnLine, /amber/, 'warning is styled as an amber warning, not body copy');
});

test('kit create form picks a skill and posts its skillId', () => {
  assert.match(page, /api\.get\('\/helpers\/skills'/, 'skill search uses the public skills endpoint');
  assert.match(page, /skillId: newKitSkillPicked\?\.id/, 'create posts the picked skillId');
  assert.match(page, /t\('affiliateDashboard\.kits\.skill\.searchPlaceholder'\)/);
});

test('kit detail shows skillName and edits the skill by PATCH', () => {
  assert.match(page, /kitDetail\.skillName/, 'detail shows the skill name');
  assert.match(page, /\{ skillId: picked\.id \}/, 'save PATCHes the picked skillId');
  assert.match(page, /\{ skillId: null \}/, 'clear PATCHes skillId null');
  assert.match(page, /t\('affiliateDashboard\.kits\.skill\.save'\)/);
  assert.match(page, /t\('affiliateDashboard\.kits\.skill\.clear'\)/);
});

test('new keys have parity across all five locales', () => {
  for (const locale of locales) {
    assert.equal(typeof locale.affiliateDashboard.payout.partialFulfillmentWarning, 'string');
    const skill = locale.affiliateDashboard.kits.skill;
    assert.ok(skill, 'kits.skill exists');
    for (const key of SKILL_KEYS) {
      assert.equal(typeof skill[key], 'string', `kits.skill.${key} is a string`);
    }
  }
});

test('new keys use t() with no defaultValue', () => {
  assert.doesNotMatch(
    page,
    /t\('affiliateDashboard\.(payout\.partialFulfillmentWarning|kits\.skill\.[a-zA-Z]+)'[^)]*defaultValue/
  );
});

test('new strings contain no em dashes', () => {
  for (const locale of locales) {
    assert.doesNotMatch(locale.affiliateDashboard.payout.partialFulfillmentWarning, /\u2014/);
    for (const value of Object.values(locale.affiliateDashboard.kits.skill)) {
      assert.doesNotMatch(value, /\u2014/);
    }
  }
});
