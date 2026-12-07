'use strict';

/**
 * #47 (D-1577): confirm lender payouts from Stripe transfer events.
 *
 * stripePayoutRelease stamps every lender transfer with
 * oxsteed_lender_entity_type / _id / _user_id metadata. transfer.created and
 * transfer.updated confirm the payout row; transfer.reversed (or a fully
 * reversed transfer) marks it reversed, writes a lender audit event and
 * opens a critical incident so finance can re-issue. Idempotent: replays
 * never move a row backwards, and a reversed row is never re-confirmed.
 */

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const { recordLenderAudit } = require('./audit');
const { recordIncident } = require('../incidentStore');

const TABLES = Object.freeze({
  payout_release: 'lender_payout_releases',
  withdrawal: 'lender_withdrawal_requests',
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isReversal(type, transfer) {
  if (type === 'transfer.reversed') return true;
  if (transfer?.reversed === true) return true;
  const amount = Number(transfer?.amount || 0);
  return amount > 0 && Number(transfer?.amount_reversed || 0) >= amount;
}

async function applyLenderTransferWebhookEvent({ type, transfer }) {
  const md = transfer?.metadata || {};
  const entityType = md.oxsteed_lender_entity_type;
  const table = TABLES[entityType];
  const entityId = md.oxsteed_lender_entity_id;
  if (!table || !entityId || !UUID_RE.test(String(entityId))) return { handled: false };
  const reversed = isReversal(type, transfer);

  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT id, stripe_transfer_id, transfer_status FROM ${table} WHERE id = $1 FOR UPDATE`,
      [entityId],
    );
    const row = rows[0];
    if (!row) return { handled: true, outcome: 'unknown_entity' };
    if (row.stripe_transfer_id && row.stripe_transfer_id !== transfer.id) {
      await recordLenderAudit(client, {
        eventType: 'lender_payout_transfer_mismatch',
        entityType: `lender_${entityType}`,
        entityId,
        payload: { expected: row.stripe_transfer_id, received: transfer.id, type },
      });
      return { handled: true, outcome: 'transfer_mismatch' };
    }
    if (reversed) {
      if (row.transfer_status === 'reversed') return { handled: true, outcome: 'duplicate' };
      await client.query(
        `UPDATE ${table}
            SET transfer_status = 'reversed',
                transfer_reversed_at = COALESCE(transfer_reversed_at, NOW()),
                stripe_transfer_id = COALESCE(stripe_transfer_id, $2)
          WHERE id = $1`,
        [entityId, transfer.id],
      );
      await recordLenderAudit(client, {
        eventType: 'lender_payout_transfer_reversed',
        entityType: `lender_${entityType}`,
        entityId,
        actorUserId: md.oxsteed_lender_user_id && UUID_RE.test(md.oxsteed_lender_user_id) ? md.oxsteed_lender_user_id : null,
        payload: { transferId: transfer.id, amountReversed: Number(transfer.amount_reversed || 0) },
      });
      return { handled: true, outcome: 'reversed' };
    }
    if (row.transfer_status === 'reversed' || row.transfer_status === 'confirmed') {
      return { handled: true, outcome: 'duplicate' };
    }
    await client.query(
      `UPDATE ${table}
          SET transfer_status = 'confirmed',
              transfer_confirmed_at = COALESCE(transfer_confirmed_at, NOW()),
              stripe_transfer_id = COALESCE(stripe_transfer_id, $2)
        WHERE id = $1`,
      [entityId, transfer.id],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_payout_transfer_confirmed',
      entityType: `lender_${entityType}`,
      entityId,
      payload: { transferId: transfer.id, amount: Number(transfer.amount || 0) },
    });
    return { handled: true, outcome: 'confirmed' };
  }, 'lender_transfer_webhook');

  if (result.outcome === 'reversed' || result.outcome === 'transfer_mismatch') {
    await recordIncident({
      type: result.outcome === 'reversed' ? 'lender_payout_transfer_reversed' : 'lender_payout_transfer_mismatch',
      severity: 'critical',
      message: result.outcome === 'reversed'
        ? 'A lender payout transfer was reversed by Stripe'
        : 'A Stripe transfer named a lender payout that records a different transfer',
      dedupeKey: `lender-transfer:${result.outcome}:${transfer.id}`,
      details: { entityType, entityId: String(entityId), transferId: transfer.id },
    });
  }
  return result;
}

module.exports = { applyLenderTransferWebhookEvent, _internals: { isReversal, TABLES } };
