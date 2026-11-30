-- Approved-decisions batch, CP14 (D-100): new portfolio items default to
-- hidden until the consultant explicitly publishes. Existing rows are
-- untouched: already-public items stay public (grandfathered); only the
-- default for new rows changes. Additive and idempotent.
ALTER TABLE consultant_portfolio_items
  ALTER COLUMN visibility SET DEFAULT 'hidden';
