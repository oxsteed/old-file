// D-2393 brand-asset gate (logo/loading long-term program).
// The real OxSteed logo always: no Ox/O text-tile substitute may return on
// any surface (app, About, email, offline/trouble, prerender shell, PDFs),
// the favicon/PWA icon set stays complete at its declared sizes, unknown
// waits show the animated mark (never a generic spinner), and the PWA
// startup performance budget stays wired into CI. See
// docs/brand-asset-system.md.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const clientRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = join(clientRoot, '..');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

function pngSize(path) {
  const buf = readFileSync(path);
  assert.equal(buf.toString('ascii', 1, 4), 'PNG', `${path} is not a PNG`);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test('favicon and PWA icon set is complete at declared sizes', () => {
  const index = read('client/index.html');
  assert.match(index, /rel="icon" type="image\/svg\+xml" href="\/icons\/icon\.svg"/);
  assert.match(index, /rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png"/);
  const manifest = JSON.parse(read('client/public/manifest.json'));
  for (const icon of manifest.icons) {
    const file = join(clientRoot, 'public', icon.src);
    assert.ok(existsSync(file), `manifest icon missing: ${icon.src}`);
    if (icon.sizes !== 'any') {
      const [w, h] = icon.sizes.split('x').map(Number);
      assert.deepEqual(pngSize(file), [w, h], `${icon.src} size drifted from manifest`);
    }
  }
  assert.deepEqual(pngSize(join(clientRoot, 'public/icons/apple-touch-icon.png')), [180, 180]);
});

test('no Ox/O text-tile substitute anywhere user-visible', () => {
  const tile = />\s*(?:Ox|O)\s*</;
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const offenders = [];
  for (const file of walk(join(clientRoot, 'src'))) {
    if (!/\.(jsx|tsx|js|ts)$/.test(file)) continue;
    // The animated mark's letterforms are part of the real logo drawing.
    if (file.endsWith('OxsteedAnimatedLogo.jsx') || file.endsWith('OxSteedIcon.jsx')) continue;
    if (tile.test(readFileSync(file, 'utf8'))) offenders.push(file);
  }
  assert.deepEqual(offenders, [], `text-tile logo substitute returned: ${offenders.join(', ')}`);
  for (const p of ['server/utils/emailTemplate.js', 'client/public/offline.html', 'client/public/trouble.html']) {
    assert.doesNotMatch(read(p), />Ox</, `${p} regained the Ox text badge`);
  }
});

test('email, offline, trouble and prerender shell carry the real logo', () => {
  assert.match(read('server/utils/emailTemplate.js'), /absoluteUrl\('\/icons\/icon-512\.png'\)/);
  for (const p of ['client/public/offline.html', 'client/public/trouble.html']) {
    assert.match(read(p), /<img class="icon" src="\/icons\/icon-192\.png" alt="OxSteed"/, p);
  }
  assert.match(read('client/public/sw.js'), /'\/icons\/icon-192\.png'/, 'logo must be precached for offline pages');
  assert.match(read('server/middleware/prerenderHelperProfile.js'), /<img src="\/icons\/icon-192\.png"/);
  assert.match(read('client/src/pages/about.tsx'), /<OxSteedIcon className="about-visual-card__logo"/);
});

test('every server PDF header draws the shared brand asset', () => {
  assert.ok(existsSync(join(repoRoot, 'server/assets/brand/oxsteed-logo.png')));
  assert.deepEqual(pngSize(join(repoRoot, 'server/assets/brand/oxsteed-logo.png')), [192, 192]);
  for (const p of [
    'server/services/creditStatementPdf.js',
    'server/services/settlementStatementPdf.js',
    'server/services/deliveryReceiptPdf.js',
    'server/services/deliveryWeeklyReportPdf.js',
  ]) {
    assert.match(read(p), /require\('\.\.\/utils\/brandAssets'\)/, `${p} bypasses the brand asset system`);
  }
});

test('unknown waits show the animated logo, never a generic spinner', () => {
  const loading = read('client/src/components/PageLoadingState.jsx');
  assert.match(loading, /<OxsteedAnimatedLogo size=\{72\} variant="pulse" \/>/);
  assert.doesNotMatch(loading, /ox-loading-state__spinner|heart-monitor-still/);
  assert.doesNotMatch(read('client/src/components/PageLoadingState.css'), /__spinner|__still/);
  const index = read('client/index.html');
  assert.match(index, /id="oxsteed-splash"/);
  assert.match(index, /body:has\(#ssr-shell\) #oxsteed-splash/);
  assert.match(read('client/src/main.jsx'), /getElementById\('oxsteed-splash'\)\?\.remove\(\)/);
});

test('performance budget stays wired', () => {
  const budget = JSON.parse(read('client/scripts/pwa-startup-budget.json'));
  assert.ok(budget.maxInitialJavaScriptBytes > 0 && budget.maxInitialGzipBytes > 0);
  assert.match(read('.github/workflows/ci.yml'), /measurePwaStartup\.mjs/);
  assert.match(read('client/index.html'), /id="oxsteed-critical-shell"/);
});
