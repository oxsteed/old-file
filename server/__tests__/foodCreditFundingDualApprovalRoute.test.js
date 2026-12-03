'use strict';

const fs = require('fs');
const path = require('path');

describe('R-1 restaurant credit funding verify route guards', () => {
  const routes = fs.readFileSync(path.join(__dirname, '../routes/food.js'), 'utf8');
  const executor = fs.readFileSync(path.join(__dirname, '../services/moneyMovementExecutors.js'), 'utf8');
  const controller = fs.readFileSync(path.join(__dirname, '../controllers/restaurantCreditFundingController.js'), 'utf8');

  test('verify route requires manage_financials, rejectImpersonated, and step-up endpoint', () => {
    expect(routes).toMatch(
      /router\.post\('\/admin\/credit-funding\/submissions\/:id\/verify',\s*requireAdmin,\s*rejectImpersonated,\s*requirePermission\('manage_financials'\)/,
    );
    expect(routes).toMatch(
      /router\.post\('\/admin\/credit-funding\/stepup-challenges',\s*requireAdmin,\s*rejectImpersonated,\s*requirePermission\('manage_financials'\)/,
    );
  });

  test('dual-approval executor and forceQueue gate for restaurant_credit_funding_verify', () => {
    expect(executor).toMatch(/registerMoneyMovementExecutor\('restaurant_credit_funding_verify'/);
    expect(controller).toMatch(/FUNDING_VERIFY_MOVEMENT/);
    expect(controller).toMatch(/forceQueue: true/);
  });
});