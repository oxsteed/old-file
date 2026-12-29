-- STAGED ONLY, no production migration or role grants. Lock adapters preserve
-- exact row locks while avoiding UPDATE rights over business/entitlement rows.
CREATE FUNCTION wms_lock_commerce_merchant(site uuid,actor uuid,region text,merchant integer,product uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT wms_lock_portal(site,actor,region) THEN RETURN false; END IF;
  PERFORM 1 FROM wms_commerce_grants WHERE custody_id=site AND user_id=actor AND can_bind FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM business_products p JOIN wms_custodies c ON c.id=site AND c.active
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.owner_kind='merchant'
       AND cl.business_id=p.business_id
    WHERE p.id=product AND p.business_id=merchant AND p.is_active AND p.deleted_at IS NULL
       AND p.marketplace_product_id IS NULL FOR UPDATE OF p;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_commerce_merchant(uuid,uuid,text,integer,uuid) FROM PUBLIC;

CREATE FUNCTION wms_lock_commerce_denom(site uuid,actor uuid,region text,merchant integer,product uuid)
RETURNS TABLE(currency_code text,exponent integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT wms_lock_commerce_merchant(site,actor,region,merchant,product) THEN RETURN; END IF;
  RETURN QUERY SELECT p.currency_code::text,m.exponent::integer
    FROM country_packs p JOIN currency_minor_units m ON m.currency_code=p.currency_code
    WHERE p.code=region AND p.status IN ('active','coming_soon') FOR SHARE OF p,m;
END $$;
REVOKE ALL ON FUNCTION wms_lock_commerce_denom(uuid,uuid,text,integer,uuid) FROM PUBLIC;

CREATE FUNCTION wms_lock_commerce_hold(site uuid,actor uuid,region text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT wms_lock_scope(actor,region,site) THEN RETURN false; END IF;
  PERFORM 1 FROM wms_commerce_hold_grants h JOIN wms_dispatch_grants g USING(custody_id,user_id)
    WHERE h.custody_id=site AND h.user_id=actor AND h.can_prepare AND g.can_plan FOR SHARE OF h,g;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_commerce_hold(uuid,uuid,text) FROM PUBLIC;
