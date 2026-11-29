-- Group 15 Slice 6f checkpoint 3 (779/780; D-841/D-842): supplier delay
-- notices and the delivery stamp.
--
-- Verify-first: no delay or expected-window state exists for
-- marketplace orders anywhere (D-836: no deadline exists, so a delay
-- is a supplier-flagged state, never a computed overdue). No table
-- records supplier delays, and nothing stamps a delivery time:
-- completed_at on marketplace_orders is the PAYMENT time, stamped at
-- checkout. So the delay is its own per (order, program) record, and
-- delivery time is its own nullable column.
--
-- delivered_at is added here with IF NOT EXISTS: the checkpoint-2
-- gate-found fix (migration 20261129085329) already added it after
-- checkpoint 1's buyer SELECT referenced a column that did not exist.
-- This file must stay safe to run whether or not that file applied.
ALTER TABLE marketplace_orders
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP;

CREATE TABLE IF NOT EXISTS affiliate_supplier_order_delays (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  raised_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason VARCHAR(50) NOT NULL CHECK (reason IN ('awaiting_stock', 'carrier_delay', 'supplier_delay', 'other')),
  message VARCHAR(1000) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  resolution VARCHAR(30),
  resolution_note VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_order_delay_program
  ON affiliate_supplier_order_delays(affiliate_program_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_order_delay_order
  ON affiliate_supplier_order_delays(order_id, status);
