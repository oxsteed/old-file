'use strict';

const { launchGate, _resolveRequestPath } = require('../middleware/launchGate');

function mockReq({ baseUrl = '', path = '', originalUrl } = {}) {
  return { baseUrl, path, originalUrl, method: 'GET' };
}

function mockRes() {
  const res = { statusCode: 200 };
  res.status = jest.fn((code) => {
    res.statusCode = code;
    return res;
  });
  res.json = jest.fn(() => res);
  return res;
}

describe('launchGate middleware', () => {
  const prevDisabled = process.env.LAUNCH_GATE_DISABLED;

  afterEach(() => {
    process.env.LAUNCH_GATE_DISABLED = prevDisabled;
  });

  beforeEach(() => {
    delete process.env.LAUNCH_GATE_DISABLED;
  });

  test('_resolveRequestPath joins mount baseUrl and relative path', () => {
    expect(_resolveRequestPath(mockReq({
      baseUrl: '/api/templates',
      path: '/user-list',
    }))).toBe('/api/templates/user-list');
  });

  // All-launch flip (2026-11-04): templates defaults on, so the block
  // case needs an explicit env false (same pattern as the marketplace
  // explicit-false tests below); the boot snapshot is computed at require
  // time, so the case re-requires the middleware in isolation.
  test('blocks user-facing templates API with 404 when templates is explicitly off', () => {
    const prev = process.env.OXSTEED_LAUNCH_TEMPLATES;
    process.env.OXSTEED_LAUNCH_TEMPLATES = 'false';
    try {
      jest.isolateModules(() => {
        const { launchGate: freshGate } = require('../middleware/launchGate');
        const gate = freshGate();
        const req = mockReq({ baseUrl: '/api/templates', path: '/catalog' });
        const res = mockRes();
        const next = jest.fn();
        gate(req, res, next);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(next).not.toHaveBeenCalled();
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_LAUNCH_TEMPLATES;
      else process.env.OXSTEED_LAUNCH_TEMPLATES = prev;
    }
  });

  test('user-facing templates API passes by default after the all-launch flip', () => {
    const gate = launchGate();
    const req = mockReq({ baseUrl: '/api/templates', path: '/catalog' });
    const res = mockRes();
    const next = jest.fn();
    gate(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  // Marketplace checkout flip (2026-11-04): the purchase path defaults on,
  // so the block case needs an explicit env false, and the default/on case
  // must pass through. The boot snapshot is computed at require time, so
  // both cases re-require the middleware in isolation.
  test.each([
    ['/api/carts', '/cart-1/payment-intent'],
    ['/api/carts', '/cart-1/confirm'],
    ['/api/shared-carts', '/share-1'],
    ['/api/job-kits', '/'],
  ])('P2-652: blocks the marketplace purchase path when productMarketplace is off %s%s', (baseUrl, path) => {
    const prev = process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE;
    process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE = 'false';
    try {
      jest.isolateModules(() => {
        const { launchGate: freshGate } = require('../middleware/launchGate');
        const gate = freshGate();
        const res = mockRes();
        const next = jest.fn();
        gate({ ...mockReq({ baseUrl, path }), method: 'POST' }, res, next);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(next).not.toHaveBeenCalled();
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE;
      else process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE = prev;
    }
  });

  test.each([
    ['/api/carts', '/cart-1/payment-intent'],
    ['/api/shared-carts', '/share-1'],
    ['/api/job-kits', '/'],
  ])('P2-652: marketplace purchase path passes by default after the flip %s%s', (baseUrl, path) => {
    const prev = process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE;
    delete process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE;
    try {
      jest.isolateModules(() => {
        const { launchGate: freshGate } = require('../middleware/launchGate');
        const gate = freshGate();
        const res = mockRes();
        const next = jest.fn();
        gate({ ...mockReq({ baseUrl, path }), method: 'POST' }, res, next);
        expect(next).toHaveBeenCalled();
        expect(res.status).not.toHaveBeenCalled();
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE;
      else process.env.OXSTEED_LAUNCH_PRODUCT_MARKETPLACE = prev;
    }
  });

  test('allows admin templates path through', () => {
    const gate = launchGate();
    const req = mockReq({ baseUrl: '/api/templates', path: '/admin/preview' });
    const res = mockRes();
    const next = jest.fn();
    gate(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  // All-launch flip (2026-11-04): media defaults on, so the block case
  // needs an explicit env false; deleting the var no longer blocks.
  test('blocks OxSteed Media API when explicitly unlaunched', () => {
    const prev = process.env.OXSTEED_MEDIA_LAUNCHED;
    process.env.OXSTEED_MEDIA_LAUNCHED = 'false';
    try {
      jest.isolateModules(() => {
        const { launchGate: freshGate } = require('../middleware/launchGate');
        const gate = freshGate();
        const req = mockReq({ baseUrl: '/api/media', path: '/feed' });
        const res = mockRes();
        const next = jest.fn();
        gate(req, res, next);
        expect(res.status).toHaveBeenCalledWith(404);
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_MEDIA_LAUNCHED;
      else process.env.OXSTEED_MEDIA_LAUNCHED = prev;
    }
  });

  test('OxSteed Media API passes by default after the all-launch flip', () => {
    const gate = launchGate();
    const req = mockReq({ baseUrl: '/api/media', path: '/feed' });
    const res = mockRes();
    const next = jest.fn();
    gate(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  test('LAUNCH_GATE_DISABLED bypasses the gate', () => {
    process.env.LAUNCH_GATE_DISABLED = 'true';
    const gate = launchGate();
    const req = mockReq({ baseUrl: '/api/templates', path: '/catalog' });
    const res = mockRes();
    const next = jest.fn();
    gate(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('maintenance intake gate (P1-210)', () => {
  // All-launch flip (2026-11-04): specializedProfileTemplates defaults on,
  // so the block case needs an explicit env false; the boot snapshot is
  // computed at require time, so the case re-requires in isolation.
  // Owners keep their existing requests in both states: /my is not a
  // gated prefix, so it passes regardless of the flag.
  test('public intake is gated while owners keep their existing requests', () => {
    const prev = process.env.OXSTEED_LAUNCH_SPECIALIZED_PROFILE_TEMPLATES;
    process.env.OXSTEED_LAUNCH_SPECIALIZED_PROFILE_TEMPLATES = 'false';
    try {
      jest.isolateModules(() => {
        const { launchGate: freshGate } = require('../middleware/launchGate');
        const gate = freshGate();
        const blockedRes = mockRes();
        const nextBlocked = jest.fn();
        gate(mockReq({ baseUrl: '/api/maintenance-requests', path: '/public/12' }), blockedRes, nextBlocked);
        expect(nextBlocked).not.toHaveBeenCalled();
        expect(blockedRes.statusCode).toBe(404);

        const nextAllowed = jest.fn();
        gate(mockReq({ baseUrl: '/api/maintenance-requests', path: '/my' }), mockRes(), nextAllowed);
        expect(nextAllowed).toHaveBeenCalled();
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_LAUNCH_SPECIALIZED_PROFILE_TEMPLATES;
      else process.env.OXSTEED_LAUNCH_SPECIALIZED_PROFILE_TEMPLATES = prev;
    }
  });

  test('public intake passes by default after the all-launch flip', () => {
    const gate = launchGate();
    const next = jest.fn();
    gate(mockReq({ baseUrl: '/api/maintenance-requests', path: '/public/12' }), mockRes(), next);
    expect(next).toHaveBeenCalled();
  });
});

describe('server launch visibility map (Nov 1 audit item 11)', () => {
  const TOUCHED = [
    'AFFILIATE_ENABLED',
    'VORTEX_ENABLED',
    'OXSTEED_MEDIA_LAUNCHED',
    'OXSTEED_LAUNCH_TEMPLATES',
    'OXSTEED_LAUNCH_DISCOVER_EVERYTHING',
    'OXSTEED_LAUNCH_PRODUCT_MARKETPLACE',
    'OXSTEED_LAUNCH_SUBSCRIPTIONS',
  ];
  let saved;

  beforeEach(() => {
    saved = Object.fromEntries(TOUCHED.map((key) => [key, process.env[key]]));
    for (const key of TOUCHED) delete process.env[key];
  });

  afterEach(() => {
    for (const key of TOUCHED) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  test('defaults mirror the current client behavior: all 34 keys on after the all-launch flip, except the deferred creator marketplace', () => {
    const { getServerLaunchVisibility } = require('../middleware/launchGate');
    const launches = getServerLaunchVisibility();
    expect(Object.keys(launches)).toHaveLength(34);
    // All-launch flip (2026-11-04, Emile-authorized): nothing defaults
    // off anymore, including the three dead keys with zero consumers
    // (businessHubAdvancedOps, businessHubFinancialPlanning,
    // businessHubSpecializedTemplates), which flip for completeness.
    // The one exception is the creator marketplace (Dec 2 audit batch,
    // D-1111): locked decision #1 defers it to v3, so it defaults OFF —
    // the specific approved decision wins over the general default-ON
    // order. Every other key stays on.
    expect(Object.entries(launches).filter(([key, v]) => key !== 'creatorMarketplace').every(([, v]) => v === true)).toBe(true);
    expect(launches.creatorMarketplace).toBe(false);
    expect(launches).toMatchObject({
      consulting: true,
      franchise: true,
      investor: true,
      templates: true,
      productMarketplace: true,
      specializedProfileTemplates: true,
      oxsteedMedia: true,
      discoverEverything: true,
      subscriptions: true,
      affiliateRewards: true,
      businessHubVortexAccess: true,
      vortexWorkspaceEntry: true,
      footerUtilityPills: true,
      helperEarnings: true,
      helperInvoices: true,
      jobEscrowLabels: true,
      toolRentals: true,
    });
  });

  test('env overrides flip individual keys without touching the rest', () => {
    process.env.OXSTEED_LAUNCH_TEMPLATES = 'true';
    process.env.OXSTEED_LAUNCH_DISCOVER_EVERYTHING = '1';
    process.env.AFFILIATE_ENABLED = 'false';
    process.env.OXSTEED_LAUNCH_SUBSCRIPTIONS = 'false';
    const { getServerLaunchVisibility } = require('../middleware/launchGate');
    const launches = getServerLaunchVisibility();
    expect(launches.templates).toBe(true);
    expect(launches.discoverEverything).toBe(true);
    expect(launches.affiliateRewards).toBe(false);
    expect(launches.subscriptions).toBe(false);
    expect(launches.helperEarnings).toBe(true);
  });

  test('public visibility stays aligned with the boot-snapshotted API gate', () => {
    jest.isolateModules(() => {
      process.env.OXSTEED_LAUNCH_TEMPLATES = 'true';
      const { getServerLaunchVisibility, launchGate: freshGate } = require('../middleware/launchGate');
      delete process.env.OXSTEED_LAUNCH_TEMPLATES;

      expect(getServerLaunchVisibility().templates).toBe(true);

      const res = mockRes();
      const next = jest.fn();
      freshGate()(mockReq({ baseUrl: '/api/templates', path: '/catalog' }), res, next);
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  test('boot snapshot wins when env flips the other way: visibility still reports the gate', () => {
    // Domain 1 audit finding 10 (Nov 10, 2026): the runtime fix
    // (0aba0ae48) serves the boot snapshot for the four hard-gated keys.
    // This pins the reverse direction of the existing alignment test:
    // boot with templates explicitly off, flip env on without a redeploy,
    // and the endpoint must still report off, matching the gate's 404.
    jest.isolateModules(() => {
      process.env.OXSTEED_LAUNCH_TEMPLATES = 'false';
      const { getServerLaunchVisibility, launchGate: freshGate } = require('../middleware/launchGate');
      process.env.OXSTEED_LAUNCH_TEMPLATES = 'true';
      process.env.OXSTEED_LAUNCH_SUBSCRIPTIONS = 'false';

      expect(getServerLaunchVisibility().templates).toBe(false);
      // Non-snapshot keys keep their live env values.
      expect(getServerLaunchVisibility().subscriptions).toBe(false);

      const res = mockRes();
      const next = jest.fn();
      freshGate()(mockReq({ baseUrl: '/api/templates', path: '/catalog' }), res, next);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(next).not.toHaveBeenCalled();
    });
  });

  test('an env-enabled templates launch unblocks its API in the gate', () => {
    jest.isolateModules(() => {
      process.env.OXSTEED_LAUNCH_TEMPLATES = 'true';
      const { launchGate: freshGate } = require('../middleware/launchGate');
      const gate = freshGate();
      const res = mockRes();
      const next = jest.fn();
      gate(mockReq({ baseUrl: '/api/templates', path: '/catalog' }), res, next);
      expect(next).toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  // Dec 2 audit batch (C6, D-1111): the creator marketplace is deferred to
  // v3 (locked decision #1), so it defaults OFF — unlike the all-launch
  // flip keys, which default on. The prefix gate must fire for creator
  // routes even while Media itself is launched: the creator entry precedes
  // the /api/media entry, because the gate returns on the first prefix
  // match.
  test('creator marketplace APIs 404 by default, even while Media is launched', () => {
    const prev = process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
    const prevMedia = process.env.OXSTEED_MEDIA_LAUNCHED;
    delete process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
    process.env.OXSTEED_MEDIA_LAUNCHED = 'true';
    try {
      jest.isolateModules(() => {
        const { launchGate: freshGate, LAUNCH_VISIBILITY } = require('../middleware/launchGate');
        expect(LAUNCH_VISIBILITY.creatorMarketplace).toBe(false);
        expect(LAUNCH_VISIBILITY.oxsteedMedia).toBe(true);
        const gate = freshGate();
        for (const path of ['/creator/gigs', '/creator/tips', '/creator/sponsorships', '/creator/work-reviews', '/creator/boosts/abc/settle']) {
          const res = mockRes();
          const next = jest.fn();
          gate(mockReq({ baseUrl: '/api/media', path }), res, next);
          expect(res.status).toHaveBeenCalledWith(404);
          expect(next).not.toHaveBeenCalled();
        }
        // The public Media feed is unaffected by the marketplace gate.
        const res = mockRes();
        const next = jest.fn();
        gate(mockReq({ baseUrl: '/api/media', path: '/feed' }), res, next);
        expect(next).toHaveBeenCalled();
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
      else process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE = prev;
      if (prevMedia === undefined) delete process.env.OXSTEED_MEDIA_LAUNCHED;
      else process.env.OXSTEED_MEDIA_LAUNCHED = prevMedia;
    }
  });

  test('creator marketplace APIs pass when explicitly launched', () => {
    const prev = process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
    process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE = 'true';
    try {
      jest.isolateModules(() => {
        const { launchGate: freshGate, LAUNCH_VISIBILITY, getServerLaunchVisibility } = require('../middleware/launchGate');
        expect(LAUNCH_VISIBILITY.creatorMarketplace).toBe(true);
        expect(getServerLaunchVisibility().creatorMarketplace).toBe(true);
        const gate = freshGate();
        const res = mockRes();
        const next = jest.fn();
        gate(mockReq({ baseUrl: '/api/media', path: '/creator/gigs' }), res, next);
        expect(next).toHaveBeenCalled();
        expect(res.status).not.toHaveBeenCalled();
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
      else process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE = prev;
    }
  });

  test('requireLaunch gates the boosts route, which no prefix can express', () => {
    const prev = process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
    delete process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
    try {
      jest.isolateModules(() => {
        const { requireLaunch } = require('../middleware/launchGate');
        const res = mockRes();
        const next = jest.fn();
        requireLaunch('creatorMarketplace')(mockReq({ baseUrl: '/api/media', path: '/posts/post-1/boosts' }), res, next);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(next).not.toHaveBeenCalled();
      });
      process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE = 'true';
      jest.isolateModules(() => {
        const { requireLaunch } = require('../middleware/launchGate');
        const res = mockRes();
        const next = jest.fn();
        requireLaunch('creatorMarketplace')(mockReq({ baseUrl: '/api/media', path: '/posts/post-1/boosts' }), res, next);
        expect(next).toHaveBeenCalled();
      });
    } finally {
      if (prev === undefined) delete process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE;
      else process.env.OXSTEED_LAUNCH_CREATOR_MARKETPLACE = prev;
    }
  });
});
