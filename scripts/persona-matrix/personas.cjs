'use strict';

/**
 * Canonical seeded persona registry for the multi-persona matrix.
 *
 * Long-term system: one registry drives seeding, isolated sessions,
 * scenarios, and cleanup, so a new persona is added in exactly one place
 * and every leg (seed row, session, identity check, notification check,
 * cleanup) picks it up. See docs/persona-matrix.md.
 *
 * Safety shape:
 *  - Every seeded row is marked: emails live under MARKER_DOMAIN and
 *    carry the run id, business/restaurant/station/notification names
 *    carry marker(runId). Cleanup deletes only marked rows.
 *  - Person names stay clean two-word names because password login
 *    requires the digital-signature name to match the account name
 *    exactly (server/services/loginAgreementService.js). The marker
 *    therefore never goes in first_name/last_name.
 *  - No production credentials: passwords are generated per seed run
 *    and written only to the operator's manifest file (default /tmp).
 */

const crypto = require('crypto');

const MARKER_DOMAIN = 'persona-matrix.example.test';
const RUN_ID_RE = /^[a-z0-9][a-z0-9-]{2,40}$/;

// role = users.role value. Manager/employee/runner/station operators are
// ordinary accounts whose access comes from tenant linkage (progressive
// access), so their base role is 'customer'; business and restaurant
// owners operate through a helper account plus a businesses row, the
// same shape scripts/credit-isolated-seed.sql uses.
const PERSONAS = Object.freeze([
  { id: 'guest', locale: 'en', label: 'Guest', role: null, tenant: null,
    firstName: null, lastName: null,
    money: 'no account; every money surface must refuse',
    notifications: 'no inbox; notification surfaces must refuse' },
  { id: 'customer', locale: 'en', label: 'Customer', role: 'customer', tenant: null,
    firstName: 'Persona', lastName: 'Customer',
    money: 'own Credit account only; balance unchanged by read-only runs',
    notifications: 'own marked notification only, never customer-b marker' },
  { id: 'customer-b', locale: 'es', label: 'Customer B (wrong-person twin)', role: 'customer', tenant: null,
    firstName: 'Persona', lastName: 'Customerbee',
    money: 'own Credit account only; never customer account data',
    notifications: 'own marked notification only, never customer marker' },
  { id: 'helper', locale: 'fr', label: 'Helper', role: 'helper', tenant: null,
    firstName: 'Persona', lastName: 'Helper',
    money: 'no admin/financial surfaces',
    notifications: 'own marked notification only' },
  { id: 'business', locale: 'ht', label: 'Business owner', role: 'helper', tenant: 'business',
    firstName: 'Persona', lastName: 'Business',
    money: 'own business only',
    notifications: 'own marked notification only' },
  { id: 'restaurant-owner', locale: 'ar', label: 'Restaurant owner', role: 'helper', tenant: 'restaurant',
    firstName: 'Persona', lastName: 'Restaurantowner',
    money: 'own restaurant only; seeded restaurant stays draft (not orderable)',
    notifications: 'own marked notification only' },
  { id: 'manager', locale: 'en', label: 'Restaurant manager', role: 'customer', tenant: 'restaurant',
    firstName: 'Persona', lastName: 'Manager',
    money: 'no owner money surfaces without linkage grant',
    notifications: 'own marked notification only' },
  { id: 'employee', locale: 'es', label: 'Restaurant employee', role: 'customer', tenant: 'restaurant',
    firstName: 'Persona', lastName: 'Employee',
    money: 'no owner/manager money surfaces',
    notifications: 'own marked notification only' },
  { id: 'runner', locale: 'fr', label: 'Runner', role: 'customer', tenant: 'restaurant',
    firstName: 'Persona', lastName: 'Runner',
    money: 'own runner workspace only; no cash ledger mutation in read-only runs',
    notifications: 'own marked notification only' },
  { id: 'station', locale: 'ht', label: 'Credit station operator', role: 'customer', tenant: 'station',
    firstName: 'Persona', lastName: 'Station',
    money: 'own station only; seeded station pending_training with zero bond/inventory',
    notifications: 'own marked notification only' },
  { id: 'admin', locale: 'ar', label: 'Admin', role: 'admin', tenant: null,
    firstName: 'Persona', lastName: 'Admin',
    money: 'admin surfaces stay TOTP-gated until enrollment (seeded without TOTP on purpose)',
    notifications: 'own marked notification only' },
].map((p) => Object.freeze(p)));

const LOCALES = Object.freeze(['en', 'es', 'fr', 'ht', 'ar']);

const REQUIRED_PERSONA_IDS = Object.freeze([
  'guest', 'customer', 'helper', 'business', 'restaurant-owner',
  'manager', 'employee', 'runner', 'station', 'admin',
]);

function assertRunId(runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) {
    throw new Error(`Invalid persona-matrix run id: ${JSON.stringify(runId)} (want ${RUN_ID_RE})`);
  }
  return runId;
}

function marker(runId) {
  return `[persona-matrix:${assertRunId(runId)}]`;
}

function personaById(id) {
  const persona = PERSONAS.find((p) => p.id === id);
  if (!persona) throw new Error(`Unknown persona: ${id}`);
  return persona;
}

function authenticatedPersonas() {
  return PERSONAS.filter((p) => p.role !== null);
}

function personaEmail(runId, personaId) {
  personaById(personaId);
  return `${assertRunId(runId)}.${personaId}@${MARKER_DOMAIN}`;
}

// Deterministic UUID per (runId, persona) so re-seeding the same run is
// idempotent and cleanup/manifests agree without a lookup table.
function personaUserId(runId, personaId) {
  personaById(personaId);
  const hex = crypto.createHash('sha256')
    .update(`persona-matrix:${assertRunId(runId)}:${personaId}`)
    .digest('hex');
  return [
    hex.slice(0, 8), hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

function agreementName(personaId) {
  const p = personaById(personaId);
  if (!p.firstName) throw new Error(`Persona ${personaId} has no account name (guest)`);
  return `${p.firstName} ${p.lastName}`;
}

module.exports = {
  MARKER_DOMAIN,
  LOCALES,
  RUN_ID_RE,
  PERSONAS,
  REQUIRED_PERSONA_IDS,
  assertRunId,
  marker,
  personaById,
  authenticatedPersonas,
  personaEmail,
  personaUserId,
  agreementName,
};
