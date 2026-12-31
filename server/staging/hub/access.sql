-- Optional restricted login template for an isolated integration database.
-- Provision NOLOGIN. Never promote these combined test permissions on a live DB.
BEGIN;
CREATE ROLE oxsteed_hub_trial NOLOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT oxsteed_wms_operator,oxsteed_wms_client TO oxsteed_hub_trial;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Lock upstream principals and grants without giving the command role any
-- UPDATE privilege on users, jobs, assignments, merchant or operator records.
CREATE FUNCTION hub_lock(site uuid,actor uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM FROM wms_custodies c JOIN hub_sites s ON s.custody_id=c.id
    JOIN wms_tenants t ON t.id=c.tenant_id JOIN wms_clients cl ON cl.id=c.client_id
    JOIN businesses b ON b.id=cl.business_id JOIN businesses op ON op.id=t.operator_business_id
    JOIN warehouses w ON w.id=c.warehouse_id JOIN users u ON u.id=actor
    WHERE c.id=site AND s.enabled AND u.is_active AND u.deleted_at IS NULL AND u.country='HT'
    FOR UPDATE OF c FOR SHARE OF s,t,cl,b,op,w,u;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM hub_stations WHERE custody_id=site ORDER BY id FOR UPDATE;
  PERFORM FROM hub_clerks k JOIN hub_stations st ON st.id=k.station_id
    WHERE st.custody_id=site AND k.user_id=actor FOR SHARE OF k;
  PERFORM FROM wms_assignments WHERE custody_id=site AND user_id=actor FOR SHARE;
  PERFORM FROM wms_portal_grants WHERE custody_id=site AND user_id=actor FOR SHARE;
  RETURN true;
END $$;

CREATE FUNCTION hub_assigned_helper(job uuid,merchant uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT j.assigned_helper_id FROM jobs j JOIN users u ON u.id=j.assigned_helper_id
 WHERE j.id=job AND j.client_id=merchant AND j.status='in_progress' AND u.is_active AND u.deleted_at IS NULL
   AND u.country='HT' AND u.id<>j.client_id FOR SHARE OF j,u
$$;
REVOKE ALL ON FUNCTION hub_lock(uuid,uuid),hub_assigned_helper(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hub_lock(uuid,uuid),hub_assigned_helper(uuid,uuid),
  hub_task_permitted(uuid,uuid,uuid,text),hub_dispatch_permitted(uuid,uuid,uuid,text),
  wms_lock_assembly_bom(uuid,uuid,text,text,text),wms_lock_commerce_merchant(uuid,uuid,text,integer,uuid),
  wms_lock_commerce_denom(uuid,uuid,text,integer,uuid),wms_lock_commerce_hold(uuid,uuid,text),
  dock_list(uuid,text,text),dock_board(uuid,text,text,uuid,date),
  dock_availability(uuid,text,text,uuid,date,text,uuid,uuid),dock_execute(uuid,text,text,uuid,jsonb),
  dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid) TO oxsteed_hub_trial;
GRANT SELECT(user_id) ON businesses TO oxsteed_hub_trial;
GRANT SELECT(id,title,client_id,status,assigned_helper_id) ON jobs TO oxsteed_hub_trial;
GRANT SELECT ON hub_sites,hub_clerks,hub_stations,hub_catalog,hub_accounts,hub_balances,hub_reconciliation,
  wms_rate_drafts,wms_approved_capacity_rates,wms_capacity_resources,wms_capacity_operator_grants,
  wms_capacity_entitlements,wms_assembly_grants,wms_commerce_grants,wms_commerce_hold_grants,wms_out_stock,wms_commerce_qa_stock,
  dock_scopes,dock_grants,dock_active,dock_arrivals,dock_gate_grants TO oxsteed_hub_trial;
GRANT INSERT,SELECT ON hub_transfers,hub_orders,hub_listings,hub_batches,hub_intakes,hub_dispatch,hub_commands,
  wms_capacity_reservations,wms_assembly_bom_drafts,wms_assembly_bom_components,wms_assembly_bom_checks,
  wms_assembly_bom_approvals,wms_assembly_plans,wms_assembly_plan_inputs,wms_assembly_plan_seals,
  wms_assembly_issues,wms_assembly_issue_seals,wms_assembly_outputs,wms_assembly_quality_reviews,
  wms_assembly_quality_checks,wms_assembly_quality_seals,wms_assembly_quality_releases,
  wms_commerce_bindings,wms_commerce_offers,wms_commerce_order_holds,dock_invitations TO oxsteed_hub_trial;
GRANT UPDATE(hold_id,state,cancel_requested,package_code,shelf,received_by,collected_by,expires_at,ticket_hash,attempts)
  ON hub_orders TO oxsteed_hub_trial;
GRANT UPDATE(status,updated_at,cancellation_reason) ON wms_capacity_reservations TO oxsteed_hub_trial;

-- The existing capacity adapter uses FOR SHARE / FOR UPDATE directly.
-- Grant only a lock column and independently forbid all writes by this role.
CREATE FUNCTION hub_lock_only() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF current_user='oxsteed_hub_trial' THEN RAISE EXCEPTION 'lock only' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hub_lock_only() FROM PUBLIC;
GRANT UPDATE(id) ON wms_capacity_resources TO oxsteed_hub_trial;
GRANT UPDATE(custody_id) ON wms_capacity_entitlements,wms_capacity_operator_grants,hub_accounts TO oxsteed_hub_trial;
DO $$ DECLARE tab text; BEGIN
  FOREACH tab IN ARRAY ARRAY['wms_capacity_resources','wms_capacity_entitlements','wms_capacity_operator_grants','hub_accounts'] LOOP
    EXECUTE format('CREATE TRIGGER hub_lock_only BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION hub_lock_only()',tab);
  END LOOP;
END $$;
COMMIT;
