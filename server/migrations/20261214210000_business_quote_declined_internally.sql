-- D-2165 (G5R-B4): a quote declined internally before it was ever sent
-- is not a customer decline. The flag keeps it out of the quote
-- acceptance report (246) while status stays 'declined' for the quote
-- list. Additive only; existing rows default to customer declines.
ALTER TABLE business_quotes
  ADD COLUMN IF NOT EXISTS declined_internally BOOLEAN NOT NULL DEFAULT FALSE;
