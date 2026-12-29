import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
const banner=fs.readFileSync(new URL('../src/components/PracticeBanner.jsx',import.meta.url),'utf8');
test('private practice banner and stylesheet are not eager startup dependencies',()=>{
  assert.doesNotMatch(app,/import\s+PracticeBanner\s+from/);
  assert.doesNotMatch(app,/import\s+['"][^'"]*practice\.css/);
  assert.match(app,/const PracticeBanner = lazyWithRetry\(\(\) => import\('\.\/components\/PracticeBanner'\)\)/);
  assert.match(banner,/import '\.\.\/styles\/practice\.css'/);
  assert.match(app,/<PracticeBannerGate\s*\/>/);
});
test('banner chunk is gated by explicit server mode and current-world API remains authoritative',()=>{
  const gate=app.split('function PracticeBannerGate() {')[1]?.split('function LaunchScopeRouteGate')[0];
  assert.ok(gate);
  assert.match(gate,/api\.get\('\/practice\/status'\)/);
  assert.match(gate,/typeof data\?\.practiceMode === 'boolean'/);
  assert.match(gate,/if \(mode\?\.practiceMode !== true\) return null;\s*return <Suspense fallback=\{null\}><PracticeBanner/);
  assert.match(gate,/if \(mode !== null\) return undefined/);
  assert.match(gate,/\[pathname, mode\]/); // retry only unconfirmed status on navigation
  assert.doesNotMatch(gate,/localStorage|sessionStorage|document\.cookie|\/practice\/current/);
  assert.match(banner,/api\.get\('\/practice\/current'\)/);
  assert.match(banner,/if \(live && data\?\.success\) setSession/);
  assert.match(banner,/\[location\.pathname, returnUrl\]/);
  assert.match(banner,/if \(!session\) return null/);
  assert.match(banner,/api\.post\('\/practice\/reset'\)/);
});
