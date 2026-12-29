-- Synthetic proof reader only. No role inheritance, no live grant/route.
CREATE ROLE proof_funded_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA public TO proof_funded_reader;
GRANT SELECT ON wms_commerce_order_holds,wms_out_status,wms_commerce_offers,wms_custodies,wms_clients,wms_tenants,
 wms_assignments,wms_dispatch_grants,wms_commerce_hold_grants,wms_out_lines,wms_pick_tasks,wms_movements,
 wms_receipt_lines,wms_assembly_outputs,wms_assembly_quality_releases TO proof_funded_reader;
GRANT SELECT (id,is_active,deleted_at,user_id) ON businesses TO proof_funded_reader;
GRANT SELECT (id,country,is_active) ON warehouses TO proof_funded_reader;
GRANT SELECT (id,country,is_active,deleted_at) ON users TO proof_funded_reader;
GRANT SELECT(id,status,currency_code,total_cents,subtotal_cents,tax_cents,shipping_cents,discount_cents,
 payment_method,bonus_paid_minor,credit_paid_minor) ON marketplace_orders TO proof_funded_reader;
GRANT SELECT(id,order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,tax_cents,shipping_cents,
 discount_cents,total_cents,bonus_paid_minor,credit_paid_minor,manual_paid_minor) ON marketplace_suborders TO proof_funded_reader;
GRANT SELECT(id,order_id,suborder_id,product_id,quantity,unit_price_cents,total_price_cents,fulfilled_quantity)
 ON marketplace_order_items TO proof_funded_reader;
GRANT SELECT(id,order_id,payment_intent_id,status,currency,amount_cents,refunded_amount_cents,completed_at,metadata)
 ON marketplace_transactions TO proof_funded_reader;
GRANT SELECT(id,source,source_business_id,business_product_id,currency,is_digital) ON marketplace_products TO proof_funded_reader;
GRANT SELECT(order_id,transaction_id) ON marketplace_transaction_refunds TO proof_funded_reader;
GRANT SELECT(order_id) ON marketplace_credit_allocations,marketplace_manual_payments,marketplace_stock_reservations TO proof_funded_reader;
GRANT SELECT(stripe_payment_intent_id) ON stripe_chargebacks TO proof_funded_reader;
GRANT SELECT(order_id,status) ON order_return_requests TO proof_funded_reader;
