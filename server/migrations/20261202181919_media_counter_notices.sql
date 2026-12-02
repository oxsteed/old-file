-- Dec 2 audit batch (B12, P2-14): recorded DMCA counter-notices.
--
-- A DMCA restore used to accept any counter-notice reference of 10+
-- characters typed at restore time, with nothing stored to check it
-- against. Restores now require the reference to match a counter-notice
-- recorded here first (an admin records the counter-notice when it
-- arrives), and a second, distinct admin must approve the restore
-- through the oversight queue. One recorded notice per (post,
-- reference): the same reference cannot be recorded twice for a post.

CREATE TABLE IF NOT EXISTS media_counter_notices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES media_posts(id) ON DELETE CASCADE,
  reference TEXT NOT NULL,
  statement TEXT NOT NULL DEFAULT '',
  recorded_by UUID NOT NULL REFERENCES users(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_media_counter_notices_post_reference UNIQUE (post_id, reference)
);

CREATE INDEX IF NOT EXISTS idx_media_counter_notices_post
  ON media_counter_notices(post_id);
