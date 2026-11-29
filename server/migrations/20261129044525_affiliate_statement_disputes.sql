-- Group 15 Slice 6d (D-831): statement dispute intake (769).
--
-- Verify-first: the `disputes` table is job-bound (`job_id` NOT NULL),
-- so a statement dispute cannot live there, and no statement-dispute
-- intake exists anywhere else. This table mirrors the D-825
-- correction-request shape (owner asks, admin decides in one
-- transaction with FOR UPDATE + an admin-audit row), scoped to the
-- partner's own statement (the affiliate_payouts row, D-828).
-- A dispute never changes the statement: deciding one writes only the
-- dispute row's status/decided_* columns; no payout or commission row
-- is touched by the decide path. Nothing here moves money.
CREATE TABLE IF NOT EXISTS affiliate_statement_disputes (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  payout_id BIGINT NOT NULL REFERENCES affiliate_payouts(id) ON DELETE CASCADE,
  raised_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason VARCHAR(100) NOT NULL CHECK (reason IN ('wrong_total', 'missing_commission', 'wrong_period', 'other')),
  description VARCHAR(2000) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'declined')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_affiliate_statement_dispute_payout
  ON affiliate_statement_disputes(payout_id, status);
CREATE INDEX IF NOT EXISTS idx_affiliate_statement_dispute_program
  ON affiliate_statement_disputes(affiliate_program_id, status);
