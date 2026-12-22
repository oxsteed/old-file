const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright-core');

// Contrast Phase 5 fixture: renders the migrated surface patterns (Direct
// chips, business badges, consultant alerts, support status, template island)
// plus a kept dark-surface flip (bg-purple-900) with the real index.css +
// Tailwind utilities, then asserts computed contrast >= 4.5:1 in light and
// dark, desktop, mobile, and RTL. The pale text remap is deleted; fg tokens
// and the remaining live flips carry every pattern here.
const HUES = ['orange','sky','emerald','amber','red','blue','violet','rose'];
const chips = HUES.map((h) =>
  `<span data-chip="${h}" class="inline-flex rounded-full border border-${h}-500/20 bg-${h}-500/10 px-3 py-1.5 text-xs font-semibold text-fg-${h}-strong">${h} chip</span>`).join('');
const html = (dir) => `<!doctype html><html lang="en" dir="${dir}"><head><meta charset="utf-8">
<style>/*__CSS__*/</style></head>
<body class="bg-slate-950">
<main class="mx-auto max-w-3xl space-y-4 p-6">
  <section class="rounded-3xl border border-white/10 bg-slate-900/70 p-5">
    <div class="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-orange-strong">OxSteed Direct</div>
    <h1 class="text-3xl font-semibold text-white">Request a Direct quote</h1>
    <div class="flex flex-wrap gap-2">${chips}</div>
    <p class="text-sm text-fg-slate">Body copy on a dark-first panel.</p>
    <button disabled class="rounded-2xl bg-orange-500 px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">Request quote</button>
    <button disabled data-amber class="rounded-2xl bg-amber-500 px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">Approve</button>
    <button data-fg-hover class="text-fg-gray-muted hover:text-fg-orange-muted px-3 py-2 text-sm">Hover</button><input data-fg-input class="bg-slate-900 text-fg-slate-strong placeholder:text-fg-slate-muted" placeholder="Search"><button data-sat-hover class="bg-red-600 text-white hover:bg-red-700 px-3 py-2">Delete</button><div data-sat800 class="bg-purple-800 text-white p-2">Sat800</div><div data-consultant class="rounded-2xl bg-[#06080d] p-4"><span class="text-fg-orange-strong text-xs font-semibold">Consultant badge</span></div>
    <div data-flip class="rounded-2xl bg-purple-900 p-4"><span class="text-fg-purple text-sm">Kept flip</span></div><div data-gradient class="rounded-2xl bg-[radial-gradient(circle_at_top_left,_rgba(249,115,22,0.14),_transparent_36%),linear-gradient(135deg,rgba(17,24,39,0.98),rgba(15,23,42,0.96))] p-4"><h2 class="text-white font-bold">Gradient hero</h2><span class="text-fg-orange-strong text-xs">Badge</span></div>
  </section>
  <section data-surface="inverse" class="rounded-3xl p-5" style="background:linear-gradient(135deg,#78350f,#b45309)">
    <span class="text-xs font-bold uppercase tracking-[0.3em] text-fg-amber">Template hero</span>
    <p class="text-fg-amber-strong text-sm">Island tagline stays pale on dark.</p>
    <span class="text-fg-amber-strong text-xs">128 events catered</span><div data-island-alpha class="bg-slate-950/40 text-fg-slate-muted text-xs">Alpha panel</div><span data-island-badge class="bg-purple-950 text-fg-purple text-xs">Badge</span><input data-island-input class="bg-slate-950 text-white" placeholder="Search">
  </section>
</main></body></html>`;

test('contrast phase 5: fg chips readable light and dark, island preserved', { timeout: 60_000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const indexCss = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  const out = await postcss([tailwind({})]).process(
    `@config "../tailwind.config.js"; @import "tailwindcss";\n${indexCss.replace(/@import[^;]+;/g, '')}`,
    { from: path.join(root, 'src/index.css') });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const [name, dark, width, dir] of [
      ['light-desktop', false, 1280, 'ltr'], ['dark-desktop', true, 1280, 'ltr'],
      ['light-mobile', false, 390, 'ltr'], ['light-rtl', false, 390, 'rtl'],
    ]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent(html(dir).replace('/*__CSS__*/', out.css.replace(/<\/style/g, '<\\/style')));
      if (dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
      await page.hover('[data-sat-hover]');
      await page.evaluate(() => { const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.fillStyle=getComputedStyle(document.querySelector('[data-sat-hover]')).backgroundColor;x.fillRect(0,0,1,1);window.__satHoverBg=[...x.getImageData(0,0,1,1).data].slice(0,3); });
      const results = await page.evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const parse = (c) => {
          ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
          return [r, g, b, a / 255];
        };
        const lum = ([r, g, b]) => {
          const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ratio = (fg, bg) => {
          const a = lum(fg), b = lum(bg);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        };
        const blend = (top, bottom) => {
          const [r, g, b, a = 1] = top;
          return [r * a + bottom[0] * (1 - a), g * a + bottom[1] * (1 - a), b * a + bottom[2] * (1 - a)];
        };
        const panel = parse(getComputedStyle(document.querySelector('section')).backgroundColor);
        const panelRgb = blend(panel, parse(getComputedStyle(document.body).backgroundColor));
        const rows = [...document.querySelectorAll('[data-chip]')].map((el) => {
          const s = getComputedStyle(el);
          const bg = blend(parse(s.backgroundColor), panelRgb);
          return { chip: el.dataset.chip, ratio: ratio(parse(s.color), bg), color: s.color };
        });
        const island = document.querySelector('[data-surface="inverse"] .text-fg-amber-strong');
        const consultant = document.querySelector('[data-consultant]');
        const amberBtn = document.querySelector('[data-amber]');
        const grad = document.querySelector('[data-gradient]');
        const islandInput = document.querySelector('[data-island-input]');
        const abs = getComputedStyle(amberBtn);
        const disabled = document.querySelector('button:disabled');
        const ds = getComputedStyle(disabled);
        return {
          rows,
          islandColor: parse(getComputedStyle(island).color),
          consultantRatio: ratio(parse(getComputedStyle(consultant.querySelector('span')).color), blend(parse(getComputedStyle(consultant).backgroundColor), panelRgb)),
          amberDisabledRatio: ratio(parse(abs.color), blend(parse(abs.backgroundColor), panelRgb)),
          gradientHeading: parse(getComputedStyle(grad.querySelector('h2')).color),
          gradientBadge: parse(getComputedStyle(grad.querySelector('span')).color),
          islandPlaceholder: parse(getComputedStyle(islandInput, '::placeholder').color),
          fgPlaceholder: parse(getComputedStyle(document.querySelector('[data-fg-input]'), '::placeholder').color),
          fgHoverBase: parse(getComputedStyle(document.querySelector('[data-fg-hover]')).color),
          gradientBg: parse(getComputedStyle(grad).backgroundColor),
          gradientImage: getComputedStyle(grad).backgroundImage,
          islandBadgeBg: parse(getComputedStyle(document.querySelector('[data-island-badge]')).backgroundColor),
          islandAlphaBg: parse(getComputedStyle(document.querySelector('[data-island-alpha]')).backgroundColor),
          sat800Color: parse(getComputedStyle(document.querySelector('[data-sat800]')).color),
          satHoverBg: window.__satHoverBg || null,
          flipBg: parse(getComputedStyle(document.querySelector('[data-flip]')).backgroundColor),
          flipRatio: ratio(parse(getComputedStyle(document.querySelector('[data-flip] span')).color), parse(getComputedStyle(document.querySelector('[data-flip]')).backgroundColor)),
          disabledOpacity: Number(ds.opacity),
          panel: panelRgb,
        };
      });
      for (const row of results.rows) {
        assert.ok(row.ratio >= 4.5, `${name} ${row.chip} chip ${row.ratio.toFixed(2)}:1 (${row.color}) below 4.5:1`);
      }
      assert.ok(results.disabledOpacity >= 0.85 || dark, `${name} disabled opacity ${results.disabledOpacity}`);
      assert.ok(results.fgPlaceholder[0] > 100 === dark, `${name} fg placeholder theme resolution: ${results.fgPlaceholder}`);
      assert.ok(results.fgHoverBase[0] > 100 === dark, `${name} fg muted theme resolution: ${results.fgHoverBase}`);
      assert.ok(results.islandColor[0] > 200 && results.islandColor[1] > 180, `${name} island text not pale: ${results.islandColor}`);
      if (!dark) {
        assert.ok(results.consultantRatio >= 4.5, `${name} consultant badge ${results.consultantRatio.toFixed(2)}:1 below 4.5:1`);
        assert.ok(results.amberDisabledRatio >= 3, `${name} amber disabled ${results.amberDisabledRatio.toFixed(2)}:1 below 3:1`);
        assert.ok(results.gradientHeading[0] < 80, `${name} gradient hero heading not dark on light: ${results.gradientHeading}`);
        assert.ok(results.gradientBadge[0] < 180, `${name} gradient badge not darkened: ${results.gradientBadge}`);
        assert.ok(results.islandPlaceholder[0] > 120, `${name} island placeholder too dark: ${results.islandPlaceholder}`);
        assert.ok(results.gradientImage.includes('255, 247, 237') || results.gradientBg[0] > 200, `${name} gradient surface not flipped light: ${results.gradientImage}`);
        assert.ok(results.satHoverBg && results.satHoverBg[0] > 150 && results.satHoverBg[1] < 80, `${name} saturated hover bg not saturated: ${results.satHoverBg}`);
        assert.ok(results.sat800Color[0] < 80, `${name} saturated 800 text not dark on pale: ${results.sat800Color}`);
        assert.ok(results.islandAlphaBg[0] < 80, `${name} island alpha bg not restored dark: ${results.islandAlphaBg}`);
        assert.ok(results.islandBadgeBg[0] < 80 && results.islandBadgeBg[2] > 50, `${name} island badge bg not restored dark: ${results.islandBadgeBg}`);
        assert.ok(results.flipBg[0] > 200, `${name} kept dark-surface flip not pale in light: ${results.flipBg}`);
        assert.ok(results.flipRatio >= 4.5, `${name} kept flip fg ratio ${results.flipRatio.toFixed(2)}:1 below 4.5:1`);
      }
      if (dark) {
        assert.ok(results.flipBg[0] < 120, `${name} flip surface not dark in dark mode: ${results.flipBg}`);
        assert.ok(results.flipRatio >= 4.5, `${name} dark flip fg ratio ${results.flipRatio.toFixed(2)}:1 below 4.5:1`);
      }
      if (process.env.CONTRAST_SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.CONTRAST_SCREENSHOT_DIR, `${name}.png`), fullPage: true });
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
