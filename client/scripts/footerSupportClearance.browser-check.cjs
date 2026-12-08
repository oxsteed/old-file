// Careers slice F (D-1687): the fixed OxSteed Support launcher must never
// cover the footer columns or the bottom legal/utility links when scrolled
// to the end, at desktop (~1280px) and tablet (~768px).
//
// The footer sits outside <main>, so the launcher-clearance observer (which
// only tracks controls inside <main>) never hides the launcher here; the
// clearance is the footer's own bottom padding (Footer.css). This fixture
// loads the real Footer.css and the real PwaExperience.css launcher offsets
// with representative footer markup (legal links + copyright + the signed-in
// Join-a-team button) and asserts zero overlap at both widths. The cookie
// banner is dismissed in the fixture (:root --cookie-banner-height is 0),
// which is the steady state: with the banner up, the banner itself covers
// the bottom band.
//
// Chrome is not installed here; run with the Playwright headless shell:
//   node --test scripts/footerSupportClearance.browser-check.cjs
// (temporarily swap `channel: 'chrome'` for
// `executablePath: '<headless-shell>'` per AGENTS.md, then restore.)
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const footerCss = fs.readFileSync(path.join(root, 'src/components/Footer.css'), 'utf8');
const pwaCss = fs.readFileSync(path.join(root, 'src/styles/PwaExperience.css'), 'utf8');

// Representative footer bottom: the legal-links card, then the bottom
// section with the copyright line and the signed-in Join-a-team button
// (Footer.jsx renders the button only when signed in; it is the lowest
// footer control and the first thing the launcher would cover).
const FOOTER_HTML = `
<footer class="site-footer">
  <div class="ox-container site-footer__inner">
    <div class="site-footer__utility">
      <nav class="site-footer__legal-links" aria-label="Legal">
        <a class="site-footer__link" href="/terms">Terms of Service</a>
        <a class="site-footer__link" href="/privacy">Privacy Policy</a>
        <a class="site-footer__link" href="/accessibility">Accessibility</a>
        <button type="button" class="site-footer__cookie-button">Manage Cookies</button>
      </nav>
    </div>
    <div class="site-footer__bottom">
      <p class="site-footer__copyright">&copy; 2026 OxSteed LLC</p>
      <button type="button" class="site-footer__link">Join a team with a code</button>
    </div>
  </div>
</footer>`;

test('support launcher never covers footer links at desktop and tablet widths', { timeout: 60000 }, async () => {
  const css = `${pwaCss}\n${footerCss}\n`
    + 'body{margin:0}main{min-height:1600px}\n'
    // The launcher: the real PwaExperience.css rule owns `bottom`
    // (.fixed[data-pwa-support-launcher]); size/placement mirror the real
    // fallback FAB (min-height 44px, end-5). The cookie banner is dismissed.
    + ':root{--cookie-banner-height:0px}\n'
    + '.launcher{position:fixed;inset-inline-end:20px;width:154px;min-height:44px}\n'
    + '.ox-container{max-width:1280px;margin:0 auto;padding:0 1rem;box-sizing:border-box}\n';
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<html><head><style>${css}</style></head><body><main><h1>Careers</h1></main>${FOOTER_HTML}`
      + '<button type="button" class="launcher fixed" data-pwa-support-launcher aria-label="OxSteed Support">OxSteed Support</button>'
      + '</body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  try {
    for (const width of [1280, 768]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.waitForSelector('.site-footer');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(300);
      const report = await page.evaluate(() => {
        const rect = (el) => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
        };
        const overlap = (a, b) => {
          const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          return w > 0 && h > 0 ? Math.round(w * h) : 0;
        };
        const launcher = rect(document.querySelector('[data-pwa-support-launcher]'));
        const hits = [...document.querySelectorAll('.site-footer a, .site-footer button, .site-footer__copyright')]
          .map((el) => ({ label: (el.textContent || '').trim().slice(0, 40), overlap: overlap(launcher, rect(el)) }))
          .filter((c) => c.overlap > 0);
        return { launcher, hits };
      });
      assert.deepEqual(report.hits, [], `launcher overlaps footer content at ${width}px: ${JSON.stringify(report.hits)} (launcher ${JSON.stringify(report.launcher)})`);
      await page.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
