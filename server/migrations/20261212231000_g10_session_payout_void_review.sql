-- D-2066 (2026-12-12 Group 10 audit, slice A F10 / slice B B-3): a
-- refund or cancellation must not leave a session payable mark-paid-able
-- for money the client got back. An unpaid payable is voided (full
-- refund or cancellation) or held for admin review (partial refund);
-- a paid payable is flagged for admin review and is never clawed back
-- automatically. These additive columns record who voided a payable and
-- why, and whether a refund review is still outstanding. The 'void'
-- status itself already exists in the original CHECK constraint.
ALTER TABLE consulting_session_payouts
  ADD COLUMN IF NOT EXISTS voided_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE consulting_session_payouts
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;
ALTER TABLE consulting_session_payouts
  ADD COLUMN IF NOT EXISTS void_reason TEXT;
ALTER TABLE consulting_session_payouts
  ADD COLUMN IF NOT EXISTS refund_review_required_at TIMESTAMPTZ;
ALTER TABLE consulting_session_payouts
  ADD COLUMN IF NOT EXISTS refund_review_reason TEXT;

CREATE INDEX IF NOT EXISTS consulting_session_payouts_refund_review_idx
  ON consulting_session_payouts (refund_review_required_at)
  WHERE refund_review_required_at IS NOT NULL;
