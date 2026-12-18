-- Inventory depth (2026-12-18): count program, expiry/recall depth, and
-- replenishment intelligence on the one lot ledger. Additive only; no
-- existing stock quantity is rewritten. Count posting and recall write-off
-- land as ordinary ledger adjustments (source_type count_session / recall);
-- replenishment drafts are ordinary pending purchase requests carrying
-- their explainable basis. Nothing auto-orders or auto-writes-off.

ALTER TABLE restaurant_inventory_items
  ADD COLUMN IF NOT EXISTS lead_time_days INTEGER
    CHECK (lead_time_days IS NULL OR (lead_time_days >= 0 AND lead_time_days <= 365)),
  ADD COLUMN IF NOT EXISTS count_interval_days INTEGER
    CHECK (count_interval_days IS NULL OR (count_interval_days >= 1 AND count_interval_days <= 365));

ALTER TABLE restaurant_inventory_purchase_requests
  ADD COLUMN IF NOT EXISTS replenishment_basis JSONB;

CREATE TABLE IF NOT EXISTS restaurant_inventory_count_sessions (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT,
  storage_area_id BIGINT REFERENCES restaurant_inventory_storage_areas(id) ON DELETE SET NULL,
  name VARCHAR(160) NOT NULL,
  scope_category VARCHAR(40),
  status VARCHAR(20) NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'submitted', 'approved', 'posted', 'cancelled')),
  blind BOOLEAN NOT NULL DEFAULT TRUE,
  tolerance_pct NUMERIC(6,2) NOT NULL DEFAULT 5 CHECK (tolerance_pct >= 0 AND tolerance_pct <= 100),
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  due_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  submitted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  posted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  posted_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at TIMESTAMPTZ,
  client_operation_id UUID,
  payload_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_count_sessions_operation
  ON restaurant_inventory_count_sessions(restaurant_id, client_operation_id)
  WHERE client_operation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_count_sessions_restaurant
  ON restaurant_inventory_count_sessions(restaurant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS restaurant_inventory_count_lines (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  session_id BIGINT NOT NULL REFERENCES restaurant_inventory_count_sessions(id) ON DELETE CASCADE,
  inventory_item_id BIGINT NOT NULL REFERENCES restaurant_inventory_items(id) ON DELETE CASCADE,
  item_name VARCHAR(160) NOT NULL,
  unit VARCHAR(24) NOT NULL DEFAULT 'ea',
  location_id BIGINT,
  expected_quantity NUMERIC(12,3) NOT NULL,
  counted_quantity NUMERIC(12,3) CHECK (counted_quantity IS NULL OR counted_quantity >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'counted', 'recount', 'posted', 'skipped')),
  counted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  counted_at TIMESTAMPTZ,
  recount_requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  recount_requested_at TIMESTAMPTZ,
  adjustment_id BIGINT REFERENCES restaurant_inventory_adjustments(id) ON DELETE SET NULL,
  client_operation_id UUID,
  payload_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, inventory_item_id)
);
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_count_lines_session
  ON restaurant_inventory_count_lines(session_id, status);

CREATE TABLE IF NOT EXISTS restaurant_inventory_recalls (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  reason TEXT,
  source VARCHAR(24) NOT NULL DEFAULT 'internal'
    CHECK (source IN ('supplier_notice', 'internal', 'authority', 'other')),
  supplier_id BIGINT REFERENCES restaurant_inventory_suppliers(id) ON DELETE SET NULL,
  inventory_item_id BIGINT REFERENCES restaurant_inventory_items(id) ON DELETE SET NULL,
  lot_number VARCHAR(120),
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'contained', 'closed', 'cancelled')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  client_operation_id UUID,
  payload_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_recalls_operation
  ON restaurant_inventory_recalls(restaurant_id, client_operation_id)
  WHERE client_operation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_recalls_restaurant
  ON restaurant_inventory_recalls(restaurant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_lots_lot_number
  ON restaurant_inventory_lots(restaurant_id, LOWER(lot_number))
  WHERE lot_number IS NOT NULL;

CREATE TABLE IF NOT EXISTS restaurant_inventory_recall_lots (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  recall_id BIGINT NOT NULL REFERENCES restaurant_inventory_recalls(id) ON DELETE CASCADE,
  lot_id BIGINT NOT NULL REFERENCES restaurant_inventory_lots(id) ON DELETE CASCADE,
  inventory_item_id BIGINT NOT NULL REFERENCES restaurant_inventory_items(id) ON DELETE CASCADE,
  item_name VARCHAR(160) NOT NULL,
  lot_number VARCHAR(120),
  quantity_at_hold NUMERIC(12,3) NOT NULL DEFAULT 0,
  was_quarantined BOOLEAN NOT NULL DEFAULT FALSE,
  disposition VARCHAR(20) NOT NULL DEFAULT 'held'
    CHECK (disposition IN ('held', 'released', 'written_off', 'consumed')),
  disposition_by UUID REFERENCES users(id) ON DELETE SET NULL,
  disposition_at TIMESTAMPTZ,
  disposition_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (recall_id, lot_id)
);
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_recall_lots_recall
  ON restaurant_inventory_recall_lots(recall_id, disposition);
