-- Immutable idempotency evidence for new quote/invoice creation. Historical
-- rows remain unbound; never manufacture authorization or public tokens.
ALTER TABLE business_invoices ADD COLUMN create_request_id uuid,
 ADD COLUMN create_request_digest bytea CHECK(create_request_digest IS NULL OR octet_length(create_request_digest)=32),
 ADD CONSTRAINT business_invoice_create_request_pair CHECK((create_request_id IS NULL)=(create_request_digest IS NULL));
ALTER TABLE business_quotes ADD COLUMN create_request_id uuid,
 ADD COLUMN create_request_digest bytea CHECK(create_request_digest IS NULL OR octet_length(create_request_digest)=32),
 ADD CONSTRAINT business_quote_create_request_pair CHECK((create_request_id IS NULL)=(create_request_digest IS NULL));
CREATE UNIQUE INDEX business_invoice_create_request_once ON business_invoices(business_id,create_request_id) WHERE create_request_id IS NOT NULL;
CREATE UNIQUE INDEX business_quote_create_request_once ON business_quotes(business_id,create_request_id) WHERE create_request_id IS NOT NULL;
CREATE UNIQUE INDEX business_stock_manual_operation_once ON business_product_stock_history(variant_id,reference_id)
 WHERE reference_type='hub_manual_adjustment';
CREATE FUNCTION business_draft_request_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.create_request_id,NEW.create_request_digest) IS DISTINCT FROM (OLD.create_request_id,OLD.create_request_digest)
 THEN RAISE EXCEPTION 'Draft request evidence is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER business_invoice_request_guard BEFORE UPDATE ON business_invoices FOR EACH ROW EXECUTE FUNCTION business_draft_request_immutable();
CREATE TRIGGER business_quote_request_guard BEFORE UPDATE ON business_quotes FOR EACH ROW EXECUTE FUNCTION business_draft_request_immutable();
REVOKE ALL ON FUNCTION business_draft_request_immutable() FROM PUBLIC;
