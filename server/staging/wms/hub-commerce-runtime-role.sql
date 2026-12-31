-- Provisioning candidate, NOT a migration. Admin review and tests required.
-- NOLOGIN default: no live credentials, membership or operational activation.
BEGIN;
CREATE ROLE oxsteed_hub_commerce NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oxsteed_hub_commerce;
GRANT SELECT ON wms_custodies,wms_clients,wms_policies,wms_dispatch_grants,wms_custody_items,wms_commerce_bindings,
 wms_commerce_offers,wms_commerce_order_holds,wms_commerce_qa_stock,wms_out_status,wms_out_orders,wms_out_lines,wms_out_steps,
 wms_pick_tasks,wms_waves,wms_operations,wms_line_balances,wms_out_stock,wms_dispatch_candidates,wms_next_pick,
 wms_bins,wms_lpns,wms_receipt_lines,wms_movements,wms_portal_scopes TO oxsteed_hub_commerce;
GRANT SELECT(id,business_id,is_active,deleted_at) ON business_products TO oxsteed_hub_commerce;
GRANT SELECT(id,product_id) ON business_product_variants TO oxsteed_hub_commerce;
GRANT INSERT ON wms_commerce_bindings,wms_commerce_offers,wms_commerce_order_holds,wms_operations,wms_out_orders,wms_out_lines,
 wms_out_steps,wms_pick_tasks,wms_waves,wms_movements TO oxsteed_hub_commerce;
GRANT USAGE ON SEQUENCE wms_movements_seq_seq TO oxsteed_hub_commerce;
GRANT EXECUTE ON FUNCTION wms_lock_commerce_merchant(uuid,uuid,text,integer,uuid),wms_lock_commerce_denom(uuid,uuid,text,integer,uuid),
 wms_lock_commerce_hold(uuid,uuid,text),wms_lock_scope(uuid,text,uuid),wms_lock_variant(integer,uuid),wms_lock_dispatch(uuid,uuid),
 hub_marketplace_dispatch_permitted(uuid,uuid,uuid,text),hub_marketplace_task_permitted(uuid,uuid,uuid,text) TO oxsteed_hub_commerce;
COMMIT;
