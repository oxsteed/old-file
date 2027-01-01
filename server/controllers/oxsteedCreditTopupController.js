'use strict';

/**
 * OxSteed Credit Stripe top-up controller (fiat money IN).
 *
 * POST /api/oxsteed-credit/topups      create a top-up intent (customer)
 * GET  /api/oxsteed-credit/topups/:id  read a top-up's status (owner only)
 *
 * The compliance gate (evaluateFundingCompliance, fundingMethod
 * 'stripe_topup') runs BEFORE any persistent side effect, per the fiat
 * funding contract. The idempotency key comes from the Idempotency-Key
 * header or the request body and is required.
 */

const { AppError } = require('../middleware/errorHandler');
const { evaluateFundingCompliance } = require('../services/fiatComplianceService');
const { verifyStepupChallenge, topupRequiresStepup, issueStepupChallenge } = require('../services/stepupChallengeService');
const topupService = require('../services/oxsteedCreditTopupService');
const paymentMethodService = require('../services/creditPaymentMethodService');
const featureRegistry = require('../services/access/featureRegistry');
const { resolveTopupCurrency } = require('../services/creditCurrencyResolver');

/**
 * Resolve the money-in currency for a member (D-1581): the currency of
 * their verified country (D-1555), never a client-supplied default.
 * A requested currency that differs from the resolved one is refused.
 */
async function resolveTopupCurrencyFor(userId, requestedCurrency) {
  const verifiedCountry = await featureRegistry.verifiedCountry(userId);
  return resolveTopupCurrency({ verifiedCountry, requestedCurrency });
}

function clientBaseUrl() {
  return String(process.env.CLIENT_URL || process.env.APP_URL || 'https://oxsteed.com').replace(/\/+$/, '');
}

function getIdempotencyKey(req) {
  const raw = req.get('Idempotency-Key') || req.body?.idempotencyKey || req.body?.idempotency_key;
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) {
    throw new AppError('Idempotency-Key is required for credit top-ups', 400, 'credit_topup_idempotency_key_required');
  }
  return key;
}

function getRequestContext(req) {
  return {
    requestIp: req.ip || null,
    correlationId: req.correlationId || req.get('X-Request-ID') || null,
  };
}

function formatTopup(topup) {
  if (!topup) return null;
  return {
    id: String(topup.id),
    amountCents: Number(topup.amount_cents),
    currencyCode: topup.currency_code,
    status: topup.status,
    stripePaymentIntentId: topup.stripe_payment_intent_id || null,
    // D-1568/D-1569: bank debits show 'processing' until they settle; a
    // returned debit fails with its failure code.
    paymentMethodType: topup.payment_method_type || null,
    processingAt: topup.processing_at || null,
    failureCode: topup.failure_code || null,
    // Repeat 678: link a completed top-up to its ledger receipt.
    journalTransactionId: topup.journal_transaction_id ? String(topup.journal_transaction_id) : null,
    expiresAt: topup.expires_at,
    createdAt: topup.created_at,
    updatedAt: topup.updated_at,
    // Group 13 Slice 4f (680): the failed top-up this attempt retries, if
    // any — so the record view can link the chain both ways.
    retriedFromTopupId: topup.retried_from_topup_id ? String(topup.retried_from_topup_id) : null,
    // Group 13 Slice 4j (699): the unified funding record. The recipient's
    // read carries the same funder and funding info as the funder-side
    // record — funder, business, reason — joined from the same row, never
    // a duplicated record. Display names ride the service join; a
    // self-service top-up has no funder, so all five come back null.
    fundedByUserId: topup.funded_by_user_id ? String(topup.funded_by_user_id) : null,
    fundedByBusinessId: topup.funded_by_business_id ? String(topup.funded_by_business_id) : null,
    fundingReason: topup.funding_reason || null,
    fundedByName: topup.funded_by_name || null,
    fundedByBusinessName: topup.funded_by_business_name || null,
    // G-22 (D-1317): the registered business payment method that funded
    // this top-up. Null on self-service top-ups and on business-funded
    // rows created before the method was recorded.
    businessPaymentMethodId: topup.business_payment_method_id ? String(topup.business_payment_method_id) : null,
    // D-1585: the server-computed Stripe redirect return URL stored on
    // the row. The client confirms with this value; it is never built
    // client-side.
    returnUrl: topup.return_url || null,
    // Derived, not stored (D-760, 677 decided): there is no second-person
    // approval step for business-funded top-ups. The funding authorization
    // IS the funder's creation act — owner/manager gate, step-up auth,
    // reason, compliance gate, audit event — so the record says funded /
    // authorized-at, never "approved". Self-service top-ups have no funder
    // authorization at all.
    fundingState: topup.funded_by_business_id ? 'funded' : 'not_applicable',
    fundingAuthorizedAt: topup.funded_by_business_id ? topup.created_at : null,
  };
}

// Group 13 Slice 4f (680): the retry attempt started from this top-up, if
// any — the "retry link" on the failed record. Looked up only on single
// record reads, never on lists.
async function retryTopupIdFor(topupId) {
  const child = await topupService.getTopupRetryChild({ topupId });
  return child ? String(child.id) : null;
}

async function createTopup(req, res, next) {
  try {
    const customerId = req.user?.id;
    if (!customerId) {
      throw new AppError('Authentication is required', 401, 'auth_required');
    }
    const idempotencyKey = getIdempotencyKey(req);
    const { amountCents, currencyCode: requestedCurrencyCode } = req.body || {};
    const { requestIp, correlationId } = getRequestContext(req);

    // D-1581: the currency is the verified country's currency, resolved
    // before any gate or side effect; a client-supplied currency that
    // differs is refused, never silently charged in another currency.
    const resolved = await resolveTopupCurrencyFor(customerId, requestedCurrencyCode);
    const currencyCode = resolved.currencyCode;

    // Step-up authentication (Phase 5): large top-ups require a fresh
    // single-use challenge verified before any persistent side effect.
    if (topupRequiresStepup(amountCents)) {
      await verifyStepupChallenge({
        challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
        actorUserId: customerId,
        actionType: 'topup',
        code: req.body?.stepupCode || req.body?.stepup_code,
        // Auth audit item 6: the challenge must have been issued for
        // this top-up amount, not just any top-up.
        expectedAmountCents: amountCents,
      });
    }

    // Compliance gate first: no persistent side effect happens before this.
    await evaluateFundingCompliance({
      customerId,
      amountCents,
      currencyCode,
      fundingMethod: 'stripe_topup',
      actorUserId: customerId,
      requestIp,
      correlationId,
    });

    const rawSaved = req.body?.savedPaymentMethodId;
    const savedPaymentMethodId = rawSaved === undefined || rawSaved === null || rawSaved === ''
      ? null
      : String(rawSaved);
    if (savedPaymentMethodId && !/^\d{1,18}$/.test(savedPaymentMethodId)) {
      throw new AppError('Payment method not found', 404, 'credit_saved_method_not_found');
    }
    const { topup, clientSecret, replayed, confirmedServerSide } = await topupService.createTopup({
      customerId,
      amountCents,
      currencyCode,
      countryCode: resolved.country,
      idempotencyKey,
      savedPaymentMethodId,
      returnUrl: `${clientBaseUrl()}/oxsteed-credit?topup_return=1`,
    });

    res.status(replayed ? 200 : 201).json({
      topup: formatTopup(topup),
      clientSecret,
      replayed,
      confirmedServerSide: Boolean(confirmedServerSide),
    });
  } catch (err) {
    next(err);
  }
}

async function getTopup(req, res, next) {
  try {
    const topup = await topupService.getCustomerTopup({
      customerId: req.user?.id,
      topupId: req.params.id,
    });
    if (!topup) {
      throw new AppError('Credit top-up not found', 404, 'credit_topup_not_found');
    }
    res.json({ topup: { ...formatTopup(topup), retryTopupId: await retryTopupIdFor(topup.id) } });
  } catch (err) {
    next(err);
  }
}

// Group 13 Slice 4f (680, D-376/D-377/D-378): retry a failed top-up from
// its own record. The service creates a new attempt through the existing
// createTopup path (same amount/currency, fresh idempotency key); the
// compliance gate runs first here, exactly as on create, and the router
// carries the same limiter / impersonation / checkout-restriction gates.
async function retryTopup(req, res, next) {
  try {
    const customerId = req.user?.id;
    if (!customerId) {
      throw new AppError('Authentication is required', 401, 'auth_required');
    }
    const idempotencyKey = getIdempotencyKey(req);
    const { requestIp, correlationId } = getRequestContext(req);

    // The original's amount/currency are the retry's terms; the
    // compliance gate re-runs for them before any persistent side effect.
    const original = await topupService.getCustomerTopup({
      customerId,
      topupId: req.params.id,
    });
    if (!original) {
      throw new AppError('Credit top-up not found', 404, 'credit_topup_not_found');
    }
    if (original.status !== 'failed') {
      throw new AppError('Only a failed top-up can be retried', 409, 'credit_topup_state_invalid');
    }
    if (original.funded_by_business_id) {
      throw new AppError('A business-funded top-up can only be retried by the business that funded it', 403, 'credit_topup_retry_funder_required');
    }
    if (topupRequiresStepup(Number(original.amount_cents))) {
      await verifyStepupChallenge({
        challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
        actorUserId: customerId,
        actionType: 'topup',
        code: req.body?.stepupCode || req.body?.stepup_code,
        expectedAmountCents: Number(original.amount_cents),
      });
    }
    await evaluateFundingCompliance({
      customerId,
      amountCents: Number(original.amount_cents),
      currencyCode: original.currency_code,
      fundingMethod: 'stripe_topup',
      actorUserId: customerId,
      requestIp,
      correlationId,
    });

    // D-1581: a retry reuses the original top-up's currency (its terms
    // are fixed); only the verified country is re-resolved, for the
    // payment-method table on the new intent.
    const { country: retryCountry } = await featureRegistry.verifiedCountry(customerId);
    const { topup, clientSecret, replayed } = await topupService.retryTopup({
      customerId,
      topupId: req.params.id,
      idempotencyKey,
      countryCode: retryCountry,
      // D-1585/D-1590: the retry carries the same server-computed
      // return URL as a fresh create.
      returnUrl: `${clientBaseUrl()}/oxsteed-credit?topup_return=1`,
    });

    res.status(replayed ? 200 : 201).json({
      topup: { ...formatTopup(topup), retryTopupId: null },
      clientSecret,
      replayed,
    });
  } catch (err) {
    next(err);
  }
}

// Group 13 Slice 4b (657): the customer's own top-ups, newest first.
// Read-only; the router's authenticate + wallet-capability requireRole gate
// applies and the service filters by the caller's id, so a customer sees
// only their own top-ups. `status` filters to one top-up status
// (pending/completed/failed/requires_attention); anything else is ignored
// and the unfiltered list is returned.
const CUSTOMER_TOPUP_STATUSES = new Set(['pending', 'completed', 'failed', 'requires_attention']);

async function listMyTopups(req, res, next) {
  try {
    const customerId = req.user?.id;
    if (!customerId) {
      throw new AppError('Authentication is required', 401, 'auth_required');
    }
    const rawStatus = typeof req.query?.status === 'string' ? req.query.status.trim() : '';
    const status = CUSTOMER_TOPUP_STATUSES.has(rawStatus) ? rawStatus : null;
    const { rows: topups, pagination } = await topupService.listCustomerTopups({
      customerId,
      status,
      limit: req.query.limit,
      offset: req.query.offset,
      includePagination: true,
    });
    res.json({ topups: topups.map(formatTopup), pagination });
  } catch (err) {
    next(err);
  }
}

// ─── G-22: business-funded Credit ───────────────────────────────────────
// "Business-funded Credit implemented: owner/manager initiates, names a
// member, funds from the business payment method, with explicit
// authorization and an audit record; funds never move silently."
//
// D-1317: the business payment method is required, not the funder's own
// card. The funder selects one of the business's registered, enabled
// Stripe payment methods; the service verifies the row belongs to this
// business before any persistent side effect and records it on the
// top-up and in the audit event. A request naming no business method —
// the old personal-card path — is refused with a clear error.
// The self-service path above is untouched: its wallet-capability requireRole
// + rejectImpersonated gates live on the /api/oxsteed-credit router,
// and this handler lives on the business router with its own
// owner/manager gate.
const db = require('../db');
const { canManageBusinessFinance } = require('../utils/businessOwnership');
const { creditCurrencyMinorUnits } = require('../utils/businessHubCurrency');

function formatBusinessTopup(topup) {
  // Group 13 Slice 4j (699): the funder-side record is formatTopup plus
  // the recipient — one shared record shape, so both sides see the same
  // approval record (funder, business, reason, approval state).
  return {
    ...formatTopup(topup),
    recipientCustomerId: topup.customer_id ? String(topup.customer_id) : null,
  };
}

async function createBusinessTopup(req, res, next) {
  try {
    const businessId = Number(req.params.businessId);
    const funderId = req.user?.id;
    if (!Number.isSafeInteger(businessId) || !funderId) {
      throw new AppError('A valid business is required', 400, 'validation_failed');
    }
    // Owner/manager only. No team permission code exists for funding
    // Credit, and none is invented: the decision is role-based.
    const access = await canManageBusinessFinance(funderId, businessId);
    if (!access) {
      throw new AppError('Only the business owner or a manager can fund member Credit.', 403, 'business_credit_fund_required');
    }
    const memberId = req.body?.memberId || req.body?.member_id;
    const reason = String(req.body?.reason || '').trim();
    if (!memberId) throw new AppError('A member to fund is required', 400, 'credit_topup_member_required');
    if (!reason) throw new AppError('A funding reason is required', 400, 'credit_topup_reason_required');
    if (reason.length > 500) throw new AppError('Funding reason is too long', 400, 'credit_topup_reason_too_long');
    // The member resolves before the payment-method check, so an unknown
    // member still 404s exactly as before the G-22 method requirement.
    const { rows: [member] } = await db.query(
      `SELECT bm.member_id, u.id AS user_id
         FROM business_members bm JOIN users u ON u.id = bm.member_id
        WHERE bm.business_id = $1 AND bm.member_id = $2 AND bm.status = 'active'`,
      [businessId, String(memberId)]);
    if (!member) {
      throw new AppError('Member not found for this business', 404, 'credit_topup_member_not_found');
    }
    // G-22 (D-1317): the business payment method is required up front.
    // The service re-verifies the row (business, enabled, Stripe) inside
    // the creation transaction; this check is the clear early error.
    const businessPaymentMethodId = req.body?.businessPaymentMethodId || req.body?.business_payment_method_id || null;
    if (!businessPaymentMethodId || typeof businessPaymentMethodId !== 'string' || !businessPaymentMethodId.trim()) {
      throw new AppError(
        'A business payment method is required to fund member Credit. A personal card cannot fund a business-funded top-up.',
        400,
        'credit_topup_business_payment_method_required',
      );
    }
    const idempotencyKey = getIdempotencyKey(req);
    const { amountCents, currencyCode: requestedCurrencyCode } = req.body || {};
    const { requestIp, correlationId } = getRequestContext(req);

    // D-1581: the money lands in the recipient member's wallet, so the
    // currency is the recipient's verified-country currency, not the
    // funder's and not a client-supplied default.
    const resolved = await resolveTopupCurrencyFor(member.user_id, requestedCurrencyCode);
    const currencyCode = resolved.currencyCode;

    // The funder pays: step-up binds to the funder, not the recipient.
    if (topupRequiresStepup(amountCents)) {
      await verifyStepupChallenge({
        challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
        actorUserId: funderId,
        actionType: 'topup',
        code: req.body?.stepupCode || req.body?.stepup_code,
        expectedAmountCents: amountCents,
      });
    }

    // BO-10: the funder is the party whose money moves, so the compliance gate
    // (sanctions, identity tier) runs for the funder as well as the recipient.
    if (String(funderId) !== String(member.user_id)) {
      await evaluateFundingCompliance({
        customerId: funderId,
        amountCents,
        currencyCode,
        fundingMethod: 'stripe_topup',
        actorUserId: funderId,
        requestIp,
        correlationId,
      });
    }
    // Compliance gate for the recipient, with the funder as actor.
    await evaluateFundingCompliance({
      customerId: member.user_id,
      amountCents,
      currencyCode,
      fundingMethod: 'stripe_topup',
      actorUserId: funderId,
      requestIp,
      correlationId,
    });

    const { topup, clientSecret, replayed } = await topupService.createTopup({
      customerId: member.user_id,
      amountCents,
      currencyCode,
      countryCode: resolved.country,
      idempotencyKey,
      // D-1585: a business-funded top-up lands back on the Credit page
      // after any redirect step, like a self-service one.
      returnUrl: `${clientBaseUrl()}/business/${businessId}/workspace/credit?topup_return=1`,
      fundedBy: { userId: funderId, businessId, reason, businessPaymentMethodId: businessPaymentMethodId.trim() },
    });

    res.status(replayed ? 200 : 201).json({
      topup: formatBusinessTopup(topup),
      clientSecret,
      replayed,
    });
  } catch (err) {
    next(err);
  }
}

async function getBusinessTopup(req, res, next) {
  try {
    const businessId = Number(req.params.businessId);
    const access = await canManageBusinessFinance(req.user?.id, businessId);
    if (!access) throw new AppError('Business finance access is required.', 403, 'business_finance_required');
    const topup = await topupService.getBusinessTopup({ businessId, topupId: req.params.topupId });
    if (!topup) throw new AppError('Credit top-up not found', 404, 'credit_topup_not_found');
    res.json({ topup: { ...formatBusinessTopup(topup), retryTopupId: await retryTopupIdFor(topup.id) } });
  } catch (err) {
    next(err);
  }
}

// G-22 (D-1317): the business payment methods the funder can choose
// from. Only registered, enabled Stripe methods of this business are
// listed — a funder cannot fund from a method the business never
// registered. No provider account ids or secrets are returned: the
// row id plus display name is all the funding form needs.
async function listBusinessPaymentMethods(req, res, next) {
  try {
    const businessId = Number(req.params.businessId);
    const access = await canManageBusinessFinance(req.user?.id, businessId);
    if (!access) throw new AppError('Business finance access is required.', 403, 'business_finance_required');
    const { rows } = await db.query(
      `SELECT id, payment_provider, display_name, is_primary, last_verified_at, created_at
         FROM business_payment_methods
        WHERE business_id = $1 AND is_enabled = TRUE AND payment_provider = 'stripe'
        ORDER BY is_primary DESC, created_at ASC`,
      [businessId]
    );
    res.json({
      paymentMethods: rows.map((row) => ({
        id: String(row.id),
        paymentProvider: row.payment_provider,
        displayName: row.display_name || null,
        isPrimary: row.is_primary === true,
        lastVerifiedAt: row.last_verified_at,
        createdAt: row.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
}

// Group 13 Slice 4f (680, D-379): the funder retries a failed
// business-funded top-up from its own record. Same funder, business, and
// reason as the original (the service reuses the stored funding row);
// the recipient cannot retry it as self-service. The compliance gate
// re-runs for the recipient with the funder as actor, exactly as on
// create, before any persistent side effect.
async function retryBusinessTopup(req, res, next) {
  try {
    const businessId = Number(req.params.businessId);
    const funderId = req.user?.id;
    if (!Number.isSafeInteger(businessId) || !funderId) {
      throw new AppError('A valid business is required', 400, 'validation_failed');
    }
    const access = await canManageBusinessFinance(funderId, businessId);
    if (!access) {
      throw new AppError('Only the business owner or a manager can fund member Credit.', 403, 'business_credit_fund_required');
    }
    const original = await topupService.getBusinessTopup({ businessId, topupId: req.params.topupId });
    if (!original) {
      throw new AppError('Credit top-up not found', 404, 'credit_topup_not_found');
    }
    if (original.status !== 'failed') {
      throw new AppError('Only a failed top-up can be retried', 409, 'credit_topup_state_invalid');
    }
    const idempotencyKey = getIdempotencyKey(req);
    const { requestIp, correlationId } = getRequestContext(req);

    if (topupRequiresStepup(Number(original.amount_cents))) {
      await verifyStepupChallenge({
        challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
        actorUserId: funderId,
        actionType: 'topup',
        code: req.body?.stepupCode || req.body?.stepup_code,
        expectedAmountCents: Number(original.amount_cents),
      });
    }
    await evaluateFundingCompliance({
      customerId: original.customer_id,
      amountCents: Number(original.amount_cents),
      currencyCode: original.currency_code,
      fundingMethod: 'stripe_topup',
      actorUserId: funderId,
      requestIp,
      correlationId,
    });

    // D-1590: the retry names methods by the RECIPIENT's current
    // verified country (the money lands in their wallet), not the
    // funder's, and carries the server-computed return URL.
    const { country: recipientCountry } = await featureRegistry.verifiedCountry(original.customer_id);
    const { topup, clientSecret, replayed } = await topupService.retryBusinessTopup({
      businessId,
      funderId,
      topupId: req.params.topupId,
      idempotencyKey,
      countryCode: recipientCountry,
      returnUrl: `${clientBaseUrl()}/oxsteed-credit?topup_return=1`,
    });

    res.status(replayed ? 200 : 201).json({
      topup: { ...formatBusinessTopup(topup), retryTopupId: null },
      clientSecret,
      replayed,
    });
  } catch (err) {
    next(err);
  }
}

async function listBusinessTopups(req, res, next) {
  try {
    const businessId = Number(req.params.businessId);
    const access = await canManageBusinessFinance(req.user?.id, businessId);
    if (!access) throw new AppError('Business finance access is required.', 403, 'business_finance_required');
    const { rows, pagination } = await topupService.listBusinessTopups({
      businessId, limit: req.query.limit, offset: req.query.offset, includePagination: true,
    });
    res.json({ topups: rows.map(row => ({ ...formatBusinessTopup(row), currencyMinorUnits: creditCurrencyMinorUnits(row.currency_code) })), pagination });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/oxsteed-credit/stepup-challenges
 *
 * Issue a step-up challenge for a large top-up. The 6-digit code is emailed
 * to the customer; the response carries only the challenge id and expiry.
 * The client then calls POST /topups with { stepupChallengeId, stepupCode }.
 */
async function issueTopupStepupChallenge(req, res, next) {
  try {
    const customerId = req.user?.id;
    if (!customerId) {
      throw new AppError('Authentication is required', 401, 'auth_required');
    }
    const { amountCents, currencyCode: requestedCurrencyCode } = req.body || {};
    if (!topupRequiresStepup(amountCents)) {
      throw new AppError('A step-up challenge is not required for this amount', 400, 'credit_stepup_not_required');
    }
    // D-1581: the challenge binds to the verified-country currency, not
    // to a client-supplied default; a mismatched request is refused.
    const resolved = await resolveTopupCurrencyFor(customerId, requestedCurrencyCode);
    const { challenge, delivery } = await issueStepupChallenge({
      actorUserId: customerId,
      actorEmail: req.user?.email,
      actionType: 'topup',
      amountCents,
      currencyCode: resolved.currencyCode,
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
}

// D-1570: saved payment methods for one-tap reloads.
async function listPaymentMethods(req, res, next) {
  try {
    res.json({ methods: await paymentMethodService.listMethods(req.user.id) });
  } catch (err) {
    next(err);
  }
}

async function createPaymentMethodSetup(req, res, next) {
  try {
    // D-1581: the saved method is set up in the member's verified-country
    // currency; the client may not pick another one.
    const resolved = await resolveTopupCurrencyFor(req.user.id, req.body?.currencyCode);
    res.status(201).json(await paymentMethodService.createSetupIntent(req.user.id, {
      currency: resolved.currencyCode,
      countryCode: resolved.country,
    }));
  } catch (err) {
    next(err);
  }
}

async function confirmPaymentMethodSetup(req, res, next) {
  try {
    const method = await paymentMethodService.confirmSetupIntent(req.user.id, req.body?.setupIntentId);
    res.status(201).json({ method });
  } catch (err) {
    next(err);
  }
}

async function removePaymentMethod(req, res, next) {
  try {
    if (!/^\d{1,18}$/.test(String(req.params.id || ''))) {
      throw new AppError('Payment method not found', 404, 'credit_saved_method_not_found');
    }
    res.json(await paymentMethodService.removeMethod(req.user.id, req.params.id));
  } catch (err) {
    next(err);
  }
}

// D-1587: the top-up currency the server will resolve for this member,
// exposed read-only so the client tops up in the verified-country
// currency instead of its wallet currency (which 400s on mismatch,
// D-1581). No requested currency is accepted here: the answer is the
// resolved one, and an unresolvable country fails closed with the same
// code the create path returns.
async function getTopupCurrency(req, res, next) {
  try {
    const resolved = await resolveTopupCurrencyFor(req.user.id);
    res.json({
      currencyCode: resolved.currencyCode,
      country: resolved.country,
      source: resolved.source,
    });
  } catch (err) {
    next(err);
  }
}

// D-1588: the same resolved currency for a named member of a business,
// for the funder-side panel. The funder is owner/manager-gated and the
// member must be an active member of this business; the currency is the
// RECIPIENT's verified-country currency, not the funder's wallet
// currency, so a funder topping up a member abroad never hits the
// mismatch 400 either.
async function getBusinessMemberTopupCurrency(req, res, next) {
  try {
    const businessId = Number(req.params.businessId);
    if (!Number.isSafeInteger(businessId)) {
      throw new AppError('A valid business is required', 400, 'validation_failed');
    }
    const access = await canManageBusinessFinance(req.user?.id, businessId);
    if (!access) {
      throw new AppError('Only the business owner or a manager can fund member Credit.', 403, 'business_credit_fund_required');
    }
    const memberId = req.query?.memberId || req.query?.member_id;
    if (!memberId) throw new AppError('A member to fund is required', 400, 'credit_topup_member_required');
    const { rows: [member] } = await db.query(
      `SELECT bm.member_id, u.id AS user_id
         FROM business_members bm JOIN users u ON u.id = bm.member_id
        WHERE bm.business_id = $1 AND bm.member_id = $2 AND bm.status = 'active'`,
      [businessId, String(memberId)]);
    if (!member) {
      throw new AppError('Member not found for this business', 404, 'credit_topup_member_not_found');
    }
    const resolved = await resolveTopupCurrencyFor(member.user_id);
    res.json({
      currencyCode: resolved.currencyCode,
      country: resolved.country,
      source: resolved.source,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listPaymentMethods,
  createPaymentMethodSetup,
  confirmPaymentMethodSetup,
  removePaymentMethod,
  getTopupCurrency,
  getBusinessMemberTopupCurrency,
  createTopup,
  getTopup,
  retryTopup,
  listMyTopups,
  issueTopupStepupChallenge,
  createBusinessTopup,
  getBusinessTopup,
  retryBusinessTopup,
  listBusinessTopups,
  listBusinessPaymentMethods,
};
