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

test('surface gradient tokens flip in light and restore in islands (D-2840)', () => {
  const indexCss = read('src/index.css');
  for (const name of ['--surf-gray-900', '--surf-slate-950', '--surf-purple-900']) {
    const values = [...indexCss.matchAll(new RegExp(`${name}:(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
    assert.equal(values.length, 3, `${name} dark/light/island declarations`);
    const [dark, light, island] = values;
    assert.equal(island, dark, `${name} island resolves to dark value`);
    assert.ok(rgb(light)[0] > 200, `${name} light value ${light} is pale`);
    assert.ok(rgb(dark)[0] < 120, `${name} dark value ${dark} is dark`);
  }
  assert.doesNotMatch(indexCss, /--tw-gradient-via:/);
  assert.doesNotMatch(indexCss, /html:not\(\.dark\) \.via-/);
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

test('remaining slices: remap deleted, surf/line/solid tokens carry surfaces (D-2840..D-2847)', () => {
  const indexCss = read('src/index.css');
  // No utility remap selector survives: the only html:not(.dark) rule is
  // the light token block, and islands only override token values.
  assert.equal([...indexCss.matchAll(/html:not\(\.dark\)/g)].length, 1);
  assert.doesNotMatch(indexCss, /\[data-surface="inverse"\] \./);
  assert.doesNotMatch(indexCss, /--readable-gray-/);
  // Token families are declared and exposed.
  for (const needle of ['--surf-gray-900:', '--line-gray-700:', '--solid-orange:', '--solid-orange-hover:', '--fg-white:', '--veil:', '--color-placeholder:']) {
    assert.ok(indexCss.includes(needle), `${needle} declared`);
  }
  const config = read('tailwind.config.js');
  for (const needle of ["'gray-900': 'var(--surf-gray-900)'", "'gray-700': 'var(--line-gray-700)'", "'orange': 'var(--solid-orange)'", "'white': 'var(--fg-white)'", "veil: 'var(--veil)'"]) {
    assert.ok(config.includes(needle), `${needle} exposed`);
  }
  // Solid labels pass with white in both themes (theme-independent).
  for (const hue of ['orange', 'amber', 'yellow', 'emerald', 'red', 'brand']) {
    const [value] = [...indexCss.matchAll(new RegExp(`--solid-${hue}:(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
    readable('#ffffff', rgb(value), `white on solid-${hue}`);
  }
  // Disabled and placeholder floors are base token rules.
  assert.match(indexCss, /::placeholder \{ color: var\(--color-placeholder\)/);
  assert.match(indexCss, /:disabled \{ opacity: 0\.85/);
  // Locale-embedded terms links and consultant hexes stay on fg tokens.
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = read(`src/locales/${locale}.json`);
    assert.doesNotMatch(catalog, /class='text-orange-400/, `${locale} termsLabel pale class`);
    assert.match(catalog, /class='text-fg-orange-muted underline'/, `${locale} termsLabel fg token`);
  }
  const consulting = read('src/pages/ConsultingFullPortal.jsx');
  assert.doesNotMatch(consulting, /text-\[#(?:6ee7b7|fca5a5)\]/);
  assert.match(consulting, /text-fg-emerald/);
  // Branch-paired labels: solid branch carries on-solid, surf branch
  // carries fg-white; a shared white label would vanish on the flipped
  // surface in light mode.
  const widget = read('src/components/SupportWidget.jsx');
  assert.match(widget, /bg-solid-green hover:bg-solid-green-hover text-on-solid/);
  assert.match(widget, /bg-surf-gray-900 hover:bg-surf-gray-950 text-fg-white/);
  const confirm = read('src/admin/lib/ConfirmDialog.jsx');
  assert.match(confirm, /bg-solid-red hover:bg-solid-red-hover/);
  assert.match(confirm, /bg-solid-blue hover:bg-solid-blue-hover/);
});

test('surf/line/solid/veil utilities are generated for variants (D-2840)', async () => {
  const output = await postcss([tailwind({})])
    .process('@config "../tailwind.config.js"; @import "tailwindcss"; @source inline("bg-surf-gray-900 bg-surf-purple-900/50 hover:bg-surf-red-700 from-surf-slate-950 to-surf-black border-line-gray-700 ring-line-orange-500 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-fg-white bg-veil/10 border-veil/20 bg-surf-hex-111318 placeholder:text-fg-gray-muted disabled:opacity-85");', {
      from: fileURLToPath(new URL('../src/index.css', import.meta.url)),
    });
  for (const name of ['.bg-surf-gray-900', '.hover\\:bg-surf-red-700:hover', '.from-surf-slate-950', '.border-line-gray-700', '.bg-solid-orange', '.hover\\:bg-solid-orange-hover:hover', '.text-fg-white', '.bg-veil\\/10', '.bg-surf-hex-111318']) {
    assert.ok(output.css.includes(name), `${name} must be generated`);
  }
  assert.match(output.css, /background-color: var\(--surf-gray-900\)/);
  assert.match(output.css, /background-color: var\(--solid-orange\)/);
});

test('deterministic computed surface: atomic flip, pre-paint fixture, alpha composite (D-2920..D-2923)', () => {
  const indexCss = read('src/index.css');
  // D-2920: body carries no background/color transition, so token
  // surfaces and the body flip in the same frame and an alpha panel
  // never composites over the previous theme.
  const bodyRules = [];
  postcss.parse(indexCss).walkRules((rule) => {
    if (rule.selector.trim() === 'body') bodyRules.push(rule);
  });
  assert.ok(bodyRules.length >= 1, 'body base rule exists');
  for (const rule of bodyRules) {
    rule.walkDecls('transition', (decl) => {
      assert.doesNotMatch(decl.value, /background|color|all/,
        `body transition lags the theme flip: ${decl.value}`);
    });
  }
  // D-2921: the browser fixture declares theme in the initial
  // document (mirroring index.html pre-paint) across light/dark,
  // desktop/mobile and RTL, and never flips it after load.
  const fixture = read('scripts/contrastPhase0.browser-check.cjs');
  assert.doesNotMatch(fixture, /classList\.add\(['"]dark['"]\)/);
  assert.ok(fixture.indexOf('data-theme=') > -1
    && fixture.indexOf('data-theme=') < fixture.indexOf('<body'),
    'fixture declares data-theme on <html> before <body>');
  for (const name of ['light-desktop', 'dark-desktop', 'light-mobile',
    'dark-mobile', 'light-rtl', 'dark-rtl']) {
    assert.ok(fixture.includes(`'${name}'`), `fixture matrix covers ${name}`);
  }
  // D-2922: neutral fg tiers pass on the exact alpha-composited panel
  // (bg-surf-slate-900/70 over bg-surf-slate-950) in both themes,
  // computed from token values. Threshold unchanged at 4.5:1; the
  // steady-state gray-muted pair is 7.33:1 dark and 7.46:1 light.
  for (const [theme, palette] of Object.entries({ light, dark })) {
    const composite = blend(
      `rgba(${rgb(palette['--surf-slate-900']).join(',')},0.7)`,
      rgb(palette['--surf-slate-950']));
    for (const hue of ['slate', 'gray', 'zinc', 'neutral', 'stone']) {
      for (const tier of ['-strong', '', '-muted']) {
        readable(palette[`--fg-${hue}${tier}`], composite,
          `${theme} fg-${hue}${tier} on surf-slate-900/70 over surf-slate-950`);
      }
    }
  }
  // No user-visible string changed, so all five locales keep the fg
  // token pairing the remaining-slices test pins; RTL runs as ar.
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    assert.match(read(`src/locales/${locale}.json`),
      /class='text-fg-orange-muted underline'/, `${locale} termsLabel fg token`);
  }
});
