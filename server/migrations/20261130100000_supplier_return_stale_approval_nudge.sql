-- G15-B3 (D-906): once-only stamp for the stale-approved-return nudge.
-- The hourly sweep nudges an approved return that sits unshipped for a
-- week; the stamp makes the sweep safe to re-run without double-nudging.
ALTER TABLE order_return_requests
  ADD COLUMN IF NOT EXISTS approved_nudge_sent_at TIMESTAMPTZ;
