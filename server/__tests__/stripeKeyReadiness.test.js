'use strict';

// Gate: every Stripe API call in server/ maps to the restricted-key
// permission matrix, so new Stripe usage cannot silently outgrow the
// least-privilege key provisioned in the console. Readiness verdicts
// are env-shape only and never echo a value.

const fs = require('fs');
const path = require('path');
const {
  PERMISSION_MATRIX, MAPPED_OPERATIONS, RAW_SURFACES,
  classifyStripeKey, evaluateStripeKeyReadiness,
} = require('../services/stripeKeyReadiness');

// Broad Stripe namespace list: a future call into any of these must be
// added to the matrix (and the console key) before it can ship.
const NAMESPACES = [
  'paymentIntents', 'checkout', 'accounts', 'accountLinks', 'transfers',
  'payouts', 'refunds', 'charges', 'customers', 'subscriptions', 'prices',
  'products', 'invoices', 'paymentMethods', 'setupIntents', 'billingPortal',
  'identity', 'financialConnections', 'terminal', 'events', 'balance',
  'webhooks', 'tax', 'disputes', 'coupons', 'promotionCodes', 'paymentLinks',
  'ephemeralKeys', 'tokens', 'files', 'reviews', 'radar', 'treasury',
  'issuing', 'capital', 'climate', 'reporting', 'sigma', 'billing',
  'entitlements', 'apps', 'oauth', 'paymentMethodDomains', 'mandates',
];

function serverFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' || entry.name === 'node_modules'
        ? [] : serverFiles(full);
    }
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

test('every Stripe call in server/ is in the permission matrix', () => {
  const root = path.join(__dirname, '..');
  const unmapped = new Set();
  const nsPattern = new RegExp(
    `\\.(${NAMESPACES.join('|')})\\.([a-zA-Z]+)(?:\\.([a-zA-Z]+))?\\s*\\(`, 'g',
  );
  const clientPattern = /\bstripe\w*\.([a-zA-Z]+)(?:\.([a-zA-Z]+))?\.([a-zA-Z]+)\s*\(/g;
  for (const file of serverFiles(root)) {
    const source = fs.readFileSync(file, 'utf8');
    for (const m of source.matchAll(nsPattern)) {
      // Plain array/object methods on same-named locals are not Stripe.
      if (['map', 'find', 'filter', 'push', 'reduce', 'includes', 'some',
        'every', 'forEach', 'length', 'keys', 'values', 'entries', 'get',
        'set', 'has', 'delete', 'add', 'join', 'slice', 'sort', 'flatMap',
        'findIndex', 'at', 'count'].includes(m[3] || m[2])) continue;
      const op = m[3] ? `${m[1]}.${m[2]}.${m[3]}` : `${m[1]}.${m[2]}`;
      if (!MAPPED_OPERATIONS.has(op)) unmapped.add(`${op} (${path.relative(root, file)})`);
    }
    for (const m of source.matchAll(clientPattern)) {
      const op = m[2] ? `${m[1]}.${m[2]}.${m[3]}` : `${m[1]}.${m[3]}`;
      if (!MAPPED_OPERATIONS.has(op)) unmapped.add(`${op} (${path.relative(root, file)})`);
    }
  }
  expect([...unmapped]).toEqual([]);
});

test('matrix rows carry a console permission and minimum access', () => {
  for (const row of PERMISSION_MATRIX) {
    expect(row.permission).toBeTruthy();
    expect(['read', 'write']).toContain(row.access);
    expect(row.operations.length).toBeGreaterThan(0);
  }
  // OAuth surfaces that cannot run on a restricted key stay flagged.
  expect(RAW_SURFACES.filter((s) => !s.restrictedKeyOk).map((s) => s.id))
    .toEqual(['connect_oauth_token', 'connect_oauth_deauthorize']);
});

test('classify never echoes the value', () => {
  expect(classifyStripeKey('rk_live_secretvalue')).toEqual({ kind: 'restricted', mode: 'live' });
  expect(classifyStripeKey('sk_test_x')).toEqual({ kind: 'secret', mode: 'test' });
  expect(classifyStripeKey('pk_live_x')).toEqual({ kind: 'publishable', mode: 'live' });
  expect(classifyStripeKey('')).toEqual({ kind: 'missing', mode: 'unknown' });
  expect(classifyStripeKey('garbage')).toEqual({ kind: 'unknown', mode: 'unknown' });
});

const companion = {
  STRIPE_PUBLISHABLE_KEY: 'pk_live_x',
  STRIPE_WEBHOOK_SECRET: 'whsec_x',
};

test('readiness verdicts', () => {
  expect(evaluateStripeKeyReadiness({}).verdict).toBe('unconfigured');
  expect(evaluateStripeKeyReadiness({ STRIPE_SECRET_KEY: 'sk_live_x', ...companion }).verdict)
    .toBe('full_secret');
  expect(evaluateStripeKeyReadiness({ STRIPE_SECRET_KEY: 'rk_live_x', ...companion }).verdict)
    .toBe('restricted_ready');
  const partial = evaluateStripeKeyReadiness({
    STRIPE_SECRET_KEY: 'rk_live_x', ...companion, STRIPE_CLIENT_ID: 'ca_x',
  });
  expect(partial.verdict).toBe('restricted_partial');
  expect(partial.issues).toContain('connect_oauth_needs_full_secret_in_stripe_client_secret');
  expect(evaluateStripeKeyReadiness({
    STRIPE_SECRET_KEY: 'rk_live_x', ...companion,
    STRIPE_CLIENT_ID: 'ca_x', STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_y',
    STRIPE_CLIENT_SECRET: 'sk_live_oauth_only',
  }).verdict).toBe('restricted_ready');
  expect(evaluateStripeKeyReadiness({ STRIPE_SECRET_KEY: 'pk_live_x', ...companion }).verdict)
    .toBe('blocked');
  const mismatch = evaluateStripeKeyReadiness({
    STRIPE_SECRET_KEY: 'rk_test_x', ...companion,
  });
  expect(mismatch.verdict).toBe('blocked');
  expect(mismatch.issues).toContain('key_mode_mismatch');
  expect(JSON.stringify(mismatch)).not.toContain('rk_test_x');
});
