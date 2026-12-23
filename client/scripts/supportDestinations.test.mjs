// Support destination contract gate (D-2947..D-2950). Live class:
// Chat blank, My tickets opened the escalation form with no list,
// /support meant the hub in one place and the escalation page in
// another, and the workspace-links banner claimed a retry that was
// never scheduled. Each button now has one exact completable
// destination and generic support entry is always the hub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SUPPORT_DESTINATIONS, supportTicketPath } from '../src/shared/supportDestinations.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => readFile(join(root, rel), 'utf8');
const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const LIST_KEYS = [
  'ticketsLoading', 'ticketsEmpty', 'ticketsError', 'retry',
  'newTicket', 'ticketNumber', 'statusOpen', 'statusAssigned',
  'statusInProgress', 'statusWaitingUser', 'statusResolved', 'statusClosed',
];

test('destinations are distinct and ticket paths encode the id', () => {
  assert.deepEqual(SUPPORT_DESTINATIONS, {
    hub: '/support',
    chat: '/support/chat',
    myTickets: '/support/my-tickets',
    escalation: '/support/escalation',
  });
  assert.equal(new Set(Object.values(SUPPORT_DESTINATIONS)).size, 4);
  assert.equal(supportTicketPath('a/b'), '/support/my-tickets/a%2Fb');
});

test('every destination is a real route and hub buttons are exact', async () => {
  const app = await src('src/App.jsx');
  for (const path of Object.values(SUPPORT_DESTINATIONS)) {
    assert.match(app, new RegExp(`path="${path.replace(/\//g, '\\/')}"`), `${path} route`);
  }
  assert.match(app, /path="\/support\/my-tickets" element=\{<Guarded><ProtectedRoute>/);
  const hub = await src('src/pages/SupportHubPage.jsx');
  assert.match(hub, /to=\{SUPPORT_DESTINATIONS\.chat\}[^>]*>\{t\('support\.hub\.chat'\)\}/);
  assert.match(hub, /to=\{SUPPORT_DESTINATIONS\.myTickets\}[^>]*>\{t\('support\.hub\.myTickets'\)\}/);
  assert.match(hub, /to=\{SUPPORT_DESTINATIONS\.escalation\}[^>]*>\{t\('support\.hub\.escalation'\)\}/);
});

test('my tickets is a list with loading, empty, and error truth', async () => {
  const page = await src('src/pages/SupportMyTicketsPage.jsx');
  assert.match(page, /api\.get\('\/support\/my-tickets'\)/);
  assert.match(page, /support\.hub\.ticketsLoading/);
  assert.match(page, /support\.hub\.ticketsEmpty/);
  assert.match(page, /support\.hub\.ticketsError/);
  assert.match(page, /role="alert"/);
  assert.match(page, /onClick=\{load\}/);
  assert.match(page, /to=\{supportTicketPath\(ticket\.id\)\}/);
  // Error is not empty: the empty state requires a loaded array.
  assert.match(page, /tickets !== null && tickets\.length === 0/);
  assert.ok((page.match(/min-h-\[44px\]/g) || []).length >= 4);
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

test('ticket list copy exists in five locales with no em dashes', async () => {
  for (const code of LOCALES) {
    const hub = JSON.parse(await src(`src/locales/${code}.json`)).support.hub;
    for (const key of LIST_KEYS) {
      assert.ok(hub[key] && hub[key].length > 1, `${code} ${key}`);
      assert.doesNotMatch(hub[key], /—/, `${code} ${key} em dash`);
    }
  }
});
