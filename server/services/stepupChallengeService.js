'use strict';

/**
 * Step-up authentication for high-risk OxSteed Credit money actions
 * (Phase 5, gap 8).
 *
 * Required for:
 *   - customer top-ups at or above OXSTEED_CREDIT_STEPUP_THRESHOLD_CENTS
 *     (default 100000 = $1,000),
 *   - every settlement payout initiation (admin).
 *
 * Flow: the client calls issueStepupChallenge. Email-method challenges
 * email a 6-digit one-time code to the actor's verified email; TOTP-method
 * challenges (the admin credit action types, auth-audit item 12) store no
 * code and the admin proves the current code from their authenticator app.
 * The money endpoint receives { stepupChallengeId, stepupCode } and
 * verifies before executing. Challenges are short-lived
 * (OXSTEED_CREDIT_STEPUP_CODE_TTL_MINUTES, default 10), single-use, and
 * burn after 5 wrong attempts. Only the HMAC of an emailed code is stored,
 * never the code itself; TOTP codes are verified against the actor's
 * encrypted TOTP secret and each 30-second time-step can be consumed once.
 *
 * Delivery uses the existing email infra (server/services/emailService).
 * If no email transport is configured, issuance fails closed with
 * credit_stepup_delivery_unavailable rather than creating an
 * undeliverable challenge.
 */

const crypto = require('crypto');
const pool = require('../db');
const AppError = require('../utils/appError');
const { withTransaction } = require('../utils/transaction');
const emailService = require('./emailService');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { authenticator } = require('@otplib/v12-adapter');
const { decrypt } = require('../utils/encryption');
const { adminTotpEnabled } = require('../middleware/adminAuth');

const STEPUP_THRESHOLD_CENTS = Math.max(
  1,
  Number.parseInt(process.env.OXSTEED_CREDIT_STEPUP_THRESHOLD_CENTS || '100000', 10) || 100000
);
const STEPUP_CODE_TTL_MINUTES = Math.max(
  1,
  Number.parseInt(process.env.OXSTEED_CREDIT_STEPUP_CODE_TTL_MINUTES || '10', 10) || 10
);
const STEPUP_MAX_ATTEMPTS = 5;
// Phase 6 adds withdrawal, customer_transfer, and restaurant_conversion:
// the same fresh-challenge bar as large top-ups and settlement payouts.
// Phase 7 (gap 9) adds pending_action_approve: the checker proves a fresh
// challenge before approving a pending money movement.
const STEPUP_ACTION_TYPES = Object.freeze([
  'topup',
  'restaurant_topup',
  'settlement_payout',
  'withdrawal',
  'instant_payout',
  'agent_job_cancel',
  'customer_transfer',
  'restaurant_conversion',
  // Credit redesign (D-797/D-803): the account-letter download proves a
  // fresh step-up with a nominal 1-cent binding; the letter moves no money.
  'account_letter',
  'pending_action_approve',
  // ADM-079: maker step-up for the generic pending-actions endpoint.
  'pending_action_request',
  // ADM-186: approver step-up for agent-console credit adjustments.
  'agent_credit_adjustment_approve',
  // ADM-020: the KYC/AML review perimeter is one admin deep; decisions that
  // unlock fiat funding (identity tier grants, sanctions-hit clears) or move
  // a compliance case require a fresh step-up challenge.
  'compliance_verification_decision',
  'compliance_sanction_decision',
  'compliance_case_transition',
  // ADM-082: money-adjacent controls (wallet freeze/unfreeze, agreement
  // create/activate, entitlement grants) execute under a single admin;
  // require a fresh step-up challenge.
  'credit_account_status_update',
  'credit_agreement_create',
  'credit_agreement_transition',
  'credit_entitlement_upsert',
  // ADM-113: single-admin approval moves arbitrary sums via Stripe Transfer;
  // require a fresh step-up challenge.
  'restaurant_payout_approve',
  // ADM-112: manual refunds move arbitrary sums with a single grant and no
  // amount tiering; require a fresh step-up challenge per refund. (Full
  // two-person approval for refunds is a product decision for Emile.)
  'manual_refund',
  'food_refund',
  // Restaurant-side finding 4: admin approval of a support resolution
  // with a money amount requires an amount-bound step-up challenge.
  'support_resolution_approve',
  'restaurant_topup_approve',
  'fee_config_update',
  // ADM-016: the second admin (checker) in dual approval must prove a fresh
  // step-up challenge before the queued money movement executes.
  'money_movement_approve',
  // Audit fix (auth finding 13): approving a platform settings change
  // request (fees, escrow delay, dual-approval threshold, rail enablement)
  // is a single-admin money-adjacent decision; require a fresh step-up.
  'settings_change_approve',
  'marketplace_sla_policy_approve',
  // Audit fix (auth finding 15): processing an affiliate payout moves real
  // money on a single admin's say-so; the maker must prove a fresh step-up.
  'affiliate_payout_process',
  // Auth audit item 8: unfreezing the credit rail lifts the emergency stop
  // on money initiation; a fresh step-up is required.
  'credit_rail_unfreeze',
  // Nov 3 audit item 4: a super-admin subscription cancel ends billing
  // immediately on one admin's say-so; it carries the same fresh
  // step-up bar as the credit money-movement routes.
  'subscription_cancel',
  // Auth audit item 16: admin card issuance creates a spendable instrument
  // immediately; a fresh step-up is required.
  'credit_card_issue',
  // Licence readiness §5: a helper cash-out at or above the (per-currency)
  // step-up threshold needs a fresh emailed code.
  'helper_cashout',
  // Domain 7 #1 (2026-11-11 admin-ops audit): closing a main-app payment
  // dispute as approved/resolved records a pasted refund reference with no
  // fresh-auth proof; the decision requires a step-up challenge bound to
  // the requested refund amount.
  'payment_dispute_decision',
  // Domain 7 #2 (2026-11-11 admin-ops audit): restaurant-credit hold
  // release, wallet-status update, and load-request approve/decline unlock
  // customer funds or deny a payout on session auth alone; each now
  // requires a fresh admin step-up challenge.
  'restaurant_credit_hold_release',
  'restaurant_credit_wallet_status_update',
  'restaurant_credit_load_approve',
  'restaurant_credit_load_decline',
  // R-1: the maker proof for verifying a manual restaurant credit funding
  // submission (credits restaurant_credit_reserves once a second admin
  // approves). Migration 20261203021500 extends the action_type CHECK.
  'restaurant_credit_funding_verify',
  // R-2: the maker proof for changing OxSteed's published manual-funding
  // instructions (the account details restaurants are told to wire reserve
  // funding to). Migration 20261203040000 extends the action_type CHECK.
  'restaurant_funding_instructions_update',
]);

// Auth-audit item 12 (product decision): the admin credit step-up action
// types below verify against the admin's TOTP authenticator instead of an
// emailed 6-digit code. The second factor on every admin credit money
// movement is the authenticator, not the admin's email account. All other
// action types (customer/helper flows where TOTP is not mandatory) keep
// the emailed-code method. This set is the single source of truth; the
// oxsteed-credit controller's ADMIN_STEPUP_ACTION_TYPES is derived from it.
const TOTP_STEPUP_ACTION_TYPES = Object.freeze([
  'marketplace_sla_policy_approve',
  'settlement_payout',
  'withdrawal',
  'pending_action_approve',
  'pending_action_request',
  'agent_credit_adjustment_approve',
  'compliance_verification_decision',
  'compliance_sanction_decision',
  'compliance_case_transition',
  'credit_account_status_update',
  'credit_agreement_create',
  'credit_agreement_transition',
  'credit_entitlement_upsert',
  'manual_refund',
  'food_refund',
  'restaurant_topup_approve',
  'fee_config_update',
  'credit_rail_unfreeze',
  'credit_card_issue',
  // Audit fix (item 4, 2026-10-31): the dual-approval checker proof and the
  // restaurant-payout checker proof move to TOTP. The dual-approval queue
  // now guards affiliate, restaurant-payout, and top-up-clawback movements
  // above threshold, and its second admin's proof was only as strong as
  // that admin's email account. instant_payout deliberately stays on the
  // emailed method: it is user-facing, and TOTP step-up fails closed when
  // TOTP is not enrolled, which would break it.
  'money_movement_approve',
  'restaurant_payout_approve',
  // Nov 3 audit item 4: subscription cancels are admin actions, so the
  // proof is the admin's TOTP authenticator, not an emailed code.
  'subscription_cancel',
  // Domain 6 finding 6 (2026-11-13): the affiliate maker proof was email
  // OTP while the checker proof on the same flow is TOTP (item 4). The
  // maker moves the money, so the maker proves with the authenticator
  // too. No unenrolled maker is stranded: requireAdmin hard-blocks
  // TOTP-less admin sessions (403 admin_2fa_required, redirect
  // /admin/2fa-setup) before the route, and issuing here fails closed
  // with credit_stepup_totp_not_enabled when TOTP is not enrolled.
  'affiliate_payout_process',
  // Domain 7 #1 (2026-11-11 admin-ops audit): dispute decisions are admin
  // actions like manual refunds, so the proof is the admin's TOTP
  // authenticator, not an emailed code.
  'payment_dispute_decision',
  // Domain 7 #2 (2026-11-11 admin-ops audit): restaurant-credit hold
  // release, wallet-status update, and load-request approve/decline are
  // admin actions, so the proof is the admin's TOTP authenticator.
  'restaurant_credit_hold_release',
  'restaurant_credit_wallet_status_update',
  'restaurant_credit_load_approve',
  'restaurant_credit_load_decline',
  'restaurant_credit_funding_verify',
  'restaurant_funding_instructions_update',
]);

// Shared TOTP replay guard (Domain 6 #7): the 30-second step lives in
// totpReplayGuard; this service no longer keeps its own counter table.
const { consumeTotpCounter } = require('./totpReplayGuard');

function getStepupPepper() {
  return process.env.OXSTEED_CREDIT_STEPUP_PEPPER || process.env.JWT_SECRET || null;
}

function hashStepupCode(code) {
  const pepper = getStepupPepper();
  if (!pepper) throw new AppError('Step-up challenges are not configured', 503, 'credit_stepup_not_configured');
  return crypto.createHmac('sha256', pepper).update(`stepup:${String(code)}`).digest('hex');
}

function normalizeString(value, max = 255) {
  if (value === null || value === undefined) return '';
  const text = String(value).trim();
  return text.length > max ? text.slice(0, max) : text.slice(0, max);
}

/**
 * ADMIN-B1 subject binding: a challenge may be issued for one specific
 * record (subjectType + subjectId, e.g. money_movement_approval / 5).
 * The pair is both-or-neither: half a subject binds nothing and would
 * silently degrade to the old amount-only proof, so it fails closed.
 * Returns null when neither is supplied (legacy unbound issuance).
 */
function normalizeSubject(subjectType, subjectId) {
  const hasType = subjectType !== undefined && subjectType !== null && String(subjectType).trim() !== '';
  const hasId = subjectId !== undefined && subjectId !== null && String(subjectId).trim() !== '';
  if (!hasType && !hasId) return null;
  if (!hasType || !hasId) {
    throw new AppError('Step-up subject type and id must be supplied together', 400, 'credit_stepup_subject_invalid');
  }
  const type = String(subjectType).trim();
  const id = String(subjectId).trim();
  if (type.length > 64 || id.length > 128 || /[\u0000-\u001f\u007f]/.test(type) || /[\u0000-\u001f\u007f]/.test(id)) {
    throw new AppError('Step-up subject is invalid', 400, 'credit_stepup_subject_invalid');
  }
  return { subjectType: type, subjectId: id };
}

function formatChallenge(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    actorUserId: String(row.actor_user_id),
    actionType: row.action_type,
    amountCents: Number(row.amount_cents),
    currencyCode: row.currency_code,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    createdAt: row.created_at,
    method: row.method || 'email',
    subjectType: row.subject_type || null,
    subjectId: row.subject_id || null,
  };
}

/**
 * Resolve which second-factor method an action type uses. TOTP-only action
 * types fail closed when a caller explicitly asks for email, and vice
 * versa: the method is a property of the action, not of the caller.
 */
function resolveStepupMethod(actionType, requestedMethod) {
  const totpOnly = TOTP_STEPUP_ACTION_TYPES.includes(actionType);
  if (requestedMethod != null && requestedMethod !== '') {
    const method = String(requestedMethod).toLowerCase();
    if (method !== 'email' && method !== 'totp') {
      throw new AppError('Unsupported step-up method', 400, 'credit_stepup_method_invalid');
    }
    if (totpOnly && method !== 'totp') {
      throw new AppError('This action requires TOTP step-up verification', 400, 'credit_stepup_method_invalid');
    }
    if (!totpOnly && method !== 'email') {
      throw new AppError('This action requires email step-up verification', 400, 'credit_stepup_method_invalid');
    }
    return method;
  }
  return totpOnly ? 'totp' : 'email';
}

/**
 * Issue a challenge. Email-method challenges email a 6-digit one-time code
 * to the actor's verified email; TOTP-method challenges store no code and
 * the actor proves the current code from their authenticator app at verify
 * time. Returns the challenge id and expiry only; secrets never travel in
 * the API response.
 */
async function issueStepupChallenge({ actorUserId, actorEmail, actionType, amountCents, currencyCode = 'USD', method, subjectType, subjectId }) {
  if (!actorUserId) throw new AppError('Actor is required', 400, 'credit_stepup_actor_required');
  if (!STEPUP_ACTION_TYPES.includes(actionType)) {
    throw new AppError(`Unknown step-up action '${actionType}'`, 400, 'credit_stepup_action_invalid');
  }
  const stepupMethod = resolveStepupMethod(actionType, method);
  const amount = Number(amountCents);
  if (!Number.isInteger(amount) || amount <= 0) throw new AppError('Amount must be a positive integer number of cents', 400, 'credit_stepup_amount_invalid');
  const currency = String(currencyCode || 'USD').toUpperCase();
  const subject = normalizeSubject(subjectType, subjectId);

  if (stepupMethod === 'totp') {
    // Fail closed: a TOTP challenge is useless when the admin has no
    // authenticator enrolled (TOTP is mandatory for admins).
    if (!(await adminTotpEnabled(actorUserId))) {
      throw new AppError('TOTP must be enabled for step-up verification', 403, 'credit_stepup_totp_not_enabled');
    }
    const expiresAt = new Date(Date.now() + STEPUP_CODE_TTL_MINUTES * 60 * 1000).toISOString();
    const challenge = await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO oxsteed_credit_stepup_challenges
           (actor_user_id, action_type, amount_cents, currency_code, code_hash, method, max_attempts, expires_at, subject_type, subject_id)
         VALUES ($1, $2, $3, $4, NULL, 'totp', $5, $6, $7, $8)
         RETURNING *`,
        [actorUserId, actionType, amount, currency, STEPUP_MAX_ATTEMPTS, expiresAt, subject?.subjectType || null, subject?.subjectId || null]
      );
      return rows[0];
    }, 'credit_stepup_issue_totp');
    return { challenge: formatChallenge(challenge), delivery: 'totp' };
  }

  const email = normalizeString(actorEmail, 320);
  if (!email || !email.includes('@')) throw new AppError('A verified email is required for step-up verification', 400, 'credit_stepup_email_required');

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashStepupCode(code);
  const expiresAt = new Date(Date.now() + STEPUP_CODE_TTL_MINUTES * 60 * 1000).toISOString();

  const challenge = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO oxsteed_credit_stepup_challenges
         (actor_user_id, action_type, amount_cents, currency_code, code_hash, method, max_attempts, expires_at, subject_type, subject_id)
       VALUES ($1, $2, $3, $4, $5, 'email', $6, $7, $8, $9)
       RETURNING *`,
      [actorUserId, actionType, amount, currency, codeHash, STEPUP_MAX_ATTEMPTS, expiresAt, subject?.subjectType || null, subject?.subjectId || null]
    );
    return rows[0];
  }, 'credit_stepup_issue');

  // Fail closed on delivery: a challenge nobody can read must not exist.
  let delivered = false;
  try {
    // ADMIN-B1: name what the code authorizes (action, amount, and the
    // subject record when bound) so the approver can tell which payout
    // or approval they are proving, not just that a code exists.
    // D-2722: branded code block with a real text part.
    const authorizes = `This code authorizes: ${actionType} for ${amount} cents (${currency})`
      + (subject ? ` on ${subject.subjectType} ${subject.subjectId}` : '')
      + `. It expires in ${STEPUP_CODE_TTL_MINUTES} minutes. If you did not request this, ignore this email.`;
    const rendered = renderOxSteedEmail({
      eyebrow: 'OXSTEED SECURITY',
      title: 'Your OxSteed verification code',
      intro: authorizes,
      codeBlocks: [{ label: 'Verification code', code }],
    });
    const sent = await emailService.send({
      to: email,
      subject: 'Your OxSteed verification code',
      html: rendered.html,
      text: rendered.text,
    });
    delivered = Boolean(sent);
  } catch (error) {
    delivered = false;
  }
  if (!delivered) {
    await withTransaction(pool, async (client) => {
      await client.query(
        `UPDATE oxsteed_credit_stepup_challenges SET consumed_at = NOW() WHERE id = $1`,
        [challenge.id]
      );
    }, 'credit_stepup_burn_undelivered');
    throw new AppError('Verification code delivery is unavailable. Try again later.', 503, 'credit_stepup_delivery_unavailable');
  }
  return { challenge: formatChallenge(challenge), delivery: 'email' };
}

/**
 * Verify a presented TOTP code against the actor's authenticator. Throws
 * AppError on any failure. Wrong codes count attempts like the email path.
 * On success the per-admin time-step counter is consumed, so the same
 * 30-second code can never verify twice (replay guard).
 */
async function verifyTotpPresentation(client, { challenge, actorUserId, code }) {
  if (!(await adminTotpEnabled(actorUserId))) {
    throw new AppError('TOTP must be enabled for step-up verification', 403, 'credit_stepup_totp_not_enabled');
  }
  const { rows } = await client.query('SELECT totp_secret FROM users WHERE id = $1', [actorUserId]);
  const encryptedSecret = rows[0]?.totp_secret;
  if (!encryptedSecret) {
    throw new AppError('TOTP is not configured for this account', 403, 'credit_stepup_totp_not_configured');
  }
  let secret;
  try {
    secret = decrypt(encryptedSecret, { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: actorUserId });
  } catch {
    throw new AppError('TOTP verification is unavailable', 503, 'credit_stepup_totp_unavailable');
  }
  if (!secret) {
    throw new AppError('TOTP verification is unavailable', 503, 'credit_stepup_totp_unavailable');
  }
  authenticator.options = { window: 1 };
  const token = String(code).replace(/\D/g, '');
  let verified = false;
  try {
    verified = authenticator.verify({ secret, token });
  } catch {
    verified = false;
  }
  if (!verified) {
    const attempts = Number(challenge.attempts) + 1;
    const burned = attempts >= Number(challenge.max_attempts);
    await client.query(
      `UPDATE oxsteed_credit_stepup_challenges
          SET attempts = $2, consumed_at = CASE WHEN $3 THEN NOW() ELSE consumed_at END
        WHERE id = $1`,
      [challenge.id, attempts, burned]
    );
    throw new AppError('Verification code is incorrect', 403, 'credit_stepup_challenge_invalid', {
      attemptsRemaining: String(Math.max(0, Number(challenge.max_attempts) - attempts)),
    });
  }
  // Replay guard: a TOTP code stays valid for its 30-second window, so the
  // same code could otherwise be presented against a second challenge.
  // Shared guard (Domain 6 #7): each user consumes at most one TOTP
  // verification per time-step across every channel.
  if (!(await consumeTotpCounter(client, actorUserId))) {
    throw new AppError(
      'This verification code was already used. Wait for a new code from your authenticator app.',
      403,
      'credit_stepup_challenge_reused'
    );
  }
}

/**
 * Verify a presented code. Throws AppError on any failure (missing,
 * expired, consumed, attempts exhausted, wrong code). On success the
 * challenge is consumed (single-use). Wrong attempts are counted and the
 * challenge burns at the attempt limit. TOTP-method challenges verify the
 * code against the actor's authenticator instead of an emailed code hash.
 *
 * Amount binding (auth audit item 6): when the caller passes
 * expectedAmountCents, the challenge must have been issued for exactly
 * that amount (within amountToleranceCents, default 0). A mismatch fails
 * closed WITHOUT consuming the challenge or counting an attempt: a
 * wrong-amount challenge is a caller mismatch, not a failed
 * authentication, and burning it would let anyone holding a challenge id
 * destroy the legitimate owner's proof. Every money-moving caller passes
 * the amount it is about to move, resolved from the same source of truth
 * the issue side used; so do the money-adjacent sites with a stable
 * single amount (subscription_cancel binds the plan amount, a load
 * decline binds the load request's amount, a restaurant wallet-status
 * change binds the wallet's balance). Callers omit expectedAmountCents
 * only when the action carries no single acted-on amount, and the
 * carve-out is exactly this list, not a general "no amount" escape:
 * settings approvals (a change request carries a config key and old/new
 * values, not one amount); compliance decisions (verification, sanction,
 * case transition: they unlock funding or move a case, with no amount);
 * rail controls (credit_rail_unfreeze lifts the emergency stop, with no
 * amount); OxSteed Credit account/agreement/entitlement controls
 * (credit_account_status_update: the status form carries no balance;
 * credit_agreement_create/transition and credit_entitlement_upsert:
 * agreements and entitlements carry several limits at once, so no
 * single amount binds); and the credit-policy maker PUTs (fee schedule,
 * reserve policy, conversion policy), whose multi-field policy values
 * carry no single amount and whose checker side resolves null as well —
 * dual approval by a distinct second admin is the compensating control
 * there, as it is for the originally documented agent_job_cancel
 * exception. Two conventions keep issue and verify in agreement: an
 * action that must stay issuable with no positive amount binds to 1
 * (free-plan subscription cancels, no-refund dispute decisions,
 * zero-balance wallets), and a wallet balance that moves between issue
 * and verify fails closed with an amount mismatch — the admin retries
 * with a fresh challenge rather than the action proceeding unbound.
 * No tolerance case exists in the current flows: every bound site
 * resolves the same record at issue and verify time (or re-validates
 * the client-supplied amount exactly), so tolerance stays 0 unless a
 * future flow documents a fee/quote that legitimately moves the amount.
 *
 * Subject binding (ADMIN-B1): when the caller passes
 * expectedSubjectType + expectedSubjectId, the challenge must have been
 * issued for exactly that record. A mismatch, including a legacy
 * challenge with NULL subject columns, fails closed with 403
 * credit_stepup_subject_mismatch WITHOUT consuming the challenge or
 * counting an attempt, mirroring the amount rule. Subject-bound flows
 * are the dedicated issuers that hold the record id on both sides:
 * money-movement approvals, restaurant payout approve, affiliate payout
 * process, agent credit adjustment approve, and manual job refunds.
 * Carve-out: flows that issue through a generic challenge endpoint
 * (no record id in hand at issue time) stay amount-bound only, and
 * callers that omit the expected subject keep legacy behavior; that
 * list must shrink by wiring a dedicated issuer, never by expecting a
 * subject the issue side never bound.
 */
async function verifyStepupChallenge({ challengeId, actorUserId, actionType, code, expectedAmountCents, amountToleranceCents, expectedSubjectType, expectedSubjectId }) {
  const normalizedId = normalizeString(challengeId, 64);
  const normalizedCode = normalizeString(code, 32);
  if (!normalizedId || !normalizedCode) {
    throw new AppError('A step-up verification code is required for this action', 403, 'credit_stepup_challenge_required');
  }
  let expectedAmount = null;
  if (expectedAmountCents !== undefined && expectedAmountCents !== null) {
    expectedAmount = Number(expectedAmountCents);
    if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0) {
      throw new AppError('Expected step-up amount must be a positive integer number of cents', 400, 'credit_stepup_amount_invalid');
    }
  }
  let tolerance = 0;
  if (amountToleranceCents !== undefined && amountToleranceCents !== null) {
    tolerance = Number(amountToleranceCents);
    if (!Number.isSafeInteger(tolerance) || tolerance < 0) {
      throw new AppError('Step-up amount tolerance must be a non-negative integer number of cents', 400, 'credit_stepup_amount_invalid');
    }
  }
  const expectedSubject = normalizeSubject(expectedSubjectType, expectedSubjectId);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM oxsteed_credit_stepup_challenges WHERE id = $1 FOR UPDATE`,
      [normalizedId]
    );
    const challenge = rows[0];
    if (!challenge) {
      throw new AppError('Verification challenge not found', 403, 'credit_stepup_challenge_invalid');
    }
    if (String(challenge.actor_user_id) !== String(actorUserId) || challenge.action_type !== actionType) {
      throw new AppError('Verification challenge does not match this action', 403, 'credit_stepup_challenge_invalid');
    }
    if (expectedAmount !== null && Math.abs(Number(challenge.amount_cents) - expectedAmount) > tolerance) {
      throw new AppError('Verification challenge was not issued for this amount', 403, 'credit_stepup_amount_mismatch');
    }
    if (expectedSubject !== null
      && (challenge.subject_type !== expectedSubject.subjectType
        || String(challenge.subject_id ?? '') !== expectedSubject.subjectId)) {
      throw new AppError('Verification challenge was not issued for this record', 403, 'credit_stepup_subject_mismatch');
    }
    if (challenge.consumed_at) {
      throw new AppError('Verification challenge was already used', 403, 'credit_stepup_challenge_invalid');
    }
    if (new Date(challenge.expires_at).getTime() <= Date.now()) {
      throw new AppError('Verification code expired. Request a new one.', 403, 'credit_stepup_challenge_expired');
    }
    if (Number(challenge.attempts) >= Number(challenge.max_attempts)) {
      await client.query(`UPDATE oxsteed_credit_stepup_challenges SET consumed_at = NOW() WHERE id = $1`, [challenge.id]);
      throw new AppError('Too many wrong attempts. Request a new verification code.', 403, 'credit_stepup_challenge_invalid');
    }
    const method = challenge.method || 'email';
    // Defense in depth: TOTP-only action types never verify against an
    // email-issued challenge, including ones issued before the item-12
    // cutover. The emailed code path is dead for these actions.
    if (TOTP_STEPUP_ACTION_TYPES.includes(actionType) && method !== 'totp') {
      throw new AppError('This action requires TOTP step-up verification', 403, 'credit_stepup_challenge_invalid');
    }
    if (method === 'totp') {
      await verifyTotpPresentation(client, { challenge, actorUserId, code: normalizedCode });
    } else {
      const expected = hashStepupCode(normalizedCode);
      const expectedBuf = Buffer.from(challenge.code_hash, 'hex');
      const actualBuf = Buffer.from(expected, 'hex');
      const matches = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
      if (!matches) {
        const attempts = Number(challenge.attempts) + 1;
        const burned = attempts >= Number(challenge.max_attempts);
        await client.query(
          `UPDATE oxsteed_credit_stepup_challenges
              SET attempts = $2, consumed_at = CASE WHEN $3 THEN NOW() ELSE consumed_at END
            WHERE id = $1`,
          [challenge.id, attempts, burned]
        );
        throw new AppError('Verification code is incorrect', 403, 'credit_stepup_challenge_invalid', {
          attemptsRemaining: String(Math.max(0, Number(challenge.max_attempts) - attempts)),
        });
      }
    }
    await client.query(
      `UPDATE oxsteed_credit_stepup_challenges SET consumed_at = NOW() WHERE id = $1`,
      [challenge.id]
    );
    return { verified: true, challenge: formatChallenge({ ...challenge, consumed_at: new Date().toISOString() }) };
  }, 'credit_stepup_verify');
}

/**
 * Whether a top-up amount needs step-up. Payout initiation always needs it.
 * The threshold is amount-based and applies identically to withdrawals,
 * customer transfers, and restaurant conversions (Phase 6).
 */
function topupRequiresStepup(amountCents) {
  return Number(amountCents) >= STEPUP_THRESHOLD_CENTS;
}

// Generic alias: the rule is amount-based, not top-up-specific.
const amountRequiresStepup = topupRequiresStepup;

module.exports = {
  STEPUP_THRESHOLD_CENTS,
  STEPUP_CODE_TTL_MINUTES,
  STEPUP_MAX_ATTEMPTS,
  STEPUP_ACTION_TYPES,
  TOTP_STEPUP_ACTION_TYPES,
  issueStepupChallenge,
  verifyStepupChallenge,
  topupRequiresStepup,
  amountRequiresStepup,
  formatChallenge,
};
