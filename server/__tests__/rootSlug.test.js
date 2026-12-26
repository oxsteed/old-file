'use strict';
/** Root slug checkpoint gate (D-2361..D-2364). */
const fs = require('fs');
const path = require('path');
const { RESERVED, validateSlug, rootSlugPath, typedProfilePath } = require('../utils/profileSlug');
const { resolveRootSlug, canonicalPathForProfile } = require('../services/profileSlugResolver');
const { isNeverHideable, ruleMatches, validateHideable } = require('../services/pageVisibility');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const readClient = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'client', f), 'utf8');

// Fake query router: current helper/business by slug, history rows, and
// history-target lookups by key. Visibility predicates are part of the SQL
// the resolver emits; the fake returns only rows the test marks public.
function fakeQuery({ helper = null, business = null, history = [], helperByKey = null, businessByKey = null } = {}) {
  return async (sql, params) => {
    if (sql.includes('FROM profile_slug_history')) return { rows: history };
    if (sql.includes('FROM helper_profiles') && sql.includes('hp.profile_slug = $1')) {
      return { rows: helper && params[0] === helper.profile_slug ? [helper] : [] };
    }
    if (sql.includes('FROM businesses') && sql.includes('b.profile_slug = $1')) {
      return { rows: business && params[0] === business.profile_slug ? [business] : [] };
    }
    if (sql.includes('FROM helper_profiles') && sql.includes('hp.user_id = $1')) {
      return { rows: helperByKey ? [helperByKey] : [] };
    }
    if (sql.includes('FROM businesses') && sql.includes('b.id = $1')) {
      return { rows: businessByKey ? [businessByKey] : [] };
    }
    return { rows: [] };
  };
}

const helperRow = {
  user_id: '11111111-1111-4111-8111-111111111111',
  profile_slug: 'mike-plumber',
  first_name: 'Mike',
  last_name: 'Plumber',
  primary_business_name: null,
};
const businessRow = { id: 7, profile_slug: 'acme-co', business_name: 'Acme Co' };

describe('resolver: current slugs', () => {
  test('helper slug resolves to root canonical', async () => {
    const out = await resolveRootSlug('mike-plumber', fakeQuery({ helper: helperRow }));
    expect(out.status).toBe('found');
    expect(out.profile.type).toBe('helper');
    expect(out.canonicalPath).toBe('/mike-plumber');
    expect(out.redirectPath).toBeNull();
  });

  test('business slug resolves to root canonical', async () => {
    const out = await resolveRootSlug('acme-co', fakeQuery({ business: businessRow }));
    expect(out.status).toBe('found');
    expect(out.profile.type).toBe('business');
    expect(out.canonicalPath).toBe('/acme-co');
  });

  test('case difference redirects to lowercase canonical', async () => {
    const out = await resolveRootSlug('Mike-Plumber', fakeQuery({ helper: helperRow }));
    expect(out.status).toBe('found');
    expect(out.redirectPath).toBe('/mike-plumber');
  });

  test('unknown and reserved slugs do not resolve', async () => {
    expect((await resolveRootSlug('nobody-here', fakeQuery())).status).toBe('not_found');
    expect((await resolveRootSlug('helpers', fakeQuery())).status).toBe('reserved');
    expect((await resolveRootSlug('vortex', fakeQuery())).status).toBe('reserved');
    expect((await resolveRootSlug('ab', fakeQuery())).status).toBe('invalid');
  });
});

describe('resolver: history forever', () => {
  test('replaced helper slug redirects to current root slug', async () => {
    const out = await resolveRootSlug('old-mike', fakeQuery({
      history: [{ profile_type: 'helper', profile_key: helperRow.user_id }],
      helperByKey: helperRow,
    }));
    expect(out.status).toBe('found');
    expect(out.profile.viaHistory).toBe(true);
    expect(out.redirectPath).toBe('/mike-plumber');
  });

  test('replaced business slug redirects to current root slug', async () => {
    const out = await resolveRootSlug('old-acme', fakeQuery({
      history: [{ profile_type: 'business', profile_key: '7' }],
      businessByKey: businessRow,
    }));
    expect(out.status).toBe('found');
    expect(out.profile.type).toBe('business');
    expect(out.redirectPath).toBe('/acme-co');
  });
});

describe('resolver: ambiguity never guesses (D-2363)', () => {
  const dupHelper = { ...helperRow, profile_slug: 'shared-name' };
  const dupBusiness = { id: 9, profile_slug: 'shared-name', business_name: 'Shared Name LLC' };

  test('same slug on both types is ambiguous with typed candidate paths', async () => {
    const out = await resolveRootSlug('shared-name', fakeQuery({ helper: dupHelper, business: dupBusiness }));
    expect(out.status).toBe('ambiguous');
    expect(out.candidates.map((c) => c.canonicalPath).sort())
      .toEqual(['/b/shared-name', '/helpers/shared-name']);
    expect(out.candidates.map((c) => c.displayName).sort())
      .toEqual(['Mike Plumber', 'Shared Name LLC']);
  });

  test('canonicalPathForProfile falls back to typed path when ambiguous', async () => {
    const query = fakeQuery({ helper: dupHelper, business: dupBusiness });
    await expect(canonicalPathForProfile('helper', 'shared-name', dupHelper.user_id, query))
      .resolves.toBe('/helpers/shared-name');
    await expect(canonicalPathForProfile('business', 'shared-name', 9, query))
      .resolves.toBe('/b/shared-name');
  });

  test('canonicalPathForProfile is root when solely owned, typed when no slug', async () => {
    await expect(canonicalPathForProfile('helper', 'mike-plumber', helperRow.user_id, fakeQuery({ helper: helperRow })))
      .resolves.toBe('/mike-plumber');
    await expect(canonicalPathForProfile('business', null, 7, fakeQuery()))
      .resolves.toBe('/businesses/public/7');
  });
});

describe('reserved words cover every top-level App route (D-2361 gate)', () => {
  test('every static first segment in App.jsx is reserved', () => {
    const app = readClient('src/App.jsx');
    const firsts = new Set();
    for (const match of app.matchAll(/<Route\s+path="([^"]+)"/g)) {
      const route = match[1];
      if (!route.startsWith('/') || route === '/') continue;
      const first = route.split('/')[1];
      if (first && !first.startsWith(':')) firsts.add(first);
    }
    const missing = [...firsts].filter((segment) => !RESERVED.has(segment));
    expect(missing).toEqual([]);
    expect(validateSlug('mike-plumber').ok).toBe(true);
  });

  test('root slug route is declared before the catch-all', () => {
    const app = readClient('src/App.jsx');
    expect(app.indexOf('path="/:slug"')).toBeGreaterThan(-1);
    expect(app.indexOf('path="/:slug"')).toBeLessThan(app.indexOf('path="*"'));
  });
});

describe('one namespace for new claims (D-2362)', () => {
  test('claim checks both tables and both histories under an advisory lock', () => {
    const controller = read('controllers/profileSlugController.js');
    expect(controller).toContain('pg_advisory_xact_lock');
    expect(controller).toContain('SELECT 1 FROM helper_profiles WHERE profile_slug');
    expect(controller).toContain('SELECT 1 FROM businesses WHERE profile_slug');
    expect(controller).toContain('FROM profile_slug_history');
    expect(controller).toContain('profileUrl: rootSlugPath(slug)');
    expect(controller).not.toContain("profileUrl: `/h/");
    expect(controller).not.toContain("profileUrl: `/b/");
  });

  test('business history resolves in the public profile endpoint', () => {
    const business = read('controllers/businessController.js');
    expect(business).toContain("profile_type='business'");
    const helpers = read('controllers/helpersController.js');
    expect(helpers).toContain("profile_type='helper'");
  });
});

describe('canonical emitters use the root slug', () => {
  test('client profileUrls, slug field, and share link', () => {
    const urls = readClient('src/utils/profileUrls.js');
    expect(urls).toContain('if (resolved) return `/${resolved}`;');
    expect(urls).not.toContain('`/b/${resolved}`');
    expect(urls).not.toContain('`/helpers/${resolved}`');
    const field = readClient('src/components/profile/ProfileSlugField.jsx');
    expect(field).toContain("const prefix = '/';");
    const edit = readClient('src/components/EditProfileTab.jsx');
    expect(edit).toContain('`${window.location.origin}/${profileSlug}`');
  });

  test('server QR, sitemap, discover, directory emitters', () => {
    expect(read('utils/qrCodeGenerator.js')).toContain('`${baseUrl}/${profileSlug}`');
    expect(read('utils/businessQRCodeGenerator.js')).toContain('`${baseUrl}/${profileSlug}`');
    expect(read('routes/sitemap.js')).toContain('rootSlugPath(r.profile_slug)');
    expect(read('controllers/discoverController.js')).toContain('rootSlugPath(b.profile_slug)');
    expect(read('controllers/helpersController.js')).toContain('rootSlugPath(h.profile_slug)');
  });

  test('path helpers', () => {
    expect(rootSlugPath('Mike-Plumber')).toBe('/mike-plumber');
    expect(typedProfilePath('helper', 'mike', 'u1')).toBe('/helpers/mike');
    expect(typedProfilePath('business', 'acme', 7)).toBe('/b/acme');
    expect(typedProfilePath('business', null, 7)).toBe('/businesses/public/7');
  });
});

describe('prerender forever redirects', () => {
  const prerender = read('middleware/prerenderHelperProfile.js');
  test('root slug dispatch, history, and canonical redirect wiring', () => {
    expect(prerender).toContain('resolveRootSlug(rootSlug)');
    expect(prerender).toContain("profile_type='helper'");
    expect(prerender).toContain("profile_type='business'");
    expect(prerender).toContain('redirectCanonical(req, res, canonicalPath)');
    expect(prerender).not.toContain('`${base()}/h/${h.profile_slug}`');
    expect(prerender).not.toContain('`${base()}/b/${b.profile_slug}`');
  });
});

describe('page visibility exclusion (D-2364)', () => {
  test('/:slug is never hideable and excluded from the registry generator', () => {
    expect(isNeverHideable('/:slug')).toBe(true);
    const generator = fs.readFileSync(
      path.join(__dirname, '..', '..', 'scripts', 'generatePageVisibilityRoutes.mjs'), 'utf8',
    );
    expect(generator).toContain("routePath === '/:slug'");
    const registry = JSON.parse(read('pageVisibilityRoutes.json'));
    expect(registry.some((entry) => entry.path === '/:slug')).toBe(false);
  });
});

describe('five-locale root slug strings', () => {
  test('rootSlug keys exist in en/es/fr/ht/ar', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(readClient(`src/locales/${lang}.json`));
      expect(Object.keys(catalog.rootSlug || {}).sort()).toEqual([
        'ambiguousDescription', 'ambiguousTitle', 'browseHelpers', 'businessProfile',
        'errorDescription', 'errorTitle', 'goHome', 'helperProfile',
        'notFoundDescription', 'notFoundTitle', 'retry',
      ]);
    }
  });
});

describe('duplicate rename resolves to the remaining owner (D-3120)', () => {
  test('current business wins over renamed-away helper history', async () => {
    const out = await resolveRootSlug('shared-name', fakeQuery({
      business: { id: 9, profile_slug: 'shared-name', business_name: 'Shared Name LLC' },
      history: [{ profile_type: 'helper', profile_key: helperRow.user_id }],
      helperByKey: { ...helperRow, profile_slug: 'mike-new' },
    }));
    expect(out.status).toBe('found');
    expect(out.profile.type).toBe('business');
    expect(out.canonicalPath).toBe('/shared-name');
    expect(out.redirectPath).toBeNull();
  });

  test('current helper wins over renamed-away business history', async () => {
    const out = await resolveRootSlug('shared-name', fakeQuery({
      helper: { ...helperRow, profile_slug: 'shared-name' },
      history: [{ profile_type: 'business', profile_key: '9' }],
      businessByKey: { id: 9, profile_slug: 'acme-new', business_name: 'Shared Name LLC' },
    }));
    expect(out.status).toBe('found');
    expect(out.profile.type).toBe('helper');
    expect(out.canonicalPath).toBe('/shared-name');
  });

  test('history alone still resolves, and two histories stay ambiguous', async () => {
    const one = await resolveRootSlug('old-mike', fakeQuery({
      history: [{ profile_type: 'helper', profile_key: helperRow.user_id }],
      helperByKey: helperRow,
    }));
    expect(one.status).toBe('found');
    const both = await resolveRootSlug('shared-name', fakeQuery({
      history: [
        { profile_type: 'helper', profile_key: helperRow.user_id },
        { profile_type: 'business', profile_key: '9' },
      ],
      helperByKey: { ...helperRow, profile_slug: 'mike-new' },
      businessByKey: { id: 9, profile_slug: 'acme-new', business_name: 'Shared Name LLC' },
    }));
    expect(both.status).toBe('ambiguous');
  });

  test('emitters no longer treat other-type history as ambiguity', () => {
    for (const f of ['controllers/discoverController.js', 'controllers/helpersController.js', 'routes/sitemap.js']) {
      expect(read(f)).not.toMatch(/profile_slug_history hx WHERE hx\.slug =/);
    }
  });
});

describe('root-pattern page visibility rule (D-3121)', () => {
  test('any single-segment root pattern is never hideable', () => {
    for (const pattern of ['/:slug', '/:anything', '/*', '/:slug/*', '/:x/*']) {
      expect(isNeverHideable(pattern)).toBe(true);
      expect(validateHideable(pattern, pattern.endsWith('/*') ? 'section' : 'exact')).toMatch(/never be hidden/);
    }
    expect(isNeverHideable('/helpers/:id')).toBe(false);
    expect(isNeverHideable('/careers')).toBe(false);
  });

  test('a hand-edited root-pattern rule row matches nothing', () => {
    expect(ruleMatches({ pattern: '/:anything', scope: 'exact' }, '/mike-plumber')).toBe(false);
    expect(ruleMatches({ pattern: '/:slug', scope: 'exact' }, '/food')).toBe(false);
    expect(ruleMatches({ pattern: '/:x/*', scope: 'section' }, '/food/pizza')).toBe(false);
    expect(ruleMatches({ pattern: '/careers/*', scope: 'section' }, '/careers/salaries')).toBe(true);
    expect(ruleMatches({ pattern: '/helpers/:id', scope: 'exact' }, '/helpers/mike')).toBe(true);
  });
});
