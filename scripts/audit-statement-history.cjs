'use strict';

/**
 * Read-only historical completeness audit for the five monthly statement
 * products. The issuance jobs are the authoritative expected-scope ledger:
 * skipped jobs are policy decisions, while every other job must be complete
 * and resolve to an immutable archive document.
 *
 * Usage:
 *   node scripts/audit-statement-history.cjs --from 2026-01 --to 2026-11
 *   node scripts/audit-statement-history.cjs --from 2026-01 --to 2026-11 --json
 *
 * This command never creates runs, retries jobs, or reads statement payloads.
 * It returns exit code 1 when a period/product has no completed issuance run,
 * an unfinished job, or a completed job without its archive document.
 */

const PRODUCTS = Object.freeze([
  'oxsteed',
  'restaurant',
  'restaurant_settlement',
  'helper_earnings',
  'business',
]);

const PERIOD_RE = /^20\d\d-(0[1-9]|1[0-2])$/;

function parseArgs(argv = []) {
  const args = { from: null, to: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--from' && argv[i + 1]) args.from = argv[++i];
    else if (argv[i] === '--to' && argv[i + 1]) args.to = argv[++i];
    else if (argv[i] === '--json') args.json = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!PERIOD_RE.test(String(args.from || '')) || !PERIOD_RE.test(String(args.to || ''))) {
    throw new Error('Use --from YYYY-MM --to YYYY-MM');
  }
  if (args.from > args.to) throw new Error('--from must not be after --to');
  return args;
}

function monthRange(from, to) {
  const [fromYear, fromMonth] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  const months = [];
  for (let year = fromYear, month = fromMonth; year < toYear || (year === toYear && month <= toMonth);) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month === 13) {
      year += 1;
      month = 1;
    }
  }
  return months;
}

function expectedKeys(from, to) {
  return monthRange(from, to).flatMap(period => PRODUCTS.map(product => `${period}:${product}`));
}

function normalizeCount(value) {
  const number = Number(value || 0);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function summarizeRows(rows, { from, to }) {
  const byKey = new Map();
  for (const row of rows) {
    const period = String(row.period || '').slice(0, 7);
    const product = String(row.product || '');
    if (!PERIOD_RE.test(period) || !PRODUCTS.includes(product)) continue;
    const key = `${period}:${product}`;
    const summary = {
      period,
      product,
      runId: row.run_id ? String(row.run_id) : null,
      runState: String(row.run_state || 'missing'),
      expectedJobs: normalizeCount(row.expected_jobs),
      issuedJobs: normalizeCount(row.issued_jobs),
      skippedJobs: normalizeCount(row.skipped_jobs),
      incompleteJobs: normalizeCount(row.incomplete_jobs),
      missingDocuments: normalizeCount(row.missing_documents),
    };
    summary.ok = Boolean(summary.runId)
      && summary.runState === 'complete'
      && summary.incompleteJobs === 0
      && summary.missingDocuments === 0
      && summary.issuedJobs === summary.expectedJobs;
    // A later duplicate run supersedes an older retry/catch-up run. The SQL
    // already orders this way, but keeping the first row makes this safe for
    // callers that inject rows in tests.
    if (!byKey.has(key)) byKey.set(key, summary);
  }

  const periods = monthRange(from, to);
  const checks = periods.flatMap(period => PRODUCTS.map(product => {
    const key = `${period}:${product}`;
    return byKey.get(key) || {
      period,
      product,
      runId: null,
      runState: 'missing',
      expectedJobs: 0,
      issuedJobs: 0,
      skippedJobs: 0,
      incompleteJobs: 0,
      missingDocuments: 0,
      ok: false,
    };
  }));

  return {
    from,
    to,
    products: PRODUCTS,
    periods,
    ok: checks.every(check => check.ok),
    checks,
    failures: checks.filter(check => !check.ok),
  };
}

const AUDIT_SQL = `
WITH latest_runs AS (
  SELECT DISTINCT ON (r.product, r.period_from, r.period_to)
         r.id AS run_id, r.product, r.period_from, r.period_to, r.state AS run_state
    FROM statement_issuance_runs r
   WHERE r.period_from >= $1::date
     AND r.period_to < ($2::date + INTERVAL '1 month')
   ORDER BY r.product, r.period_from, r.period_to, r.updated_at DESC, r.id DESC
), job_rows AS (
  SELECT r.run_id, r.product, r.period_from, r.run_state,
         j.state,
         COALESCE(j.last_error, '') AS last_error,
         CASE
           WHEN j.product IN ('oxsteed', 'restaurant') THEN cd.id
           WHEN j.product = 'restaurant_settlement' THEN sd_restaurant.id
           WHEN j.product = 'helper_earnings' THEN sd_helper.id
           WHEN j.product = 'business' THEN sd_business.id
         END AS document_id
    FROM latest_runs r
    LEFT JOIN statement_account_jobs j ON j.run_id = r.run_id
    LEFT JOIN credit_statement_documents cd
      ON j.product IN ('oxsteed', 'restaurant')
     AND cd.customer_id = j.customer_id
     AND cd.product = j.product
     AND cd.account_id = j.account_id
     AND cd.currency_code = j.currency_code
     AND cd.period_from = r.period_from
     AND cd.period_to = r.period_to
    LEFT JOIN settlement_statement_documents sd_restaurant
      ON j.product = 'restaurant_settlement'
     AND sd_restaurant.product = j.product
     AND sd_restaurant.scope_restaurant_id = j.account_id
     AND sd_restaurant.currency_code = j.currency_code
     AND sd_restaurant.period_from = r.period_from
     AND sd_restaurant.period_to = r.period_to
    LEFT JOIN settlement_statement_documents sd_helper
      ON j.product = 'helper_earnings'
     AND sd_helper.product = j.product
     AND sd_helper.scope_helper_user_id = j.account_uuid
     AND sd_helper.currency_code = j.currency_code
     AND sd_helper.period_from = r.period_from
     AND sd_helper.period_to = r.period_to
    LEFT JOIN settlement_statement_documents sd_business
      ON j.product = 'business'
     AND sd_business.product = j.product
     AND sd_business.scope_business_id = j.account_id
     AND sd_business.currency_code = j.currency_code
     AND sd_business.period_from = r.period_from
     AND sd_business.period_to = r.period_to
)
SELECT product,
       TO_CHAR(period_from, 'YYYY-MM') AS period,
       MIN(run_id::text) AS run_id,
       MAX(run_state) AS run_state,
       COUNT(*) FILTER (WHERE state IS NOT NULL
         AND NOT (state = 'dead_letter' AND last_error LIKE 'skip:%'))::int AS expected_jobs,
       COUNT(*) FILTER (WHERE state = 'complete')::int AS issued_jobs,
       COUNT(*) FILTER (WHERE state = 'dead_letter' AND last_error LIKE 'skip:%')::int AS skipped_jobs,
       COUNT(*) FILTER (WHERE state IS NOT NULL
         AND state NOT IN ('complete', 'dead_letter')
         AND NOT (state = 'dead_letter' AND last_error LIKE 'skip:%'))::int AS incomplete_jobs,
       COUNT(*) FILTER (WHERE state = 'complete' AND document_id IS NULL)::int AS missing_documents
  FROM job_rows
 GROUP BY product, period_from
 ORDER BY period, product`;

async function auditStatementHistory({ from, to, query }) {
  if (typeof query !== 'function') throw new TypeError('query is required');
  const result = await query(AUDIT_SQL, [
    `${from}-01`,
    `${to}-01`,
  ]);
  return summarizeRows(result.rows || [], { from, to });
}

function formatHuman(report) {
  const lines = [`statement-history-audit ${report.from}..${report.to}`];
  for (const check of report.checks) {
    const flag = check.ok ? 'PASS' : 'FAIL';
    lines.push(`  [${flag}] ${check.period} ${check.product}: run=${check.runState}, expected=${check.expectedJobs}, issued=${check.issuedJobs}, skipped=${check.skippedJobs}, incomplete=${check.incompleteJobs}, missingDocuments=${check.missingDocuments}`);
  }
  lines.push(report.ok ? 'RESULT: historical statement coverage complete' : `RESULT: ${report.failures.length} period/product checks need operator review`);
  return lines.join('\n');
}

async function main(argv = process.argv.slice(2), deps = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`error: ${error.message}`);
    return 2;
  }
  const pool = deps.pool || require('../server/db');
  try {
    const report = await auditStatementHistory({ from: args.from, to: args.to, query: pool.query.bind(pool) });
    console.log(args.json ? JSON.stringify(report, null, 2) : formatHuman(report));
    return report.ok ? 0 : 1;
  } finally {
    if (!deps.pool) await pool.end();
  }
}

module.exports = {
  PRODUCTS,
  PERIOD_RE,
  AUDIT_SQL,
  parseArgs,
  monthRange,
  expectedKeys,
  summarizeRows,
  auditStatementHistory,
  formatHuman,
  main,
};

if (require.main === module) main().then(code => { process.exitCode = code; });
