-- A receipt for deferred collection always names an existing Credit hold.
ALTER TABLE credit_print_sales
  ADD COLUMN hold_id text UNIQUE,
  ADD COLUMN reserved_at timestamptz,
  ADD CONSTRAINT credit_print_reservation CHECK (
    (hold_id IS NULL) = (reserved_at IS NULL)
    AND (hold_id IS NULL OR matched_at IS NOT NULL));
CREATE INDEX credit_print_reserved ON credit_print_sales(terminal_id,reserved_at)
  WHERE hold_id IS NOT NULL;
CREATE INDEX credit_print_paid ON credit_print_sales(terminal_id,paid_at)
  WHERE purchase_id IS NOT NULL;
CREATE INDEX credit_print_refunded ON credit_print_sales(terminal_id,refunded_at)
  WHERE refund_id IS NOT NULL;
