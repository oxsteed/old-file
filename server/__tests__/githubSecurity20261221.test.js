'use strict';
/** GitHub Security checkpoint: patched glob, workflow permissions. */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('server lockfile resolves only patched glob', () => {
  const lock = JSON.parse(read('server/package-lock.json'));
  const versions = Object.entries(lock.packages)
    .filter(([k]) => k.endsWith('node_modules/glob'))
    .map(([, v]) => v.version);
  expect(versions.length).toBeGreaterThan(0);
  for (const v of versions) expect(v).toBe('14.0.7');
  const pkg = JSON.parse(read('server/package.json'));
  expect(pkg.overrides.glob).toBe('14.0.7');
});

test('every workflow declares least-privilege top-level permissions', () => {
  const dir = path.join(root, '.github/workflows');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.yml'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(text).not.toContain('write-all');
    const head = text.split(/^jobs:/m)[0];
    expect(head).toMatch(/^permissions:/m);
    expect(head).toMatch(/contents: read/);
  }
});
