import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { footerNavigation } from '../src/utils/footerNavigation.js';
import { setCachedHiddenPagePatterns, clearCachedHiddenPagePatterns } from '../src/utils/pageVisibilityMatch.js';
import { LAUNCH_VISIBILITY } from '../src/utils/launchScope.js';

const paths = groups => groups.map(group => group.links.map(item => item.to));
const signedInAccount = ['/post-job', '/dashboard', '/dashboard', '/oxsteed-credit', '/referrals', '/careers/me'];
const expected = [['/helpers', '/restaurants', '/jobs', '/helpers', '/discover', '/top-rated', '/access'],
  ['/direct', '/pro', '/delivery', '/media', '/products', '/food-trucks'],
  ['/how-it-works', '/community', '/tool-rentals', '/learn', '/blog', '/trust'],
  ['/about', '/careers', '/careers/employers', '/careers/salaries', '/careers/interview-tips', '/press'],
  ['/login', '/join', '/dashboard', '/dashboard', '/oxsteed-credit', '/referrals'],
  ['/support', '/support', '/trust', '/support/report', '/faqs', '/pricing', '/safety', '/status']];
test('footer destinations and order stay consistent for guests, current modes and legacy accounts', () => {
  // Public footer links describe customer discovery and public products.
  // Team, staff, and specialist workspaces are never advertised as guest tools.
  const expectedPro = [expected[0], expected[1], ['/how-it-works', '/community', '/tool-rentals', '/learn', '/blog', '/trust', '/qr-generator'], expected[3], signedInAccount, expected[5]];
  const mediaOff = [expected[0], ['/direct', '/pro', '/delivery', '/products', '/food-trucks'], expected[2], expected[3], expected[4], expected[5]];
  const mediaOffPro = [mediaOff[0], mediaOff[1], ['/how-it-works', '/community', '/tool-rentals', '/learn', '/blog', '/trust', '/qr-generator'], mediaOff[3], signedInAccount, mediaOff[5]];
  const marketplaceOff = [expected[0], ['/direct', '/pro', '/delivery', '/media', '/food-trucks'], expected[2], expected[3], expected[4], expected[5]];
  for (const user of [null, ...['customer', 'helper', 'business_owner', 'business_employee', 'admin'].map(default_mode => ({id:1,default_mode}))]) {
    const account = user ? signedInAccount : expected[4];
    const expectedForUser = [...expected.slice(0, 4), account, expected[5]];
    const mediaOffForUser = [...mediaOff.slice(0, 4), account, mediaOff[5]];
    const marketplaceOffForUser = [...marketplaceOff.slice(0, 4), account, marketplaceOff[5]];
    assert.deepEqual(paths(footerNavigation(user)), expectedForUser);
    assert.deepEqual(paths(footerNavigation(user, { visibility: { ...LAUNCH_VISIBILITY, oxsteedMedia: false } })), mediaOffForUser);
    assert.deepEqual(paths(footerNavigation(user, { visibility: { ...LAUNCH_VISIBILITY, productMarketplace: false } })), marketplaceOffForUser);
    assert.deepEqual(footerNavigation(user).map(group => group.id), ['explore', 'services', 'resources', 'company', 'account', 'support']);
    assert.ok(!paths(footerNavigation(user)).flat().some(path => ['/vortex', '/consulting-intake', '/logistics'].includes(path)));
  }
  const pro = { id: 1, role: 'helper_pro' };
  assert.deepEqual(paths(footerNavigation(pro)), expectedPro);
  assert.deepEqual(paths(footerNavigation(pro, { visibility: { ...LAUNCH_VISIBILITY, oxsteedMedia: false } })), mediaOffPro);
});
test('launch flags and Pro entitlement independently gate secondary destinations', () => {
  const pro = { id: 1, role: 'helper_pro' };
  const visibility = {...LAUNCH_VISIBILITY, oxsteedMedia:false, productMarketplace:true, footerUtilityPills:false, genericQrGenerator:true};
  assert.deepEqual(paths(footerNavigation(pro, { visibility })), [expected[0], ['/direct','/pro','/delivery','/products','/food-trucks'], ['/how-it-works','/community','/tool-rentals','/learn','/blog','/trust','/qr-generator'], expected[3], signedInAccount, expected[5]]);
  for (const user of [null, {id:2,role:'helper',membership_tier:'free'}]) {
    assert.ok(!paths(footerNavigation(user, {visibility})).flat().includes('/qr-generator'));
  }
  // All-launch flip (2026-11-04): genericQrGenerator defaults on, so a
  // Pro user gets /qr-generator by default; non-Pro users still do not.
  assert.ok(paths(footerNavigation(pro)).flat().includes('/qr-generator'));
  assert.ok(!paths(footerNavigation(null)).flat().includes('/qr-generator'));
  assert.ok(!paths(footerNavigation(pro, { visibility: { ...LAUNCH_VISIBILITY, genericQrGenerator: false } })).flat().includes('/qr-generator'));
});
test('Support workspace requires both a signed-in account and confirmed membership', () => {
  assert.ok(!paths(footerNavigation(null, {showSupportWorkspace:true})).flat().includes('/support/agent'));
  assert.ok(!paths(footerNavigation({id:1})).flat().includes('/support/agent'));
  assert.deepEqual(paths(footerNavigation({id:1}, {showSupportWorkspace:true}))[4], [...signedInAccount, '/support/agent']);
});
test('authenticated footer adds only verified contextual persona and workspace links', () => {
  const user = { id: 1 };
  const projection = {
    flags: { accessProjection: true },
    access: {
      personal: ['customer', 'helper.offer_services', 'business.own'],
      organizations: [{ id: 'b-7', name: 'Main business' }],
      activation: { 'helper.offer_services': 'active', 'business.own': 'active' },
    },
  };
  const groups = footerNavigation(user, { projection });
  const contextual = groups.find(group => group.id === 'your-access');
  assert.ok(contextual);
  assert.deepEqual(contextual.links.map(item => item.to), ['/jobs', '/helper-dashboard', '/business-hub', '/business/b-7/workspace']);
  assert.equal(groups.find(group => group.id === 'account').links.some(item => item.to === '/helper-dashboard'), false);
});
test('footer does not expose human persona links for nonhuman actors', () => {
  const groups = footerNavigation({ id: 2 }, {
    projection: { flags: { accessProjection: true }, access: { actorType: 'nonhuman', personal: ['helper.offer_services'] } },
  });
  assert.equal(groups.some(group => group.id === 'your-access'), false);
});
test('new footer labels have matching legacy and namespaced translations in all five languages', async () => {
  for (const language of ['en','es','fr','ht','ar']) {
    const legacy = JSON.parse(await readFile(new URL(`../src/locales/${language}.json`, import.meta.url)));
    const common = JSON.parse(await readFile(new URL(`../src/i18n/locales/${language}/common.json`, import.meta.url)));
    for (const key of ['explore','services','help','compactTagline','teamAccess']) {
      assert.ok(legacy.footer[key]?.trim(), `${language} ${key}`);
      assert.equal(legacy.footer[key], common.footer[key]);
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

test('mobile footer groups collapse behind heading toggles, desktop stays expanded (D-2010)', async () => {
  const jsx = await readFile(new URL('../src/components/Footer.jsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/components/Footer.css', import.meta.url), 'utf8');
  // One open group at a time, closed by default.
  assert.match(jsx, /const \[openGroup, setOpenGroup\] = useState\(null\)/);
  assert.match(jsx, /setOpenGroup\(open \? null : group\.id\)/);
  // CSS owns the breakpoint: a JS width state lags the media query on
  // resize and the footer grows under a reader scrolled to the page end,
  // so no width hook and no JS-driven hidden attribute.
  assert.doesNotMatch(jsx, /useIsMobile/);
  assert.doesNotMatch(jsx, /hidden=\{/);
  assert.match(jsx, /className="site-footer__heading-label"/);
  // Button semantics; the accessible name distinguishes the toggle from
  // same-named navbar buttons (Account) via footer.groupLinks.
  assert.match(jsx, /className="site-footer__group-toggle"\s*\n\s*aria-expanded=\{open\}\s*\n\s*aria-controls=\{`\$\{footerId\}-\$\{group\.id\}-links`\}\s*\n\s*aria-label=\{t\('footer\.groupLinks'/);
  assert.match(jsx, /data-track=\{`ui\.footer\.group_toggle_\$\{group\.id\}`\}/);
  // Single-column rows under 720px, chevron rotates, hidden links stay out
  // of layout, and the bottom row is outside the collapsible groups.
  const mobile = css.slice(css.indexOf('@media (max-width: 720px)'));
  assert.match(mobile, /\.site-footer__link-grid \{ grid-template-columns: 1fr;/);
  assert.match(mobile, /\.site-footer__group:not\(\.is-open\) \.site-footer__group-links \{ display: none; \}/);
  assert.match(mobile, /\.site-footer__group-toggle \{ display: flex; \}/);
  assert.match(mobile, /\.site-footer__heading-label \{ display: none; \}/);
  assert.match(css, /\.site-footer__group-toggle \{\n  display: none;/);
  assert.match(css, /\.site-footer__group\.is-open \.site-footer__group-toggle::after \{ transform: rotate\(225deg\); \}/);
  assert.ok(jsx.indexOf('site-footer__bottom') > jsx.indexOf('site-footer__link-grid'));
  assert.doesNotMatch(jsx.slice(jsx.indexOf('site-footer__bottom')), /group-toggle|group-links/);
});
