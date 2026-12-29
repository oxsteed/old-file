-- Disposable native proof only; never provision these test grants on production.
-- Existing WMS runtime-roles.sql must have been loaded before this file.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE proof_operator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
CREATE ROLE proof_client LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
GRANT oxsteed_wms_operator TO proof_operator;
GRANT oxsteed_wms_client TO proof_client;
-- Explicit append/read-only experimental assembly privileges for trusted
-- server principals. These are not safe arbitrary-SQL tenant credentials.
GRANT SELECT ON wms_assembly_bom_drafts,wms_assembly_bom_approvals,
  wms_assembly_plans,wms_out_stock TO oxsteed_wms_client;
GRANT INSERT ON wms_assembly_plans,wms_assembly_plan_inputs,wms_assembly_plan_seals TO oxsteed_wms_client;
GRANT SELECT ON wms_assembly_bom_drafts,wms_assembly_plans,wms_assembly_plan_inputs,
  wms_assembly_issues,wms_assembly_outputs,wms_assembly_quality_reviews,
  wms_assembly_quality_seals,wms_assembly_quality_releases TO oxsteed_wms_operator;
GRANT INSERT ON wms_assembly_issues,wms_assembly_issue_seals,wms_assembly_outputs,
  wms_assembly_quality_reviews,wms_assembly_quality_checks,wms_assembly_quality_seals,
  wms_assembly_quality_releases TO oxsteed_wms_operator;
GRANT EXECUTE ON FUNCTION wms_lock_assembly_bom(uuid,uuid,text,text,text)
  TO oxsteed_wms_client,oxsteed_wms_operator;
-- Additional read/append privileges for staged commerce repositories only.
GRANT SELECT ON wms_custodies,wms_clients,wms_commerce_bindings,wms_commerce_offers TO oxsteed_wms_client;
GRANT SELECT(id,business_id,is_active,deleted_at) ON business_products TO oxsteed_wms_client;
GRANT SELECT(id,product_id) ON business_product_variants TO oxsteed_wms_client;
GRANT INSERT ON wms_commerce_bindings,wms_commerce_offers TO oxsteed_wms_client;
GRANT SELECT ON wms_commerce_bindings,wms_commerce_offers,wms_commerce_order_holds,wms_commerce_qa_stock TO oxsteed_wms_operator;
GRANT INSERT ON wms_commerce_order_holds TO oxsteed_wms_operator;
GRANT EXECUTE ON FUNCTION wms_lock_commerce_merchant(uuid,uuid,text,integer,uuid),
  wms_lock_commerce_denom(uuid,uuid,text,integer,uuid) TO oxsteed_wms_client;
GRANT EXECUTE ON FUNCTION wms_lock_commerce_hold(uuid,uuid,text) TO oxsteed_wms_operator;
