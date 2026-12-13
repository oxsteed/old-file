const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const catalogs = Object.fromEntries(['en', 'fr', 'ar'].map(language => {
  const legacy = JSON.parse(fs.readFileSync(path.join(root, `src/locales/${language}.json`)));
  return [language, { translation: Object.fromEntries(['nav', 'statementCenter', 'businessHub', 'common', 'applications'].map(key => [key, legacy[key]])),
    common: JSON.parse(fs.readFileSync(path.join(root, `src/i18n/locales/${language}/common.json`))) }];
}));
const shotDir = process.env.MYAPPS_SCREENSHOT_DIR || path.join(os.tmpdir(), 'oxsteed-myapplications-screenshots');
const longBusiness = 'Second Business';
const now = '2026-12-01T12:00:00.000Z';

// Spec 7.3: the unified My applications inbox end to end. One row per
// canonical group, plus an invited row and a needs-information row whose
// upload moves it to In review.
const defaultApplications = [
  { id: 'app-1', source: 'access_request', sourceId: 'req-1', status: 'draft', group: 'action', capability: 'business.own', needsAction: true, createdAt: now, updatedAt: now },
  { id: 'app-2', source: 'access_request', sourceId: 'req-2', status: 'needs_information', group: 'action', capability: 'helper.offer_services', needsAction: true, reviewerPrompt: 'Upload proof of insurance', responseDueAt: '2026-12-10T00:00:00.000Z', createdAt: now, updatedAt: now },
  { id: 'app-3', source: 'invitation', sourceId: 'inv-1', status: 'invited', group: 'action', title: longBusiness, needsAction: true, createdAt: now, updatedAt: now },
  { id: 'app-4', source: 'access_request', sourceId: 'req-4', status: 'in_review', group: 'in_review', capability: 'restaurant.own', needsAction: false, createdAt: now, updatedAt: now, submittedAt: now },
  { id: 'app-5', source: 'access_request', sourceId: 'req-5', status: 'approved', group: 'approved', capability: 'tool_owner.list_equipment', needsAction: false, openHref: '/tool-rentals', createdAt: now, updatedAt: now, decidedAt: now },
  { id: 'app-6', source: 'access_request', sourceId: 'req-6', status: 'declined', group: 'closed', capability: 'consultant.accept_paying_clients', needsAction: false, canReapply: true, createdAt: now, updatedAt: now, decidedAt: now },
];
const projections = {
  customer: { flags: { accessProjection: true }, access: { personal: ['customer'], organizations: [] } },
};

async function buildBundle() {
  // The /me/applications mock reads window.fixtureApplications live and
  // recomputes counts/badgeCount, so accept/upload mutations are visible
  // on the next inbox reload. ?apps=empty serves the empty state.
  const fixtureApi = `export default {get: async path => {
      if (path === '/me/applications') {
        if (new URLSearchParams(window.location.search).get('apps') === 'empty') return {data: {items: [], counts: {all: 0, action: 0, in_review: 0, approved: 0, closed: 0}, badgeCount: 0}};
        const items = window.fixtureApplications.items || [];
        const counts = {all: items.length, action: 0, in_review: 0, approved: 0, closed: 0};
        for (const item of items) if (counts[item.group] !== undefined) counts[item.group]++;
        const badgeCount = items.filter(i => i.needsAction && ['draft', 'needs_information', 'invited'].includes(i.status)).length;
        return {data: {items, counts, badgeCount}};
      }
      if (path === '/oxsteed-credit/participants/me') return {data: {participants: []}};
      if (path === '/businesses/invitations') return {data: {invitations: []}};
      if (path === '/notifications') return {data: []};
      if (path === '/messages/conversations') return {data: [{unread_count: window.unreadCount}]};
      if (path === '/messages/guest-inquiries') return {data: [{unread_count: window.unreadCount}]};
      if (path === '/me/businesses') return {data: {data: {items: window.fixtureBusinesses}}};
      return {data: []};
    }, post: async (path, body) => {
      const invite = path.match(/^\\/businesses\\/invitations\\/([^/]+)\\/(accept|decline)$/);
      if (invite) {
        window.fixtureCalls.push({method: 'post', path});
        window.fixtureApplications.items = (window.fixtureApplications.items || []).filter(i => !(i.source === 'invitation' && String(i.sourceId) === invite[1]));
        return {data: {}};
      }
      return {data: {}};
    }, put: async () => ({data: {}}), delete: async () => ({data: {}})};`;
  const accessApi = `export const accessAPI = {
    getAccess: async () => ({access: {personal: [], organizations: [], activation: {}}}),
    listRequests: async () => ({requests: []}),
    listPolicies: async () => ({policies: []}),
    listMyGrants: async () => [],
    getAccessHistory: async () => [],
    getRequest: async (id) => window.fixtureRequests[id] || null,
    createRequest: async () => { throw new Error('not used in this fixture'); },
    transition: async () => ({}),
    updateRequest: async () => ({}),
    listMyAttachments: async (id) => ({attachments: window.fixtureAttachments[id] || []}),
    addMyAttachment: async (id, file) => {
      window.fixtureCalls.push({method: 'addMyAttachment', requestId: id, name: file && file.name});
      (window.fixtureAttachments[id] = window.fixtureAttachments[id] || []).push({id: 'att-1', fileName: (file && file.name) || 'proof.pdf', sizeBytes: 1024, createdAt: '2026-12-01T00:00:00.000Z'});
      // The server moves a needs_information request to in_review once the
      // applicant uploads the requested proof.
      for (const item of (window.fixtureApplications.items || [])) {
        if (item.source === 'access_request' && String(item.sourceId) === String(id) && item.status === 'needs_information') {
          item.status = 'in_review'; item.group = 'in_review'; item.needsAction = false;
        }
      }
      return {};
    },
    deleteMyAttachment: async () => ({}),
  };`;
  const mocks = {
    // Contexts must resolve to ONE module instance per context: the harness
    // and the page import them through different relative specifiers, and a
    // second createContext() would give the page a default (empty) value
    // instead of the harness-provided user, leaving the page blank.
    'AuthContext': `import React from 'react'; export const AuthContext=React.createContext({}); export const useAuth=()=>React.useContext(AuthContext);`,
    'LanguageContext': `import React from 'react'; export const LanguageContext=React.createContext({}); export const useLanguage=()=>React.useContext(LanguageContext);`,
    'ThemeContext': `import React from 'react'; export const ThemeContext=React.createContext({}); export const useTheme=()=>React.useContext(ThemeContext);`,
    '../hooks/useSocket': `export const useSocket=()=>({socket:window.fixtureSocket});`,
    './useSocket': `export const useSocket=()=>({socket:window.fixtureSocket});`,
    '../api/axios': fixtureApi,
    '../../api/axios': fixtureApi,
    './axios': fixtureApi,
    '../api/accountSnapshot': `import api from '../api/axios'; export function getAccountSnapshot(userId, path, params) { return api.get(path, params ? { params } : undefined); } export function invalidateAccountSnapshots() {};`,
    '../api/businesses': `export const listBusinesses=async()=>[]; export const listManagedBusinesses=async()=>[];`,
    '../api/vortex': `export const getMyBusinesses=async()=>({items:window.fixtureBusinesses}); export const setWorkspaceContext=async id=>{window.fixtureWorkspace=id;};`,
    '../../api/access': accessApi,
    '../../api/signupProvisioning': `export const listMyProvisioningRequests=async()=>({requests:[]}); export const getMyProvisioningReceipt=async()=>null; export const createPartnerApplicationRequest=async()=>({}); export const completeProvisioningIntake=async()=>({}); export const acknowledgeProvisioningOwner=async()=>({}); export const verifyProvisioningActivation=async()=>({});`,
    './PrefetchLink': `export {Link as default} from 'react-router-dom';`,
    './OxSteedNetworkSwitcher': `export default ()=>null;`,
    '../../components/registration/AccessRequestEditor': `export default ()=>null;`,
    '../../components/Footer': `export default ()=>null;`,
    // The access projection is the navbar's only mode signal now; drive it
    // from window.fixtureProjection so configure() can swap scenarios.
    '../hooks/useAccessProjection': `export const ACCESS_CHANGED_EVENT = 'oxsteed:access-changed'; export const notifyAccessChanged = () => window.dispatchEvent(new Event('oxsteed:access-changed')); export default ()=>window.fixtureProjection ?? null;`,
    '../../hooks/useAccessProjection': `export const ACCESS_CHANGED_EVENT = 'oxsteed:access-changed'; export const notifyAccessChanged = () => window.dispatchEvent(new Event('oxsteed:access-changed')); export default ()=>window.fixtureProjection ?? null;`,
  };
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {BrowserRouter,useNavigate} from 'react-router-dom';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {createInstance} from 'i18next'; import {I18nextProvider} from 'react-i18next';
      import ApplicationsPage from './src/pages/Settings/ApplicationsPage.jsx';
      import {AuthContext} from '../context/AuthContext'; import {LanguageContext} from '../context/LanguageContext'; import {ThemeContext} from '../context/ThemeContext';
      const queryClient=new QueryClient(); const i18n=createInstance(); await i18n.init({lng:'en',fallbackLng:'en',fallbackNS:['common'],resources:${JSON.stringify(catalogs)},interpolation:{escapeValue:false}});
      window.fixtureBusinesses=[]; window.unreadCount=0; window.fixtureProjection=${JSON.stringify(projections.customer)};
      window.fixtureApplications={items:${JSON.stringify(defaultApplications)}};
      window.fixtureCalls=[]; window.fixtureAttachments={};
      window.fixtureRequests={'req-2':{request:{id:'req-2',capability:'helper.offer_services',status:'needs_information',version:1,createdAt:'${now}',updatedAt:'${now}'},history:[]}};
      const events=new Map(); window.fixtureSocket={on:(name,fn)=>{if(!events.has(name))events.set(name,new Set());events.get(name).add(fn);},off:(name,fn)=>events.get(name)?.delete(fn)};
      window.emitUnread=()=>events.get('messages:read')?.forEach(fn=>fn());
      function Harness(){
        const navigate=useNavigate(); const [config,setConfig]=React.useState({scenario:'customer',language:'en',theme:'light'});
        const [language,setLanguageState]=React.useState('en');
        const setLanguage=async code=>{setLanguageState(code);await i18n.changeLanguage(code);document.documentElement.dir=code==='ar'?'rtl':'ltr';};
        window.configure=async options=>{window.fixtureBusinesses=options.businesses||[];window.fixtureSupport=!!options.support;window.fixtureProjection=options.projection??null;if(options.language)await setLanguage(options.language);document.documentElement.dataset.theme=options.theme||'light';document.documentElement.classList.toggle('dark',options.theme!=='light');setConfig(options);await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);};
        window.fixtureNavigate=navigate;
        const user=config.anonymous?null:{id:config.userId||1,didit_status:'verified'};
        const hasHelperAccess=(window.fixtureProjection?.access?.personal||[]).includes('helper.offer_services');
        return <I18nextProvider i18n={i18n}><AuthContext.Provider value={{user,hasHelperAccess,logout:()=>{window.fixtureLoggedOut=true;setConfig({...config,anonymous:true});},refreshUser:async()=>{}}}>
          <LanguageContext.Provider value={{language,setLanguage,preferredLanguage:'en',setPreferredLanguage:()=>{},availableLanguages:[{code:'en',nativeName:'English',flag:'🇺🇸'},{code:'fr',nativeName:'Français',flag:'🇫🇷'},{code:'ar',nativeName:'العربية',flag:'🇸🇦'}]}}>
          <ThemeContext.Provider value={{isDark:config.theme!=='light',toggleTheme:()=>{}}}><ApplicationsPage/></ThemeContext.Provider>
          </LanguageContext.Provider></AuthContext.Provider></I18nextProvider>;
      }
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={queryClient}><BrowserRouter><Harness/></BrowserRouter></QueryClientProvider>);`, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, jsx: 'automatic', format: 'esm', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'myapps-fixture-dependencies', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, args => {
        const context = args.path.match(/\/context\/(AuthContext|LanguageContext|ThemeContext)$/);
        if (context) return { path: context[1], namespace: 'myapps-fixture' };
        return mocks[args.path] ? { path: args.path, namespace: 'myapps-fixture' } : undefined;
      });
      plugin.onLoad({ filter: /.*/, namespace: 'myapps-fixture' }, args => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
    }}],
  });
  const css = '*{box-sizing:border-box}body{margin:0}button{font:inherit}'+fs.readFileSync(path.join(root, 'src/index.css'), 'utf8').replace(/^@(?:import|config).*$/gm, '') + fs.readFileSync(path.join(root, 'src/styles/BusinessSwitcher.css'), 'utf8') + fs.readFileSync(path.join(root, 'src/components/Navbar.css'), 'utf8') + fs.readFileSync(path.join(root, 'src/styles/ApplicationsInbox.css'), 'utf8');
  return { bundle, css };
}

async function startServer(bundle, css) {
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(bundle.outputFiles[0].contents); }
    else if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else res.end('<html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function launch() {
  return chromium.launch({ headless: true, channel: 'chrome' });
}

const tabCount = async (page, name) => {
  const tab = page.getByRole('tab', { name });
  const text = await tab.textContent();
  return Number((text || '').replace(/[^0-9]/g, '') || 0);
};

test('My applications inbox: filters, invite accept, upload to In review, detail drawer, RTL and mobile drawer', { timeout: 120_000 }, async () => {
  const { bundle, css } = await buildBundle();
  const server = await startServer(bundle, css);
  let browser;
  try {
    browser = await launch();
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/settings/applications`);
    await page.waitForFunction(() => window.configure);
    await page.evaluate(options => window.configure(options), { scenario: 'customer', projection: projections.customer, language: 'en', theme: 'light' });
    await page.setViewportSize({ width: 1600, height: 900 });

    // Light theme: all six rows render, with the aggregator counts.
    await page.locator('.ox-apps-row').first().waitFor();
    assert.equal(await page.locator('.ox-apps-row').count(), 6);
    assert.equal(await tabCount(page, 'All'), 6);
    assert.equal(await tabCount(page, 'Needs action'), 3);
    assert.equal(await tabCount(page, 'In review'), 1);
    assert.equal(await tabCount(page, 'Approved'), 1);
    assert.equal(await tabCount(page, 'Closed'), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no overflow: light 1600');
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, 'my-applications-light-1600.png') });

    // Filters narrow the rows to the group.
    await page.getByRole('tab', { name: 'Needs action' }).click();
    assert.equal(await page.locator('.ox-apps-row').count(), 3);
    await page.getByRole('tab', { name: 'In review' }).click();
    assert.equal(await page.locator('.ox-apps-row').count(), 1);
    await page.getByRole('tab', { name: 'Approved' }).click();
    assert.equal(await page.locator('.ox-apps-row').count(), 1);
    await page.getByRole('tab', { name: 'Closed' }).click();
    assert.equal(await page.locator('.ox-apps-row').count(), 1);
    await page.getByRole('tab', { name: 'All' }).click();
    assert.equal(await page.locator('.ox-apps-row').count(), 6);

    // Detail drawer opens from a row and closes again.
    await page.locator('.ox-apps-row').first().getByRole('button', { name: 'View details' }).click();
    await page.getByRole('dialog').waitFor();
    assert.ok(await page.getByRole('dialog').locator('.ox-apps-timeline').count(), 1);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.getByRole('dialog').count(), 0);

    // Accept invite: the invited row leaves the inbox and the
    // needs-action count drops.
    const invited = page.locator('.ox-apps-row', { hasText: longBusiness });
    await invited.getByRole('button', { name: 'Accept', exact: true }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll('.ox-apps-row')].some(row => row.textContent.includes('Second Business')));
    assert.equal(await page.locator('.ox-apps-row').count(), 5);
    assert.equal(await tabCount(page, 'Needs action'), 2);
    assert.ok((await page.evaluate(() => window.fixtureCalls)).some(call => call.path === '/businesses/invitations/inv-1/accept'));

    // Upload: the needs-information row opens the editor; uploading the
    // requested proof moves the row to In review.
    const needy = page.locator('.ox-apps-row', { hasText: 'Upload proof of insurance' });
    await needy.getByRole('button', { name: 'Upload document' }).click();
    const fileInput = page.locator('main input[type="file"]');
    await fileInput.waitFor();
    await fileInput.setInputFiles({ name: 'proof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake proof') });
    await page.locator('main').getByRole('button', { name: 'Upload', exact: true }).click();
    await page.getByText('proof.pdf').waitFor();
    assert.ok((await page.evaluate(() => window.fixtureCalls)).some(call => call.method === 'addMyAttachment' && call.requestId === 'req-2' && call.name === 'proof.pdf'));
    await page.getByRole('tab', { name: 'In review' }).click();
    assert.equal(await page.locator('.ox-apps-row').count(), 2);
    await page.getByRole('tab', { name: 'All' }).click();
    assert.equal(await page.locator('.ox-apps-row').count(), 5);
    assert.equal(await tabCount(page, 'Needs action'), 1);

    // Language selector lives in the account panel (D-2092); it sets
    // RTL on this page, and back to LTR.
    const setLanguage = async (name, dir) => {
      await page.locator('.ox-nav-desktop .ox-nav-avatar-btn').click();
      await page.locator('.ox-nav-account-panel').waitFor();
      await page.locator('.ox-nav-account-panel button[aria-haspopup="listbox"]').click();
      await page.getByRole('option', { name }).click();
      await page.waitForFunction(expected => document.documentElement.dir === expected, dir);
      await page.keyboard.press('Escape');
      if (await page.locator('.ox-nav-account-panel').count()) {
        await page.locator('.ox-nav-desktop .ox-nav-avatar-btn').click();
      }
      await page.waitForFunction(() => !document.querySelector('.ox-nav-account-panel'));
    };
    await setLanguage(/العربية/, 'rtl');
    assert.equal(await page.locator('.ox-apps-row').count(), 5);
    await setLanguage(/English/, 'ltr');

    // Dark theme: rows still render, no overflow.
    await page.evaluate(options => window.configure(options), { scenario: 'customer', projection: projections.customer, language: 'en', theme: 'dark' });
    await page.locator('.ox-apps-row').first().waitFor();
    assert.equal(await page.locator('.ox-apps-row').count(), 5);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no overflow: dark 1600');
    await page.screenshot({ path: path.join(shotDir, 'my-applications-dark-1600.png') });

    // 390px mobile drawer: the account menu opens below the bar and the
    // inbox stays within the viewport.
    await page.setViewportSize({ width: 390, height: 850 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no overflow: 390');
    await page.locator('.ox-nav-mobile-controls .ox-nav-avatar-btn').click();
    await page.locator('.ox-acct-panel--drawer').waitFor();
    assert.equal(await page.locator('.ox-acct-panel--drawer a[href="/settings/access"]').count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.ox-acct-panel--drawer'));

    assert.deepEqual(errors, []);
    console.log('Verified My applications inbox: filters, invite accept, upload to In review, detail drawer, RTL and mobile drawer.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('My applications inbox: empty state', { timeout: 120_000 }, async () => {
  const { bundle, css } = await buildBundle();
  const server = await startServer(bundle, css);
  let browser;
  try {
    browser = await launch();
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/settings/applications?apps=empty`);
    await page.waitForFunction(() => window.configure);
    await page.evaluate(options => window.configure(options), { scenario: 'customer', projection: projections.customer, language: 'en', theme: 'light' });
    await page.setViewportSize({ width: 1600, height: 900 });
    // The empty title also appears in the hidden legacy section; the
    // heading is the inbox's empty state.
    await page.getByRole('heading', { name: 'You have no applications yet.' }).waitFor();
    assert.equal(await page.locator('.ox-apps-row').count(), 0);
    assert.equal(await page.locator('.ox-apps-empty a[href="/access"]').count(), 1);
    assert.deepEqual(errors, []);
    console.log('Verified My applications inbox empty state.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
