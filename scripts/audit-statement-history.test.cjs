'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AUDIT_SQL,
  PRODUCTS,
  auditStatementHistory,
  monthRange,
  parseArgs,
  summarizeRows,
} = require('./audit-statement-history.cjs');

test('parses an explicit bounded month range', () => {
  assert.deepEqual(parseArgs(['--from', '2026-01', '--to', '2026-03', '--json']), {
    from: '2026-01', to: '2026-03', json: true,
  });
  assert.deepEqual(monthRange('2025-12', '2026-02'), ['2025-12', '2026-01', '2026-02']);
  assert.throws(() => parseArgs(['--from', '2026-03', '--to', '2026-01']), /must not be after/);
});

test('fails closed for a missing run or incomplete archive job', () => {
  const report = summarizeRows([{
    product: 'oxsteed', period: '2026-01', run_id: 'run-1', run_state: 'complete',
    expected_jobs: 2, issued_jobs: 1, skipped_jobs: 0, incomplete_jobs: 1, missing_documents: 0,
  }], { from: '2026-01', to: '2026-01' });
  assert.equal(report.ok, false);
  assert.equal(report.failures.length, PRODUCTS.length);
  assert.equal(report.failures.find(row => row.product === 'oxsteed').incompleteJobs, 1);
  assert.equal(report.failures.find(row => row.product === 'restaurant').runState, 'missing');
});

test('accepts a complete run only when every expected job has an archive document', async () => {
  const rows = PRODUCTS.map(product => ({
    product, period: '2026-01', run_id: `${product}-run`, run_state: 'complete',
    expected_jobs: 1, issued_jobs: 1, skipped_jobs: 0, incomplete_jobs: 0, missing_documents: 0,
  }));
  const calls = [];
  const report = await auditStatementHistory({
    from: '2026-01',
    to: '2026-01',
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows };
    },
  });
  assert.equal(report.ok, true);
  assert.equal(calls.length, 1);
  assert.match(AUDIT_SQL, /settlement_statement_documents/);
  assert.deepEqual(calls[0].params, ['2026-01-01', '2026-01-01']);
});
