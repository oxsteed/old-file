-- One separately funded local courier may bind an exact pending procurement
-- delivery. The source remains review-only until canonical custody reconciliation;
-- no sale, procurement payment, warehouse release, or automatic shipment update.
ALTER TABLE delivery_source_bindings DROP CONSTRAINT IF EXISTS delivery_source_bindings_check;
ALTER TABLE delivery_source_bindings ADD CONSTRAINT delivery_source_bindings_check CHECK(
 (source_type='marketplace_suborder' AND leg='dispatch') OR
 (source_type='tool_booking' AND leg IN ('outbound','return')) OR
 (source_type='restaurant_order' AND leg='dispatch') OR
 (source_type='procurement_delivery_order' AND leg='dispatch'));

CREATE OR REPLACE FUNCTION procurement_courier_binding_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a inventory_allocations%ROWTYPE; d delivery_orders%ROWTYPE; j delivery_jobs%ROWTYPE; po purchase_orders%ROWTYPE;
BEGIN
 IF NEW.source_type<>'procurement_delivery_order' THEN RETURN NEW; END IF;
 SELECT * INTO d FROM delivery_orders WHERE id=NEW.source_id;
 SELECT * INTO a FROM inventory_allocations WHERE id=d.allocation_id FOR UPDATE;
 SELECT * INTO d FROM delivery_orders WHERE id=NEW.source_id FOR UPDATE;
 SELECT p.* INTO po FROM inventory_receipts ir JOIN purchase_orders p ON p.id=ir.purchase_order_id WHERE ir.id=a.inventory_receipt_id FOR UPDATE OF p;
 SELECT * INTO j FROM delivery_jobs WHERE id=NEW.delivery_job_id;
 IF a.id IS NULL OR d.allocation_id IS DISTINCT FROM a.id OR po.id IS NULL OR j.id IS NULL
 OR d.status IS DISTINCT FROM 'pending' OR d.method IS DISTINCT FROM 'ship_to_buyer' OR d.assigned_to IS NOT NULL OR d.carrier IS NOT NULL OR d.tracking_number IS NOT NULL OR d.delivered_at IS NOT NULL
 OR a.status IS DISTINCT FROM 'ready' OR a.release_method IS DISTINCT FROM 'ship_to_buyer' OR a.released_by IS NOT NULL OR a.released_at IS NOT NULL
 OR a.pooled_order_id IS NOT NULL OR a.participant_id IS NOT NULL OR po.pooled_order_id IS NOT NULL OR (po.status IS NULL OR po.status NOT IN ('warehoused','allocated'))
 OR NOT EXISTS(SELECT 1 FROM inventory_receipts ir JOIN warehouses w ON w.id=ir.warehouse_id
    WHERE ir.id=a.inventory_receipt_id AND ir.purchase_order_id=po.id AND ir.pooled_order_id IS NULL
    AND ir.status='reconciled' AND ir.received_by IS NOT NULL AND ir.received_at IS NOT NULL AND ir.reconciled_at>=ir.received_at
    AND ir.received_qty-ir.damaged_qty=a.allocated_qty AND ir.shortage_qty=0 AND w.is_active
    AND d.shipment_id IS NOT DISTINCT FROM ir.shipment_id)
 OR NOT EXISTS(SELECT 1 FROM logistics_buyer_quotes q
    LEFT JOIN logistics_verified_funding dp ON dp.subject_type=q.subject_type AND dp.subject_id=q.purchase_order_id AND dp.installment='deposit'
    LEFT JOIN logistics_verified_funding fp ON fp.subject_type=q.subject_type AND fp.subject_id=q.purchase_order_id AND fp.installment='final'
    WHERE q.subject_type='purchase_order' AND q.purchase_order_id=po.id AND q.status='accepted'
    AND q.version=(SELECT MAX(q2.version) FROM logistics_buyer_quotes q2 WHERE q2.subject_type='purchase_order' AND q2.purchase_order_id=po.id AND q2.status IN ('active','accepted'))
    AND COALESCE(dp.net_paid_cents,0)>=q.deposit_cents AND COALESCE(fp.net_paid_cents,0)>=q.final_cents)
 OR EXISTS(SELECT 1 FROM inventory_allocations other JOIN inventory_receipts ir ON ir.id=other.inventory_receipt_id WHERE ir.purchase_order_id=po.id AND other.id<>a.id)
 OR a.allocated_qty<>po.qty_ordered OR a.buyer_user_id IS DISTINCT FROM j.customer_user_id OR d.recipient_user_id IS DISTINCT FROM j.customer_user_id OR po.buyer_user_id IS DISTINCT FROM j.customer_user_id
 OR a.buyer_business_id IS DISTINCT FROM po.buyer_business_id OR (d.recipient_business_id IS NOT NULL AND d.recipient_business_id IS DISTINCT FROM po.buyer_business_id)
 OR j.proof_preference IS DISTINCT FROM 'pin' OR po.currency IS DISTINCT FROM 'USD'
 OR (po.buyer_business_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM businesses b WHERE b.id=po.buyer_business_id AND b.user_id=j.customer_user_id AND b.is_active AND b.deleted_at IS NULL))
 OR EXISTS(SELECT 1 FROM delivery_orders other WHERE other.allocation_id=a.id AND other.id<>d.id AND other.status IS DISTINCT FROM 'cancelled')
 THEN RAISE EXCEPTION 'Procurement courier custody unavailable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER procurement_courier_admission BEFORE INSERT ON delivery_source_bindings FOR EACH ROW EXECUTE FUNCTION procurement_courier_binding_guard();
CREATE OR REPLACE FUNCTION procurement_courier_binding_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.source_type='procurement_delivery_order' OR (TG_OP='UPDATE' AND NEW.source_type='procurement_delivery_order') THEN
  RAISE EXCEPTION 'Procurement courier binding is immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER procurement_courier_binding_preserve BEFORE UPDATE OR DELETE ON delivery_source_bindings
 FOR EACH ROW EXECUTE FUNCTION procurement_courier_binding_immutable();

-- Physical custody cannot be dispatched twice by legacy allocation/delivery
-- writers. A pre-pickup cancelled job releases this exclusion; after pickup
-- the explicit operations reconciliation is required, not another dispatch.
CREATE OR REPLACE FUNCTION procurement_courier_allocation_held(aid INTEGER) RETURNS BOOLEAN LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT 1 FROM delivery_orders d JOIN delivery_source_bindings x ON x.source_type='procurement_delivery_order' AND x.source_id=d.id
 JOIN delivery_jobs j ON j.id=x.delivery_job_id WHERE d.allocation_id=aid
 AND NOT (j.status IS NOT DISTINCT FROM 'cancelled' AND j.picked_up_at IS NULL AND j.proof_verified_at IS NULL));
$$;
CREATE OR REPLACE FUNCTION procurement_courier_allocation_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF procurement_courier_allocation_held(OLD.id) AND (
 (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IS DISTINCT FROM 'disputed') OR
 NEW.inventory_receipt_id IS DISTINCT FROM OLD.inventory_receipt_id OR NEW.allocated_qty IS DISTINCT FROM OLD.allocated_qty OR
 NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id OR NEW.buyer_business_id IS DISTINCT FROM OLD.buyer_business_id OR
 NEW.pooled_order_id IS DISTINCT FROM OLD.pooled_order_id OR NEW.participant_id IS DISTINCT FROM OLD.participant_id OR
 NEW.release_method IS DISTINCT FROM OLD.release_method OR NEW.released_at IS DISTINCT FROM OLD.released_at OR NEW.released_by IS DISTINCT FROM OLD.released_by)
 THEN RAISE EXCEPTION 'Procurement allocation requires linked courier reconciliation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER procurement_courier_allocation_exclusion BEFORE UPDATE ON inventory_allocations FOR EACH ROW EXECUTE FUNCTION procurement_courier_allocation_fence();

CREATE OR REPLACE FUNCTION procurement_courier_delivery_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE aid INTEGER;
BEGIN
 aid=CASE WHEN TG_OP='DELETE' THEN OLD.allocation_id ELSE NEW.allocation_id END;
 IF TG_OP<>'INSERT' AND OLD.allocation_id IS NOT NULL THEN
  PERFORM 1 FROM inventory_allocations WHERE id=OLD.allocation_id FOR UPDATE;
  IF procurement_courier_allocation_held(OLD.allocation_id) THEN
   RAISE EXCEPTION 'Procurement delivery requires linked courier reconciliation' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP<>'DELETE' AND aid IS NOT NULL THEN
  PERFORM 1 FROM inventory_allocations WHERE id=aid FOR UPDATE;
  IF procurement_courier_allocation_held(aid) THEN
   RAISE EXCEPTION 'Procurement delivery already has linked courier custody' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER procurement_courier_delivery_exclusion BEFORE INSERT OR UPDATE OR DELETE ON delivery_orders FOR EACH ROW EXECUTE FUNCTION procurement_courier_delivery_fence();
