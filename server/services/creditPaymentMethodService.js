'use strict';

/**
 * Saved payment methods for one-tap Credit reloads (#5, D-1570).
 *
 * A member saves a card or a bank debit through a Stripe SetupIntent
 * (PaymentElement on the client). The server keeps one Stripe Customer per
 * member and a display row per saved method (brand/last4/bank name only;
 * no card data ever touches OxSteed). A saved bank debit also keeps the
 * mandate Stripe created during setup so later debits reuse it.
 *
 * D-1582: any bank debit in the method table can be saved, not just ACH;
 * the stored method_type is the Stripe type (sepa_debit, acss_debit,
 * bacs_debit, au_becs_debit), never re-labelled as card.
 *
 * Every mutation is scoped to the signed-in member: a method id that is
 * not theirs is "not found".
 */

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');
const {withTransaction}=require('../utils/transaction');
const savedBank=require('../security/creditSavedMethodBank');
const { BANK_DEBIT_TYPES, paymentMethodTypesFor, paymentMethodOptionsFor } = require('./stripePaymentMethodTypes');

const MAX_SAVED_METHODS = 5;

function defaultGetStripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new AppError('Payments are not configured', 503, 'stripe_not_configured');
  }
  // eslint-disable-next-line global-require
  return require('../practice/stripeClient.js').getStripeClient();
}

async function ensureStripeCustomer(userId, { getStripe = defaultGetStripe, client = pool } = {}) {
  const { rows } = await client.query(
    'SELECT stripe_customer_id FROM credit_stripe_customers WHERE user_id = $1',
    [userId],
  );
  if (rows[0]) return rows[0].stripe_customer_id;
  const stripe = getStripe();
  const customer = await stripe.customers.create(
    { metadata: { oxsteed_user_id: String(userId), purpose: 'oxsteed_credit' } },
    { idempotencyKey: `credit-customer:${userId}` },
  );
  await client.query(
    `INSERT INTO credit_stripe_customers (user_id, stripe_customer_id)
     VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING`,
    [userId, customer.id],
  );
  const { rows: again } = await client.query(
    'SELECT stripe_customer_id FROM credit_stripe_customers WHERE user_id = $1',
    [userId],
  );
  return again[0]?.stripe_customer_id || customer.id;
}

function toPublic(row) {
  return {
    id: String(row.id),
    type: row.method_type,
    brand: row.brand || null,
    last4: row.last4 || null,
    bankName: row.bank_name || null,
    expMonth: row.exp_month || null,
    expYear: row.exp_year || null,
    createdAt: row.created_at,
  };
}

async function listMethods(userId, { client = pool } = {}) {
  const { rows } = await client.query(
    savedBank.mode.strictRead
      ? `SELECT ${savedBank.mode.listColumns} FROM credit_saved_payment_methods m ${savedBank.mode.listJoin}
         WHERE m.user_id = $1 AND m.removed_at IS NULL ORDER BY m.created_at DESC`
      : `SELECT * FROM credit_saved_payment_methods
      WHERE user_id = $1 AND removed_at IS NULL
      ORDER BY created_at DESC`,
    [userId],
  );
  return rows.map(row=>toPublic(savedBank.mode.display(row)));
}

async function createSetupIntent(userId, { currency, countryCode = null, getStripe = defaultGetStripe } = {}) {
  // D-1581: the currency is resolved by the caller from the member's
  // verified country (creditCurrencyResolver); a missing currency must
  // never silently become USD here.
  if (currency == null || String(currency).trim() === '') {
    throw new AppError(
      'We could not determine the currency for this payment method. Check that your country is verified and try again.',
      400,
      'credit_currency_unresolved',
    );
  }
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM credit_saved_payment_methods
      WHERE user_id = $1 AND removed_at IS NULL`,
    [userId],
  );
  if (Number(rows[0]?.n || 0) >= MAX_SAVED_METHODS) {
    throw new AppError('Remove a saved method before adding another', 409, 'credit_saved_methods_full');
  }
  const customer = await ensureStripeCustomer(userId, { getStripe });
  const stripe = getStripe();
  const options = paymentMethodOptionsFor(currency, { verification: 'automatic' });
  const intent = await stripe.setupIntents.create({
    customer,
    usage: 'off_session',
    payment_method_types: paymentMethodTypesFor(currency, countryCode),
    ...(options ? { payment_method_options: options } : {}),
    metadata: { oxsteed_user_id: String(userId), purpose: 'credit_saved_method' },
  });
  return { clientSecret: intent.client_secret, setupIntentId: intent.id };
}

/** Display fields for a saved method, by Stripe payment method type. */
function savedMethodDisplay(pm, type) {
  if (type === 'card') {
    return {
      brand: pm.card?.brand || null,
      last4: pm.card?.last4 || null,
      bankName: null,
      expMonth: pm.card?.exp_month || null,
      expYear: pm.card?.exp_year || null,
    };
  }
  const detail = pm[type] || {};
  return {
    brand: null,
    last4: detail.last4 || null,
    bankName: detail.bank_name || null,
    expMonth: null,
    expYear: null,
  };
}

// Source-guarded display-only staging. The original conflict path restores
// removed_at and COALESCEs mandate, never changes existing display/identity.
// Same provider ID owned by somebody else remains the original 404.
async function persistStagedMethod(params) {
  return withTransaction(pool,async client=>{
    const [userId,,providerId]=params;
    const {rows:[inserted]}=await client.query(
      `INSERT INTO credit_saved_payment_methods
         (user_id,stripe_customer_id,stripe_payment_method_id,method_type,brand,last4,
          bank_name,exp_month,exp_year,stripe_mandate_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (stripe_payment_method_id) DO NOTHING RETURNING *`,params);
    let row=inserted,prior=null;
    if(!row){
      ({rows:[prior]}=await client.query(
        `SELECT m.*,${savedBank.projection}
           FROM credit_saved_payment_methods m ${savedBank.join('m')}
          WHERE m.stripe_payment_method_id=$1 AND m.user_id=$2 FOR UPDATE OF m`,
        [providerId,userId]));
      if(!prior)throw new AppError('Setup not found',404,'credit_setup_not_found');
      savedBank.validatePrior(prior,{strict:savedBank.mode.strictRead});
      ({rows:[row]}=await client.query(
        `UPDATE credit_saved_payment_methods
            SET removed_at=NULL,stripe_mandate_id=COALESCE($3,stripe_mandate_id)
          WHERE id=$1 AND user_id=$2 AND stripe_payment_method_id=$4 RETURNING *`,
        [prior.id,userId,params[9],providerId]));
      if(!row)throw new AppError('Setup not found',404,'credit_setup_not_found');
    }
    if(savedBank.exactUser(row.user_id)!==savedBank.exactUser(userId)||row.stripe_payment_method_id!==providerId)
      throw new AppError('Setup not found',404,'credit_setup_not_found');
    return savedBank.stageRow(client,row,prior);
  },'credit_saved_method_display_encryption');
}

/** Records the method once Stripe reports the SetupIntent succeeded. */
async function confirmSetupIntent(userId, setupIntentId, { getStripe = defaultGetStripe } = {}) {
  if (typeof setupIntentId !== 'string' || !/^seti_[A-Za-z0-9]+$/.test(setupIntentId)) {
    throw new AppError('Setup not found', 404, 'credit_setup_not_found');
  }
  savedBank.mode.preflight(); // hard OFF; future staged failure before provider I/O
  const stripe = getStripe();
  const customer = await ensureStripeCustomer(userId, { getStripe });
  const intent = await stripe.setupIntents.retrieve(setupIntentId);
  if (!intent || intent.customer !== customer
      || String(intent.metadata?.oxsteed_user_id || '') !== String(userId)) {
    throw new AppError('Setup not found', 404, 'credit_setup_not_found');
  }
  if (intent.status !== 'succeeded') {
    throw new AppError('This payment method is not ready yet', 409, 'credit_setup_incomplete', { status: intent.status });
  }
  const pmId = typeof intent.payment_method === 'string' ? intent.payment_method : intent.payment_method?.id;
  const pm = await stripe.paymentMethods.retrieve(pmId);
  // D-1582: the stored type is the Stripe type. A SEPA/ACSS/Bacs/BECS
  // debit saved here must not be re-labelled as a card, or a later
  // one-tap reload would try to charge it as one.
  const type = BANK_DEBIT_TYPES.has(pm.type) ? pm.type : 'card';
  const mandate = typeof intent.mandate === 'string' ? intent.mandate : intent.mandate?.id || null;
  const display = savedMethodDisplay(pm, type);
  const params=[userId,customer,pm.id,type,display.brand,display.last4,display.bankName,display.expMonth,display.expYear,mandate];
  if(savedBank.mode.dualWrite)return toPublic(savedBank.mode.display(await persistStagedMethod(params)));
  const { rows } = await pool.query(
    `INSERT INTO credit_saved_payment_methods
       (user_id, stripe_customer_id, stripe_payment_method_id, method_type, brand, last4,
        bank_name, exp_month, exp_year, stripe_mandate_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (stripe_payment_method_id)
       DO UPDATE SET removed_at = NULL, stripe_mandate_id = COALESCE(EXCLUDED.stripe_mandate_id, credit_saved_payment_methods.stripe_mandate_id)
       WHERE credit_saved_payment_methods.user_id = EXCLUDED.user_id
     RETURNING *`,
    params,
  );
  if (!rows[0]) throw new AppError('Setup not found', 404, 'credit_setup_not_found');
  return toPublic(rows[0]);
}

async function removeMethod(userId, methodId, { getStripe = defaultGetStripe } = {}) {
  const { rows } = await pool.query(
    `UPDATE credit_saved_payment_methods SET removed_at = NOW()
      WHERE id = $1 AND user_id = $2 AND removed_at IS NULL
      RETURNING ${savedBank.mode.removeColumns}`,
    [methodId, userId],
  );
  if (!rows[0]) throw new AppError('Payment method not found', 404, 'credit_saved_method_not_found');
  try {
    await getStripe().paymentMethods.detach(rows[0].stripe_payment_method_id);
  } catch (err) {
    // The local row is already removed; Stripe detach is best-effort and
    // the method can no longer be selected either way.
    logger.warn('[credit-methods] Stripe detach failed', { methodId: String(methodId), error: err.message });
  }
  return { removed: true };
}

/** Resolves a saved method for a top-up; throws 404 if it is not theirs. */
async function resolveForCharge(client, userId, methodId) {
  const { rows } = await client.query(
    `SELECT ${savedBank.mode.chargeColumns} FROM credit_saved_payment_methods
      WHERE id = $1 AND user_id = $2 AND removed_at IS NULL`,
    [methodId, userId],
  );
  if (!rows[0]) throw new AppError('Payment method not found', 404, 'credit_saved_method_not_found');
  return rows[0];
}

module.exports = {
  MAX_SAVED_METHODS,
  ensureStripeCustomer,
  listMethods,
  createSetupIntent,
  confirmSetupIntent,
  removeMethod,
  resolveForCharge,
  _internals: { toPublic },
};
