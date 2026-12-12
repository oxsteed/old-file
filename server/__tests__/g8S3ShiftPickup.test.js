'use strict';
// G8-N1/N2/N3/N4/N6 (slice S3): ShiftPanel route contract against the
// restaurantPersona route table, picker (no raw internal id) surfaces,
// per-item readiness, and customer pickup-code rendering. Source-level
// contract: every shift URL the panel calls must exist server-side with
// the same method, so a renamed route fails here instead of 404ing live.
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.resolve(__dirname, '../..', p), 'utf8');

function serverRoutes() {
  const src = read('server/routes/restaurantPersona.js');
  const routes = new Set();
  for (const m of src.matchAll(/router\.(get|post|patch|put|delete)\(`\$\{S\}([^`]*)`/g)) {
    routes.add(`${m[1].toUpperCase()} /shift${m[2].replace(/:[A-Za-z]+/g, ':p')}`);
  }
  for (const m of src.matchAll(/router\.(get|post|patch|put|delete)\('(\/me\/shift-access[^']*)'/g)) {
    routes.add(`${m[1].toUpperCase()} ${m[2].replace(/:[A-Za-z]+/g, ':p')}`);
  }
  return routes;
}

function clientShiftCalls(src) {
  const calls = [];
  // useBizG56(`...`) is a GET; p.send('post', `...`) carries its method.
  for (const m of src.matchAll(/useBizG56\((?:[^`'()]*?\? )?(`\/restaurants\/[^`]*?\/shift[^`]*?`|'\/restaurants\/me\/shift-access')/g)) {
    calls.push(['GET', m[1]]);
  }
  for (const m of src.matchAll(/\.send\('(\w+)',\s*(`\/restaurants\/[^`]*?\/shift[^`]*?`|'\/restaurants\/me\/shift-access\/recover')/g)) {
    calls.push([m[1].toUpperCase(), m[2]]);
  }
  return calls.map(([method, raw]) => {
    let p = raw.slice(1, -1).split('?')[0];
    p = p.replace('/restaurants/${restaurantId}', '').replace('/restaurants/me', '/me').replace(/\$\{[^}]+\}/g, ':p');
    return `${method} ${p}`;
  }).filter((c) => !c.includes('/kitchen/'));
}

describe('G8-N1 ShiftPanel route contract', () => {
  const panel = read('client/src/components/businessHub/g56/ShiftPanel.jsx');
  test('every shift call in ShiftPanel exists in the route table', () => {
    const routes = serverRoutes();
    const calls = clientShiftCalls(panel);
    expect(calls.length).toBeGreaterThan(15);
    for (const call of calls) expect(routes.has(call)).toBe(true);
  });
  test('the seven dead Dec 8 URLs are gone', () => {
    for (const dead of ['/shift/verify-pickup/', '/shift/handoff/', '/shift/batch-print', '/shift/tickets/', '/shift/issues/${orderId}', '/shift/end/preview']) {
      expect(panel).not.toContain(dead);
    }
  });
});

describe('G8-N3 pickers, not raw internal ids', () => {
  const panel = read('client/src/components/businessHub/g56/ShiftPanel.jsx');
  const ops = read('client/src/components/businessHub/g56/RestaurantOpsPanel.jsx');
  test('shift panel has no raw order/menu-item/member id text inputs', () => {
    expect(panel).not.toMatch(/<input[^>]*value=\{form\.order_id\}/);
    expect(panel).not.toMatch(/<input[^>]*value=\{form\.menu_item_id\}/);
    expect(panel).not.toMatch(/<input[^>]*value=\{handoffForm\.to_user_id\}/);
    expect(panel).not.toMatch(/<input[^>]*value=\{handoffTo\}/);
    expect(panel).not.toMatch(/value=\{printIds\}/);
    expect(panel).toContain('/shift/pickers');
  });
  test('ops transfer, label and scheduled-menu forms use pickers', () => {
    expect(ops).not.toMatch(/<input[^>]*value=\{form\.order_id\}/);
    expect(ops).not.toMatch(/<input[^>]*value=\{form\.menu_item_id\}/);
    expect(ops).toContain('/shift/pickers');
  });
});

describe('G8-N6 per-item readiness', () => {
  const panel = read('client/src/components/businessHub/g56/ShiftPanel.jsx');
  test('each readiness item is its own checkbox and submit needs all', () => {
    expect(panel).toContain('type="checkbox" checked={Boolean(readiness[key])');
    expect(panel).not.toMatch(/for \(const key of \(d\.readiness_items \|\| READINESS\)\) items\[key\] = true/);
  });
});

describe('G8-N2 customer sees the pickup code in app', () => {
  test('track and confirmation render pickup_code for pickup orders', () => {
    for (const f of ['client/src/pages/food/FoodTrackPage.jsx', 'client/src/pages/food/FoodOrderConfirmation.jsx']) {
      const src = read(f);
      expect(src).toContain('pickup_code');
      expect(src).toContain("fulfillment_type === 'pickup'");
    }
  });
  test('tracked-order payload only carries the code for pickup orders', () => {
    const ctrl = read('server/controllers/foodController.js');
    expect(ctrl).toMatch(/pickup_code: order\.fulfillment_type === 'pickup' \? \(order\.pickup_code \|\| null\) : null/);
  });
});

describe('G8-N4 handoff enforcement surfaces', () => {
  test('KDS and merchant advance ask for the pickup code on handoff', () => {
    expect(read('client/src/pages/food/FoodKitchenPage.jsx')).toContain('pickupCode');
    expect(read('client/src/pages/food/FoodMerchantPage.jsx')).toContain('pickup_code');
    expect(read('client/src/api/food.js')).toContain('pickup_code_override_reason');
  });
  test('shift panel offers manager reset for a locked code', () => {
    const panel = read('client/src/components/businessHub/g56/ShiftPanel.jsx');
    expect(panel).toContain('/pickup-code/reset');
  });
});
