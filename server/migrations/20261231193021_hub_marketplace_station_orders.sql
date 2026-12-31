-- Operational Hub Commerce is distinct from isolated hub_* trial data.
-- New configuration is closed by default. No seed money, grants or activation.
CREATE TABLE hub_commerce_sites (
 custody_id uuid PRIMARY KEY REFERENCES wms_custodies(id),
 origin_station_id uuid NOT NULL REFERENCES credit_stations(id),
 enabled boolean NOT NULL DEFAULT false,
 approved_by uuid REFERENCES users(id),approved_at timestamptz,
 CHECK(NOT enabled OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE TABLE hub_commerce_destinations (
 custody_id uuid NOT NULL REFERENCES hub_commerce_sites(custody_id),
 station_id uuid NOT NULL REFERENCES credit_stations(id),
 enabled boolean NOT NULL DEFAULT false,
 PRIMARY KEY(custody_id,station_id)
);
CREATE TABLE hub_marketplace_listings (
 marketplace_product_id uuid PRIMARY KEY REFERENCES marketplace_products(id),
 custody_id uuid NOT NULL REFERENCES hub_commerce_sites(custody_id),
 business_product_id uuid NOT NULL REFERENCES wms_commerce_bindings(business_product_id),
 offer_id uuid NOT NULL UNIQUE REFERENCES wms_commerce_offers(id),
 plan_id uuid NOT NULL REFERENCES wms_assembly_plans(id),
 lot text NOT NULL,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- A dedicated source never participates in legacy inventory/cart payment;
-- authoritative availability is read from released WMS lot balances.
CREATE VIEW hub_marketplace_catalog AS
 SELECT l.marketplace_product_id,l.custody_id,l.business_product_id,l.offer_id,l.plan_id,l.lot,
   p.business_id AS seller_business_id,b.user_id AS merchant_user_id,b.tca_registered,
   bo.variant_id,bo.sku_id,o.revision,o.unit_minor,o.currency,
   (SELECT coalesce(sum(s.available),0) FROM wms_commerce_qa_stock s
    JOIN wms_receipt_lines r ON r.id=s.line_id AND r.custody_id=s.custody_id
    WHERE s.business_product_id=l.business_product_id AND s.custody_id=l.custody_id
      AND s.sku_id=bo.sku_id AND s.lot=l.lot AND r.assembly_plan_id=l.plan_id) AS available
 FROM hub_marketplace_listings l JOIN hub_commerce_sites site ON site.custody_id=l.custody_id AND site.enabled AND site.approved_at IS NOT NULL
 JOIN hub_ops_sites ops ON ops.custody_id=l.custody_id AND ops.enabled AND ops.approved_at IS NOT NULL
 JOIN wms_commerce_offer_readiness o ON o.id=l.offer_id AND o.currency='HTG' AND o.decimals=2
 JOIN wms_commerce_bindings bo ON bo.business_product_id=l.business_product_id AND bo.custody_id=l.custody_id
 JOIN business_products p ON p.id=l.business_product_id AND p.is_active AND p.deleted_at IS NULL
 JOIN businesses b ON b.id=p.business_id AND b.is_active AND b.deleted_at IS NULL
 JOIN users u ON u.id=b.user_id AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
 WHERE l.active;
CREATE TABLE hub_marketplace_orders (
 id uuid PRIMARY KEY,
 custody_id uuid NOT NULL REFERENCES hub_commerce_sites(custody_id),
 buyer_user_id uuid NOT NULL REFERENCES users(id),
 seller_business_id int NOT NULL REFERENCES businesses(id),
 marketplace_product_id uuid NOT NULL REFERENCES marketplace_products(id),
 offer_id uuid NOT NULL REFERENCES wms_commerce_offers(id),
 station_id uuid NOT NULL REFERENCES credit_stations(id),
 quantity int NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
 unit_minor bigint NOT NULL CHECK(unit_minor>0),
 shipping_minor bigint NOT NULL DEFAULT 0 CHECK(shipping_minor=0),
 tax_minor bigint NOT NULL CHECK(tax_minor>=0),
 tax_snapshot jsonb NOT NULL,
 total_minor bigint NOT NULL CHECK(total_minor=quantity*unit_minor+tax_minor AND total_minor<=2147483647),
 fee_bps int NOT NULL DEFAULT 0 CHECK(fee_bps=0),
 currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
 expires_at timestamptz NOT NULL,
 state text NOT NULL CHECK(state IN('requested','allocated','funds_held','picking','picked','packed','staged','shipped','at_station','collected','cancelled','return_requested','return_received','refunded')),
 wms_order_id uuid UNIQUE REFERENCES wms_out_orders(id),
 shipment_id uuid UNIQUE REFERENCES logistics_shipments(id),
 canonical_marketplace_order_id bigint UNIQUE REFERENCES marketplace_orders(id),
 package_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE marketplace_orders ADD COLUMN hub_marketplace_order_id uuid UNIQUE REFERENCES hub_marketplace_orders(id);
ALTER TABLE logistics_shipments ADD COLUMN hub_marketplace_order_id uuid UNIQUE REFERENCES hub_marketplace_orders(id);
CREATE INDEX hub_marketplace_orders_buyer ON hub_marketplace_orders(buyer_user_id,created_at DESC);
CREATE INDEX hub_marketplace_orders_scope ON hub_marketplace_orders(custody_id,created_at DESC);
CREATE TABLE hub_marketplace_dispatch_permits (
 id uuid PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES hub_marketplace_orders(id),
 custody_id uuid NOT NULL REFERENCES hub_commerce_sites(custody_id),
 actor_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL CHECK(action IN('pick','pack','stage','ship','cancel')),
 fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER hub_dispatch_permit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_marketplace_dispatch_permits FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
-- A single product ID is exclusively backed by WMS (no business product mirror
-- or legacy stock flow). Namespace is enforced even if source is altered.
CREATE FUNCTION hub_guard_marketplace_legacy_cart() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM hub_marketplace_listings WHERE marketplace_product_id=NEW.product_id)
 THEN RAISE EXCEPTION 'Use Hub Station checkout' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_marketplace_cart_guard BEFORE INSERT OR UPDATE ON shopping_cart_items FOR EACH ROW EXECUTE FUNCTION hub_guard_marketplace_legacy_cart();
-- Lock exact commercial order and live canonical hold for WMS dispatch.
-- The finance migration creates its independent hold mapping afterwards.
CREATE FUNCTION hub_marketplace_dispatch_permitted(site uuid,cmd uuid,manifest uuid,action_name text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE found_order uuid;
BEGIN
 SELECT o.id INTO found_order FROM hub_marketplace_dispatch_permits p
 JOIN hub_marketplace_orders o ON o.id=p.order_id AND o.custody_id=p.custody_id
 JOIN wms_operations op ON op.id=p.id AND op.actor_id=p.actor_id AND op.custody_id=p.custody_id
   AND op.kind='out_'||p.action AND op.fingerprint=p.fingerprint
 WHERE p.id=cmd AND p.custody_id=site AND o.wms_order_id=manifest AND p.action=action_name
 AND ((action_name='cancel' AND o.state IN('allocated','funds_held')) OR
      (action_name='pick' AND o.state IN('funds_held','picking')) OR
      (action_name='pack' AND o.state='picked') OR
      (action_name='stage' AND o.state='packed') OR
      (action_name='ship' AND o.state='staged' AND o.shipment_id IS NOT NULL))
 FOR SHARE OF o;
 IF found_order IS NULL THEN RETURN false; END IF;
 IF action_name='cancel' THEN RETURN true; END IF;
 PERFORM 1 FROM hub_financial_orders f JOIN oxsteed_credit_holds h ON h.id=f.hold_id
 JOIN hub_marketplace_orders o ON o.id=f.order_id
 WHERE f.order_id=found_order AND f.state='held' AND f.attempt=(SELECT max(x.attempt) FROM hub_financial_orders x WHERE x.order_id=f.order_id)
 AND f.amount_minor=o.total_minor AND f.buyer_user_id=o.buyer_user_id AND f.seller_business_id=o.seller_business_id
 AND h.customer_id=o.buyer_user_id AND h.amount_cents=o.total_minor AND h.currency_code='HTG'
 AND h.reference_type='hub_marketplace_order' AND h.reference_id=o.id::text AND h.status='active' AND h.expires_at>clock_timestamp()
 FOR SHARE OF f,h;
 RETURN FOUND;
END $$;
CREATE FUNCTION hub_marketplace_task_permitted(site uuid,cmd uuid,task uuid,action_name text)
 RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM wms_pick_tasks t WHERE t.id=task AND t.custody_id=site
 AND hub_marketplace_dispatch_permitted(site,cmd,t.order_id,action_name))
$$;
CREATE FUNCTION hub_marketplace_cancel_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM hub_marketplace_orders WHERE wms_order_id=NEW.order_id)
 AND NOT hub_marketplace_dispatch_permitted(NEW.custody_id,NEW.command_id,NEW.order_id,'cancel')
 THEN RAISE EXCEPTION 'use Hub commercial cancellation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_marketplace_cancel_guard BEFORE INSERT ON wms_out_steps FOR EACH ROW
 WHEN(NEW.phase='cancelled') EXECUTE FUNCTION hub_marketplace_cancel_guard();
DROP TRIGGER wms_commerce_hold_step_guard ON wms_out_steps;
CREATE TRIGGER wms_commerce_hold_step_guard BEFORE INSERT ON wms_out_steps FOR EACH ROW
 WHEN(NOT hub_marketplace_dispatch_permitted(NEW.custody_id,NEW.command_id,NEW.order_id,
 CASE NEW.phase WHEN 'packed' THEN 'pack' WHEN 'staged' THEN 'stage' WHEN 'shipped' THEN 'ship' END))
 EXECUTE FUNCTION wms_guard_commerce_hold_step();
DROP TRIGGER wms_commerce_hold_move_guard ON wms_movements;
CREATE TRIGGER wms_commerce_hold_move_guard BEFORE INSERT ON wms_movements FOR EACH ROW
 WHEN(NEW.kind IN ('reserve','unreserve','pick','pack','stage','ship')
 AND NOT hub_marketplace_task_permitted(NEW.custody_id,NEW.command_id,NEW.task_id,NEW.kind))
 EXECUTE FUNCTION wms_guard_commerce_hold_movement();
REVOKE ALL ON FUNCTION hub_marketplace_dispatch_permitted(uuid,uuid,uuid,text),hub_marketplace_task_permitted(uuid,uuid,uuid,text),hub_marketplace_cancel_guard() FROM PUBLIC;
ALTER TABLE hub_commerce_destinations ADD COLUMN shelf_capacity int NOT NULL DEFAULT 1 CHECK(shelf_capacity BETWEEN 1 AND 10000);
CREATE TABLE hub_marketplace_shelves (
 order_id uuid PRIMARY KEY REFERENCES hub_marketplace_orders(id),
 custody_id uuid NOT NULL REFERENCES hub_commerce_sites(custody_id),
 station_id uuid NOT NULL REFERENCES credit_stations(id),
 shelf_code text NOT NULL CHECK(length(shelf_code) BETWEEN 1 AND 80),
 clerk_user_id uuid NOT NULL REFERENCES users(id),
 placed_at timestamptz NOT NULL DEFAULT now(),
 released_at timestamptz
);
CREATE UNIQUE INDEX hub_marketplace_active_shelf ON hub_marketplace_shelves(station_id,shelf_code) WHERE released_at IS NULL;
ALTER TABLE hub_marketplace_orders ADD COLUMN allocation_actor_id uuid REFERENCES users(id);
ALTER TABLE hub_marketplace_orders ADD COLUMN return_shipment_id uuid UNIQUE REFERENCES logistics_shipments(id);
ALTER TABLE logistics_shipments ADD COLUMN hub_marketplace_return_order_id uuid UNIQUE REFERENCES hub_marketplace_orders(id);
-- Prevent ordinary marketplace order state mutation from bypassing dedicated
-- custody/ledger transitions. This guard checks the actual linked Hub order.
CREATE FUNCTION hub_marketplace_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE expected text;
BEGIN
 IF OLD.hub_marketplace_order_id IS NULL THEN RETURN NEW; END IF;
 IF NEW.hub_marketplace_order_id IS DISTINCT FROM OLD.hub_marketplace_order_id
 OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.total_cents IS DISTINCT FROM OLD.total_cents
 OR NEW.subtotal_cents IS DISTINCT FROM OLD.subtotal_cents OR NEW.tax_cents IS DISTINCT FROM OLD.tax_cents
 OR NEW.currency_code IS DISTINCT FROM OLD.currency_code OR NEW.fulfillment_method IS DISTINCT FROM OLD.fulfillment_method
 OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
 THEN RAISE EXCEPTION 'Hub order immutable terms' USING ERRCODE='23514'; END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  SELECT CASE WHEN state='collected' THEN 'completed' WHEN state='refunded' THEN 'refunded'
    WHEN state='cancelled' THEN 'cancelled' ELSE 'pending' END INTO expected
   FROM hub_marketplace_orders WHERE id=OLD.hub_marketplace_order_id;
  IF NEW.status IS DISTINCT FROM expected AND NOT (expected='completed' AND NEW.status IN ('paid','processing')) THEN RAISE EXCEPTION 'Use Hub order workflow' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_marketplace_order_guard BEFORE UPDATE ON marketplace_orders FOR EACH ROW EXECUTE FUNCTION hub_marketplace_order_guard();

CREATE TABLE hub_marketplace_disputes (
 order_id uuid PRIMARY KEY REFERENCES hub_marketplace_orders(id),
 buyer_user_id uuid NOT NULL REFERENCES users(id),
 reason_code text NOT NULL CHECK(reason_code IN('damaged','not_as_described','wrong_item','other')),
 state text NOT NULL DEFAULT 'open' CHECK(state IN('open','return_authorized','dismissed','refunded')),
 reviewed_by uuid REFERENCES users(id),
 reviewed_at timestamptz,
 refund_approved_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(refund_approved_by IS NULL OR refund_approved_by IS DISTINCT FROM reviewed_by)
);
-- Existing legacy source values remain valid; only this explicit source is
-- used by the authoritative WMS-backed listing route.
ALTER TABLE marketplace_products DROP CONSTRAINT marketplace_products_source_check;
ALTER TABLE marketplace_products ADD CONSTRAINT marketplace_products_source_check CHECK(source IN ('homedepot','internal','business','hub_wms'));
