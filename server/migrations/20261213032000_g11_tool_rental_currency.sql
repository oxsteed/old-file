-- G11R-A2/B4: tool rentals carried no currency anywhere, so the same
-- bare number was relabeled per viewer (invoice email formatted it in
-- the recipient's preferred_currency, the UI hardcoded $). Add a
-- nullable ISO 4217 currency to the listing, the booking and the
-- invoice. Stamp-forward only: new listings stamp from the owner,
-- bookings freeze the listing currency, invoices freeze the booking
-- (or listing) currency. Existing rows stay NULL on purpose: their
-- amounts were priced with no currency on record, and guessing one
-- now would mislabel money. NULL renders as a plain amount with no
-- currency symbol or code claim.

ALTER TABLE tool_rentals
  ADD COLUMN IF NOT EXISTS currency CHAR(3)
    CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');

ALTER TABLE tool_rentals_bookings
  ADD COLUMN IF NOT EXISTS currency CHAR(3)
    CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');

ALTER TABLE tool_rental_invoices
  ADD COLUMN IF NOT EXISTS currency CHAR(3)
    CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');
