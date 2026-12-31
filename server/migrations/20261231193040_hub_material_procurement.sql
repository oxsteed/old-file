-- Conservative physical material acquisition: link one already collected HTG
-- Hub marketplace product purchase to a single exact inbound EA ASN, then
-- have an independent warehouse operator confirm its one sealed receipt.
-- No money movement, cost entered by the caller, new provider approval or
-- activation is introduced here. Other procurement rails are not accepted.
CREATE TABLE hub_material_sources (
  order_id uuid PRIMARY KEY REFERENCES hub_marketplace_orders(id) ON DELETE RESTRICT,
  purchase_id uuid NOT NULL UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
  custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id) ON DELETE RESTRICT,
  asn_id uuid NOT NULL UNIQUE,
  sku_id uuid NOT NULL,
  payer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  quantity bigint NOT NULL CHECK(quantity>0),
  material_minor bigint NOT NULL CHECK(material_minor>0),
  currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(asn_id,custody_id) REFERENCES wms_asns(id,custody_id),
  FOREIGN KEY(asn_id,sku_id) REFERENCES wms_asn_lines(asn_id,sku_id),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE(order_id,custody_id)
);
CREATE TABLE hub_material_allocations (
  order_id uuid PRIMARY KEY,
  custody_id uuid NOT NULL,
  line_id uuid NOT NULL UNIQUE,
  lpn_id uuid NOT NULL,
  operator_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(order_id,custody_id) REFERENCES hub_material_sources(order_id,custody_id),
  FOREIGN KEY(line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id)
);
CREATE INDEX hub_material_sources_scope ON hub_material_sources(custody_id,created_at);

-- Revalidate immutable canonical purchase lineage, journal, seller, order
-- and delivery. Lock the source purchase and order before checking reversals
-- in a fresh command so a concurrent canonical refund cannot be missed.
CREATE FUNCTION hub_material_purchase(order_ref uuid,payer uuid)
RETURNS TABLE(purchase_id uuid, quantity bigint, material_minor bigint, lot text, package_code text, seller_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE proof record;
BEGIN
  SELECT p.id AS pid,o.quantity::bigint AS qty,o.total_minor AS minor,l.lot::text AS source_lot,
    o.package_code::text AS package,b.user_id AS seller, p.debit_account_id AS debit,
    p.credit_account_id AS credit,p.partner_id AS partner
  INTO proof
  FROM hub_marketplace_orders o
  JOIN hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id AND l.offer_id=o.offer_id AND l.custody_id=o.custody_id
  JOIN wms_commerce_offers v ON v.id=o.offer_id AND v.business_product_id=l.business_product_id AND v.currency='HTG' AND v.unit_minor=o.unit_minor AND v.decimals=2
  JOIN businesses b ON b.id=o.seller_business_id AND b.user_id<>payer
  JOIN marketplace_orders mo ON mo.id=o.canonical_marketplace_order_id AND mo.hub_marketplace_order_id=o.id
    AND mo.customer_id=payer AND mo.status='completed' AND mo.currency_code='HTG' AND mo.payment_method='hub_credit_hold'
    AND mo.total_cents=o.total_minor AND mo.subtotal_cents=o.quantity*o.unit_minor AND mo.tax_cents=o.tax_minor AND mo.shipping_cents=0
  JOIN hub_financial_orders f ON f.order_id=o.id AND f.custody_id=o.custody_id AND f.buyer_user_id=payer
    AND f.seller_business_id=o.seller_business_id AND f.state='captured' AND f.currency_code='HTG' AND f.amount_minor=o.total_minor
    AND f.refund_id IS NULL
  JOIN oxsteed_credit_holds h ON h.id=f.hold_id AND h.captured_transaction_id=f.purchase_id AND h.status='captured'
    AND h.customer_id=payer AND h.currency_code='HTG' AND h.amount_cents=o.total_minor
    AND h.reference_type='hub_marketplace_order' AND h.reference_id=o.id::text
  JOIN oxsteed_credit_transactions p ON p.id=f.purchase_id AND p.transaction_type='purchase' AND p.status='posted'
    AND p.posted_at IS NOT NULL AND p.currency_code='HTG' AND p.amount_cents=o.total_minor
    AND p.reference_type='hub_marketplace_order' AND p.reference_id=o.id::text AND p.debit_account_id=h.account_id
    AND p.partner_id=h.partner_id AND p.agreement_id=h.agreement_id
  JOIN oxsteed_credit_accounts pay ON pay.id=p.debit_account_id AND pay.account_type='customer_wallet'
    AND pay.customer_id=payer AND pay.currency_code='HTG'
  JOIN oxsteed_credit_accounts payee ON payee.id=p.credit_account_id AND payee.account_type='partner_payable'
    AND payee.partner_id=p.partner_id AND payee.currency_code='HTG'
  JOIN credit_participants cp ON cp.partner_id=p.partner_id AND cp.participant_type='product_seller'
    AND cp.business_id=o.seller_business_id AND cp.id::text=h.metadata->>'participantId'
    AND cp.didit_verified AND cp.didit_verified_at IS NOT NULL
  JOIN logistics_shipments shipment ON shipment.id=o.shipment_id AND shipment.hub_marketplace_order_id=o.id
    AND shipment.recipient_user_id=payer AND shipment.sender_user_id=b.user_id AND shipment.dest_station_id=o.station_id
    AND shipment.status='delivered' AND shipment.delivered_at IS NOT NULL AND shipment.escrow_state='released' AND shipment.currency='HTG'
  WHERE o.id=order_ref AND o.buyer_user_id=payer AND o.state='collected' AND o.return_shipment_id IS NULL
    AND o.currency_code='HTG' AND o.shipping_minor=0 AND o.package_code IS NOT NULL
    AND (SELECT count(*) FROM marketplace_order_items i WHERE i.order_id=mo.id)=1
    AND EXISTS(SELECT 1 FROM marketplace_order_items i WHERE i.order_id=mo.id AND i.product_id=o.marketplace_product_id
      AND i.quantity=o.quantity AND i.unit_price_cents=o.unit_minor AND i.total_price_cents=o.unit_minor*o.quantity)
    AND (SELECT count(*) FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=p.id)=2
    AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=p.id AND e.account_id=p.debit_account_id
      AND e.entry_side='debit' AND e.amount_cents=p.amount_cents)
    AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=p.id AND e.account_id=p.credit_account_id
      AND e.entry_side='credit' AND e.amount_cents=p.amount_cents)
  FOR SHARE OF o,f,h,p,shipment;
  IF NOT FOUND THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM oxsteed_credit_transactions r WHERE r.status='posted'
    AND r.transaction_type IN('refund','chargeback') AND r.reference_id=proof.pid::text)
  THEN RETURN; END IF;
  RETURN QUERY SELECT proof.pid,proof.qty,proof.minor,proof.source_lot,proof.package,proof.seller;
END $$;
REVOKE ALL ON FUNCTION hub_material_purchase(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION hub_material_source_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE proof record;
BEGIN
  IF NOT hub_ops_lock_site(NEW.custody_id,NEW.payer_user_id,'merchant')
    OR NOT EXISTS(SELECT 1 FROM wms_merchant_scopes WHERE id=NEW.custody_id AND owner_id=NEW.payer_user_id)
  THEN RAISE EXCEPTION 'material merchant scope' USING ERRCODE='23514'; END IF;
  SELECT * INTO proof FROM hub_material_purchase(NEW.order_id,NEW.payer_user_id);
  IF NOT FOUND OR proof.purchase_id<>NEW.purchase_id OR proof.quantity<>NEW.quantity OR proof.material_minor<>NEW.material_minor
  THEN RAISE EXCEPTION 'material purchase evidence' USING ERRCODE='23514';END IF;
  -- One exact inbound SKU, same physical lot, no allowance for excess.
  -- Link must precede receiving; a later expense cannot be attached to
  -- historical stock just because the quantities happen to match.
  IF NOT EXISTS(SELECT 1 FROM wms_asn_lines a JOIN wms_custody_items i ON i.id=a.sku_id AND i.custody_id=a.custody_id
    WHERE a.asn_id=NEW.asn_id AND a.custody_id=NEW.custody_id AND a.sku_id=NEW.sku_id
      AND a.expected=NEW.quantity AND a.extra=0 AND a.lot=proof.lot AND i.base_uom='EA' AND i.track_lot AND NOT i.track_serial)
    OR (SELECT count(*) FROM wms_asn_lines WHERE asn_id=NEW.asn_id)<>1
    OR EXISTS(SELECT 1 FROM wms_lpns WHERE asn_id=NEW.asn_id)
    OR EXISTS(SELECT 1 FROM wms_reconciliations WHERE asn_id=NEW.asn_id)
  THEN RAISE EXCEPTION 'material inbound binding' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();RETURN NEW;
END $$;
CREATE TRIGGER hub_material_source_guard BEFORE INSERT ON hub_material_sources FOR EACH ROW EXECUTE FUNCTION hub_material_source_guard();
CREATE TRIGGER hub_material_source_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_material_sources FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

CREATE FUNCTION hub_material_allocation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE src hub_material_sources%ROWTYPE; proof record;
BEGIN
  SELECT * INTO STRICT src FROM hub_material_sources WHERE order_id=NEW.order_id AND custody_id=NEW.custody_id FOR SHARE;
  IF NEW.operator_user_id=src.payer_user_id OR NOT hub_ops_lock_site(NEW.custody_id,NEW.operator_user_id,'operator')
  THEN RAISE EXCEPTION 'material operator scope' USING ERRCODE='23514';END IF;
  SELECT * INTO proof FROM hub_material_purchase(src.order_id,src.payer_user_id);
  IF NOT FOUND OR NEW.operator_user_id=proof.seller_user_id OR src.purchase_id<>proof.purchase_id OR src.quantity<>proof.quantity OR src.material_minor<>proof.material_minor
  THEN RAISE EXCEPTION 'material purchase evidence' USING ERRCODE='23514';END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_receipt_lines r
    JOIN wms_lpns l ON l.id=r.lpn_id AND l.custody_id=r.custody_id AND l.receipt_id=r.operation_id AND l.asn_id=src.asn_id
    JOIN hub_ops_intakes i ON i.lpn_id=l.id AND i.custody_id=l.custody_id
    JOIN wms_operations op ON op.id=r.operation_id AND op.custody_id=r.custody_id AND op.kind='receive' AND op.created_at>=src.created_at
    JOIN wms_movements m ON m.id=op.id AND m.lpn_id=l.id AND m.custody_id=r.custody_id AND m.kind='receive'
    JOIN wms_reconciliations q ON q.asn_id=l.asn_id AND q.custody_id=l.custody_id AND q.outcome='exact'
    WHERE r.id=NEW.line_id AND r.lpn_id=NEW.lpn_id AND r.custody_id=NEW.custody_id AND r.sku_id=src.sku_id
      AND r.book_delta=src.quantity AND r.lot=proof.lot)
    OR (SELECT count(*) FROM wms_lpns l JOIN wms_receipt_lines r ON r.lpn_id=l.id AND r.custody_id=l.custody_id WHERE l.asn_id=src.asn_id)<>1
  THEN RAISE EXCEPTION 'material exact sealed receipt required' USING ERRCODE='23514'; END IF;
  NEW.confirmed_at:=clock_timestamp();RETURN NEW;
END $$;
CREATE TRIGGER hub_material_allocation_guard BEFORE INSERT ON hub_material_allocations FOR EACH ROW EXECUTE FUNCTION hub_material_allocation_guard();
CREATE TRIGGER hub_material_allocation_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_material_allocations FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
REVOKE ALL ON FUNCTION hub_material_source_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION hub_material_allocation_guard() FROM PUBLIC;
