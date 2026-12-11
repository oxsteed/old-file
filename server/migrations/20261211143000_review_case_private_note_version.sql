-- G17-B11: optimistic concurrency for reviewer private notes. Two
-- reviewers with the same case open could silently overwrite each
-- other's note (last save wins, no trace of the lost text). The note
-- row gains a version that every save increments; a save that names
-- the version it read is refused with a 409 when the row has moved.
-- Additive and idempotent; existing notes start at version 1.
ALTER TABLE review_case_private_notes
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
