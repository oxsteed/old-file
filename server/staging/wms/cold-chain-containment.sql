CREATE OR REPLACE VIEW wms_line_balances AS
  SELECT l.custody_id,l.lpn_id,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    p.bin_id,p.position_event,b.bucket,q.on_hand,r.reserved,
    CASE WHEN b.bucket='stock' AND (policy.cold_chain IS FALSE AND policy.min_c IS NULL AND policy.max_c IS NULL)
      AND (l.expires_on IS NULL OR l.expires_on>(current_timestamp AT TIME ZONE 'UTC')::date)
      AND NOT EXISTS (SELECT 1 FROM wms_count_status c WHERE c.lpn_id=l.lpn_id
        AND c.custody_id=l.custody_id AND c.status IN ('counting','variance'))
      THEN q.on_hand-r.reserved ELSE 0 END AS available,
    r.picked,(q.on_hand-r.picked) AS at_bin
    FROM wms_receipt_lines l JOIN wms_lpn_positions p USING(custody_id,lpn_id)
    JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=l.custody_id
    JOIN warehouses w ON w.id=b.warehouse_id
    JOIN wms_lpns container ON container.id=l.lpn_id
    JOIN wms_policies policy ON policy.custody_id=l.custody_id AND policy.version=container.policy_version
    CROSS JOIN LATERAL (SELECT coalesce(sum(m.reserve_delta),0) AS reserved,
      coalesce(sum(m.reserve_delta) FILTER(WHERE EXISTS (SELECT 1 FROM wms_movements k
        WHERE k.task_id=m.task_id AND k.kind='pick')),0) AS picked
      FROM wms_movements m WHERE m.line_id=l.id) r
    CROSS JOIN LATERAL (SELECT (l.book_delta
      +coalesce((SELECT sum(m.adjustment_delta) FROM wms_movements m WHERE m.adjustment_line=l.id),0)
      -coalesce((SELECT sum(m.ship_units) FROM wms_movements m WHERE m.dispatch_line=l.id AND m.kind='ship'),0)
      -coalesce((SELECT sum(m.assembly_units) FROM wms_movements m WHERE m.assembly_line_id=l.id AND m.kind='assembly_issue'),0)
      -coalesce((SELECT sum(d.units) FROM hub_quality_disposition_lines d JOIN wms_movements m ON m.id=d.operation_id AND m.kind='assembly_qa_dispose' WHERE d.line_id=l.id),0))::bigint AS on_hand) q;

-- STAGED only. The source does not possess an authenticated sensor history,
-- calibration contract, product-specific excursion limits or insulation
-- handoff evidence. Keep such stock in custody but never represent it as
-- available. Do not subtract stock, dispose or alter physical history.
-- Existing WMS trigger order/roles and canonical custody locks remain.
CREATE FUNCTION public.wms_cold_containment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 chilled boolean;
 target text;
BEGIN
 -- Existing movement guards serialize this custody. This guard executes
 -- after their canonical lock; it must never introduce another lock order.
 SELECT (p.cold_chain IS NOT FALSE OR p.min_c IS NOT NULL OR p.max_c IS NOT NULL)
 INTO STRICT chilled FROM public.wms_lpns l JOIN public.wms_policies p
   ON p.custody_id=l.custody_id AND p.version=l.policy_version
 WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id;
 IF NOT chilled THEN RETURN NEW; END IF;
 -- Existing receipt/inspection controls still apply to physically receiving
 -- and quarantine actions. Reservation cancellation does not release stock.
 IF NEW.kind IN ('unreserve','hold','receive') THEN RETURN NEW; END IF;
 IF NEW.kind='putaway' THEN
  SELECT b.bucket INTO STRICT target FROM public.wms_bins b
   WHERE b.custody_id=NEW.custody_id AND b.id=NEW.destination_bin;
  IF target='quarantine' THEN RETURN NEW; END IF;
 END IF;
 -- Existing inventory count/adjustment semantics remain intact for audited
 -- nonpositive corrections only. A negative correction is not disposal.
 IF NEW.kind='adjust' AND NEW.adjustment_delta<=0 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'cold custody continuity unverified' USING ERRCODE='23514',CONSTRAINT='wms_temperature';
END $$;
REVOKE ALL ON FUNCTION public.wms_cold_containment_guard() FROM PUBLIC;
-- Late alphabetic trigger after canonical custody and floor/outbound locks.
CREATE TRIGGER zzz_wms_cold_containment BEFORE INSERT ON public.wms_movements
 FOR EACH ROW EXECUTE FUNCTION public.wms_cold_containment_guard();
CREATE OR REPLACE VIEW wms_out_stock AS
  SELECT b.*,received.seq AS received_seq,pol.min_c,pol.max_c,pol.cold_chain,loc.fast_pick,loc.zone_id
  FROM wms_line_balances b JOIN wms_lpns l ON l.id=b.lpn_id
  JOIN wms_movements received ON received.id=l.receipt_id
  JOIN wms_policies pol ON pol.custody_id=l.custody_id AND pol.version=l.policy_version
  JOIN wms_bins loc ON loc.id=b.bin_id JOIN warehouses w ON w.id=loc.warehouse_id
  WHERE b.bucket='stock' AND w.is_active
    AND (pol.cold_chain IS FALSE AND pol.min_c IS NULL AND pol.max_c IS NULL)
    AND (pol.min_c IS NULL OR (loc.min_c<=pol.min_c AND loc.max_c>=pol.max_c))
    AND (pol.stock_zone IS NULL OR loc.zone_id=pol.stock_zone)
    AND (NOT pol.require_lot OR b.lot IS NOT NULL)
    AND (pol.minimum_days IS NULL OR b.expires_on IS NOT NULL)
    AND (b.expires_on IS NULL OR b.expires_on>=(current_timestamp AT TIME ZONE 'UTC')::date+greatest(pol.minimum_days,1))
    AND NOT EXISTS (SELECT 1 FROM wms_count_status c WHERE c.custody_id=b.custody_id
      AND c.lpn_id=b.lpn_id AND c.status IN ('counting','variance'));
