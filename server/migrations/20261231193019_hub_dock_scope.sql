-- Operational Dock role only: existing trial and other reviewed callers remain unchanged.
CREATE OR REPLACE FUNCTION dock_scope_for(actor uuid,region text,side text,access_id uuid) RETURNS dock_scopes
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
DECLARE s dock_scopes%ROWTYPE;
BEGIN
  SELECT * INTO s FROM dock_scopes WHERE id=access_id AND user_id=actor AND mode=side AND country=region;
  IF NOT FOUND OR (session_user IN ('oxsteed_hub_dock_schedule','oxsteed_hub_dock_ops_read','oxsteed_hub_dock_ops_write','oxsteed_hub_dock_yard_read','oxsteed_hub_dock_yard_write') AND NOT EXISTS(SELECT 1 FROM hub_ops_sites h WHERE h.custody_id=s.custody_id AND h.enabled)) THEN RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied'; END IF;
  RETURN s;
END $$;

CREATE OR REPLACE FUNCTION dock_lock(actor uuid,region text,side text,access_id uuid) RETURNS dock_scopes
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
DECLARE s dock_scopes%ROWTYPE;
BEGIN
  s:=dock_scope_for(actor,region,side,access_id);
  -- Stable warehouse lock, covering every custody and every door including initial setup.
  PERFORM pg_advisory_xact_lock(840761,s.warehouse_id);
  PERFORM 1 FROM wms_custodies c JOIN wms_tenants t ON t.id=c.tenant_id
    JOIN wms_clients cl ON cl.id=c.client_id JOIN warehouses w ON w.id=c.warehouse_id
    JOIN businesses b ON b.id=t.operator_business_id WHERE c.id=s.custody_id
    FOR UPDATE OF c FOR SHARE OF t,cl,w,b;
  PERFORM 1 FROM businesses b JOIN wms_clients cl ON cl.business_id=b.id
    JOIN wms_custodies c ON c.client_id=cl.id WHERE c.id=s.custody_id FOR SHARE OF b;
  PERFORM 1 FROM dock_grants g JOIN users u ON u.id=g.user_id WHERE g.id=access_id FOR SHARE OF g,u;
  IF side='operator' THEN
    PERFORM 1 FROM wms_assignments WHERE user_id=actor AND custody_id=s.custody_id FOR SHARE;
  ELSE
    PERFORM 1 FROM businesses WHERE id=s.carrier_business_id FOR SHARE;
  END IF;
  IF session_user IN ('oxsteed_hub_dock_schedule','oxsteed_hub_dock_ops_read','oxsteed_hub_dock_ops_write','oxsteed_hub_dock_yard_read','oxsteed_hub_dock_yard_write') THEN
    PERFORM 1 FROM hub_ops_sites h WHERE h.custody_id=s.custody_id AND h.enabled FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied'; END IF;
  END IF;
  RETURN dock_scope_for(actor,region,side,access_id);
END $$;

CREATE OR REPLACE FUNCTION dock_list(actor uuid,region text,side text)
RETURNS TABLE(id uuid,warehouse text,zone text,setup boolean,operator_name text,client_name text,carrier_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
  SELECT s.id,s.warehouse::text,s.zone,s.setup,s.operator_name::text,s.client_name::text,s.carrier_name::text
  FROM dock_scopes s WHERE s.user_id=actor AND s.country=region AND s.mode=side AND (session_user NOT IN ('oxsteed_hub_dock_schedule','oxsteed_hub_dock_ops_read','oxsteed_hub_dock_ops_write','oxsteed_hub_dock_yard_read','oxsteed_hub_dock_yard_write') OR EXISTS(SELECT 1 FROM hub_ops_sites h WHERE h.custody_id=s.custody_id AND h.enabled)) ORDER BY s.warehouse,s.id
$$;

REVOKE ALL ON FUNCTION dock_scope_for(uuid,text,text,uuid),dock_lock(uuid,text,text,uuid),dock_list(uuid,text,text) FROM PUBLIC;
-- This legacy invoker helper is used by the warehouse-floor operator only.
-- Remove the accidental PUBLIC routine exposure before granting independent
-- routine-only Dock credentials; preserve the already-provisioned operator.
REVOKE EXECUTE ON FUNCTION wms_destinations(uuid,uuid,text,boolean) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='oxsteed_wms_operator') THEN
   GRANT EXECUTE ON FUNCTION wms_destinations(uuid,uuid,text,boolean) TO oxsteed_wms_operator;
 END IF;
END $$;
