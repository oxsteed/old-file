'use strict';

const AppError = require('../utils/appError');

// Job lock MUST already be held by mutating callers. All checkout, refund,
// and webhook writers take that same lock before changing payment evidence.
// A historical captured_at is not authorization to take fresh custody.
// The same immutable exact-cent capture journal written by payment
// reconciliation is the authoritative proof behind the payment row.
function captureProofSql(payment) {
  return `EXISTS (SELECT 1 FROM platform_ledger l
    WHERE l.metadata->>'deliveryLedgerKey' = 'delivery:'||${payment}.id||':capture'
      AND l.source_type='delivery_payment' AND l.amount_cents=${payment}.amount_cents
      AND l.user_id=${payment}.customer_user_id AND upper(l.currency)=upper(${payment}.currency)
      AND l.stripe_payment_intent_id=${payment}.payment_intent_id
      AND l.stripe_charge_id=${payment}.charge_id)`;
}

function currentFundingSql(job = 'delivery_jobs') {
  return `(
      (SELECT COUNT(*) FROM delivery_payments dp WHERE dp.delivery_job_id=${job}.id AND dp.delivery_extra_id IS NULL)=1
      AND EXISTS (SELECT 1 FROM delivery_payments dp
        WHERE dp.delivery_job_id=${job}.id AND dp.delivery_extra_id IS NULL
          AND dp.customer_user_id=${job}.customer_user_id AND dp.amount_cents=${job}.customer_total_cents
          AND upper(dp.currency)='USD' AND dp.status='paid' AND dp.captured_at IS NOT NULL
          AND dp.refunded_amount_cents < dp.amount_cents
          AND dp.service_version=1 AND ${captureProofSql('dp')}
          AND NOT EXISTS (SELECT 1 FROM delivery_payment_refunds r WHERE r.payment_id=dp.id
            AND r.target_refunded_cents>=dp.amount_cents AND r.status IN ('pending','succeeded')))
  )`;
}

async function fundingState(client, job) {
  const { rows: [state] } = await client.query(
    `SELECT ${currentFundingSql('j')} AS funded
       FROM delivery_jobs j WHERE j.id=$1`, [job.id]);
  return state?.funded === true;
}

// A separately funded linked courier obligation never inherits its source's
// food, order, rental or Credit funds. Revalidate source eligibility only
// for new collection/funding, not custody completion or refund recovery.
async function assertLinkedDeliverySource(client, job) {
  if (job.source_binding_required === true) {
    await require('./deliverySourceBinding').assertDispatchSource(client, job);
  }
}

async function assertDeliveryFunding(client, job) {
  if (!await fundingState(client, job)) {
    throw new AppError('Delivery cannot proceed until payment is captured and not fully refunded', 409, 'delivery_unpaid');
  }
  await assertLinkedDeliverySource(client, job);
}

// Existing physical custody must be resolved safely even after a refund.
// A driver's newly accrued compensation is allowed only if the original
// pickup was funded. For older rows, prove capture preceded pickup and that
// an exact, cumulative full refund was recorded afterwards; do not infer it
// merely from a historical capture. Unknown historical evidence is held for
// reconciliation, rather than automatically accruing a payout.
async function deliveryPayoutEligible(client, job) {
  if (!job.picked_up_at) return false;
  const { rows: [proof] } = await client.query(
    `SELECT EXISTS(
       SELECT 1 FROM delivery_activity a WHERE a.delivery_job_id=j.id
         AND a.event_type='delivery_pickup_funding_verified' AND a.customer_visible=false
     ) OR EXISTS (
       SELECT 1 FROM delivery_payments dp
       WHERE dp.delivery_job_id=j.id AND dp.delivery_extra_id IS NULL
         AND dp.customer_user_id=j.customer_user_id AND dp.amount_cents=j.customer_total_cents
         AND upper(dp.currency)='USD' AND dp.captured_at<=j.picked_up_at
         AND dp.service_version=1 AND ${captureProofSql('dp')}
         AND (SELECT COUNT(*) FROM delivery_payments p WHERE p.delivery_job_id=j.id AND p.delivery_extra_id IS NULL)=1
         AND (dp.refunded_amount_cents<dp.amount_cents OR EXISTS(
           SELECT 1 FROM platform_ledger l
            WHERE l.metadata->>'deliveryLedgerKey' = 'delivery:'||dp.id||':refund:'||dp.amount_cents
              AND l.source_type='refund' AND l.created_at>j.picked_up_at
              AND l.user_id=dp.customer_user_id AND upper(l.currency)=upper(dp.currency)
              AND l.amount_cents<0 AND l.stripe_payment_intent_id=dp.payment_intent_id
              AND l.stripe_charge_id=dp.charge_id
         ))
         AND NOT EXISTS(SELECT 1 FROM delivery_payment_refunds r WHERE r.payment_id=dp.id
           AND r.target_refunded_cents>=dp.amount_cents AND r.status IN ('pending','succeeded')
           AND r.created_at<=j.picked_up_at)
     ) AS eligible FROM delivery_jobs j WHERE j.id=$1`, [job.id]);
  return proof?.eligible === true;
}

module.exports = { currentFundingSql, fundingState, assertDeliveryFunding, deliveryPayoutEligible, assertLinkedDeliverySource };
