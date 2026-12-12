'use strict';

// G4R-A1 (D-2015): losing bidders learn the outcome persistently, not only
// through a socket nudge their open page may never receive. Hire rejects the
// other pending bids and a pre-acceptance cancel rejects every open bid;
// both paths fan out here after commit.
//
// Idempotent per bid: the delivery key binds the bid alone, because a bid
// is rejected exactly once (hire and cancel are mutually exclusive for it).
// A retried hire response or a replayed finalize therefore replays the same
// key and the notifications table dedupes instead of stacking copies.
// Copy comes from the localized notification templates (utils/i18n.js);
// these types are deliberately not on the email allow-list, so a job with
// many bidders does not turn one hire into a mail blast. In-app and push
// still follow each recipient's preferences inside sendNotification.
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');

const TYPE_BY_REASON = {
  hire: 'bid_not_selected',
  cancelled: 'bid_job_cancelled',
};

const CONCURRENCY = 10;

async function notifyRejectedBidders({ rejectedBids = [], jobId, jobTitle = null, reason }) {
  const type = TYPE_BY_REASON[reason];
  if (!type || !jobId) return { attempted: 0, delivered: 0 };
  const seen = new Set();
  const targets = [];
  for (const bid of rejectedBids || []) {
    if (!bid || bid.id == null || !bid.helper_id) continue;
    const key = String(bid.id);
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(bid);
  }
  let delivered = 0;
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(batch.map((bid) => sendNotification({
      userId: bid.helper_id,
      type,
      data: { job_id: jobId, bid_id: bid.id, job_title: jobTitle, reason },
      action_url: '/my-bids',
      idempotencyKey: `bid-rejected:${bid.id}`,
    })));
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value?.success !== false) delivered += 1;
      else if (result.status === 'rejected') {
        logger.warn('Rejected-bidder notification failed', { jobId, error: result.reason?.message });
      }
    }
  }
  return { attempted: targets.length, delivered };
}

module.exports = { notifyRejectedBidders, TYPE_BY_REASON };
