-- D-2477: marketplace joins the shared promo redemption lifecycle.
-- Platform-admin discount codes at marketplace checkout were validated
-- by a legacy read-only service that never recorded usage, never
-- enforced per-user/currency/surface limits, and never reversed: the
-- same code could be reused without bound and no ledger proved who
-- funded the discount. Marketplace now reserves/redeems/reverses in
-- promo_redemptions like job/booking/food, platform-funded (no seller
-- funding consent exists for admin-created codes; the order keeps its
-- gross subtotal/tax/shipping beside discount_cents).
-- No backfill: legacy order_discount_history was never written by the
-- old path, and inventing historical redemptions would fabricate
-- funding evidence.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'promo_redemptions'::regclass
       AND contype = 'c'
       AND (pg_get_constraintdef(oid) LIKE '%surface%'
            OR pg_get_constraintdef(oid) LIKE '%funded_by%')
  LOOP
    EXECUTE format('ALTER TABLE promo_redemptions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE promo_redemptions
  ADD CONSTRAINT promo_redemptions_surface_check
    CHECK (surface IN ('job', 'booking', 'food', 'marketplace')),
  ADD CONSTRAINT promo_redemptions_funded_by_check
    CHECK (funded_by IN ('platform', 'restaurant')),
  ADD CONSTRAINT promo_redemptions_funding_surface_check
    CHECK ((surface = 'food') = (funded_by = 'restaurant'));
ALTER TABLE discount_codes DROP CONSTRAINT IF EXISTS discount_codes_surfaces_check;
ALTER TABLE discount_codes
  ADD CONSTRAINT discount_codes_surfaces_check
    CHECK (applicable_surfaces IS NULL
           OR applicable_surfaces <@ ARRAY['job','booking','food','marketplace']::TEXT[]);
