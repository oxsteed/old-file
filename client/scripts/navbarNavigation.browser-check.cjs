const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const catalogs = Object.fromEntries(['en', 'fr', 'ar'].map(language => {
  const legacy = JSON.parse(fs.readFileSync(path.join(root, `src/locales/${language}.json`)));
  return [language, { translation: Object.fromEntries(['nav', 'statementCenter', 'businessHub', 'common'].map(key => [key, legacy[key]])),
    common: JSON.parse(fs.readFileSync(path.join(root, `src/i18n/locales/${language}/common.json`))) }];
}));
const longName = 'Springfield Neighborhood Restaurant and Home Service Company With a Very Long Name';
const businesses = [{ business_id: 1, business_name: longName, role: 'owner', is_owner: true, status: 'active' },
  { business_id: 2, business_name: 'Second Business', role: 'owner', is_owner: true, status: 'active' }];

const fixtureApi = `export default {get: async path => ({data: path==='/notifications' ? [] : path==='/messages/conversations' ? [{unread_count:window.unreadCount}] : path==='/messages/guest-inquiries' ? [{unread_count:window.unreadCount}] : path==='/me/businesses' ? {data:{items:window.fixtureBusinesses}} : path==='/me/applications' ? {badgeCount:2,items:[],counts:{all:0,action:2,in_review:0,approved:0,closed:0}} : {data:window.fixtureSupport?[{}]:[]}}), put: async () => ({data:{}}), delete: async () => ({data:{}})};`;

// WP-104: navigation is projection-only. The navbar no longer branches on a
// mode: every account renders the same customer-baseline primary links, and
// capabilities add entry points in the account menu. The business switcher
// shows only when the projection carries organizations.
const projections = {
  none: null,
  customer: { flags: { accessProjection: true }, access: { personal: ['customer'], organizations: [] } },
  helper: { flags: { accessProjection: true }, access: { personal: ['helper.offer_services'], organizations: [] } },
  business: { flags: { accessProjection: true }, access: { personal: ['business.own'], organizations: businesses.map(b => ({ business_id: b.business_id, role: b.role })) } },
};
const primaryLinks = ['/helpers', '/my-jobs', '/restaurants', '/messages', '/post-job'];
// Item 24 desktop bar: four text links, then bell and messages icons.
// The persona pair is nested, so it is not a direct child link.
// D-2197: the bell is a button that opens the notifications panel, no
// longer a link to /dashboard.
const desktopLinks = ['/helpers', '/jobs', '/restaurants', '/discover', '/messages'];
const scenarios = {
  none: { projection: projections.none, switcher: 0 },
  customer: { projection: projections.customer, switcher: 0 },
  helper: { projection: projections.helper, switcher: 0 },
  business: { projection: projections.business, switcher: 1 },
};

test('projection navbar renders responsive priorities, accessible disclosures and workspace selection', { timeout: 120_000 }, async () => {
  const mocks = {
    '../context/AuthContext': `import React from 'react'; export const AuthContext=React.createContext({}); export const useAuth=()=>React.useContext(AuthContext);`,
    '../context/LanguageContext': `import React from 'react'; export const LanguageContext=React.createContext({}); export const useLanguage=()=>React.useContext(LanguageContext);`,
    '../context/ThemeContext': `import React from 'react'; export const ThemeContext=React.createContext({}); export const useTheme=()=>React.useContext(ThemeContext);`,
    '../hooks/useSocket': `export const useSocket=()=>({socket:window.fixtureSocket});`,
    // Navbar now reads notifications through hooks/useNotifications and
    // api/accountSnapshot, which import './useSocket' and './axios'
    // relative to their own folders; mock those specifiers too so the
    // fixture never reaches the real axios client.
    './useSocket': `export const useSocket=()=>({socket:window.fixtureSocket});`,
    '../api/axios': fixtureApi,
    './axios': fixtureApi,
    '../api/accountSnapshot': `import api from '../api/axios'; export function getAccountSnapshot(userId, path, params) { return api.get(path, params ? { params } : undefined); } export function invalidateAccountSnapshots() {};`,
    '../api/businesses': `export const listBusinesses=async()=>[]; export const listManagedBusinesses=async()=>[];`,
    '../api/vortex': `export const getMyBusinesses=async()=>({items:window.fixtureBusinesses}); export const setWorkspaceContext=async id=>{window.fixtureWorkspace=id;};`,
    './PrefetchLink': `export {Link as default} from 'react-router-dom';`,
    './OxSteedNetworkSwitcher': `export default ()=>null;`,
    // The access projection is the navbar's only mode signal now; drive it
    // from window.fixtureProjection so configure() can swap scenarios.
    '../hooks/useAccessProjection': `export const ACCESS_CHANGED_EVENT = 'oxsteed:access-changed'; export default ()=>window.fixtureProjection ?? null;`,
  };
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {BrowserRouter,useNavigate} from 'react-router-dom';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {createInstance} from 'i18next'; import {I18nextProvider} from 'react-i18next';
      import Navbar from './src/components/Navbar.jsx';
      import {AuthContext} from '../context/AuthContext'; import {LanguageContext} from '../context/LanguageContext'; import {ThemeContext} from '../context/ThemeContext';
      const queryClient=new QueryClient(); const i18n=createInstance(); await i18n.init({lng:'en',fallbackLng:'en',fallbackNS:['common'],resources:${JSON.stringify(catalogs)},interpolation:{escapeValue:false}});
      window.fixtureBusinesses=${JSON.stringify(businesses)}; window.unreadCount=1; window.fixtureProjection=null;
      const events=new Map(); window.fixtureSocket={on:(name,fn)=>{if(!events.has(name))events.set(name,new Set());events.get(name).add(fn);},off:(name,fn)=>events.get(name)?.delete(fn)};
      window.emitUnread=()=>events.get('messages:read')?.forEach(fn=>fn());
      function Harness(){
        const navigate=useNavigate(); const [config,setConfig]=React.useState({scenario:'customer',language:'en',theme:'dark'});
        window.configure=async options=>{window.fixtureBusinesses=options.businesses||${JSON.stringify(businesses)};window.fixtureSupport=!!options.support;window.fixtureProjection=options.projection??null;await i18n.changeLanguage(options.language||'en');document.documentElement.dir=options.language==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=options.theme||'dark';document.documentElement.classList.toggle('dark',options.theme!=='light');setConfig(options);await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);};
        window.fixtureNavigate=navigate;
        const user=config.anonymous?null:{id:config.userId||1};
        const hasHelperAccess=(window.fixtureProjection?.access?.personal||[]).includes('helper.offer_services');
        return <I18nextProvider i18n={i18n}><AuthContext.Provider value={{user,hasHelperAccess,logout:()=>{window.fixtureLoggedOut=true;setConfig({...config,anonymous:true});}}}>
          <LanguageContext.Provider value={{language:config.language||'en',setLanguage:()=>{},availableLanguages:[{code:'en',nativeName:'English',flag:'🇺🇸'},{code:'fr',nativeName:'Français',flag:'🇫🇷'},{code:'ar',nativeName:'العربية',flag:'🇸🇦'}]}}>
          <ThemeContext.Provider value={{isDark:config.theme!=='light',toggleTheme:()=>{}}}><Navbar key={config.userId||1}/><main><button id="outside">Outside navigation</button></main></ThemeContext.Provider>
          </LanguageContext.Provider></AuthContext.Provider></I18nextProvider>;
      }
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={queryClient}><BrowserRouter><Harness/></BrowserRouter></QueryClientProvider>);`, resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, jsx: 'automatic', format: 'esm', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'navbar-fixture-dependencies', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'navbar-fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'navbar-fixture' }, args => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
    }}],
  });
  const css = '*{box-sizing:border-box}body{margin:0}button{font:inherit}'+fs.readFileSync(path.join(root, 'src/index.css'), 'utf8').replace(/^@(?:import|config).*$/gm, '') + fs.readFileSync(path.join(root, 'src/styles/BusinessSwitcher.css'), 'utf8') + fs.readFileSync(path.join(root, 'src/components/Navbar.css'), 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(bundle.outputFiles[0].contents); }
    else if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else res.end('<html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const waitExpanded = async (toggle, value) => page.waitForFunction(([node, expected]) => node.getAttribute('aria-expanded') === expected, [await toggle.elementHandle(), value]);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.configure);
    for (const language of ['en', 'fr', 'ar']) for (const theme of ['dark', 'light']) for (const scenario of Object.keys(scenarios)) {
      await page.evaluate(options => window.configure(options), { scenario, projection: scenarios[scenario].projection, language, theme });
      for (const width of [320, 390, 768, 1023, 1024, 1279, 1280, 1600]) {
        await page.setViewportSize({ width, height: 850 });
        const mobile = width < 1024;
        // One nav projection renders at a time (D-2483); the swap is a
        // resize-driven React render, so wait for it instead of racing it.
        await page.waitForFunction(isMobile => !!document.querySelector(isMobile ? '.ox-nav-mobile-controls' : '.ox-nav-desktop'), mobile);
        const menu = page.locator('.ox-nav-mobile-controls > button[aria-controls][aria-expanded]');
        if (mobile) { await menu.click(); await waitExpanded(menu, 'true'); }
        const container = page.locator(mobile ? '.ox-nav-mobile-menu' : '.ox-nav-desktop');
        const accountTrigger = page.locator((mobile ? '.ox-nav-mobile-controls' : '.ox-nav-desktop') + ' .ox-nav-avatar-btn');
        const primary = container.locator(':scope > a');
        assert.deepEqual(await primary.evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), mobile ? primaryLinks : desktopLinks, `${scenario} ${language} ${theme} ${width}`);
        assert.equal(await container.locator(':scope > a.ox-nav-primary').count(), mobile ? 1 : 0);
        assert.equal(await page.locator((mobile ? '.ox-nav-mobile-controls' : '.ox-nav-desktop') + ' > button.ox-bell-button[aria-haspopup="dialog"]').count(), 1, `bell button ${scenario} ${width}`);
        assert.equal(await container.locator('.ox-nav-unread').first().textContent(), '2');
        if (!mobile) {
          // Compact tier hides the secondary persona button and the
          // search label; the full tier shows both.
          const compact = width < 1280;
          assert.equal(await page.locator('.ox-persona-actions .ox-persona-secondary').isVisible(), !compact, `persona secondary ${width}`);
          assert.equal(await page.locator('.ox-nav-search-label').isVisible(), width >= 1800, `search label ${width}`);
          assert.equal(await page.locator('.ox-nav-mobile-controls').isVisible(), false, `hamburger mobile-only ${width}`);
        } else {
          assert.equal(await page.locator('.ox-persona-mobile-bar').isVisible(), true, `persona mobile bar ${width}`);
        }
        if (!mobile && await accountTrigger.count()) {
          await accountTrigger.click();
          await page.locator('.ox-nav-account-panel').waitFor();
          await page.waitForFunction(expected => document.querySelectorAll('.ox-nav-account-panel .ox-biz-switcher').length === expected, scenarios[scenario].switcher);
          assert.equal(await page.locator('.ox-nav-account-panel .ox-biz-switcher').count(), scenarios[scenario].switcher, `${scenario} switcher ${language} ${theme} ${width}`);
          if (scenario === 'business') {
            const businessToggle = page.locator('.ox-nav-account-panel .ox-biz-switcher__btn');
            await businessToggle.click();
            await page.locator('.ox-biz-switcher__menu').waitFor();
            const bounds = await page.locator('.ox-biz-switcher__menu').boundingBox();
            assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, `business menu fits ${language} ${width}`);
            await page.keyboard.press('Escape');
          }
          await page.keyboard.press('Escape');
          // At compact widths the switcher Escape can leave focus on
          // the body, so the panel Escape never lands; close by
          // toggling the trigger if the panel is still open.
          if (await page.locator('.ox-nav-account-panel').count()) {
            await accountTrigger.click();
            await page.waitForFunction(() => !document.querySelector('.ox-nav-account-panel'));
          }
        } else {
          assert.equal(await container.locator('.ox-biz-switcher').count(), 0, 'hamburger is primary navigation only');
        }
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim()), theme === 'dark' ? '#0a0f1a' : '#f8fafc');
        const overflowInfo = await page.evaluate(() => {
          const widest = [...document.querySelectorAll('body *')].map(n => { const r = n.getBoundingClientRect(); return { tag: n.tagName, cls: String(n.className).slice(0, 60), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; }).filter(n => n.right > innerWidth || n.left < 0).sort((a, b) => b.right - a.right).slice(0, 8);
          return { scrollWidth: document.documentElement.scrollWidth, innerWidth, widest };
        });
        assert.equal(overflowInfo.scrollWidth <= overflowInfo.innerWidth, true, `no overflow: ${scenario} ${language} ${theme} ${width} ${JSON.stringify(overflowInfo)}`);
        const sizes = await primary.evaluateAll(nodes => nodes.filter(node => node.offsetParent !== null).map(node => node.getBoundingClientRect().height));
        assert.ok(sizes.every(height => height >= 44), 'navigation targets are at least 44px');
        const duplicateIds = await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map(node => node.id); return ids.filter((id, index) => ids.indexOf(id) !== index); });
        assert.deepEqual(duplicateIds, []);
        if (process.env.NAVBAR_SCREENSHOT_DIR && language === 'en' && theme === 'dark' && [390, 1600].includes(width)) {
          fs.mkdirSync(process.env.NAVBAR_SCREENSHOT_DIR, { recursive: true });
          await page.locator('nav').screenshot({ path: path.join(process.env.NAVBAR_SCREENSHOT_DIR, `${scenario}-${width}.png`) });
        }
        if (mobile) await menu.click();
      }
    }
    // Logged-out navigation is a customer discovery surface. It must not
    // advertise specialist logistics or a persona-oriented join flow.
    // N-16: the guest bar takes the footer registry's first three Explore
    // links and first two Resources links, so it cannot drift from the
    // footer catalog (Navbar guestPrimaryLinks).
    await page.evaluate(() => window.configure({ anonymous: true, language: 'en', theme: 'dark' }));
    await page.setViewportSize({ width: 1600, height: 850 });
    assert.deepEqual(await page.locator('.ox-nav-desktop > a').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), ['/discover', '/helpers', '/restaurants', '/how-it-works', '/learn', '/login', '/join']);
    assert.equal(await page.locator('.ox-nav-desktop > a.ox-btn-primary').getAttribute('href'), '/join');
    assert.equal(await page.locator('.ox-nav-desktop > a[href="/logistics"]').count(), 0);
    await page.setViewportSize({ width: 390, height: 850 });
    const guestMenu = page.locator('.ox-nav-mobile-controls > button[aria-controls][aria-expanded]');
    await guestMenu.click(); await waitExpanded(guestMenu, 'true');
    assert.deepEqual(
      await page.locator('.ox-nav-mobile-menu > a').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))),
      ['/discover', '/helpers', '/restaurants', '/how-it-works', '/learn', '/login'],
    );
    assert.equal(await page.locator('.ox-nav-mobile-menu a.ox-nav-primary').getAttribute('href'), '/join');
    await guestMenu.click();
    await page.setViewportSize({ width: 1600, height: 850 });
    await page.evaluate(projection => window.configure({ scenario: 'customer', projection, language: 'en', theme: 'dark' }), projections.customer);
    const account = page.getByRole('button', { name: 'Account', exact: true });
    await account.focus(); await page.keyboard.press('Enter'); await page.locator('.ox-nav-account-panel').waitFor();
    // Account menu redesign: sections start collapsed, single-open, and the
    // needs-action badge stays on the collapsed Profile header.
    await page.waitForFunction(() => document.querySelector('[data-acct-section="profile"] .ox-acct-section-badge')?.textContent === '2');
    assert.deepEqual(
      await page.locator('.ox-acct-section-head').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-expanded'))),
      await page.locator('.ox-acct-section-head').evaluateAll(nodes => nodes.map(() => 'false')),
    );
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.closest('[data-acct-section]')?.dataset.acctSection), 'profile');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('[data-acct-section="profile"] .ox-acct-section-head').getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '/dashboard?tab=editprofile');
    await page.locator('[data-acct-section="access"] .ox-acct-section-head').click();
    assert.equal(await page.locator('[data-acct-section="profile"] .ox-acct-section-head').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('[data-acct-section="access"] .ox-acct-section-head').getAttribute('aria-expanded'), 'true');
    // Pinned footer: Settings and Sign Out are visible without scrolling,
    // and the panel never exceeds the viewport.
    assert.equal(await page.locator('.ox-acct-foot .ox-nav-signout').isVisible(), true);
    const panelBox = await page.locator('.ox-nav-account-panel').boundingBox();
    assert.ok(panelBox.y >= 0 && panelBox.y + panelBox.height <= 850, 'panel capped at viewport');
    await page.keyboard.press('Escape'); await waitExpanded(account, 'false'); assert.equal(await account.getAttribute('aria-expanded'), 'false');
    assert.equal(await account.evaluate(node => node === document.activeElement), true);
    await page.evaluate(projection => window.configure({ scenario: 'customer', projection, language: 'en', theme: 'dark' }), {
      flags: { accessProjection: true },
      access: { personal: ['customer'], organizations: [] },
    });
    await account.click(); await page.locator('.ox-nav-account-panel').waitFor();
    assert.equal(await page.locator('.ox-nav-account-panel a[href="/settings/access"]').count(), 1);
    // Spec 7.3: the needs-action badge comes from the /me/applications
    // aggregator (badgeCount), not from the projection's openRequestCount.
    assert.equal(await page.locator('.ox-nav-account-panel a[href="/settings/access"] .ox-acct-badge').textContent(), '2');
    await page.keyboard.press('Escape'); await waitExpanded(account, 'false');
    await account.click(); await page.locator('.ox-acct-scrim').click({ position: { x: 40, y: 400 } }); await waitExpanded(account, 'false'); assert.equal(await account.getAttribute('aria-expanded'), 'false');
    await account.click(); await page.locator('.ox-nav-account-panel a[href="/settings"]').click();
    await waitExpanded(account, 'false');
    assert.equal(await account.getAttribute('aria-expanded'), 'false');
    await account.click(); assert.equal(await page.locator('.ox-nav-account-panel a[href="/settings"]').getAttribute('aria-current'), 'page');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.unreadCount = 0; window.emitUnread(); });
    await page.waitForFunction(() => !document.querySelector('.ox-nav-desktop > a[href="/messages"] .ox-nav-unread'));
    await page.evaluate(() => window.fixtureNavigate('/messages/guest/123'));
    await page.setViewportSize({ width: 390, height: 850 });
    const messagesMenu = page.locator('.ox-nav-mobile-controls > button[aria-controls][aria-expanded]');
    await messagesMenu.click(); await waitExpanded(messagesMenu, 'true');
    assert.equal(await page.locator('.ox-nav-mobile-menu > a[href="/messages"]').getAttribute('aria-current'), 'page');
    await messagesMenu.click(); await waitExpanded(messagesMenu, 'false');
    await page.setViewportSize({ width: 1600, height: 850 });
    await page.evaluate(() => window.fixtureNavigate('/'));
    await page.evaluate(projection => window.configure({ scenario: 'business', projection, language: 'en', theme: 'light', userId: 2 }), projections.business);
    await account.click();
    await page.locator('.ox-nav-account-panel').waitFor();
    const businessButton = page.locator('.ox-nav-account-panel .ox-biz-switcher__btn');
    assert.ok((await businessButton.getAttribute('aria-label')).includes(longName));
    await businessButton.click(); await page.keyboard.press('Tab'); await page.keyboard.press('Escape');
    assert.equal(await businessButton.evaluate(node => node === document.activeElement), true);
    await businessButton.click(); await page.locator('.ox-biz-switcher__menu button').nth(1).click();
    await page.waitForURL('**/business/2/workspace');
    // WP-104: the workspace is no longer a primary nav link (primary is
    // always the customer baseline); the switcher button tracks the active
    // business instead. Switching navigates, which closes the account menu,
    // and the switcher lives inside the menu now, so reopen it to read the
    // active label.
    await page.waitForFunction(() => !document.querySelector('.ox-nav-account-panel'));
    await account.click();
    await page.locator('.ox-nav-account-panel').waitFor();
    assert.ok((await businessButton.getAttribute('aria-label')).includes('Second Business'));
    await page.evaluate(() => window.fixtureNavigate('/business/1/workspace/calendar'));
    await page.waitForFunction(() => !document.querySelector('.ox-nav-account-panel'));
    await account.click();
    await page.locator('.ox-nav-account-panel').waitFor();
    await page.waitForFunction(() => document.querySelector('.ox-nav-account-panel .ox-biz-switcher__btn')?.getAttribute('aria-label')?.includes('Springfield'));
    assert.ok((await businessButton.getAttribute('aria-label')).includes(longName), 'workspace URL controls the business selector too');
    await page.evaluate(() => { localStorage.removeItem('oxs:bh:lastBusinessId'); window.fixtureNavigate('/'); });
    await page.evaluate(() => window.configure({ scenario: 'business', projection: { flags: { accessProjection: true }, access: { personal: ['business.own'], organizations: [] } }, language: 'en', theme: 'dark', userId: 3, businesses: [] }));
    await page.waitForFunction(() => !document.querySelector('.ox-biz-switcher'));
    // The applications badge (2) takes the primary persona slot; the
    // customer pair's Post a Job stays as the secondary.
    assert.equal(await page.locator('.ox-persona-actions .ox-persona-primary').getAttribute('href'), '/settings/access');
    assert.equal(await page.locator('.ox-persona-actions .ox-persona-secondary').getAttribute('href'), '/post-job');
    await page.evaluate(options => window.configure(options), { scenario: 'business', projection: projections.business, language: 'en', theme: 'dark', userId: 4, businesses: [businesses[0]] });
    await account.click();
    await page.locator('.ox-nav-account-panel').waitFor();
    const single = page.locator('.ox-nav-account-panel .ox-biz-switcher--single'); await single.waitFor();
    assert.equal(await single.getAttribute('aria-label'), `${longName} · Business workspace`);
    await page.evaluate(options => window.configure(options), {
      scenario: 'business',
      projection: { flags: { accessProjection: true }, access: { personal: ['business.own'], organizations: [{ id: 1, role: 'owner', name: longName }] } },
      language: 'en', theme: 'dark', userId: 5, businesses,
    });
    // The userId change remounts the navbar, so the menu starts closed;
    // reopen it before reading the projected single-business chip.
    await account.click();
    await page.locator('.ox-nav-account-panel').waitFor();
    const projectedSingle = page.locator('.ox-nav-account-panel .ox-biz-switcher--single'); await projectedSingle.waitFor();
    assert.equal(await projectedSingle.getAttribute('aria-label'), `${longName} · Business workspace`, 'workspace list is filtered by the access projection');
    await page.evaluate(options => window.configure(options), {
      scenario: 'business', language: 'en', theme: 'dark', userId: 6, businesses: [businesses[1]],
      projection: { flags: { accessProjection: true }, access: {
        personal: ['customer'],
        organizations: [{ type: 'business', id: 2, role: 'employee', name: 'Second Business' }],
        locations: [{ type: 'restaurant_location', id: 1, businessId: 2, name: 'Downtown Restaurant' }],
      } },
    });
    await account.click();
    const scopedAccount = page.locator('.ox-nav-account-panel');
    assert.equal(await scopedAccount.locator('a[href="/business/1/workspace"]').count(), 0);
    // The business grid also links "Second Business" to the same workspace,
    // so target the switcher chip explicitly.
    await scopedAccount.locator('.ox-biz-switcher--single').click();
    await page.waitForURL('**/business/2/workspace');
    await page.setViewportSize({ width: 390, height: 850 });
    const mobileToggle = page.locator('.ox-nav-mobile-controls > button[aria-controls][aria-expanded]');
    await page.locator('.ox-nav-mobile-controls .ox-nav-avatar-btn').click();
    await page.locator('.ox-acct-panel--sheet').waitFor();
    // Mobile bottom sheet: full width, anchored to the bottom, drag handle.
    const sheetBox = await page.locator('.ox-acct-panel--sheet').boundingBox();
    assert.ok(Math.abs(sheetBox.width - 390) <= 1, 'sheet spans the viewport width');
    assert.ok(Math.abs(sheetBox.y + sheetBox.height - 850) <= 1, 'sheet anchored to the bottom');
    assert.equal(await page.locator('.ox-acct-panel--sheet .ox-acct-grab').isVisible(), true);
    await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
    assert.equal(await page.locator('.ox-nav-mobile-mode').count(), 0);
    await waitExpanded(mobileToggle, 'false');
    assert.equal(await mobileToggle.getAttribute('aria-expanded'), 'false');
    // Regression (Emile live, 2026-12-12): the account bottom sheet
    // rendered full-viewport on desktop. Sheet presentation is gated
    // on the shared 1024px mobile breakpoint in CSS, so a sheet left
    // open while the window widens anchors narrow under the bar.
    const shot = async name => {
      if (!process.env.NAVBAR_SCREENSHOT_DIR) return;
      fs.mkdirSync(process.env.NAVBAR_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.NAVBAR_SCREENSHOT_DIR, name) });
    };
    await page.evaluate(projection => window.configure({ scenario: 'customer', projection, language: 'en', theme: 'dark', userId: 7 }), projections.customer);
    await page.setViewportSize({ width: 390, height: 850 });
    await page.locator('.ox-nav-mobile-controls .ox-nav-avatar-btn').click();
    await page.locator('.ox-acct-panel--sheet').waitFor();
    await shot('account-sheet-390.png');
    await page.setViewportSize({ width: 1860, height: 900 });
    await page.waitForFunction(() => !!document.querySelector('.ox-nav-desktop'));
    // One projection at a time (D-2483): widening unmounts the mobile
    // branch, so the bottom sheet cannot survive into desktop at all.
    assert.equal(await page.locator('.ox-acct-panel--sheet').count(), 0, 'no mobile sheet on desktop');
    assert.equal(await page.locator('.ox-nav-account-panel').count(), 0, 'account panel closes on projection swap');
    await shot('account-anchored-1860.png');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.ox-nav-account-panel'));
    // Desktop bar at 1860px: hamburger controls hidden, avatar panel narrow.
    assert.equal(await page.locator('.ox-nav-mobile-controls').isVisible(), false, 'hamburger controls hidden at 1860px');
    await page.locator('.ox-nav-desktop .ox-nav-avatar-btn').click();
    await page.locator('.ox-nav-account-panel').waitFor();
    const desktopBox = await page.locator('.ox-nav-account-panel').boundingBox();
    assert.ok(desktopBox.width <= 361 && desktopBox.y < 200, 'desktop account panel is a narrow anchored dropdown');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.ox-nav-account-panel'));
    // Compact tier (1240px, light theme): desktop bar, no hamburger,
    // secondary persona button hidden, account panel anchored narrow.
    await page.evaluate(projection => window.configure({ scenario: 'customer', projection, language: 'en', theme: 'light', userId: 8 }), projections.customer);
    await page.setViewportSize({ width: 1240, height: 850 });
    await page.waitForFunction(() => !!document.querySelector('.ox-nav-desktop'));
    const hamburger = page.locator('.ox-nav-mobile-controls > button[aria-controls][aria-expanded]');
    assert.equal(await page.locator('.ox-nav-mobile-controls').isVisible(), false, 'hamburger is mobile-only at 1240px');
    assert.equal(await page.locator('.ox-nav-desktop').isVisible(), true, 'desktop bar shows at 1240px');
    assert.equal(await page.locator('.ox-persona-actions .ox-persona-secondary').isVisible(), false, 'compact tier hides secondary');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no overflow at 1240px');
    await shot('compact-1240-light.png');
    await page.locator('.ox-nav-desktop .ox-nav-avatar-btn').click();
    await page.locator('.ox-nav-account-panel').waitFor();
    const anchoredBox = await page.locator('.ox-nav-account-panel').boundingBox();
    assert.ok(anchoredBox.width <= 361 && anchoredBox.y < 200, 'account panel anchors narrow at 1240px');
    await shot('account-anchored-1240-light.png');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.ox-nav-account-panel'));
    // True mobile keeps the full-width hamburger menu.
    await page.setViewportSize({ width: 390, height: 850 });
    await hamburger.click(); await waitExpanded(hamburger, 'true');
    const mobileMenuBox = await page.locator('.ox-nav-mobile-menu').boundingBox();
    assert.ok(mobileMenuBox.width > 340, 'mobile hamburger menu stays full width');
    await shot('hamburger-mobile-390.png');
    await hamburger.click(); await waitExpanded(hamburger, 'false');
    assert.deepEqual(errors, []);
    console.log('Verified 192 layout combinations plus menu, unread, workspace, and sign-out behavior.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
