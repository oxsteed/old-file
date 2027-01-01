'use strict';

// P2-4-F04: parcel-delivery driver payouts. Drivers could claim and complete
// paid deliveries with no payout lifecycle at all. Payouts accrue from the
// job's quoted driver_payout_cents (never request input) when a job reaches
// 'delivered'. Money never moves automatically: accrued -> approved ->
// paid requires explicit ops actions, and 'paid' requires a Stripe transfer
// id verified against Stripe (G9-B8, D-745) — enforced here, by the rail
// gate, and by the DB constraint on a non-empty reference. ADMIN-B3 adds
// the one other honest close: evidence of a payment already made outside
// Stripe (bank/Venmo/other), recorded by one operator and attested by a
// second, distinct operator. It records evidence only; no money moves.

const pool = require('../db');
const AppError = require('../utils/appError');
const driverPayoutDestination = require('../security/driverPayoutDestinationPrivate');
const { assertCreditRailEnabled } = require('./oxsteedCreditService');
const { deliveryPayoutEligible } = require('./localDeliveryFunding');

// G9-B8 (D-745): a Stripe transfer id is the only reference that counts
// as proof a driver was paid. The transfer is retrieved from Stripe and
// matched (amount, currency, not reversed) before the row flips to paid.
// A bank/Venmo confirmation number or any other free text is attestation,
// not verification, and is refused. ADMIN-B4 narrows the old limit: one
// transfer reference can now pay exactly one payout (application
// pre-check plus a unique partial index, migration 20261211181000), and
// the transfer's destination must match the driver's recorded Stripe
// destination (connect_accounts), snapshotted on the payout row.
// D-2115 (ADMIN-B4 completion): a driver with no recorded connect
// account now fails closed instead of passing match-if-known, because a
// same-amount transfer to the wrong account is indistinguishable from
// the right one without a recorded destination. The tradeoff: a payout
// already sent by Stripe transfer to an unrecorded account cannot be
// marked paid until that account is recorded for the driver (helper
// Stripe onboarding writes connect_accounts); a driver paid outside
// Stripe still closes through the external-evidence path below. No
// destination is ever invented here.
const TRANSFER_ID_RE = /^tr_[A-Za-z0-9]+$/;

function defaultStripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return require('../practice/stripeClient.js').getStripeClient();
}

function transferDestinationId(transfer) {
  const destination = transfer?.destination;
  if (!destination) return null;
  if (typeof destination === 'string') return destination;
  return destination.id ? String(destination.id) : null;
}

async function verifyDriverPayoutTransfer({ stripeClient, reference, payout, expectedDestinationAccountId }) {
  if (!TRANSFER_ID_RE.test(reference)) {
    fail('Payment reference must be the Stripe transfer id (tr_...) that paid this driver', 'driver_payout_reference_invalid', 400);
  }
  // An explicitly passed null client means "no Stripe" (the unconfigured
  // case, hermetic in tests); an absent client falls back to the env key.
  const stripe = stripeClient === undefined ? defaultStripeClient() : stripeClient;
  if (!stripe) {
    fail('Stripe is not configured, so the payment reference cannot be verified', 'driver_payout_rail_unavailable', 503);
  }
  let transfer;
  try {
    transfer = await stripe.transfers.retrieve(reference);
  } catch (error) {
    if (error && (error.statusCode === 404 || error.code === 'resource_missing')) {
      fail('No Stripe transfer matches this payment reference', 'driver_payout_reference_not_found', 409);
    }
    throw new AppError('The payment reference could not be verified against Stripe', 503, 'driver_payout_reference_unverifiable');
  }
  // Stripe reports reversed=false for a partially reversed transfer.
  // An exact paid payout requires the requested object and zero reversed
  // minor units, not just the full-reversal boolean.
  if (!transfer || transfer.id !== reference) {
    fail('The returned Stripe transfer does not match this payment reference', 'driver_payout_reference_unverifiable', 503);
  }
  if (transfer.reversed === true || (Number.isSafeInteger(transfer.amount_reversed) && transfer.amount_reversed > 0)) {
    fail('The Stripe transfer for this payment reference was wholly or partially reversed', 'driver_payout_reference_reversed', 409);
  }
  if (transfer.reversed !== false || transfer.amount_reversed !== 0) {
    fail('Stripe transfer reversal evidence could not be verified', 'driver_payout_reference_unverifiable', 503);
  }
  if (Number(transfer.amount) !== Number(payout.payout_cents)) {
    fail('The Stripe transfer amount does not match this payout', 'driver_payout_reference_amount_mismatch', 409);
  }
  // Payout rows carry no currency column; delivery pricing is USD.
  if (String(transfer.currency || '').toUpperCase() !== 'USD') {
    fail('The Stripe transfer currency does not match this payout', 'driver_payout_reference_currency_mismatch', 409);
  }
  // ADMIN-B4 / D-2115: destination verification is mandatory. No
  // recorded destination means the transfer cannot be proven to have
  // reached this driver, so it fails closed; a missing transfer
  // destination likewise mismatches a recorded one.
  if (!expectedDestinationAccountId) {
    fail('This driver has no recorded Stripe payout account, so the transfer destination cannot be verified. Record the driver payout account first, or close a non-Stripe payment through external evidence.', 'driver_payout_destination_unknown', 409);
  }
  if (transferDestinationId(transfer) !== String(expectedDestinationAccountId)) {
    fail('The Stripe transfer destination does not match this driver payout account', 'driver_payout_destination_mismatch', 409);
  }
  return transfer;
}

const PAYOUT_STATUSES = new Set(['accrued', 'approved', 'paid', 'voided']);
const PAYOUT_TRANSITIONS = {
  accrued: new Set(['accrued', 'approved', 'voided']),
  approved: new Set(['approved', 'paid', 'voided']),
  paid: new Set(['paid']),
  voided: new Set(['voided']),
};

function fail(message, code = 'driver_payout_conflict', status = 409) {
  throw new AppError(message, status, code);
}

function driverOf(job) {
  return job.helper_user_id || job.internal_driver_user_id || null;
}

// Idempotent accrual inside the delivery-status transaction. The caller must
// hold a row lock on the job (FOR UPDATE) and be in 'delivered' transition.
async function accrueDriverPayout(client, job) {
  const driverUserId = driverOf(job);
  const payoutCents = Number(job.driver_payout_cents || 0);
  if (!driverUserId || !Number.isInteger(payoutCents) || payoutCents <= 0) return null;
  const { rows: [payout] } = await client.query(
    `INSERT INTO delivery_driver_payouts (delivery_job_id, driver_user_id, payout_cents, status)
     VALUES ($1, $2, $3, 'accrued')
     ON CONFLICT (delivery_job_id) DO NOTHING
     RETURNING *`,
    [job.id, driverUserId, payoutCents]
  );
  return payout || null;
}

async function getPayout(client, payoutId, { lock = false } = {}) {
  const { rows: [payout] } = await client.query(
    `SELECT * FROM delivery_driver_payouts WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
    [payoutId]
  );
  if (!payout) fail('Driver payout not found', 'driver_payout_not_found', 404);
  return payout;
}

function assertTransition(payout, nextStatus) {
  if (!PAYOUT_STATUSES.has(nextStatus)) fail('Unsupported payout status', 'driver_payout_status_invalid', 400);
  if (!PAYOUT_TRANSITIONS[payout.status]?.has(nextStatus)) {
    fail('Payout status transition is not allowed', 'driver_payout_transition_invalid');
  }
}

// D-2: the operator who last changed the payout amount must not be the one
// who approves it, so an adjustment can never be approved by its own author.
async function assertApproverDidNotAdjust(client, payoutId, approverUserId) {
  const { rows: [latest] } = await client.query(
    `SELECT adjusted_by_user_id FROM delivery_payout_adjustments
      WHERE payout_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [payoutId]
  );
  if (latest?.adjusted_by_user_id && String(latest.adjusted_by_user_id) === String(approverUserId)) {
    fail('The operator who adjusted this payout cannot also approve it', 'driver_payout_self_approve_adjustment', 403);
  }
}

async function approvePayout(client, payoutId, approverUserId, note) {
  // Lock job before payout, matching payment/refund and accrual ordering.
  // Do not approve a historical accrual created after an unfunded pickup.
  // Existing recorded payments/transfer evidence stay accessible for
  // reconciliation; no automatic void or compensation clawback.
  const {rows:[job]} = await client.query(`SELECT j.* FROM delivery_jobs j
    JOIN delivery_driver_payouts p ON p.delivery_job_id=j.id
    WHERE p.id=$1 FOR UPDATE OF j`, [payoutId]);

  const payout = await getPayout(client, payoutId, { lock: true });
  assertTransition(payout, 'approved');
  if (!job || job.status !== 'delivered' || !await deliveryPayoutEligible(client, job)) {
    fail('Driver payout requires reconciliation of funded pickup evidence', 'driver_payout_reconciliation_required');
  }

  if (payout.status === 'approved') {
    // Audit item 8: legacy rows were approved before approver recording
    // began, so they carry approved_by_user_id NULL and the mark-paid
    // separation check cannot run. Re-approving such a row stamps the
    // approver exactly once; a different operator must then mark it paid.
    // Rows with a recorded approver stay an idempotent no-op.
    if (payout.approved_by_user_id == null) {
      await assertApproverDidNotAdjust(client, payoutId, approverUserId);
      const { rows: [updated] } = await client.query(
        `UPDATE delivery_driver_payouts
            SET approved_by_user_id = $2,
                approved_at = NOW(),
                updated_at = NOW()
          WHERE id = $1 AND status = 'approved' AND approved_by_user_id IS NULL
          RETURNING *`,
        [payoutId, approverUserId]
      );
      if (!updated) fail('Payout status changed concurrently');
      return updated;
    }
    return payout;
  }
  await assertApproverDidNotAdjust(client, payoutId, approverUserId);
  const { rows: [updated] } = await client.query(
    `UPDATE delivery_driver_payouts
        SET status = 'approved',
            approved_by_user_id = $2,
            approved_at = NOW(),
            note = COALESCE($3, note),
            updated_at = NOW()
      WHERE id = $1 AND status = 'accrued'
      RETURNING *`,
    [payoutId, approverUserId, note ? String(note).slice(0, 1000) : null]
  );
  if (!updated) fail('Payout status changed concurrently');
  return updated;
}

// Fails closed: marking paid requires a payment reference that proves the
// money actually moved through the provider rail — a Stripe transfer id
// retrieved from Stripe and matched to this payout (amount, currency, not
// reversed). A free-text reference proves nothing and is refused. The
// credit rail gate runs first (same as the restaurant payout path): no
// mark-paid while the rail is off or frozen. No reference, no payout.
async function markPayoutPaid(client, payoutId, payerUserId, paymentReference, note, deps = {}) {
  const payout = await getPayout(client, payoutId, { lock: true });
  assertTransition(payout, 'paid');
  const reference = String(paymentReference || '').trim().slice(0, 200);
  if (!reference) fail('A payment reference is required to mark a payout paid', 'driver_payout_reference_required', 400);
  if (payout.status === 'paid') {
    if (payout.payment_reference !== reference) fail('Payout already recorded with a different reference');
    return payout;
  }
  // Separation of duties: the operator who approved a payout must not be
  // the one who marks it paid. Audit item 8 closes the legacy null-approver
  // hole: a NULL approver now fails closed here. The row must be
  // re-approved first (approvePayout stamps the approver), after which a
  // different operator must mark it paid. No approver is ever invented:
  // the stamped approver is the operator who actually re-approved.
  if (payout.approved_by_user_id == null) {
    fail('This payout was approved before approver recording began; re-approve it first so the approver is recorded', 'driver_payout_approver_unknown', 403);
  }
  if (String(payout.approved_by_user_id) === String(payerUserId)) {
    fail('The approving operator cannot also mark this payout paid', 'driver_payout_self_mark_paid', 403);
  }
  // G9-B8 (D-745): rail verification, not attestation. The gate and the
  // transfer check run after the separation checks (so those keep their
  // existing codes) and before the UPDATE, inside the same transaction
  // that holds the payout row lock — verify-then-flip is atomic.
  // ADMIN-B4: one transfer pays one payout. The idempotent replay above
  // already returned for this row's own reference; a reference recorded
  // on any other payout is reuse, refused before Stripe is consulted.
  // The unique partial index (migration 20261211181000) is the backstop
  // for two concurrent mark-paids racing past this pre-check.
  const { rows: [reused] } = await client.query(
    `SELECT id FROM delivery_driver_payouts
      WHERE payment_reference = $1 AND id <> $2
      LIMIT 1`,
    [reference, payoutId]
  );
  if (reused) {
    fail('This payment reference already paid another driver payout', 'driver_payout_reference_reused', 409);
  }
  await assertCreditRailEnabled(client);
  // ADMIN-B4 / D-2115: resolve the driver's recorded Stripe
  // destination; never invent one. No recorded account fails closed
  // before Stripe is consulted, so an unverifiable transfer can never
  // close the payout.
  const { rows: [connectAccount] } = await client.query(
    `SELECT stripe_account_id FROM connect_accounts WHERE user_id = $1 LIMIT 1`,
    [payout.driver_user_id]
  );
  const recordedDestination = connectAccount?.stripe_account_id
    ? String(connectAccount.stripe_account_id)
    : null;
  if (!recordedDestination) {
    fail('This driver has no recorded Stripe payout account, so the transfer destination cannot be verified. Record the driver payout account first, or close a non-Stripe payment through external evidence.', 'driver_payout_destination_unknown', 409);
  }
  await verifyDriverPayoutTransfer({
    stripeClient: deps.stripe,
    reference,
    payout,
    expectedDestinationAccountId: recordedDestination,
  });
  // Snapshot where the money actually went: the matched recorded account.
  const destinationSnapshot = recordedDestination;
  let updated;
  try {
    ({ rows: [updated] } = await client.query(
      `UPDATE delivery_driver_payouts
          SET status = 'paid',
              paid_at = NOW(),
              paid_by_user_id = $2,
              payment_reference = $3,
              note = COALESCE($4, note),
              stripe_destination_account_id = COALESCE($5, stripe_destination_account_id),
              updated_at = NOW()
        WHERE id = $1 AND status = 'approved'
        RETURNING *`,
      [payoutId, payerUserId, reference, note ? String(note).slice(0, 1000) : null, destinationSnapshot]
    ));
  } catch (error) {
    // Concurrent reuse raced past the pre-check; the unique index caught
    // it. Same operator-facing code as the pre-check.
    if (error && error.code === '23505'
      && (!error.constraint || String(error.constraint).includes('payment_reference'))) {
      fail('This payment reference already paid another driver payout', 'driver_payout_reference_reused', 409);
    }
    throw error;
  }
  if (!updated) fail('Payout status changed concurrently');
  return updated;
}

// ─── ADMIN-B3: non-Stripe payment evidence ────────────────────────────
// A driver paid by bank transfer or Venmo could never be marked paid:
// the only close was a Stripe transfer id. This path records evidence
// of a payment already made outside the platform and closes the payout
// only after a second operator attests. Fails closed at every step:
// no destination or reference, no record; no attestation, no close;
// the attestor can never be the recorder; the recorder can never be
// the approver (same separation as mark-paid). No money moves here.

const EXTERNAL_EVIDENCE_METHODS = new Set(['bank', 'venmo', 'other']);

function validateExternalEvidenceInput(input = {}) {
  const method = String(input.method || '').trim().toLowerCase();
  if (!EXTERNAL_EVIDENCE_METHODS.has(method)) {
    fail('Payment method must be bank, venmo, or other', 'driver_payout_evidence_method_invalid', 400);
  }
  const destination = String(input.destination || '').trim().slice(0, 200);
  if (destination.length < 3) {
    fail('A payment destination is required (for example a Venmo handle or bank name with last 4 digits)', 'driver_payout_evidence_destination_required', 400);
  }
  // Destination is a label, never a credential: refuse anything that
  // looks like a full account or card number so one is never stored.
  if (/\d{9,}/.test(destination.replace(/[\s-]/g, ''))) {
    fail('Record only a destination label (handle or last 4 digits), never a full account number', 'driver_payout_evidence_destination_unsafe', 400);
  }
  const reference = String(input.reference || '').trim().slice(0, 200);
  if (reference.length < 3) {
    fail('An external payment reference is required', 'driver_payout_evidence_reference_required', 400);
  }
  if (TRANSFER_ID_RE.test(reference)) {
    fail('A Stripe transfer id must be marked paid through the Stripe path so it can be verified', 'driver_payout_evidence_reference_is_stripe', 400);
  }
  const note = input.note ? String(input.note).trim().slice(0, 1000) : null;
  // The amount actually paid outside the platform, in cents. Required:
  // attestation compares it with payout_cents and fails closed on any
  // mismatch, so evidence can never close a payout for a different sum.
  const amountCents = Number(input.amountCents ?? input.amount_cents);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    fail('The amount paid is required, in cents', 'driver_payout_evidence_amount_required', 400);
  }
  return { method, destination, reference, note, amountCents };
}

async function assertEvidenceReferenceUnused(client, payoutId, reference) {
  const { rows: [paidClash] } = await client.query(
    `SELECT id FROM delivery_driver_payouts
      WHERE payment_reference = $1 AND id <> $2
      LIMIT 1`,
    [reference, payoutId]
  );
  if (paidClash) {
    fail('This payment reference already paid another driver payout', 'driver_payout_reference_reused', 409);
  }
  const { rows: [evidenceClash] } = await client.query(
    `SELECT id FROM delivery_driver_payout_external_evidence
      WHERE reference = $1 AND payout_id <> $2
        AND status IN ('pending_attestation', 'attested')
      LIMIT 1`,
    [reference, payoutId]
  );
  if (evidenceClash) {
    fail('This payment reference already paid another driver payout', 'driver_payout_reference_reused', 409);
  }
}

function assertApprovedForEvidence(payout) {
  if (payout.status !== 'approved') {
    fail('External payment evidence can only be recorded on an approved payout', 'driver_payout_transition_invalid');
  }
  if (payout.approved_by_user_id == null) {
    fail('This payout was approved before approver recording began; re-approve it first so the approver is recorded', 'driver_payout_approver_unknown', 403);
  }
}

async function recordExternalEvidence(client, payoutId, recorderUserId, input) {
  const { method, destination, reference, note, amountCents } = validateExternalEvidenceInput(input);
  const payout = await getPayout(client, payoutId, { lock: true });
  assertApprovedForEvidence(payout);
  if (amountCents !== Number(payout.payout_cents)) {
    fail('The amount paid does not match the payout amount', 'driver_payout_evidence_amount_mismatch', 409);
  }
  if (String(payout.approved_by_user_id) === String(recorderUserId)) {
    fail('The approving operator cannot record the external payment evidence', 'driver_payout_evidence_recorder_is_approver', 403);
  }
  const { rows: [pending] } = await client.query(
    `SELECT id FROM delivery_driver_payout_external_evidence
      WHERE payout_id = $1 AND status = 'pending_attestation'
      LIMIT 1`,
    [payoutId]
  );
  if (pending) {
    fail('External payment evidence is already awaiting attestation for this payout', 'driver_payout_evidence_pending', 409);
  }
  await assertEvidenceReferenceUnused(client, payoutId, reference);
  const destinationKeys = driverPayoutDestination.prepareWriter();
  try {
    const { rows: [evidence] } = await client.query(
      `INSERT INTO delivery_driver_payout_external_evidence
         (payout_id, method, destination, reference, note, amount_cents, recorded_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [payoutId, method, destination, reference, note, amountCents, recorderUserId]
    );
    await driverPayoutDestination.afterEvidenceInsert(client, evidence, destinationKeys);
    return evidence;
  } catch (error) {
    if (error && error.code === '23505') {
      fail('External payment evidence conflicts with an existing record for this payout or reference', 'driver_payout_evidence_conflict', 409);
    }
    throw error;
  }
}

async function getPendingEvidence(client, payoutId) {
  const { rows: [evidence] } = await client.query(
    `SELECT * FROM delivery_driver_payout_external_evidence
      WHERE payout_id = $1 AND status = 'pending_attestation'
      FOR UPDATE`,
    [payoutId]
  );
  if (!evidence) {
    fail('No external payment evidence is awaiting attestation for this payout', 'driver_payout_evidence_not_found', 404);
  }
  return evidence;
}

// Attestation is the close: only here does the payout flip to paid,
// with the external reference as its payment_reference (so the unique
// reference index covers this path too) and the recorder as the payer.
// The attestor may be the approver: the separations that matter are
// recorder versus attestor and recorder versus the current approver,
// both re-checked here (ADMIN-NEW-1).
async function attestExternalEvidence(client, payoutId, attestorUserId) {
  const payout = await getPayout(client, payoutId, { lock: true });
  assertApprovedForEvidence(payout);
  const evidence = await getPendingEvidence(client, payoutId);
  if (String(evidence.recorded_by_user_id) === String(attestorUserId)) {
    fail('The operator who recorded this evidence cannot attest it; a second operator must attest', 'driver_payout_evidence_self_attestation', 403);
  }
  // ADMIN-NEW-1: re-check recorder against the CURRENT approver, not
  // only the approver at record time. An amount adjustment resets
  // approval (and now withdraws pending evidence), but legacy pending
  // evidence recorded before that fix, or any approval change since
  // recording, must not let recorder and approver be the same person.
  if (String(evidence.recorded_by_user_id) === String(payout.approved_by_user_id)) {
    fail('The operator who recorded this evidence is now the approving operator, so it cannot be attested. Withdraw it and record fresh evidence.', 'driver_payout_evidence_recorder_is_approver', 403);
  }
  // Fail closed on amount: evidence recorded before amount capture
  // (null) or for a different sum than the payout now carries can
  // never close it. Withdraw and re-file with the amount paid.
  if (evidence.amount_cents === null || evidence.amount_cents === undefined) {
    fail('This evidence has no recorded amount. Withdraw it and record the amount paid.', 'driver_payout_evidence_amount_missing', 409);
  }
  if (Number(evidence.amount_cents) !== Number(payout.payout_cents)) {
    fail('The amount paid does not match the payout amount', 'driver_payout_evidence_amount_mismatch', 409);
  }
  await assertEvidenceReferenceUnused(client, payoutId, evidence.reference);
  await assertCreditRailEnabled(client);
  const { rows: [attested] } = await client.query(
    `UPDATE delivery_driver_payout_external_evidence
        SET status = 'attested', attested_by_user_id = $2, attested_at = NOW()
      WHERE id = $1 AND status = 'pending_attestation'
      RETURNING *`,
    [evidence.id, attestorUserId]
  );
  if (!attested) fail('External payment evidence changed concurrently');
  let updated;
  try {
    ({ rows: [updated] } = await client.query(
      `UPDATE delivery_driver_payouts
          SET status = 'paid',
              paid_at = NOW(),
              paid_by_user_id = $2,
              payment_reference = $3,
              note = COALESCE($4, note),
              updated_at = NOW()
        WHERE id = $1 AND status = 'approved'
        RETURNING *`,
      [payoutId, evidence.recorded_by_user_id, evidence.reference, evidence.note]
    ));
  } catch (error) {
    if (error && error.code === '23505'
      && (!error.constraint || String(error.constraint).includes('payment_reference'))) {
      fail('This payment reference already paid another driver payout', 'driver_payout_reference_reused', 409);
    }
    throw error;
  }
  if (!updated) fail('Payout status changed concurrently');
  return { payout: updated, evidence: attested };
}

// The recorder can withdraw a mistaken record before attestation so a
// corrected one can be filed; the row stays as the audit trail.
async function withdrawExternalEvidence(client, payoutId, actorUserId) {
  const payout = await getPayout(client, payoutId, { lock: true });
  assertApprovedForEvidence(payout);
  const evidence = await getPendingEvidence(client, payoutId);
  if (String(evidence.recorded_by_user_id) !== String(actorUserId)) {
    fail('Only the operator who recorded this evidence can withdraw it', 'driver_payout_evidence_withdraw_forbidden', 403);
  }
  const { rows: [withdrawn] } = await client.query(
    `UPDATE delivery_driver_payout_external_evidence
        SET status = 'withdrawn', withdrawn_by_user_id = $2, withdrawn_at = NOW()
      WHERE id = $1 AND status = 'pending_attestation'
      RETURNING *`,
    [evidence.id, actorUserId]
  );
  if (!withdrawn) fail('External payment evidence changed concurrently');
  return withdrawn;
}

async function voidPayout(client, payoutId, actorUserId, note) {
  const payout = await getPayout(client, payoutId, { lock: true });
  assertTransition(payout, 'voided');
  // Re-voiding is idempotent and keeps the original void stamps: the
  // first void is the one the weekly report and the audit trail show.
  if (payout.status === 'voided') return payout;
  const reason = note ? String(note).slice(0, 1000) : null;
  const { rows: [updated] } = await client.query(
    `UPDATE delivery_driver_payouts
        SET status = 'voided',
            voided_at = NOW(),
            voided_by_user_id = $3,
            void_reason = $2,
            note = COALESCE($2, note),
            updated_at = NOW()
      WHERE id = $1 AND status IN ('accrued','approved')
      RETURNING *`,
    [payoutId, reason, actorUserId || null]
  );
  if (!updated) fail('Payout status changed concurrently');
  return updated;
}

module.exports = {
  PAYOUT_STATUSES,
  PAYOUT_TRANSITIONS,
  driverOf,
  accrueDriverPayout,
  getPayout,
  approvePayout,
  markPayoutPaid,
  validateExternalEvidenceInput,
  recordExternalEvidence,
  attestExternalEvidence,
  withdrawExternalEvidence,
  voidPayout,
  fail,
};
