-- Group 15 Slice 6h (786-790, D-865/D-866): supplier-handled returns.
--
-- Verify-first: the G1 model (migration 20261119210300) already records
-- order-level return requests in order_return_requests with a
-- requested/approved/declined/refunded/cancelled status set, one open
-- request per order, an admin decide leg, and a merchant/admin queue.
-- Nothing in it is line-level, nothing records a transition history,
-- and nothing lets the supplier review, replace, or track a return —
-- that is what this slice adds, extending the table rather than
-- inventing a parallel returns model.
--
-- No money moves here: refunds stay in the existing marketplace refund
-- path, and the refund settlement marks an approved return 'refunded'
-- only on a full refund (CP5). A replacement moves no money.
--
-- 1. The status set grows with the return lifecycle: return_shipped
-- (the buyer shipped the item back), received (the supplier has it),
-- replacement_shipped (resolution: the replacement is on its way).
-- The one-open-per-order index grows with the new in-flight states, so
-- a second request still 409s while any return on the order is open.
ALTER TABLE order_return_requests
  DROP CONSTRAINT IF EXISTS order_return_requests_status_check;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'order_return_requests_status_check'
      AND conrelid = 'order_return_requests'::regclass
  ) THEN
    ALTER TABLE order_return_requests
      ADD CONSTRAINT order_return_requests_status_check
      CHECK (status IN ('requested', 'approved', 'declined', 'refunded',
                        'cancelled', 'return_shipped', 'received',
                        'replacement_shipped'));
  END IF;
END $$;

ALTER TABLE order_return_requests
  ADD COLUMN IF NOT EXISTS supplier_note TEXT;

DROP INDEX IF EXISTS idx_order_return_requests_one_open;
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_return_requests_one_open
  ON order_return_requests (order_id)
  WHERE status IN ('requested', 'approved', 'return_shipped', 'received');

-- 2. Line-level quantities (786, D-866): which order lines the buyer
-- returns, and how many units of each. The quantity is bounded by the
-- delivered (fulfilled) units in the service, never stored beyond that;
-- the CHECK here is the second line of defense (positive only).
CREATE TABLE IF NOT EXISTS order_return_request_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_request_id UUID NOT NULL REFERENCES order_return_requests(id) ON DELETE CASCADE,
  order_item_id BIGINT NOT NULL REFERENCES marketplace_order_items(id) ON DELETE CASCADE,
  quantity INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_return_request_lines_quantity_check CHECK (quantity > 0),
  CONSTRAINT order_return_request_lines_one_per_item UNIQUE (return_request_id, order_item_id)
);
CREATE INDEX IF NOT EXISTS idx_order_return_request_lines_return
  ON order_return_request_lines (return_request_id);

-- 3. Transition events (789, D-869): the audit trail the buyer reads
-- as the return timeline. Every status change writes one row in the
-- same transaction as the change, with the actor who made it; a
-- missing event row can never make a transition look unrecorded,
-- because the event and the status move together.
CREATE TABLE IF NOT EXISTS order_return_request_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_request_id UUID NOT NULL REFERENCES order_return_requests(id) ON DELETE CASCADE,
  event VARCHAR(40) NOT NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_return_request_events_event_check
    CHECK (event IN ('requested', 'approved', 'declined', 'cancelled',
                     'return_shipped', 'received', 'replacement_recorded',
                     'replacement_shipped', 'replacement_delivered', 'refunded'))
);
CREATE INDEX IF NOT EXISTS idx_order_return_request_events_return
  ON order_return_request_events (return_request_id, created_at);

-- 4. Replacements (788, D-868): one active replacement per return — a
-- product or a supplier kit, in the quantity the buyer gets back. The
-- replacement ships on its own shipment state (pending/shipped/
-- delivered) and never touches the order row, which is already
-- completed. Exactly one of product_id / kit_id is set; the partial
-- unique index is the race backstop for the one-active rule.
CREATE TABLE IF NOT EXISTS order_return_replacements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_request_id UUID NOT NULL REFERENCES order_return_requests(id) ON DELETE CASCADE,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  replacement_type VARCHAR(20) NOT NULL,
  product_id UUID REFERENCES marketplace_products(id) ON DELETE SET NULL,
  kit_id BIGINT REFERENCES affiliate_supplier_kits(id) ON DELETE SET NULL,
  quantity INT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  tracking_number VARCHAR(255),
  shipped_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_return_replacements_type_check
    CHECK (replacement_type IN ('product', 'kit')),
  CONSTRAINT order_return_replacements_quantity_check CHECK (quantity > 0),
  CONSTRAINT order_return_replacements_status_check
    CHECK (status IN ('pending', 'shipped', 'delivered')),
  CONSTRAINT order_return_replacements_one_target_check
    CHECK ((product_id IS NOT NULL) <> (kit_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_return_replacements_one_active
  ON order_return_replacements (return_request_id)
  WHERE status IN ('pending', 'shipped');
CREATE INDEX IF NOT EXISTS idx_order_return_replacements_return
  ON order_return_replacements (return_request_id, created_at);
