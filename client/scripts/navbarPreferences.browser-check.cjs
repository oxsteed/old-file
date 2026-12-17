// Single-home regression (D-2305): language and theme live once per
// viewport. Desktop signed-in: top right bar after search, dropdown
// fully visible (the account-footer copy clipped at the panel edge).
// Mobile: hamburger top right only, no hamburger Search row, and the
// account sheet carries no duplicate. Guests keep the desktop bar pair.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const legacy = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json')));
const catalogs = { en: { translation: legacy, common: JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales/en/common.json'))) } };
const languages = ['en','es','fr','ht','ar','pt','de','it','nl','pl','ru','zh','ja','ko','hi','bn','ur','tr','vi','th']
  .map(code => ({ code, name: code.toUpperCase(), nativeName: code.toUpperCase(), flag: '🌐' }));
const fixtureApi = `export default {get: async () => ({data: []}), put: async () => ({data:{}}), delete: async () => ({data:{}})};`;

test('navbar language/theme single home, no duplicates, no clipped dropdown', { timeout: 120_000 }, async () => {
  const mocks = {
    '../context/AuthContext': `import React from 'react'; export const AuthContext=React.createContext({}); export const useAuth=()=>React.useContext(AuthContext);`,
    '../context/LanguageContext': `import React from 'react'; export const LanguageContext=React.createContext({}); export const useLanguage=()=>React.useContext(LanguageContext);`,
    '../context/ThemeContext': `import React from 'react'; export const ThemeContext=React.createContext({}); export const useTheme=()=>React.useContext(ThemeContext);`,
    '../hooks/useSocket': `export const useSocket=()=>({socket:null});`,
    './useSocket': `export const useSocket=()=>({socket:null});`,
    '../api/axios': fixtureApi,
    './axios': fixtureApi,
    '../api/accountSnapshot': `import api from '../api/axios'; export function getAccountSnapshot(u,p,params){return api.get(p,params?{params}:undefined);} export function invalidateAccountSnapshots(){};`,
    '../api/businesses': `export const listBusinesses=async()=>[]; export const listManagedBusinesses=async()=>[];`,
    '../api/vortex': `export const getMyBusinesses=async()=>({items:[]}); export const setWorkspaceContext=async()=>{};`,
    './PrefetchLink': `export {Link as default} from 'react-router-dom';`,
    './OxSteedNetworkSwitcher': `export default ()=>null;`,
  };
  const bundle = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {BrowserRouter} from 'react-router-dom';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {createInstance} from 'i18next'; import {I18nextProvider} from 'react-i18next';
      import Navbar from './src/components/Navbar.jsx';
      import {AuthContext} from '../context/AuthContext'; import {LanguageContext} from '../context/LanguageContext'; import {ThemeContext} from '../context/ThemeContext';
      const i18n=createInstance(); await i18n.init({lng:'en',fallbackLng:'en',resources:${JSON.stringify(catalogs)},interpolation:{escapeValue:false}});
      function Harness(){
        const [signedIn,setSignedIn]=React.useState(true); window.setSignedIn=setSignedIn;
        const user=signedIn?{id:1,name:'Fixture User',email:'fixture@example.com',role:'customer',default_mode:'customer'}:null;
        return <I18nextProvider i18n={i18n}><AuthContext.Provider value={{user,isHelper:false,logout:()=>{},refreshUser:async()=>{}}}>
          <LanguageContext.Provider value={{language:'en',setLanguage:()=>{},preferredLanguage:'en',setPreferredLanguage:()=>{},availableLanguages:${JSON.stringify(languages)}}}>
          <ThemeContext.Provider value={{isDark:false,toggleTheme:()=>{}}}><Navbar/></ThemeContext.Provider>
          </LanguageContext.Provider></AuthContext.Provider></I18nextProvider>;
      }
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><BrowserRouter><Harness/></BrowserRouter></QueryClientProvider>);`,
      resolveDir: root, loader: 'jsx' },
    bundle: true, write: false, jsx: 'automatic', format: 'esm', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'navbar-preferences-fixture', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
    }}],
  });
  const css = '*{box-sizing:border-box}body{margin:0}button{font:inherit}'
    + fs.readFileSync(path.join(root, 'src/index.css'), 'utf8').replace(/^@(?:import|config).*$/gm, '')
    + fs.readFileSync(path.join(root, 'src/styles/BusinessSwitcher.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/components/Navbar.css'), 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(bundle.outputFiles[0].contents); }
    else if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const visibleCount = sel => page.evaluate(s => [...document.querySelectorAll(s)].filter(n => n.offsetParent !== null).length, sel);
    const langBtn = '[data-nav-preferences] button[aria-haspopup="listbox"]';
    const themeBtn = '[data-nav-preferences] .ox-theme-toggle, .ox-nav-mobile-preferences .ox-theme-toggle';

    // Desktop signed-in 1440: one visible pair in the bar, after search.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('[data-nav-preferences="desktop"]').waitFor({ state: 'visible' });
    assert.equal(await visibleCount(langBtn), 1, 'one visible language selector on desktop');
    assert.equal(await visibleCount(themeBtn), 1, 'one visible theme toggle on desktop');
    const order = await page.evaluate(() => {
      const search = document.querySelector('.ox-nav-search-pill').getBoundingClientRect();
      const prefs = document.querySelector('[data-nav-preferences="desktop"]').getBoundingClientRect();
      return { searchRight: search.right, prefsLeft: prefs.left, prefsRight: prefs.right, vw: innerWidth };
    });
    assert.ok(order.prefsLeft >= order.searchRight - 1, 'preferences sit after search, top right');
    assert.ok(order.prefsRight <= order.vw, 'preferences inside viewport');
    // Dropdown fully visible, not clipped.
    await page.locator('[data-nav-preferences="desktop"] button[aria-haspopup="listbox"]').click();
    const menu = page.locator('[role="listbox"]');
    await menu.waitFor({ state: 'visible' });
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 1440, `dropdown horizontally inside viewport: ${JSON.stringify(box)}`);
    assert.ok(box.y >= 50 && box.y + box.height <= 900, `dropdown vertically inside viewport: ${JSON.stringify(box)}`);
    assert.equal(await menu.locator('[role="option"]').count(), 20, 'all languages listed');
    await page.keyboard.press('Escape');
    // Account panel carries no duplicate.
    await page.locator('.ox-nav-desktop .ox-nav-avatar-btn').click();
    await page.locator('.ox-acct-panel').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.ox-acct-panel button[aria-haspopup="listbox"]').count(), 0, 'no language copy in account panel');
    assert.equal(await page.locator('.ox-acct-panel .ox-theme-toggle').count(), 0, 'no theme copy in account panel');
    await page.keyboard.press('Escape');

    // Compact desktop 1024: bar still fits, no horizontal scroll.
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal overflow at 1024');

    // Mobile 390: hamburger only, preferences first at top, no Search row.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.ox-nav-mobile-controls button[aria-expanded]').last().click();
    await page.locator('.ox-nav-mobile-menu').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.ox-nav-mobile-search').count(), 0, 'hamburger Search row removed');
    assert.equal(await visibleCount(langBtn), 1, 'one visible language selector on mobile');
    assert.equal(await visibleCount(themeBtn), 1, 'one visible theme toggle on mobile');
    const first = await page.evaluate(() => document.querySelector('.ox-nav-mobile-menu').firstElementChild.className);
    assert.match(first, /ox-nav-mobile-preferences/, 'preferences at top of hamburger');
    await page.locator('[data-nav-preferences="mobile"] button[aria-haspopup="listbox"]').click();
    await menu.waitFor({ state: 'visible' });
    const mbox = await menu.boundingBox();
    assert.ok(mbox.x >= 0 && mbox.x + mbox.width <= 390, `mobile dropdown inside viewport: ${JSON.stringify(mbox)}`);
    await page.keyboard.press('Escape');

    // Guest desktop unchanged: bar pair visible.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => window.setSignedIn(false));
    await page.locator('[data-nav-preferences="desktop-guest"]').waitFor({ state: 'visible' });
    assert.equal(await visibleCount(langBtn), 1, 'guest keeps one language selector');

    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});
