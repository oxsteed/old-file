-- Group 15 Slice 6e checkpoint 1 (771, 773; D-833, D-835): supplier
-- order decisions and escalations.
--
-- Verify-first: marketplace_orders has no supplier column and no
-- accept/decline leg anywhere; an order links to a partner only via
-- the commission-batch attribution rule (product affiliate_url + the
-- cart's helper_id, D-823) and durably via affiliate_commissions
-- rows. Acceptance and escalation are therefore per (order, program)
-- records, never mutations of the shared marketplace_orders row:
-- one order can carry items for several programs, and a supplier
-- decision must never rewrite another program's view of it. A
-- decision row is itself the audit record (decided_by/at); an
-- escalation is the ops contact, resolved by an admin in-transaction
-- with an admin-audit row (CP3). Nothing here moves money.
CREATE TABLE IF NOT EXISTS affiliate_supplier_order_decisions (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  decision VARCHAR(20) NOT NULL CHECK (decision IN ('accepted', 'declined')),
  decided_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason VARCHAR(500),
  CONSTRAINT affiliate_supplier_order_decisions_one_per_order_program UNIQUE (order_id, affiliate_program_id)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_order_decision_program
  ON affiliate_supplier_order_decisions(affiliate_program_id, decided_at DESC);
CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_order_decision_order
  ON affiliate_supplier_order_decisions(order_id, affiliate_program_id);

CREATE TABLE IF NOT EXISTS affiliate_supplier_order_escalations (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  raised_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason VARCHAR(50) NOT NULL CHECK (reason IN ('unaccepted', 'fulfillment_stuck', 'buyer_reported', 'other')),
  description VARCHAR(2000) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_order_escalation_program
  ON affiliate_supplier_order_escalations(affiliate_program_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_order_escalation_order
  ON affiliate_supplier_order_escalations(order_id, status);
