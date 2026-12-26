// D-3212 auth shell fixture: real panel CSS over shell DOM at
// 1360/1594/390, light and dark. Panel must stay 45-55% on desktop,
// features inside the first viewport, mobile panel hidden.
// Run: node --test scripts/authShell.browser-check.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');
const css = readFileSync(path.join(__dirname, '../src/components/AuthBrandPanel.css'), 'utf8');
function html(dark) {
  return `<!doctype html><html class="${dark ? 'dark' : ''}"><head><meta charset="utf-8"><style>
  *{box-sizing:border-box}body{margin:0;font-family:sans-serif;background:${dark ? '#111' : '#fff'}}
  .shell{display:flex;flex-direction:column;min-height:100vh}nav{height:56px;flex:0 0 auto}
  .row{display:flex;flex:1}.auth-form-panel{flex:1;display:flex;align-items:center;justify-content:center;padding:40px 24px}
  .form{width:100%;max-width:520px}
  @media(min-width:1024px){.auth-form-panel{flex:1 1 50%;min-width:0}}
  ${css}</style></head><body><div class="shell"><nav>nav</nav><div class="row">
  <aside class="auth-brand-panel"><div class="auth-brand-panel-dots"></div><div class="auth-brand-panel-content">
    <div><div class="auth-brand-wordmark"><div class="auth-brand-logo">O</div><p class="auth-brand-name">OxSteed</p></div>
    <div class="auth-brand-rule"></div><p class="auth-brand-tagline">Local help, food, and work in one place for your town.</p></div>
    <div class="auth-brand-features">${[1,2,3].map(i=>`<div class="auth-brand-feature"><div class="auth-brand-feature-icon">✓</div><div><p class="auth-brand-feature-title">Feature ${i}</p><p class="auth-brand-feature-sub">A clear benefit explained in one or two short lines.</p></div></div>`).join('')}</div>
    <p class="auth-brand-copyright">© 2026 OxSteed LLC. All rights reserved.</p>
  </div></aside>
  <main class="auth-form-panel"><div class="form"><h2>Welcome back</h2><p>Sign in to continue.</p></div></main>
  </div></div></body></html>`;
}
test('auth shell 50/50 desktop, features first viewport, mobile hidden', async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    for (const dark of [false, true]) {
      for (const width of [1360, 1594]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        await page.setContent(html(dark));
        const m = await page.evaluate(() => {
          const panel = document.querySelector('.auth-brand-panel').getBoundingClientRect();
          const form = document.querySelector('.auth-form-panel').getBoundingClientRect();
          const features = document.querySelector('.auth-brand-features').getBoundingClientRect();
          const copy = document.querySelector('.auth-brand-copyright').getBoundingClientRect();
          return { panel: panel.width, form: form.width, featuresBottom: features.bottom, copyBottom: copy.bottom, vw: innerWidth, vh: innerHeight };
        });
        const share = m.panel / m.vw;
        assert.ok(share >= 0.45 && share <= 0.55, `${width} dark=${dark} panel share ${share}`);
        assert.ok(m.form >= 440, `${width} form ${m.form}`);
        assert.ok(m.featuresBottom <= m.vh, `${width} features bottom ${m.featuresBottom} > ${m.vh}`);
        assert.ok(m.copyBottom <= m.vh, `${width} copyright bottom ${m.copyBottom}`);
        await page.close();
      }
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.setContent(html(dark));
      const display = await page.evaluate(() => getComputedStyle(document.querySelector('.auth-brand-panel')).display);
      assert.equal(display, 'none');
      await page.close();
    }
  } finally { await browser.close(); }
});
