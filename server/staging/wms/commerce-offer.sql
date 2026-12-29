-- STAGED ONLY, not a marketplace listing or payment authorization.
-- Immutable merchant offer terms, priced natively in the registered country
-- currency. Availability is derived from current eligible QA-released stock.
CREATE TABLE wms_commerce_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_product_id uuid NOT NULL REFERENCES wms_commerce_bindings(business_product_id),
  revision integer NOT NULL CHECK(revision>0),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  currency char(3) NOT NULL REFERENCES currency_minor_units(currency_code),
  decimals smallint NOT NULL CHECK(decimals BETWEEN 0 AND 3),
  unit_minor bigint NOT NULL CHECK(unit_minor>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(business_product_id,revision), UNIQUE(business_product_id,request_id)
);
CREATE VIEW wms_commerce_qa_stock AS
  SELECT b.business_product_id, b.custody_id, b.sku_id, s.line_id, s.lpn_id, s.bin_id,
    s.dispatch_policy,s.available,s.received_seq,s.expires_on,s.lot,s.serial
  FROM wms_commerce_bindings b
  JOIN wms_dispatch_candidates s ON s.custody_id=b.custody_id AND s.sku_id=b.sku_id
  JOIN wms_assembly_outputs o ON o.lpn_id=s.lpn_id AND o.custody_id=s.custody_id
  JOIN wms_assembly_quality_releases q ON q.plan_id=o.plan_id
  WHERE s.dispatch_policy=(SELECT max(version) FROM wms_policies WHERE custody_id=b.custody_id)
    AND s.available>0;

CREATE FUNCTION wms_guard_commerce_offer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE b wms_commerce_bindings%ROWTYPE; current_revision integer; pack_currency char(3); exponent smallint;
BEGIN
  SELECT * INTO STRICT b FROM wms_commerce_bindings WHERE business_product_id=NEW.business_product_id;
  IF NOT wms_lock_portal(b.custody_id,NEW.actor_id,b.country)
    THEN RAISE EXCEPTION 'offer scope' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM wms_commerce_grants WHERE custody_id=b.custody_id AND user_id=NEW.actor_id AND can_bind FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer grant required' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM business_products p JOIN wms_custodies c ON c.id=b.custody_id
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.business_id=p.business_id
    WHERE p.id=b.business_product_id AND p.is_active AND p.deleted_at IS NULL AND p.marketplace_product_id IS NULL FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer product unavailable' USING ERRCODE='23514'; END IF;
  SELECT p.currency_code,m.exponent INTO pack_currency,exponent FROM country_packs p
    JOIN currency_minor_units m ON m.currency_code=p.currency_code
    WHERE p.code=b.country AND p.status IN ('active','coming_soon') FOR SHARE OF p,m;
  IF pack_currency IS NULL OR NEW.currency IS DISTINCT FROM pack_currency OR NEW.decimals IS DISTINCT FROM exponent
    THEN RAISE EXCEPTION 'offer denomination mismatch' USING ERRCODE='23514'; END IF;
  SELECT coalesce(max(revision),0) INTO current_revision FROM wms_commerce_offers WHERE business_product_id=b.business_product_id;
  IF NEW.revision::bigint<>current_revision::bigint+1
    OR NOT EXISTS(SELECT 1 FROM wms_commerce_qa_stock WHERE business_product_id=b.business_product_id)
    THEN RAISE EXCEPTION 'offer stale or QA stock unavailable' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wms_guard_commerce_offer() FROM PUBLIC;
CREATE TRIGGER wms_commerce_offer_guard BEFORE INSERT ON wms_commerce_offers FOR EACH ROW EXECUTE FUNCTION wms_guard_commerce_offer();
CREATE TRIGGER wms_commerce_offer_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON wms_commerce_offers FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- Internal readiness projection only. No quantity is copied from the ledger.
-- Changing country policy or merchant status invalidates the current offer.
CREATE VIEW wms_commerce_offer_readiness AS
  SELECT o.id,o.business_product_id,o.revision,o.currency,o.decimals,o.unit_minor,b.country,
    p.status AS country_status,coalesce(s.available,0) AS available,
    false AS checkout_enabled
  FROM wms_commerce_offers o JOIN wms_commerce_bindings b USING(business_product_id)
  JOIN business_products bp ON bp.id=b.business_product_id AND bp.is_active AND bp.deleted_at IS NULL
  JOIN wms_custodies c ON c.id=b.custody_id
  JOIN wms_clients cl ON cl.id=c.client_id AND cl.business_id=bp.business_id
  JOIN wms_portal_scopes scope ON scope.id=b.custody_id AND scope.owner_id=o.actor_id AND scope.country=b.country AND scope.can_request
  JOIN wms_commerce_grants g ON g.custody_id=b.custody_id AND g.user_id=o.actor_id AND g.can_bind
  JOIN country_packs p ON p.code=b.country AND p.currency_code=o.currency AND p.status IN ('active','coming_soon')
  JOIN currency_minor_units m ON m.currency_code=o.currency AND m.exponent=o.decimals
  LEFT JOIN LATERAL (SELECT sum(x.available) AS available FROM wms_commerce_qa_stock x
    WHERE x.business_product_id=o.business_product_id) s ON true
  WHERE NOT EXISTS(SELECT 1 FROM wms_commerce_offers n WHERE n.business_product_id=o.business_product_id AND n.revision>o.revision);
