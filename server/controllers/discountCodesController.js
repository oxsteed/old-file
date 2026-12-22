const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const promoRedemption = require('../services/promoRedemptionService');

async function createDiscountCode(req, res, next) {
  try {
    const {
      code,
      description,
      discount_type,
      discount_amount,
      max_discount_cents,
      usage_limit,
      min_order_cents,
      max_order_cents,
      applicable_categories,
      applicable_products,
      start_date,
      end_date,
      per_user_limit,
      currency_code,
      applicable_surfaces
    } = req.body;

    const userId = req.user?.id;
    if (!userId) throw new AppError('Unauthorized', 401, 'auth_error');

    // Validation
    const errors = {};

    if (!code || typeof code !== 'string' || code.trim().length === 0) {
      errors.code = 'Required string';
    } else if (code.trim().length > 50) {
      errors.code = 'Maximum 50 characters';
    }

    if (!discount_type || !['percentage', 'fixed_cents'].includes(discount_type)) {
      errors.discount_type = 'Must be "percentage" or "fixed_cents"';
    }

    if (!discount_amount || discount_amount <= 0) {
      errors.discount_amount = 'Must be positive';
    }

    if (discount_type === 'percentage' && discount_amount > 100) {
      errors.discount_amount = 'Percentage cannot exceed 100';
    }

    const intOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
    for (const [field, value] of [['usage_limit', usage_limit], ['per_user_limit', per_user_limit],
      ['min_order_cents', min_order_cents], ['max_order_cents', max_order_cents], ['max_discount_cents', max_discount_cents]]) {
      const n = intOrNull(value);
      if (n !== null && (!Number.isSafeInteger(n) || n < 0)) errors[field] = 'Must be a non-negative integer';
    }
    if (discount_type === 'fixed_cents' && discount_amount && !Number.isSafeInteger(Number(discount_amount))) {
      errors.discount_amount = 'Fixed discounts are integer cents';
    }
    if (currency_code != null && currency_code !== '' && !/^[A-Za-z]{3}$/.test(String(currency_code))) {
      errors.currency_code = 'Must be a 3-letter ISO currency';
    }
    let surfaces = null;
    if (applicable_surfaces != null) {
      if (!Array.isArray(applicable_surfaces) || applicable_surfaces.length === 0
        || applicable_surfaces.some((x) => !promoRedemption.SURFACES.includes(x))) {
        errors.applicable_surfaces = `Must be a non-empty subset of ${promoRedemption.SURFACES.join(', ')}`;
      } else {
        surfaces = [...new Set(applicable_surfaces)];
      }
    }

    if (Object.keys(errors).length > 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', errors);
    }

    const result = await pool.query(
      `INSERT INTO discount_codes
       (code, description, discount_type, discount_amount, max_discount_cents, usage_limit,
        min_order_cents, max_order_cents, applicable_categories, applicable_products,
        start_date, end_date, created_by, status, per_user_limit, currency_code, applicable_surfaces)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       RETURNING *`,
      [
        code.toUpperCase().trim(),
        description || null,
        discount_type,
        discount_amount,
        max_discount_cents || null,
        usage_limit || null,
        min_order_cents || 0,
        max_order_cents || null,
        applicable_categories || null,
        applicable_products || null,
        start_date || null,
        end_date || null,
        userId,
        'active',
        intOrNull(per_user_limit),
        currency_code ? String(currency_code).toUpperCase() : null,
        surfaces
      ]
    );

    logger.info('Discount code created', { codeId: result.rows[0].id, code });

    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
}

async function updateDiscountCode(req, res, next) {
  try {
    const { codeId } = req.params;
    const { status, usage_limit, end_date, per_user_limit } = req.body;

    const code = await pool.query(
      'SELECT * FROM discount_codes WHERE id = $1',
      [codeId]
    );

    if (!code.rows.length) throw new AppError('Discount code not found', 404, 'not_found');

    const updates = [];
    const values = [codeId];
    let paramCount = 2;

    if (status !== undefined && ['active', 'inactive', 'expired'].includes(status)) {
      updates.push(`status = $${paramCount}`);
      values.push(status);
      paramCount++;
    }

    if (usage_limit !== undefined) {
      updates.push(`usage_limit = $${paramCount}`);
      values.push(usage_limit);
      paramCount++;
    }

    if (per_user_limit !== undefined) {
      const n = per_user_limit === null || per_user_limit === '' ? null : Number(per_user_limit);
      if (n !== null && (!Number.isSafeInteger(n) || n < 0)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { per_user_limit: 'Must be a non-negative integer' });
      }
      updates.push(`per_user_limit = $${paramCount}`);
      values.push(n);
      paramCount++;
    }

    if (end_date !== undefined) {
      updates.push(`end_date = $${paramCount}`);
      values.push(end_date);
      paramCount++;
    }

    if (updates.length === 0) return res.json({ success: true, data: code.rows[0] });

    updates.push('updated_at = CURRENT_TIMESTAMP');
    const result = await pool.query(
      `UPDATE discount_codes SET ${updates.join(', ')} WHERE id = $1 RETURNING *`,
      values
    );

    logger.info('Discount code updated', { codeId });

    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    next(error);
  }
}

async function getDiscountCodes(req, res, next) {
  try {
    const { status, skip = 0, limit = 50 } = req.query;

    let query = 'SELECT * FROM discount_codes WHERE 1=1';
    const params = [];

    if (status) {
      query += ` AND status = $${params.length + 1}`;
      params.push(status);
    }

    query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, skip);

    const codes = await pool.query(query, params);

    res.json({
      success: true,
      data: codes.rows
    });
  } catch (error) {
    next(error);
  }
}

async function getDiscountStats(req, res, next) {
  try {
    // D-2477/D-2580: operator stats read the redemption ledger net
    // of pro-rated reversals (redeemed only, split by who funded
    // it) plus the legacy cart history; reserved rows and the
    // reversed share are not discount given, and the held dispute
    // share is reported separately from the final reversal.
    const { rows: [stats] } = await pool.query(`
      SELECT
        (SELECT COUNT(*)::INT FROM discount_codes) AS total_codes,
        (SELECT COUNT(*)::INT FROM discount_codes WHERE status = 'active') AS active_codes,
        (SELECT COALESCE(SUM(usage_count), 0)::BIGINT FROM discount_codes) AS total_uses,
        (SELECT COALESCE(SUM(discount_applied_cents), 0)::BIGINT
           FROM order_discount_history) AS legacy_discount_given_cents,
        (SELECT COALESCE(SUM(discount_cents - reversed_cents), 0)::BIGINT FROM promo_redemptions
          WHERE status = 'redeemed') AS redeemed_discount_cents,
        (SELECT COALESCE(SUM(discount_cents), 0)::BIGINT FROM promo_redemptions
          WHERE status = 'redeemed') AS gross_redeemed_discount_cents,
        (SELECT COALESCE(SUM(reversed_cents), 0)::BIGINT FROM promo_redemptions
          WHERE status = 'redeemed') AS reversed_discount_cents,
        (SELECT COALESCE(SUM(GREATEST(held_reversed_cents - final_reversed_cents, 0)), 0)::BIGINT
           FROM promo_redemptions WHERE status <> 'reversed') AS dispute_held_cents,
        (SELECT COUNT(*)::INT FROM promo_redemptions
          WHERE status = 'redeemed' AND reversed_cents > 0) AS partially_reversed_redemptions,
        (SELECT COALESCE(SUM(discount_cents - reversed_cents), 0)::BIGINT FROM promo_redemptions
          WHERE status = 'redeemed' AND funded_by = 'platform') AS platform_funded_cents,
        (SELECT COALESCE(SUM(discount_cents - reversed_cents), 0)::BIGINT FROM promo_redemptions
          WHERE status = 'redeemed' AND funded_by = 'restaurant') AS restaurant_funded_cents,
        (SELECT COUNT(*)::INT FROM promo_redemptions WHERE status = 'reserved') AS reserved_redemptions,
        (SELECT COUNT(*)::INT FROM promo_redemptions
          WHERE status = 'reserved' AND reference_id LIKE 'manual-proof:%') AS manual_proof_reserved_redemptions
    `);

    // D-2583: money totals are also broken out per currency; the
    // legacy all-currency sums above stay for compatibility but no
    // surface should present them as one currency's money.
    const { rows: byCurrency } = await pool.query(`
      SELECT currency_code,
        COALESCE(SUM(discount_cents - reversed_cents) FILTER (WHERE status = 'redeemed'), 0)::BIGINT AS net_redeemed_cents,
        COALESCE(SUM(discount_cents) FILTER (WHERE status = 'redeemed'), 0)::BIGINT AS gross_redeemed_cents,
        COALESCE(SUM(reversed_cents) FILTER (WHERE status = 'redeemed'), 0)::BIGINT AS reversed_cents,
        COALESCE(SUM(GREATEST(held_reversed_cents - final_reversed_cents, 0))
          FILTER (WHERE status <> 'reversed'), 0)::BIGINT AS dispute_held_cents,
        COALESCE(SUM(discount_cents - reversed_cents)
          FILTER (WHERE status = 'redeemed' AND funded_by = 'platform'), 0)::BIGINT AS platform_funded_cents,
        COALESCE(SUM(discount_cents - reversed_cents)
          FILTER (WHERE status = 'redeemed' AND funded_by = 'restaurant'), 0)::BIGINT AS restaurant_funded_cents
      FROM promo_redemptions GROUP BY currency_code ORDER BY currency_code`);
    res.json({
      success: true,
      data: { ...stats, by_currency: byCurrency }
    });
  } catch (error) {
    next(error);
  }
}

async function getDiscountCodeUsage(req, res, next) {
  try {
    const { codeId } = req.params;

    // Checkout redemptions (decision 2) live in promo_redemptions; legacy
    // cart applications stay in order_discount_history.
    const usage = await pool.query(
      `SELECT
        dc.id, dc.code, dc.usage_count, dc.usage_limit, dc.per_user_limit,
        (SELECT COUNT(*)::INT FROM order_discount_history odh WHERE odh.discount_code_id = dc.id) AS applied_count,
        (SELECT COALESCE(SUM(odh.discount_applied_cents), 0)::BIGINT FROM order_discount_history odh
          WHERE odh.discount_code_id = dc.id) AS total_discount_given_cents,
        COALESCE((SELECT jsonb_object_agg(x.surface, x.stats) FROM (
          SELECT pr.surface, jsonb_build_object(
                   'redeemed', COUNT(*) FILTER (WHERE pr.status = 'redeemed'),
                   'reserved', COUNT(*) FILTER (WHERE pr.status = 'reserved'),
                   'reversed', COUNT(*) FILTER (WHERE pr.status = 'reversed'),
                   'partially_reversed', COUNT(*) FILTER (WHERE pr.status = 'redeemed' AND pr.reversed_cents > 0),
                   'discount_cents_by_currency', (
                     SELECT COALESCE(jsonb_object_agg(c.currency_code, c.cents), '{}'::jsonb) FROM (
                       SELECT p2.currency_code, SUM(p2.discount_cents - p2.reversed_cents)::BIGINT AS cents
                         FROM promo_redemptions p2
                        WHERE p2.discount_code_id = dc.id AND p2.surface = pr.surface AND p2.status = 'redeemed'
                        GROUP BY 1) c),
                   'reversed_cents_by_currency', (
                     SELECT COALESCE(jsonb_object_agg(c.currency_code, c.cents), '{}'::jsonb) FROM (
                       SELECT p2.currency_code, SUM(p2.reversed_cents)::BIGINT AS cents
                         FROM promo_redemptions p2
                        WHERE p2.discount_code_id = dc.id AND p2.surface = pr.surface AND p2.status = 'redeemed'
                        GROUP BY 1) c)) AS stats
            FROM promo_redemptions pr WHERE pr.discount_code_id = dc.id GROUP BY pr.surface) x), '{}'::jsonb)
          AS checkout_redemptions
       FROM discount_codes dc
       WHERE dc.id = $1`,
      [codeId]
    );

    if (!usage.rows.length) throw new AppError('Discount code not found', 404, 'not_found');

    res.json({
      success: true,
      data: usage.rows[0]
    });
  } catch (error) {
    next(error);
  }
}

// D-2583: the append-only adjustment ledger is the operator audit
// trail for partial refunds, dispute holds/reinstatements, and
// manual-proof reserves. Read-only, bounded, newest first; amounts
// stay in their own currency and are never summed across currencies
// here (the page groups by the currency on each row).
async function getPromoAdjustments(req, res, next) {
  try {
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit || '50'), 10) || 50));
    const offset = Math.max(0, Number.parseInt(String(req.query.offset || '0'), 10) || 0);
    const kind = typeof req.query.kind === 'string' && req.query.kind ? req.query.kind : null;
    const { rows } = await pool.query(
      `SELECT a.id, a.redemption_id, a.kind, a.amount_cents,
              a.cumulative_reversed_cents, a.final_reversed_cents,
              a.held_reversed_cents, a.cumulative_value_cents,
              a.original_value_cents, a.currency_code, a.reason,
              a.source_reference, a.actor_user_id, a.created_at,
              pr.code, pr.surface, pr.reference_id, pr.status AS redemption_status,
              pr.discount_cents, pr.reversed_cents, pr.funded_by, pr.dispute_state
         FROM promo_redemption_adjustments a
         JOIN promo_redemptions pr ON pr.id = a.redemption_id
        WHERE ($1::TEXT IS NULL OR a.kind = $1)
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $2 OFFSET $3`,
      [kind, limit, offset]);
    res.json({ success: true, data: rows, limit, offset });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createDiscountCode,
  updateDiscountCode,
  getDiscountCodes,
  getDiscountStats,
  getDiscountCodeUsage,
  getPromoAdjustments
};
