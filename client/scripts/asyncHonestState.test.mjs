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
  const navigation = read('src/components/businessHub/BusinessWorkspaceNavigation.jsx');
  assert.match(hub, /<BusinessWorkspaceNavigation[\s\S]*?invalidRequestedTab=\{invalidRequestedTab\}/);
  assert.match(navigation, /invalidRequestedTab[\s\S]*?role="alert"[\s\S]*?unknownSectionTitle/);
  assert.match(navigation, /deniedRequestedTab[\s\S]*?role="alert"[\s\S]*?requestAccess/);
  assert.match(hub, /if \(!routeBusinessId \|\| invalidRequestedTab \|\| deniedRequestedTab \|\| requestedTab !== \(routeTab \|\| 'overview'\)\) return;/);
  assert.match(hub, /if \(routeBusinessId \|\| invalidRequestedTab \|\| deniedRequestedTab\) return;/);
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
  assert.match(dashboard, /fetchDashboardSnapshot\(\)/);
  assert.match(dashboard, /if\(snapshot\?\.summary\?\.finances\)setLifeReady\(true\);else failed\.life=true/);
  assert.match(dashboard, /setReadErrors\(failed\);setError\(Object\.keys\(failed\)\.length>0\)/);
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

test('learn and post job: secondary reads fail named, never false-empty (D-3020..D-3022)', () => {
  const learn = read('src/pages/LearnModePage.jsx');
  const postJob = read('src/pages/PostJobPage.jsx');
  for (const [name, source] of [['learn', learn], ['postJob', postJob]]) {
    assert.match(source, /SectionLoadError/, name);
    // No raw server English reaches the user on either page.
    assert.doesNotMatch(source, /response\?\.data\?\.error/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.message/, name);
  }
  // Deleted failure class: silent secondary reads in Learn. The only
  // remaining empty catches are clipboard, analytics, and view
  // tracking fire-and-forget writes.
  for (const section of ['stats', 'catalog', 'productLinks', 'badges', 'programs', 'enrollments', 'completions', 'inHouse', 'mentorProfile', 'mentorCheckins']) {
    assert.match(learn, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(learn, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.doesNotMatch(learn, /api\.get\('\/learn\/(stats|guides|product-links|badges|programs|enrollments\/mine|completions)'\)\s*\n?\s*\.then/);
  assert.doesNotMatch(learn, /profile\/mine'\)\.catch\(\(\) => \(\{ data: \{ mentor: null \} \}\)\)/);
  assert.doesNotMatch(learn, /setMentorCheckins\(\[\]\)/);
  assert.doesNotMatch(learn, /linksByApp\[h\.applicationId\] = \[\]/);
  assert.doesNotMatch(learn, /setInHouseMatches\(\{\}\)\s*;\s*\}\)\.catch|catch\(\(\) => \{ if \(!cancelled\) setInHouseMatches/);
  // Per-item reads warn at the item and keep stale rows.
  for (const state of ['practiceDetailErrors', 'resultLinkErrors', 'assignmentErrors']) {
    assert.match(learn, new RegExp(state), state);
  }
  // False-empty and blind-action guards: programs section renders on
  // error, enroll and mentor profile save block while state unknown,
  // unknown assignment never offers to open a new one.
  assert.match(learn, /programs\.length > 0 \|\| sectionErrors\.programs \|\| sectionErrors\.enrollments/);
  assert.match(learn, /disabled=\{enrollBusy === program\.slug \|\| Boolean\(sectionErrors\.enrollments\)\}/);
  assert.match(learn, /disabled=\{profileBusy \|\| Boolean\(sectionErrors\.mentorProfile\)\}/);
  assert.match(learn, /assignment === null && !assignmentErrors\[h\.applicationId\]/);
  assert.match(learn, /mentorCheckins\.length > 0 \|\| sectionErrors\.mentorCheckins/);
  // Post Job: skill and helper lookups, geocode, prefill, draft.
  for (const state of ['searchError', 'helperHintsError', 'geocodeError', 'prefillError', 'draftLoadError']) {
    assert.match(postJob, new RegExp(state), state);
  }
  assert.doesNotMatch(postJob, /\.catch\(\(\) => setHelperHints\(\[\]\)\)/);
  assert.doesNotMatch(postJob, /user can still post manually/);
  assert.doesNotMatch(postJob, /No verified account draft exists/);
  assert.match(postJob, /query && !loading && !searchError && results\.length === 0/);
  // Pulled-from-booking banner only after a prefill actually applied,
  // and server autosave stays off while draft state is unknown: the
  // failure path never sets serverDraftReady.
  assert.match(postJob, /prefillApplied && !prefillError/);
  assert.match(postJob, /if \(cancelled \|\| !activeSession\(\)\) return;/);
  assert.match(postJob, /catch \{\n\s*\/\/ D-3022: unknown server draft state\.[\s\S]*?if\(active\)\{setDraftLoadError\(true\);setServerDraftChecked\(true\);\}/);
  assert.match(postJob, /!serverDraftReady \|\| isolatedEntry \|\| existingOtherDraft \|\| form\.submitted/);
});

test('career, credit apply, direct admin sections fail named (D-3010..D-3012)', () => {
  const career = read('src/pages/CareerOpeningPage.jsx');
  const credit = read('src/pages/CreditApplyPage.jsx');
  const direct = read('src/pages/DirectAdminPortalPage.jsx');
  for (const [name, source] of [['career', career], ['credit', credit], ['direct', direct]]) {
    assert.doesNotMatch(source, /\.catch\(\(\) => \{\}\)/, name);
    assert.match(source, /SectionLoadError/, name);
  }
  // Career: screener defaults and shareable facts warn with retry;
  // typed answers and stale facts stay.
  assert.match(career, /screenerDefaultsError/);
  assert.match(career, /facts\.error \? <SectionLoadError compact onRetry=\{facts\.reload\}/);
  // Credit: failed status never clears stale rows, shows the empty
  // checklist, or opens the form blind; businesses retry in place.
  assert.doesNotMatch(credit, /setParticipants\(\[\]\)/);
  assert.match(credit, /participants\.length === 0 && !participantsError/);
  assert.match(credit, /hasOpenApplication \|\| participantsError/);
  assert.match(credit, /onRetry=\{loadParticipants\}/);
  assert.match(credit, /onRetry=\{loadBusinesses\}/);
  // Direct: profile, inbox queue/detail, calendar blocks/audit,
  // assignees, and customer context fail named; no raw server text,
  // no false empty queue, blocks, or record.
  assert.doesNotMatch(direct, /\?\.response\?\.data\?\.error/);
  for (const state of ['profileError', 'detailError', 'blocksError', 'auditError', 'assigneesError', 'customerContextError', 'loadError']) {
    assert.match(direct, new RegExp(state), state);
  }
  assert.match(direct, /list\.requests\.length === 0 && !list\.error/);
  assert.match(direct, /safeBlocks\.length === 0 && !blocksError/);
  assert.match(direct, /disabled=\{saving \|\| detailError\}/);
  assert.match(direct, /disabled=\{saving \|\| profileError\}/);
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
  // Post-mutation refresh failure retains prior model state while hiding stale controls and flags error
  // in the extracted controller and renders it in the mounted Team room.
  const teamController = read('src/hooks/useBusinessTeamController.js');
  const teamRoom = read('src/components/businessHub/operations/BusinessTeamWorkspace.jsx');
  assert.match(hub, /useBusinessTeamController/);
  assert.match(hub, /teamSectionErrors=\{teamSectionErrors\}/);
  assert.match(teamController, /settle\('tokens', listVortexTokens\(bizId, \{ strict: true \}\)\)/);
  assert.match(teamController, /settle\('codes', listAccessCodes\(bizId, \{ strict: true \}\)\)/);
  assert.match(teamController, /errors\[key\] = true/);
  assert.match(teamController, /refreshSecondaryList\(action, 'tokens'\)/);
  assert.match(teamController, /refreshSecondaryList\(action, 'codes'\)/);
  assert.match(teamController, /setTeamSectionErrors\(e => \(\{ \.\.\.e, \[kind\]: true \}\)\)/);
  assert.match(teamRoom, /teamSectionErrors\.tokens \? <SectionLoadError compact onRetry=\{onRetryTeam\}/);
  assert.match(teamRoom, /teamSectionErrors\.codes \? <SectionLoadError compact onRetry=\{onRetryTeam\}/);
  assert.match(profile, /opsSectionError/);
  assert.match(profile, /setOpsSectionError\(true\)/);
});

test('applications and consulting: secondary reads fail named, never false-empty (D-3060..D-3061)', () => {
  const apps = read('src/pages/Settings/ApplicationsPage.jsx');
  const consulting = read('src/pages/ConsultingFullPortal.jsx');
  for (const [name, source] of [['apps', apps], ['consulting', consulting]]) {
    assert.match(source, /SectionLoadError/, name);
    // No raw server English reaches the user on either page.
    assert.doesNotMatch(source, /response\?\.data\?\.error/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.message/, name);
  }
  // Applications: deleted silent secondary reads and detail wipe/close.
  assert.doesNotMatch(apps, /listMyInvitations\(\)\.catch\(\(\) => \[\]\)/);
  assert.doesNotMatch(apps, /listMyProvisioningRequests\(\)[^\n]*\.catch\(\(\) => \[\]\)/);
  assert.doesNotMatch(apps, /participants\/me'\)[^\n]*\.catch\(\(\) => \[\]\)/);
  assert.doesNotMatch(apps, /getAccessHistory\(\)\.catch\(\(\) => \[\]\)/);
  assert.doesNotMatch(apps, /setDetail\(null\); setOpenId\(null\)/);
  assert.doesNotMatch(apps, /getRequest\(openId\)\.catch\(\(\) => null\)/);
  for (const section of ['invitations', 'provisioning', 'credit', 'history']) {
    assert.match(apps, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(apps, /detailError/);
  assert.match(apps, /invitations\.length === 0 && !sectionErrors\.invitations/);
  assert.match(apps, /provisioningRequests\.length > 0 \|\| sectionErrors\.provisioning/);
  assert.match(apps, /history\.length === 0 && !sectionErrors\.history/);
  assert.match(apps, /disabled=\{partnerRequestBusy \|\| sectionErrors\.provisioning\}/);
  assert.match(apps, /disabled=\{!file \|\| busy \|\| failed\}/);
  assert.match(apps, /String\(detail\.request\.id\) === String\(openId\)/);
  // Consulting: deleted empty-portal, empty-items, and vanished-section reads.
  assert.doesNotMatch(consulting, /const safe = \(url\)/);
  assert.doesNotMatch(consulting, /action-items`\)\s*\n\s*\.then\(r => \(\{ id: s\.id, items: r\.data \|\| \[\] \}\)\)\s*\n\s*\.catch\(\(\) => \(\{ id: s\.id, items: \[\] \}\)\)/);
  assert.doesNotMatch(consulting, /getClientConfidentiality\(item\.id\)\.catch\(\(\) => null\)/);
  assert.doesNotMatch(consulting, /listClientDeliverables\(item\.id\)\.catch\(\(\) => null\)/);
  for (const state of ['dashboardError', 'packagesError', 'actionItemsError', 'sessionDetailsError', 'listError', 'confidentialityError', 'deliverablesError']) {
    assert.match(consulting, new RegExp(state), state);
  }
  assert.match(consulting, /dashboardError && <SectionLoadError onRetry=\{loadPortal\}/);
  assert.match(consulting, /!dashboardError && \(<>/);
  assert.match(consulting, /!packagesError && packages\.length === 0/);
  assert.match(consulting, /actionItemsError \|\| actionItemsLoading \|\| dashboardLoading \|\| dashboardError \? '—' : openItems\.length/);
  assert.match(consulting, /actionItemsError \|\| actionItemsLoading \|\| dashboardLoading \|\| dashboardError \? '—' : overdueOpen\.length/);
  assert.match(consulting, /openItems\.length === 0 && recentDone\.length === 0 && !actionItemsError/);
  assert.match(consulting, /detailError \? <SectionLoadError compact onRetry=\{onRetryDetail\}/);
  assert.match(consulting, /engagements\.length === 0 && !listError/);
  assert.match(consulting, /pending\.length === 0 && !listError && !detail\.confidentialityError && Array\.isArray\(detail\.confidentiality\?\.parties\) && parties\.length > 0/);
  assert.match(consulting, /!detail\.confidentialityError && \(!myAck/);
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

test('logistics sections: parcels and delivery reads fail named (D-3050..D-3051)', () => {
  const parcels = read('src/pages/OxsteedParcelsPage.jsx');
  const delivery = read('src/pages/DeliveryDetailPage.jsx');
  for (const [name, source] of [['parcels', parcels], ['delivery', delivery]]) {
    assert.doesNotMatch(source, /\.catch\(\(\) => null\)/, name);
    assert.doesNotMatch(source, /\.catch\(\(\) => \{\}\)/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.error/, name);
    assert.match(source, /SectionLoadError/, name);
  }
  // Parcels: each read settles and retries on its own, stale kept.
  for (const section of ['stations', 'mine', 'offers']) {
    assert.match(parcels, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(parcels, new RegExp(`sectionErrors\\.${section}`), section);
  }
  // Mail uses server-scoped tabs and records filtered from the loaded response; a filtered empty list still requires a successful current read.
  assert.match(parcels, /!mineLoading && mineLoaded && records\.length === 0 && !sectionErrors\.mine/);
  assert.doesNotMatch(parcels, /setOffers\(\[\]\)/);
  assert.doesNotMatch(parcels, /setDriverBond\(null\)/);
  // Delivery: participant-only reads settle independently; a preview
  // fetches none of them and failure never renders as empty.
  assert.match(delivery, /Promise\.allSettled/);
  assert.match(delivery, /responseParticipant/);
  for (const section of ['exceptions', 'documents', 'disputes']) {
    assert.match(delivery, new RegExp(`nextErrors\\.${section} = true`), section);
    assert.match(delivery, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(delivery, /!documents\.length && !sectionErrors\.documents/);
  assert.match(delivery, /!disputes\.length && !sectionErrors\.disputes/);
  assert.match(delivery, /!exceptions\.events\?\.length && !sectionErrors\.exceptions/);
});

test('booking status and promote: secondary reads fail named, never false-empty (D-3070..D-3071)', () => {
  const booking = read('src/pages/PublicBookingStatusPage.jsx');
  const promote = read('src/pages/PromotePage.jsx');
  for (const [name, source] of [['booking', booking], ['promote', promote]]) {
    assert.match(source, /SectionLoadError/, name);
    // No raw server English reaches the user on either page.
    assert.doesNotMatch(source, /response\?\.data\?\.error/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.message/, name);
  }
  // Deleted failure class: silent secondary reads on the booking page.
  assert.doesNotMatch(booking, /\.catch\(\(\) => (null|\[\])\)/);
  assert.doesNotMatch(booking, /setCharges\(\[\]\)/);
  assert.doesNotMatch(booking, /setSponsorPreview\(null\)/);
  for (const section of ['sponsorPreview', 'summary', 'checklist', 'actions', 'tickets', 'callbacks', 'photos', 'feedback', 'receipt']) {
    assert.match(booking, new RegExp(`loadSection\\('${section}'|markSectionError\\('${section}'\\)`), section);
    assert.match(booking, new RegExp(`sectionErrors\\.${section}`), section);
  }
  for (const state of ['chargesError', 'receiptError']) {
    assert.match(booking, new RegExp(state), state);
  }
  // False-empty guards: empty notes suppress while their section is
  // in error; summary and checklist render on error instead of hiding.
  for (const guard of ['actions.length === 0 && !sectionErrors.actions',
    'callbacks.length === 0 && !sectionErrors.callbacks',
    'photos.length === 0 && !sectionErrors.photos',
    'tickets.length === 0 && !sectionErrors.tickets',
    'summary || sectionErrors.summary',
    'checklist || sectionErrors.checklist',
    'charges.length > 0 || chargesError',
    '!receipt && receiptNotShared && !sectionErrors.receipt']) {
    assert.ok(booking.includes(guard), guard);
  }
  // Receipt not-shared stays a true state; generic failure warns.
  assert.match(booking, /receipt_not_shared'\) \{\n\s+setReceipt\(null\);/);
  assert.match(booking, /markSectionError\('receipt'\)/);
  // Post-mutation refreshes reuse the named loaders, keeping stale rows.
  for (const loader of ['await loadChecklist();', 'await loadFeedback();', 'await loadPhotos();', 'await loadTickets();']) {
    assert.ok(booking.includes(loader), loader);
  }
  // Promote: calendar, placement, campaign, growth inputs fail named.
  assert.doesNotMatch(promote, /setAppointments\(\[\]\)/);
  assert.doesNotMatch(promote, /setPlacementRequest\(null\);\s*\}\);/);
  assert.doesNotMatch(promote, /setCampaignPerf\(null\); setCampaignPerfError\(true\)/);
  assert.doesNotMatch(promote, /helper-profile\/me'\)\.catch/);
  assert.doesNotMatch(promote, /listBusinesses\(\)\.catch/);
  for (const state of ['appointmentsError', 'placementRequestError', 'campaignPerfError', 'helperProfileError', 'businessesError']) {
    assert.match(promote, new RegExp(state), state);
  }
  // Slot summary renders only after a successful calendar load, so a
  // failure never claims wide-open days; readiness score suppresses
  // while profile state is unknown.
  assert.match(promote, /loading && !appointmentsLoaded/);
  assert.match(promote, /appointmentsLoaded \? \(/);
  assert.match(promote, /readinessUnknown=\{helperProfileError && !helperProfile\}/);
  assert.match(promote, /!readinessUnknown && \(/);
  // Campaign empty note suppresses on error; stale campaigns stay.
  assert.match(promote, /\(campaignPerf \|\| \[\]\)\.length === 0 && !campaignPerfError/);
  // Performance keeps stale rows on generic failure; forbidden clears.
  assert.match(promote, /data && state !== 'forbidden'/);
  // Featured placement cannot start blind while request state unknown.
  assert.match(promote, /disabled=\{requestingPlacement \|\| !target\.businessId \|\| placementRequestError\}/);
  // Tracking beacon stays fire-and-forget, out of scope by design.
  assert.match(promote, /recordPromotionShare[\s\S]*?\.catch\(\(\) => \{\}\)/);
});

test('tool owner, payment layers, logistics remainder, media: secondary reads fail named (D-3080..D-3083)', () => {
  const toolDash = read('src/pages/ToolOwnerDashboard.jsx');
  const maintain = read('src/components/ToolOwnerMaintainPanel.jsx');
  const cashout = read('src/components/paymentLayers/CreditCashoutPanel.jsx');
  const jobPanel = read('src/components/paymentLayers/JobPaymentLayersPanel.jsx');
  const banner = read('src/components/paymentLayers/CreditWindDownBanner.jsx');
  const windDest = read('src/components/paymentLayers/CreditWindDownDestinations.jsx');
  const destinations = read('src/components/paymentLayers/CreditPayoutDestinations.jsx');
  const config = read('src/hooks/usePaymentLayersConfig.js');
  const marketplace = read('src/pages/logistics/MarketplaceReturnsRoutesPage.jsx');
  const logisticsHome = read('src/pages/logistics/LogisticsHomePage.jsx');
  const sourcing = read('src/pages/logistics/SourcingPage.jsx');
  const newRequest = read('src/pages/logistics/NewRequestPage.jsx');
  const media = read('src/pages/media/MediaCommunitiesPage.jsx');
  const owned = { toolDash, maintain, cashout, jobPanel, banner, windDest, marketplace, logisticsHome, sourcing, newRequest, media };
  for (const [name, source] of Object.entries(owned)) {
    assert.match(source, name === "sourcing" ? /<WorkspaceList state=\{state\}/ : /SectionLoadError/, name);
    // Deleted failure class: silent secondary catches and raw server
    // English reaching the user on owned surfaces.
    assert.doesNotMatch(source, /\.catch\(\(\) => \{\}\)/, name);
    assert.doesNotMatch(source, /\.catch\(\(\) => (null|\[\])\)/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.error/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.message/, name);
  }
  // Tool owner: listings/bookings settle apart, false zeros suppress,
  // empty notes suppress while their section is in error.
  for (const section of ['listings', 'bookings', 'loadMore']) {
    assert.match(toolDash, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(toolDash, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(toolDash, /!bookingsReady \?[^\n]+: pendingRequests\.length === 0 \?/);
  assert.match(toolDash, /!listingsReady \?[^\n]+: listings\.length === 0 \?/);
  assert.match(toolDash, /bookingsReady=bookingsState==='ready'/);
  assert.match(toolDash, /count\(stats\.pending,bookingsReady,bookingsPartial\)/);
  assert.match(toolDash, /earnings==null\?'—'/);
  // Maintain panel: per-read errors, wrong-context rows clear on tool
  // switch, checklist renders on error, flip blocks while unknown.
  for (const section of ['events', 'docs', 'checklist', 'repeatRenters']) {
    assert.match(maintain, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(maintain, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(maintain, /loadedToolRef\.current !== String\(toolId\)/);
  assert.match(maintain, /checklist \|\| sectionErrors\.checklist/);
  assert.match(maintain, /disabled=\{Boolean\(sectionErrors\.checklist\)\}/);
  assert.match(maintain, /repeatRenters\.length === 0 && !sectionErrors\.repeatRenters/);
  // Payment layers: cash-out sections named, submit blocked while
  // eligibility or destination state is unknown, destinations empty
  // copy suppresses on load error.
  for (const section of ['eligibility', 'cashouts', 'destinations', 'disputes']) {
    assert.match(cashout, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(cashout, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(cashout, /cashouts\.length > 0 \|\| sectionErrors\.cashouts/);
  assert.match(cashout, /disputes\.length > 0 \|\| sectionErrors\.disputes/);
  assert.match(cashout, /sectionErrors\.destinations \|\| sectionErrors\.eligibility/);
  assert.match(destinations, /destinations\.length === 0 && !loadError/);
  // Job panel: rail switch, offline confirmation, tips, quote, and
  // cashback receipt fail named; blind actions block; 404 stays hidden.
  for (const state of ['loadError', 'tipsError', 'quoteError']) {
    assert.match(jobPanel, new RegExp(state), state);
  }
  assert.match(jobPanel, /disabled=\{busy \|\| !ack \|\| loadError\}/);
  assert.match(jobPanel, /quote\?\.tippable === false \|\| quoteError/);
  assert.match(jobPanel, /err\?\.response\?\.status !== 404/);
  assert.doesNotMatch(jobPanel, /setQuote\(null\)\)/);
  // Wind-down: status and holder reads named, stale kept.
  assert.match(banner, /statusError/);
  assert.match(banner, /mineError/);
  assert.match(windDest, /destinationsError/);
  assert.doesNotMatch(windDest, /catch\(\(\) => setStatus\(null\)\)/);
  // Config failure fails closed but is never cached as truth.
  assert.match(config, /catch\(\(\) => \{ inflight = null;/);
  assert.doesNotMatch(config, /\.catch\(\(\) => \(\{\}\)\)/);
  // Logistics remainder: marketplace sections, business access,
  // suppliers, lanes, and lane access fail named; advancing blocks
  // while lane access is unknown; exact retry replaces page reload.
  for (const [section, loader] of [['listings','getListings'], ['returns','getReturns'], ['routes','getRoutes']]) {
    assert.match(marketplace, new RegExp(`const ${section}=useFulfillmentRead\\([^;]*${loader}\\)`), section);
    assert.match(marketplace, new RegExp(`<ReadSection read=\\{${section}\\}`), section);
  }
  assert.match(marketplace, /if\(read.status==='loading'\) return/);
  assert.match(marketplace, /if\(read.status!=='ready'\) return <SectionLoadError compact onRetry=\{read.refresh\}/);
  assert.match(marketplace, /if\(\(read.data\?\.rows \|\| read.data\)\?\.length===0\) return/);
  assert.match(marketplace, /returnBusy\|\|returns.status!=='ready'/);
  assert.match(marketplace, /routeBusy\|\|routes.status!=='ready'/);
  const fulfillmentReads = read('src/components/logistics/fulfillmentReads.js');
  assert.match(fulfillmentReads, /current === generation.current/);
  assert.match(fulfillmentReads, /state.scope === scope && enabled/);
  assert.match(logisticsHome, /businessAccessError/);
  assert.match(sourcing, /useFulfillmentList\(requests\?requestRead:supplierRead,offset\)/);
  const selectedReads = read('src/pages/logistics/fulfillmentWorkspaceReads.js');
  const selectedPanels = read('src/pages/logistics/FulfillmentWorkspacePanels.jsx');
  assert.match(selectedReads, /revision\.current !== v/);
  assert.match(selectedReads, /records:null,total:null,error:err\?\.response\?\.status === 403/);
  assert.match(selectedPanels, /if\(state\.loading\)return/);
  assert.match(selectedPanels, /if\(state\.error\)return[\s\S]*onClick=\{state\.retry\}/);
  assert.match(selectedPanels, /rows\.length===0\?<div className="lx-fulfillment-empty"/);
  assert.doesNotMatch(sourcing, /window\.location\.reload/);
  assert.match(newRequest, /lanesError/);
  assert.match(newRequest, /laneAccessError/);
  assert.match(newRequest, /checkedLaneKey === currentLaneKey && laneAccess\?\.allowed === true/);
  assert.match(newRequest, /disabled=\{!laneVerified\}/);
  assert.match(newRequest, /checkedLaneKey !== accessKey\(source\) \|\| laneAccessError \|\| laneAccess\?\.allowed !== true/);
  // Media communities: both reads named, empty suppresses on error.
  for (const section of ['communities', 'suggestions']) {
    assert.match(media, new RegExp(`markSectionError\\('${section}'\\)`), section);
  }
  assert.match(media, /!communities\.length && !sectionErrors\.communities/);
});

test('restaurant panels, switcher, palette, support: secondary reads fail named (D-3150..D-3153)', () => {
  const owned = {
    locations: read('src/pages/food/FoodLocationsPanel.jsx'),
    promotions: read('src/pages/food/FoodPromotionsPanel.jsx'),
    discounts: read('src/pages/food/RestaurantDiscountsPanel.jsx'),
    tax: read('src/pages/food/TaxRulesPanel.jsx'),
    ops: read('src/pages/food/RestaurantOpsPanels.jsx'),
    reports: read('src/pages/food/RestaurantReportsPanel.jsx'),
    switcher: read('src/components/BusinessSwitcher.jsx'),
    palette: read('src/components/CommandPaletteExperience.jsx'),
    paletteItems: read('src/components/commandPaletteItems.js'),
    helperSupport: read('src/components/HelperJobSupport.jsx'),
    widget: read('src/components/SupportWidget.jsx'),
    workspace: read('src/components/support/SupportConversationWorkspace.jsx'),
    ticketForm: read('src/components/support/SupportTicketForm.jsx'),
    customer360: read('src/components/support/Customer360Panel.jsx'),
    myCases: read('src/pages/SupportMyCasesPage.jsx'),
    caseDetail: read('src/pages/SupportCaseDetailPage.jsx'),
    guestCase: read('src/pages/SupportGuestCasePage.jsx'),
    caseThread: read('src/components/support/SupportCaseThread.jsx'),
    agentPortal: read('src/pages/SupportAgentPortalPage.jsx'),
    merchantSupport: read('src/pages/RestaurantMerchantSupport.jsx'),
    supportCases: read('src/pages/RestaurantSupportCases.jsx'),
    supportCase: read('src/pages/RestaurantSupportCasePage.jsx'),
  };
  for (const [name, source] of Object.entries(owned)) {
    // Deleted failure class: silent secondary catches and raw server
    // English reaching the user on owned surfaces. Coded fields
    // (status/code) may still branch; message text may not render.
    assert.doesNotMatch(source, /\.catch\(\(\) => (?:\{\}|\[\]|null|set\w+\(\[\]\))\)/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.error(?!\?\.code)/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.message/, name);
  }
  for (const name of ['locations', 'promotions', 'discounts', 'tax', 'ops', 'reports',
    'palette', 'helperSupport', 'widget', 'workspace', 'ticketForm',
    'agentPortal', 'merchantSupport', 'supportCase']) {
    assert.match(owned[name], /SectionLoadError/, name);
  }
  // Restaurant panels: sections named, stale kept, blind actions block.
  assert.match(owned.locations, /sectionErrors\.locations/);
  assert.match(owned.locations, /sectionErrors\.regions/);
  assert.match(owned.promotions, /disabled=\{saving \|\| loading \|\| loadError \|\| !currency\}/);
  assert.match(owned.discounts, /disabled=\{saving \|\| loading \|\| loadError \|\| !currency\}/);
  assert.match(owned.discounts, /definitions\.length === 0 && !loadError/);
  assert.match(owned.tax, /disabled=\{saving \|\| loading \|\| loadError\}/);
  assert.match(owned.ops, /actionsError/);
  assert.match(owned.ops, /disabled=\{busy \|\| !linkActionId \|\| actionsError\}/);
  for (const section of ['prime', 'schedules', 'deliveries', 'policies', 'erasure', 'brands', 'attestations']) {
    assert.match(owned.reports, new RegExp(`markSectionError\\('${section}'\\)|settle\\(\\w+, '${section}'`), section);
    assert.match(owned.reports, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(owned.reports, /schedules\.length === 0 && !sectionErrors\.schedules/);
  // Shared food error helper: translated fallback only.
  const foodShared = read('src/pages/food/foodShared.jsx');
  assert.doesNotMatch(foodShared, /data\?\.error\?\.message/);
  assert.match(foodShared, /common\.sectionLoadFailed/);
  // Switcher: named retry, same-user stale kept, wrong-context cleared,
  // tenant name still leads; workspace-context write failure is named.
  assert.match(owned.switcher, /nav\.businessesLoadFailed/);
  assert.match(owned.switcher, /loadedUserRef\.current !== userId/);
  assert.match(owned.switcher, /Promise\.allSettled/);
  assert.match(owned.switcher, /nav\.workspaceContextSaveFailed/);
  assert.doesNotMatch(owned.switcher, /setBusinesses\(\[\]\);\n      \} finally/);
  // Palette: module, live, recents, and Discover failures named with
  // exact retry; no-results suppresses while unknown.
  assert.match(owned.paletteItems, /failedSections/);
  assert.match(owned.paletteItems, /settleSections/);
  assert.match(owned.palette, /discoverError/);
  assert.match(owned.palette, /!loading && !loadError && !discoverError && visibleItems\.length === 0/);
  assert.match(owned.palette, /retryDynamic/);
  // Support: workspace sections named, false zero/empty suppressed,
  // blind external send and reassignment block while unknown.
  for (const section of ['detail', 'customer360', 'lifecycle', 'followUps', 'channelDeliveries',
    'exceptions', 'escalationHistory', 'channelCapabilities', 'agents', 'agentEmployment',
    'templates', 'knowledge', 'markRead']) {
    assert.match(owned.workspace, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(owned.workspace, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(owned.workspace, /queueCount=n=>loading\|\|queueError\?'—'/);
  assert.match(owned.workspace, /escalationHistory\.length === 0 && !sectionErrors\.escalationHistory/);
  assert.match(owned.workspace, /knowledgeArticles\.length === 0 && !sectionErrors\.knowledge/);
  assert.match(owned.workspace, /isExternalChannel && sectionErrors\.channelCapabilities/);
  assert.match(owned.customer360, /resolution\.failedGeneric/);
  assert.match(owned.widget, /threadError/);
  assert.match(owned.widget, /supportWidget\.clearFailed/);
  assert.match(owned.myCases, /status==='ready' && cases\.length === 0 && !error/);
  assert.doesNotMatch(owned.myCases, /setCases\(null\)/);
  assert.match(owned.ticketForm, /warranty_claim_required/);
  assert.match(owned.ticketForm, /support\.hub\.warrantyClaimRequired/);
  for (const section of ['employments', 'opportunities', 'applications', 'managedBusinesses']) {
    assert.match(owned.agentPortal, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(owned.agentPortal, /activeRolesCount = loading\|\|sectionErrors\.employments \? '—'/);
  assert.match(owned.merchantSupport,/restaurantsRead==="error"/);
  assert.match(owned.merchantSupport,/listRead\.scope===currentListScope&&listRead\.state==='ready'/);
  assert.match(owned.merchantSupport,/detailReady=selected&&validCaseId&&detailRead==='ready'/);
  assert.match(owned.merchantSupport,/actionLock\.current\|\|!active\(\)\|\|!detailReady/);
  assert.doesNotMatch(owned.supportCases, /setCases\(\[\]\)/);
});

test('credit and wallet secondary: sections fail named, never false-zero (D-3140)', () => {
  const credit = read('src/pages/food/OxsteedCreditPage.jsx');
  const wallet = read('src/pages/food/WalletPage.jsx');
  const cards = read('src/pages/food/OxsteedCreditCardsPage.jsx');
  const topup = read('src/components/credit/OxsteedCreditTopupPanel.jsx');
  const identity = read('src/components/credit/IdentityVerificationPanel.jsx');
  const restaurantWallets = read('src/pages/food/WalletRestaurantWallets.jsx');
  const reconciliation = read('src/components/credit/LocationReconciliationSection.jsx');
  for (const [name, source] of [['credit', credit], ['wallet', wallet], ['cards', cards], ['topup', topup]]) {
    assert.doesNotMatch(source, /\.catch\(\(\) => (null|\[\])\)/, name);
    assert.match(source, /SectionLoadError/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.error/, name);
  }
  // Credit page: every secondary section settles and warns by name;
  // stale rows stay because failures only mark the section.
  for (const section of ['home', 'partners', 'holds', 'rail', 'statement', 'disputes', 'eligibility', 'consent', 'cards', 'pendingTopups', 'failedTopups', 'attentionTopups', 'accountDetails']) {
    assert.match(credit, new RegExp(`sectionErrors\\.${section}|markSectionError\\('${section}'\\)|'${section}'`), section);
  }
  assert.match(credit, /statementRecord=oxsteedCredit&currency=/);
  assert.doesNotMatch(credit, /openDrawer\('statements'\)/);
  assert.doesNotMatch(credit, /top-ups are non-critical|Held top-ups are non-critical/);
  for (const guard of ['!transactions.length && !sectionErrors.statement',
    'sectionErrors.consent && !consentHistory',
    'sectionErrors.accountDetails ? (',
    'evidenceErrors[dispute.id] ? <SectionLoadError']) {
    assert.ok(credit.includes(guard), guard);
  }
  // Blind money actions block while their state is unknown.
  assert.match(credit, /disabled=\{railStatus\?\.enabled === false \|\| Boolean\(sectionErrors\.rail\)\}/);
  assert.match(credit, /isFromRestaurantDirection && Boolean\(sectionErrors\.eligibility\)/);
  assert.match(credit, /disabled=\{holdSubmitting \|\| Boolean\(sectionErrors\.partners\)\}/);
  // Wallet: failed account never renders zero/active; rail unknown
  // blocks top-up and identity panels; details warn with retry.
  for (const section of ['accounts', 'home', 'account', 'rail', 'details']) {
    assert.match(wallet, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(wallet, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(wallet, /\(loadError \|\| sectionErrors\.account\) && !account/);
  assert.match(wallet, /!sectionErrors\.account && !sectionErrors\.rail && railStatus\?\.enabled === true/);
  assert.match(wallet, /accountRecord\?\.currencyCode === currency/);
  assert.match(wallet, /!account \? \(/);
  // Cards: failed funded-account read never reads as no funded balance.
  assert.match(cards, /fundedAccounts\.length === 0 && !sectionErrors\.accounts/);
  assert.match(cards, /disabled=\{issuing \|\| !form\.currencyCode \|\| sectionErrors\.accounts\}/);
  assert.doesNotMatch(cards, /defaultValue: status/);
  // Top-up panel: saved/business methods and resolved currency named;
  // submit blocks while business methods or currency are unknown.
  for (const section of ['savedMethods', 'paymentMethods', 'currency']) {
    assert.match(topup, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(topup, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.doesNotMatch(topup, /setSavedMethods\(\[\]\)/);
  assert.doesNotMatch(topup, /fall back to the wallet currency/);
  assert.match(topup, /paymentMethods\.length === 0 && !sectionErrors\.paymentMethods/);
  // Identity: unknown tier never renders tier 0 or a blind request.
  assert.match(identity, /loadError && <SectionLoadError compact onRetry=\{load\}/);
  assert.match(identity, /showRequestForm = !loading && !loadError/);
  assert.doesNotMatch(identity, /catch \{\s*setStatus\(null\)/);
  // Restaurant wallets: translated copy only, stale kept.
  assert.doesNotMatch(restaurantWallets, /err\?\.message/);
  assert.doesNotMatch(restaurantWallets, /setWallets\(\[\]\)/);
  assert.match(restaurantWallets, /error && wallets\?\.length/);
  // Reconciliation checklist named; stale summary kept.
  assert.match(reconciliation, /checklistError \? <SectionLoadError compact onRetry=\{load\}/);
  assert.doesNotMatch(reconciliation, /getChecklist\(params\)\.catch\(\(\) => null\)/);
  assert.doesNotMatch(reconciliation, /setSummary\(null\)/);
});

test('careers marketplace: secondary useLoad errors render, never false-empty (D-3141)', () => {
  const ui = read('src/components/careers/ui.jsx');
  // No raw server English from the shared careers error helper.
  assert.doesNotMatch(ui, /response\?\.data\?\.error/);
  const board = read('src/components/careers/HiringPipelineBoard.jsx');
  assert.doesNotMatch(board, /getCareerSettings\(businessId\)\.catch/);
  assert.match(board, /settings\.error \? <SectionLoadError compact onRetry=\{settings\.reload\}/);
  assert.match(board, /deepLinkError \? <SectionLoadError/);
  assert.match(board, /tab === 'paid' && !settings\.error/);
  const files = {
    alerts: 'src/components/careers/marketplace/AlertsTab.jsx',
    settingsTab: 'src/components/careers/marketplace/CareerSettingsTab.jsx',
    company: 'src/components/careers/marketplace/CompanyPagePanel.jsx',
    extras: 'src/components/careers/marketplace/EmployerApplicationExtras.jsx',
    candidate: 'src/components/careers/marketplace/CandidateInterviews.jsx',
    inbox: 'src/components/careers/marketplace/TeamInboxPanel.jsx',
    thread: 'src/components/careers/marketplace/MessageThread.jsx',
    sourcing: 'src/components/careers/marketplace/SourcingPanel.jsx',
    screeners: 'src/components/careers/marketplace/ScreenersEditor.jsx',
    applications: 'src/components/careers/worker/ApplicationsTab.jsx',
    privacy: 'src/components/careers/worker/PrivacyTab.jsx',
  };
  for (const [name, path] of Object.entries(files)) {
    const source = read(path);
    assert.doesNotMatch(source, /\.catch\(\(\) => (null|\[\]|\(\{ slots)/, name);
  }
  const settingsTab = read(files.settingsTab);
  assert.match(settingsTab, /defaults\.error/);
  assert.match(settingsTab, /referrals\.error/);
  assert.match(settingsTab, /disabled=\{defaults\.loading \|\| !defaults\.data \|\| Boolean\(defaults\.error\)\}/);
  const company = read(files.company);
  assert.match(company, /reviews\.error/);
  assert.match(company, /questions\.error/);
  assert.match(company, /!reviews\.error \? <Empty>|reviews\.data && !reviews\.data\.reviews\.length && !reviews\.error/);
  const extras = read(files.extras);
  for (const section of ['suggestions', 'notes', 'proposals']) {
    assert.match(extras, new RegExp(`${section}\\.error`), section);
  }
  assert.match(extras, /disabled=\{!groups\.length \|\| Boolean\(suggestions\.error\)\}/);
  assert.match(extras, /!active\.length && !openProposal && !proposals\.error/);
  const sourcing = read(files.sourcing);
  for (const section of ['lists', 'members', 'alerts']) {
    assert.match(sourcing, new RegExp(`${section}\\.error`), section);
  }
  const screeners = read(files.screeners);
  // Blind screener save would replace questions with an empty list.
  assert.match(screeners, /data\.error && !data\.data/);
  assert.match(screeners, /disabled=\{Boolean\(data\.error\)\}/);
  const applications = read(files.applications);
  assert.match(applications, /status\.error/);
  assert.match(applications, /tracker\.error/);
  const privacy = read(files.privacy);
  assert.match(privacy, /profile\.error/);
  assert.match(privacy, /profile\.loading \? <Loading \/> : profile\.data && !profile\.error \? <Empty>\{t\('careers\.privacy\.noDisputes'\)\}/);
  const jobs = read('src/components/careers/JobsForYouStrip.jsx');
  const banner = read('src/components/careers/WorkProfileBanner.jsx');
  const counts = read('src/components/careers/useDepartmentCounts.js');
  const careersPage = read('src/pages/CareersPage.jsx');
  for (const [name, source] of [['jobs', jobs], ['banner', banner], ['counts', counts]]) {
    assert.match(source, /loadError|setError\(true\)/, name);
  }
  assert.doesNotMatch(jobs, /setState\(\{ rows: \[\], needsPostal: false \}\); \}\)/);
  assert.doesNotMatch(counts, /setCounts\(\{\}\)/);
  assert.match(careersPage, /countsError && counts\[d\] == null \? '—'/);
  assert.match(careersPage, /countsError \? <SectionLoadError compact onRetry=\{retryCounts\}/);
});

test('messaging secondary: panels fail named, stale kept, no raw English (D-3142)', () => {
  const owned = [
    'ConversationComposer.jsx', 'ConversationContactDrawer.jsx', 'ConversationListSearch.jsx',
    'ConversationSearch.jsx', 'ConversationThread.jsx', 'MessageContextPanel.jsx',
    'SharedFilesPanel.jsx', 'ThreadGallery.jsx', 'MessagesStarredList.jsx', 'MessageStarView.jsx',
    'JobChecklistCard.jsx', 'MessageTemplates.jsx', 'QuoteHistoryPanel.jsx',
    'NotificationSettingsPanel.jsx', 'MessageSettingsPanel.jsx', 'MsgBlockForm.jsx',
    'MsgTrustPanel.jsx', 'ReportMessageModal.jsx', 'GuestInquiryPanel.jsx',
  ];
  for (const file of owned) {
    const source = read(`src/components/messaging/${file}`);
    assert.doesNotMatch(source, /response\?\.data\?\.error/, file);
  }
  const money = read('src/components/messaging/useMoneyContext.js');
  assert.doesNotMatch(money, /response\?\.data\?\.error/);
  assert.match(money, /wrong-context/);
  const composer = read('src/components/messaging/ConversationComposer.jsx');
  assert.match(composer, /scheduledError \? <SectionLoadError compact onRetry=\{loadScheduled\}/);
  assert.match(composer, /membersError \? <SectionLoadError compact onRetry=\{loadMembers\}/);
  assert.doesNotMatch(composer, /setScheduled\(\[\]\);\s*\}\s*\n  \}, \[conversationId\]\);/);
  const drawer = read('src/components/messaging/ConversationContactDrawer.jsx');
  assert.match(drawer, /trustError \? <SectionLoadError/);
  assert.match(drawer, /disabled=\{trustError && !trust\}/);
  assert.doesNotMatch(drawer, /trust actions degrade silently|keep the last known block state/);
  const listSearch = read('src/components/messaging/ConversationListSearch.jsx');
  assert.match(listSearch, /savedSearchesError \? <SectionLoadError/);
  assert.doesNotMatch(listSearch, /saved searches are optional/);
  assert.doesNotMatch(listSearch, /notify\(\{ active: true, conversationIds: \[\], total: 0 \}\)/);
  const thread = read('src/components/messaging/ConversationThread.jsx');
  for (const section of ['trust', 'translatePrefs', 'replyStats', 'blocked']) {
    assert.match(thread, new RegExp(`markSectionError\\('${section}'\\)`), section);
  }
  assert.match(thread, /disabled: Boolean\(sectionErrors\.blocked\)/);
  assert.doesNotMatch(thread, /Trust features degrade silently|menu keeps offering Block/);
  const context = read('src/components/messaging/MessageContextPanel.jsx');
  assert.match(context, /filesError \? <SectionLoadError/);
  assert.match(context, /replyStatsError \? <SectionLoadError/);
  assert.doesNotMatch(context, /setFiles\(\[\]\)/);
  const shared = read('src/components/messaging/SharedFilesPanel.jsx');
  assert.doesNotMatch(shared, /setItems\(\[\]\)/);
  assert.match(shared, /loadError && !items\.length \? '—'/);
  const gallery = read('src/components/messaging/ThreadGallery.jsx');
  assert.match(gallery, /loadError \? <SectionLoadError compact onRetry/);
  assert.match(gallery, /loadError && !item\.count \? '—'/);
  const checklist = read('src/components/messaging/JobChecklistCard.jsx');
  assert.match(checklist, /loadError \? <SectionLoadError compact onRetry=\{load\}/);
  assert.match(checklist, /items\.length === 0 && !loadError/);
  const templates = read('src/components/messaging/MessageTemplates.jsx');
  assert.match(templates, /loadError \? <SectionLoadError compact onRetry=\{load\}/);
  assert.match(templates, /!loadError && templates\.length === 0/);
  const notify = read('src/components/messaging/NotificationSettingsPanel.jsx');
  assert.match(notify, /loadError \|\| saveError \? <SectionLoadError compact onRetry=\{\(\) => \{ setLoaded\(false\); setRetry/);
  assert.match(notify, /loadError && isConversation \? null/);
  assert.match(notify, /disabled=\{loadError \|\| saving \|\| saveError\}/);
  assert.match(notify, /if \(pending\.current \|\| loadError \|\| saveError \|\| !loaded\) return/);
  assert.match(notify, /const \{ data \} = await api\.put\(path, body, requestOptions\)/);
  assert.match(notify, /rollback\?\.\(\);\s*setSaveError\(true\)/);
  const settings = read('src/components/messaging/MessageSettingsPanel.jsx');
  assert.match(settings, /if \(preference\.error\) return[\s\S]*?<SectionLoadError compact onRetry=\{preference\.retry\}/);
  assert.match(settings, /<PreferenceStatus preference=\{translation\}/);
  assert.match(settings, /<PreferenceStatus preference=\{notification\}/);
  assert.match(settings, /disabled=\{!translate \|\| translation\.saving \|\| translation\.error\}/);
  assert.match(settings, /displayPrefsError \|\| displayError \? <SectionLoadError compact onRetry=/);
  assert.match(settings, /if \(!active\.current\) return;\s*const confirmed = parse\(data\)/);
  assert.match(settings, /if \(active\.current\) setError\(true\)/);
  assert.doesNotMatch(settings, /setValue\(patch\)/);
  const prefs = read('src/components/messaging/useMessageDisplayPrefs.js');
  assert.match(prefs, /if \(!confirmed\.current \|\| pending\.current\) return false/);
  assert.match(prefs, /const next = confirmedPrefs\(data\)/);
  assert.match(prefs, /if \(active\.current\) setLoadError\(true\)/);
  assert.doesNotMatch(prefs, /defaults apply/);
});

test('admin secondary reads: notices, operations, warehouse, credit stations, lender, skills, sector, refunds fail named (D-3130..D-3133)', () => {
  const owned = {
    notices: read('src/admin/components/AdminOperationalNotices.jsx'),
    operations: read('src/admin/pages/OperationsOverview.jsx'),
    warehouse: read('src/admin/pages/logistics/WarehouseOpsDashboard.jsx'),
    creditAdmin: read('src/admin/pages/CreditCashbackStationsAdmin.jsx'),
    lender: read('src/admin/pages/LenderOversight.jsx'),
    skills: read('src/admin/pages/SkillsManager.jsx'),
    sector: read('src/admin/components/accessControl/SectorDetail.jsx'),
    refunds: read('src/admin/pages/logistics/RefundsAdmin.jsx'),
  };
  for (const [name, source] of Object.entries(owned)) {
    assert.match(source, /SectionLoadError/, name);
    // Deleted failure class: silent secondary catches and raw server
    // English reaching the user on owned admin surfaces.
    assert.doesNotMatch(source, /\.catch\(\(\) => \{\}\)/, name);
    assert.doesNotMatch(source, /\.catch\(\(\) => (null|\[\])\)/, name);
    assert.doesNotMatch(source, /catch \{ \/\*/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.error/, name);
    assert.doesNotMatch(source, /response\?\.data\?\.message/, name);
  }
  // D-3130 shell/overview: notices and ack named, heartbeats and
  // warehouse counts settle alone, unknown totals never capped lengths.
  assert.match(owned.notices, /markSectionError\('notices'\)/);
  assert.match(owned.notices, /markSectionError\('ack'\)/);
  assert.match(owned.notices, /onRetry=\{loadNotices\}/);
  assert.match(owned.operations, /heartbeats: true/);
  assert.match(owned.operations, /heartbeats\.length === 0 && !heartbeatsError/);
  assert.match(owned.operations, /onRetryHeartbeats=\{loadHeartbeats\}/);
  assert.match(owned.warehouse, /const counts=useFulfillmentRead\(scope,loadCounts\)/);
  assert.match(owned.warehouse, /<ReadState read=\{counts\}>/);
  assert.match(owned.warehouse, /actualCount\(counts.data\?\.totalWarehouses\)/);
  assert.match(owned.warehouse, /if\(total===null\)throw Error\('Unknown allocation count'\)/);
  assert.match(owned.warehouse, /SectionLoadError compact onRetry=\{read.refresh\}/);
  assert.match(read('src/admin/pages/logistics/FulfillmentAdminShared.jsx'), /read.status!=='ready'\)return <SectionLoadError onRetry=\{read.refresh\}/);
  assert.doesNotMatch(owned.warehouse, /totalOrLength/);
  // D-3131 credit stations admin: liquidity, mystery, retail payables
  // named; kill switch and station actions block while unknown.
  for (const section of ['liquidity', 'mystery', 'retailPayables', 'primary']) {
    assert.match(owned.creditAdmin, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(owned.creditAdmin, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(owned.creditAdmin, /disabled=\{running \|\| !sectionReady\.report \|\| sectionErrors\.report \|\| typeof report\?\.config\?\.enabled!==\x27boolean\x27\}/);
  assert.match(owned.creditAdmin, /disabled=\{running\|\|!sectionReady\.mystery\|\|sectionErrors\.mystery\|\|!outcomeReady\}/);
  // D-3132 lender oversight: directory, audit, sweep named; empty and
  // all-clear copy suppresses on error; stale snapshot stays.
  for (const section of ['lenders', 'audit', 'sweep', 'primary']) {
    assert.match(owned.lender, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(owned.lender, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(owned.lender, /shownLenders\.length === 0 && !sectionErrors\.lenders/);
  assert.match(owned.lender, /audit\.length === 0 && !sectionErrors\.audit/);
  assert.match(owned.lender, /sweepFailures\.length === 0 && !sectionErrors\.sweep/);
  assert.match(owned.lender, /error && !snapshot/);
  // D-3133 skills, sector, refunds: categories, detail/invites, and
  // refund detail/decisions named; blind actions block while unknown.
  assert.match(owned.skills, /categoriesError/);
  assert.match(owned.skills, /onRetry=\{fetchCategories\}/);
  assert.doesNotMatch(owned.skills, /\/\* silent \*\//);
  for (const section of ['detail', 'invites']) {
    assert.match(owned.sector, new RegExp(`markSectionError\\('${section}'\\)`), section);
    assert.match(owned.sector, new RegExp(`sectionErrors\\.${section}`), section);
  }
  assert.match(owned.sector, /if \(sectionErrors\.detail\) return;/);
  assert.match(owned.sector, /!sectionErrors\.invites \? <p/);
  assert.match(owned.refunds, /detail:\s*true/);
  assert.match(owned.refunds, /decisions:\s*true/);
  assert.match(owned.refunds, /disabled=\{busy \|\| !currentReady\}/);
  assert.match(owned.refunds, /!detailLoading&&!decisionsLoading&&!sectionErrors\.detail&&!sectionErrors\.decisions/);
  assert.match(owned.refunds, /generation!==decisionGeneration\.current/);
  assert.doesNotMatch(owned.refunds, /keep the row snapshot/);
});

test('remaining silent reads: access, bookings, restaurant credit, invest, disputes fail named (D-3196)', () => {
  const access = read('src/admin/pages/AccessControl.jsx');
  assert.match(access, /loadError \? <div className="mt-6"><SectionLoadError onRetry=\{load\}/);
  const participant = read('src/components/booking/BookingParticipantView.jsx');
  assert.match(participant, /errors\.push\('sponsorCharges'\)/);
  assert.match(participant, /errors\.push\('sponsorReceipt'\)/);
  const myBookings = read('src/pages/MyBookingsPage.tsx');
  assert.doesNotMatch(myBookings, /\.catch\(\(\) => \[\]\)/);
  assert.match(myBookings, /Promise\.allSettled/);
  const restaurantCredit = read('src/pages/food/RestaurantCreditPage.jsx');
  assert.doesNotMatch(restaurantCredit, /\.catch\(\(\) => null\)/);
  const invest = read('src/pages/invest/InvestEntityRaisePage.jsx');
  assert.doesNotMatch(invest, /listManagedBusinesses\(\)\.catch/);
  const disputes = read('src/components/RentalDisputesPanel.tsx');
  assert.match(disputes, /SectionLoadError compact onRetry=\{load\}/);
  assert.doesNotMatch(disputes, /panel stays empty/);
});
