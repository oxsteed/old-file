// Access control center (client): route gating decisions, the admin page
// model, wiring, and the rule that person-facing copy never mentions why a
// feature is invite-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  decideRoute, matchFeatureRoute, normalizeInviteCode, readPreviewAs, writePreviewAs,
} from '../src/utils/featureAccess.js';
import {
  filterFeatures, groupBySector, isOpenLevelLocked, needsSecondAdmin, parseEmails,
  previewHref, summaryTiles, validReason, levelDiffers,
} from '../src/admin/lib/accessControlModel.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const LANGS = ['en', 'fr', 'es', 'ht', 'ar'];
const catalogs = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(read(`src/locales/${l}.json`))]));

const routes = [
  { key: 'lender', routes: ['/lender'], allow: ['/lender/invite'] },
  { key: 'invest', routes: ['/invest', '/investments'], allow: [] },
  { key: 'investCommitments', routes: ['/invest/opportunities/:id/commit'], allow: [] },
  { key: 'franchise', routes: ['/franchise'], allow: ['/franchise/invitations'] },
];
const access = (features) => ({ loading: false, routes, features });

test('route matching: most specific wins, allow lists pass, segments are exact', () => {
  assert.equal(matchFeatureRoute('/lender/dashboard', routes), 'lender');
  assert.equal(matchFeatureRoute('/lender/invite', routes), null);
  assert.equal(matchFeatureRoute('/invest/opportunities/9/commit', routes), 'investCommitments');
  assert.equal(matchFeatureRoute('/invest/opportunities/9', routes), 'invest');
  assert.equal(matchFeatureRoute('/investor/dashboard', routes), null);
  assert.equal(matchFeatureRoute('/franchise/invitations/abc', routes), null);
  assert.equal(matchFeatureRoute('/jobs', routes), null);
});

test('gating: invite-only shows early access, pro upgrades, off goes home, allowed renders', () => {
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: false, reason: 'invite_only' } })), { action: 'early_access', featureKey: 'lender' });
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: false, reason: 'pro_required' } })), { action: 'upgrade', featureKey: 'lender' });
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: false, reason: 'off' } })), { action: 'home', featureKey: 'lender' });
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: true, reason: 'ok' } })), { action: 'render', featureKey: 'lender' });
  assert.equal(decideRoute('/jobs', access({})).action, 'render');
});

test('gating fails closed: unknown answer on a gated path shows early access; loading waits', () => {
  assert.equal(decideRoute('/lender', access({})).action, 'early_access');
  assert.equal(decideRoute('/lender', { loading: true, routes, features: null }).action, 'loading');
  assert.equal(decideRoute('/early-access/lender', access({})).action, 'render');
});

test('preview-as storage only accepts known audiences', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  writePreviewAs('guest', storage);
  assert.equal(readPreviewAs(storage), 'guest');
  writePreviewAs('root', storage);
  assert.equal(readPreviewAs(storage), null);
});

test('invite codes normalize to XXXXX-XXXXX', () => {
  assert.equal(normalizeInviteCode('abcde fghjk'), 'ABCDE-FGHJK');
  assert.equal(normalizeInviteCode('ab-c'), 'ABC');
});

test('admin model: license lock, second admin, filters, tiles', () => {
  const licensed = { key: 'lender', requiresLicense: true, license: { status: 'missing' } };
  assert.equal(isOpenLevelLocked(licensed, 'public'), true);
  assert.equal(isOpenLevelLocked(licensed, 'pro'), true);
  assert.equal(isOpenLevelLocked(licensed, 'invite_only'), false);
  assert.equal(isOpenLevelLocked({ ...licensed, license: { status: 'valid' } }, 'public'), false);
  assert.equal(isOpenLevelLocked({ ...licensed, license: { status: 'expired' } }, 'public'), true);
  assert.equal(needsSecondAdmin(licensed, 'public'), true);
  assert.equal(needsSecondAdmin({ requiresLicense: false }, 'public'), false);
  const features = [
    { key: 'lender', sector: 'lending', effectiveLevel: 'invite_only', level: 'public' },
    { key: 'templates', sector: 'growth', effectiveLevel: 'public', level: 'public' },
  ];
  assert.deepEqual(filterFeatures(features, { level: 'public' }).map((f) => f.key), ['templates']);
  assert.deepEqual(filterFeatures(features, { query: 'lend' }).map((f) => f.key), ['lender']);
  assert.deepEqual(groupBySector(features).map((g) => g.sector), ['lending', 'growth']);
  assert.deepEqual(summaryTiles({ public: 3, pro: 1, invite_only: 2, off: 0 }).map((t) => t.value), [3, 1, 2, 0]);
  assert.equal(levelDiffers(features[0]), true);
  assert.deepEqual(parseEmails('A@x.com, b@x.com;a@x.com'), ['a@x.com', 'b@x.com']);
  assert.equal(validReason('abcd'), false);
  assert.equal(validReason('abcde'), true);
  assert.equal(previewHref({ key: 'lender', enforcement: { client: ['/lender'] } }, 'guest'), '/lender?previewAs=guest');
  assert.equal(previewHref({ key: 'qrCredit', enforcement: { client: [] } }, 'pro'), '/early-access/qrCredit?previewAs=pro');
});

test('wiring: early-access route, gate around routes, admin route, nav and SPA allowlist', () => {
  const app = read('src/App.jsx');
  assert.match(app, /<Route path="\/early-access\/:featureKey" element={<EarlyAccessPage \/>} \/>/);
  assert.ok(app.indexOf('<FeatureAccessRouteGate>') < app.indexOf('<LaunchScopeRouteGate>'));
  assert.match(read('src/admin/adminRouteManifest.js'), /accessControl: defineRoute\('\/admin\/super\/access-control', \{ grant: 'manage_settings' \}\)/);
  assert.match(read('src/admin/AdminApp.jsx'), /<GrantGuard grant={adminRoute\('accessControl'\).grant}><AccessControl \/><\/GrantGuard>/);
  assert.match(read('src/admin/layouts/AdminLayout.jsx'), /tabKey: 'accessControl'.*labelKey: 'adminNav.accessControl'/);
  assert.match(fs.readFileSync(path.join(root, '../server/utils/adminSpaRoutes.js'), 'utf8'), /'\/admin\/super\/access-control'/);
  assert.match(read('src/api/axios.js'), /X-OxSteed-Preview-As/);
});

const leaves = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) => (
  typeof v === 'string' ? [[`${prefix}${k}`, v]] : leaves(v, `${prefix}${k}.`)));

test('all five locales carry every access-control key', () => {
  const enKeys = leaves(catalogs.en.accessControl).map(([k]) => k).sort();
  assert.ok(enKeys.length > 200);
  for (const lang of LANGS) {
    assert.deepEqual(leaves(catalogs[lang].accessControl).map(([k]) => k).sort(), enKeys, lang);
    assert.ok(catalogs[lang].adminNav.accessControl, `${lang} adminNav.accessControl`);
  }
});

test('person-facing copy never mentions licensing or regulators', () => {
  const PERSON_FACING = ['early', 'preview', 'level', 'levelShort', 'audience', 'sector', 'features'];
  const banned = /licen|lisans|ترخيص|رخص|regula|régul|regul|reglem|autoris/i;
  for (const lang of LANGS) {
    for (const ns of PERSON_FACING) {
      for (const [key, value] of leaves(catalogs[lang].accessControl[ns])) {
        assert.doesNotMatch(value, banned, `${lang} accessControl.${ns}.${key}`);
      }
    }
  }
  for (const file of ['src/pages/EarlyAccessPage.jsx', 'src/components/featureAccess/FeatureAccessRouteGate.jsx', 'src/utils/featureAccess.js']) {
    const source = read(file).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(source, /licen|regulat/i, file);
    assert.doesNotMatch(source, /accessControl\.admin\./, `${file} must not use admin copy`);
  }
});
