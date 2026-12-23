import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { footerNavigation, footerYourOxSteed } from '../src/utils/footerNavigation.js';
import { displayPlaceName } from '../src/utils/placeName.js';
import { setCachedHiddenPagePatterns, clearCachedHiddenPagePatterns } from '../src/utils/pageVisibilityMatch.js';
import { LAUNCH_VISIBILITY } from '../src/utils/launchScope.js';

// Approved "Footer After Fixes" mockup (2026-12-22) gate: six balanced
// columns of six, one home per destination, no /access hub, no internal
// codenames, stable Your OxSteed strip, legal row with Manage Cookies
// inline, support lane, newsletter privacy link.
const paths = groups => groups.map(group => group.links.map(item => item.to || `action:${item.action}`));
const guestAccount = ['/login', '/join', '/dashboard', '/business-hub', '/oxsteed-credit', 'action:join-team'];
const signedInAccount = ['/post-job', '/dashboard', '/business-hub', '/oxsteed-credit', '/careers/me', 'action:join-team'];
const expected = [
  ['/discover', '/helpers', '/restaurants', '/products', '/jobs', '/food-trucks'],
  ['/direct', '/delivery', '/media', '/logistics', '/tool-rentals', '/pricing'],
  ['/how-it-works', '/learn', '/community', '/careers/interview-tips', '/careers/salaries', '/trust'],
  ['/about', '/careers', '/careers/employers', '/press', '/referrals', '/blog'],
  guestAccount,
  ['/support', '/support/report', '/safety', '/verify', '/faqs', '/status'],
];

test('six balanced columns, one home per destination, for guests and signed-in accounts', () => {
  for (const user of [null, ...['customer', 'helper', 'business_owner', 'business_employee', 'admin'].map(default_mode => ({ id: 1, default_mode }))]) {
    const groups = footerNavigation(user);
    assert.deepEqual(groups.map(group => group.id), ['explore', 'services', 'resources', 'company', 'account', 'support']);
    assert.deepEqual(paths(groups), [...expected.slice(0, 4), user ? signedInAccount : guestAccount, expected[5]]);
    assert.deepEqual(groups.map(group => group.links.length), [6, 6, 6, 6, 6, 6]);
    const destinations = paths(groups).flat().filter(item => item.startsWith('/'));
    assert.equal(new Set(destinations).size, destinations.length, `duplicate footer destination for ${user?.default_mode || 'guest'}`);
    for (const banned of ['/access', '/pro', '/vortex', '/consulting-intake']) {
      assert.ok(!destinations.includes(banned), banned);
    }
  }
});

test('launch visibility removes only its own column entry', () => {
  const mediaOff = footerNavigation(null, { visibility: { ...LAUNCH_VISIBILITY, oxsteedMedia: false } });
  assert.deepEqual(paths(mediaOff)[1], ['/direct', '/delivery', '/logistics', '/tool-rentals', '/pricing']);
  const marketplaceOff = footerNavigation(null, { visibility: { ...LAUNCH_VISIBILITY, productMarketplace: false } });
  assert.deepEqual(paths(marketplaceOff)[0], ['/discover', '/helpers', '/restaurants', '/jobs', '/food-trucks']);
});

test('Your OxSteed strip is signed-in only, tenant-named, deduped against columns', () => {
  const projection = {
    flags: { accessProjection: true },
    access: {
      personal: ['customer', 'helper.offer_services', 'business.own'],
      organizations: [{ id: 'b-7', name: 'to pare food' }],
      activation: { 'helper.offer_services': 'active', 'business.own': 'active' },
    },
  };
  assert.deepEqual(footerYourOxSteed(null, { projection }), [], 'guests never see the strip');
  const strip = footerYourOxSteed({ id: 1 }, { projection });
  assert.deepEqual(strip.map(item => item.to), ['/helper-dashboard', '/business/b-7/workspace']);
  // D-2780: the tenant's real name leads; labelKey stays a catalog key.
  assert.equal(strip[1].labelKey, 'nav.businessWorkspace');
  assert.equal(strip[1].tenantName, 'to pare food');
  assert.equal(strip[1].tenantName[0].toUpperCase(), 'T');
});

test('Your OxSteed strip hides nonhuman actors and carries entitled tools', () => {
  const nonhuman = footerYourOxSteed({ id: 2 }, {
    projection: { flags: { accessProjection: true }, access: { actorType: 'nonhuman', personal: ['helper.offer_services'] } },
  });
  assert.deepEqual(nonhuman, []);
  const pro = { id: 1, role: 'helper_pro' };
  assert.deepEqual(footerYourOxSteed(pro).map(item => item.to), ['/qr-generator']);
  assert.deepEqual(footerYourOxSteed({ id: 1 }, { showSupportWorkspace: true }).map(item => item.to), ['/support/agent']);
  assert.deepEqual(footerYourOxSteed({ id: 1 }, { showSupportWorkspace: false }), []);
  assert.deepEqual(footerYourOxSteed(pro, { visibility: { ...LAUNCH_VISIBILITY, genericQrGenerator: false } }), []);
});

test('place names display with correct casing', () => {
  assert.equal(displayPlaceName('springfield'), 'Springfield');
  assert.equal(displayPlaceName('SPRINGFIELD'), 'Springfield');
  assert.equal(displayPlaceName('new york'), 'New York');
  assert.equal(displayPlaceName('port-au-prince'), 'Port-Au-Prince');
  assert.equal(displayPlaceName('McAllen'), 'McAllen', 'deliberate casing passes through');
  assert.equal(displayPlaceName('  springfield  '), 'Springfield');
});

test('new footer labels have matching legacy and namespaced translations in all five languages', async () => {
  for (const language of ['en', 'es', 'fr', 'ht', 'ar']) {
    const legacy = JSON.parse(await readFile(new URL(`../src/locales/${language}.json`, import.meta.url)));
    const common = JSON.parse(await readFile(new URL(`../src/i18n/locales/${language}/common.json`, import.meta.url)));
    for (const key of ['explore', 'services', 'help', 'compactTagline', 'teamAccess', 'verification', 'needHand', 'needHandBody', 'chatWithSupport']) {
      assert.ok(legacy.footer[key]?.trim(), `${language} ${key}`);
      assert.equal(legacy.footer[key], common.footer[key], `${language} ${key} parity`);
    }
    assert.ok(legacy.newsletter.privacyLink?.trim(), `${language} newsletter.privacyLink`);
    for (const key of ['vortexTitle', 'vortexTabCode', 'vortexTabToken', 'vortexDesc', 'vortexCodeDesc', 'vortexTokenDesc']) {
      assert.doesNotMatch(legacy.footer[key], /vortex|legacy/i, `${language} ${key}`);
    }
  }
});

test('SWEEP-1: hidden footer links are dropped for guests and non-admins but kept for admins', () => {
  setCachedHiddenPagePatterns([{ pattern: '/careers/salaries', scope: 'exact' }]);
  try {
    const flat = (groups) => groups.flatMap((group) => group.links.map((item) => item.to));
    assert.ok(flat(footerNavigation({ id: 1, role: 'admin' })).includes('/careers/salaries'));
    assert.ok(flat(footerNavigation({ id: 1, role: 'super_admin' })).includes('/careers/salaries'));
    assert.ok(!flat(footerNavigation(null)).includes('/careers/salaries'));
    assert.ok(!flat(footerNavigation({ id: 2, role: 'customer' })).includes('/careers/salaries'));
  } finally {
    clearCachedHiddenPagePatterns();
  }
});

test('footer surface: strip, support lane, legal inline, deletions stay deleted', async () => {
  const jsx = await readFile(new URL('../src/components/Footer.jsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/components/Footer.css', import.meta.url), 'utf8');
  const newsletter = await readFile(new URL('../src/components/NewsletterSignup.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /<OxSteedIcon className="site-footer__mark"/);
  assert.match(jsx, /\{user && \(\s*\n\s*<nav className="site-footer__your-oxsteed"/);
  assert.ok(jsx.indexOf('site-footer__your-oxsteed') < jsx.indexOf('site-footer__link-grid'));
  assert.match(css, /\.site-footer__your-oxsteed \{[^}]*min-height:/);
  assert.ok(jsx.indexOf('site-footer__support-lane') < jsx.indexOf('site-footer__divider'));
  assert.match(jsx, /oxsteed:open-support/);
  assert.match(jsx, /footer\.chatWithSupport/);
  assert.doesNotMatch(jsx, /legal-sep/);
  assert.match(css, /\.site-footer__legal-links \{[^}]*column-gap:/);
  const legal = jsx.slice(jsx.indexOf('site-footer__legal-links'), jsx.indexOf('site-footer__badges'));
  assert.match(legal, /footer\.manageCookies/);
  assert.doesNotMatch(jsx, /verifiedSafeLocal|site-footer__verified/);
  assert.equal((jsx.match(/ui\.footer\.vortex_redeem/g) || []).length, 1, 'join action has one home');
  assert.match(newsletter, /newsletter\.privacyLink/);
  assert.match(newsletter, /to="\/privacy"/);
  for (const key of ['facebook', 'instagram', 'linkedin', 'x', 'appStore', 'googlePlay']) {
    assert.match(jsx, new RegExp(`siteLinks\\.${key}`), key);
  }
});

test('mobile footer groups collapse behind heading toggles, desktop stays expanded (D-2010)', async () => {
  const jsx = await readFile(new URL('../src/components/Footer.jsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/components/Footer.css', import.meta.url), 'utf8');
  assert.match(jsx, /const \[openGroup, setOpenGroup\] = useState\(null\)/);
  assert.match(jsx, /setOpenGroup\(open \? null : group\.id\)/);
  assert.doesNotMatch(jsx, /useIsMobile/);
  assert.doesNotMatch(jsx, /hidden=\{/);
  assert.match(jsx, /className="site-footer__heading-label"/);
  assert.match(jsx, /className="site-footer__group-toggle"\s*\n\s*aria-expanded=\{open\}\s*\n\s*aria-controls=\{`\$\{footerId\}-\$\{group\.id\}-links`\}\s*\n\s*aria-label=\{t\('footer\.groupLinks'/);
  assert.match(jsx, /data-track=\{`ui\.footer\.group_toggle_\$\{group\.id\}`\}/);
  const mobile = css.slice(css.indexOf('@media (max-width: 720px)'));
  assert.match(mobile, /\.site-footer__link-grid \{ grid-template-columns: 1fr;/);
  assert.match(mobile, /\.site-footer__group:not\(\.is-open\) \.site-footer__group-links \{ display: none; \}/);
  assert.match(mobile, /\.site-footer__group-toggle \{ display: flex; \}/);
  assert.match(mobile, /\.site-footer__heading-label \{ display: none; \}/);
  assert.match(css, /\.site-footer__group-toggle \{\n  display: none;/);
  assert.match(css, /\.site-footer__group\.is-open \.site-footer__group-toggle::after \{ transform: rotate\(225deg\); \}/);
  assert.ok(jsx.indexOf('site-footer__bottom') > jsx.indexOf('site-footer__link-grid'));
  assert.doesNotMatch(jsx.slice(jsx.indexOf('site-footer__bottom')), /group-toggle|group-links/);
  assert.ok(jsx.indexOf('site-footer__brand') < jsx.indexOf('site-footer__link-grid'));
  assert.doesNotMatch(mobile, /\.site-footer__(brand|badges|legal-links|bottom)[^{]*\{[^}]*display: none/);
  assert.match(mobile, /\.site-footer__support-button \{ width: 100%; \}/);
});
