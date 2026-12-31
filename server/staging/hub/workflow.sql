-- Isolated Hub integration database only. No production migration or provider.
-- Installed AFTER staged WMS, capacity, assembly, commerce, dock scheduling and gate.
BEGIN;
CREATE TABLE hub_sites (
  custody_id uuid PRIMARY KEY REFERENCES wms_custodies(id),
  fee_bps integer NOT NULL CHECK(fee_bps BETWEEN 0 AND 9999),
  enabled boolean NOT NULL DEFAULT false,
  currency text NOT NULL DEFAULT 'HTG' CHECK(currency='HTG')
);
CREATE TABLE hub_stations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL REFERENCES hub_sites,
  name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
  capacity integer NOT NULL CHECK(capacity>0), active boolean NOT NULL DEFAULT false,
  UNIQUE(id,custody_id), UNIQUE(custody_id,name)
);
CREATE TABLE hub_clerks (
  station_id uuid REFERENCES hub_stations, user_id uuid REFERENCES users,
  active boolean NOT NULL DEFAULT false, PRIMARY KEY(station_id,user_id)
);
-- No link to real payment instruments. Each transfer below moves an exact
-- integer amount between two test accounts. NULL is the site clearing account.
CREATE TABLE hub_accounts (
  custody_id uuid REFERENCES hub_sites, user_id uuid REFERENCES users,
  opening_minor bigint NOT NULL DEFAULT 0 CHECK(opening_minor>=0),
  PRIMARY KEY(custody_id,user_id)
);
CREATE TABLE hub_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), custody_id uuid NOT NULL REFERENCES hub_sites,
  reference_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN
    ('rental','rental_refund','capture','refund','earning','labor','reversal')),
  from_user uuid, to_user uuid, amount_minor bigint NOT NULL CHECK(amount_minor>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(custody_id,from_user) REFERENCES hub_accounts,
  FOREIGN KEY(custody_id,to_user) REFERENCES hub_accounts,
  CHECK(from_user IS DISTINCT FROM to_user), UNIQUE(custody_id,reference_id,kind)
);
CREATE INDEX hub_debits ON hub_transfers(custody_id,from_user);
CREATE INDEX hub_credits ON hub_transfers(custody_id,to_user);
CREATE VIEW hub_balances AS
 SELECT a.*,a.opening_minor+coalesce((SELECT sum(t.amount_minor) FROM hub_transfers t
   WHERE t.custody_id=a.custody_id AND t.to_user=a.user_id),0)
  -coalesce((SELECT sum(t.amount_minor) FROM hub_transfers t
   WHERE t.custody_id=a.custody_id AND t.from_user=a.user_id),0) AS balance_minor
 FROM hub_accounts a;

CREATE TABLE hub_intakes (
  custody_id uuid NOT NULL REFERENCES hub_sites,
  lpn_id uuid PRIMARY KEY, pallet_id uuid NOT NULL,
  appointment_id uuid NOT NULL REFERENCES dock_arrivals(appointment_id),
  FOREIGN KEY(lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id),
  FOREIGN KEY(pallet_id,custody_id) REFERENCES wms_capacity_reservations(id,custody_id)
);
CREATE TABLE hub_batches (
  custody_id uuid NOT NULL REFERENCES hub_sites, plan_id uuid PRIMARY KEY,
  job_id uuid UNIQUE REFERENCES jobs, helper_id uuid REFERENCES users,
  materials_minor bigint NOT NULL CHECK(materials_minor>=0),
  labor_minor bigint NOT NULL CHECK(labor_minor>=0),
  CHECK((job_id IS NULL)=(helper_id IS NULL) AND (job_id IS NULL)=(labor_minor=0)),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_plans(id,custody_id),
  UNIQUE(plan_id,custody_id)
);
-- Store a lot-specific listing only. Stock is read directly from released
-- receipt lines. Existing marketplace stock and USD cart are never mirrored.
CREATE TABLE hub_listings (
  offer_id uuid PRIMARY KEY REFERENCES wms_commerce_offers, custody_id uuid NOT NULL REFERENCES hub_sites,
  plan_id uuid NOT NULL, lot wms_code NOT NULL, sku_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  FOREIGN KEY(plan_id,custody_id) REFERENCES hub_batches(plan_id,custody_id),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE(offer_id,custody_id), UNIQUE(custody_id,sku_id,lot,offer_id)
);
CREATE VIEW hub_catalog AS
 SELECT l.custody_id,l.offer_id,l.plan_id,l.lot,l.sku_id,o.business_product_id,
    o.unit_minor,o.revision,b.variant_id,p.name,s.fee_bps,x.available
 FROM hub_listings l JOIN hub_sites s USING(custody_id)
 JOIN wms_commerce_offer_readiness o ON o.id=l.offer_id AND o.currency=s.currency AND o.decimals=2
 JOIN wms_commerce_bindings b ON b.business_product_id=o.business_product_id
   AND b.custody_id=l.custody_id AND b.sku_id=l.sku_id
 JOIN business_products p ON p.id=o.business_product_id
 JOIN LATERAL (
   SELECT coalesce(sum(q.available),0) available FROM wms_commerce_qa_stock q
   JOIN wms_assembly_outputs a ON a.lpn_id=q.lpn_id AND a.plan_id=l.plan_id
   WHERE q.custody_id=l.custody_id AND q.sku_id=l.sku_id AND q.lot=l.lot
 ) x ON true
 WHERE s.enabled AND l.active AND o.country='HT';

CREATE TABLE hub_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), custody_id uuid NOT NULL REFERENCES hub_sites,
  buyer_id uuid NOT NULL REFERENCES users, merchant_id uuid NOT NULL REFERENCES users,
  offer_id uuid NOT NULL, station_id uuid NOT NULL, hold_id uuid UNIQUE,
  units integer NOT NULL CHECK(units>0), unit_minor bigint NOT NULL CHECK(unit_minor>0),
  gross_minor bigint GENERATED ALWAYS AS (unit_minor*units) STORED,
  fee_bps integer NOT NULL CHECK(fee_bps BETWEEN 0 AND 9999),
  state text NOT NULL CHECK(state IN ('requested','reserved','funded','picking','picked','packed','staged',
    'shipped','ready','collected','cancelled','refunded','return_pending','returned','disputed')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz,
  package_code wms_code, shelf wms_code, ticket_hash bytea, attempts integer NOT NULL DEFAULT 0,
  cancel_requested boolean NOT NULL DEFAULT false, assisted boolean NOT NULL, received_by uuid REFERENCES users, collected_by uuid REFERENCES users,
  CHECK(buyer_id<>merchant_id), CHECK(attempts BETWEEN 0 AND 5),
  CHECK(ticket_hash IS NULL OR octet_length(ticket_hash)=32),
  CHECK(state IN ('requested','cancelled') OR hold_id IS NOT NULL),
  FOREIGN KEY(offer_id,custody_id) REFERENCES hub_listings(offer_id,custody_id),
  FOREIGN KEY(station_id,custody_id) REFERENCES hub_stations(id,custody_id),
  FOREIGN KEY(hold_id,custody_id) REFERENCES wms_out_orders(id,custody_id),
  UNIQUE(custody_id,package_code), UNIQUE(id,custody_id)
);
CREATE UNIQUE INDEX hub_shelf ON hub_orders(station_id,shelf) WHERE state IN ('ready','return_pending');
CREATE INDEX hub_buyer ON hub_orders(custody_id,buyer_id,requested_at);
CREATE INDEX hub_station_orders ON hub_orders(station_id,state);
CREATE TABLE hub_commands (
  request_id uuid PRIMARY KEY, custody_id uuid NOT NULL REFERENCES hub_sites,
  actor_id uuid NOT NULL REFERENCES users, kind text NOT NULL, fingerprint bytea NOT NULL,
  reference_id uuid NOT NULL, outcome text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX hub_history ON hub_commands(custody_id,reference_id,created_at);
-- Derive each amount from the underlying order, reservation or batch.
-- Comparing only net balances would miss equal and opposite errors.
CREATE VIEW hub_reconciliation AS
 WITH expected AS (
   SELECT o.custody_id,o.id AS reference_id,t.kind,t.from_user,t.to_user,t.amount_minor
   FROM hub_orders o
   CROSS JOIN LATERAL (SELECT o.gross_minor-floor(o.gross_minor::numeric*o.fee_bps/10000) AS net) p
   CROSS JOIN LATERAL (VALUES
     ('capture',o.buyer_id,NULL::uuid,o.gross_minor,o.state NOT IN ('requested','reserved','cancelled')),
     ('earning',NULL::uuid,o.merchant_id,p.net,o.collected_by IS NOT NULL),
     ('refund',NULL::uuid,o.buyer_id,o.gross_minor,o.state IN ('returned','refunded')),
     ('reversal',o.merchant_id,NULL::uuid,p.net,o.collected_by IS NOT NULL AND o.state='returned')
   ) t(kind,from_user,to_user,amount_minor,needed) WHERE t.needed
   UNION ALL
   SELECT r.custody_id,r.id,'rental',r.actor_id,NULL::uuid,r.price_minor
     FROM wms_capacity_reservations r
    WHERE r.price_minor>0 AND EXISTS (SELECT FROM hub_commands c WHERE c.reference_id=r.id
      AND c.custody_id=r.custody_id AND c.kind='confirm' AND c.outcome='confirmed')
   UNION ALL
   SELECT r.custody_id,r.id,'rental_refund',NULL::uuid,r.actor_id,r.price_minor
     FROM wms_capacity_reservations r
    WHERE r.price_minor>0 AND r.status='cancelled' AND EXISTS (SELECT FROM hub_commands c WHERE c.reference_id=r.id
      AND c.custody_id=r.custody_id AND c.kind='confirm' AND c.outcome='confirmed')
   UNION ALL
   SELECT b.custody_id,b.plan_id,'labor',p.actor_id,b.helper_id,b.labor_minor
     FROM hub_batches b JOIN wms_assembly_plans p ON p.id=b.plan_id
     JOIN wms_assembly_outputs a ON a.plan_id=b.plan_id WHERE b.labor_minor>0
 )
 SELECT custody_id,reference_id,kind,
   CASE WHEN e.kind IS NULL THEN 'unexpected' WHEN t.kind IS NULL THEN 'missing'
     WHEN e.from_user IS DISTINCT FROM t.from_user OR e.to_user IS DISTINCT FROM t.to_user
       OR e.amount_minor<>t.amount_minor THEN 'mismatch' ELSE 'matched' END AS result
   FROM expected e FULL OUTER JOIN hub_transfers t USING(custody_id,reference_id,kind);

CREATE TABLE hub_dispatch (
  command_id uuid PRIMARY KEY, custody_id uuid NOT NULL, order_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users, kind text NOT NULL CHECK(kind IN ('pick','pack','stage','ship','cancel')),
  FOREIGN KEY(order_id,custody_id) REFERENCES hub_orders(id,custody_id),
  FOREIGN KEY(command_id) REFERENCES wms_operations(id)
);
DO $$ DECLARE tab text; BEGIN
  FOREACH tab IN ARRAY ARRAY['hub_transfers','hub_batches','hub_intakes','hub_commands','hub_dispatch'] LOOP
    EXECUTE format('CREATE TRIGGER hub_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tab);
  END LOOP;
END $$;
COMMIT;
