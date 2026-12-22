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
    { statusIn: [200], identityIsActor: true },
    'session isolation: /api/auth/me must return this persona, not a neighbour session',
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
    { statusIn: [200, 403], bodyNotContainsPersonaMarker: 'employee' },
    '403 acceptable until runner linkage is granted in the test tenant; never another persona data'),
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
];

// Tenant: operator surfaces answer for the tenant personas and refuse
// or stay empty for outsiders. Linkage-dependent legs accept the
// documented denial until the operator grants linkage in the tenant.
const tenantScenarios = [
  scenario('restaurant-owner-me', 'tenant', 'restaurant-owner', '/api/auth/me',
    { statusIn: [200], identityIsActor: true }),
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
  }
  return problems;
}

module.exports = { GROUPS, SCENARIOS, scenariosForGroups, groupForSlot, validateScenarios };
