import test from 'node:test';
import assert from 'node:assert/strict';
import {
  derivePersonaActions,
  personaContextForPath,
  readLastPersonaContext,
  writeLastPersonaContext,
} from '../src/utils/personaActions.js';
import {
  hasPageStickyBar,
  registerStickyBar,
} from '../src/utils/stickyBarRegistry.js';
import {
  EMPTY_NEEDS_ATTENTION,
  normalizeNeedsAttention,
} from '../src/utils/needsAttention.js';

const customer = { access: { personal: ['customer'], organizations: [], locations: [] } };
const helper = { access: { personal: ['customer', 'helper.offer_services'], organizations: [], locations: [] } };
const restaurant = {
  access: {
    personal: ['customer', 'restaurant.own'],
    organizations: [{ id: 7, role: 'owner' }],
    locations: [{ restaurantId: 9, businessId: 7, role: 'owner' }],
  },
};

test('cold start is the customer pair', () => {
  const actions = derivePersonaActions({ projection: customer });
  assert.equal(actions.persona, 'customer');
  assert.equal(actions.primary.labelKey, 'nav.findAHelper');
  assert.equal(actions.secondary.labelKey, 'nav.postJob');
});

test('most recently used context wins when still available', () => {
  const actions = derivePersonaActions({ projection: helper, lastContext: 'helper' });
  assert.equal(actions.persona, 'helper');
  assert.equal(actions.primary.to, '/jobs');
  assert.equal(actions.secondary.to, '/helper-dashboard');
  const stale = derivePersonaActions({ projection: customer, lastContext: 'helper' });
  assert.equal(stale.persona, 'customer');
});

test('restaurant pair uses the approved dashboard label', () => {
  const actions = derivePersonaActions({ projection: restaurant, lastContext: 'restaurant' });
  assert.equal(actions.primary.labelKey, 'nav.foodOrders');
  assert.equal(actions.secondary.labelKey, 'nav.restaurantDashboard');
});

test('needs-attention priority: orders, payment, confirmation, application', () => {
  const all = derivePersonaActions({
    projection: helper,
    lastContext: 'helper',
    needsAttention: {
      application: { count: 1, to: '/settings/access' },
      confirmation: { count: 1, to: '/my-jobs' },
      payment: { count: 2, to: '/dashboard' },
      ordersRequests: { count: 3, to: '/helper-dashboard' },
    },
  });
  assert.equal(all.takeover.attention, 'ordersRequests');
  assert.equal(all.primary.badge, 3);
  const applicationOnly = derivePersonaActions({
    projection: customer,
    needsAttention: { application: { count: 1, to: '/settings/access' } },
  });
  assert.equal(applicationOnly.takeover.attention, 'application');
  const notCompletable = derivePersonaActions({
    projection: customer,
    needsAttention: { payment: { count: 2, to: null } },
  });
  assert.equal(notCompletable.takeover, null);
});

test('secondary carries the quiet unread badge', () => {
  const actions = derivePersonaActions({ projection: customer, unreadMessages: 4 });
  assert.equal(actions.secondary.badge, 4);
});

test('last context storage is account scoped and validated', () => {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };
  writeLastPersonaContext(storage, 'u1', 'helper');
  assert.equal(readLastPersonaContext(storage, 'u1'), 'helper');
  assert.equal(readLastPersonaContext(storage, 'u2'), null);
  writeLastPersonaContext(storage, 'u1', 'bogus');
  assert.equal(readLastPersonaContext(storage, 'u1'), 'helper');
  assert.equal(personaContextForPath('/helper-dashboard'), 'helper');
  assert.equal(personaContextForPath('/restaurants/merchant'), 'restaurant');
  assert.equal(personaContextForPath('/'), null);
});

// D-2093: the aggregate payload contract. Only a positive integer
// count with a same-app destination may take over the primary slot.
test('needs-attention payload normalization fails closed', () => {
  assert.deepEqual(normalizeNeedsAttention(null), EMPTY_NEEDS_ATTENTION);
  assert.deepEqual(normalizeNeedsAttention('nope'), EMPTY_NEEDS_ATTENTION);
  const normalized = normalizeNeedsAttention({
    ordersRequests: { count: 3, to: '/restaurants/merchant' },
    payment: { count: 1, to: 'https://example.com/payouts' },
    confirmation: { count: 0, to: '/my-jobs' },
    application: { count: 9, to: '/settings/access' },
  });
  assert.deepEqual(normalized.ordersRequests, { count: 3, to: '/restaurants/merchant' });
  assert.deepEqual(normalized.payment, { count: 0, to: null });
  assert.deepEqual(normalized.confirmation, { count: 0, to: null });
  assert.equal('application' in normalized, false);
  const fractional = normalizeNeedsAttention({
    payment: { count: 1.5, to: '/helper/payouts' },
    confirmation: { count: -1, to: '/my-jobs' },
    ordersRequests: { count: 2, to: '//example.com' },
  });
  assert.deepEqual(fractional, {
    ordersRequests: { count: 0, to: null },
    payment: { count: 0, to: null },
    confirmation: { count: 0, to: null },
  });
});

test('aggregate classes feed the takeover in priority order', () => {
  const needsAttention = {
    ...normalizeNeedsAttention({
      ordersRequests: { count: 0, to: '/restaurants/merchant' },
      payment: { count: 1, to: '/helper/payouts' },
      confirmation: { count: 2, to: '/my-jobs' },
    }),
    application: { count: 1, to: '/settings/access' },
  };
  const actions = derivePersonaActions({ projection: helper, lastContext: 'helper', needsAttention });
  assert.equal(actions.takeover.attention, 'payment');
  assert.equal(actions.primary.to, '/helper/payouts');
});

test('sticky registry yields while a page bar is registered', () => {
  assert.equal(hasPageStickyBar(), false);
  const unregister = registerStickyBar('book');
  assert.equal(hasPageStickyBar(), true);
  unregister();
  assert.equal(hasPageStickyBar(), false);
});
