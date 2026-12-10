/**
 * G1-D8 — no refund form on `no_show` (and `cancelled`) jobs.
 *
 * JobDetailPage rendered JobRefundRequestSection only for
 * accepted/in_progress/completed/closed. `no_show` is a real job status
 * and the exact "helper never showed" case had no refund path, even
 * though the server imposes no status gate (owner + refundable payment
 * only). `cancelled` is included too (D-1890): a cancelled job whose
 * payment was never refunded at cancel time can still request one, and
 * one already refunded fails closed at the server gate with a 404.
 *
 * Source-level guard (no jsdom in this repo's node --test client suite).
 *
 * Run: node --test scripts/jobRefundSectionStatuses.test.mjs (from client/)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const page = readFileSync(path.join(root, '..', 'src', 'pages', 'JobDetailPage.jsx'), 'utf8');

test('G1-D8: refund section renders for no_show and cancelled jobs', () => {
  const line = page.split('\n').find((l) => l.includes('JobRefundRequestSection job={job}'));
  assert.ok(line, 'JobRefundRequestSection mount not found in JobDetailPage.jsx');
  for (const status of ['accepted', 'in_progress', 'completed', 'closed', 'no_show', 'cancelled']) {
    assert.ok(line.includes(`'${status}'`), `refund section must render for status '${status}'`);
  }
});
