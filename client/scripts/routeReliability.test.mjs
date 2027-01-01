import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { Writable } from 'node:stream';
import { dashboardKeyForMode } from '../src/utils/modeAccess.js';
import { LAUNCH_VISIBILITY, normalizeLaunchDashboardMode } from '../src/utils/launchScope.js';
import { diditGateSatisfied } from '../src/utils/diditGate.js';
import { isHelperOnboardingRedirectRequired } from '../src/utils/protectedRouteGates.js';

const root = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const repo = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('account and business pages do not inherit helper work eligibility', () => {
  const require = createRequire(import.meta.url);
  const code = transformSync(root('src/components/ProtectedRoute.jsx'), {
    loader: 'jsx', format: 'cjs', jsx: 'automatic',
  }).code;
  let user;
  let pathname;
  let complete = false;
  let verificationUnavailable = false;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require(name) {
    if (name === 'react-router-dom') return { Navigate() {}, useLocation: () => ({ pathname }) };
    if (name === '../context/AuthContext') return { useAuth: () => ({ user, loading: false, verificationUnavailable, isOnboardingComplete: complete, isHelperOnboardingComplete: complete }) };
    if (name === '../utils/diditGate') return { diditGateSatisfied };
    if (name === '../utils/protectedRouteGates') return { isHelperOnboardingRedirectRequired };
    if (name === './PageLoadingState') return { __esModule: true, default: function PageLoadingState() {} };
    if (name === './SessionRecoveryBoundary') return { __esModule: true, default: function SessionRecoveryBoundary() {} };
    return require(name);
  } });
  const render = (props = {}) => {
    const result = module.exports.default({ children: 'allowed', ...props });
    return result === 'allowed' ? result : result.props.to;
  };
  const base = { role: 'helper', email_verified: true, didit_status: 'skipped', onboarding_completed: false };
  for (const mode of ['helper', 'business_owner', 'business_manager', 'business_employee']) {
    user = { ...base, default_mode: mode };
    for (pathname of ['/settings', '/settings/sessions', '/statements', '/helper-earnings/statements',
      '/business/statements', '/statements/document/accessible', '/support/escalation', '/business/4/workspace']) {
      assert.equal(render(), 'allowed', `${mode}: ${pathname}`);
    }
  }
  // Recovery must also work for users who have not skipped verification.
  user = { ...base, didit_status: 'pending' };
  for (pathname of ['/verify-identity', '/media/verification', '/media/verify-identity']) {
    assert.equal(render(), 'allowed');
    assert.equal(render({ requireOnboarded: true }), 'allowed');
  }
  pathname = '/work-only';
  user = base;
  assert.equal(render({ requireOnboarded: true }), '/helper-dashboard');
  complete = true;
  assert.equal(render({ requireOnboarded: true }), 'allowed');
  assert.equal(render({ requiredRole: 'admin' }), '/dashboard');
  user = { ...base, didit_enforcement_required: true };
  assert.equal(render(), '/verify-identity');
  user = { ...base, email_verified: false };
  assert.equal(render(), '/verify-email');
  user = null;
  assert.equal(render(), '/login');
  verificationUnavailable = true;
  const recovery = module.exports.default({ children: 'allowed' });
  assert.equal(recovery.type.name, 'SessionRecoveryBoundary');
  assert.equal(recovery.props.force, true);
});

test('main and admin route imports use resilient lazy loading', () => {
  assert.doesNotMatch(repo('client/src/App.jsx'), /const [A-Za-z0-9_]+ = lazy\(/);
  assert.doesNotMatch(repo('client/src/admin/AdminApp.jsx'), /const [A-Za-z0-9_]+ = lazy\(/);
  assert.match(repo('client/src/App.jsx'), /lazyWithRetry/);
  assert.match(repo('client/src/admin/AdminApp.jsx'), /lazyWithRetry/);
});

test('common route loaders are shared by prefetching and route definitions', () => {
  const loaders = root('src/utils/routePrefetch.js');
  const app = repo('client/src/App.jsx');
  for (const [name, route] of [
    ['dashboard', 'routeLoaders.dashboard'],
    ['businessWorkspace', 'routeLoaders.businessWorkspace'],
    ['messages', 'routeLoaders.messages'],
    ['logistics', 'routeLoaders.logistics'],
    ['restaurants', 'routeLoaders.restaurants'],
    ['direct', 'routeLoaders.direct'],
    ['qrGenerator', 'routeLoaders.qrGenerator'],
    ['careers', 'routeLoaders.careers'],
    ['jobs', 'routeLoaders.jobs'],
  ]) {
    assert.match(loaders, new RegExp(`\\b${name}: createLoader`));
    assert.match(app, new RegExp(route.replace('.', '\\.')), `${name} must use its shared loader`);
  }
});

test('prefetch links cover pointer, keyboard, and touch interactions', () => {
  const link = repo('client/src/components/PrefetchLink.jsx');
  assert.match(link, /onPointerEnter/);
  assert.match(link, /onFocus/);
  assert.match(link, /onTouchStart/);
  assert.match(link, /setTimeout/);
  assert.match(link, /clearTimeout/);
});

test('prefetching honors connection constraints and deduplicates loaders', () => {
  const source = root('src/utils/routePrefetch.js');
  assert.match(source, /saveData/);
  assert.match(source, /slow-2g/);
  assert.match(source, /routePromises/);
  assert.match(source, /routePromises\.has/);
});

function prefetchFixture() {
  const requested = [];
  const navigator = { onLine: true, connection: { saveData: false, effectiveType: '4g' } };
  const module = { exports: {} };
  const code = transformSync(root('src/utils/routePrefetch.js'), {
    format: 'cjs', supported: { 'dynamic-import': false },
  }).code;
  vm.runInNewContext(code, { module, exports: module.exports, navigator, require(name) {
    if (name === '@sentry/react') return {};
    if (name === './lazyWithRetry') return { isChunkLoadError: () => false };
    if (name.startsWith('../pages/')) { requested.push(name); return { default() {} }; }
    throw new Error(`Unexpected import: ${name}`);
  } });
  return { ...module.exports, navigator, requested };
}

test('primary navigation starts the correct shared download once before navigation', async () => {
  for (const [path, name, moduleName] of [
    ['/dashboard?from=nav', 'dashboard', 'SmartDashboard'],
    ['/business/4/workspace', 'businessWorkspace', 'BusinessHubPage'],
    ['/business/4/workspace/calendar', 'businessWorkspace', 'BusinessHubPage'],
    ['/business-hub', 'businessWorkspace', 'BusinessHubPage'],
    ['/messages', 'messages', 'MessagesPage'],
    ['/helper/messages#inbox', 'messages', 'MessagesPage'],
    ['/direct?lang=ar', 'direct', 'DirectCatalogLanding'],
    ['/restaurants', 'restaurants', 'food/FoodHomePage'],
    ['/food/', 'restaurants', 'food/FoodHomePage'],
  ]) {
    const f = prefetchFixture();
    const pending = f.prefetchPath(path);
    assert.ok(pending, `${path} must prefetch`);
    assert.equal(pending, f.routeLoaders[name](), 'navigation must reuse the same download');
    await pending;
    assert.deepEqual(f.requested, [`../pages/${moduleName}`]);
  }
});

test('navigation prefetching avoids wrong screens and respects offline and data-saving connections', () => {
  const f = prefetchFixture();
  for (const path of ['/messages/conversation-4', '/helper/messages/conversation-4', '/business/4', '/dashboard-other', '/direct/request-quote', '/direct/services', '/restaurants/merchant', '/restaurants/r/2', '/food/orders/1']) {
    assert.equal(f.prefetchPath(path), null, path);
  }
  f.navigator.onLine = false;
  assert.equal(f.prefetchPath('/dashboard'), null);
  f.navigator.onLine = true;
  f.navigator.connection.saveData = true;
  assert.equal(f.prefetchPath('/business/4/workspace'), null);
  f.navigator.connection.saveData = false;
  f.navigator.connection.effectiveType = '2g';
  assert.equal(f.prefetchPath('/helper/messages'), null);
  assert.deepEqual(f.requested, []);
});

test('dashboard downloads and renders only the active account mode', async () => {
  const require = createRequire(import.meta.url);
  const code = transformSync(root('src/pages/SmartDashboard.jsx'), {
    loader: 'jsx', format: 'cjs', jsx: 'automatic', supported: { 'dynamic-import': false },
  }).code;
  for (const [mode, expected, projected = false, search = '', personalLifeDashboard = true] of [
    ['customer', 'Dashboard'], ['helper', 'HelperDashboard'],
    ['business_owner', 'BusinessOwnerDashboard'], ['business_manager', 'BusinessManagerDashboard'],
    ['business_representative', 'BusinessRepresentativeDashboard'], ['business_employee', 'BusinessEmployeeDashboard'],
    ['life_only', 'LifeDashboard'], ['tool_owner', 'ToolOwnerDashboard'],
    ['franchise_applicant','FranchiseApplicantDashboard'], ['consultant','ConsultantContractorDashboard'],
    ['tool_owner','Dashboard',false,'?tab=skills'], ['tool_owner','ToolOwnerDashboard',false,'?tab=skills',false],
    ...['customer','helper','life_only','tool_owner','business_owner','business_manager','business_representative','business_employee','franchise_applicant','consultant'].map(mode=>[mode,'Dashboard',true]),
  ]) {
    const loaded = [];
    const module = { exports: {} };
    vm.runInNewContext(code, { module, exports: module.exports, URLSearchParams, require(name) {
      if (name === 'react-router-dom') return { useNavigate: () => () => {}, useLocation: () => ({search}) };
      if (name === '../hooks/useAuth') return { useAuth: () => ({ user: { default_mode: mode }, loading: false }) };
      if (name === '../hooks/useAccessProjection') return { __esModule: true, ACCESS_CHANGED_EVENT: 'oxsteed:access-changed', default: () => ({ status:'ready',flags: { accessProjection: projected } }) };
      if (name === '../utils/lazyWithRetry') return { lazyWithRetry: React.lazy };
      if (name === '../utils/modeAccess') return { dashboardKeyForMode };
      if (name === '../utils/launchScope') return { normalizeLaunchDashboardMode, LAUNCH_VISIBILITY: {...LAUNCH_VISIBILITY,personalLifeDashboard} };
      if (name.startsWith('../components/PageLoadingState')) return { default: () => null, __esModule: true };
      if (name === '../growth/OfferCard') return { default: () => null, __esModule: true };
      if (name === '../components/PersonaWorkspaceNotice') return { default: () => null, __esModule: true };
      if (name === '../api/authSessionEpoch') return { currentAuthEpoch:()=>1 };
      if (name === '../components/AccountDashboardIntro') return {AccountDashboardIntroProvider: ({children})=>children};
      if (name.endsWith('.css')) return {};
      if (name.startsWith('./')) {
        const page = name.slice(2);
        loaded.push(page);
        return { __esModule: true, default: () => React.createElement('h1', null, page) };
      }
      return require(name);
    } });
    const html = await new Promise((resolve, reject) => {
      let output = '';
      const sink = new Writable({ write(chunk, encoding, done) { output += chunk; done(); } });
      sink.on('finish', () => resolve(output));
      sink.on('error', reject);
      const stream = renderToPipeableStream(React.createElement(module.exports.default), {
        onAllReady() { stream.pipe(sink); }, onError: reject,
      });
    });
    assert.match(html, new RegExp(`<h1>${expected}</h1>`));
    assert.deepEqual(loaded, [expected], `${mode} must not download other modes`);
  }
});

test('service worker is release-versioned and does not cache arbitrary HTML navigations', () => {
  const sw = repo('client/public/sw.js');
  assert.match(sw, /searchParams\.get\('v'\)/);
  const start = sw.indexOf('async function navigationHandler');
  const end = sw.indexOf('// ── Web Push', start);
  const navigation = sw.slice(start, end);
  assert.doesNotMatch(navigation, /cache\.put/);
  // M15: the handler serves the cached offline page through errorPage (which
  // does caches.match(path)), and the trouble page with a 503 on a server 5xx.
  assert.match(navigation, /errorPage\('\/offline\.html'/);
  assert.match(navigation, /errorPage\('\/trouble\.html'/);
  assert.match(navigation, /caches\.match\(path\)/);
});

function serviceWorker({ fetch: fetchImpl = async () => new Response('ok'), caches: cacheImpl = {} } = {}) {
  const listeners = new Map();
  const context = vm.createContext({
    URL, Response, Headers,
    fetch: fetchImpl,
    caches: { match: async () => undefined, open: async () => ({ put: async () => {} }), ...cacheImpl },
    self: {
      location: { href: 'https://oxsteed.com/sw.js?v=test', origin: 'https://oxsteed.com' },
      addEventListener: (name, callback) => listeners.set(name, callback),
    },
  });
  vm.runInContext(repo('client/public/sw.js'), context);
  return { context, listeners };
}

test('offline navigation always returns a Response even when cache is missing or unavailable', async () => {
  for (const match of [async () => undefined, async () => { throw new Error('cache unavailable'); }]) {
    const { context } = serviceWorker({ fetch: async () => { throw new Error('offline'); }, caches: { match } });
    const response = await context.navigationHandler({});
    assert.ok(response instanceof Response);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
});

test('authenticated API reads never cache or replay another account response', async () => {
  let cacheReads = 0;
  let cacheWrites = 0;
  const { listeners } = serviceWorker({
    fetch: async () => new Response('{"private":true}'),
    caches: { match: async () => { cacheReads += 1; return new Response('old account'); }, open: async () => { cacheWrites += 1; } },
  });
  let result;
  listeners.get('fetch')({ request: { url: 'https://oxsteed.com/api/auth/me', method: 'GET', mode: 'cors', headers: new Headers({ Authorization: 'Bearer synthetic' }) }, respondWith: value => { result = value; } });
  assert.equal(await (await result).text(), '{"private":true}');
  assert.equal(cacheReads, 0);
  assert.equal(cacheWrites, 0);
  const offline = serviceWorker({ fetch: async () => { throw new Error('offline'); }, caches: { match: async () => { cacheReads += 1; return new Response('old account'); } } });
  offline.listeners.get('fetch')({ request: { url: 'https://oxsteed.com/api/bookings', method: 'GET', mode: 'cors' }, respondWith: value => { result = value; } });
  assert.equal((await result).status, 503);
  assert.equal(cacheReads, 0);
});

test('socket handshakes and private uploads are not intercepted as HTML or cached assets', () => {
  const { listeners } = serviceWorker();
  for (const path of ['/socket.io/?transport=polling', '/uploads/private-proof.jpg', '/ready']) {
    let intercepted = false;
    listeners.get('fetch')({ request: { url: `https://oxsteed.com${path}`, method: 'GET', mode: 'cors' }, respondWith: () => { intercepted = true; } });
    assert.equal(intercepted, false, path);
  }
});

test('successful public asset requests survive storage failures and respect private cache control', async () => {
  for (const cacheControl of ['public', 'no-store', 'private']) {
    let writes = 0;
    const { context } = serviceWorker({
      fetch: async () => new Response('asset', { headers: { 'Cache-Control': cacheControl } }),
      caches: { open: async () => { writes += 1; throw new Error('quota'); } },
    });
    const response = await context.fetchAsset({ headers: new Headers() });
    assert.equal(await response.text(), 'asset');
    assert.equal(writes, cacheControl === 'public' ? 1 : 0);
  }
});

test('activation retires legacy API caches without deleting another application caches', async () => {
  const removed = [];
  let activation;
  // Only the test harness needs clients.claim; no page or credential state is used.
  const sw = serviceWorker({ caches: { keys: async () => ['oxsteed-api-old', 'oxsteed-static-old', 'oxsteed-static-test', 'other-app'], delete: async name => { removed.push(name); } } });
  sw.context.self.clients = { claim: async () => {} };
  sw.listeners.get('activate')({ waitUntil: promise => { activation = promise; } });
  await activation;
  assert.deepEqual(removed, ['oxsteed-api-old', 'oxsteed-static-old']);
});

test('missing assets are rejected before the SPA catch-all', () => {
  const server = repo('server/index.js');
  const missingAsset = server.indexOf("app.use('/assets', (req, res)");
  const catchAll = server.indexOf('app.use(createSpaFallback(clientDist))');
  assert.ok(missingAsset >= 0);
  assert.ok(catchAll > missingAsset);
  assert.match(server, /res\.status\(404\).*Asset not found/);
});

test('production builds emit an asset manifest and release version', () => {
  assert.match(repo('client/vite.config.js'), /manifest: true/);
  assert.match(repo('Dockerfile'), /VITE_APP_VERSION/);
  assert.match(repo('docker-compose.coolify.yml'), /VITE_APP_VERSION/);
});

test('rare route registries defer all page imports and preserve exact lazy targets and rejection', async () => {
  const app = root('src/App.jsx');
  const groups = {
    Media: 'MediaShell MediaFeedPage MediaPostDetailPage MediaComposePage MediaBookmarksPage MediaSearchPage MediaCommunitiesPage MediaCommunityPage MediaNotificationsPage MediaMessagesPage MediaActorPage MediaVerificationPage MediaCreatorPage',
    Career: 'CareerOpeningPage MyCareerApplicationsPage CareerEmployersPage CareerEmployerPage CareerSalariesPage CareerInterviewTipsPage CareerInterviewRoomPage',
    Logistics: 'CampaignsPage CampaignDetailPage NewCampaignPage EditCampaignPage SourcingPage MarketplaceReturnsRoutesPage NewRequestPage RequestDetailPage OrdersPage OrderDetailPage ShipmentsPage ShipmentDetailPage WarehousingPage DistributionPage CompliancePage LogisticsFinancePage LogisticsPaymentsPage BuyerDashboardPage OrganizerDashboardPage BusinessProcurementPage DistributorResellerPage OperationsWorkspacePage ComplianceWorkspacePage AdminControlWorkspacePage SourcingOpsAdmin OrganizerApprovalsAdmin ShipmentOpsAdmin WarehouseOpsDashboard AllocationsAdmin DisputesAdmin ComplianceReviewAdmin CustomsAdmin RestrictionsAdmin',
    Finance: 'RestaurantCreditPage OxsteedCreditPage CreditCashbackStationsPage CreditStatementsPage StatementCenterPage TaxReportsPage StatementArchivePage StatementExportPage AuditRequestsPage AcceptAuditInvitationPage StatementTransactionView StatementAccessibleView WalletPage OxsteedCreditCardsPage OxsteedCreditTransactionPage CreditApplyPage',
    Capital: 'InvestDirectoryPage InvestOpportunityPage InvestApplicationPage InvestCommitPage InvestMyInvestmentsPage InvestEntityRaisePage InvestEntityRaiseEditPage LenderDashboardPage LenderRaisesPage LenderRaisePage InvestEntityRaisesPage InvestEntityManagePage',
    Discovery: 'ConsultingIntakePage ConsultingFeedbackPage FranchiseIntakePage FranchiseApplicantDashboard FranchiseTerritoryOpsPage FranchiseMyLocations FranchiseTerritoryInvitationPage CommunityPage BlogPage PressPage ToolRentalsBrowse ToolRentalsAnalytics ConsultingFullPortal ConsultingPortalPage LearnModePage',
  };
  let count = 0;
  for (const [group, names] of Object.entries(groups)) {
    const groupPath = 'src/utils/deferred' + group + 'Routes.js';
    const source = root(groupPath);
    const requests = [];
    let fail = false;
    const module = { exports: {} };
    const code = transformSync(source, { format: 'cjs', supported: { 'dynamic-import': false } }).code;
    vm.runInNewContext(code, { module, exports: module.exports, require(name) {
      requests.push(name);
      if (fail) throw new Error('synthetic failed page import');
      return { __esModule: true, default: name };
    } });
    assert.deepEqual(requests, [], 'registry import must not load any page');
    const expected = names.split(' ');
    assert.deepEqual(Object.keys(module.exports.routes), expected);
    assert.ok(Object.isFrozen(module.exports.routes));
    for (const name of expected) {
      count++;
      assert.ok(app.includes(`const ${name} = lazyWithRetry(deferred${group}Route('${name}'));`), name);
      const logisticsAdmin = new Set(['SourcingOpsAdmin', 'OrganizerApprovalsAdmin', 'ShipmentOpsAdmin', 'WarehouseOpsDashboard', 'AllocationsAdmin', 'DisputesAdmin', 'ComplianceReviewAdmin', 'CustomsAdmin', 'RestrictionsAdmin']);
      const target = group === 'Capital' ? '../pages/' + (name.startsWith('Lender') ? 'lender/' : 'invest/') + name
        : group === 'Logistics' && logisticsAdmin.has(name) ? '../admin/pages/logistics/' + name
        : group === 'Finance' ? '../pages/' + (['CreditCashbackStationsPage', 'TaxReportsPage', 'CreditApplyPage'].includes(name) ? '' : 'food/') + name
        : '../pages/' + (group === 'Media' ? 'media/' : group === 'Logistics' ? 'logistics/' : '') + name;
      requests.length = 0;
      assert.equal((await module.exports.routes[name]()).default, target);
      assert.deepEqual(requests, [target]);
    }
    fail = true;
    await assert.rejects(module.exports.routes[expected[0]](), /synthetic failed page import/);
    assert.ok(app.includes(`const deferred${group}Route = name => () => import('./utils/deferred${group}Routes').then(module => module.routes[name]());`));
    assert.ok(!root('src/utils/routePrefetch.js').includes('deferred' + group + 'Routes'));
  }
  assert.equal(count, 96);
  assert.equal((app.match(/lazyWithRetry\(deferred(?:Media|Career|Discovery|Logistics|Capital|Finance)Route\(/g) || []).length, count);
  for (const gate of ['MediaLaunchGate', 'CreatorMarketplaceLaunchGate']) {
    assert.match(app, new RegExp('const ' + gate + ' = lazyWithRetry\\(\\(\\) => import\\('));
  }
});
