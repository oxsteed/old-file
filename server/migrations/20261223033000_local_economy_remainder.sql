-- Local Economy Backbone remainder (D-2900..D-2907, spec 2026-12-22).
-- The flagged P1/P2/P3 remainder composes the same registry primitives;
-- no module invents identity, money, search or notifications:
--   * NotificationOutbox: state changes enqueue a notice in the same
--     transaction; a worker delivers through the one notification
--     service after commit, deduped, with backoff. No narrative, amount
--     or health detail is stored on the outbox row.
--   * DocumentVault + DocumentShare: resident-owned document references
--     (title and reference ciphertext only, never a public URL) shared
--     to one facility under a scoped, expiring, revocable grant. Every
--     share and operator read is audited.
--   * Referral: resident-consented referral/transport to an orderable
--     destination offering; the receiving operator accepts or declines.
--     Accepting never auto-books and never creates a charge.
--   * InventoryLot + LotAllocation: FEFO lots under the existing stock
--     item. Booking allocates earliest-expiry first and restores the
--     same lots on cancel; the stock-item quantity stays the cache.
--   * SavingsWithdrawal: resident request reserves against the saved
--     balance, the facility operator (or admin) attests exact cash paid
--     with a receipt, and the resident confirms receipt or disputes.
--     No live rail, no silent ledger correction.
--   * SettlementBatch/Line: paid charges settle once into a facility
--     batch (unique charge link); payroll/merchant lines are exact
--     cash attestations capped by the collected basis. Subsidy is a
--     funder receivable, shown separately, never counted as collected.
-- Deletes: silent state changes (every resident/operator transition now
-- enqueues a notice), support-only document/referral handling, quantity-
-- only stock with no lot/expiry truth, closed-plan savings with no
-- withdrawal path, and ad-hoc operator payroll with no settlement batch.
-- Nothing seeds a town, facility, document, lot, price or balance.
-- Discover/palette projection needs no schema: the palette entry rides
-- the existing invite-only feature projection (D-2901), so it appears
-- only for invited residents and after control-state graduation.

CREATE TABLE IF NOT EXISTS le_notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id UUID NOT NULL REFERENCES users (id),
  event_kind TEXT NOT NULL CHECK (event_kind IN (
    'appointment_booked', 'appointment_cancelled', 'appointment_status',
    'ticket_opened', 'ticket_status', 'charge_created', 'charge_settled',
    'milestone_status', 'milestone_confirmed', 'care_plan_status',
    'alert_published', 'referral_created', 'referral_status',
    'document_shared', 'savings_withdrawal_status', 'settlement_status',
    'meter_account_status')),
  entity_kind TEXT NOT NULL CHECK (char_length(entity_kind) BETWEEN 1 AND 40),
  entity_id UUID NOT NULL,
  dedupe_key TEXT NOT NULL CHECK (char_length(dedupe_key) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  last_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dedupe_key)
);
CREATE INDEX IF NOT EXISTS le_notification_outbox_due_idx
  ON le_notification_outbox (status, next_attempt_at)
  WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS le_notification_outbox_recipient_idx
  ON le_notification_outbox (recipient_user_id, created_at DESC);

-- DocumentVault: the resident owns the record. The file bytes stay in
-- the private system that issued the reference (media/verify/operator
-- record); the vault stores only ciphertext title + reference, so a
-- database copy never yields a document or a usable link.
CREATE TABLE IF NOT EXISTS le_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  kind TEXT NOT NULL CHECK (kind IN (
    'identity', 'health', 'education', 'permit', 'housing',
    'agriculture', 'elder_care', 'funeral', 'other')),
  title_ciphertext TEXT,
  reference_ciphertext TEXT NOT NULL,
  reference_hash TEXT NOT NULL,
  expires_on DATE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked', 'archived')),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_documents_idempotency_idx
  ON le_documents (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_documents_user_idx
  ON le_documents (user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS le_document_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES le_documents (id),
  user_id UUID NOT NULL REFERENCES users (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  scope TEXT NOT NULL DEFAULT 'view_reference'
    CHECK (scope IN ('view_reference', 'verify_only')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS le_document_shares_active_idx
  ON le_document_shares (document_id, facility_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS le_document_shares_facility_idx
  ON le_document_shares (facility_id, status, expires_at);
CREATE INDEX IF NOT EXISTS le_document_shares_user_idx
  ON le_document_shares (user_id, status, created_at DESC);

-- Referral/transport: consent is recorded with the referral; the reason
-- is ciphertext bound to the resident. Destination must be orderable at
-- creation and again at acceptance, so a closed facility cannot accept
-- a resident it cannot serve.
CREATE TABLE IF NOT EXISTS le_referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  kind TEXT NOT NULL DEFAULT 'referral'
    CHECK (kind IN ('referral', 'transport')),
  source_facility_id UUID REFERENCES le_facilities (id),
  destination_offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  destination_facility_id UUID NOT NULL REFERENCES le_facilities (id),
  consent_id UUID REFERENCES le_consent_records (id),
  document_id UUID REFERENCES le_documents (id),
  transport_needed BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'completed', 'cancelled')),
  reason_ciphertext TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_referrals_idempotency_idx
  ON le_referrals (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_referrals_user_idx
  ON le_referrals (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_referrals_destination_idx
  ON le_referrals (destination_facility_id, status, created_at DESC);

-- Inventory lots: received quantity is history, on-hand moves only by
-- allocation, restore, or an audited adjustment/write-off. Expired or
-- quarantined lots never project and never allocate.
CREATE TABLE IF NOT EXISTS le_inventory_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id UUID NOT NULL REFERENCES le_stock_items (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  lot_code TEXT NOT NULL CHECK (char_length(lot_code) BETWEEN 1 AND 80),
  quantity_received INTEGER NOT NULL CHECK (quantity_received > 0),
  quantity_on_hand INTEGER NOT NULL CHECK (quantity_on_hand >= 0),
  expires_on DATE,
  cold_chain_ok BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'quarantined', 'depleted', 'archived')),
  received_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (quantity_on_hand <= quantity_received),
  UNIQUE (stock_item_id, lot_code)
);
CREATE INDEX IF NOT EXISTS le_inventory_lots_fefo_idx
  ON le_inventory_lots (stock_item_id, status, expires_on, created_at);
CREATE INDEX IF NOT EXISTS le_inventory_lots_facility_idx
  ON le_inventory_lots (facility_id, status, expires_on);

CREATE TABLE IF NOT EXISTS le_lot_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id UUID NOT NULL REFERENCES le_inventory_lots (id),
  appointment_id UUID NOT NULL REFERENCES le_appointments (id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'allocated'
    CHECK (status IN ('allocated', 'restored')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lot_id, appointment_id)
);
CREATE INDEX IF NOT EXISTS le_lot_allocations_appointment_idx
  ON le_lot_allocations (appointment_id, status);

-- Savings withdrawal: requested/approved amounts reserve against the
-- saved balance; attested payout deducts exactly once; resident
-- confirmation closes it, a dispute freezes it for admin resolution
-- (restore or complete, audited, never automatic).
CREATE TABLE IF NOT EXISTS le_savings_withdrawals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  savings_plan_id UUID NOT NULL REFERENCES le_savings_plans (id),
  user_id UUID NOT NULL REFERENCES users (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled',
      'paid_pending_confirm', 'completed', 'disputed')),
  receipt_ref TEXT,
  attested_by UUID REFERENCES users (id),
  attested_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users (id),
  dispute_detail_ciphertext TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status NOT IN ('paid_pending_confirm', 'completed', 'disputed')
    OR (receipt_ref IS NOT NULL AND attested_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS le_savings_withdrawals_idempotency_idx
  ON le_savings_withdrawals (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_savings_withdrawals_plan_idx
  ON le_savings_withdrawals (savings_plan_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_savings_withdrawals_facility_idx
  ON le_savings_withdrawals (facility_id, status, created_at DESC);

-- Settlement batches: a paid charge settles into exactly one batch
-- (unique link). Collected basis is cash due collected plus savings
-- applied (operator-held cash applied to the charge); subsidy is a
-- funder receivable snapshot, never collected basis. Payroll/merchant
-- lines attest exact cash out, capped by the basis, payee never attests
-- their own line.
CREATE TABLE IF NOT EXISTS le_settlement_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  operator_id UUID NOT NULL REFERENCES le_operators (id),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  collected_minor BIGINT NOT NULL DEFAULT 0 CHECK (collected_minor >= 0),
  subsidy_receivable_minor BIGINT NOT NULL DEFAULT 0
    CHECK (subsidy_receivable_minor >= 0),
  charge_count INTEGER NOT NULL DEFAULT 0 CHECK (charge_count >= 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'completed', 'cancelled')),
  created_by UUID REFERENCES users (id),
  approved_by UUID REFERENCES users (id),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (period_end >= period_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS le_settlement_batches_idempotency_idx
  ON le_settlement_batches (facility_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_settlement_batches_facility_idx
  ON le_settlement_batches (facility_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS le_settlement_batch_charges (
  batch_id UUID NOT NULL REFERENCES le_settlement_batches (id),
  charge_id UUID NOT NULL UNIQUE REFERENCES le_charges (id),
  collected_minor BIGINT NOT NULL CHECK (collected_minor >= 0),
  subsidy_minor BIGINT NOT NULL DEFAULT 0 CHECK (subsidy_minor >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (batch_id, charge_id)
);

CREATE TABLE IF NOT EXISTS le_settlement_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES le_settlement_batches (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  kind TEXT NOT NULL CHECK (kind IN ('payroll', 'merchant')),
  payee_user_id UUID NOT NULL REFERENCES users (id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'cancelled')),
  receipt_ref TEXT,
  attested_by UUID REFERENCES users (id),
  attested_at TIMESTAMPTZ,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status <> 'paid'
    OR (receipt_ref IS NOT NULL AND attested_by IS NOT NULL
      AND attested_by <> payee_user_id))
);
CREATE UNIQUE INDEX IF NOT EXISTS le_settlement_lines_idempotency_idx
  ON le_settlement_lines (batch_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_settlement_lines_batch_idx
  ON le_settlement_lines (batch_id, status, created_at);
CREATE INDEX IF NOT EXISTS le_settlement_lines_payee_idx
  ON le_settlement_lines (payee_user_id, status, created_at DESC);
