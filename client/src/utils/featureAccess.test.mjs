// Invite-only visibility: unseen unless invited, across nav, search
// (palette/Discover share navLinkVisible) and the direct route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decideRoute, filterNavItems, navLinkVisible } from './featureAccess.js';
import { buildPaletteIndex } from './paletteIndex.js';

const routes = [{ key: 'creditWallet', routes: ['/oxsteed-credit'], allow: [] }];
const uninvited = {
  loading: false,
  routes,
  sectorRoutes: [],
  features: { creditWallet: { level: 'off', allowed: false, reason: 'off', visible: false } },
  sectors: {},
};
// Even if a stale server payload still says invite_only, the client hides it.
const uninvitedRaw = {
  ...uninvited,
  features: { creditWallet: { level: 'invite_only', allowed: false, reason: 'invite_only' } },
};
const invited = {
  ...uninvited,
  features: { creditWallet: { level: 'invite_only', allowed: true, reason: 'ok', visible: true } },
};

test('nav and footer hide invite-only destinations from the uninvited', () => {
  for (const access of [uninvited, uninvitedRaw]) {
    assert.equal(navLinkVisible('/oxsteed-credit', access), false);
    assert.deepEqual(
      filterNavItems([{ to: '/oxsteed-credit' }, { to: '/messages' }], access).map((i) => i.to),
      ['/messages'],
    );
  }
  assert.equal(navLinkVisible('/oxsteed-credit', invited), true);
});

test('gated links stay hidden while the projection loads', () => {
  assert.equal(navLinkVisible('/oxsteed-credit', { ...invited, loading: true }), false);
  assert.equal(navLinkVisible('/messages', { ...invited, loading: true }), true);
});

test('direct route goes home unseen for the uninvited, renders for the invited', () => {
  for (const access of [uninvited, uninvitedRaw]) {
    assert.equal(decideRoute('/oxsteed-credit', access).action, 'home');
  }
  assert.equal(decideRoute('/oxsteed-credit', invited).action, 'render');
  assert.equal(decideRoute('/messages', uninvited).action, 'render');
});

test('pro may show locked as an upsell; identity-gated invitee re-verifies', () => {
  const pro = {
    ...uninvited,
    features: { creditWallet: { level: 'pro', allowed: false, reason: 'pro_required', visible: true } },
  };
  assert.equal(navLinkVisible('/oxsteed-credit', pro), true);
  assert.equal(decideRoute('/oxsteed-credit', pro).action, 'upgrade');
  const gated = {
    ...uninvited,
    features: {
      creditWallet: {
        level: 'invite_only', allowed: false,
        reason: 'identity_verification_required', visible: true,
      },
    },
  };
  assert.equal(decideRoute('/oxsteed-credit', gated).action, 'early_access');
});

test('palette and Discover search drop invite-only destinations', () => {
  const t = (key) => key;
  const projection = null; // customer baseline includes the credit account link
  const hidden = buildPaletteIndex(t, projection, { featureAccess: uninvited });
  assert.equal(hidden.pages.some((p) => p.path === '/oxsteed-credit'), false);
  const shown = buildPaletteIndex(t, projection, { featureAccess: invited });
  assert.equal(shown.pages.some((p) => p.path === '/oxsteed-credit'), true);
});

test('local economy palette/Discover entry fails closed until allowed (D-2901)', () => {
  const t = (key) => key;
  const leRoutes = [{ key: 'localEconomy', routes: ['/local-economy'], allow: [] }];
  const mk = (feature, loading = false) => ({
    loading,
    routes: leRoutes,
    sectorRoutes: [],
    features: { localEconomy: feature },
    sectors: {},
  });
  const has = (access) => buildPaletteIndex(t, null, { featureAccess: access })
    .pages.some((p) => p.path === '/local-economy');
  // Uninvited, pro-locked, loading and missing projections: unseen.
  assert.equal(has(mk({ level: 'invite_only', allowed: false, visible: false })), false);
  assert.equal(has(mk({ level: 'pro', allowed: false, visible: true })), false);
  assert.equal(has(mk({ level: 'invite_only', allowed: true, visible: true }, true)), false);
  assert.equal(has(null), false);
  assert.equal(has({ loading: true, routes: [], features: null }), false);
  // Invited now, and graduated public later: findable in both doors.
  assert.equal(has(mk({ level: 'invite_only', allowed: true, visible: true })), true);
  assert.equal(has(mk({ level: 'public', allowed: true, visible: true })), true);
});
