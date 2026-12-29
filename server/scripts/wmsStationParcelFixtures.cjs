'use strict';

// Minimal synthetic projections, deliberately lacking contact, secret,
// payment instrument, public tracking and private pickup code fields.
const assert = require('node:assert/strict');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const recipient = { userId: id(1), country: 'HT' };
const station = id(2);
const owner = { userId: id(3), country: 'HT' };
const shipment = n => id(1000 + n);

async function parcelViews(pool) {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(pool.options.host, /^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/);
  await pool.query("INSERT INTO users(id,country) VALUES ($1,'HT'),($2,'HT')", [recipient.userId, owner.userId]);
  await pool.query(`
    CREATE VIEW credit_stations AS SELECT * FROM (VALUES
      ('${station}'::uuid,'${id(3)}'::uuid,'active','HT'),
      ('${id(4)}'::uuid,'${id(5)}'::uuid,'active','HT')
    ) AS stations(id,owner_user_id,status,country_code);
    CREATE VIEW logistics_shipments AS
      SELECT n, ('00000000-0000-4000-8000-'||lpad((1000+n)::text,12,'0'))::uuid AS id,
        'OXL-'||lpad(n::text,10,'0') AS tracking_code, now() - (140-n)*interval '1 day' AS created_at,
        '${station}'::uuid AS dest_station_id, '${id(4)}'::uuid AS origin_station_id,
        '${recipient.userId}'::uuid AS recipient_user_id, '${id(6)}'::uuid AS sender_user_id,
        '${id(7)}'::uuid AS driver_user_id, CASE WHEN n IN (2,25,26) THEN 'at_dest_station'
          WHEN n=8 THEN 'cancelled' WHEN n=9 THEN 'returned' ELSE 'delivered' END AS status,
        CASE WHEN n IN (11,25) THEN 'last_mile_release' END AS pending_handoff,
        now()-interval '2 hours' AS arrived_dest_at,
        CASE WHEN n NOT IN (2,25,26) THEN now()-interval '1 hour' END AS delivered_at,
        CASE WHEN n IN (2,20,25,26) THEN 'held' ELSE 'released' END AS escrow_state,
        '{"currency":"HTG","totalMinor":500,"insuranceMinor":0,"handlingOriginMinor":50,"handlingDestMinor":50}'::jsonb
          AS price_breakdown,
        CASE WHEN n=22 THEN 'recipient_credit' ELSE 'credit_escrow' END AS payment_mode,
        500::bigint AS total_minor, CASE WHEN n=21 THEN 'ZZZ' ELSE 'HTG' END AS currency,
        500::bigint AS sender_paid_minor, 0::bigint AS prepaid_funded_minor, 0::bigint AS recipient_fee_minor,
        0::bigint AS insurance_minor, 0::bigint AS storage_fee_paid_minor
      FROM generate_series(1,130) n;
    CREATE VIEW logistics_custody_events AS
      SELECT id AS shipment_id, 'arrived_dest' AS event_type, dest_station_id AS station_id,
        'dest_station' AS actor_role, '${id(3)}'::uuid AS actor_user_id, arrived_dest_at AS created_at
        FROM logistics_shipments WHERE n<>12
      UNION ALL SELECT id,'handoff_pending',dest_station_id,'driver',driver_user_id,arrived_dest_at-interval '1 minute'
        FROM logistics_shipments WHERE n<>24
      UNION ALL SELECT id,'delivered',CASE WHEN n=4 THEN origin_station_id ELSE dest_station_id END,
        CASE WHEN n=3 THEN 'driver' ELSE 'dest_station' END,
        CASE WHEN n=3 THEN driver_user_id ELSE '${id(3)}'::uuid END,
        CASE WHEN n=6 THEN arrived_dest_at-interval '1 minute' ELSE delivered_at END
        FROM logistics_shipments CROSS JOIN generate_series(1,2) k WHERE n NOT IN (2,7,25) AND (k=1 OR n=5)
      UNION ALL SELECT id,'out_for_delivery',dest_station_id,'driver',driver_user_id,arrived_dest_at
        FROM logistics_shipments WHERE n=10;
    CREATE VIEW logistics_parcel_claims AS
      SELECT id AS shipment_id,'open' AS status FROM logistics_shipments WHERE n=13;
    CREATE VIEW logistics_escrow_entries AS
      SELECT id AS shipment_id, kind,
        CASE WHEN n=15 AND kind='release_driver' THEN 'USD' ELSE currency END AS currency,
        CASE WHEN n=16 AND kind='release_driver' THEN sender_user_id ELSE payee END AS payee_user_id,
        amount::bigint AS amount_minor, 'parcel:'||id||':'||suffix AS idempotency_key
      FROM logistics_shipments s CROSS JOIN LATERAL (VALUES
        ('hold',500,s.sender_user_id,'hold'),
        ('release_driver',CASE WHEN n=14 THEN 100 WHEN n=17 THEN 199 ELSE 200 END,s.driver_user_id,
          CASE WHEN n=18 THEN 'unbound' ELSE 'release-driver' END),
        ('release_driver',100,s.driver_user_id,'duplicate'),
        ('release_origin_station',CASE WHEN n=23 THEN 51 ELSE 50 END,'${id(5)}'::uuid,'release-origin'),
        ('release_dest_station',CASE WHEN n=23 THEN 49 ELSE 50 END,'${id(3)}'::uuid,'release-dest'),
        ('platform_fee',200,NULL,'platform-fee')
      ) legs(kind,amount,payee,suffix)
      WHERE (suffix<>'duplicate' OR n=14) AND (kind<>'hold' OR n<>19) AND (n<>2 OR kind='hold');`);
}

module.exports = { parcelViews, recipient, owner, station, shipment };
