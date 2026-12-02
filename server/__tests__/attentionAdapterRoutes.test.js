'use strict';

/**
 * Dec 2 audit batch A13 (D-1106): Attention adapter destinations must point
 * at routes that exist. Before this fix 15 adapter targets 404d
 * (/business/:id/<section> has no route) or silently fell through to the
 * first workspace tab, and several passed ids as query params the destination
 * page never reads (?jobId=, ?agreementId=, ?orderId=). This test pins every
 * adapter destination against the live client route table, so a future
 * adapter edit that re-introduces a dead target (or a typo in a re-point)
 * fails here instead of shipping a dead link.
 *
 * It reads the route table from client/src/App.jsx and the adapter sources
 * from server/services/attention/adapters/ — no DB, no server boot.
 */
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const APP_JSX = path.join(REPO_ROOT, 'client', 'src', 'App.jsx');
const ADAPTERS_DIR = path.join(__dirname, '..', 'services', 'attention', 'adapters');

function clientRoutes() {
  const src = fs.readFileSync(APP_JSX, 'utf8');
  const routes = new Set();
  for (const m of src.matchAll(/path="([^"]+)"/g)) routes.add(m[1]);
  return [...routes];
}

function adapterRoutes() {
  const out = [];
  for (const file of fs.readdirSync(ADAPTERS_DIR).filter((f) => f.endsWith('.js')).sort()) {
    const src = fs.readFileSync(path.join(ADAPTERS_DIR, file), 'utf8');
    for (const m of src.matchAll(/route:\s*`([^`]+)`/g)) out.push({ file, route: m[1] });
  }
  return out;
}

// A client route pattern matches an adapter route when every literal
// segment agrees and every :param / ${...} segment matches one segment.
function routeMatches(pattern, route) {
  const pSegs = pattern.split('/').filter(Boolean);
  const rSegs = route.split('/').filter(Boolean);
  if (pSegs.length !== rSegs.length) return false;
  return pSegs.every((p, i) => p.startsWith(':') || p.startsWith('${') || p === rSegs[i]);
}

function normalizeAdapterRoute(route) {
  return route.replace(/\$\{[^}]+\}/g, ':seg');
}

describe('attention adapter destinations resolve to real routes (Dec 2 A13)', () => {
  test('every adapter destination matches a route in App.jsx', () => {
    const routes = clientRoutes();
    expect(routes.length).toBeGreaterThan(50);
    const bad = [];
    for (const { file, route } of adapterRoutes()) {
      const normalized = normalizeAdapterRoute(route);
      if (!routes.some((pattern) => routeMatches(pattern, normalized))) {
        bad.push(`${file}: ${route}`);
      }
    }
    expect(bad).toEqual([]);
  });

  test('no adapter destination uses the dead /business/:id/<section> form', () => {
    // The only live /business/:id/... shapes are /workspace/:tab,
    // /onboarding and the /business/statements list (no id segment).
    const dead = adapterRoutes().filter(({ route }) =>
      /\/business\/\$\{business\.id\}\/(?!workspace\/|onboarding$)[^/]+$/.test(route));
    expect(dead).toEqual([]);
  });

  test('id-carrying destinations use path segments, not query params', () => {
    // JobDetailPage, WorkAgreementPage and the /orders/:id redirect read
    // the id from useParams; a ?jobId= / ?agreementId= / ?orderId= query
    // string is ignored by those pages, so the id must be in the path and
    // no adapter may still pass one of those ids as a query param.
    const files = fs.readdirSync(ADAPTERS_DIR).filter((f) => f.endsWith('.js'));
    const withQueryId = files.filter((file) => {
      const src = fs.readFileSync(path.join(ADAPTERS_DIR, file), 'utf8');
      return /params:\s*\{[^}]*(jobId|agreementId|orderId)\b/.test(src);
    });
    expect(withQueryId).toEqual([]);
    const pathForms = adapterRoutes().filter(({ route }) =>
      /\/(jobs|agreements|orders)\/\$\{[^}]+\}/.test(route));
    // jobs (1), agreements (3), orders (1) = 5 path-segment destinations.
    expect(pathForms).toHaveLength(5);
  });
});
