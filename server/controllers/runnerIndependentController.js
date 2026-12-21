'use strict';

// Runner Phase 4 (D-2398..D-2401 eligibility, D-2435..D-2438 actor
// resolution): invite-only independent tier. Non-invitees get the same 404 as a missing resource
// on every self route, so the tier is unseen unless invited. Manager
// routes resolve through the canonical restaurant access + runner.manage
// permission; identity truth is read from the account, never asserted
// here, and no bond money moves in this checkpoint.

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const permissionsService = require('../services/permissionsService');
const tier = require('../services/runnerIndependentTier');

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
        `SELECT independent_offers_enabled, max_cash_cents
           FROM restaurant_runner_independent_store_settings WHERE restaurant_id = $1`,
        [restaurantId]
      ),
      pool.query(
        `SELECT o.user_id, o.status AS store_status, o.invited_at,
                p.status AS profile_status, p.vehicle_type, p.vehicle_verified_at,
                p.appeal_status, u.email, u.identity_verified, u.id_verified, u.didit_status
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
      },
      members: members.map((member) => ({
        user_id: member.user_id,
        email: member.email,
        store_status: member.store_status,
        profile_status: member.profile_status,
        vehicle_type: member.vehicle_type,
        vehicle_verified: Boolean(member.vehicle_verified_at),
        identity_verified: tier.identityVerified(member),
        appeal_status: member.appeal_status || null,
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
    const { rows: [invitee] } = await pool.query(
      'SELECT id FROM users WHERE lower(email) = $1 LIMIT 1', [email]
    );
    // Same refusal whether the account exists or not beyond this store:
    // the invite endpoint must not become an account-existence oracle
    // for arbitrary emails. Managers invite people they already know.
    if (!invitee) throw new AppError('That account cannot be invited', 404, 'runner_invite_unavailable');
    if (String(invitee.id) === String(req.user.id)) {
      throw new AppError('You cannot invite yourself', 400, 'runner_invite_self');
    }
    await pool.query(
      `INSERT INTO restaurant_runner_independent_profiles (user_id, invited_by)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO NOTHING`,
      [invitee.id, req.user.id]
    );
    const { rows: [optin] } = await pool.query(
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
