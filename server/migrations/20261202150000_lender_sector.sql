-- OxSteed Lender sector (invite-only). Additive, idempotent.

-- Invites: single-use, expiring, email-bound; send requires checker approval.
CREATE TABLE IF NOT EXISTS lender_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL,
  invite_code_hash CHAR(64) NOT NULL,
  proof_hash CHAR(64),
  proof_expires_at TIMESTAMPTZ,
  verification_code_hash CHAR(64),
  verification_expires_at TIMESTAMPTZ,
  verification_sent_at TIMESTAMPTZ,
  invite_attempts INTEGER NOT NULL DEFAULT 0,
  verification_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending_send_approval'
    CHECK (status IN ('pending_send_approval', 'approved_to_send', 'sent', 'expired', 'revoked', 'consumed')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  send_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  send_approved_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  accepted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT lender_invitations_email_normalized CHECK (email = lower(trim(email))),
  CONSTRAINT lender_invitations_send_checker_distinct CHECK (
    send_approved_by IS NULL OR send_approved_by <> created_by
  )
);

CREATE INDEX IF NOT EXISTS idx_lender_invitations_email
  ON lender_invitations (email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lender_invitations_pending_send
  ON lender_invitations (created_at DESC)
  WHERE status = 'pending_send_approval' AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS lender_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL DEFAULT 'pending_activation'
    CHECK (status IN ('pending_activation', 'active', 'suspended')),
  agreement_version VARCHAR(64),
  agreement_signed_at TIMESTAMPTZ,
  bank_account_linked_at TIMESTAMPTZ,
  bank_account_label VARCHAR(200),
  bank_account_last_four VARCHAR(4),
  invitation_id UUID REFERENCES lender_invitations(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lender_raises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(200) NOT NULL,
  goal_cents BIGINT NOT NULL CHECK (goal_cents > 0),
  annual_rate_bps INTEGER NOT NULL CHECK (annual_rate_bps >= 0 AND annual_rate_bps <= 100000),
  term_months INTEGER NOT NULL CHECK (term_months > 0 AND term_months <= 600),
  deadline_at TIMESTAMPTZ,
  minimum_slice_cents BIGINT CHECK (minimum_slice_cents IS NULL OR minimum_slice_cents > 0),
  status VARCHAR(24) NOT NULL DEFAULT 'draft'
  CHECK (status IN ('draft', 'pending_open_approval', 'open', 'fully_funded', 'closed')),
  reserved_cents BIGINT NOT NULL DEFAULT 0 CHECK (reserved_cents >= 0),
  funded_cents BIGINT NOT NULL DEFAULT 0 CHECK (funded_cents >= 0),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  open_requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  open_first_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  open_first_approved_at TIMESTAMPTZ,
  open_second_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  open_second_approved_at TIMESTAMPTZ,
  opened_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  close_early_kept BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lender_raises_funded_within_goal CHECK (funded_cents + reserved_cents <= goal_cents),
  CONSTRAINT lender_raises_open_approvers_distinct CHECK (
    open_first_approved_by IS NULL OR open_second_approved_by IS NULL OR open_first_approved_by <> open_second_approved_by
  ),
  CONSTRAINT lender_raises_open_requester_distinct CHECK (
    open_first_approved_by IS NULL OR open_requested_by IS NULL OR open_first_approved_by <> open_requested_by
  )
);

CREATE INDEX IF NOT EXISTS idx_lender_raises_status ON lender_raises (status, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_lender_raises_open ON lender_raises (opened_at DESC) WHERE status IN ('open', 'fully_funded');

CREATE TABLE IF NOT EXISTS lender_commitments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  raise_id UUID NOT NULL REFERENCES lender_raises(id) ON DELETE RESTRICT,
  lender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  payout_interval_months INTEGER NOT NULL CHECK (payout_interval_months > 0 AND payout_interval_months <= 600),
  status VARCHAR(32) NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN (
      'pending_payment', 'reserved', 'awaiting_proof_review', 'active', 'failed',
      'cancelled', 'refunded', 'disputed', 'matured'
    )),
  payment_method VARCHAR(16) CHECK (payment_method IN ('card', 'ach', 'proof')),
  idempotency_key VARCHAR(255) NOT NULL,
  interest_starts_at TIMESTAMPTZ,
  stripe_payment_intent_id VARCHAR(255),
  stripe_charge_id VARCHAR(255),
  proof_media_id UUID,
  proof_reference VARCHAR(200),
  proof_submitted_at TIMESTAMPTZ,
  proof_first_confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  proof_second_confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  proof_confirmed_at TIMESTAMPTZ,
  failure_code VARCHAR(64),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lender_commitments_idempotency UNIQUE (idempotency_key),
  CONSTRAINT lender_commitments_proof_approvers_distinct CHECK (
    proof_first_confirmed_by IS NULL OR proof_second_confirmed_by IS NULL
      OR proof_first_confirmed_by <> proof_second_confirmed_by
  ),
  UNIQUE (raise_id, lender_user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_lender_commitments_lender ON lender_commitments (lender_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lender_commitments_raise ON lender_commitments (raise_id, status);
CREATE INDEX IF NOT EXISTS idx_lender_commitments_proof_review
  ON lender_commitments (proof_submitted_at)
  WHERE status = 'awaiting_proof_review';

CREATE TABLE IF NOT EXISTS lender_scheduled_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  commitment_id UUID NOT NULL REFERENCES lender_commitments(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('interest', 'principal')),
  period_months INTEGER NOT NULL DEFAULT 0,
  due_date DATE NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  status VARCHAR(24) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'pending_release', 'released', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (commitment_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_lender_scheduled_payouts_due
  ON lender_scheduled_payouts (due_date, status);

CREATE TABLE IF NOT EXISTS lender_payout_releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scheduled_payout_id UUID NOT NULL UNIQUE REFERENCES lender_scheduled_payouts(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL DEFAULT 'pending_first_approval'
    CHECK (status IN ('pending_first_approval', 'pending_second_approval', 'approved', 'rejected', 'released', 'failed')),
  first_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  first_approved_at TIMESTAMPTZ,
  second_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  second_approved_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  reject_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lender_payout_releases_approvers_distinct CHECK (
    first_approved_by IS NULL OR second_approved_by IS NULL OR first_approved_by <> second_approved_by
  )
);

CREATE TABLE IF NOT EXISTS lender_withdrawal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  commitment_id UUID REFERENCES lender_commitments(id) ON DELETE SET NULL,
  kind VARCHAR(24) NOT NULL CHECK (kind IN ('early', 'maturity')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  status VARCHAR(32) NOT NULL DEFAULT 'notice_period'
    CHECK (status IN (
      'notice_period', 'pending_first_approval', 'pending_second_approval',
      'approved', 'rejected', 'released', 'cancelled'
    )),
  notice_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  earliest_release_at TIMESTAMPTZ NOT NULL,
  first_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  first_approved_at TIMESTAMPTZ,
  second_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  second_approved_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  idempotency_key VARCHAR(255) NOT NULL,
  reject_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lender_withdrawals_idempotency UNIQUE (idempotency_key),
  CONSTRAINT lender_withdrawal_approvers_distinct CHECK (
    first_approved_by IS NULL OR second_approved_by IS NULL OR first_approved_by <> second_approved_by
  )
);

CREATE INDEX IF NOT EXISTS idx_lender_withdrawals_user ON lender_withdrawal_requests (lender_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lender_withdrawals_release ON lender_withdrawal_requests (earliest_release_at, status);

CREATE TABLE IF NOT EXISTS lender_tax_statements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tax_year INTEGER NOT NULL CHECK (tax_year >= 2000 AND tax_year <= 2100),
  currency_code VARCHAR(3) NOT NULL DEFAULT 'USD',
  total_interest_cents BIGINT NOT NULL DEFAULT 0,
  total_principal_returned_cents BIGINT NOT NULL DEFAULT 0,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lender_user_id, tax_year)
);

CREATE TABLE IF NOT EXISTS lender_audit_events (
  id BIGSERIAL PRIMARY KEY,
  event_type VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id UUID,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lender_audit_events_entity ON lender_audit_events (entity_type, entity_id, created_at DESC);