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
