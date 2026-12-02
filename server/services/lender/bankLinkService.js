'use strict';

const pool = require('../../db');
const AppError = require('../../utils/appError');
const { recordLenderAudit } = require('./audit');

async function ensureStripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new AppError('Bank linking is not configured.', 503, 'lender_stripe_unavailable');
  }
  return require('stripe')(process.env.STRIPE_SECRET_KEY);
}

async function ensureStripeCustomer(client, userId) {
  const { rows } = await client.query(
    `SELECT u.email, lp.stripe_customer_id
       FROM users u
       LEFT JOIN lender_profiles lp ON lp.user_id = u.id
      WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new AppError('User not found.', 404, 'not_found');
  if (row.stripe_customer_id) return row.stripe_customer_id;
  const stripe = await ensureStripe();
  const customer = await stripe.customers.create({
    email: row.email,
    metadata: { oxsteed_user_id: String(userId) },
  });
  await client.query(
    `INSERT INTO lender_profiles (user_id, stripe_customer_id)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE
       SET stripe_customer_id = COALESCE(lender_profiles.stripe_customer_id, EXCLUDED.stripe_customer_id),
           updated_at = NOW()`,
    [userId, customer.id],
  );
  return customer.id;
}

async function createFinancialConnectionsSession({ userId }) {
  const stripe = await ensureStripe();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const customerId = await ensureStripeCustomer(client, userId);
    const session = await stripe.financialConnections.sessions.create({
      account_holder: { type: 'customer', customer: customerId },
      permissions: ['payment_method', 'balances'],
      filters: { countries: ['US'] },
    });
    await client.query('COMMIT');
    return { clientSecret: session.client_secret, sessionId: session.id };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function completeFinancialConnectionsLink({ userId, sessionId }) {
  const stripe = await ensureStripe();
  const session = await stripe.financialConnections.sessions.retrieve(sessionId, { expand: ['accounts'] });
  const accounts = session.accounts?.data || [];
  const account = accounts[0];
  if (!account) {
    throw new AppError('No bank account was linked.', 400, 'validation_failed');
  }
  const paymentMethods = await stripe.paymentMethods.list({
    customer: session.account_holder?.customer,
    type: 'us_bank_account',
    limit: 10,
  });
  const pm = paymentMethods.data[0];
  if (!pm) {
    throw new AppError('Verified bank payment method was not found.', 409, 'lender_bank_not_ready');
  }
  const lastFour = pm.us_bank_account?.last4 || '????';
  const { rows } = await pool.query(
    `UPDATE lender_profiles
        SET stripe_fc_account_id = $2,
            stripe_bank_payment_method_id = $3,
            bank_account_last_four = $4,
            bank_account_label = COALESCE(bank_account_label, 'Linked bank'),
            bank_account_linked_at = NOW(),
            status = CASE WHEN agreement_signed_at IS NOT NULL THEN 'active' ELSE status END,
            updated_at = NOW()
      WHERE user_id = $1
      RETURNING *`,
    [userId, account.id, pm.id, lastFour],
  );
  await recordLenderAudit(null, {
    eventType: 'lender_bank_linked',
    entityType: 'lender_profile',
    entityId: userId,
    actorUserId: userId,
    payload: { lastFour, fcAccountId: account.id },
  });
  return rows[0];
}

module.exports = {
  createFinancialConnectionsSession,
  completeFinancialConnectionsLink,
};