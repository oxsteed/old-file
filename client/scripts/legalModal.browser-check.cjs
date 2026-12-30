const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const translation = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json'), 'utf8'));
translation.termsContent = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/terms/en.content.json'), 'utf8'));
translation.privacyContent = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/privacy/en.content.json'), 'utf8'));

// Site-wide legal modal (item 29, D-2113): Terms/Privacy links open over
// the current page, Back closes, the full pages stay real, Media keeps its
// own modal, and the mobile sheet is full-screen with a collapsed TOC.
test('legal modal: form preserved, history, full page, mobile sheet, media excluded', { timeout: 120000 }, async () => {
  const mocks = {
    '../components/PageShell': 'export default ({ children }) => <main>{children}</main>;',
    './PageShell': 'export default ({ children }) => <main>{children}</main>;',
    '../components/PageMeta': 'export default () => null;',
    './PageMeta': 'export default () => null;',
    '../i18n': 'export const ensureLegalContentLoaded = async () => {}; export async function ensureLanguageLoaded(lang) { if (!window.fixtureI18n.hasResourceBundle(lang, "translation")) throw Error("language unavailable"); }',
    '../components/SuggestDropdown': 'export const SuggestDropdown = ({ ariaLabel, value, onQueryChange }) => <input aria-label={ariaLabel} value={value} onChange={(e) => onQueryChange(e.target.value)} />;',
    // The modal now covers every footer legal document; the five added
    // pages render embedded placeholders here (their real content is
    // covered by their own page tests), so the fixture proves the modal
    // routing for each without pulling their data dependencies in.
    '../pages/CreditTermsPage': 'export default () => <div><h1>OxSteed Credit terms</h1></div>;',
    '../pages/security': 'export default () => <div><h1>Security</h1></div>;',
    '../pages/cookiepolicy': 'export default () => <div><h1>Cookie Policy</h1></div>;',
    '../pages/donotsell': 'export default () => <div><h1>Do Not Sell My Info</h1></div>;',
    '../pages/accessibility': 'export default () => <div><h1>Accessibility</h1></div>;',
  };
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
        import { createInstance } from 'i18next';
        import { I18nextProvider } from 'react-i18next';
        import LegalModalHost from './src/components/LegalModalHost';
        import Terms from './src/pages/terms';
        import Privacy from './src/pages/privacy';
        const i18n = createInstance();
        await i18n.init({ lng: 'en', fallbackLng: 'en', resources: ${JSON.stringify({ en: { translation } })} }); window.fixtureI18n = i18n;
        function Join() {
          return (
            <form>
              <h1>Join</h1>
              <input id="name" aria-label="Name" />
              <label>
                <input id="agree" type="checkbox" />
                I agree to the <Link to="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</Link>
                {' '}and <Link to="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link>
              </label>
              <footer>
                <Link to="/terms">Footer Terms</Link>
                <Link to="/privacy">Footer Privacy</Link>
                <Link to="/security">Footer Security</Link>
              </footer>
            </form>
          );
        }
        function Media() {
          return <div><h1>Media</h1><a href="/terms">Media Terms</a></div>;
        }
        createRoot(document.getElementById('root')).render(
          <BrowserRouter>
            <I18nextProvider i18n={i18n}>
              <LegalModalHost />
              <Routes>
                <Route path="/join" element={<Join />} />
                <Route path="/media" element={<Media />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/privacy" element={<Privacy />} />
              </Routes>
            </I18nextProvider>
          </BrowserRouter>,
        );`,
      resolveDir: root,
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    banner: { js: 'if (import.meta && !import.meta.glob) { import.meta.glob = () => ({}); }' },
    plugins: [{
      name: 'legal-modal-fixture',
      setup(p) {
        p.onResolve({ filter: /.*/ }, (args) => (mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined));
        p.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
      },
    }],
  });
  const css = [
    fs.readFileSync(path.join(root, 'src/components/LegalModal.css'), 'utf8'),
    fs.readFileSync(path.join(root, 'src/pages/LegalPolicyPage.css'), 'utf8'),
  ].join('\n');
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') {
      res.setHeader('Content-Type', 'application/javascript');
      res.end(bundle.outputFiles[0].contents);
    } else if (req.url.startsWith('/api/')) {
      res.statusCode = 404;
      res.end('{}');
    } else {
      res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
        :root { --color-bg:#f8fafc; --color-surface:#ffffff; --color-surface-2:#f1f5f9; --color-border:#cbd5e1; --color-text:#0f172a; --color-text-muted:#334155; --color-primary:#9a3412; }
        [data-theme="dark"] { --color-bg:#0a0f1a; --color-surface:#111827; --color-surface-2:#1a2235; --color-border:#374151; --color-text:#f1f5f9; --color-text-muted:#dbe4ef; --color-primary:#f97316; }
        * { box-sizing: border-box; } body { margin: 0; background: var(--color-bg); color: var(--color-text); }
        ${css}
      </style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const base = `http://127.0.0.1:${server.address().port}`;
    const dialog = page.getByRole('dialog');

    // Signup shape: target=_blank links inside a checkbox label open the
    // modal over the form. Nothing navigates, nothing toggles, input stays.
    await page.goto(`${base}/join`);
    await page.locator('#name').fill('Emile');
    await page.getByRole('link', { name: 'Terms of Service', exact: true }).click();
    await dialog.waitFor();
    assert.equal(new URL(page.url()).pathname, '/join');
    assert.equal(await page.locator('#name').inputValue(), 'Emile');
    assert.equal(await page.locator('#agree').isChecked(), false);
    assert.equal(await dialog.locator('.legal-modal-kicker').textContent(), 'OxSteed');
    assert.equal(await dialog.locator('#legal-modal-title').textContent(), 'Terms of Service');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Close');
    await dialog.getByRole('heading', { level: 1 }).waitFor();

    // Back closes the modal in one step and focus returns to the link.
    await page.goBack();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(new URL(page.url()).pathname, '/join');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Terms of Service');

    // Forward reopens; Escape closes through the same history pop.
    await page.goForward();
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(new URL(page.url()).pathname, '/join');

    // Open full page lands on the real route; Back returns to the modal
    // over the signup form, and the close button leaves cleanly.
    await page.getByRole('link', { name: 'Footer Privacy' }).click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('#legal-modal-title').textContent(), 'Privacy Policy');
    await dialog.getByRole('link', { name: /Open full page/ }).click();
    await page.waitForURL(`${base}/privacy`);
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.goBack();
    await dialog.waitFor();
    assert.equal(new URL(page.url()).pathname, '/join');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(new URL(page.url()).pathname, '/join');

    // Dark tokens: the shell follows the theme variables.
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await page.getByRole('link', { name: 'Footer Terms' }).click();
    await dialog.waitFor();
    assert.equal(
      await dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgb(17, 24, 39)',
    );
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.evaluate(() => { delete document.documentElement.dataset.theme; });

    // Mobile: full-screen sheet, collapsed TOC, TOC taps scroll the sheet
    // without writing a hash entry.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('link', { name: 'Footer Terms' }).click();
    await dialog.waitFor();
    await page.waitForTimeout(300); // slide-in animation settles
    const rect = await dialog.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    assert.deepEqual(rect, { x: 0, y: 0, width: 390, height: 844 });
    const toc = dialog.locator('details.legal-toc-collapsed');
    assert.equal(await toc.evaluate((el) => getComputedStyle(el).display), 'block');
    assert.equal(await toc.evaluate((el) => el.open), false);
    await toc.locator('summary').click();
    assert.equal(await toc.evaluate((el) => el.open), true);
    await toc.locator('nav a').nth(4).click();
    assert.equal(await toc.evaluate((el) => el.open), false);
    assert.equal(new URL(page.url()).hash, '');
    await page.waitForFunction(() => document.querySelector('.legal-modal-body').scrollTop > 0);
    await page.goBack();
    await dialog.waitFor({ state: 'detached' });

    // Every footer legal document opens in place, not only Terms/Privacy.
    await page.goto(`${base}/join`);
    await page.getByRole('link', { name: 'Footer Security' }).click();
    await dialog.waitFor();
    assert.equal(new URL(page.url()).pathname, '/join');
    assert.equal(await dialog.locator('#legal-modal-title').textContent(), 'Security');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });

    // Media routes keep their own legal modal: no interception there.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${base}/media`);
    await page.getByRole('link', { name: 'Media Terms' }).click();
    await page.waitForURL(`${base}/terms`);
    assert.equal(await page.getByRole('dialog').count(), 0);

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
