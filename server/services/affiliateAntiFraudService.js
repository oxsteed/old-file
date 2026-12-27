const lastLoginIpActivation = require('../security/lastLoginIpActivation');
const lastLoginIp = require('../security/lastLoginIpEncryption');
// Affiliate commission fraud detection (G15-A8, D-907).
// Identifies and prevents fraudulent commission claims.
//
// G15-A8 correction: this service had zero production callers and its
// queries referenced columns that do not exist. The schema facts, verified
// against the migrations:
//   - marketplace_orders carries total_cents (not amount_cents) and
//     refunded_at (not refund_date), and has NO ip_address column.
//   - affiliate_commissions carries commission_cents (not amount_cents)
//     and affiliate_program_id (not affiliate_id).
//   - users.last_login_ip DOES exist (migration 154), so the same-IP flag
//     compares the buyer's stored last-login IP to the affiliate's.
//   - affiliate_commissions.status has no CHECK constraint (migration 131),
//     so the 'disputed' status the screen writes is storable.
// Detection takes an optional query client (default the pool) so the
// payout claim can screen inside its transaction; the fraud-case write
// always uses the pool, so a case survives even if the claim rolls back.

const pool = require('../db');
const logger = require('../utils/logger');
const { createFraudCase } = require('./fraudCaseService');

/**
 * Detect suspicious affiliate patterns that indicate fraud
 *
 * Red flags:
 * 1. Helper purchasing their own products
 * 2. Multiple orders from same customer in short timeframe
 * 3. Buyer and affiliate sharing a last-login IP
 * 4. Commission greater than order value (impossible)
 * 5. Order refunded after a commission on it was already paid
 */
async function detectAffiliateeFraud(orderId, affiliateId, dbClient) {
  const db = dbClient || pool;
  try {
    // Get order details (total_cents is the order value; there is no
    // ip_address column on orders).
    const { rows: orderRows } = await db.query(
      `SELECT id, customer_id, total_cents, created_at, refunded_at FROM marketplace_orders WHERE id = $1`,
      [orderId]
    );

    if (!orderRows[0]) return null;
    const order = orderRows[0];

    const fraudFlags = [];

    // RED FLAG #1: Helper buying from their own affiliate link
    // This is impossible - affiliates shouldn't be purchasing their own products
    if (order.customer_id === affiliateId) {
      fraudFlags.push({
        flag: 'self_purchase',
        severity: 'critical',
        message: 'Helper purchased their own product'
      });
    }

    // RED FLAG #2: Rapid-fire orders from affiliate account
    const { rows: recentOrders } = await db.query(
      `SELECT COUNT(*) as count FROM marketplace_orders
       WHERE customer_id = $1 AND created_at > NOW() - INTERVAL '1 hour'`,
      [order.customer_id]
    );
    if (parseInt(recentOrders[0]?.count || 0) > 5) {
      fraudFlags.push({
        flag: 'rapid_orders',
        severity: 'high',
        message: `${recentOrders[0].count} orders in last hour from same customer`
      });
    }

    // RED FLAG #3: Buyer and affiliate share a last-login IP
    // Orders carry no IP, so the stored last-login IPs are the signal:
    // both non-null and equal means the same device/network placed the
    // order and owns the affiliate account.
    let sameIp;
    if(lastLoginIpActivation.strictRead){
      sameIp=await lastLoginIp.sameIpPair(db,order.customer_id,affiliateId);
    }else{
      const { rows: ipRows } = await db.query(
        `SELECT
           (SELECT last_login_ip FROM users WHERE id = $1) AS buyer_ip,
           (SELECT last_login_ip FROM users WHERE id = $2) AS affiliate_ip`,
        [order.customer_id, affiliateId]
      );
      const buyerIp = ipRows[0]?.buyer_ip;
      const affiliateIp = ipRows[0]?.affiliate_ip;
      sameIp=Boolean(buyerIp&&affiliateIp&&buyerIp===affiliateIp);
    }
    if (sameIp) {
      fraudFlags.push({
        flag: 'same_ip_as_affiliate',
        severity: 'critical',
        message: 'Order placed from same IP as affiliate account'
      });
    }

    // RED FLAG #4: Commission percentage check
    // Commission should never exceed 50% of order value (sanity check)
    const { rows: commRows } = await db.query(
      `SELECT SUM(commission_cents) as total FROM affiliate_commissions
       WHERE order_id = $1 AND status IN ('confirmed', 'paid')`,
      [orderId]
    );
    const commission = parseInt(commRows[0]?.total || 0);
    if (commission > order.total_cents * 0.5) {
      fraudFlags.push({
        flag: 'excessive_commission',
        severity: 'high',
        message: `Commission (${commission}¢) exceeds 50% of order value (${order.total_cents}¢)`
      });
    }

    // RED FLAG #5: Refund after payout
    // The old predicate (refund_date within 7 days of now) was nearly
    // always true. The corrected rule: the order was refunded
    // (refunded_at set) and a commission on it is already paid — the
    // money went out and the sale came back.
    if (order.refunded_at) {
      const { rows: paidRows } = await db.query(
        `SELECT id FROM affiliate_commissions
          WHERE order_id = $1 AND status = 'paid' LIMIT 1`,
        [orderId]
      );
      if (paidRows[0]) {
        fraudFlags.push({
          flag: 'refund_after_payout',
          severity: 'high',
          message: 'Order refunded after commission payment'
        });
      }
    }

    // Open a fraud case for investigation when any flag is raised. Dedupe in
    // createFraudCase collapses repeat detections for the same order/affiliate.
    // Case creation must not change the detection result on failure.
    if (fraudFlags.length > 0) {
      try {
        const severityRank = { low: 0, medium: 1, high: 2, critical: 3 };
        const maxSeverity = fraudFlags.reduce(
          (max, f) => (severityRank[f.severity] ?? 0) > (severityRank[max] ?? 0) ? f.severity : max,
          'low'
        );
        await createFraudCase({
          subjectType: 'user',
          subjectId: affiliateId,
          category: 'affiliate_fraud',
          severity: maxSeverity,
          source: 'auto_rule',
          sourceRef: `affiliate_fraud:${affiliateId}:${orderId}`,
          summary: `Affiliate fraud flags for affiliate ${affiliateId} on order ${orderId}: ${fraudFlags.map((f) => f.flag).join(', ')}`,
          evidence: {
            order_id: orderId,
            affiliate_id: affiliateId,
            flags: fraudFlags,
          },
        });
      } catch (err) {
        logger.error('Failed to create affiliate fraud case', { orderId, affiliateId, error: err.message });
      }
    }

    return {
      order_id: orderId,
      affiliate_id: affiliateId,
      fraud_risk: fraudFlags.length > 0 ? 'HIGH' : 'LOW',
      flags: fraudFlags,
      should_block: fraudFlags.some(f => f.severity === 'critical'),
      timestamp: new Date().toISOString()
    };
  } catch (err) {
    logger.error('Affiliate fraud detection error', { orderId, affiliateId, error: err.message });
    return null;
  }
}

/**
 * Block or flag suspicious commissions before payout
 *
 * The affiliate is the program owner (helper_id); commissions carry the
 * program, never the helper directly, so the selection joins through
 * affiliate_programs. Blocked rows are marked 'disputed', which the claim
 * never selects, and stay visible for investigation instead of vanishing.
 */
async function blockSuspiciousCommissions(affiliateId, periodStart, periodEnd, dbClient) {
  const db = dbClient || pool;
  try {
    // Get all commissions in the period
    const { rows: commissions } = await db.query(
      `SELECT ac.id, ac.order_id FROM affiliate_commissions ac
       JOIN affiliate_programs ap ON ap.id = ac.affiliate_program_id
       WHERE ap.helper_id = $1
       AND ac.created_at BETWEEN $2 AND $3
       AND ac.status = 'confirmed'`,
      [affiliateId, periodStart, periodEnd]
    );

    const suspicious = [];
    for (const commission of commissions) {
      const fraudAnalysis = await detectAffiliateeFraud(commission.order_id, affiliateId, db);
      if (fraudAnalysis && fraudAnalysis.should_block) {
        suspicious.push(commission.id);
      }
    }

    // Mark suspicious commissions as 'disputed'
    if (suspicious.length > 0) {
      await db.query(
        `UPDATE affiliate_commissions SET status = 'disputed' WHERE id = ANY($1::bigint[])`,
        [suspicious]
      );

      logger.warn('Affiliate commissions blocked for fraud investigation', {
        affiliateId,
        blockedCount: suspicious.length
      });
    }

    return {
      total_commissions: commissions.length,
      suspicious_commissions: suspicious.length,
      blocked_commissions: suspicious
    };
  } catch (err) {
    logger.error('Failed to block suspicious commissions', { affiliateId, error: err.message });
    return null;
  }
}

module.exports = {
  detectAffiliateeFraud,
  blockSuspiciousCommissions
};
