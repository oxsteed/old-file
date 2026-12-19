'use strict';

// Backstop drain for the Stripe webhook async inbox. The endpoint kicks an
// immediate drain after enqueue; this tick guarantees due rows (retries,
// rows enqueued while a kick lost the lock, rows released by the stalled
// receipt recovery) are processed even if no new webhook arrives.
const cron = require('node-cron');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');
const inbox = require('../services/stripeWebhookInboxService');

const CRON_EXPRESSION = '*/15 * * * * *';

async function runStripeWebhookInbox() {
  const result = { locked: false, claimed: 0, processed: 0, failed: 0, deadLettered: 0, released: 0 };
  await withFencedJobLock(inbox.JOB_NAME, async (fence) => {
    fence.assertActive();
    result.locked = true;
    Object.assign(result, await inbox.drainStripeWebhookInbox());
  }, 120, { throwOnLockError: false });
  return result;
}

function startStripeWebhookInboxJob() {
  cron.schedule(CRON_EXPRESSION, () => {
    runStripeWebhookInbox().catch((error) => {
      logger.error('Stripe webhook inbox drain failed', { error: error.message });
    });
  }, { timezone: 'UTC' });
}

module.exports = { CRON_EXPRESSION, runStripeWebhookInbox, startStripeWebhookInboxJob };
