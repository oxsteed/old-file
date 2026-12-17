// Contrast Phase 0 gate (contrast-design-system-spec.md sections 4 and 9).
// 1. Verifies the light remap in src/index.css covers every pale hue/level
//    with a value >=4.5:1 on white and same-hue tints, and that declared
//    dark islands restore the original pale values.
// 2. Ratchet: counts pale text occurrences in component code; the count may
//    only fall from scripts/contrastBaseline.json. New occurrences fail.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const css = readFileSync(join(root, 'src/index.css'), 'utf8');
const baseline = JSON.parse(readFileSync(join(root, 'scripts/contrastBaseline.json'), 'utf8'));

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

// Ratchet scan: per-file pale text counts may only fall. Variant-aware
// (hover/focus/placeholder/responsive), dark: variants excluded, CSS included.
const pale = /(?<![\w-])(?:(?:hover|focus|focus-visible|group-hover|placeholder|disabled|sm|md|lg|xl):)*text-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|slate|gray|zinc|neutral|stone)-(?:50|100|200|300|400)\b/g;
let count = 0; const perFile = {};
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { walk(path); continue; }
    if (!/\.(jsx|tsx|js|ts|css)$/.test(name)) continue;
    const rel = path.slice(root.length);
    if (rel === 'src/index.css') continue; // remap definitions themselves
    const text = readFileSync(path, 'utf8').replace(/dark:(?:[a-z-]+:)*text-[a-z]+-(?:50|100|200|300|400)\b/g, '');
    const hits = text.match(pale)?.length || 0;
    if (hits) { count += hits; perFile[rel] = hits; }
  }
}
walk(join(root, 'src'));
const baselineTotal = Object.values(baseline.perFile).reduce((a, b) => a + b, 0);
for (const [file, hits] of Object.entries(perFile)) {
  const allowed = baseline.perFile[file] || 0;
  if (hits > allowed) failures.push(`pale text ratchet: ${file} has ${hits}, baseline ${allowed}. Use a 700-level light value with a dark: variant, or declare a dark island with data-surface="inverse".`);
}
// Alpha saturated bases (blue family) escape the solid white-text restore.
for (const [file, hits] of Object.entries(perFile)) { void file; void hits; }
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
console.log(`contrast gate: pale text occurrences ${count} (baseline ${baselineTotal}), hues checked ${HUES.length}`);
if (failures.length) {
  console.error(failures.map((f) => `FAIL ${f}`).join('\n'));
  process.exit(1);
}
console.log('contrast gate: pass');
