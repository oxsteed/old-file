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

test('P3 surfaces: care, savings, partner, disaster, offline queue', async () => {
  const page = read('client/src/pages/LocalEconomyPage.jsx');
  for (const marker of [
    '/local-economy/me/care-plans', '/local-economy/care-plans',
    '/local-economy/me/savings-plans', '/local-economy/savings-plans',
    '/contribute', '/local-economy/safety-checkins', '/ack',
    '/local-economy/partner/grants', '/partner/towns/', '/partner/permits/',
    '/local-economy/partner/subsidies', '/local-economy/offline/sync',
    'domain_', 'elder_care_plan', 'funeral_savings', 'applySavings',
    'offlineSaved', 'partnerPortal', 'carePlans', 'savingsPlans',
  ]) assert.match(page, new RegExp(marker.replace(/[/]/g, '\\/')), marker);
  const admin = read('client/src/admin/pages/LocalEconomyAdmin.jsx');
  for (const kind of ['elder_care_plan', 'caregiver_visit',
    'accessibility_support', 'funeral_service', 'funeral_savings',
    'cemetery_plot', 'disaster_relief', 'elder_center', 'care_home',
    'funeral_home', 'cemetery', 'partner_office', 'relief_center']) {
    assert.match(admin, new RegExp(kind), kind);
  }
  assert.match(admin, /admin\/local-economy\/partner-grants/);
  const en = JSON.parse(read('client/src/locales/en.json')).localEconomy;
  for (const key of ['domain_elder', 'domain_funeral', 'kind_elder_care_plan',
    'kind_funeral_savings', 'carePlans', 'savingsPlans', 'partnerPortal',
    'offlineQueue', 'safetyCheckin', 'partnerScope_permits_review']) {
    assert.ok(en[key], key);
  }
  // Offline queue pure operations: idempotent enqueue, accepted leaves,
  // rejected stays labeled, per-user storage isolation.
  const queue = await import('../src/pages/localEconomyOfflineQueue.js');
  let items = queue.enqueueOffline([], {
    clientSubmissionId: 'a', kind: 'ticket', payload: { detail: 'x' },
  });
  items = queue.enqueueOffline(items, {
    clientSubmissionId: 'a', kind: 'ticket', payload: { detail: 'x' },
  });
  items = queue.enqueueOffline(items, {
    clientSubmissionId: 'b', kind: 'appointment', payload: {},
  });
  assert.equal(items.length, 2);
  const applied = queue.applySyncResults(items, [
    { clientSubmissionId: 'a', status: 'accepted' },
    { clientSubmissionId: 'b', status: 'rejected', errorCode: 'not_orderable' },
  ]);
  assert.equal(applied.accepted, 1);
  assert.equal(applied.rejected, 1);
  assert.equal(applied.queue[0].state, 'rejected');
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  queue.saveOfflineQueue('user-1', items, storage);
  assert.equal(queue.loadOfflineQueue('user-1', storage).length, 2);
  assert.equal(queue.loadOfflineQueue('user-2', storage).length, 0);
});

test('remainder surfaces: vault, referrals, lots, withdrawals, settlement', () => {
  const page = read('client/src/pages/LocalEconomyPage.jsx');
  for (const marker of [
    '/local-economy/me/documents', '/local-economy/documents',
    '/share', '/local-economy/me/document-shares',
    '/local-economy/me/referrals', '/local-economy/referrals',
    '/local-economy/me/savings-withdrawals', '/withdrawals',
    '/confirm', '/dispute', '/local-economy/me/settlement-lines',
    '/operator/referrals/', '/operator/document-shares/',
    '/operator/lots', '/operator/savings-withdrawals/',
    '/operator/settlement-batches', '/operator/settlement-lines/',
    'documentsTitle', 'referralsTitle', 'withdrawalsTitle',
    'sharedDocumentsTitle', 'lotsTitle', 'operatorSettlement',
    'availableQuantity',
  ]) assert.match(page, new RegExp(marker.replace(/[/]/g, '\\/')), marker);
  assert.doesNotMatch(page, /style=\{\{/);
  assert.doesNotMatch(page, /defaultValue/);
  assert.doesNotMatch(page, /data-track/);
  const admin = read('client/src/admin/pages/LocalEconomyAdmin.jsx');
  for (const marker of [
    'adminRemainderTitle', 'disputedWithdrawals', '/resolve',
    '/admin/local-economy/lots', '/admin/local-economy/settlement-batches',
    '/admin/local-economy/settlement-lines/', 'notificationsPending',
  ]) assert.match(admin, new RegExp(marker.replace(/[/]/g, '\\/')), marker);
  // Palette/Discover projection is featureKey-gated; nav/footer stay clean.
  assert.match(read('client/src/utils/paletteRegistry.js'),
    /page:local-economy[\s\S]{0,200}featureKey: 'localEconomy'/);
  assert.doesNotMatch(read('client/src/components/Navbar.jsx'), /local-economy/);
  assert.doesNotMatch(read('client/src/components/Footer.jsx'), /local-economy/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`client/src/locales/${lang}.json`));
    assert.ok(catalog.commandPalette.pages.localEconomy, lang);
    assert.ok(catalog.commandPalette.keywords.localEconomy, lang);
    for (const key of ['documentsTitle', 'referralsTitle', 'withdrawalsTitle',
      'lotsTitle', 'settlementTitle', 'status_paid_pending_confirm',
      'scope_verify_only', 'line_payroll']) {
      assert.ok(catalog.localEconomy[key], `${lang}.${key}`);
    }
  }
});

test('offline queues use bounded batches and report durable-write failure', async () => {
  const q = await import('../src/pages/localEconomyOfflineQueue.js');
  const items = Array.from({length:41}, (_,i)=>({clientSubmissionId:String(i),kind:'ticket',state:'waiting',payload:{}}));
  assert.equal(q.offlineBatch(items).length,20);
  const accepted = q.applySyncResults(items,q.offlineBatch(items).map(item=>({...item,status:'accepted'})));
  assert.equal(accepted.queue.length,21);
  assert.equal(q.offlineBatch(accepted.queue).length,20);
  assert.equal(q.saveOfflineQueue('u',items,{setItem(){throw Error('quota')} }),false);
});
