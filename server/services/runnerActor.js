'use strict';

// Runner Phase 4 actor resolution (D-2435..D-2438): the one truth for
// who may work runner jobs at a restaurant, for both tiers.
//
// Membership resolves first through the canonical scope model,
// unchanged. Only when that returns its 404 (no standing) does the
// resolver check independent standing: an invite profile plus a
// per-store opt-in, neither revoked, on a business that is not
// deleted. Anything else rethrows the same 404, so the tier stays
// unseen for non-invitees and this resolver grants nothing outside
// runner work: the canonical restaurant gate every other surface uses
// is not widened.
//
// An independent row carries effective_role 'independent_runner', a
// role the permission catalog does not know, so manage checks resolve
// to an empty permission set and fail closed (the regional_admin
// precedent in scopeModel). Only the runner-work gates recognize
// runner_actor.tier === 'independent', and assignee scoping in the
// handlers decides what that actor can touch.
//
// Suspended, paused, and store-not-opted-in independents still resolve
// as actors: disabling new offers must never strand an assigned job or
// a balance (D-2399). Eligibility (runnerIndependentTier), not actor
// resolution, blocks new offers and claim for them.

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const scopeModel = require('./scopeModel');
const permissionsService = require('./permissionsService');
const tier = require('./runnerIndependentTier');

const INDEPENDENT_ROLE = 'independent_runner';
const RUNNER_WORK_CODES = ['runner.update', 'runner.manage', 'orders.manage'];
// Jobs that occupy runner capacity. Ready counts only when assigned
// (the query filters on assigned_to), Queued is the unassigned pool.
const ACTIVE_JOB_STATUSES = ['Assigned', 'Ready', 'Picked up', 'En route', 'Issue'];

const STANDING_SELECT = `
  SELECT fr.id AS restaurant_id, fr.business_id, fr.owner_user_id,
         fr.display_name, fr.logo_url, fr.currency_code, fr.timezone,
         fr.status AS restaurant_status,
         o.status AS store_status, o.invited_at AS store_invited_at,
         p.status AS profile_status, p.vehicle_type, p.vehicle_verified_at,
         p.max_active_jobs, p.max_cash_cents,
         p.bond_currency, p.bond_available_cents, p.bond_reserved_cents,
         s.independent_offers_enabled, s.max_cash_cents AS store_max_cash_cents,
         u.identity_verified, u.id_verified, u.didit_status
    FROM restaurant_runner_independent_store_optins o
    JOIN restaurant_runner_independent_profiles p ON p.user_id = o.user_id
    JOIN users u ON u.id = o.user_id
    JOIN food_restaurants fr ON fr.id = o.restaurant_id
    JOIN businesses b ON b.id = fr.business_id
    LEFT JOIN restaurant_runner_independent_store_settings s
      ON s.restaurant_id = o.restaurant_id
   WHERE o.restaurant_id = $1 AND o.user_id = $2
     AND b.deleted_at IS NULL`;

async function loadIndependentStanding(db, restaurantId, userId, { forUpdate = false } = {}) {
  const { rows: [row] } = await db.query(
    `${STANDING_SELECT}${forUpdate ? ' FOR UPDATE OF o, p' : ''}`,
    [restaurantId, userId]
  );
  return row || null;
}

function standingIsRevoked(row) {
  return !row || row.profile_status === 'revoked' || row.store_status === 'revoked';
}

function actorRowFromStanding(row, userId) {
  return {
    id: row.restaurant_id,
    business_id: row.business_id,
    owner_user_id: row.owner_user_id,
    display_name: row.display_name,
    logo_url: row.logo_url,
    currency_code: row.currency_code,
    timezone: row.timezone,
    status: row.restaurant_status,
    effective_role: INDEPENDENT_ROLE,
    operator_role: INDEPENDENT_ROLE,
    effective_membership_id: null,
    membership_id: null,
    access_user_id: userId,
    runner_actor: {
      tier: 'independent',
      profile_status: row.profile_status,
      store_status: row.store_status,
      store_opted_in: row.independent_offers_enabled === true,
      standing: row,
    },
  };
}

function isIndependentActor(restaurant) {
  return restaurant?.runner_actor?.tier === 'independent';
}

/**
 * Resolve the runner actor for (user, restaurant). Returns the
 * restaurant row (member row from the scope model, or an independent
 * actor row) with runner_actor.tier set. Throws the canonical 404
 * restaurant_not_found when the user has neither membership nor
 * independent standing.
 */
async function resolveRunnerActor(userId, restaurantId, {
  db = pool,
  resolveMember = scopeModel.resolveRestaurantAccess,
  hasRunnerWorkPermission = (restaurant) => permissionsService.hasRestaurantPermission(
    restaurant, userId, RUNNER_WORK_CODES
  ),
} = {}) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  let memberRow = null;
  try {
    memberRow = await resolveMember(userId, restaurantId);
  } catch (err) {
    // Only "no standing" falls through to independent standing. A
    // deleted-business read-only refusal or any other error is final.
    if (!err || err.code !== 'restaurant_not_found') throw err;
  }
  if (memberRow) {
    // Route-gate hand-off: already resolved as an actor this request.
    if (memberRow.runner_actor?.tier === 'independent') return memberRow;
    // A member who can work runner jobs is the employee tier. A member
    // who cannot may still hold independent standing at this store;
    // resolve that instead of dead-ending them. With neither, return
    // the member row so work gates keep their current 403.
    if (memberRow.effective_role === 'owner' || await hasRunnerWorkPermission(memberRow)) {
      if (!memberRow.runner_actor) memberRow.runner_actor = { tier: 'employee' };
      return memberRow;
    }
    const standing = await loadIndependentStanding(db, restaurantId, userId);
    if (!standingIsRevoked(standing)) return actorRowFromStanding(standing, userId);
    if (!memberRow.runner_actor) memberRow.runner_actor = { tier: 'employee' };
    return memberRow;
  }
  const standing = await loadIndependentStanding(db, restaurantId, userId);
  if (standingIsRevoked(standing)) {
    throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  }
  return actorRowFromStanding(standing, userId);
}

// Eligibility inputs from a standing row, in the shape the one
// eligibility truth (runnerIndependentTier) consumes.
function eligibilityInputs(standing) {
  return {
    profile: {
      status: standing.profile_status,
      vehicle_type: standing.vehicle_type,
      vehicle_verified_at: standing.vehicle_verified_at,
      max_active_jobs: standing.max_active_jobs,
      max_cash_cents: standing.max_cash_cents,
      bond_currency: standing.bond_currency,
      bond_available_cents: standing.bond_available_cents,
      bond_reserved_cents: standing.bond_reserved_cents,
    },
    store: { status: standing.store_status },
    settings: {
      independent_offers_enabled: standing.independent_offers_enabled === true,
      max_cash_cents: standing.store_max_cash_cents,
    },
    user: standing,
  };
}

/**
 * Evaluate an independent actor, optionally for one offer/task.
 * A cash job whose amount is unknown blocks: fail closed, never guess
 * the exposure (D-2436). Offer shape: { cash_collection_required,
 * cash_due_cents | total_cents, currency_code }.
 */
function evaluateIndependentActor(restaurantOrStanding, { offer = null, activeJobs = 0 } = {}) {
  const standing = restaurantOrStanding?.runner_actor?.standing || restaurantOrStanding;
  const result = tier.evaluateIndependentEligibility({
    ...eligibilityInputs(standing),
    offer,
    activeJobs,
  });
  if (offer?.cash_collection_required
    && offer.cash_due_cents == null && offer.total_cents == null
    && !result.blockers.includes('bond_cover_insufficient')) {
    result.blockers.push('bond_cover_insufficient');
    result.eligible = false;
  }
  return result;
}

// One cash truth: food_orders has no payment_method column. Cash
// collection is derived from payment_status exactly as task creation
// freezes it (foodController/restaurantAppFlowController:
// cash_collection_required = payment_status === 'unpaid';
// 'requires_payment' is pay-now awaiting card, not cash at the door).
function orderCashCollectionRequired(order) {
  return order?.payment_status === 'unpaid';
}

// Capacity is the runner's, not the store's: active jobs count across
// every store the independent works.
async function countActiveJobs(db, userId) {
  const { rows: [row] } = await db.query(
    `SELECT COUNT(*)::int AS count
       FROM restaurant_runner_tasks
      WHERE assigned_to = $1 AND status = ANY($2::text[])`,
    [userId, ACTIVE_JOB_STATUSES]
  );
  return Number(row?.count || 0);
}

/**
 * Assignee resolution for manager assign and task creation (D-2437):
 * an active member holding a runner-work permission, or an independent
 * eligible for this job. Returns the tier; throws runner_not_eligible
 * otherwise, before assignment instead of dead-ending after it.
 * `offer` may be null when the job's cash facts are not known yet;
 * a cash-required job with unknown amount blocks independents.
 */
async function assertAssigneeCanWork(db, restaurant, assigneeId, { offer = null } = {}) {
  const { rows: [member] } = await db.query(
    `SELECT CASE WHEN b.user_id = $2 THEN 'owner' ELSE bm.role END AS role,
            bm.id AS membership_id
       FROM businesses b
       LEFT JOIN business_members bm
         ON bm.business_id = b.id AND bm.member_id = $2 AND bm.status = 'active'
      WHERE b.id = $1 AND (b.user_id = $2 OR bm.id IS NOT NULL)`,
    [restaurant.business_id, assigneeId]
  );
  if (member) {
    if (member.role === 'owner') return 'employee';
    const { permissions } = await permissionsService.getEffectivePermissions({
      businessId: restaurant.business_id,
      userId: assigneeId,
      role: member.role,
      membershipId: member.membership_id || null,
    });
    if (RUNNER_WORK_CODES.some((code) => permissions.has(code))) return 'employee';
    // A member without a runner-work permission may still hold
    // independent standing at this store; fall through to it.
  }
  const standing = await loadIndependentStanding(db, restaurant.id, assigneeId);
  if (standingIsRevoked(standing)) {
    throw new AppError('Assigned runner is not an active restaurant member', 400, 'runner_not_eligible');
  }
  const activeJobs = offer ? await countActiveJobs(db, assigneeId) : 0;
  const evaluation = evaluateIndependentActor(standing, { offer, activeJobs });
  if (!evaluation.eligible) {
    throw new AppError('Assigned runner is not eligible for this delivery', 400, 'runner_not_eligible', {
      blockers: evaluation.blockers,
    });
  }
  return 'independent';
}

module.exports = {
  INDEPENDENT_ROLE,
  RUNNER_WORK_CODES,
  ACTIVE_JOB_STATUSES,
  loadIndependentStanding,
  standingIsRevoked,
  actorRowFromStanding,
  isIndependentActor,
  resolveRunnerActor,
  evaluateIndependentActor,
  countActiveJobs,
  orderCashCollectionRequired,
  assertAssigneeCanWork,
};
