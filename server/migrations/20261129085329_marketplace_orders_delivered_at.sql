-- Group 15 Slice 6f checkpoint 2 (778; D-840): gate-found fix for a
-- checkpoint-1 defect.
--
-- Checkpoint 1 extended getMarketplaceOrder's SELECT with
-- delivered_at (the delivery stamp the buyer confirmation leg, 780 /
-- D-842, will write), but no migration ever created the column on
-- marketplace_orders: completed_at on that table is the PAYMENT time,
-- stamped at checkout, not a delivery time. The explicit SELECT
-- therefore 500s (42703 undefined column) on every buyer order-page
-- load. The supplier detail never broke because it selects mo.*, which
-- expands to existing columns only.
--
-- This migration adds the column now, so the buyer endpoint works
-- today; the CP3 migration will use ADD COLUMN IF NOT EXISTS and
-- only adds the stamp writer. The column is nullable and stays NULL
-- until a delivery is confirmed, so no existing row changes meaning.
ALTER TABLE marketplace_orders
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP;
