// Access page (/access) and the customer-first sign-up: card mapping, safe
// links, the invited welcome pick, wiring, locales and plain wording.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { accessActionKey, accessBadge, groupAccessAreas, isSectorKey, safeAccessHref, welcomeSector } from '../src/utils/accessAreas.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const LANGS = ['en', 'fr', 'es', 'ht', 'ar'];
const catalogs = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(read(`src/locales/${l}.json`))]));
const leaves = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) => (
  typeof v === 'string' ? [[`${prefix}${k}`, v]] : leaves(v, `${prefix}${k}.`)));

test('badges follow the existing application states', () => {
  assert.deepEqual(accessBadge({ group: 'ready', status: 'none', action: 'open' }), { tone: 'ok', key: 'access.badge.ready' });
  assert.equal(accessBadge({ group: 'apply', status: 'none', action: 'apply' }), null);
  assert.equal(accessBadge({ group: 'ready', status: 'none', action: 'sign_in' }), null);
  assert.deepEqual(accessBadge({ group: 'apply', status: 'in_review' }), { tone: 'review', key: 'access.badge.inReview' });
  assert.deepEqual(accessBadge({ group: 'apply', status: 'ready' }), { tone: 'ok', key: 'access.badge.approved' });
  assert.deepEqual(accessBadge({ group: 'apply', status: 'draft' }), { tone: 'wait', key: 'access.badge.draft' });
  assert.deepEqual(accessBadge({ group: 'apply', status: 'needs_info' }), { tone: 'review', key: 'access.badge.needsInfo' });
});

test('in review shows a note instead of a button; other actions map to labels', () => {
  assert.equal(accessActionKey({ status: 'in_review', action: 'view' }), null);
  assert.equal(accessActionKey({ status: 'none', action: 'apply' }), 'access.action.apply');
  assert.equal(accessActionKey({ status: 'draft', action: 'continue' }), 'access.action.continue');
  assert.equal(accessActionKey({ status: 'none', action: 'sign_in' }), 'access.action.signIn');
  assert.equal(accessActionKey({ status: 'none', action: 'nonsense' }), null);
});

test('only same-site paths are followed', () => {
  assert.equal(safeAccessHref('/settings/applications?apply=business.own'), '/settings/applications?apply=business.own');
  for (const bad of ['https://evil.test', '//evil.test', 'javascript:alert(1)', '/\\evil', null, 42]) {
    assert.equal(safeAccessHref(bad), null, String(bad));
  }
});

test('welcome picks the linked invited sector, then a just-claimed one, then the first', () => {
  const areas = { invited: [{ sector: 'investor' }, { sector: 'restaurant_owner', justClaimed: true }] };
  assert.equal(welcomeSector(areas, 'investor'), 'investor');
  assert.equal(welcomeSector(areas, 'helper'), 'restaurant_owner');
  assert.equal(welcomeSector(areas, null), 'restaurant_owner');
  assert.equal(welcomeSector({ invited: [{ sector: 'investor' }] }, '../x'), 'investor');
  assert.equal(welcomeSector({ invited: [] }, 'investor'), null);
  assert.equal(welcomeSector(null, null), null);
  assert.equal(isSectorKey('restaurant_owner'), true);
  assert.equal(isSectorKey('../admin'), false);
});

test('wiring: routes, footer Explore link, API, sign-up hand-off', () => {
  const app = read('src/App.jsx');
  assert.match(app, /path="\/access" element=/);
  assert.match(app, /path="\/access\/welcome\/:sectorKey" element=\{<Guarded><ProtectedRoute>/);
  // Approved footer mockup (2026-12-22): the /access hub has no footer entry.
  assert.doesNotMatch(read('src/utils/footerNavigation.js'), /link\('\/access'/);
  assert.match(read('src/api/accessControl.js'), /fetchAccessAreas = \(\) => data\(api\.get\('\/feature-access\/areas'\)\)/);
  assert.match(read('src/pages/Settings/ApplicationsPage.jsx'), /params\.get\('apply'\)/);
  const join = read('src/pages/JoinPage.jsx');
  assert.doesNotMatch(join, /signup-mode-card|signup-more-goals|signup-admission-help|moreWays|COMMON_SIGNUP_PERSONAS/);
  assert.match(join, /welcomeSector\(areas, invitedSector\)/);
  assert.match(join, /`\/access\/welcome\/\$\{welcome\}`/);
  assert.match(join, /<InvitationAcceptPanel /);
  assert.match(join, /\/auth\/register\/resume/);
});

test('all five locales carry every Access key, the footer label and the customer sign-up subtitle', () => {
  const enKeys = leaves(catalogs.en.access).map(([k]) => k).sort();
  assert.ok(enKeys.length > 60);
  for (const lang of LANGS) {
    assert.deepEqual(leaves(catalogs[lang].access).map(([k]) => k).sort(), enKeys, lang);
    for (const [key, value] of leaves(catalogs[lang].access)) assert.ok(value.trim(), `${lang} access.${key}`);
    assert.ok(catalogs[lang].footer.access, `${lang} footer.access`);
    const common = JSON.parse(read(`src/i18n/locales/${lang}/common.json`));
    assert.equal(catalogs[lang].signupUpgrade.subtitle, common.signupUpgrade.subtitle, lang);
    assert.ok(catalogs[lang].access.invitedLead.includes('{{email}}'), lang);
    assert.ok(catalogs[lang].access.welcome.enter.includes('{{name}}'), lang);
  }
  assert.equal(catalogs.en.signupUpgrade.subtitle, 'One account. Start as a customer.');
});

test('Access copy never mentions licensing or regulators', () => {
  const banned = /licen|lisans|ترخيص|رخص|regula|régul|regul|reglem|autoris/i;
  for (const lang of LANGS) {
    for (const [key, value] of leaves(catalogs[lang].access)) assert.doesNotMatch(value, banned, `${lang} access.${key}`);
    assert.doesNotMatch(catalogs[lang].signupUpgrade.subtitle, banned, lang);
  }
  for (const file of ['src/pages/AccessPage.jsx', 'src/utils/accessAreas.js']) {
    assert.doesNotMatch(read(file).replace(/^\s*\/\/.*$/gm, ''), /licen|regulat/i, file);
  }
});

test('state drives the section: ready areas render in Ready, never under Apply (D-2009)', () => {
  const grouped = groupAccessAreas({
    invited: [{ sector: 'investor', group: 'invited', status: 'ready', action: 'open' }],
    ready: [
      { sector: 'helper', group: 'ready', status: 'none', action: 'open' },
      { sector: 'learn', group: 'ready', status: 'in_review', action: 'view' },
    ],
    apply: [
      // The live bug: owned areas labeled Ready with Open, grouped in Apply.
      { sector: 'business_owner', group: 'apply', status: 'ready', action: 'open' },
      { sector: 'restaurant_owner', group: 'apply', status: 'ready', action: 'open' },
      { sector: 'consultant', group: 'apply', status: 'needs_info', action: 'continue' },
      { sector: 'tool_rental', group: 'apply', status: 'draft', action: 'continue' },
      { sector: 'logistics', group: 'apply', status: 'none', action: 'apply' },
    ],
  });
  assert.deepEqual(grouped.ready.map((a) => a.sector), ['helper', 'learn', 'business_owner', 'restaurant_owner']);
  assert.ok(grouped.ready.every((a) => a.group === 'ready'));
  assert.deepEqual(grouped.apply.map((a) => a.sector), ['consultant', 'tool_rental', 'logistics']);
  // Invited stays invited; it is not pulled into Ready.
  assert.deepEqual(grouped.invited.map((a) => a.sector), ['investor']);
  assert.deepEqual(groupAccessAreas(null), { invited: [], ready: [], apply: [] });
  // Both surfaces render through the same grouping.
  assert.match(read('src/pages/AccessPage.jsx'), /groupAccessAreas\(data\)/);
  assert.match(read('src/pages/Settings/SettingsAccessPage.jsx'), /groupAccessAreas\(areas\)/);
});
