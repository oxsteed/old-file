// D-2393 brand-asset gate (logo/loading long-term program).
// The real OxSteed logo always: no Ox/O text-tile substitute may return on
// any surface (app, About, email, offline/trouble, prerender shell, PDFs),
// the favicon/PWA icon set stays complete at its declared sizes, unknown
// waits show the animated mark (never a generic spinner), and the PWA
// startup performance budget stays wired into CI. See
// docs/brand-asset-system.md.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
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
  // Locale verification can replace generated JSON atomically while the
  // smoke suite is running. Directory entries already identify directories;
  // never stat transient files that are not JavaScript/TypeScript brand surfaces.
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    return entry.isDirectory() ? walk(p) : /\.(jsx|tsx|js|ts)$/.test(entry.name) ? [p] : [];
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
  // D-3123: the tile scan covers every user-visible shell, not only
  // client/src: public HTML, server-rendered templates and prerender.
  const shellOffenders = [];
  for (const dir of ['client/public', 'server/utils', 'server/middleware', 'server/services']) {
    for (const file of walk(join(repoRoot, dir))) {
      if (!/\.(html|js)$/.test(file)) continue;
      if (tile.test(readFileSync(file, 'utf8'))) shellOffenders.push(file);
    }
  }
  assert.deepEqual(shellOffenders, [], `text-tile logo substitute in a shell: ${shellOffenders.join(', ')}`);
});

test('email, offline, trouble and prerender shell carry the real logo', () => {
  assert.match(read('server/utils/emailTemplate.js'), /absoluteUrl\('\/icons\/icon-512\.png'\)/);
  for (const p of ['client/public/offline.html', 'client/public/trouble.html']) {
    assert.match(read(p), /<img class="icon" src="\/icons\/icon-192\.png" alt="OxSteed"/, p);
  }
  assert.match(read('client/public/sw.js'), /'\/icons\/icon-192\.png'/, 'logo must be precached for offline pages');
  assert.match(read('server/middleware/prerenderHelperProfile.js'), /<img src="\/icons\/icon-192\.png"/);
  assert.match(read('client/src/pages/about.tsx'), /<OxsteedAnimatedLogo size=\{40\} variant="full" \/>/);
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

test('full-variant brand moment lives once, on About (D-2727)', () => {
  assert.match(read('client/src/pages/about.tsx'), /<OxsteedAnimatedLogo size=\{40\} variant="full" \/>/);
  // Locale verification can replace generated JSON atomically while the
  // smoke suite is running. Directory entries already identify directories;
  // never stat transient files that are not JSX/TSX brand surfaces.
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    return entry.isDirectory() ? walk(p) : /\.(jsx|tsx)$/.test(entry.name) ? [p] : [];
  });
  const fullUses = walk(join(clientRoot, 'src'))
    .filter((file) => /\.(jsx|tsx)$/.test(file))
    .filter((file) => /variant="full"/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(
    fullUses.map((file) => file.slice(file.indexOf('src/'))),
    ['src/pages/about.tsx'],
    'full variant is one brand moment, not a loading state',
  );
});

test('known-layout waits use shared skeletons, guards use the logo (D-2726)', () => {
  const skeleton = read('client/src/components/ui/Skeleton.jsx');
  for (const name of ['SkeletonBlock', 'SkeletonText', 'SkeletonCard', 'SkeletonList', 'SkeletonTable']) {
    assert.match(skeleton, new RegExp(`export function ${name}`), `missing ${name}`);
  }
  assert.match(skeleton, /ox-skeleton/, 'skeletons use the token shimmer');
  assert.match(read('client/src/index.css'), /prefers-reduced-motion: reduce\) \{\n  \.ox-skeleton \{ animation: none; \}/);
  // Migrated surfaces never regain a page-level generic spinner.
  for (const p of [
    'client/src/App.jsx',
    'client/src/components/ProtectedRoute.jsx',
    'client/src/components/DeviceOrStaffRoute.jsx',
    'client/src/components/LogisticsOperatorGuard.jsx',
    'client/src/admin/AdminApp.jsx',
    'client/src/admin/lib/GrantGuard.jsx',
    'client/src/pages/BusinessOwnerDashboard.jsx',
    'client/src/pages/BusinessRoleDashboardBase.jsx',
  ]) {
    assert.doesNotMatch(read(p), /animate-spin[^"]*rounded-full|rounded-full[^"]*animate-spin/, `${p} regained a page spinner`);
  }
  for (const p of [
    'client/src/components/ProtectedRoute.jsx',
    'client/src/components/DeviceOrStaffRoute.jsx',
    'client/src/components/LogisticsOperatorGuard.jsx',
  ]) {
    assert.match(read(p), /<PageLoadingState \/>/, `${p} unknown wait must show the animated logo`);
  }
  for (const p of [
    'client/src/admin/AdminApp.jsx',
    'client/src/admin/lib/GrantGuard.jsx',
    'client/src/pages/ActivityPage.jsx',
    'client/src/pages/BusinessOwnerDashboard.jsx',
    'client/src/pages/BusinessRoleDashboardBase.jsx',
  ]) {
    assert.match(read(p), /Skeleton(List|Table)/, `${p} known-layout wait must show a skeleton`);
  }
});

test('prerender documents stream instead of buffering (D-2725)', () => {
  const middleware = read('server/middleware/prerenderHelperProfile.js');
  assert.match(middleware, /streamPrerenderHtml\(res, html\)/);
  assert.doesNotMatch(middleware, /res\.send\(html\)/, 'buffered prerender send returned');
  assert.match(read('server/utils/prerenderStream.js'), /X-Accel-Buffering/);
});
