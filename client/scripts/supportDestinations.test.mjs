// Support destination contract gate (One Case, Phase 2). Live class:
// Chat blank, My tickets opened the escalation form with no list,
// /support meant the hub in one place and the escalation page in
// another, and the workspace-links banner claimed a retry that was
// never scheduled. There is now one door and one list: the hub for a
// new case, My Cases for follow-up, and every ticket-era door
// (chat, escalation, report, my-tickets) survives only as a redirect
// into one of those two.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SUPPORT_DESTINATIONS, supportCasePath, supportTicketPath } from '../src/shared/supportDestinations.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => readFile(join(root, rel), 'utf8');
const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const LIST_KEYS = [
  'casesLoading', 'casesEmpty', 'casesError', 'retry',
  'newCase', 'caseNumber', 'statusOpen', 'statusReopened',
  'statusInProgress', 'statusWaitingReply', 'statusResolved', 'statusClosed',
];

test('destinations are the door and the case list, and case paths encode the id', () => {
  assert.deepEqual(SUPPORT_DESTINATIONS, {
    hub: '/support',
    myCases: '/support/cases',
  });
  assert.equal(new Set(Object.values(SUPPORT_DESTINATIONS)).size, 2);
  assert.equal(supportCasePath('a/b'), '/support/cases/a%2Fb');
  // The ticket-era alias lands on the same case surface.
  assert.equal(supportTicketPath('a/b'), '/support/cases/a%2Fb');
});

test('every destination is a real route and the ticket-era doors redirect', async () => {
  const app = await src('src/App.jsx');
  for (const path of Object.values(SUPPORT_DESTINATIONS)) {
    assert.match(app, new RegExp(`path="${path.replace(/\//g, '\\/')}"`), `${path} route`);
  }
  assert.match(app, /path="\/support\/cases"\s+element=\{<Guarded><ProtectedRoute>/);
  assert.match(app, /path="\/support\/chat"\s+element=\{<LegacySupportDoorRedirect/);
  assert.match(app, /path="\/support\/escalation"\s+element=\{<LegacySupportDoorRedirect area="general"/);
  assert.match(app, /path="\/support\/report"\s+element=\{<LegacySupportDoorRedirect area="safety"/);
  assert.match(app, /path="\/support\/my-tickets" element=\{<Navigate to="\/support\/cases" replace \/>\}/);
});

test('my cases is a list with loading, empty, and error truth', async () => {
  const page = await src('src/pages/SupportMyCasesPage.jsx');
  assert.match(page, /api\.get\('\/support\/my-cases'\)/);
  assert.match(page, /support\.hub\.casesLoading/);
  assert.match(page, /support\.hub\.casesEmpty/);
  assert.match(page, /support\.hub\.casesError/);
  assert.match(page, /role="alert"/);
  assert.match(page, /onClick=\{load\}/);
  assert.match(page, /to=\{supportCasePath\(supportCase\.id\)\}/);
  // Error is not empty: the empty state requires a loaded array.
  assert.match(page, /status==='ready' && cases\.length === 0 /);
  assert.match(page, /ox-account-action--primary/);
  assert.match(page,/useSupportRead\(scope,read,Boolean\(user\?\.id\)\)/);
  assert.doesNotMatch(page, /bg-white|bg-black|text-black/);
});

test('canonical /support is the hub in media, dashboard, and notifications', async () => {
  const modal = await src('src/pages/media/MediaLinkModal.jsx');
  assert.match(modal, /'\/support': lazy\(\(\) => import\('\.\.\/SupportHubPage'\)\)/);
  assert.doesNotMatch(modal, /'\/support': lazy\(\(\) => import\('\.\.\/SupportEscalationPage'\)\)/);
  const quick = await src('src/components/DashboardQuickLinks.jsx');
  assert.match(quick, /link\('\/support', 'nav\.support'/);
  assert.doesNotMatch(quick, /link\('\/support\/escalation', 'nav\.support'/);
  const destinations = await src('src/shared/notificationDestinations.js');
  assert.doesNotMatch(destinations, /'\/support\/my-tickets': '\/support\/escalation'/);
});

test('workspace banner copy matches the projection state and retry is real', async () => {
  const navbar = await src('src/components/Navbar.jsx');
  assert.match(navbar, /workspaceLinksLoading/);
  assert.match(navbar, /workspaceLinksUnavailableNoRetry/);
  assert.match(navbar, /workspaceLinksUnavailable'/);
  const hook = await src('src/hooks/useAccessProjection.js');
  assert.match(hook, /temporaryFailure[\s\S]*?setTimeout\(\(\) => load\(record, \{ force: true \}\), 15_000\)/);
  for (const code of LOCALES) {
    const common = JSON.parse(await src(`src/i18n/locales/${code}/common.json`));
    const home = common.progressiveAccess.home;
    for (const key of ['workspaceLinksLoading', 'workspaceLinksUnavailable', 'workspaceLinksUnavailableNoRetry']) {
      assert.ok(home[key] && home[key].length > 2, `${code} ${key}`);
      assert.doesNotMatch(home[key], /—/, `${code} ${key} em dash`);
    }
  }
});

test('case list copy exists in five locales with no em dashes', async () => {
  for (const code of LOCALES) {
    const hub = JSON.parse(await src(`src/locales/${code}.json`)).support.hub;
    for (const key of LIST_KEYS) {
      assert.ok(hub[key] && hub[key].length > 1, `${code} ${key}`);
      assert.doesNotMatch(hub[key], /—/, `${code} ${key} em dash`);
    }
  }
});
