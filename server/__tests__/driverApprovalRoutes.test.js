'use strict';

/**
 * D-1 / D-2 route contracts: driver approval and payout adjustment run on
 * real (non-impersonated) operator sessions inside the operations workspace,
 * so the two approvers are verifiably two different people.
 */

const router = require('../routes/localDelivery');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');

function layer(method, path) {
  const found = router.stack.find((entry) => entry.route
    && entry.route.path === path && entry.route.methods[method]);
  expect(found).toBeDefined();
  return found.route.stack.map((s) => s.handle);
}

describe('D-1 / D-2 delivery operations routes', () => {
  test.each([
    ['post', '/internal/drivers'],
    ['post', '/internal/driver-payouts/:payoutId/approve'],
    ['post', '/internal/driver-payouts/:payoutId/adjust'],
    ['post', '/internal/driver-payouts/:payoutId/mark-paid'],
  ])('%s %s rejects impersonated sessions', (method, path) => {
    expect(layer(method, path)).toContain(rejectImpersonated);
  });
});
