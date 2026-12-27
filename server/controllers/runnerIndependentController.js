'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const runnerContact=[{alias:'u',prefix:'runner',fields:{email:'email'},deleted:'null'}];


// Runner Phase 4 (D-2398..D-2401 eligibility, D-2435..D-2438 actor
// resolution): invite-only independent tier. Non-invitees get the same 404 as a missing resource
// on every self route, so the tier is unseen unless invited. Manager
// routes resolve through the canonical restaurant access + runner.manage
// permission; identity truth is read from the account, never asserted
// here. Bond cover moves only through runnerBond (D-2680..D-2682):
// recorded external deposits/withdrawals, task-linked reservations,
// and two-person slashes. No live money moves in this system.

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const permissionsService = require('../services/permissionsService');
const tier = require('../services/runnerIndependentTier');
const runnerBond = require('../services/runnerBond');
const { reconcileRunnerPayouts } = require('../services/runnerPayoutReconciliation');
const { auditDispatchFairness } = require('../services/runnerFairnessAudit');
const { withTransaction } = require('../utils/transaction');

function parsePositiveInt(value) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function normalizeString(value, max = 255) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

function parseCents(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a non-negative integer amount in minor units' });
  }
  return n;
}

async function loadSelf(restaurantId, userId) {
  const { rows: [row] } = await pool.query(
    `SELECT p.*, o.status AS store_status, o.restaurant_id,
            s.independent_offers_enabled, s.max_cash_cents AS store_max_cash_cents,
            u.identity_verified, u.id_verified, u.didit_status,
            fr.display_name AS restaurant_name, fr.logo_url AS restaurant_logo_url,
            fr.currency_code AS restaurant_currency_code
       FROM restaurant_runner_independent_store_optins o
       JOIN restaurant_runner_independent_profiles p ON p.user_id = o.user_id
       JOIN users u ON u.id = o.user_id
       JOIN food_restaurants fr ON fr.id = o.restaurant_id
       LEFT JOIN restaurant_runner_independent_store_settings s
         ON s.restaurant_id = o.restaurant_id
      WHERE o.restaurant_id = $1 AND o.user_id = $2`,
    [restaurantId, userId]
  );
  return row || null;
}

function projectSelf(row) {
  const evaluation = tier.evaluateIndependentEligibility({
    profile: row,
    store: { status: row.store_status },
    settings: {
      independent_offers_enabled: row.independent_offers_enabled === true,
      max_cash_cents: row.store_max_cash_cents,
    },
    user: row,
  });
  return {
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    restaurant_logo_url: row.restaurant_logo_url || null,
    currency_code: row.restaurant_currency_code || null,
    store_status: row.store_status,
    store_opted_in: row.independent_offers_enabled === true,
    profile: tier.projectIndependentProfile(row),
    identity_verified: tier.identityVerified(row),
    eligible: evaluation.eligible,
    blockers: evaluation.blockers,
    limits: evaluation.limits,
    // Actor resolution landed (D-2435): the offers/claim path is live
    // for an eligible independent at an opted-in store. Blockers above
    // name why offers are not open to this runner yet.
    offers_open: evaluation.eligible,
  };
}

async function requireManager(req, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const restaurant = await resolveRestaurantAccess(req.user.id, restaurantId);
  const allowed = restaurant.effective_role === 'owner'
    || await permissionsService.hasRestaurantPermission(restaurant, req.user.id, ['runner.manage']);
  if (!allowed) throw new AppError('You do not have permission to manage this restaurant', 403, 'forbidden');
  return restaurant;
}

exports.getMyIndependentTier = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.query.restaurantId);
    if (!restaurantId) throw new AppError('Not found', 404, 'not_found');
    const row = await loadSelf(restaurantId, req.user.id);
    if (!row || row.status === 'revoked' || row.store_status === 'revoked') {
      throw new AppError('Not found', 404, 'not_found');
    }
    res.json({ independent: projectSelf(row) });
  } catch (err) { next(err); }
};

exports.updateMyPreferences = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.body.restaurantId);
    if (!restaurantId) throw new AppError('Not found', 404, 'not_found');
    const existing = await loadSelf(restaurantId, req.user.id);
    if (!existing || existing.status === 'revoked' || existing.store_status === 'revoked') {
      throw new AppError('Not found', 404, 'not_found');
    }
    const vehicleType = req.body.vehicleType === undefined
      ? undefined : tier.normalizeVehicleType(req.body.vehicleType);
    if (req.body.vehicleType !== undefined && !vehicleType) {
      throw new AppError('Validation failed', 400, 'validation_failed', { vehicleType: 'Unknown vehicle type' });
    }
    let maxActiveJobs;
    if (req.body.maxActiveJobs !== undefined) {
      maxActiveJobs = Number(req.body.maxActiveJobs);
      if (!Number.isInteger(maxActiveJobs) || maxActiveJobs < 1 || maxActiveJobs > 10) {
        throw new AppError('Validation failed', 400, 'validation_failed', { maxActiveJobs: 'Must be between 1 and 10' });
      }
    }
    const maxCashCents = parseCents(req.body.maxCashCents, 'maxCashCents');
    // Changing the vehicle invalidates its verification: a verified moto
    // does not verify a van the store has never seen.
    const vehicleChanged = vehicleType !== undefined && vehicleType !== existing.vehicle_type;
    await pool.query(
      `UPDATE restaurant_runner_independent_profiles
          SET vehicle_type = COALESCE($2, vehicle_type),
              vehicle_verified_at = CASE WHEN $3 THEN NULL ELSE vehicle_verified_at END,
              vehicle_verified_by = CASE WHEN $3 THEN NULL ELSE vehicle_verified_by END,
              max_active_jobs = COALESCE($4, max_active_jobs),
              max_cash_cents = COALESCE($5, max_cash_cents),
              updated_at = NOW()
        WHERE user_id = $1`,
      [req.user.id, vehicleType ?? null, vehicleChanged, maxActiveJobs ?? null, maxCashCents]
    );
    const row = await loadSelf(restaurantId, req.user.id);
    res.json({ independent: projectSelf(row) });
  } catch (err) { next(err); }
};

exports.appealMyEligibility = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.body.restaurantId);
    const appealText = normalizeString(req.body.appealText, 2000);
    if (!restaurantId || !appealText) {
      throw new AppError('Validation failed', 400, 'validation_failed', { appealText: 'Appeal text is required' });
    }
    const existing = await loadSelf(restaurantId, req.user.id);
    if (!existing || existing.status === 'revoked' || existing.store_status === 'revoked') {
      throw new AppError('Not found', 404, 'not_found');
    }
    await pool.query(
      `UPDATE restaurant_runner_independent_profiles
          SET appeal_text = $2, appeal_status = 'open', appeal_at = NOW(), updated_at = NOW()
        WHERE user_id = $1`,
      [req.user.id, appealText]
    );
    const row = await loadSelf(restaurantId, req.user.id);
    res.status(201).json({ independent: projectSelf(row) });
  } catch (err) { next(err); }
};

exports.getStoreIndependentTier = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const [{ rows: [settings] }, { rows: members }] = await Promise.all([
      pool.query(
        `SELECT s.independent_offers_enabled, s.max_cash_cents,
                fr.currency_code
           FROM food_restaurants fr
           LEFT JOIN restaurant_runner_independent_store_settings s
             ON s.restaurant_id = fr.id
          WHERE fr.id = $1`,
        [restaurantId]
      ),
      pool.query(
        `SELECT o.user_id, o.status AS store_status, o.invited_at,
                p.status AS profile_status, p.vehicle_type, p.vehicle_verified_at,
                p.appeal_status, p.bond_currency, p.bond_available_cents,
                p.bond_reserved_cents,
                ${contactRead.projectJoined(runnerContact)}, u.identity_verified, u.id_verified, u.didit_status,
                (SELECT COUNT(*)::int FROM restaurant_runner_bond_reservations r
                  WHERE r.restaurant_id = o.restaurant_id
                    AND r.runner_user_id = o.user_id
                    AND r.status = 'reserved') AS live_reservations,
                (SELECT COUNT(*)::int FROM restaurant_runner_bond_slash_requests q
                  WHERE q.restaurant_id = o.restaurant_id
                    AND q.runner_user_id = o.user_id
                    AND q.status = 'pending') AS pending_slash_requests
           FROM restaurant_runner_independent_store_optins o
           JOIN restaurant_runner_independent_profiles p ON p.user_id = o.user_id
           JOIN users u ON u.id = o.user_id
          WHERE o.restaurant_id = $1
          ORDER BY o.invited_at ASC
          LIMIT 200`,
        [restaurantId]
      ),
    ]);
    res.json({
      settings: {
        independent_offers_enabled: settings?.independent_offers_enabled === true,
        max_cash_cents: settings?.max_cash_cents ?? null,
        currency_code: settings?.currency_code || null,
      },
      members: members.map(row=>contactRead.hydrateJoined(row,runnerContact)).map((member) => ({
        user_id: member.user_id,
        email: member.email,
        store_status: member.store_status,
        profile_status: member.profile_status,
        vehicle_type: member.vehicle_type,
        vehicle_verified: Boolean(member.vehicle_verified_at),
        identity_verified: tier.identityVerified(member),
        appeal_status: member.appeal_status || null,
        bond_currency: member.bond_currency || null,
        bond_available_cents: Number(member.bond_available_cents || 0),
        bond_reserved_cents: Number(member.bond_reserved_cents || 0),
        bond_free_cents: Math.max(0,
          Number(member.bond_available_cents || 0)
          - Number(member.bond_reserved_cents || 0)),
        live_reservations: Number(member.live_reservations || 0),
        pending_slash_requests: Number(member.pending_slash_requests || 0),
        invited_at: member.invited_at,
      })),
    });
  } catch (err) { next(err); }
};

exports.updateStoreSettings = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const enabled = req.body.independentOffersEnabled === true;
    const maxCashCents = parseCents(req.body.maxCashCents, 'maxCashCents');
    const { rows: [settings] } = await pool.query(
      `INSERT INTO restaurant_runner_independent_store_settings
         (restaurant_id, independent_offers_enabled, max_cash_cents, updated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (restaurant_id) DO UPDATE
         SET independent_offers_enabled = EXCLUDED.independent_offers_enabled,
             max_cash_cents = EXCLUDED.max_cash_cents,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       RETURNING independent_offers_enabled, max_cash_cents`,
      [restaurantId, enabled, maxCashCents, req.user.id]
    );
    res.json({ settings });
  } catch (err) { next(err); }
};

exports.inviteIndependentRunner = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const email = normalizeString(req.body.email, 320)?.toLowerCase();
    if (!email) throw new AppError('Validation failed', 400, 'validation_failed', { email: 'Email is required' });
    const invite = async (db) => {
      const lookup=contactRead.emailLookup(email,{legacyLower:true});
      const {rows}=await db.query(contactRead.encrypted?`SELECT id,${contactRead.project(['email'])} FROM users WHERE ${lookup.where} AND is_active=TRUE LIMIT 2 FOR SHARE`:'SELECT id FROM users WHERE lower(email) = $1 LIMIT 1',lookup.params);
      if(contactRead.encrypted&&rows.length>1)throw new AppError('That account cannot be invited',404,'runner_invite_unavailable');
      const invitee=contactRead.hydrate(rows[0],['email'],{matchedEmail:email});
    // Same refusal whether the account exists or not beyond this store:
    // the invite endpoint must not become an account-existence oracle
    // for arbitrary emails. Managers invite people they already know.
    if (!invitee) throw new AppError('That account cannot be invited', 404, 'runner_invite_unavailable');
    if (String(invitee.id) === String(req.user.id)) {
      throw new AppError('You cannot invite yourself', 400, 'runner_invite_self');
    }
    await db.query(
      `INSERT INTO restaurant_runner_independent_profiles (user_id, invited_by)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO NOTHING`,
      [invitee.id, req.user.id]
    );
    const { rows: [optin] } = await db.query(
      `INSERT INTO restaurant_runner_independent_store_optins
         (restaurant_id, user_id, invited_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (restaurant_id, user_id) DO UPDATE
         SET status = CASE WHEN restaurant_runner_independent_store_optins.status = 'revoked'
                           THEN 'invited' ELSE restaurant_runner_independent_store_optins.status END,
             invited_by = EXCLUDED.invited_by,
             updated_at = NOW()
       RETURNING id, restaurant_id, user_id, status, invited_at`,
      [restaurantId, invitee.id, req.user.id]
    );
    return optin;
    };
    const optin=contactRead.encrypted?await withTransaction(pool,invite,'runner_invite_contact'):await invite(pool);
    res.status(201).json({ member: optin });
  } catch (err) { next(err); }
};

exports.updateStoreMember = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const userId = normalizeString(req.params.userId, 64);
    if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      throw new AppError('Not found', 404, 'not_found');
    }
    const { rows: [existing] } = await pool.query(
      `SELECT o.status AS store_status, p.status AS profile_status, p.vehicle_type
         FROM restaurant_runner_independent_store_optins o
         JOIN restaurant_runner_independent_profiles p ON p.user_id = o.user_id
        WHERE o.restaurant_id = $1 AND o.user_id = $2`,
      [restaurantId, userId]
    );
    if (!existing) throw new AppError('Not found', 404, 'not_found');

    if (req.body.vehicleVerified !== undefined) {
      if (req.body.vehicleVerified === true && !existing.vehicle_type) {
        throw new AppError('The runner has not declared a vehicle', 409, 'runner_vehicle_missing');
      }
      await pool.query(
        `UPDATE restaurant_runner_independent_profiles
            SET vehicle_verified_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
                vehicle_verified_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END,
                updated_at = NOW()
          WHERE user_id = $1`,
        [userId, req.body.vehicleVerified === true, req.user.id]
      );
    }
    const storeStatus = normalizeString(req.body.storeStatus, 24);
    if (storeStatus !== undefined && storeStatus !== null) {
      if (!tier.STORE_STATUSES.has(storeStatus)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { storeStatus: 'Unknown status' });
      }
      await pool.query(
        `UPDATE restaurant_runner_independent_store_optins
            SET status = $3, status_reason = $4, updated_at = NOW()
          WHERE restaurant_id = $1 AND user_id = $2`,
        [restaurantId, userId, storeStatus, normalizeString(req.body.reason, 1000)]
      );
    }
    const profileStatus = normalizeString(req.body.profileStatus, 24);
    if (profileStatus !== undefined && profileStatus !== null) {
      if (!tier.PROFILE_STATUSES.has(profileStatus)) {
        throw new AppError('Validation failed', 400, 'validation_failed', { profileStatus: 'Unknown status' });
      }
      // Suspension needs a named reason the runner can appeal; a silent
      // suspension is the hidden penalty this tier exists to delete.
      const reason = normalizeString(req.body.reason, 1000);
      if (profileStatus === 'suspended' && !reason) {
        throw new AppError('Validation failed', 400, 'validation_failed', { reason: 'A suspension reason is required' });
      }
      await pool.query(
        `UPDATE restaurant_runner_independent_profiles
            SET status = $2,
                suspended_reason = CASE WHEN $2 = 'suspended' THEN $3 ELSE NULL END,
                appeal_status = CASE WHEN $2 = 'active' AND appeal_status = 'open'
                                     THEN 'overturned' ELSE appeal_status END,
                updated_at = NOW()
          WHERE user_id = $1`,
        [userId, profileStatus, reason]
      );
    }
    res.json({ updated: true });
  } catch (err) { next(err); }
};

// ---------------------------------------------------------------------
// Bond / payout / fairness remainder (D-2680..D-2685). Manager routes
// keep the canonical restaurant gate + runner.manage; self routes 404
// for non-invitees exactly like the eligibility card.
// ---------------------------------------------------------------------

function parseUuid(value) {
  const id = normalizeString(value, 64);
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? id : null;
}

async function requireStoreMember(restaurantId, userId) {
  const { rows: [row] } = await pool.query(
    `SELECT o.user_id FROM restaurant_runner_independent_store_optins o
      WHERE o.restaurant_id = $1 AND o.user_id = $2 AND o.status <> 'revoked'`,
    [restaurantId, userId]
  );
  if (!row) throw new AppError('Not found', 404, 'not_found');
  return row;
}

// Manager records an external bond deposit/withdrawal for a store
// member. Reference + idempotency key required (runnerBond enforces).
exports.recordMemberBondMovement = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const userId = parseUuid(req.params.userId);
    if (!userId) throw new AppError('Not found', 404, 'not_found');
    await requireStoreMember(restaurantId, userId);
    const direction = normalizeString(req.body.direction, 16);
    const bond = await withTransaction(pool, (client) => runnerBond.recordBondMovement(client, {
      restaurantId,
      runnerUserId: userId,
      actorUserId: req.user.id,
      direction,
      amountCents: req.body.amountCents ?? req.body.amount_cents,
      currency: req.body.currencyCode ?? req.body.currency_code,
      reference: req.body.reference,
      idempotencyKey: req.body.idempotencyKey ?? req.body.idempotency_key
        ?? req.headers['idempotency-key'],
    }), 'runner_bond_movement');
    res.status(bond.replayed ? 200 : 201).json({ bond });
  } catch (err) { next(err); }
};

exports.requestBondSlash = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const reservationId = parsePositiveInt(req.body.reservationId ?? req.body.reservation_id);
    if (!reservationId) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        reservationId: 'A bond reservation is required',
      });
    }
    const request = await withTransaction(pool, (client) => runnerBond.requestBondSlash(client, {
      restaurantId,
      reservationId,
      actorUserId: req.user.id,
      amountCents: req.body.amountCents ?? req.body.amount_cents,
      reason: req.body.reason,
      idempotencyKey: req.body.idempotencyKey ?? req.body.idempotency_key
        ?? req.headers['idempotency-key'],
    }), 'runner_bond_slash_request');
    res.status(request.replayed ? 200 : 201).json({ slash_request: request });
  } catch (err) { next(err); }
};

exports.decideBondSlash = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const requestId = parsePositiveInt(req.params.requestId);
    if (!requestId) throw new AppError('Not found', 404, 'not_found');
    const request = await withTransaction(pool, (client) => runnerBond.decideBondSlash(client, {
      restaurantId,
      requestId,
      actorUserId: req.user.id,
      approve: req.body.approve === true,
      decisionReason: req.body.decisionReason ?? req.body.decision_reason,
    }), 'runner_bond_slash_decide');
    res.json({ slash_request: request });
  } catch (err) { next(err); }
};

// Live reservations + pending slash requests for the manager surface,
// and the runner's own view of the same facts.
async function loadBondDetail(restaurantId, runnerUserId = null) {
  // Manager view is store-scoped; the runner's own view is global,
  // because their bond cover is profile-global across stores.
  const params = runnerUserId ? [runnerUserId] : [restaurantId];
  const filter = runnerUserId
    ? 'r.runner_user_id = $1'
    : 'r.restaurant_id = $1';
  const [{ rows: reservations }, { rows: slashRequests }] = await Promise.all([
    pool.query(
      `SELECT r.id, r.task_id, r.runner_user_id, r.amount_cents,
              r.slashed_cents, r.currency_code, r.status, r.reserved_at,
              r.released_at, r.release_reason
         FROM restaurant_runner_bond_reservations r
        WHERE ${filter}
        ORDER BY r.reserved_at DESC LIMIT 100`,
      params
    ),
    pool.query(
      `SELECT q.id, q.reservation_id, q.runner_user_id, q.amount_cents,
              q.currency_code, q.reason, q.status, q.requested_by,
              q.decided_by, q.decision_reason, q.created_at, q.decided_at
         FROM restaurant_runner_bond_slash_requests q
        WHERE ${runnerUserId ? 'q.runner_user_id = $1' : 'q.restaurant_id = $1'}
        ORDER BY q.created_at DESC LIMIT 100`,
      params
    ),
  ]);
  const project = (row) => ({
    ...row,
    amount_cents: Number(row.amount_cents || 0),
    ...(row.slashed_cents !== undefined
      ? { slashed_cents: Number(row.slashed_cents || 0) } : {}),
  });
  return {
    reservations: reservations.map(project),
    slash_requests: slashRequests.map(project),
  };
}

exports.getStoreBondDetail = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    res.json(await loadBondDetail(restaurantId));
  } catch (err) { next(err); }
};

exports.getMyBondDetail = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.query.restaurantId);
    if (!restaurantId) throw new AppError('Not found', 404, 'not_found');
    const row = await loadSelf(restaurantId, req.user.id);
    if (!row || row.status === 'revoked' || row.store_status === 'revoked') {
      throw new AppError('Not found', 404, 'not_found');
    }
    const detail = await loadBondDetail(restaurantId, req.user.id);
    res.json({
      bond: runnerBond.bondSummary(row),
      ...detail,
    });
  } catch (err) { next(err); }
};

// D-2683 payout reconciliation. Store-wide for managers (optionally
// one runner), own-only for the runner; both read the same reconciler.
async function loadReconciliation(restaurantId, runnerUserId = null) {
  const params = [restaurantId];
  let filter = '';
  if (runnerUserId) {
    params.push(runnerUserId);
    filter = ` AND s.runner_user_id = $${params.length}`;
  }
  const { rows: settlements } = await pool.query(
    `SELECT s.id, s.task_id, s.runner_user_id, s.status,
            s.delivery_fee_cents, s.tip_cents, s.cash_collected_cents,
            s.cash_remitted_cents, s.payment_reference, s.approved_by,
            COALESCE(o.currency_code, fr.currency_code, 'USD') AS currency_code
       FROM restaurant_runner_settlements s
       JOIN food_restaurants fr ON fr.id = s.restaurant_id
       LEFT JOIN food_orders o ON o.id = s.food_order_id
      WHERE s.restaurant_id = $1${filter}
      ORDER BY s.created_at DESC LIMIT 1001`,
    params
  );
  const truncated = settlements.length > 1000;
  const page = truncated ? settlements.slice(0, 1000) : settlements;
  const settlementIds = page.map((s) => s.id);
  const [{ rows: ledgerEvents }, { rows: reservations }] = await Promise.all([
    pool.query(
      `SELECT settlement_id, task_id, runner_user_id, event_type,
              amount_cents, currency_code, metadata
         FROM restaurant_runner_cash_ledger_events
        WHERE restaurant_id = $1
          AND (settlement_id = ANY($2::bigint[])
               OR event_type LIKE 'bond\\_%' ESCAPE '\\')
          ${runnerUserId ? 'AND runner_user_id = $3' : ''}`,
      runnerUserId
        ? [restaurantId, settlementIds, runnerUserId]
        : [restaurantId, settlementIds]
    ),
    pool.query(
      `SELECT id, task_id, runner_user_id, amount_cents, slashed_cents,
              currency_code, status
         FROM restaurant_runner_bond_reservations
        WHERE ${runnerUserId ? 'runner_user_id = $1' : 'restaurant_id = $1'}
        ORDER BY reserved_at DESC LIMIT 500`,
      runnerUserId ? [runnerUserId] : [restaurantId]
    ),
  ]);
  let profile = null;
  if (runnerUserId) {
    const { rows: [row] } = await pool.query(
      `SELECT user_id, bond_currency, bond_available_cents, bond_reserved_cents
         FROM restaurant_runner_independent_profiles WHERE user_id = $1`,
      [runnerUserId]
    );
    profile = row || null;
    // Bond events are profile-global: a deposit recorded at another
    // store still proves cover here, so the projection proof reads
    // every bond event for this runner, not only this store's.
    const { rows: globalBondEvents } = await pool.query(
      `SELECT settlement_id, task_id, runner_user_id, event_type,
              amount_cents, currency_code, metadata
         FROM restaurant_runner_cash_ledger_events
        WHERE runner_user_id = $1 AND event_type LIKE 'bond\\_%' ESCAPE '\\'
          AND restaurant_id <> $2`,
      [runnerUserId, restaurantId]
    );
    ledgerEvents.push(...globalBondEvents);
  }
  return {
    ...reconcileRunnerPayouts({
      settlements: page, ledgerEvents, reservations, profile,
    }),
    settlements_checked: page.length,
    truncated,
  };
}

exports.getStoreReconciliation = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    const runnerUserId = parseUuid(req.query.runnerUserId ?? req.query.runner_user_id);
    res.json({
      reconciliation: await loadReconciliation(restaurantId, runnerUserId),
    });
  } catch (err) { next(err); }
};

exports.getMyReconciliation = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.query.restaurantId);
    if (!restaurantId) throw new AppError('Not found', 404, 'not_found');
    const row = await loadSelf(restaurantId, req.user.id);
    if (!row || row.status === 'revoked' || row.store_status === 'revoked') {
      throw new AppError('Not found', 404, 'not_found');
    }
    res.json({
      reconciliation: await loadReconciliation(restaurantId, req.user.id),
    });
  } catch (err) { next(err); }
};

// D-2684 fairness audit for managers; the runner sees their own row
// plus the ranking-input truth, never other runners' pay.
async function loadFairnessRows(restaurantId, windowDays, runnerUserId = null) {
  const params = [restaurantId, windowDays];
  let runnerFilter = '';
  if (runnerUserId) {
    params.push(runnerUserId);
    runnerFilter = ` AND people.user_id = $${params.length}`;
  }
  const { rows } = await pool.query(
    `WITH people AS (
       SELECT assigned_to AS user_id FROM restaurant_runner_tasks
        WHERE restaurant_id = $1 AND assigned_to IS NOT NULL
       UNION
       SELECT runner_user_id FROM restaurant_runner_task_declines
        WHERE restaurant_id = $1
       UNION
       SELECT user_id FROM restaurant_runner_independent_store_optins
        WHERE restaurant_id = $1 AND status <> 'revoked'
     )
     SELECT people.user_id AS runner_user_id,
            NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS display_name,
            CASE WHEN o.user_id IS NOT NULL THEN 'independent' ELSE 'employee' END AS tier,
            (SELECT COUNT(*)::int FROM restaurant_runner_tasks t
              WHERE t.restaurant_id = $1 AND t.assigned_to = people.user_id
                AND t.created_at >= NOW() - ($2::int || ' days')::interval) AS assigned,
            (SELECT COUNT(*)::int FROM restaurant_runner_tasks t
              WHERE t.restaurant_id = $1 AND t.assigned_to = people.user_id
                AND t.status = 'Completed'
                AND t.created_at >= NOW() - ($2::int || ' days')::interval) AS completed,
            (SELECT COUNT(*)::int FROM restaurant_runner_tasks t
              WHERE t.restaurant_id = $1 AND t.assigned_to = people.user_id
                AND t.status = 'Cancelled'
                AND t.created_at >= NOW() - ($2::int || ' days')::interval) AS cancelled,
            (SELECT COUNT(*)::int FROM restaurant_runner_tasks t
              WHERE t.restaurant_id = $1 AND t.assigned_to = people.user_id
                AND t.cash_collection_required
                AND t.created_at >= NOW() - ($2::int || ' days')::interval) AS cash_jobs,
            (SELECT COUNT(*)::int FROM restaurant_runner_task_declines d
              WHERE d.restaurant_id = $1 AND d.runner_user_id = people.user_id
                AND d.created_at >= NOW() - ($2::int || ' days')::interval) AS declines,
            (SELECT COUNT(*)::int FROM restaurant_runner_tasks t
              WHERE t.restaurant_id = $1 AND t.assigned_to = people.user_id
                AND t.accepted_at IS NOT NULL
                AND EXISTS (SELECT 1 FROM restaurant_runner_task_declines d
                             WHERE d.restaurant_id = $1
                               AND d.runner_user_id = people.user_id
                               AND d.created_at < t.accepted_at)
                AND t.created_at >= NOW() - ($2::int || ' days')::interval) AS assigned_after_decline,
            (SELECT COALESCE(SUM(s.delivery_fee_cents + s.tip_cents),0)::bigint
               FROM restaurant_runner_settlements s
              WHERE s.restaurant_id = $1 AND s.runner_user_id = people.user_id
                AND s.status <> 'voided'
                AND s.created_at >= NOW() - ($2::int || ' days')::interval) AS payout_cents,
            (SELECT COUNT(*)::int FROM restaurant_runner_settlements s
              WHERE s.restaurant_id = $1 AND s.runner_user_id = people.user_id
                AND s.status <> 'voided'
                AND s.created_at >= NOW() - ($2::int || ' days')::interval) AS settlements
       FROM people
       JOIN users u ON u.id = people.user_id
       LEFT JOIN restaurant_runner_independent_store_optins o
         ON o.restaurant_id = $1 AND o.user_id = people.user_id
        AND o.status <> 'revoked'
      WHERE TRUE${runnerFilter}
      ORDER BY assigned DESC, display_name ASC NULLS LAST
      LIMIT 200`,
    params
  );
  const { rows: restrictions } = await pool.query(
    `SELECT o.user_id AS runner_user_id,
            CASE WHEN p.status = 'suspended' THEN 'suspended'
                 ELSE 'store_paused' END AS kind,
            COALESCE(p.suspended_reason, o.status_reason) AS reason,
            p.appeal_status
       FROM restaurant_runner_independent_store_optins o
       JOIN restaurant_runner_independent_profiles p ON p.user_id = o.user_id
      WHERE o.restaurant_id = $1
        AND (p.status = 'suspended' OR o.status = 'paused')
        ${runnerUserId ? 'AND o.user_id = $2' : ''}`,
    runnerUserId ? [restaurantId, runnerUserId] : [restaurantId]
  );
  return auditDispatchFairness({ rows, restrictions, windowDays });
}

function fairnessWindowDays(req) {
  const days = Number.parseInt(req.query.days, 10);
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days : 30;
}

exports.getStoreFairnessAudit = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    await requireManager(req, restaurantId);
    res.json({
      fairness: await loadFairnessRows(restaurantId, fairnessWindowDays(req)),
    });
  } catch (err) { next(err); }
};

exports.getMyFairness = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.query.restaurantId);
    if (!restaurantId) throw new AppError('Not found', 404, 'not_found');
    const row = await loadSelf(restaurantId, req.user.id);
    if (!row || row.status === 'revoked' || row.store_status === 'revoked') {
      throw new AppError('Not found', 404, 'not_found');
    }
    res.json({
      fairness: await loadFairnessRows(
        restaurantId, fairnessWindowDays(req), req.user.id
      ),
    });
  } catch (err) { next(err); }
};
