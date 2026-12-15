import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// NEW-C1 (D-2200): refund input is major units; output is minor units.
const dir = await mkdtemp(path.join(process.cwd(), 'node_modules', '.refund-test-'));
const outfile = path.join(dir, 'parse.mjs');
await build({ entryPoints: [new URL('../src/lib/refundAmountParse.js', import.meta.url).pathname], bundle: true, format: 'esm', outfile, logLevel: 'silent' });
const { parseRefundAmountMinor } = await import(outfile);

test('dollars become cents, not parseInt', () => {
  assert.deepEqual(parseRefundAmountMinor('5.00', 'USD'), { minor: 500 });
  assert.deepEqual(parseRefundAmountMinor('5.5', 'USD'), { minor: 550 });
  assert.deepEqual(parseRefundAmountMinor('12', 'USD'), { minor: 1200 });
});

test('currency exponent is respected', () => {
  assert.deepEqual(parseRefundAmountMinor('1000', 'JPY'), { minor: 1000 });
  assert.deepEqual(parseRefundAmountMinor('1.234', 'KWD'), { minor: 1234 });
  assert.equal(parseRefundAmountMinor('1.5', 'JPY'), null);
  assert.equal(parseRefundAmountMinor('1.2345', 'KWD'), null);
});

test('invalid input fails closed and blank means full refund', () => {
  for (const bad of ['abc', '-5', '0', '0.00', '1e3', '5.', '.5', '1,234.00']) assert.equal(parseRefundAmountMinor(bad, 'USD'), null, bad);
  assert.equal(parseRefundAmountMinor('5.00', ''), null);
  assert.equal(parseRefundAmountMinor('5.00', null), null);
  assert.deepEqual(parseRefundAmountMinor('', 'USD'), { empty: true });
  assert.deepEqual(parseRefundAmountMinor('5,25', 'EUR'), { minor: 525 });
});
