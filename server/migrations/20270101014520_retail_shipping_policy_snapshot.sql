-- Existing order amounts remain authoritative; only new retail shipping
-- orders receive the exact operational policy version (0 = legacy).
ALTER TABLE marketplace_orders ADD COLUMN shipping_policy_version integer
 CHECK (shipping_policy_version IS NULL OR shipping_policy_version >= 0);
CREATE FUNCTION protect_marketplace_shipping_policy_snapshot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.shipping_policy_version IS NOT NULL AND
   (NEW.shipping_policy_version IS DISTINCT FROM OLD.shipping_policy_version OR NEW.shipping_cents IS DISTINCT FROM OLD.shipping_cents)
 THEN RAISE EXCEPTION 'Accepted retail shipping price is immutable' USING ERRCODE='23514'; END IF;
 IF OLD.shipping_policy_version IS NULL AND NEW.shipping_policy_version IS NOT NULL
 THEN RAISE EXCEPTION 'Historical retail shipping policy cannot be reconstructed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_marketplace_shipping_policy_snapshot
 BEFORE UPDATE OF shipping_policy_version,shipping_cents ON marketplace_orders
 FOR EACH ROW EXECUTE FUNCTION protect_marketplace_shipping_policy_snapshot();
