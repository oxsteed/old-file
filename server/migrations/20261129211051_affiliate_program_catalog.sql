-- Group 15 Slice 7a (D-872): supplier catalog item facts (791-795).
--
-- Verify-first: the program's "catalog" is its kits plus the live
-- marketplace products the kit lines point at. There is no separate
-- supplier-catalog table, and none is created here: per-program facts
-- about a product (stock, lead time, pause) live in
-- affiliate_program_catalog_items, keyed by (program, product).
--
-- The global marketplace_products row is NEVER mutated by this slice:
-- quantity_available there is platform/business-sync owned live stock
-- (migration 132; checkout refuses orders past it in
-- cartCheckoutController.js, and businessProductMarketplaceSync.js
-- mirrors business inventory into it). A supplier recording stock for
-- their program writes only their own program row.
CREATE TABLE IF NOT EXISTS affiliate_program_catalog_items (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES marketplace_products(id),
  stock_quantity INTEGER CHECK (stock_quantity IS NULL OR stock_quantity >= 0),
  lead_time_days INTEGER CHECK (lead_time_days IS NULL OR (lead_time_days >= 0 AND lead_time_days <= 90)),
  is_paused BOOLEAN NOT NULL DEFAULT FALSE,
  pause_reason VARCHAR(500),
  paused_at TIMESTAMPTZ,
  paused_by UUID REFERENCES users(id),
  updated_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (affiliate_program_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_affiliate_program_catalog_items_program
  ON affiliate_program_catalog_items (affiliate_program_id);
CREATE INDEX IF NOT EXISTS idx_affiliate_program_catalog_items_product
  ON affiliate_program_catalog_items (product_id);

-- 791/792/793/794 (D-873..D-875): append-only audit of who changed a
-- program item's stock, lead time, or pause state, and when. The live
-- row is the current state; this table is the history. Only the column
-- relevant to the event is populated.
CREATE TABLE IF NOT EXISTS affiliate_program_catalog_item_events (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES marketplace_products(id),
  event_type VARCHAR(30) NOT NULL CHECK (event_type IN ('stock_updated', 'lead_time_set', 'lead_time_cleared', 'paused', 'resumed')),
  stock_quantity INTEGER,
  lead_time_days INTEGER,
  reason VARCHAR(500),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_affiliate_program_catalog_item_events_item
  ON affiliate_program_catalog_item_events (affiliate_program_id, product_id, created_at DESC);

-- 794 (D-875): kit-level pause. A paused kit stays visible to the
-- owner but reads as fully unavailable everywhere a buyer can see it.
-- The kit status enum is untouched (active/archived keeps its
-- withdrawal meaning); pause is a separate flag so pausing never
-- looks like withdrawing, and resuming never needs a name check.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'affiliate_supplier_kits' AND column_name = 'is_paused') THEN
    ALTER TABLE affiliate_supplier_kits ADD COLUMN is_paused BOOLEAN NOT NULL DEFAULT FALSE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'affiliate_supplier_kits' AND column_name = 'pause_reason') THEN
    ALTER TABLE affiliate_supplier_kits ADD COLUMN pause_reason VARCHAR(500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'affiliate_supplier_kits' AND column_name = 'paused_at') THEN
    ALTER TABLE affiliate_supplier_kits ADD COLUMN paused_at TIMESTAMPTZ;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'affiliate_supplier_kits' AND column_name = 'paused_by') THEN
    ALTER TABLE affiliate_supplier_kits ADD COLUMN paused_by UUID REFERENCES users(id);
  END IF;
END $$;
