-- STAGED ONLY: no migration, registry promotion, runtime enablement or data.
-- W03 bounded one physical pallet, one SKU/lot/expiry/base-UOM with two
-- independently labeled cartons. Apply only in a disposable native fixture.
BEGIN;
CREATE TABLE public.hub_ops_mixed_receipts (
 id uuid PRIMARY KEY,
 custody_id uuid NOT NULL REFERENCES public.hub_ops_sites(custody_id),
 actor_id uuid NOT NULL REFERENCES public.users(id),
 pallet_id uuid NOT NULL,
 appointment_id uuid NOT NULL REFERENCES public.dock_arrivals(appointment_id),
 asn_id uuid NOT NULL UNIQUE,
 pallet_code public.wms_code NOT NULL UNIQUE,
 good_lpn_id uuid NOT NULL UNIQUE,
 damaged_lpn_id uuid NOT NULL UNIQUE,
 sku_id uuid NOT NULL,
 uom public.wms_code NOT NULL, lot public.wms_code, expires_on date,
 received bigint NOT NULL CHECK(received>0),
 good_units bigint NOT NULL CHECK(good_units>0),
 damaged_units bigint NOT NULL CHECK(damaged_units>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(good_lpn_id<>damaged_lpn_id AND received::numeric=good_units::numeric+damaged_units),
 FOREIGN KEY(pallet_id,custody_id) REFERENCES public.wms_capacity_reservations(id,custody_id),
 FOREIGN KEY(asn_id,custody_id) REFERENCES public.wms_asns(id,custody_id),
 FOREIGN KEY(good_lpn_id,custody_id) REFERENCES public.wms_lpns(id,custody_id),
 FOREIGN KEY(damaged_lpn_id,custody_id) REFERENCES public.wms_lpns(id,custody_id),
 FOREIGN KEY(sku_id,custody_id) REFERENCES public.wms_skus(id,custody_id)
);
REVOKE ALL ON public.hub_ops_mixed_receipts FROM PUBLIC;

CREATE FUNCTION public.hub_mixed_receipt_child(parent uuid,label text) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp
AS $$ SELECT substr(encode(sha256(convert_to(parent::text||':'||label,'UTF8')),'hex'),1,32)::uuid $$;
REVOKE ALL ON FUNCTION public.hub_mixed_receipt_child(uuid,text) FROM PUBLIC;

-- Current exact funded and occupied pallet, never a workstation or a
-- metered rate that would double-count the two child carton LPNs.
CREATE FUNCTION public.hub_mixed_funded_pallet(site uuid,pallet uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.wms_capacity_reservations r
 JOIN public.wms_merchant_scopes s ON s.id=r.custody_id AND s.owner_id=r.actor_id
   AND s.tenant_id=r.tenant_id AND s.client_id=r.client_id AND s.warehouse_id=r.warehouse_id
 JOIN public.hub_ops_rental_funding f ON f.reservation_id=r.id AND f.custody_id=r.custody_id
   AND f.payer_user_id=r.actor_id AND f.amount_minor=r.price_minor AND f.currency_code=r.currency AND f.state='paid'
 JOIN public.wms_rate_drafts d ON d.id=r.rate_draft_id
 WHERE r.id=pallet AND r.custody_id=site AND s.country='HT'
   AND r.currency='HTG' AND r.resource_kind='pallet' AND r.status='occupied'
   AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at
   AND d.on_hand_lpn_day=0 AND d.receive_lpn=0 AND d.putaway_lpn=0
   AND d.pick_unit=0 AND d.pack_order=0 AND d.ship_order=0 FOR UPDATE OF r;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.hub_mixed_funded_pallet(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION public.hub_mixed_receipt_validate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE capacity integer; used integer; child_count integer;
BEGIN
 IF NOT public.hub_ops_lock_site(NEW.custody_id,NEW.actor_id,'operator')
 OR NOT public.hub_ops_receiving_at_dock(NEW.custody_id,NEW.actor_id,NEW.appointment_id)
 OR NOT public.hub_mixed_funded_pallet(NEW.custody_id,NEW.pallet_id) THEN
   RAISE EXCEPTION 'Mixed receipt authority unavailable' USING ERRCODE='23514';
 END IF;
 -- Cross-custody parent/LPN namespace shares a transaction lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('hub-mixed-parent:'||NEW.pallet_code::text,0));
 -- Exact appointment/ASN carrier scope and active placement.
 IF NOT EXISTS(SELECT 1 FROM public.dock_arrivals a JOIN public.dock_active d
    ON d.appointment_id=a.appointment_id AND d.event_id=a.placement_id AND d.warehouse_id=a.warehouse_id
   JOIN public.wms_inbound_windows w ON w.id=d.window_id AND w.custody_id=a.custody_id
   JOIN public.dock_invitations i ON i.window_id=w.id AND i.grant_id=a.carrier_id AND i.active
   JOIN public.dock_scopes c ON c.id=i.grant_id AND c.mode='carrier' AND c.custody_id=a.custody_id AND c.warehouse_id=a.warehouse_id
   WHERE a.custody_id=NEW.custody_id AND a.appointment_id=NEW.appointment_id AND w.asn_id=NEW.asn_id)
 OR EXISTS(SELECT 1 FROM public.wms_reconciliations q WHERE q.custody_id=NEW.custody_id AND q.asn_id=NEW.asn_id)
 OR EXISTS(SELECT 1 FROM public.wms_lpns p WHERE p.custody_id=NEW.custody_id AND p.asn_id=NEW.asn_id AND p.id NOT IN(NEW.good_lpn_id,NEW.damaged_lpn_id))
 OR EXISTS(SELECT 1 FROM public.wms_lpns p WHERE p.code=NEW.pallet_code)
 OR EXISTS(SELECT 1 FROM public.hub_ops_mixed_receipts g WHERE NEW.good_lpn_id IN(g.good_lpn_id,g.damaged_lpn_id) OR NEW.damaged_lpn_id IN(g.good_lpn_id,g.damaged_lpn_id))
 THEN RAISE EXCEPTION 'Mixed receipt scope unavailable' USING ERRCODE='23514'; END IF;
 SELECT units INTO STRICT capacity FROM public.wms_capacity_reservations WHERE id=NEW.pallet_id AND custody_id=NEW.custody_id;
 SELECT count(DISTINCT CASE WHEN g.id IS NULL THEN 'l:'||h.lpn_id::text ELSE 'g:'||g.id::text END) INTO used
 FROM public.hub_ops_intakes h JOIN public.wms_line_balances l ON l.lpn_id=h.lpn_id AND l.custody_id=h.custody_id
 LEFT JOIN public.hub_ops_mixed_receipts g ON g.custody_id=h.custody_id AND (g.good_lpn_id=h.lpn_id OR g.damaged_lpn_id=h.lpn_id)
 WHERE h.pallet_id=NEW.pallet_id AND h.custody_id=NEW.custody_id AND h.lpn_id NOT IN(NEW.good_lpn_id,NEW.damaged_lpn_id) AND l.on_hand>0;
 IF used>=capacity THEN RAISE EXCEPTION 'No funded pallet capacity' USING ERRCODE='23514'; END IF;
 -- One known SKU/lot/expiry and base unit only, with exact pending ASN
 -- amount. No excess, additional or fabricated stock.
 IF (SELECT count(*) FROM public.wms_asn_status a WHERE a.custody_id=NEW.custody_id AND a.asn_id=NEW.asn_id)<>1
 OR NOT EXISTS(SELECT 1 FROM public.wms_asn_status a WHERE a.custody_id=NEW.custody_id AND a.asn_id=NEW.asn_id
   AND a.sku_id=NEW.sku_id AND a.lot IS NOT DISTINCT FROM NEW.lot AND a.expires_on IS NOT DISTINCT FROM NEW.expires_on
   AND a.received=NEW.received AND a.received<=a.expected)
 OR NOT EXISTS(SELECT 1 FROM public.wms_custody_items i WHERE i.custody_id=NEW.custody_id AND i.id=NEW.sku_id
    AND NOT i.track_serial AND i.base_uom=NEW.uom)
 THEN RAISE EXCEPTION 'Mixed receipt quantities unavailable' USING ERRCODE='23514'; END IF;
 SELECT count(*) INTO child_count FROM public.wms_lpns l
 JOIN public.hub_ops_intakes h ON h.lpn_id=l.id AND h.custody_id=l.custody_id
 JOIN public.wms_operations o ON o.id=l.receipt_id AND o.custody_id=l.custody_id AND o.kind='receive'
 JOIN public.wms_receipt_lines r ON r.lpn_id=l.id AND r.operation_id=l.receipt_id AND r.custody_id=l.custody_id
 JOIN public.wms_lpn_positions p ON p.lpn_id=l.id AND p.custody_id=l.custody_id AND p.position_event=l.receipt_id
 JOIN public.wms_bins b ON b.id=p.bin_id AND b.custody_id=l.custody_id AND b.bucket='receiving'
 WHERE l.custody_id=NEW.custody_id AND l.asn_id=NEW.asn_id AND l.container='carton'
   AND h.pallet_id=NEW.pallet_id AND h.appointment_id=NEW.appointment_id
   AND o.actor_id=NEW.actor_id AND r.sku_id=NEW.sku_id AND r.uom=NEW.uom AND r.serial IS NULL
   AND r.lot IS NOT DISTINCT FROM NEW.lot AND r.expires_on IS NOT DISTINCT FROM NEW.expires_on
   AND ((l.id=NEW.good_lpn_id AND r.book_delta=NEW.good_units AND o.request_id=public.hub_mixed_receipt_child(NEW.id,'good'))
     OR (l.id=NEW.damaged_lpn_id AND r.book_delta=NEW.damaged_units AND o.request_id=public.hub_mixed_receipt_child(NEW.id,'damaged')));
 IF child_count<>2 OR (SELECT count(*) FROM public.wms_receipt_lines r WHERE r.custody_id=NEW.custody_id AND r.lpn_id IN(NEW.good_lpn_id,NEW.damaged_lpn_id))<>2
 THEN RAISE EXCEPTION 'Mixed receipt children unavailable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.hub_mixed_receipt_validate() FROM PUBLIC;
CREATE TRIGGER hub_mixed_receipt_binding BEFORE INSERT ON public.hub_ops_mixed_receipts FOR EACH ROW EXECUTE FUNCTION public.hub_mixed_receipt_validate();

-- Actual commit cannot leave a mixed group with unquarantined damaged
-- goods, missing explicit inspection, or a partially posted child.
CREATE FUNCTION public.hub_mixed_receipt_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.hub_ops_commands c WHERE c.request_id=NEW.id AND c.custody_id=NEW.custody_id
   AND c.actor_id=NEW.actor_id AND c.kind='receive' AND c.reference_id=NEW.id AND c.outcome='received')
 OR NOT EXISTS(SELECT 1 FROM public.wms_lpn_positions p JOIN public.wms_movements m ON m.id=p.position_event
   JOIN public.wms_operations o ON o.id=m.id AND o.custody_id=m.custody_id
   JOIN public.wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id
   WHERE p.custody_id=NEW.custody_id AND p.lpn_id=NEW.good_lpn_id AND b.bucket='receiving' AND m.kind='inspect'
     AND o.actor_id=NEW.actor_id AND o.request_id=public.hub_mixed_receipt_child(NEW.id,'inspect'))
 OR NOT EXISTS(SELECT 1 FROM public.wms_lpn_positions p JOIN public.wms_movements m ON m.id=p.position_event
   JOIN public.wms_operations o ON o.id=m.id AND o.custody_id=m.custody_id
   JOIN public.wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id
   WHERE p.custody_id=NEW.custody_id AND p.lpn_id=NEW.damaged_lpn_id AND b.bucket='quarantine' AND m.kind='putaway' AND m.reason='damaged'
     AND o.actor_id=NEW.actor_id AND o.request_id=public.hub_mixed_receipt_child(NEW.id,'quarantine'))
 OR (SELECT count(*) FROM public.wms_line_balances l WHERE l.custody_id=NEW.custody_id AND l.lpn_id IN(NEW.good_lpn_id,NEW.damaged_lpn_id)
     AND l.available=0 AND ((l.lpn_id=NEW.good_lpn_id AND l.on_hand=NEW.good_units) OR (l.lpn_id=NEW.damaged_lpn_id AND l.on_hand=NEW.damaged_units)))<>2
 THEN RAISE EXCEPTION 'Incomplete mixed receipt' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.hub_mixed_receipt_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER hub_mixed_receipt_complete_guard AFTER INSERT ON public.hub_ops_mixed_receipts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.hub_mixed_receipt_complete();

-- The damaged carton is held, not sellable and not write-off/repack eligible
-- through any generic movement path. Future distinct disposition authority
-- must be reviewed before allowing disposal, rework or physical release.
-- The good carton can be put into stock only from an inspected receiving
-- position, independent exact/short ASN reconciliation and current funded
-- pallet, even if the generic WMS route attempts to bypass Hub.
CREATE FUNCTION public.hub_mixed_receipt_movement_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE g public.hub_ops_mixed_receipts%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public.hub_ops_mixed_receipts
 WHERE custody_id=NEW.custody_id AND (good_lpn_id=NEW.lpn_id OR damaged_lpn_id=NEW.lpn_id);
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NEW.lpn_id=g.damaged_lpn_id THEN
   IF NEW.kind<>'putaway' OR NEW.reason<>'damaged'
   OR NOT EXISTS(SELECT 1 FROM public.wms_lpn_positions p JOIN public.wms_lpns l ON l.id=p.lpn_id AND l.custody_id=p.custody_id
     WHERE p.lpn_id=NEW.lpn_id AND p.custody_id=NEW.custody_id AND p.position_event=l.receipt_id)
   OR NOT EXISTS(SELECT 1 FROM public.wms_bins b WHERE b.id=NEW.destination_bin AND b.custody_id=NEW.custody_id AND b.bucket='quarantine')
   OR NOT EXISTS(SELECT 1 FROM public.wms_operations o WHERE o.id=NEW.id AND o.custody_id=NEW.custody_id
     AND o.actor_id=g.actor_id AND o.request_id=public.hub_mixed_receipt_child(g.id,'quarantine'))
   THEN RAISE EXCEPTION 'Damaged mixed carton held' USING ERRCODE='23514'; END IF;
 ELSIF NEW.kind='putaway' AND EXISTS(SELECT 1 FROM public.wms_bins b WHERE b.id=NEW.destination_bin AND b.custody_id=NEW.custody_id AND b.bucket='stock') THEN
   IF NOT EXISTS(SELECT 1 FROM public.wms_lpn_positions p JOIN public.wms_movements m ON m.id=p.position_event
     WHERE p.lpn_id=NEW.lpn_id AND p.custody_id=NEW.custody_id AND m.kind='inspect')
   OR NOT EXISTS(SELECT 1 FROM public.wms_reconciliations q JOIN public.wms_operations o ON o.id=q.id AND o.custody_id=q.custody_id
     WHERE q.asn_id=g.asn_id AND q.custody_id=g.custody_id AND q.outcome IN('short','exact')
       AND (q.outcome='exact' OR o.actor_id<>g.actor_id))
   OR EXISTS(SELECT 1 FROM public.wms_asn_status a WHERE a.asn_id=g.asn_id AND a.custody_id=g.custody_id AND a.received>a.expected)
   OR NOT public.hub_mixed_funded_pallet(g.custody_id,g.pallet_id)
   THEN RAISE EXCEPTION 'Mixed good carton requires inspection and funded reconciliation' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.hub_mixed_receipt_movement_guard() FROM PUBLIC;
CREATE TRIGGER hub_mixed_receipt_movement_guard BEFORE INSERT ON public.wms_movements FOR EACH ROW EXECUTE FUNCTION public.hub_mixed_receipt_movement_guard();

CREATE FUNCTION public.hub_mixed_parent_identity_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('hub-mixed-parent:'||NEW.code::text,0));
 IF EXISTS(SELECT 1 FROM public.hub_ops_mixed_receipts g WHERE g.pallet_code=NEW.code) THEN
   RAISE EXCEPTION 'Mixed pallet identifier reserved' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.hub_mixed_parent_identity_guard() FROM PUBLIC;
CREATE TRIGGER hub_mixed_parent_identity_guard BEFORE INSERT ON public.wms_lpns FOR EACH ROW EXECUTE FUNCTION public.hub_mixed_parent_identity_guard();
CREATE TRIGGER hub_mixed_receipts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.hub_ops_mixed_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();

-- Dedicated inaccessible owner. The fixed routines can lock only the
-- reservation status column and read the exact operational projections.
-- No application membership, LOGIN, superuser, BYPASSRLS, broad update or
-- callable trigger entry. Staged owner provisioning requires separate review.
CREATE ROLE oxsteed_hub_mixed_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE,CREATE ON SCHEMA public TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,tenant_id,client_id,warehouse_id,actor_id,rate_draft_id,units,price_minor,currency,resource_kind,status,starts_at,ends_at),UPDATE(status) ON public.wms_capacity_reservations TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,owner_id,tenant_id,client_id,warehouse_id,country) ON public.wms_merchant_scopes TO oxsteed_hub_mixed_owner;
GRANT SELECT(reservation_id,custody_id,payer_user_id,amount_minor,currency_code,state) ON public.hub_ops_rental_funding TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,on_hand_lpn_day,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order) ON public.wms_rate_drafts TO oxsteed_hub_mixed_owner;
GRANT SELECT(appointment_id,placement_id,warehouse_id,custody_id,carrier_id) ON public.dock_arrivals TO oxsteed_hub_mixed_owner;
GRANT SELECT(appointment_id,event_id,warehouse_id,window_id) ON public.dock_active TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,asn_id) ON public.wms_inbound_windows TO oxsteed_hub_mixed_owner;
GRANT SELECT(window_id,grant_id,active) ON public.dock_invitations TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,mode,custody_id,warehouse_id) ON public.dock_scopes TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,asn_id,outcome) ON public.wms_reconciliations TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,asn_id,code,container,receipt_id) ON public.wms_lpns TO oxsteed_hub_mixed_owner;
GRANT SELECT(custody_id,lpn_id,pallet_id,appointment_id) ON public.hub_ops_intakes TO oxsteed_hub_mixed_owner;
GRANT SELECT(custody_id,lpn_id,on_hand,available) ON public.wms_line_balances TO oxsteed_hub_mixed_owner;
GRANT SELECT(custody_id,asn_id,sku_id,lot,expires_on,received,expected) ON public.wms_asn_status TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,track_serial,base_uom) ON public.wms_custody_items TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,kind,actor_id,request_id) ON public.wms_operations TO oxsteed_hub_mixed_owner;
GRANT SELECT(custody_id,lpn_id,operation_id,sku_id,uom,serial,lot,expires_on,book_delta) ON public.wms_receipt_lines TO oxsteed_hub_mixed_owner;
GRANT SELECT(custody_id,lpn_id,position_event,bin_id) ON public.wms_lpn_positions TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,bucket) ON public.wms_bins TO oxsteed_hub_mixed_owner;
GRANT SELECT(id,custody_id,kind,reason) ON public.wms_movements TO oxsteed_hub_mixed_owner;
GRANT SELECT(request_id,custody_id,actor_id,kind,reference_id,outcome) ON public.hub_ops_commands TO oxsteed_hub_mixed_owner;
GRANT EXECUTE ON FUNCTION public.hub_ops_lock_site(uuid,uuid,text),public.hub_ops_receiving_at_dock(uuid,uuid,uuid) TO oxsteed_hub_mixed_owner;
ALTER TABLE public.hub_ops_mixed_receipts OWNER TO oxsteed_hub_mixed_owner;
ALTER FUNCTION public.hub_mixed_receipt_child(uuid,text) OWNER TO oxsteed_hub_mixed_owner;
ALTER FUNCTION public.hub_mixed_funded_pallet(uuid,uuid) OWNER TO oxsteed_hub_mixed_owner;
ALTER FUNCTION public.hub_mixed_receipt_validate() OWNER TO oxsteed_hub_mixed_owner;
ALTER FUNCTION public.hub_mixed_receipt_complete() OWNER TO oxsteed_hub_mixed_owner;
ALTER FUNCTION public.hub_mixed_receipt_movement_guard() OWNER TO oxsteed_hub_mixed_owner;
ALTER FUNCTION public.hub_mixed_parent_identity_guard() OWNER TO oxsteed_hub_mixed_owner;
REVOKE CREATE ON SCHEMA public FROM oxsteed_hub_mixed_owner;
COMMIT;
