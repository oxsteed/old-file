// Access control center (client): route gating decisions, the admin page
// model, wiring, and the rule that person-facing copy never mentions why a
// feature is invite-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  decideRoute, matchFeatureRoute, normalizeInviteCode, readPreviewAs, writePreviewAs,
  filterNavItems, matchSectorRoute, navLinkVisible, normalizeSectorCode,
} from '../src/utils/featureAccess.js';
import {
  bulkNumbers, filterSectors, groupSectors, invitableSectors, inviteSummary, levelCounts, opensLevel,
  sameKeys, selectableSectorKeys, selectionState, starterBuckets, stricterLevel, toggleAll, toggleKey,
} from '../src/admin/lib/sectorModel.js';
import {
  filterFeatures, groupBySector, isOpenLevelLocked, isGraduationBlockedByLegalHold, needsSecondAdmin, parseEmails,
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

test('gating: invite-only is unseen (home), pro upgrades, off goes home, allowed renders', () => {
  // Invite-only is unseen unless invited: no early-access teaser on the
  // direct route. Only an invitee stopped by the identity gate sees it.
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: false, reason: 'invite_only' } })), { action: 'home', featureKey: 'lender', sectorKey: null });
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: false, reason: 'identity_verification_required' } })), { action: 'early_access', featureKey: 'lender', sectorKey: null });
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: false, reason: 'pro_required' } })), { action: 'upgrade', featureKey: 'lender', sectorKey: null });
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: false, reason: 'off' } })), { action: 'home', featureKey: 'lender', sectorKey: null });
  assert.deepEqual(decideRoute('/lender/raises', access({ lender: { allowed: true, reason: 'ok' } })), { action: 'render', featureKey: 'lender', sectorKey: null });
  assert.equal(decideRoute('/jobs', access({})).action, 'render');
});

test('gating fails closed: unknown answer on a gated path goes home unseen; loading waits', () => {
  assert.equal(decideRoute('/lender', access({})).action, 'home');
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
  // Slice 4 (D-1254): every tier change needs a second admin, licensed or not.
  assert.equal(needsSecondAdmin(licensed, 'public'), true);
  assert.equal(needsSecondAdmin({ requiresLicense: false }, 'public'), true);
  assert.equal(needsSecondAdmin({ requiresLicense: false }, 'off'), true);
  // Slice 4 (D-1259): a legal hold blocks graduation only, never demotion.
  const held = { key: 'franchise', level: 'invite_only', legalHold: { held: true, reason: 'counsel review' } };
  assert.equal(isGraduationBlockedByLegalHold(held, 'pro'), true);
  assert.equal(isGraduationBlockedByLegalHold(held, 'public'), true);
  assert.equal(isGraduationBlockedByLegalHold(held, 'off'), false);
  assert.equal(isGraduationBlockedByLegalHold(held, 'invite_only'), false);
  assert.equal(isGraduationBlockedByLegalHold({ ...held, legalHold: { held: false } }, 'public'), false);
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
  const PERSON_FACING = ['early', 'preview', 'level', 'levelShort', 'audience', 'sector', 'features', 'sectors', 'sectorSub', 'sectorNav', 'sectorCard', 'home'];
  const banned = /licen|lisans|ترخيص|رخص|regula|régul|regul|reglem|autoris/i;
  for (const lang of LANGS) {
    for (const ns of PERSON_FACING) {
      for (const [key, value] of leaves(catalogs[lang].accessControl[ns])) {
        assert.doesNotMatch(value, banned, `${lang} accessControl.${ns}.${key}`);
      }
    }
  }
  for (const file of [
    'src/pages/EarlyAccessPage.jsx', 'src/components/featureAccess/FeatureAccessRouteGate.jsx', 'src/utils/featureAccess.js',
    'src/pages/SectorEarlyAccessPage.jsx', 'src/components/featureAccess/StarterHome.jsx', 'src/components/featureAccess/SectorIcon.jsx',
  ]) {
    const source = read(file).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(source, /licen|regulat/i, file);
    assert.doesNotMatch(source, /accessControl\.admin\./, `${file} must not use admin copy`);
  }
});

// ── Sectors ──────────────────────────────────────────────────────────────

const sectorRoutes = [
  { key: 'food', routes: ['/food', '/restaurants'], allow: [] },
  { key: 'investor', routes: ['/invest'], allow: [] },
  { key: 'careers', routes: ['/careers'], allow: [] },
];
const sAccess = (features, sectors) => ({ loading: false, routes, features, sectorRoutes, sectors });

test('sector gating: the stricter of feature and sector wins', () => {
  assert.equal(matchSectorRoute('/restaurants/5', sectorRoutes), 'food');
  // Feature open, sector invite-only -> home unseen, attributed to sector.
  assert.deepEqual(
    decideRoute('/invest/opportunities/1', sAccess({ invest: { allowed: true, reason: 'ok' } }, { investor: { allowed: false, reason: 'invite_only' } })),
    { action: 'home', featureKey: null, sectorKey: 'investor' },
  );
  // Sector open, feature off -> home, attributed to the feature.
  assert.deepEqual(
    decideRoute('/invest/opportunities/1', sAccess({ invest: { allowed: false, reason: 'off' } }, { investor: { allowed: true, reason: 'ok' } })),
    { action: 'home', featureKey: 'invest', sectorKey: null },
  );
  // Sector off beats a feature that needs Pro.
  assert.equal(decideRoute('/invest', sAccess({ invest: { allowed: false, reason: 'pro_required' } }, { investor: { allowed: false, reason: 'off' } })).action, 'home');
  // Both open -> render.
  assert.equal(decideRoute('/invest', sAccess({ invest: { allowed: true, reason: 'ok' } }, { investor: { allowed: true, reason: 'ok' } })).action, 'render');
  // Sector-only path with no answer fails closed.
  assert.equal(decideRoute('/careers', sAccess({}, {})).action, 'home');
  assert.equal(decideRoute('/food', sAccess({}, { food: { allowed: true, reason: 'ok' } })).action, 'render');
});

test('nav filtering hides links for hidden sectors and off features, fails closed', () => {
  const access = sAccess({ lender: { allowed: false, reason: 'off' } }, {
    food: { allowed: true, reason: 'ok', visible: true },
    investor: { allowed: false, reason: 'invite_only', visible: false },
  });
  assert.equal(navLinkVisible('/food?x=1', access), true);
  assert.equal(navLinkVisible('/invest', access), false);
  assert.equal(navLinkVisible('/careers', access), false);
  assert.equal(navLinkVisible('/lender', access), false);
  assert.equal(navLinkVisible('/jobs', access), true);
  assert.deepEqual(filterNavItems([{ to: '/food' }, { href: '/invest' }, { path: '/jobs' }], access).length, 2);
  assert.equal(normalizeSectorCode('abcd efgh-jkmn'), 'ABCD-EFGH-JKMN');
});

test('sector model: stricter-of, groups, selection, bulk numbers, starter, invites', () => {
  assert.equal(stricterLevel('public', 'invite_only'), 'invite_only');
  assert.equal(stricterLevel('pro', 'public'), 'pro');
  assert.equal(stricterLevel('public', 'bogus'), 'off');
  assert.equal(opensLevel('invite_only', 'public'), true);
  assert.equal(opensLevel('public', 'off'), false);
  const sectors = [
    { key: 'food', order: 2, level: 'public', counts: { licensed: 0 } },
    { key: 'customer_jobs', order: 1, level: 'public', counts: { licensed: 0 } },
    { key: 'media', order: 3, level: 'public', counts: { licensed: 0 } },
    { key: 'investor', order: 4, level: 'invite_only', counts: { licensed: 2 } },
    { key: 'admin_ops', order: 5, level: 'off', staffOnly: true, counts: { licensed: 0 } },
    { key: 'logistics', order: 6, level: 'off', counts: { licensed: 0 } },
  ];
  const groups = groupSectors(sectors, ['food', 'customer_jobs']);
  assert.deepEqual(groups.map((g) => g.key), ['starter', 'public_other', 'invite_only', 'off']);
  assert.deepEqual(groups[0].items.map((s) => s.key), ['customer_jobs', 'food']);
  assert.deepEqual(groups[3].items.map((s) => s.key), ['logistics', 'admin_ops']);
  assert.deepEqual(filterSectors(sectors, { licensed: 'yes' }).map((s) => s.key), ['investor']);
  assert.deepEqual(filterSectors(sectors, { level: 'staff' }).map((s) => s.key), ['admin_ops']);
  assert.deepEqual(filterSectors(sectors, { query: 'jobs' }).map((s) => s.key), ['customer_jobs']);
  const keys = selectableSectorKeys(sectors);
  assert.ok(!keys.includes('admin_ops'));
  let sel = toggleKey(new Set(), 'food');
  assert.equal(selectionState(sel, keys), 'some');
  sel = toggleAll(sel, keys);
  assert.equal(selectionState(sel, keys), 'all');
  assert.equal(selectionState(toggleAll(sel, keys), keys), 'none');
  const n = bulkNumbers({ items: [
    { key: 'a', action: 'apply', impacts: [1, 2], heldBack: [{ key: 'lender' }] },
    { key: 'b', action: 'pending_second_approval', impacts: [1] },
    { key: 'c', action: 'skipped' },
    { key: 'd', action: 'held_back' },
  ] });
  assert.deepEqual([n.apply, n.pending, n.skipped, n.heldBack, n.featuresChanged], [1, 1, 1, 2, 3]);
  assert.deepEqual(n.heldBackKeys, ['lender', 'd']);
  const b = starterBuckets(sectors, ['food']);
  assert.deepEqual(b.inSet.map((s) => s.key), ['food']);
  assert.deepEqual(b.publicOther.map((s) => s.key), ['customer_jobs', 'media']);
  assert.ok(!b.notEligible.some((s) => s.staffOnly));
  assert.equal(sameKeys(['a', 'b'], ['b', 'a']), true);
  assert.equal(sameKeys(['a'], ['a', 'b']), false);
  assert.deepEqual(invitableSectors(sectors).map((s) => s.key), ['food', 'customer_jobs', 'media', 'investor']);
  const sum = inviteSummary([{ key: 'investor', features: [
    { key: 'invest', featureLevel: 'public' },
    { key: 'lender', featureLevel: 'invite_only', requiresLicense: true, license: { status: 'missing' } },
    { key: 'qr', featureLevel: 'off' },
  ] }], ['investor'], 3);
  assert.deepEqual(sum.perSector[0], { key: 'investor', included: ['invest'], leftOut: ['lender', 'qr'] });
  assert.equal(sum.features, 1);
  assert.equal(levelCounts([{ effectiveLevel: 'public' }, { effectiveLevel: 'off', requiresLicense: true, license: { status: 'missing' } }]).locked, 1);
});

test('sector wiring: routes, starter home, nav filtering', () => {
  const app = read('src/App.jsx');
  assert.match(app, /path="\/early-access\/sector\/:sectorKey"/);
  assert.match(app, /path="\/early-access\/sectors"/);
  assert.match(read('src/components/Navbar.jsx'), /filterNavItems/);
  assert.match(read('src/components/Footer.jsx'), /filterNavItems/);
  for (const lang of LANGS) {
    const ac = catalogs[lang].accessControl;
    assert.equal(Object.keys(ac.sectors).length, 35, lang); // +local_economy (D-2496)
    assert.deepEqual(Object.keys(ac.sectorCard).sort(), Object.keys(ac.sectors).sort(), lang);
  }
});
