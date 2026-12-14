'use strict';
// BO-A6 (G5 audit-fix, D-2167): a submitted listing claim used to notify
// nobody, so the admin queue only moved when an admin happened to look.
// This fan-out tells every admin who can actually decide the claim:
// super-admins, plus plain admins holding a global manage_operations
// grant (the grant server/routes/admin.js requires on the claim queue).
// The claimant is excluded because self-review is forbidden. Mirrors
// listKindReviewers in services/provisioningNotifications.js. Best-effort
// and never throws: a notification failure must not fail the submit.
const logger = require('../../utils/logger');

const QUEUE_URL = '/admin/business-reviews';
const QUEUE_GRANT = 'manage_operations';

async function listQueueReviewers({ db = null, hasGrant = null, excludeId = null } = {}) {
  const pool = db || require('../../db');
  const grantCheck = hasGrant || require('../../middleware/adminAuth').hasGlobalGrant;
  const { rows: users } = await pool.query(
    `SELECT id, role FROM users
      WHERE role IN ('admin', 'super_admin') AND is_active = TRUE AND deleted_at IS NULL
        AND (is_banned IS NULL OR is_banned = FALSE)`,
  );
  const candidates = users.filter((u) => !(excludeId && String(u.id) === String(excludeId)));
  const visible = new Array(candidates.length).fill(false);
  let next = 0;
  async function worker() {
    while (next < candidates.length) {
      const index = next;
      next += 1;
      const u = candidates[index];
      visible[index] = u.role === 'super_admin' ? true : await grantCheck(u.id, QUEUE_GRANT);
    }
  }
  await Promise.all(Array.from({ length: Math.min(20, candidates.length) }, worker));
  return candidates.filter((u, index) => visible[index]).map((u) => String(u.id));
}

async function notifyListingClaimSubmitted({ claim, businessName = null, listingName = null }, deps = {}) {
  try {
    if (!claim?.id) return { notified: 0 };
    const send = deps.send || require('./common').notify;
    const reviewers = await listQueueReviewers({
      db: deps.db || null,
      hasGrant: deps.hasGrant || null,
      excludeId: claim.claimant_id || null,
    });
    let notified = 0;
    for (const userId of reviewers) {
      const delivered = await send(
        userId,
        'business_listing_claim_submitted',
        {
          claim_id: claim.id,
          business_id: claim.business_id,
          params: { businessName: businessName || '', listingName: listingName || '' },
        },
        `listing-claim-submitted:${claim.id}:${userId}`,
        QUEUE_URL,
      );
      if (delivered) notified += 1;
    }
    return { notified, reviewers: reviewers.length };
  } catch (error) {
    logger.warn('Listing claim admin notification failed', { claimId: claim?.id, error: error.message });
    return { notified: 0 };
  }
}

module.exports = { listQueueReviewers, notifyListingClaimSubmitted, QUEUE_URL, QUEUE_GRANT };
