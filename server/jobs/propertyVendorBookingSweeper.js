'use strict';
// Groups 5+6 slice C (G6-R30, D-1851): hourly sweep that auto-books due
// recurring vendor schedule occurrences. Follows the
// propertySlaBreachEscalation shape: cron, exported runner for tests. The
// booking itself is upkeepService.sweepDueVendorSchedules, which reuses
// bookOccurrence (deduped per schedule + due date) and then advances
// next_due_on by the schedule's own rule without marking the work done.
// The manual book button in the console stays for early booking.
const logger = require('../utils/logger');
const { sweepDueVendorSchedules } = require('../services/propertyManager/upkeepService');

const JOB_NAME = 'property-vendor-booking';
const CRON_EXPRESSION = '5 * * * *'; // hourly, at :05

async function runPropertyVendorBookingJob() {
  let result;
  try {
    result = await sweepDueVendorSchedules();
  } catch (err) {
    logger.error('Property vendor booking sweep failed', { error: err.message });
    return { due: 0, booked: 0, already_booked: 0, advanced: 0, failed: 1 };
  }
  if (result.booked > 0 || result.failed > 0) {
    logger.info('Property vendor booking sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startPropertyVendorBookingJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runPropertyVendorBookingJob();
    } catch (err) {
      logger.error('Property vendor booking cron error', { error: err.message });
    }
  });
  logger.info('Property vendor booking job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startPropertyVendorBookingJob,
  runPropertyVendorBookingJob,
  cronExpression: CRON_EXPRESSION,
};
