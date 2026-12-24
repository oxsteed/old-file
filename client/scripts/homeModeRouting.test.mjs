import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { normalizeLaunchDashboardMode } from '../src/utils/launchScope.js';
import { dashboardKeyForMode } from '../src/utils/modeAccess.js';
import * as accessProjection from '../src/utils/accessProjection.js';
import * as personaNavigation from '../src/utils/personaNavigation.js';
import { diditGateSatisfied } from '../src/utils/diditGate.js';
import { isHelperOnboardingRedirectRequired } from '../src/utils/protectedRouteGates.js';

const require = createRequire(import.meta.url);
function component(file, imports) {
  const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const code = transformSync(source, { loader: 'jsx', format: 'cjs', jsx: 'automatic' }).code;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports,
    require: name => name in imports ? imports[name] : require(name) });
  return module.exports.default;
}

test('home selects the active mode without rendering the wrong landing page or bypassing verification', () => {
  let auth = { user: null, loading: true };
  let projection = null;
  let featureAccess = null;
  const rendered = [];
  const imports = {
    '../context/AuthContext': { useAuth: () => auth },
    '../utils/launchScope': { normalizeLaunchDashboardMode },
    '../utils/modeAccess': { dashboardKeyForMode },
    '../utils/accessProjection': accessProjection,
    '../utils/personaNavigation': personaNavigation,
    '../utils/diditGate': { diditGateSatisfied },
    '../utils/protectedRouteGates': { isHelperOnboardingRedirectRequired },
    '../hooks/useAccessProjection': { __esModule: true, default: () => projection },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    './RouteErrorBoundary': { __esModule: true, default: ({ children }) => children },
    './PageLoadingState': { __esModule: true, default: () => React.createElement('i', { 'data-page-loading': 'true' }) },
    './SessionRecoveryBoundary': { __esModule: true, default: ({ children, force }) => force
      ? React.createElement('i', { 'data-session-recovery': 'true' }) : children },
    './featureAccess/FeatureAccessContext': { useFeatureAccess: () => featureAccess },
    'react-router-dom': { useLocation: () => ({ pathname: '/' }),
      Link: ({ to, children, ...props }) => React.createElement('a', { href: to, ...props }, children),
      Navigate: ({ to }) => React.createElement('i', { 'data-redirect': to }) },
  };
  imports['./ProtectedRoute'] = { __esModule: true, default: component('components/ProtectedRoute.jsx', imports) };
  imports['./PersonaWorkspaceNotice'] = { __esModule: true, default: component('components/PersonaWorkspaceNotice.jsx', imports) };
  const Home = component('components/ModeHomeRoute.jsx', imports);
  const page = name => () => { rendered.push(name); return React.createElement('h1', null, name); };
  const props = { DiscoveryPage: page('discovery'), StarterPage: page('starter'), DashboardPage: page('work'), LoadingState: page('verifying') };
  const render = () => { rendered.length = 0; return renderToStaticMarkup(React.createElement(Home, props)); };
  render(); assert.deepEqual(rendered, ['verifying']);
  auth = { user: null, loading: false };
  render(); assert.deepEqual(rendered, ['discovery']);
  // Verification unavailable on a protected route recovers in place
  // instead of a false sign-out redirect, even with no session hint.
  auth = { user: null, loading: false, verificationUnavailable: true };
  const Protected = imports['./ProtectedRoute'].default;
  assert.match(renderToStaticMarkup(React.createElement(Protected, null, 'secret')), /data-session-recovery="true"/);
  auth = { user: null, loading: false };
  // Domain 6 B3: verified only counts while fresh (2-year TTL), so the
  // fixture's verified user carries a fresh verification timestamp; without
  // it the client gate now fails closed, matching the server.
  const base = { id: 1, role: 'helper', email_verified: true, didit_status: 'verified', didit_verified_at: new Date().toISOString() };
  // Active customer mode wins over an older helper role value.
  auth.user = { ...base, default_mode: 'customer' };
  render(); assert.deepEqual(rendered, ['discovery']);
  auth.user = { ...base, default_mode: 'helper' };
  render(); assert.deepEqual(rendered, ['discovery'], 'unavailable projection keeps customer Home');
  projection = { flags: { accessProjection: false } };
  // An explicit rollback preserves the legacy landing.
  for (const default_mode of ['helper', 'business_owner', 'business_manager', 'business_representative', 'business_employee', 'business_support_agent', 'admin']) {
    auth.user = { ...base, default_mode };
    render(); assert.deepEqual(rendered, ['work'], default_mode);
  }
  auth.user = { ...base, role: 'helper_pro' };
  render(); assert.deepEqual(rendered, ['work'], 'legacy provider accounts');
  auth.user = { ...base, default_mode: 'business_owner', email_verified: false };
  assert.match(render(), /data-redirect="\/verify-email"/);
  assert.deepEqual(rendered, []);
  // Legacy/rollback path only: a Didit-pending account
  // that would land on a work dashboard is still sent to /verify-identity.
  // This is the old home identity gate, kept for the rollback contract; the
  // projection-active path below never reaches it.
  auth.user = { ...base, default_mode: 'business_owner', didit_status: 'pending' };
  assert.match(render(), /data-redirect="\/verify-identity"/);
  assert.deepEqual(rendered, []);

  // WP-104 cutover: with the projection on, every account lands in the
  // customer workspace. An approval adds links inside that workspace; it
  // never redirects the account to a separate mode dashboard.
  const on = (personal, organizations = []) => ({ flags: { accessProjection: true }, access: { personal, organizations } });
  auth.user = { ...base, default_mode: 'helper' };
  projection = on(['customer', 'helper.offer_services']);
  const helperHtml = render(); assert.deepEqual(rendered, ['discovery'], 'approved helper lands in the customer workspace');
  // G-13: customer-first landing is kept, but the approved workspace is now
  // discoverable from it: a notice plus working shortcuts to the workspace.
  assert.match(helperHtml, /role="status"[^>]*>progressiveAccess\.home\.workspaceReady/);
  assert.match(helperHtml, /href="\/helper-dashboard"/, 'primary workspace shortcut is a working link');
  assert.match(helperHtml, /href="\/jobs"/, 'capability shortcut is a working link');
  // A Didit-pending customer lands straight on the customer workspace with
  // the projection on: no identity interstitial before the dashboard.
  auth.user = { ...base, default_mode: 'customer', didit_status: 'pending' };
  projection = on(['customer']);
  const pendingHtml = render(); assert.deepEqual(rendered, ['discovery'], 'pending customer lands with no interstitial');
  assert.doesNotMatch(pendingHtml, /data-redirect/);
  auth.user = { ...base, default_mode: 'helper' };
  projection = on(['customer']);
  let html = render(); assert.deepEqual(rendered, ['discovery'], 'revoked helper sees personal Home');
  assert.match(html, /role="status"[^>]*>progressiveAccess\.home\.workspaceUnavailable/);
  auth.user = { ...base, default_mode: 'business_owner' };
  projection = on(['customer'], [{ type: 'business', id: '7', role: 'owner' }]);
  html = render(); assert.deepEqual(rendered, ['discovery'], 'canonical owner lands in the customer workspace');
  assert.match(html, /role="status"[^>]*>progressiveAccess\.home\.workspaceReady/);
  assert.match(html, /href="\/business-hub"/, 'owner primary shortcut is a working link');
  // A franchise applicant resolves through the catalog primary too.
  // (An 'investor' saved preference cannot survive
  // normalizeLaunchDashboardMode: 'investor' is not a dashboard mode, so
  // the investor-reporting primary is covered at the route-map level in
  // adaptiveNavbar.test.mjs instead of here.)
  auth.user = { ...base, default_mode: 'franchise_applicant' };
  projection = on(['customer', 'franchise.operate']);
  html = render(); assert.deepEqual(rendered, ['discovery'], 'franchise applicant lands in the customer workspace');
  assert.match(html, /href="\/franchise\/territory"/);
  // A backed preference whose workspace is not ready shows no workspace
  // notice: the setup path in nav covers it, and no dead link ships.
  auth.user = { ...base, default_mode: 'helper' };
  projection = { flags: { accessProjection: true }, access: { personal: ['customer', 'helper.offer_services'], organizations: [], activation: { 'helper.offer_services': 'needs_setup' } } };
  html = render(); assert.deepEqual(rendered, ['discovery'], 'activation-incomplete helper lands in the customer workspace');
  assert.doesNotMatch(html, /workspaceReady/);
  assert.doesNotMatch(html, /role="status"/);
  auth.user = { ...base, default_mode: 'customer' };
  projection = on(['customer', 'helper.offer_services']);
  html = render(); assert.deepEqual(rendered, ['discovery'], 'an approval never replaces the dashboard choice');
  assert.doesNotMatch(html, /role="status"/);
  auth.user = { ...base, default_mode: 'helper' };
  projection = { flags: { accessProjection: false }, access: { personal: ['customer'] } };
  render(); assert.deepEqual(rendered, ['work'], 'flag off: legacy behaviour');
  // Staff use a separate shell; the customer home route does not project a
  // work dashboard for them while the projection is on.
  auth.user = { ...base, role: 'admin', default_mode: 'admin' };
  projection = on(['customer']);
  render(); assert.deepEqual(rendered, ['discovery'], 'staff roles are not projected');
  // Access control center: a new account inside the starter window gets the
  // simplified starter home instead of Discovery; guests and the legacy work
  // dashboard path are unchanged.
  featureAccess = { loading: false, starter: { active: true, sectorKeys: ['food'] } };
  auth.user = { ...base, default_mode: 'customer' };
  projection = on(['customer']);
  render(); assert.deepEqual(rendered, ['starter'], 'starter home replaces discovery');
  auth.user = null;
  render(); assert.deepEqual(rendered, ['discovery'], 'guests keep the landing page');
  auth.user = { ...base, default_mode: 'helper' };
  projection = { flags: { accessProjection: false } };
  render(); assert.deepEqual(rendered, ['work'], 'legacy work dashboard is untouched');
  featureAccess = { loading: true, starter: { active: true, sectorKeys: [] } };
  auth.user = { ...base, default_mode: 'customer' };
  projection = on(['customer']);
  render(); assert.deepEqual(rendered, ['discovery'], 'no starter home while access loads');
  featureAccess = null;
  projection = null;
});

test('helper activation routes opt into the identity gate; the legacy home keeps its own', () => {
  // WP-104: the Didit gate is dead code unless a route opts in. The helper
  // activation surfaces (/helper-dashboard, /helper/payouts) opt in via
  // requireOnboarded; the legacy home path opts into the identity gate only
  // via requireIdentityVerification, so the rollback contract holds without
  // activating the onboarding-completeness redirect at home.
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/components/ModeHomeRoute.jsx', import.meta.url), 'utf8');
  const gate = readFileSync(new URL('../src/components/ProtectedRoute.jsx', import.meta.url), 'utf8');
  assert.match(app, /path="\/helper-dashboard".*?<ProtectedRoute requireOnboarded>/);
  assert.match(app, /path="\/helper\/payouts".*?<ProtectedRoute requireOnboarded>/);
  assert.match(home, /<ProtectedRoute requireIdentityVerification>/);
  assert.match(gate, /requireOnboarded \|\| requireIdentityVerification/);
});

test('customer discovery exposes bookings while helper actions follow helper access', () => {
  let user;
  let hasHelperAccess = false;
  const Hero = component('components/Hero.jsx', {
    '../context/AuthContext': { useAuth: () => ({ user, hasHelperAccess }) },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    './PrefetchLink': { __esModule: true, default: ({ to, children, ...props }) => React.createElement('a', { href: to, ...props }, children) },
  });
  const render = () => renderToStaticMarkup(React.createElement(Hero));
  // A helper-role account without helper access sees the customer actions.
  user = { role: 'helper', default_mode: 'customer' };
  hasHelperAccess = false;
  let html = render();
  // Homepage parity: one primary (Post Job), Browse Helpers secondary, Order Food quiet text.
  assert.match(html, /href="\/post-job"/);
  assert.match(html, /href="\/restaurants"/);
  assert.doesNotMatch(html, /href="\/my-bookings"/);
  assert.doesNotMatch(html, /href="\/jobs"/);
  // Helper access switches the hero to the work actions, whatever the role.
  user = { role: 'helper', default_mode: 'helper' };
  hasHelperAccess = true;
  html = render();
  assert.match(html, /href="\/jobs"/);
  assert.match(html, /href="\/restaurants"/);
  assert.doesNotMatch(html, /href="\/helper-dashboard"/);
  user = null;
  hasHelperAccess = false;
  html = render();
  assert.match(html, /href="\/join"/);
  assert.match(html, /href="\/restaurants"/);
  assert.match(html, /href="\/helpers"/);
  assert.doesNotMatch(html, /href="\/my-bookings"/);
});
