'use strict';

/**
 * Local Economy Backbone P1+P2+P3+remainder resident + operator +
 * partner API (D-2900..D-2907: vault, referrals, lots, withdrawals,
 * settlement).
 * Mounted at /api/local-economy behind the localEconomy invite-only
 * feature gate (featureAccessGate) and authenticate on every route.
 * Admin registry management lives in routes/adminLocalEconomy.js.
 */

const router = require('express').Router();
const pool = require('../db');
const { authenticate } = require('../middleware/auth');
const svc = require('../services/localEconomyService');

router.use(authenticate);

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof svc.LocalEconomyError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return next(err);
    }
  };
}

const appointmentView = (row) => ({
  id: row.id, offeringId: row.offering_id, facilityId: row.facility_id,
  slotId: row.slot_id, status: row.status, quantity: row.quantity || 1,
  reason: svc.decryptDetail('le_appointments', 'reason_ciphertext', row.user_id, row.reason_ciphertext),
  createdAt: row.created_at,
});
const ticketView = (row, { withDetail = true } = {}) => ({
  id: row.id, facilityId: row.facility_id, offeringId: row.offering_id,
  meterAccountId: row.meter_account_id, kind: row.kind,
  priority: row.priority, status: row.status,
  detail: withDetail
    ? svc.decryptDetail('le_tickets', 'detail_ciphertext', row.user_id, row.detail_ciphertext)
    : null,
  createdAt: row.created_at, updatedAt: row.updated_at,
});
const chargeView = (row) => ({
  id: row.id, offeringId: row.offering_id, facilityId: row.facility_id,
  meterAccountId: row.meter_account_id, appointmentId: row.appointment_id,
  milestoneId: row.milestone_id || null,
  savingsPlanId: row.savings_plan_id || null,
  savingsMinor: Number(row.savings_minor || 0),
  kind: row.kind, amountMinor: Number(row.amount_minor),
  subsidyMinor: Number(row.subsidy_minor), dueMinor: Number(row.due_minor),
  currencyCode: row.currency_code, status: row.status,
  settlementKind: row.settlement_kind, settledAt: row.settled_at,
  createdAt: row.created_at,
});
const milestoneView = (row) => ({
  id: row.id, offeringId: row.offering_id, facilityId: row.facility_id,
  chargeId: row.charge_id, amountMinor: Number(row.amount_minor),
  currencyCode: row.currency_code, status: row.status, dueOn: row.due_on,
  detail: svc.decryptDetail('le_contract_milestones', 'detail_ciphertext', row.user_id, row.detail_ciphertext),
  confirmedAt: row.confirmed_at, createdAt: row.created_at,
});
const alertView = (row) => ({
  id: row.id, townId: row.town_id, facilityId: row.facility_id,
  kind: row.kind, severity: row.severity, status: row.status,
  title: row.title, startsAt: row.starts_at, endsAt: row.ends_at,
  createdAt: row.created_at,
});
const carePlanView = (row) => ({
  id: row.id, offeringId: row.offering_id, facilityId: row.facility_id,
  chargeId: row.charge_id, status: row.status, reviewOn: row.review_on,
  needs: svc.decryptDetail('le_care_plans', 'needs_ciphertext', row.user_id, row.needs_ciphertext),
  createdAt: row.created_at,
});
const savingsPlanView = (row) => ({
  id: row.id, offeringId: row.offering_id, facilityId: row.facility_id,
  targetMinor: Number(row.target_minor), savedMinor: Number(row.saved_minor),
  currencyCode: row.currency_code, status: row.status,
  createdAt: row.created_at,
});
const checkinView = (row) => ({
  id: row.id, townId: row.town_id, alertId: row.alert_id,
  status: row.status,
  detail: svc.decryptDetail('le_safety_checkins', 'detail_ciphertext', row.user_id, row.detail_ciphertext),
  createdAt: row.created_at,
});
const meterView = (row) => ({
  id: row.id, facilityId: row.facility_id, offeringId: row.offering_id,
  utilityKind: row.utility_kind, meterRefLast4: row.meter_ref_last4,
  status: row.status, balanceMinor: Number(row.balance_minor),
  currencyCode: row.currency_code, shutoffProtected: Boolean(row.shutoff_protected),
  createdAt: row.created_at,
});

const documentView = (row) => ({
  id: row.id, kind: row.kind, status: row.status,
  title: svc.decryptDetail('le_documents', 'title_ciphertext', row.user_id, row.title_ciphertext),
  reference: svc.decryptDetail('le_documents', 'reference_ciphertext', row.user_id, row.reference_ciphertext),
  expiresOn: row.expires_on, createdAt: row.created_at,
});
const documentShareView = (row) => ({
  id: row.id, documentId: row.document_id, facilityId: row.facility_id,
  facilityName: row.facility_name || null,
  documentKind: row.document_kind || null,
  scope: row.scope, status: row.status, expiresAt: row.expires_at,
  createdAt: row.created_at,
});
const referralView = (row) => ({
  id: row.id, kind: row.kind, status: row.status,
  sourceFacilityId: row.source_facility_id,
  destinationOfferingId: row.destination_offering_id,
  destinationFacilityId: row.destination_facility_id,
  destinationFacilityName: row.destination_facility_name || null,
  documentId: row.document_id,
  transportNeeded: Boolean(row.transport_needed),
  reason: svc.decryptDetail('le_referrals', 'reason_ciphertext', row.user_id, row.reason_ciphertext),
  createdAt: row.created_at, updatedAt: row.updated_at,
});
const lotView = (row) => ({
  id: row.id, stockItemId: row.stock_item_id, facilityId: row.facility_id,
  stockItemName: row.stock_item_name || null,
  lotCode: row.lot_code,
  quantityReceived: Number(row.quantity_received),
  quantityOnHand: Number(row.quantity_on_hand),
  expiresOn: row.expires_on, coldChainOk: Boolean(row.cold_chain_ok),
  status: row.status, createdAt: row.created_at,
});
const withdrawalView = (row) => ({
  id: row.id, savingsPlanId: row.savings_plan_id,
  facilityId: row.facility_id, amountMinor: Number(row.amount_minor),
  currencyCode: row.currency_code, status: row.status,
  receiptRef: row.receipt_ref, attestedAt: row.attested_at,
  createdAt: row.created_at, updatedAt: row.updated_at,
});
const settlementBatchView = (row) => ({
  id: row.id, facilityId: row.facility_id, operatorId: row.operator_id,
  currencyCode: row.currency_code,
  periodStart: row.period_start, periodEnd: row.period_end,
  collectedMinor: Number(row.collected_minor),
  subsidyReceivableMinor: Number(row.subsidy_receivable_minor),
  chargeCount: Number(row.charge_count), status: row.status,
  createdAt: row.created_at,
});
const settlementLineView = (row) => ({
  id: row.id, batchId: row.batch_id, facilityId: row.facility_id,
  kind: row.kind, payeeUserId: row.payee_user_id,
  amountMinor: Number(row.amount_minor), currencyCode: row.currency_code,
  status: row.status, receiptRef: row.receipt_ref,
  attestedAt: row.attested_at, createdAt: row.created_at,
});

// ── Resident directory (orderable-only, page-honest) ──────────────────
router.get('/towns', handle(async (req, res) => {
  res.json({ items: await svc.listTowns() });
}));

router.get('/directory', handle(async (req, res) => {
  res.json({
    items: await svc.listDirectory({
      townId: req.query.townId || null,
      kind: req.query.kind || null,
      countryCode: req.query.countryCode || null,
    }),
  });
}));

router.get('/offerings/:id/slots', handle(async (req, res) => {
  const offeringId = svc.requireUuid(req.params.id, 'offeringId');
  const { rows } = await pool.query(
    `SELECT sl.id, sl.starts_at, sl.ends_at, sl.capacity, sl.booked_count
       FROM le_capacity_slots sl
       JOIN le_service_offerings s ON s.id = sl.offering_id
       JOIN le_facilities f ON f.id = s.facility_id
       JOIN le_operators o ON o.id = f.operator_id
       JOIN le_towns t ON t.id = f.town_id
       LEFT JOIN le_stock_items st ON st.id = s.stock_item_id
      WHERE sl.offering_id = $1 AND sl.status = 'open'
        AND sl.starts_at > NOW() AND sl.booked_count < sl.capacity
        AND ${svc.ORDERABLE_SQL}
      ORDER BY sl.starts_at LIMIT 100`,
    [offeringId],
  );
  res.json({
    items: rows.map((r) => ({
      id: r.id, startsAt: r.starts_at, endsAt: r.ends_at,
      remaining: r.capacity - r.booked_count,
    })),
  });
}));

// ── Resident records (always scoped to the caller) ────────────────────
router.get('/me/appointments', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_appointments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(appointmentView) });
}));

router.post('/appointments', handle(async (req, res) => {
  const result = await svc.bookAppointment(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    appointment: appointmentView(result.appointment),
    charge: result.charge ? chargeView(result.charge) : null,
    replayed: result.replayed,
  });
}));

router.post('/appointments/:id/cancel', handle(async (req, res) => {
  const appointment = await svc.cancelAppointment(req.user, req.params.id);
  res.json({ appointment: appointmentView(appointment) });
}));

router.get('/me/tickets', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_tickets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map((r) => ticketView(r)) });
}));

router.post('/tickets', handle(async (req, res) => {
  const result = await svc.createTicket(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    ticket: ticketView(result.ticket), replayed: result.replayed,
  });
}));

router.post('/tickets/:id/cancel', handle(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE le_tickets SET status = 'cancelled', updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status IN ('open', 'assigned')
      RETURNING *`,
    [svc.requireUuid(req.params.id, 'ticketId'), req.user.id],
  );
  if (!rows[0]) return res.status(404).json({ error: 'Ticket not found or already closed', code: 'not_found' });
  return res.json({ ticket: ticketView(rows[0]) });
}));

router.get('/me/meter-accounts', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_meter_accounts WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(meterView) });
}));

router.post('/meter-accounts', handle(async (req, res) => {
  const result = await svc.requestMeterAccount(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    account: meterView(result.account), replayed: result.replayed,
  });
}));

router.get('/me/charges', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_charges WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(chargeView) });
}));

router.get('/me/consents', handle(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, offering_id, consent_kind, consent_version_code, status,
            granted_at, revoked_at
       FROM le_consent_records WHERE user_id = $1
      ORDER BY created_at DESC LIMIT 100`,
    [req.user.id],
  );
  res.json({
    items: rows.map((r) => ({
      id: r.id, offeringId: r.offering_id, kind: r.consent_kind,
      version: r.consent_version_code, status: r.status,
      grantedAt: r.granted_at, revokedAt: r.revoked_at,
    })),
  });
}));

router.post('/consents/:id/revoke', handle(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE le_consent_records
        SET status = 'revoked', revoked_at = NOW()
      WHERE id = $1 AND user_id = $2 AND status = 'granted' RETURNING id`,
    [svc.requireUuid(req.params.id, 'consentId'), req.user.id],
  );
  if (!rows[0]) return res.status(404).json({ error: 'Consent not found', code: 'not_found' });
  return res.json({ revoked: true });
}));

// ── P2 resident: alerts, market prices, contract milestones ───────────
router.get('/alerts', handle(async (req, res) => {
  res.json({ items: await svc.listAlerts({ townId: req.query.townId || null }) });
}));

router.get('/market-prices', handle(async (req, res) => {
  res.json({ items: await svc.listMarketPrices({ townId: req.query.townId || null }) });
}));

router.get('/me/milestones', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_contract_milestones WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(milestoneView) });
}));

router.post('/milestones', handle(async (req, res) => {
  const result = await svc.createMilestone(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    milestone: milestoneView(result.milestone), replayed: result.replayed,
  });
}));

router.post('/milestones/:id/confirm', handle(async (req, res) => {
  const result = await svc.confirmMilestone(req.user, req.params.id);
  res.json({
    milestone: milestoneView(result.milestone),
    charge: result.charge ? chargeView(result.charge) : null,
    replayed: result.replayed,
  });
}));

router.post('/milestones/:id/cancel', handle(async (req, res) => {
  const milestone = await svc.cancelMilestone(req.user, req.params.id);
  res.json({ milestone: milestoneView(milestone) });
}));

// ── P3 resident: care plans, funeral savings, disaster, offline ──────
router.get('/me/care-plans', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_care_plans WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(carePlanView) });
}));

router.post('/care-plans', handle(async (req, res) => {
  const result = await svc.createCarePlan(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    carePlan: carePlanView(result.carePlan), replayed: result.replayed,
  });
}));

router.post('/care-plans/:id/cancel', handle(async (req, res) => {
  const carePlan = await svc.cancelCarePlan(req.user, req.params.id);
  res.json({ carePlan: carePlanView(carePlan) });
}));

router.get('/me/savings-plans', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_savings_plans WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(savingsPlanView) });
}));

router.post('/savings-plans', handle(async (req, res) => {
  const result = await svc.createSavingsPlan(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    savingsPlan: savingsPlanView(result.savingsPlan), replayed: result.replayed,
  });
}));

router.post('/savings-plans/:id/contribute', handle(async (req, res) => {
  const result = await svc.contributeSavings(req.user, req.params.id, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    charge: chargeView(result.charge), replayed: result.replayed,
  });
}));

router.post('/me/charges/:id/cancel', handle(async (req, res) => {
  const charge = await svc.cancelDueCharge(req.user, req.params.id);
  res.json({ charge: chargeView(charge) });
}));

router.post('/alerts/:id/ack', handle(async (req, res) => {
  const result = await svc.ackAlert(req.user, req.params.id);
  res.json({ acknowledged: true, replayed: result.replayed });
}));

router.get('/me/safety-checkins', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_safety_checkins WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(checkinView) });
}));

router.post('/safety-checkins', handle(async (req, res) => {
  const result = await svc.safetyCheckin(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    checkin: checkinView(result.checkin), replayed: result.replayed,
  });
}));

router.post('/offline/sync', handle(async (req, res) => {
  res.json(await svc.syncOffline(req.user, req.body || {}));
}));

router.get('/offline/snapshot', handle(async (req, res) => {
  res.json(await svc.offlineSnapshot({ townId: req.query.townId || null }));
}));


// ── Remainder resident: document vault, referrals, withdrawals ───────
// Vault references and referral reasons decrypt only for their owner
// here; operator reads go through the audited share/referral paths.
router.get('/me/documents', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_documents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(documentView) });
}));

router.post('/documents', handle(async (req, res) => {
  const result = await svc.createDocument(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    document: documentView(result.document), replayed: result.replayed,
  });
}));

router.post('/documents/:id/revoke', handle(async (req, res) => {
  const document = await svc.revokeDocument(req.user, req.params.id);
  res.json({ document: documentView(document) });
}));

router.get('/me/document-shares', handle(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT sh.*, f.name AS facility_name, d.kind AS document_kind
       FROM le_document_shares sh
       JOIN le_facilities f ON f.id = sh.facility_id
       JOIN le_documents d ON d.id = sh.document_id
      WHERE sh.user_id = $1 ORDER BY sh.created_at DESC LIMIT 100`,
    [req.user.id],
  );
  res.json({ items: rows.map(documentShareView) });
}));

router.post('/documents/:id/share', handle(async (req, res) => {
  const share = await svc.shareDocument(req.user, req.params.id, req.body || {});
  res.status(201).json({ share: documentShareView(share) });
}));

router.post('/document-shares/:id/revoke', handle(async (req, res) => {
  const share = await svc.revokeDocumentShare(req.user, req.params.id);
  res.json({ share: documentShareView(share) });
}));

router.get('/me/referrals', handle(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT r.*, f.name AS destination_facility_name
       FROM le_referrals r
       JOIN le_facilities f ON f.id = r.destination_facility_id
      WHERE r.user_id = $1 ORDER BY r.created_at DESC LIMIT 100`,
    [req.user.id],
  );
  res.json({ items: rows.map(referralView) });
}));

router.post('/referrals', handle(async (req, res) => {
  const result = await svc.createReferral(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    referral: referralView(result.referral), replayed: result.replayed,
  });
}));

router.post('/referrals/:id/cancel', handle(async (req, res) => {
  const referral = await svc.cancelReferral(req.user, req.params.id);
  res.json({ referral: referralView(referral) });
}));

router.get('/me/savings-withdrawals', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_savings_withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(withdrawalView) });
}));

router.post('/savings-plans/:id/withdrawals', handle(async (req, res) => {
  const result = await svc.requestWithdrawal(req.user, req.params.id, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    withdrawal: withdrawalView(result.withdrawal), replayed: result.replayed,
  });
}));

router.post('/savings-withdrawals/:id/cancel', handle(async (req, res) => {
  const withdrawal = await svc.cancelWithdrawal(req.user, req.params.id);
  res.json({ withdrawal: withdrawalView(withdrawal) });
}));

router.post('/savings-withdrawals/:id/confirm', handle(async (req, res) => {
  const withdrawal = await svc.confirmWithdrawal(req.user, req.params.id);
  res.json({ withdrawal: withdrawalView(withdrawal) });
}));

router.post('/savings-withdrawals/:id/dispute', handle(async (req, res) => {
  const withdrawal = await svc.disputeWithdrawal(req.user, req.params.id, req.body || {});
  res.json({ withdrawal: withdrawalView(withdrawal) });
}));

router.get('/me/settlement-lines', handle(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM le_settlement_lines WHERE payee_user_id = $1 ORDER BY created_at DESC LIMIT 100',
    [req.user.id],
  );
  res.json({ items: rows.map(settlementLineView) });
}));

// ── P3 partner portal (grant-scoped, data-minimized) ──────────────────
router.get('/partner/grants', handle(async (req, res) => {
  res.json({ items: await svc.listPartnerGrants(req.user) });
}));

router.get('/partner/towns/:townId/overview', handle(async (req, res) => {
  res.json(await svc.partnerOverview(req.user, req.params.townId));
}));

router.post('/partner/permits/:id/review', handle(async (req, res) => {
  const result = await svc.partnerReviewPermit(req.user, req.params.id, req.body || {});
  res.json({ decision: result.decision, reviewId: result.review.id });
}));

router.post('/partner/subsidies', handle(async (req, res) => {
  const subsidy = await svc.partnerCreateSubsidy(req.user, req.body || {});
  res.status(201).json({
    subsidy: {
      id: subsidy.id, townId: subsidy.town_id, name: subsidy.name,
      funderKind: subsidy.funder_kind, percentBps: subsidy.percent_bps,
      capMinor: subsidy.cap_minor === null ? null : Number(subsidy.cap_minor),
      currencyCode: subsidy.currency_code, status: subsidy.status,
    },
  });
}));

// ── Operator workspace (scoped to le_operators.user_id) ───────────────
router.get('/operator/overview', handle(async (req, res) => {
  const { rows: operators } = await pool.query(
    'SELECT * FROM le_operators WHERE user_id = $1 ORDER BY created_at',
    [req.user.id],
  );
  if (!operators.length) {
    return res.json({
      operators: [], facilities: [], tickets: [], appointments: [],
      charges: [], milestones: [], alerts: [], carePlans: [],
      savingsPlans: [], referrals: [], sharedDocuments: [], lots: [],
      stockItems: [], withdrawals: [], settlementBatches: [],
      settlementLines: [],
      disaster: { alertAcks: 0, safetyCheckins: [] },
    });
  }
  const operatorIds = operators.map((o) => o.id);
  const { rows: facilities } = await pool.query(
    'SELECT * FROM le_facilities WHERE operator_id = ANY($1::uuid[]) ORDER BY name',
    [operatorIds],
  );
  const facilityIds = facilities.map((f) => f.id);
  const [tickets, appointments, charges, milestones, alerts, carePlans,
    savingsPlans, ackCount, checkinCounts, referrals, sharedDocuments,
    lots, stockItems, withdrawals, settlementBatches,
    settlementLines] = facilityIds.length ? await Promise.all([
    pool.query(
      `SELECT * FROM le_tickets WHERE facility_id = ANY($1::uuid[])
        AND status IN ('open', 'assigned', 'in_progress')
       ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_appointments WHERE facility_id = ANY($1::uuid[])
        AND status = 'booked' ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_charges WHERE facility_id = ANY($1::uuid[])
        AND status = 'due' ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_contract_milestones WHERE facility_id = ANY($1::uuid[])
        AND status IN ('proposed', 'approved', 'in_progress', 'completed')
       ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_emergency_alerts WHERE facility_id = ANY($1::uuid[])
        AND status IN ('draft', 'active') ORDER BY created_at DESC LIMIT 100`,
      [facilityIds]),
    pool.query(
      `SELECT * FROM le_care_plans WHERE facility_id = ANY($1::uuid[])
        AND status IN ('pending', 'active', 'paused')
       ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_savings_plans WHERE facility_id = ANY($1::uuid[])
        AND status = 'active' ORDER BY created_at DESC LIMIT 100`,
      [facilityIds]),
    pool.query(
      `SELECT COUNT(*)::int AS n FROM le_alert_acks ack
         JOIN le_emergency_alerts a ON a.id = ack.alert_id
        WHERE a.facility_id = ANY($1::uuid[])`, [facilityIds]),
    pool.query(
      `SELECT sc.status, COUNT(*)::int AS n FROM le_safety_checkins sc
        WHERE sc.town_id IN (SELECT DISTINCT town_id FROM le_facilities
                              WHERE id = ANY($1::uuid[]))
        GROUP BY sc.status`, [facilityIds]),
    pool.query(
      `SELECT r.*, f.name AS destination_facility_name
         FROM le_referrals r
         JOIN le_facilities f ON f.id = r.destination_facility_id
        WHERE r.destination_facility_id = ANY($1::uuid[])
          AND r.status IN ('pending', 'accepted')
        ORDER BY r.created_at DESC LIMIT 100`, [facilityIds]),
    // Shared-document metadata only: title/reference decrypt solely
    // through the audited read endpoint, never in a list.
    pool.query(
      `SELECT sh.*, f.name AS facility_name, d.kind AS document_kind
         FROM le_document_shares sh
         JOIN le_facilities f ON f.id = sh.facility_id
         JOIN le_documents d ON d.id = sh.document_id
        WHERE sh.facility_id = ANY($1::uuid[])
          AND sh.status = 'active' AND sh.expires_at > NOW()
          AND d.status = 'active'
        ORDER BY sh.created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT l.*, st.name AS stock_item_name
         FROM le_inventory_lots l
         JOIN le_stock_items st ON st.id = l.stock_item_id
        WHERE l.facility_id = ANY($1::uuid[])
          AND l.status IN ('active', 'quarantined')
        ORDER BY l.expires_on NULLS LAST, l.created_at LIMIT 200`,
      [facilityIds]),
    pool.query(
      `SELECT id, facility_id, item_code, name, quantity_on_hand,
              unit_kind, expires_on, status
         FROM le_stock_items
        WHERE facility_id = ANY($1::uuid[]) AND status = 'active'
        ORDER BY name LIMIT 200`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_savings_withdrawals
        WHERE facility_id = ANY($1::uuid[])
          AND status IN ('requested', 'approved', 'paid_pending_confirm', 'disputed')
        ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_settlement_batches
        WHERE facility_id = ANY($1::uuid[])
          AND status IN ('draft', 'approved')
        ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
    pool.query(
      `SELECT * FROM le_settlement_lines
        WHERE facility_id = ANY($1::uuid[]) AND status = 'pending'
        ORDER BY created_at DESC LIMIT 100`, [facilityIds]),
  ]) : Array.from({ length: 16 }, () => ({ rows: [] }));
  return res.json({
    operators: operators.map((o) => ({
      id: o.id, name: o.name, kind: o.kind, status: o.status,
      credentialStatus: o.credential_status, townId: o.town_id,
    })),
    facilities: facilities.map((f) => ({
      id: f.id, name: f.name, kind: f.kind, status: f.status,
      operatorId: f.operator_id, townId: f.town_id,
      emergencyMode: Boolean(f.emergency_mode),
    })),
    tickets: tickets.rows.map((r) => ticketView(r)),
    appointments: appointments.rows.map((r) => ({
      id: r.id, offeringId: r.offering_id, facilityId: r.facility_id,
      slotId: r.slot_id, status: r.status, createdAt: r.created_at,
    })),
    charges: charges.rows.map(chargeView),
    milestones: milestones.rows.map((r) => ({
      id: r.id, offeringId: r.offering_id, facilityId: r.facility_id,
      amountMinor: Number(r.amount_minor), currencyCode: r.currency_code,
      status: r.status, dueOn: r.due_on, createdAt: r.created_at,
    })),
    alerts: alerts.rows.map(alertView),
    carePlans: carePlans.rows.map(carePlanView),
    savingsPlans: savingsPlans.rows.map(savingsPlanView),
    referrals: referrals.rows.map(referralView),
    sharedDocuments: sharedDocuments.rows.map(documentShareView),
    lots: lots.rows.map(lotView),
    stockItems: stockItems.rows.map((r) => ({
      id: r.id, facilityId: r.facility_id, itemCode: r.item_code,
      name: r.name, quantityOnHand: Number(r.quantity_on_hand),
      unitKind: r.unit_kind, expiresOn: r.expires_on, status: r.status,
    })),
    withdrawals: withdrawals.rows.map(withdrawalView),
    settlementBatches: settlementBatches.rows.map(settlementBatchView),
    settlementLines: settlementLines.rows.map(settlementLineView),
    disaster: {
      alertAcks: ackCount.rows[0]?.n || 0,
      safetyCheckins: checkinCounts.rows,
    },
  });
}));

// Operator transitions live in the service (state machine + audit +
// notification enqueue in one transaction, D-2900); routes only adapt.
router.post('/operator/tickets/:id/status', handle(async (req, res) => {
  const result = await svc.transitionTicketOperator(
    req.user, req.params.id, req.body?.status,
  );
  res.json({ ticket: ticketView(result.ticket), replayed: result.replayed });
}));

router.post('/operator/appointments/:id/status', handle(async (req, res) => {
  const result = await svc.transitionAppointmentOperator(
    req.user, req.params.id, req.body?.status,
  );
  res.json({
    appointment: appointmentView(result.appointment),
    replayed: result.replayed,
  });
}));

router.post('/operator/meter-accounts/:id/activate', handle(async (req, res) => {
  const result = await svc.activateMeterAccountOperator(req.user, req.params.id);
  res.json({ account: meterView(result.account), replayed: result.replayed });
}));

router.post('/operator/charges', handle(async (req, res) => {
  const charge = await svc.createCharge(req.user, req.body || {});
  res.status(201).json({ charge: chargeView(charge) });
}));

router.post('/operator/charges/:id/settle-cash', handle(async (req, res) => {
  const result = await svc.settleChargeCash(req.user, req.params.id, req.body || {});
  res.json({ charge: chargeView(result.charge), replayed: result.replayed });
}));

router.post('/operator/offerings/:id/slots', handle(async (req, res) => {
  const offeringId = svc.requireUuid(req.params.id, 'offeringId');
  const startsAt = new Date(req.body?.startsAt || '');
  const endsAt = new Date(req.body?.endsAt || '');
  const capacity = Number(req.body?.capacity);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    svc.fail('validation_error', 400, 'Slot times are invalid');
  }
  if (!Number.isSafeInteger(capacity) || capacity <= 0) {
    svc.fail('validation_error', 400, 'capacity must be a positive integer');
  }
  const slot = await svc.withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT facility_id FROM le_service_offerings WHERE id = $1', [offeringId],
    );
    if (!rows[0]) svc.fail('not_found', 404, 'Service not found');
    await svc.assertOperatorOwnsFacility(client, req.user.id, rows[0].facility_id);
    const { rows: inserted } = await client.query(
      `INSERT INTO le_capacity_slots (offering_id, starts_at, ends_at, capacity)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (offering_id, starts_at) DO NOTHING RETURNING *`,
      [offeringId, startsAt.toISOString(), endsAt.toISOString(), capacity],
    );
    if (!inserted[0]) svc.fail('slot_exists', 409, 'A slot already exists at that time');
    return inserted[0];
  });
  res.status(201).json({
    slot: { id: slot.id, startsAt: slot.starts_at, endsAt: slot.ends_at, capacity: slot.capacity },
  });
}));

router.post('/operator/milestones/:id/status', handle(async (req, res) => {
  const milestone = await svc.transitionMilestoneOperator(
    req.user, req.params.id, req.body?.status,
  );
  res.json({
    milestone: {
      id: milestone.id, status: milestone.status,
      facilityId: milestone.facility_id, offeringId: milestone.offering_id,
      amountMinor: Number(milestone.amount_minor),
      currencyCode: milestone.currency_code,
    },
  });
}));

router.post('/operator/alerts', handle(async (req, res) => {
  const alert = await svc.createAlert(req.user, req.body || {});
  res.status(201).json({ alert: alertView(alert) });
}));

router.post('/operator/alerts/:id/resolve', handle(async (req, res) => {
  const result = await svc.resolveAlert(req.user, req.params.id);
  res.json({ alert: alertView(result.alert), replayed: result.replayed });
}));

router.post('/operator/care-plans/:id/status', handle(async (req, res) => {
  const result = await svc.transitionCarePlanOperator(
    req.user, req.params.id, req.body?.status,
  );
  res.json({
    carePlan: carePlanView(result.carePlan),
    charge: result.charge ? chargeView(result.charge) : null,
  });
}));

router.post('/operator/market-prices', handle(async (req, res) => {
  const price = await svc.createMarketPrice(req.user, req.body || {});
  res.status(201).json({
    marketPrice: {
      id: price.id, townId: price.town_id, facilityId: price.facility_id,
      itemCode: price.item_code, name: price.name, unitKind: price.unit_kind,
      priceMinor: Number(price.price_minor), currencyCode: price.currency_code,
      status: price.status,
    },
  });
}));


// ── Remainder operator: referrals, shares, lots, money out ───────────
router.post('/operator/referrals/:id/status', handle(async (req, res) => {
  const result = await svc.transitionReferralOperator(
    req.user, req.params.id, req.body?.status,
  );
  res.json({ referral: referralView(result.referral), replayed: result.replayed });
}));

router.post('/operator/document-shares/:id/read', handle(async (req, res) => {
  const document = await svc.operatorReadSharedDocument(req.user, req.params.id);
  res.json({ document });
}));

router.post('/operator/lots', handle(async (req, res) => {
  const lot = await svc.receiveLot(req.user, req.body || {});
  res.status(201).json({ lot: lotView(lot) });
}));

router.post('/operator/lots/:id/adjust', handle(async (req, res) => {
  const lot = await svc.adjustLot(req.user, req.params.id, req.body || {});
  res.json({ lot: lotView(lot) });
}));

router.post('/operator/savings-withdrawals/:id/transition', handle(async (req, res) => {
  const result = await svc.transitionWithdrawalOperator(
    req.user, req.params.id, req.body || {},
  );
  res.json({
    withdrawal: withdrawalView(result.withdrawal), replayed: result.replayed,
  });
}));

router.post('/operator/settlement-batches', handle(async (req, res) => {
  const result = await svc.createSettlementBatch(req.user, req.body || {});
  res.status(result.replayed ? 200 : 201).json({
    batch: settlementBatchView(result.batch), replayed: result.replayed,
  });
}));

router.post('/operator/settlement-batches/:id/approve', handle(async (req, res) => {
  const result = await svc.approveSettlementBatch(req.user, req.params.id);
  res.json({ batch: settlementBatchView(result.batch), replayed: result.replayed });
}));

router.post('/operator/settlement-batches/:id/cancel', handle(async (req, res) => {
  const batch = await svc.cancelSettlementBatch(req.user, req.params.id);
  res.json({ batch: settlementBatchView(batch) });
}));

router.post('/operator/settlement-batches/:id/lines', handle(async (req, res) => {
  const result = await svc.createSettlementLine(
    req.user, req.params.id, req.body || {},
  );
  res.status(result.replayed ? 200 : 201).json({
    line: settlementLineView(result.line), replayed: result.replayed,
  });
}));

router.post('/operator/settlement-lines/:id/pay', handle(async (req, res) => {
  const result = await svc.paySettlementLine(req.user, req.params.id, req.body || {});
  res.json({ line: settlementLineView(result.line), replayed: result.replayed });
}));

router.post('/operator/settlement-lines/:id/cancel', handle(async (req, res) => {
  const line = await svc.cancelSettlementLine(req.user, req.params.id);
  res.json({ line: settlementLineView(line) });
}));

module.exports = router;
module.exports.views = { appointmentView, ticketView, chargeView, meterView, milestoneView, alertView, carePlanView, savingsPlanView, checkinView, documentView, documentShareView, referralView, lotView, withdrawalView, settlementBatchView, settlementLineView };
