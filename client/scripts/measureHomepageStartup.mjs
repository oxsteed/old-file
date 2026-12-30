import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json')));
const visited = new Set(), files = new Set();
function visit(key) {
  if (visited.has(key)) return;
  visited.add(key);
  const entry = manifest[key];
  assert.ok(entry, `Homepage startup manifest entry missing: ${key}`);
  files.add(entry.file);
  for (const file of entry.css || []) files.add(file);
  for (const child of entry.imports || []) visit(child);
}
for (const key of [
  'index.html', 'src/pages/HomePage.jsx', 'src/components/HomepageLocaleGate.jsx',
  'src/i18n/homepageLocaleLoader.js', 'src/locales/generated/home-en.json',
]) visit(key);
// The English hero uses one regular/italic serif subset and body Inter.
for (const font of ['inter-10', 'instrument-serif-1', 'instrument-serif-3']) {
  const entry = Object.values(manifest).find(value => value.file.startsWith(`assets/${font}-`) && value.file.endsWith('.woff2'));
  assert.ok(entry, `Missing homepage font: ${font}`);
  files.add(entry.file);
}
let total = 0;
for (const file of files) {
  assert.ok(!/\/en-\d+-|\/credit-[\w-]+\.js$/.test(file), `Unrelated locale in static guest home graph: ${file}`);
  const raw = fs.readFileSync(path.join(dist, file));
  total += file.endsWith('.woff2') ? raw.length : gzipSync(raw).length;
}
const localeKey = 'src/locales/generated/home-en.json';
const localeGzip = gzipSync(fs.readFileSync(path.join(dist, manifest[localeKey].file))).length;
console.log(JSON.stringify({ criticalEnglishHomepageBytes: total, localeGzipBytes: localeGzip, assets: files.size }, null, 2));
assert.ok(localeGzip <= 45 * 1024, `Homepage English locale exceeded 45 KiB gzip: ${localeGzip}`);
assert.ok(total <= 450 * 1024, `Homepage critical assets exceeded 450 KiB: ${total}`);

// Auth-only compact startup shares the baseline entry but must not pull the
// complete English or Credit locale. Count the same raw font costs as home.
for (const [route, routeEntry, budget] of [
  ['login', 'src/pages/Login.jsx', 430 * 1024],
  ['join', 'src/pages/JoinPage.jsx', 450 * 1024],
]) {
  visited.clear(); files.clear();
  for (const key of ['index.html', routeEntry, 'src/components/HomepageLocaleGate.jsx',
    'src/i18n/homepageLocaleLoader.js', 'src/locales/generated/auth-en.json']) visit(key);
  for (const font of ['inter-10', 'instrument-serif-1', 'instrument-serif-3']) {
    const entry = Object.values(manifest).find(value => value.file.startsWith(`assets/${font}-`) && value.file.endsWith('.woff2'));
    files.add(entry.file);
  }
  let total = 0;
  for (const file of files) {
    assert.ok(!/\/en-\d+-|\/credit-[\w-]+\.js$/.test(file), `Unrelated locale in guest ${route}: ${file}`);
    const raw = fs.readFileSync(path.join(dist, file));
    total += file.endsWith('.woff2') ? raw.length : gzipSync(raw).length;
  }
  const locale = gzipSync(fs.readFileSync(path.join(dist, manifest['src/locales/generated/auth-en.json'].file))).length;
  console.log(JSON.stringify({ route, criticalBytes: total, localeGzipBytes: locale, assets: files.size }));
  assert.ok(locale <= 50 * 1024, `Auth English locale exceeded 50 KiB: ${locale}`);
  assert.ok(total <= budget, `Guest ${route} critical assets exceeded ${budget}: ${total}`);
}
