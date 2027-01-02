-- Explicit, one-to-one reconciliation of a narrow direct business PO.
-- An aggregate procurement receipt is not a WMS receipt line. A designated
-- warehouse operator must map the actual staged package before physical
-- shipment/pickup, and an independent reviewer must verify both immutable
-- WMS shipment and recipient PIN evidence. No WMS movement, payment, credit,
-- refund, or financial posting is created here.
CREATE TABLE procurement_courier_reconciliations (
  delivery_job_id bigint PRIMARY KEY REFERENCES delivery_source_bindings(delivery_job_id) ON DELETE RESTRICT,
  delivery_order_id integer NOT NULL UNIQUE REFERENCES delivery_orders(id) ON DELETE RESTRICT,
  allocation_id integer NOT NULL UNIQUE REFERENCES inventory_allocations(id) ON DELETE RESTRICT,
  purchase_order_id integer NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  receipt_reconciled_at timestamptz NOT NULL,
  custody_id uuid NOT NULL REFERENCES wms_custodies(id) ON DELETE RESTRICT,
  wms_order_id uuid NOT NULL UNIQUE,
  receipt_line_id uuid NOT NULL UNIQUE REFERENCES wms_receipt_lines(id) ON DELETE RESTRICT,
  prepared_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  ship_command_id uuid REFERENCES wms_operations(id) ON DELETE RESTRICT,
  pin_proof_id bigint UNIQUE REFERENCES delivery_proofs(id) ON DELETE RESTRICT,
  FOREIGN KEY(wms_order_id,custody_id) REFERENCES wms_out_orders(id,custody_id),
  CHECK ((reviewed_by IS NULL AND reviewed_at IS NULL AND ship_command_id IS NULL AND pin_proof_id IS NULL)
      OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND ship_command_id IS NOT NULL AND pin_proof_id IS NOT NULL
          AND reviewed_by<>prepared_by AND reviewed_at>=prepared_at))
);

CREATE FUNCTION procurement_courier_reconciliation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j delivery_jobs%ROWTYPE; a inventory_allocations%ROWTYPE; d delivery_orders%ROWTYPE;
  ir inventory_receipts%ROWTYPE; po purchase_orders%ROWTYPE; package_state text; q record;
  proof record; shipped record; driver uuid; buyer_business integer;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Procurement reconciliation is immutable' USING ERRCODE='23514'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'Procurement reconciliation requires read committed' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND (OLD.reviewed_at IS NOT NULL OR
    (to_jsonb(NEW)-ARRAY['reviewed_by','reviewed_at','ship_command_id','pin_proof_id']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['reviewed_by','reviewed_at','ship_command_id','pin_proof_id'])) THEN
    RAISE EXCEPTION 'Procurement reconciliation mapping is immutable' USING ERRCODE='23514';
  END IF;
  -- Job first: same lock order as delivery admission/pickup. Lock the
  -- allocation and exact procurement/funding records before re-reading.
  SELECT jobs.* INTO j FROM delivery_jobs jobs JOIN delivery_source_bindings x ON x.delivery_job_id=jobs.id
   WHERE jobs.id=NEW.delivery_job_id AND x.source_type='procurement_delivery_order'
     AND x.leg='dispatch' AND x.source_id=NEW.delivery_order_id FOR UPDATE OF jobs;
  SELECT * INTO a FROM inventory_allocations WHERE id=NEW.allocation_id FOR UPDATE;
  SELECT * INTO d FROM delivery_orders WHERE id=NEW.delivery_order_id FOR UPDATE;
  SELECT * INTO ir FROM inventory_receipts WHERE id=a.inventory_receipt_id FOR UPDATE;
  SELECT * INTO po FROM purchase_orders WHERE id=ir.purchase_order_id FOR UPDATE;
  buyer_business:=po.buyer_business_id;
  driver:=coalesce(j.helper_user_id,j.internal_driver_user_id);
  IF j.id IS NULL OR a.id IS NULL OR d.id IS NULL OR ir.id IS NULL OR po.id IS NULL
    OR buyer_business IS NULL OR d.allocation_id IS DISTINCT FROM a.id
    OR j.customer_user_id IS DISTINCT FROM po.buyer_user_id OR a.buyer_user_id IS DISTINCT FROM po.buyer_user_id
    OR d.recipient_user_id IS DISTINCT FROM po.buyer_user_id OR a.buyer_business_id IS DISTINCT FROM buyer_business
    OR (d.recipient_business_id IS NOT NULL AND d.recipient_business_id IS DISTINCT FROM buyer_business)
    OR a.participant_id IS NOT NULL OR a.pooled_order_id IS NOT NULL OR ir.pooled_order_id IS NOT NULL OR po.pooled_order_id IS NOT NULL
    OR po.currency IS DISTINCT FROM 'USD' OR po.destination_country IS DISTINCT FROM 'US'
    OR po.status IS NULL OR po.status NOT IN ('warehoused','allocated') OR a.status IS DISTINCT FROM 'ready'
    OR a.release_method IS DISTINCT FROM 'ship_to_buyer' OR a.released_by IS NOT NULL OR a.released_at IS NOT NULL
    OR d.method IS DISTINCT FROM 'ship_to_buyer' OR d.status IS DISTINCT FROM 'pending'
    OR d.assigned_to IS NOT NULL OR d.carrier IS NOT NULL OR d.tracking_number IS NOT NULL OR d.delivered_at IS NOT NULL
    OR d.shipment_id IS DISTINCT FROM ir.shipment_id OR ir.status IS DISTINCT FROM 'reconciled'
    OR ir.received_by IS NULL OR ir.received_at IS NULL OR ir.reconciled_at IS NULL OR ir.reconciled_at<ir.received_at
    OR a.allocated_qty<=0 OR a.allocated_qty IS DISTINCT FROM po.qty_ordered
    OR ir.received_qty-ir.damaged_qty IS DISTINCT FROM a.allocated_qty OR ir.shortage_qty IS DISTINCT FROM 0
    OR j.proof_preference IS DISTINCT FROM 'pin' OR j.source_binding_required IS DISTINCT FROM TRUE OR (j.helper_user_id IS NOT NULL AND j.internal_driver_user_id IS NOT NULL)
    OR EXISTS(SELECT 1 FROM inventory_allocations other JOIN inventory_receipts r ON r.id=other.inventory_receipt_id
       WHERE r.purchase_order_id=po.id AND other.id<>a.id)
    OR EXISTS(SELECT 1 FROM delivery_orders other WHERE other.allocation_id=a.id AND other.id<>d.id AND other.status IS DISTINCT FROM 'cancelled')
    OR (ir.shipment_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM shipment_records sh WHERE sh.id=ir.shipment_id AND sh.purchase_order_id=po.id AND sh.pooled_order_id IS NULL))
    THEN RAISE EXCEPTION 'Procurement reconciliation scope unavailable' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF (NEW.purchase_order_id IS NOT NULL AND NEW.purchase_order_id IS DISTINCT FROM po.id)
       OR (NEW.receipt_reconciled_at IS NOT NULL AND NEW.receipt_reconciled_at IS DISTINCT FROM ir.reconciled_at)
    THEN RAISE EXCEPTION 'Procurement receipt mapping revision unavailable' USING ERRCODE='23514'; END IF;
    NEW.purchase_order_id:=po.id; NEW.receipt_reconciled_at:=ir.reconciled_at;
  ELSIF OLD.purchase_order_id IS DISTINCT FROM po.id OR OLD.receipt_reconciled_at IS DISTINCT FROM ir.reconciled_at THEN
    RAISE EXCEPTION 'Procurement receipt mapping revision changed' USING ERRCODE='23514';
  END IF;
  PERFORM id FROM businesses WHERE id=buyer_business AND user_id=po.buyer_user_id AND is_active AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Procurement reconciliation buyer scope unavailable' USING ERRCODE='23514'; END IF;
  PERFORM id FROM logistics_payment_attempts WHERE subject_type='purchase_order' AND purchase_order_id=po.id ORDER BY id FOR SHARE;
  SELECT bq.status,bq.deposit_cents,bq.final_cents,COALESCE(dp.net_paid_cents,0) deposit_paid,COALESCE(fp.net_paid_cents,0) final_paid INTO q
    FROM logistics_buyer_quotes bq
    LEFT JOIN logistics_verified_funding dp ON dp.subject_type=bq.subject_type AND dp.subject_id=po.id AND dp.installment='deposit'
    LEFT JOIN logistics_verified_funding fp ON fp.subject_type=bq.subject_type AND fp.subject_id=po.id AND fp.installment='final'
    WHERE bq.subject_type='purchase_order' AND bq.purchase_order_id=po.id AND bq.status IN ('active','accepted')
    ORDER BY bq.version DESC LIMIT 1;
  IF q.status IS DISTINCT FROM 'accepted' OR q.deposit_paid<q.deposit_cents OR q.final_paid<q.final_cents
    THEN RAISE EXCEPTION 'Procurement reconciliation requires verified funding' USING ERRCODE='23514'; END IF;

  -- Same custody lock as WMS command execution, plus the live client,
  -- warehouse, operator and tenant. Personal/house/mixed custody is not
  -- a supported mapping; there is no inferred SKU, quantity or address match.
  PERFORM c.id FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id AND cl.active
    JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
    JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
    JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='US'
    WHERE c.id=NEW.custody_id AND c.active AND c.warehouse_id=ir.warehouse_id
      AND cl.owner_kind='merchant' AND cl.business_id=buyer_business
    FOR UPDATE OF c FOR SHARE OF cl,t,op,w;
  IF NOT FOUND THEN RAISE EXCEPTION 'Procurement reconciliation WMS custody unavailable' USING ERRCODE='23514'; END IF;
  -- Supported case: one full receipt line, one order line, one exact
  -- reserved task, same SKU/lot/serial and actual reconciled receive event.
  PERFORM o.id FROM wms_out_orders o
    JOIN wms_out_lines l ON l.order_id=o.id AND l.custody_id=o.custody_id
    JOIN wms_pick_tasks t ON t.order_id=o.id AND t.order_line=l.id AND t.custody_id=o.custody_id
    JOIN wms_receipt_lines r ON r.id=t.receipt_line AND r.lpn_id=t.lpn_id AND r.custody_id=t.custody_id
    JOIN wms_operations receive ON receive.id=r.operation_id AND receive.custody_id=r.custody_id AND receive.kind='receive'
    JOIN wms_movements rm ON rm.id=receive.id AND rm.custody_id=r.custody_id AND rm.lpn_id=r.lpn_id AND rm.kind='receive'
    JOIN wms_movements reserve ON reserve.id=t.id AND reserve.custody_id=t.custody_id AND reserve.kind='reserve'
    WHERE o.id=NEW.wms_order_id AND o.custody_id=NEW.custody_id AND o.line_count=1
      AND r.id=NEW.receipt_line_id AND r.warehouse_id=ir.warehouse_id AND r.book_delta=a.allocated_qty
      AND l.units=a.allocated_qty AND l.sku_id=r.sku_id AND (l.lot IS NULL OR l.lot IS NOT DISTINCT FROM r.lot)
      AND l.serial IS NOT DISTINCT FROM r.serial AND reserve.reserve_delta=a.allocated_qty
      AND (SELECT count(*) FROM wms_out_lines ll WHERE ll.order_id=o.id)=1
      AND (SELECT count(*) FROM wms_pick_tasks tt WHERE tt.order_id=o.id)=1
      AND (SELECT count(*) FROM wms_receipt_lines rr WHERE rr.operation_id=r.operation_id)=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Procurement reconciliation exact WMS lines unavailable' USING ERRCODE='23514'; END IF;
  SELECT state INTO package_state FROM wms_out_status WHERE id=NEW.wms_order_id AND custody_id=NEW.custody_id;

  IF TG_OP='INSERT' THEN
    IF NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL OR NEW.ship_command_id IS NOT NULL OR NEW.pin_proof_id IS NOT NULL
      OR j.status IS NULL OR j.status NOT IN ('posted','assigned') OR j.picked_up_at IS NOT NULL OR j.proof_verified_at IS NOT NULL
      OR package_state IS DISTINCT FROM 'staged' OR NEW.prepared_by=po.buyer_user_id
      OR NEW.prepared_by IS NOT DISTINCT FROM driver
      OR NOT wms_lock_scope(NEW.prepared_by,'US',NEW.custody_id)
      OR NOT EXISTS(SELECT 1 FROM wms_dispatch_grants g JOIN users u ON u.id=g.user_id
        WHERE g.custody_id=NEW.custody_id AND g.user_id=NEW.prepared_by AND g.can_ship AND u.is_active
          AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) FOR SHARE OF g,u)
    THEN RAISE EXCEPTION 'Scoped staged procurement mapping required before pickup' USING ERRCODE='23514'; END IF;
    NEW.prepared_at:=clock_timestamp();
    RETURN NEW;
  END IF;

  -- A second active super-admin explicitly reviews the already-executed WMS
  -- movement and courier evidence. Neither the buyer, driver, proposer nor
  -- warehouse ship actor can make this independent disposition.
  IF NEW.reviewed_by IS NULL OR NEW.reviewed_by=OLD.prepared_by OR NEW.reviewed_by=po.buyer_user_id
    OR driver IS NULL OR NEW.reviewed_by=driver OR OLD.prepared_by=driver
    OR j.status IS DISTINCT FROM 'delivered' OR j.picked_up_at IS NULL OR j.proof_verified_at IS NULL OR j.delivered_at IS NULL
    OR j.proof_verified_by_user_id IS DISTINCT FROM driver OR j.delivered_at<j.picked_up_at
    OR package_state IS DISTINCT FROM 'shipped'
    OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.reviewed_by AND u.role='super_admin'
      AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) FOR SHARE)
    OR EXISTS(SELECT 1 FROM delivery_issues i WHERE i.delivery_job_id=j.id AND i.status<>'resolved')
    OR EXISTS(SELECT 1 FROM delivery_driver_disputes x WHERE x.delivery_job_id=j.id AND x.status<>'resolved')
    THEN RAISE EXCEPTION 'Independent procurement courier review unavailable' USING ERRCODE='23514'; END IF;
  SELECT op.id,op.actor_id,op.created_at INTO shipped
    FROM wms_out_steps s JOIN wms_operations op ON op.id=s.command_id AND op.custody_id=s.custody_id AND op.kind='out_ship'
    JOIN wms_pick_tasks t ON t.order_id=s.order_id AND t.custody_id=s.custody_id AND t.receipt_line=NEW.receipt_line_id
    JOIN wms_movements m ON m.command_id=op.id AND m.task_id=t.id AND m.custody_id=t.custody_id
       AND m.dispatch_line=t.receipt_line AND m.kind='ship' AND m.ship_units=a.allocated_qty
    WHERE s.order_id=NEW.wms_order_id AND s.custody_id=NEW.custody_id AND s.phase='shipped';
  IF shipped.id IS NULL OR shipped.created_at<OLD.prepared_at OR shipped.created_at>j.picked_up_at
    OR shipped.actor_id IN (po.buyer_user_id,driver,NEW.reviewed_by)
    THEN RAISE EXCEPTION 'Exact warehouse shipment must precede courier pickup' USING ERRCODE='23514'; END IF;
  SELECT p.id INTO proof FROM delivery_proofs p WHERE p.delivery_job_id=j.id AND p.proof_type='pin'
    AND p.verification_status='verified' AND p.verified_at=j.proof_verified_at AND p.verified_by_user_id=driver
    AND (SELECT count(*) FROM delivery_proofs k WHERE k.delivery_job_id=j.id AND k.proof_type='pin'
      AND k.verification_status='verified' AND k.verified_at=j.proof_verified_at AND k.verified_by_user_id=driver)=1 FOR SHARE OF p;
  IF proof.id IS NULL THEN RAISE EXCEPTION 'Exact verified courier PIN evidence unavailable' USING ERRCODE='23514'; END IF;
  NEW.reviewed_at:=clock_timestamp();
  NEW.ship_command_id:=shipped.id; NEW.pin_proof_id:=proof.id;
  RETURN NEW;
END $$;
CREATE TRIGGER procurement_courier_reconciliation_exact
 BEFORE INSERT OR UPDATE OR DELETE ON procurement_courier_reconciliations
 FOR EACH ROW EXECUTE FUNCTION procurement_courier_reconciliation_guard();

-- Keep the legacy exclusion for every other path. Only the exact already
-- executed, independently reconciled evidence permits the terminal mirror.
-- This is not a WMS release: the WMS ship event has already reduced stock.
CREATE OR REPLACE FUNCTION procurement_courier_allocation_fence() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF procurement_courier_allocation_held(OLD.id) AND (
 (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IS DISTINCT FROM 'disputed') OR
 NEW.inventory_receipt_id IS DISTINCT FROM OLD.inventory_receipt_id OR NEW.allocated_qty IS DISTINCT FROM OLD.allocated_qty OR
 NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id OR NEW.buyer_business_id IS DISTINCT FROM OLD.buyer_business_id OR
 NEW.pooled_order_id IS DISTINCT FROM OLD.pooled_order_id OR NEW.participant_id IS DISTINCT FROM OLD.participant_id OR
 NEW.release_method IS DISTINCT FROM OLD.release_method OR NEW.released_at IS DISTINCT FROM OLD.released_at OR NEW.released_by IS DISTINCT FROM OLD.released_by)
 THEN
   IF NOT (OLD.status='ready' AND NEW.status='delivered'
     AND (to_jsonb(NEW)-ARRAY['status','released_by','released_at','updated_at'])=
         (to_jsonb(OLD)-ARRAY['status','released_by','released_at','updated_at'])
     AND EXISTS(SELECT 1 FROM procurement_courier_reconciliations r JOIN wms_operations op ON op.id=r.ship_command_id
       WHERE r.allocation_id=OLD.id AND r.reviewed_at IS NOT NULL AND NEW.released_by=op.actor_id AND NEW.released_at=op.created_at))
   THEN RAISE EXCEPTION 'Procurement allocation requires linked courier reconciliation' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION procurement_courier_delivery_fence() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE aid INTEGER;
BEGIN
 aid=CASE WHEN TG_OP='DELETE' THEN OLD.allocation_id ELSE NEW.allocation_id END;
 IF TG_OP<>'INSERT' AND OLD.allocation_id IS NOT NULL THEN
  PERFORM 1 FROM inventory_allocations WHERE id=OLD.allocation_id FOR UPDATE;
  IF procurement_courier_allocation_held(OLD.allocation_id) THEN
   IF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status='delivered'
       AND (to_jsonb(NEW)-ARRAY['status','assigned_to','delivered_at','updated_at'])=
           (to_jsonb(OLD)-ARRAY['status','assigned_to','delivered_at','updated_at'])
       AND EXISTS(SELECT 1 FROM procurement_courier_reconciliations r JOIN delivery_jobs j ON j.id=r.delivery_job_id
         WHERE r.delivery_order_id=OLD.id AND r.allocation_id=OLD.allocation_id AND r.reviewed_at IS NOT NULL
           AND NEW.assigned_to=coalesce(j.helper_user_id,j.internal_driver_user_id) AND NEW.delivered_at=j.delivered_at)
   THEN RETURN NEW; END IF;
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

-- A single explicit independent review transaction mirrors the physical
-- release and recipient delivery once. Both rows and the immutable review
-- commit together or all roll back; no ledger or stock change is performed.
CREATE FUNCTION procurement_courier_reconciliation_project() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.reviewed_at IS NULL AND NEW.reviewed_at IS NOT NULL THEN
   UPDATE inventory_allocations a SET status='delivered',released_by=op.actor_id,released_at=op.created_at,updated_at=NOW()
     FROM wms_operations op WHERE a.id=NEW.allocation_id AND a.status='ready' AND op.id=NEW.ship_command_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Procurement allocation reconciliation changed' USING ERRCODE='23514'; END IF;
   UPDATE delivery_orders d SET status='delivered',assigned_to=coalesce(j.helper_user_id,j.internal_driver_user_id),delivered_at=j.delivered_at,updated_at=NOW()
     FROM delivery_jobs j WHERE d.id=NEW.delivery_order_id AND d.status='pending' AND j.id=NEW.delivery_job_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Procurement delivery reconciliation changed' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER procurement_courier_reconciliation_projection
 AFTER UPDATE ON procurement_courier_reconciliations FOR EACH ROW
 EXECUTE FUNCTION procurement_courier_reconciliation_project();

REVOKE ALL ON TABLE procurement_courier_reconciliations FROM PUBLIC;
-- A mapped job cannot enter physical pickup before its canonical WMS
-- release, even through an older image. Unmapped legacy jobs remain held for
-- manual reconciliation rather than being retroactively mapped.
CREATE FUNCTION procurement_courier_mapped_pickup_fence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status='picked_up' AND OLD.status IS DISTINCT FROM NEW.status
   AND EXISTS(SELECT 1 FROM procurement_courier_reconciliations r WHERE r.delivery_job_id=NEW.id)
   AND NOT EXISTS(SELECT 1 FROM procurement_courier_reconciliations r
     JOIN inventory_allocations a ON a.id=r.allocation_id
     JOIN inventory_receipts ir ON ir.id=a.inventory_receipt_id AND ir.purchase_order_id=r.purchase_order_id AND ir.reconciled_at=r.receipt_reconciled_at
     JOIN wms_out_steps s ON s.order_id=r.wms_order_id AND s.custody_id=r.custody_id AND s.phase='shipped'
     JOIN wms_operations op ON op.id=s.command_id AND op.custody_id=s.custody_id AND op.kind='out_ship'
     JOIN wms_pick_tasks t ON t.order_id=s.order_id AND t.custody_id=s.custody_id AND t.receipt_line=r.receipt_line_id
     JOIN wms_movements m ON m.command_id=op.id AND m.task_id=t.id AND m.dispatch_line=t.receipt_line
       AND m.custody_id=t.custody_id AND m.kind='ship' AND m.ship_units=a.allocated_qty
     WHERE r.delivery_job_id=NEW.id AND op.created_at>=r.prepared_at AND op.created_at<=NEW.picked_up_at
       AND r.prepared_by IS DISTINCT FROM coalesce(NEW.helper_user_id,NEW.internal_driver_user_id)
       AND op.actor_id<>NEW.customer_user_id AND op.actor_id IS DISTINCT FROM coalesce(NEW.helper_user_id,NEW.internal_driver_user_id))
 THEN RAISE EXCEPTION 'Mapped procurement requires exact warehouse shipment before courier pickup' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER procurement_courier_mapped_pickup BEFORE UPDATE OF status ON delivery_jobs
 FOR EACH ROW EXECUTE FUNCTION procurement_courier_mapped_pickup_fence();

REVOKE ALL ON FUNCTION procurement_courier_mapped_pickup_fence() FROM PUBLIC;
REVOKE ALL ON FUNCTION procurement_courier_reconciliation_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION procurement_courier_reconciliation_project() FROM PUBLIC;
