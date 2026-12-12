// server/jobs/templateExpiryJob.js
// Retired: all profile templates are free (Emile, 2026-12-11), so timed
// template access grants no longer expire anyone out of a template and
// profiles are never reverted to Default for a lapsed grant. The job
// stays registered as a no-op so the worker bootstrap and any external
// schedule keep working; legacy template_access rows are inert history.

const logger = require('../utils/logger');

const CRON_EXPRESSION = '0 3 * * *'; // 03:00 UTC daily

async function runTemplateExpiryJob() {
  logger.info('Template expiry job skipped: all templates are free');
  return { expired: 0, reverted: 0, failed: 0 };
}

function startTemplateExpiryJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runTemplateExpiryJob();
    } catch (err) {
      logger.error('Template expiry cron error', { error: err.message });
    }
  });
  logger.info('Template expiry job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = { startTemplateExpiryJob, runTemplateExpiryJob, cronExpression: CRON_EXPRESSION };
