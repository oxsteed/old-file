'use strict';

/**
 * SWEEP-3/4/5/7/8/9/10/11 (2026-12-10 audit auto-fix loop): rejectImpersonated
 * coverage on the audit-request, msgTrust, messageNotify, queue-closure,
 * media-admin, bookings, featureAccess, and lenderInvitations mutations.
 *
 * These tests walk the Express router stacks and assert the guard
 * middleware is mounted on the exact routes, so a future route edit cannot
 * silently drop it. Mirrors server/__tests__/adminRouteImpersonationGuards.test.js.
 */

const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const express = require('express');
const request = require('supertest');
const auditRequestsFactory = require('../routes/auditRequests');
const msgTrustRouter = require('../routes/msgTrust');
const messageNotifyRouter = require('../routes/messageNotify');
const queueClosureRouter = require('../routes/queueClosure');
const mediaAdminRouter = require('../routes/mediaAdmin');
const bookingsRouter = require('../routes/bookings');
const featureAccessRouter = require('../routes/featureAccess');
const lenderInvitationsRouter = require('../routes/lenderInvitations');

const auditRequestsRouter = auditRequestsFactory();

// Behavioral proof: the mounted guard rejects an impersonated session
// end to end through each router. Authentication itself is stubbed (the
// stub sets req.isImpersonated from mockAuthState, exactly what a real
// impersonation token produces); the guard under test is the real one,
// mounted in the real router stacks.
const mockAuthState = { impersonated: true };
jest.mock('../middleware/auth', () => {
  const actual = jest.requireActual('../middleware/auth');
  return {
    ...actual,
    authenticate: (req, _res, next) => {
      req.user = { id: 'user-1', role: 'customer' };
      req.isImpersonated = mockAuthState.impersonated;
      next();
    },
    requireAuth: (req, _res, next) => {
      req.user = { id: 'user-1', role: 'customer' };
      req.isImpersonated = mockAuthState.impersonated;
      next();
    },
    optionalAuth: (_req, _res, next) => next(),
  };
});
jest.mock('../middleware/adminAuth', () => {
  const actual = jest.requireActual('../middleware/adminAuth');
  return {
    ...actual,
    requireAdmin: (req, _res, next) => {
      req.user = { id: 'admin-1', role: 'admin' };
      req.isImpersonated = mockAuthState.impersonated;
      next();
    },
    requirePermission: () => (_req, _res, next) => next(),
  };
});

function appWith(router) {
  const app = express();
  app.use(express.json());
  app.use(router);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message || 'error' }));
  return app;
}

describe('behavioral: an impersonated session gets 403 on one mutation per file', () => {
  const cases = [
    ['auditRequests', auditRequestsRouter, 'post', '/x/evidence/e1/approve', {}],
    ['msgTrust', msgTrustRouter, 'post', '/conversations/c1/block', { reason: 'spam' }],
    ['messageNotify', messageNotifyRouter, 'put', '/dnd', { enabled: true }],
    ['queueClosure', queueClosureRouter, 'post', '/support-tickets/1/close', {}],
    ['mediaAdmin', mediaAdminRouter, 'post', '/posts/p1/counter-notices', {}],
    ['bookings', bookingsRouter, 'post', '/b1/dispatch/return', {}],
  ];
  test.each(cases)('%s: impersonated session is rejected', async (_name, router, method, path, body) => {
    mockAuthState.impersonated = true;
    const res = await request(appWith(router))[method](path).send(body);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
  });
  test.each(cases)('%s: a non-impersonated session passes the guard', async (_name, router, method, path, body) => {
    mockAuthState.impersonated = false;
    const res = await request(appWith(router))[method](path).send(body);
    // The downstream handler may 400/404/500 (validation, missing row, no
    // DB in this suite); what matters is the guard let it through.
    expect(res.statusCode).not.toBe(403);
    expect(res.body.code).not.toBe('impersonation_blocked');
  });
});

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

describe('SWEEP-10: rejectImpersonated on featureAccess redeem/request mutations', () => {
  const guarded = [
    '/sectors/redeem',
    '/:key/redeem',
    '/:key/request',
  ];
  test.each(guarded)('POST %s carries rejectImpersonated', (path) => {
    expectGuarded(featureAccessRouter, path);
  });

  test('behavioral: an impersonated session gets 403 on redeem', async () => {
    mockAuthState.impersonated = true;
    const res = await request(appWith(featureAccessRouter)).post('/some-feature/redeem').send({});
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
  });

  test('behavioral: a non-impersonated session passes the guard on redeem', async () => {
    mockAuthState.impersonated = false;
    const res = await request(appWith(featureAccessRouter)).post('/some-feature/redeem').send({});
    expect(res.statusCode).not.toBe(403);
    expect(res.body.code).not.toBe('impersonation_blocked');
  });
});

describe('SWEEP-11: rejectImpersonated on lenderInvitations mutations', () => {
  const guarded = [
    '/verify',
    '/accept',
    '/accept-existing',
  ];
  test.each(guarded)('POST %s carries rejectImpersonated', (path) => {
    expectGuarded(lenderInvitationsRouter, path);
  });

  // /verify carries no auth middleware, so the guard's own token
  // inspection is the whole defense: a Bearer token carrying an
  // impersonation claim must be refused. jwt.decode does not verify a
  // signature, so an unsigned token with the claim is enough proof.
  function impersonationBearer() {
    const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return `Bearer ${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'admin-1', impersonated_by: 'admin-1' })}.x`;
  }

  test('behavioral: /verify refuses a token carrying impersonation claims', async () => {
    const res = await request(appWith(lenderInvitationsRouter))
      .post('/verify')
      .set('Authorization', impersonationBearer())
      .send({ token: 'x' });
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
  });

  test('behavioral: /verify passes the guard without an impersonation token', async () => {
    const res = await request(appWith(lenderInvitationsRouter))
      .post('/verify')
      .send({ token: 'x' });
    expect(res.statusCode).not.toBe(403);
    expect(res.body.code).not.toBe('impersonation_blocked');
  });

  test('behavioral: an impersonated session gets 403 on accept-existing', async () => {
    mockAuthState.impersonated = true;
    const res = await request(appWith(lenderInvitationsRouter)).post('/accept-existing').send({});
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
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
