'use strict';

jest.mock('../middleware/auth', () => ({ authenticate: function authenticate() {} }));
jest.mock('../middleware/rejectImpersonated', () => ({ rejectImpersonated: function rejectImpersonated() {} }));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: function requireAdmin() {},
  requirePermission: (perm) => Object.assign(function requirePermission() {}, { perm }),
}));
jest.mock('../controllers/adminLenderController', () => new Proxy({}, { get: (_t, name) => function handler() {}, has: () => true }));

const router = require('../routes/adminLender');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');

function route(method, path) {
  const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
  return layer ? layer.route.stack.map((s) => s.handle) : null;
}

const cases = [
  ['get', '/lenders', 'review_lender_participation', false],
  ['post', '/commitments/:commitmentId/reject-proof', 'review_lender_funding', true],
  ['post', '/payout-releases/:releaseId/reject', 'review_lender_payouts', true],
  ['post', '/withdrawals/:withdrawalId/reject', 'review_lender_withdrawals', true],
];

describe('lender oversight routes carry the right permission', () => {
  test.each(cases)('%s %s requires %s', (method, path, perm, writes) => {
    const handlers = route(method, path);
    expect(handlers).not.toBeNull();
    expect(handlers.map((h) => h.name)).toEqual(expect.arrayContaining(['authenticate', 'requireAdmin']));
    expect(handlers.find((h) => h.perm)?.perm).toBe(perm);
    if (writes) expect(handlers).toContain(rejectImpersonated);
  });
});
