'use strict';
const { userContactRead:contactRead }=require('../../security/userContactRead');


const pool = require('../../db');
const AppError = require('../../utils/appError');
const { recordLenderAudit } = require('./audit');

async function ensureStripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new AppError('Bank linking is not configured.', 503, 'lender_stripe_unavailable');
  }
  return require('../../practice/stripeClient.js').getStripeClient();
}

async function ensureStripeCustomer(client, userId) {
  const { rows } = await client.query(
    `SELECT ${contactRead.project(['email'],'u')}, lp.stripe_customer_id
       FROM users u
       LEFT JOIN lender_profiles lp ON lp.user_id = u.id
      WHERE u.id = $1${contactRead.encrypted?' AND u.is_active=TRUE AND u.deleted_at IS NULL':''}`,
    [userId],
  );
  const row = rows[0];
  if (!row) throw new AppError('User not found.', 404, 'not_found');
  if (row.stripe_customer_id) return row.stripe_customer_id;
  const stripe = await ensureStripe();
  const customer = await stripe.customers.create({
    email: contactRead.hydrate(row,['email'],{rowId:userId}).email,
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

async function ensureConnectExpressAccount(userId) {
  const { rows } = await pool.query(`SELECT ${contactRead.project(['email'])} FROM users WHERE id = $1${contactRead.encrypted?' AND is_active=TRUE AND deleted_at IS NULL':''}`, [userId]);
  const email = contactRead.hydrate(rows[0],['email'],{rowId:userId})?.email;
  if (!email) throw new AppError('User not found.', 404, 'not_found');
  const existing = await pool.query('SELECT stripe_account_id, payouts_enabled FROM connect_accounts WHERE user_id = $1', [userId]);
  if (existing.rows[0]?.stripe_account_id) return existing.rows[0].stripe_account_id;
  const stripe = await ensureStripe();
  const account = await stripe.accounts.create({
    type: 'express',
    country: 'US',
    email,
    capabilities: { transfers: { requested: true } },
    metadata: { oxsteed_user_id: String(userId), oxsteed_lender_payout: 'true' },
  }, { idempotencyKey: `lender-connect:${userId}` });
  await pool.query(
    `INSERT INTO connect_accounts (user_id, stripe_account_id)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET stripe_account_id = COALESCE(connect_accounts.stripe_account_id, EXCLUDED.stripe_account_id)`,
    [userId, account.id],
  );
  return account.id;
}

async function completeFinancialConnectionsLink({ userId, sessionId }) {
  const stripe = await ensureStripe();
  if (typeof sessionId !== 'string' || !/^fcsess_[A-Za-z0-9_]+$/.test(sessionId)) {
    throw new AppError('Bank link session not found.', 404, 'not_found');
  }
  const session = await stripe.financialConnections.sessions.retrieve(sessionId, { expand: ['accounts'] });
  // #95 (D-1578): the session must belong to this lender's own Stripe
  // customer; another person's session id is simply not found.
  const { rows: owner } = await pool.query(
    'SELECT stripe_customer_id FROM lender_profiles WHERE user_id = $1',
    [userId],
  );
  const ownCustomer = owner[0]?.stripe_customer_id || null;
  if (!ownCustomer || session?.account_holder?.customer !== ownCustomer) {
    throw new AppError('Bank link session not found.', 404, 'not_found');
  }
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
  await ensureConnectExpressAccount(userId);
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