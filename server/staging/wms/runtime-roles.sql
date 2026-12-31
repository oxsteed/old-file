-- OWNER-REVIEWED PROVISIONING CANDIDATE ONLY. NOT A MIGRATION.
-- Apply to an isolated review database first. No passwords, LOGIN, grants to
-- existing app principals or runtime activation. Never run on production
-- simply because the five additive schema migrations have been installed.
-- Existing roles cause an error rather than silently widening permissions.
BEGIN;
SET LOCAL search_path TO pg_catalog,public,pg_temp;
CREATE ROLE oxsteed_wms_operator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE oxsteed_wms_client NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oxsteed_wms_operator,oxsteed_wms_client;
GRANT SELECT ON wms_tenants,wms_clients,wms_custodies,wms_assignments,wms_policies,wms_zones,wms_bins,
  wms_items,wms_uoms,wms_skus,wms_operations,wms_lpns,wms_receipt_lines,wms_movements,wms_outbox,
  wms_asns,wms_asn_lines,wms_reconciliations,wms_counts,wms_observations,wms_count_cancellations,
  wms_custody_items,wms_lpn_positions,wms_line_balances,wms_inventory_ledger,wms_asn_status,wms_count_status,
  wms_dispatch_grants,wms_out_orders,wms_out_lines,wms_out_steps,wms_pick_tasks,wms_waves,
  wms_dispatch_candidates,wms_out_stock,wms_out_status,wms_next_pick,wms_inbound_windows
  TO oxsteed_wms_operator;
GRANT INSERT ON wms_policies,wms_zones,wms_bins,wms_items,wms_uoms,wms_skus,wms_operations,wms_lpns,
  wms_receipt_lines,wms_movements,wms_asns,wms_asn_lines,wms_reconciliations,wms_counts,wms_observations,
  wms_count_cancellations,wms_out_orders,wms_out_lines,wms_out_steps,wms_pick_tasks,wms_waves TO oxsteed_wms_operator;
GRANT SELECT(id,country,is_active,deleted_at) ON users TO oxsteed_wms_operator;
GRANT SELECT(id,business_name,is_active,deleted_at) ON businesses TO oxsteed_wms_operator;
GRANT SELECT(id,code,name,country,is_active,is_cold_storage) ON warehouses TO oxsteed_wms_operator;
GRANT SELECT(id,business_id,name,is_active,deleted_at) ON business_products TO oxsteed_wms_operator;
GRANT SELECT(id,product_id,variant_name) ON business_product_variants TO oxsteed_wms_operator;
GRANT EXECUTE ON FUNCTION wms_lock_scope(uuid,text,uuid),wms_lock_variant(integer,uuid),
  wms_lock_dispatch(uuid,uuid),wms_destinations(uuid,uuid,text,boolean) TO oxsteed_wms_operator;
GRANT SELECT ON wms_portal_scopes,wms_line_balances,wms_custody_items,wms_out_status,wms_out_lines,
  wms_lpns,wms_asns,wms_asn_status,wms_reconciliations,wms_inbound_windows,wms_charge_history TO oxsteed_wms_client;
GRANT INSERT ON wms_inbound_windows TO oxsteed_wms_client;
GRANT EXECUTE ON FUNCTION wms_lock_portal(uuid,uuid,text) TO oxsteed_wms_client;
GRANT USAGE ON SEQUENCE wms_movements_seq_seq TO oxsteed_wms_operator;
COMMIT;
