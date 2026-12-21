'use strict';

const pool = require('../db');
const permissionsService = require('../services/permissionsService');
const runnerContract = require('../services/runnerJobContract');
const runnerActor = require('../services/runnerActor');

// WP-070: open offers (customer name, order details) are for people who may
// take runner work there now. Tasks already assigned to the caller stay
// visible so a committed delivery can still be finished after the runner
// permission is withdrawn.
const OFFER_PERMISSIONS = ['runner.update', 'runner.manage', 'orders.manage'];
async function offerRestaurantIds(userId, workspaces) {
  const ids = [];
  for (const w of workspaces) {
    if (w.role === 'owner') { ids.push(w.restaurant_id); continue; }
    if (w.tier === 'independent') {
      // Eligible-only offers (D-2438): base eligibility here, per-offer
      // capacity/cash/bond filtering on the rows below.
      try {
        const standing = await runnerActor.loadIndependentStanding(pool, w.restaurant_id, userId);
        if (!runnerActor.standingIsRevoked(standing)
          && runnerActor.evaluateIndependentActor(standing).eligible) {
          ids.push(w.restaurant_id);
        }
      } catch (_) { /* fail closed: no offers from this workspace */ }
      continue;
    }
    try {
      const { permissions } = await permissionsService.getEffectivePermissions({
        businessId: w.business_id, userId, role: w.role, membershipId: w.membership_id,
      });
      if (permissionsService.hasAny(permissions, OFFER_PERMISSIONS)) ids.push(w.restaurant_id);
    } catch (_) { /* fail closed: no offers from this workspace */ }
  }
  return ids;
}

const AUTHORIZED_RESTAURANTS_SQL = `
  SELECT DISTINCT ON (fr.id)
         fr.id AS restaurant_id,
         fr.business_id,
         COALESCE(fr.display_name, b.business_name) AS restaurant_name,
         b.business_name,
         CASE
           WHEN b.user_id = $1 OR fr.owner_user_id = $1 THEN 'owner'
           ELSE bm.role
         END AS role,
         bm.id AS membership_id,
         uwc.last_selected_at,
         uwc.restaurant_id AS selected_restaurant_id
    FROM food_restaurants fr
    JOIN businesses b ON b.id = fr.business_id
    LEFT JOIN business_members bm
      ON bm.business_id = fr.business_id
     AND bm.member_id = $1
     AND bm.status = 'active'
    LEFT JOIN user_workspace_contexts uwc
      ON uwc.user_id = $1
     AND uwc.business_id = fr.business_id
   WHERE (b.user_id = $1 OR fr.owner_user_id = $1 OR bm.id IS NOT NULL)
     AND b.is_active != FALSE
     AND b.deleted_at IS NULL
     AND fr.status = 'active'
   ORDER BY fr.id, uwc.last_selected_at DESC NULLS LAST
`;

// A runner may belong to a business but be assigned to only some stores. Keep
// workspace discovery broad while restricting operational tasks to those
// assignments; owners retain all-store access and legacy members without an
// active assignment keep the staged all-store behavior.
const ASSIGNED_LOCATION_SCOPE_SQL = `
            AND (
              fr.owner_user_id = $1
              OR b.user_id = $1
              OR NOT EXISTS (
                SELECT 1
                  FROM restaurant_location_memberships scope_lm
                  JOIN business_members scope_bm ON scope_bm.id = scope_lm.membership_id
                 WHERE scope_lm.restaurant_id = t.restaurant_id
                   AND scope_bm.member_id = $1
                   AND scope_bm.status = 'active'
                   AND scope_lm.status = 'active'
              )
              OR t.location_id IN (
                SELECT scope_lm.location_id
                  FROM restaurant_location_memberships scope_lm
                  JOIN business_members scope_bm ON scope_bm.id = scope_lm.membership_id
                 WHERE scope_lm.restaurant_id = t.restaurant_id
                   AND scope_bm.member_id = $1
                   AND scope_bm.status = 'active'
                   AND scope_lm.status = 'active'
              )
            )`;

// Independent stores (Phase 4, D-2438): an invitee with a store opt-in
// finds the workspace without a membership. Revoked standing is
// unseen; suspended/paused/not-opted-in stores still list so assigned
// jobs and balances stay reachable, eligibility gates their offers.
const INDEPENDENT_RESTAURANTS_SQL = `
  SELECT fr.id AS restaurant_id,
         fr.business_id,
         COALESCE(fr.display_name, b.business_name) AS restaurant_name,
         b.business_name
    FROM restaurant_runner_independent_store_optins o
    JOIN restaurant_runner_independent_profiles p ON p.user_id = o.user_id
    JOIN food_restaurants fr ON fr.id = o.restaurant_id
    JOIN businesses b ON b.id = fr.business_id
   WHERE o.user_id = $1
     AND o.status != 'revoked'
     AND p.status != 'revoked'
     AND b.is_active != FALSE
     AND b.deleted_at IS NULL
     AND fr.status = 'active'
`;

async function loadWorkspaces(userId) {
  const [{ rows }, { rows: independentRows }] = await Promise.all([
    pool.query(AUTHORIZED_RESTAURANTS_SQL, [userId]),
    pool.query(INDEPENDENT_RESTAURANTS_SQL, [userId]),
  ]);
  const workspaces = rows.map((row) => ({
    restaurant_id: row.restaurant_id,
    business_id: row.business_id,
    restaurant_name: row.restaurant_name,
    business_name: row.business_name,
    role: row.role,
    tier: 'employee',
    membership_id: row.membership_id,
    last_selected_at: row.last_selected_at,
    is_selected: Number(row.selected_restaurant_id) === Number(row.restaurant_id),
  }));
  const seen = new Set(workspaces.map((w) => Number(w.restaurant_id)));
  for (const row of independentRows) {
    if (seen.has(Number(row.restaurant_id))) continue; // member row wins
    workspaces.push({
      restaurant_id: row.restaurant_id,
      business_id: row.business_id,
      restaurant_name: row.restaurant_name,
      business_name: row.business_name,
      role: runnerActor.INDEPENDENT_ROLE,
      tier: 'independent',
      membership_id: null,
      last_selected_at: null,
      is_selected: false,
    });
  }
  return workspaces;
}

exports.listWorkspaces = async (req, res, next) => {
  try {
    const workspaces = await loadWorkspaces(req.user.id);
    const selected = workspaces.find((workspace) => workspace.is_selected)
      || workspaces
      .filter((workspace) => workspace.last_selected_at)
      .sort((a, b) => new Date(b.last_selected_at) - new Date(a.last_selected_at))[0]
      || workspaces[0]
      || null;

    res.json({
      workspaces,
      selected_restaurant_id: selected?.restaurant_id || null,
    });
  } catch (err) {
    next(err);
  }
};

exports.getUnifiedInbox = async (req, res, next) => {
  try {
    const workspaces = await loadWorkspaces(req.user.id);
    const restaurantIds = workspaces.map((workspace) => workspace.restaurant_id);
    if (restaurantIds.length === 0) {
      return res.json({ workspaces: [], offers: [], assignments: [] });
    }

    const offerIds = await offerRestaurantIds(req.user.id, workspaces);
    const [{ rows: offerRows }, { rows: assignmentRows }] = await Promise.all([
      offerIds.length === 0 ? { rows: [] } : pool.query(
        `SELECT ${runnerContract.RUNNER_TASK_SELECT},
                w.business_id,
                w.restaurant_name,
                w.business_name
           FROM restaurant_runner_tasks t
           ${runnerContract.RUNNER_TASK_JOINS}
           JOIN (VALUES ${offerIds.map((_, index) => `($${index + 2}::bigint)`).join(',')}) authorized(restaurant_id)
             ON authorized.restaurant_id = t.restaurant_id
           JOIN food_restaurants fr ON fr.id = t.restaurant_id
           JOIN businesses b ON b.id = fr.business_id
           CROSS JOIN LATERAL (
             SELECT fr.business_id,
                    COALESCE(fr.display_name, b.business_name) AS restaurant_name,
                    b.business_name
           ) w
          WHERE t.assigned_to IS NULL
            ${ASSIGNED_LOCATION_SCOPE_SQL}
            AND t.status IN ('Queued','Ready')
            AND (t.offer_expires_at IS NULL OR t.offer_expires_at > NOW())
            AND NOT EXISTS (
              SELECT 1
                FROM restaurant_runner_task_declines d
               WHERE d.task_id = t.id AND d.runner_user_id = $1
            )
          ORDER BY CASE WHEN t.status = 'Ready' THEN 0 ELSE 1 END,
                   COALESCE(t.delivery_eta_at, t.created_at) ASC
          LIMIT 200`,
        [req.user.id, ...offerIds]
      ),
      pool.query(
        `SELECT ${runnerContract.RUNNER_TASK_SELECT},
                fr.business_id,
                COALESCE(fr.display_name, b.business_name) AS restaurant_name,
                b.business_name
           FROM restaurant_runner_tasks t
           ${runnerContract.RUNNER_TASK_JOINS}
           JOIN (VALUES ${restaurantIds.map((_, index) => `($${index + 2}::bigint)`).join(',')}) authorized(restaurant_id)
             ON authorized.restaurant_id = t.restaurant_id
           JOIN food_restaurants fr ON fr.id = t.restaurant_id
           JOIN businesses b ON b.id = fr.business_id
          WHERE t.assigned_to = $1
            ${ASSIGNED_LOCATION_SCOPE_SQL}
          ORDER BY CASE t.status
                     WHEN 'Ready' THEN 0
                     WHEN 'Assigned' THEN 1
                     WHEN 'Picked up' THEN 2
                     WHEN 'En route' THEN 3
                     WHEN 'Issue' THEN 4
                     WHEN 'Completed' THEN 5
                     ELSE 6
                   END,
                   t.created_at DESC
          LIMIT 300`,
        [req.user.id, ...restaurantIds]
      ),
    ]);

    // Narrow projections only: offers are pre-claim (area/cash/fee/expiry,
    // no customer identity, address, or order metadata); assignments are
    // the caller's own jobs with the assignee job card. No SELECT t.* and
    // no order metadata (tracking token/address) ever leaves this endpoint.
    const independentIds = new Set(workspaces
      .filter((w) => w.tier === 'independent')
      .map((w) => Number(w.restaurant_id)));
    // Filter on raw rows, not the projection: an unknown cash amount
    // must block an independent offer, never read as zero (D-2436).
    let visibleOfferRows = offerRows;
    if (independentIds.size > 0) {
      const activeJobs = await runnerActor.countActiveJobs(pool, req.user.id);
      const standings = new Map();
      for (const id of independentIds) {
        standings.set(id, await runnerActor.loadIndependentStanding(pool, id, req.user.id));
      }
      visibleOfferRows = offerRows.filter((row) => {
        if (!independentIds.has(Number(row.restaurant_id))) return true;
        const standing = standings.get(Number(row.restaurant_id));
        return Boolean(standing) && !runnerActor.standingIsRevoked(standing)
          && runnerActor.evaluateIndependentActor(standing, {
            offer: {
              cash_collection_required: Boolean(row.cash_collection_required)
                || runnerActor.orderCashCollectionRequired(row),
              total_cents: row.total_cents,
              currency_code: row.currency_code || null,
            },
            activeJobs,
          }).eligible;
      });
    }
    const offers = visibleOfferRows.map((row) => ({
      ...runnerContract.projectRunnerOffer(row),
      business_id: row.business_id,
      restaurant_name: row.restaurant_name,
      business_name: row.business_name,
    }));
    const assignments = assignmentRows.map((row) => ({
      ...runnerContract.projectRunnerTask(row, { userId: req.user.id, revealAddress: true }),
      business_id: row.business_id,
      restaurant_name: row.restaurant_name,
      business_name: row.business_name,
    }));
    res.json({ workspaces, offers, assignments });
  } catch (err) {
    next(err);
  }
};

exports._test = { loadWorkspaces, AUTHORIZED_RESTAURANTS_SQL, INDEPENDENT_RESTAURANTS_SQL, offerRestaurantIds };
