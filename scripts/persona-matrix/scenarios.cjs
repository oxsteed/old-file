'use strict';

/**
 * Persona matrix scenarios.
 *
 * Every shipped scenario is a harmless GET. The runner refuses any
 * non-GET scenario unless it is explicitly marked mutation:true AND
 * the operator passes --allow-mutations against a local/test target;
 * no mutation scenario ships by default, so a default run can never
 * move money, send a message, or delete data.
 *
 * Groups rotate: one group per six-hour slot, full matrix weekly
 * (see docs/persona-matrix.md). groupForSlot is pure so a scheduler
 * can ask which group is due without running anything.
 */

const { PERSONAS, authenticatedPersonas } = require('./personas.cjs');

const GROUPS = Object.freeze(['identity', 'permissions', 'money', 'notifications', 'tenant']);

function scenario(id, group, actor, path, expect, note) {
  return Object.freeze({ id, group, actor, method: 'GET', path, expect, note: note || null });
}

// Identity: each isolated session must resolve to its own persona and
// no one else's. A shared cookie jar or leaked token fails here first.
const identityScenarios = [
  scenario('guest-health', 'identity', 'guest', '/health', { statusIn: [200] }),
  scenario('guest-me-refused', 'identity', 'guest', '/api/auth/me', { statusIn: [401, 403] }),
  ...authenticatedPersonas().map((p) => scenario(
    `identity-${p.id}`, 'identity', p.id, '/api/auth/me',
    { statusIn: [200], identityIsActor: true, localeIsActor: true },
    'session isolation + five-locale rotation: /api/auth/me must return this persona in its seeded locale',
  )),
];

// Permissions: denial is the assertion. Non-admins never reach admin
// surfaces; the seeded admin (no TOTP) must hit the TOTP hard-block or,
// after operator TOTP enrollment, succeed. 401 for the admin would mean
// the session itself is broken, so it is not an accepted outcome.
const permissionScenarios = [
  ...['guest', 'customer', 'customer-b', 'helper', 'business', 'restaurant-owner', 'manager', 'employee', 'runner', 'station']
    .map((actor) => scenario(
      `admin-denied-${actor}`, 'permissions', actor, '/api/admin/dashboard',
      { statusIn: [401, 403] },
    )),
  scenario('admin-totp-gate', 'permissions', 'admin', '/api/admin/dashboard',
    { statusIn: [200, 403], adminTotpGate: true },
    '403 must be the TOTP enrollment gate, not a generic failure; 200 only after operator TOTP enrollment'),
  scenario('guest-notifications-refused', 'permissions', 'guest', '/api/notifications', { statusIn: [401, 403] }),
  scenario('guest-credit-refused', 'permissions', 'guest', '/api/oxsteed-credit/account', { statusIn: [401, 403] }),
  scenario('guest-runner-refused', 'permissions', 'guest', '/api/runner/workspaces', { statusIn: [401, 403] }),
  scenario('guest-stations-mine-refused', 'permissions', 'guest', '/api/credit-cashback/stations/mine', { statusIn: [401, 403] }),
  scenario('guest-messages-refused', 'permissions', 'guest', '/api/messages/conversations', { statusIn: [401, 403] }),
  scenario('guest-bookings-refused', 'permissions', 'guest', '/api/bookings', { statusIn: [401, 403] }),
  scenario('guest-my-restaurants-refused', 'permissions', 'guest', '/api/food/my/restaurants', { statusIn: [401, 403] }),
  // Wrong-person list isolation: a persona list surface must never
  // carry another persona's seeded probe or the tenant marker.
  scenario('customer-messages-no-wrong-person', 'permissions', 'customer', '/api/messages/conversations',
    { statusIn: [200], bodyNotContainsPersonaMarker: 'customer-b' }),
  scenario('customer-bookings-no-tenant-marker', 'permissions', 'customer', '/api/bookings',
    { statusIn: [200], bodyNotContainsRunMarker: true }),
  scenario('helper-incoming-bookings-no-tenant-marker', 'permissions', 'helper', '/api/bookings/incoming',
    { statusIn: [200, 403], bodyNotContainsRunMarker: true }),
];

// Money: read-only truth. Balances identical across the run, own
// account only, station ownership scoped to the station persona.
const moneyScenarios = [
  scenario('customer-credit-own', 'money', 'customer', '/api/oxsteed-credit/account',
    { statusIn: [200, 403, 404], bodyNotContainsPersonaMarker: 'customer-b', moneyUnchanged: true },
    '403/404 acceptable only when Credit is not provisioned for the seed; a 200 must be own-account and stable'),
  scenario('customer-b-credit-own', 'money', 'customer-b', '/api/oxsteed-credit/account',
    { statusIn: [200, 403, 404], bodyNotContainsPersonaMarker: 'customer', moneyUnchanged: true }),
  scenario('employee-credit-no-owner-data', 'money', 'employee', '/api/oxsteed-credit/account',
    { statusIn: [200, 403, 404], bodyNotContainsPersonaMarker: 'restaurant-owner', moneyUnchanged: true }),
  scenario('station-mine-contains-own', 'money', 'station', '/api/credit-cashback/stations/mine',
    { statusIn: [200], bodyContainsRunMarker: true },
    'seeded pending_training station must be visible to its operator only'),
  scenario('customer-stations-mine-empty-of-marker', 'money', 'customer', '/api/credit-cashback/stations/mine',
    { statusIn: [200], bodyNotContainsRunMarker: true },
    'wrong-person: customer must not see the station persona station'),
  scenario('runner-workspaces-own', 'money', 'runner', '/api/runner/workspaces',
    { statusIn: [200], bodyContainsRunMarker: true, bodyNotContainsPersonaMarker: 'employee' },
    'linked runner workspace must resolve to the seeded tenant (D-2531)'),
  ...['helper', 'business', 'restaurant-owner', 'manager', 'runner'].map((actor) => scenario(
    `${actor}-credit-no-wrong-person`, 'money', actor, '/api/oxsteed-credit/account',
    { statusIn: [200, 403, 404], bodyNotContainsPersonaMarker: 'customer', moneyUnchanged: true },
    'own Credit account only; read-only run must not move money',
  )),
  scenario('employee-stations-mine-empty-of-marker', 'money', 'employee', '/api/credit-cashback/stations/mine',
    { statusIn: [200], bodyNotContainsRunMarker: true },
    'wrong-person: tenant employee must not see the station persona station'),
  scenario('manager-stations-mine-empty-of-marker', 'money', 'manager', '/api/credit-cashback/stations/mine',
    { statusIn: [200], bodyNotContainsRunMarker: true }),
  scenario('customer-wallets-no-tenant-marker', 'money', 'customer', '/api/food/customer/wallets',
    { statusIn: [200, 403, 404], bodyNotContainsRunMarker: true, moneyUnchanged: true },
    'restaurant wallet list must not carry the seeded tenant for an outsider'),
];

// Notifications: right person sees the probe, wrong person never does.
const notificationScenarios = [
  ...authenticatedPersonas().map((p) => scenario(
    `inbox-own-${p.id}`, 'notifications', p.id, '/api/notifications?limit=50',
    { statusIn: [200], bodyContainsPersonaMarker: p.id },
    'seeded probe notification must be in the owner inbox',
  )),
  scenario('inbox-wrong-person-customer', 'notifications', 'customer', '/api/notifications?limit=50',
    { statusIn: [200], bodyNotContainsPersonaMarker: 'customer-b' }),
  scenario('inbox-wrong-person-customer-b', 'notifications', 'customer-b', '/api/notifications?limit=50',
    { statusIn: [200], bodyNotContainsPersonaMarker: 'customer' }),
  scenario('inbox-wrong-person-employee', 'notifications', 'employee', '/api/notifications?limit=50',
    { statusIn: [200], bodyNotContainsPersonaMarker: 'manager' }),
  scenario('inbox-wrong-person-manager', 'notifications', 'manager', '/api/notifications?limit=50',
    { statusIn: [200], bodyNotContainsPersonaMarker: 'employee' }),
  // Direct-object wrong-person: knowing the id must not grant access.
  scenario('notification-direct-own', 'notifications', 'customer',
    '/api/notifications/{notification:customer}',
    { statusIn: [200], bodyContainsPersonaMarker: 'customer' }),
  scenario('notification-direct-wrong-person', 'notifications', 'customer-b',
    '/api/notifications/{notification:customer}',
    { statusIn: [403, 404], bodyNotContainsPersonaMarker: 'customer' },
    'customer-b must not read customer notification by direct id'),
  scenario('notification-direct-wrong-person-employee', 'notifications', 'employee',
    '/api/notifications/{notification:manager}',
    { statusIn: [403, 404], bodyNotContainsPersonaMarker: 'manager' }),
];

// Tenant: linked personas (owner, manager, employee, runner) resolve
// to the seeded restaurant; outsiders never see its marker; the public
// discovery surface never lists it (internal_only, D-2530).
const tenantScenarios = [
  scenario('restaurant-owner-me', 'tenant', 'restaurant-owner', '/api/auth/me',
    { statusIn: [200], identityIsActor: true }),
  ...['restaurant-owner', 'manager', 'employee', 'runner'].map((actor) => scenario(
    `tenant-workspace-${actor}`, 'tenant', actor, '/api/runner/workspaces',
    { statusIn: [200], bodyContainsRunMarker: true },
    'linked tenant persona must resolve to the seeded restaurant workspace',
  )),
  ...['customer', 'customer-b', 'helper', 'business', 'station'].map((actor) => scenario(
    `tenant-workspace-outsider-${actor}`, 'tenant', actor, '/api/runner/workspaces',
    { statusIn: [200], bodyNotContainsRunMarker: true },
    'outsider must not see the seeded tenant workspace',
  )),
  ...['restaurant-owner', 'manager', 'employee', 'runner'].map((actor) => scenario(
    `tenant-my-restaurants-${actor}`, 'tenant', actor, '/api/food/my/restaurants',
    { statusIn: [200], bodyContainsRunMarker: true },
  )),
  scenario('tenant-my-restaurants-outsider-customer', 'tenant', 'customer', '/api/food/my/restaurants',
    { statusIn: [200], bodyNotContainsRunMarker: true }),
  ...['restaurant-owner', 'manager', 'employee', 'runner'].map((actor) => scenario(
    `tenant-portal-${actor}`, 'tenant', actor, '/api/food/my/restaurants/{restaurantId}/portal',
    { statusIn: [200], bodyContainsRunMarker: true },
    'employee portal bootstrap must answer for linked tenant personas',
  )),
  scenario('tenant-portal-outsider-customer', 'tenant', 'customer',
    '/api/food/my/restaurants/{restaurantId}/portal',
    { statusIn: [401, 403, 404], bodyNotContainsRunMarker: true },
    'outsider must not open the tenant portal by direct id'),
  scenario('tenant-public-discovery-hidden', 'tenant', 'guest',
    '/api/food/restaurants?q={runMarker}&limit=50',
    { statusIn: [200], bodyNotContainsRunMarker: true },
    'internal_only seeded restaurant must never appear in public discovery'),
  scenario('manager-admin-denied', 'tenant', 'manager', '/api/admin/dashboard', { statusIn: [401, 403] }),
  scenario('employee-admin-denied', 'tenant', 'employee', '/api/admin/dashboard', { statusIn: [401, 403] }),
  scenario('business-admin-denied', 'tenant', 'business', '/api/admin/dashboard', { statusIn: [401, 403] }),
  scenario('station-admin-denied', 'tenant', 'station', '/api/admin/dashboard', { statusIn: [401, 403] }),
];

const SCENARIOS = Object.freeze([
  ...identityScenarios,
  ...permissionScenarios,
  ...moneyScenarios,
  ...notificationScenarios,
  ...tenantScenarios,
]);

function scenariosForGroups(groups) {
  if (!groups || groups.length === 0) return SCENARIOS;
  const wanted = new Set(groups);
  for (const group of wanted) {
    if (!GROUPS.includes(group)) throw new Error(`Unknown persona-matrix group: ${group}`);
  }
  return SCENARIOS.filter((s) => wanted.has(s.group));
}

// One group per six-hour slot, deterministic from the clock so any
// scheduler (cron, CI, manual) agrees on what is due.
function groupForSlot(date = new Date()) {
  const slot = Math.floor(date.getTime() / (6 * 60 * 60 * 1000));
  return GROUPS[((slot % GROUPS.length) + GROUPS.length) % GROUPS.length];
}

function validateScenarios(scenarios = SCENARIOS) {
  const personaIds = new Set(PERSONAS.map((p) => p.id));
  const seen = new Set();
  const problems = [];
  for (const s of scenarios) {
    if (seen.has(s.id)) problems.push(`duplicate scenario id: ${s.id}`);
    seen.add(s.id);
    if (!personaIds.has(s.actor)) problems.push(`${s.id}: unknown actor ${s.actor}`);
    if (!GROUPS.includes(s.group)) problems.push(`${s.id}: unknown group ${s.group}`);
    if (s.method !== 'GET' && s.mutation !== true) {
      problems.push(`${s.id}: non-GET scenario must be marked mutation:true`);
    }
    if (!Array.isArray(s.expect.statusIn) || s.expect.statusIn.length === 0) {
      problems.push(`${s.id}: expect.statusIn is required`);
    }
    for (const m of String(s.path).matchAll(/\{([^}]+)\}/g)) {
      const token = m[1];
      const known = token === 'runMarker' || token === 'restaurantId' || token === 'stationId'
        || /^notification:[a-z-]+$/.test(token) || /^businessId:[a-z-]+$/.test(token);
      if (!known) problems.push(`${s.id}: unknown path template {${token}}`);
    }
  }
  return problems;
}

module.exports = { GROUPS, SCENARIOS, scenariosForGroups, groupForSlot, validateScenarios };
