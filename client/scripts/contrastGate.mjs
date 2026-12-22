// Contrast gate (contrast-design-system-spec.md sections 4, 7 and 9;
// Phase 3 migration D-2620..D-2625; Phase 5 remap removal D-2660..D-2665).
// 1. Foreground tokens: every --fg-{hue}[-strong|-muted] tier passes
//    4.5:1 on its declared surfaces in light and dark, the island block
//    resolves to the dark values, and tailwind.config.js exposes every
//    tier as a text-fg-* utility.
// 2. Zero ban: no pale text class (50-400 any hue, 500 chromatic), no
//    legacy placeholder-{hue}-{50-400}, no arbitrary pale hex text, and
//    no dynamically constructed pale class in component code, locale
//    embedded HTML, index.html or the theme preview. dark: variants are
//    the correct pairing and stay allowed. Fix: text-fg-{hue}[-strong|
//    -muted], a tone primitive (Chip/Badge/StatusPill/Alert), or
//    data-surface="inverse" for a declared dark island.
// 3. Pale text remap stays deleted (Phase 5 slice A): index.css must not
//    remap a banned pale text class back to readability. The ban in (2)
//    is what makes the deletion safe; re-adding either side fails here.
// 4. Dead remap gate (Phase 5 slice B): every remaining light-remap or
//    dark-island selector in index.css must name a class used in the
//    client corpus (src code/CSS, index.html, theme preview, locale
//    embedded classes). A selector for an unused class is dead matrix
//    weight: delete it instead of keeping the Phase 0 generated grid.
// 5. Coverage gate: a used plain dark surface class (bg/from/via/to at
//    800-950, gradient 700, neutral bg 700 and solid 600 (alpha 600
//    is a translucent tint that reads in both themes), state/responsive
//    variants included) must have a light flip selector, so deleting
//    dead rules can never silently unflip a surface added later. Fix:
//    a semantic surface token, a dark: pairing, a declared island, or
//    a flip rule for the exact class.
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
  const a = luminance(rgb(fg)), b = luminance(bg);
  return (Math.max(a,b)+0.05) / (Math.min(a,b)+0.05);
}

// Corpus: every class token the client can render. Locale catalogs are
// scanned only for embedded class attributes (termsLabel carried a pale
// class the Phase 3 gate missed); generated shards derive from them.
const corpusFiles = [];
function walkCorpus(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'locales' && name !== 'generated' && name !== 'node_modules') walkCorpus(path);
      continue;
    }
    if (/\.(jsx|tsx|js|ts|css)$/.test(name) && !path.endsWith('src/index.css')) corpusFiles.push(path);
  }
}
walkCorpus(join(root, 'src'));
corpusFiles.push(join(root, 'index.html'), join(root, 'scripts/theme-preview.html'));
const tokens = new Set();
const corpusTexts = new Map();
for (const path of corpusFiles) {
  const text = readFileSync(path, 'utf8');
  corpusTexts.set(path, text);
  for (const tok of text.split(/[^A-Za-z0-9_\-:\/.\[\]#%(),]+/)) if (tok) tokens.add(tok);
}
const localeEmbedded = [];
function walkLocales(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== 'generated') walkLocales(path); continue; }
    if (!name.endsWith('.json')) continue;
    const text = readFileSync(path, 'utf8');
    for (const m of text.matchAll(/class='([^']*)'|"className"\s*:\s*"([^"]*)"/g)) {
      const value = m[1] || m[2];
      localeEmbedded.push([path, value]);
      for (const tok of value.split(/\s+/)) if (tok) tokens.add(tok);
    }
  }
}
walkLocales(join(root, 'src/locales'));

// Foreground token verification (D-2620/D-2621). Declaration order in
// index.css: dark :root, light html:not(.dark), island override.
const LIGHT_SURFACES = [[255,255,255], [248,250,252], [241,245,249], [226,232,240]];
const DARK_SURFACES = [[10,15,26], [17,24,39], [26,34,53], [35,45,66]];
let fgChecked = 0;
for (const hue of FG_HUES) {
  for (const tier of ['-strong', '', '-muted']) {
    const name = `--fg-${hue}${tier}`;
    const values = [...css.matchAll(new RegExp(`${name}:(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1].toLowerCase());
    if (values.length !== 3) { failures.push(`${name} must be declared in dark, light and island blocks, found ${values.length}`); continue; }
    const [dark, light, island] = values;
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

// Zero ban scan: variant-aware, dark: variants excluded.
const pale = /(?<![\w:-])(?:(?:hover|focus|focus-visible|group-hover|placeholder|disabled|sm|md|lg|xl):)*text-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|slate|gray|zinc|neutral|stone)-(?:50|100|200|300|400)\b|(?<![\w:-])(?:(?:hover|focus|focus-visible|group-hover|placeholder|disabled|sm|md|lg|xl):)*text-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand)-500\b|(?<![\w:-])placeholder-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|slate|gray|zinc|neutral|stone)-(?:50|100|200|300|400)\b|text-\$\{[^}]*\}-(?:50|100|200|300|400|500)\b/g;
let count = 0;
function scanPale(label, text) {
  const stripped = text.replace(/dark:(?:[a-z-]+:)*text-[a-z]+-(?:50|100|200|300|400|500)\b/g, '');
  const hits = stripped.match(pale) || [];
  if (hits.length) {
    count += hits.length;
    failures.push(`pale text ban: ${label} has ${hits.length} (${[...new Set(hits)].slice(0, 5).join(', ')}). Use text-fg-{hue}[-strong|-muted], a tone primitive, or declare a dark island with data-surface="inverse".`);
  }
  // Arbitrary pale hex text (text-[#fca5a5]) is pale text with the hue
  // spelled as hex; the fg token dark values are exactly those hexes.
  for (const m of stripped.matchAll(/(?<![\w:-])(?:(?:hover|focus|group-hover|placeholder|disabled):)*text-\[(#[0-9a-fA-F]{6})\]/g)) {
    const ratio = contrast(m[1], [255,255,255]);
    if (ratio < 4.5) {
      count += 1;
      failures.push(`pale text ban: ${label} has text-[${m[1]}] at ${ratio.toFixed(2)}:1 on white. Use the text-fg-* token whose dark value is that hex.`);
    }
  }
}
for (const [path, text] of corpusTexts) scanPale(path.slice(root.length), text);
for (const [path, value] of localeEmbedded) scanPale(`${path.slice(root.length)} embedded class`, value);

// Selector analysis shared by the pale-remap, dead-remap and coverage
// checks. A class selector matches only its exact class token (a
// dark:text-gray-400 element does not carry text-gray-400); an
// attribute substring selector matches any token containing it.
function classesIn(part) {
  const attrs = [...part.matchAll(/\[class\*="([^"]+)"\]/g)].map((m) => m[1]);
  const p = part
    .replace(/\[class\*="[^"]+"\]/g, '')
    .replace(/\[data-surface="inverse"\]/g, '')
    .replace(/html:not\(\.dark\)/g, '')
    .replace(/\[data-theme="light"\]/g, '');
  const cls = [...p.matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  return { cls, attrs };
}
function selectorLive(part) {
  const { cls, attrs } = classesIn(part);
  if (!cls.length && !attrs.length) return true; // generic: tokens, placeholder, disabled floor
  if (attrs.length && !cls.length) return [...tokens].some((t) => attrs.some((a) => t.includes(a)));
  if (part.includes(':has(')) return cls.every((c) => tokens.has(c));
  const outside = part.replace(/:(?:is|where)\([^()]*\)/g, '');
  return classesIn(outside).cls.every((c) => tokens.has(c));
}
function deadGroupAlternatives(part) {
  const dead = [];
  for (const m of part.matchAll(/:(?:is|where)\(([^()]*)\)/g)) {
    for (const alt of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const { cls, attrs } = classesIn(alt);
      if (!cls.length && !attrs.length) continue;
      const live = attrs.length && !cls.length
        ? [...tokens].some((t) => attrs.some((a) => t.includes(a)))
        : cls.every((c) => tokens.has(c));
      if (!live) dead.push(alt);
    }
  }
  return dead;
}

const ast = postcss.parse(css);
let remapSelectors = 0;
const lightRemapClasses = new Set();
const paleRemap = new RegExp(`(?<!dark)\\\\?:?(?:text|placeholder)-(?:${FG_HUES.join('|')})-(?:50|100|200|300|400)(?:\\\\/\\d+)?\\b|placeholder\\\\:text-(?:${FG_HUES.join('|')})-(?:50|100|200|300|400)\\b`);
ast.walkRules((rule) => {
  const isRemap = rule.selector.includes('html:not(.dark)') || rule.selector.includes('data-surface');
  for (const part of rule.selectors) {
    // Pale remap stays deleted, wherever the selector lives. The
    // dark\:text-* readable overrides are the allowed pairing.
    const withoutDarkVariant = part.replace(/\.dark\\:text-[a-z]+-\d+/g, '');
    if (paleRemap.test(withoutDarkVariant)) {
      failures.push(`pale text remap must stay deleted (Phase 5 slice A): ${part.trim().slice(0, 120)}`);
    }
    if (!isRemap) continue;
    remapSelectors += 1;
    if (!selectorLive(part)) {
      failures.push(`dead remap selector (Phase 5 slice B): ${part.trim().slice(0, 120)} names a class used nowhere in the client corpus. Delete the selector; a used dark surface needs a flip for its exact class (coverage gate).`);
    }
    for (const alt of deadGroupAlternatives(part)) {
      failures.push(`dead remap alternative (Phase 5 slice B): ${alt} in ${part.trim().slice(0, 100)} names a class used nowhere in the client corpus. Prune it.`);
    }
    if (part.includes('html:not(.dark)') && !part.includes('data-surface')) {
      for (const c of classesIn(part).cls) lightRemapClasses.add(c);
    }
  }
});

// Coverage: used dark surfaces must flip in light mode.
const darkSurface = new RegExp(`^(?:(?:hover|focus|group-hover|sm|md|lg|xl):)*(?:(?:bg|from|via|to)-(?:${FG_HUES.join('|')})-(?:800|900|950)(?:/\\d+)?|(?:from|via|to)-(?:${FG_HUES.join('|')})-700(?:/\\d+)?|bg-(?:slate|gray|zinc|neutral|stone)-700(?:/\\d+)?|bg-(?:slate|gray|zinc|neutral|stone)-600)$`);
let coveredSurfaces = 0;
for (const tok of tokens) {
  if (!darkSurface.test(tok)) continue;
  coveredSurfaces += 1;
  if (!lightRemapClasses.has(tok)) {
    failures.push(`dark surface ${tok} is used with no light flip selector. Use a semantic surface token, a dark: pairing, a declared dark island, or add a flip rule for the exact class.`);
  }
}

// Retained Phase 0 protections for the named remaining slices:
// gradient/alpha flips, island restores, saturated solid restores and
// the disabled floor stay until their surface families migrate.
for (const needle of ['[class*="bg-[radial-gradient"]', '[data-surface="inverse"] .bg-purple-950', '[data-surface="inverse"] .from-slate-900', '[data-surface="inverse"] ::placeholder', '.bg-brand-900', '.to-zinc-900', '.hover\\:bg-slate-800:hover', '.bg-purple-700.text-white', '[class*="bg-slate-950/"]']) {
  if (!css.includes(needle)) failures.push(`missing contrast rule ${needle}`);
}
for (const cls of ['.bg-slate-950\\/90', '.bg-slate-900\\/70', '.bg-gray-950\\/70', '.bg-neutral-900\\/60']) {
  if (!css.includes(`html:not(.dark) ${cls}`)) failures.push(`missing dark-surface remap ${cls}`);
}
if (css.includes('.bg-purple-800.text-white')) failures.push('saturated 800 must not force white text on flipped pale bg');
if (!css.includes('.bg-red-600.text-white.hover')) failures.push('missing saturated hover restore');
if (!css.includes('[data-surface="inverse"] .hover')) failures.push('missing island hover restore');
if (!css.includes('[data-surface="inverse"] .bg-brand-900')) failures.push('missing brand island restore');
if (!css.includes(':disabled { opacity: 0.85')) failures.push('missing disabled legibility floor');

// Alpha saturated bases (blue family) escape the solid white-text restore.
{
  const alphaSat = /bg-(?:blue|indigo|violet|purple)-(?:600|700)\/(?:80|85|90|95)\b[^"']*text-white/g;
  for (const [path, text] of corpusTexts) {
    if (!/\.(jsx|tsx)$/.test(path)) continue;
    if (alphaSat.test(text)) failures.push(`alpha saturated base with text-white in ${path.slice(root.length)}: use solid bg-*-600 so white-text restore applies`);
    alphaSat.lastIndex = 0;
  }
}
console.log(`contrast gate: pale text occurrences ${count} (zero ban), fg tiers checked ${fgChecked}, remap selectors ${remapSelectors} (all live), dark surfaces covered ${coveredSurfaces}`);
if (failures.length) {
  console.error(failures.slice(0, 40).map((f) => `FAIL ${f}`).join('\n'));
  if (failures.length > 40) console.error(`... and ${failures.length - 40} more`);
  process.exit(1);
}
console.log('contrast gate: pass');
