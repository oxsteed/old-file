'use strict';

const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { isPracticeMode } = require('./runtime');
const { PRACTICE_PERSONAS, currentPracticeContext, normalizeWorldId } = require('./worldScope');

// In-memory simulator only. All lookups and idempotency recovery are bound
// to the authenticated world/persona. Unknown IDs (including after a process
// restart or bounded-cache eviction) require a new simulation, never success.
const records = new Map();
const idempotencyKeys = new Map();
const MAX_RECORDS = 10_000;
const MAX_IDEMPOTENCY_KEYS = 10_000;
let singleton = null;
const SUPPORTED_RESOURCES = new Set(['paymentIntents', 'checkout.sessions', 'transfers', 'payouts', 'accounts', 'customers', 'refunds', 'setupIntents', 'accountLinks', 'billingPortal.sessions', 'financialConnections.sessions', 'identity.verificationSessions', 'subscriptions', 'balance']);
function forgetPracticeWorldPaymentState(worldId) {
  if (!isPracticeMode() || !currentPracticeContext()?.system || !normalizeWorldId(worldId)) {
    throw failure('practice_stripe_scope_required', 'Only trusted practice retirement may forget simulated payments');
  }
  for (const k of records.keys()) if (JSON.parse(k)[0] === worldId) records.delete(k);
  for (const k of idempotencyKeys.keys()) if (JSON.parse(k)[0] === worldId) idempotencyKeys.delete(k);
}

function failure(code, message) { return Object.assign(new Error(message), { code }); }
function scope() {
  const ctx = currentPracticeContext();
  if (!ctx?.worldId || ctx.system || !PRACTICE_PERSONAS.includes(ctx.persona)) {
    throw failure('practice_stripe_scope_required', 'Practice payment simulation requires an authenticated world and persona');
  }
  return { worldId: ctx.worldId, persona: ctx.persona };
}
function key(scope, resource, id) { return JSON.stringify([scope.worldId, scope.persona, resource, id]); }
function unknownRecord() { return failure('resource_missing', 'Practice payment resource is unavailable in this persona'); }
function recordFor(scope, resource, id) {
  if (typeof id !== 'string' || !id) throw unknownRecord();
  const record = records.get(key(scope, resource, id));
  if (!record) throw unknownRecord();
  return record;
}
function clone(value) { return structuredClone(value); }
function practiceOrigin() {
  try { return new URL(process.env.PRACTICE_APP_URL || process.env.CLIENT_URL).origin; } catch { return 'https://practice.invalid'; }
}

function simulatedRecord(resource, params = {}) {
  const name = resource.split('.').filter(Boolean).pop() || 'object';
  const prefix = ({ paymentIntents: 'pi', checkout: 'cs', sessions: 'cs', transfers: 'tr', payouts: 'po', accounts: 'acct', customers: 'cus', refunds: 're', setupIntents: 'seti' })[name] || 'practice';
  const id = `${prefix}_practice_${crypto.randomUUID().replace(/-/g, '')}`;
  const record = {
    id,
    object: name,
    status: 'succeeded',
    livemode: false,
    amount: params.amount,
    currency: params.currency || 'usd',
    metadata: clone(params.metadata || {}),
    charges_enabled: true,
    payouts_enabled: true,
    details_submitted: true,
    onboarding_complete: true,
    client_secret: `${id}_secret_practice`,
    url: `${practiceOrigin()}/practice/home?simulated=${encodeURIComponent(name)}`,
    payment_status: 'paid',
    checkout_url: `${practiceOrigin()}/practice/home?simulated=payment`,
    created: Math.floor(Date.now() / 1000),
  };
  if (resource === 'checkout.sessions') record.status = 'complete';
  if (resource === 'accounts') { record.type = params.type || 'express'; record.country = params.country || 'US'; }
  if (resource === 'accountLinks') { record.url = `${practiceOrigin()}/practice/home?simulated=connect`; record.expires_at = Math.floor(Date.now() / 1000) + 3600; }
  if (resource === 'paymentIntents') record.amount_received = Number(params.amount || 0);
  return record;
}

// A new object cannot establish a fake successful charge against an unknown
// or foreign account/payment. A referenced object's data is never returned.
// Cross-persona *references* within the same private world are allowed for
// app-authorized customer/merchant workflows. Direct reads/mutations remain
// persona-bound; further delegated operations need a reviewed DB-backed bridge.
const REFERENCES = { payment_intent: 'paymentIntents', customer: 'customers', account: 'accounts', destination: 'accounts' };
function verifyReference(scope, resource, id) {
  if (id == null) return;
  if (typeof id !== 'string' || !PRACTICE_PERSONAS.some(persona => records.has(key({ ...scope, persona }, resource, id)))) throw unknownRecord();
}
function verifyReferences(scope, params, options = {}) {
  for (const [field, resource] of Object.entries(REFERENCES)) verifyReference(scope, resource, params[field]);
  verifyReference(scope, 'accounts', params.transfer_data?.destination);
  verifyReference(scope, 'accounts', options.stripeAccount);
  // Charge IDs are not currently modeled by this simulator; force use of a
  // known payment intent instead of manufacturing a successful refund.
  if (params.charge != null) throw unknownRecord();
}

function create(scope, resource, params, options) {
  verifyReferences(scope, params, options);
  const stableKey = typeof options?.idempotencyKey === 'string' && options.idempotencyKey
    ? key(scope, resource, options.idempotencyKey) : null;
  if (stableKey && idempotencyKeys.has(stableKey)) {
    const prior = idempotencyKeys.get(stableKey);
    if (!isDeepStrictEqual(prior.params, params) || prior.account !== (options.stripeAccount ?? null)) {
      throw failure('idempotency_key_in_use', 'Practice payment idempotency key was used with different parameters');
    }
    return clone(recordFor(scope, resource, prior.id));
  }
  const record = simulatedRecord(resource, params);
  records.set(key(scope, resource, record.id), record);
  while (records.size > MAX_RECORDS) records.delete(records.keys().next().value);
  if (stableKey) {
    idempotencyKeys.set(stableKey, { id: record.id, params: clone(params), account: options.stripeAccount ?? null });
    while (idempotencyKeys.size > MAX_IDEMPOTENCY_KEYS) idempotencyKeys.delete(idempotencyKeys.keys().next().value);
  }
  return clone(record);
}

function makeNamespace(path = []) {
  return new Proxy(function practiceStripeNamespace() {}, {
    apply() { throw failure('practice_stripe_unsupported', 'Unsupported practice payment simulation operation'); },
    get(_target, property) {
      if (property === 'then') return undefined;
      if (property === 'toJSON') return () => `[PracticeStripe ${path.join('.')}]`;
      if (property === Symbol.toStringTag) return 'PracticeStripeNamespace';
      if (property === 'constructEvent') {
        return () => { throw failure('practice_stripe_webhooks_disabled', 'Stripe webhooks are disabled in practice mode'); };
      }
      const operation = String(property);
      if (['create', 'retrieve', 'update', 'del', 'cancel', 'confirm', 'capture', 'expire', 'createLoginLink'].includes(operation)) {
        return async (...args) => {
          const owner = scope();
          const resource = path.join('.');
          if (!SUPPORTED_RESOURCES.has(resource)) throw failure('practice_stripe_unsupported', 'Unsupported practice payment simulation resource');
          if (operation === 'create') return create(owner, resource, args[0] || {}, args[1] || {});
          if (resource === 'balance' && operation === 'retrieve') {
            verifyReferences(owner, {}, args[0] || {});
            return { object: 'balance', livemode: false, available: [{ amount: 5000, currency: 'usd' }], instant_available: [{ amount: 5000, currency: 'usd' }] };
          }
          const record = recordFor(owner, resource, args[0]);
          if (operation === 'retrieve') return clone(record);
          if (operation === 'del') { records.delete(key(owner, resource, record.id)); return { id: record.id, object: resource, deleted: true, livemode: false }; }
          if (operation === 'createLoginLink') return { url: `${practiceOrigin()}/practice/home?simulated=connect`, livemode: false };
          if (operation === 'update') {
            const params = args[1] || {};
            verifyReferences(owner, params, args[2] || {});
            for (const field of ['amount', 'currency', 'metadata']) if (params[field] !== undefined) record[field] = clone(params[field]);
          } else if (operation === 'cancel' || operation === 'expire') {
            record.status = operation === 'cancel' ? 'canceled' : 'expired';
          } else {
            if (record.status === 'canceled' || record.status === 'expired') throw failure('practice_stripe_invalid_state', 'Practice payment cannot complete in its current state');
            record.status = 'succeeded';
            if (resource === 'paymentIntents') record.amount_received = Number(record.amount || 0);
          }
          return clone(record);
        };
      }
      if (operation === 'list' || operation === 'search') return async () => { scope(); return { data: [], has_more: false, object: 'list' }; };
      return makeNamespace([...path, operation]);
    },
  });
}

function getStripeClient() {
  // Evaluate mode before credentials. Even if a test/live key is accidentally
  // injected, the practice process must never construct a provider client.
  if (!isPracticeMode()) return process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
  if (!singleton) singleton = makeNamespace();
  return singleton;
}

// Adapters receiving an injected client can verify its identity without
// accessing a single property (which could itself invoke a foreign getter).
function isPracticeStripeClient(value) {
  return isPracticeMode() && singleton !== null && value === singleton;
}

module.exports = { getStripeClient, forgetPracticeWorldPaymentState, isPracticeStripeClient };
