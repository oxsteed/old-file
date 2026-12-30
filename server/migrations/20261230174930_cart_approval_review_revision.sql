-- Record a digest of the reviewed revision without duplicating personal
-- cart content. Historical approvals never proved which revision was seen.
ALTER TABLE cart_approvals ADD COLUMN IF NOT EXISTS review_revision TEXT;
ALTER TABLE cart_approvals ADD CONSTRAINT cart_approvals_review_revision_format
  CHECK (review_revision IS NULL OR review_revision ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX IF NOT EXISTS idx_cart_approvals_review_revision
  ON cart_approvals (shared_cart_id, customer_id, review_revision)
  WHERE review_revision IS NOT NULL;
