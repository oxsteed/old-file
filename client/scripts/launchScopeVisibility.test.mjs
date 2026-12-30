import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAUNCH_VISIBILITY,
  LAUNCH_DEFAULTS,
  applyServerLaunchVisibility,
  getLaunchRedirect,
} from '../src/utils/launchScope.js';

// Review P3-7-F09: the server is the single source of truth for launch state.
// main.jsx fetches /api/launch-visibility at boot and applies it here before
// first render.
function restoreLaunchVisibility() {
  for (const key of Object.keys(LAUNCH_DEFAULTS)) {
    LAUNCH_VISIBILITY[key] = LAUNCH_DEFAULTS[key];
  }
}

test('server launch state overrides the build-time media default', () => {
  try {
    // All-launch flip (2026-11-04): the build-time default is now true
    // (matching the server); the server map still overrides it, and an
    // explicit server false still bounces media to /.
    assert.equal(LAUNCH_VISIBILITY.oxsteedMedia, true); // build default
    assert.equal(getLaunchRedirect('/media'), null);
    applyServerLaunchVisibility({ media: false });
    assert.equal(LAUNCH_VISIBILITY.oxsteedMedia, false);
    assert.equal(getLaunchRedirect('/media'), '/');
    assert.equal(getLaunchRedirect('/media/feed'), '/');
    applyServerLaunchVisibility({ media: true });
    assert.equal(LAUNCH_VISIBILITY.oxsteedMedia, true);
    assert.equal(getLaunchRedirect('/media'), null);
  } finally {
    restoreLaunchVisibility();
  }
});

// Dec 2 audit batch (C6, D-1111): the creator marketplace defaults OFF
// (locked decision #1 defers it to v3), unlike every other launch key,
// which defaulted ON in the 2026-11-04 all-launch flip. The server is the
// source of truth via /api/launch-visibility; an explicit server true
// launches it, and its page bounces to the Media feed while it is off.
test('creator marketplace defaults off and bounces to the Media feed', () => {
  try {
    assert.equal(LAUNCH_DEFAULTS.creatorMarketplace, false); // build default
    assert.equal(LAUNCH_VISIBILITY.creatorMarketplace, false);
    assert.equal(getLaunchRedirect('/media/creator'), '/media');
    assert.equal(getLaunchRedirect('/media/creator/'), '/media');
    applyServerLaunchVisibility({ launches: { creatorMarketplace: true } });
    assert.equal(LAUNCH_VISIBILITY.creatorMarketplace, true);
    assert.equal(getLaunchRedirect('/media/creator'), null);
    applyServerLaunchVisibility({ launches: { creatorMarketplace: false } });
    assert.equal(LAUNCH_VISIBILITY.creatorMarketplace, false);
    assert.equal(getLaunchRedirect('/media/creator'), '/media');
  } finally {
    restoreLaunchVisibility();
  }
});

test('non-boolean or missing patch values are ignored', () => {
  try {
    // Start from launched state explicitly; the build default is true
    // since the all-launch flip, so this also covers the default.
    applyServerLaunchVisibility({ media: true });
    applyServerLaunchVisibility(null);
    applyServerLaunchVisibility({ media: 'false' });
    assert.equal(LAUNCH_VISIBILITY.oxsteedMedia, true);
    applyServerLaunchVisibility({});
    assert.equal(LAUNCH_VISIBILITY.oxsteedMedia, true);
  } finally {
    restoreLaunchVisibility();
  }
});

test('live visibility object preserves every default key for existing read patterns', () => {
  assert.deepEqual(Object.keys(LAUNCH_VISIBILITY).sort(), Object.keys(LAUNCH_DEFAULTS).sort());
  assert.deepEqual({ ...LAUNCH_VISIBILITY }, { ...LAUNCH_DEFAULTS });
  assert.ok('oxsteedMedia' in LAUNCH_VISIBILITY);
});

test('Vortex defaults on when the optional build variable is absent', () => {
  assert.equal(LAUNCH_DEFAULTS.businessHubVortexAccess, true);
  assert.equal(LAUNCH_DEFAULTS.vortexWorkspaceEntry, true);
});

test('Vortex build-flag parsing documents the server-compatible false values', async () => {
  const source = await import('node:fs/promises');
  const launchScope = await source.readFile(new URL('../src/utils/launchScope.js', import.meta.url), 'utf8');
  for (const value of ['0', 'false', 'no', 'n', 'off']) {
    assert.match(launchScope, new RegExp(`['\"]${value}['\"]`));
  }
});

test('client and server launch catalogs stay in lockstep', async () => {
  const source = await import('node:fs/promises');
  const clientSource = await source.readFile(new URL('../src/utils/launchScope.js', import.meta.url), 'utf8');
  const serverSource = await source.readFile(new URL('../../server/middleware/launchGate.js', import.meta.url), 'utf8');
  const clientBlock = clientSource.match(/export const LAUNCH_DEFAULTS = Object\.freeze\(\{([\s\S]*?)\n\}\);/u)?.[1] || '';
  const serverBlock = serverSource.match(/const LAUNCH_KEY_ENV = Object\.freeze\(\{([\s\S]*?)\n\}\);/u)?.[1] || '';
  const keys = (block, pattern) => [...block.matchAll(pattern)].map((match) => match[1]).sort();
  const clientKeys = keys(clientBlock, /^\s{2}([A-Za-z0-9_]+):/gmu);
  const serverKeys = keys(serverBlock, /^\s{2}([A-Za-z0-9_]+):\s*\[/gmu);
  assert.ok(clientKeys.length > 0, 'client launch catalog should be discoverable');
  assert.ok(serverKeys.length > 0, 'server launch catalog should be discoverable');
  assert.deepEqual(clientKeys, serverKeys);
});

test('bootstrap launch visibility requests bypass browser caches', async () => {
  const source = await import('node:fs/promises');
  const mainSource = await source.readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');
  // Access control center: the request also carries an admin's Preview-as
  // header, so match the options object rather than one exact line.
  assert.match(mainSource, /fetch\('\/api\/launch-visibility', \{\s*credentials: 'same-origin',\s*cache: 'no-store',/);
});

// Review P3-7-F14: /orders/:id must reach the router's canonical redirect
// (/food/orders/:id), not bounce to /orders via the launch gate.
test('order detail paths are not rewritten to the order list', () => {
  assert.equal(getLaunchRedirect('/orders'), null);
  assert.equal(getLaunchRedirect('/orders/abc123'), null);
  assert.equal(getLaunchRedirect('/orders/abc123/'), null);
});

test('published planned-need job detail is reachable without un-gating planning', () => {
  assert.equal(getLaunchRedirect('/planned-needs'), '/dashboard');
  assert.equal(getLaunchRedirect('/planned-needs/fixture'), '/dashboard');
  assert.equal(getLaunchRedirect('/jobs/fixture'), null);
});

// The specialty intake redirect stays wired to its launch flag.
test('specialty intake paths still honor the specializedProfileTemplates flag', () => {
  try {
    // All-launch flip (2026-11-04): renders by default; bounces only
    // while the flag is explicitly off.
    assert.equal(getLaunchRedirect('/business/acme/maintenance-request'), null);
    LAUNCH_VISIBILITY.specializedProfileTemplates = false;
    assert.equal(getLaunchRedirect('/business/acme/maintenance-request'), '/business/acme');
    LAUNCH_VISIBILITY.specializedProfileTemplates = true;
    assert.equal(getLaunchRedirect('/business/acme/maintenance-request'), null);
  } finally {
    restoreLaunchVisibility();
  }
  assert.equal(getLaunchRedirect('/jobs'), null);
});

// G-12: the business launch status page is a real route, not a redirect.
// The launch gate used to bounce /business-launch-status to /business-hub
// unconditionally, so BusinessLaunchStatusPage could never render.
test('business launch status is reachable and not redirected to the hub', async () => {
  assert.equal(getLaunchRedirect('/business-launch-status'), null);
  assert.equal(getLaunchRedirect('/business-launch-status/'), null);
  const app = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'));
  assert.match(app, /path="\/business-launch-status"/);
});
