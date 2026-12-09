-- Footer newsletter subscribers (D-1775).
--
-- One row per email address. Email is stored lowercased and trimmed so
-- dedupe is exact on the stored value; a resubscribe reactivates an
-- unsubscribed row instead of inserting a duplicate. The unsubscribe
-- token is a random 64-hex string minted at insert time and never changes,
-- so a link issued before an unsubscribe still resolves afterwards.
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source TEXT,
  locale TEXT,
  unsubscribed_at TIMESTAMPTZ,
  unsubscribe_token TEXT NOT NULL,
  UNIQUE (email),
  UNIQUE (unsubscribe_token)
);
CREATE INDEX IF NOT EXISTS newsletter_subscribers_subscribed_at
  ON newsletter_subscribers (subscribed_at DESC);
CREATE INDEX IF NOT EXISTS newsletter_subscribers_unsubscribed_at
  ON newsletter_subscribers (unsubscribed_at)
  WHERE unsubscribed_at IS NOT NULL;
