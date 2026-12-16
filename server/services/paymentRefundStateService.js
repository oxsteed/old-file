'use strict';

const AppError = require('../utils/appError');
const { stripeObjectId } = require('../utils/stripePayload');
const { currencyExponent } = require('../validation/money');

// Fix round 7 MED: amounts were hardcoded to exponent 2, so a
// zero-decimal (JPY) or three-decimal (KWD) charge never
// matched its payments row and the refund state silently never
// landed. Scale by the charge currency's exponent everywhere.
function scaleFor(currency) {
  return 10 ** currencyExponent(String(currency || 'usd').toUpperCase());
}

function verifiedChargeRefundTotal(charge, payment) {
  const amount = Number(charge?.amount);
  const refunded = Number(charge?.amount_refunded);
  if (!charge?.id || !Number.isSafeInteger(amount) || amount <= 0
    || !Number.isSafeInteger(refunded) || refunded < 0 || refunded > amount
    || (payment && (stripeObjectId(charge.payment_intent) !== payment.stripe_payment_intent_id
      || amount !== Math.round(Number(payment.amount) * scaleFor(charge.currency))
      || String(charge.currency).toLowerCase() !== String(payment.currency || 'usd').toLowerCase()))) {
    throw new AppError('Refund charge evidence could not be verified', 503, 'payment_refund_reconciliation_required');
  }
  return refunded;
}

async function applyChargeRefund(client, charge) {
  const refunded = verifiedChargeRefundTotal(charge);
  const scale = scaleFor(charge.currency);
  // The provider sends cumulative amounts. GREATEST prevents delayed events
  // lowering the recorded amount; partial refunds retain their original state.
  // Marker (fix round 7): a full pre-capture platform-hold refund
  // that completes a stamped release (rail switch / hand-back /
  // no-show / retire-pending) stamps verified and clears pending
  // here, so the pending sweep and switch gate do not strand on
  // a leg Stripe just proved retired. A full refund with no
  // release marker is a genuine refund and stamps nothing.
  return client.query(
    `UPDATE payments
        SET refunded_amount = GREATEST(COALESCE(refunded_amount, 0), $1::numeric),
            refund_amount = GREATEST(COALESCE(refund_amount, 0), $1::numeric),
            status = CASE WHEN $1::numeric >= amount THEN 'refunded' ELSE status END,
            payment_hold_status = CASE WHEN $1::numeric >= amount THEN 'refunded' ELSE payment_hold_status END,
            refunded_at = CASE WHEN $1::numeric >= amount THEN COALESCE(refunded_at, NOW()) ELSE refunded_at END,
            metadata = CASE
              WHEN $1::numeric >= amount AND captured_at IS NULL
                   AND charge_model = 'platform_hold'
                   AND (COALESCE(metadata->>'bonusLegRetirePending', '') = 'true'
                     OR COALESCE(metadata->>'canceledBy', '') = 'rail_switch'
                     OR COALESCE(metadata->>'handbackRefundInitiated', '') = 'true'
                     OR COALESCE(metadata->>'bonusLegReleaseReason', '') <> '')
                THEN (COALESCE(metadata, '{}'::jsonb)
                      || '{"bonusLegRetiredVerified":true}'::jsonb)
                     - 'bonusLegRetirePending'
              ELSE metadata END,
            updated_at = NOW()
      WHERE (stripe_charge_id = $2 OR stripe_payment_intent_id = $3)
        AND ROUND(amount * $6::numeric) = $4
        AND LOWER(COALESCE(currency, 'usd')) = $5
      RETURNING id`,
    [refunded / scale, charge.id, stripeObjectId(charge.payment_intent),
      Number(charge.amount), String(charge.currency).toLowerCase(), scale]
  );
}

module.exports = { verifiedChargeRefundTotal, applyChargeRefund };
