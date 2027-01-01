-- Reviewable, explicit proposals only. The existing zero-fee commerce
-- policy and canonical Credit settlement contract are not changed.
-- No proposed or accepted preview can authorize a payment or fee journal.
CREATE TABLE hub_merchant_fee_proposals (
 id uuid PRIMARY KEY,
 custody_id uuid NOT NULL REFERENCES hub_commerce_sites(custody_id),
 seller_business_id integer NOT NULL REFERENCES businesses(id),
 merchant_user_id uuid NOT NULL REFERENCES users(id),
 revision integer NOT NULL CHECK(revision>0),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 1 AND 9999),
 currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
 fee_basis text NOT NULL DEFAULT 'item_subtotal_excluding_tax_shipping' CHECK(fee_basis='item_subtotal_excluding_tax_shipping'),
 rounding_mode text NOT NULL DEFAULT 'floor_minor' CHECK(rounding_mode='floor_minor'),
 tax_treatment text NOT NULL CHECK(tax_treatment='proposed_rate_includes_applicable_fee_tax'),
 posting_status text NOT NULL DEFAULT 'pending_signed_reversal_and_settlement' CHECK(posting_status='pending_signed_reversal_and_settlement'),
 digest bytea NOT NULL CHECK(octet_length(digest)=32),
 offered_by uuid NOT NULL REFERENCES users(id),
 offered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decision text NOT NULL DEFAULT 'offered' CHECK(decision IN ('offered','accepted_preview_only','declined')),
 decided_by uuid REFERENCES users(id),
 decided_at timestamptz,
 CHECK((decision='offered')=(decided_by IS NULL AND decided_at IS NULL)),
 CHECK(decision='offered' OR (decided_by=merchant_user_id AND decided_at>=offered_at)),
 CHECK(offered_by<>merchant_user_id),
 UNIQUE(custody_id,revision),UNIQUE(id,custody_id)
);
CREATE TABLE hub_merchant_fee_previews (
 id uuid PRIMARY KEY,
 proposal_id uuid NOT NULL,
 custody_id uuid NOT NULL,
 marketplace_product_id uuid NOT NULL REFERENCES marketplace_products(id),
 offer_id uuid NOT NULL REFERENCES wms_commerce_offers(id),
 merchant_user_id uuid NOT NULL REFERENCES users(id),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
 unit_minor bigint NOT NULL CHECK(unit_minor>0),
 subtotal_minor bigint NOT NULL CHECK(subtotal_minor=quantity*unit_minor AND subtotal_minor<=2147483647),
 buyer_tax_minor bigint NOT NULL CHECK(buyer_tax_minor>=0 AND subtotal_minor+buyer_tax_minor<=2147483647),
 buyer_tax_rate_bps integer NOT NULL CHECK(buyer_tax_rate_bps BETWEEN 0 AND 10000),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 1 AND 9999),
 proposed_fee_minor bigint NOT NULL CHECK(proposed_fee_minor=floor(subtotal_minor::numeric*rate_bps/10000) AND proposed_fee_minor<subtotal_minor),
 actual_fee_minor bigint NOT NULL DEFAULT 0 CHECK(actual_fee_minor=0),
 currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(proposal_id,custody_id) REFERENCES hub_merchant_fee_proposals(id,custody_id)
);
CREATE INDEX hub_fee_proposal_merchant ON hub_merchant_fee_proposals(merchant_user_id,custody_id,revision DESC);
CREATE INDEX hub_fee_preview_merchant ON hub_merchant_fee_previews(merchant_user_id,created_at DESC);
-- Serialize policy revisions, require exact currently approved custody and
-- verified independent administrator, and pin all terms to the digest.
CREATE FUNCTION hub_fee_proposal_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE owner_id uuid; operator_owner uuid;
BEGIN
 PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id FOR UPDATE;
 SELECT b.user_id,op.user_id INTO owner_id,operator_owner
 FROM hub_commerce_sites s JOIN hub_ops_sites h ON h.custody_id=s.custody_id AND h.enabled AND h.approved_at IS NOT NULL
 JOIN wms_custodies c ON c.id=s.custody_id AND c.active
 JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.owner_kind='merchant'
 JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
 JOIN users u ON u.id=b.user_id AND u.is_active AND u.deleted_at IS NULL AND u.country='HT' AND NOT coalesce(u.is_banned,false)
 JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
 JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
 JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='HT'
 WHERE s.custody_id=NEW.custody_id AND s.enabled AND s.approved_at IS NOT NULL AND b.id=NEW.seller_business_id
 FOR SHARE OF s,h,c,cl,b,u,t,op,w;
 IF NOT FOUND OR owner_id IS DISTINCT FROM NEW.merchant_user_id THEN RAISE EXCEPTION 'Hub merchant proposal scope changed' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.decision<>'offered' OR NEW.offered_by IN (owner_id,operator_owner)
   OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.offered_by AND u.role='super_admin' AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false))
   OR EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=NEW.custody_id AND a.user_id=NEW.offered_by)
   OR NEW.revision<>(SELECT coalesce(max(revision),0)+1 FROM hub_merchant_fee_proposals WHERE custody_id=NEW.custody_id)
   OR NEW.digest<>sha256(convert_to(concat_ws('|',NEW.id::text,NEW.custody_id::text,NEW.seller_business_id::text,NEW.merchant_user_id::text,NEW.revision::text,NEW.rate_bps::text,NEW.currency_code,NEW.fee_basis,NEW.rounding_mode,NEW.tax_treatment,NEW.posting_status),'UTF8'))
  THEN RAISE EXCEPTION 'Invalid reviewed Hub fee proposal' USING ERRCODE='23514';END IF;
 ELSE
  IF (to_jsonb(OLD)-ARRAY['decision','decided_by','decided_at'])<>(to_jsonb(NEW)-ARRAY['decision','decided_by','decided_at'])
    OR OLD.decision<>'offered' OR NEW.decision NOT IN ('accepted_preview_only','declined')
    OR NEW.decided_by IS DISTINCT FROM owner_id OR NEW.decided_at IS NULL
    OR NEW.revision<>(SELECT max(revision) FROM hub_merchant_fee_proposals WHERE custody_id=NEW.custody_id)
  THEN RAISE EXCEPTION 'Hub fee proposal decision is immutable or stale' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_fee_proposal_guard BEFORE INSERT OR UPDATE ON hub_merchant_fee_proposals FOR EACH ROW EXECUTE FUNCTION hub_fee_proposal_guard();
CREATE TRIGGER hub_fee_proposal_history BEFORE DELETE OR TRUNCATE ON hub_merchant_fee_proposals FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE FUNCTION hub_fee_preview_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM hub_merchant_fee_proposals p JOIN hub_marketplace_catalog c ON c.custody_id=p.custody_id
 JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.is_active AND m.source='hub_wms'
 JOIN hub_ops_sites h ON h.custody_id=p.custody_id AND h.enabled AND h.approved_at IS NOT NULL
 WHERE p.id=NEW.proposal_id AND p.custody_id=NEW.custody_id AND p.merchant_user_id=NEW.merchant_user_id
 AND p.decision IN ('offered','accepted_preview_only') AND p.rate_bps=NEW.rate_bps
 AND p.revision=(SELECT max(revision) FROM hub_merchant_fee_proposals WHERE custody_id=p.custody_id)
 AND c.merchant_user_id=NEW.merchant_user_id AND c.seller_business_id=p.seller_business_id
 AND c.marketplace_product_id=NEW.marketplace_product_id AND c.offer_id=NEW.offer_id
 AND c.unit_minor=NEW.unit_minor AND c.currency='HTG')
 THEN RAISE EXCEPTION 'Hub fee preview terms changed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_fee_preview_guard BEFORE INSERT ON hub_merchant_fee_previews FOR EACH ROW EXECUTE FUNCTION hub_fee_preview_guard();
CREATE TRIGGER hub_fee_preview_history BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_merchant_fee_previews FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
-- Even accepted proposals cannot be applied to financial attempts. Existing
-- commerce orders already enforce fee_bps=0; pin the associated financial
-- columns too until signed reversal/settlement exists.
ALTER TABLE hub_financial_orders ADD CONSTRAINT hub_financial_orders_zero_fee_pending
 CHECK(fee_bps=0 AND fee_minor=0 AND fee_state='not_due' AND fee_transaction_id IS NULL);
REVOKE ALL ON FUNCTION hub_fee_proposal_guard(),hub_fee_preview_guard() FROM PUBLIC;
