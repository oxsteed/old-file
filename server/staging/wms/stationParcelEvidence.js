'use strict';

const { fail, shape, uuid } = require('../../services/warehouseCustodyInput');
const { isPlatformCurrency } = require('../../utils/platformCurrencies');

// A printed tracking reference locates an arrived parcel for the current
// destination owner. It never establishes who is standing at the counter.
async function findStationSlip(db, actor, selection) {
  shape(selection, ['stationId', 'trackingCode']);
  if (typeof actor?.country !== 'string' || !/^[A-Z]{2}$/.test(actor.country)) fail('scope', 404);
  const { trackingCode } = selection;
  if (typeof trackingCode !== 'string' || !/^OXL-[0-9a-fA-F]{10}$/i.test(trackingCode.trim())) fail('invalid');
  const { rows } = await db.query(`
    SELECT s.id
    FROM logistics_shipments s
    JOIN credit_stations d ON d.id=s.dest_station_id AND d.status='active'
    JOIN users u ON u.id=d.owner_user_id AND u.is_active AND u.deleted_at IS NULL
    WHERE d.id=$1 AND d.owner_user_id=$2 AND d.country_code=$3 AND upper(trim(u.country))=$3
      AND s.tracking_code=$4 AND s.status='at_dest_station' AND s.pending_handoff IS NULL
      AND s.recipient_user_id IS NOT NULL AND s.arrived_dest_at <= statement_timestamp()
      AND s.delivered_at IS NULL AND s.escrow_state <> 'released'
      AND EXISTS (SELECT 1 FROM logistics_custody_events e WHERE e.shipment_id=s.id
        AND e.event_type='arrived_dest' AND e.station_id=d.id AND e.actor_user_id=u.id
        AND e.actor_role='dest_station')
      AND NOT EXISTS (SELECT 1 FROM logistics_custody_events e WHERE e.shipment_id=s.id
        AND e.event_type IN ('delivered','returned','cancelled'))`,
  [uuid(selection.stationId), uuid(actor.userId), actor.country, trackingCode.trim().toUpperCase()]);
  if (rows.length !== 1) fail('scope', 404);
  return Object.freeze({
    shipmentId: rows[0].id, evidenceOnly: true, onlineRecheckRequired: true,
    canRequestPickupCode: false, canReleasePickup: false, offlineRelease: false,
  });
}

// Recipient-only diagnostic for direct Station collection. The service also
// stores dest_station_id on driver deliveries, so checking that ID alone
// cannot distinguish collection at the counter from last-mile delivery.
const PARCEL = `
  WITH parcel AS (
    SELECT s.id,s.dest_station_id,s.origin_station_id,s.recipient_user_id,s.sender_user_id,
      s.driver_user_id,s.status,s.pending_handoff,s.arrived_dest_at,s.delivered_at,
      s.escrow_state,s.payment_mode,s.total_minor,s.currency,s.sender_paid_minor,
      s.prepaid_funded_minor,s.recipient_fee_minor,s.insurance_minor,s.storage_fee_paid_minor,s.price_breakdown,
      d.owner_user_id AS destination_owner,o.owner_user_id AS origin_owner
    FROM logistics_shipments s
    JOIN credit_stations d ON d.id=s.dest_station_id AND d.status='active'
    JOIN credit_stations o ON o.id=s.origin_station_id
    JOIN users u ON u.id=s.recipient_user_id AND u.is_active AND u.deleted_at IS NULL
    WHERE s.id=$1 AND s.recipient_user_id=$2 AND d.id=$3 AND d.country_code=$4
  )
  SELECT p.status,p.currency,p.pending_handoff IS NOT NULL AS pending,
    p.arrived_dest_at IS NOT NULL AND p.delivered_at >= p.arrived_dest_at
      AND p.delivered_at <= statement_timestamp() AS delivery_dates,
    events.arrival, events.delivery, events.direct, events.chronological, events.handoff,
    EXISTS (SELECT 1 FROM logistics_parcel_claims c
      WHERE c.shipment_id=p.id AND c.status IN ('open','approved','paid')) AS claim,
    p.payment_mode='credit_escrow' AND p.total_minor>0 AND p.sender_paid_minor=p.total_minor
      AND p.prepaid_funded_minor=0 AND p.recipient_fee_minor=0
      AND p.storage_fee_paid_minor=0 AS simple_funding,
    p.escrow_state='released' AND entries.funded=p.total_minor
      AND entries.distributed=p.total_minor AND entries.insurance=p.insurance_minor
      AND p.price_breakdown->>'currency'=p.currency AND p.price_breakdown->>'totalMinor'=p.total_minor::text
      AND p.price_breakdown->>'insuranceMinor'=entries.insurance::text
      AND p.price_breakdown->>'handlingOriginMinor'=entries.origin_fee::text
      AND p.price_breakdown->>'handlingDestMinor'=entries.destination_fee::text
      AND entries.valid AND entries.unique_legs AS release_balanced
  FROM parcel p
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE event_type='handoff_pending' AND station_id=p.dest_station_id
        AND actor_role='driver' AND actor_user_id=p.driver_user_id)=1
      AND max(created_at) FILTER (WHERE event_type='handoff_pending' AND station_id=p.dest_station_id)
        < min(created_at) FILTER (WHERE event_type='arrived_dest') AS handoff,
      count(*) FILTER (WHERE event_type='arrived_dest')=1
      AND count(*) FILTER (WHERE event_type='arrived_dest' AND station_id=p.dest_station_id
        AND actor_role='dest_station' AND actor_user_id=p.destination_owner)=1 AS arrival,
      count(*) FILTER (WHERE event_type='delivered')=1
      AND count(*) FILTER (WHERE event_type='delivered' AND station_id=p.dest_station_id
        AND actor_role='dest_station' AND actor_user_id=p.destination_owner)=1 AS delivery,
      count(*) FILTER (WHERE event_type IN ('out_for_delivery','returned','cancelled','exception'))=0
        AND p.destination_owner<>p.driver_user_id AND p.destination_owner<>p.recipient_user_id
        AND p.origin_station_id<>p.dest_station_id AS direct,
      max(created_at) FILTER (WHERE event_type='arrived_dest')
        < min(created_at) FILTER (WHERE event_type='delivered')
        AND max(created_at) <= statement_timestamp() AS chronological
    FROM logistics_custody_events WHERE shipment_id=p.id
  ) events
  CROSS JOIN LATERAL (
    SELECT sum(amount_minor) FILTER (WHERE kind='hold') AS funded,
      sum(amount_minor) FILTER (WHERE kind IN
        ('release_driver','release_origin_station','release_dest_station','platform_fee','insurance_pool')) AS distributed,
      coalesce(sum(amount_minor) FILTER (WHERE kind='insurance_pool'),0) AS insurance,
      coalesce(sum(amount_minor) FILTER (WHERE kind='release_origin_station'),0) AS origin_fee,
      coalesce(sum(amount_minor) FILTER (WHERE kind='release_dest_station'),0) AS destination_fee,
      count(*)=count(DISTINCT kind) AND count(*)=count(DISTINCT idempotency_key) AS unique_legs,
      bool_and((e.currency=p.currency AND e.amount_minor>0 AND e.payee_user_id IS NOT DISTINCT FROM
        CASE kind WHEN 'hold' THEN p.sender_user_id WHEN 'release_driver' THEN p.driver_user_id
          WHEN 'release_origin_station' THEN p.origin_owner WHEN 'release_dest_station' THEN p.destination_owner END
        AND idempotency_key='parcel:'||p.id::text||':'||
          CASE kind WHEN 'hold' THEN 'hold' WHEN 'release_driver' THEN 'release-driver'
            WHEN 'release_origin_station' THEN 'release-origin' WHEN 'release_dest_station' THEN 'release-dest'
            WHEN 'platform_fee' THEN 'platform-fee' WHEN 'insurance_pool' THEN 'insurance-pool' END
      ) IS TRUE) AS valid
    FROM logistics_escrow_entries e WHERE e.shipment_id=p.id
  ) entries`;

async function inspectStationParcel(db, actor, selection) {
  shape(selection, ['shipmentId', 'stationId']);
  if (typeof actor?.country !== 'string' || !/^[A-Z]{2}$/.test(actor.country)) fail('scope', 404);
  const { rows } = await db.query(PARCEL, [uuid(selection.shipmentId), uuid(actor.userId),
    uuid(selection.stationId), actor.country]);
  if (rows.length !== 1) fail('scope', 404);
  const [p] = rows;
  const issues = [];
  if (p.pending) issues.push('handoff_pending');
  if (p.claim) issues.push('claim_review');
  if (!p.arrival || !p.handoff) issues.push('arrival_unverified');
  if (p.status !== 'delivered' || !p.delivery || !p.direct || !p.chronological || !p.delivery_dates) {
    issues.push('station_delivery_unverified');
  }
  if (!p.simple_funding) issues.push('separate_funding_review');
  if (!isPlatformCurrency(p.currency) || !p.release_balanced) issues.push('parcel_escrow_unverified');
  return Object.freeze({
    status: p.status, issues: Object.freeze(issues), evidenceOnly: true,
    assistedSessionVerified: false, marketplaceLinkVerified: false,
    canRequestPickupCode: false, canReleasePickup: false, offlineRelease: false,
  });
}

module.exports = { inspectStationParcel, findStationSlip };
