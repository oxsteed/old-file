-- New bookings only. A delivered courier package is never evidence of
-- merchandise receipt by itself; the buyer must acknowledge the sealed lines.
CREATE TABLE marketplace_courier_manifests (
 delivery_job_id bigint PRIMARY KEY REFERENCES delivery_source_bindings(delivery_job_id) ON DELETE CASCADE,
 order_id bigint NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
 suborder_id bigint NOT NULL UNIQUE,
 quote_id bigint NOT NULL UNIQUE REFERENCES delivery_quotes(id) ON DELETE CASCADE,
 manifest_hash text NOT NULL CHECK(manifest_hash ~ '^[0-9a-f]{64}$'),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
 bound_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(delivery_job_id,suborder_id),
 FOREIGN KEY(suborder_id,order_id) REFERENCES marketplace_suborders(id,order_id) ON DELETE CASCADE
);
CREATE TABLE marketplace_courier_receipts (
 delivery_job_id bigint PRIMARY KEY,
 suborder_id bigint NOT NULL UNIQUE,
 shipment_id uuid NOT NULL UNIQUE,
 -- Opaque evidence reference, not a copy of raw proof content.
 proof_id bigint NOT NULL UNIQUE CHECK(proof_id>0),
 proof_verified_at timestamptz NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(delivery_job_id,suborder_id) REFERENCES marketplace_courier_manifests(delivery_job_id,suborder_id) ON DELETE CASCADE,
 FOREIGN KEY(shipment_id,suborder_id) REFERENCES marketplace_shipments(id,suborder_id) ON DELETE CASCADE
);
CREATE FUNCTION marketplace_courier_manifest_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE expected jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Courier manifest is immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM marketplace_orders WHERE id=OLD.order_id)
     AND EXISTS(SELECT 1 FROM delivery_source_bindings WHERE delivery_job_id=OLD.delivery_job_id)
     AND EXISTS(SELECT 1 FROM delivery_jobs WHERE id=OLD.delivery_job_id) THEN
   RAISE EXCEPTION 'Courier manifest is immutable' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
 END IF;
 SELECT jsonb_agg(jsonb_build_object('itemId',i.id::text,'productId',i.product_id::text,'variantId',i.business_variant_id::text,'quantity',i.quantity) ORDER BY i.id)
 INTO expected FROM marketplace_order_items i WHERE i.order_id=NEW.order_id AND i.suborder_id=NEW.suborder_id;
 IF expected IS DISTINCT FROM NEW.lines OR NOT EXISTS(
  SELECT 1 FROM delivery_source_bindings b JOIN delivery_jobs j ON j.id=b.delivery_job_id
  JOIN delivery_quotes q ON q.id=j.quote_id AND q.customer_user_id=j.customer_user_id
  JOIN marketplace_suborders s ON s.id=b.source_id JOIN marketplace_orders o ON o.id=s.order_id
  WHERE b.delivery_job_id=NEW.delivery_job_id AND b.source_type='marketplace_suborder' AND b.leg='dispatch'
   AND s.id=NEW.suborder_id AND o.id=NEW.order_id AND o.status='paid' AND s.status='paid'
   AND j.customer_user_id=s.seller_owner_id AND j.source_binding_required=TRUE AND q.id=NEW.quote_id
   AND q.input_snapshot->>'marketplaceReceiptManifestHash'=NEW.manifest_hash
 ) THEN RAISE EXCEPTION 'Courier manifest evidence mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION marketplace_courier_manifest_guard() FROM PUBLIC;
CREATE TRIGGER marketplace_courier_manifest_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_courier_manifests FOR EACH ROW EXECUTE FUNCTION marketplace_courier_manifest_guard();

CREATE FUNCTION marketplace_courier_line_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE oid bigint;
BEGIN
 IF TG_OP='UPDATE' AND ROW(NEW.order_id,NEW.suborder_id,NEW.product_id,NEW.business_variant_id,NEW.quantity)
   IS NOT DISTINCT FROM ROW(OLD.order_id,OLD.suborder_id,OLD.product_id,OLD.business_variant_id,OLD.quantity) THEN RETURN NEW; END IF;
 oid:=CASE WHEN TG_OP='INSERT' THEN NEW.order_id ELSE OLD.order_id END;
 -- Serialize insertion/edits to purchased line identities with manifest capture.
 PERFORM 1 FROM marketplace_orders WHERE id=oid FOR UPDATE;
 IF FOUND AND EXISTS(SELECT 1 FROM marketplace_courier_manifests WHERE order_id=oid) THEN
  RAISE EXCEPTION 'Courier manifest lines are immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
  PERFORM 1 FROM marketplace_orders WHERE id=NEW.order_id FOR UPDATE;
  IF FOUND AND EXISTS(SELECT 1 FROM marketplace_courier_manifests WHERE order_id=NEW.order_id) THEN
   RAISE EXCEPTION 'Courier manifest lines are immutable' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION marketplace_courier_line_guard() FROM PUBLIC;
CREATE TRIGGER marketplace_courier_line_guard BEFORE INSERT OR UPDATE OF order_id,suborder_id,product_id,business_variant_id,quantity OR DELETE ON marketplace_order_items FOR EACH ROW EXECUTE FUNCTION marketplace_courier_line_guard();

CREATE FUNCTION marketplace_courier_receipt_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Courier receipt is immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM marketplace_courier_manifests WHERE delivery_job_id=OLD.delivery_job_id)
     AND EXISTS(SELECT 1 FROM marketplace_shipments WHERE id=OLD.shipment_id) THEN
   RAISE EXCEPTION 'Courier receipt is immutable' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
 END IF;
 IF NOT EXISTS(
  SELECT 1 FROM marketplace_courier_manifests m
  JOIN delivery_jobs j ON j.id=m.delivery_job_id
  JOIN delivery_proofs p ON p.delivery_job_id=j.id AND p.id=NEW.proof_id
  JOIN marketplace_shipments s ON s.id=NEW.shipment_id AND s.suborder_id=m.suborder_id AND s.order_id=m.order_id
  JOIN marketplace_orders o ON o.id=m.order_id
  WHERE m.delivery_job_id=NEW.delivery_job_id AND m.suborder_id=NEW.suborder_id
   AND j.status='delivered' AND j.dispatch_state='completed' AND j.picked_up_at IS NOT NULL AND j.delivered_at IS NOT NULL
   AND j.proof_verified_at=p.verified_at AND p.verification_status='verified' AND p.verified_by_user_id=j.proof_verified_by_user_id
   AND p.verified_at=NEW.proof_verified_at AND s.received_at IS NOT NULL AND s.received_by=o.customer_id
   AND s.method='shipping' AND s.carrier='OxSteed Delivery' AND s.request_hash=m.manifest_hash
   AND (SELECT jsonb_agg(jsonb_build_object('itemId',i.id::text,'productId',i.product_id::text,'variantId',i.business_variant_id::text,'quantity',l.quantity) ORDER BY i.id)
     FROM marketplace_shipment_lines l JOIN marketplace_order_items i ON i.id=l.order_item_id WHERE l.shipment_id=s.id)=m.lines
 ) THEN RAISE EXCEPTION 'Courier receipt evidence mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION marketplace_courier_receipt_guard() FROM PUBLIC;
CREATE TRIGGER marketplace_courier_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_courier_receipts FOR EACH ROW EXECUTE FUNCTION marketplace_courier_receipt_guard();

-- Deferred check lets the canonical receipt transaction insert shipment,
-- line allocations and exact evidence in their dependency order, while
-- denying a stale ordinary parcel writer after proof.
CREATE FUNCTION marketplace_courier_shipment_link_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM marketplace_courier_manifests m JOIN delivery_jobs j ON j.id=m.delivery_job_id
  WHERE m.suborder_id=NEW.suborder_id AND j.status NOT IN ('cancelled','returned'))
 AND NOT EXISTS(SELECT 1 FROM marketplace_courier_receipts r WHERE r.shipment_id=NEW.id AND r.suborder_id=NEW.suborder_id) THEN
  RAISE EXCEPTION 'Manifested courier shipment requires buyer receipt evidence' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION marketplace_courier_shipment_link_guard() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER marketplace_courier_shipment_link_guard AFTER INSERT OR UPDATE ON marketplace_shipments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION marketplace_courier_shipment_link_guard();

CREATE FUNCTION marketplace_courier_received_line_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sid uuid;
BEGIN
 sid:=CASE WHEN TG_OP='INSERT' THEN NEW.shipment_id ELSE OLD.shipment_id END;
 IF EXISTS(SELECT 1 FROM marketplace_courier_receipts r JOIN marketplace_orders o ON o.id=(SELECT order_id FROM marketplace_shipments WHERE id=r.shipment_id)
  WHERE r.shipment_id=sid) THEN RAISE EXCEPTION 'Confirmed courier receipt lines are immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND NEW.shipment_id IS DISTINCT FROM OLD.shipment_id AND EXISTS(SELECT 1 FROM marketplace_courier_receipts WHERE shipment_id=NEW.shipment_id) THEN
  RAISE EXCEPTION 'Confirmed courier receipt lines are immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION marketplace_courier_received_line_guard() FROM PUBLIC;
CREATE TRIGGER marketplace_courier_received_line_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_shipment_lines FOR EACH ROW EXECUTE FUNCTION marketplace_courier_received_line_guard();

CREATE FUNCTION marketplace_courier_received_shipment_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM marketplace_courier_receipts r JOIN marketplace_orders o ON o.id=OLD.order_id WHERE r.shipment_id=OLD.id) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Confirmed courier receipt is immutable' USING ERRCODE='23514'; END IF;
  IF ROW(NEW.id,NEW.order_id,NEW.suborder_id,NEW.method,NEW.carrier,NEW.client_key,NEW.request_hash,NEW.received_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.order_id,OLD.suborder_id,OLD.method,OLD.carrier,OLD.client_key,OLD.request_hash,OLD.received_at)
    OR (NEW.received_by IS DISTINCT FROM OLD.received_by AND NOT(NEW.received_by IS NULL AND NOT EXISTS(SELECT 1 FROM users WHERE id=OLD.received_by))) THEN
    RAISE EXCEPTION 'Confirmed courier receipt is immutable' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION marketplace_courier_received_shipment_guard() FROM PUBLIC;
CREATE TRIGGER marketplace_courier_received_shipment_guard BEFORE UPDATE OR DELETE ON marketplace_shipments FOR EACH ROW EXECUTE FUNCTION marketplace_courier_received_shipment_guard();
