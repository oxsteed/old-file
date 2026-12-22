import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const css = postcss.parse(read('src/index.css'));
const tokens = (selector) => {
  const result = {};
  css.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    rule.walkDecls(/^--/, (decl) => { result[decl.prop] = decl.value; });
  });
  return result;
};
const dark = tokens(':root');
const light = { ...dark, ...tokens('html:not(.dark)') };

function rgb(color) {
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    return (hex.length === 3 ? [...hex].map((v) => v + v).join('') : hex)
      .match(/../g).map((v) => parseInt(v, 16));
  }
  const values = color.match(/[\d.]+/g).map(Number);
  assert.equal(values.length, 4, `Expected rgba: ${color}`);
  return values;
}
function blend(top, bottom) {
  const [r, g, b, alpha = 1] = rgb(top);
  return [r, g, b].map((v, i) => v * alpha + bottom[i] * (1 - alpha));
}
function luminance(values) {
  const linear = values.map((v) => {
    const n = v / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function contrast(foreground, background) {
  const a = luminance(rgb(foreground)), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function readable(fg, bg, label) {
  const ratio = contrast(fg, bg);
  assert.ok(ratio >= 4.5, `${label}: ${ratio.toFixed(2)}:1 is below 4.5:1`);
}

for (const [theme, palette] of Object.entries({ light, dark })) {
  test(`${theme}: body and status text remain readable on semantic surfaces`, () => {
    for (const surface of ['bg', 'surface', 'surface-2', 'surface-3']) {
      const background = rgb(palette[`--color-${surface}`]);
      for (const text of ['text', 'text-muted', 'text-faint']) {
        readable(palette[`--color-${text}`], background, `${theme} ${text}/${surface}`);
      }
      for (const status of ['success', 'warning', 'error', 'info']) {
        readable(palette[`--color-${status}`], blend(palette[`--color-${status}-bg`], background), `${theme} ${status}/${surface}`);
      }
    }
  });
  test(`${theme}: solid actions retain readable labels, including hover`, () => {
    for (const state of ['action', 'action-hover']) {
      readable(palette['--color-on-action'], rgb(palette[`--color-${state}`]), `${theme} ${state}`);
    }
  });
}

test('light: accent links and placeholders meet normal-text contrast', () => {
  for (const surface of ['bg', 'surface', 'surface-2', 'surface-3']) {
    readable(light['--color-primary'], rgb(light[`--color-${surface}`]), `accent/${surface}`);
    readable('#475569', rgb(light[`--color-${surface}`]), `placeholder/${surface}`);
  }
});

test('neutral gradient remapping replaces the actual Tailwind via stops', () => {
  let checked = false;
  css.walkRules((rule) => {
    if (!rule.selector.startsWith('html:not(.dark)') || rule.selector.includes('data-surface') || rule.selector.includes('\\/') || !rule.selector.includes('.via-slate-900')) return;
    const stops = rule.nodes.find((n) => n.prop === '--tw-gradient-stops');
    assert.ok(stops?.important);
    assert.match(stops.value, /var\(--color-bg\)/);
    checked = true;
  });
  assert.ok(checked);
  assert.doesNotMatch(read('src/index.css'), /--tw-gradient-via:/);
});

test('solid foreground utilities are generated independently of legacy text-white', async () => {
  const output = await postcss([tailwind({})])
    .process('@config "../tailwind.config.js"; @import "tailwindcss";', {
      from: fileURLToPath(new URL('../src/index.css', import.meta.url)),
    });
  for (const name of ['.text-on-action', '.text-on-solid', '.bg-action', '.text-content']) {
    assert.ok(output.css.includes(name), `${name} must be generated`);
  }
  assert.match(output.css, /color: var\(--color-on-action\)/);
});

test('invoice and order foregrounds use semantic tokens, not fixed dark-mode colors', () => {
  for (const file of ['src/pages/InvoicesPage.css', 'src/pages/OrderHistoryPage.css', 'src/styles/PublicInvoiceView.css']) {
    postcss.parse(read(file)).walkDecls('color', (decl) => {
      assert.match(decl.value, /^var\(--color-/, `${file}: ${decl.parent.selector}`);
    });
  }
});

test('legal page styles cannot overwrite global tokens or unrelated components', () => {
  for (const [name, prefix] of [['IndependentContractorPage', 'contractor'], ['AccountTerminationPage', 'termination'], ['DisputeResolutionPage', 'dispute']]) {
    postcss.parse(read(`src/styles/${name}.css`)).walkRules((rule) => {
      if (rule.parent.type === 'atrule' && /keyframes$/.test(rule.parent.name)) return;
      for (const selector of rule.selectors) {
        assert.ok(selector.includes(`.${prefix}-page-container`), `${name}: unscoped ${selector}`);
      }
    });
  }
});

test('post-job hero has an explicit light-mode surface and readable accents', () => {
  // Git preserves CRLF in the Windows checkout; selector matching below is
  // semantic and should not depend on the platform line ending.
  const postJobCss = postcss.parse(read('src/styles/PostJobPage.css').replace(/\r\n/g, '\n'));
  const declarations = (selector) => {
    const rule = postJobCss.nodes
      .flatMap((node) => node.type === 'atrule' ? node.nodes || [] : [node])
      .find((node) => node.type === 'rule' && node.selector === selector);
    return rule ? Object.fromEntries(rule.nodes.filter((node) => node.type === 'decl').map((node) => [node.prop, node.value])) : {};
  };

  assert.match(declarations('html:not(.dark) .pjw-hero').background, /#ffffff/);
  assert.equal(declarations('html:not(.dark) .pjw-hero-kicker').color, '#c2410c');
  assert.equal(declarations('html:not(.dark) .pjw-hero-panel-label,\nhtml:not(.dark) .pjw-side-note-kicker').color, '#1d4ed8');
});

test('light: role dashboard accent text meets 4.5:1 on light surfaces (LB-9)', () => {
  const base = read('src/pages/BusinessRoleDashboardBase.jsx');
  // Dark-mode accents are unchanged (they sit on dark surfaces); each role
  // carries a light-mode accent that the badge, pill and CTA text use when
  // the theme is light. Ratios are computed firsthand from the hex values.
  const darkAccents = [...base.matchAll(/accent: '(#[0-9a-f]{6})'/g)].map(([, c]) => c);
  assert.deepEqual(
    darkAccents.sort(),
    ['#34d399', '#38bdf8', '#f97316'].sort(),
    'dark-mode role accents changed unexpectedly',
  );
  const lightAccents = [...base.matchAll(/accentLight: '(#[0-9a-f]{6})'/g)].map(([, c]) => c);
  assert.equal(lightAccents.length, 3, 'each role needs a light-mode accent');
  for (const accent of lightAccents) {
    readable(accent, [255, 255, 255], `role accent ${accent}/white`);
    readable(accent, [249, 250, 251], `role accent ${accent}/gray-50`);
  }
  // The badge, pill and primary CTA all resolve through the light accent.
  assert.match(base, /accentForTheme|isDark \? config\.accent : config\.accentLight/);
});

test('admin settlement figures use fg tokens readable in both themes (LB-10, P3)', () => {
  // Net payable and approver were text-emerald-300 / text-sky-300 relying
  // on the light remap. Phase 3 (D-2620) migrated them to foreground
  // tokens; the token values themselves must pass on the settlement
  // surfaces in both themes, and the page must not regress to pale text.
  const settlements = read('src/admin/pages/super/oxsteedCredit/SettlementsPage.jsx');
  assert.match(settlements, /text-fg-emerald/);
  assert.match(settlements, /text-fg-sky/);
  assert.doesNotMatch(settlements, /(?<![\w:-])text-(?:emerald|sky)-(?:50|100|200|300|400)\b/);
  const indexCss = read('src/index.css');
  for (const name of ['--fg-emerald', '--fg-sky']) {
    const values = [...indexCss.matchAll(new RegExp(`${name}:(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
    assert.equal(values.length, 3, `${name} dark/light/island declarations`);
    const [dark, light, island] = values;
    assert.equal(island, dark, `${name} island resolves to dark value`);
    readable(light, [249, 250, 251], `${name} light on gray-50`);
    readable(light, [255, 255, 255], `${name} light on white`);
    readable(dark, [17, 24, 39], `${name} dark on surface`);
  }
});

test('fg token utilities are generated for every tier and variant (P3)', async () => {
  const output = await postcss([tailwind({})])
    .process('@config "../tailwind.config.js"; @import "tailwindcss"; @source inline("text-fg-red text-fg-red-strong text-fg-gray-muted hover:text-fg-orange-muted placeholder:text-fg-slate-muted group-hover:text-fg-emerald disabled:text-fg-sky-muted");', {
      from: fileURLToPath(new URL('../src/index.css', import.meta.url)),
    });
  for (const name of ['.text-fg-red', '.text-fg-red-strong', '.text-fg-gray-muted', '.hover\\:text-fg-orange-muted:hover', '.placeholder\\:text-fg-slate-muted::placeholder', '.group-hover\\:text-fg-emerald', '.disabled\\:text-fg-sky-muted:disabled']) {
    assert.ok(output.css.includes(name), `${name} must be generated`);
  }
  assert.match(output.css, /color: var\(--fg-red\)/);
});

test('phase 5: pale text remap deleted, fg tokens carry migrated surfaces (D-2660)', () => {
  const indexCss = read('src/index.css');
  // No selector remaps a banned pale text class (dark: pairings excluded).
  const withoutDarkVariant = indexCss.replace(/\.dark\\:text-[a-z]+-\d+/g, '');
  assert.doesNotMatch(
    withoutDarkVariant,
    /\.(?:text|placeholder)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|slate|gray|zinc|neutral|stone)-(?:50|100|200|300|400)\b/,
  );
  assert.doesNotMatch(withoutDarkVariant, /\.placeholder\\:text-[a-z]+-(?:50|100|200|300|400)\b/);
  // The locale-embedded terms links and the consultant arbitrary pale
  // hexes migrated to fg tokens instead of relying on the remap.
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = read(`src/locales/${locale}.json`);
    assert.doesNotMatch(catalog, /class='text-orange-400/, `${locale} termsLabel pale class`);
    assert.match(catalog, /class='text-fg-orange-muted underline'/, `${locale} termsLabel fg token`);
  }
  const consulting = read('src/pages/ConsultingFullPortal.jsx');
  assert.doesNotMatch(consulting, /text-\[#(?:6ee7b7|fca5a5)\]/);
  assert.match(consulting, /text-fg-emerald/);
  assert.match(consulting, /text-fg-red/);
  // Named remaining slices stay: text-white flip, a used dark-surface
  // flip, its island restore, and the disabled floor.
  assert.match(indexCss, /html:not\(\.dark\) \.text-white \{/);
  assert.match(indexCss, /html:not\(\.dark\) \.bg-purple-900 \{/);
  assert.match(indexCss, /\[data-surface="inverse"\] \.bg-purple-950/);
  assert.match(indexCss, /:disabled \{ opacity: 0\.85/);
});
