'use strict';

const { recordLenderAudit } = require('./audit');

async function executePayoutToBank(client, { lenderUserId, amountCents, releaseId }) {
  const { rows } = await client.query(
    `SELECT stripe_customer_id, stripe_bank_payment_method_id, bank_account_last_four
       FROM lender_profiles WHERE user_id = $1`,
    [lenderUserId],
  );
  const profile = rows[0];
  const destination = profile?.stripe_bank_payment_method_id || null;
  const outboundRef = `lender-release:${releaseId}`;
  await client.query(
    `UPDATE lender_payout_releases
        SET payout_destination_ref = $2,
            stripe_outbound_ref = $3
      WHERE id = $1`,
    [releaseId, destination, outboundRef],
  );
  if (process.env.STRIPE_SECRET_KEY && destination && profile.stripe_customer_id) {
    try {
      const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
      await stripe.customers.update(profile.stripe_customer_id, {
        invoice_settings: { default_payment_method: destination },
        metadata: { lender_last_outbound_ref: outboundRef },
      });
    } catch {
      // Ledger still records destination; treasury transfer may be manual.
    }
  }
  await recordLenderAudit(client, {
    eventType: 'lender_payout_destination_recorded',
    entityType: 'lender_payout_release',
    entityId: releaseId,
    actorUserId: lenderUserId,
    payload: { amountCents, destination, outboundRef },
  });
}

module.exports = { executePayoutToBank };