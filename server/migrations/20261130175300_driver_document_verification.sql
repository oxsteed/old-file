-- Approved-decisions batch, CP15 (D-56, D-966): ops verification for
-- driver documents. New uploads start pending; ops verifies or rejects
-- with a note. Documents uploaded before this change are grandfathered
-- verified (they were accepted under the old no-verification model).
-- Additive and idempotent.
ALTER TABLE driver_documents
  ADD COLUMN IF NOT EXISTS verification_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  ADD COLUMN IF NOT EXISTS verified_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verification_note TEXT;
UPDATE driver_documents
  SET verification_status = 'verified', verified_at = NOW()
  WHERE verification_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_driver_documents_pending
  ON driver_documents (verification_status, created_at)
  WHERE verification_status = 'pending';
