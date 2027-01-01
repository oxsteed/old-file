-- Separate physical fulfillment from payment. Legacy terminal rows remain
-- historical, unverified; never manufacture parcels or pickup evidence.
ALTER TABLE marketplace_suborders ADD COLUMN fulfillment_state text NOT NULL DEFAULT 'awaiting_acceptance'
  CHECK (fulfillment_state IN ('awaiting_acceptance','accepted','shipping','received','cancelled','legacy_unverified'));
ALTER TABLE marketplace_suborders ADD COLUMN accepted_at timestamptz;
ALTER TABLE marketplace_suborders ADD COLUMN accepted_by uuid REFERENCES users(id) ON DELETE SET NULL;
UPDATE marketplace_suborders SET fulfillment_state='legacy_unverified'
 WHERE status IN ('completed','cancelled','refunded');
UPDATE marketplace_suborders s SET fulfillment_state='legacy_unverified'
 FROM marketplace_orders o WHERE o.id=s.order_id AND o.hub_marketplace_order_id IS NULL
 AND o.status='processing' AND (o.shipped_at IS NOT NULL OR o.pickup_ready_at IS NOT NULL);
ALTER TABLE marketplace_suborders ADD CONSTRAINT marketplace_suborder_fulfillment_parent_unique UNIQUE(id,order_id);
ALTER TABLE marketplace_order_items ADD CONSTRAINT marketplace_item_fulfillment_child_unique UNIQUE(id,suborder_id);

CREATE TABLE marketplace_shipments (
 id uuid PRIMARY KEY,
 order_id bigint NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
 suborder_id bigint NOT NULL,
 method text NOT NULL CHECK(method IN ('shipping','pickup')),
 carrier text CHECK(length(carrier)<=120),
 tracking_encrypted text,
 pickup_code_encrypted text,
 pickup_failed_attempts integer NOT NULL DEFAULT 0 CHECK(pickup_failed_attempts>=0),
 pickup_locked_until timestamptz,
 client_key text NOT NULL CHECK(length(client_key) BETWEEN 8 AND 120),
 request_hash text NOT NULL CHECK(length(request_hash)=64),
 created_by uuid REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 received_at timestamptz,
 received_by uuid REFERENCES users(id) ON DELETE SET NULL,
 UNIQUE(suborder_id,client_key),
 UNIQUE(id,suborder_id),
 FOREIGN KEY(suborder_id,order_id) REFERENCES marketplace_suborders(id,order_id) ON DELETE CASCADE,
 CHECK(method='shipping' OR (carrier IS NULL AND tracking_encrypted IS NULL)),
 CHECK(method='pickup' OR pickup_code_encrypted IS NULL)
);
CREATE INDEX marketplace_shipments_order_idx ON marketplace_shipments(order_id,created_at,id);
CREATE TABLE marketplace_shipment_lines (
 shipment_id uuid NOT NULL,
 suborder_id bigint NOT NULL,
 order_item_id bigint NOT NULL,
 quantity integer NOT NULL CHECK(quantity>0),
 PRIMARY KEY(shipment_id,order_item_id),
 FOREIGN KEY(shipment_id,suborder_id) REFERENCES marketplace_shipments(id,suborder_id) ON DELETE CASCADE,
 FOREIGN KEY(order_item_id,suborder_id) REFERENCES marketplace_order_items(id,suborder_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX marketplace_shipment_lines_item_idx ON marketplace_shipment_lines(order_item_id);

-- Parent funding drives pending -> paid and full financial terminal status.
-- A shipment belonging to A cannot rewrite B's physical status by moving
-- the parent to processing. Hub remains the separate custody workflow.
CREATE OR REPLACE FUNCTION sync_marketplace_suborders_status()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status IS DISTINCT FROM NEW.status THEN
   IF NEW.hub_marketplace_order_id IS NOT NULL THEN
     UPDATE marketplace_suborders SET status=NEW.status,updated_at=now()
      WHERE order_id=NEW.id AND status IS DISTINCT FROM NEW.status;
   ELSIF NEW.status='paid' THEN
     UPDATE marketplace_suborders SET status='paid',updated_at=now()
      WHERE order_id=NEW.id AND status='pending';
   ELSIF NEW.status IN ('cancelled','refunded') THEN
     UPDATE marketplace_suborders SET status=NEW.status,
       fulfillment_state=CASE WHEN fulfillment_state IN ('awaiting_acceptance','accepted') THEN 'cancelled' ELSE fulfillment_state END,
       updated_at=now() WHERE order_id=NEW.id AND status IS DISTINCT FROM NEW.status;
   END IF;
 END IF;
 RETURN NEW;
END; $$;

-- Fail closed even during rolling deployment when an old process tries to
-- close the parent from its old single tracking/status field. No rewriting
-- historical completed orders. Hub Station uses its own authenticated proof.
CREATE FUNCTION marketplace_fulfillment_completion_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.hub_marketplace_order_id IS NULL AND OLD.status IS DISTINCT FROM NEW.status AND NEW.status='completed' THEN
   IF EXISTS(SELECT 1 FROM marketplace_suborders WHERE order_id=NEW.id) THEN
     IF NOT EXISTS(SELECT 1 FROM marketplace_suborders WHERE order_id=NEW.id AND fulfillment_state='received')
       OR EXISTS(SELECT 1 FROM marketplace_suborders WHERE order_id=NEW.id AND fulfillment_state NOT IN ('received','cancelled'))
       OR EXISTS(SELECT 1 FROM marketplace_order_items i LEFT JOIN marketplace_suborders s ON s.id=i.suborder_id AND s.order_id=i.order_id
         WHERE i.order_id=NEW.id AND (s.id IS NULL OR (s.fulfillment_state='received' AND i.quantity <>
           COALESCE((SELECT sum(l.quantity) FROM marketplace_shipment_lines l JOIN marketplace_shipments p ON p.id=l.shipment_id
                     WHERE l.order_item_id=i.id AND p.received_at IS NOT NULL),0))))
     THEN RAISE EXCEPTION 'Marketplace suborders require verified receipt or settled cancellation' USING ERRCODE='23514'; END IF;
   ELSIF NEW.fulfillment_method='pickup' THEN
     RAISE EXCEPTION 'Legacy pickup requires verified collection' USING ERRCODE='23514';
   ELSIF NEW.shipped_at IS NULL OR EXISTS(SELECT 1 FROM marketplace_order_items WHERE order_id=NEW.id AND fulfilled_quantity<>quantity) THEN
     RAISE EXCEPTION 'Legacy shipment requires complete fulfillment' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER marketplace_fulfillment_completion_guard
 BEFORE UPDATE OF status ON marketplace_orders FOR EACH ROW EXECUTE FUNCTION marketplace_fulfillment_completion_guard();

-- Mixed-version writers may mark a parent processing, but may not
-- manufacture/overwrite the single tracking or ready field for managed
-- orders; the new parcel table is their only shipment evidence.
CREATE FUNCTION marketplace_managed_tracking_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.hub_marketplace_order_id IS NULL
 AND (NEW.shipped_at IS DISTINCT FROM OLD.shipped_at OR NEW.tracking_number IS DISTINCT FROM OLD.tracking_number OR NEW.pickup_ready_at IS DISTINCT FROM OLD.pickup_ready_at)
 AND EXISTS(SELECT 1 FROM marketplace_suborders WHERE order_id=NEW.id) THEN
  RAISE EXCEPTION 'Use seller parcel fulfillment' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER marketplace_managed_tracking_guard BEFORE UPDATE OF shipped_at,tracking_number,pickup_ready_at ON marketplace_orders
 FOR EACH ROW EXECUTE FUNCTION marketplace_managed_tracking_guard();
