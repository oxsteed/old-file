-- A physical return is a set of purchased lines for one seller, not an
-- authorization to see or decide the whole checkout. Historical records
-- retain their original scope; they are not assigned guessed sellers.
ALTER TABLE order_return_requests
  ADD COLUMN seller_suborder_id bigint REFERENCES marketplace_suborders(id) ON DELETE SET NULL,
  ADD COLUMN supplier_program_id bigint REFERENCES affiliate_programs(id) ON DELETE SET NULL,
  ADD COLUMN scope_version smallint NOT NULL DEFAULT 0 CHECK(scope_version IN(0,1));
DROP INDEX IF EXISTS idx_order_return_requests_one_open;
CREATE UNIQUE INDEX idx_order_return_requests_legacy_one_open ON order_return_requests(order_id)
 WHERE scope_version=0 AND status IN('requested','approved','return_shipped','received');
CREATE INDEX idx_order_return_requests_seller_scope ON order_return_requests(seller_suborder_id,status);
CREATE INDEX idx_order_return_request_lines_item ON order_return_request_lines(order_item_id);
-- Recover *only* exact historical scope where every existing returned
-- line references the same stored seller child. No parent inference.
WITH exact AS (
 SELECT r.id,MIN(oi.suborder_id) AS suborder_id
 FROM order_return_requests r JOIN order_return_request_lines l ON l.return_request_id=r.id
 JOIN marketplace_order_items oi ON oi.id=l.order_item_id
 JOIN marketplace_suborders so ON so.id=oi.suborder_id AND so.order_id=r.order_id
 GROUP BY r.id HAVING COUNT(*)=(SELECT COUNT(*) FROM order_return_request_lines x WHERE x.return_request_id=r.id)
   AND COUNT(DISTINCT oi.suborder_id)=1
)
UPDATE order_return_requests r SET seller_suborder_id=exact.suborder_id FROM exact WHERE r.id=exact.id;
WITH exact_program AS (
 SELECT r.id,MIN(ap.id) AS program_id
 FROM order_return_requests r JOIN order_return_request_lines l ON l.return_request_id=r.id
 JOIN marketplace_order_items oi ON oi.id=l.order_item_id AND oi.order_id=r.order_id AND oi.attribution_kind IS NULL
 JOIN affiliate_programs ap ON ap.id=oi.affiliate_program_id AND ap.helper_id=oi.affiliate_helper_id
 LEFT JOIN marketplace_suborders so ON so.id=oi.suborder_id
 WHERE so.seller_business_id IS NULL
 GROUP BY r.id HAVING COUNT(*)=(SELECT COUNT(*) FROM order_return_request_lines x WHERE x.return_request_id=r.id)
   AND COUNT(DISTINCT ap.id)=1
)
UPDATE order_return_requests r SET supplier_program_id=exact_program.program_id FROM exact_program WHERE r.id=exact_program.id;


-- Shared order lock serializes competing line requests, including mixed
-- deployments. A request cannot claim another order's line or carry an
-- overlapping line while a different active return owns that same line.
CREATE OR REPLACE FUNCTION enforce_physical_return_line_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request_row order_return_requests%ROWTYPE; parent_id bigint; line_suborder bigint; received integer; used integer;
BEGIN
 SELECT * INTO STRICT request_row FROM order_return_requests WHERE id=NEW.return_request_id;
 PERFORM 1 FROM marketplace_orders WHERE id=request_row.order_id FOR UPDATE;
 SELECT oi.order_id,oi.suborder_id,CASE
   WHEN so.id IS NOT NULL AND so.fulfillment_state<>'legacy_unverified' THEN COALESCE((
      SELECT SUM(sl.quantity) FROM marketplace_shipment_lines sl JOIN marketplace_shipments sh ON sh.id=sl.shipment_id
      WHERE sl.order_item_id=oi.id AND sl.suborder_id=oi.suborder_id AND sh.received_at IS NOT NULL),0)
   WHEN mo.status='completed' AND mo.delivered_at IS NOT NULL THEN COALESCE(oi.fulfilled_quantity,0)
   ELSE 0 END
 INTO STRICT parent_id,line_suborder,received
 FROM marketplace_order_items oi JOIN marketplace_orders mo ON mo.id=oi.order_id
 LEFT JOIN marketplace_suborders so ON so.id=oi.suborder_id WHERE oi.id=NEW.order_item_id;
 IF parent_id<>request_row.order_id OR (request_row.scope_version=1 AND line_suborder IS DISTINCT FROM request_row.seller_suborder_id) THEN
   RAISE EXCEPTION 'Return line is outside its purchased seller scope' USING ERRCODE='23514';
 END IF;
 IF EXISTS (SELECT 1 FROM order_return_request_lines l JOIN order_return_requests r ON r.id=l.return_request_id
     WHERE l.order_item_id=NEW.order_item_id AND r.id<>NEW.return_request_id
       AND r.status IN('requested','approved','return_shipped','received')) THEN
   RAISE EXCEPTION 'Purchased line already has an active physical return' USING ERRCODE='23505';
 END IF;
 IF request_row.scope_version=1 THEN
   SELECT COALESCE(SUM(l.quantity),0) INTO used FROM order_return_request_lines l JOIN order_return_requests r ON r.id=l.return_request_id
    WHERE l.order_item_id=NEW.order_item_id AND r.status NOT IN('cancelled','declined');
   IF used+NEW.quantity>received THEN
      RAISE EXCEPTION 'Return exceeds actually received purchase units' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END
$$;
CREATE TRIGGER physical_return_line_scope BEFORE INSERT ON order_return_request_lines
 FOR EACH ROW EXECUTE FUNCTION enforce_physical_return_line_scope();

-- Every actual receipt has a replay key, actor and exact unit disposition.
-- Partial receipts accumulate but cannot claim the same units twice.
CREATE TABLE marketplace_return_receipts (
 id uuid PRIMARY KEY,
 return_request_id uuid NOT NULL REFERENCES order_return_requests(id) ON DELETE CASCADE,
 received_by uuid REFERENCES users(id) ON DELETE SET NULL,
 input_fingerprint char(64) NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_marketplace_return_receipts_request ON marketplace_return_receipts(return_request_id);
CREATE TABLE marketplace_return_receipt_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 receipt_id uuid NOT NULL REFERENCES marketplace_return_receipts(id) ON DELETE CASCADE,
 return_line_id uuid NOT NULL REFERENCES order_return_request_lines(id) ON DELETE CASCADE,
 quantity integer NOT NULL CHECK(quantity>0),
 disposition text NOT NULL CHECK(disposition IN('restock','repair','discard')),
 variant_id uuid
);
CREATE INDEX idx_marketplace_return_receipt_lines_line ON marketplace_return_receipt_lines(return_line_id);
CREATE INDEX idx_marketplace_return_receipt_lines_receipt ON marketplace_return_receipt_lines(receipt_id);

-- Prior whole-order restocks already returned all quantities. A new
-- physical receipt moves only its proven sellable units against this
-- reservation anchor. Do not invent stock for absent reservations.
ALTER TABLE marketplace_stock_reservations ADD COLUMN restocked_quantity integer NOT NULL DEFAULT 0;
UPDATE marketplace_stock_reservations SET restocked_quantity=quantity WHERE status='restocked';
ALTER TABLE marketplace_stock_reservations ADD CONSTRAINT marketplace_stock_reservations_restocked_quantity_check
 CHECK(restocked_quantity>=0 AND restocked_quantity<=quantity);

ALTER TABLE order_return_request_events DROP CONSTRAINT order_return_request_events_event_check;
ALTER TABLE order_return_request_events ADD CONSTRAINT order_return_request_events_event_check
 CHECK(event IN('requested','approved','declined','cancelled','return_shipped','received','receipt_recorded',
 'replacement_recorded','replacement_shipped','replacement_delivered','refunded'));

-- Durable association before provider dispatch, never inferred from order
-- status or a coincidentally equal refund amount.
CREATE TABLE marketplace_return_refund_links(
 refund_id bigint PRIMARY KEY REFERENCES marketplace_transaction_refunds(id) ON DELETE CASCADE,
 return_request_id uuid NOT NULL UNIQUE REFERENCES order_return_requests(id) ON DELETE CASCADE,
 order_id bigint NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
 suborder_id bigint REFERENCES marketplace_suborders(id) ON DELETE CASCADE,
 amount_minor bigint NOT NULL CHECK(amount_minor>0),
 cash_minor bigint NOT NULL CHECK(cash_minor>=0),
 bonus_minor bigint NOT NULL CHECK(bonus_minor>=0),
 credit_minor bigint NOT NULL CHECK(credit_minor>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(amount_minor=cash_minor+bonus_minor+credit_minor)
);


CREATE OR REPLACE FUNCTION enforce_return_receipt_unit_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request_id uuid; line_request_id uuid; wanted integer; already integer;
BEGIN
 SELECT return_request_id INTO STRICT request_id FROM marketplace_return_receipts WHERE id=NEW.receipt_id;
 PERFORM 1 FROM order_return_requests WHERE id=request_id FOR UPDATE;
 SELECT return_request_id,quantity INTO STRICT line_request_id,wanted FROM order_return_request_lines WHERE id=NEW.return_line_id;
 IF line_request_id<>request_id THEN RAISE EXCEPTION 'Receipt line belongs to a different return' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(SUM(quantity),0) INTO already FROM marketplace_return_receipt_lines WHERE return_line_id=NEW.return_line_id;
 IF already+NEW.quantity>wanted THEN RAISE EXCEPTION 'Receipt exceeds returned quantity' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END
$$;
CREATE TRIGGER return_receipt_unit_scope BEFORE INSERT ON marketplace_return_receipt_lines
 FOR EACH ROW EXECUTE FUNCTION enforce_return_receipt_unit_scope();

CREATE OR REPLACE FUNCTION prevent_return_evidence_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Physical return evidence is immutable';
END
$$;
CREATE TRIGGER return_receipt_evidence_immutable BEFORE UPDATE OF return_request_id,input_fingerprint,received_at
 ON marketplace_return_receipts FOR EACH ROW EXECUTE FUNCTION prevent_return_evidence_mutation();
CREATE TRIGGER return_receipt_lines_immutable BEFORE UPDATE ON marketplace_return_receipt_lines
 FOR EACH ROW EXECUTE FUNCTION prevent_return_evidence_mutation();
CREATE TRIGGER return_refund_link_immutable BEFORE UPDATE ON marketplace_return_refund_links
 FOR EACH ROW EXECUTE FUNCTION prevent_return_evidence_mutation();
