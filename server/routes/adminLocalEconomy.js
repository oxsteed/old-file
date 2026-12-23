'use strict';

/**
 * Local Economy Backbone P1+P2+P3+remainder admin registry.
 * Mounted at /api/admin/local-economy behind requireAdmin plus the
 * manage_operations grant. This is where towns, operators, facilities,
 * offerings, tariffs, subsidies and stock are created and opened; the
 * resident surface only ever projects orderable rows, so nothing here
 * becomes visible until operator credential + facility + offering state
 * all say it can actually complete.
 */

const router = require('express').Router();
const pool = require('../db');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const svc = require('../services/localEconomyService');

router.use(requireAdmin, requirePermission('manage_operations'));

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof svc.LocalEconomyError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      if (err.code === '23505') {
        return res.status(409).json({ error: 'That record already exists', code: 'duplicate' });
      }
      if (err.code === '23503') {
        return res.status(400).json({ error: 'A referenced record does not exist', code: 'bad_reference' });
      }
      return next(err);
    }
  };
}

router.get('/overview', handle(async (req, res) => {
  const [towns, operators, facilities, offerings, tickets, charges,
    alerts, marketPrices, milestoneCounts, partnerGrants, carePlanCounts,
    savingsCounts, disasterCounts, remainderCounts, disputedWithdrawals,
    settlementBatches, lots, stockItems, settlementLines] = await Promise.all([
    pool.query('SELECT * FROM le_towns ORDER BY created_at DESC LIMIT 200'),
    pool.query('SELECT * FROM le_operators ORDER BY created_at DESC LIMIT 200'),
    pool.query('SELECT * FROM le_facilities ORDER BY created_at DESC LIMIT 200'),
    pool.query('SELECT * FROM le_service_offerings ORDER BY created_at DESC LIMIT 200'),
    pool.query(
      `SELECT status, COUNT(*)::int AS n FROM le_tickets GROUP BY status`),
    pool.query(
      `SELECT status, currency_code, COUNT(*)::int AS n,
              COALESCE(SUM(due_minor), 0)::bigint AS due_minor
         FROM le_charges GROUP BY status, currency_code`),
    pool.query('SELECT * FROM le_emergency_alerts ORDER BY created_at DESC LIMIT 200'),
    pool.query('SELECT * FROM le_market_prices ORDER BY created_at DESC LIMIT 200'),
    pool.query(
      `SELECT status, COUNT(*)::int AS n
         FROM le_contract_milestones GROUP BY status`),
    pool.query(
      `SELECT g.*, t.name AS town_name, o.name AS operator_name
         FROM le_partner_grants g
         JOIN le_towns t ON t.id = g.town_id
         LEFT JOIN le_operators o ON o.id = g.operator_id
        ORDER BY g.created_at DESC LIMIT 200`),
    pool.query(
      'SELECT status, COUNT(*)::int AS n FROM le_care_plans GROUP BY status'),
    pool.query(
      `SELECT status, currency_code, COUNT(*)::int AS n,
              COALESCE(SUM(saved_minor), 0)::bigint AS saved_minor,
              COALESCE(SUM(target_minor), 0)::bigint AS target_minor
         FROM le_savings_plans GROUP BY status, currency_code`),
    pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM le_alert_acks) AS alert_acks,
         (SELECT COUNT(*)::int FROM le_safety_checkins
           WHERE status = 'needs_help') AS needs_help,
         (SELECT COUNT(*)::int FROM le_offline_submissions
           WHERE status = 'rejected') AS offline_rejected`),
    // Remainder aggregates: counts and money totals only. Document
    // titles/references and referral reasons never reach admin lists.
    pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM le_documents WHERE status = 'active') AS documents,
         (SELECT COUNT(*)::int FROM le_document_shares
           WHERE status = 'active' AND expires_at > NOW()) AS document_shares,
         (SELECT COUNT(*)::int FROM le_referrals WHERE status = 'pending') AS referrals_pending,
         (SELECT COUNT(*)::int FROM le_inventory_lots
           WHERE status = 'active'
             AND expires_on IS NOT NULL AND expires_on < CURRENT_DATE) AS lots_expired,
         (SELECT COUNT(*)::int FROM le_notification_outbox
           WHERE status IN ('pending', 'sending')) AS notifications_pending,
         (SELECT COUNT(*)::int FROM le_notification_outbox
           WHERE status = 'failed') AS notifications_failed,
         (SELECT COUNT(*)::int FROM le_savings_withdrawals
           WHERE status = 'disputed') AS withdrawals_disputed`),
    pool.query(
      `SELECT id, savings_plan_id, facility_id, amount_minor, currency_code,
              status, receipt_ref, created_at
         FROM le_savings_withdrawals WHERE status = 'disputed'
        ORDER BY created_at DESC LIMIT 100`),
    pool.query(
      `SELECT * FROM le_settlement_batches
        ORDER BY created_at DESC LIMIT 100`),
    pool.query(
      `SELECT l.*, st.name AS stock_item_name
         FROM le_inventory_lots l
         JOIN le_stock_items st ON st.id = l.stock_item_id
        ORDER BY l.expires_on NULLS LAST, l.created_at DESC LIMIT 200`),
    pool.query(
      `SELECT st.*, f.name AS facility_name
         FROM le_stock_items st
         JOIN le_facilities f ON f.id = st.facility_id
        ORDER BY st.name LIMIT 200`),
    pool.query(
      `SELECT * FROM le_settlement_lines
        WHERE status = 'pending' ORDER BY created_at DESC LIMIT 100`),
  ]);
  res.json({
    towns: towns.rows,
    operators: operators.rows,
    facilities: facilities.rows,
    offerings: offerings.rows,
    ticketCounts: tickets.rows,
    chargeCounts: charges.rows.map((r) => ({ ...r, due_minor: Number(r.due_minor) })),
    alerts: alerts.rows.map(({ detail_ciphertext, ...row }) => row),
    marketPrices: marketPrices.rows.map((r) => ({
      ...r, price_minor: Number(r.price_minor),
    })),
    milestoneCounts: milestoneCounts.rows,
    partnerGrants: partnerGrants.rows,
    carePlanCounts: carePlanCounts.rows,
    savingsCounts: savingsCounts.rows.map((r) => ({
      ...r, saved_minor: Number(r.saved_minor),
      target_minor: Number(r.target_minor),
    })),
    disasterCounts: disasterCounts.rows[0],
    remainderCounts: remainderCounts.rows[0],
    disputedWithdrawals: disputedWithdrawals.rows.map((r) => ({
      ...r, amount_minor: Number(r.amount_minor),
    })),
    settlementBatches: settlementBatches.rows.map((r) => ({
      ...r,
      collected_minor: Number(r.collected_minor),
      subsidy_receivable_minor: Number(r.subsidy_receivable_minor),
    })),
    lots: lots.rows,
    stockItems: stockItems.rows,
    settlementLines: settlementLines.rows.map((r) => ({
      ...r, amount_minor: Number(r.amount_minor),
    })),
  });
}));

router.post('/towns', handle(async (req, res) => {
  const b = req.body || {};
  const countryCode = String(b.countryCode || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) svc.fail('validation_error', 400, 'countryCode is invalid');
  const slug = svc.requireText(b.slug, 'slug', 80).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) svc.fail('validation_error', 400, 'slug is invalid');
  const { rows } = await pool.query(
    `INSERT INTO le_towns (country_code, region_code, name, slug, timezone, currency_code, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [countryCode, svc.cleanText(b.regionCode, 40), svc.requireText(b.name, 'name', 160),
      slug, svc.cleanText(b.timezone, 80) || 'UTC',
      svc.requireCurrency(b.currencyCode),
      svc.requireEnum(b.status || 'draft', ['draft', 'active', 'emergency', 'archived'], 'status'),
      req.user.id],
  );
  res.status(201).json({ town: rows[0] });
}));

router.post('/operators', handle(async (req, res) => {
  const b = req.body || {};
  const { rows } = await pool.query(
    `INSERT INTO le_operators
       (town_id, user_id, name, kind, status, credential_status, credential_expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [svc.requireUuid(b.townId, 'townId'),
      b.userId ? svc.requireUuid(b.userId, 'userId') : null,
      svc.requireText(b.name, 'name'),
      svc.requireEnum(b.kind, svc.OPERATOR_KINDS, 'kind'),
      svc.requireEnum(b.status || 'pending', ['pending', 'active', 'suspended', 'archived'], 'status'),
      svc.requireEnum(b.credentialStatus || 'unverified', ['unverified', 'verified', 'expired'], 'credentialStatus'),
      b.credentialExpiresAt || null, req.user.id],
  );
  res.status(201).json({ operator: rows[0] });
}));

router.post('/facilities', handle(async (req, res) => {
  const b = req.body || {};
  const { rows } = await pool.query(
    `INSERT INTO le_facilities
       (town_id, operator_id, name, kind, status, opens_minute, closes_minute, capacity, emergency_mode, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [svc.requireUuid(b.townId, 'townId'), svc.requireUuid(b.operatorId, 'operatorId'),
      svc.requireText(b.name, 'name'),
      svc.requireEnum(b.kind, svc.FACILITY_KINDS, 'kind'),
      svc.requireEnum(b.status || 'draft', ['draft', 'open', 'closed', 'emergency', 'archived'], 'status'),
      b.opensMinute ?? null, b.closesMinute ?? null, b.capacity ?? null,
      Boolean(b.emergencyMode), req.user.id],
  );
  res.status(201).json({ facility: rows[0] });
}));

router.post('/offerings', handle(async (req, res) => {
  const b = req.body || {};
  const priceMinor = svc.optionalMinor(b.priceMinor, 'priceMinor');
  const { rows } = await pool.query(
    `INSERT INTO le_service_offerings
       (facility_id, stock_item_id, name, kind, status, price_minor, currency_code,
        requires_consent, requires_appointment, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [svc.requireUuid(b.facilityId, 'facilityId'),
      b.stockItemId ? svc.requireUuid(b.stockItemId, 'stockItemId') : null,
      svc.requireText(b.name, 'name'),
      svc.requireEnum(b.kind, svc.OFFERING_KINDS, 'kind'),
      svc.requireEnum(b.status || 'draft', ['draft', 'active', 'paused', 'archived'], 'status'),
      priceMinor,
      priceMinor === null ? null : svc.requireCurrency(b.currencyCode),
      Boolean(b.requiresConsent), Boolean(b.requiresAppointment), req.user.id],
  );
  res.status(201).json({ offering: rows[0] });
}));

router.post('/tariffs', handle(async (req, res) => {
  const b = req.body || {};
  const unitPriceMinor = svc.optionalMinor(b.unitPriceMinor, 'unitPriceMinor');
  if (unitPriceMinor === null) svc.fail('validation_error', 400, 'unitPriceMinor is required');
  const { rows } = await pool.query(
    `INSERT INTO le_tariffs
       (offering_id, utility_kind, unit_kind, unit_price_minor, currency_code, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [svc.requireUuid(b.offeringId, 'offeringId'),
      b.utilityKind ? svc.requireEnum(b.utilityKind, svc.UTILITY_KINDS, 'utilityKind') : null,
      svc.cleanText(b.unitKind, 40) || 'month', unitPriceMinor,
      svc.requireCurrency(b.currencyCode), req.user.id],
  );
  res.status(201).json({ tariff: rows[0] });
}));

router.post('/subsidies', handle(async (req, res) => {
  const b = req.body || {};
  const percentBps = Number(b.percentBps);
  if (!Number.isSafeInteger(percentBps) || percentBps < 0 || percentBps > 10000) {
    svc.fail('validation_error', 400, 'percentBps must be between 0 and 10000');
  }
  const { rows } = await pool.query(
    `INSERT INTO le_subsidies
       (town_id, name, funder_kind, percent_bps, cap_minor, currency_code, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [svc.requireUuid(b.townId, 'townId'), svc.requireText(b.name, 'name'),
      svc.requireEnum(b.funderKind || 'municipal',
        ['municipal', 'ngo', 'cooperative', 'platform', 'private'], 'funderKind'),
      percentBps, svc.optionalMinor(b.capMinor, 'capMinor'),
      svc.requireCurrency(b.currencyCode),
      svc.requireEnum(b.status || 'draft', ['draft', 'active', 'paused', 'archived'], 'status'),
      req.user.id],
  );
  res.status(201).json({ subsidy: rows[0] });
}));

router.post('/stock', handle(async (req, res) => {
  const b = req.body || {};
  const quantity = Number(b.quantityOnHand ?? 0);
  // D-2904: once lots exist they are the stock truth and the item
  // quantity is their cache; overwriting it here would silently drift
  // from lot truth. Receive or adjust lots instead.
  const { rows: existingItems } = await pool.query(
    `SELECT st.id, st.quantity_on_hand,
            (SELECT COUNT(*)::int FROM le_inventory_lots l
              WHERE l.stock_item_id = st.id) AS lot_count
       FROM le_stock_items st
      WHERE st.facility_id = $1 AND st.item_code = $2`,
    [svc.requireUuid(b.facilityId, 'facilityId'),
      svc.requireText(b.itemCode, 'itemCode', 80)],
  );
  if (existingItems[0] && existingItems[0].lot_count > 0
    && quantity !== Number(existingItems[0].quantity_on_hand)) {
    return res.status(409).json({
      error: 'This stock item is lot-tracked; receive or adjust lots instead of overwriting quantity',
      code: 'stock_lot_tracked',
    });
  }
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    svc.fail('validation_error', 400, 'quantityOnHand must be a non-negative integer');
  }
  const { rows } = await pool.query(
    `INSERT INTO le_stock_items
       (facility_id, item_code, name, quantity_on_hand, unit_kind, cold_chain_required, expires_on, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (facility_id, item_code)
     DO UPDATE SET quantity_on_hand = EXCLUDED.quantity_on_hand,
                   name = EXCLUDED.name, status = EXCLUDED.status,
                   expires_on = EXCLUDED.expires_on, updated_at = NOW()
     RETURNING *`,
    [svc.requireUuid(b.facilityId, 'facilityId'),
      svc.requireText(b.itemCode, 'itemCode', 80), svc.requireText(b.name, 'name'),
      quantity, svc.cleanText(b.unitKind, 40) || 'item',
      Boolean(b.coldChainRequired), b.expiresOn || null,
      svc.requireEnum(b.status || 'active', ['active', 'paused', 'archived'], 'status')],
  );
  res.status(201).json({ stockItem: rows[0] });
}));

const STATUS_TABLES = Object.freeze({
  towns: ['le_towns', ['draft', 'active', 'emergency', 'archived']],
  operators: ['le_operators', ['pending', 'active', 'suspended', 'archived']],
  facilities: ['le_facilities', ['draft', 'open', 'closed', 'emergency', 'archived']],
  offerings: ['le_service_offerings', ['draft', 'active', 'paused', 'archived']],
  subsidies: ['le_subsidies', ['draft', 'active', 'paused', 'archived']],
  alerts: ['le_emergency_alerts', ['draft', 'active', 'resolved', 'archived']],
  'market-prices': ['le_market_prices', ['draft', 'active', 'paused', 'archived']],
  'partner-grants': ['le_partner_grants', ['active', 'revoked']],
});

router.post('/:entity/:id/status', handle(async (req, res) => {
  const entry = STATUS_TABLES[req.params.entity];
  if (!entry) return res.status(404).json({ error: 'Not found', code: 'not_found' });
  const [table, allowed] = entry;
  const status = svc.requireEnum(req.body?.status, allowed, 'status');
  const { rows } = await pool.query(
    `UPDATE ${table} SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [svc.requireUuid(req.params.id, 'id'), status],
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found', code: 'not_found' });
  await svc.audit(pool, {
    actorUserId: req.user.id, entityKind: req.params.entity,
    entityId: rows[0].id, action: `status_${status}`,
  }).catch(() => {});
  const { detail_ciphertext, ...item } = rows[0];
  return res.json({ item });
}));

router.post('/partner-grants', handle(async (req, res) => {
  const b = req.body || {};
  const { rows } = await pool.query(
    `INSERT INTO le_partner_grants
       (user_id, town_id, operator_id, scope, status, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [svc.requireUuid(b.userId, 'userId'), svc.requireUuid(b.townId, 'townId'),
      b.operatorId ? svc.requireUuid(b.operatorId, 'operatorId') : null,
      svc.requireEnum(b.scope, svc.PARTNER_SCOPES, 'scope'),
      svc.requireEnum(b.status || 'active', ['active', 'revoked'], 'status'),
      b.expiresAt || null, req.user.id],
  );
  await svc.audit(pool, {
    actorUserId: req.user.id, entityKind: 'partner_grant',
    entityId: rows[0].id, action: 'granted',
  }).catch(() => {});
  res.status(201).json({ partnerGrant: rows[0] });
}));

router.post('/alerts', handle(async (req, res) => {
  const alert = await svc.createAlert(req.user, req.body || {}, { admin: true });
  const { detail_ciphertext, ...row } = alert;
  res.status(201).json({ alert: row });
}));

router.post('/market-prices', handle(async (req, res) => {
  const price = await svc.createMarketPrice(req.user, req.body || {}, { admin: true });
  res.status(201).json({
    marketPrice: { ...price, price_minor: Number(price.price_minor) },
  });
}));

router.post('/charges', handle(async (req, res) => {
  const charge = await svc.createCharge(req.user, req.body || {}, { admin: true });
  res.status(201).json({ charge });
}));

router.post('/charges/:id/settle-cash', handle(async (req, res) => {
  const result = await svc.settleChargeCash(req.user, req.params.id, req.body || {}, { admin: true });
  res.json({ charge: result.charge, replayed: result.replayed });
}));


// ── Remainder admin: lots, disputed withdrawals, settlement ──────────
router.post('/lots', handle(async (req, res) => {
  const lot = await svc.receiveLot(req.user, req.body || {}, { admin: true });
  res.status(201).json({ lot });
}));

router.post('/lots/:id/adjust', handle(async (req, res) => {
  const lot = await svc.adjustLot(req.user, req.params.id, req.body || {}, { admin: true });
  res.json({ lot });
}));

router.post('/savings-withdrawals/:id/transition', handle(async (req, res) => {
  const result = await svc.transitionWithdrawalOperator(
    req.user, req.params.id, req.body || {}, { admin: true },
  );
  res.json({ withdrawal: result.withdrawal, replayed: result.replayed });
}));

router.post('/savings-withdrawals/:id/resolve', handle(async (req, res) => {
  const withdrawal = await svc.resolveWithdrawalAdmin(
    req.user, req.params.id, req.body || {},
  );
  res.json({ withdrawal });
}));

router.post('/settlement-batches', handle(async (req, res) => {
  const result = await svc.createSettlementBatch(
    req.user, req.body || {}, { admin: true },
  );
  res.status(result.replayed ? 200 : 201).json({
    batch: result.batch, replayed: result.replayed,
  });
}));

router.post('/settlement-batches/:id/approve', handle(async (req, res) => {
  const result = await svc.approveSettlementBatch(
    req.user, req.params.id, { admin: true },
  );
  res.json({ batch: result.batch, replayed: result.replayed });
}));

router.post('/settlement-batches/:id/cancel', handle(async (req, res) => {
  const batch = await svc.cancelSettlementBatch(
    req.user, req.params.id, { admin: true },
  );
  res.json({ batch });
}));

router.post('/settlement-batches/:id/lines', handle(async (req, res) => {
  const result = await svc.createSettlementLine(
    req.user, req.params.id, req.body || {}, { admin: true },
  );
  res.status(result.replayed ? 200 : 201).json({
    line: result.line, replayed: result.replayed,
  });
}));

router.post('/settlement-lines/:id/pay', handle(async (req, res) => {
  const result = await svc.paySettlementLine(
    req.user, req.params.id, req.body || {}, { admin: true },
  );
  res.json({ line: result.line, replayed: result.replayed });
}));

router.post('/settlement-lines/:id/cancel', handle(async (req, res) => {
  const line = await svc.cancelSettlementLine(
    req.user, req.params.id, { admin: true },
  );
  res.json({ line });
}));

module.exports = router;
