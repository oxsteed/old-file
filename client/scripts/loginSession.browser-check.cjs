// Real Login + AuthProvider + Axios flow against a synthetic HTTP service.
// No production credentials, accounts, or browser sessions are used.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');

async function fixture({ refreshable = false, legacyOnly = false, refreshFailure = null } = {}) {
  let user = { id: 'synthetic', first_name: 'Synthetic', last_name: 'Person',
    email_verified: true, didit_status: 'verified', didit_verified_at: new Date().toISOString(),
    role: 'helper', onboarding_completed: true };
  const calls = [];
  let accessExpired = false;
  let refreshCount = 0;
  let meFailure = null;
  let delayedMe = null;
  let delayedRefresh = null;
  let loginFailure = null;
  let refreshResponse = null;
  const mocks = {
    'react-i18next': `export const useTranslation=()=>({t:key=>key});`,
    './LanguageContext': `const syncLanguageFromServer=()=>{};
      export const useLanguage=()=>({syncLanguageFromServer});`,
    '../components/AuthNavbar': `export default ()=>null;`,
    '../components/Footer': `export default ()=>null;`,
    '../components/PageMeta': `export default ()=>null;`,
    './PageShell': `export default ({children})=>children;`,
    '@simplewebauthn/browser': `export const startAuthentication=async()=>({id:'synthetic-passkey'});`,
  };
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {BrowserRouter,Routes,Route} from 'react-router-dom';
      import {AuthProvider,useAuth} from './src/context/AuthContext.jsx';
      import Login from './src/pages/Login.jsx';
      import ProtectedRoute from './src/components/ProtectedRoute.jsx';
      import SessionRecoveryBoundary from './src/components/SessionRecoveryBoundary.jsx';
      import api from './src/api/auth.js';window.fixtureAPI=api;
      function Controls(){const auth=useAuth();window.fixtureAuth=auth;return null;}
      function Dashboard(){const {user}=useAuth();return <main><h1>Helper dashboard</h1>
        <p data-user>{user?.id||'Not authenticated'}</p></main>;}
      createRoot(document.getElementById('root')).render(<BrowserRouter><AuthProvider>
        <Controls/><SessionRecoveryBoundary><Routes><Route path="/login" element={<Login/>}/>
        <Route path="/dashboard" element={<ProtectedRoute><Dashboard/></ProtectedRoute>}/></Routes></SessionRecoveryBoundary>
      </AuthProvider></BrowserRouter>);
    ` },
    bundle: true, write: false, jsx: 'automatic', define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
    plugins: [{ name: 'synthetic-login-services', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, args => mocks[args.path]
        ? { path: args.path, namespace: 'fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
    } }],
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/app.js') {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');res.end(bundle.outputFiles[0].contents);return;
    }
    if (!url.pathname.startsWith('/api/')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');return;
    }
    let raw = '';for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    calls.push({ path: url.pathname, method: req.method, body, csrf: req.headers['x-csrf-token'] });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/api/auth/me') {
      const failure = meFailure;
      const unauthenticated = accessExpired || !req.headers.cookie?.includes('fixture_access=valid');
      res.statusCode = failure || (unauthenticated ? 401 : 200);
      const payload = failure ? {error:'Synthetic unavailable'} : unauthenticated ? {error:'No token provided'} : {user:{...user}};
      if (delayedMe) {
        const held = delayedMe;delayedMe = null;
        // Publish no-store headers before holding the body. Otherwise Chrome
        // can coalesce the newer same-URL verification behind this response.
        res.flushHeaders();held.markStarted();await held.promise;
      }
      res.end(JSON.stringify(payload));return;
    }
    if (url.pathname === '/api/auth/refresh') {
      const failure = refreshFailure;
      const responseUser = { ...user };
      if (delayedRefresh) { const held = delayedRefresh;delayedRefresh = null;held.markStarted();await held.promise; }
      if (!refreshable) {
        res.statusCode = 401;res.end('{"error":"No refresh session","code":"no_token"}');return;
      }
      if (failure) {
        res.statusCode = failure.status;
        res.end(JSON.stringify({error:'Synthetic refresh rejection',code:failure.code}));return;
      }
      if (refreshResponse) { res.end(JSON.stringify(refreshResponse));return; }
      if (body.refreshToken) {
        if (!legacyOnly || body.refreshToken !== 'synthetic-legacy-valid') {
          res.statusCode = 401;res.end('{"error":"Session reuse detected","code":"token_reuse"}');return;
        }
        legacyOnly = false;
      } else if (!req.headers.cookie?.includes('fixture_rt=valid')) {
        res.statusCode = 401;res.end('{"error":"Refresh token is required","code":"no_token"}');return;
      }
      refreshCount += 1;accessExpired = false;
      res.setHeader('X-CSRF-Token', 'synthetic-rotated-csrf');
      res.setHeader('Set-Cookie', ['fixture_access=valid; HttpOnly; SameSite=Lax; Path=/',
        'fixture_rt=valid; HttpOnly; SameSite=Lax; Path=/',
        `fixture_identity=${responseUser.id}; HttpOnly; SameSite=Lax; Path=/`]);
      res.end(JSON.stringify({ success:true,user:responseUser }));return;
    }
    if (url.pathname === '/api/auth/login' && (!body.email || !body.password)) {
      res.statusCode = 400;res.end('{"error":"Missing credentials"}');return;
    }
    if (url.pathname === '/api/passkeys/authentication/options') {
      res.end('{"options":{},"token":"synthetic-challenge"}');return;
    }
    if (['/api/auth/login','/api/auth/login/2fa','/api/auth/verify-otp','/api/passkeys/authentication/verify'].includes(url.pathname)) {
      if (loginFailure) { res.statusCode=loginFailure;res.end('{"error":"Synthetic incorrect credentials"}');return; }
      accessExpired = false;
      res.setHeader('Set-Cookie', ['fixture_access=valid; HttpOnly; SameSite=Lax; Path=/',
        'fixture_rt=valid; HttpOnly; SameSite=Lax; Path=/',
        `fixture_identity=${user.id}; HttpOnly; SameSite=Lax; Path=/`]);
      res.end(JSON.stringify({ user }));return;
    }
    if (url.pathname === '/api/auth/logout') {
      res.setHeader('Set-Cookie', ['fixture_access=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
        'fixture_rt=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
        'fixture_identity=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0']);
      res.end('{"success":true}');return;
    }
    if (url.pathname === '/api/auth/profile') {
      res.statusCode = accessExpired ? 401 : 200;
      res.end(JSON.stringify(accessExpired ? { error:'Synthetic expired access' } : { success:true, user }));return;
    }
    if (url.pathname === '/api/protected-write') {
      res.statusCode = accessExpired ? 401 : 200;
      res.end(JSON.stringify({ success: !accessExpired }));return;
    }
    res.statusCode = 404;res.end('{"error":"Unexpected fixture request"}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  return { browser, calls, url: `http://127.0.0.1:${server.address().port}`,
    expireAccess() { accessExpired = true; },
    setMeFailure(status) { meFailure = status; },
    setRefreshFailure(failure) { refreshFailure = failure; },
    setRefreshResponse(value) { refreshResponse = value; },
    setLoginFailure(status) { loginFailure = status; },
    setUser(value) { user = { ...user, ...value }; },
    delayMe() {
      let release,markStarted;const promise=new Promise(resolve=>{release=resolve;});
      const started=new Promise(resolve=>{markStarted=resolve;});delayedMe={promise,markStarted};
      return Object.assign(()=>{delayedMe=null;release();},{started});
    },
    delayRefresh() {
      let release,markStarted;const promise=new Promise(resolve=>{release=resolve;});
      const started=new Promise(resolve=>{markStarted=resolve;});delayedRefresh={promise,markStarted};
      return Object.assign(()=>{delayedRefresh=null;release();},{started});
    },
    async close() { await browser.close();await new Promise(resolve => server.close(resolve)); } };
}

test('password login reaches the authenticated dashboard with exactly one credential request', async () => {
  const env = await fixture();
  try {
    const page = await env.browser.newPage();
    const errors = [];page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${env.url}/login`);
    await page.locator('#email').waitFor({ timeout: 5000 }).catch(() => {
      throw new Error(`Login fixture failed to render: ${JSON.stringify(errors)}`);
    });
    await page.locator('#email').fill('synthetic@example.invalid');
    await page.locator('#password').fill('Synthetic-password1');
    await page.locator('#terms-agree').check();
    await page.locator('#signature-name').fill('Synthetic Person');
    await page.evaluate(()=>localStorage.setItem('refreshToken','synthetic-legacy-revoked'));
    await page.locator('button[type="submit"]').click();
    await page.waitForURL('**/dashboard');
    assert.equal(await page.locator('[data-user]').innerText(), 'synthetic');
    assert.equal(env.calls.filter(call => call.path === '/api/auth/login').length, 1);
    assert.equal(env.calls.find(call => call.path === '/api/auth/login').body.email, 'synthetic@example.invalid');
    assert.equal(await page.evaluate(()=>localStorage.getItem('refreshToken')),null);
    assert.deepEqual(errors, []);
    // A reload still recognizes the cookie-established session.
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[data-user]')?.textContent === 'synthetic');
  } finally { await env.close(); }
});

test('two-factor and OTP verification hydrate the current authenticated account', async()=>{
  const env=await fixture();
  try {
    const page=await env.browser.newPage();await page.goto(`${env.url}/login`);await page.locator('#email').waitFor();
    await page.evaluate(()=>window.fixtureAuth.completeTwoFactor({synthetic:true}));
    assert.equal(await page.evaluate(()=>window.fixtureAuth.user?.id),'synthetic');
    await page.goto(`${env.url}/dashboard`);
    await page.locator('[data-user]').waitFor();
    assert.equal(await page.locator('[data-user]').innerText(),'synthetic');
    env.setUser({id:'otp-account'});
    await page.evaluate(()=>window.fixtureAuth.verifyOTP({synthetic:true}));
    assert.equal(await page.locator('[data-user]').innerText(),'otp-account');
    assert.equal(env.calls.filter(call=>call.path==='/api/auth/login/2fa').length,1);
    assert.equal(env.calls.filter(call=>call.path==='/api/auth/verify-otp').length,1);
  } finally { await env.close(); }
});

test('an older rejected refresh cannot expire a newer password login', async () => {
  const env = await fixture({ refreshable:true });
  let release = () => {};
  try {
    const page = await env.browser.newPage();await seedCookieSession(page,env.url);
    await page.goto(`${env.url}/dashboard`);await page.locator('[data-user]').waitFor();
    env.expireAccess();env.setRefreshFailure({status:401,code:'token_revoked'});release=env.delayRefresh();
    await page.evaluate(()=>{window.oldVerification=window.fixtureAuth.refreshUser().catch(error=>error.code);});
    await release.started;
    env.setRefreshFailure(null);env.setUser({id:'new-account'});
    await queueLoginAfterRefresh(page, release);
    assert.equal(await page.locator('[data-user]').innerText(),'new-account');
    release();await page.evaluate(()=>window.oldVerification);
    assert.equal(await page.locator('[data-user]').innerText(),'new-account');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('user')).id),'new-account');
  } finally { release();await env.close(); }
});

test('an older successful refresh neither overwrites new-account storage nor replays a private write', async () => {
  const env=await fixture({refreshable:true});let release=()=>{};
  try {
    const page=await env.browser.newPage();await seedCookieSession(page,env.url);
    await page.goto(`${env.url}/dashboard`);await page.locator('[data-user]').waitFor();
    env.expireAccess();release=env.delayRefresh();
    await page.evaluate(()=>{window.oldWrite=window.fixtureAPI.post('/protected-write',{synthetic:true}).catch(error=>error.code);});
    await release.started;env.setUser({id:'new-account'});
    await queueLoginAfterRefresh(page, release);
    release();await page.evaluate(()=>window.oldWrite);
    assert.equal(await page.locator('[data-user]').innerText(),'new-account');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('user')).id),'new-account');
    assert.equal(env.calls.filter(call=>call.path==='/api/protected-write').length,1);
    const cookies = await page.context().cookies();
    assert.equal(cookies.find(cookie => cookie.name === 'fixture_identity')?.value, 'new-account');
  } finally { release();await env.close(); }
});

async function queueLoginAfterRefresh(page, release) {
  await page.evaluate(() => { window.queuedLogin = window.fixtureAuth.login({ email:'new@example.invalid', password:'Synthetic-password1' }); });
  await page.waitForFunction(async () => (await navigator.locks.query()).pending.some(lock => lock.name === 'oxsteed-auth-refresh'));
  release();
  await page.evaluate(() => window.queuedLogin);
}

test('logout in another tab waits for refresh cookies before clearing the shared session', async () => {
  const env = await fixture({ refreshable:true });
  let release = () => {};
  try {
    const context = await env.browser.newContext();
    const first = await context.newPage();
    const second = await context.newPage();
    await seedCookieSession(first, env.url);
    await first.goto(env.url+'/dashboard');
    await first.locator('[data-user]').waitFor();
    await second.goto(env.url+'/dashboard');
    await second.locator('[data-user]').waitFor();
    release = env.delayRefresh();
    await first.evaluate(() => { window.pendingRotation = window.fixtureAuth.refreshSession().catch(error => error.code); });
    await release.started;
    await second.evaluate(() => { window.pendingLogout = window.fixtureAuth.logout(); });
    await second.waitForFunction(async () => (await navigator.locks.query()).pending.some(lock => lock.name === 'oxsteed-auth-refresh'));
    assert.equal(env.calls.some(call => call.path === '/api/auth/logout'), false);
    release();
    await second.evaluate(() => window.pendingLogout);
    await first.evaluate(() => window.pendingRotation);
    await first.waitForURL('**/login');
    assert.equal(await first.locator('[data-user]').count(), 0);
    const cookies = await context.cookies();
    assert.equal(cookies.some(cookie => cookie.name.startsWith('fixture_')), false);
  } finally { release(); await env.close(); }
});

test('a profile write can refresh and retry without nesting the cookie lock', { timeout:15000 }, async () => {
  const env = await fixture({ refreshable:true });
  try {
    const page = await env.browser.newPage();
    await seedCookieSession(page,env.url);
    await page.goto(env.url+'/dashboard');
    await page.locator('[data-user]').waitFor();
    env.expireAccess();
    const result = await page.evaluate(async () => {
      const { data } = await window.fixtureAPI.put('/auth/profile',{ first_name:'Synthetic edit' });
      return data.success;
    });
    assert.equal(result,true);
    assert.equal(env.calls.filter(call=>call.path==='/api/auth/refresh').length,1);
    const writes=env.calls.filter(call=>call.path==='/api/auth/profile');
    assert.equal(writes.length,2);
    assert.equal(writes[1].csrf,'synthetic-rotated-csrf');
  } finally { await env.close(); }
});

test('an older 401 cannot start a refresh after the account has changed', async()=>{
  const env=await fixture({refreshable:true});let release=()=>{};
  try {
    const page=await env.browser.newPage();await seedCookieSession(page,env.url);
    await page.goto(`${env.url}/dashboard`);await page.locator('[data-user]').waitFor();
    env.setMeFailure(401);release=env.delayMe();
    await page.evaluate(()=>{window.oldVerification=window.fixtureAuth.refreshUser().catch(()=>{});});
    await release.started;env.setMeFailure(null);env.setUser({id:'new-account'});
    await page.evaluate(()=>window.fixtureAuth.login({email:'new@example.invalid',password:'Synthetic-password1'}));
    release();await page.evaluate(()=>window.oldVerification);
    assert.equal(await page.locator('[data-user]').innerText(),'new-account');
    assert.equal(env.calls.filter(call=>call.path==='/api/auth/refresh').length,0);
  } finally { release();await env.close(); }
});

test('a stalled refresh times out without signing out and releases the lock for recovery', {timeout:45000}, async()=>{
  const env=await fixture({refreshable:true});let release=()=>{};
  try {
    const page=await env.browser.newPage();await seedCookieSession(page,env.url);
    await page.goto(`${env.url}/dashboard`);await page.locator('[data-user]').waitFor();
    release=env.delayRefresh();
    const code=await page.evaluate(()=>window.fixtureAuth.refreshSession().catch(error=>error.code));
    assert.equal(code,'ECONNABORTED');
    assert.equal(await page.locator('[data-user]').innerText(),'synthetic');
    await page.evaluate(()=>window.fixtureAuth.refreshSession());
    assert.equal(await page.locator('[data-user]').innerText(),'synthetic');
  } finally { release();await env.close(); }
});

test('unverified refresh responses and incorrect credentials do not expire a verified session', async()=>{
  const env=await fixture({refreshable:true});
  try {
    const page=await env.browser.newPage();await seedCookieSession(page,env.url);
    await page.goto(`${env.url}/dashboard`);await page.locator('[data-user]').waitFor();
    env.setRefreshResponse({});
    assert.equal(await page.evaluate(()=>window.fixtureAuth.refreshSession().catch(error=>error.code)),'AUTH_REFRESH_UNVERIFIED');
    assert.equal(await page.locator('[data-user]').innerText(),'synthetic');
    const before=env.calls.filter(call=>call.path==='/api/auth/refresh').length;
    env.setLoginFailure(401);
    await page.evaluate(()=>window.fixtureAuth.login({email:'wrong@example.invalid',password:'Synthetic-wrong'}).catch(()=>{}));
    assert.equal(await page.locator('[data-user]').innerText(),'synthetic');
    assert.equal(env.calls.filter(call=>call.path==='/api/auth/refresh').length,before);
  } finally { await env.close(); }
});

test('unavailable startup keeps the destination unverified until a visible retry succeeds', async () => {
  const env = await fixture({ refreshable:true });
  try {
    const page = await env.browser.newPage();
    await seedCookieSession(page, env.url);
    env.setMeFailure(503);
    await page.goto(`${env.url}/dashboard`);
    await page.getByRole('heading',{name:'sessionRecovery.title'}).waitFor();
    assert.ok(page.url().endsWith('/dashboard'));
    assert.equal(await page.locator('[data-user]').count(), 0);
    assert.equal(await page.locator('#email').count(), 0);
    env.setMeFailure(null);
    await page.getByRole('button',{name:'sessionRecovery.retry'}).click();
    await page.getByRole('heading',{name:'Helper dashboard'}).waitFor();
    assert.equal(await page.locator('[data-user]').innerText(), 'synthetic');
  } finally { await env.close(); }
});

test('transient explicit refresh preserves the verified user; real expiry still clears it', async () => {
  const env = await fixture({refreshable:true});
  try {
    const page = await env.browser.newPage();
    await seedCookieSession(page, env.url);
    await page.goto(`${env.url}/dashboard`);
    await page.locator('[data-user]').waitFor();
    for (const status of [408,429,503]) {
      env.setRefreshFailure({status,code:'temporary'});
      await page.evaluate(()=>window.fixtureAuth.refreshSession().catch(()=>{}));
      assert.equal(await page.locator('[data-user]').innerText(),'synthetic');
    }
    env.setRefreshFailure({status:401,code:'token_revoked'});
    await page.evaluate(()=>window.fixtureAuth.refreshSession().catch(()=>{}));
    await page.waitForURL('**/login');
    assert.equal(await page.locator('[data-user]').count(),0);
  } finally { await env.close(); }
});

test('an older verification failure cannot clear a newer verified account', async () => {
  const env = await fixture({refreshable:true});
  try {
    const page = await env.browser.newPage();
    await seedCookieSession(page, env.url);
    await page.goto(`${env.url}/dashboard`);
    await page.locator('[data-user]').waitFor();
    env.setMeFailure(403);
    const release = env.delayMe();
    const before = env.calls.length;
    await page.evaluate(()=>{window.pendingVerification=window.fixtureAuth.refreshUser().catch(()=>{});});
    await page.waitForTimeout(100);
    assert.ok(env.calls.slice(before).some(call=>call.path==='/api/auth/me'));
    await page.evaluate(()=>window.fixtureAuth.setUser({id:'new-account',role:'helper',email_verified:true,didit_status:'verified'}));
    release();
    await page.evaluate(()=>window.pendingVerification);
    assert.equal(await page.locator('[data-user]').innerText(),'new-account');
  } finally { await env.close(); }
});

test('cross-tab account changes clear private state before hydrating the new account', async () => {
  const env = await fixture();
  try {
    const context = await env.browser.newContext();
    const first = await context.newPage();
    const second = await context.newPage();
    await seedCookieSession(first, env.url);
    await first.goto(`${env.url}/dashboard`);
    await first.locator('[data-user]').waitFor();
    await second.goto(`${env.url}/dashboard`);
    await second.locator('[data-user]').waitFor();

    env.setUser({ id: 'new-account' });
    await first.evaluate(() => window.fixtureAuth.setUser({
      id: 'new-account', role: 'helper', email_verified: true, didit_status: 'verified',
    }));
    await second.waitForFunction(() => document.querySelector('[data-user]')?.textContent === 'new-account');
    assert.equal(await second.locator('[data-user]').innerText(), 'new-account');

    await first.evaluate(() => window.fixtureAuth.logout());
    await second.waitForURL('**/login');
    assert.equal(await second.locator('[data-user]').count(), 0);
    await context.close();
  } finally { await env.close(); }
});

async function seedLegacyStorage(page, token) {
  await page.addInitScript(value => {
    if (!localStorage.getItem('fixture-seeded')) {
      localStorage.setItem('refreshToken', value);
      localStorage.setItem('accessToken', 'synthetic-legacy-access');
      localStorage.setItem('fixture-seeded', '1');
    }
  }, token);
}

async function seedCookieSession(page, url) {
  await page.context().addCookies(['fixture_access', 'fixture_rt'].map(name => ({
    name,value:'valid',url,httpOnly:true,sameSite:'Lax',
  })));
}

test('expired access uses the fresh cookie instead of stale legacy storage across repeated reloads', async () => {
  const env = await fixture({ refreshable:true });
  try {
    const page = await env.browser.newPage();
    await seedCookieSession(page, env.url);
    await seedLegacyStorage(page, 'synthetic-legacy-revoked');
    env.expireAccess();
    await page.goto(`${env.url}/dashboard`);
    await page.getByRole('heading',{name:'Helper dashboard'}).waitFor();
    assert.equal(await page.locator('[data-user]').innerText(),'synthetic');
    env.expireAccess();await page.reload();
    await page.getByRole('heading',{name:'Helper dashboard'}).waitFor();
    const refreshes = env.calls.filter(call=>call.path==='/api/auth/refresh');
    assert.equal(refreshes.length,2);
    assert.ok(refreshes.every(call=>!call.body.refreshToken));
    assert.equal(await page.evaluate(()=>localStorage.getItem('refreshToken')),null);
    assert.equal(await page.evaluate(()=>localStorage.getItem('accessToken')),null);
  } finally { await env.close(); }
});

test('legacy-only sessions migrate once, then use the cookie on the next access expiry', async () => {
  const env = await fixture({ refreshable:true,legacyOnly:true });
  try {
    const page = await env.browser.newPage();
    await seedLegacyStorage(page,'synthetic-legacy-valid');
    await page.goto(`${env.url}/dashboard`);
    await page.getByRole('heading',{name:'Helper dashboard'}).waitFor();
    env.expireAccess();await page.reload();
    await page.getByRole('heading',{name:'Helper dashboard'}).waitFor();
    const refreshes = env.calls.filter(call=>call.path==='/api/auth/refresh');
    assert.deepEqual(refreshes.map(call=>call.body),[{}, {refreshToken:'synthetic-legacy-valid'}, {}]);
  } finally { await env.close(); }
});

test('reuse detection does not fall back to a legacy token or bypass protected routes', async () => {
  const env = await fixture({ refreshable:true,refreshFailure:{status:401,code:'token_reuse'} });
  try {
    const page = await env.browser.newPage();
    await seedLegacyStorage(page,'synthetic-legacy-valid');
    await page.goto(`${env.url}/dashboard`);
    await page.waitForURL('**/login');
    assert.deepEqual(env.calls.filter(call=>call.path==='/api/auth/refresh').map(call=>call.body),[{}]);
    assert.equal(await page.evaluate(()=>localStorage.getItem('refreshToken')),null);
  } finally { await env.close(); }
});

test('passkey login hydrates shared authentication without posting its response to password login', async () => {
  const env = await fixture();
  try {
    const page = await env.browser.newPage();
    const errors = [];page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${env.url}/login`);
    await page.locator('#email').waitFor({ timeout: 5000 }).catch(() => {
      throw new Error(`Login fixture failed to render: ${JSON.stringify(errors)}`);
    });
    await page.locator('#email').fill('synthetic@example.invalid');
    await page.evaluate(()=>localStorage.setItem('refreshToken','synthetic-legacy-revoked'));
    // P1-113/D-2474: passkey sign-in needs the same agreement + signature
    // as password sign-in; the shared prerequisites disable it until met.
    assert.equal(await page.getByRole('button', { name: 'login.signInWithPasskey' }).isDisabled(), true);
    assert.equal(env.calls.filter(call => call.path.startsWith('/api/passkeys/authentication')).length, 0);
    await page.locator('#terms-agree').check();
    await page.locator('#signature-name').fill('Synthetic Person');
    await page.getByRole('button', { name: 'login.signInWithPasskey' }).click();
    await page.waitForURL('**/dashboard');
    assert.equal(await page.locator('[data-user]').innerText(), 'synthetic');
    assert.equal(env.calls.filter(call => call.path === '/api/auth/login').length, 0);
    assert.equal(env.calls.filter(call => call.path === '/api/passkeys/authentication/verify').length, 1);
    assert.equal(await page.evaluate(()=>localStorage.getItem('refreshToken')),null);
    assert.deepEqual(errors, []);
  } finally { await env.close(); }
});
