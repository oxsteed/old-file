'use strict';

/**
 * businessIntegrationTestRuns
 *
 * Test trace (Group 19 slice 5, G19-A12; D-1385).
 *
 * Every ops connectivity test (POST /api/admin/ops/integrations/:id/test)
 * persists one row here with its outcome, whether it passed, failed, or
 * could not run at all. Previously only Stripe failures left a trace
 * (last_test_at / last_test_error in config_json); successes left nothing,
 * and non-Stripe types answered ok:true for a check that never ran.
 * The trace lives in this table now, and the endpoint reports the real
 * outcome instead.
 */

const TEST_RUN_STATUSES = Object.freeze(['passed', 'failed', 'untestable']);

async function recordTestRun(db, { integrationId, status, detail = {}, testedBy = null }) {
  if (!TEST_RUN_STATUSES.includes(status)) {
    throw new Error(`Invalid test run status: ${status}`);
  }
  const { rows } = await db.query(
    `INSERT INTO business_integration_test_runs
       (integration_id, status, detail, tested_by)
     VALUES ($1, $2, $3::jsonb, $4)
     RETURNING id, integration_id, status, detail, tested_by, created_at`,
    [integrationId, status, JSON.stringify(detail || {}), testedBy || null]
  );
  return rows[0];
}

async function getLatestTestRun(db, integrationId) {
  const { rows } = await db.query(
    `SELECT id, integration_id, status, detail, tested_by, created_at
       FROM business_integration_test_runs
      WHERE integration_id = $1
      ORDER BY created_at DESC
      LIMIT 1`,
    [integrationId]
  );
  return rows[0] || null;
}

async function listTestRuns(db, integrationId, { limit = 20, offset = 0 } = {}) {
  const boundedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  const boundedOffset = Math.max(parseInt(offset, 10) || 0, 0);
  const { rows } = await db.query(
    `SELECT id, integration_id, status, detail, tested_by, created_at
       FROM business_integration_test_runs
      WHERE integration_id = $1
      ORDER BY created_at DESC
      LIMIT $2 OFFSET $3`,
    [integrationId, boundedLimit, boundedOffset]
  );
  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM business_integration_test_runs WHERE integration_id = $1`,
    [integrationId]
  );
  return {
    runs: rows,
    total: parseInt(countRows[0]?.total, 10) || 0,
    limit: boundedLimit,
    offset: boundedOffset,
  };
}

module.exports = {
  TEST_RUN_STATUSES,
  recordTestRun,
  getLatestTestRun,
  listTestRuns,
};
