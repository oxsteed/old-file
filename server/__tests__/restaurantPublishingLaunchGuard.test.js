'use strict';
// Review follow-up (D-2201): both publishing UPDATE legs check launch
// before writing status, and emergency reopen restores the prior status.
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');

test('publishing UPDATE legs refuse activating a never-launched location', () => {
  const src = read('../controllers/restaurantAppFlowController.js');
  const start = src.indexOf('exports.updatePublishing');
  const body = src.slice(start, src.indexOf('exports.getPublishing', start));
  const guard = body.indexOf("if (locationPatch.status === 'active') {");
  const firstUpdate = body.indexOf('status = COALESCE($13, status)');
  expect(guard).toBeGreaterThan(-1);
  expect(guard).toBeLessThan(firstUpdate);
  expect(body).toContain("'location_launch_required'");
  expect(body).toContain('FOR UPDATE OF l');
});

test('the new launch gate migration makes first locations paused and gates activation', () => {
  const sql = read('../migrations/20261215130000_restaurant_location_launch_gate.sql');
  expect(sql).toContain("TRUE,'paused'");
  expect(sql).toContain("ALTER COLUMN status SET DEFAULT 'paused'");
  expect(sql).toContain('BEFORE INSERT OR UPDATE OF status ON restaurant_locations');
});

test('emergency reopen restores the previous status and never activates an unlaunched store', () => {
  const src = read('../services/restaurantPersona/ownerService.js');
  expect(src).not.toContain("cl.previous_status === 'closed' ? 'closed' : 'active'");
  expect(src).toContain("if (restored === 'active' && (!rd || !rd.launched_at)) restored = 'paused';");
});
