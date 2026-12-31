-- Production records point exclusively to the canonical Credit journal;
-- no opening balances, private clearing accounts, or manual balance writes.
CREATE TABLE hub_financial_orders (
  order_id uuid NOT NULL REFERENCES hub_marketplace_orders(id) ON DELETE RESTRICT,
  attempt integer NOT NULL CHECK(attempt>0),
  custody_id uuid NOT NULL REFERENCES wms_custodies(id) ON DELETE RESTRICT,
  buyer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  seller_business_id integer NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  amount_minor bigint NOT NULL CHECK(amount_minor>0),
  currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
  fee_bps integer NOT NULL CHECK(fee_bps BETWEEN 0 AND 9999),
  hold_id uuid NOT NULL UNIQUE REFERENCES oxsteed_credit_holds(id) ON DELETE RESTRICT,
  purchase_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
  refund_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
  fee_minor bigint NOT NULL CHECK(fee_minor>=0 AND fee_minor<amount_minor),
  fee_state text NOT NULL DEFAULT 'not_due' CHECK(fee_state IN ('not_due','accrued','reversed','posted')),
  fee_transaction_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
  state text NOT NULL DEFAULT 'held' CHECK(state IN ('held','captured','released','expired','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(order_id,attempt),
  CHECK((state IN ('captured','refunded'))=(purchase_id IS NOT NULL)),
  CHECK(refund_id IS NULL OR state='refunded'),
  CHECK((fee_state='posted')=(fee_transaction_id IS NOT NULL))
);
CREATE UNIQUE INDEX hub_financial_orders_live ON hub_financial_orders(order_id) WHERE state IN ('held','captured','refunded');
CREATE TABLE hub_rental_funding (
  reservation_id uuid PRIMARY KEY REFERENCES wms_capacity_reservations(id) ON DELETE RESTRICT,
  custody_id uuid NOT NULL REFERENCES wms_custodies(id) ON DELETE RESTRICT,
  payer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  operator_business_id integer NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  amount_minor bigint NOT NULL CHECK(amount_minor>=0),
  currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
  purchase_transaction_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
  refund_transaction_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
  state text NOT NULL CHECK(state IN ('paid','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK((amount_minor=0)=(purchase_transaction_id IS NULL)),
  CHECK(refund_transaction_id IS NULL OR state='refunded')
);
CREATE INDEX hub_financial_orders_scope ON hub_financial_orders(custody_id,seller_business_id,created_at);
CREATE INDEX hub_rental_funding_scope ON hub_rental_funding(custody_id,payer_user_id,created_at);
-- Funding proof is checked on the WMS transition itself, not a prior HTTP
-- read. Other warehouse clients remain unaffected.
CREATE FUNCTION hub_rental_funding_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF (OLD.status,NEW.status) IN (('held','confirmed'),('confirmed','occupied'))
     AND EXISTS(SELECT FROM hub_ops_sites s WHERE s.custody_id=NEW.custody_id) THEN
    IF NOT EXISTS(SELECT FROM hub_rental_funding f
      JOIN wms_tenants tenant ON tenant.id=NEW.tenant_id
      LEFT JOIN oxsteed_credit_transactions p ON p.id=f.purchase_transaction_id
      LEFT JOIN oxsteed_credit_accounts a ON a.id=p.debit_account_id
      LEFT JOIN credit_participants cp ON cp.partner_id=p.partner_id AND cp.participant_type='rental_seller'
      WHERE f.reservation_id=NEW.id AND f.custody_id=NEW.custody_id
        AND f.payer_user_id=NEW.actor_id AND f.operator_business_id=tenant.operator_business_id
        AND f.currency_code=NEW.currency AND f.amount_minor=NEW.price_minor AND f.state='paid'
        AND (f.amount_minor=0 OR (p.transaction_type='purchase' AND p.status='posted' AND
          p.currency_code=f.currency_code AND p.amount_cents=f.amount_minor AND p.reference_type='hub_rental'
          AND p.reference_id=f.reservation_id::text AND a.account_type='customer_wallet' AND a.customer_id=f.payer_user_id
          AND cp.business_id=f.operator_business_id
          AND NOT EXISTS(SELECT FROM oxsteed_credit_transactions r WHERE r.transaction_type='refund'
            AND r.status='posted' AND r.reference_type='oxsteed_credit_purchase' AND r.reference_id=p.id::text))))
    THEN RAISE EXCEPTION 'Hub reservation requires verified funding' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hub_rental_funding_guard() FROM PUBLIC;
CREATE TRIGGER hub_rental_transition_funding BEFORE UPDATE OF status ON wms_capacity_reservations
  FOR EACH ROW EXECUTE FUNCTION hub_rental_funding_guard();
