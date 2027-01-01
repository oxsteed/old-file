'use strict';

const pool = require('../db');
const { hasCreditWalletCapability } = require('../services/creditWalletCapability');
const { AppError } = require('../middleware/errorHandler');
const { withDbBudget } = require('../utils/dbBudgets');
const {
  getCustomerCreditAccount,
  getCustomerCreditLimitSummary,
  getCustomerCreditEligibility,
  listCustomerCreditAccounts,
  listCustomerCreditHolds,
  listEligiblePartners,
  listCustomerCreditTransactions,
  getCustomerCreditStatement,
  getCustomerCreditStatementPeriods,
  getCustomerCreditAccountDetails,
  issueAccountLetter,
  resolveTransferRecipientByAccountNumber,
  resolveTransferRecipientByCardNumber,
  resolveTransferRecipientByMemberCode,
  customerCreditStatementCsv,
  creditLocaleFromHeader,
  MAX_STATEMENT_EXPORT_ROWS,
  MAX_TRANSACTION_CENTS,
  MAX_CUSTOMER_BALANCE_CENTS,
  MAX_TOTAL_ISSUANCE_CENTS,
  MAX_DAILY_CUSTOMER_ISSUANCE_CENTS,
  MAX_DAILY_CUSTOMER_TRANSFER_CENTS,
  MAX_DAILY_CUSTOMER_TRANSFER_COUNT,
  MAX_DAILY_CUSTOMER_SPEND_CENTS,
  MAX_DAILY_CUSTOMER_SPEND_COUNT,
  getCustomerCreditTransaction,
  createCreditHold,
  releaseCreditHold,
  reauthorizeCreditHold,
  transferCredit,
  updateCustomerCreditAccountStatus,
  openCreditDispute,
  listCreditDisputes,
  getCreditRailStatus,
  getCustomerCreditRailStatus,
  setCreditRailStatus,
  freezeCreditRail,
  unfreezeCreditRail,
  isCreditRailEnabled,
  SUPPORTED_CREDIT_CURRENCIES,
  SUPPORTED_CREDIT_CURRENCY_META,
} = require('../services/oxsteedCreditService');
const { evaluateFundingCompliance } = require('../services/fiatComplianceService');
const {
  reviewIdentityVerification,
  requestIdentityVerificationAppeal,
  reviewIdentityVerificationAppeal,
} = require('../services/identityVerificationService');
const { decideSanctionsScreening } = require('../services/sanctionsScreeningService');
const { getComplianceQueue, transitionComplianceCase } = require('../services/complianceCaseService');
const { issueStepupChallenge, verifyStepupChallenge, amountRequiresStepup, TOTP_STEPUP_ACTION_TYPES } = require('../services/stepupChallengeService');
// Phase 7 (gap 9): maker-checker wraps every admin money movement.
const {
  requestPendingAction,
  decidePendingAction,
  listPendingActions,
  resolveCheckerStepupAmountCents,
} = require('../services/oxsteedCreditPendingActionService');
// Phase 7 (gap 10): compensated dispute resolutions.
const { resolveDisputeWithCompensation, issueProvisionalCredit } = require('../services/oxsteedCreditDisputeService');
// Group 13 Slice 4e (674, D-371/D-372/D-373/D-374): customer dispute evidence.
const {
  submitDisputeEvidence,
  listDisputeEvidenceForCustomer,
  listDisputeEvidenceForAdmin,
  downloadDisputeEvidenceFile,
} = require('../services/oxsteedCreditDisputeEvidenceService');
const {
  listPartners,
  listAdminCustomerCreditAccounts,
  getAdminCustomerCreditAccount,
  listAdminCreditTransactions,
  getAdminCreditTransaction,
  registerPartner,
  transitionPartner,
  listAgreements,
  listEntitlements,
  listSettlements,
  listReconciliationRuns,
  createSettlement,
  transitionSettlement,
  reconcileCreditLedger,
  createAgreement,
  transitionAgreement,
  upsertEntitlement,
  bulkUpsertEntitlements,
  MAX_BULK_ENTITLEMENTS,
  listCreditAuditEvents,
  retryCreditNotification,
} = require('../services/oxsteedCreditAdminService');
const {
  getPartnerLedger,
  listPartnerFundingRecords,
} = require('../services/oxsteedCreditPartnerLedgerService');
const {
  calculateQuotedTargetAmount,
  createLiveRateCurrencyQuote,
  getCurrencyQuote,
  convertCustomerCredit,
} = require('../services/oxsteedCreditCurrencyConversionService');
const { getFxQuote } = require('../services/fxRateProvider');
const {
  listExternalReconciliationRuns,
  triggerExternalReconciliation,
} = require('../services/oxsteedCreditExternalReconciliation');
const {
  applyForCreditParticipation,
  enrollParticipant,
  getParticipant,
  listMyParticipants,
  listBusinessCreditRevenue,
  listParticipants,
  countParticipants,
} = require('../services/oxsteedCreditParticipantService');
const {
  NOTIFICATION_WORKER_NAME,
  STALE_AFTER_MINUTES,
  DAILY_WORKER_STALE_AFTER_MINUTES,
  NOTIFICATION_BACKLOG_STALE_AFTER_MINUTES,
  WORKER_NAMES_SQL,
  FAST_WORKER_NAMES_SQL,
} = require('../services/oxsteedCreditWorkerConfig');

function normalizeString(value, max = 255) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

const MAX_ADMIN_CREDIT_EXPORT_ROWS = 5000;

const MEDIA_CREATOR_DISPUTE_REFERENCE_TYPES = Object.freeze([
  'media_creator_tip',
  'media_creator_sponsorship',
  'media_post_boost',
]);

// F-15: the shared hardened helper (hidden-lead and control-character aware).
const csvCell = require('../utils/csv').csvQuotedCell;

function parseUuid(value, fieldName) {
  const normalized = normalizeString(value, 80);
  if (!normalized || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    throw new AppError(`Invalid ${fieldName}`, 400, `invalid_${fieldName}`);
  }
  return normalized;
}

function parsePositiveInt(value, fieldName) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new AppError(`Invalid ${fieldName}`, 400, `invalid_${fieldName}`);
  return parsed;
}

function parseBoolean(value, fieldName) {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new AppError(`Invalid ${fieldName}`, 400, `invalid_${fieldName}`);
}

function getIdempotencyKey(req) {
  return normalizeString(req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key, 160);
}

/**
 * Phase 7 (gap 9): maker-checker. The requesting admin (maker) queues a
 * pending action; a different admin (checker) approves or rejects it via
 * POST /super/oxsteed-credit/pending-actions/:id/decision. There is no
 * amount or environment bypass: every money movement requires a distinct
 * checker. Returns the service result: { executed, pendingAction, result,
 * replayed }.
 */
async function requestMoneyMovement(req, actionType, payload) {
  // Auth audit item 11: every dedicated maker route funnels through here,
  // so this is the single maker-side choke point. Verify a fresh step-up
  // challenge before queueing any money intent. Challenges are single-use,
  // so this must run exactly once per request: the generic pending-actions
  // endpoint no longer verifies on its own and relies on this call.
  // Domain 6 finding 5 (2026-11-13): the three amount-less credit-policy
  // PUTs in routes/admin.js (fee-schedule, reserve-policies,
  // restaurant-conversion-policies) verify the same
  // pending_action_request challenge in-handler instead of funneling
  // through here; the choke point is the verification, wherever it runs.
  // Auth audit item 6: bind to the payload amount when the intent
  // carries one (loads, adjustments, refunds); intents without a single
  // amount keep the legacy unbound challenge.
  const makerPayloadAmount = Number(
    payload?.amountCents
      ?? payload?.amount_cents
      ?? payload?.compensationCents
      ?? payload?.compensation_cents
      ?? payload?.sourceAmountMinorUnits
      ?? payload?.source_amount_minor_units,
  );
  await verifyStepupChallenge({
    challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
    actorUserId: req.user?.id || null,
    actionType: 'pending_action_request',
    code: req.body?.stepupCode || req.body?.stepup_code,
    ...(Number.isSafeInteger(makerPayloadAmount) && makerPayloadAmount > 0
      ? { expectedAmountCents: makerPayloadAmount }
      : {}),
  });
  return requestPendingAction({
    actionType,
    payload: payload || {},
    requestedBy: req.user.id,
    idempotencyKey: getIdempotencyKey(req),
    requestIp: req.ip || null,
    correlationId: req.correlationId || req.get('X-Request-ID') || null,
  });
}

/**
 * Sends a maker-checker result: 202 with the pending receipt when queued,
 * 200 when the identical in-flight request is replayed, or the execution
 * result when the movement executed. A replay of a terminal (approved /
 * rejected / expired) action returns 409 so the client cannot misread a
 * dead intent as a fresh receipt (ADM-081/ADM-116).
 */
function sendMoneyMovementResult(res, result, executedStatus = 201) {
  if (result.executed) {
    const executedReplayed = Boolean(result.result && result.result.replayed);
    return res.status(executedReplayed ? 200 : executedStatus).json(result.result);
  }
  if (result.replayed && result.terminalReplay) {
    return res.status(409).json({
      error: `This request was already ${result.pendingAction?.status || 'decided'}; queue a new pending action instead of reusing the idempotency key.`,
      code: 'credit_pending_action_terminal_replay',
      pendingAction: result.pendingAction,
      replayed: true,
    });
  }
  return res.status(result.replayed ? 200 : 202).json({
    pendingAction: result.pendingAction,
    replayed: Boolean(result.replayed),
  });
}

function getRequestContext(req) {
  return {
    actorUserId: req.user?.id || null,
    correlationId: req.correlationId || req.get('X-Request-ID') || null,
    requestIp: req.ip || null,
    metadata: { source: 'api', requestPath: req.path },
  };
}

function formatCustomerCreditMutationResult(result) {
  if (!result || typeof result !== 'object') return result;

  const safeResult = { ...result };
  if (safeResult.hold && typeof safeResult.hold === 'object') {
    const { idempotencyKey, ...safeHold } = safeResult.hold;
    safeResult.hold = safeHold;
  }
  if (safeResult.transaction && typeof safeResult.transaction === 'object') {
    const transaction = safeResult.transaction;
    safeResult.transaction = {
      id: transaction.id,
      transactionType: transaction.transactionType,
      status: transaction.status,
      amountCents: transaction.amountCents,
      currencyCode: transaction.currencyCode,
      referenceType: transaction.referenceType || null,
      referenceId: transaction.referenceId || null,
      description: transaction.description || null,
      postedAt: transaction.postedAt || null,
      createdAt: transaction.createdAt || null,
      replayed: Boolean(transaction.replayed),
    };
  }
  return safeResult;
}

async function resolveHomeCurrency(userId) {
  try {
    const { verifiedCountry } = require('../services/access/featureRegistry');
    const { currencyForCountry } = require('../services/creditCurrencyResolver');
    const verified = await verifiedCountry(userId);
    return { currencyCode: currencyForCountry(verified?.country), country: verified?.country || null, source: verified?.source || null };
  } catch {
    return { currencyCode: null, country: null, source: null };
  }
}

async function getMyAccount(req, res, next) {
  try {
    // G13R-A2 (D-2088): no USD default and no mint on read. An
    // explicit currency reads that wallet or null; no currency
    // reads the existing wallet and reports the verified-country
    // currency so a first view can offer the right top-up.
    const requested = normalizeString(req.query.currencyCode || req.query.currency_code, 8);
    const home = requested ? null : await resolveHomeCurrency(req.user.id);
    const account = await getCustomerCreditAccount(req.user.id, requested || null);
    res.json({
      name: 'OxSteed Credit',
      account,
      currencyCode: account?.currencyCode || requested || home?.currencyCode || null,
      country: home?.country || null,
    });
  } catch (error) {
    next(error);
  }
}

async function convertMyCredit(req, res, next) {
  try {
    const result = await convertCustomerCredit({
      customerId: req.user.id,
      quoteId: req.body?.quoteId || req.body?.quote_id,
      sourceAmountMinorUnits: req.body?.sourceAmountMinorUnits ?? req.body?.source_amount_minor_units,
      idempotencyKey: getIdempotencyKey(req),
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
      metadata: req.body?.metadata,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function getMyCreditLimits(req, res, next) {
  try {
    const requestedLimitsCurrency = normalizeString(req.query.currencyCode || req.query.currency_code, 8);
    const limitsAccount = requestedLimitsCurrency ? null : await getCustomerCreditAccount(req.user.id);
    const limitsHome = requestedLimitsCurrency || limitsAccount ? null : await resolveHomeCurrency(req.user.id);
    // SWEEP14C-1 (D-2096): no USD fallback. Requested, then the existing
    // wallet, then the verified-country currency; none known fails
    // closed asking for an explicit currencyCode.
    const limitsCurrency = requestedLimitsCurrency || limitsAccount?.currencyCode || limitsHome?.currencyCode || null;
    if (!limitsCurrency) {
      throw new AppError(
        'A currencyCode is required: no existing OxSteed Credit account names one',
        400,
        'credit_currency_required',
      );
    }
    const limits = await getCustomerCreditLimitSummary(req.user.id, limitsCurrency);
    res.json({ limits });
  } catch (error) {
    next(error);
  }
}

async function getMyAccounts(req, res, next) {
  try {
    res.json({ accounts: await listCustomerCreditAccounts(req.user.id) });
  } catch (error) {
    next(error);
  }
}

async function getMyCreditStatus(req, res, next) {
  try {
    res.json({
      credit: {
        ...(await getCustomerCreditRailStatus()),
        supportedCurrencies: SUPPORTED_CREDIT_CURRENCIES,
        currencyMetadata: SUPPORTED_CREDIT_CURRENCY_META,
      },
    });
  } catch (error) {
    next(error);
  }
}

async function listMyHolds(req, res, next) {
  try {
    res.json(await listCustomerCreditHolds(req.user.id, {
      currencyCode: req.query.currencyCode || req.query.currency_code,
      status: req.query.status || 'active',
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    }));
  } catch (error) {
    next(error);
  }
}

async function getEligiblePartners(req, res, next) {
  try {
    const partners = await listEligiblePartners({
      customerId: req.user.id,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      city: req.query.city,
      state: req.query.state,
      postalCode: req.query.postalCode || req.query.postal_code,
      country: req.query.country,
      orderType: req.query.orderType || req.query.order_type,
      search: req.query.search,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    });
    res.json(partners);
  } catch (error) {
    next(error);
  }
}

function parseQueryList(value) {
  const values = Array.isArray(value) ? value : String(value || '').split(',');
  return values.map((entry) => String(entry).trim()).filter(Boolean).slice(0, 100);
}

async function getCustomerEligibility(req, res, next) {
  try {
    const result = await getCustomerCreditEligibility({
      customerId: req.user.id,
      restaurantId: req.query.restaurantId || req.query.restaurant_id,
      amountCents: req.query.amountCents || req.query.amount_cents,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      orderType: req.query.orderType || req.query.order_type,
      categories: parseQueryList(req.query.categories || req.query.category),
      menuItemIds: parseQueryList(req.query.menuItemIds || req.query.menu_item_ids),
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

const {
  requestIdentityVerification,
  getCustomerVerificationTier,
  getCustomerLatestVerification,
  TIER1_TOPUP_MAX_CENTS: CUSTOMER_TIER1_MAX,
  TIER2_TOPUP_MAX_CENTS: CUSTOMER_TIER2_MAX,
} = require('../services/identityVerificationService');

/**
 * GET /api/oxsteed-credit/identity-verification
 * Current verification tier and per-tier fiat funding limits.
 * P3-10-F05: also returns the newest verification row so the client can
 * render pending/rejected state and offer the appeal path.
 */
async function getMyIdentityVerification(req, res, next) {
  try {
    const client = await pool.connect();
    try {
      const tier = await getCustomerVerificationTier(client, req.user.id);
      const latest = await getCustomerLatestVerification(client, req.user.id);
      res.json({
        ...tier,
        tierLimitsCents: { tier1: CUSTOMER_TIER1_MAX, tier2: CUSTOMER_TIER2_MAX },
        latestVerification: latest,
      });
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/oxsteed-credit/identity-verification
 * Open a verification request (manual review queue). Body: { requestedTier, providerName }.
 *
 * P3-10-F06: the Didit auto-grant tier path was dead code because this
 * handler never passed providerName, so requestIdentityVerification always
 * fell back to 'manual_review'. The provider name is now allow-listed from
 * the request body (default 'didit'): customers with a verified, unexpired
 * Didit identity are auto-granted tier 2 with no human review, everyone
 * else falls through to the manual review queue inside the didit provider.
 */
const IDENTITY_VERIFICATION_PROVIDERS = new Set(['didit', 'manual_review']);
async function requestMyIdentityVerification(req, res, next) {
  try {
    const requestedProvider = req.body?.providerName ?? req.body?.provider_name;
    const providerName = IDENTITY_VERIFICATION_PROVIDERS.has(requestedProvider)
      ? requestedProvider
      : 'didit';
    const result = await requestIdentityVerification({
      customerId: req.user.id,
      requestedTier: req.body?.requestedTier ?? req.body?.requested_tier ?? 2,
      providerName,
      actorUserId: req.user.id,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function appealMyIdentityVerification(req, res, next) {
  try {
    const result = await requestIdentityVerificationAppeal({
      verificationId: req.params.id,
      customerId: req.user.id,
      reason: req.body?.reason,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function getMyTransactions(req, res, next) {
  try {
    const transactions = await listCustomerCreditTransactions(req.user.id, {
      limit: req.query.limit,
      offset: req.query.offset,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      includePagination: true,
    });
    res.json(transactions);
  } catch (error) {
    next(error);
  }
}

async function getMyStatement(req, res, next) {
  try {
    const statement = await getCustomerCreditStatement(req.user.id, {
      from: req.query.from,
      to: req.query.to,
      limit: req.query.limit,
      offset: req.query.offset,
      currencyCode: req.query.currencyCode || req.query.currency_code,
    });
    res.json({ statement });
  } catch (error) {
    next(error);
  }
}

async function getMyStatementPeriods(req, res, next) {
  try {
    const periods = await getCustomerCreditStatementPeriods(req.user.id, {
      currencyCode: req.query.currencyCode || req.query.currency_code,
    });
    res.json({ periods });
  } catch (error) {
    next(error);
  }
}

async function getMyAccountDetails(req, res, next) {
  try {
    // SWEEP14C-1 (D-2096): same derivation as limits/account reads, no
    // USD default on a bare call. Requested, then the existing wallet,
    // then the verified-country currency; none known fails closed.
    const requestedDetailsCurrency = normalizeString(req.query.currencyCode || req.query.currency_code, 8);
    const detailsAccount = requestedDetailsCurrency ? null : await getCustomerCreditAccount(req.user.id);
    const detailsHome = requestedDetailsCurrency || detailsAccount ? null : await resolveHomeCurrency(req.user.id);
    const detailsCurrency = requestedDetailsCurrency || detailsAccount?.currencyCode || detailsHome?.currencyCode || null;
    if (!detailsCurrency) {
      throw new AppError(
        'A currencyCode is required: no existing OxSteed Credit account names one',
        400,
        'credit_currency_required',
      );
    }
    const details = await getCustomerCreditAccountDetails(req.user.id, {
      currencyCode: detailsCurrency,
    });
    res.json({ details });
  } catch (error) {
    next(error);
  }
}

// Credit redesign (D-797/D-803): the downloadable account letter. The
// caller proves a fresh 'account_letter' step-up challenge first (issued
// by POST /money-out/stepup-challenges); the service verifies it, writes
// the audit row, and returns the letter text. The download moves no money.
async function downloadMyAccountLetter(req, res, next) {
  try {
    if (!hasCreditWalletCapability(req.user.role)) {
      throw new AppError('Only Credit wallet accounts can download an account letter', 403, 'credit_account_letter_customer_only');
    }
    // Sweep C-1: no USD default. Same derivation as the SWEEP14C-1
    // (D-2096) account reads: requested, then the existing wallet,
    // then the verified-country currency; none known fails closed
    // asking for an explicit currencyCode.
    const requestedLetterCurrency = normalizeString(
      req.body?.currencyCode || req.body?.currency_code || req.query.currencyCode || req.query.currency_code, 8,
    );
    const letterAccount = requestedLetterCurrency ? null : await getCustomerCreditAccount(req.user.id);
    const letterHome = requestedLetterCurrency || letterAccount ? null : await resolveHomeCurrency(req.user.id);
    const letterCurrency = requestedLetterCurrency || letterAccount?.currencyCode || letterHome?.currencyCode || null;
    if (!letterCurrency) {
      throw new AppError(
        'A currencyCode is required: no existing OxSteed Credit account names one',
        400,
        'credit_currency_required',
      );
    }
    const { filename, text } = await issueAccountLetter({
      customerId: req.user.id,
      currencyCode: letterCurrency,
      locale: creditLocaleFromHeader(req.get('Accept-Language')),
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      code: req.body?.stepupCode || req.body?.stepup_code,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.set({
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.send(text);
  } catch (error) {
    next(error);
  }
}

async function downloadMyStatement(req, res, next) {
  try {
    const statement = await getCustomerCreditStatement(req.user.id, {
      from: req.query.from,
      to: req.query.to,
      // A download is intentionally bounded to the server-side statement cap.
      limit: MAX_STATEMENT_EXPORT_ROWS,
      offset: 0,
      maxRows: MAX_STATEMENT_EXPORT_ROWS,
      currencyCode: req.query.currencyCode || req.query.currency_code,
    });
    if (statement.hasMore) {
      throw new AppError('Statement is too large to export in one file; narrow the date range', 409, 'credit_statement_export_too_large');
    }
    const filename = `oxsteed-credit-statement-${statement.period.from}-${statement.period.to}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.send(customerCreditStatementCsv(statement, { locale: creditLocaleFromHeader(req.get('Accept-Language')) }));
  } catch (error) {
    next(error);
  }
}

async function downloadAdminCustomerStatement(req, res, next) {
  try {
    const customerId = parseUuid(req.params.customerId, 'customerId');
    const statement = await getCustomerCreditStatement(customerId, {
      from: req.query.from,
      to: req.query.to,
      limit: MAX_STATEMENT_EXPORT_ROWS,
      offset: 0,
      maxRows: MAX_STATEMENT_EXPORT_ROWS,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      requireActiveOwner: false,
    });
    if (statement.hasMore) {
      throw new AppError('Statement is too large to export in one file; narrow the date range', 409, 'credit_statement_export_too_large');
    }
    const filename = `oxsteed-credit-customer-${customerId}-statement-${statement.period.from}-${statement.period.to}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.send(customerCreditStatementCsv(statement, { locale: creditLocaleFromHeader(req.get('Accept-Language')) }));
  } catch (error) {
    next(error);
  }
}

async function getMyTransaction(req, res, next) {
  try {
    const transactionId = parseUuid(req.params.transactionId, 'transactionId');
    res.json(await getCustomerCreditTransaction(req.user.id, transactionId, req.query.currencyCode || req.query.currency_code));
  } catch (error) {
    next(error);
  }
}

async function createMyHold(req, res, next) {
  try {
    const partnerId = parsePositiveInt(req.body?.partnerId || req.body?.partner_id, 'partnerId');
    const result = await createCreditHold({
      customerId: req.user.id,
      partnerId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      idempotencyKey: getIdempotencyKey(req),
      ...getRequestContext(req),
      orderType: req.body?.orderType || req.body?.order_type,
      category: req.body?.category,
      menuItemId: req.body?.menuItemId || req.body?.menu_item_id,
      city: req.body?.city,
      state: req.body?.state,
      postalCode: req.body?.postalCode || req.body?.postal_code,
      country: req.body?.country,
      purpose: req.body?.purpose,
      referenceType: req.body?.referenceType || req.body?.reference_type,
      referenceId: req.body?.referenceId || req.body?.reference_id,
      expiresAt: req.body?.expiresAt || req.body?.expires_at,
    });
    res.status(result.replayed ? 200 : 201).json(formatCustomerCreditMutationResult(result));
  } catch (error) {
    next(error);
  }
}

async function releaseMyHold(req, res, next) {
  try {
    const holdId = parseUuid(req.params.holdId, 'holdId');
    const result = await releaseCreditHold({
      customerId: req.user.id,
      holdId,
      ...getRequestContext(req),
      reason: req.body?.reason,
    });
    res.json(formatCustomerCreditMutationResult(result));
  } catch (error) {
    next(error);
  }
}

// Group 13, item 670 (D-367): one-click re-authorization from an expired
// hold. Same amount and restaurant, fresh hold, same gates as a fresh
// authorization — the service replays the expired hold through the
// existing hold-creation path.
async function reauthorizeMyHold(req, res, next) {
  try {
    const holdId = parseUuid(req.params.holdId, 'holdId');
    const result = await reauthorizeCreditHold({
      customerId: req.user.id,
      holdId,
      ...getRequestContext(req),
    });
    res.status(result.replayed ? 200 : 201).json(formatCustomerCreditMutationResult(result));
  } catch (error) {
    next(error);
  }
}

async function adminCaptureHold(req, res, next) {
  try {
    const holdId = parseUuid(req.params.holdId, 'holdId');
    const result = await requestMoneyMovement(req, 'credit_hold_capture', {
      holdId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      orderType: req.body?.orderType || req.body?.order_type,
      category: req.body?.category,
      categories: req.body?.categories,
      menuItemId: req.body?.menuItemId || req.body?.menu_item_id,
      menuItemIds: req.body?.menuItemIds || req.body?.menu_item_ids,
      city: req.body?.city,
      state: req.body?.state,
      postalCode: req.body?.postalCode || req.body?.postal_code,
      country: req.body?.country,
      referenceType: req.body?.referenceType || req.body?.reference_type,
      referenceId: req.body?.referenceId || req.body?.reference_id,
      description: req.body?.description,
      reason: req.body?.reason,
      metadata: { source: 'super_admin_api', ...(req.body?.metadata || {}) },
    });
    if (result.executed && result.result?.expired) {
      return res.status(409).json({ ...result.result, code: 'credit_hold_expired' });
    }
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

// Transfer recipient lookup (admin-ops audit item 4): resolve a pasted
// customer id to a display name BEFORE the sender confirms, so a
// valid-but-wrong UUID is human-checkable. Authenticated customer route
// only (see routes/oxsteedCredit.js); the id itself is the capability, the
// same id the transfer POST already accepts. Returns the name only, never
// an email address, and only for active customer accounts, mirroring the
// recipient check inside transferCredit.
async function lookupTransferRecipient(req, res, next) {
  try {
    const customerId = parseUuid(req.params.customerId, 'customerId');
    const { rows: [row] } = await pool.query(
      `SELECT id, first_name, last_name FROM users
        WHERE id = $1 AND role IN ('customer','helper','helper_pro','broker') AND is_active = TRUE AND deleted_at IS NULL LIMIT 1`,
      [customerId],
    );
    if (!row) {
      throw new AppError('Recipient customer was not found', 404, 'credit_recipient_not_found');
    }
    const displayName = [row.first_name, row.last_name].filter(Boolean).join(' ').trim();
    res.json({
      recipient: {
        customerId: String(row.id),
        displayName: displayName || null,
      },
    });
  } catch (error) {
    next(error);
  }
}

// Credit redesign (D-798): resolve a transfer recipient by account number
// or by card number (a scanned card or QR code carries the same 16-digit
// number), so the Send drawer accepts more than a pasted customer UUID.
// Email-audit batch A4 (D-1003): member code joins them, so the 8-digit
// code the Send hint tells users to ask for finally resolves.
// Exactly one identifier is accepted; an unresolvable identifier is a
// 404 with the same code as the UUID lookup, never a guessed recipient.
async function resolveMyTransferRecipient(req, res, next) {
  try {
    const accountNumber = req.body?.accountNumber || req.body?.account_number || null;
    const cardNumber = req.body?.cardNumber || req.body?.card_number || null;
    const memberCode = req.body?.memberCode || req.body?.member_code || null;
    const provided = [accountNumber, cardNumber, memberCode].filter(Boolean).length;
    if (provided !== 1) {
      throw new AppError('Provide exactly one of accountNumber, cardNumber, or memberCode', 400, 'credit_recipient_identifier_required');
    }
    const recipient = accountNumber
      ? await resolveTransferRecipientByAccountNumber(accountNumber)
      : cardNumber
        ? await resolveTransferRecipientByCardNumber(cardNumber)
        : await resolveTransferRecipientByMemberCode(memberCode);
    if (!recipient) {
      throw new AppError('Recipient customer was not found', 404, 'credit_recipient_not_found');
    }
    res.json({ recipient });
  } catch (error) {
    next(error);
  }
}

async function transferMyCredit(req, res, next) {
  try {
    if (!hasCreditWalletCapability(req.user.role)) {
      throw new AppError('Only Credit wallet accounts can transfer OxSteed Credit', 403, 'credit_transfer_customer_only');
    }
    const recipientCustomerId = parseUuid(req.body?.recipientCustomerId || req.body?.recipient_customer_id, 'recipientCustomerId');
    // Phase 6 (gap 6): large transfers require a fresh step-up challenge,
    // verified before any persistent side effect (same bar as top-ups).
    if (amountRequiresStepup(req.body?.amountCents ?? req.body?.amount_cents)) {
      await verifyStepupChallenge({
        challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
        actorUserId: req.user.id,
        actionType: 'customer_transfer',
        code: req.body?.stepupCode || req.body?.stepup_code,
        // Auth audit item 6: bind to the transfer amount.
        expectedAmountCents: req.body?.amountCents ?? req.body?.amount_cents,
      });
    }
    const result = await transferCredit({
      senderCustomerId: req.user.id,
      recipientCustomerId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      expectedFeeCents:req.body?.expectedFeeCents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      idempotencyKey: getIdempotencyKey(req),
      ...getRequestContext(req),
      referenceType: 'customer_transfer',
      referenceId: normalizeString(req.body?.referenceId || req.body?.reference_id, 160),
      description: req.body?.description,
    });
    res.status(result.replayed ? 200 : 201).json(formatCustomerCreditMutationResult(result));
  } catch (error) {
    next(error);
  }
}

async function openMyDispute(req, res, next) {
  try {
    const transactionId = parseUuid(req.body?.transactionId || req.body?.transaction_id, 'transactionId');
    const result = await openCreditDispute({
      customerId: req.user.id,
      transactionId,
      reasonCode: req.body?.reasonCode || req.body?.reason_code,
      description: req.body?.description,
      actorUserId: req.user.id,
      idempotencyKey: getIdempotencyKey(req),
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function listMyDisputes(req, res, next) {
  try {
    res.json(await listCreditDisputes({
      customerId: req.user.id,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    }));
  } catch (error) {
    next(error);
  }
}

// Group 13 Slice 4e (674): the customer lists the evidence on their own
// dispute. Ownership is enforced in the service (404 for anyone else's
// dispute, indistinguishable from a missing one).
async function listMyDisputeEvidence(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    res.json(await listDisputeEvidenceForCustomer({ disputeId, customerId: req.user.id }));
  } catch (error) {
    next(error);
  }
}

// Group 13 Slice 4e (674): the customer attaches a note and/or one file to
// their own open dispute. The file arrives via multer (memory storage, see
// routes/oxsteedCredit.js); the service enforces ownership, the open-dispute
// window, size/type limits, and idempotency.
async function submitMyDisputeEvidence(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    const result = await submitDisputeEvidence({
      disputeId,
      customerId: req.user.id,
      note: req.body?.note,
      file: req.file || null,
      idempotencyKey: getIdempotencyKey(req),
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

// Group 13 Slice 4e (674, D-374): the agent working the case reads the
// customer's evidence. The route carries requireSuperAdmin; the service
// only checks the dispute exists.
async function listAdminDisputeEvidence(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    res.json(await listDisputeEvidenceForAdmin({ disputeId }));
  } catch (error) {
    next(error);
  }
}

// Group 13 Slice 4e (674, D-371): stream one evidence file to its owner.
// The signed URL (exp + sig) is verified in the service before the row is
// read; the caller's session must also own the dispute.
async function downloadMyDisputeEvidence(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    const evidenceId = parseUuid(req.params.evidenceId, 'evidenceId');
    const file = await downloadDisputeEvidenceFile({
      disputeId,
      evidenceId,
      customerId: req.user.id,
      isAdmin: false,
      exp: req.query.exp,
      sig: req.query.sig,
      req,
    });
    res.set({
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${String(file.filename).replace(/["\r\n]/g, '')}"`,
      'Cache-Control': 'private, no-store',
    });
    if (file.sizeBytes !== null) res.set('Content-Length', String(file.sizeBytes));
    file.stream.on('error', next);
    if (file.authenticatedShadow) {
      // A closed/aborted response must release the bounded decrypt slot,
      // even if the consumer never drains the authenticated stream.
      if (res.destroyed) { file.stream.destroy(); return; }
      res.once('close', () => file.stream.destroy());
    }
    file.stream.pipe(res);
  } catch (error) {
    next(error);
  }
}

// Group 13 Slice 4e (674, D-371/D-374): the agent's download of the same
// file. requireSuperAdmin on the route; the service verifies the signed URL.
async function downloadAdminDisputeEvidence(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    const evidenceId = parseUuid(req.params.evidenceId, 'evidenceId');
    const file = await downloadDisputeEvidenceFile({
      disputeId,
      evidenceId,
      customerId: null,
      isAdmin: true,
      exp: req.query.exp,
      sig: req.query.sig,
      req,
    });
    res.set({
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${String(file.filename).replace(/["\r\n]/g, '')}"`,
      'Cache-Control': 'private, no-store',
    });
    if (file.sizeBytes !== null) res.set('Content-Length', String(file.sizeBytes));
    file.stream.on('error', next);
    if (file.authenticatedShadow) {
      // A closed/aborted response must release the bounded decrypt slot,
      // even if the consumer never drains the authenticated stream.
      if (res.destroyed) { file.stream.destroy(); return; }
      res.once('close', () => file.stream.destroy());
    }
    file.stream.pipe(res);
  } catch (error) {
    next(error);
  }
}

async function adminLoadCredit(req, res, next) {
  try {
    const customerId = parseUuid(req.params.customerId, 'customerId');
    const referenceId = normalizeString(req.body?.referenceId || req.body?.reference_id || req.body?.fundingReference, 160);
    if (!referenceId) throw new AppError('A funding reference is required for an administrative credit load', 400, 'credit_funding_reference_required');
    // Cheap validation stays before the compliance gate so 400s never touch the DB.
    if (!normalizeString(req.body?.reason, 500)) throw new AppError('A reason is required for administrative credit loads', 400, 'credit_load_reason_required');
    // Phase 5: admin loads are fiat funding too, so they pass through the
    // same compliance choke point as Stripe top-ups (identity tier +
    // sanctions screening), recorded as fundingMethod 'admin_load'.
    await evaluateFundingCompliance({
      customerId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      fundingMethod: 'admin_load',
      actorUserId: req.user.id,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    const result = await requestMoneyMovement(req, 'credit_load', {
      customerId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      reason: req.body?.reason,
      referenceId,
      metadata: { source: 'super_admin_api', fundingReference: referenceId },
    });
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

async function adminAdjustCredit(req, res, next) {
  try {
    const customerId = parseUuid(req.params.customerId, 'customerId');
    const direction = req.body?.direction;
    const referenceId = normalizeString(req.body?.referenceId || req.body?.reference_id, 160);
    // A funding/case reference is required for both directions: credits and
    // debits both move real customer balances and must be traceable.
    if (!referenceId) {
      throw new AppError('A funding reference is required for an administrative credit adjustment', 400, 'credit_funding_reference_required');
    }
    // P3-10-F01 (auth audit item 2): admin adjustments move real customer
    // balances in both directions, so they pass through the same funding
    // compliance choke point as admin loads (identity tier + sanctions
    // screening), recorded as fundingMethod 'admin_adjustment'. Any
    // compliance uncertainty fails closed here, before the intent is
    // queued; the checker re-evaluates at approval time.
    await evaluateFundingCompliance({
      customerId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      fundingMethod: 'admin_adjustment',
      actorUserId: req.user.id,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    const result = await requestMoneyMovement(req, 'credit_adjustment', {
      customerId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      direction,
      reason: req.body?.reason,
      referenceId,
      metadata: { source: 'super_admin_api', ...(req.body?.metadata || {}) },
    });
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

async function refundAdminCredit(req, res, next) {
  try {
    const purchaseTransactionId = parseUuid(req.params.transactionId, 'transactionId');
    // Validate at the boundary before queueing: the reason is required for
    // the audit trail whether the refund executes now or at approval time.
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new AppError('A reason is required to refund a credit transaction', 400, 'credit_refund_reason_required');
    const result = await requestMoneyMovement(req, 'credit_refund', {
      purchaseTransactionId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      reason,
      metadata: { source: 'super_admin_api', ...(req.body?.metadata || {}) },
    });
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

async function adminUpdateCreditAccountStatus(req, res, next) {
  try {
    const customerId = parseUuid(req.params.customerId, 'customerId');
    // ADM-082: suspending/reactivating/closing a wallet locks or unlocks
    // customer funds; require a fresh step-up challenge.
    await requireAdminStepup(req, 'credit_account_status_update');
    const result = await updateCustomerCreditAccountStatus({ customerId, status: req.body?.status, currencyCode: req.body?.currencyCode || req.body?.currency_code, actorUserId: req.user.id, reason: req.body?.reason, correlationId: req.correlationId || req.get('X-Request-ID') || null, requestIp: req.ip || null });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function listAdminDisputes(req, res, next) {
  try {
    const partnerId = req.query.partnerId || req.query.partner_id
      ? parsePositiveInt(req.query.partnerId || req.query.partner_id, 'partnerId')
      : undefined;
    const mediaOnly = req.query.mediaOnly === undefined ? false : parseBoolean(req.query.mediaOnly, 'mediaOnly');
    const result = await listCreditDisputes({
      partnerId,
      status: req.query.status,
      referenceTypes: mediaOnly ? MEDIA_CREATOR_DISPUTE_REFERENCE_TYPES : undefined,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function downloadAdminCreditDisputes(req, res, next) {
  try {
    // E04: heavy exports run under the 'exports' workload budget so they
    // cannot starve the web tier (fail closed with 503 on exhaustion).
    await withDbBudget('exports', async () => {
      const partnerId = req.query.partnerId || req.query.partner_id
        ? parsePositiveInt(req.query.partnerId || req.query.partner_id, 'partnerId')
        : undefined;
      const options = {
        partnerId,
        status: req.query.status,
        referenceTypes: req.query.mediaOnly === undefined || !parseBoolean(req.query.mediaOnly, 'mediaOnly')
          ? undefined
          : MEDIA_CREATOR_DISPUTE_REFERENCE_TYPES,
        limit: 250,
        offset: 0,
        includePagination: true,
      };
      const disputes = [];
      let page = await listCreditDisputes(options);
      disputes.push(...page.disputes);
      while (page.pagination.hasMore && disputes.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
        page = await listCreditDisputes({ ...options, offset: page.pagination.nextOffset || disputes.length });
        disputes.push(...page.disputes);
      }
      if (page.pagination.hasMore) {
        throw new AppError('Credit dispute export is too large; narrow the filters first', 409, 'credit_dispute_export_too_large', {
          maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
        });
      }
      const headers = ['Dispute ID', 'Opened at', 'Updated at', 'Status', 'Reason', 'Description', 'Resolution', 'Customer ID', 'Partner ID', 'Restaurant', 'Transaction ID', 'Transaction type', 'Reference type', 'Reference ID', 'Amount (cents)', 'Currency', 'Posted at', 'Opened by', 'Resolved by', 'Resolved at'];
      const lines = [headers.map(csvCell).join(',')];
      disputes.forEach((dispute) => {
        lines.push([
          dispute.id,
          dispute.openedAt,
          dispute.updatedAt,
          dispute.status,
          dispute.reasonCode,
          dispute.description,
          dispute.resolution,
          dispute.customerId,
          dispute.partnerId,
          dispute.restaurantName,
          dispute.transactionId,
          dispute.transactionType,
          dispute.referenceType,
          dispute.referenceId,
          dispute.amountCents,
          dispute.currencyCode,
          dispute.postedAt,
          dispute.openedBy,
          dispute.resolvedBy,
          dispute.resolvedAt,
        ].map(csvCell).join(','));
      });
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="oxsteed-credit-disputes-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Cache-Control': 'no-store',
      });
      res.send(`\ufeff${lines.join('\r\n')}\r\n`);
      }); // withDbBudget('exports')
  } catch (error) {
    next(error);
  }
}

async function resolveAdminDispute(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    const rawStatus = req.body?.status;
    // Phase 7 (gap 10): compensated resolutions. The legacy 'resolved'
    // status maps to 'resolved_merchant' (resolution against the customer
    // claim without compensation); the new statuses are resolved_customer
    // (with optional compensation) and resolved_merchant. Disputes are
    // never auto-resolved in the customer's favor.
    const decision = rawStatus === 'resolved' ? 'resolved_merchant' : rawStatus;
    // Review P2-1-F07: resolutions (and their compensation legs) are money
    // movement: they queue as a pending action for a different admin to
    // decide instead of executing immediately.
    const result = await requestMoneyMovement(req, 'credit_dispute_resolve', {
      disputeId,
      decision,
      reason: req.body?.resolution || req.body?.reason,
      compensationCents: req.body?.compensationCents ?? req.body?.compensation_cents ?? 0,
    });
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/disputes/:disputeId/provisional-credit
 * Maker endpoint: queue provisional credit for checker approval while a
 * dispute is in_review. The dispute stays open; the cumulative provisional
 * total is tracked on the dispute and reduces the final-resolution
 * compensation cap. Review P2-1-F07: this used to execute immediately.
 */
async function issueAdminProvisionalCredit(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    const result = await requestMoneyMovement(req, 'credit_dispute_provisional_credit', {
      disputeId,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      reason: req.body?.reason,
    });
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/disputes/:disputeId/resend-results-notice
 * Domain 8 #4: the results notice used to be stamped sent even when the
 * email failed, with no resend path. A super admin re-sends it here; the
 * service stamps only on success and the sweep retries the rest.
 */
async function resendAdminDisputeResultsNotice(req, res, next) {
  try {
    const disputeId = parseUuid(req.params.disputeId, 'disputeId');
    const { resendResultsNotice } = require('../services/creditCompliance/disputeSlaService');
    res.json(await resendResultsNotice({ disputeId, actorUserId: req.user.id }));
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/cashout-disputes/:cashoutDisputeId/resend-results-notice
 * Same resend for helper cash-out disputes.
 */
async function resendAdminCashoutDisputeResultsNotice(req, res, next) {
  try {
    const cashoutDisputeId = parsePositiveInt(req.params.cashoutDisputeId, 'cashoutDisputeId');
    const { resendResultsNotice } = require('../services/creditCompliance/disputeSlaService');
    res.json(await resendResultsNotice({ cashoutDisputeId, actorUserId: req.user.id }));
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/pending-actions
 * Generic maker endpoint: queue any supported money movement for checker
 * approval. The converted money routes call requestMoneyMovement instead,
 * which funnels here with a fixed action type.
 *
 * ADM-079: the generic endpoint used to bypass the per-route maker front
 * doors (maker step-up for payouts/withdrawals, live-rate binding for
 * currency quotes). It now (a) relies on requestMoneyMovement's maker
 * step-up verification (auth audit item 11: a single-use challenge must be
 * verified exactly once, so the choke point lives in requestMoneyMovement,
 * not here), and (b) refuses the action types that own dedicated maker
 * routes with stronger guarantees, directing callers to those routes.
 */
async function requestAdminPendingAction(req, res, next) {
  try {
    const actionType = req.body?.actionType || req.body?.action_type;
    if (GENERIC_MAKER_BLOCKED_ACTION_TYPES.has(String(actionType || '').trim())) {
      throw new AppError(
        `Action type "${actionType}" must be queued through its dedicated maker route, not the generic pending-actions endpoint`,
        400,
        'credit_pending_action_dedicated_route_required'
      );
    }
    // Maker step-up is verified inside requestMoneyMovement (single choke
    // point for every maker route; challenges are single-use).
    const result = await requestMoneyMovement(req, actionType, req.body?.payload || {});
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/pending-actions/:id/decision
 * Checker endpoint: approve (with a fresh step-up challenge) or reject
 * (with a required reason). Self-approval is forbidden.
 */
async function decideAdminPendingAction(req, res, next) {
  try {
    const result = await decidePendingAction({
      actionId: parseUuid(req.params.id, 'id'),
      decidedBy: req.user.id,
      decision: req.body?.decision,
      reason: req.body?.reason,
      stepupChallengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      stepupCode: req.body?.stepupCode || req.body?.stepup_code,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /admin/super/oxsteed-credit/pending-actions?status=&limit=&offset=
 * Checker queue: list pending (or decided) actions.
 */
async function listAdminPendingActions(req, res, next) {
  try {
    const pendingActions = await listPendingActions({
      status: req.query.status || null,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ pendingActions });
  } catch (error) {
    next(error);
  }
}

async function getAdminOverview(req, res, next) {
  try {
    const [summaryResult, partnersResult, recentResult, notificationHealthResult] = await Promise.all([
      pool.query(`
        SELECT
          currency_code,
          COUNT(*) FILTER (WHERE account_type = 'customer_wallet')::int AS customer_accounts,
          COALESCE(SUM(balance_cents) FILTER (WHERE account_type = 'customer_wallet'), 0) AS customer_balance_cents,
          COALESCE(SUM(reserved_cents) FILTER (WHERE account_type = 'customer_wallet'), 0) AS customer_reserved_cents,
          COUNT(*) FILTER (WHERE account_type = 'partner_payable')::int AS partner_accounts,
          COALESCE(SUM(balance_cents) FILTER (WHERE account_type = 'partner_payable'), 0) AS partner_payable_cents,
          COUNT(*) FILTER (WHERE status <> 'active')::int AS inactive_accounts
        FROM oxsteed_credit_accounts
        GROUP BY currency_code
        ORDER BY currency_code`),
      pool.query(`
        WITH partner_coverage AS (
          SELECT p.id AS partner_id, p.restaurant_id, fr.display_name AS restaurant_name,
                 p.status, p.settlement_currency_code, p.updated_at,
                 COUNT(a.id)::int AS agreement_count,
                 COUNT(a.id) FILTER (WHERE a.status = 'active' AND a.starts_at <= NOW()
                   AND (a.ends_at IS NULL OR a.ends_at > NOW()))::int AS active_agreement_count,
                 COUNT(a.id) FILTER (WHERE a.status = 'active' AND a.starts_at <= NOW()
                   AND a.ends_at > NOW()
                   AND a.ends_at <= NOW() + INTERVAL '30 days')::int AS expiring_agreement_count
            FROM oxsteed_credit_partners p
            JOIN food_restaurants fr ON fr.id = p.restaurant_id
            LEFT JOIN oxsteed_credit_partner_agreements a ON a.partner_id = p.id
           GROUP BY p.id, p.restaurant_id, fr.display_name, p.status, p.settlement_currency_code, p.updated_at
        ), partner_metrics AS (
          SELECT COUNT(*)::int AS total_partner_count,
                 COUNT(*) FILTER (WHERE status = 'active')::int AS active_partner_count,
                 COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_partner_count,
                 COUNT(*) FILTER (WHERE status = 'active' AND active_agreement_count = 0)::int AS active_partners_without_agreement_count,
                 COALESCE(SUM(expiring_agreement_count), 0)::int AS expiring_agreement_count
            FROM partner_coverage
        )
        SELECT pc.*, pm.*
          FROM partner_coverage pc
          CROSS JOIN partner_metrics pm
         ORDER BY pc.updated_at DESC, pc.partner_id DESC
         LIMIT 100`),
      pool.query(`
        SELECT t.id, t.transaction_type, t.status, t.amount_cents, t.currency_code,
               t.partner_id, t.agreement_id, t.reference_type, t.reference_id,
               t.posted_at, t.created_at,
               da.customer_id AS debit_customer_id, ca.customer_id AS credit_customer_id
          FROM oxsteed_credit_transactions t
          JOIN oxsteed_credit_accounts da ON da.id = t.debit_account_id
          JOIN oxsteed_credit_accounts ca ON ca.id = t.credit_account_id
         ORDER BY t.created_at DESC
         LIMIT 100`),
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
          COUNT(*) FILTER (WHERE status = 'sending')::int AS sending_count,
          COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_count,
          MIN(created_at) FILTER (WHERE status IN ('pending', 'sending')) AS oldest_pending_at,
          (MIN(created_at) FILTER (
            WHERE (status = 'pending' AND next_attempt_at <= NOW())
               OR (status = 'sending' AND (locked_at IS NULL OR locked_at < NOW() - (${NOTIFICATION_BACKLOG_STALE_AFTER_MINUTES} * INTERVAL '1 minute')))
          )) < NOW() - (${NOTIFICATION_BACKLOG_STALE_AFTER_MINUTES} * INTERVAL '1 minute') AS backlog_stale,
          MIN(created_at) FILTER (WHERE status = 'failed') AS oldest_failed_at,
          COALESCE((
            SELECT json_agg(json_build_object(
              'id', failed.id,
              'userId', failed.user_id,
              'transactionId', failed.transaction_id,
              'holdId', failed.hold_id,
              'eventType', failed.event_type,
              'status', failed.status,
              'attempts', failed.attempts,
              'lastError', failed.last_error,
              'createdAt', failed.created_at,
              'updatedAt', failed.updated_at
            ) ORDER BY failed.created_at DESC, failed.id DESC)
            FROM (
              SELECT id, user_id, transaction_id, hold_id, event_type, status, attempts,
                     last_error, created_at, updated_at
                FROM oxsteed_credit_notification_outbox
               WHERE status = 'failed'
               ORDER BY created_at DESC, id DESC
               LIMIT 25
            ) failed
          ), '[]'::json) AS failed_notifications,
          COALESCE((
            SELECT json_build_object(
              'lastRunAt', heartbeat.last_run_at,
              'lastSuccessAt', heartbeat.last_success_at,
              'lastError', heartbeat.last_error,
              'lastResult', heartbeat.last_result,
              'runCount', heartbeat.run_count,
              'consecutiveFailures', heartbeat.consecutive_failures,
              'stale', heartbeat.last_run_at IS NOT NULL
                AND heartbeat.last_run_at < NOW() - (${STALE_AFTER_MINUTES} * INTERVAL '1 minute')
            )
              FROM oxsteed_credit_worker_heartbeats heartbeat
             WHERE heartbeat.job_name = '${NOTIFICATION_WORKER_NAME}'
          ), '{}'::json) AS worker_heartbeat
          ,COALESCE((
            SELECT json_object_agg(heartbeat.job_name, json_build_object(
              'jobName', heartbeat.job_name,
              'lastRunAt', heartbeat.last_run_at,
              'lastSuccessAt', heartbeat.last_success_at,
              'lastError', heartbeat.last_error,
              'lastResult', heartbeat.last_result,
              'runCount', heartbeat.run_count,
              'consecutiveFailures', heartbeat.consecutive_failures,
              'stale', heartbeat.last_run_at IS NOT NULL
                AND heartbeat.last_run_at < NOW() - (
                  CASE WHEN heartbeat.job_name IN (${FAST_WORKER_NAMES_SQL})
                    THEN ${STALE_AFTER_MINUTES}
                    ELSE ${DAILY_WORKER_STALE_AFTER_MINUTES}
                  END * INTERVAL '1 minute'
                )
            ))
              FROM oxsteed_credit_worker_heartbeats heartbeat
             WHERE heartbeat.job_name IN (${WORKER_NAMES_SQL})
          ), '{}'::json) AS worker_heartbeats
        FROM oxsteed_credit_notification_outbox`),
    ]);
    const summary = summaryResult.rows.find((row) => row.currency_code === 'USD') || {};
    const partnerCounts = {
      total: Number(partnersResult.rows[0]?.total_partner_count ?? partnersResult.rows.length),
      active: Number(partnersResult.rows[0]?.active_partner_count ?? partnersResult.rows.filter((row) => row.status === 'active').length),
    };
    const coverageAlerts = {
      pendingPartners: Number(partnersResult.rows[0]?.pending_partner_count || 0),
      activePartnersWithoutAgreement: Number(partnersResult.rows[0]?.active_partners_without_agreement_count || 0),
      expiringAgreements: Number(partnersResult.rows[0]?.expiring_agreement_count || 0),
    };
    const notificationHealthRow = notificationHealthResult.rows[0] || {};
    const notificationHealth = {
      pending: Number(notificationHealthRow.pending_count || 0),
      sending: Number(notificationHealthRow.sending_count || 0),
      failed: Number(notificationHealthRow.failed_count || 0),
      oldestPendingAt: notificationHealthRow.oldest_pending_at || null,
      backlogStale: Boolean(notificationHealthRow.backlog_stale),
      backlogStaleAfterMinutes: NOTIFICATION_BACKLOG_STALE_AFTER_MINUTES,
      oldestFailedAt: notificationHealthRow.oldest_failed_at || null,
      failedNotifications: Array.isArray(notificationHealthRow.failed_notifications) ? notificationHealthRow.failed_notifications : [],
      workerHeartbeat: notificationHealthRow.worker_heartbeat && typeof notificationHealthRow.worker_heartbeat === 'object'
        ? notificationHealthRow.worker_heartbeat
        : {},
    };
    const workerHeartbeats = notificationHealthRow.worker_heartbeats && typeof notificationHealthRow.worker_heartbeats === 'object'
      ? notificationHealthRow.worker_heartbeats
      : {};
    const formatSummary = (row) => ({
      currencyCode: row.currency_code || 'USD',
      customerAccounts: Number(row.customer_accounts || 0),
      customerBalanceCents: Number(row.customer_balance_cents || 0),
      customerReservedCents: Number(row.customer_reserved_cents || 0),
      customerAvailableCents: Math.max(0, Number(row.customer_balance_cents || 0) - Number(row.customer_reserved_cents || 0)),
      partnerAccounts: Number(row.partner_accounts || 0),
      partnerPayableCents: Number(row.partner_payable_cents || 0),
      inactiveAccounts: Number(row.inactive_accounts || 0),
    });
    res.json({
      name: 'OxSteed Credit',
      supportedCurrencies: SUPPORTED_CREDIT_CURRENCIES,
      currencyMetadata: SUPPORTED_CREDIT_CURRENCY_META,
      riskLimits: {
        maxTransactionCents: MAX_TRANSACTION_CENTS,
        maxCustomerBalanceCents: MAX_CUSTOMER_BALANCE_CENTS,
        maxTotalIssuanceCents: MAX_TOTAL_ISSUANCE_CENTS,
        maxDailyCustomerIssuanceCents: MAX_DAILY_CUSTOMER_ISSUANCE_CENTS,
        maxDailyCustomerTransferCents: MAX_DAILY_CUSTOMER_TRANSFER_CENTS,
        maxDailyCustomerTransferCount: MAX_DAILY_CUSTOMER_TRANSFER_COUNT,
        maxDailyCustomerSpendCents: MAX_DAILY_CUSTOMER_SPEND_CENTS,
        maxDailyCustomerSpendCount: MAX_DAILY_CUSTOMER_SPEND_COUNT,
      },
      summary: formatSummary(summary),
      summaryByCurrency: summaryResult.rows.map(formatSummary),
      partnerCounts,
      coverageAlerts,
      notificationHealth,
      workerHeartbeats,
      partners: partnersResult.rows.map((row) => ({
        partnerId: String(row.partner_id),
        restaurantId: String(row.restaurant_id),
        restaurantName: row.restaurant_name,
        status: row.status,
        settlementCurrencyCode: row.settlement_currency_code,
        agreementCount: Number(row.agreement_count || 0),
        activeAgreementCount: Number(row.active_agreement_count || 0),
      })),
      recentTransactions: recentResult.rows.map((row) => ({
        id: String(row.id),
        transactionType: row.transaction_type,
        status: row.status,
        amountCents: Number(row.amount_cents || 0),
        currencyCode: row.currency_code,
        partnerId: row.partner_id ? String(row.partner_id) : null,
        agreementId: row.agreement_id || null,
        referenceType: row.reference_type || null,
        referenceId: row.reference_id || null,
        debitCustomerId: row.debit_customer_id || null,
        creditCustomerId: row.credit_customer_id || null,
        postedAt: row.posted_at || null,
        createdAt: row.created_at || null,
      })),
    });
  } catch (error) {
    next(error);
  }
}

async function retryAdminCreditNotification(req, res, next) {
  try {
    const notificationId = parseUuid(req.params.notificationId, 'notificationId');
    const result = await retryCreditNotification({
      notificationId,
      reason: req.body?.reason,
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function getAdminCreditRail(req, res, next) {
  try {
    res.json({ rail: await getCreditRailStatus() });
  } catch (error) {
    next(error);
  }
}

async function updateAdminCreditRail(req, res, next) {
  try {
    const enabled = parseBoolean(req.body?.enabled, 'enabled');
    let expectedEnabled = req.body?.expectedEnabled === undefined && req.body?.expected_enabled === undefined
      ? undefined
      : parseBoolean(req.body?.expectedEnabled ?? req.body?.expected_enabled, 'expectedEnabled');
    // Review P3-7-F10: activating the money rail requires two-person
    // approval. A single admin may still SUSPEND it (the emergency stop
    // stays unilateral and fast), but flipping false -> true must go through
    // the settings change-request flow: propose, then approve by a different
    // admin, which applies via the rail's gated control path. An enable
    // request while the rail is already enabled is an idempotent replay and
    // is allowed through, with the expectation pinned so a concurrent
    // suspend between the check and the apply below surfaces as a state
    // conflict instead of silently re-enabling the rail.
    if (enabled === true) {
      const current = await getCreditRailStatus();
      if (!current.enabled) {
        return res.status(409).json({
          error: 'Activating the OxSteed Credit rail requires approval from a second administrator. Propose it in Platform Settings > Change Requests.',
          code: 'credit_rail_enable_requires_approval',
        });
      }
      if (expectedEnabled === undefined) expectedEnabled = true;
    }
    const result = await setCreditRailStatus({
      enabled,
      expectedEnabled,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function freezeAdminCreditRail(req, res, next) {
  try {
    const result = await freezeCreditRail({
      reason: req.body?.reason,
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function unfreezeAdminCreditRail(req, res, next) {
  try {
    // Auth audit item 8: unfreezing lifts the emergency stop on money
    // initiation, so it needs a fresh step-up challenge on top of the
    // rejectImpersonated route guard. Freeze stays unilateral by design.
    await requireAdminStepup(req, 'credit_rail_unfreeze');
    const result = await unfreezeCreditRail({
      reason: req.body?.reason,
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 200).json(result);
  } catch (error) {
    next(error);
  }
}

// #76 (D-1566): partial kill switches, one direction at a time. Same
// contract as the full freeze: freeze is unilateral, unfreeze needs a fresh
// step-up challenge.
async function getAdminCreditDirections(req, res, next) {
  try {
    const { getDirectionFreezes } = require('../services/creditDirectionFreezeService');
    res.json({ directions: await getDirectionFreezes() });
  } catch (error) {
    next(error);
  }
}

async function freezeAdminCreditDirection(req, res, next) {
  try {
    const { freezeDirection } = require('../services/creditDirectionFreezeService');
    const result = await freezeDirection({
      direction: req.params.direction,
      reason: req.body?.reason,
      actorUserId: req.user.id,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function unfreezeAdminCreditDirection(req, res, next) {
  try {
    await requireAdminStepup(req, 'credit_rail_unfreeze');
    const { unfreezeDirection } = require('../services/creditDirectionFreezeService');
    const result = await unfreezeDirection({
      direction: req.params.direction,
      reason: req.body?.reason,
      actorUserId: req.user.id,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function listAdminCreditExternalReconciliationRuns(req, res, next) {
  try {
    const result = await listExternalReconciliationRuns({
      currencyCode: req.query.currencyCode || req.query.currency_code,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function runAdminCreditExternalReconciliation(req, res, next) {
  try {
    const result = await triggerExternalReconciliation({
      periodStart: req.body?.periodStart || req.body?.period_start,
      periodEnd: req.body?.periodEnd || req.body?.period_end,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

// Phase 5 compliance queue: pending identity verifications, uncleared
// sanctions hits, and open compliance cases with SLA state.
async function getAdminComplianceQueue(req, res, next) {
  try {
    const client = await pool.connect();
    try {
      const queue = await getComplianceQueue(client, {
        limit: req.query.limit,
        offset: req.query.offset,
        verificationsLimit: req.query.verificationsLimit,
        verificationsOffset: req.query.verificationsOffset,
        sanctionsLimit: req.query.sanctionsLimit,
        sanctionsOffset: req.query.sanctionsOffset,
        casesLimit: req.query.casesLimit,
        casesOffset: req.query.casesOffset,
      });
      res.json(queue);
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
}

async function decideAdminComplianceVerification(req, res, next) {
  try {
    // ADM-020: granting an identity tier unlocks fiat funding; require a
    // fresh step-up challenge so a stolen session alone cannot do it.
    await requireAdminStepup(req, 'compliance_verification_decision');
    const result = await reviewIdentityVerification({
      verificationId: req.params.id,
      decision: req.body?.decision,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function decideAdminComplianceIdentityAppeal(req, res, next) {
  try {
    // ADM-020: same step-up requirement as the underlying verification
    // decision; an appeal reversal grants the same fiat-funding tier.
    await requireAdminStepup(req, 'compliance_verification_decision');
    const result = await reviewIdentityVerificationAppeal({
      verificationId: req.params.id,
      decision: req.body?.decision,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function decideAdminComplianceSanction(req, res, next) {
  try {
    // ADM-020: clearing a sanctions hit is the highest-stakes single-admin
    // action on the rail; require a fresh step-up challenge.
    await requireAdminStepup(req, 'compliance_sanction_decision');
    const result = await decideSanctionsScreening({
      screeningId: req.params.id,
      decision: req.body?.decision,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      requestIp: req.ip || null,
    });
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function transitionAdminComplianceCase(req, res, next) {
  try {
    const toStatus = req.body?.toStatus || req.body?.to_status;
    const assignedTo = req.body?.assignedTo || req.body?.assigned_to || null;
    if (toStatus === 'resolved') {
      // ADMIN-B7: resolving through this legacy route passes the same
      // queue closure gates as queue oversight: super-admin (enforced
      // in the service), second person against the case owner, and
      // the closure checklist. Reassigning at resolve time would let
      // the closer manufacture a second person, so assignedTo is
      // refused here; reassign first, as its own audited action.
      if (assignedTo) {
        throw new AppError(
          'A compliance case cannot be reassigned as part of resolving it. Reassign it first, then resolve.',
          400, 'credit_case_assigned_to_not_allowed_on_resolve'
        );
      }
      // The step-up challenge is single-use, so it is not pre-verified
      // here: closeQueueItem verifies it only after the super-admin,
      // checklist, and second-person gates pass.
      const { closeQueueItem } = require('../services/queueClosure');
      const result = await closeQueueItem(null, 'compliance', req.params.id, req.user, {
        closingNote: req.body?.reason,
        moneyReference: req.body?.moneyReference || req.body?.money_reference || null,
        stepup: {
          challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
          code: req.body?.stepupCode || req.body?.stepup_code,
        },
        req,
      });
      return res.json(result);
    }
    // ADM-020: compliance-case transitions move the investigation perimeter;
    // require a fresh step-up challenge.
    await requireAdminStepup(req, 'compliance_case_transition');
    const result = await transitionComplianceCase({
      caseId: req.params.id,
      toStatus,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      assignedTo,
      requestIp: req.ip || null,
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/stepup-challenges
 * Issue a step-up challenge for the calling super-admin (used before
 * settlement payout initiation, withdrawal approval, and the other admin
 * credit money actions). Auth-audit item 12: these challenges verify
 * against the admin's TOTP authenticator, not an emailed code; nothing is
 * emailed and the response carries no secret.
 *
 * Phase 7 (gap 9): 'pending_action_approve' is the challenge a checker
 * proves before approving a pending money movement.
 */
// Single source of truth lives in stepupChallengeService
// (TOTP_STEPUP_ACTION_TYPES); this set gates which action types this
// endpoint may issue.
const ADMIN_STEPUP_ACTION_TYPES = new Set(TOTP_STEPUP_ACTION_TYPES);

// ADM-020/ADM-082: verify a fresh step-up challenge for high-stakes
// single-admin actions (compliance decisions, money-adjacent controls).
// Throws 403 when the challenge is missing, expired, or invalid.
async function requireAdminStepup(req, actionType) {
  await verifyStepupChallenge({
    challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
    actorUserId: req.user?.id || null,
    actionType,
    code: req.body?.stepupCode || req.body?.stepup_code,
  });
}
// ADM-079: action types with dedicated maker front doors (type-bound step-up,
// live-rate binding) that the generic pending-actions endpoint must not
// accept. Those flows have extra maker-side guarantees the generic endpoint
// cannot reproduce; queue them through their dedicated routes instead.
const GENERIC_MAKER_BLOCKED_ACTION_TYPES = new Set([
  'credit_settlement_payout',
  'credit_withdrawal_approval',
  'credit_currency_quote',
]);
async function issueAdminStepupChallenge(req, res, next) {
  try {
    const requestedActionType = String(req.body?.actionType || req.body?.action_type || 'settlement_payout').trim();
    if (!ADMIN_STEPUP_ACTION_TYPES.has(requestedActionType)) {
      throw new AppError('Unsupported admin step-up action', 400, 'credit_stepup_action_invalid');
    }
    // Auth audit item 6: for a checker challenge, resolve the amount from
    // the stored pending action with the same resolver the decision path
    // verifies against, so issue and verify agree by construction. The
    // client sends pendingActionId (ApprovalsPage); without it the legacy
    // body amount (or 1) is used, exactly as before.
    let amountCents = req.body?.amountCents ?? req.body?.amount_cents ?? 1;
    // Sweep C-1: no USD default. The challenge names the currency it
    // authorizes, so it comes from the request or, for a checker
    // challenge, from the pending action's own payload (the same
    // record the amount resolves from); none known fails closed
    // asking for an explicit currencyCode.
    let stepupCurrency = normalizeString(req.body?.currencyCode || req.body?.currency_code, 8);
    const pendingActionId = req.body?.pendingActionId || req.body?.pending_action_id;
    if (requestedActionType === 'pending_action_approve' && pendingActionId) {
      const { rows: actionRows } = await pool.query(
        'SELECT action_type, payload FROM oxsteed_credit_pending_actions WHERE id = $1',
        [pendingActionId]
      );
      if (!actionRows.length) throw new AppError('Pending action was not found', 404, 'credit_pending_action_not_found');
      const resolved = await resolveCheckerStepupAmountCents(pool, {
        action_type: actionRows[0].action_type,
        payload: actionRows[0].payload || {},
      });
      if (resolved !== null) amountCents = resolved;
      if (!stepupCurrency) {
        const payload = actionRows[0].payload || {};
        stepupCurrency = normalizeString(payload.currencyCode || payload.currency_code, 8);
      }
    }
    if (!stepupCurrency) {
      // Currency-less config actions (card issue, compliance decision,
      // fee save) name no currency of their own; derive the admin's
      // verified-country currency, same as the account reads, rather
      // than defaulting to USD or breaking the flow.
      const stepupHome = await resolveHomeCurrency(req.user.id);
      stepupCurrency = stepupHome?.currencyCode || null;
    }
    if (!stepupCurrency) {
      throw new AppError(
        'A currencyCode is required: the step-up challenge must name the currency it authorizes',
        400,
        'credit_currency_required',
      );
    }
    const { challenge, delivery } = await issueStepupChallenge({
      actorUserId: req.user.id,
      actorEmail: req.user?.email,
      actionType: requestedActionType,
      amountCents,
      currencyCode: stepupCurrency,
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
  } catch (error) {
    next(error);
  }
}

async function listAdminPartners(req, res, next) {
  try {
    const partners = await listPartners({ search: req.query.search || req.query.q, status: req.query.status });
    res.json({ partners });
  } catch (error) {
    next(error);
  }
}

async function listAdminPartnerDirectory(req, res, next) {
  try {
    const result = await listPartners({
      search: req.query.search || req.query.q,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function downloadAdminPartners(req, res, next) {
  try {
    const options = {
      search: req.query.search || req.query.q,
      status: req.query.status,
      limit: 250,
      offset: 0,
      includePagination: true,
    };
    const partners = [];
    let page = await listPartners(options);
    partners.push(...page.partners);
    while (page.pagination.hasMore && partners.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listPartners({ ...options, offset: page.pagination.nextOffset || partners.length });
      partners.push(...page.partners);
    }
    if (page.pagination.hasMore) {
      throw new AppError('Credit partner export is too large; narrow the filters first', 409, 'credit_partner_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = ['Partner ID', 'Restaurant ID', 'Restaurant', 'Business ID', 'Status', 'Settlement currency', 'Customer entitlement required', 'Agreement count', 'Active agreement count', 'Notes', 'Created at', 'Updated at'];
    const lines = [headers.map(csvCell).join(',')];
    partners.forEach((partner) => {
      lines.push([
        partner.partnerId,
        partner.restaurantId,
        partner.restaurantName,
        partner.businessId,
        partner.status,
        partner.settlementCurrencyCode,
        partner.requiresCustomerEntitlement,
        partner.agreementCount,
        partner.activeAgreementCount,
        partner.notes,
        partner.createdAt,
        partner.updatedAt,
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-partners-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

async function listAdminCustomerAccounts(req, res, next) {
  try {
    const result = await listAdminCustomerCreditAccounts({
      search: req.query.search || req.query.q,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function downloadAdminCustomerAccounts(req, res, next) {
  try {
    const options = {
      search: req.query.search || req.query.q,
      status: req.query.status,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      limit: 250,
      offset: 0,
    };
    const accounts = [];
    let page = await listAdminCustomerCreditAccounts(options);
    accounts.push(...page.accounts);
    while (page.hasMore && accounts.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listAdminCustomerCreditAccounts({ ...options, offset: page.offset + page.accounts.length });
      accounts.push(...page.accounts);
    }
    if (page.hasMore) {
      throw new AppError('Customer wallet export is too large; narrow the filters first', 409, 'credit_customer_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = ['Customer ID', 'Name', 'Email', 'Currency', 'Balance (cents)', 'Reserved (cents)', 'Available (cents)', 'Account status', 'Platform active', 'Platform banned', 'Ledger version', 'Last posted at', 'Updated at'];
    const lines = [headers.map(csvCell).join(',')];
    accounts.forEach((account) => {
      lines.push([
        account.customerId,
        account.name,
        account.email,
        account.currencyCode,
        account.balanceCents,
        account.reservedCents,
        account.availableBalanceCents,
        account.status,
        account.isActive,
        account.isBanned,
        account.ledgerVersion,
        account.lastPostedAt,
        account.updatedAt,
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-customer-wallets-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

async function getAdminCustomerAccount(req, res, next) {
  try {
    const customerId = parseUuid(req.params.customerId, 'customerId');
    const result = await getAdminCustomerCreditAccount({
      customerId,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      transactionLimit: req.query.transactionLimit || req.query.transaction_limit,
      holdLimit: req.query.holdLimit || req.query.hold_limit,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function getAdminCustomerEligiblePartners(req, res, next) {
  try {
    const customerId = parseUuid(req.params.customerId, 'customerId');
    const result = await listEligiblePartners({
      customerId,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      city: req.query.city,
      state: req.query.state,
      postalCode: req.query.postalCode || req.query.postal_code,
      country: req.query.country,
      orderType: req.query.orderType || req.query.order_type,
      search: req.query.search,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function listAdminTransactions(req, res, next) {
  try {
    const options = {
      partnerId: req.query.partnerId || req.query.partner_id,
      transactionType: req.query.transactionType || req.query.transaction_type,
      status: req.query.status,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      limit: req.query.limit,
      includePagination: true,
    };
    if (req.query.offset !== undefined) options.offset = req.query.offset;
    res.json(await listAdminCreditTransactions(options));
  } catch (error) {
    next(error);
  }
}

async function downloadAdminTransactions(req, res, next) {
  try {
    const options = {
      partnerId: req.query.partnerId || req.query.partner_id,
      transactionType: req.query.transactionType || req.query.transaction_type,
      status: req.query.status,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      limit: 250,
      offset: 0,
      includePagination: true,
    };
    const transactions = [];
    let page = await listAdminCreditTransactions(options);
    transactions.push(...page.transactions);
    while (page.pagination?.hasMore && transactions.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listAdminCreditTransactions({ ...options, offset: page.pagination.nextOffset });
      transactions.push(...page.transactions);
    }
    if (page.pagination?.hasMore) {
      throw new AppError('Credit transaction export is too large; narrow the filters first', 409, 'credit_transaction_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = ['Posted at', 'Created at', 'Transaction ID', 'Type', 'Status', 'Amount (cents)', 'Currency', 'Restaurant', 'Partner ID', 'Reference type', 'Reference ID', 'Order ID', 'Description', 'Actor type', 'Actor user ID'];
    const lines = [headers.map(csvCell).join(',')];
    transactions.forEach((transaction) => {
      lines.push([
        transaction.postedAt,
        transaction.createdAt,
        transaction.id,
        transaction.transactionType,
        transaction.status,
        transaction.amountCents,
        transaction.currencyCode,
        transaction.restaurantName,
        transaction.partnerId,
        transaction.referenceType,
        transaction.referenceId,
        transaction.orderId,
        transaction.description,
        transaction.actorType,
        transaction.actorUserId,
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-transactions-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

async function getAdminTransaction(req, res, next) {
  try {
    const transactionId = parseUuid(req.params.transactionId, 'transactionId');
    res.json(await getAdminCreditTransaction(transactionId));
  } catch (error) {
    next(error);
  }
}

async function listAdminAgreements(req, res, next) {
  try {
    const agreements = await listAgreements({
      partnerId: req.query.partnerId || req.query.partner_id,
      status: req.query.status,
      search: req.query.search || req.query.q,
    });
    res.json({ agreements });
  } catch (error) {
    next(error);
  }
}

async function downloadAdminAgreements(req, res, next) {
  try {
    const options = {
      partnerId: req.query.partnerId || req.query.partner_id,
      status: req.query.status,
      search: req.query.search || req.query.q,
      limit: 250,
      offset: 0,
      includePagination: true,
    };
    const agreements = [];
    let page = await listAgreements(options);
    agreements.push(...page.agreements);
    while (page.pagination.hasMore && agreements.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listAgreements({ ...options, offset: page.pagination.nextOffset || agreements.length });
      agreements.push(...page.agreements);
    }
    if (page.pagination.hasMore) {
      throw new AppError('Credit agreement export is too large; narrow the filters first', 409, 'credit_agreement_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = ['Agreement ID', 'Partner ID', 'Restaurant ID', 'Restaurant', 'Version', 'Status', 'Settlement currency', 'Starts at', 'Ends at', 'Customer terms', 'Allowed order types', 'Allowed categories', 'Allowed menu item IDs', 'Geography', 'Max transaction (cents)', 'Daily customer limit (cents)', 'Lifetime customer limit (cents)', 'Customer entitlement required', 'Approved by', 'Created by', 'Created at', 'Updated at', 'Metadata'];
    const lines = [headers.map(csvCell).join(',')];
    agreements.forEach((agreement) => {
      lines.push([
        agreement.id,
        agreement.partnerId,
        agreement.restaurantId,
        agreement.restaurantName,
        agreement.version,
        agreement.status,
        agreement.settlementCurrencyCode,
        agreement.startsAt,
        agreement.endsAt,
        agreement.customerTerms,
        JSON.stringify(agreement.allowedOrderTypes || []),
        JSON.stringify(agreement.allowedCategories || []),
        JSON.stringify(agreement.allowedMenuItemIds || []),
        JSON.stringify(agreement.geography || {}),
        agreement.maxTransactionCents,
        agreement.dailyCustomerLimitCents,
        agreement.lifetimeCustomerLimitCents,
        agreement.requiresCustomerEntitlement,
        agreement.approvedBy,
        agreement.createdBy,
        agreement.createdAt,
        agreement.updatedAt,
        JSON.stringify(agreement.metadata || {}),
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-agreements-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

async function registerAdminPartner(req, res, next) {
  try {
    const result = await registerPartner({
      restaurantId: req.body?.restaurantId || req.body?.restaurant_id,
      businessId: req.body?.businessId || req.body?.business_id,
      settlementCurrencyCode: req.body?.settlementCurrencyCode || req.body?.settlement_currency_code,
      notes: req.body?.notes,
      reason: req.body?.reason,
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function transitionAdminPartner(req, res, next) {
  try {
    const targetStatus = req.body?.status || req.body?.targetStatus || req.body?.target_status;
    // LOCKED (Credit Everywhere): activation is dual-control. The direct
    // transition path refuses it; makers must use the activation request
    // endpoint so a different admin approves.
    if (String(targetStatus || '').toLowerCase() === 'active') {
      throw new AppError(
        'Partner activation requires dual approval: request it via POST /admin/super/oxsteed-credit/partners/:partnerId/activation',
        409,
        'credit_partner_activation_requires_dual_control'
      );
    }
    const result = await transitionPartner({
      partnerId: req.params.partnerId,
      targetStatus,
      expectedStatus: req.body?.expectedStatus ?? req.body?.expected_status,
      reason: req.body?.reason,
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/partners/:partnerId/activation
 * Maker endpoint (LOCKED): queue a partner activation for checker
 * approval. The Didit gate runs at execution time inside the checker's
 * decision transaction. Returns 202 with the pending receipt.
 */
async function requestAdminPartnerActivation(req, res, next) {
  try {
    const result = await requestPendingAction({
      actionType: 'credit_partner_activation',
      payload: {
        partnerId: req.params.partnerId,
        expectedStatus: req.body?.expectedStatus ?? req.body?.expected_status ?? 'pending',
        reason: req.body?.reason,
      },
      requestedBy: req.user.id,
      idempotencyKey: getIdempotencyKey(req),
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    sendMoneyMovementResult(res, result, 202);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/participants/:participantId/activation
 * Maker endpoint (LOCKED): queue a participant activation for checker
 * approval. Self-approval is 403 at decision time.
 */
async function requestAdminParticipantActivation(req, res, next) {
  try {
    const result = await requestPendingAction({
      actionType: 'credit_participant_activation',
      payload: {
        participantId: req.params.participantId,
        reason: req.body?.reason,
      },
      requestedBy: req.user.id,
      idempotencyKey: getIdempotencyKey(req),
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    sendMoneyMovementResult(res, result, 202);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /admin/super/oxsteed-credit/participants?status=&type=&search=&limit=&offset=
 * Admin participant queue (self-serve applications + admin enrollments).
 * Slice D (RC-23): returns a pagination object (limit, offset, total,
 * hasMore, nextOffset) so the admin list can page past 200 instead of
 * silently truncating.
 */
async function listAdminParticipants(req, res, next) {
  try {
    const filters = {
      status: req.query.status || null,
      participantType: req.query.type || req.query.participantType || null,
      search: req.query.search || null,
    };
    const safeLimit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const safeOffset = Math.max(0, Number(req.query.offset) || 0);
    const [participants, total] = await Promise.all([
      listParticipants({ ...filters, limit: safeLimit, offset: safeOffset }),
      countParticipants(filters),
    ]);
    const hasMore = safeOffset + participants.length < total;
    res.json({
      participants,
      pagination: {
        limit: safeLimit,
        offset: safeOffset,
        total,
        hasMore,
        nextOffset: hasMore ? safeOffset + participants.length : null,
      },
    });
  } catch (error) {
    next(error);
  }
}

async function getAdminParticipant(req, res, next) {
  try {
    res.json(await getParticipant(req.params.participantId));
  } catch (error) {
    next(error);
  }
}

/**
 * POST /admin/super/oxsteed-credit/participants
 * Admin-initiated enrollment (LOCKED: both admin-only and self-serve
 * apply feed the same pending queue).
 */
async function enrollAdminParticipant(req, res, next) {
  try {
    const result = await enrollParticipant({
      actorUserId: req.user.id,
      participantType: req.body?.participantType || req.body?.participant_type,
      businessId: req.body?.businessId ?? req.body?.business_id,
      subjectUserId: req.body?.subjectUserId || req.body?.subject_user_id,
      notes: req.body?.notes,
      allowedSurfaces: req.body?.allowedSurfaces || req.body?.allowed_surfaces,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/oxsteed-credit/participants/apply
 * Self-serve apply (LOCKED): a business owner or helper applies for
 * their business/profile to accept Credit. Lands in the same pending
 * queue as admin enrollments; activation still needs dual approval +
 * Didit.
 */
async function applyForCredit(req, res, next) {
  try {
    // D-1348 (#888-3 correction): the Credit launch gate lives at the
    // endpoint, not in the service. The rail flag
    // (oxsteed_credit_enabled) must be on for a self-serve application.
    // The operator freeze does NOT block applications: an application
    // creates a pending row, no money moves. The service itself stays
    // ungated so direct callers (admin flows, re-apply after suspend or
    // revoke) keep the contract the RC-19 tests pin.
    const gateClient = await pool.connect();
    try {
      if (!(await isCreditRailEnabled(gateClient))) {
        throw new AppError('OxSteed Credit is temporarily suspended', 503, 'credit_rail_suspended');
      }
    } finally {
      gateClient.release();
    }
    const result = await applyForCreditParticipation({
      userId: req.user.id,
      participantType: req.body?.participantType || req.body?.participant_type,
      businessId: req.body?.businessId ?? req.body?.business_id,
      notes: req.body?.notes,
      allowedSurfaces: req.body?.allowedSurfaces || req.body?.allowed_surfaces,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
    });
    // G-2/G-25: filing the application completes the join_credit handoff.
    try {
      const signupIntent = require('../services/access/signupIntent');
      await signupIntent.consumeIntent(req.user.id, 'join_credit');
    } catch (_consumeErr) { /* consumption never fails the application */ }
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/oxsteed-credit/participants/me (G-25)
 * The caller's own participant applications with live status, so the
 * apply page and ApplicationsPage can show a real status instead of a
 * static "submitted". No customer enrollment is invented here: this is
 * for business/helper applicants only, and the page says so.
 */
async function getMyParticipants(req, res, next) {
  try {
    const participants = await listMyParticipants(req.user.id);
    return res.json({ participants });
  } catch (error) {
    return next(error);
  }
}

/**
 * Slice C item 15 (BO-15, D-1179): business Credit revenue read for the
 * hub credit tab — participants, settlements, payouts and totals for one
 * business. Tenancy + finance-read permission are enforced by the route
 * (bizIdAccess + FINANCE_READ_CODES, same as the invoices read).
 */
async function getBusinessCreditRevenue(req, res, next) {
  try {
    const revenue = await listBusinessCreditRevenue(req.params.id, { limit: req.query?.limit, offset: req.query?.offset });
    return res.json(revenue);
  } catch (error) {
    return next(error);
  }
}

async function createAdminAgreement(req, res, next) {
  try {
    // ADM-082: agreements set partner spending terms; require a fresh
    // step-up challenge.
    await requireAdminStepup(req, 'credit_agreement_create');
    const result = await createAgreement({
      partnerId: req.params.partnerId,
      startsAt: req.body?.startsAt || req.body?.starts_at,
      endsAt: req.body?.endsAt || req.body?.ends_at,
      customerTerms: req.body?.customerTerms || req.body?.customer_terms,
      allowedOrderTypes: req.body?.allowedOrderTypes || req.body?.allowed_order_types,
      allowedCategories: req.body?.allowedCategories || req.body?.allowed_categories,
      allowedMenuItemIds: req.body?.allowedMenuItemIds || req.body?.allowed_menu_item_ids,
      allowedSurfaces: req.body?.allowedSurfaces || req.body?.allowed_surfaces,
      geography: req.body?.geography,
      maxTransactionCents: req.body?.maxTransactionCents ?? req.body?.max_transaction_cents,
      dailyCustomerLimitCents: req.body?.dailyCustomerLimitCents ?? req.body?.daily_customer_limit_cents,
      lifetimeCustomerLimitCents: req.body?.lifetimeCustomerLimitCents ?? req.body?.lifetime_customer_limit_cents,
      requiresCustomerEntitlement: req.body?.requiresCustomerEntitlement === undefined && req.body?.requires_customer_entitlement === undefined
        ? false
        : parseBoolean(req.body?.requiresCustomerEntitlement ?? req.body?.requires_customer_entitlement, 'requiresCustomerEntitlement'),
      metadata: req.body?.metadata,
      reason: req.body?.reason,
      idempotencyKey: getIdempotencyKey(req),
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function transitionAdminAgreement(req, res, next) {
  try {
    const agreementId = parseUuid(req.params.agreementId, 'agreementId');
    // ADM-082: activating/suspending an agreement changes partner spending
    // terms; require a fresh step-up challenge.
    await requireAdminStepup(req, 'credit_agreement_transition');
    const result = await transitionAgreement({
      agreementId,
      targetStatus: req.body?.status || req.body?.targetStatus || req.body?.target_status,
      expectedStatus: req.body?.expectedStatus ?? req.body?.expected_status,
      reason: req.body?.reason,
      actorUserId: req.user.id,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function upsertAdminEntitlement(req, res, next) {
  try {
    const agreementId = parseUuid(req.params.agreementId, 'agreementId');
    const customerId = parseUuid(req.body?.customerId || req.body?.customer_id, 'customerId');
    // ADM-082: entitlement grants confer spending power; require a fresh
    // step-up challenge.
    await requireAdminStepup(req, 'credit_entitlement_upsert');
    const result = await upsertEntitlement({
      agreementId,
      customerId,
      status: req.body?.status,
      startsAt: req.body?.startsAt || req.body?.starts_at,
      endsAt: req.body?.endsAt || req.body?.ends_at,
      maxTransactionCents: req.body?.maxTransactionCents ?? req.body?.max_transaction_cents,
      dailyLimitCents: req.body?.dailyLimitCents ?? req.body?.daily_limit_cents,
      reason: req.body?.reason,
      metadata: req.body?.metadata,
      actorUserId: req.user.id,
      idempotencyKey: getIdempotencyKey(req),
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function bulkUpsertAdminEntitlements(req, res, next) {
  try {
    const customerId = parseUuid(req.body?.customerId || req.body?.customer_id, 'customerId');
    // ADM-082: bulk entitlement grants confer spending power across many
    // agreements; require a fresh step-up challenge.
    await requireAdminStepup(req, 'credit_entitlement_upsert');
    const rawAgreementIds = req.body?.agreementIds || req.body?.agreement_ids;
    if (!Array.isArray(rawAgreementIds) || rawAgreementIds.length === 0) {
      throw new AppError('At least one credit agreement is required', 400, 'credit_entitlement_agreements_required');
    }
    if (rawAgreementIds.length > MAX_BULK_ENTITLEMENTS) {
      throw new AppError(`A bulk entitlement action cannot include more than ${MAX_BULK_ENTITLEMENTS} agreements`, 400, 'credit_entitlement_bulk_limit_exceeded');
    }
    const agreementIds = [...new Set(rawAgreementIds.map((agreementId) => parseUuid(agreementId, 'agreementId')))];
    const result = await bulkUpsertEntitlements({
      agreementIds,
      customerId,
      status: req.body?.status,
      startsAt: req.body?.startsAt || req.body?.starts_at,
      endsAt: req.body?.endsAt || req.body?.ends_at,
      maxTransactionCents: req.body?.maxTransactionCents ?? req.body?.max_transaction_cents,
      dailyLimitCents: req.body?.dailyLimitCents ?? req.body?.daily_limit_cents,
      reason: req.body?.reason,
      metadata: req.body?.metadata,
      actorUserId: req.user.id,
      idempotencyKey: getIdempotencyKey(req),
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function listAdminEntitlements(req, res, next) {
  try {
    const customerId = req.query.customerId || req.query.customer_id
      ? parseUuid(req.query.customerId || req.query.customer_id, 'customerId')
      : undefined;
    const agreementId = req.query.agreementId || req.query.agreement_id
      ? parseUuid(req.query.agreementId || req.query.agreement_id, 'agreementId')
      : undefined;
    const result = await listEntitlements({
      search: req.query.search || req.query.q,
      customerId,
      agreementId,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function downloadAdminEntitlements(req, res, next) {
  try {
    const customerId = req.query.customerId || req.query.customer_id
      ? parseUuid(req.query.customerId || req.query.customer_id, 'customerId')
      : undefined;
    const agreementId = req.query.agreementId || req.query.agreement_id
      ? parseUuid(req.query.agreementId || req.query.agreement_id, 'agreementId')
      : undefined;
    const options = {
      search: req.query.search || req.query.q,
      customerId,
      agreementId,
      status: req.query.status,
      limit: 250,
      offset: 0,
    };
    const entitlements = [];
    let page = await listEntitlements(options);
    entitlements.push(...page.entitlements);
    while (page.hasMore && entitlements.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listEntitlements({ ...options, offset: page.offset + page.entitlements.length });
      entitlements.push(...page.entitlements);
    }
    if (page.hasMore) {
      throw new AppError('Credit entitlement export is too large; narrow the filters first', 409, 'credit_entitlement_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = ['Entitlement ID', 'Customer ID', 'Customer name', 'Customer email', 'Agreement ID', 'Partner ID', 'Restaurant ID', 'Restaurant', 'Agreement version', 'Agreement status', 'Currency', 'Access status', 'Starts at', 'Ends at', 'Max transaction (cents)', 'Daily limit (cents)', 'Reason', 'Created by', 'Created at', 'Updated at'];
    const lines = [headers.map(csvCell).join(',')];
    entitlements.forEach((entitlement) => {
      lines.push([
        entitlement.id,
        entitlement.customerId,
        entitlement.customerName,
        entitlement.customerEmail,
        entitlement.agreementId,
        entitlement.partnerId,
        entitlement.restaurantId,
        entitlement.restaurantName,
        entitlement.agreementVersion,
        entitlement.agreementStatus,
        entitlement.currencyCode,
        entitlement.status,
        entitlement.startsAt,
        entitlement.endsAt,
        entitlement.maxTransactionCents,
        entitlement.dailyLimitCents,
        entitlement.reason,
        entitlement.createdBy,
        entitlement.createdAt,
        entitlement.updatedAt,
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-entitlements-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

async function listAdminSettlements(req, res, next) {
  try {
    const options = {
      partnerId: req.query.partnerId || req.query.partner_id,
      status: req.query.status,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      cycleId: req.query.cycleId || req.query.cycle_id,
      payoutStatus: req.query.payoutStatus || req.query.payout_status,
      limit: req.query.limit,
      includePagination: true,
    };
    if (req.query.offset !== undefined) options.offset = req.query.offset;
    res.json(await listSettlements(options));
  } catch (error) {
    next(error);
  }
}

async function downloadAdminSettlements(req, res, next) {
  try {
    const options = {
      partnerId: req.query.partnerId || req.query.partner_id,
      status: req.query.status,
      currencyCode: req.query.currencyCode || req.query.currency_code,
      cycleId: req.query.cycleId || req.query.cycle_id,
      payoutStatus: req.query.payoutStatus || req.query.payout_status,
      limit: 250,
      offset: 0,
      includePagination: true,
    };
    const settlements = [];
    let page = await listSettlements(options);
    settlements.push(...page.settlements);
    while (page.pagination?.hasMore && settlements.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listSettlements({ ...options, offset: page.pagination.nextOffset });
      settlements.push(...page.settlements);
    }
    if (page.pagination?.hasMore) {
      throw new AppError('Settlement export is too large; narrow the filters first', 409, 'credit_settlement_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = [
      'Settlement ID', 'Partner ID', 'Restaurant', 'Agreement ID', 'Period start', 'Period end',
      'Cycle ID', 'Value date', 'Settlement date', 'Payout status', 'Stripe transfer ID',
      'Gross cents', 'Refund cents', 'Fee cents', 'Net cents', 'Status', 'Currency',
      'Payment reference', 'Created by', 'Approved by', 'Paid at', 'Created at', 'Updated at',
    ];
    const lines = [headers.map(csvCell).join(',')];
    settlements.forEach((settlement) => {
      lines.push([
        settlement.id,
        settlement.partnerId,
        settlement.restaurantName,
        settlement.agreementId,
        settlement.periodStart,
        settlement.periodEnd,
        settlement.cycleId,
        settlement.valueDate,
        settlement.settlementDate,
        settlement.payoutStatus,
        settlement.stripeTransferId,
        settlement.grossCents,
        settlement.refundCents,
        settlement.feeCents,
        settlement.netCents,
        settlement.status,
        settlement.currencyCode,
        settlement.paymentReference,
        settlement.createdBy,
        settlement.approvedBy,
        settlement.paidAt,
        settlement.createdAt,
        settlement.updatedAt,
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-settlements-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

async function listAdminCreditAuditEvents(req, res, next) {
  try {
    const customerId = req.query.customerId || req.query.customer_id
      ? parseUuid(req.query.customerId || req.query.customer_id, 'customerId')
      : undefined;
    const partnerId = req.query.partnerId || req.query.partner_id
      ? parsePositiveInt(req.query.partnerId || req.query.partner_id, 'partnerId')
      : undefined;
    const auditEvents = await listCreditAuditEvents({
      actionType: req.query.actionType || req.query.action_type,
      resourceType: req.query.resourceType || req.query.resource_type,
      customerId,
      partnerId,
      correlationId: req.query.correlationId || req.query.correlation_id,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    });
    res.json(auditEvents);
  } catch (error) {
    next(error);
  }
}

async function downloadAdminCreditAuditEvents(req, res, next) {
  try {
    const customerId = req.query.customerId || req.query.customer_id
      ? parseUuid(req.query.customerId || req.query.customer_id, 'customerId')
      : undefined;
    const partnerId = req.query.partnerId || req.query.partner_id
      ? parsePositiveInt(req.query.partnerId || req.query.partner_id, 'partnerId')
      : undefined;
    const options = {
      actionType: req.query.actionType || req.query.action_type,
      resourceType: req.query.resourceType || req.query.resource_type,
      customerId,
      partnerId,
      correlationId: req.query.correlationId || req.query.correlation_id,
      limit: 250,
      offset: 0,
      includePagination: true,
    };
    const auditEvents = [];
    let page = await listCreditAuditEvents(options);
    auditEvents.push(...page.auditEvents);
    while (page.pagination.hasMore && auditEvents.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listCreditAuditEvents({ ...options, offset: page.pagination.nextOffset || auditEvents.length });
      auditEvents.push(...page.auditEvents);
    }
    if (page.pagination.hasMore) {
      throw new AppError('Credit audit export is too large; narrow the filters first', 409, 'credit_audit_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = ['Event ID', 'Created at', 'Action', 'Resource type', 'Resource ID', 'Actor user ID', 'Customer ID', 'Partner ID', 'Reason', 'Before state', 'After state', 'Metadata', 'Correlation ID', 'Request IP', 'Previous event hash', 'Event hash'];
    const lines = [headers.map(csvCell).join(',')];
    auditEvents.forEach((event) => {
      lines.push([
        event.id,
        event.createdAt,
        event.actionType,
        event.resourceType,
        event.resourceId,
        event.actorUserId,
        event.customerId,
        event.partnerId,
        event.reason,
        JSON.stringify(event.beforeState || null),
        JSON.stringify(event.afterState || null),
        JSON.stringify(event.metadata || {}),
        event.correlationId,
        event.requestIp,
        event.previousEventHash,
        event.eventHash,
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

async function createAdminSettlement(req, res, next) {
  try {
    const agreementId = parseUuid(req.body?.agreementId || req.body?.agreement_id, 'agreementId');
    const result = await createSettlement({
      partnerId: req.body?.partnerId || req.body?.partner_id,
      agreementId,
      periodStart: req.body?.periodStart || req.body?.period_start,
      periodEnd: req.body?.periodEnd || req.body?.period_end,
      idempotencyKey: getIdempotencyKey(req),
      actorUserId: req.user.id,
      paymentReference: req.body?.paymentReference || req.body?.payment_reference,
      reason: req.body?.reason,
      metadata: req.body?.metadata,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function transitionAdminSettlement(req, res, next) {
  try {
    const settlementId = parseUuid(req.params.settlementId, 'settlementId');
    const targetStatus = req.body?.status || req.body?.targetStatus || req.body?.target_status;
    // Phase 7 (gap 9): only the pending -> approved transition moves money
    // (it releases the settlement for payout), so only it needs a checker.
    // Rejections and other non-money transitions stay single-admin.
    // Review P1-247: a manual mark-paid records money leaving the platform,
    // so it needs a checker exactly like approval does.
    if (targetStatus === 'approved' || targetStatus === 'paid') {
      const result = await requestMoneyMovement(req, 'credit_settlement_approval', {
        settlementId,
        targetStatus,
        expectedStatus: req.body?.expectedStatus ?? req.body?.expected_status,
        reason: req.body?.reason,
        paymentReference: req.body?.paymentReference || req.body?.payment_reference,
      });
      sendMoneyMovementResult(res, result, 200);
      return;
    }
    const result = await transitionSettlement({
      settlementId,
      targetStatus,
      expectedStatus: req.body?.expectedStatus ?? req.body?.expected_status,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      paymentReference: req.body?.paymentReference || req.body?.payment_reference,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function reverseAdminSettlement(req, res, next) {
  try {
    const settlementId = parseUuid(req.params.settlementId, 'settlementId');
    const result = await requestMoneyMovement(req, 'credit_settlement_reversal', {
      settlementId,
      reason: req.body?.reason,
      recoveryReference: req.body?.recoveryReference || req.body?.recovery_reference,
      metadata: req.body?.metadata,
    });
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

async function reconcileAdminCredit(req, res, next) {
  try {
    // Domain 7 #26: the reconciliation always covers the all-time ledger,
    // so the request carries no period. Any period fields in the body are
    // ignored, never validated or forwarded; the service records a
    // server-chosen run window.
    const result = await reconcileCreditLedger({
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      actorUserId: req.user.id,
      reason: req.body?.reason,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      requestIp: req.ip || null,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function getAdminPartnerLedger(req, res, next) {
  try {
    const partnerId = parsePositiveInt(req.params.partnerId, 'partnerId');
    const result = await getPartnerLedger({
      partnerId,
      currencyCode: req.query.currencyCode || req.query.currency_code,
    });
    const funding = await listPartnerFundingRecords({
      partnerId,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ ...result, funding });
  } catch (error) {
    next(error);
  }
}

async function recordAdminPartnerFunding(req, res, next) {
  try {
    const partnerId = parsePositiveInt(req.params.partnerId, 'partnerId');
    const result = await requestMoneyMovement(req, 'credit_partner_funding', {
      partnerId,
      currencyCode: req.body?.currencyCode || req.body?.currency_code,
      amountCents: req.body?.amountCents ?? req.body?.amount_cents,
      direction: req.body?.direction,
      externalReference: req.body?.externalReference || req.body?.external_reference,
      reason: req.body?.reason,
      metadata: req.body?.metadata,
    });
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

async function createAdminCurrencyQuote(req, res, next) {
  try {
    // Phase 7 (gap 9): quote creation is dual-approved. The live-rate
    // branch resolves the market rate at request time (as it does today)
    // and stores the concrete terms in the payload, so the checker
    // approves exactly the terms the maker saw.
    let payload;
    if (req.body?.useLiveRate === true) {
      const from = String(req.body?.sourceCurrency || req.body?.source_currency || '').toUpperCase();
      const to = String(req.body?.targetCurrency || req.body?.target_currency || '').toUpperCase();
      const sourceAmountCents = req.body?.sourceAmountCents ?? req.body?.source_amount_cents;
      const fx = await getFxQuote(from, to);
      payload = {
        sourceCurrencyCode: from,
        targetCurrencyCode: to,
        sourceAmountMinorUnits: sourceAmountCents,
        targetAmountMinorUnits: calculateQuotedTargetAmount({
          sourceAmountMinorUnits: sourceAmountCents,
          rateNumerator: fx.rateNumerator,
          rateDenominator: fx.rateDenominator,
          roundingMode: 'half_up',
        }),
        feeAmountMinorUnits: 0,
        rateNumerator: fx.rateNumerator,
        rateDenominator: fx.rateDenominator,
        roundingMode: 'half_up',
        provider: fx.provider,
        providerQuoteReference: `${fx.provider}:${from}:${to}:${fx.quotedAt}`,
        expiresAt: req.body?.expiresAt || req.body?.expires_at,
        customerId: req.body?.customerId || req.body?.customer_id,
        reason: req.body?.reason,
        metadata: { ...(req.body?.metadata || {}), fxProvider: fx.provider, fxQuotedAt: fx.quotedAt },
      };
    } else {
      payload = {
        sourceCurrencyCode: req.body?.sourceCurrencyCode || req.body?.source_currency_code,
        targetCurrencyCode: req.body?.targetCurrencyCode || req.body?.target_currency_code,
        sourceAmountMinorUnits: req.body?.sourceAmountMinorUnits ?? req.body?.source_amount_minor_units,
        targetAmountMinorUnits: req.body?.targetAmountMinorUnits ?? req.body?.target_amount_minor_units,
        feeAmountMinorUnits: req.body?.feeAmountMinorUnits ?? req.body?.fee_amount_minor_units ?? 0,
        rateNumerator: req.body?.rateNumerator || req.body?.rate_numerator,
        rateDenominator: req.body?.rateDenominator || req.body?.rate_denominator,
        roundingMode: req.body?.roundingMode || req.body?.rounding_mode || 'half_up',
        provider: req.body?.provider,
        providerQuoteReference: req.body?.providerQuoteReference || req.body?.provider_quote_reference,
        expiresAt: req.body?.expiresAt || req.body?.expires_at,
        customerId: req.body?.customerId || req.body?.customer_id,
        reason: req.body?.reason,
        metadata: req.body?.metadata,
      };
    }
    const result = await requestMoneyMovement(req, 'credit_currency_quote', payload);
    sendMoneyMovementResult(res, result);
  } catch (error) {
    next(error);
  }
}

async function getMyCurrencyQuote(req, res, next) {
  try {
    res.json(await getCurrencyQuote({ quoteId: req.params.quoteId, audience: 'customer' }));
  } catch (error) {
    next(error);
  }
}

// Credit redesign (D-794): a customer creates their own conversion quote
// from the live FX feed — rate, fee, expiry, and destination amount are
// priced at request time, so the drawer can show the terms and confirm
// against this quote instead of asking the customer to paste an
// admin-issued Quote ID. Admin-issued quotes stay available as an
// override; this path never goes through the dual-approval pending-action
// flow, because the quote binds only the caller's own balance. The rail
// gate runs inside createCurrencyQuote, so a paused rail refuses here
// before any quote row exists.
async function createMyCurrencyQuote(req, res, next) {
  try {
    if (!hasCreditWalletCapability(req.user.role)) {
      throw new AppError('Only Credit wallet accounts can create a conversion quote', 403, 'credit_conversion_customer_only');
    }
    const result = await createLiveRateCurrencyQuote({
      sourceCurrency: req.body?.sourceCurrencyCode || req.body?.source_currency_code,
      targetCurrency: req.body?.targetCurrencyCode || req.body?.target_currency_code,
      sourceAmountCents: req.body?.sourceAmountMinorUnits ?? req.body?.source_amount_minor_units,
      customerId: req.user.id,
      reason: 'customer self-serve conversion quote',
      actor: req.user.id,
      actorUserId: req.user.id,
      idempotencyKey: getIdempotencyKey(req),
      expiresAt: req.body?.expiresAt || req.body?.expires_at,
      requestIp: req.ip || null,
      correlationId: req.correlationId || req.get('X-Request-ID') || null,
      metadata: { ...(req.body?.metadata || {}), selfServe: true },
    });
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (error) {
    next(error);
  }
}

async function getAdminCurrencyQuote(req, res, next) {
  try {
    res.json(await getCurrencyQuote({ quoteId: req.params.quoteId }));
  } catch (error) {
    next(error);
  }
}

async function listAdminCreditReconciliationRuns(req, res, next) {
  try {
    const result = await listReconciliationRuns({
      currencyCode: req.query.currencyCode || req.query.currency_code,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

async function downloadAdminCreditReconciliationRuns(req, res, next) {
  try {
    const options = {
      currencyCode: req.query.currencyCode || req.query.currency_code,
      status: req.query.status,
      limit: 250,
      offset: 0,
    };
    const runs = [];
    let page = await listReconciliationRuns(options);
    runs.push(...page.runs);
    while (page.pagination.hasMore && runs.length < MAX_ADMIN_CREDIT_EXPORT_ROWS) {
      page = await listReconciliationRuns({ ...options, offset: page.pagination.nextOffset || runs.length });
      runs.push(...page.runs);
    }
    if (page.pagination.hasMore) {
      throw new AppError('Credit reconciliation export is too large; narrow the filters first', 409, 'credit_reconciliation_export_too_large', {
        maxRows: MAX_ADMIN_CREDIT_EXPORT_ROWS,
      });
    }
    const headers = ['Run ID', 'Currency', 'Period start', 'Period end', 'Status', 'Account balance (cents)', 'Journal balance (cents)', 'Difference (cents)', 'Account count', 'Entry count', 'Error', 'Completed by', 'Started at', 'Completed at', 'Scope'];
    const lines = [headers.map(csvCell).join(',')];
    runs.forEach((run) => {
      lines.push([
        run.id,
        run.currencyCode,
        run.periodStart,
        run.periodEnd,
        run.status,
        run.accountBalanceCents,
        run.journalBalanceCents,
        run.differenceCents,
        run.accountCount,
        run.entryCount,
        run.errorMessage,
        run.completedBy,
        run.startedAt,
        run.completedAt,
        run.metadata?.scope || null,
      ].map(csvCell).join(','));
    });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="oxsteed-credit-reconciliation-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(`\ufeff${lines.join('\r\n')}\r\n`);
  } catch (error) {
    next(error);
  }
}

module.exports = {
  formatCustomerCreditMutationResult,
  getMyAccount,
  convertMyCredit,
  getMyCreditLimits,
  getMyAccounts,
  getMyCreditStatus,
  listMyHolds,
  getEligiblePartners,
  getCustomerEligibility,
  getMyIdentityVerification,
  requestMyIdentityVerification,
  appealMyIdentityVerification,
  getMyTransactions,
  getMyStatement,
  getMyStatementPeriods,
  getMyAccountDetails,
  downloadMyAccountLetter,
  downloadMyStatement,
  downloadAdminCustomerStatement,
  getMyTransaction,
  createMyHold,
  adminCaptureHold,
  releaseMyHold,
  reauthorizeMyHold,
  transferMyCredit,
  lookupTransferRecipient,
  resolveMyTransferRecipient,
  openMyDispute,
  listMyDisputes,
  listMyDisputeEvidence,
  submitMyDisputeEvidence,
  downloadMyDisputeEvidence,
  listAdminDisputeEvidence,
  downloadAdminDisputeEvidence,
  adminLoadCredit,
  adminAdjustCredit,
  refundAdminCredit,
  adminUpdateCreditAccountStatus,
  listAdminDisputes,
  downloadAdminCreditDisputes,
  resolveAdminDispute,
  resendAdminDisputeResultsNotice,
  resendAdminCashoutDisputeResultsNotice,
  issueAdminProvisionalCredit,
  requestAdminPendingAction,
  decideAdminPendingAction,
  listAdminPendingActions,
  getAdminOverview,
  retryAdminCreditNotification,
  getAdminCreditRail,
  updateAdminCreditRail,
  listAdminPartners,
  listAdminPartnerDirectory,
  downloadAdminPartners,
  listAdminCustomerAccounts,
  downloadAdminCustomerAccounts,
  getAdminCustomerAccount,
  getAdminCustomerEligiblePartners,
  listAdminTransactions,
  downloadAdminTransactions,
  getAdminTransaction,
  listAdminAgreements,
  downloadAdminAgreements,
  registerAdminPartner,
  transitionAdminPartner,
  requestAdminPartnerActivation,
  requestAdminParticipantActivation,
  listAdminParticipants,
  getAdminParticipant,
  enrollAdminParticipant,
  applyForCredit,
  getMyParticipants,
  getBusinessCreditRevenue,
  createAdminAgreement,
  transitionAdminAgreement,
  upsertAdminEntitlement,
  bulkUpsertAdminEntitlements,
  listAdminEntitlements,
  downloadAdminEntitlements,
  listAdminSettlements,
  downloadAdminSettlements,
  listAdminCreditAuditEvents,
  downloadAdminCreditAuditEvents,
  createAdminSettlement,
  transitionAdminSettlement,
  reverseAdminSettlement,
  reconcileAdminCredit,
  getAdminPartnerLedger,
  recordAdminPartnerFunding,
  createAdminCurrencyQuote,
  createMyCurrencyQuote,
  getMyCurrencyQuote,
  getAdminCurrencyQuote,
  listAdminCreditReconciliationRuns,
  downloadAdminCreditReconciliationRuns,
  listAdminCreditExternalReconciliationRuns,
  runAdminCreditExternalReconciliation,
  getAdminComplianceQueue,
  decideAdminComplianceVerification,
  decideAdminComplianceIdentityAppeal,
  decideAdminComplianceSanction,
  transitionAdminComplianceCase,
  issueAdminStepupChallenge,
  requireAdminStepup,
  freezeAdminCreditRail,
  unfreezeAdminCreditRail,
  getAdminCreditDirections,
  freezeAdminCreditDirection,
  unfreezeAdminCreditDirection,
};
