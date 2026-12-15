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
  // The guard lives inside each UPDATE: a never-launched location keeps
  // its status, and the handler answers 409 location_launch_required.
  expect(body).not.toContain('status = COALESCE($13, status)');
  expect(body.split("status = CASE WHEN $13::varchar = 'active' AND status <> 'active'").length - 1).toBe(2);
  expect(body.split("'location_launch_required'").length - 1).toBe(2);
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
