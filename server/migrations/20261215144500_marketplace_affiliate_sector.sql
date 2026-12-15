-- Sector audit 2026-12-15 (MK-02/MK-04, AFF-01/AFF-03): marketplace
-- stock reservations, fulfillment choice with pickup, referrer
-- attribution kinds, and idempotent affiliate click conversions.
-- Additive and idempotent; no applied migration is edited and no
-- ledger row is rewritten. The one backfill below only labels
-- existing commissions by who was attributed (buyer vs referrer);
-- it changes no amount, status, or payout link.

-- MK-04: how the buyer receives the order. Existing orders predate
-- the choice and keep the historical default; new checkout requires
-- an explicit shipping address or pickup choice in the controller.
ALTER TABLE marketplace_orders
  ADD COLUMN IF NOT EXISTS fulfillment_method TEXT NOT NULL DEFAULT 'shipping',
  ADD COLUMN IF NOT EXISTS pickup_code VARCHAR(12),
  ADD COLUMN IF NOT EXISTS pickup_window_start TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pickup_window_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pickup_ready_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'marketplace_orders_fulfillment_method_check'
       AND conrelid = 'marketplace_orders'::regclass
  ) THEN
    ALTER TABLE marketplace_orders
      ADD CONSTRAINT marketplace_orders_fulfillment_method_check
      CHECK (fulfillment_method IN ('shipping', 'pickup'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'marketplace_orders_pickup_window_check'
       AND conrelid = 'marketplace_orders'::regclass
  ) THEN
    ALTER TABLE marketplace_orders
      ADD CONSTRAINT marketplace_orders_pickup_window_check
      CHECK (
        (pickup_window_start IS NULL AND pickup_window_end IS NULL)
        OR (pickup_window_start IS NOT NULL AND pickup_window_end IS NOT NULL
            AND pickup_window_end > pickup_window_start)
      );
  END IF;
END $$;

-- MK-02: one reservation row per (order, product). The row is the
-- idempotency anchor for reserve/commit/release: only a row still in
-- 'reserved' can move, so a retried confirm or cancel can never
-- decrement or release the same units twice.
CREATE TABLE IF NOT EXISTS marketplace_stock_reservations (
  order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES marketplace_products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'committed', 'released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_stock_reservations_status
  ON marketplace_stock_reservations(status, created_at);

-- AFF-01: the checkout attribution snapshot names its kind. New
-- lines are 'referrer' (a partner other than the buyer) or NULL (no
-- attribution). Buyer-attributed lines from before this change are
-- labelled 'legacy_buyer_rebate' so they read as rebate history and
-- are never payable as referrer commissions.
ALTER TABLE marketplace_order_items
  ADD COLUMN IF NOT EXISTS attribution_kind TEXT,
  ADD COLUMN IF NOT EXISTS referral_link_id BIGINT
    REFERENCES affiliate_referral_links(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'marketplace_order_items_attribution_kind_check'
       AND conrelid = 'marketplace_order_items'::regclass
  ) THEN
    ALTER TABLE marketplace_order_items
      ADD CONSTRAINT marketplace_order_items_attribution_kind_check
      CHECK (attribution_kind IS NULL
             OR attribution_kind IN ('referrer', 'legacy_buyer_rebate'));
  END IF;
END $$;

UPDATE marketplace_order_items oi
   SET attribution_kind = 'legacy_buyer_rebate'
  FROM marketplace_orders mo
 WHERE mo.id = oi.order_id
   AND oi.affiliate_program_id IS NOT NULL
   AND oi.affiliate_helper_id IS NOT NULL
   AND oi.affiliate_helper_id = mo.customer_id
   AND oi.attribution_kind IS NULL;

UPDATE marketplace_order_items oi
   SET attribution_kind = 'referrer'
  FROM marketplace_orders mo
 WHERE mo.id = oi.order_id
   AND oi.affiliate_program_id IS NOT NULL
   AND oi.affiliate_helper_id IS NOT NULL
   AND oi.affiliate_helper_id <> mo.customer_id
   AND oi.attribution_kind IS NULL;

-- AFF-01: commissions carry the same label. The backfill joins the
-- order and the program owner: a commission whose program owner is
-- the buyer is legacy rebate history, anything else is referrer.
ALTER TABLE affiliate_commissions
  ADD COLUMN IF NOT EXISTS attribution_kind TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'affiliate_commissions_attribution_kind_check'
       AND conrelid = 'affiliate_commissions'::regclass
  ) THEN
    ALTER TABLE affiliate_commissions
      ADD CONSTRAINT affiliate_commissions_attribution_kind_check
      CHECK (attribution_kind IS NULL
             OR attribution_kind IN ('referrer', 'legacy_buyer_rebate'));
  END IF;
END $$;

UPDATE affiliate_commissions ac
   SET attribution_kind = CASE
         WHEN ap.helper_id = mo.customer_id THEN 'legacy_buyer_rebate'
         ELSE 'referrer'
       END
  FROM marketplace_orders mo, affiliate_programs ap
 WHERE mo.id = ac.order_id
   AND ap.id = ac.affiliate_program_id
   AND ac.attribution_kind IS NULL;

-- AFF-03: one conversion click row per (order, affiliate link).
-- Confirm retries and duplicate log rows can no longer inflate
-- conversions. Existing duplicate rows are left untouched (history);
-- the index is partial on converted orders and only guards new
-- inserts, so creation must tolerate pre-existing duplicates.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM affiliate_clicks
     WHERE converted_to_order_id IS NOT NULL
     GROUP BY converted_to_order_id, affiliate_link_id
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS affiliate_clicks_order_link_uniq
      ON affiliate_clicks(converted_to_order_id, affiliate_link_id)
      WHERE converted_to_order_id IS NOT NULL;
  END IF;
END $$;
