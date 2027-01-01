-- Ordinary retail can explicitly choose an already-approved WMS offer.
-- These are snapshots of the reviewed retail source/variant and optional
-- recipient-owned Mail Box address revision; not new inventory, money or
-- delivery records. Canonical Hub and Logistics remain the only writers.
ALTER TABLE hub_marketplace_orders ADD COLUMN IF NOT EXISTS retail_source_product_id uuid;
ALTER TABLE hub_marketplace_orders ADD COLUMN IF NOT EXISTS retail_source_variant_id uuid;
ALTER TABLE hub_marketplace_orders ADD COLUMN IF NOT EXISTS retail_bridge_id_snapshot uuid;
ALTER TABLE hub_marketplace_orders ADD COLUMN IF NOT EXISTS mail_box_id_snapshot uuid;
ALTER TABLE hub_marketplace_orders ADD COLUMN IF NOT EXISTS mail_box_revision_snapshot integer;
ALTER TABLE hub_marketplace_orders ADD CONSTRAINT hub_marketplace_retail_source_pair
 CHECK ((retail_source_product_id IS NULL)=(retail_source_variant_id IS NULL) AND (retail_source_product_id IS NULL)=(retail_bridge_id_snapshot IS NULL));
ALTER TABLE hub_marketplace_orders ADD CONSTRAINT hub_marketplace_mail_box_pair
 CHECK ((mail_box_id_snapshot IS NULL AND mail_box_revision_snapshot IS NULL)
 OR (mail_box_id_snapshot IS NOT NULL AND mail_box_revision_snapshot IS NOT NULL AND mail_box_revision_snapshot>0));
-- Provenance and recipient choice are immutable once the order exists.
CREATE FUNCTION hub_marketplace_checkout_choice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.retail_source_product_id IS DISTINCT FROM OLD.retail_source_product_id
 OR NEW.retail_source_variant_id IS DISTINCT FROM OLD.retail_source_variant_id
 OR NEW.retail_bridge_id_snapshot IS DISTINCT FROM OLD.retail_bridge_id_snapshot
 OR NEW.mail_box_id_snapshot IS DISTINCT FROM OLD.mail_box_id_snapshot
 OR NEW.mail_box_revision_snapshot IS DISTINCT FROM OLD.mail_box_revision_snapshot
 THEN RAISE EXCEPTION 'Hub checkout selection is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_marketplace_checkout_choice_guard BEFORE UPDATE ON hub_marketplace_orders
 FOR EACH ROW EXECUTE FUNCTION hub_marketplace_checkout_choice_guard();

-- Legacy inventory and WMS are mutually exclusive for the SAME business
-- product. Link separate, independently stocked exact variants only after
-- the merchant attests substitution and an independent admin approves it.
CREATE TABLE marketplace_hub_variant_bridges (
 id uuid PRIMARY KEY,
 seller_business_id integer NOT NULL REFERENCES businesses(id),
 retail_product_id uuid NOT NULL REFERENCES marketplace_products(id),
 retail_variant_id uuid NOT NULL REFERENCES business_product_variants(id),
 hub_product_id uuid NOT NULL REFERENCES marketplace_products(id),
 hub_variant_id uuid NOT NULL REFERENCES business_product_variants(id),
 merchant_approved_by uuid NOT NULL REFERENCES users(id),
 merchant_approved_at timestamptz NOT NULL DEFAULT now(),
 ops_approved_by uuid REFERENCES users(id),
 ops_approved_at timestamptz,
 status text NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','revoked')),
 revoked_by uuid REFERENCES users(id),
 revoked_at timestamptz,
 CHECK(retail_product_id<>hub_product_id AND retail_variant_id<>hub_variant_id),
 CHECK(status<>'approved' OR (ops_approved_by IS NOT NULL AND ops_approved_at IS NOT NULL AND ops_approved_by<>merchant_approved_by)),
 CHECK(status<>'revoked' OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX marketplace_hub_variant_bridge_active
 ON marketplace_hub_variant_bridges(retail_product_id,retail_variant_id) WHERE status IN ('proposed','approved');
CREATE FUNCTION marketplace_hub_variant_bridge_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.seller_business_id,NEW.retail_product_id,NEW.retail_variant_id,NEW.hub_product_id,NEW.hub_variant_id,NEW.merchant_approved_by,NEW.merchant_approved_at)
 IS DISTINCT FROM ROW(OLD.seller_business_id,OLD.retail_product_id,OLD.retail_variant_id,OLD.hub_product_id,OLD.hub_variant_id,OLD.merchant_approved_by,OLD.merchant_approved_at)
 OR (OLD.status='revoked' AND NEW.status IS DISTINCT FROM OLD.status)
 OR (OLD.status='approved' AND NEW.status NOT IN ('approved','revoked'))
 OR (OLD.ops_approved_by IS NOT NULL AND (NEW.ops_approved_by IS DISTINCT FROM OLD.ops_approved_by OR NEW.ops_approved_at IS DISTINCT FROM OLD.ops_approved_at))
 THEN RAISE EXCEPTION 'Retail Hub bridge identity cannot be rewritten' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_hub_variant_bridge_guard BEFORE UPDATE ON marketplace_hub_variant_bridges FOR EACH ROW EXECUTE FUNCTION marketplace_hub_variant_bridge_guard();

ALTER TABLE hub_marketplace_orders ADD CONSTRAINT hub_marketplace_retail_bridge_ref FOREIGN KEY(retail_bridge_id_snapshot) REFERENCES marketplace_hub_variant_bridges(id);

CREATE FUNCTION marketplace_hub_variant_bridge_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IN ('proposed','approved') AND NOT EXISTS(
 SELECT 1 FROM marketplace_products r
 JOIN business_products rp ON rp.id=r.business_product_id AND rp.business_id=r.source_business_id AND rp.is_active AND rp.deleted_at IS NULL
 JOIN business_product_variants rv ON rv.product_id=rp.id AND rv.id=NEW.retail_variant_id
 JOIN hub_marketplace_catalog c ON c.seller_business_id=rp.business_id AND c.business_product_id<>rp.id
  AND c.marketplace_product_id=NEW.hub_product_id AND c.variant_id=NEW.hub_variant_id
 JOIN marketplace_products h ON h.id=c.marketplace_product_id AND h.source='hub_wms' AND h.is_active
 JOIN users merchant ON merchant.id=c.merchant_user_id AND merchant.country='HT' AND merchant.is_active AND merchant.deleted_at IS NULL AND NOT coalesce(merchant.is_banned,false)
 WHERE r.id=NEW.retail_product_id AND r.is_active AND r.source='business'
 AND c.seller_business_id=NEW.seller_business_id AND c.merchant_user_id=NEW.merchant_approved_by)
 THEN RAISE EXCEPTION 'Retail Hub bridge variant scope' USING ERRCODE='23514'; END IF;
 IF NEW.status='approved' AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.ops_approved_by
  AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false))
 THEN RAISE EXCEPTION 'Independent Hub approval required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_hub_variant_bridge_scope BEFORE INSERT OR UPDATE ON marketplace_hub_variant_bridges
 FOR EACH ROW EXECUTE FUNCTION marketplace_hub_variant_bridge_scope();
