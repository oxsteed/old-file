'use strict';

// Email-audit batch C11 (D-1027): forceQueue on the named money rails.
// A3 (D-1002) forced every money movement into the dual-approval queue;
// a rail that drops forceQueue would move money on a single approval
// below the $500 threshold. Pin: every requestMoneyMovementApproval call
// site passes forceQueue: true, and the orders controller's dualApproval
// object (which hands the gate to the refund service) does too.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const CALL_SITES = [
  'services/businessRefundRequestService.js',
  'services/customerRefundRequestService.js',
  'services/marketplaceRefundService.js',
  'services/paymentRefundService.js',
  'controllers/adminFoodOrdersController.js',
  'controllers/adminRestaurantPayoutController.js',
  'controllers/affiliatePayoutsController.js',
  'controllers/agentFoodRefundActions.js',
  'controllers/restaurantSupportController.js',
  'routes/adminRestaurantTopups.js',
];

describe('forceQueue on the named money rails', () => {
  test('every dual-approval call site forces the queue', () => {
    for (const rel of CALL_SITES) {
      const source = read(rel);
      const calls = source.match(/requestMoneyMovementApproval\(/g) || [];
      // marketplaceRefundService gates both the Stripe refund and
      // the bonus-only refund (HIGH6); every call must force.
      const expected = rel === 'services/marketplaceRefundService.js' ? 2 : 1;
      expect(calls.length).toBe(expected);
      expect((source.match(/forceQueue: true/g) || []).length).toBeGreaterThanOrEqual(expected);
    }
  });

  test('the orders refund path forces the queue through its dualApproval object', () => {
    const source = read('controllers/adminOrdersController.js');
    expect(source).toMatch(/dualApproval: \{\s*[^}]*movementType: 'marketplace_refund',\s*forceQueue: true,/s);
  });

  // AD-P1-2: the service queues every movement regardless of forceQueue, so
  // a future call site that drops the flag still fails closed; no site may
  // opt out explicitly, and the service must not reintroduce a bypass.
  test('no caller opts out of the queue and the service has no below-threshold bypass', () => {
    const files = [...CALL_SITES, 'controllers/restaurantCreditFundingController.js',
      'controllers/disputeAdminController.js', 'controllers/superAdminController.js',
      'controllers/paymentController.js', 'services/invest/settlementService.js'];
    for (const rel of files) {
      expect(read(rel)).not.toMatch(/forceQueue:\s*false/);
    }
    const service = read('services/dualApprovalService.js');
    expect(service).not.toMatch(/queued:\s*false/);
    expect(service).not.toMatch(/forceQueue\s*=\s*false/);
    expect(service).not.toMatch(/movementRequiresDualApproval\(amount\)/);
  });
});
