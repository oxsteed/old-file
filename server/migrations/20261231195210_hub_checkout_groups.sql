-- A checkout group atomically creates all requested order intents. Stock,
-- Credit, parcel custody and settlement remain separately authoritative per
-- listing/seller order; group-level payment or fulfillment is not invented.
CREATE TABLE hub_marketplace_checkout_groups (
 id uuid PRIMARY KEY,
 buyer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 split_mode text NOT NULL DEFAULT 'per_listing' CHECK(split_mode='per_listing'),
 currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
 item_count int NOT NULL CHECK(item_count BETWEEN 2 AND 12),
 subtotal_minor bigint NOT NULL CHECK(subtotal_minor>0 AND subtotal_minor<=25769803764),
 tax_minor bigint NOT NULL CHECK(tax_minor>=0),
 total_minor bigint NOT NULL CHECK(total_minor=subtotal_minor+tax_minor AND total_minor<=25769803764),
 quote_fingerprint bytea NOT NULL CHECK(octet_length(quote_fingerprint)=32),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hub_checkout_groups_buyer ON hub_marketplace_checkout_groups(buyer_user_id,created_at DESC,id DESC);
CREATE TABLE hub_marketplace_checkout_group_items (
 group_id uuid NOT NULL REFERENCES hub_marketplace_checkout_groups(id) ON DELETE RESTRICT,
 order_id uuid NOT NULL UNIQUE REFERENCES hub_marketplace_orders(id) ON DELETE RESTRICT,
 marketplace_product_id uuid NOT NULL REFERENCES marketplace_products(id),
 position int NOT NULL CHECK(position BETWEEN 1 AND 12),
 PRIMARY KEY(group_id,position),
 UNIQUE(group_id,marketplace_product_id)
);
CREATE TRIGGER hub_checkout_group_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_marketplace_checkout_groups
 FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_checkout_group_item_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_marketplace_checkout_group_items
 FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

CREATE FUNCTION hub_checkout_group_item_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hub_marketplace_checkout_groups g JOIN hub_marketplace_orders o ON o.id=NEW.order_id
 JOIN hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id AND l.offer_id=o.offer_id AND l.custody_id=o.custody_id
 JOIN marketplace_orders m ON m.id=o.canonical_marketplace_order_id AND m.hub_marketplace_order_id=o.id
 WHERE g.id=NEW.group_id AND g.buyer_user_id=o.buyer_user_id AND o.created_at=g.created_at AND o.state='requested'
 AND o.currency_code=g.currency_code AND NEW.marketplace_product_id=o.marketplace_product_id AND NEW.position<=g.item_count
 AND l.active AND m.customer_id=o.buyer_user_id AND m.currency_code='HTG' AND m.status='pending' AND m.payment_method='hub_credit_hold'
 AND m.total_cents=o.total_minor AND m.subtotal_cents=o.quantity*o.unit_minor AND m.tax_cents=o.tax_minor AND m.shipping_cents=0
 AND (SELECT count(*) FROM marketplace_order_items i WHERE i.order_id=m.id)=1
 AND EXISTS(SELECT 1 FROM marketplace_order_items i WHERE i.order_id=m.id AND i.product_id=o.marketplace_product_id AND i.quantity=o.quantity AND i.unit_price_cents=o.unit_minor AND i.total_price_cents=o.quantity*o.unit_minor))
 THEN RAISE EXCEPTION 'Hub checkout group requires exact independent requested order' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_checkout_group_item_guard BEFORE INSERT ON hub_marketplace_checkout_group_items
 FOR EACH ROW EXECUTE FUNCTION hub_checkout_group_item_guard();
CREATE FUNCTION hub_checkout_group_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE gid uuid; g hub_marketplace_checkout_groups%ROWTYPE; n int; distinct_stock int; positions int; subtotal bigint; taxes bigint; total bigint;
BEGIN
 IF TG_TABLE_NAME='hub_marketplace_checkout_groups' THEN gid:=NEW.id; ELSE gid:=NEW.group_id; END IF;
 SELECT * INTO STRICT g FROM hub_marketplace_checkout_groups WHERE id=gid;
 SELECT count(*),count(DISTINCT (o.custody_id,b.sku_id,l.lot)),count(DISTINCT i.position),
 coalesce(sum(o.quantity*o.unit_minor),0),coalesce(sum(o.tax_minor),0),coalesce(sum(o.total_minor),0)
 INTO n,distinct_stock,positions,subtotal,taxes,total
 FROM hub_marketplace_checkout_group_items i JOIN hub_marketplace_orders o ON o.id=i.order_id
 JOIN hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id AND l.offer_id=o.offer_id
 JOIN wms_commerce_bindings b ON b.business_product_id=l.business_product_id AND b.custody_id=o.custody_id
 WHERE i.group_id=gid AND o.buyer_user_id=g.buyer_user_id AND o.currency_code=g.currency_code AND i.marketplace_product_id=o.marketplace_product_id;
 IF n<>g.item_count OR distinct_stock<>n OR positions<>n OR subtotal<>g.subtotal_minor OR taxes<>g.tax_minor OR total<>g.total_minor
 THEN RAISE EXCEPTION 'Incomplete or duplicated Hub checkout group' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER hub_checkout_group_complete AFTER INSERT ON hub_marketplace_checkout_groups
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hub_checkout_group_complete();
CREATE CONSTRAINT TRIGGER hub_checkout_group_complete AFTER INSERT ON hub_marketplace_checkout_group_items
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hub_checkout_group_complete();
-- Child terms remain immutable after association, while existing fulfillment
-- transitions, holds, dispatch, shipping, returns and refunds retain their
-- own canonical lifecycle. No child can mutate the accepted group total.
CREATE FUNCTION hub_checkout_group_order_terms() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM hub_marketplace_checkout_group_items i WHERE i.order_id=OLD.id)
 AND (OLD.id,OLD.buyer_user_id,OLD.custody_id,OLD.seller_business_id,OLD.marketplace_product_id,OLD.offer_id,OLD.station_id,OLD.quantity,OLD.unit_minor,OLD.shipping_minor,OLD.tax_minor,OLD.tax_snapshot,OLD.total_minor,OLD.fee_bps,OLD.currency_code,OLD.canonical_marketplace_order_id,OLD.created_at)
 IS DISTINCT FROM
 (NEW.id,NEW.buyer_user_id,NEW.custody_id,NEW.seller_business_id,NEW.marketplace_product_id,NEW.offer_id,NEW.station_id,NEW.quantity,NEW.unit_minor,NEW.shipping_minor,NEW.tax_minor,NEW.tax_snapshot,NEW.total_minor,NEW.fee_bps,NEW.currency_code,NEW.canonical_marketplace_order_id,NEW.created_at)
 THEN RAISE EXCEPTION 'Immutable Hub checkout group order terms' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_checkout_group_order_terms BEFORE UPDATE ON hub_marketplace_orders
 FOR EACH ROW EXECUTE FUNCTION hub_checkout_group_order_terms();
REVOKE ALL ON FUNCTION hub_checkout_group_item_guard(),hub_checkout_group_complete(),hub_checkout_group_order_terms() FROM PUBLIC;
