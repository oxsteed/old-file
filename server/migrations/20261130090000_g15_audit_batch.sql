-- Group 15 audit batch (2026-11-30, D-898..): G15-A1..B11 + repeats.
--
-- Verify-first: the audit found the enrollee sets their own commission
-- rate (G15-A1), the batch and inbox depend on a deletable cart row
-- (G15-A5), and the void path subtracts stored cents instead of the
-- pro-rated kept share (G15-A3). This migration is the schema leg for
-- all three plus the one-open race backstops (G15-A10).
--
-- A1: affiliate_program_rate_configs is the admin-configured per-type
-- rate table. It starts EMPTY on purpose (fail closed): enrollment for
-- a type with no configured rate is refused until an admin sets one,
-- so no rate is ever invented by a seed. Existing programs keep their
-- stored rate (D-898).
--
-- A5: marketplace_order_items gains the checkout snapshot
-- (affiliate_helper_id, affiliate_program_id), backfilled from every
-- surviving cart, so the batch and the inbox never read the cart row
-- again. Completed legacy orders also backfill fulfilled_quantity to
-- the ordered quantity: those orders were buyer-confirmed as delivered
-- before fulfillment was ever tracked (fulfilled_quantity defaulted
-- to 0), and without the backfill their already-created commissions
-- would compute a zero fulfilled share at claim time (G15-B1).
--
-- A3: affiliate_commissions.claimed_kept_cents records the kept share
-- the payout actually counted for a claimed row, so a later void
-- subtracts exactly that share instead of the stored full cents.
--
-- A10: partial unique indexes are the race backstop for the one-open
-- rules (escalations, delays, correction requests, statement
-- disputes). The service pre-checks stay; the index is the second
-- line of defense. Nothing here moves money.

CREATE TABLE IF NOT EXISTS affiliate_program_rate_configs (
  program_type VARCHAR(50) PRIMARY KEY,
  commission_rate DECIMAL(5,2) NOT NULL CHECK (commission_rate >= 0 AND commission_rate <= 100),
  set_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE marketplace_order_items
  ADD COLUMN IF NOT EXISTS affiliate_helper_id UUID,
  ADD COLUMN IF NOT EXISTS affiliate_program_id BIGINT REFERENCES affiliate_programs(id) ON DELETE SET NULL;

-- A5 backfill: snapshot the attribution from every surviving cart,
-- using the batch's own program-type rule (home_depot when the product
-- source or affiliate URL names Home Depot, custom otherwise). Rows
-- whose cart is already gone cannot be recovered and stay NULL; their
-- commissions, if any, still resolve through the durable commission
-- branch of the inbox.
-- (Postgres does not let an UPDATE's FROM-clause JOIN ... ON ...
-- reference the target table's alias, so the product/cart/program
-- matches live in the WHERE clause instead.)
UPDATE marketplace_order_items oi
   SET affiliate_helper_id = sc.helper_id,
       affiliate_program_id = ap.id
  FROM marketplace_orders mo, marketplace_products mp, shopping_carts sc, affiliate_programs ap
 WHERE oi.order_id = mo.id
   AND mp.id = oi.product_id
   AND sc.id = mo.cart_id
   AND ap.helper_id = sc.helper_id
   AND ap.status = 'active'
   AND ap.program_type = CASE
         WHEN lower(COALESCE(mp.source, '')) LIKE '%depot%'
           OR lower(COALESCE(mp.affiliate_url, '')) LIKE '%homedepot%'
           OR lower(COALESCE(mp.affiliate_url, '')) LIKE '%home%depot%'
         THEN 'home_depot'
         ELSE 'custom'
       END
   AND mp.affiliate_url IS NOT NULL
   AND oi.affiliate_program_id IS NULL;

-- B1 legacy backfill: buyer-confirmed (completed) orders predate
-- fulfillment tracking, so their lines record zero fulfilled. The
-- buyer attested receipt of the order, so the fulfilled share for
-- those lines is the ordered quantity.
UPDATE marketplace_order_items oi
   SET fulfilled_quantity = oi.quantity
  FROM marketplace_orders mo
 WHERE oi.order_id = mo.id
   AND mo.status = 'completed'
   AND oi.fulfilled_quantity < oi.quantity;

ALTER TABLE affiliate_commissions
  ADD COLUMN IF NOT EXISTS claimed_kept_cents BIGINT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'affiliate_supplier_order_escalations_one_open'
       AND conrelid = 'affiliate_supplier_order_escalations'::regclass
  ) THEN
    CREATE UNIQUE INDEX affiliate_supplier_order_escalations_one_open
      ON affiliate_supplier_order_escalations (order_id, affiliate_program_id)
      WHERE status = 'open';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'affiliate_supplier_order_delays_one_open'
       AND conrelid = 'affiliate_supplier_order_delays'::regclass
  ) THEN
    CREATE UNIQUE INDEX affiliate_supplier_order_delays_one_open
      ON affiliate_supplier_order_delays (order_id, affiliate_program_id)
      WHERE status = 'open';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'affiliate_referral_correction_requests_one_pending'
       AND conrelid = 'affiliate_referral_correction_requests'::regclass
  ) THEN
    CREATE UNIQUE INDEX affiliate_referral_correction_requests_one_pending
      ON affiliate_referral_correction_requests (attribution_id)
      WHERE status = 'pending';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'affiliate_statement_disputes_one_open'
       AND conrelid = 'affiliate_statement_disputes'::regclass
  ) THEN
    CREATE UNIQUE INDEX affiliate_statement_disputes_one_open
      ON affiliate_statement_disputes (payout_id)
      WHERE status = 'open';
  END IF;
END $$;
