-- Exact approved-material checkout ownership. Only an explicit payer
-- creates a separate cart. Source share/review deletion must not erase a
-- completed order link or grant another payer access.
CREATE TABLE marketplace_shared_cart_checkouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  approval_id UUID UNIQUE REFERENCES cart_approvals(id) ON DELETE SET NULL,
  shared_cart_id UUID REFERENCES shared_carts(id) ON DELETE SET NULL,
  source_cart_id UUID REFERENCES shopping_carts(id) ON DELETE SET NULL,
  payer_cart_id UUID UNIQUE REFERENCES shopping_carts(id) ON DELETE SET NULL,
  job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
  customer_id UUID NOT NULL REFERENCES users(id),
  helper_id UUID NOT NULL REFERENCES users(id),
  payer_id UUID NOT NULL REFERENCES users(id),
  review_revision TEXT NOT NULL CHECK (review_revision ~ '^[0-9a-f]{64}$'),
  order_id BIGINT UNIQUE REFERENCES marketplace_orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (customer_id<>helper_id AND payer_id IN(customer_id,helper_id)),
  CHECK (source_cart_id IS NULL OR payer_cart_id IS NULL OR source_cart_id<>payer_cart_id)
);
CREATE INDEX marketplace_shared_cart_checkouts_job ON marketplace_shared_cart_checkouts(job_id);
-- Old web images cannot create an order from a new payer clone without
-- the new validation path. Existing pending/completed orders are untouched.
CREATE FUNCTION marketplace_reviewed_cart_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h marketplace_shared_cart_checkouts%ROWTYPE;
BEGIN
  IF NEW.cart_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO h FROM marketplace_shared_cart_checkouts WHERE payer_cart_id=NEW.cart_id FOR UPDATE;
  IF FOUND THEN
    IF h.payer_id<>NEW.customer_id OR h.approval_id IS NULL OR h.source_cart_id IS NULL OR h.shared_cart_id IS NULL
      OR current_setting('oxsteed.approved_cart_checkout',true) IS DISTINCT FROM h.id::text
      OR NOT EXISTS(SELECT 1 FROM cart_approvals a JOIN shared_carts s ON s.id=a.shared_cart_id
        WHERE a.id=h.approval_id AND a.review_revision=h.review_revision AND a.status='approved'
          AND a.customer_id=h.customer_id AND a.cart_id=h.source_cart_id AND s.id=h.shared_cart_id
          AND s.customer_id=h.customer_id AND s.shared_by=h.helper_id
          AND (s.expires_at IS NULL OR s.expires_at>NOW())) THEN
      RAISE EXCEPTION 'Approved materials checkout scope required' USING ERRCODE='23514';
    END IF;
    IF h.order_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM marketplace_orders o
         WHERE o.id=h.order_id AND o.status='cancelled'
           AND NOT EXISTS(SELECT 1 FROM marketplace_transactions t WHERE t.order_id=o.id AND t.status<>'canceled')) THEN
      RAISE EXCEPTION 'Approved materials already have a purchase' USING ERRCODE='23514';
    END IF;
  ELSIF EXISTS(SELECT 1 FROM shared_carts s WHERE s.cart_id=NEW.cart_id AND s.customer_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Use the explicit reviewed payer cart' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER marketplace_reviewed_cart_order_insert BEFORE INSERT ON marketplace_orders
FOR EACH ROW EXECUTE FUNCTION marketplace_reviewed_cart_order_guard();

-- A creator may explicitly bind an owned digital Marketplace listing to
-- one one-time API product. A retail payment does not create a provider
-- subscription and no legacy purchase is inferred or backfilled.
ALTER TABLE api_products ADD COLUMN marketplace_product_id UUID UNIQUE REFERENCES marketplace_products(id) ON DELETE RESTRICT;
CREATE FUNCTION marketplace_api_product_binding_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.marketplace_product_id IS DISTINCT FROM OLD.marketplace_product_id THEN
    RAISE EXCEPTION 'Digital listing binding is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.marketplace_product_id IS NOT NULL AND (NEW.pricing_type<>'one_time' OR NOT EXISTS(
    SELECT 1 FROM marketplace_products p JOIN businesses b ON b.id=p.source_business_id
      JOIN business_products bp ON bp.id=p.business_product_id AND bp.business_id=b.id AND bp.marketplace_product_id=p.id
     WHERE p.id=NEW.marketplace_product_id AND p.source='business' AND p.is_digital AND b.user_id=NEW.creator_id
       AND b.is_active AND bp.deleted_at IS NULL
  )) THEN RAISE EXCEPTION 'Owned digital listing required' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER marketplace_api_product_binding BEFORE INSERT OR UPDATE OF marketplace_product_id,creator_id,pricing_type ON api_products
FOR EACH ROW EXECUTE FUNCTION marketplace_api_product_binding_guard();
CREATE TABLE api_product_marketplace_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  api_product_id BIGINT NOT NULL REFERENCES api_products(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_item_id BIGINT NOT NULL UNIQUE REFERENCES marketplace_order_items(id) ON DELETE RESTRICT,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX api_product_marketplace_entitlements_owner ON api_product_marketplace_entitlements(api_product_id,customer_id);

-- The previous route inserted a fictional recurring record without a
-- provider subscription. Old-image execution of that same write is
-- refused; existing records are retained for reconciliation.
CREATE FUNCTION marketplace_require_provider_subscription() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.subscription_id IS NULL OR btrim(NEW.subscription_id)='' THEN
    RAISE EXCEPTION 'Provider subscription evidence required' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER marketplace_api_subscription_provider BEFORE INSERT ON api_product_subscriptions
FOR EACH ROW EXECUTE FUNCTION marketplace_require_provider_subscription();
