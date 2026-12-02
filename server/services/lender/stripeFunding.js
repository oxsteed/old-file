'use strict';

const AppError = require('../../utils/appError');

async function createCardOrAchPaymentIntent({ amountCents, currency = 'usd', lenderUserId, commitmentId, method }) {
  const stripe = process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
  if (!stripe) {
    throw new AppError('Card and ACH funding are not configured.', 503, 'lender_stripe_unavailable');
  }
  const params = {
    amount: amountCents,
    currency,
    metadata: {
      lender_commitment_id: String(commitmentId),
      lender_user_id: String(lenderUserId),
      lender_payment_method: method,
    },
    automatic_payment_methods: { enabled: true },
  };
  if (method === 'ach') {
    params.payment_method_types = ['us_bank_account'];
  }
  const pi = await stripe.paymentIntents.create(params);
  return { clientSecret: pi.client_secret, paymentIntentId: pi.id };
}

module.exports = { createCardOrAchPaymentIntent };