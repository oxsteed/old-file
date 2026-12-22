// Contrast gate (contrast-design-system-spec.md sections 4, 7 and 9;
// Phase 3 migration D-2620..D-2625).
// 1. Verifies the legacy light remap in src/index.css still covers every
//    pale hue/level (Phase 5 deletes it in slices; until then it protects
//    text-white, background flips and dark: pairs), and that declared
//    dark islands restore the original pale values.
// 2. Foreground tokens: every --fg-{hue}[-strong|-muted] tier passes
//    4.5:1 on its declared surfaces in light and dark, the island block
//    resolves to the dark values, and tailwind.config.js exposes every
//    tier as a text-fg-* utility.
// 3. Zero ban (ratchet baseline deleted at zero in Phase 3): no pale
//    text class (50-400 any hue, 500 chromatic), no legacy
//    placeholder-{hue}-{50-400}, and no dynamically constructed pale
//    class in component code. dark: variants are the correct pairing
//    and stay allowed. Fix: text-fg-{hue}[-strong|-muted], a tone
//    primitive (Chip/Badge/StatusPill/Alert), or data-surface="inverse"
//    for a declared dark island.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const css = readFileSync(join(root, 'src/index.css'), 'utf8');
const tailwindConfig = readFileSync(join(root, 'tailwind.config.js'), 'utf8');

const HUES = ['red','orange','amber','yellow','lime','green','emerald','teal','cyan','sky','blue','indigo','violet','purple','fuchsia','pink','rose','brand'];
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

// Every hue must have a grouped remap rule whose color passes on white.
for (const hue of HUES) {
  const needle = `html:not(.dark) .text-${hue}-100`;
  const at = css.indexOf(needle);
  if (at < 0) { failures.push(`missing light remap for text-${hue}-100..400`); continue; }
  const decl = css.slice(at, css.indexOf('}', at)).match(/color: (#[0-9a-f]{6})/i);
  if (!decl) { failures.push(`no color in remap for ${hue}`); continue; }
  const islandAt = css.indexOf(`[data-surface="inverse"] .text-${hue}-200`);
  if (islandAt >= 0 && at > islandAt) failures.push(`${hue} light remap appears after island restore`);
  const ratio = Math.min(contrast(decl[1], [255,255,255]), contrast(decl[1], [254,243,199]));
  if (ratio < 4.5) failures.push(`${hue} remap ${decl[1]} is ${ratio.toFixed(2)}:1 on white, below 4.5:1`);
  for (const lvl of [200,300,400]) {
    if (!css.includes(`.text-${hue}-${lvl}`)) failures.push(`missing text-${hue}-${lvl} remap`);
  }
  if (!css.includes(`[data-surface="inverse"] .text-${hue}-200`)) {
    failures.push(`missing dark-island restore for text-${hue}-200`);
  }
}
for (const needle of ['[class*="bg-[radial-gradient"]', '[data-surface="inverse"] .bg-purple-950', '[data-surface="inverse"] .from-slate-900', '[data-surface="inverse"] ::placeholder', '.text-violet-50', '.bg-brand-900', '.to-zinc-900', '.hover\\:bg-slate-800:hover', '.bg-purple-700.text-white', '[class*="bg-slate-950/"]']) {
  if (!css.includes(needle)) failures.push(`missing contrast rule ${needle}`);
}
// Dark alpha surfaces flip light; disabled floor present.
for (const cls of ['.bg-slate-950\\/90', '.bg-slate-900\\/70', '.bg-gray-950\\/70', '.bg-neutral-900\\/60']) {
  if (!css.includes(`html:not(.dark) ${cls}`)) failures.push(`missing dark-surface remap ${cls}`);
}
if (css.includes('.bg-purple-800.text-white')) failures.push('saturated 800 must not force white text on flipped pale bg');
if (!css.includes('.bg-red-600.text-white.hover')) failures.push('missing saturated hover restore');
if (!css.includes('[data-surface="inverse"] .hover')) failures.push('missing island hover restore');
if (!css.includes('.via-slate-900\\/50')) failures.push('missing via-slate alpha flip');
if (!css.includes('[data-surface="inverse"] .bg-brand-900')) failures.push('missing brand island restore');
if (!css.includes(':disabled { opacity: 0.85')) failures.push('missing disabled legibility floor');

// Foreground token verification (D-2620/D-2621). Declaration order in
// index.css: dark :root, light html:not(.dark), island override.
const FG_HUES = [...HUES, 'slate', 'gray', 'zinc', 'neutral', 'stone'];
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

// Zero ban scan: variant-aware, dark: variants excluded, CSS included.
const pale = /(?<![\w:-])(?:(?:hover|focus|focus-visible|group-hover|placeholder|disabled|sm|md|lg|xl):)*text-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|slate|gray|zinc|neutral|stone)-(?:50|100|200|300|400)\b|(?<![\w:-])(?:(?:hover|focus|focus-visible|group-hover|placeholder|disabled|sm|md|lg|xl):)*text-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand)-500\b|(?<![\w:-])placeholder-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|slate|gray|zinc|neutral|stone)-(?:50|100|200|300|400)\b|text-\$\{[^}]*\}-(?:50|100|200|300|400|500)\b/g;
let count = 0; const perFile = {};
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { walk(path); continue; }
    if (!/\.(jsx|tsx|js|ts|css)$/.test(name)) continue;
    const rel = path.slice(root.length);
    if (rel === 'src/index.css') continue; // remap definitions themselves
    const text = readFileSync(path, 'utf8').replace(/dark:(?:[a-z-]+:)*text-[a-z]+-(?:50|100|200|300|400|500)\b/g, '');
    const hits = text.match(pale) || [];
    if (hits.length) { count += hits.length; perFile[rel] = hits; }
  }
}
walk(join(root, 'src'));
for (const [file, hits] of Object.entries(perFile)) {
  failures.push(`pale text ban: ${file} has ${hits.length} (${[...new Set(hits)].slice(0, 5).join(', ')}). Use text-fg-{hue}[-strong|-muted], a tone primitive, or declare a dark island with data-surface="inverse".`);
}
// Alpha saturated bases (blue family) escape the solid white-text restore.
{
  const alphaSat = /bg-(?:blue|indigo|violet|purple)-(?:600|700)\/(?:80|85|90|95)\b[^"']*text-white/g;
  const walkAlpha = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walkAlpha(path); continue; }
      if (!/\.(jsx|tsx)$/.test(name)) continue;
      if (alphaSat.test(readFileSync(path, 'utf8'))) failures.push(`alpha saturated base with text-white in ${path.slice(root.length)}: use solid bg-*-600 so white-text restore applies`);
      alphaSat.lastIndex = 0;
    }
  };
  walkAlpha(join(root, 'src'));
}
console.log(`contrast gate: pale text occurrences ${count} (zero ban), fg tiers checked ${fgChecked}, hues checked ${HUES.length}`);
if (failures.length) {
  console.error(failures.map((f) => `FAIL ${f}`).join('\n'));
  process.exit(1);
}
console.log('contrast gate: pass');
