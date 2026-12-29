-- Disposable upstream shape only, not a migration. Exact columns queried
-- from 129/134/596 marketplace migrations, 20261223150000 suborders,
-- 20261129085144 fulfillment and current checkout/refund readers.
ALTER TABLE marketplace_products ADD COLUMN currency char(3) NOT NULL DEFAULT 'USD', ADD COLUMN is_digital boolean NOT NULL DEFAULT false;
CREATE TABLE marketplace_orders (
 id bigint PRIMARY KEY,customer_id uuid NOT NULL REFERENCES users(id),status text NOT NULL,
 currency_code char(3) NOT NULL,total_cents bigint NOT NULL,subtotal_cents bigint NOT NULL,
 tax_cents bigint NOT NULL DEFAULT 0,shipping_cents bigint NOT NULL DEFAULT 0,discount_cents bigint NOT NULL DEFAULT 0,
 payment_method text,bonus_paid_minor bigint NOT NULL DEFAULT 0,credit_paid_minor bigint NOT NULL DEFAULT 0);
CREATE TABLE marketplace_suborders (
 id bigint PRIMARY KEY,order_id bigint NOT NULL REFERENCES marketplace_orders(id),seller_business_id integer REFERENCES businesses(id),
 seller_owner_id uuid REFERENCES users(id),status text NOT NULL,currency_code char(3) NOT NULL,subtotal_cents bigint NOT NULL,
 tax_cents bigint NOT NULL DEFAULT 0,shipping_cents bigint NOT NULL DEFAULT 0,discount_cents bigint NOT NULL DEFAULT 0,
 total_cents bigint NOT NULL,bonus_paid_minor bigint NOT NULL DEFAULT 0,credit_paid_minor bigint NOT NULL DEFAULT 0,manual_paid_minor bigint NOT NULL DEFAULT 0);
CREATE TABLE marketplace_order_items (
 id bigint PRIMARY KEY,order_id bigint NOT NULL REFERENCES marketplace_orders(id),suborder_id bigint REFERENCES marketplace_suborders(id),
 product_id uuid NOT NULL REFERENCES marketplace_products(id),quantity integer NOT NULL CHECK(quantity>0),
 unit_price_cents bigint NOT NULL,total_price_cents bigint NOT NULL,fulfilled_quantity integer NOT NULL DEFAULT 0);
CREATE TABLE marketplace_transactions (
 id bigint PRIMARY KEY,order_id bigint NOT NULL REFERENCES marketplace_orders(id),payment_intent_id text NOT NULL UNIQUE,
 status text NOT NULL,currency char(3) NOT NULL,amount_cents bigint NOT NULL,refunded_amount_cents bigint NOT NULL DEFAULT 0,
 completed_at timestamptz,metadata jsonb,client_secret text,receipt_email text);
CREATE TABLE marketplace_transaction_refunds(id bigint PRIMARY KEY,order_id bigint REFERENCES marketplace_orders(id),transaction_id bigint REFERENCES marketplace_transactions(id));
CREATE TABLE marketplace_credit_allocations(id bigint PRIMARY KEY,order_id bigint REFERENCES marketplace_orders(id));
CREATE TABLE marketplace_manual_payments(id bigint PRIMARY KEY,order_id bigint REFERENCES marketplace_orders(id));
CREATE TABLE marketplace_stock_reservations(order_id bigint REFERENCES marketplace_orders(id),product_id uuid REFERENCES marketplace_products(id),PRIMARY KEY(order_id,product_id));
CREATE TABLE stripe_chargebacks(id bigint PRIMARY KEY,stripe_payment_intent_id text NOT NULL);
CREATE TABLE order_return_requests(id bigint PRIMARY KEY,order_id bigint REFERENCES marketplace_orders(id),status text NOT NULL);
