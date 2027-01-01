'use strict';

// Stripe restricted-key readiness (2026-12-21 checkpoint).
// Long-term system: the app runs on a least-privilege restricted key
// (rk_live_/rk_test_) instead of the full secret key, so a leaked app
// credential cannot read or move anything outside the surfaces below.
// This module is the permission matrix of record: every Stripe API call
// in server/ must map to one row, and the gate test
// (__tests__/stripeKeyReadiness.test.js) scans the codebase and fails on
// any unmapped resource, so new Stripe usage cannot silently outgrow the
// key Emile provisions in the Stripe console. Deletes: key-presence-only
// payments health, and the assumption that STRIPE_SECRET_KEY is a full
// secret. No console, secret, deploy, or live-money action here: the
// evaluator is pure env-shape classification and never returns a value.
//
// Console provisioning (Emile domain, docs/stripe-restricted-key-readiness.md):
// create the restricted key with exactly the Write/Read rows below, test
// mode first, then swap STRIPE_SECRET_KEY. Two surfaces cannot run on a
// restricted key and are flagged, never silently broken:
//  - Connect OAuth token exchange/deauthorize: Stripe requires the full
//    secret key as client_secret / bearer. Keep it in STRIPE_CLIENT_SECRET
//    (separate from the app key) or OAuth onboarding stays on sk_.
//  - Webhook signature verification is local (whsec_ secrets), no key
//    permission, listed so nobody grants it one.

const PERMISSION_MATRIX = Object.freeze([
  // resource: SDK namespace path. permission: Stripe console label.
  // access: minimum grant. operations: SDK methods used in server/.
  { resource: 'paymentIntents', permission: 'PaymentIntents', access: 'write', operations: ['create', 'retrieve', 'update', 'cancel', 'capture', 'list', 'search'] },
  { resource: 'checkout.sessions', permission: 'Checkout Sessions', access: 'write', operations: ['create', 'retrieve', 'expire'] },
  { resource: 'refunds', permission: 'Refunds', access: 'write', operations: ['create', 'retrieve'] },
  { resource: 'charges', permission: 'Charges', access: 'read', operations: ['retrieve'] },
  { resource: 'customers', permission: 'Customers', access: 'write', operations: ['create', 'list', 'listPaymentMethods'] },
  { resource: 'paymentMethods', permission: 'PaymentMethods', access: 'write', operations: ['list', 'retrieve', 'detach'] },
  { resource: 'setupIntents', permission: 'SetupIntents', access: 'write', operations: ['create', 'retrieve'] },
  { resource: 'subscriptions', permission: 'Subscriptions', access: 'write', operations: ['retrieve', 'update', 'cancel'] },
  { resource: 'prices', permission: 'Prices', access: 'write', operations: ['create', 'retrieve', 'update'] },
  { resource: 'invoices', permission: 'Invoices', access: 'read', operations: ['list'] },
  { resource: 'billingPortal.sessions', permission: 'Billing Portal', access: 'write', operations: ['create'] },
  { resource: 'accounts', permission: 'Connect Accounts', access: 'write', operations: ['create', 'retrieve', 'del', 'createLoginLink'], connect: true },
  { resource: 'accountLinks', permission: 'Account Links', access: 'write', operations: ['create'], connect: true },
  { resource: 'transfers', permission: 'Transfers', access: 'write', operations: ['create', 'retrieve', 'list', 'createReversal', 'listReversals'], connect: true },
  { resource: 'payouts', permission: 'Payouts', access: 'write', operations: ['create', 'list'], connect: true },
  { resource: 'balance', permission: 'Balance', access: 'read', operations: ['retrieve'] },
  { resource: 'events', permission: 'Events', access: 'read', operations: ['retrieve'] },
  { resource: 'disputes', permission: 'Disputes', access: 'write', operations: ['update'] },
  { resource: 'identity.verificationSessions', permission: 'Identity Verification Sessions', access: 'write', operations: ['create'] },
  { resource: 'financialConnections.sessions', permission: 'Financial Connections Sessions', access: 'write', operations: ['create', 'retrieve'] },
  { resource: 'terminal.connectionTokens', permission: 'Terminal Connection Tokens', access: 'write', operations: ['create'] },
].map((row) => Object.freeze({ ...row, operations: Object.freeze([...row.operations]) })));

// Local-only SDK surface: no API permission exists or is needed.
const LOCAL_ONLY = Object.freeze([
  { resource: 'webhooks', operations: Object.freeze(['constructEvent', 'generateTestHeaderString']) },
]);

// Raw HTTPS surfaces outside the SDK (businessIntegrationsController).
const RAW_SURFACES = Object.freeze([
  { id: 'connect_oauth_token', restrictedKeyOk: false, note: 'OAuth code exchange requires the full secret key as client_secret; keep it in STRIPE_CLIENT_SECRET, never the app restricted key.' },
  { id: 'connect_oauth_deauthorize', restrictedKeyOk: false, note: 'Deauthorize bearer must be the full secret key; same STRIPE_CLIENT_SECRET custody.' },
  { id: 'connect_account_retrieve_raw', restrictedKeyOk: true, note: 'GET /v1/accounts/:id rides the Connect Accounts read grant.' },
]);

// Immutable lookup derived once from the frozen matrix above: built in a
// single expression, never mutated after module load, so it is a constant
// rather than process state (processStateInventory gate).
const MAPPED_OPERATIONS = new Set(
  [...PERMISSION_MATRIX, ...LOCAL_ONLY].flatMap((row) =>
    row.operations.map((op) => `${row.resource}.${op}`))
);

function classifyStripeKey(value) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return { kind: 'missing', mode: 'unknown' };
  const match = v.match(/^(sk|rk|pk)_(live|test)_/);
  if (!match) return { kind: 'unknown', mode: 'unknown' };
  const kind = { sk: 'secret', rk: 'restricted', pk: 'publishable' }[match[1]];
  return { kind, mode: match[2] };
}

function present(env, name) {
  return typeof env?.[name] === 'string' && env[name].trim().length > 0;
}

// Pure readiness verdict from env shape only. Issues are stable codes,
// never values. verdict:
//  unconfigured        no app key at all
//  blocked             a shape that cannot work (pk_ in the secret slot,
//                      test/live mismatch, malformed key)
//  full_secret         works today, not yet least-privilege
//  restricted_ready    rk_ in place and every companion secret present
//  restricted_partial  rk_ in place but a companion surface would break
function evaluateStripeKeyReadiness(env = process.env) {
  const appKey = classifyStripeKey(env?.STRIPE_SECRET_KEY);
  const publishable = classifyStripeKey(env?.STRIPE_PUBLISHABLE_KEY);
  const clientSecret = classifyStripeKey(env?.STRIPE_CLIENT_SECRET);
  const issues = [];

  if (appKey.kind === 'missing') {
    return { verdict: 'unconfigured', appKey, publishable, issues: ['stripe_secret_key_missing'] };
  }
  if (appKey.kind === 'publishable') issues.push('publishable_key_in_secret_slot');
  if (appKey.kind === 'unknown') issues.push('stripe_secret_key_malformed');
  if (publishable.kind === 'missing') issues.push('publishable_key_missing');
  else if (publishable.kind !== 'publishable') issues.push('publishable_key_malformed');
  else if (appKey.mode !== 'unknown' && publishable.mode !== appKey.mode) {
    issues.push('key_mode_mismatch');
  }
  if (!present(env, 'STRIPE_WEBHOOK_SECRET')) issues.push('webhook_secret_missing');
  if (present(env, 'STRIPE_CLIENT_ID') && !present(env, 'STRIPE_CONNECT_WEBHOOK_SECRET')) {
    issues.push('connect_webhook_secret_missing');
  }
  // OAuth exchange needs a full secret somewhere: STRIPE_CLIENT_SECRET
  // holding sk_, or (today) the app key itself being sk_.
  const oauthSecretReady = clientSecret.kind === 'secret' || appKey.kind === 'secret';
  if (present(env, 'STRIPE_CLIENT_ID') && !oauthSecretReady) {
    issues.push('connect_oauth_needs_full_secret_in_stripe_client_secret');
  }

  const blocking = issues.some((code) => [
    'publishable_key_in_secret_slot', 'stripe_secret_key_malformed', 'key_mode_mismatch',
  ].includes(code));
  let verdict;
  if (blocking) verdict = 'blocked';
  else if (appKey.kind === 'secret') verdict = 'full_secret';
  else if (issues.length === 0) verdict = 'restricted_ready';
  else verdict = 'restricted_partial';
  return { verdict, appKey, publishable, issues };
}

module.exports = {
  PERMISSION_MATRIX,
  LOCAL_ONLY,
  RAW_SURFACES,
  MAPPED_OPERATIONS,
  classifyStripeKey,
  evaluateStripeKeyReadiness,
};
