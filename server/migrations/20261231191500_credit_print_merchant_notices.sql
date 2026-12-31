-- Merchant notices do not use the personal wallet notification outbox.
-- Persist only committed sale/transaction references and the assigned
-- cashier. No customer identity, amount, portrait, PIN or QR is copied.
CREATE TABLE credit_print_merchant_notices (
  id BIGSERIAL PRIMARY KEY,
  sale_id UUID NOT NULL REFERENCES credit_print_sales(id) ON DELETE RESTRICT,
  transaction_id UUID NOT NULL REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN ('paid','refunded')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','completed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts>=0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_token UUID,
  lease_until TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (transaction_id,recipient_user_id,event_type),
  CHECK ((lease_token IS NULL)=(lease_until IS NULL)),
  CHECK ((state='pending')=(completed_at IS NULL)),
  CHECK (state='pending' OR lease_token IS NULL)
);
CREATE INDEX idx_credit_print_merchant_notice_due ON credit_print_merchant_notices(next_attempt_at,id) WHERE state='pending';
