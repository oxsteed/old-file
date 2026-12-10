'use strict';
// G6-R28 (slice E, D-1869): daily sweep that runs the budget variance alerts
// (budgetAlerts) instead of leaving them manual-only behind POST /costs/alerts.
// Follows the propertySlaBreachEscalation shape: cron, batched sweep, exported
// runner for tests. The alert itself is the shared seam: budgetAlerts
// notifies property managers once per property per month (delivery key
// property_budget_over:<property>:<month>:<user>), so a daily run is safe and
// catches a budget set mid-month the same day. The sweep only visits
// businesses with a property that has a monthly budget set; budgetAlerts
// decides what is actually over budget.
const pool = require('../db');
const logger = require('../utils/logger');
const { budgetAlerts } = require('../services/propertyManager/upkeepService');

const JOB_NAME = 'property-budget-alerts';
const CRON_EXPRESSION = '0 8 * * *'; // daily 08:00

async function runPropertyBudgetAlertsJob(dbClient) {
  const db = dbClient || pool;
  const { rows } = await db.query(`SELECT DISTINCT business_id FROM properties
    WHERE monthly_budget_cents IS NOT NULL AND status='active'`);
  let businesses = 0; let overBudget = 0; let notified = 0; let failed = 0;
  for (const { business_id } of rows) {
    try {
      const out = await budgetAlerts(business_id);
      businesses += 1; overBudget += out.over_budget; notified += out.notified;
    } catch (err) {
      failed += 1;
      logger.error('Property budget alerts failed for business', { business_id, error: err.message });
    }
  }
  const result = { businesses, overBudget, notified, failed };
  if (overBudget > 0 || failed > 0) {
    logger.info('Property budget alerts sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startPropertyBudgetAlertsJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runPropertyBudgetAlertsJob();
    } catch (err) {
      logger.error('Property budget alerts cron error', { error: err.message });
    }
  });
  logger.info('Property budget alerts job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startPropertyBudgetAlertsJob,
  runPropertyBudgetAlertsJob,
  cronExpression: CRON_EXPRESSION,
};
