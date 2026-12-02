// CI shards the *.browser-check.cjs files across parallel jobs. Every file
// must run in exactly one shard, whatever the measured durations say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { listBrowserChecks, loadDurations, assignShards } = require('./ci-browser-shard.cjs');
const here = path.dirname(fileURLToPath(import.meta.url));
const ci = fs.readFileSync(path.resolve(here, '../../.github/workflows/ci.yml'), 'utf8');
const TOTAL = Number(/ci-browser-shard\.cjs \$\{\{ matrix\.shard \}\} (\d+)/.exec(ci)?.[1]);

test('the workflow shards the browser checks with a fixed total that matches its matrix', () => {
  assert.ok(TOTAL >= 2, 'ci.yml must call ci-browser-shard.cjs with a shard total');
  const matrix = /client-browser-regression:[\s\S]*?shard:\s*\[([^\]]*)\]/.exec(ci)?.[1];
  assert.deepEqual(matrix?.split(',').map((n) => Number(n.trim())), Array.from({ length: TOTAL }, (_, i) => i + 1));
});

test('every browser check lands in exactly one shard', () => {
  const files = listBrowserChecks();
  assert.ok(files.length > 50, 'browser checks discovered');
  const plan = assignShards(files, loadDurations(), TOTAL);
  const seen = plan.flatMap((s) => s.files);
  assert.deepEqual([...seen].sort(), [...files].sort());
  assert.equal(new Set(seen).size, seen.length);
  assert.ok(plan.every((s) => s.files.length > 0));
});

test('a check with no recorded duration is still assigned, and the plan is deterministic', () => {
  const files = [...listBrowserChecks(), 'brandNew.browser-check.cjs'];
  const a = assignShards(files, loadDurations(), TOTAL);
  const b = assignShards(files, loadDurations(), TOTAL);
  assert.deepEqual(a, b);
  assert.equal(a.flatMap((s) => s.files).filter((f) => f === 'brandNew.browser-check.cjs').length, 1);
});

test('shards are balanced by measured duration', () => {
  const loads = assignShards(listBrowserChecks(), loadDurations(), TOTAL).map((s) => s.load);
  assert.ok(Math.max(...loads) <= Math.min(...loads) * 1.25, `unbalanced shards: ${loads.join(', ')}`);
});
