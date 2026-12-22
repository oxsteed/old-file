// Shell one-home + RTL/contrast baseline gate.
//
// Root system: the admin shell (AdminLayout) and the restaurant
// operator shell (RestaurantOperatorShell + TenantIdentity) are the
// long-term homes for shell controls. Every shell control (theme,
// search, live-support, sign-out, language) exists exactly once in
// the DOM at every viewport, layout uses logical properties so RTL
// mirrors without overrides, and shell text meets WCAG AA contrast
// in light and dark. This gate fails if a duplicate control, a
// physical-direction class/property, or a sub-AA shell color returns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const count = (text, needle) => text.split(needle).length - 1;

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const f = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb.map(f);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(fg, bg) {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function readable(fg, bg, label, floor = 4.5) {
  const ratio = contrast(fg, bg);
  assert.ok(ratio >= floor, `${label}: ${ratio.toFixed(2)}:1 is below ${floor}:1`);
}

const layout = read('src/admin/layouts/AdminLayout.jsx');

test('admin shell: one sidebar, one header, one home per control', () => {
  assert.equal(count(layout, '<aside'), 1, 'exactly one sidebar instance');
  assert.equal(count(layout, '{renderSidebar()}'), 1, 'sidebar rendered once');
  assert.equal(count(layout, '<header'), 1, 'exactly one header');
  assert.equal(count(layout, 'onClick={toggleTheme}'), 1, 'one theme toggle');
  assert.equal(count(layout, 'onSubmit={handleSearchSubmit}'), 1, 'one search form');
  assert.equal(count(layout, 'setSupportAvailability(!supportAvailable)'), 1, 'one live-support control');
  assert.equal(count(layout, 'onClick={handleLogout}'), 1, 'one sign-out control');
  assert.equal(count(layout, 'onClick={openCommandPalette}'), 1, 'palette hint defined once, used once');
  // No duplicated element ids from a second sidebar copy.
  const ids = [...layout.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids}`);
  // The drawer is inert only below lg; the desktop rail stays usable.
  assert.match(layout, /inert=\{!isDesktop && !sidebarOpen/);
  assert.match(layout, /aria-controls="admin-sidebar"/);
});

test('admin shell: logical properties only, RTL mirrors without overrides', () => {
  assert.doesNotMatch(layout, /\b(?:ml|mr|pl|pr)-/);
  assert.doesNotMatch(layout, /\btext-(?:left|right)\b/);
  assert.doesNotMatch(layout, /\b(?:left|right)-\d/);
  assert.doesNotMatch(layout, /\bborder-[lr]\b/);
  assert.match(layout, /start-0/);
  assert.match(layout, /border-e\b/);
  assert.match(layout, /rtl:translate-x-full/, 'closed drawer exits toward inline start in RTL');
  assert.match(layout, /rtl:-translate-x-4/, 'simple-mode switch knob mirrors in RTL');
});

test('admin shell: text contrast meets AA in light and dark', () => {
  // Tailwind palette values for the classes the shell actually uses.
  readable('#ffffff', '#c2410c', 'active nav white/orange-700');
  readable('#ffffff', '#9a3412', 'active nav hover white/orange-800');
  readable('#374151', '#ffffff', 'inactive nav gray-700/white');
  readable('#d1d5db', '#111827', 'inactive nav dark gray-300/gray-900');
  readable('#4b5563', '#ffffff', 'muted gray-600/white');
  readable('#9ca3af', '#111827', 'muted dark gray-400/gray-900');
  readable('#c2410c', '#ffffff', 'super role orange-700/white');
  readable('#fdba74', '#111827', 'super role dark orange-300/gray-900');
  readable('#166534', '#f0fdf4', 'live support green-800/green-50');
  readable('#86efac', '#111827', 'live support dark green-300/gray-900');
  readable('#b91c1c', '#ffffff', 'sign out red-700/white');
  readable('#fca5a5', '#111827', 'sign out dark red-300/gray-900');
  // The sub-AA classes this baseline deleted must not return bare
  // (a dark: variant is fine; the light value is what failed).
  assert.doesNotMatch(layout, /bg-orange-500 text-white/);
  assert.doesNotMatch(layout, /(?<!dark:)text-(?:red|green|orange)-(?:300|400)\b/);
  assert.doesNotMatch(layout, /(?<!dark:)text-gray-500\b/);
});

test('admin shell copy exists in all five locales', () => {
  const keys = ['sidebarLabel', 'searchDesktop', 'searchMobile', 'lightMode', 'darkMode', 'liveSupport', 'signOut', 'openCommandPalette'];
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const locale = JSON.parse(read(`src/locales/${lang}.json`));
    for (const key of keys) {
      assert.equal(typeof locale.adminNav[key], 'string', `${lang}.adminNav.${key}`);
      assert.ok(locale.adminNav[key].length > 0, `${lang}.adminNav.${key} empty`);
    }
  }
});

const operatorCss = read('src/pages/food/RestaurantOperatorShell.css');
const tenantCss = read('src/components/TenantIdentity.css');

test('operator shell: logical properties only, no RTL override rules', () => {
  for (const [name, css] of [['RestaurantOperatorShell.css', operatorCss], ['TenantIdentity.css', tenantCss]]) {
    assert.doesNotMatch(css, /(?:^|[^-a-z])(?:left|right|margin-left|margin-right|padding-left|padding-right|border-left|border-right)\s*:/m, name);
    assert.doesNotMatch(css, /\[dir='rtl'\]/, `${name} needs no RTL override`);
    assert.doesNotMatch(css, /text-align:\s*(?:left|right)/, name);
  }
  assert.match(operatorCss, /border-inline-start: 3px solid var\(--ros-rail-accent\)/);
  assert.match(operatorCss, /inset-inline: 0/, 'mobile tab bar spans inline axis');
});

test('operator rail baseline tokens meet AA on the rail gradient', () => {
  const token = (name) => {
    const match = operatorCss.match(new RegExp(`--ros-rail-${name}:\\s*(#[0-9a-f]{6})`, 'i'));
    assert.ok(match, `--ros-rail-${name} token missing`);
    return match[1];
  };
  // The gradient bottom is the lightest rail background, so it is
  // the worst case for every rail foreground.
  const bg = token('bg-bottom');
  readable(token('ink'), bg, 'rail ink');
  readable(token('text'), bg, 'rail text');
  readable(token('muted'), bg, 'rail muted');
  readable(token('faint'), bg, 'rail faint (place, powered-by)');
  readable(token('ink'), token('field'), 'rail field text');
  readable(token('focus'), bg, 'rail focus ring', 3);
  readable(token('accent'), bg, 'rail active indicator', 3);
  // Rail colors resolve through the tokens, not scattered hex values.
  const afterTokens = operatorCss.split('--ros-rail-focus: #6ea8ff;')[1];
  assert.doesNotMatch(afterTokens, /#(?:0d1522|16233a|2a3a50|111c2e|aebfd6|c3d2e6|eef2f8|6ea8ff)\b/i);
  // Every rail control keeps a visible focus ring, preference
  // triggers (language/theme) included: one home, visible, working.
  assert.match(operatorCss, /\.ros-preference-controls button:focus-visible/);
  assert.match(operatorCss, /\.ros-tab:focus-visible/);
});

test('tenant identity muted text keeps a contrast floor', () => {
  assert.doesNotMatch(tenantCss, /opacity:/, 'muted identity text must not rely on opacity');
  // Scope to the muted text rules; the initial-mark tile legitimately
  // uses low-percentage color-mix for its background and border.
  const mutedRules = ['.ti-workspace', '.ti-powered-by'].map((selector) => {
    const at = tenantCss.indexOf(`${selector} {`);
    assert.ok(at >= 0, `${selector} rule missing`);
    return tenantCss.slice(at, tenantCss.indexOf('}', at));
  });
  const mixes = mutedRules.flatMap((rule) => [...rule.matchAll(/color-mix\(in srgb, currentColor (\d+)%, transparent\)/g)]
    .map((m) => Number(m[1])));
  assert.ok(mixes.length >= 2, 'workspace label and powered-by use color-mix');
  for (const pct of mixes) assert.ok(pct >= 80, `color-mix ${pct}% is below the 80% floor`);
});
