-- G5-32 (approved-decisions batch): business-scoped sessions.
-- A session binds to the business whose workspace the user last selected
-- (setWorkspaceContext stamps it from the presenting session's sid).
-- NULL means an account-level session that no business removal revokes.
-- Offboarding revokes only the rows bound to the removed business, so
-- the member keeps their personal account and their other businesses.
-- Business routes still deny without membership, so an unbound session
-- can never mint business access. Additive, idempotent: safe to run twice.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS business_id INT REFERENCES businesses(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_business_id ON sessions(business_id);
