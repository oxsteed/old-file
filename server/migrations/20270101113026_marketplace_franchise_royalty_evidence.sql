-- Immutable terms for the exact paid Marketplace order. Existing historical
-- royalties are never recomputed using today's territory/rates. Refund
-- evidence holds the accrual for review; it does not fabricate a debit or
-- transfer, or change the append-only original ledger.
CREATE TABLE marketplace_franchise_royalty_evidence (
 order_id BIGINT PRIMARY KEY REFERENCES marketplace_orders(id) ON DELETE CASCADE,
 agreement_id UUID REFERENCES franchise_agreements(id) ON DELETE SET NULL,
 application_id UUID REFERENCES franchise_applications(id) ON DELETE SET NULL,
 owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
 gross_minor BIGINT NOT NULL CHECK(gross_minor>=0),
 currency_code CHAR(3) NOT NULL CHECK(currency_code='USD'),
 royalty_bps INTEGER CHECK(royalty_bps BETWEEN 0 AND 10000),
 marketing_bps INTEGER CHECK(marketing_bps BETWEEN 0 AND 10000),
 royalty_minor BIGINT CHECK(royalty_minor>=0),
 marketing_minor BIGINT CHECK(marketing_minor>=0),
 terms_digest TEXT CHECK(terms_digest IS NULL OR terms_digest ~ '^[a-f0-9]{64}$'),
 state TEXT NOT NULL CHECK(state IN('pending','accrued','not_applicable','review_required')),
 review_reason TEXT CHECK(review_reason IN('territory_not_matched','agreement_terms_unverified','currency_mismatch','canonical_write_failed','historical_refund_review','territory_read_failed')),
 refunded_card_minor BIGINT NOT NULL DEFAULT 0 CHECK(refunded_card_minor>=0),
 refund_review_required BOOLEAN NOT NULL DEFAULT FALSE,
 order_refunded_status BOOLEAN NOT NULL DEFAULT FALSE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX marketplace_franchise_royalty_review ON marketplace_franchise_royalty_evidence(updated_at,order_id) WHERE state='review_required' OR refund_review_required;
CREATE FUNCTION marketplace_franchise_royalty_evidence_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.order_id,NEW.gross_minor,NEW.currency_code,NEW.royalty_bps,NEW.marketing_bps,NEW.royalty_minor,NEW.marketing_minor,NEW.terms_digest,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.order_id,OLD.gross_minor,OLD.currency_code,OLD.royalty_bps,OLD.marketing_bps,OLD.royalty_minor,OLD.marketing_minor,OLD.terms_digest,OLD.created_at)
   OR (NEW.agreement_id IS NOT NULL AND NEW.agreement_id IS DISTINCT FROM OLD.agreement_id)
   OR (NEW.application_id IS NOT NULL AND NEW.application_id IS DISTINCT FROM OLD.application_id)
   OR (NEW.owner_user_id IS NOT NULL AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id)
   OR (NEW.state<>OLD.state AND NOT (OLD.state='pending' AND NEW.state IN('accrued','review_required')))
   OR (NEW.review_reason IS DISTINCT FROM OLD.review_reason AND NOT (OLD.state='pending' AND NEW.state='review_required'))
   OR NEW.refunded_card_minor<OLD.refunded_card_minor
   OR (OLD.refund_review_required AND NOT NEW.refund_review_required)
   OR (OLD.order_refunded_status AND NOT NEW.order_refunded_status) THEN
  RAISE EXCEPTION 'Marketplace royalty evidence is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_franchise_royalty_evidence_protection BEFORE UPDATE ON marketplace_franchise_royalty_evidence
 FOR EACH ROW EXECUTE FUNCTION marketplace_franchise_royalty_evidence_immutable();


-- Restrict only Marketplace royalty entries, leaving all other existing
-- ledger writers and restaurant/job/Direct royalties untouched. Old images
-- cannot post an unpinned rate/owner after a new order transitions.
CREATE FUNCTION marketplace_franchise_royalty_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF COALESCE(NEW.type,NEW.source_type)='franchise_royalty' AND (NEW.metadata->>'source_type'='marketplace_sale' OR NEW.idempotency_key LIKE 'franchise-royalty:marketplace_sale:%') THEN
  IF NOT EXISTS(SELECT 1 FROM marketplace_franchise_royalty_evidence e JOIN marketplace_orders o ON o.id=e.order_id
   JOIN franchise_agreements a ON a.id=e.agreement_id AND a.application_id=e.application_id
   JOIN franchise_applications f ON f.id=e.application_id AND f.owner_user_id=e.owner_user_id AND f.status='launched'
   WHERE e.order_id::text=NEW.metadata->>'source_id' AND e.state='pending' AND NOT e.refund_review_required
    AND a.currency='USD' AND a.royalty_bps=e.royalty_bps AND COALESCE(a.marketing_fee_bps,0)=e.marketing_bps AND a.agreement_version IS NOT NULL AND a.signed_at IS NOT NULL AND a.countersigned_at IS NOT NULL
    AND o.status='paid' AND o.currency_code='USD' AND o.total_cents=e.gross_minor AND o.hub_marketplace_order_id IS NULL AND o.payment_method IS DISTINCT FROM 'manual_direct'
    AND EXISTS(SELECT 1 FROM marketplace_transactions t WHERE t.order_id=o.id AND t.status='succeeded' AND lower(t.currency)='usd' AND COALESCE(t.refunded_amount_cents,0)=0 AND t.amount_cents=o.total_cents-COALESCE(o.bonus_paid_minor,0)-COALESCE(o.credit_paid_minor,0))
    AND e.royalty_minor=floor((e.gross_minor::numeric*e.royalty_bps+5000)/10000)
    AND e.royalty_bps::text=NEW.metadata->>'royalty_bps' AND e.gross_minor::text=NEW.metadata->>'gross_cents'
    AND NEW.metadata->>'source_type'='marketplace_sale' AND e.owner_user_id=NEW.user_id AND e.royalty_minor=NEW.amount_cents AND lower(NEW.currency)='usd'
    AND e.agreement_id::text=NEW.metadata->>'agreement_id' AND e.application_id::text=NEW.metadata->>'application_id'
    AND e.terms_digest=NEW.metadata->>'terms_digest' AND NEW.idempotency_key='franchise-royalty:marketplace_sale:'||e.order_id::text) THEN
   RAISE EXCEPTION 'Pinned Marketplace royalty evidence required' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_franchise_royalty_ledger_guard BEFORE INSERT ON platform_ledger
 FOR EACH ROW EXECUTE FUNCTION marketplace_franchise_royalty_guard();

CREATE FUNCTION marketplace_franchise_marketing_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.source_type='marketplace_sale' AND NOT EXISTS(SELECT 1 FROM marketplace_franchise_royalty_evidence e JOIN marketplace_orders o ON o.id=e.order_id
   JOIN franchise_agreements a ON a.id=e.agreement_id AND a.application_id=e.application_id
   JOIN franchise_applications f ON f.id=e.application_id AND f.owner_user_id=e.owner_user_id AND f.status='launched'
   WHERE e.order_id::text=NEW.source_id AND e.state='pending' AND NOT e.refund_review_required
    AND a.currency='USD' AND a.royalty_bps=e.royalty_bps AND COALESCE(a.marketing_fee_bps,0)=e.marketing_bps AND a.agreement_version IS NOT NULL AND a.signed_at IS NOT NULL AND a.countersigned_at IS NOT NULL
    AND o.status='paid' AND o.total_cents=e.gross_minor AND o.currency_code='USD' AND o.hub_marketplace_order_id IS NULL AND o.payment_method IS DISTINCT FROM 'manual_direct'
    AND EXISTS(SELECT 1 FROM marketplace_transactions t WHERE t.order_id=o.id AND t.status='succeeded' AND lower(t.currency)='usd' AND COALESCE(t.refunded_amount_cents,0)=0 AND t.amount_cents=o.total_cents-COALESCE(o.bonus_paid_minor,0)-COALESCE(o.credit_paid_minor,0))
    AND e.marketing_minor=floor((e.gross_minor::numeric*e.marketing_bps+5000)/10000)
    AND e.agreement_id=NEW.agreement_id AND e.marketing_minor=NEW.marketing_cents) THEN
  RAISE EXCEPTION 'Pinned Marketplace marketing fee evidence required' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_franchise_marketing_fee_guard BEFORE INSERT ON franchise_marketing_fee_accruals
 FOR EACH ROW EXECUTE FUNCTION marketplace_franchise_marketing_guard();

-- Both card/refund-webhook and wallet-only return paths stamp existing
-- canonical evidence. No inferred refund allocation or signed clawback.
CREATE FUNCTION marketplace_franchise_refund_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE oid BIGINT; o marketplace_orders%ROWTYPE; returned BIGINT;
BEGIN
 IF TG_TABLE_NAME='marketplace_transactions' THEN
  IF COALESCE(NEW.refunded_amount_cents,0)<=COALESCE(OLD.refunded_amount_cents,0) THEN RETURN NEW; END IF;
  oid:=NEW.order_id;
 ELSE
  IF NEW.status<>'refunded' OR OLD.status='refunded' THEN RETURN NEW; END IF;
  oid:=NEW.id;
 END IF;
 SELECT * INTO o FROM marketplace_orders WHERE id=oid;
 IF NOT FOUND OR UPPER(o.currency_code) IS DISTINCT FROM 'USD' THEN RETURN NEW; END IF;
 SELECT COALESCE(SUM(refunded_amount_cents),0)::bigint INTO returned FROM marketplace_transactions WHERE order_id=oid;
 UPDATE marketplace_franchise_royalty_evidence SET
  refunded_card_minor=GREATEST(refunded_card_minor,returned),
  refund_review_required=TRUE,
  order_refunded_status=order_refunded_status OR o.status='refunded',updated_at=NOW()
 WHERE order_id=oid AND state<>'not_applicable';
 IF NOT FOUND AND NOT EXISTS(SELECT 1 FROM marketplace_franchise_royalty_evidence WHERE order_id=oid) AND (
  EXISTS(SELECT 1 FROM platform_ledger WHERE idempotency_key='franchise-royalty:marketplace_sale:'||oid::text)
  OR EXISTS(SELECT 1 FROM franchise_marketing_fee_accruals WHERE source_type='marketplace_sale' AND source_id=oid::text)
 ) THEN
  INSERT INTO marketplace_franchise_royalty_evidence(order_id,gross_minor,currency_code,state,review_reason,refunded_card_minor,refund_review_required,order_refunded_status)
  VALUES(oid,o.total_cents,'USD','review_required','historical_refund_review',returned,TRUE,o.status='refunded') ON CONFLICT(order_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_franchise_card_refund_review AFTER UPDATE OF refunded_amount_cents ON marketplace_transactions
 FOR EACH ROW EXECUTE FUNCTION marketplace_franchise_refund_review();
CREATE TRIGGER marketplace_franchise_order_refund_review AFTER UPDATE OF status ON marketplace_orders
 FOR EACH ROW EXECUTE FUNCTION marketplace_franchise_refund_review();
