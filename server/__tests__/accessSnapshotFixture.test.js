'use strict';

/**
 * N-17: the client navigation tests used hand-built projection objects, so a
 * change in the real /api/me/access payload could never fail them. This suite
 * generates real payloads from the resolver (the same code path as
 * progressiveAccessController) and pins them against a committed fixture that
 * client/scripts/navbarNavigation.test.mjs consumes. Regenerate deliberately:
 *   UPDATE_ACCESS_SNAPSHOTS=1 npx jest __tests__/accessSnapshotFixture.test.js
 */

const fs = require('fs');
const path = require('path');
const resolver = require('../services/access/resolver');
const flags = require('../services/access/flags');

const FIXTURE = path.join(__dirname, '../../client/scripts/fixtures/accessSnapshots.json');
const NOW = '2026-12-01T00:00:00Z';
const USER = { id: 'user-1', role: 'customer', is_active: true, deleted_at: null, is_suspended: false, is_banned: false };

const grant = (id, capability, extra = {}) => ({
  id, capability, subject_type: 'self', subject_id: null, status: 'active', expires_at: null, provenance: 'admin', version: 1, ...extra,
});

function snapshot(facts, activation = {}) {
  const projection = resolver.project({ now: NOW, user: USER, grants: [], businesses: [], restaurantLocations: [], ...facts }, { openRequestCount: 0, version: 3 });
  projection.activation = activation;
  projection.signupResume = null;
  projection.signupResumes = [];
  // Flag values are fixed so the fixture does not depend on the environment;
  // the key set is checked against the real clientFlags() below.
  return { accountId: USER.id, access: projection, flags: { accessRequests: true, accessProjection: true, customerFirstSignup: true, legacySwitchRetired: true } };
}

function buildSnapshots() {
  return {
    customerOnly: snapshot({}),
    helper: snapshot({ grants: [grant(1, 'helper.offer_services')] }, { 'helper.offer_services': { ready: true, missing: [] } }),
    helperActivationIncomplete: snapshot(
      { grants: [grant(2, 'helper.offer_services')] },
      { 'helper.offer_services': { ready: false, missing: ['identity_verified'] } },
    ),
    businessEmployee: snapshot({ businesses: [{ id: 7, name: 'Acme Tile', role: 'employee' }] }),
    restaurantStaff: snapshot({
      businesses: [{ id: 9, name: 'Casa', role: 'employee' }],
      restaurantLocations: [{ id: 4, name: 'Main', restaurant_id: 5, business_id: 9, role: 'cashier' }],
    }),
  };
}

describe('N-17: real access snapshots for client navigation tests', () => {
  test('the committed fixture matches what the resolver emits today', () => {
    const built = buildSnapshots();
    if (process.env.UPDATE_ACCESS_SNAPSHOTS === '1') {
      fs.writeFileSync(FIXTURE, `${JSON.stringify(built, null, 2)}\n`);
    }
    const committed = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    expect(committed).toEqual(JSON.parse(JSON.stringify(built)));
  });

  test('payload shape: personal capabilities, organizations, locations and flags are present', () => {
    const { helper, restaurantStaff } = buildSnapshots();
    expect(helper.access.personal).toEqual(['customer', 'helper.offer_services']);
    expect(Object.keys(helper)).toEqual(['accountId', 'access', 'flags']);
    expect(restaurantStaff.access.locations[0]).toMatchObject({ type: 'restaurant_location', restaurantId: '5', businessId: '9' });
    expect(Object.keys(helper.flags).sort()).toEqual(Object.keys(flags.clientFlags(USER.id)).sort());
  });
});
