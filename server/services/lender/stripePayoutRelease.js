'use strict';

const AppError = require('../../utils/appError');
const { recordLenderAudit } = require('./audit');
const payoutRails = require('../payoutRails');

function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return require('../../practice/stripeClient.js').getStripeClient();
}

async function resolveConnectDestination(client, lenderUserId) {
  const { rows } = await client.query(
    `SELECT ca.stripe_account_id, ca.payouts_enabled
       FROM connect_accounts ca
      WHERE ca.user_id = $1`,
    [lenderUserId],
  );
  const row = rows[0];
  if (!row?.stripe_account_id) {
    throw new AppError(
      'Link a Stripe Connect account with payouts enabled before receiving lender payouts.',
      409,
      'lender_payout_no_connected_account',
    );
  }
  if (row.payouts_enabled !== true) {
    throw new AppError(
      'Stripe Connect payouts are not enabled for this lender.',
      409,
      'lender_payout_connect_not_ready',
    );
  }
  return row.stripe_account_id;
}

/**
 * Outbound lender credit: platform balance → Connect Express account (same pattern as
 * oxsteed_credit_settlements). Stripe pays down to the linked bank on the connected account.
 */
async function executePayoutToBank(client, {
  lenderUserId,
  amountCents,
  currency = 'usd',
  idempotencyRef,
  entityType,
  entityId,
  updateSql,
}) {
  const destination = await resolveConnectDestination(client, lenderUserId);
  const outboundRef = `lender-${entityType}:${idempotencyRef}`;
  const stripe = getStripe();
  // Fail closed: without a configured provider or a positive amount
  // there is no payout, so nothing may be recorded as initiated or
  // released. The throw rolls the caller's transaction back to its
  // pre-release state instead of committing a null-transfer release.
  if (!stripe) {
    throw new AppError('Stripe is not configured for lender payouts.', 503, 'lender_payout_stripe_unavailable');
  }
  const transfer = await payoutRails.executeTransfer({
    purpose: 'lender_payout',
    stripe,
    amountMinor: amountCents,
    currency: String(currency || 'usd').toLowerCase(),
    destinationAccountId: destination,
    metadata: {
      oxsteed_lender_entity_type: entityType,
      oxsteed_lender_entity_id: String(entityId),
      oxsteed_lender_user_id: String(lenderUserId),
    },
    idempotencyKey: `lender-transfer:${entityType}:${idempotencyRef}`,
    referenceError: { message: 'Stripe did not return a transfer id.', status: 502, code: 'lender_payout_transfer_failed' },
  });
  const transferId = transfer.id;
  await client.query(updateSql, [
    entityId,
    destination,
    outboundRef,
    transferId,
  ]);
  await recordLenderAudit(client, {
    eventType: 'lender_payout_transfer_initiated',
    entityType: `lender_${entityType}`,
    entityId,
    actorUserId: lenderUserId,
    payload: { amountCents, destination, transferId, outboundRef },
  });
  return { destination, transferId, outboundRef };
}

async function executePayoutReleaseTransfer(client, { lenderUserId, amountCents, releaseId }) {
  return executePayoutToBank(client, {
    lenderUserId,
    amountCents,
    idempotencyRef: releaseId,
    entityType: 'payout_release',
    entityId: releaseId,
    updateSql: `UPDATE lender_payout_releases
                   SET payout_destination_ref = $2,
                       stripe_outbound_ref = $3,
                       stripe_transfer_id = COALESCE($4, stripe_transfer_id)
                 WHERE id = $1`,
  });
}

async function executeWithdrawalTransfer(client, { lenderUserId, amountCents, withdrawalId }) {
  return executePayoutToBank(client, {
    lenderUserId,
    amountCents,
    idempotencyRef: withdrawalId,
    entityType: 'withdrawal',
    entityId: withdrawalId,
    updateSql: `UPDATE lender_withdrawal_requests
                   SET stripe_transfer_id = COALESCE($4, stripe_transfer_id)
                 WHERE id = $1`,
  });
}

module.exports = {
  executePayoutReleaseTransfer,
  executeWithdrawalTransfer,
  resolveConnectDestination,
};