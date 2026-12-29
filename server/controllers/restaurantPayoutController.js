'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const PAYOUT_OWNER_CONTACT = [{ alias: 'u', prefix: 'owner', fields: { email: 'owner_email' } }];


// OxSteed Restaurants — Merchant payout controller (Stripe Connect Express).
//
// Mirrors the helper flow in paymentController.js (createConnectAccount /
// getConnectStatus / disconnectConnectAccount) but scoped per restaurant:
// one Stripe Express account per food_restaurants row. Restaurants can take
// orders but previously had no way to get paid; this is that link.
//
// Authorization: restaurant owner (effective_role === 'owner') or an admin
// holding the 'view_financials' grant (status reads). Staff roles (manager,
// cashier, …) can never connect or disconnect. R-5: an admin connect or
// disconnect needs manage_financials, a non-impersonated session, and a
// SECOND admin's approval in Money Approvals; the request itself changes
// nothing. D-1435 (R-5): the same write grant now fronts every other
// payout mutation too (requesting a wallet payout, confirming a
// manager-drafted payout, applying for top-up eligibility). A read grant
// never authorizes a money write; reads stay on view_financials.
// The Stripe account id is the source of truth for charges/payouts state;
// the local row caches it and is refreshed from the Stripe API on reads.

const pool = require('../db');
const stripe = require('../practice/stripeClient.js').getStripeClient();
const { isPracticeMode } = require('../practice/runtime');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { requirePermission } = require('../middleware/adminAuth');
const { requestMoneyMovementApproval, getLatestDecidedApprovalId } = require('../services/dualApprovalService');
const { sendMoneyMovementGateResult } = require('../utils/dualApprovalHttp');
const { logAdminAction } = require('../services/auditService');

// Admins act on payouts through the same grant that covers other financial
// surfaces ("View revenue, payouts, and financial data"). Reads only:
// view_financials never authorizes a mutation (D-1435, R-5).
const RESTAURANT_PAYOUTS_GRANT = 'view_financials';
// R-5: changing which Stripe account receives a restaurant's payouts is a
// money-redirect, so an admin needs the manage grant (not just the view
// grant) AND a second admin's approval. Owners act on their own account.
const RESTAURANT_PAYOUT_CONNECTION_GRANT = 'manage_financials';
// D-1435 (R-5): the same money-write grant fronts every other payout
// mutation (wallet-payout request/confirm, top-up eligibility apply).
// It is the narrowest existing write grant: manage_financials already
// gates the connect/disconnect mutations in this controller and every
// mutation in the admin restaurant-payout controller. No new grant scope.
const RESTAURANT_PAYOUT_MUTATION_GRANT = 'manage_financials';
const PAYOUT_CONNECT_MOVEMENT = 'restaurant_payout_connect';
const PAYOUT_DISCONNECT_MOVEMENT = 'restaurant_payout_disconnect';

// ── helpers ──────────────────────────────────────────────────────────────────

function parseRestaurantId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

exports._parseRestaurantId = parseRestaurantId;

// Identical access query to foodController.requireRestaurantAccess /
// restaurantOpsController.requireRestaurantAccess: the caller only ever
// touches restaurants they own or belong to.
// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// The fast-fail `!restaurantId` guard is preserved here (not inside the
// shared gate) so invalid ids keep this module's exact 404 behavior.
async function requireRestaurantAccess(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return resolveRestaurantAccess(userId, restaurantId);
}

// Stripe only allows pre-registered redirect hosts, so the onboarding return
// URL must stay on our own origin. Mirrors paymentController's sanitizer;
// restaurant onboarding returns to the merchant page.
function sanitizeOnboardingReturnPath(value) {
  if (typeof value !== 'string' || !value.trim()) return '/food/merchant';
  const clean = value.trim().split('?')[0].split('#')[0];
  if (!clean.startsWith('/') || clean.startsWith('//') || clean.includes('\\') || /[\r\n]/.test(clean)) {
    return '/food/merchant';
  }
  // Preserve only merchant context, never arbitrary redirect/query inputs.
  const parsed = new URL(value.trim(), 'https://oxsteed.com');
  const result = new URL(clean, 'https://oxsteed.com');
  if (['/restaurants/merchant', '/food/merchant'].includes(clean)) {
    const business = parsed.searchParams.get('business');
    if (/^[1-9]\d*$/.test(business || '')) result.searchParams.set('business', business);
    result.searchParams.set('tab', 'payouts');
  }
  return result.pathname + result.search;
}

function resolveAppBaseUrl() {
  const candidates = [process.env.APP_URL, process.env.CLIENT_URL, 'https://oxsteed.com'];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:')) continue;
      return url.origin;
    } catch (_) {
      // Do not use untrusted request Origin, Referer or Host for redirects.
    }
  }
  return 'https://oxsteed.com';
}

// Best-effort next-payout ETA from the connected account. Returns null when
// Stripe is unavailable, the account has no pending payout, or the SDK does
// not expose payouts (older mocks). Never throws.
async function fetchNextPayoutInfo(stripeAccountId) {
  if (!stripeAccountId || typeof stripe?.payouts?.list !== 'function') return null;
  try {
    const payouts = await stripe.payouts.list(
      { limit: 1, status: 'pending' },
      { stripeAccount: stripeAccountId }
    );
    const next = payouts && payouts.data && payouts.data[0];
    if (!next) return null;
    return {
      id: next.id,
      amount: next.amount,
      currency: next.currency,
      status: next.status,
      arrival_date: next.arrival_date ? new Date(next.arrival_date * 1000).toISOString() : null,
    };
  } catch (err) {
    logger.warn('Failed to fetch next payout for restaurant connect account', {
      accountId: stripeAccountId,
      error: err.message,
    });
    return null;
  }
}

// Refresh cached onboarding/charges/payouts flags from the Stripe API,
// exactly like refreshConnectAccountStatus in paymentController.js.
// Returns a row-shaped object plus status_verified / status_unavailable.
async function refreshRestaurantConnectStatus(restaurantId, accountRow) {
  if (!accountRow) return null;
  const unavailable = {
    ...accountRow,
    status_verified: false,
    status_unavailable: true,
    last_known_charges_enabled: !!accountRow.charges_enabled,
    last_known_payouts_enabled: !!accountRow.payouts_enabled,
    charges_enabled: false,
    payouts_enabled: false,
  };
  if ((!process.env.STRIPE_SECRET_KEY && !isPracticeMode()) || !accountRow.stripe_account_id) {
    return unavailable;
  }
  try {
    const account = await stripe.accounts.retrieve(accountRow.stripe_account_id);
    const chargesEnabled = !!account.charges_enabled;
    const payoutsEnabled = !!account.payouts_enabled;
    const onboardingComplete = !!account.details_submitted || chargesEnabled || payoutsEnabled;
    const accountStatus = chargesEnabled
      ? 'active'
      : Array.isArray(account.requirements && account.requirements.currently_due) &&
        account.requirements.currently_due.length
        ? 'restricted'
        : 'pending';
    if (
      accountRow.charges_enabled !== chargesEnabled ||
      accountRow.payouts_enabled !== payoutsEnabled ||
      accountRow.onboarding_complete !== onboardingComplete
    ) {
      await pool.query(
        `UPDATE restaurant_connect_accounts
            SET charges_enabled = $2,
                payouts_enabled = $3,
                onboarding_complete = $4,
                updated_at = NOW()
          WHERE restaurant_id = $1 AND stripe_account_id = $5`,
        [restaurantId, chargesEnabled, payoutsEnabled, onboardingComplete, accountRow.stripe_account_id]
      );
    }
    return {
      ...accountRow,
      status_verified: true,
      charges_enabled: chargesEnabled,
      payouts_enabled: payoutsEnabled,
      onboarding_complete: onboardingComplete,
      account_status: accountStatus,
      details_submitted: !!account.details_submitted,
      requirements: account.requirements || null,
      country: account.country || accountRow.country || null,
      default_currency: account.default_currency || accountRow.default_currency || null,
    };
  } catch (err) {
    // Never log the raw Stripe account id as an error secret; acct_* ids are
    // not secrets, but keep the log minimal anyway.
    logger.warn('Failed to refresh restaurant Stripe Connect account status', {
      restaurantId,
      error: err.message,
    });
    return unavailable;
  }
}

// ── authorization middleware ─────────────────────────────────────────────────
// Owner of the restaurant, or an admin holding the financial grant.
// Mounted after `authenticate`, which sets req.user / req.isAdmin /
// req.isSuperAdmin. Sets req.restaurantId and req.restaurant for handlers.
//
// Admins act on any restaurant (they may not be members of it), so they get
// a plain existence check plus the grant check instead of the membership
// query. Everyone else must be the restaurant owner; staff roles get 403.
// `allowManager` admits restaurant managers on the membership path too
// (the payout-request route: a manager's request is a draft until the
// owner confirms it, G-18). It never admits an admin: the admin leg always
// needs the grant passed in.
function buildPayoutManagerGate(adminGrant, { allowManager = false } = {}) {
  return async (req, res, next) => {
    try {
      const restaurantId = parseRestaurantId(req.params.restaurantId);
      if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
      if (req.isAdmin) {
        const { rows } = await pool.query('SELECT id FROM food_restaurants WHERE id = $1', [restaurantId]);
        if (!rows[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
        req.restaurantId = restaurantId;
        req.restaurant = { id: restaurantId, effective_role: 'admin' };
        // requirePermission reads req.isSuper (adminAuth convention); map the
        // flag authenticate set before delegating to the shared grant check.
        req.isSuper = req.isSuperAdmin;
        return requirePermission(adminGrant)(req, res, next);
      }
      const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
      req.restaurantId = restaurantId;
      req.restaurant = restaurant;
      if (restaurant.effective_role === 'owner') return next();
      if (allowManager && restaurant.effective_role === 'manager') return next();
      return next(new AppError('Only the restaurant owner can manage payouts', 403, 'forbidden'));
    } catch (err) {
      next(err);
    }
  };
}

// Connect/disconnect gate (R-5): identical owner path; admins must hold
// manage_financials. The handlers then queue admin requests for a second
// admin instead of acting.
exports.requirePayoutConnectionManager = buildPayoutManagerGate(RESTAURANT_PAYOUT_CONNECTION_GRANT);

// D-1435 (R-5): mutation gate for the remaining payout writes (wallet
// payout request/confirm, top-up eligibility apply). Identical owner path;
// admins must hold manage_financials, never the view grant. Unlike
// connect/disconnect, these handlers act directly (the wallet-payout
// confirm moves a draft to requested; the admin approval that executes
// the Stripe transfer is a separate manage_financials step), so there is
// no second-admin queue here — the grant itself is the write check.
exports.requirePayoutMutationManager = buildPayoutManagerGate(RESTAURANT_PAYOUT_MUTATION_GRANT);

// D-1435 (R-5): the payout-request leg of the mutation gate. Same admin
// grant (manage_financials), but managers pass on the membership path:
// a manager's request is a draft until the owner confirms it (G-18), so
// the request route cannot be owner-only. The service still derives the
// status from the actor and refuses non-owners/non-managers outright.
exports.requirePayoutRequestManager = buildPayoutManagerGate(
  RESTAURANT_PAYOUT_MUTATION_GRANT, { allowManager: true },
);

// G-18: read gate for payout status and balance. Owners and restaurant
// managers pass; a manager's request is a draft until the owner confirms
// it (the wallet controller and payout service derive the status from the
// actor, never from the request body). Connect/disconnect stay owner-only
// under requirePayoutConnectionManager above, and payout requests and
// confirmations stay owner-only under requirePayoutMutationManager above.
// Other staff roles still get 403.
exports.requirePayoutReader = async (req, res, next) => {
  try {
    const restaurantId = parseRestaurantId(req.params.restaurantId);
    if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    if (req.isAdmin) {
      const { rows } = await pool.query('SELECT id FROM food_restaurants WHERE id = $1', [restaurantId]);
      if (!rows[0]) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
      req.restaurantId = restaurantId;
      req.restaurant = { id: restaurantId, effective_role: 'admin' };
      req.isSuper = req.isSuperAdmin;
      return requirePermission(RESTAURANT_PAYOUTS_GRANT)(req, res, next);
    }
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    req.restaurantId = restaurantId;
    req.restaurant = restaurant;
    if (restaurant.effective_role === 'owner' || restaurant.effective_role === 'manager') return next();
    return next(new AppError('Only the restaurant owner or a manager can view payouts', 403, 'forbidden'));
  } catch (err) {
    next(err);
  }
};

// Route scope guard: this is the payout domain's restaurant gate (owner via the
// canonical restaurant gate, or a platform admin holding the payouts grant).
require('../middleware/scopeGates').markGate(exports.requirePayoutMutationManager, 'restaurant', 'payout-mutation-manager');
require('../middleware/scopeGates').markGate(exports.requirePayoutRequestManager, 'restaurant', 'payout-request-manager');
require('../middleware/scopeGates').markGate(exports.requirePayoutConnectionManager, 'restaurant', 'payout-connection-manager');
require('../middleware/scopeGates').markGate(exports.requirePayoutReader, 'restaurant', 'payout-reader');

// R-5: an admin never connects or disconnects a restaurant's Stripe payout
// account on their own say-so. The request is force-queued as a Money
// Approvals item (maker-checker, fresh checker step-up) and only a DIFFERENT
// admin's approval runs executeAdminPayoutConnect / executeAdminPayoutDisconnect.
async function queueAdminPayoutConnectionChange(req, res, action, account) {
  const restaurantId = req.restaurantId;
  const movementType = action === 'connect' ? PAYOUT_CONNECT_MOVEMENT : PAYOUT_DISCONNECT_MOVEMENT;
  const referenceKey = `restaurant-payout-${action}:${restaurantId}`;
  const decidedId = await getLatestDecidedApprovalId(movementType, referenceKey);
  const suppliedKey = String(req.get?.('Idempotency-Key') || req.body?.idempotencyKey || '').trim();
  const reason = String(req.body?.reason || '').trim().slice(0, 500) || null;
  const gate = await requestMoneyMovementApproval({
    movementType,
    forceQueue: true,
    referenceKey,
    // Connecting/disconnecting moves no money itself; amount 1 is the queue
    // placeholder (same convention as fee_config_change). The UI renders no
    // amount for these types.
    amountCents: 1,
    currencyCode: 'USD',
    requestedBy: req.user.id,
    idempotencyKey: suppliedKey || `${referenceKey}:${decidedId}`,
    payload: {
      restaurantId,
      action,
      // Disconnect is bound to the account the maker saw; the executor
      // refuses if the linked account changed in the meantime.
      stripeAccountId: account?.stripe_account_id || null,
      reason,
      makerAdminId: req.user.id,
    },
  });
  if (!gate.queued) {
    throw new AppError('Payout account change was not queued for dual approval', 500, 'payout_connection_not_queued');
  }
  if (!gate.replay) {
    await logAdminAction({
      adminId: req.user.id,
      action: `restaurant_payout_${action}_requested`,
      targetType: 'restaurant_connect_account',
      targetId: String(restaurantId),
      description: `Queued ${action} of the Stripe payout account for restaurant ${restaurantId} for second-admin approval${reason ? `: ${reason}` : ''}`,
      before: { connected: Boolean(account) },
      after: { status: 'pending_approval', approval_id: gate.approval?.id || null },
      req,
      throwOnError: true,
    });
  }
  return sendMoneyMovementGateResult(res, gate);
}

// Shared by the owner's direct disconnect and the dual-approved admin
// executor. `db` is the pool for the owner path and the decide
// transaction's client for the executor.
async function disconnectPayoutAccount(db, { restaurantId, account, userId }) {
  if (process.env.STRIPE_SECRET_KEY && account.stripe_account_id) {
    try {
      await stripe.accounts.del(account.stripe_account_id);
    } catch (stripeErr) {
      logger.warn('Stripe restaurant account disconnect failed; removing local link', {
        restaurantId,
        userId,
        error: stripeErr.message,
      });
    }
  }
  await db.query('DELETE FROM restaurant_connect_accounts WHERE restaurant_id = $1', [restaurantId]);
  // Finding 2: requested payouts have no journal and no transfer yet, so
  // they can be failed outright on disconnect instead of lingering for
  // approval against a deleted account. Approved/processing payouts keep
  // their journal; the worker revalidates their destination at claim and
  // parks them (finding 5 fail/retry) instead of paying the old account.
  const { rowCount } = await db.query(
    `UPDATE restaurant_payouts
        SET status = 'failed', failure_reason = 'Payout account disconnected', updated_at = NOW()
      WHERE restaurant_id = $1 AND status = 'requested'`,
    [restaurantId]
  );
  return rowCount;
}

/**
 * Dual-approval executor for 'restaurant_payout_connect' (R-5). Creates the
 * restaurant's Express account bound to the RESTAURANT OWNER (never the
 * admin) and links it. No onboarding link is returned to the checker: the
 * owner resumes onboarding from their own session, where connect returns
 * the link for the existing incomplete account.
 */
async function executeAdminPayoutConnect({ approval, payload, approverId, client }) {
  const restaurantId = parseRestaurantId(payload?.restaurantId);
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const { rows: [rawRestaurant] } = await client.query(
    `SELECT fr.id, fr.owner_user_id, ${contactRead.projectJoined(PAYOUT_OWNER_CONTACT)}
       FROM food_restaurants fr
       LEFT JOIN users u ON u.id = fr.owner_user_id
      WHERE fr.id = $1`,
    [restaurantId]
  );
  if (!rawRestaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const { rows: [existing] } = await client.query(
    'SELECT stripe_account_id FROM restaurant_connect_accounts WHERE restaurant_id = $1 FOR UPDATE',
    [restaurantId]
  );
  if (existing) {
    return { restaurantId, alreadyConnected: true, connected: true };
  }
  if (!process.env.STRIPE_SECRET_KEY && !isPracticeMode()) {
    throw new AppError('Stripe is not configured on the server.', 503, 'stripe_not_configured');
  }
  const restaurant = contactRead.hydrateJoined(rawRestaurant, PAYOUT_OWNER_CONTACT);
  if (contactRead.encrypted && (!restaurant.owner_user_id || !restaurant.owner_email)) {
    throw new AppError('Restaurant owner contact is unavailable', 409, 'restaurant_owner_contact_unavailable');
  }
  const account = await stripe.accounts.create(
    {
      type: 'express',
      country: 'US',
      ...(restaurant.owner_email ? { email: restaurant.owner_email } : {}),
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      metadata: {
        oxsteed_restaurant_id: String(restaurantId),
        ...(restaurant.owner_user_id ? { oxsteed_owner_user_id: String(restaurant.owner_user_id) } : {}),
      },
    },
    { idempotencyKey: `oxsteed-restaurant-connect-account:${restaurantId}:approval:${approval?.id}` }
  );
  const { rows: persisted } = await client.query(
    `INSERT INTO restaurant_connect_accounts (restaurant_id, stripe_account_id)
     VALUES ($1, $2)
     ON CONFLICT (restaurant_id)
       DO UPDATE SET stripe_account_id = restaurant_connect_accounts.stripe_account_id
     RETURNING stripe_account_id`,
    [restaurantId, account.id]
  );
  if (!persisted[0]?.stripe_account_id) {
    throw new AppError('Payment account could not be saved. Please retry.', 503, 'connect_account_persistence_failed');
  }
  logger.info('Dual-approved restaurant payout account connected', { restaurantId, approverId });
  return { restaurantId, connected: true, alreadyConnected: false, accountId: persisted[0].stripe_account_id };
}

/**
 * Dual-approval executor for 'restaurant_payout_disconnect' (R-5). Bound to
 * the Stripe account the maker saw; a changed link fails closed (the
 * approval stays pending for a reject).
 */
async function executeAdminPayoutDisconnect({ payload, approverId, client }) {
  const restaurantId = parseRestaurantId(payload?.restaurantId);
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const { rows: [account] } = await client.query(
    'SELECT * FROM restaurant_connect_accounts WHERE restaurant_id = $1 FOR UPDATE',
    [restaurantId]
  );
  if (!account) {
    return { restaurantId, disconnected: false, noAccount: true };
  }
  if (payload?.stripeAccountId && String(account.stripe_account_id) !== String(payload.stripeAccountId)) {
    throw new AppError(
      'The linked payout account changed since this disconnect was requested; reject it and request again',
      409,
      'payout_connection_changed'
    );
  }
  const failedRequestedPayouts = await disconnectPayoutAccount(client, {
    restaurantId,
    account,
    userId: approverId,
  });
  return { restaurantId, disconnected: true, failedRequestedPayouts };
}

exports.executeAdminPayoutConnect = executeAdminPayoutConnect;
exports.executeAdminPayoutDisconnect = executeAdminPayoutDisconnect;

// ── handlers ─────────────────────────────────────────────────────────────────

exports.createConnectRestaurantAccount = async (req, res, next) => {
  try {
    if (req.isAdmin) {
      // R-5: an admin request queues for a second admin; nothing touches
      // Stripe or the payout link until that approval.
      return await queueAdminPayoutConnectionChange(req, res, 'connect', null);
    }
    if (!process.env.STRIPE_SECRET_KEY && !isPracticeMode()) {
      throw new AppError('Stripe is not configured on the server.', 503, 'stripe_not_configured');
    }
    const restaurantId = req.restaurantId;
    const returnPath = sanitizeOnboardingReturnPath(req.body && req.body.return_path);
    const appBase = resolveAppBaseUrl();
    const refresh = new URL(returnPath, appBase);
    refresh.searchParams.set('refresh', 'true');
    const returned = new URL(returnPath, appBase);
    returned.searchParams.set('onboarding', 'complete');
    const refreshUrl = refresh.toString();
    const returnUrl = returned.toString();

    const existing = await pool.query(
      'SELECT * FROM restaurant_connect_accounts WHERE restaurant_id = $1',
      [restaurantId]
    );
    if (existing.rows[0]) {
      const freshExisting = await refreshRestaurantConnectStatus(restaurantId, existing.rows[0]);
      if (freshExisting.status_verified === false) {
        throw new AppError('Stripe account status is temporarily unavailable. Please retry.', 503, 'connect_status_unavailable');
      }
      const requirements = freshExisting.requirements || {};
      if (
        !freshExisting.onboarding_complete ||
        !freshExisting.charges_enabled ||
        !freshExisting.payouts_enabled ||
        (requirements.currently_due && requirements.currently_due.length) ||
        (requirements.past_due && requirements.past_due.length)
      ) {
        const link = await stripe.accountLinks.create({
          account: freshExisting.stripe_account_id,
          refresh_url: refreshUrl,
          return_url: returnUrl,
          type: 'account_onboarding',
        });
        return res.json({
          url: link.url,
          onboarding_url: link.url,
          account_id: freshExisting.stripe_account_id,
        });
      }
      return res.json({
        message: 'Account already set up',
        account: freshExisting,
      });
    }

    const account = await stripe.accounts.create(
      {
        type: 'express',
        country: 'US',
        email: req.user.email,
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        metadata: {
          oxsteed_restaurant_id: String(restaurantId),
          oxsteed_owner_user_id: String(req.user.id),
        },
      },
      {
        idempotencyKey: `oxsteed-restaurant-connect-account:${restaurantId}`,
      }
    );

    const { rows: persisted } = await pool.query(
      `INSERT INTO restaurant_connect_accounts (restaurant_id, stripe_account_id)
       VALUES ($1, $2)
       ON CONFLICT (restaurant_id)
         DO UPDATE SET stripe_account_id = restaurant_connect_accounts.stripe_account_id
       RETURNING stripe_account_id`,
      [restaurantId, account.id]
    );
    const accountId = persisted[0] && persisted[0].stripe_account_id;
    if (!accountId) {
      throw new AppError('Payment account could not be saved. Please retry.', 503, 'connect_account_persistence_failed');
    }

    const link = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: refreshUrl,
      return_url: returnUrl,
      type: 'account_onboarding',
    });
    res.json({
      url: link.url,
      onboarding_url: link.url,
      account_id: accountId,
    });
  } catch (err) {
    logger.error('Create restaurant connect account error', {
      restaurantId: req.restaurantId,
      userId: req.user && req.user.id,
      error: err.message,
    });
    next(err instanceof AppError ? err : new AppError('Failed to create payment account', 502, 'connect_account_create_failed'));
  }
};

exports.getRestaurantConnectStatus = async (req, res, next) => {
  try {
    const restaurantId = req.restaurantId;
    const result = await pool.query(
      `SELECT restaurant_id, stripe_account_id, charges_enabled, payouts_enabled, onboarding_complete
         FROM restaurant_connect_accounts
        WHERE restaurant_id = $1`,
      [restaurantId]
    );
    if (!result.rows[0]) return res.json({ connected: false });

    const refreshed = await refreshRestaurantConnectStatus(restaurantId, result.rows[0]);
    const nextPayout = refreshed.status_verified
      ? await fetchNextPayoutInfo(refreshed.stripe_account_id)
      : null;

    res.json({
      connected: true,
      ...refreshed,
      stripe_connect_ready: !!refreshed.charges_enabled,
      stripe_connect_payouts_ready: !!refreshed.payouts_enabled,
      stripe_connect_onboarded: !!refreshed.onboarding_complete,
      next_payout: nextPayout,
    });
  } catch (err) {
    logger.error('Get restaurant connect status error', {
      restaurantId: req.restaurantId,
      userId: req.user && req.user.id,
      error: err.message,
    });
    next(new AppError('Failed to get account status', 500, 'connect_status_failed'));
  }
};

exports.disconnectConnectRestaurantAccount = async (req, res, next) => {
  try {
    const restaurantId = req.restaurantId;
    const accountResult = await pool.query(
      'SELECT * FROM restaurant_connect_accounts WHERE restaurant_id = $1',
      [restaurantId]
    );
    const account = accountResult.rows[0];
    if (!account) {
      return res.json({ success: true, message: 'No connected payout account found.' });
    }
    if (req.isAdmin) {
      return await queueAdminPayoutConnectionChange(req, res, 'disconnect', account);
    }
    const failedRequested = await disconnectPayoutAccount(pool, {
      restaurantId,
      account,
      userId: req.user && req.user.id,
    });
    res.json({ success: true, message: 'Payout account disconnected.', failedRequestedPayouts: failedRequested });
  } catch (err) {
    logger.error('Disconnect restaurant connect account failed', {
      restaurantId: req.restaurantId,
      userId: req.user && req.user.id,
      error: err.message,
    });
    next(err instanceof AppError && err.statusCode < 500
      ? err
      : new AppError('Failed to disconnect payout account', 500, 'connect_disconnect_failed'));
  }
};
