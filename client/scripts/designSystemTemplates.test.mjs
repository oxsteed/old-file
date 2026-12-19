// Design system / templates regression gate.
// Long-term system: semantic tone tokens + shared primitives; all 42
// profile templates compose shared pieces; page honesty lives in the
// shared layer (empty hides, no invented copy/prices/stats).
// Deletes guarded here: invented presentation shell, sample-offering
// feature stack, hardcoded dollar prices, zero-stat filler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const css = read('src/index.css');
const primitives = read('src/components/ui/primitives.jsx');
const shared = read('src/components/profileTemplates/shared.jsx');
const index = read('src/components/profileTemplates/index.jsx');

const TONES = ['neutral', 'primary', 'success', 'warning', 'error', 'info'];
function rgb(hex) { return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); }
function luminance([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(fg, bg) {
  const a = luminance(rgb(fg)); const b = luminance(rgb(bg));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('tone token pairs pass 4.5:1 in dark and light', () => {
  // Dark tokens are the first declaration, light the second.
  for (const tone of TONES) {
    const fgs = [...css.matchAll(new RegExp(`--tone-${tone}-fg:\\s*(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
    const bgs = [...css.matchAll(new RegExp(`--tone-${tone}-bg:\\s*(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
    assert.equal(fgs.length, 2, `${tone} fg must exist in both themes`);
    assert.equal(bgs.length, 2, `${tone} bg must exist in both themes`);
    for (let i = 0; i < 2; i += 1) {
      assert.ok(contrast(fgs[i], bgs[i]) >= 4.5, `${tone} theme ${i} ${fgs[i]} on ${bgs[i]} below 4.5:1`);
    }
    assert.ok(css.includes(`.ox-tone-${tone}`), `missing .ox-tone-${tone}`);
  }
});

test('primitives export the shared tone/section set, RTL-safe', () => {
  for (const name of ['Button', 'IconButton', 'Card', 'PageHeader', 'StatTile', 'Chip', 'Badge', 'StatusPill', 'Alert', 'Section', 'EmptyState']) {
    assert.ok(primitives.includes(`export function ${name}`), `missing primitive ${name}`);
  }
  const block = css.slice(css.indexOf('.ox-tone-neutral'), css.indexOf('.ox-section {'));
  assert.ok(!/(margin|padding|border)-(left|right)\s*:/.test(block), 'primitive CSS must use logical properties for RTL');
  assert.ok(block.includes('padding-inline'), 'primitive CSS must use logical padding');
  assert.ok(block.includes('min-height:44px'), 'interactive chips keep a 44px touch target');
  assert.ok(primitives.includes('if (children == null'), 'Section must hide when empty (honesty)');
});

test('all 42 templates compose shared pieces and stay free', () => {
  const entries = [...index.matchAll(/is_free: true/g)];
  assert.equal(entries.length, 42, 'registry must hold 42 free templates');
  const dir = join(root, 'src/components/profileTemplates/templates');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.jsx'))) {
    assert.ok(readFileSync(join(dir, file), 'utf8').includes("from '../shared.jsx'"), `${file} must compose shared pieces`);
  }
  assert.ok(shared.includes("from '../ui/primitives.jsx'"), 'shared template pieces must compose primitives');
  for (const name of ['Badge', 'Chip', 'StatusPill']) {
    assert.ok(shared.includes(`<${name}`), `shared.jsx must render ${name}`);
  }
});

test('invented presentation layers stay deleted', () => {
  for (const gone of ['CATEGORY_PRESENTATIONS', 'TEMPLATE_PRESENTATION_OVERRIDES', 'TemplatePresentationShell', 'TemplateFeatureStack', 'sampleOfferings', 'getTemplatePresentationMeta']) {
    assert.ok(!index.includes(gone), `${gone} must not return to the renderer`);
  }
  assert.ok(!existsSync(join(root, 'src/components/profileTemplates/TemplateFeatureStack.jsx')));
  assert.ok(!existsSync(join(root, 'src/components/profileTemplates/templateFeaturePacks.js')));
});

test('shared honesty: no invented price, rating, or zero stats', () => {
  assert.ok(!shared.includes('$${'), 'no hardcoded dollar price in shared template pieces');
  assert.ok(shared.includes('formatTemplatePrice'), 'prices go through the currency-aware formatter');
  assert.ok(shared.includes('if (!Number(rating)) return null'), 'no rating renders no stars');
  assert.ok(shared.includes('].filter(Boolean)'), 'zero stats are omitted, not shown as facts');
  assert.ok(!shared.includes('borderLeftColor'), 'logical border only (RTL)');
});

test('profileTemplates strings exist in all five locales', () => {
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${locale}.json`));
    for (const key of ['popular', 'rating', 'reviews', 'jobsDone', 'verified', 'ratingStars']) {
      assert.ok(catalog.profileTemplates?.[key], `${locale} missing profileTemplates.${key}`);
    }
  }
});

test('template accent pairs pass 4.5:1 in dark and light', () => {
  for (const accent of ['violet', 'indigo']) {
    const fgs = [...css.matchAll(new RegExp(`--accent-${accent}-fg:\\s*(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
    const bgs = [...css.matchAll(new RegExp(`--accent-${accent}-bg:\\s*(#[0-9a-f]{6})`, 'gi'))].map((m) => m[1]);
    assert.equal(fgs.length, 2, `${accent} fg must exist in both themes`);
    assert.equal(bgs.length, 2, `${accent} bg must exist in both themes`);
    for (let i = 0; i < 2; i += 1) {
      assert.ok(contrast(fgs[i], bgs[i]) >= 4.5, `${accent} theme ${i} below 4.5:1`);
    }
    assert.ok(css.includes(`.ox-tone-${accent}`), `missing .ox-tone-${accent}`);
    assert.ok(primitives.includes(`'${accent}'`), `primitives must accept ${accent} tone`);
  }
  for (const cls of ['ox-template-page', 'ox-template-hero', 'ox-template-tone-card', 'ox-template-eyebrow', 'ox-template-avatar', 'ox-template-link']) {
    assert.ok(css.includes(`.${cls}`), `missing .${cls}`);
  }
});

// Ratchet: a migrated family stays migrated. CareTemplates is the
// first; add each family here as its checkpoint lands.
const MIGRATED_FAMILIES = ['CareTemplates.jsx'];
test('migrated template families carry no hex, inline style, palette class, or invented copy', () => {
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(shared), 'shared template pieces must use token vars, not hex');
  for (const file of MIGRATED_FAMILIES) {
    const src = read(`src/components/profileTemplates/templates/${file}`);
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(src), `${file}: hex color regressed`);
    assert.ok(!/rgba?\(/.test(src), `${file}: rgb/rgba regressed`);
    assert.ok(!/style\s*=\s*\{/.test(src), `${file}: inline style regressed`);
    assert.ok(!/\b(?:bg|text|border)-(?:purple|green|indigo|amber|yellow|orange|slate|zinc|gray|white|black)\b/.test(src),
      `${file}: pale-hue Tailwind class regressed`);
    assert.ok(!src.includes('$${') && !/\$\{s\.price/.test(src), `${file}: hardcoded dollar price regressed`);
    for (const invented of ['Background Checked', 'CPR Certified', 'First Aid', 'Mandated Reporter',
      'Mornings (7am', 'Up-to-date vaccinations', 'Online via Zoom', "?? '5.0'"]) {
      assert.ok(!src.includes(invented), `${file}: invented claim "${invented}" regressed`);
    }
    assert.ok(src.includes('ox-template-page') && src.includes('ox-template-hero'), `${file} must compose template surfaces`);
    assert.ok(src.includes('useTranslation'), `${file} must localize its copy`);
  }
});

test('every profileTemplates key used by migrated families exists in five locales, none unused', () => {
  const resolve = (catalog, dotted) => dotted.split('.').reduce((node, part) => node?.[part], catalog);
  const catalogs = Object.fromEntries(['en', 'es', 'fr', 'ht', 'ar']
    .map((locale) => [locale, JSON.parse(read(`src/locales/${locale}.json`))]));
  const dir = join(root, 'src/components/profileTemplates/templates');
  const corpus = [shared, index, ...readdirSync(dir).filter((f) => f.endsWith('.jsx'))
    .map((f) => readFileSync(join(dir, f), 'utf8'))].join('\n');
  for (const file of MIGRATED_FAMILIES) {
    const src = read(`src/components/profileTemplates/templates/${file}`);
    const keys = [...src.matchAll(/t\('(profileTemplates\.[^']+)'\)/g)].map((m) => m[1]);
    assert.ok(keys.length >= 40, `${file} should localize its section heads and taxonomy`);
    for (const key of keys) {
      for (const [locale, catalog] of Object.entries(catalogs)) {
        assert.ok(resolve(catalog, key), `${locale} missing ${key}`);
      }
    }
  }
  // Unused-locale cleanup guard: every leaf in the namespace is
  // referenced by a template or the shared layer, so dead keys
  // cannot accumulate silently.
  const leaves = [];
  const walk = (node, prefix) => {
    for (const [k, v] of Object.entries(node)) {
      if (v && typeof v === 'object') walk(v, `${prefix}.${k}`);
      else leaves.push(`${prefix}.${k}`);
    }
  };
  walk(catalogs.en.profileTemplates, 'profileTemplates');
  for (const leaf of leaves) {
    assert.ok(corpus.includes(`'${leaf}'`), `unused locale key ${leaf} (delete it or reference it)`);
  }
});
