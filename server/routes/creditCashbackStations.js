'use strict';
// Credit cashback + Stations API (approved spec 2026-12-15).
// Mounted at /api/credit-cashback and /api/stations (same router,
// path-prefixed handlers). Money fails closed; impersonation rejected
// on writes; station session confirm is the no-SMS webpage flow.
const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requireSuperAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { strictLimiter, authenticatedLimiter, generalLimiter } = require('../middleware/rateLimiter');
const { requireSensitiveReauth } = require('../middleware/requireSensitiveReauth');
const { logSecurityEvent, extractRequestDetails } = require('../services/auditLoggerService');
const cashback = require('../services/creditCashbackService');
const bonusNotify = require('../services/creditBonusNotifications');
const stations = require('../services/creditStationsService');
const creditLegs = require('../services/creditLegsService');
const retailReview = require('../services/marketplaceRetailSettlementReview');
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
// Consent preview before PIN: exact amount, direction, fee, cash
// and expiry for the QR session, plus the signed consent token
// confirm requires. Burns no attempt, moves no money.
router.post('/stations/sessions/preview', generalLimiter, authenticatedLimiter, wrap(async (req, res) => {
  res.json(await stations.previewSession({
    token: req.body.token, sessionId: req.body.sessionId || null,
  }));
}));
// Webpage confirm without SMS: agent code + PIN/passkey, gated on
// the signed consent from preview. Auth optional (signed-in
// session) or provisional phone+PIN.
router.post('/stations/sessions/confirm', rejectImpersonated, wrap(async (req, res) => {
  const result = await stations.confirmSession({
    token: req.body.token, agentCode: req.body.agentCode, pin: req.body.pin,
    consentToken: req.body.consentToken || null,
    customerUserId: uid(req) || null, phone: req.body.phone || null,
    countryCode: req.body.countryCode || null, reservationId: req.body.reservationId || null,
  });
  res.json(result);
}));

// Posted FX rates are public (station page shows them before any
// transaction); conversion quotes apply the posted spread. No rate
// posted means the quote fails closed, never an invented rate.
router.get('/stations/fx-rates', wrap(async (req, res) =>
  res.json({ rates: await stations.listFxRates() })));
router.post('/stations/fx/convert', wrap(async (req, res) => res.json(await stations.fxQuote({
  amountMinor: req.body.amountMinor, fromCurrency: req.body.fromCurrency, toCurrency: req.body.toCurrency,
}))));

router.use(authenticate);

// Wallet bonus surfaces
router.get('/wallet', wrap(async (req, res) => res.json(await cashback.walletSummary(uid(req)))));
router.post('/preview', wrap(async (req, res) => res.json(await cashback.preview({
  userId: uid(req), currencyCode: req.body.currencyCode,
  eligibleBaseMinor: req.body.eligibleBaseMinor, commissionMinor: req.body.commissionMinor,
  vertical: req.body.vertical, merchantBusinessId: req.body.merchantBusinessId || null,
}))));
// Bonus spend route removed until vertical settlement wiring lands:
// spendBonus stays service-internal and requires a real purchase
// reference, so no client call can burn bonus without a purchase.
// Station PIN set/change (D-2283): same protection as the recovery
// PIN endpoint. A session alone can never set or reset this PIN or
// clear its lockout; step-up (current password, plus authenticator
// code when enabled) proves the account holder. strictLimiter is the
// shared 10-per-hour-per-IP bucket, also used by recovery PIN.
// requireSensitiveReauth strips credentials from the body before the
// handler, and only { userId, pin } reaches the service.
router.get('/pin', authenticatedLimiter, wrap(async (req, res) =>
  res.json(await stations.pinStatus(uid(req)))));
router.post('/pin', strictLimiter, rejectImpersonated, requireSensitiveReauth,
  wrap(async (req, res) => {
    const result = await stations.setPin({ userId: uid(req), pin: req.body.pin });
    // Audit only, fire-and-forget (D-2283): reset and lockout flags,
    // never the PIN or credentials. Audit failure does not block.
    const { ipAddress, userAgent } = extractRequestDetails(req);
    logSecurityEvent('station_pin_set', {
      userId: uid(req), resourceType: 'user_account', resourceId: uid(req),
      details: { reset: result.reset, lockoutCleared: result.lockoutCleared },
      ipAddress, userAgent,
    });
    return res.json(result);
  }));

// Merchant boost workspace
router.get('/merchant-boosts', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT b.* FROM credit_merchant_boosts b WHERE b.owner_user_id=$1 ORDER BY b.created_at DESC`, [uid(req)]);
  res.json({ boosts: rows });
}));
router.post('/merchant-boosts', rejectImpersonated, wrap(async (req, res) => {
  const boost = await cashback.createBoost({
    businessId: req.body.businessId, ownerUserId: uid(req), rateBps: req.body.rateBps,
    currencyCode: req.body.currencyCode, budgetMinor: req.body.budgetMinor,
    startsAt: req.body.startsAt || null, endsAt: req.body.endsAt || null,
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  });
  return res.status(201).json({ boost });
}));
router.patch('/merchant-boosts/:id', rejectImpersonated, wrap(async (req, res) => {
  const boost = await cashback.adjustBoost({
    boostId: req.params.id, ownerUserId: uid(req), status: req.body.status || null,
    budgetMinor: req.body.budgetMinor ?? null,
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  });
  return res.json({ boost });
}));
router.post('/merchant-boosts/:id/close', rejectImpersonated, wrap(async (req, res) =>
  res.json(await cashback.closeBoost({
    boostId: req.params.id, ownerUserId: uid(req),
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  }))));

// Stations: agent + customer
router.get('/stations/mine', wrap(async (req, res) => res.json({ stations: await stations.myStations(uid(req)) })));
router.post('/stations', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  station: await stations.registerStation({ ...req.body, ownerUserId: uid(req) }),
})));
router.post('/stations/:id/training', rejectImpersonated, wrap(async (req, res) =>
  res.json({ station: await stations.completeTraining({ stationId: req.params.id, ownerUserId: uid(req) }) })));
router.post('/stations/:id/inventory', rejectImpersonated, wrap(async (req, res) => res.json(await stations.buyInventory({
  stationId: req.params.id, ownerUserId: uid(req), amountMinor: req.body.amountMinor,
  currencyCode: req.body.currencyCode,
  idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));
router.post('/stations/:id/sessions', rejectImpersonated, wrap(async (req, res) => res.status(201).json(await stations.createSession({
  stationId: req.params.id, ownerUserId: uid(req), kind: req.body.kind,
  amountMinor: req.body.amountMinor, currencyCode: req.body.currencyCode, spreadBps: req.body.spreadBps || 0,
}))));
router.get('/stations/:id/history', wrap(async (req, res) => res.json(await stations.stationHistory(req.params.id, uid(req)))));
router.get('/stations/:id/workspace', wrap(async (req, res) =>
  res.json(await stations.stationWorkspace(req.params.id, uid(req)))));
router.get('/stations/my-transactions', wrap(async (req, res) =>
  res.json({ transactions: await stations.myStationTransactions(uid(req)) })));
router.patch('/stations/:id/availability', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.setAvailability({ stationId: req.params.id, ownerUserId: uid(req),
    cashInAvailable: req.body.cashInAvailable, cashOutAvailable: req.body.cashOutAvailable }))));
router.post('/stations/:id/reserve', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  reservation: await stations.reserve({ stationId: req.params.id, customerUserId: uid(req),
    kind: req.body.kind, amountMinor: req.body.amountMinor, currencyCode: req.body.currencyCode }),
})));
router.post('/stations/reservations/:id/cancel', rejectImpersonated, wrap(async (req, res) =>
  res.json({ reservation: await stations.cancelReservation({ reservationId: req.params.id, customerUserId: uid(req) }) })));
router.post('/stations/:id/rate', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.rateStation({ stationId: req.params.id, customerUserId: uid(req), transactionId: req.body.transactionId, rating: req.body.rating }))));
router.post('/stations/:id/complaints', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  complaint: await stations.complain({ stationId: req.params.id, customerUserId: uid(req),
    transactionId: req.body.transactionId, category: req.body.category, body: req.body.body }),
})));
router.post('/stations/transactions/:id/reverse', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.reverseSameDay({ transactionId: req.params.id, actorUserId: uid(req) }))));
router.post('/stations/:id/float/draw', rejectImpersonated, wrap(async (req, res) => res.json(await stations.drawFloat({
  stationId: req.params.id, ownerUserId: uid(req), amountMinor: req.body.amountMinor,
  currencyCode: req.body.currencyCode, idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));
router.post('/stations/:id/float/repay', rejectImpersonated, wrap(async (req, res) => res.json(await stations.repayFloat({
  stationId: req.params.id, ownerUserId: uid(req), amountMinor: req.body.amountMinor,
  currencyCode: req.body.currencyCode, idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
}))));
// Master-agent wholesale: consent by the master owner, sub-agent list,
// and the sub-agent purchase itself.
router.post('/stations/:id/master-consent', rejectImpersonated, wrap(async (req, res) =>
  res.json({ station: await stations.masterConsent({
    stationId: req.params.id, masterOwnerUserId: uid(req), approve: req.body.approve === true }) })));
router.get('/stations/:id/sub-agents', wrap(async (req, res) =>
  res.json({ subAgents: await stations.subAgents({ stationId: req.params.id, ownerUserId: uid(req) }) })));
router.post('/stations/:id/master-wholesale', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.masterWholesale({
    stationId: req.params.id, ownerUserId: uid(req), amountMinor: req.body.amountMinor,
    currencyCode: req.body.currencyCode,
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key') }))));

// Printed no-phone claim codes (D-2373): issue escrows prepaid
// inventory, redeem is PIN-bound and single-use, cancel returns the
// escrow. Redeem is strict-limited like PIN entry.
router.post('/stations/:id/claim-codes', rejectImpersonated, wrap(async (req, res) => res.status(201).json(
  await creditLegs.issueClaimCode({
    stationId: req.params.id, ownerUserId: uid(req),
    amountMinor: req.body.amountMinor, currencyCode: req.body.currencyCode,
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  }))));
router.get('/stations/:id/claim-codes', wrap(async (req, res) => res.json({
  claims: await creditLegs.listMyClaimCodes({ stationId: req.params.id, ownerUserId: uid(req) }),
})));
router.post('/stations/claim-codes/:id/cancel', rejectImpersonated, wrap(async (req, res) => res.json(
  await creditLegs.cancelClaimCode({ claimId: req.params.id, ownerUserId: uid(req) }))));
router.post('/stations/claim-codes/redeem', strictLimiter, rejectImpersonated, wrap(async (req, res) => res.json(
  await creditLegs.redeemClaimCode({
    code: req.body.code, customerUserId: uid(req), pin: req.body.pin,
  }))));

// Savings circles + diaspora. Circles form by invitation: creating
// one invites the roster, nobody is enrolled until they accept, and
// the circle activates only on unanimous acceptance.
router.post('/circles', rejectImpersonated, wrap(async (req, res) => res.status(201).json({
  circle: await stations.createCircle({
    ...req.body, createdBy: uid(req),
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  }),
})));
router.get('/circles', wrap(async (req, res) =>
  res.json({ circles: await stations.listMyCircles({ userId: uid(req) }) })));
router.get('/circles/member-search', wrap(async (req, res) =>
  res.json({ members: await stations.searchCircleMembers({
    requesterId: uid(req), query: req.query.q || '',
  }) })));
router.get('/circles/:id', wrap(async (req, res) => res.json(await stations.getCircle({
  circleId: req.params.id, userId: uid(req),
}))));
router.post('/circles/:id/accept', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.acceptCircleInvite({ circleId: req.params.id, userId: uid(req) }))));
router.post('/circles/:id/decline', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.declineCircleInvite({ circleId: req.params.id, userId: uid(req) }))));
router.post('/circles/:id/contribute', rejectImpersonated, wrap(async (req, res) => res.json(await stations.circleContribute({
  circleId: req.params.id, userId: uid(req), idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  expectedCycle: req.body.expectedCycle ?? null,
  expectedAmountMinor: req.body.expectedAmountMinor ?? null,
}))));
router.post('/circles/:id/payout', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.circlePayout({
    circleId: req.params.id, actorUserId: uid(req),
    expectedCycle: req.body?.expectedCycle ?? null,
  }))));
router.post('/circles/:id/close', rejectImpersonated, wrap(async (req, res) =>
  res.json(await stations.closeCircle({ circleId: req.params.id, actorUserId: uid(req) }))));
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
router.post('/admin/stations/:id/verify', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json({ station: await stations.adminVerifyStation({
    stationId: req.params.id, adminUserId: uid(req), trainingCompleted: req.body.trainingCompleted,
    bondMinor: req.body.bondMinor, bondCurrency: req.body.bondCurrency, tier: req.body.tier,
    identityVerified: req.body.identityVerified }) })));
router.put('/admin/fx-rates', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json({ rate: await stations.setFxRate({
    baseCurrency: req.body.baseCurrency, quoteCurrency: req.body.quoteCurrency,
    rateMicros: req.body.rateMicros, spreadBps: req.body.spreadBps, adminUserId: uid(req) }) })));
router.get('/admin/fx-rates', requireAdmin, requirePermission('manage_operations'),
  wrap(async (req, res) => res.json({ rates: await stations.listFxRates() })));
router.post('/admin/stations/:id/bond/release', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json({ station: await stations.releaseBond({
    stationId: req.params.id, adminUserId: uid(req) }) })));
router.post('/admin/stations/:id/bond/forfeit', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json({ station: await stations.forfeitBond({
    stationId: req.params.id, adminUserId: uid(req), reason: req.body.reason }) })));
router.post('/admin/stations/:id/float/unfreeze', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await stations.unfreezeFloatLines({
    stationId: req.params.id, adminUserId: uid(req) }))));
router.post('/admin/float-liability-backfill', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await stations.backfillLegacyFloatLiability())));
router.post('/admin/volume-bonuses/run', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await stations.runVolumeBonuses({
    periodMonth: req.body.periodMonth || null }))));
router.get('/admin/volume-bonuses', requireAdmin, requirePermission('manage_operations'),
  wrap(async (req, res) => res.json({ volumeBonuses: await stations.volumeBonusReport() })));
router.post('/admin/provisional/verify', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json({ provisional: await stations.verifyProvisional({ phone: req.body.phone, adminUserId: uid(req) }) })));
router.post('/admin/expire-reservations', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await stations.expireReservations())));
router.post('/admin/vest-due', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => {
    const vested = await cashback.vestDue();
    await bonusNotify.notifyVest(vested.lots);
    res.json(vested);
  }));
router.post('/admin/expiry-sweep', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => {
    const expiry = await cashback.expirySweep();
    await bonusNotify.notifyExpiryWarnings(expiry.warnings);
    res.json(expiry);
  }));

// Credit legs admin read models and registry (D-2375..D-2377):
// liquidity forecast, mystery checks, retail seller payables. None
// of these move money; a failed mystery check flags for review.
router.get('/admin/liquidity-forecast', requireAdmin, requirePermission('manage_operations'),
  wrap(async (req, res) => res.json(await creditLegs.adminLiquidityForecast({
    windowDays: req.query.windowDays ? Number(req.query.windowDays) : 28,
  }))));
router.get('/admin/mystery-checks', requireAdmin, requirePermission('manage_operations'),
  wrap(async (req, res) => res.json(await creditLegs.listMysteryChecks({}))));
router.post('/admin/mystery-checks', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.status(201).json(await creditLegs.scheduleMysteryCheck({
    stationId: req.body.stationId, adminUserId: uid(req), kind: req.body.kind || 'cash_in',
  }))));
router.post('/admin/mystery-checks/:id/record', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await creditLegs.recordMysteryCheck({
    checkId: req.params.id, adminUserId: uid(req),
    outcome: req.body.outcome || {}, note: req.body.note || null,
  }))));
router.get('/admin/retail-seller-payables', requireAdmin, requirePermission('manage_operations'),
  wrap(async (req, res) => res.json(await creditLegs.adminRetailSellerPayables({}))));
// Platform-wide review-only evidence scope; never a payout or fee activation.
router.get('/admin/retail-settlement-reviews',requireSuperAdmin,requirePermission('view_financials'),rejectImpersonated,
 wrap(async(req,res)=>{res.set('Cache-Control','no-store');res.json(await retailReview.listReviews({limit:req.query.limit,offset:req.query.offset}));}));
router.post('/admin/retail-settlement-reviews/:suborderId/propose',strictLimiter,requireSuperAdmin,requirePermission('manage_financials'),rejectImpersonated,requireSensitiveReauth,
 wrap(async(req,res)=>{res.set('Cache-Control','no-store');res.status(201).json({review:await retailReview.propose(req,req.params.suborderId,req.body)});}));
router.post('/admin/retail-settlement-reviews/:reviewId/decide',strictLimiter,requireSuperAdmin,requirePermission('manage_financials'),rejectImpersonated,requireSensitiveReauth,
 wrap(async(req,res)=>{res.set('Cache-Control','no-store');res.json({review:await retailReview.decide(req,req.params.reviewId,req.body)});}));
router.post('/admin/expire-claim-codes', requireAdmin, requirePermission('manage_operations'), rejectImpersonated,
  wrap(async (req, res) => res.json(await creditLegs.expireClaimCodes({}))));

module.exports = router;
