'use strict';

/**
 * Stripe Connect adapter for the payout rail registry.
 *
 * This is the ONLY module allowed to create a Stripe transfer, a
 * connected-account payout, or a transfer reversal (enforced by
 * __tests__/payoutRailAbstraction.test.js). Callers own authorization,
 * claims, ledger legs, and activation guards; this adapter owns the
 * provider call shape and nothing else. Payloads are passed through
 * exactly as the caller built them so existing idempotency keys keep
 * deduping across deploys.
 */

const AppError = require('../../utils/appError');
const { isPracticeMode } = require('../../practice/runtime');
const { isPracticeStripeClient } = require('../../practice/stripeClient');

function requireProviderMethod(stripe, group, method) {
  if (isPracticeMode() && !isPracticeStripeClient(stripe)) {
    throw new AppError('External payout providers are disabled in practice mode', 503, 'practice_payout_simulation_required');
  }
  const fn = stripe?.[group]?.[method];
  if (typeof fn !== 'function') {
    throw new AppError('Payout rail is unavailable', 503, 'payout_rail_unavailable');
  }
  return fn.bind(stripe[group]);
}

function requireReference(result, referenceError) {
  if (!result || typeof result.id !== 'string' || !result.id.trim()) {
    if (referenceError) {
      throw new AppError(
        referenceError.message || 'Payout rail did not return a reference id',
        referenceError.status || 502,
        referenceError.code || 'payout_rail_reference_missing',
        referenceError.fields || {},
      );
    }
    throw new AppError('Payout rail did not return a reference id', 502, 'payout_rail_reference_missing');
  }
  return result;
}

async function createTransfer({ stripe, params, idempotencyKey, referenceError }) {
  const create = requireProviderMethod(stripe, 'transfers', 'create');
  const transfer = await create(params, { idempotencyKey });
  return requireReference(transfer, referenceError);
}

async function createConnectedPayout({ stripe, params, connectedAccountId, idempotencyKey, referenceError }) {
  const create = requireProviderMethod(stripe, 'payouts', 'create');
  const payout = await create(params, { stripeAccount: connectedAccountId, idempotencyKey });
  return requireReference(payout, referenceError);
}

async function createTransferReversal({ stripe, transferId, params, idempotencyKey, referenceError }) {
  const createReversal = requireProviderMethod(stripe, 'transfers', 'createReversal');
  const reversal = await createReversal(transferId, params, { idempotencyKey });
  return requireReference(reversal, referenceError);
}

module.exports = { createTransfer, createConnectedPayout, createTransferReversal };
