'use strict';

/**
 * Local Economy Backbone P1+P2+P3 resident + operator + partner API.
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
      savingsPlans: [], disaster: { alertAcks: 0, safetyCheckins: [] },
    });
  }
  const operatorIds = operators.map((o) => o.id);
  const { rows: facilities } = await pool.query(
    'SELECT * FROM le_facilities WHERE operator_id = ANY($1::uuid[]) ORDER BY name',
    [operatorIds],
  );
  const facilityIds = facilities.map((f) => f.id);
  const [tickets, appointments, charges, milestones, alerts, carePlans,
    savingsPlans, ackCount, checkinCounts] = facilityIds.length ? await Promise.all([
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
  ]) : [{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }, { rows: [] },
    { rows: [] }, { rows: [] }, { rows: [{ n: 0 }] }, { rows: [] }];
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
    disaster: {
      alertAcks: ackCount.rows[0]?.n || 0,
      safetyCheckins: checkinCounts.rows,
    },
  });
}));

router.post('/operator/tickets/:id/status', handle(async (req, res) => {
  const status = svc.requireEnum(req.body?.status,
    ['assigned', 'in_progress', 'resolved', 'closed'], 'status');
  const result = await svc.withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_tickets WHERE id = $1 FOR UPDATE',
      [svc.requireUuid(req.params.id, 'ticketId')],
    );
    if (!rows[0]) svc.fail('not_found', 404, 'Ticket not found');
    await svc.assertOperatorOwnsFacility(client, req.user.id, rows[0].facility_id);
    const { rows: updated } = await client.query(
      'UPDATE le_tickets SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
      [rows[0].id, status],
    );
    await svc.audit(client, {
      actorUserId: req.user.id, entityKind: 'ticket',
      entityId: rows[0].id, action: `status_${status}`,
    });
    return updated[0];
  });
  res.json({ ticket: ticketView(result) });
}));

router.post('/operator/appointments/:id/status', handle(async (req, res) => {
  const status = svc.requireEnum(req.body?.status, ['completed', 'no_show'], 'status');
  const result = await svc.withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_appointments WHERE id = $1 FOR UPDATE',
      [svc.requireUuid(req.params.id, 'appointmentId')],
    );
    if (!rows[0]) svc.fail('not_found', 404, 'Appointment not found');
    await svc.assertOperatorOwnsFacility(client, req.user.id, rows[0].facility_id);
    if (rows[0].status !== 'booked') svc.fail('appointment_closed', 409, 'Appointment is already closed');
    const { rows: updated } = await client.query(
      'UPDATE le_appointments SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
      [rows[0].id, status],
    );
    await svc.audit(client, {
      actorUserId: req.user.id, entityKind: 'appointment',
      entityId: rows[0].id, action: status,
    });
    return updated[0];
  });
  res.json({
    appointment: {
      id: result.id, status: result.status, facilityId: result.facility_id,
      offeringId: result.offering_id,
    },
  });
}));

router.post('/operator/meter-accounts/:id/activate', handle(async (req, res) => {
  const result = await svc.withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_meter_accounts WHERE id = $1 FOR UPDATE',
      [svc.requireUuid(req.params.id, 'meterAccountId')],
    );
    if (!rows[0]) svc.fail('not_found', 404, 'Meter account not found');
    await svc.assertOperatorOwnsFacility(client, req.user.id, rows[0].facility_id);
    if (rows[0].status !== 'pending') svc.fail('account_not_pending', 409, 'Meter account is not pending');
    const { rows: updated } = await client.query(
      `UPDATE le_meter_accounts SET status = 'active', updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [rows[0].id],
    );
    await svc.audit(client, {
      actorUserId: req.user.id, entityKind: 'meter_account',
      entityId: rows[0].id, action: 'activated',
    });
    return updated[0];
  });
  res.json({ account: meterView(result) });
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

module.exports = router;
module.exports.views = { appointmentView, ticketView, chargeView, meterView, milestoneView, alertView, carePlanView, savingsPlanView, checkinView };
