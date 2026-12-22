import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');

test('local economy route is registered and invite-gated by catalog', () => {
  assert.match(read('client/src/App.jsx'), /path="\/local-economy"/);
  assert.match(read('client/src/App.jsx'), /LocalEconomyPage/);
  const catalog = read('server/services/access/featureCatalog.js');
  assert.match(catalog, /key: 'localEconomy'/);
  assert.match(catalog, /defaultLevel: 'invite_only'/);
  // No nav/palette leak: the page is not linked from navbar or footer.
  assert.doesNotMatch(read('client/src/components/Navbar.jsx'), /local-economy/);
  assert.doesNotMatch(read('client/src/components/Footer.jsx'), /local-economy/);
});

test('page honesty: loading, error and empty are distinct, tenant leads', () => {
  const page = read('client/src/pages/LocalEconomyPage.jsx');
  assert.match(page, /phase === 'loading'/);
  assert.match(page, /phase === 'error'/);
  assert.match(page, /emptyTitle/);
  assert.match(page, /TenantIdentity/);
  assert.match(page, /PoweredByOxSteed/);
  assert.doesNotMatch(page, /OxSteed operator/);
  assert.doesNotMatch(page, /style=\{\{/);
  assert.doesNotMatch(page, /defaultValue/);
  assert.doesNotMatch(page, /data-track/);
});

test('admin route manifest, SPA allowlist and nav agree', () => {
  assert.match(read('client/src/admin/adminRouteManifest.js'),
    /localEconomy: defineRoute\('\/admin\/local-economy', \{ grant: 'manage_operations' \}\)/);
  assert.match(read('server/utils/adminSpaRoutes.js'), /'\/admin\/local-economy'/);
  assert.match(read('client/src/admin/AdminApp.jsx'), /adminRoute\('localEconomy'\)/);
  assert.match(read('client/src/admin/layouts/AdminLayout.jsx'), /adminNav\.localEconomy/);
});

test('five locales carry localEconomy keys with parity', () => {
  const catalogs = {};
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    catalogs[lang] = JSON.parse(read(`client/src/locales/${lang}.json`));
  }
  const enKeys = Object.keys(catalogs.en.localEconomy).sort();
  for (const lang of ['es', 'fr', 'ht', 'ar']) {
    assert.deepEqual(Object.keys(catalogs[lang].localEconomy).sort(), enKeys, lang);
    assert.ok(catalogs[lang].accessControl.sectors.local_economy, lang);
    assert.ok(catalogs[lang].adminNav.localEconomy, lang);
  }
});

test('P2 surfaces: alerts, market prices, milestones, domains, no charge for safety', () => {
  const page = read('client/src/pages/LocalEconomyPage.jsx');
  for (const marker of [
    '/local-economy/alerts', '/local-economy/market-prices',
    '/local-economy/me/milestones', '/local-economy/milestones',
    'domain_', 'confirmWork', 'proposeMilestone', 'quantity',
    'operator/milestones', 'operator/alerts', 'operator/market-prices', 'createAlert', 'createMarketPrice',
  ]) assert.match(page, new RegExp(marker.replace(/[/]/g, '\\/')), marker);
  const admin = read('client/src/admin/pages/LocalEconomyAdmin.jsx');
  for (const kind of ['housing_rent', 'construction_project', 'farm_input',
    'produce_contract', 'shelter_booking', 'incident_report', 'civic_event',
    'permit_application', 'materials_depot', 'cold_storage', 'community_hall']) {
    assert.match(admin, new RegExp(kind), kind);
  }
  assert.match(admin, /admin\/local-economy\/alerts/);
  assert.match(admin, /admin\/local-economy\/market-prices/);
  const en = JSON.parse(read('client/src/locales/en.json')).localEconomy;
  for (const key of ['kind_housing_rent', 'kind_farm_input', 'kind_shelter_booking',
    'kind_civic_event', 'alerts', 'marketPrices', 'milestones', 'domain_housing',
    'domain_agriculture', 'domain_safety', 'domain_civic']) {
    assert.ok(en[key], key);
  }
});
