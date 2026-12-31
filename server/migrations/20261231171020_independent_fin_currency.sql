-- New records carry their own denomination. Historical rows without evidence
-- remain NULL; never relabel them using today's business profile currency.
ALTER TABLE business_recurring_billing ADD COLUMN IF NOT EXISTS currency_code VARCHAR(3);
ALTER TABLE business_recurring_billing ADD COLUMN IF NOT EXISTS billing_anchor_day SMALLINT CHECK (billing_anchor_day BETWEEN 1 AND 31);
ALTER TABLE business_invoices ADD COLUMN IF NOT EXISTS recurring_due_date DATE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_business_invoice_recurring_due ON business_invoices(recurring_billing_id,recurring_due_date)
 WHERE recurring_billing_id IS NOT NULL AND recurring_due_date IS NOT NULL AND status <> 'cancelled';
ALTER TABLE business_expenses ADD COLUMN IF NOT EXISTS create_request_id VARCHAR(128);
ALTER TABLE business_expenses ADD COLUMN IF NOT EXISTS create_request_hash VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_business_expense_create_request ON business_expenses(business_id,created_by,create_request_id) WHERE create_request_id IS NOT NULL;
ALTER TABLE business_cost_snapshots ADD COLUMN IF NOT EXISTS currency_code VARCHAR(3);
-- Explicit proof that an attempt passed its execution gate. An old pending
-- reservation may have been written before approval, so do not backfill it.
ALTER TABLE payment_refund_attempts ADD COLUMN IF NOT EXISTS execution_authorized_at TIMESTAMPTZ;
ALTER TABLE payment_refund_attempts ADD COLUMN IF NOT EXISTS movement_approval_id BIGINT;
-- movement_approval_id is deliberately not an FK: the checker holds the
-- approval row FOR UPDATE while authorizing the separately durable provider
-- reservation, so a cross-transaction FK lock would deadlock. Worker checks
-- the exact approval ID and state before it can resume that reservation.
