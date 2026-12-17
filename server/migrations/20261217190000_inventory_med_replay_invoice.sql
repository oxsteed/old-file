-- Inventory MED re-review fixes (2026-12-17): durable operation replay
-- records and duplicate supplier invoice protection. Additive only.
--
-- Lot quarantine/release and supplier/area upserts used to keep their
-- client operation id on the mutable entity row, so a later action
-- overwrote it and a retry of the original operation could no longer
-- replay (it re-ran against changed state or conflicted). This table is
-- the append-only record: one row per (restaurant, operation), written
-- in the same transaction as the action, never updated or deleted.
CREATE TABLE IF NOT EXISTS restaurant_inventory_operation_replays (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  client_operation_id UUID NOT NULL,
  operation_type VARCHAR(60) NOT NULL,
  payload_hash VARCHAR(64) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id BIGINT,
  location_id BIGINT,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  response JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_restaurant_inventory_operation_replay
    UNIQUE (restaurant_id, entity_type, client_operation_id)
);

CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_operation_replays_entity
  ON restaurant_inventory_operation_replays (restaurant_id, entity_type, entity_id, created_at DESC);

-- Append-only enforcement: replay evidence is never rewritten.
CREATE OR REPLACE FUNCTION restaurant_inventory_operation_replays_append_only()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_inventory_operation_replays is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_restaurant_inventory_operation_replays_append_only
  ON restaurant_inventory_operation_replays;
CREATE TRIGGER trg_restaurant_inventory_operation_replays_append_only
  BEFORE UPDATE OR DELETE ON restaurant_inventory_operation_replays
  FOR EACH ROW EXECUTE FUNCTION restaurant_inventory_operation_replays_append_only();

-- A supplier invoice number identifies one delivery document per
-- restaurant and supplier. The same number arriving again (different
-- operation id, retry after a lost response with a fresh id, or a second
-- operator) is a duplicate, never a second receipt. Name-only receipts
-- key on the normalized supplier name so omitting supplier_id cannot
-- bypass the guard.
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_receipts_supplier_invoice
  ON restaurant_inventory_receipts (
    restaurant_id,
    (COALESCE(supplier_id::text, 'name:' || LOWER(BTRIM(supplier_name)))),
    (LOWER(BTRIM(invoice_number)))
  )
  WHERE invoice_number IS NOT NULL AND BTRIM(invoice_number) <> '';
