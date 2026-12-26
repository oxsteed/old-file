'use strict';

/**
 * Notification destination contract gate (D-2740..D-2748, 2026-12-22).
 *
 * Live bug class: "Support ticket SLA breached Ticket #1001" in the
 * consumer bell navigated client-side to /admin/support, which is a
 * separate document (admin.html/AdminApp) with no route in the
 * consumer SPA, so it 404'd and the unread badge stayed lit. Direct
 * admin load then showed an empty inbox, duplicate-looking SLA
 * alerts, duplicated Activity bodies, and raw support-agent keys.
 *
 * This suite is the regression gate: every destination literal the
 * server emits for a notification/recommendation must resolve to a
 * real consumer route or a real admin route (manifest AND server
 * document allowlist), every click surface must open through the
 * shared contract, and mark-read/unread behavior is pinned.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const {
  classifyNotificationDestination,
  notificationDestination,
  openNotificationDestination,
} = require('../validation/notificationDestinations');
const { presentNotification } = require('../utils/notificationPresentation');
const notifCtrl = require('../controllers/notificationController');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const codeOnly = (src) => src.replace(/\/\/.*$/gm, '');

function walk(dir, exts, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '__tests__') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

const appRoutes = [...read('client/src/App.jsx').matchAll(/path="([^"]+)"/g)]
  .map((m) => m[1]).filter((r) => r !== '*');
const manifestRoutes = [...read('client/src/admin/adminRouteManifest.js')
  .matchAll(/defineRoute\('([^']+)'/g)].map((m) => m[1])
  .filter((r) => r === '/admin' || r.startsWith('/admin/'));
const { ADMIN_SPA_ROUTES } = require('../utils/adminSpaRoutes');

function matchesRoute(url, routes) {
  const pathname = url.split('?')[0].split('#')[0];
  const segs = pathname.split('/').filter(Boolean);
  return routes.some((route) => {
    const rsegs = route.split('/').filter(Boolean);
    return rsegs.length === segs.length
      && rsegs.every((rs, i) => rs.startsWith(':') || rs === '*' || segs[i] === ':p' || rs === segs[i]);
  });
}

// Every destination form the server emits: action_url/actionUrl
// literals and templates, string-concat prefixes, *_URL constants,
// support-staff defaults, and recommendation rec() positional paths.
function emittedDestinations() {
  const found = new Map();
  const add = (value, file) => {
    if (!value || !value.startsWith('/')) return;
    const normalized = value.replace(/\$\{[^}]*\}/g, ':p');
    if (!found.has(normalized)) found.set(normalized, new Set());
    found.get(normalized).add(path.relative(ROOT, file));
  };
  for (const file of walk(path.join(ROOT, 'server'), ['.js'])) {
    const src = codeOnly(fs.readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/(?:action_url|actionUrl)\s*[:=]\s*(?:`([^`]*)`|'([^']*)'|"([^"]*)")/g)) {
      add(m[1] ?? m[2] ?? m[3], file);
    }
    for (const m of src.matchAll(/\b[A-Z][A-Z0-9_]*_URL\s*=\s*(?:`([^`]*)`|'([^']*)')/g)) {
      add(m[1] ?? m[2], file);
    }
  }
  const recSrc = codeOnly(read('server/controllers/recommendationController.js'));
  for (const m of recSrc.matchAll(/recs\.push\(rec\(([\s\S]*?)\)\);/g)) {
    for (const lit of m[1].matchAll(/`(\/[^`]*)`|'(\/[^']*)'/g)) add(lit[1] ?? lit[2], 'recommendationController.js');
  }
  return found;
}

describe('destination classification (D-2740/D-2741)', () => {
  test('admin destinations are document navigations, consumer are SPA', () => {
    expect(classifyNotificationDestination('/admin/support'))
      .toEqual({ kind: 'admin', path: '/admin/support' });
    expect(classifyNotificationDestination('/admin/support/tickets/42'))
      .toEqual({ kind: 'admin', path: '/admin/support/tickets/42' });
    expect(classifyNotificationDestination('/my-bookings'))
      .toEqual({ kind: 'consumer', path: '/my-bookings' });
  });

  test('absolute OxSteed URLs reduce to in-app paths; external is refused', () => {
    expect(classifyNotificationDestination('https://oxsteed.com/food/track/abc'))
      .toEqual({ kind: 'consumer', path: '/food/track/abc' });
    expect(classifyNotificationDestination('https://app.oxsteed.com/admin/support'))
      .toEqual({ kind: 'admin', path: '/admin/support' });
    expect(classifyNotificationDestination('https://evil.example/admin/support')).toBeNull();
    expect(classifyNotificationDestination('//evil.example/x')).toBeNull();
    expect(classifyNotificationDestination('javascript:alert(1)')).toBeNull();
    expect(classifyNotificationDestination('/api/admin/support/tickets')).toBeNull();
    expect(classifyNotificationDestination('/admin\\support')).toBeNull();
    expect(classifyNotificationDestination(null)).toBeNull();
  });

  test('dead legacy destinations rewrite to living routes', () => {
    expect(classifyNotificationDestination('/admin/careers').path).toBe('/admin/super/careers');
    expect(classifyNotificationDestination('/become-helper').path).toBe('/join?mode=helper');
    // D-2947: /support/my-tickets is the living ticket list, never rewritten to the escalation form.
    expect(classifyNotificationDestination('/support/my-tickets').path).toBe('/support/my-tickets');
    expect(classifyNotificationDestination('/admin/reviews/reports/9').path).toBe('/admin/moderation');
  });

  test('open uses assign for admin and navigate for consumer', () => {
    const navigate = jest.fn();
    const assign = jest.fn();
    openNotificationDestination('/admin/support/tickets/7', { navigate, assign });
    expect(assign).toHaveBeenCalledWith('/admin/support/tickets/7');
    expect(navigate).not.toHaveBeenCalled();
    openNotificationDestination('/activity', { navigate, assign });
    expect(navigate).toHaveBeenCalledWith('/activity');
    expect(openNotificationDestination('https://evil.example/', { navigate, assign })).toBeNull();
  });

  test('notificationDestination reads column then data bag', () => {
    expect(notificationDestination({ data: { action_url: '/admin/orders' } }).kind).toBe('admin');
    expect(notificationDestination({ action_url: '/wallet', data: { action_url: '/admin/orders' } }).path)
      .toBe('/wallet');
  });

  test('shared CJS copy is not stale', () => {
    const { generate } = require('../scripts/generate-shared-cjs.cjs');
    expect(generate({ check: true })).toBe(false);
  });
});

describe('every emitted destination resolves (gate)', () => {
  const emitted = emittedDestinations();

  test('audit found the destination surface', () => {
    expect(emitted.size).toBeGreaterThan(80);
    expect([...emitted.keys()]).toContain('/admin/support/tickets/:p');
  });

  test('no emitted destination is dead', () => {
    const dead = [];
    for (const [dest, files] of emitted) {
      const sample = dest.replace(/:p/g, '42');
      const classified = classifyNotificationDestination(sample);
      if (!classified) { dead.push(`${dest} (unclassifiable) <- ${[...files][0]}`); continue; }
      const ok = classified.kind === 'admin'
        ? matchesRoute(classified.path, manifestRoutes) && matchesRoute(classified.path, ADMIN_SPA_ROUTES)
        : matchesRoute(classified.path, appRoutes);
      if (!ok) dead.push(`${dest} -> ${classified.path} (${classified.kind}) <- ${[...files][0]}`);
    }
    expect(dead).toEqual([]);
  });

  test('SLA breach opens the case in the staff workspace, not the inbox list', () => {
    expect(codeOnly(read('server/jobs/supportCaseSlaJob.js')))
      .toContain("action_url: '/admin/support/chat'");
  });
});

describe('click surfaces use the shared contract', () => {
  test('bell, activity, and media open through openNotificationDestination', () => {
    for (const rel of [
      'client/src/components/NotificationBellPanel.jsx',
      'client/src/pages/ActivityPage.jsx',
      'client/src/pages/media/MediaNotificationsPage.jsx',
    ]) {
      expect(read(rel)).toContain('openNotificationDestination');
    }
    expect(read('client/src/components/NotificationBellPanel.jsx'))
      .not.toContain('navigate(target)');
    expect(read('client/src/pages/media/MediaNotificationsPage.jsx'))
      .not.toContain('navigate(notification.action_url)');
  });

  test('mark-read is awaited before opening and failure is honest', () => {
    const bell = read('client/src/components/NotificationBellPanel.jsx');
    expect(bell).toContain('markAsReadOrThrow');
    expect(bell).toContain("t('notificationPanel.markReadFailed')");
    const activity = read('client/src/pages/ActivityPage.jsx');
    expect(activity).toContain('const marked = await onMarkRead?.(event);');
    // D-2745: subtitle is the body; detail must not fall back to it.
    expect(activity).not.toContain('event.detail || event.subtitle');
  });

  test('unread store cannot be resurrected by a stale refresh', () => {
    const hook = read('client/src/hooks/useNotifications.js');
    expect(hook).toContain('epoch');
    expect(hook).toContain('data?.unread_count');
  });
});

describe('wrong-person presentation (D-2742)', () => {
  const row = { id: 1, action_url: '/admin/support/tickets/7' };
  test('admin destination withheld from non-admin readers', () => {
    expect(presentNotification(row, { role: 'customer' }).action_url).toBeNull();
    expect(presentNotification(row, { role: 'admin' }).action_url).toBe('/admin/support/tickets/7');
    expect(presentNotification(row, { role: 'super_admin' }).destination_kind).toBe('admin');
  });
  test('super-only destination withheld from plain admins', () => {
    const superRow = { id: 2, action_url: '/admin/super/franchises' };
    expect(presentNotification(superRow, { role: 'admin' }).action_url).toBeNull();
    expect(presentNotification(superRow, { role: 'super_admin' }).action_url)
      .toBe('/admin/super/franchises');
  });
  test('stored absolute and legacy destinations are repaired at read', () => {
    expect(presentNotification({ action_url: 'https://oxsteed.com/food/track/x' }, { role: 'customer' }).action_url)
      .toBe('/food/track/x');
    expect(presentNotification({ action_url: '/admin/careers' }, { role: 'super_admin' }).action_url)
      .toBe('/admin/super/careers');
  });
});

describe('mark-read and unread truth (D-2743)', () => {
  function buildApp(role = 'super_admin') {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: 'user-1', role }; next(); });
    app.get('/api/notifications', notifCtrl.getNotifications);
    app.put('/api/notifications/:id/read', (req, res, next) => {
      req.body = { ids: [req.params.id] };
      return notifCtrl.markRead(req, res, next);
    });
    app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ error: err.message }));
    return app;
  }
  beforeEach(() => resetMocks());

  test('mark-read returns marked count and authoritative unread', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ count: '5' }] });
    const res = await request(buildApp()).put('/api/notifications/55/read');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ marked: 1, unread_count: 5 });
    expect(mockQuery.mock.calls[0][0]).toContain('user_id = $1');
  });

  test('wrong-person id marks zero and changes no count', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ count: '6' }] });
    const res = await request(buildApp()).put('/api/notifications/55/read');
    expect(res.body).toEqual({ marked: 0, unread_count: 6 });
  });

  test('malformed id is a 400, not a cast 500', async () => {
    const res = await request(buildApp()).put('/api/notifications/abc/read');
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('list repairs destinations and paginates on total, not unread', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 1, action_url: '/admin/support', is_read: false }] })
      .mockResolvedValueOnce({ rows: [{ unread_count: '6', total_count: '40' }] });
    const res = await request(buildApp()).get('/api/notifications?limit=1');
    expect(res.body.notifications[0].action_url).toBe('/admin/support');
    expect(res.body.notifications[0].destination_kind).toBe('admin');
    expect(res.body.unread_count).toBe(6);
    expect(res.body.has_more).toBe(true);
  });
});

describe('support class regressions (D-2746..D-2748)', () => {
  test('inbox cases survive a secondary read failure', () => {
    // One Case (Phase 4): the ticket inbox page is deleted; the agent
    // workspace is the queue. Its secondary reads settle independently
    // (D-3152) so one failure never blanks the case list.
    const page = read('client/src/components/support/SupportConversationWorkspace.jsx');
    expect(page).toContain('Promise.allSettled');
    expect(page).toContain('markSectionError');
  });

  test('stats are region-scoped like the list and report resolved_today', () => {
    const ctrl = read('server/controllers/supportController.js');
    expect(ctrl).toContain('resolved_today');
    expect(read('server/routes/admin.js')).toMatch(/support\/stats'.*loadAssignedRegions/);
  });

  test('ticket and conversation SLA alerts are distinct types and rounds', () => {
    expect(read('server/services/supportSlaMonitor.js')).toContain('support_conversation_sla_breach');
    expect(read('server/jobs/supportCaseSlaJob.js')).toContain("reescalation ? 're' : 'first'");
    expect(read('server/utils/notificationTypeCatalog.js')).toContain('support_conversation_sla_breach');
  });

  test('support i18n keys exist in five locales, Arabic plurals complete', () => {
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${locale}.json`));
      expect(catalog.notificationPanel.markReadFailed).toBeTruthy();
      expect(catalog.adminSupportOnboarding.timezoneUtc).toBeTruthy();
      expect(catalog.support.workspace.customerHistory).toBeTruthy();
      expect(catalog.support.workspace.followUpCreated).toBeTruthy();
    }
    const ar = JSON.parse(read('client/src/locales/ar.json'));
    for (const suffix of ['_zero', '_one', '_two', '_few', '_many', '_other']) {
      expect(ar.adminSupportAgentDashboard[`activeChats${suffix}`]).toBeTruthy();
    }
    expect(read('client/scripts/verify-i18n.mjs')).toContain('SupportAgentDashboard.jsx');
  });
});
