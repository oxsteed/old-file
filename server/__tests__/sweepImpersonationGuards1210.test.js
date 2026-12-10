'use strict';

/**
 * SWEEP-3/4/5/7/8/9 (2026-12-10 audit auto-fix loop): rejectImpersonated
 * coverage on the audit-request, msgTrust, messageNotify, queue-closure,
 * media-admin, and bookings mutation routes.
 *
 * These tests walk the Express router stacks and assert the guard
 * middleware is mounted on the exact routes, so a future route edit cannot
 * silently drop it. Mirrors server/__tests__/adminRouteImpersonationGuards.test.js.
 */

const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const auditRequestsFactory = require('../routes/auditRequests');
const msgTrustRouter = require('../routes/msgTrust');
const messageNotifyRouter = require('../routes/messageNotify');
const queueClosureRouter = require('../routes/queueClosure');
const mediaAdminRouter = require('../routes/mediaAdmin');
const bookingsRouter = require('../routes/bookings');

const auditRequestsRouter = auditRequestsFactory();

function routeHandlers(router, path) {
  const matches = [];
  for (const layer of router.stack || []) {
    if (!layer.route) continue;
    const routePath = layer.route.path;
    const paths = Array.isArray(routePath) ? routePath : [routePath];
    if (paths.includes(path)) {
      matches.push(...layer.route.stack.map((l) => l.handle));
    }
  }
  return matches;
}

function expectGuarded(router, path) {
  const handlers = routeHandlers(router, path);
  expect(handlers.length).toBeGreaterThan(0);
  expect(handlers).toContain(rejectImpersonated);
}

function expectNotGuarded(router, path) {
  const handlers = routeHandlers(router, path);
  expect(handlers.length).toBeGreaterThan(0);
  expect(handlers).not.toContain(rejectImpersonated);
}

describe('SWEEP-7: rejectImpersonated on audit-request mutations', () => {
  const guarded = [
    '/',
 '/:id/status',
    '/:id/evidence',
    '/:id/evidence/:evidenceId/approve',
    '/:id/evidence/:evidenceId/reject',
    '/:id/shares',
    '/:id/shares/:shareId/revoke',
    '/:id/invitations',
    '/:id/invitations/:invitationId/revoke',
    '/:id/messages',
    '/:id/receipts',
    '/:id/scope-review',
    '/:id/corrections',
    '/:id/corrections/:correctionId/resolve',
    '/:id/annotations',
  ];
  test.each(guarded)('POST %s carries rejectImpersonated', (path) => {
    expectGuarded(auditRequestsRouter, path);
  });

  test('secret-gated invitation verify stays unguarded (code is the credential)', () => {
    expectNotGuarded(auditRequestsRouter, '/invitations/verify');
  });

  test('secret-gated invitation accept stays unguarded (code is the credential)', () => {
    expectNotGuarded(auditRequestsRouter, '/invitations/accept');
  });
});

describe('SWEEP-8: rejectImpersonated on msgTrust mutations', () => {
  const guarded = [
    '/conversations/:conversationId/block',
    '/conversations/:conversationId/messages/:messageId/report',
    '/conversations/:conversationId/pause',
    '/conversations/:conversationId/resume',
    '/conversations/:conversationId/leave',
    '/conversations/:conversationId/mute-words',
    '/conversations/:conversationId/support-transcript',
  ];
  test.each(guarded)('%s carries rejectImpersonated', (path) => {
    expectGuarded(msgTrustRouter, path);
  });
});

describe('SWEEP-9: rejectImpersonated on messageNotify mutations', () => {
  const guarded = [
    '/conversations/:conversationId/prefs',
    '/read-all',
    '/dnd',
    '/away',
  ];
  test.each(guarded)('%s carries rejectImpersonated', (path) => {
    expectGuarded(messageNotifyRouter, path);
  });
});

describe('SWEEP-3: rejectImpersonated on queue-closure mutations', () => {
  const guarded = [
    '/:queue/:id/close',
    '/:queue/:id/reopen',
    '/:queue/:id/reassign',
    '/:queue/:id/escalate',
    '/:queue/:id/verify',
  ];
  test.each(guarded)('POST %s carries rejectImpersonated', (path) => {
    expectGuarded(queueClosureRouter, path);
  });
});

describe('SWEEP-4: rejectImpersonated on media-admin mutations', () => {
  const guarded = [
    '/creator-work-reviews/:reviewId/resolve',
    '/creator-disputes/:disputeId/review',
    '/creator-disputes/:disputeId/resolve',
    '/community-suggestions/:id/review',
    '/flags/:id/review',
    '/posts/:id/restore',
    '/posts/:id/counter-notices',
    '/posts/:id/approve',
    '/takedowns/by-url',
    '/verification-requests/:id/review',
  ];
  test.each(guarded)('POST %s carries rejectImpersonated', (path) => {
    expectGuarded(mediaAdminRouter, path);
  });
});

describe('SWEEP-5: rejectImpersonated on bookings mutations', () => {
  test('dispatch-return carries rejectImpersonated', () => {
    expectGuarded(bookingsRouter, '/:bookingId/dispatch/return');
  });

  const guarded = [
    '/',
 '/recurring',
    '/recurring/:id/cancel',
    '/recurring/:id/pause',
    '/recurring/:id/resume',
    '/:bookingId/recipient/respond',
    '/:bookingId/status-link/revoke',
    '/:bookingId/accept',
    '/:bookingId/decline',
    '/:bookingId/cancel',
    '/:bookingId/reschedule',
    '/:bookingId/reschedule/:proposalId/respond',
    '/:bookingId/helper-cancel',
    '/:bookingId/transfer',
    '/:bookingId/dispatch',
    '/:bookingId/dispatch/return',
    '/:bookingId/counter-propose',
    '/:bookingId/counter-propose/respond',
    '/:bookingId/convert-to-job',
    '/:bookingId/site-actions',
    '/:bookingId/arrive',
    '/:bookingId/care-instructions',
    '/:bookingId/receipt/share',
    '/:bookingId/contacts/replace',
    '/:bookingId/guest-access/remove',
    '/:bookingId/link-renewal/request',
    '/:bookingId/status-link/renew',
    '/:bookingId/link-delivery',
    '/:bookingId/notifications/opt-out',
    '/:bookingId/notifications/opt-in',
    '/:bookingId/archive-visit',
    '/:bookingId/archive-visit/remove',
    '/:bookingId/contact-correction',
    '/:bookingId/relay-message',
    '/:bookingId/support',
    '/:bookingId/feedback',
    '/:bookingId/photos',
    '/:bookingId/sponsorships',
    '/:bookingId/sponsorships/:sponsorshipId/respond',
    '/:bookingId/sponsorships/:sponsorshipId/void',
    '/:bookingId/sponsorships/:sponsorshipId/payment-intent',
    '/:bookingId/sponsorships/:sponsorshipId/confirm-payment',
    '/:bookingId/sponsorships/:sponsorshipId/charges',
    '/:bookingId/sponsorships/:sponsorshipId/charges/:chargeId/respond',
    '/:bookingId/sponsorships/:sponsorshipId/charges/:chargeId/payment-intent',
    '/:bookingId/sponsorships/:sponsorshipId/charges/:chargeId/confirm-payment',
  ];
  test.each(guarded)('POST %s carries rejectImpersonated', (path) => {
    expectGuarded(bookingsRouter, path);
  });

  test('token-gated recipient routes stay unguarded (the token is the credential)', () => {
    expectNotGuarded(bookingsRouter, '/status/:token/respond');
    expectNotGuarded(bookingsRouter, '/status/:token/site-actions');
    expectNotGuarded(bookingsRouter, '/status/:token/renewal-request');
    expectNotGuarded(bookingsRouter, '/status/:token/archive');
    expectNotGuarded(bookingsRouter, '/status/:token/support');
    expectNotGuarded(bookingsRouter, '/status/:token/photos');
    expectNotGuarded(bookingsRouter, '/status/:token/sponsor/respond');
    expectNotGuarded(bookingsRouter, '/status/:token/sponsor/confirm-payment');
  });
});
