import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LEGAL_LINKS, legalLinksForSurface, legalLocalizedPaths, legalSitemapPaths } from '../src/shared/legalLinks.js';
import { PRO_PLAN } from '../src/shared/pricingPlans.js';

const repo = path.resolve(import.meta.dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
const walk = (dir, exts) => fs.readdirSync(path.join(repo, dir), { withFileTypes: true })
  .flatMap((e) => e.isDirectory()
    ? (e.name === 'node_modules' ? [] : walk(path.join(dir, e.name), exts))
    : exts.some((x) => e.name.endsWith(x)) ? [path.join(dir, e.name)] : []);

test('D-2471 destination contract: server actionUrl and client links resolve to routes', () => {
  const routes = new Set([...read('client/src/App.jsx').matchAll(/path="([^"]+)"/g)].map((m) => m[1]));
  for (const m of read('client/src/admin/adminRouteManifest.js').matchAll(/defineRoute\('([^']+)'/g)) routes.add(m[1]);
  for (const link of LEGAL_LINKS) for (const alias of link.aliases || []) routes.add(alias);
  const patterns = [...routes].filter((r) => r !== '*' && r !== '/:slug').map((r) => new RegExp(
    '^' + r.split('/').map((seg) => seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/') + '$',
  ));
  const valid = (raw) => {
    // A template suffix glued to a literal segment (query suffix) is not a
    // path segment; a whole-segment template is a route parameter.
    let p = raw.replace(/\/\$\{[^}]+\}/g, '/:param').replace(/\$\{[^}]+\}/g, '').split(/[?#]/)[0];
    if (!p.startsWith('/') || p.startsWith('//')) return true;
    if (/^\/(api|assets|icons|images|fonts)\//.test(p) || /\.[a-z0-9]{2,5}$/i.test(p)) return true;
    if (p.split('/').filter(Boolean).length <= 1) return true; // profile-slug destinations excluded
    return patterns.some((re) => re.test(p));
  };
  const bad = [];
  for (const file of walk('server', ['.js'])) {
    if (file.includes('__tests__') || file.includes('/migrations/')) continue;
    for (const m of read(file).matchAll(/actionUrl\s*:\s*(['`])(\/[^'`]*)\1/g)) {
      if (!valid(m[2])) bad.push(`${file}: actionUrl ${m[2]}`);
    }
  }
  for (const file of walk('client/src', ['.jsx', '.tsx', '.js'])) {
    const source = read(file);
    for (const m of source.matchAll(/(?:\bto|\bhref)\s*=\s*(?:\{\s*)?(['`])(\/[^'`]*)\1/g)) {
      if (!valid(m[2])) bad.push(`${file}: link ${m[2]}`);
    }
    for (const m of source.matchAll(/\bnavigate\(\s*(['`])(\/[^'`]*)\1/g)) {
      if (!valid(m[2])) bad.push(`${file}: navigate ${m[2]}`);
    }
  }
  assert.deepEqual([...new Set(bad)].sort(), []);
  assert.doesNotMatch(read('server/controllers/franchiseController.js'), /actionUrl: '\/admin\/franchise'/);
  assert.equal((read('server/controllers/franchiseController.js').match(/\/admin\/super\/franchises/g) || []).length, 7);
});

test('D-2471 deletions: affiliate legacy link and stale growth crew route are gone', () => {
  assert.doesNotMatch(read('client/src/pages/AffiliateDashboardPage.jsx'), /marketplace\?ref=|legacyLinkLabel/);
  for (const file of ['client/src/growth/routes.json', 'server/growth/events/routes.json',
    ...walk('server/growth/events/schemas', ['.json'])]) {
    assert.doesNotMatch(read(file), /restaurants\/crew/, file);
  }
});

test('D-2472 legal registry is the single visibility-filtered source', () => {
  assert.ok(legalSitemapPaths().includes('/legal/credit-terms'));
  assert.ok(legalLocalizedPaths().includes('/legal/credit-terms'));
  assert.deepEqual(legalLinksForSurface('footer', { isHidden: (p) => p === '/terms' }).map((l) => l.key),
    ['creditTerms', 'privacy', 'security', 'cookiePolicy', 'doNotSell', 'accessibility']);
  for (const file of ['client/src/components/Footer.jsx', 'client/src/components/messaging/MessagesListFooter.jsx',
    'client/src/pages/media/MediaFooter.jsx', 'client/src/utils/legalModal.js',
    'client/src/utils/seoMeta.js', 'client/src/components/PageMeta.jsx', 'server/routes/sitemap.js']) {
    assert.match(read(file), /legalLinks/, file);
  }
  assert.doesNotMatch(read('server/routes/sitemap.js'), /origin\}\/legal\/credit-terms/);
});

test('D-2472/D-2487 pricing truth: invite-only Pro price unseen in public', () => {
  assert.equal(PRO_PLAN.inviteOnly, true);
  // Public Pro page shows no price at all; Upgrade shows it only to
  // existing subscribers, from the shared source.
  assert.doesNotMatch(read('client/src/pages/ProPage.jsx'), /shared\/pricingPlans\.js/);
  assert.match(read('client/src/pages/UpgradePage.jsx'), /shared\/pricingPlans\.js/);
  assert.match(read('client/src/pages/UpgradePage.jsx'), /isSubscribed \? formatMoney/);
  for (const file of ['client/src/pages/ProPage.jsx', 'client/src/pages/UpgradePage.jsx']) {
    assert.doesNotMatch(read(file), /\b(?:14\.99|79\.99|19\.99)\b/, file);
  }
  assert.doesNotMatch(read('client/src/pages/PricingPage.jsx'), /pro_subscription/);
  assert.doesNotMatch(read('client/src/utils/footerNavigation.js'), /link\('\/pro'/);
  assert.doesNotMatch(read('server/services/pricingService.js'), /DEFAULT_PRICE_CENTS = 2900/);
  assert.match(read('server/pricing/pricingRegistry.js'), /!r\.inviteOnly/);
  assert.match(read('scripts/check-hardcoded-fees.cjs'), /ProPage\.jsx/);
  assert.match(read('scripts/check-hardcoded-fees.cjs'), /UpgradePage\.jsx/);
});

test('D-2473 i18n registry: DashboardQuickLinks keys exist in five locales, no masks', () => {
  const source = read('client/src/components/DashboardQuickLinks.jsx');
  assert.doesNotMatch(source, /defaultValue|defaultLabel/);
  const keys = [...new Set([...source.matchAll(/link\('[^']+',\s*'([^']+)'/g)].map((m) => m[1])
    .concat(['dashboard.customer.quickLinks', 'dashboard.customer.quickLinksPro', 'helperDashboard.newActivityCount']))];
  const flat = (obj, prefix = '', out = {}) => {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, key, out); else out[key] = v;
    }
    return out;
  };
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = flat(JSON.parse(read(`client/src/locales/${locale}.json`)));
    assert.deepEqual(keys.filter((k) => !(k in catalog)), [], locale);
  }
});
