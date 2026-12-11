-- G16-B11 (D-1936 companion): store the portfolio's first publish
-- time. The milestone dashboard derived `portfolioPublishedAt` from
-- `updated_at`, which moves on every later edit, so the milestone's
-- achieved date drifted away from the actual publish. `published_at`
-- is set on first publish only (see updatePortfolio) and never
-- cleared, so a withdrawal keeps the first-publish time on record
-- while the milestone clears on status alone. Never-published
-- portfolios stay NULL.
--
-- Backfill: the true first-publish time was never recorded, so rows
-- already published take `updated_at` as the best available
-- approximation. A portfolio edited after publishing may carry a
-- later date than its real first publish; that is the honest limit
-- of the backfill, documented here rather than hidden.
ALTER TABLE learner_portfolios
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;

UPDATE learner_portfolios
   SET published_at = updated_at
 WHERE status = 'published'
   AND published_at IS NULL;
