const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');

// D-2960 fixture: the footer information pages render in every locale,
// theme, and phone width with no overflow, every accordion opens harmlessly,
// no duplicate visible link (same label + destination) shares a page, and
// primary buttons keep readable contrast. Harmless controls only: nothing
// here submits, sends, or mutates data.
const NAMESPACES = ['community', 'blog', 'press', 'faqs', 'safety', 'trust', 'referrals', 'foodTrucks', 'food', 'common', 'footer', 'resourcesRedesign', 'pricingPage', 'nav', 'homePage', 'supportInfo'];
const catalogs = Object.fromEntries(['en', 'es', 'fr', 'ht', 'ar'].map((language) => {
  const legacy = JSON.parse(fs.readFileSync(path.join(root, `src/locales/${language}.json`)));
  return [language, { translation: Object.fromEntries(NAMESPACES.map((key) => [key, legacy[key]])) }];
}));
const PAGES = ['community', 'blog', 'press', 'faqs', 'safety', 'trust', 'referrals', 'foodTrucks'];

test('footer information pages: locales, themes, widths, accordions, duplicates, contrast', { timeout: 180_000 }, async () => {
  const mocks = {
    '../components/PageShell': 'export default ({ children }) => <div>{children}</div>;',
    '../components/PageMeta': 'export default () => null;',
    '../components/ReferralPanel': 'export default () => null;',
    '../hooks/useAuth': 'export const useAuth = () => ({ user: null }); export default useAuth;',
    '../../context/AuthContext': 'export const useAuth = () => ({ user: null });',
    '../api/food': `export const formatFoodMoney = () => '';
      export const listMyFoodOrders = async () => [];
      export const listMyFoodRestaurantWallets = async () => [];
      export const listFoodRestaurantsPage = async () => ({
      restaurants: [{ id: 7, display_name: 'Fixture Truck', cuisine_tags: ['grill'], address_city: 'Springfield', avg_rating: 4.5, review_count: 12 }],
      pagination: { total: 1, hasMore: false, nextOffset: null },
    });`,
  };
  const bundle = await build({
    stdin: {
      contents: `
    import React from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
    import { BrowserRouter } from 'react-router-dom';
    import { createInstance } from 'i18next'; import { I18nextProvider } from 'react-i18next';
    import CommunityPage from './src/pages/CommunityPage.jsx';
    import BlogPage from './src/pages/BlogPage.jsx';
    import PressPage from './src/pages/PressPage.jsx';
    import FaqsPage from './src/pages/FaqsPage.jsx';
    import SafetyPage from './src/pages/SafetyPage.jsx';
    import TrustPage from './src/pages/TrustPage.jsx';
    import ReferralsPage from './src/pages/ReferralsPage.jsx';
    import FoodTrucksPage from './src/pages/FoodTrucksPage.jsx';
    const PAGES = { community: CommunityPage, blog: BlogPage, press: PressPage, faqs: FaqsPage,
      safety: SafetyPage, trust: TrustPage, referrals: ReferralsPage, foodTrucks: FoodTrucksPage };
    const i18n = createInstance();
    await i18n.init({ lng: 'en', fallbackLng: 'en', resources: ${JSON.stringify(catalogs)}, interpolation: { escapeValue: false } });
    function Harness() {
      const [config, setConfig] = React.useState({ page: 'community', language: 'en', theme: 'dark' });
      window.configure = async (options) => {
        await i18n.changeLanguage(options.language);
        document.documentElement.lang = options.language;
        document.documentElement.dir = options.language === 'ar' ? 'rtl' : 'ltr';
        document.documentElement.dataset.theme = options.theme;
        document.documentElement.classList.toggle('dark', options.theme !== 'light');
        flushSync(() => setConfig(options));
      };
      const Page = PAGES[config.page];
      return <Page />;
    }
    createRoot(document.getElementById('root')).render(
      <BrowserRouter><I18nextProvider i18n={i18n}><Harness /></I18nextProvider></BrowserRouter>);
  `, resolveDir: root, loader: 'jsx',
    },
    bundle: true, write: false, jsx: 'automatic', format: 'esm',
    loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'footer-pages-fixture',
      setup(plugin) {
        plugin.onResolve({ filter: /.*/ }, (args) => (mocks[args.path] ? { path: args.path, namespace: 'fixture' } : undefined));
        plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
      },
    }],
  });
  const css = '*{box-sizing:border-box}body{margin:0}button{font:inherit}'
    + fs.readFileSync(path.join(root, 'src/index.css'), 'utf8').replace(/^@(?:import|config).*$/gm, '')
    + fs.readFileSync(path.join(root, 'src/styles/FooterPages.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/pages/FooterMissingPages.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/styles/CompanyPages.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/styles/CompanyEditorial.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/pages/ReferralsPage.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/styles/FoodPages.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/styles/FoodExperience.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/styles/RestaurantDiscovery.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/pages/TrustPage.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/pages/CommunityPage.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/styles/ExploreExperience.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/pages/SupportInformation.css'), 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(bundle.outputFiles[0].contents); }
    else if (req.url.startsWith('/company-media/') || req.url.startsWith('/resources-media/')) {
      const image = path.join(root, 'public', req.url.startsWith('/resources-media/') ? 'resources-media' : 'company-media', path.basename(req.url));
      if (!fs.existsSync(image)) { res.writeHead(404); res.end(); return; }
      res.setHeader('Content-Type', 'image/webp'); res.end(fs.readFileSync(image));
    }
    else if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else res.end('<html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => window.configure);

    for (const language of ['en', 'es', 'fr', 'ht', 'ar']) {
      for (const theme of ['dark', 'light']) {
        for (const pageName of PAGES) {
          await page.evaluate((options) => window.configure(options), { page: pageName, language, theme });
          if (pageName === 'foodTrucks') await page.getByText('Fixture Truck').waitFor();
          for (const width of [320, 390, 1360]) {
            await page.setViewportSize({ width, height: 900 });
            const label = `${pageName} ${language} ${theme} ${width}`;
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `overflow: ${label}`);
            // No duplicate visible link within the page body or within its Company navigation.
            // A section navigation item may legitimately repeat a destination from a body CTA.
            const duplicates = await page.evaluate(() => {
              const seen = new Map(); const dup = [];
              for (const a of document.querySelectorAll('a[href]')) {
                const rect = a.getBoundingClientRect();
                if (!rect.width || !rect.height) continue;
                const region = a.closest('.company-navigation') ? 'company-navigation' : 'content';
                const key = `${region}|${a.getAttribute('href')}|${a.textContent.trim().replace(/\s+/g, ' ')}`;
                if (seen.has(key)) dup.push(key); else seen.set(key, true);
              }
              return dup;
            });
            assert.deepEqual(duplicates, [], `duplicate links: ${label}`);
            // Primary buttons: 44px target and readable contrast.
            const primaries = await page.evaluate(() => {
              const luminance = (rgb) => {
                const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map((v) => {
                  const c = Number(v) / 255;
                  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
                });
                return 0.2126 * r + 0.7152 * g + 0.0722 * b;
              };
              return [...document.querySelectorAll('.ox-info-btn.primary, .fm-btn-primary, .ox-btn-primary, .company-button--primary')]
                .filter((el) => el.getBoundingClientRect().height > 0)
                .map((el) => {
                  const style = getComputedStyle(el);
                  const ratio = (Math.max(luminance(style.color), luminance(style.backgroundColor)) + 0.05)
                    / (Math.min(luminance(style.color), luminance(style.backgroundColor)) + 0.05);
                  return { height: el.getBoundingClientRect().height, ratio };
                });
            });
            for (const primary of primaries) {
              assert.ok(primary.height >= 44, `primary target ${primary.height}px: ${label}`);
              assert.ok(primary.ratio >= 4.5, `primary contrast ${primary.ratio.toFixed(2)}: ${label}`);
            }
          }
          // Open every accordion harmlessly; each panel must become visible.
          const toggles = page.locator('button[aria-expanded]');
          for (let i = 0; i < await toggles.count(); i += 1) {
            const toggle = toggles.nth(i);
            if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
            assert.equal(await toggle.getAttribute('aria-expanded'), 'true', `accordion opens: ${pageName} ${language}`);
            const controls = await toggle.getAttribute('aria-controls');
            if (controls) {
              assert.equal(await page.locator(`#${controls}`).isVisible(), true, `panel visible: ${pageName} ${language}`);
            }
          }
        }
      }
    }
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await browser?.close();
    server.close();
  }
});
