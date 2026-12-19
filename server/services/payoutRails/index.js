'use strict';

/**
 * Payout rail registry: the single door for outbound provider money.
 *
 * Every executor that moves money to a connected account (affiliate,
 * restaurant, lender, Credit settlement/withdrawal, platform-hold
 * settlement, cancellation-fee helper share, bonus top-up, instant
 * payout) goes through here with a named purpose. The rail validates
 * the instruction BEFORE any provider call and fails closed on:
 * unknown purpose or rail, a non-positive or fractional minor amount,
 * a malformed currency, a destination that is not a Connect account
 * id, a missing/oversized idempotency key, malformed metadata, a
 * missing provider client, and a provider response with no durable
 * reference id (in the adapter).
 *
 * The rail does NOT authorize money movement and does NOT activate
 * anything live. Permission grants, dual approval, step-up, sanctions
 * screening, claimed outbox/ledger rows, rail kill switches, and
 * deployment credentials stay with the callers and with Emile's
 * activation domain (PAYOUT_PROCESSOR_ENABLED and friends). There is
 * no flag that routes around this module: it ships default ON as code.
 *
 * Provider params are built exactly as each caller built them before
 * this abstraction (same fields, same idempotency keys) so a retry
 * that straddles the deploy dedupes at the provider instead of
 * double-paying. Do not inject extra metadata here.
 */

const AppError = require('../../utils/appError');
const stripeConnectRail = require('./stripeConnectRail');

const PAYOUT_PURPOSES = Object.freeze([
  'affiliate_payout',
  'restaurant_payout',
  'lender_payout',
  'credit_settlement_payout',
  'credit_withdrawal_payout',
  'platform_hold_settlement',
  'cancellation_fee_helper_share',
  'bonus_settlement_topup',
  'bonus_settlement_reversal',
  'instant_payout',
]);

const RAILS = Object.freeze({
  stripe_connect_transfer: Object.freeze({
    provider: 'stripe',
    kind: 'transfer',
    execute: stripeConnectRail.createTransfer,
  }),
  stripe_connected_payout: Object.freeze({
    provider: 'stripe',
    kind: 'connected_payout',
    execute: stripeConnectRail.createConnectedPayout,
  }),
  stripe_transfer_reversal: Object.freeze({
    provider: 'stripe',
    kind: 'transfer_reversal',
    execute: stripeConnectRail.createTransferReversal,
  }),
});

const CONNECT_ACCOUNT_RE = /^acct_[A-Za-z0-9][A-Za-z0-9_-]*$/;
const CURRENCY_RE = /^[A-Za-z]{3}$/;
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;
const MAX_METADATA_ENTRIES = 50;

function invalid(field, message) {
  throw new AppError(message, 422, 'payout_rail_instruction_invalid', { [field]: 'invalid' });
}

function assertPurpose(purpose) {
  if (!PAYOUT_PURPOSES.includes(purpose)) {
    invalid('purpose', 'Unknown payout purpose');
  }
  return purpose;
}

function assertRail(rail, expectedKind) {
  const entry = RAILS[rail];
  if (!entry || entry.kind !== expectedKind) {
    invalid('rail', 'Unknown payout rail');
  }
  return entry;
}

function assertAmountMinor(amountMinor) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    invalid('amountMinor', 'Payout amount must be a positive integer of minor units');
  }
  return amountMinor;
}

function assertCurrency(currency) {
  if (typeof currency !== 'string' || !CURRENCY_RE.test(currency.trim())) {
    invalid('currency', 'Payout currency must be a three-letter code');
  }
  return currency.trim().toLowerCase();
}

function assertDestination(destinationAccountId, field = 'destinationAccountId') {
  if (typeof destinationAccountId !== 'string' || !CONNECT_ACCOUNT_RE.test(destinationAccountId.trim())) {
    invalid(field, 'Payout destination must be a connected account id');
  }
  return destinationAccountId.trim();
}

function assertIdempotencyKey(idempotencyKey) {
  if (typeof idempotencyKey !== 'string'
    || !idempotencyKey.trim()
    || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH
    || /\s/.test(idempotencyKey)) {
    invalid('idempotencyKey', 'Payout idempotency key is required');
  }
  return idempotencyKey;
}

function assertMetadata(metadata) {
  if (metadata === undefined) return undefined;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    invalid('metadata', 'Payout metadata must be an object');
  }
  const entries = Object.entries(metadata);
  if (entries.length > MAX_METADATA_ENTRIES) {
    invalid('metadata', 'Payout metadata has too many entries');
  }
  for (const [key, value] of entries) {
    if (!key || key.length > 40 || typeof value !== 'string' || value.length > 500) {
      invalid('metadata', 'Payout metadata values must be short strings');
    }
  }
  return metadata;
}

function assertOptionalString(value, field, maxLength = 500) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    invalid(field, `Payout ${field} is invalid`);
  }
  return value;
}

/**
 * Platform balance -> connected account transfer.
 * Returns the provider transfer object (id guaranteed present).
 */
async function executeTransfer({
  rail = 'stripe_connect_transfer',
  purpose,
  stripe,
  amountMinor,
  currency,
  destinationAccountId,
  idempotencyKey,
  sourceTransaction,
  transferGroup,
  description,
  metadata,
  referenceError,
} = {}) {
  assertPurpose(purpose);
  const entry = assertRail(rail, 'transfer');
  const params = {
    amount: assertAmountMinor(amountMinor),
    currency: assertCurrency(currency),
    destination: assertDestination(destinationAccountId),
  };
  const source = assertOptionalString(sourceTransaction, 'sourceTransaction', 255);
  if (source !== undefined) params.source_transaction = source;
  const group = assertOptionalString(transferGroup, 'transferGroup', 255);
  if (group !== undefined) params.transfer_group = group;
  const desc = assertOptionalString(description, 'description');
  if (desc !== undefined) params.description = desc;
  const meta = assertMetadata(metadata);
  if (meta !== undefined) params.metadata = meta;
  return entry.execute({
    stripe,
    params,
    idempotencyKey: assertIdempotencyKey(idempotencyKey),
    referenceError,
  });
}

/**
 * Connected account balance -> its external bank account (instant payout).
 * Returns the provider payout object (id guaranteed present).
 */
async function executeConnectedPayout({
  rail = 'stripe_connected_payout',
  purpose,
  stripe,
  amountMinor,
  currency,
  method,
  connectedAccountId,
  idempotencyKey,
  referenceError,
} = {}) {
  assertPurpose(purpose);
  const entry = assertRail(rail, 'connected_payout');
  if (!['instant', 'standard'].includes(method)) {
    invalid('method', 'Payout method must be instant or standard');
  }
  const params = {
    amount: assertAmountMinor(amountMinor),
    currency: assertCurrency(currency),
    method,
  };
  return entry.execute({
    stripe,
    params,
    connectedAccountId: assertDestination(connectedAccountId, 'connectedAccountId'),
    idempotencyKey: assertIdempotencyKey(idempotencyKey),
    referenceError,
  });
}

/**
 * Reverse (part of) a transfer this rail created earlier.
 * Returns the provider reversal object (id guaranteed present).
 */
async function reverseTransfer({
  rail = 'stripe_transfer_reversal',
  purpose,
  stripe,
  transferId,
  amountMinor,
  metadata,
  idempotencyKey,
  referenceError,
} = {}) {
  assertPurpose(purpose);
  const entry = assertRail(rail, 'transfer_reversal');
  if (typeof transferId !== 'string' || !transferId.trim() || transferId.length > 255 || /\s/.test(transferId)) {
    invalid('transferId', 'Payout reversal needs the original transfer id');
  }
  const params = { amount: assertAmountMinor(amountMinor) };
  const meta = assertMetadata(metadata);
  if (meta !== undefined) params.metadata = meta;
  return entry.execute({
    stripe,
    transferId,
    params,
    idempotencyKey: assertIdempotencyKey(idempotencyKey),
    referenceError,
  });
}

function listPayoutRails() {
  return Object.entries(RAILS).map(([name, entry]) => ({
    name,
    provider: entry.provider,
    kind: entry.kind,
  }));
}

module.exports = {
  PAYOUT_PURPOSES,
  executeTransfer,
  executeConnectedPayout,
  reverseTransfer,
  listPayoutRails,
};
