'use strict';

const crypto = require('node:crypto');
const { isPracticeMode } = require('./runtime');

const records = new Map();
const idempotencyKeys = new Map();
const MAX_RECORDS = 10_000;
const MAX_IDEMPOTENCY_KEYS = 10_000;
let singleton = null;

function practiceOrigin() {
  try { return new URL(process.env.PRACTICE_APP_URL || process.env.CLIENT_URL).origin; } catch { return 'https://practice.invalid'; }
}

function simulatedRecord(resource, params = {}, id = null) {
  const name = String(resource || 'object').split('.').filter(Boolean).pop() || 'object';
  const prefix = ({
    paymentIntents: 'pi', checkout: 'cs', sessions: 'cs', transfers: 'tr', payouts: 'po',
    accounts: 'acct', customers: 'cus', refunds: 're', setupIntents: 'seti',
  })[name] || 'practice';
  const objectId = id || `${prefix}_practice_${crypto.randomUUID().replace(/-/g, '')}`;
  const record = {
    id: objectId,
    object: name,
    status: 'succeeded',
    livemode: false,
    amount: params.amount,
    currency: params.currency || 'usd',
    metadata: params.metadata || {},
    charges_enabled: true,
    payouts_enabled: true,
    details_submitted: true,
    onboarding_complete: true,
    client_secret: `${objectId}_secret_practice`,
    url: `${practiceOrigin()}/practice/home?simulated=${encodeURIComponent(name)}`,
    payment_status: 'paid',
    checkout_url: `${practiceOrigin()}/practice/home?simulated=payment`,
    created: Math.floor(Date.now() / 1000),
  };
  records.set(objectId, record);
  while (records.size > MAX_RECORDS) records.delete(records.keys().next().value);
  return record;
}

function makeNamespace(path = []) {
  return new Proxy(function practiceStripeNamespace() {}, {
    get(_target, property) {
      if (property === 'then') return undefined;
      if (property === 'toJSON') return () => `[PracticeStripe ${path.join('.')}]`;
      if (property === Symbol.toStringTag) return 'PracticeStripeNamespace';
      if (property === 'constructEvent') {
        return () => { throw Object.assign(new Error('Stripe webhooks are disabled in practice mode'), { code: 'practice_stripe_webhooks_disabled' }); };
      }
      const operation = String(property);
      if (['create', 'retrieve', 'update', 'del', 'cancel', 'confirm', 'capture', 'expire', 'createLoginLink'].includes(operation)) {
        return async (...args) => {
          const resource = path.join('.');
          const params = args[0] && typeof args[0] === 'object' ? args[0] : {};
          const idempotencyKey = operation === 'create' ? args[1]?.idempotencyKey : null;
          const stableKey = idempotencyKey ? `${resource}:${idempotencyKey}` : null;
          if (stableKey && idempotencyKeys.has(stableKey)) {
            const existing = records.get(idempotencyKeys.get(stableKey));
            if (existing) return { ...existing };
          }
          const id = operation === 'retrieve' || operation === 'update' || operation === 'del'
            ? String(args[0] || '')
            : null;
          if (operation === 'del') return { id, object: resource, deleted: true, livemode: false };
          if (operation === 'retrieve' && records.has(id)) return { ...records.get(id) };
          if (operation === 'update' && records.has(id)) {
            const updated = { ...records.get(id), ...params };
            records.set(id, updated);
            return updated;
          }
          const record = simulatedRecord(resource, operation === 'retrieve' ? {} : params, id || null);
          if (stableKey) {
            idempotencyKeys.set(stableKey, record.id);
            while (idempotencyKeys.size > MAX_IDEMPOTENCY_KEYS) {
              idempotencyKeys.delete(idempotencyKeys.keys().next().value);
            }
          }
          if (operation === 'cancel') record.status = 'canceled';
          if (resource.endsWith('checkout.sessions')) {
            record.status = 'complete';
            record.payment_status = 'paid';
          }
          if (resource.endsWith('accounts')) {
            record.type = params.type || 'express';
            record.country = params.country || 'US';
          }
          if (resource.endsWith('accountLinks')) {
            record.url = `${practiceOrigin()}/practice/home?simulated=connect`;
            record.expires_at = Math.floor(Date.now() / 1000) + 3600;
          }
          if (resource.endsWith('balance')) {
            record.available = [{ amount: 5000, currency: 'usd' }];
            record.instant_available = [{ amount: 5000, currency: 'usd' }];
          }
          if (resource.endsWith('paymentIntents')) {
            if (operation !== 'cancel') record.status = 'succeeded';
            record.amount_received = Number(params.amount || 0);
          }
          return record;
        };
      }
      if (operation === 'list' || operation === 'search') {
        return async () => ({ data: [], has_more: false, object: 'list' });
      }
      return makeNamespace([...path, operation]);
    },
  });
}

function getStripeClient() {
  if (process.env.STRIPE_SECRET_KEY) return require('stripe')(process.env.STRIPE_SECRET_KEY);
  if (!isPracticeMode()) return null;
  if (!singleton) singleton = makeNamespace();
  return singleton;
}

module.exports = { getStripeClient };
