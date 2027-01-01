const sessionContextActivation = require('../security/sessionDeviceContextActivation');
const sessionContextCrypto = require('../security/sessionDeviceContextEncryption');
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const lastLoginIpActivation = require('../security/lastLoginIpActivation');
const lastLoginIp = require('../security/lastLoginIpEncryption');
const { userContactRead: contactRead } = require('../security/userContactRead');
const { reinstateStrictUserContact } = require('../security/userContactRestoration');
const db = require('../db');
const { tableExists, columnExists, probeSchema, userIdEq, ACTIVE_JOB_STATUS_SQL_IN } = require('../utils/schemaProbe');
const { logAdminAction, logUserAction } = require('../services/auditService');
const { checkInvestigationAccess } = require('../services/investigationAccessService');
const { processPaymentRefund } = require('../services/paymentRefundService');
const { sendNotification } = require('../services/notificationService');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const tokenRevocationService = require('../services/tokenRevocationService');
const { invalidateAllTokens: invalidateAllCsrfTokens } = require('../middleware/csrf');
const { withTransaction } = require('../utils/transaction');
const { enqueueMessageNotification } = require('../services/messageNotificationService');
const { parseBoundedPagination } = require('../utils/pagination');
// Dec 1 audit batch (B2, D-1133): user search/location use the shared LIKE escaper.
const { likeContains } = require('../utils/likeEscape');
const { cancelJobTransaction, finalizeJobCancellation } = require('../services/jobCancellationService');
const AppError = require('../utils/appError');
const { issueStepupChallenge, verifyStepupChallenge } = require('../services/stepupChallengeService');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const { sendMoneyMovementGateResult } = require('../utils/dualApprovalHttp');
const { latestFreshAuthEvent, FRESH_AUTH_TTL_MINUTES } = require('../middleware/requireFreshAuth');
const adminAccountRequestService = require('../services/adminAccountRequestService');
const metricsRegistry = require('../analytics/metricsRegistry');
const { generateUserId, userContactColumns } = require('../security/contactFields');
const { finishUserContactSuccessorWrite, runUserContactSourceWrite, requireStrictSuccessorRestorationMode } = require('../security/userContactSuccessor');

// Each admin report retains its existing row scope; erased/deleted actor
// identities are redacted rather than guessed from a tombstone address.
const JOB_CLIENT_CONTACT = [{ alias: 'u_c', prefix: 'client', fields: { email: 'client_email' }, deleted: 'null' }];
const JOB_DETAIL_CONTACTS = [...JOB_CLIENT_CONTACT, { alias: 'u_h', prefix: 'helper', fields: { email: 'helper_email' }, deleted: 'null' }];
const HELPER_EMAIL_CONTACT = [{ alias: 'u', prefix: 'helper', fields: { email: 'helper_email' }, deleted: 'null' }];
const USER_EMAIL_CONTACT = [{ alias: 'u', prefix: 'user', fields: { email: 'user_email' }, deleted: 'null' }];
const USER_CAMEL_EMAIL_CONTACT = [{ alias: 'u', prefix: 'user', fields: { email: 'userEmail' }, deleted: 'null' }];
const DIRECT_USER_CONTACT = [{ alias: 'u', prefix: 'user', fields: { email: 'email', phone: 'phone' }, deleted: 'null' }];
const DIRECT_USER_EMAIL_CONTACT = [{ alias: 'u', prefix: 'user', fields: { email: 'email' }, deleted: 'null' }];
const ADMIN_EMAIL_CONTACT = [{ alias: 'u', prefix: 'admin', fields: { email: 'admin_email' }, deleted: 'null' }];
const ACTOR_EMAIL_CONTACT = [{ alias: 'u', prefix: 'actor', fields: { email: 'actor_email' }, deleted: 'null' }];
const AUTHOR_EMAIL_CONTACT = [{ alias: 'u', prefix: 'author', fields: { email: 'author_email' }, deleted: 'null' }];
const readJoined = (rows, specs) => rows.map(row => contactRead.hydrateJoined(row, specs));

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AI_BOOKING_PLACEHOLDER_USER_ID = '00000000-0000-4000-8000-000000000001';
const INTERNAL_EMAIL_SUFFIX = '@oxsteed.internal';

// ── Revenue reporting helpers (RV1a) ─────────────────────────────────
// platform_ledger rows carry their own currency. Revenue math must never sum
// mixed currencies, must classify by source event type (not amount sign),
// and must not divide zero-decimal currencies (JPY, KRW, ...) by 100.
const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga',
  'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);
const REVENUE_EXPORT_ROW_LIMIT = 10000;

function revenueDivisor(currency) {
  return ZERO_DECIMAL_CURRENCIES.has(String(currency || '').toLowerCase()) ? 1 : 100;
}

function parseRevenueCurrency(query) {
  const currency = String(query && query.currency ? query.currency : 'usd').toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) {
    return { error: 'Invalid currency. Use a 3-letter ISO code.' };
  }
  return { currency };
}

// F-15: the shared hardened helper keeps exported values inert in
// spreadsheet software (hidden-lead and control-character aware).
function revenueCsvEscape(val) {
  return require('../utils/csv').csvCell(val);
}

const BOOLEAN_SETTING_KEYS = new Set([
  'maintenance_mode',
  'new_user_registrations',
  // Review P3-7-F07: 'require_id_verification' was removed (migration 825).
  // Helper ID verification is already unconditionally required at
  // finalize/listing/Tier-3 gates, so the toggle could never change behavior.
]);

const NUMERIC_SETTING_LIMITS = {
  max_job_budget: [0.01, 1000000],
  bid_expiry_hours: [1, 720],
  // Reconciled with migration 591: a zero escrow delay (immediate release)
  // is a valid legacy value, so the fallback bounds allow 0 when a row
  // carries no min/max metadata of its own.
  escrow_release_delay_hrs: [0, 720],
  min_helper_rating: [0, 5],
  // G10-8 (D-938, D-963): the consultant cut floor, in basis points.
  consultant_oxsteed_cut_floor_bps: [0, 10000],
  // G10-8 residual (item 13, D-1417): the minimum-package price floor
  // in cents and the active-referral limit cap.
  consultant_minimum_package_price_floor_cents: [0, 10000000],
  consultant_active_referral_limit_cap: [1, 100],
};

function parsePlatformSettingValue(row, rawValue) {
  const key = String(row.key || '');
  const valueType = String(row.value_type || '').toLowerCase();
  const isBoolean = valueType === 'boolean' || BOOLEAN_SETTING_KEYS.has(key);
  const isNumber = valueType === 'number' || Object.prototype.hasOwnProperty.call(NUMERIC_SETTING_LIMITS, key);

  if (isBoolean) {
    if (rawValue === true || rawValue === false) return { value: String(rawValue), normalized: rawValue };
    if (rawValue === 'true' || rawValue === 'false') return { value: rawValue, normalized: rawValue === 'true' };
    return { error: 'Boolean settings must be true or false.' };
  }

  if (isNumber) {
    const number = typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim());
    if (!Number.isFinite(number)) return { error: 'Numeric settings must contain a finite number.' };
    const bounds = NUMERIC_SETTING_LIMITS[key];
    const min = row.min_numeric_value == null ? bounds?.[0] : Number(row.min_numeric_value);
    const max = row.max_numeric_value == null ? bounds?.[1] : Number(row.max_numeric_value);
    if (Number.isFinite(min) && number < min) return { error: `Value must be at least ${min}.` };
    if (Number.isFinite(max) && number > max) return { error: `Value must be at most ${max}.` };
    return { value: String(number), normalized: number };
  }

  if (valueType === 'json') {
    try {
      const parsed = typeof rawValue === 'string' ? JSON.parse(rawValue) : rawValue;
      return { value: JSON.stringify(parsed), normalized: parsed };
    } catch {
      return { error: 'JSON settings must contain valid JSON.' };
    }
  }

  const value = String(rawValue ?? '').trim();
  if (value.length > 5000) return { error: 'Text settings cannot exceed 5,000 characters.' };
  if (key === 'support_email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { error: 'Support email must be a valid email address.' };
  }
  if (row.validation_pattern && key !== 'support_email' && !(new RegExp(row.validation_pattern).test(value))) {
    return { error: 'The setting value has an invalid format.' };
  }
  return { value, normalized: value };
}

function parseStrictBoolean(value) {
  if (value === true || value === false) return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

function isUuidParam(id) {
  return typeof id === 'string' && UUID_RE.test(id.trim());
}

function isInternalSystemUser(user = {}) {
  return (
    String(user.id || '').toLowerCase() === AI_BOOKING_PLACEHOLDER_USER_ID ||
    (contactRead.encrypted ? user.is_internal_contact_domain !== false : String(user.email || '').toLowerCase().endsWith(INTERNAL_EMAIL_SUFFIX))
  );
}

/**
 * When an admin re-enables an account (unban / reactivate), clear migration-165
 * scheduled deletion markers so the user list no longer shows "Pending deletion".
 *
 * Matches any row with a scheduled deletion that is **not** an explicit self-delete
 * (`deletion_type = 'self'`). Covers `deletion_type = 'admin'`, NULL, or legacy odd values.
 */
async function clearAdminScheduledDeletionIfPresent(userId, queryRunner = db) {
  const [hasSched, hasType, hasReason, hasAdminId] = await Promise.all([
    columnExists('users', 'deletion_scheduled_at'),
    columnExists('users', 'deletion_type'),
    columnExists('users', 'deletion_reason'),
    columnExists('users', 'deletion_admin_id'),
  ]);
  if (!hasSched) return;
  const sets = ['deleted_at = NULL', 'deletion_scheduled_at = NULL', 'updated_at = NOW()'];
  if (hasType) sets.push('deletion_type = NULL');
  if (hasReason) sets.push('deletion_reason = NULL');
  if (hasAdminId) sets.push('deletion_admin_id = NULL');

  const notSelf = hasType ? `AND (deletion_type IS DISTINCT FROM 'self')` : '';
  const { rowCount } = await queryRunner.query(
    `UPDATE users SET ${sets.join(', ')}
     WHERE ${userIdEq('id')}
       AND deletion_scheduled_at IS NOT NULL
       ${notSelf}`,
    [String(userId)]
  );
  if (rowCount === 0) {
    logger.warn('clearAdminScheduledDeletionIfPresent: no row updated', {
      userId: String(userId),
      hadDeletionTypeColumn: hasType,
    });
  }
}

/** Clears admin-scheduled deletion state and sets the account active (never for self-deletes, never for finalized deletions). */
async function reinstateAfterPendingAdminDeletion(userId, queryRunner = db, options = {}) {
  requireStrictSuccessorRestorationMode(contactRead.encrypted);
  if (contactRead.encrypted) {
    return queryRunner === db
      ? withTransaction(db, client => reinstateStrictUserContact(client, userId, process.env, options), 'restore_user_contact')
      : reinstateStrictUserContact(queryRunner, userId, process.env, options);
  }
  await clearAdminScheduledDeletionIfPresent(userId, queryRunner);
  const hasType = await columnExists('users', 'deletion_type');
  const hasFinalized = await columnExists('users', 'deletion_finalized_at');
  const notSelf = hasType ? `AND deletion_type IS DISTINCT FROM 'self'` : '';
  const notFinalized = hasFinalized ? `AND deletion_finalized_at IS NULL` : '';
  await queryRunner.query(
    `UPDATE users SET deleted_at = NULL, is_active = TRUE, updated_at = NOW()
     WHERE id::text = $1 ${notSelf} ${notFinalized}`,
    [String(userId)],
  );
}

// Exported for the admin-account approval queue (A2): the restore executor
// in adminAccountRequestService reinstates through this same helper.
exports.reinstateAfterPendingAdminDeletion = reinstateAfterPendingAdminDeletion;

/** Best-effort email + in-app for material account / admin actions (never throws). */
async function notifyUserAccountEvent(userId, { type, title, body, action_url = null, data = {} }) {
  try {
    await sendNotification({ userId, type, title, body, data, action_url });
  } catch (e) {
    logger.warn('notifyUserAccountEvent failed', { userId, type, error: e.message });
  }
}

// ─── Dashboard helpers ────────────────────────────────────────────────────────

// Canonical reporting periods live in the metrics registry (single source of
// truth; '1y' = '1 year'). investorController previously used '365 days'.
const PERIOD_INTERVAL = metricsRegistry.PERIOD_INTERVAL;
const { jobCompletionRate } = require('../analytics/operationalMetrics');

function safeInt(v) { return parseInt(v, 10) || 0; }
function safeFloat(v) { return parseFloat(v) || 0; }

// ─── DASHBOARD OVERVIEW ───────────────────────────────────────────────────────

exports.getDashboardStats = async (req, res) => {
  try {
    const period = PERIOD_INTERVAL[req.query.period] ? req.query.period : '30d';
    const { interval: cur, prev: prevInterval } = PERIOD_INTERVAL[period];

    // Probe optional tables/columns in one batched query — never throws
    const schemaProbe = await probeSchema(
      ['jobs', 'subscriptions', 'platform_ledger', 'helper_profiles', 'support_conversations', 'payouts', 'content_reports', 'disputes', 'payments', 'plans'],
      [['users', 'is_suspended']]
    );
    const hasJobs = schemaProbe.tables.has('jobs');
    const hasSubs = schemaProbe.tables.has('subscriptions');
    const hasLedger = schemaProbe.tables.has('platform_ledger');
    const hasHP = schemaProbe.tables.has('helper_profiles');
    const hasST = schemaProbe.tables.has('support_conversations');
    const hasPayouts = schemaProbe.tables.has('payouts');
    const hasMig154 = schemaProbe.columns.has('users.is_suspended');
    const hasContentReports = schemaProbe.tables.has('content_reports');

    // ── Core user stats (always available — no optional tables) ────────────
    const coreStats = await db.query(`
      SELECT
        (SELECT COUNT(*) FROM users WHERE role NOT IN ('admin','super_admin'))                                            AS total_users,
        (SELECT COUNT(*) FROM users WHERE role = 'customer')                                                             AS total_customers,
        (SELECT COUNT(*) FROM users WHERE role IN ('helper','helper_pro'))                                               AS total_helpers,
        (SELECT COUNT(*) FROM users WHERE role = 'broker')                                                               AS total_brokers,
        (SELECT COUNT(*) FROM users WHERE role NOT IN ('admin','super_admin') AND created_at >= now() - $1::interval)    AS new_users_period,
        (SELECT COUNT(*) FROM users WHERE role NOT IN ('admin','super_admin') AND created_at >= date_trunc('day',now())) AS new_users_today,
        (SELECT COUNT(*) FROM users WHERE is_active = FALSE AND role NOT IN ('admin','super_admin'))                     AS suspended_users
    `, [cur]).then(r => r.rows[0]).catch(() => ({}));

    // When migration 154 is present, refine suspended_users to also include is_suspended flag
    let suspended_users = safeInt(coreStats.suspended_users);
    if (hasMig154) {
      try {
        const { rows: sus } = await db.query(
          `SELECT COUNT(*) AS cnt FROM users WHERE (is_suspended = TRUE OR is_active = FALSE) AND role NOT IN ('admin','super_admin')`
        );
        suspended_users = safeInt(sus[0]?.cnt);
      } catch (_) {}
    }

    // ── Helper verification stats ──────────────────────────────────────────
    let verified_helpers = 0, unverified_helpers = 0;
    if (hasHP) {
      try {
        const { rows } = await db.query(`
          SELECT
            COUNT(*) FILTER (WHERE is_identity_verified = TRUE OR is_background_checked = TRUE)  AS verified,
            COUNT(*) FILTER (WHERE is_identity_verified IS NOT TRUE AND is_background_checked IS NOT TRUE) AS unverified
          FROM helper_profiles
        `);
        verified_helpers   = safeInt(rows[0]?.verified);
        unverified_helpers = safeInt(rows[0]?.unverified);
      } catch (_) {}
    }

    // ── Job stats ─────────────────────────────────────────────────────────
    let open_jobs = 0, active_jobs = 0, completed_jobs = 0, cancelled_jobs = 0,
        completed_jobs_period = 0, cancelled_jobs_period = 0, new_jobs_period = 0, new_jobs_today = 0,
        open_disputes = 0, avg_bids_per_job = null;
    if (hasJobs) {
      try {
        const { rows } = await db.query(`
          SELECT
            COUNT(*) FILTER (WHERE status = 'published')                               AS open_jobs,
            COUNT(*) FILTER (WHERE status = 'in_progress')                             AS active_jobs,
            COUNT(*) FILTER (WHERE status = 'completed')                               AS completed_jobs,
            COUNT(*) FILTER (WHERE status = 'cancelled')                               AS cancelled_jobs,
            COUNT(*) FILTER (WHERE status = 'completed' AND created_at >= now() - $1::interval) AS completed_jobs_period,
            COUNT(*) FILTER (WHERE status = 'cancelled' AND created_at >= now() - $1::interval) AS cancelled_jobs_period,
            COUNT(*) FILTER (WHERE created_at >= now() - $1::interval)                AS new_jobs_period,
            COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now()))             AS new_jobs_today,
            ROUND(AVG(bid_count) FILTER (WHERE bid_count > 0 AND created_at >= now() - $1::interval), 1) AS avg_bids_per_job
          FROM jobs
          -- Metrics registry parity (cancel_rate_pct canonical): soft-deleted
          -- jobs are excluded, matching migration 170's materialized views and
          -- the /admin/jobs drill-through list these cards link to.
          WHERE deleted_at IS NULL
        `, [cur]);
        open_jobs             = safeInt(rows[0]?.open_jobs);
        active_jobs           = safeInt(rows[0]?.active_jobs);
        completed_jobs        = safeInt(rows[0]?.completed_jobs);
        cancelled_jobs        = safeInt(rows[0]?.cancelled_jobs);
        completed_jobs_period = safeInt(rows[0]?.completed_jobs_period);
        cancelled_jobs_period = safeInt(rows[0]?.cancelled_jobs_period);
        new_jobs_period       = safeInt(rows[0]?.new_jobs_period);
        new_jobs_today        = safeInt(rows[0]?.new_jobs_today);
        avg_bids_per_job      = rows[0]?.avg_bids_per_job != null ? parseFloat(rows[0].avg_bids_per_job) : null;
      } catch (jobErr) {
        logger.warn('getDashboardStats: jobs query failed', { err: jobErr.message });
      }
    }

    // ── Open disputes (metrics registry) ──────────────────────────────────
    // Canonical: disputes table (status='open'), matching the /admin/disputes
    // drill-through target. Previously jobs.dispute_status='open' here.
    if (schemaProbe.tables.has('disputes')) {
      try {
        open_disputes = await metricsRegistry.openDisputes(db);
      } catch (disputeErr) {
        logger.warn('getDashboardStats: open disputes query failed', { err: disputeErr.message });
      }
    }

    // ── Revenue stats ─────────────────────────────────────────────────────
    // Canonical platform revenue (metrics registry: platform_revenue_cents):
    // platform take from platform_ledger, source_type IN
    // ('job_fee','subscription'), amount_cents > 0. Vertical GMVs (food,
    // tools, consulting) are separate metrics, not rival definitions.
    let total_revenue_cents = 0, revenue_period_cents = 0,
        subscription_revenue_period_cents = 0, revenue_mtd_cents = 0,
        subscription_revenue_mtd_cents = 0, refunds_period_cents = 0,
        revenue_prev_from_registry = 0;
    if (hasLedger) {
      try {
        const revenue = await metricsRegistry.platformRevenue(db, cur, 'USD');
        total_revenue_cents = revenue.total_cents;
        revenue_period_cents = revenue.period_cents;
        subscription_revenue_period_cents = revenue.subscription_period_cents;
        revenue_mtd_cents = revenue.mtd_cents;
        subscription_revenue_mtd_cents = revenue.subscription_mtd_cents;
        refunds_period_cents = revenue.refunds_period_cents;
        // Same registry call and currency as the period card, so the delta
        // compares like with like (previously an all-currency raw sum).
        revenue_prev_from_registry = revenue.prev_cents;
      } catch (_) {}
    }

    // ── Subscription count ────────────────────────────────────────────────
    let active_subscriptions = 0;
    if (hasSubs) {
      try {
        const { rows } = await db.query(`SELECT COUNT(*) AS cnt FROM subscriptions WHERE status = 'active'`);
        active_subscriptions = safeInt(rows[0]?.cnt);
      } catch (_) {}
    }

    // ── Pending payouts ───────────────────────────────────────────────────
    let pending_payouts = 0;
    if (hasPayouts) {
      try {
        // Try amount_cents first; fall back to amount * 100
        const { rows } = await db.query(
          `SELECT COALESCE(SUM(CASE WHEN amount_cents IS NOT NULL THEN amount_cents ELSE CAST(amount * 100 AS BIGINT) END), 0) AS total
           FROM payouts WHERE status = 'pending'`
        );
        pending_payouts = safeFloat(rows[0]?.total) / 100; // convert to dollars
      } catch (_) {}
    }

    // ── Support tickets ───────────────────────────────────────────────────
    let open_support_tickets = 0;
    if (hasST) {
      try {
        const { rows } = await db.query(
          `SELECT COUNT(*) AS cnt FROM support_conversations WHERE status NOT IN ('resolved','closed')`
        );
        open_support_tickets = safeInt(rows[0]?.cnt);
      } catch (_) {}
    }

    // ── Content reports ───────────────────────────────────────────────────
    let pending_reports = 0;
    if (hasContentReports) {
      try {
        const { rows } = await db.query(`SELECT COUNT(*) AS cnt FROM content_reports WHERE status = 'pending'`);
        pending_reports = safeInt(rows[0]?.cnt);
      } catch (_) {}
    }

    // ── Previous-period comparison ────────────────────────────────────────
    let new_users_prev = 0, new_jobs_prev = 0, revenue_prev_cents = 0;
    try {
      const { rows } = await db.query(
        `SELECT COUNT(*) AS cnt FROM users WHERE role NOT IN ('admin','super_admin') AND created_at BETWEEN now() - $2::interval AND now() - $1::interval`,
        [cur, prevInterval]
      );
      new_users_prev = safeInt(rows[0]?.cnt);
    } catch (_) {}
    if (hasJobs) {
      try {
        const { rows } = await db.query(
          `SELECT COUNT(*) AS cnt FROM jobs WHERE created_at BETWEEN now() - $2::interval AND now() - $1::interval`,
          [cur, prevInterval]
        );
        new_jobs_prev = safeInt(rows[0]?.cnt);
      } catch (_) {}
    }
    revenue_prev_cents = revenue_prev_from_registry;

    // ── MRR + escrow held (metrics registry) ──────────────────────────────
    // Previously hardcoded 0. MRR = active subscriptions x plan amount
    // (yearly /12); escrow = net held payments (held/disputed escrow_status
    // with authorized/captured status), floored per payment.
    let mrr_cents = 0, escrow_held_cents = 0;
    if (schemaProbe.tables.has('subscriptions') && schemaProbe.tables.has('plans')) {
      try { mrr_cents = await metricsRegistry.mrrCents(db); }
      catch (mrrErr) { logger.warn('getDashboardStats: mrr query failed', { err: mrrErr.message }); }
    }
    if (schemaProbe.tables.has('payments')) {
      try { escrow_held_cents = await metricsRegistry.escrowHeldCents(db); }
      catch (escrowErr) { logger.warn('getDashboardStats: escrow query failed', { err: escrowErr.message }); }
    }

    // ── Completion rate ────────────────────────────────────────────────────
    // T35-F01: the cohort must be consistent. Both completions and
    // cancellations are counted over the same period.
    // Registry metric job_completion_rate_pct: same cohort as the investor
    // dashboard, the query builder and alerts (decided, non-deleted jobs
    // created in the selected period).
    let completion_rate = null;
    if (hasJobs) {
      try {
        const rate = await jobCompletionRate(db, cur);
        completion_rate = rate.completion_rate_pct == null ? null : Math.round(rate.completion_rate_pct);
      } catch (rateErr) { logger.warn('getDashboardStats: completion rate failed', { err: rateErr.message }); }
    }

    const stats = {
      total_users:          safeInt(coreStats.total_users),
      total_customers:      safeInt(coreStats.total_customers),
      total_helpers:        safeInt(coreStats.total_helpers),
      total_brokers:        safeInt(coreStats.total_brokers),
      new_users_period:     safeInt(coreStats.new_users_period),
      new_users_today:      safeInt(coreStats.new_users_today),
      suspended_users,
      verified_helpers,
      unverified_helpers,
      open_jobs,
      active_jobs,
      completed_jobs,
      cancelled_jobs,
      new_jobs_period,
      new_jobs_today,
      open_disputes,
      avg_bids_per_job,
      completion_rate,
      total_revenue_cents,
      revenue_period_cents,
      subscription_revenue_period_cents,
      revenue_mtd_cents,
      subscription_revenue_mtd_cents,
      refunds_period_cents,
      active_subscriptions,
      pending_payouts,
      open_support_tickets,
      pending_reports,
      new_users_delta:     safeInt(coreStats.new_users_period) - new_users_prev,
      new_jobs_delta:      new_jobs_period - new_jobs_prev,
      revenue_delta_cents: revenue_period_cents - revenue_prev_cents,
      // Legacy aliases
      new_users_30d: safeInt(coreStats.new_users_period),
      new_jobs_30d:  new_jobs_period,
      escrow_held:   escrow_held_cents,
    };

    res.json({ stats, period, mrr: mrr_cents });
  } catch (err) {
    logger.error('getDashboardStats error', { err });
    res.status(500).json({ error: 'Failed to load dashboard stats.' });
  }
};

// ─── REVENUE CHART (period-aware, broken out by type) ─────────────────────────

exports.getRevenueChart = async (req, res) => {
  try {
    const { currency, error } = parseRevenueCurrency(req.query);
    if (error) return res.status(400).json({ error });
    const hasLedger = await tableExists('platform_ledger');
    if (!hasLedger) return res.json({ chart: [], totals: { job_fee: 0, subscription: 0, refunds: 0 }, period: req.query.period || '30d', currency });

    const period = PERIOD_INTERVAL[req.query.period] ? req.query.period : '30d';
    const { interval, trunc } = PERIOD_INTERVAL[period];

    // Per-bucket revenue comes from the registry (platformRevenueByPeriod),
    // sharing the canonical take list with platformRevenue, so this chart
    // cannot silently diverge from the dashboard headline if that list
    // ever gains a type.
    const rows = await metricsRegistry.platformRevenueByPeriod(db, interval, trunc, currency);

    // Aggregate totals for the summary line
    const totals = rows.reduce((acc, r) => ({
      job_fee:      acc.job_fee      + parseInt(r.job_fee_cents, 10),
      subscription: acc.subscription + parseInt(r.subscription_cents, 10),
      refunds:      acc.refunds      + parseInt(r.refunds_cents, 10),
    }), { job_fee: 0, subscription: 0, refunds: 0 });

    res.json({ chart: rows, totals, period, currency });
  } catch (err) {
    logger.error('getRevenueChart error', { err });
    res.status(500).json({ error: 'Failed to load revenue chart.' });
  }
};

// ─── DASHBOARD RECENT ACTIVITY ────────────────────────────────────────────────

exports.getDashboardActivity = async (req, res) => {
  try {
    const { limit } = parseBoundedPagination(req.query, { defaultLimit: 20, maxLimit: 50 });
    const events = [];

    const [hasJobs, hasST, hasHP, hasMig154] = await Promise.all([
      tableExists('jobs'),
      tableExists('support_conversations'),
      tableExists('helper_profiles'),
      columnExists('users', 'is_suspended'),
    ]);

    // Recent user signups
    try {
      const { rows } = await db.query(
        `SELECT 'user_registered' AS type, u.id AS entity_id,
                u.first_name || ' ' || u.last_name AS label,
                u.role, u.created_at AS occurred_at
         FROM users u
         WHERE u.role NOT IN ('admin','super_admin')
         ORDER BY u.created_at DESC LIMIT $1`,
        [limit]
      );
      events.push(...rows);
    } catch (_) {}

    // Recent jobs
    if (hasJobs) {
      try {
        const { rows } = await db.query(
          `SELECT j.status || '_job' AS type, j.id AS entity_id,
                  j.title AS label, j.status, j.created_at AS occurred_at
           FROM jobs j
           ORDER BY j.created_at DESC LIMIT $1`,
          [limit]
        );
        events.push(...rows);
      } catch (_) {}
    }

    // Recent support tickets
    if (hasST) {
      try {
        const { rows } = await db.query(
          `SELECT 'support_ticket' AS type, t.id AS entity_id,
                  t.subject AS label, t.status, t.created_at AS occurred_at
           FROM support_conversations t
           ORDER BY t.created_at DESC LIMIT $1`,
          [limit]
        );
        events.push(...rows);
      } catch (_) {}
    }

    // Sort all events by occurred_at desc, take top N
    events.sort((a, b) => new Date(b.occurred_at) - new Date(a.occurred_at));
    res.json({ activity: events.slice(0, limit) });
  } catch (err) {
    logger.error('getDashboardActivity error', { err });
    res.status(500).json({ error: 'Failed to load activity.' });
  }
};

// ─── DASHBOARD GEOGRAPHIC DISTRIBUTION ───────────────────────────────────────

exports.getDashboardGeo = async (req, res) => {
  try {
    const hasJobs = await tableExists('jobs');
    const [userGeo, jobGeo] = await Promise.all([
      db.query(
        `SELECT TRIM(city) AS city, TRIM(state) AS state, COUNT(*) AS count
         FROM users
         WHERE role NOT IN ('admin','super_admin') AND city IS NOT NULL AND city <> ''
         GROUP BY 1, 2 ORDER BY count DESC LIMIT 10`
      ).then(r => r.rows).catch(() => []),
      hasJobs
        ? db.query(
            `SELECT TRIM(location_city) AS city, TRIM(location_state) AS state, COUNT(*) AS count
             FROM jobs
             WHERE location_city IS NOT NULL AND location_city <> ''
             GROUP BY 1, 2 ORDER BY count DESC LIMIT 10`
          ).then(r => r.rows).catch(() => [])
        : Promise.resolve([]),
    ]);
    res.json({ userGeo, jobGeo });
  } catch (err) {
    logger.error('getDashboardGeo error', { err });
    res.status(500).json({ error: 'Failed to load geo data.' });
  }
};

// USER MANAGEMENT
// ADM-060: 60s cache for the filter-independent user-list summary stats.
let getUsersSummaryCache = { data: null, at: 0 };

exports.getUsers = async (req, res) => {
  try {
    const {
      search, role, status, plan, location, verified,
      sort = 'created_at', order = 'desc'
    } = req.query;
    const { page, limit, offset } = parseBoundedPagination(req.query, { defaultLimit: 25, maxLimit: 100 });
    // User management is intentionally separate from financial visibility.
    // Do not include payout totals for a manage_users-only admin; the route's
    // management grant must not become an implicit view_financials grant.
    const canViewFinancials = req.user?.role === 'super_admin'
      || await hasGlobalGrant(req.user?.id, 'view_financials');
    const params = [];
    let paramIdx = 1;

    // Base exclusion: Never return administrative or internal system accounts via the standard user list.
    const baseConditions = [
      `u.role NOT IN ('admin','super_admin')`,
      `u.id::text <> '${AI_BOOKING_PLACEHOLDER_USER_ID}'`,
      contactRead.encrypted ? 'u.is_internal_contact_domain IS FALSE' : `LOWER(u.email) NOT LIKE '%${INTERNAL_EMAIL_SUFFIX}'`,
    ];

    if (search) {
      if (contactRead.encrypted) {
        const nameParam = `$${paramIdx++}`;
        params.push(likeContains(search));
        const exact = contactRead.exactSearch(String(search), { alias: 'u', param: paramIdx });
        baseConditions.push(`(${[
          `u.first_name ILIKE ${nameParam} ESCAPE '\\'`, `u.last_name ILIKE ${nameParam} ESCAPE '\\'`,
          `u.id::text ILIKE ${nameParam} ESCAPE '\\'`, ...exact.clauses,
        ].join(' OR ')})`);
        params.push(...exact.params); paramIdx += exact.params.length;
      } else {
        baseConditions.push(`(u.first_name ILIKE $${paramIdx} ESCAPE '\\' OR u.last_name ILIKE $${paramIdx} ESCAPE '\\' OR u.email ILIKE $${paramIdx} ESCAPE '\\' OR u.phone ILIKE $${paramIdx} ESCAPE '\\')`);
        params.push(likeContains(search)); paramIdx++;
      }
    }
    if (role) { baseConditions.push(`u.role = $${paramIdx++}`); params.push(role); }
    if (location) {
      baseConditions.push(`(u.city ILIKE $${paramIdx} ESCAPE '\\' OR u.state ILIKE $${paramIdx} ESCAPE '\\' OR u.zip_code ILIKE $${paramIdx} ESCAPE '\\')`);
      params.push(likeContains(location)); paramIdx++;
    }

    // Check which optional tables/columns exist
    const [hasSubs, hasHP, hasJobs, hasPayouts, hasDeletionCols] = await Promise.all([
      tableExists('subscriptions'),
      tableExists('helper_profiles'),
      tableExists('jobs'),
      tableExists('payouts'),
      columnExists('users', 'deletion_scheduled_at'),
    ]);
    const hasPlanTable = hasSubs && await tableExists('plans');

    // Dec 1 audit batch (B1, D-1132): the old `banned` filter mixed every
    // inactive state. The five statuses below partition the inactive set
    // with precedence soft-deleted > scheduled deletion > suspension >
    // banned, so each filter and its summary tile count the same users.
    const notDeleted = `u.deleted_at IS NULL`;
    const notScheduled = hasDeletionCols ? ` AND u.deletion_scheduled_at IS NULL` : '';
    if (status === 'active') baseConditions.push(`u.is_active = true`);
    else if (status === 'banned') baseConditions.push(
      `u.is_active = false AND COALESCE(u.is_suspended, FALSE) = FALSE AND ${notDeleted}${notScheduled}`);
    else if (status === 'suspended_until') baseConditions.push(
      `COALESCE(u.is_suspended, FALSE) = TRUE AND u.suspended_until IS NOT NULL AND ${notDeleted}`);
    else if (status === 'suspended') baseConditions.push(
      `COALESCE(u.is_suspended, FALSE) = TRUE AND u.suspended_until IS NULL AND ${notDeleted}`);
    else if (status === 'scheduled_deletion') baseConditions.push(
      hasDeletionCols ? `u.deletion_scheduled_at IS NOT NULL AND ${notDeleted}` : 'FALSE');
    else if (status === 'soft_deleted') baseConditions.push(`u.deleted_at IS NOT NULL`);

    if (plan && hasPlanTable) { baseConditions.push(`p.slug = $${paramIdx++}`); params.push(plan); }

    // Verified filter (QW3 analytics follow-up): mirrors the dashboard
    // helper-verification stats. verified=true -> identity OR background
    // verified; verified=false -> the negation (IS NOT TRUE is NULL-safe so
    // users without a helper profile are treated as unverified, matching
    // the dashboard's unverified_helpers stat). The param is validated
    // strictly server-side and only ever adds an AND clause on top of the
    // existing scoping. Requires the helper_profiles LEFT JOIN below.
    let verifiedFilterActive = false;
    if (hasHP && (verified === 'true' || verified === 'false')) {
      baseConditions.push(verified === 'true'
        ? '(hp.is_identity_verified = TRUE OR hp.is_background_checked = TRUE)'
        : '(hp.is_identity_verified IS NOT TRUE AND hp.is_background_checked IS NOT TRUE)');
      verifiedFilterActive = true;
    }

    const allowedSorts = ['created_at', 'first_name', 'email', 'last_login_at'];
    // avg_rating sort must be prefixed with hp. when hasHP, falls back to u.created_at otherwise
    const sortIsRating = sort === 'avg_rating' && hasHP;
    const safeSort = sortIsRating ? 'hp.avg_rating' : (contactRead.encrypted && sort === 'email' ? 'u.first_name' : allowedSorts.includes(sort) ? `u.${sort}` : 'u.created_at');
    const safeOrder = order === 'asc' ? 'ASC' : 'DESC';

    const finalWhereClause = `WHERE ${baseConditions.join(' AND ')}`;

    const selectCols = [
      // Core user fields. Note: users table has no avatar_url column — avatar comes from helper_profiles.
      `u.id, u.first_name, u.last_name, ${contactRead.projectJoined(DIRECT_USER_CONTACT)}, u.role, u.is_active, u.created_at, u.email_verified, u.is_verified, u.last_login_at`,
      'u.city, u.state, u.zip_code',
      'u.subscription_status AS user_sub_status',
      'u.deleted_at, COALESCE(u.is_suspended, FALSE) AS is_suspended, u.suspended_until, COALESCE(u.is_banned, FALSE) AS is_banned',
      // Migration-165 deletion scheduling columns (only when present)
      ...(hasDeletionCols ? ['u.deletion_scheduled_at, u.deletion_type, u.deletion_reason'] : []),
    ];
    const joins = [];
    if (hasSubs) {
      joins.push("LEFT JOIN subscriptions s ON s.user_id = u.id AND s.status = 'active'");
      selectCols.push('s.status AS subscription_status, s.current_period_end');
    } else { selectCols.push('NULL AS subscription_status, NULL AS current_period_end'); }
    if (hasPlanTable) {
      joins.push('LEFT JOIN plans p ON p.id = s.plan_id');
      selectCols.push('p.slug AS plan_slug, p.name AS plan_name');
    } else { selectCols.push('NULL AS plan_slug, NULL AS plan_name'); }
    if (hasHP) {
      joins.push('LEFT JOIN helper_profiles hp ON hp.user_id = u.id');
      // profile_photo_url aliased as avatar_url so the frontend can use user.avatar_url uniformly
      selectCols.push('hp.avg_rating, hp.completed_jobs_count, hp.total_reviews, hp.is_background_checked, hp.is_identity_verified, hp.tier AS helper_tier, hp.profile_photo_url AS avatar_url');
    } else { selectCols.push('NULL AS avg_rating, NULL AS completed_jobs_count, NULL AS total_reviews, NULL AS is_background_checked, NULL AS is_identity_verified, NULL AS helper_tier, NULL AS avatar_url'); }
    if (hasJobs) {
      // Correlated subqueries here are index-backed (idx_jobs_client,
      // idx_jobs_helper) and run only for the paginated rows; a grouped
      // JOIN would aggregate the whole jobs table per page load.
      selectCols.push("(SELECT COUNT(*) FROM jobs WHERE client_id = u.id) AS jobs_posted");
      selectCols.push("(SELECT COUNT(*) FROM jobs WHERE assigned_helper_id = u.id AND status = 'completed') AS jobs_completed_as_helper");
    } else { selectCols.push('0 AS jobs_posted, 0 AS jobs_completed_as_helper'); }
    if (hasPayouts && canViewFinancials) {
      // ADM-061: backed by idx_payouts_user_status (migration 834).
      selectCols.push("(SELECT COALESCE(SUM(amount_cents),0)/100.0 FROM payouts WHERE user_id = u.id AND status = 'paid') AS earnings_total");
    } else { selectCols.push('0 AS earnings_total'); }

    const { rows: users } = await db.query(`
      SELECT ${selectCols.join(', ')}
      FROM users u
      ${joins.join(' ')}
      ${finalWhereClause}
      ORDER BY ${safeSort} ${safeOrder} NULLS LAST${contactRead.encrypted ? (safeSort === 'u.first_name' ? `, u.last_name ${safeOrder} NULLS LAST, u.id ASC` : ", u.id ASC") : ''}
      LIMIT $${paramIdx++} OFFSET $${paramIdx++}
    `, [...params, limit, offset]);

    const countJoins = hasSubs ? "LEFT JOIN subscriptions s ON s.user_id = u.id AND s.status = 'active'" : '';
    const countJoins2 = hasPlanTable ? 'LEFT JOIN plans p ON p.id = s.plan_id' : '';
    // The verified filter references the hp alias, which the count query does
    // not join by default; add the 1:1 LEFT JOIN only when the filter is active.
    const countJoins3 = verifiedFilterActive ? 'LEFT JOIN helper_profiles hp ON hp.user_id = u.id' : '';
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*) FROM users u ${countJoins} ${countJoins2} ${countJoins3} ${finalWhereClause}`,
      params
    );

    // Summary stats (always across all non-admin users, ignoring current filters).
    // ADM-060: filter-independent, so cache for 60s instead of re-scanning the
    // whole users table on every list request (including debounced keystrokes
    // and pagination).
    // Dec 1 audit batch (B1, D-1132): the old `suspended` bucket mixed
    // bans, suspensions, scheduled deletions and soft-deletes. The five
    // split counts below use the same conditions as the status filters,
    // so a tile and its filter always agree; `suspended` keeps its old
    // is_active=false meaning for compatibility. The `helpers` bucket now
    // applies the placeholder/internal-email exclusions every other
    // bucket applies.
    const now = Date.now();
    if (!getUsersSummaryCache.data || now - getUsersSummaryCache.at > 60000) {
      const systemExclusion = contactRead.encrypted ? 'is_internal_contact_domain IS FALSE' : `LOWER(email) NOT LIKE '%${INTERNAL_EMAIL_SUFFIX}'`;
      const excl = `role NOT IN ('admin','super_admin') AND id::text <> '${AI_BOOKING_PLACEHOLDER_USER_ID}' AND ${systemExclusion}`;
      const splitFilters = [
        `COUNT(*) FILTER (WHERE ${excl} AND is_active = false AND COALESCE(is_suspended, FALSE) = FALSE AND deleted_at IS NULL${hasDeletionCols ? ' AND deletion_scheduled_at IS NULL' : ''}) AS banned`,
        `COUNT(*) FILTER (WHERE ${excl} AND COALESCE(is_suspended, FALSE) = TRUE AND suspended_until IS NOT NULL AND deleted_at IS NULL) AS suspended_until`,
        `COUNT(*) FILTER (WHERE ${excl} AND COALESCE(is_suspended, FALSE) = TRUE AND suspended_until IS NULL AND deleted_at IS NULL) AS suspended_indefinite`,
        ...(hasDeletionCols
          ? [`COUNT(*) FILTER (WHERE ${excl} AND deletion_scheduled_at IS NOT NULL AND deleted_at IS NULL) AS scheduled_deletion`]
          : []),
        `COUNT(*) FILTER (WHERE ${excl} AND deleted_at IS NOT NULL) AS soft_deleted`,
      ];
      const { rows: summaryRows } = await db.query(`
      SELECT
        COUNT(*) FILTER (WHERE ${excl})                             AS total,
        COUNT(*) FILTER (WHERE ${excl} AND is_active = true)        AS active,
        COUNT(*) FILTER (WHERE ${excl} AND is_active = false)       AS suspended,
        COUNT(*) FILTER (WHERE role IN ('helper','helper_pro') AND ${excl}) AS helpers,
        COUNT(*) FILTER (WHERE role = 'customer' AND id::text <> '${AI_BOOKING_PLACEHOLDER_USER_ID}' AND ${systemExclusion})                                               AS customers,
        COUNT(*) FILTER (WHERE ${excl} AND created_at >= now() - interval '7 days') AS new_this_week,
        ${splitFilters.join(',\n        ')}
      FROM users
    `);
      getUsersSummaryCache = { data: summaryRows[0], at: now };
    }

    res.json({
      users: readJoined(users, DIRECT_USER_CONTACT),
      ...(contactRead.encrypted ? { contact_search: { mode: 'exact_email_phone', partial: ['first_name', 'last_name', 'id'], email_sort: 'name_id' } } : {}),
      total: parseInt(countRows[0].count),
      page: parseInt(page),
      limit: parseInt(limit),
      pages: Math.ceil(countRows[0].count / limit),
      summary: getUsersSummaryCache.data,
    });
  } catch (err) {
    logger.error('getUsers error', { err });
    res.status(500).json({ error: 'Failed to fetch users.' });
  }
};

// Email-audit batch A8 (D-1007): masking standard for the admin user
// detail view. Delegated admins see masked identifiers by default; only
// an active investigation grant covering this exact user reveals the
// full values (and that reveal is audited). Names, city/state, roles,
// flags, and Stripe account identifiers stay visible: they are what the
// admin needs to route and act on the account, and they do not identify
// the person on their own.
function maskDetailEmail(email) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at <= 0) return value ? '[redacted]' : null;
  return `${value[0]}***@${value.slice(at + 1)}`;
}
function maskDetailPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  return `***${digits.slice(-4)}`;
}
function maskDetailZip(zip) {
  const value = String(zip || '');
  if (!value) return null;
  return value.length >= 3 ? `${value.slice(0, 3)}**` : '***';
}
function maskUserDetailPII(user) {
  return {
    ...user,
    email: maskDetailEmail(user.email),
    phone: maskDetailPhone(user.phone),
    phone_number: maskDetailPhone(user.phone_number),
    last_login_ip: user.last_login_ip ? '***.***.***.***' : null,
    zip_code: maskDetailZip(user.zip_code),
  };
}

exports.getUserDetail = async (req, res) => {
  try {
    const { userId } = req.params;
    if (String(userId || '').toLowerCase() === AI_BOOKING_PLACEHOLDER_USER_ID) {
      return res.status(404).json({ error: 'System account is hidden from user management.' });
    }

    const hasHP   = await tableExists('helper_profiles');
    const hasSubs = await tableExists('subscriptions');
    const hasPlanTable = hasSubs && await tableExists('plans');
    const hasCA   = await tableExists('connect_accounts');

    // Check for columns added in migration 154 (non-fatal if migration hasn't run)
    const [hasMig154Cols, hasPhoneNumber] = await Promise.all([
      columnExists('users', 'is_suspended'),
      columnExists('users', 'phone_number'),
    ]);

    // Explicit list of columns to retrieve. NEVER use SELECT * in production to
    // prevent leaking sensitive internal flags or secrets (e.g. password_hash, otp_secret).
    const cols = [
      'u.id', 'u.first_name', 'u.last_name', contactRead.projectJoined(DIRECT_USER_CONTACT), 'u.role', 'u.is_active',
      ...(contactRead.encrypted ? ['u.is_internal_contact_domain'] : []), 'u.created_at', 'u.updated_at', 'u.email_verified', 'u.is_verified',
      'u.onboarding_status', 'u.onboarding_completed', 'u.contact_completed', 'u.profile_completed',
      'u.tier_selected', 'u.w9_completed', 'u.terms_accepted', 'u.membership_tier', 'u.id_verified',
      'u.background_check_passed', 'u.city', 'u.state', 'u.zip_code',
      'u.didit_status', 'u.didit_verified_at',
      'COALESCE(u.didit_enforcement_required, FALSE) AS didit_enforcement_required',
      'u.last_login_at',
      'u.subscription_status', 'u.background_check_status', 'u.identity_verified',
    ];
    if (hasPhoneNumber) cols.push('u.phone_number');

    // Columns added in migration 154 — only include when the migration has run
    if(lastLoginIpActivation.strictRead&&!hasMig154Cols)throw new Error('Last login IP encryption unavailable');
    if (hasMig154Cols) {
      cols.push(
        lastLoginIpActivation.strictRead ? lastLoginIp.projection() : 'u.last_login_ip',
        'COALESCE(u.is_suspended, FALSE) AS is_suspended',
        'u.suspended_until',
        'u.suspension_reason',
        'COALESCE(u.is_restricted, FALSE) AS is_restricted',
        'u.restriction_reason',
        'COALESCE(u.warning_count, 0) AS warning_count',
        'u.bio',
        'u.country',
      );
    } else {
      // Provide safe defaults so the frontend never receives undefined for these fields
      cols.push(
        'NULL AS last_login_ip',
        'FALSE AS is_suspended',
        'NULL AS suspended_until',
        'NULL AS suspension_reason',
        'FALSE AS is_restricted',
        'NULL AS restriction_reason',
        '0 AS warning_count',
        'NULL AS bio',
        "NULL AS country",
      );
    }

    const joins = [];
    if(lastLoginIpActivation.strictRead)joins.push(lastLoginIp.strictJoin);
    if (hasSubs) { joins.push("LEFT JOIN subscriptions s ON s.user_id = u.id AND s.status = 'active'"); cols.push('s.status AS sub_status, s.stripe_subscription_id, s.current_period_start, s.current_period_end, s.cancel_at_period_end'); }
    if (hasPlanTable) { joins.push('LEFT JOIN plans p ON p.id = s.plan_id'); cols.push('p.slug AS plan_slug, p.name AS plan_name'); }
    if (hasHP)   { joins.push('LEFT JOIN helper_profiles hp ON hp.user_id = u.id'); cols.push('hp.bio_short, hp.bio_long, hp.avg_rating, hp.total_reviews, hp.completed_jobs_count, hp.is_background_checked, hp.is_identity_verified, hp.tier AS helper_tier, hp.hourly_rate_min, hp.hourly_rate_max, hp.service_city, hp.service_state, hp.profile_photo_url AS hp_profile_photo_url, hp.stripe_account_id AS hp_stripe_account_id, hp.stripe_charges_enabled AS hp_charges_enabled, hp.stripe_payouts_enabled AS hp_payouts_enabled'); }
    // connect_accounts is the authoritative source for Stripe Connect status
    if (hasCA)   { joins.push('LEFT JOIN connect_accounts ca ON ca.user_id = u.id'); cols.push('ca.stripe_account_id AS ca_stripe_account_id, ca.charges_enabled AS ca_charges_enabled, ca.payouts_enabled AS ca_payouts_enabled, ca.onboarding_complete AS ca_onboarding_complete'); }
    
    const { rows: userRows } = await db.query(`SELECT ${cols.join(', ')} FROM users u ${joins.join(' ')} WHERE u.id = $1`, [userId]);
    if (!userRows.length) return res.status(404).json({ error: 'User not found.' });

    const projected = userRows[0];
    if (isInternalSystemUser(projected)) {
      return res.status(404).json({ error: 'System account is hidden from user management.' });
    }
    // ADM-007: admin/super_admin accounts are untouchable by delegated
    // admins. The user list deliberately hides admin roles; the detail
    // endpoint must not leak their full PII/operational payload to a
    // manage_users-only admin. Super-admins retain access.
    if (['admin', 'super_admin'].includes(projected.role) && req.user?.role !== 'super_admin') {
      return res.status(403).json({ error: 'Cannot view admin account details.' });
    }
    const raw = lastLoginIp.hydrateDisplay(contactRead.hydrateJoined(projected, DIRECT_USER_CONTACT));
    if (contactRead.encrypted) {
      delete raw.is_internal_contact_domain;
      if (projected.__uc_user_deleted_at != null) raw.phone_number = null;
    }
    // Normalize field names to match what the admin UI expects.
    // connect_accounts is authoritative for Stripe Connect fields; fall back to
    // helper_profiles for deployments that haven't migrated to connect_accounts.
    const user = {
      ...raw,
      phone: contactRead.encrypted ? raw.phone : raw.phone || raw.phone_number || null,
      avatar_url:          raw.hp_profile_photo_url || null,
      id_verified:         raw.identity_verified ?? raw.is_identity_verified ?? false,
      stripe_account_id:   raw.ca_stripe_account_id   || raw.hp_stripe_account_id   || null,
      charges_enabled:     raw.ca_charges_enabled      ?? raw.hp_charges_enabled      ?? false,
      payouts_enabled:     raw.ca_payouts_enabled      ?? raw.hp_payouts_enabled      ?? false,
      onboarding_complete: raw.ca_onboarding_complete  ?? false,
      average_rating:      raw.avg_rating,
      completed_jobs:      raw.completed_jobs_count,
    };

    // A8: mask PII by default for delegated admins. Super-admins see
    // the full detail as before. A delegated admin holding an active,
    // unexpired, unrevoked investigation grant covering this exact user
    // sees the full identifiers, and that reveal is written to the audit
    // log with the grant's purpose and approver.
    let piiMasked = false;
    let detailUser = user;
    if (req.user?.role !== 'super_admin') {
      const check = await checkInvestigationAccess(req.user.id, userId);
      if (check.granted) {
        await logAdminAction({
          adminId: req.user.id,
          action: 'user_detail_pii_revealed',
          targetType: 'user',
          targetId: userId,
          description: `Admin viewed full identifiers for ${user.first_name} ${user.last_name} under investigation grant ${check.grant.id} (purpose: ${check.grant.purpose || 'unspecified'}; approver: ${check.grant.approver_admin_id})`,
          req,
        });
      } else {
        detailUser = maskUserDetailPII(user);
        piiMasked = true;
      }
    }

    let recentJobs = [], recentReviews = [], recentPayouts = [];
    if (await tableExists('jobs')) {
      const r = await db.query(
        `SELECT id, title, status, job_value AS final_price, created_at
         FROM jobs WHERE ${userIdEq('client_id')} OR ${userIdEq('assigned_helper_id')}
         ORDER BY created_at DESC LIMIT 10`, [String(userId)]);
      recentJobs = r.rows;
    }
    if (await tableExists('reviews')) {
      const r = await db.query(
        `SELECT r.rating, r.comment, r.created_at, u2.first_name || ' ' || u2.last_name AS reviewer_name
         FROM reviews r JOIN users u2 ON r.reviewer_id::text = u2.id::text
         WHERE ${userIdEq('r.reviewee_id')} ORDER BY r.created_at DESC LIMIT 5`, [String(userId)]);
      recentReviews = r.rows;
    }
    if (await tableExists('payments')) {
      const r = await db.query(
        `SELECT j.title AS job_title, p.created_at AS completed_at,
                ROUND(COALESCE(p.helper_payout, 0) * 100)::INTEGER AS net_to_helper_cents
         FROM payments p JOIN jobs j ON p.job_id = j.id
         WHERE ${userIdEq('p.payee_id')} AND p.status = 'captured'
         ORDER BY p.created_at DESC LIMIT 10`, [String(userId)]);
      recentPayouts = r.rows;
    }
    res.json({ user: detailUser, recentJobs, recentPayouts, recentReviews, billing: [], piiMasked });
  } catch (err) { logger.error('getUserDetail error', { err }); res.status(500).json({ error: 'Failed to fetch user detail.' }); }
};

/**
 * PUT /admin/users/:userId/didit-enforcement
 * Body: { required: boolean }
 * When required=true, user must complete Didit (skipped no longer satisfies API gate).
 * If they had skipped, didit_status is reset to pending so they see the flow again.
 */
exports.setUserDiditEnforcement = async (req, res) => {
  try {
    const { userId } = req.params;
    const { required } = req.body;
    if (typeof required !== 'boolean') {
      return res.status(400).json({ error: 'required must be a boolean' });
    }
    const adminId = req.user.id;
    const { rows: before } = await db.query(
      'SELECT id, role, didit_enforcement_required, didit_status FROM users WHERE id = $1',
      [userId]
    );
    if (!before.length) return res.status(404).json({ error: 'User not found.' });
    if (['admin', 'super_admin'].includes(before[0].role)) {
      return res.status(403).json({ error: 'Cannot change Didit policy for admin accounts.' });
    }

    const { rows: updateRows } = await withTransaction(db, async (client) => {
      const result = await client.query(
        `UPDATE users SET
           didit_enforcement_required = $2,
           didit_status = CASE
             WHEN $2 = TRUE AND didit_status = 'skipped' THEN 'pending'
             ELSE didit_status
           END,
           updated_at = NOW()
         WHERE id = $1 AND didit_enforcement_required IS DISTINCT FROM $2 RETURNING id`,
        [userId, required]
      );
      if (!result.rows.length) return result;

      if (required) {
        await client.query(
          `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')}`,
          [String(userId)],
        );
      }

      await logAdminAction({
        client,
        adminId,
        action: 'user_didit_enforcement',
        targetType: 'user',
        targetId: userId,
        description: `didit_enforcement_required=${required}`,
        before: { didit_enforcement_required: before[0].didit_enforcement_required, didit_status: before[0].didit_status },
        after: { didit_enforcement_required: required },
        req,
      });
      return result;
    }, required ? 'admin_require_didit' : 'admin_relax_didit');
    if (updateRows.length === 0) {
      return res.status(409).json({ error: 'Didit enforcement status unchanged - operation may have been concurrent.' });
    }

    if (required) {
      socketService.broadcastToUser(userId, 'force_logout', { reason: 'didit_enforcement_required' });
    }

    return res.json({
      message: required
        ? 'Identity verification is now required for this user.'
        : 'Optional identity verification restored for this user.',
      didit_enforcement_required: required,
    });
  } catch (err) {
    logger.error('setUserDiditEnforcement error', { err });
    return res.status(500).json({ error: 'Failed to update Didit enforcement.' });
  }
};

// C10 (D-1025, P2-11): the per-user ban core shared by the single and
// bulk endpoints. Returns a result object instead of writing the response
// so the bulk endpoint can report per-user outcomes.
// Dec 1 audit batch (B3, D-1134): token revocation runs inside the
// transaction, after the compare-and-set matched a row. A 409 race returns
// before revocation, so a concurrent change can no longer log the user out
// without banning them; a revocation outage throws here and rolls the ban
// back (fail closed: no ban with live sessions).
async function applyUserBanState({ userId, newStatus, adminId, reason, req, beforeRow = null }) {
  // Callers that already read the user's current state pass it in so the
  // state is not re-read: a second SELECT here would double the lookup
  // and, under a concurrent change, could act on a stale row.
  const before = beforeRow ? [{ is_active: beforeRow.is_active, role: beforeRow.role }] : (await db.query(
    `SELECT is_active, role FROM users WHERE id::text = $1`,
    [String(userId)],
  )).rows;
  if (!before.length) return { ok: false, status: 404, error: 'User not found.' };
  if (['admin', 'super_admin'].includes(before[0].role)) return { ok: false, status: 403, error: 'Cannot ban admin accounts.' };
  const { rows: updateRows } = await withTransaction(db, async (client) => {
    const result = await client.query(
      `UPDATE users SET is_active = $1, updated_at = NOW()
       WHERE id::text = $3 AND is_active = $2 RETURNING id`,
      [newStatus, before[0].is_active, String(userId)],
    );
    if (result.rows.length === 0) return result;
    // Dec 1 audit batch (B3, D-1134): revoke only now that the CAS won.
    if (!newStatus) {
      await tokenRevocationService.revokeAllUserTokens(String(userId));
    }
    if (newStatus) {
      await reinstateAfterPendingAdminDeletion(userId, client);
    }
    await logAdminAction({
      client,
      adminId,
      action: newStatus ? 'user_unbanned' : 'user_banned',
      targetType: 'user',
      targetId: userId,
      description: reason || null,
      before: { is_active: before[0].is_active },
      after: { is_active: newStatus },
      req,
    });
    return result;
  }, newStatus ? 'admin_unban_user' : 'admin_ban_user');
  if (updateRows.length === 0) {
    return { ok: false, status: 409, error: 'User status changed during ban operation - concurrent modification detected.' };
  }
  try {
    await sendNotification({
      userId,
      type: newStatus ? 'account_restored' : 'account_banned',
      action_url: newStatus ? '/login' : null,
      data: { reason: reason || null },
    });
  } catch (e) {}
  // Kick any live WebSocket session immediately so the user can't keep browsing
  if (!newStatus) socketService.broadcastToUser(userId, 'force_logout', { reason: 'account_banned' });
  return { ok: true, isActive: newStatus };
}

exports.toggleUserBan = async (req, res) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;
    // Dec 1 audit batch (A14, D-1130): the single-user ban takes the same
    // explicit contract as bulk ban (C10) — an is_active boolean, no
    // toggle-by-omission from a possibly stale list — plus a non-blank
    // reason, so no ban lands with a reasonless audit row.
    if (typeof req.body?.is_active !== 'boolean') {
      return res.status(400).json({ error: 'is_active must be an explicit boolean: false to suspend, true to reactivate.', code: 'ban_state_required' });
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'A reason is required for suspending or reactivating a user.', code: 'ban_reason_required' });
    }
    const requestedActive = req.body.is_active;
    const adminId = req.user.id;
    const { rows: before } = await db.query(
      `SELECT is_active, role FROM users WHERE id::text = $1`,
      [String(userId)],
    );
    if (!before.length) return res.status(404).json({ error: 'User not found.' });
    const newStatus = requestedActive;
    const result = await applyUserBanState({ userId, newStatus, adminId, reason: reason.trim(), req, beforeRow: before[0] });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({ message: `User ${newStatus ? 'unbanned' : 'banned'} successfully.`, is_active: newStatus });
  } catch (err) { logger.error('toggleUserBan error', { err }); if (err.code === 'user_contact_restore_unavailable') return res.status(409).json({ error: err.message, code: err.code }); res.status(500).json({ error: 'Failed to update user status.' }); }
};

// C10 (D-1025, P2-11): server bulk ban/unban. The client used to loop the
// single endpoint; a loop over a stale list could reverse another
// operator's newer decision, and the loop passed is_active backwards
// (suspend sent is_active true, so the Suspend button unbanned). One call
// with an explicit desired state, capped at 50 ids like the Credit
// entitlement bulk upsert, per-user outcomes so a partial failure is
// visible instead of silent.
const MAX_BULK_BAN_USERS = 50;
exports.bulkToggleUserBan = async (req, res) => {
  try {
    const { userIds, reason } = req.body || {};
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({ error: 'userIds must be a non-empty array.', code: 'bulk_ban_user_ids_required' });
    }
    if (userIds.length > MAX_BULK_BAN_USERS) {
      return res.status(400).json({ error: `At most ${MAX_BULK_BAN_USERS} users per bulk ban request.`, code: 'bulk_ban_too_many' });
    }
    if (typeof req.body?.is_active !== 'boolean') {
      return res.status(400).json({ error: 'is_active must be an explicit boolean: false to suspend, true to reactivate.', code: 'bulk_ban_state_required' });
    }
    const newStatus = req.body.is_active;
    const adminId = req.user.id;
    const succeeded = [];
    const failed = [];
    for (const userId of userIds) {
      try {
        const result = await applyUserBanState({ userId: String(userId), newStatus, adminId, reason, req });
        if (result.ok) succeeded.push(String(userId));
        else failed.push({ userId: String(userId), error: result.error });
      } catch (err) {
        logger.error('bulkToggleUserBan per-user error', { err, userId: String(userId) });
        failed.push({ userId: String(userId), error: 'Failed to update user status.' });
      }
    }
    res.json({ succeeded, failed });
  } catch (err) { logger.error('bulkToggleUserBan error', { err }); res.status(500).json({ error: 'Failed to update user statuses.' }); }
};

// POST /admin/users/:userId/verify - REMOVED (Dec 1 audit batch, A2,
// decision 2). The manual Verify action is gone: the Didit webhook is the
// only writer of didit_status='verified'. A super-admin can no longer
// mint Didit state by hand.


exports.updateUserRole = async (req, res) => {
  try {
    const { userId } = req.params;
    const { role } = req.body;
    const adminId = req.user.id;
    const allowed = ['customer','helper','helper_pro','broker','admin'];
    if (!allowed.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    if (role === 'admin' && !req.isSuper) return res.status(403).json({ error: 'Super Admin required.' });
    const { rows: before } = await db.query('SELECT role FROM users WHERE id = $1', [userId]);
    if (!before.length) return res.status(404).json({ error: 'User not found.' });
    // Email-audit batch A2 (D-1001): promoting an account to admin is a
    // two-person action (it creates an admin account in effect). The maker
    // presents fresh step-up (checked inline; this route also handles
    // demotions of plain admins and non-admin role changes directly).
    // Dec 1 audit batch (D-1113): demoting a super-admin is a two-person
    // action too (see the branch below); the last-active-super-admin lock
    // is enforced again at execution time.
    if (role === 'admin' && !['admin', 'super_admin'].includes(before[0].role)) {
      const freshAuth = await latestFreshAuthEvent(adminId, 'admin_account_request');
      if (!freshAuth) {
        return res.status(401).json({
          error: `Fresh authentication required. Complete TOTP step-up within the last ${FRESH_AUTH_TTL_MINUTES} minutes.`,
          code: 'fresh_auth_required',
        });
      }
      const request = await adminAccountRequestService.createRequest({
        actionType: 'promote_to_admin',
        payload: { user_id: userId, role: 'admin' },
        requestedBy: adminId,
        req,
      });
      return res.status(202).json({ request, message: 'Promotion request filed. A second super-admin must approve it before the account becomes an admin.' });
    }
    // Dec 1 audit batch (D-1113): demoting a super-admin needs the other
    // super-admin's approval plus fresh step-up. The maker presents fresh
    // step-up (checked inline, same as the promote path); the server files
    // the request and a second super-admin approves it. Demoting a plain
    // admin stays direct below.
    if (before[0].role === 'super_admin' && role !== 'super_admin') {
      const freshAuth = await latestFreshAuthEvent(adminId, 'admin_account_request');
      if (!freshAuth) {
        return res.status(401).json({
          error: `Fresh authentication required. Complete TOTP step-up within the last ${FRESH_AUTH_TTL_MINUTES} minutes.`,
          code: 'fresh_auth_required',
        });
      }
      const request = await adminAccountRequestService.createRequest({
        actionType: 'demote_super_admin',
        payload: { user_id: userId, role },
        requestedBy: adminId,
        req,
      });
      return res.status(202).json({ request, message: 'Demotion request filed. A second super-admin must approve it before the super-admin is demoted.' });
    }
    let updateRows;
    try {
      ({ rows: updateRows } = await withTransaction(db, async (client) => {
        // Keep the last-super-admin invariant in the same transaction as the
        // role update so concurrent demotions cannot race past the check.
        if (before[0].role === 'super_admin' && role !== 'super_admin') {
          const { rows: remaining } = await client.query(
            `SELECT COUNT(*)::int AS n FROM users WHERE role = 'super_admin' AND id <> $1`,
            [userId]
          );
          if (remaining[0].n === 0) {
            const err = new Error('Cannot demote the last remaining super_admin.');
            err.code = 'last_super_admin';
            throw err;
          }
        }
        const result = await client.query(
          'UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2 AND role = $3 RETURNING id',
          [role, userId, before[0].role]
        );
        if (!result.rows.length) {
          const err = new Error('User role changed during update.');
          err.code = 'role_state_changed';
          throw err;
        }
        // Domain 6 finding 4 (2026-11-13): a demotion (admin/super_admin
        // to a non-admin role) must revoke the user's direct permission
        // grants and delegation rows, or they silently resurrect on
        // re-promotion with no fresh grant decision. The lookup layer
        // fails closed while demoted, but the rows must not stay live.
        // Promotion and admin-to-admin role changes revoke nothing.
        // Dec 1 audit batch (D-1116): the revocation lives in the shared
        // helper so edit-full demotions run exactly the same logic.
        const isDemotion = ['admin', 'super_admin'].includes(before[0].role)
          && !['admin', 'super_admin'].includes(role);
        let revokedDirectGrants = 0;
        let revokedDelegations = 0;
        if (isDemotion) {
          const { revokeGrantsOnDemotion } = require('../services/adminAccountLifecycle');
          ({ revokedDirectGrants, revokedDelegations } = await revokeGrantsOnDemotion(client, userId, adminId));
        }
        await logAdminAction({
          client,
          adminId,
          action: 'user_role_changed',
          targetType: 'user',
          targetId: userId,
          before: { role: before[0].role },
          after: { role },
          req,
        });
        if (isDemotion && (revokedDirectGrants > 0 || revokedDelegations > 0)) {
          await logAdminAction({
            client,
            adminId,
            action: 'admin_grants_revoked_on_role_demotion',
            targetType: 'user',
            targetId: userId,
            description: `Role demoted from ${before[0].role} to ${role}: revoked ${revokedDirectGrants} direct grant(s) and ${revokedDelegations} delegation(s) so they cannot resurrect on re-promotion.`,
            before: { role: before[0].role },
            after: { role, revokedDirectGrants, revokedDelegations },
            req,
          });
        }
        return result;
      }, 'admin_update_user_role'));
    } catch (err) {
      if (err.code === 'last_super_admin') {
        return res.status(400).json({ error: err.message });
      }
      if (err.code === 'role_state_changed') {
        return res.status(409).json({ error: 'User role changed during update - concurrent modification detected.' });
      }
      throw err;
    }
    // Email-audit batch notifications addition (D-1028): a demotion of an
    // admin or super-admin (to a non-admin role, or super_admin to admin)
    // notifies every other active super-admin, in-app + email. Promotions
    // do not notify here: they go through the A2 request flow and notify
    // when the second super-admin approves.
    if (['admin', 'super_admin'].includes(before[0].role) && role !== before[0].role) {
      const { notifyOtherSuperAdmins } = require('../services/superAdminLifecycleNotifications');
      await notifyOtherSuperAdmins({
        event: 'demoted',
        targetUserId: userId,
        actorId: adminId,
        extra: { fromRole: before[0].role, toRole: role },
      });
    }
    res.json({ message: `User role updated to ${role}.` });
  } catch (err) {
    if (err.code === 'admin_account_request_duplicate') {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    logger.error('updateUserRole error', { err }); res.status(500).json({ error: 'Failed to update role.' });
  }
};

exports.updateUserName = async (req, res) => {
  try {
    const { userId } = req.params;
    const { first_name, last_name } = req.body;
    const adminId = req.user.id;
    if (!first_name || !last_name) return res.status(400).json({ error: 'First name and last name are required.' });
    const trimFirst = first_name.trim();
    const trimLast = last_name.trim();
    if (!trimFirst || !trimLast) return res.status(400).json({ error: 'First name and last name cannot be blank.' });
    const { rows: before } = await db.query('SELECT first_name, last_name, role FROM users WHERE id = $1', [userId]);
    if (!before.length) return res.status(404).json({ error: 'User not found.' });
    // ADM-138: same admin-target guard as the ban/verify/delete/didit
    // siblings; delegated admins cannot rename admin accounts.
    if (['admin', 'super_admin'].includes(before[0].role) && req.user?.role !== 'super_admin') {
      return res.status(403).json({ error: 'Cannot modify admin accounts.' });
    }
    try {
      await withTransaction(db, async (client) => {
        const result = await client.query(
          'UPDATE users SET first_name = $1, last_name = $2, updated_at = NOW() WHERE id = $3 RETURNING id',
          [trimFirst, trimLast, userId]
        );
        if (!result.rows.length) {
          const err = new Error('User not found during update - concurrent deletion detected.');
          err.code = 'user_state_changed';
          throw err;
        }
        await logAdminAction({
          client,
          adminId,
          action: 'user_name_changed',
          targetType: 'user',
          targetId: userId,
          before: { first_name: before[0].first_name, last_name: before[0].last_name },
          after: { first_name: trimFirst, last_name: trimLast },
          req,
        });
      }, 'admin_update_user_name');
    } catch (err) {
      if (err.code === 'user_state_changed') {
        return res.status(409).json({ error: err.message });
      }
      throw err;
    }
    res.json({ message: 'User name updated successfully.' });
  } catch (err) { logger.error('updateUserName error', { err }); res.status(500).json({ error: 'Failed to update name.' }); }
};

// JOB MANAGEMENT
exports.getJobs = async (req, res) => {
  try {
    if (!(await tableExists('jobs'))) return res.json({ jobs: [], total: 0, page: 1, limit: 25, pages: 0 });
    const { search, status, category } = req.query;
    const { page, limit, offset } = parseBoundedPagination(req.query, { defaultLimit: 25, maxLimit: 100 });
    const params = []; let paramIdx = 1; let conditions = [];
    // Metrics registry parity: the dashboard job cards drill into this list,
    // so it counts only live jobs — matching migration 170's materialized
    // views and cancel_rate_pct's canonical definition (deleted_at IS NULL).
    conditions.push('j.deleted_at IS NULL');
    if (search) { conditions.push(`(j.title ILIKE $${paramIdx} OR j.description ILIKE $${paramIdx})`); params.push(`%${search}%`); paramIdx++; }
    if (status) { conditions.push(`j.status = $${paramIdx++}`); params.push(status); }
    if (category) { conditions.push(`j.category_name = $${paramIdx++}`); params.push(category); }
    const wc = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await db.query(`SELECT j.id, j.title, j.status, j.budget_min, j.budget_max, j.job_value, j.is_broker_mediated, j.created_at, j.bid_count, j.location_city, j.location_state, j.category_name, u_c.first_name || ' ' || u_c.last_name AS client_name, ${contactRead.projectJoined(JOB_CLIENT_CONTACT)}, u_h.first_name || ' ' || u_h.last_name AS helper_name FROM jobs j JOIN users u_c ON j.client_id = u_c.id LEFT JOIN users u_h ON j.assigned_helper_id = u_h.id ${wc} ORDER BY j.created_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`, [...params, limit, offset]);
    const { rows: countRows } = await db.query(`SELECT COUNT(*) FROM jobs j ${wc}`, params);
    res.json({ jobs: readJoined(rows, JOB_CLIENT_CONTACT), total: parseInt(countRows[0].count), page: parseInt(page), limit: parseInt(limit), pages: Math.ceil(countRows[0].count / limit) });
  } catch (err) { logger.error('getJobs error', { err }); res.status(500).json({ error: 'Failed to fetch jobs.' }); }
};

exports.forceJobAction = async (req, res, next) => {
  try {
    if (!(await tableExists('jobs'))) return res.status(400).json({ error: 'Jobs table not available.' });
    const { jobId } = req.params;
    const { action, reason } = req.body;
    const adminId = req.user.id;
    const allowed = ['cancel','remove','flag','unflag'];
    if (!allowed.includes(action)) return res.status(400).json({ error: 'Invalid action.' });
    const { rows: jobRows } = await db.query('SELECT status, metadata FROM jobs WHERE id = $1', [jobId]);
    if (!jobRows.length) return res.status(404).json({ error: 'Job not found.' });
    let auditInTransaction = false;

    if (action === 'cancel' || action === 'remove') {
      // RV1(b): admin force-cancels run through the shared cancellation
      // service, exactly like the user-facing and agent flows, so escrow
      // blocks, bid cleanup, appointment release, and audit are handled.
      // Admin-initiated cancels never charge a cancellation fee.
      const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
      if (jobRows[0].status === 'cancelled') {
        return res.json({ message: `Job ${action} successful.`, alreadyCancelled: true });
      }
      let result;
      try {
        result = await cancelJobTransaction({ jobId, actorId: adminId, actorKind: 'admin', reason: cleanReason, req });
      } catch (err) {
        // Race-safe idempotency: a concurrent cancel may have won the row
        // between our fast-path check and the guarded UPDATE. Only surface
        // the 409 if the job is genuinely not cancelled.
        if (err instanceof AppError && err.status === 409) {
          const { rows } = await db.query('SELECT status FROM jobs WHERE id = $1', [jobId]);
          if (rows[0]?.status === 'cancelled') {
            return res.json({ message: `Job ${action} successful.`, alreadyCancelled: true });
          }
        }
        throw err;
      }
      // Post-commit notifications to both parties (never throws).
      await finalizeJobCancellation(result);
    }
    if (action === 'flag') {
      await withTransaction(db, async (client) => {
        const { rows: flagRows } = await client.query(
          `UPDATE jobs SET metadata = jsonb_set(COALESCE(metadata,'{}'), '{admin_flagged}', 'true',  true), updated_at = now() WHERE id = $1 AND COALESCE(metadata->>'admin_flagged', 'false') <> 'true' RETURNING id`,
          [jobId]
        );
        if (!flagRows.length) {
          const err = new Error('Job is already flagged or flag state changed during operation.');
          err.code = 'job_state_changed';
          throw err;
        }
        await logAdminAction({
          client,
          adminId,
          action: 'job_flag',
          targetType: 'job',
          targetId: jobId,
          description: reason || null,
          req,
        });
      }, 'admin_flag_job');
      auditInTransaction = true;
    }
    if (action === 'unflag') {
      await withTransaction(db, async (client) => {
        const { rows: unflagRows } = await client.query(
          `UPDATE jobs SET metadata = jsonb_set(COALESCE(metadata,'{}'), '{admin_flagged}', 'false', true), updated_at = now() WHERE id = $1 AND (COALESCE(metadata,'{}')->>'admin_flagged') = 'true' RETURNING id`,
          [jobId]
        );
        if (!unflagRows.length) {
          const err = new Error('Job is not flagged or flag state changed during operation.');
          err.code = 'job_state_changed';
          throw err;
        }
        await logAdminAction({
          client,
          adminId,
          action: 'job_unflag',
          targetType: 'job',
          targetId: jobId,
          description: reason || null,
          req,
        });
      }, 'admin_unflag_job');
      auditInTransaction = true;
    }
    if (!auditInTransaction) {
      try { await logAdminAction({ adminId, action: `job_${action}`, targetType: 'job', targetId: jobId, description: reason || null, req }); } catch(e) {}
    }
    res.json({ message: `Job ${action} successful.` });
  } catch (err) {
    if (err?.code === 'job_state_changed') return res.status(409).json({ error: err.message });
    if (err instanceof AppError) return next(err);
    logger.error('forceJobAction error', { err });
    res.status(500).json({ error: 'Failed to perform job action.' });
  }
};

exports.deleteJob = async (req, res) => {
  try {
    if (!(await tableExists('jobs'))) return res.status(404).json({ error: 'Job not found.' });
    const { jobId } = req.params;
    const { reason } = req.body;
    if (!reason || !reason.trim()) return res.status(400).json({ error: 'A reason is required to delete a job.' });
    const { rows } = await db.query('SELECT id, title, client_id, status FROM jobs WHERE id = $1', [jobId]);
    if (!rows.length) return res.status(404).json({ error: 'Job not found.' });
    // Only allow deletion of jobs not in in_progress or completed states to prevent data loss
    const deletableStatuses = ['published', 'cancelled', 'closed'];
    if (!deletableStatuses.includes(rows[0].status)) {
      return res.status(400).json({ error: `Cannot delete job in '${rows[0].status}' status. Only jobs in ${deletableStatuses.join(', ')} status can be deleted.` });
    }
    // ADM-014/ADM-111: never hard-delete a job that carries a money trail.
    // payments.job_id and cancellation_fee_audit.job_id are ON DELETE CASCADE,
    // so deleting a job with live escrow or captured funds would silently
    // destroy the payment and fee-audit records. Failed charge attempts carry
    // no money and are safe to cascade.
    const { rows: moneyRows } = await db.query(
      `SELECT id FROM payments WHERE job_id = $1 AND status <> 'failed' LIMIT 1`,
      [jobId]
    );
    if (moneyRows.length) {
      return res.status(409).json({ error: 'Cannot delete job with an associated payment record. Refund or resolve the payment first.' });
    }
    const { rows: feeRows } = await db.query(
      `SELECT id FROM cancellation_fee_audit WHERE job_id = $1 LIMIT 1`,
      [jobId]
    );
    if (feeRows.length) {
      return res.status(409).json({ error: 'Cannot delete job with cancellation fee audit records. The fee history must be preserved.' });
    }
    // Hard delete - cascades to bids, payments if FK'd with ON DELETE CASCADE; otherwise clean up first
    const { rows: deleteRows } = await db.query('DELETE FROM jobs WHERE id = $1 AND status IN ($2, $3, $4) RETURNING id', [jobId, 'published', 'cancelled', 'closed']);
    if (deleteRows.length === 0) {
      return res.status(409).json({ error: 'Job status changed during deletion - concurrent modification detected.' });
    }
    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'job_deleted',
        targetType: 'job',
        targetId: jobId,
        description: `[HARD DELETE] "${rows[0].title}" - ${reason.trim()}`,
        req,
      });
    } catch(e) {}
    res.json({ message: 'Job permanently deleted.' });
  } catch (err) {
    logger.error('deleteJob error', { err });
    res.status(500).json({ error: 'Failed to delete job.' });
  }
};

exports.getJobDetail = async (req, res) => {
  try {
    const { jobId } = req.params;
    logger.debug('getJobDetail called', { jobId });

    if (!jobId || jobId.trim() === '') {
      return res.status(400).json({ error: 'Job ID is required.' });
    }

    // Check jobs table exists
    const jobsTableExists = await tableExists('jobs');
    if (!jobsTableExists) {
      logger.warn('Jobs table does not exist');
      return res.status(404).json({ error: 'Job not found.' });
    }

    logger.debug('Fetching job from database', { jobId });
    const { rows: jobRows } = await db.query(`
      SELECT
        j.*,
        (j.metadata->>'admin_flagged') = 'true'   AS admin_flagged,
        u_c.first_name || ' ' || u_c.last_name AS client_name,
                u_h.id           AS helper_user_id,
        u_h.first_name || ' ' || u_h.last_name AS helper_name,
        ${contactRead.projectJoined(JOB_DETAIL_CONTACTS)}
      FROM jobs j
      JOIN users u_c ON u_c.id = j.client_id
      LEFT JOIN users u_h ON u_h.id = j.assigned_helper_id
      WHERE j.id = $1
    `, [jobId]);

    if (!jobRows.length) {
      logger.debug('Job not found', { jobId });
      return res.status(404).json({ error: 'Job not found.' });
    }
    const job = contactRead.hydrateJoined(jobRows[0], JOB_DETAIL_CONTACTS);
    logger.debug('Job fetched successfully', { jobId, title: job.title });

    let bids = [];
    if (await tableExists('bids')) {
      try {
        logger.debug('Fetching bids for job', { jobId });
        const r = await db.query(`
          SELECT b.id, b.amount, b.status, b.message, b.created_at,
                 u.id AS helper_id,
                 u.first_name || ' ' || u.last_name AS helper_name,
                 ${contactRead.projectJoined(HELPER_EMAIL_CONTACT)}
          FROM bids b
          JOIN users u ON u.id = b.helper_id
          WHERE b.job_id = $1
          ORDER BY b.created_at ASC
        `, [jobId]);
        bids = readJoined(r.rows, HELPER_EMAIL_CONTACT);
        logger.debug('Bids fetched', { jobId, count: bids.length });
      } catch (bidErr) {
        logger.warn('Error fetching bids', { jobId, err: bidErr.message });
        // Continue without bids on error
      }
    }

    let payment = null;
    if (await tableExists('payments')) {
      try {
        logger.debug('Fetching payment for job', { jobId });
        const r = await db.query(`
          SELECT id, status, amount, helper_payout, platform_fee,
                 stripe_payment_intent_id, created_at
          FROM payments
          WHERE job_id = $1
          ORDER BY created_at DESC
          LIMIT 1
        `, [jobId]);
        payment = r.rows[0] || null;
        logger.debug('Payment fetched', { jobId, hasPayment: !!payment });
      } catch (paymentErr) {
        logger.warn('Error fetching payment', { jobId, err: paymentErr.message });
        // Continue without payment on error
      }
    }

    logger.debug('getJobDetail complete', { jobId });
    res.json({ job, bids, payment });
  } catch (err) {
    logger.error('getJobDetail error', {
      message: err.message || String(err),
      code: err.code,
      detail: err.detail,
      stack: err.stack,
      jobId: req.params.jobId
    });
    res.status(500).json({ error: 'Failed to fetch job detail.' });
  }
};

exports.createUser = async (req, res) => {
  try {
    const adminId = req.user.id;
    const { first_name, last_name, email, password, role = 'customer' } = req.body;

    const ALLOWED_ROLES = ['customer', 'helper', 'broker'];
    if (!first_name?.trim()) return res.status(400).json({ error: 'first_name is required.' });
    if (!last_name?.trim())  return res.status(400).json({ error: 'last_name is required.' });
    if (!email?.trim())      return res.status(400).json({ error: 'email is required.' });
    if (!password || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (!ALLOWED_ROLES.includes(role)) {
      return res.status(400).json({ error: `role must be one of: ${ALLOWED_ROLES.join(', ')}.` });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const lookup = contactRead.emailLookup(normalizedEmail);
    const { rows: existing } = await db.query(
      `SELECT id FROM users WHERE ${lookup.where}`, lookup.params
    );
    if (existing.length) return res.status(409).json({ error: 'An account with this email already exists.' });

    const bcrypt = require('bcrypt');
    const passwordHash = await bcrypt.hash(password, 12);

    // For accounts created via admin, mark onboarding as complete so ProtectedRoute
    // doesn't bounce them to registration flows on first login.
    // Both helpers and customers skip the self-serve wizard when created by admins.
    const isHelper = role === 'helper';
    const onboardingCompleted = true;  // Admin-created accounts are always marked complete
    const onboardingStatus    = 'onboarding_complete';  // Valid for all roles
    const membershipTier      = isHelper ? 'tier1' : null;

    const contact = userContactColumns(generateUserId(), { email: normalizedEmail });
    const { rows } = await runUserContactSourceWrite(db, async client => {
      const result = await client.query(`
      INSERT INTO users (first_name, last_name, email, password_hash, role,
                         is_active, email_verified,
                         onboarding_completed, onboarding_status,
                         membership_tier,
                         created_at, updated_at,
                         id, email_encrypted, email_blind_index)
      VALUES ($1, $2, $3, $4, $5, true, true,
              $6, $7,
              $8,
              NOW(), NOW(), $9, $10, $11)
      RETURNING id, first_name, last_name, ${contactRead.project(['email'])}, role, is_active, email_verified, created_at
    `, [first_name.trim(), last_name.trim(), contact.email, passwordHash, role,
        onboardingCompleted, onboardingStatus, membershipTier,
        contact.id, contact.email_encrypted, contact.email_blind_index]);
      await finishUserContactSuccessorWrite(client, contact, result.rows[0]?.id);
      return result;
    }, 'admin_direct_create_contact');

    // For helper accounts, ensure a helper_profiles row exists so that
    // toggleListing (and any other helper-profile queries) never return 404.
    // is_listed = false keeps the helper offline by default until they
    // explicitly click "Go Online" after setting up their profile.
    if (isHelper) {
      await db.query(`
        INSERT INTO helper_profiles (user_id, tier, is_listed, created_at, updated_at)
        VALUES ($1, 'tier1', false, NOW(), NOW())
        ON CONFLICT (user_id) DO NOTHING
      `, [rows[0].id]);
    }

    try {
      await logAdminAction({
        adminId,
        action: 'user_created',
        targetType: 'user',
        targetId: rows[0].id,
        description: `Admin-created ${role} account for ${normalizedEmail}`,
        after: { role, email: normalizedEmail },
        req,
      });
    } catch(e) {}

    res.status(201).json({ user: contactRead.hydrate(rows[0], ['email'], { matchedEmail: normalizedEmail }) });
  } catch (err) {
    logger.error('createUser error', { err });
    res.status(500).json({ error: 'Failed to create user.' });
  }
};

// FINANCIAL MANAGEMENT
exports.getFinancials = async (req, res) => {
  try {
    if (!(await tableExists('platform_ledger'))) return res.json({ ledger: [], totals: {}, page: 1, limit: 25 });
    const { currency, error: currencyError } = parseRevenueCurrency(req.query);
    if (currencyError) return res.status(400).json({ error: currencyError });
    const { type } = req.query;
    const { page, limit, offset } = parseBoundedPagination(req.query, { defaultLimit: 25, maxLimit: 100 });
    const params = []; let paramIdx = 1; const conditions = [];
    if (type) { conditions.push(`source_type = $${paramIdx++}`); params.push(type); }
    // Rows are filtered by the same currency as the totals (default USD):
    // previously rows carried every currency while totals named one, so the
    // listing and its summary disagreed. Pagination now reflects the
    // filtered set, so page contents shift for multi-currency ledgers.
    conditions.push(`UPPER(pl.currency) = UPPER($${paramIdx++})`); params.push(currency);
    const condition = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await db.query(`SELECT pl.*, u.first_name || ' ' || u.last_name AS user_name, ${contactRead.projectJoined(USER_EMAIL_CONTACT)} FROM platform_ledger pl LEFT JOIN users u ON pl.user_id = u.id ${condition} ORDER BY pl.created_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`, [...params, limit, offset]);
    // Ledger totals are per currency (metricsRegistry.ledgerFinancialTotals):
    // summing cents across currencies produced meaningless "revenue" figures,
    // and the page formats USD, so the default currency is USD. Response keys
    // are unchanged so the Financials page keeps working; only the values
    // are now currency-scoped. gross = all positive inflows (NOT platform
    // take; platform take is job_fee + subscription), net = sum of all amounts.
    const totalsRow = await metricsRegistry.ledgerFinancialTotals(db, currency);
    const totals = {
      gross_revenue_cents: totalsRow.gross_cents,
      job_fee_revenue_cents: totalsRow.job_fee_cents,
      subscription_revenue_cents: totalsRow.subscription_cents,
      total_refunds_cents: totalsRow.refunds_cents,
      net_revenue_cents: totalsRow.net_cents,
      currency_code: totalsRow.currency_code,
    };
    res.json({ ledger: readJoined(rows, USER_EMAIL_CONTACT), totals, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) { logger.error('getFinancials error', { err }); res.status(500).json({ error: 'Failed to fetch financials.' }); }
};

/**
 * POST /admin/stepup-challenges/manual-refund
 * Issue a step-up challenge for a manual job refund. Scoped to the
 * issue_refunds grant because the super-admin challenge route is not
 * reachable by non-super-admin refunders.
 */
exports.issueRefundStepupChallenge = async (req, res, next) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    // Auth audit item 6: issue for the real refund amount, not 1. The
    // body carries jobId; the amount is the explicit body amount when
    // the client sends one, else the captured amount of the latest
    // refundable payment (the same figure the refund handler binds).
    const jobId = req.body?.jobId || req.body?.job_id;
    if (!jobId) throw new AppError('Job id is required.', 400, 'manual_refund_job_required');
    const { rows: paymentRows } = await db.query(
      `SELECT id, amount, stripe_payment_intent_id, stripe_account_id
       FROM payments
       WHERE job_id = $1
         AND stripe_payment_intent_id IS NOT NULL
         AND status IN ('authorized', 'captured')
       ORDER BY created_at DESC
       LIMIT 1`,
      [jobId]
    );
    if (!paymentRows.length) throw new AppError('Refundable payment not found for this job.', 404, 'manual_refund_payment_not_found');
    const issueCapturedCents = Math.round(Number(paymentRows[0].amount) * 100);
    if (!Number.isInteger(issueCapturedCents) || issueCapturedCents <= 0) {
      throw new AppError('Payment has no captured amount to refund against.', 409, 'manual_refund_no_captured_amount');
    }
    const issueAmount = Number(req.body?.amountCents ?? req.body?.amount_cents);
    const amountCents = Number.isInteger(issueAmount) && issueAmount > 0 ? issueAmount : issueCapturedCents;
    const { challenge, delivery } = await issueStepupChallenge({
      actorUserId: adminId,
      actorEmail: req.user?.email,
      actionType: 'manual_refund',
      amountCents,
      currencyCode: 'USD',
      // ADMIN-B1: bound to this job, not any same-amount refund.
      subjectType: 'job',
      subjectId: String(jobId),
    });
    res.status(201).json({
      challenge: {
        id: challenge.id,
        actionType: challenge.actionType,
        amountCents: challenge.amountCents,
        currencyCode: challenge.currencyCode,
        expiresAt: challenge.expiresAt,
      },
      delivery,
    });
  } catch (err) {
    next(err);
  }
};

exports.issueManualRefund = async (req, res) => {
  try {
    const { jobId } = req.params;
    // ADM-009: a missing amount no longer silently means "full refund". The
    // client must send an explicit amount_cents or fullRefund: true.
    const { reason, amount_cents, fullRefund } = req.body;
    const adminId = req.user.id;
    if (!reason) return res.status(400).json({ error: 'Refund reason required.' });

    const refundAmountCents = amount_cents == null ? null : Number(amount_cents);
    if (refundAmountCents != null && (!Number.isInteger(refundAmountCents) || refundAmountCents <= 0)) {
      return res.status(400).json({ error: 'Refund amount must be a positive integer number of cents.' });
    }

    const { rows } = await db.query(
      `SELECT id, amount, stripe_payment_intent_id, stripe_account_id
       FROM payments
       WHERE job_id = $1
         AND stripe_payment_intent_id IS NOT NULL
         AND status IN ('authorized', 'captured')
       ORDER BY created_at DESC
       LIMIT 1`,
      [jobId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Refundable payment not found for this job.' });
    }

    const payment = rows[0];
    // Server-side guard: never refund more than was captured.
    const capturedCents = Math.round(Number(payment.amount) * 100);
    if (!Number.isInteger(capturedCents) || capturedCents <= 0) {
      return res.status(409).json({ error: 'Payment has no captured amount to refund against.' });
    }
    if (refundAmountCents != null && refundAmountCents > capturedCents) {
      return res.status(400).json({ error: 'Refund amount cannot exceed the captured amount.' });
    }

    // ADM-112: manual refunds move money under a single grant with no amount
    // tiering. Require a fresh step-up challenge per refund so the acting
    // admin re-authenticates at the moment money moves. Auth audit item 6:
    // the challenge must have been issued for this refund amount (the
    // explicit amount, or the full captured amount for a full refund),
    // not just any manual refund. The payment lookup moved above the
    // verify so the expected figure is known before the code is checked.
    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: adminId,
      actionType: 'manual_refund',
      code: req.body?.stepupCode || req.body?.stepup_code,
      expectedAmountCents: refundAmountCents != null ? refundAmountCents : capturedCents,
      expectedSubjectType: 'job',
      expectedSubjectId: String(jobId),
    });

    const requestId = `admin-job-refund-${jobId}-${payment.id}-${refundAmountCents || 'full'}`;
    const refundResult = await processPaymentRefund({
      paymentId: payment.id,
      requestedAmountCents: refundAmountCents,
      fullRefund: fullRefund === true,
      reason,
      actorUserId: adminId,
      requestId,
      req,
      // ADM-016: every refund queues for a second admin (forceQueue) instead
      // of moving money on this single approval.
      dualApproval: {
        movementType: 'job_refund',
        forceQueue: true,
        referenceKey: `job:${jobId}`,
        requestedBy: adminId,
        idempotencyKey: req.get('Idempotency-Key') || requestId,
        payload: {
          jobId,
          paymentId: payment.id,
          amountCents: refundAmountCents,
          fullRefund: fullRefund === true,
          reason,
          requestId,
          makerAdminId: adminId,
        },
      },
    });
    // ADM-016: queued for dual approval — no money moved yet.
    if (refundResult.dualApproval) {
      try {
        await logAdminAction({
          adminId,
          action: 'manual_refund_approval_requested',
          targetType: 'payment',
          targetId: String(payment.id),
          description: `Manual refund for job ${jobId} queued for second-admin approval: ${reason}`,
          before: { captured_cents: capturedCents },
          after: {
            refund_cents: refundAmountCents == null ? capturedCents : refundAmountCents,
            request_id: requestId,
            approval_id: refundResult.dualApproval.approval.id,
          },
          req,
        });
      } catch (e) {
        logger.error('manual_refund_approval_requested audit write failed', {
          jobId, paymentId: payment.id, adminId, error: e.message,
        });
      }
      return sendMoneyMovementGateResult(res, refundResult.dualApproval);
    }
    if (refundResult.attempt.status !== 'succeeded') {
      return res.status(202).json({
        message: 'Refund accepted for provider reconciliation.',
        refundStatus: refundResult.attempt.status,
        refundAttemptId: refundResult.attempt.id,
      });
    }
    const refund = { id: refundResult.attempt.stripe_refund_id };
    try {
      await logAdminAction({
        adminId,
        action: 'manual_refund_issued',
        targetType: 'payment',
        targetId: String(payment.id),
        description: `Manual refund issued for job ${jobId}: ${reason}`,
        before: { captured_cents: capturedCents },
        after: { refund_cents: refundAmountCents == null ? capturedCents : refundAmountCents, stripe_refund_id: refund.id, request_id: requestId },
        req,
      });
    } catch (e) {
      // The refund has already succeeded at this point, so the response
      // stays 200; but a missing manual_refund_issued audit row is a
      // compliance gap. Log loudly (was: catch (e) {}) so the gap is
      // visible and can be backfilled from the Stripe refund id.
      logger.error('manual_refund_issued audit write failed AFTER refund issued', {
        jobId,
        paymentId: payment.id,
        adminId,
        stripeRefundId: refund.id,
        requestId,
        error: e.message,
      });
    }
    // ADM-008/ADM-041: the success path must send a response. Without this
    // the request hangs until the client times out, after a real Stripe
    // refund already succeeded.
    return res.status(200).json({
      refundId: refund.id,
      refundCents: refundAmountCents == null ? capturedCents : refundAmountCents,
      paymentId: payment.id,
      requestId,
    });
  } catch (err) {
    // ADM-074: preserve the operational error codes from processPaymentRefund
    // (400 invalid amount, 409 dispute_open / idempotency conflict, 503
    // reconciliation_required) instead of swallowing them into a generic 500.
    logger.error('issueManualRefund error', { err });
    if (err instanceof AppError) {
      return res.status(err.status || 500).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'Refund failed.' });
  }
};

exports.getPayouts = async (req, res) => {
  try {
    const { status = '', payee_id = '' } = req.query;
    const { page, limit, offset } = parseBoundedPagination(req.query, { defaultLimit: 25, maxLimit: 100 });

    // Map frontend tab names to DB payment statuses.
    // P3-1-F19: payments.status is never 'released' (release is tracked in
    // payment_hold_status); the completed tab read the dead value and always
    // came back empty.
    // ADM-229: the failed tab used to mix charge-lifecycle states
    // ('refunded','disputed') with genuine failures. Refunded and disputed
    // payments are distinct outcomes, not failed payouts; the tab now shows
    // only rows whose charge actually failed.
    const STATUS_MAP = {
      pending:    "p.status IN ('pending','authorized')",
      processing: "p.status = 'captured'",
      completed:  "p.payment_hold_status = 'released'",
      failed:     "p.status = 'failed'",
    };
    const statusClause = STATUS_MAP[status] || 'p.helper_payout > 0';
    // ADM-110: the business 360 view filters payouts server-side by the
    // owner's user id instead of fetching the global list and matching
    // helper_email in the browser.
    const payeeClause = payee_id ? 'AND p.payee_id = $3' : '';
    const baseFilter   = `p.helper_payout > 0 AND (${statusClause}) ${payeeClause}`;
    const payoutParams = payee_id ? [limit, offset, payee_id] : [limit, offset];

    const { rows: payouts } = await db.query(`
      SELECT p.id, p.amount, p.platform_fee, p.helper_payout, p.status,
             p.currency, p.payment_hold_status,
             p.stripe_transfer_id, p.captured_at, p.released_at, p.created_at,
             j.title AS job_title,
             u.first_name || ' ' || u.last_name AS helper_name,
             ${contactRead.projectJoined(HELPER_EMAIL_CONTACT)},
             ca.stripe_account_id,
             ca.payouts_enabled
        FROM payments p
        JOIN users u ON p.payee_id = u.id
        LEFT JOIN jobs j ON p.job_id = j.id
        LEFT JOIN connect_accounts ca ON ca.user_id = u.id
       WHERE ${baseFilter}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $1 OFFSET $2
    `, payoutParams);

    // 2026-11-02 admin-ops audit item 16: stats are grouped per currency,
    // never summed across currencies. The old single-object stats added
    // cents from different currencies into one dollar-looking total.
    // Currency is upper-cased for grouping so 'usd' and 'USD' rows land in
    // one group; rows carry the stored currency value as-is. Scope is
    // unchanged: stats still cover all helper payouts, not the active
    // tab or payee filter, exactly as before, only now split by currency.
    const { rows: statsRows } = await db.query(`
      SELECT
        UPPER(COALESCE(currency, 'USD')) AS currency,
        SUM(CASE WHEN status IN ('pending','authorized') THEN helper_payout ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'captured'               THEN helper_payout ELSE 0 END) AS processing,
        SUM(CASE WHEN payment_hold_status = 'released'  THEN helper_payout ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'failed'                THEN helper_payout ELSE 0 END) AS failed,
        SUM(CASE WHEN payment_hold_status = 'released'  THEN helper_payout ELSE 0 END) AS "totalPaid"
        FROM payments WHERE helper_payout > 0
       GROUP BY UPPER(COALESCE(currency, 'USD'))
       ORDER BY currency ASC
    `);

    const countFilter = payee_id ? baseFilter.replace('p.payee_id = $3', 'p.payee_id = $1') : baseFilter;
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS total FROM payments p JOIN users u ON p.payee_id=u.id WHERE ${countFilter}`,
      payee_id ? [payee_id] : []
    );
    res.json({
      total: Number(countRows[0]?.total || 0),
      payouts: readJoined(payouts, HELPER_EMAIL_CONTACT),
      // Per-currency array (item 16): [{ currency, pending, processing,
      // completed, failed, totalPaid }, ...]. No single mixed total.
      stats: statsRows,
      page,
      limit,
    });
  } catch (err) {
    logger.error('getPayouts error', { err });
    res.status(500).json({ error: 'Failed to fetch payouts.' });
  }
};

// ADM-015/ADM-042: retryPayout removed. It reset failed payments to 'pending'
// claiming a payout pipeline would pick them up; no such pipeline exists and
// the rows it targeted were failed customer charges, not helper payouts.

exports.getRevenueSummary = async (req, res) => {
  try {
    // RV1(a): revenue is reported per currency. Mixing currencies in one sum
    // (and dividing zero-decimal amounts by 100) produced wrong totals.
    const { currency, error: currencyError } = parseRevenueCurrency(req.query);
    if (currencyError) return res.status(400).json({ error: currencyError });
    const divisor = revenueDivisor(currency);

    const { period = '30d' } = req.query;
    const intervalMap = {
      '7d':  { interval: '7 days',   prev: '14 days'  },
      '30d': { interval: '30 days',  prev: '60 days'  },
      '90d': { interval: '90 days',  prev: '180 days' },
      '1y':  { interval: '1 year',   prev: '2 years'  },
    };
    const { interval } = intervalMap[period] || intervalMap['30d'];

    const hasLedger = await tableExists('platform_ledger');
    if (!hasLedger) {
      return res.json({ stats: { totalRevenue: 0, subscriptionRevenue: 0, jobFeeRevenue: 0, refunds: 0, growth: 0, currency }, transactions: [], currencies: [] });
    }

    const revenue = await metricsRegistry.platformRevenue(db, interval, currency);
    const totals = [{ total_revenue: Number(revenue.period_cents) / divisor,
      subscription_revenue: Number(revenue.subscription_period_cents) / divisor,
      job_fee_revenue: (Number(revenue.period_cents) - Number(revenue.subscription_period_cents)) / divisor,
      refunds: Number(revenue.refunds_period_cents) / divisor }];
    const current = Number(revenue.period_cents);
    const previous = Number(revenue.prev_cents);
    const growth = previous > 0 ? ((current - previous) / previous) * 100 : 0;

    // Recent transactions
    const { rows: transactions } = await db.query(`
      SELECT
        pl.id AS _id,
        pl.created_at AS "createdAt",
        pl.source_type AS type,
        pl.currency AS currency,
        pl.amount_cents::float / $2::float AS amount,
        CASE WHEN pl.source_type = 'refund' THEN 'refunded' ELSE 'completed' END AS status,
        ${contactRead.projectJoined(USER_CAMEL_EMAIL_CONTACT)},
        json_build_object('name', u.first_name || ' ' || u.last_name) AS user
      FROM platform_ledger pl
      LEFT JOIN users u ON pl.user_id = u.id
      WHERE pl.created_at >= now() - $1::interval AND pl.currency = $3
      ORDER BY pl.created_at DESC
      LIMIT 50
    `, [interval, divisor, currency]);

    const { rows: currencyRows } = await db.query(
      `SELECT DISTINCT currency FROM platform_ledger ORDER BY currency`
    );

    res.json({
      stats: {
        totalRevenue:        totals[0].total_revenue,
        subscriptionRevenue: totals[0].subscription_revenue,
        jobFeeRevenue:       totals[0].job_fee_revenue,
        refunds:             totals[0].refunds,
        growth:              Math.round(growth * 10) / 10,
        currency,
      },
      transactions: readJoined(transactions, USER_CAMEL_EMAIL_CONTACT),
      currencies: currencyRows.map(r => r.currency),
    });
  } catch (err) {
    logger.error('getRevenueSummary error', { err });
    res.status(500).json({ error: 'Failed to fetch revenue summary.' });
  }
};

exports.getRevenueExport = async (req, res) => {
  try {
    // RV1(a): export is scoped to one currency and bounded. The export fetches
    // one row past the cap to detect truncation; truncation is disclosed via
    // the X-Export-Truncated header (surfaced in the admin UI).
    const { currency, error: currencyError } = parseRevenueCurrency(req.query);
    if (currencyError) return res.status(400).json({ error: currencyError });
    const divisor = revenueDivisor(currency);

    const { period = '30d' } = req.query;
    const intervalMap = { '7d': '7 days', '30d': '30 days', '90d': '90 days', '1y': '1 year' };
    const interval = intervalMap[period] || '30 days';

    const headers = ['date', 'type', 'currency', 'amount', 'user_email'];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="revenue_${period}_${currency}_${new Date().toISOString().split('T')[0]}.csv"`);

    const hasLedger = await tableExists('platform_ledger');
    if (!hasLedger) {
      return res.send(headers.join(',') + '\r\n');
    }

    const { rows } = await db.query(`
      SELECT
        pl.created_at AS date,
        pl.source_type AS type,
        pl.currency AS currency,
        (pl.amount_cents::float / $2::float)::text AS amount,
        ${contactRead.encrypted ? contactRead.projectJoined(USER_EMAIL_CONTACT) : "COALESCE(u.email, '') AS user_email"}
      FROM platform_ledger pl
      LEFT JOIN users u ON pl.user_id = u.id
      WHERE pl.created_at >= now() - $1::interval AND pl.currency = $3
      ORDER BY pl.created_at DESC
      LIMIT $4
    `, [interval, divisor, currency, REVENUE_EXPORT_ROW_LIMIT + 1]);

    const truncated = rows.length > REVENUE_EXPORT_ROW_LIMIT;
    const selectedRows = truncated ? rows.slice(0, REVENUE_EXPORT_ROW_LIMIT) : rows;
    const exportRows = contactRead.encrypted ? readJoined(selectedRows, USER_EMAIL_CONTACT) : selectedRows;
    if (truncated) res.setHeader('X-Export-Truncated', 'true');

    const csvRows = exportRows.map(r =>
      headers.map(h => revenueCsvEscape(r[h])).join(',')
    );
    res.send([headers.join(','), ...csvRows].join('\r\n') + '\r\n');
  } catch (err) {
    logger.error('getRevenueExport error', { err });
    res.status(500).json({ error: 'Export failed.' });
  }
};

exports.getMoneyOverview = async (req, res) => {
  try {
    const { period = '30d' } = req.query;
    const intervalMap = {
      '7d': { interval: '7 days', prev: '14 days' },
      '30d': { interval: '30 days', prev: '60 days' },
      '90d': { interval: '90 days', prev: '180 days' },
      '1y': { interval: '1 year', prev: '2 years' },
    };
    const { interval } = intervalMap[period] || intervalMap['30d'];

    const [
      hasLedger,
      hasSubscriptions,
      hasPayments,
      hasConsultingPayments,
      hasMarketplaceOrders,
      hasApiProducts,
      hasApiProductSubscriptions,
      hasAffiliateCommissions,
      hasAffiliatePayouts,
      hasFranchisePrograms,
      hasFranchiseAgreements,
      hasFranchiseApplications,
      hasPricingOverrides,
      hasPlatformSettings,
    ] = await Promise.all([
      tableExists('platform_ledger'),
      tableExists('subscriptions'),
      tableExists('payments'),
      tableExists('consulting_payments'),
      tableExists('marketplace_orders'),
      tableExists('api_products'),
      tableExists('api_product_subscriptions'),
      tableExists('affiliate_commissions'),
      tableExists('affiliate_payouts'),
      tableExists('franchise_programs'),
      tableExists('franchise_agreements'),
      tableExists('franchise_applications'),
      tableExists('pricing_overrides'),
      tableExists('platform_settings'),
    ]);

    const revenueLedgerSources = new Set([
      'subscription',
      'job_fee',
      'protection_fee',
      'broker_fee',
      'marketing',
      'adjustment',
    ]);

    let ledgerBySource = [];
    let ledgerMovements = [];
    // T36-F01: reporting currency for headline money totals. Per-currency
    // breakdowns are exposed separately; mixed-currency sums are never implied.
    const REPORTING_CURRENCY = 'USD';
    if (hasLedger) {
      const [{ rows: sourceRows }, { rows: movementRows }] = await Promise.all([
        db.query(`
          SELECT
            source_type,
            UPPER(currency) AS currency,
            COUNT(*) FILTER (WHERE created_at >= now() - $1::interval) AS period_count,
            COUNT(*) AS lifetime_count,
            COALESCE(SUM(CASE WHEN amount_cents > 0 AND created_at >= now() - $1::interval THEN amount_cents ELSE 0 END), 0) AS period_positive_cents,
            COALESCE(SUM(CASE WHEN amount_cents < 0 AND created_at >= now() - $1::interval THEN ABS(amount_cents) ELSE 0 END), 0) AS period_negative_cents,
            COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END), 0) AS lifetime_positive_cents,
            COALESCE(SUM(CASE WHEN amount_cents < 0 THEN ABS(amount_cents) ELSE 0 END), 0) AS lifetime_negative_cents
          FROM platform_ledger
          GROUP BY source_type, UPPER(currency)
          ORDER BY lifetime_positive_cents DESC, source_type ASC, currency ASC
        `, [interval]),
        db.query(`
          SELECT
            id::text AS id,
            'ledger' AS source,
            created_at,
            source_type AS label,
            amount_cents,
            currency,
            description
          FROM platform_ledger
          WHERE created_at >= now() - $1::interval
          ORDER BY created_at DESC
          LIMIT 10
        `, [interval]),
      ]);
      ledgerBySource = sourceRows;
      ledgerMovements = movementRows;
    }

    // T36-F01: ledger totals are grouped by (source_type, currency). Headline
    // sums cover the reporting currency only; per-currency breakdowns are
    // exposed separately so mixed-currency sums are never implied.
    const ledgerMap = ledgerBySource.reduce((acc, row) => {
      const key = `${row.source_type}:${row.currency || REPORTING_CURRENCY}`;
      acc[key] = {
        sourceType: row.source_type,
        currency: row.currency || REPORTING_CURRENCY,
        periodCount: safeInt(row.period_count),
        lifetimeCount: safeInt(row.lifetime_count),
        periodPositiveCents: safeInt(row.period_positive_cents),
        periodNegativeCents: safeInt(row.period_negative_cents),
        lifetimePositiveCents: safeInt(row.lifetime_positive_cents),
        lifetimeNegativeCents: safeInt(row.lifetime_negative_cents),
      };
      return acc;
    }, {});

    const ledgerRevenuePeriodCents = Object.values(ledgerMap).reduce((sum, value) => (
      revenueLedgerSources.has(value.sourceType) && value.currency === REPORTING_CURRENCY
        ? sum + value.periodPositiveCents : sum
    ), 0);
    const ledgerRevenueLifetimeCents = Object.values(ledgerMap).reduce((sum, value) => (
      revenueLedgerSources.has(value.sourceType) && value.currency === REPORTING_CURRENCY
        ? sum + value.lifetimePositiveCents : sum
    ), 0);
    const ledgerRefundsPeriodCents = Object.values(ledgerMap).reduce(
      (sum, value) => value.currency === REPORTING_CURRENCY ? sum + value.periodNegativeCents : sum, 0);
    const ledgerOutflowsLifetimeCents = Object.values(ledgerMap).reduce(
      (sum, value) => value.currency === REPORTING_CURRENCY ? sum + value.lifetimeNegativeCents : sum, 0);

    let activeSubscriptions = 0;
    if (hasSubscriptions) {
      const { rows } = await db.query(`
        SELECT COUNT(*) AS count
        FROM subscriptions
        WHERE status = 'active'
      `);
      activeSubscriptions = safeInt(rows[0]?.count);
    }

    let servicePayments = {
      capturedPeriodCents: 0,
      capturedLifetimeCents: 0,
      pendingVolumeCents: 0,
      refundsPeriodCents: 0,
      capturedCount: 0,
    };
    if (hasPayments) {
      const { rows } = await db.query(`
        SELECT
          COALESCE(SUM(CASE WHEN status = 'captured' AND created_at >= now() - $1::interval THEN platform_fee * 100 ELSE 0 END), 0) AS captured_period_cents,
          COALESCE(SUM(CASE WHEN status = 'captured' THEN platform_fee * 100 ELSE 0 END), 0) AS captured_lifetime_cents,
          COALESCE(SUM(CASE WHEN status IN ('pending', 'authorized') THEN amount * 100 ELSE 0 END), 0) AS pending_volume_cents,
          COALESCE(SUM(CASE WHEN status = 'refunded' AND refunded_at >= now() - $1::interval THEN refund_amount * 100 ELSE 0 END), 0) AS refunds_period_cents,
          COUNT(*) FILTER (WHERE status = 'captured') AS captured_count
        FROM payments
      `, [interval]);
      servicePayments = {
        capturedPeriodCents: safeInt(rows[0]?.captured_period_cents),
        capturedLifetimeCents: safeInt(rows[0]?.captured_lifetime_cents),
        pendingVolumeCents: safeInt(rows[0]?.pending_volume_cents),
        refundsPeriodCents: safeInt(rows[0]?.refunds_period_cents),
        capturedCount: safeInt(rows[0]?.captured_count),
      };
    }

    let consulting = {
      completedPeriodCents: 0,
      completedLifetimeCents: 0,
      pendingCents: 0,
      refundedPeriodCents: 0,
      completedCount: 0,
      recent: [],
    };
    if (hasConsultingPayments) {
      const [{ rows: consultingRows }, { rows: consultingRecentRows }] = await Promise.all([
        db.query(`
          SELECT
            COALESCE(SUM(CASE WHEN status = 'completed' AND created_at >= now() - $1::interval THEN amount_cents ELSE 0 END), 0) AS completed_period_cents,
            COALESCE(SUM(CASE WHEN status = 'completed' THEN amount_cents ELSE 0 END), 0) AS completed_lifetime_cents,
            COALESCE(SUM(CASE WHEN status IN ('pending', 'processing') THEN amount_cents ELSE 0 END), 0) AS pending_cents,
            COALESCE(SUM(CASE WHEN status = 'refunded' AND updated_at >= now() - $1::interval THEN amount_cents ELSE 0 END), 0) AS refunded_period_cents,
            COUNT(*) FILTER (WHERE status = 'completed') AS completed_count
          FROM consulting_payments
          -- D-1450: consulting is charged in several currencies now; this
          -- platform KPI block is USD (like the rest of this dashboard), so
          -- amounts are never summed across currencies.
          WHERE currency = 'USD'
        `, [interval]),
        db.query(`
          SELECT
            id::text AS id,
            'consulting' AS source,
            created_at,
            service_tier AS label,
            CASE
              WHEN status = 'refunded' THEN -amount_cents
              ELSE amount_cents
            END AS amount_cents,
            currency,
            status AS description
          FROM consulting_payments
          WHERE created_at >= now() - $1::interval
            AND currency = 'USD'
          ORDER BY created_at DESC
          LIMIT 8
        `, [interval]),
      ]);
      consulting = {
        completedPeriodCents: safeInt(consultingRows[0]?.completed_period_cents),
        completedLifetimeCents: safeInt(consultingRows[0]?.completed_lifetime_cents),
        pendingCents: safeInt(consultingRows[0]?.pending_cents),
        refundedPeriodCents: safeInt(consultingRows[0]?.refunded_period_cents),
        completedCount: safeInt(consultingRows[0]?.completed_count),
        recent: consultingRecentRows,
      };
    }

    let marketplace = {
      periodGmvCents: 0,
      lifetimeGmvCents: 0,
      pendingCents: 0,
      refundedPeriodCents: 0,
      paidOrderCount: 0,
    };
    if (hasMarketplaceOrders) {
      const { rows } = await db.query(`
        SELECT
          COALESCE(SUM(CASE WHEN status IN ('paid', 'processing', 'completed') AND created_at >= now() - $1::interval THEN total_cents ELSE 0 END), 0) AS period_gmv_cents,
          COALESCE(SUM(CASE WHEN status IN ('paid', 'processing', 'completed') THEN total_cents ELSE 0 END), 0) AS lifetime_gmv_cents,
          COALESCE(SUM(CASE WHEN status = 'pending' THEN total_cents ELSE 0 END), 0) AS pending_cents,
          COALESCE(SUM(CASE WHEN status = 'refunded' AND updated_at >= now() - $1::interval THEN total_cents ELSE 0 END), 0) AS refunded_period_cents,
          COUNT(*) FILTER (WHERE status IN ('paid', 'processing', 'completed')) AS paid_order_count
        FROM marketplace_orders
      `, [interval]);
      marketplace = {
        periodGmvCents: safeInt(rows[0]?.period_gmv_cents),
        lifetimeGmvCents: safeInt(rows[0]?.lifetime_gmv_cents),
        pendingCents: safeInt(rows[0]?.pending_cents),
        refundedPeriodCents: safeInt(rows[0]?.refunded_period_cents),
        paidOrderCount: safeInt(rows[0]?.paid_order_count),
      };
    }

    let apiProducts = {
      publishedCount: 0,
      activeSubscriptions: 0,
      monthlyRevenueSnapshotCents: 0,
      recurringProducts: 0,
    };
    if (hasApiProducts) {
      const { rows } = await db.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'published') AS published_count,
          COUNT(*) FILTER (WHERE pricing_type = 'recurring' AND status = 'published') AS recurring_products,
          COALESCE(SUM(CASE WHEN status = 'published' THEN monthly_revenue_cents ELSE 0 END), 0) AS monthly_revenue_snapshot_cents
        FROM api_products
      `);
      apiProducts = {
        ...apiProducts,
        publishedCount: safeInt(rows[0]?.published_count),
        monthlyRevenueSnapshotCents: safeInt(rows[0]?.monthly_revenue_snapshot_cents),
        recurringProducts: safeInt(rows[0]?.recurring_products),
      };
    }
    if (hasApiProductSubscriptions) {
      const { rows } = await db.query(`
        SELECT COUNT(*) FILTER (WHERE status = 'active') AS active_count
        FROM api_product_subscriptions
      `);
      apiProducts.activeSubscriptions = safeInt(rows[0]?.active_count);
    }

    let affiliates = {
      pendingCommissionCents: 0,
      confirmedCommissionCents: 0,
      paidCommissionCents: 0,
      payoutsCompletedCents: 0,
      commissionCount: 0,
    };
    if (hasAffiliateCommissions) {
      const { rows } = await db.query(`
        SELECT
          COALESCE(SUM(CASE WHEN status = 'pending' THEN commission_cents ELSE 0 END), 0) AS pending_commission_cents,
          COALESCE(SUM(CASE WHEN status = 'confirmed' THEN commission_cents ELSE 0 END), 0) AS confirmed_commission_cents,
          COALESCE(SUM(CASE WHEN status = 'paid' THEN commission_cents ELSE 0 END), 0) AS paid_commission_cents,
          COUNT(*) AS commission_count
        FROM affiliate_commissions
      `);
      affiliates = {
        ...affiliates,
        pendingCommissionCents: safeInt(rows[0]?.pending_commission_cents),
        confirmedCommissionCents: safeInt(rows[0]?.confirmed_commission_cents),
        paidCommissionCents: safeInt(rows[0]?.paid_commission_cents),
        commissionCount: safeInt(rows[0]?.commission_count),
      };
    }
    if (hasAffiliatePayouts) {
      const { rows } = await db.query(`
        SELECT
          COALESCE(SUM(CASE WHEN status = 'completed' THEN total_commission_cents ELSE 0 END), 0) AS payouts_completed_cents
        FROM affiliate_payouts
      `);
      affiliates.payoutsCompletedCents = safeInt(rows[0]?.payouts_completed_cents);
    }

    let franchise = {
      activePrograms: 0,
      signedInitialFeesCents: 0,
      pendingInitialFeesCents: 0,
      signedAgreements: 0,
      pipelineApplications: 0,
      launchedStores: 0,
      averageRoyaltyBps: 0,
      averageMarketingFeeBps: 0,
      // T36-F01 follow-up: per-currency fee breakdown. Headline fee totals
      // below are the reporting currency (USD) only; non-USD fees never
      // enter them and appear only here. No FX conversion anywhere.
      byCurrency: [],
    };
    if (hasFranchisePrograms) {
      const { rows } = await db.query(`
        SELECT COUNT(*) FILTER (WHERE is_active = TRUE) AS active_programs
        FROM franchise_programs
      `);
      franchise.activePrograms = safeInt(rows[0]?.active_programs);
    }
    if (hasFranchiseAgreements) {
      const hasFranchiseCurrency = await columnExists('franchise_agreements', 'currency');
      if (hasFranchiseCurrency) {
        // Currency-scoped (T36-F01 pattern): group fees by currency and
        // headline only the reporting currency. Summing initial fees across
        // currencies as dollars was meaningless; EUR fees now surface only
        // in byCurrency, never in period/lifetime/pending or pipelineCents.
        const { rows } = await db.query(`
          SELECT
            UPPER(currency) AS currency,
            COALESCE(SUM(CASE WHEN signed_at IS NOT NULL THEN initial_fee_cents ELSE 0 END), 0) AS signed_initial_fees_cents,
            COALESCE(SUM(CASE WHEN signed_at IS NULL THEN initial_fee_cents ELSE 0 END), 0) AS pending_initial_fees_cents,
            COUNT(*) FILTER (WHERE signed_at IS NOT NULL) AS signed_agreements,
            COALESCE(SUM(NULLIF(royalty_bps, 0)), 0) AS royalty_bps_sum,
            COUNT(NULLIF(royalty_bps, 0)) AS royalty_bps_count,
            COALESCE(SUM(NULLIF(marketing_fee_bps, 0)), 0) AS marketing_fee_bps_sum,
            COUNT(NULLIF(marketing_fee_bps, 0)) AS marketing_fee_bps_count
          FROM franchise_agreements
          GROUP BY UPPER(currency)
          ORDER BY currency ASC
        `);
        franchise.byCurrency = rows.map((row) => ({
          currency: row.currency || REPORTING_CURRENCY,
          signedInitialFeesCents: safeInt(row.signed_initial_fees_cents),
          pendingInitialFeesCents: safeInt(row.pending_initial_fees_cents),
          signedAgreements: safeInt(row.signed_agreements),
        }));
        const reporting = franchise.byCurrency.find((row) => row.currency === REPORTING_CURRENCY);
        franchise.signedInitialFeesCents = reporting?.signedInitialFeesCents || 0;
        franchise.pendingInitialFeesCents = reporting?.pendingInitialFeesCents || 0;
        franchise.signedAgreements = reporting?.signedAgreements || 0;
        // Bps are currency-free, so the averages still span all agreements;
        // recomputed exactly from per-currency sums and nonzero counts.
        const royaltySum = rows.reduce((sum, row) => sum + safeInt(row.royalty_bps_sum), 0);
        const royaltyCount = rows.reduce((sum, row) => sum + safeInt(row.royalty_bps_count), 0);
        const marketingSum = rows.reduce((sum, row) => sum + safeInt(row.marketing_fee_bps_sum), 0);
        const marketingCount = rows.reduce((sum, row) => sum + safeInt(row.marketing_fee_bps_count), 0);
        franchise.averageRoyaltyBps = royaltyCount > 0 ? Math.round(royaltySum / royaltyCount) : 0;
        franchise.averageMarketingFeeBps = marketingCount > 0 ? Math.round(marketingSum / marketingCount) : 0;
      } else {
        // Pre-migration table without a currency column: keep the previous
        // ungrouped totals (every fee was implicitly reported as USD).
        const { rows } = await db.query(`
          SELECT
            COALESCE(SUM(CASE WHEN signed_at IS NOT NULL THEN initial_fee_cents ELSE 0 END), 0) AS signed_initial_fees_cents,
            COALESCE(SUM(CASE WHEN signed_at IS NULL THEN initial_fee_cents ELSE 0 END), 0) AS pending_initial_fees_cents,
            COUNT(*) FILTER (WHERE signed_at IS NOT NULL) AS signed_agreements,
            COALESCE(AVG(NULLIF(royalty_bps, 0)), 0) AS average_royalty_bps,
            COALESCE(AVG(NULLIF(marketing_fee_bps, 0)), 0) AS average_marketing_fee_bps
          FROM franchise_agreements
        `);
        franchise = {
          ...franchise,
          signedInitialFeesCents: safeInt(rows[0]?.signed_initial_fees_cents),
          pendingInitialFeesCents: safeInt(rows[0]?.pending_initial_fees_cents),
          signedAgreements: safeInt(rows[0]?.signed_agreements),
          averageRoyaltyBps: Math.round(safeFloat(rows[0]?.average_royalty_bps)),
          averageMarketingFeeBps: Math.round(safeFloat(rows[0]?.average_marketing_fee_bps)),
        };
      }
    }
    if (hasFranchiseApplications) {
      const { rows } = await db.query(`
        SELECT
          COUNT(*) FILTER (WHERE status NOT IN ('rejected', 'archived', 'launched')) AS pipeline_applications,
          COUNT(*) FILTER (WHERE status = 'launched') AS launched_stores
        FROM franchise_applications
      `);
      franchise.pipelineApplications = safeInt(rows[0]?.pipeline_applications);
      franchise.launchedStores = safeInt(rows[0]?.launched_stores);
    }

    let pricing = {
      overrideCount: 0,
      overrideCountries: [],
      feeSettings: {},
    };
    if (hasPricingOverrides) {
      const { rows } = await db.query(`
        SELECT country_code
        FROM pricing_overrides
        WHERE is_active = TRUE
        ORDER BY country_code ASC
      `);
      pricing.overrideCount = rows.length;
      pricing.overrideCountries = rows.map((row) => row.country_code);
    }
    // Fee truth is the pricing registry, not platform_settings rows
    // no charge path reads (D-2487).
    {
      const { currentRule } = require('../pricing/pricingRegistry');
      pricing.feeSettings = Object.fromEntries(
        ['job', 'qr', 'consulting', 'food', 'retail', 'delivery'].map((channel) => [
          channel,
          currentRule(channel, { currency: 'USD' }).rateBps || 0,
        ]),
      );
    }

    // The headline shares the registry definition and currency with dashboard
    // cards. Vertical payment volumes remain separately named below.
    const canonicalRevenue = hasLedger ? await metricsRegistry.platformRevenue(db, interval, REPORTING_CURRENCY)
      : { period_cents: 0, total_cents: 0, prev_cents: 0 };
    const previousTrackedRevenueCents = Number(canonicalRevenue.prev_cents);
    const trackedRevenuePeriodCents = Number(canonicalRevenue.period_cents);
    const trackedRevenueLifetimeCents = Number(canonicalRevenue.total_cents);
    const trackedGrowth = previousTrackedRevenueCents > 0
      ? ((trackedRevenuePeriodCents - previousTrackedRevenueCents) / previousTrackedRevenueCents) * 100 : 0;

    const serviceFeeSources = ['job_fee', 'protection_fee', 'broker_fee'];
    const serviceFeesPeriodCents = serviceFeeSources.reduce(
      (sum, src) => sum + (ledgerMap[`${src}:${REPORTING_CURRENCY}`]?.periodPositiveCents || 0), 0);
    const serviceFeesLifetimeCents = serviceFeeSources.reduce(
      (sum, src) => sum + (ledgerMap[`${src}:${REPORTING_CURRENCY}`]?.lifetimePositiveCents || 0), 0);
    const otherLiveLedgerSources = Object.entries(ledgerMap)
      .filter(([, value]) => revenueLedgerSources.has(value.sourceType)
        && value.currency === REPORTING_CURRENCY
        && !['subscription', ...serviceFeeSources].includes(value.sourceType))
      .map(([, value]) => ({
        source: value.sourceType,
        currency: value.currency,
        periodCents: value.periodPositiveCents,
        lifetimeCents: value.lifetimePositiveCents,
      }))
      .filter((row) => row.periodCents > 0 || row.lifetimeCents > 0);

    const channels = [
      {
        key: 'subscriptions',
        label: 'Premium subscriptions',
        category: 'direct_revenue',
        trackingStatus: 'live_revenue',
        periodCents: ledgerMap[`subscription:${REPORTING_CURRENCY}`]?.periodPositiveCents || 0,
        lifetimeCents: ledgerMap[`subscription:${REPORTING_CURRENCY}`]?.lifetimePositiveCents || 0,
        pendingCents: 0,
        refundsCents: ledgerMap[`subscription:${REPORTING_CURRENCY}`]?.periodNegativeCents || 0,
        count: activeSubscriptions,
        note: 'Recurring paid plans already captured in the platform ledger.',
        sources: ['platform_ledger', 'subscriptions'],
      },
      {
        key: 'service_fees',
        label: 'Service, escrow, and broker fees',
        category: 'direct_revenue',
        trackingStatus: 'live_revenue',
        periodCents: serviceFeesPeriodCents,
        lifetimeCents: serviceFeesLifetimeCents,
        pendingCents: servicePayments.pendingVolumeCents,
        refundsCents: servicePayments.refundsPeriodCents,
        count: servicePayments.capturedCount,
        note: 'OxSteed take-rate on protected job payments, escrow coverage, and brokered work.',
        sources: ['platform_ledger', 'payments'],
      },
      {
        key: 'consulting',
        label: 'Consulting packages',
        category: 'direct_revenue',
        trackingStatus: 'live_revenue',
        periodCents: consulting.completedPeriodCents,
        lifetimeCents: consulting.completedLifetimeCents,
        pendingCents: consulting.pendingCents,
        refundsCents: consulting.refundedPeriodCents,
        count: consulting.completedCount,
        note: 'Direct OxSteed consulting revenue from strategy, launch, and implementation packages.',
        sources: ['consulting_payments'],
      },
      {
        key: 'marketplace_orders',
        label: 'Marketplace commerce',
        category: 'volume_signal',
        trackingStatus: 'volume_only',
        periodCents: marketplace.periodGmvCents,
        lifetimeCents: marketplace.lifetimeGmvCents,
        pendingCents: marketplace.pendingCents,
        refundsCents: marketplace.refundedPeriodCents,
        count: marketplace.paidOrderCount,
        note: 'Tracks gross merchandise volume. The codebase does not yet expose a separate OxSteed platform cut here.',
        sources: ['marketplace_orders', 'marketplace_transactions'],
      },
      {
        key: 'api_products',
        label: 'API products and recurring digital sales',
        category: 'volume_signal',
        trackingStatus: 'volume_only',
        periodCents: apiProducts.monthlyRevenueSnapshotCents,
        lifetimeCents: apiProducts.monthlyRevenueSnapshotCents,
        pendingCents: 0,
        refundsCents: 0,
        count: apiProducts.activeSubscriptions,
        note: 'Current code tracks creator-side recurring revenue snapshots and active subscriptions, not a distinct OxSteed take rate.',
        sources: ['api_products', 'api_product_subscriptions'],
      },
      {
        key: 'affiliate_network',
        label: 'Affiliate network',
        category: 'partner_flow',
        trackingStatus: 'partner_payout_flow',
        periodCents: affiliates.confirmedCommissionCents + affiliates.paidCommissionCents,
        lifetimeCents: affiliates.confirmedCommissionCents + affiliates.paidCommissionCents,
        pendingCents: affiliates.pendingCommissionCents,
        refundsCents: 0,
        count: affiliates.commissionCount,
        note: 'This is partner commission flow payable out to affiliates, not direct OxSteed revenue in the current implementation.',
        sources: ['affiliate_commissions', 'affiliate_payouts'],
      },
      {
        key: 'franchise_program',
        label: 'Franchise economics',
        category: 'configured_program',
        trackingStatus: 'configured_program_economics',
        periodCents: franchise.signedInitialFeesCents,
        lifetimeCents: franchise.signedInitialFeesCents,
        pendingCents: franchise.pendingInitialFeesCents,
        refundsCents: 0,
        count: franchise.pipelineApplications,
        note: 'Captures configured initial fees, royalties, and marketing fees for signed and in-flight franchise agreements.',
        sources: ['franchise_programs', 'franchise_agreements', 'franchise_applications'],
        // Headline cents above are the reporting currency (USD) only.
        // Non-USD fees appear only in this per-currency breakdown.
        byCurrency: franchise.byCurrency,
      },
    ];

    if (otherLiveLedgerSources.length) {
      channels.push({
        key: 'other_live_ledger',
        label: 'Other ledger-coded revenue',
        category: 'direct_revenue',
        trackingStatus: 'live_revenue',
        periodCents: otherLiveLedgerSources.reduce((sum, row) => sum + row.periodCents, 0),
        lifetimeCents: otherLiveLedgerSources.reduce((sum, row) => sum + row.lifetimeCents, 0),
        pendingCents: 0,
        refundsCents: 0,
        count: otherLiveLedgerSources.length,
        note: `Additional ledger source types currently posting revenue: ${otherLiveLedgerSources.map((row) => row.source).join(', ')}.`,
        sources: ['platform_ledger'],
      });
    }

    const recentMovements = [...ledgerMovements, ...consulting.recent]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 12);

    res.json({
      period,
      summary: {
        trackedRevenuePeriodCents,
        trackedRevenueLifetimeCents,
        trackedGrowth: Math.round(trackedGrowth * 10) / 10,
        ledgerRevenuePeriodCents,
        consultingRevenuePeriodCents: consulting.completedPeriodCents,
        refundsPeriodCents: ledgerRefundsPeriodCents + consulting.refundedPeriodCents,
        gmvPeriodCents: marketplace.periodGmvCents,
        pipelineCents: consulting.pendingCents + marketplace.pendingCents + franchise.pendingInitialFeesCents,
        outflowsLifetimeCents: ledgerOutflowsLifetimeCents + affiliates.payoutsCompletedCents,
      },
      channels,
      controls: {
        pricingOverrides: pricing.overrideCount,
        overrideCountries: pricing.overrideCountries,
        feeSettings: pricing.feeSettings,
        franchiseRoyaltyBps: franchise.averageRoyaltyBps,
        franchiseMarketingFeeBps: franchise.averageMarketingFeeBps,
      },
      diagnostics: {
        activeSubscriptions,
        launchedFranchiseStores: franchise.launchedStores,
        publishedApiProducts: apiProducts.publishedCount,
        recurringApiProducts: apiProducts.recurringProducts,
      },
      recentMovements,
    });
  } catch (err) {
    logger.error('getMoneyOverview error', { err });
    res.status(500).json({ error: 'Failed to fetch money overview.' });
  }
};

// PLATFORM SETTINGS
// Review P3-7-F10: read-only snapshot of deployment-time (env) flags for the
// admin surface. Env flags are not flippable at runtime and have no audit
// trail; surfacing their effective values (never secret values) lets
// operators see the full launch state next to the DB flags/settings.
function readOnlyEnvFlagSnapshot() {
  const { envFlagEnabled } = require('../middleware/featureFlags');
  const { snapshot: paymentLayersSnapshot } = require('../services/paymentLayerFlags');
  return {
    paymentLayers: paymentLayersSnapshot(),
    launch: {
      OXSTEED_MEDIA_LAUNCHED: envFlagEnabled('OXSTEED_MEDIA_LAUNCHED', true),
      VORTEX_ENABLED: envFlagEnabled('VORTEX_ENABLED', true),
      AFFILIATE_ENABLED: envFlagEnabled('AFFILIATE_ENABLED', true),
      CONSULTING_ENABLED: envFlagEnabled('CONSULTING_ENABLED', true),
      SUBSCRIPTIONS_ENABLED: envFlagEnabled('SUBSCRIPTIONS_ENABLED', true),
    },
    security: {
      // Secret material is never returned; only whether the origin lock can
      // actually engage (see middleware/originLock.js).
      ORIGIN_SHARED_SECRET_CONFIGURED: Boolean(process.env.ORIGIN_SHARED_SECRET),
      ORIGIN_LOCK_DISABLED: envFlagEnabled('ORIGIN_LOCK_DISABLED', false),
      TRUST_PROXY_HOPS: process.env.TRUST_PROXY_HOPS || '2',
    },
  };
}

exports.getSettings = async (req, res) => {
  try {
    if (!(await tableExists('platform_settings')) || !(await tableExists('feature_flags'))) {
      return res.status(503).json({
        error: 'Platform settings are temporarily unavailable until the control-plane schema is ready.',
        code: 'admin_settings_unavailable',
      });
    }
    const [{ rows: settings }, { rows: flags }] = await Promise.all([
      db.query('SELECT * FROM platform_settings ORDER BY key ASC'),
      db.query('SELECT * FROM feature_flags ORDER BY key ASC'),
    ]);
    // Review P3-7-F10: environment flags had no admin surface and no audit.
    // They are deployment-time configuration and cannot be flipped at
    // runtime, so they are exposed read-only here (effective values only;
    // secret material is never returned, only whether it is configured).
    res.json({ settings, flags, envFlags: readOnlyEnvFlagSnapshot() });
  } catch (err) { logger.error('getSettings error', { err }); res.status(500).json({ error: 'Failed to fetch settings.' }); }
};

// Review P2-1-F06: this endpoint used to apply setting changes immediately,
// bypassing the settings change-request maker-checker. It now proposes a
// change request (status 'proposed'); a different admin must approve it via
// POST /admin/settings-changes/:id/approve before anything is applied.
// Returns 202 with the pending request. The direct-apply path is gone.
exports.updateSetting = async (req, res) => {
  try {
    const { key } = req.params;
    const { value, reason } = req.body || {};
    const adminId = req.user.id;
    const { createChangeRequest } = require('./settingsChangeController');
    const request = await createChangeRequest({
      kind: 'setting',
      key,
      proposedValue: value,
      reason: (reason || '').trim() || `Direct change submitted from Platform Settings for "${key}"`,
      proposedBy: adminId,
      req,
    });
    return res.status(202).json({
      message: `Change to setting "${key}" proposed and awaiting approval.`,
      code: 'change_proposed',
      change_request_id: request.id,
      request,
    });
  } catch (err) {
    if (Number.isInteger(err.statusCode)) {
      return res.status(err.statusCode).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    logger.error('updateSetting error', { err });
    res.status(500).json({ error: 'Failed to propose setting change.' });
  }
};

// Restore the immediately previous audited value.
//
// ADM-034/ADM-128: rollback used to apply immediately with only the
// manage_settings grant, bypassing the maker-checker that the direct PUT
// routes now honor. Rollback is now a *proposal*: it creates a change request
// restoring the previous audited value, and a different admin must approve it
// (approve_settings + separation of duties) before anything is applied.
// Returns 202 with the pending request, mirroring updateSetting.
exports.rollbackSetting = async (req, res) => {
  try {
    const { key } = req.params;
    const adminId = req.user.id;
    const { rows: currentRows } = await db.query(
      'SELECT * FROM platform_settings WHERE key = $1',
      [key],
    );
    if (!currentRows.length) {
      return res.status(404).json({ error: `Setting "${key}" not found.` });
    }
    const { rows: history } = await db.query(
      `SELECT before_state
         FROM admin_audit_log
        WHERE target_type = 'platform_setting'
          AND target_key = $1
          AND action IN ('platform_setting_updated', 'platform_setting_rollback')
          AND before_state IS NOT NULL
          AND before_state->>'value' IS NOT NULL
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [key],
    );
    const previousValue = history[0]?.before_state?.value;
    if (previousValue === undefined) {
      return res.status(409).json({ error: 'No audited previous value is available for rollback.', code: 'rollback_unavailable' });
    }
    const parsed = parsePlatformSettingValue(currentRows[0], previousValue);
    if (parsed.error) {
      return res.status(409).json({ error: 'The audited value is no longer valid under current platform bounds.', code: 'rollback_invalidated' });
    }
    const { createChangeRequest } = require('./settingsChangeController');
    const request = await createChangeRequest({
      kind: 'setting',
      key,
      proposedValue: parsed.value,
      reason: (req.body?.reason || '').trim() || `Rollback to previous audited value for "${key}"`,
      proposedBy: adminId,
      req,
    });
    return res.status(202).json({
      message: `Rollback of setting "${key}" proposed and awaiting approval.`,
      code: 'change_proposed',
      change_request_id: request.id,
      request,
    });
  } catch (err) {
    if (Number.isInteger(err.statusCode)) {
      return res.status(err.statusCode).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    logger.error('rollbackSetting error', { err });
    res.status(500).json({ error: 'Failed to propose setting rollback.' });
  }
};

// Review P3-941: rail-controlling flags change only through their dedicated,
// super-admin, audited, lock-draining endpoints.
const RAIL_CONTROLLED_FLAGS = new Set(['oxsteed_credit_enabled']);
exports.RAIL_CONTROLLED_FLAGS = RAIL_CONTROLLED_FLAGS;

exports.updateFeatureFlag = async (req, res) => {
  if (RAIL_CONTROLLED_FLAGS.has(String(req.params?.key || '').toLowerCase())) {
    return res.status(409).json({
      error: 'This flag is controlled by the OxSteed Credit rail. Use the rail controls.',
      code: 'flag_rail_controlled',
    });
  }
  // Review P2-1-F06: this endpoint used to flip feature flags immediately,
  // bypassing the change-request maker-checker. It now proposes a change
  // request (status 'proposed'); a different admin must approve it before
  // anything is applied. Returns 202 with the pending request.
  try {
    const { key } = req.params;
    const { enabled, reason } = req.body || {};
    const adminId = req.user.id;
    const { createChangeRequest } = require('./settingsChangeController');
    const request = await createChangeRequest({
      kind: 'flag',
      key,
      proposedValue: enabled,
      reason: (reason || '').trim() || `Direct change submitted from Platform Settings for flag "${key}"`,
      proposedBy: adminId,
      req,
    });
    return res.status(202).json({
      message: `Change to feature flag "${key}" proposed and awaiting approval.`,
      code: 'change_proposed',
      change_request_id: request.id,
      request,
    });
  } catch (err) {
    if (Number.isInteger(err.statusCode)) {
      return res.status(err.statusCode).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    logger.error('updateFeatureFlag error', { err });
    res.status(500).json({ error: 'Failed to propose feature flag change.' });
  }
};

exports.rollbackFeatureFlag = async (req, res) => {
  if (RAIL_CONTROLLED_FLAGS.has(String(req.params?.key || '').toLowerCase())) {
    return res.status(409).json({ error: 'This flag is controlled by the OxSteed Credit rail. Use the rail controls.', code: 'flag_rail_controlled' });
  }
  // ADM-034/ADM-128: rollback used to flip the flag immediately with only the
  // manage_settings grant, bypassing maker-checker. It now proposes a change
  // request restoring the previous audited state; a different admin must
  // approve it (approve_settings + separation of duties). Returns 202.
  try {
    const { key } = req.params;
    const adminId = req.user.id;
    const { rows: currentRows } = await db.query(
      'SELECT is_enabled FROM feature_flags WHERE key = $1',
      [key],
    );
    if (!currentRows.length) {
      return res.status(404).json({ error: `Feature flag "${key}" not found.` });
    }
    const { rows: history } = await db.query(
      `SELECT before_state
         FROM admin_audit_log
        WHERE target_type = 'feature_flag'
          AND target_key = $1
          AND action IN ('feature_flag_updated', 'feature_flag_rollback')
          AND before_state IS NOT NULL
          AND before_state->>'is_enabled' IS NOT NULL
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [key],
    );
    const previousValue = history[0]?.before_state?.is_enabled;
    const previousEnabled = parseStrictBoolean(previousValue);
    if (previousEnabled === null) {
      return res.status(409).json({ error: 'No audited previous flag state is available for rollback.', code: 'rollback_unavailable' });
    }
    const { createChangeRequest } = require('./settingsChangeController');
    const request = await createChangeRequest({
      kind: 'flag',
      key,
      proposedValue: previousEnabled,
      reason: (req.body?.reason || '').trim() || `Rollback to previous audited state for flag "${key}"`,
      proposedBy: adminId,
      req,
    });
    return res.status(202).json({
      message: `Rollback of feature flag "${key}" proposed and awaiting approval.`,
      code: 'change_proposed',
      change_request_id: request.id,
      request,
    });
  } catch (err) {
    if (Number.isInteger(err.statusCode)) {
      return res.status(err.statusCode).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    logger.error('rollbackFeatureFlag error', { err });
    return res.status(500).json({ error: 'Failed to propose feature flag rollback.' });
  }
};

// AUDIT LOG
exports.getAuditLog = async (req, res) => {
  try {
    if (!(await tableExists('admin_audit_log'))) {
      return res.status(503).json({ error: 'Audit log is temporarily unavailable.', code: 'admin_audit_unavailable' });
    }
    const pageNumber = Math.min(1000000, Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1));
    const limitNumber = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '50'), 10) || 50));
    const { admin_id, action, target_type, target_id } = req.query;
    const offset = (pageNumber - 1) * limitNumber;
    const params = []; let paramIdx = 1; const conditions = [];
    if (admin_id) { conditions.push(`a.admin_id = $${paramIdx++}`); params.push(admin_id); }
    if (action) { conditions.push(`a.action ILIKE $${paramIdx++}`); params.push(`%${action}%`); }
    if (target_type) { conditions.push(`a.target_type = $${paramIdx++}`); params.push(target_type); }
    // ADM-110: 360-degree views filter server-side by the subject id instead of
    // fetching a global list and filtering in the browser.
    // Bigint targets (affiliate payouts) live in target_bigint, not
    // target_id: a numeric filter must match target_bigint, or payout
    // rows are missed (their target_id is NULL by construction). Every
    // other value keeps the legacy target_id filter verbatim.
    if (target_id) {
      const rawTarget = String(target_id);
      if (/^-?\d+$/.test(rawTarget)) { conditions.push(`a.target_bigint = $${paramIdx++}`); params.push(rawTarget); }
      else { conditions.push(`a.target_id = $${paramIdx++}`); params.push(rawTarget); }
    }
    const wc = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await db.query(`SELECT a.*, u.first_name || ' ' || u.last_name AS admin_name, ${contactRead.projectJoined(ADMIN_EMAIL_CONTACT)} FROM admin_audit_log a LEFT JOIN users u ON a.admin_id = u.id ${wc} ORDER BY a.created_at DESC LIMIT $${paramIdx++} OFFSET $${paramIdx++}`, [...params, limitNumber, offset]);
    res.json({ log: readJoined(rows, ADMIN_EMAIL_CONTACT), page: pageNumber, limit: limitNumber });
  } catch (err) { logger.error('getAuditLog error', { err }); res.status(500).json({ error: 'Failed to fetch audit log.' }); }
};

// DATA EXPORT
exports.exportData = async (req, res) => {
  try {
    // Exports contain controlled operational data and must never be cached by
    // a browser, proxy, or shared workstation. The route is also protected by
    // the dedicated sensitive-operation limiter in server/routes/admin.js.
    res.set('Cache-Control', 'private, no-store');
    res.set('Pragma', 'no-cache');
    res.set('X-Content-Type-Options', 'nosniff');
    const { type } = req.params;
    const exportLimit = 10000;
    // ADM-143: the users export honors the list filters (search, role,
    // status, location) instead of always dumping the newest 10k users.
    // The client already forwards the active filters as query params.
    const buildUsersExport = async () => {
      const conditions = [`u.role NOT IN ('admin','super_admin')`, ...(contactRead.encrypted ? ['u.is_internal_contact_domain IS FALSE', `u.id::text <> '${AI_BOOKING_PLACEHOLDER_USER_ID}'`] : [])];
      const params = [];
      let i = 1;
      const { search, role, status, location, plan, verified, sort = 'created_at', order = 'desc' } = req.query;
      const joins = [];
      let sortSql = 'u.created_at DESC';
      if (search) {
        if (contactRead.encrypted) {
          const p = `$${i++}`; params.push(likeContains(search));
          const exact = contactRead.exactSearch(String(search), { alias: 'u', param: i });
          conditions.push(`(${[`u.first_name ILIKE ${p} ESCAPE '\\'`, `u.last_name ILIKE ${p} ESCAPE '\\'`, `u.id::text ILIKE ${p} ESCAPE '\\'`, ...exact.clauses].join(' OR ')})`);
          params.push(...exact.params); i += exact.params.length;
        } else {
          conditions.push(`(u.first_name ILIKE $${i} OR u.last_name ILIKE $${i} OR u.email ILIKE $${i} OR u.phone ILIKE $${i})`);
          params.push(`%${search}%`); i++;
        }
      }
      if (role) { conditions.push(`u.role = $${i++}`); params.push(role); }
      if (status === 'active') conditions.push(`u.is_active = true`);
      if (contactRead.encrypted) {
        const [hasSubs, hasHP, hasDeletionCols] = await Promise.all([tableExists('subscriptions'), tableExists('helper_profiles'), columnExists('users', 'deletion_scheduled_at')]);
        const hasPlanTable = hasSubs && await tableExists('plans');
        const notScheduled = hasDeletionCols ? ' AND u.deletion_scheduled_at IS NULL' : '';
        if (status === 'banned') conditions.push(`u.is_active = false AND COALESCE(u.is_suspended, FALSE) = FALSE AND u.deleted_at IS NULL${notScheduled}`);
        else if (status === 'suspended_until') conditions.push(`COALESCE(u.is_suspended, FALSE) = TRUE AND u.suspended_until IS NOT NULL AND u.deleted_at IS NULL`);
        else if (status === 'suspended') conditions.push(`COALESCE(u.is_suspended, FALSE) = TRUE AND u.suspended_until IS NULL AND u.deleted_at IS NULL`);
        else if (status === 'scheduled_deletion') conditions.push(hasDeletionCols ? 'u.deletion_scheduled_at IS NOT NULL AND u.deleted_at IS NULL' : 'FALSE');
        else if (status === 'soft_deleted') conditions.push('u.deleted_at IS NOT NULL');
        if (plan && hasPlanTable) {
          joins.push("LEFT JOIN subscriptions s ON s.user_id = u.id AND s.status = 'active'", 'LEFT JOIN plans p ON p.id = s.plan_id');
          conditions.push(`p.slug = $${i++}`); params.push(plan);
        }
        if (hasHP && (verified === 'true' || verified === 'false' || sort === 'avg_rating')) {
          joins.push('LEFT JOIN helper_profiles hp ON hp.user_id = u.id');
          if (verified === 'true') conditions.push('(hp.is_identity_verified = TRUE OR hp.is_background_checked = TRUE)');
          else if (verified === 'false') conditions.push('(hp.is_identity_verified IS NOT TRUE AND hp.is_background_checked IS NOT TRUE)');
        }
        const allowed = ['created_at', 'first_name', 'last_login_at'];
        const safeSort = sort === 'avg_rating' && hasHP ? 'hp.avg_rating' : sort === 'email' ? 'u.first_name' : allowed.includes(sort) ? `u.${sort}` : 'u.created_at';
        const safeOrder = order === 'asc' ? 'ASC' : 'DESC';
        sortSql = `${safeSort} ${safeOrder} NULLS LAST${safeSort === 'u.first_name' ? `, u.last_name ${safeOrder} NULLS LAST` : ''}, u.id ASC`;
      } else if (status === 'banned') conditions.push(`u.is_active = false`);
      if (location) {
        if (contactRead.encrypted) {
          conditions.push(`(u.city ILIKE $${i} ESCAPE '\\' OR u.state ILIKE $${i} ESCAPE '\\' OR u.zip_code ILIKE $${i} ESCAPE '\\')`);
          params.push(likeContains(location)); i++;
        } else {
          conditions.push(`(u.city ILIKE $${i} OR u.state ILIKE $${i} OR u.zip_code ILIKE $${i})`);
          params.push(`%${location}%`); i++;
        }
      }
      return {
        sql: `SELECT u.id, u.first_name, u.last_name, ${contactRead.encrypted ? contactRead.projectJoined(DIRECT_USER_EMAIL_CONTACT) : 'u.email'}, u.role, u.is_active, u.created_at FROM users u${joins.length ? ' ' + joins.join(' ') : ''} WHERE ${conditions.join(' AND ')} ORDER BY ${sortSql} LIMIT ${exportLimit}`,
        params,
      };
    };
    const usersExport = !contactRead.encrypted || type === 'users' ? await buildUsersExport() : null;
    const queries = {
      users: usersExport,
      jobs: await tableExists('jobs') ? { sql: `SELECT j.id, j.title, j.status, j.created_at FROM jobs j ORDER BY j.created_at DESC LIMIT ${exportLimit}`, params: [] } : null,
      revenue: await tableExists('platform_ledger') ? { sql: `SELECT source_type, amount_cents, created_at FROM platform_ledger ORDER BY created_at DESC LIMIT ${exportLimit}`, params: [] } : null,
      bids: await tableExists('bids') ? { sql: 'SELECT b.id, b.job_id, b.helper_id, b.amount, b.status, b.created_at FROM bids b ORDER BY b.created_at DESC LIMIT 10000', params: [] } : null,
      reviews: await tableExists('reviews') ? { sql: 'SELECT r.id, r.reviewer_id, r.reviewee_id, r.rating, r.comment, r.is_public, r.created_at FROM reviews r ORDER BY r.created_at DESC LIMIT 10000', params: [] } : null,
      businesses: await tableExists('businesses') ? { sql: `SELECT b.id, b.user_id, b.business_name, b.business_type, b.is_active, b.created_at FROM businesses b ORDER BY b.created_at DESC LIMIT ${exportLimit}`, params: [] } : null,
      disputes: await tableExists('disputes') ? { sql: `SELECT d.id, d.job_id, d.opened_by, d.status, d.reason, d.resolution, d.created_at FROM disputes d ORDER BY d.created_at DESC LIMIT ${exportLimit}`, params: [] } : null,
      support_tickets: await tableExists('support_conversations') ? { sql: `SELECT t.id, t.customer_id AS user_id, t.subject, t.status, t.priority, t.created_at FROM support_conversations t ORDER BY t.created_at DESC LIMIT ${exportLimit}`, params: [] } : null,
    };
    if (!queries[type]) return res.status(400).json({ error: 'Invalid or unavailable export type.' });
    const { rows: rawRows } = await db.query(queries[type].sql, queries[type].params);
    const rows = contactRead.encrypted && type === 'users' ? readJoined(rawRows, DIRECT_USER_EMAIL_CONTACT).map(r => ({ id:r.id, first_name:r.first_name, last_name:r.last_name, email:r.email, role:r.role, is_active:r.is_active, created_at:r.created_at })) : rawRows;
    if (!rows.length) return res.json({ data: [], csv: '' });
    // F-15: shared hardened helper; null stays an empty unquoted cell.
    const csvCell = (val) => (val === null || val === undefined ? '' : require('../utils/csv').csvQuotedCell(val));
    const headers = Object.keys(rows[0]).map(csvCell).join(',');
    const csvRows = rows.map(row => Object.values(row).map(csvCell).join(','));
    await logAdminAction({
      adminId: req.user.id,
      action: 'data_exported',
      targetType: 'export',
      targetKey: type,
      description: `Exported ${type} data (up to ${exportLimit} rows)`,
      req,
    });
    const csv = [headers, ...csvRows].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="oxsteed_${type}_${new Date().toISOString().split('T')[0]}.csv"`);
    res.send(csv);
  } catch (err) { logger.error('exportData error', { err }); res.status(500).json({ error: 'Export failed.' }); }
};

// DELETE USER ACCOUNT — admin soft-delete with 30-day recovery window (super_admin only)
//
// Admin deletion is a SOFT delete. The account is:
//   1. Immediately locked (is_active=false, tokens revoked, sockets disconnected)
//   2. Marked with deletion_scheduled_at = NOW() + 30 days
//   3. Data is NOT removed until the background job processes it after 30 days
//   4. Admin can RESTORE the account within 30 days (see restoreUser below)
//
// Pre-deletion guards:
//   - Active jobs (published through in_progress per job_status enum): block with 409
//   - Pending payments owed by/to user: block with 409
//   - Business team members: warn in response but don't block (admin decision)
//
// Why not hard-delete immediately?
//   - Counterparty protection: helpers mid-job don't lose their job record
//   - Financial safety: Stripe PaymentIntents aren't orphaned
//   - Admin error recovery: 30 days to reverse a mistake
//   - Audit trail: full history survives the grace window
exports.deleteUser = async (req, res) => {
  const crypto = require('crypto');
  try {
    const { userId } = req.params;
    if (!isUuidParam(userId)) {
      return res.status(400).json({
        error: 'Invalid user id.',
        detail: 'The user id in the URL must be a valid UUID.',
      });
    }
    const { reason, force = false } = req.body;
    const adminId = req.user.id;

    // Probe migration-165 columns at runtime — they may not be on the live DB yet
    const [
      hasDeletionScheduled,
      hasDeletionType,
      hasDeletionReason,
      hasDeletionAdminId,
      hasWasBanned,
      hasOriginalEmailHash,
      hasIsBanned,
    ] = await Promise.all([
      columnExists('users', 'deletion_scheduled_at'),
      columnExists('users', 'deletion_type'),
      columnExists('users', 'deletion_reason'),
      columnExists('users', 'deletion_admin_id'),
      columnExists('users', 'was_banned_at_deletion'),
      columnExists('users', 'original_email_hash'),
      columnExists('users', 'is_banned'),
    ]);
    const hasMig165 = hasDeletionScheduled && hasDeletionType;

    // Build SELECT dynamically based on available columns
    const selectCols = ['id', 'first_name', 'last_name', contactRead.project(['email']), 'role', 'deleted_at'];
    if (hasIsBanned) selectCols.push('is_banned');
    if (hasDeletionScheduled) selectCols.push('deletion_scheduled_at');

    const { rows: userRows } = await db.query(
      `SELECT ${selectCols.join(', ')} FROM users WHERE ${userIdEq('id')}`,
      [String(userId)],
    );
    if (!userRows.length) return res.status(404).json({ error: 'User not found.' });
    let user = userRows[0];

    if (['admin', 'super_admin'].includes(user.role)) {
      return res.status(403).json({ error: 'Cannot delete admin accounts.' });
    }

    if (user.deleted_at) {
      return res.status(409).json({ error: 'This account has already been permanently deleted.' });
    }

    if (hasMig165 && user.deletion_scheduled_at) {
      return res.status(409).json({
        error: 'This account is already scheduled for deletion.',
        deletion_scheduled_at: user.deletion_scheduled_at,
      });
    }

    user = contactRead.hydrate(user, ['email']);

    // ── Pre-deletion guards ────────────────────────────────────────────────

    const financialBlockers = await require('../services/accountDeletionGuard').findFinancialBlockers(userId, db);
    if (financialBlockers.some(require('../services/deliveryCustodyDeletionGuard').isCustodyBlocker)) return res.status(409).json({
      error: 'Active delivery or parcel custody must be resolved before deletion.', code:'account_active_custody', blockers:financialBlockers, canForce:false,
    });
    if (financialBlockers.length) return res.status(409).json({
      error: 'Stored value or pending money must be resolved before deletion.',
      code: 'account_financial_review', blockers: financialBlockers, canForce: false,
    });

    // Check active jobs (correct column names: client_id / assigned_helper_id)
    const jobsExist = await tableExists('jobs');
    if (jobsExist) {
      const { rows: activeJobs } = await db.query(
        `SELECT id, title, status FROM jobs
         WHERE (${userIdEq('client_id')} OR ${userIdEq('assigned_helper_id')})
           AND status IN ${ACTIVE_JOB_STATUS_SQL_IN}`,
        [String(userId)]
      );
      if (activeJobs.length > 0 && !force) {
        return res.status(409).json({
          error: 'Cannot delete this account while the user has active or in-progress jobs. Resolve or reassign all jobs first, or use force=true to override.',
          activeJobs: activeJobs.map(j => ({ id: j.id, title: j.title, status: j.status })),
          canForce: true,
        });
      }
    }

    // Check pending payments
    const paymentsExist = await tableExists('payments');
    if (paymentsExist) {
      const { rows: pendingPayments } = await db.query(
        `SELECT id FROM payments
         WHERE (${userIdEq('payer_id')} OR ${userIdEq('payee_id')})
           AND status IN ('pending', 'authorized', 'processing', 'captured')
         LIMIT 10`,
        [String(userId)]
      );
      if (pendingPayments.length > 0 && !force) {
        return res.status(409).json({
          error: 'Cannot delete this account while the user has pending payments or uncollected earnings. Use force=true to override.',
          pendingPaymentCount: pendingPayments.length,
          canForce: true,
        });
      }
    }

    // Warn about business team members (non-blocking — admin decides)
    const { rows: teamMembers } = await db.query(
      `SELECT COUNT(*) AS count FROM businesses b
       JOIN business_members bm ON bm.business_id = b.id
       WHERE ${userIdEq('b.user_id')}`,
      [String(userId)]
    ).catch(() => ({ rows: [{ count: 0 }] }));
    const memberCount = parseInt(teamMembers[0]?.count || 0);

    // Dec 1 audit batch (A13, D-1129): force-overriding the job/payment
    // blocks is a destructive, unreviewable act, so it requires fresh
    // step-up. Checked here, after every guard: the step-up event is
    // single-use, so it is only consumed when the delete will proceed
    // (financial blockers above already refused without touching it).
    if (force) {
      const freshAuth = await latestFreshAuthEvent(adminId, 'super_admin_delete_force');
      if (!freshAuth) {
        return res.status(401).json({
          error: `Fresh authentication required. Complete TOTP step-up within the last ${FRESH_AUTH_TTL_MINUTES} minutes.`,
          code: 'fresh_auth_required',
        });
      }
    }

    // ── Lock the account immediately ──────────────────────────────────────

    try {
      await tokenRevocationService.revokeAllUserTokens(userId);
    } catch (err) {
      if (err?.code === 'token_revocation_unavailable') {
        return res.status(503).json({
          error: 'Account deletion is temporarily unavailable. Please retry.',
          code: 'token_revocation_unavailable',
          retryable: true,
        });
      }
      throw err;
    }
    try {
      await db.query(
        `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')}`,
        [String(userId)],
      );
    } catch { /* non-fatal */ }
    try { socketService.disconnectUserSockets(userId); } catch { /* non-fatal */ }

    const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    // Dec 1 audit batch (A13, D-1129): the lock and the audit row write in
    // one transaction. The old code swallowed audit failures, so a delete
    // could land with no record of who ordered it; now an audit failure
    // rolls the delete back.
    await withTransaction(db, async (client) => {
      if (contactRead.encrypted) {
        // Bind the recovery hash to the exact contact at the deletion lock,
        // not a stale address from the preliminary authorization read.
        const { rows } = await client.query(`SELECT id, ${contactRead.project(['email'])}, role, deleted_at, deletion_scheduled_at
          FROM users WHERE ${userIdEq('id')} FOR UPDATE`, [String(userId)]);
        if (!rows[0] || rows[0].deleted_at || rows[0].deletion_scheduled_at || ['admin', 'super_admin'].includes(rows[0].role)) {
          throw new AppError('User deletion state changed', 409, 'user_deletion_state_changed');
        }
        user = { ...user, ...contactRead.hydrate(rows[0], ['email']) };
      }
      if (hasMig165) {
        // Full soft-delete with 30-day scheduling (migration 165 columns present)
        const originalEmailHash = crypto
          .createHash('sha256')
          .update(user.email.toLowerCase().trim())
          .digest('hex');

        // Build SET clause for only columns that exist
        const sets = [
          'is_active = FALSE',
          'deleted_at = NOW()',
          'updated_at = NOW()',
        ];
        const params = [String(userId)];
        let pi = 2;

        if (hasDeletionScheduled) { sets.push(`deletion_scheduled_at = $${pi++}`); params.push(thirtyDaysFromNow); }
        if (hasDeletionType)      { sets.push(`deletion_type = $${pi++}`); params.push('admin'); }
        if (hasDeletionReason)    { sets.push(`deletion_reason = $${pi++}`); params.push(reason || null); }
        if (hasDeletionAdminId)   { sets.push(`deletion_admin_id = $${pi++}`); params.push(adminId); }
        if (hasWasBanned)         { sets.push(`was_banned_at_deletion = $${pi++}`); params.push(user.is_banned || false); }
        if (hasOriginalEmailHash) { sets.push(`original_email_hash = $${pi++}`); params.push(originalEmailHash); }

        await client.query(`UPDATE users SET ${sets.join(', ')} WHERE ${userIdEq('id')}`, params);
      } else {
        // Fallback: migration 165 not yet applied — use only pre-existing columns
        // Still locks the account and marks deleted_at; no 30-day scheduling yet
        logger.warn('deleteUser: migration 165 columns not present — using legacy soft-delete fallback', { userId });
        await client.query(
          `UPDATE users SET is_active = FALSE, deleted_at = NOW(), updated_at = NOW() WHERE ${userIdEq('id')}`,
          [String(userId)]
        );
      }

      await logAdminAction({
        client,
        adminId,
        action: 'user_deletion_scheduled',
        targetType: 'user',
        targetId: userId,
        description: `Scheduled deletion of ${user.email}${reason ? `: ${reason}` : ''}${hasMig165 ? `. Hard delete scheduled for ${thirtyDaysFromNow.toISOString()}` : ' (migration 165 pending — 30-day window not yet active)'}.`,
        before: { email: user.email, role: user.role, name: `${user.first_name} ${user.last_name}` },
        after: { deleted_at: new Date().toISOString(), ...(hasMig165 ? { deletion_scheduled_at: thirtyDaysFromNow.toISOString() } : {}) },
        req,
      });
    }, 'admin_delete_user');

    const graceEndIso = hasMig165 ? thirtyDaysFromNow.toISOString() : null;
    await notifyUserAccountEvent(userId, {
      type: 'account_deletion_scheduled',
      data: {
        deletionNotice: 'account_deletion_scheduled',
        hasMigration165: Boolean(hasMig165),
        graceEndIso: graceEndIso || null,
        reason: reason || null,
      },
    });

    res.json({
      message: hasMig165
        ? `Account for ${user.email} has been locked and scheduled for permanent deletion in 30 days.`
        : `Account for ${user.email} has been locked and marked for deletion.`,
      ...(hasMig165 ? {
        deletion_scheduled_at: thirtyDaysFromNow.toISOString(),
        can_restore_until: thirtyDaysFromNow.toISOString(),
      } : {}),
      warnings: [
        ...(memberCount > 0 ? [`This user has ${memberCount} business team member(s). Their memberships will be cascade-deleted when the account is permanently removed.`] : []),
        ...(!hasMig165 ? ['Migration 165 is not yet applied. The 30-day recovery window will become active after the next deployment.'] : []),
      ],
    });
  } catch (err) {
    if(err.code==='23514'&&err.constraint==='delivery_subject_active_custody')return res.status(409).json({error:'Active delivery or parcel custody must be resolved before deletion.',code:'account_active_custody',canForce:false});
    logger.error('deleteUser error', { err, message: err.message, code: err.code, detail: err.detail, hint: err.hint, where: err.where });

    // Map known PostgreSQL / application errors to specific messages
    const pgCode = err.code;
    let userMessage = 'Failed to delete user.';
    let detail = null;

    if (pgCode === '22P02') {
      const msg = err.message || '';
      if (/enum/i.test(msg) && /job_status/i.test(msg)) {
        userMessage = 'Account deletion check failed due to a job status mismatch.';
        detail =
          'The database job_status enum does not match the status values used in the guard query. '
          + 'Report this error (and the log line) so the active-status list can be aligned with your schema.';
      } else {
        userMessage = 'Invalid data type in the request or database.';
        detail =
          'PostgreSQL could not compare the user id to a column (often jobs/payments use BIGINT while users.id is UUID), '
          + 'or an enum/cast failed. Check server logs for message and position. '
          + 'Verify the URL user id matches your users.id type.';
      }
    } else if (pgCode === '23503') {
      userMessage = 'Cannot delete this account because it is still referenced by another record.';
      detail = 'A foreign-key constraint blocked the deletion. Check for pending payments, escrow holds, or other linked records.';
    } else if (pgCode === '23505') {
      userMessage = 'A conflict occurred while updating the account status.';
      detail = 'Concurrent modification detected. Reload the page and try again.';
    } else if (pgCode === '42703') {
      userMessage = 'Database schema mismatch: a required column does not exist.';
      detail = `Column: ${err.message}. A migration has not been applied. Redeploy and retry.`;
    } else if (pgCode === '42P01') {
      userMessage = 'A required database table does not exist.';
      detail = `Table: ${err.message}. A migration has not been applied. Redeploy and retry.`;
    } else if (err.message?.includes('connect ECONNREFUSED') || err.message?.includes('connection')) {
      userMessage = 'Database connection failed.';
      detail = 'The server could not reach the database. Check the DATABASE_URL and database server status.';
    } else if (err.message) {
      detail = err.message;
    }

    res.status(500).json({ error: userMessage, detail, code: pgCode || null });
  }
};

// RESTORE USER ACCOUNT — cancel pending admin deletion / reinstate (super_admin only)
// Clears soft-delete + migration-165 schedule when the account is locked for admin deletion
// (deleted_at and/or deletion_scheduled_at). 30-day window enforced only when a schedule exists.
exports.restoreUser = async (req, res) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;
    const adminId = req.user.id;

    const hasMig165 = await columnExists('users', 'deletion_scheduled_at');

    if (!hasMig165) {
      return res.status(409).json({
        error: 'The restore feature requires migration 165 to be applied. The database has not been updated yet.',
      });
    }

    const hasFinalized = await columnExists('users', 'deletion_finalized_at');
    const finalizedSelect = hasFinalized ? ', deletion_finalized_at' : '';

    const { rows: userRows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.encrypted ? '' : 'email, '}role,
              deletion_scheduled_at, deleted_at, deletion_type${finalizedSelect}
       FROM users WHERE id::text = $1`,
      [String(userId)]
    );
    if (!userRows.length) return res.status(404).json({ error: 'User not found.' });
    const user = userRows[0];

    // Ledger-safe deletion is terminal: a finalized account was anonymized
    // when its 30-day schedule matured, and reinstating it would reactivate
    // a scrubbed identity. Refuse before any other restore logic.
    if (hasFinalized && user.deletion_finalized_at) {
      return res.status(409).json({
        error: 'This account has already been permanently deleted and cannot be restored.',
      });
    }

    if (user.deletion_type === 'self') {
      return res.status(409).json({
        error: 'This account was self-deleted by the user. Admin restoration is not permitted for self-deletes. If you believe this account should be reopened, contact the legal team.',
      });
    }

    const hasPendingSchedule = Boolean(user.deletion_scheduled_at);
    const lockedForDeletion = Boolean(user.deleted_at || hasPendingSchedule);

    if (!lockedForDeletion) {
      return res.status(409).json({ error: 'This account is not currently scheduled for deletion.' });
    }

    if (hasPendingSchedule) {
      const now = new Date();
      const scheduledFor = new Date(user.deletion_scheduled_at);
      if (now >= scheduledFor) {
        return res.status(409).json({
          error: 'The 30-day recovery window has expired. This account has been permanently deleted and cannot be restored.',
        });
      }
    }

    // Email-audit batch A2 (D-1001): restoring an admin or super-admin
    // account is a two-person action. The maker presents fresh step-up
    // (checked inline here because this route also restores non-admin
    // accounts directly, with no step-up); the restore executes only when
    // a second super-admin approves the request.
    if (['admin', 'super_admin'].includes(user.role)) {
      const freshAuth = await latestFreshAuthEvent(adminId, 'admin_account_request');
      if (!freshAuth) {
        return res.status(401).json({
          error: `Fresh authentication required. Complete TOTP step-up within the last ${FRESH_AUTH_TTL_MINUTES} minutes.`,
          code: 'fresh_auth_required',
        });
      }
      const request = await adminAccountRequestService.createRequest({
        actionType: 'restore_admin_account',
        payload: { user_id: userId, reason: reason || null },
        requestedBy: adminId,
        req,
      });
      return res.status(202).json({ request, message: 'Admin account restore request filed. A second super-admin must approve it before the account is restored.' });
    }

    const restored = await reinstateAfterPendingAdminDeletion(userId);
    const restoredEmail = contactRead.encrypted ? restored.email : user.email;

    try {
      await logAdminAction({
        adminId,
        action: 'user_restoration',
        targetType: 'user',
        targetId: userId,
        description: `Restored account for ${restoredEmail}${reason ? `. Reason: ${reason}` : ''}`,
        before: { deleted_at: user.deleted_at, deletion_scheduled_at: user.deletion_scheduled_at },
        after: { deleted_at: null, is_active: true },
        req,
      });
    } catch { /* non-fatal */ }

    await notifyUserAccountEvent(userId, {
      type: 'account_restored',
      action_url: '/login',
    });

    res.json({
      message: `Account for ${restoredEmail} has been restored. The user may log in again.`,
    });
  } catch (err) {
    logger.error('restoreUser error', { err });
    if (err.code === 'user_contact_restore_unavailable') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'admin_account_request_duplicate') {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    const pgCode = err.code;
    let userMessage = 'Failed to restore user account.';
    let detail = null;
    if (pgCode === '42703') {
      userMessage = 'Database schema mismatch: a required column does not exist.';
      detail = 'Migration 165 has not been applied. Redeploy and retry.';
    } else if (pgCode === '23505') {
      userMessage = 'A conflict occurred while restoring the account.';
      detail = 'Concurrent modification detected. Reload the page and try again.';
    } else if (err.message) {
      detail = err.message;
    }
    res.status(500).json({ error: userMessage, detail, code: pgCode || null });
  }
};

/**
 * POST /admin/users/:userId/cancel-pending-deletion
 * Super-admin: same reinstatement as restore when a future deletion_scheduled_at exists.
 */
exports.cancelPendingDeletion = async (req, res) => {
  try {
    const { userId } = req.params;
    const adminId = req.user.id;
    const { rows } = await db.query(
      `SELECT id, ${contactRead.encrypted ? '' : 'email, '}first_name, role, deletion_scheduled_at, deletion_type
       FROM users WHERE id::text = $1`,
      [String(userId)],
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });
    if (['admin', 'super_admin'].includes(rows[0].role)) {
      return res.status(403).json({ error: 'Cannot modify admin accounts.' });
    }
    if (!rows[0].deletion_scheduled_at) {
      return res.status(409).json({ error: 'This account has no pending scheduled deletion.' });
    }
    if (rows[0].deletion_type === 'self') {
      return res.status(409).json({
        error: 'Cannot cancel a self-service deletion from this endpoint.',
      });
    }
    const restored = await reinstateAfterPendingAdminDeletion(userId);
    const restoredEmail = contactRead.encrypted ? restored.email : rows[0].email;
    try {
      await logAdminAction({
        adminId,
        action: 'user_pending_deletion_cancelled',
        targetType: 'user',
        targetId: userId,
        description: `Cancelled scheduled deletion for ${restoredEmail}`,
        before: { deletion_scheduled_at: rows[0].deletion_scheduled_at },
        after: { deletion_scheduled_at: null, deleted_at: null },
        req,
      });
    } catch { /* non-fatal */ }

    await notifyUserAccountEvent(userId, {
      type: 'account_restored',
      action_url: '/login',
    });

    res.json({ message: `Pending deletion cleared for ${restoredEmail}.` });
  } catch (err) {
    logger.error('cancelPendingDeletion error', { err });
    if (err.code === 'user_contact_restore_unavailable') return res.status(409).json({ error: err.message, code: err.code });
    res.status(500).json({ error: 'Failed to cancel pending deletion.' });
  }
};

// ─── Admin Account Management (super_admin only) ───────────────

// GET /admin/super/admin-accounts
exports.getAdminAccounts = async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT
        u.id, u.first_name, u.last_name, ${contactRead.projectJoined(DIRECT_USER_EMAIL_CONTACT)}, u.role,
        u.is_active, u.created_at, u.last_login_at,
        (SELECT COUNT(*) FROM admin_audit_log WHERE admin_id = u.id) AS action_count,
        (SELECT MAX(created_at) FROM admin_audit_log WHERE admin_id = u.id) AS last_action_at
      FROM users u
      WHERE u.role IN ('admin', 'super_admin')
      ORDER BY u.role DESC, u.created_at ASC
    `);
    res.json({ admins: readJoined(rows, DIRECT_USER_EMAIL_CONTACT) });
  } catch (err) {
    logger.error('getAdminAccounts error', { err });
    res.status(500).json({ error: 'Failed to fetch admin accounts.' });
  }
};

// GET /admin/super/internal-staff
exports.getInternalStaffAccounts = async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT
        u.id, u.first_name, u.last_name, ${contactRead.projectJoined(DIRECT_USER_EMAIL_CONTACT)}, u.role, u.logistics_role,
        u.is_active, u.created_at, u.last_login_at
      FROM users u
      WHERE u.role IN ('employee', 'admin', 'super_admin')
      ORDER BY
        CASE
          WHEN u.role = 'super_admin' THEN 0
          WHEN u.role = 'admin' THEN 1
          ELSE 2
        END,
        u.created_at ASC
    `);
    res.json({ accounts: readJoined(rows, DIRECT_USER_EMAIL_CONTACT) });
  } catch (err) {
    logger.error('getInternalStaffAccounts error', { err });
    res.status(500).json({ error: 'Failed to fetch internal staff accounts.' });
  }
};

// POST /admin/super/admin-accounts  - request creation of an admin account
// (email-audit batch A2, D-1001): creating an admin or super-admin account
// is a two-person action. This route files the request (the maker presents
// fresh step-up; requireFreshAuth('admin_account_request') on the route
// enforces it); the account is created only when a second, distinct
// super-admin approves the request. While only one active super-admin
// exists, the lone super-admin may approve their own request, audit-marked
// self-approved.
exports.requestAdminAccountCreate = async (req, res) => {
  try {
    const { email, first_name, last_name, role = 'admin', temporary_password } = req.body;
    if (!email || !first_name || !last_name || !temporary_password) {
      return res.status(400).json({ error: 'email, first_name, last_name, and temporary_password are required.' });
    }
    if (!['admin', 'super_admin'].includes(role)) {
      return res.status(400).json({ error: 'role must be admin or super_admin.' });
    }
    if (role === 'super_admin' && req.user.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only super_admin can create another super_admin.' });
    }
    if (temporary_password.length < 12) {
      return res.status(400).json({ error: 'Temporary password must be at least 12 characters.' });
    }
    const lookup = contactRead.emailLookup(email.toLowerCase());
    const existing = await db.query(`SELECT id FROM users WHERE ${lookup.where}`, lookup.params);
    if (existing.rows.length) return res.status(409).json({ error: 'Email already in use.' });
    // The temporary password is stored as a bcrypt hash in the request
    // payload, never plaintext; the maker communicates the plaintext to
    // the new admin out of band.
    const passwordHash = await adminAccountRequestService.hashTemporaryPassword(temporary_password);
    const request = await adminAccountRequestService.createRequest({
      actionType: 'create_admin_account',
      payload: {
        email: email.toLowerCase(),
        first_name: first_name.trim(),
        last_name: last_name.trim(),
        role,
        password_hash: passwordHash,
      },
      requestedBy: req.user.id,
      req,
    });
    res.status(202).json({ request, message: 'Admin account request filed. A second super-admin must approve it before the account is created.' });
  } catch (err) {
    if (err.code === 'admin_account_request_duplicate') {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    logger.error('requestAdminAccountCreate error', { err });
    res.status(500).json({ error: 'Failed to file admin account request.' });
  }
};

// POST /admin/super/admin-accounts/:id/enable  - request re-enabling a disabled admin
// The PUT /status toggle refuses to enable (see toggleAdminAccountStatus):
// enabling goes through the same two-person queue as creation.
exports.requestAdminAccountEnable = async (req, res) => {
  try {
    const { id } = req.params;
    const { rows } = await db.query(`SELECT id, role, is_active${contactRead.encrypted ? '' : ', email'} FROM users WHERE id = $1 AND role IN ('admin','super_admin')`, [id]);
    if (!rows.length) return res.status(404).json({ error: 'Admin account not found.' });
    if (rows[0].is_active) return res.status(409).json({ error: 'Admin account is already enabled.' });
    const request = await adminAccountRequestService.createRequest({
      actionType: 'enable_admin_account',
      payload: { user_id: id },
      requestedBy: req.user.id,
      req,
    });
    res.status(202).json({ request, message: 'Admin account enable request filed. A second super-admin must approve it before the account is enabled.' });
  } catch (err) {
    if (err.code === 'admin_account_request_duplicate') {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    logger.error('requestAdminAccountEnable error', { err });
    res.status(500).json({ error: 'Failed to file admin account enable request.' });
  }
};

// POST /admin/super/admin-accounts/:id/disable  - request disabling a super-admin
// Dec 1 audit batch (D-1113): disabling a super-admin is a two-person
// action. The PUT /status toggle refuses super-admin targets; the maker
// files a disable request here (fresh step-up on the route) and a second
// super-admin approves it. The last-active-super-admin lock is enforced
// again at execution time.
exports.requestAdminAccountDisable = async (req, res) => {
  try {
    const { id } = req.params;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length > 500) {
      return res.status(400).json({ error: 'Reason must be 500 characters or fewer.' });
    }
    const { rows } = await db.query(`SELECT id, role, is_active${contactRead.encrypted ? '' : ', email'} FROM users WHERE id = $1 AND role IN ('admin','super_admin')`, [id]);
    if (!rows.length) return res.status(404).json({ error: 'Admin account not found.' });
    if (rows[0].role !== 'super_admin') {
      return res.status(409).json({
        error: 'Only super-admin disables need a second approval. Disable a plain admin directly.',
        code: 'super_admin_disable_requires_request',
      });
    }
    if (!rows[0].is_active) return res.status(409).json({ error: 'Super-admin account is already disabled.' });
    const request = await adminAccountRequestService.createRequest({
      actionType: 'disable_super_admin',
      payload: { user_id: id, reason: reason || undefined },
      requestedBy: req.user.id,
      req,
    });
    res.status(202).json({ request, message: 'Super-admin disable request filed. A second super-admin must approve it before the account is disabled.' });
  } catch (err) {
    if (err.code === 'admin_account_request_duplicate') {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    logger.error('requestAdminAccountDisable error', { err });
    res.status(500).json({ error: 'Failed to file super-admin disable request.' });
  }
};

// GET /admin/super/admin-accounts/requests  - pending + recently decided requests
exports.listAdminAccountRequests = async (req, res) => {
  try {
    const { requests, active_super_admin_count } = await adminAccountRequestService.listRequests({
      limit: req.query.limit,
    });
    res.json({ requests, active_super_admin_count });
  } catch (err) {
    logger.error('listAdminAccountRequests error', { err });
    res.status(500).json({ error: 'Failed to fetch admin account requests.' });
  }
};

// POST /admin/super/admin-accounts/requests/:id/approve  - second super-admin approval
// requireFreshAuth('admin_account_approve') on the route enforces the
// approver's fresh step-up; the service executes the action in the same
// transaction that marks the request approved.
exports.sealAdminAccountBreakGlass = async (req, res) => {
  try {
    const seal = await adminAccountRequestService.sealBreakGlass({
      requestId: req.params.id,
      sealedBy: req.user.id,
      reason: req.body?.reason,
      req,
    });
    res.status(201).json({ seal, message: 'Break-glass seal recorded; a distinct super-admin must unlock.' });
  } catch (err) {
    if (err.code) {
      const status = err.status || 400;
      return res.status(status).json({ error: err.message, code: err.code });
    }
    logger.error('sealAdminAccountBreakGlass error', { err });
    res.status(500).json({ error: 'Failed to seal break-glass.' });
  }
};

exports.unlockAdminAccountBreakGlass = async (req, res) => {
  try {
    const seal = await adminAccountRequestService.unlockBreakGlass({
      requestId: req.params.id,
      unlockedBy: req.user.id,
      reason: req.body?.reason,
      req,
    });
    res.json({ seal, message: 'Break-glass unlocked; a different super-admin may approve.' });
  } catch (err) {
    if (err.code) {
      const status = err.status || 400;
      return res.status(status).json({ error: err.message, code: err.code });
    }
    logger.error('unlockAdminAccountBreakGlass error', { err });
    res.status(500).json({ error: 'Failed to unlock break-glass.' });
  }
};

exports.approveAdminAccountRequest = async (req, res) => {
  try {
    const request = await adminAccountRequestService.approveRequest({
      requestId: req.params.id,
      approverId: req.user.id,
      freshAuth: req.freshAuth,
      req,
    });
    res.json({ request, message: 'Admin account request approved and executed.' });
  } catch (err) {
    if (err.code) {
      const status = err.status || (err.code === 'admin_account_request_not_found' ? 404 : 400);
      return res.status(status).json({ error: err.message, code: err.code });
    }
    logger.error('approveAdminAccountRequest error', { err });
    res.status(500).json({ error: 'Failed to approve admin account request.' });
  }
};

// POST /admin/super/admin-accounts/requests/:id/reject
exports.rejectAdminAccountRequest = async (req, res) => {
  try {
    const request = await adminAccountRequestService.rejectRequest({
      requestId: req.params.id,
      approverId: req.user.id,
      reason: req.body?.reason,
      req,
    });
    res.json({ request, message: 'Admin account request rejected.' });
  } catch (err) {
    if (err.code) {
      const status = err.status || (err.code === 'admin_account_request_not_found' ? 404 : 400);
      return res.status(status).json({ error: err.message, code: err.code });
    }
    logger.error('rejectAdminAccountRequest error', { err });
    res.status(500).json({ error: 'Failed to reject admin account request.' });
  }
};

// POST /admin/super/admin-accounts/requests/:id/cancel  - the maker withdraws it
exports.cancelAdminAccountRequest = async (req, res) => {
  try {
    const request = await adminAccountRequestService.cancelRequest({
      requestId: req.params.id,
      requesterId: req.user.id,
      req,
    });
    res.json({ request, message: 'Admin account request cancelled.' });
  } catch (err) {
    if (err.code) {
      const status = err.status || (err.code === 'admin_account_request_not_found' ? 404 : 400);
      return res.status(status).json({ error: err.message, code: err.code });
    }
    logger.error('cancelAdminAccountRequest error', { err });
    res.status(500).json({ error: 'Failed to cancel admin account request.' });
  }
};

// PUT /admin/super/admin-accounts/:id/status  - enable or disable an admin
exports.toggleAdminAccountStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    // Cannot disable yourself
    if (id === req.user.id) return res.status(400).json({ error: 'You cannot disable your own account.' });
    const { rows } = await db.query(`SELECT id, role, is_active${contactRead.encrypted ? '' : ', email'} FROM users WHERE id = $1 AND role IN ('admin','super_admin')`, [id]);
    if (!rows.length) return res.status(404).json({ error: 'Admin account not found.' });
    // Only super_admin can disable another super_admin
    if (rows[0].role === 'super_admin' && req.user.role !== 'super_admin') {
      return res.status(403).json({ error: 'Cannot change status of a super_admin account.' });
    }
    // Email-audit batch A2 (D-1001): enabling an admin account is a
    // two-person action. This toggle only disables; enabling goes through
    // POST /super/admin-accounts/:id/enable, which files an approval
    // request.
    if (!rows[0].is_active) {
      return res.status(409).json({
        error: 'Enabling an admin account needs a second super-admin approval. File an enable request instead.',
        code: 'admin_account_enable_requires_approval',
      });
    }
    // Dec 1 audit batch (D-1113): disabling a super-admin is a two-person
    // action too. The direct toggle refuses; file a disable request
    // (POST /super/admin-accounts/:id/disable) and a second super-admin
    // approves it. Disabling a plain admin stays direct below.
    if (rows[0].role === 'super_admin') {
      return res.status(409).json({
        error: 'Disabling a super-admin needs a second super-admin approval. File a disable request instead.',
        code: 'super_admin_disable_requires_request',
      });
    }
    const newStatus = !rows[0].is_active;
    try {
      await withTransaction(db, async (client) => {
        // Dec 1 audit batch (D-1116): the disable side effects live in one
        // shared helper (CAS flip, grant/delegation revocation both
        // directions, token revocation, session invalidation, audit row).
        const { disableAdminAccountInTransaction } = require('../services/adminAccountLifecycle');
        return disableAdminAccountInTransaction(client, {
          userId: id,
          actorId: req.user.id,
          reason,
          req,
        });
      }, 'admin_account_disable');
    } catch (err) {
      if (err.code === 'admin_state_changed') {
        return res.status(409).json({ error: 'Admin status changed during update - concurrent modification detected.' });
      }
      throw err;
    }
    if (!newStatus) socketService.broadcastToUser(id, 'force_logout', { reason: 'account_disabled' });
    // Email-audit batch notifications addition (D-1028): disabling (or
    // enabling, if this path ever fires it) an admin account notifies every
    // other active super-admin, in-app + email. The actor is not notified
    // of their own action. Best-effort: delivery never fails the toggle.
    const { notifyOtherSuperAdmins } = require('../services/superAdminLifecycleNotifications');
    await notifyOtherSuperAdmins({
      event: newStatus ? 'admin_enabled' : 'admin_disabled',
      targetUserId: id,
      actorId: req.user.id,
    });
    res.json({ message: `Admin account ${newStatus ? 'enabled' : 'disabled'}.`, is_active: newStatus });
  } catch (err) {
    logger.error('toggleAdminAccountStatus error', { err });
    res.status(500).json({ error: 'Failed to update admin account status.' });
  }
};

// GET /admin/super/admin-activity/:adminId  - audit log filtered to one admin
exports.getAdminActivity = async (req, res) => {
  try {
    const { adminId } = req.params;
    const { page = 1, limit = 50 } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.min(parseInt(limit) || 50, 100);
    const { rows } = await db.query(`
      SELECT
        al.*,
        u.first_name || ' ' || u.last_name AS admin_name,
        ${contactRead.projectJoined(ADMIN_EMAIL_CONTACT)},
        u.role AS admin_role
      FROM admin_audit_log al
      JOIN users u ON al.admin_id = u.id
      WHERE al.admin_id = $1
      ORDER BY al.created_at DESC
      LIMIT $2 OFFSET $3
    `, [adminId, Math.min(parseInt(limit) || 50, 100), offset]);
    const { rows: countRows } = await db.query('SELECT COUNT(*) FROM admin_audit_log WHERE admin_id = $1', [adminId]);
    res.json({ log: readJoined(rows, ADMIN_EMAIL_CONTACT), total: parseInt(countRows[0].count), page: parseInt(page) });
  } catch (err) {
    logger.error('getAdminActivity error', { err });
    res.status(500).json({ error: 'Failed to fetch admin activity.' });
  }
};

// POST /admin/super/force-logout/:userId  - invalidate all sessions for any user
exports.forceLogout = async (req, res) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;
    const { rows } = await db.query(`SELECT id, ${contactRead.encrypted ? '' : 'email, '}role FROM users WHERE id = $1`, [userId]);
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    // Revoke JWTs before changing database state. A revocation-store outage
    // must fail closed rather than report a force logout while bearer tokens
    // remain valid.
    try {
      await tokenRevocationService.revokeAllUserTokens(String(userId));
    } catch (revokeErr) {
      logger.error('forceLogout: token revocation failed', { userId, error: revokeErr.message });
      return res.status(503).json({
        error: 'Force logout is temporarily unavailable. Please retry.',
        code: 'token_revocation_unavailable',
        retryable: true,
      });
    }

    await withTransaction(db, async (client) => {
      await client.query(
        `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')}`,
        [String(userId)],
      );
      // Passkeys are standalone login credentials and must be revoked too.
      await client.query(
        `UPDATE user_passkeys SET revoked_at = NOW() WHERE ${userIdEq('user_id')} AND revoked_at IS NULL`,
        [String(userId)],
      );
      await client.query(
        `UPDATE admin_passkeys SET revoked_at = NOW() WHERE ${userIdEq('user_id')} AND revoked_at IS NULL`,
        [String(userId)],
      );
      await logAdminAction({
        client,
        adminId: req.user.id,
        action: 'force_logout',
        targetType: 'user',
        targetId: userId,
        description: reason || 'Sessions invalidated by super admin',
        req,
      });
    }, 'admin_force_logout');

    // Session-scoped CSRF: force-logout terminates every session, so
    // it invalidates every CSRF key for the user (all session keys plus
    // the legacy key), unlike self-logout which invalidates only the
    // presented session's key. Never throws, for the same reason as the
    // logout path.
    try {
      await invalidateAllCsrfTokens(String(userId));
    } catch (csrfErr) {
      logger.warn('forceLogout: CSRF invalidation failed', { userId, error: csrfErr.message });
    }

    try {
      const { io } = require('../bootstrap/realtime');
      if (io) {
        // Disconnect all sockets for this user.
        const sockets = await io.fetchSockets();
        for (const socket of sockets) {
          if (String(socket.userId) === String(userId)) {
            socket.disconnect(true);
          }
        }
      }
    } catch (socketErr) {
      logger.warn('forceLogout: socket disconnect failed', { userId, error: socketErr.message });
    }
    res.json({ message: `All sessions for ${contactRead.encrypted ? rows[0].id : rows[0].email} have been invalidated.` });
  } catch (err) {
    logger.error('forceLogout error', { err });
    res.status(500).json({ error: 'Failed to force logout.' });
  }
};

// Review P3-14-F15: GET /admin/super/users/:userId/sessions - list another
// user's sessions so force-logout is no longer blind. Super-admin only and
// audited. Token material (refresh_token, access_token_hash) is never
// returned; ids are the numeric row ids, scoped to the target user.
exports.listUserSessions = async (req, res) => {
  try {
    const { userId } = req.params;
    const { rows: rawUsers } = await db.query(contactRead.encrypted ? `SELECT u.id, ${contactRead.projectJoined(DIRECT_USER_EMAIL_CONTACT)} FROM users u WHERE u.id = $1` : 'SELECT id, email FROM users WHERE id = $1', [userId]);
    const users = readJoined(rawUsers, DIRECT_USER_EMAIL_CONTACT);
    if (!users.length) return res.status(404).json({ error: 'User not found.' });
    const { rows: sessions } = sessionContextActivation.strictDisplay?await db.query(
      `SELECT s.id, s.created_at, s.expires_at, s.absolute_expires_at,
              COALESCE(s.last_used_at, s.created_at) AS last_used_at,
              ${sessionContextCrypto.strictProjection},
              s.is_valid, s.is_revoked, s.revoked_at
         FROM sessions s ${sessionContextCrypto.strictJoin}
        WHERE s.user_id = $1
        ORDER BY COALESCE(s.last_used_at, s.created_at) DESC NULLS LAST
        LIMIT 100`,
      [userId]
    ):await db.query(
      `SELECT id, created_at, expires_at, absolute_expires_at,
              COALESCE(last_used_at, created_at) AS last_used_at,
              ip_address, COALESCE(user_agent, device_info) AS user_agent,
              is_valid, is_revoked, revoked_at
         FROM sessions
        WHERE user_id = $1
        ORDER BY COALESCE(last_used_at, created_at) DESC NULLS LAST
        LIMIT 100`,
      [userId]
    );
    const visibleSessions=sessionContextCrypto.hydrateDisplays(sessions,userId);
    await logAdminAction({
      adminId: req.user.id,
      action: 'user_sessions_viewed',
      targetType: 'user',
      targetId: userId,
      description: `Viewed sessions for ${users[0].email}`,
      req,
    });
    res.json({ user: { id: users[0].id, email: users[0].email }, sessions:visibleSessions });
  } catch (err) {
    logger.error('listUserSessions error', { err });
    res.status(500).json({ error: 'Failed to list user sessions.' });
  }
};

// POST /admin/super/users/:userId/message  - send a direct message to any user
// Creates or re-uses a job-less conversation between the admin and the target user.
exports.sendAdminMessage = async (req, res) => {
  const socketService = require('../services/socketService');
  try {
    let { userId } = req.params;
    const staged=primaryMessageEncryption.STAGE_PRIMARY_MESSAGES;
    const {pinAdminMessageGrant,stagedDenied,sameId,exactAdminMessageAudit}=require('../services/adminMessageStageAuthority');
    if (staged && typeof userId==='string') userId=userId.toLowerCase();
    if (staged && (req.impersonatedBy || require('../middleware/rejectImpersonated').isImpersonatedRequest(req)))
      return res.status(403).json({error:'Impersonated sessions cannot perform this action.'});
    const { content } = req.body;
    const clientMessageId = req.get?.('Idempotency-Key')
      || req.body?.clientMessageId
      || req.body?.client_message_id
      || null;

    if (staged && (!UUID_RE.test(String(userId)) || !clientMessageId || !UUID_RE.test(String(clientMessageId))))
      return res.status(400).json({error:'Valid target and clientMessageId are required.'});
    if (!content?.trim()) {
      return res.status(400).json({ error: 'Message content is required.' });
    }
    if (content.length > 4000) {
      return res.status(400).json({ error: 'Message must be 4000 characters or fewer.' });
    }
    if (clientMessageId && !UUID_RE.test(String(clientMessageId).trim())) {
      return res.status(400).json({ error: 'clientMessageId must be a valid UUID' });
    }

    // Verify target user exists, is not an admin, and is not soft-deleted (scheduled deletion
    // locks the row — use cancel-pending-deletion / restore first).
    let targetRows=[],currentAdmin=req.user;
    if (!staged) {
    ({ rows: targetRows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.encrypted ? '' : 'email, '}role FROM users
       WHERE id::text = $1
         AND role NOT IN ('admin', 'super_admin')
         AND deleted_at IS NULL`,
      [String(userId)]
    ));
    if (!targetRows.length) return res.status(404).json({ error: 'User not found.' });

    }
    const adminId  = req.user.id;
    const targetId = userId;

    // All conversation + message writes in one transaction to prevent
    // orphaned conversations on failure and race-condition duplicates.
    const client = await db.connect();
    let conversationId, msgRows, replayed = false;
    try {
      await client.query('BEGIN');

      if (staged) {
        const {rows:current}=await client.query(
          `SELECT id,role,first_name,last_name,is_internal_contact_domain,totp_enabled FROM users
             WHERE id=ANY($1::uuid[]) AND is_active=TRUE AND deleted_at IS NULL
               AND pseudonymized_at IS NULL ORDER BY id FOR SHARE NOWAIT`,[[adminId,targetId]]);
        currentAdmin=current.find(row=>sameId(row.id,adminId));
        const target=current.find(row=>sameId(row.id,targetId));
        // Despite the controller name, the actual mounted route permits
        // current regular admins with global message_users as well as super.
        if (!currentAdmin || currentAdmin.role!==req.user.role || !await pinAdminMessageGrant(client,currentAdmin))
          throw stagedDenied();
        if (!target || ['admin','super_admin'].includes(target.role) || sameId(targetId,adminId)
          || target.is_internal_contact_domain!==false || sameId(target.id,AI_BOOKING_PLACEHOLDER_USER_ID))
          throw stagedDenied('User not found.',404);
        targetRows=[target];
        const [pairLo,pairHi]=[String(adminId).toLowerCase(),targetId].sort();
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[`admin-message:${pairLo}`,pairHi]);
      }

      const stageFind=()=>client.query(
        `SELECT id,customer_id,helper_id,status,archived_at,support_client_request_id FROM conversations
          WHERE job_id IS NULL AND business_id IS NULL AND customer_id=$1 AND helper_id=$2 ORDER BY id FOR UPDATE`,
        [adminId,targetId]);
      const checkStageThread=rows=>{
        if (rows.length!==1 || rows[0].status!=='active' || rows[0].archived_at || rows[0].support_client_request_id)
          throw stagedDenied('Admin conversation is unavailable.',409);
        return rows[0].id;
      };
      // Find-or-create the admin→user conversation.
      // ON CONFLICT DO NOTHING cannot be used here because PostgreSQL's
      // UNIQUE constraint treats NULL job_id values as distinct, so every
      // INSERT would succeed and create a new conversation.
      // Instead, lock any existing row first (FOR UPDATE serializes
      // concurrent callers), then insert only if none was found.
      const { rows: existing } = staged ? await stageFind() : await client.query(`
        SELECT id FROM conversations
        WHERE job_id IS NULL AND customer_id = $1 AND helper_id = $2
        LIMIT 1
        FOR UPDATE
      `, [adminId, targetId]);

      if (existing.length) {
        conversationId = staged ? checkStageThread(existing) : existing[0].id;
      } else {
        const { rows: newConv } = await client.query(`
          INSERT INTO conversations (customer_id, helper_id, job_id, status)
          VALUES ($1, $2, NULL, 'active')
          ON CONFLICT DO NOTHING
          RETURNING id
        `, [adminId, targetId]);
        conversationId = newConv[0]?.id;
        if (!conversationId) {
          const { rows: raced } = staged ? await stageFind() : await client.query(`
            SELECT id FROM conversations
            WHERE job_id IS NULL AND customer_id = $1 AND helper_id = $2
            LIMIT 1
            FOR UPDATE
          `, [adminId, targetId]);
          conversationId = staged ? checkStageThread(raced) : raced[0]?.id;
        }
      }

      if (!conversationId) throw new Error('Failed to resolve admin conversation');
      const auditEvidence=messageId=>exactAdminMessageAudit(client,{
        adminId,targetId,conversationId,messageId,writer:'super_user_message',
      });
      if (staged && (!sameId(checkStageThread((await stageFind()).rows),conversationId)
        || !await pinAdminMessageGrant(client,currentAdmin))) throw stagedDenied();

      // Insert the message
      const result = await primaryMessageEncryption.insertMessage(client, 'systemKeyedIdTime', true, [conversationId, adminId, content.trim(), clientMessageId]);
      msgRows = result.rows;
      replayed = !msgRows[0] && Boolean(clientMessageId);
      if (!msgRows[0] && clientMessageId) {
        const existingMessage = staged ? await client.query(
          `SELECT id,created_at,conversation_id,sender_id,content,message_type,client_message_id,deleted_at,edited_at
            FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE`,[conversationId,clientMessageId]) : await client.query(`
          SELECT id, created_at FROM messages
          WHERE conversation_id = $1 AND client_message_id = $2
        `, [conversationId, clientMessageId]);
        msgRows = existingMessage.rows;
        if (staged) {
          const row=msgRows[0];
          if (!row || !sameId(row.conversation_id,conversationId) || !sameId(row.sender_id,adminId)
            || !sameId(row.client_message_id,clientMessageId) || row.message_type!=='system'
            || row.deleted_at || row.edited_at || row.content!==content.trim()) throw stagedDenied('Admin message retry does not match.',409);
          try { await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,row); }
          catch { throw stagedDenied('Admin message retry does not match.',409); }
          if (!await auditEvidence(row.id)) throw stagedDenied('Admin message retry does not match.',409);
        }
      }
      if (!msgRows[0]) throw new Error('Message insert did not return a row');

      // Update conversation timestamp
      if (!replayed) {
        await client.query(
          `UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [conversationId]
        );
        await enqueueMessageNotification({
          dbClient: client,
          messageId: msgRows[0].id,
          conversationId,
          recipientId: targetId,
          senderName: 'OxSteed Admin',
          body: content.trim(),
          actionUrl: `/messages/${conversationId}`,
        });
        if (staged) {
          await logAdminAction({
            client,orderedClock:true,adminId,action:'admin_message_sent',targetType:'user',targetId,
            description:'Admin message sent',after:{conversation_id:conversationId,message_id:msgRows[0].id,writer:'super_user_message'},req,
          });
          if (!await auditEvidence(msgRows[0].id)) throw Error('Admin message audit evidence unavailable');
        }
      }

      if (staged && !await pinAdminMessageGrant(client,currentAdmin)) throw stagedDenied();
      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }

    if (!replayed) {
      try {
      // Push real-time event to target user
      socketService.broadcastToUser(targetId, 'new_message', {
        conversation_id: conversationId,
        message: {
          id:              msgRows[0].id,
          conversation_id: conversationId,
          sender_id:       adminId,
          content:         content.trim(),
          message_type:    'system',
          is_read:         false,
          created_at:      msgRows[0].created_at,
        },
        sender: {
          id:         req.user.id,
          first_name: currentAdmin.first_name,
          last_name:  currentAdmin.last_name,
          role:       currentAdmin.role,
        },
      });

      } catch (error) {
        if (!staged) throw error;
        logger.warn('Staged admin user message committed; realtime delivery unavailable');
      }
      if (!staged) await logAdminAction({
        adminId: req.user.id,
        action: 'admin_message_sent',
        targetType: 'user',
        targetId,
        description: `Admin message sent to ${contactRead.encrypted ? targetRows[0].id : targetRows[0].email}`,
        after: { conversation_id: conversationId, message_id: msgRows[0].id, preview: content.slice(0, 100) },
        req,
      });
    }

    res.status(replayed ? 200 : 201).json({
      conversation_id: conversationId,
      message_id:      msgRows[0].id,
      created_at:      msgRows[0].created_at,
      ...(replayed ? { idempotent: true } : {}),
    });
  } catch (err) {
    if (primaryMessageEncryption.STAGE_PRIMARY_MESSAGES) {
      if (err.code==='admin_stage_denied') return res.status(err.status).json({error:err.message});
      if (err.code==='55P03' || err.status===503) return res.status(503).json({error:'Admin messaging temporarily unavailable.'});
      logger.error('Staged admin user message failed',{code:err.code || 'failed'});
      return res.status(500).json({error:'Failed to send message.'});
    }
    logger.error('sendAdminMessage error', { err });
    res.status(500).json({ error: 'Failed to send message.' });
  }
};

// POST /admin/users/:userId/password - super-admin sets a new password for any user
exports.setUserPasswordBySuperAdmin = async (req, res) => {
  try {
    const { userId } = req.params;
    const { password, reason } = req.body || {};
    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'password is required.' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
    }

    const { rows } = await db.query(`SELECT id, ${contactRead.encrypted ? '' : 'email, '}role FROM users WHERE id = $1`, [userId]);
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    // ADM-142: resetting a fellow admin's password is a privileged,
    // high-blast-radius action. Require a mandatory reason so the audit
    // trail records why a super-admin rotated another admin's credentials.
    const targetIsAdmin = ['admin', 'super_admin'].includes(rows[0].role);
    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (targetIsAdmin) {
      if (!trimmedReason) {
        return res.status(400).json({
          error: 'A reason is required when resetting another admin\u2019s password.',
          code: 'admin_password_reset_reason_required',
        });
      }
      if (trimmedReason.length > 500) {
        return res.status(400).json({ error: 'Reason must be 500 characters or fewer.' });
      }
    }

    // Revoke existing tokens before changing the password. A revocation-store
    // outage must block the password change rather than leave the old session
    // usable after the admin believes credentials were rotated.
    try {
      await tokenRevocationService.revokeAllUserTokens(userId);
    } catch (err) {
      if (err?.code === 'token_revocation_unavailable') {
        return res.status(503).json({
          error: 'Password change is temporarily unavailable. Please retry.',
          code: 'token_revocation_unavailable',
          retryable: true,
        });
      }
      throw err;
    }

    const bcrypt = require('bcrypt');
    const passwordHash = await bcrypt.hash(password, 12);
    await withTransaction(db, async (client) => {
      const { rowCount } = await client.query(
        'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
        [passwordHash, userId],
      );
      if (rowCount === 0) {
        const err = new Error('User disappeared during password reset.');
        err.code = 'user_state_changed';
        throw err;
      }

      await client.query(
        `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')}`,
        [String(userId)],
      );
      // A credential rotation revokes both passkey tables. Admin passkeys are
      // a standalone admin login credential and must not survive the reset.
      await client.query(
        `UPDATE user_passkeys SET revoked_at = NOW() WHERE ${userIdEq('user_id')} AND revoked_at IS NULL`,
        [String(userId)],
      );
      await client.query(
        `UPDATE admin_passkeys SET revoked_at = NOW() WHERE ${userIdEq('user_id')} AND revoked_at IS NULL`,
        [String(userId)],
      );
      // A planted TOTP must not survive a super-admin password reset.
      await client.query(
        `UPDATE users
            SET totp_secret = NULL,
                totp_enabled = false,
                totp_verified_at = NULL,
                backup_codes = NULL,
                updated_at = NOW()
          WHERE id = $1`,
        [userId],
      );

      await logUserAction({
        client,
        adminId: req.user.id,
        targetUserId: userId,
        actionType: 'edit_password',
        fieldName: 'password',
        oldValue: '[REDACTED]',
        newValue: '[HASHED]',
        ipAddress: req.ip || null,
        notes: targetIsAdmin ? `Admin password reset reason: ${trimmedReason}` : null,
        impersonatedBy: req.impersonatedBy || null,
      });
      await logAdminAction({
        client,
        adminId: req.user.id,
        action: 'super_admin_set_password',
        targetType: 'user',
        targetId: userId,
        description: targetIsAdmin
          ? `Password set by super admin for fellow admin ${contactRead.encrypted ? rows[0].id : rows[0].email} (${rows[0].role}). Reason: ${trimmedReason}`
          : `Password set by super admin for ${contactRead.encrypted ? rows[0].id : rows[0].email}`,
        req,
      });
    }, 'admin_password_reset');

    socketService.disconnectUserSockets(userId);

    res.json({
      message:
        'Password updated successfully. All sessions for this user were signed out.',
    });
  } catch (err) {
    logger.error('setUserPasswordBySuperAdmin error', { err });
    res.status(500).json({ error: 'Failed to update password.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// IMPERSONATION  (super-admin only)
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('crypto');
const { ACCESS_TOKEN_TYPE, signAccessToken } = require('../utils/accessToken');

/**
 * POST /admin/users/:userId/impersonate
 * Generates a short-lived (30 min) impersonation JWT for the target user.
 * The token is returned to the admin client which opens it in a new tab.
 * Every session is logged in user_impersonation_log.
 */
exports.impersonateUser = async (req, res) => {
  try {
    const adminId = req.user.id;
    const { userId } = req.params;
    // Email-audit batch A7 (D-1006): an impersonation session must name
    // its purpose (why this session exists) and, when one exists, the
    // support ticket it serves. The purpose rides into the audit trail.
    const purpose = String(req.body?.purpose || '').trim();
    const ticket = String(req.body?.ticket || '').trim() || null;
    if (!purpose) {
      return res.status(400).json({ error: 'impersonation_purpose_required', message: 'A purpose is required to start an impersonation session.' });
    }
    if (purpose.length > 500) {
      return res.status(400).json({ error: 'impersonation_purpose_too_long', message: 'Purpose must be 500 characters or fewer.' });
    }
    if (ticket && ticket.length > 160) {
      return res.status(400).json({ error: 'impersonation_ticket_too_long', message: 'Ticket reference must be 160 characters or fewer.' });
    }

    if (adminId === userId) {
      return res.status(400).json({ error: 'Cannot impersonate yourself.' });
    }

    const { rows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.project(['email'])}, role, is_active, is_suspended FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId]
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });
    const target = contactRead.hydrate(rows[0], ['email']);

    // Prevent impersonating other admins
    if (['admin', 'super_admin'].includes(target.role)) {
      return res.status(403).json({ error: 'Cannot impersonate admin accounts.' });
    }
    // H8b/M23: refuse impersonating deactivated accounts.
    if (target.is_active === false) {
      return res.status(403).json({ error: 'Cannot impersonate a deactivated account.' });
    }
    // Audit fix (finding 38): refuse impersonating suspended accounts.
    // A suspended account cannot sign in on its own; letting a super-admin
    // mint an impersonation session for it would bypass the suspension.
    if (target.is_suspended === true) {
      return res.status(403).json({ error: 'Cannot impersonate a suspended account.' });
    }

    const jti = crypto.randomUUID();

    // Log the session
    await db.query(
      `INSERT INTO user_impersonation_log (admin_id, target_user_id, token_jti, ip_address, user_agent, purpose, ticket)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [adminId, userId, jti, req.ip || null, req.headers['user-agent'] || null, purpose, ticket]
    );

    // H8b: the JWT never goes in the URL. Issue a one-time, 60s exchange code;
    // the /impersonate page swaps it for the JWT via an authenticated POST.
    const exchangeCode = crypto.randomBytes(32).toString('hex');
    const exchangeCodeHash = crypto.createHash('sha256').update(exchangeCode).digest('hex');
    await db.query(
      `UPDATE user_impersonation_log
          SET exchange_code_hash = $1,
              exchange_code_expires_at = NOW() + INTERVAL '60 seconds',
              exchange_code_used_at = NULL
        WHERE admin_id = $2 AND token_jti = $3`,
      [exchangeCodeHash, adminId, jti]
    );

    await logAdminAction({
      adminId,
      action:      'user_impersonation_started',
      targetType:  'user',
      targetId:    userId,
      description: `Admin impersonated ${target.first_name} ${target.last_name} (${target.email}) — purpose: ${purpose}${ticket ? ` (ticket ${ticket})` : ''}`,
      req,
    });

    logger.info('Admin impersonation started', { adminId, targetUserId: userId, jti });

    // H8b: return the one-time exchange code, not the JWT.
    res.json({
      exchangeCode,
      userId,
      user: {
        id:         target.id,
        first_name: target.first_name,
        last_name:  target.last_name,
        email:      target.email,
        role:       target.role,
      },
    });
  } catch (err) {
    logger.error('impersonateUser error', { err });
    res.status(500).json({ error: 'Failed to create impersonation session.' });
  }
};

/**
 * POST /admin/users/impersonate/exchange
 * Swaps a one-time exchange code for the impersonation JWT. Authenticated by
 * the admin's own Bearer token; code is single-use, 60s expiry, admin-bound.
 */
exports.exchangeImpersonationCode = async (req, res) => {
  try {
    const adminId = req.user.id;
    const { code } = req.body || {};
    if (!code) return res.status(400).json({ error: 'Exchange code required.' });
    const codeHash = crypto.createHash('sha256').update(String(code)).digest('hex');
    const { rows } = await db.query(
      `UPDATE user_impersonation_log
          SET exchange_code_used_at = NOW()
        WHERE exchange_code_hash = $1 AND admin_id = $2
          AND exchange_code_expires_at > NOW()
          AND exchange_code_used_at IS NULL AND ended_at IS NULL
        RETURNING token_jti, target_user_id`,
      [codeHash, adminId]
    );
    if (!rows.length) return res.status(410).json({ error: 'Exchange code invalid, expired, or already used.' });
    const { rows: trows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.project(['email'])}, role, is_active, is_suspended FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [rows[0].target_user_id]
    );
    if (!trows.length) return res.status(404).json({ error: 'User not found.' });
    const target = contactRead.hydrate(trows[0], ['email']);
    // A7: revalidate at exchange. A target promoted to admin, deactivated,
    // or suspended between start and exchange must not receive a token.
    if (['admin', 'super_admin'].includes(target.role)) {
      return res.status(403).json({ error: 'impersonation_target_admin', message: 'Cannot impersonate admin accounts.' });
    }
    if (target.is_active === false) {
      return res.status(403).json({ error: 'impersonation_target_inactive', message: 'Cannot impersonate a deactivated account.' });
    }
    if (target.is_suspended === true) {
      return res.status(403).json({ error: 'impersonation_target_suspended', message: 'Cannot impersonate a suspended account.' });
    }
    const impersonationToken = signAccessToken(
      // F-16: impersonation tokens are access tokens (allow-listed by typ).
      { id: target.id, email: target.email, role: target.role, impersonation: true, impersonated_by: adminId, jti: rows[0].token_jti, typ: ACCESS_TOKEN_TYPE },
      process.env.JWT_SECRET, { expiresIn: '30m', algorithm: 'HS256' }
    );
    res.json({ impersonationToken, userId: target.id });
  } catch (err) {
    logger.error('exchangeImpersonationCode error', { err });
    res.status(500).json({ error: 'Failed to exchange impersonation code.' });
  }
};

/**
 * POST /admin/users/:userId/impersonate/end
 * Marks the impersonation session ended (by jti).
 */
exports.endImpersonation = async (req, res) => {
  try {
    const { jti } = req.body;
    if (!jti) return res.status(400).json({ error: 'jti required.' });
    const adminId = req.user.id;

    // M23: only the admin who started the session can end it.
    const { rows: endedRows } = await db.query(
      `UPDATE user_impersonation_log SET ended_at = NOW() WHERE token_jti = $1 AND admin_id = $2 AND ended_at IS NULL
       RETURNING target_user_id, purpose, ticket`,
      [jti, adminId]
    );
    // Audit fix: if no row was updated, the session doesn't exist, belongs
    // to another admin, or was already ended. Don't revoke in that case.
    if (!endedRows.length) {
      return res.status(404).json({ error: 'Impersonation session not found or already ended.' });
    }

    // Revoke the JWT itself: impersonation tokens skip the standard token
    // blacklist in the auth middleware, so record the jti in the revocation
    // store. Fail closed: if revocation fails, return 500 so the caller
    // knows the session may still be active.
    try {
      await tokenRevocationService.revokeImpersonationSession(jti);
    } catch (revokeErr) {
      logger.error('endImpersonation: failed to revoke impersonation jti', { jti, error: revokeErr.message });
      return res.status(500).json({ error: 'Failed to revoke impersonation session. It may still be active.' });
    }

    // A7: the end reaches admin_audit_log, with the session's purpose, so
    // the audit trail shows a complete start-to-end pair.
    const ended = endedRows[0];
    await logAdminAction({
      adminId,
      action: 'user_impersonation_ended',
      targetType: 'user',
      targetId: ended.target_user_id,
      description: `Admin ended impersonation of user ${ended.target_user_id}${ended.purpose ? ` — purpose: ${ended.purpose}` : ''}${ended.ticket ? ` (ticket ${ended.ticket})` : ''}`,
      req,
    });

    res.json({ message: 'Impersonation session ended.' });
  } catch (err) {
    logger.error('endImpersonation error', { err });
    res.status(500).json({ error: 'Failed to end impersonation session.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// ACTIVITY LOG
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /admin/users/:userId/activity?page=1&limit=50
 * Returns a merged, time-sorted list of:
 *   - admin_user_action_log  (admin edits to this account)
 *   - admin_audit_log        (general admin actions targeting this user)
 *   - user_login_history     (login attempts)
 *   - user_impersonation_log (impersonation sessions)
 */
exports.getUserActivityLog = async (req, res) => {
  try {
    const { userId } = req.params;
    const parsedLimit = parseInt(req.query.limit || '100', 10);
    const parsedOffset = parseInt(req.query.offset || '0', 10);
    const limit  = Number.isSafeInteger(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 200) : 100;
    const offset = Number.isSafeInteger(parsedOffset) && parsedOffset >= 0 ? Math.min(parsedOffset, 1_000_000) : 0;

    const hasActionLog    = await tableExists('admin_user_action_log');
    const hasAuditLog     = await tableExists('admin_audit_log');
    const hasLoginHistory = await tableExists('user_login_history');
    const hasImpLog       = await tableExists('user_impersonation_log');

    const parts = [];

    if (hasActionLog) {
      parts.push(`
        SELECT
          l.id::TEXT AS id,
          'admin_action' AS source,
          l.action_type AS event_type,
          l.field_name,
          l.old_value,
          l.new_value,
          l.notes,
          l.ip_address::TEXT AS ip_address,
          l.created_at,
          u.first_name || ' ' || u.last_name AS actor_name,
          ${contactRead.projectJoined(ACTOR_EMAIL_CONTACT)},
          u.role::TEXT AS actor_role
        FROM admin_user_action_log l
        JOIN users u ON u.id = l.admin_id
        WHERE l.target_user_id = $1::UUID
      `);
    }

    if (hasAuditLog) {
      parts.push(`
        SELECT
          a.id::TEXT AS id,
          'audit_log'   AS source,
          a.action      AS event_type,
          NULL          AS field_name,
          NULL          AS old_value,
          a.description AS new_value,
          NULL          AS notes,
          a.ip_address::TEXT AS ip_address,
          a.created_at,
          u.first_name || ' ' || u.last_name AS actor_name,
          ${contactRead.projectJoined(ACTOR_EMAIL_CONTACT)},
          u.role::TEXT AS actor_role
        FROM admin_audit_log a
        JOIN users u ON u.id = a.admin_id
        WHERE a.target_id = $1::TEXT
      `);
    }

    if (hasLoginHistory) {
      parts.push(`
        SELECT
          h.id::TEXT AS id,
          'login'         AS source,
          CASE WHEN h.success THEN 'user_login' ELSE 'login_failed' END AS event_type,
          NULL            AS field_name,
          NULL            AS old_value,
          h.failure_reason AS new_value,
          NULL            AS notes,
          h.ip_address::TEXT AS ip_address,
          h.login_at      AS created_at,
          NULL            AS actor_name,
          ${contactRead.encrypted ? 'NULL::uuid AS __uc_actor_id, NULL::timestamptz AS __uc_actor_deleted_at, NULL::text AS __uc_actor_email_encrypted, NULL::text AS __uc_actor_email_blind_index' : 'NULL AS actor_email'},
          'system'        AS actor_role
        FROM user_login_history h
        WHERE h.user_id = $1::UUID
      `);
    }

    if (hasImpLog) {
      parts.push(`
        SELECT
          l.id::TEXT AS id,
          'impersonation'  AS source,
          CASE WHEN l.ended_at IS NULL THEN 'impersonation_started' ELSE 'impersonation_ended' END AS event_type,
          NULL             AS field_name,
          NULL             AS old_value,
          NULL             AS new_value,
          l.notes          AS notes,
          l.ip_address::TEXT AS ip_address,
          l.started_at     AS created_at,
          u.first_name || ' ' || u.last_name AS actor_name,
          ${contactRead.projectJoined(ACTOR_EMAIL_CONTACT)},
          u.role::TEXT  AS actor_role
        FROM user_impersonation_log l
        JOIN users u ON u.id = l.admin_id
        WHERE l.target_user_id = $1::UUID
      `);
    }

    if (!parts.length) {
      return res.json({ events: [], total: 0 });
    }

    const unionSql = `
      SELECT * FROM (
        ${parts.join('\n UNION ALL \n')}
      ) combined
      ORDER BY created_at DESC
      LIMIT $2 OFFSET $3
    `;

    const { rows } = await db.query(unionSql, [userId, limit, offset]);

    // Count total (without pagination)
    const countSql = `SELECT COUNT(*) AS total FROM (${parts.join('\n UNION ALL \n')}) counted`;
    const { rows: countRows } = await db.query(countSql, [userId]);

    res.json({
      events: readJoined(rows, ACTOR_EMAIL_CONTACT),
      total:  parseInt(countRows[0]?.total || '0', 10),
    });
  } catch (err) {
    logger.error('getUserActivityLog error', { err });
    res.status(500).json({ error: 'Failed to fetch activity log.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN NOTES
// ─────────────────────────────────────────────────────────────────────────────

/** GET /admin/users/:userId/notes */
exports.getUserNotes = async (req, res) => {
  try {
    const { userId } = req.params;
    const hasTable = await tableExists('admin_user_notes');
    if (!hasTable) return res.json({ notes: [] });

    const { rows } = await db.query(
      `SELECT n.id, n.note_text, n.created_at, n.updated_at,
              u.first_name || ' ' || u.last_name AS author_name,
              ${contactRead.projectJoined(AUTHOR_EMAIL_CONTACT)}, u.role AS author_role
       FROM admin_user_notes n
       JOIN users u ON u.id = n.admin_id
       WHERE n.target_user_id = $1
       ORDER BY n.created_at DESC`,
      [userId]
    );
    res.json({ notes: readJoined(rows, AUTHOR_EMAIL_CONTACT) });
  } catch (err) {
    logger.error('getUserNotes error', { err });
    res.status(500).json({ error: 'Failed to fetch notes.' });
  }
};

/** POST /admin/users/:userId/notes  Body: { note_text } */
exports.addUserNote = async (req, res) => {
  try {
    const { userId } = req.params;
    const { note_text } = req.body;
    if (!note_text?.trim()) return res.status(400).json({ error: 'note_text is required.' });
    if (note_text.length > 4000) return res.status(400).json({ error: 'Note too long (max 4000 chars).' });

    const { rows } = await db.query(
      `INSERT INTO admin_user_notes (target_user_id, admin_id, note_text)
       VALUES ($1, $2, $3)
       RETURNING id, note_text, created_at, updated_at`,
      [userId, req.user.id, note_text.trim()]
    );

    res.status(201).json({ note: rows[0] });
  } catch (err) {
    logger.error('addUserNote error', { err });
    res.status(500).json({ error: 'Failed to add note.' });
  }
};

/** PUT /admin/users/:userId/notes/:noteId  Body: { note_text } */
exports.updateUserNote = async (req, res) => {
  try {
    const { userId, noteId } = req.params;
    const { note_text } = req.body;
    if (!note_text?.trim()) return res.status(400).json({ error: 'note_text is required.' });

    const { rows } = await db.query(
      `UPDATE admin_user_notes
       SET note_text = $1, updated_at = NOW()
       WHERE id = $2 AND target_user_id = $3 AND admin_id = $4
       RETURNING id, note_text, updated_at`,
      [note_text.trim(), noteId, userId, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Note not found or not owned by you.' });
    res.json({ note: rows[0] });
  } catch (err) {
    logger.error('updateUserNote error', { err });
    res.status(500).json({ error: 'Failed to update note.' });
  }
};

/** DELETE /admin/users/:userId/notes/:noteId */
exports.deleteUserNote = async (req, res) => {
  try {
    const { userId, noteId } = req.params;
    // Super-admins can delete any note; regular admins only their own
    const isSuper = req.user.role === 'super_admin';
    const ownerClause = isSuper ? '' : 'AND admin_id = $3';
    const params      = isSuper ? [noteId, userId] : [noteId, userId, req.user.id];

    const { rowCount } = await db.query(
      `DELETE FROM admin_user_notes WHERE id = $1 AND target_user_id = $2 ${ownerClause}`,
      params
    );
    if (!rowCount) return res.status(404).json({ error: 'Note not found.' });
    res.json({ message: 'Note deleted.' });
  } catch (err) {
    logger.error('deleteUserNote error', { err });
    res.status(500).json({ error: 'Failed to delete note.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// GRANULAR ACCOUNT STATUS CONTROLS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * POST /admin/users/:userId/suspend
 * Body: { reason, days }  — days=0 means indefinite
 */
exports.suspendUser = async (req, res) => {
  try {
    const adminId        = req.user.id;
    const { userId }     = req.params;
    const { reason = '', days = 0 } = req.body;
    if (!reason.trim()) return res.status(400).json({ error: 'Suspension reason is required.' });

    const { rows: existing } = await db.query(`SELECT id, ${contactRead.encrypted ? '' : 'email, '}first_name, role FROM users WHERE id = $1`, [userId]);
    if (!existing.length) return res.status(404).json({ error: 'User not found.' });
    if (['admin', 'super_admin'].includes(existing[0].role)) {
      return res.status(403).json({ error: 'Cannot suspend admin accounts.' });
    }

    const suspendedUntil = days > 0 ? new Date(Date.now() + days * 86400000) : null;

    // Audit fix (P2-1-F13): revoke all access tokens at suspend time so no
    // previously issued token stays usable on any auth path (HTTP, sockets,
    // optional-auth) until its natural expiry. Fail closed: revocation runs
    // before the suspension write, so a revocation failure aborts the suspend
    // and the admin retries instead of leaving live tokens on a suspended
    // account.
    await tokenRevocationService.revokeAllUserTokens(userId);

    await withTransaction(db, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE users
         SET is_suspended = TRUE,
             is_active    = FALSE,
             suspended_until   = $1,
             suspension_reason = $2,
             suspended_reason  = $2,
             suspended_by      = $3,
             updated_at        = NOW()
         WHERE id = $4`,
        [suspendedUntil, reason.trim(), adminId, userId]
      );
      if (rowCount === 0) {
        const err = new Error('User disappeared during suspension.');
        err.code = 'user_state_changed';
        throw err;
      }

      await logUserAction({
        client,
        adminId,
        targetUserId: userId,
        actionType: 'account_suspended',
        notes: reason.trim(),
        ipAddress: req.ip,
        impersonatedBy: req.impersonatedBy || null,
      });
      await logAdminAction({
        client,
        adminId,
        action: 'user_suspended',
        targetType: 'user',
        targetId: userId,
        description: reason.trim(),
        req,
      });
    }, 'admin_suspend_user');

    // Force-logout the user
    try { socketService.disconnectUserSockets(userId); } catch (_) {}

    const untilText = suspendedUntil
      ? ` Your suspension is set to lift on ${suspendedUntil.toISOString()} (UTC), unless an administrator changes it.`
      : ' This suspension has no automatic end date; an administrator must lift it.';
    await notifyUserAccountEvent(userId, {
      type: 'account_suspended',
      data: {
        untilText,
        reason: reason.trim(),
      },
    });

    res.json({
      message:         `User suspended ${days > 0 ? `for ${days} day(s)` : 'indefinitely'}.`,
      suspended_until: suspendedUntil,
    });
  } catch (err) {
    logger.error('suspendUser error', { err });
    res.status(500).json({ error: 'Failed to suspend user.' });
  }
};

/**
 * POST /admin/users/:userId/restrict
 * Body: { reason }  — user can still log in but cannot post jobs/bids
 */
exports.restrictUser = async (req, res) => {
  try {
    const adminId    = req.user.id;
    const { userId } = req.params;
    const { reason = '' } = req.body;
    if (!reason.trim()) return res.status(400).json({ error: 'Restriction reason is required.' });

    const { rows } = await db.query('SELECT id, role FROM users WHERE id = $1', [userId]);
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });
    // Audit fix: cannot restrict another admin. Admin actions against admins
    // require super-admin intervention.
    if (['admin', 'super_admin'].includes(rows[0].role)) {
      return res.status(403).json({ error: 'Cannot restrict another admin account.' });
    }

    await withTransaction(db, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE users
         SET is_restricted      = TRUE,
             restriction_reason = $1,
             restricted_by      = $2,
             updated_at         = NOW()
         WHERE id = $3`,
        [reason.trim(), adminId, userId]
      );
      if (rowCount === 0) {
        const err = new Error('User disappeared during restriction.');
        err.code = 'user_state_changed';
        throw err;
      }
      await logUserAction({
        client,
        adminId,
        targetUserId: userId,
        actionType: 'account_restricted',
        notes: reason.trim(),
        ipAddress: req.ip,
        impersonatedBy: req.impersonatedBy || null,
      });
      await logAdminAction({
        client,
        adminId,
        action: 'user_restricted',
        targetType: 'user',
        targetId: userId,
        description: reason.trim(),
        req,
      });
    }, 'admin_restrict_user');

    await notifyUserAccountEvent(userId, {
      type: 'account_restricted',
      data: {
        reason: reason.trim(),
      },
      action_url: '/settings',
    });

    res.json({ message: 'User account restricted.' });
  } catch (err) {
    logger.error('restrictUser error', { err });
    res.status(500).json({ error: 'Failed to restrict user.' });
  }
};

/**
 * POST /admin/users/:userId/warn
 * Body: { reason }  — increments warning_count and sends an in-app message
 */
exports.warnUser = async (req, res) => {
  try {
    const adminId    = req.user.id;
    const { userId } = req.params;
    const { reason = '' } = req.body;
    if (!reason.trim()) return res.status(400).json({ error: 'Warning reason is required.' });

    // Audit fix: cannot warn another admin.
    const { rows: targetRows } = await db.query('SELECT role FROM users WHERE id = $1', [userId]);
    if (targetRows[0] && ['admin', 'super_admin'].includes(targetRows[0].role)) {
      return res.status(403).json({ error: 'Cannot warn another admin account.' });
    }

    const { rows } = await withTransaction(db, async (client) => {
      const result = await client.query(
        `UPDATE users SET warning_count = COALESCE(warning_count, 0) + 1, updated_at = NOW()
         WHERE id = $1 RETURNING warning_count, ${contactRead.encrypted ? '' : 'email, '}first_name`,
        [userId]
      );
      if (!result.rows.length) return result;

      await logUserAction({
        client,
        adminId,
        targetUserId: userId,
        actionType: 'account_warned',
        notes: reason.trim(),
        ipAddress: req.ip,
        impersonatedBy: req.impersonatedBy || null,
      });
      await logAdminAction({
        client,
        adminId,
        action: 'user_warned',
        targetType: 'user',
        targetId: userId,
        description: reason.trim(),
        req,
      });
      return result;
    }, 'admin_warn_user');
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    // In-app + email (transactional) for official warnings
    await notifyUserAccountEvent(userId, {
      type: 'admin_warning',
      data: {
        reason: reason.trim(),
      },
      action_url: '/support',
    });

    res.json({ message: `Warning issued. User now has ${rows[0].warning_count} warning(s).`, warning_count: rows[0].warning_count });
  } catch (err) {
    logger.error('warnUser error', { err });
    res.status(500).json({ error: 'Failed to issue warning.' });
  }
};

/**
 * POST /admin/users/:userId/reactivate
 * Lifts any suspension or restriction; can also unban.
 */
exports.reactivateUser = async (req, res) => {
  try {
    const adminId    = req.user.id;
    const { userId } = req.params;
    const { notes = '' } = req.body;

    const { rows } = await withTransaction(db, async (client) => {
      const result = await client.query(
        `UPDATE users
         SET is_suspended      = FALSE,
             suspended_until   = NULL,
             suspension_reason = NULL,
             suspended_reason  = NULL,
             suspended_by      = NULL,
             is_restricted     = FALSE,
             restriction_reason= NULL,
             restricted_by     = NULL,
             is_active         = TRUE,
             is_banned         = FALSE,
             ban_reason        = NULL,
             updated_at        = NOW()
         WHERE id::text = $1
         RETURNING id, ${contactRead.encrypted ? '' : 'email, '}first_name`,
        [String(userId)]
      );
      if (!result.rows.length) return result;
      await reinstateAfterPendingAdminDeletion(userId, client);
      await logUserAction({
        client,
        adminId,
        targetUserId: userId,
        actionType: 'account_reactivated',
        notes: notes.trim() || null,
        ipAddress: req.ip,
        impersonatedBy: req.impersonatedBy || null,
      });
      await logAdminAction({
        client,
        adminId,
        action: 'user_reactivated',
        targetType: 'user',
        targetId: userId,
        description: notes.trim() || 'Account reactivated by admin',
        req,
      });
      return result;
    }, 'admin_reactivate_user');
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    // ADM-109: reactivation must not resurrect pre-ban tokens. Revoke so the
    // user starts with a clean session on next login.
    try { await tokenRevocationService.revokeAllUserTokens(String(userId)); }
    catch (e) { logger.warn('reactivateUser: token revocation failed', { userId, err: e.message }); }

    await notifyUserAccountEvent(userId, {
      type: 'account_restored',
      data: {
        notes: notes.trim(),
      },
      action_url: '/login',
    });

    res.json({ message: 'User account fully reactivated.' });
  } catch (err) {
    logger.error('reactivateUser error', { err });
    if (err.code === 'user_contact_restore_unavailable') return res.status(409).json({ error: err.message, code: err.code });
    res.status(500).json({ error: 'Failed to reactivate user.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// EXTENDED PROFILE EDITING
// ─────────────────────────────────────────────────────────────────────────────

/**
 * PUT /admin/users/:userId/profile
 * Body: { email, phone, bio, city, state, country }
 * Logs each changed field individually to admin_user_action_log.
 *
 * Dec 1 audit batch (A9, D-1124): admin/super-admin targets are refused
 * outright (no profile-edit request type exists, so staff edits do not
 * go through the two-person flow; this endpoint is for non-staff users
 * only). An email change validates format, resets email_verified, revokes
 * tokens before the write, invalidates sessions in the transaction, and
 * notifies the old address by email after commit.
 */
exports.updateUserProfile = async (req, res) => {
  try {
    const adminId    = req.user.id;
    const { userId } = req.params;
    const allowed    = ['email', 'phone', 'bio', 'city', 'state', 'country'];
    const updates    = {};

    for (const field of allowed) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }

    if (!Object.keys(updates).length) {
      return res.status(400).json({ error: 'No updatable fields provided.' });
    }

    // Validate email format before normalizing (same shape as
    // createUserFull/editUserFull).
    if (updates.email !== undefined && updates.email !== null && String(updates.email).trim() !== '') {
      if (typeof updates.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email.trim())) {
        return res.status(400).json({ error: 'Valid email is required.' });
      }
    }

    const { rows: rawBefore } = await db.query(
      `SELECT ${contactRead.encrypted ? 'id, ' + contactRead.project(['email', 'phone']) + ',bio,city,state,country' : allowed.join(',')}, role, preferred_language FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
      [userId]
    );
    const before = rawBefore.map(row => contactRead.hydrate(row, ['email', 'phone']));
    if (!before.length) return res.status(404).json({ error: 'User not found.' });
    if (['admin', 'super_admin'].includes(before[0].role)) {
      return res.status(403).json({
        error: 'Cannot edit the profile of an admin account from this endpoint.',
        code: 'admin_profile_edit_forbidden',
      });
    }

    // Validate email uniqueness if changing.
    // ADM-140: normalize (trim + lowercase) and compare case-insensitively,
    // matching createUserFull/editUserFull, so case-variant duplicates
    // (Foo@x.com vs foo@x.com) cannot slip through.
    const oldEmail = String(before[0].email || '').toLowerCase();
    const emailChanged = Boolean(updates.email)
      && String(updates.email).trim().toLowerCase() !== oldEmail;
    if (updates.email) {
      updates.email = String(updates.email).trim().toLowerCase();
      const lookup = contactRead.emailLookup(updates.email, { legacyLower: true });
      const { rows } = await db.query(
        `SELECT id FROM users WHERE ${lookup.where} AND id <> $2`,
        [...lookup.params, userId]
      );
      if (rows.length) return res.status(409).json({ error: 'Email already in use by another account.' });
    }

    // An email change is credential-adjacent: the old sessions and tokens
    // must not survive it. Revoke before the write; a revocation-store
    // outage blocks the change rather than leaving the old session usable
    // after the admin believes the identity rotated.
    if (emailChanged) {
      try {
        await tokenRevocationService.revokeAllUserTokens(String(userId));
      } catch (err) {
        if (err?.code === 'token_revocation_unavailable') {
          return res.status(503).json({
            error: 'Profile change is temporarily unavailable. Please retry.',
            code: 'token_revocation_unavailable',
            retryable: true,
          });
        }
        throw err;
      }
    }

    // D-3100: email/phone writes dual-write ciphertext + blind index
    // from the single helper, in the same statement.
    const contactInput = {};
    if (updates.email !== undefined) contactInput.email = updates.email;
    if (updates.phone !== undefined) contactInput.phone = updates.phone;
    const contact = Object.keys(contactInput).length
      ? userContactColumns(userId, contactInput)
      : null;
    if (contact && updates.email !== undefined) updates.email = contact.email;
    if (contact && updates.phone !== undefined) updates.phone = contact.phone;

    const setClauses = Object.keys(updates).map((k, i) => `${k} = $${i + 1}`);
    const vals = [...Object.values(updates)];
    if (contact && updates.email !== undefined) {
      setClauses.push(`email_encrypted = $${vals.length + 1}`);
      vals.push(contact.email_encrypted);
      setClauses.push(`email_blind_index = $${vals.length + 1}`);
      vals.push(contact.email_blind_index);
    }
    if (contact && updates.phone !== undefined) {
      setClauses.push(`phone_encrypted = $${vals.length + 1}`);
      vals.push(contact.phone_encrypted);
      setClauses.push(`phone_blind_index = $${vals.length + 1}`);
      vals.push(contact.phone_blind_index);
    }
    if (emailChanged) setClauses.push('email_verified = FALSE');
    setClauses.push(`updated_at = NOW()`);
    vals.push(userId);

    await withTransaction(db, async (client) => {
      const result = await client.query(
        `UPDATE users SET ${setClauses.join(', ')} WHERE id = $${vals.length} RETURNING id`,
        vals
      );
      if (!result.rows.length) {
        const err = new Error('User disappeared during profile update.');
        err.code = 'user_state_changed';
        throw err;
      }
      if (contact) await finishUserContactSuccessorWrite(client, contact, result.rows[0].id);

      if (emailChanged) {
        await client.query(
          `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')}`,
          [String(userId)],
        );
      }

      // Log every changed field in the same transaction as the profile write.
      for (const field of Object.keys(updates)) {
        const oldVal = String(before[0][field] ?? '');
        const newVal = String(updates[field] ?? '');
        if (oldVal !== newVal) {
          await logUserAction({
            client,
            adminId,
            targetUserId: userId,
            actionType:  'edit_profile_field',
            fieldName:    field,
            oldValue:     (field === 'email' || (contactRead.encrypted && field === 'phone')) ? '[REDACTED]' : oldVal,
            newValue:     (field === 'email' || (contactRead.encrypted && field === 'phone')) ? '[REDACTED]' : newVal,
            ipAddress:    req.ip,
            impersonatedBy: req.impersonatedBy || null,
          });
        }
      }
      await logAdminAction({ client, adminId, action: 'user_profile_updated', targetType: 'user', targetId: userId, req });
    }, 'admin_update_user_profile');

    // Notify the old address after commit. Best-effort: a mail outage
    // must not fail the profile update; the audit rows above are the
    // record.
    if (emailChanged && oldEmail) {
      try {
        const { sendAdminEmailChangedEmail } = require('../utils/email');
        await sendAdminEmailChangedEmail(oldEmail, {
          newEmail: updates.email,
          language: before[0].preferred_language || 'en',
        });
      } catch (err) {
        logger.warn('admin email-changed notice failed', { userId, error: err.message });
      }
    }

    res.json({ message: 'Profile updated successfully.', updated: Object.keys(updates) });
  } catch (err) {
    logger.error('updateUserProfile error', { err });
    res.status(500).json({ error: 'Failed to update profile.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// SUPPORT TICKETS FOR USER
// ─────────────────────────────────────────────────────────────────────────────

/** GET /admin/users/:userId/support-tickets */
exports.getUserSupportTickets = async (req, res) => {
  try {
    const { userId } = req.params;
    const hasTable   = await tableExists('support_conversations');
    if (!hasTable) return res.json({ tickets: [] });

    const { rows } = await db.query(
      `SELECT id, case_number AS ticket_number, subject AS title, status, priority, category,
              created_at, updated_at, resolved_at
       FROM support_conversations
       WHERE customer_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [userId]
    );
    res.json({ tickets: rows });
  } catch (err) {
    logger.error('getUserSupportTickets error', { err });
    res.status(500).json({ error: 'Failed to fetch support tickets.' });
  }
};

// Shared with the settings-change workflow (settingsChangeController.js) so
// change requests validate values through the exact same parse path as the
// direct updateSetting / updateFeatureFlag routes. Additive export only.
module.exports.parsePlatformSettingValue = parsePlatformSettingValue;
module.exports.parseStrictBoolean = parseStrictBoolean;
