'use strict';
// Credit cashback + Stations API (approved spec 2026-12-15).
// Mounted at /api/credit-cashback and /api/stations (same router,
// path-prefixed handlers). Money fails closed; impersonation rejected
// on writes; station session confirm is the no-SMS webpage flow.
const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const cashback = require('../services/creditCashbackService');
const stations = require('../services/creditStationsService');
const pool = require('../db');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const uid = (req) => req.user && req.user.id;

// Public station finder + session page data (no account needed to view).
router.get('/stations/finder', wrap(async (req, res) => {
  res.json({ stations: await stations.finder({
    countryCode: req.query.country || null,
    latitude: req.query.lat ? Number(req.query.lat) : null,
    longitude: req.query.lng ? Number(req.query.lng) : null,
    kind: req.query.kind || null,
  }) });
}));
// Webpage confirm without SMS: agent code + PIN/passkey. Auth optional
// (signed-in session) or provisional phone+PIN.
router.post('/stations/sessions/confirm', rejectImpersonated, wrap(async (req, res) => {
  const result = await stations.confirmSession({
    token: req.body.token, agentCode: req.body.agentCode, pin: req.body.pin,
    customerUserId: uid(req) || null, phone: req.body.phone || null,
    newUserId: req.body.newUserId || null, countryCode: req.body.countryCode || null,
    passkeyVerified: Boolean(req.body.passkeyVerified && uid(req)),
  });
  res.json(result);
}));

router.use(authenticate);

// Wallet bonus surfaces
router.get('/wallet', wrap(async (req, res) => res.json(await cashback.walletSummary(uid(req)))));
router.post('/preview', wrap(async (req, res) => res.json(await cashback.preview({
  userId: uid(req), currencyCode: req.body.currencyCode,
  eligibleBaseMinor: req.body.eligibleBaseMinor, commissionMinor: req.body.commissionMinor,
  vertical: req.body.vertical, merchantBusinessId: req.body.merchantBusinessId || null,
}))));
router.post('/spend', rejectImpersonated, wrap(async (req, res) => res.json(await cashback.spendBonus({
  userId: uid(req), currencyCode: req.body.currencyCode, amountMinor: req.body.amountMinor,
  referenceType: req.body.referenceType, referenceId: req.body.referenceId,
  idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));
router.post('/pin', rejectImpersonated, wrap(async (req, res) => res.json(await stations.setPin({ userId: uid(req), pin: req.body.pin }))));

// Merchant boost workspace
router.get('/merchant-boosts', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT b.* FROM credit_merchant_boosts b WHERE b.owner_user_id=$1 ORDER BY b.created_at DESC`, [uid(req)]);
  res.json({ boosts: rows });
}));
router.post('/merchant-boosts', rejectImpersonated, wrap(async (req, res) => {
  const biz = await pool.query('SELECT id FROM businesses WHERE id=$1 AND user_id=$2', [req.body.businessId, uid(req)]);
  if (!biz.rows[0]) return res.status(403).json({ error: 'Not your business', code: 'boost_forbidden' });
  const { rows } = await pool.query(
    `INSERT INTO credit_merchant_boosts (business_id, owner_user_id, rate_bps, currency_code, budget_minor, starts_at, ends_at)
     VALUES ($1,$2,$3,$4,$5,COALESCE($6,NOW()),$7) RETURNING *`,
    [req.body.businessId, uid(req), req.body.rateBps, String(req.body.currencyCode).toUpperCase(),
     req.body.budgetMinor, req.body.startsAt || null, req.body.endsAt || null]);
  return res.status(201).json({ boost: rows[0] });
}));
router.patch('/merchant-boosts/:id', rejectImpersonated, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE credit_merchant_boosts SET status=COALESCE($3,status), budget_minor=COALESCE($4,budget_minor), updated_at=NOW()
      WHERE id=$1 AND owner_user_id=$2 RETURNING *`,
    [req.params.id, uid(req), req.body.status || null, req.body.budgetMinor ?? null]);
  if (!rows[0]) return res.status(404).json({ error: 'Boost not found', code: 'boost_not_found' });
  return res.json({ boost: rows[0] });
}));

// Stations: agent + customer
router.get('/stations/mine', wrap(async (req, res) => res.json({ stations: await stations.myStations(uid(req)) })));
router.post('/stations', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  station: await stations.registerStation({ ...req.body, ownerUserId: uid(req) }),
})));
router.post('/stations/:id/training', rejectImpersonated, wrap(async (req, res) =>
  res.json({ station: await stations.completeTraining({ stationId: req.params.id, ownerUserId: uid(req) }) })));
router.post('/stations/:id/inventory', rejectImpersonated, wrap(async (req, res) => res.json(await stations.buyInventory({
  stationId: req.params.id, ownerUserId: uid(req), amountMinor: req.body.amountMinor,
  currencyCode: req.body.currencyCode, fundsConfirmed: Boolean(req.body.fundsConfirmed),
  fundingRef: req.body.fundingRef, haitiLaunch: Boolean(req.body.haitiLaunch),
  idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));
router.post('/stations/:id/sessions', rejectImpersonated, wrap(async (req, res) => res.status(201).json(await stations.createSession({
  stationId: req.params.id, ownerUserId: uid(req), kind: req.body.kind,
  amountMinor: req.body.amountMinor, currencyCode: req.body.currencyCode, spreadBps: req.body.spreadBps || 0,
}))));
router.get('/stations/:id/history', wrap(async (req, res) => res.json(await stations.stationHistory(req.params.id, uid(req)))));
router.patch('/stations/:id/availability', rejectImpersonated, wrap(async (req, res) => res.json({
  station: await stations.setAvailability({ stationId: req.params.id, ownerUserId: uid(req),
    cashInAvailable: req.body.cashInAvailable, cashOutAvailable: req.body.cashOutAvailable }),
})));
router.post('/stations/:id/reserve', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  reservation: await stations.reserve({ stationId: req.params.id, customerUserId: uid(req),
    kind: req.body.kind, amountMinor: req.body.amountMinor, currencyCode: req.body.currencyCode }),
})));
router.post('/stations/:id/rate', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.rateStation({ stationId: req.params.id, customerUserId: uid(req), rating: req.body.rating }))));
router.post('/stations/:id/complaints', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  complaint: await stations.complain({ stationId: req.params.id, customerUserId: uid(req),
    transactionId: req.body.transactionId, category: req.body.category, body: req.body.body }),
})));
router.post('/stations/transactions/:id/reverse', rejectImpersonated, wrap(async (req, res) =>
  res.json({ reversal: await stations.reverseSameDay({ transactionId: req.params.id, customerUserId: uid(req), ownerUserId: req.body.ownerUserId }) })));
router.post('/stations/:id/float/draw', rejectImpersonated, wrap(async (req, res) => res.json(await stations.drawFloat({
  stationId: req.params.id, ownerUserId: uid(req), amountMinor: req.body.amountMinor,
  currencyCode: req.body.currencyCode, idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));

// Savings circles + diaspora
router.post('/circles', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  circle: await stations.createCircle({ ...req.body, createdBy: uid(req) }),
})));
router.post('/circles/:id/contribute', rejectImpersonated, wrap(async (req, res) => res.json(await stations.circleContribute({
  circleId: req.params.id, userId: uid(req), idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));
router.post('/circles/:id/payout', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.circlePayout({ circleId: req.params.id, actorUserId: uid(req) }))));
router.post('/diaspora-topups', rejectImpersonated, wrap(async (req, res) => res.json(await stations.diasporaTopup({
  senderUserId: uid(req), recipientUserId: req.body.recipientUserId, amountMinor: req.body.amountMinor,
  currencyCode: req.body.currencyCode, purpose: req.body.purpose,
  idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));

// Admin
router.get('/admin/report', requireAdmin, requirePermission('manage_operations'),
  wrap(async (req, res) => res.json(await cashback.adminReport())));
router.get('/admin/stations', requireAdmin, requirePermission('manage_operations'),
  wrap(async (req, res) => res.json(await stations.adminStations())));
router.put('/admin/config', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json({ config: await cashback.setConfig({ key: req.body.key, value: req.body.value, actorUserId: uid(req) }) })));
router.post('/admin/stations/:id/suspend', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json({ station: await stations.suspendStation({ stationId: req.params.id, reason: req.body.reason }) })));
router.post('/admin/stations/:id/float', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.status(201).json({ floatLine: await stations.floatLine({
    stationId: req.params.id, currencyCode: req.body.currencyCode, limitMinor: req.body.limitMinor, adminUserId: uid(req) }) })));
router.post('/admin/vest-due', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await cashback.vestDue())));
router.post('/admin/expiry-sweep', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await cashback.expirySweep())));

module.exports = router;
