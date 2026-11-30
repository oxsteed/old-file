-- Group 15 Slice 7b (796-800, D-878..D-882): partner offboarding.
--
-- Verify-first: affiliate_programs has no close leg anywhere — the
-- status column ('active', 'inactive', 'suspended' per migration 131)
-- is only ever written as 'active' at enrollment, and no
-- suspend/terminate endpoint exists for affiliate programs (D-763's
-- suspend/terminate cascade is the Credit-partner domain, not this
-- one). Closing is therefore a new, owner-initiated transition, and
-- 'closed' is a new status value. The column carries no CHECK, so no
-- change is needed there; the value is documented here, and the close
-- is irreversible in code (see D-882: the UNIQUE (helper_id,
-- program_type) row stays for the retained statement view, so the same
-- type cannot be re-enrolled).
--
-- Two new tables, both additive and safe to run twice:
--   affiliate_program_closures: one row per closed program — who
--     closed it, when, why, and the checklist snapshot at close time.
--     The receipt the partner reads afterward (800).
--   affiliate_program_order_handoffs: one row per open order handed to
--     the admin escalation queue at close (797), carrying the order's
--     state, lines, fulfillment and return status intact.
--
-- The referral-link status set grows by one value (798): 'retired' is
-- terminal and distinct from 'archived' — an archived link keeps
-- attributing through the base `ref` URL (D-820) and can be restored,
-- while a retired link attributes nothing new and is never restored.
-- The CHECK is dropped and re-added following the 6h pattern
-- (migration 20261129163910), with the pg_constraint guard scoped to
-- the table.
CREATE TABLE IF NOT EXISTS affiliate_program_closures (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  closed_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason VARCHAR(500) NOT NULL,
  open_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  retired_link_count INT NOT NULL DEFAULT 0,
  handoff_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT affiliate_program_closures_one_per_program UNIQUE (affiliate_program_id)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_program_closures_program
  ON affiliate_program_closures(affiliate_program_id);

CREATE TABLE IF NOT EXISTS affiliate_program_order_handoffs (
  id BIGSERIAL PRIMARY KEY,
  closure_id BIGINT NOT NULL REFERENCES affiliate_program_closures(id) ON DELETE CASCADE,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  handoff_to VARCHAR(50) NOT NULL DEFAULT 'admin_queue',
  order_status VARCHAR(50) NOT NULL,
  decision VARCHAR(20),
  shipped_at TIMESTAMPTZ,
  tracking_number VARCHAR(255),
  delivered_at TIMESTAMPTZ,
  fulfilled_quantity INT NOT NULL DEFAULT 0,
  total_quantity INT NOT NULL DEFAULT 0,
  open_return_status VARCHAR(50),
  escalation_id BIGINT REFERENCES affiliate_supplier_order_escalations(id) ON DELETE SET NULL,
  escalation_already_open BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT affiliate_program_order_handoffs_one_per_closure_order UNIQUE (closure_id, order_id)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_program_order_handoffs_program
  ON affiliate_program_order_handoffs(affiliate_program_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_affiliate_program_order_handoffs_order
  ON affiliate_program_order_handoffs(order_id);

ALTER TABLE affiliate_referral_links
  DROP CONSTRAINT IF EXISTS affiliate_referral_links_status_check;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'affiliate_referral_links_status_check'
      AND conrelid = 'affiliate_referral_links'::regclass
  ) THEN
    ALTER TABLE affiliate_referral_links
      ADD CONSTRAINT affiliate_referral_links_status_check
      CHECK (status IN ('active', 'archived', 'retired'));
  END IF;
END $$;
