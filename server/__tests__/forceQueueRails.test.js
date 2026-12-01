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
      expect(calls.length).toBe(1);
      expect(source).toMatch(/forceQueue: true/);
    }
  });

  test('the orders refund path forces the queue through its dualApproval object', () => {
    const source = read('controllers/adminOrdersController.js');
    expect(source).toMatch(/dualApproval: \{\s*[^}]*movementType: 'marketplace_refund',\s*forceQueue: true,/s);
  });
});
