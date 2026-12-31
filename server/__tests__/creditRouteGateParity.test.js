'use strict';

/**
 * #75 (D-1565): route inventory gate parity for every Credit and Lender
 * money route. Each route in these routers must resolve to a registry
 * feature through the global featureAccessGate (so a closed feature is
 * absent everywhere), or be on the explicit, reasoned exemption list
 * below. A new route that is neither fails CI.
 */

const fs = require('fs');
const path = require('path');
const { matchFeature } = require('../middleware/featureAccessGate');

const ROOT = path.join(__dirname, '..');

// [file, mount prefix, which paths in the file are money routes]
const SOURCES = [
  ['routes/oxsteedCredit.js', '/api/oxsteed-credit', () => true],
  ['routes/lender.js', '/api/lender', () => true],
  ['routes/restaurantTopups.js', '/api/restaurants', () => true],
  ['routes/food.js', '/api/food', (p) => /wallet|credit/i.test(p)],
  ['routes/paymentLayers.js', '/api/payment-layers', (p) => p.startsWith('/cashout')],
];

// Route -> reason. Keep this list short and specific.
const EXEMPT = new Map([
  ['GET /api/oxsteed-credit/status', 'pre-access probe the client uses to render the wallet as absent'],
  ['GET /api/oxsteed-credit/eligibility', 'pre-access probe, returns only whether the member can start'],
  ['GET /api/oxsteed-credit/eligible-partners', 'public partner directory'],
  ['GET /api/food/customer/wallets', 'list of the member\'s own wallets; empty for anyone without one'],
  ['GET /api/food/admin/restaurants/:restaurantId/credit-approval', 'admin-only (requireAdmin)'],
  ['POST /api/food/admin/restaurants/:restaurantId/credit-approval', 'admin-only (requireAdmin)'],
  ['GET /api/food/merchant/wallets/:restaurantId/disputes', 'open disputes must stay answerable after a feature closes'],
  ['POST /api/food/merchant/wallets/:restaurantId/disputes/:disputeId/respond', 'open disputes must stay answerable after a feature closes'],
  ['GET /api/food/admin/credit-funding/submissions', 'admin-only (requireAdmin)'],
  ['GET /api/food/admin/credit-funding/submissions/:id/proof', 'private proof; admin-only, view_financials, non-impersonated'],
  ['POST /api/food/admin/credit-funding/submissions/:id/verify', 'admin-only (requireAdmin)'],
  ['POST /api/food/admin/credit-funding/stepup-challenges', 'admin-only (requireAdmin)'],
  ['POST /api/food/admin/wallets/disputes/:disputeId/resolve', 'admin-only (requireAdmin)'],
]);

function inventory() {
  const routes = [];
  for (const [file, prefix, isMoney] of SOURCES) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const re = /router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g;
    let m;
    while ((m = re.exec(src))) {
      const routePath = m[2];
      if (!isMoney(routePath)) continue;
      const full = prefix + (routePath === '/' ? '' : routePath);
      routes.push({ id: `${m[1].toUpperCase()} ${full}`, full });
    }
  }
  return routes;
}

describe('#75 Credit and Lender route gate parity', () => {
  const routes = inventory();

  test('the inventory is not empty (parser still matches the router style)', () => {
    expect(routes.length).toBeGreaterThan(100);
  });

  test('every money route is gated by a registry feature or explicitly exempt', () => {
    const ungated = routes
      .filter((r) => !matchFeature(r.full.replace(/:[A-Za-z]+/g, '1')))
      .map((r) => r.id)
      .filter((id) => !EXEMPT.has(id));
    expect(ungated).toEqual([]);
  });

  test('every exemption still names a real route (no stale exemptions)', () => {
    const ids = new Set(routes.map((r) => r.id));
    expect([...EXEMPT.keys()].filter((id) => !ids.has(id))).toEqual([]);
  });

  test('routes map to the expected feature families', () => {
    const keyOf = (p) => matchFeature(p)?.key || null;
    expect(keyOf('/api/payment-layers/cashout')).toBe('creditCashout');
    expect(keyOf('/api/lender/dashboard')).toBe('lender');
    expect(keyOf('/api/restaurants/1/topups')).toBe('restaurantCreditCustomer');
    expect(keyOf('/api/restaurants/1/credit-load-policy')).toBe('restaurantCredit');
    expect(keyOf('/api/food/customer/wallets/1/load-proofs')).toBe('restaurantCreditCustomer');
    expect(keyOf('/api/food/restaurants/1/customer-wallet-load-requests/2/proof')).toBe('restaurantCredit');
    expect(keyOf('/api/oxsteed-credit/payment-methods')).toBe('creditWallet');
  });
});
