// Contrast gate (contrast-design-system-spec.md sections 4, 7 and 9;
// Phase 3 D-2620..D-2625; Phase 5 slices A/B D-2660..D-2665; remaining
// slices D-2840..D-2847). The Phase 0 utility remap is fully deleted:
// foreground, surface, line and solid tokens are the root system.
// 1. Token verification: every --fg-{hue}[-strong|-muted] tier passes
//    4.5:1 on its declared surfaces in light and dark; every
//    --surf-{hue}-{level} / --line-{hue}-{level} / --fg-white / --veil /
//    --color-placeholder token is declared dark, light and island with
//    island equal to dark; fg text passes on its hue surface at 900/950
//    in both themes; every --solid-{hue}[-hover] passes 4.5:1 with a
//    white label; tailwind.config.js exposes every token utility.
// 2. Zero bans, variant-aware with explicit dark: pairings allowed:
//    pale text, plain text-white (use text-fg-white on a flipping
//    surface or text-on-solid on a solid), neutral 500/600 text and
//    legacy placeholders (use text-fg-{hue}[-muted]), raw dark surfaces
//    (use bg-surf-*), raw border/ring classes a line token covers (use
//    border-line-*), low-alpha white veils (use bg-veil/border-veil),
//    arbitrary dark hex surfaces and gradient stops (use bg-surf-hex-*
//    or a surf var stop), saturated fills carrying a white label (use
//    bg-solid-{hue} + text-on-solid), and disabled opacity below the
//    0.85 legibility floor. Scoped CSS may not resurrect utility
//    overrides for the banned families.
// 3. Remap stays deleted: index.css may not carry html:not(.dark) or
//    [data-surface="inverse"] selectors naming utility classes. Token
//    blocks and page-vocabulary rules are the only theme selectors.
// 4. Deterministic computed surface (D-2920..D-2923): neutral fg tiers
//    pass 4.5:1 on the alpha-composited panel surface
//    (bg-surf-slate-900/70 over bg-surf-slate-950) in both themes,
//    computed statically from token values; body carries no
//    background/color transition, so a theme flip is atomic and no
//    alpha panel composites over the previous theme; the browser
//    fixture declares its theme in the initial document and never
//    flips it after load, so computed ratios cannot sample a
//    transition mid-flight (sync #1294 read 4.45:1 for a 7.33:1 pair).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const root = fileURLToPath(new URL('..', import.meta.url));
const css = readFileSync(join(root, 'src/index.css'), 'utf8');
const tailwindConfig = readFileSync(join(root, 'tailwind.config.js'), 'utf8');

const HUES = ['red','orange','amber','yellow','lime','green','emerald','teal','cyan','sky','blue','indigo','violet','purple','fuchsia','pink','rose','brand'];
const FG_HUES = [...HUES, 'slate', 'gray', 'zinc', 'neutral', 'stone'];
const failures = [];

function rgb(hex) { return [1,3,5].map((i) => parseInt(hex.slice(i, i+2), 16)); }
function luminance([r,g,b]) {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055) ** 2.4; };
  return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b);
}
function contrast(fg, bg) {
  const a = luminance(rgb(fg)), b = luminance(Array.isArray(bg) ? bg : rgb(bg));
  return (Math.max(a,b)+0.05) / (Math.min(a,b)+0.05);
}
function tokenValues(name) {
  return [...css.matchAll(new RegExp(`${name}:(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1].toLowerCase());
}

// Corpus: every class token the client can render, plus locale-embedded
// class attributes (termsLabel carried a pale class the Phase 3 gate
// missed) and scoped CSS for utility-override selectors.
const corpusFiles = [];
const cssFiles = [];
function walkCorpus(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'locales' && name !== 'generated' && name !== 'node_modules') walkCorpus(path);
      continue;
    }
    if (/\.(jsx|tsx|js|ts)$/.test(name)) corpusFiles.push(path);
    if (name.endsWith('.css') && !path.endsWith('src/index.css')) cssFiles.push(path);
  }
}
walkCorpus(join(root, 'src'));
corpusFiles.push(join(root, 'index.html'), join(root, 'scripts/theme-preview.html'));
const corpusTexts = new Map();
for (const path of corpusFiles) corpusTexts.set(path, readFileSync(path, 'utf8'));
const localeEmbedded = [];
function walkLocales(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== 'generated') walkLocales(path); continue; }
    if (!name.endsWith('.json')) continue;
    const text = readFileSync(path, 'utf8');
    for (const m of text.matchAll(/class='([^']*)'|"className"\s*:\s*"([^"]*)"/g)) {
      localeEmbedded.push([path, m[1] || m[2]]);
    }
  }
}
walkLocales(join(root, 'src/locales'));

// 1. Foreground tokens (D-2620/D-2621). Declaration order in index.css:
// dark :root, light html:not(.dark), island override.
const LIGHT_SURFACES = [[255,255,255], [248,250,252], [241,245,249], [226,232,240]];
const DARK_SURFACES = [[10,15,26], [17,24,39], [26,34,53], [35,45,66]];
let fgChecked = 0;
const fgValues = {};
for (const hue of FG_HUES) {
  for (const tier of ['-strong', '', '-muted']) {
    const name = `--fg-${hue}${tier}`;
    const values = tokenValues(name);
    if (values.length !== 3) { failures.push(`${name} must be declared in dark, light and island blocks, found ${values.length}`); continue; }
    const [dark, light, island] = values;
    fgValues[name] = { dark, light };
    if (island !== dark) failures.push(`${name} island value ${island} must equal dark value ${dark}`);
    for (const bg of LIGHT_SURFACES) {
      const ratio = contrast(light, bg);
      if (ratio < 4.5) failures.push(`${name} light ${light} is ${ratio.toFixed(2)}:1 on rgb(${bg}), below 4.5:1`);
    }
    for (const bg of DARK_SURFACES) {
      const ratio = contrast(dark, bg);
      if (ratio < 4.5) failures.push(`${name} dark ${dark} is ${ratio.toFixed(2)}:1 on rgb(${bg}), below 4.5:1`);
    }
    if (!tailwindConfig.includes(`'${hue}${tier}': 'var(${name})'`)) {
      failures.push(`tailwind.config.js must expose text-fg-${hue}${tier} as var(${name})`);
    }
    fgChecked += 1;
  }
}
if (existsSync(join(root, 'scripts/contrastBaseline.json'))) {
  failures.push('contrastBaseline.json must stay deleted: Phase 3 reached zero, the ban is absolute');
}

// Surface/line tokens (D-2840/D-2841): declared dark/light/island,
// island equals dark, exposed in tailwind.config.js. Surf light values
// are pale and dark values are dark at 800-950; fg text of the same hue
// passes on the 900/950 surface in both themes.
const surfNames = [...new Set([...css.matchAll(/--surf-([a-z0-9-]+):#[0-9a-f]{6}/gi)].map((m) => m[1]))];
const lineNames = [...new Set([...css.matchAll(/--line-([a-z0-9-]+):#[0-9a-f]{6}/gi)].map((m) => m[1]))];
let surfChecked = 0;
for (const key of surfNames) {
  const values = tokenValues(`--surf-${key}`);
  if (values.length !== 3) { failures.push(`--surf-${key} must be declared in dark, light and island blocks, found ${values.length}`); continue; }
  const [dark, light, island] = values;
  if (island !== dark) failures.push(`--surf-${key} island value ${island} must equal dark value ${dark}`);
  if (!tailwindConfig.includes(`'${key}': 'var(--surf-${key})'`)) {
    failures.push(`tailwind.config.js must expose bg-surf-${key} as var(--surf-${key})`);
  }
  const level = Number(key.split('-').pop());
  if (level >= 800) {
    if (luminance(rgb(light)) < 0.6) failures.push(`--surf-${key} light ${light} is not a pale flipped surface`);
    if (luminance(rgb(dark)) > (level >= 900 ? 0.08 : 0.15)) failures.push(`--surf-${key} dark ${dark} is not a dark surface`);
  }
  surfChecked += 1;
}
for (const hue of FG_HUES) {
  for (const level of [900, 950]) {
    const values = tokenValues(`--surf-${hue}-${level}`);
    if (values.length !== 3) { failures.push(`--surf-${hue}-${level} token missing`); continue; }
    const [dark, light] = values;
    const fg = fgValues[`--fg-${hue}`];
    if (!fg) continue;
    const lightRatio = contrast(fg.light, light);
    const darkRatio = contrast(fg.dark, dark);
    if (lightRatio < 4.5) failures.push(`text-fg-${hue} light on bg-surf-${hue}-${level} light is ${lightRatio.toFixed(2)}:1, below 4.5:1`);
    if (darkRatio < 4.5) failures.push(`text-fg-${hue} dark on bg-surf-${hue}-${level} dark is ${darkRatio.toFixed(2)}:1, below 4.5:1`);
  }
}
let lineChecked = 0;
for (const key of lineNames) {
  const values = tokenValues(`--line-${key}`);
  if (values.length !== 3) { failures.push(`--line-${key} must be declared in dark, light and island blocks, found ${values.length}`); continue; }
  const [dark, , island] = values;
  if (island !== dark) failures.push(`--line-${key} island value ${island} must equal dark value ${dark}`);
  if (!tailwindConfig.includes(`'${key}': 'var(--line-${key})'`)) {
    failures.push(`tailwind.config.js must expose border-line-${key} as var(--line-${key})`);
  }
  lineChecked += 1;
}
// Solid tokens (D-2842): white label passes on base and hover, both
// themes (theme-independent, declared once).
let solidChecked = 0;
for (const hue of FG_HUES) {
  for (const suffix of ['', '-hover']) {
    const values = tokenValues(`--solid-${hue}${suffix}`);
    if (values.length !== 1) { failures.push(`--solid-${hue}${suffix} must be declared once in :root, found ${values.length}`); continue; }
    const ratio = contrast('#ffffff', values[0]);
    if (ratio < 4.5) failures.push(`white label on --solid-${hue}${suffix} ${values[0]} is ${ratio.toFixed(2)}:1, below 4.5:1`);
    if (!tailwindConfig.includes(`'${hue}${suffix}': 'var(--solid-${hue}${suffix})'`)) {
      failures.push(`tailwind.config.js must expose bg-solid-${hue}${suffix} as var(--solid-${hue}${suffix})`);
    }
    solidChecked += 1;
  }
}
// fg-white / veil / placeholder (D-2840/D-2845).
for (const name of ['--fg-white', '--veil', '--color-placeholder']) {
  const values = tokenValues(name);
  if (values.length !== 3) { failures.push(`${name} must be declared in dark, light and island blocks, found ${values.length}`); continue; }
  const [dark, light, island] = values;
  if (name !== '--color-placeholder' && island !== dark) failures.push(`${name} island value ${island} must equal dark value ${dark}`);
  if (name === '--color-placeholder') {
    if (contrast(light, [255,255,255]) < 4.5) failures.push(`--color-placeholder light ${light} below 4.5:1 on white`);
    if (contrast(dark, [17,24,39]) < 4.5) failures.push(`--color-placeholder dark ${dark} below 4.5:1 on dark surface`);
  }
}
if (!tailwindConfig.includes(`'white': 'var(--fg-white)'`)) failures.push('tailwind.config.js must expose text-fg-white');
if (!tailwindConfig.includes(`veil: 'var(--veil)'`)) failures.push('tailwind.config.js must expose bg-veil/border-veil');

// 4. Alpha-composited panel surface (D-2922): the fixture's neutral
// text sits on bg-surf-slate-900/70 over a bg-surf-slate-950 body.
// Verify that exact composite statically for every neutral hue and
// tier in both themes, so the pair is proven without a browser and
// cannot drift to a marginal value the browser check only samples.
let compositeChecked = 0;
for (const theme of ['dark', 'light']) {
  const panelTop = tokenValues('--surf-slate-900')[theme === 'dark' ? 0 : 1];
  const panelBase = tokenValues('--surf-slate-950')[theme === 'dark' ? 0 : 1];
  const composite = rgb(panelTop).map((v, i) => v * 0.7 + rgb(panelBase)[i] * 0.3);
  for (const hue of ['slate', 'gray', 'zinc', 'neutral', 'stone']) {
    for (const tier of ['-strong', '', '-muted']) {
      const fg = fgValues[`--fg-${hue}${tier}`]?.[theme];
      if (!fg) continue;
      const ratio = contrast(fg, composite);
      if (ratio < 4.5) failures.push(`--fg-${hue}${tier} ${theme} ${fg} is ${ratio.toFixed(2)}:1 on bg-surf-slate-900/70 over bg-surf-slate-950, below 4.5:1`);
      compositeChecked += 1;
    }
  }
}

// 3. Remap stays deleted: no theme selector naming a utility class.
const ast = postcss.parse(css);
ast.walkRules((rule) => {
  const themed = rule.selector.includes('html:not(.dark)') || rule.selector.includes('[data-surface="inverse"]');
  if (!themed) return;
  const isTokenBlock = rule.nodes?.some((n) => n.type === 'decl' && n.prop.startsWith('--'));
  if (isTokenBlock && rule.selectors.length <= 2) return;
  failures.push(`utility remap must stay deleted (D-2847): ${rule.selector.trim().slice(0, 140)}`);
});
if (css.includes('--readable-gray-')) failures.push('readable-gray overrides must stay deleted (D-2844): neutral text composes fg tokens');
// Atomic theme flip (D-2920): a body background/color transition lags
// the token surfaces, so alpha panels composite over the previous
// theme mid-flip and neutral text transiently drops below 4.5:1.
ast.walkRules((rule) => {
  if (rule.selector.trim() !== 'body') return;
  rule.walkDecls('transition', (decl) => {
    if (/background|color|all/.test(decl.value)) {
      failures.push(`body transition must stay deleted (D-2920): theme flips are atomic, got transition: ${decl.value}`);
    }
  });
});
// Fixture theme is declared pre-paint (D-2921), never flipped after
// load; a post-load flip makes computed ratios timing-dependent.
const fixture = readFileSync(join(root, 'scripts/contrastPhase0.browser-check.cjs'), 'utf8');
if (/classList\.add\(['"]dark['"]\)/.test(fixture)) {
  failures.push('contrast fixture must declare theme in the initial document, not flip it after load (D-2921)');
}
if (!(fixture.indexOf('data-theme=') > -1 && fixture.indexOf('data-theme=') < fixture.indexOf('<body'))) {
  failures.push('contrast fixture must declare data-theme on <html> before <body> (D-2921)');
}
if (!css.includes('::placeholder { color: var(--color-placeholder)')) failures.push('placeholder token base rule missing (D-2845)');
if (!css.includes(':disabled { opacity: 0.85')) failures.push('disabled legibility floor missing (D-2846)');

// 2. Zero bans. Explicit dark: pairings are the correct pattern and are
// stripped before scanning; stacked dark:hover: likewise.
const hueAlt = FG_HUES.join('|');
const neutAlt = 'slate|gray|zinc|neutral|stone';
const chromAlt = HUES.join('|');
const variant = '(?:(?:hover|focus|focus-visible|group-hover|disabled|placeholder|sm|md|lg|xl)(?::(?:hover|focus|group-hover|disabled))?:)?';
const bans = [
  ['pale text', new RegExp(`(?<![\\w:-])${variant}text-(?:${hueAlt})-(?:50|100|200|300|400)\\b|(?<![\\w:-])${variant}text-(?:${chromAlt})-500\\b|(?<![\\w:-])placeholder-(?:${hueAlt})-(?:50|100|200|300|400)\\b|text-\\$\\{[^}]*\\}-(?:50|100|200|300|400|500)\\b`, 'g'),
    'Use text-fg-{hue}[-strong|-muted], a tone primitive, or declare a dark island with data-surface="inverse".'],
  ['plain text-white', /(?<![\w:-])(?:(?:hover|group-hover|focus|file):)?text-white(?:\/\d+)?\b/g,
    'Use text-fg-white on a flipping surface, text-on-solid on a bg-solid-* fill, or declare a dark island.'],
  ['neutral 500/600 text', new RegExp(`(?<![\\w:-])${variant}text-(?:${neutAlt})-(?:500|600)\\b|(?<![\\w:-])placeholder-(?:${neutAlt})-\\d+\\b`, 'g'),
    'Use text-fg-{hue}-muted for 500 and text-fg-{hue} for 600 (placeholder:text-fg-{hue}-muted for placeholders).'],
  ['raw dark surface', new RegExp(`(?<![\\w:-])(?:(?:hover|focus|group-hover|disabled|sm|md|lg|xl)(?::(?:hover|focus|group-hover|disabled))?:)?(?:bg|from|via|to)-(?:${hueAlt})-(?:800|900|950)(?:/\\d+)?\\b|(?<![\\w:-])(?:(?:hover|focus|group-hover|disabled|sm|md|lg|xl):)?bg-(?:${neutAlt})-(?:600|700)(?:/\\d+)?\\b|(?<![\\w:-])(?:from|via|to)-(?:${hueAlt})-700(?:/\\d+)?\\b|(?<![\\w:-])(?:hover|focus|group-hover|disabled):bg-(?:${hueAlt})-700(?:/\\d+)?\\b|(?<![\\w:-])(?:from|via|to)-black\\b`, 'g'),
    'Use bg-surf-{hue}-{level} (from-surf-*/to-surf-* for gradients); chromatic alpha tints use bg-{hue}-500/{alpha}.'],
  ['low-alpha white veil', /(?<![\w:-])(?:(?:hover|focus|group-hover):)?(?:bg|border|ring|divide)-white\/(?:5|8|10|15|20|25|30)\b/g,
    'Use bg-veil/{alpha} or border-veil/{alpha} so the veil flips with its surface.'],
  ['disabled opacity below floor', /\bdisabled:opacity-(?:30|40|45|50|60)\b/g,
    'Use disabled:opacity-85; the legibility floor is 0.85 in both themes (D-2846).'],
];
let bannedCount = 0;
function scanBans(label, text) {
  const stripped = text
    .replace(/dark:(?:[a-z-]+:)*(?:text|bg|border|ring|divide|from|via|to|placeholder)-[a-z]+-\d+(?:\/\d+)?\b/g, '')
    .replace(/dark:(?:[a-z-]+:)*text-white\b/g, '');
  for (const [name, re, fix] of bans) {
    const hits = stripped.match(re) || [];
    if (hits.length) {
      bannedCount += hits.length;
      failures.push(`${name} ban: ${label} has ${hits.length} (${[...new Set(hits)].slice(0, 5).join(', ')}). ${fix}`);
    }
  }
  // Arbitrary pale hex text and arbitrary dark hex surfaces.
  for (const m of stripped.matchAll(/(?<![\w:-])(?:(?:hover|focus|group-hover|placeholder|disabled):)?text-\[(#[0-9a-fA-F]{6})\]/g)) {
    const ratio = contrast(m[1], [255,255,255]);
    if (ratio < 4.5) {
      bannedCount += 1;
      failures.push(`pale text ban: ${label} has text-[${m[1]}] at ${ratio.toFixed(2)}:1 on white. Use the text-fg-* token whose dark value is that hex.`);
    }
  }
  for (const m of stripped.matchAll(/(?<![\w:-])(?:(?:hover|focus|group-hover|disabled):)?(bg|from|via|to)-\[#([0-9a-fA-F]{6})\]/g)) {
    if (luminance(rgb('#' + m[2])) < 0.08) {
      bannedCount += 1;
      failures.push(`arbitrary dark hex ban: ${label} has ${m[1]}-[#${m[2]}]. Use ${m[1]}-surf-hex-${m[2].toLowerCase()} so the surface flips in light and restores in islands.`);
    }
  }
  // Arbitrary gradient dark stops.
  for (const m of stripped.matchAll(/bg-\[[^\]]*gradient[^\]]*\]/g)) {
    for (const hex of m[0].matchAll(/#([0-9a-fA-F]{6})/g)) {
      if (luminance(rgb('#' + hex[1])) < 0.03) {
        bannedCount += 1;
        failures.push(`arbitrary gradient ban: ${label} has dark stop #${hex[1]}. Use a var(--surf-*) stop so the gradient flips in light.`);
      }
    }
    for (const rgba of m[0].matchAll(/rgba\((\d+),(\d+),(\d+),0\.9\d\)/g)) {
      if (luminance([+rgba[1], +rgba[2], +rgba[3]]) < 0.03) {
        bannedCount += 1;
        failures.push(`arbitrary gradient ban: ${label} has dark stop rgba(${rgba[1]},${rgba[2]},${rgba[3]}). Use a var(--surf-*) stop.`);
      }
    }
  }
  // Line-token coverage: a raw border/divide/ring class a line token
  // covers must compose the token.
  for (const m of stripped.matchAll(new RegExp(`(?<![\\w:-])${variant}(border|divide|ring|outline|decoration)-(${hueAlt})-(\\d+)(?:/\\d+)?\\b`, 'g'))) {
    if (lineNames.includes(`${m[2]}-${m[3]}`)) {
      bannedCount += 1;
      failures.push(`raw line class ban: ${label} has ${m[0]}. Use ${m[1]}-line-${m[2]}-${m[3]} so the border resolves per theme and island.`);
      break;
    }
  }
  // Saturated fill carrying a white label in the same literal.
  for (const lit of stripped.matchAll(/`[^`]*`|'[^'\n]*'|"[^"\n]*"/g)) {
    const s = lit[0];
    if (!/text-(?:on-solid|fg-white)\b/.test(s)) continue;
    const sat = s.match(new RegExp(`(?<![\\w:-])(?:(?:active|disabled):)?bg-(?:${chromAlt})-(?:400|500|600|700|800)(?:/(?:50|60|70|75|80|85|90))?(?![\w/])`));
    if (sat) {
      bannedCount += 1;
      failures.push(`saturated white-label ban: ${label} pairs ${sat[0]} with a white label. Use bg-solid-{hue} + text-on-solid (verified >=4.5:1).`);
    }
  }
}
for (const [path, text] of corpusTexts) scanBans(path.slice(root.length), text);
for (const [path, value] of localeEmbedded) scanBans(`${path.slice(root.length)} embedded class`, value);

// Scoped CSS may not resurrect utility overrides for banned families.
const scopedUtility = new RegExp(`\\.(?:text-white|bg-(?:${hueAlt})-(?:700|800|900|950)|text-(?:${neutAlt})-(?:500|600)|placeholder-(?:${neutAlt})-\\d+)\\b|\\[class~='(?:text-white|bg-(?:${hueAlt})-(?:700|800|900|950)|text-(?:${neutAlt})-(?:500|600))'\\]`);
for (const path of cssFiles) {
  const text = readFileSync(path, 'utf8');
  const hits = text.match(new RegExp(scopedUtility, 'g')) || [];
  if (hits.length) {
    bannedCount += hits.length;
    failures.push(`scoped utility override ban: ${path.slice(root.length)} has ${hits.length} (${[...new Set(hits)].slice(0, 5).join(', ')}). Compose surf/line/fg tokens in markup instead of overriding utilities in page CSS.`);
  }
}
console.log(`contrast gate: banned occurrences ${bannedCount} (zero bans), fg tiers ${fgChecked}, surf tokens ${surfChecked}, line tokens ${lineChecked}, solid tokens ${solidChecked}, alpha composites ${compositeChecked}`);
if (failures.length) {
  console.error(failures.slice(0, 40).map((f) => `FAIL ${f}`).join('\n'));
  if (failures.length > 40) console.error(`... and ${failures.length - 40} more`);
  process.exit(1);
}
console.log('contrast gate: pass');
