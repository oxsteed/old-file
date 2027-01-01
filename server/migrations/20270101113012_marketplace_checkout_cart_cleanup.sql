-- A checkout owns only the cart row that was actually purchased. The opaque
-- row id is retained even when that cart row is removed/replaced while paying.
ALTER TABLE marketplace_order_items ADD COLUMN IF NOT EXISTS checkout_cart_item_id UUID;
ALTER TABLE marketplace_orders ADD COLUMN IF NOT EXISTS checkout_cart_cleaned_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS marketplace_checkout_cart_item_unique
 ON marketplace_order_items(order_id, checkout_cart_item_id)
 WHERE checkout_cart_item_id IS NOT NULL;
