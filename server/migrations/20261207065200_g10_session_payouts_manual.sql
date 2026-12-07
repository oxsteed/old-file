-- G10-1 (Dec 6 Group 10 audit, item 11, D-1449): MANUAL session
-- settlement leg. Session completion creates a real payable record for
-- the consultant's share, but nothing moves automatically: there is no
-- sweeper, no Credit/Stripe attempt, and no auto-correction of any
-- ledger. Settlement is an admin mark-paid under the G10-7 two-approver
-- discipline (two distinct approvers + reference, enforced by the
-- mark-paid UPDATE predicate in the controller).
--
-- One payable per session (UNIQUE session_id); re-completion is a no-op.
-- settlement_type is a single-value CHECK documenting that this table is
-- manual-only: a future Credit/Stripe leg is a new decision, never a
-- silent widening of this table.
CREATE TABLE IF NOT EXISTS consulting_session_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id BIGINT NOT NULL UNIQUE REFERENCES consulting_sessions(id) ON DELETE RESTRICT,
  consulting_payment_id BIGINT REFERENCES consulting_payments(id) ON DELETE SET NULL,
  consultant_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
  oxsteed_cut_bps INTEGER NOT NULL CHECK (oxsteed_cut_bps BETWEEN 0 AND 10000),
  consultant_share_cents INTEGER NOT NULL CHECK (consultant_share_cents > 0),
  currency_code VARCHAR(3) NOT NULL DEFAULT 'USD',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'void')),
  settlement_type VARCHAR(20) NOT NULL DEFAULT 'manual'
    CHECK (settlement_type = 'manual'),
  mark_paid_first_approver UUID REFERENCES users(id) ON DELETE SET NULL,
  mark_paid_first_approved_at TIMESTAMPTZ,
  mark_paid_second_approver UUID REFERENCES users(id) ON DELETE SET NULL,
  mark_paid_second_approved_at TIMESTAMPTZ,
  paid_method VARCHAR(50),
  paid_reference VARCHAR(200),
  paid_by UUID REFERENCES users(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS consulting_session_payouts_consultant_idx
  ON consulting_session_payouts (consultant_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS consulting_session_payouts_status_idx
  ON consulting_session_payouts (status, created_at DESC);
