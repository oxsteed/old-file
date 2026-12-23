import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (path) => readFileSync(join(here, '..', path), 'utf8');

// Regression gate for D-2480..D-2484: one session/limiter truth, shared
// async honest state, one conversation row action layout, and one nav
// visibility projection. Each assertion names a deleted failure class so
// it cannot quietly return.
test('session truth: guest probe failure stays guest, no guest refresh storm', () => {
  const auth = read('src/api/auth.js');
  const context = read('src/context/AuthContext.jsx');
  assert.match(auth, /hasSessionHint/);
  assert.match(auth, /code === 'no_token'[\s\S]*!hasSessionHint\(\)/);
  assert.match(context, /if \(hasSessionHint\(\)\) setSessionRecovering\(true\)/);
  assert.match(context, /setVerificationUnavailable\(true\)/);
  const protectedRoute = read('src/components/ProtectedRoute.jsx');
  assert.match(protectedRoute, /verificationUnavailable[\s\S]*SessionRecoveryBoundary force/);
});

test('async honest state: failed sections are named, never emptied', () => {
  const dashboard = read('src/pages/Dashboard.jsx');
  const workspace = read('src/components/messaging/MessagingWorkspace.jsx');
  const unread = read('src/hooks/useUnreadMessages.js');
  const notifications = read('src/hooks/useNotifications.js');
  const bell = read('src/components/NotificationBellPanel.jsx');
  assert.match(dashboard, /settleSections\(\{/);
  assert.doesNotMatch(dashboard, /getOxsteedCreditAccount\(\)\.catch\(\(\) => null\)/);
  assert.doesNotMatch(workspace, /guest-inquiries[^\n]*\.catch\(\(\) => \(\{ data: \[\] \}\)\)/);
  assert.doesNotMatch(workspace, /api\.get\('\/businesses'\)\.catch/);
  assert.match(unread, /settled\.hasFailure[\s\S]*update\(\{ error: true \}\)/);
  assert.match(notifications, /error: true/);
  assert.match(bell, /notificationPanel\.loadFailedTitle/);
  // Server English errors do not reach the user in owned surfaces.
  assert.doesNotMatch(workspace, /response\?\.data\?\.error/);
  assert.doesNotMatch(dashboard, /response\?\.data\?\.error/);
});

test('row actions: one in-flow labeled panel, rendered only while open', () => {
  const list = read('src/components/messaging/ConversationList.jsx');
  const css = read('src/components/messaging/MsgList.css');
  const shellCss = read('src/components/messaging/MsgShellV2.css');
  assert.match(list, /if \(!open \|\| !hasRowActions/);
  assert.match(list, /aria-controls=\{`msg-row-actions-/);
  assert.match(css, /\.msg-list-row-actions \{[^}]*display: grid/);
  assert.doesNotMatch(css, /msg-list-row-wrap:hover \.msg-list-row-actions/);
  assert.doesNotMatch(css, /translateX\(-164px\)/);
  assert.doesNotMatch(shellCss, /msg-list-row--swiped \.msg-list-row-actions/);
});

test('realtime and nav: identity-bound socket, one control projection', () => {
  const socket = read('src/hooks/useSocket.js');
  const navbar = read('src/components/Navbar.jsx');
  assert.match(socket, /socketOwnerId !== String\(user\.id\)/);
  assert.match(socket, /setConnectionState\('idle'\)/);
  assert.doesNotMatch(socket, /console\.log/);
  assert.match(navbar, /useIsMobile\(\)/);
  assert.match(navbar, /\{!isMobile && \(/);
  assert.match(navbar, /\{isMobile && \(/);
  // Exactly one bell mount per projection branch in source; only one
  // branch renders at a time.
  assert.equal((navbar.match(/<NavBell \/>/g) || []).length, 2);
});

test('invalid business route: honest panel, no silent redirect or tab fallback', () => {
  const hub = read('src/pages/BusinessHubPage.jsx');
  assert.match(hub, /workspaceUnavailableTitle/);
  assert.match(hub, /unknownSectionTitle/);
  assert.doesNotMatch(hub, /if \(tab !== requestedTab\) setTab\(tab\)/);
  assert.doesNotMatch(hub, /!known && businesses\.length > 0\) \{ navigate\('\/'/);
});

test('dashboard sections: secondary fetches fail named, never false-empty (D-2970..D-2972)', () => {
  const dashboard = read('src/pages/Dashboard.jsx');
  const helper = read('src/pages/HelperDashboard.jsx');
  const catalog = read('src/components/HelperCapabilitiesCatalog.jsx');
  const hook = read('src/hooks/useLifeDashboard.js');
  const notice = read('src/components/SectionLoadError.jsx');
  // Deleted failure class: silent secondary catches in Dashboard.
  assert.doesNotMatch(dashboard, /\/\* silent \*\//);
  assert.doesNotMatch(dashboard, /\.catch\(\(\) => \{\}\)/);
  for (const section of ['skills', 'tools', 'personalCare', 'carCare', 'garage', 'plannedNeeds', 'notifPrefs', 'lookup']) {
    assert.match(dashboard, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(dashboard, new RegExp(`sectionErrors\\.${section}`), section);
  }
  // Empty states are suppressed while their section is in error.
  for (const guard of ['mySkills.length === 0 && !sectionErrors.skills', 'myTools.length === 0 && !sectionErrors.tools',
    'personalCareTasks.length===0 && !sectionErrors.personalCare', 'carCareTasks.length===0 && !sectionErrors.carCare',
    'garage.length === 0 && !sectionErrors.garage', 'moneyPlannedNeeds.length === 0 && !sectionErrors.plannedNeeds']) {
    assert.ok(dashboard.includes(guard), guard);
  }
  // One load path: snapshot failure raises the banner and retry reruns it.
  assert.match(dashboard, /fetchDashboardSnapshot\(\)[\s\S]*if \(!snapshot\) setError\(true\)/);
  // Hook: failures recorded by section, stale rows kept, no server English.
  assert.match(hook, /sectionErrors/);
  assert.doesNotMatch(hook, /setExpenses\(\[\]\)/);
  assert.doesNotMatch(hook, /response\?\.data\?\.error/);
  assert.doesNotMatch(hook, /console\.error/);
  // Helper dashboard: same deleted class, same system.
  assert.doesNotMatch(helper, /\/\* silent \*\//);
  for (const section of ['products', 'invoices', 'skills', 'tools', 'personalCare', 'carCare', 'garage', 'plannedNeeds', 'homes']) {
    assert.match(helper, new RegExp(`markSectionError\\('${section}'\\)`), section);
  }
  assert.match(catalog, /!skillsError && !shownSkills\.length/);
  assert.match(catalog, /!toolsError && !shownTools\.length/);
  // Shared notice: alert region, 44px retry, translated copy only.
  assert.match(notice, /role="alert"/);
  assert.match(notice, /min-h-\[44px\]/);
  assert.match(notice, /t\('common\.sectionLoadFailed'\)/);
  assert.match(notice, /t\('common\.retry'\)/);
});

test('operator surfaces: POS, inventory, runner, audit sections fail named (D-2980..D-2983)', () => {
  const pos = read('src/pages/food/RestaurantPOSPage.jsx');
  const inventory = read('src/pages/food/RestaurantInventoryPage.jsx');
  const runner = read('src/pages/food/RestaurantRunnerPage.jsx');
  const audits = read('src/pages/food/RestaurantAuditPanels.jsx');
  // Deleted failure class: silent secondary catches on operator surfaces.
  for (const [name, source] of [['pos', pos], ['inventory', inventory], ['runner', runner], ['audits', audits]]) {
    assert.doesNotMatch(source, /\.catch\(\(\) => \{\}\)/, name);
    assert.match(source, /SectionLoadError/, name);
  }
  // POS money-adjacent reads fail named, never as no shift, no
  // permission, no tables, or no discounts.
  for (const section of ['shifts', 'bootstrap', 'tables', 'discounts']) {
    assert.match(pos, new RegExp(`markError\\('${section}'\\)|${section}: true`), section);
    assert.match(pos, new RegExp(`sectionErrors\\.${section}`), section);
  }
  // Tenant identity failure warns only when no name is known from any
  // source; a known name is never replaced by an error.
  assert.match(inventory, /identityError && !restaurantName/);
  assert.match(runner, /identityError && !restaurantName/);
  assert.match(audits, /staffError/);
  const foodHome = read('src/pages/food/FoodHomePage.jsx');
  const foodRestaurant = read('src/pages/food/FoodRestaurantPage.jsx');
  assert.doesNotMatch(foodHome, /\.catch\(\(\) => \{\}\)/);
  assert.match(foodHome, /recentOrdersError/);
  assert.match(foodRestaurant, /favoritesError/);
  // Save toggle is disabled while signed-in favorite state is unknown,
  // so a tap cannot toggle in the wrong direction.
  assert.match(foodRestaurant, /disabled=\{saveSaving \|\| \(Boolean\(user\) && favoritesError\)\}/);
});

test('money and access sections: refunds, bonus, partner, workspaces fail named (D-2990..D-2992)', () => {
  const job = read('src/pages/JobDetailPage.jsx');
  const wallet = read('src/pages/food/WalletPage.jsx');
  const affiliate = read('src/pages/AffiliateDashboardPage.jsx');
  const vortex = read('src/pages/VortexPage.jsx');
  for (const [name, source] of [['job', job], ['wallet', wallet], ['affiliate', affiliate], ['vortex', vortex]]) {
    assert.doesNotMatch(source, /\.catch\(\(\) => \{\}\)/, name);
    assert.match(source, /SectionLoadError/, name);
  }
  assert.match(job, /requestsError/);
  // Refund submit errors are translated, never raw server text.
  assert.doesNotMatch(job, /setError\(err\?\.response/);
  assert.match(wallet, /bonusError/);
  assert.match(affiliate, /partnerRequestError/);
  assert.match(vortex, /workspacesError/);
  assert.match(vortex, /bizList\.items\.length === 0 && !workspacesError/);
});

test('business hub and profile: secondary reads fail named (D-3000..D-3001)', () => {
  const hub = read('src/pages/BusinessHubPage.jsx');
  const profile = read('src/pages/BusinessProfilePage.jsx');
  for (const [name, source] of [['hub', hub], ['profile', profile]]) {
    assert.doesNotMatch(source, /\.catch\(\(\) => \{\}\)/, name);
    assert.doesNotMatch(source, /\.catch\(\(\) => \[\]\)/, name);
    assert.match(source, /SectionLoadError/, name);
  }
  assert.match(hub, /teamSectionErrors/);
  assert.match(hub, /managedListError/);
  // Post-mutation refresh failure keeps stale tokens/codes, flags error.
  assert.match(hub, /tokens: true/);
  assert.match(hub, /codes: true/);
  assert.match(profile, /opsSectionError/);
  assert.match(profile, /setOpsSectionError\(true\)/);
});

test('credit stations: secondary reads fail named, never false-empty (D-3040..D-3041)', () => {
  const page = read('src/pages/CreditCashbackStationsPage.jsx');
  // Deleted failure class: silent secondary catches that rendered a
  // failed wallet, station, rate, circle, transaction, workspace,
  // claim, PIN, or member-search read as empty, absent, or unknown.
  assert.doesNotMatch(page, /\.catch\(\(\) => \[\]\)/);
  assert.doesNotMatch(page, /\.catch\(\(\) => null\)/);
  assert.doesNotMatch(page, /\.catch\(\(\) => \{\}\)/);
  assert.doesNotMatch(page, /catch\(\(\) => setPinStatus\(null\)\)/);
  assert.doesNotMatch(page, /catch\(\(\) => setMemberResults\(\[\]\)\)/);
  assert.match(page, /SectionLoadError/);
  for (const section of ['wallet', 'finder', 'mine', 'fxRates', 'circles', 'myTx', 'workspace', 'claims', 'pin', 'memberSearch']) {
    assert.match(page, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(page, new RegExp(`sectionErrors\\.${section}`), section);
  }
  // False-empty copy is suppressed while its section is in error;
  // stale rows stay because failures only mark the section.
  for (const guard of [
    '!wallet?.balances?.length && !sectionErrors.wallet',
    '!fxRates.length && !sectionErrors.fxRates',
    '!workspace?.inventory?.length && !sectionErrors.workspace',
    '!workspace?.openSessions?.length && !sectionErrors.workspace',
    '!workspace?.transactions?.length && !sectionErrors.workspace',
    '!workspace?.complaints?.length && !sectionErrors.workspace',
    '!claims.length && selectedStation && !sectionErrors.claims',
    '!myTx.length && !sectionErrors.myTx',
    '!circles.length && !sectionErrors.circles',
    '!memberResults.length && !sectionErrors.memberSearch',
  ]) {
    assert.ok(page.includes(guard), guard);
  }
  // Retry reruns the exact fetch for the failed section.
  for (const retry of ['onRetry={loadWallet}', 'onRetry={loadFinder}', 'onRetry={loadMine}',
    'onRetry={loadFxRates}', 'onRetry={loadCircles}', 'onRetry={loadMyTx}', 'onRetry={loadPinStatus}',
    'onRetry={() => loadStationWorkspace(selectedStationId)}',
    'onRetry={() => loadClaims(selectedStationId)}',
    'setMemberSearchRetry((n) => n + 1)']) {
    assert.ok(page.includes(retry), retry);
  }
  // Wrong-context rows are not stale: a station switch clears the
  // previous station workspace and claims before refetching.
  assert.match(page, /workspaceStationRef\.current !== stationId/);
  // Raw server English never reaches the user on this money surface.
  assert.doesNotMatch(page, /response\?\.data\?\.error/);
});
