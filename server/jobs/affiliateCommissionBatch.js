const pool = require('../db');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');

/**
 * Process affiliate commissions batch job
 * Runs daily to calculate pending commissions from completed orders
 * Moves commissions from pending → confirmed status
 */
const JOB_NAME = 'affiliate-commission-batch';

/**
 * Money-flows audit item 44: commission math must be exact integer-cent
 * math. commission_rate is DECIMAL(5,2) percent, so it converts exactly to
 * basis points, and sale cents are integers, so the product is exact and
 * the half-up rounding matches the old Math.round behavior for positive
 * amounts without float error. The old float formula mis-rounds real
 * cases: 5000 cents at 99.99% is exactly 4999.5 (half-up 5000), but
 * float64 computes 4999.499999999999 and rounds down to 4999.
 * Inputs arrive from pg as strings (BIGINT/NUMERIC) or numbers; both are
 * accepted. Anything else fails closed (the caller's per-row catch logs
 * and skips that row).
 */
function commissionCentsForSale(saleAmountCents, commissionRate) {
  let sale;
  if (typeof saleAmountCents === 'bigint') {
    sale = saleAmountCents;
  } else if (typeof saleAmountCents === 'number' && Number.isInteger(saleAmountCents)) {
    sale = BigInt(saleAmountCents);
  } else if (typeof saleAmountCents === 'string' && /^\d+$/.test(saleAmountCents.trim())) {
    sale = BigInt(saleAmountCents.trim());
  } else {
    throw new Error('Commission sale amount must be a non-negative integer number of cents');
  }
  if (sale < 0n) {
    throw new Error('Commission sale amount must be a non-negative integer number of cents');
  }
  const rateText = String(commissionRate ?? '').trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(rateText);
  if (!match) {
    throw new Error('Commission rate must be a non-negative percent with at most two decimals');
  }
  const basisPoints = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0');
  const commission = (sale * basisPoints + 5000n) / 10000n;
  if (commission > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Commission exceeds the safe integer range');
  }
  return Number(commission);
}

// G15-B1 (D-901): the fulfilled share of a line total, in exact
// integer cents. Half-up proportional share — total * fulfilled /
// quantity, rounded half-up — in BigInt so no float ever touches
// money. 0 when nothing is fulfilled; the full total when everything
// is (fulfilled is clamped by the schema CHECK to 0..quantity, so
// fulfilled >= quantity is the full line, never more).
function fulfilledSaleCents(totalPriceCents, fulfilledQuantity, quantity) {
  const parse = (value, name) => {
    if (typeof value === 'bigint') {
      if (value < 0n) throw new Error(`${name} must be a non-negative integer number of cents`);
      return value;
    }
    if (typeof value === 'number' && Number.isInteger(value)) {
      if (value < 0) throw new Error(`${name} must be a non-negative integer number of cents`);
      return BigInt(value);
    }
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return BigInt(value.trim());
    throw new Error(`${name} must be a non-negative integer number of cents`);
  };
  const total = parse(totalPriceCents, 'Line total');
  const fulfilled = parse(fulfilledQuantity, 'Fulfilled quantity');
  const qty = parse(quantity, 'Line quantity');
  if (qty <= 0n) throw new Error('Line quantity must be positive');
  if (fulfilled <= 0n) return 0;
  if (fulfilled >= qty) return Number(total);
  const sale = (total * fulfilled * 2n + qty) / (qty * 2n);
  if (sale > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Fulfilled sale exceeds the safe integer range');
  }
  return Number(sale);
}

// Review P3-870: one runner at a time across restarts and replicas (the
// post-boot run used to overlap the daily run); the unique index from
// migration 771 is the backstop.
async function processAffiliateCommissionBatch() {
  return withFencedJobLock(JOB_NAME, async (fence) => {
    fence.assertActive();
    await runAffiliateCommissionBatch();
  }, 900);
}

async function runAffiliateCommissionBatch() {
  try {
    logger.info('Starting affiliate commission batch job');

    // Find all orders with items that have affiliate URLs and are paid,
    // shipped, or delivered. Group 15 Slice 6f (D-838): creation used to
    // require status 'paid' only, so any order shipped before the 01:00
    // UTC run — by the admin mark-shipped leg, and now by the supplier
    // ship leg — lost its commission forever. A shipped or delivered
    // order is still a paid order (completed_at is the payment time,
    // stamped at checkout); refunded, cancelled, and pending orders
    // stay excluded by the status list, and the confirm-time guard
    // below still refuses commissions on orders refunded after
    // creation.
    // G15-A5 (D-900): the attribution anchor is the checkout
    // snapshot on the order line (oi.affiliate_program_id), not the
    // cart row. A deleted cart used to orphan the commission forever;
    // the snapshot survives it. The program still has to be active —
    // the same rule the old LATERAL enforced — so a program closed
    // after checkout earns nothing, and a reactivated one is picked
    // up by a later run (the NOT EXISTS guard below).
    const commissionsToProcess = await pool.query(`
      SELECT
        oi.id AS order_item_id,
        oi.order_id,
        oi.product_id,
        oi.total_price_cents,
        oi.fulfilled_quantity,
        oi.quantity,
        COALESCE((SELECT SUM(a.gross_merchandise_minor) FROM marketplace_refund_item_allocations a
          JOIN marketplace_transaction_refunds r ON r.id=a.refund_id AND r.status='succeeded' AND r.settled_at IS NOT NULL
          WHERE a.order_item_id=oi.id),0)::bigint AS returned_gross_minor,
        mo.customer_id,
        mo.created_at as order_date,
        mp.affiliate_url,
        mp.source as product_source,
        -- AFF-03: the click log joins on the product (one
        -- deterministic row), never on the non-unique affiliate URL,
        -- which multiplied lines and conversions.
        (SELECT al.id FROM affiliate_links_log al
          WHERE al.product_id = oi.product_id
          ORDER BY al.created_at ASC, al.id ASC LIMIT 1) as affiliate_link_id,
        ap.id as affiliate_program_id,
        ap.commission_rate
      FROM marketplace_order_items oi
      JOIN marketplace_orders mo ON oi.order_id = mo.id
      JOIN marketplace_products mp ON oi.product_id = mp.id
      JOIN affiliate_programs ap ON ap.id = oi.affiliate_program_id
      WHERE
        mo.status IN ('paid', 'processing', 'completed')
        -- AFF-01 / G15-N1: buyer != partner at commission creation.
        -- A line attributed to the buyer's own program is legacy
        -- rebate history and never creates a payable commission.
        AND oi.attribution_kind IS DISTINCT FROM 'legacy_buyer_rebate'
        AND ap.helper_id <> mo.customer_id
        AND mo.completed_at IS NOT NULL
        AND (SELECT COUNT(*) FROM marketplace_order_items exact WHERE exact.order_id=oi.order_id AND exact.product_id=oi.product_id)=1
        AND mp.affiliate_url IS NOT NULL
        AND ap.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM affiliate_commissions ac
          WHERE ac.order_id = oi.order_id AND ac.product_id = oi.product_id
            AND (ac.order_item_id=oi.id OR ac.status <> 'void')
        )
        AND NOT EXISTS (SELECT 1 FROM marketplace_transaction_refunds r
          LEFT JOIN marketplace_return_refund_links l ON l.refund_id=r.id AND l.order_id=r.order_id
          WHERE r.order_id=oi.order_id AND r.status IN ('pending','succeeded')
            AND (r.status<>'succeeded' OR r.settled_at IS NULL OR l.amount_minor IS NULL OR l.cash_minor<>r.amount_cents
              OR l.amount_minor<>COALESCE((SELECT SUM(a.buyer_portion_minor) FROM marketplace_refund_item_allocations a WHERE a.refund_id=r.id),0)))
        -- Cost audit 2026-11-13 item 15: a program flagged as missing its
        -- rate (commission_rate_missing_at set) is never re-selected while
        -- the rate is still NULL; setting a rate re-enables it without any
        -- marker cleanup, so the predicate checks both columns.
        AND NOT EXISTS (
          SELECT 1 FROM affiliate_programs ap_flagged
          WHERE ap_flagged.id = ap.id
            AND ap_flagged.commission_rate IS NULL
            AND ap_flagged.commission_rate_missing_at IS NOT NULL
        )
      -- G15-A14 (D-915): oldest-first, so a backlog over the 1,000-row
      -- cap drains in order instead of starving the oldest lines
      -- forever while the newest keep processing.
      ORDER BY mo.created_at ASC
      LIMIT 1000
    `);

    logger.info('Found commissions to process', { count: commissionsToProcess.rows.length });

    for (const row of commissionsToProcess.rows) {
      try {
        // Oct 30 item 17: a program with a NULL rate used to throw in
        // commissionCentsForSale on every nightly run, logging forever
        // with no incident while the NOT EXISTS check kept re-selecting
        // the row. Skip it with a deduped incident per program instead.
        // Cost audit 2026-11-13 item 15: persist the skip as a marker on
        // the program row so the next run never selects it again while
        // the rate is still NULL (the select above excludes flagged
        // programs). The marker is only set while the rate is NULL, so
        // an admin setting a rate re-enables the program even with a
        // stale marker timestamp.
        if (row.affiliate_program_id && row.commission_rate == null) {
          logger.warn('Skipping commission for affiliate program with no rate', {
            orderId: row.order_id,
            affiliateProgramId: row.affiliate_program_id,
          });
          try {
            await pool.query(
              `UPDATE affiliate_programs SET commission_rate_missing_at = NOW(), updated_at = NOW()
                WHERE id = $1 AND commission_rate IS NULL AND commission_rate_missing_at IS NULL`,
              [row.affiliate_program_id]
            );
          } catch (markerError) {
            logger.error('Affiliate null-rate skip marker could not be recorded', { error: markerError.message });
          }
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'affiliate_program_missing_commission_rate',
              severity: 'high',
              message: `Affiliate program ${row.affiliate_program_id} has no commission rate; its commissions are skipped`,
              dedupeKey: `affiliate-program-null-rate:${row.affiliate_program_id}`,
              details: { affiliateProgramId: row.affiliate_program_id, orderId: row.order_id },
            });
          } catch (incidentError) {
            logger.error('Affiliate null-rate incident could not be recorded', { error: incidentError.message });
          }
          continue;
        }
        // G15-B1 (D-901): commission is based on the fulfilled share,
        // not the full line total. Nothing is created while nothing is
        // fulfilled — a later run picks the line up once fulfillment is
        // recorded, because the NOT EXISTS guard only blocks when a
        // non-void commission already exists for the line.
        const fulfilledSale = Math.max(0, fulfilledSaleCents(row.total_price_cents, row.fulfilled_quantity, row.quantity)-Number(row.returned_gross_minor||0));
        if (fulfilledSale === 0) {
          logger.debug('Skipping commission for unfulfilled line', {
            orderId: row.order_id,
            productId: row.product_id,
            affiliateProgramId: row.affiliate_program_id,
          });
          continue;
        }
        const commissionCents = commissionCentsForSale(fulfilledSale, row.commission_rate);

        // Create commission record
        if (row.affiliate_program_id) {
          const inserted = await pool.query(
            `INSERT INTO affiliate_commissions
             (order_id, affiliate_program_id, product_id, commission_cents, commission_rate, product_sale_amount_cents, status, attribution_kind,order_item_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'referrer',$8)
             ON CONFLICT (order_id, product_id) WHERE status <> 'void' AND legacy_duplicate = FALSE DO NOTHING`,
            [
              row.order_id,
              row.affiliate_program_id,
              row.product_id,
              commissionCents,
              row.commission_rate,
              fulfilledSale,
              'pending',row.order_item_id
            ]
          );

          // Track conversion only for the run that actually created the row.
          if (row.affiliate_link_id && inserted.rowCount > 0) {
            await pool.query(
              `UPDATE affiliate_links_log
               SET conversions = conversions + 1, confirmed_conversions = confirmed_conversions + 1
               WHERE id = $1`,
              [row.affiliate_link_id]
            );
          }

          logger.debug('Commission created', {
            orderId: row.order_id,
            affiliateId: row.affiliate_program_id,
            commission: commissionCents
          });
        }
      } catch (error) {
        logger.error('Error processing individual commission', { error, orderId: row.order_id });
        continue;
      }
    }

    // Group 15 Slice 6c (D-823): convert referral attributions whose
    // referred helper has now earned their first commission. The sweep
    // only touches pending rows and is idempotent, so a failed sweep is
    // retried by the next nightly run instead of failing the batch:
    // a conversion is a record, never a payout, and must not take the
    // commission batch down with it.
    try {
      const converted = await require('../services/affiliateReferralLinks').convertReferralAttributions(pool);
      if (converted > 0) {
        logger.info('Referral attributions converted', { converted });
      }
    } catch (sweepError) {
      logger.error('Referral attribution conversion sweep failed; pending attributions stay pending for the next run', { error: sweepError.message });
    }

    // Auto-confirm old pending commissions (30+ days), but never confirm
    // a commission whose order stopped being payable: a refunded or
    // cancelled order, any succeeded refund row against it, or an open or
    // lost Stripe dispute on the order's charge. A won dispute keeps the
    // money, so it does not block; a charge_refunded dispute returned the
    // money, so it blocks like a refund. The dispute link runs through
    // marketplace_transactions.payment_intent_id because no dispute path
    // marks a marketplace order refunded (Oct 30 item 4, chargeback half).
    // Checked at confirm time, not just at creation, because an order can
    // be refunded or disputed after its commission is created.
    const confirmedCount = await pool.query(
      `UPDATE affiliate_commissions
       SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP
       WHERE status = 'pending'
       AND attribution_kind IS DISTINCT FROM 'legacy_buyer_rebate'
       AND created_at < NOW() - INTERVAL '30 days'
       AND NOT EXISTS (
         SELECT 1 FROM affiliate_payouts ap
         WHERE ap.id = affiliate_commissions.payout_id
       )
       AND NOT EXISTS (
         SELECT 1 FROM marketplace_orders mo
         WHERE mo.id = affiliate_commissions.order_id
           AND mo.status IN ('refunded', 'cancelled')
       )
       AND marketplace_affiliate_kept_minor(affiliate_commissions.id)>0
       AND NOT EXISTS (
         SELECT 1 FROM marketplace_transactions mt
         JOIN stripe_chargebacks sc
           ON sc.stripe_payment_intent_id = mt.payment_intent_id
         WHERE mt.order_id = affiliate_commissions.order_id
           AND sc.stripe_status IN (
             'needs_response', 'warning_needs_response',
             'under_review', 'warning_under_review',
             'lost', 'charge_refunded'
           )
       )`
    );

    logger.info('Affiliate commission batch job completed', {
      processed: commissionsToProcess.rows.length,
      confirmed: confirmedCount.rowCount
    });
  } catch (error) {
    logger.error('Affiliate commission batch job failed', { error });
    // Oct 30 item 8: the old log-only catch made a failed money job
    // invisible to every incident surface, because the fenced caller then
    // always reported success. Record a deduped incident and rethrow so
    // the failure is visible and the run is not reported as success.
    try {
      await require('../services/incidentStore').recordIncident({
        type: 'affiliate_commission_batch_failed',
        severity: 'high',
        message: 'Affiliate commission batch job failed',
        dedupeKey: 'affiliate-commission-batch-failed',
        details: { error: error.message },
      });
    } catch (incidentError) {
      logger.error('Affiliate commission batch incident could not be recorded', { error: incidentError.message });
    }
    throw error;
  }
}

/**
 * Start the affiliate commission batch job
 * Runs daily at 1 AM UTC
 */
function startAffiliateCommissionBatchJob() {
  const cron = require('node-cron');
  let stopped = false;

  // Run once at startup after a delay (catch-up for downtime). The batch
  // rethrows on failure (Oct 30 item 8), so the timer and the cron
  // callback both log a failed run instead of an unhandled rejection.
  const startupTimer = setTimeout(() => {
    if (!stopped) {
      processAffiliateCommissionBatch().catch((error) => {
        logger.error('Affiliate commission batch startup run failed', { error: error.message });
      });
    }
  }, 60000); // Wait 1 minute

  // Background-jobs audit (finding J4): the old hand-rolled setTimeout
  // chain re-armed as completion + 24h, so every run's duration permanently
  // shifted the next run later ("1 AM UTC" was only true on first boot).
  // node-cron pins the run to 01:00 UTC daily. Overlap is impossible: the
  // batch itself runs under the fenced job lock, so a slow run makes the
  // next tick skip instead of double-running.
  const task = cron.schedule('0 1 * * *', () => {
    if (!stopped) {
      processAffiliateCommissionBatch().catch((error) => {
        logger.error('Affiliate commission batch run failed', { error: error.message });
      });
    }
  }, { timezone: 'UTC' });
  logger.info('Affiliate commission batch scheduled', { cron: '0 1 * * *', timezone: 'UTC' });

  return {
    stop() {
      stopped = true;
      clearTimeout(startupTimer);
      task.stop();
    },
  };
}

module.exports = {
  JOB_NAME,
  commissionCentsForSale,
  fulfilledSaleCents,
  processAffiliateCommissionBatch,
  runAffiliateCommissionBatch,
  startAffiliateCommissionBatchJob
};
