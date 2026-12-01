-- Group 16 Slice 8e (821-825, D-974): drop the link expiry CHECK.
--
-- The 20261130195500 migration put CHECK (expires_at > created_at)
-- on learner_portfolio_links. The controller always sets expires_at
-- to NOW() + 7 days, so the CHECK guards nothing in production —
-- but it makes the expired state unreachable by any write (a clock
-- correction, a backfill, or a test that backdates expiry all fail
-- the CHECK), while expiry itself is enforced at read time by
-- linkIsLive. Drop the CHECK; the read-time check is the gate.
-- The 20261130195500 file itself is untouched (applied migrations
-- are byte-immutable).

ALTER TABLE learner_portfolio_links
  DROP CONSTRAINT IF EXISTS learner_portfolio_links_expiry_check;
