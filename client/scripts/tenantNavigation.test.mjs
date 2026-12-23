// Tenant navigation labels gate (D-2780..D-2784): per-tenant controls
// in the footer strip, account menu, business switcher, and command
// palette lead with the tenant's real name, logo or initial. No raw
// name stuffed into labelKey, no generic duplicate labels, one home
// per control per surface, stable per-tenant destinations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deriveAdaptiveNavigation } from '../src/utils/personaNavigation.js';
import { footerYourOxSteed } from '../src/utils/footerNavigation.js';
import { derivePalettePages } from '../src/utils/paletteVisibility.js';
import {
  navItemAccessibleLabel,
  navItemDisplayLabel,
  navItemLabelIdentity,
  normalizeTenantName,
  tenantNavInitial,
} from '../src/utils/tenantNavigation.js';

const t = (key, params) => {
  const catalog = {
    'nav.businessWorkspace': 'Business Workspace',
    'nav.businessWorkspaceNamed': '{{name}} · Business workspace',
    'food.employeePortal.title': 'Employee portal',
    'food.employeePortal.pageTitle': '{{restaurant}} · Employee portal',
  };
  let value = catalog[key] || key;
  for (const [name, replacement] of Object.entries(params || {})) {
    value = value.replace(`{{${name}}}`, replacement);
  }
  return value;
};

const projection = (organizations, extra = {}) => ({
  flags: { accessProjection: true },
  access: {
    personal: ['customer', 'business.own'],
    organizations,
    activation: { 'business.own': 'active' },
    ...extra,
  },
});

// The reported bug: business 3 and business 4 both read
// "Your business workspace" in the footer.
const twoBusinesses = projection([
  { type: 'business', id: '3', name: 'pare food', role: 'owner' },
  { type: 'business', id: '4', name: 'all car', role: 'owner', logoUrl: 'https://example.test/all-car.png' },
]);

test('footer strip names each tenant, stable destinations, no generic duplicates', () => {
  const strip = footerYourOxSteed({ id: 1 }, { projection: twoBusinesses });
  const tenants = strip.filter((item) => item.workspace);
  assert.deepEqual(tenants.map((item) => item.to), ['/business/3/workspace', '/business/4/workspace']);
  assert.deepEqual(tenants.map((item) => navItemDisplayLabel(item, t)), ['pare food', 'all car']);
  assert.deepEqual(tenants.map((item) => item.tenantInitial), ['P', 'A']);
  assert.equal(tenants[1].tenantLogoUrl, 'https://example.test/all-car.png');
  assert.equal(navItemAccessibleLabel(tenants[0], t), 'pare food · Business workspace');
  const labels = strip.map((item) => navItemLabelIdentity(item));
  assert.equal(new Set(labels).size, labels.length, 'duplicate visible label in strip');
  assert.ok(!JSON.stringify(strip).includes('yourBusinessWorkspace'));
  for (const item of strip) assert.match(item.labelKey, /\./, 'labelKey is a catalog key, never a raw name');
});

test('account derivation carries identity as data, labelKey stays translated', () => {
  const nav = deriveAdaptiveNavigation(twoBusinesses);
  const workspaces = nav.account.filter((item) => item.workspace);
  assert.deepEqual(workspaces.map((item) => item.tenantName), ['pare food', 'all car']);
  assert.ok(workspaces.every((item) => item.labelKey === 'nav.businessWorkspace'));
  // One generic hub home alongside the named tenants.
  assert.equal(nav.account.filter((item) => item.to === '/business-hub').length, 1);
});

test('unnamed tenants invent nothing: footer keeps only the generic hub home', () => {
  const unnamed = projection([
    { type: 'business', id: '3', name: '  ', role: 'owner' },
    { type: 'business', id: '4', name: null, role: 'owner' },
  ]);
  const strip = footerYourOxSteed({ id: 1 }, { projection: unnamed });
  assert.deepEqual(strip.filter((item) => item.workspace), []);
  const nav = deriveAdaptiveNavigation(unnamed);
  assert.ok(nav.account.filter((item) => item.workspace).every((item) => item.tenantName === null));
});

test('same-named tenants stay distinguishable by stable id only', () => {
  const twins = projection([
    { type: 'business', id: '3', name: 'all car', role: 'owner' },
    { type: 'business', id: '4', name: 'All Car', role: 'owner' },
  ]);
  const strip = footerYourOxSteed({ id: 1 }, { projection: twins });
  assert.deepEqual(
    strip.filter((item) => item.workspace).map((item) => navItemDisplayLabel(item, t)),
    ['all car (3)', 'All Car (4)'],
  );
});

test('restaurant portal links carry the restaurant name plus portal context', () => {
  const team = {
    flags: { accessProjection: true },
    access: {
      personal: ['customer'],
      organizations: [
        { type: 'business', id: '42', name: 'pare food', role: 'employee' },
        { type: 'business', id: '43', name: 'all car', role: 'employee' },
      ],
      locations: [
        { type: 'restaurant_location', id: '7', restaurantId: '3', businessId: '42', name: 'Downtown', businessName: 'pare food', role: 'employee' },
        { type: 'restaurant_location', id: '8', restaurantId: '4', businessId: '43', name: 'Uptown', businessName: 'all car', role: 'employee' },
      ],
    },
  };
  const nav = deriveAdaptiveNavigation(team);
  const portals = nav.account.filter((item) => item.id.startsWith('restaurant-portal-'));
  assert.deepEqual(portals.map((item) => navItemDisplayLabel(item, t)), [
    'pare food · Employee portal',
    'all car · Employee portal',
  ]);
  const strip = footerYourOxSteed({ id: 1 }, { projection: team });
  const labels = strip.map((item) => navItemLabelIdentity(item));
  assert.equal(new Set(labels).size, labels.length);
});

test('palette pages carry tenant identity for named search', () => {
  const pages = derivePalettePages(twoBusinesses);
  const tenants = pages.filter((page) => page.workspace);
  assert.deepEqual(tenants.map((page) => navItemAccessibleLabel(page, t)), [
    'pare food · Business workspace',
    'all car · Business workspace',
  ]);
});

test('tenant name normalization is verbatim, initial is unicode-safe', () => {
  assert.equal(normalizeTenantName('  pare   food '), 'pare food');
  assert.equal(normalizeTenantName(''), null);
  assert.equal(tenantNavInitial('élan'), 'É');
  assert.equal(tenantNavInitial(''), '');
});

test('named workspace label exists in five locales, generic footer label deleted', async () => {
  for (const language of ['en', 'es', 'fr', 'ht', 'ar']) {
    const legacy = JSON.parse(await readFile(new URL(`../src/locales/${language}.json`, import.meta.url)));
    const common = JSON.parse(await readFile(new URL(`../src/i18n/locales/${language}/common.json`, import.meta.url)));
    assert.match(legacy.nav.businessWorkspaceNamed, /\{\{name\}\}/, `${language} legacy`);
    assert.equal(legacy.nav.businessWorkspaceNamed, common.nav.businessWorkspaceNamed, `${language} parity`);
    assert.equal(legacy.footer.yourBusinessWorkspace, undefined, `${language} generic label deleted`);
    assert.equal(common.footer.yourBusinessWorkspace, undefined, `${language} common generic label deleted`);
    assert.doesNotMatch(legacy.nav.businessWorkspaceNamed, /—/, `${language} no em dash`);
  }
});

test('surfaces render tenant identity, account grid does not repeat switcher tenants', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const footer = await read('../src/components/Footer.jsx');
  const navbar = await read('../src/components/Navbar.jsx');
  const switcher = await read('../src/components/BusinessSwitcher.jsx');
  const footerCss = await read('../src/components/Footer.css');
  assert.match(footer, /TenantMark name=\{item\.tenantName\}/);
  assert.match(footer, /navItemDisplayLabel\(item, t\)/);
  assert.match(navbar, /item\.workspace\) continue/, 'account panel tenant home is the switcher');
  assert.match(navbar, /TenantMark name=\{item\.tenantName\}/);
  assert.match(switcher, /TenantMark name=\{displayName\(b\)\} logoUrl=\{b\.logo_url\}/);
  assert.doesNotMatch(switcher, /function BizAvatar/, 'initials-only avatar deleted');
  assert.match(footerCss, /\.site-footer__your-oxsteed \.site-footer__link bdi/);
});
