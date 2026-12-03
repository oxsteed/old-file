-- Slice C item 15 (BO-15, D-1179): payout reconciliation matches Credit
-- settlements. A paid Credit settlement is a matchable payout (its Stripe
-- transfer lands in the business bank account), so 'settlement' joins the
-- business_payout_deposit_items source CHECK alongside 'invoice' and
-- 'appointment'. The CHECK is dropped and re-added with a conrelid-scoped
-- guard (B15 pattern); the table, the unique (business_id, source,
-- source_id) key and every existing row are untouched.
ALTER TABLE business_payout_deposit_items DROP CONSTRAINT IF EXISTS business_payout_deposit_items_source_check;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'business_payout_deposit_items'::regclass
       AND conname = 'business_payout_deposit_items_source_check'
  ) THEN
    ALTER TABLE business_payout_deposit_items ADD CONSTRAINT business_payout_deposit_items_source_check
      CHECK (source IN ('invoice', 'appointment', 'settlement'));
  END IF;
END $$;
