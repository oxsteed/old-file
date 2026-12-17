-- Consultant pricing denomination (D-2291).
--
-- The consultant minimum package price was stored as bare minor units
-- and labelled with the home-country currency, while the eligibility
-- gate compared it raw against USD catalog cents. The amount now
-- carries its own currency. Existing rows backfill as USD, because USD
-- is what the gate actually enforced; the label was the lie, not the
-- comparison. Consultants are told in the dashboard to re-set their
-- minimum in their own currency if they meant the old label.
--
-- The proposal limb of the same fix: a proposal price is above zero
-- unless the explicit free flag is set. Legacy zero-price rows become
-- explicitly free so the constraint below can hold for every row.

ALTER TABLE consultant_contractor_profiles
  ADD COLUMN IF NOT EXISTS minimum_package_price_currency VARCHAR(3) NOT NULL DEFAULT 'USD';

UPDATE consultant_contractor_profiles
   SET minimum_package_price_currency = 'USD'
 WHERE minimum_package_price_currency IS NULL
    OR minimum_package_price_currency !~ '^[A-Z]{3}$';

ALTER TABLE consulting_engagement_proposals
  ADD COLUMN IF NOT EXISTS is_free BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE consulting_engagement_proposals
   SET is_free = TRUE
 WHERE price_cents = 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'consulting_engagement_proposals_free_price_check'
       AND conrelid = 'consulting_engagement_proposals'::regclass
  ) THEN
    ALTER TABLE consulting_engagement_proposals
      ADD CONSTRAINT consulting_engagement_proposals_free_price_check
      CHECK (
        (price_cents IS NULL AND NOT is_free)
        OR (price_cents > 0 AND NOT is_free)
        OR (price_cents = 0 AND is_free)
      );
  END IF;
END $$;
