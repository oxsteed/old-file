-- Exact independently attested USD supplier invoice, paid exclusively by a
-- single atomic HTG→USD conversion and canonical Credit invoice purchase.
-- A quote is not a cost; only the posted, linked journal legs are.
CREATE TABLE hub_supplier_material_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 invoice_id bigint NOT NULL UNIQUE REFERENCES business_invoices(id) ON DELETE RESTRICT,
 custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id) ON DELETE RESTRICT,
 asn_id uuid NOT NULL UNIQUE,
 sku_id uuid NOT NULL,
 payer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 supplier_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 supplier_business_id integer NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
 invoice_digest char(64) NOT NULL CHECK(invoice_digest ~ '^[0-9a-f]{64}$'),
 quantity bigint NOT NULL CHECK(quantity>0),
 original_minor bigint NOT NULL CHECK(original_minor>0),
 lot text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(payer_user_id<>supplier_user_id),
 FOREIGN KEY(asn_id,custody_id) REFERENCES wms_asns(id,custody_id),
 FOREIGN KEY(asn_id,sku_id) REFERENCES wms_asn_lines(asn_id,sku_id),
 UNIQUE(id,custody_id)
);
CREATE TABLE hub_supplier_material_attestations (
 source_id uuid PRIMARY KEY REFERENCES hub_supplier_material_sources(id) ON DELETE RESTRICT,
 supplier_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 package_digest char(64) NOT NULL CHECK(package_digest ~ '^[0-9a-f]{64}$'),
 attested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE hub_supplier_material_funding (
 source_id uuid PRIMARY KEY REFERENCES hub_supplier_material_sources(id) ON DELETE RESTRICT,
 conversion_id uuid NOT NULL UNIQUE REFERENCES oxsteed_credit_currency_conversions(id) ON DELETE RESTRICT,
 purchase_id uuid NOT NULL UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
 funded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE hub_supplier_material_allocations (
 source_id uuid PRIMARY KEY,
 custody_id uuid NOT NULL,
 line_id uuid NOT NULL UNIQUE,
 lpn_id uuid NOT NULL,
 operator_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 package_digest char(64) NOT NULL CHECK(package_digest ~ '^[0-9a-f]{64}$'),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(source_id,custody_id) REFERENCES hub_supplier_material_sources(id,custody_id),
 FOREIGN KEY(line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id)
);
CREATE INDEX hub_supplier_material_payer_scope ON hub_supplier_material_sources(custody_id,payer_user_id,created_at);
CREATE INDEX hub_supplier_material_supplier_scope ON hub_supplier_material_sources(supplier_user_id,created_at);
CREATE FUNCTION hub_supplier_invoice_digest(i business_invoices)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT encode(digest(jsonb_build_array(i.id,i.business_id,i.user_id,i.currency_code,i.subtotal,i.tax_amount,i.total,i.line_items)::text,'sha256'),'hex')
$$;
-- Exact invoice quantities and totals, no arbitrary cost or unstructured
-- multi-line split. No face-value/manual-paid invoice is accepted.
CREATE FUNCTION hub_supplier_invoice_terms(invoice_ref bigint)
RETURNS TABLE(invoice_id bigint,supplier_user_id uuid,supplier_business_id integer,quantity bigint,original_minor bigint,invoice_digest text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT i.id,b.user_id,b.id,(i.line_items->0->>'quantity')::numeric::bigint,(i.total*100)::bigint,hub_supplier_invoice_digest(i)
 FROM business_invoices i JOIN businesses b ON b.id=i.business_id AND b.user_id=i.user_id
 WHERE i.id=invoice_ref AND b.is_active AND b.deleted_at IS NULL AND i.currency_code='USD'
 AND i.status IN ('sent','overdue','paid') AND i.total>0 AND i.total=i.subtotal+coalesce(i.tax_amount,0)
 AND CASE WHEN jsonb_typeof(i.line_items)='array' AND jsonb_array_length(i.line_items)=1
  AND (i.line_items->0->>'quantity') ~ '^[1-9][0-9]{0,8}$'
  AND (i.line_items->0->>'unit_price') ~ '^[0-9]{1,12}([.][0-9]{1,2})?$' AND coalesce(i.line_items->0->>'type',i.line_items->0->>'kind','item')='item'
  THEN round((i.line_items->0->>'quantity')::numeric*(i.line_items->0->>'unit_price')::numeric,2)=i.subtotal ELSE false END
$$;
REVOKE ALL ON FUNCTION hub_supplier_invoice_terms(bigint) FROM PUBLIC;
-- Serialize both source rails on canonical ASN identity before accepting.
CREATE FUNCTION hub_material_asn_exclusive() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM wms_asns WHERE id=NEW.asn_id AND custody_id=NEW.custody_id FOR UPDATE;
 IF (TG_TABLE_NAME='hub_supplier_material_sources' AND EXISTS(SELECT 1 FROM hub_material_sources WHERE asn_id=NEW.asn_id))
 OR (TG_TABLE_NAME='hub_material_sources' AND EXISTS(SELECT 1 FROM hub_supplier_material_sources WHERE asn_id=NEW.asn_id))
 THEN RAISE EXCEPTION 'material ASN already bound' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_material_asn_exclusive BEFORE INSERT ON hub_material_sources FOR EACH ROW EXECUTE FUNCTION hub_material_asn_exclusive();
CREATE TRIGGER hub_supplier_asn_exclusive BEFORE INSERT ON hub_supplier_material_sources FOR EACH ROW EXECUTE FUNCTION hub_material_asn_exclusive();
CREATE FUNCTION hub_supplier_material_source_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_ops_lock_site(NEW.custody_id,NEW.payer_user_id,'merchant')
 OR NOT EXISTS(SELECT 1 FROM wms_merchant_scopes WHERE id=NEW.custody_id AND owner_id=NEW.payer_user_id)
 OR NOT EXISTS(SELECT 1 FROM hub_supplier_invoice_terms(NEW.invoice_id) t JOIN business_invoices i ON i.id=t.invoice_id
 WHERE t.supplier_user_id=NEW.supplier_user_id AND t.supplier_business_id=NEW.supplier_business_id
 AND t.quantity=NEW.quantity AND t.original_minor=NEW.original_minor AND t.invoice_digest=NEW.invoice_digest
 AND i.status IN ('sent','overdue') AND coalesce(i.amount_paid,0)=0 AND i.stripe_payment_intent_id IS NULL
 AND i.payment_proof_submitted_at IS NULL AND i.payment_proof_reference IS NULL AND i.payment_proof_attachment IS NULL
 AND NOT EXISTS(SELECT 1 FROM business_invoice_payment_links l WHERE l.invoice_id=i.id))
 OR EXISTS(SELECT 1 FROM oxsteed_credit_transactions t WHERE t.reference_type='business_invoice' AND t.reference_id=NEW.invoice_id::text AND t.transaction_type='purchase')
 OR NOT EXISTS(SELECT 1 FROM wms_asn_lines a JOIN wms_custody_items x ON x.id=a.sku_id AND x.custody_id=a.custody_id
 WHERE a.asn_id=NEW.asn_id AND a.custody_id=NEW.custody_id AND a.sku_id=NEW.sku_id AND a.expected=NEW.quantity AND a.extra=0 AND a.lot=NEW.lot AND x.base_uom='EA' AND x.track_lot AND NOT x.track_serial)
 OR (SELECT count(*) FROM wms_asn_lines WHERE asn_id=NEW.asn_id)<>1
 OR EXISTS(SELECT 1 FROM wms_lpns WHERE asn_id=NEW.asn_id)
 OR EXISTS(SELECT 1 FROM wms_reconciliations WHERE asn_id=NEW.asn_id)
 THEN RAISE EXCEPTION 'supplier material binding' USING ERRCODE='23514'; END IF;
 NEW.created_at:=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER hub_supplier_material_source_guard BEFORE INSERT ON hub_supplier_material_sources FOR EACH ROW EXECUTE FUNCTION hub_supplier_material_source_guard();
CREATE FUNCTION hub_supplier_material_attest_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hub_supplier_material_sources s JOIN hub_supplier_invoice_terms(s.invoice_id) t ON true JOIN business_invoices i ON i.id=s.invoice_id
 WHERE s.id=NEW.source_id AND s.supplier_user_id=NEW.supplier_user_id AND t.supplier_user_id=s.supplier_user_id
 AND t.invoice_digest=s.invoice_digest AND i.status IN ('sent','overdue') AND coalesce(i.amount_paid,0)=0)
 THEN RAISE EXCEPTION 'supplier material attestation' USING ERRCODE='23514'; END IF;
 NEW.attested_at:=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER hub_supplier_material_attest_guard BEFORE INSERT ON hub_supplier_material_attestations FOR EACH ROW EXECUTE FUNCTION hub_supplier_material_attest_guard();
-- Canonical exact posted journal evidence. Lock the purchase before a fresh
-- reversal check. Conversion quote and legs are immutable by existing rail.
CREATE FUNCTION hub_supplier_material_proof(source_ref uuid,payer uuid,conversion_ref uuid,purchase_ref uuid)
RETURNS TABLE(material_minor bigint,original_minor bigint,quote_id bigint,rate_numerator numeric,rate_denominator numeric,fee_minor bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v record;
BEGIN
 SELECT (c.source_amount_minor_units+c.fee_amount_minor_units)::bigint AS cost,c.target_amount_minor_units AS original,
 q.id AS qid,q.rate_numerator AS numerator,q.rate_denominator AS denominator,c.fee_amount_minor_units AS fee
 INTO v
 FROM hub_supplier_material_sources s
 JOIN hub_supplier_material_attestations a ON a.source_id=s.id AND a.supplier_user_id=s.supplier_user_id
 JOIN business_invoices i ON i.id=s.invoice_id AND i.status='paid' AND i.amount_paid=i.total
 JOIN hub_supplier_invoice_terms(s.invoice_id) terms ON terms.invoice_digest=s.invoice_digest AND terms.supplier_user_id=s.supplier_user_id
 JOIN oxsteed_credit_currency_conversions c ON c.id=conversion_ref AND c.customer_id=payer AND c.actor_user_id=payer AND c.status='posted'
 AND c.source_currency_code='HTG' AND c.target_currency_code='USD' AND c.target_amount_minor_units=s.original_minor
 AND c.idempotency_key='hub-supplier-fx:'||s.id::text AND c.metadata->>'hubSupplierSourceId'=s.id::text AND c.created_at>=a.attested_at
 JOIN oxsteed_credit_currency_quotes q ON q.id=c.quote_id AND q.customer_id=payer AND q.status='consumed'
 AND q.source_currency_code='HTG' AND q.target_currency_code='USD' AND q.target_amount_minor_units=s.original_minor
 AND q.source_amount_minor_units=c.source_amount_minor_units AND q.fee_amount_minor_units=c.fee_amount_minor_units
 JOIN oxsteed_credit_transactions p ON p.id=purchase_ref AND p.status='posted' AND p.transaction_type='purchase' AND p.currency_code='USD'
 AND p.amount_cents=s.original_minor AND p.actor_user_id=payer AND p.posted_at IS NOT NULL
 AND p.reference_type='business_invoice' AND p.reference_id=s.invoice_id::text AND p.idempotency_key='hub-supplier-pay:'||s.id::text AND p.metadata->>'hubSupplierSourceId'=s.id::text
 JOIN oxsteed_credit_accounts wallet ON wallet.id=p.debit_account_id AND wallet.account_type='customer_wallet' AND wallet.customer_id=payer AND wallet.currency_code='USD'
 JOIN oxsteed_credit_accounts payable ON payable.id=p.credit_account_id AND payable.account_type='partner_payable' AND payable.partner_id=p.partner_id AND payable.currency_code='USD'
 JOIN credit_participants cp ON cp.partner_id=p.partner_id AND cp.participant_type='invoice_seller' AND cp.business_id=s.supplier_business_id
 JOIN oxsteed_credit_transactions d ON d.id=c.debit_transaction_id AND d.status='posted' AND d.transaction_type='conversion_debit' AND d.actor_user_id=payer AND d.reference_type='currency_conversion' AND d.reference_id=c.id::text AND d.posted_at IS NOT NULL
 AND d.amount_cents=c.source_amount_minor_units AND d.currency_code='HTG'
 JOIN oxsteed_credit_transactions cr ON cr.id=c.credit_transaction_id AND cr.status='posted' AND cr.transaction_type='conversion_credit' AND cr.reference_type='currency_conversion' AND cr.reference_id=c.id::text AND cr.posted_at IS NOT NULL
 AND cr.amount_cents=c.target_amount_minor_units AND cr.currency_code='USD' AND cr.credit_account_id=wallet.id
 JOIN oxsteed_credit_accounts htg ON htg.id=d.debit_account_id AND htg.account_type='customer_wallet' AND htg.customer_id=payer AND htg.currency_code='HTG'
 WHERE s.id=source_ref AND s.payer_user_id=payer
 AND (c.fee_amount_minor_units=0 AND c.fee_transaction_id IS NULL OR c.fee_amount_minor_units>0 AND EXISTS(
 SELECT 1 FROM oxsteed_credit_transactions f WHERE f.id=c.fee_transaction_id AND f.status='posted' AND f.transaction_type='conversion_fee' AND f.currency_code='HTG' AND f.amount_cents=c.fee_amount_minor_units AND f.debit_account_id=htg.id AND f.actor_user_id=payer AND f.reference_type='currency_conversion' AND f.reference_id=c.id::text AND f.posted_at IS NOT NULL))
 AND (SELECT count(*) FROM oxsteed_credit_transactions x WHERE x.reference_type='business_invoice' AND x.reference_id=s.invoice_id::text AND x.transaction_type='purchase' AND x.status='posted')=1
 AND (SELECT count(*) FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=p.id)=2
 AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=p.id AND e.account_id=p.debit_account_id AND e.entry_side='debit' AND e.amount_cents=p.amount_cents)
 AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=p.id AND e.account_id=p.credit_account_id AND e.entry_side='credit' AND e.amount_cents=p.amount_cents)
 FOR SHARE OF p,i;
 IF NOT FOUND THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM oxsteed_credit_transactions r WHERE r.status='posted' AND r.transaction_type IN ('refund','chargeback') AND r.reference_id=purchase_ref::text) THEN RETURN; END IF;
 RETURN QUERY SELECT v.cost,v.original,v.qid,v.numerator,v.denominator,v.fee;
END $$;
REVOKE ALL ON FUNCTION hub_supplier_material_proof(uuid,uuid,uuid,uuid) FROM PUBLIC;
CREATE FUNCTION hub_supplier_material_funding_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE owner uuid;
BEGIN
 SELECT payer_user_id INTO STRICT owner FROM hub_supplier_material_sources WHERE id=NEW.source_id;
 IF NOT EXISTS(SELECT 1 FROM hub_supplier_material_proof(NEW.source_id,owner,NEW.conversion_id,NEW.purchase_id))
 THEN RAISE EXCEPTION 'supplier material payment evidence' USING ERRCODE='23514'; END IF;
 NEW.funded_at:=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER hub_supplier_material_funding_guard BEFORE INSERT ON hub_supplier_material_funding FOR EACH ROW EXECUTE FUNCTION hub_supplier_material_funding_guard();
CREATE FUNCTION hub_supplier_material_allocation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s hub_supplier_material_sources%ROWTYPE;
BEGIN
 SELECT * INTO STRICT s FROM hub_supplier_material_sources WHERE id=NEW.source_id AND custody_id=NEW.custody_id FOR SHARE;
 IF NEW.operator_user_id IN (s.payer_user_id,s.supplier_user_id)
 OR NOT EXISTS(SELECT 1 FROM hub_supplier_material_attestations a WHERE a.source_id=s.id AND a.package_digest=NEW.package_digest)
 OR NOT hub_ops_lock_site(NEW.custody_id,NEW.operator_user_id,'operator')
 OR NOT EXISTS(SELECT 1 FROM hub_supplier_material_funding f JOIN hub_supplier_material_proof(s.id,s.payer_user_id,f.conversion_id,f.purchase_id) p ON true WHERE f.source_id=s.id)
 OR NOT EXISTS(SELECT 1 FROM wms_receipt_lines r
 JOIN wms_lpns l ON l.id=r.lpn_id AND l.custody_id=r.custody_id AND l.receipt_id=r.operation_id AND l.asn_id=s.asn_id
 JOIN hub_ops_intakes i ON i.lpn_id=l.id AND i.custody_id=l.custody_id
 JOIN wms_operations op ON op.id=r.operation_id AND op.custody_id=r.custody_id AND op.kind='receive' AND op.created_at>=s.created_at
 JOIN wms_movements m ON m.id=op.id AND m.lpn_id=l.id AND m.custody_id=r.custody_id AND m.kind='receive'
 JOIN wms_reconciliations q ON q.asn_id=l.asn_id AND q.custody_id=l.custody_id AND q.outcome='exact'
 WHERE r.id=NEW.line_id AND r.lpn_id=NEW.lpn_id AND r.custody_id=s.custody_id AND r.sku_id=s.sku_id AND r.book_delta=s.quantity AND r.lot=s.lot)
 OR (SELECT count(*) FROM wms_lpns l JOIN wms_receipt_lines r ON r.lpn_id=l.id AND r.custody_id=l.custody_id WHERE l.asn_id=s.asn_id)<>1
 THEN RAISE EXCEPTION 'supplier material exact receipt required' USING ERRCODE='23514'; END IF;
 NEW.confirmed_at:=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER hub_supplier_material_allocation_guard BEFORE INSERT ON hub_supplier_material_allocations FOR EACH ROW EXECUTE FUNCTION hub_supplier_material_allocation_guard();
CREATE TRIGGER hub_supplier_material_sources_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_supplier_material_sources FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_supplier_material_attestations_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_supplier_material_attestations FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_supplier_material_funding_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_supplier_material_funding FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_supplier_material_allocations_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_supplier_material_allocations FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
-- Trigger execution is implicit on authorized writes, not a public-call
-- capability. Keep least-privilege warehouse runtime profiles closed.
REVOKE ALL ON FUNCTION hub_supplier_invoice_digest(business_invoices) FROM PUBLIC;
REVOKE ALL ON FUNCTION hub_material_asn_exclusive() FROM PUBLIC;
REVOKE ALL ON FUNCTION hub_supplier_material_source_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION hub_supplier_material_attest_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION hub_supplier_material_funding_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION hub_supplier_material_allocation_guard() FROM PUBLIC;
