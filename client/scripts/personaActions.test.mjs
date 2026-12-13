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

test('sticky registry yields while a page bar is registered', () => {
  assert.equal(hasPageStickyBar(), false);
  const unregister = registerStickyBar('book');
  assert.equal(hasPageStickyBar(), true);
  unregister();
  assert.equal(hasPageStickyBar(), false);
});
