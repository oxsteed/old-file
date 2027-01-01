'use strict';

// Source-only reviewed candidate; selecting this changes claim decision and
// historical approved-unpaid behavior. No env/request can enable it.
// A separately approved physical return receipt policy is NOT implemented.
const ENABLED = false;
const enabled = () => ENABLED;
const pendingPredicate = () => enabled() ? "status IN ('open','approved')" : "status = 'open'";

function currentPayableClaim(claim, shipment, statuses) {
  const amount = Number(claim.amount_minor);
  return claim.status === 'open' && claim.shipment_id === shipment.id
    && [shipment.sender_user_id, shipment.recipient_user_id].includes(claim.claimant_user_id)
    && claim.currency === shipment.currency && typeof claim.currency === 'string'
    && Number.isSafeInteger(amount) && amount > 0
    && Object.hasOwn(statuses, claim.kind) && statuses[claim.kind].includes(shipment.status);
}

// Preserve an already final terminal escrow resolution, never manufacture
// one from status. This checks its recorded atomic exit evidence; it is not
// permission to refund, pay a claim, settle a sale or certify ledger balances.
async function closedReturnEscrow(client, shipment) {
  if (!['returned', 'lost'].includes(shipment.status) || shipment.escrow_state !== 'refunded'
      || ![0, '0'].includes(shipment.sender_paid_minor)
      || ![0, '0'].includes(shipment.prepaid_funded_minor)) return false;
  const {rows} = await client.query(
    `SELECT actor_user_id, actor_role FROM logistics_custody_events
      WHERE shipment_id=$1 AND event_type='escrow_resolved' FOR SHARE`,
    [shipment.id]);
  return rows.length === 1 && rows[0].actor_role === 'admin'
      && typeof rows[0].actor_user_id === 'string' && rows[0].actor_user_id.length>0;
}
module.exports = Object.freeze({enabled, pendingPredicate, currentPayableClaim, closedReturnEscrow});
