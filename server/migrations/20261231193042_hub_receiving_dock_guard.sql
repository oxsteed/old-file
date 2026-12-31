-- Physical receiving must not bypass an active yard claim or a started dock
-- workflow. A site that records only gate arrivals remains supported.
-- Same custody row lock as the canonical dock and WMS commands serializes
-- state changes through the existing event ledgers; no raw table grants.
CREATE FUNCTION hub_ops_receiving_at_dock(site uuid,actor uuid,appointment uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE arrival uuid; leaf dock_operational_events%ROWTYPE;
BEGIN
 IF NOT hub_ops_lock_site(site,actor,'operator') THEN RETURN false; END IF;
 SELECT a.id INTO arrival FROM dock_arrivals a JOIN dock_active p
   ON p.appointment_id=a.appointment_id AND p.event_id=a.placement_id
   WHERE a.custody_id=site AND a.appointment_id=appointment;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM dock_yard_claims y WHERE y.arrival_id=arrival) THEN RETURN false; END IF;
 leaf:=dock_ops_leaf(arrival);
 RETURN leaf.id IS NULL OR leaf.stage='in_progress';
END $$;
REVOKE ALL ON FUNCTION hub_ops_receiving_at_dock(uuid,uuid,uuid) FROM PUBLIC;
